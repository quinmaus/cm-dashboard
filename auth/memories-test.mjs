// Drives Memory jar and its card on Today in a browser against the real Apps Script code. The sign-in service is replaced.
// Install document-pages first, then run node auth/memories-test.mjs. Set SHOTS to a folder for screenshots.
import {createRequire} from "node:module";
import {existsSync} from "node:fs";
import {fileURLToPath} from "node:url";
import assert from "node:assert/strict";
const root = fileURLToPath(new URL("..", import.meta.url));
process.chdir(root);
const require = createRequire(import.meta.url);
const {chromium} = createRequire(root + "document-pages/package.json")("playwright-core");
const {context: backend, records, cloud} = require("../verify-sessions.cjs");
const email = "memories-browser@example.com";
let now = "2026-12-28";
backend.planningDay_ = () => now;
records.set(backend.platformUserKey_(email), JSON.stringify({email, memoriesInvited: true, checklistInvited: true, calInvited: true}));
const words = ["Hiked to the lake before breakfast", "Grandma called just to talk", "Finished the painting I started in spring", "Sam laughed so hard milk came out", "First tomatoes from the garden",
  "Got the part in the play", "Rain on the tent all night", "Found my old notebook", "Everyone made it to dinner", "The dog finally learned to stay", "Aced the chemistry test", "Stars were out on the drive home"];
const year = (name, count, open) => cloud.set(backend.memoriesPrefix_(email) + name, JSON.stringify(Object.fromEntries(Array.from({length: count}, (_, index) =>
  [backend.planningShift_(name + "-12-26", -index * 7), {text: words[index % words.length], ...(open && {open: true})}]))));
year("2026", 41);
year("2025", 24, true);

const folders = {"https://memories.charlesmaus.com": "memories-pages", "https://login.charlesmaus.com": "docs"};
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
      const app = origin.includes("login") ? "login" : "memories";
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
const app = "https://memories.charlesmaus.com/", hub = "https://login.charlesmaus.com/";
const computer = {viewport: {width: 1280, height: 900}}, phone = {viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true};
const shot = async (page, name, options) => { if (process.env.SHOTS) await page.screenshot({path: process.env.SHOTS + "/" + name + ".png", ...options}); };
const fits = async page => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "The page is wider than the screen");
const saved = () => JSON.parse(cloud.get(backend.memoriesPrefix_(email) + "2026"));
const photoKey = day => backend.memoryPhotosPrefix_(email) + day;
try {
  let page = await open(app, computer);
  const box = page.locator("#moment-form textarea");
  await box.waitFor();
  assert.equal(await page.locator("#now-count").textContent(), "41 moments in the jar");
  assert.equal(await page.locator("#now-opens").textContent(), "Sealed until December 31, 3 days away");
  assert.ok(!(await page.content()).includes("Grandma"));
  // A large photo is made small enough. This one is a drawn sunset with grain, so it's hard to shrink.
  const picture = Buffer.from(await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 2400; canvas.height = 1600;
    const paint = canvas.getContext("2d"), sky = paint.createLinearGradient(0, 0, 0, 1600);
    [[0, "#31456b"], [.45, "#d9795d"], [.62, "#f7c873"], [.63, "#28434a"], [1, "#122227"]].forEach(([at, color]) => sky.addColorStop(at, color));
    paint.fillStyle = sky; paint.fillRect(0, 0, 2400, 1600);
    paint.fillStyle = "#fff0c4"; paint.beginPath(); paint.arc(1500, 900, 130, 0, 7); paint.fill();
    for (let index = 0; index < 60000; index++) { paint.fillStyle = index % 2 ? "#ffffff12" : "#00000012"; paint.fillRect(Math.random() * 2400, Math.random() * 1600, 5, 5); }
    return canvas.toDataURL("image/jpeg", .95).split(",")[1];
  }), "base64");
  await box.fill("Watched the sunset from the roof with everyone, and nobody looked at a phone.");
  await page.locator("#photo-file").setInputFiles({name: "sunset.jpg", mimeType: "image/jpeg", buffer: picture});
  await page.locator("#photo-picture").waitFor();
  await shot(page, "writing");
  offline = true;
  await page.getByRole("button", {name: "Put it in the jar"}).click();
  await page.locator("#moment-status:not(:empty)").waitFor();
  offline = false;
  await page.getByRole("button", {name: "Put it in the jar"}).click();
  await page.locator("#saved-photo").waitFor();
  assert.equal(await page.locator("#now-count").textContent(), "42 moments in the jar");
  assert.ok(cloud.get(photoKey(now)).length <= 137000);
  await fits(page);
  await shot(page, "computer");
  // Changing it, with and without the photo.
  await page.getByRole("button", {name: "Change it"}).click();
  await page.locator("#photo-picture").waitFor();
  await box.fill("Watched the sunset from the roof with everyone.");
  await page.getByRole("button", {name: "Save", exact: true}).click();
  await page.locator("#saved-photo").waitFor();
  assert.deepEqual(saved()[now], {text: "Watched the sunset from the roof with everyone.", photo: true});
  await page.getByRole("button", {name: "Change it"}).click();
  await page.getByRole("button", {name: "Remove photo"}).click();
  await page.locator("#photo").waitFor({state: "hidden"});
  await page.getByRole("button", {name: "Save", exact: true}).click();
  await page.locator("#saved").waitFor();
  assert.equal(cloud.has(photoKey(now)), false);
  await page.getByRole("button", {name: "Add yesterday’s"}).click();
  await page.getByText("Sunday, December 27").waitFor();
  await box.fill("Slept in.");
  await page.getByRole("button", {name: "Put it in the jar"}).click();
  await page.locator("#saved").waitFor();
  assert.equal(saved()["2026-12-27"].text, "Slept in.");
  assert.equal(await page.locator("#missed").isVisible(), false);
  await page.getByRole("button", {name: "Change it"}).click();
  await page.getByRole("button", {name: "Take it out"}).click();
  await page.getByRole("button", {name: "Put it in the jar"}).waitFor();
  assert.equal(saved()[now], undefined);
  await page.context().close();
  // Today asks, saves, and then leaves it alone.
  page = await open(hub + "#today", computer);
  await page.getByLabel("One good thing from today").fill("Snow on the mountains");
  await shot(page, "today");
  await page.locator("#memories-form").getByRole("button").click();
  await page.getByText("It’s in the jar, with 43 moments from 2026.").waitFor();
  assert.equal(saved()[now].text, "Snow on the mountains");
  await page.reload();
  await page.locator("#today-tasks li").first().waitFor();
  await page.waitForTimeout(500);
  assert.equal(await page.locator("#memories-today").isVisible(), false);
  await page.context().close();
  page = await open(app, phone);
  await page.locator("#saved").waitFor();
  await fits(page);
  await shot(page, "phone", {fullPage: true});
  await page.context().close();
  // December 31, with a photo on one moment.
  now = "2026-12-31";
  cloud.set(backend.memoriesPrefix_(email) + "2026", JSON.stringify({...saved(), "2026-12-28": {text: "Watched the sunset from the roof with everyone.", photo: true}}));
  cloud.set(photoKey("2026-12-28"), await (async () => { const helper = await open(app, computer); const data = await helper.evaluate(async bytes =>
    readPhoto(new Blob([Uint8Array.from(atob(bytes), letter => letter.charCodeAt(0))])), picture.toString("base64")); await helper.context().close(); return data; })());
  page = await open(hub + "#today", phone);
  await page.getByRole("link", {name: "Your 2026 jar is open"}).waitFor();
  await fits(page);
  await shot(page, "today-phone", {fullPage: true});
  assert.equal(await page.getByRole("link", {name: "Your 2026 jar is open"}).getAttribute("href"), app + "?year=2026");
  await page.context().close();
  page = await open(app, computer);
  await page.getByRole("button", {name: "Open the jar"}).click();
  const folded = page.locator("#folded li");
  await folded.first().waitFor();
  assert.equal(await folded.count(), 43);
  await page.getByRole("button", {name: "Unfold the next one"}).first().click();
  await page.locator(".site-confetti").waitFor();
  assert.equal(await folded.count(), 42);
  for (let index = 0; index < 11; index++) await page.locator("#note-next").click();
  await page.locator("#note-close").click();
  if (await page.locator("#months li", {hasText: "sunset"}).count() === 0) {
    // The newest moment is last.
    await folded.last().click();
    await page.locator("#note-photo, #note-text").first().waitFor();
    await page.locator("#note-close").click();
  }
  await page.locator("#months li", {hasText: "sunset"}).first().click();
  await page.locator("#note-photo").waitFor();
  await page.locator(".site-confetti").waitFor({state: "detached", timeout: 15000});
  await page.waitForTimeout(600);
  await fits(page);
  await shot(page, "unfolded");
  await page.locator("#note-close").click();
  await page.evaluate(() => scrollTo(0, 0));
  await shot(page, "opening");
  const left = await folded.count();
  assert.equal(Object.values(saved()).filter(moment => !moment.open).length, left);
  await page.getByRole("button", {name: "Unfold all"}).click();
  await folded.first().waitFor({state: "detached"});
  await page.waitForFunction(() => document.querySelectorAll("#months li").length === 43);
  await page.locator("#months li").first().click();
  await page.locator("#note-delete").click();
  await page.locator("#note").waitFor({state: "hidden"});
  assert.equal(await page.locator("#months li").count(), 42);
  await page.reload();
  await page.getByRole("button", {name: "Open the jar"}).click();
  await page.locator("#months li").first().waitFor();
  assert.equal(await folded.count(), 0);
  await page.getByRole("button", {name: "Back to today"}).click();
  await page.locator("#shelf button", {hasText: "2025"}).click();
  await page.getByText("24 moments from 2025").waitFor();
  await page.context().close();
  // A phone, dark mode, and a new year.
  records.set("theme." + backend.emailDigest_(email), "dark");
  year("2026", 41);
  page = await open(app + "?year=2026", phone);
  await page.locator("#folded li").first().waitFor();
  await page.locator('[data-theme="dark"]').waitFor();
  await fits(page);
  await page.getByRole("button", {name: "Unfold the next one"}).first().click();
  await page.waitForTimeout(900);
  await fits(page);
  await shot(page, "phone-dark");
  await page.context().close();
  now = "2027-01-02";
  page = await open(app, computer);
  await page.getByText("The jar is empty").waitFor();
  assert.equal(await page.locator("#shelf li").count(), 2);
  await shot(page, "new-year");
  assert.deepEqual(errors, []);
  console.log("Passed: Memory jar in the browser, on Today and on a phone.");
} finally {
  await browser.close();
}
