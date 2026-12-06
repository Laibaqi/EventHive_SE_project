// Ushna: what each event route does. The database (db) and audit() are passed in,
// so the tests can use fakes and never need a real database.
// routes/events.js connects these to Express and the real Prisma client.
//
// Every function returns { status, body } or throws an HttpError (sent as { error, field }).

const { HttpError } = require('../auth/errors');
const { checkPublish, checkTiers, checkPublishedEdit } = require('./rules');
const { cleanEventInput } = require('./input');
const { holdsSeat } = require('../tickets/hold');

// What one event looks like in replies: the event plus its genre, venue, city and tiers.
const EVENT_INCLUDE = {
  genre: { select: { id: true, name: true } },
  venue: { select: { id: true, name: true, address: true, type: true } },
  city: { select: { id: true, name: true } },
  tiers: { orderBy: { id: 'asc' }, select: { id: true, type: true, price: true, limit: true } },
};

const idAndName = { select: { id: true, name: true } };

// SRS: an event can be cancelled only MORE than 24 hours before it starts (24h 1m: yes, 24h or less: no).
const CANCEL_NOTICE_MS = 24 * 60 * 60 * 1000;

function createEventService({ db, audit, ACTIONS, notifyEventCancelled = () => {}, now = () => new Date() }) {
  const loadEvent = (id) => db.event.findUnique({ where: { id }, include: EVENT_INCLUDE });

  function clean(body) {
    const result = cleanEventInput(body);
    if (!result.data) throw new HttpError(400, result.error, result.field);
    return result.data;
  }

  // The event must exist (404) and belong to this organizer (403).
  async function findOwned(user, id) {
    const event = await loadEvent(id);
    if (!event) throw new HttpError(404, 'Event not found', null);
    if (event.organizerId !== user.id) throw new HttpError(403, 'You can only change your own events', null);
    return event;
  }

  // Genre must exist and not be retired. Venue must exist, and the event's city is
  // ALWAYS copied from the venue's city (the user never sends a city).
  async function checkLinks(data) {
    if ('genreId' in data && data.genreId !== null) {
      const genre = await db.genre.findUnique({ where: { id: data.genreId } });
      if (!genre || genre.retired) throw new HttpError(400, 'Please choose a genre', 'genreId');
    }
    if ('venueId' in data) {
      if (data.venueId === null) {
        data.cityId = null;
      } else {
        const venue = await db.venue.findUnique({ where: { id: data.venueId } });
        if (!venue) throw new HttpError(400, 'Please choose a venue', 'venueId');
        data.cityId = venue.cityId;
      }
    }
  }

  // Drafts may have no tiers yet, but the tiers they do have must follow the rules.
  function checkDraftTiers(tiers, capacity) {
    if (tiers.length === 0) return;
    const problem = checkTiers(tiers, capacity ?? 500);
    if (problem) throw new HttpError(400, problem.error, problem.field);
  }

  // POST /api/events: save a new DRAFT. Every field may be empty.
  async function create(user, body) {
    const data = clean(body);
    await checkLinks(data);
    if (data.tiers) checkDraftTiers(data.tiers, data.capacity);

    const { tiers, ...fields } = data;
    const created = await db.$transaction(async (tx) => {
      const event = await tx.event.create({
        data: {
          ...fields,
          organizerId: user.id,
          status: 'DRAFT',
          ...(tiers && tiers.length ? { tiers: { create: tiers } } : {}),
        },
      });
      await audit(user.id, ACTIONS.EVENT_CREATE, 'Event', event.id, { title: event.title }, tx);
      return event;
    });
    return { status: 201, body: { event: await loadEvent(created.id) } };
  }

  // PATCH /api/events/:id: save changes. Only the fields that were sent are checked.
  async function update(user, id, body) {
    const event = await findOwned(user, id);
    if (event.status === 'CANCELLED') throw new HttpError(409, "A cancelled event can't be edited", null);
    const data = clean(body);

    if (event.status === 'PUBLISHED') {
      // Only description and capacity may change, and capacity only goes up.
      const problem = checkPublishedEdit(event, data);
      if (problem) throw new HttpError(400, problem.error, problem.field);
      if ('description' in data && !data.description) throw new HttpError(400, 'Description is required', 'description');
      // The form may send every field back; keep just the two that are allowed to change.
      for (const field of Object.keys(data)) {
        if (field !== 'description' && field !== 'capacity') delete data[field];
      }
      // The form always sends both fields; drop the ones that did not change,
      // so EVENT_EDIT lists only real changes (TC-EDT-11).
      if ('capacity' in data && data.capacity === event.capacity) delete data.capacity;
      if ('description' in data && data.description === event.description) delete data.description;
    }

    await checkLinks(data);
    if (data.tiers) checkDraftTiers(data.tiers, 'capacity' in data ? data.capacity : event.capacity);

    const { tiers, ...fields } = data;
    await db.$transaction(async (tx) => {
      await tx.event.update({ where: { id }, data: fields });
      if (tiers) {
        // Simplest safe way to save the tier rows: replace them all.
        await tx.ticketTier.deleteMany({ where: { eventId: id } });
        if (tiers.length) await tx.ticketTier.createMany({ data: tiers.map((t) => ({ ...t, eventId: id })) });
      }
      await audit(user.id, ACTIONS.EVENT_EDIT, 'Event', id, { fields: Object.keys(data) }, tx);
    });
    return { status: 200, body: { event: await loadEvent(id) } };
  }

  // POST /api/events/:id/publish: run the full check; if it passes, the event goes live.
  async function publish(user, id) {
    const event = await findOwned(user, id);
    if (event.status === 'PUBLISHED') throw new HttpError(400, 'This event is already published', null);
    if (event.status === 'CANCELLED') throw new HttpError(409, "A cancelled event can't be published again", null);

    // checkPublish needs to know if the genre is retired, so load the full genre row.
    const genre = event.genreId ? await db.genre.findUnique({ where: { id: event.genreId } }) : null;
    const problem = checkPublish({ ...event, genre }, now());
    if (problem) throw new HttpError(400, problem.error, problem.field);

    await db.$transaction(async (tx) => {
      await tx.event.update({ where: { id }, data: { status: 'PUBLISHED' } });
      await audit(user.id, ACTIONS.EVENT_PUBLISHED, 'Event', id, { title: event.title }, tx);
    });
    return { status: 200, body: { event: await loadEvent(id) } };
  }

  // GET /api/events/mine: this organizer's events, newest first.
  async function listMine(user) {
    const events = await db.event.findMany({
      where: { organizerId: user.id },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: {
        id: true,
        title: true,
        status: true,
        startAt: true,
        endAt: true,
        createdAt: true,
        city: idAndName,
        venue: idAndName,
      },
    });
    const counts = await ticketCounts(events.map((e) => e.id));
    return {
      status: 200,
      body: { events: events.map((e) => ({ ...e, ...(counts.get(e.id) || { ticketsSold: 0, checkedIn: 0 }) })) },
    };
  }

  // Laiba (organizer dashboard, CHCK-04): tickets sold (BOOKED) and checked in per event.
  async function ticketCounts(eventIds) {
    const counts = new Map();
    if (!eventIds.length) return counts;
    const group = (where) =>
      db.ticket.groupBy({ by: ['eventId'], where: { eventId: { in: eventIds }, ...where }, _count: { _all: true } });
    const [sold, came] = await Promise.all([group({ status: 'BOOKED' }), group({ checkedInAt: { not: null } })]);
    for (const id of eventIds) counts.set(id, { ticketsSold: 0, checkedIn: 0 });
    for (const row of sold) counts.get(row.eventId).ticketsSold = row._count._all;
    for (const row of came) counts.get(row.eventId).checkedIn = row._count._all;
    return counts;
  }

  // GET /api/events/:id: published (and cancelled) events are public; a draft is shown only to
  // its owner. Everyone else gets 404, so they can't even tell the draft exists.
  // Cancelled events stay visible so ticket holders can see that, and why (Laiba, Sprint 2).
  // seatsLeft (Laiba, Sprint 2): capacity minus booked tickets and unpaid ones still inside
  // their 10-minute hold. Only for published events; null otherwise.
  async function getOne(user, id) {
    const event = await loadEvent(id);
    const isOwner = Boolean(user && event && event.organizerId === user.id);
    if (!event || (event.status === 'DRAFT' && !isOwner)) throw new HttpError(404, 'Event not found', null);
    let seatsLeft = null;
    if (event.status === 'PUBLISHED' && Number.isInteger(event.capacity)) {
      const taken = await db.ticket.count({ where: { eventId: id, ...holdsSeat(now()) } });
      seatsLeft = Math.max(0, event.capacity - taken);
    }
    return { status: 200, body: { event: { ...event, seatsLeft } } };
  }

  // POST /api/events/:id/cancel  { reason? }  (Laiba, Sprint 2)
  // Only the organizer, only a published event, and only up to 24 hours before it starts (team rule). The event becomes CANCELLED:
  // it leaves the calendar, nobody can book, pay or check in, and every ticket holder is emailed.
  // Tickets are kept as they are, so attendees see "Event cancelled" on their dashboard.
  // Unpaid payments are marked FAILED (payments are a mock, so no money needs refunding).
  async function cancel(user, id, body) {
    const event = await findOwned(user, id);
    if (event.status === 'CANCELLED') throw new HttpError(409, 'This event is already cancelled', null);
    if (event.status !== 'PUBLISHED') throw new HttpError(409, 'Only a published event can be cancelled', null);
    if (event.endAt && new Date(event.endAt) <= now()) throw new HttpError(409, 'This event has already ended', null);
    if (event.startAt && new Date(event.startAt).getTime() - now().getTime() <= CANCEL_NOTICE_MS) {
      throw new HttpError(409, 'An event can only be cancelled more than 24 hours before it starts', null);
    }

    const raw = body && typeof body === 'object' ? body.reason : undefined;
    if (raw !== undefined && raw !== null && typeof raw !== 'string') throw new HttpError(400, 'Reason must be text', 'reason');
    const reason = (raw || '').trim() || null;
    if (reason && reason.length > 300) throw new HttpError(400, 'Reason can be at most 300 characters', 'reason');

    const at = now();
    await db.$transaction(async (tx) => {
      await tx.event.update({ where: { id }, data: { status: 'CANCELLED', cancelledAt: at, cancelReason: reason } });
      await tx.payment.updateMany({ where: { status: 'PENDING', ticket: { eventId: id } }, data: { status: 'FAILED' } });
      await audit(user.id, ACTIONS.EVENT_CANCELLED, 'Event', id, { title: event.title, reason }, tx);
    });

    // Emails go out in the background; a failed email never undoes the cancel (NFR-08).
    Promise.resolve()
      .then(() => notifyEventCancelled(id))
      .catch((err) => console.error('notifyEventCancelled failed:', err.message));

    return { status: 200, body: { event: await loadEvent(id) } };
  }

  return { create, update, publish, listMine, getOne, cancel };
}

module.exports = { createEventService, EVENT_INCLUDE };
