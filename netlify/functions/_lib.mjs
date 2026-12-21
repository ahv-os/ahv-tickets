import { createClient } from '@supabase/supabase-js';
import Stripe from 'stripe';
import QRCode from 'qrcode';

const env = (k) => {
  const v = Netlify.env.get(k);
  if (!v) throw new Error(`Missing env ${k}`);
  return v;
};

export const db = () => createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } });
export const stripe = () => new Stripe(env('STRIPE_SECRET_KEY'));
export const siteUrl = () => (Netlify.env.get('PUBLIC_SITE_URL') || Netlify.env.get('URL')).replace(/\/$/, '');

export const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

export const isEmail = (s) => typeof s === 'string' && s.length < 255 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const euro = (cents) => (cents / 100).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' });

export const qrPng = (token) => QRCode.toBuffer(token, { width: 480, margin: 2, errorCorrectionLevel: 'M' });

export async function sendMail({ to, subject, html, attachments }) {
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${env('RESEND_API_KEY')}`, 'content-type': 'application/json' },
    body: JSON.stringify({ from: env('MAIL_FROM'), to, subject, html, attachments }),
  });
  if (!res.ok) throw new Error(`Resend ${res.status}: ${await res.text()}`);
}

const shell = (body) => `<!doctype html><html><body style="margin:0;background:#0b0b0d;font-family:Arial,sans-serif;color:#f4f4f5">
<div style="max-width:560px;margin:0 auto;padding:32px 20px">${body}
<p style="color:#71717a;font-size:12px;margin-top:40px">AHV Tickets</p></div></body></html>`;

const button = (href, label) =>
  `<a href="${href}" style="display:inline-block;background:#E8467C;color:#fff;text-decoration:none;padding:12px 22px;border-radius:999px;font-weight:bold">${label}</a>`;

// Double-Opt-in anstoßen (idempotent: bestätigte Adressen bleiben bestätigt)
export async function requestNewsletter(supa, veranstalterId, veranstalterName, email, source) {
  email = email.toLowerCase().trim();
  const { data: existing } = await supa.from('tix_newsletter').select('status, token')
    .eq('veranstalter_id', veranstalterId).eq('email', email).maybeSingle();
  if (existing?.status === 'confirmed') return;
  let token = existing?.token;
  if (existing) {
    await supa.from('tix_newsletter').update({ status: 'pending', consent_at: new Date().toISOString(), source })
      .eq('veranstalter_id', veranstalterId).eq('email', email);
  } else {
    const { data, error } = await supa.from('tix_newsletter')
      .insert({ veranstalter_id: veranstalterId, email, source }).select('token').single();
    if (error) throw error;
    token = data.token;
  }
  const link = `${siteUrl()}/api/newsletter?action=confirm&token=${token}`;
  await sendMail({
    to: email,
    subject: `Bitte bestätige deine Newsletter-Anmeldung – ${veranstalterName}`,
    html: shell(`<h1 style="color:#E8467C">Fast geschafft!</h1>
<p>Bitte bestätige, dass du den Newsletter von ${esc(veranstalterName)} erhalten möchtest.</p>
<p>${button(link, 'Anmeldung bestätigen')}</p>
<p style="color:#a1a1aa;font-size:13px">Wenn du das nicht warst, ignoriere diese Mail einfach – ohne Bestätigung passiert nichts.</p>`),
  });
}

export async function sendTicketMail(supa, orderId) {
  const { data: o, error } = await supa.from('tix_orders')
    .select('id, email, name, total_cents, tix_events(name, starts_at, venue_name, venue_address), tix_tickets(token, tix_ticket_types(name))')
    .eq('id', orderId).single();
  if (error) throw error;
  const ev = o.tix_events;
  const when = new Date(ev.starts_at).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'full', timeStyle: 'short' });
  const attachments = [];
  const blocks = [];
  for (const [i, t] of o.tix_tickets.entries()) {
    const cid = `qr${i}`;
    attachments.push({ filename: `ticket-${i + 1}.png`, content: (await qrPng(t.token)).toString('base64'), content_id: cid });
    blocks.push(`<div style="background:#fff;color:#111;border-radius:16px;padding:20px;margin:16px 0;text-align:center">
<p style="margin:0 0 8px;font-weight:bold">${esc(t.tix_ticket_types.name)} · Ticket ${i + 1}/${o.tix_tickets.length}</p>
<img src="cid:${cid}" width="240" height="240" alt="QR-Code">
<p style="margin:8px 0 0">${button(`${siteUrl()}/t/${t.token}`, 'Ticket öffnen')}</p></div>`);
  }
  await sendMail({
    to: o.email,
    subject: `Deine Tickets: ${ev.name}`,
    attachments,
    html: shell(`<h1 style="color:#E8467C;margin-bottom:4px">${esc(ev.name)}</h1>
<p style="margin-top:0">${esc(when)} · ${esc(ev.venue_name)}${ev.venue_address ? `, ${esc(ev.venue_address)}` : ''}</p>
<p>Hi ${esc(o.name)}, danke für deinen Kauf (${euro(o.total_cents)})! Zeig am Einlass einfach den QR-Code – ausgedruckt oder auf dem Handy. Jeder Code ist nur einmal gültig.</p>
${blocks.join('')}
<p style="color:#a1a1aa;font-size:13px">Bestellnummer: ${o.id}</p>`),
  });
}
