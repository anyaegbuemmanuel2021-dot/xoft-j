// Android companion: the protocol core runs on a JVM against the REAL server; the Android shell is type-checked against the real
// android.jar (API 34); manifest and Gradle files are validated. Needs `java` + Kotlin (`kotlinc`) + android.jar; skips with a reason otherwise.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import http from 'node:http'; import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { DOMParser } from 'linkedom';
import { createApp, listen } from '../src/server.js';

const ANDROID = path.resolve('android'), CORE = path.join(ANDROID, 'app/src/main/java/ai/xoft/voice');
const which = (c) => { const r = spawnSync(process.platform === 'win32' ? 'where' : 'which', [c], { encoding: 'utf8' }); return r.status === 0 ? r.stdout.split(/\r?\n/)[0] : null; };
const kotlinc = [process.env.KOTLINC, '/tmp/kt/kotlinc/bin/kotlinc', which('kotlinc')].find((p) => p && fs.existsSync(p));
const androidJar = [process.env.ANDROID_JAR, '/tmp/kt/android.jar'].find((p) => p && fs.existsSync(p));
const java = which('java');
const skipJvm = kotlinc && java ? false : 'needs java and kotlinc (set KOTLINC)';
const skipShell = kotlinc && androidJar ? false : 'needs kotlinc and an android.jar (set KOTLINC / ANDROID_JAR)';
const sh = (cmd, args, opts = {}) => new Promise((res) => { const c = spawn(cmd, args, opts); let out = '', err = ''; c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { err += d; }); c.on('close', (status) => res({ status, out, err })); });
const files = (dir) => fs.readdirSync(dir).filter((f) => f.endsWith('.kt')).map((f) => path.join(dir, f));

const SR = 16000; let ttsDelay = 0, jar, dir, ctx, server, stt, tts, wsUrl, token, cookie = '', base, api;
const PHRASE = (hz) => (hz < 600 ? 'Xoft, what time is it?' : 'hello there my friend');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
before(async () => {
  if (skipJvm) return;
  const hash = crypto.createHash('sha1'); for (const f of [...files(path.join(CORE, 'core')), ...files(path.join(ANDROID, 'jvm-test'))]) hash.update(fs.readFileSync(f)); hash.update(kotlinc);
  jar = path.join(os.tmpdir(), `xoft-android-core-${hash.digest('hex').slice(0, 12)}.jar`);
  if (!fs.existsSync(jar)) { const r = await sh(kotlinc, [...files(path.join(CORE, 'core')), ...files(path.join(ANDROID, 'jvm-test')), '-include-runtime', '-d', jar + '.tmp.jar']); assert.equal(r.status, 0, 'kotlin compile failed:\n' + r.err); fs.renameSync(jar + '.tmp.jar', jar); }
  stt = http.createServer((req, res) => { const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => { const body = Buffer.concat(c), at = body.indexOf('RIFF'); let first = 0; for (let i = at + 44; i + 1 < body.length; i += 2) if (Math.abs(body.readInt16LE(i)) > 5000) { first = i; break; } const pcm = body.subarray(first + 800, first + 800 + 6400); let z = 0, prev = 0; for (let i = 0; i < pcm.length / 2; i++) { const v = pcm.readInt16LE(i * 2); if ((v >= 0) !== (prev >= 0)) z++; prev = v; } res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ text: PHRASE(z / 2 / (pcm.length / 2 / SR)) })); }); });
  tts = http.createServer((req, res) => { let b = ''; req.on('data', (d) => { b += d; }); req.on('end', async () => { await sleep(ttsDelay); res.setHeader('content-type', 'audio/mpeg'); res.end(Buffer.from('FAKEMP3-' + JSON.parse(b).input)); }); });
  for (const s of [stt, tts]) await new Promise((r) => s.listen(0, '127.0.0.1', r));
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xand-')); ctx = createApp({ dataDir: dir, env: { XOFT_RATE_LIMIT: '1000000', XOFT_BROWSER_ENGINE: 'text' } });
  const l = await listen(ctx.app, { PORT: '0', HOST: '127.0.0.1' }); ctx.attach(l.server); server = l.server; base = `http://127.0.0.1:${l.port}`; wsUrl = `ws://127.0.0.1:${l.port}/ws/voice`;
  api = async (m, u, b) => { const r = await fetch(base + u, { method: m, headers: { 'content-type': 'application/json', 'x-requested-with': 'xoft', ...(cookie && { cookie }) }, body: b && JSON.stringify(b) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return r.json(); };
  await api('POST', '/api/auth/setup', { username: 'o', password: 'correct-horse-9' }); token = (await api('POST', '/api/devices', { name: 'Emulator' })).token;
  await api('POST', '/api/integrations', { type: 'stt_openai', config: { baseUrl: `http://127.0.0.1:${stt.address().port}/v1` } });
  await api('POST', '/api/integrations', { type: 'tts_openai', config: { baseUrl: `http://127.0.0.1:${tts.address().port}/v1` } });
});
after(async () => { for (const s of [stt, tts, server]) { s?.closeAllConnections?.(); s?.close(); } await ctx?.close(); });
const scenario = async (name, t = token) => { const r = await sh('java', ['-jar', jar, wsUrl, t, name]); return { ...r, pass: (r.out.match(/^PASS /gm) || []).length, fails: r.out.split('\n').filter((l) => l.startsWith('FAIL')) }; };
const expectOk = (r, min) => { assert.deepEqual(r.fails, [], r.out + r.err); assert.equal(r.status, 0, r.out + r.err); assert.ok(r.pass >= min, `expected at least ${min} checks, saw ${r.pass}\n${r.out}`); };

test('Kotlin core unit checks: JSON, events, framing, backoff, address parsing, audio assembly, interrupts', { skip: skipJvm }, async () => expectOk(await scenario('unit'), 25));
test('Kotlin core vs the real server: connect, speak, transcript, reply, whole audio delivered, status flow, text path', { skip: skipJvm }, async () => expectOk(await scenario('basic'), 5));
test('Kotlin core: the on-device voice gate saves bandwidth and the server still understands the speech', { skip: skipJvm }, async () => expectOk(await scenario('gated'), 2));
test('Kotlin core: streaming mode delivers sentences and ordered audio segments from the real server', { skip: skipJvm }, async () => expectOk(await scenario('streaming'), 5));
test('Kotlin core: wake word gating', { skip: skipJvm }, async () => expectOk(await scenario('wake'), 2));
test('Kotlin core: barge-in stops playback and the cancelled answer never plays', { skip: skipJvm }, async () => { ttsDelay = 900; try { expectOk(await scenario('bargein'), 3); } finally { ttsDelay = 0; } });
test('Kotlin core: cancel stops playback immediately', { skip: skipJvm }, async () => { ttsDelay = 700; try { expectOk(await scenario('cancel'), 2); } finally { ttsDelay = 0; } });
test('Kotlin core: a wrong device token is a fatal, clearly worded error', { skip: skipJvm }, async () => expectOk(await scenario('badtoken'), 1));
test('Kotlin core: without server-side TTS the reply is spoken locally (Android TextToSpeech path)', { skip: skipJvm }, async () => {
  for (const i of (await api('GET', '/api/integrations')).items.filter((x) => x.kind === 'tts')) await api('DELETE', '/api/integrations/' + i.id);
  expectOk(await scenario('localtts'), 2);
  expectOk(await scenario('localstream'), 2);
});

test('Android shell (service, capture, playback, settings, UI) type-checks against the real android.jar API 34', { skip: skipShell }, async () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'xshell-')); const r = await sh(kotlinc, ['-classpath', androidJar, ...files(path.join(CORE, 'core')), ...files(CORE), ...files(path.join(ANDROID, 'compile-check/stubs')), '-d', out]);
  assert.equal(r.status, 0, r.err); assert.doesNotMatch(r.err, /error:/); for (const c of ['MainActivity', 'VoiceService', 'AudioCapture', 'AudioPlayer', 'Settings', 'OkHttpTransport']) assert.ok(fs.existsSync(path.join(out, 'ai/xoft/voice', c + '.class')), c);
});
test('manifest, resources and Gradle files are consistent', () => {
  const xml = (f) => new DOMParser().parseFromString(fs.readFileSync(path.join(ANDROID, f), 'utf8'), 'text/xml'), m = xml('app/src/main/AndroidManifest.xml');
  const perms = [...m.querySelectorAll('uses-permission')].map((p) => p.getAttribute('android:name').replace('android.permission.', ''));
  for (const p of ['INTERNET', 'RECORD_AUDIO', 'FOREGROUND_SERVICE', 'FOREGROUND_SERVICE_MICROPHONE', 'POST_NOTIFICATIONS']) assert.ok(perms.includes(p), p); assert.equal(perms.includes('READ_EXTERNAL_STORAGE'), false);
  const svc = m.querySelector('service'); assert.equal(svc.getAttribute('android:foregroundServiceType'), 'microphone'); assert.equal(svc.getAttribute('android:exported'), 'false'); assert.equal(m.querySelector('application').getAttribute('android:usesCleartextTraffic'), 'false'); assert.equal(m.querySelector('application').getAttribute('android:allowBackup'), 'false');
  for (const n of [svc.getAttribute('android:name'), m.querySelector('activity').getAttribute('android:name')]) assert.ok(fs.existsSync(path.join(CORE, n.replace('.', '') + '.kt')), n);
  const net = xml('app/src/main/res/xml/network_security_config.xml'); assert.equal(net.querySelector('base-config').getAttribute('cleartextTrafficPermitted'), 'false'); assert.deepEqual([...net.querySelectorAll('domain')].map((d) => d.textContent).sort(), ['10.0.2.2', '127.0.0.1', 'localhost']);
  assert.match(fs.readFileSync(path.join(ANDROID, 'app/src/main/res/values/strings.xml'), 'utf8'), /app_name/);
  const g = fs.readFileSync(path.join(ANDROID, 'app/build.gradle.kts'), 'utf8'); assert.match(g, /compileSdk = 34/); assert.match(g, /targetSdk = 34/); assert.match(g, /minSdk = 26/); assert.match(g, /okhttp:4\.12\.0/); assert.match(g, /security-crypto:1\.1\.0-alpha06/);
  assert.match(fs.readFileSync(path.join(ANDROID, 'build.gradle.kts'), 'utf8'), /kotlin\.android"\) version "2\.0\.21"/);
  for (const f of files(CORE)) { if (!/OkHttpTransport|Settings/.test(f)) assert.doesNotMatch(fs.readFileSync(f, 'utf8'), /okhttp3|androidx\./, path.basename(f) + ' must not depend on OkHttp/androidx'); }
  for (const f of files(path.join(CORE, 'core'))) assert.doesNotMatch(fs.readFileSync(f, 'utf8'), /import android\./, path.basename(f) + ' (core) must stay Android-free');
});
