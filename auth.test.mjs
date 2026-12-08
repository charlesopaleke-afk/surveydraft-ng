import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  normalizeEmail, generateCode, cleanProfile, safeEqual, readCookie, crossSiteWrite,
  handleAuthRoutes, handleProfile, userForSession, MAX_CODE_ATTEMPTS, parseSender, sendCodeEmail, mailConfigured
} from './auth.mjs';

let sqlite = null;
try { sqlite = await import('node:sqlite'); } catch { /* Older Node: database flow tests are skipped. */ }
const needsSqlite = { skip: sqlite ? false : 'node:sqlite is not available on this Node version' };

test('email addresses are normalised and bad ones rejected', () => {
  assert.equal(normalizeEmail('  Ada@Example.COM '), 'ada@example.com');
  for (const bad of ['', 'no-at', 'a@b', 'a b@c.com', 'a@@c.com', 'x@y.', null, 'a'.repeat(300) + '@x.com']) assert.equal(normalizeEmail(bad), null, String(bad));
});

test('codes are six digits and vary', () => {
  const seen = new Set();
  for (let i = 0; i < 200; i += 1) { const c = generateCode(); assert.match(c, /^\d{6}$/); seen.add(c); }
  assert.ok(seen.size > 150);
});

test('profile cleaning keeps only known short fields', () => {
  const p = cleanProfile({ surveyorName: ' A\u0000B ', surveyorPhone: 'x'.repeat(500), admin: true });
  assert.deepEqual(Object.keys(p).sort(), ['surveyorAddress', 'surveyorEmail', 'surveyorName', 'surveyorPhone', 'surveyorRegistration']);
  assert.equal(p.surveyorName, 'A B');
  assert.equal(p.surveyorPhone.length, 200);
});

test('helpers: constant-time compare, cookie parse and cross-site write check', () => {
  assert.ok(safeEqual('abc', 'abc')); assert.ok(!safeEqual('abc', 'abd')); assert.ok(!safeEqual('abc', 'ab'));
  const req = new Request('https://x.test/api', { headers: { cookie: 'a=1; sd_session=tok; b=2' } });
  assert.equal(readCookie(req, 'sd_session'), 'tok');
  const url = new URL('https://x.test/api/projects');
  assert.ok(crossSiteWrite(new Request(url, { method: 'POST', headers: { origin: 'https://evil.test' } }), url));
  assert.ok(!crossSiteWrite(new Request(url, { method: 'POST', headers: { origin: 'https://x.test' } }), url));
  assert.ok(!crossSiteWrite(new Request(url, { method: 'GET', headers: { origin: 'https://evil.test' } }), url));
});

function d1(db) {
  return {
    prepare(sql) {
      const make = args => ({
        bind: (...a) => make(a),
        first: async () => db.prepare(sql).get(...args) ?? null,
        all: async () => ({ results: db.prepare(sql).all(...args) }),
        run: async () => { const r = db.prepare(sql).run(...args); return { meta: { changes: Number(r.changes) } }; }
      });
      return make([]);
    }
  };
}

const helpers = {
  json: (data, status = 200, headers = {}) => Response.json(data, { status, headers }),
  apiError: (status, code, message) => Response.json({ error: message, code }, { status }),
  readJson: async request => { try { return { value: await request.json() }; } catch { return { error: 'Request body must be valid JSON.' }; } }
};

async function setup(extraEnv = {}) {
  const db = new sqlite.DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('./surveydraft-schema.sql', import.meta.url), 'utf8'));
  const sent = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => { sent.push(JSON.parse(init.body)); return new Response('{}', { status: 200 }); };
  const env = { DB: d1(db), RESEND_API_KEY: 'k', MAIL_FROM: 'SurveyDraft <no-reply@example.com>', ...extraEnv };
  const call = async (path, body, cookie) => {
    const url = new URL('https://app.test' + path);
    const request = new Request(url, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://app.test', ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });
    return handleAuthRoutes(request, env, url, helpers);
  };
  return { db, env, sent, call, restore: () => { globalThis.fetch = realFetch; } };
}

const codeFrom = sent => sent.at(-1).text.match(/\b(\d{6})\b/)[1];
const cookieFrom = res => res.headers.get('set-cookie').split(';')[0];

test('sign up with an emailed code creates a separate account and session', needsSqlite, async t => {
  const s = await setup(); t.after(s.restore);
  const r1 = await s.call('/api/auth/request', { email: 'Ada@Example.com' });
  assert.equal(r1.status, 200);
  assert.deepEqual(s.sent.at(-1).to, ['ada@example.com']);
  const rows = s.db.prepare('SELECT code_hash FROM login_codes').all();
  assert.ok(!rows[0].code_hash.includes(codeFrom(s.sent)), 'the code is stored hashed');
  const r2 = await s.call('/api/auth/verify', { email: 'ada@example.com', code: codeFrom(s.sent), name: 'Ada Obi' });
  assert.equal(r2.status, 201);
  const setCookie = r2.headers.get('set-cookie');
  assert.match(setCookie, /HttpOnly/); assert.match(setCookie, /SameSite=Strict/); assert.match(setCookie, /^__Host-/); assert.match(setCookie, /Secure/);
  const body = await r2.json();
  assert.equal(body.created, true); assert.equal(body.user.name, 'Ada Obi');
  assert.equal(body.user.profile.surveyorEmail, 'ada@example.com');
  const me = await userForSession(new Request('https://app.test/api/me', { headers: { cookie: cookieFrom(r2) } }), s.env);
  assert.equal(me.email, 'ada@example.com');
  assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM login_codes').get().n, 0, 'used codes are removed');

  // A second person gets a different user id.
  await s.call('/api/auth/request', { email: 'bola@example.com' });
  const r3 = await s.call('/api/auth/verify', { email: 'bola@example.com', code: codeFrom(s.sent) });
  assert.notEqual((await r3.json()).user.id, body.user.id);
});

test('signing in again reuses the account and codes cannot be replayed', needsSqlite, async t => {
  const s = await setup(); t.after(s.restore);
  await s.call('/api/auth/request', { email: 'ada@example.com' });
  const code = codeFrom(s.sent);
  const first = await (await s.call('/api/auth/verify', { email: 'ada@example.com', code })).json();
  const replay = await s.call('/api/auth/verify', { email: 'ada@example.com', code });
  assert.equal(replay.status, 400);
  await s.call('/api/auth/request', { email: 'ada@example.com' });
  const again = await s.call('/api/auth/verify', { email: 'ada@example.com', code: codeFrom(s.sent) });
  const body = await again.json();
  assert.equal(again.status, 200); assert.equal(body.created, false); assert.equal(body.user.id, first.user.id);
});

test('wrong codes are limited and then locked out', needsSqlite, async t => {
  const s = await setup(); t.after(s.restore);
  await s.call('/api/auth/request', { email: 'ada@example.com' });
  const right = codeFrom(s.sent);
  const wrong = right === '000000' ? '111111' : '000000';
  for (let i = 0; i < MAX_CODE_ATTEMPTS; i += 1) assert.equal((await s.call('/api/auth/verify', { email: 'ada@example.com', code: wrong })).status, 400);
  const late = await s.call('/api/auth/verify', { email: 'ada@example.com', code: right });
  assert.equal(late.status, 400, 'the right code no longer works after too many wrong tries');
  assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM users').get().n, 0);
});

test('code requests are rate limited and need mail settings', needsSqlite, async t => {
  const s = await setup(); t.after(s.restore);
  for (let i = 0; i < 5; i += 1) assert.equal((await s.call('/api/auth/request', { email: 'ada@example.com' })).status, 200);
  assert.equal((await s.call('/api/auth/request', { email: 'ada@example.com' })).status, 429);
  const bare = await setup({ RESEND_API_KEY: '', MAIL_FROM: '' });
  t.after(bare.restore);
  const res = await bare.call('/api/auth/request', { email: 'ada@example.com' });
  assert.equal(res.status, 503); assert.equal((await res.json()).code, 'EMAIL_NOT_CONFIGURED');
  assert.equal(bare.db.prepare('SELECT COUNT(*) AS n FROM login_codes').get().n, 0);
  assert.equal((await s.call('/api/auth/request', { email: 'nonsense' })).status, 400);
});

test('logout ends the session and profiles save per user', needsSqlite, async t => {
  const s = await setup(); t.after(s.restore);
  await s.call('/api/auth/request', { email: 'ada@example.com' });
  const login = await s.call('/api/auth/verify', { email: 'ada@example.com', code: codeFrom(s.sent) });
  const cookie = cookieFrom(login); const user = (await login.json()).user;
  const put = await handleProfile(new Request('https://app.test/api/profile', { method: 'PUT', body: JSON.stringify({ profile: { surveyorName: 'Ada Obi', surveyorRegistration: 'SURCON 123' } }) }), s.env, user, helpers);
  assert.equal((await put.json()).user.profile.surveyorRegistration, 'SURCON 123');
  const me = await userForSession(new Request('https://app.test/api/me', { headers: { cookie } }), s.env);
  assert.equal(me.profile.surveyorRegistration, 'SURCON 123');
  const out = await s.call('/api/auth/logout', {}, cookie);
  assert.match(out.headers.get('set-cookie'), /Max-Age=0/);
  assert.equal(await userForSession(new Request('https://app.test/api/me', { headers: { cookie } }), s.env), null);
});

test('the configured owner email keeps the owner ID so existing projects stay visible', needsSqlite, async t => {
  const s = await setup({ LEGACY_OWNER_EMAIL: 'Owner@Example.com', LEGACY_OWNER_ID: 'access-sub-1' }); t.after(s.restore);
  await s.call('/api/auth/request', { email: 'owner@example.com' });
  const res = await s.call('/api/auth/verify', { email: 'owner@example.com', code: codeFrom(s.sent) });
  assert.equal((await res.json()).user.id, 'access-sub-1');
  await s.call('/api/auth/request', { email: 'other@example.com' });
  const other = await s.call('/api/auth/verify', { email: 'other@example.com', code: codeFrom(s.sent) });
  assert.notEqual((await other.json()).user.id, 'access-sub-1');
});

test('cross-site sign-in posts are refused', needsSqlite, async t => {
  const s = await setup(); t.after(s.restore);
  const url = new URL('https://app.test/api/auth/request');
  const req = new Request(url, { method: 'POST', headers: { origin: 'https://evil.test' }, body: '{}' });
  assert.equal((await handleAuthRoutes(req, s.env, url, helpers)).status, 403);
});

test('Zoho ZeptoMail requests use the documented endpoint, token prefix and body', async t => {
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => { calls.push({ url, init, body: JSON.parse(init.body) }); return new Response('{}', { status: 201 }); };
  t.after(() => { globalThis.fetch = realFetch; });
  const env = { ZEPTOMAIL_TOKEN: 'abc123', MAIL_FROM: 'SurveyDraft NG <noreply@mail.example.com>' };
  assert.ok(mailConfigured(env));
  await sendCodeEmail(env, 'ada@example.com', '123456');
  assert.equal(calls[0].url, 'https://api.zeptomail.com/v1.1/email');
  assert.equal(calls[0].init.headers.Authorization, 'Zoho-enczapikey abc123');
  assert.deepEqual(calls[0].body.from, { address: 'noreply@mail.example.com', name: 'SurveyDraft NG' });
  assert.deepEqual(calls[0].body.to, [{ email_address: { address: 'ada@example.com' } }]);
  assert.match(calls[0].body.textbody, /123456/);
  await sendCodeEmail({ ...env, ZEPTOMAIL_TOKEN: 'Zoho-enczapikey xyz', ZEPTOMAIL_API_URL: 'https://api.zeptomail.eu/' }, 'ada@example.com', '123456');
  assert.equal(calls[1].url, 'https://api.zeptomail.eu/v1.1/email');
  assert.equal(calls[1].init.headers.Authorization, 'Zoho-enczapikey xyz');
  assert.deepEqual(parseSender('noreply@mail.example.com'), { name: '', address: 'noreply@mail.example.com' });
  globalThis.fetch = async () => new Response('{}', { status: 401 });
  await assert.rejects(() => sendCodeEmail(env, 'ada@example.com', '123456'));
  assert.ok(!mailConfigured({ MAIL_FROM: 'a@b.com' }));
});
