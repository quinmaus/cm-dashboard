// Runs the real Worker, Apps Script code and pages together. Only Google is replaced.
// Run npm ci in shop, then npm test. Set CHROME to a browser path if Playwright's own isn't installed,
// and SHOTS to a folder to save pictures of each page.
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

const site = "https://shop.charlesmaus.com", api = "https://shop-api.charlesmaus.com/";
let backend = true;
const mf = new Miniflare({modules: true, modulesRules: [{type: "ESModule", include: ["**/*.js"]}], rootPath: "shop", scriptPath: "worker.js",
  compatibilityDate: "2026-01-01", bindings: {SITE: site, SESSION_API: "https://script.google.com/macros/s/test/exec"},
  durableObjects: {SHOPS: {className: "Shop", useSQLite: true}, LIBRARIES: {className: "Library", useSQLite: true}},
  async outboundService(request) {
    if (!backend) return new MfResponse("down", {status: 503});
    return MfResponse.json(context.doPost({postData: {contents: await request.text()}}));
  }});

const change = (email, values) => {
  const key = context.platformUserKey_(email);
  records.set(key, JSON.stringify({email, ...JSON.parse(records.get(key) || "{}"), ...values}));
};
const owner = "shop-maker@example.com", other = "shop-other@example.com";
for (const email of [owner, other]) change(email, {shopInvited: true, checklistInvited: true});
const until = () => Date.now() + 3600000;
const token = email => context.newAppSession_(email, "shop", until(), "browser").token;
const tokens = {[owner]: token(owner), [other]: token(other)};
const call = async (action, value, email) => (await mf.dispatchFetch(api, {method: "POST",
  headers: {Origin: site, "Content-Type": "application/json"}, body: JSON.stringify({action, value, token: tokens[email], phone: false})})).json();

// ---- The service ----
const id = crypto.randomUUID();
const sale = {title: "Bake sale", contact: "required", notes: true, pickup: "Front hall", times: [{id: "tttttttt", text: "Friday 3 PM", limit: 2}, {id: "uuuuuuuu", text: "Friday 4 PM"}],
  items: [{id: "aaaaaaaa", name: "Brownie", price: 250, stock: 3}, {id: "bbbbbbbb", name: "Shirt", price: 1500, most: 2,
    choices: [{id: "cccccccc", text: "Small", stock: 1}, {id: "dddddddd", text: "Large"}]}, {id: "eeeeeeee", name: "Secret", price: 100, hidden: true}]};
assert.equal((await mf.dispatchFetch(api, {method: "POST", headers: {Origin: "https://example.com"}, body: "{}"})).status, 403);
assert.match((await call("list")).error, /Sign in/);
let saved = await call("save", {id, revision: null, open: false, shop: sale}, owner);
assert.equal(saved.closed, "off");
assert.equal((await call("read", {id})).shop.items, undefined);
const buy = (counts, total, more = {}, key = crypto.randomUUID()) =>
  call("order", {id, key, order: {counts, total, name: "Ann", contact: "ann@example.com", time: "uuuuuuuu", ...more}});
assert.match((await buy({aaaaaaaa: 1}, 250)).error, /stopped taking orders/);
assert.match((await call("save", {id, revision: null, open: true, shop: sale}, owner)).error, /changed somewhere else/);
for (const action of ["get", "orders", "clear", "delete", "mark", "remove", "copy", "photo"]) {
  assert.match((await call(action, {id, to: crypto.randomUUID(), data: Buffer.from([0xFF, 0xD8, 0xFF, ...Array(200).fill(1)]).toString("base64")}, other)).error, /available/, action);
}
assert.match((await call("save", {id, revision: saved.revision, open: true, shop: sale}, other)).error, /available/);
assert.deepEqual((await call("list", {}, other)).shops, []);
saved = await call("save", {id, revision: saved.revision, open: true, shop: sale}, owner);
const read = await call("read", {id});
assert.deepEqual([read.shop.items.length, read.shop.items[0].left, read.shop.items[1].choices[1].left], [2, 3, undefined]);
assert.doesNotMatch(JSON.stringify(read), /Secret|shop-maker/);

assert.deepEqual(Object.keys((await buy({aaaaaaaa: 1}, 250, {name: " ", contact: "", time: "x"})).fields), ["name", "contact", "time"]);
for (const [counts, total, reason] of [[{}, 0, /Add something/], [{aaaaaaaa: 1}, 1, /price changed/], [{aaaaaaaa: 1.5}, 375, /how many/], [{aaaaaaaa: -1}, -250, /how many/],
  [{aaaaaaaa: "1"}, 250, /how many/], [{eeeeeeee: 1}, 100, /isn’t sold/], [{bbbbbbbb: 1}, 1500, /isn’t sold/], [{dddddddd: 3}, 4500, /up to 2 of Shirt/],
  [{cccccccc: 1, dddddddd: 2}, 4500, /up to 2 of Shirt/], [{aaaaaaaa: 4}, 1000, /Only 3 left of Brownie/]]) assert.match((await buy(counts, total)).error, reason);
// Two people going for the last small shirt at the same moment.
const race = await Promise.all([buy({cccccccc: 1}, 1500), buy({cccccccc: 1}, 1500)]);
assert.equal(race.filter(reply => reply.number).length, 1);
assert.match(race.find(reply => reply.error).error, /Shirt \(Small\) just sold out/);
// The same order sent twice counts once.
const first = crypto.randomUUID();
const placed = await buy({aaaaaaaa: 2}, 500, {time: "tttttttt", note: "=1+1"}, first);
assert.deepEqual([placed.total, placed.time, placed.paid], [500, "Friday 3 PM", false]);
assert.equal((await buy({aaaaaaaa: 1}, 250, {}, first)).number, placed.number);
assert.equal((await call("read", {id, keys: [first, crypto.randomUUID(), "x"]})).receipts.length, 1);
assert.equal((await call("read", {id})).shop.items[0].left, 1);
// A pick-up time fills up, and a canceled order gives everything back.
const second = crypto.randomUUID();
await buy({dddddddd: 1}, 1500, {time: "tttttttt"}, second);
assert.match((await buy({dddddddd: 1}, 1500, {time: "tttttttt"})).fields.time, /filled up/);
assert.equal((await call("cancel", {id, key: second})).canceled, true);
assert.equal((await call("read", {id})).shop.times[0].left, 1);
assert.equal((await call("cancel", {id, key: first})).canceled, true);
const last = await buy({aaaaaaaa: 2}, 500);
assert.match((await call("mark", {id, order: placed.number, name: "canceled", on: false}, owner)).error, /isn’t enough left/);
await call("mark", {id, order: last.number, name: "canceled", on: true}, owner);
assert.deepEqual(await call("mark", {id, order: placed.number, name: "canceled", on: false}, owner), {});
assert.deepEqual(await call("mark", {id, order: placed.number, name: "paid", on: true}, owner), {});
assert.match((await call("cancel", {id, key: first})).error, /already paid/);
// Orders keep the name and price they were placed with.
const dearer = structuredClone(sale);
Object.assign(dearer.items[0], {name: "Fudge brownie", price: 300});
saved = await call("save", {id, revision: saved.revision, open: true, shop: dearer}, owner);
let orders = (await call("orders", {id}, owner)).orders;
assert.deepEqual(orders.find(order => order.id === placed.number).lines[0], {id: "aaaaaaaa", name: "Brownie", choice: "", price: 250, count: 2});
assert.match((await buy({aaaaaaaa: 1}, 250)).error, /price changed/);
await call("remove", {id, order: placed.number}, owner);
assert.equal((await call("read", {id})).shop.items[0].left, 3);
saved = await call("save", {id, revision: saved.revision, open: true, shop: {...sale, closes: "2020-01-01T00:00:00Z"}}, owner);
assert.equal((await call("read", {id})).closed, "time");
await call("clear", {id}, owner);
assert.equal((await call("get", {id}, owner)).count, 0);
for (const bad of [{...sale, title: ""}, {...sale, contact: "x"}, {...sale, closes: "soon"}, {...sale, items: [sale.items[0], sale.items[0]]}, {...sale, items: [{...sale.items[0], price: 1.5}]},
  {...sale, items: [{...sale.items[0], price: -1}]}, {...sale, items: [{...sale.items[0], stock: -1}]}, {...sale, items: [{...sale.items[0], photo: "x"}]},
  {...sale, items: [{...sale.items[0], photo: crypto.randomUUID()}]}, {...sale, times: [{id: "aaaaaaaa", text: "Same id as an item"}]}, null]) {
  assert.ok((await call("save", {id: crypto.randomUUID(), revision: null, shop: bad}, owner)).error, JSON.stringify(bad));
}
console.log("Passed: owner-only shops, the last item, prices, limits, pick-up times, canceling and restoring orders.");

// ---- Photos ----
assert.match((await call("photo", {id, data: Buffer.from("<svg onload=alert(1)>".repeat(20)).toString("base64")}, owner)).error, /photo again/);
const jpeg = Buffer.from([0xFF, 0xD8, 0xFF, ...Array(500).fill(7)]);
const {photo} = await call("photo", {id, data: jpeg.toString("base64")}, owner);
const withPhoto = {...sale, items: [{...sale.items[0], photo}]};
saved = await call("save", {id, revision: saved.revision, open: true, shop: withPhoto}, owner);
const picture = (shop = id, name = photo) => mf.dispatchFetch(api + "photo/" + shop + "/" + name);
const shown = await picture();
assert.equal(shown.headers.get("Content-Type"), "image/jpeg");
assert.deepEqual(Buffer.from(await shown.arrayBuffer()), jpeg);
assert.equal((await picture(id, crypto.randomUUID())).status, 404);
assert.equal((await picture(crypto.randomUUID())).status, 404);
const copyId = crypto.randomUUID();
const copy = await call("copy", {id, to: copyId}, owner);
assert.deepEqual([copy.shop.title, copy.open, copy.count, (await picture(copyId)).status], ["Copy of Bake sale", false, 0, 200]);
await call("delete", {id: copyId}, owner);
assert.equal((await picture(copyId)).status, 404);
await call("delete", {id}, owner);
assert.deepEqual((await call("list", {}, owner)).shops, []);
assert.match((await call("read", {id})).error, /isn’t available/);
console.log("Passed: photos, copies and deleting a shop.");

// ---- The pages ----
const browser = await playwright.chromium.launch(process.env.CHROME ? {executablePath: process.env.CHROME} : {});
const types = {".html": "text/html", ".js": "text/javascript", ".css": "text/css"};
const errors = [];
async function open(options, email) {
  const page = await browser.newPage({viewport: {width: 1280, height: 900}, deviceScaleFactor: 2, ...options});
  page.setDefaultTimeout(10000);
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (/Content Security|Uncaught/.test(message.text())) errors.push(message.text()); });
  await page.route("**/*", async route => {
    const request = route.request(), url = new URL(request.url());
    if (!url.protocol.startsWith("http")) return route.continue();
    const cors = {"Access-Control-Allow-Origin": site, "Access-Control-Allow-Credentials": "true", "Access-Control-Allow-Headers": "content-type,authorization", "Access-Control-Allow-Methods": "POST,GET"};
    if (url.origin === site) {
      const path = url.pathname === "/" ? "/index.html" : url.pathname;
      return route.fulfill({contentType: types[extname(path)], body: readFileSync("shop-pages" + path)});
    }
    if (request.method() === "OPTIONS") return route.fulfill({status: 204, headers: cors});
    if (url.href.startsWith(api)) {
      const reply = await mf.dispatchFetch(url.href, request.method() === "GET" ? {} : {method: "POST", headers: {Origin: site}, body: request.postData()});
      return route.fulfill({status: reply.status, headers: cors, contentType: reply.headers.get("Content-Type"), body: Buffer.from(await reply.arrayBuffer())});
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

const maker = await open({}, owner);
await maker.goto(site);
await maker.getByRole("button", {name: /^Bake sale/}).click();
await maker.getByRole("textbox", {name: "Item 1", exact: true}).waitFor();
await maker.waitForFunction(() => document.querySelector('[data-app-link="shop"][aria-current]'));
// Draws a sample photo in the browser, larger than what is kept.
const sample = async hue => Buffer.from((await maker.evaluate(hue => {
  const canvas = Object.assign(document.createElement("canvas"), {width: 1600, height: 1200}), paint = canvas.getContext("2d");
  paint.fillStyle = `hsl(${hue} 45% 82%)`;
  paint.fillRect(0, 0, 1600, 1200);
  for (let index = 0; index < 5; index++) {
    paint.fillStyle = `hsl(${hue} 45% ${30 + index * 6}%)`;
    paint.beginPath();
    paint.arc(400 + index * 200, 600 + (index % 2) * 120, 190, 0, 7);
    paint.fill();
  }
  return canvas.toDataURL("image/png").split(",")[1];
}, hue)), "base64");
for (const [index, hue] of [30, 15].entries()) {
  await maker.locator(".shop-item").nth(index).locator("input[type=file]").setInputFiles({name: "photo.png", mimeType: "image/png", buffer: await sample(hue)});
  await maker.locator(".shop-item").nth(index).locator("img").waitFor();
}
await maker.getByRole("button", {name: "Add an item"}).click();
await maker.keyboard.type("Class T-shirt");
const third = maker.getByRole("region", {name: "Item 3"});
await third.getByLabel("Price ($)").fill("15.50");
await third.getByRole("button", {name: "Add sizes"}).click();
await maker.keyboard.type("Small");
await maker.keyboard.press("Enter");
await maker.keyboard.type("Large");
await third.getByLabel("How many you have of choice 1").fill("1");
await third.getByLabel("Most per order").fill("3");
await maker.getByRole("button", {name: "Remove: Item 2"}).click();
await maker.getByRole("button", {name: "Undo"}).click();
assert.equal(await maker.getByRole("textbox", {name: "Item 2", exact: true}).inputValue(), "Brownie");
await maker.getByRole("button", {name: "Save changes"}).click();
await maker.getByText("Saved.", {exact: true}).waitFor();
await shot(maker, "items", {fullPage: true});
await maker.getByRole("tab", {name: "Details"}).click();
await maker.getByLabel("Name of the shop").fill("Spring bake sale");
await maker.getByLabel("Description (optional)").fill("Every order helps pay for the class trip.");
await maker.getByLabel("Where and when to pick up").fill("Front hall, Friday after school");
await maker.getByRole("button", {name: "Add a time"}).click();
await maker.keyboard.type("Friday, 3:00 to 3:30 PM");
await maker.keyboard.press("Enter");
await maker.keyboard.type("Friday, 3:30 to 4:00 PM");
await maker.getByLabel("Most orders at time 1").fill("1");
await maker.getByLabel("Let them add a note").check();
await shot(maker, "details", {fullPage: true});
await maker.getByRole("button", {name: "Preview"}).click();
await maker.getByRole("dialog").getByText("$15.50").waitFor();
await maker.getByRole("dialog").getByRole("button", {name: "One more Brownie"}).click();
await maker.getByRole("button", {name: "Close", exact: true}).click();
await maker.getByRole("button", {name: "Open for orders"}).click();
const address = await maker.getByRole("textbox", {name: "Link"}).inputValue();
await shot(maker, "share");
await maker.getByRole("button", {name: "Done"}).click();
assert.equal(await maker.locator("#save").textContent(), "Saved");

const guest = await open(phone);
await guest.goto(address);
await guest.getByRole("heading", {name: "Spring bake sale"}).waitFor();
assert.equal(await guest.locator(".site-header").isVisible(), false);
await guest.waitForFunction(() => document.images.length === 2);
await guest.locator(".buy-item img").last().scrollIntoViewIfNeeded();
await guest.waitForFunction(() => [...document.images].every(image => image.naturalWidth === 1000));
await fits(guest, "shop page");
await guest.getByRole("button", {name: "Place order"}).click();
await guest.getByText("Add something to your order first.").waitFor();
await guest.getByRole("button", {name: "One more Brownie"}).click();
await guest.getByRole("button", {name: "One more Brownie"}).click();
await guest.getByLabel("How many Class T-shirt (Large)").fill("9");
await guest.getByLabel("Your name").fill("Dana");
assert.equal(await guest.getByLabel("How many Class T-shirt (Large)").inputValue(), "3", "a buyer can't go past the most per order");
await guest.getByRole("button", {name: "One less Class T-shirt (Large)"}).click();
await guest.getByRole("button", {name: "One more Class T-shirt (Small)"}).click();
await guest.locator(".buy-bar").getByText("5 items · $51.50").waitFor();
await guest.getByRole("button", {name: "Place order"}).click();
await guest.getByText("Add a phone number or email.").waitFor();
await guest.getByText("Choose a pick-up time.").waitFor();
await guest.getByLabel("Phone number or email").fill("555-0100");
await guest.getByText("Friday, 3:00 to 3:30 PM").click();
await shot(guest, "buy-phone", {fullPage: true});
await guest.evaluate(() => scrollTo(0, 500));
await shot(guest, "buy-phone-screen");

// Someone else takes the small shirt and the first time. Nothing typed is lost.
const rival = await open({});
await rival.goto(address);
await rival.getByRole("button", {name: "One more Class T-shirt (Small)"}).click();
await rival.getByRole("button", {name: "One more Chocolate chip cookies"}).click();
await rival.getByLabel("Your name").fill("=HYPERLINK(1)");
await rival.getByLabel("Phone number or email").fill("eli@example.com");
await rival.getByText("Friday, 3:00 to 3:30 PM").click();
await shot(rival, "buy-computer", {fullPage: true});
await rival.getByRole("button", {name: "Place order"}).click();
await rival.getByRole("heading", {name: "Order placed"}).waitFor();
await rival.waitForTimeout(300);
await shot(rival, "placed-computer");
await guest.getByRole("button", {name: "Place order"}).click();
await guest.locator(".buy-status", {hasText: /filled up|sold out/}).waitFor();
assert.equal(await guest.getByLabel("Your name").inputValue(), "Dana");
assert.equal(await guest.getByLabel("How many Brownie").inputValue(), "2");
await guest.getByText("Sold out", {exact: true}).waitFor();
await guest.getByText("Friday, 3:30 to 4:00 PM").click();
await guest.getByRole("button", {name: "Place order"}).click();
await guest.getByRole("heading", {name: "Order placed"}).waitFor();
await guest.getByText("$36.00").waitFor();
await fits(guest, "receipt");
await guest.waitForTimeout(300);
await shot(guest, "placed-phone");

// The owner's orders.
await maker.getByRole("tab", {name: /Orders/}).click();
await maker.getByText("#2 Dana").waitFor();
await maker.getByRole("button", {name: "Paid: order 2"}).click();
await maker.locator(".shop-figures").getByText("$36.00").waitFor();
await shot(maker, "orders", {fullPage: true});
await maker.getByRole("button", {name: "Picked up: order 2"}).click();
await maker.getByText("#2 Dana").waitFor({state: "detached"});
await maker.locator(".shop-row select").first().selectOption("every");
await maker.getByLabel("Find an order").fill("t-shirt (large)");
await maker.getByText("#2 Dana").waitFor();
assert.equal(await maker.locator(".shop-orders li").count(), 1);
await maker.getByLabel("Find an order").fill("");
const [file] = await Promise.all([maker.waitForEvent("download"), maker.getByRole("button", {name: "Download list"}).click()]);
assert.equal(file.suggestedFilename(), "Spring bake sale orders.csv");
const list = readFileSync(await file.path(), "utf8");
assert.match(list, /"'=HYPERLINK\(1\)"/);
assert.match(list, /"2 x Brownie; 2 x Class T-shirt \(Large\)","36","Yes","Yes"/);
await maker.getByRole("button", {name: "Cancel: order 1"}).click();
await maker.getByRole("button", {name: "Cancel the order"}).click();
await maker.getByRole("button", {name: "Restore: order 1"}).waitFor();
await maker.waitForFunction(() => !document.querySelector("#dialog").open);

// Buyers see what changed, can order again and can cancel an unpaid order.
await guest.reload();
await guest.getByText("Your order", {exact: true}).first().click();
await guest.getByText("Picked up", {exact: true}).waitFor();
assert.equal(await guest.getByRole("button", {name: "Cancel this order"}).count(), 0);
await guest.getByText("1 left").first().waitFor();
await guest.getByRole("button", {name: "One more Brownie"}).click();
await guest.getByLabel("Your name").fill("Dana");
await guest.getByLabel("Phone number or email").fill("555-0100");
await guest.getByText("Friday, 3:30 to 4:00 PM").last().click();
await guest.getByRole("button", {name: "Place order"}).click();
await guest.getByRole("heading", {name: "Order placed"}).waitFor();
guest.on("dialog", dialog => dialog.accept());
await guest.getByRole("button", {name: "Cancel this order"}).click();
await guest.getByText("Your 2 orders").click();
await guest.getByText("Canceled", {exact: true}).waitFor();

// Closing keeps the orders, and buyers can still see theirs.
await maker.getByRole("button", {name: "Stop orders"}).click();
await maker.getByText(/^Closed\./).waitFor();
await guest.reload();
await guest.getByText("isn’t taking orders right now").waitFor();
await guest.getByText("Order 2 for Dana").waitFor();

// The phone layout for the person running the shop, in dark mode.
records.set("theme." + context.emailDigest_(owner), "dark");
const pocket = await open(phone, owner);
await pocket.goto(site);
await pocket.getByRole("link", {name: "Spring bake sale"}).waitFor();
await fits(pocket, "library");
await shot(pocket, "library-phone");
for (const tab of ["items", "settings", "orders"]) {
  await pocket.goto(address.replace("shop=", "open=") + "&tab=" + tab);
  await pocket.locator("#panel .card").first().waitFor();
  await pocket.waitForFunction(() => document.documentElement.dataset.theme === "dark");
  await fits(pocket, tab);
  await shot(pocket, tab + "-phone", {fullPage: true});
}
assert.deepEqual(errors, []);

// Taking Shop away from the owner closes their shops. Losing touch with Apps Script doesn't.
const shopId = new URL(address).searchParams.get("shop");
const fresh = () => { tokens[owner] = token(owner); return call("list", {}, owner); };
await fresh();
change(owner, {shopInvited: false});
assert.match((await call("read", {id: shopId})).error, /right now/);
change(owner, {shopInvited: true});
assert.equal((await fresh()).shops.length, 1);
backend = false;
assert.equal((await call("read", {id: shopId})).shop.title, "Spring bake sale");
await browser.close();
await mf.dispose();
console.log("Passed: making a shop, ordering, selling out, paying, picking up, canceling and closing, on a computer and a phone.");
