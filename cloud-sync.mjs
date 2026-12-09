import { workspaceSuffix } from './workspace.mjs';

export class CloudApiError extends Error {
  constructor(message, { status = 0, code = 'CLOUD_API_ERROR', details = {} } = {}) {
    super(message);
    this.name = 'CloudApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

async function request(path, options = {}) {
  let response;
  try {
    response = await fetch(path, {
      ...options,
      credentials: 'same-origin',
      cache: 'no-store',
      headers: {
        Accept: 'application/json',
        ...(options.body instanceof Blob || options.body instanceof ArrayBuffer || options.body instanceof Uint8Array
          ? {}
          : { 'Content-Type': 'application/json' }),
        ...(options.headers ?? {})
      }
    });
  } catch {
    throw new CloudApiError('Could not reach SurveyDraft NG cloud services. Check your internet connection.', {
      code: 'NETWORK_ERROR'
    });
  }

  const type = response.headers.get('content-type') ?? '';
  if (!type.includes('application/json')) {
    if (response.redirected || response.status === 401 || response.status === 403) {
      throw new CloudApiError('Cloudflare Access sign-in is required. Sign in and try again.', {
        status: response.status,
        code: 'AUTH_REQUIRED'
      });
    }
    throw new CloudApiError('The cloud service returned an unexpected response.', {
      status: response.status,
      code: 'INVALID_SERVER_RESPONSE'
    });
  }

  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new CloudApiError('The cloud service returned an unreadable response.', {
      status: response.status,
      code: 'INVALID_SERVER_RESPONSE'
    });
  }

  if (!response.ok) {
    throw new CloudApiError(payload.error || 'The cloud request failed.', {
      status: response.status,
      code: payload.code || 'CLOUD_API_ERROR',
      details: payload
    });
  }
  return payload;
}

export function getCurrentUser() {
  return request('/api/me');
}

export async function listCloudProjects() {
  const payload = await request('/api/projects?summary=1');
  return Array.isArray(payload.projects) ? payload.projects : [];
}

// Returns the cloud copy of one project, or null when it does not exist yet.
export async function getCloudProject(projectId) {
  try {
    return await request('/api/projects/' + encodeURIComponent(projectId));
  } catch (error) {
    if (error instanceof CloudApiError && error.status === 404 && error.code === 'PROJECT_NOT_FOUND') return null;
    throw error;
  }
}

export function createCloudProject(project) {
  return request('/api/projects', {
    method: 'POST',
    body: JSON.stringify({ project })
  });
}

export function updateCloudProject(project, expectedUpdatedAt) {
  return request('/api/projects/' + encodeURIComponent(project.id), {
    method: 'PUT',
    body: JSON.stringify({ project, expectedUpdatedAt })
  });
}

export function listCloudFiles(projectId) {
  return request('/api/projects/' + encodeURIComponent(projectId) + '/files');
}

export function uploadCloudFile(projectId, file) {
  const fileName = encodeURIComponent(file.name || 'survey-backup.bin');
  return request('/api/projects/' + encodeURIComponent(projectId) + '/files', {
    method: 'POST',
    headers: {
      'Content-Type': file.type || 'application/octet-stream',
      'X-File-Name': fileName
    },
    body: file
  });
}

export async function downloadCloudFile(projectId, fileId) {
  let response;
  try {
    response = await fetch(
      '/api/projects/' + encodeURIComponent(projectId) + '/files/' + encodeURIComponent(fileId),
      { credentials: 'same-origin', cache: 'no-store' }
    );
  } catch {
    throw new CloudApiError('Could not reach SurveyDraft NG cloud services.', { code: 'NETWORK_ERROR' });
  }
  const responseType = response.headers.get('content-type') ?? '';
  if (response.redirected || responseType.includes('text/html')) {
    throw new CloudApiError('Your Cloudflare Access session may have expired. Sign in and retry the download.', {
      status: response.status,
      code: 'AUTH_REQUIRED'
    });
  }
  if (!response.ok) {
    let payload = {};
    try { payload = await response.json(); } catch { /* Non-JSON auth or gateway response. */ }
    throw new CloudApiError(payload.error || 'Could not download the cloud file.', {
      status: response.status,
      code: payload.code || 'FILE_DOWNLOAD_FAILED'
    });
  }
  return response.blob();
}

export function cloudLoginUrl() {
  return '/cdn-cgi/access/login';
}

export function cloudLogoutUrl() {
  return '/cdn-cgi/access/logout';
}

// --- Sync baselines ---------------------------------------------------------
// The cloud API rejects a write whose expectedUpdatedAt is not the cloud copy's
// current timestamp. That only protects newer cloud edits if expectedUpdatedAt is
// the timestamp this device last synchronised, NOT a value fetched just before
// writing. The baseline is therefore remembered per project on this device.
const BASELINE_BASE_KEY = 'surveydraft-ng-cloud-baselines-v1';
const baselineKey = () => BASELINE_BASE_KEY + workspaceSuffix();

function readBaselines(storage) {
  try {
    const parsed = JSON.parse(storage?.getItem(baselineKey()) ?? '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function getCloudBaseline(projectId, storage = globalThis.localStorage) {
  const value = readBaselines(storage)[String(projectId)];
  return typeof value === 'string' && value ? value : null;
}

export function setCloudBaseline(projectId, serverUpdatedAt, storage = globalThis.localStorage) {
  if (typeof serverUpdatedAt !== 'string' || !serverUpdatedAt) return;
  try {
    const baselines = readBaselines(storage);
    baselines[String(projectId)] = serverUpdatedAt;
    storage?.setItem(baselineKey(), JSON.stringify(baselines));
  } catch {
    // Storage may be unavailable (private mode). Without a baseline the next sync
    // falls back to the stricter conflict path rather than overwriting.
  }
}

export function clearCloudBaseline(projectId, storage = globalThis.localStorage) {
  try {
    const baselines = readBaselines(storage);
    delete baselines[String(projectId)];
    storage?.setItem(baselineKey(), JSON.stringify(baselines));
  } catch { /* nothing to clear */ }
}

/**
 * Decide what a sync of one local project may do. Pure so it can be tested.
 * remote: { updatedAt, project } or null. baseline: server updatedAt last synced here.
 * sameContent: local and cloud project content are identical (timestamps ignored).
 */
export function planCloudSync({ localRecord, remote, baseline, sameContent }) {
  if (!remote) return { action: 'upload' };
  if (sameContent) return { action: 'current', baseline: remote.updatedAt };

  if (baseline) {
    if (baseline !== remote.updatedAt) {
      return {
        action: 'conflict',
        reason: 'remote-changed',
        message: 'The cloud copy changed after this device last synced it (for example from another device). Pull the cloud version or compare backups before syncing; nothing was overwritten.'
      };
    }
    return { action: 'update', expectedUpdatedAt: remote.updatedAt };
  }

  // No baseline: this device has not synced the project since baselines were
  // introduced. Fall back to comparing project timestamps, still refusing to
  // overwrite a cloud copy that looks newer or cannot be compared.
  const localTime = Date.parse(localRecord?.updatedAt ?? '');
  const remoteTime = Date.parse(remote.project?.updatedAt ?? remote.updatedAt ?? '');
  if (!Number.isFinite(localTime) || !Number.isFinite(remoteTime) || localTime <= remoteTime) {
    return {
      action: 'conflict',
      reason: 'no-baseline',
      message: 'This cloud project is newer than or differs from the local copy. Pull the cloud version or compare backups before syncing.'
    };
  }
  return { action: 'update', expectedUpdatedAt: remote.updatedAt };
}

// Account sign-up / sign-in by emailed one-time code. Same flow for new and returning users.
export function requestSignInCode(email) {
  return request('/api/auth/request', { method: 'POST', body: JSON.stringify({ email }) });
}

export function verifySignInCode(email, code, name = '') {
  return request('/api/auth/verify', { method: 'POST', body: JSON.stringify({ email, code, name }) });
}

export function signOutAccount() {
  return request('/api/auth/logout', { method: 'POST', body: '{}' });
}

export function saveAccountProfile(profile, name) {
  return request('/api/profile', { method: 'PUT', body: JSON.stringify({ profile, name }) });
}

// Lost access to the email address: sign in with one saved recovery code.
export function recoverWithCode(email, recoveryCode) {
  return request('/api/auth/recover', { method: 'POST', body: JSON.stringify({ email, recoveryCode }) });
}

// Signed in: replace all recovery codes with a new set (shown once).
export function regenerateRecoveryCodes() {
  return request('/api/recovery-codes', { method: 'POST', body: '{}' });
}
