// Runs the real Worker, Apps Script code and pages together. Only Google is replaced.
// Run npm ci in document-pages and here, then npm test. Set CHROME to a browser path if Playwright's own isn't
// installed, and SHOTS to a folder to save pictures of each page.
import {Miniflare, Response as MfResponse} from "miniflare";
import {createRequire} from "node:module";
import {existsSync} from "node:fs";
import {fileURLToPath} from "node:url";
import assert from "node:assert/strict";
process.chdir(fileURLToPath(new URL("..", import.meta.url)));
const require = createRequire(import.meta.url);
const {context: backend, records} = require("../verify-sessions.cjs");
let playwright;
try { playwright = require("playwright"); } catch { playwright = createRequire(process.cwd() + "/document-pages/package.json")("playwright-core"); }

const site = "https://serving.charlesmaus.com";
const mf = new Miniflare({modules: true, modulesRules: [{type: "ESModule", include: ["**/*.js"]}], rootPath: "serving", scriptPath: "worker.js",
  compatibilityDate: "2026-01-01", bindings: {SITE: site, SESSION_API: "https://script.google.com/macros/s/test/exec"},
  durableObjects: {LINES: {className: "Line", useSQLite: true}, LIBRARIES: {className: "Library", useSQLite: true}},
  outboundService: async request => MfResponse.json(backend.doPost({postData: {contents: await request.text()}}))});
const local = "https://serving-api.charlesmaus.com/";

const change = (email, values) => {
  const key = backend.platformUserKey_(email);
  records.set(key, JSON.stringify({email, ...JSON.parse(records.get(key) || "{}"), ...values}));
};
const owner = "serving-host@example.com", other = "serving-other@example.com";
for (const email of [owner, other]) change(email, {servingInvited: true});
const token = email => backend.newAppSession_(email, "serving", Date.now() + 3600000, "browser").token;
const tokens = {[owner]: token(owner), [other]: token(other)};
const call = async (action, value, email, origin = site) => (await mf.dispatchFetch(local, {method: "POST",
  headers: {Origin: origin, "Content-Type": "application/json"}, body: JSON.stringify({action, value, token: tokens[email]})})).json();
const settings = {name: "Photo booth", note: "By the back door", spots: 1, minutes: 5, size: false, names: false};

// A page's connection, without the page.
async function join(id, first, origin = site) {
  const response = await mf.dispatchFetch(new URL(id, local), {headers: {Upgrade: "websocket", Origin: origin}});
  const socket = response.webSocket;
  if (!socket) return {status: response.status};
  const page = {socket, seen: [], view: null};
  let wake = () => {};
  socket.addEventListener("message", ({data}) => { const message = JSON.parse(data); page.seen.push(message);
    for (const role of ["owner", "guest", "screen"]) if (message[role]) page.view = message[role]; wake(); });
  socket.addEventListener("close", ({code, reason}) => { page.closed = {code, reason}; wake(); });
  socket.accept();
  page.until = async test => {
    const end = Date.now() + 8000;
    while (!test(page)) {
      assert.ok(Date.now() < end, "Nothing arrived: " + test + " " + JSON.stringify(page.view));
      await Promise.race([new Promise(resolve => { wake = resolve; }), new Promise(resolve => setTimeout(resolve, 500))]);
    }
    return page.view;
  };
  page.ask = async message => {
    const from = page.seen.length;
    socket.send(JSON.stringify(message));
    await page.until(() => page.seen.slice(from).some(({done, error}) => done || error));
    return page.seen.slice(from).find(({done, error}) => done || error).error;
  };
  if (first) socket.send(JSON.stringify(first));
  return page;
}

// ---- The service ----
assert.equal((await mf.dispatchFetch(local, {method: "POST", headers: {Origin: "https://example.com"}, body: "{}"})).status, 403);
assert.match((await call("list")).error, /Sign in/);
assert.match((await call("create", {...settings, name: " "}, owner)).error, /name/);
assert.match((await call("create", {...settings, spots: 99}, owner)).error, /same time/);
const {id} = await call("create", settings, owner);
assert.match(id, /^[a-z2-7]{16}$/);
assert.equal((await call("list", {}, owner)).lines[0].name, "Photo booth");
assert.deepEqual((await call("list", {}, other)).lines, []);
await call("delete", {id}, other);
assert.equal((await call("list", {}, owner)).lines.length, 1);
assert.equal((await join(id, null, "https://example.com")).status, 403);
let page = await join(id, {token: tokens[other]});
await page.until(({closed}) => closed);
assert.equal(page.closed.code, 4003);
page = await join("a".repeat(16), {screen: true});
await page.until(({closed}) => closed);
assert.equal(page.closed.code, 4004);

const host = await join(id, {token: tokens[owner]});
await host.until(({view}) => view);
const keys = [1, 2, 3].map(() => crypto.randomUUID());
const people = [];
for (const [index, key] of keys.entries()) {
  people.push(await join(id, {ticket: key}));
  await people[index].until(({view}) => view);
  assert.equal(await people[index].ask({type: "join", name: "Guest " + index}), undefined);
}
const [ann, bo, cy] = people;
assert.match(await (await join(id, {ticket: crypto.randomUUID()})).ask({type: "join", name: "  "}), /Enter a name/);
// Asking twice keeps the first place.
await ann.ask({type: "join", name: "Again"});
assert.equal(ann.view.you.number, 1);
await cy.until(({view}) => view.you?.ahead === 2);
assert.equal(cy.view.you.wait, 13);
await host.until(({view}) => view.waiting.length === 3 && view.waiting.every(({here}) => here));
const hidden = JSON.stringify([host.seen, cy.seen]);
for (const key of keys) assert.ok(!hidden.includes(key), "A phone's key was sent out");
assert.ok(!JSON.stringify(cy.seen).includes("Guest 0"));
// People in line and screens can't run it.
for (const type of ["next", "add", "reset", "settings"]) assert.match(await ann.ask({type, number: 1, name: "x"}), /Invalid/);
const screen = await join(id, {screen: true});
await screen.until(({view}) => view);
screen.socket.send(JSON.stringify({type: "reset"}));
assert.deepEqual(screen.view.next, [{number: 1}, {number: 2}, {number: 3}]);
// A double tap calls one person.
const twice = await Promise.all([host.ask({type: "next", number: 1}), new Promise(resolve => setTimeout(resolve, 50)).then(() => host.ask({type: "next", number: 1}))]);
assert.equal(twice[0], undefined);
assert.match(twice[1], /just changed/);
await ann.until(({view}) => view.you.state === "called");
await ann.ask({type: "coming"});
await host.until(({view}) => view.called[0].coming);
await bo.until(({view}) => view.you.ahead === 0);
// The next call finishes the last person, because one is served at a time.
await host.ask({type: "next", number: 2});
await ann.until(({view}) => view.you.state === "done");
await host.ask({type: "missed", number: 2});
await bo.until(({view}) => view.you.state === "missed");
await host.ask({type: "back", number: 2});
await bo.until(({view}) => view.you.state === "waiting" && view.you.ahead === 0);
await cy.until(({view}) => view.you.ahead === 1);
await host.ask({type: "first", number: 3});
await bo.until(({view}) => view.you.ahead === 1);
await host.ask({type: "add", name: "Walk-up", size: 4});
await host.until(({view}) => view.waiting.length === 3);
assert.deepEqual({...host.view.waiting[2], at: 0}, {number: 4, name: "Walk-up", size: 1, at: 0, coming: false, phone: false, here: false});
await host.ask({type: "settings", value: {...settings, spots: 2, names: true}});
await host.ask({type: "next", number: 3});
await host.ask({type: "next", number: 2});
await screen.until(({view}) => view.serving.length === 2);
assert.deepEqual(screen.view.serving.map(({name}) => name).sort(), ["Guest 1", "Guest 2"]);
await host.ask({type: "close", on: true});
assert.match(await ann.ask({type: "join", name: "Ann"}), /isn’t taking/);
await host.ask({type: "close", on: false});
assert.equal(await ann.ask({type: "join", name: "Ann"}), undefined);
assert.equal(ann.view.you.number, 5);
await ann.ask({type: "leave"});
assert.equal(ann.view.you.state, "left");
assert.match(await host.ask({type: "back", number: 5}), /just changed/);
// Closing a phone's page shows, and coming back finds the same place.
cy.socket.close();
await host.until(({view}) => view.called.some(({number, here}) => number === 3 && !here));
const back = await join(id, {ticket: keys[2]});
assert.equal((await back.until(({view}) => view)).you.number, 3);
await host.ask({type: "reset"});
await back.until(({view}) => !view.you);
assert.equal(host.view.waiting.length, 0);
// Losing the app ends control at the next check, and a different sign-in can't take over.
change(owner, {servingInvited: false});
host.socket.send(JSON.stringify({token: tokens[owner]}));
await host.until(({closed}) => closed);
assert.equal(host.closed.code, 4003);
change(owner, {servingInvited: true});
await call("delete", {id}, owner);
await back.until(({closed}) => closed);
assert.equal(back.closed.code, 4004);
assert.deepEqual((await call("list", {}, owner)).lines, []);
console.log("Passed: the line service, order, privacy, limits, access and deletion.");

// ---- The pages ----
const browser = await playwright.chromium.launch({headless: true, ...(process.env.CHROME && {executablePath: process.env.CHROME})});
const errors = [];
async function open(address, {email, ...options} = {}) {
  const context = await browser.newContext({deviceScaleFactor: 2, ...options});
  context.setDefaultTimeout(10000);
  await context.addInitScript(() => {
    window.rings = 0;
    const start = OscillatorNode.prototype.start;
    OscillatorNode.prototype.start = function (...when) { window.rings++; return start.apply(this, when); };
  });
  await context.routeWebSocket("wss://serving-api.charlesmaus.com/**", async route => {
    const response = await mf.dispatchFetch(new URL(new URL(route.url()).pathname, local), {headers: {Upgrade: "websocket", Origin: site}});
    const socket = response.webSocket;
    socket.addEventListener("message", ({data}) => route.send(data));
    socket.addEventListener("close", ({code, reason}) => route.close({code, reason}));
    socket.accept();
    route.onMessage(data => socket.send(data));
    const end = () => { try { socket.close(); } catch { /* Already closed. */ } };
    route.onClose(end);
    context.cut = () => { end(); return route.close({code: 4001, reason: "cut"}); };
  });
  await context.route("**/*", async route => {
    const request = route.request(), url = new URL(request.url());
    const headers = {"Access-Control-Allow-Origin": site, "Access-Control-Allow-Credentials": "true", "Access-Control-Allow-Headers": "Content-Type"};
    if (request.method() === "OPTIONS") return route.fulfill({status: 204, headers});
    if (url.hostname === "script.google.com") return route.fulfill({headers, json: backend.doPost({postData: {contents: request.postData()}})});
    if (url.hostname === "serving-api.charlesmaus.com") {
      const response = await mf.dispatchFetch(local, {method: "POST", headers: {Origin: site}, body: request.postData()});
      return route.fulfill({headers, json: await response.json()});
    }
    if (url.hostname === "signin.charlesmaus.com") {
      if (!email) return route.fulfill({headers, json: {signedIn: false}});
      const session = url.pathname === "/session" ? backend.newAppSession_(email, "serving", Date.now() + 3600000, "test") : {};
      return route.fulfill({headers, json: {signedIn: true, ...session, ...(url.pathname === "/access" && backend.platformAppAccess_(email))}});
    }
    const path = "serving-pages" + (url.pathname === "/" ? "/index.html" : url.pathname);
    return url.origin === site && existsSync(path) ? route.fulfill({path}) : route.fulfill({status: 404});
  });
  const page = await context.newPage();
  page.on("pageerror", error => errors.push(error.message));
  page.on("dialog", dialog => dialog.accept());
  await page.goto(address);
  return page;
}
const phone = {viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true};
const shot = async (page, name, options) => { if (process.env.SHOTS) await page.screenshot({path: process.env.SHOTS + "/" + name + ".png", ...options}); };
const fits = async page => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "The page is wider than the screen");
try {
  const signedOut = await open(site + "/");
  await signedOut.getByRole("button", {name: "Sign in with Google"}).waitFor();

  const desk = await open(site + "/", {email: owner, viewport: {width: 1280, height: 900}});
  await desk.getByLabel("What is the line for?").fill("Photo booth");
  await desk.getByRole("button", {name: "Start line"}).click();
  const dialog = desk.locator("#dialog");
  await dialog.getByText("Scan to join the line").waitFor();
  await desk.getByText("Nobody has been called.").waitFor();
  const link = await dialog.locator(".serving-link").textContent();
  await shot(desk, "share");
  if (process.env.SHOTS) {
    await desk.emulateMedia({media: "print"});
    await shot(desk, "sign");
    await desk.emulateMedia({media: "screen"});
  }
  await dialog.getByRole("button", {name: "Close"}).click();
  await desk.getByRole("button", {name: "Settings"}).click();
  await dialog.getByLabel("Message for people in line").fill("We’re by the back door. Props are on the table.");
  await dialog.getByLabel("Ask how many people").check();
  await dialog.getByRole("button", {name: "Save"}).click();
  await dialog.waitFor({state: "hidden"});

  const names = ["Maya", "Jordan", "Priya", "Sam"], phones = [];
  for (const [index, name] of names.entries()) {
    const guest = await open(link, phone);
    phones.push(guest);
    await guest.getByLabel("Your name").fill(name);
    await guest.getByLabel("How many people?").fill(String(index + 1));
    await fits(guest);
    if (index === 3) {
      await guest.getByText(/3 groups waiting/).waitFor();
      await shot(guest, "phone-join");
    }
    await guest.getByRole("button", {name: "Join the line"}).click();
    await guest.getByText("#" + (index + 1), {exact: true}).waitFor();
    assert.equal(await guest.locator(".site-header").isVisible(), false);
  }
  const [maya, jordan, priya, sam] = phones;
  await sam.getByText("3 ahead of you").waitFor();
  await desk.getByLabel("Add someone without a phone").fill("Grandma Jo");
  await desk.getByRole("button", {name: "Add", exact: true}).click();
  await desk.getByText("5 waiting, 11 people").waitFor();
  const screen = await open(link.replace("line=", "screen="), {viewport: {width: 1920, height: 1080}, deviceScaleFactor: 1});
  await screen.getByText("Starting soon").waitFor();
  await screen.getByRole("button", {name: "Turn on sound"}).click();
  await desk.locator("#next").click();
  await maya.getByText("It’s your turn!").waitFor();
  assert.ok(await maya.evaluate(() => window.rings) >= 8, "The phone didn't ring");
  await jordan.getByText("You’re next!").waitFor();
  await screen.locator(".screen-numbers").getByText("#1").waitFor();
  assert.equal(await jordan.evaluate(() => window.rings), 2);
  await shot(maya, "phone-called");
  await maya.getByRole("button", {name: "I’m on my way"}).click();
  await desk.getByText("On the way").waitFor();
  await sam.getByText("2 ahead of you").waitFor();
  await shot(sam, "phone-waiting");
  await screen.waitForTimeout(2600);
  await fits(screen);
  await shot(screen, "screen");
  // Losing the connection or reloading keeps the place, and doesn't ring again.
  await maya.context().cut();
  await maya.getByText("Reconnecting…").waitFor();
  await maya.getByText("Reconnecting…").waitFor({state: "hidden"});
  await maya.reload();
  await maya.getByText("They know you’re on your way.").waitFor();
  assert.equal(await maya.evaluate(() => window.rings), 0);
  await fits(desk);
  await shot(desk, "desk", {fullPage: true});

  await desk.getByRole("button", {name: "#1 Maya didn’t show up"}).click();
  await maya.getByText("You were called, but missed your turn.").waitFor();
  await desk.getByText("Finished and missed").click();
  await desk.getByRole("button", {name: "Put #1 Maya back at the front"}).click();
  await maya.getByText("You’re next!").waitFor();
  await priya.getByRole("button", {name: "Leave the line"}).click();
  await priya.getByText("You left the line.").waitFor();
  await desk.getByRole("button", {name: "Pause", exact: true}).click();
  await sam.getByText("Paused for a moment").waitFor();
  await screen.getByText("Paused for a moment").waitFor();
  await desk.getByRole("button", {name: "Stop new people"}).click();
  await priya.getByText("This line isn’t taking new people right now.").waitFor();
  // Typing isn't lost when the line moves.
  await desk.getByRole("button", {name: "Let people join"}).click();
  const late = await open(link, phone);
  await late.getByLabel("Your name").fill("Le");
  await desk.locator("#next").click();
  await maya.getByText("It’s your turn!").waitFor();
  await late.getByLabel("Your name").pressSequentially("o");
  assert.equal(await late.getByLabel("Your name").inputValue(), "Leo");

  const mobile = await open(link.replace("line=", "open="), {email: owner, ...phone});
  await mobile.getByRole("button", {name: /^Call next/}).waitFor();
  await fits(mobile);
  await shot(mobile, "phone-desk", {fullPage: true});
  await mobile.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
  await shot(mobile, "phone-desk-dark");
  const upright = await open(link.replace("line=", "screen="), {viewport: {width: 820, height: 1180}});
  await upright.locator(".screen-now").waitFor();
  await fits(upright);
  await shot(upright, "ipad");
  const stranger = await open(link.replace("line=", "open="), {email: other});
  await stranger.getByText("This line belongs to a different account.").waitFor();

  await desk.getByRole("link", {name: "← All lines"}).click();
  await desk.getByRole("link", {name: "Photo booth"}).waitFor();
  await shot(desk, "home");
  await desk.getByRole("button", {name: "Delete Photo booth"}).click();
  await dialog.getByRole("button", {name: "Delete line"}).click();
  await desk.getByText("Lines you start show up here.").waitFor();
  for (const page of [maya, screen]) await page.getByText("This line has ended").waitFor();
  assert.deepEqual(errors, []);
  console.log("Passed: starting, joining, calling, ringing, reconnecting, the big screen and the phone layout.");
} finally {
  await browser.close();
  await mf.dispose();
}
