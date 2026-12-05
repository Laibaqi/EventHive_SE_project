// Laiba: attendee dashboard (W-04, AUTH-08, CHCK-02).
// Upcoming tickets, past events I went to, and certificates to download.
// Tickets come from Huzaifa's GET /api/tickets/mine (PR #27). Certificate links come from Zain
// and "used" tickets from Ushna's check-in, so those sections stay empty until they're in.
// "Show my QR codes" opens Hamza's My tickets page (/tickets).
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api';
import { useAuth } from '../../auth/AuthContext';
import VerifyBanner from '../../components/VerifyBanner';
import { formatPKT } from '../../lib/authRules';
import { certificateUrl, splitTickets, ticketState, toTickets, venueTypeLabel } from '../../lib/dashboardData';
import '../../styles/auth.css';

const TIER_LABEL = { BASIC: 'Basic', STUDENT: 'Student', VIP: 'VIP', SPECIAL_GUEST: 'Special Guest' };
const venueOf = (v) => (v && v.name ? `${v.name}${v.type ? ` (${venueTypeLabel(v.type)})` : ''}` : '');
const placeOf = (e) => [venueOf(e.venue), e.city && e.city.name].filter(Boolean).join(' · ');

export default function AttendeeDashboard() {
  const { user } = useAuth();
  const firstName = user && user.name ? user.name.split(' ')[0] : '';
  // null = loading, 'unavailable' = route not live yet, otherwise { upcoming, past, certificates }
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    api
      .get('/api/tickets/mine')
      .then((res) => alive && setData(splitTickets(toTickets(res))))
      .catch((err) => {
        if (!alive) return;
        if (err.status === 404) setData('unavailable');
        else setError(err.error);
      });
    return () => {
      alive = false;
    };
  }, []);

  const ready = data && data !== 'unavailable';

  return (
    <section className="eh-page">
      <VerifyBanner user={user} action="get tickets" />
      <h1 className="eh-page__title">Welcome back{firstName ? `, ${firstName}` : ''}</h1>

      <section className="eh-panel">
        <h2 className="eh-panel__title">Find something to do</h2>
        <p>See every published event by date and open any one for details.</p>
        <Link className="eh-btn eh-btn--primary" to="/calendar">
          Open the event calendar
        </Link>
      </section>

      {error && <div className="eh-alert">{error}</div>}

      <section className="eh-panel">
        <div className="eh-page__head">
          <h2 className="eh-panel__title">My upcoming tickets</h2>
          {ready && data.upcoming.length > 0 && (
            <Link to="/tickets" className="eh-btn eh-btn--small eh-btn--ghost">
              Show my QR codes
            </Link>
          )}
        </div>
        {!error && data === null && <p className="eh-muted">Loading your tickets…</p>}
        {data === 'unavailable' && <p className="eh-muted">You don't have any tickets yet. Tickets arrive in the next update.</p>}
        {ready && data.upcoming.length === 0 && (
          <p className="eh-muted">No upcoming tickets. Pick an event from the calendar to get one.</p>
        )}
        {ready && data.upcoming.length > 0 && (
          <ul className="eh-list">
            {data.upcoming.map((t) => (
              <li key={t.id} className="eh-list__item">
                <div>
                  <Link to={`/events/${t.event.id}`} className="eh-list__title">
                    {t.event.title}
                  </Link>
                  <p className="eh-muted eh-list__meta">
                    {formatPKT(t.event.startAt)}
                    {placeOf(t.event) && ` · ${placeOf(t.event)}`}
                    {t.tier && ` · ${TIER_LABEL[t.tier.type] || t.tier.type}`}
                  </p>
                </div>
                <span className={`eh-pill eh-pill--${ticketState(t) === 'Valid' ? 'published' : 'draft'}`}>{ticketState(t)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {ready && (
        <section className="eh-panel">
          <h2 className="eh-panel__title">Events I went to</h2>
          {data.past.length === 0 ? (
            <p className="eh-muted">Events you check in at show up here after they end.</p>
          ) : (
            <ul className="eh-list">
              {data.past.map((t) => (
                <li key={t.id} className="eh-list__item">
                  <div>
                    <Link to={`/events/${t.event.id}`} className="eh-list__title">
                      {t.event.title}
                    </Link>
                    <p className="eh-muted eh-list__meta">{formatPKT(t.event.startAt)}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {ready && (
        <section className="eh-panel">
          <h2 className="eh-panel__title">My certificates</h2>
          {data.certificates.length === 0 ? (
            <p className="eh-muted">After an event you checked in at ends, its certificate appears here.</p>
          ) : (
            <ul className="eh-list">
              {data.certificates.map((t) => (
                <li key={t.id} className="eh-list__item">
                  <span className="eh-list__title">{t.event.title}</span>
                  {/* Zain's page (/certificates/<id>) fetches the PDF with the login token and saves it. */}
                  <Link className="eh-btn eh-btn--small" to={certificateUrl(t)}>
                    Download
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </section>
  );
}
