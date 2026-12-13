// Laiba (Sprint 2): tests for the 10-minute seat hold on unpaid tickets (REGN-02, PAY-01).
// A small in-memory database stands in for Prisma, so no Postgres is needed.
const { test } = require('node:test');
const assert = require('node:assert/strict');

process.env.QR_SECRET ??= 'test-qr-secret-0123456789abcdefghijklmnop';
const { createTicketService } = require('../src/tickets/service');
const { HOLD_MINUTES, holdEndsAt, isHoldExpired, holdsSeat, HOLD_EXPIRED_MESSAGE } = require('../src/tickets/hold');

const NOW = new Date('2026-12-06T12:00:00Z');
const ago = (min) => new Date(NOW.getTime() - min * 60000);
const ALI = { id: 5 };
const SARA = { id: 6 };

function fakeDb({ capacity = 2, tickets = [], payments = [] } = {}) {
  const s = {
    event: { id: 1, status: 'PUBLISHED', capacity, endAt: new Date('2026-12-20T12:00:00Z'), organizerId: 99 },
    tiers: [{ id: 10, eventId: 1, type: 'VIP', price: 2000, limit: null }, { id: 11, eventId: 1, type: 'BASIC', price: 0, limit: null }],
    tickets: tickets.map((t) => ({ checkedInAt: null, qrToken: null, reminderSentAt: null, ...t })),
    payments: [...payments],
    nextId: 100,
  };
  const match = (t, w = {}) =>
    Object.entries(w).every(([k, v]) => {
      if (k === 'OR') return v.some((x) => match(t, x));
      if (v && typeof v === 'object' && !(v instanceof Date)) {
        if ('in' in v) return v.in.includes(t[k]);
        if ('lte' in v) return t[k] <= v.lte;
        if ('gt' in v) return t[k] > v.gt;
      }
      return t[k] === v;
    });
  const withRel = (t) => t && { ...t, payment: s.payments.find((p) => p.ticketId === t.id) || null, tier: s.tiers.find((x) => x.id === t.tierId), event: { status: s.event.status, endAt: s.event.endAt } };
  const tx = {
    $queryRaw: async () => [],
    event: { findUnique: async () => ({ ...s.event }) },
    ticketTier: { findUnique: async ({ where }) => s.tiers.find((t) => t.id === where.id) || null },
    ticket: {
      findUnique: async ({ where }) => {
        if (where.id) return withRel(s.tickets.find((t) => t.id === where.id));
        const { userId, eventId } = where.userId_eventId;
        return withRel(s.tickets.find((t) => t.userId === userId && t.eventId === eventId)) || null;
      },
      findMany: async ({ where }) => s.tickets.filter((t) => match(t, where)).map((t) => ({ ...t })),
      updateMany: async ({ where, data }) => {
        const hit = s.tickets.filter((t) => match(t, where));
        hit.forEach((t) => Object.assign(t, data));
        return { count: hit.length };
      },
      count: async ({ where }) => s.tickets.filter((t) => match(t, where)).length,
      findFirst: async ({ where }) => s.tickets.find((t) => match(t, where)) || null,
      create: async ({ data }) => {
        const t = { id: s.nextId++, createdAt: NOW, checkedInAt: null, qrToken: null, ...data };
        s.tickets.push(t);
        return { ...t };
      },
      update: async ({ where, data }) => {
        const t = s.tickets.find((x) => x.id === where.id);
        Object.assign(t, data);
        return withRel(t);
      },
    },
    payment: {
      create: async ({ data }) => { const p = { status: 'PENDING', ...data }; s.payments.push(p); return p; },
      updateMany: async ({ where, data }) => {
        const hit = s.payments.filter((p) => match(p, where));
        hit.forEach((p) => Object.assign(p, data));
        return { count: hit.length };
      },
      deleteMany: async ({ where }) => { s.payments = s.payments.filter((p) => p.ticketId !== where.ticketId); },
    },
  };
  return { s, db: { ...tx, $transaction: async (fn) => fn(tx) } };
}
const service = (db) => createTicketService({ db, now: () => NOW });
async function refused(fn) {
  try { await fn(); } catch (err) { return err; }
  assert.fail('expected the request to be refused');
}

test('TC-HOLD-01: the hold lasts 10 minutes from booking', () => {
  const t = { status: 'PENDING', createdAt: ago(0) };
  assert.equal(HOLD_MINUTES, 10);
  assert.deepEqual(holdEndsAt(t), new Date(NOW.getTime() + 10 * 60000));
  assert.equal(isHoldExpired({ status: 'PENDING', createdAt: ago(9) }, NOW), false);
  assert.equal(isHoldExpired({ status: 'PENDING', createdAt: ago(10) }, NOW), true);
  assert.equal(isHoldExpired({ status: 'BOOKED', createdAt: ago(60) }, NOW), false);
  assert.equal(holdEndsAt({ status: 'BOOKED', createdAt: ago(1) }), null);
});

test('TC-HOLD-02: an unpaid ticket inside its 10 minutes holds a seat; an older one does not', () => {
  const w = holdsSeat(NOW);
  assert.deepEqual(w.OR[0], { status: 'BOOKED' });
  assert.deepEqual(w.OR[1], { status: 'PENDING', createdAt: { gt: ago(10) } });
});

test('TC-HOLD-03: a run-out hold gives its seat back, so the next buyer can book the last seat', async () => {
  const { s, db } = fakeDb({
    capacity: 1,
    tickets: [{ id: 1, eventId: 1, tierId: 10, userId: ALI.id, status: 'PENDING', createdAt: ago(11) }],
    payments: [{ ticketId: 1, amount: 2000, status: 'PENDING', reference: 'MOCK-1' }],
  });
  const { status, body } = await service(db).book(SARA, 1, { tierId: 11 });
  assert.equal(status, 201);
  assert.equal(body.ticket.status, 'BOOKED');
  assert.equal(s.tickets.find((t) => t.id === 1).status, 'CANCELLED');
  assert.equal(s.payments.find((p) => p.ticketId === 1).status, 'FAILED');
});

test('TC-HOLD-04: while the hold is still on, the last seat stays taken', async () => {
  const { db } = fakeDb({
    capacity: 1,
    tickets: [{ id: 1, eventId: 1, tierId: 10, userId: ALI.id, status: 'PENDING', createdAt: ago(4) }],
    payments: [{ ticketId: 1, amount: 2000, status: 'PENDING', reference: 'MOCK-1' }],
  });
  const err = await refused(() => service(db).book(SARA, 1, { tierId: 11 }));
  assert.equal(err.message, 'Sold out');
});

test('TC-HOLD-05: paying after the 10 minutes is refused and the seat is released', async () => {
  const { s, db } = fakeDb({
    tickets: [{ id: 1, eventId: 1, tierId: 10, userId: ALI.id, status: 'PENDING', createdAt: ago(12) }],
    payments: [{ ticketId: 1, amount: 2000, status: 'PENDING', reference: 'MOCK-1' }],
  });
  const err = await refused(() => service(db).pay(ALI, 1));
  assert.equal(err.status, 409);
  assert.equal(err.message, HOLD_EXPIRED_MESSAGE);
  assert.equal(s.tickets[0].status, 'CANCELLED');
  assert.equal(s.payments[0].status, 'FAILED');
  assert.equal(s.tickets[0].qrToken, null);
});

test('TC-HOLD-06: paying inside the 10 minutes still works', async () => {
  const { db } = fakeDb({
    tickets: [{ id: 1, eventId: 1, tierId: 10, userId: ALI.id, status: 'PENDING', createdAt: ago(9) }],
    payments: [{ ticketId: 1, amount: 2000, status: 'PENDING', reference: 'MOCK-1' }],
  });
  const { body } = await service(db).pay(ALI, 1);
  assert.equal(body.ticket.status, 'BOOKED');
  assert.match(body.ticket.qrToken, /^EH1\.1\.1\./);
});

test('TC-HOLD-07: after the hold ran out, the same person can book again (the old row is reused)', async () => {
  const { s, db } = fakeDb({
    tickets: [{ id: 1, eventId: 1, tierId: 10, userId: ALI.id, status: 'CANCELLED', createdAt: ago(30) }],
    payments: [{ ticketId: 1, amount: 2000, status: 'FAILED', reference: 'MOCK-1' }],
  });
  const { status, body } = await service(db).book(ALI, 1, { tierId: 10 });
  assert.equal(status, 201);
  assert.equal(body.ticket.id, 1);
  assert.equal(body.paymentRequired, true);
  assert.equal(s.tickets.length, 1);
  assert.deepEqual(s.tickets[0].createdAt, NOW); // a fresh 10 minutes
  assert.deepEqual(s.payments.map((p) => p.status), ['PENDING']); // old failed payment replaced
});

test('TC-HOLD-08: someone with a held (not run-out) ticket still cannot book twice', async () => {
  const { db } = fakeDb({
    tickets: [{ id: 1, eventId: 1, tierId: 10, userId: ALI.id, status: 'PENDING', createdAt: ago(2) }],
    payments: [{ ticketId: 1, amount: 2000, status: 'PENDING', reference: 'MOCK-1' }],
  });
  const err = await refused(() => service(db).book(ALI, 1, { tierId: 10 }));
  assert.equal(err.message, 'You already have a ticket for this event');
});

// ---- Sprint 3: every ticket gets a 6-character code when it is booked ----

test('short code: a new booking gets a 6-character ticket code', async () => {
  const { s, db } = fakeDb({ capacity: 5 });
  const { body } = await service(db).book(SARA, 1, { tierId: 11 });
  assert.match(body.ticket.shortCode, /^[A-HJ-NP-Z2-9]{6}$/);
  assert.equal(s.tickets.find((t) => t.id === body.ticket.id).shortCode, body.ticket.shortCode);
});

test('short code: booking again on a reused row keeps its old code', async () => {
  const { db } = fakeDb({
    tickets: [{ id: 1, eventId: 1, tierId: 10, userId: ALI.id, status: 'CANCELLED', createdAt: ago(30), shortCode: 'K7M3QX' }],
    payments: [{ ticketId: 1, amount: 2000, status: 'FAILED', reference: 'MOCK-1' }],
  });
  const { body } = await service(db).book(ALI, 1, { tierId: 10 });
  assert.equal(body.ticket.shortCode, 'K7M3QX');
});

test('short code: a reused row from before short codes existed gets one', async () => {
  const { db } = fakeDb({
    tickets: [{ id: 1, eventId: 1, tierId: 10, userId: ALI.id, status: 'CANCELLED', createdAt: ago(30) }],
    payments: [{ ticketId: 1, amount: 2000, status: 'FAILED', reference: 'MOCK-1' }],
  });
  const { body } = await service(db).book(ALI, 1, { tierId: 10 });
  assert.match(body.ticket.shortCode, /^[A-HJ-NP-Z2-9]{6}$/);
});
