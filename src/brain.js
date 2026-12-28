import fs from 'node:fs';
import path from 'node:path';
import { uid } from './store.js';
import { HTTP_HELP, assertFree, catalogue, keyStatus, pickFree, noteResult, AUTO } from './openrouter.js';

const MIME = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };
// Messages may carry `images: [absolutePath]`; they are sent only to providers (never to the offline engine) and skipped when > 3 MB.
export function loadImages(m) {
  return (m.images || []).flatMap((p) => { try { if (fs.statSync(p).size > 3_000_000) return []; return [{ mime: MIME[path.extname(p).toLowerCase()] || 'image/png', data: fs.readFileSync(p).toString('base64') }]; } catch { return []; } });
}

const retryable = (e) => e.status === 408 || e.status === 429 || e.status >= 500 || e.name === 'TimeoutError' || e.name === 'TypeError' || e.code === 'ETIMEDOUT';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const approxTokens = (s) => Math.ceil(String(s).length / 4);

export const PROVIDER_TYPES = ['gemini', 'openai', 'ollama', 'openrouter'];
const DEFAULT_MODELS = { gemini: 'gemini-2.0-flash', openai: 'gpt-4o-mini', ollama: 'llama3.2', openrouter: AUTO }; // free models change often: XOFT picks from the live list
const DEFAULT_URLS = { gemini: 'https://generativelanguage.googleapis.com', openai: 'https://api.openai.com/v1', ollama: 'http://127.0.0.1:11434', openrouter: 'https://openrouter.ai/api/v1' };
const isLocal = (p) => p.type === 'ollama' && !/cloud$/i.test(p.model) && /^https?:\/\/(localhost|127\.\d+\.\d+\.\d+|\[::1\])(:\d+)?(\/|$)/i.test(p.baseUrl);
const httpError = (res) => Object.assign(new Error(`Provider HTTP ${res.status}${HTTP_HELP[res.status] ? ` (${HTTP_HELP[res.status]})` : ''}`), { status: res.status, retryAfter: Number(res.headers.get('retry-after')) || 0 });

async function http(url, init, signal, timeoutMs) {
  const sig = AbortSignal.any([AbortSignal.timeout(timeoutMs), ...(signal ? [signal] : [])]);
  const res = await fetch(url, { ...init, signal: sig });
  if (!res.ok) throw httpError(res);
  return res.json();
}

// Request builders are shared by blocking and streaming calls so the two can never drift apart.
const imgs = (m) => loadImages(m);
const builders = {
  gemini(p, key, messages, stream) {
    const sys = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n');
    const contents = messages.filter((m) => m.role !== 'system').map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }, ...imgs(m).map((i) => ({ inlineData: { mimeType: i.mime, data: i.data } }))] }));
    return { url: `${p.baseUrl}/v1beta/models/${encodeURIComponent(p.model)}:${stream ? 'streamGenerateContent?alt=sse' : 'generateContent'}`, headers: { 'content-type': 'application/json', 'x-goog-api-key': key }, body: { contents, ...(sys && { system_instruction: { parts: [{ text: sys }] } }) } };
  },
  openai(p, key, messages, stream) {
    return { url: `${p.baseUrl.replace(/\/$/, '')}/chat/completions`, headers: { 'content-type': 'application/json', ...(key && { authorization: `Bearer ${key}` }) },
      body: { model: p.model, ...(stream && { stream: true }), messages: messages.map((m) => { const im = imgs(m); return im.length ? { role: m.role, content: [{ type: 'text', text: m.content }, ...im.map((i) => ({ type: 'image_url', image_url: { url: `data:${i.mime};base64,${i.data}` } }))] } : { role: m.role, content: m.content }; }) } };
  },
  openrouter(p, key, messages, stream) {
    const r = builders.openai(p, key, messages, stream);
    return { ...r, headers: { ...r.headers, 'x-title': 'XOFT AI' } };
  },
  ollama(p, key, messages, stream) {
    return { url: `${p.baseUrl.replace(/\/$/, '')}/api/chat`, headers: { 'content-type': 'application/json' },
      body: { model: p.model, stream: !!stream, messages: messages.map((m) => { const im = imgs(m); return im.length ? { role: m.role, content: m.content, images: im.map((i) => i.data) } : { role: m.role, content: m.content }; }) } };
  }
};
const extract = {
  gemini: (j) => j.candidates?.[0]?.content?.parts?.map((x) => x.text).join('') || '',
  openai: (j) => j.choices?.[0]?.message?.content || '',
  ollama: (j) => j.message?.content || ''
};
extract.openrouter = extract.openai;
const callers = Object.fromEntries(Object.keys(builders).map((k) => [k, async (p, key, messages, signal, t) => { const r = builders[k](p, key, messages, false); return extract[k](await http(r.url, { method: 'POST', headers: r.headers, body: JSON.stringify(r.body) }, signal, t)); }]));

// One streamed line -> the text it carries (SSE `data:` lines for Gemini/OpenAI, NDJSON for Ollama).
function lineText(k, line) {
  let o;
  if (k === 'ollama') { if (!line.trim()) return ''; try { o = JSON.parse(line); } catch { return ''; } if (o.error) throw new Error(String(o.error).slice(0, 200)); return o.message?.content || ''; }
  if (!line.startsWith('data:')) return '';
  const d = line.slice(5).trim(); if (!d || d === '[DONE]') return '';
  try { o = JSON.parse(d); } catch { return ''; }
  if (o.error) throw new Error(String(o.error.message || o.error).slice(0, 200));
  return k === 'gemini' ? extract.gemini(o) : (o.choices?.[0]?.delta?.content || '');
}

// Streams a reply, calling onDelta for each piece. `headerMs` limits the wait for the first byte; `idleMs` the silence between pieces.
async function streamProvider(k, p, key, messages, signal, onDelta, { headerMs, idleMs }) {
  const r = builders[k](p, key, messages, true), ac = new AbortController(); let timer;
  const arm = (ms) => { clearTimeout(timer); timer = setTimeout(() => ac.abort(Object.assign(new Error('Provider timed out'), { name: 'TimeoutError' })), ms); };
  arm(headerMs);
  try {
    const res = await fetch(r.url, { method: 'POST', headers: r.headers, body: JSON.stringify(r.body), signal: AbortSignal.any([ac.signal, ...(signal ? [signal] : [])]) });
    if (!res.ok) throw httpError(res);
    if (k !== 'ollama' && !/event-stream/.test(res.headers.get('content-type') || '')) { const t = extract[k](await res.json()); if (t) onDelta(t); return t; } // a server that ignored stream=true
    const dec = new TextDecoder(); let buf = '', full = '';
    const take = (line) => { const t = lineText(k, line.replace(/\r$/, '')); if (t) { full += t; onDelta(t); } };
    for await (const chunk of res.body) { arm(idleMs); buf += dec.decode(chunk, { stream: true }); let i; while ((i = buf.indexOf('\n')) >= 0) { take(buf.slice(0, i)); buf = buf.slice(i + 1); } }
    if (buf.trim()) take(buf);
    return full;
  } finally { clearTimeout(timer); }
}

// Offline rule-based provider: keeps XOFT usable (and testable) with no API keys.
function builtin(messages) {
  const last = messages[messages.length - 1]?.content || '';
  const tr = last.match(/^TOOL_RESULT (\S+):\n<untrusted>\n?([\s\S]*?)\n?<\/untrusted>/);
  if (tr) return `Result of ${tr[1]}:\n${tr[2]}`;
  const t = last.trim(); let m;
  const tool = (name, args) => `TOOL: ${JSON.stringify({ name, args })}`;
  if ((m = t.match(/^remember(?: that)?[:,]?\s+(.+)/is))) return tool('memory.save', { text: m[1], category: /prefer|like|always|never/i.test(m[1]) ? 'preference' : 'long_term' });
  if ((m = t.match(/^(?:what do you (?:remember|know) about|recall)\s+(.+?)\??$/is))) return tool('memory.search', { query: m[1] });
  if ((m = t.match(/^(?:calculate|calc|compute)\s+(.+)/is))) return tool('math.calc', { expression: m[1] });
  if (/\b(what(?:'s| is) the time|what time is it|current time|what day is it|today'?s date)\b/i.test(t)) return tool('time.now', {});
  if (/^system info|^how is the system/i.test(t)) return tool('system.info', {});
  if (/^list (?:my )?files/i.test(t)) return tool('files.list', { path: '.' });
  if ((m = t.match(/^read file\s+(\S+)/i))) return tool('files.read', { path: m[1] });
  if ((m = t.match(/^write file\s+(\S+?):\s*([\s\S]+)/i))) return tool('files.write', { path: m[1], content: m[2] });
  if ((m = t.match(/^delete file\s+(\S+)/i))) return tool('files.delete', { path: m[1] });
  if ((m = t.match(/^fetch\s+(https?:\/\/\S+)/i))) return tool('web.fetch', { url: m[1] });
  if ((m = t.match(/^(?:open|browse)\s+(https?:\/\/\S+)/i))) return tool('browser.open', { url: m[1] });
  if (/^(?:desktop|screen) screenshot|^screenshot of the (?:screen|desktop)/i.test(t)) return tool('computer.screenshot', {});
  if ((m = t.match(/^move mouse to\s+(\d+)[ ,]+(\d+)/i))) return tool('computer.mouse', { action: 'move', x: m[1], y: m[2] });
  if ((m = t.match(/^(double click|right click|click) at\s+(\d+)[ ,]+(\d+)/i))) return tool('computer.mouse', { action: { 'double click': 'double', 'right click': 'right', click: 'click' }[m[1].toLowerCase()], x: m[2], y: m[3] });
  if ((m = t.match(/^type text:\s*([\s\S]+)/i))) return tool('computer.type', { text: m[1] });
  if ((m = t.match(/^press key\s+(\S+)/i))) return tool('computer.key', { combo: m[1] });
  if (/^list windows/i.test(t)) return tool('computer.windows', {});
  if ((m = t.match(/^click button\s+(\d+)/i))) return tool('browser.click', { button: m[1] });
  if ((m = t.match(/^scroll\s+(up|down|top|bottom)/i))) return tool('browser.scroll', { direction: m[1].toLowerCase() });
  if (/^(?:take a )?(?:page |browser )?screenshot(?: of the page)?\s*$/i.test(t)) return tool('browser.screenshot', {});
  if ((m = t.match(/^upload\s+(\S+)\s+to\s+(\S.*)/i))) return tool('browser.upload', { path: m[1], selector: m[2] });
  if ((m = t.match(/^type\s+"([^"]*)"\s+into\s+(\S.*)/i))) return tool('browser.type', { value: m[1], selector: m[2] });
  if ((m = t.match(/^click link\s+(\d+)/i))) return tool('browser.click', { link: m[1] });
  if ((m = t.match(/^click\s+(\S.*)/i))) return tool('browser.click', { selector: m[1] });
  if ((m = t.match(/^extract\s+(\S.*)/i))) return tool('browser.extract', { selector: m[1] });
  if ((m = t.match(/^submit form\s+(\d+)/i))) return tool('browser.submit', { form: m[1] });
  if ((m = t.match(/^inspect(?: page)?(?:\s+(\S.*))?$/i))) return tool('browser.inspect', m[1] ? { selector: m[1] } : {});
  if ((m = t.match(/^code write\s+(\S+?):\s*([\s\S]+)/i))) return tool('code.write', { path: m[1], content: m[2] });
  if ((m = t.match(/^code tree(?:\s+(\S+))?/i))) return tool('code.tree', { path: m[1] || '.' });
  if ((m = t.match(/^rollback\s+(\S+)/i))) return tool('code.rollback', { changeId: m[1] });
  if ((m = t.match(/^run tests(?: in (\S+))?(?: with (\S+))?/i))) return tool('code.test', { path: m[1] || '.', runner: m[2] || 'node-test' });
  if ((m = t.match(/^git commit\s+(\S+):\s*(.+)/i))) return tool('git.commit', { path: m[1], message: m[2] });
  if ((m = t.match(/^git (status|log|diff|init)(?:\s+(\S+))?/i))) return tool('git.' + m[1].toLowerCase(), { path: m[2] || '.' });
  if ((m = t.match(/^organi[sz]e files(?: in (\S+))?/i))) return tool('files.organize', { path: m[1] || '.' });
  if ((m = t.match(/^move file\s+(\S+)\s+to\s+(\S+)/i))) return tool('files.move', { from: m[1], to: m[2] });
  if ((m = t.match(/^search files for\s+(.+)/i))) return tool('files.search', { query: m[1] });
  if ((m = t.match(/^email to\s+(\S+)\s+subject:\s*(.+?)\s+body:\s*([\s\S]+)/i))) return tool('email.send', { to: m[1], subject: m[2], body: m[3] });
  if ((m = t.match(/^(?:check |search )?(?:my )?(?:email|inbox|mail)(?:\s+for\s+(.+))?$/i))) return tool('email.search', m[1] ? { query: m[1] } : {});
  if ((m = t.match(/^read (?:email|mail)\s+(\d+)/i))) return tool('email.read', { uid: m[1] });
  if ((m = t.match(/^cloud list(?:\s+(\S+))?/i))) return tool('storage.list', m[1] ? { prefix: m[1] } : {});
  if ((m = t.match(/^cloud download\s+(\S+)/i))) return tool('storage.get', { key: m[1] });
  if ((m = t.match(/^cloud upload\s+(\S+)\s+as\s+(\S+)/i))) return tool('storage.put', { path: m[1], key: m[2] });
  if (/^list apps/i.test(t)) return tool('apps.list', {});
  if ((m = t.match(/^launch\s+(.+)/i))) return tool('apps.launch', { name: m[1].trim() });
  if ((m = t.match(/^search the web for\s+(.+)/i))) return tool('search.web', { query: m[1] });
  if ((m = t.match(/^research\s+(.+)/i))) return tool('research.report', { topic: m[1] });
  if ((m = t.match(/^notify:\s*(.+)/i))) return tool('notify.send', { message: m[1] });
  if (/^(upcoming events|what'?s on my calendar|my calendar)/i.test(t)) return tool('calendar.upcoming', {});
  if ((m = t.match(/^(?:search (?:my )?(?:knowledge|documents)(?: for)?|what do my documents say about)\s+(.+?)\??$/is))) return tool('knowledge.search', { query: m[1] });
  if ((m = t.match(/^(?:what(?:'s| is) the )?weather (?:in|for|at)\s+(.+?)\??$/i))) return tool('weather.current', { city: m[1] });
  if ((m = t.match(/^wikipedia\s+(.+)/i))) return tool('wikipedia.lookup', { query: m[1] });
  if ((m = t.match(/^(?:search )?(?:hacker ?news)\s+(.+)/i))) return tool('hackernews.search', { query: m[1] });
  if ((m = t.match(/^(?:search )?arxiv\s+(.+)/i))) return tool('arxiv.search', { query: m[1] });
  if ((m = t.match(/^(?:search )?stack ?overflow\s+(.+)/i))) return tool('stackoverflow.search', { query: m[1] });
  if ((m = t.match(/^delegate to (\w+):\s*([\s\S]+)/i))) return tool('delegate', { agent: m[1], input: m[2] });
  return 'XOFT is running in offline mode (no AI provider is configured or reachable), so I can only handle direct commands: remember …, what do you remember about …, calculate …, what time is it, list files, read file <path>, write file <path>: <text>, delete file <path>, fetch <url>, search knowledge <topic>, system info, weather in <city>, code write/tree, run tests, git status, organize files, launch <app>, open <url>, research <topic>, wikipedia <topic>, hackernews/arxiv/stackoverflow <query>. Add a Gemini, OpenAI-compatible or Ollama provider in Settings → Providers for full conversation.';
}

export class Brain {
  constructor(store, box) { this.store = store; this.box = box; }
  list() { return this.store.data.providers.map(({ apiKeyEnc, ...p }) => ({ ...p, hasKey: !!apiKeyEnc, health: this.store.data.health[p.id] || null, usage: this.store.data.usage[p.id] || { requests: 0, tokens: 0, errors: 0 } })); }
  add(cfg) {
    if (!PROVIDER_TYPES.includes(cfg.type)) throw new Error('Provider type must be one of ' + PROVIDER_TYPES.join(', '));
    if (cfg.baseUrl !== undefined && (typeof cfg.baseUrl !== 'string' || !/^https?:\/\/\S+$/.test(cfg.baseUrl))) throw new Error('baseUrl must be an http(s) URL');
    for (const k of ['name', 'model', 'apiKey']) if (cfg[k] !== undefined && typeof cfg[k] !== 'string') throw new Error(`${k} must be a string`);
    const p = {
      id: uid('p_'), type: cfg.type, name: String(cfg.name || cfg.type).slice(0, 60), baseUrl: cfg.baseUrl || DEFAULT_URLS[cfg.type],
      model: cfg.model || DEFAULT_MODELS[cfg.type], enabled: cfg.enabled !== false, isDefault: false, priority: this.store.data.providers.length,
      apiKeyEnc: cfg.apiKey ? this.box.enc(String(cfg.apiKey)) : null
    };
    if (!this.store.data.providers.some((x) => x.isDefault)) p.isDefault = true;
    this.store.data.providers.push(p); this.store.save(); return this.list().find((x) => x.id === p.id);
  }
  update(id, cfg) {
    const p = this.store.data.providers.find((x) => x.id === id); if (!p) throw new Error('Provider not found');
    const text = (v, label, max) => { if (typeof v !== 'string' || !v.trim()) throw new Error(`${label} must be a non-empty string`); return v.trim().slice(0, max); };
    const before = { ...p };
    try {
    if (cfg.name !== undefined) p.name = text(cfg.name, 'Name', 60);
    if (cfg.model !== undefined) p.model = text(cfg.model, 'Model', 100);
    if (cfg.baseUrl !== undefined) {
      if (typeof cfg.baseUrl !== 'string' || !/^https?:\/\/\S+$/.test(cfg.baseUrl)) throw new Error('baseUrl must be an http(s) URL');
      const bare = (u) => u.replace(/\/+$/, '');
      if (p.apiKeyEnc && !cfg.apiKey && bare(cfg.baseUrl) !== bare(p.baseUrl)) throw new Error('Enter the API key again to change the base URL');
      p.baseUrl = cfg.baseUrl;
    }
    if (cfg.enabled !== undefined) p.enabled = !!cfg.enabled;
    if (cfg.priority !== undefined) { const n = Number(cfg.priority); if (!Number.isInteger(n) || n < 0 || n > 100) throw new Error('priority must be a whole number from 0 to 100'); p.priority = n; }
    if (cfg.apiKey !== undefined && typeof cfg.apiKey !== 'string') throw new Error('apiKey must be a string');
    if (cfg.apiKey) p.apiKeyEnc = this.box.enc(String(cfg.apiKey));
    } catch (e) { Object.assign(p, before); throw e; }
    if (cfg.isDefault) this.store.data.providers.forEach((x) => { x.isDefault = x.id === id; });
    this.store.save(); return this.list().find((x) => x.id === id);
  }
  remove(id) {
    const d = this.store.data; const was = d.providers.find((p) => p.id === id);
    d.providers = d.providers.filter((p) => p.id !== id);
    if (was?.isDefault && d.providers[0]) d.providers[0].isDefault = true;
    this.store.save();
  }
  chain(preferredId) {
    const ps = this.store.data.providers.filter((p) => p.enabled && (!this.freeOnly() || p.type === 'openrouter' || isLocal(p))).sort((a, b) => (b.isDefault - a.isDefault) || (a.priority - b.priority));
    if (preferredId) ps.sort((a, b) => (b.id === preferredId) - (a.id === preferredId));
    return ps;
  }
  freeOnly() { return !!this.store.data.settings?.freeOnly; }
  setFreeOnly(on) { (this.store.data.settings ||= {}).freeOnly = !!on; this.store.save(); return this.freeOnly(); }
  // Called before every request to a provider; throws if the request must not be sent.
  async guard(p, key, signal) {
    if (p.type !== 'openrouter') return;
    if (!p.model) throw new Error('choose an OpenRouter model first');
    if (p.model === AUTO) throw new Error('automatic selection did not choose a model');
    if (this.freeOnly()) await assertFree(p, key, signal);
  }
  // One entry per model to try. A fixed model is a single entry; "auto" expands to several free models.
  async targets(p, key, messages, signal) {
    if (p.type !== 'openrouter' || p.model !== AUTO) return [p];
    return (await pickFree(p, key, messages, signal)).map((model) => ({ ...p, model, auto: true }));
  }
  openRouter(id) {
    const p = this.store.data.providers.find((x) => x.id === id && x.type === 'openrouter'); if (!p) throw new Error('OpenRouter provider not found');
    return { p, key: p.apiKeyEnc ? this.box.dec(p.apiKeyEnc) : '' };
  }
  models(id) { const { p, key } = this.openRouter(id); return catalogue(p, key); }
  quota(id) { const { p, key } = this.openRouter(id); return keyStatus(p, key); }
  offline(messages, errors) {
    const text = builtin(messages);
    return this.freeOnly() && errors.length && text.startsWith('XOFT is running in offline mode') ? `${text}\nFree-only mode is on. ${errors.at(-1)}` : text;
  }
  record(id, ok, tokens = 0, err, model) {
    const u = (this.store.data.usage[id] ||= { requests: 0, tokens: 0, errors: 0 });
    u.requests++; u.tokens += tokens; if (!ok) u.errors++;
    this.store.data.health[id] = { ok, at: Date.now(), error: ok ? null : String(err).slice(0, 160), model: model || this.store.data.health[id]?.model || null };
    this.store.save();
  }
  async complete(messages, { providerId, signal, timeoutMs = 30000, attempts = 2 } = {}) {
    const errors = [];
    for (const p of this.chain(providerId)) {
      let key = ''; try { key = p.apiKeyEnc ? this.box.dec(p.apiKeyEnc) : ''; } catch (e) { this.record(p.id, false, 0, e.message); errors.push(`${p.name}: ${e.message}`); continue; }
      if (p.type !== 'ollama' && !key && p.type === 'gemini') { errors.push(`${p.name}: no API key`); continue; }
      let targets; try { targets = await this.targets(p, key, messages, signal); } catch (e) { if (signal?.aborted) throw new Error('Cancelled'); this.record(p.id, false, 0, e.message); errors.push(`${p.name}: ${e.message}`); continue; }
      next: for (const q of targets) for (let a = 1, max = q.auto ? 1 : attempts; a <= max; a++) {
        const t0 = Date.now();
        try {
          await this.guard(q, key, signal);
          const text = await callers[q.type](q, key, messages, signal, timeoutMs);
          if (!text) throw Object.assign(new Error('Empty response'), { status: 502 });
          this.record(p.id, true, approxTokens(JSON.stringify(messages)) + approxTokens(text), null, q.model); if (q.type === 'openrouter') noteResult(q, true, Date.now() - t0);
          return { text, provider: p.name, model: q.model };
        } catch (e) {
          if (signal?.aborted) throw new Error('Cancelled');
          this.record(p.id, false, 0, e.message); errors.push(`${p.name}: ${q.auto ? q.model + ': ' : ''}${e.message}`); if (q.type === 'openrouter') noteResult(q, false, 0, e);
          if (q.auto && (e.status === 401 || e.status === 402)) break next; // account problem: another model will not help
          if (!retryable(e) || a === max) break;
          await sleep(Math.min(e.retryAfter ? e.retryAfter * 1000 : 400 * a, 2000));
        }
      }
    }
    return { text: this.offline(messages, errors), provider: 'XOFT Offline', model: 'rules', fallbackErrors: errors };
  }
  /** Like complete(), but delivers the answer piece by piece through onDelta. Falls back to the next provider only while nothing has been shown yet. */
  async completeStream(messages, opts = {}) {
    // A wrapper that replaced complete() on this instance (decorators, test doubles) is honoured: its whole answer arrives as one piece.
    if (Object.prototype.hasOwnProperty.call(this, 'complete')) { const r = await this.complete(messages, opts); opts.onDelta?.(r.text); return { ...r, streamed: true }; }
    const { providerId, signal, onDelta = () => {}, timeoutMs = 30000, idleMs = 30000, attempts = 2 } = opts;
    const errors = [];
    for (const p of this.chain(providerId)) {
      let key = ''; try { key = p.apiKeyEnc ? this.box.dec(p.apiKeyEnc) : ''; } catch (e) { this.record(p.id, false, 0, e.message); errors.push(`${p.name}: ${e.message}`); continue; }
      if (p.type === 'gemini' && !key) { errors.push(`${p.name}: no API key`); continue; }
      let targets; try { targets = await this.targets(p, key, messages, signal); } catch (e) { if (signal?.aborted) throw new Error('Cancelled'); this.record(p.id, false, 0, e.message); errors.push(`${p.name}: ${e.message}`); continue; }
      next: for (const q of targets) for (let a = 1, max = q.auto ? 1 : attempts; a <= max; a++) {
        const t0 = Date.now();
        let partial = ''; const shown = (t) => { partial += t; onDelta(t); };
        try {
          await this.guard(q, key, signal);
          const text = await streamProvider(q.type, q, key, messages, signal, shown, { headerMs: timeoutMs, idleMs });
          if (!text) throw Object.assign(new Error('Empty response'), { status: 502 });
          this.record(p.id, true, approxTokens(JSON.stringify(messages)) + approxTokens(text), null, q.model); if (q.type === 'openrouter') noteResult(q, true, Date.now() - t0); return { text, provider: p.name, model: q.model, streamed: true };
        } catch (e) {
          if (signal?.aborted) throw new Error('Cancelled');
          this.record(p.id, false, 0, e.message); errors.push(`${p.name}: ${q.auto ? q.model + ': ' : ''}${e.message}`); if (q.type === 'openrouter') noteResult(q, false, 0, e);
          if (partial) return { text: partial, provider: p.name, model: q.model, streamed: true, interrupted: true, fallbackErrors: errors };
          if (q.auto && (e.status === 401 || e.status === 402)) break next; // account problem: another model will not help
          if (!retryable(e) || a === max) break;
          await sleep(Math.min(e.retryAfter ? e.retryAfter * 1000 : 400 * a, 2000));
        }
      }
    }
    const text = this.offline(messages, errors); for (const c of text.match(/[\s\S]{1,16}/g) || []) onDelta(c);
    return { text, provider: 'XOFT Offline', model: 'rules', streamed: true, fallbackErrors: errors };
  }
  async test(id) {
    const p = this.store.data.providers.find((x) => x.id === id); if (!p) throw new Error('Provider not found');
    let key = ''; try { key = p.apiKeyEnc ? this.box.dec(p.apiKeyEnc) : ''; } catch (e) { this.record(id, false, 0, e.message); return { ok: false, error: e.message }; }
    const t0 = Date.now();
    const msg = [{ role: 'user', content: 'Reply with OK' }];
    try { const [q] = await this.targets(p, key, msg); await this.guard(q, key); await callers[q.type](q, key, msg, null, 15000); this.record(id, true, 0, null, q.model); return { ok: true, ms: Date.now() - t0, model: q.model }; }
    catch (e) { this.record(id, false, 0, e.message); return { ok: false, error: e.message }; }
  }
}
