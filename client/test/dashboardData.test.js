// Tests for the dashboard data rules (TC-DASH-01 / TC-DASH-02 logic).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toTickets, hasEnded, ticketState, certificateUrl, splitTickets, eventCounts, venueTypeLabel } from '../src/lib/dashboardData.js';

const now = new Date('2026-12-10T12:00:00+05:00');
const ev = (id, start, end, extra = {}) => ({ id, title: `Event ${id}`, startAt: start, endAt: end, status: 'PUBLISHED', ...extra });
const tk = (id, event, extra = {}) => ({ id, status: 'BOOKED', checkedInAt: null, tier: { type: 'BASIC', price: 0 }, event, ...extra });

const future1 = ev(1, '2026-12-20T18:00:00+05:00', '2026-12-20T21:00:00+05:00');
const future2 = ev(2, '2026-12-12T18:00:00+05:00', '2026-12-12T21:00:00+05:00');
const pastA = ev(3, '2026-12-01T18:00:00+05:00', '2026-12-01T21:00:00+05:00');
const pastB = ev(4, '2026-12-05T18:00:00+05:00', '2026-12-05T21:00:00+05:00');
const cancelled = ev(5, '2026-12-15T18:00:00+05:00', '2026-12-15T21:00:00+05:00', { status: 'CANCELLED' });

test('toTickets accepts a list or { tickets } and drops broken rows', () => {
  assert.equal(toTickets([tk(1, future1)]).length, 1);
  assert.equal(toTickets({ tickets: [tk(1, future1), { id: 2 }] }).length, 1);
  assert.deepEqual(toTickets(null), []);
  assert.deepEqual(toTickets({}), []);
});

test('hasEnded uses the end time, or the start time when there is no end', () => {
  assert.equal(hasEnded(future1, now), false);
  assert.equal(hasEnded(pastA, now), true);
  assert.equal(hasEnded(ev(9, '2026-12-01T10:00:00+05:00', null), now), true);
  assert.equal(hasEnded({}, now), false);
});

test('TC-DASH-01 upcoming shows future tickets, soonest first', () => {
  const { upcoming } = splitTickets([tk(1, future1), tk(2, future2), tk(3, pastA, { checkedInAt: '2026-12-01T18:05:00+05:00' })], now);
  assert.deepEqual(upcoming.map((t) => t.id), [2, 1]);
});

test('TC-DASH-01 past shows only events that ended and you were checked in at, newest first', () => {
  const tickets = [
    tk(3, pastA, { checkedInAt: '2026-12-01T18:05:00+05:00' }),
    tk(4, pastB, { checkedInAt: '2026-12-05T18:10:00+05:00' }),
    tk(5, ev(6, '2026-12-03T18:00:00+05:00', '2026-12-03T21:00:00+05:00')), // ended, never came
  ];
  const { past, upcoming } = splitTickets(tickets, now);
  assert.deepEqual(past.map((t) => t.id), [4, 3]);
  assert.equal(upcoming.length, 0);
});

test('TC-DASH-01 certificates are the past tickets that have a certificate link', () => {
  const tickets = [
    tk(3, pastA, { checkedInAt: '2026-12-01T18:05:00+05:00', certificate: { code: 'ABC', url: '/api/certificates/3' } }),
    tk(4, pastB, { checkedInAt: '2026-12-05T18:10:00+05:00', certificate: null }),
  ];
  const { certificates } = splitTickets(tickets, now);
  assert.deepEqual(certificates.map((t) => t.id), [3]);
});

test('a cancelled ticket for a future event is not listed, a cancelled event still is', () => {
  const { upcoming } = splitTickets([tk(1, future1, { status: 'CANCELLED' }), tk(5, cancelled)], now);
  assert.deepEqual(upcoming.map((t) => t.id), [5]);
  assert.equal(ticketState(upcoming[0]), 'Event cancelled');
});

test('ticketState gives the CHCK-02 words', () => {
  assert.equal(ticketState(tk(1, future1)), 'Valid');
  assert.equal(ticketState(tk(1, pastA, { checkedInAt: '2026-12-01T18:05:00+05:00' })), 'Used');
  assert.equal(ticketState(tk(1, future1, { status: 'CANCELLED' })), 'Cancelled');
  assert.equal(ticketState(tk(1, future1, { status: 'PENDING' })), 'Waiting for payment');
  assert.equal(ticketState(tk(1, cancelled)), 'Event cancelled');
});

test('certificateUrl reads certificate.url or certificateUrl', () => {
  assert.equal(certificateUrl({ certificate: { url: '/a' } }), '/a');
  assert.equal(certificateUrl({ certificateUrl: '/b' }), '/b');
  assert.equal(certificateUrl({}), null);
});

test('TC-DASH-02 eventCounts reads tickets sold and checked in, or null when not sent yet', () => {
  assert.deepEqual(eventCounts({ ticketsSold: 40, checkedIn: 12 }), { sold: 40, checkedIn: 12 });
  assert.deepEqual(eventCounts({ stats: { sold: 5, checkedIn: 0 } }), { sold: 5, checkedIn: 0 });
  assert.deepEqual(eventCounts({ _count: { tickets: 7 } }), { sold: 7, checkedIn: null });
  assert.deepEqual(eventCounts({}), { sold: null, checkedIn: null });
});

test('pending (not paid yet) tickets show in upcoming as waiting for payment', () => {
  const { upcoming } = splitTickets([tk(1, future1, { status: 'PENDING' })], now);
  assert.equal(upcoming.length, 1);
  assert.equal(ticketState(upcoming[0]), 'Waiting for payment');
});

test('venueTypeLabel turns the enum into words', () => {
  assert.equal(venueTypeLabel('CONFERENCE_ROOM'), 'Conference room');
  assert.equal(venueTypeLabel('HALL'), 'Hall');
  assert.equal(venueTypeLabel('OPEN_GROUND'), 'Open ground');
  assert.equal(venueTypeLabel(undefined), '');
});

test('an unpaid ticket whose 10-minute hold ran out says "Not paid in time" (Laiba, Sprint 2)', () => {
  const t = { id: 9, status: 'CANCELLED', payment: { status: 'FAILED' }, checkedInAt: null, event: { id: 1, status: 'PUBLISHED', startAt: '2030-01-01T10:00:00Z', endAt: '2030-01-01T12:00:00Z' } };
  assert.equal(ticketState(t), 'Not paid in time');
});
