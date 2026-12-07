import { useState } from 'react';
import { requestSignInCode, verifySignInCode } from './cloud-sync.mjs';

// Email one-time-code sign-up / sign-in. A new email creates a separate account.
export default function AuthPanel({ onSignedIn, className = 'auth-panel' }) {
  const [step, setStep] = useState('email');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const sendCode = async event => {
    event?.preventDefault();
    if (busy) return;
    setBusy(true); setError('');
    try {
      await requestSignInCode(email.trim());
      setStep('code'); setCode('');
    } catch (err) { setError(err.message); }
    setBusy(false);
  };

  const confirmCode = async event => {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError('');
    try {
      const result = await verifySignInCode(email.trim(), code.trim(), name.trim());
      await onSignedIn?.(result.user, result.created === true);
    } catch (err) { setError(err.message); setBusy(false); }
  };

  if (step === 'code') {
    return (
      <form className={className} onSubmit={confirmCode}>
        <p>We emailed a 6-digit code to <strong>{email.trim()}</strong>. It expires in 10 minutes.</p>
        <label>Sign-in code
          <input inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} value={code} onChange={event => setCode(event.target.value.replace(/\D/g, ''))} autoFocus required />
        </label>
        {error && <p className="auth-error" role="alert">{error}</p>}
        <button type="submit" className="welcome-primary" disabled={busy || code.length !== 6}>{busy ? 'Checking…' : 'Verify and continue'}</button>
        <button type="button" className="auth-link" onClick={() => { setStep('email'); setError(''); }}>Use a different email</button>
        <button type="button" className="auth-link" onClick={sendCode} disabled={busy}>Send a new code</button>
      </form>
    );
  }

  return (
    <form className={className} onSubmit={sendCode}>
      <label>Email
        <input type="email" autoComplete="email" value={email} onChange={event => setEmail(event.target.value)} placeholder="you@firm.com" required />
      </label>
      <label>Your name <small>(new accounts)</small>
        <input autoComplete="name" value={name} onChange={event => setName(event.target.value)} maxLength={80} placeholder="Surveyor name" />
      </label>
      {error && <p className="auth-error" role="alert">{error}</p>}
      <button type="submit" className="welcome-primary" disabled={busy || !email.trim()}>{busy ? 'Sending code…' : 'Email me a sign-in code'}</button>
      <small className="auth-note">New here? Enter your email and we will create your account. Each account has its own projects and surveyor profile.</small>
    </form>
  );
}
