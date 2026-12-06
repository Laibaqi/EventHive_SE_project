// Laiba: data helpers for the attendee and organizer dashboards (Sprint 2).
// Kept separate from the pages so the rules can be tested without a browser.
//
// What the dashboards read from the server:
//
//   GET /api/tickets/mine  (Huzaifa, PR #27)  ->  { tickets: [ticket] }
//     ticket = { id, status: PENDING | BOOKED | CANCELLED, checkedInAt, tier: { type, price },
//                event: { id, title, startAt, endAt, status, venue: { name, type }, city: { name } },
//                certificate: { code, url } | null }   <- certificate link: Zain (not in the API yet)
//
//   GET /api/events/mine   (Ushna's route, counts added by Laiba)
//     event = { ..., ticketsSold, checkedIn }
//
// checkedInAt is filled in by Ushna's check-in. Missing fields just leave a section empty.

// Accept [..] or { tickets: [..] }.
export function toTickets(data) {
  const list = Array.isArray(data) ? data : (data && data.tickets) || [];
  return list.filter((t) => t && t.event);
}

const time = (iso) => (iso ? new Date(iso).getTime() : NaN);

// An event counts as over once its end time (or start time, if no end) has passed.
export function hasEnded(event, now = new Date()) {
  const end = time(event && (event.endAt || event.startAt));
  return Number.isFinite(end) && end < now.getTime();
}

// Words for a ticket's state (CHCK-02: valid, used, event cancelled).
export function ticketState(ticket) {
  if (ticket.event && ticket.event.status === 'CANCELLED') return 'Event cancelled';
  // An unpaid ticket whose 10-minute hold ran out (its payment is FAILED) - Laiba, Sprint 2.
  if (ticket.status === 'CANCELLED' && ticket.payment && ticket.payment.status === 'FAILED') return 'Not paid in time';
  if (ticket.status === 'CANCELLED') return 'Cancelled';
  if (ticket.checkedInAt) return 'Used';
  if (ticket.status === 'BOOKED') return 'Valid';
  if (ticket.status === 'PENDING') return 'Waiting for payment';
  return ticket.status || 'Unknown';
}

export function certificateUrl(ticket) {
  return (ticket.certificate && ticket.certificate.url) || ticket.certificateUrl || null;
}

// Splits the attendee's tickets into the three dashboard sections.
//   upcoming:     booked or pending (not paid yet) tickets for events that haven't ended (soonest first),
//                 plus tickets whose event was cancelled, so the attendee sees that
//   past:         events that ended and the attendee was checked in at (newest first)
//   certificates: tickets that have a certificate to download (newest first)
export function splitTickets(tickets, now = new Date()) {
  const upcoming = [];
  const past = [];
  for (const t of tickets) {
    const ended = hasEnded(t.event, now);
    const eventCancelled = t.event.status === 'CANCELLED';
    if (!ended && (eventCancelled || t.status === 'BOOKED' || t.status === 'PENDING')) upcoming.push(t);
    else if (ended && t.checkedInAt) past.push(t);
  }
  const byStart = (a, b) => time(a.event.startAt) - time(b.event.startAt);
  upcoming.sort(byStart);
  past.sort((a, b) => byStart(b, a));
  const certificates = past.filter((t) => certificateUrl(t));
  return { upcoming, past, certificates };
}

// Venue type in words (CR-01 venue type, e.g. CONFERENCE_ROOM -> "Conference room").
export function venueTypeLabel(type) {
  if (!type) return '';
  const words = String(type).toLowerCase().split('_').join(' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

// Tickets sold and checked-in count for one event on the organizer dashboard.
// Returns null for a number the server doesn't send yet, so the page can show a dash.
export function eventCounts(event) {
  const num = (...values) => {
    const v = values.find((x) => typeof x === 'number' && Number.isFinite(x));
    return v === undefined ? null : v;
  };
  return {
    sold: num(event.ticketsSold, event.stats && event.stats.sold, event._count && event._count.tickets),
    checkedIn: num(event.checkedIn, event.stats && event.stats.checkedIn),
  };
}
