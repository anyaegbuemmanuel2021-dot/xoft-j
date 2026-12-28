import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { spawn, execFileSync, spawnSync } from 'node:child_process';
import { Desktop, toSendKeys, toXdotoolKey } from '../src/desktop.js';
import { createApp } from '../src/server.js';

const have = (c) => spawnSync('which', [c]).status === 0;
const canX = process.platform === 'linux' && have('Xvfb') && have('xdotool') && have('import') && have('convert') && have('python3') && spawnSync('python3', ['-c', 'import tkinter']).status === 0;
const skip = canX ? false : 'needs Linux with Xvfb, xdotool, ImageMagick and python3-tk';
// pick a free X display number, clearing a lock left behind by a process that no longer exists
function freeDisplay() {
  for (let n = 90; n < 130; n++) {
    const lock = `/tmp/.X${n}-lock`;
    if (fs.existsSync(lock)) { let alive = false; try { process.kill(parseInt(fs.readFileSync(lock, 'utf8')), 0); alive = true; } catch { /* stale */ } if (alive) continue; fs.rmSync(lock, { force: true }); fs.rmSync(`/tmp/.X11-unix/X${n}`, { force: true }); }
    return ':' + n;
  }
  throw new Error('no free X display');
}
const DISPLAY = canX ? freeDisplay() : ':97';
let xvfb, tk, dir, ws, log, dt, srv, base, ctx, cookie = '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const events = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : []);
const until = async (fn, n = 200) => { for (let i = 0; i < n; i++) { const v = await fn(); if (v) return v; await sleep(25); } throw new Error('timeout'); };
const x = (...a) => execFileSync('xdotool', a, { env: { ...process.env, DISPLAY }, encoding: 'utf8' });
const TK = `import tkinter as tk, sys
log=sys.argv[1]
def w(s): open(log,'a').write(s+'\\n')
r=tk.Tk(); r.title('XOFT Test Window'); r.overrideredirect(True); r.geometry('400x300+100+100'); r.configure(bg='#ff0000')
v=tk.StringVar(); e=tk.Entry(r,textvariable=v); e.place(x=20,y=20,width=360,height=30)
v.trace_add('write', lambda *a: w('text='+v.get()))
b=tk.Button(r,text='OK',command=lambda: w('clicked')); b.place(x=150,y=150,width=100,height=40)
r.bind_all('<Double-Button-1>', lambda ev: w('double')); r.bind_all('<Button-3>', lambda ev: w('right')); r.bind_all('<Button-5>', lambda ev: w('scroll_down')); r.bind_all('<Button-4>', lambda ev: w('scroll_up'))
r.bind_all('<Control-s>', lambda ev: w('ctrl+s')); r.bind_all('<Return>', lambda ev: w('return'))
r.update(); w('ready'); r.mainloop()
`;
before(async () => {
  if (!canX) return;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xd-')); ws = path.join(dir, 'workspace'); fs.mkdirSync(ws, { recursive: true }); log = path.join(dir, 'events.log');
  xvfb = spawn('Xvfb', [DISPLAY, '-screen', '0', '1024x768x24', '-nolisten', 'tcp'], { stdio: 'ignore' });
  await until(() => { try { x('getdisplaygeometry'); return true; } catch { return false; } }, 200);
  fs.writeFileSync(path.join(dir, 'app.py'), TK); tk = spawn('python3', [path.join(dir, 'app.py'), log], { env: { ...process.env, DISPLAY }, stdio: 'ignore' });
  await until(() => events().includes('ready'), 200); await sleep(300);
  dt = new Desktop({ workspace: ws, env: { DISPLAY } });
  ctx = createApp({ dataDir: dir, env: { DISPLAY, XOFT_RATE_LIMIT: '1000000', XOFT_BROWSER_ENGINE: 'text' }, approvalTimeoutMs: 5000 });
  await new Promise((r) => { srv = ctx.app.listen(0, '127.0.0.1', r); }); base = `http://127.0.0.1:${srv.address().port}`;
});
after(async () => { tk?.kill('SIGKILL'); xvfb?.kill('SIGKILL'); if (canX) { await sleep(150); fs.rmSync(`/tmp/.X${DISPLAY.slice(1)}-lock`, { force: true }); fs.rmSync(`/tmp/.X11-unix/X${DISPLAY.slice(1)}`, { force: true }); } srv?.close(); await ctx?.close(); });

test('Windows SendKeys and X11 key translation', () => {
  assert.equal(toSendKeys('ctrl+s'), '^s'); assert.equal(toSendKeys('alt+f4'), '%{F4}'); assert.equal(toSendKeys('ctrl+shift+s'), '^+s'); assert.equal(toSendKeys('enter'), '{ENTER}'); assert.equal(toSendKeys('('), '{(}'); assert.equal(toSendKeys('pagedown'), '{PGDN}');
  assert.throws(() => toSendKeys('win+r'), /Unsupported modifier/); assert.throws(() => toSendKeys('ctrl+nope'), /Unknown key/);
  assert.equal(toXdotoolKey('enter'), 'Return'); assert.equal(toXdotoolKey('Ctrl+Shift+T'), 'ctrl+shift+T'); assert.equal(toXdotoolKey('alt+F4'), 'alt+F4'); assert.throws(() => toXdotoolKey('ctrl+;rm'), /Unknown key/);
});
test('backend detection reports the X11 session', { skip }, async () => { const b = await dt.backend(); assert.equal(b.ok, true); assert.equal(b.name, 'x11'); assert.deepEqual(await dt.size(), { w: 1024, h: 768 }); });
test('without a display the desktop reports a clear reason instead of crashing', async () => {
  if (process.platform !== 'linux') return; const d = new Desktop({ workspace: os.tmpdir(), env: { PATH: process.env.PATH } }); const b = await d.backend(); assert.equal(b.ok, false); assert.match(b.reason, /No X11 display|xdotool/); await assert.rejects(d.mouse({ x: 1, y: 1 }), /No X11 display|xdotool/);
});
test('screenshot captures the real screen (red test window pixel)', { skip }, async () => {
  const r = await dt.screenshot(); const buf = fs.readFileSync(r.image); assert.equal(buf[0], 0xff); assert.equal(buf[1], 0xd8); assert.match(r.text, /Screen is 1024x768/);
  const px = execFileSync('convert', [r.image, '-format', '%[pixel:p{150,150}]', 'info:'], { encoding: 'utf8' }); const [R, G, B] = px.match(/\d+/g).map(Number); assert.ok(R > 190 && G < 70 && B < 70, px);
});
test('mouse move/click/double/right/scroll/drag produce real input events', { skip }, async () => {
  await dt.mouse({ action: 'move', x: 300, y: 270 }); assert.match(x('getmouselocation'), /x:300 y:270/);
  await dt.mouse({ action: 'click', x: 300, y: 270 }); await until(() => events().includes('clicked'));
  await dt.mouse({ action: 'double', x: 120, y: 330 }); await until(() => events().includes('double'));
  await dt.mouse({ action: 'right', x: 120, y: 330 }); await until(() => events().includes('right'));
  await dt.mouse({ action: 'scroll_down', x: 120, y: 330, amount: 2 }); await until(() => events().includes('scroll_down')); await dt.mouse({ action: 'scroll_up', x: 120, y: 330 }); await until(() => events().includes('scroll_up'));
  await dt.mouse({ action: 'drag', x: 200, y: 200, toX: 250, toY: 260 }); assert.match(x('getmouselocation'), /x:250 y:260/);
});
test('keyboard: typing into the focused field and key combinations work (incl. quotes and spaces)', { skip }, async () => {
  await dt.mouse({ action: 'click', x: 300, y: 135 }); await dt.type(`hello "world" 123`); await until(() => events().some((e) => e === 'text=hello "world" 123'));
  await dt.key('ctrl+s'); await until(() => events().includes('ctrl+s')); await dt.key('enter'); await until(() => events().includes('return'));
});
test('window titles are listed', { skip }, async () => { assert.match(await dt.windows(), /XOFT Test Window/); });
test('inputs are validated: bounds, actions, text length, key names, injection attempts', { skip }, async () => {
  await assert.rejects(dt.mouse({ action: 'click', x: 5000, y: 5 }), /x must be between 0 and 1023/); await assert.rejects(dt.mouse({ action: 'click', x: 5, y: -1 }), /y must be between/); await assert.rejects(dt.mouse({ action: 'explode', x: 1, y: 1 }), /action must be/);
  await assert.rejects(dt.type('x'.repeat(501)), /1 to 500/); await assert.rejects(dt.type(''), /1 to 500/); await assert.rejects(dt.key('ctrl+s; rm -rf /'), /Unknown key/);
  const before = events().length; await dt.type('$(touch /tmp/pwned) `id` ; echo'); await sleep(200); assert.equal(fs.existsSync('/tmp/pwned'), false);
});

// ----- orchestration: gating, grants, kill switch -----
const call = async (m, u, b, h = {}) => { const r = await fetch(base + u, { method: m, headers: { 'content-type': 'application/json', 'x-requested-with': 'xoft', ...(cookie && { cookie }), ...h }, body: b && JSON.stringify(b) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; const t = await r.text(); try { return { status: r.status, json: JSON.parse(t) }; } catch { return { status: r.status, json: t }; } };
const waitTask = (id) => until(async () => { const t = (await call('GET', '/api/tasks/' + id)).json; return ['done', 'failed', 'cancelled'].includes(t.status) && t; });
const start = async (input, extra = {}) => (await call('POST', '/api/tasks', { input, agentId: 'computer', ...extra })).json.id;
const nextApproval = () => until(async () => { const a = (await call('GET', '/api/approvals')).json; return a.length && a[0]; });
const clicks = () => events().filter((e) => e === 'clicked').length;

test('desktop tools always ask, and are refused entirely while the owner has not enabled control', { skip }, async () => {
  await call('POST', '/api/auth/setup', { username: 'o', password: 'correct-horse-9' });
  const id = await start('desktop screenshot'); const ap = await nextApproval(); assert.equal(ap.tool, 'computer.screenshot'); assert.match(ap.preview, /entire screen/); await call('POST', '/api/approvals/' + ap.id, { approve: true });
  assert.match((await waitTask(id)).result, /Desktop control is turned off/);
});
test('with control enabled: approved screenshot works, a denied click does nothing', { skip }, async () => {
  assert.equal((await call('PUT', '/api/ui', { computer: { control: { enabled: true } } })).status, 200);
  const id = await start('desktop screenshot'); const ap = await nextApproval(); await call('POST', '/api/approvals/' + ap.id, { approve: true }); assert.match((await waitTask(id)).result, /Saved screenshots\/desktop-\d+\.jpg/);
  const n = clicks(); const cid = await start('click at 300 270'); const cap = await nextApproval(); assert.match(cap.preview, /Mouse click at \(300, 270\)/); await call('POST', '/api/approvals/' + cap.id, { approve: false }); assert.match((await waitTask(cid)).result, /not approve/); await sleep(300); assert.equal(clicks(), n);
});
test('time-boxed grant: one approval covers following actions until it is revoked with the stop button', { skip }, async () => {
  const n = clicks(); const a = await start('click at 300 270'); const ap = await nextApproval(); await call('POST', '/api/approvals/' + ap.id, { approve: true, grantMinutes: 5 }); await waitTask(a); await until(() => clicks() === n + 1);
  const st = (await call('GET', '/api/computer/status')).json; assert.ok(st.grant && st.grant.until > Date.now());
  const b = await start('click at 300 270'); await waitTask(b); await until(() => clicks() === n + 2); assert.equal((await call('GET', '/api/approvals')).json.length, 0);
  const stop = (await call('POST', '/api/computer/stop')).json; assert.equal(stop.stopped, true); assert.equal((await call('GET', '/api/computer/status')).json.grant, null);
  const c = await start('click at 300 270'); const cap = await nextApproval(); assert.ok(cap); await call('POST', '/api/approvals/' + cap.id, { approve: false }); await waitTask(c); assert.equal(clicks(), n + 2);
});
test('unattended runs never touch the desktop, even during a grant; device tokens cannot create grants', { skip }, async () => {
  const a = await start('click at 300 270'); const ap = await nextApproval(); await call('POST', '/api/approvals/' + ap.id, { approve: true, grantMinutes: 5 }); await waitTask(a); const n = clicks();
  const u = await start('click at 300 270', { interactive: false }); assert.match((await waitTask(u)).result, /never available to unattended/); await sleep(300); assert.equal(clicks(), n);
  await call('POST', '/api/computer/stop');
  const dev = (await call('POST', '/api/devices', { name: 'Phone' })).json; const b = await start('click at 300 270'); const bap = await nextApproval();
  await fetch(base + '/api/approvals/' + bap.id, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + dev.token }, body: JSON.stringify({ approve: true, grantMinutes: 15 }) }); await waitTask(b);
  assert.equal((await call('GET', '/api/computer/status')).json.grant, null);
});
test('stop cancels running desktop tasks that are waiting for approval', { skip }, async () => {
  const n = clicks(); const id = await start('click at 300 270'); await nextApproval(); const r = (await call('POST', '/api/computer/stop')).json; assert.ok(r.cancelledTasks >= 1); assert.equal((await waitTask(id)).status, 'cancelled'); assert.equal(clicks(), n);
});

test('scripts/check-computer.mjs reports a ready desktop and exits 0 (and fails clearly without a display)', { skip }, async () => {
  const run = (env) => new Promise((res) => { const c = spawn(process.execPath, ['scripts/check-computer.mjs'], { env: { PATH: process.env.PATH, ...env } }); let out = ''; c.stdout.on('data', (d) => { out += d; }); c.on('close', (status) => res({ status, out })); });
  const ok = await run({ DISPLAY }); assert.equal(ok.status, 0, ok.out); assert.match(ok.out, /Backend: x11 — available/); assert.match(ok.out, /\[ OK \] Screen size: 1024x768/); assert.match(ok.out, /\[ OK \] Screenshot: desktop-\d+\.jpg/); assert.match(ok.out, /XOFT Test Window/);
  const bad = await run({}); assert.equal(bad.status, 1); assert.match(bad.out, /NOT available: No X11 display/);
});
