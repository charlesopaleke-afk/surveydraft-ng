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
  const payload = await request('/api/projects');
  return Array.isArray(payload.projects) ? payload.projects : [];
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
