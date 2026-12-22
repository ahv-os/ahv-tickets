import { sb, requireLogin, logout } from './auth.js';
import { renderPlanung } from './planung.js';

const $ = (id) => document.getElementById(id);
const euro = (c) => (c / 100).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' });
const dt = (d) => (d ? new Date(d).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'short', timeStyle: 'short' }) : '');
const td = (...vals) => { const tr = document.createElement('tr'); for (const v of vals) { const c = tr.insertCell(); v instanceof Node ? c.append(v) : (c.textContent = v); } return tr; };
let data;

$('logout').onclick = logout;
document.querySelectorAll('.tabs button').forEach((b) => (b.onclick = () => {
  document.querySelectorAll('.tabs button').forEach((x) => x.classList.toggle('on', x === b));
  for (const t of ['verkauf', 'planung']) $(`tab-${t}`).hidden = t !== b.dataset.tab;
}));
await requireLogin($('login'));

const { data: events, error } = await sb.from('tix_events').select('id, name, starts_at, capacity, veranstalter_id, vat_rate, fee_percent, fee_fixed_cents').order('starts_at');
if (error || !events.length) {
  $('login').hidden = false;
  $('login').textContent = 'Kein Zugriff: Dein Account ist noch keinem Veranstalter als Admin zugeordnet.';
} else {
  $('event').replaceChildren(...events.map((e) => new Option(`${e.name} (${dt(e.starts_at).split(',')[0]})`, e.id)));
  $('event').onchange = load;
  $('app').hidden = false;
  load();
}

async function load() {
  const ev = events.find((e) => e.id === $('event').value);
  const [types, orders, tickets, nl] = await Promise.all([
    sb.from('tix_ticket_types').select('*').eq('event_id', ev.id).order('sort'),
    sb.from('tix_orders').select('*, tix_order_items(ticket_type_id, quantity, unit_price_cents)').eq('event_id', ev.id).order('created_at', { ascending: false }),
    sb.from('tix_tickets').select('token, holder_name, status, checked_in_at, created_at, ticket_type_id, order_id').eq('event_id', ev.id),
    sb.from('tix_newsletter').select('email, status, source, consent_at, confirmed_at').eq('veranstalter_id', ev.veranstalter_id),
  ]);
  data = { ev, types: types.data, orders: orders.data, tickets: tickets.data, nl: nl.data };
  const paid = data.orders.filter((o) => o.status === 'paid');
  const now = Date.now();
  const pending = data.orders.filter((o) => o.status === 'pending' && new Date(o.expires_at) > now);
  const valid = data.tickets.filter((t) => t.status === 'valid');

  $('k-sold').textContent = valid.length;
  $('k-cap').textContent = `/ ${ev.capacity}`;
  $('k-rev').textContent = euro(paid.reduce((s, o) => s + o.total_cents, 0));
  $('k-in').textContent = valid.filter((t) => t.checked_in_at).length;
  $('k-inp').textContent = valid.length ? `${Math.round((100 * valid.filter((t) => t.checked_in_at).length) / valid.length)} %` : '';
  $('k-nl').textContent = data.nl.filter((n) => n.status === 'confirmed').length;

  const sum = (list, id, f) => list.flatMap((o) => o.tix_order_items).filter((i) => i.ticket_type_id === id).reduce((s, i) => s + f(i), 0);
  $('types').replaceChildren(...data.types.map((t) => td(
    t.name + (t.online ? '' : ' (Abendkasse)'), euro(t.price_cents),
    sum(paid, t.id, (i) => i.quantity), t.quantity_total, sum(pending, t.id, (i) => i.quantity),
    euro(sum(paid, t.id, (i) => i.quantity * i.unit_price_cents)))));

  const typeName = Object.fromEntries(data.types.map((t) => [t.id, t.name]));
  $('orders').replaceChildren(...data.orders.slice(0, 200).map((o) => {
    const st = Object.assign(document.createElement('span'), { className: `st ${o.status}`, textContent: o.status });
    return td(dt(o.created_at), o.name, o.email,
      o.tix_order_items.map((i) => `${i.quantity}× ${typeName[i.ticket_type_id]}`).join(', '), euro(o.total_cents), st);
  }));
  data.typeName = typeName;
  renderPlanung(ev, data.types, paid);
}

function csv(name, rows) {
  const cell = (v) => { v = String(v ?? ''); if (/^[=+\-@]/.test(v)) v = `'${v}`; return `"${v.replace(/"/g, '""')}"`; };
  const text = '\ufeff' + rows.map((r) => r.map(cell).join(';')).join('\r\n'); // Excel-freundlich (BOM + Semikolon)
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([text], { type: 'text/csv' })), download: name });
  a.click();
}

const orderById = () => Object.fromEntries(data.orders.map((o) => [o.id, o]));
$('csv-tickets').onclick = () => {
  const ob = orderById();
  csv(`tickets-${data.ev.name}.csv`, [['Ticket', 'Kategorie', 'Name', 'E-Mail', 'Bestellung', 'Bezahlt am', 'Status', 'Eingecheckt'],
    ...data.tickets.map((t) => [t.token, data.typeName[t.ticket_type_id], t.holder_name, ob[t.order_id]?.email, t.order_id, dt(ob[t.order_id]?.paid_at), t.status, dt(t.checked_in_at)])]);
};
$('csv-orders').onclick = () => csv(`bestellungen-${data.ev.name}.csv`,
  [['Bestellung', 'Datum', 'Name', 'E-Mail', 'Status', 'Betrag (EUR)', 'Newsletter', 'Stripe Payment'],
    ...data.orders.map((o) => [o.id, dt(o.created_at), o.name, o.email, o.status, (o.total_cents / 100).toFixed(2).replace('.', ','), o.newsletter_opt_in ? 'ja' : 'nein', o.stripe_payment_intent])]);
$('csv-nl').onclick = () => csv('newsletter.csv', [['E-Mail', 'Status', 'Quelle', 'Einwilligung', 'Bestätigt'],
  ...data.nl.map((n) => [n.email, n.status, n.source, dt(n.consent_at), dt(n.confirmed_at)])]);
