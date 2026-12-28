// Self-test for desktop control. Non-destructive: reads screen size, takes a screenshot, lists window titles. Moves nothing.
//   node scripts/check-computer.mjs
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { Desktop } from '../src/desktop.js';

const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'xoft-check-')), d = new Desktop({ workspace: ws, env: process.env }), b = await d.backend();
console.log(`Platform: ${process.platform}\nBackend: ${b.name} — ${b.ok ? 'available' : 'NOT available: ' + b.reason}`);
if (!b.ok) process.exit(1);
let bad = 0; const step = async (name, fn) => { try { console.log(`[ OK ] ${name}: ${await fn()}`); } catch (e) { bad++; console.log(`[FAIL] ${name}: ${e.message}`); } };
await step('Screen size', async () => { const s = await d.size(); return `${s.w}x${s.h}`; });
await step('Screenshot', async () => { const r = await d.screenshot(); return `${path.basename(r.image)} (${fs.statSync(r.image).size} bytes)`; });
await step('Window titles', async () => (await d.windows()).split('\n').slice(0, 5).join(' | '));
console.log(bad ? `\n${bad} check(s) failed. See docs/DEPLOYMENT.md > Desktop control.` : '\nDesktop control is ready. Enable it on the Computer Control page.'); fs.rmSync(ws, { recursive: true, force: true }); process.exit(bad ? 1 : 0);
