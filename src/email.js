import nodemailer from 'nodemailer';
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';

const ADDR = /^[^\s@<>,;"()\\]{1,64}@[^\s@<>,;"()\\]{1,255}$/;
const oneLine = (s, max, what) => { const v = String(s ?? '').trim(); if (!v || v.length > max || /[\r\n\0]/.test(v)) throw new Error(`${what} is missing, too long, or contains line breaks`); return v; };
export function checkMessage({ to, subject, body }) {
  const list = (Array.isArray(to) ? to : String(to || '').split(/[,;]/)).map((x) => String(x).trim()).filter(Boolean);
  if (!list.length || list.length > 5) throw new Error('Provide 1 to 5 recipient addresses');
  for (const a of list) if (!ADDR.test(a) || /[\r\n]/.test(a)) throw new Error(`Invalid recipient address: ${a.slice(0, 80)}`);
  const text = String(body ?? ''); if (!text.trim() || text.length > 20000) throw new Error('Body must be 1 to 20000 characters');
  return { to: list, subject: oneLine(subject, 200, 'Subject'), body: text };
}
const sec = (v, d) => (['ssl', 'starttls', 'none'].includes(String(v)) ? String(v) : d);
export const smtpOptions = (c) => { const mode = sec(c.security, 'starttls'); return { host: c.smtpHost, port: +c.smtpPort || (mode === 'ssl' ? 465 : 587), secure: mode === 'ssl', requireTLS: mode === 'starttls', ignoreTLS: mode === 'none', auth: { user: c.user, pass: c.password }, connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 20000 }; };
export async function sendMail(c, m) {
  const t = nodemailer.createTransport(smtpOptions(c));
  try { const r = await t.sendMail({ from: c.from || c.user, to: m.to.join(', '), subject: m.subject, text: m.body }); return `Email sent to ${m.to.join(', ')} (${String(r.response || '').slice(0, 60)}).`; } finally { t.close(); }
}
export async function verifySmtp(c) { const t = nodemailer.createTransport(smtpOptions(c)); try { await t.verify(); } finally { t.close(); } }
const imap = (c) => { const mode = sec(c.imapSecurity, 'ssl'); return new ImapFlow({ host: c.imapHost, port: +c.imapPort || (mode === 'ssl' ? 993 : 143), secure: mode === 'ssl', doSTARTTLS: mode === 'starttls' ? true : undefined, auth: { user: c.user, pass: c.password }, logger: false, disableAutoEnable: true, socketTimeout: 20000 }); };
const folder = (f) => { const v = String(f || 'INBOX'); if (!/^[\w .\/-]{1,60}$/.test(v) || v.includes('..') || v.startsWith('/')) throw new Error('Invalid folder name'); return v; };
async function withImap(c, f, fn) {
  if (!c.imapHost) throw new Error('Reading mail needs an IMAP host in the email settings');
  const cl = imap(c); await cl.connect(); const lock = await cl.getMailboxLock(folder(f), { readOnly: true });
  try { return await fn(cl); } finally { lock.release(); await cl.logout().catch(() => {}); }
}
export const searchMail = (c, { query, limit = 10, folder: f } = {}) => withImap(c, f, async (cl) => {
  const q = String(query || '').trim().slice(0, 100), n = Math.min(Math.max(+limit || 10, 1), 20);
  const uids = (await cl.search(q ? { or: [{ subject: q }, { from: q }] } : { all: true }, { uid: true })) || [];
  if (!uids.length) return q ? `No messages match "${q}".` : 'The folder is empty.';
  const rows = []; for await (const m of cl.fetch(uids.slice(-n), { envelope: true, flags: true, uid: true }, { uid: true })) rows.push(m);
  return rows.sort((a, b) => b.uid - a.uid).map((m) => `[uid ${m.uid}] ${m.flags?.has?.('\\Seen') ? '  ' : '* '}${m.envelope?.date ? new Date(m.envelope.date).toISOString().slice(0, 10) : ''} ${m.envelope?.from?.[0]?.address || '?'} — ${m.envelope?.subject || '(no subject)'}`).join('\n') + '\n(* = unread)';
});
export const readMail = (c, { uid, folder: f } = {}) => withImap(c, f, async (cl) => {
  const id = parseInt(uid); if (!id || id < 1) throw new Error('A numeric uid is required (use email.search first)');
  const m = await cl.fetchOne(id, { source: true }, { uid: true }); if (!m?.source) throw new Error('Message not found');
  const p = await simpleParser(m.source), body = (p.text || String(p.html || '').replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+\n/g, '\n').replace(/[ \t]+/g, ' ').trim();
  return [`From: ${p.from?.text || '?'}`, `To: ${p.to?.text || '?'}`, `Date: ${p.date ? p.date.toISOString() : '?'}`, `Subject: ${p.subject || '(none)'}`, p.attachments?.length ? `Attachments (not downloaded): ${p.attachments.map((a) => a.filename || 'unnamed').join(', ')}` : '', '', body.slice(0, 6000) + (body.length > 6000 ? '\n…[truncated]' : '')].filter((x, i) => x !== '' || i === 5).join('\n');
});
export async function verifyImap(c) { if (!c.imapHost) return; const cl = imap(c); await cl.connect(); await cl.logout().catch(() => {}); }
