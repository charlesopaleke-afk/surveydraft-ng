import { useState } from 'react';
import { requestSignInCode, verifySignInCode, recoverWithCode } from './cloud-sync.mjs';
import RecoveryCodes from './RecoveryCodes.jsx';

// Email one-time-code sign-up / sign-in, with a recovery-code route for people who have lost
// access to their email. There is no password to lose or reset.
export default function AuthPanel({ onSignedIn, className = 'auth-panel' }) {
  const [step, setStep] = useState('email'); // email | code | recover | codes
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');
  const [newCodes, setNewCodes] = useState([]);
  const [signedInUser, setSignedInUser] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [resent, setResent] = useState(false);

  const sendCode = async event => {
    event?.preventDefault();
    if (busy) return;
    setBusy(true); setError(''); setResent(false);
    try {
      await requestSignInCode(email.trim());
      setStep('code'); setCode(''); setResent(step === 'code');
    } catch (err) { setError(err.message); }
    setBusy(false);
  };

  const confirmCode = async event => {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError('');
    try {
      const result = await verifySignInCode(email.trim(), code.trim(), name.trim());
      if (result.created && result.recoveryCodes?.length) {
        setSignedInUser(result.user); setNewCodes(result.recoveryCodes); setStep('codes'); setBusy(false);
        return;
      }
      await onSignedIn?.(result.user, result.created === true);
    } catch (err) { setError(err.message); setBusy(false); }
  };

  const recover = async event => {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError('');
    try {
      const result = await recoverWithCode(email.trim(), recoveryCode.trim());
      await onSignedIn?.(result.user, false);
    } catch (err) { setError(err.message); setBusy(false); }
  };

  if (step === 'codes') {
    return <RecoveryCodes className={className} codes={newCodes} onDone={() => onSignedIn?.(signedInUser, true)} />;
  }

  if (step === 'recover') {
    return (
      <form className={className} onSubmit={recover}>
        <p><strong>Lost access to your email?</strong> Sign in with one of the recovery codes you saved when you created your account. Each code works once.</p>
        <label>Account email
          <input type="email" autoComplete="email" value={email} onChange={event => setEmail(event.target.value)} required />
        </label>
        <label>Recovery code
          <input value={recoveryCode} onChange={event => setRecoveryCode(event.target.value)} placeholder="XXXXX-XXXXX" autoCapitalize="characters" spellCheck={false} maxLength={14} required />
        </label>
        {error && <p className="auth-error" role="alert">{error}</p>}
        <button type="submit" className="welcome-primary" disabled={busy || !email.trim() || !recoveryCode.trim()}>{busy ? 'Checking…' : 'Sign in with recovery code'}</button>
        <button type="button" className="auth-link" onClick={() => { setStep('email'); setError(''); }}>Back to email sign-in</button>
        <small className="auth-note">No recovery codes saved? Without access to your email we cannot verify who you are, so we cannot restore the account. Once you are in, generate a new set from the Cloud Sync tab.</small>
      </form>
    );
  }

  if (step === 'code') {
    return (
      <form className={className} onSubmit={confirmCode}>
        <p>We emailed a 6-digit code to <strong>{email.trim()}</strong>. It expires in 10 minutes.</p>
        {resent && <p className="auth-note" role="status">A new code was sent. Older codes no longer work.</p>}
        <label>Sign-in code
          <input inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} value={code} onChange={event => setCode(event.target.value.replace(/\D/g, ''))} autoFocus required />
        </label>
        {error && <p className="auth-error" role="alert">{error}</p>}
        <button type="submit" className="welcome-primary" disabled={busy || code.length !== 6}>{busy ? 'Checking…' : 'Verify and continue'}</button>
        <small className="auth-note">Nothing arrived? Check spam, and check the address above is spelled correctly.</small>
        <button type="button" className="auth-link" onClick={() => { setStep('email'); setError(''); }}>Wrong email? Change it</button>
        <button type="button" className="auth-link" onClick={sendCode} disabled={busy}>Send a new code</button>
        <button type="button" className="auth-link" onClick={() => { setStep('recover'); setError(''); }}>Can't open this email? Use a recovery code</button>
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
      <small className="auth-note">There is no password to forget: we email a one-time code each time. Double-check the spelling, because the email becomes your account. New here? We create your account on first sign-in and give you recovery codes to keep.</small>
      <button type="button" className="auth-link" onClick={() => { setStep('recover'); setError(''); }}>Lost access to your email? Use a recovery code</button>
    </form>
  );
}
