// Runs the real Worker, Apps Script code and pages together. Only Google and the microphone are replaced.
// Run npm ci in guestbook, then npm test. Set CHROME to a browser path if Playwright's own isn't installed,
// and SHOTS to a folder to save pictures of each page.
import {Miniflare, Response as MfResponse} from "miniflare";
import {createRequire} from "node:module";
import {readFileSync, existsSync} from "node:fs";
import {extname} from "node:path";
import {fileURLToPath} from "node:url";
import assert from "node:assert/strict";
process.chdir(fileURLToPath(new URL("..", import.meta.url)));
const require = createRequire(import.meta.url);
const {context, records} = require("../verify-sessions.cjs");
let playwright;
try { playwright = require("playwright"); } catch { playwright = createRequire(process.cwd() + "/document-pages/package.json")("playwright-core"); }

const site = "https://guestbook.charlesmaus.com", api = "https://guestbook-api.charlesmaus.com/";
let backend = true;
const mf = new Miniflare({modules: true, modulesRules: [{type: "ESModule", include: ["**/*.js"]}], rootPath: "guestbook", scriptPath: "worker.js",
  compatibilityDate: "2026-01-01", bindings: {SITE: site, TOTAL_MB: 7, SESSION_API: "https://script.google.com/macros/s/test/exec"},
  durableObjects: {BOOKS: {className: "Book", useSQLite: true}, LIBRARIES: {className: "Library", useSQLite: true}, TOTAL: {className: "Total", useSQLite: true}},
  async outboundService(request) {
    if (!backend) return new MfResponse("down", {status: 503});
    return MfResponse.json(context.doPost({postData: {contents: await request.text()}}));
  }});
const change = (email, values) => {
  const key = context.platformUserKey_(email);
  records.set(key, JSON.stringify({email, ...JSON.parse(records.get(key) || "{}"), ...values}));
};
const owner = "book-maker@example.com", other = "book-other@example.com";
for (const email of [owner, other]) change(email, {guestbookInvited: true, checklistInvited: true, calInvited: true});
const until = () => Date.now() + 3600000;
const token = email => context.newAppSession_(email, "guestbook", until(), "browser").token;
const tokens = {[owner]: token(owner), [other]: token(other)};
const call = async (action, value, email, ip) => (await mf.dispatchFetch(api, {method: "POST",
  headers: {Origin: site, "Content-Type": "application/json", ...(ip && {"CF-Connecting-IP": ip})}, body: JSON.stringify({action, value, token: tokens[email], phone: false})})).json();

// ---- The service ----
const id = crypto.randomUUID();
const book = {title: "Ana & Leo", date: "June 12, 2027", welcome: "Thank you for celebrating with us.", cover: "blush", kinds: ["note", "drawing", "voice"],
  prompts: ["What’s your best advice for us?", "Where should we go for our first anniversary?"], seconds: 60, read: false};
const sign = (page, key = crypto.randomUUID(), more = {}, ip) => call("sign", {id, key, page, ...more}, undefined, ip);
const note = {kind: "note", name: "Maya", text: "Never go to bed hungry.", ink: 1, prompt: book.prompts[0]};
assert.equal((await mf.dispatchFetch(api, {method: "POST", headers: {Origin: "https://example.com"}, body: "{}"})).status, 403);
assert.match((await call("list")).error, /Sign in/);
assert.match((await call("open", {id})).error, /available/);
let saved = await call("save", {id, revision: null, open: false, book}, owner);
assert.equal(saved.open, false);
const early = crypto.randomUUID();
assert.equal((await sign(note, early)).closed, true);
for (const action of ["get", "pages", "sound", "hide", "remove", "delete"]) assert.match((await call(action, {id, page: 1}, other)).error, /available/, action);
assert.match((await call("save", {id, revision: saved.revision, open: true, book}, other)).error, /available/);
assert.match((await call("save", {id, revision: null, open: true, book}, owner)).error, /changed somewhere else/);
for (const bad of [{...book, title: ""}, {...book, cover: "x"}, {...book, kinds: []}, {...book, seconds: 999}, {...book, prompts: Array(9).fill("a")}, null]) {
  assert.ok((await call("save", {id: crypto.randomUUID(), revision: null, book: bad}, owner)).error, JSON.stringify(bad));
}
saved = await call("save", {id, revision: saved.revision, open: true, book}, owner);
// A page that waited on an iPad arrives once, with the time it was made.
assert.deepEqual(await sign(note, early, {waited: 7200000}), {signed: true});
assert.deepEqual(await sign(note, early), {signed: true});
const sound = Buffer.alloc(2500000, 7).map((_, index) => index % 251);
assert.ok((await sign({kind: "voice", name: "Ben", type: "audio/mp4", seconds: 42, peaks: [10, 90], data: sound.toString("base64")})).signed);
const stroke = {c: 1, w: 10, p: [10, 10, 500, 400]};
assert.ok((await sign({kind: "drawing", name: "", strokes: [stroke, {...stroke, c: -1}]})).signed);
for (const bad of [null, {kind: "x"}, {...note, text: " "}, {...note, text: "a".repeat(1001)}, {...note, ink: 10}, {kind: "drawing", strokes: []},
  {kind: "drawing", strokes: [{...stroke, p: [10, 751]}]}, {kind: "drawing", strokes: [{...stroke, p: [1, 2, 3]}]}, {kind: "drawing", strokes: [{...stroke, c: "red"}]},
  {kind: "drawing", strokes: Array(20).fill({...stroke, p: Array(4000).fill(5)})},
  {kind: "voice", type: "text/html", seconds: 5, peaks: [], data: "aaaa"}, {kind: "voice", type: "audio/mp4", seconds: 500, peaks: [], data: "aaaa"},
  {kind: "voice", type: "audio/mp4", seconds: 5, peaks: [], data: "%%%"}, {kind: "voice", type: "audio/mp4", seconds: 5, peaks: [], data: ""}]) {
  assert.ok((await sign(bad)).error, JSON.stringify(bad)?.slice(0, 80));
}
let {pages} = await call("pages", {id}, owner);
assert.deepEqual(pages.map(page => page.name), ["Maya", "Ben", ""]);
assert.ok(Math.abs(Date.now() - pages[0].at - 7200000) < 60000);
assert.ok(Buffer.from((await call("sound", {id, page: pages[1].id}, owner)).data, "base64").equals(sound));
// Guests can read only when the owner allows it, and never see hidden pages.
for (const action of ["read", "listen"]) assert.match((await call(action, {id, page: pages[1].id})).error, /Only the person/);
assert.equal((await call("open", {id})).count, 0);
saved = await call("save", {id, revision: saved.revision, open: true, book: {...book, read: true}}, owner);
await call("hide", {id, page: pages[1].id, hidden: true}, owner);
assert.deepEqual((await call("read", {id})).pages.map(page => page.name), ["Maya", ""]);
assert.match((await call("listen", {id, page: pages[1].id})).error, /deleted/);
await call("hide", {id, page: pages[1].id, hidden: false}, owner);
assert.ok((await call("listen", {id, page: pages[1].id})).data);
await call("remove", {id, page: pages[1].id}, owner);
assert.match((await call("sound", {id, page: pages[1].id}, owner)).error, /deleted/);
assert.doesNotMatch(JSON.stringify([await call("open", {id}), await call("read", {id})]), /example\.com|revision/);
// Long books arrive in groups, with every page once.
const large = {kind: "drawing", name: "Big", strokes: Array(10).fill({c: 2, w: 5, p: Array(5000).fill(700)})};
for (let count = 0; count < 14; count++) assert.ok((await sign(large, undefined, {}, "10.0.0.2")).signed);
const seen = [];
let after, groups = 0;
do { const group = await call("pages", {id, after}, owner); seen.push(...group.pages.map(page => page.id)); after = group.more; groups++; } while (after);
assert.ok(groups > 1);
assert.deepEqual([seen.length, new Set(seen).size], [16, 16]);
// One place can't flood a book, and others can still sign.
let last;
for (let count = 0; count < 101; count++) last = await sign(note, undefined, {}, "10.0.0.9");
assert.match(last.error, /Too many/);
assert.ok((await sign(note, undefined, {}, "10.0.0.8")).signed);
// All books together stop at the shared limit (7 MB here), and deleting makes room again.
const share = async () => (await call("list", {}, owner)).used;
assert.ok(Math.abs(await share() - .4) < .05, "about 2.8 MB: " + await share());
const loud = {kind: "voice", name: "Ben", type: "audio/mp4", seconds: 42, peaks: [10], data: sound.toString("base64")};
const twice = crypto.randomUUID();
const pair = await Promise.all([sign(loud, twice, {}, "10.0.0.3"), sign(loud, twice, {}, "10.0.0.3")]);
assert.ok(pair.some(reply => reply.signed));
assert.equal((await sign(loud, undefined, {}, "10.0.0.3")).full, true);
const loudest = (await call("pages", {id, after: seen.at(-1)}, owner)).pages.filter(page => page.kind === "voice");
assert.equal(loudest.length, 1);
await call("remove", {id, page: loudest[0].id}, owner);
assert.ok(Math.abs(await share() - .4) < .05);
assert.deepEqual((await call("list", {}, other)).books, []);
await call("delete", {id}, owner);
assert.equal(await share(), 0);
assert.match((await call("open", {id})).error, /available/);
assert.deepEqual((await call("list", {}, owner)).books, []);
console.log("Passed: owner-only books, signing once, bad pages, sounds, hiding, reading by guests, long books and floods.");

// ---- The pages ----
const browser = await playwright.chromium.launch({...(process.env.CHROME && {executablePath: process.env.CHROME}),
  args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=user-gesture-required"]});
const types = {".html": "text/html", ".js": "text/javascript", ".css": "text/css"};
const errors = [];
let online = true;
async function open(options, email) {
  const page = await browser.newPage({viewport: {width: 1280, height: 900}, deviceScaleFactor: 2, acceptDownloads: true, permissions: ["microphone"], ...options});
  page.setDefaultTimeout(15000);
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/*", async route => {
    const request = route.request(), url = new URL(request.url());
    const cors = {"Access-Control-Allow-Origin": site, "Access-Control-Allow-Credentials": "true", "Access-Control-Allow-Headers": "content-type,authorization", "Access-Control-Allow-Methods": "POST,GET"};
    if (url.origin === site) {
      const path = "guestbook-pages" + url.pathname + (url.pathname.endsWith("/") ? "index.html" : "");
      if (!existsSync(path)) return route.fulfill({status: 404, body: ""});
      return route.fulfill({contentType: types[extname(path)], body: readFileSync(path)});
    }
    if (request.method() === "OPTIONS") return route.fulfill({status: 204, headers: cors});
    if (url.href === api) {
      if (!online) return route.abort();
      const reply = await mf.dispatchFetch(api, {method: "POST", headers: {Origin: site}, body: request.postData()});
      return route.fulfill({headers: cors, contentType: "application/json", body: await reply.text()});
    }
    if (url.hostname === "script.google.com") return route.fulfill({headers: cors, json: context.doPost({postData: {contents: request.postData()}})});
    if (url.hostname === "signin.charlesmaus.com") {
      return route.fulfill({headers: cors, json: !email ? {signedIn: false} : url.pathname === "/session" ? {signedIn: true, email, token: token(email)} : {signedIn: true}});
    }
    return route.fulfill({status: 404, headers: cors, body: ""});
  });
  return page;
}
const shot = async (page, name, options) => {
  if (!process.env.SHOTS) return;
  await page.waitForTimeout(700);
  await page.screenshot({path: process.env.SHOTS + "/" + name + ".png", ...options});
};
const fits = async (page, name) => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), name + " is wider than the screen");
const phone = {viewport: {width: 390, height: 844}, hasTouch: true, isMobile: true};
const tablet = {viewport: {width: 1180, height: 820}, hasTouch: true, isMobile: true};

const maker = await open({}, owner);
await maker.goto(site);
await maker.getByText("No books yet").waitFor();
await maker.waitForFunction(() => document.querySelector('[data-app-link="guestbook"][aria-current]'));
await maker.getByRole("button", {name: "Wedding"}).click();
await maker.getByLabel("Title", {exact: true}).fill("Ana & Leo");
await maker.getByLabel(/^Line under/).fill("June 12, 2027");
await maker.getByRole("radio", {name: "Garden"}).check({force: true});
assert.equal(await maker.locator(".book-preview .cover").getAttribute("data-cover"), "garden");
await maker.getByRole("radio", {name: "Blush"}).check({force: true});
await maker.getByLabel(/Let anyone/).check();
await shot(maker, "setup", {fullPage: true});
await maker.getByRole("button", {name: "Open for guests"}).click();
const address = await maker.getByRole("textbox", {name: "Guest link"}).inputValue();
assert.match(address, /^https:\/\/guestbook\.charlesmaus\.com\/sign\/\?book=[a-f0-9-]{36}$/);
await shot(maker, "ipad-dialog");
await maker.getByRole("button", {name: "Done"}).click();

const guest = await open(tablet);
await guest.goto(address);
await shot(guest, "guest-cover");
const begin = async (page = guest) => { await page.getByRole("button", {name: "Open Ana & Leo"}).click(); await page.locator(".choices").waitFor(); };
await begin();
await shot(guest, "guest-choose");
await fits(guest, "choosing");
const question = await guest.locator(".question").textContent();
await guest.getByRole("button", {name: "Ask me something else"}).click();
assert.notEqual(await guest.locator(".question").textContent(), question);

// A note.
await guest.getByRole("button", {name: "Write a note"}).click();
assert.equal(await guest.getByRole("button", {name: "Next"}).isDisabled(), true);
await guest.getByLabel("Your note").fill("Laugh every day, even about the dishes. We love you both!");
await guest.getByRole("button", {name: "Purple"}).click();
await shot(guest, "guest-note");
await guest.getByRole("button", {name: "Next"}).click();
await guest.getByRole("button", {name: "‹ Back"}).click();
assert.match(await guest.getByLabel("Your note").inputValue(), /^Laugh/, "going back keeps the note");
await guest.getByRole("button", {name: "Next"}).click();
await guest.getByLabel("Sign your name").fill("Aunt <b>Rosa</b>");
await guest.getByRole("button", {name: "Sign the book"}).click();
await guest.getByRole("heading", {name: "Thank you, Aunt <b>Rosa</b>!"}).waitFor();
await guest.getByRole("button", {name: "Close"}).click();

// A drawing, with undo and clear.
await begin();
await guest.getByRole("button", {name: "Draw a picture"}).click();
const pad = await guest.locator(".pad").boundingBox();
const line = async (points, page = guest, box = pad) => {
  const spot = ([x, y]) => [box.x + x * box.width, box.y + y * box.height];
  await page.mouse.move(...spot(points[0]));
  await page.mouse.down();
  for (const point of points.slice(1)) await page.mouse.move(...spot(point), {steps: 3});
  await page.mouse.up();
};
const curve = (cx, cy, r, from = 0, to = 6.3) => Array.from({length: 26}, (_, index) => { const turn = from + (to - from) * index / 25; return [cx + r * .75 * Math.cos(turn), cy + r * Math.sin(turn)]; });
const heart = (cx, cy, size) => Array.from({length: 34}, (_, index) => { const turn = index / 33 * 6.283; return [cx + size * .75 * 16 * Math.sin(turn) ** 3 / 16, cy - size * (13 * Math.cos(turn) - 5 * Math.cos(2 * turn) - 2 * Math.cos(3 * turn) - Math.cos(4 * turn)) / 16]; });
await line([[.1, .1], [.9, .9]]);
await guest.getByRole("button", {name: "Clear"}).click();
assert.equal(await guest.getByRole("button", {name: "Next"}).isDisabled(), true);
await guest.getByRole("button", {name: "Bring it back"}).click();
await guest.getByRole("button", {name: "Undo"}).click();
for (const [cx, dress] of [[.33, "Blue"], [.67, "Pink"]]) {
  await guest.getByRole("button", {name: "Black"}).click();
  await line(curve(cx, .4, .1));
  await line(curve(cx, .41, .05, .5, 2.64));
  await line([[cx - .025, .37], [cx - .024, .38]]);
  await line([[cx + .025, .37], [cx + .024, .38]]);
  await guest.getByRole("button", {name: dress}).click();
  await line([[cx, .5], [cx - .08, .85], [cx + .08, .85], [cx, .5]]);
}
await guest.getByRole("button", {name: "Red"}).click();
await guest.getByRole("button", {name: "Thick"}).click();
await line(heart(.5, .22, .1));
await guest.getByRole("button", {name: "Green"}).click();
await line([[.08, .9], [.3, .93], [.6, .9], [.92, .93]]);
await shot(guest, "guest-draw");
await fits(guest, "drawing");
await guest.getByRole("button", {name: "Next"}).click();
await guest.getByLabel("Sign your name").fill("Theo, age 7");
await shot(guest, "guest-sign");
await guest.getByRole("button", {name: "Sign the book"}).click();
await guest.getByText("Your page is in the book.").waitFor();
await shot(guest, "guest-thanks");
await guest.getByRole("button", {name: "Close"}).click();

// A voice message, recorded from the browser's stand-in microphone while the connection is down.
await begin();
online = false;
await guest.getByRole("button", {name: "Leave a voice message"}).click();
await guest.getByRole("button", {name: "Start recording"}).click();
await guest.getByRole("button", {name: "Stop recording"}).waitFor();
await guest.waitForTimeout(3300);
await shot(guest, "guest-voice");
await guest.getByRole("button", {name: "Stop recording"}).click();
await guest.getByRole("button", {name: /^Play voice message/}).click();
await guest.locator(".voice-bars .on").first().waitFor();
await guest.getByRole("button", {name: "Next"}).click();
await guest.getByLabel("Sign your name").fill("Grandpa Joe");
await guest.getByRole("button", {name: "Sign the book"}).click();
await guest.getByText("Thank you, Grandpa Joe!").waitFor();
await guest.getByRole("button", {name: "Close"}).click();
await guest.getByText("1 page is waiting on this device until it’s back online.").waitFor();
online = true;
// The page survives a reload before it has been sent.
await guest.reload();
await guest.getByRole("button", {name: "Open Ana & Leo"}).waitFor();
await guest.waitForFunction(() => document.getElementById("waiting")?.textContent === "");

// Guests reading the book.
await begin();
await guest.getByRole("button", {name: "Read what others left"}).click();
await guest.getByText("Signed by 3 guests").waitFor();
await guest.getByRole("button", {name: "Next pages"}).click();
await guest.getByRole("button", {name: "Watch it being drawn"}).click();
await guest.waitForFunction(() => document.querySelector(".page-replay")?.disabled === false);
await guest.getByRole("button", {name: /^Play voice message, 0:0\d/}).click();
await guest.locator(".voice-bars .on").first().waitFor();
await shot(guest, "guest-read");
assert.equal(await guest.getByRole("button", {name: "Delete"}).count(), 0);

// Someone walks away. The book closes for the next guest.
const quick = await open(tablet);
await quick.clock.install();
await quick.goto(address);
await quick.getByRole("button", {name: "Open Ana & Leo"}).click();
await quick.clock.runFor(1000);
await quick.getByRole("button", {name: "Write a note"}).click();
await quick.getByLabel("Your note").fill("Half a thought");
await quick.clock.runFor(125000);
await quick.getByText("Still there?").waitFor();
await quick.getByRole("button", {name: "Keep going"}).click();
assert.equal(await quick.getByLabel("Your note").inputValue(), "Half a thought");
await quick.clock.runFor(160000);
await quick.getByText("Tap the book to sign it").waitFor();
await quick.close();

// The owner's pages.
await maker.getByRole("tab", {name: "Pages"}).click();
await maker.getByText("Signed by 3 guests").waitFor();
await maker.getByRole("button", {name: "Next pages"}).click();
await shot(maker, "owner-book");
await maker.getByRole("button", {name: "All pages"}).click();
await maker.getByRole("article", {name: "Page by Grandpa Joe"}).waitFor();
await shot(maker, "owner-grid", {fullPage: true});
const rosa = maker.locator(".book-item").first();
await rosa.getByRole("button", {name: "Hide"}).click();
await rosa.getByRole("button", {name: "Show"}).waitFor();
const [file] = await Promise.all([maker.waitForEvent("download"), maker.getByRole("button", {name: "Download everything"}).click()]);
assert.equal(file.suggestedFilename(), "Ana & Leo.zip");
const {execFileSync} = await import("node:child_process");
const listing = execFileSync("python3", ["-I", "-c", "import sys,zipfile\nz=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None\nprint('\\n'.join(z.namelist()));print(z.read('Guest book.txt').decode())", await file.path()], {encoding: "utf8"});
assert.match(listing, /Drawings\/001 Theo, age 7\.png/);
assert.match(listing, /Voice messages\/002 Grandpa Joe\.(m4a|webm)/);
assert.doesNotMatch(listing, /Rosa/, "hidden pages stay out");
await rosa.getByRole("button", {name: "Show"}).click();
await rosa.getByRole("button", {name: "Hide"}).waitFor();
await maker.evaluate(() => { window.print = () => { window.printed = true; }; });
await maker.getByRole("button", {name: "Print"}).click();
await maker.waitForFunction(() => window.printed);
if (process.env.SHOTS) await maker.pdf({path: process.env.SHOTS + "/print.pdf", printBackground: true, preferCSSPageSize: true});
await rosa.getByRole("button", {name: "Delete"}).click();
await maker.getByRole("dialog").getByRole("button", {name: "Delete"}).click();
await maker.getByRole("tab", {name: "Pages (2)"}).waitFor();
await maker.getByRole("button", {name: "Close the book"}).click();
await maker.getByRole("dialog").getByRole("button", {name: "Close the book"}).click();
await maker.getByText("Closed.", {exact: true}).waitFor();
await guest.goto(address);
await guest.getByText("This guest book is closed.").waitFor();
await guest.getByRole("button", {name: "Read the book"}).click();
await guest.getByText("Signed by 2 guests").waitFor();
await maker.getByRole("button", {name: "Open for guests"}).click();
await maker.getByRole("button", {name: "Done"}).click();

// Phones and an iPad standing up.
for (const [name, options] of [["phone", phone], ["portrait", {...tablet, viewport: {width: 820, height: 1180}}], ["small", {...phone, viewport: {width: 844, height: 390}}]]) {
  const page = await open(options);
  await page.goto(address);
  await fits(page, name + " cover");
  await shot(page, name + "-cover");
  await begin(page);
  await fits(page, name + " choose");
  await shot(page, name + "-choose");
  for (const [kind, title] of [["note", "Write a note"], ["draw", "Draw a picture"], ["voice", "Leave a voice message"], ["read", "Read what others left"]]) {
    await page.getByRole("button", {name: title}).click();
    if (kind === "read") await page.getByRole("button", {name: "Next pages"}).click();
    await fits(page, name + " " + kind);
    await shot(page, name + "-" + kind);
    if (kind === "draw") {
      await line([[.2, .2], [.8, .8]], page, await page.locator(".pad").boundingBox());
      await page.getByRole("button", {name: "Next"}).click();
      await fits(page, name + " sign");
      await shot(page, name + "-sign", {fullPage: true});
      await page.getByRole("button", {name: "‹ Back"}).click();
    }
    await page.getByRole("button", {name: "‹ Back"}).click();
  }
  await page.close();
}
records.set("theme." + context.emailDigest_(owner), "dark");
const pocket = await open(phone, owner);
await pocket.goto(site);
await pocket.getByRole("link", {name: "Ana & Leo"}).waitFor();
await fits(pocket, "shelf");
await shot(pocket, "owner-phone-shelf");
await pocket.getByRole("link", {name: "Ana & Leo"}).click();
await pocket.getByText("Signed by 2 guests").waitFor();
await fits(pocket, "owner pages");
await shot(pocket, "owner-phone-pages", {fullPage: true});
await pocket.getByRole("tab", {name: "Cover and settings"}).click();
await fits(pocket, "owner settings");
await shot(pocket, "owner-phone-setup", {fullPage: true});
for (const kind of ["Birthday", "Graduation", "Home or cabin", "Anything else"]) {
  await maker.goto(site);
  await maker.getByRole("button", {name: kind}).click();
  await maker.locator(".book-design").waitFor();
}
await maker.goto(site);
await maker.getByRole("link", {name: "Guest book", exact: true}).last().waitFor();
await shot(maker, "shelf", {fullPage: true});
assert.deepEqual(errors, []);

// Taking Guest book away from the owner closes their books. Losing touch with Apps Script doesn't.
const wedding = new URL(address).searchParams.get("book");
const fresh = () => { tokens[owner] = token(owner); return call("list", {}, owner); };
await fresh();
change(owner, {guestbookInvited: false});
assert.match((await call("open", {id: wedding})).error, /right now/);
change(owner, {guestbookInvited: true});
await fresh();
backend = false;
assert.equal((await call("open", {id: wedding})).book.title, "Ana & Leo");
await browser.close();
await mf.dispose();
console.log("Passed: making a book, signing with a note, drawing and voice message, a lost connection, reading, printing and downloading.");
