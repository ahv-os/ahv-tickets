// Kalkulation. Alle Beträge in Cent.
// ev: {vat_rate, fee_percent, fee_fixed_cents}
// lines: [{price_cents, qty, online}]
// costs: [{kind: 'fix'|'per_ticket'|'percent', amount (€ bzw. %)}]
export function calc(ev, lines, costs) {
  const vat = Number(ev.vat_rate) / 100;
  let tickets = 0, gross = 0, net = 0, fees = 0;
  for (const l of lines) {
    const g = l.qty * l.price_cents;
    tickets += l.qty;
    gross += g;
    net += g / (1 + vat);
    if (l.online && l.price_cents > 0) fees += l.qty * (l.price_cents * Number(ev.fee_percent) / 100 + ev.fee_fixed_cents);
  }
  const sum = (kind) => costs.filter((c) => c.kind === kind).reduce((s, c) => s + Number(c.amount || 0), 0);
  const fix = sum('fix') * 100;
  const perTicket = sum('per_ticket') * 100 * tickets;
  const percent = (sum('percent') / 100) * net;
  const costTotal = fix + perTicket + percent;
  const revenue = net - fees; // Erlös nach MwSt und Zahlungsgebühren
  return { tickets, gross, vat: gross - net, fees, revenue, fix, perTicket, percent, costTotal, profit: revenue - costTotal };
}

// Ab wie vielen Tickets (im Verkaufsmix `lines`) ist das Event bezahlt? null = nie.
export function breakEven(ev, lines, costs) {
  const r = calc(ev, lines, costs);
  if (!r.tickets) return null;
  const marginPerTicket = (r.revenue - r.perTicket - r.percent) / r.tickets;
  return marginPerTicket > 0 ? Math.ceil(r.fix / marginPerTicket) : null;
}
