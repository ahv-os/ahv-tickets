import { db, stripe, json, sendTicketMail, requestNewsletter } from './_lib.mjs';

export default async (req) => {
  let event;
  try {
    event = stripe().webhooks.constructEvent(await req.text(), req.headers.get('stripe-signature'), Netlify.env.get('STRIPE_WEBHOOK_SECRET'));
  } catch (e) {
    return json({ error: `Webhook signature: ${e.message}` }, 400);
  }

  const session = event.data.object;
  const orderId = session.metadata?.order_id;
  if (!orderId) return json({ ignored: true });
  const supa = db();

  if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
    if (session.payment_status !== 'paid') return json({ waiting: true }); // z. B. verzögerte Zahlarten
    const { data, error } = await supa.rpc('tix_mark_paid', { p_order: orderId, p_payment_intent: session.payment_intent });
    if (error) return json({ error: error.message }, 500); // Stripe wiederholt
    if (data.newly_paid) {
      try {
        await sendTicketMail(supa, orderId);
      } catch (e) {
        console.error('Ticket-Mail fehlgeschlagen', orderId, e); // Tickets existieren trotzdem; Admin kann neu senden
      }
      const { data: o } = await supa.from('tix_orders')
        .select('email, newsletter_opt_in, veranstalter_id, tix_veranstalter(name)').eq('id', orderId).single();
      if (o?.newsletter_opt_in) {
        await requestNewsletter(supa, o.veranstalter_id, o.tix_veranstalter.name, o.email, 'checkout').catch(console.error);
      }
    }
  }

  if (event.type === 'checkout.session.expired' || event.type === 'checkout.session.async_payment_failed') {
    await supa.from('tix_orders').update({ status: 'expired' }).eq('id', orderId).eq('status', 'pending');
  }

  return json({ received: true });
};

export const config = { path: '/api/stripe-webhook' };
