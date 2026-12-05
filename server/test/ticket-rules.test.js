// server/test/ticket-rules.test.js
// Tests for: Special Guest refused, own event refused, pay refused for cancelled / ended event.
// Uses a tiny fake db, so no real database is needed. Every case is refused BEFORE any
// ticket is created or any QR is signed, so nothing else has to be mocked.

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');

const { createTicketService } = require('../src/tickets/service');

const NOW = new Date('2026-12-01T12:00:00Z');
const FUTURE = new Date('2026-12-20T12:00:00Z');
const PAST = new Date('2026-11-20T12:00:00Z');

const user = { id: 5 };

// Checks the HttpError's status code and message (works whichever name the status field has).
function refused(status, message) {
  return (err) => {
    assert.equal(err.status ?? err.statusCode, status);
    assert.equal(err.message, message);
    return true;
  };
}

// Fake db: $transaction just runs the callback with the fake "tx".
function makeDb({ event, tier, ticket } = {}) {
  const tx = {
    $queryRaw: async () => [],
    event: { findUnique: async () => event ?? null },
    ticketTier: { findUnique: async () => tier ?? null },
    ticket: {
      findUnique: async () => ticket ?? null,
      count: async () => 0,
      create: async () => {
        throw new Error('ticket.create must not be reached');
      },
      update: async () => {
        throw new Error('ticket.update must not be reached');
      },
    },
    payment: {
      create: async () => {
        throw new Error('payment.create must not be reached');
      },
      updateMany: async () => {
        throw new Error('payment.updateMany must not be reached');
      },
    },
  };
  return { $transaction: async (fn) => fn(tx) };
}

function makeService(dbParts) {
  return createTicketService({ db: makeDb(dbParts), now: () => NOW });
}

const publishedEvent = {
  id: 1,
  status: 'PUBLISHED',
  capacity: 100,
  endAt: FUTURE,
  organizerId: 99,
};

describe('book() ticket rules', () => {
  test('Special Guest ticket is refused (REGN-03 / EVNT-10)', async () => {
    const svc = makeService({
      event: publishedEvent,
      tier: { id: 7, eventId: 1, type: 'SPECIAL_GUEST', price: 0, limit: null },
    });
    await assert.rejects(
      svc.book(user, 1, { tierId: 7 }),
      refused(400, 'Special Guest tickets are by invitation only'),
    );
  });

  test('organizer cannot book their own event', async () => {
    const svc = makeService({
      event: { ...publishedEvent, organizerId: user.id },
      tier: { id: 7, eventId: 1, type: 'GENERAL', price: 0, limit: null },
    });
    await assert.rejects(
      svc.book(user, 1, { tierId: 7 }),
      refused(403, "You can't book a ticket for your own event"),
    );
  });
});

describe('pay() event checks', () => {
  const pendingTicket = (event) => ({
    id: 10,
    userId: user.id,
    eventId: 1,
    status: 'PENDING',
    payment: { status: 'PENDING', amount: 500, reference: 'MOCK-10-1' },
    tier: { id: 7 },
    event,
  });

  test('cannot pay for a cancelled event', async () => {
    const svc = makeService({
      ticket: pendingTicket({ status: 'CANCELLED', endAt: FUTURE }),
    });
    await assert.rejects(
      svc.pay(user, 10),
      refused(409, 'This event was cancelled, so this ticket cannot be paid'),
    );
  });

  test('cannot pay for an ended event', async () => {
    const svc = makeService({
      ticket: pendingTicket({ status: 'PUBLISHED', endAt: PAST }),
    });
    await assert.rejects(svc.pay(user, 10), refused(409, 'This event has already ended'));
  });
});
