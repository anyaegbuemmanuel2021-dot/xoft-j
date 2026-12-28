import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { safePath } from './security.js';
import { uid } from './store.js';

const probe = (cmd, args, ms = 4000) => new Promise((ok) => { let done = false; const fin = (v) => { if (!done) { done = true; ok(v); } }; try { const p = spawn(cmd, args, { stdio: 'ignore', windowsHide: true }); const t = setTimeout(() => { p.kill('SIGKILL'); fin(false); }, ms); p.on('error', () => fin(false)); p.on('close', (rc) => { clearTimeout(t); fin(rc === 0); }); } catch { fin(false); } });

// Build the argv that runs `cmd args` isolated: no network, only the project folder visible/writable.
export function sandboxCommand(mode, { cwd, cmd, args, image = 'node:22-alpine', execPath = process.execPath, platform = process.platform, uid = process.getuid?.() ?? 0, gid = process.getgid?.() ?? 0, memory = '512m' }) {
  if (mode === 'docker') {
    const user = platform !== 'win32' && uid !== 0 ? ['--user', `${uid}:${gid}`] : [];
    const inner = cmd === execPath ? 'node' : cmd;
    return { cmd: 'docker', args: ['run', '--rm', '--network', 'none', '--memory', memory, '--cpus', '1', '--pids-limit', '256', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--read-only', '--tmpfs', '/tmp:rw,size=64m', ...user, '-v', `${cwd}:/work:rw`, '-w', '/work', '-e', 'CI=1', '-e', 'HOME=/tmp', image, inner, ...args] };
  }
  if (mode === 'bwrap') {
    const a = ['--unshare-all', '--die-with-parent', '--new-session', '--ro-bind', '/usr', '/usr'];
    for (const d of ['/bin', '/sbin', '/lib', '/lib64']) { try { const st = fs.lstatSync(d); if (st.isSymbolicLink()) a.push('--symlink', fs.readlinkSync(d), d); else if (st.isDirectory()) a.push('--ro-bind', d, d); } catch { /* absent */ } }
    for (const f of ['/etc/ld.so.cache', '/etc/alternatives']) if (fs.existsSync(f)) a.push('--ro-bind', f, f);
    if (!execPath.startsWith('/usr/')) { const root = path.dirname(path.dirname(execPath)); a.push('--ro-bind', root, root); }
    a.push('--proc', '/proc', '--dev', '/dev', '--tmpfs', '/tmp', '--bind', cwd, cwd, '--chdir', cwd, '--clearenv', '--setenv', 'PATH', '/usr/local/bin:/usr/bin:/bin', '--setenv', 'HOME', '/tmp', '--setenv', 'CI', '1', cmd, ...args);
    return { cmd: 'bwrap', args: a };
  }
  return { cmd, args };
}

const BACKUPS = '.xoft-backups', MAX_OUT = 20_000, SKIP = new Set(['node_modules', '.git', BACKUPS, '__pycache__']);
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const cleanEnv = () => Object.fromEntries(['PATH', 'Path', 'SystemRoot', 'HOME', 'USERPROFILE', 'TEMP', 'TMP', 'APPDATA'].filter((k) => process.env[k]).map((k) => [k, process.env[k]]));

export function diff(before, after) {
  if (before === after) return '(no changes)';
  const a = before.split('\n'), b = after.split('\n'); let s = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let ea = a.length, eb = b.length; while (ea > s && eb > s && a[ea - 1] === b[eb - 1]) { ea--; eb--; }
  const ctx = 2, from = Math.max(0, s - ctx);
  const out = [`@@ line ${from + 1} @@`, ...a.slice(from, s).map((l) => '  ' + l), ...a.slice(s, ea).slice(0, 60).map((l) => '- ' + l), ...b.slice(s, eb).slice(0, 60).map((l) => '+ ' + l), ...a.slice(ea, ea + ctx).map((l) => '  ' + l)];
  if (ea - s > 60 || eb - s > 60) out.push('… (diff truncated)');
  return out.join('\n');
}

export class Code {
  constructor({ store, workspace, env = process.env }) { Object.assign(this, { store, ws: workspace, env }); this.sandboxMode = null; this.sandboxReady = null; }
  initSandbox() {
    this.sandboxReady ||= (async () => {
      const want = String(this.env.XOFT_SANDBOX || 'auto').toLowerCase(); let m = 'none';
      if (want === 'docker' || want === 'auto') if (await probe('docker', ['info', '--format', '{{.ServerVersion}}'])) m = 'docker';
      if (m === 'none' && (want === 'bwrap' || want === 'auto') && process.platform === 'linux' && await probe('bwrap', ['--unshare-all', '--ro-bind', '/usr', '/usr', '--symlink', 'usr/bin', '/bin', '--symlink', 'usr/lib', '/lib', '--symlink', 'usr/lib64', '/lib64', 'true'])) m = 'bwrap';
      this.sandboxMode = m; return m;
    })();
    return this.sandboxReady;
  }
  sandboxLabel() { return { docker: 'Docker container (no network, 512 MB, project folder only)', bwrap: 'bubblewrap (no network, project folder only)', none: 'NONE - runs with your user permissions', null: 'detecting…' }[this.sandboxMode]; }
  tree(rel = '.', depth = 3) {
    const root = safePath(this.ws, rel), lines = []; let n = 0;
    const walk = (dir, d, pre) => { for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((x, y) => x.name.localeCompare(y.name))) {
      if (SKIP.has(e.name) || n++ > 400) continue; lines.push(`${pre}${e.name}${e.isDirectory() ? '/' : ''}`); if (e.isDirectory() && d < depth) walk(path.join(dir, e.name), d + 1, pre + '  '); } };
    walk(root, 1, ''); return lines.join('\n') || '(empty)';
  }
  preview(rel, content) {
    const f = safePath(this.ws, rel); const next = String(content ?? '');
    return fs.existsSync(f) ? `Edit ${rel}\n${diff(fs.readFileSync(f, 'utf8'), next)}` : `Create ${rel} (${next.length} chars)\n${next.split('\n').slice(0, 12).map((l) => '+ ' + l).join('\n')}`;
  }
  write(userId, rel, content) {
    const f = safePath(this.ws, rel), next = String(content ?? ''); if (next.length > 1_000_000) throw new Error('Content too large');
    const id = uid('ch_'), existed = fs.existsSync(f); let backup = null;
    if (existed) { if (!fs.statSync(f).isFile()) throw new Error('Not a file'); backup = path.join(BACKUPS, id, path.relative(fs.realpathSync(this.ws), f)); const b = safePath(this.ws, backup); fs.mkdirSync(path.dirname(b), { recursive: true }); fs.copyFileSync(f, b); }
    const before = existed ? fs.readFileSync(f, 'utf8') : '';
    fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, next);
    const ch = { id, userId, path: rel, existed, backup, at: Date.now(), afterHash: sha(next), diff: diff(before, next), rolledBack: false };
    this.store.data.changes.push(ch); this.store.save(); return ch;
  }
  changes(userId) { return this.store.data.changes.filter((c) => c.userId === userId).slice(-100).reverse(); }
  rollback(userId, id) {
    const ch = this.store.data.changes.find((c) => c.id === id && c.userId === userId); if (!ch) throw new Error('Change not found');
    if (ch.rolledBack) throw new Error('Already rolled back');
    const f = safePath(this.ws, ch.path);
    if (ch.existed) fs.copyFileSync(safePath(this.ws, ch.backup), f); else if (fs.existsSync(f)) fs.unlinkSync(f);
    ch.rolledBack = true; this.store.save(); return `Rolled back ${ch.path}${ch.existed ? ' to its previous content' : ' (file removed)'}`;
  }
  run(cwd, cmd, args, { timeout = 60000, shell = false } = {}) {
    return new Promise((resolve) => {
      let out = '', done = false; const c = spawn(cmd, args, { cwd, env: { ...cleanEnv(), CI: '1', GIT_TERMINAL_PROMPT: '0' }, shell, windowsHide: true });
      const fin = (code, extra = '') => { if (done) return; done = true; clearTimeout(t); resolve({ code, output: (out + extra).slice(-MAX_OUT) }); };
      const t = setTimeout(() => { c.kill('SIGKILL'); fin(-1, '\n[killed: timeout]'); }, timeout);
      c.stdout.on('data', (d) => { out += d; if (out.length > MAX_OUT * 3) out = out.slice(-MAX_OUT); }); c.stderr.on('data', (d) => { out += d; });
      c.on('error', (e) => fin(-1, `\n[could not start: ${e.code || e.message}]`)); c.on('close', (code) => fin(code));
    });
  }
  async test(rel, runner = 'node-test') {
    const cwd = safePath(this.ws, rel); if (!fs.statSync(cwd).isDirectory()) throw new Error('Project must be a folder');
    const mode = await this.initSandbox(); if (mode === 'none' && this.env.XOFT_REQUIRE_SANDBOX === 'true') throw new Error('No sandbox is available (install Docker, or on Linux bubblewrap) and XOFT_REQUIRE_SANDBOX=true.');
    const win = process.platform === 'win32';
    const R = { 'node-test': [process.execPath, ['--test'], false], 'npm-test': [win ? 'npm.cmd' : 'npm', ['test'], win], pytest: [win ? 'python' : 'python3', ['-m', 'pytest', '-q'], false] }[runner];
    if (!R) throw new Error('Runner must be one of: node-test, npm-test, pytest');
    const image = runner === 'pytest' ? (this.env.XOFT_SANDBOX_IMAGE_PYTHON || 'python:3.12-alpine') : (this.env.XOFT_SANDBOX_IMAGE_NODE || 'node:22-alpine');
    const w = mode === 'docker' ? sandboxCommand('docker', { cwd: fs.realpathSync(cwd), cmd: runner === 'node-test' ? 'node' : R[0], args: R[1], image }) : mode === 'bwrap' ? sandboxCommand('bwrap', { cwd: fs.realpathSync(cwd), cmd: runner === 'pytest' ? 'python3' : R[0], args: R[1] }) : { cmd: R[0], args: R[1] };
    const r = await this.run(cwd, w.cmd, w.args, { shell: mode === 'none' ? R[2] : false, timeout: +this.env.XOFT_TEST_TIMEOUT_MS || 60000 });
    return `[sandbox: ${mode}${mode === 'none' ? ' - NOT isolated' : ''}]\n${runner} exit code ${r.code}\n${r.output}`;
  }
  async git(rel, op, arg) {
    const cwd = safePath(this.ws, rel); if (!fs.statSync(cwd).isDirectory()) throw new Error('Project must be a folder');
    const id = ['-c', 'user.name=XOFT', '-c', 'user.email=xoft@localhost', '-c', 'core.hooksPath=.xoft-no-hooks'];
    const cmds = { status: [['status', '--short', '--branch']], log: [['log', '--oneline', '-n', '10']], diff: [['diff', '--stat'], ['diff']], init: [['init']],
      commit: [['add', '-A', '--', '.', `:!${BACKUPS}`], ['commit', '-m', String(arg || '').slice(0, 200) || 'XOFT commit', '--no-verify']] }[op];
    if (!cmds) throw new Error('Git operation must be status, log, diff, init or commit');
    let out = ''; for (const a of cmds) { const r = await this.run(cwd, 'git', [...id, ...a], { timeout: 20000 }); out += r.output + (r.code ? `\n[git exit ${r.code}]` : ''); if (r.code) break; }
    return out.trim() || '(no output)';
  }
}
