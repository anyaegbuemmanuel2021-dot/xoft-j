import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import https from 'node:https';
import { execFileSync } from 'node:child_process';
import { createApp, listen } from '../src/server.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'xh-'));
async function boot(env = {}, dir = tmp()) {
  const ctx = createApp({ dataDir: dir, env: { XOFT_RATE_LIMIT: '100000', ...env } });
  const l = await listen(ctx.app, { PORT: '0', HOST: '127.0.0.1', ...env });
  return { ctx, dir, base: `http://127.0.0.1:${l.port}`, server: l.server, close: () => { l.server.close(); ctx.close(); } };
}
const post = (base, url, body, headers = {}) => fetch(base + url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-requested-with': 'xoft', ...headers }, body: JSON.stringify(body) });

test('first-run setup is refused from non-local addresses unless a setup token is configured', async () => {
  const a = await boot({ XOFT_TRUST_PROXY: 'true' });
  let r = await post(a.base, '/api/auth/setup', { username: 'o', password: 'correct-horse-9' }, { 'x-forwarded-for': '203.0.113.9' });
  assert.equal(r.status, 403); assert.match((await r.json()).error, /only allowed from the machine/); assert.equal(a.ctx.store.data.users.length, 0);
  r = await post(a.base, '/api/auth/setup', { username: 'o', password: 'correct-horse-9' }); assert.equal(r.status, 200); a.close();
  const b = await boot({ XOFT_TRUST_PROXY: 'true', XOFT_SETUP_TOKEN: 'tok-123456' });
  assert.equal((await (await fetch(b.base + '/api/status')).json()).setupTokenRequired, true);
  const remote = { 'x-forwarded-for': '203.0.113.9' };
  assert.equal((await post(b.base, '/api/auth/setup', { username: 'o', password: 'correct-horse-9', setupToken: 'wrong' }, remote)).status, 403);
  assert.equal((await post(b.base, '/api/auth/setup', { username: 'o', password: 'correct-horse-9', setupToken: 'tok-123456' }, remote)).status, 200); b.close();
});
test('repeated failed logins lock the account for a while, even for the right password', async () => {
  const a = await boot(); await post(a.base, '/api/auth/setup', { username: 'o', password: 'correct-horse-9' });
  for (let i = 0; i < 5; i++) assert.equal((await post(a.base, '/api/auth/login', { username: 'o', password: 'bad-bad-bad-1' })).status, 401);
  const r = await post(a.base, '/api/auth/login', { username: 'o', password: 'correct-horse-9' }); assert.equal(r.status, 429); assert.ok(+r.headers.get('retry-after') > 200);
  assert.equal((await post(a.base, '/api/auth/login', { username: 'someone-else', password: 'x' })).status, 401); a.close();
});
test('health endpoint is public and minimal', async () => { const a = await boot(); const j = await (await fetch(a.base + '/healthz')).json(); assert.equal(j.ok, true); assert.deepEqual(Object.keys(j).sort(), ['ok', 'uptime']); a.close(); });
test('daily rolling database backup is created and rotated', async () => {
  const a = await boot(); await post(a.base, '/api/auth/setup', { username: 'o', password: 'correct-horse-9' }); a.ctx.store.flush(); a.close();
  const bdir = path.join(a.dir, 'backups'); fs.mkdirSync(bdir, { recursive: true }); for (let d = 1; d <= 9; d++) fs.writeFileSync(path.join(bdir, `xoft-db-2020-01-0${d}.json`), '{}');
  const b = await boot({}, a.dir); const files = fs.readdirSync(bdir).filter((f) => f.startsWith('xoft-db-')); b.close();
  assert.equal(files.length, 7); assert.ok(files.includes(`xoft-db-${new Date().toISOString().slice(0, 10)}.json`));
});
test('built-in TLS works with a certificate and key', async () => {
  const d = tmp(); execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', path.join(d, 'k.pem'), '-out', path.join(d, 'c.pem'), '-subj', '/CN=localhost', '-days', '1'], { stdio: 'ignore' });
  const ctx = createApp({ dataDir: tmp(), env: {} }); const l = await listen(ctx.app, { PORT: '0', HOST: '127.0.0.1', XOFT_TLS_CERT: path.join(d, 'c.pem'), XOFT_TLS_KEY: path.join(d, 'k.pem') });
  assert.equal(l.tls, true);
  const body = await new Promise((res, rej) => https.get({ host: '127.0.0.1', port: l.port, path: '/healthz', rejectUnauthorized: false }, (r) => { let t = ''; r.on('data', (x) => { t += x; }); r.on('end', () => res(t)); }).on('error', rej));
  assert.equal(JSON.parse(body).ok, true); l.server.close(); ctx.close();
});
test('a busy port gives a clear startup error', async () => {
  const a = await boot(); await assert.rejects(listen(a.ctx.app, { PORT: String(a.server.address().port), HOST: '127.0.0.1' }), /EADDRINUSE/); a.close();
});

test('a damaged database is replaced by the newest readable daily backup; the damaged file is kept', async () => {
  const a = await boot(); await post(a.base, '/api/auth/setup', { username: 'o', password: 'correct-horse-9' }); a.ctx.store.flush(); a.close();
  const b1 = await boot({}, a.dir); b1.close(); // creates today's backup
  fs.writeFileSync(path.join(a.dir, 'xoft-db.json'), '{"users": [ truncated');
  const origErr = console.error; let msg = ''; console.error = (m) => { msg += m; }; let c; try { c = await boot({}, a.dir); } finally { console.error = origErr; }
  assert.match(msg, /restored from backups\/xoft-db-/); assert.equal(c.ctx.store.data.users.length, 1); assert.ok(fs.readdirSync(a.dir).some((f) => f.startsWith('xoft-db.json.corrupt-'))); c.close();
  const d = tmp(); fs.writeFileSync(path.join(d, 'xoft-db.json'), 'garbage'); console.error = () => {}; let e; try { e = await boot({}, d); } finally { console.error = origErr; } assert.equal(e.ctx.store.data.users.length, 0); e.close();
});
test('changing XOFT_SECRET does not crash: the provider is skipped with a clear reason and others still work', async () => {
  const dir = tmp(); const a = createApp({ dataDir: dir, env: { XOFT_SECRET: 'first-secret-first-secret' } }); const p = a.orch.brain.add({ type: 'openai', name: 'Locked', baseUrl: 'http://127.0.0.1:9/v1', apiKey: 'sk-1' }); a.store.flush(); a.close();
  const b = createApp({ dataDir: dir, env: { XOFT_SECRET: 'different-secret-different' } }); const r = await b.orch.brain.complete([{ role: 'user', content: 'calculate 2+2' }]); assert.equal(r.provider, 'XOFT Offline'); assert.ok(r.fallbackErrors.some((e) => /cannot be decrypted/.test(e)));
  const t = await b.orch.brain.test(p.id); assert.equal(t.ok, false); assert.match(t.error, /cannot be decrypted/); b.close();
});
test('TLS deployments get Secure cookies and HSTS; plain HTTP does not claim HSTS', async () => {
  const a = await boot({ XOFT_TLS_CERT: '/x/cert.pem' }); const r = await post(a.base, '/api/auth/setup', { username: 'o', password: 'correct-horse-9' }); assert.match(r.headers.get('set-cookie'), /; Secure/); assert.match(r.headers.get('strict-transport-security'), /max-age=31536000/); a.close();
  const b = await boot(); const r2 = await post(b.base, '/api/auth/setup', { username: 'o', password: 'correct-horse-9' }); assert.doesNotMatch(r2.headers.get('set-cookie'), /Secure/); assert.equal(r2.headers.get('strict-transport-security'), null); assert.match(r2.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/); b.close();
});
test('malformed, oversized and odd requests get clean errors, never stack traces or crashes', async () => {
  const a = await boot(); await post(a.base, '/api/auth/setup', { username: 'o', password: 'correct-horse-9' }); const login = await post(a.base, '/api/auth/login', { username: 'o', password: 'correct-horse-9' }); const cookie = login.headers.get('set-cookie').split(';')[0]; const h = { cookie, 'x-requested-with': 'xoft', 'content-type': 'application/json' };
  let r = await fetch(a.base + '/api/memory', { method: 'POST', headers: h, body: '{not json' }); assert.equal(r.status, 400); assert.doesNotMatch(await r.text(), /\s+at\s+\S+\s+\(/);
  r = await fetch(a.base + '/api/memory', { method: 'POST', headers: h, body: JSON.stringify({ text: 'x'.repeat(3 * 1024 * 1024) }) }); assert.equal(r.status, 413);
  r = await fetch(a.base + '/api/memory', { method: 'POST', headers: h, body: JSON.stringify({ text: { a: 1 } }) }); assert.ok(r.status >= 400 && r.status < 500);
  r = await fetch(a.base + '/api/nope', { headers: h }); assert.equal(r.status, 404); assert.equal((await r.json()).error, 'Not found');
  for (const u of ['/..%2f..%2fetc%2fpasswd', '/%2e%2e/%2e%2e/package.json', '/.env', '/../src/server.js', '/data/xoft-db.json', '/src/server.js']) { const x = await fetch(a.base + u), t = await x.text(); assert.ok([400, 403, 404].includes(x.status), `${u} -> ${x.status}`); assert.doesNotMatch(t, /XOFT_SECRET|createApp|passHash/, u); }
  assert.equal((await fetch(a.base + '/api/memory', { method: 'DELETE', headers: h })).status, 404); assert.equal((await fetch(a.base + '/healthz')).status, 200); a.close();
});
test('30 parallel tasks finish, none is lost, and the database stays valid JSON after a reload', async () => {
  const a = await boot(); await post(a.base, '/api/auth/setup', { username: 'o', password: 'correct-horse-9' }); const cookie = (await post(a.base, '/api/auth/login', { username: 'o', password: 'correct-horse-9' })).headers.get('set-cookie').split(';')[0]; const h = { cookie, 'x-requested-with': 'xoft', 'content-type': 'application/json' };
  const ids = await Promise.all(Array.from({ length: 30 }, (_, i) => fetch(a.base + '/api/tasks', { method: 'POST', headers: h, body: JSON.stringify({ input: `calculate ${i}+1` }) }).then((r) => r.json()).then((j) => j.id)));
  assert.equal(new Set(ids).size, 30);
  for (let n = 0; n < 200; n++) { const t = await (await fetch(a.base + '/api/tasks', { headers: h })).json(); if (t.filter((x) => x.status === 'done').length === 30) break; await new Promise((r) => setTimeout(r, 50)); }
  const t = await (await fetch(a.base + '/api/tasks', { headers: h })).json(); assert.equal(t.filter((x) => x.status === 'done').length, 30); for (let i = 0; i < 30; i++) assert.ok(t.some((x) => x.result?.includes(String(i + 1))), 'result ' + (i + 1));
  a.ctx.store.flush(); JSON.parse(fs.readFileSync(path.join(a.dir, 'xoft-db.json'), 'utf8')); a.close();
});
