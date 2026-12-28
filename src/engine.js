import { uid } from './store.js';
import { hostsIn } from './agents.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const AGENTS = 'assistant|planner|research|coding|browser|computer|files|content|data|system';
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'report';

export class Engine {
  constructor({ store, orch, brain, notify = () => {}, maxAttempts = 2, backoffMs = 400 }) { Object.assign(this, { store, orch, brain, notify, maxAttempts, backoffMs }); this.live = new Map(); }
  recover() { for (const j of this.store.data.jobs) if (['running', 'waiting_approval', 'planned'].includes(j.status)) { j.status = 'interrupted'; for (const s of j.steps) if (s.status === 'running') s.status = 'pending'; } this.store.save(); }
  get(userId, id) { const j = this.store.data.jobs.find((x) => x.id === id && x.userId === userId); if (!j) throw Object.assign(new Error('Job not found'), { status: 404 }); return j; }
  list(userId) { return this.store.data.jobs.filter((j) => j.userId === userId).slice(-50).reverse(); }

  async plan(userId, goal) {
    const g = String(goal).trim();
    let m;
    if ((m = g.match(/^research\s+(.+?)(?:\s+and\s+|\s*,\s*|\s+then\s+)(?:prepare|write|make|create|produce)\s+(?:a\s+|the\s+)?(?:report|summary|brief)/i))) {
      const topic = m[1].trim(), file = `reports/${slug(topic)}.md`;
      return { source: 'rules', steps: [{ title: `Research ${topic}`, agent: 'research', input: `research ${topic}` }, { title: `Save report to ${file}`, agent: 'files', input: `write file ${file}: {{prev}}` }] };
    }
    let r = { provider: 'XOFT Offline', text: '' };
    try { r = await this.brain.complete([{ role: 'system', content: `You are a task planner. Break the user's goal into at most 6 ordered steps. Reply with ONLY JSON: {"steps":[{"title":"...","agent":"${AGENTS}","input":"self-contained instruction for that agent; use {{prev}} to insert the previous step result"}]}` }, { role: 'user', content: g }]); } catch { /* planning falls back to rules */ }
    if (r.provider !== 'XOFT Offline') {
      try {
        const j = JSON.parse(r.text.match(/\{[\s\S]*\}/)[0]);
        const steps = (j.steps || []).slice(0, 6).filter((s) => s?.input).map((s) => ({ title: String(s.title || s.input).slice(0, 100), agent: new RegExp(`^(${AGENTS})$`).test(s.agent) ? s.agent : this.orch.route(userId, s.input), input: String(s.input).slice(0, 2000) }));
        if (steps.length) return { source: 'llm', steps };
      } catch { /* fall through to rules */ }
    }
    const parts = g.split(/\s*(?:;|\n|\bthen\b|\band then\b)\s*|\n?\s*\d+[.)]\s+/i).map((s) => s.trim()).filter(Boolean).slice(0, 8);
    return { source: 'rules', steps: (parts.length ? parts : [g]).map((p) => ({ title: p.slice(0, 100), agent: this.orch.route(userId, p), input: p })) };
  }
  async create(userId, goal, { steps, interactive = true } = {}) {
    const p = steps?.length ? { source: 'user', steps } : await this.plan(userId, goal);
    const job = { id: uid('j_'), userId, goal: String(goal).slice(0, 2000), status: 'planned', source: p.source, interactive, cancelled: false, createdAt: Date.now(), finishedAt: null, summary: null,
      steps: p.steps.slice(0, 10).map((s, i) => ({ id: i + 1, title: s.title, agent: s.agent, input: s.input, status: 'pending', attempts: 0, result: null, error: null, verified: false, taskId: null })) };
    this.store.data.jobs.push(job); this.store.save(); return job;
  }
  start(job) { this.run(job).catch((e) => { job.status = 'failed'; job.summary = 'Engine error: ' + e.message; this.store.save(); }); return job; }

  async verify(step, r, task) {
    const t = String(r.text || '');
    if (!t.trim()) return { ok: false, retry: true, reason: 'Empty result' };
    if (task?.steps?.some((x) => x.type === 'tool_denied') || /^(?:Result of [\w.]+:\s*\n)?Error: .*(?:did not approve|not permitted|is disabled|turned off|not implemented)/i.test(t) || /is disabled$/.test(r.error || '')) return { ok: false, retry: false, reason: 'Blocked by permissions or approval' };
    if (r.error) return { ok: false, retry: !/cancel/i.test(r.error), reason: r.error };
    if (/^XOFT is running in offline mode/.test(t)) return { ok: false, retry: false, reason: 'Offline mode cannot interpret this step; add an AI provider' };
    if (/^Result of [\w.]+:\s*\nError:/.test(t)) return { ok: false, retry: false, reason: t.split('\n').slice(-1)[0].slice(0, 200) };
    try {
      const v = await this.brain.complete([{ role: 'system', content: 'You verify work. Reply with PASS or FAIL then a short reason.' }, { role: 'user', content: `Step: ${step.title}\nInstruction: ${step.input}\nResult:\n${t.slice(0, 3000)}\nDoes the result accomplish the step?` }]);
      if (v.provider !== 'XOFT Offline' && /^\s*FAIL/i.test(v.text)) return { ok: false, retry: true, reason: v.text.slice(0, 200) };
    } catch { /* verification is best effort */ }
    return { ok: true };
  }
  async run(job) {
    job.status = 'running'; job.cancelled = false; this.store.save(); let prev = '';
    for (const [i, s] of job.steps.entries()) {
      if (s.status === 'done') { prev = s.result || ''; continue; }
      if (job.cancelled) break;
      s.status = 'running'; s.error = null;
      for (let a = 1; a <= this.maxAttempts; a++) {
        s.attempts++;
        let input = s.input.replace(/\{\{prev\}\}/g, prev.slice(0, 8000));
        if (job.source === 'llm' && prev && !s.input.includes('{{prev}}')) input += `\n\nContext from the previous step:\n${prev.slice(0, 3000)}`;
        const { task, done } = this.orch.startTask({ userId: job.userId, agentId: s.agent, input, interactive: job.interactive, parentId: job.id, tainted: !!job.tainted, userHosts: [...hostsIn(`${job.goal} ${s.input}`)] }); // never trust hosts that arrived through {{prev}}
        s.taskId = task.id; this.live.set(job.id, task.id); this.store.save();
        const r = await done; this.live.delete(job.id); if (task.tainted) job.tainted = true;
        if (job.cancelled) { s.status = 'cancelled'; break; }
        const v = await this.verify(s, r, task);
        if (v.ok) { s.status = 'done'; s.result = String(r.text).slice(0, 20000); s.verified = true; prev = s.result; break; }
        s.error = v.reason; s.result = String(r.text).slice(0, 20000);
        if (!v.retry || a === this.maxAttempts) { s.status = 'failed'; break; }
        await sleep(this.backoffMs * a);
      }
      if (s.status !== 'done') { job.status = job.cancelled ? 'cancelled' : 'failed'; break; }
      if (i === job.steps.length - 1) job.status = 'done';
    }
    if (job.cancelled) job.status = 'cancelled';
    job.finishedAt = Date.now();
    const done = job.steps.filter((s) => s.status === 'done').length, bad = job.steps.find((s) => s.status === 'failed');
    job.summary = `${job.status === 'done' ? 'Completed' : job.status === 'cancelled' ? 'Cancelled' : 'Stopped'}: ${done}/${job.steps.length} steps done.` + (bad ? ` Failed at step ${bad.id} ("${bad.title}"): ${bad.error}.` : '') + (job.status === 'done' ? `\nFinal result:\n${(job.steps.at(-1).result || '').slice(0, 1500)}` : '');
    this.store.save(); this.orch.audit(job.userId, 'job.' + job.status, { jobId: job.id, steps: job.steps.length }); this.notify(job);
  }
  cancel(userId, id) { const j = this.get(userId, id); j.cancelled = true; const t = this.live.get(id); if (t) this.orch.cancel(userId, t); if (!['running', 'waiting_approval'].includes(j.status)) { j.status = 'cancelled'; this.store.save(); } return j; }
  resume(userId, id) {
    const j = this.get(userId, id); if (['running', 'done'].includes(j.status)) throw new Error(`Job is ${j.status}`);
    for (const s of j.steps) if (['failed', 'cancelled', 'running'].includes(s.status)) { s.status = 'pending'; s.attempts = 0; s.error = null; }
    return this.start(j);
  }
}
