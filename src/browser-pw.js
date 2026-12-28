// Real-browser engine: Chrome/Edge/Chromium driven by playwright-core (JavaScript runs, screenshots, scrolling, uploads).
// Safety: every network request is checked against the SSRF guard; mutating requests (POST/PUT/PATCH/DELETE) are blocked
// unless the current action was a sensitive one (which the orchestrator already required you to approve); downloads and
// dialogs are refused; contexts are isolated and discarded when idle.
import fs from 'node:fs';
import path from 'node:path';
import { assertPublicUrl, safePath } from './security.js';

const MAX_TABS = 5, SENSITIVE_ACTION = /pay|checkout|purchase|billing|transfer|delete|remove|password|account/i;
const SENSITIVE_WORDS = /\b(pay|buy|purchase|order|place order|checkout|check out|confirm|delete|remove|transfer|send|sign ?in|sign ?up|log ?in|subscribe|unsubscribe|publish|post|submit|donate|withdraw|close account)\b/i;
const ws = (s) => String(s || '').replace(/\s+/g, ' ').trim();

export function findChrome(env = process.env) {
  const local = env.LOCALAPPDATA ? [path.join(env.LOCALAPPDATA, 'Google/Chrome/Application/chrome.exe')] : [];
  const list = [env.XOFT_BROWSER_PATH, 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe', ...local,
    '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'].filter(Boolean);
  return list.find((p) => { try { return fs.existsSync(p); } catch { return false; } }) || null;
}

/* runs inside the page */
const SUMMARIZE = () => {
  const vis = (el) => { const r = el.getBoundingClientRect(); if (r.width <= 0 || r.height <= 0) return false; const st = getComputedStyle(el); return st.visibility !== 'hidden' && st.display !== 'none'; };
  const ws2 = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  document.querySelectorAll('[data-xoft-link],[data-xoft-form],[data-xoft-btn]').forEach((e) => { e.removeAttribute('data-xoft-link'); e.removeAttribute('data-xoft-form'); e.removeAttribute('data-xoft-btn'); });
  const links = [...document.querySelectorAll('a[href]')].filter((a) => /^https?:/i.test(a.href) && vis(a)).slice(0, 100).map((a, i) => { a.setAttribute('data-xoft-link', String(i + 1)); return { text: ws2(a.innerText || a.textContent).slice(0, 80) || '(no text)', href: a.href }; });
  const forms = [...document.forms].slice(0, 20).map((f, i) => { f.setAttribute('data-xoft-form', String(i + 1)); return { method: (f.getAttribute('method') || 'GET').toUpperCase(), action: f.getAttribute('action') || '', fields: [...f.elements].filter((e) => e.name).map((e) => `${e.name}(${e.tagName === 'INPUT' ? (e.type || 'text') : e.tagName.toLowerCase()})`) }; });
  const buttons = [...document.querySelectorAll('button,[role=button],input[type=submit],input[type=button]')].filter(vis).slice(0, 30).map((b, i) => { b.setAttribute('data-xoft-btn', String(i + 1)); return ws2(b.innerText || b.value || b.getAttribute('aria-label')).slice(0, 60) || '(no label)'; });
  return { title: document.title, url: location.href, text: ws2(document.body ? document.body.innerText : ''), links, forms, buttons, y: Math.round(scrollY), height: document.documentElement.scrollHeight, vh: innerHeight };
};
/* runs inside the page, receives an element */
const PROBE = (el) => {
  const f = el.closest('form'), txt = (el.innerText || el.value || el.getAttribute('aria-label') || el.getAttribute('title') || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  const submit = el.tagName === 'BUTTON' ? (el.getAttribute('type') || 'submit') !== 'button' : /submit|image/i.test(el.getAttribute('type') || '');
  return { tag: el.tagName, txt, submit: !!f && submit, method: f ? (f.getAttribute('method') || 'GET').toUpperCase() : '', action: f ? (f.getAttribute('action') || '') : '', password: !!f && !!f.querySelector('input[type=password]'), link: !!el.closest('a[href]') };
};

export class PlaywrightBrowser {
  constructor({ workspace, allowPrivate = false, executablePath, headless = true, args = [], idleMs = 300000 }) { Object.assign(this, { ws: workspace, allowPrivate, exe: executablePath, headless, args, idleMs }); this.sessions = new Map(); this.browser = null; this.timer = null; }
  get engine() { return 'playwright'; }
  async launch() {
    if (this.browser?.isConnected()) return this.browser;
    this.launching ||= (async () => {
      const { chromium } = await import('playwright-core'); const a = [...this.args, '--disable-dev-shm-usage', '--disable-background-networking'];
      if (process.getuid?.() === 0 && !a.includes('--no-sandbox')) a.push('--no-sandbox');
      const b = await chromium.launch({ executablePath: this.exe, headless: this.headless, args: a }); b.on('disconnected', () => { this.browser = null; this.sessions.clear(); }); this.browser = b; return b;
    })().finally(() => { this.launching = null; });
    return this.launching;
  }
  async sess(userId) {
    let s = this.sessions.get(userId); if (s) { s.last = Date.now(); return s; }
    const b = await this.launch(); const ctx = await b.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: false, serviceWorkers: 'block', permissions: [], locale: 'en-US' });
    s = { ctx, pages: new Map(), ids: new WeakMap(), active: null, seq: 0, last: Date.now(), mutations: false, hostOk: new Map() }; this.sessions.set(userId, s);
    await ctx.route('**/*', (r) => this.guard(s, r)); ctx.on('page', (p) => this.adopt(s, p)); this.schedule(); return s;
  }
  async guard(s, route) {
    const req = route.request(), url = req.url();
    try {
      if (/^(data|blob|about):/.test(url)) return await route.continue();
      if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method()) && !s.mutations) return await route.abort('blockedbyclient');
      const h = new URL(url).hostname, ok = s.hostOk.get(h);
      if (!(ok && ok > Date.now())) { await assertPublicUrl(url, { allowPrivate: this.allowPrivate }); s.hostOk.set(h, Date.now() + 60000); }
      return await route.continue();
    } catch { try { await route.abort('blockedbyclient'); } catch { /* page already gone */ } }
  }
  adopt(s, p) {
    if (s.ids.has(p)) return s.ids.get(p);
    if (s.pages.size >= MAX_TABS) { p.close().catch(() => {}); return null; }
    const id = 't' + (++s.seq); s.ids.set(p, id); s.pages.set(id, p); s.active = id;
    p.on('close', () => { s.pages.delete(id); if (s.active === id) s.active = [...s.pages.keys()].pop() || null; }); p.on('dialog', (d) => d.dismiss().catch(() => {})); return id;
  }
  schedule() { if (this.timer) return; this.timer = setInterval(() => { const now = Date.now(); for (const [u, s] of this.sessions) if (now - s.last > this.idleMs) { s.ctx.close().catch(() => {}); this.sessions.delete(u); } if (!this.sessions.size && this.browser) { this.browser.close().catch(() => {}); this.browser = null; } }, 30000); this.timer.unref(); }
  async closeAll() { clearInterval(this.timer); this.timer = null; for (const s of this.sessions.values()) await s.ctx.close().catch(() => {}); this.sessions.clear(); if (this.browser) await this.browser.close().catch(() => {}); this.browser = null; }
  async page(userId, tab) { const s = await this.sess(userId), p = s.pages.get(tab || s.active); if (!p || p.isClosed()) throw new Error('No open tab. Use browser.open first.'); return { s, p, id: tab || s.active }; }
  // wait for the document, its load event, and (up to a cap) for the page's own fetch/XHR requests to go quiet, so JS-rendered content is really there
  async settle(p, ms = 3000) { await p.waitForLoadState('domcontentloaded', { timeout: ms }).catch(() => {}); await p.waitForLoadState('load', { timeout: 1500 }).catch(() => {}); await p.waitForLoadState('networkidle', { timeout: 2000 }).catch(() => {}); }
  async snap(p) { for (let i = 0; i < 3; i++) { try { return await p.evaluate(SUMMARIZE); } catch (e) { if (i === 2) throw e; await this.settle(p); } } }
  fmt(id, d) {
    return [`Tab ${id}: ${d.title || '(untitled)'} ${d.url}`, `Text: ${d.text.slice(0, 1200)}${d.text.length > 1200 ? '…' : ''}`, `Scroll: ${d.y}/${Math.max(0, d.height - d.vh)}px`,
      d.links.length ? 'Links:\n' + d.links.slice(0, 25).map((l, i) => `  [${i + 1}] ${l.text} → ${l.href}`).join('\n') + (d.links.length > 25 ? `\n  …${d.links.length - 25} more` : '') : 'Links: none',
      d.buttons.length ? 'Buttons:\n' + d.buttons.slice(0, 15).map((b, i) => `  [${i + 1}] ${b}`).join('\n') : 'Buttons: none',
      d.forms.length ? 'Forms:\n' + d.forms.map((f, i) => `  [${i + 1}] ${f.method} ${f.action || '(same page)'} fields: ${f.fields.join(', ')}`).join('\n') : 'Forms: none'].join('\n');
  }
  async summary(userId, tab) { const { p, id } = await this.page(userId, tab); await this.settle(p, 1500); return this.fmt(id, await this.snap(p)); }
  async open(userId, url, { reuse = false } = {}) {
    await assertPublicUrl(url, { allowPrivate: this.allowPrivate }); const s = await this.sess(userId);
    let p; if (reuse && s.active && s.pages.get(s.active)) p = s.pages.get(s.active); else { if (s.pages.size >= MAX_TABS) throw new Error(`Tab limit (${MAX_TABS}) reached. Close a tab first.`); p = await s.ctx.newPage(); }
    const id = this.adopt(s, p) || s.active; s.active = id;
    try { await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 20000 }); } catch (e) { if (/ERR_BLOCKED_BY_CLIENT/.test(e.message)) throw new Error('Blocked: the page tried to load a private or local address.'); throw new Error('Could not load the page: ' + e.message.split('\n')[0]); }
    return this.summary(userId, id);
  }
  async tabs(userId) { const s = await this.sess(userId); return s.pages.size ? (await Promise.all([...s.pages].map(async ([id, p]) => `${id === s.active ? '*' : ' '} ${id}: ${await p.title().catch(() => '')} ${p.url()}`))).join('\n') : 'No open tabs.'; }
  async switch(userId, id) { const s = await this.sess(userId); if (!s.pages.has(id)) throw new Error('Unknown tab'); s.active = id; await s.pages.get(id).bringToFront(); return this.summary(userId, id); }
  async close(userId, id) { const s = await this.sess(userId), t = id || s.active, p = s.pages.get(t); if (!p) throw new Error('Unknown tab'); await p.close(); return `Closed ${t}.`; }
  async inspect(userId, { selector, tab } = {}) {
    if (!selector) return this.summary(userId, tab); const { p } = await this.page(userId, tab);
    const r = await p.locator(String(selector).slice(0, 200)).evaluateAll((els) => els.slice(0, 15).map((e) => ({ tag: e.tagName.toLowerCase(), attrs: ['id', 'class', 'name', 'type', 'href'].map((a) => (e.getAttribute(a) ? ` ${a}="${String(e.getAttribute(a)).slice(0, 60)}"` : '')).join(''), text: (e.innerText || e.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80) })).concat([{ n: els.length }]));
    const n = r.pop().n; return n ? `${n} match(es) for "${selector}":\n` + r.map((e, i) => `  [${i + 1}] <${e.tag}${e.attrs}> ${e.text}`).join('\n') : `No elements match "${selector}".`;
  }
  async extract(userId, { selector, limit = 10, tab } = {}) {
    const { p } = await this.page(userId, tab); const r = await p.locator(String(selector || 'body').slice(0, 200)).evaluateAll((els, n) => els.slice(0, n).map((e) => (e.innerText || e.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 800)), Math.min(+limit || 10, 50));
    return r.length ? r.map((t, i) => `[${i + 1}] ${t}`).join('\n') : `No elements match "${selector}".`;
  }
  async read(userId, { page = 1, tab } = {}) { const { p } = await this.page(userId, tab); const text = ws(await p.evaluate(() => document.body?.innerText || '')), n = Math.max(1, parseInt(page) || 1), size = 3000, total = Math.ceil(text.length / size) || 1, k = Math.min(n, total); return `Page ${k}/${total} of ${p.url()}\n${text.slice((k - 1) * size, k * size)}`; }
  async type(userId, { selector, value, tab }) {
    const { p } = await this.page(userId, tab); const loc = p.locator(String(selector).slice(0, 200)).first(), v = String(value ?? '').slice(0, 2000);
    const info = await loc.evaluate((e) => ({ tag: e.tagName, type: (e.getAttribute('type') || '').toLowerCase() })).catch(() => null);
    if (!info) throw new Error(`No element matches "${selector}".`);
    if (info.tag === 'SELECT') await loc.selectOption(v, { timeout: 5000 }); else if (['checkbox', 'radio'].includes(info.type)) await loc.setChecked(/^(true|1|yes|on)$/i.test(v), { timeout: 5000 });
    else if (['INPUT', 'TEXTAREA'].includes(info.tag) || await loc.evaluate((e) => e.isContentEditable)) await loc.fill(v, { timeout: 5000 }); else throw new Error(`"${selector}" is not a form field.`);
    return `Set ${selector}.`;
  }
  target(p, a) { if (a.link) return p.locator(`[data-xoft-link="${parseInt(a.link) || 0}"]`).first(); if (a.button) return p.locator(`[data-xoft-btn="${parseInt(a.button) || 0}"]`).first(); return p.locator(String(a.selector || '').slice(0, 200)).first(); }
  async clickIsSensitive(userId, a) {
    try { const { p } = await this.page(userId, a.tab), i = await this.target(p, a).evaluate(PROBE, null, { timeout: 3000 }); return this.sens(i); } catch { return false; }
  }
  sens(i) { return (i.submit && (i.method !== 'GET' || i.password || SENSITIVE_ACTION.test(i.action))) || SENSITIVE_WORDS.test(i.txt); }
  async formIsSensitive(userId, a) {
    try { const { p } = await this.page(userId, a.tab); const f = a.form ? p.locator(`[data-xoft-form="${parseInt(a.form) || 0}"]`).first() : p.locator(String(a.selector || '').slice(0, 200)).first().locator('xpath=ancestor-or-self::form'); return await f.evaluate((f2) => ({ m: (f2.getAttribute('method') || 'GET').toUpperCase(), a: f2.getAttribute('action') || '', pw: !!f2.querySelector('input[type=password]') }), null, { timeout: 3000 }).then((x) => x.m !== 'GET' || x.pw || SENSITIVE_ACTION.test(x.a)); } catch { return false; }
  }
  async describeSubmit(userId, a) { const { p } = await this.page(userId, a.tab); const f = p.locator(`[data-xoft-form="${parseInt(a.form) || 0}"]`).first(); const x = await f.evaluate((e) => ({ m: (e.getAttribute('method') || 'GET').toUpperCase(), a: e.getAttribute('action') || location.href })); return `Submit ${x.m} form to ${x.a}`; }
  async act(s, p, sensitive, fn) { s.mutations = !!sensitive; try { await fn(); await this.settle(p, 3000); await new Promise((r) => setTimeout(r, sensitive ? 800 : 250)); } finally { s.mutations = false; } }
  async click(userId, a) {
    const { s, p, id } = await this.page(userId, a.tab); const loc = this.target(p, a), n = s.pages.size;
    const info = await loc.evaluate(PROBE, null, { timeout: 4000 }).catch(() => null); if (!info) throw new Error('No such element. Inspect the page first.');
    await this.act(s, p, this.sens(info), () => loc.click({ timeout: 5000 }));
    return this.summary(userId, s.pages.size > n ? s.active : id);
  }
  async submit(userId, a) {
    const { s, p, id } = await this.page(userId, a.tab); const sensitive = await this.formIsSensitive(userId, a);
    const f = a.form ? p.locator(`[data-xoft-form="${parseInt(a.form) || 0}"]`).first() : p.locator(String(a.selector || '').slice(0, 200)).first().locator('xpath=ancestor-or-self::form');
    if (!(await f.count())) throw new Error('No such form'); await this.act(s, p, sensitive, () => f.evaluate((e) => (e.requestSubmit ? e.requestSubmit() : e.submit()))); return this.summary(userId, id);
  }
  async scroll(userId, { direction = 'down', amount, tab } = {}) {
    const { p } = await this.page(userId, tab); const r = await p.evaluate(([d, a]) => { const h = document.documentElement.scrollHeight, vh = innerHeight; const by = a || Math.round(vh * 0.8); if (d === 'top') scrollTo(0, 0); else if (d === 'bottom') scrollTo(0, h); else scrollBy(0, d === 'up' ? -by : by); return { y: Math.round(scrollY), max: Math.max(0, h - vh) }; }, [String(direction), Math.min(+amount || 0, 20000)]);
    await p.waitForTimeout(150); return `Scrolled to ${r.y}/${r.max}px.`;
  }
  async screenshot(userId, { tab, fullPage = false } = {}) {
    const { p } = await this.page(userId, tab); const buf = await p.screenshot({ type: 'jpeg', quality: 70, fullPage: !!fullPage });
    const rel = `screenshots/browser-${Date.now()}.jpg`, f = safePath(this.ws, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, buf);
    return { text: `Saved ${rel} (${Math.round(buf.length / 1024)} KB) of ${p.url()}`, image: f, rel };
  }
  async upload(userId, { selector, path: rel, tab }) { const { p } = await this.page(userId, tab); const f = safePath(this.ws, rel); if (!fs.statSync(f).isFile()) throw new Error('Not a file'); await p.locator(String(selector).slice(0, 200)).first().setInputFiles(f, { timeout: 5000 }); return `Attached ${rel} to ${selector} (not submitted yet).`; }
  async download(userId, { url, path: rel }) {
    const s = await this.sess(userId); let u = url, r;
    for (let hop = 0; hop < 5; hop++) { await assertPublicUrl(u, { allowPrivate: this.allowPrivate }); r = await s.ctx.request.get(u, { maxRedirects: 0, timeout: 20000 }); const loc = r.headers().location; if (r.status() >= 300 && r.status() < 400 && loc) { u = new URL(loc, u).href; continue; } break; }
    if (!r.ok()) throw new Error(`HTTP ${r.status()}`); const body = await r.body(); if (body.length > 5_000_000) throw new Error('File too large (5 MB max)');
    const dest = safePath(this.ws, path.join('downloads', path.basename(String(rel || new URL(url).pathname.split('/').pop() || 'download.bin')))); fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.writeFileSync(dest, body);
    return `Saved ${body.length} bytes to ${path.relative(fs.realpathSync(this.ws), dest).replace(/\\/g, '/')}`;
  }
}
