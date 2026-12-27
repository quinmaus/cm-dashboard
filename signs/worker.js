// The signs behind signs.charlesmaus.com. Each account has one Studio with its signs, pictures and screens, which
// every connected screen listens to. One Front hands out the codes that connect new screens. See README.md.
import {DurableObject} from "cloudflare:workers";

const MINUTE = 60000, DAY = 86400000, MB = 1048576;
const SIGN_LIMIT = 60, SCREEN_LIMIT = 20, LIST_LIMIT = 40;
// A row can hold 2 MB. The app shrinks pictures before it sends them.
const PICTURE_SIZE = MB, ACCOUNT_PICTURES = 40 * MB;
// A studio that neither its owner nor a screen has used for a year is deleted.
const KEEP = 365 * DAY;
const WRONG_CODES = 10;
const STUDIO = /^[a-f0-9]{64}$/, ID = /^[a-f0-9-]{36}$/, COLOR = /^#[a-f0-9]{6}$/, TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
// No letters or digits that look alike on a TV across the room.
const LETTERS = "ABCDEFGHJKMNPQRTUVWXY346789";

class Problem extends Error {
  constructor(message, more) { super(message); this.more = more; }
}
const refuse = message => { throw new Problem(message); };
const clean = (value, limit) => typeof value === "string" ? [...value.replace(/[\p{C}\s]+/gu, " ").trim()].slice(0, limit).join("") : "";
// Keeps line breaks, for text that has more than one line.
const lines = (value, limit) => typeof value === "string"
  ? [...value.replace(/\r\n?/g, "\n").replace(/[^\P{C}\n]/gu, "").replace(/\n{3,}/g, "\n\n").trim()].slice(0, limit).join("") : "";
const choice = (value, choices) => choices.includes(value) ? value : choices[0];
const whole = (value, low, high) => Number.isInteger(value) && value >= low && value <= high;
const list = (value, limit) => Array.isArray(value) ? value.slice(0, limit).filter(item => item && typeof item === "object") : [];

export function cleanSign(value) {
  const name = clean(value.name, 60) || refuse("Give the sign a name.");
  const look = value.look && typeof value.look === "object" ? value.look : {};
  for (const color of ["back", "ink", "accent"]) if (!COLOR.test(look[color])) refuse("Choose the colors again.");
  const kind = choice(value.kind, ["slide", "menu", "notice", "picture"]);
  const sign = {name, kind, title: clean(value.title, 120), text: lines(value.text, 600), clock: value.clock === true,
    look: {back: look.back, ink: look.ink, accent: look.accent, font: choice(look.font, ["plain", "serif", "round", "poster"])},
    picture: ID.test(value.picture) ? value.picture : null,
    place: choice(value.place, kind === "picture" ? ["fill", "whole"] : ["back", "side"])};
  if (kind === "menu") {
    let left = 60;
    sign.sections = list(value.sections, 8).map(section => {
      const items = list(section.items, left).map(item => ({name: clean(item.name, 60), price: clean(item.price, 16), note: clean(item.note, 100)}))
        .filter(item => item.name);
      left -= items.length;
      return {name: clean(section.name, 40), items};
    }).filter(section => section.name || section.items.length);
  }
  return sign;
}

function cleanList(value, signs) {
  return list(value, LIST_LIMIT).filter(item => signs.has(item.sign)).map(item => {
    if (!whole(item.seconds, 3, 3600)) refuse("Each sign shows for 3 seconds to an hour.");
    const days = Array.isArray(item.days) ? [...new Set(item.days.filter(day => whole(day, 0, 6)))].sort() : [];
    const timed = TIME.test(item.from) && TIME.test(item.to) && item.from !== item.to;
    return {sign: item.sign, seconds: item.seconds, ...(days.length && days.length < 7 && {days}), ...(timed && {from: item.from, to: item.to})};
  });
}

// CM Apps decides who someone is and whether they can use this app.
const accounts = new Map();
async function account(env, token, phone) {
  if (typeof token !== "string" || !token || token.length > 4096) refuse("Sign in again.");
  const key = phone + token, saved = accounts.get(key);
  if (saved?.until > Date.now()) return saved.email;
  let result;
  for (let tries = 0; !result && tries < 3; tries++) {
    if (tries) await new Promise(resolve => setTimeout(resolve, 600 * tries));
    try {
      const response = await fetch(env.SESSION_API, {method: "POST", headers: {"Content-Type": "text/plain"},
        body: JSON.stringify({app: "signs", action: "account", token, phone}), signal: AbortSignal.timeout(15000)});
      result = await response.json();
    } catch { /* Google sometimes answers with an error page. */ }
  }
  if (!result) refuse("CM Apps didn’t answer. Try again in a moment.");
  if (result.error || !result.email) {
    accounts.delete(key);
    throw new Problem(result.error || "Sign in again.", {turnedOff: result.turnedOff});
  }
  const email = result.email.toLowerCase();
  if (accounts.size > 500) accounts.clear();
  accounts.set(key, {email, until: Date.now() + MINUTE});
  return email;
}

const frontOf = env => env.FRONT.get(env.FRONT.idFromName("front"));
const ACTIONS = ["open", "sign-save", "sign-delete", "sign-place", "screen-save", "screen-delete", "picture-add", "notice"];

export default {
  async fetch(request, env) {
    const {pathname} = new URL(request.url);
    const picture = /^\/picture\/([a-f0-9]{64})\/([a-f0-9-]{36})$/.exec(pathname);
    if (picture && request.method === "GET") {
      let found;
      try { found = await env.STUDIOS.get(env.STUDIOS.idFromString(picture[1])).picture(picture[2]); } catch { /* Not a studio. */ }
      // A picture never changes, because a new one gets a new id.
      return found ? new Response(found.data, {headers: {"Content-Type": found.type, "Cache-Control": "public, max-age=31536000, immutable",
        "Access-Control-Allow-Origin": env.SITE, "Cross-Origin-Resource-Policy": "same-site", "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox"}}) : new Response(null, {status: 404});
    }
    if (request.headers.get("Origin") !== env.SITE) return new Response("CM Digital signs", {status: 403});
    if (request.headers.get("Upgrade") === "websocket") {
      if (pathname === "/pair") return frontOf(env).fetch(request);
      try { return await env.STUDIOS.get(env.STUDIOS.idFromString(pathname.slice(1))).fetch(request); }
      catch { return new Response(null, {status: 404}); }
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
      try { body = raw.length <= PICTURE_SIZE * 1.4 && JSON.parse(raw); } catch { /* Refused below. */ }
      const {action, token, value, phone} = body || {};
      const given = value ?? {};
      if (typeof given !== "object" || (action !== "picture-add" && raw.length > 65536)) refuse("Invalid request.");
      const email = await account(env, token, phone === true);
      const studio = env.STUDIOS.get(env.STUDIOS.idFromName(email));
      if (action === "screen-connect") {
        const front = frontOf(env), code = String(given.code ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
        const waiting = await front.waiting(email, code);
        if (waiting.error) refuse(waiting.error);
        const made = await studio.addScreen(given.name);
        if (made.error) refuse(made.error);
        if (!await front.give(code, made.key)) {
          await studio.act("screen-delete", {id: made.key.screen});
          refuse("That screen went away. Check that it still shows a code, then try again.");
        }
        result = {...await studio.act("open", {}), id: made.key.screen};
      } else if (ACTIONS.includes(action)) result = await studio.act(action, given);
      else refuse("Invalid request.");
    } catch (error) {
      if (!(error instanceof Problem)) console.error(error.message);
      result = {...error.more, error: error instanceof Problem ? error.message : "Digital signs is unavailable right now. Try again in a minute."};
    }
    return Response.json(result, {headers});
  }
};

const send = (socket, data) => { try { socket.send(JSON.stringify(data)); } catch { /* It's closing. */ } };

// New screens wait here with a code until someone types it. It also adds up the pictures of every studio.
export class Front extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS used (studio TEXT PRIMARY KEY, bytes INTEGER NOT NULL)");
    this.wrong = new Map();
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }
  sockets() {
    return this.ctx.getWebSockets().filter(socket => socket.readyState === 1).map(socket => ({socket, ...socket.deserializeAttachment()}));
  }
  fetch(request) {
    const ip = request.headers.get("CF-Connecting-IP") || "";
    const others = this.sockets();
    const [client, socket] = Object.values(new WebSocketPair());
    if (others.length >= 1000 || others.filter(other => other.ip === ip).length >= 30) {
      socket.accept();
      socket.close(4001, "Too many screens are waiting. Try again in a few minutes.");
      return new Response(null, {status: 101, webSocket: client});
    }
    let code;
    do code = Array.from(crypto.getRandomValues(new Uint8Array(6)), value => LETTERS[value % LETTERS.length]).join("");
    while (others.some(other => other.code === code));
    this.ctx.acceptWebSocket(socket);
    socket.serializeAttachment({ip, code});
    send(socket, {code});
    return new Response(null, {status: 101, webSocket: client});
  }
  waiting(email, code) {
    const recent = (this.wrong.get(email) || []).filter(time => time > Date.now() - 10 * MINUTE);
    if (recent.length >= WRONG_CODES) return {error: "Too many wrong codes. Try again in ten minutes."};
    if (this.sockets().some(other => other.code === code)) return {};
    this.wrong.set(email, [...recent, Date.now()]);
    return {error: "No screen shows that code. Check it and try again."};
  }
  give(code, key) {
    const found = this.sockets().find(other => other.code === code);
    if (!found) return false;
    found.socket.serializeAttachment({ip: found.ip});
    send(found.socket, {key});
    return true;
  }
  webSocketMessage() { /* Screens only listen. */ }
  webSocketClose(socket) { try { socket.close(); } catch { /* Already closed. */ } }

  // Sets how much one studio holds, unless that would put everyone over the total.
  use(studio, bytes) {
    const sql = this.ctx.storage.sql;
    const before = sql.exec("SELECT bytes FROM used WHERE studio = ?", studio).toArray()[0]?.bytes || 0;
    const total = sql.exec("SELECT coalesce(sum(bytes), 0) AS total FROM used").one().total;
    if (bytes > before && total - before + bytes > Number(this.env.PICTURES_MB) * MB) return false;
    if (bytes) sql.exec("INSERT OR REPLACE INTO used VALUES (?, ?)", studio, bytes);
    else sql.exec("DELETE FROM used WHERE studio = ?", studio);
    return true;
  }
}

// The picture's real type, from its first bytes.
function imageType(bytes) {
  const start = String.fromCharCode(...bytes.subarray(0, 12));
  if (start.startsWith("\xff\xd8\xff")) return "image/jpeg";
  if (start.startsWith("\x89PNG\r\n\x1a\n")) return "image/png";
  if (start.startsWith("RIFF") && start.slice(8) === "WEBP") return "image/webp";
}

export class Studio extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.kv = ctx.storage.kv;
    this.turn = Promise.resolve();
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }
  // Only a signed-in owner sets a studio up, so guessing ids stores nothing.
  ready() { return Boolean(this.kv.get("seen")); }
  setUp() {
    if (!this.ready()) {
      this.sql.exec("CREATE TABLE IF NOT EXISTS signs (id TEXT PRIMARY KEY, data TEXT NOT NULL, updated INTEGER NOT NULL)");
      this.sql.exec("CREATE TABLE IF NOT EXISTS pictures (id TEXT PRIMARY KEY, type TEXT NOT NULL, data BLOB NOT NULL, size INTEGER NOT NULL, added INTEGER NOT NULL)");
      this.sql.exec("CREATE TABLE IF NOT EXISTS screens (id TEXT PRIMARY KEY, secret TEXT NOT NULL, name TEXT NOT NULL, turn INTEGER NOT NULL, items TEXT NOT NULL, added INTEGER NOT NULL, seen INTEGER NOT NULL)");
      this.ctx.storage.setAlarm(Date.now() + 30 * DAY);
    }
    // Once a day is enough to know that a studio is in use.
    if (!(this.kv.get("seen") > Date.now() - DAY)) this.kv.put("seen", Date.now());
  }
  async alarm() {
    const inUse = this.kv.get("seen") > Date.now() - KEEP || this.online().size ||
      this.sql.exec("SELECT 1 FROM screens WHERE seen > ? LIMIT 1", Date.now() - KEEP).toArray().length;
    if (inUse) return this.ctx.storage.setAlarm(Date.now() + 30 * DAY);
    await frontOf(this.env).use(this.ctx.id.toString(), 0);
    await this.ctx.storage.deleteAll();
  }

  signs() { return this.sql.exec("SELECT id, data, updated FROM signs ORDER BY updated DESC").toArray().map(({id, data, updated}) => ({id, updated, ...JSON.parse(data)})); }
  screens() { return this.sql.exec("SELECT * FROM screens ORDER BY added").toArray().map(screen => ({...screen, items: JSON.parse(screen.items)})); }
  used() { return this.sql.exec("SELECT coalesce(sum(size), 0) AS total FROM pictures").one().total; }
  online() {
    return new Set(this.ctx.getWebSockets().filter(socket => socket.readyState === 1).map(socket => socket.deserializeAttachment()?.screen).filter(Boolean));
  }
  notice() {
    const notice = this.kv.get("notice");
    return notice && (!notice.until || notice.until > Date.now()) ? notice : null;
  }
  view() {
    const online = this.online();
    return {studio: this.ctx.id.toString(), signs: this.signs(), notice: this.notice(), used: this.used(), room: ACCOUNT_PICTURES,
      screens: this.screens().map(({id, name, turn, items, seen}) => ({id, name, turn, items, seen, online: online.has(id)}))};
  }

  async act(action, value) {
    try {
      this.setUp();
      const run = {"open": () => {}, "sign-save": this.saveSign, "sign-delete": this.deleteSign, "sign-place": this.placeSign,
        "screen-save": this.saveScreen, "screen-delete": this.deleteScreen, "picture-add": this.addPicture, "notice": this.setNotice}[action];
      const more = await run.call(this, value);
      if (!["open", "picture-add"].includes(action)) this.show();
      return {...this.view(), ...more};
    } catch (error) {
      if (error instanceof Problem) return {error: error.message};
      throw error;
    }
  }

  // ---- Signs and pictures ----

  async saveSign({id, sign}) {
    const next = cleanSign(sign && typeof sign === "object" ? sign : {});
    if (next.picture && !this.sql.exec("SELECT 1 FROM pictures WHERE id = ?", next.picture).toArray().length) next.picture = null;
    if (id) {
      if (!this.sql.exec("SELECT 1 FROM signs WHERE id = ?", String(id)).toArray().length) refuse("This sign was deleted.");
    } else {
      if (this.sql.exec("SELECT count(*) AS total FROM signs").one().total >= SIGN_LIMIT) refuse("You can keep up to " + SIGN_LIMIT + " signs. Delete one first.");
      id = crypto.randomUUID();
    }
    this.sql.exec("INSERT OR REPLACE INTO signs VALUES (?, ?, ?)", id, JSON.stringify(next), Date.now());
    await this.tidy();
    return {id};
  }
  async deleteSign({id}) {
    this.sql.exec("DELETE FROM signs WHERE id = ?", String(id));
    for (const screen of this.screens()) this.writeItems(screen.id, screen.items.filter(item => item.sign !== id));
    await this.tidy();
  }
  writeItems(id, items) { this.sql.exec("UPDATE screens SET items = ? WHERE id = ?", JSON.stringify(items), id); }
  // Puts one sign on exactly the chosen screens.
  placeSign({id, screens, seconds}) {
    if (!this.sql.exec("SELECT 1 FROM signs WHERE id = ?", String(id)).toArray().length) refuse("This sign was deleted.");
    if (!Array.isArray(screens)) refuse("Invalid request.");
    for (const screen of this.screens()) {
      const on = screen.items.some(item => item.sign === id), wanted = screens.includes(screen.id);
      if (on === wanted) continue;
      if (wanted && screen.items.length >= LIST_LIMIT) refuse("“" + screen.name + "” already shows " + LIST_LIMIT + " signs.");
      this.writeItems(screen.id, wanted ? [...screen.items, ...cleanList([{sign: id, seconds}], new Set([id]))] : screen.items.filter(item => item.sign !== id));
    }
  }
  // Removes pictures that no sign uses. New ones get a day, because their sign may not be saved yet.
  async tidy() {
    const used = new Set(this.signs().map(sign => sign.picture));
    const old = this.sql.exec("SELECT id FROM pictures WHERE added < ?", Date.now() - DAY).toArray().filter(({id}) => !used.has(id));
    for (const {id} of old) this.sql.exec("DELETE FROM pictures WHERE id = ?", id);
    if (old.length) await this.inTurn(() => frontOf(this.env).use(this.ctx.id.toString(), this.used()));
  }
  // Two uploads at once would each count without the other.
  inTurn(run) {
    const next = this.turn.then(run);
    this.turn = next.catch(() => {});
    return next;
  }
  addPicture({data}) {
    let bytes;
    try { bytes = Uint8Array.from(atob(data), character => character.charCodeAt(0)); } catch { refuse("Choose the picture again."); }
    if (bytes.length > PICTURE_SIZE) refuse("This picture is too large.");
    const type = imageType(bytes) || refuse("Use a JPEG, PNG or WebP picture.");
    return this.inTurn(async () => {
      const total = this.used() + bytes.length;
      if (total > ACCOUNT_PICTURES) refuse("Your pictures are full. Delete signs with pictures you don’t need, then try again tomorrow.");
      if (!await frontOf(this.env).use(this.ctx.id.toString(), total)) refuse("Digital signs has no room for more pictures right now.");
      const picture = crypto.randomUUID();
      this.sql.exec("INSERT INTO pictures VALUES (?, ?, ?, ?, ?)", picture, type, bytes, bytes.length, Date.now());
      return {picture};
    });
  }
  picture(id) {
    if (!this.ready()) return null;
    return this.sql.exec("SELECT type, data FROM pictures WHERE id = ?", id).toArray()[0] || null;
  }

  // ---- Screens ----

  addScreen(name) {
    this.setUp();
    const total = this.sql.exec("SELECT count(*) AS total FROM screens").one().total;
    if (total >= SCREEN_LIMIT) return {error: "You can connect up to " + SCREEN_LIMIT + " screens. Remove one first."};
    const id = crypto.randomUUID(), secret = crypto.randomUUID();
    this.sql.exec("INSERT INTO screens VALUES (?, ?, ?, 0, '[]', ?, ?)", id, secret, clean(name, 40) || "Screen " + (total + 1), Date.now(), Date.now());
    return {key: {studio: this.ctx.id.toString(), screen: id, secret}};
  }
  saveScreen({id, name, turn, items}) {
    if (!this.screens().some(screen => screen.id === id)) refuse("This screen was removed.");
    name = clean(name, 40) || refuse("Give the screen a name.");
    const next = cleanList(items, new Set(this.signs().map(sign => sign.id)));
    this.sql.exec("UPDATE screens SET name = ?, turn = ?, items = ? WHERE id = ?", name, [0, 90, 270].includes(turn) ? turn : 0, JSON.stringify(next), id);
  }
  deleteScreen({id}) {
    this.sql.exec("DELETE FROM screens WHERE id = ?", String(id));
    for (const socket of this.ctx.getWebSockets()) if (socket.deserializeAttachment()?.screen === id) socket.close(4004, "This screen was removed.");
  }
  setNotice({text, minutes}) {
    text = lines(text, 200);
    if (!text) return void this.kv.delete("notice");
    if (minutes !== 0 && !whole(minutes, 1, 1440)) refuse("Choose how long the notice shows.");
    this.kv.put("notice", {text, at: Date.now(), until: minutes ? Date.now() + minutes * MINUTE : 0});
  }

  // Sends each connected screen what it should show, or only the given one.
  show(only) {
    const signs = new Map(this.signs().map(sign => [sign.id, sign])), screens = new Map(this.screens().map(screen => [screen.id, screen]));
    const notice = this.notice();
    for (const socket of only ? [only] : this.ctx.getWebSockets()) {
      const screen = screens.get(socket.deserializeAttachment()?.screen);
      if (!screen) continue;
      const items = screen.items.filter(item => signs.has(item.sign));
      // Time left instead of a time, because a TV's clock can be wrong.
      send(socket, {show: {name: screen.name, turn: screen.turn, items, signs: Object.fromEntries(items.map(item => [item.sign, signs.get(item.sign)])),
        notice: notice && {text: notice.text, left: notice.until ? notice.until - Date.now() : 0}}});
    }
  }
  fetch(request) {
    // A removed screen hears so after its first message, because browsers can't read why a connection was refused.
    const [client, socket] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(socket);
    if (this.ctx.getWebSockets().length > 200) socket.close(4001, "Too many connections.");
    return new Response(null, {status: 101, webSocket: client});
  }
  webSocketMessage(socket, raw) {
    if (socket.deserializeAttachment()?.screen) return;
    let message;
    try { message = typeof raw === "string" && raw.length < 500 && JSON.parse(raw); } catch { /* Refused below. */ }
    const screen = this.ready() && typeof message?.screen === "string" &&
      this.sql.exec("SELECT id FROM screens WHERE id = ? AND secret = ?", message.screen, String(message.secret)).toArray()[0];
    if (!screen) return socket.close(4004, "This screen was removed.");
    socket.serializeAttachment({screen: screen.id});
    this.saw(screen.id);
    this.show(socket);
  }
  saw(id) { this.sql.exec("UPDATE screens SET seen = ? WHERE id = ?", Date.now(), id); }
  webSocketClose(socket) {
    const screen = socket.deserializeAttachment()?.screen;
    if (screen) this.saw(screen);
    try { socket.close(); } catch { /* Already closed. */ }
  }
  webSocketError(socket) { return this.webSocketClose(socket); }
}
