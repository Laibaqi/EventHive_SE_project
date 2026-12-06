// Ushna: event details. Public, because guests open it from Hamza's calendar.
// Drafts are only visible to their owner (the API sends 404 to everyone else).
import { useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { api } from '../../api';
import { useAuth } from '../../auth/AuthContext';
import { hasEnded } from '../../lib/dashboardData';
import { VENUE_TYPE_LABELS, formatRange } from './eventFormat';
import { useEvent } from './useEvent';
import GetTickets from '../tickets/GetTickets';
import './events.css';

export default function EventDetails() {
  const { id } = useParams();
  const location = useLocation();
  const { user } = useAuth();
  const { loading, event, error, notFound, reload } = useEvent(id);
  // Cancel event (Laiba, Sprint 2): a small confirm panel instead of a browser pop-up.
  const [confirming, setConfirming] = useState(false);
  const [reason, setReason] = useState('');
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState('');
  const [cancelledNow, setCancelledNow] = useState(false);

  if (loading) return <p className="muted">Loading…</p>;

  if (notFound || error) {
    return (
      <section className="message-page">
        <h1>{notFound ? 'Event not found' : 'Something went wrong'}</h1>
        <p className="muted">{notFound ? "This event doesn't exist or isn't published yet." : error}</p>
        <Link to="/calendar" className="button">
          Back to calendar
        </Link>
      </section>
    );
  }

  const isOwner = Boolean(user && user.id === event.organizerId);
  const isDraft = event.status === 'DRAFT';
  const isCancelled = event.status === 'CANCELLED';
  const ended = hasEnded(event);
  // SRS: an event can be cancelled only more than 24 hours before it starts.
  const tooLateToCancel = Boolean(event.startAt) && new Date(event.startAt).getTime() - Date.now() <= 24 * 60 * 60 * 1000;
  const canCancel = isOwner && event.status === 'PUBLISHED' && !ended && !tooLateToCancel;
  const notice = cancelledNow ? 'Event cancelled. Everyone with a ticket is being emailed.' : location.state?.notice;

  async function cancelEvent() {
    setCancelError('');
    setCancelling(true);
    try {
      await api.post(`/api/events/${event.id}/cancel`, { reason: reason.trim() || undefined });
      setConfirming(false);
      setCancelledNow(true);
      reload();
    } catch (err) {
      setCancelError(err.error);
    } finally {
      setCancelling(false);
    }
  }

  return (
    <article className="event-details">
      {notice && (
        <p className="event-notice" role="status">
          {notice}
        </p>
      )}

      <Link to={isOwner ? '/events/mine' : '/calendar'} className="event-link">
        ← {isOwner ? 'My events' : 'Calendar'}
      </Link>

      {isCancelled && (
        <div className="event-cancelled" role="status">
          <strong>This event was cancelled.</strong>
          {event.cancelReason && <span> Organizer's note: {event.cancelReason}</span>}
          <span> Tickets for it will not work at the entrance.</span>
        </div>
      )}

      <header className="event-details-header">
        <div>
          {isDraft && <span className="event-badge draft">Draft: only you can see this</span>}
          {event.genre && <span className="event-badge genre">{event.genre.name}</span>}
          <h1>{event.title || 'Untitled event'}</h1>
        </div>
        {isOwner && (
          <div className="event-actions">
            {!isDraft && (
              <Link to={`/events/${event.id}/attendees`} className="event-button-secondary">
                Attendees
              </Link>
            )}
            {event.status === 'PUBLISHED' && (
              <Link to={`/events/${event.id}/checkin`} className="event-button-secondary">
                Check-in
              </Link>
            )}
            {canCancel && !confirming && (
              <button type="button" className="event-button-danger" onClick={() => setConfirming(true)}>
                Cancel event
              </button>
            )}
            {!isCancelled && (
              <Link to={`/events/${event.id}/edit`} className="button">
                Edit
              </Link>
            )}
          </div>
        )}
      </header>

      {isOwner && event.status === 'PUBLISHED' && !ended && tooLateToCancel && (
        <p className="muted">This event starts within 24 hours, so it can no longer be cancelled.</p>
      )}

      {confirming && (
        <section className="event-card event-cancel-panel" aria-labelledby="cancel-title">
          <h2 id="cancel-title">Cancel this event?</h2>
          <p className="muted">Events can only be cancelled more than 24 hours before they start.</p>
          <p>
            It will be removed from the calendar, nobody can book or check in, and everyone with a ticket gets an
            email. This can't be undone.
          </p>
          <label className="event-cancel-label" htmlFor="cancel-reason">
            Note for attendees <span className="muted">(optional, up to 300 characters)</span>
          </label>
          <textarea
            id="cancel-reason"
            maxLength={300}
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. The venue is closed because of rain."
          />
          {cancelError && (
            <p className="error" role="alert">
              {cancelError}
            </p>
          )}
          <div className="event-cancel-actions">
            <button type="button" className="event-button-danger" onClick={cancelEvent} disabled={cancelling}>
              {cancelling ? 'Cancelling…' : 'Yes, cancel event'}
            </button>
            <button type="button" className="event-button-secondary" onClick={() => setConfirming(false)} disabled={cancelling}>
              Keep the event
            </button>
          </div>
        </section>
      )}

      <div className="event-card event-facts">
        <div>
          <h2>When</h2>
          <p>{formatRange(event.startAt, event.endAt)}</p>
          <p className="muted">Pakistan time (PKT)</p>
        </div>
        <div>
          <h2>Where</h2>
          {event.venue ? (
            <>
              <p>
                {event.venue.name}
                {VENUE_TYPE_LABELS[event.venue.type] && (
                  <span className="event-badge genre event-venue-type">{VENUE_TYPE_LABELS[event.venue.type]}</span>
                )}
              </p>
              <p className="muted">
                {event.venue.address}
                {event.city ? `, ${event.city.name}` : ''}
              </p>
            </>
          ) : (
            <p className="muted">Venue not set</p>
          )}
        </div>
        <div>
          <h2>Capacity</h2>
          <p>{event.capacity ? `${event.capacity} people` : <span className="muted">Not set</span>}</p>
          {/* Seats left (Laiba, Sprint 2): booked tickets plus unpaid ones still in their 10 minutes. */}
          {event.status === 'PUBLISHED' && !ended && Number.isInteger(event.seatsLeft) && (
            <p className={event.seatsLeft === 0 ? 'event-seats sold-out' : 'event-seats'}>
              {event.seatsLeft === 0 ? 'Sold out' : `${event.seatsLeft} ${event.seatsLeft === 1 ? 'seat' : 'seats'} left`}
            </p>
          )}
        </div>
      </div>

      <section className="event-card">
        <h2>About this event</h2>
        {event.description ? (
          <p className="event-pre">{event.description}</p>
        ) : (
          <p className="muted">No description yet.</p>
        )}
      </section>

      <GetTickets event={event} isOwner={isOwner} />
    </article>
  );
}
