/**
 * /api/ledger          GET  → the full ledger
 * /api/paid            POST {month, item, paid} → mark or unmark a payment
 *
 * _middleware.js has already verified the Access JWT and put the signed-in
 * email in context.data.email. The browser never sees the Apps Script URL or
 * its secret.
 */

export async function onRequest({ request, env, data, params }) {
  const path = (params.path || []).join('/');
  if (!env.APPS_SCRIPT_URL || !env.APPS_SCRIPT_SECRET) return reply({ ok: false, error: 'not_configured' }, 500);

  let payload;
  if (path === 'ledger' && request.method === 'GET') {
    payload = { action: 'ledger' };
  } else if (path === 'paid' && request.method === 'POST') {
    // Same-origin only: blocks cross-site form posts riding the Access cookie.
    const origin = request.headers.get('Origin');
    if (origin && origin !== new URL(request.url).origin) return reply({ ok: false, error: 'forbidden' }, 403);
    let body;
    try { body = await request.json(); } catch { return reply({ ok: false, error: 'bad_request' }, 400); }
    if (!/^\d{4}-\d{2}$/.test(body.month) || !['insurance', 'car'].includes(body.item)) {
      return reply({ ok: false, error: 'bad_request' }, 400);
    }
    payload = { action: 'setPaid', month: body.month, item: body.item, paid: body.paid === true };
  } else {
    return reply({ ok: false, error: 'not_found' }, 404);
  }

  const res = await fetch(env.APPS_SCRIPT_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...payload, secret: env.APPS_SCRIPT_SECRET, email: data.email }),
    redirect: 'follow'
  });
  let result;
  try { result = await res.json(); } catch { result = { ok: false, error: 'backend_unavailable' }; }
  return reply({ ...result, me: data.email }, result.ok ? 200 : 502);
}

function reply(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
  });
}
