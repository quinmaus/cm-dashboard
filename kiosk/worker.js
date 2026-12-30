// Stores the kiosks and visitor lists for kiosk.charlesmaus.com. Each kiosk is one Durable Object with its
// own visits, and each account has a Library with the list of its kiosks.
import {DurableObject} from "cloudflare:workers";
import {Problem, cleanAnswers, cleanKiosk, foldName, publicKiosk, text} from "./model.js";

const DAY = 86400000;
const KIOSK_LIMIT = 20;
const VISIT_LIMIT = 20000;
// Someone who forgot to sign out stops counting as here after this long, so each morning starts empty.
const HERE = 16 * 3600000;
const TRIES = 5, TRY_TIME = 300000;
// Wrong PINs for all user numbers together, so nobody can go through the numbers one by one.
const STATION_TRIES = 40;
// The iPad signs people out much sooner. This is for one that lost its connection.
const STATION_TIME = 15 * 60000;
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const GONE = "This kiosk isn’t available. Check the link with the person who set it up.";
const uuid = value => {
  if (typeof value !== "string" || !UUID.test(value)) throw new Problem(GONE);
  return value;
};
const kioskFor = (env, id) => env.KIOSKS.get(env.KIOSKS.idFromName(uuid(id)));
const libraryFor = (env, email) => env.LIBRARIES.get(env.LIBRARIES.idFromName(email));

async function sessionApi(env, body, wait = 15000) {
  const response = await fetch(env.SESSION_API, {method: "POST", headers: {"Content-Type": "text/plain"},
    body: JSON.stringify({app: "kiosk", ...body}), signal: AbortSignal.timeout(wait)});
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
  async save(env, email, value) {
    const id = uuid(value.id), kiosk = cleanKiosk(value.kiosk);
    if (!await libraryFor(env, email).add(id)) throw new Problem("You can keep up to " + KIOSK_LIMIT + " kiosks. Delete one first.");
    return kioskFor(env, id).save(id, email, value.revision ?? null, kiosk);
  },
  async delete(env, email, value) {
    const id = uuid(value.id);
    const result = await kioskFor(env, id).erase(email);
    if (!result.problem) await libraryFor(env, email).remove(id);
    return result;
  },
  get: (env, email, value) => kioskFor(env, value.id).get(email),
  visits: (env, email, value) => kioskFor(env, value.id).visits(email, value.since),
  out: (env, email, value) => kioskFor(env, value.id).ownerOut(email, value.visit),
  remove: (env, email, value) => kioskFor(env, value.id).removeVisit(email, value.visit),
  clear: (env, email, value) => kioskFor(env, value.id).clear(email),
  "key-reset": (env, email, value) => kioskFor(env, value.id).resetKey(email)
};
// The device needs no account. It has the kiosk's key, which can sign people in and out but never opens the list.
const open = {
  read: (kiosk, value, phone) => kiosk.read(value.key, value.rev, phone),
  "sign-in": (kiosk, value, phone) => kiosk.signIn(value.key, value, phone),
  "sign-out": (kiosk, value, phone) => kiosk.signOut(value.key, value, phone),
  // These also need the staff PIN.
  staff: (kiosk, value, phone) => kiosk.staff(value.key, value.pin, phone),
  "staff-out": (kiosk, value, phone) => kiosk.staffOut(value.key, value.pin, value.visit, phone),
  // The inventory station. Signing in takes a user number and a PIN, and gives a session for the rest.
  "station-in": (kiosk, value, phone) => kiosk.stationIn(value.key, value, phone),
  station: (kiosk, value, phone) => kiosk.station(value.key, value, phone),
  "station-end": (kiosk, value) => kiosk.stationEnd(value.session)
};

export default {
  async fetch(request, env) {
    if (request.headers.get("Origin") !== env.SITE) return new Response("CM Kiosk", {status: request.method === "GET" ? 200 : 403});
    const headers = {"Access-Control-Allow-Origin": env.SITE, Vary: "Origin", "Cache-Control": "no-store"};
    if (request.method === "OPTIONS") {
      return new Response(null, {status: 204, headers: {...headers, "Access-Control-Allow-Methods": "POST",
        "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Max-Age": "86400"}});
    }
    if (request.method !== "POST") return new Response(null, {status: 405, headers});
    let result;
    try {
      const raw = await request.text();
      if (raw.length > 100000) throw new Problem("That is too long to save.");
      let body;
      try { body = JSON.parse(raw); } catch { throw new Problem("Invalid request."); }
      const {action, token, value = {}, phone} = body || {};
      if (!value || typeof value !== "object") throw new Problem("Invalid request.");
      if (Object.hasOwn(open, action)) result = await open[action](kioskFor(env, value.id), value, phone === true);
      else if (Object.hasOwn(owned, action)) result = await owned[action](env, await account(env, token, phone === true), value);
      else throw new Problem("Invalid request.");
      // Problems inside a Durable Object come back as values, because errors lose their details on the way.
      if (result?.problem) throw new Problem(result.problem, result.more);
    } catch (error) {
      if (!(error instanceof Problem)) console.error(error.message);
      result = {...error.more, error: error instanceof Problem ? error.message : "Kiosk is unavailable right now. Try again in a minute."};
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

export class Kiosk extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.kv = ctx.storage.kv;
    this.recent = {count: 0, until: 0};
  }
  setup() {
    this.sql.exec(`CREATE TABLE IF NOT EXISTS visits (id INTEGER PRIMARY KEY AUTOINCREMENT, request TEXT UNIQUE, name TEXT, folded TEXT, answers TEXT, at INTEGER, out INTEGER);
      CREATE INDEX IF NOT EXISTS visits_at ON visits (at)`);
  }
  // The saved kiosk: {id, owner, revision, updated, kiosk, key}.
  mine(email) {
    const saved = this.kv.get("saved");
    if (!saved || saved.owner !== email) throw new Problem("This kiosk isn’t available.");
    return saved;
  }
  desk({kiosk}) { return kiosk.pages.find(page => page.kind === "desk"); }
  // Who is here now. Without signing out, nobody can know.
  here(saved) {
    if (!this.desk(saved)?.out) return [];
    return this.sql.exec("SELECT id, name, at FROM visits WHERE out IS NULL AND at>? ORDER BY at", Date.now() - HERE).toArray();
  }
  details(saved) {
    return {id: saved.id, revision: saved.revision, kiosk: saved.kiosk, key: saved.key, seen: this.kv.get("seen"), here: this.here(saved).length};
  }
  // Visits are erased after the number of days that the owner chose.
  forget({kiosk}) { this.sql.exec("DELETE FROM visits WHERE at<?", Date.now() - kiosk.keep * DAY); }

  get(email) { return caught(() => this.details(this.mine(email))); }
  save(id, email, revision, kiosk) {
    return caught(async () => {
      const before = this.kv.get("saved");
      if (before && before.owner !== email) throw new Problem("This kiosk isn’t available.");
      if ((before?.revision ?? null) !== revision) {
        throw new Problem("This kiosk changed somewhere else, or was deleted. Reload it before saving.");
      }
      this.setup();
      const saved = {id, owner: email, revision: crypto.randomUUID(), updated: Date.now(), kiosk, key: before?.key || crypto.randomUUID()};
      this.kv.put("saved", saved);
      this.forget(saved);
      if (await this.ctx.storage.getAlarm() === null) await this.ctx.storage.setAlarm(Date.now() + DAY);
      return this.details(saved);
    });
  }
  async erase(email) {
    return caught(async () => {
      if (this.kv.get("saved")) this.mine(email);
      await this.ctx.storage.deleteAlarm();
      await this.ctx.storage.deleteAll();
      return {};
    });
  }
  async alarm() {
    const saved = this.kv.get("saved");
    if (!saved) return;
    this.forget(saved);
    await this.ctx.storage.setAlarm(Date.now() + DAY);
  }
  summary(email) {
    const saved = this.kv.get("saved");
    if (saved?.owner !== email) return null;
    const {title, color, pages} = saved.kiosk;
    return {id: saved.id, title, color, pages: pages.length, updated: saved.updated, seen: this.kv.get("seen"), out: Boolean(this.desk(saved)?.out), here: this.here(saved).length};
  }
  visits(email, since) {
    return caught(() => {
      const saved = this.mine(email);
      this.forget(saved);
      const list = this.sql.exec("SELECT id, name, answers, at, out FROM visits WHERE at>=? ORDER BY at DESC", Number.isInteger(since) ? since : 0).toArray();
      return {...this.details(saved), present: this.here(saved).map(visit => visit.id), visits: list.map(visit => ({...visit, answers: JSON.parse(visit.answers)}))};
    });
  }
  leave(visit) {
    if (!Number.isInteger(visit)) throw new Problem("Choose a visit.");
    this.sql.exec("UPDATE visits SET out=? WHERE id=? AND out IS NULL", Date.now(), visit);
  }
  ownerOut(email, visit) { return caught(() => { this.mine(email); this.leave(visit); return {}; }); }
  removeVisit(email, visit) {
    return caught(() => {
      this.mine(email);
      if (!Number.isInteger(visit)) throw new Problem("Choose a visit.");
      this.sql.exec("DELETE FROM visits WHERE id=?", visit);
      return {};
    });
  }
  clear(email) { return caught(() => { this.mine(email); this.sql.exec("DELETE FROM visits"); return {}; }); }
  resetKey(email) {
    return caught(() => {
      const saved = {...this.mine(email), key: crypto.randomUUID()};
      this.kv.put("saved", saved);
      this.kv.delete("seen");
      return this.details(saved);
    });
  }

  // ---- The device ----

  // Kiosk being turned off, or the owner losing their access, also stops the device.
  async device(key, phone) {
    const before = this.kv.get("saved");
    if (!before) throw new Problem(GONE, {shut: true});
    const stopped = await libraryFor(this.env, before.owner).stopped(phone);
    if (stopped) throw new Problem(stopped, {turnedOff: true});
    // The kiosk may have changed during the check above.
    const saved = this.kv.get("saved");
    if (!saved) throw new Problem(GONE, {shut: true});
    if (!UUID.test(key || "") || saved.key !== key) throw new Problem("This kiosk link doesn’t work anymore. Ask the person who set it up for the new one.", {shut: true});
    return saved;
  }
  read(key, rev, phone) {
    return caught(async () => {
      const saved = await this.device(key, phone), now = Date.now();
      if (now - (this.kv.get("seen") || 0) > 240000) this.kv.put("seen", now);
      return rev === saved.revision ? {rev} : {rev: saved.revision, kiosk: publicKiosk(saved.kiosk)};
    });
  }
  signIn(key, value, phone) {
    return caught(async () => {
      const saved = await this.device(key, phone), desk = this.desk(saved), now = Date.now();
      // A device that lost its connection sends the time of the sign-in later.
      const late = Number.isInteger(value.at), at = late && value.at <= now && value.at > now - 7 * DAY ? value.at : now;
      if (!desk) throw new Problem("This kiosk doesn’t sign people in anymore.", {changed: true});
      const request = uuid(value.request), name = text(value.name, 80, "your name", true);
      const answers = cleanAnswers(desk, value.answers, late);
      // Sending twice, such as after a lost connection, counts once.
      if (this.sql.exec("SELECT id FROM visits WHERE request=?", request).toArray().length) return {name};
      this.pace();
      if (this.sql.exec("SELECT COUNT(*) AS n FROM visits").one().n >= VISIT_LIMIT) throw new Problem("The visitor list is full. Tell someone at the desk.");
      this.sql.exec("INSERT INTO visits (request, name, folded, answers, at) VALUES (?,?,?,?,?)", request, name, foldName(name), JSON.stringify(answers), at);
      return {name};
    });
  }
  // Needs the whole name, so the screen never shows who else is here.
  signOut(key, value, phone) {
    return caught(async () => {
      const saved = await this.device(key, phone);
      if (!this.desk(saved)?.out) throw new Problem("This kiosk doesn’t sign people out anymore.", {changed: true});
      const folded = foldName(text(value.name, 80, "your name", true));
      this.pace();
      const found = this.sql.exec("SELECT id, name, at FROM visits WHERE out IS NULL AND at>? AND folded=? ORDER BY at", Date.now() - HERE, folded).toArray();
      if (!found.length) throw new Problem("That name isn’t signed in. Type it the way you did when you signed in, or ask someone at the desk.");
      const visit = found.length === 1 ? found[0] : found.find(({id}) => id === value.visit);
      // Two people with the same name choose by the time they came in.
      if (!visit) return {choose: found.map(({id, at}) => ({id, at}))};
      this.leave(visit.id);
      return {name: visit.name};
    });
  }
  // Wrong PINs are counted in storage, so a restart doesn't give more tries.
  checkPin(saved, pin) {
    const now = Date.now(), before = this.kv.get("tries"), tries = before?.until > now ? before : {count: 0, until: now + TRY_TIME};
    if (tries.count >= TRIES) throw new Problem("Too many wrong PINs. Try again in 5 minutes.");
    if (pin === saved.kiosk.pin) {
      if (before) this.kv.delete("tries");
      return;
    }
    this.kv.put("tries", {count: tries.count + 1, until: now + TRY_TIME});
    throw new Problem("That isn’t the PIN.", {wrong: true});
  }
  staff(key, pin, phone) {
    return caught(async () => {
      const saved = await this.device(key, phone);
      this.checkPin(saved, pin);
      return {out: Boolean(this.desk(saved)?.out), here: this.here(saved)};
    });
  }
  staffOut(key, pin, visit, phone) {
    return caught(async () => {
      const saved = await this.device(key, phone);
      this.checkPin(saved, pin);
      this.leave(visit);
      return {here: this.here(saved)};
    });
  }
  // ---- The inventory station ----

  // Apps Script keeps the items, the people and their PINs (apps-script/Station.js). This counts wrong PINs, in
  // storage so a restart doesn't give more tries, and remembers who is signed in.
  async stationReady(key, phone) {
    const saved = await this.device(key, phone);
    if (!saved.kiosk.pages.some(page => page.kind === "station")) throw new Problem("This kiosk doesn’t have an inventory station anymore.", {changed: true, ended: true});
    return saved;
  }
  current(name) {
    const now = Date.now();
    return Object.fromEntries(Object.entries(this.kv.get(name) || {}).filter(([, {until}]) => until > now));
  }
  // Asks Apps Script something that takes a PIN, and counts the wrong ones for `name`.
  async guess(name, ask) {
    const tries = this.current("station-tries"), mine = tries[name]?.count || 0;
    if (mine >= TRIES || Object.values(tries).reduce((sum, {count}) => sum + count, 0) >= STATION_TRIES) throw new Problem("Too many wrong PINs. Try again in 5 minutes.");
    // Counted before the answer, so many guesses at once don't get more tries.
    tries[name] = {count: mine + 1, until: tries[name]?.until || Date.now() + TRY_TIME};
    this.kv.put("station-tries", tries);
    let result;
    const giveBack = all => {
      const left = this.current("station-tries");
      if (!left[name]) return;
      if (all || --left[name].count < 1) delete left[name];
      this.kv.put("station-tries", left);
    };
    try { result = await ask(); }
    catch (error) { giveBack(); throw error; }
    if (result.problem) { giveBack(); throw new Problem(result.problem, result.more); }
    if (!result.wrong) giveBack(true);
    return result;
  }
  stationIn(key, {number, pin}, phone) {
    return caught(async () => {
      const saved = await this.stationReady(key, phone);
      if (typeof number !== "string" || !/^\d{1,10}$/.test(number) || typeof pin !== "string" || !/^\d{1,8}$/.test(pin)) throw new Problem("Enter your user number and your PIN.");
      const result = await this.guess(number, () => libraryFor(this.env, saved.owner).station({do: "sign-in", number, pin}, phone));
      if (result.wrong) throw new Problem("That user number and PIN don’t match.", {wrong: true});
      const session = crypto.randomUUID();
      this.kv.put("station-sessions", {...this.current("station-sessions"), [session]: {person: result.person.id, until: Date.now() + STATION_TIME}});
      return {...result, session};
    });
  }
  station(key, value, phone) {
    return caught(async () => {
      const saved = await this.stationReady(key, phone);
      const sessions = this.current("station-sessions");
      const mine = typeof value.session === "string" && Object.hasOwn(sessions, value.session) ? sessions[value.session] : null;
      if (!mine) throw new Problem("You were signed out. Sign in again.", {ended: true});
      mine.until = Date.now() + STATION_TIME;
      this.kv.put("station-sessions", sessions);
      if (!["list", "stock", "new", "out", "in", "manage", "me", "person"].includes(value.do)) throw new Problem("Choose what to do.");
      const sent = Object.fromEntries(["do", "op", "count", "from", "to", "title", "barcode", "loan", "what", "value"].map(name => [name, value[name]]));
      // `id` is the kiosk's.
      sent.id = value.item;
      const ask = () => libraryFor(this.env, saved.owner).station({...sent, person: mine.person}, phone);
      // Changing your own number or PIN takes your current PIN. An iPad someone left signed in doesn't give more guesses.
      const result = value.do === "me" ? await this.guess(mine.person, ask) : await ask();
      if (result.wrong) throw new Problem("That isn’t your current PIN.");
      if (result.problem) throw new Problem(result.problem, result.more);
      if (result.ended) {
        await this.stationEnd(value.session);
        throw new Problem("Your user number was turned off. Ask the person who set this up.", {ended: true});
      }
      return result;
    });
  }
  stationEnd(session) {
    const {[session]: gone, ...rest} = this.current("station-sessions");
    if (gone) this.kv.put("station-sessions", rest);
    return {};
  }
  // Slows down a flood from someone who copied the link. Kept in memory only.
  pace() {
    const now = Date.now();
    if (this.recent.until < now) this.recent = {count: 0, until: now + 600000};
    if (++this.recent.count > 600) throw new Problem("The kiosk is very busy. Try again in ten minutes.");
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
  setup() { this.sql.exec("CREATE TABLE IF NOT EXISTS kiosks (id TEXT PRIMARY KEY)"); }
  // The grant lets this service ask whether the owner may still use Kiosk while they are signed out.
  async seen(grant) {
    this.kv.put("grant", grant);
    this.checks.clear();
    if (await this.ctx.storage.getAlarm() === null) await this.ctx.storage.setAlarm(Date.now() + DAY);
  }
  ids() { return this.sql.exec("SELECT id FROM kiosks").toArray().map(row => row.id); }
  async list(email) {
    const kiosks = await Promise.all(this.ids().map(id => kioskFor(this.env, id).summary(email)));
    return {kiosks: kiosks.filter(Boolean)};
  }
  add(id) {
    const ids = this.ids();
    if (!ids.includes(id) && ids.length >= KIOSK_LIMIT) return false;
    this.sql.exec("INSERT OR IGNORE INTO kiosks VALUES (?)", id);
    return true;
  }
  remove(id) { this.sql.exec("DELETE FROM kiosks WHERE id=?", id); }

  // Asks Apps Script to read or change the owner's inventory. A problem comes back as a value.
  async station(value, phone) {
    let result;
    try { result = await sessionApi(this.env, {action: "kiosk-station", token: this.kv.get("grant"), phone, value}, 30000); }
    catch (error) {
      console.error(error.message);
      // It may have been saved. Sending the same change again counts once.
      return {problem: "The inventory didn’t answer. Try again.", more: {again: true}};
    }
    return result.error ? {problem: result.error} : result;
  }

  // The reason people can't use this owner's kiosks, or "".
  async stopped(phone) {
    const saved = this.checks.get(phone);
    if (saved?.until > Date.now()) return saved.reason;
    let reason = "";
    // Signing people in matters more than this check, so carry on when Apps Script doesn't reply.
    try { reason = (await sessionApi(this.env, {action: "kiosk-open", token: this.kv.get("grant"), phone}, 5000)).error || ""; }
    catch (error) { console.error(error.message); }
    this.checks.set(phone, {reason, until: Date.now() + 60000});
    return reason;
  }
  // Checks once a day whether an administrator deleted this account, and erases its kiosks if so.
  async alarm() {
    const ids = this.ids();
    if (!ids.length) return;
    const {gone, email} = await sessionApi(this.env, {action: "kiosk-open", token: this.kv.get("grant"), value: {check: true}}).catch(() => ({}));
    if (gone) {
      for (const id of ids) await kioskFor(this.env, id).erase(email);
      await this.ctx.storage.deleteAll();
      this.setup();
    } else await this.ctx.storage.setAlarm(Date.now() + DAY);
  }
}
