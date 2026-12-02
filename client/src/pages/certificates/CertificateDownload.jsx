// Zain: download a certificate of attendance (CERT-02). Route: /certificates/:ticketId (login needed).
//
// Laiba's dashboard links here with a plain link, which cannot carry the login token. So this page asks
// the server for the PDF with the token, then saves it. The download starts by itself; the button is
// there in case the browser blocks that. Opening this page counts as one download in the audit log.
import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../../api';
import { useAuth } from '../../auth/AuthContext';
import { dashboardFor } from '../../auth/dashboards';
import '../../styles/auth.css';

const FILE_NAME = 'EventHive-certificate.pdf';

export default function CertificateDownload() {
  const { ticketId } = useParams();
  const { user } = useAuth();
  const [state, setState] = useState({ phase: 'loading', url: '', error: '' });
  const started = useRef(false);
  const linkRef = useRef(null);

  async function load() {
    setState({ phase: 'loading', url: '', error: '' });
    try {
      const blob = await api.getBlob(`/api/certificates/${encodeURIComponent(ticketId)}`);
      const url = URL.createObjectURL(blob);
      setState({ phase: 'ready', url, error: '' });
    } catch (err) {
      setState({ phase: 'error', url: '', error: err.error || 'Something went wrong. Please try again.' });
    }
  }

  // Start once. (React can run effects twice while developing; the ref keeps it to one request.)
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Start the download as soon as the file arrives.
  useEffect(() => {
    if (state.phase === 'ready' && linkRef.current) linkRef.current.click();
  }, [state.phase, state.url]);

  // Free the file from memory when leaving the page.
  useEffect(() => () => state.url && URL.revokeObjectURL(state.url), [state.url]);

  const back = <Link to={user ? dashboardFor(user.role) : '/'}>Back to my tickets</Link>;

  if (state.phase === 'loading') {
    return (
      <section className="eh-auth">
        <div className="eh-card eh-card--center" role="status">
          <h1 className="eh-card__title">Preparing your certificate…</h1>
          <p>This takes a few seconds.</p>
        </div>
      </section>
    );
  }

  if (state.phase === 'error') {
    return (
      <section className="eh-auth">
        <div className="eh-card eh-card--center">
          <h1 className="eh-card__title">Certificate not available</h1>
          <div className="eh-alert" role="alert">
            {state.error}
          </div>
          <button className="eh-btn eh-btn--primary eh-btn--block" type="button" onClick={load}>
            Try again
          </button>
          <p className="eh-card__foot">{back}</p>
        </div>
      </section>
    );
  }

  return (
    <section className="eh-auth">
      <div className="eh-card eh-card--center">
        <div className="eh-tick" aria-hidden="true">
          ✓
        </div>
        <h1 className="eh-card__title">Your certificate is ready</h1>
        <p>If the download did not start, use the button below.</p>
        <a ref={linkRef} className="eh-btn eh-btn--primary eh-btn--block" href={state.url} download={FILE_NAME}>
          Download certificate (PDF)
        </a>
        <p className="eh-card__foot">{back}</p>
      </div>
    </section>
  );
}
