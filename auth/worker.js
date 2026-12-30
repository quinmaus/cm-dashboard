// One Google sign-in for every CM Apps site. A host-only cookie identifies the
// browser. Google refresh tokens are encrypted in one Durable Object per
// account and never leave this Worker; sites get short-lived access tokens.
import {DurableObject, WorkerEntrypoint} from "cloudflare:workers";

const DAY = 86400000;
const SESSION = 30 * DAY;
const VAULT = 180 * DAY;
const COOKIE = "__Host-cm-session";
const FLOW = "__Host-cm-flow-";
const scopeUrl = "https://www.googleapis.com/auth/";
// The Google permission behind each feature, and the sites that may use it.
const NEEDS = {
  drive: {scope: "drive.file", apps: ["document", "spreadsheet", "presentation", "pdf", "scanner", "compare", "photo", "video", "audio", "beats", "diagrams", "citations", "flashcards", "forms", "drop", "sites", "letters", "email", "login"]},
  calendar: {scope: "calendar.events.owned", apps: ["cal"]},
  send: {scope: "gmail.send", apps: ["login", "messaging"]},
  mail: {scope: "gmail.modify", apps: ["email"]}
};
const hosts = {login: "login", cal: "cal", checklist: "checklist", messaging: "messaging", walkie: "walkie", schedule: "schedule", kiosk: "kiosk", forms: "forms", drop: "drop", boxoffice: "boxoffice",
  email: "email", motivation: "motivation", sites: "sites", signs: "signs", inventory: "inventory", checkout: "checkout", letters: "letters", shop: "shop", cars: "cars", focus: "focus", countdowns: "countdowns", guestbook: "guestbook", memories: "memories", money: "money", home: "errands", recipes: "recipes",
  planning: "notes", meetings: "meetings", school: "school", flashcards: "flashcards", projects: "projects", albums: "albums", resume: "resume", games: "games", songs: "songs", scoreboard: "scoreboard", serving: "serving", booth: "booth", document: "document", spreadsheet: "spreadsheet", presentation: "presentation", pdf: "pdf", convert: "convert", scanner: "scanner", compare: "compare", photo: "photo", palettes: "palettes", video: "video", audio: "audio", podcast: "podcast", beats: "beats", diagrams: "diagrams",
  citations: "citations"};
const origins = Object.fromEntries(Object.entries(hosts).map(([app, host]) => [app, "https://" + host + ".charlesmaus.com"]));

const text = new TextEncoder();
const base64 = bytes => btoa(Array.from(new Uint8Array(bytes), n => String.fromCharCode(n)).join(""))
  .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unbase64 = value => Uint8Array.from(atob(value.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
const random = (size = 24) => base64(crypto.getRandomValues(new Uint8Array(size)));
// Both keys are 64 hexadecimal characters.
const checkedKey = value => {
  if (!/^[a-f0-9]{64}$/.test(value || "")) throw Error("A signing or encryption key is not configured.");
  return value;
};
const hexKey = value => Uint8Array.from(checkedKey(value).match(/../g), pair => parseInt(pair, 16));

// gmail.modify also covers sending.
const covers = (scopes, need) => scopes.includes(scopeUrl + NEEDS[need].scope) ||
  need === "send" && scopes.includes(scopeUrl + NEEDS.mail.scope);

async function mac(env, purpose, payload) {
  const key = await crypto.subtle.importKey("raw", text.encode(checkedKey(env.SIGNING_KEY)), {name: "HMAC", hash: "SHA-256"}, false, ["sign"]);
  return base64(await crypto.subtle.sign("HMAC", key, text.encode(purpose + "." + payload)));
}
async function sign(env, purpose, claims) {
  const payload = base64(text.encode(JSON.stringify(claims)));
  return payload + "." + await mac(env, purpose, payload);
}
async function unsign(env, purpose, value) {
  if (typeof value !== "string" || !/^[\w-]+\.[\w-]{43}$/.test(value)) return null;
  const [payload, signature] = value.split(".");
  const expected = text.encode(await mac(env, purpose, payload));
  if (!crypto.subtle.timingSafeEqual(expected, text.encode(signature))) return null;
  const claims = JSON.parse(new TextDecoder().decode(unbase64(payload)));
  return claims.expires > Date.now() ? claims : null;
}

function cookie(request, name) {
  for (const part of (request.headers.get("Cookie") || "").split(";")) {
    const at = part.indexOf("=");
    if (part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
}
const setCookie = (name, value, age) =>
  name + "=" + value + "; Path=/; Max-Age=" + age + "; HttpOnly; Secure; SameSite=Lax";

// Lets the editors open without internet while this browser is signed in. Every
// CM Apps site can read it, so it holds a code for the account, not the address,
// and it never signs anyone in.
const deviceCookie = (value, age) => "cm-device=" + value + "; Domain=charlesmaus.com; Path=/; Max-Age=" + age + "; Secure; SameSite=Lax";

const vault = (env, email) => env.VAULTS.get(env.VAULTS.idFromName(email));

async function signedIn(request, env) {
  const claims = await unsign(env, "session", cookie(request, COOKIE));
  return claims && await vault(env, claims.email).has(claims.sid) ? claims : null;
}

// Asks the Apps Script session API for something on behalf of a verified account.
async function appsScript(env, action, value) {
  const assertion = await sign(env, "assertion", {...value, action, expires: Date.now() + 120000});
  const response = await fetch(env.SESSION_API, {method: "POST", headers: {"Content-Type": "text/plain"},
    body: JSON.stringify({app: "login", action, value: {assertion}})});
  if (!response.ok) throw Error("Could not reach CM Apps. Try again.");
  return response.json();
}

function page(title, body, status = 200, cookies = [], script = "") {
  const nonce = random(16);
  const headers = new Headers({"Content-Type": "text/html;charset=UTF-8", "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; style-src 'nonce-" + nonce + "'; script-src 'nonce-" + nonce +
      "'; frame-ancestors 'none'; base-uri 'none'"});
  for (const value of cookies) headers.append("Set-Cookie", value);
  return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} | CM Apps</title>
<style nonce="${nonce}">body{font:1rem/1.55 system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;padding:1.25rem;box-sizing:border-box;color-scheme:light dark}main{max-width:28rem}</style>
<main><h1>${title}</h1><p>${body}</p><p><a href="https://login.charlesmaus.com/">Back to CM Apps</a></p></main>${script && `<script nonce="${nonce}">${script}</script>`}</html>`, {status, headers});
}
function redirect(url, cookies = []) {
  const headers = new Headers({Location: String(url), "Cache-Control": "no-store", "Referrer-Policy": "no-referrer"});
  for (const value of cookies) headers.append("Set-Cookie", value);
  return new Response(null, {status: 302, headers});
}

// Sends the browser to Google. The first step only identifies the account; the
// second asks for the permissions that account's apps need.
async function toGoogle(env, flow, cookies = []) {
  const state = random(), verifier = random(32);
  const scopes = flow.needs ? flow.needs.map(need => scopeUrl + NEEDS[need].scope) : [];
  const value = await sign(env, "flow", {...flow, state, verifier, expires: Date.now() + 1200000});
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: env.CLIENT_ID, redirect_uri: env.REDIRECT || "https://signin.charlesmaus.com/callback",
    response_type: "code", scope: ["openid", "email", ...scopes].join(" "), state,
    code_challenge: base64(await crypto.subtle.digest("SHA-256", text.encode(verifier))), code_challenge_method: "S256",
    ...(flow.needs ? {access_type: "offline", prompt: "consent", include_granted_scopes: "true", login_hint: flow.email}
      : {access_type: "online", prompt: "select_account"})
  });
  return redirect(url, [...cookies, setCookie(FLOW + state, value, 1200)]);
}

// An event invitation link gives Calendar to whoever opens it.
const invitation = (app, id) => app === "cal" && /^[\w-]{1,100}$/.test(id || "") ? id : undefined;

async function start(request, env) {
  const params = new URL(request.url).searchParams;
  const app = params.get("app"), need = params.get("need");
  if (!Object.hasOwn(origins, app)) return page("Sign-in could not start", "Open the app again and retry.", 400);
  if (need && !(Object.hasOwn(NEEDS, need) && NEEDS[need].apps.includes(app))) {
    return page("Sign-in could not start", "That app does not use this Google permission.", 400);
  }
  let back;
  try { back = new URL(params.get("return") || "/", origins[app]); } catch {}
  if (!back || back.origin !== origins[app]) back = new URL(origins[app]);
  const flow = {app, back: back.href.slice(0, 2000), popup: params.get("popup") === "1"};
  const session = need && await signedIn(request, env);
  if (session) return toGoogle(env, {...flow, needs: await wanted(env, session.email, need), email: session.email, sub: session.sub});
  return toGoogle(env, {...flow, need: need || undefined});
}

// Someone opening a Sites page that is shared with certain people. They may have no CM Apps account,
// so this only says who they are. A CM Apps sign-in in this browser is used when there is one.
const PAGES = "https://pages.charlesmaus.com/signin/done";
async function visit(request, env) {
  const params = new URL(request.url).searchParams, state = params.get("state") || "";
  if (!/^[\w-]{32}$/.test(state)) return page("Sign-in could not start", "Open the page’s link again and retry.", 400);
  const session = params.get("other") !== "1" && await signedIn(request, env);
  return session ? admit(env, {state, email: session.email, sid: session.sid}) : toGoogle(env, {visit: state, back: PAGES});
}
async function admit(env, visitor, cookies) {
  return redirect(PAGES + "?ticket=" + await sign(env, "visit", {...visitor, expires: Date.now() + 120000}), cookies);
}

// Only the Worker in sites/ can call this, through its service binding. It has no web address.
export class Visitors extends WorkerEntrypoint {
  redeem(ticket) { return unsign(this.env, "visit", ticket); }
  async check(email, sid) {
    if (sid && !await vault(this.env, email).has(sid)) return {signedOut: true};
    return appsScript(this.env, "auth-visitor", {email});
  }
}

// Permissions to ask for together: the one requested plus any already granted.
async function wanted(env, email, need) {
  const {scopes} = await vault(env, email).status();
  return Object.keys(NEEDS).filter(name => name === need || scopes.includes(scopeUrl + NEEDS[name].scope));
}

async function callback(request, env) {
  const params = new URL(request.url).searchParams;
  const state = params.get("state") || "";
  const flow = /^[\w-]{32}$/.test(state) && await unsign(env, "flow", cookie(request, FLOW + state));
  if (!flow || flow.state !== state) return page("Sign-in expired", "Open the app again and sign in.", 400);
  const done = [setCookie(FLOW + state, "", 0)];
  if (params.get("error") || !params.get("code")) {
    // Declining the extra permissions still signs the account in.
    if (flow.needs && flow.fresh) {
      await vault(env, flow.email).asked(flow.needs);
      return finish(env, flow, done);
    }
    return flow.popup ? page("Permission not granted", "You can close this window.", 200, done, "window.close()") : redirect(flow.back, done);
  }
  const response = await fetch("https://oauth2.googleapis.com/token", {method: "POST", body: new URLSearchParams({
    client_id: env.CLIENT_ID, client_secret: env.CLIENT_SECRET, code: params.get("code"), code_verifier: flow.verifier,
    grant_type: "authorization_code", redirect_uri: env.REDIRECT || "https://signin.charlesmaus.com/callback"
  })});
  const tokens = await response.json().catch(() => ({}));
  if (!response.ok || !tokens.id_token) {
    console.error("Google code exchange failed", response.status, tokens.error);
    return page("Sign-in did not finish", "Google did not confirm the sign-in. Open the app again and retry.", 502, done);
  }
  // This token came straight from Google over HTTPS, so its claims can be read without checking the signature.
  const identity = JSON.parse(new TextDecoder().decode(unbase64(tokens.id_token.split(".")[1])));
  if (identity.aud !== env.CLIENT_ID || !["https://accounts.google.com", "accounts.google.com"].includes(identity.iss) ||
      !identity.email || !identity.email_verified || identity.exp * 1000 < Date.now()) {
    return page("Sign-in did not finish", "Google did not share a verified email address.", 403, done);
  }
  const email = identity.email.toLowerCase();
  if (flow.visit) return admit(env, {state: flow.visit, email}, done);
  if (flow.email && (flow.email !== email || flow.sub !== identity.sub)) {
    return page("Different Google account", "Choose the same Google account you use for CM Apps, then try again.", 403, done);
  }
  const mine = vault(env, email);
  if (flow.needs) {
    await mine.store(email, identity.sub, tokens.refresh_token, tokens.scope || "", flow.needs);
    return finish(env, flow, done);
  }
  const {scopes, asked} = await mine.identify(identity.sub);
  const account = await appsScript(env, "auth-needs", {email, invite: invitation(flow.app, new URL(flow.back).searchParams.get("invite"))});
  if (account.error) return page("Sign-in is unavailable", escape(account.error), 403, done);
  const missing = account.needs.filter(need => Object.hasOwn(NEEDS, need) && !covers(scopes, need) &&
    (need === flow.need || !asked.includes(need)));
  const next = {...flow, email, sub: identity.sub, fresh: true};
  if (!missing.length) return finish(env, next, done);
  const all = Object.keys(NEEDS).filter(need => missing.includes(need) || scopes.includes(scopeUrl + NEEDS[need].scope));
  // Mail access already covers sending, so Google shows one Gmail permission.
  return toGoogle(env, {...next, needs: all.filter(need => need !== "send" || !all.includes("mail"))}, done);
}
const escape = value => String(value).replace(/[&<>"]/g, c => "&#" + c.charCodeAt(0) + ";");

async function finish(env, flow, cookies) {
  if (flow.fresh) {
    const sid = random(), expires = Date.now() + SESSION;
    await vault(env, flow.email).open(sid, expires);
    cookies = [...cookies, setCookie(COOKIE, await sign(env, "session", {email: flow.email, sub: flow.sub, sid, expires}), SESSION / 1000)];
  }
  return flow.popup ? page("You’re all set", "You can close this window.", 200, cookies, "window.close()") : redirect(flow.back, cookies);
}

async function api(path, request, env, ctx) {
  const origin = request.headers.get("Origin");
  const app = Object.keys(origins).find(name => origins[name] === origin);
  if (!app) return new Response(null, {status: 403});
  const headers = {"Access-Control-Allow-Origin": origin, "Access-Control-Allow-Credentials": "true", Vary: "Origin", "Cache-Control": "no-store"};
  if (request.method === "OPTIONS") {
    return new Response(null, {status: 204, headers: {...headers, "Access-Control-Allow-Methods": "POST",
      "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Max-Age": "86400"}});
  }
  // The JSON content type forces a preflight, so other sites cannot send these requests.
  if (request.method !== "POST" || request.headers.get("Content-Type") !== "application/json") return new Response(null, {status: 405, headers});
  try { return await apiReply(path, app, request, env, ctx, headers); }
  catch (error) {
    console.error(path, error.message);
    return Response.json({signedIn: true, error: "CM Apps sign-in is unavailable right now. Try again in a minute."}, {headers});
  }
}

async function apiReply(path, app, request, env, ctx, headers) {
  const reply = (body, cookies = []) => {
    const all = new Headers(headers);
    for (const value of cookies) all.append("Set-Cookie", value);
    return Response.json(body, {headers: all});
  };
  const session = await signedIn(request, env);
  const body = await request.json().catch(() => ({}));
  if (path === "/signout") {
    if (session) {
      await vault(env, session.email).close(session.sid);
      ctx.waitUntil(appsScript(env, "auth-signout", {email: session.email, parent: session.sid}).catch(console.error));
    }
    return reply({}, [setCookie(COOKIE, "", 0), deviceCookie("", 0)]);
  }
  if (!session) return reply({signedIn: false}, [deviceCookie("", 0)]);
  if (path === "/status") return reply({signedIn: true});
  if (path === "/session") {
    const device = deviceCookie(await mac(env, "device", session.email), Math.floor((session.expires - Date.now()) / 1000));
    return reply({signedIn: true, ...await appsScript(env, "auth-session",
      {email: session.email, app, parent: session.sid, until: session.expires, invite: invitation(app, body?.invite), phone: body?.phone === true})}, [device]);
  }
  if (path === "/access") return reply({signedIn: true, ...await appsScript(env, "auth-access", {email: session.email, phone: body?.phone === true})});
  if (path === "/google") {
    const need = body?.need;
    if (!Object.hasOwn(NEEDS, need) || !NEEDS[need].apps.includes(app)) return reply({signedIn: true, error: "This app cannot use that Google permission."});
    return reply({signedIn: true, email: session.email, ...await vault(env, session.email).access(session.email, need)});
  }
  return new Response(null, {status: 404, headers});
}

export default {
  async fetch(request, env, ctx) {
    const {pathname} = new URL(request.url);
    try {
      if (request.method === "GET" && pathname === "/start") return await start(request, env);
      if (request.method === "GET" && pathname === "/visit") return await visit(request, env);
      if (request.method === "GET" && pathname === "/callback") return await callback(request, env);
      if (["/session", "/access", "/google", "/signout", "/status"].includes(pathname)) return await api(pathname, request, env, ctx);
      if (request.method === "POST" && pathname === "/verify") {
        // Apps Script confirms here that an assertion really came from this service.
        const value = (await request.text()).slice(0, 4096);
        return new Response(null, {status: await unsign(env, "assertion", value) ? 204 : 403});
      }
      return page("CM Apps sign-in", "Open an app to sign in.", pathname === "/" ? 200 : 404);
    } catch (error) {
      console.error(pathname, error.message);
      return page("Something went wrong", "Sign-in is unavailable right now. Try again in a minute.", 500);
    }
  }
};

export class Vault extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.setup();
    this.kv = ctx.storage.kv;
    this.tokens = new Map();
  }
  setup() { this.sql.exec("CREATE TABLE IF NOT EXISTS sessions (sid TEXT PRIMARY KEY, expires INTEGER)"); }
  // An account nobody has used for 180 days is erased, including its Google permission.
  touch() { return this.ctx.storage.setAlarm(Date.now() + VAULT); }
  async alarm() { await this.ctx.storage.deleteAll(); this.tokens.clear(); this.setup(); }

  has(sid) { return this.sql.exec("SELECT sid FROM sessions WHERE sid=? AND expires>?", sid, Date.now()).toArray().length > 0; }
  async open(sid, expires) {
    this.sql.exec("DELETE FROM sessions WHERE expires<=?", Date.now());
    this.sql.exec("INSERT INTO sessions VALUES (?,?)", sid, expires);
    await this.touch();
  }
  close(sid) { this.sql.exec("DELETE FROM sessions WHERE sid=?", sid); }

  status() { return {scopes: this.kv.get("scopes") || [], asked: this.kv.get("asked") || []}; }
  forget() {
    this.tokens.clear();
    for (const key of ["refresh", "scopes", "asked"]) this.kv.delete(key);
  }
  // An address that moved to another Google account must not inherit its permissions or sign-ins.
  identify(sub) {
    if (this.kv.get("sub") !== sub) {
      this.forget();
      this.sql.exec("DELETE FROM sessions");
      this.kv.put("sub", sub);
    }
    return this.status();
  }
  asked(needs) { this.kv.put("asked", [...new Set([...this.status().asked, ...needs])]); }

  key() { return crypto.subtle.importKey("raw", hexKey(this.env.TOKEN_KEY), "AES-GCM", false, ["encrypt", "decrypt"]); }
  async store(email, sub, refresh, scope, needs) {
    this.identify(sub);
    this.asked(needs);
    if (!refresh) return;
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt({name: "AES-GCM", iv, additionalData: text.encode(email)}, await this.key(), text.encode(refresh));
    this.tokens.clear();
    this.kv.put("refresh", {iv: base64(iv), data: base64(data)});
    this.kv.put("scopes", scope.split(" ").filter(value => value.startsWith(scopeUrl)));
    await this.touch();
  }
  async access(email, need) {
    const saved = this.kv.get("refresh");
    if (!saved || !covers(this.status().scopes, need)) return {needed: true};
    const scope = scopeUrl + (this.status().scopes.includes(scopeUrl + NEEDS[need].scope) ? NEEDS[need] : NEEDS.mail).scope;
    const cached = this.tokens.get(scope);
    if (cached?.expires > Date.now() + 300000) return cached;
    const refresh = new TextDecoder().decode(await crypto.subtle.decrypt(
      {name: "AES-GCM", iv: unbase64(saved.iv), additionalData: text.encode(email)}, await this.key(), unbase64(saved.data)));
    // Each site gets a token for its own permission only.
    const response = await fetch("https://oauth2.googleapis.com/token", {method: "POST", body: new URLSearchParams({
      client_id: this.env.CLIENT_ID, client_secret: this.env.CLIENT_SECRET, refresh_token: refresh, grant_type: "refresh_token", scope})});
    const result = await response.json().catch(() => ({}));
    if (result.error === "invalid_grant") {
      // Google ended the permission: revoked, expired, or the password changed.
      if (this.kv.get("refresh")?.data === saved.data) this.forget();
      return {needed: true};
    }
    if (!response.ok || !result.access_token) {
      console.error("Google token refresh failed", response.status, result.error);
      return {error: "Google is not responding right now. Try again in a minute."};
    }
    const token = {token: result.access_token, expires: Date.now() + Number(result.expires_in) * 1000};
    this.tokens.set(scope, token);
    await this.touch();
    return token;
  }
}
