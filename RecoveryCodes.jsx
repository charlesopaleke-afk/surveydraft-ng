import { useState } from 'react';

// Shows a set of recovery codes once, with copy and download, and asks the user to confirm
// they have saved them before continuing. The codes are never shown again.
export default function RecoveryCodes({ codes, onDone, className = 'auth-panel' }) {
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  const text = 'SurveyDraft NG recovery codes\nEach code works once. Keep them somewhere safe and private.\n\n' + codes.join('\n') + '\n';

  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setCopied(true); } catch { setCopied(false); }
  };
  const download = () => {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    const link = document.createElement('a');
    link.href = url; link.download = 'surveydraft-recovery-codes.txt';
    document.body.appendChild(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className={className} role="group" aria-label="Recovery codes">
      <p><strong>Save your recovery codes.</strong> If you ever lose access to your email, one of these signs you back in. Each works once, and they are shown only now.</p>
      <ul className="recovery-codes">
        {codes.map(code => <li key={code}><code>{code}</code></li>)}
      </ul>
      <div className="recovery-actions">
        <button type="button" className="auth-link" onClick={copy}>{copied ? 'Copied' : 'Copy'}</button>
        <button type="button" className="auth-link" onClick={download}>Download .txt</button>
      </div>
      <label className="recovery-confirm">
        <input type="checkbox" checked={saved} onChange={event => setSaved(event.target.checked)} />
        I have saved these codes somewhere safe
      </label>
      <button type="button" className="welcome-primary" disabled={!saved} onClick={onDone}>Continue</button>
    </div>
  );
}
