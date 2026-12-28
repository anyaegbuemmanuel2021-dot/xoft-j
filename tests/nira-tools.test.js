import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { NIRA_TOOLS } from '../src/tools-nira.js';
import { createApp } from '../src/server.js';

const realFetch = globalThis.fetch; const seen = [];
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
const ATOM = '<feed><entry><title>Attention\n  Is All</title><summary> A survey   of things </summary><author><name>A. Author</name></author><link rel="alternate" href="https://arxiv.org/abs/1"/></entry></feed>';
function fake(url) {
  const u = new URL(String(url)); seen.push(u.href);
  if (u.hostname === '127.0.0.1') return null;
  if (u.hostname === 'en.wikipedia.org' && u.pathname.includes('/page/summary/')) return u.pathname.endsWith('Nothing_Here') ? new Response('<html>', { status: 404 }) : json({ title: 'Photosynthesis', extract: 'Plants make sugar from light.' });
  if (u.hostname === 'en.wikipedia.org') return json(['x', ['Opened Title'], ['A snippet'], ['https://en.wikipedia.org/wiki/Opened_Title']]);
  if (u.hostname === 'geocoding-api.open-meteo.com') return u.searchParams.get('name') === 'Atlantis' ? json({}) : json({ results: [{ name: 'Lagos', latitude: 6.5, longitude: 3.4 }] });
  if (u.hostname === 'api.open-meteo.com') return json({ current: { temperature_2m: 31, relative_humidity_2m: 70, weather_code: 63, wind_speed_10m: 9 } });
  if (u.hostname === 'hn.algolia.com') return json({ hits: [{ title: 'Rust &amp; Go', url: 'https://x.dev', points: 120, num_comments: 33 }] });
  if (u.hostname === 'export.arxiv.org') return new Response(ATOM);
  if (u.hostname === 'api.stackexchange.com') return json({ items: [{ title: 'How to &quot;await&quot;?', link: 'https://stackoverflow.com/q/1', score: 7, is_answered: true }] });
  return new Response('unexpected host', { status: 500 });
}
globalThis.fetch = (url, init) => Promise.resolve(fake(url)) .then((r) => r || realFetch(url, init));

after(() => { globalThis.fetch = realFetch; });

test('wikipedia: summary, opensearch fallback, empty query, URL-encoding', async () => {
  assert.equal(await NIRA_TOOLS['wikipedia.lookup'].run({ query: 'Photosynthesis' }), 'Photosynthesis: Plants make sugar from light.');
  assert.match(await NIRA_TOOLS['wikipedia.lookup'].run({ query: 'Nothing Here' }), /Opened Title — A snippet/);
  await assert.rejects(NIRA_TOOLS['wikipedia.lookup'].run({ query: '  ' }), /No query/);
  await NIRA_TOOLS['wikipedia.lookup'].run({ query: 'a/b?c#d' });
  assert.ok(seen.some((u) => u.includes('a%2Fb%3Fc%23d')), 'query must be percent-encoded');
});
test('weather: formats Open-Meteo data; unknown city handled', async () => {
  assert.equal(await NIRA_TOOLS['weather.current'].run({ city: 'Lagos' }), 'Weather in Lagos: rain, 31°C, humidity 70%, wind 9 km/h.');
  assert.match(await NIRA_TOOLS['weather.current'].run({ city: 'Atlantis' }), /Could not find a city/);
});
test('hackernews / stackoverflow: decode entities, clamp limit, format', async () => {
  assert.match(await NIRA_TOOLS['hackernews.search'].run({ query: 'rust', limit: 999 }), /Rust & Go\n {2}https:\/\/x\.dev\n {2}↑ 120 · 💬 33/);
  assert.ok(seen.some((u) => u.includes('hitsPerPage=20')));
  assert.match(await NIRA_TOOLS['stackoverflow.search'].run({ query: 'async' }), /How to "await"\? \(score 7, accepted ✓\)/);
});
test('arxiv: parses Atom feed without an XML dependency', async () => {
  const out = await NIRA_TOOLS['arxiv.search'].run({ query: 'attention' });
  assert.match(out, /- Attention Is All \(A\. Author\)\n {2}https:\/\/arxiv\.org\/abs\/1\n {2}A survey of things/);
});
test('tools only ever contact their fixed public hosts', () => {
  const allowed = new Set(['en.wikipedia.org', 'geocoding-api.open-meteo.com', 'api.open-meteo.com', 'hn.algolia.com', 'export.arxiv.org', 'api.stackexchange.com', '127.0.0.1', 'wttr.in']);
  for (const u of seen) assert.ok(allowed.has(new URL(u).hostname), u);
});

let srv, base, ctx, cookie = '';
before(async () => {
  ctx = createApp({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'xn-')), env: {} });
  await new Promise((r) => { srv = ctx.app.listen(0, '127.0.0.1', r); }); base = `http://127.0.0.1:${srv.address().port}`;
});
after(() => { srv.close(); ctx.close(); });
const call = async (m, u, b) => { const r = await fetch(base + u, { method: m, headers: { 'content-type': 'application/json', 'x-requested-with': 'xoft', ...(cookie && { cookie }) }, body: b && JSON.stringify(b) }); const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; return r.json(); };
const run = async (input, agentId) => { const { id } = await call('POST', '/api/tasks', { input, agentId }); for (let i = 0; i < 100; i++) { const t = await call('GET', '/api/tasks/' + id); if (['done', 'failed'].includes(t.status)) return t; await new Promise((x) => setTimeout(x, 30)); } };

test('integration: agents route to and use the ported tools end to end', async () => {
  await call('POST', '/api/auth/setup', { username: 'o', password: 'correct-horse-9' });
  assert.match((await run('weather in Lagos')).result, /Weather in Lagos: rain, 31°C/);
  const arx = await run('arxiv attention'); assert.equal(arx.agentId, 'research'); assert.match(arx.result, /arxiv\.org\/abs\/1/);
  assert.equal((await run('stackoverflow async', 'coding')).status, 'done');
  const denied = await run('arxiv attention', 'files'); assert.match(denied.result, /not permitted/);
});
test('confirmExternal policy makes external tools wait for approval', async () => {
  await call('PUT', '/api/ui', { automation: { confirmWrites: true, confirmExternal: true } });
  const { id } = await call('POST', '/api/tasks', { input: 'wikipedia Photosynthesis', interactive: false });
  let t; for (let i = 0; i < 100; i++) { t = await call('GET', '/api/tasks/' + id); if (t.status !== 'running') break; await new Promise((x) => setTimeout(x, 30)); }
  assert.match(t.result, /not approve/);
});
