// Roomier storage for CM Apps. Only the Apps Script backend (apps-script/Storage.js) calls it, after its
// own access checks. Everything is in one Durable Object, so a read always sees the latest write.
import {DurableObject} from 'cloudflare:workers';

const MAX_REQUEST = 8000000;
const MAX_VALUE = 1000000;
const encoder = new TextEncoder();

export default {
  async fetch(request, env) {
    // No website may call this, only a server.
    if (request.method !== 'POST' || request.headers.has('Origin') || new URL(request.url).pathname !== '/')
      return new Response('CM Apps storage', {status: 403});
    const [, key] = /^Bearer ([a-f0-9]{64})$/.exec(request.headers.get('Authorization') || '') || [];
    if (!key) return new Response(null, {status: 403});
    if (Number(request.headers.get('Content-Length')) > MAX_REQUEST) return new Response(null, {status: 413});
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(key))),
      byte => byte.toString(16).padStart(2, '0')).join('');
    return env.STORES.get(env.STORES.idFromName('cm-apps')).run(hash, await request.text());
  }
};

const list = (value, valid) => {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 1000 || !value.every(valid)) throw Error('Invalid list');
  return value;
};
// The backend's email digests end in "=".
const isKey = key => typeof key === 'string' && /^[\w.@=-]{1,300}$/.test(key);
// At least an app's name and a dot, so no request can cover more than one app.
const isPrefix = prefix => isKey(prefix) && /^[a-z]+\./.test(prefix);

export class Store extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS items (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID');
    this.sql.exec('CREATE TABLE IF NOT EXISTS access (id INTEGER PRIMARY KEY, hash TEXT NOT NULL)');
  }

  // The backend makes its own key, and nobody has to copy it here. For a key this hasn't seen, ask the
  // backend's fixed address whether the key is its own.
  async allowed(hash) {
    const known = () => this.sql.exec('SELECT hash FROM access WHERE id=1').toArray()[0]?.hash === hash;
    if (known()) return true;
    if (Date.now() - (this.asked || 0) < 2000) return false;
    this.asked = Date.now();
    const response = await fetch(this.env.SESSION_API, {method: 'POST', headers: {'Content-Type': 'text/plain'},
      body: JSON.stringify({app: 'login', action: 'storage-confirm', value: {hash}})});
    const answer = response.ok && await response.json().catch(() => null);
    if (answer?.confirmed !== true) return false;
    this.sql.exec('INSERT OR REPLACE INTO access VALUES (1, ?)', hash);
    return true;
  }

  async run(hash, raw) {
    if (!await this.allowed(hash)) return new Response(null, {status: 403});
    try {
      const body = JSON.parse(raw);
      const get = list(body.get, isKey), prefixes = list(body.list, isPrefix);
      const remove = list(body.remove, isKey), removePrefix = list(body.removePrefix, isPrefix);
      const set = Object.entries(body.set || {});
      if (!set.every(([key, value]) => isKey(key) && typeof value === 'string' && encoder.encode(value).length <= MAX_VALUE)) throw Error('Invalid value');
      const values = {};
      // All of it happens, or none of it. Reads come last, so they see this request's own changes.
      this.ctx.storage.transactionSync(() => {
        for (const prefix of removePrefix) this.sql.exec('DELETE FROM items WHERE key >= ? AND key < ?', prefix, prefix + '\x7f');
        for (const key of remove) this.sql.exec('DELETE FROM items WHERE key=?', key);
        for (const [key, value] of set) this.sql.exec('INSERT OR REPLACE INTO items VALUES (?, ?)', key, value);
        for (const key of get) for (const row of this.sql.exec('SELECT value FROM items WHERE key=?', key)) values[key] = row.value;
        for (const prefix of prefixes)
          for (const row of this.sql.exec('SELECT key, value FROM items WHERE key >= ? AND key < ?', prefix, prefix + '\x7f')) values[row.key] = row.value;
      });
      return Response.json({values});
    } catch { return new Response(null, {status: 400}); }
  }
}
