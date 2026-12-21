import { SUPABASE_URL, SUPABASE_KEY } from './config.js';

const $ = (id) => document.getElementById(id);
const euro = (c) => (c / 100).toLocaleString('de-DE', { style: 'currency', currency: 'EUR' });
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
const fmt = (d, o) => new Date(d).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', ...o });

const slug = location.pathname.split('/')[2] || new URLSearchParams(location.search).get('e');
const cart = {};
let ev;

async function load() {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/tix_public_event`, {
    method: 'POST',
    headers: { apikey: SUPABASE_KEY, 'content-type': 'application/json' },
    body: JSON.stringify({ p_slug: slug }),
  });
  ev = await res.json();
  if (!ev) { $('name').textContent = 'Event nicht gefunden'; return; }

  document.title = `${ev.name} – Tickets`;
  $('genre').textContent = ev.genre || '';
  $('name').textContent = ev.name;
  $('when').textContent = fmt(ev.starts_at, { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' })
    + (ev.doors_at ? ` · Einlass ${fmt(ev.doors_at, { hour: '2-digit', minute: '2-digit' })} Uhr` : '');
  $('where').textContent = ev.venue_name || '';
  $('venue').textContent = [ev.venue_name, ev.venue_address].filter(Boolean).join(' · ');
  $('org').textContent = `Veranstalter: ${ev.veranstalter.name}`;

  $('lineup').replaceChildren(...ev.lineup.map((a) => el('li', {}, a.name, a.info ? el('small', { textContent: a.info }) : '')));
  if (ev.partners.length) {
    $('partners-sec').hidden = false;
    $('partners').replaceChildren(...ev.partners.map((p) => {
      const inner = p.logo ? el('img', { src: p.logo, alt: p.name, loading: 'lazy' }) : p.name;
      return p.url ? el('a', { href: p.url, target: '_blank', rel: 'noopener' }, inner) : el('span', {}, inner);
    }));
  }
  renderTypes();
  countdown();
}

function saleState(t) {
  const now = Date.now();
  if (ev.status !== 'published') return 'Verkauf beendet';
  if (!t.online) return 'Nur Abendkasse';
  if (t.sale_starts_at && now < new Date(t.sale_starts_at)) return `ab ${fmt(t.sale_starts_at, { day: '2-digit', month: '2-digit' })}`;
  if (t.sale_ends_at && now > new Date(t.sale_ends_at)) return 'Vorbei';
  if (t.available <= 0) return 'Ausverkauft';
  return null;
}

function renderTypes() {
  $('types').replaceChildren(...ev.ticket_types.map((t) => {
    const state = saleState(t);
    const max = Math.min(t.max_per_order, t.available);
    const out = el('output', { textContent: cart[t.id] || 0 });
    const change = (d) => { cart[t.id] = Math.max(0, Math.min(max, (cart[t.id] || 0) + d)); out.textContent = cart[t.id]; update(); };
    const tag = state ? el('span', { className: 'tag', textContent: state })
      : t.available <= 50 ? el('span', { className: 'tag hot', textContent: `Nur noch ${t.available}` }) : '';
    return el('div', { className: `tt${state ? ' off' : ''}` },
      el('div', { className: 'info' }, el('div', { className: 'name' }, t.name, tag), t.description ? el('div', { className: 'desc', textContent: t.description }) : ''),
      el('div', { className: 'price', textContent: euro(t.price_cents) }),
      state ? '' : el('div', { className: 'qty' },
        el('button', { type: 'button', textContent: '−', ariaLabel: 'weniger', onclick: () => change(-1) }), out,
        el('button', { type: 'button', textContent: '+', ariaLabel: 'mehr', onclick: () => change(1) })));
  }));
  update();
}

function update() {
  const total = ev.ticket_types.reduce((s, t) => s + (cart[t.id] || 0) * t.price_cents, 0);
  $('total').textContent = euro(total);
  $('pay').disabled = !Object.values(cart).some((q) => q > 0);
}

function countdown() {
  const tick = () => {
    let s = Math.max(0, Math.floor((new Date(ev.starts_at) - Date.now()) / 1000));
    const parts = [['Tage', 86400], ['Std', 3600], ['Min', 60], ['Sek', 1]].map(([l, n]) => { const v = Math.floor(s / n); s %= n; return [l, v]; });
    $('countdown').replaceChildren(...parts.map(([l, v]) => el('div', {}, el('b', { textContent: String(v).padStart(2, '0') }), el('span', { textContent: l }))));
  };
  tick(); setInterval(tick, 1000);
}

$('buy').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  $('err').textContent = '';
  if (!f.name.value.trim() || !f.email.checkValidity()) return ($('err').textContent = 'Bitte Name und gültige E-Mail angeben.');
  if (!f.agb.checked) return ($('err').textContent = 'Bitte AGB und Datenschutz bestätigen.');
  $('pay').disabled = true; $('pay').textContent = 'Weiter zur Zahlung …';
  const items = Object.entries(cart).filter(([, q]) => q > 0).map(([ticket_type_id, quantity]) => ({ ticket_type_id, quantity }));
  const res = await fetch('/api/checkout', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ event_id: ev.id, items, name: f.name.value, email: f.email.value, newsletter: f.newsletter.checked }),
  });
  const data = await res.json().catch(() => ({}));
  if (data.url) return location.assign(data.url);
  $('err').textContent = data.error || 'Etwas ist schiefgelaufen. Bitte nochmal versuchen.';
  $('pay').textContent = 'Zahlungspflichtig bestellen';
  load();
});

$('nl').addEventListener('submit', async (e) => {
  e.preventDefault();
  const res = await fetch('/api/newsletter', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: e.target.email.value, veranstalter_id: ev.veranstalter.id }),
  });
  const data = await res.json().catch(() => ({}));
  $('nl-msg').textContent = res.ok ? 'Fast geschafft – bitte bestätige den Link in deinem Postfach.' : (data.error || 'Fehler – bitte nochmal versuchen.');
  if (res.ok) e.target.reset();
});

if (new URLSearchParams(location.search).has('cancelled')) $('cancelled').hidden = false;
load();
