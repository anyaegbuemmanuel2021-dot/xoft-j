import { uid } from './store.js';
import { tokenize, jaccard } from './text.js';

export const CATEGORIES = ['long_term', 'preference', 'project', 'task_history', 'summary', 'event'];

export class Memory {
  constructor(store) { this.store = store; }
  settings(userId) {
    const m = this.store.data.ui[userId]?.memory || {};
    return { enabled: Object.fromEntries(CATEGORIES.map((c) => [c, m.enabled?.[c] !== false])), retentionDays: m.retentionDays || 0 };
  }
  add(userId, { category = 'long_term', text, tags = [], source = 'user' }) {
    if (!CATEGORIES.includes(category)) throw new Error('Unknown memory category');
    if (typeof text !== 'string') throw new Error('Memory text must be a string');
    if (!Array.isArray(tags) || tags.some((t) => typeof t !== 'string')) throw new Error('Tags must be a list of strings');
    tags = tags.slice(0, 10).map((t) => t.slice(0, 40)); text = text.trim().slice(0, 2000);
    if (!text) throw new Error('Memory text is required');
    if (!this.settings(userId).enabled[category]) throw new Error(`Memory category "${category}" is disabled`);
    const dup = this.store.data.memories.find((m) => m.userId === userId && m.category === category && jaccard(m.text, text) >= 0.8);
    if (dup) { dup.updatedAt = Date.now(); dup.hits = (dup.hits || 0) + 1; this.store.save(); return { ...dup, deduplicated: true }; }
    const m = { id: uid('m_'), userId, category, text, tags, source, createdAt: Date.now(), updatedAt: Date.now(), hits: 0 };
    this.store.data.memories.push(m); this.store.save(); return m;
  }
  list(userId, category) { return this.store.data.memories.filter((m) => m.userId === userId && (!category || m.category === category)).sort((a, b) => b.updatedAt - a.updatedAt); }
  search(userId, q, k = 5) {
    const qt = new Set(tokenize(q)); if (!qt.size) return [];
    const now = Date.now();
    return this.list(userId).map((m) => {
      const mt = tokenize(m.text + ' ' + m.tags.join(' ')); let s = 0;
      for (const t of mt) if (qt.has(t)) s++;
      const recency = 1 / (1 + (now - m.updatedAt) / 864e5 / 30);
      return { m, s: s ? s + recency * 0.5 : 0 };
    }).filter((x) => x.s > 0).sort((a, b) => b.s - a.s).slice(0, k).map((x) => x.m);
  }
  update(userId, id, { text, category, tags }) {
    const m = this.store.data.memories.find((x) => x.id === id && x.userId === userId);
    if (!m) throw new Error('Memory not found');
    if (text !== undefined) { if (typeof text !== 'string' || !text.trim()) throw new Error('Memory text must be a non-empty string'); m.text = text.trim().slice(0, 2000); }
    if (category !== undefined) { if (!CATEGORIES.includes(category)) throw new Error('Unknown memory category'); m.category = category; }
    if (tags !== undefined) { if (!Array.isArray(tags) || tags.some((t) => typeof t !== 'string')) throw new Error('Tags must be a list of strings'); m.tags = tags.slice(0, 10).map((t) => t.slice(0, 40)); }
    m.updatedAt = Date.now(); this.store.save(); return m;
  }
  remove(userId, id) {
    const i = this.store.data.memories.findIndex((x) => x.id === id && x.userId === userId);
    if (i < 0) throw new Error('Memory not found');
    this.store.data.memories.splice(i, 1); this.store.save();
  }
  context(userId, query) {
    const prefs = this.list(userId, 'preference').slice(0, 5);
    const rel = this.search(userId, query, 5).filter((m) => !prefs.includes(m));
    return [...prefs, ...rel].map((m) => `- (${m.category}) ${m.text}`).join('\n');
  }
  purgeExpired(userId) {
    const days = this.settings(userId).retentionDays; if (!days) return 0;
    const cutoff = Date.now() - days * 864e5, before = this.store.data.memories.length;
    this.store.data.memories = this.store.data.memories.filter((m) => m.userId !== userId || m.updatedAt >= cutoff);
    this.store.save(); return before - this.store.data.memories.length;
  }
}
