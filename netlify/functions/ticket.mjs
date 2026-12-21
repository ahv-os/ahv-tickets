import { db, json, qrPng } from './_lib.mjs';

// GET /api/ticket?t=TOKEN        -> Ticketdaten (JSON)
// GET /api/ticket?t=TOKEN&qr=1   -> QR-Code als PNG
export default async (req) => {
  const token = new URL(req.url).searchParams.get('t') || '';
  if (!/^[0-9a-f]{32}$/.test(token)) return json({ error: 'not_found' }, 404);

  const { data: t } = await db().from('tix_tickets')
    .select('token, holder_name, status, checked_in_at, tix_ticket_types(name), tix_events(name, slug, starts_at, doors_at, venue_name, venue_address)')
    .eq('token', token).maybeSingle();
  if (!t) return json({ error: 'not_found' }, 404);

  if (new URL(req.url).searchParams.has('qr')) {
    return new Response(await qrPng(token), { headers: { 'content-type': 'image/png', 'cache-control': 'private, max-age=86400' } });
  }
  return json({
    token: t.token, holder_name: t.holder_name, status: t.status, checked_in_at: t.checked_in_at,
    type: t.tix_ticket_types.name, event: t.tix_events,
  });
};

export const config = { path: '/api/ticket' };
