// Shared security helpers for the Worker: rate limiting, security-event logging, request checks.
// Everything here uses bound D1 queries and Web Crypto only.

export const LIMITS = {
  authPerIp: { limit: 40, windowSeconds: 600 },
  anonApiPerIp: { limit: 60, windowSeconds: 600 },
  apiPerUser: { limit: 600, windowSeconds: 600 },
  writePerUser: { limit: 120, windowSeconds: 600 },
  uploadPerUser: { limit: 30, windowSeconds: 3600 }
};

export const FILE_LIMITS = {
  maxFilesPerProject: 50,
  maxBytesPerUser: 200 * 1024 * 1024
};

export async function sha256Hex(value) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

// Stable, non-reversible tag for an IP address or email so logs never hold the raw value.
export async function hashTag(env, value) {
  return (await sha256Hex((env.SECURITY_SALT || 'surveydraft-ng') + ':' + String(value ?? 'unknown'))).slice(0, 32);
}

export function clientIp(request) {
  return request.headers.get('cf-connecting-ip') || 'unknown';
}

// Fixed-window counter in D1. Fails open if the counter itself is unavailable, so a counter
// fault never locks everyone out; the failure is written to the Worker log.
export async function rateLimit(env, key, { limit, windowSeconds }) {
  try {
    const nowSeconds = Math.floor(Date.now() / 1000);
    const windowStart = Math.floor(nowSeconds / windowSeconds) * windowSeconds;
    const row = await env.DB.prepare(
      'INSERT INTO rate_limits (bucket, count, expires_at) VALUES (?, 1, ?) ON CONFLICT(bucket) DO UPDATE SET count = count + 1 RETURNING count'
    ).bind(key + ':' + windowStart, windowStart + windowSeconds).first();
    if (Math.random() < 0.02) {
      await env.DB.prepare('DELETE FROM rate_limits WHERE expires_at < ?').bind(nowSeconds).run();
    }
    const count = Number(row?.count ?? 1);
    return { allowed: count <= limit, count, retryAfterSeconds: windowStart + windowSeconds - nowSeconds };
  } catch (error) {
    console.error(JSON.stringify({ event: 'rate_limit_unavailable', message: String(error?.message ?? error) }));
    return { allowed: true, count: 0, retryAfterSeconds: 0 };
  }
}

// Best-effort audit trail: one line in the Worker log and one row in D1. It never throws.
export async function logSecurityEvent(env, type, { request = null, userId = null, detail = '' } = {}) {
  try {
    const ipTag = request ? await hashTag(env, clientIp(request)) : '';
    const text = String(detail).replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 300);
    console.warn(JSON.stringify({ event: 'security', type, ip: ipTag, user: userId, detail: text }));
    await env.DB.prepare(
      'INSERT INTO security_events (id, type, ip_hash, user_id, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).bind(crypto.randomUUID(), type, ipTag, userId, text, new Date().toISOString()).run();
    if (Math.random() < 0.02) {
      await env.DB.prepare('DELETE FROM security_events WHERE created_at < ?')
        .bind(new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString()).run();
    }
  } catch { /* Logging must never break a request. */ }
}

export function tooManyRequests(helpers, retryAfterSeconds) {
  return helpers.apiError(429, 'TOO_MANY_REQUESTS', 'Too many requests. Please wait a moment and try again.', {}, { 'Retry-After': String(Math.max(1, retryAfterSeconds)) });
}

export function isLocalHost(hostname) {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]' || hostname.endsWith('.localhost');
}
