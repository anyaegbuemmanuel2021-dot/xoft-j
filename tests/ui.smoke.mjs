// Headless UI smoke test (needs devDependency jsdom): npm run test:ui
import { JSDOM } from 'jsdom';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../src/server.js';
const pub = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const ctx = createApp({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'xs-')), env: {} });
const srv = await new Promise((r) => { const s = ctx.app.listen(0, '127.0.0.1', () => r(s)); });
const base = `http://127.0.0.1:${srv.address().port}`; let cookie = '';
const nfetch = (u, o = {}) => fetch(base + u, { ...o, headers: { ...(o.headers || {}), ...(cookie && { cookie }) } }).then((r) => { const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return r; });
const errors = [];
const dom = new JSDOM(fs.readFileSync(path.join(pub, 'index.html'), 'utf8').replace('<script src="app.js"></script>', ''), { runScripts: 'outside-only', url: base + '/', pretendToBeVisual: true, beforeParse(w) { Object.assign(w, { fetch: nfetch, TextDecoder, AbortController, confirm: () => true, prompt: () => 'My layout' }); w.addEventListener('error', (e) => errors.push(e.message)); } });
const w = dom.window, q = (s) => w.document.querySelector(s), wait = (ms) => new Promise((r) => setTimeout(r, ms));
w.eval(fs.readFileSync(path.join(pub, 'app.js'), 'utf8')); await wait(300);
try {
  assert.equal(q('h3').textContent, 'Create the owner account');
  q('#u').value = 'owner'; q('#p').value = 'correct-horse-9'; q('.btn.pri').click(); await wait(600);
  assert.equal(w.document.querySelectorAll('nav a').length, 17);
  assert.equal(w.document.querySelectorAll('.grid .card').length, 11);
  for (const p of ['overview', 'chat', 'voice', 'memory', 'projects', 'agents', 'tasks', 'browser', 'computer', 'coding', 'files', 'knowledge', 'automations', 'integrations', 'activity', 'security', 'settings', 'settings/memory', 'settings/agents', 'settings/automation', 'settings/security']) {
    w.location.hash = '#/' + p; await wait(250);
    const t = q('#content').textContent; assert.ok(t.length > 10 && !t.includes('Could not load'), 'page failed: ' + p + ' -> ' + t.slice(0, 160));
  }
  w.location.hash = '#/chat'; await wait(300);
  q('textarea').value = 'calculate 7*6'; [...w.document.querySelectorAll('.btn.pri')].find((b) => b.textContent === 'Send').click(); await wait(1200);
  assert.ok([...w.document.querySelectorAll('.msg.assistant')].some((m) => m.textContent.includes('42')), 'chat reply missing');
  w.location.hash = '#/overview'; await wait(300);
  [...w.document.querySelectorAll('button')].find((b) => b.textContent === 'Customise').click(); await wait(100);
  w.document.querySelector('.wtools button[title="Remove widget"]').click(); await wait(50);
  [...w.document.querySelectorAll('button')].find((b) => b.textContent === 'Save as…').click(); await wait(500);
  const ui = (await (await nfetch('/api/ui')).json()).ui;
  assert.deepEqual(Object.keys(ui.layouts), ['My layout']); assert.equal(ui.layouts['My layout'].widgets.length, 10);
  // jobs panel
  w.location.hash = '#/tasks'; await wait(300);
  q('textarea[aria-label="Goal"]').value = 'calculate 2+3 then calculate 4*5'; [...w.document.querySelectorAll('button')].find((b) => b.textContent === 'Plan & run').click(); await wait(1500);
  assert.ok(q('#content').textContent.includes('Completed: 2/2 steps done'), 'job did not complete in UI');
  // coding panel: save with backup, change list
  w.location.hash = '#/coding'; await wait(300);
  q('input[aria-label="File path"]').value = 'demo/hello.js'; q('textarea.code').value = 'console.log("hi")\n'; [...w.document.querySelectorAll('button')].find((b) => b.textContent === 'Save').click(); await wait(500);
  const ch = await (await nfetch('/api/changes')).json(); assert.equal(ch.length, 1); assert.equal(ch[0].path, 'demo/hello.js');
  // services panel renders catalog incl. unavailable email
  w.location.hash = '#/integrations'; await wait(400); assert.ok(q('#content').textContent.includes('not available'));
  assert.deepEqual(errors, []);
  console.log('UI smoke test passed');
} catch (e) { console.error('UI smoke test FAILED:', e.message || e); process.exitCode = 1; } finally { srv.close(); await ctx.close(); process.exit(process.exitCode || 0); }
