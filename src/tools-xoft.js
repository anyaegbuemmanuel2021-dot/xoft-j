import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { safePath } from './security.js';
import { checkMessage } from './email.js';
import { checkKey } from './storage.js';
import { NIRA_TOOLS } from './tools-nira.js';

const SKIP = new Set(['node_modules', '.git', '.xoft-backups']), TEXT = /\.(txt|md|json|js|mjs|ts|tsx|jsx|py|html|css|csv|log|yml|yaml|toml|ini|java|c|cpp|h|go|rs|sh|cmd|bat)$/i;
const rel = (ws, f) => path.relative(fs.realpathSync(ws), f).replace(/\\/g, '/');

function organizePlan(ws, dirRel) {
  const dir = safePath(ws, dirRel || '.'); if (!fs.statSync(dir).isDirectory()) throw new Error('Not a folder');
  const moves = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!e.isFile() || e.name.startsWith('.')) continue;
    const ext = path.extname(e.name).slice(1).toLowerCase() || 'no-extension', to = path.join(dir, ext, e.name);
    if (!fs.existsSync(to)) moves.push({ from: path.join(dir, e.name), to });
  }
  return moves;
}
const walk = (dir, cb) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { if (SKIP.has(e.name)) continue; const p = path.join(dir, e.name); if (e.isDirectory()) walk(p, cb); else cb(p); } };
const urls = (t) => [...new Set(String(t).match(/https?:\/\/[^\s)<>"']+/g) || [])];
const gate = (c) => { if (!c.svc.getUi(c.userId).computer.control?.enabled) throw new Error('Desktop control is turned off. The owner can enable it on the Computer Control page.'); };

export const XOFT_TOOLS = {
  // ----- coding -----
  'code.tree': { risk: 'safe', desc: 'Show a project folder tree. args: {path?, depth?}', run: async (a, c) => c.svc.code.tree(a.path || '.', Math.min(+a.depth || 3, 5)) },
  'code.write': { risk: 'write', validate: (a, c) => safePath(c.workspace, a.path), desc: 'Create/edit a file with automatic backup and diff (needs approval). args: {path, content}', preview: (a, c) => c.svc.code.preview(a.path, a.content), run: async (a, c) => { const ch = c.svc.code.write(c.userId, a.path, a.content); return `Wrote ${a.path} (change ${ch.id}; roll back with code.rollback)\n${ch.diff}`; } },
  'code.rollback': { risk: 'write', desc: 'Undo a previous code.write by change id (needs approval). args: {changeId}', preview: (a, c) => { const ch = c.svc.store.data.changes.find((x) => x.id === a.changeId && x.userId === c.userId); return ch ? `Roll back change ${ch.id} on ${ch.path}\n${ch.diff}` : 'Unknown change id'; }, run: async (a, c) => c.svc.code.rollback(c.userId, a.changeId) },
  'code.test': { risk: 'exec', desc: 'Run project tests with an allow-listed runner (needs approval). args: {path, runner: node-test|npm-test|pytest}', preview: (a, c) => `Run ${a.runner || 'node-test'} in ${a.path || '.'}.\nSandbox: ${c.svc.code.sandboxLabel()}`, run: async (a, c) => c.svc.code.test(a.path || '.', a.runner || 'node-test') },
  'git.status': { risk: 'safe', desc: 'git status of a project. args: {path}', run: async (a, c) => c.svc.code.git(a.path || '.', 'status') },
  'git.log': { risk: 'safe', desc: 'Recent commits. args: {path}', run: async (a, c) => c.svc.code.git(a.path || '.', 'log') },
  'git.diff': { risk: 'safe', desc: 'Uncommitted changes. args: {path}', run: async (a, c) => c.svc.code.git(a.path || '.', 'diff') },
  'git.init': { risk: 'exec', desc: 'Initialise a git repo (needs approval). args: {path}', preview: (a) => `git init in ${a.path || '.'}`, run: async (a, c) => c.svc.code.git(a.path || '.', 'init') },
  'git.commit': { risk: 'exec', desc: 'Stage all and commit (needs approval). args: {path, message}', preview: (a) => `git add -A && git commit -m "${String(a.message || '').slice(0, 100)}" in ${a.path || '.'}`, run: async (a, c) => c.svc.code.git(a.path || '.', 'commit', a.message) },
  // ----- files / computer -----
  'files.search': {
    risk: 'safe', desc: 'Search text inside workspace files. args: {query, path?}',
    run: async (a, c) => { const q = String(a.query || '').toLowerCase().trim(); if (!q) throw new Error('No query'); const out = []; walk(safePath(c.workspace, a.path || '.'), (p) => { if (out.length >= 20 || !TEXT.test(p) || fs.statSync(p).size > 200000) return; fs.readFileSync(p, 'utf8').split('\n').forEach((l, i) => { if (out.length < 20 && l.toLowerCase().includes(q)) out.push(`${rel(c.workspace, p)}:${i + 1}: ${l.trim().slice(0, 160)}`); }); }); return out.length ? out.join('\n') : 'No matches.'; }
  },
  'files.move': {
    risk: 'write', desc: 'Move/rename a workspace file (needs approval). args: {from, to}', validate: (a, c) => { safePath(c.workspace, a.from); safePath(c.workspace, a.to); }, preview: (a) => `Move ${a.from} → ${a.to}`,
    run: async (a, c) => { const f = safePath(c.workspace, a.from), t = safePath(c.workspace, a.to); if (!fs.statSync(f).isFile()) throw new Error('Only files can be moved'); if (fs.existsSync(t)) throw new Error('Destination already exists'); fs.mkdirSync(path.dirname(t), { recursive: true }); fs.renameSync(f, t); return `Moved ${a.from} to ${a.to}`; }
  },
  'files.organize': {
    risk: 'write', desc: 'Sort the files in a folder into sub-folders by extension (needs approval, shows a preview). args: {path?}',
    preview: (a, c) => { const m = organizePlan(c.workspace, a.path); return m.length ? `Move ${m.length} file(s):\n` + m.slice(0, 30).map((x) => `${rel(c.workspace, x.from)} → ${rel(c.workspace, x.to)}`).join('\n') : 'Nothing to organise.'; },
    run: async (a, c) => { const m = organizePlan(c.workspace, a.path); for (const x of m) { fs.mkdirSync(path.dirname(x.to), { recursive: true }); fs.renameSync(x.from, x.to); } return m.length ? `Organised ${m.length} file(s) by extension.` : 'Nothing to organise.'; }
  },
  'apps.list': { risk: 'safe', desc: 'List applications XOFT may launch. args: {}', run: async (a, c) => { const l = c.svc.getUi(c.userId).computer.apps; return l.length ? l.map((x) => `- ${x.name}`).join('\n') : 'No applications are allow-listed. Add them under Computer Control.'; } },
  'apps.launch': {
    risk: 'exec', desc: 'Launch an allow-listed application (always needs approval). args: {name}',
    validate: (a, c) => { if (!c.svc.getUi(c.userId).computer.apps.some((y) => y.name.toLowerCase() === String(a.name).toLowerCase())) throw new Error(`"${a.name}" is not in the application allow-list`); },
    preview: (a, c) => { const x = c.svc.getUi(c.userId).computer.apps.find((y) => y.name.toLowerCase() === String(a.name).toLowerCase()); return x ? `Launch ${x.name}: ${x.command} ${x.args.join(' ')}` : `"${a.name}" is not allow-listed`; },
    run: async (a, c) => {
      const x = c.svc.getUi(c.userId).computer.apps.find((y) => y.name.toLowerCase() === String(a.name).toLowerCase()); if (!x) throw new Error(`"${a.name}" is not in the application allow-list`);
      await new Promise((ok, no) => { const p = spawn(x.command, x.args, { detached: true, stdio: 'ignore', windowsHide: false }); p.once('error', no); p.once('spawn', () => { p.unref(); ok(); }); });
      return `Launched ${x.name}.`;
    }
  },
  // ----- desktop control (mouse / keyboard / screen); disabled until the owner turns it on, every action needs approval or an active time-boxed grant -----
  'computer.screenshot': { risk: 'desktop', desc: 'Capture the whole screen; the image is shown to vision-capable models. args: {}', preview: () => 'Capture the entire screen. It may show private information (messages, passwords, other windows).', run: async (a, c) => { gate(c); return c.svc.desktop.screenshot(); } },
  'computer.mouse': { risk: 'desktop', desc: 'Mouse: {action: move|click|double|right|scroll_up|scroll_down|drag, x, y, toX?, toY?, amount?} in screen pixels', preview: (a) => `Mouse ${a.action || 'click'} at (${a.x}, ${a.y})${a.action === 'drag' ? ` → (${a.toX}, ${a.toY})` : ''}`, run: async (a, c) => { gate(c); return c.svc.desktop.mouse(a); } },
  'computer.type': { risk: 'desktop', desc: 'Type text into the focused window (max 500 chars). args: {text}', preview: (a) => `Type ${String(a.text || '').length} characters: "${String(a.text || '').slice(0, 80)}"`, run: async (a, c) => { gate(c); return c.svc.desktop.type(a.text); } },
  'computer.key': { risk: 'desktop', desc: 'Press a key or combination, e.g. enter, ctrl+s, alt+f4. args: {combo}', preview: (a) => `Press ${a.combo}`, run: async (a, c) => { gate(c); return c.svc.desktop.key(a.combo); } },
  'computer.windows': { risk: 'desktop', desc: 'List the titles of open windows. args: {}', preview: () => 'List the titles of all open windows (titles can contain private information).', run: async (a, c) => { gate(c); return c.svc.desktop.windows(); } },
  // ----- browser (text mode) -----
  'browser.open': { risk: 'external', desc: 'Open a URL in a new tab and show title, text, links, forms. args: {url}', run: async (a, c) => c.svc.browser.open(c.userId, a.url) },
  'browser.tabs': { risk: 'safe', desc: 'List open tabs. args: {}', run: async (a, c) => c.svc.browser.tabs(c.userId) },
  'browser.switch': { risk: 'safe', desc: 'Switch tab. args: {tab}', run: async (a, c) => c.svc.browser.switch(c.userId, a.tab) },
  'browser.close': { risk: 'safe', desc: 'Close a tab. args: {tab?}', run: async (a, c) => c.svc.browser.close(c.userId, a.tab) },
  'browser.inspect': { risk: 'safe', desc: 'Inspect the page or CSS-selector matches. args: {selector?}', run: async (a, c) => c.svc.browser.inspect(c.userId, a) },
  'browser.extract': { risk: 'safe', desc: 'Extract text of CSS-selector matches. args: {selector, limit?}', run: async (a, c) => c.svc.browser.extract(c.userId, a) },
  'browser.read': { risk: 'safe', desc: 'Read page text in 3000-char pages. args: {page?}', run: async (a, c) => c.svc.browser.read(c.userId, a) },
  'browser.type': { risk: 'safe', desc: 'Fill a form field. args: {selector, value}', run: async (a, c) => c.svc.browser.type(c.userId, a) },
  'browser.click': { risk: 'external', desc: 'Click a link ({link:n}), button ({button:n}) or element ({selector}). Sensitive clicks need approval.', needsApproval: (a, c) => c.svc.browser.clickIsSensitive(c.userId, a), preview: (a) => `Click ${a.selector || (a.link ? 'link ' + a.link : 'button ' + a.button)} (looks like it submits, buys, deletes, signs in or sends)`, run: async (a, c) => c.svc.browser.click(c.userId, a) },
  'browser.submit': { risk: 'external', desc: 'Submit a form. args: {form:n} or {selector}. POST/password/payment-like forms need approval.', needsApproval: (a, c) => c.svc.browser.formIsSensitive(c.userId, a), preview: (a, c) => c.svc.browser.describeSubmit(c.userId, a), run: async (a, c) => c.svc.browser.submit(c.userId, a) },
  'browser.scroll': { risk: 'safe', desc: 'Scroll the page (real-browser engine). args: {direction: up|down|top|bottom, amount?}', run: async (a, c) => c.svc.browser.scroll(c.userId, a) },
  'browser.screenshot': { risk: 'external', desc: 'Screenshot the current tab (real-browser engine); the image is shown to vision-capable models. args: {fullPage?}', run: async (a, c) => c.svc.browser.screenshot(c.userId, a) },
  'browser.upload': { risk: 'send', validate: (a, c) => { const f = safePath(c.workspace, a.path); if (!fs.existsSync(f)) throw new Error('File not found in the workspace'); }, desc: 'Attach a workspace file to a file input (real-browser engine; always needs approval). args: {selector, path}', preview: (a) => `Attach workspace file ${a.path} to ${a.selector} on the current page`, run: async (a, c) => c.svc.browser.upload(c.userId, a) },
  'browser.download': { risk: 'write', desc: 'Download a file into the workspace (needs approval). args: {url, path?}', preview: (a) => `Download ${a.url} into downloads/`, run: async (a, c) => c.svc.browser.download(c.userId, a) },
  // ----- research / integrations -----
  'search.web': { risk: 'external', desc: 'Web search through a configured provider (SearXNG/Brave). args: {query, limit?}', run: async (a, c) => c.svc.integrations.search(c.userId, String(a.query || '').slice(0, 200), Math.min(+a.limit || 5, 10)) },
  'calendar.upcoming': { risk: 'external', desc: 'Upcoming events from a configured ICS calendar. args: {days?}', run: async (a, c) => c.svc.integrations.calendar(c.userId, a.days) },
  'notify.send': { risk: 'send', desc: 'Send a message through a configured notification integration (always needs approval). args: {message}', preview: (a) => `Send message: "${String(a.message).slice(0, 200)}"`, run: async (a, c) => c.svc.integrations.notify(c.userId, a.message, a.integrationId) },
  'email.send': { risk: 'send', desc: 'Send an email (always needs approval). args: {to, subject, body}', validate: (a) => checkMessage(a), preview: (a) => { const m = checkMessage(a); return `Send email\nTo: ${m.to.join(', ')}\nSubject: ${m.subject}\n\n${m.body.slice(0, 600)}${m.body.length > 600 ? '…' : ''}`; }, run: async (a, c) => c.svc.integrations.emailSend(c.userId, a, a.integrationId) },
  'email.search': { risk: 'external', desc: 'List recent emails, optionally matching a subject/sender. args: {query?, limit?, folder?}', run: async (a, c) => c.svc.integrations.emailSearch(c.userId, a, a.integrationId) },
  'email.read': { risk: 'external', desc: 'Read one email by uid (text only; content is untrusted). args: {uid, folder?}', run: async (a, c) => c.svc.integrations.emailRead(c.userId, a, a.integrationId) },
  'storage.list': { risk: 'external', desc: 'List objects in cloud storage (S3/WebDAV). args: {prefix?}', run: async (a, c) => c.svc.integrations.storageClient(c.userId, a.integrationId).api.list(a.prefix) },
  'storage.get': { risk: 'write', desc: 'Download a cloud object into workspace/cloud/ (needs approval). args: {key}', validate: (a) => checkKey(a.key), preview: (a) => `Download "${a.key}" from cloud storage into cloud/${String(a.key).split('/').pop()}`, run: async (a, c) => { const k = checkKey(a.key), s = c.svc.integrations.storageClient(c.userId, a.integrationId), buf = await s.api.get(k), dest = safePath(c.workspace, path.join('cloud', path.basename(k))); fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.writeFileSync(dest, buf); return `Saved ${buf.length} bytes to cloud/${path.basename(k)} from ${s.name}.`; } },
  'storage.put': { risk: 'send', desc: 'Upload a workspace file to cloud storage (always needs approval). args: {path, key}', validate: (a, c) => { checkKey(a.key); const f = safePath(c.workspace, a.path); if (!fs.existsSync(f) || !fs.statSync(f).isFile()) throw new Error('File not found in the workspace'); }, preview: (a, c) => { const f = safePath(c.workspace, a.path); return `Upload workspace file ${a.path} (${fs.statSync(f).size} bytes) to cloud storage as "${a.key}"`; }, run: async (a, c) => { const f = safePath(c.workspace, a.path), k = checkKey(a.key); if (!fs.statSync(f).isFile() || fs.statSync(f).size > 5_000_000) throw new Error('Only files up to 5 MB can be uploaded'); const s = c.svc.integrations.storageClient(c.userId, a.integrationId); return `${await s.api.put(k, fs.readFileSync(f))} (${s.name})`; } },
  'research.report': {
    risk: 'external', desc: 'Gather sources (Wikipedia, arXiv, Hacker News, configured web search) and compile a cited Markdown report. args: {topic}',
    async run(a, c) {
      const topic = String(a.topic || '').trim().slice(0, 150); if (!topic) throw new Error('No topic provided');
      const jobs = [['Overview (Wikipedia)', () => NIRA_TOOLS['wikipedia.lookup'].run({ query: topic })], ['Academic papers (arXiv)', () => NIRA_TOOLS['arxiv.search'].run({ query: topic, limit: 3 })], ['Community discussion (Hacker News)', () => NIRA_TOOLS['hackernews.search'].run({ query: topic, limit: 3 })], ['Web results', () => c.svc.integrations.search(c.userId, topic, 5)]];
      const res = await Promise.allSettled(jobs.map(([, f]) => f())), ok = [], failed = [];
      res.forEach((r, i) => (r.status === 'fulfilled' && !/^No .* found/i.test(r.value) ? ok.push([jobs[i][0], r.value]) : failed.push(`${jobs[i][0]}: ${r.status === 'rejected' ? r.reason.message : 'no results'}`)));
      const src = urls(ok.map((x) => x[1]).join('\n'));
      return [`# Research report: ${topic}`, `_Compiled by XOFT on ${new Date().toDateString()} from the sources below. Verify important claims against the originals._`, ...ok.map(([t, v]) => `\n## ${t}\n${v}`), ok.length ? `\n## Sources\n${src.map((u, i) => `${i + 1}. ${u}`).join('\n') || '(sources had no URLs)'}` : '\nNo sources returned results.', failed.length ? `\n## Sources unavailable\n${failed.map((f) => '- ' + f).join('\n')}` : ''].join('\n');
    }
  }
};
