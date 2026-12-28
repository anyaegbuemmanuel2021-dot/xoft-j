import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import net from 'node:net';
import { Code, sandboxCommand } from '../src/code.js';
import { Store } from '../src/store.js';

let dir, ws, store, srv, port, secret;
const mk = (env = {}) => new Code({ store, workspace: ws, env: { XOFT_TEST_TIMEOUT_MS: '8000', ...env } });
before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xs2-')); ws = path.join(dir, 'workspace'); fs.mkdirSync(path.join(ws, 'proj'), { recursive: true }); fs.mkdirSync(path.join(ws, 'other'), { recursive: true });
  store = new Store(dir); secret = path.join(os.tmpdir(), `xoft-secret-${process.pid}.txt`); fs.writeFileSync(secret, 'TOP-SECRET'); fs.writeFileSync(path.join(ws, 'other', 'private.txt'), 'sibling');
  srv = net.createServer((s) => s.end('hello')); await new Promise((r) => srv.listen(0, '127.0.0.1', r)); port = srv.address().port;
});
after(() => { srv.close(); fs.rmSync(secret, { force: true }); });
const write = (name, body) => fs.writeFileSync(path.join(ws, 'proj', name), body);

test('docker argv: no network, resource limits, dropped caps, read-only root, only the project mounted', () => {
  const r = sandboxCommand('docker', { cwd: '/w/proj', cmd: process.execPath, args: ['--test'], image: 'node:22-alpine', uid: 1000, gid: 1000, platform: 'linux' });
  assert.equal(r.cmd, 'docker'); const a = r.args.join(' ');
  for (const f of ['--network none', '--memory 512m', '--pids-limit 256', '--cap-drop ALL', 'no-new-privileges', '--read-only', '-v /w/proj:/work:rw', '--user 1000:1000', 'node:22-alpine node --test']) assert.ok(a.includes(f), f);
  assert.equal(a.includes('/w ') || a.includes(':/w:'), false);
});
test('bwrap argv unshares everything, clears env and binds only /usr, system dirs and the project', () => {
  const a = sandboxCommand('bwrap', { cwd: '/w/proj', cmd: 'node', args: ['--test'], execPath: '/usr/bin/node' }).args;
  for (const f of ['--unshare-all', '--clearenv', '--die-with-parent']) assert.ok(a.includes(f), f);
  const binds = a.flatMap((x, i) => (x === '--bind' || x === '--ro-bind' ? [a[i + 1]] : []));
  assert.ok(binds.includes('/usr') && binds.includes('/w/proj')); assert.equal(binds.some((b) => b === '/' || b.startsWith('/home')), false);
});
test('mode "none" is explicit, labelled, and can be forbidden', async () => {
  const c = mk({ XOFT_SANDBOX: 'none' }); assert.equal(await c.initSandbox(), 'none'); assert.match(c.sandboxLabel(), /NONE/);
  write('a.test.js', "import t from 'node:test'; t('x', () => {});\n"); assert.match(await c.test('proj'), /\[sandbox: none - NOT isolated\]/);
  const strict = mk({ XOFT_SANDBOX: 'none', XOFT_REQUIRE_SANDBOX: 'true' }); await assert.rejects(strict.test('proj'), /No sandbox is available/);
});

const auto = mk(); const mode = await auto.initSandbox();
test(`sandbox backend detected here: ${mode}`, () => assert.ok(['docker', 'bwrap', 'none'].includes(mode)));
const real = { skip: mode === 'none' ? 'no sandbox backend available on this machine' : false };

test('CONTROL: without a sandbox the project test CAN read outside files and reach the network', async () => {
  const c = mk({ XOFT_SANDBOX: 'none' }); await c.initSandbox();
  write('probe.test.js', `import t from 'node:test'; import fs from 'node:fs'; import net from 'node:net'; import a from 'node:assert';
t('reads', () => a.equal(fs.readFileSync(${JSON.stringify(secret)}, 'utf8'), 'TOP-SECRET'));
t('net', () => new Promise((ok, no) => net.connect(${port}, '127.0.0.1').on('connect', ok).on('error', no)));\n`);
  fs.rmSync(path.join(ws, 'proj', 'a.test.js'), { force: true }); assert.match(await c.test('proj'), /exit code 0[\s\S]*pass 2/);
});
test('sandboxed project test cannot read outside files, see sibling projects, reach the network, or see XOFT env', real, async () => {
  process.env.XOFT_SECRET_PROBE = 'leak'; if (mode === 'docker') return; // docker needs its image; argv covered above
  write('probe.test.js', `import t from 'node:test'; import fs from 'node:fs'; import net from 'node:net'; import a from 'node:assert';
t('cannot read outside file', () => a.throws(() => fs.readFileSync(${JSON.stringify(secret)})));
t('cannot see sibling project', () => a.equal(fs.existsSync(${JSON.stringify(path.join(ws, 'other', 'private.txt'))}), false));
t('cannot reach host network', () => new Promise((ok, no) => net.connect(${port}, '127.0.0.1').on('connect', () => no(new Error('connected!'))).on('error', ok)));
t('no XOFT env', () => a.equal(process.env.XOFT_SECRET_PROBE, undefined));
t('can write inside project', () => fs.writeFileSync(${JSON.stringify(path.join(ws, 'proj', 'out.txt'))}, 'ok'));\n`);
  const out = await auto.test('proj'); assert.match(out, new RegExp(`\\[sandbox: ${mode}\\]`)); assert.match(out, /exit code 0[\s\S]*pass 5/); assert.equal(fs.readFileSync(path.join(ws, 'proj', 'out.txt'), 'utf8'), 'ok');
  delete process.env.XOFT_SECRET_PROBE;
});
test('runaway tests are killed by the timeout inside the sandbox', real, async () => {
  if (mode === 'docker') return; const c = mk({ XOFT_TEST_TIMEOUT_MS: '1500' }); await c.initSandbox();
  write('loop.test.js', "import t from 'node:test'; t('forever', () => { for (;;); });\n"); fs.rmSync(path.join(ws, 'proj', 'probe.test.js'), { force: true });
  const s = Date.now(); const out = await c.test('proj'); assert.match(out, /killed: timeout/); assert.ok(Date.now() - s < 6000);
});
