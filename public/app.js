(() => {
'use strict';
const $root = document.getElementById('root');
const S = { ui: null, presets: {}, nav: [], widgets: [], editing: false, ov: null, page: null, poll: null };
const ICONS = {
  overview: 'M3 12l9-8 9 8M5 10v10h5v-6h4v6h5V10', chat: 'M21 12a8 8 0 01-11.5 7.2L3 21l1.8-6.2A8 8 0 1121 12z', voice: 'M12 3a3 3 0 00-3 3v6a3 3 0 006 0V6a3 3 0 00-3-3zM5 11a7 7 0 0014 0M12 18v3',
  memory: 'M12 3a9 9 0 100 18 9 9 0 000-18zM8 12h8M12 8v8', projects: 'M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z', agents: 'M12 2l3 6 6 1-4.5 4.3L17.5 20 12 17l-5.5 3 1-6.7L3 9l6-1z',
  tasks: 'M9 11l3 3 8-8M4 12v7a2 2 0 002 2h12a2 2 0 002-2v-4', browser: 'M12 3a9 9 0 100 18 9 9 0 000-18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18', computer: 'M3 5h18v11H3zM8 21h8M12 16v5',
  files: 'M6 3h8l5 5v13H6zM14 3v5h5', knowledge: 'M4 5a2 2 0 012-2h13v16H6a2 2 0 00-2 2zM4 19V5', automations: 'M13 2L4 14h7l-1 8 9-12h-7z', integrations: 'M9 7V3M15 7V3M7 7h10v5a5 5 0 01-10 0zM12 17v4',
  activity: 'M3 12h4l3-8 4 16 3-8h4', coding: 'M8 8l-5 4 5 4M16 8l5 4-5 4M14 5l-4 14', security: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z', settings: 'M12 15a3 3 0 100-6 3 3 0 000 6zM19 12a7 7 0 00-.1-1.2l2-1.5-2-3.5-2.3.9a7 7 0 00-2-1.2L14 3h-4l-.6 2.5a7 7 0 00-2 1.2l-2.3-.9-2 3.5 2 1.5A7 7 0 005 12a7 7 0 00.1 1.2l-2 1.5 2 3.5 2.3-.9a7 7 0 002 1.2L10 21h4l.6-2.5a7 7 0 002-1.2l2.3.9 2-3.5-2-1.5c.1-.4.1-.8.1-1.2z'
};
const TITLES = { overview: 'Overview', chat: 'AI Chat', voice: 'Voice Assistant', memory: 'Memory', projects: 'Projects', agents: 'Agents', tasks: 'Tasks', browser: 'Browser Control', computer: 'Computer Control', coding: 'Coding Workspace', security: 'Security', files: 'Files', knowledge: 'Knowledge & Research', automations: 'Automation', integrations: 'Integrations', activity: 'Activity History', settings: 'Settings' };
const WTITLES = { status: 'XOFT status', provider: 'AI provider', voice: 'Voice', memory: 'Memory', activeTasks: 'Active tasks', completedTasks: 'Completed tasks', agents: 'Agents', conversations: 'Recent conversations', activity: 'Recent activity', health: 'Provider health', system: 'System' };
const ACCENTS = ['#4cc9f0', '#4895ef', '#8b7cf6', '#3ddc97', '#f5b84b', '#ff6b9a'];

function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false || (k === 'style' && v === '')) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k === 'class') e.className = v; else if (k === 'value') e.value = v; else if (k === 'checked' || k === 'disabled' || k === 'selected') e[k] = !!v; else e.setAttribute(k, v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(String(c)));
  return e;
}
function icon(name) { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', 'ic'); const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', ICONS[name] || ICONS.overview); s.append(p); return s; }
function toast(msg, err) { const t = h('div', { class: 'toast' + (err ? ' err' : ''), role: 'status' }, msg); document.body.append(t); setTimeout(() => t.remove(), 3500); }
async function api(method, url, body) {
  const r = await fetch(url, { method, credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-requested-with': 'xoft' }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && !url.startsWith('/api/auth/')) { showAuth(); throw new Error('Signed out'); }
  if (!r.ok) throw new Error(j.error || 'Request failed (' + r.status + ')');
  return j;
}
const act = (fn, ok) => async (e) => { try { await fn(e); if (ok) toast(ok); } catch (x) { toast(x.message, true); } };
const ago = (t) => { const s = Math.round((Date.now() - t) / 1000); return s < 60 ? 'just now' : s < 3600 ? Math.round(s / 60) + ' min ago' : s < 86400 ? Math.round(s / 3600) + ' h ago' : new Date(t).toLocaleDateString(); };
const statusBadge = (s) => h('span', { class: 'badge ' + ({ done: 'ok', running: 'warn', waiting_approval: 'warn', failed: 'bad', cancelled: '', implemented: 'ok', partial: 'warn', unavailable: 'bad' }[s] || '') }, s.replace('_', ' '));

// ---------- auth ----------
async function boot() {
  const st = await fetch('/api/status').then((r) => r.json());
  if (st.setupRequired) return showAuth(true);
  if (!st.signedIn) return showAuth(false);
  await loadApp();
}
function showAuth(setup) {
  clearInterval(S.poll); $root.replaceChildren();
  const u = h('input', { id: 'u', autocomplete: 'username', 'aria-label': 'Username' }), p = h('input', { id: 'p', type: 'password', autocomplete: setup ? 'new-password' : 'current-password', 'aria-label': 'Password' });
  const go = act(async () => { await api('POST', setup ? '/api/auth/setup' : '/api/auth/login', { username: u.value, password: p.value }); await loadApp(); });
  p.addEventListener('keydown', (e) => e.key === 'Enter' && go());
  $root.append(h('div', { class: 'auth' }, h('div', { class: 'brand', style: '' }, logo(), h('div', null, 'XOFT AI', h('small', null, 'Personal AI Operating System'))),
    h('div', { class: 'card' }, h('h3', null, setup ? 'Create the owner account' : 'Sign in'), setup ? h('p', { class: 'muted small' }, 'First run: this account owns the instance. Use at least 10 characters.') : null,
      h('label', { for: 'u' }, 'Username'), u, h('label', { for: 'p' }, 'Password'), p, h('div', { class: 'row', style: '' }, h('button', { class: 'btn pri', onclick: go }, setup ? 'Create account' : 'Sign in')))));
}
function logo() { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 32 32'); s.setAttribute('width', '30'); s.setAttribute('height', '30'); s.innerHTML = '<rect width="32" height="32" rx="8" fill="#151820" stroke="#262b37"/><path d="M9 9l14 14" stroke="#4cc9f0" stroke-width="3.5" stroke-linecap="round"/><path d="M23 9L9 23" stroke="#8b7cf6" stroke-width="3.5" stroke-linecap="round"/>'; return s; }

// ---------- shell ----------
function applyUi() {
  const u = S.ui, r = document.documentElement;
  r.dataset.theme = u.theme; r.style.setProperty('--accent', u.accent);
  document.body.className = u.density === 'compact' ? 'compact' : '';
}
async function loadApp() {
  const d = await api('GET', '/api/ui'); Object.assign(S, { ui: d.ui, presets: d.presets, nav: d.nav, widgets: d.widgets });
  applyUi(); renderShell();
  if (!location.hash.slice(2)) location.hash = '#/' + S.ui.startPage;
  route(); clearInterval(S.poll); S.poll = setInterval(pollApprovals, 4000);
  window.onhashchange = route;
}
async function saveUi(patch) { const r = await api('PUT', '/api/ui', patch); S.ui = r.ui; applyUi(); }
function renderShell() {
  const u = S.ui, order = u.sidebar.order.filter((n) => !u.sidebar.hidden.includes(n));
  const app = h('div', { class: 'app' + (u.sidebar.collapsed ? ' collapsed' : ''), id: 'app' },
    h('aside', { class: 'side', 'aria-label': 'Main navigation' }, h('div', { class: 'brand' }, logo(), h('div', null, 'XOFT', h('small', null, 'AI Personal Assistant'))),
      h('nav', null, order.map((n) => h('a', { href: '#/' + n, 'data-n': n, onclick: () => app.classList.remove('open') }, icon(n), h('span', null, TITLES[n])))),
      h('div', { class: 'sidefoot' }, h('button', { class: 'btn sm', title: 'Collapse or expand sidebar', 'aria-label': 'Toggle sidebar width', onclick: act(async () => { await saveUi({ sidebar: { collapsed: !S.ui.sidebar.collapsed } }); app.classList.toggle('collapsed', S.ui.sidebar.collapsed); }) }, '⇔'),
        h('button', { class: 'btn sm', onclick: act(async () => { await saveUi({ theme: S.ui.theme === 'dark' ? 'light' : 'dark' }); }) }, 'Theme'))),
    h('div', { class: 'scrim', onclick: () => app.classList.remove('open') }),
    h('main', { class: 'main' }, h('header', { class: 'top' }, h('button', { class: 'btn menu', 'aria-label': 'Open menu', onclick: () => app.classList.add('open') }, '☰'), h('h1', { id: 'title' }), h('a', { id: 'apprbadge', class: 'btn sm', href: '#/tasks', hidden: true }, ''), h('span', { class: 'muted small', id: 'whoami' })), h('div', { class: 'content', id: 'content', tabindex: '-1' })));
  $root.replaceChildren(app);
  api('GET', '/api/auth/me').then((m) => { document.getElementById('whoami').textContent = m.username; });
}
async function pollApprovals() {
  if (document.hidden) return;
  try { const a = await api('GET', '/api/approvals'), b = document.getElementById('apprbadge'); if (b) { b.hidden = !a.length; b.textContent = a.length + ' approval' + (a.length === 1 ? '' : 's') + ' waiting'; } } catch { /* ignore */ }
}
const PAGES = {};
function route() {
  const page = location.hash.slice(2).split('/')[0]; const p = PAGES[page] ? page : 'overview'; S.page = p;
  clearInterval(S.tick); document.querySelectorAll('nav a').forEach((a) => a.classList.toggle('on', a.dataset.n === p));
  const real = document.getElementById('content'); if (!real) return;
  const token = (S.rt = (S.rt || 0) + 1); // only the newest navigation may draw: a slower, older page must never replace it
  document.getElementById('title').textContent = TITLES[p]; real.replaceChildren(h('p', { class: 'muted' }, 'Loading…'));
  const box = h('div', { class: 'pagebox' }); // each navigation renders into its own container, attached only if it is still the newest; pages keep a live handle on it
  Promise.resolve(PAGES[p](box)).then(() => {
    if (token !== S.rt) return; real.replaceChildren(box);
    real.querySelectorAll('.msgs').forEach((m) => { m.scrollTop = m.scrollHeight; }); real.querySelector('textarea[aria-label="Message"]')?.focus();
  }).catch((e) => { if (token === S.rt) real.replaceChildren(h('div', { class: 'card' }, 'Could not load this page: ' + e.message)); });
}

// ---------- overview + widget customisation ----------
const layoutOf = () => (S.presets[S.ui.activeLayout] || S.ui.layouts[S.ui.activeLayout] || S.presets.Default).widgets;
function widgetBody(id, o) {
  const kv = (a, b) => h('div', { class: 'row small' }, h('span', { class: 'muted grow' }, a), h('span', null, b));
  switch (id) {
    case 'status': return [h('div', { class: 'row' }, h('span', { class: 'dot' }), h('span', { class: 'big' }, 'XOFT online')), h('p', { class: 'muted small' }, o.pendingApprovals ? o.pendingApprovals + ' action(s) awaiting your approval.' : 'All systems normal. Nothing is waiting for approval.')];
    case 'provider': return [h('div', { class: 'big' }, o.provider.name), h('p', { class: 'muted small' }, 'Model: ' + o.provider.model)];
    case 'voice': return [kv('Wake word', o.voice.wakeWord), kv('Language', o.voice.language), kv('Capture', 'Android companion'), h('a', { href: '#/voice' }, 'Voice settings')];
    case 'memory': return [h('div', { class: 'big' }, o.memory.total), h('p', { class: 'muted small' }, Object.entries(o.memory.byCategory).filter((x) => x[1]).map((x) => x[0].replace('_', ' ') + ' ' + x[1]).join(' · ') || 'Nothing saved yet')];
    case 'activeTasks': return [h('div', { class: 'big' }, o.tasks.active), h('p', { class: 'muted small' }, 'running or waiting')];
    case 'completedTasks': return [h('div', { class: 'big' }, o.tasks.completed), h('p', { class: 'muted small' }, o.tasks.failed + ' failed')];
    case 'agents': return o.agents.map((a) => kv(a.name, a.enabled ? 'on' : a.unavailable ? 'unavailable' : 'off'));
    case 'conversations': return o.conversations.length ? o.conversations.map((c) => h('div', { class: 'row small' }, h('a', { class: 'grow', href: '#/chat/' + c.id }, c.title), h('span', { class: 'muted' }, ago(c.updatedAt)))) : h('p', { class: 'muted small' }, 'No conversations yet.');
    case 'activity': return o.activity.length ? o.activity.map((l) => kv(l.action, ago(l.ts))) : h('p', { class: 'muted small' }, 'No activity yet.');
    case 'health': return o.providers.length ? o.providers.map((p) => kv(p.name, p.health ? (p.health.ok ? 'healthy' : 'failing') : 'untested')) : h('p', { class: 'muted small' }, 'No providers configured. XOFT is using its offline rules engine.');
    case 'system': return [kv('Memory in use', o.system.rssMb + ' MB'), kv('Uptime', o.system.uptimeMin + ' min'), kv('Node', o.system.node)];
  }
}
PAGES.overview = async (c) => {
  S.ov = await api('GET', '/api/overview'); const o = S.ov;
  let widgets = JSON.parse(JSON.stringify(layoutOf()));
  const persist = async (ws, name) => { const n = name || S.ui.activeLayout; if (S.presets[n]) { let k = n + ' (custom)'; await saveUi({ layouts: { ...S.ui.layouts, [k]: { widgets: ws } }, activeLayout: k }); } else await saveUi({ layouts: { ...S.ui.layouts, [n]: { widgets: ws } }, activeLayout: n }); };
  const draw = () => {
    let dragFrom = null;
    const grid = h('div', { class: 'grid' + (S.editing ? ' edit' : '') }, widgets.map((w, i) => {
      const tools = S.editing ? h('div', { class: 'wtools' }, [['↑', 'Move up', () => i > 0 && widgets.splice(i - 1, 0, widgets.splice(i, 1)[0])], ['↓', 'Move down', () => i < widgets.length - 1 && widgets.splice(i + 1, 0, widgets.splice(i, 1)[0])], ['⇔', 'Resize', () => { w.size = w.size % 3 + 1; }], ['✕', 'Remove widget', () => widgets.splice(i, 1)]].map(([t, l, f]) => h('button', { class: 'btn sm', title: l, 'aria-label': l, onclick: () => { f(); draw(); } }, t))) : null;
      const card = h('section', { class: 'card w' + w.size, draggable: S.editing ? 'true' : null, 'aria-label': WTITLES[w.id] }, tools, h('h3', null, WTITLES[w.id]), widgetBody(w.id, o));
      card.addEventListener('dragstart', () => { dragFrom = i; });
      card.addEventListener('dragover', (e) => { if (S.editing) { e.preventDefault(); card.classList.add('over'); } });
      card.addEventListener('dragleave', () => card.classList.remove('over'));
      card.addEventListener('drop', (e) => { e.preventDefault(); if (dragFrom != null && dragFrom !== i) { widgets.splice(i, 0, widgets.splice(dragFrom, 1)[0]); draw(); } });
      return card;
    }));
    const names = [...Object.keys(S.presets), ...Object.keys(S.ui.layouts)];
    const sel = h('select', { 'aria-label': 'Dashboard layout', onchange: act(async (e) => { await saveUi({ activeLayout: e.target.value }); widgets = JSON.parse(JSON.stringify(layoutOf())); draw(); }) }, names.map((n) => h('option', { value: n, selected: n === S.ui.activeLayout }, n)));
    const missing = S.widgets.filter((id) => !widgets.some((w) => w.id === id));
    const bar = h('div', { class: 'row', style: '' }, h('div', null, sel), h('button', { class: 'btn', onclick: () => { S.editing = !S.editing; draw(); } }, S.editing ? 'Done' : 'Customise'),
      S.editing ? [
        missing.length ? h('select', { 'aria-label': 'Add widget', onchange: (e) => { if (e.target.value) { widgets.push({ id: e.target.value, size: 1 }); draw(); } } }, h('option', { value: '' }, 'Add widget…'), missing.map((id) => h('option', { value: id }, WTITLES[id]))) : null,
        h('button', { class: 'btn pri', onclick: act(() => persist(widgets), 'Layout saved') }, 'Save'),
        h('button', { class: 'btn', onclick: act(async () => { const n = prompt('Name for the new layout'); if (n && n.trim()) { await persist(widgets, n.trim().slice(0, 40)); draw(); } }) }, 'Save as…'),
        h('button', { class: 'btn', onclick: act(async () => { await saveUi({ activeLayout: 'Default' }); widgets = JSON.parse(JSON.stringify(S.presets.Default.widgets)); draw(); }, 'Default restored') }, 'Restore default'),
        S.ui.layouts[S.ui.activeLayout] ? h('button', { class: 'btn bad', onclick: act(async () => { const ls = { ...S.ui.layouts }; delete ls[S.ui.activeLayout]; await saveUi({ layouts: ls, activeLayout: 'Default' }); widgets = JSON.parse(JSON.stringify(S.presets.Default.widgets)); draw(); }) }, 'Delete layout') : null] : null);
    c.replaceChildren(bar, h('div', { style: '' }), grid);
    c.firstChild.style.marginBottom = 'var(--pad)';
  };
  draw();
};

// ---------- chat ----------
PAGES.chat = async (c) => {
  const cid0 = location.hash.split('/')[2]; let cid = cid0 || null, busy = null;
  const convs = h('div', { class: 'convs card' }), msgs = h('div', { class: 'msgs', 'aria-live': 'polite' });
  const agents = await api('GET', '/api/agents');
  const input = h('textarea', { rows: '2', placeholder: 'Message XOFT…', 'aria-label': 'Message' });
  const agentSel = h('select', { 'aria-label': 'Agent', style: '' }, h('option', { value: '' }, 'Auto-route'), agents.filter((a) => a.enabled).map((a) => h('option', { value: a.id }, a.name)));
  agentSel.style.width = 'auto';
  const sendBtn = h('button', { class: 'btn pri' }, 'Send'), fileIn = h('input', { type: 'file', accept: '.txt,.md,.csv,.json,.js,.py,.html,.log', hidden: true });
  let attach = '';
  fileIn.onchange = async () => { const f = fileIn.files[0]; if (!f) return; if (f.size > 100000) return toast('Attachment too large (100 KB max)', true); attach = `[Attached file: ${f.name}]\n${await f.text()}\n\n`; toast('Attached ' + f.name); };
  const addMsg = (role, text) => { const m = h('div', { class: 'msg ' + role }, h('span', { class: 'body' }, text)); if (role === 'assistant') m.append(h('div', { class: 'acts' }, h('button', { class: 'btn sm', onclick: () => navigator.clipboard?.writeText(m.querySelector('.body').textContent).then(() => toast('Copied')) }, 'Copy'), ' ', h('button', { class: 'btn sm', onclick: () => regen() }, 'Regenerate'))); msgs.append(m); msgs.scrollTop = msgs.scrollHeight; return m; };
  async function loadConvs(q) { const l = await api('GET', '/api/conversations' + (q ? '?q=' + encodeURIComponent(q) : '')); convs.replaceChildren(h('button', { class: 'btn sm', onclick: () => { location.hash = '#/chat'; route(); } }, '+ New chat'), h('input', { placeholder: 'Search chats', 'aria-label': 'Search conversations', oninput: (e) => loadConvs(e.target.value) }), l.map((x) => h('a', { class: x.id === cid ? 'on' : '', onclick: () => { location.hash = '#/chat/' + x.id; route(); } }, x.title || 'Untitled', ' ', h('button', { class: 'btn sm bad', title: 'Delete', 'aria-label': 'Delete conversation', onclick: act(async (e) => { e.stopPropagation(); if (confirm('Delete this conversation?')) { await api('DELETE', '/api/conversations/' + x.id); if (cid === x.id) { location.hash = '#/chat'; } route(); } }) }, '✕')))); if (!q) convs.lastQ = ''; }
  async function send(text) {
    if (busy) return; const body = attach + text; attach = '';
    addMsg('user', body); const out = addMsg('assistant', ''), chips = h('div', { class: 'chips' }), bodyEl = out.querySelector('.body'); out.prepend(chips); busy = new AbortController(); sendBtn.textContent = 'Stop';
    try {
      const r = await fetch('/api/chat', { method: 'POST', credentials: 'same-origin', signal: busy.signal, headers: { 'content-type': 'application/json', 'x-requested-with': 'xoft' }, body: JSON.stringify({ message: body, conversationId: cid, agentId: agentSel.value || undefined }) });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Request failed');
      const rd = r.body.getReader(), dec = new TextDecoder(); let buf = '', live = null;
      for (;;) {
        const { done, value } = await rd.read(); if (done) break; buf += dec.decode(value, { stream: true });
        let i; while ((i = buf.indexOf('\n\n')) >= 0) { const ev = JSON.parse(buf.slice(buf.indexOf('{'), i)); buf = buf.slice(i + 2);
          if (ev.type === 'meta') cid = ev.conversationId;
          else if (ev.type === 'agent') chips.append(h('span', { class: 'chip' }, ev.agent + (ev.routed ? ' (auto)' : '')));
          else if (ev.type === 'step') { live?.classList.remove('live'); const t = { thinking: 'Thinking', tool: 'Tool: ' + ev.step.name, approval_wait: 'Waiting for approval', tool_denied: 'Denied: ' + ev.step.name, tool_error: 'Tool error' }[ev.step.type] || ev.step.type; live = h('span', { class: 'chip live', title: ev.step.detail }, t); chips.append(live); }
          else if (ev.type === 'approval') out.append(h('div', { class: 'appr', role: 'alert' }, h('strong', null, 'Approval needed: ' + ev.tool), h('div', null, h('code', null, JSON.stringify(ev.args))), ev.preview ? h('pre', null, ev.preview) : null, h('div', { class: 'row', style: '' }, h('button', { class: 'btn pri sm', onclick: act(async (e) => { await api('POST', '/api/approvals/' + ev.id, { approve: true }); e.target.closest('.appr').remove(); }) }, 'Approve'), ev.risk === 'desktop' ? h('button', { class: 'btn sm', onclick: act(async (e) => { await api('POST', '/api/approvals/' + ev.id, { approve: true, grantMinutes: 5 }); e.target.closest('.appr').remove(); }) }, 'Approve & allow 5 min') : null, h('button', { class: 'btn sm', onclick: act(async (e) => { await api('POST', '/api/approvals/' + ev.id, { approve: false }); e.target.closest('.appr').remove(); }) }, 'Deny'))));
          else if (ev.type === 'token') { bodyEl.textContent += ev.text; msgs.scrollTop = msgs.scrollHeight; }
          else if (ev.type === 'error') bodyEl.textContent = 'Error: ' + ev.error;
          else if (ev.type === 'done') { live?.classList.remove('live'); if (ev.metrics && ev.metrics.firstDeltaMs != null) out.append(h('div', { class: 'muted small metrics' }, `first word in ${ev.metrics.firstDeltaMs} ms · ${(ev.metrics.totalMs / 1000).toFixed(1)} s total`)); } }
      }
    } catch (e) { if (e.name === 'AbortError') bodyEl.textContent += (bodyEl.textContent ? '\n' : '') + '[stopped]'; else bodyEl.textContent = 'Error: ' + e.message; }
    busy = null; sendBtn.textContent = 'Send'; loadConvs();
  }
  const regen = () => { const us = [...msgs.querySelectorAll('.msg.user .body')]; if (us.length) send(us.at(-1).textContent); };
  sendBtn.onclick = () => { if (busy) return busy.abort(); const t = input.value.trim(); if (t) { input.value = ''; send(t); } };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendBtn.click(); } });
  if (cid) { try { const d = await api('GET', '/api/conversations/' + cid); d.messages.forEach((m) => addMsg(m.role, m.content)); } catch { cid = null; } }
  c.style.padding = '0'; c.replaceChildren(h('div', { class: 'chat', style: '' }, convs, h('div', { class: 'thread' }, msgs, h('div', { class: 'composer' }, input, agentSel, h('button', { class: 'btn', title: 'Attach a text file', 'aria-label': 'Attach file', onclick: () => fileIn.click() }, '📎'), fileIn, sendBtn))));
  c.firstChild.style.padding = 'var(--pad)'; loadConvs(); input.focus();
  if (!msgs.children.length) addMsg('assistant', 'Hello, I am XOFT. Try: "remember that I prefer short answers", "calculate 18*24", "list files" or "fetch https://example.com". Add an AI provider under Integrations for full conversation.');
};

// ---------- generic helpers for list pages ----------
const page = (c, ...kids) => { c.style.padding = ''; c.replaceChildren(...kids.flat().filter((k) => k != null && k !== false)); };
const field = (label, el) => h('div', null, h('label', null, label), el);

PAGES.voice = async (c) => {
  const v = S.ui.voice; const devs = await api('GET', '/api/devices');
  const wake = h('input', { value: v.wakeWord }), lang = h('select', null, [['en', 'English'], ['pcm', 'Nigerian Pidgin'], ['ig', 'Igbo']].map(([k, n]) => h('option', { value: k, selected: v.language === k }, n))), speed = h('input', { type: 'number', min: '0.5', max: '2', step: '0.1', value: v.speed }), intr = h('input', { type: 'checkbox', checked: v.interrupt, style: '' });
  intr.style.width = 'auto'; const test = h('input', { placeholder: 'Type what you would say…' }), out = h('pre', null, '—');
  page(c, h('div', { class: 'card' }, h('h3', null, 'How voice works in XOFT'), h('p', { class: 'small muted' }, 'Microphone capture, wake word, voice activity detection and speech recognition run in the native Android companion app (not in the browser). The Android app sends the recognised text to this server and speaks the reply. This web build includes the secure server endpoint (POST /api/voice/utterance); the Android app itself is not part of this archive.')),
    h('div', { class: 'card' }, h('h3', null, 'Voice settings'), h('div', { class: 'row' }, field('Wake word', wake), field('Language', lang), field('Speech speed', speed)), h('label', null, intr, ' Allow interrupting speech (barge-in)'), h('p', { class: 'small muted' }, 'Voice requests cannot run risky tools: file writes and deletes are denied unless approved in the dashboard.'), h('button', { class: 'btn pri', onclick: act(() => saveUi({ voice: { wakeWord: wake.value, language: lang.value, speed: +speed.value, interrupt: intr.checked } }), 'Voice settings saved') }, 'Save')),
    h('div', { class: 'card' }, h('h3', null, 'Test the voice endpoint'), h('div', { class: 'row' }, h('div', { class: 'grow' }, test), h('button', { class: 'btn', onclick: act(async () => { const r = await api('POST', '/api/voice/utterance', { text: test.value }); out.textContent = r.reply; }) }, 'Send')), out),
    devicesCard(devs));
};
function devicesCard(devs) {
  const name = h('input', { placeholder: 'Device name, e.g. Pixel 8' }), shown = h('pre', { hidden: true });
  return h('div', { class: 'card' }, h('h3', null, 'Connected devices (Android companion tokens)'), h('div', { class: 'list' }, devs.map((d) => h('div', null, h('span', { class: 'grow' }, d.name, h('span', { class: 'muted small' }, ' · last seen ' + (d.lastSeen ? ago(d.lastSeen) : 'never'))), h('button', { class: 'btn sm bad', onclick: act(async () => { await api('DELETE', '/api/devices/' + d.id); route(); }, 'Device revoked') }, 'Revoke')))),
    h('div', { class: 'row' }, h('div', { class: 'grow' }, name), h('button', { class: 'btn', onclick: act(async () => { const r = await api('POST', '/api/devices', { name: name.value }); shown.hidden = false; shown.textContent = 'Token (shown once, copy it now):\n' + r.token; }) }, 'Create token')), shown);
}

PAGES.memory = async (c, fixed) => {
  let cat = fixed || ''; const d = await api('GET', '/api/memory'); const text = h('textarea', { rows: '2', placeholder: fixed ? 'Add a project note…' : 'Add a memory…' }), csel = h('select', null, d.categories.map((x) => h('option', { value: x, selected: x === (fixed || 'long_term') }, x.replace('_', ' '))));
  const items = (cat ? d.items.filter((m) => m.category === cat) : d.items);
  const search = h('input', { placeholder: 'Filter memories', 'aria-label': 'Filter', oninput: (e) => list.querySelectorAll('[data-t]').forEach((r) => { r.hidden = !r.dataset.t.includes(e.target.value.toLowerCase()); }) });
  const list = h('div', { class: 'list' }, items.length ? items.map((m) => h('div', { 'data-t': (m.text + m.category).toLowerCase() }, h('span', { class: 'badge' }, m.category.replace('_', ' ')), h('span', { class: 'grow' }, m.text, h('span', { class: 'muted small' }, ' · ' + ago(m.updatedAt))), h('button', { class: 'btn sm', onclick: act(async () => { const t = prompt('Correct this memory', m.text); if (t && t.trim()) { await api('PUT', '/api/memory/' + m.id, { text: t }); route(); } }) }, 'Edit'), h('button', { class: 'btn sm bad', onclick: act(async () => { await api('DELETE', '/api/memory/' + m.id); route(); }) }, 'Delete'))) : h('p', { class: 'muted' }, 'Nothing here yet.'));
  page(c, h('div', { class: 'card' }, h('div', { class: 'row' }, h('div', { class: 'grow' }, text), fixed ? null : csel, h('button', { class: 'btn pri', onclick: act(async () => { await api('POST', '/api/memory', { text: text.value, category: fixed || csel.value }); route(); }, 'Saved') }, 'Add'))),
    h('div', { class: 'card' }, h('div', { class: 'row' }, h('div', { class: 'grow' }, search), fixed ? null : h('button', { class: 'btn', onclick: act(async () => { await api('POST', '/api/memory/summarize-day'); route(); }, 'Daily summary saved') }, 'Summarise today')), list));
};
PAGES.projects = (c) => PAGES.memory(c, 'project');

PAGES.agents = async (c) => {
  const as = await api('GET', '/api/agents'), input = h('textarea', { rows: '2', placeholder: 'Give a task…' }), sel = h('select', null, h('option', { value: '' }, 'Auto-route'), as.filter((a) => a.enabled).map((a) => h('option', { value: a.id }, a.name)));
  page(c, h('div', { class: 'card' }, h('h3', null, 'Assign a task'), h('div', { class: 'row' }, h('div', { class: 'grow' }, input), sel, h('button', { class: 'btn pri', onclick: act(async () => { await api('POST', '/api/tasks', { input: input.value, agentId: sel.value || undefined }); location.hash = '#/tasks'; }) }, 'Run'))),
    h('div', { class: 'card list' }, as.map((a) => h('div', null, h('div', { class: 'grow' }, h('strong', null, a.name), ' ', statusBadge(a.status), h('div', { class: 'small muted' }, a.unavailable || ('Tools: ' + (a.tools.join(', ') || 'none')))), a.unavailable ? null : h('label', { class: 'row', style: '' }, h('input', { type: 'checkbox', checked: a.enabled, style: '', onchange: act(async (e) => { await api('PUT', '/api/agents/' + a.id, { enabled: e.target.checked }); }) }), 'Enabled')))));
  c.querySelectorAll('input[type=checkbox]').forEach((i) => { i.style.width = 'auto'; });
};

PAGES.tasks = async (c) => {
  const [ts, ap] = await Promise.all([api('GET', '/api/tasks'), api('GET', '/api/approvals')]);
  page(c, ap.length ? h('div', { class: 'card' }, h('h3', null, 'Waiting for your approval'), ap.map((a) => h('div', { class: 'appr' }, h('strong', null, a.tool), h('div', null, h('code', null, JSON.stringify(a.args))), h('div', { class: 'row' }, h('button', { class: 'btn pri sm', onclick: act(async () => { await api('POST', '/api/approvals/' + a.id, { approve: true }); route(); }) }, 'Approve'), h('button', { class: 'btn sm', onclick: act(async () => { await api('POST', '/api/approvals/' + a.id, { approve: false }); route(); }) }, 'Deny'))))) : null,
    h('div', { class: 'card' }, h('div', { class: 'row' }, h('h3', { class: 'grow' }, 'Tasks'), h('button', { class: 'btn sm', onclick: route }, 'Refresh')), ts.length ? h('div', { class: 'list' }, ts.map((t) => h('div', null, h('div', { class: 'grow' }, statusBadge(t.status), ' ', t.input.slice(0, 120), h('div', { class: 'small muted' }, t.agentId + ' · ' + ago(t.createdAt) + (t.parentId ? ' · sub-task' : '')), t.result ? h('details', null, h('summary', null, 'Result'), h('pre', null, t.result)) : null, t.steps.length ? h('details', null, h('summary', null, t.steps.length + ' steps'), h('pre', null, t.steps.map((s) => s.type + ' ' + s.name + ' ' + s.detail).join('\n'))) : null), ['running', 'waiting_approval'].includes(t.status) ? h('button', { class: 'btn sm bad', onclick: act(async () => { await api('POST', '/api/tasks/' + t.id + '/cancel'); setTimeout(route, 300); }) }, 'Cancel') : null))) : h('p', { class: 'muted' }, 'No tasks yet.')));
};

PAGES.browser = (c) => {
  const url = h('input', { placeholder: 'https://example.com', type: 'url', 'aria-label': 'URL' }), out = h('pre', null, '—');
  const run = act(async () => { out.textContent = 'Fetching…'; const r = await api('POST', '/api/tasks', { input: 'fetch ' + url.value, agentId: 'browser' }); for (let i = 0; i < 60; i++) { await new Promise((x) => setTimeout(x, 500)); const t = await api('GET', '/api/tasks/' + r.id); if (!['running', 'waiting_approval'].includes(t.status)) { out.textContent = t.result; return; } } out.textContent = 'Timed out'; });
  page(c, h('div', { class: 'card' }, h('h3', null, 'Browser Agent (text fetch)'), h('p', { class: 'small muted' }, 'Reads public web pages as text. Private/local addresses are blocked. Clicking, typing, tabs and screenshots (Playwright automation) are not implemented in this build.'), h('div', { class: 'row' }, h('div', { class: 'grow' }, url), h('button', { class: 'btn pri', onclick: run }, 'Fetch')), out));
};
PAGES.computer = (c) => page(c, h('div', { class: 'card' }, h('h3', null, 'Computer Control — not available'), h('p', null, 'Desktop control (mouse, keyboard, launching applications, shell commands) is deliberately not implemented in this build. It needs a hardened local runner with explicit OS permissions, command allow-lists and per-action confirmation. The Computer Control Agent is registered but disabled so the rest of XOFT stays safe.')));

PAGES.files = async (c) => {
  let cur = '.'; const box = h('div', { class: 'card' }), ed = h('div', { class: 'card' });
  const load = async (p) => { cur = p; const fs = await api('GET', '/api/files?path=' + encodeURIComponent(p)); const nf = h('input', { placeholder: 'new-file.txt' });
    box.replaceChildren(h('h3', null, 'Workspace: ' + (p === '.' ? '/' : '/' + p)), p !== '.' ? h('button', { class: 'btn sm', onclick: () => load(p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '.') }, '↑ Up') : null, h('div', { class: 'list' }, fs.map((f) => h('div', null, h('a', { class: 'grow', href: '#', onclick: (e) => { e.preventDefault(); f.dir ? load((p === '.' ? '' : p + '/') + f.name) : open((p === '.' ? '' : p + '/') + f.name); } }, (f.dir ? '📁 ' : '📄 ') + f.name), h('span', { class: 'muted small' }, f.dir ? '' : f.size + ' B')))), h('div', { class: 'row' }, h('div', { class: 'grow' }, nf), h('button', { class: 'btn', onclick: act(() => open((p === '.' ? '' : p + '/') + nf.value, true)) }, 'New file'))); };
  const open = async (path, isNew) => { const r = isNew ? { content: '' } : await api('GET', '/api/files/read?path=' + encodeURIComponent(path)); const ta = h('textarea', { rows: '12', style: '' }, ''); ta.value = r.content; ed.replaceChildren(h('h3', null, path), ta, h('div', { class: 'row' }, h('button', { class: 'btn pri', onclick: act(async () => { await api('PUT', '/api/files', { path, content: ta.value }); await load(cur); }, 'Saved') }, 'Save'), h('button', { class: 'btn bad', onclick: act(async () => { if (confirm('Delete ' + path + '?')) { await api('DELETE', '/api/files?path=' + encodeURIComponent(path)); ed.replaceChildren(); await load(cur); } }) }, 'Delete'))); };
  page(c, h('p', { class: 'small muted' }, 'XOFT can only see this sandboxed workspace folder. Agent writes and deletes need your approval; edits you make here are your own actions.'), box, ed); await load('.');
};

PAGES.knowledge = async (c) => {
  const docs = await api('GET', '/api/knowledge'), title = h('input', { placeholder: 'Title' }), text = h('textarea', { rows: '4', placeholder: 'Paste text, or choose a file below' }), f = h('input', { type: 'file', accept: '.txt,.md,.csv,.json,.html,.log' }), q = h('input', { placeholder: 'Search your documents' }), res = h('div');
  f.onchange = async () => { const x = f.files[0]; if (x) { title.value = x.name; text.value = await x.text(); } };
  page(c, h('div', { class: 'card' }, h('h3', null, 'Add a document'), title, text, f, h('p', { class: 'small muted' }, 'Text formats only. PDF extraction is not available in this build.'), h('button', { class: 'btn pri', onclick: act(async () => { await api('POST', '/api/knowledge', { title: title.value, text: text.value }); route(); }, 'Indexed') }, 'Index')),
    h('div', { class: 'card' }, h('h3', null, 'Search'), h('div', { class: 'row' }, h('div', { class: 'grow' }, q), h('button', { class: 'btn', onclick: act(async () => { const r = await api('GET', '/api/knowledge/search?q=' + encodeURIComponent(q.value)); res.replaceChildren(...(r.length ? r.map((x) => h('p', null, h('strong', null, x.title + ' #' + x.chunk), h('br'), x.text)) : [h('p', { class: 'muted' }, 'No matches.')])); }) }, 'Search')), res),
    h('div', { class: 'card list' }, docs.length ? docs.map((d) => h('div', null, h('span', { class: 'grow' }, d.title, h('span', { class: 'muted small' }, ' · ' + d.chunks + ' chunks')), h('button', { class: 'btn sm bad', onclick: act(async () => { await api('DELETE', '/api/knowledge/' + d.id); route(); }) }, 'Remove'))) : h('p', { class: 'muted' }, 'No documents yet.')));
};

PAGES.automations = async (c) => {
  const as = await api('GET', '/api/automations'), name = h('input', { placeholder: 'Name' }), inp = h('input', { placeholder: 'Task, e.g. system info' }), every = h('input', { type: 'number', min: '1', value: '60' });
  page(c, h('div', { class: 'card' }, h('h3', null, 'Scheduled tasks'), h('p', { class: 'small muted' }, 'Run unattended, so risky tools (file writes/deletes) are automatically denied.'), h('div', { class: 'row' }, field('Name', name), field('Task', inp), field('Every (minutes)', every), h('button', { class: 'btn pri', onclick: act(async () => { await api('POST', '/api/automations', { name: name.value, input: inp.value, everyMinutes: +every.value }); route(); }) }, 'Create'))),
    h('div', { class: 'card list' }, as.length ? as.map((a) => h('div', null, h('div', { class: 'grow' }, a.name, h('div', { class: 'small muted' }, a.input + ' · every ' + a.everyMinutes + ' min · last run ' + (a.lastRun ? ago(a.lastRun) : 'never'))), h('button', { class: 'btn sm', onclick: act(async () => { await api('POST', `/api/automations/${a.id}/run`); toast('Started'); }) }, 'Run now'), h('button', { class: 'btn sm', onclick: act(async () => { await api('PUT', '/api/automations/' + a.id, { enabled: !a.enabled }); route(); }) }, a.enabled ? 'Pause' : 'Resume'), h('button', { class: 'btn sm bad', onclick: act(async () => { await api('DELETE', '/api/automations/' + a.id); route(); }) }, 'Delete'))) : h('p', { class: 'muted' }, 'No automations yet.')));
};

PAGES.integrations = async (c) => {
  const ps = await api('GET', '/api/providers'), devs = await api('GET', '/api/devices');
  const type = h('select', null, ['openrouter', 'gemini', 'openai', 'ollama'].map((t) => h('option', { value: t }, { openrouter: 'OpenRouter', gemini: 'Google Gemini', openai: 'OpenAI / compatible', ollama: 'Ollama (local)' }[t]))), name = h('input', { placeholder: 'Display name' }), model = h('input', { placeholder: 'Model (blank = default)' }), url = h('input', { placeholder: 'Base URL (blank = default)' }), key = h('input', { type: 'password', placeholder: 'API key (stored encrypted on the server)', autocomplete: 'off' });
  const { freeOnly } = await api('GET', '/api/settings/free-only');
  const check = h('input', { type: 'checkbox' }); check.checked = freeOnly;
  check.onchange = act(async () => { await api('PUT', '/api/settings/free-only', { freeOnly: check.checked }); route(); });
  const freeBox = h('p', null, h('label', null, check, ' Free-only mode: only free OpenRouter models and local Ollama are used. Does not cover speech services.'));
  const modelBox = h('div');
  const showQuota = async (p) => {
    const q = await api('GET', `/api/providers/${p.id}/quota`), rows = Object.entries(q);
    modelBox.replaceChildren(h('h3', null, p.name + ' quota (as reported by OpenRouter)'), ...(rows.length ? rows.map(([k, v]) => h('div', { class: 'small' }, k.replace(/_/g, ' ') + ': ' + (v === null ? 'none set' : typeof v === 'object' ? JSON.stringify(v) : v))) : [h('p', { class: 'muted' }, 'OpenRouter reported no quota values.')]));
  };
  const showModels = async (p) => {
    const all = await api('GET', `/api/providers/${p.id}/models`), q = h('input', { placeholder: 'Filter models' }), list = h('div', { class: 'list' });
    const draw = () => {
      const rows = all.filter((m) => (!freeOnly || m.free) && (m.id + ' ' + m.name).toLowerCase().includes(q.value.toLowerCase())).slice(0, 60);
      list.replaceChildren(...(rows.length ? rows.map((m) => h('div', null, h('div', { class: 'grow' }, m.name, h('div', { class: 'small muted' }, m.id + (m.context ? ' · ' + m.context + ' tokens' : '') + (m.free ? ' · free' : ' · paid') + (m.vision ? ' · vision' : ''))), h('button', { class: 'btn sm', onclick: act(async () => { await api('PUT', '/api/providers/' + p.id, { model: m.id }); route(); }) }, m.id === p.model ? 'Selected' : 'Use'))) : [h('p', { class: 'muted' }, 'No matching models.')]));
    };
    const auto = h('button', { class: 'btn sm', onclick: act(async () => { await api('PUT', '/api/providers/' + p.id, { model: 'auto' }); route(); }) }, p.model === 'auto' ? 'Automatic (selected)' : 'Use automatic free selection');
    q.oninput = draw; draw(); modelBox.replaceChildren(h('h3', null, p.name + ' models'), auto, q, list);
  };
  page(c, h('div', { class: 'card' }, h('h3', null, 'AI providers'), h('p', { class: 'small muted' }, 'Order: default provider first, then the others by priority, and finally the built-in offline rules engine. Keys never leave the server. Free tiers may still have limits or require billing — check each provider.'),
    ps.length ? h('div', { class: 'list' }, ps.map((p) => h('div', null, h('div', { class: 'grow' }, h('strong', null, p.name), ' ', h('span', { class: 'badge' }, p.type), p.isDefault ? h('span', { class: 'badge ok' }, 'default') : null, p.enabled ? null : h('span', { class: 'badge' }, 'disabled'), h('div', { class: 'small muted' }, (p.model === 'auto' ? 'automatic free models' + (p.health?.model ? ' (last: ' + p.health.model + ')' : '') : p.model) + ' · ' + p.usage.requests + ' req · ~' + p.usage.tokens + ' tokens · ' + (p.health ? (p.health.ok ? 'healthy' : 'failing: ' + p.health.error) : 'untested'))),
      h('button', { class: 'btn sm', onclick: act(async () => { const r = await api('POST', `/api/providers/${p.id}/test`); toast(r.ok ? 'Connection OK (' + r.ms + ' ms)' : 'Failed: ' + r.error, !r.ok); route(); }) }, 'Test'), p.type === 'openrouter' ? h('button', { class: 'btn sm', onclick: act(() => showModels(p)) }, 'Models') : null, p.type === 'openrouter' ? h('button', { class: 'btn sm', onclick: act(async () => showQuota(p)) }, 'Quota') : null, p.isDefault ? null : h('button', { class: 'btn sm', onclick: act(async () => { await api('PUT', '/api/providers/' + p.id, { isDefault: true }); route(); }) }, 'Make default'), h('button', { class: 'btn sm', onclick: act(async () => { await api('PUT', '/api/providers/' + p.id, { enabled: !p.enabled }); route(); }) }, p.enabled ? 'Disable' : 'Enable'), h('button', { class: 'btn sm bad', onclick: act(async () => { if (confirm('Remove provider?')) { await api('DELETE', '/api/providers/' + p.id); route(); } }) }, 'Remove')))) : h('p', { class: 'muted' }, 'None yet. XOFT is running in offline rules mode.'),
    freeBox, modelBox,
    h('button', { class: 'btn sm', onclick: act(async () => { const x = await api('GET', '/api/system/hardware'); modelBox.replaceChildren(h('h3', null, 'This server'), ...[x.cpu + ' (' + x.cores + ' threads)', 'RAM: ' + x.ramGb + ' GB, ' + x.ramFreeGb + ' GB free', 'Disk free: ' + (x.diskFreeGb ?? 'unknown') + ' GB', 'GPU: ' + (x.gpus?.length ? x.gpus.map((g) => g.name + ' ' + g.memoryGb + ' GB').join(', ') : 'no NVIDIA GPU detected'), x.advice].map((t) => h('div', { class: 'small' }, t))); }) }, 'Check hardware'),
    h('h3', null, 'Add provider'), h('div', { class: 'row' }, field('Type', type), field('Name', name), field('Model', model)), field('Base URL', url), field('API key', key), h('p'), h('button', { class: 'btn pri', onclick: act(async () => { await api('POST', '/api/providers', { type: type.value, name: name.value || undefined, model: model.value || undefined, baseUrl: url.value || undefined, apiKey: key.value || undefined }); route(); }, 'Provider added') }, 'Add')),
    devicesCard(devs));
};

PAGES.activity = async (c) => { const l = await api('GET', '/api/audit'); page(c, h('div', { class: 'card list' }, l.length ? l.map((x) => h('div', null, h('span', { class: 'badge' }, x.action), h('span', { class: 'grow small' }, JSON.stringify(x.detail).slice(0, 160)), h('span', { class: 'muted small' }, ago(x.ts)))) : h('p', { class: 'muted' }, 'No activity yet.'))); };

PAGES.settings = async (c) => {
  const tab = location.hash.split('/')[2] || 'appearance', u = S.ui;
  const tabs = h('div', { class: 'tabs', role: 'tablist' }, ['appearance', 'memory', 'agents', 'automation', 'security'].map((t) => h('button', { class: t === tab ? 'on' : '', role: 'tab', onclick: () => { location.hash = '#/settings/' + t; } }, t[0].toUpperCase() + t.slice(1))));
  let body;
  if (tab === 'appearance') {
    const move = (i, d) => { const o = [...u.sidebar.order]; const j = i + d; if (j < 0 || j >= o.length) return; [o[i], o[j]] = [o[j], o[i]]; return saveUi({ sidebar: { order: o } }).then(() => { renderShell(); route(); }); };
    const start = h('select', { onchange: act((e) => saveUi({ startPage: e.target.value }), 'Saved') }, S.nav.map((n) => h('option', { value: n, selected: n === u.startPage }, TITLES[n])));
    const lay = h('select', { onchange: act((e) => saveUi({ activeLayout: e.target.value }), 'Layout changed') }, [...Object.keys(S.presets), ...Object.keys(u.layouts)].map((n) => h('option', { value: n, selected: n === u.activeLayout }, n)));
    body = [h('div', { class: 'card' }, h('h3', null, 'Theme'), h('div', { class: 'row' }, field('Mode', h('select', { onchange: act((e) => saveUi({ theme: e.target.value })) }, ['dark', 'light'].map((t) => h('option', { value: t, selected: t === u.theme }, t)))), field('Density', h('select', { onchange: act((e) => saveUi({ density: e.target.value })) }, ['comfortable', 'compact'].map((t) => h('option', { value: t, selected: t === u.density }, t)))), field('Start page', start), field('Dashboard layout', lay)),
      h('label', null, 'Accent colour'), h('div', { class: 'row' }, ACCENTS.map((a) => h('button', { class: 'swatch' + (a === u.accent ? ' on' : ''), 'aria-label': 'Accent ' + a, onclick: act(async () => { await saveUi({ accent: a }); route(); }) })), h('input', { type: 'color', value: u.accent, 'aria-label': 'Custom accent', onchange: act((e) => saveUi({ accent: e.target.value })) }))),
    h('div', { class: 'card' }, h('h3', null, 'Sidebar'), h('p', { class: 'small muted' }, 'Reorder and show or hide pages. Settings always stays visible.'), h('div', { class: 'list' }, u.sidebar.order.map((n, i) => h('div', null, h('span', { class: 'grow' }, TITLES[n]), h('button', { class: 'btn sm', 'aria-label': 'Move up', onclick: act(() => move(i, -1)) }, '↑'), h('button', { class: 'btn sm', 'aria-label': 'Move down', onclick: act(() => move(i, 1)) }, '↓'), n === 'settings' ? null : h('button', { class: 'btn sm', onclick: act(async () => { const hid = u.sidebar.hidden.includes(n) ? u.sidebar.hidden.filter((x) => x !== n) : [...u.sidebar.hidden, n]; await saveUi({ sidebar: { hidden: hid } }); renderShell(); route(); }) }, u.sidebar.hidden.includes(n) ? 'Show' : 'Hide')))))];
    c.querySelectorAll('.swatch').forEach(() => {});
  } else if (tab === 'memory') {
    const d = await api('GET', '/api/memory'), ret = h('input', { type: 'number', min: '0', value: d.settings.retentionDays }), boxes = d.categories.map((k) => { const i = h('input', { type: 'checkbox', checked: d.settings.enabled[k], 'data-k': k }); i.style.width = 'auto'; return h('label', { class: 'row', style: '' }, i, k.replace('_', ' ')); });
    body = h('div', { class: 'card' }, h('h3', null, 'Memory'), h('p', { class: 'small muted' }, 'Choose what XOFT may remember. Retention deletes memories not updated within N days (0 = keep forever).'), boxes, field('Retention (days)', ret), h('p'), h('button', { class: 'btn pri', onclick: act(async () => { const en = {}; c.querySelectorAll('input[data-k]').forEach((i) => { en[i.dataset.k] = i.checked; }); const r = await api('PUT', '/api/memory/settings', { enabled: en, retentionDays: +ret.value }); toast('Saved' + (r.purged ? ` (${r.purged} expired removed)` : '')); }) }, 'Save'));
  } else if (tab === 'agents') {
    const n = h('input', { type: 'number', min: '1', max: '12', value: u.limits.maxSteps });
    body = h('div', { class: 'card' }, h('h3', null, 'Execution limits'), field('Max steps per task (1–12)', n), h('p', { class: 'small muted' }, 'Enable/disable individual agents on the Agents page.'), h('button', { class: 'btn pri', onclick: act(() => saveUi({ limits: { maxSteps: +n.value } }), 'Saved') }, 'Save'));
  } else if (tab === 'automation') {
    const w = h('input', { type: 'checkbox', checked: u.automation.confirmWrites }), x = h('input', { type: 'checkbox', checked: u.automation.confirmExternal }); w.style.width = x.style.width = 'auto';
    body = h('div', { class: 'card' }, h('h3', null, 'Confirmation policy'), h('label', { class: 'row', style: '' }, w, 'Ask before agents write files'), h('label', { class: 'row', style: '' }, x, 'Ask before agents fetch web pages'), h('p', { class: 'small muted' }, 'Deleting files always requires approval and cannot be turned off. Unattended runs (voice, schedules) deny every action that would need approval.'), h('button', { class: 'btn pri', onclick: act(() => saveUi({ automation: { confirmWrites: w.checked, confirmExternal: x.checked } }), 'Saved') }, 'Save'));
  } else {
    const ss = await api('GET', '/api/auth/sessions'), cur = h('input', { type: 'password', autocomplete: 'current-password' }), nw = h('input', { type: 'password', autocomplete: 'new-password' });
    body = [h('div', { class: 'card' }, h('h3', null, 'Change password'), field('Current', cur), field('New (10+ characters)', nw), h('p'), h('button', { class: 'btn pri', onclick: act(async () => { await api('POST', '/api/auth/password', { current: cur.value, next: nw.value }); cur.value = nw.value = ''; }, 'Password changed; other sessions signed out') }, 'Change')),
      h('div', { class: 'card' }, h('h3', null, 'Active sessions'), h('div', { class: 'list' }, ss.map((s) => h('div', null, h('span', { class: 'grow small' }, s.ua || 'Unknown device', ' · ', s.ip, ' · ', ago(s.lastSeen), s.current ? ' (this device)' : ''), s.current ? null : h('button', { class: 'btn sm bad', onclick: act(async () => { await api('DELETE', '/api/auth/sessions/' + s.id); route(); }) }, 'Revoke'))))),
      h('div', { class: 'card' }, h('button', { class: 'btn', onclick: act(async () => { await api('POST', '/api/auth/logout'); showAuth(false); }) }, 'Sign out'))];
  }
  page(c, tabs, body);
};

// ---------- advanced pages ----------
const tool = (name, args, preview) => api('POST', '/api/tools/' + name, { args, preview });
const fullTool = (name, args, preview) => api('POST', '/api/tools/' + name, { args, preview });
const confirmFull = async (name, args) => { const p = await fullTool(name, args, true); if (p.preview !== null && !confirm((p.preview || name) + '\n\nProceed?')) return null; return fullTool(name, args); };
const shot = (rel) => h('img', { class: 'shot', src: '/api/screenshots/' + String(rel).split('/').pop(), alt: 'Screenshot' });
const confirmTool = async (name, args) => { const p = await tool(name, args, true); if (p.preview !== null && !confirm((p.preview || name) + '\n\nProceed?')) return null; return (await tool(name, args)).result; };
const apprCard = (a, after) => h('div', { class: 'appr', role: 'alert' }, h('strong', null, 'Approval needed: ' + a.tool), h('div', null, h('code', null, JSON.stringify(a.args))), a.preview ? h('pre', null, a.preview) : null, h('div', { class: 'row' }, h('button', { class: 'btn pri sm', onclick: act(async () => { await api('POST', '/api/approvals/' + a.id, { approve: true }); after(); }) }, 'Approve'), a.risk === 'desktop' ? h('button', { class: 'btn sm', onclick: act(async () => { await api('POST', '/api/approvals/' + a.id, { approve: true, grantMinutes: 5 }); after(); }) }, 'Approve & allow 5 min') : null, h('button', { class: 'btn sm', onclick: act(async () => { await api('POST', '/api/approvals/' + a.id, { approve: false }); after(); }) }, 'Deny')));

PAGES.tasks = async (c) => {
  const goal = h('textarea', { rows: '2', placeholder: 'Describe a goal, e.g. "research solar panels and write a report" or "calculate 2+3 then calculate 4*5"', 'aria-label': 'Goal' });
  const jobsBox = h('div'), apprBox = h('div'), tasksBox = h('div', { class: 'card' });
  const loadJobs = async () => {
    const js = await api('GET', '/api/jobs');
    jobsBox.replaceChildren(...(js.length ? js.slice(0, 8).map((j) => h('div', { class: 'card' }, h('div', { class: 'row' }, statusBadge(j.status), h('strong', { class: 'grow' }, j.goal.slice(0, 120)), ['running', 'waiting_approval', 'planned'].includes(j.status) ? h('button', { class: 'btn sm bad', onclick: act(async () => { await api('POST', `/api/jobs/${j.id}/cancel`); loadJobs(); }) }, 'Cancel') : null, ['failed', 'cancelled', 'interrupted'].includes(j.status) ? h('button', { class: 'btn sm', onclick: act(async () => { await api('POST', `/api/jobs/${j.id}/resume`); loadJobs(); }) }, 'Resume') : null),
      h('div', { class: 'list' }, j.steps.map((s) => h('div', null, statusBadge(s.status), h('div', { class: 'grow small' }, `${s.id}. ${s.title}`, h('span', { class: 'muted' }, ` · ${s.agent}${s.attempts > 1 ? ' · ' + s.attempts + ' attempts' : ''}${s.verified ? ' · verified' : ''}`), s.error ? h('div', { class: 'err' }, s.error) : null)))),
      j.summary ? h('details', null, h('summary', null, 'Summary'), h('pre', null, j.summary)) : null)) : [h('p', { class: 'muted' }, 'No jobs yet.')]));
  };
  const loadAppr = async () => { const a = await api('GET', '/api/approvals'); apprBox.replaceChildren(...(a.length ? [h('div', { class: 'card' }, h('h3', null, 'Waiting for your approval'), a.map((x) => apprCard(x, () => { loadAppr(); loadJobs(); })))] : [])); };
  const loadTasks = async () => { const ts = await api('GET', '/api/tasks'); tasksBox.replaceChildren(h('h3', null, 'Recent agent tasks'), ts.length ? h('div', { class: 'list' }, ts.slice(0, 30).map((t) => h('div', null, h('div', { class: 'grow' }, statusBadge(t.status), ' ', t.input.slice(0, 120), h('div', { class: 'small muted' }, t.agentId + ' · ' + ago(t.createdAt) + (t.metrics && t.metrics.firstDeltaMs != null ? ` · first word ${t.metrics.firstDeltaMs} ms` : '')), t.result ? h('details', null, h('summary', null, 'Result'), h('pre', null, t.result)) : null, t.steps.length ? h('details', null, h('summary', null, t.steps.length + ' steps'), h('pre', null, t.steps.map((s) => s.type + ' ' + s.name + ' ' + s.detail).join('\n'))) : null), ['running', 'waiting_approval'].includes(t.status) ? h('button', { class: 'btn sm bad', onclick: act(async () => { await api('POST', '/api/tasks/' + t.id + '/cancel'); setTimeout(loadTasks, 300); }) }, 'Cancel') : null))) : h('p', { class: 'muted' }, 'No tasks yet.')); };
  page(c, h('div', { class: 'card' }, h('h3', null, 'Autonomous job'), h('p', { class: 'small muted' }, 'XOFT plans the steps, assigns agents, runs them in order, verifies each result and retries transient failures. Risky steps pause for your approval.'), goal, h('div', { class: 'row rowgap' }, h('button', { class: 'btn pri', onclick: act(async () => { await api('POST', '/api/jobs', { goal: goal.value }); goal.value = ''; loadJobs(); }) }, 'Plan & run'))), apprBox, jobsBox, tasksBox);
  await Promise.all([loadJobs(), loadAppr(), loadTasks()]);
  clearInterval(S.tick); S.tick = setInterval(() => { if (S.page !== 'tasks') return clearInterval(S.tick); loadJobs().catch(() => {}); loadAppr().catch(() => {}); }, 3000);
};

PAGES.browser = async (c) => {
  const info = await api('GET', '/api/browser/info'), real = String(info.engine).startsWith('playwright');
  const url = h('input', { type: 'url', placeholder: 'https://example.com', 'aria-label': 'URL' }), out = h('pre', null, 'Open a page to begin.'), img = h('div'), link = h('input', { type: 'number', min: '1', placeholder: 'Link #', 'aria-label': 'Link number' }), btn = h('input', { type: 'number', min: '1', placeholder: 'Button #', 'aria-label': 'Button number' }), sel = h('input', { placeholder: 'CSS selector, e.g. h1 or form input[name=q]', 'aria-label': 'Selector' }), val = h('input', { placeholder: 'Value to type', 'aria-label': 'Value' }), form = h('input', { type: 'number', min: '1', placeholder: 'Form #', 'aria-label': 'Form number' });
  const run = (name, args, ok) => act(async () => { const r = await confirmFull(name, args()); if (r === null) return; out.textContent = r.result; img.replaceChildren(...(r.image ? [shot(r.image)] : [])); }, ok);
  page(c, h('div', { class: 'card' }, h('h3', null, real ? 'Browser (real Chrome/Edge: JavaScript runs)' : 'Browser (text mode)'), h('p', { class: 'small muted' }, real ? 'Clicks that look like they buy, delete, sign in, post or send ask you first; pages cannot POST otherwise. Private/local addresses are blocked.' : `Text mode: no JavaScript, scrolling, uploads or screenshots. ${info.reason || ''} Install Chrome or Edge to enable the real browser.`),
    h('div', { class: 'row' }, h('div', { class: 'grow' }, url), h('button', { class: 'btn pri', onclick: run('browser.open', () => ({ url: url.value })) }, 'Open'), h('button', { class: 'btn', onclick: run('browser.tabs', () => ({})) }, 'Tabs'), h('button', { class: 'btn', onclick: run('browser.close', () => ({})) }, 'Close tab')),
    h('div', { class: 'row rowgap' }, link, h('button', { class: 'btn', onclick: run('browser.click', () => ({ link: link.value })) }, 'Follow link'), real ? btn : null, real ? h('button', { class: 'btn', onclick: run('browser.click', () => ({ button: btn.value })) }, 'Click button') : null, form, h('button', { class: 'btn', onclick: run('browser.submit', () => ({ form: form.value })) }, 'Submit form')),
    h('div', { class: 'row rowgap' }, h('div', { class: 'grow' }, sel), h('button', { class: 'btn', onclick: run('browser.inspect', () => ({ selector: sel.value || undefined })) }, 'Inspect'), h('button', { class: 'btn', onclick: run('browser.extract', () => ({ selector: sel.value })) }, 'Extract text'), h('button', { class: 'btn', onclick: run('browser.read', () => ({ page: 1 })) }, 'Read')),
    h('div', { class: 'row rowgap' }, h('div', { class: 'grow' }, val), h('button', { class: 'btn', onclick: run('browser.type', () => ({ selector: sel.value, value: val.value }), 'Field set') }, 'Type into selector'), h('button', { class: 'btn', onclick: run('browser.click', () => ({ selector: sel.value })) }, 'Click selector')),
    real ? h('div', { class: 'row rowgap' }, ['up', 'down', 'top', 'bottom'].map((d) => h('button', { class: 'btn', onclick: run('browser.scroll', () => ({ direction: d })) }, 'Scroll ' + d)), h('button', { class: 'btn pri', onclick: run('browser.screenshot', () => ({})) }, 'Screenshot')) : null), h('div', { class: 'card' }, out, img));
};

PAGES.computer = async (c) => {
  const st = await api('GET', '/api/computer/status'), apps = JSON.parse(JSON.stringify(S.ui.computer.apps)), name = h('input', { placeholder: 'Name, e.g. Notepad' }), cmd = h('input', { placeholder: 'Program path, e.g. C:\\Windows\\System32\\notepad.exe' }), args = h('input', { placeholder: 'Arguments (optional, space separated)' }), dir = h('input', { value: '.', 'aria-label': 'Folder' }), out = h('pre', null, '—'), img = h('div'), box = h('div', { class: 'list' });
  const X = h('input', { type: 'number', placeholder: 'x', 'aria-label': 'x' }), Y = h('input', { type: 'number', placeholder: 'y', 'aria-label': 'y' }), act2 = h('select', { 'aria-label': 'Mouse action' }, ['click', 'double', 'right', 'move', 'scroll_up', 'scroll_down'].map((a) => h('option', { value: a }, a))), txt = h('input', { placeholder: 'Text to type', 'aria-label': 'Text to type' }), key = h('input', { placeholder: 'Key, e.g. enter or ctrl+s', 'aria-label': 'Key' });
  const go = (name2, a, ok) => act(async () => { const r = await confirmFull(name2, a()); if (r === null) return; out.textContent = r.result; img.replaceChildren(...(r.image ? [shot(r.image)] : [])); }, ok);
  const save = act(async () => { await saveUi({ computer: { apps } }); draw(); }, 'Saved');
  const draw = () => box.replaceChildren(...(apps.length ? apps.map((a, i) => h('div', null, h('span', { class: 'grow' }, h('strong', null, a.name), h('span', { class: 'muted small' }, ' ' + a.command + ' ' + a.args.join(' '))), h('button', { class: 'btn sm', onclick: act(async () => { const r = await confirmTool('apps.launch', { name: a.name }); if (r !== null) toast(r); }) }, 'Launch'), h('button', { class: 'btn sm bad', onclick: () => { apps.splice(i, 1); save(); } }, 'Remove'))) : [h('p', { class: 'muted' }, 'No applications allow-listed.')]));
  draw(); const on = h('input', { type: 'checkbox', checked: st.enabled, 'aria-label': 'Enable desktop control' }); on.style.width = 'auto';
  page(c, h('div', { class: 'card' }, h('h3', null, 'Desktop control (mouse, keyboard, screen)'), h('p', { class: 'small muted' }, st.available ? `Backend: ${st.backend}. Off by default. Every action asks first, or runs under a time-boxed grant you give ("Approve & allow 5 min"). Unattended runs (voice, schedules) can never use it. The Stop button cancels everything and revokes grants.` : `Not available on this machine: ${st.reason}`),
    h('div', { class: 'row' }, h('label', { class: 'row' }, on, 'Enable desktop control'), h('button', { class: 'btn pri', onclick: act(async () => { await saveUi({ computer: { control: { enabled: on.checked } } }); route(); }, 'Saved') }, 'Save'), h('button', { class: 'btn bad', onclick: act(async () => { const r = await api('POST', '/api/computer/stop'); toast(`Stopped. ${r.cancelledTasks} task(s) cancelled, grants revoked.`); route(); }) }, 'Stop everything')), st.grant ? h('p', { class: 'small' }, `Grant active until ${new Date(st.grant.until).toLocaleTimeString()} (${st.grant.actions} action(s) used).`) : null,
    st.available ? [h('div', { class: 'row rowgap' }, h('button', { class: 'btn pri', onclick: go('computer.screenshot', () => ({})) }, 'Screenshot'), h('button', { class: 'btn', onclick: go('computer.windows', () => ({})) }, 'List windows')), h('div', { class: 'row rowgap' }, act2, X, Y, h('button', { class: 'btn', onclick: go('computer.mouse', () => ({ action: act2.value, x: X.value, y: Y.value })) }, 'Do it')), h('div', { class: 'row rowgap' }, h('div', { class: 'grow' }, txt), h('button', { class: 'btn', onclick: go('computer.type', () => ({ text: txt.value })) }, 'Type'), h('div', { class: 'grow' }, key), h('button', { class: 'btn', onclick: go('computer.key', () => ({ combo: key.value })) }, 'Press'))] : null, img),
    h('div', { class: 'card' }, h('h3', null, 'Application allow-list'), h('p', { class: 'small muted' }, 'XOFT can launch only the programs listed here, only after you approve, and without a shell.'), box, h('div', { class: 'two rowgap' }, name, cmd), h('div', { class: 'rowgap' }, args), h('div', { class: 'rowgap' }, h('button', { class: 'btn pri', onclick: () => { if (name.value && cmd.value) { apps.push({ name: name.value, command: cmd.value, args: args.value.split(/\s+/).filter(Boolean) }); name.value = cmd.value = args.value = ''; save(); } } }, 'Add application'))),
    h('div', { class: 'card' }, h('h3', null, 'Organise files by type'), h('p', { class: 'small muted' }, 'Sorts files in a workspace folder into sub-folders by extension. You see the exact moves first; nothing is overwritten.'), h('div', { class: 'row' }, h('div', { class: 'grow' }, dir), h('button', { class: 'btn pri', onclick: act(async () => { const r = await confirmTool('files.organize', { path: dir.value }); if (r !== null) out.textContent = r; }) }, 'Preview & organise')), out));
};

PAGES.coding = async (c) => {
  const proj = h('input', { value: '.', 'aria-label': 'Project folder' }), tree = h('pre', null, '—'), path = h('input', { placeholder: 'file path, e.g. project/app.js', 'aria-label': 'File path' }), ed = h('textarea', { class: 'code', 'aria-label': 'Editor', placeholder: 'File content' }), out = h('pre', null, '—'), msg = h('input', { placeholder: 'Commit message' }), runner = h('select', { 'aria-label': 'Test runner' }, ['node-test', 'npm-test', 'pytest'].map((x) => h('option', { value: x }, x))), chg = h('div', { class: 'list' }), ask = h('input', { placeholder: 'Ask XOFT to code, e.g. "write file app/index.js: console.log(1) then run tests in app"' });
  const loadChanges = async () => { const l = await api('GET', '/api/changes'); chg.replaceChildren(...(l.length ? l.slice(0, 15).map((x) => h('div', null, h('span', { class: 'grow small' }, x.path, h('span', { class: 'muted' }, ' · ' + ago(x.at) + (x.rolledBack ? ' · rolled back' : ''))), x.rolledBack ? null : h('button', { class: 'btn sm', onclick: act(async () => { if (confirm('Roll back ' + x.path + '?\n\n' + x.diff)) { await tool('code.rollback', { changeId: x.id }); loadChanges(); } }) }, 'Roll back'))) : [h('p', { class: 'muted' }, 'No changes yet.')])); };
  const g = (op, needs) => act(async () => { const a = { path: proj.value, message: msg.value }; const r = needs ? await confirmTool('git.' + op, a) : (await tool('git.' + op, a)).result; if (r !== null) out.textContent = r; });
  await loadChanges();
  page(c, h('div', { class: 'card' }, h('h3', null, 'Project'), h('div', { class: 'row' }, h('div', { class: 'grow' }, proj), h('button', { class: 'btn', onclick: act(async () => { tree.textContent = (await tool('code.tree', { path: proj.value })).result; }) }, 'Show tree'), h('button', { class: 'btn', onclick: act(async () => { const r = await confirmTool('code.test', { path: proj.value, runner: runner.value }); if (r !== null) out.textContent = r; }) }, 'Run tests'), runner), tree),
    h('div', { class: 'two' }, h('div', { class: 'card' }, h('h3', null, 'Edit a file (auto-backup)'), path, h('div', { class: 'rowgap' }, ed), h('div', { class: 'row rowgap' }, h('button', { class: 'btn', onclick: act(async () => { const r = await api('GET', '/api/files/read?path=' + encodeURIComponent(path.value)); ed.value = r.content; }) }, 'Load'), h('button', { class: 'btn', onclick: act(async () => { out.textContent = (await tool('code.write', { path: path.value, content: ed.value }, true)).preview; }) }, 'Preview diff'), h('button', { class: 'btn pri', onclick: act(async () => { out.textContent = (await tool('code.write', { path: path.value, content: ed.value })).result; loadChanges(); }, 'Saved with backup') }, 'Save'))),
      h('div', { class: 'card' }, h('h3', null, 'Git'), h('div', { class: 'row' }, h('button', { class: 'btn', onclick: g('status') }, 'Status'), h('button', { class: 'btn', onclick: g('diff') }, 'Diff'), h('button', { class: 'btn', onclick: g('log') }, 'Log'), h('button', { class: 'btn', onclick: g('init', true) }, 'Init')), h('div', { class: 'row rowgap' }, h('div', { class: 'grow' }, msg), h('button', { class: 'btn pri', onclick: g('commit', true) }, 'Commit all')), h('h3', { class: 'rowgap' }, 'Changes'), chg)),
    h('div', { class: 'card' }, h('h3', null, 'Output'), out), h('div', { class: 'card' }, h('h3', null, 'Ask the coding agent'), h('p', { class: 'small muted' }, 'Runs as an approved job: every write shows a diff, tests and git need your approval.'), h('div', { class: 'row' }, h('div', { class: 'grow' }, ask), h('button', { class: 'btn pri', onclick: act(async () => { await api('POST', '/api/jobs', { goal: ask.value }); location.hash = '#/tasks'; }) }, 'Run'))));
};

const _coding = PAGES.coding;
PAGES.coding = async (c) => { await _coding(c); const k = await api('GET', '/api/capabilities'); c.prepend(h('div', { class: 'card' }, h('strong', null, 'Code execution sandbox: '), h('span', { class: k.sandboxMode === 'none' ? 'err' : '' }, k.sandbox), k.sandboxMode === 'none' ? h('p', { class: 'small muted' }, 'Tests run with your own permissions. Install Docker (or bubblewrap on Linux) for network-free, project-only isolation, or set XOFT_REQUIRE_SANDBOX=true to refuse unsandboxed runs.') : null)); };
const _knowledge = PAGES.knowledge;
PAGES.knowledge = async (c) => {
  await _knowledge(c); const topic = h('input', { placeholder: 'Topic, e.g. battery recycling', 'aria-label': 'Research topic' });
  c.prepend(h('div', { class: 'card' }, h('h3', null, 'Research a topic'), h('p', { class: 'small muted' }, 'Gathers Wikipedia, arXiv, Hacker News and your configured web search, then saves a cited Markdown report to reports/ (the save asks for approval).'), h('div', { class: 'row' }, h('div', { class: 'grow' }, topic), h('button', { class: 'btn pri', onclick: act(async () => { await api('POST', '/api/jobs', { goal: `research ${topic.value} and write a report` }); location.hash = '#/tasks'; }) }, 'Research & report'))));
};

const _integrations = PAGES.integrations;
PAGES.integrations = async (c) => {
  await _integrations(c); const d = await api('GET', '/api/integrations'), n = S.ui.notify;
  const type = h('select', { 'aria-label': 'Service type' }, d.catalog.map((x) => h('option', { value: x.id }, x.label + (x.implemented ? '' : ' (not available)')))), fields = h('div');
  const cur = () => d.catalog.find((x) => x.id === type.value), inputs = {};
  const drawF = () => { fields.replaceChildren(...cur().fields.map((f) => { const i = f.options ? h('select', { 'aria-label': f.label }, h('option', { value: '' }, '(default)'), f.options.map((o) => h('option', { value: o }, o))) : h('input', { type: f.secret ? 'password' : 'text', autocomplete: 'off', placeholder: f.label }); inputs[f.k] = i; return field(f.label, i); }), cur().implemented ? h('p', { class: 'small muted' }, cur().paid ? 'Cost: ' + cur().paid : 'Free to use.') : h('p', { class: 'small err' }, cur().note)); };
  type.onchange = drawF; drawF();
  const sel = h('select', { 'aria-label': 'Notify through' }, h('option', { value: '' }, 'Off'), d.items.filter((i) => ['notify', 'messaging'].includes(i.kind)).map((i) => h('option', { value: i.id, selected: i.id === n.integrationId }, i.name))), a = h('input', { type: 'checkbox', checked: n.onJobDone }), b = h('input', { type: 'checkbox', checked: n.onApproval }); a.style.width = b.style.width = 'auto';
  c.append(h('div', { class: 'card' }, h('h3', null, 'Services (search, notifications, messaging, calendar)'), h('p', { class: 'small muted' }, 'Credentials are encrypted on the server and never shown again. Agents can use these services but sending a message always needs your approval.'),
    d.items.length ? h('div', { class: 'list' }, d.items.map((i) => h('div', null, h('span', { class: 'grow' }, h('strong', null, i.name), ' ', h('span', { class: 'badge' }, i.kind), i.enabled ? null : h('span', { class: 'badge' }, 'disabled')), h('button', { class: 'btn sm', onclick: act(async () => { const r = await api('POST', `/api/integrations/${i.id}/test`); toast(r.ok ? 'Works' : 'Failed: ' + r.error, !r.ok); }) }, 'Test'), h('button', { class: 'btn sm', onclick: act(async () => { await api('PUT', '/api/integrations/' + i.id, { enabled: !i.enabled }); route(); }) }, i.enabled ? 'Disable' : 'Enable'), h('button', { class: 'btn sm bad', onclick: act(async () => { if (confirm('Remove ' + i.name + '?')) { await api('DELETE', '/api/integrations/' + i.id); route(); } }) }, 'Remove')))) : h('p', { class: 'muted' }, 'None configured.'),
    h('h3', { class: 'rowgap' }, 'Add a service'), field('Type', type), fields, h('div', { class: 'rowgap' }, h('button', { class: 'btn pri', onclick: act(async () => { if (!cur().implemented) throw new Error(cur().note); await api('POST', '/api/integrations', { type: type.value, config: Object.fromEntries(Object.entries(inputs).map(([k, i]) => [k, i.value])) }); route(); }, 'Service added') }, 'Add'))),
    h('div', { class: 'card' }, h('h3', null, 'Notifications'), field('Send notifications through', sel), h('label', { class: 'row' }, a, 'When an autonomous job finishes'), h('label', { class: 'row' }, b, 'When something needs my approval'), h('div', { class: 'rowgap' }, h('button', { class: 'btn pri', onclick: act(() => saveUi({ notify: { integrationId: sel.value, onJobDone: a.checked, onApproval: b.checked } }), 'Saved') }, 'Save'))));
};

const _voice = PAGES.voice;
PAGES.voice = async (c) => {
  await _voice(c); const v = S.ui.voice, k = await api('GET', '/api/capabilities');
  const wake = h('input', { type: 'checkbox', checked: v.wake, 'aria-label': 'Require wake word' }), al = h('input', { value: (v.wakeAliases || []).join(', '), placeholder: 'e.g. soft, zoft', 'aria-label': 'Wake word aliases' }), fu = h('input', { type: 'number', min: '0', max: '120', value: v.followUpSeconds, 'aria-label': 'Follow-up seconds' }); wake.style.width = 'auto';
  const ws = (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws/voice';
  c.append(h('div', { class: 'card' }, h('h3', null, 'Wake word & conversation mode'), h('p', { class: 'small muted' }, 'With a wake word required, utterances without it are ignored. After a reply, follow-ups within the window need no wake word. Speech engines may mis-hear short wake words: add aliases.'), h('label', { class: 'row' }, wake, 'Require the wake word'), field('Aliases (comma separated, max 5)', al), field('Follow-up window (seconds)', fu), h('div', { class: 'rowgap' }, h('button', { class: 'btn pri', onclick: act(() => saveUi({ voice: { wake: wake.checked, wakeAliases: al.value.split(',').map((x) => x.trim()).filter(Boolean).slice(0, 5), followUpSeconds: +fu.value } }), 'Saved') }, 'Save'))),
    h('div', { class: 'card' }, h('h3', null, 'Connect the Android app'), h('p', { class: 'small' }, 'WebSocket: ', h('code', null, ws), ' with header ', h('code', null, 'Authorization: Bearer <device token>'), '.'), h('p', { class: 'small muted' }, 'Send {"type":"start","sampleRate":16000,"wake":true}, then PCM16 mono frames (or {"type":"text","text":"…"} from on-device recognition). Events: ready, vad, transcript, wake, thinking, reply, speaking, audio_start/audio_end (+ binary audio), interrupt, cancelled, done, error. Speaking over a reply interrupts it. Send {"type":"cancel"} to stop.'), h('p', { class: 'small' }, `Speech-to-text service: ${k.stt ? 'configured' : 'not configured'} · Text-to-speech service: ${k.tts ? 'configured' : 'not configured (the app can speak replies with Android TextToSpeech)'}. Add them under Integrations.`)));
};

PAGES.security = async (c) => {
  const [ap, ss, au, tl, ag, cp] = await Promise.all([api('GET', '/api/approvals'), api('GET', '/api/auth/sessions'), api('GET', '/api/audit'), api('GET', '/api/tools'), api('GET', '/api/agents'), api('GET', '/api/capabilities')]);
  const by = { safe: [], external: [], write: [], exec: [], send: [], destructive: [] }; tl.forEach((t) => (by[t.risk] ||= []).push(t.name));
  const rows = [['safe', 'Runs freely'], ['external', 'Network reads — ask first only if you enable "confirm web fetches"'], ['write', 'Changes files — asks first (configurable)'], ['exec', 'Runs programs/tests/git/apps — always asks'], ['send', 'Sends messages, uploads or emails — always asks'], ['desktop', 'Mouse, keyboard, screen — off by default; asks (or time-boxed grant)'], ['destructive', 'Deletes — always asks']];
  page(c, ap.length ? h('div', { class: 'card' }, h('h3', null, 'Waiting for your approval'), ap.map((x) => apprCard(x, route))) : h('div', { class: 'card' }, h('h3', null, 'Approvals'), h('p', { class: 'muted' }, 'Nothing is waiting.')),
    h('div', { class: 'card' }, h('h3', null, 'Permission model'), h('div', { class: 'list' }, rows.map(([k, d]) => h('div', null, h('span', { class: 'badge' }, k), h('div', { class: 'grow small' }, d, h('div', { class: 'muted' }, (by[k] || []).join(', ') || '—'))))), h('p', { class: 'small muted' }, 'Agents can only call tools on their own list; voice and scheduled runs deny everything that needs approval. Change policies in Settings → Automation.')),
    h('div', { class: 'card' }, h('h3', null, 'Agent tool access'), h('div', { class: 'list' }, ag.map((a) => h('div', null, h('span', { class: 'grow small' }, h('strong', null, a.name), h('div', { class: 'muted' }, a.tools.join(', ') || 'no tools')), statusBadge(a.enabled ? 'implemented' : 'unavailable'))))),
    h('div', { class: 'card' }, h('h3', null, 'Sessions'), h('div', { class: 'list' }, ss.map((s) => h('div', null, h('span', { class: 'grow small' }, (s.ua || 'Unknown device') + ' · ' + s.ip + ' · ' + ago(s.lastSeen) + (s.current ? ' (this device)' : '')), s.current ? null : h('button', { class: 'btn sm bad', onclick: act(async () => { await api('DELETE', '/api/auth/sessions/' + s.id); route(); }) }, 'Revoke'))))),
    h('div', { class: 'card' }, h('h3', null, 'Platform capabilities'), h('div', { class: 'list' }, [['Code sandbox', cp.sandbox], ['Browser engine', cp.browser.engine + (cp.browser.reason ? ' — ' + cp.browser.reason : '')], ['Desktop control', cp.desktop.available ? cp.desktop.backend : 'unavailable — ' + cp.desktop.reason], ['Speech-to-text', cp.stt ? 'configured' : 'not configured'], ['Text-to-speech', cp.tts ? 'configured' : 'not configured']].map(([k, v]) => h('div', null, h('span', { class: 'badge' }, k), h('span', { class: 'grow small' }, v))))),
    h('div', { class: 'card' }, h('h3', null, 'Recent audit log'), h('div', { class: 'list' }, au.slice(0, 15).map((x) => h('div', null, h('span', { class: 'badge' }, x.action), h('span', { class: 'grow small' }, JSON.stringify(x.detail).slice(0, 120)), h('span', { class: 'muted small' }, ago(x.ts))))), h('a', { href: '#/activity' }, 'Full history')));
};

boot().catch((e) => { $root.textContent = 'Could not start XOFT: ' + e.message; });
})();
