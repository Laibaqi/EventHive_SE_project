// Ushna: QR check-in (CHCK-01, CHCK-03, CHCK-04). Sprint 2.
// The database (store), audit() and verifyTicket() are passed in, so tests can use fakes.
// Returns { status, body } or throws an HttpError (sent as { error, field }).

const { HttpError } = require('../auth/errors');
const { parseEventId } = require('../events/input');
const { checkWindow } = require('./window');
const { normalizeShortCode } = require('../tickets/shortCode');

const TIME = new Intl.DateTimeFormat('en-PK', {
  timeZone: 'Asia/Karachi',
  day: 'numeric',
  month: 'short',
  hour: 'numeric',
  minute: '2-digit',
});

function createCheckinService({ store, audit, ACTIONS, verifyTicket, qrMessage, now = () => new Date() }) {
  // POST /api/checkin { eventId, token }
  async function checkIn(user, body) {
    const b = body && typeof body === 'object' ? body : {};

    // 1. The event, and it must be this organizer's own event.
    const eventId = parseEventId(String(b.eventId ?? ''));
    if (!eventId) throw new HttpError(400, 'Choose the event you are checking in for', 'eventId');
    const event = await store.findEvent(eventId);
    if (!event) throw new HttpError(404, 'Event not found', 'eventId');
    if (event.organizerId !== user.id) {
      throw new HttpError(403, "Only this event's organizer can check people in", null);
    }

    // The event was cancelled (Laiba, Sprint 2): nobody is checked in any more.
    if (event.status === 'CANCELLED') throw new HttpError(400, 'This event was cancelled, so check-in is closed', null);

    // 2. The code: either the QR's signed token (real EventHive signature, for THIS event),
    //    or the 6-character ticket code typed by hand (e.g. K7M3QX, see tickets/shortCode.js).
    let ticket;
    const result = verifyTicket(b.token, { eventId });
    if (result.ok) {
      // 3. The ticket in the database.
      ticket = await store.findTicket(result.ticketId);
      if (!ticket || ticket.eventId !== eventId) throw new HttpError(404, 'Ticket not found', 'token');
    } else {
      const code = result.reason === 'malformed' ? normalizeShortCode(b.token) : null;
      if (!code) throw new HttpError(400, qrMessage(result), 'token');
      ticket = await store.findTicketByCode(code);
      if (!ticket) throw new HttpError(404, `No ticket has the code ${code}`, 'token');
      if (ticket.eventId !== eventId) throw new HttpError(400, 'This ticket is for a different event.', 'token');
    }
    if (!ticket.usable) throw new HttpError(400, 'This ticket is not valid (cancelled or not paid)', 'token');

    // 4. Only during the check-in window (the event day).
    const closed = checkWindow(event, now());
    if (closed) throw new HttpError(400, closed.error, null);

    // 5. Only once. Checked first for a friendly message, then atomically in the database.
    const already = (at) =>
      new HttpError(409, `Already checked in at ${TIME.format(new Date(at))}`, 'token');
    if (ticket.checkedInAt) throw already(ticket.checkedInAt);

    const at = now();
    const done = await store.markCheckedIn(ticket.id, at);
    if (!done) {
      const fresh = await store.findTicket(ticket.id); // someone else scanned it a moment ago
      throw already(fresh ? fresh.checkedInAt : at);
    }

    // NFR-08: the check-in is already saved. A failing audit write must not turn it into an error.
    try {
      await audit(user.id, ACTIONS.CHECKED_IN, 'Ticket', ticket.id, { eventId });
    } catch (err) {
      console.error('[checkin] audit failed for ticket', ticket.id, err.message);
    }
    return {
      status: 200,
      body: {
        checkedIn: true,
        ticket: {
          id: ticket.id,
          holderName: ticket.holderName,
          tier: ticket.tier,
          shortCode: ticket.shortCode || null,
          eventTitle: event.title || null,
          checkedInAt: at,
        },
      },
    };
  }

  // GET /api/events/:id/attendees: the event's booked attendees and the "12 / 40 checked in" totals.
  async function listAttendees(user, eventId) {
    const event = await store.findEvent(eventId);
    if (!event) throw new HttpError(404, 'Event not found', null);
    if (event.organizerId !== user.id) {
      throw new HttpError(403, "Only this event's organizer can see its attendees", null);
    }
    const attendees = await store.listAttendees(eventId);
    const checkedIn = attendees.filter((a) => a.checkedInAt).length;
    return {
      status: 200,
      body: {
        event: { id: event.id, title: event.title, startAt: event.startAt, endAt: event.endAt },
        attendees,
        totals: { checkedIn, total: attendees.length },
      },
    };
  }

  return { checkIn, listAttendees };
}

module.exports = { createCheckinService };
