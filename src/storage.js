import crypto from 'node:crypto';

const sha = (d) => crypto.createHash('sha256').update(d).digest('hex');
const hmac = (k, d) => crypto.createHmac('sha256', k).update(d).digest();
const enc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
const MAX = 5_000_000;

// AWS Signature Version 4 (verified against the published "get-vanilla" test vector in tests/email-storage.test.js).
export function signV4({ method, url, headers = {}, body = '', region, service = 's3', accessKeyId, secretAccessKey, now = new Date() }) {
  const u = new URL(url), amz = now.toISOString().replace(/[:-]|\.\d{3}/g, ''), date = amz.slice(0, 8), payloadHash = sha(body);
  const h = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])); h.host = u.host; h['x-amz-date'] = amz; if (service === 's3') h['x-amz-content-sha256'] = payloadHash;
  const names = Object.keys(h).sort(), signedHeaders = names.join(';');
  const canonicalHeaders = names.map((k) => `${k}:${String(h[k]).trim().replace(/\s+/g, ' ')}\n`).join('');
  const query = [...u.searchParams].map(([k, v]) => [enc(k), enc(v)]).sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : 1) : (a[0] < b[0] ? -1 : 1))).map((p) => p.join('=')).join('&');
  const canonicalRequest = [method, u.pathname || '/', query, canonicalHeaders, signedHeaders, payloadHash].join('\n');
  const scope = `${date}/${region}/${service}/aws4_request`, sts = ['AWS4-HMAC-SHA256', amz, scope, sha(canonicalRequest)].join('\n');
  const key = hmac(hmac(hmac(hmac('AWS4' + secretAccessKey, date), region), service), 'aws4_request'), signature = crypto.createHmac('sha256', key).update(sts).digest('hex');
  return { signature, canonicalRequest, headers: { ...h, authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}` } };
}
export function checkKey(key) {
  const k = String(key ?? ''); if (!k || k.length > 500 || k.startsWith('/') || /[\\\0-\x1f]/.test(k) || k.split('/').some((s) => s === '..' || s === '.')) throw new Error('Invalid storage key (no leading slash, "..", backslashes or control characters)');
  return k;
}
const keyPath = (k) => k.split('/').map(enc).join('/');
const limited = async (r) => { const len = +r.headers.get('content-length') || 0; if (len > MAX) throw new Error('Object too large (5 MB max)'); const b = Buffer.from(await r.arrayBuffer()); if (b.length > MAX) throw new Error('Object too large (5 MB max)'); return b; };
const xml = (s, tag) => [...s.matchAll(new RegExp(`<(?:[A-Za-z0-9]+:)?${tag}>([\\s\\S]*?)</(?:[A-Za-z0-9]+:)?${tag}>`, 'g'))].map((m) => m[1]);
const unxml = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

export class S3 {
  constructor(c) { this.c = c; this.region = c.region || 'us-east-1'; this.base = (c.endpoint || `https://s3.${this.region}.amazonaws.com`).replace(/\/$/, ''); }
  async req(method, key, { query = {}, body = '', headers = {} } = {}) {
    const u = new URL(`${this.base}/${enc(this.c.bucket)}${key ? '/' + keyPath(key) : ''}`); for (const [k, v] of Object.entries(query)) u.searchParams.set(k, v);
    const s = signV4({ method, url: u.href, headers, body, region: this.region, accessKeyId: this.c.accessKeyId, secretAccessKey: this.c.secretAccessKey });
    const r = await fetch(u, { method, headers: s.headers, body: method === 'PUT' ? body : undefined, signal: AbortSignal.timeout(30000) });
    if (!r.ok) throw new Error(`Storage HTTP ${r.status}${r.status === 403 ? ' (check keys, region and bucket permissions)' : ''}`); return r;
  }
  async list(prefix = '') { const r = await this.req('GET', '', { query: { 'list-type': '2', prefix: String(prefix).slice(0, 300), 'max-keys': '50' } }), t = await r.text(); const rows = xml(t, 'Contents').map((c) => `${unxml(xml(c, 'Key')[0] || '')}  (${xml(c, 'Size')[0] || '?'} bytes)`); return rows.length ? rows.join('\n') : 'No objects.'; }
  async get(key) { return limited(await this.req('GET', checkKey(key))); }
  async put(key, buf) { await this.req('PUT', checkKey(key), { body: buf, headers: { 'content-type': 'application/octet-stream' } }); return `Uploaded ${buf.length} bytes to ${key}.`; }
}
export class WebDAV {
  constructor(c) { this.c = c; this.base = c.url.replace(/\/$/, ''); this.auth = 'Basic ' + Buffer.from(`${c.username}:${c.password}`).toString('base64'); }
  async req(method, p, { body, headers = {} } = {}) { const r = await fetch(`${this.base}/${p ? keyPath(p) : ''}`, { method, body, headers: { authorization: this.auth, ...headers }, signal: AbortSignal.timeout(30000) }); if (!r.ok && r.status !== 207) throw new Error(`Storage HTTP ${r.status}${r.status === 401 ? ' (check username and password)' : ''}`); return r; }
  async list(prefix = '') {
    const r = await this.req('PROPFIND', String(prefix).replace(/^\/+|\/+$/g, ''), { headers: { depth: '1', 'content-type': 'application/xml' }, body: '<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:getcontentlength/><d:resourcetype/></d:prop></d:propfind>' });
    const rows = xml(await r.text(), 'response').slice(1).map((x) => { const href = decodeURIComponent(unxml(xml(x, 'href')[0] || '')).split('/').filter(Boolean).pop() || '', dir = /<(?:[A-Za-z0-9]+:)?collection/.test(x); return `${href}${dir ? '/' : `  (${xml(x, 'getcontentlength')[0] || '?'} bytes)`}`; });
    return rows.length ? rows.slice(0, 50).join('\n') : 'No files.';
  }
  async get(key) { return limited(await this.req('GET', checkKey(key))); }
  async put(key, buf) { await this.req('PUT', checkKey(key), { body: buf, headers: { 'content-type': 'application/octet-stream' } }); return `Uploaded ${buf.length} bytes to ${key}.`; }
}
export const storageFor = (type, c) => (type === 's3' ? new S3(c) : new WebDAV(c));
