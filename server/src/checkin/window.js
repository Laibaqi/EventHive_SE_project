// Ushna: when check-in is open for an event. Plain functions, easy to test.
//
// Team brief (Sprint 2): check-in only on the event day.
// Here that means: from 00:00 Pakistan time on the day the event starts, until the event ends
// (or until midnight that night if the event has no end time).
//
// CHECK: SRS v2.2 (CHCK-01, AUTH-04) says "24 hours before start until event end" instead.
// If the team picks the SRS rule, only opensAt() below needs to change:
//   return new Date(new Date(event.startAt).getTime() - 24 * 60 * 60 * 1000);

const PKT_DAY = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Karachi',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
const DAY_MS = 24 * 60 * 60 * 1000;

// Midnight in Pakistan at the start of the day this instant falls on.
function pktMidnight(date) {
  return new Date(`${PKT_DAY.format(new Date(date))}T00:00:00+05:00`);
}

function opensAt(event) {
  return pktMidnight(event.startAt);
}

function closesAt(event) {
  if (event.endAt) return new Date(event.endAt);
  return new Date(pktMidnight(event.startAt).getTime() + DAY_MS);
}

// Returns null when check-in is open, or { error } saying why not.
function checkWindow(event, now = new Date()) {
  if (!event.startAt) return { error: 'This event has no date yet' };
  const t = new Date(now).getTime();
  if (t < opensAt(event).getTime()) return { error: 'Check-in opens on the day of the event' };
  if (t >= closesAt(event).getTime()) return { error: 'This event has ended, so check-in is closed' };
  return null;
}

module.exports = { checkWindow, opensAt, closesAt };
