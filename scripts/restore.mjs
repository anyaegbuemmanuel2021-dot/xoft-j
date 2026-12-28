// Restore a backup made by backup.mjs.  Stop XOFT first.
//   node scripts/restore.mjs <backup-folder> --yes [--data ./data]
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2), src = args.find((a) => !a.startsWith('--') && a !== args[args.indexOf('--data') + 1]), arg = (n, d) => (args.includes(n) ? args[args.indexOf(n) + 1] : d);
const data = path.resolve(arg('--data', process.env.XOFT_DATA_DIR || './data'));
if (!src || !fs.existsSync(path.join(src, 'xoft-db.json'))) { console.error('Usage: node scripts/restore.mjs <backup-folder> --yes [--data ./data]\nThe folder must contain xoft-db.json.'); process.exit(2); }
if (!args.includes('--yes')) { console.error(`This replaces ${data} with ${path.resolve(src)}. Stop XOFT, then re-run with --yes. Your current data is kept as ${path.basename(data)}.before-restore-*`); process.exit(2); }
if (fs.existsSync(data)) fs.renameSync(data, `${data}.before-restore-${Date.now()}`);
fs.cpSync(src, data, { recursive: true }); console.log(`Restored ${path.resolve(src)} -> ${data}. Start XOFT again.`);
