import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  normalizeEmail, generateCode, cleanProfile, safeEqual, readCookie, crossSiteWrite,
  handleAuthRoutes, handleProfile, userForSession, MAX_CODE_ATTEMPTS, parseSender, sendCodeEmail, mailConfigured,
  normalizeUsername, normalizePhone, normalizeFullName, validatePassword, hashPassword, verifyPassword, passwordIterations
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
  apiError: (status, code, message, details = {}, headers = {}) => Response.json({ error: message, code, ...details }, { status, headers }),
  readJson: async request => { try { return { value: await request.json() }; } catch { return { error: 'Request body must be valid JSON.' }; } }
};

async function setup(extraEnv = {}) {
  const db = new sqlite.DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('./surveydraft-schema.sql', import.meta.url), 'utf8'));
  const sent = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => { sent.push(JSON.parse(init.body)); return new Response('{}', { status: 200 }); };
  const env = { DB: d1(db), PASSWORD_ITERATIONS: '1000', RESEND_API_KEY: 'k', MAIL_FROM: 'SurveyDraft <no-reply@example.com>', ...extraEnv };
  const call = async (path, body, cookie) => {
    const url = new URL('https://app.test' + path);
    const request = new Request(url, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://app.test', ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });
    return handleAuthRoutes(request, env, url, helpers);
  };
  return { db, env, sent, call, restore: () => { globalThis.fetch = realFetch; } };
}

const codeFrom = sent => sent.at(-1).text.match(/\b(\d{6})\b/)[1];
const cookieFrom = res => res.headers.get('set-cookie').split(';')[0];
const PW = 'correct-horse-battery';
const person = (over = {}) => ({ fullName: 'Ada Obi', email: 'ada@example.com', phone: '+234 801 234 5678', username: 'Ada_Obi', password: PW, confirmPassword: PW, ...over });

async function register(s, over = {}) {
  const fields = person(over);
  const start = await s.call('/api/auth/signup/start', fields);
  assert.equal(start.status, 200, JSON.stringify(await start.clone().json()));
  const res = await s.call('/api/auth/signup/verify', { email: fields.email, code: codeFrom(s.sent), password: fields.password });
  assert.equal(res.status, 201);
  return { res, cookie: cookieFrom(res), fields, body: await res.clone().json() };
}

test('field rules: names, usernames, phones and passwords', () => {
  assert.equal(normalizeUsername(' Ada_Obi '), 'ada_obi');
  for (const bad of ['', 'ab', '_ada', 'a b c', 'x'.repeat(31), 'admin', 'Ad.min', 'ro-ot', 'ada@x']) assert.equal(normalizeUsername(bad), null, bad);
  assert.equal(normalizePhone('+234 (801) 234-5678'), '+2348012345678');
  for (const bad of ['', '12345', 'abc1234567', '+' + '1'.repeat(16)]) assert.equal(normalizePhone(bad), null, bad);
  assert.equal(normalizeFullName('  Ada   Obi '), 'Ada Obi');
  assert.equal(normalizeFullName('A'), null); assert.equal(normalizeFullName('1234'), null);
  assert.ok(validatePassword('short'));
  assert.ok(validatePassword('password123'));
  assert.ok(validatePassword('aaaaaaaaaaaa'));
  assert.ok(validatePassword('x'.repeat(129)));
  assert.ok(validatePassword('ada_obi-secret-1', { username: 'ada_obi' }), 'must not contain the username');
  assert.ok(validatePassword('xx-adaobi-xx-1', { email: 'adaobi@example.com' }), 'must not contain the email name');
  assert.equal(validatePassword(PW, { username: 'ada_obi', email: 'ada@example.com', name: 'Ada Obi' }), null);
});

test('passwords are hashed with PBKDF2 and a fresh salt, and verified in constant shape', async () => {
  const a = await hashPassword(PW, 1000); const b = await hashPassword(PW, 1000);
  assert.match(a, /^pbkdf2-sha256\$1000\$[\w-]+\$[\w-]+$/);
  assert.notEqual(a, b, 'every hash has its own salt');
  assert.ok(!a.includes(PW));
  assert.ok(await verifyPassword(PW, a));
  assert.ok(!(await verifyPassword(PW + 'x', a)));
  assert.ok(!(await verifyPassword(PW, 'garbage')));
  assert.ok(!(await verifyPassword(PW, 'pbkdf2-sha256$999999999$AAAA$BBBB')), 'absurd iteration counts are refused');
  assert.equal(passwordIterations({}), 100000);
  assert.equal(passwordIterations({ PASSWORD_ITERATIONS: '5' }), 1000);
  assert.equal(passwordIterations({ PASSWORD_ITERATIONS: '9999999' }), 100000);
});

test('sign-up needs every field, then an emailed code, and creates a separate account', needsSqlite, async t => {
  const s = await setup(); t.after(s.restore);
  const cases = [
    [{ fullName: '' }, 'fullName'], [{ email: 'nope' }, 'email'], [{ phone: '12' }, 'phone'], [{ username: 'a' }, 'username'],
    [{ password: 'short', confirmPassword: 'short' }, 'password'], [{ confirmPassword: PW + 'x' }, 'confirmPassword']
  ];
  for (const [over, field] of cases) {
    const res = await s.call('/api/auth/signup/start', person(over));
    assert.equal(res.status, 400, field); assert.equal((await res.json()).field, field);
  }
  assert.equal(s.sent.length, 0, 'nothing is emailed for an invalid form');
  assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM users').get().n, 0, 'no account exists before the email is confirmed');

  const ada = await register(s);
  const row = s.db.prepare('SELECT * FROM users').get();
  assert.equal(row.username, 'ada_obi'); assert.equal(row.phone, '+2348012345678'); assert.equal(row.display_name, 'Ada Obi');
  assert.match(row.password_hash, /^pbkdf2-sha256\$1000\$/); assert.ok(!row.password_hash.includes(PW));
  const stored = s.db.prepare('SELECT payload FROM login_codes').all();
  assert.equal(stored.length, 0, 'used codes are removed');
  const setCookie = ada.res.headers.get('set-cookie');
  for (const flag of [/^__Host-sd_session=/, /HttpOnly/, /SameSite=Strict/, /Secure/]) assert.match(setCookie, flag);
  assert.equal(ada.body.user.profile.surveyorEmail, 'ada@example.com');
  assert.equal(ada.body.user.profile.surveyorName, 'Ada Obi');
  assert.equal('password_hash' in ada.body.user, false);
  const me = await userForSession(new Request('https://app.test/api/me', { headers: { cookie: ada.cookie } }), s.env);
  assert.equal(me.username, 'ada_obi');

  const bola = await register(s, { email: 'bola@example.com', username: 'bola', fullName: 'Bola Ade' });
  assert.notEqual(bola.body.user.id, ada.body.user.id);
});

test('the pending sign-up holds the hashed password only and is useless with a wrong or expired code', needsSqlite, async t => {
  const s = await setup(); t.after(s.restore);
  await s.call('/api/auth/signup/start', person());
  const pending = s.db.prepare('SELECT payload FROM login_codes').get().payload;
  assert.ok(!pending.includes(PW), 'the plain password is never stored');
  const right = codeFrom(s.sent); const wrong = right === '000000' ? '111111' : '000000';
  for (let i = 0; i < MAX_CODE_ATTEMPTS; i += 1) assert.equal((await s.call('/api/auth/signup/verify', { email: 'ada@example.com', code: wrong, password: PW })).status, 400);
  assert.equal((await s.call('/api/auth/signup/verify', { email: 'ada@example.com', code: right, password: PW })).status, 400, 'locked out after too many wrong codes');
  assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM users').get().n, 0);
  await s.call('/api/auth/signup/start', person());
  s.db.prepare("UPDATE login_codes SET expires_at = '2000-01-01T00:00:00.000Z'").run();
  assert.equal((await s.call('/api/auth/signup/verify', { email: 'ada@example.com', code: codeFrom(s.sent), password: PW })).status, 400, 'expired');
});

test('taken usernames are refused; an existing email gets the same reply and the owner is warned', needsSqlite, async t => {
  const s = await setup(); t.after(s.restore);
  await register(s);
  const dupUser = await s.call('/api/auth/signup/start', person({ email: 'other@example.com' }));
  assert.equal(dupUser.status, 400); assert.equal((await dupUser.json()).code, 'USERNAME_TAKEN');
  const before = s.sent.length;
  const dupMail = await s.call('/api/auth/signup/start', person({ username: 'someone_else' }));
  assert.equal(dupMail.status, 200); assert.deepEqual(await dupMail.json(), { sent: true, expiresInMinutes: 10 });
  assert.equal(s.sent.length, before + 1);
  assert.match(s.sent.at(-1).subject, /tried to create/i);
  assert.equal(s.db.prepare('SELECT COUNT(*) AS n FROM login_codes').get().n, 0, 'no code is created for an address that already has an account');
});

test('login works with username or email (any case), and a wrong password is refused generically', needsSqlite, async t => {
  const s = await setup(); t.after(s.restore);
  await register(s);
  const byName = await s.call('/api/auth/login', { identifier: 'ADA_obi', password: PW });
  assert.equal(byName.status, 200); assert.match(byName.headers.get('set-cookie'), /HttpOnly/);
  const byEmail = await s.call('/api/auth/login', { identifier: 'Ada@Example.com', password: PW });
  assert.equal(byEmail.status, 200);
  const cookie = cookieFrom(byEmail);
  assert.equal((await userForSession(new Request('https://app.test/api/me', { headers: { cookie } }), s.env)).email, 'ada@example.com');
  const bad = await s.call('/api/auth/login', { identifier: 'ada_obi', password: PW + 'x' });
  const nobody = await s.call('/api/auth/login', { identifier: 'nobody', password: PW });
  assert.equal(bad.status, 401); assert.equal(nobody.status, 401);
  assert.deepEqual(await bad.json(), await nobody.json(), 'the same answer for a wrong password and an unknown user');
  assert.equal((await s.call('/api/auth/login', { identifier: '', password: '' })).status, 400);
});

test('five wrong passwords pause the account for 15 minutes, even for the right password', needsSqlite, async t => {
  const s = await setup(); t.after(s.restore);
  await register(s);
  for (let i = 0; i < 5; i += 1) assert.equal((await s.call('/api/auth/login', { identifier: 'ada_obi', password: 'wrong-pass-' + i })).status, 401);
  assert.ok(s.db.prepare('SELECT locked_until FROM users').get().locked_until, 'locked');
  assert.equal((await s.call('/api/auth/login', { identifier: 'ada_obi', password: PW })).status, 401, 'the right password is refused while locked');
  s.db.prepare("UPDATE users SET locked_until = '2000-01-01T00:00:00.000Z'").run();
  assert.equal((await s.call('/api/auth/login', { identifier: 'ada_obi', password: PW })).status, 200, 'works after the pause');
  assert.equal(s.db.prepare('SELECT failed_logins FROM users').get().failed_logins, 0);
});

test('login attempts per account are rate limited', needsSqlite, async t => {
  const s = await setup(); t.after(s.restore);
  let limited = false;
  for (let i = 0; i < 14; i += 1) if ((await s.call('/api/auth/login', { identifier: 'ghost', password: 'wrong-pass-123' })).status === 429) { limited = true; break; }
  assert.ok(limited);
});

test('forgot password: emailed code, new password twice, all sessions end, owner is told', needsSqlite, async t => {
  const s = await setup(); t.after(s.restore);
  const ada = await register(s);
  const before = s.sent.length;
  const ghost = await s.call('/api/auth/password/forgot', { identifier: 'ghost' });
  const real = await s.call('/api/auth/password/forgot', { identifier: 'ada_obi' });
  assert.deepEqual(await ghost.json(), await real.json(), 'same reply for unknown and known accounts');
  assert.equal(s.sent.length, before + 1, 'only the real account is emailed');
  assert.deepEqual(s.sent.at(-1).to, ['ada@example.com']);
  const code = codeFrom(s.sent);
  const NEW = 'a-brand-new-passphrase';
  const reset = body => s.call('/api/auth/password/reset', { identifier: 'ada_obi', code, newPassword: NEW, confirmPassword: NEW, ...body });
  assert.equal((await reset({ confirmPassword: 'different-passphrase' })).status, 400);
  assert.equal((await reset({ newPassword: 'short', confirmPassword: 'short' })).status, 400);
  assert.equal(s.db.prepare('SELECT attempts FROM login_codes').get().attempts, 0, 'form mistakes do not burn code attempts');
  assert.equal((await reset({ code: code === '000000' ? '111111' : '000000' })).status, 400);
  const ok = await reset({});
  assert.equal(ok.status, 200);
  assert.equal(await userForSession(new Request('https://app.test/api/me', { headers: { cookie: ada.cookie } }), s.env), null, 'old sessions are signed out');
  assert.equal((await s.call('/api/auth/login', { identifier: 'ada_obi', password: PW })).status, 401, 'old password stops working');
  assert.equal((await s.call('/api/auth/login', { identifier: 'ada@example.com', password: NEW })).status, 200);
  assert.equal((await reset({})).status, 400, 'a code cannot be reused');
  assert.match(s.sent.at(-1).subject, /password was changed/i);
});

test('forgot password also clears a lockout', needsSqlite, async t => {
  const s = await setup(); t.after(s.restore);
  await register(s);
  for (let i = 0; i < 5; i += 1) await s.call('/api/auth/login', { identifier: 'ada_obi', password: 'wrong-pass-' + i });
  await s.call('/api/auth/password/forgot', { identifier: 'ada@example.com' });
  const NEW = 'another-long-passphrase';
  assert.equal((await s.call('/api/auth/password/reset', { identifier: 'ada@example.com', code: codeFrom(s.sent), newPassword: NEW, confirmPassword: NEW })).status, 200);
  assert.equal((await s.call('/api/auth/login', { identifier: 'ada_obi', password: NEW })).status, 200);
});

test('accounts that predate passwords pick a username while resetting', needsSqlite, async t => {
  const s = await setup(); t.after(s.restore);
  const now = new Date().toISOString();
  s.db.prepare('INSERT INTO users (id, email, display_name, profile_json, created_at, last_login_at) VALUES (?, ?, ?, ?, ?, ?)').run('old-1', 'old@example.com', 'Old User', '{}', now, now);
  assert.equal((await s.call('/api/auth/login', { identifier: 'old@example.com', password: PW })).status, 401, 'no password yet');
  await s.call('/api/auth/password/forgot', { identifier: 'old@example.com' });
  const code = codeFrom(s.sent);
  const NEW = 'old-account-new-passphrase';
  const noName = await s.call('/api/auth/password/reset', { identifier: 'old@example.com', code, newPassword: NEW, confirmPassword: NEW });
  assert.equal(noName.status, 400); assert.equal((await noName.json()).field, 'username');
  const done = await s.call('/api/auth/password/reset', { identifier: 'old@example.com', code, newPassword: NEW, confirmPassword: NEW, username: 'Old.User' });
  assert.equal(done.status, 200); assert.equal((await done.json()).usernameSet, true);
  const row = s.db.prepare("SELECT id, username FROM users WHERE email = 'old@example.com'").get();
  assert.equal(row.id, 'old-1', 'the account and its data keep the same id'); assert.equal(row.username, 'old.user');
  assert.equal((await s.call('/api/auth/login', { identifier: 'old.user', password: NEW })).status, 200);
});

test('forgot username emails it to the account address only, with the same reply either way', needsSqlite, async t => {
  const s = await setup(); t.after(s.restore);
  await register(s);
  const before = s.sent.length;
  const ghost = await s.call('/api/auth/username/forgot', { email: 'ghost@example.com' });
  assert.equal(s.sent.length, before);
  const real = await s.call('/api/auth/username/forgot', { email: 'ADA@example.com' });
  assert.deepEqual(await ghost.json(), await real.json());
  assert.deepEqual(s.sent.at(-1).to, ['ada@example.com']);
  assert.match(s.sent.at(-1).text, /ada_obi/);
  assert.equal((await s.call('/api/auth/username/forgot', { email: 'nonsense' })).status, 400);
});

test('code requests are rate limited and need mail settings', needsSqlite, async t => {
  const s = await setup(); t.after(s.restore);
  for (let i = 0; i < 5; i += 1) assert.equal((await s.call('/api/auth/signup/start', person())).status, 200);
  assert.equal((await s.call('/api/auth/signup/start', person())).status, 429);
  const bare = await setup({ RESEND_API_KEY: '', MAIL_FROM: '' });
  t.after(bare.restore);
  const res = await bare.call('/api/auth/signup/start', person());
  assert.equal(res.status, 503); assert.equal((await res.json()).code, 'EMAIL_NOT_CONFIGURED');
  assert.equal(bare.db.prepare('SELECT COUNT(*) AS n FROM login_codes').get().n, 0);
});

test('logout ends the session and profiles save per user', needsSqlite, async t => {
  const s = await setup(); t.after(s.restore);
  const { cookie, body } = await register(s);
  const put = await handleProfile(new Request('https://app.test/api/profile', { method: 'PUT', body: JSON.stringify({ profile: { surveyorName: 'Ada Obi', surveyorRegistration: 'SURCON 123' } }) }), s.env, body.user, helpers);
  assert.equal((await put.json()).user.profile.surveyorRegistration, 'SURCON 123');
  const me = await userForSession(new Request('https://app.test/api/me', { headers: { cookie } }), s.env);
  assert.equal(me.profile.surveyorRegistration, 'SURCON 123');
  const out = await s.call('/api/auth/logout', {}, cookie);
  assert.match(out.headers.get('set-cookie'), /Max-Age=0/);
  assert.equal(await userForSession(new Request('https://app.test/api/me', { headers: { cookie } }), s.env), null);
});

test('the configured owner email keeps the owner ID so existing projects stay visible', needsSqlite, async t => {
  const s = await setup({ LEGACY_OWNER_EMAIL: 'Owner@Example.com', LEGACY_OWNER_ID: 'access-sub-1' }); t.after(s.restore);
  const owner = await register(s, { email: 'owner@example.com', username: 'owner_one' });
  assert.equal(owner.body.user.id, 'access-sub-1');
  const other = await register(s, { email: 'other@example.com', username: 'other_one' });
  assert.notEqual(other.body.user.id, 'access-sub-1');
});

test('cross-site posts and non-POST requests to the auth routes are refused', needsSqlite, async t => {
  const s = await setup(); t.after(s.restore);
  const url = new URL('https://app.test/api/auth/login');
  const req = new Request(url, { method: 'POST', headers: { origin: 'https://evil.test' }, body: '{}' });
  assert.equal((await handleAuthRoutes(req, s.env, url, helpers)).status, 403);
  assert.equal((await handleAuthRoutes(new Request(url), s.env, url, helpers)).status, 405);
  const gone = new URL('https://app.test/api/auth/request');
  assert.equal((await handleAuthRoutes(new Request(gone, { method: 'POST', headers: { origin: 'https://app.test' }, body: '{}' }), s.env, gone, helpers)).status, 404, 'the old email-code login is gone');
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
