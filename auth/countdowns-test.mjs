// Drives Countdowns and its card on Today in a browser against the real Apps Script code. The sign-in service is replaced.
// Install document-pages first, then run node auth/countdowns-test.mjs. Set SHOTS to a folder for screenshots.
import {createRequire} from "node:module";
import {existsSync} from "node:fs";
import {fileURLToPath} from "node:url";
import assert from "node:assert/strict";
const root = fileURLToPath(new URL("..", import.meta.url));
process.chdir(root);
const require = createRequire(import.meta.url);
const {chromium} = createRequire(root + "document-pages/package.json")("playwright-core");
const {context: backend, records} = require("../verify-sessions.cjs");
const email = "countdowns-browser@example.com";
const today = backend.planningDay_();
const shift = count => backend.planningShift_(today, count);
records.set(backend.platformUserKey_(email), JSON.stringify({email, countdownsInvited: true, checklistInvited: true, calInvited: true, planningInvited: true}));
const task = {id: crypto.randomUUID(), title: "History essay", due: shift(12), done: false};
records.set(backend.checklistKey_(email), JSON.stringify([task, {id: crypto.randomUUID(), title: "Return library books", due: shift(-2), done: false}]));

const folders = {"https://countdowns.charlesmaus.com": "countdowns-pages", "https://login.charlesmaus.com": "docs"};
const browser = await chromium.launch({headless: true, ...(process.env.CHROME && {executablePath: process.env.CHROME})});
const errors = [];
let offline = false;
async function open(address, options = {}) {
  const context = await browser.newContext({deviceScaleFactor: 2, ...options});
  context.setDefaultTimeout(10000);
  await context.route("**/*", route => {
    const request = route.request(), url = new URL(request.url());
    const origin = new URL(address).origin;
    const headers = {"Access-Control-Allow-Origin": origin, "Access-Control-Allow-Credentials": "true", "Access-Control-Allow-Headers": "Content-Type"};
    if (request.method() === "OPTIONS") return route.fulfill({status: 204, headers});
    if (url.hostname === "script.google.com") return offline ? route.abort() : route.fulfill({headers, json: backend.doPost({postData: {contents: request.postData()}})});
    if (url.hostname === "signin.charlesmaus.com") {
      const app = origin.includes("login") ? "login" : "countdowns";
      const session = url.pathname === "/session" ? backend.newAppSession_(email, app, Date.now() + 3600000, "test") : {};
      return route.fulfill({headers, json: {signedIn: true, ...session, ...(url.pathname === "/access" && backend.platformAppAccess_(email))}});
    }
    const path = folders[url.origin] + (url.pathname === "/" ? "/index.html" : url.pathname);
    return existsSync(path) ? route.fulfill({path}) : route.fulfill({status: 404});
  });
  const page = await context.newPage();
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(address);
  return page;
}
const app = "https://countdowns.charlesmaus.com/", hub = "https://login.charlesmaus.com/";
const phone = {viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true};
const shot = async (page, name, options) => { if (process.env.SHOTS) await page.screenshot({path: process.env.SHOTS + "/" + name + ".png", ...options}); };
const fits = async page => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "The page is wider than the screen");
const saved = () => backend.countdownsRequest_({email}, "countdowns-list");
try {
  let page = await open(app, {viewport: {width: 1280, height: 900}});
  await page.getByText("Nothing to count down to yet").waitFor();
  const tiles = page.locator("#coming > li");
  const add = async (kind, name, fill, lead) => {
    await page.getByRole("button", {name: "Add countdown"}).click();
    await page.getByLabel("Type").selectOption(kind);
    await page.getByLabel("Name").fill(name);
    await fill();
    if (lead) await page.getByLabel("Show on Today").selectOption(lead);
    await page.locator("#editor").getByRole("button", {name: "Save"}).click();
  };
  const monthDay = (day, year = "") => async () => {
    await page.getByLabel("Month").selectOption(String(Number(day.slice(5, 7))));
    await page.getByLabel("Day", {exact: true}).fill(String(Number(day.slice(8))));
    await page.locator("[name=year]").fill(year);
  };
  await add("birthday", "Sam’s birthday", monthDay("2027-02-30", "2014"));
  await page.getByText("doesn’t have that day").waitFor();
  const soon = shift(9);
  await monthDay(soon, String(Number(soon.slice(0, 4)) - 13))();
  await shot(page, "add");
  await page.locator("#editor").getByRole("button", {name: "Save"}).click();
  await tiles.getByText("Turning 13").waitFor();
  assert.equal(await tiles.first().locator(".countdowns-days").textContent(), "9 days");
  // A birthday without a year has no age, and keeps its month and day when edited.
  await add("birthday", "Grandma’s birthday", monthDay(shift(200)));
  await page.getByRole("button", {name: "Edit Grandma’s birthday"}).click();
  assert.equal(await page.locator("[name=year]").inputValue(), "");
  assert.equal(await page.getByLabel("Day", {exact: true}).inputValue(), String(Number(shift(200).slice(8))));
  await page.locator("#editor").getByRole("button", {name: "Cancel"}).click();
  await add("trip", "Beach trip", () => page.locator("#editor-day input").fill(shift(75)), "366");
  await add("other", "Recital", () => page.locator("#editor-day input").fill(today));
  await add("other", "Old concert", () => page.locator("#editor-day input").fill(shift(-3)));
  await page.locator("#past").getByText("3 days ago").waitFor();
  assert.equal(await tiles.first().locator(".countdowns-days").textContent(), "Today");
  assert.equal(await tiles.count(), 4);
  // A lost connection keeps the form open, and trying again adds it once.
  offline = true;
  await add("due", "Library card", () => page.locator("#editor-day input").fill(shift(1)));
  await page.locator("#editor-status:not(:empty)").waitFor();
  offline = false;
  await page.locator("#editor").getByRole("button", {name: "Save"}).click();
  await tiles.getByText("Library card").waitFor();
  assert.equal(saved().items.filter(item => item.title === "Library card").length, 1);
  assert.equal(await tiles.nth(1).locator(".countdowns-days").textContent(), "1 day");
  // Holidays.
  await page.getByRole("button", {name: "Holidays"}).click();
  assert.equal(await page.locator("#holiday-list li").count(), 30);
  await page.getByRole("checkbox", {name: /^New Year’s Day/}).check();
  await page.getByRole("checkbox", {name: /^Valentine’s Day/}).check();
  await page.getByRole("checkbox", {name: /^Easter/}).check();
  await shot(page, "holidays");
  await page.locator("#holidays").getByRole("button", {name: "Save"}).click();
  await tiles.getByText("Easter").waitFor();
  await page.getByRole("button", {name: "Edit Easter"}).click();
  await page.getByLabel("Show on Today").selectOption("-1");
  await page.locator("#editor").getByRole("button", {name: "Save"}).click();
  await tiles.getByText("Not on Today").waitFor();
  await page.getByRole("button", {name: "Edit Valentine’s Day"}).click();
  await page.locator("#editor").getByRole("button", {name: "Stop"}).click();
  await tiles.getByText("Valentine’s Day").waitFor({state: "detached"});
  assert.deepEqual({...saved().holidays}, {newyear: 30, easter: -1});
  // Due dates.
  await page.locator("#due").getByText("Overdue").waitFor();
  assert.equal(await page.getByRole("button", {name: "Count down to Return library books"}).count(), 0);
  await page.getByRole("button", {name: "Count down to History essay"}).click();
  await tiles.getByText("History essay").waitFor();
  await page.getByRole("button", {name: "Stop counting down to History essay"}).waitFor();
  page.on("dialog", dialog => dialog.accept());
  await page.getByRole("button", {name: "Edit Grandma’s birthday"}).click();
  await page.locator("#editor").getByRole("button", {name: "Delete"}).click();
  await tiles.getByText("Grandma’s birthday").waitFor({state: "detached"});
  await page.getByRole("button", {name: "Delete Old concert"}).click();
  await page.locator("#past").waitFor({state: "hidden"});
  await fits(page);
  await page.setViewportSize({width: 1280, height: 1240});
  await page.evaluate(() => scrollTo(0, 0));
  await shot(page, "computer");
  await page.context().close();
  // Today shows what is close enough, and its links open the countdown.
  page = await open(hub + "#today", {viewport: {width: 1280, height: 900}});
  const soonest = page.locator("#countdowns-soon li");
  await soonest.first().waitFor();
  const shown = await soonest.locator(".countdown-title").allTextContents();
  assert.deepEqual(shown.slice(0, 2), ["Recital", "Library card"]);
  assert.ok(shown.includes("Beach trip") && shown.includes("History essay") && !shown.includes("Easter") && !shown.includes("Old concert"));
  await fits(page);
  await shot(page, "today-computer");
  assert.ok((await soonest.first().locator("a").getAttribute("href")).startsWith(app + "?item="));
  await page.context().close();
  const trip = saved().items.find(item => item.title === "Beach trip").id;
  page = await open(app + "?item=" + trip, phone);
  await page.locator(".is-wanted").getByText("Beach trip").waitFor();
  await fits(page);
  await page.evaluate(() => scrollTo(0, 0));
  await shot(page, "phone");
  await page.getByRole("button", {name: "Add countdown"}).click();
  await fits(page);
  await shot(page, "phone-add");
  await page.context().close();
  page = await open(hub + "#today", phone);
  await page.locator("#countdowns-soon li").first().waitFor();
  await fits(page);
  await shot(page, "today-phone", {fullPage: true});
  await page.context().close();
  // Dark mode, and a homepage without Countdowns.
  records.set("theme." + backend.emailDigest_(email), "dark");
  page = await open(app, {viewport: {width: 1280, height: 900}});
  await page.locator("#coming > li").first().waitFor();
  await page.locator('[data-theme="dark"]').waitFor();
  await shot(page, "dark");
  await page.context().close();
  records.set(backend.platformUserKey_(email), JSON.stringify({...JSON.parse(records.get(backend.platformUserKey_(email))), countdownsInvited: false}));
  page = await open(hub + "#today", {viewport: {width: 1280, height: 900}});
  await page.locator("#today-tasks li").first().waitFor();
  await page.waitForTimeout(500);
  assert.equal(await page.locator("#countdowns-today").isVisible(), false);
  assert.deepEqual(errors, []);
  console.log("Passed: Countdowns in the browser, on Today and on a phone.");
} finally {
  await browser.close();
}
