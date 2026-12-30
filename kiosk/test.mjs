// Runs the real Worker, Apps Script code and pages together, with the real Forms app inside a kiosk. Only Google is replaced.
// Run npm ci in kiosk, then npm test. Set CHROME to a browser path if Playwright's own isn't installed,
// and SHOTS to a folder to save pictures of each page.
import {Miniflare, Response as MfResponse} from "miniflare";
import {createRequire} from "node:module";
import {readFileSync} from "node:fs";
import {extname} from "node:path";
import {fileURLToPath} from "node:url";
import assert from "node:assert/strict";
import {foldName} from "./model.js";
process.chdir(fileURLToPath(new URL("..", import.meta.url)));
const require = createRequire(import.meta.url);
const {context, records} = require("../verify-sessions.cjs");
let playwright;
try { playwright = require("playwright"); } catch { playwright = createRequire(process.cwd() + "/document-pages/package.json")("playwright-core"); }

const site = "https://kiosk.charlesmaus.com", api = "https://kiosk-api.charlesmaus.com/";
const formsSite = "https://forms.charlesmaus.com", formsApi = "https://forms-api.charlesmaus.com/";
let backend = true;
const serve = (folder, origin, classes) => new Miniflare({modules: true, modulesRules: [{type: "ESModule", include: ["**/*.js"]}], rootPath: folder, scriptPath: "worker.js",
  compatibilityDate: "2026-01-01", bindings: {SITE: origin, SESSION_API: "https://script.google.com/macros/s/test/exec"},
  durableObjects: Object.fromEntries(Object.entries(classes).map(([name, className]) => [name, {className, useSQLite: true}])),
  async outboundService(request) {
    if (!backend) return new MfResponse("down", {status: 503});
    return MfResponse.json(context.doPost({postData: {contents: await request.text()}}));
  }});
const mf = serve("kiosk", site, {KIOSKS: "Kiosk", LIBRARIES: "Library"});
const forms = serve("forms", formsSite, {FORMS: "Form", LIBRARIES: "Library"});

const change = (email, values) => {
  const key = context.platformUserKey_(email);
  records.set(key, JSON.stringify({email, ...JSON.parse(records.get(key) || "{}"), ...values}));
};
const owner = "desk-owner@example.com", other = "desk-other@example.com";
for (const email of [owner, other]) change(email, {kioskInvited: true, formsInvited: true, checklistInvited: true});
const token = (email, app = "kiosk") => context.newAppSession_(email, app, Date.now() + 3600000, "browser").token;
const tokens = {[owner]: token(owner), [other]: token(other)};
const send = async (server, url, origin, body) => (await server.dispatchFetch(url, {method: "POST",
  headers: {Origin: origin, "Content-Type": "application/json"}, body: JSON.stringify({phone: false, ...body})})).json();
const call = (action, value, email) => send(mf, api, site, {action, value, token: tokens[email]});
const uuid = () => crypto.randomUUID();

// ---- The service ----
assert.equal(foldName("  José  O’Neil-Díaz "), foldName("jose o'neil diaz"));
assert.notEqual(foldName("李雷"), foldName("韩梅梅"));
assert.equal(foldName("🙂"), "🙂");
const id = uuid();
const desk = {id: "aaaaaaaa", kind: "desk", out: true, thanks: "Take a seat.", questions: [
  {id: "bbbbbbbb", label: "Reason", kind: "choice", required: true, options: ["Meeting", "Delivery"]},
  {id: "cccccccc", label: "Email", kind: "email", required: false},
  {id: "dddddddd", label: "I agree to the rules", kind: "agree", required: true, text: "Wear your badge."}]};
const plan = {title: "Lobby", welcome: "Hello", color: "blue", idle: 60, keep: 30, pin: "2468", pages: [desk, {id: "eeeeeeee", kind: "notice", name: "Wi-Fi", text: "Guest / welcome"}]};
assert.equal((await mf.dispatchFetch(api, {method: "POST", headers: {Origin: "https://example.com"}, body: "{}"})).status, 403);
assert.match((await call("list")).error, /Sign in/);
let saved = await call("save", {id, revision: null, kiosk: plan}, owner);
const {key} = saved;
for (const action of ["get", "visits", "out", "remove", "clear", "key-reset", "delete"]) assert.match((await call(action, {id, visit: 1}, other)).error, /available/, action);
assert.match((await call("save", {id, revision: saved.revision, kiosk: plan}, other)).error, /available/);
assert.match((await call("save", {id, revision: null, kiosk: plan}, owner)).error, /changed somewhere else/);
const link = (kind, url) => ({...plan, pages: [{id: "ffffffff", kind, name: "Page", url}]});
for (const bad of [null, {...plan, title: " "}, {...plan, pin: "12"}, {...plan, pin: "abcd"}, {...plan, pages: []}, {...plan, pages: [desk, {...desk, id: "gggggggg"}]},
  {...plan, pages: [desk, {...plan.pages[1], id: desk.id}]}, {...plan, pages: [null]}, {...plan, pages: [{id: "ffffffff", kind: "constructor", name: "x", url: "x"}]},
  link("form", "https://example.com/?form=" + uuid()), link("form", "javascript:alert(1)"), link("site", "https://pages.charlesmaus.com.example.com/a"), link("site", "https://pages.charlesmaus.com/"), link("site", "http://pages.charlesmaus.com/a"),
  {...plan, pages: [{...desk, questions: [{...desk.questions[0], options: ["One"]}]}]}]) {
  assert.ok((await call("save", {id: uuid(), revision: null, kiosk: bad}, owner)).error, JSON.stringify(bad));
}
const read = await call("read", {id, key});
assert.doesNotMatch(JSON.stringify(read), /2468|pin|owner|@/, "the device never gets the PIN");
assert.deepEqual(await call("read", {id, key, rev: read.rev}), {rev: read.rev});
for (const action of ["read", "sign-in", "sign-out", "staff", "staff-out"]) assert.equal((await call(action, {id, key: uuid(), pin: "2468", name: "A"})).shut, true, action);
const good = {bbbbbbbb: "Meeting", dddddddd: true};
const enter = (name, answers = good, more) => call("sign-in", {id, key, request: uuid(), name, answers, ...more});
assert.match((await enter("")).error, /name/);
for (const [answers, message] of [[{dddddddd: true}, /Reason/], [{...good, bbbbbbbb: "Party"}, /choices changed/], [{bbbbbbbb: "Meeting"}, /agree/], [{...good, dddddddd: "yes"}, /agree/], [{...good, cccccccc: "nope"}, /email/], [null, /Reason/]]) {
  assert.match((await enter("Ana", answers)).error, message);
}
const request = uuid();
await Promise.all([1, 2].map(() => call("sign-in", {id, key, request, name: "José O’Neil", answers: good})));
let seen = await call("visits", {id}, owner);
assert.equal(seen.visits.length, 1, "sending twice counts once");
assert.deepEqual(seen.visits[0].answers, [["Reason", "Meeting"], ["I agree to the rules", "Yes"]]);
const nobody = await call("sign-out", {id, key, name: "Jose"});
assert.match(nobody.error, /isn’t signed in/);
assert.doesNotMatch(JSON.stringify(nobody), /Neil/, "part of a name shows nobody");
assert.equal((await call("sign-out", {id, key, name: "jose o'neil"})).name, "José O’Neil");
assert.match((await call("sign-out", {id, key, name: "jose o'neil"})).error, /isn’t signed in/);
await enter("Sam Lee");
await enter("sam lee");
const twins = (await call("sign-out", {id, key, name: "Sam Lee"})).choose;
assert.equal(twins.length, 2);
assert.equal((await call("sign-out", {id, key, name: "Sam Lee", visit: twins[1].id})).name, "sam lee");
// A sign-in that waited for a connection keeps its time, and isn't refused when the questions changed meanwhile.
const hour = Date.now() - 3600000, day = Date.now() - 20 * 3600000;
assert.equal((await enter("Late Visitor", {bbbbbbbb: "Gone choice"}, {at: hour})).error, undefined);
assert.equal((await enter("Yesterday", {}, {at: day})).error, undefined);
assert.equal((await enter("Future", good, {at: Date.now() + 9e8})).error, undefined);
seen = await call("visits", {id}, owner);
assert.equal(seen.visits.find(visit => visit.name === "Late Visitor").at, hour);
assert.ok(seen.visits.every(visit => visit.at <= Date.now()));
assert.equal(seen.present.includes(seen.visits.find(visit => visit.name === "Yesterday").id), false, "someone who forgot to sign out isn't here the next day");
assert.equal(seen.here, 3);
console.log("Passed: owner-only kiosks, allowed links, answers, signing out by name, and late sign-ins.");

const pin = value => call("staff", {id, key, pin: value});
assert.equal((await pin("2468")).here.length, 3);
assert.equal((await call("staff-out", {id, key, pin: "2468", visit: twins[0].id})).here.length, 2);
for (let count = 0; count < 5; count++) assert.match((await pin("0000")).error, /isn’t the PIN/);
assert.match((await pin("2468")).error, /Too many/, "guessing the PIN stops after five tries");
await call("remove", {id, visit: seen.visits.at(-1).id}, owner);
assert.equal((await call("visits", {id}, owner)).visits.length, seen.visits.length - 1);
const reset = await call("key-reset", {id}, owner);
assert.equal((await call("read", {id, key})).shut, true);
assert.equal((await call("read", {id, key: reset.key})).kiosk.title, "Lobby");
await call("clear", {id}, owner);
assert.equal((await call("visits", {id}, owner)).visits.length, 0);
console.log("Passed: the staff PIN and its limit, a new link, and erasing visits.");

// ---- The pages ----
const formId = uuid();
let form = await send(forms, formsApi, formsSite, {action: "save", token: token(owner, "forms"), value: {id: formId, revision: null, open: true,
  form: {kind: "survey", title: "How was your visit?", once: true, questions: [{id: "aaaaaaaa", type: "short", title: "Tell us", required: true}]}}});
assert.equal(form.error, undefined);
const types = {".html": "text/html", ".js": "text/javascript", ".css": "text/css"};
const errors = [];
const browser = await playwright.chromium.launch(process.env.CHROME ? {executablePath: process.env.CHROME} : {});
async function open(options, email) {
  const page = await browser.newPage({viewport: {width: 1280, height: 900}, deviceScaleFactor: 2, reducedMotion: "reduce", timezoneId: "America/Denver", ...options});
  page.setDefaultTimeout(10000);
  page.offline = false;
  page.on("pageerror", error => errors.push(error.message));
  page.on("dialog", dialog => dialog.accept());
  await page.route("**/*", async route => {
    const request = route.request(), url = new URL(request.url());
    const origin = request.headers().origin;
    const cors = {"Access-Control-Allow-Origin": origin || site, "Access-Control-Allow-Credentials": "true", "Access-Control-Allow-Headers": "content-type", "Access-Control-Allow-Methods": "POST,GET"};
    const folder = {[site]: "kiosk-pages", [formsSite]: "forms-pages"}[url.origin];
    if (folder) {
      const path = url.pathname === "/" ? "/index.html" : url.pathname;
      return route.fulfill({contentType: types[extname(path)], body: readFileSync(folder + path)});
    }
    if (page.offline) return route.abort();
    if (request.method() === "OPTIONS") return route.fulfill({status: 204, headers: cors});
    for (const [address, server] of [[api, mf], [formsApi, forms]]) {
      if (url.href === address) return route.fulfill({headers: cors, contentType: "application/json", body: await (await server.dispatchFetch(address, {method: "POST", headers: {Origin: origin}, body: request.postData()})).text()});
    }
    if (url.hostname === "pages.charlesmaus.com") return route.fulfill({contentType: "text/html", headers: {"Content-Security-Policy": "frame-ancestors " + site}, body: '<h1>About our school</h1><a href="https://example.com/">Elsewhere</a>'});
    if (url.hostname === "script.google.com") return route.fulfill({headers: cors, json: context.doPost({postData: {contents: request.postData()}})});
    if (url.hostname === "signin.charlesmaus.com") {
      return route.fulfill({headers: cors, json: !email ? {signedIn: false} : url.pathname === "/session" ? {signedIn: true, email, token: token(email)} : {signedIn: true}});
    }
    if (url.hostname === "example.com") errors.push("a kiosk opened another website");
    return route.fulfill({status: 404, headers: cors, body: ""});
  });
  return page;
}
const shot = async (page, name, options) => { if (process.env.SHOTS) await page.screenshot({path: process.env.SHOTS + "/" + name + ".png", ...options}); };
const phone = {viewport: {width: 390, height: 844}, hasTouch: true, isMobile: true};
const pad = {viewport: {width: 1080, height: 810}, hasTouch: true, isMobile: true};
const fits = async (page, name) => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), name + " is wider than the screen");

const maker = await open({acceptDownloads: true}, owner);
await maker.goto(site);
await maker.getByRole("link", {name: "Lobby"}).waitFor();
await maker.waitForFunction(() => document.querySelector('[data-app-link="kiosk"][aria-current]'));
await maker.getByRole("button", {name: "New kiosk"}).click();
await maker.getByLabel("Name", {exact: true}).fill("Riverside School");
await maker.getByLabel("Welcome message (optional)").fill("Welcome! Please sign in at the front desk.");
await maker.getByRole("radio", {name: "Purple"}).check();
await maker.getByRole("textbox", {name: "Words for question 1"}).waitFor();
await maker.getByRole("button", {name: "Add a question"}).click();
await maker.keyboard.type("Why are you here?");
await maker.getByRole("combobox", {name: "Kind of question 2"}).selectOption("choice");
await maker.getByLabel("Choices").fill("Meeting\nVolunteering\nPicking up a student\nDelivery");
await maker.getByLabel("They have to answer").nth(1).check();
await maker.getByRole("button", {name: "Add a question"}).click();
await maker.keyboard.type("I agree to the visitor rules");
await maker.getByRole("combobox", {name: "Kind of question 3"}).selectOption("agree");
await maker.getByLabel("What they agree to (optional)").fill("Wear your badge where people can see it.\nStay with the person you’re visiting.\nSign out before you leave.");
await maker.getByLabel("They have to agree to sign in").check();
await maker.getByRole("button", {name: "Add a notice"}).click();
await maker.keyboard.type("Wi-Fi");
await maker.getByLabel("Words on the page").fill("Network: Riverside Guest\nPassword: ask at the desk");
await maker.getByRole("button", {name: "Add a form"}).click();
await maker.keyboard.type("Give feedback");
await maker.getByLabel("Link").fill("https://example.com/form");
await maker.getByRole("button", {name: "Save changes"}).click();
await maker.getByText(/Check the link for “Give feedback”/).waitFor();
await maker.getByLabel("Link").fill(formsSite + "/?form=" + formId);
await maker.getByRole("button", {name: "Add a page from Sites"}).click();
await maker.keyboard.type("About us");
await maker.getByLabel("Link").nth(1).fill("https://pages.charlesmaus.com/riverside");
await maker.getByRole("button", {name: "Move up page 4"}).click();
await maker.getByLabel("Staff PIN").fill("1357");
await maker.getByRole("button", {name: "Save changes"}).click();
await maker.getByText("Saved.", {exact: true}).waitFor();
await shot(maker, "setup", {fullPage: true});
await maker.getByRole("tab", {name: "iPad"}).click();
await maker.locator(".desk-qr svg").waitFor();
await shot(maker, "ipad-tab", {fullPage: true});
const address = await maker.getByRole("link", {name: "Try it here"}).getAttribute("href");

const device = await open(pad);
await device.clock.install();
await device.goto(address);
await device.getByText("Get the iPad ready").waitFor();
await shot(device, "device-start");
await device.getByRole("button", {name: "Start the kiosk"}).click();
await device.getByRole("heading", {name: "Riverside School"}).waitFor();
assert.equal(new URL(device.url()).hash, "", "the key leaves the address bar");
assert.equal(await device.locator(".site-header").isVisible(), false);
await fits(device, "welcome");
await shot(device, "device-home");
assert.deepEqual(await device.locator(".device-tile").allTextContents(), ["Sign in", "Sign out", "Wi-Fi", "About us", "Give feedback"]);
// The back button stays on the kiosk.
await device.goBack();
await device.getByRole("heading", {name: "Riverside School"}).waitFor();

await device.getByRole("button", {name: "Sign in"}).click();
assert.equal(await device.getByLabel("Your name").getAttribute("autocomplete"), "off");
await device.getByLabel("Your name").fill("Dana Rivera");
await device.getByLabel(/Who are you here to see/).fill("Mr. Park");
await device.getByRole("radio", {name: "Volunteering"}).check();
await device.getByRole("checkbox", {name: "I agree"}).check();
await fits(device, "sign-in");
await shot(device, "device-sign-in", {fullPage: true});
await device.locator("form .device-large").click();
await device.getByRole("heading", {name: "Thanks, Dana Rivera"}).waitFor();
await shot(device, "device-thanks");
await device.clock.fastForward(7000);
await device.getByRole("heading", {name: "Riverside School"}).waitFor();

// Someone walks away in the middle. The next person finds nothing of theirs.
await device.getByRole("button", {name: "Sign in"}).click();
await device.getByLabel("Your name").fill("Private Person");
await device.clock.fastForward(48000);
await device.getByText("Still there?").waitFor();
await shot(device, "device-ask");
await device.getByRole("button", {name: "I’m still here"}).click();
assert.equal(await device.getByLabel("Your name").inputValue(), "Private Person");
await device.clock.fastForward(62000);
await device.getByRole("heading", {name: "Riverside School"}).waitFor();
await device.getByRole("button", {name: "Sign in"}).click();
assert.equal(await device.getByLabel("Your name").inputValue(), "");
await device.getByRole("button", {name: "Start over"}).click();
assert.equal(await device.getByText("Private Person").count(), 0);

// A form inside the kiosk, for two visitors in a row, although it takes one answer from each person.
for (const words of ["Lovely", "Very friendly"]) {
  await device.getByRole("button", {name: "Give feedback"}).click();
  const frame = device.frameLocator("iframe");
  await frame.getByLabel(/Tell us/).fill(words);
  await shot(device, "device-form");
  await frame.getByRole("button", {name: "Send answers"}).click();
  await frame.getByRole("heading", {name: "Your answers were sent"}).waitFor();
  await device.waitForTimeout(100);
  await device.clock.fastForward(13000);
  await device.getByRole("heading", {name: "Riverside School"}).waitFor();
}
form = await send(forms, formsApi, formsSite, {action: "get", token: token(owner, "forms"), value: {id: formId}});
assert.match(JSON.stringify(form), /"(?:count|answers)":2/);
await device.getByRole("button", {name: "About us"}).click();
await device.frameLocator("iframe").getByRole("heading", {name: "About our school"}).waitFor();
await device.frameLocator("iframe").getByRole("link", {name: "Elsewhere"}).click();
await device.waitForTimeout(300);
await device.getByRole("button", {name: "Start over"}).click();
await device.getByRole("button", {name: "Wi-Fi"}).click();
await device.getByText("Network: Riverside Guest").waitFor();
await device.getByRole("button", {name: "Start over"}).click();

// Without a connection, sign-ins wait on the device.
device.offline = true;
await device.getByRole("button", {name: "Sign in"}).click();
await device.getByLabel("Your name").fill("Eli Park");
await device.getByRole("radio", {name: "Meeting"}).check();
await device.getByRole("checkbox", {name: "I agree"}).check();
await device.locator("form .device-large").click();
await device.getByRole("heading", {name: "Thanks, Eli Park"}).waitFor();
await device.getByRole("button", {name: "Done"}).click();
await device.getByText("No connection. Sign-ins are kept here").waitFor();
device.offline = false;
await device.evaluate(() => dispatchEvent(new Event("online")));
await device.waitForFunction(() => !document.querySelector(".device-offline").textContent);
assert.equal(await device.evaluate(() => Object.values(localStorage).some(value => value.includes("Eli"))), false, "nothing stays on the device after it was sent");
await device.getByRole("button", {name: "Sign out"}).click();
await device.getByLabel(/Your name/).fill("eli");
await device.locator("form .device-large").click();
await device.getByText("That name isn’t signed in").waitFor();
await device.getByLabel(/Your name/).fill("eli park");
await device.locator("form .device-large").click();
await device.getByRole("heading", {name: "Goodbye, Eli Park"}).waitFor();
await device.getByRole("button", {name: "Done"}).click();
console.log("Passed: signing in and out on the iPad, walking away, forms and pages inside the kiosk, and no connection.");

// ---- Changes from the owner ----
await maker.getByRole("tab", {name: "Visitors"}).click();
await maker.getByText("Dana Rivera").waitFor();
await shot(maker, "visitors", {fullPage: true});
const visitor = await call("get", {id: new URL(address).searchParams.get("kiosk")}, owner);
await call("sign-in", {id: visitor.id, key: visitor.key, request: uuid(), name: "=HYPERLINK(1)", at: Date.now()});
await maker.getByRole("button", {name: "Refresh"}).click();
await maker.getByText("=HYPERLINK(1)").waitFor();
const [file] = await Promise.all([maker.waitForEvent("download"), maker.getByRole("button", {name: "Download list"}).click()]);
assert.equal(file.suggestedFilename(), "Riverside School visitors.csv");
const csv = readFileSync(await file.path(), "utf8");
assert.match(csv, /"'=HYPERLINK\(1\)"/);
assert.match(csv, /"Dana Rivera","[^"]+","","Mr\. Park","Volunteering","Yes"/);
await maker.getByRole("button", {name: "Sign out =HYPERLINK(1)"}).click();
await maker.getByText("=HYPERLINK(1) is signed out.").waitFor();
await maker.getByLabel("Find a visitor").fill("volunt");
assert.equal(await maker.locator("#visit-list > li").count(), 1);
await maker.getByRole("tab", {name: "Set up"}).click();
await maker.getByLabel("Welcome message (optional)").fill("The office is closed today.");
await maker.getByRole("button", {name: "Save changes"}).click();
await maker.getByText(/changes within a minute/).waitFor();
await device.clock.fastForward(61000);
await device.getByText("The office is closed today.").waitFor();

// ---- Staff ----
await device.getByRole("button", {name: "Staff"}).click();
const type = async digits => { for (const digit of digits) await device.getByRole("button", {name: digit, exact: true}).click(); await device.getByRole("button", {name: "Enter"}).click(); };
await type("9999");
await device.getByText("That isn’t the PIN.").waitFor();
await shot(device, "device-pin");
await type("1357");
await device.getByRole("heading", {name: "Here now"}).waitFor();
await shot(device, "device-staff");
await device.getByRole("button", {name: "Sign out Dana Rivera"}).click();
await device.getByText("Dana Rivera is signed out.").waitFor();
// A reload, such as after a power cut, goes straight back to the kiosk.
await device.reload();
await device.getByRole("heading", {name: "Riverside School"}).waitFor();
await device.getByRole("button", {name: "Staff"}).click();
await type("1357");
await device.getByRole("button", {name: "Close the kiosk"}).click();
await device.getByRole("heading", {name: "This kiosk is closed"}).waitFor();
await device.reload();
await device.getByRole("heading", {name: "This kiosk isn’t open"}).waitFor();

// Phones, and dark mode for the owner.
const small = await open(phone);
await small.goto(address);
await small.getByRole("button", {name: "Start the kiosk"}).click();
await small.getByRole("heading", {name: "Riverside School"}).waitFor();
await fits(small, "welcome on a phone");
await shot(small, "device-home-phone");
await small.getByRole("button", {name: "Sign in"}).click();
await fits(small, "sign-in on a phone");
await shot(small, "device-sign-in-phone", {fullPage: true});
records.set("theme." + context.emailDigest_(owner), "dark");
const pocket = await open(phone, owner);
await pocket.goto(site);
await pocket.getByRole("link", {name: "Riverside School"}).waitFor();
await fits(pocket, "kiosks");
await shot(pocket, "kiosks-phone");
for (const tab of ["pages", "visitors", "device"]) {
  await pocket.goto(site + "/?open=" + visitor.id + "&tab=" + tab);
  await pocket.locator("#panel .card").first().waitFor();
  await pocket.waitForFunction(() => document.documentElement.dataset.theme === "dark");
  await fits(pocket, tab);
  assert.doesNotMatch(await pocket.locator("#panel").innerText(), /\b(false|undefined|null)\b/);
  await shot(pocket, tab + "-phone", {fullPage: true});
}
await maker.getByRole("button", {name: "Delete", exact: true}).click();
await maker.getByRole("dialog").getByRole("button", {name: "Delete"}).click();
await maker.getByRole("link", {name: "Lobby"}).waitFor();
assert.equal(await maker.getByRole("link", {name: "Riverside School"}).count(), 0);
await small.clock.install();
await small.reload();
await small.getByRole("heading", {name: "This kiosk isn’t available"}).waitFor();
assert.deepEqual(errors, []);

// Taking Kiosk away from the owner stops the iPad. Losing touch with Apps Script doesn't.
const fresh = () => { tokens[owner] = token(owner); return call("list", {}, owner); };
await fresh();
change(owner, {kioskInvited: false});
assert.match((await call("read", {id, key: reset.key})).error, /right now/);
change(owner, {kioskInvited: true});
assert.ok((await fresh()).kiosks.length);
backend = false;
assert.equal((await call("read", {id, key: reset.key})).kiosk.title, "Lobby");
await browser.close();
await Promise.all([mf.dispose(), forms.dispose()]);
console.log("Passed: the visitor list, changes from the owner, the staff page, phones, deleting, and turning Kiosk off.");
