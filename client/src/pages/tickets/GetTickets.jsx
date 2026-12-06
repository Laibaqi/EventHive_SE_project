// Hamza: the "Tickets" section of Ushna's event page (REGN-01, DISC-03).
// Each tier with its price and a Book button. Free tiers are booked at once; paid tiers go to checkout.
// No Book buttons on drafts, ended events, or for the event's own organizer.
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../../api';
import { useAuth } from '../../auth/AuthContext';
import { hasEnded } from '../../lib/dashboardData';
import { TIER_LABELS, formatPrice, sortTiers } from '../events/eventFormat';
import './tickets.css';

export default function GetTickets({ event, isOwner }) {
  const { user, isLoggedIn } = useAuth();
  const navigate = useNavigate();

  // Special Guest tickets are reserved by the organizer for invited guests (REGN-03, W-43), so they're never shown here.
  const tiers = sortTiers(event.tiers).filter((t) => t.type !== 'SPECIAL_GUEST');
  const isPublished = event.status === 'PUBLISHED';
  const ended = hasEnded(event);
  const canBook = isPublished && !ended && !isOwner;

  // The user's ticket for this event (one ticket per user per event), tagged with the event it was
  // checked for, so a different event never shows an old answer.
  const [mine, setMine] = useState({ eventId: null, ticket: null });
  const needsCheck = isLoggedIn && canBook;
  const checking = needsCheck && mine.eventId !== event.id;

  const [bookingTierId, setBookingTierId] = useState(null); // the tier being booked right now
  const [error, setError] = useState(null); // { message, status } from the API

  useEffect(() => {
    if (!needsCheck) return;
    let ignore = false;
    api
      .get('/api/tickets/mine')
      .then((data) => {
        const found = (data.tickets || []).find((t) => t.event && t.event.id === event.id);
        if (!ignore) setMine({ eventId: event.id, ticket: found || null });
      })
      .catch(() => {
        // Show the Book buttons anyway: the server still refuses a second ticket with a clear message.
        if (!ignore) setMine({ eventId: event.id, ticket: null });
      });
    return () => {
      ignore = true;
    };
  }, [needsCheck, event.id]);

  const myTicket = checking ? null : mine.ticket;
  // A ticket whose 10-minute hold ran out (CANCELLED) doesn't stop booking again (Laiba, Sprint 2).
  const holdRanOut = myTicket && myTicket.status === 'CANCELLED';
  const soldOut = event.seatsLeft === 0;
  const showBook = canBook && !soldOut && (!myTicket || holdRanOut);
  const busy = bookingTierId !== null;

  async function book(tier) {
    if (!isLoggedIn) {
      // Login reads state.from and sends the user back to this event afterwards.
      navigate('/login', { state: { from: `/events/${event.id}` } });
      return;
    }

    setError(null);
    setBookingTierId(tier.id); // disables every Book button, so one click can't book twice
    try {
      const data = await api.post(`/api/events/${event.id}/tickets`, { tierId: tier.id });
      if (data.paymentRequired) {
        navigate(`/checkout/${data.ticket.id}`);
      } else {
        navigate('/tickets', { state: { notice: 'Your ticket is booked' } });
      }
    } catch (err) {
      setError({ message: err.error, status: err.status });
      setBookingTierId(null);
    }
  }

  return (
    // event-card is Ushna's card style, so this section looks like the others on her page.
    <section className="event-card tickets-section">
      <h2>Tickets</h2>

      {tiers.length === 0 ? (
        <p className="muted">No ticket types yet.</p>
      ) : (
        <ul className="tickets-tiers">
          {tiers.map((tier) => (
            <li key={tier.id} className="tickets-tier">
              <span className="tickets-tier-name">{TIER_LABELS[tier.type] || tier.type}</span>
              <strong className="tickets-tier-price">{formatPrice(tier.price)}</strong>
              {showBook && (
                <button
                  type="button"
                  className="button tickets-book"
                  disabled={busy || checking}
                  onClick={() => book(tier)}
                >
                  {bookingTierId === tier.id ? 'Booking…' : 'Book'}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {isPublished && ended && <p className="tickets-note">This event has ended.</p>}
      {canBook && soldOut && !(myTicket && !holdRanOut) && <p className="tickets-note">Sold out: no seats left.</p>}

      {myTicket && myTicket.status === 'PENDING' && (
        <p className="tickets-note">
          You have a ticket waiting for payment. Pay within 10 minutes of booking or the seat is released.{' '}
          <Link to={`/checkout/${myTicket.id}`}>Pay now</Link>
        </p>
      )}
      {myTicket && myTicket.status === 'CANCELLED' && (
        <p className="tickets-note">
          Your earlier booking wasn't paid within 10 minutes, so the seat was released.{' '}
          {soldOut ? 'There are no seats left now.' : 'You can book again below.'}
        </p>
      )}
      {myTicket && myTicket.status !== 'PENDING' && myTicket.status !== 'CANCELLED' && (
        <p className="tickets-note">
          You have a ticket for this event. <Link to="/tickets">My tickets</Link>
        </p>
      )}

      {error && (
        <p className="tickets-error" role="alert">
          {error.message}
          {/* 403 = email not verified yet (AUTH-05): offer the way to fix it. */}
          {error.status === 403 && user && (
            <>
              {' '}
              <Link to={`/verify-otp?email=${encodeURIComponent(user.email)}`}>Enter your code</Link>
            </>
          )}
        </p>
      )}
    </section>
  );
}
