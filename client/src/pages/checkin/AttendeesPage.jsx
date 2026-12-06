// Ushna: attendee list for one event (Sprint 2, CHCK-04). /events/:id/attendees
// Organizer only (the API sends 403 to anyone else). Shows each attendee's name, ticket type and
// whether they've checked in, plus a live count like "12 / 40 checked in".
// Refreshes every 15 seconds, so it stays current while someone scans at the door.

import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../../api';
import { TIER_LABELS, formatRange } from '../events/eventFormat';
import './checkin.css';

const REFRESH_MS = 15000;
const TIME = new Intl.DateTimeFormat('en-PK', { timeZone: 'Asia/Karachi', hour: 'numeric', minute: '2-digit' });

export default function AttendeesPage() {
  const { id } = useParams();
  const [result, setResult] = useState({ id: null, data: null, error: '', status: 0 });
  const [filter, setFilter] = useState('all'); // all | in | out

  useEffect(() => {
    let ignore = false;
    function load() {
      api
        .get(`/api/events/${id}/attendees`)
        .then((data) => {
          if (!ignore) setResult({ id, data, error: '', status: 200 });
        })
        .catch((err) => {
          if (!ignore) setResult({ id, data: null, error: err.error, status: err.status });
        });
    }
    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => {
      ignore = true;
      clearInterval(timer);
    };
  }, [id]);

  if (result.id !== id) return <p className="muted">Loading…</p>;

  if (result.error) {
    return (
      <section className="message-page">
        <h1>{result.status === 403 ? 'Not your event' : result.status === 404 ? 'Event not found' : 'Something went wrong'}</h1>
        <p className="muted">{result.error}</p>
        <Link to="/events/mine" className="button">
          Back to My events
        </Link>
      </section>
    );
  }

  const { event, attendees, totals } = result.data;
  const shown = attendees.filter((a) => (filter === 'in' ? a.checkedInAt : filter === 'out' ? !a.checkedInAt : true));

  return (
    <section className="attendees">
      <Link to={`/events/${event.id}`} className="checkin-back">
        ← {event.title || 'Event'}
      </Link>
      <div className="attendees-header">
        <div>
          <h1>Attendees</h1>
          <p className="muted checkin-when">{formatRange(event.startAt, event.endAt)} (PKT)</p>
        </div>
        <Link to={`/events/${event.id}/checkin`} className="button">
          📷 Open scanner
        </Link>
      </div>

      <div className="attendees-count" aria-live="polite">
        <strong>
          {totals.checkedIn} / {totals.total}
        </strong>{' '}
        checked in
      </div>

      {attendees.length === 0 ? (
        <div className="checkin-card">
          <p className="muted">No one has booked a ticket for this event yet.</p>
        </div>
      ) : (
        <>
          <div className="attendees-filters" role="group" aria-label="Show">
            {[
              ['all', `All (${totals.total})`],
              ['in', `Checked in (${totals.checkedIn})`],
              ['out', `Not yet (${totals.total - totals.checkedIn})`],
            ].map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={filter === key ? 'attendees-filter active' : 'attendees-filter'}
                aria-pressed={filter === key}
                onClick={() => setFilter(key)}
              >
                {label}
              </button>
            ))}
          </div>

          <ul className="attendees-list">
            {shown.map((a) => (
              <li key={a.id} className="attendees-row">
                <div>
                  <p className="attendees-name">{a.holderName || 'Unknown'}</p>
                  <p className="muted attendees-tier">{TIER_LABELS[a.tier] || a.tier}</p>
                </div>
                {a.checkedInAt ? (
                  <span className="attendees-status in">✅ {TIME.format(new Date(a.checkedInAt))}</span>
                ) : (
                  <span className="attendees-status out">Not yet</span>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="muted checkin-count">Updates every 15 seconds.</p>
    </section>
  );
}
