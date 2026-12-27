// Public podcasts made in the Podcast app, at listen.charlesmaus.com. This is a separate address from
// every signed-in app, and its pages run no scripts, so a page can't reach anyone's sign-in.
import {DurableObject} from "cloudflare:workers";
import {cleanEpisode, cleanShow, drawEpisode, drawFeed, drawShow, drawStyles, escapeHtml, LIMITS, SLUG, TYPES} from "../podcast-pages/show.js";

const EDITOR = "https://podcast.charlesmaus.com";
const RESERVED = ["api", "upload", "audio", "cover", "robots", "favicon", "admin", "login", "signin", "account", "www"];
const DAY = 86400000, COVER_SIZE = 1000000;
// Every app on this Cloudflare account shares 5 GB of storage, so podcasts stop well before that.
const EVERYONE = 3e9;
// The app sends a sound in parts, and each part is stored in rows of this size.
const PART = 4000000, ROW = 1000000;
// Programs that open links by themselves, such as link previews in messages. They don't count as plays.
const ROBOTS = /bot\b|crawl|spider|preview|facebookexternalhit|whatsapp|slurp/i;
// Episode addresses leave out look-alikes, and vowels so they don't spell words.
const LETTERS = "bcdghjkmnpqrstvwxyz23456789";
const dayOf = time => new Intl.DateTimeFormat("en-CA", {timeZone: "America/Denver", year: "numeric", month: "2-digit", day: "2-digit"}).format(time);
const directory = env => env.DIRECTORY.get(env.DIRECTORY.idFromName("directory"));
const soundFor = (env, id) => env.SOUNDS.get(env.SOUNDS.idFromName(id));

function html(title, body, {status = 200, head = "", color = "gray", index = false} = {}) {
  const nonce = crypto.randomUUID();
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title>${head}<style nonce="${nonce}">${drawStyles({color})}</style></head><body>${body}</body></html>`, {status, headers: {
    "Content-Type": "text/html;charset=UTF-8", "Cache-Control": "no-cache",
    "Content-Security-Policy": `default-src 'none'; style-src 'nonce-${nonce}'; img-src 'self'; media-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'`,
    "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff", "Cross-Origin-Opener-Policy": "same-origin",
    ...(index ? {} : {"X-Robots-Tag": "noindex"})
  }});
}
const missing = () => html("Podcast not available", "<main><h1>This podcast isn’t available</h1><p>It may have been taken down, or the link may be wrong.</p></main>", {status: 404});
const coverPath = show => show.cover && "/cover/" + show.cover + ".jpg";

function page(origin, slug, {show, episodes}, episode) {
  const title = episode ? episode.title + " | " + show.title : show.title, about = (episode ? episode.notes : show.description).slice(0, 200);
  const meta = (property, content) => content ? `<meta property="${property}" content="${escapeHtml(content)}">` : "";
  const head = `<link rel="alternate" type="application/rss+xml" title="${escapeHtml(show.title)}" href="/${slug}/feed.xml">` + (about ? `<meta name="description" content="${escapeHtml(about)}">` : "") +
    meta("og:title", title) + meta("og:description", about) + meta("og:type", "website") + meta("og:url", origin + "/" + slug + (episode ? "/" + episode.id : "")) + meta("og:image", show.cover && origin + coverPath(show));
  const options = {cover: coverPath(show), address: path => path, slug};
  return html(title, (episode ? drawEpisode(show, episode, options) : drawShow(show, episodes, options)) + '<p class="made">Made with CM Apps Podcast</p>', {head, color: show.color, index: show.listed});
}

async function audio(request, env, id, url) {
  const range = request.headers.get("Range"), agent = request.headers.get("User-Agent") || "";
  // Players ask for pieces. Only a request from the start of the sound counts, and Safari first asks for two bytes.
  const starts = request.method === "GET" && (!range || /^bytes=0-(?!1$)/.test(range)) && !ROBOTS.test(agent);
  const found = await directory(env).sound(id, url.searchParams.get("pass"), starts && (request.headers.get("CF-Connecting-IP") || "") + " " + agent);
  if (!found) return new Response("Not found", {status: 404});
  const headers = {"Content-Type": found.type === "audio/x-m4a" ? "audio/mp4" : found.type, "Accept-Ranges": "bytes", "Cache-Control": "no-store", "Last-Modified": new Date(found.added).toUTCString(),
    "Content-Security-Policy": "default-src 'none'", "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex", "Access-Control-Allow-Origin": "*"};
  if (url.searchParams.has("download")) headers["Content-Disposition"] = "attachment; filename*=UTF-8''" + encodeURIComponent(found.title.replace(/[\\/:*?"<>|]+/g, " ").trim() || "Episode").replaceAll("'", "%27") + "." + TYPES[found.type];
  let first = 0, last = found.size - 1, status = 200;
  // Anything but one plain range gets the whole sound, which the standard allows.
  const wanted = /^bytes=(\d*)-(\d*)$/.exec(range || "");
  if (wanted && (wanted[1] || wanted[2])) {
    first = wanted[1] ? Number(wanted[1]) : Math.max(0, found.size - Number(wanted[2]));
    if (wanted[1] && wanted[2]) last = Math.min(last, Number(wanted[2]));
    if (first > last) return new Response(null, {status: 416, headers: {...headers, "Content-Range": "bytes */" + found.size}});
    status = 206;
    headers["Content-Range"] = `bytes ${first}-${last}/${found.size}`;
  }
  headers["Content-Length"] = String(last - first + 1);
  if (request.method === "HEAD") return new Response(null, {status, headers});
  const reply = await soundFor(env, id).fetch(`https://sound/?first=${first}&last=${last}`);
  if (!reply.ok) throw Error("Sound " + id + " could not be read");
  // Podcast apps need the size, and only this kind of stream sends it.
  const {readable, writable} = new FixedLengthStream(last - first + 1);
  // Listeners who leave early end the stream, which isn't a problem.
  reply.body.pipeTo(writable).catch(() => {});
  return new Response(readable, {status, headers});
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url), {pathname, origin} = url;
    try {
      if (pathname === "/api" || pathname.startsWith("/upload/")) return await fromEditor(request, env, pathname);
      if (!["GET", "HEAD"].includes(request.method)) return new Response(null, {status: 405, headers: {Allow: "GET, HEAD"}});
      if (pathname === "/robots.txt") return new Response("User-agent: *\nAllow: /\nDisallow: /api\nDisallow: /upload/\n");
      const sound = /^\/audio\/([a-f0-9-]{36})\.(mp3|m4a)$/.exec(pathname);
      if (sound) return await audio(request, env, sound[1], url);
      const cover = /^\/cover\/([a-f0-9-]{36})\.jpg$/.exec(pathname);
      if (cover) {
        const found = await directory(env).cover(cover[1]);
        return found ? new Response(found.data, {headers: {"Content-Type": "image/jpeg", "Cache-Control": "public, max-age=300", "Last-Modified": new Date(found.added).toUTCString(),
          "Content-Security-Policy": "default-src 'none'", "X-Content-Type-Options": "nosniff"}}) : new Response("Not found", {status: 404});
      }
      const [, slug, rest] = /^\/([^/]+)(?:\/([^/]+))?\/?$/.exec(pathname.toLowerCase()) || [];
      const found = SLUG.test(slug || "") && await directory(env).read(slug);
      if (!found) return missing();
      if (!rest) return page(origin, slug, found);
      if (rest === "feed.xml") return new Response(drawFeed(origin, slug, found.show, coverPath(found.show), found.episodes), {headers: {"Content-Type": "application/rss+xml;charset=UTF-8",
        "Cache-Control": "public, max-age=300", "Content-Security-Policy": "default-src 'none'", "X-Content-Type-Options": "nosniff", "Access-Control-Allow-Origin": "*", ...(found.show.listed ? {} : {"X-Robots-Tag": "noindex"})}});
      const episode = found.episodes.find(({id}) => id === rest);
      return episode ? page(origin, slug, found, episode) : missing();
    } catch (error) {
      console.error(pathname, error.message);
      return new Response("This podcast is unavailable right now. Try again in a minute.", {status: 500});
    }
  }
};

async function fromEditor(request, env, pathname) {
  if (request.headers.get("Origin") !== EDITOR) return new Response(null, {status: 403});
  const headers = {"Access-Control-Allow-Origin": EDITOR, Vary: "Origin", "Cache-Control": "no-store"};
  if (request.method === "OPTIONS") return new Response(null, {status: 204, headers: {...headers,
    "Access-Control-Allow-Methods": "POST", "Access-Control-Allow-Headers": "Content-Type, Authorization", "Access-Control-Max-Age": "86400"}});
  if (request.method !== "POST") return new Response(null, {status: 405, headers});
  const part = /^\/upload\/([a-f0-9-]{36})\/(\d{1,3})$/.exec(pathname);
  if (!part && (pathname !== "/api" || request.headers.get("Content-Type") !== "application/json")) return new Response(null, {status: 405, headers});
  // Covers arrive as base64, which is a third longer.
  if (Number(request.headers.get("Content-Length")) > (part ? PART : COVER_SIZE * 1.4)) return Response.json({error: "This is too large to save."}, {headers});
  let reply;
  try {
    if (part) {
      const bytes = await request.arrayBuffer(), number = Number(part[2]);
      reply = await directory(env).mayAdd(request.headers.get("Authorization") || "", part[1], number, bytes.byteLength);
      if (!reply.error) await soundFor(env, part[1]).put(number, bytes);
    } else {
      const raw = await request.text();
      if (raw.length > COVER_SIZE * 1.4) return Response.json({error: "This is too large to save."}, {headers});
      const {token, action, value} = JSON.parse(raw);
      reply = await directory(env).edit(token, action, value ?? {});
    }
  } catch (error) {
    console.error(pathname, error.message);
    reply = {error: "Podcast is unavailable right now. Try again in a minute."};
  }
  return Response.json(reply, {headers});
}

// One sound. Each has its own storage, so a popular episode doesn't slow down anything else.
export class Sound extends DurableObject {
  put(part, bytes) {
    const {sql} = this.ctx.storage;
    this.ctx.storage.transactionSync(() => {
      sql.exec("CREATE TABLE IF NOT EXISTS rows (n INTEGER PRIMARY KEY, data BLOB NOT NULL)");
      for (let at = 0, n = part * PART / ROW; at < bytes.byteLength; at += ROW) sql.exec("INSERT OR REPLACE INTO rows VALUES (?,?)", n++, bytes.slice(at, at + ROW));
    });
  }
  // How much has arrived without a gap, and what kind of sound it is by its first bytes.
  check() {
    const {sql} = this.ctx.storage;
    if (!sql.exec("SELECT name FROM sqlite_master WHERE name='rows'").toArray().length) return {size: 0};
    const {size, count, last} = sql.exec("SELECT ifnull(sum(length(data)), 0) AS size, count(*) AS count, max(n) AS last FROM rows").one();
    if (!count || last !== count - 1) return {size: 0};
    const start = new Uint8Array(sql.exec("SELECT substr(data, 1, 12) AS start FROM rows WHERE n=0").one().start), text = String.fromCharCode(...start);
    const mp3 = text.startsWith("ID3") || start[0] === 255 && (start[1] & 0xe6) === 0xe2 && start[1] !== 0xff;
    return {size, type: mp3 ? "audio/mpeg" : text.slice(4, 8) === "ftyp" ? "audio/x-m4a" : null};
  }
  async erase() { await this.ctx.storage.deleteAll(); }
  // Reads one row at a time, only as fast as the listener takes it.
  fetch(request) {
    const {searchParams} = new URL(request.url), last = Number(searchParams.get("last"));
    let at = Number(searchParams.get("first"));
    const {sql} = this.ctx.storage;
    return new Response(new ReadableStream({
      type: "bytes",
      pull(controller) {
        const n = Math.floor(at / ROW), end = Math.min(last, (n + 1) * ROW - 1);
        const [row] = sql.exec("SELECT substr(data, ?, ?) AS piece FROM rows WHERE n=?", at - n * ROW + 1, end - at + 1, n).toArray();
        if (row?.piece?.byteLength !== end - at + 1) return controller.error(Error("A piece of this sound is missing"));
        controller.enqueue(new Uint8Array(row.piece));
        at = end + 1;
        if (at > last) controller.close();
      }
    }, {highWaterMark: 0}));
  }
}

// A message that is safe to show the person.
class Refusal extends Error {}
const refuse = message => { throw new Refusal(message); };
const clean = (check, value) => { try { return check(value); } catch (error) { refuse(error.message); } };
const text = new TextEncoder();
const hex = bytes => Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
const megabytes = bytes => Math.round(bytes / 1e6) + " MB";

// Every podcast and episode, but not the sounds themselves.
export class Directory extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS shows (id TEXT PRIMARY KEY, owner TEXT NOT NULL, slug TEXT UNIQUE, about TEXT NOT NULL, cover TEXT, live INTEGER NOT NULL DEFAULT 0, blocked INTEGER NOT NULL DEFAULT 0, updated INTEGER NOT NULL, published INTEGER);
      CREATE INDEX IF NOT EXISTS owners ON shows (owner);
      CREATE TABLE IF NOT EXISTS covers (id TEXT PRIMARY KEY, show TEXT NOT NULL, data BLOB NOT NULL, added INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS episodes (id TEXT PRIMARY KEY, show TEXT NOT NULL, title TEXT NOT NULL, notes TEXT NOT NULL, sound TEXT, live INTEGER NOT NULL DEFAULT 0, published INTEGER, added INTEGER NOT NULL, plays INTEGER NOT NULL DEFAULT 0);
      CREATE INDEX IF NOT EXISTS lists ON episodes (show);
      CREATE TABLE IF NOT EXISTS sounds (id TEXT PRIMARY KEY, episode TEXT NOT NULL, owner TEXT NOT NULL, size INTEGER NOT NULL, seconds INTEGER NOT NULL, type TEXT, added INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS files ON sounds (episode);
      CREATE TABLE IF NOT EXISTS trash (id TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS days (episode TEXT NOT NULL, day TEXT NOT NULL, count INTEGER NOT NULL, PRIMARY KEY (episode, day));
      CREATE TABLE IF NOT EXISTS keys (name TEXT PRIMARY KEY, value TEXT NOT NULL)`);
    this.sql.exec("INSERT OR IGNORE INTO keys VALUES ('listen', ?)", hex(crypto.getRandomValues(new Uint8Array(32))));
    this.accounts = new Map();
    this.heard = new Map();
  }
  rows(query, ...values) { return this.sql.exec(query, ...values).toArray(); }
  row(query, ...values) { return this.rows(query, ...values)[0]; }

  // ---- Public ----
  read(slug) {
    const show = this.row("SELECT * FROM shows WHERE slug=? AND live=1 AND blocked=0", slug);
    return show ? {show: {...JSON.parse(show.about), cover: show.cover}, episodes: this.rows("SELECT episodes.id, title, notes, published, sound, size, seconds, type FROM episodes JOIN sounds ON sounds.id=sound WHERE show=? AND live=1 ORDER BY published DESC, episodes.id", show.id)} : null;
  }
  cover(id) { return this.row("SELECT covers.data, covers.added FROM covers JOIN shows ON shows.cover=covers.id WHERE covers.id=? AND live=1 AND blocked=0", id) || null; }
  // A sound is public only while its episode and podcast are. A pass lets the person who made it listen before that.
  async sound(id, pass, listener) {
    const found = this.row("SELECT sounds.type, sounds.size, sounds.added, episodes.id AS episode, episodes.title, episodes.live AND shows.live AND NOT shows.blocked AS live FROM sounds JOIN episodes ON episodes.sound=sounds.id JOIN shows ON shows.id=episodes.show WHERE sounds.id=?", id);
    if (!found) return null;
    if (!found.live) return pass && await this.passes(id, pass) ? found : null;
    if (listener && !pass) this.count(found.episode, listener);
    return found;
  }
  // Only totals are stored. Who listened stays in memory for an hour, so one person starting over counts once.
  count(episode, listener) {
    const now = Date.now(), key = episode + " " + listener;
    if (this.heard.get(key) > now) return;
    if (this.heard.size > 5000) this.heard.clear();
    this.heard.set(key, now + 3600000);
    this.ctx.storage.transactionSync(() => {
      this.sql.exec("UPDATE episodes SET plays=plays+1 WHERE id=?", episode);
      this.sql.exec("DELETE FROM days WHERE episode=? AND day<?", episode, dayOf(now - 29 * DAY));
      this.sql.exec("INSERT INTO days VALUES (?,?,1) ON CONFLICT DO UPDATE SET count=count+1", episode, dayOf(now));
    });
  }
  async seal(id, until) {
    const key = await crypto.subtle.importKey("raw", text.encode(this.row("SELECT value FROM keys WHERE name='listen'").value), {name: "HMAC", hash: "SHA-256"}, false, ["sign"]);
    return until + "." + hex(await crypto.subtle.sign("HMAC", key, text.encode(id + "." + until)));
  }
  async passes(id, pass) {
    const until = Number(pass.split(".")[0]), wanted = await this.seal(id, until);
    return until > Date.now() && pass.length === wanted.length && crypto.subtle.timingSafeEqual(text.encode(pass), text.encode(wanted));
  }

  // ---- The app ----
  // The CM Apps session API decides who is signed in and may use Podcast. Its answer is kept for a short time.
  async account(token) {
    if (typeof token !== "string" || token.length > 4096 || !token) refuse("Sign in again.");
    const known = this.accounts.get(token);
    if (known?.until > Date.now()) return known;
    this.accounts.delete(token);
    const response = await fetch(this.env.SESSION_API, {method: "POST", headers: {"Content-Type": "text/plain"}, body: JSON.stringify({app: "podcast", action: "account", token})});
    if (!response.ok) refuse("Could not check your sign-in. Try again.");
    const {email, owner, error} = await response.json();
    if (error || !email) refuse(error || "Sign in again.");
    const account = {email: email.toLowerCase(), owner: owner === true, until: Date.now() + 100000};
    for (const [key, value] of this.accounts) if (value.until < Date.now()) this.accounts.delete(key);
    this.accounts.set(token, account);
    return account;
  }
  async attempt(run) {
    try { return await run(); }
    catch (error) {
      if (error instanceof Refusal) return {error: error.message};
      throw error;
    }
  }
  edit(token, action, value) {
    return this.attempt(async () => {
      const account = await this.account(token);
      if (!Object.hasOwn(ACTIONS, action)) refuse("Invalid Podcast action.");
      if (action.startsWith("all-") && !account.owner) refuse("Only the owner can do this.");
      // These ask the sound's own storage, which can't happen inside a transaction.
      const extra = action === "sound-finish" ? await soundFor(this.env, this.mySound(account, value.sound).id).check()
        : action === "sound-link" ? await this.seal(this.mySound(account, value.sound).id, Date.now() + 6 * 3600000) : undefined;
      const reply = this.ctx.storage.transactionSync(() => ACTIONS[action].call(this, account, value, extra));
      await this.tidy();
      return reply;
    });
  }
  mayAdd(token, sound, part, size) {
    return this.attempt(async () => {
      const {type, size: whole} = this.mySound(await this.account(token), sound);
      if (type) refuse("This sound is already finished.");
      if (part * PART >= whole || size !== Math.min(PART, whole - part * PART)) refuse("This sound changed while it was being sent. Choose it again.");
      return {};
    });
  }
  mine({email}, id) { return typeof id === "string" && this.row("SELECT * FROM shows WHERE id=? AND owner=?", id, email) || refuse("This podcast is no longer available."); }
  myEpisode({email}, id) {
    return typeof id === "string" && this.row("SELECT episodes.* FROM episodes JOIN shows ON shows.id=episodes.show WHERE episodes.id=? AND owner=?", id, email) || refuse("This episode is no longer available.");
  }
  mySound({email}, id) { return typeof id === "string" && this.row("SELECT * FROM sounds WHERE id=? AND owner=?", id, email) || refuse("This sound is no longer available."); }
  discard(where, ...values) {
    this.sql.exec("INSERT OR IGNORE INTO trash SELECT id FROM sounds WHERE " + where, ...values);
    this.sql.exec("DELETE FROM sounds WHERE " + where, ...values);
  }
  // Erases thrown away sounds. Whatever fails is tried again later, because it would use up space for good.
  async tidy() {
    for (const {id} of this.rows("SELECT id FROM trash LIMIT 40")) {
      try {
        await soundFor(this.env, id).erase();
        this.sql.exec("DELETE FROM trash WHERE id=?", id);
      } catch (error) { console.error("trash", error.message); break; }
    }
    const waiting = this.row("SELECT 1 AS yes FROM trash") ? 60000 : this.row("SELECT 1 AS yes FROM sounds WHERE type IS NULL") ? DAY : 0;
    if (waiting && await this.ctx.storage.getAlarm() === null) await this.ctx.storage.setAlarm(Date.now() + waiting);
  }
  // Also throws away sounds that never finished arriving.
  async alarm() {
    this.ctx.storage.transactionSync(() => this.discard("type IS NULL AND added<?", Date.now() - DAY));
    await this.tidy();
  }
  used(email) { return this.row("SELECT ifnull(sum(size), 0) AS used FROM sounds WHERE owner=?", email).used; }
  summary(show) {
    const {about, slug, id, cover, updated} = show, {title} = JSON.parse(about);
    return {id, title, slug, cover, updated, live: Boolean(show.live), blocked: Boolean(show.blocked), ...this.row("SELECT count(*) AS episodes, ifnull(sum(live), 0) AS public, ifnull(sum(plays), 0) AS plays FROM episodes WHERE show=?", id)};
  }
  whole(account, id) {
    const show = this.mine(account, id);
    return {...this.summary(show), about: JSON.parse(show.about), used: this.used(account.email),
      list: this.rows("SELECT episodes.id, title, notes, live, published, episodes.added, plays, sound, size, seconds, type, (SELECT ifnull(sum(count), 0) FROM days WHERE episode=episodes.id AND day>=?) AS month FROM episodes LEFT JOIN sounds ON sounds.id=sound WHERE show=? ORDER BY ifnull(published, episodes.added) DESC, episodes.id", dayOf(Date.now() - 29 * DAY), id)
        .map(episode => ({...episode, live: Boolean(episode.live)}))};
  }
}

const ACTIONS = {
  list({email, owner}) { return {owner, used: this.used(email), shows: this.rows("SELECT * FROM shows WHERE owner=? ORDER BY updated DESC", email).map(show => this.summary(show))}; },
  get(account, {id}) { return this.whole(account, id); },
  save(account, {id, about}) {
    const saved = JSON.stringify(clean(cleanShow, about));
    if (id === undefined) {
      if (this.row("SELECT count(*) AS total FROM shows WHERE owner=?", account.email).total >= LIMITS.shows) refuse("You can have up to " + LIMITS.shows + " podcasts. Delete one first.");
      id = crypto.randomUUID();
      this.sql.exec("INSERT INTO shows (id, owner, about, updated) VALUES (?,?,?,?)", id, account.email, saved, Date.now());
    } else this.sql.exec("UPDATE shows SET about=?, updated=? WHERE id=?", saved, Date.now(), this.mine(account, id).id);
    return this.whole(account, id);
  },
  publish(account, {id, slug}) {
    if (this.mine(account, id).blocked) refuse("The owner of CM Apps took this podcast down, so it can’t be published.");
    if (typeof slug !== "string" || !SLUG.test(slug)) refuse("Use 3 to 50 letters, numbers and dashes for the address.");
    if (RESERVED.includes(slug) || this.row("SELECT id FROM shows WHERE slug=? AND id<>?", slug, id)) refuse("That address is taken. Try another one.");
    this.sql.exec("UPDATE shows SET slug=?, live=1, published=? WHERE id=?", slug, Date.now(), id);
    return this.whole(account, id);
  },
  // The address stays reserved, so publishing again brings the same link back.
  unpublish(account, {id}) {
    this.sql.exec("UPDATE shows SET live=0 WHERE id=?", this.mine(account, id).id);
    return this.whole(account, id);
  },
  delete(account, {id}) {
    this.mine(account, id);
    this.discard("episode IN (SELECT id FROM episodes WHERE show=?)", id);
    this.sql.exec("DELETE FROM days WHERE episode IN (SELECT id FROM episodes WHERE show=?)", id);
    for (const table of ["episodes", "covers"]) this.sql.exec("DELETE FROM " + table + " WHERE show=?", id);
    this.sql.exec("DELETE FROM shows WHERE id=?", id);
    return {};
  },
  // A new cover gets a new address, because podcast apps keep the old picture otherwise.
  "cover-save"(account, {id, data}) {
    this.mine(account, id);
    let cover = null, bytes;
    if (data !== null) {
      try { bytes = Uint8Array.from(atob(data), character => character.charCodeAt(0)); } catch { refuse("Choose the picture again."); }
      if (bytes.length > COVER_SIZE) refuse("This picture is too large.");
      if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) refuse("Choose the picture again.");
      cover = crypto.randomUUID();
    }
    this.sql.exec("DELETE FROM covers WHERE show=?", id);
    if (cover) this.sql.exec("INSERT INTO covers VALUES (?,?,?,?)", cover, id, bytes, Date.now());
    this.sql.exec("UPDATE shows SET cover=?, updated=? WHERE id=?", cover, Date.now(), id);
    return this.whole(account, id);
  },
  "cover-get"(account, {id}) {
    const found = this.row("SELECT data FROM covers WHERE id=?", this.mine(account, id).cover) || refuse("This picture is no longer available.");
    const bytes = new Uint8Array(found.data);
    let binary = "";
    for (let at = 0; at < bytes.length; at += 32768) binary += String.fromCharCode(...bytes.subarray(at, at + 32768));
    return {data: btoa(binary)};
  },
  "episode-save"(account, {id, show, title, notes}) {
    const episode = clean(cleanEpisode, {title, notes});
    if (id === undefined) {
      this.mine(account, show);
      if (this.row("SELECT count(*) AS total FROM episodes WHERE show=?", show).total >= LIMITS.episodes) refuse("A podcast can have up to " + LIMITS.episodes + " episodes.");
      do id = Array.from(crypto.getRandomValues(new Uint8Array(8)), byte => LETTERS[byte % LETTERS.length]).join("");
      while (this.row("SELECT id FROM episodes WHERE id=?", id));
      this.sql.exec("INSERT INTO episodes (id, show, title, notes, added) VALUES (?,?,?,?,?)", id, show, episode.title, episode.notes, Date.now());
    } else {
      show = this.myEpisode(account, id).show;
      this.sql.exec("UPDATE episodes SET title=?, notes=? WHERE id=?", episode.title, episode.notes, id);
    }
    return {...this.whole(account, show), episode: id};
  },
  // An episode keeps the date it was first published, so podcast apps don't show it as new again.
  "episode-publish"(account, {id, live}) {
    const episode = this.myEpisode(account, id);
    if (typeof live !== "boolean") refuse("Choose an episode.");
    if (live && !episode.sound) refuse("Add a sound to this episode first.");
    this.sql.exec("UPDATE episodes SET live=?, published=ifnull(published, ?) WHERE id=?", live ? 1 : 0, live ? Date.now() : null, id);
    return this.whole(account, episode.show);
  },
  "episode-delete"(account, {id}) {
    const {show} = this.myEpisode(account, id);
    this.discard("episode=?", id);
    this.sql.exec("DELETE FROM days WHERE episode=?", id);
    this.sql.exec("DELETE FROM episodes WHERE id=?", id);
    return this.whole(account, show);
  },
  // ---- Sounds ----
  // The space is set aside here, before any of the sound is sent. The old sound stays until the new one has arrived.
  "sound-start"(account, {episode, size, seconds}) {
    const {sound} = this.myEpisode(account, episode);
    if (!Number.isInteger(size) || size < 1000) refuse("This sound is empty.");
    if (size > LIMITS.sound) refuse("A sound can be up to " + megabytes(LIMITS.sound) + ".");
    if (!Number.isInteger(seconds) || seconds < 0 || seconds > DAY / 1000) refuse("Choose the sound again.");
    // One that was only partly sent before.
    this.discard("episode=? AND type IS NULL", episode);
    const old = sound ? this.row("SELECT size FROM sounds WHERE id=?", sound).size : 0, left = LIMITS.person - this.used(account.email) + old;
    if (size > left) refuse("This sound is " + megabytes(size) + ", and you have " + megabytes(Math.max(0, left)) + " left. Delete an old episode first.");
    if (this.row("SELECT ifnull(sum(size), 0) AS total FROM sounds").total + size > EVERYONE) refuse("Podcast is out of space for now. Ask the owner of CM Apps for help.");
    const id = crypto.randomUUID();
    this.sql.exec("INSERT INTO sounds VALUES (?,?,?,?,?,NULL,?)", id, episode, account.email, size, seconds, Date.now());
    return {sound: id, part: PART};
  },
  "sound-finish"(account, {sound}, arrived) {
    const {episode, size} = this.mySound(account, sound);
    if (arrived.size !== size) refuse("Part of the sound didn’t arrive. Try again.");
    if (!arrived.type) { this.discard("id=?", sound); return {error: "Use an MP3 or M4A sound. Audio studio can save other sounds as MP3."}; }
    this.sql.exec("UPDATE sounds SET type=? WHERE id=?", arrived.type, sound);
    this.sql.exec("UPDATE episodes SET sound=? WHERE id=?", sound, episode);
    this.discard("episode=? AND id<>?", episode, sound);
    return this.whole(account, this.myEpisode(account, episode).show);
  },
  "sound-link"(account, {sound}, pass) { return {path: "/audio/" + sound + "." + (TYPES[this.mySound(account, sound).type] || refuse("This sound is no longer available.")) + "?pass=" + pass}; },
  // ---- The owner of CM Apps ----
  "all-list"() {
    return {used: this.row("SELECT ifnull(sum(size), 0) AS used FROM sounds").used, limit: EVERYONE,
      shows: this.rows("SELECT * FROM shows WHERE live=1 OR blocked=1 ORDER BY published DESC").map(show => ({email: show.owner, ...this.summary(show)}))};
  },
  "all-block"(account, {id, blocked}) {
    if (typeof blocked !== "boolean") refuse("Choose a podcast.");
    this.sql.exec("UPDATE shows SET blocked=? WHERE id=?", blocked ? 1 : 0, String(id));
    return ACTIONS["all-list"].call(this);
  }
};
