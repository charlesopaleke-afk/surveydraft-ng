import { useEffect, useRef } from 'react';

// Contact for privacy requests. Change this one line if the contact address changes.
export const LEGAL_CONTACT_EMAIL = 'info@peaksonsurveysolution.com';
export const LEGAL_OPERATOR = 'Peakson Survey Solution';
export const LEGAL_UPDATED = '10 December 2026';

function PrivacyPolicy() {
  return (
    <>
      <p><em>Last updated {LEGAL_UPDATED}.</em></p>
      <p>SurveyDraft NG ("the app") is developed and operated by {LEGAL_OPERATOR} ("we", "us"). It is a drafting aid that turns survey coordinates into a plot and a draft plan. This policy explains what personal data the app handles and why. {LEGAL_OPERATOR} is the controller of that data.</p>
      <h3>What we collect</h3>
      <ul>
        <li><strong>Account details:</strong> your full name, email address, phone number and username. The phone number is stored but is not verified.</li>
        <li><strong>Password:</strong> stored only as a salted one-way hash. We cannot read it, and we never email it.</li>
        <li><strong>Surveyor profile:</strong> the registration number, address, phone and email you choose to save for your plan sheets.</li>
        <li><strong>Your work:</strong> projects you sync to the cloud (coordinates, notes, plan settings) and files you upload to them.</li>
        <li><strong>Security records:</strong> sign-in events such as failed logins and blocked requests. IP addresses and emails in these records are stored as irreversible hashes, and records are deleted after about 90 days.</li>
        <li><strong>Session cookie:</strong> one strictly necessary cookie that keeps you signed in. We use no advertising or analytics cookies and no tracking.</li>
      </ul>
      <h3>Data kept on your device</h3>
      <p>Drafts and settings are saved in your browser (IndexedDB and local storage), separately for each account. Signing out does not erase them, so on a shared computer clear the site data in your browser settings.</p>
      <h3>Why we use it</h3>
      <p>To create and secure your account, send the confirmation and password-reset emails you ask for, store and sync your projects, protect the service from abuse, and fix faults. We do not sell your data and we do not use it for advertising.</p>
      <h3>Who handles it for us</h3>
      <ul>
        <li><strong>Cloudflare</strong> hosts the app and stores account data and files.</li>
        <li><strong>Resend</strong> delivers the emails the app sends (confirmation codes, resets and security notices).</li>
      </ul>
      <p>These providers process data on behalf of {LEGAL_OPERATOR} and may do so outside Nigeria. We share your data with no one else unless the law requires it.</p>
      <h3>Your choices and rights</h3>
      <p>You may ask us to access, correct or delete your account and cloud data, or to stop processing it, subject to the law, including the Nigeria Data Protection Act 2023. Email <strong>{LEGAL_CONTACT_EMAIL}</strong> and we will respond. You can also complain to the Nigeria Data Protection Commission.</p>
      <h3>Retention</h3>
      <p>Account data and projects are kept until you ask us to delete them. Emailed codes expire after 10 minutes, and sessions after 30 days.</p>
      <h3>Security</h3>
      <p>Connections use HTTPS, passwords are hashed, each account can reach only its own data, and sign-in attempts are rate limited. No online service is perfectly secure, so please use a strong, unique password.</p>
      <h3>Children</h3>
      <p>The app is for professional use and is not meant for people under 18.</p>
      <h3>Changes</h3>
      <p>We may update this policy. The date above shows the latest version.</p>
    </>
  );
}

function Terms() {
  return (
    <>
      <p><em>Last updated {LEGAL_UPDATED}.</em></p>
      <p>SurveyDraft NG ("the app") is developed and operated by {LEGAL_OPERATOR} ("we", "us"). By creating an account or using the app you agree to these terms.</p>
      <h3>1. What the app is</h3>
      <p>SurveyDraft NG is a drafting aid. It plots coordinates you enter and produces draft plans and exports. It is not a surveying authority and does not replace professional judgement.</p>
      <h3>2. Output is a draft</h3>
      <p>Everything the app produces is a draft until it has been checked, signed and certified by a licensed surveyor as the law requires. You are responsible for checking coordinates, datum and projection, units, scale, computations and every plan before relying on it, filing it or giving it to anyone. The app applies no datum or projection transformation of its own.</p>
      <h3>3. Your account</h3>
      <p>Give accurate details and keep your password private. You are responsible for activity under your account. Tell us promptly if you think it has been misused.</p>
      <h3>4. Your data</h3>
      <p>You keep ownership of the data you enter. You give us permission to store and process it only to run the service for you. Do not upload anything unlawful, or anything you have no right to use.</p>
      <h3>5. Acceptable use</h3>
      <p>Do not attack, probe, overload or bypass the security of the service, access other people's accounts or data, send spam through it, or use it for unlawful purposes. We may suspend accounts that break these rules.</p>
      <h3>6. Availability</h3>
      <p>We try to keep the app available but do not promise it will be uninterrupted or error-free. Features may change. Keep your own backups of important projects. The app can export them.</p>
      <h3>7. No warranty and limit of liability</h3>
      <p>The app is provided "as is". To the extent the law allows, we are not liable for indirect or consequential loss, loss of data, loss of profit, or any loss arising from the use of a draft that was not checked by a licensed surveyor. Nothing in these terms limits liability that cannot lawfully be limited.</p>
      <h3>8. Ending your use</h3>
      <p>You may stop using the app at any time and ask us to delete your account. We may suspend or end access for breach of these terms.</p>
      <h3>9. Changes and law</h3>
      <p>We may update these terms, and continued use means you accept the update. These terms are governed by the laws of the Federal Republic of Nigeria.</p>
      <h3>10. Contact</h3>
      <p>{LEGAL_OPERATOR}, <strong>{LEGAL_CONTACT_EMAIL}</strong>.</p>
    </>
  );
}

export default function LegalDialog({ doc, onClose, onSwitch }) {
  const closeRef = useRef(null);
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = event => { if (event.key === 'Escape') onClose?.(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const isPrivacy = doc === 'privacy';
  return (
    <div className="legal-backdrop" onClick={event => { if (event.target === event.currentTarget) onClose?.(); }}>
      <div className="legal-dialog" role="dialog" aria-modal="true" aria-labelledby="legal-title">
        <header>
          <h2 id="legal-title">{isPrivacy ? 'Privacy Policy' : 'Terms of Use'}</h2>
          <button type="button" ref={closeRef} className="legal-close" onClick={onClose} aria-label="Close">×</button>
        </header>
        <div className="legal-body">{isPrivacy ? <PrivacyPolicy /> : <Terms />}</div>
        <footer>
          <button type="button" className="auth-link" onClick={() => onSwitch?.(isPrivacy ? 'terms' : 'privacy')}>{isPrivacy ? 'Read the Terms of Use' : 'Read the Privacy Policy'}</button>
          <button type="button" className="button primary" onClick={onClose}>Close</button>
        </footer>
      </div>
    </div>
  );
}
