// Runs the scoreboards for scoreboard.charlesmaus.com. Each scoreboard is one Durable Object, which holds the game
// and tells every open page about each change. Each account has a Library with the list of its scoreboards, and one
// Codes object knows which scoreboard each TV code opens.
import {DurableObject} from "cloudflare:workers";
import {Problem, changeSettings, clockTime, newBoard, partText, play, undone} from "../scoreboard-pages/rules.js";

const DAY = 86400000;
const BOARD_LIMIT = 50;
const SOCKET_LIMIT = 1000;
// How many taps Undo can take back.
const UNDO_LIMIT = 100;
// The owner's page checks in every four minutes, so losing access to the app ends its connection within six.
const CHECKED = 6 * 60000;
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const uuid = value => {
  if (typeof value !== "string" || !UUID.test(value)) throw new Problem("This scoreboard isn’t available.");
  return value;
};
const boardFor = (env, id) => env.BOARDS.get(env.BOARDS.idFromName(uuid(id)));
const libraryFor = (env, email) => env.LIBRARIES.get(env.LIBRARIES.idFromName(email));
const codesFor = env => env.CODES.get(env.CODES.idFromName("codes"));

async function sessionApi(env, body, wait = 15000) {
  const response = await fetch(env.SESSION_API, {method: "POST", headers: {"Content-Type": "text/plain"},
    body: JSON.stringify({app: "scoreboard", ...body}), signal: AbortSignal.timeout(wait)});
  if (!response.ok) throw Error("Session API returned " + response.status);
  return response.json();
}

// Apps Script confirms who a session belongs to. Remembered for a minute.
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

export default {
  async fetch(request, env) {
    const {pathname} = new URL(request.url);
    if (request.headers.get("Origin") !== env.SITE) return new Response("CM Scoreboard", {status: request.method === "GET" ? 200 : 403});
    const feed = /^\/board\/([a-f0-9-]{36})$/.exec(pathname);
    if (feed) {
      if (request.headers.get("Upgrade") !== "websocket" || !UUID.test(feed[1])) return new Response(null, {status: 400});
      return boardFor(env, feed[1]).fetch(request);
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
      if (raw.length > 20000) throw new Problem("That is too long to save.");
      let body;
      try { body = JSON.parse(raw); } catch { throw new Problem("Invalid request."); }
      const {action, token, value = {}, phone} = body || {};
      if (!value || typeof value !== "object" || typeof action !== "string") throw new Problem("Invalid request.");
      if (action === "find") {
        result = await codesFor(env).find(String(value.code), request.headers.get("CF-Connecting-IP") || "");
      } else {
        const email = await account(env, token, phone === true), library = libraryFor(env, email);
        if (action === "list") result = await library.list(email);
        else if (action === "create") {
          const board = newBoard(value.board), id = uuid(value.id);
          if (!await library.add(id)) throw new Problem("You can keep up to " + BOARD_LIMIT + " scoreboards. Delete one first.");
          result = await boardFor(env, id).create(id, email, board);
        } else if (action === "delete") {
          result = await boardFor(env, value.id).erase(email);
          if (!result.problem) await library.remove(value.id);
        } else if (action === "settings") result = await boardFor(env, value.id).change(email, value.board);
        else if (action === "helper") result = await boardFor(env, value.id).newHelper(email);
        else throw new Problem("Invalid request.");
      }
      // Problems inside a Durable Object come back as values, because errors lose their details on the way.
      if (result?.problem) throw new Problem(result.problem, result.more);
    } catch (error) {
      if (!(error instanceof Problem)) console.error(error.message);
      result = {...error.more, error: error instanceof Problem ? error.message : "Scoreboard is unavailable right now. Try again in a minute."};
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
const send = (socket, data) => { try { socket.send(typeof data === "string" ? data : JSON.stringify(data)); } catch { /* It's closing. */ } };

export class Board extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.kv = ctx.storage.kv;
    this.taps = new WeakMap();
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }
  // The saved scoreboard: {id, owner, created, changed, helper, code, board}.
  saved() {
    const saved = this.kv.get("saved");
    if (!saved) throw new Problem("This scoreboard isn’t available. Check the link with the person who shared it.", {gone: true});
    return saved;
  }
  mine(email) {
    const saved = this.saved();
    if (saved.owner !== email) throw new Problem("This scoreboard isn’t available.", {gone: true});
    return saved;
  }

  // ---- The owner ----

  create(id, email, board) {
    return caught(async () => {
      if (this.kv.get("saved")) this.mine(email);
      else {
        const code = await codesFor(this.env).claim(id);
        this.sql.exec("CREATE TABLE IF NOT EXISTS moves (id INTEGER PRIMARY KEY AUTOINCREMENT, tap TEXT UNIQUE, type TEXT, label TEXT, before TEXT, undone INTEGER DEFAULT 0)");
        this.kv.put("saved", {id, owner: email, created: Date.now(), changed: Date.now(), helper: crypto.randomUUID(), code, board});
      }
      return {id};
    });
  }
  change(email, input) {
    return caught(() => {
      const saved = this.mine(email);
      this.save(saved, changeSettings(saved.board, input));
      // Undoing a tap from before this would also undo the settings.
      this.sql.exec("UPDATE moves SET undone=1, before=NULL");
      this.tell();
      return {};
    });
  }
  // Makes a new helper link. The old one stops working, also for helpers who are here now.
  newHelper(email) {
    return caught(() => {
      this.kv.put("saved", {...this.mine(email), helper: crypto.randomUUID()});
      for (const socket of this.sockets("helper")) this.end(socket, {problem: "This helper link was turned off. Ask for the new one."});
      this.tell();
      return {};
    });
  }
  erase(email) {
    return caught(async () => {
      const saved = this.kv.get("saved");
      if (saved) {
        this.mine(email);
        await codesFor(this.env).release(saved.code, saved.id);
      }
      for (const socket of this.ctx.getWebSockets()) this.end(socket, {problem: "This scoreboard was deleted.", gone: true});
      await this.ctx.storage.deleteAll();
      return {};
    });
  }
  summary(email) {
    const saved = this.kv.get("saved");
    if (saved?.owner !== email) return null;
    const {name, game, teams, rules, final} = saved.board;
    return {id: saved.id, name, game, final, changed: saved.changed, part: partText(saved.board), count: teams.length,
      teams: rules.list ? [] : teams.map(team => ({name: team.name, score: rules.sets ? team.sets : team.score}))};
  }

  // ---- Open pages ----

  sockets(...roles) {
    return this.ctx.getWebSockets().filter(socket => {
      const seat = socket.deserializeAttachment();
      if (!roles.includes(seat?.role) || socket.readyState !== 1) return false;
      if (!seat.until || seat.until > Date.now()) return true;
      socket.close(4001, "Check in again");
      return false;
    });
  }
  end(socket, message) {
    send(socket, message);
    socket.close(4003, "Not available");
  }
  save(saved, board) { this.kv.put("saved", {...saved, board, changed: Date.now()}); }
  last() { return this.sql.exec("SELECT id, type, label, before FROM moves WHERE undone=0 AND label<>'' ORDER BY id DESC LIMIT 1").toArray()[0]; }
  watching() { return this.sockets("watch").length; }
  // What each kind of page gets. Only the owner gets the links that open the scoreboard to other people.
  views({id, board, code, helper}) {
    const view = {board, now: Date.now()}, last = this.last();
    const keeping = {...view, undo: last ? {id: last.id, label: last.label} : null, here: this.watching()};
    return {watch: view, helper: keeping, owner: {...keeping, share: {id, code, helper}}};
  }
  // Tells every open page about a change, except the one that has already heard.
  tell(told) {
    const views = this.views(this.saved());
    for (const role of ["watch", "helper", "owner"]) {
      const sockets = this.sockets(role).filter(socket => socket !== told), view = sockets.length && JSON.stringify(views[role]);
      for (const socket of sockets) send(socket, view);
    }
  }
  // People come and go all the time, so the count of them waits a little.
  arrivals() {
    this.counting ||= setTimeout(() => {
      this.counting = undefined;
      const here = this.watching();
      for (const socket of this.sockets("owner", "helper")) send(socket, {here});
    }, 2000);
  }
  fetch() {
    if (this.ctx.getWebSockets().length >= SOCKET_LIMIT) return new Response(null, {status: 429});
    const [client, socket] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(socket);
    socket.serializeAttachment({});
    return new Response(null, {status: 101, webSocket: client});
  }
  // A page first says who it is. After that, the owner and helpers send taps, and the owner's page checks in.
  async webSocketMessage(socket, raw) {
    try {
      if (typeof raw !== "string" || raw.length > 8192) throw Error();
      const message = JSON.parse(raw), seat = socket.deserializeAttachment() || {};
      if (message.tap !== undefined) return this.tapped(socket, seat, message);
      const phone = message.phone === true;
      if (message.token !== undefined) {
        const email = await account(this.env, message.token, phone), saved = this.mine(email);
        socket.serializeAttachment({role: "owner", until: Date.now() + CHECKED});
        if (seat.role !== "owner") send(socket, this.views(saved).owner);
        return;
      }
      if (seat.role) return;
      const role = message.helper === undefined ? "watch" : "helper";
      const stopped = await libraryFor(this.env, this.saved().owner).stopped(phone);
      if (stopped) throw new Problem(stopped, {turnedOff: true});
      const saved = this.saved();
      if (role === "helper" && message.helper !== saved.helper) throw new Problem("This helper link doesn’t work any more. Ask for the new one.");
      socket.serializeAttachment({role});
      send(socket, this.views(saved)[role]);
      if (role === "watch") this.arrivals();
    } catch (error) {
      // The page shows a Problem as it is. It tries again by itself after anything else.
      if (error instanceof Problem) this.end(socket, {problem: error.message, ...error.more});
      else socket.close(4002, "Try again");
    }
  }
  webSocketClose(socket) {
    try { socket.close(); } catch { /* Already closed. */ }
    if (socket.deserializeAttachment()?.role === "watch") this.arrivals();
  }
  webSocketError(socket) { this.webSocketClose(socket); }

  // ---- Keeping score ----

  // Nothing here waits, so two taps can't change the same score at once. Every tap has its own id, and the page
  // sends it again after a lost connection, so a tap that already counted only gets its answer again.
  tapped(socket, seat, {tap, move, undo}) {
    if (!["owner", "helper"].includes(seat.role)) throw new Problem("This page can only watch.");
    if (seat.until && seat.until <= Date.now()) return socket.close(4001, "Check in again");
    uuid(tap);
    const answer = more => send(socket, {tap, ...more, ...this.views(this.saved())[seat.role]});
    const saved = this.saved();
    if (this.sql.exec("SELECT id FROM moves WHERE tap=?", tap).toArray().length) return answer();
    const now = Date.now(), taps = (this.taps.get(socket) || []).filter(at => at > now - 10000);
    this.taps.set(socket, [...taps, now]);
    try {
      if (taps.length > 100) throw new Problem("That’s a lot at once. Wait a few seconds, then try again.");
      if (undo !== undefined) {
        const last = this.last();
        // Someone else may have scored since this page was drawn. Undo only takes back what the page showed.
        if (last?.id !== undo) throw new Problem("The score just changed, so nothing was undone. Check it and tap Undo again.");
        this.save(saved, undone(JSON.parse(last.before), saved.board, last.type));
        this.sql.exec("UPDATE moves SET undone=1, before=NULL WHERE id=?", last.id);
        this.record(tap, "undo", "");
      } else {
        const {board, label} = play(saved.board, move, now);
        if (label !== undefined) {
          // Undoing a new game brings the clock back as it was then, not still running.
          const before = {...saved.board, clock: {left: clockTime(saved.board, now), at: null}};
          this.record(tap, move.type, label, label && JSON.stringify(before));
          this.save(saved, board);
        }
      }
    } catch (error) {
      if (!(error instanceof Problem)) throw error;
      return answer({refused: error.message});
    }
    answer();
    this.tell(socket);
  }
  record(tap, type, label, before = null) {
    const {id} = this.sql.exec("INSERT INTO moves (tap, type, label, before) VALUES (?,?,?,?) RETURNING id", tap, type, label, before || null).one();
    this.sql.exec("DELETE FROM moves WHERE id<=?", id - UNDO_LIMIT);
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
  setup() { this.sql.exec("CREATE TABLE IF NOT EXISTS boards (id TEXT PRIMARY KEY)"); }
  // The grant lets this service ask whether the owner may still use Scoreboard while they are signed out.
  async seen(grant) {
    this.kv.put("grant", grant);
    this.checks.clear();
    if (await this.ctx.storage.getAlarm() === null) await this.ctx.storage.setAlarm(Date.now() + DAY);
  }
  ids() { return this.sql.exec("SELECT id FROM boards").toArray().map(row => row.id); }
  async list(email) {
    const boards = await Promise.all(this.ids().map(id => boardFor(this.env, id).summary(email)));
    return {boards: boards.filter(Boolean)};
  }
  add(id) {
    const ids = this.ids();
    if (!ids.includes(id) && ids.length >= BOARD_LIMIT) return false;
    this.sql.exec("INSERT OR IGNORE INTO boards VALUES (?)", id);
    return true;
  }
  remove(id) { this.sql.exec("DELETE FROM boards WHERE id=?", id); }

  // The reason other people can't open this owner's scoreboards, or "".
  async stopped(phone) {
    const saved = this.checks.get(phone);
    if (saved?.until > Date.now()) return saved.reason;
    let reason = "";
    // The game matters more than this check, so carry on when Apps Script doesn't reply.
    try { reason = (await sessionApi(this.env, {action: "scoreboard-open", token: this.kv.get("grant"), phone}, 5000)).error || ""; }
    catch (error) { console.error(error.message); }
    this.checks.set(phone, {reason, until: Date.now() + 60000});
    return reason;
  }
  // Checks once a day whether an administrator deleted this account, and erases its scoreboards if so.
  async alarm() {
    const ids = this.ids();
    if (!ids.length) return;
    const {gone, email} = await sessionApi(this.env, {action: "scoreboard-open", token: this.kv.get("grant"), value: {check: true}}).catch(() => ({}));
    if (gone) {
      for (const id of ids) await boardFor(this.env, id).erase(email);
      await this.ctx.storage.deleteAll();
      this.setup();
    } else await this.ctx.storage.setAlarm(Date.now() + DAY);
  }
}

// The six-digit codes that people type on a TV. A code only opens the page for watching.
export class Codes extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.tries = new Map();
    this.sql.exec("CREATE TABLE IF NOT EXISTS codes (code TEXT PRIMARY KEY, board TEXT)");
  }
  claim(board) {
    for (;;) {
      const code = String(100000 + crypto.getRandomValues(new Uint32Array(1))[0] % 900000);
      if (this.sql.exec("INSERT OR IGNORE INTO codes VALUES (?,?)", code, board).rowsWritten > 0) return code;
    }
  }
  release(code, board) { this.sql.exec("DELETE FROM codes WHERE code=? AND board=?", code, board); }
  // Slows down guessing. The count is kept in memory only.
  find(typed, address) {
    return caught(() => {
      const now = Date.now();
      if (this.tries.size > 5000) this.tries.clear();
      let tries = this.tries.get(address);
      if (!tries || tries.until < now) this.tries.set(address, tries = {count: 0, until: now + 60000});
      if (++tries.count > 15) throw new Problem("That’s a lot of codes. Wait a minute, then try again.");
      const found = this.sql.exec("SELECT board FROM codes WHERE code=?", typed.replace(/\D/g, "").slice(0, 10)).toArray()[0];
      if (!found) throw new Problem("No scoreboard has that code. Check it on the phone and try again.");
      return {id: found.board};
    });
  }
}
