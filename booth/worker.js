// Stores the booths and photo strips for booth.charlesmaus.com. Each booth is one Durable Object that
// holds its settings and its strips. Each account has a Library with the list of its booths.
import {DurableObject} from "cloudflare:workers";
import {LAYOUTS, Problem, boothId, cleanBooth, isStrip, newKey, parse} from "./model.js";

const DAY = 86400000;
const BOOTH_LIMIT = 50;
const STRIP_LIMIT = 1000;
// One row can hold 2 MB. Strips from the booth page are about 400 KB.
const IMAGE_LIMIT = 1800000;
const SMALL_LIMIT = 120000;
const PERSON_BYTES = 400000000;
// Cloudflare's free plan has 5 GB for every CM Apps service together, so Photo booth stops well before that.
const TOTAL_BYTES = 3000000000;
const boothFor = (env, id) => env.BOOTHS.get(env.BOOTHS.idFromName(boothId(id)));
const libraryFor = (env, email) => env.LIBRARIES.get(env.LIBRARIES.idFromName(email));
// Counts what everyone uses. No email address is just this word.
const totals = env => libraryFor(env, "total");

async function sessionApi(env, body, wait = 15000) {
  const response = await fetch(env.SESSION_API, {method: "POST", headers: {"Content-Type": "text/plain"},
    body: JSON.stringify({app: "booth", ...body}), signal: AbortSignal.timeout(wait)});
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

const owned = {
  list: (env, email) => libraryFor(env, email).list(email),
  async create(env, email, value) {
    const booth = cleanBooth(value.booth), id = newKey(12);
    if (!await libraryFor(env, email).add(id)) throw new Problem("You can keep up to " + BOOTH_LIMIT + " booths. Delete one first.");
    return boothFor(env, id).create(id, email, booth);
  },
  get: (env, email, value) => boothFor(env, value.id).get(email),
  save: (env, email, value) => boothFor(env, value.id).save(email, value.revision, cleanBooth(value.booth)),
  open: (env, email, value) => boothFor(env, value.id).setOpen(email, value.open === true),
  links: (env, email, value) => boothFor(env, value.id).newLinks(email),
  strips: (env, email, value) => boothFor(env, value.id).strips(email),
  remove: (env, email, value) => boothFor(env, value.id).remove(email, value.strips),
  async delete(env, email, value) {
    const result = await boothFor(env, value.id).erase(email);
    if (!result.problem) await libraryFor(env, email).remove(email, value.id);
    return result;
  }
};
// What works with only a link.
const open = {
  booth: (env, {id, key}, phone) => boothFor(env, id).kiosk(key, phone),
  strip: (env, {id, key}, phone) => boothFor(env, id).strip(key, phone),
  wall: (env, {id, key}, phone) => boothFor(env, id).wall(key, phone)
};

async function upload(request, env) {
  if (Number(request.headers.get("Content-Length")) > IMAGE_LIMIT + SMALL_LIMIT + 10000) throw new Problem("That picture is too large.");
  const form = await request.formData().catch(() => { throw new Problem("Invalid request."); });
  const {id, key} = parse(form.get("code")), strip = form.get("strip");
  if (!isStrip(strip)) throw new Problem("Invalid request.");
  const bytes = async (name, limit) => {
    const file = form.get(name);
    if (!file || typeof file === "string" || file.size > limit) throw new Problem("That picture is too large.");
    const data = await file.arrayBuffer(), start = new Uint8Array(data, 0, Math.min(3, data.byteLength));
    if (start[0] !== 0xff || start[1] !== 0xd8 || start[2] !== 0xff) throw new Problem("That isn’t a photo strip.");
    return data;
  };
  return boothFor(env, id).add(key, strip, String(form.get("layout")), await bytes("image", IMAGE_LIMIT), await bytes("small", SMALL_LIMIT),
    form.get("phone") === "true", request.headers.get("CF-Connecting-IP"));
}

export default {
  async fetch(request, env) {
    // Pictures are fetched by the site's own pages, so nothing here opens or embeds elsewhere.
    if (request.headers.get("Origin") !== env.SITE) return new Response("CM Photo booth", {status: request.method === "GET" ? 200 : 403});
    const headers = {"Access-Control-Allow-Origin": env.SITE, Vary: "Origin", "Cache-Control": "no-store"};
    if (request.method === "OPTIONS") {
      return new Response(null, {status: 204, headers: {...headers, "Access-Control-Allow-Methods": "GET, POST",
        "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Max-Age": "86400"}});
    }
    if (!["GET", "POST"].includes(request.method)) return new Response(null, {status: 405, headers});
    const url = new URL(request.url);
    let result;
    try {
      if (request.method === "GET") {
        const {id, key} = parse(url.pathname.slice(1));
        result = await boothFor(env, id).picture(key, url.searchParams.has("small"), url.searchParams.has("phone"));
        if (result instanceof ArrayBuffer) {
          return new Response(result, {headers: {...headers, "Content-Type": "image/jpeg", "X-Content-Type-Options": "nosniff",
            "Cache-Control": "private, max-age=3600"}});
        }
      } else if (url.pathname === "/upload") result = await upload(request, env);
      else {
        const raw = await request.text();
        if (raw.length > 100000) throw new Problem("That is too long to save.");
        let body;
        try { body = JSON.parse(raw); } catch { throw new Problem("Invalid request."); }
        const {action, token, value, phone} = body || {};
        if (!value || typeof value !== "object") throw new Problem("Invalid request.");
        if (Object.hasOwn(open, action)) result = await open[action](env, parse(value.code), phone === true);
        else if (Object.hasOwn(owned, action)) result = await owned[action](env, await account(env, token, phone === true), value);
        else throw new Problem("Invalid request.");
      }
      // Problems inside a Durable Object come back as values, because errors lose their details on the way.
      if (result.problem) throw new Problem(result.problem, result.more);
    } catch (error) {
      if (!(error instanceof Problem)) console.error(error.message);
      result = {...error.more, error: error instanceof Problem ? error.message : "Photo booth is unavailable right now. Try again in a minute.",
        ...(!(error instanceof Problem) && {retry: true})};
    }
    return Response.json(result, {headers, status: request.method === "GET" ? 404 : 200});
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
const gone = "This booth isn’t available. Check the link with the person who set it up.";

export class Booth extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.kv = ctx.storage.kv;
    this.senders = new Map();
  }
  // The saved booth: {id, owner, revision, updated, open, closed, booth, kiosk, wall}.
  mine(email) {
    const saved = this.kv.get("saved");
    if (!saved || saved.owner !== email) throw new Problem("This booth isn’t available.");
    return saved;
  }
  used() { return this.sql.exec("SELECT COUNT(*) AS count, TOTAL(size) AS bytes FROM strips").one(); }
  details({id, revision, open, booth, kiosk, wall}) {
    return {id, revision, open, booth, kiosk: id + "-" + kiosk, wall: id + "-" + wall, ...this.used()};
  }
  create(id, email, booth) {
    this.sql.exec(`CREATE TABLE strips (key TEXT PRIMARY KEY, at INTEGER, layout TEXT, size INTEGER, image BLOB, small BLOB);
      CREATE INDEX strips_at ON strips (at)`);
    const saved = {id, owner: email, revision: newKey(10), updated: Date.now(), open: true, booth, kiosk: newKey(10), wall: newKey(10)};
    this.kv.put("saved", saved);
    return this.details(saved);
  }
  change(email, values) {
    const saved = {...this.mine(email), ...values, updated: Date.now()};
    this.kv.put("saved", saved);
    return this.details(saved);
  }
  get(email) { return caught(() => this.details(this.mine(email))); }
  save(email, revision, booth) {
    return caught(() => {
      if (this.mine(email).revision !== revision) throw new Problem("This booth changed somewhere else. Reload it before saving.");
      return this.change(email, {booth, revision: newKey(10)});
    });
  }
  setOpen(email, open) { return caught(() => this.change(email, {open, closed: open ? undefined : Date.now()})); }
  // Turns off the old links. Strips people already have keep working.
  newLinks(email) { return caught(() => this.change(email, {kiosk: newKey(10), wall: newKey(10)})); }
  summary(email) {
    const saved = this.kv.get("saved");
    if (saved?.owner !== email) return null;
    const last = this.sql.exec("SELECT key FROM strips ORDER BY at DESC LIMIT 1").toArray()[0];
    return {id: saved.id, title: saved.booth.title, theme: saved.booth.theme, open: saved.open, updated: saved.updated, ...this.used(),
      last: last && saved.id + "-" + last.key};
  }
  recent(limit) {
    const {id} = this.kv.get("saved");
    return this.sql.exec("SELECT key, at, layout, size FROM strips ORDER BY at DESC, key LIMIT ?", limit).toArray()
      .map(({key, ...strip}) => ({code: id + "-" + key, ...strip}));
  }
  strips(email) { return caught(() => { this.mine(email); return {strips: this.recent(STRIP_LIMIT)}; }); }
  remove(email, strips) {
    return caught(async () => {
      const {id, owner} = this.mine(email);
      if (!Array.isArray(strips) || strips.length > STRIP_LIMIT) throw new Problem("Choose a strip.");
      for (const code of strips) {
        const strip = parse(code);
        if (strip.id === id) this.sql.exec("DELETE FROM strips WHERE key=?", strip.key);
      }
      await libraryFor(this.env, owner).use(owner, id, this.used().bytes);
      return this.used();
    });
  }
  erase(email) {
    return caught(async () => {
      if (this.kv.get("saved")) this.mine(email);
      await this.ctx.storage.deleteAll();
      return {};
    });
  }

  // Photo booth being turned off, or the owner losing their access, also stops the booth's links.
  async available(phone) {
    const saved = this.kv.get("saved");
    if (!saved) throw new Problem(gone);
    const stopped = await libraryFor(this.env, saved.owner).stopped(phone);
    if (stopped) throw new Problem(stopped, {turnedOff: true});
    // It may have been deleted during that check.
    const now = this.kv.get("saved");
    if (!now) throw new Problem(gone);
    return now;
  }
  kiosk(key, phone) {
    return caught(async () => {
      const {booth, open, kiosk} = await this.available(phone);
      if (key !== kiosk) throw new Problem(gone);
      return {booth, open};
    });
  }
  add(key, strip, layout, image, small, phone, address) {
    return caught(async () => {
      const {id, owner, booth, open, closed, kiosk} = await this.available(phone);
      if (key !== kiosk) throw new Problem(gone);
      // A strip sent twice, such as after a lost connection, is kept once.
      if (this.sql.exec("SELECT 1 FROM strips WHERE key=?", strip).toArray().length) return {saved: true};
      // An iPad that lost its connection at the party can still send its strips after the booth closes.
      if (!open && Date.now() - closed > 3 * DAY) throw new Problem("This booth is closed.");
      this.pace(address);
      const size = image.byteLength + small.byteLength, {count, bytes} = this.used();
      if (count >= STRIP_LIMIT) throw new Problem("This booth is full.", {full: true});
      const room = await libraryFor(this.env, owner).use(owner, id, bytes + size, size);
      if (!room) throw new Problem("This booth is out of space.", {full: true});
      if (!this.kv.get("saved")) throw new Problem(gone);
      this.sql.exec("INSERT OR IGNORE INTO strips VALUES (?,?,?,?,?,?)", strip, Date.now(),
        LAYOUTS.includes(layout) ? layout : booth.layout, size, image, small);
      return {saved: true};
    });
  }
  strip(key, phone) {
    return caught(async () => {
      const {id, booth} = await this.available(phone);
      const row = this.sql.exec("SELECT at, layout FROM strips WHERE key=?", key).toArray()[0];
      // The strip may still be waiting on the iPad for a connection.
      if (!row) throw new Problem("Your strip isn’t here yet.", {waiting: true});
      return {code: id + "-" + key, title: booth.title, theme: booth.theme, ...row};
    });
  }
  picture(key, small, phone) {
    return caught(async () => {
      await this.available(phone);
      const row = this.sql.exec("SELECT " + (small ? "small" : "image") + " AS data FROM strips WHERE key=?", key).toArray()[0];
      if (!row) throw new Problem("This strip isn’t available.");
      return row.data;
    });
  }
  wall(key, phone) {
    return caught(async () => {
      const {booth, wall} = await this.available(phone);
      if (key !== wall || !booth.wall) throw new Problem("This party wall is turned off. Turn it on in the booth’s settings.");
      return {title: booth.title, caption: booth.caption, theme: booth.theme, strips: this.recent(24)};
    });
  }
  // Slows down floods. A real booth makes about two strips a minute. Kept in memory only.
  pace(address = "") {
    const now = Date.now();
    if (this.senders.size > 1000) this.senders.clear();
    let sender = this.senders.get(address);
    if (!sender || sender.until < now) this.senders.set(address, sender = {count: 0, until: now + 600000});
    if (++sender.count > 120) throw new Problem("Too many strips at once. They will be sent in a few minutes.", {retry: true});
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
  // In a person's library each row is a booth. In the totals each row is a person.
  setup() { this.sql.exec("CREATE TABLE IF NOT EXISTS used (id TEXT PRIMARY KEY, bytes INTEGER)"); }
  // The grant lets this service ask whether the owner may still use Photo booth while they are signed out.
  async seen(grant) {
    this.kv.put("grant", grant);
    this.checks.clear();
    if (await this.ctx.storage.getAlarm() === null) await this.ctx.storage.setAlarm(Date.now() + DAY);
  }
  ids() { return this.sql.exec("SELECT id FROM used").toArray().map(row => row.id); }
  bytes() { return this.sql.exec("SELECT TOTAL(bytes) AS n FROM used").one().n; }
  async list(email) {
    const booths = await Promise.all(this.ids().map(id => boothFor(this.env, id).summary(email)));
    return {booths: booths.filter(Boolean), bytes: this.bytes(), room: PERSON_BYTES};
  }
  add(id) {
    if (this.ids().length >= BOOTH_LIMIT) return false;
    this.sql.exec("INSERT INTO used VALUES (?, 0)", id);
    return true;
  }
  // Records how much a booth holds. "more" is how much of that is new, and asks whether it still fits.
  async use(email, id, bytes, more = 0) {
    const before = this.sql.exec("SELECT bytes FROM used WHERE id=?", id).toArray()[0];
    if (!before || more && this.bytes() + more > PERSON_BYTES) return false;
    this.sql.exec("UPDATE used SET bytes=? WHERE id=?", bytes, id);
    if (await totals(this.env).count(email, this.bytes(), more)) return true;
    this.sql.exec("UPDATE used SET bytes=? WHERE id=?", before.bytes, id);
    return false;
  }
  count(email, bytes, more) {
    if (more && this.bytes() + more > TOTAL_BYTES) return false;
    this.sql.exec("INSERT INTO used VALUES (?1, ?2) ON CONFLICT (id) DO UPDATE SET bytes=?2", email, bytes);
    return true;
  }
  forget(email) { this.sql.exec("DELETE FROM used WHERE id=?", email); }
  async remove(email, id) {
    this.sql.exec("DELETE FROM used WHERE id=?", id);
    await totals(this.env).count(email, this.bytes(), 0);
  }

  // The reason people can't open this owner's booths, or "".
  async stopped(phone) {
    const saved = this.checks.get(phone);
    if (saved?.until > Date.now()) return saved.reason;
    let reason = "";
    // The party matters more than this check, so carry on when Apps Script doesn't reply.
    try { reason = (await sessionApi(this.env, {action: "booth-open", token: this.kv.get("grant"), phone}, 5000)).error || ""; }
    catch (error) { console.error(error.message); }
    this.checks.set(phone, {reason, until: Date.now() + 60000});
    return reason;
  }
  // Checks once a day whether an administrator deleted this account, and erases its booths if so.
  async alarm() {
    const ids = this.ids();
    if (!ids.length) return;
    const {gone, email} = await sessionApi(this.env, {action: "booth-open", token: this.kv.get("grant"), value: {check: true}}).catch(() => ({}));
    if (gone) {
      for (const id of ids) await boothFor(this.env, id).erase(email);
      await totals(this.env).forget(email);
      await this.ctx.storage.deleteAll();
      this.setup();
    } else await this.ctx.storage.setAlarm(Date.now() + DAY);
  }
}
