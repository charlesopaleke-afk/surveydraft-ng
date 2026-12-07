import { createRemoteJWKSet, jwtVerify } from "jose";
import { handleAuthRoutes, handleProfile, userForSession, crossSiteWrite, mailConfigured } from "./auth.mjs";

const SECURITY_HEADERS = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Frame-Options": "DENY",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  // Report-only: observes violations in the browser console without blocking anything.
  // Switch to Content-Security-Policy once the app has been checked in a browser.
  "Content-Security-Policy-Report-Only": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
};

const MAX_JSON_BYTES = 1024 * 1024;
const MAX_PROJECT_POINTS = 10000;
const MAX_PROJECT_ANNOTATIONS = 5000;
const MAX_FILE_BYTES = 24 * 1024 * 1024;

let accessJwks = { teamDomain: "", keySet: null };

function getAccessJwks(teamDomain) {
  if (accessJwks.teamDomain !== teamDomain || !accessJwks.keySet) {
    accessJwks = {
      teamDomain,
      keySet: createRemoteJWKSet(
        new URL(teamDomain + "/cdn-cgi/access/certs"),
        { cacheMaxAge: 60 * 60 * 1000, cooldownDuration: 30 * 1000, timeoutDuration: 5000 }
      )
    };
  }
  return accessJwks.keySet;
}

function json(data, status = 200, extraHeaders = {}) {
  return Response.json(data, {
    status,
    headers: { ...SECURITY_HEADERS, ...extraHeaders }
  });
}

function apiError(status, code, message, details = {}) {
  return json({ error: message, code, ...details }, status);
}

export async function verifyAccessIdentity(request, env) {
  let rawTeamDomain = String(env.ACCESS_TEAM_DOMAIN || "").trim();
  while (rawTeamDomain.endsWith("/")) rawTeamDomain = rawTeamDomain.slice(0, -1);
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
    const { payload } = await jwtVerify(token, getAccessJwks(teamDomain), {
      issuer: teamDomain,
      audience,
      algorithms: ["RS256"],
      clockTolerance: 60
    });
    if (
      typeof payload.sub !== "string" ||
      !payload.sub ||
      typeof payload.email !== "string" ||
      !payload.email.includes("@")
    ) {
      throw new Error("Verified Access identity is incomplete.");
    }

    return {
      ok: true,
      user: {
        id: payload.sub,
        email: payload.email.trim().toLowerCase()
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
    point.easting === "" || point.northing === "" ||
    point.easting === null || point.northing === null ||
    !Number.isFinite(Number(point.easting)) ||
    !Number.isFinite(Number(point.northing))
  )) return "Project contains invalid coordinate values.";
  const size = new TextEncoder().encode(JSON.stringify(project)).byteLength;
  if (size > MAX_JSON_BYTES) return "Project data exceeds the 1 MiB cloud metadata limit.";
  return null;
}

async function readBoundedBody(request, maxBytes) {
  const declaredSize = Number(request.headers.get("content-length") || 0);
  if (declaredSize > maxBytes) return { error: "Request body is too large." };
  if (!request.body) return { bytes: new Uint8Array() };

  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        return { error: "Request body is too large." };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { bytes };
}

async function readJson(request) {
  const result = await readBoundedBody(request, MAX_JSON_BYTES);
  if (result.error) return { error: result.error };
  if (!result.bytes.byteLength) return { error: "Request body must be valid JSON." };
  try {
    return { value: JSON.parse(new TextDecoder().decode(result.bytes)) };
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

export async function handleProjects(request, env, user, url) {
  if (url.pathname === "/api/projects" && request.method === "GET") {
    // ?summary=1 lists names and timestamps only. The full list can carry up to 500
    // projects of up to 1 MiB each, so clients fetch one project at a time instead.
    const summary = url.searchParams.get("summary") === "1";
    const result = await env.DB.prepare(
      summary
        ? "SELECT id, name, schema_version, created_at, updated_at FROM projects WHERE owner_id = ? ORDER BY updated_at DESC LIMIT 500"
        : "SELECT id, name, schema_version, metadata_json, created_at, updated_at FROM projects WHERE owner_id = ? ORDER BY updated_at DESC LIMIT 500"
    ).bind(user.id).all();
    return json({
      projects: result.results.map(row => ({
        id: row.id,
        name: row.name,
        schemaVersion: row.schema_version,
        ...(summary ? {} : { project: projectFromRow(row) }),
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

    try { await writeSyncEvent(env, user.id, project.id, "project.create"); } catch { /* The project is already stored; audit logging must not turn a successful create into a failure. */ }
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
    if (!request.body) return apiError(400, "EMPTY_FILE", "A file body is required.");
    const body = await readBoundedBody(request, MAX_FILE_BYTES);
    if (body.error) return apiError(413, "FILE_TOO_LARGE", "File exceeds the 24 MiB per-file limit for this app.");
    const bytes = body.bytes;
    if (!bytes.byteLength) return apiError(400, "EMPTY_FILE", "Empty files cannot be uploaded.");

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
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('projects', 'project_files', 'sync_events', 'users', 'sessions', 'login_codes') ORDER BY name"
        ).all();
        const tables = result.results.map(row => row.name);
        const databaseReady = tables.length === 6;
        return json({
          ok: databaseReady && Boolean(env.FILES),
          service: "SurveyDraft NG",
          database: databaseReady ? "connected" : "incomplete",
          tables,
          fileStorage: env.FILES ? "Cloudflare Workers KV connected" : "not-configured",
          fileStorageLimits: "Free plan: 1 GB namespace/account storage; 25 MiB maximum per value; this app accepts files up to 24 MiB",
          authentication: "email-code accounts",
          signInEmail: mailConfigured(env) ? "configured" : "not-configured",
          projectSync: "protected-endpoints-enabled",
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
      const helpers = { json, apiError, readJson };
      try {
        const authResponse = await handleAuthRoutes(request, env, url, helpers);
        if (authResponse) return authResponse;
      } catch {
        return apiError(500, "AUTH_REQUEST_FAILED", "The sign-in request could not be completed.");
      }

      if (crossSiteWrite(request, url)) {
        return apiError(403, "CROSS_SITE_REQUEST", "Cross-site requests are not allowed.");
      }

      // A SurveyDraft NG account session comes first. A valid Cloudflare Access login
      // still works, so the original owner keeps access to existing projects.
      let identity = null;
      try {
        const sessionUser = await userForSession(request, env);
        if (sessionUser) identity = { ok: true, user: sessionUser };
      } catch { /* Fall through to the sign-in required response. */ }
      if (!identity && request.headers.get("cf-access-jwt-assertion")) {
        const access = await verifyAccessIdentity(request, env);
        if (access.ok) identity = access;
      }
      if (!identity) {
        return apiError(401, "AUTH_REQUIRED", "Sign in to use cloud projects and file storage.");
      }

      try {
        if (url.pathname === "/api/me" && request.method === "GET") {
          return json({ user: identity.user });
        }
        if (url.pathname === "/api/profile" && request.method === "PUT") {
          if (!identity.user.profile) return apiError(400, "PROFILE_UNAVAILABLE", "Profiles belong to SurveyDraft NG accounts. Sign in with an email code to use one.");
          return await handleProfile(request, env, identity.user, helpers);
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
