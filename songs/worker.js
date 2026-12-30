// Runs the events for songs.charlesmaus.com. Each event is one Durable Object, which holds its songs and votes
// and tells every open page about changes. Each account has a Library with the list of its events.
import {DurableObject} from "cloudflare:workers";
import {Problem, cleanEvent, cleanSong, same, text} from "./model.js";

const DAY = 86400000;
const EVENT_LIMIT = 50;
// Songs waiting for the DJ, and songs in all, that one event can hold.
const WAITING_LIMIT = 300;
const SONG_LIMIT = 1500;
const SOCKET_LIMIT = 1000;
// The DJ's page checks in every four minutes, so losing access to the app ends its connection within six.
const CHECKED = 6 * 60000;
// The songs that are still to be played.
const WAITING = ["new", "list", "next"];
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const uuid = value => {
  if (typeof value !== "string" || !UUID.test(value)) throw new Problem("This event isn’t available.");
  return value;
};
const eventFor = (env, id) => env.EVENTS.get(env.EVENTS.idFromName(uuid(id)));
const libraryFor = (env, email) => env.LIBRARIES.get(env.LIBRARIES.idFromName(email));

async function sessionApi(env, body, wait = 15000) {
  const response = await fetch(env.SESSION_API, {method: "POST", headers: {"Content-Type": "text/plain"},
    body: JSON.stringify({app: "songs", ...body}), signal: AbortSignal.timeout(wait)});
  if (!response.ok) throw Error("Session API returned " + response.status);
  return response.json();
}

// Apps Script confirms who a session belongs to. Remembered for a minute, so the DJ's buttons stay quick.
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
    if (request.headers.get("Origin") !== env.SITE) return new Response("CM Song requests", {status: request.method === "GET" ? 200 : 403});
    const feed = /^\/event\/([a-f0-9-]{36})$/.exec(pathname);
    if (feed) {
      if (request.headers.get("Upgrade") !== "websocket" || !UUID.test(feed[1])) return new Response(null, {status: 400});
      return eventFor(env, feed[1]).fetch(request);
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
      if (raw.length > 10000) throw new Problem("That is too long to save.");
      let body;
      try { body = JSON.parse(raw); } catch { throw new Problem("Invalid request."); }
      const {action, token, value = {}, phone} = body || {};
      if (!value || typeof value !== "object" || typeof action !== "string") throw new Problem("Invalid request.");
      if (action.startsWith("guest-")) {
        result = await eventFor(env, value.id).guest(action, uuid(value.key), value, phone === true, request.headers.get("CF-Connecting-IP") || "");
      } else {
        const email = await account(env, token, phone === true), library = libraryFor(env, email);
        if (action === "list") result = await library.list(email);
        else if (action === "create") {
          const event = cleanEvent(value.event), id = uuid(value.id);
          if (!await library.add(id)) throw new Problem("You can keep up to " + EVENT_LIMIT + " events. Delete one first.");
          result = await eventFor(env, id).create(id, email, event);
        } else if (action === "delete") {
          result = await eventFor(env, value.id).erase(email);
          if (!result.problem) await library.remove(value.id);
        } else result = await eventFor(env, value.id).dj(email, action, value);
      }
      // Problems inside a Durable Object come back as values, because errors lose their details on the way.
      if (result?.problem) throw new Problem(result.problem, result.more);
    } catch (error) {
      if (!(error instanceof Problem)) console.error(error.message);
      result = {...error.more, error: error instanceof Problem ? error.message : "Song requests is unavailable right now. Try again in a minute."};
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

export class Event extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.kv = ctx.storage.kv;
    this.senders = new Map();
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }
  setup() {
    this.sql.exec(`CREATE TABLE IF NOT EXISTS songs (id INTEGER PRIMARY KEY AUTOINCREMENT, data TEXT);
      CREATE TABLE IF NOT EXISTS votes (song INTEGER, guest INTEGER, PRIMARY KEY (guest, song)) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS votes_song ON votes (song);
      CREATE TABLE IF NOT EXISTS guests (id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT UNIQUE, name TEXT, blocked INTEGER DEFAULT 0)`);
  }
  // The saved event: {id, owner, created, open, event}.
  saved() {
    const saved = this.kv.get("saved");
    if (!saved) throw new Problem("This event isn’t available. Check the link with the person who shared it.", {gone: true});
    return saved;
  }
  mine(email) {
    const saved = this.saved();
    if (saved.owner !== email) throw new Problem("This event isn’t available.", {gone: true});
    return saved;
  }

  // Every song, kept in memory while the event is busy so that votes don't read the whole list again. A song is
  // {id, title, artist, status, votes, at, changed, place, asks: [{guest, name, note, at}]}. Its status is new
  // (waiting for approval), list, next, playing, played or declined.
  all() {
    return this.songs ||= new Map(this.sql.exec("SELECT id, data FROM songs").toArray().map(({id, data}) => [id, {...JSON.parse(data), id}]));
  }
  store(song) {
    const {id, ...data} = song;
    this.sql.exec("UPDATE songs SET data=? WHERE id=?", JSON.stringify(data), id);
  }
  insert(song, status) {
    if (this.all().size >= SONG_LIMIT) throw new Problem("This event has all the songs it can hold.");
    const now = Date.now(), data = {...song, status: "", votes: 0, at: now, changed: now, place: 0, asks: []};
    const {id} = this.sql.exec("INSERT INTO songs (data) VALUES (?) RETURNING id", JSON.stringify(data)).one();
    const added = {...data, id};
    this.all().set(id, added);
    this.move(added, status);
    return added;
  }
  drop(song) {
    this.sql.exec("DELETE FROM songs WHERE id=?", song.id);
    this.sql.exec("DELETE FROM votes WHERE song=?", song.id);
    this.all().delete(song.id);
  }
  song(id) {
    const song = this.all().get(id);
    if (!song) throw new Problem("That song isn’t on the list any more.");
    return song;
  }
  waiting() { return [...this.all().values()].filter(song => WAITING.includes(song.status)); }
  queue() { return [...this.all().values()].filter(song => song.status === "next").sort((a, b) => a.place - b.place); }
  move(song, status) {
    if (song.status === status) return;
    if (status === "playing") {
      for (const other of this.all().values()) if (other.status === "playing") this.move(other, "played");
    }
    if (status === "next") song.place = Math.max(0, ...this.queue().map(other => other.place)) + 1;
    song.status = status;
    song.changed = Date.now();
    this.store(song);
  }
  // Returns whether the vote is new.
  vote(song, guest) {
    const isNew = this.sql.exec("INSERT OR IGNORE INTO votes VALUES (?,?)", song.id, guest.id).rowsWritten > 0;
    if (isNew) song.votes++;
    return isNew;
  }
  unvote(song, guest) {
    if (this.sql.exec("DELETE FROM votes WHERE guest=? AND song=?", guest, song.id).rowsWritten > 0) song.votes--;
    song.asks = song.asks.filter(ask => ask.guest !== guest);
    // A song that nobody wants any more leaves the list, unless the DJ has already picked it.
    if (!song.votes && !song.dj && ["new", "list"].includes(song.status)) this.drop(song);
    else this.store(song);
  }

  // ---- What each page sees ----

  publicView({open, event}) {
    const {name, message, limit, names, notes, approve, vote} = event;
    const show = ({id, title, artist, status, votes}) => ({id, title, artist, status, ...(vote && {votes})});
    const songs = [...this.all().values()];
    const list = vote ? songs.filter(song => song.status === "list").sort((a, b) => b.votes - a.votes || a.at - b.at) : [];
    return {event: {name, message, limit, names, notes, approve, vote, open},
      songs: [...songs.filter(song => song.status === "playing"), ...this.queue(), ...list].map(show),
      played: songs.filter(song => song.status === "played").sort((a, b) => b.changed - a.changed).slice(0, 10).map(({id, title, artist}) => ({id, title, artist}))};
  }
  djView({id, open, event}) {
    const songs = [...this.all().values()].sort((a, b) => a.at - b.at);
    const recent = songs.filter(song => ["played", "declined"].includes(song.status)).sort((a, b) => b.changed - a.changed);
    return {dj: {id, open, event, songs: [...songs.filter(song => song.status !== "played" && song.status !== "declined"), ...recent.slice(0, 100)],
      older: Math.max(0, recent.length - 100),
      blocked: this.sql.exec("SELECT id, name FROM guests WHERE blocked=1").toArray(),
      here: this.sockets("guest").length}};
  }
  // One guest's own requests and votes.
  personal(key) {
    const guest = this.sql.exec("SELECT id, name, blocked FROM guests WHERE key=?", key).toArray()[0];
    if (!guest) return {you: {name: "", votes: [], asked: [], blocked: false}};
    const asked = [...this.all().values()].filter(song => song.asks.some(ask => ask.guest === guest.id))
      .sort((a, b) => b.at - a.at).slice(0, 30).map(({id, title, artist, status}) => ({id, title, artist, status}));
    return {you: {name: guest.name || "", blocked: Boolean(guest.blocked), asked,
      votes: this.sql.exec("SELECT song FROM votes WHERE guest=?", guest.id).toArray().map(row => row.song)}};
  }

  // ---- Open pages ----

  sockets(...roles) {
    return this.ctx.getWebSockets().filter(socket => {
      const seat = socket.deserializeAttachment();
      if (!roles.includes(seat.role) || socket.readyState !== 1) return false;
      if (seat.until > Date.now() || !seat.until) return true;
      socket.close(4001, "Check in again");
      return false;
    });
  }
  // Tells every page at most once a second, so a rush of votes stays light.
  changed(...guests) {
    this.told = [...this.told || [], ...guests];
    this.timer ||= setTimeout(() => {
      this.timer = undefined;
      const told = new Set(this.told);
      this.told = [];
      const saved = this.kv.get("saved");
      if (!saved) return;
      const djs = this.sockets("dj"), others = this.sockets("guest", "screen");
      if (others.length) {
        const view = JSON.stringify(this.publicView(saved));
        for (const socket of others) send(socket, view);
      }
      if (djs.length) {
        const view = JSON.stringify(this.djView(saved));
        for (const socket of djs) send(socket, view);
      }
      if (!told.size) return;
      const keys = new Set([...told].map(id => this.sql.exec("SELECT key FROM guests WHERE id=?", id).toArray()[0]?.key));
      for (const socket of this.sockets("guest")) {
        const {key} = socket.deserializeAttachment();
        if (keys.has(key)) send(socket, this.personal(key));
      }
    }, 1000);
  }
  // The DJ's page shows how many guests are here. People come and go all the time, so this waits longer.
  arrivals() {
    this.counting ||= setTimeout(() => {
      this.counting = undefined;
      const here = this.sockets("guest").length;
      for (const socket of this.sockets("dj")) send(socket, {here});
    }, 3000);
  }
  fetch() {
    if (this.ctx.getWebSockets().length >= SOCKET_LIMIT) return new Response(null, {status: 429});
    const [client, socket] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(socket);
    socket.serializeAttachment({});
    return new Response(null, {status: 101, webSocket: client});
  }
  // A page says who it is once. The DJ's page repeats it to stay connected.
  async webSocketMessage(socket, raw) {
    let message;
    try {
      if (typeof raw !== "string" || raw.length > 8192) throw Error();
      message = JSON.parse(raw);
      const phone = message.phone === true, before = socket.deserializeAttachment();
      if (message.token !== undefined) {
        const email = await account(this.env, message.token, phone);
        const saved = this.mine(email);
        socket.serializeAttachment({role: "dj", until: Date.now() + CHECKED});
        if (before.role !== "dj") send(socket, this.djView(saved));
        return;
      }
      if (before.role) return;
      const key = message.guest === undefined ? undefined : uuid(message.guest);
      await this.available(phone);
      const saved = this.saved();
      socket.serializeAttachment(key ? {role: "guest", key} : {role: "screen"});
      send(socket, this.publicView(saved));
      if (key) {
        send(socket, this.personal(key));
        this.arrivals();
      }
    } catch (error) {
      // The page shows a Problem as it is. It tries again by itself after anything else.
      if (error instanceof Problem) {
        send(socket, {problem: error.message, ...error.more});
        socket.close(4003, "Not available");
      } else socket.close(4002, "Try again");
    }
  }
  webSocketClose(socket) {
    try { socket.close(); } catch { /* Already closed. */ }
    if (socket.deserializeAttachment()?.role === "guest") this.arrivals();
  }
  webSocketError(socket) { this.webSocketClose(socket); }

  // ---- Guests ----

  // Song requests being turned off, or the DJ losing their access, also closes the event to guests.
  async available(phone) {
    const stopped = await libraryFor(this.env, this.saved().owner).stopped(phone);
    if (stopped) throw new Problem(stopped, {turnedOff: true});
  }
  guest(action, key, value, phone, address) {
    return caught(async () => {
      await this.available(phone);
      // From here to the end nothing waits, so two people can't change the same song at once.
      const saved = this.saved(), {event} = saved;
      this.pace(address, 240);
      this.pace(key, 30);
      if (!saved.open) throw new Problem("Requests are paused right now.");
      if (!["guest-ask", "guest-vote"].includes(action)) throw new Problem("Invalid request.");
      const guest = this.sql.exec("INSERT INTO guests (key) VALUES (?) ON CONFLICT (key) DO UPDATE SET key=key RETURNING id, name, blocked", key).one();
      if (guest.blocked) throw new Problem("The DJ isn’t taking requests from this device.");
      const said = action === "guest-ask" ? this.ask(event, guest, value) : this.voted(event, guest, value);
      this.changed();
      return {...this.publicView(saved), ...this.personal(key), said};
    });
  }
  ask(event, guest, value) {
    const wanted = cleanSong(value.song);
    const name = event.names === "off" ? "" : text(value.name, 40), note = event.notes ? text(value.note, 140) : "";
    if (event.names === "required" && !name) throw new Problem("Enter your name, so the DJ knows who asked.");
    const songs = [...this.all().values()];
    let song = same(songs.filter(({status}) => WAITING.includes(status) || status === "playing"), wanted);
    if (song?.status === "playing") throw new Problem("That song is playing right now.");
    if (!song) {
      const old = same(songs, wanted);
      if (old) throw new Problem(old.status === "played" ? "The DJ already played that one." : "The DJ passed on that one. Try another song.");
    }
    const asked = song?.asks.some(ask => ask.guest === guest.id);
    if (asked) return "You already asked for that one.";
    const waiting = songs.filter(({status, asks}) => WAITING.includes(status) && asks.some(ask => ask.guest === guest.id)).length;
    const joined = Boolean(song);
    // Asking for a song that's already there is a vote, which has no limit.
    if (!joined && event.limit && waiting >= event.limit) {
      throw new Problem("You have " + waiting + (waiting === 1 ? " song" : " songs") + " waiting, which is the most for this event. You can ask again after the DJ gets to one.");
    }
    if (!joined && this.waiting().length >= WAITING_LIMIT) throw new Problem("The list is full right now. Vote for a song that’s on it, or try again later.");
    if (name !== guest.name) this.sql.exec("UPDATE guests SET name=? WHERE id=?", name, guest.id);
    song ||= this.insert(wanted, event.approve ? "new" : "list");
    song.artist ||= wanted.artist;
    this.vote(song, guest);
    if (song.asks.length < 50) song.asks.push({guest: guest.id, name, note, at: Date.now()});
    this.store(song);
    if (song.status === "new" || !event.vote) return "Sent to the DJ.";
    return joined ? "That song is already on the list, so we added your vote." : "Your song is on the list.";
  }
  voted(event, guest, value) {
    const song = this.song(value.song);
    const own = song.asks.some(ask => ask.guest === guest.id);
    if (value.on === true) {
      if (!event.vote || song.status !== "list") throw new Problem("You can’t vote for that song now.");
      this.vote(song, guest);
      this.store(song);
      return "";
    }
    if (!WAITING.includes(song.status)) throw new Problem("That song has already been dealt with.");
    this.unvote(song, guest.id);
    return own ? "Taken back." : "";
  }
  // Slows down floods. The limit for an address leaves room for a party on one Wi-Fi network. Kept in memory only.
  pace(who, most) {
    const now = Date.now();
    if (this.senders.size > 5000) this.senders.clear();
    let sender = this.senders.get(who);
    if (!sender || sender.until < now) this.senders.set(who, sender = {count: 0, until: now + 60000});
    if (++sender.count > most) throw new Problem("That’s a lot at once. Wait a minute, then try again.");
  }

  // ---- The DJ ----

  create(id, email, event) {
    return caught(() => {
      if (this.kv.get("saved")) this.mine(email);
      else {
        this.setup();
        this.kv.put("saved", {id, owner: email, created: Date.now(), open: true, event});
      }
      return {id};
    });
  }
  erase(email) {
    return caught(async () => {
      if (this.kv.get("saved")) this.mine(email);
      for (const socket of this.ctx.getWebSockets()) {
        send(socket, {problem: "This event was deleted.", gone: true});
        socket.close(4003, "Deleted");
      }
      this.songs = undefined;
      await this.ctx.storage.deleteAll();
      return {};
    });
  }
  summary(email) {
    const saved = this.kv.get("saved");
    if (saved?.owner !== email) return null;
    const songs = [...this.all().values()];
    return {id: saved.id, name: saved.event.name, created: saved.created, open: saved.open,
      waiting: this.waiting().length, played: songs.filter(song => song.status === "played").length};
  }
  dj(email, action, value) {
    return caught(() => {
      const saved = this.mine(email);
      if (!Object.hasOwn(this.actions, action)) throw new Problem("Invalid request.");
      const result = this.actions[action].call(this, saved, value) || {};
      if (result.songs) return result;
      this.changed(...result.guests || []);
      return this.djView(this.saved());
    });
  }
  actions = {
    save(saved, value) {
      const event = cleanEvent(value.event);
      // Songs that were waiting for approval would be stuck without it.
      if (!event.approve) for (const song of this.all().values()) if (song.status === "new") this.move(song, "list");
      this.kv.put("saved", {...saved, event});
      return {guests: this.known()};
    },
    open(saved, value) { this.kv.put("saved", {...saved, open: value.open === true}); },
    add(saved, value) {
      const wanted = cleanSong(value.song);
      const song = same(this.waiting(), wanted);
      if (song) {
        this.move(song, "next");
        return {guests: song.asks.map(ask => ask.guest)};
      }
      const added = this.insert(wanted, "next");
      added.dj = true;
      this.store(added);
    },
    move(saved, value) {
      const song = this.song(value.song);
      if (!["list", "next", "playing", "played", "declined"].includes(value.to)) throw new Problem("Invalid request.");
      const playing = [...this.all().values()].filter(({status}) => status === "playing");
      this.move(song, value.to);
      return {guests: [song, ...playing].flatMap(({asks}) => asks.map(ask => ask.guest))};
    },
    // Changes the order of Up next: by one place, or to the top.
    shift(saved, value) {
      const queue = this.queue(), from = queue.findIndex(({id}) => id === value.song);
      if (from < 0) throw new Problem("That song isn’t in Up next any more.");
      const to = value.by === "top" ? 0 : from + (value.by === "up" ? -1 : 1);
      if (to < 0 || to >= queue.length) return;
      queue.splice(to, 0, ...queue.splice(from, 1));
      queue.forEach((song, index) => {
        if (song.place === index + 1) return;
        song.place = index + 1;
        this.store(song);
      });
    },
    edit(saved, value) {
      const song = this.song(value.song), wanted = cleanSong(value.to);
      const other = WAITING.includes(song.status) && same(this.waiting().filter(({id}) => id !== song.id), wanted);
      if (!other) {
        Object.assign(song, wanted);
        this.store(song);
        return {guests: song.asks.map(ask => ask.guest)};
      }
      // Fixing the spelling can make it the same as another song, so they become one.
      for (const {guest} of this.sql.exec("SELECT guest FROM votes WHERE song=?", song.id).toArray()) this.vote(other, {id: guest});
      const known = new Set(other.asks.map(ask => ask.guest));
      other.asks = [...other.asks, ...song.asks.filter(ask => !known.has(ask.guest))].slice(0, 50);
      if (song.status === "next" && other.status !== "next") this.move(other, "next");
      other.artist ||= wanted.artist;
      if (song.dj) other.dj = true;
      this.store(other);
      this.drop(song);
      return {guests: other.asks.map(ask => ask.guest)};
    },
    block(saved, value) {
      const on = value.on === true;
      const guest = this.sql.exec("UPDATE guests SET blocked=? WHERE id=? RETURNING id", on ? 1 : 0, value.guest).toArray()[0];
      if (!guest) throw new Problem("That guest isn’t here any more.");
      if (on) {
        for (const {song} of this.sql.exec("SELECT song FROM votes WHERE guest=?", guest.id).toArray()) {
          const found = this.all().get(song);
          if (found && WAITING.includes(found.status)) this.unvote(found, guest.id);
        }
      }
      return {guests: [guest.id]};
    },
    clear() {
      const guests = this.known();
      this.sql.exec("DELETE FROM songs");
      this.sql.exec("DELETE FROM votes");
      this.sql.exec("UPDATE guests SET name=NULL");
      this.songs = undefined;
      return {guests};
    },
    history() { return {songs: [...this.all().values()].sort((a, b) => a.at - b.at)}; }
  };
  // The guests who are here now and have asked or voted.
  known() {
    const keys = new Set(this.sockets("guest").map(socket => socket.deserializeAttachment().key));
    return this.sql.exec("SELECT id, key FROM guests").toArray().filter(({key}) => keys.has(key)).map(({id}) => id);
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
  // The grant lets this service ask whether the DJ may still use Song requests while they are signed out.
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

  // The reason guests can't use this DJ's events, or "".
  async stopped(phone) {
    const saved = this.checks.get(phone);
    if (saved?.until > Date.now()) return saved.reason;
    let reason = "";
    // The party matters more than this check, so carry on when Apps Script doesn't reply.
    try { reason = (await sessionApi(this.env, {action: "songs-open", token: this.kv.get("grant"), phone}, 5000)).error || ""; }
    catch (error) { console.error(error.message); }
    this.checks.set(phone, {reason, until: Date.now() + 60000});
    return reason;
  }
  // Checks once a day whether an administrator deleted this account, and erases its events if so.
  async alarm() {
    const ids = this.ids();
    if (!ids.length) return;
    const {gone, email} = await sessionApi(this.env, {action: "songs-open", token: this.kv.get("grant"), value: {check: true}}).catch(() => ({}));
    if (gone) {
      for (const id of ids) await eventFor(this.env, id).erase(email);
      await this.ctx.storage.deleteAll();
      this.setup();
    } else await this.ctx.storage.setAlarm(Date.now() + DAY);
  }
}
