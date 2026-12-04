// Hamza: one ticket on the My tickets page.
// There is no cancel or transfer button on purpose: tickets can't be cancelled or moved (BR-15, TCKT-01).
import { Link } from 'react-router-dom';
import { TIER_LABELS, formatPrice, formatRange } from '../events/eventFormat';
import TicketQr from './TicketQr';
import { canPay, placeText, ticketPrice, ticketStatus } from './ticketFormat';

// A colour for each status; anything else (cancelled, ended) is grey.
const STATUS_CLASS = {
  Valid: 'tickets-status-valid',
  'Waiting for payment': 'tickets-status-pending',
  Used: 'tickets-status-used',
};

export default function TicketCard({ ticket }) {
  const { event } = ticket;
  const status = ticketStatus(ticket);
  const place = placeText(event);
  const tierName = ticket.tier ? TIER_LABELS[ticket.tier.type] || ticket.tier.type : 'Ticket';
  const certificateUrl = ticket.certificate && ticket.certificate.url;
  const payable = canPay(ticket);

  return (
    <li className="tickets-card">
      <div className="tickets-item-head">
        <Link to={`/events/${event.id}`} className="tickets-event-title">
          {event.title || 'Untitled event'}
        </Link>
        <span className={`tickets-status ${STATUS_CLASS[status] || ''}`}>{status}</span>
      </div>

      <p className="tickets-meta">{formatRange(event.startAt, event.endAt)} (PKT)</p>
      {place && <p className="tickets-meta">{place}</p>}
      <p className="tickets-meta">
        {tierName} · {formatPrice(ticketPrice(ticket))}
      </p>

      {/* The QR only matters while it can still be scanned. */}
      {status === 'Valid' && ticket.qrToken && <TicketQr ticket={ticket} />}

      {payable && <p className="tickets-meta">Pay to get your QR code.</p>}

      {(payable || certificateUrl) && (
        <div className="tickets-actions">
          {payable && (
            <Link to={`/checkout/${ticket.id}`} className="button tickets-action">
              Pay
            </Link>
          )}
          {/* Zain's page (/certificates/<id>) fetches the PDF with the login token and saves it. */}
          {certificateUrl && (
            <Link to={certificateUrl} className="tickets-button-secondary tickets-action">
              Download certificate
            </Link>
          )}
        </div>
      )}
    </li>
  );
}
