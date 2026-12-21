-- AHV Tickets – Schema (Präfix tix_, mandantenfähig über veranstalter_id)

create table tix_veranstalter (
  id uuid primary key default gen_random_uuid(),
  slug text unique not null,
  name text not null,
  email text,
  created_at timestamptz not null default now()
);

create table tix_members (
  user_id uuid not null references auth.users(id) on delete cascade,
  veranstalter_id uuid not null references tix_veranstalter(id) on delete cascade,
  role text not null check (role in ('admin','scanner')),
  primary key (user_id, veranstalter_id)
);

create table tix_events (
  id uuid primary key default gen_random_uuid(),
  veranstalter_id uuid not null references tix_veranstalter(id) on delete cascade,
  slug text unique not null,
  name text not null,
  starts_at timestamptz not null,
  doors_at timestamptz,
  ends_at timestamptz,
  venue_name text,
  venue_address text,
  description text,
  genre text,
  lineup jsonb not null default '[]',    -- [{name, info}]
  partners jsonb not null default '[]',  -- [{name, url, logo}]
  capacity int not null check (capacity > 0),
  status text not null default 'draft' check (status in ('draft','published','closed')),
  created_at timestamptz not null default now()
);

create table tix_ticket_types (
  id uuid primary key default gen_random_uuid(),
  veranstalter_id uuid not null references tix_veranstalter(id) on delete cascade,
  event_id uuid not null references tix_events(id) on delete cascade,
  name text not null,
  description text,
  price_cents int not null check (price_cents >= 0),
  quantity_total int not null check (quantity_total >= 0),
  max_per_order int not null default 10,
  online boolean not null default true,  -- false = nur Abendkasse
  sale_starts_at timestamptz,
  sale_ends_at timestamptz,
  sort int not null default 0
);

create table tix_orders (
  id uuid primary key default gen_random_uuid(),
  veranstalter_id uuid not null references tix_veranstalter(id),
  event_id uuid not null references tix_events(id),
  email text not null,
  name text not null,
  status text not null default 'pending' check (status in ('pending','paid','expired','cancelled','refunded')),
  total_cents int not null,
  newsletter_opt_in boolean not null default false,
  stripe_session_id text unique,
  stripe_payment_intent text,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  paid_at timestamptz
);
create index on tix_orders (event_id, status);

create table tix_order_items (
  order_id uuid not null references tix_orders(id) on delete cascade,
  ticket_type_id uuid not null references tix_ticket_types(id),
  veranstalter_id uuid not null references tix_veranstalter(id),
  quantity int not null check (quantity > 0),
  unit_price_cents int not null,
  primary key (order_id, ticket_type_id)
);
create index on tix_order_items (ticket_type_id);

create table tix_tickets (
  id uuid primary key default gen_random_uuid(),
  veranstalter_id uuid not null references tix_veranstalter(id),
  event_id uuid not null references tix_events(id),
  order_id uuid not null references tix_orders(id) on delete cascade,
  ticket_type_id uuid not null references tix_ticket_types(id),
  token text unique not null default encode(extensions.gen_random_bytes(16), 'hex'),
  holder_name text,
  status text not null default 'valid' check (status in ('valid','void')),
  checked_in_at timestamptz,
  checked_in_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);
create index on tix_tickets (event_id);
create index on tix_tickets (order_id);

create table tix_newsletter (
  id uuid primary key default gen_random_uuid(),
  veranstalter_id uuid not null references tix_veranstalter(id) on delete cascade,
  email text not null,
  status text not null default 'pending' check (status in ('pending','confirmed','unsubscribed')),
  token text unique not null default encode(extensions.gen_random_bytes(16), 'hex'),
  source text,
  consent_at timestamptz not null default now(),
  confirmed_at timestamptz,
  unique (veranstalter_id, email)
);

-- ---------- Helfer ----------
create function tix_is_member(p_veranstalter uuid, p_roles text[])
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from tix_members
    where user_id = auth.uid() and veranstalter_id = p_veranstalter and role = any(p_roles));
$$;

-- belegte Plätze je Ticketart (bezahlt + offene Reservierungen)
create function tix_used(p_type uuid)
returns int language sql stable security definer set search_path = public as $$
  select coalesce(sum(i.quantity), 0)::int
  from tix_order_items i join tix_orders o on o.id = i.order_id
  where i.ticket_type_id = p_type
    and (o.status = 'paid' or (o.status = 'pending' and o.expires_at > now()));
$$;

create function tix_event_used(p_event uuid)
returns int language sql stable security definer set search_path = public as $$
  select coalesce(sum(i.quantity), 0)::int
  from tix_order_items i join tix_orders o on o.id = i.order_id
  where o.event_id = p_event
    and (o.status = 'paid' or (o.status = 'pending' and o.expires_at > now()));
$$;

-- ---------- Öffentlich: Eventdaten + Verfügbarkeit ----------
create function tix_public_event(p_slug text)
returns json language plpgsql stable security definer set search_path = public as $$
declare e tix_events; v tix_veranstalter; left_event int;
begin
  select * into e from tix_events where slug = p_slug and status in ('published','closed');
  if not found then return null; end if;
  select * into v from tix_veranstalter where id = e.veranstalter_id;
  left_event := e.capacity - tix_event_used(e.id);
  return json_build_object(
    'id', e.id, 'slug', e.slug, 'name', e.name, 'starts_at', e.starts_at, 'doors_at', e.doors_at,
    'ends_at', e.ends_at, 'venue_name', e.venue_name, 'venue_address', e.venue_address,
    'description', e.description, 'genre', e.genre, 'lineup', e.lineup, 'partners', e.partners,
    'status', e.status, 'veranstalter', json_build_object('id', v.id, 'name', v.name),
    'ticket_types', coalesce((
      select json_agg(json_build_object(
        'id', t.id, 'name', t.name, 'description', t.description, 'price_cents', t.price_cents,
        'max_per_order', t.max_per_order, 'online', t.online,
        'sale_starts_at', t.sale_starts_at, 'sale_ends_at', t.sale_ends_at,
        'available', greatest(0, least(t.quantity_total - tix_used(t.id), left_event))
      ) order by t.sort)
      from tix_ticket_types t where t.event_id = e.id), '[]'::json)
  );
end $$;

-- ---------- Server (service_role): Bestellung reservieren ----------
create function tix_create_order(p_event uuid, p_items jsonb, p_email text, p_name text, p_newsletter boolean, p_minutes int)
returns json language plpgsql security definer set search_path = public as $$
declare e tix_events; t tix_ticket_types; it jsonb; q int; total int := 0; n int := 0; oid uuid;
begin
  select * into e from tix_events where id = p_event and status = 'published' for update; -- serialisiert Käufe pro Event
  if not found then raise exception 'event_not_on_sale'; end if;

  for it in select * from jsonb_array_elements(p_items) loop
    q := (it->>'quantity')::int;
    if q is null or q <= 0 then continue; end if;
    select * into t from tix_ticket_types where id = (it->>'ticket_type_id')::uuid and event_id = e.id;
    if not found or not t.online then raise exception 'invalid_ticket_type'; end if;
    if (t.sale_starts_at is not null and now() < t.sale_starts_at)
       or (t.sale_ends_at is not null and now() > t.sale_ends_at) then raise exception 'not_on_sale:%', t.name; end if;
    if q > t.max_per_order then raise exception 'too_many:%', t.name; end if;
    if tix_used(t.id) + q > t.quantity_total then raise exception 'sold_out:%', t.name; end if;
    total := total + q * t.price_cents; n := n + q;
  end loop;
  if n = 0 then raise exception 'empty_order'; end if;
  if tix_event_used(e.id) + n > e.capacity then raise exception 'sold_out:Event'; end if;

  insert into tix_orders (veranstalter_id, event_id, email, name, total_cents, newsletter_opt_in, expires_at)
  values (e.veranstalter_id, e.id, lower(trim(p_email)), trim(p_name), total, p_newsletter, now() + make_interval(mins => p_minutes))
  returning id into oid;

  insert into tix_order_items (order_id, ticket_type_id, veranstalter_id, quantity, unit_price_cents)
  select oid, t2.id, e.veranstalter_id, sum((x->>'quantity')::int), t2.price_cents
  from jsonb_array_elements(p_items) x join tix_ticket_types t2 on t2.id = (x->>'ticket_type_id')::uuid
  where (x->>'quantity')::int > 0 group by t2.id, t2.price_cents;

  return json_build_object('order_id', oid, 'total_cents', total, 'items', (
    select json_agg(json_build_object('name', tt.name, 'unit_price_cents', i.unit_price_cents, 'quantity', i.quantity))
    from tix_order_items i join tix_ticket_types tt on tt.id = i.ticket_type_id where i.order_id = oid));
end $$;

-- ---------- Server (service_role): Zahlung verbuchen, Tickets erzeugen (idempotent) ----------
create function tix_mark_paid(p_order uuid, p_payment_intent text)
returns json language plpgsql security definer set search_path = public as $$
declare o tix_orders; i record; newly boolean := false;
begin
  select * into o from tix_orders where id = p_order for update;
  if not found then raise exception 'order_not_found'; end if;
  if o.status <> 'paid' then
    update tix_orders set status = 'paid', paid_at = now(), stripe_payment_intent = p_payment_intent where id = o.id;
    for i in select * from tix_order_items where order_id = o.id loop
      insert into tix_tickets (veranstalter_id, event_id, order_id, ticket_type_id, holder_name)
      select o.veranstalter_id, o.event_id, o.id, i.ticket_type_id, o.name from generate_series(1, i.quantity);
    end loop;
    newly := true;
  end if;
  return json_build_object('newly_paid', newly);
end $$;

-- ---------- Scanner: Check-in (atomar, kein Doppel-Einlass) ----------
create function tix_check_in(p_token text, p_event uuid)
returns json language plpgsql security definer set search_path = public as $$
declare t tix_tickets; tname text;
begin
  select * into t from tix_tickets where token = lower(trim(p_token)) for update;
  if not found or not tix_is_member(t.veranstalter_id, array['admin','scanner']) then
    return json_build_object('result', 'invalid');
  end if;
  select name into tname from tix_ticket_types where id = t.ticket_type_id;
  if t.event_id <> p_event then return json_build_object('result', 'wrong_event', 'type', tname); end if;
  if t.status <> 'valid' then return json_build_object('result', 'void', 'type', tname); end if;
  if t.checked_in_at is not null then
    return json_build_object('result', 'already', 'type', tname, 'name', t.holder_name, 'checked_in_at', t.checked_in_at);
  end if;
  update tix_tickets set checked_in_at = now(), checked_in_by = auth.uid() where id = t.id;
  return json_build_object('result', 'ok', 'type', tname, 'name', t.holder_name);
end $$;

create function tix_checkin_stats(p_event uuid)
returns json language sql stable security definer set search_path = public as $$
  select json_build_object('checked_in', count(*) filter (where checked_in_at is not null), 'total', count(*))
  from tix_tickets where event_id = p_event and status = 'valid'
    and tix_is_member(veranstalter_id, array['admin','scanner']);
$$;

-- ---------- Rechte ----------
revoke execute on function tix_is_member(uuid, text[]), tix_used(uuid), tix_event_used(uuid),
  tix_public_event(text), tix_create_order(uuid, jsonb, text, text, boolean, int),
  tix_mark_paid(uuid, text), tix_check_in(text, uuid), tix_checkin_stats(uuid)
  from public, anon, authenticated;
grant execute on function tix_public_event(text) to anon, authenticated;
grant execute on function tix_check_in(text, uuid), tix_checkin_stats(uuid), tix_is_member(uuid, text[]) to authenticated;
-- tix_create_order, tix_mark_paid, tix_used, tix_event_used: nur service_role

-- ---------- Row Level Security ----------
alter table tix_veranstalter enable row level security;
alter table tix_members      enable row level security;
alter table tix_events       enable row level security;
alter table tix_ticket_types enable row level security;
alter table tix_orders       enable row level security;
alter table tix_order_items  enable row level security;
alter table tix_tickets      enable row level security;
alter table tix_newsletter   enable row level security;

create policy members_read on tix_veranstalter for select to authenticated
  using (tix_is_member(id, array['admin','scanner']));
create policy own_membership on tix_members for select to authenticated
  using (user_id = auth.uid());
create policy members_read on tix_events for select to authenticated
  using (tix_is_member(veranstalter_id, array['admin','scanner']));
create policy admin_read on tix_ticket_types for select to authenticated
  using (tix_is_member(veranstalter_id, array['admin']));
create policy admin_read on tix_orders for select to authenticated
  using (tix_is_member(veranstalter_id, array['admin']));
create policy admin_read on tix_order_items for select to authenticated
  using (tix_is_member(veranstalter_id, array['admin']));
create policy admin_read on tix_tickets for select to authenticated
  using (tix_is_member(veranstalter_id, array['admin']));
create policy admin_read on tix_newsletter for select to authenticated
  using (tix_is_member(veranstalter_id, array['admin']));
-- Schreiben läuft ausschließlich über Netlify Functions (service_role) bzw. die RPCs oben.
