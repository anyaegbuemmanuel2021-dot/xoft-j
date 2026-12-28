import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { safePath, assertPublicUrl } from './security.js';
import { NIRA_TOOLS } from './tools-nira.js';
import { XOFT_TOOLS } from './tools-xoft.js';

const MAX_FILE = 1_000_000;

function calc(expr) {
  const e = String(expr).replace(/\^/g, '**').replace(/,/g, '');
  if (!/^[0-9+\-*/().%\s*e]+$/i.test(e) || e.length > 200) throw new Error('Only numbers and + - * / % ^ ( ) are allowed');
  const v = Function(`"use strict"; return (${e})`)();
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error('Result is not a finite number');
  return String(v);
}

async function fetchPage(url) {
  let u = url;
  for (let hop = 0; hop < 4; hop++) {
    const parsed = await assertPublicUrl(u);
    const r = await fetch(parsed, { redirect: 'manual', signal: AbortSignal.timeout(8000), headers: { 'user-agent': 'XOFT/1.0 (+personal assistant)' } });
    const loc = r.headers.get('location');
    if (r.status >= 300 && r.status < 400 && loc) { u = new URL(loc, parsed).href; continue; }
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const reader = r.body.getReader(); const chunks = []; let n = 0;
    while (n < 200_000) { const { done, value } = await reader.read(); if (done) break; chunks.push(value); n += value.length; }
    reader.cancel().catch(() => {});
    const html = Buffer.concat(chunks).toString('utf8');
    const title = html.match(/<title[^>]*>([^<]*)/i)?.[1]?.trim() || '';
    const text = html.replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
    return `URL: ${parsed.href}\nTitle: ${title}\n\n${text.slice(0, 6000)}`;
  }
  throw new Error('Too many redirects');
}

// risk: 'safe' runs freely; 'write' needs approval unless the user relaxed it; 'destructive' ALWAYS needs approval.
export const TOOLS = {
  'time.now': { risk: 'safe', desc: 'Current date and time. args: {}', run: async () => new Date().toString() },
  'math.calc': { risk: 'safe', desc: 'Evaluate arithmetic. args: {expression}', run: async (a) => calc(a.expression) },
  'system.info': {
    risk: 'safe', desc: 'CPU/RAM/uptime summary. args: {}',
    run: async () => `Platform: ${os.platform()} ${os.arch()}\nCPUs: ${os.cpus().length}\nRAM free/total: ${(os.freemem() / 1e9).toFixed(1)}/${(os.totalmem() / 1e9).toFixed(1)} GB\nUptime: ${(os.uptime() / 3600).toFixed(1)} h\nNode: ${process.version}`
  },
  'memory.save': {
    risk: 'safe', desc: 'Save a long-term memory. args: {text, category?}',
    run: async (a, c) => { const m = c.memory.add(c.userId, { text: a.text, category: a.category, source: 'assistant' }); return m.deduplicated ? `Already remembered: ${m.text}` : `Saved to memory (${m.category}): ${m.text}`; }
  },
  'memory.search': {
    risk: 'safe', desc: 'Search memories. args: {query}',
    run: async (a, c) => { const r = c.memory.search(c.userId, a.query); return r.length ? r.map((m) => `- (${m.category}) ${m.text}`).join('\n') : 'No matching memories.'; }
  },
  'knowledge.search': {
    risk: 'safe', desc: 'Search ingested documents. args: {query}',
    run: async (a, c) => { const r = c.knowledge.search(c.userId, a.query); return r.length ? r.map((x) => `[${x.title} #${x.chunk}] ${x.text}`).join('\n---\n') : 'No matching documents.'; }
  },
  'files.list': {
    risk: 'safe', desc: 'List workspace files. args: {path?}',
    run: async (a, c) => {
      const dir = safePath(c.workspace, a.path || '.');
      const items = fs.readdirSync(dir, { withFileTypes: true }).map((d) => (d.isDirectory() ? d.name + '/' : d.name));
      return items.length ? items.join('\n') : '(empty)';
    }
  },
  'files.read': {
    risk: 'safe', desc: 'Read a workspace text file. args: {path}',
    run: async (a, c) => {
      const f = safePath(c.workspace, a.path); const st = fs.statSync(f);
      if (!st.isFile()) throw new Error('Not a file'); if (st.size > MAX_FILE) throw new Error('File too large');
      return fs.readFileSync(f, 'utf8').slice(0, 8000);
    }
  },
  'files.write': {
    risk: 'write', desc: 'Create/overwrite a workspace file (needs approval). args: {path, content}', validate: (a, c) => safePath(c.workspace, a.path), preview: (a, c) => c.svc.code.preview(a.path, a.content),
    run: async (a, c) => {
      const f = safePath(c.workspace, a.path); const content = String(a.content ?? '');
      if (content.length > MAX_FILE) throw new Error('Content too large');
      fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, content);
      return `Wrote ${content.length} characters to ${a.path}`;
    }
  },
  'files.delete': {
    risk: 'destructive', desc: 'Delete a workspace file (always needs approval). args: {path}', validate: (a, c) => { const f = safePath(c.workspace, a.path); if (!fs.existsSync(f)) throw new Error('File not found'); }, preview: (a) => `Permanently delete ${a.path}`,
    run: async (a, c) => {
      const f = safePath(c.workspace, a.path);
      if (!fs.statSync(f).isFile()) throw new Error('Only files can be deleted');
      fs.unlinkSync(f); return `Deleted ${a.path}`;
    }
  },
  'web.fetch': { risk: 'external', desc: 'Fetch a public web page as text. args: {url}', run: async (a) => fetchPage(a.url) },
  delegate: {
    risk: 'safe', desc: 'Delegate a sub-task to another agent. args: {agent, input}',
    run: async (a, c) => {
      if (c.depth >= 2) throw new Error('Delegation depth limit reached');
      const { task: child, done } = c.orchestrator.startTask({ tainted: !!c.task?.tainted, userHosts: c.task?.userHosts, userId: c.userId, agentId: a.agent, input: String(a.input), parentId: c.taskId, depth: c.depth + 1, onEvent: c.onEvent, interactive: c.interactive });
      const r = await done; if (child.tainted && c.task) c.task.tainted = true; return r.text;
    }
  }
};

Object.assign(TOOLS, NIRA_TOOLS, XOFT_TOOLS); // ported from NIRA (MIT) - see src/tools-nira.js
