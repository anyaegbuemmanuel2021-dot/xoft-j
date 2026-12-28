import { uid } from './store.js';
import { tokenize } from './text.js';

const chunk = (text, size = 800) => {
  const out = []; let cur = '';
  for (const para of text.split(/\n{2,}/)) {
    if ((cur + para).length > size && cur) { out.push(cur.trim()); cur = ''; }
    if (para.length > size) { for (let i = 0; i < para.length; i += size) out.push(para.slice(i, i + size)); } else cur += para + '\n\n';
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
};

export class Knowledge {
  constructor(store) { this.store = store; }
  ingest(userId, { title, text }) {
    if (typeof text !== 'string') throw new Error('Document text must be a string'); if (title !== undefined && typeof title !== 'string') throw new Error('Title must be a string');
    title = String(title || 'Untitled').slice(0, 200);
    if (!text.trim()) throw new Error('Document is empty');
    if (text.length > 2_000_000) throw new Error('Document too large (2 MB max)');
    if (text.startsWith('%PDF')) throw new Error('PDF extraction is not available in this build; convert to text first');
    this.store.data.knowledge = this.store.data.knowledge.filter((d) => !(d.userId === userId && d.title === title));
    const doc = { id: uid('k_'), userId, title, addedAt: Date.now(), chunks: chunk(text) };
    this.store.data.knowledge.push(doc); this.store.save();
    return { id: doc.id, title, chunks: doc.chunks.length };
  }
  list(userId) { return this.store.data.knowledge.filter((d) => d.userId === userId).map((d) => ({ id: d.id, title: d.title, chunks: d.chunks.length, addedAt: d.addedAt })); }
  remove(userId, id) {
    const n = this.store.data.knowledge.length;
    this.store.data.knowledge = this.store.data.knowledge.filter((d) => !(d.id === id && d.userId === userId));
    if (this.store.data.knowledge.length === n) throw new Error('Document not found');
    this.store.save();
  }
  search(userId, q, k = 4) {
    const qt = tokenize(q); if (!qt.length) return [];
    const docs = this.store.data.knowledge.filter((d) => d.userId === userId);
    const all = docs.flatMap((d) => d.chunks.map((c, i) => ({ d, c, i, t: tokenize(c) })));
    const df = new Map(); for (const x of all) for (const t of new Set(x.t)) df.set(t, (df.get(t) || 0) + 1);
    const N = all.length || 1;
    return all.map((x) => {
      let s = 0; for (const t of qt) { const tf = x.t.filter((w) => w === t).length; if (tf) s += (tf / (tf + 1.2)) * Math.log(1 + N / df.get(t)); }
      return { title: x.d.title, chunk: x.i + 1, text: x.c.slice(0, 600), score: +s.toFixed(3) };
    }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score).slice(0, k);
  }
}
