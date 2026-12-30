// Makes, publishes and takes down pages with the real Worker, Apps Script code and app in a browser.
// Run npm ci and npm test here. Set SHOTS to a folder to keep screenshots.
import {Miniflare, Response as MfResponse} from "miniflare";
import {createRequire} from "node:module";
import {existsSync, readFileSync} from "node:fs";
import {extname} from "node:path";
import {fileURLToPath} from "node:url";
import assert from "node:assert/strict";
import {cleanPage, drawBody, drawStyles, safeLink} from "../sites-pages/page.js";
const require = createRequire(import.meta.url);
process.chdir(fileURLToPath(new URL("..", import.meta.url)));
const {chromium} = require("playwright");
const {context, records, authKey} = require("../verify-sessions.cjs");

// ---- What a page may hold ----
for (const [typed, link] of Object.entries({"example.com/a": "https://example.com/a", "a@example.com": "mailto:a@example.com", "(303) 555-0100": "tel:3035550100",
  "javascript:alert(1)": "", " JaVaScRiPt:alert(1)": "", "java\nscript:alert(1)": "", "data:text/html,x": "", "https://bank.com@evil.example": "", "//x": "", "vbscript:x": ""})) assert.equal(safeLink(typed), link, typed);
const attack = `"><script>alert(1)</script><img src=x onerror=alert(1)>'`;
const nasty = cleanPage({title: attack, sections: [
  {kind: "hero", heading: attack, body: attack, label: attack, link: "https://example.com/" + attack, onclick: "x"},
  {kind: "text", heading: attack, body: "- " + attack + "\n\nhttps://example.com/\"onmouseover=\"alert(1)"}, {kind: "quote", body: attack, name: attack},
  {kind: "schedule", items: [{when: attack, title: attack, body: attack}]}, {kind: "questions", items: [{title: attack, body: attack}]},
  {kind: "contact", email: attack, phone: attack.slice(0, 40), address: attack}]});
assert.equal(nasty.sections[0].onclick, undefined);
for (const tag of drawBody(nasty).match(/<[^>]*>/g)) {
  assert.match(tag, /^<\/?(section|h1|h2|p|br|ul|li|b|div|strong|a|details|summary|blockquote|footer)( (class|href|rel|data-section)="[^"<>]*")*>$/, tag);
}
for (const bad of [null, {}, {sections: [{kind: "html"}]}, {sections: [{kind: "__proto__"}]}, {sections: [{kind: "image", image: "https://x"}]}, {sections: [{kind: "text", body: 5}]},
  {sections: Array(41).fill({kind: "text"})}]) assert.throws(() => cleanPage(bad));
// A page keeps a palette only when every color is one, and draws only colors from it.
const sunset = ["#2b1b3d", "#c8456b", "#f6a54c", "#fdebd3"];
assert.deepEqual(cleanPage({sections: [], palette: {colors: sunset, main: 1, name: "x"}}).palette, {colors: sunset, main: 1});
assert.equal(cleanPage({sections: [], palette: {colors: sunset, main: 9}}).palette.main, 0);
for (const palette of [null, 5, sunset, {colors: ["#112233"]}, {colors: ["#112233", "red;}"]}, {colors: ["#112233", 5]}, {colors: Array(11).fill("#112233")}]) {
  assert.equal(cleanPage({sections: [], palette}).palette, undefined);
}
for (const background of ["light", "tint", "dark"]) {
  const styles = drawStyles(cleanPage({background, sections: [], palette: {colors: sunset, main: 1}}));
  assert.match(styles, /--accent:#[0-9a-f]{6};--second:#[0-9a-f]{6};--back:#[0-9a-f]{6};--card:#[0-9a-f]{6};/);
}

// ---- The Worker ----
const SESSION_API = "https://script.google.com/macros/s/test/exec";
let backendDown = false;
// Apps Script, and Google's answer for a code that is simply the email address.
const outboundService = async request => {
  if (new URL(request.url).hostname === "script.google.com") return backendDown ? new MfResponse("", {status: 500}) : MfResponse.json(context.doPost({postData: {contents: await request.text()}}));
  const email = new URLSearchParams(await request.text()).get("code");
  return MfResponse.json({access_token: "unused", id_token: "x." + Buffer.from(JSON.stringify({aud: "test-client", iss: "https://accounts.google.com", sub: "sub-" + email, email,
    email_verified: true, exp: Date.now() / 1000 + 3600})).toString("base64url") + ".x"});
};
const mf = new Miniflare({workers: [
  {name: "cm-sites-pages", modulesRoot: ".", modules: ["sites/worker.js", "sites-pages/page.js", "sites-pages/colors.js"].map(path => ({type: "ESModule", path})),
    compatibilityDate: "2026-01-01", bindings: {SESSION_API}, serviceBindings: {SIGNIN: {name: "cm-auth", entrypoint: "Visitors"}},
    durableObjects: {LIBRARY: {className: "Library", useSQLite: true}}, outboundService},
  {name: "cm-auth", modulesRoot: ".", modules: [{type: "ESModule", path: "auth/worker.js"}], compatibilityDate: "2026-01-01",
    bindings: {SESSION_API, CLIENT_ID: "test-client", CLIENT_SECRET: "test-secret", SIGNING_KEY: authKey, TOKEN_KEY: "ab".repeat(32)},
    durableObjects: {VAULTS: {className: "Vault", useSQLite: true}}, outboundService}
]});
const signinWorker = await mf.getWorker("cm-auth");
const session = email => {
  const key = context.platformUserKey_(email);
  records.set(key, JSON.stringify({email, ...JSON.parse(records.get(key) || "{}"), sitesInvited: true}));
  return context.newAppSession_(email, "sites", Date.now() + 3600000).token;
};
const ana = session("ana@example.com"), ben = session("ben@example.com"), quin = session("owner@example.com");
const origin = "https://pages.charlesmaus.com";
const call = (body, headers = {}) => mf.dispatchFetch(origin + "/api", {method: "POST", body: JSON.stringify(body),
  headers: {"Content-Type": "application/json", Origin: "https://sites.charlesmaus.com", ...headers}});
const api = async (token, action, value) => (await call({token, action, value})).json();
const visit = path => mf.dispatchFetch(origin + path);
assert.equal((await call({token: ana, action: "list"}, {Origin: "https://evil.example"})).status, 403);
assert.equal((await call({token: ana, action: "list"}, {Origin: origin})).status, 403);
assert.equal((await call({token: ana, action: "list"}, {"Content-Type": "text/plain"})).status, 405);
assert.match((await api("x.y", "list")).error, /Sign in/);
assert.match((await api(undefined, "list")).error, /Sign in/);
assert.match((await api(context.newAppSession_("ana@example.com", "login", Date.now() + 1e6).token, "list")).error, /Sign in/);
assert.match((await api(ana, "constructor")).error, /Invalid/);
const id = crypto.randomUUID();
let site = await api(ana, "save", {id, page: nasty});
assert.equal(site.live, false);
for (const [action, value] of [["get", {}], ["save", {page: nasty, revision: 1}], ["publish", {slug: "stolen", revision: 1}], ["unpublish", {}], ["delete", {}], ["image-add", {data: ""}]]) {
  assert.match((await api(ben, action, {id, ...value})).error, /no longer available/, action);
}
for (const slug of ["ab", "api", "a b", "-ab", "../x", "Abc", undefined]) assert.ok((await api(ana, "publish", {id, slug, revision: 1})).error, slug);
assert.equal((await visit("/nasty-page")).status, 404);
site = await api(ana, "publish", {id, slug: "nasty-page", revision: 1});
const shown = await visit("/nasty-page");
assert.equal(shown.status, 200);
assert.match(shown.headers.get("Content-Security-Policy"), /^default-src 'none'; style-src 'nonce-/);
// Only a kiosk may show it inside another page.
assert.match(shown.headers.get("Content-Security-Policy"), /frame-ancestors https:\/\/kiosk\.charlesmaus\.com$/);
assert.equal(shown.headers.get("X-Robots-Tag"), "noindex");
assert.equal(shown.headers.get("Set-Cookie"), null);
assert.doesNotMatch(await shown.text(), /<script|<img|<form/);
assert.match((await api(ana, "save", {id, page: {sections: []}, revision: 9})).error, /somewhere else/);
const second = crypto.randomUUID();
await api(ben, "save", {id: second, page: {title: "Ben", search: true, sections: [{kind: "hero", heading: "Ben"}]}});
assert.match((await api(ben, "publish", {id: second, slug: "nasty-page", revision: 1})).error, /taken/);
await api(ben, "publish", {id: second, slug: "ben-page", revision: 1});
assert.equal((await visit("/ben-page")).headers.get("X-Robots-Tag"), null);
// Pictures
const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
assert.match((await api(ben, "image-add", {id: second, data: btoa("<svg onload=alert(1)>")})).error, /JPEG/);
const {image} = await api(ben, "image-add", {id: second, data: png});
assert.equal((await visit("/image/" + image)).status, 404);
assert.equal((await api(ben, "image-get", {id: second, image})).data, png);
assert.match((await api(ana, "image-get", {id, image})).error, /no longer/);
site = await api(ben, "save", {id: second, page: {title: "Ben", sections: [{kind: "image", image}]}, revision: 1});
assert.equal(site.changed, true);
assert.equal((await visit("/image/" + image)).status, 404);
await api(ben, "publish", {id: second, slug: "ben-page", revision: site.revision});
assert.equal((await visit("/image/" + image)).headers.get("Content-Type"), "image/png");
// Passwords
const locks = async password => { site = await api(ben, "publish", {id: second, slug: "ben-page", revision: site.revision, password}); return site; };
const enter = (password, ip = "1.1.1.1") => mf.dispatchFetch(origin + "/ben-page", {method: "POST", redirect: "manual", body: new URLSearchParams({password}), headers: {"CF-Connecting-IP": ip}});
const withCookie = (path, cookie) => mf.dispatchFetch(origin + path, {headers: {Cookie: cookie}});
for (const bad of ["abc", 5, "x".repeat(101), {}]) assert.match((await locks(bad)).error, /4 to 100/);
site = (await api(ben, "list")).pages.find(page => page.id === second);
assert.equal((await locks("open sesame")).locked, true);
const door = await visit("/ben-page"), words = await door.text();
assert.equal(door.status, 401);
assert.doesNotMatch(words, /Ben|og:|<img|<script/);
assert.match(door.headers.get("Content-Security-Policy"), /form-action 'self'/);
assert.match(door.headers.get("Content-Security-Policy"), /frame-ancestors 'none'/);
assert.equal(door.headers.get("Cache-Control"), "private, no-store");
assert.equal((await visit("/image/" + image)).status, 404);
assert.equal((await enter("wrong")).status, 401);
const opened = await enter("open sesame");
assert.equal(opened.status, 303);
assert.match(opened.headers.get("Set-Cookie"), /^__Host-page-.*; Path=\/; Max-Age=604800; HttpOnly; Secure; SameSite=Lax$/);
const pass = opened.headers.get("Set-Cookie").split(";")[0];
const inside = await withCookie("/ben-page", pass);
assert.equal(inside.status, 200);
assert.equal(inside.headers.get("X-Robots-Tag"), "noindex");
assert.equal(inside.headers.get("Cache-Control"), "private, no-store");
assert.equal((await withCookie("/image/" + image, pass)).headers.get("Cache-Control"), "private, no-store");
const [name, given] = pass.split("="), [expires, seal] = given.split(".");
for (const forged of [`${Number(expires) + 1}.${seal}`, `${expires}.`, "x", `1.${seal}`, "é"]) assert.equal((await withCookie("/ben-page", encodeURI(name + "=" + forged))).status, 401, forged);
// Publishing again keeps the password, a new one shuts out old visitors, and lock data can't come from the browser.
assert.equal((await locks(undefined)).locked, true);
assert.equal((await withCookie("/ben-page", pass)).status, 200);
assert.equal((await locks("another one")).locked, true);
assert.equal((await withCookie("/ben-page", pass)).status, 401);
await api(ben, "publish", {id: second, slug: "ben-page", revision: site.revision, lock: null});
assert.equal((await visit("/ben-page")).status, 401);
assert.doesNotMatch(JSON.stringify([await api(ben, "get", {id: second}), await api(quin, "all-list")]), /salt|hash/);
assert.match((await api(ana, "publish", {id: second, slug: "ben-page", revision: site.revision, password: null})).error, /no longer/);
const guesses = await Promise.all(Array.from({length: 14}, (_, count) => enter("guess " + count, "2.2.2.2")));
assert.equal(guesses.filter(reply => reply.status === 429).length, 4);
assert.equal((await enter("another one", "2.2.2.2")).status, 429);
assert.equal((await enter("another one", "3.3.3.3")).status, 303);
assert.equal((await locks(null)).locked, false);
assert.equal((await visit("/ben-page")).status, 200);
assert.equal((await mf.dispatchFetch(origin + "/no-such-page", {method: "POST", body: "password=x"})).status, 404);
// Certain people and administrator levels
// Follows links the way a browser does, choosing `account` whenever Google asks.
const browse = async (path, account, jar = new Map()) => {
  let url = new URL(path, origin), asked = 0;
  for (let step = 0; step < 12; step++) {
    if (url.hostname === "accounts.google.com") {
      asked++;
      const back = new URL(url.searchParams.get("redirect_uri"));
      back.search = new URLSearchParams({state: url.searchParams.get("state"), ...(account ? {code: account} : {error: "access_denied"})});
      url = back;
    }
    const mine = jar.get(url.hostname) || jar.set(url.hostname, new Map()).get(url.hostname);
    const options = {redirect: "manual", headers: {Cookie: [...mine].map(pair => pair.join("=")).join("; ")}};
    if (url.hostname === "sites.charlesmaus.com") return {jar};
    const reply = await (url.hostname === "signin.charlesmaus.com" ? signinWorker.fetch(url.href, options) : mf.dispatchFetch(url, options));
    for (const cookie of reply.headers.getSetCookie()) {
      const [, name, value, age] = /^([^=]+)=([^;]*).*Max-Age=(\d+)/.exec(cookie);
      if (age === "0") mine.delete(name); else mine.set(name, value);
    }
    if (![302, 303].includes(reply.status)) return {status: reply.status, body: await reply.text(), headers: reply.headers, jar, url, asked};
    url = new URL(reply.headers.get("Location"), url);
  }
  throw Error("Too many redirects");
};
const share = async (token, values) => {
  const own = (await api(token, "list")).pages.find(page => page.slug === values.slug) || site;
  return api(token, "publish", {id: own.id, revision: own.revision, access: "people", people: [], levels: [], ...values});
};
const at = {slug: "ben-page"}, signInLink = "/signin?page=ben-page";
assert.match((await share(ben, at)).error, /at least one person/);
assert.match((await share(ben, {...at, people: ["not an address"]})).error, /Check this email/);
assert.match((await share(ben, {...at, people: Array.from({length: 101}, (_, n) => n + "@example.com")})).error, /up to 100/);
assert.match((await share(ben, {...at, people: ["a@example.com"], levels: [1]})).error, /Only the owner/);
assert.match((await share(ben, {...at, access: "everyone"})).error, /Choose who/);
assert.match((await share(ben, {...at, access: "password"})).error, /Choose a password/);
site = await share(ben, {...at, people: [" Friend@Example.com", "friend@example.com"]});
assert.deepEqual([site.access, site.people, site.levels, site.locked], ["people", ["friend@example.com"], [], false]);
const closed = await visit("/ben-page"), closedWords = await closed.text();
assert.equal(closed.status, 401);
assert.doesNotMatch(closedWords, /Ben|og:|<img|<script|<form|friend@/);
assert.match(closed.headers.get("Content-Security-Policy"), /form-action 'none'/);
assert.equal((await visit("/image/" + image)).status, 404);
assert.equal((await enter("anything")).status, 303);
assert.equal((await visit("/ben-page")).status, 401);
// Someone without a CM Apps account, someone who isn't invited, and someone who closes Google's page.
const friend = await browse(signInLink, "Friend@example.com");
assert.equal(friend.status, 200);
assert.equal(friend.url.href, origin + "/ben-page");
assert.equal(friend.headers.get("Cache-Control"), "private, no-store");
assert.equal((await browse("/image/" + image, "", friend.jar)).status, 200);
assert.equal(records.has(context.platformUserKey_("friend@example.com")), false);
assert.equal(friend.jar.get("signin.charlesmaus.com").size, 0);
const stranger = await browse(signInLink, "stranger@example.com");
assert.equal(stranger.status, 403);
assert.match(stranger.body, /isn’t shared with stranger@example.com/);
assert.doesNotMatch(stranger.body, /Ben|friend/);
assert.equal((await browse("/image/" + image, "", stranger.jar)).status, 404);
assert.equal((await browse(signInLink + "&other=1", "friend@example.com", stranger.jar)).status, 200);
assert.equal((await browse(signInLink, "")).status, 401);
assert.equal((await browse(signInLink, "ben@example.com")).status, 200, "the person who made it");
// Made-up cookies and tickets
const good = friend.jar.get("pages.charlesmaus.com").get("__Host-visitor"), [claims] = good.split(".");
const other = Buffer.from(JSON.stringify({email: "friend@example.com", expires: Date.now() + 1e9})).toString("hex");
for (const bad of [claims, other + "." + good.split(".")[1], claims + "." + "0".repeat(64), "x.y"]) assert.equal((await withCookie("/ben-page", "__Host-visitor=" + bad)).status, 401, bad);
const state = "a".repeat(32);
const began = await signinWorker.fetch("https://signin.charlesmaus.com/visit?state=" + state, {redirect: "manual"});
const stolen = await browse("https://signin.charlesmaus.com/callback?" + new URLSearchParams({code: "friend@example.com", state: new URL(began.headers.get("Location")).searchParams.get("state")}), "",
  new Map([["signin.charlesmaus.com", new Map([began.headers.getSetCookie()[0].split(";")[0].split(/=(.*)/s).slice(0, 2)])]]));
assert.equal(stolen.status, 404, "a ticket another browser asked for");
assert.equal(stolen.jar.get("pages.charlesmaus.com").has("__Host-visitor"), false);
assert.equal((await signinWorker.fetch("https://signin.charlesmaus.com/visit?state=x", {redirect: "manual"})).status, 400);
assert.equal((await signinWorker.fetch("https://signin.charlesmaus.com/redeem")).status, 404);
// Older Sites tabs can't open the page to everyone by mistake, and publishing again keeps the list.
assert.match((await locks(null)).error, /Reload Sites/);
site = (await api(ben, "list")).pages.find(page => page.id === second);
assert.deepEqual((await locks(undefined)).people, ["friend@example.com"]);
// Taking someone off the list works at once.
await share(ben, {...at, people: ["someone@example.com"]});
assert.equal((await browse("/ben-page", "", friend.jar)).status, 403);
// The owner shares with levels. Each level counts alone, and a mix counts as each of its levels.
const guide = crypto.randomUUID();
let made = await api(quin, "save", {id: guide, page: {title: "Guide", sections: [{kind: "text", heading: "Level guide"}]}});
const levelNames = (await api(quin, "list")).levels;
assert.deepEqual(levelNames.map(({name}) => name), ["Level 1", "Level 2", "Level 3", "Level 4", "Invitation reviewer", "Layout manager", "App administrator"]);
assert.deepEqual((await api(ben, "list")).levels, []);
assert.match((await api(quin, "publish", {id: guide, slug: "guide", revision: made.revision, access: "people", people: [], levels: [5]})).error, /levels again/);
const setAccount = (email, change) => {
  const key = context.platformUserKey_(email);
  records.set(key, JSON.stringify({email, ...JSON.parse(records.get(key) || "{}"), ...change}));
};
setAccount("one@example.com", {adminLevel: 1});
setAccount("three@example.com", {adminLevel: 3});
setAccount("mix@example.com", {adminLevel: -3, mix: [-1, -2]});
setAccount("banned@example.com", {adminLevel: 1, banned: true});
const opens = async levels => {
  const own = (await api(quin, "list")).pages.find(page => page.id === guide);
  assert.equal((await api(quin, "publish", {id: guide, slug: "guide", revision: own.revision, access: "people", people: ["banned@example.com"], levels})).error, undefined);
  const results = await Promise.all(["one", "three", "mix", "banned", "nobody"].map(async name => (await browse("/signin?page=guide", name + "@example.com")).status === 200 && name));
  return results.filter(Boolean).join();
};
assert.equal(await opens([1]), "one");
assert.equal(await opens([3, -2]), "three,mix");
assert.equal(await opens([-4]), "");
assert.equal(await opens([-1]), "mix");
// A CM Apps sign-in is used without asking Google again, and ends with it. A lost level closes the page.
await opens([1]);
const hub = await browse("https://signin.charlesmaus.com/start?app=sites", "one@example.com");
assert.ok(hub.jar.get("signin.charlesmaus.com").has("__Host-cm-session"));
const quiet = await browse("/signin?page=guide", "", hub.jar);
assert.deepEqual([quiet.status, quiet.asked], [200, 0]);
// The visit to a missing page signs the visitor in without checking them yet.
const later = await browse("/signin?page=no-such-page", "", hub.jar);
// What signing out does in the sign-in service.
const {sid} = JSON.parse(Buffer.from(hub.jar.get("signin.charlesmaus.com").get("__Host-cm-session").split(".")[0], "base64url"));
const vaults = await mf.getDurableObjectNamespace("VAULTS", "cm-auth");
await vaults.get(vaults.idFromName("one@example.com")).close(sid);
later.jar.get("signin.charlesmaus.com").clear();
assert.equal((await browse("/guide", "", later.jar)).status, 401, "signed out of CM Apps");
setAccount("one@example.com", {adminLevel: 0});
await opens([1, 2]);
const again = await browse("/signin?page=guide&other=1", "one@example.com");
assert.equal(again.status, 403);
backendDown = true;
const unknown = await browse("/signin?page=guide", "two@example.com");
assert.equal(unknown.status, 500);
assert.doesNotMatch(unknown.body, /Level guide/);
backendDown = false;
await api(quin, "delete", {id: guide});
site = (await api(ben, "list")).pages.find(page => page.id === second);
site = await api(ben, "publish", {id: second, slug: "ben-page", revision: site.revision, access: "link"});
assert.equal((await visit("/ben-page")).status, 200);
// Only the owner sees every page and can take one down.
assert.match((await api(ben, "all-list")).error, /Only the owner/);
assert.match((await api(ben, "all-block", {id, blocked: true})).error, /Only the owner/);
assert.equal((await api(quin, "all-list")).pages.length, 2);
await api(quin, "all-block", {id: second, blocked: true});
assert.equal((await visit("/ben-page")).status, 404);
assert.equal((await visit("/image/" + image)).status, 404);
assert.match((await api(ben, "publish", {id: second, slug: "ben-page", revision: site.revision})).error, /took this page down/);
await api(quin, "all-block", {id: second, blocked: false});
assert.equal((await visit("/ben-page")).status, 200);
// QR codes
const scan = (code, headers = {}, method = "GET") => mf.dispatchFetch(origin + "/q/" + code, {method, redirect: "manual", headers});
const makeCode = (token, values) => api(token, "code-save", {name: "Poster", color: "blue", ...values});
for (const link of ["javascript:alert(1)", "mailto:a@example.com", "", 5, undefined, "x".repeat(3000), "https://bank.com@evil.example", "https://pages.charlesmaus.com/q/abc"]) assert.ok((await makeCode(ana, {link})).error, String(link));
for (const wrong of [{name: " "}, {name: 5}, {name: "x".repeat(81)}, {color: "constructor"}, {color: undefined}]) assert.ok((await makeCode(ana, {link: "example.com", ...wrong})).error);
assert.match((await makeCode(ana, {site: second})).error, /no longer available/, "someone else's page");
const menu = await makeCode(ana, {link: "example.com/menu?a=1&b=2"});
assert.match(menu.id, /^[bcdghjkmnp-tv-z2-9]{8}$/);
const reply = await scan(menu.id);
assert.deepEqual([reply.status, reply.headers.get("Location"), reply.headers.get("Cache-Control"), reply.headers.get("Set-Cookie")], [303, "https://example.com/menu?a=1&b=2", "private, no-store", null]);
assert.equal((await scan(menu.id.toUpperCase())).status, 303);
// Link previews, checks and guesses lead on without counting.
await scan(menu.id, {"User-Agent": "Slackbot-LinkExpanding 1.0"});
await scan(menu.id, {"Sec-Purpose": "prefetch"});
await scan(menu.id, {}, "HEAD");
let [counted] = (await api(ana, "code-list")).codes;
assert.deepEqual([counted.total, counted.month, Math.abs(Date.now() - counted.last) < 60000], [2, 2, true]);
for (const missing of ["22222222", "x", menu.id + "2", "../" + menu.id]) assert.equal((await scan(missing)).status, 404, missing);
// Other people can't see, change or delete it, and it can lead somewhere else later.
assert.deepEqual((await api(ben, "code-list")).codes, []);
assert.match((await makeCode(ben, {id: menu.id, link: "evil.example"})).error, /no longer/);
assert.match((await api(ben, "code-delete", {id: menu.id})).error, /no longer/);
for (const action of ["all-codes", "all-code-block"]) assert.match((await api(ana, action, {id: menu.id, blocked: false})).error, /Only the owner/);
[counted] = (await makeCode(ana, {id: menu.id, link: "https://example.com/new"})).codes;
assert.deepEqual([counted.id, counted.total], [menu.id, 2]);
assert.equal((await scan(menu.id)).headers.get("Location"), "https://example.com/new");
// A page's code follows the page when its address changes, and stops with it.
const flyer = await makeCode(ben, {site: second});
assert.equal((await scan(flyer.id)).headers.get("Location"), "/ben-page");
site = await api(ben, "publish", {id: second, slug: "ben-moved", revision: site.revision});
assert.equal((await scan(flyer.id)).headers.get("Location"), "/ben-moved");
assert.deepEqual((await api(quin, "all-codes")).codes.map(code => [code.email, code.target]).sort(), [["ana@example.com", "https://example.com/new"], ["ben@example.com", "pages.charlesmaus.com/ben-moved"]]);
site = await api(ben, "publish", {id: second, slug: "ben-page", revision: site.revision});
await api(quin, "all-code-block", {id: menu.id, blocked: true});
assert.equal((await scan(menu.id)).status, 404);
await makeCode(ana, {id: menu.id, link: "example.com"});
assert.equal((await scan(menu.id)).status, 404, "editing doesn't turn it back on");
await api(quin, "all-code-block", {id: menu.id, blocked: false});
assert.equal((await scan(menu.id)).status, 303);
assert.deepEqual((await api(ana, "code-delete", {id: menu.id})).codes, []);
assert.equal((await scan(menu.id)).status, 404);
await api(ben, "unpublish", {id: second});
assert.equal((await scan(flyer.id)).status, 404);
assert.equal((await visit("/ben-page")).status, 404);
await api(ben, "delete", {id: second});
await api(ana, "delete", {id});
for (let count = 0; count < 20; count++) assert.ok((await api(ben, "save", {id: crypto.randomUUID(), page: {sections: []}})).id);
assert.match((await api(ben, "save", {id: crypto.randomUUID(), page: {sections: []}})).error, /up to 20/);
assert.equal((await scan(flyer.id)).status, 404, "a deleted page");
for (let count = 1; count < 50; count++) assert.ok((await makeCode(ben, {link: "example.com"})).id);
assert.match((await makeCode(ben, {link: "example.com"})).error, /up to 50/);
console.log("Passed: page contents, private drafts, pictures, addresses, other people's pages, and the owner's controls.");

// ---- The app, in a browser ----
const browser = await chromium.launch();
const types = {".html": "text/html", ".js": "text/javascript", ".css": "text/css"};
const errors = [];
async function open(token, options = {}) {
  const made = await browser.newContext({viewport: {width: 1400, height: 900}, deviceScaleFactor: process.env.SHOTS ? 2 : 1, ...options});
  made.setDefaultTimeout(8000);
  await made.addInitScript(token => { if (token && location.hostname === "sites.charlesmaus.com" && !sessionStorage.getItem("cm-apps.session")) sessionStorage.setItem("cm-apps.session", token); }, token);
  await made.route("**/*", async route => {
    const request = route.request(), url = new URL(request.url());
    if (["blob:", "data:"].includes(url.protocol)) return route.fallback();
    if (url.hostname === "accounts.google.com") {
      const back = new URL(url.searchParams.get("redirect_uri"));
      back.search = new URLSearchParams({state: url.searchParams.get("state"), code: made.account});
      return route.fulfill({status: 200, contentType: "text/html", headers: {refresh: "0;url=" + back}, body: ""});
    }
    if (url.origin === origin || url.hostname === "signin.charlesmaus.com" && request.method() === "GET") {
      const reply = await (url.origin === origin ? (...values) => mf.dispatchFetch(...values) : (...values) => signinWorker.fetch(...values))(url.href, {method: request.method(), redirect: "manual", headers: await request.allHeaders().then(({host, "content-length": length, ...rest}) =>
        Object.fromEntries(Object.entries(rest).filter(([name]) => !name.startsWith(":")))), body: request.postDataBuffer() || undefined});
      const {"content-encoding": encoding, ...headers} = Object.fromEntries(reply.headers);
      // A redirect that is filled in here would leave for the real network, so the browser gets a refresh instead.
      if ([302, 303].includes(reply.status)) return route.fulfill({status: 200, headers: {"set-cookie": reply.headers.getSetCookie().join("\n"), refresh: "0;url=" + new URL(headers.location, origin)}, contentType: "text/html", body: ""});
      return route.fulfill({status: reply.status, headers, body: Buffer.from(await reply.arrayBuffer())});
    }
    if (url.hostname === "script.google.com") return route.fulfill({json: context.doPost({postData: {contents: request.postData()}}), headers: {"Access-Control-Allow-Origin": "*"}});
    if (url.hostname === "signin.charlesmaus.com") return route.fulfill({json: {signedIn: false}, headers: {"Access-Control-Allow-Origin": "https://sites.charlesmaus.com", "Access-Control-Allow-Credentials": "true", "Access-Control-Allow-Headers": "Content-Type"}});
    // The live site doesn't serve subfolders (deployment/pages-router.js).
    const path = "sites-pages" + (url.pathname === "/" ? "/index.html" : url.pathname);
    return url.hostname === "sites.charlesmaus.com" && !url.pathname.slice(1).includes("/") && existsSync(path) ? route.fulfill({body: readFileSync(path), contentType: types[extname(path)]}) : route.fulfill({status: 404});
  });
  const page = await made.newPage();
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error" && !/40[134]/.test(message.text())) errors.push(message.text()); });
  await page.goto("https://sites.charlesmaus.com/");
  return page;
}
const shot = (page, name, full) => process.env.SHOTS && page.screenshot({path: process.env.SHOTS + "/" + name + ".png", fullPage: full});
const wide = page => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
try {
  const page = await open(ana);
  await page.getByText("You haven’t made any pages yet").waitFor();
  assert.equal(await page.locator("#all").isVisible(), false);
  await page.getByRole("button", {name: "New page"}).click();
  await shot(page, "templates");
  await page.getByRole("button", {name: /^Event/}).click();
  await page.locator("#editor").waitFor();
  const frame = page.frameLocator("#preview");
  await frame.getByRole("heading", {name: "Our event"}).waitFor();
  await page.getByLabel("Heading", {exact: true}).first().fill("Maya’s 10th birthday");
  await frame.getByRole("heading", {name: "Maya’s 10th birthday"}).waitFor();
  await page.getByLabel("Page name").fill("Maya’s birthday");
  const picture = Buffer.from(await page.evaluate(() => {
    const canvas = document.createElement("canvas"); canvas.width = 2400; canvas.height = 1100;
    const c = canvas.getContext("2d"), g = c.createLinearGradient(0, 0, 2400, 1100); g.addColorStop(0, "#f3a6c8"); g.addColorStop(1, "#6b4fb3"); c.fillStyle = g; c.fillRect(0, 0, 2400, 1100);
    for (let i = 0; i < 60; i++) { c.fillStyle = "hsl(" + i * 37 + " 80% 75% / .7)"; c.beginPath(); c.arc(i * 397 % 2400, i * 211 % 1100, 30 + i % 5 * 14, 0, 7); c.fill(); }
    return canvas.toDataURL("image/jpeg").split(",")[1];
  }), "base64");
  await page.locator("#sections input[type=file]").first().setInputFiles({name: "party.jpg", mimeType: "image/jpeg", buffer: picture});
  await page.getByRole("button", {name: "Remove picture"}).waitFor();
  await frame.locator(".hero img").waitFor();
  assert.equal(await frame.locator(".hero img").evaluate(async img => { await img.decode(); return img.naturalWidth; }), 1600);
  // The same picture, from Photo editor's files in Google Drive.
  await page.getByRole("button", {name: "Remove picture"}).click();
  await frame.locator(".hero img").waitFor({state: "detached"});
  const allow = {"Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*, Authorization"};
  await page.route("https://signin.charlesmaus.com/google", route => route.fulfill({json: {signedIn: true, token: "drive", expires: Date.now() + 3600000},
    headers: {"Access-Control-Allow-Origin": "https://sites.charlesmaus.com", "Access-Control-Allow-Credentials": "true", "Access-Control-Allow-Headers": "Content-Type"}}));
  const photo = {id: "photo1", name: "Party.jpg", mimeType: "image/jpeg", modifiedTime: "2026-12-25T00:00:00Z", size: "1000"};
  await page.route("https://www.googleapis.com/**", route => {
    const url = new URL(route.request().url());
    if (route.request().method() === "OPTIONS") return route.fulfill({status: 204, headers: allow});
    if (url.searchParams.get("alt")) return route.fulfill({headers: allow, contentType: "image/jpeg", body: picture});
    return route.fulfill({headers: allow, json: url.pathname.endsWith("/files") ? {files: [photo]} : photo});
  });
  await page.getByRole("button", {name: "From Photo editor"}).first().click();
  await page.locator(".insert-photo-list img").waitFor();
  await shot(page, "insert-photo");
  await page.getByRole("button", {name: "Party"}).click();
  await page.locator(".insert-photo").waitFor({state: "detached"});
  await frame.locator(".hero img").waitFor();
  assert.equal(await frame.locator(".hero img").evaluate(async img => { await img.decode(); return img.naturalWidth; }), 1600);
  await page.getByText(/^Saved\./).waitFor();
  await shot(page, "editor");
  // Someone without Color palettes sees only the built-in colors. With it, their palettes are there too.
  const color = page.locator("#color-choices select"), accent = () => frame.locator("html").evaluate(node => getComputedStyle(node).getPropertyValue("--accent"));
  assert.equal(await color.locator("optgroup").count(), 0);
  records.set(context.platformUserKey_("ana@example.com"), JSON.stringify({...JSON.parse(records.get(context.platformUserKey_("ana@example.com"))), palettesInvited: true}));
  const paletteToken = context.newAppSession_("ana@example.com", "palettes", Date.now() + 3600000).token;
  const paletteCall = (action, value) => context.doPost({postData: {contents: JSON.stringify({app: "palettes", token: paletteToken, action, value})}});
  const palette = {id: crypto.randomUUID(), name: "Sunset", colors: sunset};
  assert.equal(paletteCall("palettes-save", palette).error, undefined);
  await page.reload();
  await color.locator("optgroup").nth(1).waitFor({state: "attached"});
  await color.selectOption({label: "Sunset"});
  const swatches = page.locator(".sites-swatches button");
  assert.equal(await swatches.count(), 4);
  assert.equal(await page.locator(".sites-swatches [aria-pressed=true]").getAttribute("title"), "#c8456b");
  const first = await accent();
  await swatches.nth(0).click();
  await page.waitForFunction(first => getComputedStyle(document.getElementById("preview").contentDocument.documentElement).getPropertyValue("--accent") !== first, first);
  assert.equal(await accent(), "#2b1b3d");
  await swatches.nth(1).click();
  await page.getByText(/^Saved\./).waitFor();
  await shot(page, "palette");
  // The page keeps the colors after the palette is deleted.
  assert.equal(paletteCall("palettes-delete", {id: palette.id, revision: paletteCall("palettes-list").palettes[0].revision}).error, undefined);
  await page.reload();
  await color.locator("option", {hasText: "This page’s palette"}).waitFor({state: "attached"});
  assert.equal(await color.inputValue(), "kept");
  assert.equal(await accent(), first);
  await color.selectOption("purple");
  assert.equal(await swatches.count(), 0);
  await page.getByText(/^Saved\./).waitFor();
  await frame.locator(".hero img").waitFor();
  // Sections move, and typing straight after a save isn't lost.
  await page.getByRole("button", {name: "Move schedule section up"}).click();
  assert.deepEqual(await page.locator("#sections summary strong").allTextContents(), ["Big heading", "Schedule", "Text", "Questions and answers", "Contact details"]);
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute("aria-label")), "Move schedule section up");
  await page.getByLabel("Add a section").selectOption("button");
  await page.getByRole("button", {name: "Add", exact: true}).click();
  await page.locator("#sections > li").last().getByLabel("Button text").fill("See the park");
  await page.locator("#sections > li").last().getByLabel("Link").fill("javascript:alert(1)");
  await page.getByText("This isn’t a link that people can open").waitFor();
  assert.equal(await frame.locator("a.button").count(), 0);
  await page.locator("#sections > li").last().getByLabel("Link").fill("example.com/park");
  await frame.locator("a.button").waitFor();
  await page.getByRole("button", {name: "Publish", exact: true}).click();
  assert.equal(await page.getByLabel("Address").last().inputValue(), "maya-s-birthday");
  await page.locator("[name=slug]").fill("Maya Birthday");
  await shot(page, "publish");
  await page.locator("#sharing-publish").click();
  await page.locator("#sharing-link").waitFor();
  await shot(page, "published");
  await page.locator("#sharing [data-close]").click();
  const visitor = await open(null);
  await visitor.goto(origin + "/maya-birthday");
  assert.equal(await visitor.title(), "Maya’s birthday");
  assert.equal(await visitor.locator(".hero img").evaluate(async img => { await img.decode(); return img.naturalWidth; }), 1600);
  assert.equal(await visitor.locator("a.button").getAttribute("href"), "https://example.com/park");
  assert.match(await visitor.evaluate(() => getComputedStyle(document.querySelector("a.button")).backgroundColor), /rgb\(91, 58, 140\)/);
  await shot(visitor, "public", true);
  // QR codes, read back the way a phone does.
  await page.addScriptTag({path: require.resolve("jsqr")});
  const readCode = (page, picture) => page.evaluate(async source => {
    const image = new Image();
    image.src = source;
    await image.decode();
    const canvas = document.createElement("canvas"), width = canvas.width = canvas.height = 600;
    const context = canvas.getContext("2d");
    context.drawImage(image, 0, 0, width, width);
    return jsQR(context.getImageData(0, 0, width, width).data, width, width)?.data;
  }, picture);
  const downloaded = async (page, name) => {
    const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", {name}).click()]);
    return {name: file.suggestedFilename(), code: await readCode(page, `data:image/${name === "Download picture" ? "png" : "svg+xml"};base64,` + readFileSync(await file.path()).toString("base64"))};
  };
  const codeWindow = page.locator("#code"), codeStatus = page.locator("#code-status");
  await page.getByRole("button", {name: "Sharing"}).click();
  await page.locator("#page-code").click();
  assert.equal(await codeWindow.getByLabel("Page", {exact: true}).locator("option:checked").textContent(), "Maya’s birthday");
  await codeWindow.getByRole("button", {name: "Make QR code"}).click();
  await codeStatus.getByText("Your QR code is ready").waitFor();
  const partyAddress = "https://" + await page.locator("#code-address").textContent();
  assert.deepEqual(await downloaded(page, "Download picture"), {name: "maya-s-birthday-qr.png", code: partyAddress});
  assert.deepEqual(await downloaded(page, "Download for print (SVG)"), {name: "maya-s-birthday-qr.svg", code: partyAddress});
  await shot(page, "code-page");
  await page.keyboard.press("Escape");
  await page.locator("#page-code").click();
  await codeWindow.getByRole("button", {name: "Save"}).waitFor();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await visitor.goto(partyAddress);
  await visitor.waitForURL(origin + "/maya-birthday");
  await visitor.getByRole("heading", {name: "Maya’s 10th birthday"}).waitFor();
  await page.getByRole("button", {name: "All pages"}).click();
  await page.locator("#codes").getByText("1 scan · 1 in the past 30 days").waitFor();
  await page.getByRole("button", {name: "New QR code"}).click();
  await codeWindow.getByLabel("Name", {exact: true}).fill("Bake sale menu");
  await codeWindow.getByLabel("Link", {exact: true}).fill("call me");
  await codeWindow.getByRole("button", {name: "Make QR code"}).click();
  await codeStatus.getByText("Enter a web address").waitFor();
  await codeWindow.getByLabel("Link", {exact: true}).fill("example.com/menu");
  await codeWindow.getByRole("button", {name: "Make QR code"}).click();
  await codeStatus.getByText("Your QR code is ready").waitFor();
  await codeWindow.getByLabel("Link", {exact: true}).fill("example.com/new-menu");
  for (const shade of ["green", "blue", "purple", "pink", "red", "orange", "gray"]) {
    await codeWindow.getByLabel("Color").selectOption(shade);
    assert.match((await downloaded(page, "Download picture")).code, /\/q\/[a-z2-9]{8}$/, shade);
  }
  await codeWindow.getByRole("button", {name: "Save"}).click();
  await codeStatus.getByText("lead to the new place too").waitFor();
  await codeWindow.getByRole("button", {name: "Close"}).click();
  await page.locator("#codes").getByText("Leads to example.com/new-menu").waitFor();
  await shot(page, "codes-list");
  // Wi-Fi codes never leave the browser.
  const sent = [];
  page.on("request", request => sent.push(request.url()));
  await page.getByRole("button", {name: "New QR code"}).click();
  await codeWindow.getByLabel("What it’s for").selectOption("wifi");
  await codeWindow.getByLabel("Network name").fill('Café; "Home"');
  await codeWindow.getByLabel("Wi-Fi password").fill("short");
  assert.equal(await page.locator("#code-result").isVisible(), false);
  await codeWindow.getByLabel("Wi-Fi password").fill("pa\\ss:w,rd9");
  assert.deepEqual(await downloaded(page, "Download picture"), {name: "cafe-home-wifi-qr.png", code: 'WIFI:T:WPA;S:Café\\; \\"Home\\";P:pa\\\\ss\\:w\\,rd9;;'});
  await shot(page, "code-wifi");
  await codeWindow.getByLabel("Security").selectOption("open");
  await codeWindow.getByLabel("This network is hidden").check();
  assert.equal((await downloaded(page, "Download picture")).code, 'WIFI:T:nopass;S:Café\\; \\"Home\\";H:true;;');
  await page.keyboard.press("Enter");
  await codeWindow.getByRole("button", {name: "Close"}).click();
  await page.waitForFunction(() => document.querySelector("#code-password").value === "" && !document.querySelector("#code-picture svg"));
  assert.deepEqual(sent.filter(url => /^http/.test(url)), []);
  assert.equal(await page.locator("#codes > li").count(), 2);
  await page.getByRole("button", {name: "Delete Bake sale menu"}).click();
  await page.getByRole("button", {name: /^Printed copies stop working/}).click();
  await page.waitForFunction(() => document.querySelectorAll("#codes > li").length === 1);
  await page.getByRole("button", {name: "Edit Maya’s birthday"}).click();
  await page.locator("#editor").waitFor();
  // Later edits stay private until published.
  await page.locator("#sections > li").first().getByLabel("Heading", {exact: true}).fill("Maya turns 10");
  await page.getByText(/^Saved\. Publish/).waitFor();
  await visitor.reload();
  assert.equal(await visitor.locator("h1").textContent(), "Maya’s 10th birthday");
  await page.getByRole("button", {name: "Publish changes"}).first().click();
  await page.locator("#saved", {hasText: "Published."}).waitFor();
  await visitor.reload();
  assert.equal(await visitor.locator("h1").textContent(), "Maya turns 10");
  // Leaving right after typing still saves, and the link reopens the same page.
  await page.locator("#sections > li").first().getByLabel("Heading", {exact: true}).fill("Maya is ten");
  await page.getByRole("button", {name: "All pages"}).click();
  await page.getByText("newer changes that aren’t public yet").waitFor();
  await shot(page, "list");
  await page.goBack();
  await frame.getByRole("heading", {name: "Maya is ten"}).waitFor();
  assert.equal(await frame.locator(".hero img").evaluate(async img => { await img.decode(); return img.naturalWidth; }), 1600);
  await page.reload();
  await frame.getByRole("heading", {name: "Maya is ten"}).waitFor();

  // A password, in a browser
  await page.getByRole("button", {name: "Sharing"}).click();
  await page.getByLabel("Who can see it").selectOption("password");
  assert.equal(await page.locator("[name=search]").isDisabled(), true);
  await page.locator("#sharing-publish").click();
  assert.equal(await page.locator("#page-password").evaluate(field => field.validity.valueMissing), true);
  await page.locator("#page-password").fill("cake at four");
  await shot(page, "password-owner");
  await page.locator("#sharing-publish").click();
  await page.getByText("Send people the link and the password").waitFor();
  await page.locator("#sharing [data-close]").click();
  await visitor.reload();
  assert.equal(await visitor.title(), "This page needs a password");
  await visitor.getByLabel("Password").fill("nope");
  await visitor.getByRole("button", {name: "Open page"}).click();
  await visitor.getByText("That password isn’t right").waitFor();
  await shot(visitor, "password-visitor");
  const small = await open(null, {viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true});
  await small.goto(origin + "/maya-birthday");
  assert.ok(await wide(small) <= 0);
  await shot(small, "password-phone");
  await visitor.getByLabel("Password").fill("cake at four");
  await visitor.getByRole("button", {name: "Open page"}).click();
  await visitor.getByRole("heading", {name: "Maya is ten"}).waitFor();
  assert.equal(await visitor.locator(".hero img").evaluate(async img => { await img.decode(); return img.naturalWidth; }), 1600);
  await page.getByRole("button", {name: "Sharing"}).click();
  assert.equal(await page.getByLabel("Who can see it").inputValue(), "password");
  await page.getByLabel("Who can see it").selectOption("people");
  await page.locator("#sharing-publish").click();
  await page.getByText("Add at least one person.").waitFor();
  await page.getByLabel("People", {exact: true}).fill("grandma@example.com, uncle@example.com");
  assert.equal(await page.locator("#page-levels").isVisible(), false);
  await page.locator("#sharing-publish").click();
  await page.getByText("Published. Send people the link.").waitFor();
  assert.equal(await page.getByLabel("People", {exact: true}).inputValue(), "grandma@example.com\nuncle@example.com");
  await small.goto(origin + "/maya-birthday");
  assert.ok(await wide(small) <= 0);
  await shot(small, "people-phone");
  small.context().account = "stranger@example.com";
  await small.getByRole("link", {name: "Sign in with Google"}).click();
  await small.getByText("isn’t shared with stranger@example.com").waitFor();
  assert.ok(await wide(small) <= 0);
  await shot(small, "people-refused");
  small.context().account = "uncle@example.com";
  await small.getByRole("link", {name: "Use another account"}).click();
  await small.getByRole("heading", {name: "Maya is ten"}).waitFor();
  assert.equal(await small.locator(".hero img").evaluate(async img => { await img.decode(); return img.naturalWidth; }), 1600);
  await page.getByLabel("Who can see it").selectOption("link");
  await page.locator("#sharing-publish").click();
  await page.locator("#sharing-status", {hasText: "Published."}).waitFor();
  await page.locator("#sharing [data-close]").click();
  await small.context().clearCookies();
  await small.reload();
  await small.getByRole("heading", {name: "Maya is ten"}).waitFor();

  // The owner of CM Apps also gets administrator levels
  const chief = await open(quin);
  await chief.getByRole("button", {name: "New page"}).click();
  await chief.getByRole("button", {name: /^Event/}).click();
  await chief.locator("#editor").waitFor();
  await chief.locator("#publish").click();
  await chief.getByLabel("Who can see it").selectOption("people");
  await chief.getByLabel("Level 1").check();
  await chief.getByLabel("Layout manager").check();
  await shot(chief, "people-owner");
  await chief.locator("#sharing-publish").click();
  await chief.getByText("Published. Send people the link.").waitFor();
  await chief.reload();
  await chief.getByRole("button", {name: "Sharing"}).click();
  assert.deepEqual(await chief.locator("#page-levels input:checked").evaluateAll(boxes => boxes.map(box => box.value)), ["1", "-2"]);

  // Phones
  const phone = await open(ana, {viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true});
  await phone.getByRole("button", {name: "Edit Maya’s birthday"}).waitFor();
  assert.ok(await wide(phone) <= 0);
  await shot(phone, "phone-list");
  await phone.getByRole("button", {name: "Open Maya’s birthday"}).click();
  await phone.locator("#code-picture svg").waitFor();
  assert.ok(await wide(phone) <= 0);
  await shot(phone, "phone-code");
  await phone.locator("#code [data-close]").click();
  await phone.getByRole("button", {name: "Edit Maya’s birthday"}).click();
  await phone.locator("#editor").waitFor();
  assert.ok(await wide(phone) <= 0);
  await shot(phone, "phone-edit");
  await phone.getByRole("button", {name: "Preview"}).click();
  await phone.frameLocator("#preview").getByRole("heading", {name: "Maya is ten"}).waitFor();
  await shot(phone, "phone-preview");
  await phone.goto(origin + "/maya-birthday");
  assert.ok(await wide(phone) <= 0);
  await shot(phone, "phone-public", true);

  // The owner takes the page down.
  const boss = await open(quin);
  const take = boss.getByRole("button", {name: /Take down: Maya/});
  await take.waitFor();
  await boss.getByText("Everyone’s QR codes").click();
  await shot(boss, "owner", true);
  await take.click();
  await take.click();
  await boss.getByRole("button", {name: /^Allow again/}).waitFor();
  await visitor.reload();
  await visitor.getByText("This page isn’t available").waitFor();
  await boss.getByRole("button", {name: /^Allow again/}).click();
  await take.waitFor();
  // Its owner takes it down from Sharing, then deletes a section and the whole page.
  await page.getByRole("button", {name: "Sharing"}).click();
  await page.locator("#unpublish").click();
  await page.locator("#unpublish").click();
  await page.getByText("Taken down.").waitFor();
  await page.locator("#sharing [data-close]").click();
  await page.getByRole("button", {name: "Delete section"}).click();
  await page.getByRole("button", {name: "Click again to delete"}).click();
  assert.equal(await page.locator("#sections > li").count(), 5);
  await page.getByRole("button", {name: "All pages"}).click();
  await page.getByRole("button", {name: "Delete Maya’s birthday"}).first().click();
  await page.getByRole("button", {name: /^Click again to delete/}).click();
  await page.getByText("You haven’t made any pages yet").waitFor();
  await page.getByText("Its page was deleted").waitFor();
  const stranger = await open(null);
  await stranger.getByText("Sites is invite-only").waitFor();
  assert.deepEqual(errors, []);
  console.log("Passed: making, publishing, editing and taking down a page in a browser, on a computer and a phone.");
} catch (error) {
  if (errors.length) console.error("Page errors:", errors);
  throw error;
} finally {
  await browser.close();
  await mf.dispose();
}
