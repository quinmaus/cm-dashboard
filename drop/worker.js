// Keeps the links and waiting files for drop.charlesmaus.com. Each account has a Box with its links and the files
// people sent, a Link says whose Box a link belongs to, and one Meter adds up what everyone's files take.
import {DurableObject} from "cloudflare:workers";
import {PART, Problem, cleanDelivery, cleanDrop, isLink, isUuid, newLink, partsOf} from "./model.js";

const HOUR = 3600000, DAY = 24 * HOUR;
const KEEP = 30 * DAY;
// Someone who stops halfway gives their space back after this long.
const UNFINISHED = 2 * HOUR;
const LINK_LIMIT = 30;
const MB = 1048576;
const boxFor = (env, email) => env.BOXES.get(env.BOXES.idFromName(email));
const linkFor = (env, id) => env.LINKS.get(env.LINKS.idFromName(id));
const meter = env => env.METER.get(env.METER.idFromName("all"));

async function sessionApi(env, body, wait = 15000) {
  const response = await fetch(env.SESSION_API, {method: "POST", headers: {"Content-Type": "text/plain"},
    body: JSON.stringify({app: "drop", ...body}), signal: AbortSignal.timeout(wait)});
  if (!response.ok) throw Error("Session API returned " + response.status);
  return response.json();
}

// Apps Script confirms who a session belongs to. Remembered for a minute, so long downloads stay quick.
const accounts = new Map();
async function account(env, token, phone) {
  if (typeof token !== "string" || token.length > 4096) throw new Problem("Sign in again.");
  const key = phone + token, saved = accounts.get(key);
  if (saved?.until > Date.now()) return saved.email;
  const result = await sessionApi(env, {action: "account", token, phone});
  if (result.error || !result.email || !result.grant) throw new Problem(result.error || "Sign in again.", {turnedOff: result.turnedOff});
  const email = result.email.toLowerCase();
  await boxFor(env, email).seen(email, result.grant);
  if (accounts.size > 500) accounts.clear();
  accounts.set(key, {email, until: Date.now() + 60000});
  return email;
}

// A link never changes hands. The Box still checks that the link exists.
const owners = new Map();
async function boxOf(env, id) {
  const missing = "This link isn’t available. Check it with the person who sent it.";
  if (!isLink(id)) throw new Problem(missing);
  let owner = owners.get(id);
  if (!owner) {
    owner = await linkFor(env, id).owner();
    if (!owner) throw new Problem(missing);
    if (owners.size > 1000) owners.clear();
    owners.set(id, owner);
  }
  return boxFor(env, owner);
}

const owned = {
  list: box => box.list(),
  save: (box, value) => box.save(value),
  open: (box, value) => box.setOpen(value.id, value.open === true),
  delete: (box, value) => box.deleteLink(value.id),
  files: (box, value) => box.files(value.id),
  remove: (box, value) => box.remove(value.sent)
};

export default {
  async fetch(request, env) {
    const {pathname} = new URL(request.url);
    if (request.headers.get("Origin") !== env.SITE) return new Response("CM File drop", {status: request.method === "GET" ? 200 : 403});
    const headers = {"Access-Control-Allow-Origin": env.SITE, Vary: "Origin", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"};
    if (request.method === "OPTIONS") {
      return new Response(null, {status: 204, headers: {...headers, "Access-Control-Allow-Methods": "POST",
        "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Max-Age": "86400"}});
    }
    if (request.method !== "POST") return new Response(null, {status: 405, headers});
    const address = request.headers.get("CF-Connecting-IP") || "";
    let result;
    try {
      if (Number(request.headers.get("Content-Length")) > PART) throw new Problem("That is too long to send.");
      const part = pathname.match(/^\/part\/([a-z2-7]{16})\/([a-f0-9-]{36})\/(\d{1,2})\/(\d{1,4})$/);
      if (part) {
        const [, id, key, file, number] = part;
        const box = await boxOf(env, id);
        result = await box.addPart(id, key, Number(file), Number(number), await request.arrayBuffer());
      } else {
        const raw = await request.text();
        if (raw.length > 40000) throw new Problem("That is too long to send.");
        let body;
        try { body = JSON.parse(raw); } catch { throw new Problem("Invalid request."); }
        const {action, token, value = {}, phone} = body || {};
        if (!value || typeof value !== "object") throw new Problem("Invalid request.");
        if (action === "read") result = await (await boxOf(env, value.id)).read(value.id, value.password, phone === true, address);
        else if (action === "start") result = await (await boxOf(env, value.id)).start(value, phone === true, address);
        else if (action === "finish") result = await (await boxOf(env, value.id)).finish(value.id, value.key);
        else if (action === "cancel") result = await (await boxOf(env, value.id)).cancel(value.id, value.key);
        else if (action === "download") {
          // Files only leave as plain bytes inside the page, never at an address that a browser could open.
          const bytes = await boxFor(env, await account(env, token, phone === true)).part(value.file, value.part);
          if (!bytes) throw new Problem("This file was deleted. Refresh the list.");
          return new Response(bytes, {headers: {...headers, "Content-Type": "application/octet-stream"}});
        } else if (Object.hasOwn(owned, action)) result = await owned[action](boxFor(env, await account(env, token, phone === true)), value);
        else throw new Problem("Invalid request.");
      }
      // Problems inside a Durable Object come back as values, because errors lose their details on the way.
      if (result?.problem) throw new Problem(result.problem, result.more);
    } catch (error) {
      if (!(error instanceof Problem)) console.error(error.message);
      result = {...error.more, error: error instanceof Problem ? error.message : "File drop is unavailable right now. Try again in a minute."};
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

const text = new TextEncoder();
const hex = bytes => Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
// Passwords are stored only as a slow, salted hash.
async function scramble(password, salt) {
  const key = await crypto.subtle.importKey("raw", text.encode(password.normalize("NFC")), "PBKDF2", false, ["deriveBits"]);
  return hex(await crypto.subtle.deriveBits({name: "PBKDF2", hash: "SHA-256", salt: text.encode(salt), iterations: 100000}, key, 256));
}

export class Box extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.kv = ctx.storage.kv;
    this.checks = new Map();
    this.counts = new Map();
    this.setup();
  }
  setup() {
    this.sql.exec(`CREATE TABLE IF NOT EXISTS links (id TEXT PRIMARY KEY, data TEXT, lock TEXT, open INTEGER, updated INTEGER);
      CREATE TABLE IF NOT EXISTS sent (id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT UNIQUE, link TEXT, at INTEGER, name TEXT, note TEXT,
        done INTEGER DEFAULT 0, seen INTEGER DEFAULT 0);
      CREATE TABLE IF NOT EXISTS files (id INTEGER PRIMARY KEY AUTOINCREMENT, sent INTEGER, name TEXT, type TEXT, size INTEGER);
      CREATE INDEX IF NOT EXISTS files_sent ON files (sent);
      CREATE TABLE IF NOT EXISTS parts (file INTEGER, number INTEGER, data BLOB, PRIMARY KEY (file, number)) WITHOUT ROWID`);
  }
  rows(query, ...values) { return this.sql.exec(query, ...values).toArray(); }
  used() { return this.sql.exec("SELECT TOTAL(size) AS n FROM files").one().n; }
  get limit() { return this.env.PERSON_MB * MB; }
  get most() { return this.env.FILE_MB * MB; }

  // The grant lets this service ask whether the owner may still use File drop while they are signed out.
  seen(email, grant) {
    this.kv.put("email", email);
    this.kv.put("grant", grant);
    this.checks.clear();
  }
  link(id) {
    const row = this.rows("SELECT * FROM links WHERE id=?", String(id))[0];
    if (!row) throw new Problem("This link was deleted.");
    return {...JSON.parse(row.data), id: row.id, lock: row.lock, open: Boolean(row.open), updated: row.updated};
  }
  // Why people can't send now, or nothing if they can.
  closed({open, closes}) { return !open ? "off" : closes && Date.parse(closes) <= Date.now() ? "time" : ""; }
  details(link) {
    const {lock, ...rest} = link;
    const {count, fresh} = this.sql.exec("SELECT COUNT(*) AS count, TOTAL(seen=0) AS fresh FROM sent WHERE link=? AND done=1", link.id).one();
    return {...rest, locked: Boolean(lock), closed: this.closed(link), count, fresh};
  }
  space() { return {used: this.used(), limit: this.limit, most: this.most}; }

  // ---- For the owner ----

  list() {
    return caught(async () => {
      await this.expire();
      return {...this.space(), links: this.rows("SELECT id FROM links").map(({id}) => this.details(this.link(id)))};
    });
  }
  save({id, link: value, password}) {
    return caught(async () => {
      const link = cleanDrop(value), before = id ? this.link(id) : null;
      // No password in the request keeps the one there is, and "" removes it.
      let lock = before?.lock ?? null;
      if (password === "") lock = null;
      else if (password !== undefined) {
        if (typeof password !== "string" || password.length < 4 || password.length > 100) throw new Problem("Use 4 to 100 characters for the password.");
        const salt = crypto.randomUUID();
        lock = JSON.stringify({salt, hash: await scramble(password, salt)});
      }
      if (id) {
        this.link(id);
        this.sql.exec("UPDATE links SET data=?, lock=?, updated=? WHERE id=?", JSON.stringify(link), lock, Date.now(), id);
      } else {
        if (this.sql.exec("SELECT COUNT(*) AS n FROM links").one().n >= LINK_LIMIT) throw new Problem("You can keep up to " + LINK_LIMIT + " links. Delete one first.");
        id = newLink();
        this.sql.exec("INSERT INTO links VALUES (?,?,?,1,?)", id, JSON.stringify(link), lock, Date.now());
        await linkFor(this.env, id).set(this.kv.get("email"));
        await this.wake(DAY);
      }
      return this.details(this.link(id));
    });
  }
  setOpen(id, open) {
    return caught(() => {
      const link = this.link(id);
      if (open && this.closed({...link, open}) === "time") throw new Problem("The closing date has passed. Change it first.");
      this.sql.exec("UPDATE links SET open=? WHERE id=?", Number(open), id);
      return this.details(this.link(id));
    });
  }
  deleteLink(id) {
    return caught(async () => {
      this.link(id);
      for (const row of this.rows("SELECT id FROM sent WHERE link=?", id)) this.drop(row.id);
      this.sql.exec("DELETE FROM links WHERE id=?", id);
      await linkFor(this.env, id).clear();
      await this.measure();
      return {};
    });
  }
  files(id) {
    return caught(async () => {
      await this.expire();
      const link = this.details(this.link(id));
      const files = Map.groupBy(this.rows("SELECT f.* FROM files f JOIN sent s ON s.id=f.sent WHERE s.link=? AND s.done=1 ORDER BY f.id", id), file => file.sent);
      const sent = this.rows("SELECT id, at, name, note, seen FROM sent WHERE link=? AND done=1 ORDER BY at DESC, id DESC", id)
        .map(({seen, ...row}) => ({...row, fresh: !seen, until: row.at + KEEP, files: files.get(row.id).map(({sent, ...file}) => file)}));
      this.sql.exec("UPDATE sent SET seen=1 WHERE link=? AND done=1 AND seen=0", id);
      return {...this.space(), link: {...link, fresh: 0}, sent};
    });
  }
  part(file, number) {
    if (!Number.isInteger(file) || !Number.isInteger(number)) return undefined;
    return this.rows("SELECT data FROM parts p JOIN files f ON f.id=p.file JOIN sent s ON s.id=f.sent WHERE p.file=? AND p.number=? AND s.done=1", file, number)[0]?.data;
  }
  remove(id) {
    return caught(async () => {
      if (Number.isInteger(id)) this.drop(id);
      await this.measure();
      return this.space();
    });
  }

  // ---- Space ----

  drop(id) {
    this.sql.exec("DELETE FROM parts WHERE file IN (SELECT id FROM files WHERE sent=?)", id);
    this.sql.exec("DELETE FROM files WHERE sent=?", id);
    this.sql.exec("DELETE FROM sent WHERE id=?", id);
  }
  // Tells the Meter what this Box takes. False means that everyone's files together have no room for more.
  measure() { return meter(this.env).set(this.kv.get("email"), this.used(), this.env.TOTAL_MB * MB); }
  async expire() {
    const now = Date.now();
    const old = this.rows("SELECT id FROM sent WHERE at < CASE done WHEN 1 THEN ? ELSE ? END", now - KEEP, now - UNFINISHED);
    for (const {id} of old) this.drop(id);
    if (old.length) await this.measure();
  }
  async wake(wait) {
    const at = Date.now() + wait, next = await this.ctx.storage.getAlarm();
    if (next === null || next > at) await this.ctx.storage.setAlarm(at);
  }
  // Deletes old files, and once a day checks whether an administrator deleted this account.
  async alarm() {
    await this.expire();
    if (Date.now() - (this.kv.get("checked") || 0) > DAY - HOUR) {
      const {gone} = await sessionApi(this.env, {action: "drop-open", token: this.kv.get("grant"), value: {check: true}}).catch(() => ({}));
      if (gone) return this.erase();
      this.kv.put("checked", Date.now());
      await this.measure();
    }
    const waiting = this.rows("SELECT 1 FROM sent WHERE done=0 LIMIT 1").length;
    if (this.rows("SELECT 1 FROM links LIMIT 1").length) await this.wake(waiting ? UNFINISHED : DAY);
  }
  async erase() {
    for (const {id} of this.rows("SELECT id FROM links")) await linkFor(this.env, id).clear();
    await meter(this.env).set(this.kv.get("email"), 0, 0);
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
    this.setup();
  }

  // ---- Sending ----

  // File drop being turned off, or the owner losing their access, also closes their links.
  async available(phone) {
    const saved = this.checks.get(phone);
    let reason = saved?.reason;
    if (!(saved?.until > Date.now())) {
      reason = "";
      // Receiving files matters more than this check, so carry on when Apps Script doesn't reply.
      try { reason = (await sessionApi(this.env, {action: "drop-open", token: this.kv.get("grant"), phone}, 5000)).error || ""; }
      catch (error) { console.error(error.message); }
      this.checks.set(phone, {reason, until: Date.now() + 60000});
    }
    if (reason) throw new Problem(reason, {turnedOff: true});
  }
  // Slows down floods and password guessing from one place. Kept in memory only.
  pace(kind, address, limit, message, count = 1) {
    const now = Date.now(), key = kind + address;
    if (this.counts.size > 1000) this.counts.clear();
    let tries = this.counts.get(key);
    if (!tries || tries.until < now) this.counts.set(key, tries = {count: 0, until: now + 600000});
    if (tries.count + count > limit) throw new Problem(message);
    tries.count += count;
  }
  async unlock({lock}, password, address) {
    if (!lock) return;
    if (password === undefined || password === "") throw new Problem("This link needs a password.", {ask: true});
    if (typeof password !== "string" || password.length > 100) throw new Problem("That password isn’t right. Try again.", {ask: true, wrong: true});
    // Counted before the slow check, so many guesses at once don't get past the limit.
    this.pace("password", address, 10, "There have been too many tries. Wait ten minutes, then try again.");
    const {salt, hash} = JSON.parse(lock), typed = await scramble(password, salt);
    if (!crypto.subtle.timingSafeEqual(text.encode(typed), text.encode(hash))) throw new Problem("That password isn’t right. Try again.", {ask: true, wrong: true});
    this.counts.delete("password" + address);
  }
  room() { return Math.max(0, this.limit - this.used()); }
  read(id, password, phone, address) {
    return caught(async () => {
      await this.available(phone);
      await this.unlock(this.link(id), password, address);
      await this.expire();
      const link = this.link(id), {title, about, closes} = link, closed = this.closed(link);
      return closed ? {title, closes, closed} : {title, about, closes, closed, most: this.most, room: this.room()};
    });
  }
  // The key is known only to the browser that sends. Starting again with it carries on where it stopped.
  found(id, key) {
    return isUuid(key) ? this.rows("SELECT * FROM sent WHERE key=? AND link=?", key, id)[0] : undefined;
  }
  missing(sent) {
    return this.rows("SELECT id, size FROM files WHERE sent=? ORDER BY id", sent).map(({id, size}) => {
      const have = new Set(this.rows("SELECT number FROM parts WHERE file=?", id).map(row => row.number));
      return Array.from({length: partsOf(size)}, (_, number) => number).filter(number => !have.has(number));
    });
  }
  start({id, key, password, delivery}, phone, address) {
    return caught(async () => {
      if (!isUuid(key)) throw new Problem("Invalid request.");
      const before = this.found(id, key);
      if (before) {
        if (!before.done) this.sql.exec("UPDATE sent SET at=? WHERE id=?", Date.now(), before.id);
        return before.done ? {done: true} : {missing: this.missing(before.id)};
      }
      await this.available(phone);
      await this.unlock(this.link(id), password, address);
      await this.expire();
      // From here to the Meter nothing waits, so two people can't take the same last space.
      const link = this.link(id), closed = this.closed(link);
      if (closed) throw new Problem("This link stopped taking files.", {closed});
      const {name, note, files} = cleanDelivery(delivery, this.most);
      this.pace("send", address, 40, "Too many files are coming from your network. Try again in ten minutes.");
      if (this.found(id, key)) return {missing: this.missing(this.found(id, key).id)};
      const size = files.reduce((sum, file) => sum + file.size, 0);
      const full = "There isn’t enough room for these files right now. Send fewer, or ask the person who gave you the link to make room.";
      if (size > this.room()) throw new Problem(full, {field: "files", room: this.room()});
      const sent = this.sql.exec("INSERT INTO sent (key, link, at, name, note) VALUES (?,?,?,?,?) RETURNING id", key, id, Date.now(), name, note).one().id;
      for (const file of files) this.sql.exec("INSERT INTO files (sent, name, type, size) VALUES (?,?,?,?)", sent, file.name, file.type, file.size);
      let fits = false;
      try { fits = await this.measure(); }
      finally { if (!fits) this.drop(sent); }
      if (!fits) {
        await this.measure();
        throw new Problem(full, {field: "files"});
      }
      await this.wake(UNFINISHED);
      return {missing: this.missing(sent)};
    });
  }
  addPart(id, key, index, number, bytes) {
    return caught(() => {
      const sent = this.found(id, key);
      const file = sent && !sent.done && this.rows("SELECT id, size FROM files WHERE sent=? ORDER BY id LIMIT 1 OFFSET ?", sent.id, index)[0];
      if (!file) throw new Problem("This took too long, or was stopped. Send the files again.", {lost: true});
      if (number >= partsOf(file.size) || bytes.byteLength !== Math.min(PART, file.size - number * PART)) throw new Problem("A file changed while it was being sent. Choose it again.", {lost: true});
      this.sql.exec("INSERT OR REPLACE INTO parts VALUES (?,?,?)", file.id, number, bytes);
      return {};
    });
  }
  finish(id, key) {
    return caught(() => {
      const sent = this.found(id, key);
      if (!sent) throw new Problem("This took too long, or was stopped. Send the files again.", {lost: true});
      if (sent.done) return {done: true};
      const missing = this.missing(sent.id);
      if (missing.some(parts => parts.length)) return {missing};
      this.sql.exec("UPDATE sent SET done=1, at=? WHERE id=?", Date.now(), sent.id);
      return {done: true};
    });
  }
  cancel(id, key) {
    return caught(async () => {
      const sent = this.found(id, key);
      if (sent && !sent.done) {
        this.drop(sent.id);
        await this.measure();
      }
      return {};
    });
  }
}

// Whose Box a link belongs to.
export class Link extends DurableObject {
  owner() { return this.ctx.storage.kv.get("owner"); }
  set(email) { this.ctx.storage.kv.put("owner", email); }
  clear() { return this.ctx.storage.deleteAll(); }
}

// How many bytes each account's waiting files take.
export class Meter extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec("CREATE TABLE IF NOT EXISTS boxes (email TEXT PRIMARY KEY, bytes INTEGER) WITHOUT ROWID");
  }
  // Using less, or the same, always works, even after the limit is lowered.
  set(email, bytes, limit) {
    const before = this.sql.exec("SELECT bytes FROM boxes WHERE email=?", email).toArray()[0]?.bytes || 0;
    if (bytes === before) return true;
    const others = this.sql.exec("SELECT TOTAL(bytes) AS n FROM boxes WHERE email<>?", email).one().n;
    if (bytes > before && others + bytes > limit) return false;
    if (bytes) this.sql.exec("INSERT OR REPLACE INTO boxes VALUES (?,?)", email, bytes);
    else this.sql.exec("DELETE FROM boxes WHERE email=?", email);
    return true;
  }
}
