// The Games server: runs group games and keeps everyone's scores. See README.md.
import { DurableObject } from "cloudflare:workers";
import { GAMES, start, move, timer, leave, view, turnOf } from "./rules.js";

const api = "https://script.google.com/macros/s/AKfycbzHj6mff2HxpQTSHO4qmQvIqGlRCOw0NQjPd42V8uOvBmL95gfUST5zplGjKAOi0ajF/exec";
const site = "https://games.charlesmaus.com";
const headers = { "Access-Control-Allow-Origin": site, "Cache-Control": "no-store", Vary: "Origin" };
const DAY = 86400000;
// How long a room waits for its next move before it's deleted.
const KEEP = 14 * DAY;
// Apps check in every four minutes, so losing access to Games ends a connection within six.
const CHECKED = 6 * 60000;

// CM Apps decides who someone is, and whether they can use Games. An error with busy set means it didn't
// answer, which says nothing about the person.
async function verify(token) {
  if (typeof token !== "string" || !token || token.length > 4096) throw Error("Sign in again.");
  let account;
  for (let tries = 0; !account && tries < 3; tries++) {
    if (tries) await new Promise(resolve => setTimeout(resolve, 600 * tries));
    try {
      const response = await fetch(api, { method: "POST", headers: { "Content-Type": "text/plain" },
        body: JSON.stringify({ app: "games", action: "account", token }) });
      account = await response.json();
    } catch { /* Google sometimes answers with an error page. */ }
  }
  if (!account) throw Object.assign(Error("CM Apps didn’t answer. Try again in a moment."), { busy: true });
  if (account.error || !account.email) throw Error(account.error || "Sign in again.");
  return account.email.toLowerCase();
}

// People who follow a game's link without an account are known by an id that their browser makes up. It takes
// the place of an email in a room, stays on the server like one, and has no player record.
const guestId = id => typeof id === "string" && /^[a-f0-9-]{36}$/.test(id) ? "guest:" + id : null;
const isGuest = email => email.startsWith("guest:");

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    const room = /^\/room\/([a-f0-9-]{36})$/.exec(pathname);
    if (room) {
      const socket = request.headers.get("Upgrade") === "websocket";
      // The session API asks whether a room exists before its link grants Games.
      const check = request.method === "GET" && !socket && !request.headers.has("Origin");
      if (!check && !(socket && request.headers.get("Origin") === site)) return new Response("CM Apps games", { status: 403 });
      return env.ROOMS.get(env.ROOMS.idFromName(room[1])).fetch(request);
    }
    if (pathname !== "/player" || request.headers.get("Origin") !== site) return new Response("CM Apps games", { status: 403 });
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: { ...headers, "Access-Control-Allow-Methods": "POST", "Access-Control-Allow-Headers": "Content-Type" } });
    }
    if (request.method !== "POST") return new Response(null, { status: 405, headers });
    try {
      const raw = await request.text();
      if (raw.length > 8192) throw Error("Invalid request.");
      const { token, action, value } = JSON.parse(raw);
      const email = await verify(token);
      return Response.json(await env.PLAYERS.get(env.PLAYERS.idFromName(email)).act(email, action, value), { headers });
    } catch (error) {
      return Response.json({ error: error.message || "Something went wrong.", busy: error.busy }, { headers });
    }
  }
};

const cleanName = value => typeof value === "string" ? value.replace(/[\p{C}\s]+/gu, " ").trim().slice(0, 24) : "";
const isDay = value => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
const whole = (value, max) => Number.isInteger(value) && value >= 0 && value <= max;
const dayBefore = day => new Date(Date.parse(day + "T00:00:00Z") - DAY).toISOString().slice(0, 10);

// The solo games with a best score. Points count up; times and turns count down.
const BESTS = { "2048": "most", snake: "most", blocks: "most", bricks: "most", echo: "most", hangman: "most", solitaire: "least" };
for (const level of ["easy", "medium", "hard"]) for (const game of ["sudoku", "mines", "memory", "search", "picture", "fifteen", "lights"]) BESTS[game + "-" + level] = "least";

// One person's name, scores and open group games.
export class Player extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS player (id INTEGER PRIMARY KEY, data TEXT)");
  }
  read() {
    const row = this.ctx.storage.sql.exec("SELECT data FROM player").toArray()[0];
    return { name: "", best: {}, word: { played: 0, won: 0, streak: 0, longest: 0, counts: [0, 0, 0, 0, 0, 0] }, daily: null, group: {}, rooms: {},
      ...(row && JSON.parse(row.data)) };
  }
  write(player) {
    this.ctx.storage.sql.exec("INSERT OR REPLACE INTO player VALUES (1, ?)", JSON.stringify(player));
    return player;
  }
  act(email, action, value = {}) {
    const player = this.read();
    player.name ||= cleanName(email.split("@")[0]) || "Player";
    if (action === "name") {
      const name = cleanName(value.name);
      if (!name) return { error: "Enter a name of up to 24 characters." };
      player.name = name;
    } else if (action === "best") {
      if (!Object.hasOwn(BESTS, value.game) || !whole(value.score, 1e7) || !value.score) return { error: "Invalid score." };
      const best = player.best[value.game];
      player.best[value.game] = !best ? value.score : Math[BESTS[value.game] === "most" ? "max" : "min"](best, value.score);
    } else if (action === "daily") {
      // The daily word is saved after each guess, so it can be finished on another device.
      const { day, guesses, solved } = value;
      const today = Date.now();
      if (!isDay(day) || Math.abs(Date.parse(day) - today) > 2 * DAY || !Array.isArray(guesses) || !guesses.length || guesses.length > 6 ||
          !guesses.every(word => /^[a-z]{5}$/.test(word))) return { error: "Invalid guesses." };
      const saved = player.daily;
      if (saved?.day > day || (saved?.day === day && (saved.done || saved.guesses.length >= guesses.length))) return player;
      const done = solved === true || guesses.length === 6;
      player.daily = { day, guesses, done };
      if (done) {
        const { word } = player;
        word.played++;
        word.streak = solved === true ? (word.last === dayBefore(day) ? word.streak : 0) + 1 : 0;
        word.longest = Math.max(word.longest, word.streak);
        if (solved === true) {
          word.won++;
          word.counts[guesses.length - 1]++;
          word.last = day;
        }
      }
    } else if (action === "clear") {
      const { name, rooms } = player;
      this.ctx.storage.sql.exec("DELETE FROM player");
      return this.write({ ...this.read(), name, rooms });
    } else if (action !== "get") return { error: "Unknown action." };
    for (const [id, room] of Object.entries(player.rooms)) if (room.at < Date.now() - KEEP) delete player.rooms[id];
    return this.write(player);
  }
  // Rooms call the rest of these.
  nameFor(email) {
    return this.read().name || cleanName(email.split("@")[0]) || "Player";
  }
  room(id, summary) {
    const player = this.read();
    if (summary) player.rooms[id] = summary;
    else delete player.rooms[id];
    // Keeps the newest 20.
    player.rooms = Object.fromEntries(Object.entries(player.rooms).sort((a, b) => b[1].at - a[1].at).slice(0, 20));
    this.write(player);
  }
  played(kind, won) {
    const player = this.read();
    const total = player.group[kind] ||= { played: 0, won: 0 };
    total.played++;
    if (won) total.won++;
    this.write(player);
  }
}

const send = (socket, data) => { try { socket.send(JSON.stringify(data)); } catch { /* It's closing. */ } };

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec("CREATE TABLE IF NOT EXISTS room (id INTEGER PRIMARY KEY, data TEXT)");
    // One row per finished pen stroke, for people who join or reconnect in the middle of a drawing.
    this.sql.exec("CREATE TABLE IF NOT EXISTS strokes (id INTEGER PRIMARY KEY AUTOINCREMENT, data TEXT)");
  }

  read() {
    const row = this.sql.exec("SELECT data FROM room").toArray()[0];
    return row ? JSON.parse(row.data) : null;
  }

  sockets() {
    return this.ctx.getWebSockets().filter(socket => {
      const seat = socket.deserializeAttachment();
      if (seat.until < Date.now()) {
        socket.close(4001, "Check in again");
        return false;
      }
      return seat.email && socket.readyState === 1;
    });
  }

  fetch(request) {
    if (request.headers.get("Upgrade") !== "websocket") return new Response(null, { status: this.read() ? 204 : 404 });
    if (this.ctx.getWebSockets().length >= 40) return new Response(null, { status: 429 });
    const id = new URL(request.url).pathname.split("/")[2];
    const [client, socket] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(socket);
    socket.serializeAttachment({ id, until: Date.now() + 30000 });
    return new Response(null, { status: 101, webSocket: client });
  }

  // Saves the room and shows everyone their own view of it.
  async save(room) {
    const sockets = this.sockets();
    const online = new Set(sockets.map(socket => socket.deserializeAttachment().email));
    for (const player of room.players) player.online = online.has(player.email);
    // Without its host, the next person with an account runs the room.
    if (!room.players.some(player => player.email === room.host && !player.out)) {
      const able = room.players.filter(player => !player.out && !isGuest(player.email));
      const next = able.find(player => player.online) || able[0];
      if (next) room.host = next.email;
    }
    const clear = room.clearDrawing;
    delete room.clearDrawing;
    if (clear) this.sql.exec("DELETE FROM strokes");
    const count = room.phase === "done" && !room.counted;
    if (count) room.counted = true;
    this.sql.exec("INSERT OR REPLACE INTO room VALUES (1, ?)", JSON.stringify(room));
    for (const socket of sockets) {
      if (clear) send(socket, { clear: true });
      this.show(socket, room);
    }
    await this.ctx.storage.setAlarm(room.until || Date.now() + KEEP);
    await this.tell(room, count);
  }

  show(socket, room) {
    const { email } = socket.deserializeAttachment();
    const you = room.players.findIndex(player => player.email === email);
    send(socket, { room: { kind: room.kind, phase: room.phase, you, host: room.host === email, winners: room.winners,
      left: room.until ? Math.max(0, room.until - Date.now()) : 0, game: view(room, you),
      // Emails stay on the server. People see only names.
      guests: !room.noGuests,
      players: room.players.map(({ name, score, online, out, email }) =>
        ({ name, score, online, out: Boolean(out), host: email === room.host, guest: isGuest(email) })) } });
  }

  // Keeps each player's list of open games up to date, and counts a finished game once.
  async tell(room, count) {
    const turn = turnOf(room);
    const names = room.players.filter(player => !player.out).map(player => player.name);
    const summary = room.players.map((player, index) => JSON.stringify([room.kind, room.phase, names, turn === index, Boolean(player.out)]));
    const before = JSON.parse(this.told || "{}");
    this.told = JSON.stringify(Object.fromEntries(room.players.map((player, index) => [player.email, summary[index]])));
    await Promise.allSettled(room.players.map(async (player, index) => {
      if (isGuest(player.email)) return;
      const record = this.env.PLAYERS.get(this.env.PLAYERS.idFromName(player.email));
      if (count) await record.played(room.kind, room.winners.includes(index));
      if (before[player.email] === summary[index]) return;
      await record.room(room.id, player.out ? null : { kind: room.kind, phase: room.phase, names: names.filter(name => name !== player.name),
        turn: turn === index, at: Date.now() });
    }));
  }

  async webSocketMessage(socket, raw) {
    const seat = socket.deserializeAttachment();
    try {
      if (seat.until < Date.now()) return socket.close(4001, "Check in again");
      if (typeof raw !== "string" || raw.length > 16384) throw Error();
      const message = JSON.parse(raw);
      if (message.token || message.guest) return await this.join(socket, seat, message);
      if (!seat.email) throw Error();
      // Nothing may wait between reading the room and saving it, or two moves at once could undo each other.
      const name = message.type === "join" && (seat.name || await this.name(seat.email));
      const room = this.read();
      if (!room) return socket.close(4004, "This game is no longer available");
      const player = room.players.findIndex(({ email }) => email === seat.email);
      const now = Date.now();
      if (message.stroke) return this.draw(socket, room, player, message.stroke);
      let error, gone;
      if (message.type === "move") error = move(room, player, message, now);
      else if (message.type === "start") {
        if (room.host !== seat.email) error = "Only the host can start the game.";
        else if (room.phase === "play") error = "This game is already running.";
        else error = start(room, now);
      } else if (message.type === "join") {
        // Someone who was watching, or who left, takes a free place.
        error = this.seat(room, seat.email, name);
      } else if (message.type === "leave" && player >= 0) {
        gone = seat.email;
        leave(room, player, now);
        // Guests can't start a game, so a room with only guests waiting in it has nothing left to do.
        const here = room.players.filter(({ out }) => !out);
        if (!here.length || (room.phase === "lobby" && here.every(({ email }) => isGuest(email)))) return await this.close();
      } else if (message.type === "remove" && room.host === seat.email && room.players[message.player] && message.player !== player) {
        gone = room.players[message.player].email;
        room.removed.push(gone);
        leave(room, message.player, now);
        for (const other of this.sockets()) {
          if (other.deserializeAttachment().email === gone) other.close(4003, "The host removed you from this game");
        }
      } else if (message.type === "guests" && room.host === seat.email) {
        // Guests who are already here stay.
        room.noGuests = message.allow !== true;
      } else return;
      if (error) return send(socket, { error });
      await this.save(room);
      if (gone && !isGuest(gone)) await this.env.PLAYERS.get(this.env.PLAYERS.idFromName(gone)).room(room.id, null);
    } catch {
      socket.close(4002, "Could not check this move. Reload to try again.");
    }
  }

  async name(email) {
    return this.env.PLAYERS.get(this.env.PLAYERS.idFromName(email)).nameFor(email);
  }

  seat(room, email, name) {
    const existing = room.players.find(player => player.email === email);
    if (existing && !existing.out) return;
    if (room.phase === "play") return "You can join when this game ends.";
    if (room.players.filter(player => !player.out).length >= GAMES[room.kind].max) return "This game is full. You can still watch.";
    // The finished board refers to people by position, so newcomers go at the end.
    if (existing) delete existing.out;
    else room.players.push({ email, name, score: 0 });
  }

  async join(socket, seat, { token, create, guest, name }) {
    let email = guestId(guest);
    if (!email) {
      try { email = await verify(token); }
      catch (error) {
        if (!error.busy) return socket.close(4003, error.message.slice(0, 100));
        // Someone who is playing keeps their time until the next check. Anyone else tries again.
        return seat.email ? undefined : socket.close(4001, "Check in again");
      }
    }
    if (seat.email && seat.email !== email) return socket.close(4003, "Sign in again.");
    if (socket.readyState !== 1) return;
    if (seat.email) return socket.serializeAttachment({ ...seat, until: Date.now() + CHECKED });
    name = isGuest(email) ? cleanName(name) || "Guest" : await this.name(email);
    let room = this.read();
    if (!room) {
      if (isGuest(email) || !Object.hasOwn(GAMES, create)) return socket.close(4004, "This game is no longer available");
      room = { id: seat.id, kind: create, host: email, phase: "lobby", players: [], removed: [], winners: [], until: 0, first: 0, game: null };
    }
    if (room.removed.includes(email)) return socket.close(4003, "The host removed you from this game");
    if (isGuest(email) && room.noGuests && !room.players.some(player => player.email === email)) {
      return socket.close(4005, "The host only lets people with an account join this game");
    }
    socket.serializeAttachment({ ...seat, email, ...(isGuest(email) && { name }), until: Date.now() + CHECKED });
    const player = room.players.find(player => player.email === email);
    if (player) player.name = name;
    // A link takes a place while there is one. Otherwise the person watches, and can join the next game.
    else this.seat(room, email, name);
    for (const { data } of this.sql.exec("SELECT data FROM strokes ORDER BY id").toArray()) socket.send('{"stroke":' + data + "}");
    await this.save(room);
  }

  // A stroke arrives in short pieces, which are passed on straight away, and once more in full to be saved.
  draw(socket, room, player, stroke) {
    if (room.kind !== "draw" || room.phase !== "play" || room.game.step !== "draw" || room.game.drawer !== player) return;
    if (stroke.clear === true) {
      this.sql.exec("DELETE FROM strokes");
      for (const other of this.sockets()) if (other !== socket) send(other, { clear: true });
      return;
    }
    const { points, color, size, whole } = stroke;
    if (!Array.isArray(points) || points.length < 2 || points.length > 2400 || points.length % 2 ||
        !points.every(point => Number.isInteger(point) && point >= -100 && point <= 1100) ||
        !/^#[0-9a-f]{6}$/.test(color) || !Number.isInteger(size) || size < 1 || size > 80) throw Error();
    const data = JSON.stringify({ points, color, size });
    if (whole === true) {
      if (this.sql.exec("SELECT COUNT(*) AS total FROM strokes").one().total < 600) this.sql.exec("INSERT INTO strokes (data) VALUES (?)", data);
      return;
    }
    for (const other of this.sockets()) if (other !== socket) other.send('{"stroke":' + data + "}");
  }

  async alarm() {
    const room = this.read();
    if (!room) return;
    if (room.phase === "play" && room.until) {
      if (room.until > Date.now() + 500) return this.ctx.storage.setAlarm(room.until);
      // A timed game that everyone has left stops here instead of running on.
      if (!this.sockets().length) {
        Object.assign(room, { phase: "lobby", game: null, until: 0 });
        for (const player of room.players) player.score = 0;
      } else timer(room, Date.now());
      return this.save(room);
    }
    await this.close();
  }

  async close() {
    const room = this.read();
    this.sql.exec("DELETE FROM room");
    this.sql.exec("DELETE FROM strokes");
    for (const socket of this.ctx.getWebSockets()) socket.close(4004, "This game has ended");
    await this.ctx.storage.deleteAlarm();
    await Promise.allSettled((room?.players || []).filter(({ email }) => !isGuest(email)).map(({ email }) =>
      this.env.PLAYERS.get(this.env.PLAYERS.idFromName(email)).room(room.id, null)));
  }

  async webSocketClose(socket) {
    const { email } = socket.deserializeAttachment();
    try { socket.close(); } catch { /* Already closed. */ }
    const room = email && this.read();
    if (room) await this.save(room);
  }
  webSocketError(socket) { return this.webSocketClose(socket); }
}
