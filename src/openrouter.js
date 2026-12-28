// OpenRouter specifics: model catalogue, free-model check and key status. Chat calls go through brain.js.
const TTL_MS = 5 * 60_000;
const cache = new Map();

export const HTTP_HELP = { 401: 'API key rejected', 402: 'insufficient credits or key spending limit reached', 403: 'request refused (permissions or moderation)', 408: 'request timed out', 429: 'rate limit reached', 500: 'server error', 502: 'model provider is down', 503: 'no provider available for this model' };
const root = (p) => p.baseUrl.replace(/\/$/, '');

async function get(url, key, signal) {
  const res = await fetch(url, { headers: key ? { authorization: `Bearer ${key}` } : {}, signal: AbortSignal.any([AbortSignal.timeout(15000), ...(signal ? [signal] : [])]) });
  if (!res.ok) throw Object.assign(new Error(`OpenRouter HTTP ${res.status}${HTTP_HELP[res.status] ? ': ' + HTTP_HELP[res.status] : ''}`), { status: res.status });
  return res.json();
}

// Free only if the catalogue lists prompt AND completion prices and every listed price is exactly zero.
export function isFreePricing(pricing) {
  if (!pricing || pricing.prompt === undefined || pricing.completion === undefined) return false;
  return Object.values(pricing).every((v) => (typeof v === 'string' || typeof v === 'number') && String(v).trim() !== '' && Number(v) === 0);
}

export async function catalogue(p, key, signal) {
  const hit = cache.get(root(p));
  if (hit && Date.now() - hit.at < TTL_MS) return hit.models;
  const j = await get(`${root(p)}/models`, key, signal);
  if (!Array.isArray(j.data)) throw new Error('OpenRouter returned no model list');
  const models = j.data.map((m) => ({ id: m.id, name: m.name || m.id, context: m.context_length || null, free: isFreePricing(m.pricing), text: !m.architecture?.output_modalities || m.architecture.output_modalities.includes('text'), tools: !!m.supported_parameters?.includes('tools'), vision: !!m.architecture?.input_modalities?.includes('image') }));
  cache.set(root(p), { at: Date.now(), models });
  return models;
}

// Fails closed: an unknown model or an unreachable catalogue is never treated as free.
export async function assertFree(p, key, signal) {
  const m = (await catalogue(p, key, signal)).find((x) => x.id === p.model);
  if (!m) throw new Error(`free-only mode: "${p.model}" is not in the current model list`);
  if (!m.free) throw new Error(`free-only mode: "${p.model}" is not free`);
}

// Returns only what OpenRouter reports; absent values stay absent.
export async function keyStatus(p, key) {
  const d = (await get(`${root(p)}/key`, key)).data || {};
  const keep = ['limit', 'limit_remaining', 'limit_reset', 'usage', 'usage_daily', 'usage_weekly', 'usage_monthly', 'is_free_tier', 'free_model_daily_requests'];
  return Object.fromEntries(keep.filter((k) => d[k] !== undefined).map((k) => [k, d[k]]));
}

export const clearCache = () => cache.clear();

// ---- automatic free-model selection (model id "auto") ----
export const AUTO = 'auto';
const MAX_TRIES = 4;
const cooling = new Map(); // "baseUrl model" -> time it may be used again
const speed = new Map();   // "baseUrl model" -> smoothed reply time in ms
const id = (p, model) => `${root(p)} ${model}`;

export function noteResult(p, ok, ms, error) {
  const k = id(p, p.model);
  if (ok) { cooling.delete(k); speed.set(k, speed.has(k) ? speed.get(k) * 0.7 + ms * 0.3 : ms); return; }
  const s = error?.status;
  const wait = s === 429 ? Math.max(error.retryAfter * 1000 || 0, 60_000) : s === 404 || s === 403 ? 600_000 : s === 400 ? 0 : 120_000;
  if (wait) cooling.set(k, Date.now() + wait);
}

// Best candidates first. Only models the catalogue lists as free are ever returned.
export async function pickFree(p, key, messages, signal) {
  const needVision = messages.some((m) => m.images?.length);
  const chars = messages.reduce((n, m) => n + String(m.content).length, 0);
  const need = Math.ceil(chars / 3) + 2000; // rough prompt size plus room for the reply
  const last = String([...messages].reverse().find((m) => m.role === 'user')?.content || '');
  const coding = /```|\b(code|function|bug|script|refactor|stack trace|compile)\b/i.test(last);
  const score = (m) => (speed.get(id(p, m.id)) ?? 8000) - (coding && /coder|code/i.test(m.id) ? 6000 : 0);
  const usable = (await catalogue(p, key, signal)).filter((m) => m.free && m.text && !/guard|safety|moderation|embed|rerank/i.test(m.id) && (!needVision || m.vision) && (!m.context || m.context >= need));
  const ready = usable.filter((m) => !(cooling.get(id(p, m.id)) > Date.now())).sort((a, b) => score(a) - score(b) || (b.context || 0) - (a.context || 0));
  if (!ready.length) throw new Error(usable.length ? 'every suitable free model is temporarily unavailable; try again shortly' : 'no free model currently fits this request');
  return ready.slice(0, MAX_TRIES).map((m) => m.id);
}
export const resetRouting = () => { cooling.clear(); speed.clear(); };
