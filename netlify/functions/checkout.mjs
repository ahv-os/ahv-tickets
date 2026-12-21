import { db, stripe, siteUrl, json, isEmail } from './_lib.mjs';

const HOLD_MINUTES = 35; // Stripe-Session läuft nach 30 Min ab, Reservierung 5 Min länger

const ERRORS = {
  sold_out: 'Leider ausverkauft',
  too_many: 'Zu viele Tickets pro Bestellung',
  not_on_sale: 'Aktuell nicht im Verkauf',
  invalid_ticket_type: 'Ungültige Ticketart',
  empty_order: 'Bitte mindestens ein Ticket wählen',
  event_not_on_sale: 'Event nicht im Verkauf',
};

export default async (req) => {
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  const { event_id, items, email, name, newsletter } = await req.json().catch(() => ({}));
  if (!isEmail(email) || !name?.trim() || !Array.isArray(items) || items.length > 10) {
    return json({ error: 'Bitte Name, E-Mail und Tickets angeben.' }, 400);
  }

  const supa = db();
  const { data: order, error } = await supa.rpc('tix_create_order', {
    p_event: event_id, p_items: items, p_email: email, p_name: name.slice(0, 120),
    p_newsletter: !!newsletter, p_minutes: HOLD_MINUTES,
  });
  if (error) {
    const [code, detail] = error.message.split(':');
    return json({ error: ERRORS[code] ? `${ERRORS[code]}${detail ? `: ${detail}` : ''}` : 'Bestellung fehlgeschlagen' }, 409);
  }

  const { data: ev } = await supa.from('tix_events').select('slug, name').eq('id', event_id).single();
  try {
    const session = await stripe().checkout.sessions.create({
      mode: 'payment',
      locale: 'de',
      customer_email: email,
      client_reference_id: order.order_id,
      metadata: { order_id: order.order_id },
      payment_intent_data: { metadata: { order_id: order.order_id } },
      expires_at: Math.floor(Date.now() / 1000) + 30 * 60,
      line_items: order.items.map((i) => ({
        quantity: i.quantity,
        price_data: { currency: 'eur', unit_amount: i.unit_price_cents, product_data: { name: `${ev.name} – ${i.name}` } },
      })),
      success_url: `${siteUrl()}/success.html?o=${order.order_id}`,
      cancel_url: `${siteUrl()}/e/${ev.slug}?cancelled=1`,
    });
    await supa.from('tix_orders').update({ stripe_session_id: session.id }).eq('id', order.order_id);
    return json({ url: session.url });
  } catch (e) {
    console.error(e);
    await supa.from('tix_orders').update({ status: 'cancelled' }).eq('id', order.order_id);
    return json({ error: 'Zahlung konnte nicht gestartet werden.' }, 502);
  }
};

export const config = { path: '/api/checkout' };
