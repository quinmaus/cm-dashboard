// Stores the shops and orders for shop.charlesmaus.com. Each shop is one Durable Object, so the
// last item can't be sold twice, and each account has a Library with the list of its shops.
import {DurableObject} from "cloudflare:workers";
import {ORDER_LIMIT, Problem, blocked, cleanOrder, cleanPhoto, cleanShop, holds, isUuid, publicShop} from "./model.js";

const DAY = 86400000;
const SHOP_LIMIT = 50;
const PHOTO_LIMIT = 150;
const uuid = value => {
  if (!isUuid(value)) throw new Problem("This shop isn’t available.");
  return value;
};
const shopFor = (env, id) => env.SHOPS.get(env.SHOPS.idFromName(uuid(id)));
const libraryFor = (env, email) => env.LIBRARIES.get(env.LIBRARIES.idFromName(email));

async function sessionApi(env, body, wait = 15000) {
  const response = await fetch(env.SESSION_API, {method: "POST", headers: {"Content-Type": "text/plain"},
    body: JSON.stringify({app: "shop", ...body}), signal: AbortSignal.timeout(wait)});
  if (!response.ok) throw Error("Session API returned " + response.status);
  return response.json();
}

// Apps Script confirms who a session belongs to. Remembered for a minute, so saving stays quick.
const accounts = new Map();
async function account(env, token, phone) {
  if (typeof token !== "string" || token.length > 4096) throw new Problem("Sign in again.");
  const key = phone + token, saved = accounts.get(key);
  if (saved?.until > Date.now()) return saved.email;
  const result = await sessionApi(env, {action: "account", token, phone});
  if (result.error || !result.email || !result.grant) throw new Problem(result.error || "Sign in again.", {turnedOff: result.turnedOff});
  const email = result.email.toLowerCase();
  await libraryFor(env, email).seen(result.grant);
  if (accounts.size > 500) accounts.clear();
  accounts.set(key, {email, until: Date.now() + 60000});
  return email;
}

async function add(env, email, id) {
  if (!await libraryFor(env, email).add(id)) throw new Problem("You can keep up to " + SHOP_LIMIT + " shops. Delete one first.");
}

const owned = {
  list: (env, email) => libraryFor(env, email).list(email),
  async save(env, email, value) {
    const id = uuid(value.id), shop = cleanShop(value.shop);
    await add(env, email, id);
    return shopFor(env, id).save(id, email, value.revision ?? null, shop, value.open === true);
  },
  async copy(env, email, value) {
    const id = uuid(value.to);
    const source = await shopFor(env, value.id).contents(email);
    if (source.problem) return source;
    await add(env, email, id);
    const shop = {...source.shop, title: ("Copy of " + source.shop.title).slice(0, 120), closes: ""};
    return shopFor(env, id).save(id, email, null, shop, false, source.photos);
  },
  async delete(env, email, value) {
    const id = uuid(value.id);
    const result = await shopFor(env, id).erase(email);
    if (!result.problem) await libraryFor(env, email).remove(id);
    return result;
  },
  get: (env, email, value) => shopFor(env, value.id).get(email),
  photo: (env, email, value) => shopFor(env, value.id).addPhoto(email, cleanPhoto(value.data)),
  orders: (env, email, value) => shopFor(env, value.id).orders(email),
  mark: (env, email, value) => shopFor(env, value.id).mark(email, value.order, value.name, value.on === true),
  remove: (env, email, value) => shopFor(env, value.id).remove(email, value.order),
  clear: (env, email, value) => shopFor(env, value.id).clear(email)
};

async function photo(env, path) {
  const [, id, name] = path.match(/^\/photo\/([a-f0-9-]{36})\/([a-f0-9-]{36})$/) || [];
  const bytes = isUuid(id) && isUuid(name) && await shopFor(env, id).photo(name);
  if (!bytes) return new Response(null, {status: 404});
  return new Response(bytes, {headers: {"Content-Type": "image/jpeg", "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'", "Cache-Control": "public, max-age=3600", "Cross-Origin-Resource-Policy": "cross-origin"}});
}

export default {
  async fetch(request, env) {
    const {pathname} = new URL(request.url);
    if (request.method === "GET" && pathname.startsWith("/photo/")) return photo(env, pathname);
    if (request.headers.get("Origin") !== env.SITE) return new Response("CM Shop", {status: request.method === "GET" ? 200 : 403});
    const headers = {"Access-Control-Allow-Origin": env.SITE, Vary: "Origin", "Cache-Control": "no-store"};
    if (request.method === "OPTIONS") {
      return new Response(null, {status: 204, headers: {...headers, "Access-Control-Allow-Methods": "POST",
        "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Max-Age": "86400"}});
    }
    if (request.method !== "POST") return new Response(null, {status: 405, headers});
    let result;
    try {
      const raw = await request.text();
      if (raw.length > 450000) throw new Problem("That is too long to save.");
      let body;
      try { body = JSON.parse(raw); } catch { throw new Problem("Invalid request."); }
      const {action, token, value = {}, phone} = body || {};
      if (!value || typeof value !== "object") throw new Problem("Invalid request.");
      if (action === "read") result = await shopFor(env, value.id).read(value.keys, phone === true);
      else if (action === "order") {
        result = await shopFor(env, value.id).order(uuid(value.key), value.order, phone === true, request.headers.get("CF-Connecting-IP"));
      } else if (action === "cancel") result = await shopFor(env, value.id).cancel(uuid(value.key));
      else if (Object.hasOwn(owned, action)) result = await owned[action](env, await account(env, token, phone === true), value);
      else throw new Problem("Invalid request.");
      // Problems inside a Durable Object come back as values, because errors lose their details on the way.
      if (result?.problem) throw new Problem(result.problem, result.more);
    } catch (error) {
      if (!(error instanceof Problem)) console.error(error.message);
      result = {...error.more, error: error instanceof Problem ? error.message : "Shop is unavailable right now. Try again in a minute."};
    }
    return Response.json(result, {headers});
  }
};

// Runs a method and returns its Problem instead of throwing it.
const caught = async run => {
  try { return await run(); }
  catch (error) {
    if (error instanceof Problem) return {problem: error.message, more: error.more};
    throw error;
  }
};

export class Shop extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.kv = ctx.storage.kv;
    this.senders = new Map();
  }
  setup() {
    this.sql.exec(`CREATE TABLE IF NOT EXISTS orders (id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT UNIQUE, at INTEGER, data TEXT,
        paid INTEGER DEFAULT 0, picked INTEGER DEFAULT 0, canceled INTEGER DEFAULT 0);
      CREATE TABLE IF NOT EXISTS holds (part TEXT, sale INTEGER, count INTEGER, PRIMARY KEY (part, sale)) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS holds_sale ON holds (sale);
      CREATE TABLE IF NOT EXISTS photos (id TEXT PRIMARY KEY, at INTEGER, data BLOB)`);
  }
  // The saved shop: {id, owner, revision, open, updated, shop}.
  mine(email) {
    const saved = this.kv.get("saved");
    if (!saved || saved.owner !== email) throw new Problem("This shop isn’t available.");
    return saved;
  }
  // What current orders hold. Canceled orders hold nothing.
  taken() {
    return Object.fromEntries(this.sql.exec("SELECT part, SUM(count) AS n FROM holds GROUP BY part").toArray().map(row => [row.part, row.n]));
  }
  counts() {
    return this.sql.exec("SELECT COUNT(*) AS every, TOTAL(canceled=0) AS count, TOTAL(canceled=0 AND picked=0) AS waiting FROM orders").one();
  }
  // Why people can't order now, or nothing if they can.
  closed({shop, open}, every) {
    if (!open) return "off";
    if (shop.closes && Date.parse(shop.closes) <= Date.now()) return "time";
    if (every >= ORDER_LIMIT) return "full";
    return "";
  }
  details(saved) {
    const {every, count, waiting} = this.counts();
    return {id: saved.id, revision: saved.revision, open: saved.open, shop: saved.shop, count, waiting, closed: this.closed(saved, every), taken: this.taken()};
  }
  find(id) {
    const row = Number.isInteger(id) && this.sql.exec("SELECT * FROM orders WHERE id=?", id).toArray()[0];
    if (!row) throw new Problem("This order was deleted. Refresh the list.");
    return row;
  }
  hold(id, order) {
    for (const [part, count] of holds(order)) this.sql.exec("INSERT INTO holds VALUES (?,?,?)", part, id, count);
  }
  release(id) { this.sql.exec("DELETE FROM holds WHERE sale=?", id); }

  get(email) { return caught(() => this.details(this.mine(email))); }
  save(id, email, revision, shop, open, photos = []) {
    return caught(() => {
      const before = this.kv.get("saved");
      if (before && before.owner !== email) throw new Problem("This shop isn’t available.");
      if ((before?.revision ?? null) !== revision) {
        throw new Problem("This shop changed somewhere else, or was deleted. Reload it before saving.");
      }
      if (open && !shop.items.some(item => !item.hidden)) throw new Problem("Add an item before you open the shop.");
      this.setup();
      for (const [name, data] of photos) this.sql.exec("INSERT INTO photos VALUES (?,?,?)", name, Date.now(), data);
      const used = new Set(shop.items.map(item => item.photo).filter(Boolean));
      for (const name of used) {
        if (!this.sql.exec("SELECT 1 FROM photos WHERE id=?", name).toArray().length) throw new Problem("A photo wasn’t saved. Choose it again.");
      }
      // A photo that was just added may belong to a change that isn't saved yet, so old ones go first.
      for (const {id: name} of this.sql.exec("SELECT id FROM photos WHERE at<?", Date.now() - DAY).toArray()) {
        if (!used.has(name)) this.sql.exec("DELETE FROM photos WHERE id=?", name);
      }
      const saved = {id, owner: email, revision: crypto.randomUUID(), open, updated: Date.now(), shop};
      this.kv.put("saved", saved);
      return this.details(saved);
    });
  }
  contents(email) {
    return caught(() => {
      const {shop} = this.mine(email);
      const used = shop.items.map(item => item.photo).filter(Boolean);
      return {shop, photos: this.sql.exec("SELECT id, data FROM photos").toArray().filter(row => used.includes(row.id)).map(row => [row.id, row.data])};
    });
  }
  async erase(email) {
    return caught(async () => {
      if (this.kv.get("saved")) this.mine(email);
      await this.ctx.storage.deleteAll();
      return {};
    });
  }
  summary(email) {
    const saved = this.kv.get("saved");
    if (saved?.owner !== email) return null;
    const {id, updated, shop} = saved, {every, count, waiting} = this.counts();
    return {id, title: shop.title, updated, items: shop.items.length, count, waiting, closes: shop.closes, closed: this.closed(saved, every)};
  }
  addPhoto(email, bytes) {
    return caught(() => {
      this.mine(email);
      if (this.sql.exec("SELECT COUNT(*) AS n FROM photos").one().n >= PHOTO_LIMIT) {
        throw new Problem("This shop has too many photos. Remove some, save, and try again tomorrow.");
      }
      const photo = crypto.randomUUID();
      this.sql.exec("INSERT INTO photos VALUES (?,?,?)", photo, Date.now(), bytes);
      return {photo};
    });
  }
  photo(name) {
    return this.kv.get("saved") ? this.sql.exec("SELECT data FROM photos WHERE id=?", name).toArray()[0]?.data : undefined;
  }

  // ---- Orders, for the owner ----

  orders(email) {
    return caught(() => {
      const saved = this.mine(email);
      const orders = this.sql.exec("SELECT id, at, data, paid, picked, canceled FROM orders ORDER BY id").toArray()
        .map(({id, at, data, paid, picked, canceled}) => ({id, at, ...JSON.parse(data), paid: Boolean(paid), picked: Boolean(picked), canceled: Boolean(canceled)}));
      return {...this.details(saved), orders};
    });
  }
  mark(email, id, name, on) {
    return caught(() => {
      const {shop} = this.mine(email), row = this.find(id);
      if (name === "canceled") {
        if (Boolean(row.canceled) === on) return {};
        const order = JSON.parse(row.data);
        if (on) this.release(id);
        else {
          const reason = blocked(shop, order, this.taken());
          if (reason) throw new Problem(reason);
          this.hold(id, order);
        }
        this.sql.exec("UPDATE orders SET canceled=? WHERE id=?", Number(on), id);
      } else if (name === "paid") this.sql.exec("UPDATE orders SET paid=? WHERE id=?", Number(on), id);
      else if (name === "picked") this.sql.exec("UPDATE orders SET picked=? WHERE id=?", Number(on), id);
      else throw new Problem("Invalid request.");
      return {};
    });
  }
  remove(email, id) {
    return caught(() => {
      this.mine(email);
      this.find(id);
      this.release(id);
      this.sql.exec("DELETE FROM orders WHERE id=?", id);
      return {};
    });
  }
  clear(email) {
    return caught(() => {
      this.mine(email);
      this.sql.exec("DELETE FROM orders");
      this.sql.exec("DELETE FROM holds");
      return {};
    });
  }

  // ---- Buying ----

  // Shop being turned off, or the owner losing their access, also closes the shop to the public.
  async available(phone) {
    const saved = this.kv.get("saved");
    if (!saved) throw new Problem("This shop isn’t available. Check the link with the person who sent it.");
    const stopped = await libraryFor(this.env, saved.owner).stopped(phone);
    if (stopped) throw new Problem(stopped, {turnedOff: true});
    // It may have been deleted during the check.
    const now = this.kv.get("saved");
    if (!now) throw new Problem("This shop isn’t available.");
    return now;
  }
  // What a buyer sees of their own order. The key is known only to the browser that ordered.
  receipt(key, {shop}) {
    const row = isUuid(key) && this.sql.exec("SELECT * FROM orders WHERE key=?", key).toArray()[0];
    if (!row) return undefined;
    const {timeId, ...order} = JSON.parse(row.data);
    return {key, number: row.id, at: row.at, ...order, paid: Boolean(row.paid), picked: Boolean(row.picked), canceled: Boolean(row.canceled),
      pickup: shop.pickup, pay: shop.pay, thanks: shop.thanks};
  }
  read(keys, phone) {
    return caught(async () => {
      const saved = await this.available(phone), {shop} = saved;
      const receipts = (Array.isArray(keys) ? keys.slice(-20) : []).map(key => this.receipt(key, saved)).filter(Boolean);
      const closed = this.closed(saved, this.counts().every);
      return {closed, receipts, shop: closed ? {title: shop.title, closes: shop.closes} : publicShop(shop, this.taken())};
    });
  }
  order(key, input, phone, address) {
    return caught(async () => {
      const saved = await this.available(phone);
      // From here to the end nothing waits, so two people can't buy the same last item.
      this.pace(address);
      // Sending twice, such as after a lost connection, keeps the first order.
      const before = this.receipt(key, saved);
      if (before) return before;
      const closed = this.closed(saved, this.counts().every);
      if (closed) throw new Problem(closed === "full" ? "This shop has all the orders it can take." : "This shop stopped taking orders.", {closed});
      const order = cleanOrder(saved.shop, input, this.taken());
      const {id} = this.sql.exec("INSERT INTO orders (key, at, data) VALUES (?,?,?) RETURNING id", key, Date.now(), JSON.stringify(order)).one();
      this.hold(id, order);
      return this.receipt(key, saved);
    });
  }
  cancel(key) {
    return caught(() => {
      const saved = this.kv.get("saved"), receipt = saved && this.receipt(key, saved);
      if (!receipt) throw new Problem("This order isn’t available.");
      if (receipt.paid || receipt.picked) throw new Problem("This order is already paid or picked up. Ask the person who runs the shop.");
      this.release(receipt.number);
      this.sql.exec("UPDATE orders SET canceled=1 WHERE id=?", receipt.number);
      return {...receipt, canceled: true};
    });
  }
  // Slows down floods from one place, with room for a class on the same network. Kept in memory only.
  pace(address = "") {
    const now = Date.now();
    if (this.senders.size > 1000) this.senders.clear();
    let sender = this.senders.get(address);
    if (!sender || sender.until < now) this.senders.set(address, sender = {count: 0, until: now + 600000});
    if (++sender.count > 100) throw new Problem("Too many orders are coming from your network. Try again in ten minutes.");
  }
}

export class Library extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.kv = ctx.storage.kv;
    this.checks = new Map();
    this.setup();
  }
  setup() { this.sql.exec("CREATE TABLE IF NOT EXISTS shops (id TEXT PRIMARY KEY)"); }
  // The grant lets this service ask whether the owner may still use Shop while they are signed out.
  async seen(grant) {
    this.kv.put("grant", grant);
    this.checks.clear();
    if (await this.ctx.storage.getAlarm() === null) await this.ctx.storage.setAlarm(Date.now() + DAY);
  }
  ids() { return this.sql.exec("SELECT id FROM shops").toArray().map(row => row.id); }
  async list(email) {
    const shops = await Promise.all(this.ids().map(id => shopFor(this.env, id).summary(email)));
    return {shops: shops.filter(Boolean)};
  }
  add(id) {
    const ids = this.ids();
    if (!ids.includes(id) && ids.length >= SHOP_LIMIT) return false;
    this.sql.exec("INSERT OR IGNORE INTO shops VALUES (?)", id);
    return true;
  }
  remove(id) { this.sql.exec("DELETE FROM shops WHERE id=?", id); }

  // The reason people can't open this owner's shops, or "".
  async stopped(phone) {
    const saved = this.checks.get(phone);
    if (saved?.until > Date.now()) return saved.reason;
    let reason = "";
    // Orders matter more than this check, so carry on when Apps Script doesn't reply.
    try { reason = (await sessionApi(this.env, {action: "shop-open", token: this.kv.get("grant"), phone}, 5000)).error || ""; }
    catch (error) { console.error(error.message); }
    this.checks.set(phone, {reason, until: Date.now() + 60000});
    return reason;
  }
  // Checks once a day whether an administrator deleted this account, and erases its shops if so.
  async alarm() {
    const ids = this.ids();
    if (!ids.length) return;
    const {gone, email} = await sessionApi(this.env, {action: "shop-open", token: this.kv.get("grant"), value: {check: true}}).catch(() => ({}));
    if (gone) {
      for (const id of ids) await shopFor(this.env, id).erase(email);
      await this.ctx.storage.deleteAll();
      this.setup();
    } else await this.ctx.storage.setAlarm(Date.now() + DAY);
  }
}
