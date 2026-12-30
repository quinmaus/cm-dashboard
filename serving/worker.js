// The lines behind serving.charlesmaus.com. Each line is one Durable Object that keeps its people in order and
// shows every open page its own view. Each account has a Library with the ids of its lines. See README.md.
import {DurableObject} from "cloudflare:workers";

const MINUTE = 60000, DAY = 86400000;
const LINE_LIMIT = 20;
const WAITING_LIMIT = 200;
const PAGE_LIMIT = 500;
// Joins from one network in ten minutes. Everyone at an event can share one, so this only stops floods.
const JOIN_LIMIT = 120;
// A line stops taking people a day after its owner last had it open, and is deleted after two weeks.
const FRESH = DAY, KEEP = 14 * DAY;
// The owner's page checks in every four minutes, so losing access to the app ends its control within six.
const CHECKED = 6 * MINUTE;
const LINE = /^[a-z2-7]{16}$/;
const KEY = /^[a-f0-9-]{36}$/;

class Problem extends Error {
  constructor(message, more) { super(message); this.more = more; }
}
const clean = (value, limit) => typeof value === "string" ? [...value.replace(/[\p{C}\s]+/gu, " ").trim()].slice(0, limit).join("") : "";
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), value => "abcdefghijklmnopqrstuvwxyz234567"[value % 32]).join("");
const whole = (value, low, high) => Number.isInteger(value) && value >= low && value <= high;
const lineFor = (env, id) => env.LINES.get(env.LINES.idFromName(id));

function settingsFrom(value) {
  const name = clean(value.name, 60);
  if (!name) throw new Problem("Give the line a name.");
  if (!whole(value.spots, 1, 10)) throw new Problem("Choose how many are served at the same time.");
  if (!whole(value.minutes, 1, 240)) throw new Problem("Enter how long a turn takes, from 1 to 240 minutes.");
  return {name, note: clean(value.note, 200), spots: value.spots, minutes: value.minutes, size: value.size === true, names: value.names === true};
}

// CM Apps decides who someone is and whether they can use this app. An error with busy set means it didn't
// answer, which says nothing about the person.
const accounts = new Map();
async function account(env, token, phone, fresh) {
  if (typeof token !== "string" || !token || token.length > 4096) throw new Problem("Sign in again.");
  const key = phone + token, saved = accounts.get(key);
  if (!fresh && saved?.until > Date.now()) return saved.email;
  let result;
  for (let tries = 0; !result && tries < 3; tries++) {
    if (tries) await new Promise(resolve => setTimeout(resolve, 600 * tries));
    try {
      const response = await fetch(env.SESSION_API, {method: "POST", headers: {"Content-Type": "text/plain"},
        body: JSON.stringify({app: "serving", action: "account", token, phone}), signal: AbortSignal.timeout(15000)});
      result = await response.json();
    } catch { /* Google sometimes answers with an error page. */ }
  }
  if (!result) throw new Problem("CM Apps didn’t answer. Try again in a moment.", {busy: true});
  if (result.error || !result.email) {
    accounts.delete(key);
    throw new Problem(result.error || "Sign in again.", {turnedOff: result.turnedOff});
  }
  const email = result.email.toLowerCase();
  if (accounts.size > 500) accounts.clear();
  accounts.set(key, {email, until: Date.now() + MINUTE});
  return email;
}

export default {
  async fetch(request, env) {
    if (request.headers.get("Origin") !== env.SITE) return new Response("CM Now serving", {status: 403});
    const id = new URL(request.url).pathname.slice(1);
    if (request.headers.get("Upgrade") === "websocket") {
      return LINE.test(id) ? lineFor(env, id).fetch(request) : new Response(null, {status: 404});
    }
    const headers = {"Access-Control-Allow-Origin": env.SITE, Vary: "Origin", "Cache-Control": "no-store"};
    if (request.method === "OPTIONS") {
      return new Response(null, {status: 204, headers: {...headers, "Access-Control-Allow-Methods": "POST",
        "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Max-Age": "86400"}});
    }
    if (request.method !== "POST") return new Response(null, {status: 405, headers});
    let result;
    try {
      const raw = await request.text();
      let body;
      try { body = raw.length <= 8192 && JSON.parse(raw); } catch { /* Refused below. */ }
      const {action, token, value = {}, phone} = body || {};
      if (!value || typeof value !== "object") throw new Problem("Invalid request.");
      const email = await account(env, token, phone === true);
      const library = env.LIBRARIES.get(env.LIBRARIES.idFromName(email));
      if (action === "list") result = {lines: await library.list(email)};
      else if (action === "create") {
        const settings = settingsFrom(value), created = newId();
        if (!await library.add(created)) throw new Problem("You can keep up to " + LINE_LIMIT + " lines. Delete one first.");
        await lineFor(env, created).create(email, settings);
        result = {id: created};
      } else if (action === "delete") {
        if (!LINE.test(value.id)) throw new Problem("Invalid request.");
        await lineFor(env, value.id).erase(email);
        result = {lines: await library.list(email)};
      } else throw new Problem("Invalid request.");
    } catch (error) {
      if (!(error instanceof Problem)) console.error(error.message);
      result = {...error.more, error: error instanceof Problem ? error.message : "Now serving is unavailable right now. Try again in a minute."};
    }
    return Response.json(result, {headers});
  }
};

// The ids of one account's lines. Names and people stay in the lines themselves.
export class Library extends DurableObject {
  ids() { return this.ctx.storage.kv.get("ids") || []; }
  add(id) {
    const ids = this.ids();
    if (ids.length >= LINE_LIMIT) return false;
    this.ctx.storage.kv.put("ids", [...ids, id]);
    return true;
  }
  async list(email) {
    const ids = this.ids();
    const lines = await Promise.all(ids.map(id => lineFor(this.env, id).summary(email)));
    // A line that expired or was deleted leaves the list. One that was added meanwhile stays.
    const gone = ids.filter((id, index) => !lines[index]);
    if (gone.length) this.ctx.storage.kv.put("ids", this.ids().filter(id => !gone.includes(id)));
    return lines.flatMap((line, index) => line ? [{id: ids[index], ...line}] : []).sort((a, b) => b.seen - a.seen);
  }
}

const send = (socket, data) => { try { socket.send(JSON.stringify(data)); } catch { /* It's closing. */ } };

export class Line extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.kv = ctx.storage.kv;
    this.joins = new Map();
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  // The line itself: {owner, seen, settings, paused, closed, count, calls}. count is the last number given out,
  // and calls holds the times of recent calls.
  read() { return this.kv.get("line"); }
  write(line) { this.kv.put("line", line); }

  async create(owner, settings) {
    this.sql.exec(`CREATE TABLE IF NOT EXISTS people (number INTEGER PRIMARY KEY, key TEXT UNIQUE, name TEXT, size INTEGER,
      state TEXT, place REAL, at INTEGER, coming INTEGER)`);
    this.write({owner, seen: Date.now(), settings, paused: false, closed: false, count: 0, calls: []});
    await this.ctx.storage.setAlarm(Date.now() + DAY);
  }
  summary(email) {
    const line = this.read();
    if (!line || line.owner !== email) return null;
    return {name: line.settings.name, seen: line.seen, waiting: this.people("waiting").length, open: this.open(line), paused: line.paused};
  }
  async erase(email) {
    if (this.read()?.owner === email) await this.end();
  }
  async end() {
    for (const socket of this.ctx.getWebSockets()) socket.close(4004, "This line has ended.");
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }
  // Runs daily. Names of people who were served or left are forgotten after a day.
  async alarm() {
    const line = this.read();
    if (!line || line.seen < Date.now() - KEEP) return this.end();
    this.sql.exec("DELETE FROM people WHERE at < ? AND (state != 'waiting' OR ? < ?)", Date.now() - DAY, line.seen, Date.now() - DAY);
    await this.ctx.storage.setAlarm(Date.now() + DAY);
    this.show();
  }

  open(line) { return !line.closed && line.seen > Date.now() - FRESH; }
  people(state) {
    return this.sql.exec("SELECT * FROM people WHERE state = ? ORDER BY place", state).toArray();
  }
  person(column, value) {
    return this.sql.exec("SELECT * FROM people WHERE " + column + " = ?", value).toArray()[0];
  }

  // Minutes between calls lately, or the owner's own guess until there have been a few.
  pace(line) {
    const gaps = line.calls.slice(1).map((time, index) => (time - line.calls[index]) / MINUTE).filter(gap => gap < 45);
    return gaps.length >= 3 ? gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length : line.settings.minutes / line.settings.spots;
  }

  // ---- What each page sees. Only the owner sees everyone's name, and nobody sees another phone's key. ----

  // Shows every open page its view, or only the ones that `only` picks.
  show(only) {
    const line = this.read();
    if (!line) return;
    const waiting = this.people("waiting"), called = this.people("called");
    const sockets = this.ctx.getWebSockets().filter(socket => socket.readyState === 1);
    const here = new Set(sockets.map(socket => socket.deserializeAttachment().ticket).filter(Boolean));
    const {name, note, size, names} = line.settings;
    const base = {name, note, open: this.open(line), paused: line.paused};
    const place = new Map(waiting.map((person, index) => [person.key, index]));
    const pace = this.pace(line);
    let owner, screen;
    for (const socket of sockets) {
      const {role, ticket, until} = socket.deserializeAttachment();
      if (only && !only(role, socket)) continue;
      if (role === "owner") {
        if (until < Date.now()) { socket.close(4001, "Check in again"); continue; }
        const row = ({number, key, name, size, at, coming}) => ({number, name, size, at, coming: Boolean(coming), phone: Boolean(key), here: here.has(key)});
        owner ||= {...base, settings: line.settings, pace: Math.round(pace * 10) / 10, waiting: waiting.map(row), called: called.map(row),
          recent: this.sql.exec("SELECT number, name, size, state, at FROM people WHERE state NOT IN ('waiting', 'called') ORDER BY at DESC LIMIT 15").toArray()};
        send(socket, {owner});
      } else if (role === "screen") {
        screen ||= {...base, waiting: waiting.length, serving: called.map(person => ({number: person.number, ...(names && {name: person.name})})),
          next: waiting.slice(0, 5).map(person => ({number: person.number, ...(names && {name: person.name})}))};
        send(socket, {screen});
      } else if (role === "guest") {
        const person = this.person("key", ticket);
        const ahead = place.get(ticket);
        send(socket, {guest: {...base, size, waiting: waiting.length, serving: called.map(({number}) => number),
          wait: Math.ceil((waiting.length + .5) * pace),
          you: person && {number: person.number, name: person.name, size: person.size, state: person.state, coming: Boolean(person.coming),
            ...(ahead !== undefined && {ahead, wait: Math.ceil((ahead + .5) * pace)})}}});
      }
    }
  }

  // ---- Connections ----

  fetch(request) {
    // A line that ended or is too busy says so after the first message, because browsers can't read why a
    // connection was refused.
    const [client, socket] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(socket);
    socket.serializeAttachment({ip: request.headers.get("CF-Connecting-IP") || ""});
    return new Response(null, {status: 101, webSocket: client});
  }

  async webSocketMessage(socket, raw) {
    const seat = socket.deserializeAttachment();
    try {
      if (typeof raw !== "string" || raw.length > 8192) throw new Problem("Invalid request.");
      let message;
      try { message = JSON.parse(raw); } catch { throw new Problem("Invalid request."); }
      if (!message || typeof message !== "object") throw new Problem("Invalid request.");
      if (message.token) return await this.checkOwner(socket, seat, message);
      if (!this.read()) return socket.close(4004, "This line has ended.");
      if (!seat.role) {
        if (this.ctx.getWebSockets().length > PAGE_LIMIT) return socket.close(4001, "This line is very busy.");
        if (message.screen === true) socket.serializeAttachment({role: "screen"});
        else if (KEY.test(message.ticket)) socket.serializeAttachment({...seat, role: "guest", ticket: message.ticket});
        else throw new Problem("Invalid request.");
        return this.show((role, other) => other === socket || (role === "owner" && socket.deserializeAttachment().role === "guest"));
      }
      if (seat.role === "guest") this.guest(seat, message);
      else if (seat.role === "owner") {
        if (seat.until < Date.now()) return socket.close(4001, "Check in again");
        this.owner(message);
      } else return;
      this.show();
      send(socket, {done: message.type});
    } catch (error) {
      if (!(error instanceof Problem)) console.error(error.message);
      send(socket, {error: error instanceof Problem ? error.message : "Something went wrong. Try again."});
    }
  }

  async checkOwner(socket, seat, {token, phone}) {
    if (seat.role && seat.role !== "owner") throw new Problem("Invalid request.");
    let email;
    try { email = await account(this.env, token, phone === true, true); }
    catch (error) {
      // Someone who already has the line open keeps it until the next check. Anyone else tries again.
      if (error.more?.busy) return seat.role ? undefined : socket.close(4001, "Check in again");
      return socket.close(4003, error.message.slice(0, 100));
    }
    const line = this.read();
    if (!line) return socket.close(4004, "This line has ended.");
    if (line.owner !== email) return socket.close(4003, "This line belongs to a different account.");
    const reopened = !this.open(line);
    line.seen = Date.now();
    this.write(line);
    socket.serializeAttachment({role: "owner", until: Date.now() + CHECKED});
    if (reopened) this.show();
    else if (!seat.role) this.show((role, other) => other === socket);
  }

  webSocketClose(socket) {
    try { socket.close(); } catch { /* Already closed. */ }
    // The owner sees which phones still have the page open.
    if (socket.deserializeAttachment().role === "guest") this.show(role => role === "owner");
  }
  webSocketError(socket) { return this.webSocketClose(socket); }

  // ---- What people in line can do ----

  add(name, size, key) {
    const line = this.read();
    name = clean(name, 24);
    if (!name) throw new Problem("Enter a name.");
    if (!line.settings.size) size = 1;
    if (!whole(size, 1, 30)) throw new Problem("Enter how many people, from 1 to 30.");
    const waiting = this.people("waiting");
    if (waiting.length >= WAITING_LIMIT) throw new Problem("This line is full right now.");
    line.count++;
    this.write(line);
    // An earlier turn from the same phone stays in the owner's list, but the phone now follows the new one.
    if (key) this.sql.exec("UPDATE people SET key = NULL WHERE key = ?", key);
    this.sql.exec("INSERT INTO people VALUES (?, ?, ?, ?, 'waiting', ?, ?, 0)", line.count, key, name, size, (waiting.at(-1)?.place || 0) + 1, Date.now());
  }

  guest({ticket, ip}, {type, name, size}) {
    const person = this.person("key", ticket);
    const active = person && ["waiting", "called"].includes(person.state);
    if (type === "join") {
      // Joining again after a lost answer keeps the first place.
      if (active) return;
      if (!this.open(this.read())) throw new Problem("This line isn’t taking new people right now.");
      const recent = (this.joins.get(ip) || []).filter(time => time > Date.now() - 10 * MINUTE);
      if (recent.length >= JOIN_LIMIT) throw new Problem("Too many people are joining at once. Try again in a few minutes.");
      this.add(name, size, ticket);
      this.joins.set(ip, [...recent, Date.now()]);
    } else if (type === "leave") {
      if (active) this.move(person, "left");
    } else if (type === "coming") {
      if (person?.state === "called") this.sql.exec("UPDATE people SET coming = 1 WHERE number = ?", person.number);
    } else throw new Problem("Invalid request.");
  }

  // ---- What the owner can do ----

  move({number}, state) {
    this.sql.exec("UPDATE people SET state = ?, at = ?, coming = 0 WHERE number = ?", state, Date.now(), number);
  }
  call(person) {
    const line = this.read();
    // Calling someone when every spot is taken means that the earliest one is finished.
    const called = this.sql.exec("SELECT * FROM people WHERE state = 'called' ORDER BY at").toArray();
    for (const done of called.slice(0, Math.max(0, called.length + 1 - line.settings.spots))) this.move(done, "done");
    this.move(person, "called");
    line.calls = [...line.calls, Date.now()].slice(-9);
    line.paused = false;
    this.write(line);
  }

  owner(message) {
    const {type, number} = message;
    const line = this.read();
    if (type === "add") return this.add(message.name, message.size, null);
    if (type === "pause" || type === "close") {
      line[type === "pause" ? "paused" : "closed"] = message.on === true;
      return this.write(line);
    }
    if (type === "settings") {
      line.settings = settingsFrom(message.value || {});
      return this.write(line);
    }
    if (type === "reset") {
      this.sql.exec("DELETE FROM people");
      return this.write({...line, count: 0, calls: [], paused: false, closed: false});
    }
    const person = whole(number, 1, 1e9) && this.person("number", number);
    const from = {next: ["waiting"], call: ["waiting"], done: ["called"], missed: ["called"], remove: ["waiting"],
      first: ["waiting"], back: ["called", "missed", "done", "removed"]}[type];
    if (!from) throw new Problem("Invalid request.");
    // A second tap, or another device, may already have done this.
    if (!person || !from.includes(person.state)) throw new Problem("The line just changed. Check it, then try again.");
    if (type === "next") {
      if (this.people("waiting")[0].number !== number) throw new Problem("The line just changed. Check it, then try again.");
      this.call(person);
    } else if (type === "call") this.call(person);
    else if (type === "first" || type === "back") {
      const front = this.people("waiting")[0]?.place ?? 1;
      if (type === "back") this.move(person, "waiting");
      this.sql.exec("UPDATE people SET place = ? WHERE number = ?", front - 1, number);
    } else this.move(person, {done: "done", missed: "missed", remove: "removed"}[type]);
  }
}
