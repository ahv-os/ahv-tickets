# AHV Tickets

Eigenes Ticketsystem (mandantenfähig). Statische Seiten + Netlify Functions + Supabase + Stripe + Resend.

| Pfad | Was |
|---|---|
| `/e/<slug>` | Event-Landingpage + Checkout |
| `/t/<token>` | Ticket-Seite (QR, zum Home-Bildschirm) |
| `/admin.html` | Dashboard (Login per 6-stelligem Code) |
| `/scan.html` | Einlass-Scanner (Handy-Kamera) |
| `/api/checkout` · `/api/stripe-webhook` · `/api/ticket` · `/api/newsletter` | Functions |

## Daten
Supabase-Projekt **AHVOS**, Tabellen `tix_*` (Migrationen in `supabase/migrations/`, bereits eingespielt).
Event/Preise/Line-up ändern: Supabase → Table Editor → `tix_events` / `tix_ticket_types`.
`lineup` = `[{"name":"DJ X","info":"Live"}]`, `partners` = `[{"name":"X","url":"https://…","logo":"https://…"}]`.

## Team-Zugang (Admin/Scanner)
1. Supabase → Authentication → Users → „Add user“ (E-Mail, „Auto confirm“).
2. SQL Editor:
```sql
insert into tix_members (user_id, veranstalter_id, role)
select u.id, v.id, 'admin'            -- oder 'scanner'
from auth.users u, tix_veranstalter v
where u.email = 'name@domain.de' and v.slug = 'ahv';
```

## Umgebungsvariablen (Netlify)
Siehe `.env.example`. Secrets nie ins Repo.

## Stripe-Webhook
Endpoint `https://<domain>/api/stripe-webhook`, Events: `checkout.session.completed`, `checkout.session.expired`,
`checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`.
