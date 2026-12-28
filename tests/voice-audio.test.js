import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import http from 'node:http';
import WebSocket from 'ws';
import { createApp, listen } from '../src/server.js';
import { VAD, wav, wakeCheck, rms } from '../src/speech.js';

const SR = 16000;
const tone = (hz, ms, amp = 0.3) => { const n = SR * ms / 1000, b = Buffer.alloc(n * 2); for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin(2 * Math.PI * hz * i / SR) * amp * 32767), i * 2); return b; };
const quiet = (ms, amp = 0.003) => { const n = SR * ms / 1000, b = Buffer.alloc(n * 2); let seed = 7; for (let i = 0; i < n; i++) { seed = (seed * 1103515245 + 12345) & 0x7fffffff; b.writeInt16LE(Math.round(((seed / 0x7fffffff) - 0.5) * 2 * amp * 32767), i * 2); } return b; };
const PHRASE = (hz) => (hz < 600 ? 'Xoft, what time is it?' : hz < 770 ? 'Hey Xoft' : 'hello there my friend');
let sttHits = [], ttsDelay = 0, ttsCalls = 0, sttFail = false;
let stt, tts, dir, ctx, app, port, base, cookie = '', deviceToken, uid;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, n = 400) => { for (let i = 0; i < n; i++) { const v = await fn(); if (v) return v; await sleep(20); } throw new Error('timeout'); };

before(async () => {
  stt = http.createServer((req, res) => { const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => {
    const body = Buffer.concat(c), s = body.toString('latin1'), at = body.indexOf('RIFF'); sttHits.push({ auth: req.headers.authorization, model: /name="model"\r\n\r\n([^\r]+)/.exec(s)?.[1], language: /name="language"\r\n\r\n([^\r]+)/.exec(s)?.[1], path: req.url });
    if (sttFail) { res.statusCode = 500; return res.end('boom'); }
    let first = 0; for (let i = at + 44; i + 1 < body.length; i += 2) if (Math.abs(body.readInt16LE(i)) > 5000) { first = i; break; } const pcm = body.subarray(first + 800, first + 800 + 6400); let z = 0, prev = 0; for (let i = 0; i < pcm.length / 2; i++) { const v = pcm.readInt16LE(i * 2); if ((v >= 0) !== (prev >= 0)) z++; prev = v; } const hz = z / 2 / (pcm.length / 2 / SR);
    res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ text: hz > 100 ? PHRASE(hz) : '' })); }); });
  tts = http.createServer((req, res) => { let b = ''; req.on('data', (d) => { b += d; }); req.on('end', async () => { ttsCalls++; await sleep(ttsDelay); res.setHeader('content-type', 'audio/mpeg'); res.end(Buffer.from('FAKEMP3-' + JSON.parse(b).input)); }); });
  for (const s of [stt, tts]) await new Promise((r) => s.listen(0, '127.0.0.1', r));
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xv-')); ctx = createApp({ dataDir: dir, env: { XOFT_RATE_LIMIT: '1000000', XOFT_BROWSER_ENGINE: 'text' } });
  const l = await listen(ctx.app, { PORT: '0', HOST: '127.0.0.1' }); ctx.attach(l.server); app = l.server; port = l.port; base = `http://127.0.0.1:${port}`;
});
after(async () => { for (const s of [stt, tts, app]) { s.closeAllConnections?.(); s.close(); } await ctx.close(); });
const call = async (m, u, b, raw) => { const r = await fetch(base + u, { method: m, headers: { 'content-type': raw ? raw.type : 'application/json', 'x-requested-with': 'xoft', ...(cookie && { cookie }) }, body: raw ? raw.body : b && JSON.stringify(b) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; const t = await r.text(); try { return { status: r.status, json: JSON.parse(t) }; } catch { return { status: r.status, json: t }; } };

function connect(headers = {}, query = '') {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/voice${query}`, { headers }), ev = [], bins = [];
  ws.on('message', (d, isBin) => (isBin ? bins.push(Buffer.from(d)) : ev.push(JSON.parse(d.toString()))));
  const api = { ws, ev, bins, open: new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); ws.once('unexpected-response', (q, r) => rej(Object.assign(new Error('HTTP ' + r.statusCode), { status: r.statusCode }))); }),
    send: (o) => ws.send(JSON.stringify(o)), audio: async (...parts) => { const b = Buffer.concat(parts); for (let i = 0; i < b.length; i += 3200) ws.send(b.subarray(i, i + 3200)); },
    wait: (type, from = 0) => until(() => ev.slice(from).find((e) => e.type === type)), types: () => ev.map((e) => e.type), close: () => ws.close() };
  return api;
}
const say = (c, hz) => c.audio(quiet(300), tone(hz, 900), quiet(1000));

test('VAD: finds speech, ignores clicks and quiet noise, adapts to the noise floor', () => {
  const run = (...parts) => { const v = new VAD(); const out = []; const b = Buffer.concat(parts); for (let i = 0; i < b.length; i += 640) out.push(...v.feed(b.subarray(i, i + 640))); return out; };
  const e = run(quiet(500), tone(440, 800), quiet(1000)); assert.deepEqual(e.map((x) => x.type), ['speech_start', 'speech_end']); assert.ok(e[1].pcm.length > 800 * 32 && e[1].pcm.length < 2200 * 32);
  assert.equal(run(quiet(2000, 0.008)).length, 0, 'background hiss must not trigger'); assert.equal(run(quiet(300), tone(440, 60), quiet(1200)).length, 0, 'a 60 ms click is not speech');
  assert.equal(run(quiet(1000, 0.02), tone(440, 800, 0.4), quiet(1000, 0.02)).length, 2, 'speech over steady noise is still detected'); assert.ok(rms(tone(440, 100)) > 0.2);
  const v = new VAD(); v.feed(Buffer.concat([quiet(200), tone(440, 400)])); assert.equal(v.flush().type, 'speech_end'); assert.equal(v.flush(), null);
});
test('VAD: very long speech is cut into utterances at the maximum length', () => { const v = new VAD({ maxUtteranceMs: 2000 }); const out = v.feed(Buffer.concat([quiet(200), tone(440, 5000)])); assert.ok(out.filter((x) => x.type === 'speech_end').length >= 1); });
test('wav() writes a valid header', () => { const w = wav(Buffer.alloc(3200)); assert.equal(w.subarray(0, 4).toString(), 'RIFF'); assert.equal(w.subarray(8, 12).toString(), 'WAVE'); assert.equal(w.readUInt32LE(24), 16000); assert.equal(w.readUInt32LE(40), 3200); assert.equal(w.length, 3244); });
test('wake word: prefixes, punctuation, fuzzy long words, aliases; no mid-sentence matches', () => {
  assert.deepEqual(wakeCheck('Hey Xoft, what time is it?', 'xoft'), { hit: true, rest: 'what time is it' }); assert.equal(wakeCheck('xoft', 'xoft').rest, ''); assert.equal(wakeCheck('OK XOFT open the file', 'xoft').hit, true);
  assert.equal(wakeCheck('what is the xoft price', 'xoft').hit, false); assert.equal(wakeCheck('soft music please', 'xoft').hit, false); assert.equal(wakeCheck('soft music please', 'xoft', ['soft']).hit, true);
  assert.equal(wakeCheck('computar what is this', 'computer').hit, true); assert.equal(wakeCheck('', 'xoft').hit, false);
});

test('setup + services', async () => {
  await call('POST', '/api/auth/setup', { username: 'o', password: 'correct-horse-9' }); uid = ctx.store.data.users[0].id; deviceToken = (await call('POST', '/api/devices', { name: 'Pixel' })).json.token;
  assert.equal((await call('POST', '/api/integrations', { type: 'stt_openai', config: { baseUrl: `http://127.0.0.1:${stt.address().port}/v1`, apiKey: 'stt-secret', model: 'whisper-test' } })).status, 200);
  assert.equal((await call('POST', '/api/integrations', { type: 'tts_openai', config: { baseUrl: `http://127.0.0.1:${tts.address().port}/v1`, voice: 'nova' } })).status, 200);
  const items = (await call('GET', '/api/integrations')).json.items; for (const i of items.filter((x) => ['stt', 'tts'].includes(x.kind))) assert.equal((await call('POST', `/api/integrations/${i.id}/test`)).json.ok, true);
  assert.equal(JSON.stringify(items).includes('stt-secret'), false); ctx.store.flush(); assert.equal(fs.readFileSync(path.join(dir, 'xoft-db.json'), 'utf8').includes('stt-secret'), false);
});
test('WebSocket requires a valid device token or dashboard session (and same-origin for cookies)', async () => {
  await assert.rejects(connect().open, /401/); await assert.rejects(connect({ authorization: 'Bearer nope' }).open, /401/); await assert.rejects(connect({ cookie, origin: 'http://evil.example' }).open, /401/);
  const a = connect({ authorization: 'Bearer ' + deviceToken }); await a.open; a.close(); const b = connect({ cookie, origin: base }); await b.open; b.close(); const c = connect({}, '?token=' + deviceToken); await c.open; c.close();
});
test('streamed speech: VAD -> transcription -> agent -> synthesized audio, in order', async () => {
  const c = connect({ authorization: 'Bearer ' + deviceToken }); await c.open; c.send({ type: 'start', sampleRate: 16000, wake: false });
  const ready = await c.wait('ready'); assert.equal(ready.stt, true); assert.equal(ready.tts, true); sttHits = [];
  await say(c, 440); const reply = await c.wait('reply'); await c.wait('done');
  assert.deepEqual(c.types().filter((t) => ['vad', 'transcript', 'thinking', 'reply', 'speaking', 'audio_start', 'audio_end', 'done'].includes(t)), ['vad', 'vad', 'transcript', 'thinking', 'reply', 'speaking', 'audio_start', 'audio_end', 'done']);
  assert.equal(c.ev.find((e) => e.type === 'transcript').text, 'Xoft, what time is it?'); assert.match(reply.text, /time\.now|Result of time/); assert.equal(Buffer.concat(c.bins).toString(), 'FAKEMP3-' + reply.text.slice(0, 1500)); assert.equal(c.ev.find((e) => e.type === 'audio_start').mime, 'audio/mpeg');
  assert.equal(sttHits[0].auth, 'Bearer stt-secret'); assert.equal(sttHits[0].model, 'whisper-test'); assert.equal(sttHits[0].language, 'en'); c.close();
});
test('wake word gating: ignored without it; "xoft <command>" runs; bare wake word opens a follow-up window', async () => {
  const c = connect({ authorization: 'Bearer ' + deviceToken }); await c.open; c.send({ type: 'start', wake: true, language: 'ig' }); await c.wait('ready'); sttHits = [];
  await say(c, 880); await c.wait('ignored'); assert.equal(c.ev.find((e) => e.type === 'ignored').reason, 'no wake word'); assert.equal(c.types().includes('reply'), false); assert.equal(sttHits[0].language, undefined, 'no language hint for Igbo');
  let m = c.ev.length; await say(c, 440); await c.wait('wake', m); const r = await c.wait('reply', m); assert.match(r.text, /time/i);
  await c.wait('done', m); m = c.ev.length; await say(c, 660); await c.wait('listening', m); m = c.ev.length; await say(c, 880); const r2 = await c.wait('reply', m); assert.ok(r2.text.length > 5, 'follow-up needs no wake word'); c.close();
});
test('barge-in: speaking over the assistant cancels the old reply, and its audio is never delivered', async () => {
  ttsDelay = 900; const c = connect({ authorization: 'Bearer ' + deviceToken }); await c.open; c.send({ type: 'start', wake: false }); await c.wait('ready');
  await say(c, 440); await c.wait('speaking'); assert.equal(c.bins.length, 0); await say(c, 880); await c.wait('interrupt'); await c.wait('cancelled');
  const m = c.ev.findIndex((e) => e.type === 'interrupt'); await until(() => c.ev.slice(m).some((e) => e.type === 'transcript' && /hello there/.test(e.text))); await c.wait('audio_end', m);
  const spoken = Buffer.concat(c.bins).toString(); assert.match(spoken, /^FAKEMP3-/); assert.doesNotMatch(spoken, /time\.now|Result of time/, 'the cancelled answer must never be spoken'); assert.equal(c.ev.filter((e) => e.type === 'audio_start').length, 1); ttsDelay = 0; c.close();
});
test('cancel message stops a reply that is being spoken', async () => {
  ttsDelay = 700; const c = connect({ authorization: 'Bearer ' + deviceToken }); await c.open; c.send({ type: 'start', wake: false }); await c.wait('ready'); await say(c, 440); await c.wait('speaking'); c.send({ type: 'cancel' }); await c.wait('cancelled'); await sleep(1200);
  assert.equal(c.types().includes('audio_start'), false); ttsDelay = 0; c.close();
});
test('text path (on-device recognition): no STT needed, runs the agent, and synthesizes if TTS exists', async () => {
  const c = connect({ authorization: 'Bearer ' + deviceToken }); await c.open; c.send({ type: 'start', wake: false }); await c.wait('ready'); c.send({ type: 'text', text: 'calculate 6*7' }); const r = await c.wait('reply'); assert.match(r.text, /42/); await c.wait('audio_end'); c.close();
});
test('errors are reported, not fatal: bad JSON, unknown type, audio before start, STT outage', async () => {
  const c = connect({ authorization: 'Bearer ' + deviceToken }); await c.open; c.ws.send('{oops'); await c.wait('error'); c.send({ type: 'text', text: 'x' }); await sleep(100); assert.match(c.ev.at(-1).error, /start/); c.send({ type: 'start' }); await c.wait('ready'); c.send({ type: 'bogus' }); await until(() => c.ev.some((e) => e.error === 'Unknown message type'));
  sttFail = true; const m = c.ev.length; await say(c, 440); const er = await c.wait('error', m); assert.match(er.error, /Transcription failed: Speech service HTTP 500/); sttFail = false; c.send({ type: 'text', text: 'calculate 1+1' }); assert.match((await c.wait('reply', m)).text, /2/); c.close();
});
test('oversized frames close the socket (DoS guard)', async () => { const c = connect({ authorization: 'Bearer ' + deviceToken }); await c.open; c.send({ type: 'start' }); await c.wait('ready'); const closed = new Promise((r) => c.ws.once('close', (code) => r(code))); c.ws.send(Buffer.alloc(300 * 1024)); assert.equal(await closed, 1009); });
test('HTTP audio endpoint: transcript, reply and audio; wake gating; errors', async () => {
  const body = wav(Buffer.concat([quiet(300), tone(440, 900), quiet(300)])), post = (q = '') => call('POST', '/api/voice/audio' + q, null, { type: 'audio/wav', body });
  const r = await post(); assert.equal(r.status, 200); assert.equal(r.json.transcript, 'Xoft, what time is it?'); assert.match(r.json.reply, /time/i); assert.equal(Buffer.from(r.json.audio.base64, 'base64').toString(), 'FAKEMP3-' + r.json.reply.slice(0, 1500));
  const nowake = await call('POST', '/api/voice/audio?wake=true', null, { type: 'audio/wav', body: wav(Buffer.concat([quiet(300), tone(880, 900), quiet(300)])) }); assert.equal(nowake.json.ignored, 'no wake word'); assert.equal(nowake.json.reply, null);
  assert.equal((await call('POST', '/api/voice/audio', null, { type: 'audio/wav', body: Buffer.alloc(0) })).status, 400);
  sttFail = true; assert.equal((await post()).status, 502); sttFail = false;
});
test('without STT/TTS configured: audio is refused with a clear message; text still works and reports tts:false', async () => {
  for (const i of (await call('GET', '/api/integrations')).json.items) await call('DELETE', '/api/integrations/' + i.id);
  const r = await call('POST', '/api/voice/audio', null, { type: 'audio/wav', body: wav(tone(440, 500)) }); assert.equal(r.status, 400); assert.match(r.json.error, /No speech-to-text/);
  const c = connect({ authorization: 'Bearer ' + deviceToken }); await c.open; c.send({ type: 'start', wake: false }); const rd = await c.wait('ready'); assert.equal(rd.stt, false); assert.equal(rd.tts, false);
  c.send({ type: 'text', text: 'calculate 2+2' }); assert.match((await c.wait('reply')).text, /4/); assert.equal((await c.wait('done')).tts, false); await say(c, 440); assert.match((await c.wait('error')).error, /No speech-to-text/); c.close();
});
test('voice settings validate wake word aliases and follow-up window', async () => {
  assert.equal((await call('PUT', '/api/ui', { voice: { wakeWord: 'jarvis', wakeAliases: ['jarvus'], wake: true, followUpSeconds: 999 } })).status, 200); const v = (await call('GET', '/api/ui')).json.ui.voice; assert.deepEqual([v.wakeWord, v.wakeAliases, v.wake, v.followUpSeconds], ['jarvis', ['jarvus'], true, 120]);
  assert.equal((await call('PUT', '/api/ui', { voice: { language: 'fr' } })).status, 400);
});
