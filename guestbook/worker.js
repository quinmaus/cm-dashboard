// Stores the books and pages for guestbook.charlesmaus.com. Each book is one Durable Object with its
// notes, drawings and voice messages, and each account has a Library with the list of its books.
import {DurableObject} from "cloudflare:workers";
import {Problem, cleanBook, cleanPage} from "./model.js";

const DAY = 86400000;
const BOOK_LIMIT = 50;
const PAGE_LIMIT = 1000;
const BOOK_BYTES = 100000000;
// Pages are sent in groups of about this many characters, and sounds are kept in pieces of this many bytes.
const GROUP = 2000000;
const PIECE = 1000000;
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const uuid = value => {
  if (typeof value !== "string" || !UUID.test(value)) throw new Problem("This guest book isn’t available. Check the link with the person who made it.");
  return value;
};
const bookFor = (env, id) => env.BOOKS.get(env.BOOKS.idFromName(uuid(id)));
const totalFor = env => env.TOTAL.get(env.TOTAL.idFromName("total"));
const libraryFor = (env, email) => env.LIBRARIES.get(env.LIBRARIES.idFromName(email));

async function sessionApi(env, body, wait = 15000) {
  const response = await fetch(env.SESSION_API, {method: "POST", headers: {"Content-Type": "text/plain"},
    body: JSON.stringify({app: "guestbook", ...body}), signal: AbortSignal.timeout(wait)});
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
  async list(env, email) {
    const [{books}, used] = await Promise.all([libraryFor(env, email).list(email), totalFor(env).used()]);
    return {books, used: used / (env.TOTAL_MB * 1000000)};
  },
  async save(env, email, value) {
    const id = uuid(value.id), book = cleanBook(value.book);
    if (!await libraryFor(env, email).add(id)) throw new Problem("You can keep up to " + BOOK_LIMIT + " guest books. Delete one first.");
    return bookFor(env, id).save(id, email, value.revision ?? null, book, value.open === true);
  },
  async delete(env, email, value) {
    const id = uuid(value.id);
    const result = await bookFor(env, id).erase(email);
    if (!result.problem) await libraryFor(env, email).remove(id);
    return result;
  },
  get: (env, email, value) => bookFor(env, value.id).get(email),
  pages: (env, email, value) => bookFor(env, value.id).pages(value.after, email),
  sound: (env, email, value) => bookFor(env, value.id).sound(value.page, email),
  hide: (env, email, value) => bookFor(env, value.id).hide(email, value.page, value.hidden === true),
  remove: (env, email, value) => bookFor(env, value.id).remove(email, value.page)
};
// Guests need only the link.
const open = {
  open: (env, value, phone) => bookFor(env, value.id).open(phone),
  sign: (env, value, phone, address) => bookFor(env, value.id).sign(uuid(value.key), value.page, value.waited, phone, address),
  read: (env, value, phone) => bookFor(env, value.id).guestPages(value.after, phone),
  listen: (env, value, phone) => bookFor(env, value.id).guestSound(value.page, phone)
};

export default {
  async fetch(request, env) {
    if (request.headers.get("Origin") !== env.SITE) return new Response("CM Guest book", {status: request.method === "GET" ? 200 : 403});
    const headers = {"Access-Control-Allow-Origin": env.SITE, Vary: "Origin", "Cache-Control": "no-store"};
    if (request.method === "OPTIONS") {
      return new Response(null, {status: 204, headers: {...headers, "Access-Control-Allow-Methods": "POST",
        "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Max-Age": "86400"}});
    }
    if (request.method !== "POST") return new Response(null, {status: 405, headers});
    let result;
    try {
      const raw = await request.text();
      if (raw.length > 4100000) throw new Problem("That is too long to save.");
      let body;
      try { body = JSON.parse(raw); } catch { throw new Problem("Invalid request."); }
      const {action, token, value = {}, phone} = body || {};
      if (!value || typeof value !== "object") throw new Problem("Invalid request.");
      if (Object.hasOwn(open, action)) result = await open[action](env, value, phone === true, request.headers.get("CF-Connecting-IP") || "");
      else if (Object.hasOwn(owned, action)) result = await owned[action](env, await account(env, token, phone === true), value);
      else throw new Problem("Invalid request.");
      // Problems inside a Durable Object come back as values, because errors lose their details on the way.
      if (result?.problem) throw new Problem(result.problem, result.more);
    } catch (error) {
      if (!(error instanceof Problem)) console.error(error.message);
      result = {...error.more, error: error instanceof Problem ? error.message : "Guest book is unavailable right now. Try again in a minute."};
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

export class Book extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.kv = ctx.storage.kv;
    this.senders = new Map();
  }
  setup() {
    this.sql.exec(`CREATE TABLE IF NOT EXISTS pages (id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT UNIQUE, at INTEGER, size INTEGER, hidden INTEGER DEFAULT 0, data TEXT);
      CREATE TABLE IF NOT EXISTS sounds (page INTEGER, piece INTEGER, data BLOB, PRIMARY KEY (page, piece)) WITHOUT ROWID`);
  }
  // The saved book: {id, owner, revision, open, updated, book}.
  mine(email) {
    const saved = this.kv.get("saved");
    if (!saved || saved.owner !== email) throw new Problem("This guest book isn’t available.");
    return saved;
  }
  used() { return this.sql.exec("SELECT COUNT(*) AS count, TOTAL(size) AS bytes FROM pages").one(); }
  details({id, revision, open, book}) { return {id, revision, open, book, count: this.used().count}; }

  get(email) { return caught(() => this.details(this.mine(email))); }
  save(id, email, revision, book, open) {
    return caught(() => {
      const before = this.kv.get("saved");
      if (before && before.owner !== email) throw new Problem("This guest book isn’t available.");
      if ((before?.revision ?? null) !== revision) {
        throw new Problem("This book changed somewhere else, or was deleted. Reload it before saving.");
      }
      this.setup();
      const saved = {id, owner: email, revision: crypto.randomUUID(), open, updated: Date.now(), book};
      this.kv.put("saved", saved);
      return this.details(saved);
    });
  }
  async erase(email) {
    return caught(async () => {
      const saved = this.kv.get("saved");
      if (saved) this.mine(email);
      await this.ctx.storage.deleteAll();
      if (saved) await totalFor(this.env).forget(saved.id);
      return {};
    });
  }
  summary(email) {
    const saved = this.kv.get("saved");
    if (saved?.owner !== email) return null;
    const {id, updated, open, book: {title, date, cover}} = saved;
    return {id, title, date, cover, updated, open, count: this.used().count};
  }
  // One group of pages, oldest first. `more` is where the next group starts.
  group(after, hidden) {
    const pages = [];
    let length = 0, more;
    for (const row of this.sql.exec("SELECT id, at, hidden, data FROM pages WHERE id>? AND hidden<=? ORDER BY id", Number.isInteger(after) ? after : 0, hidden)) {
      if (pages.length && (length += row.data.length) > GROUP) { more = pages.at(-1).id; break; }
      pages.push({...JSON.parse(row.data), id: row.id, at: row.at, ...(row.hidden && {hidden: true})});
    }
    return {pages, more};
  }
  recording(page, hidden) {
    const row = Number.isInteger(page) && this.sql.exec("SELECT data FROM pages WHERE id=? AND hidden<=?", page, hidden).toArray()[0];
    const pieces = row ? this.sql.exec("SELECT data FROM sounds WHERE page=? ORDER BY piece", page).toArray() : [];
    if (!pieces.length) throw new Problem("This voice message was deleted.");
    let letters = "";
    for (const {data} of pieces) {
      const bytes = new Uint8Array(data);
      for (let at = 0; at < bytes.length; at += 8192) letters += String.fromCharCode(...bytes.subarray(at, at + 8192));
    }
    return {type: JSON.parse(row.data).type, data: btoa(letters)};
  }
  pages(after, email) { return caught(() => { this.mine(email); return this.group(after, 1); }); }
  sound(page, email) { return caught(() => { this.mine(email); return this.recording(page, 1); }); }
  hide(email, page, hidden) {
    return caught(() => {
      this.mine(email);
      if (!Number.isInteger(page)) throw new Problem("Choose a page.");
      this.sql.exec("UPDATE pages SET hidden=? WHERE id=?", hidden ? 1 : 0, page);
      return {};
    });
  }
  remove(email, page) {
    return caught(async () => {
      const saved = this.mine(email);
      if (!Number.isInteger(page)) throw new Problem("Choose a page.");
      const row = this.sql.exec("DELETE FROM pages WHERE id=? RETURNING size", page).toArray()[0];
      this.sql.exec("DELETE FROM sounds WHERE page=?", page);
      if (row) await totalFor(this.env).add(saved.id, -row.size);
      return {};
    });
  }

  // Guest book being turned off, or the owner losing their access, also closes the book to guests.
  async available(phone) {
    const saved = this.kv.get("saved");
    if (!saved) throw new Problem("This guest book isn’t available. Check the link with the person who made it.");
    const stopped = await libraryFor(this.env, saved.owner).stopped(phone);
    if (stopped) throw new Problem(stopped, {turnedOff: true});
    // The book may have changed or been deleted during the wait.
    const now = this.kv.get("saved");
    if (!now) throw new Problem("This guest book isn’t available.");
    return now;
  }
  open(phone) {
    return caught(async () => {
      const {open, book} = await this.available(phone);
      return {open, book, count: book.read ? this.sql.exec("SELECT COUNT(*) AS n FROM pages WHERE hidden=0").one().n : 0};
    });
  }
  async readable(phone) {
    const {book} = await this.available(phone);
    if (!book.read) throw new Problem("Only the person who made this book can read it.");
  }
  guestPages(after, phone) { return caught(async () => { await this.readable(phone); return this.group(after, 0); }); }
  guestSound(page, phone) { return caught(async () => { await this.readable(phone); return this.recording(page, 0); }); }

  sign(key, input, waited, phone, address) {
    return caught(async () => {
      const saved = await this.available(phone);
      // An iPad that lost its connection may send the same page again.
      const signed = () => this.sql.exec("SELECT id FROM pages WHERE key=?", key).toArray().length > 0;
      if (signed()) return {signed: true};
      if (!saved.open) throw new Problem("This guest book is closed.", {closed: true});
      this.pace(address);
      const {page, sound} = cleanPage(saved.book, input);
      const data = JSON.stringify(page), size = data.length + (sound?.length || 0), {count, bytes} = this.used();
      if (count >= PAGE_LIMIT || bytes + size > BOOK_BYTES || !await totalFor(this.env).add(saved.id, size)) {
        throw new Problem("This guest book is full.", {full: true});
      }
      // The same page may have arrived, or the book been deleted, while the room was being counted.
      if (!this.kv.get("saved")) {
        await totalFor(this.env).forget(saved.id);
        throw new Problem("This guest book isn’t available.");
      }
      if (signed()) {
        await totalFor(this.env).add(saved.id, -size);
        return {signed: true};
      }
      // Pages that waited for a connection keep the time they were made.
      const at = Date.now() - (Number.isFinite(waited) ? Math.min(Math.max(waited, 0), 30 * DAY) : 0);
      this.ctx.storage.transactionSync(() => {
        const {id} = this.sql.exec("INSERT INTO pages (key, at, size, data) VALUES (?,?,?,?) RETURNING id", key, Math.round(at), size, data).one();
        for (let piece = 0; sound && piece * PIECE < sound.length; piece++) {
          this.sql.exec("INSERT INTO sounds VALUES (?,?,?)", id, piece, sound.slice(piece * PIECE, (piece + 1) * PIECE));
        }
      });
      return {signed: true};
    });
  }
  // Slows down floods from one place, with room for a whole party on the same network. Kept in memory only.
  pace(address) {
    const now = Date.now();
    if (this.senders.size > 1000) this.senders.clear();
    let sender = this.senders.get(address);
    if (!sender || sender.until < now) this.senders.set(address, sender = {count: 0, until: now + 600000});
    if (++sender.count > 100) throw new Problem("Too many pages are coming from your network. Try again in ten minutes.");
  }
}

// Counts what all books hold together, because every CM app shares one storage allowance.
export class Total extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec("CREATE TABLE IF NOT EXISTS books (id TEXT PRIMARY KEY, bytes INTEGER)");
  }
  used() { return this.sql.exec("SELECT TOTAL(bytes) AS n FROM books").one().n; }
  // Makes room for a page, or gives it back. Returns false when there isn't enough left.
  add(id, bytes) {
    if (bytes > 0 && this.used() + bytes > this.env.TOTAL_MB * 1000000) return false;
    this.sql.exec("INSERT INTO books VALUES (?1, max(0, ?2)) ON CONFLICT (id) DO UPDATE SET bytes=max(0, bytes+?2)", id, bytes);
    return true;
  }
  forget(id) { this.sql.exec("DELETE FROM books WHERE id=?", id); }
}

export class Library extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.kv = ctx.storage.kv;
    this.checks = new Map();
    this.setup();
  }
  setup() { this.sql.exec("CREATE TABLE IF NOT EXISTS books (id TEXT PRIMARY KEY)"); }
  // The grant lets this service ask whether the owner may still use Guest book while they are signed out.
  async seen(grant) {
    this.kv.put("grant", grant);
    this.checks.clear();
    if (await this.ctx.storage.getAlarm() === null) await this.ctx.storage.setAlarm(Date.now() + DAY);
  }
  ids() { return this.sql.exec("SELECT id FROM books").toArray().map(row => row.id); }
  async list(email) {
    const books = await Promise.all(this.ids().map(id => bookFor(this.env, id).summary(email)));
    return {books: books.filter(Boolean)};
  }
  add(id) {
    const ids = this.ids();
    if (!ids.includes(id) && ids.length >= BOOK_LIMIT) return false;
    this.sql.exec("INSERT OR IGNORE INTO books (id) VALUES (?)", id);
    return true;
  }
  remove(id) { this.sql.exec("DELETE FROM books WHERE id=?", id); }

  // The reason guests can't open this owner's books, or "".
  async stopped(phone) {
    const saved = this.checks.get(phone);
    if (saved?.until > Date.now()) return saved.reason;
    let reason = "";
    // Guests' pages matter more than this check, so carry on when Apps Script doesn't reply.
    try { reason = (await sessionApi(this.env, {action: "guestbook-open", token: this.kv.get("grant"), phone}, 5000)).error || ""; }
    catch (error) { console.error(error.message); }
    this.checks.set(phone, {reason, until: Date.now() + 60000});
    return reason;
  }
  // Checks once a day whether an administrator deleted this account, and erases its books if so.
  async alarm() {
    const ids = this.ids();
    if (!ids.length) return;
    const {gone, email} = await sessionApi(this.env, {action: "guestbook-open", token: this.kv.get("grant"), value: {check: true}}).catch(() => ({}));
    if (gone) {
      for (const id of ids) await bookFor(this.env, id).erase(email);
      await this.ctx.storage.deleteAll();
      this.setup();
    } else await this.ctx.storage.setAlarm(Date.now() + DAY);
  }
}
