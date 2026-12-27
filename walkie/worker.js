// The Walkie-talkie server: passes voices between the people on a channel. See README.md.
import { DurableObject } from "cloudflare:workers";

const MINUTE = 60000, DAY = 86400000;
// A channel nobody has opened for this long is deleted.
const KEEP = 90 * DAY;
const PEOPLE = 40;
// Apps check in every four minutes, so losing access ends a connection within six.
const CHECKED = 6 * MINUTE;
// One turn can last a minute. Someone whose connection drops loses their turn after a few seconds.
const TURN = MINUTE, SILENT = 4000;
const SAVED = 30, SAVED_FOR = DAY;
// A tenth of a second of sound. walkie-pages/sound.js explains what's in it.
const FRAME = 804, FRAMES = 610;

// CM Apps decides who someone is, and which Group Spaces they're in. An error with busy set means it didn't
// answer, which says nothing about the person.
async function verify(env, token, space) {
  if (typeof token !== "string" || !token || token.length > 4096) throw Error("Sign in again.");
  let account;
  for (let tries = 0; !account && tries < 3; tries++) {
    if (tries) await new Promise(resolve => setTimeout(resolve, 600 * tries));
    try {
      const response = await fetch(env.SESSION_API, { method: "POST", headers: { "Content-Type": "text/plain" },
        body: JSON.stringify({ app: "walkie", action: space ? "walkie-space" : "account", token, value: space ? { id: space } : undefined }) });
      account = await response.json();
    } catch { /* Google sometimes answers with an error page. */ }
  }
  if (!account) throw Object.assign(Error("CM Apps didn’t answer. Try again in a moment."), { busy: true });
  if (account.error || !account.email) throw Error(account.error || "Sign in again.");
  return { ...account, email: account.email.toLowerCase() };
}

const clean = (value, length) => typeof value === "string" ? value.replace(/[\p{C}\s]+/gu, " ").trim().slice(0, length) : "";
const cleanName = value => clean(value, 24);
const cleanTitle = value => clean(value, 40);
// Guests have no account. An id that their browser makes up takes the place of an email, and stays on the server like one.
const guestId = id => typeof id === "string" && /^[a-f0-9-]{36}$/.test(id) ? "guest:" + id : null;
const isGuest = email => email.startsWith("guest:");
const person = (env, email) => env.PEOPLE.get(env.PEOPLE.idFromName(email));

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    const origin = request.headers.get("Origin");
    const headers = { "Access-Control-Allow-Origin": env.SITE, "Cache-Control": "no-store", Vary: "Origin" };
    const refuse = () => new Response("CM Apps walkie-talkie", { status: 403 });
    const place = /^\/(channel|space)\/([a-f0-9-]{36})$/.exec(pathname);
    if (place) {
      const socket = request.headers.get("Upgrade") === "websocket";
      // The session API asks whether a channel exists before its link grants Walkie-talkie, and sends no Origin.
      // The page asks whether a channel takes guests.
      if (request.method !== "GET" || (origin !== env.SITE && (socket || origin))) return refuse();
      const reply = await env.CHANNELS.get(env.CHANNELS.idFromName(place[1] + ":" + place[2])).fetch(request);
      if (socket) return reply;
      if (!origin) return new Response(null, { status: reply.ok ? 204 : reply.status });
      return new Response(reply.body, { status: reply.status, headers: { ...headers, ...(reply.body && { "Content-Type": "application/json" }) } });
    }
    if (pathname !== "/person" || origin !== env.SITE) return refuse();
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: { ...headers, "Access-Control-Allow-Methods": "POST", "Access-Control-Allow-Headers": "Content-Type" } });
    }
    if (request.method !== "POST") return new Response(null, { status: 405, headers });
    try {
      const raw = await request.text();
      if (raw.length > 8192) throw Error("Invalid request.");
      const { token, action, value } = JSON.parse(raw);
      const { email } = await verify(env, token);
      return Response.json(await person(env, email).act(email, action, value || {}), { headers });
    } catch (error) {
      return Response.json({ error: error.message || "Something went wrong." }, { headers });
    }
  }
};

// One person's name and the channels they've joined from a link. Group Spaces aren't listed here.
export class Person extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS person (id INTEGER PRIMARY KEY, data TEXT)");
  }
  read() {
    const row = this.ctx.storage.sql.exec("SELECT data FROM person").toArray()[0];
    return { name: "", channels: {}, ...(row && JSON.parse(row.data)) };
  }
  write(record) {
    this.ctx.storage.sql.exec("INSERT OR REPLACE INTO person VALUES (1, ?)", JSON.stringify(record));
    return record;
  }
  act(email, action, value) {
    const record = this.read();
    record.name ||= cleanName(email.split("@")[0]) || "Someone";
    if (action === "name") {
      const name = cleanName(value.name);
      if (!name) return { error: "Enter a name of up to 24 characters." };
      record.name = name;
    } else if (action === "forget") {
      if (typeof value.id !== "string") return { error: "Choose a channel." };
      // Its owner deletes a channel instead, or nobody could change it again.
      if (record.channels[value.id]?.owner) return { error: "This is your channel. Open it to delete it." };
      delete record.channels[value.id];
    } else if (action !== "get") return { error: "Unknown action." };
    for (const [id, channel] of Object.entries(record.channels)) if (channel.at < Date.now() - KEEP) delete record.channels[id];
    return this.write(record);
  }
  // Channels call the rest of these.
  nameFor(email) {
    return this.read().name || cleanName(email.split("@")[0]) || "Someone";
  }
  channel(id, summary) {
    const record = this.read();
    if (summary) record.channels[id] = summary;
    else delete record.channels[id];
    // Keeps the newest 50 of other people's. The person's own always stay.
    const list = Object.entries(record.channels).sort(([, a], [, b]) => b.owner - a.owner || b.at - a.at);
    record.channels = Object.fromEntries(list.filter(([, channel], index) => channel.owner || index < 50));
    this.write(record);
  }
  owned() {
    return Object.values(this.read().channels).filter(channel => channel.owner).length;
  }
}

// Keeps every channel's saved messages under one total, because all the apps share the account's storage.
// Each channel reports what it holds. A report lapses once the messages behind it must be gone.
export class Ledger extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS held (channel TEXT PRIMARY KEY, bytes INTEGER, until INTEGER)");
  }
  // Says whether the channel may hold this much.
  hold(channel, bytes) {
    const { sql } = this.ctx.storage;
    sql.exec("DELETE FROM held WHERE until < ?", Date.now());
    const { total } = sql.exec("SELECT COALESCE(SUM(bytes), 0) AS total FROM held WHERE channel <> ?", channel).one();
    if (bytes && total + bytes > this.env.SAVED_LIMIT) return false;
    if (bytes) sql.exec("INSERT OR REPLACE INTO held VALUES (?, ?, ?)", channel, bytes, Date.now() + SAVED_FOR + DAY / 24);
    else sql.exec("DELETE FROM held WHERE channel = ?", channel);
    return true;
  }
}

const send = (socket, data) => { try { socket.send(data instanceof Uint8Array ? data : JSON.stringify(data)); } catch { /* It's closing. */ } };

export class Channel extends DurableObject {
  // The current turn's sound, for playing again later. It can be lost if the server restarts, which only loses that recording.
  turn = null;
  // Reports to the ledger go one at a time, so that each one counts what the last one saved.
  saving = Promise.resolve();
  reported = 0;

  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec("CREATE TABLE IF NOT EXISTS channel (id INTEGER PRIMARY KEY, data TEXT)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS clips (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT, name TEXT, at INTEGER, ms INTEGER, data BLOB)");
  }

  read() {
    const row = this.sql.exec("SELECT data FROM channel").toArray()[0];
    return row ? JSON.parse(row.data) : null;
  }
  write(channel) {
    this.sql.exec("INSERT OR REPLACE INTO channel VALUES (1, ?)", JSON.stringify(channel));
  }

  // Everyone who is on the channel, as { socket, seat }.
  seats() {
    return this.ctx.getWebSockets().map(socket => ({ socket, seat: socket.deserializeAttachment() })).filter(({ socket, seat }) => {
      if (seat.gone) return false;
      if (seat.until < Date.now()) {
        this.drop(socket, seat, 4001, "Check in again");
        return false;
      }
      return seat.email && socket.readyState === 1;
    });
  }

  drop(socket, seat, code, reason) {
    // A closing socket can still be listed for a moment, and must not count as someone here.
    socket.serializeAttachment({ ...seat, gone: true });
    try { socket.close(code, reason); } catch { /* Already closed. */ }
    if (this.talking(seat)) this.endTurn();
  }

  fetch(request) {
    if (request.headers.get("Upgrade") !== "websocket") {
      const channel = this.read();
      return channel ? Response.json({ guests: Boolean(channel.guests) }) : new Response(null, { status: 404 });
    }
    if (this.ctx.getWebSockets().length >= PEOPLE) return new Response(null, { status: 429 });
    const [, kind, id] = new URL(request.url).pathname.split("/");
    const [client, socket] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(socket);
    socket.serializeAttachment({ kind, id, until: Date.now() + 30000 });
    return new Response(null, { status: 101, webSocket: client });
  }

  clips() {
    this.sql.exec("DELETE FROM clips WHERE at < ? OR id <= (SELECT MAX(id) FROM clips) - ?", Date.now() - SAVED_FOR, SAVED);
    if (this.held() < this.reported) this.report();
    return this.sql.exec("SELECT id, email, name, at, ms FROM clips ORDER BY id").toArray();
  }

  held() {
    return this.sql.exec("SELECT COALESCE(SUM(LENGTH(data)), 0) AS bytes FROM clips").one().bytes;
  }
  // Tells the ledger what is held here, and saves the clip if there's room for it.
  report(clip) {
    this.saving = this.saving.then(async () => {
      const bytes = this.held() + (clip ? clip.data.byteLength : 0);
      const room = await this.env.LEDGER.get(this.env.LEDGER.idFromName("all")).hold(this.ctx.id.toString(), bytes);
      if (room) this.reported = bytes;
      if (!clip) return;
      // The owner may have turned this off, or deleted the channel, in the meantime.
      if (!this.read()?.keep) return this.report();
      if (room) this.sql.exec("INSERT INTO clips (email, name, at, ms, data) VALUES (?, ?, ?, ?, ?)", clip.email, clip.name, clip.at, clip.ms, clip.data);
      else for (const { socket } of this.seats()) send(socket, { full: true });
      this.show();
    }).catch(() => { /* Without an answer the message isn't kept. */ });
    this.ctx.waitUntil(this.saving);
  }

  // Shows everyone who is here, who is talking and what can be played again. Emails stay on the server.
  show() {
    const channel = this.read();
    if (!channel) return;
    const seats = this.seats();
    const clips = this.clips();
    const people = [...new Map(seats.map(({ seat }) => [seat.pid, seat])).values()].sort((a, b) => a.joined - b.joined);
    for (const { socket, seat } of seats) {
      const owner = channel.owner === seat.email;
      send(socket, { channel: { title: channel.title, space: Boolean(channel.space), owner, guests: Boolean(channel.guests), keep: Boolean(channel.keep),
        talking: this.turn?.pid || null,
        people: people.map(({ pid, name, email }) => ({ id: pid, name, you: pid === seat.pid, owner: email === channel.owner, guest: isGuest(email) })),
        clips: clips.map(({ id, email, name, at, ms }) => ({ id, name, at, ms, you: email === seat.email })) } });
    }
    this.schedule();
  }

  async schedule() {
    const { opened } = this.read() || {};
    if (!opened) return;
    const clip = this.sql.exec("SELECT MIN(at) AS at FROM clips").one().at;
    const times = [opened + KEEP, ...(clip ? [clip + SAVED_FOR + 1000] : []), ...(this.turn ? [Math.max(Date.now() + 1000, this.turn.heard + SILENT)] : [])];
    await this.ctx.storage.setAlarm(Math.min(...times));
  }

  async webSocketMessage(socket, raw) {
    const seat = socket.deserializeAttachment();
    if (seat.gone) return;
    try {
      if (seat.until < Date.now()) return this.drop(socket, seat, 4001, "Check in again");
      if (typeof raw !== "string") return this.hear(socket, seat, raw);
      if (raw.length > 8192) throw Error();
      const message = JSON.parse(raw);
      if (message.token || message.guest) return await this.join(socket, seat, message);
      if (!seat.email) throw Error();
      const channel = this.read();
      if (!channel) return socket.close(4004, "This channel was deleted");
      const owner = channel.owner === seat.email;
      if (message.type === "talk") this.startTurn(socket, seat);
      else if (message.type === "done") { if (this.talking(seat)) this.endTurn(); }
      else if (message.type === "play") {
        const clip = this.sql.exec("SELECT data FROM clips WHERE id = ?", Number(message.id)).toArray()[0];
        if (!clip) return send(socket, { gone: message.id });
        const data = new Uint8Array(clip.data);
        const reply = new Uint8Array(5 + data.length);
        reply[0] = 2;
        new DataView(reply.buffer).setUint32(1, message.id);
        reply.set(data, 5);
        send(socket, reply);
      } else if (message.type === "erase") {
        // People can erase what they said, and the owner can erase anything.
        this.sql.exec("DELETE FROM clips WHERE id = ? AND (email = ? OR ?)", Number(message.id), seat.email, owner ? 1 : 0);
        this.show();
      } else if (message.type === "settings" && owner) {
        if (typeof message.keep === "boolean") channel.keep = message.keep;
        if (typeof message.guests === "boolean" && !channel.space) channel.guests = message.guests;
        const title = !channel.space && cleanTitle(message.title);
        if (title) channel.title = title;
        this.write(channel);
        if (!channel.keep) this.sql.exec("DELETE FROM clips");
        // Turning guests off also ends it for the ones who are here.
        if (!channel.guests) for (const other of this.seats()) {
          if (isGuest(other.seat.email)) this.drop(other.socket, other.seat, 4005, "This channel is now only for people with an account");
        }
        this.show();
        if (title) await this.list(channel, this.seats().map(({ seat }) => seat.email));
      } else if (message.type === "remove" && owner && !channel.space) {
        const gone = this.seats().filter(other => other.seat.pid === message.person && other.seat.email !== seat.email);
        if (!gone.length) return;
        const { email } = gone[0].seat;
        channel.removed = [...channel.removed || [], email].slice(-200);
        this.write(channel);
        for (const other of gone) this.drop(other.socket, other.seat, 4003, "The owner removed you from this channel");
        this.show();
        if (!isGuest(email)) await person(this.env, email).channel(channel.id, null);
      } else if (message.type === "delete" && owner && !channel.space) await this.close();
    } catch {
      this.drop(socket, seat, 4002, "Something went wrong. Reconnecting…");
      this.show();
    }
  }

  talking(seat) {
    return seat.pid && this.turn && this.turn.pid === seat.pid && this.turn.seat === seat.seat;
  }

  // Only one person talks at a time.
  startTurn(socket, seat) {
    if (this.talking(seat)) return send(socket, { go: true });
    if (this.turn && this.turn.heard + SILENT < Date.now()) this.endTurn();
    if (this.turn) return send(socket, { wait: this.turn.name });
    this.turn = { pid: seat.pid, seat: seat.seat, name: seat.name, email: seat.email, at: Date.now(), heard: Date.now(), frames: [] };
    send(socket, { go: true });
    for (const other of this.seats()) send(other.socket, { talking: seat.pid });
    return this.schedule();
  }

  // Passes a piece of sound to everyone else as it arrives.
  hear(socket, seat, raw) {
    if (!this.talking(seat)) return;
    const data = new Uint8Array(raw);
    if (data.length !== FRAME + 1 || data[0] !== 1) throw Error();
    const { turn } = this;
    turn.heard = Date.now();
    if (turn.frames.length >= FRAMES || turn.heard - turn.at > TURN + 2000) {
      send(socket, { over: true });
      return this.endTurn();
    }
    turn.frames.push(data.subarray(1));
    for (const other of this.seats()) if (other.seat.pid !== seat.pid) send(other.socket, data);
  }

  endTurn() {
    const { turn } = this;
    this.turn = null;
    if (turn.frames.length > 2 && this.read()?.keep) {
      const data = new Uint8Array(turn.frames.length * FRAME);
      turn.frames.forEach((frame, index) => data.set(frame, index * FRAME));
      this.report({ email: turn.email, name: turn.name, at: turn.at, ms: turn.frames.length * 100, data: data.buffer });
    }
    this.show();
  }

  async join(socket, seat, { token, create, guest, name }) {
    const space = seat.kind === "space" ? seat.id : null;
    let email = guestId(guest), account = {};
    if (!email) {
      try { account = await verify(this.env, token, space); }
      catch (error) {
        if (!error.busy) return this.leaveNow(socket, 4003, error.message.slice(0, 100));
        // Someone who is here keeps their time until the next check. Anyone else tries again.
        return seat.email ? undefined : socket.close(4001, "Check in again");
      }
      ({ email } = account);
    }
    // The seat may have changed while CM Apps was answering.
    seat = socket.deserializeAttachment();
    if (socket.readyState !== 1) return;
    if (seat.email && seat.email !== email) return this.leaveNow(socket, 4003, "Sign in again.");
    if (seat.email) return socket.serializeAttachment({ ...seat, until: Date.now() + CHECKED });
    const mine = isGuest(email) ? null : person(this.env, email);
    name = mine ? await mine.nameFor(email) : cleanName(name) || "Guest";
    if (create && !space && !this.read() && mine && await mine.owned() >= 50) return socket.close(4005, "You have 50 channels, which is the most. Delete one first.");
    if (socket.readyState !== 1) return;
    // Nothing may wait between reading the channel and saving it.
    let channel = this.read();
    if (!channel) {
      const title = space ? cleanTitle(account.title) || "Group Space" : cleanTitle(create);
      if (!title || (isGuest(email) || (space && !account.title))) return socket.close(4004, "This channel is no longer available. Ask for a new link.");
      channel = { id: seat.id, title, space: Boolean(space), owner: space ? "" : email, guests: false, keep: true, removed: [] };
    }
    if (space) {
      // Whoever owns the Group Space owns its channel, and its name follows.
      channel.title = cleanTitle(account.title) || channel.title;
      if (account.owner) channel.owner = email;
      else if (channel.owner === email) channel.owner = "";
    }
    if (channel.removed?.includes(email)) return socket.close(4003, "The owner removed you from this channel");
    if (isGuest(email) && !channel.guests) return socket.close(4005, "This channel is only for people with an account");
    channel.opened = Date.now();
    this.write(channel);
    // Someone on two devices is one person.
    const pid = this.seats().find(other => other.seat.email === email)?.seat.pid || crypto.randomUUID().slice(0, 8);
    socket.serializeAttachment({ ...seat, seat: crypto.randomUUID().slice(0, 8), pid, email, name, joined: Date.now(), until: Date.now() + CHECKED });
    this.show();
    if (mine && !space) await this.list(channel, [email]);
  }

  leaveNow(socket, code, reason) {
    this.drop(socket, socket.deserializeAttachment(), code, reason);
    this.show();
  }

  // Puts the channel in these people's lists.
  async list({ id, title, owner, opened }, emails) {
    await Promise.allSettled([...new Set(emails)].filter(email => !isGuest(email)).map(email =>
      person(this.env, email).channel(id, { title, owner: email === owner, at: opened })));
  }

  async alarm() {
    const channel = this.read();
    if (!channel) return;
    if (this.turn && this.turn.heard + SILENT > Date.now()) return this.schedule();
    if (this.turn) return this.endTurn();
    const seats = this.seats();
    if (seats.length && channel.opened + KEEP / 2 < Date.now()) this.write(Object.assign(channel, { opened: Date.now() }));
    if (!seats.length && channel.opened + KEEP <= Date.now()) return this.close();
    this.show();
  }

  async close() {
    const channel = this.read();
    this.turn = null;
    const here = this.seats().map(({ seat }) => seat.email);
    this.sql.exec("DELETE FROM channel");
    this.sql.exec("DELETE FROM clips");
    this.report();
    for (const socket of this.ctx.getWebSockets()) socket.close(4004, "This channel was deleted");
    await this.ctx.storage.deleteAlarm();
    if (channel.space) return;
    await Promise.allSettled([...new Set([channel.owner, ...here])].filter(email => email && !isGuest(email))
      .map(email => person(this.env, email).channel(channel.id, null)));
  }

  webSocketClose(socket) {
    const seat = socket.deserializeAttachment();
    socket.serializeAttachment({ ...seat, gone: true });
    try { socket.close(); } catch { /* Already closed. */ }
    if (this.talking(seat)) this.endTurn();
    else if (seat.email && !seat.gone) this.show();
  }
  webSocketError(socket) { return this.webSocketClose(socket); }
}
