// Drives Checkout and its lines on Today in a browser against the real Apps Script code. The sign-in service is replaced.
// Install document-pages first, then run node auth/checkout-test.mjs. Set SHOTS to a folder for screenshots.
import {createRequire} from "node:module";
import {existsSync} from "node:fs";
import {fileURLToPath} from "node:url";
import assert from "node:assert/strict";
const root = fileURLToPath(new URL("..", import.meta.url));
process.chdir(root);
const require = createRequire(import.meta.url);
const {chromium} = createRequire(root + "document-pages/package.json")("playwright-core");
const {context: backend, records} = require("../verify-sessions.cjs");
const email = "checkout-browser@example.com";
const today = backend.planningDay_();
const shift = count => backend.planningShift_(today, count);
records.set(backend.platformUserKey_(email), JSON.stringify({email, checkoutInvited: true, inventoryInvited: true, calInvited: true, planningInvited: true}));
for (const title of ["Camping tent", "Pressure washer"]) {
  const id = crypto.randomUUID();
  records.set(backend.inventoryPrefix_(email) + id, JSON.stringify({id, title, quantity: 1, revision: "a"}));
}

const folders = {"https://checkout.charlesmaus.com": "checkout-pages", "https://login.charlesmaus.com": "docs"};
const browser = await chromium.launch({headless: true, ...(process.env.CHROME && {executablePath: process.env.CHROME})});
const errors = [];
let offline = false;
async function open(address, options = {}) {
  const context = await browser.newContext({deviceScaleFactor: 2, permissions: ["clipboard-read", "clipboard-write"], ...options});
  context.setDefaultTimeout(10000);
  await context.route("**/*", route => {
    const request = route.request(), url = new URL(request.url());
    const origin = new URL(address).origin;
    const headers = {"Access-Control-Allow-Origin": origin, "Access-Control-Allow-Credentials": "true", "Access-Control-Allow-Headers": "Content-Type"};
    if (request.method() === "OPTIONS") return route.fulfill({status: 204, headers});
    if (url.hostname === "script.google.com") return offline ? route.abort() : route.fulfill({headers, json: backend.doPost({postData: {contents: request.postData()}})});
    if (url.hostname === "signin.charlesmaus.com") {
      const app = origin.includes("login") ? "login" : "checkout";
      const session = url.pathname === "/session" ? backend.newAppSession_(email, app, Date.now() + 3600000, "test") : {};
      return route.fulfill({headers, json: {signedIn: true, ...session, ...(url.pathname === "/access" && backend.platformAppAccess_(email))}});
    }
    const path = folders[url.origin] + (url.pathname === "/" ? "/index.html" : url.pathname);
    return existsSync(path) ? route.fulfill({path}) : route.fulfill({status: 404});
  });
  const page = await context.newPage();
  page.on("pageerror", error => errors.push(error.message));
  page.on("dialog", dialog => dialog.accept());
  await page.goto(address);
  return page;
}
const app = "https://checkout.charlesmaus.com/", hub = "https://login.charlesmaus.com/";
const phone = {viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true};
const shot = async (page, name, options) => { if (process.env.SHOTS) await page.screenshot({path: process.env.SHOTS + "/" + name + ".png", ...options}); };
const fits = async page => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "The page is wider than the screen");
const block = (page, name) => page.locator('[data-block="' + name + '"]');
const lines = async (page, name) => (await block(page, name).locator("li strong").allTextContents());
try {
  let page = await open(app, {viewport: {width: 1280, height: 900}});
  await page.getByText("Nothing is lent out right now.").waitFor();
  assert.equal(await page.locator("#search-field").isVisible(), false);
  const editor = page.locator("#editor");
  const lend = async ({title, who, contact, count, due, day, notes}, {from} = {}) => {
    await (from || page.locator("#lend")).click();
    if (title) await editor.getByLabel("What is it?").fill(title);
    await editor.getByLabel("Who has it?").fill(who);
    await editor.getByLabel("Who has it?").blur();
    if (contact) await editor.getByLabel("Their phone or email").fill(contact);
    if (count) await editor.getByLabel("How many").fill(String(count));
    if (day) await editor.getByLabel("Lent on").fill(day);
    if (due !== undefined) await editor.getByLabel("Due back").fill(due);
    if (notes) await editor.getByLabel("Notes").fill(notes);
  };
  const save = async (name = "Lend it") => {
    await editor.getByRole("button", {name}).click();
    await editor.waitFor({state: "hidden"});
  };
  // Names come from Home Inventory, and new loans are due in two weeks.
  await page.locator("#lend").click();
  assert.deepEqual(await editor.locator("#title-suggestions option").evaluateAll(options => options.map(option => option.value)), ["Camping tent", "Pressure washer"]);
  assert.equal(await editor.getByLabel("Due back").inputValue(), shift(14));
  await editor.getByRole("button", {name: "Cancel"}).click();
  await lend({title: "Cordless drill", who: "Sam", contact: "sam@example.com", day: shift(-20), due: shift(-3), notes: "With both batteries"});
  await save();
  await lend({title: "Camping tent", who: "Alex", contact: "(801) 555-0100", day: shift(-5), due: shift(2)});
  await save();
  await block(page, "things").getByRole("button", {name: "Add a thing"}).click();
  await editor.getByLabel("Name").fill("Folding chair");
  await editor.getByLabel("How many do you have?").fill("8");
  await save("Save");
  // Lending from the list, where the phone number of someone known is filled in.
  await lend({who: "Alex", count: 6, due: shift(9)}, {from: page.getByRole("button", {name: "Lend Folding chair"})});
  assert.equal(await editor.getByLabel("Their phone or email").inputValue(), "(801) 555-0100");
  await editor.getByText("8 of 8 can be lent.").waitFor();
  await save();
  await lend({title: "Board game", who: "Kim", due: ""});
  await save();
  assert.deepEqual(await lines(page, "out"), ["Cordless drill", "Camping tent", "Folding chair × 6", "Board game"]);
  await page.getByText("3 days late").waitFor();
  await page.getByText("2 of 8 here").waitFor();
  assert.equal(await page.getByRole("button", {name: "Lend Cordless drill"}).isDisabled(), true);
  // The same name in other letters is the same thing, so it can't be lent twice.
  await lend({title: "cordless DRILL", who: "Pat"});
  await editor.getByText("Cordless drill is already lent out.").waitFor();
  await editor.getByRole("button", {name: "Lend it"}).click();
  await page.locator("#editor-status").getByText("already lent out").waitFor();
  await editor.getByRole("button", {name: "Cancel"}).click();
  // Part of a group comes back.
  await page.getByRole("button", {name: "Mark Folding chair from Alex as returned"}).click();
  await editor.getByLabel("How many of the 6").fill("4");
  await save("Save");
  assert.deepEqual(await lines(page, "returned"), ["Folding chair × 4"]);
  await page.getByText("6 of 8 here").waitFor();
  // Returned, undone, then returned.
  const drill = page.getByRole("button", {name: "Mark Cordless drill from Sam as returned"});
  await drill.click();
  await page.getByText("Cordless drill is back.").waitFor();
  assert.equal(await drill.count(), 0);
  await page.getByRole("button", {name: "Undo"}).click();
  await page.getByText("is lent out again").waitFor();
  assert.equal(await drill.count(), 1);
  // On a computer, a phone number can't be texted, so the words are copied.
  await page.getByRole("button", {name: "Remind Alex about Camping tent"}).click();
  await page.getByText("Reminder copied").waitFor();
  assert.match(await page.evaluate(() => navigator.clipboard.readText()), /^Hi Alex, a reminder that you have my Camping tent\. It’s due back /);
  await page.locator("#search").fill("alex");
  assert.deepEqual(await lines(page, "out"), ["Camping tent", "Folding chair × 2"]);
  await page.locator("#search").fill("");
  await page.locator("#feedback").evaluate(node => node.textContent = "");
  await page.locator(".site-confetti").waitFor({state: "detached"});
  await fits(page);
  await shot(page, "computer");
  // Nothing is lost while offline.
  offline = true;
  await drill.click();
  await page.locator("#feedback").filter({hasNotText: "Saving"}).filter({hasText: /./}).waitFor();
  assert.equal(await drill.count(), 1);
  offline = false;

  page = await open(app, phone);
  await page.getByText("3 days late").waitFor();
  await fits(page);
  await shot(page, "phone", {fullPage: true});
  await page.locator("#lend").click();
  await fits(page);
  await shot(page, "phone-lend");

  page = await open(hub + "#today", {viewport: {width: 1280, height: 1000}});
  const loans = page.locator("#everyday-today li");
  await loans.filter({hasText: "Cordless drill"}).waitFor();
  assert.deepEqual(await loans.locator("a").allTextContents(), ["Cordless drill", "Camping tent"]);
  assert.match(await loans.first().textContent(), /Sam · Late, was due back/);
  await shot(page, "today");
  const address = await loans.locator("a").first().getAttribute("href");
  page = await open(address, {viewport: {width: 1280, height: 900}, colorScheme: "dark"});
  await page.locator("li.highlight").filter({hasText: "Cordless drill"}).waitFor();
  await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
  await shot(page, "dark");
  await page.getByRole("button", {name: "Edit Cordless drill"}).click();
  await page.locator("#editor").getByRole("button", {name: "Delete"}).click();
  await page.locator("#editor").waitFor({state: "hidden"});
  assert.ok(!(await lines(page, "things")).includes("Cordless drill"));
  assert.deepEqual(errors, []);
  console.log("Passed: Checkout lending, counts, returns, undo, reminders, search, phone layout and Today.");
} finally {
  await browser.close();
}
