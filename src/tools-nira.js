/*
 * Tools in this file are ported from Python to JavaScript and adapted for XOFT from
 * NIRA AI Assistant (https://github.com/Robibiruk/Nira-AI-Assistant):
 *   tools/wikipedia.py, tools/weather.py, tools/search_arxiv.py,
 *   tools/search_hackernews.py, tools/search_stackoverflow.py
 *
 * Copyright (c) 2026 Robel Biruk — MIT License.
 * The full MIT licence text is reproduced in LICENSES_AND_ATTRIBUTIONS.md.
 *
 * XOFT changes: JavaScript port, shared fetch helper with timeouts, input clamping,
 * dependency-free arXiv Atom parsing, namespaced tool names, XOFT risk levels.
 * All requests go to fixed public hosts; user input is only ever a URL-encoded parameter.
 */
const UA = 'XOFT/1.0 (personal assistant)';
const clamp = (n) => Math.max(1, Math.min(parseInt(n, 10) || 5, 20));
const ws = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const dec = (s) => ws(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&amp;/g, '&');
const need = (v, label) => { const q = ws(v); if (!q) throw new Error(`No ${label} provided.`); return q.slice(0, 200); };

async function get(url, params, { text = false, allow404 = false, timeout = 20000 } = {}) {
  const u = new URL(url);
  for (const [k, v] of Object.entries(params || {})) u.searchParams.set(k, String(v));
  const r = await fetch(u, { headers: { 'user-agent': UA, accept: text ? '*/*' : 'application/json' }, signal: AbortSignal.timeout(timeout), redirect: 'follow' });
  if (!r.ok && !(allow404 && r.status === 404)) throw new Error(`HTTP ${r.status}`);
  if (!r.ok) return null;
  return text ? r.text() : r.json().catch(() => null);
}

const WMO = { 0: 'clear sky', 1: 'mainly clear', 2: 'partly cloudy', 3: 'overcast', 45: 'fog', 48: 'depositing rime fog', 51: 'light drizzle', 53: 'drizzle', 55: 'dense drizzle', 61: 'slight rain', 63: 'rain', 65: 'heavy rain', 71: 'slight snow', 73: 'snow', 75: 'heavy snow', 80: 'rain showers', 81: 'rain showers', 82: 'violent rain showers', 95: 'thunderstorm', 96: 'thunderstorm with hail', 99: 'thunderstorm with hail' };

export const NIRA_TOOLS = {
  'wikipedia.lookup': {
    risk: 'external', desc: 'Concise Wikipedia summary of a topic (no key). args: {query}',
    async run(a) {
      const q = need(a.query, 'query');
      const d = await get(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(q.replace(/ /g, '_'))}`, null, { allow404: true });
      if (d?.extract) return `${d.title}: ${d.extract}`;
      const s = await get('https://en.wikipedia.org/w/api.php', { action: 'opensearch', search: q, limit: 3, format: 'json' });
      if (Array.isArray(s) && s[3]?.length) return `Wikipedia: ${s[1][0] || ''}${s[2][0] ? ' — ' + s[2][0] : ''}\n   ${s[3][0]}`;
      return `No Wikipedia article found for '${q}'.`;
    }
  },
  'weather.current': {
    risk: 'external', desc: 'Current weather for a city via Open-Meteo (no key). args: {city}',
    async run(a) {
      const city = need(a.city ?? a.location, 'city');
      const geo = await get('https://geocoding-api.open-meteo.com/v1/search', { name: city, count: 1 });
      const loc = geo?.results?.[0]; if (!loc) return `Could not find a city named '${city}'.`;
      const fc = await get('https://api.open-meteo.com/v1/forecast', { latitude: loc.latitude, longitude: loc.longitude, current: 'temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m' }).catch(() => null);
      const c = fc?.current;
      if (!c) {
        const w = await get(`https://wttr.in/${encodeURIComponent(city)}`, { format: 3, u: 'c' }, { text: true }).catch(() => '');
        return w ? `Weather in ${loc.name}: ${ws(w)}` : `Found ${loc.name} but the weather service returned no current conditions. Try again shortly.`;
      }
      return `Weather in ${loc.name}: ${WMO[c.weather_code] || 'weather code ' + c.weather_code}, ${c.temperature_2m}°C, humidity ${c.relative_humidity_2m}%, wind ${c.wind_speed_10m} km/h.`;
    }
  },
  'hackernews.search': {
    risk: 'external', desc: 'Search Hacker News stories (no key). args: {query, limit?}',
    async run(a) {
      const q = need(a.query, 'query'), d = await get('https://hn.algolia.com/api/v1/search', { query: q, tags: 'story', hitsPerPage: clamp(a.limit) });
      if (!d?.hits?.length) return `No Hacker News stories found for '${q}'.`;
      return `Hacker News stories for '${q}':\n` + d.hits.map((h) => `- ${dec(h.title || h.story_title || '(untitled)')}\n  ${h.url || 'https://news.ycombinator.com/item?id=' + h.objectID}\n  ↑ ${h.points ?? 0} · 💬 ${h.num_comments ?? 0}`).join('\n');
    }
  },
  'arxiv.search': {
    risk: 'external', desc: 'Search arXiv preprints (no key). args: {query, limit?}',
    async run(a) {
      const q = need(a.query, 'query'), xml = await get('https://export.arxiv.org/api/query', { search_query: `all:${q}`, start: 0, max_results: clamp(a.limit), sortBy: 'relevance' }, { text: true, timeout: 25000 });
      const entries = [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map((m) => m[1]);
      if (!entries.length) return `No arXiv papers found for '${q}'.`;
      return `arXiv papers for '${q}':\n` + entries.map((e) => {
        const title = dec(e.match(/<title>([\s\S]*?)<\/title>/)?.[1]), sum = dec(e.match(/<summary>([\s\S]*?)<\/summary>/)?.[1]);
        const link = e.match(/<link[^>]*rel="alternate"[^>]*href="([^"]+)"/)?.[1] || e.match(/<link[^>]*href="([^"]+)"[^>]*rel="alternate"/)?.[1] || '';
        const authors = [...e.matchAll(/<author>\s*<name>([\s\S]*?)<\/name>/g)].map((m) => dec(m[1])).join(', ');
        return `- ${title} (${authors})\n  ${link}\n  ${sum.slice(0, 240)}`;
      }).join('\n');
    }
  },
  'stackoverflow.search': {
    risk: 'external', desc: 'Search Stack Overflow questions (no key). args: {query, limit?}',
    async run(a) {
      const q = need(a.query, 'query'), d = await get('https://api.stackexchange.com/2.3/search/advanced', { order: 'desc', sort: 'relevance', q, site: 'stackoverflow', pagesize: clamp(a.limit) });
      if (!d?.items?.length) return `No Stack Overflow questions found for '${q}'.`;
      return `Stack Overflow results for '${q}':\n` + d.items.map((i) => `- ${dec(i.title)} (score ${i.score ?? 0}, accepted ${i.is_answered ? '✓' : '✗'})\n  ${i.link}`).join('\n');
    }
  }
};
