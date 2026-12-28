import { uid } from './store.js';
import { checkMessage, sendMail, searchMail, readMail, verifySmtp, verifyImap } from './email.js';
import { storageFor } from './storage.js';
import { transcribe, synthesize, wav } from './speech.js';

const T = 10000;
export const CATALOG = {
  searxng: { kind: 'search', label: 'SearXNG (self-hosted web search)', paid: false, implemented: true, fields: [{ k: 'baseUrl', label: 'Base URL, e.g. http://127.0.0.1:8080' }] },
  brave: { kind: 'search', label: 'Brave Search API', paid: 'Has a limited free plan but may require an account and card; check Brave pricing', implemented: true, fields: [{ k: 'apiKey', label: 'API key', secret: true }, { k: 'endpoint', label: 'API endpoint (optional)', optional: true }] },
  webhook: { kind: 'notify', label: 'Generic webhook (JSON POST)', paid: false, implemented: true, fields: [{ k: 'url', label: 'Webhook URL' }, { k: 'token', label: 'Bearer token (optional)', secret: true, optional: true }] },
  ntfy: { kind: 'notify', label: 'ntfy push notifications', paid: false, implemented: true, fields: [{ k: 'baseUrl', label: 'Server (https://ntfy.sh)', optional: true }, { k: 'topic', label: 'Topic' }] },
  telegram: { kind: 'messaging', label: 'Telegram bot', paid: false, implemented: true, fields: [{ k: 'botToken', label: 'Bot token', secret: true }, { k: 'chatId', label: 'Chat ID' }, { k: 'apiBase', label: 'API base (optional)', optional: true }] },
  ics: { kind: 'calendar', label: 'Calendar (read-only ICS feed URL)', paid: false, implemented: true, fields: [{ k: 'url', label: 'ICS feed URL', secret: true }] },
  email: { kind: 'email', label: 'Email (SMTP send + IMAP read)', paid: false, implemented: true, fields: [{ k: 'smtpHost', label: 'SMTP host, e.g. smtp.gmail.com' }, { k: 'smtpPort', label: 'SMTP port (587)', optional: true }, { k: 'security', label: 'SMTP security', optional: true, options: ['starttls', 'ssl', 'none'] }, { k: 'imapHost', label: 'IMAP host (needed to read mail)', optional: true }, { k: 'imapPort', label: 'IMAP port (993)', optional: true }, { k: 'imapSecurity', label: 'IMAP security', optional: true, options: ['ssl', 'starttls', 'none'] }, { k: 'user', label: 'Username / email address' }, { k: 'password', label: 'Password or app password', secret: true }, { k: 'from', label: 'From address (optional)', optional: true }] },
  s3: { kind: 'storage', label: 'S3-compatible storage (AWS S3, Cloudflare R2, Backblaze B2, MinIO)', paid: 'Providers usually bill for storage/requests; some have free tiers (often need a card)', implemented: true, fields: [{ k: 'endpoint', label: 'Endpoint URL (blank = AWS)', optional: true }, { k: 'region', label: 'Region (us-east-1, or auto for R2)', optional: true }, { k: 'bucket', label: 'Bucket' }, { k: 'accessKeyId', label: 'Access key ID' }, { k: 'secretAccessKey', label: 'Secret access key', secret: true }] },
  webdav: { kind: 'storage', label: 'WebDAV storage (Nextcloud, ownCloud, many NAS)', paid: false, implemented: true, fields: [{ k: 'url', label: 'WebDAV base URL' }, { k: 'username', label: 'Username' }, { k: 'password', label: 'Password / app password', secret: true }] },
  stt_openai: { kind: 'stt', label: 'Speech-to-text: OpenAI-compatible (OpenAI Whisper, Groq, local faster-whisper servers)', paid: 'OpenAI and Groq bill per audio minute (Groq has a limited free tier); a local server is free', implemented: true, fields: [{ k: 'baseUrl', label: 'Base URL, e.g. https://api.openai.com/v1' }, { k: 'apiKey', label: 'API key (blank for local servers)', secret: true, optional: true }, { k: 'model', label: 'Model (whisper-1)', optional: true }] },
  stt_gemini: { kind: 'stt', label: 'Speech-to-text: Google Gemini', paid: 'Gemini has a free tier with rate limits; paid use is billed per token', implemented: true, fields: [{ k: 'apiKey', label: 'Gemini API key', secret: true }, { k: 'model', label: 'Model (gemini-2.0-flash)', optional: true }, { k: 'baseUrl', label: 'API base (optional)', optional: true }] },
  tts_openai: { kind: 'tts', label: 'Text-to-speech: OpenAI-compatible (OpenAI, local Kokoro/Piper servers)', paid: 'OpenAI bills per character; a local server is free', implemented: true, fields: [{ k: 'baseUrl', label: 'Base URL, e.g. https://api.openai.com/v1' }, { k: 'apiKey', label: 'API key (blank for local servers)', secret: true, optional: true }, { k: 'model', label: 'Model (tts-1)', optional: true }, { k: 'voice', label: 'Voice (alloy)', optional: true }] },
  gdrive: { kind: 'storage', label: 'Google Drive / Dropbox / OneDrive', implemented: false, note: 'Not available: these need an OAuth app registration. Use S3 or WebDAV, or a sync folder.', fields: [] }
};
const isUrl = (u) => /^https?:\/\/[^\s]+$/i.test(u);
const j = async (url, init = {}) => { const r = await fetch(url, { ...init, signal: AbortSignal.timeout(T) }); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r; };

function parseIcs(text) {
  const lines = text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/), ev = []; let cur = null;
  for (const l of lines) {
    if (l === 'BEGIN:VEVENT') cur = {}; else if (l === 'END:VEVENT') { if (cur?.start) ev.push(cur); cur = null; }
    else if (cur) { const m = l.match(/^([A-Z-]+)(?:;[^:]*)?:(.*)$/); if (!m) continue;
      if (m[1] === 'SUMMARY') cur.title = m[2].replace(/\\,/g, ',').replace(/\\n/g, ' ');
      if (m[1] === 'LOCATION') cur.location = m[2].replace(/\\,/g, ',');
      if (m[1] === 'DTSTART') { const d = m[2].match(/^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)(Z?))?$/); if (d) { cur.allDay = !d[4]; cur.start = d[4] ? (d[7] ? Date.UTC(+d[1], d[2] - 1, +d[3], +d[4], +d[5], +d[6]) : new Date(+d[1], d[2] - 1, +d[3], +d[4], +d[5], +d[6]).getTime()) : new Date(+d[1], d[2] - 1, +d[3]).getTime(); } } }
  }
  return ev;
}

export class Integrations {
  constructor(store, box) { this.store = store; this.box = box; }
  catalog() { return Object.entries(CATALOG).map(([id, c]) => ({ id, ...c })); }
  list(userId) { return this.store.data.integrations.filter((i) => i.userId === userId).map((i) => ({ id: i.id, type: i.type, kind: CATALOG[i.type].kind, name: i.name, enabled: i.enabled, config: Object.fromEntries(CATALOG[i.type].fields.map((f) => [f.k, f.secret ? (i.enc[f.k] ? '••••' : '') : (i.plain[f.k] || '')])) })); }
  add(userId, { type, name, config = {} }) {
    const c = CATALOG[type]; if (!c) throw new Error('Unknown integration type'); if (!c.implemented) throw new Error(c.note || 'Not implemented');
    const plain = {}, enc = {};
    for (const f of c.fields) {
      const v = String(config[f.k] ?? '').trim(); if (!v && !f.optional) throw new Error(`${f.label || f.k} is required`);
      if (/url$|^endpoint$|^apiBase$/i.test(f.k) && v && !isUrl(v)) throw new Error(`${f.k} must be an http(s) URL`);
      if (f.options && v && !f.options.includes(v)) throw new Error(`${f.k} must be one of ${f.options.join(', ')}`);
      if (v) (f.secret ? enc : plain)[f.k] = f.secret ? this.box.enc(v) : v;
    }
    const i = { id: uid('i_'), userId, type, name: String(name || c.label).slice(0, 60), enabled: true, plain, enc, createdAt: Date.now() };
    this.store.data.integrations.push(i); this.store.save(); return this.list(userId).find((x) => x.id === i.id);
  }
  update(userId, id, { enabled }) { const i = this.store.data.integrations.find((x) => x.id === id && x.userId === userId); if (!i) throw new Error('Integration not found'); if (enabled !== undefined) i.enabled = !!enabled; this.store.save(); return this.list(userId).find((x) => x.id === id); }
  remove(userId, id) { const n = this.store.data.integrations.length; this.store.data.integrations = this.store.data.integrations.filter((i) => !(i.id === id && i.userId === userId)); if (n === this.store.data.integrations.length) throw new Error('Integration not found'); this.store.save(); }
  cfg(i) { return { ...i.plain, ...Object.fromEntries(Object.entries(i.enc).map(([k, v]) => [k, this.box.dec(v)])) }; }
  of(userId, kinds, id) { return this.store.data.integrations.filter((i) => i.userId === userId && i.enabled && kinds.includes(CATALOG[i.type].kind) && (!id || i.id === id)); }
  async search(userId, query, limit = 5) {
    const list = this.of(userId, ['search']); if (!list.length) throw new Error('No search provider configured. Add SearXNG or Brave under Integrations.');
    const errs = [];
    for (const i of list) {
      const c = this.cfg(i);
      try {
        let rows;
        if (i.type === 'searxng') { const d = await (await j(`${c.baseUrl.replace(/\/$/, '')}/search?${new URLSearchParams({ q: query, format: 'json' })}`)).json(); rows = (d.results || []).map((x) => ({ title: x.title, url: x.url, snippet: x.content })); }
        else { const d = await (await j(`${(c.endpoint || 'https://api.search.brave.com').replace(/\/$/, '')}/res/v1/web/search?${new URLSearchParams({ q: query, count: String(limit) })}`, { headers: { 'x-subscription-token': c.apiKey, accept: 'application/json' } })).json(); rows = (d.web?.results || []).map((x) => ({ title: x.title, url: x.url, snippet: x.description })); }
        rows = rows.slice(0, limit); if (!rows.length) return `No results for '${query}' (${i.name}).`;
        return `Web results for '${query}' via ${i.name}:\n` + rows.map((r, n) => `[${n + 1}] ${String(r.title).replace(/<[^>]+>/g, '')}\n    ${r.url}\n    ${String(r.snippet || '').replace(/<[^>]+>/g, '').slice(0, 220)}`).join('\n');
      } catch (e) { errs.push(`${i.name}: ${e.message}`); }
    }
    throw new Error('All search providers failed: ' + errs.join('; '));
  }
  async notify(userId, message, id) {
    const list = this.of(userId, ['notify', 'messaging'], id); if (!list.length) throw new Error('No notification integration configured.');
    const i = list[0], c = this.cfg(i), text = String(message).slice(0, 1500);
    if (i.type === 'webhook') await j(c.url, { method: 'POST', headers: { 'content-type': 'application/json', ...(c.token && { authorization: `Bearer ${c.token}` }) }, body: JSON.stringify({ text, source: 'xoft' }) });
    else if (i.type === 'ntfy') await j(`${(c.baseUrl || 'https://ntfy.sh').replace(/\/$/, '')}/${encodeURIComponent(c.topic)}`, { method: 'POST', body: text });
    else await j(`${(c.apiBase || 'https://api.telegram.org').replace(/\/$/, '')}/bot${c.botToken}/sendMessage`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chat_id: c.chatId, text }) });
    return `Sent via ${i.name}.`;
  }
  async calendar(userId, days = 7) {
    const list = this.of(userId, ['calendar']); if (!list.length) throw new Error('No calendar configured. Add an ICS feed under Integrations.');
    const now = Date.now(), end = now + Math.min(Math.max(+days || 7, 1), 60) * 864e5, out = [];
    for (const i of list) { const ev = parseIcs(await (await j(this.cfg(i).url)).text()); out.push(...ev.filter((e) => e.start >= now - 36e5 && e.start <= end)); }
    out.sort((a, b) => a.start - b.start);
    return out.length ? `Upcoming events (next ${days} days; recurring events are not expanded):\n` + out.slice(0, 25).map((e) => `- ${new Date(e.start).toLocaleString()}${e.allDay ? ' (all day)' : ''}: ${e.title || '(untitled)'}${e.location ? ' @ ' + e.location : ''}`).join('\n') : 'No upcoming events.';
  }
  one(userId, kinds, id, what) { const i = this.of(userId, kinds, id)[0]; if (!i) throw new Error(`No ${what} integration configured.`); return i; }
  sentLog = new Map();
  async emailSend(userId, msg, id) {
    const i = this.one(userId, ['email'], id, 'email'), m = checkMessage(msg), max = +process.env.XOFT_EMAIL_PER_HOUR || 20, now = Date.now();
    const log = (this.sentLog.get(userId) || []).filter((t) => now - t < 3600e3); if (log.length >= max) throw new Error(`Email rate limit reached (${max} per hour).`);
    const out = await sendMail(this.cfg(i), m); log.push(now); this.sentLog.set(userId, log); return out;
  }
  async emailSearch(userId, a, id) { return searchMail(this.cfg(this.one(userId, ['email'], id, 'email')), a); }
  async emailRead(userId, a, id) { return readMail(this.cfg(this.one(userId, ['email'], id, 'email')), a); }
  storageClient(userId, id) { const i = this.one(userId, ["storage"], id, 'storage'); return { name: i.name, api: storageFor(i.type, this.cfg(i)) }; }
  async test(userId, id) {
    const i = this.store.data.integrations.find((x) => x.id === id && x.userId === userId); if (!i) throw new Error('Integration not found');
    try {
      const k = CATALOG[i.type].kind;
      if (k === 'search') await this.search(userId, 'test', 1); else if (k === 'calendar') await this.calendar(userId, 1);
      else if (k === 'stt') await transcribe(i.type, this.cfg(i), wav(Buffer.alloc(16000), 16000)); else if (k === 'tts') await synthesize(this.cfg(i), 'test');
      else if (k === 'email') { const c = this.cfg(i); await verifySmtp(c); await verifyImap(c); } else if (k === 'storage') await storageFor(i.type, this.cfg(i)).list(''); else await this.notify(userId, 'XOFT test message', id);
      return { ok: true };
    } catch (e) { return { ok: false, error: e.message }; }
  }
}
