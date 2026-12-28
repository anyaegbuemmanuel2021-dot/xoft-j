import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Store, uid } from './store.js';
import { hashPassword, verifyPassword, sha256, token, secretBox, rateLimiter, safePath, redact, deviceMayNot } from './security.js';
import { Brain } from './brain.js';
import { Memory, CATEGORIES } from './memory.js';
import { Knowledge } from './knowledge.js';
import { Orchestrator } from './agents.js';
import { NAV, WIDGETS, PRESETS, DEFAULT_UI } from './ui-defaults.js';
import { tokenize } from './text.js';
import { Code } from './code.js';
import { createBrowser } from './browser.js';
import { Integrations, CATALOG } from './integrations.js';
import { Engine } from './engine.js';
import { Desktop } from './desktop.js';
import { createVoice } from './voice.js';
import { TOOLS } from './tools.js';
import { hardware } from './hardware.js';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const VERSION = JSON.parse(fs.readFileSync(path.join(PUBLIC, '..', 'package.json'), 'utf8')).version;
const SESSION_MS = 7 * 864e5;
const bad = (m, s = 400) => Object.assign(new Error(m), { status: s });
const str = (v, max = 500, req = true) => { if (typeof v !== 'string' || (req && !v.trim())) throw bad('Invalid or missing text field'); return v.slice(0, max); };

export function createApp({ dataDir, env = process.env, approvalTimeoutMs, engineOpts = {} } = {}) {
  dataDir = path.resolve(dataDir || './data');
  const workspace = path.join(dataDir, 'workspace'); fs.mkdirSync(workspace, { recursive: true });
  const store = new Store(dataDir);
  let secret = env.XOFT_SECRET; const sf = path.join(dataDir, '.secret');
  if (!secret) { if (!fs.existsSync(sf)) fs.writeFileSync(sf, token(32), { mode: 0o600 }); secret = fs.readFileSync(sf, 'utf8'); }
  const box = secretBox(secret), brain = new Brain(store, box), memory = new Memory(store), knowledge = new Knowledge(store);
  const audit = (userId, action, detail = {}, ip) => { store.data.audit.push({ id: uid('l_'), ts: Date.now(), userId, action, detail: redact(detail), ip }); store.save(); };
  const code = new Code({ store, workspace, env }), browser = createBrowser({ workspace, env }), integrations = new Integrations(store, box), desktop = new Desktop({ workspace, env });
  code.initSandbox();
  const services = { store, code, browser, integrations, desktop, getUi: (u) => getUi(u) };
  const orch = new Orchestrator({ store, brain, memory, knowledge, workspace, audit, services, approvalTimeoutMs: approvalTimeoutMs ?? (+env.XOFT_APPROVAL_TIMEOUT_MS || 300000) });
  const quietNotify = (userId, text) => { const n = getUi(userId).notify; if (n.integrationId) integrations.notify(userId, text, n.integrationId).catch((e) => audit(userId, 'notify.failed', { error: e.message })); };
  const engine = new Engine({ store, orch, brain, ...engineOpts, notify: (job) => { if (getUi(job.userId).notify.onJobDone) quietNotify(job.userId, `XOFT job ${job.status}: ${job.goal.slice(0, 100)}\n${(job.summary || '').slice(0, 300)}`); } });
  orch.onApproval = (userId, a) => { if (getUi(userId).notify.onApproval) quietNotify(userId, `XOFT needs approval for ${a.tool}\n${String(a.preview || '').slice(0, 300)}`); };
  engine.recover();
  if (!store.data.providers.length) {
    if (env.OLLAMA_URL) brain.add({ type: 'ollama', name: 'Ollama', baseUrl: env.OLLAMA_URL, model: env.OLLAMA_MODEL || undefined });
    if (env.OPENROUTER_API_KEY) brain.add({ type: 'openrouter', name: 'OpenRouter', apiKey: env.OPENROUTER_API_KEY, model: env.OPENROUTER_MODEL || undefined });
    if (env.GEMINI_API_KEY) brain.add({ type: 'gemini', name: 'Gemini', apiKey: env.GEMINI_API_KEY });
    if (env.OPENAI_API_KEY) brain.add({ type: 'openai', name: 'OpenAI', apiKey: env.OPENAI_API_KEY, baseUrl: env.OPENAI_BASE_URL });
  }

  const app = express();
  app.disable('x-powered-by'); app.set('trust proxy', env.XOFT_TRUST_PROXY === 'true');
  app.use((req, res, next) => {
    res.set({
      'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'",
      ...(env.XOFT_HTTPS === 'true' || env.XOFT_TLS_CERT ? { 'Strict-Transport-Security': 'max-age=31536000; includeSubDomains' } : {}),
      'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY', 'Permissions-Policy': 'camera=(), geolocation=()'
    }); next();
  });
  app.use(express.raw({ type: ['audio/*', 'application/octet-stream'], limit: '12mb' }));
  app.use(express.json({ limit: '2mb' }));
  app.use('/api', rateLimiter(60_000, +env.XOFT_RATE_LIMIT || 600));
  app.use('/api/auth', rateLimiter(60_000, 20));

  const cookies = (req) => Object.fromEntries((req.headers.cookie || '').split(';').map((c) => c.trim().split('=')).filter((x) => x[0]).map(([k, ...v]) => [k, v.join('=')]));
  const secure = env.XOFT_HTTPS === 'true' || !!env.XOFT_TLS_CERT;
  const setCookie = (res, val, maxAge) => res.append('Set-Cookie', `xoft_sid=${val}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${secure ? '; Secure' : ''}`);

  const auth = (req, res, next) => {
    const bearer = req.headers.authorization?.match(/^Bearer (\S+)$/)?.[1];
    if (bearer) {
      const d = store.data.devices.find((x) => x.tokenHash === sha256(bearer));
      if (!d) return res.status(401).json({ error: 'Invalid device token' });
      d.lastSeen = Date.now(); req.user = store.data.users.find((u) => u.id === d.userId); req.via = 'device';
      if (deviceMayNot(req.method, req.path, req.body)) return res.status(403).json({ error: 'Sign in to the dashboard to change this setting' });
      return next();
    }
    const sid = cookies(req).xoft_sid; const s = sid && store.data.sessions.find((x) => x.tokenHash === sha256(sid));
    if (!s || s.expires < Date.now()) return res.status(401).json({ error: 'Not signed in' });
    if (req.method !== 'GET' && req.headers['x-requested-with'] !== 'xoft') return res.status(403).json({ error: 'Missing CSRF header' });
    s.lastSeen = Date.now(); req.user = store.data.users.find((u) => u.id === s.userId); req.session = s; req.via = 'session';
    if (!req.user) return res.status(401).json({ error: 'Not signed in' });
    next();
  };
  const ah = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
  const login = (req, res, user) => {
    const t = token(); store.data.sessions.push({ id: uid('s_'), tokenHash: sha256(t), userId: user.id, ua: String(req.headers['user-agent'] || '').slice(0, 120), ip: req.ip, createdAt: Date.now(), lastSeen: Date.now(), expires: Date.now() + SESSION_MS });
    setCookie(res, t, SESSION_MS / 1000); store.save(); audit(user.id, 'auth.login', {}, req.ip);
  };
  const getUi = (uid_) => { const base = DEFAULT_UI(); const saved = store.data.ui[uid_] || {}; const so = (saved.sidebar?.order || []).filter((n) => NAV.includes(n)); const order = [...so, ...NAV.filter((n) => !so.includes(n))]; return { ...base, ...saved, sidebar: { ...base.sidebar, ...saved.sidebar, order }, computer: { ...base.computer, ...saved.computer }, notify: { ...base.notify, ...saved.notify }, voice: { ...base.voice, ...saved.voice }, automation: { ...base.automation, ...saved.automation }, limits: { ...base.limits, ...saved.limits } }; };

  // ---------- public ----------
  app.get('/healthz', (req, res) => res.json({ ok: true, uptime: Math.round(process.uptime()) }));
  app.get('/api/status', (req, res) => {
    const sid = cookies(req).xoft_sid, s = sid && store.data.sessions.find((x) => x.tokenHash === sha256(sid) && x.expires > Date.now());
    res.json({ name: 'XOFT AI', setupRequired: store.data.users.length === 0, setupTokenRequired: !!env.XOFT_SETUP_TOKEN, signedIn: !!(s && store.data.users.some((u) => u.id === s.userId)) });
  });
  const isLoopback = (ip) => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(ip);
  const fails = new Map(); // username -> { n, until }
  const lockedFor = (u) => { const f = fails.get(u); return f && f.until > Date.now() ? Math.ceil((f.until - Date.now()) / 1000) : 0; };
  app.post('/api/auth/setup', ah((req, res) => {
    if (store.data.users.length) throw bad('Setup already completed', 403);
    if (env.XOFT_SETUP_TOKEN) { const a = Buffer.from(String(req.body.setupToken || '')), b = Buffer.from(env.XOFT_SETUP_TOKEN); if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw bad('Invalid setup token', 403); }
    else if (!isLoopback(req.ip)) throw bad('First-run setup is only allowed from the machine running XOFT. Open it at http://127.0.0.1 there, or set XOFT_SETUP_TOKEN.', 403);
    const username = str(req.body.username, 40).toLowerCase(), pw = str(req.body.password, 200);
    if (pw.length < 10) throw bad('Password must be at least 10 characters');
    const user = { id: uid('u_'), username, passHash: hashPassword(pw), createdAt: Date.now() };
    store.data.users.push(user); login(req, res, user); res.json({ ok: true, username });
  }));
  app.post('/api/auth/login', ah((req, res) => {
    const name = String(req.body.username || '').toLowerCase().slice(0, 40), wait = lockedFor(name);
    if (wait) { res.set('Retry-After', wait); throw bad(`Too many failed attempts. Try again in ${wait} seconds.`, 429); }
    const u = store.data.users.find((x) => x.username === name);
    const ok = u ? verifyPassword(String(req.body.password || ''), u.passHash) : (verifyPassword('x', '00:00'), false);
    if (!ok) { const f = fails.get(name) || { n: 0, until: 0 }; f.n++; if (f.n >= 5) { f.until = Date.now() + 5 * 60e3; f.n = 0; } fails.set(name, f); audit(u?.id || null, 'auth.failed', { username: name }, req.ip); throw bad('Invalid username or password', 401); }
    fails.delete(name); store.data.sessions = store.data.sessions.filter((x) => x.expires > Date.now());
    login(req, res, u); res.json({ ok: true, username: u.username });
  }));
  app.use('/api', auth);
  app.post('/api/auth/logout', (req, res) => { if (req.session) store.data.sessions = store.data.sessions.filter((s) => s.id !== req.session.id); setCookie(res, '', 0); store.save(); res.json({ ok: true }); });
  app.get('/api/auth/me', (req, res) => res.json({ username: req.user.username, via: req.via }));
  app.post('/api/auth/password', ah((req, res) => {
    if (!verifyPassword(str(req.body.current, 200), req.user.passHash)) throw bad('Current password is incorrect', 403);
    const pw = str(req.body.next, 200); if (pw.length < 10) throw bad('Password must be at least 10 characters');
    req.user.passHash = hashPassword(pw);
    store.data.sessions = store.data.sessions.filter((s) => s.userId !== req.user.id || s.id === req.session?.id);
    store.save(); audit(req.user.id, 'auth.password_changed'); res.json({ ok: true });
  }));
  app.get('/api/auth/sessions', (req, res) => res.json(store.data.sessions.filter((s) => s.userId === req.user.id).map((s) => ({ id: s.id, ua: s.ua, ip: s.ip, createdAt: s.createdAt, lastSeen: s.lastSeen, current: s.id === req.session?.id }))));
  app.delete('/api/auth/sessions/:id', (req, res) => { store.data.sessions = store.data.sessions.filter((s) => !(s.id === req.params.id && s.userId === req.user.id)); store.save(); audit(req.user.id, 'auth.session_revoked'); res.json({ ok: true }); });

  // devices (Android companion tokens)
  app.get('/api/devices', (req, res) => res.json(store.data.devices.filter((d) => d.userId === req.user.id).map(({ tokenHash, ...d }) => d)));
  app.post('/api/devices', ah((req, res) => {
    if (req.via !== 'session') throw bad('Sign in with a password to create devices', 403);
    const t = 'xoft_' + token(24), d = { id: uid('d_'), userId: req.user.id, name: str(req.body.name, 60), tokenHash: sha256(t), createdAt: Date.now(), lastSeen: null };
    store.data.devices.push(d); store.save(); audit(req.user.id, 'device.created', { name: d.name }); res.json({ id: d.id, name: d.name, token: t, note: 'Shown once. Store it in the app.' });
  }));
  app.delete('/api/devices/:id', (req, res) => { store.data.devices = store.data.devices.filter((d) => !(d.id === req.params.id && d.userId === req.user.id)); store.save(); audit(req.user.id, 'device.revoked'); res.json({ ok: true }); });

  // ui
  app.get('/api/ui', (req, res) => res.json({ ui: getUi(req.user.id), presets: PRESETS, nav: NAV, widgets: WIDGETS }));
  app.put('/api/ui', ah((req, res) => {
    const b = req.body || {}, cur = getUi(req.user.id), n = { ...cur };
    if (b.theme !== undefined) { if (!['dark', 'light'].includes(b.theme)) throw bad('Invalid theme'); n.theme = b.theme; }
    if (b.accent !== undefined) { if (!/^#[0-9a-f]{6}$/i.test(b.accent)) throw bad('Invalid accent colour'); n.accent = b.accent; }
    if (b.density !== undefined) { if (!['comfortable', 'compact'].includes(b.density)) throw bad('Invalid density'); n.density = b.density; }
    if (b.startPage !== undefined) { if (!NAV.includes(b.startPage)) throw bad('Invalid start page'); n.startPage = b.startPage; }
    if (b.activeLayout !== undefined) { if (!PRESETS[b.activeLayout] && !(b.layouts ?? cur.layouts)[b.activeLayout]) throw bad('Unknown layout'); n.activeLayout = b.activeLayout; }
    if (b.layouts !== undefined) {
      const ls = b.layouts; if (typeof ls !== 'object' || Object.keys(ls).length > 20) throw bad('Invalid layouts');
      n.layouts = Object.fromEntries(Object.entries(ls).map(([name, l]) => {
        if (PRESETS[name]) throw bad('Layout name is reserved'); if (!Array.isArray(l.widgets) || l.widgets.length > 30) throw bad('Invalid layout');
        return [str(name, 40), { widgets: l.widgets.map((x) => { if (!WIDGETS.includes(x.id) || ![1, 2, 3].includes(x.size)) throw bad('Invalid widget'); return { id: x.id, size: x.size }; }) }];
      }));
    }
    if (b.sidebar) {
      const o = b.sidebar.order ?? cur.sidebar.order, h = b.sidebar.hidden ?? cur.sidebar.hidden;
      if ([...o].sort().join() !== [...NAV].sort().join()) throw bad('Sidebar order must contain every page once');
      if (h.some((x) => !NAV.includes(x)) || h.includes('settings')) throw bad('Invalid hidden pages (Settings cannot be hidden)');
      n.sidebar = { collapsed: !!(b.sidebar.collapsed ?? cur.sidebar.collapsed), order: o, hidden: h };
    }
    if (b.voice) {
      const v = b.voice, lang = v.language ?? cur.voice.language; if (!['en', 'pcm', 'ig'].includes(lang)) throw bad('Invalid language');
      const aliases = Array.isArray(v.wakeAliases) ? v.wakeAliases.slice(0, 5).map((x) => str(String(x), 20)) : (cur.voice.wakeAliases || []);
      n.voice = { wakeWord: str(v.wakeWord ?? cur.voice.wakeWord, 30), wakeAliases: aliases, wake: !!(v.wake ?? cur.voice.wake), followUpSeconds: Math.min(120, Math.max(0, parseInt(v.followUpSeconds ?? cur.voice.followUpSeconds) || 0)), language: lang, speed: Math.min(2, Math.max(0.5, Number(v.speed ?? cur.voice.speed) || 1)), interrupt: !!(v.interrupt ?? cur.voice.interrupt) };
    }
    if (b.automation) n.automation = { confirmWrites: b.automation.confirmWrites !== false, confirmExternal: !!b.automation.confirmExternal };
    if (b.computer) {
      const apps = b.computer.apps ?? cur.computer.apps; if (!Array.isArray(apps) || apps.length > 20) throw bad('Invalid application list');
      const seen = new Set();
      n.computer = { control: { enabled: !!(b.computer.control ? b.computer.control.enabled : cur.computer.control?.enabled) }, apps: apps.map((x) => {
        const name = str(x.name, 40).trim(), command = str(x.command, 300).trim(), args = Array.isArray(x.args) ? x.args.map((y) => str(String(y), 200, false)).slice(0, 10) : [];
        if (seen.has(name.toLowerCase())) throw bad('Duplicate application name'); seen.add(name.toLowerCase());
        if (!path.isAbsolute(command) && /[\\/]/.test(command)) throw bad('Command must be an absolute path or a bare program name');
        return { name, command, args };
      }) };
    }
    if (b.notify) {
      const id = String(b.notify.integrationId || ''); if (id && !store.data.integrations.some((i) => i.id === id && i.userId === req.user.id)) throw bad('Unknown integration');
      n.notify = { integrationId: id, onJobDone: !!b.notify.onJobDone, onApproval: !!b.notify.onApproval };
    }
    if (b.limits) n.limits = { maxSteps: Math.min(12, Math.max(1, parseInt(b.limits.maxSteps) || 6)) };
    store.data.ui[req.user.id] = { ...(store.data.ui[req.user.id] || {}), ...n }; store.save(); audit(req.user.id, 'ui.updated'); res.json({ ui: getUi(req.user.id) });
  }));

  // providers
  app.get('/api/providers', (req, res) => res.json(brain.list()));
  app.post('/api/providers', ah((req, res) => { const p = brain.add(req.body || {}); audit(req.user.id, 'provider.added', { name: p.name, type: p.type }); res.json(p); }));
  app.put('/api/providers/:id', ah((req, res) => { const p = brain.update(req.params.id, req.body || {}); audit(req.user.id, 'provider.updated', { id: p.id }); res.json(p); }));
  app.delete('/api/providers/:id', (req, res) => { brain.remove(req.params.id); audit(req.user.id, 'provider.removed'); res.json({ ok: true }); });
  app.post('/api/providers/:id/test', ah(async (req, res) => res.json(await brain.test(req.params.id))));

  app.get('/api/settings/free-only', (req, res) => res.json({ freeOnly: brain.freeOnly() }));
  app.put('/api/settings/free-only', ah((req, res) => { if (typeof req.body.freeOnly !== 'boolean') throw bad('freeOnly must be true or false'); const freeOnly = brain.setFreeOnly(req.body.freeOnly); audit(req.user.id, 'settings.free_only', { freeOnly }); res.json({ freeOnly }); }));
  app.get('/api/providers/:id/models', ah(async (req, res) => res.json(await brain.models(req.params.id))));
  app.get('/api/providers/:id/quota', ah(async (req, res) => res.json(await brain.quota(req.params.id))));

  app.get('/api/system/hardware', ah(async (req, res) => res.json(await hardware(dataDir))));

  // memory
  app.get('/api/memory', (req, res) => res.json({ categories: CATEGORIES, items: memory.list(req.user.id, req.query.category), settings: memory.settings(req.user.id) }));
  app.get('/api/memory/search', (req, res) => res.json(memory.search(req.user.id, String(req.query.q || ''), 10)));
  app.post('/api/memory', ah((req, res) => res.json(memory.add(req.user.id, { ...req.body, source: 'user' }))));
  app.put('/api/memory/settings', ah((req, res) => {
    const m = req.body || {};
    const enabled = Object.fromEntries(CATEGORIES.map((c) => [c, m.enabled?.[c] !== false]));
    store.data.ui[req.user.id] = { ...(store.data.ui[req.user.id] || {}), memory: { enabled, retentionDays: Math.max(0, parseInt(m.retentionDays) || 0) } };
    store.save(); res.json({ settings: memory.settings(req.user.id), purged: memory.purgeExpired(req.user.id) });
  }));
  app.put('/api/memory/:id', ah((req, res) => res.json(memory.update(req.user.id, req.params.id, req.body || {}))));
  app.delete('/api/memory/:id', ah((req, res) => { memory.remove(req.user.id, req.params.id); audit(req.user.id, 'memory.deleted'); res.json({ ok: true }); }));
  app.post('/api/memory/summarize-day', ah(async (req, res) => {
    const since = new Date().setHours(0, 0, 0, 0);
    const msgs = store.data.conversations.filter((c) => c.userId === req.user.id).flatMap((c) => c.messages.filter((m) => m.ts >= since && m.role === 'user'));
    if (!msgs.length) throw bad('No conversations today to summarise');
    const text = msgs.map((m) => m.content).join('\n').slice(0, 6000);
    const r = await brain.complete([{ role: 'system', content: 'Summarise the user\'s day from these messages in 3 short bullet points.' }, { role: 'user', content: text }]);
    let summary = r.text;
    if (r.provider === 'XOFT Offline') { const f = new Map(); tokenize(text).forEach((t) => f.set(t, (f.get(t) || 0) + 1)); summary = `Today: ${msgs.length} messages. Main topics: ${[...f].sort((a, b) => b[1] - a[1]).slice(0, 6).map((x) => x[0]).join(', ')}.`; }
    res.json(memory.add(req.user.id, { category: 'summary', text: `${new Date().toDateString()} - ${summary}`.slice(0, 1500), source: 'system' }));
  }));

  // knowledge
  app.get('/api/knowledge', (req, res) => res.json(knowledge.list(req.user.id)));
  app.post('/api/knowledge', ah((req, res) => { const d = knowledge.ingest(req.user.id, req.body || {}); audit(req.user.id, 'knowledge.ingested', { title: d.title }); res.json(d); }));
  app.get('/api/knowledge/search', (req, res) => res.json(knowledge.search(req.user.id, String(req.query.q || ''))));
  app.delete('/api/knowledge/:id', ah((req, res) => { knowledge.remove(req.user.id, req.params.id); res.json({ ok: true }); }));

  // agents, tasks, approvals
  app.get('/api/agents', (req, res) => res.json(orch.agentList(req.user.id)));
  app.put('/api/agents/:id', ah((req, res) => {
    const a = orch.agentList(req.user.id).find((x) => x.id === req.params.id); if (!a) throw bad('Unknown agent', 404);
    if (a.unavailable) throw bad(a.unavailable);
    const ui = (store.data.ui[req.user.id] ||= {}); ui.agentSettings = { ...(ui.agentSettings || {}), [a.id]: { enabled: !!req.body.enabled } };
    store.save(); audit(req.user.id, 'agent.toggled', { agent: a.id, enabled: !!req.body.enabled }); res.json(orch.agentList(req.user.id).find((x) => x.id === a.id));
  }));
  const pubTask = (t) => ({ ...t });
  app.get('/api/tasks', (req, res) => res.json(store.data.tasks.filter((t) => t.userId === req.user.id).slice(-100).reverse().map(pubTask)));
  app.get('/api/tasks/:id', ah((req, res) => { const t = store.data.tasks.find((x) => x.id === req.params.id && x.userId === req.user.id); if (!t) throw bad('Task not found', 404); res.json(pubTask(t)); }));
  app.post('/api/tasks', ah((req, res) => {
    const { task } = orch.startTask({ userId: req.user.id, agentId: req.body.agentId || undefined, input: str(req.body.input, 4000), interactive: req.body.interactive !== false });
    res.status(202).json({ id: task.id, agentId: task.agentId });
  }));
  app.post('/api/tasks/:id/cancel', ah((req, res) => { orch.cancel(req.user.id, req.params.id); res.json({ ok: true }); }));
  app.get('/api/approvals', (req, res) => res.json(orch.pendingApprovals(req.user.id)));
  app.post('/api/approvals/:id', ah((req, res) => { orch.resolveApproval(req.user.id, req.params.id, req.body.approve === true, { grantMinutes: req.via === 'session' ? Math.max(0, Math.min(+req.body.grantMinutes || 0, 15)) : 0 }); res.json({ ok: true }); }));
  app.get('/api/computer/status', ah(async (req, res) => { const b = await desktop.backend(); res.json({ backend: b.name, available: b.ok, reason: b.reason || null, enabled: !!getUi(req.user.id).computer.control?.enabled, grant: orch.grantInfo(req.user.id) }); }));
  app.post('/api/computer/stop', (req, res) => { const n = orch.revoke(req.user.id); audit(req.user.id, 'desktop.stop', { cancelled: n }); res.json({ stopped: true, cancelledTasks: n }); });

  // conversations + chat
  const conv = (req) => store.data.conversations.find((c) => c.id === req.params.id && c.userId === req.user.id);
  app.get('/api/conversations', (req, res) => {
    const q = String(req.query.q || '').toLowerCase();
    res.json(store.data.conversations.filter((c) => c.userId === req.user.id && (!q || c.title.toLowerCase().includes(q) || c.messages.some((m) => m.content.toLowerCase().includes(q)))).sort((a, b) => b.updatedAt - a.updatedAt).map((c) => ({ id: c.id, title: c.title, updatedAt: c.updatedAt, count: c.messages.length })));
  });
  app.get('/api/conversations/:id', ah((req, res) => { const c = conv(req); if (!c) throw bad('Conversation not found', 404); res.json(c); }));
  app.patch('/api/conversations/:id', ah((req, res) => { const c = conv(req); if (!c) throw bad('Conversation not found', 404); c.title = str(req.body.title, 80); store.save(); res.json({ ok: true }); }));
  app.delete('/api/conversations/:id', (req, res) => { store.data.conversations = store.data.conversations.filter((c) => !(c.id === req.params.id && c.userId === req.user.id)); store.save(); res.json({ ok: true }); });

  async function runChat(req, { onEvent, interactive = true, voice = null }) {
    const message = str(req.body.message, 4000); let c = req.body.conversationId && store.data.conversations.find((x) => x.id === req.body.conversationId && x.userId === req.user.id);
    if (req.body.conversationId && !c) throw bad('Conversation not found', 404);
    if (!c) { c = { id: uid('c_'), userId: req.user.id, title: message.slice(0, 50), messages: [], createdAt: Date.now(), updatedAt: Date.now() }; store.data.conversations.push(c); }
    const history = c.messages.map((m) => ({ role: m.role, content: m.content }));
    c.messages.push({ id: uid('msg_'), role: 'user', content: message, ts: Date.now() }); if (c.messages.length > 500) c.messages.splice(0, c.messages.length - 500);
    const { task, done } = orch.startTask({ userId: req.user.id, agentId: req.body.agentId || undefined, input: message, history, onEvent, interactive, providerId: req.body.providerId, voice });
    onEvent({ type: 'meta', conversationId: c.id, taskId: task.id });
    const r = await done;
    c.messages.push({ id: uid('msg_'), role: 'assistant', content: String(r.text).slice(0, 30000), ts: Date.now(), agent: task.agentId, error: !!r.error }); c.updatedAt = Date.now(); store.save();
    return { c, task, r };
  }
  app.post('/api/chat', ah(async (req, res) => {
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' }); res.flushHeaders();
    const send = (e) => { if (!res.writableEnded) res.write(`data: ${JSON.stringify(e)}\n\n`); };
    let taskId = null, finished = false;
    res.on('close', () => { if (!finished && taskId) try { orch.cancel(req.user.id, taskId); } catch { /* gone */ } });
    try {
      let streamed = false;
      const { r, task } = await runChat(req, { onEvent: (e) => { if (e.type === 'meta') taskId = e.taskId; if (e.type === 'delta') { streamed = true; send({ type: 'token', text: e.text }); } else send(e); } });
      if (!streamed) { // nothing was streamed (for example an error or a cancelled task): deliver the final text in small pieces
        const n = Math.max(6, Math.ceil(r.text.length / 120));
        for (let i = 0; i < r.text.length; i += n) { send({ type: 'token', text: r.text.slice(i, i + n) }); await new Promise((ok) => setTimeout(ok, 6)); }
      }
      send({ type: 'done', error: r.error || null, metrics: task.metrics });
    } catch (e) { send({ type: 'error', error: e.message }); }
    finished = true; res.end();
  }));
  const voice = createVoice({ store, integrations, orch, getUi, runChat: (req, o) => runChat(req, o).then((x) => ({ c: x.c, r: x.r })), audit, env });
  // voice sessions: the Android companion owns audio; the server owns conversation state, barge-in and cancellation
  const voiceSessions = voice.sessions;
  const vs = (req) => { const s = voiceSessions.get(String(req.body.sessionId || req.params.id || '')); if (!s || s.userId !== req.user.id) throw bad('Unknown voice session', 404); return s; };
  app.post('/api/voice/session', (req, res) => {
    for (const [k, v] of voiceSessions) if (Date.now() - v.last > 3600e3) voiceSessions.delete(k);
    const s = voice.make(req.user.id); voiceSessions.set(s.id, s);
    res.json({ sessionId: s.id, voice: getUi(req.user.id).voice });
  });
  app.get('/api/voice/session/:id', ah((req, res) => { const s = vs(req); res.json({ sessionId: s.id, state: s.state, interrupted: s.interrupted }); }));
  app.post('/api/voice/cancel', ah((req, res) => {
    const s = vs(req); const live = s.taskId && orch.running.has(s.taskId); if (live) orch.cancel(req.user.id, s.taskId);
    s.state = 'idle'; audit(req.user.id, 'voice.cancel', { session: s.id }); res.json({ cancelled: !!live });
  }));
  app.post('/api/voice/audio', ah(async (req, res) => {
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw bad('Send the audio as the request body (Content-Type: audio/wav, audio/webm, audio/mpeg…)');
    const sess = req.query.sessionId ? vs({ body: { sessionId: req.query.sessionId }, params: {}, user: req.user }) : voice.make(req.user.id), ui = getUi(req.user.id);
    sess.language = ['en', 'pcm', 'ig'].includes(req.query.language) ? req.query.language : ui.voice.language; sess.wake = req.query.wake === undefined ? false : req.query.wake === 'true';
    const ev = [], bufs = []; const ct = String(req.headers['content-type'] || 'audio/wav').split(';')[0];
    await voice.handleAudio(sess, req.body, (e) => ev.push(e), (b) => bufs.push(Buffer.from(b)), { mime: ct, filename: 'speech.' + (ct.split('/')[1] || 'wav').replace('mpeg', 'mp3') });
    const find = (t) => ev.find((e) => e.type === t), err = find('error'), audio = Buffer.concat(bufs);
    if (err && !find('reply')) throw bad(err.error, /No speech-to-text/.test(err.error) ? 400 : 502);
    res.json({ transcript: find('transcript')?.text || '', ignored: find('ignored')?.reason || null, reply: find('reply')?.text || null, conversationId: find('reply')?.conversationId || null, audio: audio.length ? { mime: find('audio_start')?.mime, base64: audio.toString('base64') } : null, warning: err?.error || null });
  }));
  app.post('/api/voice/utterance', ah(async (req, res) => {
    const s = req.body.sessionId ? vs(req) : null, ui = getUi(req.user.id);
    const lang = ['en', 'pcm', 'ig'].includes(req.body.language) ? req.body.language : ui.voice.language; let bargedIn = false;
    if (s) { if (s.taskId && orch.running.has(s.taskId)) { orch.cancel(req.user.id, s.taskId); s.interrupted++; bargedIn = true; } s.state = 'thinking'; s.last = Date.now(); }
    req.body = { message: req.body.text, conversationId: req.body.conversationId, agentId: req.body.agentId };
    let mine = null;
    const { c, r } = await runChat(req, { onEvent: (e) => { if (e.type === 'meta') { mine = e.taskId; if (s) s.taskId = mine; } }, interactive: false, voice: { lang } });
    if (s && s.taskId === mine) { s.state = 'idle'; s.taskId = null; }
    res.json({ conversationId: c.id, reply: r.text, language: lang, speed: ui.voice.speed, interruptedPrevious: bargedIn, cancelled: !!r.error && /cancel/i.test(r.error) });
  }));

  // files (user-driven; same sandbox)
  app.get('/api/files', ah((req, res) => {
    const dir = safePath(workspace, String(req.query.path || '.'));
    res.json(fs.readdirSync(dir, { withFileTypes: true }).map((d) => ({ name: d.name, dir: d.isDirectory(), size: d.isFile() ? fs.statSync(path.join(dir, d.name)).size : 0 })));
  }));
  app.get('/api/files/read', ah((req, res) => { const f = safePath(workspace, String(req.query.path || '')); if (!fs.statSync(f).isFile() || fs.statSync(f).size > 1e6) throw bad('Not a readable file'); res.json({ content: fs.readFileSync(f, 'utf8') }); }));
  app.put('/api/files', ah((req, res) => { const f = safePath(workspace, String(req.body.path || '')); const c = String(req.body.content ?? ''); if (c.length > 1e6) throw bad('Too large'); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, c); audit(req.user.id, 'file.written', { path: req.body.path }); res.json({ ok: true }); }));
  app.delete('/api/files', ah((req, res) => { const f = safePath(workspace, String(req.query.path || '')); if (!fs.statSync(f).isFile()) throw bad('Only files can be deleted'); fs.unlinkSync(f); audit(req.user.id, 'file.deleted', { path: req.query.path }); res.json({ ok: true }); }));

  // automations
  app.get('/api/automations', (req, res) => res.json(store.data.automations.filter((a) => a.userId === req.user.id)));
  app.post('/api/automations', ah((req, res) => {
    const a = { id: uid('au_'), userId: req.user.id, name: str(req.body.name, 60), input: str(req.body.input, 1000), agentId: req.body.agentId || null, everyMinutes: Math.max(1, parseInt(req.body.everyMinutes) || 60), enabled: true, lastRun: 0, lastTask: null };
    store.data.automations.push(a); store.save(); audit(req.user.id, 'automation.created', { name: a.name }); res.json(a);
  }));
  app.put('/api/automations/:id', ah((req, res) => { const a = store.data.automations.find((x) => x.id === req.params.id && x.userId === req.user.id); if (!a) throw bad('Not found', 404); if (req.body.enabled !== undefined) a.enabled = !!req.body.enabled; store.save(); res.json(a); }));
  app.delete('/api/automations/:id', (req, res) => { store.data.automations = store.data.automations.filter((a) => !(a.id === req.params.id && a.userId === req.user.id)); store.save(); res.json({ ok: true }); });
  const runAutomation = (a) => { a.lastRun = Date.now(); const { task } = orch.startTask({ userId: a.userId, agentId: a.agentId || undefined, input: a.input, interactive: false }); a.lastTask = task.id; store.save(); return task; };
  app.post('/api/automations/:id/run', ah((req, res) => { const a = store.data.automations.find((x) => x.id === req.params.id && x.userId === req.user.id); if (!a) throw bad('Not found', 404); res.status(202).json({ taskId: runAutomation(a).id }); }));
  let sched = null;
  const startScheduler = () => { sched = setInterval(() => { for (const a of store.data.automations) if (a.enabled && Date.now() - a.lastRun >= a.everyMinutes * 60000) runAutomation(a); }, 30000); sched.unref(); };

  // jobs (autonomous multi-step task engine)
  app.get('/api/jobs', (req, res) => res.json(engine.list(req.user.id)));
  app.get('/api/jobs/:id', ah((req, res) => res.json(engine.get(req.user.id, req.params.id))));
  app.post('/api/jobs', ah(async (req, res) => {
    const goal = str(req.body.goal, 2000);
    const steps = Array.isArray(req.body.steps) ? req.body.steps.slice(0, 10).map((x) => ({ title: str(x.title || x.input, 100), agent: orch.agentList(req.user.id).some((a) => a.id === x.agent) ? x.agent : orch.route(req.user.id, str(x.input, 2000)), input: str(x.input, 2000) })) : undefined;
    const job = await engine.create(req.user.id, goal, { steps, interactive: req.body.interactive !== false }); audit(req.user.id, 'job.created', { jobId: job.id, steps: job.steps.length, source: job.source });
    engine.start(job); res.status(202).json(job);
  }));
  app.post('/api/jobs/:id/cancel', ah((req, res) => res.json(engine.cancel(req.user.id, req.params.id))));
  app.post('/api/jobs/:id/resume', ah((req, res) => res.status(202).json(engine.resume(req.user.id, req.params.id))));

  // integrations
  app.get('/api/integrations', (req, res) => res.json({ catalog: integrations.catalog(), items: integrations.list(req.user.id) }));
  app.post('/api/integrations', ah((req, res) => { const i = integrations.add(req.user.id, req.body || {}); audit(req.user.id, 'integration.added', { type: i.type }); res.json(i); }));
  app.put('/api/integrations/:id', ah((req, res) => res.json(integrations.update(req.user.id, req.params.id, req.body || {}))));
  app.delete('/api/integrations/:id', ah((req, res) => { integrations.remove(req.user.id, req.params.id); audit(req.user.id, 'integration.removed'); res.json({ ok: true }); }));
  app.post('/api/integrations/:id/test', ah(async (req, res) => res.json(await integrations.test(req.user.id, req.params.id))));

  // coding changes + direct, user-initiated tool runs (browser, computer, coding panels). Sessions only: device tokens cannot bypass agent approvals.
  app.get('/api/screenshots/:name', ah((req, res) => { const n = path.basename(req.params.name); if (!/^[\w.-]+\.(jpg|png)$/.test(n)) throw bad('Not found', 404); const f = path.join(workspace, 'screenshots', n); if (!fs.existsSync(f)) throw bad('Not found', 404); res.set('Cache-Control', 'private, max-age=60').sendFile(f); }));
  app.get('/api/capabilities', ah(async (req, res) => { await code.initSandbox(); const b = await desktop.backend(); res.json({ sandbox: code.sandboxLabel(), sandboxMode: code.sandboxMode, browser: browser.info(), desktop: { backend: b.name, available: b.ok, reason: b.reason || null }, stt: integrations.of(req.user.id, ['stt']).length > 0, tts: integrations.of(req.user.id, ['tts']).length > 0, version: VERSION }); }));
  app.get('/api/browser/info', (req, res) => res.json(browser.info()));
  app.get('/api/changes', (req, res) => res.json(code.changes(req.user.id)));
  app.get('/api/tools', (req, res) => res.json(Object.entries(TOOLS).map(([name, t]) => ({ name, risk: t.risk, desc: t.desc }))));
  app.post('/api/tools/:name', ah(async (req, res) => {
    if (req.via !== 'session') throw bad('Direct tool runs require a signed-in dashboard session', 403);
    const t = TOOLS[req.params.name]; if (!t || req.params.name === 'delegate') throw bad('Unknown tool', 404);
    const args = req.body.args || {}, ctx = { userId: req.user.id, workspace, memory, knowledge, orchestrator: orch, depth: 0, taskId: null, onEvent() {}, interactive: false, svc: services };
    if (req.body.preview) return res.json({ preview: t.preview ? await t.preview(args, ctx) : null, risk: t.risk });
    const out = await t.run(args, ctx); audit(req.user.id, 'tool.user_run', { tool: req.params.name, risk: t.risk, args }); res.json(out && typeof out === 'object' ? { result: String(out.text), image: out.rel || null } : { result: String(out) });
  }));

  // audit + overview
  app.get('/api/audit', (req, res) => res.json(store.data.audit.filter((l) => l.userId === req.user.id).slice(-200).reverse()));
  app.get('/api/overview', (req, res) => {
    const t = store.data.tasks.filter((x) => x.userId === req.user.id), mems = memory.list(req.user.id);
    const ps = brain.list(), def = ps.find((p) => p.isDefault);
    res.json({
      status: 'online', provider: def ? { name: def.name, model: def.model } : { name: 'XOFT Offline', model: 'rules' }, providers: ps.map((p) => ({ name: p.name, health: p.health, usage: p.usage, enabled: p.enabled })),
      memory: { total: mems.length, byCategory: Object.fromEntries(CATEGORIES.map((c) => [c, mems.filter((m) => m.category === c).length])) },
      tasks: { active: t.filter((x) => ['running', 'waiting_approval'].includes(x.status)).length, completed: t.filter((x) => x.status === 'done').length, failed: t.filter((x) => x.status === 'failed').length },
      agents: orch.agentList(req.user.id), voice: getUi(req.user.id).voice, pendingApprovals: orch.pendingApprovals(req.user.id).length,
      conversations: store.data.conversations.filter((c) => c.userId === req.user.id).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 5).map((c) => ({ id: c.id, title: c.title, updatedAt: c.updatedAt })),
      activity: store.data.audit.filter((l) => l.userId === req.user.id).slice(-8).reverse(),
      system: { rssMb: Math.round(process.memoryUsage().rss / 1e6), uptimeMin: Math.round(process.uptime() / 60), node: process.version }
    });
  });

  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
  app.use(express.static(PUBLIC, { maxAge: '1h' }));
  app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
    const internal = err instanceof TypeError || err instanceof RangeError || err instanceof ReferenceError;
    const status = err.type === 'entity.too.large' ? 413 : (err.status || (err.code ? 400 : internal ? 500 : 400));
    if (status >= 500) console.error(err);
    if (res.headersSent) return res.end();
    const msg = status >= 500 ? 'Internal error' : err.code && !err.status ? 'File or folder is not available' : err.message;
    res.status(status).json({ error: msg });
  });
  return { app, store, orch, engine, services, voiceSessions, voice, attach: (server) => voice.attach(server), startScheduler, close() { clearInterval(sched); store.flush(); return Promise.resolve(services.browser.closeAll?.()).catch(() => {}); } };
}

function loadEnv(file) { if (!fs.existsSync(file)) return; for (const l of fs.readFileSync(file, 'utf8').split(/\r?\n/)) { const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/); if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2]; } }
export function listen(app, env = process.env) {
  const port = env.PORT !== undefined && env.PORT !== '' ? +env.PORT : 3000, host = env.HOST || '127.0.0.1';
  const cert = env.XOFT_TLS_CERT && env.XOFT_TLS_KEY ? { cert: fs.readFileSync(env.XOFT_TLS_CERT), key: fs.readFileSync(env.XOFT_TLS_KEY) } : null;
  const server = cert ? https.createServer(cert, app) : http.createServer(app);
  return new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, host, () => resolve({ server, port: server.address().port, host, tls: !!cert })); });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  loadEnv('.env');
  if (process.env.XOFT_SECRET && process.env.XOFT_SECRET.length < 16) console.warn('WARNING: XOFT_SECRET is shorter than 16 characters. Use a long random value (or leave it empty to auto-generate data/.secret).');
  const ctx = createApp({ dataDir: process.env.XOFT_DATA_DIR || './data' });
  listen(ctx.app, process.env).then(({ server, host, port, tls }) => {
    ctx.startScheduler(); ctx.attach?.(server); console.log(`XOFT AI running at ${tls ? 'https' : 'http'}://${host}:${port}`);
    if (!['127.0.0.1', 'localhost', '::1'].includes(host) && !tls && process.env.XOFT_HTTPS !== 'true') console.log('WARNING: exposed beyond localhost without HTTPS. Set XOFT_TLS_CERT/XOFT_TLS_KEY or use an HTTPS reverse proxy (docs/DEPLOYMENT.md).');
    let closing = false;
    const stop = async (code = 0) => { if (closing) return; closing = true; console.log('Shutting down…'); server.close(); await Promise.race([ctx.close(), new Promise((r) => setTimeout(r, 4000))]); process.exit(code); };
    for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => stop(0));
    process.on('uncaughtException', (e) => { console.error('Fatal:', e); stop(1); });
    process.on('unhandledRejection', (e) => console.error('Unhandled rejection:', e));
  }).catch((e) => { console.error(e.code === 'EADDRINUSE' ? `Port ${process.env.PORT || 3000} is already in use. Set PORT in .env.` : e.message); process.exit(1); });
}
