import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import http from 'node:http';
import { createApp } from '../src/server.js';
import { PlaywrightBrowser, findChrome } from '../src/browser-pw.js';
import { BrowserFacade } from '../src/browser.js';

let exe = findChrome(process.env), args = '';
if (!exe) { try { const sp = (await import('@sparticuz/chromium')).default; exe = await sp.executablePath(); args = sp.args.join(' '); } catch { /* none */ } }
const skip = exe ? false : 'no Chrome/Edge/Chromium available (set XOFT_BROWSER_PATH)';

let fx, base, srv, appBase, ctx, cookie = '', dir, ws, uid, hits = [];
const PAGE = `<html><head><title>PW Fixture</title></head><body><h1 id="t">loading</h1><script>alert('hello');document.getElementById('t').textContent='JS rendered';fetch('/api/data').then(r=>r.json()).then(d=>document.body.insertAdjacentHTML('beforeend','<p id="d">'+d.msg+'</p>'));</script>
<a href="/second">Second page</a> <a href="/second" target="_blank">New tab link</a>
<button id="like" onclick="fetch('/track',{method:'POST',body:'x'})">Like</button> <button id="buy" onclick="fetch('/buy',{method:'POST',body:'item=1'}).then(()=>document.title='bought')">Buy now</button>
<form action="/login" method="post"><input name="user"><input type="password" name="pw"><button type="submit">Go</button></form>
<form action="/upload" method="post" enctype="multipart/form-data"><input type="file" name="doc" id="doc"><button type="submit">Send file</button></form>
<div style="height:3000px">tall</div><footer id="end">The end</footer></body></html>`;
before(async () => {
  fx = http.createServer((req, res) => { let b = Buffer.alloc(0); req.on('data', (d) => { b = Buffer.concat([b, d]); }); req.on('end', () => {
    const u = new URL(req.url, 'http://x'); if (req.method !== 'GET') hits.push({ path: u.pathname, method: req.method, body: b.toString('latin1') });
    if (u.pathname === '/api/data') { res.setHeader('content-type', 'application/json'); return res.end('{"msg":"hello from api"}'); }
    if (u.pathname === '/file.txt') { res.setHeader('content-type', 'text/plain'); return res.end('hello file'); }
    res.setHeader('content-type', 'text/html'); res.end(u.pathname === '/second' ? '<title>Second</title><body>Second page body</body>' : u.pathname === '/login' ? `<title>In</title><body>Welcome back ${new URLSearchParams(b.toString()).get('user')}</body>` : u.pathname === '/upload' ? '<title>Up</title><body>Uploaded</body>' : PAGE); }); });
  await new Promise((r) => fx.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${fx.address().port}`;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xp-')); ws = path.join(dir, 'workspace');
  ctx = createApp({ dataDir: dir, env: { XOFT_ALLOW_PRIVATE_FETCH: 'true', XOFT_RATE_LIMIT: '1000000', XOFT_BROWSER_ENGINE: exe ? 'playwright' : 'text', XOFT_BROWSER_PATH: exe || '', XOFT_BROWSER_ARGS: args }, approvalTimeoutMs: 5000 });
  await new Promise((r) => { srv = ctx.app.listen(0, '127.0.0.1', r); }); appBase = `http://127.0.0.1:${srv.address().port}`;
});
after(async () => { srv.close(); fx.close(); await ctx.close(); });
const call = async (m, u, b, h = {}) => { const r = await fetch(appBase + u, { method: m, headers: { 'content-type': 'application/json', 'x-requested-with': 'xoft', ...(cookie && { cookie }), ...h }, body: b && JSON.stringify(b) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; const t = await r.text(); try { return { status: r.status, json: JSON.parse(t), headers: r.headers }; } catch { return { status: r.status, json: t, headers: r.headers }; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, n = 300) => { for (let i = 0; i < n; i++) { const v = await fn(); if (v) return v; await sleep(25); } throw new Error('timeout'); };
const waitTask = (id) => until(async () => { const t = (await call('GET', '/api/tasks/' + id)).json; return ['done', 'failed', 'cancelled'].includes(t.status) && t; });
const start = async (input, agentId = 'browser') => (await call('POST', '/api/tasks', { input, agentId })).json.id;
const nextApproval = () => until(async () => { const a = (await call('GET', '/api/approvals')).json; return a.length && a[0]; });
const B = () => ctx.services.browser;

test('setup', { skip }, async () => { await call('POST', '/api/auth/setup', { username: 'o', password: 'correct-horse-9' }); uid = ctx.store.data.users[0].id; });
test('real browser: JavaScript runs, async fetch results appear, links/buttons/forms are numbered', { skip }, async () => {
  const s = await B().open(uid, base + '/');
  assert.equal(B().info().engine, 'playwright'); assert.match(s, /PW Fixture/); assert.match(s, /JS rendered/); assert.match(s, /hello from api/);
  assert.match(s, /\[1\] Second page → .*\/second/); assert.match(s, /Buttons:\n\s+\[1\] Like\n\s+\[2\] Buy now/); assert.match(s, /Forms:[\s\S]*POST .*\/login[\s\S]*fields: user\(text\), pw\(password\)/);
});
test('real browser: JS dialogs do not block, extract/inspect/read use the live DOM', { skip }, async () => {
  assert.match(await B().extract(uid, { selector: '#t' }), /JS rendered/); assert.match(await B().inspect(uid, { selector: 'button' }), /4 match/); assert.match(await B().read(uid, {}), /Page 1\/1[\s\S]*JS rendered/);
});
test('real browser: scrolling moves the viewport and reports position', { skip }, async () => {
  assert.match(await B().scroll(uid, { direction: 'bottom' }), /Scrolled to (\d{3,}|[1-9]\d*)\/\d+px/); assert.doesNotMatch(await B().scroll(uid, { direction: 'top' }), /to [1-9]\d*\//);
  const r = await B().scroll(uid, { direction: 'down', amount: 500 }); assert.match(r, /Scrolled to 500\//);
});
test('real browser: screenshots are real JPEGs, saved in the workspace and served only to the signed-in user', { skip }, async () => {
  const r = await (await B()).screenshot(uid, {}); const buf = fs.readFileSync(r.image); assert.equal(buf[0], 0xff); assert.equal(buf[1], 0xd8); assert.ok(buf.length > 3000); assert.match(r.rel, /^screenshots\/browser-\d+\.jpg$/);
  const ok = await call('GET', '/api/screenshots/' + path.basename(r.rel)); assert.equal(ok.status, 200); assert.equal(ok.headers.get('content-type'), 'image/jpeg');
  assert.equal((await call('GET', '/api/screenshots/..%2F..%2Fxoft-db.json')).status, 404);
  const anon = await fetch(appBase + '/api/screenshots/' + path.basename(r.rel)); assert.equal(anon.status, 401);
});
test('real browser: clicking a link navigates; target=_blank opens a second tab', { skip }, async () => {
  await B().closeAll(); await B().open(uid, base + '/'); const a = await B().click(uid, { link: 1 }); assert.match(a, /Second page body/);
  await B().open(uid, base + '/'); const b = await B().click(uid, { link: 2 }); assert.match(b, /Second page body/); assert.match(await B().tabs(uid), /t\d.*\n.*t\d/);
});
test('real browser: tab limit and download confinement', { skip }, async () => {
  await B().closeAll(); for (let i = 0; i < 5; i++) await B().open(uid, base + '/second'); await assert.rejects(B().open(uid, base + '/second'), /Tab limit/);
  assert.match(await B().download(uid, { url: base + '/file.txt', path: '../../evil.txt' }), /downloads\/evil\.txt/); assert.equal(fs.readFileSync(path.join(ws, 'downloads', 'evil.txt'), 'utf8'), 'hello file'); assert.equal(fs.existsSync(path.join(dir, 'evil.txt')), false);
});
test('mutation gate: a harmless button cannot make the page POST; a sensitive one needs approval and then can', { skip }, async () => {
  await B().closeAll(); await B().open(uid, base + '/'); hits = [];
  const like = await waitTask(await start('click button 1')); assert.equal(like.status, 'done'); await sleep(300); assert.equal(hits.length, 0, 'POST from a non-sensitive click must be blocked');
  const buy = await start('click button 2'); const ap = await nextApproval(); assert.equal(ap.tool, 'browser.click'); assert.match(ap.preview, /submits, buys, deletes/); await sleep(200); assert.equal(hits.length, 0);
  await call('POST', '/api/approvals/' + ap.id, { approve: true }); await waitTask(buy); await until(() => hits.length); assert.equal(hits[0].path, '/buy'); assert.match(hits[0].body, /item=1/);
  hits = []; const no = await start('click button 2'); const ap2 = await nextApproval(); await call('POST', '/api/approvals/' + ap2.id, { approve: false }); assert.match((await waitTask(no)).result, /not approve/); await sleep(300); assert.equal(hits.length, 0);
});
test('real browser: password forms need approval; typed values are submitted; sign-in works after approval', { skip }, async () => {
  await B().closeAll(); await B().open(uid, base + '/'); await B().type(uid, { selector: 'input[name=user]', value: 'ada' }); await B().type(uid, { selector: 'input[name=pw]', value: 'pw123' });
  assert.equal(await B().formIsSensitive(uid, { form: 1 }), true); hits = [];
  const id = await start('submit form 1'); const ap = await nextApproval(); assert.match(ap.preview, /Submit POST form to .*\/login/); assert.equal(hits.length, 0);
  await call('POST', '/api/approvals/' + ap.id, { approve: true }); assert.match((await waitTask(id)).result, /Welcome back ada/); assert.match(hits[0].body, /user=ada&pw=pw123/);
});
test('real browser: file upload always needs approval and sends the workspace file', { skip }, async () => {
  fs.mkdirSync(ws, { recursive: true }); fs.writeFileSync(path.join(ws, 'report.txt'), 'UPLOAD-ME-123'); await B().closeAll(); await B().open(uid, base + '/'); hits = [];
  const id = await start('upload report.txt to #doc'); const ap = await nextApproval(); assert.equal(ap.tool, 'browser.upload'); assert.match(ap.preview, /report\.txt/); await call('POST', '/api/approvals/' + ap.id, { approve: true }); assert.match((await waitTask(id)).result, /Attached report\.txt/);
  assert.equal(hits.length, 0, 'attaching must not submit'); const sid = await start('submit form 2'); const sap = await nextApproval(); await call('POST', '/api/approvals/' + sap.id, { approve: true }); await waitTask(sid);
  assert.match(hits[0].body, /filename="report\.txt"[\s\S]*UPLOAD-ME-123/);
  assert.match((await B().upload(uid, { selector: '#doc', path: '../../etc/passwd' }).catch((e) => e.message)), /outside workspace/);
});
test('request guard: private addresses and unapproved mutations are aborted, data: URLs pass', { skip }, async () => {
  const pw = new PlaywrightBrowser({ workspace: ws, allowPrivate: false, executablePath: exe }); const s = { mutations: false, hostOk: new Map() };
  const run = async (url, method = 'GET') => { let out = ''; await pw.guard(s, { request: () => ({ url: () => url, method: () => method }), continue: async () => { out = 'continue'; }, abort: async (r) => { out = 'abort:' + r; } }); return out; };
  assert.equal(await run('http://127.0.0.1:9/x'), 'abort:blockedbyclient'); assert.equal(await run('http://169.254.169.254/latest'), 'abort:blockedbyclient'); assert.equal(await run('http://[::1]/'), 'abort:blockedbyclient');
  assert.equal(await run('data:text/plain,hi'), 'continue'); assert.equal(await run('https://example.com/x', 'POST'), 'abort:blockedbyclient'); s.mutations = true; assert.equal(await run('http://127.0.0.1:9/x', 'POST'), 'abort:blockedbyclient');
  await assert.rejects(pw.open('x', base + '/'), /Blocked/); await pw.closeAll();
});
test('vision: a screenshot is attached to the next model request as an image', { skip }, async () => {
  await B().closeAll(); await B().open(uid, base + '/'); const seen = [];
  const mock = http.createServer((req, res) => { let b = ''; req.on('data', (d) => { b += d; }); req.on('end', () => { const j = JSON.parse(b); seen.push(j.messages); const last = j.messages.at(-1); const content = seen.length === 1 ? 'TOOL: {"name":"browser.screenshot","args":{}}' : 'I can see the PW Fixture page.'; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ choices: [{ message: { content } }] })); }); });
  await new Promise((r) => mock.listen(0, '127.0.0.1', r)); const pid = (await call('POST', '/api/providers', { type: 'openai', name: 'Mock', baseUrl: `http://127.0.0.1:${mock.address().port}/v1`, apiKey: 'k' })).json.id;
  const t = await waitTask(await start('What is on the screen?', 'browser')); mock.close(); await call('DELETE', '/api/providers/' + pid);
  assert.equal(t.status, 'done'); assert.match(t.result, /PW Fixture page/); assert.equal(seen.length, 2);
  const withImg = seen[1].at(-1); assert.ok(Array.isArray(withImg.content)); const img = withImg.content.find((c) => c.type === 'image_url'); assert.match(img.image_url.url, /^data:image\/jpeg;base64,\/9j\//); assert.equal(typeof seen[0].at(-1).content, 'string');
});
test('facade: falls back to the text engine when no real browser is available; strict mode errors clearly', async () => {
  const f = new BrowserFacade({ workspace: ws, env: { XOFT_BROWSER_PATH: '/nonexistent/chrome', XOFT_BROWSER_ENGINE: 'auto', PATH: '' } });
  if (!findChrome({})) { assert.equal((await f.pick()).engine, 'text'); assert.match(f.info().reason, /No Chrome|unavailable/); }
  const t = new BrowserFacade({ workspace: ws, env: { XOFT_BROWSER_ENGINE: 'text' } }); assert.equal((await t.pick()).engine, 'text'); await assert.rejects(t.screenshot('u'), /real-browser engine/);
  const strict = new BrowserFacade({ workspace: ws, env: { XOFT_BROWSER_ENGINE: 'playwright', XOFT_BROWSER_PATH: '/nonexistent/chrome', PATH: '' } }); if (!findChrome({})) await assert.rejects(strict.pick(), /No Chrome/);
});
test('browser can be closed and relaunched', { skip }, async () => { await B().closeAll(); assert.match(await B().open(uid, base + '/second'), /Second page body/); });
