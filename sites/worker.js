// Public pages made in the Sites app, at pages.charlesmaus.com. This is a separate address from
// every signed-in app, and its pages run no scripts, so a page can't reach anyone's sign-in.
import {DurableObject} from "cloudflare:workers";
import {cleanPage, drawBody, drawStyles, escapeHtml, imagesIn, SLUG} from "../sites-pages/page.js";

const EDITOR = "https://sites.charlesmaus.com";
const UUID = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const RESERVED = ["api", "image", "robots", "favicon", "admin", "login", "signin", "account", "www"];
const PAGES = 20, DAY = 86400000;
const PAGE_SIZE = 200000, IMAGE_SIZE = 1000000;
// How long a browser keeps a protected page open, and how many wrong passwords are allowed in 10
// minutes: for one visitor, and for everyone together on one page.
const UNLOCKED = 7 * DAY, TRIES = 10, TRIES_ALL = 200, TRY_TIME = 600000;
const library = env => env.LIBRARY.get(env.LIBRARY.idFromName("library"));

function html(title, body, {status = 200, head = "", styles = "", index = false, form = "'none'", cache = "no-cache"} = {}) {
  const nonce = crypto.randomUUID();
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title>${head}<style nonce="${nonce}">${styles}</style></head><body>${body}</body></html>`, {status, headers: {
    "Content-Type": "text/html;charset=UTF-8", "Cache-Control": cache,
    "Content-Security-Policy": `default-src 'none'; style-src 'nonce-${nonce}'; img-src 'self'; form-action ${form}; base-uri 'none'; frame-ancestors 'none'`,
    "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff", "Cross-Origin-Opener-Policy": "same-origin",
    ...(index ? {} : {"X-Robots-Tag": "noindex"})
  }});
}

function missing() {
  const page = cleanPage({sections: [{kind: "hero", heading: "This page isn’t available", body: "It may have been taken down, or the link may be wrong."}]});
  return html("Page not available", "<main>" + drawBody(page) + "</main>", {status: 404, styles: drawStyles(page)});
}

// Says nothing about the page, and is the only form on this address. The person's page can't change it.
function askPassword(message, status = 401) {
  const page = cleanPage({color: "gray", sections: []});
  return html("Password needed", `<main><section class="hero"><h1>This page needs a password</h1>
<p>Enter the password you got from the person who sent you this link. It isn’t your Google or CM Apps password.</p>
<form method="post"><label for="password">Password</label><input id="password" name="password" type="password" maxlength="100" required autofocus autocomplete="off"${message ? ' aria-describedby="problem" aria-invalid="true"' : ""}>
${message ? `<p id="problem" role="alert">${escapeHtml(message)}</p>` : ""}<button>Open page</button></form></section></main>`,
  {status, form: "'self'", cache: "private, no-store", styles: drawStyles(page) + `
form{display:grid;gap:.6rem;max-width:20rem;margin:2rem auto 0;text-align:start}
label{font-weight:650}
input,button{font:inherit;min-height:2.9rem;padding:.4rem .9rem;border-radius:.7rem;border:1px solid var(--muted);background:var(--back);color:var(--ink)}
button{border-color:var(--accent);background:var(--accent);color:#fff;font-weight:650;cursor:pointer}
.hero #problem{margin:0;color:#a4282c;font-size:1rem}`});
}

function published(origin, slug, page, locked) {
  // Link previews and search engines get nothing from a protected page.
  if (locked) return html(page.title, `<main>${drawBody(page, id => "/image/" + id)}</main><p class="made">Made with CM Apps Sites</p>`,
    {styles: drawStyles(page), cache: "private, no-store"});
  const image = imagesIn(page)[0];
  const meta = (property, content) => content ? `<meta property="${property}" content="${escapeHtml(content)}">` : "";
  const head = (page.description ? `<meta name="description" content="${escapeHtml(page.description)}">` : "") +
    meta("og:title", page.title) + meta("og:description", page.description) + meta("og:type", "website") +
    meta("og:url", origin + "/" + slug) + meta("og:image", image && origin + "/image/" + image);
  return html(page.title, `<main>${drawBody(page, id => "/image/" + id)}</main><p class="made">Made with CM Apps Sites</p>`,
    {head, styles: drawStyles(page), index: page.search});
}

export default {
  async fetch(request, env) {
    const {pathname, origin} = new URL(request.url);
    try {
      if (pathname === "/api") return await api(request, env);
      const slug = pathname.slice(1).replace(/\/$/, "").toLowerCase();
      if (request.method === "POST" && SLUG.test(slug)) return await unlock(request, env, slug);
      if (!["GET", "HEAD"].includes(request.method)) return new Response(null, {status: 405, headers: {Allow: "GET, HEAD"}});
      if (pathname === "/robots.txt") return new Response("User-agent: *\nAllow: /\nDisallow: /api\n");
      const image = /^\/image\/([a-f0-9-]{36})$/.exec(pathname);
      if (image) {
        const found = await library(env).image(image[1], request.headers.get("Cookie"));
        if (!found) return new Response("Not found", {status: 404});
        return new Response(found.data, {headers: {"Content-Type": found.type, "Cache-Control": found.locked ? "private, no-store" : "public, max-age=300",
          "Content-Security-Policy": "default-src 'none'", "X-Content-Type-Options": "nosniff"}});
      }
      const found = SLUG.test(slug) && await library(env).read(slug, request.headers.get("Cookie"));
      return !found ? missing() : found.page ? published(origin, slug, found.page, found.locked) : askPassword();
    } catch (error) {
      console.error(pathname, error.message);
      return new Response("This page is unavailable right now. Try again in a minute.", {status: 500});
    }
  }
};

// A visitor's password for a protected page.
async function unlock(request, env, slug) {
  if (Number(request.headers.get("Content-Length")) > 2000) return new Response(null, {status: 413});
  const typed = new URLSearchParams((await request.text()).slice(0, 2000)).get("password") || "";
  const result = await library(env).unlock(slug, typed, request.headers.get("CF-Connecting-IP") || "");
  if (!result) return missing();
  if (result.wait) return askPassword("There have been too many wrong passwords. Try again in 10 minutes.", 429);
  if (result.wrong) return askPassword("That password isn’t right. Try again.");
  const headers = new Headers({Location: "/" + slug, "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer"});
  if (result.cookie) headers.append("Set-Cookie", `${result.cookie}; Path=/; Max-Age=${UNLOCKED / 1000}; HttpOnly; Secure; SameSite=Lax`);
  return new Response(null, {status: 303, headers});
}

async function api(request, env) {
  if (request.headers.get("Origin") !== EDITOR) return new Response(null, {status: 403});
  const headers = {"Access-Control-Allow-Origin": EDITOR, Vary: "Origin", "Cache-Control": "no-store"};
  if (request.method === "OPTIONS") return new Response(null, {status: 204, headers: {...headers,
    "Access-Control-Allow-Methods": "POST", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Max-Age": "86400"}});
  if (request.method !== "POST" || request.headers.get("Content-Type") !== "application/json") return new Response(null, {status: 405, headers});
  // Pictures arrive as base64, which is a third longer.
  const limit = IMAGE_SIZE * 1.4;
  if (Number(request.headers.get("Content-Length")) > limit) return Response.json({error: "This is too large to save."}, {headers});
  const raw = await request.text();
  if (raw.length > limit) return Response.json({error: "This is too large to save."}, {headers});
  let reply;
  try {
    const {token, action, value} = JSON.parse(raw);
    reply = await library(env).edit(token, action, value ?? {});
  } catch (error) {
    console.error("api", error.message);
    reply = {error: "Sites is unavailable right now. Try again in a minute."};
  }
  return Response.json(reply, {headers});
}

// A message that is safe to show the person.
class Refusal extends Error {}
const refuse = message => { throw new Refusal(message); };

// The picture's real type, from its first bytes.
function imageType(bytes) {
  const start = String.fromCharCode(...bytes.slice(0, 12));
  if (start.startsWith("\xff\xd8\xff")) return "image/jpeg";
  if (start.startsWith("\x89PNG\r\n\x1a\n")) return "image/png";
  if (start.startsWith("RIFF") && start.slice(8) === "WEBP") return "image/webp";
}

const text = new TextEncoder();
const hex = bytes => Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
const same = (one, two) => one.length === two.length && crypto.subtle.timingSafeEqual(text.encode(one), text.encode(two));

// Passwords are stored only as a slow, salted hash.
async function scramble(password, salt) {
  const key = await crypto.subtle.importKey("raw", text.encode(password.normalize("NFC")), "PBKDF2", false, ["deriveBits"]);
  return hex(await crypto.subtle.deriveBits({name: "PBKDF2", hash: "SHA-256", salt: text.encode(salt), iterations: 100000}, key, 256));
}

export class Library extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec("CREATE TABLE IF NOT EXISTS sites (id TEXT PRIMARY KEY, owner TEXT NOT NULL, slug TEXT UNIQUE, draft TEXT NOT NULL, live TEXT, blocked INTEGER NOT NULL DEFAULT 0, revision INTEGER NOT NULL, updated INTEGER NOT NULL, published INTEGER)");
    this.sql.exec("CREATE INDEX IF NOT EXISTS owners ON sites (owner)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS images (id TEXT PRIMARY KEY, site TEXT NOT NULL, type TEXT NOT NULL, data BLOB NOT NULL, added INTEGER NOT NULL)");
    this.sql.exec("CREATE INDEX IF NOT EXISTS pictures ON images (site)");
    if (!this.sql.exec("PRAGMA table_info(sites)").toArray().some(column => column.name === "lock")) {
      this.sql.exec("ALTER TABLE sites ADD COLUMN lock TEXT");
    }
    this.sql.exec("CREATE TABLE IF NOT EXISTS keys (name TEXT PRIMARY KEY, value TEXT NOT NULL)");
    this.sql.exec("INSERT OR IGNORE INTO keys VALUES ('visitors', ?)", hex(crypto.getRandomValues(new Uint8Array(32))));
    this.accounts = new Map();
    this.tries = new Map();
  }
  row(query, ...values) { return this.sql.exec(query, ...values).toArray()[0]; }

  // ---- Public ----
  async read(slug, cookies) {
    const site = this.row("SELECT id, live, lock FROM sites WHERE slug=? AND live IS NOT NULL AND blocked=0", slug);
    if (!site) return null;
    const locked = Boolean(site.lock);
    return locked && !await this.opened(site, cookies) ? {locked} : {locked, page: JSON.parse(site.live)};
  }
  // The salt changes with every new password, so older cookies stop working.
  async pass(site, expires) {
    const key = await crypto.subtle.importKey("raw", text.encode(this.row("SELECT value FROM keys WHERE name='visitors'").value), {name: "HMAC", hash: "SHA-256"}, false, ["sign"]);
    return expires + "." + hex(await crypto.subtle.sign("HMAC", key, text.encode([site.id, JSON.parse(site.lock).salt, expires].join("."))));
  }
  async opened(site, cookies) {
    const name = "__Host-page-" + site.id + "=";
    const given = (cookies || "").split(";").map(part => part.trim()).find(part => part.startsWith(name))?.slice(name.length);
    const expires = Number(given?.split(".")[0]);
    return expires > Date.now() && same(given, await this.pass(site, expires));
  }
  async unlock(slug, typed, visitor) {
    const site = this.row("SELECT id, lock FROM sites WHERE slug=? AND live IS NOT NULL AND blocked=0", slug);
    if (!site) return null;
    if (!site.lock) return {};
    // Each try counts before it is checked, so many at once can't get past the limit.
    const now = Date.now();
    for (const [key, {until}] of this.tries) if (until <= now) this.tries.delete(key);
    const counts = [[site.id + " " + visitor, TRIES], [site.id, TRIES_ALL]].map(([key, limit]) => {
      if (!this.tries.has(key)) this.tries.set(key, {count: 0, until: now + TRY_TIME});
      return {limit, tries: this.tries.get(key)};
    });
    if (counts.some(({limit, tries}) => tries.count >= limit)) return {wait: true};
    for (const {tries} of counts) tries.count++;
    const {salt, hash} = JSON.parse(site.lock);
    if (typed.length > 100 || !same(hash, await scramble(typed, salt))) return {wrong: true};
    for (const {tries} of counts) tries.count--;
    return {cookie: "__Host-page-" + site.id + "=" + await this.pass(site, now + UNLOCKED)};
  }
  // Pictures are public only while a published page shows them.
  async image(id, cookies) {
    const found = this.row("SELECT images.type, images.data, sites.id, sites.live, sites.lock FROM images JOIN sites ON sites.id=images.site WHERE images.id=? AND sites.live IS NOT NULL AND sites.blocked=0", id);
    if (!found || !imagesIn(JSON.parse(found.live)).includes(id) || found.lock && !await this.opened(found, cookies)) return null;
    return {type: found.type, data: found.data, locked: Boolean(found.lock)};
  }

  // ---- Editor ----
  // The CM Apps session API decides who is signed in and may use Sites. Its answer is kept for a short time.
  async account(token) {
    if (typeof token !== "string" || token.length > 4096 || !token) refuse("Sign in again.");
    const known = this.accounts.get(token);
    if (known?.until > Date.now()) return known;
    this.accounts.delete(token);
    const response = await fetch(this.env.SESSION_API, {method: "POST", headers: {"Content-Type": "text/plain"},
      body: JSON.stringify({app: "sites", action: "account", token})});
    if (!response.ok) refuse("Could not check your sign-in. Try again.");
    const {email, owner, error} = await response.json();
    if (error || !email) refuse(error || "Sign in again.");
    const account = {email: email.toLowerCase(), owner: owner === true, until: Date.now() + 100000};
    for (const [key, value] of this.accounts) if (value.until < Date.now()) this.accounts.delete(key);
    this.accounts.set(token, account);
    return account;
  }
  async edit(token, action, value) {
    try {
      const account = await this.account(token);
      if (!Object.hasOwn(ACTIONS, action)) refuse("Invalid Sites action.");
      if (action.startsWith("all-") && !account.owner) refuse("Only the owner can do this.");
      // Scrambling a password can't happen inside the transaction. "lock" never comes from the browser.
      let lock;
      if (action === "publish" && value.password !== undefined) lock = await newLock(value.password);
      return this.ctx.storage.transactionSync(() => ACTIONS[action].call(this, account, value, lock));
    } catch (error) {
      if (error instanceof Refusal) return {error: error.message};
      throw error;
    }
  }
  mine({email}, id) {
    return typeof id === "string" && this.row("SELECT * FROM sites WHERE id=? AND owner=?", id, email) || refuse("This page is no longer available.");
  }
  // Removes pictures that neither the draft nor the published page uses. New ones get a day, because
  // they arrive before the draft that shows them is saved.
  tidy(id) {
    const site = this.row("SELECT draft, live FROM sites WHERE id=?", id);
    const used = [site.draft, site.live].filter(Boolean).flatMap(page => imagesIn(JSON.parse(page)));
    for (const image of this.sql.exec("SELECT id FROM images WHERE site=? AND added<?", id, Date.now() - DAY).toArray()) {
      if (!used.includes(image.id)) this.sql.exec("DELETE FROM images WHERE id=?", image.id);
    }
  }
}

async function newLock(password) {
  if (password === null) return null;
  if (typeof password !== "string" || password.length < 4 || password.length > 100) refuse("Use 4 to 100 characters for the password.");
  const salt = crypto.randomUUID();
  return JSON.stringify({salt, hash: await scramble(password, salt)});
}

const summary = site => ({id: site.id, title: JSON.parse(site.draft).title, slug: site.slug, live: Boolean(site.live), blocked: Boolean(site.blocked), locked: Boolean(site.lock),
  changed: Boolean(site.live) && site.live !== site.draft, updated: site.updated, published: site.published, revision: site.revision});
const checked = page => {
  let clean;
  try { clean = JSON.stringify(cleanPage(page)); } catch (error) { refuse(error.message); }
  return clean.length > PAGE_SIZE ? refuse("This page has too much text to save.") : clean;
};

const ACTIONS = {
  list({email, owner}) {
    return {owner, pages: this.sql.exec("SELECT * FROM sites WHERE owner=? ORDER BY updated DESC", email).toArray().map(summary)};
  },
  get(account, {id}) {
    const site = this.mine(account, id);
    return {page: JSON.parse(site.draft), ...summary(site)};
  },
  save(account, {id, page, revision}) {
    if (typeof id !== "string" || !UUID.test(id)) refuse("Choose a page.");
    const draft = checked(page);
    const site = this.row("SELECT * FROM sites WHERE id=?", id);
    if (!site) {
      if (revision) refuse("This page is no longer available.");
      if (this.row("SELECT count(*) AS total FROM sites WHERE owner=?", account.email).total >= PAGES) refuse("You can have up to " + PAGES + " pages. Delete one first.");
      this.sql.exec("INSERT INTO sites (id, owner, draft, revision, updated) VALUES (?,?,?,1,?)", id, account.email, draft, Date.now());
    } else {
      this.mine(account, id);
      if (site.draft !== draft) {
        if (site.revision !== revision) refuse("This page was changed somewhere else. Reload to see the latest version.");
        this.sql.exec("UPDATE sites SET draft=?, revision=revision+1, updated=? WHERE id=?", draft, Date.now(), id);
        this.tidy(id);
      }
    }
    return summary(this.mine(account, id));
  },
  // Without a new password, the page keeps the one it has. null removes it.
  publish(account, {id, slug, revision}, lock) {
    const site = this.mine(account, id);
    if (site.blocked) refuse("The owner of CM Apps took this page down, so it can’t be published.");
    if (site.revision !== revision) refuse("This page was changed somewhere else. Reload to see the latest version.");
    if (typeof slug !== "string" || !SLUG.test(slug)) refuse("Use 3 to 50 letters, numbers and dashes for the address.");
    if (RESERVED.includes(slug) || this.row("SELECT id FROM sites WHERE slug=? AND id<>?", slug, id)) refuse("That address is taken. Try another one.");
    this.sql.exec("UPDATE sites SET slug=?, live=draft, published=?, lock=? WHERE id=?", slug, Date.now(), lock === undefined ? site.lock : lock, id);
    this.tidy(id);
    return summary(this.mine(account, id));
  },
  // The address stays reserved, so publishing again brings the same link back.
  unpublish(account, {id}) {
    this.mine(account, id);
    this.sql.exec("UPDATE sites SET live=NULL WHERE id=?", id);
    return summary(this.mine(account, id));
  },
  delete(account, {id}) {
    this.mine(account, id);
    this.sql.exec("DELETE FROM images WHERE site=?", id);
    this.sql.exec("DELETE FROM sites WHERE id=?", id);
    return {};
  },
  "image-add"(account, {id, data}) {
    this.mine(account, id);
    let bytes;
    try { bytes = Uint8Array.from(atob(data), character => character.charCodeAt(0)); } catch { refuse("Choose the picture again."); }
    if (bytes.length > IMAGE_SIZE) refuse("This picture is too large.");
    const type = imageType(bytes) || refuse("Use a JPEG, PNG or WebP picture.");
    // Twice the pictures a page can show leaves room to swap them.
    if (this.row("SELECT count(*) AS total FROM images WHERE site=?", id).total >= 60) refuse("This page has too many pictures. Try again tomorrow, or remove some.");
    const image = crypto.randomUUID();
    this.sql.exec("INSERT INTO images VALUES (?,?,?,?,?)", image, id, type, bytes, Date.now());
    return {image};
  },
  "image-get"(account, {id, image}) {
    this.mine(account, id);
    const found = this.row("SELECT type, data FROM images WHERE id=? AND site=?", String(image), id) || refuse("This picture is no longer available.");
    let binary = "";
    const bytes = new Uint8Array(found.data);
    for (let at = 0; at < bytes.length; at += 32768) binary += String.fromCharCode(...bytes.subarray(at, at + 32768));
    return {type: found.type, data: btoa(binary)};
  },
  // ---- The owner of CM Apps ----
  "all-list"() {
    return {pages: this.sql.exec("SELECT * FROM sites WHERE live IS NOT NULL OR blocked=1 ORDER BY published DESC").toArray()
      .map(site => ({id: site.id, email: site.owner, title: JSON.parse(site.live || site.draft).title, slug: site.slug, blocked: Boolean(site.blocked), locked: Boolean(site.lock), published: site.published}))};
  },
  "all-block"(account, {id, blocked}) {
    if (typeof blocked !== "boolean") refuse("Choose a page.");
    this.sql.exec("UPDATE sites SET blocked=? WHERE id=?", blocked ? 1 : 0, String(id));
    return ACTIONS["all-list"].call(this);
  }
};
