// Drives Color palettes in a browser against the real Apps Script code, then uses a palette in Presentation.
// The sign-in service is replaced. Install and build presentation-pages first, then run node auth/palettes-test.mjs.
// Set SHOTS to a folder for screenshots.
import {createRequire} from "node:module";
import {existsSync, readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
import assert from "node:assert/strict";
const root = fileURLToPath(new URL("..", import.meta.url));
process.chdir(root);
const require = createRequire(import.meta.url);
const {chromium} = createRequire(root + "presentation-pages/package.json")("playwright-core");
const {context: backend, records} = require("../verify-sessions.cjs");
const email = "palettes-browser@example.com";
const allow = apps => records.set(backend.platformUserKey_(email), JSON.stringify({email, ...Object.fromEntries(apps.map(app => [app + "Invited", true]))}));
allow(["palettes", "presentation", "sites"]);

const folders = {"https://palettes.charlesmaus.com": "palettes-pages", "https://presentation.charlesmaus.com": "presentation-pages/dist"};
const browser = await chromium.launch({headless: true, ...(process.env.CHROME && {executablePath: process.env.CHROME})});
const errors = [], dialogs = [];
let offline = false;
async function open(address, options = {}) {
  const context = await browser.newContext({deviceScaleFactor: process.env.SHOTS ? 2 : 1, permissions: ["clipboard-read", "clipboard-write"], serviceWorkers: "block", ...options});
  context.setDefaultTimeout(10000);
  const origin = new URL(address).origin, app = new URL(address).hostname.split(".")[0];
  await context.route("**/*", route => {
    const request = route.request(), url = new URL(request.url());
    if (["blob:", "data:"].includes(url.protocol)) return route.fallback();
    const headers = {"Access-Control-Allow-Origin": origin, "Access-Control-Allow-Credentials": "true", "Access-Control-Allow-Headers": "Content-Type"};
    if (request.method() === "OPTIONS") return route.fulfill({status: 204, headers});
    if (url.hostname === "script.google.com") return offline ? route.abort() : route.fulfill({headers, json: backend.doPost({postData: {contents: request.postData()}})});
    if (url.hostname === "signin.charlesmaus.com") {
      const session = url.pathname === "/session" ? backend.newAppSession_(email, app, Date.now() + 3600000, "test") : {};
      return route.fulfill({headers, json: {signedIn: true, ...session, ...(url.pathname === "/access" && backend.platformAppAccess_(email))}});
    }
    const path = folders[url.origin] + (url.pathname === "/" ? "/index.html" : url.pathname);
    return existsSync(path) ? route.fulfill({path}) : route.fulfill({status: 404});
  });
  const page = await context.newPage();
  page.on("pageerror", error => errors.push(error.message));
  page.on("dialog", dialog => { dialogs.push(dialog.message()); return dialog.accept(); });
  await page.goto(address);
  return page;
}
const app = "https://palettes.charlesmaus.com/";
const phone = {viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true};
const shot = async (page, name, options) => { if (process.env.SHOTS) await page.screenshot({path: process.env.SHOTS + "/" + name + ".png", ...options}); };
const fits = async page => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "The page is wider than the screen");
const codes = page => page.locator('#colors input:not([type="color"])').evaluateAll(inputs => inputs.map(input => input.value));
const near = (one, other) => [1, 3, 5].every(start => Math.abs(parseInt(one.slice(start, start + 2), 16) - parseInt(other.slice(start, start + 2), 16)) < 14);
try {
  let page = await open(app, {viewport: {width: 1280, height: 900}});
  await page.getByText("Palettes you save are listed here").waitFor();
  // A drawn beach: a sky, a sea, sand and a red umbrella.
  const beach = Buffer.from(await page.evaluate(() => {
    const canvas = document.createElement("canvas"); canvas.width = 1600; canvas.height = 1000;
    const c = canvas.getContext("2d");
    const area = (color, ...box) => { c.fillStyle = color; c.fillRect(...box); };
    const sky = c.createLinearGradient(0, 0, 0, 420);
    sky.addColorStop(0, "#7cc4ea"); sky.addColorStop(1, "#d6eef8");
    area(sky, 0, 0, 1600, 420); area("#14607a", 0, 420, 1600, 220); area("#ecd6a5", 0, 640, 1600, 360);
    c.fillStyle = "#d8402f"; c.beginPath(); c.arc(1100, 640, 260, Math.PI, 0); c.fill();
    c.fillStyle = "#4a3222"; c.fillRect(1092, 640, 16, 280);
    return canvas.toDataURL("image/jpeg", .9).split(",")[1];
  }), "base64");
  await page.locator("#chooser").setInputFiles({name: "Beach day.jpg", mimeType: "image/jpeg", buffer: beach});
  await page.locator("#photo-card").waitFor();
  assert.equal(await page.locator("#name").inputValue(), "Beach day");
  let found = await codes(page);
  assert.equal(found.length, 5);
  for (const color of ["#14607a", "#ecd6a5", "#d8402f"]) assert.ok(found.some(other => near(other, color)), color + " isn't in " + found);
  await page.locator("#count").selectOption("3");
  assert.equal((await codes(page)).length, 3);
  await page.locator("#count").selectOption("5");
  assert.deepEqual(await codes(page), found);
  // Tapping a spot adds the color there, once.
  await page.locator("#photo").scrollIntoViewIfNeeded();
  const box = await page.locator("#photo").boundingBox();
  await page.mouse.click(box.x + box.width * 1100 / 1600, box.y + box.height * .8);
  assert.ok(near((await codes(page))[5], "#4a3222"), (await codes(page)).join());
  assert.equal(await page.locator("#loupe").isVisible(), true);
  await page.mouse.click(box.x + box.width * 1100 / 1600, box.y + box.height * .8);
  await page.getByText("already in the palette").waitFor();
  assert.equal((await codes(page)).length, 6);
  await fits(page);
  await shot(page, "photo", {fullPage: true});
  // Editing by hand.
  await page.getByLabel("Code of color 6").fill("nope");
  assert.equal(await page.getByLabel("Code of color 6").getAttribute("aria-invalid"), "true");
  await page.getByLabel("Code of color 6").fill("ABC");
  await page.getByLabel("Code of color 6").blur();
  assert.equal((await codes(page))[5], "#aabbcc");
  await page.getByRole("button", {name: "Move up color 6"}).click();
  assert.equal((await codes(page))[4], "#aabbcc");
  await page.getByRole("button", {name: "Remove color 5"}).click();
  assert.deepEqual(await codes(page), found);
  await page.getByLabel("Code of color 1").fill(found[1]);
  await page.locator("#save").click();
  await page.getByText("Two of these colors are the same").waitFor();
  await page.getByLabel("Code of color 1").fill(found[0]);
  offline = true;
  await page.locator("#save").click();
  await page.locator("#editor-status", {hasText: /fetch|reach/i}).waitFor();
  offline = false;
  await page.locator("#save").click();
  await page.getByText("Saved. You can use it").waitFor();
  await page.locator("#copy").click();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), found.join(", "));
  const download = page.waitForEvent("download");
  await page.locator("#download").click();
  assert.equal((await download).suggestedFilename(), "Beach day.png");
  assert.ok(readFileSync(await (await download).path()).length > 2000);
  dialogs.length = 0;
  await page.getByRole("button", {name: "All palettes"}).click();
  await page.getByRole("button", {name: "Open Beach day, 5 colors"}).waitFor();
  assert.deepEqual(dialogs, []);

  // From one color, which stays in the palette.
  await page.locator("#from-color").click();
  await page.locator("#base").fill("#7a3e9d");
  await page.getByRole("button", {name: /^Three ways/}).click();
  assert.ok((await codes(page)).includes("#7a3e9d"));
  await page.locator("#add").click();
  assert.equal((await codes(page)).length, 6);
  await page.locator("#name").fill("Violet");
  await shot(page, "color", {fullPage: true});
  await page.locator("#save").click();
  await page.getByText("Saved. You can use it").waitFor();
  // Leaving with changes asks first.
  await page.locator("#name").fill("Purple");
  await page.goBack();
  await page.locator("#home").waitFor();
  assert.match(dialogs.at(-1), /without saving/);
  await page.reload();
  await page.getByRole("button", {name: /^Open Violet/}).waitFor();
  assert.equal(await page.locator("#saved li").count(), 2);
  await fits(page);
  await shot(page, "home");
  // Reopening after a reload, a change made elsewhere, and deleting.
  await page.getByRole("button", {name: /^Open Violet/}).click();
  assert.equal(await page.locator("#photo-card").isVisible(), false);
  const other = await open(app, {viewport: {width: 1280, height: 900}});
  await other.getByRole("button", {name: /^Open Violet/}).click();
  await other.locator("#name").fill("Plum");
  await other.locator("#save").click();
  await other.getByText("Saved. You can use it").waitFor();
  await page.locator("#name").fill("Lilac");
  await page.locator("#save").click();
  await page.getByText("changed on another device").waitFor();
  await other.locator("#remove").click();
  await other.locator("#saved li").first().waitFor();
  assert.equal(await other.locator("#saved li").count(), 1);
  await other.context().close();
  await page.context().close();

  // Dark mode and a phone.
  page = await open(app, phone);
  await page.getByRole("button", {name: /^Open Beach day/}).waitFor();
  await fits(page);
  await shot(page, "phone-home");
  await page.locator("#chooser").setInputFiles({name: "IMG_0412.jpg", mimeType: "image/jpeg", buffer: beach});
  await page.locator("#photo-card").waitFor();
  assert.equal(await page.locator("#name").inputValue(), "Photo colors");
  await page.locator("#photo").tap({position: {x: 40, y: 20}});
  assert.equal((await codes(page)).length, 6);
  assert.equal(await page.locator("#loupe").isVisible(), false);
  await fits(page);
  await shot(page, "phone-editor", {fullPage: true});
  await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
  await shot(page, "phone-dark");
  await page.context().close();

  // In Presentation, under Theme.
  const slides = "https://presentation.charlesmaus.com/";
  page = await open(slides, {viewport: {width: 1450, height: 900}});
  await page.locator("#board").waitFor();
  await page.getByText("Slide 1 of 1").waitFor();
  const corner = () => page.locator("#bg").inputValue();
  const before = await corner();
  await page.getByRole("button", {name: "Theme"}).click();
  await page.getByRole("button", {name: "Beach day"}).waitFor();
  await shot(page, "theme");
  await page.getByRole("button", {name: "Beach day"}).click();
  await page.waitForFunction(before => document.getElementById("bg").value !== before, before);
  const ink = await corner();
  await page.waitForTimeout(400);
  await shot(page, "slides");
  // The deck keeps the palette when it is opened again, and new slides use it.
  await page.getByText("Saved on this device").waitFor();
  await page.reload();
  await page.locator("#board").waitFor();
  await page.getByRole("button", {name: "Open", exact: true}).click();
  await page.locator("#dialog").getByText(/Untitled presentation/).first().click();
  await page.waitForFunction(ink => document.getElementById("bg").value === ink, ink);
  await page.getByRole("button", {name: "New slide"}).click();
  await page.locator(".choices").getByRole("button", {name: "Section"}).click();
  await page.getByText("Slide 2 of 2").waitFor();
  assert.equal(await corner(), ink);
  await page.getByRole("button", {name: "Theme"}).click();
  await page.locator('#dialog [aria-pressed="true"]', {hasText: "Beach day"}).waitFor();
  // Going back to a built-in theme.
  await page.getByRole("button", {name: "Ocean"}).click();
  await page.waitForFunction(() => document.getElementById("bg").value === "#123558");
  await page.context().close();
  // Without access to Color palettes, only the built-in themes are there.
  allow(["presentation"]);
  page = await open(slides, {viewport: {width: 1450, height: 900}});
  await page.locator("#board").waitFor();
  await page.getByRole("button", {name: "Theme"}).click();
  await page.getByText("Your palettes").waitFor({state: "detached"});
  assert.equal(await page.locator("#dialog .line button").count(), 5);
  assert.deepEqual(errors, []);
  console.log("Passed: palettes from a photo, one color and by hand, saving, conflicts, phone layout, and Presentation themes.");
} finally { await browser.close(); }
