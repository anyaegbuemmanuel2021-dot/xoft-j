// Checks your REAL configured providers and services with the credentials stored in XOFT.
//   node scripts/live-check.mjs [--data ./data] [--json]      (exit code 1 if anything fails)
import fs from 'node:fs';
import path from 'node:path';
import { Store } from '../src/store.js';
import { Brain } from '../src/brain.js';
import { Integrations } from '../src/integrations.js';
import { secretBox } from '../src/security.js';
import { Code } from '../src/code.js';
import { createBrowser } from '../src/browser.js';
import { Desktop } from '../src/desktop.js';

const args = process.argv.slice(2), arg = (n, d) => (args.includes(n) ? args[args.indexOf(n) + 1] : d);
const dataDir = path.resolve(arg('--data', process.env.XOFT_DATA_DIR || './data')), json = args.includes('--json');
if (!fs.existsSync(path.join(dataDir, 'xoft-db.json'))) { console.error(`No XOFT database in ${dataDir}. Start XOFT once and add providers first.`); process.exit(2); }
const secretFile = path.join(dataDir, '.secret'), secret = process.env.XOFT_SECRET || (fs.existsSync(secretFile) ? fs.readFileSync(secretFile, 'utf8') : '');
if (!secret) { console.error('XOFT_SECRET is not set and data/.secret is missing, so stored keys cannot be decrypted.'); process.exit(2); }
const store = new Store(dataDir), box = secretBox(secret), brain = new Brain(store, box), integ = new Integrations(store, box), rows = [];
const time = async (fn) => { const t = Date.now(); try { const r = await fn(); return { ok: r?.ok !== false, ms: Date.now() - t, error: r?.error }; } catch (e) { return { ok: false, ms: Date.now() - t, error: e.message }; } };
for (const p of store.data.providers.filter((x) => x.enabled)) rows.push({ area: 'AI provider', name: `${p.name} (${p.type}, ${p.model})`, ...(await time(() => brain.test(p.id))) });
for (const i of store.data.integrations.filter((x) => x.enabled)) rows.push({ area: 'Integration', name: `${i.name} (${i.type})`, ...(await time(() => integ.test(i.userId, i.id))) });
const code = new Code({ store, workspace: path.join(dataDir, 'workspace'), env: process.env }), mode = await code.initSandbox();
rows.push({ area: 'Code sandbox', name: mode, ok: mode !== 'none', ms: 0, error: mode === 'none' ? 'No isolation: tests run with your user permissions (install Docker, or bubblewrap on Linux).' : undefined, warn: true });
const br = createBrowser({ workspace: path.join(dataDir, 'workspace'), env: process.env }), bt = await time(() => br.pick()); rows.push({ area: 'Browser', name: br.info().engine, ok: bt.ok, ms: bt.ms, error: br.info().reason || bt.error, warn: br.info().engine === 'text' }); await br.closeAll();
const dk = await new Desktop({ workspace: dataDir, env: process.env }).backend(); rows.push({ area: 'Desktop control', name: dk.name, ok: !!dk.ok, ms: 0, error: dk.reason, warn: true });
if (json) console.log(JSON.stringify(rows, null, 2));
else for (const r of rows) console.log(`${r.ok ? '[ OK ]' : r.warn ? '[WARN]' : '[FAIL]'} ${r.area.padEnd(16)} ${r.name}${r.ms ? ` — ${r.ms} ms` : ''}${r.error ? `\n         ${r.error}` : ''}`);
const failed = rows.filter((r) => !r.ok && !r.warn); if (!json) console.log(failed.length ? `\n${failed.length} check(s) failed.` : '\nAll configured services responded.'); process.exit(failed.length ? 1 : 0);
