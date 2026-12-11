import { useEffect, useRef, useState } from 'react';
import { TOUR_STEPS } from './tour.mjs';

// Step-by-step first-run guide. It switches the workspace to the tab each step talks about,
// so the person sees the real screen behind the card.
export default function Tour({ onTab, onClose }) {
  const [index, setIndex] = useState(0);
  const step = TOUR_STEPS[index];
  const last = index === TOUR_STEPS.length - 1;
  const nextRef = useRef(null);

  useEffect(() => { onTab?.(step.tab); nextRef.current?.focus(); }, [index]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const onKey = event => { if (event.key === 'Escape') onClose?.(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="tour-card" role="dialog" aria-modal="false" aria-labelledby="tour-title" aria-live="polite">
      <div className="tour-progress" aria-hidden="true">
        {TOUR_STEPS.map((item, position) => <span key={position} className={position <= index ? 'on' : ''} />)}
      </div>
      <small className="tour-count">Step {index + 1} of {TOUR_STEPS.length}</small>
      <h2 id="tour-title">{step.title}</h2>
      <p>{step.text}</p>
      <div className="tour-actions">
        <button type="button" className="button secondary" onClick={onClose}>Skip tour</button>
        <span className="tour-spacer" />
        {index > 0 && <button type="button" className="button secondary" onClick={() => setIndex(index - 1)}>Back</button>}
        <button type="button" ref={nextRef} className="button primary" onClick={() => (last ? onClose?.() : setIndex(index + 1))}>{last ? 'Finish' : 'Next'}</button>
      </div>
    </div>
  );
}
