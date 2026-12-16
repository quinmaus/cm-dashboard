/**
 * Runs before every request to this Pages project: static files and /api alike.
 *
 * Cloudflare Access blocks everyone except the allowed emails at the edge. This
 * middleware checks again: it verifies the signed Access JWT and the email on
 * it, so the *.pages.dev address, preview deployments, or a mistake in the
 * Access policy can never expose the ledger. It fails closed: any missing
 * setting means 403.
 *
 * Environment variables (Pages → Settings → Variables and Secrets):
 *   ACCESS_TEAM_DOMAIN  e.g. https://yourteam.cloudflareaccess.com
 *   ACCESS_AUD          the Access application's Audience (AUD) tag
 *   ALLOWED_EMAILS      comma-separated, e.g. you@gmail.com,dad@gmail.com
 *   APPS_SCRIPT_URL     the Apps Script web app /exec URL   (used by /api)
 *   APPS_SCRIPT_SECRET  the secret printed by setup()       (used by /api)
 */

let certCache = { url: '', keys: null, fetchedAt: 0 };

export async function onRequest(context) {
  const { request, env } = context;
  const email = await verifiedEmail(request, env);
  if (!email) return forbidden();
  context.data.email = email;
  const response = await context.next();
  const headers = new Headers(response.headers);
  headers.set('Cache-Control', 'no-store, private');
  headers.set('X-Robots-Tag', 'noindex, nofollow');
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function forbidden() {
  return new Response('Forbidden', {
    status: 403,
    headers: { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }
  });
}

export async function verifiedEmail(request, env, now = Date.now()) {
  const team = String(env.ACCESS_TEAM_DOMAIN || '').replace(/\/+$/, '');
  const aud = String(env.ACCESS_AUD || '');
  const allowed = String(env.ALLOWED_EMAILS || '')
    .split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  if (!/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(team) || !aud || !allowed.length) return null;

  const token = request.headers.get('Cf-Access-Jwt-Assertion');
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;

  let header, payload;
  try {
    header = JSON.parse(b64urlText(parts[0]));
    payload = JSON.parse(b64urlText(parts[1]));
  } catch {
    return null;
  }
  if (header.alg !== 'RS256' || !header.kid) return null;

  const jwk = await findKey(team, header.kid, env.__fetch || fetch);
  if (!jwk) return null;
  const key = await crypto.subtle.importKey(
    'jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']
  );
  const valid = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5', key, b64urlBytes(parts[2]),
    new TextEncoder().encode(parts[0] + '.' + parts[1])
  );
  if (!valid) return null;

  const seconds = Math.floor(now / 1000);
  if (typeof payload.exp !== 'number' || payload.exp < seconds) return null;
  if (typeof payload.nbf === 'number' && payload.nbf > seconds + 60) return null;
  if (payload.iss !== team) return null;
  const auds = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!auds.includes(aud)) return null;

  const email = String(payload.email || '').toLowerCase();
  if (!email || !allowed.includes(email)) return null;
  return email;
}

async function findKey(team, kid, fetchImpl) {
  const url = team + '/cdn-cgi/access/certs';
  const fresh = certCache.url === url && Date.now() - certCache.fetchedAt < 10 * 60 * 1000;
  let key = fresh && certCache.keys.find(k => k.kid === kid);
  if (key) return key;
  const res = await fetchImpl(url);
  if (!res.ok) return null;
  const body = await res.json();
  certCache = { url, keys: Array.isArray(body.keys) ? body.keys : [], fetchedAt: Date.now() };
  return certCache.keys.find(k => k.kid === kid) || null;
}

function b64urlBytes(s) {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function b64urlText(s) {
  return new TextDecoder().decode(b64urlBytes(s));
}
