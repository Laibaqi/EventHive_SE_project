// Zain: public certificate check (CERT-03). Routes: /verify and /verify/:code. No login needed.
//   Valid:   "Valid certificate: <name> attended <event> on <date>"
//   Not:     "Not a valid certificate"   (an unknown code and a badly typed one give the same answer)
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../../api';
import Field from '../../components/Field';
import '../../styles/auth.css';

export default function VerifyCertificate() {
  const { code } = useParams();
  const navigate = useNavigate();
  const [typed, setTyped] = useState('');
  // The answer is stored together with the code it was for, so a new code never shows the old answer.
  const [answer, setAnswer] = useState({ forCode: null, data: null, problem: '' });

  useEffect(() => {
    if (!code) return undefined;
    let cancelled = false;
    api
      .get(`/api/certificates/verify/${encodeURIComponent(code)}`)
      .then((data) => !cancelled && setAnswer({ forCode: code, data, problem: '' }))
      .catch(
        (err) =>
          !cancelled &&
          setAnswer({ forCode: code, data: null, problem: err.error || 'Something went wrong. Please try again.' })
      );
    return () => {
      cancelled = true;
    };
  }, [code]);

  const current = answer.forCode === code ? answer : null;
  const result = current ? current.data : null; // null while checking
  const problem = current ? current.problem : ''; // network or rate-limit trouble (not "invalid")

  function submit(e) {
    e.preventDefault();
    const value = typed.trim();
    if (value) navigate(`/verify/${encodeURIComponent(value)}`);
  }

  const form = (
    <form onSubmit={submit} noValidate>
      <Field label="Verification code" hint="Printed on the certificate, like EH-7K3M-Q9XA-4WTD.">
        {(a) => (
          <input {...a} className="eh-input" autoComplete="off" autoCapitalize="characters" value={typed} onChange={(e) => setTyped(e.target.value)} />
        )}
      </Field>
      <button className="eh-btn eh-btn--primary eh-btn--block" type="submit">
        Check certificate
      </button>
    </form>
  );

  if (!code) {
    return (
      <section className="eh-auth">
        <div className="eh-card">
          <h1 className="eh-card__title">Verify a certificate</h1>
          <p className="eh-card__lead">Enter the code printed on an EventHive certificate to check it is genuine.</p>
          {form}
        </div>
      </section>
    );
  }

  if (problem) {
    return (
      <section className="eh-auth">
        <div className="eh-card">
          <h1 className="eh-card__title">Verify a certificate</h1>
          <div className="eh-alert" role="alert">
            {problem}
          </div>
        </div>
      </section>
    );
  }

  if (!result) {
    return (
      <section className="eh-auth">
        <div className="eh-card eh-card--center" role="status">
          <h1 className="eh-card__title">Checking…</h1>
        </div>
      </section>
    );
  }

  if (result.valid) {
    return (
      <section className="eh-auth">
        <div className="eh-card eh-card--center">
          <div className="eh-tick" aria-hidden="true">
            ✓
          </div>
          <h1 className="eh-card__title">Valid certificate</h1>
          <p>
            <strong>{result.name}</strong> attended <strong>{result.eventTitle}</strong> on {result.eventDate}.
          </p>
          <p className="eh-card__foot">
            Code {result.code} · <Link to="/verify">Check another</Link>
          </p>
        </div>
      </section>
    );
  }

  return (
    <section className="eh-auth">
      <div className="eh-card">
        <h1 className="eh-card__title">Not a valid certificate</h1>
        <p className="eh-card__lead">We couldn't find a certificate with that code. Check it and try again.</p>
        {form}
      </div>
    </section>
  );
}
