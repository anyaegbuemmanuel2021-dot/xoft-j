// XOFT text-mode browser: fetch + HTML DOM (linkedom). No JavaScript execution, no screenshots.
import fs from 'node:fs';
import path from 'node:path';
import { parseHTML } from 'linkedom';
import { assertPublicUrl, safePath } from './security.js';
import { PlaywrightBrowser, findChrome } from './browser-pw.js';

const UA = 'XOFT/1.0 (text-mode browser agent)', MAX_BYTES = 1_500_000, MAX_TABS = 5, TTL = 30 * 60e3;
// linkedom drops content from documents that lack <html>/<head>/<body>; give such pages a proper skeleton first.
export function normalizeHtml(h) {
  if (/<html[\s>]/i.test(h) && /<head[\s>]/i.test(h) && /<body[\s>]/i.test(h)) return h;
  const title = h.match(/<title[^>]*>[\s\S]*?<\/title>/i)?.[0] || '', rest = h.replace(/<!doctype[^>]*>/i, '').replace(title, '').replace(/<\/?(html|head|body)(\s[^>]*)?>/gi, '');
  return `<!doctype html><html><head>${title}</head><body>${rest}</body></html>`;
}
const ws = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const SENSITIVE = /pay|checkout|purchase|billing|transfer|delete|remove|unsubscribe|password|account/i;

export class BrowserManager {
  constructor({ workspace, allowPrivate = false }) { Object.assign(this, { ws: workspace, allowPrivate }); this.sessions = new Map(); }
  sess(userId) {
    let s = this.sessions.get(userId);
    if (!s || Date.now() - s.last > TTL) { s = { tabs: new Map(), active: null, seq: 0, last: 0 }; this.sessions.set(userId, s); }
    s.last = Date.now(); return s;
  }
  async load(url, { method = 'GET', body, referer, maxBytes = MAX_BYTES } = {}) {
    let u = url;
    for (let hop = 0; hop < 5; hop++) {
      const parsed = await assertPublicUrl(u, { allowPrivate: this.allowPrivate });
      const r = await fetch(parsed, { method, body, redirect: 'manual', signal: AbortSignal.timeout(10000), headers: { 'user-agent': UA, accept: 'text/html,application/xhtml+xml,*/*', ...(body && { 'content-type': 'application/x-www-form-urlencoded' }), ...(referer && { referer }) } });
      const loc = r.headers.get('location');
      if (r.status >= 300 && r.status < 400 && loc) { u = new URL(loc, parsed).href; method = 'GET'; body = undefined; continue; }
      const reader = r.body.getReader(); const chunks = []; let n = 0;
      while (n < maxBytes) { const { done, value } = await reader.read(); if (done) break; chunks.push(value); n += value.length; }
      reader.cancel().catch(() => {});
      return { url: parsed.href, status: r.status, type: r.headers.get('content-type') || '', buf: Buffer.concat(chunks) };
    }
    throw new Error('Too many redirects');
  }
  build(res, id) {
    const { document } = parseHTML(normalizeHtml(res.buf.toString('utf8')));
    document.querySelectorAll('script,style,noscript,template').forEach((e) => e.remove());
    const links = [...document.querySelectorAll('a[href]')].map((a) => { try { return { text: ws(a.textContent).slice(0, 80) || '(no text)', href: new URL(a.getAttribute('href'), res.url).href, el: a }; } catch { return null; } }).filter((l) => l && /^https?:/.test(l.href));
    return { id, url: res.url, status: res.status, type: res.type, document, links, forms: [...document.querySelectorAll('form')], title: ws(document.querySelector('title')?.textContent), text: ws(document.body?.textContent || document.documentElement?.textContent) };
  }
  tab(userId, id) {
    const s = this.sess(userId); const t = s.tabs.get(id || s.active);
    if (!t) throw new Error('No open tab. Use browser.open first.'); return t;
  }
  summary(p) {
    const fields = (f) => [...f.querySelectorAll('input,select,textarea')].filter((e) => e.getAttribute('name')).map((e) => `${e.getAttribute('name')}(${e.tagName === 'INPUT' ? (e.getAttribute('type') || 'text') : e.tagName.toLowerCase()})`).join(', ');
    return [`Tab ${p.id}: ${p.title || '(untitled)'} [${p.status}] ${p.url}`, `Text: ${p.text.slice(0, 1200)}${p.text.length > 1200 ? '…' : ''}`,
      p.links.length ? 'Links:\n' + p.links.slice(0, 25).map((l, i) => `  [${i + 1}] ${l.text} → ${l.href}`).join('\n') + (p.links.length > 25 ? `\n  …${p.links.length - 25} more` : '') : 'Links: none',
      p.forms.length ? 'Forms:\n' + p.forms.map((f, i) => `  [${i + 1}] ${(f.getAttribute('method') || 'GET').toUpperCase()} ${f.getAttribute('action') || '(same page)'} fields: ${fields(f)}`).join('\n') : 'Forms: none'].join('\n');
  }
  async open(userId, url, { reuse = false } = {}) {
    const s = this.sess(userId);
    if (!reuse && s.tabs.size >= MAX_TABS) throw new Error(`Tab limit (${MAX_TABS}) reached. Close a tab first.`);
    const res = await this.load(url); if (!/html|xml|text/i.test(res.type) && res.type) throw new Error(`Not a web page (${res.type}). Use browser.download for files.`);
    const id = reuse && s.active ? s.active : 't' + (++s.seq);
    const p = this.build(res, id); s.tabs.set(id, p); s.active = id; return this.summary(p);
  }
  get engine() { return 'text'; }
  closeAll() { this.sessions.clear(); }
  describeSubmit(userId, a) { const p = this.tab(userId, a.tab), f = this.formOf(p, a); return `Submit ${(f.getAttribute('method') || 'GET').toUpperCase()} form to ${f.getAttribute('action') || p.url}`; }
  screenshot() { throw new Error('Screenshots need the real-browser engine. Install Chrome or Edge (or set XOFT_BROWSER_PATH) and keep XOFT_BROWSER_ENGINE=auto.'); }
  scroll() { throw new Error('Scrolling needs the real-browser engine (Chrome/Edge). The text-mode browser reads whole pages with browser.read.'); }
  upload() { throw new Error('File uploads need the real-browser engine (Chrome/Edge).'); }
  tabs(userId) { const s = this.sess(userId); return s.tabs.size ? [...s.tabs.values()].map((p) => `${p.id === s.active ? '*' : ' '} ${p.id}: ${p.title || '(untitled)'} ${p.url}`).join('\n') : 'No open tabs.'; }
  switch(userId, id) { const s = this.sess(userId); if (!s.tabs.has(id)) throw new Error('Unknown tab'); s.active = id; return this.summary(s.tabs.get(id)); }
  close(userId, id) { const s = this.sess(userId); const t = id || s.active; if (!s.tabs.delete(t)) throw new Error('Unknown tab'); if (s.active === t) s.active = [...s.tabs.keys()].pop() || null; return `Closed ${t}.`; }
  inspect(userId, { selector, tab } = {}) {
    const p = this.tab(userId, tab); if (!selector) return this.summary(p);
    const els = [...p.document.querySelectorAll(String(selector).slice(0, 200))];
    if (!els.length) return `No elements match "${selector}".`;
    return `${els.length} match(es) for "${selector}":\n` + els.slice(0, 15).map((e, i) => `  [${i + 1}] <${e.tagName.toLowerCase()}${['id', 'class', 'name', 'type', 'href'].map((a) => e.getAttribute(a) ? ` ${a}="${String(e.getAttribute(a)).slice(0, 60)}"` : '').join('')}> ${ws(e.textContent).slice(0, 80)}`).join('\n');
  }
  extract(userId, { selector, limit = 10, tab } = {}) {
    const p = this.tab(userId, tab); const els = [...p.document.querySelectorAll(String(selector || 'body').slice(0, 200))].slice(0, Math.min(+limit || 10, 50));
    return els.length ? els.map((e, i) => `[${i + 1}] ${ws(e.textContent).slice(0, 800)}`).join('\n') : `No elements match "${selector}".`;
  }
  read(userId, { page = 1, tab } = {}) { const p = this.tab(userId, tab), n = Math.max(1, parseInt(page) || 1), size = 3000, total = Math.ceil(p.text.length / size) || 1; return `Page ${Math.min(n, total)}/${total} of ${p.url}\n${p.text.slice((Math.min(n, total) - 1) * size, Math.min(n, total) * size)}`; }
  field(p, selector) { const e = p.document.querySelector(String(selector).slice(0, 200)); if (!e || !['INPUT', 'TEXTAREA', 'SELECT'].includes(e.tagName)) throw new Error(`"${selector}" is not a form field.`); return e; }
  type(userId, { selector, value, tab }) {
    const p = this.tab(userId, tab), e = this.field(p, selector), v = String(value ?? '').slice(0, 2000);
    if (e.tagName === 'TEXTAREA') e.textContent = v;
    else if (e.tagName === 'SELECT') { const o = [...e.querySelectorAll('option')]; const hit = o.find((x) => (x.getAttribute('value') ?? ws(x.textContent)) === v); if (!hit) throw new Error('No such option'); o.forEach((x) => x.removeAttribute('selected')); hit.setAttribute('selected', ''); }
    else if (/^(checkbox|radio)$/i.test(e.getAttribute('type'))) { if (/^(true|1|yes|on)$/i.test(v)) e.setAttribute('checked', ''); else e.removeAttribute('checked'); }
    else e.setAttribute('value', v);
    return `Set ${selector}.`;
  }
  formOf(p, args) {
    if (args.form) { const f = p.forms[(parseInt(args.form) || 0) - 1]; if (!f) throw new Error('No such form'); return f; }
    const e = p.document.querySelector(String(args.selector || '').slice(0, 200)); const f = e?.closest?.('form'); if (!f) throw new Error('Element is not inside a form'); return f;
  }
  // true when a form submission needs explicit user approval
  formIsSensitive(userId, args) {
    try {
      const p = this.tab(userId, args.tab), f = this.formOf(p, args);
      const method = (f.getAttribute('method') || 'GET').toUpperCase(), action = f.getAttribute('action') || '';
      return method !== 'GET' || !!f.querySelector('input[type=password]') || SENSITIVE.test(action);
    } catch { return false; }
  }
  clickIsSensitive(userId, args) {
    try { if (args.link) return false; const p = this.tab(userId, args.tab), e = p.document.querySelector(String(args.selector || '').slice(0, 200)); const f = e && e.closest('form'); return !!f && (e.tagName === 'BUTTON' || /submit|image/i.test(e.getAttribute('type') || '')) && this.formIsSensitive(userId, { selector: args.selector, tab: args.tab }); } catch { return false; }
  }
  async submit(userId, args) {
    const p = this.tab(userId, args.tab), f = this.formOf(p, args), params = new URLSearchParams();
    for (const e of f.querySelectorAll('input,textarea,select')) {
      const n = e.getAttribute('name'); if (!n) continue; const t = (e.getAttribute('type') || 'text').toLowerCase();
      if (['submit', 'button', 'image', 'file', 'reset'].includes(t)) continue;
      if (['checkbox', 'radio'].includes(t) && e.getAttribute('checked') == null) continue;
      if (e.tagName === 'SELECT') { const o = e.querySelector('option[selected]') || e.querySelector('option'); if (o) params.append(n, o.getAttribute('value') ?? ws(o.textContent)); }
      else params.append(n, e.tagName === 'TEXTAREA' ? e.textContent : (e.getAttribute('value') ?? ''));
    }
    const method = (f.getAttribute('method') || 'GET').toUpperCase(); if (!['GET', 'POST'].includes(method)) throw new Error('Unsupported form method');
    const action = new URL(f.getAttribute('action') || p.url, p.url);
    let res;
    if (method === 'GET') { params.forEach((v, k) => action.searchParams.set(k, v)); res = await this.load(action.href, { referer: p.url }); }
    else res = await this.load(action.href, { method: 'POST', body: params.toString(), referer: p.url });
    const np = this.build(res, p.id); this.sess(userId).tabs.set(p.id, np); return this.summary(np);
  }
  async click(userId, args) {
    const p = this.tab(userId, args.tab);
    if (args.link) { const l = p.links[(parseInt(args.link) || 0) - 1]; if (!l) throw new Error('No such link number'); return this.open(userId, l.href, { reuse: true }); }
    const e = p.document.querySelector(String(args.selector || '').slice(0, 200)); if (!e) throw new Error(`No element matches "${args.selector}".`);
    const a = e.closest('a[href]'); if (a) return this.open(userId, new URL(a.getAttribute('href'), p.url).href, { reuse: true });
    if (e.closest('form') && (e.tagName === 'BUTTON' || /submit|image/i.test(e.getAttribute('type') || ''))) return this.submit(userId, { selector: args.selector, tab: args.tab });
    throw new Error('This element cannot be clicked in text-mode (JavaScript is not executed). Use links or forms.');
  }
  async download(userId, { url, path: rel }) {
    const dest = safePath(this.ws, path.join('downloads', path.basename(String(rel || new URL(url).pathname.split('/').pop() || 'download.bin'))));
    const res = await this.load(url, { maxBytes: 5_000_000 }); fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.writeFileSync(dest, res.buf);
    return `Saved ${res.buf.length} bytes to ${path.relative(this.ws, dest).replace(/\\/g, '/')}`;
  }
}

const METHODS = ['open', 'tabs', 'switch', 'close', 'inspect', 'extract', 'read', 'type', 'click', 'submit', 'download', 'scroll', 'screenshot', 'upload', 'formIsSensitive', 'clickIsSensitive', 'describeSubmit'];
// Chooses the real browser (Chrome/Edge via playwright-core) when available and falls back to the text-mode engine.
export class BrowserFacade {
  constructor({ workspace, env = process.env }) {
    this.env = env; this.mode = String(env.XOFT_BROWSER_ENGINE || 'auto').toLowerCase(); const allowPrivate = env.XOFT_ALLOW_PRIVATE_FETCH === 'true';
    this.text = new BrowserManager({ workspace, allowPrivate }); this.exe = this.mode === 'text' ? null : findChrome(env); this.reason = this.mode === 'text' ? 'Forced to text mode (XOFT_BROWSER_ENGINE=text)' : (this.exe ? '' : 'No Chrome/Edge found. Install one or set XOFT_BROWSER_PATH.');
    this.pw = this.exe ? new PlaywrightBrowser({ workspace, allowPrivate, executablePath: this.exe, headless: env.XOFT_BROWSER_HEADLESS !== 'false', args: String(env.XOFT_BROWSER_ARGS || '').split(/\s+/).filter(Boolean) }) : null; this.chosen = null;
    for (const m of METHODS) this[m] = async (...a) => (await this.pick())[m](...a);
  }
  async pick() {
    if (this.chosen) return this.chosen;
    if (this.pw) { try { await this.pw.launch(); this.chosen = this.pw; return this.pw; } catch (e) { this.reason = 'Real browser unavailable: ' + e.message.split('\n')[0]; if (this.mode === 'playwright') throw new Error(this.reason); } }
    else if (this.mode === 'playwright') throw new Error(this.reason);
    this.chosen = this.text; return this.text;
  }
  info() { return { mode: this.mode, engine: this.chosen ? this.chosen.engine : (this.pw ? 'playwright (not started yet)' : 'text'), executable: this.exe, reason: this.reason }; }
  async closeAll() { this.text.closeAll(); await this.pw?.closeAll(); this.chosen = null; }
}
export const createBrowser = (opts) => new BrowserFacade(opts);
