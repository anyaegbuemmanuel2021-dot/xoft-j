// Audio utilities: WAV packing, energy-based voice activity detection, wake-word matching, STT/TTS provider adapters.
const CLAMP = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

export function wav(pcm, sampleRate = 16000) {
  const h = Buffer.alloc(44); h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(sampleRate, 24); h.writeUInt32LE(sampleRate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(pcm.length, 40); return Buffer.concat([h, pcm]);
}
export const rms = (buf) => { let s = 0; const n = buf.length >> 1; for (let i = 0; i < n; i++) { const v = buf.readInt16LE(i * 2) / 32768; s += v * v; } return n ? Math.sqrt(s / n) : 0; };

// PCM16 mono little-endian in, utterances out. Adapts to background noise; keeps a short pre-roll so word onsets are not clipped.
export class VAD {
  constructor({ sampleRate = 16000, frameMs = 20, minSpeechMs = 160, endSilenceMs = 700, maxUtteranceMs = 15000, prerollMs = 200, minLevel = 0.012 } = {}) {
    Object.assign(this, { sampleRate, frameMs, minSpeechMs, endSilenceMs, maxUtteranceMs, prerollMs, minLevel }); this.frameBytes = (sampleRate * frameMs / 1000) * 2; this.reset();
  }
  reset() { this.buf = Buffer.alloc(0); this.floor = 0.004; this.speaking = false; this.run = 0; this.quiet = 0; this.pre = []; this.utt = []; this.bytes = 0; }
  feed(chunk) {
    this.buf = Buffer.concat([this.buf, chunk]); const events = [];
    while (this.buf.length >= this.frameBytes) {
      const f = this.buf.subarray(0, this.frameBytes); this.buf = this.buf.subarray(this.frameBytes); const level = rms(f), thr = Math.max(this.minLevel, this.floor * 3.5), loud = level > thr;
      if (!this.speaking) {
        if (!loud) this.floor = this.floor * 0.97 + level * 0.03;
        this.pre.push(f); if (this.pre.length > this.prerollMs / this.frameMs) this.pre.shift();
        this.run = loud ? this.run + 1 : 0;
        if (this.run * this.frameMs >= this.minSpeechMs) { this.speaking = true; this.utt = [...this.pre]; this.bytes = this.utt.length * this.frameBytes; this.quiet = 0; events.push({ type: 'speech_start' }); }
      } else {
        this.utt.push(f); this.bytes += this.frameBytes; this.quiet = loud ? 0 : this.quiet + 1;
        if (this.quiet * this.frameMs >= this.endSilenceMs || this.bytes / 2 / this.sampleRate * 1000 >= this.maxUtteranceMs) { events.push({ type: 'speech_end', pcm: Buffer.concat(this.utt) }); this.speaking = false; this.run = 0; this.pre = []; this.utt = []; this.bytes = 0; }
      }
    }
    return events;
  }
  flush() { if (this.speaking && this.utt.length) { const pcm = Buffer.concat(this.utt); this.speaking = false; this.utt = []; this.pre = []; this.run = 0; return { type: 'speech_end', pcm }; } return null; }
}

const norm = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
const lev = (a, b) => { const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]); for (let j = 1; j <= b.length; j++) d[0][j] = j; for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); return d[a.length][b.length]; };
// The wake word must appear within the first three words ("hey xoft ...", "ok xoft ..."); short words need an exact match or a configured alias.
export function wakeCheck(transcript, wake = 'xoft', aliases = []) {
  const words = norm(transcript).split(' ').filter(Boolean), targets = [norm(wake), ...aliases.map(norm)].filter(Boolean);
  for (let i = 0; i < Math.min(3, words.length); i++) {
    if (i > 0 && !['hey', 'hi', 'ok', 'okay', 'hello', 'yo', 'oh'].includes(words[i - 1]) && i > 1) continue;
    if (targets.some((t) => words[i] === t || (t.length >= 5 && lev(words[i], t) <= 1))) return { hit: true, rest: words.slice(i + 1).join(' ') };
  }
  return { hit: false, rest: String(transcript).trim() };
}

const lang = (l) => ({ en: 'en' }[l]); // Whisper-style engines: only pass a hint where a language is officially supported
async function http(url, init, ms = 30000) { const r = await fetch(url, { ...init, signal: AbortSignal.timeout(ms) }); if (!r.ok) throw new Error(`Speech service HTTP ${r.status}`); return r; }
export async function transcribe(type, c, audio, { language, mime = 'audio/wav', filename = 'speech.wav' } = {}) {
  if (type === 'stt_openai') {
    const f = new FormData(); f.append('file', new Blob([audio], { type: mime }), filename); f.append('model', c.model || 'whisper-1'); f.append('response_format', 'json'); if (lang(language)) f.append('language', lang(language));
    const j = await (await http(`${c.baseUrl.replace(/\/$/, '')}/audio/transcriptions`, { method: 'POST', headers: c.apiKey ? { authorization: `Bearer ${c.apiKey}` } : {}, body: f })).json(); return String(j.text || '').trim();
  }
  const j = await (await http(`${(c.baseUrl || 'https://generativelanguage.googleapis.com').replace(/\/$/, '')}/v1beta/models/${encodeURIComponent(c.model || 'gemini-2.0-flash')}:generateContent`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': c.apiKey }, body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'Transcribe this audio verbatim. Output only the spoken words. If there is no speech, output nothing.' }, { inlineData: { mimeType: mime, data: Buffer.from(audio).toString('base64') } }] }] }) })).json();
  return String(j.candidates?.[0]?.content?.parts?.map((p) => p.text).join('') || '').trim();
}
export async function synthesize(c, text, { speed = 1 } = {}) {
  const r = await http(`${c.baseUrl.replace(/\/$/, '')}/audio/speech`, { method: 'POST', headers: { 'content-type': 'application/json', ...(c.apiKey ? { authorization: `Bearer ${c.apiKey}` } : {}) }, body: JSON.stringify({ model: c.model || 'tts-1', voice: c.voice || 'alloy', input: String(text).slice(0, 1500), speed: CLAMP(+speed || 1, 0.5, 2), response_format: 'mp3' }) });
  return { audio: Buffer.from(await r.arrayBuffer()), mime: r.headers.get('content-type') || 'audio/mpeg' };
}

/** Cuts a growing reply into speakable sentences (so speech can start before the model has finished). */
export class SentenceSplitter {
  constructor({ maxLen = 160 } = {}) { this.buf = ''; this.maxLen = maxLen; }
  push(t) { this.buf += t; const out = []; for (;;) { const i = this.boundary(); if (i < 0) break; out.push(this.buf.slice(0, i).trim()); this.buf = this.buf.slice(i); } return out.filter(Boolean); }
  flush() { const r = this.buf.trim(); this.buf = ''; return r ? [r] : []; }
  boundary() {
    const s = this.buf;
    for (let i = 0; i < s.length; i++) {
      const c = s[i]; if (c === '\n') return i + 1;
      if ('.!?…'.includes(c)) {
        let j = i + 1; while (j < s.length && '"\')]'.includes(s[j])) j++;
        if (j >= s.length) return -1;                    // the next character decides (3.5 or "time.now" are not sentence ends)
        if (!/\s/.test(s[j])) continue;
        if (c === '.' && /(?:\b(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|vs|etc|approx|No|e\.g|i\.e)|\b[A-Z])$/.test(s.slice(0, i))) continue;
        return j;
      }
    }
    if (s.length > this.maxLen) { const cut = s.lastIndexOf(' ', this.maxLen); if (cut > 40) return cut + 1; }
    return -1;
  }
}
