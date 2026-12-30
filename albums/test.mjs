// Runs the real Worker, Apps Script code and pages together. Only Google is replaced.
// Run npm ci in albums, then npm test. Set CHROME to a browser path if Playwright's own isn't installed, SHOTS to a
// folder to save pictures of each page, and PHOTOS to a folder of .jpg files to use as the guests' photos.
import {Miniflare, Response as MfResponse} from "miniflare";
import {createRequire} from "node:module";
import {readFileSync, readdirSync} from "node:fs";
import {extname} from "node:path";
import {fileURLToPath} from "node:url";
import assert from "node:assert/strict";
import {TOTAL_BYTES, PERSON_BYTES} from "./model.js";
process.chdir(fileURLToPath(new URL("..", import.meta.url)));
const require = createRequire(import.meta.url);
const {context, records} = require("../verify-sessions.cjs");
let playwright;
try { playwright = require("playwright"); } catch { playwright = createRequire(process.cwd() + "/document-pages/package.json")("playwright-core"); }

const site = "https://albums.charlesmaus.com", api = "https://albums-api.charlesmaus.com/";
let backend = true;
const mf = new Miniflare({modules: true, modulesRules: [{type: "ESModule", include: ["**/*.js"]}], rootPath: "albums", scriptPath: "worker.js",
  compatibilityDate: "2026-01-01", bindings: {SITE: site, SESSION_API: "https://script.google.com/macros/s/test/exec"},
  durableObjects: {ALBUMS: {className: "Album", useSQLite: true}, LIBRARIES: {className: "Library", useSQLite: true}},
  async outboundService(request) {
    if (!backend) return new MfResponse("down", {status: 503});
    return MfResponse.json(context.doPost({postData: {contents: await request.text()}}));
  }});

const change = (email, values) => {
  const key = context.platformUserKey_(email);
  records.set(key, JSON.stringify({email, ...JSON.parse(records.get(key) || "{}"), ...values}));
};
const owner = "album-maker@example.com", other = "album-other@example.com";
for (const email of [owner, other]) change(email, {albumsInvited: true, checklistInvited: true, gamesInvited: true});
const token = email => context.newAppSession_(email, "albums", Date.now() + 3600000, "browser").token;
const tokens = {[owner]: token(owner), [other]: token(other)};
const call = async (action, value = {}, email) => (await mf.dispatchFetch(api, {method: "POST",
  headers: {Origin: site, "Content-Type": "application/json"}, body: JSON.stringify({action, value, token: tokens[email], phone: false})})).json();
const jpeg = (size = 5000) => { const bytes = new Uint8Array(size); bytes.set([0xff, 0xd8, 0xff, 0xe0]); return bytes; };
const key = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), value => "abcdefghijklmnopqrstuvwxyz234567"[value % 32]).join("");
// Adds a photo the way a browser does.
async function send(code, guest, {photo = key(), name = "Ana", image = jpeg(), small = jpeg(400), ...more} = {}) {
  const form = new FormData();
  for (const [field, value] of Object.entries({code, guest, photo, name, width: 1200, height: 800, taken: Date.now(), phone: "false", ...more})) form.append(field, value);
  form.append("image", new Blob([image]));
  form.append("small", new Blob([small]));
  const request = new Request(api + "upload", {method: "POST", body: form});
  return (await mf.dispatchFetch(api + "upload", {method: "POST", headers: {Origin: site, "Content-Type": request.headers.get("Content-Type")},
    body: await request.arrayBuffer()})).json();
}
const get = (path, origin = site) => mf.dispatchFetch(api + path, {headers: origin ? {Origin: origin} : {}});
async function live(code) {
  const news = [], {webSocket, status} = await mf.dispatchFetch(api + code + "/live", {headers: {Origin: site, Upgrade: "websocket"}});
  if (!webSocket) return {status};
  webSocket.addEventListener("message", event => news.push(JSON.parse(event.data)));
  webSocket.accept();
  return {news, close: () => webSocket.close()};
}
const soon = () => new Promise(done => setTimeout(done, 80));

// ---- The service ----
const plan = {title: "Maya’s 16th birthday", date: "December 27, 2026", note: "Add your best shots!", theme: "confetti", approve: false};
assert.equal((await mf.dispatchFetch(api, {method: "POST", headers: {Origin: "https://example.com"}, body: "{}"})).status, 403);
assert.match((await call("list")).error, /Sign in/);
for (const bad of [{...plan, title: " "}, {...plan, title: "x".repeat(61)}, {...plan, theme: "x"}, {...plan, note: "x".repeat(301)}, null]) {
  assert.ok((await call("create", {album: bad}, owner)).error, JSON.stringify(bad));
}
let made = await call("create", {album: plan}, owner);
const {id} = made, ana = key(), ben = key();
assert.deepEqual([made.open, made.count, made.album], [true, 0, plan]);
for (const action of ["get", "save", "open", "link", "cover", "photos", "approve", "remove", "delete"]) {
  assert.match((await call(action, {id, album: plan, revision: made.revision, photos: []}, other)).error, /available/, action);
}
const watching = await live(made.code), hosting = await live(made.live);
await soon();
assert.deepEqual(watching.news.shift(), {now: "0-0"});
const first = key();
let added = await send(made.code, ana, {photo: first, taken: Date.UTC(2020, 0)});
assert.deepEqual([added.photo.id, added.photo.shown, added.photo.taken, added.photo.likes], [first, 1, Date.UTC(2020, 0), 0]);
assert.equal((await send(made.code, ana, {photo: first})).photo.id, first, "sending again is fine");
await soon();
assert.deepEqual(watching.news.splice(0), [{photo: added.photo, name: "Ana"}]);
assert.match((await send(made.live, ana)).error, /available/, "the owner's live link doesn't take photos");
assert.equal((await call("album", {code: made.live, guest: ana})).error?.includes("available"), true);
assert.match((await send(made.code, ana, {name: " "})).error, /name/);
assert.match((await send(made.code, ana, {width: 0})).error, /Invalid/);
assert.match((await send(made.code, "x")).error, /Invalid/);
assert.match((await send(made.code, ana, {image: new TextEncoder().encode("<html>")})).error, /isn’t a photo/);
assert.match((await send(made.code, ana, {image: jpeg(1700000)})).error, /too large/);
const {photo: large} = await send(made.code, ben, {name: "Ben", image: jpeg(1590000), small: jpeg(119000), taken: 5});
assert.ok(Math.abs(large.taken - Date.now()) < 5000, "an impossible date becomes now");
let seen = await call("album", {code: made.code, guest: ben});
assert.deepEqual([seen.photos.length, Object.values(seen.people).sort(), seen.me], [2, ["Ana", "Ben"], large.person]);
assert.doesNotMatch(JSON.stringify(seen), new RegExp([ana, ben, made.live.split("-")[1], "example.com"].join("|")), "guests never see keys or email addresses");
const image = await get(made.code + "/" + first);
assert.deepEqual([image.status, image.headers.get("Content-Type"), (await image.arrayBuffer()).byteLength], [200, "image/jpeg", 5000]);
const smalls = new DataView(await (await get(made.code + "/small?photos=" + [first, key(), large.id].join())).arrayBuffer());
assert.deepEqual([smalls.byteLength, smalls.getUint32(0), smalls.getUint32(404), smalls.getUint32(408)], [12 + 400 + 119000, 400, 0, 119000]);
assert.equal((await get(made.code + "/small?photos=" + Array.from({length: 25}, key).join())).status, 404);
assert.equal(await (await get(made.code + "/" + first, "")).text(), "CM Shared album", "photos don't open outside the site");
assert.equal((await get(id + "-aaaaaaaaaa/" + first)).status, 404);
// Likes count once for each guest.
assert.equal((await call("like", {code: made.code, guest: ben, photo: first, like: true})).likes, 1);
assert.equal((await call("like", {code: made.code, guest: ben, photo: first, like: true})).likes, 1);
assert.equal((await call("like", {code: made.code, guest: key(), photo: first, like: true})).likes, 2);
assert.equal((await call("like", {code: made.code, guest: ben, photo: first, like: false})).likes, 1);
assert.match((await call("like", {code: made.code, guest: ben, photo: key(), like: true})).error, /removed/);
await call("name", {code: made.code, guest: ben, name: "Benny"});
assert.ok(Object.values((await call("album", {code: made.code, guest: ana})).people).includes("Benny"));
// Guests can only remove their own.
assert.match((await call("remove-mine", {code: made.code, guest: ben, photo: first})).error, /only remove/);
assert.match((await call("remove-mine", {code: made.code, guest: key(), photo: first})).error, /only remove/);
await call("cover", {id, photo: large.id}, owner);
assert.deepEqual(await call("remove-mine", {code: made.code, guest: ben, photo: large.id}), {});
made = await call("get", {id}, owner);
assert.deepEqual([made.cover, made.count, made.bytes], ["", 1, 5400], "a removed photo stops being the cover");
assert.equal((await call("list", {}, owner)).bytes, 5400);
// When the owner looks first, nobody else hears about a photo.
assert.match((await call("save", {id, revision: "old", album: plan}, owner)).error, /somewhere else/);
made = await call("save", {id, revision: made.revision, album: {...plan, approve: true}}, owner);
await soon();
watching.news.length = hosting.news.length = 0;
const {photo: waits} = await send(made.code, ben, {name: "Ben"});
await soon();
assert.equal(waits.shown, 0);
assert.ok(hosting.news.some(news => news.photo?.id === waits.id));
assert.doesNotMatch(JSON.stringify(watching.news), new RegExp(waits.id));
assert.equal((await call("album", {code: made.code, guest: ana})).photos.length, 1);
assert.equal((await call("album", {code: made.code, guest: ben})).photos.length, 2);
assert.match((await call("cover", {id, photo: waits.id}, owner)).error, /in the album/);
assert.equal((await call("list", {}, owner)).albums[0].waiting, 1);
assert.equal((await call("approve", {id, photos: [waits.id]}, owner)).waiting, 0);
await soon();
assert.ok(watching.news.some(news => news.photo?.id === waits.id));
await call("open", {id, open: false}, owner);
assert.equal((await send(made.code, ben)).closed, true);
assert.equal((await call("album", {code: made.code, guest: ben})).album.open, false);
await call("open", {id, open: true}, owner);
// A new link shuts out the old one, also on pages that are open.
const renewed = await call("link", {id}, owner);
await soon();
assert.deepEqual(watching.news.at(-1), {ended: true});
assert.match((await call("album", {code: made.code, guest: ana})).error, /available/);
assert.equal((await get(made.code + "/" + first)).status, 404);
assert.equal((await live(made.code)).status, 404);
assert.equal((await call("album", {code: renewed.code, guest: ana})).photos.length, 2);
hosting.close();
// Limits.
const second = await call("create", {album: plan}, other), keen = key();
let last;
for (let count = 0; count < 101; count++) last = await send(second.code, keen, {image: jpeg(10), small: jpeg(10)});
assert.equal(last.full, true, "one guest can add 100");
const libraries = await mf.getDurableObjectNamespace("LIBRARIES"), total = libraries.get(libraries.idFromName("total")), mine = libraries.get(libraries.idFromName(other));
assert.equal(TOTAL_BYTES, 1e9);
assert.equal(await mine.use(other, second.id, PERSON_BYTES - 1, 1), true);
assert.equal(await mine.use(other, second.id, PERSON_BYTES + 100, 200), false, "one person's space is full");
assert.equal(await total.count("someone", TOTAL_BYTES - PERSON_BYTES, 0), true);
assert.equal((await send(renewed.code, ana)).full, true, "everyone's space together is full");
assert.equal(await mine.use(other, second.id, 1000, 0), true, "removing always works");
await total.count("someone", 0, 0);
assert.equal((await send(renewed.code, ana)).error, undefined);
assert.deepEqual(await call("delete", {id: second.id}, other), {});
assert.deepEqual((await call("list", {}, other)).albums, []);
assert.match((await call("album", {code: second.code, guest: keen})).error, /available/);
await call("delete", {id}, owner);
console.log("Passed: owner-only albums, guests' photos, likes, approval, live changes, new links, limits and deleting.");

// ---- The pages ----
const browser = await playwright.chromium.launch({...(process.env.CHROME && {executablePath: process.env.CHROME}),
  // Without this, some servers can’t save files with a curly apostrophe in the name.
  env: {...process.env, LANG: "C.UTF-8"}});
const types = {".html": "text/html", ".js": "text/javascript", ".css": "text/css"};
const errors = [];
let online = true;
async function open(options, email) {
  const browserContext = await browser.newContext({viewport: {width: 1280, height: 900}, deviceScaleFactor: 2, acceptDownloads: true, ...options});
  const page = await browserContext.newPage();
  page.setDefaultTimeout(15000);
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (/Content Security|Uncaught/.test(message.text())) errors.push(message.text()); });
  await page.routeWebSocket(url => url.host === "albums-api.charlesmaus.com", async socket => {
    const {webSocket} = await mf.dispatchFetch(socket.url().replace("wss:", "https:"), {headers: {Origin: site, Upgrade: "websocket"}});
    if (!webSocket) return socket.close();
    webSocket.addEventListener("message", event => socket.send(event.data));
    webSocket.addEventListener("close", () => socket.close());
    socket.onMessage(message => webSocket.send(message));
    socket.onClose(() => { try { webSocket.close(); } catch { /* The service closed it first. */ } });
    webSocket.accept();
  });
  await page.route("**/*", async route => {
    const request = route.request(), url = new URL(request.url());
    const cors = {"Access-Control-Allow-Origin": site, "Access-Control-Allow-Credentials": "true", "Access-Control-Allow-Headers": "content-type,authorization", "Access-Control-Allow-Methods": "POST,GET"};
    if (url.protocol === "blob:") return route.continue();
    if (url.origin === site) {
      const path = url.pathname === "/" ? "/index.html" : url.pathname;
      return route.fulfill({contentType: types[extname(path)], body: readFileSync("albums-pages" + path)});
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
const fits = async (page, name) => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), name + " is wider than the screen");
const loaded = (page, count) => page.waitForFunction(count => document.querySelectorAll(".wall img[src]").length >= count, count);

const stranger = await open({});
await stranger.goto(site);
await stranger.getByText("Shared album is invite-only.").waitFor();

// Photos of many shapes. The pretend ones are drawn, and one of them says when it was taken.
const pictures = process.env.PHOTOS ? readdirSync(process.env.PHOTOS).filter(name => /\.jpg$/.test(name)).sort()
  .map(name => ({name, mimeType: "image/jpeg", buffer: readFileSync(process.env.PHOTOS + "/" + name)}))
  : await stranger.evaluate(async () => Promise.all([[4000, 3000], [900, 1600], [1200, 1200], [1600, 700], [1000, 1500], [2400, 1600]].map(([width, height], index) => {
    const canvas = Object.assign(document.createElement("canvas"), {width, height}), paper = canvas.getContext("2d");
    paper.fillStyle = "hsl(" + index * 60 + " 60% 60%)";
    paper.fillRect(0, 0, width, height);
    return canvas.toDataURL("image/jpeg").split(",")[1];
  }))).then(all => all.map((data, index) => ({name: "photo-" + index + ".jpg", mimeType: "image/jpeg", buffer: Buffer.from(data, "base64")})));
function dated(photo, text) {
  // The smallest EXIF block that holds DateTimeOriginal.
  const tiff = Buffer.alloc(64);
  tiff.write("MM\0*", 0, "latin1");
  tiff.writeUInt32BE(8, 4);
  tiff.writeUInt16BE(1, 8);
  tiff.writeUInt16BE(0x8769, 10); tiff.writeUInt16BE(4, 12); tiff.writeUInt32BE(1, 14); tiff.writeUInt32BE(26, 18);
  tiff.writeUInt16BE(1, 26);
  tiff.writeUInt16BE(0x9003, 28); tiff.writeUInt16BE(2, 30); tiff.writeUInt32BE(20, 32); tiff.writeUInt32BE(44, 36);
  tiff.write(text, 44, "latin1");
  const head = Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0, 2 + 6 + 64, 0x45, 0x78, 0x69, 0x66, 0, 0]);
  return {...photo, buffer: Buffer.concat([head, tiff, photo.buffer.subarray(2)])};
}
pictures[0] = dated(pictures[0], "2026:12:26 18:30:00");

const maker = await open({}, owner);
await maker.goto(site);
await maker.getByText("You have no albums yet.").waitFor();
await maker.waitForFunction(() => document.querySelector('[data-app-link="albums"][aria-current]'));
await maker.getByRole("button", {name: "New album"}).click();
await maker.getByLabel("What’s the event?").fill("Maya’s 16th birthday");
await maker.getByRole("button", {name: "Make album"}).click();
const albumLink = await maker.getByRole("textbox", {name: "Guests link"}).inputValue();
const screenLink = await maker.getByRole("textbox", {name: "Big screen link"}).inputValue();
await maker.waitForTimeout(300);
await shot(maker, "share");
await maker.evaluate(() => { window.print = () => { window.printed = true; }; });
await maker.getByRole("button", {name: "Print a sign"}).click();
assert.ok(await maker.evaluate(() => window.printed));
await maker.emulateMedia({media: "print"});
assert.equal(await maker.locator("main").isVisible(), false);
assert.ok(await maker.locator("#sign .qr").isVisible());
await shot(maker, "sign");
await maker.emulateMedia({media: "screen"});
await maker.getByRole("tab", {name: "Settings"}).click();
await maker.getByLabel(/Welcome note/).fill("Thanks for coming! Add the photos you took today.");
await maker.locator(".album-tiles label", {hasText: "Confetti"}).click();
await shot(maker, "settings");
await maker.getByRole("button", {name: "Save changes"}).click();
await maker.getByText(/^Saved\. Guests/).waitFor();
await maker.getByRole("tab", {name: "Photos"}).click();
await maker.getByText("No photos yet. Share").waitFor();

const tv = await open({viewport: {width: 1600, height: 900}, deviceScaleFactor: 1});
await tv.goto(screenLink);
await tv.getByText("Photos show up here").waitFor();
await shot(tv, "screen-empty");

// The first guest types a name, then picks photos.
const guest = await open(phone);
await guest.goto(albumLink);
await guest.getByText("No photos yet. Add the first one.").waitFor();
assert.equal(await guest.locator(".site-header").isVisible(), false);
await fits(guest, "album");
await guest.getByRole("button", {name: "Add photos"}).tap();
await guest.getByLabel("Your name").fill("Ana");
let [chooser] = await Promise.all([guest.waitForEvent("filechooser"), guest.getByRole("button", {name: "Continue"}).tap()]);
assert.equal(chooser.isMultiple(), true);
await chooser.setFiles([...pictures.slice(0, 4), {name: "notes.jpg", mimeType: "image/jpeg", buffer: Buffer.from("not a photo")}]);
await guest.getByText("Added 4 photos.").waitFor();
await guest.getByText(/notes\.jpg: This file can’t be opened/).waitFor();
await guest.getByRole("button", {name: "OK"}).click();
const code = new URL(albumLink).searchParams.get("album"), albumId = code.split("-")[0];
let stored = (await call("photos", {id: albumId}, owner)).photos;
assert.equal(stored.length, 4);
assert.ok(stored.every(photo => Math.max(photo.width, photo.height) <= 1920));
assert.ok(stored.some(photo => photo.taken === new Date(2026, 11, 26, 18, 30).getTime()), "the date comes from the photo");
const bytes = Buffer.from(await (await get(code + "/" + stored.at(-1).id)).arrayBuffer());
assert.equal(bytes.includes("Exif"), false, "camera details are left out");
assert.ok(bytes.length < 900000);
// Everyone else sees them at once.
await maker.locator(".wall li").nth(3).waitFor();
await tv.locator(".slide").first().waitFor();

const friend = await open({});
await friend.goto(albumLink);
await loaded(friend, 4);
online = false;
await friend.getByRole("button", {name: "Add photos"}).click();
await friend.getByLabel("Your name").fill("Ben");
[chooser] = await Promise.all([friend.waitForEvent("filechooser"), friend.getByRole("button", {name: "Continue"}).click()]);
await chooser.setFiles(pictures.slice(4));
await friend.getByText("Your photos are still here and will be sent.").waitFor();
online = true;
await friend.evaluate(() => dispatchEvent(new Event("online")));
await friend.getByText("Added " + (pictures.length - 4) + " photos. Thank you!").waitFor({timeout: 60000});
await friend.getByRole("button", {name: "OK"}).click();
await guest.locator(".wall li").nth(pictures.length - 1).waitFor();
await guest.getByRole("combobox", {name: "Show"}).selectOption({label: "Ben"});
assert.equal(await guest.locator(".wall li").count(), pictures.length - 4);
await guest.getByRole("combobox", {name: "Show"}).selectOption("newest");

// Liking, saving and moving between photos.
await friend.locator(".wall button").nth(1).click();
await friend.getByRole("button", {name: "Like, 0 likes"}).click();
await friend.getByRole("button", {name: "Like, 1 like"}).waitFor();
await guest.locator(".tags", {hasText: "♥ 1"}).waitFor();
await friend.waitForTimeout(500);
await shot(friend, "photo");
const [saved] = await Promise.all([friend.waitForEvent("download"), friend.getByRole("button", {name: "Save"}).click()]);
assert.match(saved.suggestedFilename(), /^Maya’s 16th birthday \d{4}-\d\d-\d\d Ben\.jpg$/);
const picture = () => friend.locator(".viewer p").first().textContent();
// Past all of Ben's, which are newer.
for (let count = 0; count < pictures.length - 4; count++) await friend.keyboard.press("ArrowRight");
assert.match(await picture(), /^Ana/);
assert.equal(await friend.getByRole("button", {name: "Remove"}).count(), 0, "guests can't remove someone else's");
await friend.getByRole("button", {name: "Close", exact: true}).click();

// The owner picks a cover. It shows at the top for everyone.
await loaded(maker, pictures.length);
await maker.locator(".wall button").first().click();
await maker.getByRole("button", {name: "Use as cover"}).click();
await maker.getByText("now at the top").waitFor();
await maker.getByRole("button", {name: "Close", exact: true}).click();
await guest.locator(".banner.pictured").waitFor();
await loaded(guest, 4);
await guest.waitForTimeout(500);
await shot(guest, "guest-phone");
await friend.evaluate(() => scrollTo(0, 0));
await shot(friend, "guest-computer");
await guest.locator(".wall button").nth(2).tap();
await guest.waitForTimeout(600);
await fits(guest, "photo");
await shot(guest, "photo-phone");
for (const name of ["Save", "Close"]) {
  const place = await guest.getByRole("button", {name, exact: true}).boundingBox();
  assert.ok(place.y + place.height <= 845 && place.x >= 0 && place.x + place.width <= 391, name + " is off the screen");
}
await guest.getByRole("button", {name: "Close", exact: true}).tap();
// Ana removes one of Ana's own photos, after being asked.
await guest.getByRole("combobox", {name: "Show"}).selectOption({label: "Yours (4)"});
await guest.locator(".wall button").first().tap();
await guest.getByRole("button", {name: "Remove"}).tap();
await guest.getByRole("button", {name: "Remove for everyone?"}).tap();
await maker.waitForFunction(count => document.querySelectorAll(".wall li").length === count, pictures.length - 1);
await guest.getByRole("button", {name: "Close", exact: true}).tap();
await shot(maker, "photos");

// The owner looks at new photos first.
await maker.getByRole("tab", {name: "Settings"}).click();
await maker.getByLabel(/I look at each photo first/).check();
await maker.getByRole("button", {name: "Save changes"}).click();
await maker.getByText(/^Saved\. Guests/).waitFor();
await maker.getByRole("tab", {name: "Photos"}).click();
await loaded(maker, 3);
await friend.getByText("The host looks at new photos").waitFor();
[chooser] = await Promise.all([friend.waitForEvent("filechooser"), friend.getByRole("button", {name: "Add photos"}).click()]);
await chooser.setFiles(pictures.slice(0, 2));
await friend.getByText("They show for everyone once the host says yes.").waitFor();
await maker.getByRole("heading", {name: "2 photos waiting for you"}).waitFor();
await maker.waitForTimeout(600);
await shot(maker, "waiting");
const before = await guest.evaluate(() => document.querySelector(".count").textContent);
await maker.locator(".album-waiting .wall button").first().click();
await maker.getByRole("button", {name: "Add to the album"}).click();
await maker.locator(".album-waiting h3", {hasText: "1 photo waiting for you"}).waitFor();
await guest.waitForFunction(before => document.querySelector(".count").textContent !== before, before);
// The next waiting photo opens by itself.
await maker.getByRole("button", {name: "Delete", exact: true}).click();
await maker.getByRole("button", {name: "Delete for everyone?"}).click();
await maker.locator(".album-waiting").waitFor({state: "hidden"});
await maker.getByRole("button", {name: "Close", exact: true}).click();
const [archive] = await Promise.all([maker.waitForEvent("download"), maker.getByRole("button", {name: "Download all"}).click()]);
assert.equal(archive.suggestedFilename(), "Maya’s 16th birthday.zip");
await tv.waitForFunction(() => document.querySelector(".slide > img:last-child")?.naturalWidth > 0);
await tv.waitForTimeout(1300);
if (process.env.SHOTS) await archive.saveAs(process.env.SHOTS + "/album.zip");
await shot(tv, "screen");

// Closing shows on open pages.
await maker.getByRole("button", {name: "Close to new photos"}).click();
await guest.getByText("This album is closed to new photos.").waitFor();
assert.equal(await tv.locator("aside").isVisible(), false);
await maker.getByRole("button", {name: "Open to new photos"}).click();
await guest.getByRole("button", {name: "Add photos"}).waitFor();
await maker.getByRole("link", {name: "← All albums"}).click();
await maker.locator(".album-cover img[src]").waitFor();
await maker.waitForTimeout(300);
await shot(maker, "library");

// Phones, in dark mode.
records.set("theme." + context.emailDigest_(owner), "dark");
const pocket = await open(phone, owner);
await pocket.goto(site);
await pocket.getByRole("link", {name: "Maya’s 16th birthday"}).waitFor();
await fits(pocket, "library");
await shot(pocket, "library-phone");
for (const tab of ["photos", "share", "settings"]) {
  await pocket.goto(site + "/?open=" + albumId + "&tab=" + tab);
  await pocket.locator("#panel > *").last().waitFor();
  if (tab === "photos") await loaded(pocket, 3);
  await pocket.waitForTimeout(300);
  await fits(pocket, tab);
  await shot(pocket, tab + "-phone", {fullPage: true});
}
// A new link closes the pages that used the old one.
await maker.goto(site + "/?open=" + albumId + "&tab=share");
await maker.getByRole("button", {name: "Make a new link"}).click();
await maker.getByRole("dialog").getByRole("button", {name: "Make a new link"}).click();
await maker.getByText("The album has a new link").waitFor();
await friend.getByText("This album isn’t available.").waitFor();
assert.equal(await friend.locator(".wall li").count(), 0);
await tv.getByText("This album isn’t available.").waitFor();
assert.deepEqual(errors, []);

// Taking Shared album away from the owner stops the album. Losing touch with Apps Script doesn't.
const fresh = () => { tokens[owner] = token(owner); return call("list", {}, owner); };
const now = (await fresh()).albums[0].code, visit = () => call("album", {code: now, guest: key()});
change(owner, {albumsInvited: false});
assert.match((await visit()).error, /right now/);
change(owner, {albumsInvited: true});
assert.ok((await fresh()).albums.length);
backend = false;
assert.equal((await visit()).album.open, true);
await browser.close();
await mf.dispose();
console.log("Passed: making an album, adding, liking, saving and removing photos, no internet, approval, the big screen, and phones.");
