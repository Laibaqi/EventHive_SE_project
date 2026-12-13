// Huzaifa: ticket booking, mock payment and "my tickets" (REGN-01, REGN-02, PAY-01, PAY-02).
//
// Same style as events/service.js: createTicketService({ db, ... }) returns functions that
// give back { status, body }, or throw HttpError. routes/tickets.js sends the result.
//
// The important rule (REGN-02, NFR-06): two buyers must never get the last seat.
// Inside ONE transaction we first lock the event row (SELECT ... FOR UPDATE). Everybody
// booking the same event waits in line at that lock, so the capacity count is always right.

const { HttpError } = require('../auth/errors');
const { signTicket } = require('../lib/qr');
const { uniqueShortCode } = require('./shortCode');
const { certificateLink } = require('../certificates/link');
const { holdsSeat, isHoldExpired, releaseExpiredHolds, HOLD_EXPIRED_MESSAGE } = require('./hold');

// A BOOKED ticket, or a PENDING one still inside its 10-minute hold, holds a seat (see hold.js).

// A positive whole number, or null (so "abc", "0", "-3" and "1.5" are all refused).
function toId(value) {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function createTicketService({
  db,
  audit = async () => {}, // from lib/audit.js; left out in tests
  ACTIONS = {},
  notifyTicketBooked = () => {}, // from notifications/notify.js; left out in tests
  now = () => new Date(),
}) {
  // Audit entries and emails must never break the user's request (NFR-08).
  async function record(user, name, ticket, details) {
    try {
      // audit(actorId, action, targetType, targetId, details) from lib/audit.js
      await audit(user.id, ACTIONS[name] || name, 'Ticket', ticket.id, details);
    } catch (err) {
      console.error(`Audit write failed (${name}):`, err.message);
    }
  }

  // Fire and forget: no await, and a failed email only gets logged.
  function sendBookedEmail(ticketId) {
    Promise.resolve()
      .then(() => notifyTicketBooked(ticketId))
      .catch((err) => console.error('notifyTicketBooked failed:', err.message));
  }

  // ---------------------------------------------------------------------------
  // POST /api/events/:id/tickets   body: { tierId }
  // Free tier -> BOOKED + QR now.  Paid tier -> PENDING + a Payment row (mock).
  // ---------------------------------------------------------------------------
  async function book(user, rawEventId, body) {
    const eventId = toId(rawEventId);
    if (!eventId) throw new HttpError(404, 'Event not found', null);
    const tierId = toId(body && body.tierId);
    if (!tierId) throw new HttpError(400, 'Choose a ticket type', 'tierId');

    let ticket;
    try {
      ticket = await db.$transaction(
        async (tx) => {
          // Lock this event until the transaction ends. Other buyers of the same event wait here.
          await tx.$queryRaw`SELECT id FROM "Event" WHERE id = ${eventId} FOR UPDATE`;

          const event = await tx.event.findUnique({
            where: { id: eventId },
            select: { id: true, status: true, capacity: true, endAt: true, organizerId: true },
          });
          if (!event || event.status !== 'PUBLISHED') {
            throw new HttpError(404, 'Event not found', null);
          }
          if (event.endAt && event.endAt <= now()) {
            throw new HttpError(409, 'This event has already ended', null);
          }
          if (event.organizerId === user.id) {
            throw new HttpError(403, "You can't book a ticket for your own event", null);
          }

          const tier = await tx.ticketTier.findUnique({ where: { id: tierId } });
          if (!tier || tier.eventId !== eventId) {
            throw new HttpError(400, 'Choose a valid ticket type for this event', 'tierId');
          }
          if (tier.type === 'SPECIAL_GUEST') {
            throw new HttpError(400, 'Special Guest tickets are by invitation only', 'tierId');
          }

          // One ticket per user per event. A ticket whose 10-minute hold ran out (CANCELLED,
          // or PENDING past its time) doesn't count: the user may book again (Laiba, Sprint 2).
          const existing = await tx.ticket.findUnique({
            where: { userId_eventId: { userId: user.id, eventId } },
            select: { id: true, status: true, createdAt: true },
          });
          const rebook = existing && (existing.status === 'CANCELLED' || isHoldExpired(existing, now()));
          if (existing && !rebook) throw new HttpError(409, 'You already have a ticket for this event', null);

          // Give back the seats of unpaid tickets whose hold ran out, before counting.
          await releaseExpiredHolds(tx, { eventId }, now());

          // Whole-event capacity (all tiers together).
          const capacity = event.capacity ?? 0;
          const taken = await tx.ticket.count({ where: { eventId, ...holdsSeat(now()) } });
          if (taken >= capacity) throw new HttpError(409, 'Sold out', null);

          // Per-tier limit (optional).
          if (tier.limit != null) {
            const tierTaken = await tx.ticket.count({
              where: { tierId, ...holdsSeat(now()) },
            });
            if (tierTaken >= tier.limit) {
              throw new HttpError(409, 'This ticket type is sold out', 'tierId');
            }
          }

          const free = tier.price === 0;
          const status = free ? 'BOOKED' : 'PENDING';
          let created;
          if (rebook) {
            // The table allows one row per user per event, so the old row is reused: new tier,
            // new hold time, no old QR, and its failed payment row is removed.
            await tx.payment.deleteMany({ where: { ticketId: existing.id } });
            created = await tx.ticket.update({
              where: { id: existing.id },
              data: { tierId, status, createdAt: now(), qrToken: null, checkedInAt: null, reminderSentAt: null },
            });
            // Older rows may have no short code yet; the same row keeps its code otherwise.
            if (!created.shortCode) {
              created = await tx.ticket.update({
                where: { id: created.id },
                data: { shortCode: await uniqueShortCode(tx.ticket) },
              });
            }
          } else {
            created = await tx.ticket.create({
              data: { eventId, tierId, userId: user.id, status, shortCode: await uniqueShortCode(tx.ticket) },
            });
          }

          if (!free) {
            await tx.payment.create({
              data: {
                ticketId: created.id,
                amount: tier.price,
                reference: `MOCK-${created.id}-${Date.now()}`,
              },
            });
          }

          // Free tickets are confirmed right away, so they get their QR token now.
          return tx.ticket.update({
            where: { id: created.id },
            data: free ? { qrToken: signTicket({ ticketId: created.id, eventId }) } : {},
            include: { tier: true, payment: true },
          });
        },
        { maxWait: 5000, timeout: 10000 },
      );
    } catch (err) {
      // The database's own "one ticket per user per event" rule caught a double click.
      if (err && err.code === 'P2002') {
        throw new HttpError(409, 'You already have a ticket for this event', null);
      }
      throw err;
    }

    await record(user, 'TICKET_BOOKED', ticket, {
      eventId,
      tierId: ticket.tierId,
      status: ticket.status,
      amount: ticket.payment ? ticket.payment.amount : 0,
    });
    if (ticket.status === 'BOOKED') sendBookedEmail(ticket.id);

    return { status: 201, body: { ticket, paymentRequired: ticket.status === 'PENDING' } };
  }

  // ---------------------------------------------------------------------------
  // POST /api/tickets/:id/pay
  // Mock payment: payment -> PAID, ticket -> BOOKED, QR token created.
  // Safe to call twice: the second call changes nothing and says alreadyPaid: true.
  // ---------------------------------------------------------------------------
  async function pay(user, rawTicketId) {
    const ticketId = toId(rawTicketId);
    if (!ticketId) throw new HttpError(404, 'Ticket not found', null);

    const result = await db.$transaction(
      async (tx) => {
        const ticket = await tx.ticket.findUnique({
          where: { id: ticketId },
          include: { payment: true, tier: true, event: { select: { status: true, endAt: true } } },
        });
        if (!ticket || ticket.userId !== user.id) {
          throw new HttpError(404, 'Ticket not found', null);
        }

        if (ticket.status === 'BOOKED' && ticket.payment && ticket.payment.status === 'PAID') {
          return { ticket, alreadyPaid: true };
        }
        if (ticket.event.status !== 'PUBLISHED') {
          throw new HttpError(409, 'This event was cancelled, so this ticket cannot be paid', null);
        }
        if (ticket.event.endAt && ticket.event.endAt <= now()) {
          throw new HttpError(409, 'This event has already ended', null);
        }
        // 10-minute hold (Laiba, Sprint 2): too late to pay; the seat goes back on sale.
        // Returned (not thrown) so the release is saved before the error is sent.
        if (ticket.status === 'CANCELLED') throw new HttpError(409, HOLD_EXPIRED_MESSAGE, null);
        if (ticket.status === 'PENDING' && isHoldExpired(ticket, now())) {
          await releaseExpiredHolds(tx, { id: ticket.id }, now());
          return { expired: true };
        }
        if (ticket.status !== 'PENDING' || !ticket.payment) {
          throw new HttpError(409, 'This ticket does not need payment', null);
        }

        // Only one request can move the payment from PENDING to PAID.
        const claimed = await tx.payment.updateMany({
          where: { ticketId, status: 'PENDING' },
          data: { status: 'PAID' },
        });
        if (claimed.count === 0) {
          throw new HttpError(409, 'This payment was already processed', null);
        }

        const updated = await tx.ticket.update({
          where: { id: ticketId },
          data: {
            status: 'BOOKED',
            qrToken: signTicket({ ticketId: ticket.id, eventId: ticket.eventId }),
          },
          include: { payment: true, tier: true },
        });
        return { ticket: updated, alreadyPaid: false };
      },
      { maxWait: 5000, timeout: 10000 },
    );
    if (result.expired) throw new HttpError(409, HOLD_EXPIRED_MESSAGE, null);

    if (!result.alreadyPaid) {
      await record(user, 'TICKET_PAID', result.ticket, {
        eventId: result.ticket.eventId,
        amount: result.ticket.payment.amount,
        reference: result.ticket.payment.reference,
        mock: true,
      });
      sendBookedEmail(result.ticket.id);
    }

    return { status: 200, body: { ticket: result.ticket, alreadyPaid: result.alreadyPaid } };
  }

  // ---------------------------------------------------------------------------
  // GET /api/tickets/mine   newest first, with event, tier and venue.
  // (There is no cancel: the client decided attendees cannot cancel their own tickets.)
  // ---------------------------------------------------------------------------
  async function listMine(user) {
    // Unpaid tickets whose 10-minute hold ran out show as cancelled, not "Waiting for payment".
    await releaseExpiredHolds(db, { userId: user.id }, now());
    const tickets = await db.ticket.findMany({
      where: { userId: user.id },
      orderBy: { createdAt: 'desc' },
      include: {
        tier: { select: { id: true, type: true, price: true } },
        payment: { select: { status: true, amount: true, reference: true } },
        event: {
          select: {
            id: true,
            title: true,
            startAt: true,
            endAt: true,
            status: true,
            city: { select: { id: true, name: true } },
            // Needs the venue_type migration (Step 2) to be applied first.
            venue: {
              select: { id: true, name: true, address: true, type: true },
            },
          },
        },
      },
    });
    // Zain: each ticket also says whether its certificate can be downloaded (checked in, event ended).
    // certificate is { url } when ready, otherwise null. Laiba's dashboard shows the link.
    const at = now();
    return {
      status: 200,
      body: { tickets: tickets.map((ticket) => ({ ...ticket, certificate: certificateLink(ticket, at) })) },
    };
  }

  return { book, pay, listMine };
}

module.exports = { createTicketService };
