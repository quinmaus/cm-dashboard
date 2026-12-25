// Makes, publishes and takes down pages with the real Worker, Apps Script code and app in a browser.
// Run npm ci and npm test here. Set SHOTS to a folder to keep screenshots.
import {Miniflare, Response as MfResponse} from "miniflare";
import {createRequire} from "node:module";
import {existsSync, readFileSync} from "node:fs";
import {extname} from "node:path";
import {fileURLToPath} from "node:url";
import assert from "node:assert/strict";
import {cleanPage, drawBody, safeLink} from "../sites-pages/page.js";
const require = createRequire(import.meta.url);
process.chdir(fileURLToPath(new URL("..", import.meta.url)));
const {chromium} = require("playwright");
const {context, records} = require("../verify-sessions.cjs");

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

// ---- The Worker ----
const mf = new Miniflare({modulesRoot: ".", modules: ["sites/worker.js", "sites-pages/page.js"].map(path => ({type: "ESModule", path})),
  compatibilityDate: "2026-01-01", bindings: {SESSION_API: "https://script.google.com/macros/s/test/exec"},
  durableObjects: {LIBRARY: {className: "Library", useSQLite: true}},
  outboundService: async request => MfResponse.json(context.doPost({postData: {contents: await request.text()}}))});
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
await api(ben, "unpublish", {id: second});
assert.equal((await visit("/ben-page")).status, 404);
await api(ben, "delete", {id: second});
await api(ana, "delete", {id});
for (let count = 0; count < 20; count++) assert.ok((await api(ben, "save", {id: crypto.randomUUID(), page: {sections: []}})).id);
assert.match((await api(ben, "save", {id: crypto.randomUUID(), page: {sections: []}})).error, /up to 20/);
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
    if (url.origin === origin) {
      const reply = await mf.dispatchFetch(url, {method: request.method(), redirect: "manual", headers: await request.allHeaders().then(({host, "content-length": length, ...rest}) =>
        Object.fromEntries(Object.entries(rest).filter(([name]) => !name.startsWith(":")))), body: request.postDataBuffer() || undefined});
      const {"content-encoding": encoding, ...headers} = Object.fromEntries(reply.headers);
      // A redirect that is filled in here would leave for the real network, so the browser gets a refresh instead.
      if (reply.status === 303) return route.fulfill({status: 200, headers: {"set-cookie": headers["set-cookie"], refresh: "0;url=" + new URL(headers.location, origin)}, contentType: "text/html", body: ""});
      return route.fulfill({status: reply.status, headers, body: Buffer.from(await reply.arrayBuffer())});
    }
    if (url.hostname === "script.google.com") return route.fulfill({json: context.doPost({postData: {contents: request.postData()}}), headers: {"Access-Control-Allow-Origin": "*"}});
    if (url.hostname === "signin.charlesmaus.com") return route.fulfill({json: {signedIn: false}, headers: {"Access-Control-Allow-Origin": "https://sites.charlesmaus.com", "Access-Control-Allow-Credentials": "true", "Access-Control-Allow-Headers": "Content-Type"}});
    const path = "sites-pages" + (url.pathname === "/" ? "/index.html" : url.pathname);
    return url.hostname === "sites.charlesmaus.com" && existsSync(path) ? route.fulfill({body: readFileSync(path), contentType: types[extname(path)]}) : route.fulfill({status: 404});
  });
  const page = await made.newPage();
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error" && !/40[14]/.test(message.text())) errors.push(message.text()); });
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
  await page.getByText(/^Saved\./).waitFor();
  await shot(page, "editor");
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
  // Later edits stay private until published.
  await page.locator("#sections summary").first().click();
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
  assert.equal(await visitor.title(), "Password needed");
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
  await page.getByLabel("Who can see it").selectOption("link");
  await page.locator("#sharing-publish").click();
  await page.locator("#sharing-status", {hasText: "Published."}).waitFor();
  await page.locator("#sharing [data-close]").click();
  await small.reload();
  await small.getByRole("heading", {name: "Maya is ten"}).waitFor();

  // Phones
  const phone = await open(ana, {viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true});
  await phone.getByText("Maya’s birthday").waitFor();
  assert.ok(await wide(phone) <= 0);
  await shot(phone, "phone-list");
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
  const take = boss.getByRole("button", {name: /Take down/});
  await take.waitFor();
  await shot(boss, "owner");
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
  await page.getByRole("button", {name: /^Delete/}).click();
  await page.getByRole("button", {name: /^Click again to delete/}).click();
  await page.getByText("You haven’t made any pages yet").waitFor();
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
