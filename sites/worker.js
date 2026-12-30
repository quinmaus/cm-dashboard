// Public pages made in the Sites app, at pages.charlesmaus.com. This is a separate address from
// every signed-in app, and its pages run no scripts, so a page can't reach anyone's sign-in.
import {DurableObject} from "cloudflare:workers";
import {cleanPage, COLORS, drawBody, drawStyles, escapeHtml, imagesIn, safeLink, SLUG} from "../sites-pages/page.js";

const EDITOR = "https://sites.charlesmaus.com";
// The only site that may show a page inside its own. Protected pages never open there.
const KIOSK = "https://kiosk.charlesmaus.com";
const UUID = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const RESERVED = ["api", "image", "robots", "favicon", "admin", "login", "signin", "account", "www"];
const PAGES = 20, CODES = 50, DAY = 86400000;
const PAGE_SIZE = 200000, IMAGE_SIZE = 1000000;
// How long a browser keeps a protected page open, how long an answer about a visitor is kept, and how many wrong passwords are allowed in 10
// minutes: for one visitor, and for everyone together on one page.
const PEOPLE = 100, CHECKED = 300000;
const UNLOCKED = 7 * DAY, TRIES = 10, TRIES_ALL = 200, TRY_TIME = 600000;
// Programs that open links by themselves, such as link previews in messages. They don't count as scans.
const ROBOTS = /bot\b|crawl|spider|preview|facebookexternalhit|whatsapp|slurp/i;
// QR code addresses leave out look-alikes, and vowels so they don't spell words.
const LETTERS = "bcdghjkmnpqrstvwxyz23456789";
// Scans are counted by the day in Mountain time, like the rest of CM Apps.
const dayOf = time => new Intl.DateTimeFormat("en-CA", {timeZone: "America/Denver", year: "numeric", month: "2-digit", day: "2-digit"}).format(time);
const library = env => env.LIBRARY.get(env.LIBRARY.idFromName("library"));

function html(title, body, {status = 200, head = "", styles = "", index = false, form = "'none'", cache = "no-cache", frames = "'none'"} = {}) {
  const nonce = crypto.randomUUID();
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title>${head}<style nonce="${nonce}">${styles}</style></head><body>${body}</body></html>`, {status, headers: {
    "Content-Type": "text/html;charset=UTF-8", "Cache-Control": cache,
    "Content-Security-Policy": `default-src 'none'; style-src 'nonce-${nonce}'; img-src 'self'; form-action ${form}; base-uri 'none'; frame-ancestors ${frames}`,
    "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff", "Cross-Origin-Opener-Policy": "same-origin",
    ...(index ? {} : {"X-Robots-Tag": "noindex"})
  }});
}

function missing() {
  const page = cleanPage({sections: [{kind: "hero", heading: "This page isn’t available", body: "It may have been taken down, or the link may be wrong."}]});
  return html("Page not available", "<main>" + drawBody(page) + "</main>", {status: 404, styles: drawStyles(page)});
}

// What a visitor sees before a protected page opens. It says nothing about the page, and the person who
// made the page can't change it.
function gate(title, body, {status = 401, form} = {}) {
  const page = cleanPage({color: "gray", sections: []});
  return html(title, `<main><section class="hero"><h1>${escapeHtml(title)}</h1>${body}</section></main>`,
    {status, form, cache: "private, no-store", styles: drawStyles(page) + `
form{display:grid;gap:.6rem;max-width:20rem;margin:2rem auto 0;text-align:start}
label{font-weight:650}
input,button{font:inherit;min-height:2.9rem;padding:.4rem .9rem;border-radius:.7rem;border:1px solid var(--muted);background:var(--back);color:var(--ink)}
button{border-color:var(--accent);background:var(--accent);color:#fff;font-weight:650;cursor:pointer}
.hero p{overflow-wrap:anywhere}
.hero #problem{margin:0;color:#a4282c;font-size:1rem}`});
}
// The only form on this address.
const askPassword = (message, status) => gate("This page needs a password", `
<p>Enter the password you got from the person who sent you this link. It isn’t your Google or CM Apps password.</p>
<form method="post"><label for="password">Password</label><input id="password" name="password" type="password" maxlength="100" required autofocus autocomplete="off"${message ? ' aria-describedby="problem" aria-invalid="true"' : ""}>
${message ? `<p id="problem" role="alert">${escapeHtml(message)}</p>` : ""}<button>Open page</button></form>`, {status, form: "'self'"});
const askSignIn = slug => gate("Sign in to open this page", `
<p>This page is shared with certain people. Use the Google account it was shared with.</p>
<p><a class="button" href="/signin?page=${slug}">Sign in with Google</a></p>`);
const refused = (slug, email) => gate("You can’t open this page", `
<p>It isn’t shared with ${escapeHtml(email)}. Ask the person who sent you the link to add you, or use another account.</p>
<p><a class="button" href="/signin?page=${slug}&amp;other=1">Use another account</a></p>`, {status: 403});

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
    {head, styles: drawStyles(page), index: page.search, frames: KIOSK});
}

export default {
  async fetch(request, env) {
    const {pathname, origin} = new URL(request.url);
    try {
      if (pathname === "/api") return await api(request, env);
      const slug = pathname.slice(1).replace(/\/$/, "").toLowerCase();
      if (request.method === "GET" && pathname === "/signin") return startSignIn(request);
      if (request.method === "GET" && pathname === "/signin/done") return await finishSignIn(request, env);
      if (request.method === "POST" && SLUG.test(slug)) return await unlock(request, env, slug);
      if (!["GET", "HEAD"].includes(request.method)) return new Response(null, {status: 405, headers: {Allow: "GET, HEAD"}});
      if (pathname === "/robots.txt") return new Response("User-agent: *\nAllow: /\nDisallow: /api\nDisallow: /q/\n");
      const code = /^\/q\/([a-z0-9]{8})\/?$/i.exec(pathname);
      if (code) {
        const to = await library(env).scan(code[1].toLowerCase(), request.method === "GET" && !ROBOTS.test(request.headers.get("User-Agent")) && !/prefetch/i.test(request.headers.get("Sec-Purpose")));
        return to ? go(to) : missing();
      }
      const image = /^\/image\/([a-f0-9-]{36})$/.exec(pathname);
      if (image) {
        const found = await library(env).image(image[1], request.headers.get("Cookie"));
        if (!found) return new Response("Not found", {status: 404});
        return new Response(found.data, {headers: {"Content-Type": found.type, "Cache-Control": found.locked ? "private, no-store" : "public, max-age=300",
          "Content-Security-Policy": "default-src 'none'", "X-Content-Type-Options": "nosniff"}});
      }
      const found = SLUG.test(slug) && await library(env).read(slug, request.headers.get("Cookie"));
      return !found ? missing() : found.page ? published(origin, slug, found.page, found.locked)
        : found.ask === "password" ? askPassword() : found.ask === "signin" ? askSignIn(slug) : refused(slug, found.email);
    } catch (error) {
      console.error(pathname, error.message);
      return new Response("This page is unavailable right now. Try again in a minute.", {status: 500});
    }
  }
};

const keepCookie = (name, value, age) => `${name}=${value}; Path=/; Max-Age=${age}; HttpOnly; Secure; SameSite=Lax`;
const readCookie = (cookies, name) => (cookies || "").split(";").map(part => part.trim()).find(part => part.startsWith(name + "="))?.slice(name.length + 1);
const go = (url, ...cookies) => {
  const headers = new Headers({Location: url, "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer"});
  for (const cookie of cookies) headers.append("Set-Cookie", cookie);
  return new Response(null, {status: 303, headers});
};

// The sign-in service says who the visitor is and sends them back with a ticket. The random state ties
// that ticket to the browser that asked for it.
const SIGNIN = "__Host-signin", VISITOR = "__Host-visitor";
function startSignIn(request) {
  const params = new URL(request.url).searchParams, slug = params.get("page") || "";
  if (!SLUG.test(slug)) return missing();
  const state = crypto.randomUUID().replaceAll("-", "");
  return go("https://signin.charlesmaus.com/visit?state=" + state + (params.get("other") === "1" ? "&other=1" : ""), keepCookie(SIGNIN, state + "." + slug, 600));
}
async function finishSignIn(request, env) {
  const [state, slug] = (readCookie(request.headers.get("Cookie"), SIGNIN) || "").split(".");
  if (!state || !SLUG.test(slug || "")) return missing();
  const done = keepCookie(SIGNIN, "", 0);
  // Someone who closes Google's page comes back without a ticket.
  const visitor = await env.SIGNIN.redeem(new URL(request.url).searchParams.get("ticket"));
  if (!visitor || visitor.state !== state) return go("/" + slug, done);
  // A CM Apps sign-in is checked each time, so it can last. A sign-in just for this page ends after a day.
  const life = visitor.sid ? UNLOCKED : DAY;
  return go("/" + slug, done, keepCookie(VISITOR, await library(env).welcome(visitor.email, visitor.sid, Date.now() + life), life / 1000));
}

// A visitor's password for a protected page.
async function unlock(request, env, slug) {
  if (Number(request.headers.get("Content-Length")) > 2000) return new Response(null, {status: 413});
  const typed = new URLSearchParams((await request.text()).slice(0, 2000)).get("password") || "";
  const result = await library(env).unlock(slug, typed, request.headers.get("CF-Connecting-IP") || "");
  if (!result) return missing();
  if (result.wait) return askPassword("There have been too many wrong passwords. Try again in 10 minutes.", 429);
  if (result.wrong) return askPassword("That password isn’t right. Try again.");
  return go("/" + slug, ...(result.pass ? [keepCookie(result.name, result.pass, UNLOCKED / 1000)] : []));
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
    const columns = this.sql.exec("PRAGMA table_info(sites)").toArray().map(column => column.name);
    for (const name of ["lock", "share"]) if (!columns.includes(name)) this.sql.exec("ALTER TABLE sites ADD COLUMN " + name + " TEXT");
    this.sql.exec("CREATE TABLE IF NOT EXISTS keys (name TEXT PRIMARY KEY, value TEXT NOT NULL)");
    this.sql.exec("INSERT OR IGNORE INTO keys VALUES ('visitors', ?)", hex(crypto.getRandomValues(new Uint8Array(32))));
    // QR codes. Only the number of scans is kept, never who scanned.
    this.sql.exec("CREATE TABLE IF NOT EXISTS codes (id TEXT PRIMARY KEY, owner TEXT NOT NULL, name TEXT NOT NULL, link TEXT, site TEXT, color TEXT NOT NULL, blocked INTEGER NOT NULL DEFAULT 0, added INTEGER NOT NULL, total INTEGER NOT NULL DEFAULT 0, last INTEGER)");
    this.sql.exec("CREATE INDEX IF NOT EXISTS makers ON codes (owner)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS scans (code TEXT NOT NULL, day TEXT NOT NULL, count INTEGER NOT NULL, PRIMARY KEY (code, day))");
    this.accounts = new Map();
    this.tries = new Map();
    this.visitors = new Map();
  }
  row(query, ...values) { return this.sql.exec(query, ...values).toArray()[0]; }

  // ---- Public ----
  async read(slug, cookies) {
    const site = this.row("SELECT id, owner, live, lock, share FROM sites WHERE slug=? AND live IS NOT NULL AND blocked=0", slug);
    if (!site) return null;
    const closed = await this.closed(site, cookies);
    return closed || {locked: accessOf(site) !== "link", page: JSON.parse(site.live)};
  }
  // Why this browser can't open a page yet, or nothing when it can.
  async closed(site, cookies) {
    const access = accessOf(site);
    if (access === "link") return null;
    if (access === "password") return await this.opened(site, cookies) ? null : {ask: "password"};
    const visitor = await this.visitor(cookies);
    if (!visitor) return {ask: "signin"};
    const {people, levels} = JSON.parse(site.share);
    const allowed = !visitor.blocked && (visitor.email === site.owner || people.includes(visitor.email) || visitor.levels.some(level => levels.includes(level)));
    return allowed ? null : {ask: "account", email: visitor.email};
  }
  async seal(...parts) {
    const key = await crypto.subtle.importKey("raw", text.encode(this.row("SELECT value FROM keys WHERE name='visitors'").value), {name: "HMAC", hash: "SHA-256"}, false, ["sign"]);
    return hex(await crypto.subtle.sign("HMAC", key, text.encode(parts.join("."))));
  }
  // The salt changes with every new password, so older cookies stop working.
  async pass(site, expires) { return expires + "." + await this.seal(site.id, JSON.parse(site.lock).salt, expires); }
  async opened(site, cookies) {
    const given = readCookie(cookies, "__Host-page-" + site.id);
    const expires = Number(given?.split(".")[0]);
    return expires > Date.now() && same(given, await this.pass(site, expires));
  }
  async welcome(email, sid, expires) {
    const claims = hex(text.encode(JSON.stringify({email, sid, expires})));
    return claims + "." + await this.seal("visitor", claims);
  }
  // Who is visiting, with the levels they hold now. That answer is kept for 5 minutes.
  async visitor(cookies) {
    const given = readCookie(cookies, VISITOR) || "";
    if (!/^([a-f0-9]{2})+\.[a-f0-9]{64}$/.test(given)) return null;
    const [claims, seal] = given.split(".");
    if (!same(seal, await this.seal("visitor", claims))) return null;
    const {email, sid, expires} = JSON.parse(new TextDecoder().decode(Uint8Array.from(claims.match(/../g), pair => parseInt(pair, 16))));
    if (expires <= Date.now()) return null;
    const known = this.visitors.get(claims);
    if (known?.until > Date.now()) return known;
    const {signedOut, blocked, levels, error} = await this.env.SIGNIN.check(email, sid);
    if (signedOut) return null;
    if (error || !Array.isArray(levels)) throw Error("Could not check a visitor: " + error);
    const visitor = {email, blocked, levels, until: Date.now() + CHECKED};
    for (const [key, {until}] of this.visitors) if (until <= Date.now()) this.visitors.delete(key);
    this.visitors.set(claims, visitor);
    return visitor;
  }
  async unlock(slug, typed, visitor) {
    const site = this.row("SELECT id, lock, share FROM sites WHERE slug=? AND live IS NOT NULL AND blocked=0", slug);
    if (!site) return null;
    if (accessOf(site) !== "password") return {};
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
    return {name: "__Host-page-" + site.id, pass: await this.pass(site, now + UNLOCKED)};
  }
  // Pictures are public only while a published page shows them.
  async image(id, cookies) {
    const found = this.row("SELECT images.type, images.data, sites.id, sites.owner, sites.live, sites.lock, sites.share FROM images JOIN sites ON sites.id=images.site WHERE images.id=? AND sites.live IS NOT NULL AND sites.blocked=0", id);
    if (!found || !imagesIn(JSON.parse(found.live)).includes(id) || await this.closed(found, cookies)) return null;
    return {type: found.type, data: found.data, locked: accessOf(found) !== "link"};
  }

  // Where a QR code leads now, or null.
  scan(id, count) {
    const code = this.row("SELECT codes.link, codes.site, sites.slug, sites.live IS NOT NULL AND sites.blocked=0 AS live FROM codes LEFT JOIN sites ON sites.id=codes.site WHERE codes.id=? AND codes.blocked=0", id);
    const to = code && (code.site ? code.live ? "/" + code.slug : null : code.link);
    if (!to) return null;
    if (count) this.ctx.storage.transactionSync(() => {
      const now = Date.now();
      this.sql.exec("UPDATE codes SET total=total+1, last=? WHERE id=?", now, id);
      this.sql.exec("DELETE FROM scans WHERE code=? AND day<?", id, dayOf(now - 29 * DAY));
      this.sql.exec("INSERT INTO scans VALUES (?,?,1) ON CONFLICT DO UPDATE SET count=count+1", id, dayOf(now));
    });
    return to;
  }
  codes({email}) {
    return this.sql.exec("SELECT id, name, link, site, color, blocked, total, last, (SELECT ifnull(sum(count), 0) FROM scans WHERE code=codes.id AND day>=?) AS month FROM codes WHERE owner=? ORDER BY added DESC, id",
      dayOf(Date.now() - 29 * DAY), email).toArray().map(code => ({...code, blocked: Boolean(code.blocked)}));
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
    const {email, owner, levels, error} = await response.json();
    if (error || !email) refuse(error || "Sign in again.");
    const account = {email: email.toLowerCase(), owner: owner === true, levels: owner === true && levels || [], until: Date.now() + 100000};
    for (const [key, value] of this.accounts) if (value.until < Date.now()) this.accounts.delete(key);
    this.accounts.set(token, account);
    return account;
  }
  async edit(token, action, value) {
    try {
      const account = await this.account(token);
      if (!Object.hasOwn(ACTIONS, action)) refuse("Invalid Sites action.");
      if (action.startsWith("all-") && !account.owner) refuse("Only the owner can do this.");
      // Scrambling a password can't happen inside the transaction.
      const sharing = action === "publish" ? await newSharing(account, value) : undefined;
      return this.ctx.storage.transactionSync(() => ACTIONS[action].call(this, account, value, sharing));
    } catch (error) {
      if (error instanceof Refusal) return {error: error.message};
      throw error;
    }
  }
  mine({email}, id) {
    return typeof id === "string" && this.row("SELECT * FROM sites WHERE id=? AND owner=?", id, email) || refuse("This page is no longer available.");
  }
  myCode({email}, id) {
    return typeof id === "string" && this.row("SELECT id FROM codes WHERE id=? AND owner=?", id, email) || refuse("This QR code is no longer available.");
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

// Who can open a page: "link", "password" or "people".
const accessOf = site => site.share ? "people" : site.lock ? "password" : "link";

// The sharing chosen while publishing, ready to save, or undefined to keep what the page has.
async function newSharing(account, {access, password, people, levels}) {
  // Sites tabs from before there were three choices send only a password, or null for none.
  if (access === undefined) access = password === undefined ? undefined : password === null ? "link" : "password";
  if (access === undefined) return undefined;
  if (access === "link") return {lock: null, share: null};
  if (access === "password") return {lock: password === undefined ? undefined : await newLock(password), share: null};
  if (access !== "people" || !Array.isArray(people) || !Array.isArray(levels)) refuse("Choose who can see this page.");
  if (people.length > PEOPLE) refuse("You can share a page with up to " + PEOPLE + " people.");
  const emails = [...new Set(people.map(email => String(email).trim().toLowerCase()))];
  const wrong = emails.find(email => email.length > 254 || !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(email));
  if (wrong !== undefined) refuse("Check this email address: " + wrong.slice(0, 80));
  if (levels.length && !account.owner) refuse("Only the owner of CM Apps can share a page with administrator levels.");
  const chosen = account.levels.map(({level}) => level).filter(level => levels.includes(level));
  if (chosen.length !== levels.length) refuse("Choose the administrator levels again.");
  if (!emails.length && !chosen.length) refuse(account.owner ? "Add at least one person or administrator level." : "Add at least one person.");
  // The lock is one that no password opens. An older version of this Worker doesn't know "share", and
  // would keep the page shut instead of showing it to everyone.
  return {lock: JSON.stringify({salt: crypto.randomUUID(), hash: hex(crypto.getRandomValues(new Uint8Array(32)))}),
    share: JSON.stringify({people: emails, levels: chosen})};
}

async function newLock(password) {
  if (typeof password !== "string" || password.length < 4 || password.length > 100) refuse("Use 4 to 100 characters for the password.");
  const salt = crypto.randomUUID();
  return JSON.stringify({salt, hash: await scramble(password, salt)});
}

const summary = site => ({id: site.id, title: JSON.parse(site.draft).title, slug: site.slug, live: Boolean(site.live), blocked: Boolean(site.blocked), access: accessOf(site),
  // Sites tabs from before there were three choices read this.
  locked: accessOf(site) === "password", ...(site.share && JSON.parse(site.share)),
  changed: Boolean(site.live) && site.live !== site.draft, updated: site.updated, published: site.published, revision: site.revision});
const checked = page => {
  let clean;
  try { clean = JSON.stringify(cleanPage(page)); } catch (error) { refuse(error.message); }
  return clean.length > PAGE_SIZE ? refuse("This page has too much text to save.") : clean;
};

const ACTIONS = {
  list({email, owner, levels}) {
    return {owner, levels, pages: this.sql.exec("SELECT * FROM sites WHERE owner=? ORDER BY updated DESC", email).toArray().map(summary)};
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
  publish(account, {id, slug, revision, access}, sharing) {
    const site = this.mine(account, id);
    if (site.blocked) refuse("The owner of CM Apps took this page down, so it can’t be published.");
    if (site.revision !== revision) refuse("This page was changed somewhere else. Reload to see the latest version.");
    if (typeof slug !== "string" || !SLUG.test(slug)) refuse("Use 3 to 50 letters, numbers and dashes for the address.");
    if (RESERVED.includes(slug) || this.row("SELECT id FROM sites WHERE slug=? AND id<>?", slug, id)) refuse("That address is taken. Try another one.");
    let {lock, share} = sharing || site;
    if (sharing && access === undefined && site.share) refuse("Reload Sites, then publish again. This page is shared with certain people.");
    // Without a new password, the page keeps the one it has.
    if (sharing && lock === undefined) lock = accessOf(site) === "password" ? site.lock : refuse("Choose a password.");
    this.sql.exec("UPDATE sites SET slug=?, live=draft, published=?, lock=?, share=? WHERE id=?", slug, Date.now(), lock, share, id);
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
  // ---- QR codes ----
  "code-list"(account) { return {codes: this.codes(account)}; },
  "code-save"(account, {id, name, link, site, color}) {
    if (typeof name !== "string" || !name.trim() || name.length > 80) refuse("Give this QR code a name of up to 80 characters.");
    if (typeof color !== "string" || !Object.hasOwn(COLORS, color)) refuse("Choose a color.");
    let to = null;
    if (site) this.mine(account, site);
    else {
      to = typeof link === "string" && link.length <= 2000 ? safeLink(link) : "";
      if (!/^https?:/.test(to)) refuse("Enter a web address, such as example.com/menu.");
      // One code leading to another could go around forever.
      const {hostname, pathname} = new URL(to);
      if (hostname === "pages.charlesmaus.com" && /^\/+q(\/|$)/i.test(pathname)) refuse("This link belongs to a QR code. Use the address it leads to instead.");
    }
    if (id === undefined) {
      if (this.row("SELECT count(*) AS total FROM codes WHERE owner=?", account.email).total >= CODES) refuse("You can have up to " + CODES + " QR codes. Delete one first.");
      do id = Array.from(crypto.getRandomValues(new Uint8Array(8)), byte => LETTERS[byte % LETTERS.length]).join("");
      while (this.row("SELECT id FROM codes WHERE id=?", id));
      this.sql.exec("INSERT INTO codes (id, owner, name, link, site, color, added) VALUES (?,?,?,?,?,?,?)", id, account.email, name.trim(), to, site || null, color, Date.now());
    } else {
      this.myCode(account, id);
      this.sql.exec("UPDATE codes SET name=?, link=?, site=?, color=? WHERE id=?", name.trim(), to, site || null, color, id);
    }
    return {id, codes: this.codes(account)};
  },
  "code-delete"(account, {id}) {
    this.myCode(account, id);
    this.sql.exec("DELETE FROM scans WHERE code=?", id);
    this.sql.exec("DELETE FROM codes WHERE id=?", id);
    return {codes: this.codes(account)};
  },
  // ---- The owner of CM Apps ----
  "all-codes"() {
    return {codes: this.sql.exec("SELECT codes.id, codes.owner AS email, codes.name, codes.link, codes.blocked, codes.total, sites.slug, sites.live IS NOT NULL AND sites.blocked=0 AS live FROM codes LEFT JOIN sites ON sites.id=codes.site ORDER BY codes.added DESC, codes.id").toArray()
      .map(({link, slug, live, ...code}) => ({...code, blocked: Boolean(code.blocked), target: link || (live ? "pages.charlesmaus.com/" + slug : null)}))};
  },
  "all-code-block"(account, {id, blocked}) {
    if (typeof blocked !== "boolean") refuse("Choose a QR code.");
    this.sql.exec("UPDATE codes SET blocked=? WHERE id=?", blocked ? 1 : 0, String(id));
    return ACTIONS["all-codes"].call(this);
  },
  "all-list"() {
    return {pages: this.sql.exec("SELECT * FROM sites WHERE live IS NOT NULL OR blocked=1 ORDER BY published DESC").toArray()
      .map(site => ({id: site.id, email: site.owner, title: JSON.parse(site.live || site.draft).title, slug: site.slug, blocked: Boolean(site.blocked), access: accessOf(site), published: site.published}))};
  },
  "all-block"(account, {id, blocked}) {
    if (typeof blocked !== "boolean") refuse("Choose a page.");
    this.sql.exec("UPDATE sites SET blocked=? WHERE id=?", blocked ? 1 : 0, String(id));
    return ACTIONS["all-list"].call(this);
  }
};
