// Drives the homepage's launcher, its windows and each person's side bar in a browser against the real Apps
// Script code. The sign-in service is replaced.
// Install document-pages first, then run node auth/launcher-test.mjs. Set SHOTS to a folder for screenshots.
import {createRequire} from "node:module";
import {existsSync} from "node:fs";
import {fileURLToPath} from "node:url";
import assert from "node:assert/strict";
const root = fileURLToPath(new URL("..", import.meta.url));
process.chdir(root);
const require = createRequire(import.meta.url);
const {chromium} = createRequire(root + "document-pages/package.json")("playwright-core");
const {context: backend, records} = require("../verify-sessions.cjs");
const email = "launcher-browser@example.com", newcomer = "launcher-new@example.com";
const today = backend.planningDay_();
const invited = ["cal", "checklist", "messaging", "walkie", "schedule", "kiosk", "forms", "drop", "boxoffice", "motivation", "sites", "signs", "cars", "focus", "countdowns", "guestbook", "memories", "home", "recipes", "money", "planning", "meetings",
  "school", "flashcards", "projects", "albums", "resume", "games", "songs", "scoreboard", "serving", "booth", "document", "spreadsheet", "presentation", "pdf", "convert", "video", "diagrams", "citations", "files", "spaces", "inventory", "checkout", "letters", "shop", "photo", "palettes", "audio", "podcast", "beats", "scanner", "compare"];
records.set(backend.platformUserKey_(email), JSON.stringify({email, ...Object.fromEntries(invited.map(app => [app + "Invited", true]))}));
records.set(backend.platformUserKey_(newcomer), JSON.stringify({email: newcomer, calInvited: true}));
records.set(backend.checklistKey_(email), JSON.stringify([{id: crypto.randomUUID(), title: "Return library books", due: today, done: false}]));
records.delete("platform.layout");
records.delete("platform.layout.phone");

const hub = "https://login.charlesmaus.com/", calendar = "https://cal.charlesmaus.com/";
const folders = {[hub]: "docs", [calendar]: "calendar-pages"};
const browser = await chromium.launch({headless: true, ...(process.env.CHROME && {executablePath: process.env.CHROME})});
const errors = [];
let actions = [], offline = false;
async function person(who, options = {}) {
  const context = await browser.newContext({deviceScaleFactor: 2, ...options});
  context.setDefaultTimeout(10000);
  await context.route("**/*", async route => {
    const request = route.request(), url = new URL(request.url());
    const origin = new URL(request.frame().url() === "about:blank" ? url : request.frame().url()).origin;
    const headers = {"Access-Control-Allow-Origin": origin, "Access-Control-Allow-Credentials": "true", "Access-Control-Allow-Headers": "Content-Type"};
    if (request.method() === "OPTIONS") return route.fulfill({status: 204, headers});
    if (url.hostname === "script.google.com") {
      if (offline) return route.abort();
      actions.push(JSON.parse(request.postData()).action);
      return route.fulfill({headers, json: backend.doPost({postData: {contents: request.postData()}})});
    }
    if (url.hostname === "signin.charlesmaus.com") {
      const app = origin.includes("login") ? "login" : "cal";
      const session = url.pathname === "/session" ? backend.newAppSession_(who, app, Date.now() + 3600000, "test") : {};
      return route.fulfill({headers, json: {signedIn: true, ...session}});
    }
    const path = folders[url.origin + "/"] + (url.pathname === "/" ? "/index.html" : url.pathname);
    return existsSync(path) ? route.fulfill({path}) : route.fulfill({status: 404, headers, json: {error: "Not here"}});
  });
  return {context, open: async address => {
    const page = await context.newPage();
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(address);
    return page;
  }};
}
const computer = {viewport: {width: 1280, height: 900}};
const phone = {viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true};
const shot = async (page, name, options) => { if (process.env.SHOTS) await page.screenshot({path: process.env.SHOTS + "/" + name + ".png", ...options}); };
const fits = async page => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "The page is wider than the screen");
const menu = page => page.evaluate(() => [...document.querySelectorAll(".site-links [data-app-link]:not([data-layout-hidden])")].map(link => link.dataset.appLink));
const names = page => page.locator(".launcher-tile:visible .launcher-name").allTextContents();
const ready = page => page.locator("#files-nav").waitFor();
try {
  const user = await person(email, computer);
  let page = await user.open(hub);
  await ready(page);
  assert.equal((await names(page)).length, invited.length + 1, "Every app has a tile, with Search");
  assert.ok(!(await names(page)).includes("Email") && !(await names(page)).includes("Administration"));
  assert.equal(await page.locator("#launcher-apps h2").allTextContents().then(String), "Suite");
  assert.equal(await page.locator(".launcher-icon:visible:not(:has(svg))").count(), 0, "An app is missing from docs/launcher-apps.js");
  assert.deepEqual((await menu(page)).length, invited.length - 2 + 1);
  assert.ok(!actions.includes("list") && !actions.includes("calendar-list"), "Today waits until it's opened");
  await fits(page);
  await shot(page, "launcher");
  // Searching by name, by description and by other words. Enter opens the first one.
  const search = page.getByLabel("Search apps");
  assert.ok(await search.evaluate(node => node === document.activeElement));
  await page.keyboard.type("ca");
  assert.deepEqual((await names(page)).slice(0, 2), ["Calendar", "Car care"]);
  await search.fill("excel");
  assert.deepEqual(await names(page), ["Spreadsheet"]);
  await search.fill("powerp");
  assert.deepEqual(await names(page), ["Presentation"]);
  await search.fill("zzz");
  await page.getByText("No app matches “zzz”.").waitFor();
  await search.fill("pro");
  await shot(page, "searching");
  await search.press("Escape");
  assert.equal(await search.inputValue(), "");
  await search.fill("library");
  await page.getByRole("button", {name: "Search inside your apps for “library”"}).click();
  await page.locator("#search-results").getByText("Return library books").waitFor();
  await page.keyboard.press("Escape");
  await page.locator("#search-window").waitFor({state: "hidden"});
  await page.waitForURL(hub);
  await search.fill("fil");
  await search.press("Enter");
  await page.locator("#files-window[open]").waitFor();
  await page.locator("#files-window").getByRole("button", {name: "Close"}).click();
  await search.fill("");

  // Today opens over the page, loads once, and the Back button closes it.
  const open = page.getByRole("button", {name: "Today", exact: true});
  await open.click();
  const window = page.locator("#today-window");
  await window.locator("#today-tasks").getByText("Return library books").waitFor();
  await window.locator("#school-today").waitFor();
  assert.equal(await window.getByText("Search CM Apps").count(), 0);
  assert.equal(await window.locator(".card").count(), 1, "Today only has the Today section");
  await shot(page, "today");
  await page.goBack();
  await window.waitFor({state: "hidden"});
  await open.click();
  await window.getByRole("button", {name: "Quick Add"}).click();
  await page.locator("#capture").getByLabel("Title").fill("Call the bank");
  await page.locator("#capture [name=day]").fill(today);
  await page.locator("#capture").getByRole("button", {name: "Save"}).click();
  await window.locator("#today-tasks").getByText("Call the bank").waitFor();
  assert.ok(await window.locator("#capture-result").getByText("Call the bank").isVisible());
  await window.locator("#today-tasks li", {hasText: "Call the bank"}).getByRole("button", {name: "Complete"}).click();
  await window.locator("#today-tasks").getByText("Call the bank").waitFor({state: "detached"});
  await window.getByRole("button", {name: "Close", exact: true}).click();
  // The menu's Quick Add works without opening Today.
  await page.locator(".site-links .site-action").click();
  await page.locator("#capture").getByLabel("Title").fill("Water plants");
  await page.locator("#capture").getByRole("button", {name: "Save"}).click();
  await page.locator("#launcher #capture-result").getByText("Water plants").waitFor();
  assert.ok(!await window.isVisible());

  // Choosing a side bar.
  await page.getByRole("button", {name: "Edit side bar"}).click();
  const chooser = page.locator("#sidebar-window");
  assert.equal(await chooser.getByRole("checkbox").count(), invited.length - 2);
  assert.ok(!await chooser.getByRole("button", {name: "Use the standard menu"}).isVisible());
  await shot(page, "side-bar");
  await chooser.getByRole("button", {name: "Clear all"}).click();
  for (const name of ["Calendar", "School", "Document"]) await chooser.getByRole("checkbox", {name, exact: true}).check();
  offline = true;
  await chooser.getByRole("button", {name: "Save"}).click();
  await page.locator("#sidebar-status:not(:empty):not(:text('Saving'))").waitFor();
  offline = false;
  assert.equal(await chooser.getByRole("checkbox", {checked: true}).count(), 3);
  await chooser.getByRole("button", {name: "Save"}).click();
  await chooser.waitFor({state: "hidden"});
  assert.deepEqual((await menu(page)).sort(), ["cal", "document", "school", "today"]);
  assert.equal((await names(page)).length, invited.length + 1, "The launcher keeps every app");
  await shot(page, "after");
  // Other apps follow it, a phone doesn't, and the owner's design still names and hides the rest.
  const other = await user.open(calendar);
  await other.locator('[data-app-link="school"]').waitFor();
  assert.deepEqual((await menu(other)).sort(), ["cal", "document", "school", "today"]);
  assert.equal(await other.locator('[data-app-link="today"]').textContent(), "Apps");
  records.set("platform.layout", JSON.stringify({menu: {hidden: ["school", "games"], names: {cal: "Dates"}, sections: [{id: "s1", name: "Learning", items: ["school", "flashcards"]}]}}));
  page = await user.open(hub);
  await ready(page);
  assert.deepEqual((await menu(page)).sort(), ["cal", "document", "school", "today"]);
  assert.ok((await names(page)).includes("Games") && (await names(page)).includes("Dates"));
  assert.equal(await page.locator("#launcher-apps h2").allTextContents().then(String), "Learning");
  await page.getByRole("button", {name: "Edit side bar"}).click();
  await page.getByRole("button", {name: "Use the standard menu"}).click();
  await page.locator("#sidebar-window").waitFor({state: "hidden"});
  assert.ok(!(await menu(page)).includes("games") && (await menu(page)).includes("money"));
  records.delete("platform.layout");

  // Links from other apps open the right window.
  for (const [address, name] of [["#spaces", "spaces"], ["?space=" + crypto.randomUUID() + "#spaces", "spaces"], ["#files", "files"], ["#today", "today"], ["#today-tasks", "today"]]) {
    const linked = await user.open(hub + address);
    await linked.locator("#" + name + "-window[open]").waitFor();
    await linked.close();
  }
  const adding = await user.open(hub + "?add=1");
  await adding.locator("#capture[open]").waitFor();
  await user.context.close();

  // On a phone.
  const mobile = await person(email, phone);
  page = await mobile.open(hub);
  await ready(page);
  await fits(page);
  assert.ok((await menu(page)).length > 20, "Phones keep their own side bar");
  await shot(page, "phone-launcher");
  await page.getByRole("button", {name: "Edit menu"}).click();
  await shot(page, "phone-side-bar");
  await page.getByRole("button", {name: "Clear all"}).click();
  await page.getByRole("button", {name: "Save"}).click();
  await page.locator("#sidebar-window").waitFor({state: "hidden"});
  await page.getByRole("button", {name: "Menu", exact: true}).click();
  await page.locator(".site-links .site-sign-out").waitFor();
  await shot(page, "phone-menu");
  await page.keyboard.press("Escape");
  await page.getByRole("button", {name: "Today", exact: true}).click();
  await page.locator("#today-tasks").getByText("Return library books").waitFor();
  await page.locator("#school-today").waitFor();
  await fits(page);
  await shot(page, "phone-today");
  await page.locator("#today-window .home-window-close").click();
  assert.equal(await page.locator("#today-window[open]").count(), 0);
  await mobile.context.close();

  // Someone with one app.
  const few = await person(newcomer, computer);
  page = await few.open(hub);
  await page.locator(".launcher-tile", {hasText: "Calendar"}).waitFor();
  await page.locator("#invite-request-card").waitFor();
  assert.deepEqual(await names(page), ["Calendar"]);
  await shot(page, "one-app", {fullPage: true});
  const lost = await few.open(hub + "#files");
  await lost.locator("#files-window .home-window-lost").waitFor();
  await few.context.close();
  assert.deepEqual(errors, []);
  console.log("Passed: the launcher, its search, Today and the other windows, and separate side bars for phones and computers.");
} finally {
  await browser.close();
}
