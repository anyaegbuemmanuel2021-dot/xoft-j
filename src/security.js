import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dns from 'node:dns/promises';
import net from 'node:net';

export function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  return `${salt.toString('hex')}:${crypto.scryptSync(pw, salt, 64).toString('hex')}`;
}
export function verifyPassword(pw, stored) {
  const [s, h] = String(stored).split(':');
  if (!s || !h) return false;
  const a = crypto.scryptSync(pw, Buffer.from(s, 'hex'), 64), b = Buffer.from(h, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
export const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
export const token = (n = 32) => crypto.randomBytes(n).toString('hex');

export function secretBox(secret) {
  const key = crypto.createHash('sha256').update(secret).digest();
  return {
    enc(text) {
      const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key, iv);
      const ct = Buffer.concat([c.update(text, 'utf8'), c.final()]);
      return [iv, c.getAuthTag(), ct].map((b) => b.toString('base64')).join('.');
    },
    dec(blob) {
      try {
        const [iv, tag, ct] = blob.split('.').map((x) => Buffer.from(x, 'base64'));
        const d = crypto.createDecipheriv('aes-256-gcm', key, iv); d.setAuthTag(tag);
        return Buffer.concat([d.update(ct), d.final()]).toString('utf8');
      } catch { throw new Error('A stored credential cannot be decrypted. Was XOFT_SECRET or data/.secret changed? Re-enter the key in Integrations.'); }
    }
  };
}

export function rateLimiter(windowMs, max) {
  const hits = new Map();
  setInterval(() => { const now = Date.now(); for (const [k, v] of hits) if (v.reset < now) hits.delete(k); }, windowMs).unref();
  return (req, res, next) => {
    const k = req.ip, now = Date.now();
    let e = hits.get(k);
    if (!e || e.reset < now) { e = { n: 0, reset: now + windowMs }; hits.set(k, e); }
    if (++e.n > max) { res.set('Retry-After', Math.ceil((e.reset - now) / 1000)); return res.status(429).json({ error: 'Too many requests' }); }
    next();
  };
}

export function safePath(root, rel) {
  if (typeof rel !== 'string' || !rel || rel.includes('\0')) throw new Error('Invalid path');
  const base = fs.realpathSync(root);
  const full = path.resolve(base, rel);
  const inside = (p) => p === base || p.startsWith(base + path.sep);
  if (!inside(full)) throw new Error('Path outside workspace is not allowed');
  let p = full;
  while (!fs.existsSync(p)) p = path.dirname(p);
  if (!inside(fs.realpathSync(p))) throw new Error('Path outside workspace is not allowed');
  return full;
}

function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const l = ip.toLowerCase();
  if (l === '::1' || l === '::') return true;
  if (l.startsWith('::ffff:')) return l.includes('.') ? isPrivateIp(l.slice(7)) : true;
  return /^(fc|fd|fe[89ab])/.test(l);
}
export async function assertPublicUrl(raw, { allowPrivate = false } = {}) {
  let u; try { u = new URL(raw); } catch { throw new Error('Invalid URL'); }
  if (!['http:', 'https:'].includes(u.protocol)) throw new Error('Only http(s) URLs are allowed');
  if (u.username || u.password) throw new Error('Credentials in URL are not allowed');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const addrs = net.isIP(host) ? [{ address: host }] : await dns.lookup(host, { all: true });
  if (!addrs.length || (!allowPrivate && addrs.some((a) => isPrivateIp(a.address)))) throw new Error('Blocked: URL resolves to a private or local address');
  return u;
}

// What a paired phone (bearer token) may not change: anything that moves credentials, adds programs or loosens approvals.
export function deviceMayNot(method, path, body = {}) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(method)) return false;
  const p = String(path).toLowerCase().replace(/\/+$/, ''); // Express routes ignore case and trailing slashes
  if (/^\/(providers|integrations|agents|settings|devices|auth\/password|auth\/sessions)(\/|$)/.test(p)) return true;
  return p === '/ui' && ['computer', 'automation', 'notify', 'limits'].some((k) => body?.[k] !== undefined);
}

const SECRET_KEYS = /key|token|password|secret|authorization/i;
export function redact(o) {
  if (Array.isArray(o)) return o.map(redact);
  if (o && typeof o === 'object') return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, SECRET_KEYS.test(k) ? '[redacted]' : redact(v)]));
  return o;
}
