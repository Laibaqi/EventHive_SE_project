// Runs TC-TKT-01 to TC-TKT-06 against your LOCAL database and prints PASS/FAIL with today's date.
//
//   cd server
//   node scripts/ticket-tests.js
//
// It creates its own temporary users, events and tiers, and deletes them at the end.
// It calls the ticket service directly (no emails, no audit entries).
// Needs QR_SECRET and the database settings in .env (same as the server).
// Do NOT point it at the Railway database.

try {
  require('dotenv').config();
} catch (e) {
  // dotenv not installed: fine if the variables are already set in the shell
}

const db = require('../src/lib/prisma');
const { createTicketService } = require('../src/tickets/service');

const svc = createTicketService({ db });
const stamp = Date.now();
const today = new Date().toISOString().slice(0, 10);
const results = [];

function record(id, name, pass, detail = '') {
  results.push({ id, name, pass, detail });
}

// Runs a booking and reports whether it was refused with the given HTTP status.
async function refusedWith(promise, status) {
  try {
    await promise;
    return { refused: false, message: 'was NOT refused' };
  } catch (err) {
    return { refused: Boolean(err) && err.status === status, message: err && err.message };
  }
}

async function main() {
  const created = { userIds: [], eventIds: [] };

  async function makeUser(label) {
    const user = await db.user.create({
      data: {
        name: `Test ${label}`,
        email: `tkt-test-${stamp}-${label}@example.test`,
        passwordHash: 'not-a-real-hash',
        role: 'ATTENDEE',
        emailVerifiedAt: new Date(),
      },
    });
    created.userIds.push(user.id);
    return user;
  }

  async function makeEvent(organizerId, capacity, tiers) {
    const event = await db.event.create({
      data: {
        organizerId,
        title: `Ticket test ${stamp}`,
        description: 'Temporary event for ticket tests',
        status: 'PUBLISHED',
        capacity,
        startAt: new Date(Date.now() + 7 * 24 * 3600 * 1000),
        endAt: new Date(Date.now() + 7 * 24 * 3600 * 1000 + 2 * 3600 * 1000),
        tiers: { create: tiers },
      },
      include: { tiers: true },
    });
    created.eventIds.push(event.id);
    return event;
  }

  try {
    const organizer = await makeUser('organizer');
    const users = [];
    for (let i = 1; i <= 8; i += 1) users.push(await makeUser(`u${i}`));

    // ---- Event A: capacity 10, Basic (free), VIP (PKR 1000, limit 1) ----
    const eventA = await makeEvent(organizer.id, 10, [
      { type: 'BASIC', price: 0 },
      { type: 'VIP', price: 1000, limit: 1 },
    ]);
    const basic = eventA.tiers.find((t) => t.type === 'BASIC');
    const vip = eventA.tiers.find((t) => t.type === 'VIP');

    // TC-TKT-01: book a free tier
    {
      const { status, body } = await svc.book(users[0], eventA.id, { tierId: basic.id });
      const t = body.ticket;
      const ok =
        status === 201 &&
        t.status === 'BOOKED' &&
        body.paymentRequired === false &&
        typeof t.qrToken === 'string' &&
        t.qrToken.startsWith('EH1.');
      record('TC-TKT-01', 'Book a free tier', ok, `status=${t.status}, qr=${Boolean(t.qrToken)}`);
    }

    // TC-TKT-02: book a paid tier with mock pay (and paying twice changes nothing)
    {
      const booked = await svc.book(users[1], eventA.id, { tierId: vip.id });
      const bt = booked.body.ticket;
      const pendingOk =
        bt.status === 'PENDING' &&
        booked.body.paymentRequired === true &&
        bt.qrToken === null &&
        bt.payment && bt.payment.status === 'PENDING';

      const first = await svc.pay(users[1], bt.id);
      const second = await svc.pay(users[1], bt.id);
      const paidOk =
        first.body.ticket.status === 'BOOKED' &&
        first.body.ticket.payment.status === 'PAID' &&
        Boolean(first.body.ticket.qrToken) &&
        first.body.ticket.qrToken.startsWith('EH1.') &&
        first.body.alreadyPaid === false &&
        second.body.alreadyPaid === true &&
        second.body.ticket.qrToken === first.body.ticket.qrToken;
      record('TC-TKT-02', 'Book a paid tier with mock pay', Boolean(pendingOk && paidOk),
        `pending=${Boolean(pendingOk)}, paid=${Boolean(paidOk)}`);
    }

    // TC-TKT-04: tier limit reached -> refused (the VIP limit of 1 is used by user 2)
    {
      const r = await refusedWith(svc.book(users[2], eventA.id, { tierId: vip.id }), 409);
      record('TC-TKT-04', 'Tier limit reached is refused', r.refused, r.message);
    }

    // TC-TKT-05: second ticket for the same event -> refused
    {
      const r = await refusedWith(svc.book(users[0], eventA.id, { tierId: basic.id }), 409);
      record('TC-TKT-05', 'Second ticket for the same event is refused', r.refused, r.message);
    }

    // ---- Event B: capacity 2 ----
    // TC-TKT-03: event full -> refused
    {
      const eventB = await makeEvent(organizer.id, 2, [{ type: 'BASIC', price: 0 }]);
      const tier = eventB.tiers[0];
      await svc.book(users[0], eventB.id, { tierId: tier.id });
      await svc.book(users[1], eventB.id, { tierId: tier.id });
      const r = await refusedWith(svc.book(users[2], eventB.id, { tierId: tier.id }), 409);
      record('TC-TKT-03', 'Event full is refused', r.refused, r.message);
    }

    // ---- Event C: capacity 1, 8 people at the same moment ----
    // TC-TKT-06: only one gets the last seat
    {
      const eventC = await makeEvent(organizer.id, 1, [{ type: 'BASIC', price: 0 }]);
      const tier = eventC.tiers[0];
      const settled = await Promise.allSettled(
        users.map((u) => svc.book(u, eventC.id, { tierId: tier.id })),
      );
      const wins = settled.filter((s) => s.status === 'fulfilled').length;
      const sold = settled.filter(
        (s) => s.status === 'rejected' && s.reason && s.reason.status === 409,
      ).length;
      const inDb = await db.ticket.count({ where: { eventId: eventC.id } });
      record('TC-TKT-06', 'Several people book the last seat: only one gets it',
        wins === 1 && sold === users.length - 1 && inDb === 1,
        `winners=${wins}, refused(409)=${sold}, tickets in DB=${inDb}`);
    }
  } finally {
    // Clean up everything this script created.
    try {
      if (created.eventIds.length) {
        await db.payment.deleteMany({ where: { ticket: { eventId: { in: created.eventIds } } } });
        await db.ticket.deleteMany({ where: { eventId: { in: created.eventIds } } });
        await db.ticketTier.deleteMany({ where: { eventId: { in: created.eventIds } } });
        await db.event.deleteMany({ where: { id: { in: created.eventIds } } });
      }
      if (created.userIds.length) {
        await db.user.deleteMany({ where: { id: { in: created.userIds } } });
      }
    } catch (cleanupErr) {
      console.error('Cleanup problem. Delete the "tkt-test-" users and "Ticket test" events by hand:', cleanupErr.message);
    }
  }
}

main()
  .catch((err) => {
    console.error('Test run crashed:', err);
    record('CRASH', 'Test run crashed', false, err.message);
  })
  .finally(async () => {
    results.sort((a, b) => a.id.localeCompare(b.id));
    console.log(`\nTicket tests, ${today}\n`);
    for (const r of results) {
      console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.id}  ${r.name}${r.detail ? `  (${r.detail})` : ''}`);
    }
    const failed = results.filter((r) => !r.pass).length;
    console.log(failed ? `\n${failed} FAILED` : '\nAll passed');
    if (typeof db.$disconnect === 'function') await db.$disconnect();
    process.exit(failed ? 1 : 0);
  });
