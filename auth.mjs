// Account sign-up and sign-in for SurveyDraft NG: email one-time code, no passwords.
// Uses only Web Crypto and D1, so it runs in the Worker and under `node --test`.
// Sign-up and sign-in are one flow: a valid code for a new email creates the account.

import { issueRecoveryCodes, consumeRecoveryCode, countRecoveryCodes } from './recovery.mjs';
import { LIMITS, rateLimit, logSecurityEvent, hashTag, clientIp, tooManyRequests } from './security.mjs';

export const CODE_TTL_MS = 10 * 60 * 1000;
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const MAX_CODE_ATTEMPTS = 5;
export const MAX_CODES_PER_EMAIL_HOUR = 5;
export const MAX_CODES_PER_IP_HOUR = 20;
export const SESSION_COOKIE = 'sd_session';

// Over HTTPS the cookie uses the __Host- prefix: browsers then refuse it unless it is Secure,
// has Path=/ and no Domain, so a sibling subdomain or an insecure page cannot plant one.
export function cookieName(url) {
  return url.protocol === 'https:' ? '__Host-' + SESSION_COOKIE : SESSION_COOKIE;
}

const PROFILE_FIELDS = ['surveyorName', 'surveyorRegistration', 'surveyorAddress', 'surveyorPhone', 'surveyorEmail'];
const PROFILE_FIELD_MAX = 200;

export function normalizeEmail(value) {
  const email = String(value ?? '').trim().toLowerCase();
  if (email.length > 254) return null;
  return /^[^\s@]{1,64}@[^\s@.]+(\.[^\s@.]+)+$/.test(email) ? email : null;
}

export function cleanDisplayName(value) {
  return String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
}

export function cleanProfile(input) {
  const source = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const profile = {};
  for (const field of PROFILE_FIELDS) {
    profile[field] = String(source[field] ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, PROFILE_FIELD_MAX);
  }
  return profile;
}

// Six digits, drawn without modulo bias.
export function generateCode() {
  const limit = Math.floor(0x100000000 / 1000000) * 1000000;
  const buffer = new Uint32Array(1);
  do { crypto.getRandomValues(buffer); } while (buffer[0] >= limit);
  return String(buffer[0] % 1000000).padStart(6, '0');
}

function toHex(bytes) {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

function toBase64Url(bytes) {
  let text = '';
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function sha256Hex(value) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return toHex(new Uint8Array(digest));
}

export function generateToken() {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
}

export async function hashCode(salt, email, code) {
  return sha256Hex(salt + ':' + email + ':' + code);
}

export function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let index = 0; index < a.length; index += 1) diff |= a.charCodeAt(index) ^ b.charCodeAt(index);
  return diff === 0;
}

export function readCookie(request, name) {
  const header = request.headers.get('cookie') || '';
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    if (part.slice(0, index).trim() === name) return part.slice(index + 1).trim();
  }
  return '';
}

function sessionCookie(value, url, maxAgeSeconds) {
  return cookieName(url) + '=' + value + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + maxAgeSeconds + (url.protocol === 'https:' ? '; Secure' : '');
}

// Every write must come from this site. Browsers always send Origin on writes; if it is
// missing, Sec-Fetch-Site has to say same-origin (or none). Anything else is refused.
export function crossSiteWrite(request, url) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(request.method)) return false;
  const origin = request.headers.get('origin');
  if (origin) return origin !== url.origin;
  const site = request.headers.get('sec-fetch-site');
  return !(site === 'same-origin' || site === 'none');
}

// Mail providers: Zoho ZeptoMail (ZEPTOMAIL_TOKEN) or Resend (RESEND_API_KEY). MAIL_FROM is
// the sender, either "name@domain" or "Name <name@domain>" on a domain verified with the provider.
export function mailConfigured(env) {
  return Boolean(env.MAIL_FROM && (env.ZEPTOMAIL_TOKEN || env.RESEND_API_KEY));
}

export function parseSender(value) {
  const text = String(value ?? '').trim();
  const match = text.match(/^(.*)<([^<>\s]+)>$/);
  return match ? { name: match[1].trim().replace(/^"|"$/g, ''), address: match[2] } : { name: '', address: text };
}

function codeEmailParts(code) {
  return {
    subject: 'Your SurveyDraft NG sign-in code: ' + code,
    text: 'Your SurveyDraft NG sign-in code is ' + code + '.\n\nIt expires in 10 minutes. If you did not ask for it, you can ignore this email.',
    html: '<p>Your SurveyDraft NG sign-in code is</p><p style="font-size:28px;letter-spacing:6px;font-weight:700">' + code + '</p><p>It expires in 10 minutes. If you did not ask for it, you can ignore this email.</p>'
  };
}

export async function sendMail(env, email, mail) {
  let response;
  if (env.ZEPTOMAIL_TOKEN) {
    const sender = parseSender(env.MAIL_FROM);
    // EU, India and other Zoho data centres use a different host, e.g. https://api.zeptomail.eu
    const host = String(env.ZEPTOMAIL_API_URL || 'https://api.zeptomail.com').replace(/\/+$/, '');
    const token = String(env.ZEPTOMAIL_TOKEN).trim();
    response = await fetch(host + '/v1.1/email', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Authorization: /^zoho-enczapikey\s/i.test(token) ? token : 'Zoho-enczapikey ' + token
      },
      body: JSON.stringify({
        from: sender.name ? { address: sender.address, name: sender.name } : { address: sender.address },
        to: [{ email_address: { address: email } }],
        subject: mail.subject,
        textbody: mail.text,
        htmlbody: mail.html
      })
    });
  } else {
    response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + env.RESEND_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: env.MAIL_FROM, to: [email], subject: mail.subject, text: mail.text, html: mail.html })
    });
  }
  if (!response.ok) throw new Error('Email provider rejected the message (' + response.status + ').');
}

export async function sendCodeEmail(env, email, code) {
  return sendMail(env, email, codeEmailParts(code));
}

// Best-effort heads-up to the account owner; a failure to send never blocks the sign-in.
export async function sendSecurityNotice(env, email, subject, text) {
  try {
    await sendMail(env, email, { subject, text, html: '<p>' + text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\n\n/g, '</p><p>') + '</p>' });
  } catch { /* Not delivered; the event is still logged. */ }
}

export async function userForSession(request, env) {
  const token = readCookie(request, cookieName(new URL(request.url)));
  if (!token || token.length > 128) return null;
  const row = await env.DB.prepare(
    'SELECT users.id AS id, users.email AS email, users.display_name AS display_name, users.profile_json AS profile_json FROM sessions JOIN users ON users.id = sessions.user_id WHERE sessions.token_hash = ? AND sessions.expires_at > ?'
  ).bind(await sha256Hex(token), new Date().toISOString()).first();
  if (!row) return null;
  return publicUser(row);
}

export function publicUser(row) {
  let profile = cleanProfile({});
  try { profile = cleanProfile(JSON.parse(row.profile_json || '{}')); } catch { /* Keep the empty profile. */ }
  return { id: row.id, email: row.email, name: row.display_name || '', profile };
}

async function handleRequestCode(request, env, url, { json, apiError, readJson }) {
  const parsed = await readJson(request);
  if (parsed.error) return apiError(400, 'INVALID_JSON', parsed.error);
  const email = normalizeEmail(parsed.value?.email);
  if (!email) return apiError(400, 'INVALID_EMAIL', 'Enter a valid email address.');
  if (!mailConfigured(env)) {
    return apiError(503, 'EMAIL_NOT_CONFIGURED', 'Sign-in email is not set up yet. The workspace owner must add the email provider settings.');
  }

  const now = Date.now();
  const hourAgo = new Date(now - 60 * 60 * 1000).toISOString();
  const ipHash = await sha256Hex(clientIp(request));
  const byEmail = await env.DB.prepare('SELECT COUNT(*) AS n FROM login_codes WHERE email = ? AND created_at > ?').bind(email, hourAgo).first();
  const byIp = await env.DB.prepare('SELECT COUNT(*) AS n FROM login_codes WHERE ip_hash = ? AND created_at > ?').bind(ipHash, hourAgo).first();
  if ((byEmail?.n ?? 0) >= MAX_CODES_PER_EMAIL_HOUR || (byIp?.n ?? 0) >= MAX_CODES_PER_IP_HOUR) {
    await logSecurityEvent(env, 'auth.code_request_limited', { request, detail: 'email:' + await hashTag(env, email) });
    return apiError(429, 'TOO_MANY_REQUESTS', 'Too many code requests. Wait a while before trying again.');
  }

  const code = generateCode();
  const salt = generateToken();
  const id = crypto.randomUUID();
  await env.DB.prepare('DELETE FROM login_codes WHERE email = ? AND expires_at < ?').bind(email, new Date(now).toISOString()).run();
  await env.DB.prepare(
    'INSERT INTO login_codes (id, email, salt, code_hash, attempts, ip_hash, created_at, expires_at) VALUES (?, ?, ?, ?, 0, ?, ?, ?)'
  ).bind(id, email, salt, await hashCode(salt, email, code), ipHash, new Date(now).toISOString(), new Date(now + CODE_TTL_MS).toISOString()).run();

  try {
    await sendCodeEmail(env, email, code);
  } catch {
    await env.DB.prepare('DELETE FROM login_codes WHERE id = ?').bind(id).run();
    return apiError(502, 'EMAIL_SEND_FAILED', 'The sign-in email could not be sent. Try again shortly.');
  }
  // Same reply whether or not the email already has an account.
  return json({ sent: true, expiresInMinutes: CODE_TTL_MS / 60000 });
}

async function handleVerifyCode(request, env, url, { json, apiError, readJson }) {
  const parsed = await readJson(request);
  if (parsed.error) return apiError(400, 'INVALID_JSON', parsed.error);
  const email = normalizeEmail(parsed.value?.email);
  const code = String(parsed.value?.code ?? '').trim();
  if (!email || !/^\d{6}$/.test(code)) return apiError(400, 'INVALID_CODE', 'Enter the 6-digit code from your email.');

  const now = new Date().toISOString();
  const row = await env.DB.prepare(
    'SELECT id, salt, code_hash, attempts, expires_at FROM login_codes WHERE email = ? ORDER BY created_at DESC LIMIT 1'
  ).bind(email).first();
  if (!row || row.expires_at <= now) return apiError(400, 'INVALID_CODE', 'That code is wrong or has expired. Request a new one.');
  if (row.attempts >= MAX_CODE_ATTEMPTS) {
    await env.DB.prepare('DELETE FROM login_codes WHERE id = ?').bind(row.id).run();
    await logSecurityEvent(env, 'auth.code_lockout', { request, detail: 'email:' + await hashTag(env, email) });
    return apiError(400, 'INVALID_CODE', 'Too many wrong attempts. Request a new code.');
  }
  // Count the attempt before comparing so parallel guesses cannot exceed the limit.
  const bumped = await env.DB.prepare('UPDATE login_codes SET attempts = attempts + 1 WHERE id = ? AND attempts = ?').bind(row.id, row.attempts).run();
  if (!bumped.meta?.changes) return apiError(429, 'TOO_MANY_REQUESTS', 'Please try again.');
  if (!safeEqual(await hashCode(row.salt, email, code), row.code_hash)) {
    await logSecurityEvent(env, 'auth.code_invalid', { request, detail: 'email:' + await hashTag(env, email) + ' attempt:' + (row.attempts + 1) });
    return apiError(400, 'INVALID_CODE', 'That code is wrong or has expired. Request a new one.');
  }
  await env.DB.prepare('DELETE FROM login_codes WHERE email = ?').bind(email).run();

  let user = await env.DB.prepare('SELECT id, email, display_name, profile_json FROM users WHERE email = ?').bind(email).first();
  let created = false;
  if (!user) {
    // The workspace owner's earlier projects are keyed by their Cloudflare Access identity.
    // When they sign up with the configured owner email they keep that ID and their data.
    const legacyOwner = env.LEGACY_OWNER_EMAIL && env.LEGACY_OWNER_ID && normalizeEmail(env.LEGACY_OWNER_EMAIL) === email;
    const id = legacyOwner ? String(env.LEGACY_OWNER_ID) : crypto.randomUUID();
    const name = cleanDisplayName(parsed.value?.name);
    try {
      await env.DB.prepare('INSERT INTO users (id, email, display_name, profile_json, created_at, last_login_at) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(id, email, name, JSON.stringify(cleanProfile({ surveyorName: name, surveyorEmail: email })), now, now).run();
    } catch { /* A parallel request created the account first; read it below. */ }
    user = await env.DB.prepare('SELECT id, email, display_name, profile_json FROM users WHERE email = ?').bind(email).first();
    created = true;
  } else {
    await env.DB.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').bind(now, user.id).run();
  }
  if (!user) return apiError(500, 'ACCOUNT_FAILED', 'The account could not be created. Try again.');

  const cookie = await startSession(env, user.id, url, now);
  const recoveryCodes = created ? await issueRecoveryCodes(env, user.id) : undefined;
  return json({ user: publicUser(user), created, ...(recoveryCodes ? { recoveryCodes } : {}) }, created ? 201 : 200, { 'Set-Cookie': cookie });
}

async function startSession(env, userId, url, now) {
  const token = generateToken();
  await env.DB.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .bind(await sha256Hex(token), userId, now, new Date(Date.now() + SESSION_TTL_MS).toISOString()).run();
  await env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now).run();
  return sessionCookie(token, url, SESSION_TTL_MS / 1000);
}

// Lost access to the email address: a saved recovery code signs the person in instead.
async function handleRecover(request, env, url, { json, apiError, readJson }) {
  const parsed = await readJson(request);
  if (parsed.error) return apiError(400, 'INVALID_JSON', parsed.error);
  const email = normalizeEmail(parsed.value?.email);
  const code = String(parsed.value?.recoveryCode ?? '');
  if (!email || !code.trim()) return apiError(400, 'INVALID_RECOVERY_CODE', 'Enter your email and one of your recovery codes.');
  const emailTag = await hashTag(env, email);
  const limited = await rateLimit(env, 'recover:' + emailTag, { limit: 10, windowSeconds: 3600 });
  if (!limited.allowed) {
    await logSecurityEvent(env, 'auth.recovery_limited', { request, detail: 'email:' + emailTag });
    return tooManyRequests({ apiError }, limited.retryAfterSeconds);
  }
  const user = await env.DB.prepare('SELECT id, email, display_name, profile_json FROM users WHERE email = ?').bind(email).first();
  // The same error for an unknown email and a wrong code, so accounts cannot be probed.
  const ok = user ? await consumeRecoveryCode(env, user.id, code) : false;
  if (!ok) {
    await logSecurityEvent(env, 'auth.recovery_failed', { request, detail: 'email:' + emailTag });
    return apiError(400, 'INVALID_RECOVERY_CODE', 'That recovery code is not valid or was already used.');
  }
  const now = new Date().toISOString();
  await env.DB.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').bind(now, user.id).run();
  const cookie = await startSession(env, user.id, url, now);
  const remaining = await countRecoveryCodes(env, user.id);
  await logSecurityEvent(env, 'auth.recovery_used', { request, userId: user.id, detail: 'remaining:' + remaining });
  await sendSecurityNotice(env, user.email, 'A recovery code was used on your SurveyDraft NG account',
    'A recovery code was just used to sign in to your SurveyDraft NG account. If this was you, no action is needed. You have ' + remaining + ' recovery code(s) left.\n\nIf it was not you, sign in, generate new recovery codes from the Cloud Sync tab so the old ones stop working, and sign out of other devices.');
  return json({ user: publicUser(user), recoveryCodesRemaining: remaining }, 200, { 'Set-Cookie': cookie });
}

async function handleLogout(request, env, url, { json }) {
  const token = readCookie(request, cookieName(url));
  if (token) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256Hex(token)).run();
  return json({ signedOut: true }, 200, { 'Set-Cookie': sessionCookie('', url, 0) });
}

// Routes that must work without a session.
export async function handleAuthRoutes(request, env, url, helpers) {
  if (!url.pathname.startsWith('/api/auth/')) return null;
  if (request.method !== 'POST') return helpers.apiError(405, 'METHOD_NOT_ALLOWED', 'Method not allowed.');
  if (crossSiteWrite(request, url)) {
    await logSecurityEvent(env, 'csrf.blocked', { request, detail: url.pathname });
    return helpers.apiError(403, 'CROSS_SITE_REQUEST', 'Cross-site requests are not allowed.');
  }
  const limited = await rateLimit(env, 'auth:' + await hashTag(env, clientIp(request)), LIMITS.authPerIp);
  if (!limited.allowed) {
    if (limited.count === LIMITS.authPerIp.limit + 1) await logSecurityEvent(env, 'auth.ip_rate_limited', { request, detail: url.pathname });
    return tooManyRequests(helpers, limited.retryAfterSeconds);
  }
  if (url.pathname === '/api/auth/request') return handleRequestCode(request, env, url, helpers);
  if (url.pathname === '/api/auth/verify') return handleVerifyCode(request, env, url, helpers);
  if (url.pathname === '/api/auth/recover') return handleRecover(request, env, url, helpers);
  if (url.pathname === '/api/auth/logout') return handleLogout(request, env, url, helpers);
  return helpers.apiError(404, 'API_ROUTE_NOT_FOUND', 'API route was not found.');
}

// Signed-in profile read/update.
export async function handleProfile(request, env, user, helpers) {
  const parsed = await helpers.readJson(request);
  if (parsed.error) return helpers.apiError(400, 'INVALID_JSON', parsed.error);
  const profile = cleanProfile(parsed.value?.profile);
  const name = parsed.value?.name === undefined ? undefined : cleanDisplayName(parsed.value.name);
  if (name === undefined) {
    await env.DB.prepare('UPDATE users SET profile_json = ? WHERE id = ?').bind(JSON.stringify(profile), user.id).run();
  } else {
    await env.DB.prepare('UPDATE users SET profile_json = ?, display_name = ? WHERE id = ?').bind(JSON.stringify(profile), name, user.id).run();
  }
  return helpers.json({ user: { ...user, name: name ?? user.name, profile } });
}
