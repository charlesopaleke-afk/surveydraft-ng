const SECURITY_HEADERS = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Frame-Options": "DENY",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()"
};

const MAX_JSON_BYTES = 1024 * 1024;
const MAX_PROJECT_POINTS = 10000;
const MAX_PROJECT_ANNOTATIONS = 5000;
const MAX_FILE_BYTES = 24 * 1024 * 1024;

let jwksCache = { uri: "", keys: [], expiresAt: 0 };

function json(data, status = 200, extraHeaders = {}) {
  return Response.json(data, {
    status,
    headers: { ...SECURITY_HEADERS, ...extraHeaders }
  });
}

function apiError(status, code, message, details = {}) {
  return json({ error: message, code, ...details }, status);
}

function decodeBase64Url(value) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
  return Uint8Array.from(atob(padded), character => character.charCodeAt(0));
}

function decodeJwtPart(value) {
  const bytes = decodeBase64Url(value);
  return JSON.parse(new TextDecoder().decode(bytes));
}

async function getAccessKeys(teamDomain) {
  const uri = teamDomain + "/cdn-cgi/access/certs";
  if (jwksCache.uri === uri && jwksCache.expiresAt > Date.now()) {
    return jwksCache.keys;
  }

  const response = await fetch(uri, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(5000)
  });
  if (!response.ok) throw new Error("Cloudflare Access public keys are unavailable.");

  const document = await response.json();
  if (!Array.isArray(document.keys) || document.keys.length === 0) {
    throw new Error("Cloudflare Access public key set is invalid.");
  }

  jwksCache = {
    uri,
    keys: document.keys.filter(key => key.kty === "RSA" && key.alg === "RS256" && key.kid),
    expiresAt: Date.now() + 60 * 60 * 1000
  };
  if (!jwksCache.keys.length) throw new Error("No supported Cloudflare Access signing key was found.");
  return jwksCache.keys;
}

export async function verifyAccessIdentity(request, env) {
  const rawTeamDomain = String(env.ACCESS_TEAM_DOMAIN || "").trim().replace(/\/+$/, "");
  const audience = String(env.ACCESS_AUD || "").trim();
  if (!rawTeamDomain || !audience) {
    return { ok: false, status: 503, code: "AUTH_NOT_CONFIGURED" };
  }

  let teamUrl;
  try {
    teamUrl = new URL(rawTeamDomain);
  } catch {
    return { ok: false, status: 503, code: "AUTH_CONFIGURATION_INVALID" };
  }
  if (
    teamUrl.protocol !== "https:" ||
    !teamUrl.hostname.endsWith(".cloudflareaccess.com") ||
    teamUrl.pathname !== "/" ||
    teamUrl.search ||
    teamUrl.hash
  ) {
    return { ok: false, status: 503, code: "AUTH_CONFIGURATION_INVALID" };
  }
  const teamDomain = teamUrl.origin;

  const token = request.headers.get("cf-access-jwt-assertion");
  if (!token) return { ok: false, status: 401, code: "AUTH_REQUIRED" };

  try {
    const parts = token.split(".");
    if (parts.length !== 3 || parts.some(part => !part)) throw new Error("Invalid token format.");

    const header = decodeJwtPart(parts[0]);
    const claims = decodeJwtPart(parts[1]);
    if (header.alg !== "RS256" || typeof header.kid !== "string") {
      throw new Error("Unsupported token signing algorithm.");
    }

    const now = Math.floor(Date.now() / 1000);
    const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (
      claims.iss !== teamDomain ||
      !audiences.includes(audience) ||
      !Number.isFinite(claims.exp) ||
      claims.exp <= now ||
      (Number.isFinite(claims.nbf) && claims.nbf > now + 60) ||
      (Number.isFinite(claims.iat) && claims.iat > now + 60) ||
      typeof claims.sub !== "string" ||
      !claims.sub ||
      typeof claims.email !== "string" ||
      !claims.email.includes("@")
    ) {
      throw new Error("Token claims are invalid.");
    }

    const keys = await getAccessKeys(teamDomain);
    const jwk = keys.find(key => key.kid === header.kid);
    if (!jwk) {
      jwksCache.expiresAt = 0;
      const refreshed = await getAccessKeys(teamDomain);
      const replacement = refreshed.find(key => key.kid === header.kid);
      if (!replacement) throw new Error("Token signing key was not found.");
      const cryptoKey = await crypto.subtle.importKey(
        "jwk",
        replacement,
        { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
        false,
        ["verify"]
      );
      const valid = await crypto.subtle.verify(
        "RSASSA-PKCS1-v1_5",
        cryptoKey,
        decodeBase64Url(parts[2]),
        new TextEncoder().encode(parts[0] + "." + parts[1])
      );
      if (!valid) throw new Error("Token signature is invalid.");
    } else {
      const cryptoKey = await crypto.subtle.importKey(
        "jwk",
        jwk,
        { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
        false,
        ["verify"]
      );
      const valid = await crypto.subtle.verify(
        "RSASSA-PKCS1-v1_5",
        cryptoKey,
        decodeBase64Url(parts[2]),
        new TextEncoder().encode(parts[0] + "." + parts[1])
      );
      if (!valid) throw new Error("Token signature is invalid.");
    }

    return {
      ok: true,
      user: {
        id: claims.sub,
        email: claims.email.trim().toLowerCase()
      }
    };
  } catch {
    return { ok: false, status: 401, code: "INVALID_ACCESS_TOKEN" };
  }
}

function safeProjectId(value) {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value);
}

export function validateProjectPayload(project) {
  if (!project || typeof project !== "object" || Array.isArray(project)) return "Project must be an object.";
  if (!safeProjectId(project.id)) return "Project ID is invalid.";
  if (typeof project.name !== "string" || !project.name.trim() || project.name.length > 200) return "Project name is invalid.";
  if (!Array.isArray(project.points) || project.points.length > MAX_PROJECT_POINTS) return "Project coordinate list is invalid or too large.";
  if (!Array.isArray(project.annotations) || project.annotations.length > MAX_PROJECT_ANNOTATIONS) return "Project annotations are invalid or too large.";
  if (!Number.isInteger(project.schemaVersion) || project.schemaVersion < 1 || project.schemaVersion > 100) return "Project schema version is invalid.";
  if (project.points.some(point =>
    !point || typeof point !== "object" ||
    !Number.isFinite(Number(point.easting)) ||
    !Number.isFinite(Number(point.northing))
  )) return "Project contains invalid coordinate values.";
  const size = new TextEncoder().encode(JSON.stringify(project)).byteLength;
  if (size > MAX_JSON_BYTES) return "Project data exceeds the 1 MiB cloud metadata limit.";
  return null;
}

async function readJson(request) {
  const declaredSize = Number(request.headers.get("content-length") || 0);
  if (declaredSize > MAX_JSON_BYTES) return { error: "Request body is too large." };
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > MAX_JSON_BYTES) return { error: "Request body is too large." };
  try {
    return { value: JSON.parse(text) };
  } catch {
    return { error: "Request body must be valid JSON." };
  }
}

async function writeSyncEvent(env, ownerId, projectId, eventType) {
  await env.DB.prepare(
    "INSERT INTO sync_events (id, owner_id, project_id, event_type, created_at) VALUES (?, ?, ?, ?, ?)"
  ).bind(crypto.randomUUID(), ownerId, projectId, eventType, new Date().toISOString()).run();
}

async function getOwnedProject(env, projectId, ownerId) {
  return env.DB.prepare(
    "SELECT id, owner_id, name, schema_version, metadata_json, created_at, updated_at FROM projects WHERE id = ? AND owner_id = ?"
  ).bind(projectId, ownerId).first();
}

async function sha256Hex(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

function safeFileName(value) {
  let decoded = String(value || "upload.bin");
  try { decoded = decodeURIComponent(decoded); } catch { /* Keep the original text. */ }
  decoded = decoded.replace(/[\\/\u0000-\u001f\u007f]/g, "_").trim().slice(0, 160);
  return decoded || "upload.bin";
}

function projectFromRow(row) {
  try { return JSON.parse(row.metadata_json); }
  catch { return null; }
}

async function handleProjects(request, env, user, url) {
  if (url.pathname === "/api/projects" && request.method === "GET") {
    const result = await env.DB.prepare(
      "SELECT id, name, schema_version, metadata_json, created_at, updated_at FROM projects WHERE owner_id = ? ORDER BY updated_at DESC LIMIT 500"
    ).bind(user.id).all();
    return json({
      projects: result.results.map(row => ({
        id: row.id,
        name: row.name,
        schemaVersion: row.schema_version,
        project: projectFromRow(row),
        createdAt: row.created_at,
        updatedAt: row.updated_at
      }))
    });
  }

  if (url.pathname === "/api/projects" && request.method === "POST") {
    const parsed = await readJson(request);
    if (parsed.error) return apiError(400, "INVALID_JSON", parsed.error);
    const project = parsed.value?.project ?? parsed.value;
    const invalid = validateProjectPayload(project);
    if (invalid) return apiError(400, "INVALID_PROJECT", invalid);

    const now = new Date().toISOString();
    const existing = await env.DB.prepare(
      "SELECT owner_id FROM projects WHERE id = ?"
    ).bind(project.id).first();
    if (existing) return apiError(409, "PROJECT_ALREADY_EXISTS", "A project with this ID already exists in cloud storage.");

    try {
      await env.DB.prepare(
        "INSERT INTO projects (id, owner_id, name, schema_version, metadata_json, object_key, created_at, updated_at) VALUES (?, ?, ?, ?, ?, NULL, ?, ?)"
      ).bind(
        project.id, user.id, project.name.trim(), project.schemaVersion,
        JSON.stringify(project), now, now
      ).run();
    } catch {
      return apiError(409, "PROJECT_ALREADY_EXISTS", "A project with this ID already exists in cloud storage.");
    }

    await writeSyncEvent(env, user.id, project.id, "project.create");
    return json({ project, createdAt: now, updatedAt: now }, 201);
  }

  const projectMatch = url.pathname.match(/^\/api\/projects\/([^/]+)$/);
  if (projectMatch) {
    const projectId = decodeURIComponent(projectMatch[1]);
    if (!safeProjectId(projectId)) return apiError(400, "INVALID_PROJECT_ID", "Project ID is invalid.");

    if (request.method === "GET") {
      const row = await getOwnedProject(env, projectId, user.id);
      if (!row) return apiError(404, "PROJECT_NOT_FOUND", "Project was not found.");
      return json({
        project: projectFromRow(row),
        createdAt: row.created_at,
        updatedAt: row.updated_at
      });
    }

    if (request.method === "PUT") {
      const parsed = await readJson(request);
      if (parsed.error) return apiError(400, "INVALID_JSON", parsed.error);
      const project = parsed.value?.project ?? parsed.value;
      const invalid = validateProjectPayload(project);
      if (invalid) return apiError(400, "INVALID_PROJECT", invalid);
      if (project.id !== projectId) return apiError(400, "PROJECT_ID_MISMATCH", "Project ID does not match the request URL.");
      const expectedUpdatedAt = parsed.value?.expectedUpdatedAt;
      if (typeof expectedUpdatedAt !== "string" || !expectedUpdatedAt) {
        return apiError(428, "PRECONDITION_REQUIRED", "Supply expectedUpdatedAt from the last cloud sync to prevent overwriting newer changes.");
      }

      const existing = await getOwnedProject(env, projectId, user.id);
      if (!existing) return apiError(404, "PROJECT_NOT_FOUND", "Project was not found.");
      if (existing.updated_at !== expectedUpdatedAt) {
        return apiError(409, "SYNC_CONFLICT", "The cloud project changed since the last sync. Review both copies before replacing either.", {
          serverUpdatedAt: existing.updated_at
        });
      }

      const now = new Date().toISOString();
      const result = await env.DB.prepare(
        "UPDATE projects SET name = ?, schema_version = ?, metadata_json = ?, updated_at = ? WHERE id = ? AND owner_id = ? AND updated_at = ?"
      ).bind(
        project.name.trim(), project.schemaVersion, JSON.stringify(project), now,
        projectId, user.id, expectedUpdatedAt
      ).run();
      if (!result.meta?.changes) {
        return apiError(409, "SYNC_CONFLICT", "The cloud project changed during this sync. Reload it and compare changes.");
      }
      try { await writeSyncEvent(env, user.id, projectId, "project.update"); } catch { /* Keep the committed project available if audit logging is temporarily unavailable. */ }
      return json({ project, createdAt: existing.created_at, updatedAt: now });
    }

    if (request.method === "DELETE") {
      const existing = await getOwnedProject(env, projectId, user.id);
      if (!existing) return apiError(404, "PROJECT_NOT_FOUND", "Project was not found.");
      const files = await env.DB.prepare(
        "SELECT object_key FROM project_files WHERE project_id = ? AND owner_id = ?"
      ).bind(projectId, user.id).all();
      await Promise.all(files.results.map(file => env.FILES.delete(file.object_key)));
      await env.DB.prepare(
        "DELETE FROM project_files WHERE project_id = ? AND owner_id = ?"
      ).bind(projectId, user.id).run();
      await env.DB.prepare(
        "DELETE FROM projects WHERE id = ? AND owner_id = ?"
      ).bind(projectId, user.id).run();
      try { await writeSyncEvent(env, user.id, projectId, "project.delete"); } catch { /* The project deletion is already complete. */ }
      return json({ deleted: true });
    }
  }

  return null;
}

async function handleProjectFiles(request, env, user, url) {
  const match = url.pathname.match(/^\/api\/projects\/([^/]+)\/files(?:\/([^/]+))?$/);
  if (!match) return null;

  const projectId = decodeURIComponent(match[1]);
  if (!safeProjectId(projectId)) return apiError(400, "INVALID_PROJECT_ID", "Project ID is invalid.");
  const project = await getOwnedProject(env, projectId, user.id);
  if (!project) return apiError(404, "PROJECT_NOT_FOUND", "Project was not found.");

  const fileId = match[2] ? decodeURIComponent(match[2]) : null;
  if (!fileId && request.method === "GET") {
    const result = await env.DB.prepare(
      "SELECT id, mime_type, file_size, file_name, created_at FROM project_files WHERE project_id = ? AND owner_id = ? ORDER BY created_at DESC"
    ).bind(projectId, user.id).all();
    return json({ files: result.results });
  }

  if (!fileId && request.method === "POST") {
    const declaredSize = Number(request.headers.get("content-length") || 0);
    if (declaredSize > MAX_FILE_BYTES) return apiError(413, "FILE_TOO_LARGE", "File exceeds the 24 MiB per-file limit for this app.");
    if (!request.body) return apiError(400, "EMPTY_FILE", "A file body is required.");
    const bytes = await request.arrayBuffer();
    if (!bytes.byteLength) return apiError(400, "EMPTY_FILE", "Empty files cannot be uploaded.");
    if (bytes.byteLength > MAX_FILE_BYTES) return apiError(413, "FILE_TOO_LARGE", "File exceeds the 24 MiB per-file limit for this app.");

    const id = crypto.randomUUID();
    const fileName = safeFileName(request.headers.get("x-file-name"));
    const mimeType = (request.headers.get("content-type") || "application/octet-stream").split(";")[0].trim().toLowerCase().slice(0, 120);
    const objectKey = "files/" + await sha256Hex(user.id) + "/" + projectId + "/" + id;
    const createdAt = new Date().toISOString();

    await env.FILES.put(objectKey, bytes, {
      metadata: { fileId: id, projectId, mimeType, fileSize: bytes.byteLength, fileName }
    });
    try {
      await env.DB.prepare(
        "INSERT INTO project_files (id, project_id, owner_id, object_key, mime_type, file_size, created_at, file_name) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
      ).bind(id, projectId, user.id, objectKey, mimeType, bytes.byteLength, createdAt, fileName).run();
    } catch {
      await env.FILES.delete(objectKey);
      return apiError(503, "FILE_METADATA_FAILED", "The file could not be registered. Please retry the upload.");
    }
    try {
      await writeSyncEvent(env, user.id, projectId, "file.upload");
    } catch {
      // Storage and metadata are already committed; audit logging failure must not orphan the file.
    }
    return json({ file: { id, projectId, fileName, mimeType, fileSize: bytes.byteLength, createdAt } }, 201);
  }

  if (!fileId || !/^[A-Za-z0-9-]{36}$/.test(fileId)) {
    return apiError(400, "INVALID_FILE_ID", "File ID is invalid.");
  }

  const file = await env.DB.prepare(
    "SELECT id, object_key, mime_type, file_size, file_name, created_at FROM project_files WHERE id = ? AND project_id = ? AND owner_id = ?"
  ).bind(fileId, projectId, user.id).first();
  if (!file) return apiError(404, "FILE_NOT_FOUND", "File was not found.");

  if (request.method === "GET") {
    const value = await env.FILES.get(file.object_key, "arrayBuffer");
    if (!value) return apiError(404, "FILE_CONTENT_MISSING", "Stored file content was not found.");
    const encodedName = encodeURIComponent(file.file_name || "download.bin");
    return new Response(value, {
      status: 200,
      headers: {
        ...SECURITY_HEADERS,
        "Content-Type": "application/octet-stream",
        "Content-Length": String(file.file_size),
        "Content-Disposition": "attachment; filename=\"download\"; filename*=UTF-8''" + encodedName
      }
    });
  }

  if (request.method === "DELETE") {
    await env.FILES.delete(file.object_key);
    await env.DB.prepare(
      "DELETE FROM project_files WHERE id = ? AND project_id = ? AND owner_id = ?"
    ).bind(fileId, projectId, user.id).run();
    try { await writeSyncEvent(env, user.id, projectId, "file.delete"); } catch { /* File deletion is already complete. */ }
    return json({ deleted: true });
  }

  return apiError(405, "METHOD_NOT_ALLOWED", "Method not allowed.");
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/health") {
      try {
        const result = await env.DB.prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('projects', 'project_files', 'sync_events') ORDER BY name"
        ).all();
        const tables = result.results.map(row => row.name);
        const databaseReady = tables.length === 3;
        return json({
          ok: databaseReady && Boolean(env.FILES),
          service: "SurveyDraft NG",
          database: databaseReady ? "connected" : "incomplete",
          tables,
          fileStorage: env.FILES ? "Cloudflare Workers KV connected" : "not-configured",
          fileStorageLimits: "Free plan: 1 GB namespace/account storage; 25 MiB maximum per value; this app accepts files up to 24 MiB",
          authentication: env.ACCESS_TEAM_DOMAIN && env.ACCESS_AUD ? "configured" : "not-configured",
          projectSync: env.ACCESS_TEAM_DOMAIN && env.ACCESS_AUD ? "protected-endpoints-enabled" : "disabled-until-cloudflare-access-is-configured",
          timestamp: new Date().toISOString()
        });
      } catch {
        return json({
          ok: false,
          service: "SurveyDraft NG",
          database: "unavailable",
          fileStorage: env.FILES ? "Cloudflare Workers KV connected" : "not-configured",
          authentication: "not-configured",
          timestamp: new Date().toISOString()
        }, 503);
      }
    }

    if (url.pathname.startsWith("/api/")) {
      const identity = await verifyAccessIdentity(request, env);
      if (!identity.ok) {
        if (identity.code === "AUTH_NOT_CONFIGURED" || identity.code === "AUTH_CONFIGURATION_INVALID") {
          return apiError(503, identity.code, "Cloudflare Access authentication must be configured before cloud data APIs can be used.");
        }
        return apiError(401, identity.code, "Sign in through Cloudflare Access to use cloud projects and file storage.");
      }

      try {
        if (url.pathname === "/api/me" && request.method === "GET") {
          return json({ user: identity.user });
        }
        const fileResponse = await handleProjectFiles(request, env, identity.user, url);
        if (fileResponse) return fileResponse;
        const projectResponse = await handleProjects(request, env, identity.user, url);
        if (projectResponse) return projectResponse;
        return apiError(404, "API_ROUTE_NOT_FOUND", "API route was not found.");
      } catch {
        return apiError(500, "API_REQUEST_FAILED", "The cloud request could not be completed. No project data was returned.");
      }
    }

    const response = await env.ASSETS.fetch(request);
    const headers = new Headers(response.headers);
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
      if (!headers.has(name)) headers.set(name, value);
    }
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers
    });
  }
};
