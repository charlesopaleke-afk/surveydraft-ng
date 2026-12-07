// Each signed-in account gets its own local workspace (its own IndexedDB database and its
// own sync baselines) so people sharing a browser never see each other's drafts.
// Signed-out use keeps the original, unsuffixed storage names.
let currentWorkspaceId = null;
const LAST_USER_KEY = 'surveydraft-ng-last-user';

export function setWorkspace(userId) {
  currentWorkspaceId = userId ? String(userId) : null;
}

export function getWorkspace() {
  return currentWorkspaceId;
}

export function workspaceSuffix(id = currentWorkspaceId) {
  return id ? '-u-' + encodeURIComponent(id) : '';
}

// Only a hint for offline starts: the last account that was verified on this device.
// It is cleared on sign-out and whenever the server says the session is gone.
export function rememberLastUser(userId, storage = globalThis.localStorage) {
  try {
    if (userId) storage?.setItem(LAST_USER_KEY, String(userId)); else storage?.removeItem(LAST_USER_KEY);
  } catch { /* private mode */ }
}

export function lastUserHint(storage = globalThis.localStorage) {
  try { return storage?.getItem(LAST_USER_KEY) || null; } catch { return null; }
}
