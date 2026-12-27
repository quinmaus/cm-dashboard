// Runs the real Worker, Apps Script code and pages together. Only Google is replaced.
// Run npm ci in songs, then npm test. Set CHROME to a browser path if Playwright's own isn't installed,
// and SHOTS to a folder to save pictures of each page.
import {Miniflare, Response as MfResponse} from "miniflare";
import {createRequire} from "node:module";
import {readFileSync} from "node:fs";
import {extname} from "node:path";
import {fileURLToPath} from "node:url";
import assert from "node:assert/strict";
import {same} from "./model.js";
process.chdir(fileURLToPath(new URL("..", import.meta.url)));
const require = createRequire(import.meta.url);
// Uses the stand-in for Google at the top of verify-sessions.cjs, without waiting for that file's own checks.
const [setup, rest] = readFileSync("verify-sessions.cjs", "utf8").split("\nconst verifier = ");
assert.ok(rest);
const {context, records} = new Function("require", setup + "\nreturn { context, records };")(require);
records.set("session.secret", crypto.randomUUID());
let playwright;
try { playwright = require("playwright"); } catch { playwright = createRequire(process.cwd() + "/document-pages/package.json")("playwright-core"); }

const site = "https://songs.charlesmaus.com", api = "https://songs-api.charlesmaus.com/";
let backend = true;
const mf = new Miniflare({modules: true, modulesRules: [{type: "ESModule", include: ["**/*.js"]}], rootPath: "songs", scriptPath: "worker.js",
  compatibilityDate: "2026-01-01", bindings: {SITE: site, SESSION_API: "https://script.google.com/macros/s/test/exec"},
  durableObjects: {EVENTS: {className: "Event", useSQLite: true}, LIBRARIES: {className: "Library", useSQLite: true}},
  async outboundService(request) {
    if (!backend) return new MfResponse("down", {status: 503});
    return MfResponse.json(context.doPost({postData: {contents: await request.text()}}));
  }});
const server = await mf.ready;

const change = (email, values) => {
  const key = context.platformUserKey_(email);
  records.set(key, JSON.stringify({email, ...JSON.parse(records.get(key) || "{}"), ...values}));
};
const dj = "dj@example.com", other = "other-dj@example.com";
for (const email of [dj, other]) change(email, {songsInvited: true, checklistInvited: true});
const until = () => Date.now() + 3600000;
const token = email => context.newAppSession_(email, "songs", until(), "browser").token;
const tokens = {[dj]: token(dj), [other]: token(other)};
let address = 0;
const call = async (action, value, email) => (await mf.dispatchFetch(api, {method: "POST",
  headers: {Origin: site, "CF-Connecting-IP": "10.0.0." + address}, body: JSON.stringify({action, value, token: tokens[email], phone: false})})).json();
const settings = {name: "Winter dance", message: "", limit: 2, names: "optional", notes: true, approve: false, vote: true};
const eventually = async (check, what) => {
  for (let tries = 0; tries < 80; tries++) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 50)); }
  assert.fail(what);
};

// ---- Which songs count as the same ----
const list = [{title: "Beyoncé’s Song", artist: "Beyoncé", votes: 1}, {title: "Hello", artist: "Adele", votes: 1}, {title: "Hello", artist: "Lionel Richie", votes: 3}, {title: "Umbrella", artist: "", votes: 1}];
assert.equal(same(list, {title: "beyonces song", artist: "BEYONCE"}), list[0]);
assert.equal(same(list, {title: "hello!", artist: "Adele"}), list[1]);
assert.equal(same(list, {title: "Hello", artist: ""}), list[2]);
assert.equal(same(list, {title: "Hello", artist: "Someone else"}), undefined);
assert.equal(same(list, {title: "Umbrella (feat. Jay-Z)", artist: "Rihanna"}), list[3]);
assert.equal(same([{title: "???", artist: "", votes: 1}], {title: "!!!", artist: ""}), undefined);

// ---- The service ----
const id = crypto.randomUUID();
assert.equal((await mf.dispatchFetch(api, {method: "POST", headers: {Origin: "https://example.com"}, body: "{}"})).status, 403);
assert.match((await call("list")).error, /Sign in/);
assert.match((await call("create", {id, event: {...settings, name: " "}}, dj)).error, /name/);
assert.equal((await call("create", {id, event: settings}, dj)).id, id);
for (const action of ["open", "clear", "history", "delete", "save"]) assert.match((await call(action, {id}, other)).error, /available/, action);
assert.match((await call("create", {id, event: settings}, other)).error, /available/);
assert.match((await call("constructor", {id}, dj)).error, /Invalid/);
assert.match((await call("guest-ask", {id: crypto.randomUUID(), key: crypto.randomUUID()})).error, /available/);
const [ann, bo, cy] = Array.from({length: 3}, () => crypto.randomUUID());
const request = (key, title, artist = "", more = {}) => call("guest-ask", {id, key, song: {title, artist}, ...more});
let seen = await request(ann, "Dancing Queen", "ABBA", {name: "Ann", note: "For my mom"});
assert.equal(seen.songs[0].votes, 1);
assert.doesNotMatch(JSON.stringify(seen.songs), /Ann|mom/, "guests never see names or notes");
assert.match((await request(ann, "dancing queen")).said, /already asked/);
seen = await request(bo, "dancing queen!", "Abba", {name: "Bo"});
assert.match(seen.said, /added your vote/);
assert.equal(seen.songs.length, 1);
assert.equal(seen.songs[0].votes, 2);
const first = seen.songs[0].id;
await call("guest-vote", {id, key: bo, song: first, on: true});
seen = await call("guest-vote", {id, key: cy, song: first, on: true});
assert.equal(seen.songs[0].votes, 3, "one vote each");
await request(ann, "Second song");
assert.match((await request(ann, "Third song")).error, /2 songs waiting/);
assert.ok(!(await request(cy, "Second song")).error, "joining a song has no limit");
// Taking back the only vote removes a song.
seen = await request(cy, "Only mine");
const lonely = seen.songs.find(song => song.title === "Only mine");
seen = await call("guest-vote", {id, key: cy, song: lonely.id, on: false});
assert.ok(!seen.songs.some(song => song.id === lonely.id));
// Two people asking for the same new song at the same moment.
const race = await Promise.all([request(bo, "Levitating"), request(cy, "levitating")]);
assert.equal((await call("history", {id}, dj)).songs.filter(song => /levitating/i.test(song.title)).length, 1, JSON.stringify(race.map(reply => reply.said)));

const act = async (action, value) => { const reply = await call(action, {id, ...value}, dj); assert.equal(reply.error, undefined); return reply.dj; };
const titled = (board, title) => board.songs.find(song => song.title === title);
let board = await act("move", {song: first, to: "next"});
assert.deepEqual(titled(board, "Dancing Queen").asks.map(ask => [ask.name, ask.note]), [["Ann", "For my mom"], ["Bo", ""]]);
await act("add", {song: {title: "House song", artist: "DJ"}});
board = await act("add", {song: {title: "Closing song", artist: ""}});
const order = board => board.songs.filter(song => song.status === "next").sort((a, b) => a.place - b.place).map(song => song.title);
assert.deepEqual(order(board), ["Dancing Queen", "House song", "Closing song"]);
assert.deepEqual(order(await act("shift", {song: titled(board, "Closing song").id, by: "up"})), ["Dancing Queen", "Closing song", "House song"]);
assert.deepEqual(order(await act("shift", {song: titled(board, "House song").id, by: "top"})), ["House song", "Dancing Queen", "Closing song"]);
assert.match((await call("guest-vote", {id, key: cy, song: first, on: true})).error, /can’t vote/);
await act("move", {song: first, to: "playing"});
assert.match((await request(cy, "Dancing Queen")).error, /playing right now/);
board = await act("move", {song: titled(board, "House song").id, to: "playing"});
assert.equal(titled(board, "Dancing Queen").status, "played", "only one song plays at a time");
assert.match((await request(cy, "Dancing Queen")).error, /already played/);
board = await act("move", {song: titled(board, "Second song").id, to: "declined"});
assert.match((await request(bo, "Second song")).error, /passed on/);
// Fixing a name can join two songs, and nobody's vote counts twice.
await request(bo, "Mr Brightsde", "The Killers");
await request(cy, "Mr. Brightside", "Killers");
board = await act("move", {song: titled(await act("open", {open: true}), "Levitating").id, to: "declined"});
board = await act("edit", {song: titled(board, "Mr Brightsde").id, to: {title: "Mr Brightside", artist: "The Killers"}});
assert.ok(!titled(board, "Mr Brightsde"));
assert.equal(titled(board, "Mr. Brightside").votes, 2);
// Approval, hidden voting, required names, pausing and blocking.
await act("save", {event: {...settings, approve: true, names: "required", limit: 0}});
assert.match((await request(bo, "Secret song")).error, /your name/);
seen = await request(bo, "Secret song", "", {name: "Bo"});
assert.ok(!JSON.stringify(seen.songs).includes("Secret"));
assert.equal(seen.you.asked[0].status, "new");
board = await act("save", {event: {...settings, vote: false}});
assert.equal(titled(board, "Secret song").status, "list");
seen = await request(cy, "Quiet song");
assert.ok(!JSON.stringify(seen.songs).includes("Secret"));
assert.equal(seen.said, "Sent to the DJ.");
await act("open", {open: false});
assert.match((await request(cy, "Later")).error, /paused/);
await act("open", {open: true});
board = await act("block", {guest: titled(board, "Secret song").asks[0].guest, on: true});
assert.ok(!titled(board, "Secret song"));
assert.equal(titled(board, "Mr. Brightside").votes, 1);
assert.deepEqual(board.blocked.map(guest => guest.name), ["Bo"]);
assert.match((await request(bo, "Again")).error, /this device/);
await act("block", {guest: board.blocked[0].id, on: false});
assert.ok(!(await request(bo, "Again")).error);
// A flood from one browser stops, while others on the same network carry on.
let slowed;
for (let count = 0; count < 40 && !slowed; count++) slowed = (await call("guest-vote", {id, key: bo, song: 0, on: true})).error?.includes("a lot at once");
assert.ok(slowed);
assert.ok(!(await request(crypto.randomUUID(), "Still fine")).error);
board = await act("clear");
assert.deepEqual(board.songs, []);
assert.equal((await call("list", {}, dj)).events.length, 1);
assert.deepEqual((await call("list", {}, other)).events, []);
console.log("Passed: requests, votes, limits, approval, the queue, blocking, and events only their own DJ can run.");

// ---- The pages ----
const browser = await playwright.chromium.launch(process.env.CHROME ? {executablePath: process.env.CHROME} : {});
const types = {".html": "text/html", ".js": "text/javascript", ".css": "text/css"};
const errors = [], sockets = new Set();
async function open(options, email) {
  const context_ = await browser.newContext({viewport: {width: 1280, height: 900}, deviceScaleFactor: 2, ...options});
  context_.setDefaultTimeout(10000);
  const page = await context_.newPage();
  page.on("pageerror", error => errors.push(error.message));
  await page.routeWebSocket(/songs-api/, route => {
    const socket = new WebSocket(route.url().replace(/^wss:\/\/[^/]+\//, server.href.replace("http", "ws")), {headers: {Origin: site}});
    const early = [];
    sockets.add(route);
    socket.onopen = () => early.splice(0).forEach(data => socket.send(data));
    route.onMessage(data => socket.readyState ? socket.send(data) : early.push(data));
    socket.onmessage = ({data}) => route.send(data);
    socket.onclose = ({code, reason}) => { sockets.delete(route); route.close({code, reason}).catch(() => {}); };
    route.onClose(() => { sockets.delete(route); socket.close(); });
  });
  await page.route("**/*", async route => {
    const request = route.request(), url = new URL(request.url());
    const cors = {"Access-Control-Allow-Origin": site, "Access-Control-Allow-Credentials": "true", "Access-Control-Allow-Headers": "content-type,authorization", "Access-Control-Allow-Methods": "POST,GET"};
    if (url.origin === site) {
      const path = url.pathname === "/" ? "/index.html" : url.pathname;
      return route.fulfill({contentType: types[extname(path)], body: readFileSync("songs-pages" + path)});
    }
    if (request.method() === "OPTIONS") return route.fulfill({status: 204, headers: cors});
    if (url.href === api) {
      const reply = await mf.dispatchFetch(api, {method: "POST", headers: {Origin: site, "CF-Connecting-IP": "10.1.0.1"}, body: request.postData()});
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
const shot = (page, name, options) => process.env.SHOTS && page.screenshot({path: process.env.SHOTS + "/" + name + ".png", ...options});
const phone = {viewport: {width: 390, height: 844}, hasTouch: true, isMobile: true};
const fits = async (page, name) => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), name + " is wider than the screen");

const booth = await open({}, dj);
await booth.goto(site);
await booth.getByRole("link", {name: "Winter dance"}).waitFor();
await booth.getByLabel("Event name").fill("Rooftop party");
await booth.getByRole("button", {name: "Create event"}).click();
const link = await booth.getByRole("dialog").getByLabel("Link").inputValue();
assert.match(link, /^https:\/\/songs\.charlesmaus\.com\/\?event=[a-f0-9-]{36}$/);
await shot(booth, "share");
const [picture] = await Promise.all([booth.waitForEvent("download"), booth.getByRole("button", {name: "Download code"}).click()]);
assert.equal(picture.suggestedFilename(), "Rooftop party QR code.png");
if (process.env.SHOTS) await picture.saveAs(process.env.SHOTS + "/code.png");
// The printed sign holds only the sign.
await booth.evaluate(() => { window.print = () => {}; });
await booth.getByRole("button", {name: "Print a sign"}).click();
await booth.emulateMedia({media: "print"});
assert.equal(await booth.locator("#sign h1").isVisible(), true);
assert.equal(await booth.locator("main").isVisible(), false);
await shot(booth, "sign");
await booth.emulateMedia({media: null});
await booth.evaluate(() => dispatchEvent(new Event("afterprint")));

const guest = await open(phone), friend = await open(phone);
await guest.goto(link);
await friend.goto(link);
await guest.getByRole("heading", {name: "Rooftop party"}).waitFor();
assert.equal(await guest.locator(".site-header").isVisible(), false);
await booth.getByText("2 guests here now").waitFor();
const wish = async (page, title, artist, name, note = "") => {
  await page.locator("#public").getByLabel("Song", {exact: true}).fill(title);
  await page.locator("#public").getByLabel(/^Artist/).fill(artist);
  await page.locator("#public").getByLabel(/^Your name/).fill(name);
  await page.locator("#public").getByLabel(/^Note/).fill(note);
  await page.getByRole("button", {name: "Send request"}).click();
};
await wish(guest, "Dancing Queen", "ABBA", "Priya", "Maya’s favorite!");
await guest.getByText("Your song is on the list.").waitFor();
await booth.getByText("“Maya’s favorite!”").waitFor();
// The friend sees it without reloading, finds it while typing, and votes.
await friend.getByRole("button", {name: "Vote for Dancing Queen, 1 vote"}).waitFor();
await friend.locator("#public").getByLabel("Song", {exact: true}).fill("dancing q");
await friend.getByRole("list", {name: "Already on the list"}).getByRole("button", {name: /Vote for/}).click();
await friend.getByRole("button", {name: "Take back your vote for Dancing Queen, 2 votes"}).first().waitFor();
await guest.getByRole("button", {name: /your vote for Dancing Queen, 2 votes/}).waitFor();
await wish(friend, "September", "Earth, Wind & Fire", "Leo");
await friend.getByText("Your song is on the list.").waitFor();
await wish(guest, "September", "", "Priya");
await guest.getByText("we added your vote").waitFor();
// More songs, sent straight to the service, so the pictures show a real party.
const party = link.split("=")[1];
const crowd = Array.from({length: 14}, () => crypto.randomUUID()), names = ["Sam", "Ava", "Noah", "Zoe", "Eli", "Mia", "Jo"];
for (const [index, [title, artist, count, note]] of [["Uptown Funk", "Mark Ronson", 11, ""], ["Mr. Brightside", "The Killers", 9, "Everyone will sing"], ["Levitating", "Dua Lipa", 7, ""],
  ["I Wanna Dance with Somebody", "Whitney Houston", 6, ""], ["Cupid Shuffle", "Cupid", 4, "Please!"], ["Electric Slide", "Marcia Griffiths", 3, ""], ["Shake It Off", "Taylor Swift", 2, ""]].entries()) {
  address = index + 20;
  for (const [place, key] of [crypto.randomUUID(), ...crowd.slice(1, count)].entries()) {
    assert.ok(!(await call("guest-ask", {id: party, key, song: {title, artist}, name: place < 5 ? names[(index + place * 2) % names.length] : "", note: place ? "" : note})).error);
  }
}
await booth.getByText("Requests (9)").waitFor();
await booth.mouse.move(5, 5);
const boardRow = title => booth.locator("#requests li", {hasText: title});
await boardRow("Uptown Funk").getByRole("button", {name: "Up next: Uptown Funk"}).click();
await booth.getByRole("button", {name: "Up next: Levitating"}).click();
await booth.getByRole("button", {name: "Up next: Dancing Queen"}).click();
await booth.getByRole("button", {name: "Play next song: Uptown Funk"}).click();
await booth.locator("#now", {hasText: "Uptown Funk"}).waitFor();
await booth.getByRole("button", {name: "Move up: Dancing Queen"}).click();
await eventually(async () => /Dancing/.test(await booth.locator("#next li").first().textContent()), "Dancing Queen moves up");
await guest.locator(".guest-now", {hasText: "Uptown Funk"}).waitFor();
await guest.getByText("Coming up").waitFor();
await booth.getByRole("button", {name: "Decline: Shake It Off"}).click();
await booth.getByText("Played and declined (1)").waitFor();
const tv = await open({viewport: {width: 1920, height: 1080}, deviceScaleFactor: 1});
await tv.goto(link.replace("event=", "screen="));
await tv.locator(".screen-now", {hasText: "Uptown Funk"}).waitFor();
await tv.waitForTimeout(300);
await shot(tv, "screen");
assert.ok(await tv.evaluate(() => document.documentElement.scrollHeight <= innerHeight && document.documentElement.scrollWidth <= innerWidth), "the big screen never scrolls");
for (const [name, size] of [["portrait", {width: 1080, height: 1920}], ["small", {width: 1024, height: 768}]]) {
  await tv.setViewportSize(size);
  await shot(tv, "screen-" + name);
}
await booth.evaluate(() => scrollTo(0, 0));
await booth.setViewportSize({width: 1280, height: 1000});
await shot(booth, "board");
await guest.locator("#public").getByText("Shake It Off").waitFor({state: "detached"});
await guest.evaluate(() => scrollTo(0, 0));
await shot(guest, "guest", {fullPage: true});
await fits(guest, "guest page");

await booth.getByRole("button", {name: "Details for Mr. Brightside by The Killers"}).click();
await shot(booth, "details");
await booth.getByRole("dialog").getByLabel("Artist").fill("Killers");
await booth.getByRole("dialog").getByRole("button", {name: "Save"}).click();
await booth.getByText("Saved.", {exact: true}).waitFor();
await booth.getByRole("button", {name: "Close", exact: true}).click();
await booth.getByRole("button", {name: "Settings"}).click();
await booth.getByLabel(/^Message for guests/).fill("Clean versions only, please.");
await shot(booth, "settings");
await booth.getByRole("dialog").getByRole("button", {name: "Save"}).click();
await guest.getByText("Clean versions only").waitFor();
await booth.getByRole("button", {name: "Pause requests"}).click();
await guest.getByText("Requests are paused right now.").waitFor();
await tv.getByText("Requests are paused").waitFor();
await booth.getByRole("button", {name: "Open requests"}).click();
await guest.getByRole("button", {name: "Send request"}).waitFor();
// A dropped connection comes back by itself, with what was missed.
for (const route of [...sockets]) route.close({code: 1012, reason: "Restart"});
await booth.getByText("Reconnecting").waitFor();
await wish(friend, "Dynamite", "BTS", "Leo");
await booth.getByText("Dynamite").waitFor();
await guest.getByText("Dynamite").waitFor();
assert.equal(await booth.getByText("Reconnecting").count(), 0);
await booth.getByRole("button", {name: "More", exact: true}).click();
const [file] = await Promise.all([booth.waitForEvent("download"), booth.getByRole("button", {name: "Download the song list"}).click()]);
const csv = readFileSync(await file.path(), "utf8");
assert.match(csv, /"Uptown Funk","Mark Ronson","Playing","11"/);
await booth.getByRole("button", {name: "Close", exact: true}).click();
await guest.reload();
await guest.getByRole("button", {name: "Take back September"}).click();
await guest.getByText("Taken back.").waitFor();

// The DJ on a phone, in dark mode.
records.set("theme." + context.emailDigest_(dj), "dark");
const pocket = await open(phone, dj);
await pocket.goto(site + "/?open=" + party);
await pocket.getByText("Up next", {exact: true}).first().waitFor();
await pocket.waitForFunction(() => document.documentElement.dataset.theme === "dark");
await fits(pocket, "DJ page");
await shot(pocket, "board-phone", {fullPage: true});
await pocket.getByRole("link", {name: "← All events"}).click();
await pocket.getByRole("link", {name: "Winter dance"}).waitFor();
await fits(pocket, "event list");
await shot(pocket, "events-phone");

// A name like code stays text.
await wish(friend, "<img src=x onerror=alert(1)>", "", "Leo");
await booth.getByText("<img src=x").waitFor();
assert.equal(await booth.locator("img").count(), 0);
await booth.getByRole("button", {name: "More", exact: true}).click();
await booth.getByRole("button", {name: "Delete event"}).click();
await booth.getByRole("button", {name: "Delete event"}).click();
await guest.getByText("This event was deleted.").waitFor();
await booth.getByRole("link", {name: "Winter dance"}).waitFor();
assert.equal(await booth.getByRole("link", {name: "Rooftop party"}).count(), 0);
const stranger = await open({});
await stranger.goto(site);
await stranger.getByText("Song requests is invite-only.").waitFor();
assert.deepEqual(errors, []);

// Taking the app away from the DJ closes their events. Losing touch with Apps Script doesn't.
const fresh = () => { tokens[dj] = token(dj); return call("list", {}, dj); };
await fresh();
change(dj, {songsInvited: false});
assert.match((await call("guest-ask", {id, key: ann, song: {title: "Any"}})).error, /right now/);
change(dj, {songsInvited: true});
assert.ok((await fresh()).events.length);
backend = false;
assert.ok(!(await call("guest-ask", {id, key: ann, song: {title: "Any"}})).error);
await browser.close();
await mf.dispose();
console.log("Passed: running an event, requesting and voting on phones, the big screen, reconnecting and deleting.");
