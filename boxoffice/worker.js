// Stores the events and tickets for boxoffice.charlesmaus.com. Each event is one Durable Object, so
// tickets can't be oversold or used twice, and each account has a Library with the list of its events.
import {DurableObject} from "cloudflare:workers";
import {Problem, cleanEmail, cleanEvent, cleanPicks, moments, newCode, publicEvent, readCode, text, total} from "./model.js";

const DAY = 86400000;
const EVENT_LIMIT = 100;
// Given back tickets count here too, so nobody can fill the storage by taking and returning them.
const ROW_LIMIT = 10000;
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const GONE = "This event isn’t available. Check the link with the person who sent it.";
const uuid = value => {
  if (typeof value !== "string" || !UUID.test(value)) throw new Problem(GONE);
  return value;
};
const eventFor = (env, id) => env.EVENTS.get(env.EVENTS.idFromName(uuid(id)));
const libraryFor = (env, email) => env.LIBRARIES.get(env.LIBRARIES.idFromName(email));

async function sessionApi(env, body, wait = 15000) {
  const response = await fetch(env.SESSION_API, {method: "POST", headers: {"Content-Type": "text/plain"},
    body: JSON.stringify({app: "boxoffice", ...body}), signal: AbortSignal.timeout(wait)});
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
    const id = uuid(value.id), library = libraryFor(env, email);
    const event = cleanEvent(value.event);
    if (!await library.add(id)) throw new Problem("You can keep up to " + EVENT_LIMIT + " events. Delete one first.");
    return eventFor(env, id).save(id, email, value.revision ?? null, event, value.open === true);
  },
  async delete(env, email, value) {
    const id = uuid(value.id);
    const result = await eventFor(env, id).erase(email);
    if (!result.problem) await libraryFor(env, email).remove(id);
    return result;
  },
  get: (env, email, value) => eventFor(env, value.id).get(email),
  guests: (env, email, value) => eventFor(env, value.id).guests(email),
  add: (env, email, value) => eventFor(env, value.id).addGuests(email, value),
  cancel: (env, email, value) => eventFor(env, value.id).cancel(email, value.ticket),
  "door-reset": (env, email, value) => eventFor(env, value.id).resetDoor(email)
};
// These need no account. Guests have the key of their own tickets, and helpers the key of the door.
const open = {
  read: (event, value, phone) => event.read(value.key, phone),
  reserve: (event, value, phone, address) => event.reserve(uuid(value.key), value, phone, address),
  return: (event, value, phone) => event.giveBack(value.key, value.ticket, phone),
  door: (event, value, phone) => event.door(value.key, value.rev, phone),
  "check-in": (event, value, phone) => event.checkIn(value.key, value, phone),
  "check-out": (event, value, phone) => event.checkOut(value.key, value.ticket, phone)
};

export default {
  async fetch(request, env) {
    if (request.headers.get("Origin") !== env.SITE) return new Response("CM Box office", {status: request.method === "GET" ? 200 : 403});
    const headers = {"Access-Control-Allow-Origin": env.SITE, Vary: "Origin", "Cache-Control": "no-store"};
    if (request.method === "OPTIONS") {
      return new Response(null, {status: 204, headers: {...headers, "Access-Control-Allow-Methods": "POST",
        "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Max-Age": "86400"}});
    }
    if (request.method !== "POST") return new Response(null, {status: 405, headers});
    let result;
    try {
      const raw = await request.text();
      if (raw.length > 30000) throw new Problem("That is too long to save.");
      let body;
      try { body = JSON.parse(raw); } catch { throw new Problem("Invalid request."); }
      const {action, token, value = {}, phone} = body || {};
      if (!value || typeof value !== "object") throw new Problem("Invalid request.");
      if (Object.hasOwn(open, action)) result = await open[action](eventFor(env, value.id), value, phone === true, request.headers.get("CF-Connecting-IP") || "");
      else if (Object.hasOwn(owned, action)) result = await owned[action](env, await account(env, token, phone === true), value);
      else throw new Problem("Invalid request.");
      // Problems inside a Durable Object come back as values, because errors lose their details on the way.
      if (result?.problem) throw new Problem(result.problem, result.more);
    } catch (error) {
      if (!(error instanceof Problem)) console.error(error.message);
      result = {...error.more, error: error instanceof Problem ? error.message : "Box office is unavailable right now. Try again in a minute."};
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

export class BoxEvent extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.kv = ctx.storage.kv;
    this.senders = new Map();
  }
  setup() {
    this.sql.exec(`CREATE TABLE IF NOT EXISTS orders (id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT UNIQUE, name TEXT, email TEXT, at INTEGER, last TEXT, added INTEGER);
      CREATE TABLE IF NOT EXISTS tickets (id INTEGER PRIMARY KEY AUTOINCREMENT, party INTEGER, code TEXT UNIQUE, type TEXT, used INTEGER, returned INTEGER);
      CREATE INDEX IF NOT EXISTS tickets_party ON tickets (party)`);
  }
  // The saved event: {id, owner, revision, open, updated, event, door}.
  mine(email) {
    const saved = this.kv.get("saved");
    if (!saved || saved.owner !== email) throw new Problem("This event isn’t available.");
    return saved;
  }
  taken() {
    return Object.fromEntries(this.sql.exec("SELECT type, COUNT(*) AS n FROM tickets WHERE returned IS NULL GROUP BY type").toArray()
      .map(row => [row.type, row.n]));
  }
  // Counts every change, so the door only downloads the list again when it is different.
  changed() { this.kv.put("rev", (this.kv.get("rev") || 0) + 1); }
  // Why people can't get tickets now, or nothing if they can.
  closed({event, open}, taken) {
    if (!open) return "off";
    if (moments(event).closes <= Date.now()) return "time";
    if (total(taken) >= event.limit) return "full";
    return "";
  }
  details(saved) {
    const taken = this.taken();
    return {id: saved.id, revision: saved.revision, open: saved.open, event: saved.event, door: saved.door,
      at: moments(saved.event), taken, count: total(taken), closed: this.closed(saved, taken)};
  }

  get(email) { return caught(() => this.details(this.mine(email))); }
  save(id, email, revision, event, open) {
    return caught(() => {
      const before = this.kv.get("saved");
      if (before && before.owner !== email) throw new Problem("This event isn’t available.");
      if ((before?.revision ?? null) !== revision) {
        throw new Problem("This event changed somewhere else, or was deleted. Reload it before saving.");
      }
      this.setup();
      const taken = this.taken();
      const lost = before?.event.types.find(type => taken[type.id] && !event.types.some(({id}) => id === type.id));
      if (lost) throw new Problem("People already have “" + lost.name + "” tickets, so that kind can’t be removed.");
      const saved = {id, owner: email, revision: crypto.randomUUID(), open, updated: Date.now(), event, door: before?.door || crypto.randomUUID()};
      this.kv.put("saved", saved);
      this.changed();
      return this.details(saved);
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
    const taken = this.taken(), {event, updated} = saved;
    return {id: saved.id, title: event.title, place: event.place, starts: event.starts, ends: event.ends, zone: event.zone, at: moments(event),
      updated, limit: event.limit, count: total(taken), closed: this.closed(saved, taken)};
  }
  guests(email) {
    return caught(() => {
      const saved = this.mine(email);
      const parties = new Map(this.sql.exec("SELECT id, key, name, email, at, added FROM orders ORDER BY id").toArray()
        .map(({added, ...party}) => [party.id, {...party, added: Boolean(added), tickets: []}]));
      for (const {party, ...ticket} of this.sql.exec("SELECT id, party, code, type, used, returned FROM tickets ORDER BY id")) parties.get(party).tickets.push(ticket);
      return {...this.details(saved), guests: [...parties.values()]};
    });
  }
  // The person who made the event can add guests at any time, up to the number of tickets.
  addGuests(email, value) {
    return caught(() => {
      const {event} = this.mine(email);
      const name = text(value.name, 80, "a name", true);
      const picks = cleanPicks(event, value.picks, this.taken(), 100, "Add up to 100 tickets at a time.");
      this.issue(this.party(crypto.randomUUID(), name, "", true), picks, value.arrived === true ? Date.now() : null);
      return {};
    });
  }
  cancel(email, ticket) {
    return caught(() => {
      this.mine(email);
      if (!Number.isInteger(ticket)) throw new Problem("Choose a ticket.");
      this.sql.exec("UPDATE tickets SET returned=?, used=NULL WHERE id=? AND returned IS NULL", Date.now(), ticket);
      this.changed();
      return {};
    });
  }
  resetDoor(email) {
    return caught(() => {
      const saved = {...this.mine(email), door: crypto.randomUUID()};
      this.kv.put("saved", saved);
      return this.details(saved);
    });
  }

  party(key, name, email, added) {
    return this.sql.exec("INSERT INTO orders (key, name, email, at, added) VALUES (?,?,?,?,?) RETURNING id", key, name, email, Date.now(), added ? 1 : 0).one().id;
  }
  issue(party, picks, used = null) {
    if (this.sql.exec("SELECT COUNT(*) AS n FROM tickets").one().n + picks.length > ROW_LIMIT) throw new Problem("This event can’t give out more tickets.");
    for (const type of picks) this.sql.exec("INSERT INTO tickets (party, code, type, used) VALUES (?,?,?,?)", party, newCode(), type, used);
    this.changed();
  }

  // Box office being turned off, or the owner losing their access, also closes the event to the public.
  async available(phone) {
    const saved = this.kv.get("saved");
    if (!saved) throw new Problem(GONE);
    const stopped = await libraryFor(this.env, saved.owner).stopped(phone);
    if (stopped) throw new Problem(stopped, {turnedOff: true});
    // The event may have changed during the check above.
    const now = this.kv.get("saved");
    if (!now) throw new Problem(GONE);
    return now;
  }
  held(key) { return UUID.test(key || "") ? this.sql.exec("SELECT id, name, email, last FROM orders WHERE key=?", key).toArray()[0] : undefined; }
  // What a guest sees of their own tickets.
  order({event}, held) {
    if (!held) return undefined;
    const names = new Map(event.types.map(type => [type.id, type.name]));
    return {name: held.name, email: held.email, tickets: this.sql.exec("SELECT id, code, type, used FROM tickets WHERE party=? AND returned IS NULL ORDER BY id", held.id)
      .toArray().map(ticket => ({...ticket, type: names.get(ticket.type) || "Ticket"}))};
  }
  view(saved, key) {
    const taken = this.taken(), closed = this.closed(saved, taken), order = this.order(saved, this.held(key));
    // An event that isn't open yet stays private, apart from its name, unless this person has tickets.
    if (closed === "off" && !order?.tickets.length) return {closed, event: {title: saved.event.title, color: saved.event.color}, order};
    return {closed, event: publicEvent(saved.event, taken), order};
  }
  read(key, phone) { return caught(async () => this.view(await this.available(phone), key)); }
  reserve(key, value, phone, address) {
    return caught(async () => {
      const saved = await this.available(phone);
      // From here to the end nothing waits, so two people can't take the same last ticket.
      const {event} = saved, held = this.held(key), request = uuid(value.request);
      // Sending twice, such as after a lost connection, gives the same tickets.
      if (held?.last === request) return this.view(saved, key);
      this.pace(address);
      const taken = this.taken(), closed = this.closed(saved, taken);
      if (closed) {
        throw new Problem(closed === "full" ? "The last tickets were just taken." : "Tickets for this event aren’t available right now.", {changed: true});
      }
      const have = this.order(saved, held)?.tickets.length || 0;
      const limitMessage = have ? "You already have " + have + " of the " + event.each + " tickets each person can take."
        : "Each person can take up to " + event.each + (event.each === 1 ? " ticket." : " tickets.");
      const name = have ? held.name : text(value.name, 80, "your name", true);
      const email = have ? held.email : event.askEmail ? cleanEmail(value.email) : "";
      const picks = cleanPicks(event, value.picks, taken, event.each - have, limitMessage);
      const id = held?.id ?? this.party(key, name, email);
      this.issue(id, picks);
      this.sql.exec("UPDATE orders SET name=?, email=?, last=? WHERE id=?", name, email, request, id);
      return this.view(saved, key);
    });
  }
  giveBack(key, ticket, phone) {
    return caught(async () => {
      const saved = await this.available(phone), held = this.held(key);
      const row = held && Number.isInteger(ticket) && this.sql.exec("SELECT used, returned FROM tickets WHERE id=? AND party=?", ticket, held.id).toArray()[0];
      if (!row) throw new Problem("This ticket isn’t available. Reload the page.");
      if (row.used) throw new Problem("This ticket was already used at the door.");
      if (!row.returned) {
        this.sql.exec("UPDATE tickets SET returned=? WHERE id=?", Date.now(), ticket);
        this.changed();
      }
      return this.view(saved, key);
    });
  }

  // ---- The door ----
  async atDoor(key, phone) {
    const saved = await this.available(phone);
    if (!UUID.test(key || "") || saved.door !== key) throw new Problem("This door link doesn’t work anymore. Ask the person who runs the event for a new one.", {shut: true});
    return saved;
  }
  // Everyone's tickets, with "2 of 3" for people who took several. Email addresses stay out.
  list({event}) {
    const names = new Map(event.types.map(type => [type.id, type.name])), parties = new Map();
    const tickets = this.sql.exec(`SELECT tickets.id, party, code, type, used, returned, name FROM tickets JOIN orders ON orders.id=party ORDER BY tickets.id`).toArray()
      .map(({party, returned, type, ...ticket}) => {
        const result = {...ticket, type: names.get(type) || "Ticket", ...(returned && {returned})};
        if (!returned) {
          if (!parties.has(party)) parties.set(party, []);
          parties.get(party).push(Object.assign(result, {party}));
        }
        return result;
      });
    for (const party of parties.values()) party.forEach((ticket, index) => { ticket.number = index + 1; ticket.of = party.length; });
    return tickets;
  }
  door(key, rev, phone) {
    return caught(async () => {
      const saved = await this.atDoor(key, phone), now = this.kv.get("rev");
      if (rev === now) return {rev};
      const {title, starts, ends, zone, place, color} = saved.event;
      return {rev: now, event: {title, starts, ends, zone, place, color, at: moments(saved.event), kinds: saved.event.types.length}, tickets: this.list(saved)};
    });
  }
  checkIn(key, {code, ticket, at}, phone) {
    return caught(async () => {
      await this.atDoor(key, phone);
      const row = (Number.isInteger(ticket) ? this.sql.exec("SELECT id, used, returned FROM tickets WHERE id=?", ticket)
        : this.sql.exec("SELECT id, used, returned FROM tickets WHERE code=?", readCode(code))).toArray()[0];
      if (!row) return {result: "unknown"};
      if (row.returned) return {result: "returned", id: row.id};
      if (row.used) return {result: "used", id: row.id, used: row.used};
      // A door that lost its connection sends the time of the scan later.
      const now = Date.now(), used = Number.isInteger(at) && at <= now && at > now - DAY ? at : now;
      this.sql.exec("UPDATE tickets SET used=? WHERE id=?", used, row.id);
      this.changed();
      return {result: "in", id: row.id, used};
    });
  }
  checkOut(key, ticket, phone) {
    return caught(async () => {
      await this.atDoor(key, phone);
      if (!Number.isInteger(ticket)) throw new Problem("Choose a ticket.");
      this.sql.exec("UPDATE tickets SET used=NULL WHERE id=?", ticket);
      this.changed();
      return {};
    });
  }
  // Slows down floods from one place, with room for a school on the same network. Kept in memory only.
  pace(address) {
    const now = Date.now();
    if (this.senders.size > 1000) this.senders.clear();
    let sender = this.senders.get(address);
    if (!sender || sender.until < now) this.senders.set(address, sender = {count: 0, until: now + 600000});
    if (++sender.count > 150) throw new Problem("Too many people on your network are getting tickets. Try again in ten minutes.");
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
  setup() { this.sql.exec("CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY)"); }
  // The grant lets this service ask whether the owner may still use Box office while they are signed out.
  async seen(grant) {
    this.kv.put("grant", grant);
    this.checks.clear();
    if (await this.ctx.storage.getAlarm() === null) await this.ctx.storage.setAlarm(Date.now() + DAY);
  }
  ids() { return this.sql.exec("SELECT id FROM events").toArray().map(row => row.id); }
  async list(email) {
    const events = await Promise.all(this.ids().map(id => eventFor(this.env, id).summary(email)));
    return {events: events.filter(Boolean)};
  }
  add(id) {
    const ids = this.ids();
    if (!ids.includes(id) && ids.length >= EVENT_LIMIT) return false;
    this.sql.exec("INSERT OR IGNORE INTO events VALUES (?)", id);
    return true;
  }
  remove(id) { this.sql.exec("DELETE FROM events WHERE id=?", id); }

  // The reason people can't open this owner's events, or "".
  async stopped(phone) {
    const saved = this.checks.get(phone);
    if (saved?.until > Date.now()) return saved.reason;
    let reason = "";
    // Getting people through the door matters more than this check, so carry on when Apps Script doesn't reply.
    try { reason = (await sessionApi(this.env, {action: "boxoffice-open", token: this.kv.get("grant"), phone}, 5000)).error || ""; }
    catch (error) { console.error(error.message); }
    this.checks.set(phone, {reason, until: Date.now() + 60000});
    return reason;
  }
  // Checks once a day whether an administrator deleted this account, and erases its events if so.
  async alarm() {
    const ids = this.ids();
    if (!ids.length) return;
    const {gone, email} = await sessionApi(this.env, {action: "boxoffice-open", token: this.kv.get("grant"), value: {check: true}}).catch(() => ({}));
    if (gone) {
      for (const id of ids) await eventFor(this.env, id).erase(email);
      await this.ctx.storage.deleteAll();
      this.setup();
    } else await this.ctx.storage.setAlarm(Date.now() + DAY);
  }
}
