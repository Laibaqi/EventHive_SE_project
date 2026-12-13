// Ushna: tests for QR check-in (Sprint 2), with a pretend database and Laiba's real QR signing.
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

process.env.QR_SECRET ??= 'test-qr-secret-0123456789abcdefghijklmnop';
const { signTicket, verifyTicket, qrMessage } = require('../src/lib/qr');
const { createCheckinService } = require('../src/checkin/service');
const { checkWindow } = require('../src/checkin/window');

const ACTIONS = { CHECKED_IN: 'CHECKED_IN' };
const HIRA = { id: 3, role: 'ORGANIZER' }; // owns event 7
const BILAL = { id: 4, role: 'ORGANIZER' }; // someone else

// Event 7: Thu 26 Nov 2026, 7 pm – 11 pm Pakistan time.
const EVENT = { id: 7, organizerId: 3, title: 'Tech Expo', startAt: new Date('2026-11-26T19:00:00+05:00'), endAt: new Date('2026-11-26T23:00:00+05:00') };
const ON_THE_DAY = new Date('2026-11-26T18:30:00+05:00');

let store, audits, clock, service;
beforeEach(() => {
  audits = [];
  clock = ON_THE_DAY;
  const tickets = {
    12: { id: 12, eventId: 7, checkedInAt: null, usable: true, holderName: 'Ali Raza', tier: 'BASIC', shortCode: 'K7M3QX' },
    13: { id: 13, eventId: 7, checkedInAt: null, usable: false, holderName: 'Sara', tier: 'VIP', shortCode: 'SARA22' }, // cancelled
    20: { id: 20, eventId: 8, checkedInAt: null, usable: true, holderName: 'Other', tier: 'BASIC', shortCode: 'WXYZ88' },
  };
  store = {
    tickets,
    findEvent: async (id) => (id === 7 ? { ...EVENT } : id === 8 ? { ...EVENT, id: 8 } : null),
    findTicket: async (id) => (tickets[id] ? { ...tickets[id] } : null),
    findTicketByCode: async (code) => {
      const t = Object.values(tickets).find((x) => x.shortCode === code);
      return t ? { ...t } : null;
    },
    listAttendees: async (eventId) =>
      Object.values(tickets)
        .filter((t) => t.eventId === eventId && t.usable)
        .map(({ id, holderName, tier, checkedInAt }) => ({ id, holderName, tier, checkedInAt })),
    markCheckedIn: async (id, at) => {
      if (tickets[id].checkedInAt) return false;
      tickets[id].checkedInAt = at;
      return true;
    },
  };
  const audit = async (actorId, action, targetType, targetId) => audits.push({ actorId, action, targetType, targetId });
  service = createCheckinService({ store, audit, ACTIONS, verifyTicket, qrMessage, now: () => clock });
});

async function refused(fn) {
  try { await fn(); } catch (err) { return err; }
  assert.fail('expected the check-in to be refused');
}
const qr = (ticketId, eventId = 7) => signTicket({ ticketId, eventId });

test('TC-ATT-01: a valid ticket checks in, saves checkedInAt and is logged', async () => {
  const { status, body } = await service.checkIn(HIRA, { eventId: 7, token: qr(12) });
  assert.equal(status, 200);
  assert.equal(body.ticket.holderName, 'Ali Raza');
  assert.equal(body.ticket.tier, 'BASIC');
  assert.deepEqual(store.tickets[12].checkedInAt, ON_THE_DAY);
  assert.deepEqual(audits, [{ actorId: 3, action: 'CHECKED_IN', targetType: 'Ticket', targetId: 12 }]);
});

test('TC-ATT-02: the same ticket twice is refused (409) and shows the first time', async () => {
  await service.checkIn(HIRA, { eventId: 7, token: qr(12) });
  const err = await refused(() => service.checkIn(HIRA, { eventId: 7, token: qr(12) }));
  assert.equal(err.status, 409);
  assert.match(err.message, /Already checked in at/);
  assert.equal(audits.length, 1);
});

test('TC-ATT-02: two scans at the same moment, only one wins (atomic update)', async () => {
  // Both scans pass the first check, then race to the database.
  const [a, b] = await Promise.allSettled([
    service.checkIn(HIRA, { eventId: 7, token: qr(12) }),
    service.checkIn(HIRA, { eventId: 7, token: qr(12) }),
  ]);
  const wins = [a, b].filter((r) => r.status === 'fulfilled');
  assert.equal(wins.length, 1);
  assert.equal([a, b].find((r) => r.status === 'rejected').reason.status, 409);
});

test('TC-ATT-03: another organizer is refused (403)', async () => {
  const err = await refused(() => service.checkIn(BILAL, { eventId: 7, token: qr(12) }));
  assert.equal(err.status, 403);
  assert.equal(store.tickets[12].checkedInAt, null);
});

test('TC-ATT-04: a fake or edited QR code is refused', async () => {
  const notOurs = await refused(() => service.checkIn(HIRA, { eventId: 7, token: 'hello' }));
  assert.equal(notOurs.status, 400);
  assert.equal(notOurs.field, 'token');

  const edited = qr(12).replace('EH1.12.', 'EH1.13.');
  const forged = await refused(() => service.checkIn(HIRA, { eventId: 7, token: edited }));
  assert.equal(forged.message, 'This ticket code is not valid.');
});

test('a ticket for a different event is refused', async () => {
  const err = await refused(() => service.checkIn(HIRA, { eventId: 7, token: qr(20, 8) }));
  assert.equal(err.message, 'This ticket is for a different event.');
});

test('a cancelled or unpaid ticket is refused', async () => {
  const err = await refused(() => service.checkIn(HIRA, { eventId: 7, token: qr(13) }));
  assert.match(err.message, /not valid/);
});

test('a ticket that does not exist is refused (404)', async () => {
  assert.equal((await refused(() => service.checkIn(HIRA, { eventId: 7, token: qr(99) }))).status, 404);
});

test('missing or unknown event is refused', async () => {
  assert.equal((await refused(() => service.checkIn(HIRA, { token: qr(12) }))).field, 'eventId');
  assert.equal((await refused(() => service.checkIn(HIRA, { eventId: 55, token: qr(12) }))).status, 404);
});

test('check-in window (SRS): more than 24 hours before the start and after the end are refused', async () => {
  clock = new Date('2026-11-25T18:59:00+05:00'); // 24 h 1 min before the 7 pm start
  assert.match((await refused(() => service.checkIn(HIRA, { eventId: 7, token: qr(12) }))).message, /opens 24 hours before/);
  clock = new Date('2026-11-26T23:30:00+05:00'); // after the 11 pm end
  assert.match((await refused(() => service.checkIn(HIRA, { eventId: 7, token: qr(12) }))).message, /ended/);
});

test('check-in window (SRS): opens exactly 24 hours before the start', async () => {
  assert.equal(checkWindow(EVENT, new Date('2026-11-25T18:59:59+05:00')).error, 'Check-in opens 24 hours before the event starts');
  assert.equal(checkWindow(EVENT, new Date('2026-11-25T19:00:00+05:00')), null);
  clock = new Date('2026-11-25T20:00:00+05:00'); // the evening before: allowed now
  const { status } = await service.checkIn(HIRA, { eventId: 7, token: qr(12) });
  assert.equal(status, 200);
});

// ---------- Attendee list (TC-ATT-05) ----------

test('TC-ATT-05: attendee list shows booked attendees and a correct "checked in / total" count', async () => {
  store.tickets[14] = { id: 14, eventId: 7, checkedInAt: null, usable: true, holderName: 'Hina', tier: 'STUDENT' };
  await service.checkIn(HIRA, { eventId: 7, token: qr(12) });

  const { status, body } = await service.listAttendees(HIRA, 7);
  assert.equal(status, 200);
  assert.deepEqual(body.totals, { checkedIn: 1, total: 2 }); // ticket 13 is cancelled, ticket 20 is another event
  assert.deepEqual(body.attendees.map((a) => [a.holderName, Boolean(a.checkedInAt)]), [['Ali Raza', true], ['Hina', false]]);
});

test('attendee list: only the event owner (403), and a missing event is 404', async () => {
  assert.equal((await refused(() => service.listAttendees(BILAL, 7))).status, 403);
  assert.equal((await refused(() => service.listAttendees(HIRA, 55))).status, 404);
});

test('attendee list: an event with no tickets gives 0 / 0', async () => {
  for (const id of Object.keys(store.tickets)) delete store.tickets[id];
  const { body } = await service.listAttendees(HIRA, 7);
  assert.deepEqual(body.totals, { checkedIn: 0, total: 0 });
  assert.deepEqual(body.attendees, []);
});

test('TC-ATT-CANCEL: a cancelled event refuses check-in, even for a valid ticket (Laiba, Sprint 2)', async () => {
  store.findEvent = async (id) => (id === 7 ? { ...EVENT, status: 'CANCELLED' } : null);
  const err = await refused(() => service.checkIn(HIRA, { eventId: 7, token: qr(12) }));
  assert.equal(err.status, 400);
  assert.equal(err.message, 'This event was cancelled, so check-in is closed');
  assert.equal(store.tickets[12].checkedInAt, null);
  assert.equal(audits.length, 0);
});


test('TC-CHK-16: a failing audit write does not undo or hide the check-in (NFR-08)', async () => {
  const failingAudit = async () => { throw new Error('audit is down'); };
  const svc = createCheckinService({ store, audit: failingAudit, ACTIONS, verifyTicket, qrMessage, now: () => clock });
  const { status, body } = await svc.checkIn(HIRA, { eventId: 7, token: qr(12) });
  assert.equal(status, 200);
  assert.equal(body.checkedIn, true);
  assert.deepEqual(store.tickets[12].checkedInAt, ON_THE_DAY);
});

// ---- Sprint 3: the 6-character ticket code, typed when the camera fails ----

test('short code: typing the 6-character code checks the ticket in, with a full description', async () => {
  const { status, body } = await service.checkIn(HIRA, { eventId: 7, token: 'k7m-3qx' });
  assert.equal(status, 200);
  assert.equal(body.ticket.id, 12);
  assert.equal(body.ticket.holderName, 'Ali Raza');
  assert.equal(body.ticket.tier, 'BASIC');
  assert.equal(body.ticket.shortCode, 'K7M3QX');
  assert.equal(body.ticket.eventTitle, 'Tech Expo');
  assert.deepEqual(store.tickets[12].checkedInAt, ON_THE_DAY);
  assert.equal(audits.length, 1);
});

test('short code: the QR still works and its answer also names the event and code', async () => {
  const { body } = await service.checkIn(HIRA, { eventId: 7, token: qr(12) });
  assert.equal(body.ticket.eventTitle, 'Tech Expo');
  assert.equal(body.ticket.shortCode, 'K7M3QX');
});

test('short code: QR then typed code is refused as already checked in (409)', async () => {
  await service.checkIn(HIRA, { eventId: 7, token: qr(12) });
  const err = await refused(() => service.checkIn(HIRA, { eventId: 7, token: 'K7M3QX' }));
  assert.equal(err.status, 409);
});

test('short code: an unknown code is 404 and says which code', async () => {
  const err = await refused(() => service.checkIn(HIRA, { eventId: 7, token: 'ZZZZZZ' }));
  assert.equal(err.status, 404);
  assert.match(err.message, /ZZZZZZ/);
});

test("short code: another event's ticket code is refused", async () => {
  const err = await refused(() => service.checkIn(HIRA, { eventId: 7, token: 'WXYZ88' }));
  assert.equal(err.status, 400);
  assert.match(err.message, /different event/);
  assert.equal(store.tickets[20].checkedInAt, null);
});

test('short code: a cancelled or unpaid ticket is refused', async () => {
  const err = await refused(() => service.checkIn(HIRA, { eventId: 7, token: 'SARA22' }));
  assert.equal(err.status, 400);
});

test('short code: another organizer cannot use it (403)', async () => {
  const err = await refused(() => service.checkIn(BILAL, { eventId: 7, token: 'K7M3QX' }));
  assert.equal(err.status, 403);
});

test('short code: a tampered QR token is still refused as invalid, not treated as a code', async () => {
  const token = qr(12).slice(0, -1) + (qr(12).endsWith('A') ? 'B' : 'A');
  const err = await refused(() => service.checkIn(HIRA, { eventId: 7, token }));
  assert.equal(err.status, 400);
  assert.match(err.message, /not valid/);
});
