import { sb } from './auth.js';
import { calc, breakEven } from './calc.js';

const $ = (id) => document.getElementById(id);
const euro = (c) => (c / 100).toLocaleString('de-DE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
const num = (v) => Number(String(v).replace(',', '.')) || 0;
const KINDS = { fix: 'Fix (€)', per_ticket: 'Pro Ticket (€)', percent: '% vom Netto-Umsatz' };

let ctx; // { ev, types, costs, soldByType }

const input = (value, onchange, attrs = {}) => {
  const i = Object.assign(document.createElement('input'), { value, ...attrs });
  i.onchange = () => onchange(i.value);
  return i;
};
const row = (...cells) => { const tr = document.createElement('tr'); for (const c of cells) tr.insertCell().append(c); return tr; };
const flash = (msg) => { $('p-status').textContent = msg; setTimeout(() => ($('p-status').textContent = ''), 2000); };

async function save(promise) {
  const { error } = await promise;
  flash(error ? `Fehler: ${error.message}` : 'Gespeichert ✓');
  renderResult();
}

export async function renderPlanung(ev, types, paidOrders) {
  const { data: costs } = await sb.from('tix_costs').select('*').eq('event_id', ev.id).order('sort').order('created_at');
  const soldByType = {};
  for (const i of paidOrders.flatMap((o) => o.tix_order_items)) soldByType[i.ticket_type_id] = (soldByType[i.ticket_type_id] || 0) + i.quantity;
  ctx = { ev, types, costs: costs || [], soldByType };

  // Annahmen
  $('p-vat').replaceChildren(input(ev.vat_rate, (v) => { ev.vat_rate = num(v); save(sb.from('tix_events').update({ vat_rate: ev.vat_rate }).eq('id', ev.id)); }, { inputMode: 'decimal' }));
  $('p-feep').replaceChildren(input(ev.fee_percent, (v) => { ev.fee_percent = num(v); save(sb.from('tix_events').update({ fee_percent: ev.fee_percent }).eq('id', ev.id)); }, { inputMode: 'decimal' }));
  $('p-feef').replaceChildren(input((ev.fee_fixed_cents / 100).toFixed(2), (v) => { ev.fee_fixed_cents = Math.round(num(v) * 100); save(sb.from('tix_events').update({ fee_fixed_cents: ev.fee_fixed_cents }).eq('id', ev.id)); }, { inputMode: 'decimal' }));

  // Kategorien
  $('p-types').replaceChildren(...types.map((t) => {
    const upd = (patch) => { Object.assign(t, patch); save(sb.from('tix_ticket_types').update(patch).eq('id', t.id)); };
    return row(t.name + (t.online || /abendkasse/i.test(t.name) ? '' : ' (Abendkasse)'),
      input((t.price_cents / 100).toFixed(2), (v) => upd({ price_cents: Math.round(num(v) * 100) }), { inputMode: 'decimal' }),
      input(t.quantity_total, (v) => upd({ quantity_total: Math.max(0, Math.round(num(v))) }), { inputMode: 'numeric' }),
      input(t.plan_sold, (v) => upd({ plan_sold: Math.max(0, Math.round(num(v))) }), { inputMode: 'numeric' }),
      String(soldByType[t.id] || 0));
  }));

  renderCosts();
  renderResult();
}

function renderCosts() {
  $('p-costs').replaceChildren(...ctx.costs.map((c) => {
    const upd = (patch) => { Object.assign(c, patch); save(sb.from('tix_costs').update(patch).eq('id', c.id)); };
    const kind = document.createElement('select');
    kind.append(...Object.entries(KINDS).map(([k, l]) => new Option(l, k, false, k === c.kind)));
    kind.onchange = () => upd({ kind: kind.value });
    const del = Object.assign(document.createElement('button'), { className: 'link', textContent: 'löschen' });
    del.onclick = async () => { ctx.costs = ctx.costs.filter((x) => x !== c); renderCosts(); save(sb.from('tix_costs').delete().eq('id', c.id)); };
    return row(input(c.label, (v) => upd({ label: v })), kind, input(c.amount, (v) => upd({ amount: num(v) }), { inputMode: 'decimal' }), del);
  }));
}

$('p-add').onclick = async () => {
  const { data, error } = await sb.from('tix_costs')
    .insert({ veranstalter_id: ctx.ev.veranstalter_id, event_id: ctx.ev.id, label: 'Neue Position', sort: ctx.costs.length })
    .select().single();
  if (error) return flash(`Fehler: ${error.message}`);
  ctx.costs.push(data); renderCosts();
  $('p-costs').lastElementChild.querySelector('input').select();
};

function renderResult() {
  const { ev, types, costs, soldByType } = ctx;
  const mix = (qty) => types.map((t) => ({ price_cents: t.price_cents, online: t.online, qty: qty(t) }));
  const scenarios = [
    ['Aktuell verkauft', mix((t) => soldByType[t.id] || 0)],
    ['Plan', mix((t) => t.plan_sold)],
    ['50 % Auslastung', mix((t) => Math.round(t.quantity_total * 0.5))],
    ['75 % Auslastung', mix((t) => Math.round(t.quantity_total * 0.75))],
    ['100 % Auslastung', mix((t) => t.quantity_total)],
  ];
  const plan = calc(ev, scenarios[1][1], costs);
  const be = breakEven(ev, scenarios[1][1].some((l) => l.qty) ? scenarios[1][1] : scenarios[4][1], costs);

  $('p-kpi-rev').textContent = euro(plan.gross);
  $('p-kpi-cost').textContent = euro(plan.costTotal);
  $('p-kpi-profit').textContent = euro(plan.profit);
  $('p-kpi-profit').style.color = plan.profit >= 0 ? '#166534' : '#dc2626';
  $('p-kpi-be').textContent = be === null ? 'nie' : `${be} Tickets`;
  const contingent = types.reduce((s, t) => s + t.quantity_total, 0);
  $('p-kpi-be-sub').textContent = be === null ? 'Kosten pro Ticket zu hoch' : `= ${Math.round((100 * be) / Math.max(1, contingent))} % der Kontingente`;

  $('p-scen').replaceChildren(...scenarios.map(([name, lines]) => {
    const r = calc(ev, lines, costs);
    const res = Object.assign(document.createElement('b'), { textContent: euro(r.profit) });
    res.style.color = r.profit >= 0 ? '#166534' : '#dc2626';
    return row(name, String(r.tickets), euro(r.gross), euro(r.vat), euro(r.fees), euro(r.costTotal), res);
  }));
}
