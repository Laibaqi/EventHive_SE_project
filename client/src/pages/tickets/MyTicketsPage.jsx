// Hamza: My tickets (CHCK-02). Every ticket the user has, upcoming first, then past,
// with its QR code, status and (once eligible) the certificate link. Any logged-in role.
import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { api } from '../../api';
import { toTickets } from '../../lib/dashboardData';
import TicketCard from './TicketCard';
import { splitByDate } from './ticketFormat';
import './tickets.css';

export default function MyTicketsPage() {
  const location = useLocation();
  const notice = location.state?.notice; // "Your ticket is booked" etc., passed by booking or payment

  const [retryCount, setRetryCount] = useState(0); // bumped by "Try again" to load again
  // The last reply, tagged with the try it answers. null tickets = not loaded.
  const [result, setResult] = useState({ key: null, tickets: null, error: '' });

  useEffect(() => {
    let ignore = false;
    api
      .get('/api/tickets/mine')
      .then((data) => {
        if (!ignore) setResult({ key: retryCount, tickets: toTickets(data), error: '' });
      })
      .catch((err) => {
        if (!ignore) setResult({ key: retryCount, tickets: null, error: err.error });
      });
    return () => {
      ignore = true;
    };
  }, [retryCount]);

  const loading = result.key !== retryCount;
  const tickets = loading ? null : result.tickets;
  const { upcoming, past } = splitByDate(tickets || []);

  return (
    <section className="tickets-page">
      {notice && (
        <p className="tickets-success" role="status">
          {notice}
        </p>
      )}

      <h1>My tickets</h1>

      {loading && <p className="muted">Loading your tickets…</p>}

      {!loading && result.error && (
        <div className="tickets-error" role="alert">
          <p>{result.error}</p>
          <button type="button" className="button" onClick={() => setRetryCount((count) => count + 1)}>
            Try again
          </button>
        </div>
      )}

      {tickets && tickets.length === 0 && (
        <div className="tickets-card tickets-empty">
          <h2>No tickets yet</h2>
          <p className="muted">Find an event on the calendar and book a ticket.</p>
          <Link to="/calendar" className="button">
            Open the calendar
          </Link>
        </div>
      )}

      {upcoming.length > 0 && (
        <>
          <h2 className="tickets-group-title">Upcoming</h2>
          <ul className="tickets-list">
            {upcoming.map((ticket) => (
              <TicketCard key={ticket.id} ticket={ticket} />
            ))}
          </ul>
        </>
      )}

      {past.length > 0 && (
        <>
          <h2 className="tickets-group-title">Past</h2>
          <ul className="tickets-list">
            {past.map((ticket) => (
              <TicketCard key={ticket.id} ticket={ticket} />
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
