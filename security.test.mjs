import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { register } from 'node:module';

// worker.js imports `jose`, which is not installed in every environment. When it is missing,
// a stub stands in so the routing, headers, limits and isolation can still be exercised here.
try { await import('jose'); } catch {
  register('data:text/javascript,' + encodeURIComponent(
    'export async function resolve(s,c,n){ if(s==="jose") return {url:"data:text/javascript,export const createRemoteJWKSet=()=>({});export async function jwtVerify(){throw new Error(\\"stub\\")}",shortCircuit:true}; return n(s,c); }'
  ));
}
let sqlite = null;
try { sqlite = await import('node:sqlite'); } catch { /* skipped below */ }
const needs = { skip: sqlite ? false : 'node:sqlite is not available on this Node version' };
const worker = (await import('./worker.js')).default;
const { validateProjectPayload } = await import('./worker.js');

const read = name => readFileSync(new URL('./' + name, import.meta.url), 'utf8');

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
function kv() {
  const map = new Map();
  return { map, put: async (k, v) => { map.set(k, v); }, get: async k => map.get(k) ?? null, delete: async k => { map.delete(k); } };
}

async function setup() {
  const db = new sqlite.DatabaseSync(':memory:');
  db.exec(read('surveydraft-schema.sql'));
  const sent = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => { sent.push(JSON.parse(init.body)); return new Response('{}', { status: 200 }); };
  const quiet = console.warn; console.warn = () => {};
  const env = { DB: d1(db), FILES: kv(), RESEND_API_KEY: 'k', MAIL_FROM: 'App <no-reply@example.com>', ASSETS: { fetch: async () => new Response('<html></html>', { headers: { 'content-type': 'text/html' } }) } };
  const call = (path, { method = 'GET', body, cookie, headers = {}, origin = 'https://app.test' } = {}) =>
    worker.fetch(new Request('https://app.test' + path, {
      method,
      headers: { ...(origin ? { origin } : {}), ...(cookie ? { cookie } : {}), ...headers },
      body: body === undefined ? undefined : (typeof body === 'string' || body instanceof Uint8Array ? body : JSON.stringify(body))
    }), env);
  const signIn = async email => {
    await call('/api/auth/request', { method: 'POST', body: { email } });
    const code = sent.at(-1).text.match(/\b(\d{6})\b/)[1];
    const res = await call('/api/auth/verify', { method: 'POST', body: { email, code } });
    return { res, cookie: res.headers.get('set-cookie').split(';')[0] };
  };
  return { db, env, call, signIn, sent, restore: () => { globalThis.fetch = realFetch; console.warn = quiet; } };
}

const project = (id = 'p1', extra = {}) => ({ id, name: 'Plot', schemaVersion: 1, points: [{ easting: 1, northing: 2 }], annotations: [], ...extra });

// --- 4 HTTPS, 14 headers, 13 CORS, 9 admin/exposed routes -------------------------------------
test('plain HTTP is redirected to HTTPS with HSTS (localhost excepted)', needs, async t => {
  const s = await setup(); t.after(s.restore);
  const res = await worker.fetch(new Request('http://app.test/api/projects?x=1'), s.env);
  assert.equal(res.status, 301);
  assert.equal(res.headers.get('location'), 'https://app.test/api/projects?x=1');
  assert.match(res.headers.get('strict-transport-security'), /max-age=31536000/);
  const local = await worker.fetch(new Request('http://localhost:8787/api/health'), s.env);
  assert.notEqual(local.status, 301);
});

test('security headers are on API and page responses, and CSP is enforced', needs, async t => {
  const s = await setup(); t.after(s.restore);
  for (const res of [await s.call('/api/projects'), await s.call('/'), await s.call('/api/health')]) {
    assert.match(res.headers.get('strict-transport-security'), /includeSubDomains/);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    assert.equal(res.headers.get('cross-origin-opener-policy'), 'same-origin');
    assert.equal(res.headers.get('cross-origin-resource-policy'), 'same-origin');
    assert.match(res.headers.get('referrer-policy'), /strict-origin/);
    const csp = res.headers.get('content-security-policy');
    assert.match(csp, /default-src 'self'/); assert.match(csp, /object-src 'none'/); assert.match(csp, /frame-ancestors 'none'/);
    assert.doesNotMatch(csp, /unsafe-eval|script-src[^;]*unsafe-inline/);
    assert.equal(res.headers.get('content-security-policy-report-only'), null);
  }
});

test('CORS is not enabled: no allow-origin headers, even for cross-origin or preflight requests', needs, async t => {
  const s = await setup(); t.after(s.restore);
  for (const res of [
    await s.call('/api/projects', { headers: { origin: 'https://evil.test' } }),
    await s.call('/api/projects', { method: 'OPTIONS', origin: 'https://evil.test', headers: { 'access-control-request-method': 'POST' } }),
    await s.call('/api/health', { headers: { origin: 'https://evil.test' } })
  ]) {
    assert.equal(res.headers.get('access-control-allow-origin'), null);
    assert.equal(res.headers.get('access-control-allow-credentials'), null);
  }
});

test('the health endpoint discloses nothing about the infrastructure', needs, async t => {
  const s = await setup(); t.after(s.restore);
  const body = await (await s.call('/api/health')).json();
  assert.deepEqual(Object.keys(body).sort(), ['ok', 'service', 'timestamp']);
  assert.equal(body.ok, true);
  assert.doesNotMatch(JSON.stringify(body), /table|KV|Cloudflare|limit|configured/i);
  for (const path of ['/api/admin', '/api/debug', '/api/users', '/api/security_events', '/api/_debug']) {
    const res = await s.call(path);
    assert.ok([401, 404].includes(res.status), path + ' => ' + res.status);
    assert.equal(res.status, 401, 'unknown API routes need a session before anything is revealed');
  }
});

// --- 1 authentication coverage ---------------------------------------------------------------
test('every data route requires a signed-in session', needs, async t => {
  const s = await setup(); t.after(s.restore);
  const routes = [['GET', '/api/me'], ['PUT', '/api/profile'], ['GET', '/api/projects'], ['POST', '/api/projects'],
    ['GET', '/api/projects/p1'], ['PUT', '/api/projects/p1'], ['DELETE', '/api/projects/p1'],
    ['GET', '/api/projects/p1/files'], ['POST', '/api/projects/p1/files'],
    ['GET', '/api/projects/p1/files/11111111-1111-1111-1111-111111111111'], ['DELETE', '/api/projects/p1/files/11111111-1111-1111-1111-111111111111']];
  for (const [method, path] of routes) {
    const res = await s.call(path, { method, body: method === 'GET' || method === 'DELETE' ? undefined : {} });
    assert.equal(res.status, 401, method + ' ' + path);
    assert.equal((await res.json()).code, 'AUTH_REQUIRED');
  }
  const forged = await s.call('/api/me', { cookie: '__Host-sd_session=' + 'a'.repeat(43) });
  assert.equal(forged.status, 401);
  const fakeJwt = await s.call('/api/me', { headers: { 'cf-access-jwt-assertion': 'not.a.jwt' } });
  assert.equal(fakeJwt.status, 401);
});

// --- 15 cookies, 16 CSRF ---------------------------------------------------------------------
test('the session cookie is HttpOnly, Secure, SameSite=Strict and host-locked; a plain-name cookie is ignored', needs, async t => {
  const s = await setup(); t.after(s.restore);
  const { res, cookie } = await s.signIn('ada@example.com');
  const header = res.headers.get('set-cookie');
  assert.match(header, /^__Host-sd_session=/);
  for (const flag of [/HttpOnly/, /Secure/, /SameSite=Strict/, /Path=\//, /Max-Age=\d+/]) assert.match(header, flag);
  assert.doesNotMatch(header, /Domain=/i);
  assert.equal((await s.call('/api/me', { cookie })).status, 200);
  const planted = cookie.replace('__Host-sd_session', 'sd_session');
  assert.equal((await s.call('/api/me', { cookie: planted })).status, 401, 'a cookie without the __Host- prefix is not accepted over HTTPS');
});

test('writes without a same-site Origin are refused, and the attempt is logged', needs, async t => {
  const s = await setup(); t.after(s.restore);
  const { cookie } = await s.signIn('ada@example.com');
  const evil = await s.call('/api/projects', { method: 'POST', body: { project: project() }, cookie, origin: 'https://evil.test' });
  assert.equal(evil.status, 403);
  const noOrigin = await s.call('/api/projects', { method: 'POST', body: { project: project() }, cookie, origin: null });
  assert.equal(noOrigin.status, 403);
  const crossSite = await s.call('/api/projects', { method: 'POST', body: { project: project() }, cookie, origin: null, headers: { 'sec-fetch-site': 'cross-site' } });
  assert.equal(crossSite.status, 403);
  const ok = await s.call('/api/projects', { method: 'POST', body: { project: project() }, cookie });
  assert.equal(ok.status, 201);
  assert.ok(s.db.prepare("SELECT COUNT(*) AS n FROM security_events WHERE type = 'csrf.blocked'").get().n >= 3);
  const authEvil = await s.call('/api/auth/request', { method: 'POST', body: { email: 'x@example.com' }, origin: 'https://evil.test' });
  assert.equal(authEvil.status, 403);
});

// --- 3/10 data isolation ---------------------------------------------------------------------
test('one account cannot read, change, list or delete another account\'s projects and files', needs, async t => {
  const s = await setup(); t.after(s.restore);
  const a = await s.signIn('ada@example.com'); const b = await s.signIn('bola@example.com');
  assert.equal((await s.call('/api/projects', { method: 'POST', body: { project: project('secret-1') }, cookie: a.cookie })).status, 201);
  const up = await s.call('/api/projects/secret-1/files', { method: 'POST', body: new Uint8Array([1, 2, 3]), cookie: a.cookie, headers: { 'x-file-name': 'a.csv', 'content-type': 'text/csv' } });
  assert.equal(up.status, 201); const fileId = (await up.json()).file.id;
  assert.equal((await s.call('/api/projects/secret-1', { cookie: b.cookie })).status, 404);
  assert.equal((await (await s.call('/api/projects', { cookie: b.cookie })).json()).projects.length, 0);
  assert.equal((await s.call('/api/projects/secret-1/files', { cookie: b.cookie })).status, 404);
  assert.equal((await s.call('/api/projects/secret-1/files/' + fileId, { cookie: b.cookie })).status, 404);
  assert.equal((await s.call('/api/projects/secret-1', { method: 'PUT', cookie: b.cookie, body: { project: project('secret-1'), expectedUpdatedAt: 'x' } })).status, 404);
  assert.equal((await s.call('/api/projects/secret-1', { method: 'DELETE', cookie: b.cookie })).status, 404);
  assert.equal((await s.call('/api/projects', { method: 'POST', body: { project: project('secret-1') }, cookie: b.cookie })).status, 409);
  assert.equal((await s.call('/api/projects/secret-1', { cookie: a.cookie })).status, 200, 'the owner still has it');
  // Downloads are forced attachments, never rendered.
  const dl = await s.call('/api/projects/secret-1/files/' + fileId, { cookie: a.cookie });
  assert.equal(dl.headers.get('content-type'), 'application/octet-stream');
  assert.match(dl.headers.get('content-disposition'), /^attachment/);
});

// --- 6 server-side validation ----------------------------------------------------------------
test('project payloads are validated on the server', () => {
  assert.equal(validateProjectPayload(project()), null);
  assert.ok(validateProjectPayload(JSON.parse('{"id":"p","name":"n","schemaVersion":1,"points":[],"annotations":[],"__proto__":{"admin":true},"x":{"constructor":1}}')));
  assert.ok(validateProjectPayload(project('p', { annotations: ['text'] })));
  assert.ok(validateProjectPayload(project('p', { annotations: [{ label: 'x'.repeat(5001) }] })));
  let deep = {}; const root = deep; for (let i = 0; i < 12; i += 1) { deep.n = {}; deep = deep.n; }
  assert.ok(validateProjectPayload(project('p', { details: root })));
  assert.ok(validateProjectPayload(project('../etc/passwd')));
  assert.ok(validateProjectPayload(project('p', { name: '' })));
  assert.ok(validateProjectPayload(project('p', { points: [{ easting: 'abc', northing: 1 }] })));
  assert.ok(validateProjectPayload(project('p', { schemaVersion: 1.5 })));
});

// --- 12 rate limiting + 8 logging ------------------------------------------------------------
test('unauthenticated API floods are rate limited and logged', needs, async t => {
  const s = await setup(); t.after(s.restore);
  let limited = null;
  for (let i = 0; i < 70; i += 1) { const r = await s.call('/api/projects'); if (r.status === 429) { limited = r; break; } }
  assert.ok(limited, 'a 429 appears after the per-IP limit');
  assert.ok(Number(limited.headers.get('retry-after')) >= 1);
  assert.equal(s.db.prepare("SELECT COUNT(*) AS n FROM security_events WHERE type = 'api.unauthenticated_flood'").get().n, 1);
});

test('sign-in attempts are rate limited per IP; wrong codes and lockouts are logged without raw emails', needs, async t => {
  const s = await setup(); t.after(s.restore);
  await s.call('/api/auth/request', { method: 'POST', body: { email: 'ada@example.com' } });
  const right = s.sent.at(-1).text.match(/\b(\d{6})\b/)[1]; const wrong = right === '000000' ? '111111' : '000000';
  for (let i = 0; i < 6; i += 1) await s.call('/api/auth/verify', { method: 'POST', body: { email: 'ada@example.com', code: wrong } });
  const types = s.db.prepare('SELECT type, detail FROM security_events').all();
  assert.ok(types.some(e => e.type === 'auth.code_invalid'));
  assert.ok(types.some(e => e.type === 'auth.code_lockout'));
  assert.ok(types.every(e => !/ada@example\.com/.test(e.detail)), 'emails are logged as hashes only');
  let blocked = false;
  for (let i = 0; i < 45; i += 1) { const r = await s.call('/api/auth/verify', { method: 'POST', body: { email: 'z' + i + '@example.com', code: '123456' } }); if (r.status === 429) { blocked = true; break; } }
  assert.ok(blocked, 'the per-IP auth limit trips');
  assert.ok(s.db.prepare("SELECT COUNT(*) AS n FROM security_events WHERE type = 'auth.ip_rate_limited'").get().n >= 1);
});

test('signed-in write bursts are limited per account', needs, async t => {
  const s = await setup(); t.after(s.restore);
  const { cookie } = await s.signIn('ada@example.com');
  let status = 0;
  for (let i = 0; i < 125; i += 1) { status = (await s.call('/api/projects/none', { method: 'DELETE', cookie })).status; if (status === 429) break; }
  assert.equal(status, 429);
});

// --- 18 upload limits ------------------------------------------------------------------------
test('uploads are limited by size, by files per project and by total storage', needs, async t => {
  const s = await setup(); t.after(s.restore);
  const { cookie } = await s.signIn('ada@example.com');
  await s.call('/api/projects', { method: 'POST', body: { project: project('p1') }, cookie });
  const big = new Uint8Array(24 * 1024 * 1024 + 1);
  const tooBig = await s.call('/api/projects/p1/files', { method: 'POST', body: big, cookie, headers: { 'content-type': 'application/octet-stream' } });
  assert.equal(tooBig.status, 413);
  assert.equal((await s.call('/api/projects/p1/files', { method: 'POST', body: new Uint8Array(0), cookie })).status, 400);
  const owner = s.db.prepare('SELECT id FROM users').get().id;
  const insert = s.db.prepare("INSERT INTO project_files (id, project_id, owner_id, object_key, mime_type, file_size, created_at, file_name) VALUES (?, 'p1', ?, ?, 'text/plain', 1, ?, 'f')");
  for (let i = 0; i < 50; i += 1) insert.run('f' + i, owner, 'k' + i, '2026-01-01');
  const full = await s.call('/api/projects/p1/files', { method: 'POST', body: new Uint8Array([1]), cookie });
  assert.equal(full.status, 409); assert.equal((await full.json()).code, 'FILE_LIMIT_REACHED');
  s.db.exec('DELETE FROM project_files'); s.db.prepare("UPDATE projects SET id = id").run();
  s.db.prepare("INSERT INTO project_files (id, project_id, owner_id, object_key, mime_type, file_size, created_at, file_name) VALUES ('big', 'p1', ?, 'kk', 'x/y', ?, '2026-01-01', 'f')").run(owner, 200 * 1024 * 1024);
  const quota = await s.call('/api/projects/p1/files', { method: 'POST', body: new Uint8Array([1]), cookie });
  assert.equal(quota.status, 413); assert.equal((await quota.json()).code, 'STORAGE_QUOTA_REACHED');
});

// --- 17 expiring links (one-time codes) ------------------------------------------------------
test('sign-in codes expire and cannot be reused', needs, async t => {
  const s = await setup(); t.after(s.restore);
  await s.call('/api/auth/request', { method: 'POST', body: { email: 'ada@example.com' } });
  const code = s.sent.at(-1).text.match(/\b(\d{6})\b/)[1];
  s.db.prepare("UPDATE login_codes SET expires_at = '2000-01-01T00:00:00.000Z'").run();
  assert.equal((await s.call('/api/auth/verify', { method: 'POST', body: { email: 'ada@example.com', code } })).status, 400);
  await s.call('/api/auth/request', { method: 'POST', body: { email: 'ada@example.com' } });
  const fresh = s.sent.at(-1).text.match(/\b(\d{6})\b/)[1];
  assert.equal((await s.call('/api/auth/verify', { method: 'POST', body: { email: 'ada@example.com', code: fresh } })).status, 201);
  assert.equal((await s.call('/api/auth/verify', { method: 'POST', body: { email: 'ada@example.com', code: fresh } })).status, 400);
});

// --- 10 parameterised queries, 2/11 secrets, 7 XSS, 20 debug, 23 exposed files ----------------
test('every SQL statement is a fixed string with bound parameters', () => {
  for (const file of ['worker.js', 'auth.mjs', 'security.mjs']) {
    const source = read(file);
    const calls = [...source.matchAll(/\.prepare\(([\s\S]*?)\)\s*\.(?:bind|first|all|run)\(/g)].map(m => m[1]);
    assert.ok(calls.length >= 3, file + ' has queries');
    for (const call of calls) {
      assert.ok(!call.includes('`'), file + ': no template literals in SQL: ' + call.slice(0, 60));
      const withoutStrings = call.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, '').replace(/\s+/g, ' ').trim();
      assert.match(withoutStrings, /^(summary \? :)?$/, file + ': SQL must not be built from variables: ' + call.slice(0, 80));
    }
  }
});

test('no secrets are committed and none reach the browser bundle sources', () => {
  const sources = readdirSync(new URL('.', import.meta.url)).filter(f => /\.(m?js|jsx|json|md|html|css|toml|sql)$/.test(f) && !/\.test\.mjs$/.test(f));
  const patterns = [/re_[A-Za-z0-9]{20,}/, /sk-[A-Za-z0-9]{20,}/, /AKIA[0-9A-Z]{16}/, /ghp_[A-Za-z0-9]{30,}/, /github_pat_[A-Za-z0-9_]{20,}/, /xox[bp]-[A-Za-z0-9-]{10,}/, /-----BEGIN [A-Z ]*PRIVATE KEY/, /cfut_[A-Za-z0-9]{20,}/];
  for (const file of sources) for (const pattern of patterns) assert.doesNotMatch(read(file), pattern, file + ' matches ' + pattern);
  const wrangler = JSON.parse(read('wrangler.json'));
  assert.deepEqual(Object.keys(wrangler.vars).filter(k => /KEY|TOKEN|SECRET|PASSWORD/i.test(k)), []);
  for (const file of ['App.jsx', 'AuthPanel.jsx', 'WelcomeScreen.jsx', 'cloud-sync.mjs', 'main.jsx', 'workspace.mjs']) {
    assert.doesNotMatch(read(file), /RESEND_API_KEY|ZEPTOMAIL|SECURITY_SALT|process\.env|import\.meta\.env\.(?!BASE_URL|MODE|PROD|DEV)/, file);
  }
  const ignore = read('.gitignore');
  for (const entry of ['.env', '.dev.vars', 'node_modules/', '*.pem', '*.key']) assert.ok(ignore.includes(entry), entry + ' is git-ignored');
  assert.match(read('.env.example'), /RESEND_API_KEY=\n/);
});

test('release build has no debug output or source maps, and the only HTML injection is the escaped SVG preview', () => {
  const vite = read('vite.config.js');
  assert.doesNotMatch(vite, /sourcemap:\s*(true|'inline'|'hidden')/);
  for (const file of ['App.jsx', 'AuthPanel.jsx', 'WelcomeScreen.jsx', 'cloud-sync.mjs', 'worker.js', 'auth.mjs', 'survey-plan.mjs', 'service-worker.js']) {
    assert.doesNotMatch(read(file), /console\.log|debugger/, file);
  }
  const html = ['App.jsx', 'AuthPanel.jsx', 'WelcomeScreen.jsx'].flatMap(f => [...read(f).matchAll(/dangerouslySetInnerHTML=\{\{ __html: (\w+) \}\}/g)].map(m => f + ':' + m[1]));
  assert.deepEqual(html, ['App.jsx:planSvgMarkup']);
  assert.doesNotMatch(read('App.jsx') + read('survey-plan.mjs'), /\.innerHTML\s*=|document\.write|eval\(|new Function\(/);
  assert.match(read('worker.js'), /"Content-Type": "application\/octet-stream"/);
});

test('only the built app is served: project files and docs are not in the asset directory', () => {
  const wrangler = JSON.parse(read('wrangler.json'));
  assert.equal(wrangler.assets.directory, './dist');
  const vite = read('vite.config.js');
  const copied = [...vite.matchAll(/'([^']+\.(?:js|webmanifest|svg|png))'/g)].map(m => m[1]);
  assert.ok(copied.length >= 8);
  for (const file of copied) assert.doesNotMatch(file, /\.(md|sql|env|test)|^worker\.js$|auth\.mjs|wrangler/);
});

// --- account recovery ------------------------------------------------------------------------
test('sign-up returns recovery codes once; they sign you back in, are single-use, stored hashed and rate limited', needs, async t => {
  const s = await setup(); t.after(s.restore);
  const first = await s.signIn('ada@example.com');
  const body = await first.res.json();
  assert.equal(body.created, true);
  assert.equal(body.recoveryCodes.length, 8);
  assert.ok(body.recoveryCodes.every(c => /^[2-9A-HJKMNP-Z]{5}-[2-9A-HJKMNP-Z]{5}$/.test(c)));
  assert.equal(new Set(body.recoveryCodes).size, 8);
  const stored = s.db.prepare('SELECT code_hash, salt FROM recovery_codes').all();
  assert.equal(stored.length, 8);
  assert.ok(stored.every(r => !body.recoveryCodes.some(c => r.code_hash.includes(c.replace('-', '')))), 'only hashes are stored');
  const again = await s.signIn('ada@example.com');
  assert.equal((await again.res.json()).recoveryCodes, undefined, 'returning sign-ins do not mint codes');

  const recover = (email, code) => s.call('/api/auth/recover', { method: 'POST', body: { email, recoveryCode: code } });
  const lower = body.recoveryCodes[0].toLowerCase().replace('-', ' ');
  const ok = await recover('ADA@example.com', lower);
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get('set-cookie'), /^__Host-sd_session=.*HttpOnly.*SameSite=Strict/);
  assert.equal((await ok.json()).recoveryCodesRemaining, 7);
  const cookie = ok.headers.get('set-cookie').split(';')[0];
  assert.equal((await s.call('/api/me', { cookie })).status, 200);
  assert.equal((await recover('ada@example.com', body.recoveryCodes[0])).status, 400, 'a used code cannot be reused');
  assert.equal((await recover('nobody@example.com', body.recoveryCodes[1])).status, 400);
  assert.equal((await recover('ada@example.com', 'AAAAA-AAAAA')).status, 400);
  assert.ok(s.sent.some(m => /recovery code was used/i.test(m.subject)), 'the owner is emailed');
  const types = s.db.prepare('SELECT type FROM security_events').all().map(e => e.type);
  for (const type of ['auth.recovery_used', 'auth.recovery_failed']) assert.ok(types.includes(type), type);
  let limited = false;
  for (let i = 0; i < 12; i += 1) if ((await recover('ada@example.com', 'ZZZZZ-ZZZZZ')).status === 429) { limited = true; break; }
  assert.ok(limited, 'guessing is rate limited per account');
});

test('signed-in users can see how many codes are left and replace the whole set', needs, async t => {
  const s = await setup(); t.after(s.restore);
  const { res, cookie } = await s.signIn('ada@example.com');
  const old = (await res.json()).recoveryCodes;
  assert.equal((await (await s.call('/api/me', { cookie })).json()).recoveryCodesRemaining, 8);
  assert.equal((await s.call('/api/recovery-codes', { method: 'POST', body: {} })).status, 401);
  const fresh = await s.call('/api/recovery-codes', { method: 'POST', body: {}, cookie });
  assert.equal(fresh.status, 201);
  const codes = (await fresh.json()).recoveryCodes;
  assert.equal(codes.length, 8);
  const use = code => s.call('/api/auth/recover', { method: 'POST', body: { email: 'ada@example.com', recoveryCode: code } });
  assert.equal((await use(old[0])).status, 400, 'old codes stop working');
  assert.equal((await use(codes[0])).status, 200);
});
