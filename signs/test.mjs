// Runs the real Worker, Apps Script code and pages together. Only Google is replaced.
// Run npm ci in document-pages and here, then npm test. Set CHROME to a browser path if Playwright's own isn't
// installed, and SHOTS to a folder to save pictures of each page.
import {Miniflare, Response as MfResponse} from "miniflare";
import {createRequire} from "node:module";
import {existsSync, readFileSync} from "node:fs";
import {createServer} from "node:http";
import {fileURLToPath} from "node:url";
import vm from "node:vm";
import assert from "node:assert/strict";
process.chdir(fileURLToPath(new URL("..", import.meta.url)));
const require = createRequire(import.meta.url);
const {context: backend, records} = require("../verify-sessions.cjs");
let playwright;
try { playwright = require("playwright"); } catch { playwright = createRequire(process.cwd() + "/document-pages/package.json")("playwright-core"); }

const site = "https://signs.charlesmaus.com", local = "https://signs-api.charlesmaus.com/";
const start = room => new Miniflare({modules: true, modulesRules: [{type: "ESModule", include: ["**/*.js"]}], rootPath: "signs", scriptPath: "worker.js",
  compatibilityDate: "2026-01-01", bindings: {SITE: site, SESSION_API: "https://script.google.com/macros/s/test/exec", PICTURES_MB: room},
  durableObjects: {STUDIOS: {className: "Studio", useSQLite: true}, FRONT: {className: "Front", useSQLite: true}},
  outboundService: async request => MfResponse.json(backend.doPost({postData: {contents: await request.text()}}))});
const mf = start(250);

const invite = (email, on = true) => {
  const key = backend.platformUserKey_(email);
  records.set(key, JSON.stringify({email, ...JSON.parse(records.get(key) || "{}"), signsInvited: on}));
};
const owner = "signs-owner@example.com", other = "signs-other@example.com", guesser = "signs-guesser@example.com";
for (const email of [owner, other, guesser]) invite(email);
const tokens = Object.fromEntries([owner, other, guesser].map(email => [email, backend.newAppSession_(email, "signs", Date.now() + 3600000, "browser").token]));
const call = async (action, value, email, server = mf) => (await server.dispatchFetch(local, {method: "POST",
  headers: {Origin: site, "Content-Type": "application/json"}, body: JSON.stringify({action, value, token: tokens[email]})})).json();
const look = {back: "#112233", ink: "#ffffff", accent: "#ffcc00", font: "plain"};
const slide = {name: "Hello", kind: "slide", title: "Hello", text: "One\nTwo", look};

async function join(path, first) {
  const {webSocket: socket, status} = await mf.dispatchFetch(local + path, {headers: {Upgrade: "websocket", Origin: site}});
  if (!socket) return {status};
  const page = {socket, seen: [], last: null};
  let wake = () => {};
  socket.addEventListener("message", ({data}) => { page.last = JSON.parse(data); page.seen.push(page.last); wake(); });
  socket.addEventListener("close", ({code}) => { page.closed = code; wake(); });
  socket.accept();
  page.until = async test => {
    const end = Date.now() + 8000;
    while (!test(page)) {
      assert.ok(Date.now() < end, "Nothing arrived: " + test + " " + JSON.stringify(page.last));
      await Promise.race([new Promise(resolve => { wake = resolve; }), new Promise(resolve => setTimeout(resolve, 300))]);
    }
    return page.last;
  };
  if (first) socket.send(JSON.stringify(first));
  return page;
}

// ---- When a sign shows ----
const window = {};
vm.runInNewContext(readFileSync("signs-pages/draw.js", "utf8"), {window, Date});
const {active} = window.cmSigns;
const at = (day, time) => new Date(2027, 0, 3 + day, ...time.split(":").map(Number)); // January 3, 2027 is a Sunday.
assert.ok(active({}, at(0, "03:00")));
assert.ok(active({days: [1], from: "09:00", to: "17:00"}, at(1, "09:00")));
assert.ok(!active({days: [1], from: "09:00", to: "17:00"}, at(1, "17:00")));
assert.ok(!active({days: [1], from: "09:00", to: "17:00"}, at(2, "10:00")));
// Overnight belongs to the day it starts on.
assert.ok(active({days: [6], from: "22:00", to: "02:00"}, at(6, "23:00")));
assert.ok(active({days: [6], from: "22:00", to: "02:00"}, at(0, "01:00")));
assert.ok(!active({days: [6], from: "22:00", to: "02:00"}, at(6, "01:00")));
assert.ok(!active({days: [6], from: "22:00", to: "02:00"}, at(6, "12:00")));

// ---- The service ----
assert.equal((await mf.dispatchFetch(local, {method: "POST", headers: {Origin: "https://example.com"}, body: "{}"})).status, 403);
assert.match((await call("open")).error, /Sign in/);
assert.match((await call("sign-save", {sign: {...slide, name: ""}}, owner)).error, /name/);
assert.match((await call("sign-save", {sign: {...slide, look: {...look, back: "red;}"}}}, owner)).error, /colors/);
assert.match((await call("nothing", {}, owner)).error, /Invalid/);
const {id: hello} = await call("sign-save", {sign: {...slide, extra: "x"}}, owner);
const opened = await call("open", {}, owner);
assert.equal(opened.signs[0].text, "One\nTwo");
assert.equal(opened.signs[0].extra, undefined);
assert.ok(!JSON.stringify(opened).includes(owner));
assert.deepEqual((await call("open", {}, other)).signs, []);
assert.match((await call("sign-save", {id: hello, sign: slide}, other)).error, /deleted/);

// Connecting a screen.
const waiting = await join("pair");
const {code} = await waiting.until(({last}) => last);
assert.match(code, /^[A-Z0-9]{6}$/);
assert.match((await call("screen-connect", {code: "000000", name: "x"}, owner)).error, /No screen/);
const connected = await call("screen-connect", {code: code.slice(0, 3).toLowerCase() + " " + code.slice(3), name: "Lobby"}, owner);
const {key} = await waiting.until(({last}) => last.key);
assert.equal(connected.id, key.screen);
assert.ok(!JSON.stringify(connected).includes(key.secret));
assert.match((await call("screen-connect", {code, name: "Again"}, owner)).error, /No screen/, "A code works once");
for (let tries = 0; tries < 10; tries++) await call("screen-connect", {code: "111111"}, guesser);
const second = await join("pair"), {code: secondCode} = await second.until(({last}) => last);
assert.match((await call("screen-connect", {code: secondCode}, guesser)).error, /Too many/);

const screen = await join(key.studio, {screen: key.screen, secret: key.secret});
await screen.until(({last}) => last?.show);
assert.deepEqual(screen.last.show.items, []);
assert.equal((await call("open", {}, owner)).screens[0].online, true);
for (const bad of [{screen: key.screen, secret: "wrong"}, {screen: key.screen}, {}]) {
  const page = await join(key.studio, bad);
  await page.until(({closed}) => closed);
  assert.equal(page.closed, 4004);
}
assert.equal((await join("not-a-studio")).status, 404);
await call("sign-place", {id: hello, screens: [key.screen], seconds: 10}, owner);
await screen.until(({last}) => last.show.items.length === 1);
assert.equal(screen.last.show.signs[hello].title, "Hello");
await call("sign-save", {id: hello, sign: {...slide, title: "Changed"}}, owner);
await screen.until(({last}) => last.show.signs[hello].title === "Changed");
assert.match((await call("screen-save", {id: key.screen, name: "Lobby", turn: 0, items: [{sign: hello, seconds: 1}]}, owner)).error, /3 seconds/);
await call("screen-save", {id: key.screen, name: "Lobby", turn: 90, items: [{sign: hello, seconds: 5, days: [1, 1, 9], from: "09:00", to: "25:00"}, {sign: "gone", seconds: 5}]}, owner);
await screen.until(({last}) => last.show.turn === 90);
assert.deepEqual(screen.last.show.items, [{sign: hello, seconds: 5, days: [1]}]);
await call("notice", {text: "Fire drill", minutes: 5}, owner);
await screen.until(({last}) => last.show.notice?.text === "Fire drill");
assert.ok(screen.last.show.notice.left > 290000);
await call("notice", {text: ""}, owner);
await screen.until(({last}) => !last.show.notice);

// Pictures.
const png = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.alloc(700000)]);
assert.match((await call("picture-add", {data: Buffer.from("<svg>").toString("base64")}, owner)).error, /JPEG/);
const {picture, used} = await call("picture-add", {data: png.toString("base64")}, owner);
assert.equal(used, png.length);
const fetched = await mf.dispatchFetch(local + "picture/" + key.studio + "/" + picture);
assert.equal(fetched.headers.get("Content-Type"), "image/png");
assert.equal((await fetched.arrayBuffer()).byteLength, png.length);
assert.equal((await mf.dispatchFetch(local + "picture/" + key.studio + "/" + crypto.randomUUID())).status, 404);
await call("sign-save", {id: hello, sign: {...slide, picture}}, owner);
await screen.until(({last}) => last.show.signs[hello].picture === picture);
const foreign = await call("sign-save", {sign: {...slide, picture}}, other);
assert.equal(foreign.signs[0].picture, null, "A picture belongs to one account");
// Everyone together stops at the total, even when pictures arrive at once.
const small = start(2);
const results = await Promise.all([owner, owner, other, other].map(email => call("picture-add", {data: png.toString("base64")}, email, small)));
assert.equal(results.filter(({picture}) => picture).length, 2);
assert.equal(results.filter(({error}) => /no room/.test(error)).length, 2);
await small.dispose();

await call("sign-delete", {id: hello}, owner);
await screen.until(({last}) => !last.show.items.length);
await call("screen-delete", {id: key.screen}, owner);
await screen.until(({closed}) => closed);
assert.equal(screen.closed, 4004);
console.log("Passed: the sign service, codes, screens, notices, pictures, limits and privacy.");

// ---- The pages ----
const browser = await playwright.chromium.launch({headless: true, ...(process.env.CHROME && {executablePath: process.env.CHROME})});
const errors = [];
async function open(address, {email, ...options} = {}) {
  const context = await browser.newContext({deviceScaleFactor: 2, serviceWorkers: "block", timezoneId: "America/Denver", ...options});
  context.setDefaultTimeout(10000);
  await context.routeWebSocket("wss://signs-api.charlesmaus.com/**", async route => {
    if (context.offline) return route.close({code: 4001, reason: "offline"});
    const {webSocket: socket} = await mf.dispatchFetch(new URL(new URL(route.url()).pathname, local), {headers: {Upgrade: "websocket", Origin: site}});
    socket.addEventListener("message", ({data}) => route.send(data));
    socket.addEventListener("close", ({code, reason}) => route.close({code, reason}));
    socket.accept();
    route.onMessage(data => socket.send(data));
    const end = () => { try { socket.close(); } catch { /* Already closed. */ } };
    route.onClose(end);
    context.cut = () => { context.offline = true; end(); return route.close({code: 4001, reason: "cut"}); };
  });
  await context.route("**/*", async route => {
    const request = route.request(), url = new URL(request.url());
    const headers = {"Access-Control-Allow-Origin": site, "Access-Control-Allow-Credentials": "true", "Access-Control-Allow-Headers": "Content-Type"};
    if (request.method() === "OPTIONS") return route.fulfill({status: 204, headers});
    if (url.hostname === "script.google.com") return route.fulfill({headers, json: backend.doPost({postData: {contents: request.postData()}})});
    if (url.hostname === "signs-api.charlesmaus.com") {
      if (context.offline) return route.abort();
      const response = await mf.dispatchFetch(url, request.method() === "GET" ? {} : {method: "POST", headers: {Origin: site}, body: request.postData()});
      return route.fulfill({status: response.status, headers: {...headers, "Content-Type": response.headers.get("Content-Type") || ""}, body: Buffer.from(await response.arrayBuffer())});
    }
    if (url.hostname === "signin.charlesmaus.com") {
      if (!email) return route.fulfill({headers, json: {signedIn: false}});
      const session = url.pathname === "/session" ? backend.newAppSession_(email, "signs", Date.now() + 3600000, "test") : {};
      return route.fulfill({headers, json: {signedIn: true, ...session, ...(url.pathname === "/access" && backend.platformAppAccess_(email))}});
    }
    const path = "signs-pages" + ({"/": "/index.html", "/tv": "/tv.html"}[url.pathname] || url.pathname);
    return url.origin === site && existsSync(path) ? route.fulfill({path}) : route.fulfill({status: 404});
  });
  const page = await context.newPage();
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(address);
  return page;
}
const phone = {viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true};
const shot = async (page, name, options) => { if (process.env.SHOTS) await page.screenshot({path: process.env.SHOTS + "/" + name + ".png", ...options}); };
const fits = async page => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "The page is wider than the screen");
// Nothing on a sign may be cut off.
const whole = page => page.waitForFunction(() => {
  const area = document.querySelector("#stage .sign:last-child .sign-area"), content = area?.firstChild;
  return content && content.offsetHeight <= area.clientHeight + 1 && content.scrollWidth <= area.clientWidth + 1;
});
const pair = async (desk, tv, name) => {
  await tv.waitForFunction(() => /\w{3} \w{3}/.test(document.getElementById("code").textContent));
  await desk.getByRole("button", {name: "Connect a screen"}).click();
  await desk.getByLabel("Code on the screen").fill(await tv.locator("#code").textContent());
  await desk.getByLabel("Name for the screen").fill(name);
  await desk.getByRole("button", {name: "Connect", exact: true}).click();
  await tv.getByText(name + " is connected").first().waitFor();
};
const start_ = async (desk, name) => {
  await desk.getByRole("button", {name: "Make a sign"}).click();
  await desk.locator(".signs-starts button", {hasText: name}).first().click();
};
try {
  const signedOut = await open(site + "/");
  await signedOut.getByRole("button", {name: "Sign in with Google"}).waitFor();

  const desk = await open(site + "/", {email: owner, viewport: {width: 1280, height: 900}});
  const dialog = desk.locator("#dialog");
  const tv = await open(site + "/tv", {viewport: {width: 1920, height: 1080}, deviceScaleFactor: 1});
  await desk.getByText("Connect one to get started").waitFor();
  await tv.locator("#code").filter({hasText: /\w/}).waitFor();
  await shot(tv, "tv-code");
  await pair(desk, tv, "Snack bar");
  await desk.getByText("Nothing yet.").waitFor();

  // A menu, made and put on the screen.
  await desk.getByRole("link", {name: "← All signs"}).click();
  await start_(desk, "Menu");
  await desk.getByLabel("Item for item 1 in section 1").fill("Fresh lemonade");
  await desk.getByRole("button", {name: "Add an item"}).nth(1).click();
  await desk.getByLabel("Item for item 3 in section 2").fill("Nachos");
  await desk.getByLabel("Price or time for item 3 in section 2").fill("$4");
  await desk.locator(".signs-show").getByText("Nachos").waitFor();
  // The page's own design doesn't reach the preview.
  assert.ok(await desk.locator(".signs-show h1").evaluate(title => parseFloat(getComputedStyle(title).fontSize)) > 80);
  await fits(desk);
  await shot(desk, "editor");
  await desk.getByRole("button", {name: "Save sign"}).click();
  await dialog.getByLabel("Snack bar").check();
  await dialog.getByRole("button", {name: "Done"}).click();
  await tv.getByText("Fresh lemonade").waitFor();
  await whole(tv);
  await tv.waitForTimeout(1100);
  await shot(tv, "tv-menu");
  // A change shows up by itself.
  await desk.getByLabel("Item for item 1 in section 1").fill("Pink lemonade");
  await desk.getByRole("button", {name: "Save", exact: true}).click();
  await desk.getByText("Your screens change in a few seconds.").waitFor();
  await tv.getByText("Pink lemonade").waitFor();

  // A picture, with a slow camera-sized file made in the browser.
  await desk.getByRole("link", {name: "← All signs"}).click();
  await start_(desk, "Slide");
  await desk.getByLabel("Title").fill("Fall concert");
  await desk.getByLabel("Text", {exact: true}).fill("Friday at 7\nMain hall");
  const photo = await desk.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 4000; canvas.height = 3000;
    const context = canvas.getContext("2d"), sky = context.createLinearGradient(0, 0, 0, 3000);
    sky.addColorStop(0, "#f7a35c"); sky.addColorStop(1, "#3b1c5a");
    context.fillStyle = sky; context.fillRect(0, 0, 4000, 3000);
    context.fillStyle = "#ffe9b0"; context.beginPath(); context.arc(2900, 1100, 420, 0, 7); context.fill();
    return canvas.toDataURL("image/jpeg").split(",")[1];
  });
  await desk.locator("input[type=file]").setInputFiles({name: "sunset.jpg", mimeType: "image/jpeg", buffer: Buffer.from(photo, "base64")});
  await desk.getByRole("button", {name: "Change picture"}).waitFor();
  await desk.getByLabel("Where it goes").selectOption("side");
  await desk.getByRole("button", {name: "Save sign"}).click();
  await dialog.getByLabel("Snack bar").check();
  await dialog.getByRole("button", {name: "Done"}).click();
  await dialog.waitFor({state: "hidden"});
  await desk.getByRole("link", {name: "← All signs"}).click();
  await desk.getByText("Shows Menu, Welcome").waitFor();
  await desk.getByText("Online", {exact: true}).waitFor();
  await shot(desk, "home", {fullPage: true});

  // The screen's list: order, seconds and times.
  await desk.getByRole("link", {name: "Snack bar"}).click();
  await desk.getByLabel("Seconds for Menu").fill("3");
  await desk.getByLabel("Seconds for Welcome").fill("3");
  await desk.getByRole("button", {name: "Move Welcome up"}).click();
  await desk.getByRole("button", {name: "When to show Menu"}).click();
  await dialog.getByLabel("Sunday").uncheck();
  await dialog.getByLabel("From").fill("09:00");
  await dialog.getByRole("button", {name: "Done"}).click();
  await dialog.getByText("Choose both times").waitFor();
  await dialog.getByLabel("To").fill("17:30");
  await shot(desk, "times");
  await dialog.getByRole("button", {name: "Done"}).click();
  await desk.getByText(/Mon, Tue, Wed, Thu, Fri, Sat, 9:00 AM to 5:30 PM/).waitFor();
  await shot(desk, "screen", {fullPage: true});
  await desk.getByRole("button", {name: "When to show Menu"}).click();
  await dialog.getByLabel("Sunday").check();
  await dialog.getByLabel("From").fill("");
  await dialog.getByLabel("To").fill("");
  await dialog.getByRole("button", {name: "Done"}).click();
  // Leaving with changes asks first.
  await desk.getByRole("link", {name: "← All signs"}).click();
  await dialog.getByRole("button", {name: "Cancel"}).click();
  await desk.goBack();
  await dialog.getByText("Leave without saving?").waitFor();
  await dialog.getByRole("button", {name: "Cancel"}).click();
  await desk.getByRole("button", {name: "Save", exact: true}).click();
  await desk.getByText("The screen changes in a few seconds.").waitFor();
  // Both signs take their turn, and the picture arrives.
  await tv.locator(".sign-picture").first().waitFor();
  await whole(tv);
  await tv.waitForTimeout(1100);
  await shot(tv, "tv-slide");
  await tv.getByText("Pink lemonade").waitFor();
  await tv.getByText("Fall concert").waitFor();

  // Without internet the signs keep going, and a restart brings them back.
  await tv.context().cut();
  await tv.getByText("Pink lemonade").waitFor();
  await tv.getByText("Fall concert").waitFor();
  await tv.reload();
  await tv.getByText("Pink lemonade").waitFor();
  await tv.locator(".sign-picture").first().waitFor();
  assert.equal(await tv.locator("#setup").isVisible(), false);
  tv.context().offline = false;
  await desk.getByRole("link", {name: "← All signs"}).click();
  await desk.getByRole("button", {name: "Send a notice"}).click();
  await dialog.getByLabel("Message").fill("The show starts in 5 minutes. Please find your seats.");
  await dialog.getByRole("button", {name: "Show it now"}).click();
  await desk.getByText("Every screen shows a notice").waitFor();
  await tv.locator("#notice").getByText("Please find your seats.").waitFor({timeout: 40000});
  assert.ok(await tv.locator("#notice p").evaluate(words => parseFloat(getComputedStyle(words).fontSize)) > 150, "The notice is too small");
  await shot(tv, "tv-notice");

  // From a phone, with an upright screen that hangs on its side.
  const mobile = await open(site + "/", {email: owner, ...phone});
  await mobile.getByText("Every screen shows a notice").waitFor();
  await fits(mobile);
  await mobile.getByRole("button", {name: "Stop notice"}).click();
  await tv.locator("#notice").waitFor({state: "hidden"});
  const hall = await open(site + "/tv", {viewport: {width: 1280, height: 720}, deviceScaleFactor: 1});
  await pair(mobile, hall, "Hallway");
  await mobile.getByLabel("How it hangs").selectOption("90");
  await mobile.getByRole("button", {name: "Add signs"}).click();
  await mobile.getByRole("button", {name: "Add Menu"}).click();
  await mobile.getByRole("button", {name: "Save", exact: true}).click();
  await hall.getByText("Pink lemonade").waitFor();
  await whole(hall);
  // Turned to the left, the top of the sign is on the screen's right side.
  const title = await hall.locator("#stage h1").boundingBox();
  assert.ok(title.x > 640 && title.height > title.width);
  const box = await hall.locator("#stage").boundingBox();
  assert.ok(Math.abs(box.x) < 2 && Math.abs(box.y) < 2 && Math.abs(box.width - 1280) < 3 && Math.abs(box.height - 720) < 3, JSON.stringify(box));
  await hall.waitForTimeout(1100);
  await shot(hall, "tv-turned");
  await mobile.locator("#editor .signs-badge.on").waitFor();
  await fits(mobile);
  await shot(mobile, "phone-screen", {fullPage: true});
  await mobile.getByRole("link", {name: "← All signs"}).click();
  await mobile.getByRole("link", {name: "Hallway"}).waitFor();
  await shot(mobile, "phone-home", {fullPage: true});
  await mobile.locator("#sign-list a", {hasText: "Menu"}).click();
  await mobile.getByLabel("Item for item 1 in section 1").waitFor();
  await fits(mobile);
  await shot(mobile, "phone-editor");
  await mobile.evaluate(() => { document.documentElement.dataset.theme = "dark"; scrollTo(0, 700); });
  await shot(mobile, "phone-editor-dark");

  // A sign with far too many words still fits, wide and upright.
  const long = {...slide, name: "Long", kind: "menu", title: "A very long menu for the whole weekend", text: "Ask about allergies. ".repeat(8), sections: [1, 2, 3].map(number => ({name: "Section " + number,
    items: Array.from({length: 12}, (_, index) => ({name: "Item with a fairly long name " + index, price: "$" + index + ".50", note: "And a few details about it"}))}))};
  const {id: longId, screens} = await call("sign-save", {sign: long}, owner);
  for (const {id, name, turn} of screens) await call("screen-save", {id, name, turn, items: [{sign: longId, seconds: 10}]}, owner);
  for (const page of [tv, hall]) {
    await page.getByText("Item with a fairly long name 11").first().waitFor();
    await whole(page);
  }
  await tv.waitForTimeout(1100);
  await shot(tv, "tv-long");

  // Nothing planned for now leaves the screen dark.
  const quiet = (new Date().getDay() + 3) % 7;
  await call("screen-save", {id: screens[0].id, name: "Snack bar", turn: 0, items: [{sign: longId, seconds: 10, days: [quiet]}]}, owner);
  await tv.waitForFunction(() => !document.querySelector("#stage .sign") && document.getElementById("setup").hidden);

  // Removing a screen brings back a code, and so does Disconnect on the screen.
  await desk.reload();
  await desk.getByRole("link", {name: "Snack bar"}).click();
  await desk.getByRole("button", {name: "Remove screen"}).click();
  await dialog.getByRole("button", {name: "Remove screen"}).click();
  await tv.getByText("Connect this screen").waitFor();
  assert.equal(await tv.evaluate(() => localStorage.length), 0);
  assert.equal(await hall.locator("#tools").isVisible(), false);
  await hall.mouse.move(300, 300);
  await hall.mouse.move(320, 300);
  await hall.getByRole("button", {name: "Disconnect"}).click();
  await hall.getByRole("button", {name: "Press again to disconnect"}).click();
  await hall.getByText("Connect this screen").waitFor();
  assert.deepEqual(errors, []);
  console.log("Passed: connecting, making signs, pictures, times, notices, no internet, turned screens and the phone layout.");

  // The screen page starts again with no server at all.
  const server = createServer((request, response) => {
    const path = "signs-pages" + (request.url.split("?")[0] === "/tv" ? "/tv.html" : request.url.split("?")[0]);
    if (!existsSync(path)) return response.writeHead(404).end();
    response.writeHead(200, {"Content-Type": path.endsWith(".js") ? "text/javascript" : path.endsWith(".css") ? "text/css" : "text/html"}).end(readFileSync(path));
  });
  await new Promise(resolve => server.listen(0, resolve));
  const context = await browser.newContext();
  await context.routeWebSocket("wss://signs-api.charlesmaus.com/**", route => route.close({code: 4001, reason: "offline"}));
  const lone = await context.newPage(), address = "http://localhost:" + server.address().port + "/tv";
  await lone.goto(address);
  await lone.evaluate(async ([sign, id]) => {
    await navigator.serviceWorker.ready;
    localStorage.setItem("cm-signs.screen", JSON.stringify({studio: "a".repeat(64), screen: id, secret: id}));
    localStorage.setItem("cm-signs.show", JSON.stringify({name: "Alone", turn: 0, notice: null, signs: {[id]: sign}, items: [{sign: id, seconds: 10, at: 0}]}));
  }, [{...slide, picture: null, place: "back", clock: true}, hello]);
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
  await lone.goto(address);
  await lone.locator("#stage h1", {hasText: "Hello"}).waitFor();
  console.log("Passed: a screen starts again without internet.");
} catch (error) {
  console.log("Page errors:", errors);
  throw error;
} finally {
  await browser.close();
  await mf.dispose();
}
