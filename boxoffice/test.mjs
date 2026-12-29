// Runs the real Worker, Apps Script code and pages together. Only Google is replaced.
// Run npm ci in boxoffice, then npm test. Set CHROME to a browser path if Playwright's own isn't installed,
// and SHOTS to a folder to save pictures of each page.
import {Miniflare, Response as MfResponse} from "miniflare";
import {createRequire} from "node:module";
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {extname, join} from "node:path";
import {fileURLToPath} from "node:url";
import assert from "node:assert/strict";
import {instant} from "./model.js";
process.chdir(fileURLToPath(new URL("..", import.meta.url)));
const require = createRequire(import.meta.url);
const {context, records} = require("../verify-sessions.cjs");
let playwright;
try { playwright = require("playwright"); } catch { playwright = createRequire(process.cwd() + "/document-pages/package.json")("playwright-core"); }

const site = "https://boxoffice.charlesmaus.com", api = "https://boxoffice-api.charlesmaus.com/";
let backend = true;
const mf = new Miniflare({modules: true, modulesRules: [{type: "ESModule", include: ["**/*.js"]}], rootPath: "boxoffice", scriptPath: "worker.js",
  compatibilityDate: "2026-01-01", bindings: {SITE: site, SESSION_API: "https://script.google.com/macros/s/test/exec"},
  durableObjects: {EVENTS: {className: "BoxEvent", useSQLite: true}, LIBRARIES: {className: "Library", useSQLite: true}},
  async outboundService(request) {
    if (!backend) return new MfResponse("down", {status: 503});
    return MfResponse.json(context.doPost({postData: {contents: await request.text()}}));
  }});

const change = (email, values) => {
  const key = context.platformUserKey_(email);
  records.set(key, JSON.stringify({email, ...JSON.parse(records.get(key) || "{}"), ...values}));
};
const owner = "box-owner@example.com", other = "box-other@example.com";
for (const email of [owner, other]) change(email, {boxofficeInvited: true, checklistInvited: true});
const until = () => Date.now() + 3600000;
const token = email => context.newAppSession_(email, "boxoffice", until(), "browser").token;
const tokens = {[owner]: token(owner), [other]: token(other)};
const call = async (action, value, email) => (await mf.dispatchFetch(api, {method: "POST",
  headers: {Origin: site, "Content-Type": "application/json"}, body: JSON.stringify({action, value, token: tokens[email], phone: false})})).json();
const uuid = () => crypto.randomUUID();

// ---- The service ----
assert.equal(new Date(instant("2027-01-15T19:00", "America/Denver")).toISOString(), "2027-01-16T02:00:00.000Z");
assert.equal(new Date(instant("2027-07-15T19:00", "America/Denver")).toISOString(), "2027-07-16T01:00:00.000Z");
assert.equal(new Date(instant("2027-03-14T03:30", "America/Denver")).toISOString(), "2027-03-14T09:30:00.000Z");
assert.equal(new Date(instant("2027-01-15T00:15", "Asia/Kolkata")).toISOString(), "2027-01-14T18:45:00.000Z");
const wall = shift => new Date(Date.now() + shift * 3600000).toISOString().slice(0, 16);
const id = uuid();
const play = {title: "Spring play", place: "Main hall", starts: wall(48), ends: wall(50), zone: "UTC", limit: 5, each: 3, color: "purple", askEmail: true,
  types: [{id: "aaaaaaaa", name: "Adult"}, {id: "bbbbbbbb", name: "Child", limit: 2}]};
assert.equal((await mf.dispatchFetch(api, {method: "POST", headers: {Origin: "https://example.com"}, body: "{}"})).status, 403);
assert.match((await call("list")).error, /Sign in/);
let saved = await call("save", {id, revision: null, open: false, event: play}, owner);
assert.equal(saved.closed, "off");
const shut = await call("read", {id});
assert.deepEqual(Object.keys(shut.event).sort(), ["color", "title"], "an event that isn't open shows only its name");
const take = (picks, {key = uuid(), request = uuid(), name = "Dana", email = "dana@example.com", event = id} = {}) => call("reserve", {id: event, key, request, name, email, picks});
assert.match((await take({aaaaaaaa: 1})).error, /aren’t available/);
for (const action of ["get", "guests", "add", "cancel", "door-reset", "delete"]) assert.match((await call(action, {id, ticket: 1, name: "A"}, other)).error, /available/, action);
assert.match((await call("save", {id, revision: saved.revision, open: true, event: play}, other)).error, /available/);
assert.match((await call("save", {id, revision: null, open: true, event: play}, owner)).error, /changed somewhere else/);
assert.deepEqual((await call("list", {}, other)).events, []);
saved = await call("save", {id, revision: saved.revision, open: true, event: play}, owner);
for (const bad of [{...play, title: " "}, {...play, starts: "2027-02-30T10:00"}, {...play, starts: ""}, {...play, ends: wall(1)}, {...play, zone: "Mars/Base"}, {...play, zone: undefined},
  {...play, limit: 0}, {...play, limit: 2001}, {...play, each: 1.5}, {...play, types: []}, {...play, types: [play.types[0], {...play.types[1], name: "adult"}]},
  {...play, types: [play.types[0], play.types[0]]}, {...play, types: [null]}, null]) {
  assert.ok((await call("save", {id: uuid(), revision: null, event: bad}, owner)).error, JSON.stringify(bad));
}
const first = uuid(), request = uuid();
let mine = await take({aaaaaaaa: 1, bbbbbbbb: 1}, {key: first, request});
assert.equal(mine.order.tickets.length, 2);
assert.equal(mine.event.types[1].left, 1);
assert.match(mine.order.tickets[0].code, /^[0-9A-HJKMNP-TV-Z]{10}$/);
assert.equal((await take({aaaaaaaa: 1, bbbbbbbb: 1}, {key: first, request})).order.tickets.length, 2, "sending twice gives the same tickets");
assert.match((await take({aaaaaaaa: 2}, {key: first})).error, /already have 2 of the 3/);
assert.match((await take({aaaaaaaa: 4})).error, /up to 3/);
assert.match((await take({aaaaaaaa: 2, bbbbbbbb: 2})).error, /up to 3|Only 1/);
assert.match((await take({aaaaaaaa: 1}, {name: ""})).error, /name/);
assert.match((await take({aaaaaaaa: 1}, {email: "nope"})).error, /email/);
for (const picks of [{}, {aaaaaaaa: -1}, {aaaaaaaa: .5}, {aaaaaaaa: "1"}, {cccccccc: 1}, {__proto__x: 1}, [], null]) assert.ok((await take(picks)).error, JSON.stringify(picks));
assert.doesNotMatch(JSON.stringify(await call("read", {id})), /dana|Dana|door|revision/, "guests stay private");
// Two families going for the last three tickets at the same moment.
const race = await Promise.all([take({aaaaaaaa: 2}), take({aaaaaaaa: 2})]);
assert.deepEqual(race.map(reply => Boolean(reply.order)).sort(), [false, true]);
assert.match(race.find(reply => reply.error).error, /Only 1/);
const last = await take({aaaaaaaa: 1}, {name: "=1+1"});
assert.equal(last.closed, "full");
assert.match((await take({aaaaaaaa: 1})).error, /last tickets/);
assert.match((await call("add", {id, name: "Walk-in", picks: {aaaaaaaa: 1}}, owner)).error, /ran out|last tickets/);
// Someone gives one back, which makes room.
assert.match((await call("return", {id, key: uuid(), ticket: mine.order.tickets[1].id})).error, /isn’t available/);
mine = await call("return", {id, key: first, ticket: mine.order.tickets[1].id});
assert.equal(mine.order.tickets.length, 1);
assert.equal(mine.closed, "");
assert.equal((await call("add", {id, name: "Walk-in", picks: {bbbbbbbb: 1}, arrived: true}, owner)).error, undefined);
assert.match((await call("save", {id, revision: saved.revision, open: true, event: {...play, types: [play.types[1]]}}, owner)).error, /can’t be removed/);
console.log("Passed: owner-only events, ticket limits, the last tickets, repeated requests, giving back and time zones.");

const doorKey = saved.door;
assert.match((await call("door", {id, key: uuid()})).error, /door link/);
let door = await call("door", {id, key: doorKey});
assert.doesNotMatch(JSON.stringify(door), /@example/, "helpers don't see email addresses");
assert.deepEqual(await call("door", {id, key: doorKey, rev: door.rev}), {rev: door.rev});
const code = mine.order.tickets[0].code;
const both = await Promise.all([call("check-in", {id, key: doorKey, code}), call("check-in", {id, key: doorKey, code})]);
assert.deepEqual(both.map(reply => reply.result).sort(), ["in", "used"], "a ticket works once, even at two doors");
assert.match((await call("return", {id, key: first, ticket: mine.order.tickets[0].id})).error, /already used/);
assert.equal((await call("check-in", {id, key: doorKey, code: "https://example.com"})).result, "unknown");
assert.equal((await call("check-in", {id, key: doorKey, code: door.tickets.find(ticket => ticket.returned).code})).result, "returned");
await call("check-out", {id, key: doorKey, ticket: mine.order.tickets[0].id});
const at = Date.now() - 60000;
assert.equal((await call("check-in", {id, key: doorKey, code: code.toLowerCase().replaceAll("1", "l").replaceAll("0", "o") + " ", at})).used, at);
assert.match((await call("check-in", {id, key: uuid(), code})).error, /door link/);
const reset = await call("door-reset", {id}, owner);
assert.notEqual(reset.door, doorKey);
assert.match((await call("door", {id, key: doorKey})).error, /door link/);
await call("cancel", {id, ticket: last.order.tickets[0].id}, owner);
assert.equal((await call("check-in", {id, key: reset.door, code: last.order.tickets[0].code})).result, "returned");
saved = await call("save", {id, revision: saved.revision, open: true, event: {...play, closes: wall(-1)}}, owner);
assert.equal((await call("read", {id})).closed, "time");
console.log("Passed: checking tickets once, the door link and its reset, codes typed by hand, and canceled tickets.");

// ---- The pages ----
const types = {".html": "text/html", ".js": "text/javascript", ".css": "text/css"};
const errors = [];
const launch = args => playwright.chromium.launch({args, ...(process.env.CHROME && {executablePath: process.env.CHROME})});
let browser = await launch([]);
async function open(options, email, from = browser) {
  const page = await from.newPage({viewport: {width: 1280, height: 900}, deviceScaleFactor: 2, timezoneId: "America/Denver", ...(process.env.SHOTS && {reducedMotion: "reduce"}), ...options});
  page.setDefaultTimeout(10000);
  page.offline = false;
  page.on("pageerror", error => errors.push(error.message));
  page.on("dialog", dialog => dialog.accept());
  await page.route("**/*", async route => {
    const request = route.request(), url = new URL(request.url());
    const cors = {"Access-Control-Allow-Origin": site, "Access-Control-Allow-Credentials": "true", "Access-Control-Allow-Headers": "content-type", "Access-Control-Allow-Methods": "POST,GET"};
    if (url.origin === site) {
      const path = url.pathname === "/" ? "/index.html" : url.pathname;
      return route.fulfill({contentType: types[extname(path)], body: readFileSync("boxoffice-pages" + path)});
    }
    if (page.offline) return route.abort();
    if (request.method() === "OPTIONS") return route.fulfill({status: 204, headers: cors});
    if (url.href === api) {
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
const shot = async (page, name, options) => { if (process.env.SHOTS) { await page.screenshot({path: process.env.SHOTS + "/" + name + ".png", ...options}); } };
const phone = {viewport: {width: 390, height: 844}, hasTouch: true, isMobile: true};
const fits = async (page, name) => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), name + " is wider than the screen");
const downloaded = async (page, name) => {
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", {name}).first().click()]);
  return {name: file.suggestedFilename(), path: await file.path()};
};

const maker = await open({}, owner);
await maker.goto(site);
await maker.getByRole("link", {name: "Spring play"}).waitFor();
await maker.waitForFunction(() => document.querySelector('[data-app-link="boxoffice"][aria-current]'));
await maker.getByRole("button", {name: "New event"}).click();
await maker.getByLabel("Name", {exact: true}).fill("Winter concert");
// The event is an hour away, on the clock in Denver.
const denver = hours => new Date(Date.now() + hours * 3600000).toLocaleString("sv", {timeZone: "America/Denver"}).slice(0, 16).replace(" ", "T");
await maker.getByLabel("Starts", {exact: true}).fill(denver(1));
await maker.getByLabel("Ends (optional)").fill(denver(3));
await maker.getByLabel("Place (optional)").fill("Riverside High School auditorium");
await maker.getByLabel("Description (optional)").fill("The band, the choir and the jazz ensemble play together. Doors open half an hour early.");
await maker.getByRole("radio", {name: "Blue"}).check();
await maker.getByLabel("Tickets in all").fill("120");
await maker.getByRole("textbox", {name: "Kind of ticket 1"}).fill("Adult");
await maker.getByRole("button", {name: "Add a kind of ticket"}).click();
await maker.keyboard.type("Student");
await maker.getByLabel("At most").nth(1).fill("2");
await maker.getByRole("button", {name: "Open tickets"}).click();
await maker.getByRole("heading", {name: "Tickets are open"}).waitFor();
const address = await maker.getByRole("textbox", {name: "Link"}).inputValue();
await maker.locator("#dialog .box-qr svg").waitFor();
await shot(maker, "share");
assert.equal((await downloaded(maker, "Save the QR code")).name, "Winter concert tickets QR code.png");
await maker.getByRole("button", {name: "Done"}).click();
assert.equal(await maker.locator("#save").textContent(), "Saved");
await shot(maker, "details", {fullPage: true});

const guest = await open({...phone, acceptDownloads: true});
await guest.goto(address);
await guest.getByRole("heading", {name: "Winter concert"}).waitFor();
assert.equal(await guest.locator(".site-header").isVisible(), false);
await fits(guest, "event page");
await shot(guest, "event-phone", {fullPage: true});
const rival = await open({timezoneId: "America/New_York"});
await rival.goto(address);
await rival.getByText(/ M[SD]T/).waitFor();
await guest.getByLabel(/Adult/).selectOption("1");
await guest.getByLabel(/Student/).selectOption("2");
await guest.getByLabel("Your name").fill("Dana Rivera");
// Someone else takes a student ticket first. Nothing typed is lost.
await rival.getByLabel(/Student/).selectOption("1");
await rival.getByLabel("Your name").fill("Eli Park");
await rival.getByRole("button", {name: "Get tickets"}).click();
await rival.getByRole("heading", {name: "Your ticket", exact: true}).waitFor();
await shot(rival, "ticket-computer", {fullPage: true});
await guest.getByRole("button", {name: "Get tickets"}).click();
await guest.getByText("Only 1 left of “Student”.").waitFor();
assert.equal(await guest.getByLabel("Your name").inputValue(), "Dana Rivera");
assert.equal(await guest.getByLabel(/Student/).inputValue(), "1");
await guest.getByLabel(/Adult/).selectOption("2");
await guest.getByRole("button", {name: "Get tickets"}).click();
await guest.getByRole("heading", {name: "Your 3 tickets"}).waitFor();
await guest.locator(".ticket svg").nth(2).waitFor();
await fits(guest, "tickets");
await shot(guest, "tickets-phone");
// The browser remembers the tickets, and the link opens them somewhere else.
await guest.reload();
await guest.getByRole("heading", {name: "Your 3 tickets"}).waitFor();
const picture = await downloaded(guest, "Save as a picture");
assert.equal(picture.name, "Winter concert ticket 1.png");
if (process.env.SHOTS) writeFileSync(process.env.SHOTS + "/ticket-picture.png", readFileSync(picture.path));
const calendar = readFileSync((await downloaded(guest, "Add to your calendar")).path, "utf8");
assert.match(calendar, /DTSTART:\d{8}T\d{6}Z\r\n/);
assert.ok(calendar.split("\r\n").every(line => Buffer.byteLength(line) <= 75));
const mail = decodeURIComponent(await guest.getByRole("link", {name: "Email it to yourself"}).getAttribute("href"));
const ticketLink = mail.match(/https:\S+#\S+$/)[0];
const elsewhere = await open({});
await elsewhere.goto(ticketLink);
await elsewhere.getByRole("heading", {name: "Your 3 tickets"}).waitFor();
await elsewhere.getByRole("button", {name: "Give back"}).nth(2).click();
await elsewhere.getByRole("heading", {name: "Your 2 tickets"}).waitFor();
assert.equal(await elsewhere.evaluate(() => localStorage.getItem(Object.keys(localStorage).find(key => key.startsWith("cm-boxoffice")) || "")), null, "opening someone's link doesn't keep their tickets");
const codes = (await guest.locator(".ticket-code").allTextContents()).map(text => text.replace(" ", ""));

// ---- Scanning a real picture of the ticket through a camera ----
const folder = mkdtempSync(join(tmpdir(), "boxoffice-"));
const film = join(folder, "ticket.y4m");
const seen = (await guest.locator(".ticket .box-qr").first().screenshot()).toString("base64");
const gray = await maker.evaluate(async source => {
  const image = new Image();
  image.src = "data:image/png;base64," + source;
  await image.decode();
  const canvas = document.createElement("canvas"), paper = canvas.getContext("2d");
  canvas.width = 640;
  canvas.height = 480;
  paper.fillStyle = "#665";
  paper.fillRect(0, 0, 640, 480);
  paper.translate(330, 235);
  paper.rotate(.15);
  paper.drawImage(image, -110, -110, 220, 220);
  const {data} = paper.getImageData(0, 0, 640, 480), bytes = new Uint8Array(640 * 480);
  for (let index = 0; index < bytes.length; index++) bytes[index] = 40 + data[index * 4] * .7;
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text);
}, seen);
const frame = Buffer.concat([Buffer.from("FRAME\n"), Buffer.from(gray, "base64"), Buffer.alloc(320 * 240 * 2, 128)]);
writeFileSync(film, Buffer.concat([Buffer.from("YUV4MPEG2 W640 H480 F10:1 Ip A1:1 C420jpeg\n"), ...Array(10).fill(frame)]));

await maker.getByRole("tab", {name: "Door"}).click();
await maker.getByText("0 of 3 guests are here").waitFor();
const eventId = new URL(address).searchParams.get("event");
const key = (await call("get", {id: eventId}, owner)).door;
const cameraBrowser = await launch(["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--use-file-for-fake-video-capture=" + film]);
const helper = await open({...phone, permissions: ["camera"]}, undefined, cameraBrowser);
await helper.goto(site + "/?door=" + eventId + "#" + key);
await helper.getByText("0 of 3 guests are here").waitFor();
assert.equal(await helper.locator(".site-header").isVisible(), false);
assert.equal(await helper.locator(".door-date").count(), 0);
await helper.getByRole("button", {name: "Scan tickets"}).click();
await helper.getByText("Come in").waitFor();
await helper.getByText("Dana Rivera").first().waitFor();
await helper.getByText("Adult · Ticket 1 of 2").waitFor();
await fits(helper, "door");
await shot(helper, "door-in-phone", {fullPage: true});
// The ticket is still in front of the camera, and counts once.
await helper.waitForTimeout(2500);
assert.equal(await helper.getByText("Already used").count(), 0);
await helper.getByRole("button", {name: "Let in the other one too"}).click();
await helper.getByText("2 tickets checked in").waitFor();
await helper.getByText("2 of 3 guests are here").waitFor();
await helper.getByRole("button", {name: "Stop scanning"}).click();
await helper.getByRole("button", {name: "Scan tickets"}).click();
await helper.getByText("Already used").waitFor();
await shot(helper, "door-used-phone", {fullPage: true});
await helper.getByRole("button", {name: "Stop scanning"}).click();
const search = helper.getByLabel("No code to scan? Find them here");
await search.fill("ABCDE-12345");
await search.press("Enter");
await helper.getByText("Not a ticket for this event").waitFor();
await search.fill(codes[2]);
await search.press("Enter");
await helper.getByText("This ticket was given back or canceled").waitFor();

// Without a connection, the door goes on with its own list and sends the check-ins later.
await search.fill("eli");
await helper.getByText("Student").first().waitFor();
helper.offline = true;
await helper.getByRole("button", {name: "Check in Eli Park"}).click();
await helper.getByText("Come in").waitFor();
await helper.getByText(/No connection.*1 check-in will be sent later/).waitFor();
await search.fill(codes[0]);
await search.press("Enter");
await helper.getByText("Already used").waitFor();
assert.equal((await call("guests", {id: eventId}, owner)).guests.flatMap(item => item.tickets).filter(ticket => ticket.used).length, 2);
await shot(helper, "door-offline-phone", {fullPage: true});
helper.offline = false;
await helper.evaluate(() => dispatchEvent(new Event("online")));
await helper.locator(".door-offline").waitFor({state: "hidden"});
assert.equal((await call("guests", {id: eventId}, owner)).guests.flatMap(item => item.tickets).filter(ticket => ticket.used).length, 3);
assert.equal(await helper.getByText("used twice").count(), 0);
await search.fill("dana");
await helper.getByRole("button", {name: "Undo check-in: Dana Rivera"}).first().click();
await helper.getByText("2 of 3 guests are here").waitFor();
// Two doors use the same ticket while one of them is offline.
helper.offline = true;
await helper.getByRole("button", {name: "Check in Dana Rivera"}).click();
await helper.getByText(/No connection/).waitFor();
await call("check-in", {id: eventId, key, code: codes[0], at: Date.now() - 30000});
helper.offline = false;
await helper.evaluate(() => dispatchEvent(new Event("online")));
await helper.getByText("Dana Rivera’s ticket was used twice").waitFor();
await cameraBrowser.close();
rmSync(folder, {recursive: true});
console.log("Passed: scanning with a camera, families, names, and checking tickets without a connection.");

// ---- The owner's pages after the event started ----
await maker.getByRole("tab", {name: /Guests/}).click();
await maker.getByText("Dana Rivera").waitFor();
await maker.getByRole("button", {name: "Add guests"}).click();
await maker.getByRole("dialog").getByLabel("Name").fill("=HYPERLINK(1)");
await maker.getByRole("dialog").getByLabel("They’re here now").check();
await maker.getByRole("dialog").getByRole("button", {name: "Add", exact: true}).click();
await maker.getByText("Added =HYPERLINK(1).").waitFor();
await maker.getByText("Dana Rivera").click();
await maker.getByText("canceled or given back").waitFor();
await shot(maker, "guests", {fullPage: true});
const list = await downloaded(maker, "Download list");
assert.equal(list.name, "Winter concert guests.csv");
const csv = readFileSync(list.path, "utf8");
assert.match(csv, /"'=HYPERLINK\(1\)"/);
assert.equal(csv.split("\r\n").length, 5);
await maker.getByRole("tab", {name: "Details"}).click();
await maker.getByLabel(/Shown above everyone’s tickets/).fill("We moved to the gym.");
await maker.getByRole("button", {name: "Save changes"}).click();
await maker.getByText("Saved.", {exact: true}).waitFor();
await guest.reload();
await guest.getByText("We moved to the gym.").waitFor();
await shot(guest, "used-phone", {fullPage: true});
await maker.getByRole("button", {name: "Stop giving out tickets"}).click();
await maker.getByText(/^Stopped\./).waitFor();
await guest.reload();
await guest.getByRole("heading", {name: "Your 2 tickets"}).waitFor();
const stranger = await open(phone);
await stranger.goto(address);
await stranger.getByText("aren’t available right now").waitFor();
await maker.getByRole("tab", {name: "Door"}).click();
await maker.getByRole("button", {name: "Make a new link"}).click();
await maker.getByRole("dialog").getByRole("button", {name: "Make a new link"}).click();
await maker.getByText("Made a new door link.").waitFor();
await maker.getByText(/guests are here/).waitFor();
await shot(maker, "door", {fullPage: true});

// The phone layout for the person making events, in dark mode.
records.set("theme." + context.emailDigest_(owner), "dark");
const pocket = await open(phone, owner);
await pocket.goto(site);
await pocket.getByRole("link", {name: "Winter concert"}).waitFor();
await fits(pocket, "events");
await shot(pocket, "events-phone");
for (const tab of ["details", "guests", "door"]) {
  await pocket.goto(site + "/?open=" + eventId + "&tab=" + tab);
  await pocket.locator("#panel .card").first().waitFor();
  await pocket.waitForFunction(() => document.documentElement.dataset.theme === "dark");
  await fits(pocket, tab);
  await shot(pocket, tab + "-phone", {fullPage: true});
}
await maker.getByRole("button", {name: "Delete", exact: true}).click();
await maker.getByRole("dialog").getByRole("button", {name: "Delete"}).click();
await maker.getByRole("link", {name: "Spring play"}).waitFor();
assert.equal(await maker.getByRole("link", {name: "Winter concert"}).count(), 0);
await guest.reload();
await guest.getByRole("heading", {name: "This event can’t open"}).waitFor();
assert.deepEqual(errors, []);

// Taking Box office away from the owner closes their events. Losing touch with Apps Script doesn't.
const fresh = () => { tokens[owner] = token(owner); return call("list", {}, owner); };
await fresh();
change(owner, {boxofficeInvited: false});
assert.match((await call("read", {id})).error, /right now/);
assert.match((await call("door", {id, key: reset.door})).error, /right now/);
change(owner, {boxofficeInvited: true});
assert.ok((await fresh()).events.length);
backend = false;
assert.equal((await call("door", {id, key: reset.door})).event.title, "Spring play");
await browser.close();
await mf.dispose();
console.log("Passed: making, sharing and changing events, tickets on phones, the guest list, and turning Box office off.");
