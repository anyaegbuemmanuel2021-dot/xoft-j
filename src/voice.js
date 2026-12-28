// Server side of the voice assistant. The phone (Android AudioRecord) streams PCM16 over a WebSocket or posts audio / text;
// XOFT does VAD, wake word, transcription (optional: the app may send text from on-device recognition), the agent run,
// optional speech synthesis, barge-in and cancellation.
import { WebSocketServer } from 'ws';
import { VAD, wav, transcribe, synthesize, wakeCheck, SentenceSplitter } from './speech.js';
import { sha256 } from './security.js';
import { uid } from './store.js';

const MAX_AUDIO_MS = 10 * 60 * 1000;
export function createVoice({ store, integrations, orch, getUi, runChat, audit, env }) {
  const sessions = new Map();
  const cfgOf = (userId, kind) => { const i = integrations.of(userId, [kind])[0]; return i ? { type: i.type, c: integrations.cfg(i) } : null; };
  const make = (userId, o = {}) => ({ id: uid('v_'), userId, state: 'idle', taskId: null, gen: 0, interrupted: 0, last: Date.now(), activeUntil: 0, wake: o.wake, conversationId: o.conversationId || null, language: o.language, ...o });
  function prune() { for (const [k, v] of sessions) if (Date.now() - v.last > 3600e3) sessions.delete(k); }
  function interrupt(s, reason = 'interrupt') { const live = s.taskId && orch.running.has(s.taskId); if (live) orch.cancel(s.userId, s.taskId); s.gen++; if (live || s.state === 'speaking' || s.state === 'thinking') s.interrupted++; return live; }

  // transcript -> wake gating -> agent -> (optional) TTS. `emit` receives JSON events; `sendAudio` receives Buffers.
  async function handleText(s, text, emit, sendAudio) {
    const ui = getUi(s.userId), v = ui.voice, gen = ++s.gen; s.last = Date.now(); text = String(text || '').trim();
    if (!text) { emit({ type: 'ignored', reason: 'no speech' }); return; }
    emit({ type: 'transcript', text, final: true });
    if (s.wake ?? v.wake) {
      const w = wakeCheck(text, v.wakeWord, v.wakeAliases || []), open = Date.now() <= s.activeUntil; // inside the follow-up window no wake word is needed, but one is still stripped
      if (!w.hit && !open) { emit({ type: 'ignored', reason: 'no wake word' }); return; }
      if (w.hit) { emit({ type: 'wake', word: v.wakeWord }); text = w.rest; if (!text) { s.activeUntil = Date.now() + (v.followUpSeconds ?? 20) * 1000; emit({ type: 'listening' }); return; } }
    }
    s.state = 'thinking'; emit({ type: 'thinking' }); let mine = null;
    const streaming = !!s.streaming, tts = cfgOf(s.userId, 'tts'), split = new SentenceSplitter(); let idx = 0, chain = Promise.resolve(), speaking = false;
    // streaming mode: every finished sentence is announced and (with a TTS service) synthesized right away, in order, while the model is still writing
    const sentence = (text) => {
      const i = idx++; emit({ type: 'sentence', text, index: i }); if (!tts) return;
      const synth = synthesize(tts.c, text, { speed: v.speed }).catch((e) => ({ error: e }));
      chain = chain.then(async () => {
        const a = await synth; if (gen !== s.gen) return;
        if (a.error) { emit({ type: 'error', error: 'Speech synthesis failed: ' + a.error.message, replyText: text }); return; }
        if (!speaking) { speaking = true; s.state = 'speaking'; emit({ type: 'speaking' }); }
        emit({ type: 'audio_start', mime: a.mime, bytes: a.audio.length, segment: i });
        for (let o = 0; o < a.audio.length; o += 32768) { if (gen !== s.gen) return; sendAudio(a.audio.subarray(o, o + 32768)); }
        emit({ type: 'audio_end', segment: i });
      });
    };
    const req = { user: { id: s.userId }, body: { message: text, conversationId: s.conversationId } };
    let out; try { out = await runChat(req, { onEvent: (e) => { if (e.type === 'meta') { mine = e.taskId; s.taskId = mine; s.conversationId = e.conversationId; } else if (streaming && e.type === 'delta' && gen === s.gen) { emit({ type: 'reply_delta', text: e.text }); for (const sn of split.push(e.text)) sentence(sn); } }, interactive: false, voice: { lang: s.language || v.language } }); } catch (e) { s.state = 'idle'; emit({ type: 'error', error: e.message }); return; }
    if (s.taskId === mine) s.taskId = null;
    if (gen !== s.gen) { emit({ type: 'cancelled' }); return; }
    s.activeUntil = Date.now() + (v.followUpSeconds ?? 20) * 1000;
    if (streaming) {
      if (idx === 0 && !split.buf) for (const sn of split.push(out.r.text + '\n')) sentence(sn); // nothing was streamed (an error message, for instance): speak the final text
      for (const sn of split.flush()) sentence(sn);
      emit({ type: 'reply', text: out.r.text, conversationId: out.c.id, language: s.language || v.language, speed: v.speed });
      await chain; if (gen !== s.gen) { emit({ type: 'cancelled' }); return; }
      s.state = 'idle'; emit({ type: 'done', tts: !!tts }); return;
    }
    emit({ type: 'reply', text: out.r.text, conversationId: out.c.id, language: s.language || v.language, speed: v.speed });
    if (!tts) { s.state = 'idle'; emit({ type: 'done', tts: false }); return; }
    s.state = 'speaking'; emit({ type: 'speaking' });
    try { const a = await synthesize(tts.c, out.r.text, { speed: v.speed }); if (gen !== s.gen) { emit({ type: 'cancelled' }); return; } emit({ type: 'audio_start', mime: a.mime, bytes: a.audio.length }); for (let i = 0; i < a.audio.length; i += 32768) { if (gen !== s.gen) { emit({ type: 'cancelled' }); return; } sendAudio(a.audio.subarray(i, i + 32768)); } emit({ type: 'audio_end' }); }
    catch (e) { emit({ type: 'error', error: 'Speech synthesis failed: ' + e.message, replyText: out.r.text }); }
    if (gen === s.gen) { s.state = 'idle'; emit({ type: 'done', tts: true }); }
  }
  async function handleAudio(s, audio, emit, sendAudio, opts = {}) {
    const stt = cfgOf(s.userId, 'stt'); if (!stt) { emit({ type: 'error', error: 'No speech-to-text service is configured. Add one under Integrations, or send text from on-device recognition.' }); return; }
    s.state = 'transcribing'; emit({ type: 'transcribing' }); let text;
    try { text = await transcribe(stt.type, stt.c, audio, { language: s.language || getUi(s.userId).voice.language, ...opts }); } catch (e) { s.state = 'idle'; emit({ type: 'error', error: 'Transcription failed: ' + e.message }); return; }
    return handleText(s, text, emit, sendAudio);
  }

  function authenticate(req) {
    const url = new URL(req.url, 'http://x'), bearer = req.headers.authorization?.match(/^Bearer (\S+)$/)?.[1] || url.searchParams.get('token');
    if (bearer) { const d = store.data.devices.find((x) => x.tokenHash === sha256(bearer)); if (d) { d.lastSeen = Date.now(); return store.data.users.find((u) => u.id === d.userId) || null; } return null; }
    const sid = (req.headers.cookie || '').split(';').map((c) => c.trim().split('=')).find((x) => x[0] === 'xoft_sid')?.[1]; const sess = sid && store.data.sessions.find((x) => x.tokenHash === sha256(sid) && x.expires > Date.now());
    if (!sess) return null; const origin = req.headers.origin; if (origin && new URL(origin).host !== req.headers.host) return null; // cross-site WebSocket hijacking guard
    return store.data.users.find((u) => u.id === sess.userId) || null;
  }
  function attach(server) {
    const wss = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 }); const alive = new WeakSet(); wss.on('error', () => {});
    server.on('upgrade', (req, socket, head) => {
      if (new URL(req.url, 'http://x').pathname !== '/ws/voice') { socket.destroy(); return; }
      const user = authenticate(req); if (!user) { socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n'); socket.destroy(); return; }
      wss.handleUpgrade(req, socket, head, (ws) => { ws.user = user; wss.emit('connection', ws, req); });
    });
    const hb = setInterval(() => { for (const ws of wss.clients) { if (!alive.has(ws)) { ws.terminate(); continue; } alive.delete(ws); ws.ping(); } }, 30000); hb.unref(); wss.on('close', () => clearInterval(hb));
    wss.on('connection', (ws) => {
      ws.on('error', () => { /* oversized frames, resets, bad frames: the 'close' handler cleans up; never crash the server */ }); alive.add(ws); ws.on('pong', () => alive.add(ws)); const send = (o) => ws.readyState === 1 && ws.send(JSON.stringify(o)), sendBin = (b) => ws.readyState === 1 && ws.send(b, { binary: true });
      let s = make(ws.user.id), vad = new VAD(), started = false, received = 0, busy = Promise.resolve(); sessions.set(s.id, s);
      const run = (fn) => { busy = busy.then(fn).catch((e) => send({ type: 'error', error: e.message })); };
      ws.on('message', (data, isBinary) => {
        s.last = Date.now();
        if (!isBinary) {
          let m; try { m = JSON.parse(data.toString()); } catch { return send({ type: 'error', error: 'Invalid JSON message' }); }
          if (m.type === 'start') { const ui = getUi(ws.user.id); s.language = ['en', 'pcm', 'ig'].includes(m.language) ? m.language : ui.voice.language; s.wake = m.wake ?? ui.voice.wake; s.conversationId = m.conversationId || null; s.streaming = !!m.streaming; const sr = [8000, 16000, 24000, 48000].includes(m.sampleRate) ? m.sampleRate : 16000; s.sampleRate = sr; vad = new VAD({ sampleRate: sr }); started = true; return send({ type: 'ready', sessionId: s.id, sampleRate: sr, wake: !!s.wake, streaming: !!s.streaming, language: s.language, stt: !!cfgOf(s.userId, 'stt'), tts: !!cfgOf(s.userId, 'tts') }); }
          if (!started) return send({ type: 'error', error: 'Send {"type":"start"} first' });
          if (m.type === 'cancel') { interrupt(s); s.state = 'idle'; return send({ type: 'cancelled' }); }
          if (m.type === 'end') { const e = vad.flush(); if (e) run(() => handleAudio(s, wav(e.pcm, s.sampleRate), send, sendBin)); return; }
          if (m.type === 'text' || m.type === 'transcript') { if (interrupt(s)) send({ type: 'interrupt' }); return run(() => handleText(s, String(m.text || '').slice(0, 2000), send, sendBin)); }
          return send({ type: 'error', error: 'Unknown message type' });
        }
        if (!started) return send({ type: 'error', error: 'Send {"type":"start"} first' });
        received += data.length; if (received / 2 / s.sampleRate * 1000 > MAX_AUDIO_MS) { send({ type: 'error', error: 'Audio session limit reached (10 minutes). Reconnect.' }); return ws.close(); }
        for (const e of vad.feed(data)) {
          if (e.type === 'speech_start') { if (['thinking', 'speaking', 'transcribing'].includes(s.state) && s.state !== 'transcribing') { interrupt(s); send({ type: 'interrupt' }); } send({ type: 'vad', state: 'speech' }); }
          else { send({ type: 'vad', state: 'silence' }); run(() => handleAudio(s, wav(e.pcm, s.sampleRate), send, sendBin)); }
        }
      });
      ws.on('close', () => { interrupt(s); sessions.delete(s.id); });
    });
    return wss;
  }
  return { sessions, make, prune, interrupt, handleText, handleAudio, attach, cfgOf };
}
