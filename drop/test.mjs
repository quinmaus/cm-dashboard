// Runs the real Worker, Apps Script code and pages together. Only Google is replaced.
// Run npm ci in drop, then npm test. Set CHROME to a browser path if Playwright's own isn't installed,
// and SHOTS to a folder to save pictures of each page.
import {Miniflare, Response as MfResponse} from "miniflare";
import {createRequire} from "node:module";
import {readFileSync} from "node:fs";
import {extname} from "node:path";
import {fileURLToPath} from "node:url";
import assert from "node:assert/strict";
import {cleanFileName} from "./model.js";
process.chdir(fileURLToPath(new URL("..", import.meta.url)));
const require = createRequire(import.meta.url);
const {context, records} = require("../verify-sessions.cjs");
let playwright;
try { playwright = require("playwright"); } catch { playwright = createRequire(process.cwd() + "/document-pages/package.json")("playwright-core"); }

const MB = 1048576;
const site = "https://drop.charlesmaus.com", api = "https://drop-api.charlesmaus.com/";
let backend = true;
// Small limits, so filling them is quick.
const mf = new Miniflare({modules: true, modulesRules: [{type: "ESModule", include: ["**/*.js"]}], rootPath: "drop", scriptPath: "entry.js",
  // The real Worker, plus a way to make time pass.
  script: `import worker, {Box as Real} from "./worker.js";
    export {Link, Meter} from "./worker.js";
    export default worker;
    export class Box extends Real {
      age(days) { this.sql.exec("UPDATE sent SET at=at-?", days * 86400000); this.kv.put("checked", 0); }
      async ring() { await this.alarm(); return this.ctx.storage.getAlarm(); }
    }`,
  compatibilityDate: "2026-01-01", bindings: {SITE: site, SESSION_API: "https://script.google.com/macros/s/test/exec", FILE_MB: 3, PERSON_MB: 6, TOTAL_MB: 8},
  durableObjects: {BOXES: {className: "Box", useSQLite: true}, LINKS: {className: "Link", useSQLite: true}, METER: {className: "Meter", useSQLite: true}},
  async outboundService(request) {
    if (!backend) return new MfResponse("down", {status: 503});
    return MfResponse.json(context.doPost({postData: {contents: await request.text()}}));
  }});

const change = (email, values) => {
  const key = context.platformUserKey_(email);
  records.set(key, JSON.stringify({email, ...JSON.parse(records.get(key) || "{}"), ...values}));
};
const owner = "drop-maker@example.com", other = "drop-other@example.com";
for (const email of [owner, other]) change(email, {dropInvited: true, checklistInvited: true});
const token = email => context.newAppSession_(email, "drop", Date.now() + 3600000, "browser").token;
const tokens = {[owner]: token(owner), [other]: token(other)};
const send = (path, body, address = "1.1.1.1") => mf.dispatchFetch(api + path, {method: "POST", headers: {Origin: site, "CF-Connecting-IP": address}, body});
const raw = (action, value, email, address) => send("", JSON.stringify({action, value, token: tokens[email], phone: false}), address);
const call = async (...values) => (await raw(...values)).json();
const bytes = (size, seed = 1) => Buffer.from(Uint8Array.from({length: size}, (_, index) => index * seed % 251));
const describe = files => files.map(([name, data, type = ""]) => ({name, size: data.length, type}));
// Sends files like the page does.
async function deliver(id, files, {name = "Ann", note = "", password, key = crypto.randomUUID(), address} = {}) {
  const started = await call("start", {id, key, password, delivery: {name, note, files: describe(files)}}, undefined, address);
  if (started.error) return started;
  for (const [index, numbers] of started.missing.entries()) for (const number of numbers) {
    const reply = await (await send(`part/${id}/${key}/${index}/${number}`, files[index][1].subarray(number * MB, (number + 1) * MB))).json();
    if (reply.error) return reply;
  }
  return call("finish", {id, key});
}
const read = async (file, email = owner) => {
  const parts = [];
  for (let part = 0; part < Math.ceil(file.size / MB); part++) parts.push(Buffer.from(await (await raw("download", {file: file.id, part}, email)).arrayBuffer()));
  return Buffer.concat(parts);
};

// ---- The service ----
assert.equal((await mf.dispatchFetch(api, {method: "POST", headers: {Origin: "https://example.com"}, body: "{}"})).status, 403);
assert.match((await call("list")).error, /Sign in/);
assert.match((await call("save", {link: {title: " "}}, owner)).error, /name/);
const {id} = await call("save", {link: {title: "Photos", about: "Any size"}}, owner);
assert.match(id, /^[a-z2-7]{16}$/);
const opened = await call("read", {id});
assert.deepEqual([opened.title, opened.closed, opened.most, opened.room], ["Photos", "", 3 * MB, 6 * MB]);
assert.doesNotMatch(JSON.stringify(opened), /drop-maker/);
assert.match((await call("read", {id: "a".repeat(16)})).error, /isn’t available/);

const big = bytes(2 * MB + 77, 3), small = bytes(10, 5), empty = Buffer.alloc(0);
assert.deepEqual(await deliver(id, [["big.bin", big, "application/x-thing"], ["../a:b.txt", small, "bad type"], ["empty", empty]], {note: "Hello"}), {done: true});
let box = await call("files", {id}, owner);
assert.deepEqual(box.sent[0].files.map(({name, size, type}) => [name, size, type]), [["big.bin", big.length, "application/x-thing"], ["_a_b.txt", 10, ""], ["empty", 0, ""]]);
assert.deepEqual([box.sent[0].name, box.sent[0].note, box.sent[0].fresh, box.used], ["Ann", "Hello", true, big.length + 10]);
assert.deepEqual(await read(box.sent[0].files[0]), big);
assert.deepEqual(await read(box.sent[0].files[1]), small);
assert.equal((await call("files", {id}, owner)).sent[0].fresh, false);
const plain = await raw("download", {file: box.sent[0].files[0].id, part: 0}, owner);
assert.deepEqual([plain.headers.get("Content-Type"), plain.headers.get("X-Content-Type-Options")], ["application/octet-stream", "nosniff"]);

// Nobody else gets in, signed in or not.
for (const action of ["files", "delete", "open", "save"]) assert.match((await call(action, {id, link: {title: "Mine now"}}, other)).error, /deleted/, action);
assert.match((await call("download", {file: box.sent[0].files[0].id, part: 0}, other)).error, /deleted/);
assert.match((await call("download", {file: box.sent[0].files[0].id, part: 0})).error, /Sign in/);
await call("remove", {sent: box.sent[0].id}, other);
assert.equal((await call("files", {id}, owner)).sent.length, 1);
assert.deepEqual((await call("list", {}, other)).links, []);

// Bad deliveries.
assert.match((await deliver(id, [])).error, /Choose a file/);
assert.match((await deliver(id, [["a", small]], {name: " "})).error, /your name/);
assert.match((await deliver(id, [["a.mov", {length: 3 * MB + 1}]])).error, /over 3 MB/);
assert.match((await deliver(id, Array(21).fill(["a", small]))).error, /up to 20/);
for (const size of [-1, 1.5, "5", null]) assert.match((await deliver(id, [["a", {length: size}]])).error, /Choose the files again/);
const key = crypto.randomUUID();
const delivery = {name: "Bo", files: [{name: "x", size: MB + 5}]};
assert.deepEqual((await call("start", {id, key, delivery})).missing, [[0, 1]]);
const part = async (number, data, index = 0, by = key) => (await send(`part/${id}/${by}/${index}/${number}`, data)).json();
assert.match((await part(1, bytes(6))).error, /changed/);
assert.match((await part(2, bytes(5))).error, /changed/);
assert.match((await part(0, bytes(MB), 1)).error, /Send the files again/);
assert.match((await part(0, bytes(MB), 0, crypto.randomUUID())).error, /Send the files again/);
assert.match((await part(0, bytes(MB + 1))).error, /too long|changed/);
assert.deepEqual(await part(0, bytes(MB)), {});
// Not there until everything arrived, and starting again carries on.
assert.deepEqual((await call("finish", {id, key})).missing, [[1]]);
assert.equal((await call("files", {id}, owner)).sent.length, 1);
assert.deepEqual((await call("start", {id, key, delivery})).missing, [[1]]);
await call("cancel", {id, key});
assert.match((await part(1, bytes(5))).error, /Send the files again/);

// Full: one person's limit, then everyone's, also when two people send at once.
assert.match((await deliver(id, [["a", bytes(3 * MB)], ["b", bytes(MB)]])).error, /enough room/);
const race = await Promise.all([1, 2].map(seed => deliver(id, [["race", bytes(2 * MB, seed)]])));
assert.deepEqual([race.filter(reply => reply.done).length, race.filter(reply => /enough room/.test(reply.error)).length], [1, 1]);
const theirs = await call("save", {link: {title: "Theirs"}}, other);
assert.match((await deliver(theirs.id, [["a", bytes(3 * MB)], ["b", bytes(MB)]])).error, /enough room/);
assert.deepEqual(await deliver(theirs.id, [["a", bytes(3 * MB)]]), {done: true});
box = await call("files", {id}, owner);
assert.equal((await call("remove", {sent: box.sent[0].id}, owner)).used, big.length + 10);
assert.deepEqual(await deliver(theirs.id, [["b", bytes(2 * MB)]]), {done: true});
await call("delete", {id: theirs.id}, other);
assert.match((await call("read", {id: theirs.id})).error, /isn’t available|deleted/);
assert.equal((await call("list", {}, other)).used, 0);

// Closing, and passwords.
await call("open", {id, open: false}, owner);
assert.deepEqual(await call("read", {id}), {title: "Photos", closes: "", closed: "off"});
assert.match((await deliver(id, [["a", small]])).error, /stopped taking/);
await call("save", {id, link: {title: "Photos", closes: "2020-01-01T00:00:00Z"}}, owner);
assert.match((await call("open", {id, open: true}, owner)).error, /closing date/);
await call("save", {id, link: {title: "Photos"}, password: "pass wörd"}, owner);
assert.equal((await call("open", {id, open: true}, owner)).locked, true);
const locked = await call("read", {id}, undefined, "2.2.2.2");
assert.deepEqual([locked.ask, locked.title], [true, undefined]);
assert.equal((await call("read", {id, password: "nope"}, undefined, "2.2.2.2")).wrong, true);
assert.equal((await call("read", {id, password: "pass wörd"}, undefined, "2.2.2.2")).title, "Photos");
assert.equal((await deliver(id, [["a", small]], {address: "2.2.2.2"})).ask, true);
assert.deepEqual(await deliver(id, [["a", small]], {password: "pass wörd", address: "2.2.2.2"}), {done: true});
const guesses = await Promise.all(Array.from({length: 15}, (_, index) => call("read", {id, password: "guess" + index}, undefined, "3.3.3.3")));
assert.equal(guesses.filter(reply => /too many/.test(reply.error)).length, 5);
assert.match((await call("read", {id, password: "pass wörd"}, undefined, "3.3.3.3")).error, /too many/);
assert.equal((await call("save", {id, link: {title: "Photos"}}, owner)).locked, true);
assert.match((await call("save", {id, link: {title: "Photos"}, password: "abc"}, owner)).error, /4 to 100/);
assert.equal((await call("save", {id, link: {title: "Photos"}, password: ""}, owner)).locked, false);
assert.equal((await call("read", {id})).title, "Photos");

// Old files go by themselves, and so does everything of a deleted account.
const boxes = await mf.getDurableObjectNamespace("BOXES");
const boxFor = email => boxes.get(boxes.idFromName(email));
await deliver(id, [["later", small]]);
await call("start", {id, key: crypto.randomUUID(), delivery});
const held = (await call("list", {}, owner)).used;
await boxFor(owner).age(0.1);
await boxFor(owner).ring();
assert.equal((await call("list", {}, owner)).used, held - MB - 5, "an unfinished delivery gives its space back");
await boxFor(owner).age(29);
assert.ok((await call("files", {id}, owner)).sent.length >= 2);
await boxFor(owner).age(1);
assert.ok(await boxFor(owner).ring() > Date.now());
assert.deepEqual([(await call("files", {id}, owner)).sent, (await call("list", {}, owner)).used], [[], 0]);
const leaving = await call("save", {link: {title: "Leaving"}}, other);
await deliver(leaving.id, [["a", bytes(3 * MB)]]);
change(other, {deleted: true});
await boxFor(other).age(0);
assert.equal(await boxFor(other).ring(), null);
change(other, {deleted: undefined});
assert.match((await call("read", {id: leaving.id})).error, /deleted|isn’t available/);
assert.deepEqual(await deliver(id, [["a", bytes(3 * MB)], ["b", bytes(3 * MB)]]), {done: true}, "the deleted account's space is free");
await call("delete", {id}, owner);
assert.deepEqual([(await call("list", {}, owner)).links, (await call("list", {}, owner)).used], [[], 0]);

assert.equal(cleanFileName("photo\u202Egpj.exe"), "photogpj.exe");
assert.equal(cleanFileName("  ..\\..\\con?.txt. "), "_.._con_.txt");
assert.equal(cleanFileName(""), "file");
assert.ok(cleanFileName("x".repeat(400) + ".pdf").endsWith(".pdf"));
console.log("Passed: links, sending and reading files, other accounts, carrying on, limits, closing and passwords.");

// ---- The pages ----
const browser = await playwright.chromium.launch(process.env.CHROME ? {executablePath: process.env.CHROME} : {});
const types = {".html": "text/html", ".js": "text/javascript", ".css": "text/css"};
const errors = [], uploads = [];
let failing = 0;
async function open(options, email) {
  const page = await browser.newPage({viewport: {width: 1280, height: 900}, deviceScaleFactor: 2, ...options});
  page.setDefaultTimeout(10000);
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (/Content Security|Uncaught/.test(message.text())) errors.push(message.text()); });
  const cors = {"Access-Control-Allow-Origin": site, "Access-Control-Allow-Credentials": "true", "Access-Control-Allow-Headers": "content-type,authorization,x-upload-content-type", "Access-Control-Allow-Methods": "POST,GET,PUT", "Access-Control-Expose-Headers": "Location"};
  await page.route("**/*", async route => {
    const request = route.request(), url = new URL(request.url());
    if (!url.protocol.startsWith("http")) return route.continue();
    if (url.origin === site) {
      const path = url.pathname === "/" ? "/index.html" : url.pathname;
      return route.fulfill({contentType: types[extname(path)], body: readFileSync("drop-pages" + path)});
    }
    if (request.method() === "OPTIONS") return route.fulfill({status: 204, headers: cors});
    if (url.href.startsWith(api)) {
      if (url.pathname.startsWith("/part/")) {
        assert.equal(request.headers()["content-type"], undefined, "pieces are sent without asking the browser for permission first");
        if (failing) { failing--; return route.abort(); }
      }
      const reply = await mf.dispatchFetch(url.href, {method: "POST", headers: {Origin: site}, body: request.postDataBuffer()});
      return route.fulfill({status: reply.status, headers: cors, contentType: reply.headers.get("Content-Type"), body: Buffer.from(await reply.arrayBuffer())});
    }
    if (url.hostname === "script.google.com") return route.fulfill({headers: cors, json: context.doPost({postData: {contents: request.postData()}})});
    if (url.hostname === "www.googleapis.com") {
      if (request.method() === "GET") return route.fulfill({headers: cors, json: {files: []}});
      if (request.method() === "PUT") { uploads.at(-1).size = request.postDataBuffer().length; return route.fulfill({headers: cors, json: {id: "f"}}); }
      uploads.push(request.postDataJSON());
      return route.fulfill({headers: {...cors, Location: "https://www.googleapis.com/upload/here"}, json: {id: "id" + uploads.length}});
    }
    if (url.hostname === "signin.charlesmaus.com") {
      return route.fulfill({headers: cors, json: !email ? {signedIn: false} : url.pathname === "/session" ? {signedIn: true, email, token: token(email)}
        : url.pathname === "/google" ? {signedIn: true, token: "google", expires: Date.now() + 3600000} : {signedIn: true}});
    }
    return route.fulfill({status: 404, headers: cors, body: ""});
  });
  return page;
}
const shot = (page, name, options) => process.env.SHOTS && page.screenshot({path: process.env.SHOTS + "/" + name + ".png", ...options});
const phone = {viewport: {width: 390, height: 844}, hasTouch: true, isMobile: true};
const fits = async (page, name) => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), name + " is wider than the screen");

const maker = await open({}, owner);
await maker.goto(site);
await maker.getByText("You have no links yet.").waitFor();
await maker.waitForFunction(() => document.querySelector('[data-app-link="drop"][aria-current]'));
await maker.getByRole("button", {name: "New link"}).click();
await maker.getByRole("button", {name: "Make link"}).click();
await maker.getByText("Give the link a name.").waitFor();
await maker.getByLabel("What should people send?").fill("Team photos from Saturday");
await maker.getByLabel("Instructions (optional)").fill("Send your favorites from the game. Full size is best.");
await maker.getByLabel("Ask for a password").check();
await maker.getByLabel("Password", {exact: false}).last().fill("go team");
await shot(maker, "new-link");
await maker.getByRole("button", {name: "Make link"}).click();
const address = await maker.getByRole("textbox", {name: "Link"}).inputValue();
await maker.getByRole("button", {name: "Done"}).click();
await maker.getByText("Nothing yet. Files show here").waitFor();

const guest = await open(phone);
await guest.goto(address);
await guest.getByLabel("Password").fill("wrong");
await guest.getByRole("button", {name: "Continue"}).click();
await guest.getByText("isn’t right").waitFor();
await fits(guest, "password");
await guest.getByLabel("Password").fill("go team");
await guest.getByRole("button", {name: "Continue"}).click();
await guest.getByRole("heading", {name: "Team photos from Saturday"}).waitFor();
assert.equal(await guest.locator(".site-header").isVisible(), false);
await guest.getByRole("button", {name: "Send", exact: true}).click();
await guest.getByText("Choose a file first.").waitFor();
const file = (name, size, seed) => ({name, mimeType: "image/jpeg", buffer: bytes(size, seed)});
await guest.locator("#files").setInputFiles([file("IMG_2041.jpg", 2 * MB + 9, 7), file("huge.jpg", 3 * MB + 1)]);
await guest.getByText("“huge.jpg” is over 3 MB.").waitFor();
await guest.locator("#files").setInputFiles([file("IMG_2041.jpg", 900000, 9), file("setup.exe", 4000, 3), file("mistake.jpg", 50, 3)]);
await guest.getByRole("button", {name: "Remove mistake.jpg"}).click();
await guest.getByRole("button", {name: "Send 3 files"}).click();
await guest.getByText("Add your name.").waitFor();
await guest.getByLabel("Your name").fill("Dana");
await guest.getByLabel("Note (optional)").fill("The second one is my favorite!");
await fits(guest, "send form");
await shot(guest, "send-phone", {fullPage: true});
failing = 2;
await guest.getByRole("button", {name: "Send 3 files"}).click();
await guest.getByRole("heading", {name: "Sent"}).waitFor();
assert.equal(failing, 0);
await guest.waitForTimeout(300);
await shot(guest, "sent-phone");

// A lost connection keeps the files, and trying again finishes without a second copy.
const rival = await open({});
await rival.goto(address);
await rival.getByLabel("Password").fill("go team");
await rival.getByRole("button", {name: "Continue"}).click();
await rival.locator("#files").setInputFiles([file("team.pdf", MB + 3, 2)]);
await rival.getByLabel("Your name").fill("Eli");
await shot(rival, "send-computer");
failing = 1000;
await rival.getByRole("button", {name: "Send 1 file"}).click();
await rival.locator("progress").waitFor();
await rival.getByText("carries on where it stopped").waitFor({timeout: 20000});
failing = 0;
await rival.getByRole("button", {name: "Send 1 file"}).click();
await rival.getByRole("heading", {name: "Sent"}).waitFor();

// The owner gets the files.
await maker.getByRole("link", {name: "← All links"}).click();
await maker.getByText("2 new").waitFor();
await maker.getByText("2 deliveries").waitFor();
await shot(maker, "links");
await maker.getByRole("link", {name: "Team photos from Saturday"}).click();
await maker.getByRole("heading", {name: "Dana"}).waitFor();
assert.equal(await maker.locator(".drop-delivery").count(), 2);
assert.equal(await maker.getByText("can run a program").count(), 1);
await shot(maker, "deliveries", {fullPage: true});
const dana = maker.locator(".drop-delivery", {hasText: "Dana"});
let [saved] = await Promise.all([maker.waitForEvent("download"), dana.getByRole("button", {name: "Download IMG_2041.jpg"}).first().click()]);
assert.equal(saved.suggestedFilename(), "IMG_2041.jpg");
assert.deepEqual(readFileSync(await saved.path()), bytes(2 * MB + 9, 7));
[saved] = await Promise.all([maker.waitForEvent("download"), dana.getByRole("button", {name: "Download all"}).click()]);
assert.match(saved.suggestedFilename(), /^Dana \d{4}-\d\d-\d\d\.zip$/);
const {execFileSync} = await import("node:child_process");
const listed = execFileSync("python3", ["-I", "-c", "import sys,zipfile;z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;print(*[f'{i.filename}:{i.file_size}' for i in z.infolist()],sep='|')", await saved.path()], {encoding: "utf8"}).trim();
assert.equal(listed, `IMG_2041.jpg:${2 * MB + 9}|IMG_2041 (2).jpg:900000|setup.exe:4000`);
await dana.getByRole("button", {name: "Save to Google Drive"}).click();
await dana.getByText("Saved to Google Drive in File drop / Team photos from Saturday.").waitFor();
assert.deepEqual(uploads.map(({name, size, parents}) => [name, size, parents?.[0]]), [["File drop", undefined, undefined], ["Team photos from Saturday", undefined, "id1"],
  ["IMG_2041.jpg", 2 * MB + 9, "id2"], ["IMG_2041.jpg", 900000, "id2"], ["setup.exe", 4000, "id2"]]);
await dana.getByRole("button", {name: "Delete"}).click();
await maker.getByRole("dialog").getByRole("button", {name: "Delete"}).click();
await dana.waitFor({state: "detached"});

// Changing and stopping the link.
await maker.getByRole("button", {name: "Change"}).click();
await maker.getByLabel("Ask for a password").uncheck();
await maker.getByRole("dialog").getByRole("button", {name: "Save"}).click();
await maker.getByText("Saved.", {exact: true}).waitFor();
await guest.goto(address);
await guest.getByRole("heading", {name: "Team photos from Saturday"}).waitFor();
await maker.getByRole("button", {name: "Stop taking files"}).click();
await maker.getByText("can’t send files now").waitFor();
await guest.reload();
await guest.getByText("isn’t taking files right now").waitFor();

// The owner's phone, in dark mode.
await maker.getByRole("button", {name: "Take files again"}).click();
await maker.getByText("can send files again").waitFor();
records.set("theme." + context.emailDigest_(owner), "dark");
const pocket = await open(phone, owner);
await pocket.goto(site);
await pocket.getByRole("link", {name: "Team photos from Saturday"}).waitFor();
await pocket.waitForFunction(() => document.documentElement.dataset.theme === "dark");
await fits(pocket, "links");
await shot(pocket, "links-phone");
await pocket.getByRole("link", {name: "Team photos from Saturday"}).click();
await pocket.getByRole("heading", {name: "Eli"}).waitFor();
await fits(pocket, "deliveries");
await shot(pocket, "deliveries-phone", {fullPage: true});
assert.deepEqual(errors, []);

// Taking File drop away from the owner closes their links. Losing touch with Apps Script doesn't.
const link = new URL(address).searchParams.get("to");
const fresh = () => { tokens[owner] = token(owner); return call("list", {}, owner); };
await fresh();
change(owner, {dropInvited: false});
assert.match((await call("read", {id: link})).error, /right now/);
change(owner, {dropInvited: true});
assert.equal((await fresh()).links.length, 1);
backend = false;
assert.equal((await call("read", {id: link})).title, "Team photos from Saturday");
await browser.close();
await mf.dispose();
console.log("Passed: making a link, sending, a lost connection, downloading, Google Drive, deleting and stopping, on a computer and a phone.");
