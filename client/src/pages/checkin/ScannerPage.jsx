// Ushna: check-in scanner (Sprint 2, CHCK-01, CHCK-03). /events/:id/checkin
// The organizer opens this on their phone, scans each attendee's QR code with the camera
// (html5-qrcode), or types the 6-character ticket code (e.g. K7M3QX) if the camera fails. Each scan calls POST /api/checkin
// and shows a big green "Checked in ✅" or a red box with the reason.
// The camera only works over HTTPS (the live site) or on localhost.

import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Html5Qrcode } from 'html5-qrcode';
import { api } from '../../api';
import { useAuth } from '../../auth/AuthContext';
import { useEvent } from '../events/useEvent';
import { TIER_LABELS, formatRange } from '../events/eventFormat';
import './checkin.css';

const READER_ID = 'checkin-reader';

export default function ScannerPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const { loading, event, error, notFound } = useEvent(id);

  const scannerRef = useRef(null); // the Html5Qrcode instance while the camera is on
  const busyRef = useRef(false); // true while a scan is being checked or its result is shown
  const [cameraOn, setCameraOn] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [typed, setTyped] = useState('');
  const [result, setResult] = useState(null); // { ok, title, detail }
  const [count, setCount] = useState(0); // successful check-ins in this session

  // Turn the camera off when leaving the page.
  useEffect(() => () => stopCamera(), []);

  async function checkIn(rawToken) {
    const token = String(rawToken || '').trim();
    if (!token || busyRef.current) return;
    busyRef.current = true;
    setResult({ pending: true });
    try {
      const data = await api.post('/api/checkin', { eventId: Number(id), token });
      const t = data.ticket;
      setResult({
        ok: true,
        title: 'Checked in ✅',
        detail: [t.holderName, TIER_LABELS[t.tier] ? `${TIER_LABELS[t.tier]} ticket` : t.tier]
          .filter(Boolean)
          .join(' · '),
        // Second line: which event and which ticket, so the organizer can confirm at a glance.
        more: [t.eventTitle, t.shortCode && `Ticket code ${t.shortCode}`].filter(Boolean).join(' · '),
      });
      setCount((c) => c + 1);
      setTyped('');
    } catch (err) {
      setResult({ ok: false, title: 'Not checked in', detail: err.error });
    }
  }

  // Clear the result so the next scan is accepted.
  function next() {
    busyRef.current = false;
    setResult(null);
  }

  async function startCamera() {
    setCameraError('');
    try {
      const scanner = new Html5Qrcode(READER_ID);
      scannerRef.current = scanner;
      await scanner.start(
        { facingMode: 'environment' }, // back camera on phones
        { fps: 10, qrbox: { width: 240, height: 240 } },
        (decodedText) => checkIn(decodedText),
        () => {}, // "no QR code in this frame" happens many times a second; ignore it
      );
      setCameraOn(true);
    } catch {
      scannerRef.current = null;
      setCameraError("Couldn't open the camera. Allow camera access, or type the code below.");
    }
  }

  async function stopCamera() {
    const scanner = scannerRef.current;
    scannerRef.current = null;
    setCameraOn(false);
    if (scanner) {
      try {
        await scanner.stop();
        scanner.clear();
      } catch {
        // already stopped
      }
    }
  }

  function submitTyped(e) {
    e.preventDefault();
    checkIn(typed);
  }

  if (loading) return <p className="muted">Loading…</p>;

  if (notFound || error) {
    return (
      <section className="message-page">
        <h1>{notFound ? 'Event not found' : 'Something went wrong'}</h1>
        <p className="muted">{notFound ? "This event doesn't exist." : error}</p>
        <Link to="/events/mine" className="button">
          Back to My events
        </Link>
      </section>
    );
  }

  if (event.organizerId !== user.id) {
    return (
      <section className="message-page">
        <h1>Not your event</h1>
        <p className="muted">Only this event's organizer can check people in.</p>
        <Link to={`/events/${event.id}`} className="button">
          View event
        </Link>
      </section>
    );
  }

  return (
    <section className="checkin">
      <Link to={`/events/${event.id}`} className="checkin-back">
        ← {event.title || 'Event'}
      </Link>
      <h1>Check-in</h1>
      <p className="muted checkin-when">{formatRange(event.startAt, event.endAt)} (PKT)</p>

      {result && !result.pending && (
        <div className={result.ok ? 'checkin-result ok' : 'checkin-result fail'} role="status" aria-live="assertive">
          <p className="checkin-result-title">{result.title}</p>
          {result.detail && <p className="checkin-result-detail">{result.detail}</p>}
          {result.more && <p className="checkin-result-detail">{result.more}</p>}
          <button type="button" className="button checkin-next" onClick={next}>
            Scan next
          </button>
        </div>
      )}
      {result && result.pending && (
        <div className="checkin-result pending" role="status">
          <p className="checkin-result-title">Checking…</p>
        </div>
      )}

      <div className="checkin-card">
        <div id={READER_ID} className={cameraOn ? 'checkin-reader on' : 'checkin-reader'} />
        {!cameraOn ? (
          <button type="button" className="button checkin-camera-button" onClick={startCamera}>
            📷 Start camera
          </button>
        ) : (
          <button type="button" className="checkin-secondary" onClick={stopCamera}>
            Stop camera
          </button>
        )}
        {cameraError && <p className="error">{cameraError}</p>}
      </div>

      <form className="checkin-card" onSubmit={submitTyped}>
        <label className="checkin-label" htmlFor="checkin-code">
          Or type the ticket code
        </label>
        <p className="muted checkin-help">The 6-character code under the attendee's QR code, for example K7M3QX.</p>
        <div className="checkin-type-row">
          <input
            id="checkin-code"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            placeholder="K7M3QX"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck="false"
          />
          <button type="submit" className="button" disabled={!typed.trim() || Boolean(result)}>
            Check in
          </button>
        </div>
      </form>

      <p className="muted checkin-count">
        Checked in on this device: {count} · <Link to={`/events/${event.id}/attendees`}>See attendee list</Link>
      </p>
    </section>
  );
}
