// Helpers for the "Install app" control. Kept pure so they can be unit tested.

export function isStandaloneDisplay(win) {
  try {
    return Boolean(win?.matchMedia?.('(display-mode: standalone)')?.matches || win?.navigator?.standalone === true);
  } catch {
    return false;
  }
}

// iOS/iPadOS Safari never fires beforeinstallprompt; installation is Share > Add to Home Screen.
export function isIosDevice(nav) {
  const agent = String(nav?.userAgent ?? '');
  if (/iPhone|iPad|iPod/i.test(agent)) return true;
  return /Macintosh/i.test(agent) && Number(nav?.maxTouchPoints) > 1; // iPadOS 13+ reports as a Mac
}

export function installHint({ installed, canPrompt, ios }) {
  if (installed) return null;
  if (canPrompt) return { kind: 'prompt', text: 'Install app' };
  if (ios) return { kind: 'hint', text: 'To install: tap Share, then Add to Home Screen.' };
  return { kind: 'hint', text: 'To install: use your browser menu, then Install app.' };
}
