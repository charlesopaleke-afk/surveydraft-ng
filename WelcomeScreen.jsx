import './welcome.css';
import { useState } from 'react';
import AuthPanel from './AuthPanel.jsx';
import LegalDialog from './LegalDialog.jsx';

// Original illustration: total station on a tripod sighting a prism pole over a
// contoured site with a parcel traverse. Drawn for SurveyDraft NG; no third-party artwork.
function SurveyIllustration() {
  return (
    <svg className="welcome-art" viewBox="0 150 640 420" role="img" aria-label="Total station on a tripod sighting a prism pole across a contoured survey site">
      <defs>
        <linearGradient id="wl-steel" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#f4fafb" /><stop offset="1" stopColor="#9fbac4" />
        </linearGradient>
        <linearGradient id="wl-glow" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#4fe3a4" stopOpacity="0" /><stop offset="1" stopColor="#4fe3a4" stopOpacity=".9" />
        </linearGradient>
        <radialGradient id="wl-ground" cx=".5" cy=".4" r=".7">
          <stop offset="0" stopColor="#1b4a5c" stopOpacity=".9" /><stop offset="1" stopColor="#0b2230" stopOpacity="0" />
        </radialGradient>
      </defs>

      <ellipse cx="320" cy="470" rx="310" ry="86" fill="url(#wl-ground)" />
      <g fill="none" stroke="#7fc6b0" strokeOpacity=".32" strokeWidth="1.2">
        <ellipse cx="330" cy="468" rx="290" ry="74" />
        <path d="M60 470 C 120 420, 210 440, 270 424 S 420 396, 470 430 S 570 452, 600 462" />
        <path d="M95 492 C 160 452, 240 468, 300 452 S 430 430, 490 458 S 560 478, 590 482" />
        <path d="M150 516 C 210 486, 280 496, 340 482 S 450 466, 510 488" />
        <path d="M130 440 C 180 400, 250 410, 310 392 S 420 368, 470 396" />
      </g>

      <g fill="none" stroke="#e8f6f1" strokeOpacity=".55" strokeWidth="1.6" strokeLinejoin="round">
        <polygon points="104,500 222,452 330,486 286,538 150,540" strokeDasharray="7 5" />
      </g>
      <g fill="#4fe3a4">
        <circle cx="104" cy="500" r="4" /><circle cx="222" cy="452" r="4" /><circle cx="330" cy="486" r="4" />
        <circle cx="286" cy="538" r="4" /><circle cx="150" cy="540" r="4" />
      </g>
      <g className="wl-tag" fill="#cfe7e2" fontSize="11" fontWeight="700">
        <text x="88" y="494">P1</text><text x="224" y="444">P2</text><text x="338" y="484">P3</text>
        <text x="292" y="554">P4</text><text x="130" y="556">P5</text>
      </g>

      <line x1="352" y1="204" x2="508" y2="238" stroke="url(#wl-glow)" strokeWidth="2.4" strokeDasharray="3 6" />
      <g stroke="#9fd8e6" strokeOpacity=".7" fill="none" strokeWidth="1.4">
        <path d="M392 210 A 62 62 0 0 1 380 244" />
      </g>

      <g stroke="#d8ebf0" strokeWidth="6" strokeLinecap="round">
        <line x1="296" y1="318" x2="214" y2="500" />
        <line x1="304" y1="318" x2="388" y2="500" />
        <line x1="300" y1="318" x2="296" y2="520" />
      </g>
      <g stroke="#6f93a0" strokeWidth="2" strokeLinecap="round" opacity=".8">
        <line x1="258" y1="400" x2="342" y2="400" />
      </g>
      <rect x="276" y="304" width="48" height="16" rx="4" fill="#8fb0bb" />

      <rect x="270" y="278" width="60" height="28" rx="6" fill="url(#wl-steel)" />
      <rect x="264" y="206" width="18" height="76" rx="6" fill="url(#wl-steel)" />
      <rect x="318" y="206" width="18" height="76" rx="6" fill="url(#wl-steel)" />
      <rect x="268" y="228" width="10" height="22" rx="3" fill="#0f3342" />
      <circle cx="273" cy="262" r="3" fill="#4fe3a4" />

      <g transform="rotate(8 300 208)">
        <rect x="250" y="192" width="112" height="32" rx="10" fill="url(#wl-steel)" stroke="#6d93a1" strokeWidth="1.2" />
        <rect x="340" y="196" width="22" height="24" rx="7" fill="#0f3342" />
        <circle cx="351" cy="208" r="7" fill="#143f50" stroke="#7bd4e8" strokeWidth="1.6" />
        <circle cx="351" cy="208" r="2.6" fill="#7bd4e8" />
        <rect x="262" y="180" width="56" height="12" rx="5" fill="#b9d0d8" />
      </g>
      <circle cx="300" cy="208" r="8" fill="#e9f5f7" stroke="#6d93a1" strokeWidth="1.4" />

      <g>
        <line x1="522" y1="452" x2="522" y2="258" stroke="#d8ebf0" strokeWidth="5" strokeLinecap="round" />
        <line x1="522" y1="320" x2="522" y2="452" stroke="#e8805a" strokeWidth="5" strokeLinecap="butt" strokeDasharray="14 14" />
        <path d="M522 252 l-15 -22 h30 z" fill="#f2c14e" stroke="#c99a2b" strokeWidth="1.4" />
        <circle cx="522" cy="218" r="14" fill="#e9f5f7" stroke="#6d93a1" strokeWidth="1.6" />
        <circle cx="522" cy="218" r="6" fill="#143f50" />
        <path d="M512 462 q10 8 20 0" fill="none" stroke="#7fc6b0" strokeWidth="2" />
      </g>

      <g transform="translate(78 226)" fill="none" stroke="#cfe7e2" strokeWidth="1.4">
        <circle r="30" strokeOpacity=".5" />
        <path d="M0 -26 L7 0 L0 -6 L-7 0 Z" fill="#cfe7e2" stroke="none" />
        <text y="-36" textAnchor="middle" fontSize="12" fontWeight="800" fill="#cfe7e2" stroke="none">N</text>
      </g>
    </svg>
  );
}

const capabilities = [
  ['Coordinates to plan', 'Plot parcel corners from Eastings and Northings with bearings, distances and closure checks.'],
  ['Traverse computation', 'Angular and linear misclosure, Bowditch and Transit adjustment, relative precision.'],
  ['Scaled vector PDF', 'ISO sheet sizes at a stated scale with scale bar, north arrow and coordinate schedule.'],
  ['Works in the field', 'Installable and offline-ready. Your drafts stay in this browser until you sync.']
];

export default function WelcomeScreen({ status, error = '', onSignedIn, installInfo = null, onInstall }) {
  const checking = status === 'checking';
  const [legal, setLegal] = useState(null);
  return (
    <div className="welcome" role="dialog" aria-modal="true" aria-labelledby="welcome-title">
      <div className="welcome-grid" aria-hidden="true" />
      <header className="welcome-brand">
        <span className="welcome-mark" aria-hidden="true">⌖</span>
        <span>SurveyDraft <b>NG</b></span>
      </header>
      <div className="welcome-body">
        <section className="welcome-story">
          <p className="welcome-kicker">Cadastral &amp; engineering survey drafting</p>
          <h1 id="welcome-title">From field coordinates to a plan you can check.</h1>
          <p className="welcome-lede">A drafting workspace for land surveyors: compute the traverse, plot the parcel and export a scaled vector plan for your review and signature.</p>
          <ul className="welcome-list">
            {capabilities.map(([title, text]) => <li key={title}><strong>{title}</strong><span>{text}</span></li>)}
          </ul>
          <SurveyIllustration />
        </section>
        <section className="welcome-card" aria-label="Log in or sign up">
          <div className="welcome-card-head">
            <span className="welcome-lock" aria-hidden="true">◈</span>
            <div><strong>Surveyor workspace</strong><small>Your account &amp; cloud sync</small></div>
          </div>
          <p>Log in with your username or email and password, or create an account to open your own workspace. Your projects and surveyor details stay separate from everyone else's.</p>
          {checking
            ? <button type="button" className="welcome-primary" disabled>Checking session…</button>
            : <AuthPanel onSignedIn={onSignedIn} onOpenLegal={setLegal} />}
          {error && <p className="auth-error" role="alert">{error}</p>}
          {installInfo && (
            <div className="welcome-install">
              {installInfo.kind === 'prompt'
                ? <button type="button" className="welcome-install-button" onClick={onInstall}>⤓ Install SurveyDraft NG as an app</button>
                : <><strong>Install as an app</strong><small>{installInfo.text}</small></>}
            </div>
          )}
          <small className="welcome-fine">An account is required to use SurveyDraft NG. Your projects and surveyor details stay private to you.</small>
        </section>
      </div>
      <footer className="welcome-foot">
        Grid-coordinate drafting aid. Output is a draft until checked, signed and certified by a licensed surveyor. Developed by Peakson Survey Solution.
        <span className="welcome-legal">
          <button type="button" className="auth-inline-link" onClick={() => setLegal('privacy')}>Privacy Policy</button>
          <button type="button" className="auth-inline-link" onClick={() => setLegal('terms')}>Terms of Use</button>
        </span>
      </footer>
      {legal && <LegalDialog doc={legal} onClose={() => setLegal(null)} onSwitch={setLegal} />}
    </div>
  );
}
