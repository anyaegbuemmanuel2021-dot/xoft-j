// Real-browser dashboard tests (Chromium via playwright-core): desktop and phone-sized viewports.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import http from 'node:http';
import { chromium } from 'playwright-core';
import { createApp, listen } from '../src/server.js';
import { findChrome } from '../src/browser-pw.js';

let exe = findChrome(process.env), args = [];
if (!exe) { try { const sp = (await import('@sparticuz/chromium')).default; exe = await sp.executablePath(); args = sp.args.filter((a) => a !== '--single-process'); } catch { /* none */ } }
const skip = exe ? false : 'no Chrome/Edge/Chromium available (set XOFT_BROWSER_PATH)';
const SHOTS = process.env.XOFT_SHOTS || path.join(os.tmpdir(), 'xoft-shots'); fs.mkdirSync(SHOTS, { recursive: true });
let browser, ctx, server, base, fx, fxBase, dir, ws;
const PAGES = ['overview', 'chat', 'voice', 'memory', 'projects', 'agents', 'tasks', 'browser', 'computer', 'coding', 'files', 'knowledge', 'automations', 'integrations', 'activity', 'security', 'settings'];

before(async () => {
  if (skip) return;
  fx = http.createServer((req, res) => { res.setHeader('content-type', 'text/html'); res.end('<title>E2E page</title><body><h1>Hello e2e</h1><a href="/x">link</a></body>'); }); await new Promise((r) => fx.listen(0, '127.0.0.1', r)); fxBase = `http://127.0.0.1:${fx.address().port}`;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xe2e-')); ws = path.join(dir, 'workspace');
  ctx = createApp({ dataDir: dir, env: { XOFT_RATE_LIMIT: '1000000', XOFT_ALLOW_PRIVATE_FETCH: 'true', XOFT_BROWSER_ENGINE: 'text' }, approvalTimeoutMs: 20000 });
  const l = await listen(ctx.app, { PORT: '0', HOST: '127.0.0.1' }); server = l.server; base = `http://127.0.0.1:${l.port}`;
  browser = await chromium.launch({ executablePath: exe, args: [...args, '--no-sandbox'], headless: true });
});
after(async () => { await browser?.close(); fx?.closeAllConnections?.(); fx?.close(); server?.closeAllConnections?.(); server?.close(); await ctx?.close(); });

async function session(opts) {
  const context = await browser.newContext(opts), page = await context.newPage(), problems = [];
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) problems.push(`${m.type()}: ${m.text()}`); }); page.on('pageerror', (e) => problems.push('pageerror: ' + e.message)); page.on('requestfailed', (r) => problems.push('requestfailed: ' + r.url()));
  page.on('dialog', (d) => d.accept(d.type() === 'prompt' ? 'E2E layout' : undefined));
  return { context, page, problems };
}
const DESKTOP = { viewport: { width: 1280, height: 800 } };
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/124 Mobile Safari/537.36' };
const text = (p) => p.locator('#content').innerText();
const go = async (p, name) => { await p.evaluate((n) => { location.hash = '#/' + n; }, name); await p.waitForFunction((n) => document.getElementById('title')?.textContent && document.querySelector('nav a.on')?.dataset.n === n && !document.getElementById('content').textContent.startsWith('Loading'), name, { timeout: 8000 }); };

let desk;
test('first run: owner setup form, then the dashboard with 17 pages and 11 widgets', { skip }, async () => {
  desk = await session(DESKTOP); const p = desk.page; await p.goto(base); await p.waitForSelector('#u'); assert.match(await p.locator('h3').first().innerText(), /Create the owner account/);
  await p.fill('#u', 'owner'); await p.fill('#p', 'correct-horse-9'); await p.click('button.pri'); await p.waitForSelector('nav a'); assert.equal(await p.locator('nav a').count(), 17); await p.waitForSelector('.grid .card'); assert.equal(await p.locator('.grid .card').count(), 11);
  assert.equal(await p.locator('.menu').isVisible(), false, 'no hamburger on desktop'); assert.equal(await p.locator('#apprbadge').isVisible(), false); assert.equal(await p.evaluate(() => document.querySelector('.main').getBoundingClientRect().left), 240); assert.equal(await p.evaluate(() => getComputedStyle(document.querySelector('.content a') || document.body).color !== 'rgb(0, 0, 238)'), true, 'links must not use the default blue');
  await p.screenshot({ path: path.join(SHOTS, 'desktop-overview.png') });
});
test('desktop: every page renders without errors, CSP violations or failed requests', { skip }, async () => {
  const p = desk.page; for (const n of PAGES) { await go(p, n); const t = await text(p); assert.ok(t.length > 20 && !/Could not load/.test(t), `${n}: ${t.slice(0, 120)}`); await p.screenshot({ path: path.join(SHOTS, `desktop-${n}.png`) }); }
  assert.deepEqual(desk.problems, []);
});
test('desktop: chat answers, and an approval prompt appears inline and can be approved', { skip }, async () => {
  const p = desk.page; await go(p, 'chat'); await p.fill('textarea', 'calculate 7*6'); await p.keyboard.press('Enter'); await p.waitForFunction(() => [...document.querySelectorAll('.msg.assistant')].some((m) => m.textContent.includes('42'))); await p.waitForSelector('.msg.assistant .metrics'); assert.match(await p.locator('.msg.assistant .metrics').first().innerText(), /first word in \d+ ms · \d+\.\d s total/);
  await p.fill('textarea', 'write file e2e/hello.txt: hi from e2e'); await p.keyboard.press('Enter'); await p.waitForSelector('.appr'); assert.match(await p.locator('.appr').innerText(), /files\.write[\s\S]*Create e2e\/hello\.txt/); assert.equal(fs.existsSync(path.join(ws, 'e2e/hello.txt')), false);
  await p.click('.appr button.pri'); await p.waitForFunction(() => [...document.querySelectorAll('.msg.assistant')].some((m) => /Wrote 11 characters/.test(m.textContent))); assert.equal(fs.readFileSync(path.join(ws, 'e2e/hello.txt'), 'utf8'), 'hi from e2e');
  await p.screenshot({ path: path.join(SHOTS, 'desktop-chat-after.png') });
});
test('rapid navigation always ends on the page that was asked for last (no stale page from a slower request)', { skip }, async () => {
  const p = desk.page; await go(p, 'overview');
  for (let round = 0; round < 5; round++) { await p.evaluate(() => { for (const n of ['security', 'chat', 'integrations', 'tasks', 'voice']) location.hash = '#/' + n; }); await p.waitForFunction(() => document.getElementById('title').textContent === 'Voice Assistant' && !document.getElementById('content').textContent.startsWith('Loading')); await p.waitForTimeout(250); const t = await text(p); assert.match(t, /Wake word & conversation mode|Voice settings/, 'round ' + round + ': ' + t.slice(0, 80)); assert.equal(await p.locator('textarea[aria-label="Message"]').count(), 0); assert.equal(await p.locator('nav a.on').getAttribute('data-n'), 'voice'); }
});
test('desktop: widget customisation persists across a full page reload', { skip }, async () => {
  const p = desk.page; await go(p, 'overview'); await p.click('text=Customise'); await p.locator('.wtools button[title="Remove widget"]').first().click(); await p.click('text=Save as…'); await p.waitForFunction(() => document.querySelector('select[aria-label="Dashboard layout"]')?.value === 'E2E layout');
  await p.reload(); await p.waitForSelector('.grid .card'); assert.equal(await p.locator('.grid .card').count(), 10); assert.equal(await p.locator('select[aria-label="Dashboard layout"]').inputValue(), 'E2E layout');
});
test('desktop: theme and accent changes apply immediately and survive a reload', { skip }, async () => {
  const p = desk.page; await go(p, 'settings'); await p.selectOption('select >> nth=0', 'light'); await p.waitForFunction(() => document.documentElement.dataset.theme === 'light'); await p.locator('button.swatch').nth(2).click(); await p.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() === '#8b7cf6');
  await p.reload(); await p.waitForSelector('nav a'); assert.equal(await p.evaluate(() => document.documentElement.dataset.theme), 'light'); await p.screenshot({ path: path.join(SHOTS, 'desktop-light.png') }); await go(p, 'settings'); await p.selectOption('select >> nth=0', 'dark'); await p.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
});
test('desktop: coding workspace saves with a backup and rolls back from the UI', { skip }, async () => {
  const p = desk.page; await go(p, 'coding'); await p.fill('input[aria-label="File path"]', 'ui/app.js'); await p.fill('textarea.code', 'console.log(1)\n'); await p.click('button:text-is("Save")'); await p.waitForSelector('text=Roll back');
  assert.equal(fs.readFileSync(path.join(ws, 'ui/app.js'), 'utf8'), 'console.log(1)\n'); await p.click('button:text-is("Roll back")'); await p.waitForFunction(() => document.body.textContent.includes('rolled back')); assert.equal(fs.existsSync(path.join(ws, 'ui/app.js')), false);
  assert.match(await text(p), /Code execution sandbox:/);
});
test('desktop: browser page opens a page and extracts text', { skip }, async () => {
  const p = desk.page; await go(p, 'browser'); await p.fill('input[aria-label="URL"]', fxBase + '/'); await p.click('button:text-is("Open")'); await p.waitForFunction(() => document.querySelector('pre')?.textContent.includes('Hello e2e'));
  await p.fill('input[aria-label="Selector"]', 'h1'); await p.click('button:text-is("Extract text")'); await p.waitForFunction(() => /\[1\] Hello e2e/.test(document.querySelector('pre').textContent));
});
test('desktop: computer page explains why control is unavailable here and keeps the allow-list tools', { skip }, async () => { const p = desk.page; await go(p, 'computer'); const t = await text(p); assert.match(t, /Desktop control/); assert.match(t, /Application allow-list/); assert.match(t, /Organise files/); });
test('desktop: integrations page offers select boxes for option fields and marks unavailable services', { skip }, async () => {
  const p = desk.page; await go(p, 'integrations'); await p.selectOption('select[aria-label="Service type"]', 'email'); assert.ok(await p.locator('select[aria-label="SMTP security"]').count()); await p.selectOption('select[aria-label="Service type"]', 'gdrive'); assert.match(await text(p), /OAuth app registration/);
});
test('desktop: settings > memory saves exactly the categories you unchecked', { skip }, async () => {
  const p = desk.page; await go(p, 'settings'); await p.click('button[role=tab]:text-is("Memory")'); await p.waitForSelector('input[data-k="preference"]'); await p.uncheck('input[data-k="preference"]'); await p.click('button:text-is("Save")'); await p.waitForSelector('.toast');
  const get = () => p.evaluate(async () => (await (await fetch('/api/memory')).json()).settings.enabled); let en = await get(); assert.equal(en.preference, false); assert.equal(en.long_term, true); assert.equal(en.project, true);
  await p.check('input[data-k="preference"]'); await p.click('button:text-is("Save")'); await p.waitForFunction(async () => (await (await fetch('/api/memory')).json()).settings.enabled.preference === true); en = await get(); assert.ok(Object.values(en).every(Boolean));
});
test('sign out returns to the login form and a wrong password is rejected in the UI', { skip }, async () => {
  const p = desk.page; await go(p, 'settings'); await p.click('button:text-is("Security")'); await p.click('button:text-is("Sign out")'); await p.waitForSelector('#u'); await p.fill('#u', 'owner'); await p.fill('#p', 'wrong-password-1'); await p.click('button.pri'); await p.waitForSelector('.toast.err'); assert.match(await p.locator('.toast.err').first().innerText(), /Invalid username or password/);
  await p.fill('#p', 'correct-horse-9'); await p.click('button.pri'); await p.waitForSelector('nav a'); await desk.context.close();
});

test('phone: layout fits 390 px, drawer menu works, no page scrolls sideways, touch targets are usable', { skip }, async () => {
  const m = await session(PHONE), p = m.page; await p.goto(base); await p.waitForSelector('#u'); await p.fill('#u', 'owner'); await p.fill('#p', 'correct-horse-9'); await p.click('button.pri'); await p.waitForSelector('.menu');
  assert.equal(await p.locator('.menu').isVisible(), true); assert.equal(await p.evaluate(() => document.querySelector('.side').getBoundingClientRect().right <= 0), true, 'sidebar starts off-screen');
  await p.click('.menu'); await p.waitForSelector('.app.open'); await p.screenshot({ path: path.join(SHOTS, 'phone-drawer.png') }); await p.click('nav a[data-n="chat"]'); await p.waitForFunction(() => !document.querySelector('.app.open'));
  const overflow = []; for (const n of PAGES) { await go(p, n); await p.waitForTimeout(350); const o = await p.evaluate(() => ({ side: document.querySelector('.side').getBoundingClientRect().right, hidden: getComputedStyle(document.querySelector('.side')).visibility, sw: document.documentElement.scrollWidth, iw: innerWidth, wide: [...document.querySelectorAll('#content *')].filter((e) => e.getBoundingClientRect().right > innerWidth + 1 && !e.closest('pre')).slice(0, 3).map((e) => e.tagName + '.' + e.className + ':' + (e.textContent || '').slice(0, 20)) })); if (o.side > 0 || o.hidden !== 'hidden') overflow.push(`${n}: closed drawer still visible (${o.side}, ${o.hidden})`); if (o.sw > o.iw + 1) overflow.push(`${n}: ${o.sw}>${o.iw} ${o.wide.join(' | ')}`); await p.screenshot({ path: path.join(SHOTS, `phone-${n}.png`) }); }
  await go(p, 'chat'); await go(p, 'overview'); assert.equal(await p.evaluate(() => getComputedStyle(document.querySelector('#content .pagebox')).paddingLeft), '16px', 'page padding must be restored after leaving the chat page');
  assert.deepEqual(overflow, []); assert.deepEqual(m.problems, []);
  const small = await p.evaluate(() => [...document.querySelectorAll('button.btn:not(.sm), nav a')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && r.height < 30; }).length); assert.equal(small, 0, 'primary buttons and nav links should be at least 30px tall');
  await m.context.close();
});
test('phone: chat works with the on-screen keyboard viewport and the composer stays reachable', { skip }, async () => {
  const m = await session(PHONE), p = m.page; await p.goto(base); await p.waitForSelector('#u'); await p.fill('#u', 'owner'); await p.fill('#p', 'correct-horse-9'); await p.click('button.pri'); await p.waitForSelector('.menu'); await go(p, 'chat');
  await p.setViewportSize({ width: 390, height: 420 }); await p.fill('textarea', 'calculate 5*5'); await p.tap('button:text-is("Send")'); await p.waitForFunction(() => [...document.querySelectorAll('.msg.assistant')].some((x) => x.textContent.includes('25')));
  assert.equal(await p.locator('textarea').isVisible(), true); const b = await p.locator('button:text-is("Send")').boundingBox(); assert.ok(b.y + b.height <= 420 + 1, 'composer inside the short viewport'); await p.screenshot({ path: path.join(SHOTS, 'phone-chat-short.png') }); await m.context.close();
});
