import { db, json, isEmail, requestNewsletter } from './_lib.mjs';

// POST /api/newsletter {email, veranstalter_id}                -> Bestätigungsmail
// GET  /api/newsletter?action=confirm|unsubscribe&token=...    -> Status setzen, weiterleiten
export default async (req) => {
  const supa = db();

  if (req.method === 'POST') {
    const { email, veranstalter_id } = await req.json().catch(() => ({}));
    if (!isEmail(email)) return json({ error: 'Bitte gültige E-Mail angeben.' }, 400);
    const { data: v } = await supa.from('tix_veranstalter').select('id, name').eq('id', veranstalter_id).maybeSingle();
    if (!v) return json({ error: 'Unbekannter Veranstalter' }, 400);
    await requestNewsletter(supa, v.id, v.name, email, 'landingpage');
    return json({ ok: true });
  }

  const url = new URL(req.url);
  const token = url.searchParams.get('token') || '';
  const action = url.searchParams.get('action');
  if (!/^[0-9a-f]{32}$/.test(token) || !['confirm', 'unsubscribe'].includes(action)) {
    return Response.redirect(new URL('/newsletter.html?s=error', url), 302);
  }
  const patch = action === 'confirm'
    ? { status: 'confirmed', confirmed_at: new Date().toISOString() }
    : { status: 'unsubscribed' };
  const { data } = await supa.from('tix_newsletter').update(patch).eq('token', token).select('id');
  const s = data?.length ? (action === 'confirm' ? 'confirmed' : 'unsubscribed') : 'error';
  return Response.redirect(new URL(`/newsletter.html?s=${s}`, url), 302);
};

export const config = { path: '/api/newsletter' };
