import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import http from 'node:http';
import WebSocket from 'ws';
import { createApp, listen } from '../src/server.js';
import { SentenceSplitter } from '../src/speech.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, n = 400) => { for (let i = 0; i < n; i++) { const v = await fn(); if (v) return v; await sleep(20); } throw new Error('timeout'); };
let servers = [], ctx, dir, app, base, cookie = '', token, uid, closedSockets = 0, ttsCalls = [];
let plan = { openai: [], openaiB: [], ollama: [], gemini: [] };   // per-server queue of scripted behaviours
const seen = { openai: [], openaiB: [], gemini: [], ollama: [] };
const chunks = (t, n) => t.match(new RegExp(`[\\s\\S]{1,${n}}`, 'g')) || [];

function mk(handler) { const s = http.createServer(handler); servers.push(s); return new Promise((r) => s.listen(0, '127.0.0.1', () => r(s))); }
// behaviour: { text, chunk=8, gap=20, mode: ok|json|500|429|cut|stall|stall0|garbage|errobj }
async function script(kind, req, res, body) {
  const j = JSON.parse(body || '{}'); seen[kind].push({ url: req.url, headers: req.headers, body: j });
  const b = plan[kind].length > 1 ? plan[kind].shift() : (plan[kind][0] || { text: 'default reply' }); const { text, chunk = 8, gap = 20, mode = 'ok' } = b, parts = chunks(text, chunk);
  req.on('close', () => { if (!res.writableEnded) closedSockets++; });
  if (mode === '500') { res.writeHead(500); return res.end('x'); }
  if (mode === '429') { res.writeHead(429, { 'retry-after': '0' }); return res.end('slow'); }
  const frame = (p) => kind === 'gemini' ? `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: p }] } }] })}\n\n` : kind === 'ollama' ? JSON.stringify({ message: { role: 'assistant', content: p }, done: false }) + '\n' : `data: ${JSON.stringify({ choices: [{ delta: { content: p } }] })}\n\n`;
  const end = () => res.end(kind === 'gemini' ? '' : kind === 'ollama' ? JSON.stringify({ message: { content: '' }, done: true }) + '\n' : 'data: [DONE]\n\n');
  if (mode === 'json') { res.setHeader('content-type', 'application/json'); return res.end(JSON.stringify(kind === 'gemini' ? { candidates: [{ content: { parts: [{ text }] } }] } : kind === 'ollama' ? { message: { content: text } } : { choices: [{ message: { content: text } }] })); }
  res.writeHead(200, { 'content-type': kind === 'ollama' ? 'application/x-ndjson' : 'text/event-stream' });
  if (mode === 'errobj') { res.write(`data: ${JSON.stringify({ error: { message: 'model overloaded' } })}\n\n`); return res.end(); }
  if (mode === 'stall0') return; // never sends anything
  if (mode === 'garbage') { // CRLF, comments, a line split across writes, malformed JSON, unknown fields
    const w = `data: ${JSON.stringify({ choices: [{ delta: { content: 'one ' } }] })}\r\n\r\n`; res.write(': keep-alive\r\n\r\n'); res.write(w.slice(0, 15)); await sleep(15); res.write(w.slice(15)); res.write('data: {not json}\n\n'); res.write(`data: ${JSON.stringify({ id: 'x', choices: [{ delta: { role: 'assistant' } }] })}\n\n`);
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'two' } }] })}\n\n`); return end();
  }
  for (let i = 0; i < parts.length; i++) {
    if (res.destroyed) return; res.write(frame(parts[i])); await sleep(gap);
    if (mode === 'cut' && i === 1) return req.socket.destroy(); if (mode === 'stall' && i === 0) return;
  }
  end();
}
before(async () => {
  for (const k of ['openai', 'openaiB', 'gemini', 'ollama']) await mk((req, res) => { const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => script(k, req, res, Buffer.concat(c).toString())); }).then((s) => { servers[servers.length - 1].kind = k; });
  await mk((req, res) => { let b = ''; req.on('data', (d) => { b += d; }); req.on('end', () => { const input = JSON.parse(b).input; ttsCalls.push({ input, at: Date.now() }); res.setHeader('content-type', 'audio/mpeg'); res.end(Buffer.from('FAKEMP3-' + input)); }); }); servers[servers.length - 1].kind = 'tts';
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xst-')); ctx = createApp({ dataDir: dir, env: { XOFT_RATE_LIMIT: '1000000', XOFT_BROWSER_ENGINE: 'text' } });
  const l = await listen(ctx.app, { PORT: '0', HOST: '127.0.0.1' }); ctx.attach(l.server); app = l.server; base = `http://127.0.0.1:${l.port}`;
});
after(async () => { for (const s of [...servers, app]) { s.closeAllConnections?.(); s.close(); } await ctx.close(); });
const url = (k) => `http://127.0.0.1:${servers.find((s) => s.kind === k).address().port}`;
const call = async (m, u, b) => { const r = await fetch(base + u, { method: m, headers: { 'content-type': 'application/json', 'x-requested-with': 'xoft', ...(cookie && { cookie }) }, body: b && JSON.stringify(b) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; const t = await r.text(); try { return JSON.parse(t); } catch { return t; } };
const brain = () => ctx.orch.brain;
const reset = () => { for (const p of ctx.store.data.providers.slice()) brain().remove(p.id); for (const k of Object.keys(plan)) plan[k] = []; for (const k of Object.keys(seen)) seen[k].length = 0; closedSockets = 0; ttsCalls = []; };
const addOpenai = (kind = 'openai', name = kind) => brain().add({ type: 'openai', name, baseUrl: url(kind) + '/v1', apiKey: 'k' });
const stream = async (opts = {}) => { const deltas = []; const t0 = Date.now(); const r = await brain().completeStream([{ role: 'user', content: 'hi' }], { ...opts, onDelta: (d) => deltas.push({ d, at: Date.now() - t0 }) }); return { r, deltas, ms: Date.now() - t0 }; };

test('SentenceSplitter: sentences, abbreviations, decimals, identifiers, ellipsis, newlines, long runs, closing quotes', () => {
  const run = (text, size = 5) => { const sp = new SentenceSplitter(), out = []; for (let i = 0; i < text.length; i += size) out.push(...sp.push(text.slice(i, i + size))); out.push(...sp.flush()); return out; };
  assert.deepEqual(run('Hello there. How are you? Fine!'), ['Hello there.', 'How are you?', 'Fine!']);
  assert.deepEqual(run('Dr. Smith paid 3.5 dollars for time.now today. Done.'), ['Dr. Smith paid 3.5 dollars for time.now today.', 'Done.']);
  assert.deepEqual(run('He said "stop." Then left.'), ['He said "stop."', 'Then left.']); assert.deepEqual(run('Result of math.calc:\n42'), ['Result of math.calc:', '42']);
  assert.deepEqual(run('Wait… really? Yes.'), ['Wait…', 'really?', 'Yes.']); assert.deepEqual(run('no terminator at all'), ['no terminator at all']); assert.deepEqual(run(''), []);
  const long = 'word '.repeat(60).trim(); const parts = run(long, 7); assert.ok(parts.length >= 2 && parts.every((p) => p.length <= 165) && parts.join(' ') === long, 'long text is cut at spaces');
  for (const size of [1, 2, 3, 11, 50]) assert.deepEqual(run('One. Two three. Four?', size), ['One.', 'Two three.', 'Four?'], 'chunk size ' + size);
});

test('setup', async () => { await call('POST', '/api/auth/setup', { username: 'o', password: 'correct-horse-9' }); uid = ctx.store.data.users[0].id; token = (await call('POST', '/api/devices', { name: 'Phone' })).token; });
test('OpenAI-compatible streaming: pieces arrive in order and over time; request asks for stream=true', async () => {
  reset(); addOpenai(); plan.openai = [{ text: 'Hello streaming world!', chunk: 5, gap: 60 }]; const { r, deltas, ms } = await stream();
  assert.equal(deltas.map((x) => x.d).join(''), 'Hello streaming world!'); assert.equal(r.text, 'Hello streaming world!'); assert.equal(r.streamed, true); assert.ok(deltas.length >= 4); assert.ok(deltas.at(-1).at - deltas[0].at >= 120, 'pieces are delivered as they arrive'); assert.ok(deltas[0].at < ms - 100);
  assert.equal(seen.openai[0].body.stream, true); assert.equal(seen.openai[0].headers.authorization, 'Bearer k');
});
test('Gemini streaming (streamGenerateContent?alt=sse) and Ollama NDJSON streaming', async () => {
  reset(); brain().add({ type: 'gemini', name: 'G', baseUrl: url('gemini'), model: 'gem-x', apiKey: 'gk' }); plan.gemini = [{ text: 'Gemini streams too', chunk: 6, gap: 10 }]; let o = await stream();
  assert.equal(o.r.text, 'Gemini streams too'); assert.ok(o.deltas.length >= 3); assert.equal(seen.gemini[0].url, '/v1beta/models/gem-x:streamGenerateContent?alt=sse'); assert.equal(seen.gemini[0].headers['x-goog-api-key'], 'gk');
  reset(); brain().add({ type: 'ollama', name: 'O', baseUrl: url('ollama'), model: 'llama-x' }); plan.ollama = [{ text: 'Ollama lines', chunk: 4, gap: 10 }]; o = await stream(); assert.equal(o.r.text, 'Ollama lines'); assert.ok(o.deltas.length >= 3); assert.equal(seen.ollama[0].body.stream, true);
});
test('a server that ignores stream=true (plain JSON) still works as a single piece', async () => { reset(); addOpenai(); plan.openai = [{ text: 'whole answer at once', mode: 'json' }]; const { r, deltas } = await stream(); assert.equal(r.text, 'whole answer at once'); assert.equal(deltas.length, 1); });
test('SSE parser tolerates CRLF, comments, lines split across packets, malformed JSON and role-only deltas', async () => { reset(); addOpenai(); plan.openai = [{ text: '', mode: 'garbage' }]; const { r } = await stream(); assert.equal(r.text, 'one two'); });
test('429 is retried; an error before the first piece falls back to the next provider', async () => {
  reset(); addOpenai(); plan.openai = [{ text: '', mode: '429' }, { text: 'after the retry', chunk: 20, gap: 1 }]; let o = await stream(); assert.equal(o.r.text, 'after the retry'); assert.equal(seen.openai.length, 2);
  reset(); addOpenai('openai', 'A'); addOpenai('openaiB', 'B'); plan.openai = [{ text: '', mode: 'errobj' }]; plan.openaiB = [{ text: 'backup speaks', chunk: 20, gap: 1 }]; o = await stream({ attempts: 1 }); assert.equal(o.r.provider, 'B'); assert.equal(o.r.text, 'backup speaks');
  reset(); addOpenai('openai', 'A'); addOpenai('openaiB', 'B'); plan.openai = [{ text: '', mode: '500' }]; plan.openaiB = [{ text: 'b ok', chunk: 20, gap: 1 }]; o = await stream({ attempts: 1 }); assert.equal(o.r.provider, 'B');
});
test('once text has been shown the provider is NOT switched: a dropped connection returns the partial answer, flagged', async () => {
  reset(); addOpenai('openai', 'A'); addOpenai('openaiB', 'B'); plan.openai = [{ text: 'This answer will be cut off midway through', chunk: 7, gap: 20, mode: 'cut' }]; plan.openaiB = [{ text: 'SHOULD NOT BE USED' }];
  const o = await stream({ attempts: 1 }); assert.equal(o.r.interrupted, true); assert.equal(o.r.provider, 'A'); assert.equal(o.r.text, o.deltas.map((x) => x.d).join('')); assert.ok(o.r.text.length > 0 && o.r.text.length < 20); assert.equal(seen.openaiB.length, 0);
});
test('stalls: silence after the first piece ends with the partial answer; silence before it falls back', async () => {
  reset(); addOpenai('openai', 'A'); plan.openai = [{ text: 'started then stalled', chunk: 8, mode: 'stall' }]; let o = await stream({ idleMs: 300, attempts: 1 }); assert.equal(o.r.interrupted, true); assert.equal(o.r.text, 'started ');
  reset(); addOpenai('openai', 'A'); addOpenai('openaiB', 'B'); plan.openai = [{ text: '', mode: 'stall0' }]; plan.openaiB = [{ text: 'b answers', chunk: 20, gap: 1 }]; const t0 = Date.now(); o = await stream({ timeoutMs: 300, attempts: 1 }); assert.equal(o.r.provider, 'B'); assert.ok(Date.now() - t0 < 3000);
});
test('cancelling mid-stream rejects quickly and closes the connection to the provider', async () => {
  reset(); addOpenai(); plan.openai = [{ text: 'x'.repeat(400), chunk: 4, gap: 30 }]; const ac = new AbortController(); setTimeout(() => ac.abort(), 150); const t0 = Date.now();
  await assert.rejects(brain().completeStream([{ role: 'user', content: 'hi' }], { signal: ac.signal, onDelta() {} }), /Cancelled/); assert.ok(Date.now() - t0 < 1200); await until(() => closedSockets >= 1, 100);
});
test('offline engine streams too; a replaced complete() (wrapper/test double) is honoured', async () => {
  reset(); const o = await stream(); assert.equal(o.r.provider, 'XOFT Offline'); assert.ok(o.deltas.length > 3); assert.equal(o.deltas.map((x) => x.d).join(''), o.r.text);
  const orig = brain().complete; brain().complete = async () => ({ text: 'wrapped', provider: 'W', model: 'm' }); try { const w = await stream(); assert.equal(w.r.text, 'wrapped'); assert.deepEqual(w.deltas.map((x) => x.d), ['wrapped']); } finally { delete brain().complete; assert.equal(brain().complete, orig); }
});

async function chat(message, extra = {}) {
  const t0 = Date.now(), r = await fetch(base + '/api/chat', { method: 'POST', headers: { 'content-type': 'application/json', 'x-requested-with': 'xoft', cookie }, body: JSON.stringify({ message, ...extra }) });
  const ev = []; let buf = ''; for await (const c of r.body) { buf += Buffer.from(c).toString(); let i; while ((i = buf.indexOf('\n\n')) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 2); if (line.startsWith('data:')) ev.push({ ...JSON.parse(line.slice(5)), at: Date.now() - t0 }); } }
  return { ev, tokens: ev.filter((e) => e.type === 'token'), text: ev.filter((e) => e.type === 'token').map((e) => e.text).join('') };
}
test('chat endpoint streams tokens live and reports first-token latency', async () => {
  reset(); addOpenai(); plan.openai = [{ text: 'The quick brown fox jumps over the lazy dog.', chunk: 6, gap: 60 }]; const c = await chat('say something');
  assert.equal(c.text, 'The quick brown fox jumps over the lazy dog.'); assert.ok(c.tokens.length >= 6); assert.ok(c.tokens.at(-1).at - c.tokens[0].at >= 200, 'tokens were spread over time, not sent at the end');
  const done = c.ev.find((e) => e.type === 'done'); assert.ok(done.metrics.firstDeltaMs > 0 && done.metrics.firstDeltaMs < done.metrics.totalMs);
});
test('a tool-call reply is never shown to the user; only the final answer streams', async () => {
  reset(); addOpenai(); plan.openai = [{ text: 'TOOL: {"name":"math.calc","args":{"expression":"6*7"}}', chunk: 5, gap: 10 }, { text: 'The answer is 42.', chunk: 5, gap: 10 }]; const c = await chat('what is six times seven');
  assert.equal(c.text, 'The answer is 42.'); assert.equal(c.tokens.some((t) => /TOOL/.test(t.text)), false); assert.ok(c.ev.some((e) => e.type === 'step' && e.step.type === 'tool' && e.step.name === 'math.calc'));
});
test('prose that merely starts with "T" is streamed immediately, not held back as a possible tool call', async () => { reset(); addOpenai(); plan.openai = [{ text: 'Totally fine answer here.', chunk: 3, gap: 30 }]; const c = await chat('hello'); assert.equal(c.text, 'Totally fine answer here.'); assert.ok(c.tokens[0].at < c.tokens.at(-1).at - 100); });
test('a dropped model connection shows the partial answer plus a clear note', async () => { reset(); addOpenai(); plan.openai = [{ text: 'Half of an answer that never finishes', chunk: 6, gap: 15, mode: 'cut' }]; const c = await chat('hi'); assert.match(c.text, /^Half of/); assert.match(c.text, /\[The model connection dropped before the answer finished\.\]$/); });
test('cancelling a streaming task stops it promptly and closes the provider connection', async () => {
  reset(); addOpenai(); plan.openai = [{ text: 'y'.repeat(600), chunk: 4, gap: 40 }]; const { id } = await call('POST', '/api/tasks', { input: 'tell me a very long story' }); await sleep(300);
  await call('POST', `/api/tasks/${id}/cancel`); const t = await until(async () => { const x = await call('GET', '/api/tasks/' + id); return ['cancelled', 'failed', 'done'].includes(x.status) && x; }, 100); assert.equal(t.status, 'cancelled'); await until(() => closedSockets >= 1, 100);
});

function connect() {
  const ws = new WebSocket(`ws://127.0.0.1:${app.address().port}/ws/voice`, { headers: { authorization: 'Bearer ' + token } }), ev = [], bins = [];
  ws.on('message', (d, isBin) => (isBin ? bins.push({ b: Buffer.from(d), at: Date.now() }) : ev.push({ ...JSON.parse(d.toString()), at: Date.now() })));
  return { ws, ev, bins, open: new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); }), send: (o) => ws.send(JSON.stringify(o)), wait: (type, from = 0) => until(() => ev.slice(from).find((e) => e.type === type)), close: () => ws.close() };
}
const REPLY = 'First sentence is short. Second sentence follows right after. Third one ends it.';
test('voice streaming: sentences are announced and synthesized while the model is still writing', async () => {
  reset(); addOpenai(); plan.openai = [{ text: REPLY, chunk: 6, gap: 90 }];
  assert.equal((await fetch(base + '/api/integrations', { method: 'POST', headers: { 'content-type': 'application/json', 'x-requested-with': 'xoft', cookie }, body: JSON.stringify({ type: 'tts_openai', config: { baseUrl: `http://127.0.0.1:${servers.find((s) => s.kind === 'tts').address().port}/v1` } }) })).status, 200);
  const c = connect(); await c.open; c.send({ type: 'start', wake: false, streaming: true }); const ready = await c.wait('ready'); assert.equal(ready.streaming, true); assert.equal(ready.tts, true);
  c.send({ type: 'text', text: 'tell me three things' }); const reply = await c.wait('reply'); await c.wait('done');
  const sentences = c.ev.filter((e) => e.type === 'sentence'); assert.deepEqual(sentences.map((s) => s.text), ['First sentence is short.', 'Second sentence follows right after.', 'Third one ends it.']); assert.deepEqual(sentences.map((s) => s.index), [0, 1, 2]);
  assert.ok(c.ev.filter((e) => e.type === 'reply_delta').length >= 8); assert.equal(c.ev.filter((e) => e.type === 'reply_delta').map((e) => e.text).join(''), REPLY); assert.equal(reply.text, REPLY);
  const starts = c.ev.filter((e) => e.type === 'audio_start'); assert.deepEqual(starts.map((s) => s.segment), [0, 1, 2]); assert.equal(c.ev.filter((e) => e.type === 'audio_end').length, 3);
  assert.ok(starts[0].at < reply.at - 300, `first audio (${starts[0].at - c.ev[0].at}ms) must arrive well before the reply finished (${reply.at - c.ev[0].at}ms)`);
  assert.equal(Buffer.concat(c.bins.map((x) => x.b)).toString(), sentences.map((s) => 'FAKEMP3-' + s.text).join('')); assert.deepEqual(ttsCalls.map((x) => x.input), sentences.map((s) => s.text)); c.close();
});
test('voice streaming without a TTS service: sentences arrive for on-device speech, done reports tts:false', async () => {
  for (const i of (await call('GET', '/api/integrations')).items.filter((x) => x.kind === 'tts')) await call('DELETE', '/api/integrations/' + i.id);
  reset(); addOpenai(); plan.openai = [{ text: REPLY, chunk: 10, gap: 20 }]; const c = connect(); await c.open; c.send({ type: 'start', wake: false, streaming: true }); await c.wait('ready'); c.send({ type: 'text', text: 'go' }); const d = await c.wait('done');
  assert.equal(d.tts, false); assert.equal(c.ev.filter((e) => e.type === 'sentence').length, 3); assert.equal(c.ev.some((e) => e.type === 'audio_start'), false); assert.equal(c.bins.length, 0); c.close();
});
test('voice streaming: an error text with no deltas is still spoken sentence by sentence; offline replies work', async () => {
  reset(); const c = connect(); await c.open; c.send({ type: 'start', wake: false, streaming: true }); await c.wait('ready'); c.send({ type: 'text', text: 'calculate 2+2' }); await c.wait('done');
  assert.deepEqual(c.ev.filter((e) => e.type === 'sentence').map((e) => e.text), ['Result of math.calc:', '4']); assert.match(c.ev.find((e) => e.type === 'reply').text, /4/); c.close();
});
test('voice streaming: speaking over a reply cancels the rest of it; its later sentences never reach the phone', async () => {
  await call('POST', '/api/integrations', { type: 'tts_openai', config: { baseUrl: `http://127.0.0.1:${servers.find((s) => s.kind === 'tts').address().port}/v1` } });
  reset(); addOpenai(); plan.openai = [{ text: 'Alpha one is here. Beta two comes next. Gamma three is last. Delta four never plays.', chunk: 6, gap: 150 }, { text: 'Fresh answer.', chunk: 20, gap: 1 }];
  const c = connect(); await c.open; c.send({ type: 'start', wake: false, streaming: true }); await c.wait('ready'); c.send({ type: 'text', text: 'long one' }); await c.wait('audio_start'); const m = c.ev.length;
  c.send({ type: 'text', text: 'never mind' }); await c.wait('interrupt', m); await until(() => c.ev.slice(m).some((e) => e.type === 'reply' && e.text === 'Fresh answer.')); await sleep(1500);
  const spoken = Buffer.concat(c.bins.map((x) => x.b)).toString(); assert.match(spoken, /Alpha one is here\./); assert.match(spoken, /Fresh answer\./); assert.doesNotMatch(spoken, /Delta four|Gamma three/); c.close();
});
