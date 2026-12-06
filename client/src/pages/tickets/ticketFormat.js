// Hamza: small helpers for the ticket pages (Get tickets, Checkout, My tickets).
// Prices, tier names and PKT times come from Ushna's eventFormat.js;
// ticket states come from Laiba's dashboardData.js, so the dashboard and My tickets always agree.
import { hasEnded, ticketState, venueTypeLabel } from '../../lib/dashboardData';

// The word shown on a ticket: Valid, Used, Waiting for payment, Event cancelled or Event ended.
export function ticketStatus(ticket, now = new Date()) {
  const state = ticketState(ticket);
  // Laiba's helper doesn't look at the time, so a valid or unpaid ticket for a finished event says "Event ended".
  if ((state === 'Valid' || state === 'Waiting for payment') && hasEnded(ticket.event, now)) return 'Event ended';
  return state;
}

// Only an unpaid ticket for an event that is still on can be paid.
export function canPay(ticket, now = new Date()) {
  return ticketStatus(ticket, now) === 'Waiting for payment';
}

// What the ticket costs: the payment amount when there is one, otherwise the tier price.
export function ticketPrice(ticket) {
  if (ticket.payment) return ticket.payment.amount;
  return ticket.tier ? ticket.tier.price : 0;
}

// "Expo Centre Lahore (Exhibition hall) · Lahore"
export function placeText(event) {
  const venue = event.venue
    ? `${event.venue.name}${event.venue.type ? ` (${venueTypeLabel(event.venue.type)})` : ''}`
    : '';
  return [venue, event.city && event.city.name].filter(Boolean).join(' · ');
}

// Upcoming tickets (soonest first), then past ones (most recent first).
export function splitByDate(tickets, now = new Date()) {
  const startOf = (ticket) => new Date(ticket.event.startAt).getTime();
  const upcoming = tickets.filter((t) => !hasEnded(t.event, now)).sort((a, b) => startOf(a) - startOf(b));
  const past = tickets.filter((t) => hasEnded(t.event, now)).sort((a, b) => startOf(b) - startOf(a));
  return { upcoming, past };
}

// Laiba (Sprint 2): unpaid tickets hold a seat for 10 minutes from booking (server: tickets/hold.js).
export const HOLD_MINUTES = 10;
export function holdEndsAt(ticket) {
  if (!ticket || ticket.status !== 'PENDING' || !ticket.createdAt) return null;
  return new Date(new Date(ticket.createdAt).getTime() + HOLD_MINUTES * 60000);
}
