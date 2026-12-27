// Stores the albums and photos for albums.charlesmaus.com. Each album is one Durable Object that holds its
// settings, photos, guests and likes. Each account has a Library with the list of its albums.
import {DurableObject} from "cloudflare:workers";
import {ALBUM_LIMIT, GUEST_LIMIT, PERSON_BYTES, PHOTO_LIMIT, Problem, TOTAL_BYTES, albumId, cleanAlbum, cleanPhoto,
  guestKey, isKey, line, newKey, parse} from "./model.js";

const DAY = 86400000;
// One row can hold 2 MB. Photos from the album page are about 400 KB.
const IMAGE_LIMIT = 1600000;
const SMALL_LIMIT = 120000;
const SMALL_BATCH = 24;
const GUESTS_LIMIT = 1000;
const WATCHERS_LIMIT = 500;
const albumFor = (env, id) => env.ALBUMS.get(env.ALBUMS.idFromName(albumId(id)));
const libraryFor = (env, email) => env.LIBRARIES.get(env.LIBRARIES.idFromName(email));
// Counts what everyone uses. No email address is just this word.
const totals = env => libraryFor(env, "total");

async function sessionApi(env, body, wait = 15000) {
  const response = await fetch(env.SESSION_API, {method: "POST", headers: {"Content-Type": "text/plain"},
    body: JSON.stringify({app: "albums", ...body}), signal: AbortSignal.timeout(wait)});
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
  async create(env, email, value) {
    const album = cleanAlbum(value.album), id = newKey(12);
    if (!await libraryFor(env, email).add(id)) throw new Problem("You can keep up to " + ALBUM_LIMIT + " albums. Delete one first.");
    return albumFor(env, id).create(id, email, album);
  },
  get: (env, email, value) => albumFor(env, value.id).get(email),
  save: (env, email, value) => albumFor(env, value.id).save(email, value.revision, cleanAlbum(value.album)),
  open: (env, email, value) => albumFor(env, value.id).setOpen(email, value.open === true),
  link: (env, email, value) => albumFor(env, value.id).newLink(email),
  cover: (env, email, value) => albumFor(env, value.id).setCover(email, value.photo),
  photos: (env, email, value) => albumFor(env, value.id).photos(email),
  approve: (env, email, value) => albumFor(env, value.id).approve(email, value.photos),
  remove: (env, email, value) => albumFor(env, value.id).remove(email, value.photos),
  async delete(env, email, value) {
    const result = await albumFor(env, value.id).erase(email);
    if (!result.problem) await libraryFor(env, email).remove(email, value.id);
    return result;
  }
};
// What works with only a link.
const open = {
  album: (env, {id, key}, value, phone) => albumFor(env, id).visit(key, guestKey(value.guest), phone),
  name: (env, {id, key}, value, phone) => albumFor(env, id).rename(key, guestKey(value.guest), line(value.name, 40, "Your name"), phone),
  like: (env, {id, key}, value, phone) => albumFor(env, id).like(key, guestKey(value.guest), value.photo, value.like === true, phone),
  "remove-mine": (env, {id, key}, value, phone) => albumFor(env, id).removeMine(key, guestKey(value.guest), value.photo, phone)
};

async function upload(request, env) {
  if (Number(request.headers.get("Content-Length")) > IMAGE_LIMIT + SMALL_LIMIT + 10000) throw new Problem("That photo is too large.");
  const form = await request.formData().catch(() => { throw new Problem("Invalid request."); });
  const {id, key} = parse(form.get("code")), photo = form.get("photo"), name = line(form.get("name"), 40, "Your name");
  if (!isKey(photo)) throw new Problem("Invalid request.");
  if (!name) throw new Problem("Add your name first.");
  const bytes = async (field, limit) => {
    const file = form.get(field);
    if (!file || typeof file === "string" || file.size > limit) throw new Problem("That photo is too large.");
    const data = await file.arrayBuffer(), start = new Uint8Array(data, 0, Math.min(3, data.byteLength));
    if (start[0] !== 0xff || start[1] !== 0xd8 || start[2] !== 0xff) throw new Problem("That isn’t a photo.");
    return data;
  };
  return albumFor(env, id).add(key, guestKey(form.get("guest")), name, photo, cleanPhoto(Object.fromEntries(["width", "height", "taken"].map(field => [field, form.get(field)]))),
    await bytes("image", IMAGE_LIMIT), await bytes("small", SMALL_LIMIT), form.get("phone") === "true", request.headers.get("CF-Connecting-IP"));
}

export default {
  async fetch(request, env) {
    // Photos are fetched by the site's own pages, so nothing here opens or embeds elsewhere.
    if (request.headers.get("Origin") !== env.SITE) return new Response("CM Shared album", {status: request.method === "GET" ? 200 : 403});
    const headers = {"Access-Control-Allow-Origin": env.SITE, Vary: "Origin", "Cache-Control": "no-store"};
    if (request.method === "OPTIONS") {
      return new Response(null, {status: 204, headers: {...headers, "Access-Control-Allow-Methods": "GET, POST",
        "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Max-Age": "86400"}});
    }
    if (!["GET", "POST"].includes(request.method)) return new Response(null, {status: 405, headers});
    const url = new URL(request.url);
    let result;
    try {
      if (request.method === "GET") {
        const [, code, photo] = url.pathname.split("/"), {id, key} = parse(code), phone = url.searchParams.has("phone");
        if (photo === "live") {
          if (request.headers.get("Upgrade") !== "websocket") throw new Problem("Invalid request.");
          return albumFor(env, id).fetch(request);
        }
        const small = photo === "small";
        result = small ? await albumFor(env, id).smalls(key, (url.searchParams.get("photos") || "").split(","), phone)
          : await albumFor(env, id).picture(key, photo, phone);
        if (result instanceof ArrayBuffer) {
          return new Response(result, {headers: {...headers, "Content-Type": small ? "application/octet-stream" : "image/jpeg",
            "X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=3600"}});
        }
      } else if (url.pathname === "/upload") result = await upload(request, env);
      else {
        const raw = await request.text();
        if (raw.length > 100000) throw new Problem("That is too long to save.");
        let body;
        try { body = JSON.parse(raw); } catch { throw new Problem("Invalid request."); }
        const {action, token, value, phone} = body || {};
        if (!value || typeof value !== "object") throw new Problem("Invalid request.");
        if (Object.hasOwn(open, action)) result = await open[action](env, parse(value.code), value, phone === true);
        else if (Object.hasOwn(owned, action)) result = await owned[action](env, await account(env, token, phone === true), value);
        else throw new Problem("Invalid request.");
      }
      // Problems inside a Durable Object come back as values, because errors lose their details on the way.
      if (result.problem) throw new Problem(result.problem, result.more);
    } catch (error) {
      if (!(error instanceof Problem)) console.error(error.message);
      result = {...error.more, error: error instanceof Problem ? error.message : "Shared album is unavailable right now. Try again in a minute.",
        ...(!(error instanceof Problem) && {retry: true})};
    }
    return Response.json(result, {headers, status: request.method === "GET" ? 404 : 200});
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
const gone = "This album isn’t available. Check the link with the person who shared it.";
// Everything about a photo except its pictures. The pictures come last in the table, so lists never read them.
const FIELDS = "id, person, at, taken, width, height, shown, (SELECT COUNT(*) FROM likes WHERE photo=photos.id) AS likes";

export class Album extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.kv = ctx.storage.kv;
    this.senders = new Map();
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }
  // The saved album: {id, owner, revision, updated, open, album, cover, key, host}.
  mine(email) {
    const saved = this.kv.get("saved");
    if (!saved || saved.owner !== email) throw new Problem("This album isn’t available.");
    return saved;
  }
  used() { return this.sql.exec("SELECT COUNT(*) AS count, TOTAL(size) AS bytes, COUNT(*) - TOTAL(shown) AS waiting FROM photos").one(); }
  details({id, revision, open, album, cover, key, host}) {
    return {id, revision, open, album, cover, code: id + "-" + key, live: id + "-" + host, ...this.used()};
  }
  create(id, email, album) {
    this.sql.exec(`CREATE TABLE guests (person INTEGER PRIMARY KEY, guest TEXT UNIQUE, name TEXT);
      CREATE TABLE photos (id TEXT PRIMARY KEY, person INTEGER, at INTEGER, taken INTEGER, width INTEGER, height INTEGER,
        shown INTEGER, size INTEGER, small BLOB, image BLOB);
      CREATE TABLE likes (photo TEXT, person INTEGER, PRIMARY KEY (photo, person)) WITHOUT ROWID`);
    const saved = {id, owner: email, revision: newKey(10), updated: Date.now(), open: true, album, cover: "", key: newKey(10), host: newKey(10)};
    this.kv.put("saved", saved);
    return this.details(saved);
  }
  change(email, values) {
    const saved = {...this.mine(email), ...values, updated: Date.now()};
    this.kv.put("saved", saved);
    this.tell({album: this.face(saved)});
    return this.details(saved);
  }
  // What guests see of the settings.
  face({album: {title, date, note, theme, approve}, open, cover}) { return {title, date, note, theme, approve, open, cover}; }
  get(email) { return caught(() => this.details(this.mine(email))); }
  save(email, revision, album) {
    return caught(() => {
      if (this.mine(email).revision !== revision) throw new Problem("This album changed somewhere else. Reload it before saving.");
      return this.change(email, {album, revision: newKey(10)});
    });
  }
  setOpen(email, open) { return caught(() => this.change(email, {open})); }
  setCover(email, photo) {
    return caught(() => {
      this.mine(email);
      if (photo && !(isKey(photo) && this.sql.exec("SELECT 1 FROM photos WHERE id=? AND shown=1", photo).toArray().length)) throw new Problem("Choose a photo that is in the album.");
      return this.change(email, {cover: photo || ""});
    });
  }
  // Turns off the old link for everyone, including pages that are open now.
  newLink(email) {
    return caught(() => {
      const details = this.change(email, {key: newKey(10)});
      this.hangUp("guest");
      return details;
    });
  }
  summary(email) {
    const saved = this.kv.get("saved");
    if (saved?.owner !== email) return null;
    const {id, key, album, open, updated} = saved;
    const cover = saved.cover || this.sql.exec("SELECT id FROM photos WHERE shown=1 ORDER BY at LIMIT 1").toArray()[0]?.id || "";
    return {id, code: id + "-" + key, title: album.title, date: album.date, theme: album.theme, open, updated, cover, ...this.used()};
  }
  people() { return Object.fromEntries(this.sql.exec("SELECT person, name FROM guests WHERE person IN (SELECT person FROM photos)").toArray().map(row => [row.person, row.name])); }
  photos(email) {
    return caught(() => {
      this.mine(email);
      return {photos: this.sql.exec("SELECT " + FIELDS + " FROM photos ORDER BY at DESC, id").toArray(), people: this.people()};
    });
  }
  some(photos) {
    if (!Array.isArray(photos) || photos.length > PHOTO_LIMIT || !photos.every(isKey)) throw new Problem("Choose a photo.");
    return photos;
  }
  approve(email, photos) {
    return caught(() => {
      this.mine(email);
      for (const id of this.some(photos)) {
        if (this.sql.exec("UPDATE photos SET shown=1 WHERE id=? AND shown=0", id).rowsWritten) this.announce(id);
      }
      return this.used();
    });
  }
  remove(email, photos) {
    return caught(async () => {
      this.mine(email);
      await this.drop(this.some(photos));
      return this.used();
    });
  }
  async drop(photos) {
    const saved = this.kv.get("saved");
    for (const id of photos) {
      this.sql.exec("DELETE FROM photos WHERE id=?", id);
      this.sql.exec("DELETE FROM likes WHERE photo=?", id);
      this.tell({gone: id});
    }
    if (photos.includes(saved.cover)) this.change(saved.owner, {cover: ""});
    await libraryFor(this.env, saved.owner).use(saved.owner, saved.id, this.used().bytes);
  }
  erase(email) {
    return caught(async () => {
      if (this.kv.get("saved")) this.mine(email);
      await this.ctx.storage.deleteAll();
      this.hangUp();
      return {};
    });
  }

  // Shared album being turned off, or the owner losing their access, also stops the album's link.
  async available(phone, key) {
    const saved = this.kv.get("saved");
    if (!saved || saved.key !== key) throw new Problem(gone);
    const stopped = await libraryFor(this.env, saved.owner).stopped(phone);
    if (stopped) throw new Problem(stopped, {turnedOff: true});
    // It may have been deleted, or its link replaced, during that check.
    const now = this.kv.get("saved");
    if (now?.key !== key) throw new Problem(gone);
    return now;
  }
  guest(key) { return this.sql.exec("SELECT person, name FROM guests WHERE guest=?", key).toArray()[0]; }
  join(key, name) {
    const known = this.guest(key);
    if (known) return known;
    if (this.sql.exec("SELECT COUNT(*) AS n FROM guests").one().n >= GUESTS_LIMIT) throw new Problem("This album has too many guests.");
    return this.sql.exec("INSERT INTO guests (guest, name) VALUES (?,?) RETURNING person, name", key, name).one();
  }
  visit(key, guest, phone) {
    return caught(async () => {
      const saved = await this.available(phone, key), me = this.guest(guest);
      return {album: this.face(saved), me: me?.person || 0,
        // A photo that is waiting for the host shows only to the guest who added it.
        photos: this.sql.exec("SELECT " + FIELDS + " FROM photos WHERE shown=1 OR person=? ORDER BY at DESC, id", me?.person || 0).toArray(),
        people: this.people(),
        liked: me ? this.sql.exec("SELECT photo FROM likes WHERE person=?", me.person).toArray().map(row => row.photo) : []};
    });
  }
  rename(key, guest, name, phone) {
    return caught(async () => {
      await this.available(phone, key);
      if (!name) throw new Problem("Add your name first.");
      const {person} = this.guest(guest) || {};
      if (person) {
        this.sql.exec("UPDATE guests SET name=? WHERE person=?", name, person);
        this.tell({person, name});
      }
      return {name};
    });
  }
  like(key, guest, photo, like, phone) {
    return caught(async () => {
      await this.available(phone, key);
      if (!isKey(photo) || !this.sql.exec("SELECT 1 FROM photos WHERE id=? AND shown=1", photo).toArray().length) throw new Problem("This photo was removed.");
      const {person} = this.join(guest, "Guest");
      this.sql.exec(like ? "INSERT OR IGNORE INTO likes VALUES (?,?)" : "DELETE FROM likes WHERE photo=? AND person=?", photo, person);
      const {likes} = this.sql.exec("SELECT COUNT(*) AS likes FROM likes WHERE photo=?", photo).one();
      this.tell({liked: photo, likes});
      return {likes};
    });
  }
  removeMine(key, guest, photo, phone) {
    return caught(async () => {
      await this.available(phone, key);
      const {person} = this.guest(guest) || {};
      if (!person || !isKey(photo)) throw new Problem("You can only remove photos you added on this device.");
      const [row] = this.sql.exec("SELECT person FROM photos WHERE id=?", photo).toArray();
      if (row && row.person !== person) throw new Problem("You can only remove photos you added on this device.");
      if (row) await this.drop([photo]);
      return {};
    });
  }
  add(key, guest, name, id, {width, height, taken}, image, small, phone, address) {
    return caught(async () => {
      const saved = await this.available(phone, key);
      const known = this.guest(guest);
      // A photo sent twice, such as after a lost connection, is kept once.
      const [again] = this.sql.exec("SELECT person, shown FROM photos WHERE id=?", id).toArray();
      if (again) return {photo: again.person === known?.person ? this.row(id) : undefined};
      if (!saved.open) throw new Problem("This album is closed to new photos.", {closed: true});
      this.pace(address);
      const size = image.byteLength + small.byteLength, {count, bytes} = this.used();
      if (count >= PHOTO_LIMIT) throw new Problem("This album is full. It holds " + PHOTO_LIMIT + " photos.", {full: true});
      if (known && this.sql.exec("SELECT COUNT(*) AS n FROM photos WHERE person=?", known.person).one().n >= GUEST_LIMIT) {
        throw new Problem("You’ve added " + GUEST_LIMIT + " photos, which is the most for one person.", {full: true});
      }
      const room = await libraryFor(this.env, saved.owner).use(saved.owner, saved.id, bytes + size, size);
      if (!room) throw new Problem("This album is out of space. Ask the host to make room.", {full: true});
      const now = this.kv.get("saved");
      if (now?.key !== key) throw new Problem(gone);
      const {person, name: before} = this.join(guest, name);
      if (before !== name) {
        this.sql.exec("UPDATE guests SET name=? WHERE person=?", name, person);
        this.tell({person, name});
      }
      this.sql.exec("INSERT OR IGNORE INTO photos VALUES (?,?,?,?,?,?,?,?,?,?)", id, person, Date.now(), taken, width, height,
        now.album.approve ? 0 : 1, size, small, image);
      this.announce(id);
      return {photo: this.row(id)};
    });
  }
  row(id) { return this.sql.exec("SELECT " + FIELDS + " FROM photos WHERE id=?", id).one(); }
  // Several previews in one reply, each after its length in 4 bytes. A full album would otherwise be 600 requests.
  smalls(key, photos, phone) {
    return caught(async () => {
      if (photos.length > SMALL_BATCH || !photos.every(isKey)) throw new Problem("Invalid request.");
      await this.available(phone, key);
      const found = photos.map(id => this.sql.exec("SELECT small FROM photos WHERE id=?", id).toArray()[0]?.small || new ArrayBuffer(0));
      const result = new Uint8Array(found.reduce((sum, data) => sum + 4 + data.byteLength, 0)), view = new DataView(result.buffer);
      let at = 0;
      for (const data of found) {
        view.setUint32(at, data.byteLength);
        result.set(new Uint8Array(data), at + 4);
        at += 4 + data.byteLength;
      }
      return result.buffer;
    });
  }
  picture(key, photo, phone) {
    return caught(async () => {
      await this.available(phone, key);
      const row = isKey(photo) && this.sql.exec("SELECT image FROM photos WHERE id=?", photo).toArray()[0];
      if (!row) throw new Problem("This photo was removed.");
      return row.image;
    });
  }

  // Open pages keep a connection, so new photos show at once without asking again and again.
  async fetch(request) {
    const url = new URL(request.url), {key} = parse(url.pathname.split("/")[1]);
    const saved = this.kv.get("saved"), host = saved?.host === key;
    const allowed = host || await caught(() => this.available(url.searchParams.has("phone"), key));
    if (allowed.problem) return new Response(null, {status: 404});
    if (this.ctx.getWebSockets().length >= WATCHERS_LIMIT) return new Response(null, {status: 503});
    const {0: page, 1: server} = new WebSocketPair();
    this.ctx.acceptWebSocket(server, [host ? "host" : "guest"]);
    // Lets the page notice that something changed between loading its photos and connecting.
    server.send(JSON.stringify({now: this.state(host)}));
    return new Response(null, {status: 101, webSocket: page});
  }
  // How many photos there are and when the newest came. Pages count their own photos the same way.
  state(host) {
    const {count, last} = this.sql.exec("SELECT COUNT(*) AS count, MAX(at) AS last FROM photos WHERE shown>=?", host ? 0 : 1).one();
    return count + "-" + (last || 0);
  }
  webSocketMessage() {}
  webSocketClose(socket) { try { socket.close(); } catch { /* Already closed. */ } }
  tell(news, tag) {
    const text = JSON.stringify(news);
    for (const socket of this.ctx.getWebSockets(tag)) try { socket.send(text); } catch { /* It is closing. */ }
  }
  // Tells pages first, because the close itself can take a while to reach them.
  hangUp(tag) {
    this.tell({ended: true}, tag);
    for (const socket of this.ctx.getWebSockets(tag)) try { socket.close(4000, "changed"); } catch { /* It is closing. */ }
  }
  // A photo that is waiting for the host is only announced to the host.
  announce(id) {
    const photo = this.row(id), {name} = this.sql.exec("SELECT name FROM guests WHERE person=?", photo.person).one();
    this.tell({photo, name}, photo.shown ? undefined : "host");
  }
  // Slows down floods. Everyone at an event can share one address, so this is generous. Kept in memory only.
  pace(address = "") {
    const now = Date.now();
    if (this.senders.size > 1000) this.senders.clear();
    let sender = this.senders.get(address);
    if (!sender || sender.until < now) this.senders.set(address, sender = {count: 0, until: now + 600000});
    if (++sender.count > 400) throw new Problem("Lots of photos are arriving at once. Yours will be sent in a few minutes.", {retry: true});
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
  // In a person's library each row is an album. In the totals each row is a person.
  setup() { this.sql.exec("CREATE TABLE IF NOT EXISTS used (id TEXT PRIMARY KEY, bytes INTEGER)"); }
  // The grant lets this service ask whether the owner may still use Shared album while they are signed out.
  async seen(grant) {
    this.kv.put("grant", grant);
    this.checks.clear();
    if (await this.ctx.storage.getAlarm() === null) await this.ctx.storage.setAlarm(Date.now() + DAY);
  }
  ids() { return this.sql.exec("SELECT id FROM used").toArray().map(row => row.id); }
  bytes() { return this.sql.exec("SELECT TOTAL(bytes) AS n FROM used").one().n; }
  async list(email) {
    const albums = await Promise.all(this.ids().map(id => albumFor(this.env, id).summary(email)));
    return {albums: albums.filter(Boolean), bytes: this.bytes(), room: PERSON_BYTES};
  }
  add(id) {
    if (this.ids().length >= ALBUM_LIMIT) return false;
    this.sql.exec("INSERT INTO used VALUES (?, 0)", id);
    return true;
  }
  // Records how much an album holds. "more" is how much of that is new, and asks whether it still fits.
  async use(email, id, bytes, more = 0) {
    const before = this.sql.exec("SELECT bytes FROM used WHERE id=?", id).toArray()[0];
    if (!before || more && this.bytes() + more > PERSON_BYTES) return false;
    this.sql.exec("UPDATE used SET bytes=? WHERE id=?", bytes, id);
    if (await totals(this.env).count(email, this.bytes(), more)) return true;
    this.sql.exec("UPDATE used SET bytes=? WHERE id=?", before.bytes, id);
    return false;
  }
  count(email, bytes, more) {
    const others = this.sql.exec("SELECT TOTAL(bytes) AS n FROM used WHERE id<>?", email).one().n;
    if (more && others + bytes > TOTAL_BYTES) return false;
    this.sql.exec("INSERT INTO used VALUES (?1, ?2) ON CONFLICT (id) DO UPDATE SET bytes=?2", email, bytes);
    return true;
  }
  forget(email) { this.sql.exec("DELETE FROM used WHERE id=?", email); }
  async remove(email, id) {
    this.sql.exec("DELETE FROM used WHERE id=?", id);
    await totals(this.env).count(email, this.bytes(), 0);
  }

  // The reason people can't open this owner's albums, or "".
  async stopped(phone) {
    const saved = this.checks.get(phone);
    if (saved?.until > Date.now()) return saved.reason;
    let reason = "";
    // The event matters more than this check, so carry on when Apps Script doesn't reply.
    try { reason = (await sessionApi(this.env, {action: "albums-open", token: this.kv.get("grant"), phone}, 5000)).error || ""; }
    catch (error) { console.error(error.message); }
    this.checks.set(phone, {reason, until: Date.now() + 60000});
    return reason;
  }
  // Checks once a day whether an administrator deleted this account, and erases its albums if so.
  async alarm() {
    const ids = this.ids();
    if (!ids.length) return;
    const {gone, email} = await sessionApi(this.env, {action: "albums-open", token: this.kv.get("grant"), value: {check: true}}).catch(() => ({}));
    if (gone) {
      for (const id of ids) await albumFor(this.env, id).erase(email);
      await totals(this.env).forget(email);
      await this.ctx.storage.deleteAll();
      this.setup();
    } else await this.ctx.storage.setAlarm(Date.now() + DAY);
  }
}
