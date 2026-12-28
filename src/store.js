import fs from 'node:fs';
import path from 'node:path';

const defaults = () => ({
  users: [], sessions: [], devices: [], conversations: [], memories: [], tasks: [],
  audit: [], knowledge: [], providers: [], ui: {}, usage: {}, health: {}, automations: [], jobs: [], integrations: [], changes: [], settings: {}
});
const CAPS = { audit: 2000, tasks: 500, sessions: 200, jobs: 200, changes: 500 };

export class Store {
  constructor(dir) {
    fs.mkdirSync(dir, { recursive: true });
    this.file = path.join(dir, 'xoft-db.json');
    this.data = defaults();
    this.recovered = null;
    if (fs.existsSync(this.file)) {
      try { Object.assign(this.data, JSON.parse(fs.readFileSync(this.file, 'utf8'))); }
      catch {
        fs.copyFileSync(this.file, `${this.file}.corrupt-${Date.now()}`); // keep the damaged file for inspection, then try the newest readable daily backup
        const bdir = path.join(dir, 'backups');
        for (const f of fs.existsSync(bdir) ? fs.readdirSync(bdir).filter((x) => /^xoft-db-.*\.json$/.test(x)).sort().reverse() : []) { try { Object.assign(this.data, JSON.parse(fs.readFileSync(path.join(bdir, f), 'utf8'))); this.recovered = f; break; } catch { /* try an older one */ } }
        console.error(this.recovered ? `XOFT: the database was damaged; restored from backups/${this.recovered}. The damaged file was kept as ${path.basename(this.file)}.corrupt-*` : 'XOFT: the database was damaged and no usable backup exists; starting empty. The damaged file was kept for inspection.');
      }
    }
    this.timer = null;
    if (this.data.schemaVersion === undefined) this.data.schemaVersion = 2;
    this.autoBackup(dir);
  }
  autoBackup(dir) { // one rolling backup per day, keep the newest 7
    try {
      if (!fs.existsSync(this.file)) return;
      const bdir = path.join(dir, 'backups'); fs.mkdirSync(bdir, { recursive: true });
      const f = path.join(bdir, `xoft-db-${new Date().toISOString().slice(0, 10)}.json`);
      if (!fs.existsSync(f)) fs.copyFileSync(this.file, f);
      for (const old of fs.readdirSync(bdir).filter((x) => /^xoft-db-.*\.json$/.test(x)).sort().slice(0, -7)) fs.unlinkSync(path.join(bdir, old));
    } catch { /* backups are best effort */ }
  }
  save() { clearTimeout(this.timer); this.timer = setTimeout(() => this.flush(), 150); this.timer.unref?.(); }
  flush() {
    clearTimeout(this.timer);
    for (const [k, n] of Object.entries(CAPS)) if (this.data[k].length > n) this.data[k] = this.data[k].slice(-n);
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data));
    fs.renameSync(tmp, this.file);
  }
}
export const uid = (p = '') => p + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
