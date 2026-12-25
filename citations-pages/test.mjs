// Checks the Citations app in Chrome with sign-in, Google Drive and the lookups mocked.
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { mockDrive, sample } from "./fixture.mjs";
const { chromium } = createRequire(new URL("../document-pages/package.json", import.meta.url))("playwright-core");
const root = new URL(".", import.meta.url).pathname, shots = process.argv[2];
const site = "https://citations.charlesmaus.com/";
const browser = await chromium.launch({ channel: "chrome", headless: true });
const errors = [];
async function open(file, options = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2, permissions: ["clipboard-read", "clipboard-write"], ...options });
  const state = await mockDrive(context, "citations", file);
  await context.route(site + "**", route => {
    const { pathname } = new URL(route.request().url());
    return route.fulfill({ path: root + (pathname === "/" ? "index.html" : pathname.slice(1)) });
  });
  const lookups = [];
  for (const host of ["en.wikipedia.org", "api.crossref.org", "openlibrary.org"]) await context.route("https://" + host + "/**", route => {
    const url = decodeURIComponent(route.request().url());
    lookups.push(url);
    const headers = { "Access-Control-Allow-Origin": "*" };
    if (host === "en.wikipedia.org" && url.includes("example.com/bears")) return route.fulfill({ headers, json: [{ itemType: "newspaperArticle", title: "Bears <i>return</i> to the valley",
      author: [["Dana", "Cole"], ["", "Valley News Staff"]], date: "2024-03-09", publicationTitle: "Valley News", url: "https://example.com/bears", language: "en-US" }] });
    if (host === "openlibrary.org") return route.fulfill({ headers, json: { "ISBN:9780140328721": { title: "Fantastic Mr. Fox", authors: [{ name: "Roald Dahl" }], publish_date: "October 1, 1988", publishers: [{ name: "Puffin" }] } } });
    return route.fulfill({ status: 404, headers, json: {} });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(site);
  return { page, context, lookups, ...state };
}
const entries = page => page.locator(".cite-entry").allTextContents();
const editor = page => page.locator("#editor");
try {
  let { page, drive, lookups } = await open(null);
  await page.getByText("No sources yet.").waitFor();
  const find = page.getByLabel("Web link, DOI or ISBN");
  const go = async value => { await find.fill(value); await page.getByRole("button", { name: "Find details" }).click(); };
  await go("not a link");
  await page.getByText("doesn’t look like").waitFor();
  await go("https://user:secret@example.com/bears?utm_source=x");
  await editor(page).waitFor();
  assert.ok(lookups[0].endsWith("mediawiki/https://example.com/bears"));
  assert.equal(await editor(page).getByLabel("Title").inputValue(), "Bears return to the valley");
  assert.equal(await page.locator("#preview").textContent(), "Cole, D., & Valley News Staff. (2024, March 9). Bears return to the valley. Valley News. https://example.com/bears");
  await editor(page).getByRole("button", { name: "Save" }).click();
  await page.getByText("Saved “Bears return").waitFor();
  assert.equal(drive.file.sources[0].type, "news");
  await go("978-0-14-032872-1");
  await editor(page).waitFor();
  assert.equal(await page.locator("#preview").textContent(), "Dahl, R. (1988). Fantastic Mr. Fox. Puffin.");
  await editor(page).getByRole("button", { name: "Save" }).click();
  await editor(page).waitFor({ state: "hidden" });
  await go("example.com/bears/");
  await page.getByText("You already have this source.").waitFor();
  await page.keyboard.press("Escape");
  await go("10.5555/none");
  await page.getByText("No details came back").waitFor();
  assert.equal(await editor(page).getByLabel("DOI").inputValue(), "10.5555/none");
  await editor(page).getByRole("button", { name: "Cancel" }).click();
  console.log("Passed: lookups by link, ISBN and DOI, duplicates, and typing details in when a lookup finds nothing.");

  ({ page, drive } = await open(sample()));
  await page.locator(".cite-entry").nth(3).waitFor();
  if (shots) await page.screenshot({ path: shots + "/computer.png" });
  await page.locator("#style").selectOption("mla");
  assert.match((await entries(page))[2], /^---\. Living/);
  await page.locator("#project").selectOption({ label: "History paper" });
  assert.equal((await entries(page)).length, 2);
  await page.getByRole("button", { name: "Copy bibliography" }).click();
  await page.getByText("Copied 2 entries in MLA style.").waitFor();
  const copied = await page.evaluate(async () => { const [item] = await navigator.clipboard.read(); return [await (await item.getType("text/html")).text(), await (await item.getType("text/plain")).text()]; });
  assert.ok(copied[0].includes("<i>The Design of Everyday Things</i>") && copied[1].split("\n").length === 2);
  await page.getByRole("button", { name: "Copy in-text" }).last().click();
  await page.getByText("Copied (Norman)").waitFor();
  // Another device changes the same file while this page is open.
  drive.file.sources.push({ id: "otherdev", type: "book", title: "From my phone", authors: [], projects: [], updated: Date.now() });
  await page.getByRole("button", { name: "New project" }).click();
  await page.getByLabel("Name", { exact: true }).fill("Biology");
  await page.locator("#project-form").getByRole("button", { name: "Save" }).click();
  await page.getByText("No sources in this project yet").waitFor();
  await page.locator("#project").selectOption("");
  assert.equal((await entries(page)).length, 5);
  await page.locator("li", { hasText: "From my phone" }).getByRole("button", { name: "Edit" }).click();
  if (shots) await page.screenshot({ path: shots + "/editor.png" });
  await editor(page).getByRole("button", { name: "Delete" }).click();
  await page.getByText("Deleted “From my phone”.").waitFor();
  assert.equal((await entries(page)).length, 4);
  await page.getByRole("button", { name: "Undo" }).click();
  await page.getByText("Restored").waitFor();
  assert.equal((await entries(page)).length, 5);
  drive.fail = true;
  await page.getByRole("button", { name: "Type it in" }).click();
  await editor(page).getByLabel("Title").fill("Kept while offline");
  await editor(page).getByRole("button", { name: "Save" }).click();
  await editor(page).getByText("Google Drive couldn’t finish this").waitFor();
  drive.fail = false;
  await editor(page).getByRole("button", { name: "Save" }).click();
  await page.getByText("Saved “Kept while offline”").waitFor();
  await page.getByLabel("Search").fill("thermo");
  assert.equal((await entries(page)).length, 1);
  await page.reload();
  await page.locator(".cite-entry").nth(5).waitFor();
  assert.equal(await page.locator("#style").inputValue(), "mla");
  console.log("Passed: styles, projects, copying, changes from another device, delete and undo, and a save that fails.");

  const phone = await open(sample(), { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  await phone.page.locator(".cite-entry").nth(3).waitFor();
  const wide = () => phone.page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert.ok(await wide() <= 0);
  if (shots) await phone.page.screenshot({ path: shots + "/phone.png" });
  await phone.page.getByRole("button", { name: "Edit" }).nth(1).click();
  if (shots) await phone.page.screenshot({ path: shots + "/phone-editor.png" });
  assert.ok(await phone.page.locator("#editor").evaluate(node => node.scrollWidth - node.clientWidth) <= 0);
  const locked = await open({ sources: "oops" });
  await locked.page.getByText("can’t be read").waitFor();
  assert.equal(locked.drive.writes, 0);
  console.log("Passed: phone layout, and a damaged file is never replaced.");
  assert.deepEqual(errors, []);
} catch (error) {
  for (const context of browser.contexts()) for (const page of context.pages()) await page.screenshot({ path: "/tmp/cite-fail.png" }).catch(() => {});
  throw error;
} finally { await browser.close(); }
