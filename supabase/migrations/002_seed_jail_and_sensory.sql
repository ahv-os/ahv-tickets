-- Erster Veranstalter + erstes Event. Preise/Kontingente/Uhrzeit = PLATZHALTER, bitte bestätigen.
with v as (
  insert into tix_veranstalter (slug, name, email)
  values ('ahv', 'AD&HD Visions', null) returning id
), e as (
  insert into tix_events (veranstalter_id, slug, name, starts_at, doors_at, venue_name, venue_address,
                          description, genre, lineup, partners, capacity, status)
  select id, 'jail-and-sensory', 'Jail & Sensory',
         '2027-04-24 22:00 Europe/Berlin', '2027-04-24 22:00 Europe/Berlin',
         'Factory Magdeburg', 'Magdeburg (Adresse folgt)',
         'Eine Nacht Hardtekk & Techno in der Factory Magdeburg.', 'Hardtekk / Techno',
         '[{"name":"TBA"},{"name":"TBA"},{"name":"TBA"}]', '[]', 1000, 'published'
  from v returning id, veranstalter_id
)
insert into tix_ticket_types (veranstalter_id, event_id, name, description, price_cents, quantity_total, online, sort)
select veranstalter_id, id, x.name, x.descr, x.price, x.qty, x.online, x.sort from e,
  (values ('Early Bird', 'Limitiert – schnell sein.', 1500, 200, true, 1),
          ('Regular',    null,                        2000, 600, true, 2),
          ('Abendkasse', 'Nur vor Ort, solange verfügbar.', 2500, 200, false, 3)
  ) as x(name, descr, price, qty, online, sort);
