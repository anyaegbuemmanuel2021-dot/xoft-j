import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import http from 'node:http';
import { spawn } from 'node:child_process';
import { createApp } from '../src/server.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const exec = (args, env = {}) => new Promise((res) => { const c = spawn(process.execPath, args, { env: { ...process.env, ...env } }); let stdout = '', stderr = ''; c.stdout.on('data', (d) => { stdout += d; }); c.stderr.on('data', (d) => { stderr += d; }); c.on('close', (status) => res({ status, stdout, stderr })); });
let servers = [], ctx, dir, srv, base, cookie = '', uid;
const log = { gemini: [], openai: [], openaiB: [], ollama: [], brave: [], tg: [], ntfy: [] };
let mode = {}; // per-server behaviour switches
const mk = (handler) => { const s = http.createServer((req, res) => { const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => handler(req, res, Buffer.concat(c).toString())); }); servers.push(s); return new Promise((r) => s.listen(0, '127.0.0.1', () => r(s))); };
const json = (res, obj, status = 200, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(obj)); };
let P = {};
before(async () => {
  P.gemini = await mk((req, res, body) => { log.gemini.push({ url: req.url, key: req.headers['x-goog-api-key'], body: JSON.parse(body || '{}') }); if (mode.gemini === 500) return json(res, { error: 'x' }, 500); json(res, { candidates: [{ content: { parts: [{ text: 'gemini says hi' }] } }] }); });
  const oa = (name) => (req, res, body) => { const j = JSON.parse(body || '{}'); log[name].push({ url: req.url, auth: req.headers.authorization, body: j }); const m = mode[name]; if (m === 'hang') return; if (m === 401) return json(res, { error: 'bad key' }, 401); if (m === 500) return json(res, { error: 'down' }, 500);
    if (m === '429once' && log[name].length === 1) return json(res, { error: 'slow down' }, 429, { 'retry-after': '0' }); if (m === 'garbled') { res.writeHead(200); return res.end('<html>not json'); } if (m === 'empty') return json(res, { choices: [{ message: { content: '' } }] });
    json(res, { choices: [{ message: { content: `${name} reply` } }] }); };
  P.openai = await mk(oa('openai')); P.openaiB = await mk(oa('openaiB'));
  P.ollama = await mk((req, res, body) => { log.ollama.push({ url: req.url, body: JSON.parse(body || '{}') }); json(res, { message: { role: 'assistant', content: 'ollama reply' } }); });
  P.brave = await mk((req, res) => { log.brave.push({ url: req.url, token: req.headers['x-subscription-token'] }); if (req.headers['x-subscription-token'] !== 'brave-key') return json(res, {}, 401); json(res, { web: { results: [{ title: 'Brave <b>result</b>', url: 'https://r.example', description: 'desc <i>x</i>' }] } }); });
  P.tg = await mk((req, res, body) => { log.tg.push({ url: req.url, body: JSON.parse(body || '{}') }); json(res, { ok: true }); });
  P.ntfy = await mk((req, res, body) => { log.ntfy.push({ url: req.url, method: req.method, body }); res.end('ok'); });
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xpv-')); ctx = createApp({ dataDir: dir, env: { XOFT_RATE_LIMIT: '1000000', XOFT_BROWSER_ENGINE: 'text' } });
  await new Promise((r) => { srv = ctx.app.listen(0, '127.0.0.1', r); }); base = `http://127.0.0.1:${srv.address().port}`;
});
after(async () => { for (const s of [...servers, srv]) { s.closeAllConnections?.(); s.close(); } await ctx.close(); });
const url = (k) => `http://127.0.0.1:${P[k].address().port}`;
const call = async (m, u, b) => { const r = await fetch(base + u, { method: m, headers: { 'content-type': 'application/json', 'x-requested-with': 'xoft', ...(cookie && { cookie }) }, body: b && JSON.stringify(b) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; const t = await r.text(); try { return { status: r.status, json: JSON.parse(t) }; } catch { return { status: r.status, json: t }; } };
const brain = () => ctx.orch.brain;
const reset = () => { for (const k of Object.keys(log)) log[k].length = 0; mode = {}; for (const p of ctx.store.data.providers.slice()) brain().remove(p.id); ctx.store.data.usage = {}; ctx.store.data.health = {}; };
const SYS = [{ role: 'system', content: 'Be brief.' }, { role: 'user', content: 'hello' }, { role: 'assistant', content: 'earlier' }, { role: 'user', content: 'now' }];

test('setup', async () => { await call('POST', '/api/auth/setup', { username: 'o', password: 'correct-horse-9' }); uid = ctx.store.data.users[0].id; });
test('Gemini: documented request shape (key header, roles, system_instruction, vision) and response parsing', async () => {
  reset(); brain().add({ type: 'gemini', name: 'G', baseUrl: url('gemini'), model: 'gemini-2.0-flash', apiKey: 'gk-123' });
  const img = path.join(dir, 'p.png'); fs.writeFileSync(img, Buffer.from('iVBORw0KGgo=', 'base64'));
  const r = await brain().complete([...SYS.slice(0, 3), { role: 'user', content: 'see', images: [img] }]); assert.equal(r.text, 'gemini says hi'); assert.equal(r.provider, 'G');
  const q = log.gemini[0]; assert.equal(q.url, '/v1beta/models/gemini-2.0-flash:generateContent'); assert.equal(q.key, 'gk-123'); assert.deepEqual(q.body.system_instruction, { parts: [{ text: 'Be brief.' }] });
  assert.deepEqual(q.body.contents.map((c) => c.role), ['user', 'model', 'user']); assert.equal(q.body.contents[2].parts[1].inlineData.mimeType, 'image/png'); assert.equal(q.body.contents[2].parts[1].inlineData.data, 'iVBORw0KGgo=');
  assert.equal(JSON.stringify(q).includes('Authorization'), false);
});
test('OpenAI-compatible: bearer auth, model, message roles, vision content array', async () => {
  reset(); brain().add({ type: 'openai', name: 'O', baseUrl: url('openai') + '/v1', model: 'gpt-test', apiKey: 'sk-abc' }); const img = path.join(dir, 'p.jpg'); fs.writeFileSync(img, Buffer.from('/9j/4AAQ', 'base64'));
  const r = await brain().complete([...SYS, { role: 'user', content: 'look', images: [img] }]); assert.equal(r.text, 'openai reply'); const q = log.openai[0];
  assert.equal(q.url, '/v1/chat/completions'); assert.equal(q.auth, 'Bearer sk-abc'); assert.equal(q.body.model, 'gpt-test'); assert.deepEqual(q.body.messages.slice(0, 4).map((m) => m.role), ['system', 'user', 'assistant', 'user']); assert.equal(typeof q.body.messages[0].content, 'string');
  const last = q.body.messages.at(-1).content; assert.equal(last[0].type, 'text'); assert.match(last[1].image_url.url, /^data:image\/jpeg;base64,\/9j\/4AAQ$/);
});
test('OpenAI-compatible without a key (local servers) sends no Authorization header', async () => { reset(); brain().add({ type: 'openai', name: 'Local', baseUrl: url('openai') + '/v1', model: 'm' }); await brain().complete(SYS); assert.equal(log.openai[0].auth, undefined); });
test('Ollama: /api/chat with stream=false and base64 images', async () => {
  reset(); brain().add({ type: 'ollama', name: 'Ol', baseUrl: url('ollama'), model: 'llama3.2' }); const img = path.join(dir, 'p.png'); await brain().complete([{ role: 'user', content: 'x', images: [img] }, SYS[3]]);
  const q = log.ollama[0]; assert.equal(q.url, '/api/chat'); assert.equal(q.body.stream, false); assert.equal(q.body.model, 'llama3.2'); assert.deepEqual(q.body.messages[0].images, ['iVBORw0KGgo=']); assert.equal(q.body.messages[1].images, undefined);
});
test('rate limit (429 + Retry-After) is retried and then succeeds on the same provider', async () => {
  reset(); mode.openai = '429once'; const p = brain().add({ type: 'openai', name: 'A', baseUrl: url('openai') + '/v1', apiKey: 'k' }); const r = await brain().complete(SYS); assert.equal(r.text, 'openai reply'); assert.equal(log.openai.length, 2);
  const u = brain().list().find((x) => x.id === p.id); assert.equal(u.usage.requests, 2); assert.equal(u.usage.errors, 1); assert.equal(u.health.ok, true);
});
test('outage (5xx) on the default provider falls back to the next by priority; health and usage are tracked', async () => {
  reset(); mode.openai = 500; const a = brain().add({ type: 'openai', name: 'Primary', baseUrl: url('openai') + '/v1', apiKey: 'k1' }), b = brain().add({ type: 'openai', name: 'Backup', baseUrl: url('openaiB') + '/v1', apiKey: 'k2' });
  const r = await brain().complete(SYS); assert.equal(r.text, 'openaiB reply'); assert.equal(r.provider, 'Backup'); assert.equal(log.openai.length, 2, 'two attempts then fallback');
  const list = brain().list(); assert.equal(list.find((x) => x.id === a.id).health.ok, false); assert.equal(list.find((x) => x.id === b.id).health.ok, true); assert.ok(list.find((x) => x.id === a.id).usage.errors >= 2);
});
test('auth failure (401) is not retried and falls through; the key never appears in health/error text', async () => {
  reset(); mode.openai = 401; const a = brain().add({ type: 'openai', name: 'BadKey', baseUrl: url('openai') + '/v1', apiKey: 'sk-SUPERSECRET' }); brain().add({ type: 'openai', name: 'Good', baseUrl: url('openaiB') + '/v1', apiKey: 'k' });
  const r = await brain().complete(SYS); assert.equal(r.provider, 'Good'); assert.equal(log.openai.length, 1); const st = JSON.stringify(brain().list()) + JSON.stringify(ctx.store.data.health); assert.equal(st.includes('SUPERSECRET'), false); assert.ok(a.id);
});
test('timeouts, garbled bodies and empty completions all trigger fallback', async () => {
  for (const m of ['hang', 'garbled', 'empty']) { reset(); mode.openai = m; brain().add({ type: 'openai', name: 'Flaky', baseUrl: url('openai') + '/v1', apiKey: 'k' }); brain().add({ type: 'openai', name: 'Solid', baseUrl: url('openaiB') + '/v1', apiKey: 'k' }); const r = await brain().complete(SYS, { timeoutMs: 400, attempts: 1 }); assert.equal(r.provider, 'Solid', m); }
});
test('every provider failing yields the offline engine plus the reasons (never a crash)', async () => {
  reset(); mode.openai = 500; brain().add({ type: 'openai', name: 'Only', baseUrl: url('openai') + '/v1', apiKey: 'k' }); brain().add({ type: 'gemini', name: 'NoKey', baseUrl: url('gemini') });
  const r = await brain().complete([{ role: 'user', content: 'calculate 2+2' }], { attempts: 1 }); assert.equal(r.provider, 'XOFT Offline'); assert.match(r.text, /math\.calc/); assert.ok(r.fallbackErrors.some((e) => /Only: Provider HTTP 500/.test(e)) && r.fallbackErrors.some((e) => /NoKey: no API key/.test(e)));
});
test('disabled providers are skipped; default and explicit selection control the order', async () => {
  reset(); const a = brain().add({ type: 'openai', name: 'A', baseUrl: url('openai') + '/v1', apiKey: 'k' }), b = brain().add({ type: 'openai', name: 'B', baseUrl: url('openaiB') + '/v1', apiKey: 'k' });
  assert.equal((await brain().complete(SYS)).provider, 'A'); brain().update(b.id, { isDefault: true }); assert.equal((await brain().complete(SYS)).provider, 'B'); assert.equal((await brain().complete(SYS, { providerId: a.id })).provider, 'A');
  brain().update(a.id, { enabled: false }); brain().update(b.id, { enabled: false }); assert.equal((await brain().complete([{ role: 'user', content: 'what time is it' }])).provider, 'XOFT Offline');
});
test('provider test endpoint reports success and failure without leaking keys', async () => {
  reset(); mode.openai = 401; const bad = (await call('POST', '/api/providers', { type: 'openai', name: 'X', baseUrl: url('openai') + '/v1', apiKey: 'sk-LEAKCHECK' })).json; const r = (await call('POST', `/api/providers/${bad.id}/test`)).json; assert.equal(r.ok, false); assert.equal(JSON.stringify(r).includes('LEAKCHECK'), false);
  mode.openai = null; assert.equal((await call('POST', `/api/providers/${bad.id}/test`)).json.ok, true);
});
test('provider settings are validated (types, URLs, ranges)', async () => {
  reset(); const p = brain().add({ type: 'openai', name: 'V', baseUrl: url('openai') + '/v1', apiKey: 'k' });
  for (const [patch, re] of [[{ baseUrl: 'file:///etc/passwd' }, /http\(s\)/], [{ baseUrl: { x: 1 } }, /http\(s\)/], [{ name: { a: 1 } }, /Name must/], [{ model: '' }, /Model must/], [{ priority: -1 }, /priority/], [{ priority: 'abc' }, /priority/], [{ apiKey: { a: 1 } }, /apiKey must/]]) assert.equal((await call('PUT', '/api/providers/' + p.id, patch)).status, 400, JSON.stringify(patch));
  assert.equal((await call('POST', '/api/providers', { type: 'openai', baseUrl: 'javascript:alert(1)' })).status, 400); assert.equal((await call('POST', '/api/providers', { type: 'nope' })).status, 400); assert.equal((await call('POST', '/api/providers', { type: 'openai', name: ['x'] })).status, 400);
  assert.equal((await call('PUT', '/api/providers/' + p.id, { name: 'Renamed', priority: 3, enabled: false })).status, 200); assert.equal(brain().list().find((x) => x.id === p.id).name, 'Renamed');
});
test('Brave Search: endpoint, token header, query and result cleaning; 401 surfaces clearly', async () => {
  reset(); const i = (await call('POST', '/api/integrations', { type: 'brave', config: { apiKey: 'brave-key', endpoint: url('brave') } })).json; const out = await ctx.services.integrations.search(uid, 'cats & dogs', 3);
  assert.match(out, /Brave result\n\s+https:\/\/r\.example\n\s+desc x/); const q = new URL(log.brave[0].url, 'http://x'); assert.equal(q.pathname, '/res/v1/web/search'); assert.equal(q.searchParams.get('q'), 'cats & dogs'); assert.equal(q.searchParams.get('count'), '3'); assert.equal(log.brave[0].token, 'brave-key');
  await call('DELETE', '/api/integrations/' + i.id); const bad = (await call('POST', '/api/integrations', { type: 'brave', config: { apiKey: 'wrong', endpoint: url('brave') } })).json; assert.match((await call('POST', `/api/integrations/${bad.id}/test`)).json.error, /HTTP 401/); await call('DELETE', '/api/integrations/' + bad.id);
});
test('Telegram: sendMessage path/body; ntfy: POST topic with text body', async () => {
  reset(); await call('POST', '/api/integrations', { type: 'telegram', config: { botToken: '123:ABC', chatId: '42', apiBase: url('tg') } }); await ctx.services.integrations.notify(uid, 'hello tg');
  assert.equal(log.tg[0].url, '/bot123:ABC/sendMessage'); assert.deepEqual(log.tg[0].body, { chat_id: '42', text: 'hello tg' });
  for (const i of (await call('GET', '/api/integrations')).json.items) await call('DELETE', '/api/integrations/' + i.id); await call('POST', '/api/integrations', { type: 'ntfy', config: { baseUrl: url('ntfy'), topic: 'my topic' } }); await ctx.services.integrations.notify(uid, 'hello ntfy');
  assert.equal(log.ntfy[0].url, '/my%20topic'); assert.equal(log.ntfy[0].method, 'POST'); assert.equal(log.ntfy[0].body, 'hello ntfy');
  ctx.store.flush(); assert.equal(fs.readFileSync(path.join(dir, 'xoft-db.json'), 'utf8').includes('123:ABC'), false);
});
test('live-check script reports OK/FAIL per configured service and exits non-zero on failure', async () => {
  reset(); brain().add({ type: 'openai', name: 'GoodOne', baseUrl: url('openai') + '/v1', apiKey: 'k' }); ctx.store.flush();
  const run = (extra = []) => exec(['scripts/live-check.mjs', '--data', dir, ...extra], { XOFT_BROWSER_ENGINE: 'text' });
  let r = await run(); assert.equal(r.status, 0, r.stdout + r.stderr); assert.match(r.stdout, /\[ OK \] AI provider\s+GoodOne \(openai/); assert.match(r.stdout, /Code sandbox/);
  brain().add({ type: 'openai', name: 'BadOne', baseUrl: 'http://127.0.0.1:9/v1', apiKey: 'k' }); ctx.store.flush(); r = await run(); assert.equal(r.status, 1); assert.match(r.stdout, /\[FAIL\] AI provider\s+BadOne/); assert.match(r.stdout, /1 check\(s\) failed/);
  const j = JSON.parse((await run(['--json'])).stdout); assert.ok(j.some((x) => x.name.startsWith('BadOne') && !x.ok)); assert.equal(JSON.stringify(j).includes('"k"'), false);
  assert.equal((await exec(['scripts/live-check.mjs', '--data', path.join(dir, 'nope')])).status, 2);
});
