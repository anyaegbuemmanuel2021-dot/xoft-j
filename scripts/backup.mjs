// Cross-platform backup of the XOFT data folder (database, encryption key, workspace).
//   node scripts/backup.mjs [--data ./data] [--out ./backups] [--keep 14]
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2), arg = (n, d) => (args.includes(n) ? args[args.indexOf(n) + 1] : d);
const data = path.resolve(arg('--data', process.env.XOFT_DATA_DIR || './data')), out = path.resolve(arg('--out', './backups')), keep = Math.max(1, parseInt(arg('--keep', '14'), 10) || 14);
if (!fs.existsSync(path.join(data, 'xoft-db.json'))) { console.error(`No XOFT database found in ${data}.`); process.exit(2); }
if (path.resolve(out).startsWith(data + path.sep)) { console.error('The backup folder must be outside the data folder.'); process.exit(2); }
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19), dest = path.join(out, `xoft-backup-${stamp}`);
fs.mkdirSync(dest, { recursive: true });
fs.cpSync(data, dest, { recursive: true, filter: (src) => !['backups', 'node_modules'].includes(path.basename(src)) && !src.endsWith('.tmp') });
const size = (d) => fs.readdirSync(d, { withFileTypes: true }).reduce((n, e) => n + (e.isDirectory() ? size(path.join(d, e.name)) : fs.statSync(path.join(d, e.name)).size), 0);
for (const old of fs.readdirSync(out).filter((x) => /^xoft-backup-/.test(x)).sort().slice(0, -keep)) fs.rmSync(path.join(out, old), { recursive: true, force: true });
console.log(`Backup saved to ${dest} (${Math.round(size(dest) / 1024)} KB). Keeping the newest ${keep}.\nKeep it private: it contains data/.secret, which decrypts your stored API keys.`);
