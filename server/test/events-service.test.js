// Ushna: tests for the event and venue APIs, using a pretend database (no Postgres needed).
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { createEventService } = require('../src/events/service');
const { createPlacesService } = require('../src/events/places');
const { cleanEventInput } = require('../src/events/input');

const ACTIONS = { EVENT_CREATE: 'EVENT_CREATE', EVENT_EDIT: 'EVENT_EDIT', EVENT_PUBLISHED: 'EVENT_PUBLISHED', EVENT_CANCELLED: 'EVENT_CANCELLED', VENUE_CREATE: 'VENUE_CREATE' };
const NOW = new Date('2026-11-14T10:00:00+05:00');
const HIRA = { id: 3, role: 'ORGANIZER' }; // our organizer
const BILAL = { id: 4, role: 'ORGANIZER' }; // another organizer

// A tiny in-memory stand-in for the Prisma calls the services make.
function fakeDb() {
  const s = {
    events: [],
    tiers: [],
    tickets: [],
    audits: [],
    cities: [{ id: 1, name: 'Karachi', active: true }, { id: 2, name: 'Lahore', active: true }, { id: 5, name: 'Quetta', active: false }],
    genres: [{ id: 1, name: 'Music', retired: false }, { id: 9, name: 'Old', retired: true }],
    venues: [{ id: 3, name: 'Alhamra', address: 'The Mall', cityId: 2, type: 'HALL' }, { id: 4, name: 'Expo Karachi', address: 'University Rd', cityId: 1, type: 'HALL' }],
  };
  let ids = { event: 1, tier: 1, venue: 10, clock: 0 };
  const byId = (list, id) => list.find((x) => x.id === id) ?? null;
  const full = (e) => e && {
    ...e,
    genre: byId(s.genres, e.genreId),
    venue: byId(s.venues, e.venueId),
    city: byId(s.cities, e.cityId),
    tiers: s.tiers.filter((t) => t.eventId === e.id),
  };

  const db = {
    s,
    event: {
      async create({ data }) {
        const { tiers, ...rest } = data;
        const e = { id: ids.event++, title: null, description: null, genreId: null, venueId: null, cityId: null, startAt: null, endAt: null, capacity: null, createdAt: new Date(ids.clock++), ...rest };
        s.events.push(e);
        for (const t of tiers?.create ?? []) s.tiers.push({ id: ids.tier++, eventId: e.id, ...t });
        return { ...e };
      },
      async findUnique({ where }) { return full(byId(s.events, where.id)); },
      async update({ where, data }) { const e = byId(s.events, where.id); Object.assign(e, data); return { ...e }; },
      async findMany({ where }) {
        return s.events.filter((e) => e.organizerId === where.organizerId).sort((a, b) => b.createdAt - a.createdAt).map(full);
      },
    },
    ticket: {
      // Enough of Prisma's count for seats left: { eventId, OR: [{ status }, { status, createdAt: { gt } }] }.
      async count({ where }) {
        const one = (t, w) => (w.status === undefined || t.status === w.status) && (!w.createdAt || t.createdAt > w.createdAt.gt);
        return s.tickets.filter((t) => t.eventId === where.eventId && (!where.OR || where.OR.some((w) => one(t, w)))).length;
      },
      // Enough of Prisma's groupBy for the organizer dashboard counts.
      async groupBy({ where }) {
        const rows = s.tickets.filter((t) => where.eventId.in.includes(t.eventId)
          && (where.status === undefined || t.status === where.status)
          && (where.checkedInAt === undefined || t.checkedInAt !== null));
        const byEvent = new Map();
        for (const t of rows) byEvent.set(t.eventId, (byEvent.get(t.eventId) || 0) + 1);
        return [...byEvent].map(([eventId, n]) => ({ eventId, _count: { _all: n } }));
      },
    },
    payment: {
      async updateMany({ where, data }) { s.paymentUpdates = [...(s.paymentUpdates || []), { where, data }]; return { count: 0 }; },
    },
    ticketTier: {
      async deleteMany({ where }) { s.tiers = s.tiers.filter((t) => t.eventId !== where.eventId); },
      async createMany({ data }) { for (const t of data) s.tiers.push({ id: ids.tier++, ...t }); },
    },
    venue: {
      async findUnique({ where }) { return byId(s.venues, where.id); },
      async findMany({ where }) { return s.venues.filter((v) => v.cityId === where.cityId); },
      async create({ data }) { const v = { id: ids.venue++, ...data }; s.venues.push(v); return v; },
    },
    genre: {
      async findUnique({ where }) { return byId(s.genres, where.id); },
      async findMany() { return s.genres.filter((g) => !g.retired); },
    },
    city: {
      async findUnique({ where }) { return byId(s.cities, where.id); },
      async findMany() { return s.cities.filter((c) => c.active); },
    },
    async $transaction(fn) { return fn(db); },
  };
  return db;
}

let db, events, places;
beforeEach(() => {
  db = fakeDb();
  const audit = async (actorId, action, targetType, targetId) => { db.s.audits.push({ actorId, action, targetType, targetId }); };
  events = createEventService({ db, audit, ACTIONS, now: () => NOW });
  places = createPlacesService({ db, audit, ACTIONS });
});

// Runs fn and returns the HttpError it throws (fails the test if it doesn't throw).
async function refused(fn) {
  try { await fn(); } catch (err) { return err; }
  assert.fail('expected the request to be refused');
}

const READY = {
  title: 'Lahore Music Night',
  description: 'Live bands and food stalls.',
  genreId: 1,
  venueId: 3,
  startAt: '2026-12-01T19:00:00+05:00',
  endAt: '2026-12-01T23:00:00+05:00',
  capacity: 200,
  tiers: [{ type: 'BASIC', price: 1500, limit: 150 }, { type: 'SPECIAL_GUEST', price: 0 }],
};

async function publishedEvent() {
  const { body } = await events.create(HIRA, READY);
  await events.publish(HIRA, body.event.id);
  return body.event.id;
}

// ---------- Create ----------

test('TC-EVNT-03: a draft with empty fields is saved', async () => {
  const { status, body } = await events.create(HIRA, {});
  assert.equal(status, 201);
  assert.equal(body.event.status, 'DRAFT');
  assert.equal(body.event.organizerId, 3);
  assert.deepEqual(db.s.audits.map((a) => a.action), ['EVENT_CREATE']);
});

test('TC-EVNT-07: the city is copied from the venue, and a city sent by the user is ignored', async () => {
  const { body } = await events.create(HIRA, { venueId: 3, cityId: 1, status: 'PUBLISHED', organizerId: 99 });
  assert.equal(body.event.cityId, 2); // Alhamra is in Lahore
  assert.equal(body.event.status, 'DRAFT');
  assert.equal(body.event.organizerId, 3);
});

test('TC-EVNT-07: changing the venue changes the city too', async () => {
  const { body } = await events.create(HIRA, { venueId: 3 });
  const after = await events.update(HIRA, body.event.id, { venueId: 4 });
  assert.equal(after.body.event.cityId, 1); // Expo Karachi
});

test('a venue or genre that does not exist (or is retired) is refused', async () => {
  assert.equal((await refused(() => events.create(HIRA, { venueId: 77 }))).field, 'venueId');
  assert.equal((await refused(() => events.create(HIRA, { genreId: 9 }))).field, 'genreId');
});

test('a too-long title is refused even in a draft', async () => {
  const err = await refused(() => events.create(HIRA, { title: 'x'.repeat(101) }));
  assert.equal(err.status, 400);
  assert.equal(err.field, 'title');
});

test('TC-EVNT-05: two Basic tiers are refused', async () => {
  const err = await refused(() => events.create(HIRA, { tiers: [{ type: 'BASIC', price: 1 }, { type: 'BASIC', price: 2 }] }));
  assert.equal(err.status, 400);
  assert.equal(err.field, 'tiers.1.type');
});

test('TC-EVNT-05: tier limits above capacity are refused', async () => {
  const err = await refused(() => events.create(HIRA, { capacity: 10, tiers: [{ type: 'BASIC', price: 1, limit: 20 }] }));
  assert.equal(err.field, 'tiers');
});

test('TC-EVNT-06: a Special Guest tier with a price is refused', async () => {
  const err = await refused(() => events.create(HIRA, { tiers: [{ type: 'SPECIAL_GUEST', price: 500 }] }));
  assert.equal(err.field, 'tiers.0.price');
});

// ---------- Edit ----------

test('TC-EVNT-10: another organizer editing my event gets 403', async () => {
  const { body } = await events.create(HIRA, {});
  const err = await refused(() => events.update(BILAL, body.event.id, { title: 'Mine now' }));
  assert.equal(err.status, 403);
});

test('editing an event that does not exist gets 404', async () => {
  assert.equal((await refused(() => events.update(HIRA, 999, {}))).status, 404);
});

test('a draft can change anything, and the tiers are replaced', async () => {
  const { body } = await events.create(HIRA, READY);
  const after = await events.update(HIRA, body.event.id, { title: 'New title here', tiers: [{ type: 'VIP', price: 5000 }] });
  assert.equal(after.body.event.title, 'New title here');
  assert.deepEqual(after.body.event.tiers.map((t) => t.type), ['VIP']);
  assert.equal(db.s.audits.at(-1).action, 'EVENT_EDIT');
});

// ---------- Publish ----------

test('TC-EVNT-04: publishing with no capacity names capacity', async () => {
  const { body } = await events.create(HIRA, { ...READY, capacity: null });
  const err = await refused(() => events.publish(HIRA, body.event.id));
  assert.equal(err.status, 400);
  assert.equal(err.field, 'capacity');
});

test('TC-EVNT-04: publishing with a start in the past names startAt', async () => {
  const { body } = await events.create(HIRA, { ...READY, startAt: '2026-11-01T19:00:00+05:00' });
  assert.equal((await refused(() => events.publish(HIRA, body.event.id))).field, 'startAt');
});

test('TC-EVNT-04: publishing with no tiers names tiers', async () => {
  const { body } = await events.create(HIRA, { ...READY, tiers: [] });
  assert.equal((await refused(() => events.publish(HIRA, body.event.id))).field, 'tiers');
});

test('a complete draft publishes and is logged', async () => {
  const { body } = await events.create(HIRA, READY);
  const res = await events.publish(HIRA, body.event.id);
  assert.equal(res.body.event.status, 'PUBLISHED');
  assert.equal(db.s.audits.at(-1).action, 'EVENT_PUBLISHED');
});

test('a genre retired after saving the draft blocks publishing', async () => {
  const { body } = await events.create(HIRA, READY);
  db.s.genres[0].retired = true;
  assert.equal((await refused(() => events.publish(HIRA, body.event.id))).field, 'genreId');
});

test('only the owner can publish', async () => {
  const { body } = await events.create(HIRA, READY);
  assert.equal((await refused(() => events.publish(BILAL, body.event.id))).status, 403);
});

// ---------- Editing after publishing ----------

test('TC-EVNT-08: changing the date of a published event names startAt', async () => {
  const id = await publishedEvent();
  const err = await refused(() => events.update(HIRA, id, { startAt: '2026-12-05T19:00:00+05:00' }));
  assert.equal(err.field, 'startAt');
  assert.match(err.message, /Date can't change/);
});

test('TC-EVNT-09: capacity of a published event can go up but not down', async () => {
  const id = await publishedEvent();
  const up = await events.update(HIRA, id, { capacity: 300 });
  assert.equal(up.body.event.capacity, 300);
  assert.equal((await refused(() => events.update(HIRA, id, { capacity: 100 }))).field, 'capacity');
});

test('published: the whole form sent back unchanged plus a new description is fine', async () => {
  const id = await publishedEvent();
  const { tiers, ...form } = READY; // the edit page never sends tiers for published events
  const res = await events.update(HIRA, id, { ...form, description: 'Now with fireworks.' });
  assert.equal(res.body.event.description, 'Now with fireworks.');
});

test('published: sending tiers or an empty description is refused', async () => {
  const id = await publishedEvent();
  assert.equal((await refused(() => events.update(HIRA, id, { tiers: READY.tiers }))).field, 'tiers');
  assert.equal((await refused(() => events.update(HIRA, id, { description: '' }))).field, 'description');
});

// ---------- Reading ----------

test('a draft is hidden (404) from guests and other organizers, but shown to its owner', async () => {
  const { body } = await events.create(HIRA, { title: 'Secret plan' });
  assert.equal((await refused(() => events.getOne(null, body.event.id))).status, 404);
  assert.equal((await refused(() => events.getOne(BILAL, body.event.id))).status, 404);
  assert.equal((await events.getOne(HIRA, body.event.id)).body.event.title, 'Secret plan');
});

test('a published event is public, with venue, city, genre and tiers', async () => {
  const id = await publishedEvent();
  const { body } = await events.getOne(null, id);
  assert.equal(body.event.venue.name, 'Alhamra');
  assert.equal(body.event.city.name, 'Lahore');
  assert.equal(body.event.genre.name, 'Music');
  assert.equal(body.event.tiers.length, 2);
});

test('my events lists only my own, newest first', async () => {
  await events.create(HIRA, { title: 'First one' });
  await events.create(BILAL, { title: 'Not mine' });
  await events.create(HIRA, { title: 'Second one' });
  const { body } = await events.listMine(HIRA);
  assert.deepEqual(body.events.map((e) => e.title), ['Second one', 'First one']);
});

test('TC-DASH-02 my events include tickets sold (booked only) and how many checked in', async () => {
  const a = (await events.create(HIRA, { title: 'With tickets' })).body.event;
  const b = (await events.create(HIRA, { title: 'No tickets' })).body.event;
  const seen = new Date('2026-12-01T18:05:00+05:00');
  db.s.tickets.push(
    { eventId: a.id, status: 'BOOKED', checkedInAt: seen },
    { eventId: a.id, status: 'BOOKED', checkedInAt: null },
    { eventId: a.id, status: 'PENDING', checkedInAt: null }, // not paid yet: not sold
    { eventId: a.id, status: 'CANCELLED', checkedInAt: null },
    { eventId: 999, status: 'BOOKED', checkedInAt: null }, // someone else's event
  );
  const { body } = await events.listMine(HIRA);
  const byTitle = Object.fromEntries(body.events.map((e) => [e.title, e]));
  assert.equal(byTitle['With tickets'].ticketsSold, 2);
  assert.equal(byTitle['With tickets'].checkedIn, 1);
  assert.equal(byTitle['No tickets'].ticketsSold, 0);
  assert.equal(byTitle['No tickets'].checkedIn, 0);
  assert.ok(b.id);
});

// ---------- Lookups and venues ----------

test('lookups returns only active cities and genres that are not retired', async () => {
  const { body } = await places.lookups();
  assert.deepEqual(body.cities.map((c) => c.name), ['Karachi', 'Lahore']);
  assert.deepEqual(body.genres.map((g) => g.name), ['Music']);
});

test('venues for a city; a missing or bad cityId is refused', async () => {
  assert.deepEqual((await places.venuesInCity('2')).body.venues.map((v) => v.name), ['Alhamra']);
  assert.equal((await refused(() => places.venuesInCity(undefined))).field, 'cityId');
  assert.equal((await refused(() => places.venuesInCity('abc'))).field, 'cityId');
});

test('adding a venue: needs a name, an address, a type and an active city', async () => {
  assert.equal((await refused(() => places.createVenue(HIRA, { address: 'x', cityId: 1, type: 'HALL' }))).field, 'name');
  assert.equal((await refused(() => places.createVenue(HIRA, { name: 'Hall', address: 'x', cityId: 5, type: 'HALL' }))).field, 'cityId');
  assert.equal((await refused(() => places.createVenue(HIRA, { name: 'Hall', address: 'x', cityId: 1, type: 'HALL', contactEmail: 'nope' }))).field, 'contactEmail');

  const { status, body } = await places.createVenue(HIRA, { name: ' New Hall ', address: 'Clifton', cityId: 1, type: 'OUTDOOR' });
  assert.equal(status, 201);
  assert.equal(body.venue.name, 'New Hall');
  assert.equal(body.venue.type, 'OUTDOOR');
  assert.equal(db.s.audits.at(-1).action, 'VENUE_CREATE');
});

// ---------- Cleaning the form input ----------

test('numbers sent as text are accepted; bad dates are refused', () => {
  assert.equal(cleanEventInput({ capacity: '50' }).data.capacity, 50);
  assert.equal(cleanEventInput({ startAt: 'tomorrow' }).field, 'startAt');
  assert.equal(cleanEventInput({ title: '   ' }).data.title, null);
});

// ---------- Venue type (Sprint 2, CR-01) ----------

test('TC-VEN-01: adding a venue without a type is refused', async () => {
  const err = await refused(() => places.createVenue(HIRA, { name: 'Courtyard', address: 'IBA', cityId: 1 }));
  assert.equal(err.status, 400);
  assert.equal(err.field, 'type');
  assert.match(err.message, /venue type/);
});

test('TC-VEN-02: a venue type that is not allowed is refused', async () => {
  for (const type of ['BEACH', 'indoor', 42, ['HALL']]) {
    const err = await refused(() => places.createVenue(HIRA, { name: 'Courtyard', address: 'IBA', cityId: 1, type }));
    assert.equal(err.field, 'type');
  }
});

test('TC-VEN-03: the event and the venue list include the venue type', async () => {
  const { body } = await events.create(HIRA, { venueId: 3 });
  assert.equal(body.event.venue.type, 'HALL');
  const list = await places.venuesInCity('2');
  assert.equal(list.body.venues[0].type, 'HALL');
});

// ---------- Seats left and cancelling an event (Laiba, Sprint 2) ----------

test('TC-SEATS-01: seats left = capacity minus booked tickets and unpaid ones still inside 10 minutes', async () => {
  const id = await publishedEvent();
  const cap = db.s.events.find((e) => e.id === id).capacity;
  const minutesAgo = (m) => new Date(NOW.getTime() - m * 60000);
  db.s.tickets.push(
    { eventId: id, status: 'BOOKED', createdAt: minutesAgo(60) },
    { eventId: id, status: 'PENDING', createdAt: minutesAgo(3) }, // still held
    { eventId: id, status: 'PENDING', createdAt: minutesAgo(11) }, // hold ran out: seat is free
    { eventId: id, status: 'CANCELLED', createdAt: minutesAgo(30) },
    { eventId: 999, status: 'BOOKED', createdAt: minutesAgo(1) },
  );
  const { body } = await events.getOne(null, id);
  assert.equal(body.event.seatsLeft, cap - 2);
});

test('TC-SEATS-02: seats left is null for a draft (owner view)', async () => {
  const { body: created } = await events.create(HIRA, { title: 'Half done' });
  const { body } = await events.getOne(HIRA, created.event.id);
  assert.equal(body.event.seatsLeft, null);
});

test('TC-CANCEL-01: the organizer cancels a published event with a reason; it is logged and attendees are emailed', async () => {
  const notified = [];
  events = createEventService({ db, audit: async (a, action) => db.s.audits.push({ action }), ACTIONS, now: () => NOW, notifyEventCancelled: (id) => notified.push(id) });
  const id = await publishedEvent();
  const { status, body } = await events.cancel(HIRA, id, { reason: '  Venue flooded  ' });
  assert.equal(status, 200);
  assert.equal(body.event.status, 'CANCELLED');
  assert.equal(body.event.cancelReason, 'Venue flooded');
  assert.deepEqual(body.event.cancelledAt, NOW);
  assert.ok(db.s.audits.some((a) => a.action === 'EVENT_CANCELLED'));
  assert.deepEqual(db.s.paymentUpdates[0], { where: { status: 'PENDING', ticket: { eventId: id } }, data: { status: 'FAILED' } });
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(notified, [id]);
});

test('TC-CANCEL-02: a reason is optional', async () => {
  const id = await publishedEvent();
  const { body } = await events.cancel(HIRA, id, {});
  assert.equal(body.event.status, 'CANCELLED');
  assert.equal(body.event.cancelReason, null);
});

test('TC-CANCEL-03: another organizer cannot cancel it (403)', async () => {
  const id = await publishedEvent();
  const err = await refused(() => events.cancel(BILAL, id, {}));
  assert.equal(err.status, 403);
});

test('TC-CANCEL-04: a draft, an already cancelled event and an ended event cannot be cancelled', async () => {
  const draft = (await events.create(HIRA, { title: 'Draft only' })).body.event.id;
  assert.equal((await refused(() => events.cancel(HIRA, draft, {}))).message, 'Only a published event can be cancelled');

  const id = await publishedEvent();
  await events.cancel(HIRA, id, {});
  assert.equal((await refused(() => events.cancel(HIRA, id, {}))).message, 'This event is already cancelled');

  const other = await publishedEvent();
  const later = createEventService({ db, audit: async () => {}, ACTIONS, now: () => new Date('2030-01-01T00:00:00Z') });
  assert.equal((await refused(() => later.cancel(HIRA, other, {}))).message, 'This event has already ended');
});

test('TC-CANCEL-05: a reason over 300 characters, or not text, is refused', async () => {
  const id = await publishedEvent();
  const long = await refused(() => events.cancel(HIRA, id, { reason: 'x'.repeat(301) }));
  assert.equal(long.field, 'reason');
  const notText = await refused(() => events.cancel(HIRA, id, { reason: 42 }));
  assert.equal(notText.message, 'Reason must be text');
});

test('TC-CANCEL-06: a cancelled event stays public (no seats), but cannot be edited or published again', async () => {
  const id = await publishedEvent();
  await events.cancel(HIRA, id, {});
  const { body } = await events.getOne(null, id);
  assert.equal(body.event.status, 'CANCELLED');
  assert.equal(body.event.seatsLeft, null);
  assert.equal((await refused(() => events.update(HIRA, id, { description: 'New text' }))).status, 409);
  assert.equal((await refused(() => events.publish(HIRA, id))).status, 409);
});

test('TC-CANCEL-07: cancel only MORE than 24 hours before start (24h 1m yes; 24h 0m and 23h 59m no)', async () => {
  const id = await publishedEvent(); // starts 1 Dec, 7 pm PKT
  const start = new Date('2026-12-01T19:00:00+05:00').getTime();
  const at = (ms) => createEventService({ db, audit: async () => {}, ACTIONS, now: () => new Date(ms) });
  const msg = 'An event can only be cancelled more than 24 hours before it starts';
  assert.equal((await refused(() => at(start - 23 * 3600000 - 59 * 60000).cancel(HIRA, id, {}))).message, msg);
  assert.equal((await refused(() => at(start - 24 * 3600000).cancel(HIRA, id, {}))).message, msg);
  const { body } = await at(start - 24 * 3600000 - 60000).cancel(HIRA, id, {});
  assert.equal(body.event.status, 'CANCELLED');
});
test('TC-EDT-11: a published edit logs only the fields that really changed', async () => {
  const id = await publishedEvent();
  const logged = [];
  const svc = createEventService({ db, audit: async (a, action, type, targetId, details) => logged.push({ action, details }), ACTIONS, now: () => NOW });
  const current = db.s.events.find((e) => e.id === id);
  await svc.update(HIRA, id, { description: 'Now with fireworks.', capacity: current.capacity });
  assert.deepEqual(logged.at(-1), { action: 'EVENT_EDIT', details: { fields: ['description'] } });
});