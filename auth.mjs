// Accounts for SurveyDraft NG: username/email + password, with email confirmation at sign-up
// and email-code recovery for a forgotten password or username.
// Web Crypto and D1 only, so it runs in the Worker and under `node --test`.

import { LIMITS, rateLimit, logSecurityEvent, hashTag, clientIp, tooManyRequests } from './security.mjs';

export const CODE_TTL_MS = 10 * 60 * 1000;
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const MAX_CODE_ATTEMPTS = 5;
export const MAX_CODES_PER_EMAIL_HOUR = 5;
export const MAX_CODES_PER_IP_HOUR = 20;
export const MAX_FAILED_LOGINS = 5;
export const LOCKOUT_MS = 15 * 60 * 1000;
export const SESSION_COOKIE = 'sd_session';
export const PASSWORD_MIN = 10;
export const PASSWORD_MAX = 128;
// Workers cap PBKDF2 at 100,000 iterations. The count is stored inside every hash, so it can
// be lowered with PASSWORD_ITERATIONS (e.g. on a plan with a tight CPU limit) without locking anyone out.
export const DEFAULT_PASSWORD_ITERATIONS = 100000;

const PROFILE_FIELDS = ['surveyorName', 'surveyorRegistration', 'surveyorAddress', 'surveyorPhone', 'surveyorEmail'];
const PROFILE_FIELD_MAX = 200;
const RESERVED_USERNAMES = new Set(['admin', 'administrator', 'root', 'support', 'help', 'security', 'system', 'staff', 'surveydraft', 'surveydraftng', 'moderator', 'postmaster', 'webmaster', 'noreply', 'null', 'undefined', 'api', 'login', 'signup', 'signin', 'logout']);
const COMMON_PASSWORDS = new Set(['password', 'password1', 'password12', 'password123', 'password1234', '1234567890', '12345678910', '0123456789', 'qwertyuiop', 'qwerty12345', 'qwerty123456', 'iloveyou123', 'welcome123', 'welcome1234', 'admin12345', 'letmein1234', 'abc1234567', 'abcdefghij', 'passw0rd123', 'changeme123', 'surveydraft', 'surveydraft1', 'surveyor123', '1q2w3e4r5t', 'monkey12345', 'football123', 'dragon12345']);

// Over HTTPS the cookie uses the __Host- prefix: browsers then refuse it unless it is Secure,
// has Path=/ and no Domain, so a sibling subdomain or an insecure page cannot plant one.
export function cookieName(url) {
  return url.protocol === 'https:' ? '__Host-' + SESSION_COOKIE : SESSION_COOKIE;
}

export function normalizeEmail(value) {
  const email = String(value ?? '').trim().toLowerCase();
  if (email.length > 254) return null;
  return /^[^\s@]{1,64}@[^\s@.]+(\.[^\s@.]+)+$/.test(email) ? email : null;
}

export function cleanDisplayName(value) {
  return String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
}

export function normalizeFullName(value) {
  const name = cleanDisplayName(value);
  return name.length >= 2 && /\p{L}/u.test(name) ? name : null;
}

// 3-30 characters: letters, digits, dot, underscore or hyphen; starts with a letter or digit.
export function normalizeUsername(value) {
  const username = String(value ?? '').trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9._-]{2,29}$/.test(username)) return null;
  return RESERVED_USERNAMES.has(username.replace(/[._-]/g, '')) ? null : username;
}

// Digits with an optional leading +, 7 to 15 digits. Spaces, dashes, dots and brackets are dropped.
export function normalizePhone(value) {
  const phone = String(value ?? '').replace(/[\s().-]/g, '');
  return /^\+?\d{7,15}$/.test(phone) ? phone : null;
}

export function validatePassword(password, { username = '', email = '', name = '' } = {}) {
  const text = String(password ?? '');
  if (text.length < PASSWORD_MIN) return 'Use at least ' + PASSWORD_MIN + ' characters for your password.';
  if (text.length > PASSWORD_MAX) return 'Use at most ' + PASSWORD_MAX + ' characters for your password.';
  const lower = text.toLowerCase();
  if (COMMON_PASSWORDS.has(lower) || /^(.)\1+$/.test(text)) return 'That password is too common. Choose something harder to guess.';
  const parts = [username, String(email).split('@')[0], ...String(name).toLowerCase().split(/\s+/)].map(part => String(part).toLowerCase()).filter(part => part.length >= 4);
  if (parts.some(part => lower.includes(part))) return 'Your password should not contain your name, username or email.';
  return null;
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

function fromBase64Url(text) {
  const padded = text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4);
  return Uint8Array.from(atob(padded), char => char.charCodeAt(0));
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

// --- passwords: PBKDF2-SHA-256 with a random 16-byte salt per password -----------------------------

export function passwordIterations(env) {
  const configured = Number(env?.PASSWORD_ITERATIONS);
  if (!Number.isFinite(configured) || configured <= 0) return DEFAULT_PASSWORD_ITERATIONS;
  return Math.min(DEFAULT_PASSWORD_ITERATIONS, Math.max(1000, Math.floor(configured)));
}

async function derive(password, salt, iterations) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256));
}

export async function hashPassword(password, iterations = DEFAULT_PASSWORD_ITERATIONS) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return 'pbkdf2-sha256$' + iterations + '$' + toBase64Url(salt) + '$' + toBase64Url(await derive(String(password), salt, iterations));
}

export async function verifyPassword(password, stored) {
  const parts = String(stored ?? '').split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2-sha256') return false;
  const iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations < 1000 || iterations > DEFAULT_PASSWORD_ITERATIONS) return false;
  try {
    const actual = toBase64Url(await derive(String(password), fromBase64Url(parts[2]), iterations));
    return safeEqual(actual, parts[3]);
  } catch { return false; }
}

// Same cost as a real check, for logins that match no usable account, so timing does not reveal which exist.
async function dummyPasswordCheck(password, env) {
  await derive(String(password), new Uint8Array(16), passwordIterations(env));
  return false;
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

// --- email -----------------------------------------------------------------------------------------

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

const escapeHtml = text => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function codeEmailParts(purpose, code) {
  const signup = purpose === 'signup';
  const lead = signup ? 'Use this code to confirm your email and finish creating your SurveyDraft NG account.' : 'Use this code to reset your SurveyDraft NG password.';
  return {
    subject: (signup ? 'Confirm your SurveyDraft NG account: ' : 'Your SurveyDraft NG password reset code: ') + code,
    text: lead + '\n\nYour code is ' + code + '. It expires in 10 minutes. If you did not ask for it, you can ignore this email.',
    html: '<p>' + lead + '</p><p style="font-size:28px;letter-spacing:6px;font-weight:700">' + code + '</p><p>It expires in 10 minutes. If you did not ask for it, you can ignore this email.</p>'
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

export async function sendCodeEmail(env, email, code, purpose = 'signup') {
  return sendMail(env, email, codeEmailParts(purpose, code));
}

// Best-effort message to the account owner; a failure to send never blocks the request.
export async function sendSecurityNotice(env, email, subject, text) {
  try {
    await sendMail(env, email, { subject, text, html: '<p>' + escapeHtml(text).replace(/\n\n/g, '</p><p>') + '</p>' });
  } catch { /* Not delivered; the event is still logged. */ }
}

// --- sessions and users ----------------------------------------------------------------------------

export function publicUser(row) {
  let profile = cleanProfile({});
  try { profile = cleanProfile(JSON.parse(row.profile_json || '{}')); } catch { /* Keep the empty profile. */ }
  return { id: row.id, email: row.email, username: row.username || '', phone: row.phone || '', name: row.display_name || '', profile };
}

export async function userForSession(request, env) {
  const token = readCookie(request, cookieName(new URL(request.url)));
  if (!token || token.length > 128) return null;
  const row = await env.DB.prepare(
    'SELECT users.id AS id, users.email AS email, users.username AS username, users.phone AS phone, users.display_name AS display_name, users.profile_json AS profile_json FROM sessions JOIN users ON users.id = sessions.user_id WHERE sessions.token_hash = ? AND sessions.expires_at > ?'
  ).bind(await sha256Hex(token), new Date().toISOString()).first();
  return row ? publicUser(row) : null;
}

async function startSession(env, userId, url, now) {
  const token = generateToken();
  await env.DB.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .bind(await sha256Hex(token), userId, now, new Date(Date.now() + SESSION_TTL_MS).toISOString()).run();
  await env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now).run();
  return sessionCookie(token, url, SESSION_TTL_MS / 1000);
}

async function findUser(env, identifier) {
  const text = String(identifier ?? '').trim();
  if (!text || text.length > 254) return null;
  if (text.includes('@')) {
    const email = normalizeEmail(text);
    return email ? env.DB.prepare('SELECT id, email, username, phone, display_name, profile_json, password_hash, failed_logins, locked_until FROM users WHERE email = ?').bind(email).first() : null;
  }
  const username = normalizeUsername(text);
  return username ? env.DB.prepare('SELECT id, email, username, phone, display_name, profile_json, password_hash, failed_logins, locked_until FROM users WHERE username = ?').bind(username).first() : null;
}

// --- one-time email codes (sign-up confirmation and password reset) --------------------------------

async function issueCode(env, request, { email, purpose, payload = null }) {
  const now = Date.now();
  const ipHash = await sha256Hex(clientIp(request));
  // Counted in rate_limits rather than by counting rows, because an earlier code is replaced
  // when a new one is issued.
  const emailTag = await hashTag(env, email);
  const byEmail = await rateLimit(env, 'codes-email:' + emailTag, { limit: MAX_CODES_PER_EMAIL_HOUR, windowSeconds: 3600 });
  const byIp = await rateLimit(env, 'codes-ip:' + await hashTag(env, clientIp(request)), { limit: MAX_CODES_PER_IP_HOUR, windowSeconds: 3600 });
  if (!byEmail.allowed || !byIp.allowed) {
    await logSecurityEvent(env, 'auth.code_request_limited', { request, detail: purpose + ' email:' + emailTag });
    return { limited: true };
  }
  const code = generateCode();
  const salt = generateToken();
  const id = crypto.randomUUID();
  await env.DB.prepare('DELETE FROM login_codes WHERE email = ? AND purpose = ?').bind(email, purpose).run();
  await env.DB.prepare(
    'INSERT INTO login_codes (id, email, salt, code_hash, attempts, ip_hash, created_at, expires_at, purpose, payload) VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, ?)'
  ).bind(id, email, salt, await hashCode(salt, email, code), ipHash, new Date(now).toISOString(), new Date(now + CODE_TTL_MS).toISOString(), purpose, payload ? JSON.stringify(payload) : null).run();
  try {
    await sendCodeEmail(env, email, code, purpose);
  } catch {
    await env.DB.prepare('DELETE FROM login_codes WHERE id = ?').bind(id).run();
    return { failed: true };
  }
  return { sent: true };
}

// Returns { row } when the code is right (the row stays for the caller to delete),
// or { response } with the error to send back.
async function checkCode(env, request, { email, purpose, code }, { apiError }) {
  const bad = message => ({ response: apiError(400, 'INVALID_CODE', message || 'That code is wrong or has expired. Request a new one.') });
  if (!/^\d{6}$/.test(code)) return bad('Enter the 6-digit code from your email.');
  const now = new Date().toISOString();
  const row = await env.DB.prepare(
    'SELECT id, salt, code_hash, attempts, expires_at, payload FROM login_codes WHERE email = ? AND purpose = ? ORDER BY created_at DESC LIMIT 1'
  ).bind(email, purpose).first();
  if (!row || row.expires_at <= now) return bad();
  if (row.attempts >= MAX_CODE_ATTEMPTS) {
    await env.DB.prepare('DELETE FROM login_codes WHERE id = ?').bind(row.id).run();
    await logSecurityEvent(env, 'auth.code_lockout', { request, detail: purpose + ' email:' + await hashTag(env, email) });
    return bad('Too many wrong attempts. Request a new code.');
  }
  // Count the attempt before comparing so parallel guesses cannot exceed the limit.
  const bumped = await env.DB.prepare('UPDATE login_codes SET attempts = attempts + 1 WHERE id = ? AND attempts = ?').bind(row.id, row.attempts).run();
  if (!bumped.meta?.changes) return { response: apiError(429, 'TOO_MANY_REQUESTS', 'Please try again.') };
  if (!safeEqual(await hashCode(row.salt, email, code), row.code_hash)) {
    await logSecurityEvent(env, 'auth.code_invalid', { request, detail: purpose + ' email:' + await hashTag(env, email) + ' attempt:' + (row.attempts + 1) });
    return bad();
  }
  return { row };
}

// --- handlers --------------------------------------------------------------------------------------

const fieldError = (apiError, field, code, message) => apiError(400, code, message, { field });
const EMAIL_NOT_READY = 'Account email is not set up yet. The workspace owner must add the email provider settings.';

async function handleSignupStart(request, env, url, { json, apiError, readJson }) {
  const parsed = await readJson(request);
  if (parsed.error) return apiError(400, 'INVALID_JSON', parsed.error);
  const input = parsed.value ?? {};
  const fullName = normalizeFullName(input.fullName);
  const email = normalizeEmail(input.email);
  const phone = normalizePhone(input.phone);
  const username = normalizeUsername(input.username);
  const password = String(input.password ?? '');
  if (!fullName) return fieldError(apiError, 'fullName', 'INVALID_NAME', 'Enter your full name.');
  if (!email) return fieldError(apiError, 'email', 'INVALID_EMAIL', 'Enter a valid email address.');
  if (!phone) return fieldError(apiError, 'phone', 'INVALID_PHONE', 'Enter a valid phone number, for example +2348012345678.');
  if (!username) return fieldError(apiError, 'username', 'INVALID_USERNAME', 'Choose a username of 3 to 30 letters, numbers, dots, dashes or underscores, starting with a letter or number.');
  const passwordProblem = validatePassword(password, { username, email, name: fullName });
  if (passwordProblem) return fieldError(apiError, 'password', 'WEAK_PASSWORD', passwordProblem);
  if (password !== String(input.confirmPassword ?? '')) return fieldError(apiError, 'confirmPassword', 'PASSWORD_MISMATCH', 'The two passwords do not match.');
  if (!mailConfigured(env)) return apiError(503, 'EMAIL_NOT_CONFIGURED', EMAIL_NOT_READY);

  if (await env.DB.prepare('SELECT 1 AS taken FROM users WHERE username = ?').bind(username).first()) {
    return fieldError(apiError, 'username', 'USERNAME_TAKEN', 'That username is already taken. Try another.');
  }
  // The same reply whether or not the email already has an account, so addresses cannot be probed.
  if (await env.DB.prepare('SELECT 1 AS taken FROM users WHERE email = ?').bind(email).first()) {
    await sendSecurityNotice(env, email, 'Someone tried to create a SurveyDraft NG account with your email',
      'Someone just tried to sign up with this email address, but it already has an account.\n\nIf it was you, sign in, or use "Forgot password" or "Forgot username" on the login page. If it was not you, you can ignore this email.');
    return json({ sent: true, expiresInMinutes: CODE_TTL_MS / 60000 });
  }
  // The password itself is not kept: the browser sends it again with the code, and it is hashed then.
  // That keeps the slow hashing out of this step, so the code email goes out quickly.
  const issued = await issueCode(env, request, { email, purpose: 'signup', payload: { fullName, phone, username } });
  if (issued.limited) return tooManyRequests({ apiError }, 3600);
  if (issued.failed) return apiError(502, 'EMAIL_SEND_FAILED', 'The confirmation email could not be sent. Check the address and try again shortly.');
  return json({ sent: true, expiresInMinutes: CODE_TTL_MS / 60000 });
}

async function handleSignupVerify(request, env, url, helpers) {
  const { json, apiError, readJson } = helpers;
  const parsed = await readJson(request);
  if (parsed.error) return apiError(400, 'INVALID_JSON', parsed.error);
  const email = normalizeEmail(parsed.value?.email);
  if (!email) return apiError(400, 'INVALID_EMAIL', 'Enter a valid email address.');
  const checked = await checkCode(env, request, { email, purpose: 'signup', code: String(parsed.value?.code ?? '').trim() }, helpers);
  if (checked.response) return checked.response;
  let payload;
  try { payload = JSON.parse(checked.row.payload || ''); } catch { payload = null; }
  if (!payload?.username) return apiError(400, 'INVALID_CODE', 'That code is wrong or has expired. Request a new one.');
  const password = String(parsed.value?.password ?? '');
  const problem = validatePassword(password, { username: payload.username, email, name: payload.fullName });
  if (problem) return fieldError(apiError, 'password', 'WEAK_PASSWORD', problem);
  const passwordHash = await hashPassword(password, passwordIterations(env));

  const now = new Date().toISOString();
  // The workspace owner's earlier projects are keyed by their Cloudflare Access identity.
  // When they sign up with the configured owner email they keep that ID and their data.
  const legacyOwner = env.LEGACY_OWNER_EMAIL && env.LEGACY_OWNER_ID && normalizeEmail(env.LEGACY_OWNER_EMAIL) === email;
  const id = legacyOwner ? String(env.LEGACY_OWNER_ID) : crypto.randomUUID();
  const profile = cleanProfile({ surveyorName: payload.fullName, surveyorEmail: email, surveyorPhone: payload.phone });
  try {
    await env.DB.prepare(
      'INSERT INTO users (id, email, username, phone, display_name, profile_json, password_hash, password_changed_at, failed_logins, locked_until, created_at, last_login_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, ?, ?)'
    ).bind(id, email, payload.username, payload.phone, payload.fullName, JSON.stringify(profile), passwordHash, now, now, now).run();
  } catch {
    return apiError(409, 'ACCOUNT_EXISTS', 'That email or username is already registered. Try signing in.');
  }
  await env.DB.prepare('DELETE FROM login_codes WHERE email = ? AND purpose = ?').bind(email, 'signup').run();
  const cookie = await startSession(env, id, url, now);
  const user = await env.DB.prepare('SELECT id, email, username, phone, display_name, profile_json, password_hash, failed_logins, locked_until FROM users WHERE id = ?').bind(id).first();
  return json({ user: publicUser(user), created: true }, 201, { 'Set-Cookie': cookie });
}

async function handleLogin(request, env, url, { json, apiError, readJson }) {
  const parsed = await readJson(request);
  if (parsed.error) return apiError(400, 'INVALID_JSON', parsed.error);
  const identifier = String(parsed.value?.identifier ?? '').trim();
  const password = String(parsed.value?.password ?? '');
  if (!identifier || !password || identifier.length > 254 || password.length > PASSWORD_MAX) {
    return apiError(400, 'INVALID_CREDENTIALS', 'Enter your username or email and your password.');
  }
  const tag = await hashTag(env, identifier.toLowerCase());
  const limited = await rateLimit(env, 'login:' + tag, { limit: 10, windowSeconds: 600 });
  if (!limited.allowed) {
    if (limited.count === 11) await logSecurityEvent(env, 'auth.login_rate_limited', { request, detail: 'id:' + tag });
    return tooManyRequests({ apiError }, limited.retryAfterSeconds);
  }

  const user = await findUser(env, identifier);
  const now = new Date();
  const locked = Boolean(user?.locked_until && user.locked_until > now.toISOString());
  // Spend the same work whether the account exists, is locked or has no password yet.
  const passwordOk = user && user.password_hash && !locked ? await verifyPassword(password, user.password_hash) : await dummyPasswordCheck(password, env);
  if (!user || !passwordOk) {
    if (user && !locked) {
      const failed = Number(user.failed_logins ?? 0) + 1;
      if (failed >= MAX_FAILED_LOGINS) {
        await env.DB.prepare('UPDATE users SET failed_logins = 0, locked_until = ? WHERE id = ?').bind(new Date(now.getTime() + LOCKOUT_MS).toISOString(), user.id).run();
        await logSecurityEvent(env, 'auth.account_locked', { request, userId: user.id, detail: 'id:' + tag });
      } else {
        await env.DB.prepare('UPDATE users SET failed_logins = ? WHERE id = ?').bind(failed, user.id).run();
      }
    }
    await logSecurityEvent(env, 'auth.login_failed', { request, userId: user?.id ?? null, detail: 'id:' + tag + (locked ? ' locked' : '') });
    return apiError(401, 'INVALID_CREDENTIALS', 'Incorrect username, email or password. After several wrong attempts the account is paused for 15 minutes.');
  }
  await env.DB.prepare('UPDATE users SET failed_logins = 0, locked_until = NULL, last_login_at = ? WHERE id = ?').bind(now.toISOString(), user.id).run();
  const cookie = await startSession(env, user.id, url, now.toISOString());
  return json({ user: publicUser(user) }, 200, { 'Set-Cookie': cookie });
}

async function handleForgotPassword(request, env, url, { json, apiError, readJson }) {
  const parsed = await readJson(request);
  if (parsed.error) return apiError(400, 'INVALID_JSON', parsed.error);
  const identifier = String(parsed.value?.identifier ?? '').trim();
  if (!identifier || identifier.length > 254) return apiError(400, 'INVALID_IDENTIFIER', 'Enter your username or email.');
  if (!mailConfigured(env)) return apiError(503, 'EMAIL_NOT_CONFIGURED', EMAIL_NOT_READY);
  const limited = await rateLimit(env, 'forgot:' + await hashTag(env, identifier.toLowerCase()), { limit: 5, windowSeconds: 3600 });
  if (!limited.allowed) return tooManyRequests({ apiError }, limited.retryAfterSeconds);
  const user = await findUser(env, identifier);
  // The same reply whether or not an account matches.
  if (user?.email) await issueCode(env, request, { email: user.email, purpose: 'reset' });
  return json({ sent: true, expiresInMinutes: CODE_TTL_MS / 60000 });
}

async function handleResetPassword(request, env, url, helpers) {
  const { json, apiError, readJson } = helpers;
  const parsed = await readJson(request);
  if (parsed.error) return apiError(400, 'INVALID_JSON', parsed.error);
  const input = parsed.value ?? {};
  const user = await findUser(env, String(input.identifier ?? ''));
  const newPassword = String(input.newPassword ?? '');
  // Accounts created before passwords existed have no username; they pick one while resetting.
  const newUsername = input.username === undefined || input.username === '' ? null : normalizeUsername(input.username);
  if (user && !user.username && !newUsername) {
    return fieldError(apiError, 'username', 'INVALID_USERNAME', 'Choose a username of 3 to 30 letters, numbers, dots, dashes or underscores. Your account does not have one yet.');
  }
  // Check the new password before the code so a typo does not use up a code attempt.
  const problem = validatePassword(newPassword, { username: user?.username || newUsername || '', email: user?.email || '', name: user?.display_name || '' });
  if (problem) return fieldError(apiError, 'newPassword', 'WEAK_PASSWORD', problem);
  if (newPassword !== String(input.confirmPassword ?? '')) return fieldError(apiError, 'confirmPassword', 'PASSWORD_MISMATCH', 'The two passwords do not match.');
  if (!user?.email) return apiError(400, 'INVALID_CODE', 'That code is wrong or has expired. Request a new one.');

  const checked = await checkCode(env, request, { email: user.email, purpose: 'reset', code: String(input.code ?? '').trim() }, helpers);
  if (checked.response) return checked.response;

  const now = new Date().toISOString();
  const passwordHash = await hashPassword(newPassword, passwordIterations(env));
  try {
    if (!user.username) {
      await env.DB.prepare('UPDATE users SET username = ?, password_hash = ?, password_changed_at = ?, failed_logins = 0, locked_until = NULL WHERE id = ?').bind(newUsername, passwordHash, now, user.id).run();
    } else {
      await env.DB.prepare('UPDATE users SET password_hash = ?, password_changed_at = ?, failed_logins = 0, locked_until = NULL WHERE id = ?').bind(passwordHash, now, user.id).run();
    }
  } catch {
    return fieldError(apiError, 'username', 'USERNAME_TAKEN', 'That username is already taken. Try another.');
  }
  // A reset signs the account out everywhere, and the code is spent.
  await env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(user.id).run();
  await env.DB.prepare('DELETE FROM login_codes WHERE email = ? AND purpose = ?').bind(user.email, 'reset').run();
  await logSecurityEvent(env, 'auth.password_reset', { request, userId: user.id });
  await sendSecurityNotice(env, user.email, 'Your SurveyDraft NG password was changed',
    'The password for your SurveyDraft NG account was just changed, and you were signed out everywhere.\n\nIf this was you, no action is needed. If it was not, reset your password again right away.');
  return json({ reset: true, usernameSet: !user.username });
}

async function handleForgotUsername(request, env, url, { json, apiError, readJson }) {
  const parsed = await readJson(request);
  if (parsed.error) return apiError(400, 'INVALID_JSON', parsed.error);
  const email = normalizeEmail(parsed.value?.email);
  if (!email) return apiError(400, 'INVALID_EMAIL', 'Enter the email address on your account.');
  if (!mailConfigured(env)) return apiError(503, 'EMAIL_NOT_CONFIGURED', EMAIL_NOT_READY);
  const limited = await rateLimit(env, 'forgotuser:' + await hashTag(env, email), { limit: 5, windowSeconds: 3600 });
  if (!limited.allowed) return tooManyRequests({ apiError }, limited.retryAfterSeconds);
  const user = await env.DB.prepare('SELECT username FROM users WHERE email = ?').bind(email).first();
  // The username goes only to the address on the account. The reply is the same either way.
  if (user) {
    await sendSecurityNotice(env, email, 'Your SurveyDraft NG username',
      user.username
        ? 'Your SurveyDraft NG username is ' + user.username + '.\n\nYou can sign in with it or with this email address. If you did not ask for this, you can ignore this email.'
        : 'Your SurveyDraft NG account does not have a username yet. Choose "Forgot password" on the login page to set a password and pick a username.');
  }
  return json({ sent: true });
}

async function handleLogout(request, env, url, { json }) {
  const token = readCookie(request, cookieName(url));
  if (token) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256Hex(token)).run();
  return json({ signedOut: true }, 200, { 'Set-Cookie': sessionCookie('', url, 0) });
}

const ROUTES = {
  '/api/auth/signup/start': handleSignupStart,
  '/api/auth/signup/verify': handleSignupVerify,
  '/api/auth/login': handleLogin,
  '/api/auth/password/forgot': handleForgotPassword,
  '/api/auth/password/reset': handleResetPassword,
  '/api/auth/username/forgot': handleForgotUsername,
  '/api/auth/logout': handleLogout
};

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
  const handler = ROUTES[url.pathname];
  return handler ? handler(request, env, url, helpers) : helpers.apiError(404, 'API_ROUTE_NOT_FOUND', 'API route was not found.');
}

// Signed-in profile update.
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
