-- Planung & Kalkulation: Kosten je Event, Plan-Verkäufe, Steuer/Gebühren-Annahmen

alter table tix_events
  add column vat_rate numeric(5,2) not null default 19,       -- MwSt in %, mit Steuerberater klären
  add column fee_percent numeric(5,2) not null default 1.5,   -- Zahlungsgebühr in % (nur Online-Verkauf)
  add column fee_fixed_cents int not null default 25;         -- Zahlungsgebühr fix pro Bestellung/Ticket

alter table tix_ticket_types
  add column plan_sold int not null default 0 check (plan_sold >= 0);

create table tix_costs (
  id uuid primary key default gen_random_uuid(),
  veranstalter_id uuid not null references tix_veranstalter(id) on delete cascade,
  event_id uuid not null references tix_events(id) on delete cascade,
  label text not null,
  kind text not null default 'fix' check (kind in ('fix','per_ticket','percent')),
  amount numeric(12,2) not null default 0,  -- € (fix / pro Ticket) bzw. % vom Netto-Umsatz
  note text,
  sort int not null default 0,
  created_at timestamptz not null default now()
);
create index on tix_costs (event_id);
alter table tix_costs enable row level security;

create policy admin_all on tix_costs for all to authenticated
  using (tix_is_member(veranstalter_id, array['admin']))
  with check (tix_is_member(veranstalter_id, array['admin']));

-- Admins dürfen nur die Planungsfelder ändern (Spaltenrechte + Policy)
revoke update on tix_events, tix_ticket_types from authenticated;
grant update (vat_rate, fee_percent, fee_fixed_cents) on tix_events to authenticated;
grant update (price_cents, quantity_total, plan_sold) on tix_ticket_types to authenticated;

create policy admin_update on tix_events for update to authenticated
  using (tix_is_member(veranstalter_id, array['admin']))
  with check (tix_is_member(veranstalter_id, array['admin']));
create policy admin_update on tix_ticket_types for update to authenticated
  using (tix_is_member(veranstalter_id, array['admin']))
  with check (tix_is_member(veranstalter_id, array['admin']));
