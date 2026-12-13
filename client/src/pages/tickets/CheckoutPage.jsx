// Hamza: checkout for a paid ticket (PAY-01, PAY-02). Sprint 2 uses a mock payment: no real money moves.
// The ticket is found in GET /api/tickets/mine, so only the owner can open it.
import { useEffect, useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { api } from '../../api';
import { TIER_LABELS, formatPrice, formatRange } from '../events/eventFormat';
import { HOLD_MINUTES, canPay, holdEndsAt, placeText, ticketPrice, ticketStatus } from './ticketFormat';
import './tickets.css';

export default function CheckoutPage() {
  const { ticketId } = useParams();
  const navigate = useNavigate();

  // The last reply, tagged with the ticket id it was loaded for.
  const [result, setResult] = useState({ id: null, tickets: [], error: '' });
  const [paying, setPaying] = useState(false);
  const [payError, setPayError] = useState('');

  useEffect(() => {
    let ignore = false;
    api
      .get('/api/tickets/mine')
      .then((data) => {
        if (!ignore) setResult({ id: ticketId, tickets: data.tickets || [], error: '' });
      })
      .catch((err) => {
        if (!ignore) setResult({ id: ticketId, tickets: [], error: err.error });
      });
    return () => {
      ignore = true;
    };
  }, [ticketId]);

  if (result.id !== ticketId) return <p className="muted">Loading…</p>;

  if (result.error) {
    return (
      <section className="message-page">
        <h1>Something went wrong</h1>
        <p className="muted">{result.error}</p>
        <Link to="/tickets" className="button">
          My tickets
        </Link>
      </section>
    );
  }

  const ticket = result.tickets.find((t) => String(t.id) === ticketId);

  if (!ticket || !ticket.event) {
    return (
      <section className="message-page">
        <h1>Ticket not found</h1>
        <p className="muted">We couldn't find this ticket in your account.</p>
        <Link to="/tickets" className="button">
          My tickets
        </Link>
      </section>
    );
  }

  // Already paid (or a free ticket): nothing to do here.
  if (ticket.status === 'BOOKED') return <Navigate to="/tickets" replace />;

  // The event was cancelled or is over: don't take a payment for it.
  if (!canPay(ticket)) {
    return (
      <section className="message-page">
        <h1>This ticket can't be paid</h1>
        <p className="muted">{ticketStatus(ticket)}.</p>
        <Link to="/tickets" className="button">
          My tickets
        </Link>
      </section>
    );
  }

  const { event } = ticket;
  const amount = ticketPrice(ticket);

  const PAYMENT_FORM_URL = import.meta.env.VITE_PAYMENT_FORM_URL;

  async function pay() {
    setPayError('');
    setPaying(true);

    // Open the demo payment form first, straight from the click, so the browser doesn't block the new tab.
    if (PAYMENT_FORM_URL) {
      window.open(PAYMENT_FORM_URL, '_blank', 'noopener,noreferrer');
    }

    try {
      await api.post(`/api/tickets/${ticket.id}/pay`);
      // replace: Back from My tickets shouldn't come back to a finished checkout.
      navigate('/tickets', { replace: true, state: { notice: 'Payment done, your ticket is booked' } });
    } catch (err) {
      // PAY-02: a failed payment can simply be tried again.
      setPayError(err.error);
      setPaying(false);
    }
  }

  return (
    <section className="tickets-page">
      <Link to={`/events/${event.id}`} className="tickets-back">
        ← Back to event
      </Link>
      <h1>Checkout</h1>

      <div className="tickets-card">
        <h2 className="tickets-event-title">{event.title || 'Untitled event'}</h2>
        <dl className="tickets-facts">
          <div>
            <dt>When</dt>
            <dd>
              {formatRange(event.startAt, event.endAt)} <span className="muted">(PKT)</span>
            </dd>
          </div>
          <div>
            <dt>Where</dt>
            <dd>{placeText(event) || 'Venue not set'}</dd>
          </div>
          <div>
            <dt>Ticket</dt>
            <dd>{ticket.tier ? TIER_LABELS[ticket.tier.type] || ticket.tier.type : 'Ticket'}</dd>
          </div>
          <div className="tickets-total">
            <dt>Total</dt>
            <dd>{formatPrice(amount)}</dd>
          </div>
        </dl>

        {holdEndsAt(ticket) && (
          <p className="tickets-note">
            Your seat is held for {HOLD_MINUTES} minutes, until{' '}
            <strong>
              {holdEndsAt(ticket).toLocaleTimeString('en-PK', { timeZone: 'Asia/Karachi', hour: 'numeric', minute: '2-digit' })}
            </strong>{' '}
            (PKT). After that it goes back on sale and you would need to book again.
          </p>
        )}

        <p className="tickets-test-note">Demo payment: a form will open in a new tab where you can enter test card details. No real money is charged.</p>

        {payError && (
          <p className="tickets-error" role="alert">
            {payError}
          </p>
        )}

        <button type="button" className="button tickets-pay" onClick={pay} disabled={paying}>
          {paying ? 'Paying…' : `Pay ${formatPrice(amount)}`}
        </button>
      </div>
    </section>
  );
}
