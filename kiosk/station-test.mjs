// The inventory station: the real Worker, Apps Script code and pages of Kiosk, Checkout and Home Inventory together.
// Only Google and the storage service are replaced. Run npm ci in kiosk, then node station-test.mjs.
// Set CHROME to a browser path if Playwright's own isn't installed, and SHOTS to a folder for pictures.
import {Miniflare, Response as MfResponse} from "miniflare";
import {createRequire} from "node:module";
import {existsSync, readFileSync} from "node:fs";
import {extname} from "node:path";
import {fileURLToPath} from "node:url";
import assert from "node:assert/strict";
process.chdir(fileURLToPath(new URL("..", import.meta.url)));
const require = createRequire(import.meta.url);
const {context, records} = require("../verify-sessions.cjs");
let playwright;
try { playwright = require("playwright"); } catch { playwright = createRequire(process.cwd() + "/document-pages/package.json")("playwright-core"); }

const site = "https://kiosk.charlesmaus.com", api = "https://kiosk-api.charlesmaus.com/";
let backend = true, loseAnswer = false;
const mf = new Miniflare({modules: true, modulesRules: [{type: "ESModule", include: ["**/*.js"]}], rootPath: "kiosk", scriptPath: "worker.js",
  compatibilityDate: "2026-01-01", bindings: {SITE: site, SESSION_API: "https://script.google.com/macros/s/test/exec"},
  durableObjects: {KIOSKS: {className: "Kiosk", useSQLite: true}, LIBRARIES: {className: "Library", useSQLite: true}},
  async outboundService(request) {
    if (!backend) return new MfResponse("down", {status: 503});
    const body = await request.text(), answer = context.doPost({postData: {contents: body}});
    if (loseAnswer && body.includes("kiosk-station")) { loseAnswer = false; return new MfResponse("lost", {status: 503}); }
    return MfResponse.json(answer);
  }});
const owner = "station-owner@example.com", other = "station-other@example.com";
const change = (email, values) => {
  const key = context.platformUserKey_(email);
  records.set(key, JSON.stringify({email, ...JSON.parse(records.get(key) || "{}"), ...values}));
};
for (const email of [owner, other]) change(email, {kioskInvited: true, inventoryInvited: true, checkoutInvited: true});
const token = (email, app) => context.newAppSession_(email, app, Date.now() + 3600000, "browser").token;
const tokens = {};
const ask = (app, action, value, email = owner) => context.doPost({postData: {contents: JSON.stringify({app, action, value, phone: false, token: tokens[app + email] ||= token(email, app)})}});
const ok = result => { assert.equal(result.error, undefined, result.error); return result; };
const call = async (action, value, email) => (await mf.dispatchFetch(api, {method: "POST", headers: {Origin: site, "Content-Type": "application/json"},
  body: JSON.stringify({phone: false, action, value, token: email && token(email, "kiosk")})})).json();
const uuid = () => crypto.randomUUID();

// ---- The owner's things ----
const slots = [uuid(), uuid(), uuid()], rooms = [uuid(), uuid()];
ok(ask("inventory", "inventory-place-save", {kind: "room", id: rooms[0], name: "Tech closet"}));
ok(ask("inventory", "inventory-place-save", {kind: "shelf", id: uuid(), parent: rooms[0], name: "Shelf A", slots: slots.slice(0, 2)}));
ok(ask("inventory", "inventory-place-save", {kind: "room", id: rooms[1], name: "Garage"}));
let stock = ok(ask("inventory", "inventory-place-save", {kind: "shelf", id: uuid(), parent: rooms[1], name: "Workbench", slots: slots.slice(2)}));
const slotCode = id => stock.places.rooms.flatMap(room => room.shelves.flatMap(shelf => shelf.slots)).find(slot => slot.id === id).code;
const ids = {ipad: uuid(), drill: uuid(), cable: uuid()};
ok(ask("inventory", "inventory-save", {id: ids.ipad, title: "iPad", category: "Electronics", barcodes: ["194253000001"], count: 5, slot: slots[0]}));
ok(ask("inventory", "inventory-save", {id: ids.drill, title: "Cordless drill", category: "Tools", barcodes: ["4006381333931"], count: 1, slot: slots[2]}));
ok(ask("inventory", "inventory-save", {id: ids.cable, title: "HDMI cable", category: "Electronics", barcodes: [], count: 3, slot: slots[1]}));
const item = id => ask("inventory", "inventory-list").items.find(one => one.id === id);
const thing = id => ask("checkout", "checkout-list").items.find(one => one.id === id);

// ---- People ----
const people = {quin: uuid(), dana: uuid(), eli: uuid()};
const person = (id, name, number, pin, more) => ask("checkout", "checkout-person-save", {id, name, number, pin, ...more});
ok(person(people.quin, "Quin", "101", "2468"));
ok(person(people.dana, "Dana Rivera", "102", "1357"));
assert.match(person(uuid(), "Twin", "102", "1111").error, /already has the user number/);
for (const [number, pin] of [["12a", "1234"], ["", "1234"], ["103", "12"], ["103", "abcd"], ["103", ""], ["103", undefined], [103, "1234"]]) assert.ok(person(uuid(), "Bad", number, pin).error, number + " " + pin);
let list = ok(person(people.eli, "Eli Park", "103", "9753", {off: true}));
assert.deepEqual(list.people.map(({number, name, off}) => [number, name, off]), [["101", "Quin", false], ["102", "Dana Rivera", false], ["103", "Eli Park", true]]);
assert.doesNotMatch(JSON.stringify(list), /2468|1357|"pin"/, "a saved PIN never comes back");
assert.deepEqual(ask("checkout", "checkout-list", undefined, other).people, []);
ok(person(people.dana, "Dana Rivera", "102", ""));

// ---- The service ----
const id = uuid();
const kiosk = {title: "Tech closet", welcome: "Check things out here.", color: "blue", idle: 60, keep: 30, pin: "8642", pages: [{id: "aaaaaaaa", kind: "station", name: "Inventory"}]};
assert.match((await call("save", {id: uuid(), revision: null, kiosk: {...kiosk, pages: [...kiosk.pages, {...kiosk.pages[0], id: "bbbbbbbb"}]}}, owner)).error, /one inventory station/);
const {key} = ok(await call("save", {id, revision: null, kiosk}, owner));
const enter = (number, pin, more) => call("station-in", {id, key, number, pin, ...more});
assert.equal((await enter("101", "2468", {key: uuid()})).shut, true);
const wrongPin = await enter("101", "1111"), nobody = await enter("999", "2468");
assert.deepEqual(wrongPin, nobody, "the answer doesn't tell which numbers exist");
assert.equal((await enter("103", "9753")).wrong, true, "someone turned off can't sign in");
assert.equal(JSON.stringify(await call("station", {id, key, do: "list"})).includes("iPad"), false);
assert.equal((await call("station", {id, key, do: "list", session: "constructor"})).ended, true);
let me = ok(await enter("101", "2468"));
assert.equal(me.person.name, "Quin");
assert.deepEqual(me.people.map(one => one.name), ["Quin", "Dana Rivera"]);
assert.doesNotMatch(JSON.stringify(me), /"pin"|example\.com|2468/);
const station = (what, value, session = me.session) => call("station", {id, key, session, do: what, op: uuid(), ...value});
assert.match((await station("sign-in", {number: "102", pin: "1357"})).error, /Choose what/);
assert.match((await station("out", {item: ids.ipad, from: slots[0], to: people.eli, count: 1})).error, /who is taking/);
assert.match((await station("out", {item: ids.ipad, from: slots[1], to: people.dana, count: 1})).error, /None are in this slot/);
assert.match((await station("out", {item: ids.ipad, from: slots[0], to: people.dana, count: 6})).error, /Only 5/);
for (const count of [0, -1, 1.5, "2"]) assert.ok((await station("out", {item: ids.ipad, from: slots[0], to: people.dana, count})).error);

// Checking out, twice with the same id, counts once, also when both arrive together or the first answer is lost.
const take = {op: uuid(), item: ids.ipad, from: slots[0], to: people.dana, count: 3};
await Promise.all([station("out", take), station("out", take)]);
loseAnswer = true;
const late = {op: uuid(), item: ids.ipad, from: slots[0], to: people.quin, count: 1};
assert.equal((await station("out", late)).again, true);
let now = ok(await station("out", late));
assert.equal(now.items.find(one => one.id === ids.ipad).slots[slots[0]], 1);
assert.deepEqual(now.loans.map(loan => [loan.who, loan.count]).sort(), [["Dana Rivera", 3], ["Quin", 1]]);
assert.equal(item(ids.ipad).slots[slots[0]], 1);
assert.deepEqual([thing(ids.ipad).count, thing(ids.ipad).linked, thing(ids.ipad).loans.length], [5, true, 2]);
assert.equal(ask("inventory", "inventory-list").out[ids.ipad].length, 2);
let log = ask("inventory", "inventory-list").log;
assert.deepEqual([log[1].kind, log[1].who, log[1].by, log[1].from], ["out", "Dana Rivera", "Quin", "Tech closet › Shelf A › Slot 1"]);

// Some come back, to another slot.
const danas = now.loans.find(loan => loan.who === "Dana Rivera");
assert.match((await station("in", {item: ids.ipad, loan: danas.id, to: slots[0], count: 4})).error, /Only 3 are checked out to Dana/);
assert.match((await station("in", {item: ids.ipad, loan: danas.id, to: uuid(), count: 1})).error, /slot was deleted/);
const part = {op: uuid(), item: ids.ipad, loan: danas.id, to: slots[1], count: 1};
await station("in", part);
now = ok(await station("in", part));
assert.deepEqual([item(ids.ipad).slots[slots[1]], now.loans.find(loan => loan.id === danas.id).count, thing(ids.ipad).count], [1, 2, 5]);

// The Checkout page changes the same counts.
const save = (loan, more) => ask("checkout", "checkout-loan-save", {...loan, itemId: ids.ipad, revision: thing(ids.ipad).revision, ...more});
const lent = () => thing(ids.ipad).loans.find(loan => loan.id === danas.id);
const today = context.planningDay_();
ok(save(lent(), {returned: today}));
assert.equal(item(ids.ipad).slots[slots[0]], 3);
ok(save(lent(), {returned: ""}));
assert.equal(item(ids.ipad).slots[slots[0]], 1, "undoing a return takes them out again");
assert.equal(lent().person, people.dana);
assert.match(save(lent(), {count: 4}).error, /Only|here to lend/);
ok(save(lent(), {count: 3}));
assert.equal(item(ids.ipad).slots[slots[0]], undefined);
ok(ask("checkout", "checkout-loan-delete", {itemId: ids.ipad, id: danas.id, revision: thing(ids.ipad).revision}));
assert.equal(item(ids.ipad).slots[slots[0]], 3);
// Lending an inventory item there links it, and a name that belongs to someone gets their number.
const lend = {itemId: ids.cable, id: uuid(), title: "HDMI cable", who: "dana rivera", count: 2, day: today};
ok(ask("checkout", "checkout-loan-save", lend));
ok(ask("checkout", "checkout-loan-save", lend));
assert.deepEqual([item(ids.cable).slots[slots[1]], thing(ids.cable).loans[0].person, thing(ids.cable).count], [1, people.dana, 3]);
ok(ask("checkout", "checkout-delete", {id: ids.cable, revision: thing(ids.cable).revision}));
assert.equal(item(ids.cable).slots[slots[1]], 3);
// A thing that isn't in Home Inventory works as before.
const loose = uuid();
ok(ask("checkout", "checkout-loan-save", {itemId: loose, id: uuid(), title: "Tent", who: "Sam", count: 1, day: today}));
assert.equal(thing(loose).linked, false);
assert.equal((ok(await station("list"))).loans.some(loan => loan.who === "Sam"), false);
// A deleted item keeps its loan in Checkout.
const gone = uuid();
ok(ask("inventory", "inventory-save", {id: gone, title: "Old radio", barcodes: [], count: 1, slot: ""}));
ok(await station("out", {item: gone, from: "", to: people.quin, count: 1}));
ok(ask("inventory", "inventory-delete", {id: gone, revision: item(gone).revision}));
assert.deepEqual([thing(gone).count, thing(gone).linked], [1, false]);
ok(ask("checkout", "checkout-loan-save", {...thing(gone).loans[0], itemId: gone, revision: thing(gone).revision, returned: today}));

// Inventory Control.
ok(await station("stock", {item: ids.cable, from: slots[1], to: slots[0], count: 1}));
ok(await station("stock", {item: ids.cable, from: slots[0], count: 1}));
ok(await station("stock", {item: ids.cable, to: "", count: 4}));
const fresh = {item: uuid(), title: "Label maker", barcode: "012345678905", to: slots[2], count: 2};
ok(await station("new", fresh));
ok(await station("new", fresh));
assert.deepEqual([item(ids.cable).slots, item(ids.cable).loose, item(fresh.item).slots, item(fresh.item).barcodes], [{[slots[1]]: 2}, 4, {[slots[2]]: 2}, ["012345678905"]]);
log = ask("inventory", "inventory-list").log;
assert.deepEqual(log.slice(0, 4).map(entry => [entry.kind, entry.by]), [["add", "Quin"], ["add", "Quin"], ["remove", "Quin"], ["move", "Quin"]]);
assert.match((await station("new", {...fresh, item: uuid()})).error, /already belongs to Label maker/);
console.log("Passed: people and PINs, checking out and in once, Checkout and Home Inventory staying in step, and inventory control.");

// Turning someone off, or taking an app away from the owner, stops the station.
let dana = ok(await enter("102", "1357"));
ok(person(people.dana, "Dana Rivera", "102", "", {off: true}));
assert.equal((await station("list", {}, dana.session)).ended, true);
ok(person(people.dana, "Dana Rivera", "102", "1357"));
await call("station-end", {id, session: me.session});
assert.equal((await station("list")).ended, true);
change(owner, {checkoutInvited: false});
assert.match((await enter("101", "2468")).error, /needs Checkout/);
change(owner, {checkoutInvited: true});
const grant = context.kioskGrant_(owner);
assert.match(context.doPost({postData: {contents: JSON.stringify({app: "kiosk", action: "kiosk-station", token: token(owner, "kiosk"), value: {do: "list", person: people.quin}})}}).error, /Sign in/);
assert.equal(context.doPost({postData: {contents: JSON.stringify({app: "kiosk", action: "kiosk-station", token: grant, value: {do: "sign-in", number: "101", pin: "0"}})}}).wrong, true);
// Many guesses at once get no more than five tries, and a right PIN clears them.
await enter("101", "0000");
ok(await enter("101", "2468"));
const guesses = await Promise.all(Array.from({length: 9}, (_, index) => enter("102", "000" + index)));
assert.equal(guesses.filter(guess => guess.wrong).length, 5);
assert.match((await enter("102", "1357")).error, /Too many/);
ok(await enter("101", "2468"));
backend = false;
assert.match((await enter("101", "2468")).error, /didn’t answer/);
backend = true;
console.log("Passed: turned off people, wrong PINs, and access.");

// ---- The pages ----
const types = {".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".wasm": "application/wasm"};
const folders = {[site]: "kiosk-pages", "https://checkout.charlesmaus.com": "checkout-pages", "https://inventory.charlesmaus.com": "inventory-pages"};
const errors = [];
const browser = await playwright.chromium.launch({args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"], ...(process.env.CHROME && {executablePath: process.env.CHROME})});
async function open(options, email) {
  const page = await browser.newPage({viewport: {width: 1280, height: 900}, deviceScaleFactor: 2, reducedMotion: "reduce", timezoneId: "America/Denver", permissions: ["camera"], ...options});
  page.setDefaultTimeout(10000);
  page.on("pageerror", error => errors.push(error.message));
  page.on("dialog", dialog => dialog.accept());
  await page.route("**/*", async route => {
    const request = route.request(), url = new URL(request.url()), origin = request.headers().origin;
    const cors = {"Access-Control-Allow-Origin": origin || site, "Access-Control-Allow-Credentials": "true", "Access-Control-Allow-Headers": "content-type", "Access-Control-Allow-Methods": "POST,GET"};
    if (folders[url.origin]) {
      const path = folders[url.origin] + (url.pathname === "/" ? "/index.html" : url.pathname);
      return existsSync(path) ? route.fulfill({contentType: types[extname(path)], body: readFileSync(path)}) : route.fulfill({status: 404});
    }
    if (request.method() === "OPTIONS") return route.fulfill({status: 204, headers: cors});
    if (page.offline) return route.abort();
    if (url.href === api) return route.fulfill({headers: cors, contentType: "application/json", body: await (await mf.dispatchFetch(api, {method: "POST", headers: {Origin: origin}, body: request.postData()})).text()});
    if (url.hostname === "script.google.com") return route.fulfill({headers: cors, json: context.doPost({postData: {contents: request.postData()}})});
    if (url.hostname === "signin.charlesmaus.com") {
      const app = /^https:\/\/(\w+)/.exec(origin)?.[1];
      return route.fulfill({headers: cors, json: !email ? {signedIn: false} : url.pathname === "/session" ? {signedIn: true, email, token: token(email, app)} : {signedIn: true}});
    }
    return route.fulfill({status: 404, headers: cors, body: ""});
  });
  return page;
}
const shot = async (page, name, options) => { if (process.env.SHOTS) await page.screenshot({path: process.env.SHOTS + "/" + name + ".png", ...options}); };
const phone = {viewport: {width: 390, height: 844}, hasTouch: true, isMobile: true};
const pad = {viewport: {width: 1080, height: 810}, hasTouch: true, isMobile: true};
// Nothing is wider than the screen, and every button is big enough for a finger.
const touchable = async (page, name) => {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), name + " is wider than the screen");
  assert.deepEqual(await page.locator("#device button:visible").evaluateAll(nodes => nodes.filter(node => node.getBoundingClientRect().height < 44 || node.getBoundingClientRect().width < 44).map(node => node.textContent)), [], name);
};
const button = (page, name, exact = true) => page.getByRole("button", {name, exact});
const type = async (page, digits, action) => { for (const digit of digits) await button(page, digit).tap(); await button(page, action).tap(); };
const scan = async (page, code) => { await page.keyboard.type(code); await page.keyboard.press("Enter"); };
const heading = (page, name) => page.getByRole("heading", {name, exact: true}).waitFor();
const signIn = async (page, number, pin) => {
  await button(page, "Inventory").tap();
  await type(page, number, "Next");
  await page.getByText("Enter your PIN.").waitFor();
  await type(page, pin, "Sign in");
};

const maker = await open({}, owner);
await maker.goto(site + "/?open=" + id);
await maker.getByRole("heading", {name: "Inventory station"}).waitFor();
assert.equal(await button(maker, "Add an inventory station").count(), 0);
await shot(maker, "setup", {fullPage: true});
await maker.goto("https://checkout.charlesmaus.com/#people");
await button(maker, "Add a person").click();
assert.equal(await maker.getByLabel("User number").inputValue(), "104");
await maker.getByLabel("Name", {exact: true}).fill("Sam Lee");
await maker.getByLabel(/^PIN/).fill("4321");
await shot(maker, "add-person");
await maker.locator("#editor").getByRole("button", {name: "Save"}).click();
await maker.getByText("User number 104").waitFor();

const device = await open(pad);
await device.clock.install();
await device.goto(site + "/?kiosk=" + id + "#" + key);
await button(device, "Start the kiosk").tap();
await button(device, "Inventory").waitFor();
await shot(device, "1-kiosk");
await signIn(device, "104", "1111");
await device.getByText("That user number and PIN don’t match.").waitFor();
await touchable(device, "number pad");
await type(device, "104", "Next");
await shot(device, "2-pin");
await type(device, "4321", "Sign in");
await heading(device, "Hi, Sam Lee");
await touchable(device, "menu");
await shot(device, "3-menu");

// Check out, with a handheld scanner. The iPads are in two places.
await button(device, "Check Out").tap();
await heading(device, "Scan the item, or look it up");
await touchable(device, "scan or look up");
await shot(device, "4-scan-or-look-up");
await scan(device, "0000");
await device.getByText("0000 isn’t in the inventory. Look it up by name instead.").waitFor();
await scan(device, slotCode(slots[0]));
await device.getByText(/That’s the label of/).waitFor();
await scan(device, "0194253000001");
await heading(device, "Who is taking it?");
await type(device, "555", "Choose");
await device.getByText("Nobody has the ID number 555.").waitFor();
for (const digit of "102") await button(device, digit).tap();
await device.getByText("Dana Rivera").waitFor();
await touchable(device, "who");
await shot(device, "5-who");
await button(device, "Choose").tap();
await heading(device, "Where did they get it from?");
await touchable(device, "where from");
await shot(device, "6-where-from");
await button(device, /Slot 1/, false).tap();
await heading(device, "Check out?");
await button(device, "One more").tap();
await touchable(device, "confirm");
await shot(device, "7-confirm", {fullPage: true});
const before = item(ids.ipad).slots[slots[0]];
await button(device, "Check out").tap();
await heading(device, "Checked out");
await shot(device, "8-done");
assert.equal(item(ids.ipad).slots[slots[0]], before - 2);

// Check in, by looking it up. The answer is lost once.
await button(device, "Menu").tap();
await button(device, "Check In").tap();
await button(device, "Look it up").tap();
assert.deepEqual(await device.locator(".station-list strong").allTextContents(), ["iPad"]);
await device.getByLabel("Name or barcode number").fill("ipa");
await shot(device, "9-look-up");
await button(device, /iPad/, false).tap();
await heading(device, "Who is bringing it back?");
await type(device, "104", "Choose");
await device.getByText("Sam Lee doesn’t have this checked out.").waitFor();
await shot(device, "10-who-back");
await type(device, "102", "Choose");
await heading(device, "Where does it go?");
await shot(device, "11-where-to");
await button(device, /Where it came from/, false).tap();
assert.equal(await device.getByLabel("How many").inputValue(), "2");
loseAnswer = true;
await button(device, "Check in").tap();
await device.getByText("The inventory didn’t answer. Try again.").waitFor();
await button(device, "Try again").tap();
await heading(device, "Checked in");
assert.equal(item(ids.ipad).slots[slots[0]], before);

// Inventory Control: add something new by its barcode, move it, and remove it.
await button(device, "Menu").tap();
await button(device, "Inventory Control").tap();
await touchable(device, "inventory control");
await shot(device, "12-inventory-control");
await button(device, "Add an item").tap();
await scan(device, "885909950805");
await heading(device, "What is it?");
await device.getByLabel("Name").fill("Webcam");
await button(device, "Next").tap();
await scan(device, slotCode(slots[1]));
await button(device, "Change the item").tap();
await scan(device, "885909950805");
await device.getByLabel("Name").fill("Webcam");
await button(device, "Next").tap();
await scan(device, slotCode(slots[1]));
await device.getByLabel("How many").fill("3");
await button(device, "Add").tap();
await heading(device, "Added");
const webcam = () => ask("inventory", "inventory-list").items.find(one => one.title === "Webcam");
assert.deepEqual([webcam().slots, webcam().barcodes], [{[slots[1]]: 3}, ["885909950805"]]);
await button(device, "Menu").tap();
await button(device, "Inventory Control").tap();
await button(device, "Move an item").tap();
await scan(device, "885909950805");
await heading(device, "Where is it going?");
assert.equal(await device.locator(".station-list button").filter({hasText: "Shelf A › Slot 2"}).count(), 0);
await button(device, /Workbench/, false).tap();
await button(device, "Move").tap();
await heading(device, "Moved");
await button(device, "Menu").tap();
await button(device, "Inventory Control").tap();
await button(device, "Remove an item").tap();
await scan(device, "885909950805");
await button(device, /Workbench/, false).tap();
await button(device, "Remove").tap();
await heading(device, "Removed");
assert.deepEqual(webcam().slots, {[slots[1]]: 2});
console.log("Passed: every task on the iPad, by scanning and by looking up.");

// The camera opens, and walking away closes it and signs the person out.
await button(device, "Remove another").tap();
await button(device, "Scan the barcode").tap();
await device.getByText("Point the camera at a barcode").waitFor();
await shot(device, "13-camera");
await button(device, "Use the other camera").tap();
await device.waitForFunction(() => document.querySelector("#camera video").classList.contains("is-front"));
await device.clock.fastForward(48000);
await device.getByText("Still there?").waitFor();
assert.equal(await device.locator("#camera").isVisible(), false);
await device.clock.fastForward(20000);
await heading(device, "Tech closet");
assert.equal(await device.getByText("Sam Lee").count(), 0);
await signIn(device, "104", "4321");
await heading(device, "Hi, Sam Lee");
ok(ask("checkout", "checkout-person-delete", {id: ask("checkout", "checkout-list").people.find(one => one.number === "104").id}));
await button(device, "Check Out").tap();
await scan(device, "4006381333931");
await button(device, /^Me/, false).tap();
await button(device, "Check out").tap();
await device.getByText("Your user number was turned off.", {exact: false}).waitFor();
await button(device, "← Start over").tap();
await heading(device, "Tech closet");

// Phones.
const small = await open(phone);
await small.goto(site + "/?kiosk=" + id + "#" + key);
await button(small, "Start the kiosk").tap();
await signIn(small, "101", "2468");
await heading(small, "Hi, Quin");
await touchable(small, "menu on a phone");
await button(small, "Check Out").tap();
await touchable(small, "scan on a phone");
await scan(small, "4006381333931");
await touchable(small, "who on a phone");
await button(small, /^Me/, false).tap();
await touchable(small, "confirm on a phone");
await shot(small, "phone-confirm", {fullPage: true});
await button(small, "Check out").tap();
await heading(small, "Checked out");
await button(small, "Check out another").tap();
await scan(small, "4006381333931");
await small.getByText("Every Cordless drill is checked out.").waitFor();

// What the owner sees.
await maker.reload();
await maker.locator('[data-block="out"]').getByText("Cordless drill").waitFor();
await maker.getByText(/Quin \(101\) has it/).first().waitFor();
await shot(maker, "checkout", {fullPage: true});
await maker.locator("#lend").click();
await maker.getByLabel("What is it?").fill("iPad");
await maker.getByLabel("Taken from").selectOption({index: 1});
await maker.getByText(/Home Inventory changes too/).waitFor();
await shot(maker, "lend");
await button(maker, "Cancel").click();
await maker.goto("https://inventory.charlesmaus.com/");
await maker.getByText("1 checked out").first().waitFor();
await maker.locator('[data-view="history"]').click();
await maker.getByText("Checked out 1 × Cordless drill").waitFor();
await maker.getByText("by Quin", {exact: false}).first().waitFor();
await shot(maker, "history");
assert.deepEqual(errors, []);
await browser.close();
await mf.dispose();
console.log("Passed: the camera, walking away, phones, and what the owner sees in Checkout and Home Inventory.");
