// Ushna: when check-in is open for an event. Plain functions, easy to test.
//
// SRS v2.2 (CHCK-01, AUTH-04): check-in opens 24 hours before the event starts and closes
// when the event ends (or 24 hours after the start if the event has no end time).

const HOUR_MS = 60 * 60 * 1000;

function opensAt(event) {
  return new Date(new Date(event.startAt).getTime() - 24 * HOUR_MS);
}

function closesAt(event) {
  if (event.endAt) return new Date(event.endAt);
  return new Date(new Date(event.startAt).getTime() + 24 * HOUR_MS);
}

// Returns null when check-in is open, or { error } saying why not.
function checkWindow(event, now = new Date()) {
  if (!event.startAt) return { error: 'This event has no date yet' };
  const t = new Date(now).getTime();
  if (t < opensAt(event).getTime()) return { error: 'Check-in opens 24 hours before the event starts' };
  if (t >= closesAt(event).getTime()) return { error: 'This event has ended, so check-in is closed' };
  return null;
}

module.exports = { checkWindow, opensAt, closesAt };
