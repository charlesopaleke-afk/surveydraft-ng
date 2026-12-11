import { useState } from 'react';
import { signupStart, signupVerify, loginWithPassword, forgotPassword, resetPassword, forgotUsername } from './cloud-sync.mjs';

// Sign up (full name, email, phone, username, password twice, then an emailed confirmation code),
// log in with username or email + password, and recover a forgotten password or username by email.

function PasswordField({ label, value, onChange, autoComplete, show, hint, ...rest }) {
  return (
    <label>{label}
      <input type={show ? 'text' : 'password'} autoComplete={autoComplete} value={value} onChange={event => onChange(event.target.value)} maxLength={128} required {...rest} />
      {hint && <small className="auth-note">{hint}</small>}
    </label>
  );
}

function passwordHint(password, confirm) {
  if (!password) return 'At least 10 characters. Avoid your name, username or common passwords.';
  if (password.length < 10) return (10 - password.length) + ' more character(s) needed.';
  if (confirm && password !== confirm) return 'The two passwords do not match yet.';
  return confirm ? 'Passwords match.' : 'Length is fine. Now repeat it below.';
}

export default function AuthPanel({ onSignedIn, onOpenLegal, className = 'auth-panel' }) {
  const [view, setView] = useState('login'); // login | signup | signup-code | forgot | reset | forgot-username | sent
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [show, setShow] = useState(false);

  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [username, setUsername] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [code, setCode] = useState('');
  const [agreed, setAgreed] = useState(false);

  const go = next => { setView(next); setError(''); setNotice(''); setCode(''); };
  const run = async work => {
    if (busy) return;
    setBusy(true); setError(''); setNotice('');
    try { await work(); } catch (err) { setError(err.message); }
    setBusy(false);
  };

  const login = event => { event.preventDefault(); run(async () => {
    const result = await loginWithPassword(identifier.trim(), password);
    setPassword('');
    await onSignedIn?.(result.user, false);
  }); };

  const startSignup = event => { event.preventDefault(); run(async () => {
    await signupStart({ fullName: fullName.trim(), email: email.trim(), phone: phone.trim(), username: username.trim(), password: newPassword, confirmPassword });
    setView('signup-code'); setCode('');
  }); };

  const finishSignup = event => { event.preventDefault(); run(async () => {
    const result = await signupVerify(email.trim(), code.trim(), newPassword);
    setNewPassword(''); setConfirmPassword('');
    await onSignedIn?.(result.user, true);
  }); };

  const startForgot = event => { event.preventDefault(); run(async () => {
    await forgotPassword(identifier.trim());
    setView('reset'); setCode(''); setNewPassword(''); setConfirmPassword('');
    setNotice('If that account exists, we emailed a 6-digit code to its address.');
  }); };

  const finishReset = event => { event.preventDefault(); run(async () => {
    await resetPassword({ identifier: identifier.trim(), code: code.trim(), newPassword, confirmPassword, ...(username.trim() ? { username: username.trim() } : {}) });
    setNewPassword(''); setConfirmPassword(''); setPassword('');
    setView('login'); setNotice('Password changed. Sign in with your new password.');
  }); };

  const sendUsername = event => { event.preventDefault(); run(async () => {
    await forgotUsername(email.trim());
    setView('sent');
  }); };

  const showToggle = (
    <label className="auth-check">
      <input type="checkbox" checked={show} onChange={event => setShow(event.target.checked)} /> Show passwords
    </label>
  );
  const status = <>
    {notice && <p className="auth-note" role="status">{notice}</p>}
    {error && <p className="auth-error" role="alert">{error}</p>}
  </>;

  if (view === 'signup') {
    const ready = fullName.trim() && email.trim() && phone.trim() && username.trim() && newPassword.length >= 10 && newPassword === confirmPassword && agreed;
    return (
      <form className={className} onSubmit={startSignup}>
        <label>Full name
          <input autoComplete="name" value={fullName} onChange={event => setFullName(event.target.value)} maxLength={80} required />
        </label>
        <label>Email
          <input type="email" autoComplete="email" value={email} onChange={event => setEmail(event.target.value)} placeholder="you@firm.com" required />
        </label>
        <label>Phone number
          <input type="tel" autoComplete="tel" value={phone} onChange={event => setPhone(event.target.value)} placeholder="+2348012345678" required />
        </label>
        <label>Username
          <input autoComplete="username" value={username} onChange={event => setUsername(event.target.value)} maxLength={30} autoCapitalize="none" spellCheck={false} required />
          <small className="auth-note">3 to 30 letters, numbers, dots, dashes or underscores.</small>
        </label>
        <PasswordField label="Password" value={newPassword} onChange={setNewPassword} autoComplete="new-password" show={show} hint={passwordHint(newPassword, confirmPassword)} />
        <PasswordField label="Repeat password" value={confirmPassword} onChange={setConfirmPassword} autoComplete="new-password" show={show} />
        {showToggle}
        <label className="auth-check auth-terms">
          <input type="checkbox" checked={agreed} onChange={event => setAgreed(event.target.checked)} required />
          <span>I agree to the <button type="button" className="auth-inline-link" onClick={() => onOpenLegal?.('terms')}>Terms of Use</button> and the <button type="button" className="auth-inline-link" onClick={() => onOpenLegal?.('privacy')}>Privacy Policy</button>.</span>
        </label>
        {status}
        <button type="submit" className="welcome-primary" disabled={busy || !ready}>{busy ? 'Sending code…' : 'Create account'}</button>
        <small className="auth-note">We email a 6-digit code to confirm your address before the account is created.</small>
        <button type="button" className="auth-link" onClick={() => go('login')}>Already have an account? Log in</button>
      </form>
    );
  }

  if (view === 'signup-code') {
    return (
      <form className={className} onSubmit={finishSignup}>
        <p>We emailed a 6-digit code to <strong>{email.trim()}</strong>. It expires in 10 minutes.</p>
        <label>Confirmation code
          <input inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} value={code} onChange={event => setCode(event.target.value.replace(/\D/g, ''))} autoFocus required />
        </label>
        {status}
        <button type="submit" className="welcome-primary" disabled={busy || code.length !== 6}>{busy ? 'Checking…' : 'Confirm and create account'}</button>
        <small className="auth-note">Nothing arrived? Check spam and the spelling of the address above.</small>
        <button type="button" className="auth-link" onClick={() => go('signup')}>Wrong email? Go back</button>
        <button type="button" className="auth-link" disabled={busy} onClick={startSignup}>Send a new code</button>
      </form>
    );
  }

  if (view === 'forgot') {
    return (
      <form className={className} onSubmit={startForgot}>
        <p><strong>Forgot your password?</strong> Enter your username or email and we will email a code to the address on the account.</p>
        <label>Username or email
          <input autoComplete="username" value={identifier} onChange={event => setIdentifier(event.target.value)} autoCapitalize="none" spellCheck={false} required />
        </label>
        {status}
        <button type="submit" className="welcome-primary" disabled={busy || !identifier.trim()}>{busy ? 'Sending…' : 'Email me a reset code'}</button>
        <button type="button" className="auth-link" onClick={() => go('login')}>Back to log in</button>
      </form>
    );
  }

  if (view === 'reset') {
    return (
      <form className={className} onSubmit={finishReset}>
        <label>Reset code
          <input inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} value={code} onChange={event => setCode(event.target.value.replace(/\D/g, ''))} autoFocus required />
        </label>
        <label>Username <small>(only if your account has none yet)</small>
          <input autoComplete="username" value={username} onChange={event => setUsername(event.target.value)} maxLength={30} autoCapitalize="none" spellCheck={false} />
        </label>
        <PasswordField label="New password" value={newPassword} onChange={setNewPassword} autoComplete="new-password" show={show} hint={passwordHint(newPassword, confirmPassword)} />
        <PasswordField label="Repeat new password" value={confirmPassword} onChange={setConfirmPassword} autoComplete="new-password" show={show} />
        {showToggle}
        {status}
        <button type="submit" className="welcome-primary" disabled={busy || code.length !== 6 || newPassword.length < 10 || newPassword !== confirmPassword}>{busy ? 'Saving…' : 'Set new password'}</button>
        <small className="auth-note">Changing the password signs you out on every device.</small>
        <button type="button" className="auth-link" onClick={() => go('forgot')}>Send a new code</button>
        <button type="button" className="auth-link" onClick={() => go('login')}>Back to log in</button>
      </form>
    );
  }

  if (view === 'forgot-username') {
    return (
      <form className={className} onSubmit={sendUsername}>
        <p><strong>Forgot your username?</strong> Enter the email on your account and we will send the username to that address.</p>
        <label>Email
          <input type="email" autoComplete="email" value={email} onChange={event => setEmail(event.target.value)} required />
        </label>
        {status}
        <button type="submit" className="welcome-primary" disabled={busy || !email.trim()}>{busy ? 'Sending…' : 'Email me my username'}</button>
        <button type="button" className="auth-link" onClick={() => go('login')}>Back to log in</button>
      </form>
    );
  }

  if (view === 'sent') {
    return (
      <div className={className}>
        <p>If an account uses <strong>{email.trim()}</strong>, we have emailed its username there. Check your spam folder if it does not arrive.</p>
        <button type="button" className="welcome-primary" onClick={() => go('login')}>Back to log in</button>
      </div>
    );
  }

  return (
    <form className={className} onSubmit={login}>
      <label>Username or email
        <input autoComplete="username" value={identifier} onChange={event => setIdentifier(event.target.value)} autoCapitalize="none" spellCheck={false} required />
      </label>
      <PasswordField label="Password" value={password} onChange={setPassword} autoComplete="current-password" show={show} />
      {showToggle}
      {status}
      <button type="submit" className="welcome-primary" disabled={busy || !identifier.trim() || !password}>{busy ? 'Logging in…' : 'Log in'}</button>
      <button type="button" className="auth-link" onClick={() => go('forgot')}>Forgot password?</button>
      <button type="button" className="auth-link" onClick={() => go('forgot-username')}>Forgot username?</button>
      <button type="button" className="auth-link" onClick={() => { go('signup'); setNewPassword(''); setConfirmPassword(''); }}>New here? Create an account</button>
    </form>
  );
}
