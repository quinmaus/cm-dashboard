// Runs the real Worker, Apps Script code and pages together, with a pretend camera. Only Google is replaced.
// Run npm ci in booth, then npm test. Set CHROME to a browser path if Playwright's own isn't installed,
// SHOTS to a folder to save pictures of each page, and CAMERA to an .mjpeg file to use as the camera.
import {Miniflare, Response as MfResponse} from "miniflare";
import {createRequire} from "node:module";
import {readFileSync} from "node:fs";
import {extname} from "node:path";
import {fileURLToPath} from "node:url";
import assert from "node:assert/strict";
process.chdir(fileURLToPath(new URL("..", import.meta.url)));
const require = createRequire(import.meta.url);
const {context, records} = require("../verify-sessions.cjs");
let playwright;
try { playwright = require("playwright"); } catch { playwright = createRequire(process.cwd() + "/document-pages/package.json")("playwright-core"); }

const site = "https://booth.charlesmaus.com", api = "https://booth-api.charlesmaus.com/";
let backend = true;
const mf = new Miniflare({modules: true, modulesRules: [{type: "ESModule", include: ["**/*.js"]}], rootPath: "booth", scriptPath: "worker.js",
  compatibilityDate: "2026-01-01", bindings: {SITE: site, SESSION_API: "https://script.google.com/macros/s/test/exec"},
  durableObjects: {BOOTHS: {className: "Booth", useSQLite: true}, LIBRARIES: {className: "Library", useSQLite: true}},
  async outboundService(request) {
    if (!backend) return new MfResponse("down", {status: 503});
    return MfResponse.json(context.doPost({postData: {contents: await request.text()}}));
  }});

const change = (email, values) => {
  const key = context.platformUserKey_(email);
  records.set(key, JSON.stringify({email, ...JSON.parse(records.get(key) || "{}"), ...values}));
};
const owner = "booth-maker@example.com", other = "booth-other@example.com";
for (const email of [owner, other]) change(email, {boothInvited: true, checklistInvited: true, gamesInvited: true});
const until = () => Date.now() + 3600000;
const token = email => context.newAppSession_(email, "booth", until(), "browser").token;
const tokens = {[owner]: token(owner), [other]: token(other)};
const call = async (action, value = {}, email) => (await mf.dispatchFetch(api, {method: "POST",
  headers: {Origin: site, "Content-Type": "application/json"}, body: JSON.stringify({action, value, token: tokens[email], phone: false})})).json();
const jpeg = (size = 5000) => { const bytes = new Uint8Array(size); bytes.set([0xff, 0xd8, 0xff, 0xe0]); return bytes; };
const key = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), value => "abcdefghijklmnopqrstuvwxyz234567"[value % 32]).join("");
// Sends a strip the way a browser does.
async function send(code, strip = key(), image = jpeg(), small = jpeg(400)) {
  const form = new FormData();
  for (const [name, value] of Object.entries({code, strip, layout: "four", phone: "false"})) form.append(name, value);
  form.append("image", new Blob([image]));
  form.append("small", new Blob([small]));
  const request = new Request(api + "upload", {method: "POST", body: form});
  return (await mf.dispatchFetch(api + "upload", {method: "POST", headers: {Origin: site, "Content-Type": request.headers.get("Content-Type")},
    body: await request.arrayBuffer()})).json();
}
const get = (code, query = "", origin = site) => mf.dispatchFetch(api + code + query, {headers: origin ? {Origin: origin} : {}});

// ---- The service ----
const design = {title: "Maya’s 16th birthday", caption: "December 27, 2026", theme: "disco", layout: "four", countdown: 3,
  filters: ["none", "mono"], packs: ["silly"], own: ["Do Uncle Ray’s dance"], surprise: true, stickers: true, sound: true, wall: false};
assert.equal((await mf.dispatchFetch(api, {method: "POST", headers: {Origin: "https://example.com"}, body: "{}"})).status, 403);
assert.match((await call("list")).error, /Sign in/);
for (const bad of [{...design, title: " "}, {...design, title: "x".repeat(41)}, {...design, theme: "x"}, {...design, countdown: 4}, {...design, own: Array(31).fill("a")}, null]) {
  assert.ok((await call("create", {booth: bad}, owner)).error, JSON.stringify(bad));
}
let made = await call("create", {booth: design}, owner);
assert.equal(made.open, true);
const {id, kiosk, wall} = made;
assert.deepEqual((await call("booth", {code: kiosk})), {booth: made.booth, open: true});
assert.match((await call("booth", {code: wall})).error, /available/, "a wall link doesn't open the booth");
for (const action of ["get", "save", "open", "links", "strips", "remove", "delete"]) {
  assert.match((await call(action, {id, booth: design, revision: made.revision, strips: []}, other)).error, /available/, action);
}
const first = key();
assert.ok((await send(kiosk, first)).saved);
assert.ok((await send(kiosk, first)).saved, "sending again is fine");
assert.match((await send(wall)).error, /available/);
assert.match((await send(kiosk, key(), new TextEncoder().encode("<html>"))).error, /isn’t a photo strip/);
assert.match((await send(kiosk, key(), jpeg(1900000))).error, /too large/);
assert.ok((await send(kiosk, key(), jpeg(1700000))).saved, "the largest strip fits in one row");
let {strips} = await call("strips", {id}, owner);
assert.equal(strips.length, 2);
assert.equal((await call("list", {}, owner)).booths[0].count, 2);
assert.equal((await call("list", {}, owner)).bytes, 5400 + 1700400);
const code = id + "-" + first;
const guestView = await call("strip", {code});
assert.deepEqual(Object.keys(guestView).sort(), ["at", "code", "layout", "theme", "title"]);
assert.doesNotMatch(JSON.stringify(guestView), new RegExp(kiosk.split("-")[1] + "|example.com"));
const image = await get(code);
assert.deepEqual([image.status, image.headers.get("Content-Type"), (await image.arrayBuffer()).byteLength], [200, "image/jpeg", 5000]);
assert.equal((await (await get(code, "?small")).arrayBuffer()).byteLength, 400);
assert.equal(await (await get(code, "", "")).text(), "CM Photo booth", "pictures don't open outside the site");
assert.equal((await get(kiosk)).status, 404);
assert.equal((await call("strip", {code: id + "-" + key()})).waiting, true);
assert.match((await call("wall", {code: wall})).error, /turned off/);
made = await call("save", {id, revision: made.revision, booth: {...design, wall: true}}, owner);
assert.match((await call("save", {id, revision: "old", booth: design}, owner)).error, /somewhere else/);
assert.equal((await call("wall", {code: wall})).strips.length, 2);
// Closing keeps strips open to guests, and still takes ones that were waiting on the iPad.
await call("open", {id, open: false}, owner);
assert.equal((await call("booth", {code: kiosk})).open, false);
assert.ok((await send(kiosk)).saved);
assert.equal((await call("strip", {code})).title, design.title);
await call("open", {id, open: true}, owner);
const renewed = await call("links", {id}, owner);
assert.match((await call("booth", {code: kiosk})).error, /available/);
assert.match((await send(kiosk)).error, /available/);
assert.equal((await call("booth", {code: renewed.kiosk})).open, true);
assert.equal((await call("strip", {code})).title, design.title);
await call("remove", {id, strips: [code]}, owner);
assert.equal((await get(code)).status, 404);
assert.equal((await call("list", {}, owner)).bytes, 1700400 + 5400);
// Many strips from one place are slowed down, and told to try again.
const second = await call("create", {booth: design}, other);
let slowed;
for (let count = 0; count < 122 && !slowed?.error; count++) slowed = await send(second.kiosk, key(), jpeg(10), jpeg(10));
assert.equal(slowed.retry, true);
// A person's space runs out before Cloudflare's does.
const library = (await mf.getDurableObjectNamespace("LIBRARIES")), total = library.get(library.idFromName("total"));
const mine = library.get(library.idFromName(other));
assert.equal(await mine.use(other, second.id, 399999999, 1), true);
assert.equal(await mine.use(other, second.id, 400000100, 200), false);
assert.equal(await total.count("someone", 3000000000 - 399999999 - 1705800, 0), true);
assert.equal(await mine.use(other, second.id, 399999999, 1), false, "everyone's space together is full");
await total.count("someone", 0, 0);
assert.deepEqual(await call("delete", {id: second.id}, other), {});
assert.deepEqual((await call("list", {}, other)).booths, []);
assert.match((await call("booth", {code: second.kiosk})).error, /available/);
console.log("Passed: owner-only booths, separate links, strips, pictures, closing, new links, limits and deleting.");

// ---- The pages ----
const browser = await playwright.chromium.launch({...(process.env.CHROME && {executablePath: process.env.CHROME}),
  // Without this, some servers can’t save files with a curly apostrophe in the name.
  env: {...process.env, LANG: "C.UTF-8"},
  args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", ...(process.env.CAMERA ? ["--use-file-for-fake-video-capture=" + process.env.CAMERA] : [])]});
const types = {".html": "text/html", ".js": "text/javascript", ".css": "text/css"};
const errors = [];
let online = true;
async function open(options, email) {
  const browserContext = await browser.newContext({viewport: {width: 1280, height: 900}, deviceScaleFactor: 2, permissions: ["camera"], acceptDownloads: true, ...options});
  const page = await browserContext.newPage();
  page.setDefaultTimeout(20000);
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (/Content Security|Uncaught/.test(message.text())) errors.push(message.text()); });
  await page.route("**/*", async route => {
    const request = route.request(), url = new URL(request.url());
    const cors = {"Access-Control-Allow-Origin": site, "Access-Control-Allow-Credentials": "true", "Access-Control-Allow-Headers": "content-type,authorization", "Access-Control-Allow-Methods": "POST,GET"};
    if (url.protocol === "blob:") return route.continue();
    if (url.origin === site) {
      const path = url.pathname === "/" ? "/index.html" : url.pathname;
      return route.fulfill({contentType: types[extname(path)], body: readFileSync("booth-pages" + path)});
    }
    if (request.method() === "OPTIONS") return route.fulfill({status: 204, headers: cors});
    if (url.href.startsWith(api)) {
      if (!online) return route.abort();
      const reply = await mf.dispatchFetch(url.href, {method: request.method(), headers: {Origin: site, "Content-Type": request.headers()["content-type"] || ""},
        ...(request.method() === "POST" && {body: request.postDataBuffer()})});
      return route.fulfill({status: reply.status, headers: {...cors, "Content-Type": reply.headers.get("Content-Type")}, body: Buffer.from(await reply.arrayBuffer())});
    }
    if (url.hostname === "script.google.com") return route.fulfill({headers: cors, json: context.doPost({postData: {contents: request.postData()}})});
    if (url.hostname === "signin.charlesmaus.com") {
      return route.fulfill({headers: cors, json: !email ? {signedIn: false} : url.pathname === "/session" ? {signedIn: true, email, token: token(email)}
        : {signedIn: true}});
    }
    return route.fulfill({status: 404, headers: cors, body: ""});
  });
  return page;
}
const shot = (page, name, options) => process.env.SHOTS && page.screenshot({path: process.env.SHOTS + "/" + name + ".png", ...options});
const phone = {viewport: {width: 390, height: 844}, hasTouch: true, isMobile: true};
const tablet = {viewport: {width: 1180, height: 820}, hasTouch: true};
const fits = async (page, name) => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), name + " is wider than the screen");

const stranger = await open({});
await stranger.goto(site);
await stranger.getByText("Photo booth is invite-only.").waitFor();

const maker = await open({}, owner);
await maker.goto(site);
await maker.getByRole("link", {name: design.title}).waitFor();
await maker.waitForFunction(() => document.querySelector('[data-app-link="booth"][aria-current]'));
await maker.getByRole("button", {name: "New booth"}).click();
await maker.getByLabel("Name", {exact: true}).fill("Maya’s 16th birthday");
await maker.getByLabel(/Second line/).fill("December 27, 2026");
await maker.locator(".booth-tiles label", {hasText: "Birthday"}).click();
await maker.getByLabel(/Your own/).fill("Do Uncle Ray’s dance\n\nEveryone point at Maya");
await maker.getByLabel(/Party wall/).check();
await maker.getByRole("button", {name: "Save changes"}).click();
await maker.getByText(/^Saved\. /).waitFor();
await maker.waitForTimeout(300);
await maker.evaluate(() => scrollTo(0, 0));
await shot(maker, "design");
await maker.getByRole("tab", {name: "Set up"}).click();
const boothLink = await maker.getByRole("textbox", {name: "The booth link"}).inputValue();
const wallLink = await maker.getByRole("textbox", {name: "Party wall link"}).inputValue();
await shot(maker, "setup");

const screen = await open({viewport: {width: 1600, height: 900}, deviceScaleFactor: 1});
await screen.goto(wallLink);
await screen.getByText("Strips show up here").waitFor();

const ipad = await open(tablet);
await ipad.goto(boothLink);
assert.equal(await ipad.locator(".site-header").isVisible(), false);
await ipad.getByRole("button", {name: "Turn on the camera"}).click();
await ipad.getByRole("button", {name: "Start the booth"}).click();
const begin = ipad.getByRole("button", {name: /Tap to start/});
await begin.waitFor();
await ipad.waitForTimeout(400);
await shot(ipad, "booth-start");
async function takePhotos(during) {
  await begin.click();
  await ipad.getByRole("button", {name: "Vintage"}).click();
  await during?.("pick");
  await ipad.getByRole("button", {name: "Natural"}).click();
  await ipad.getByRole("button", {name: "Take photos"}).click();
  if (during) {
    await ipad.waitForFunction(() => document.querySelectorAll(".kiosk-tray canvas").length === 2, null, {timeout: 40000});
    await ipad.waitForFunction(() => document.querySelector(".kiosk-count").textContent === "3");
    await ipad.waitForTimeout(350);
    await during("shoot");
  }
  await ipad.getByRole("button", {name: "Keep it"}).waitFor({timeout: 60000});
}
await takePhotos(name => shot(ipad, "booth-" + name));
const stage = ipad.locator(".kiosk-stage"), look = () => stage.evaluate(canvas => canvas.toDataURL());
const plain = await look();
const box = await stage.boundingBox();
const drag = async (from, to) => {
  await ipad.mouse.move(box.x + from[0] * box.width, box.y + from[1] * box.height);
  await ipad.mouse.down();
  await ipad.mouse.move(box.x + to[0] * box.width, box.y + to[1] * box.height, {steps: 6});
  await ipad.mouse.up();
};
await ipad.getByRole("button", {name: "Add Crown"}).click();
await drag([.5, .43], [.31, .2]);
await ipad.getByRole("button", {name: "Add Mustache"}).click();
await ipad.getByRole("button", {name: "Smaller"}).click();
await ipad.getByRole("button", {name: "Red pen"}).click();
await drag([.1, .85], [.4, .9]);
const drawn = await look();
await ipad.getByRole("button", {name: "Undo"}).click();
assert.notEqual(await look(), drawn);
await ipad.getByRole("button", {name: "Yellow pen"}).click();
await drag([.1, .88], [.4, .9]);
await shot(ipad, "booth-decorate");
for (let count = 0; count < 12 && await ipad.getByRole("button", {name: "Undo"}).isEnabled(); count++) await ipad.getByRole("button", {name: "Undo"}).click();
assert.equal(await look(), plain, "undoing everything brings back the plain photo");
await ipad.getByRole("button", {name: "Add Crown"}).click();
await drag([.5, .43], [.31, .2]);
await ipad.locator(".kiosk-mini").click({position: {x: 60, y: 200}});
await ipad.getByRole("button", {name: "Add Sunglasses"}).click();
await ipad.getByRole("button", {name: "Retake this photo"}).click();
await ipad.getByRole("button", {name: "Keep it"}).waitFor({timeout: 30000});
await ipad.getByRole("button", {name: "Keep it"}).click();
await ipad.getByText("Your strip is ready.").waitFor();
await ipad.waitForTimeout(3600);
await shot(ipad, "booth-share");

await maker.getByRole("tab", {name: /Strips/}).click();
await maker.locator(".booth-strips img[src]").waitFor();
const maded = new URL(maker.url()).searchParams.get("open");
const newest = (await call("strips", {id: maded}, owner)).strips[0];
// The code on the iPad is the same strip's link.
const guest = await open(phone);
await guest.goto(site + "/?strip=" + newest.code);
await guest.locator(".phone-strip").waitFor();
await guest.waitForTimeout(1300);
await fits(guest, "strip page");
assert.equal(await guest.evaluate(() => document.querySelector(".phone-strip").naturalWidth), 800);
await shot(guest, "phone");
const [saved] = await Promise.all([guest.waitForEvent("download"), guest.getByRole("button", {name: "Download"}).click()]);
assert.equal(saved.suggestedFilename(), "Maya’s 16th birthday.jpg");
await guest.getByRole("button", {name: "Play as a flipbook"}).click();
await guest.locator(".phone-flip").waitFor();
await shot(guest, "phone-flipbook");
await screen.locator(".wall-new img[src]").waitFor({timeout: 15000});
await screen.waitForTimeout(1300);
await shot(screen, "wall-new");
await screen.locator(".wall-strip").waitFor({timeout: 15000});

// The party loses its internet. The booth keeps going, and the strip arrives later.
online = false;
await ipad.getByRole("button", {name: "Done"}).click();
await takePhotos();
await ipad.getByRole("button", {name: "Keep it"}).click();
await ipad.getByText("There’s no internet right now").waitFor();
await ipad.getByText("1 strip waiting to be sent.").waitFor();
online = true;
await ipad.evaluate(() => dispatchEvent(new Event("online")));
await ipad.getByText("Your strip is ready.").waitFor();
// A strip that is still on the iPad says so to the guest.
const early = await open(phone), later = maded + "-" + key();
await early.goto(site + "/?strip=" + later);
await early.getByText("on its way from the booth").waitFor();

await maker.getByRole("button", {name: "Refresh"}).click();
await maker.locator(".booth-strips li").nth(1).waitFor();
await screen.locator(".wall-strip").nth(1).waitFor({timeout: 25000});
await shot(screen, "wall");
const [archive] = await Promise.all([maker.waitForEvent("download"), maker.getByRole("button", {name: "Download all"}).click()]);
if (process.env.SHOTS) await archive.saveAs(process.env.SHOTS + "/strips.zip");
assert.equal(archive.suggestedFilename(), "Maya’s 16th birthday.zip");
await maker.locator(".booth-strips button").first().click();
await maker.locator(".booth-look img[src]").waitFor();
await maker.waitForTimeout(300);
await shot(maker, "strip-open");
await maker.getByRole("button", {name: "Older"}).click();
await maker.getByRole("button", {name: "Delete", exact: true}).last().click();
await maker.getByRole("dialog").getByRole("button", {name: "Delete", exact: true}).click();
await maker.waitForFunction(() => document.querySelectorAll(".booth-strips li").length === 1 && !document.getElementById("dialog").open);
await guest.reload();
await guest.getByText("on its way").waitFor();
// Closing the booth shows on the iPad when it goes back to the start.
await maker.getByRole("button", {name: "Close booth"}).click();
await maker.getByText(/^Closed\./).waitFor();
await ipad.getByRole("button", {name: "Done"}).click();
await ipad.getByText("The photo booth is closed").waitFor();
await maker.getByRole("button", {name: "Open booth"}).click();
await maker.getByText(/^Open\./).waitFor();
await maker.getByRole("link", {name: "← All booths"}).click();
await maker.locator(".booth-cover img[src]").first().waitFor();
await shot(maker, "library");

// Phones, in dark mode, and a phone as the booth.
records.set("theme." + context.emailDigest_(owner), "dark");
const pocket = await open(phone, owner);
await pocket.goto(site);
await pocket.getByRole("link", {name: design.title}).first().waitFor();
await fits(pocket, "library");
await shot(pocket, "library-phone");
for (const tab of ["design", "setup", "strips"]) {
  await pocket.goto(site + "/?open=" + maded + "&tab=" + tab);
  await pocket.locator("#panel > *").first().waitFor();
  await pocket.waitForTimeout(300);
  await fits(pocket, tab);
  await shot(pocket, tab + "-phone", {fullPage: true});
}
const small = await open({...phone});
await small.goto(boothLink);
await small.getByRole("button", {name: "Turn on the camera"}).click();
await small.getByRole("button", {name: "Start the booth"}).click();
await small.getByRole("button", {name: /Tap to start/}).click();
await small.getByRole("button", {name: "Take photos"}).click();
await small.getByRole("button", {name: "Keep it"}).waitFor({timeout: 60000});
await small.getByRole("button", {name: "Add Bunny ears"}).click();
await shot(small, "booth-phone");
for (const name of ["Keep it", "Retake this photo", "Start over"]) {
  const place = await small.getByRole("button", {name}).boundingBox();
  assert.ok(place.y + place.height <= 845 && place.x >= 0 && place.x + place.width <= 391, name + " is off the screen");
}
assert.deepEqual(errors, []);

// Taking Photo booth away from the owner stops the booth. Losing touch with Apps Script doesn't.
const fresh = () => { tokens[owner] = token(owner); return call("list", {}, owner); };
await fresh();
const kioskCode = new URL(boothLink).searchParams.get("booth");
change(owner, {boothInvited: false});
assert.match((await call("booth", {code: kioskCode})).error, /right now/);
change(owner, {boothInvited: true});
assert.ok((await fresh()).booths.length);
backend = false;
assert.equal((await call("booth", {code: kioskCode})).open, true);
await browser.close();
await mf.dispose();
console.log("Passed: making a booth, taking, decorating, keeping and sharing strips, the party wall, no internet, the gallery, and phones.");
