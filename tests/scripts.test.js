import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { spawn } from 'node:child_process';
import { createApp } from '../src/server.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'xsc-'));
const run = (args, env = {}) => new Promise((res) => { const c = spawn(process.execPath, args, { env: { ...process.env, ...env } }); let stdout = '', stderr = ''; c.stdout.on('data', (d) => { stdout += d; }); c.stderr.on('data', (d) => { stderr += d; }); c.on('close', (status) => res({ status, stdout, stderr })); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function seeded() { const dir = tmp(), a = createApp({ dataDir: dir, env: {} }); a.store.data.users.push({ id: 'u1', username: 'ada', passHash: 'x' }); fs.writeFileSync(path.join(dir, 'workspace', 'note.txt'), 'hello backup'); a.store.flush(); a.close(); return dir; }

test('backup script copies database, key and workspace, skips old backups, rotates, and refuses unsafe targets', async () => {
  const data = seeded(), out = tmp(); fs.mkdirSync(path.join(data, 'backups'), { recursive: true }); fs.writeFileSync(path.join(data, 'backups', 'daily.json'), '{}');
  let r = await run(['scripts/backup.mjs', '--data', data, '--out', out]); assert.equal(r.status, 0, r.stderr); const [b] = fs.readdirSync(out);
  for (const f of ['xoft-db.json', '.secret', 'workspace/note.txt']) assert.ok(fs.existsSync(path.join(out, b, f)), f); assert.equal(fs.existsSync(path.join(out, b, 'backups')), false); assert.match(r.stdout, /data\/\.secret/);
  for (let i = 0; i < 2; i++) { await sleep(1100); assert.equal((await run(['scripts/backup.mjs', '--data', data, '--out', out, '--keep', '2'])).status, 0); } assert.equal(fs.readdirSync(out).length, 2, 'only the newest two kept');
  assert.equal((await run(['scripts/backup.mjs', '--data', data, '--out', path.join(data, 'inside')])).status, 2); assert.equal((await run(['scripts/backup.mjs', '--data', tmp(), '--out', out])).status, 2);
});
test('restore script needs --yes, keeps the current data aside, and the restored data boots with the same key', async () => {
  const data = seeded(), out = tmp(); await run(['scripts/backup.mjs', '--data', data, '--out', out]); const [b] = fs.readdirSync(out), src = path.join(out, b), secret = fs.readFileSync(path.join(data, '.secret'), 'utf8');
  const target = tmp(); fs.writeFileSync(path.join(target, 'xoft-db.json'), '{"users":[]}');
  let r = await run(['scripts/restore.mjs', src, '--data', target]); assert.equal(r.status, 2); assert.match(r.stderr, /--yes/); assert.equal(fs.readFileSync(path.join(target, 'xoft-db.json'), 'utf8'), '{"users":[]}');
  r = await run(['scripts/restore.mjs', src, '--yes', '--data', target]); assert.equal(r.status, 0, r.stderr); assert.ok(fs.readdirSync(path.dirname(target)).some((f) => f.startsWith(path.basename(target) + '.before-restore-')));
  const a = createApp({ dataDir: target, env: {} }); assert.equal(a.store.data.users[0].username, 'ada'); assert.equal(fs.readFileSync(path.join(target, '.secret'), 'utf8'), secret); assert.equal(fs.readFileSync(path.join(target, 'workspace', 'note.txt'), 'utf8'), 'hello backup'); a.close();
  assert.equal((await run(['scripts/restore.mjs', tmp(), '--yes', '--data', target])).status, 2);
});
test('OLLAMA_URL seeds a local provider on first start only; XOFT_APPROVAL_TIMEOUT_MS auto-denies stale approvals', async () => {
  const dir = tmp(), a = createApp({ dataDir: dir, env: { OLLAMA_URL: 'http://127.0.0.1:11434', OLLAMA_MODEL: 'qwen2.5', XOFT_APPROVAL_TIMEOUT_MS: '250' } }); const p = a.orch.brain.list(); assert.equal(p.length, 1); assert.equal(p[0].type, 'ollama'); assert.equal(p[0].model, 'qwen2.5'); assert.equal(p[0].isDefault, true);
  a.store.data.users.push({ id: 'u1' }); const t0 = Date.now(), { done } = a.orch.startTask({ userId: 'u1', input: 'write file x.txt: hi', interactive: true }); const r = await done; assert.match(r.text, /not approve/); assert.ok(Date.now() - t0 < 3000); assert.equal(fs.existsSync(path.join(dir, 'workspace', 'x.txt')), false);
  a.store.flush(); a.close(); const b = createApp({ dataDir: dir, env: { OLLAMA_URL: 'http://127.0.0.1:11434' } }); assert.equal(b.orch.brain.list().length, 1); b.close();
});
test('every XOFT_* / PORT / HOST setting the code reads is documented in .env.example', () => {
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)])); const used = new Set();
  for (const f of [...walk('src'), ...walk('scripts')].filter((x) => /\.(js|mjs)$/.test(x))) for (const m of fs.readFileSync(f, 'utf8').matchAll(/\b(?:env|process\.env)\.((?:XOFT|GEMINI|OPENAI|OLLAMA)_[A-Z_]+|PORT|HOST)\b/g)) used.add(m[1]);
  const doc = fs.readFileSync('.env.example', 'utf8'); const missing = [...used].filter((k) => !new RegExp(`^#?\\s*${k}=`, 'm').test(doc)); assert.deepEqual(missing, [], 'undocumented settings: ' + missing.join(', ')); assert.ok(used.size >= 25, `scanned ${used.size} settings`);
});
test('the npm test script runs every test file; Windows scripts use CRLF line endings and exist', () => {
  const files = fs.readdirSync('tests').filter((f) => f.endsWith('.test.js')), script = JSON.parse(fs.readFileSync('package.json', 'utf8')).scripts.test; for (const f of files) assert.ok(script.includes('tests/' + f), f + ' missing from npm test');
  for (const f of ['install.cmd', 'start.cmd', 'backup.cmd', 'check-computer.cmd', 'live-check.cmd', 'install-service.cmd', 'uninstall-service.cmd']) { const b = fs.readFileSync(path.join('scripts', f), 'utf8'); assert.ok(/\r\n/.test(b) && !/[^\r]\n/.test(b), f + ' must use CRLF'); }
});
