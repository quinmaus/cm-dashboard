// Drives Letters to file, "File this email" in Email and the reminders on Today in a browser against the real Apps Script
// code. The sign-in service, Google Drive and Gmail are replaced.
// Install document-pages first, then run node auth/letters-test.mjs. Set SHOTS to a folder for screenshots.
import {createRequire} from "node:module";
import {existsSync} from "node:fs";
import {fileURLToPath} from "node:url";
import assert from "node:assert/strict";
const root = fileURLToPath(new URL("..", import.meta.url));
process.chdir(root);
const require = createRequire(import.meta.url);
const {chromium} = createRequire(root + "document-pages/package.json")("playwright-core");
const {context: backend, records} = require("../verify-sessions.cjs");
const email = "letters-browser@example.com";
const today = backend.planningDay_();
const shift = count => backend.planningShift_(today, count);
records.set(backend.platformUserKey_(email), JSON.stringify({email, lettersInvited: true, emailInvited: true, calInvited: true}));

// A small PNG and PDF, and two emails.
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const pdf = Buffer.from("%PDF-1.4\n%%EOF");
const encoded = value => Buffer.from(value).toString("base64url");
const mail = (id, from, subject, html, parts = []) => ({id, threadId: id, labelIds: ["INBOX"], snippet: "", internalDate: String(Date.parse(shift(-2) + "T18:00:00Z")),
  payload: {mimeType: "multipart/mixed", headers: [{name: "From", value: from}, {name: "Subject", value: subject}, {name: "To", value: email}],
    parts: [{mimeType: "text/html", body: {data: encoded(html)}}, ...parts]}});
const attached = (filename, mimeType, attachmentId, headers = []) => ({filename, mimeType, headers, body: {attachmentId, size: 10}});
const mails = [
  mail("18c2f0aa11bb22cc", "Mountain Insurance <billing@insurer.example>", "Your car policy renews soon", "<p>Hello,</p><p>Policy number <b>QX-4471</b> renews in 30 days.</p>",
    [attached("Policy.pdf", "application/pdf", "att1"), attached("logo.png", "image/png", "att2", [{name: "Content-Disposition", value: "inline"}, {name: "Content-ID", value: "<logo>"}])]),
  mail("18c2f0aa11bb22cd", "Dr. Lee <office@clinic.example>", "Long letter", "<p>" + "Plenty of words. ".repeat(5000) + "</p>")];
const driveFiles = new Map([["scanned_file1", {id: "scanned_file1", name: "Scan of warranty.pdf", mimeType: "application/pdf", bytes: pdf}]]);
const uploads = [];
let allowed = false, uploadFails = 0;

const folders = {"https://letters.charlesmaus.com": "letters-pages", "https://email.charlesmaus.com": "email-pages", "https://login.charlesmaus.com": "docs"};
const browser = await chromium.launch({headless: true, ...(process.env.CHROME && {executablePath: process.env.CHROME})});
const errors = [];
async function google(route, request, url, headers) {
  const reply = (json, more) => route.fulfill({headers: {...headers, "Access-Control-Expose-Headers": "Location", ...more}, json});
  if (url.hostname === "gmail.googleapis.com") {
    const [, id, attachment] = /messages\/?([^/?]*)(?:\/attachments\/(.+))?$/.exec(url.pathname);
    return reply(!id ? {messages: mails.map(({id}) => ({id}))} : attachment ? {data: encoded(pdf)} : mails.find(mail => mail.id === id));
  }
  if (url.pathname === "/upload/drive/v3/files") {
    if (uploadFails && uploads.length) { uploadFails--; return route.fulfill({status: 400, headers, json: {error: {message: "Upload stopped"}}}); }
    const about = JSON.parse(request.postData()), id = "uploaded_" + (uploads.length + 1);
    uploads.push(about);
    driveFiles.set(id, {...about, id});
    return reply({}, {Location: "https://www.googleapis.com/put/" + id});
  }
  if (url.pathname.startsWith("/put/")) {
    const file = driveFiles.get(url.pathname.slice(5));
    file.bytes = request.postDataBuffer();
    return reply({id: file.id, name: file.name, mimeType: file.mimeType});
  }
  if (request.method() === "POST") {
    const file = {...JSON.parse(request.postData()), id: "folder_" + driveFiles.size};
    driveFiles.set(file.id, file);
    return reply({id: file.id});
  }
  if (url.pathname === "/drive/v3/files") return reply({files: [...driveFiles.values()].filter(file => file.appProperties?.cmApp === "letters").map(({id}) => ({id}))});
  const file = driveFiles.get(url.pathname.split("/").pop());
  if (!file) return route.fulfill({status: 404, headers, json: {}});
  return url.searchParams.get("alt") === "media" ? route.fulfill({headers, contentType: file.mimeType, body: file.name.endsWith(".png") ? png : file.bytes})
    : reply({id: file.id, name: file.name, mimeType: file.mimeType});
}
async function open(address, options = {}) {
  const context = await browser.newContext({deviceScaleFactor: 2, timezoneId: "America/Denver", ...options});
  context.setDefaultTimeout(10000);
  await context.route("**/*", route => {
    const request = route.request(), url = new URL(request.url());
    const origin = new URL(address).origin;
    const headers = {"Access-Control-Allow-Origin": origin, "Access-Control-Allow-Credentials": "true", "Access-Control-Allow-Methods": "*",
      "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Upload-Content-Type"};
    if (request.method() === "OPTIONS") return route.fulfill({status: 204, headers: {...headers, "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH"}});
    if (url.hostname.endsWith("googleapis.com")) return google(route, request, url, headers);
    if (url.hostname === "script.google.com") return route.fulfill({headers, json: backend.doPost({postData: {contents: request.postData()}})});
    if (url.hostname === "signin.charlesmaus.com") {
      if (url.pathname === "/start") { allowed = true; return route.fulfill({contentType: "text/html", body: "<script>window.close()</script>"}); }
      if (url.pathname === "/google") {
        const {need} = JSON.parse(request.postData());
        return route.fulfill({headers, json: {signedIn: true, ...(need === "mail" || allowed ? {token: "t", expires: Date.now() + 3600000} : {needed: true})}});
      }
      const app = new URL(address).hostname.split(".")[0];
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
const app = "https://letters.charlesmaus.com/", inbox = "https://email.charlesmaus.com/", hub = "https://login.charlesmaus.com/";
const computer = {viewport: {width: 1280, height: 900}}, phone = {viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true};
const shot = async (page, name, options) => { if (process.env.SHOTS) await page.screenshot({path: process.env.SHOTS + "/" + name + ".png", ...options}); };
const fits = async page => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "The page is wider than the screen");
const titles = page => page.locator('[data-block="letters"] li strong').allTextContents();
const chips = page => page.locator(".letters-topics button").allTextContents();
try {
  let page = await open(app, computer);
  await page.getByText("Nothing is filed yet.").waitFor();
  const editor = page.locator("#editor"), reader = page.locator("#reader");
  const closed = part => part.waitFor({state: "hidden"});
  // A paper with two files. The second upload stops, and trying again doesn't save the first one twice.
  await page.getByRole("button", {name: "File a paper"}).click();
  await editor.locator("input[type=file]").setInputFiles([{name: "Lease 2026.pdf", mimeType: "application/pdf", buffer: pdf}, {name: "Signature page.png", mimeType: "image/png", buffer: png}]);
  assert.equal(await editor.getByLabel("Name").inputValue(), "Lease 2026");
  await editor.getByLabel("Topic").fill("Home");
  await editor.getByLabel("Who it’s from").fill("Aspen Apartments");
  await editor.getByLabel("Date on it").fill(shift(-40));
  assert.equal(await editor.getByLabel("How often").isVisible(), false);
  await editor.getByLabel("Remind me on").fill(shift(-1));
  await editor.getByLabel("What to do").fill("Tell them if I’m staying");
  await editor.getByLabel("How often").selectOption("yearly");
  uploadFails = 1;
  await editor.getByRole("button", {name: "Save"}).click();
  await editor.getByText("Upload stopped").waitFor();
  await editor.getByRole("button", {name: "Save"}).click();
  await closed(editor);
  assert.deepEqual(uploads.map(file => file.name), ["Lease 2026.pdf", "Signature page.png"]);
  assert.equal(new Set(uploads.map(file => file.parents[0])).size, 1);
  assert.equal(driveFiles.get(uploads[0].parents[0]).name, "Letters to file");
  assert.deepEqual(driveFiles.get("uploaded_1").bytes, pdf);
  // Opening it shows the picture.
  await page.getByRole("button", {name: "Open Lease 2026"}).last().click();
  await reader.getByRole("img", {name: "Signature page.png"}).waitFor();
  assert.equal(await reader.locator("a").first().getAttribute("href"), "https://drive.google.com/file/d/uploaded_1/view?authuser=letters-browser%40example.com");
  await reader.getByRole("button", {name: "Close"}).click();

  // Filing an email with its attachment. The picture inside its text is left out.
  let box = await open(inbox, computer);
  await box.getByRole("button", {name: /Your car policy/}).click();
  await box.getByRole("button", {name: "File this email"}).click();
  const filer = box.locator("#filer");
  assert.equal(await filer.getByLabel("Name").inputValue(), "Your car policy renews soon");
  assert.deepEqual(await filer.locator("#file-attachments label").allTextContents(), ["Policy.pdf"]);
  await box.waitForFunction(() => document.querySelectorAll("#file-topics option").length === 1);
  await filer.getByLabel("Topic").fill("Car");
  await filer.getByLabel("Remind me on").fill(shift(3));
  await filer.getByLabel("What to do").fill("Compare prices");
  await shot(box, "file-email");
  await filer.getByRole("button", {name: "File it"}).click();
  await box.getByText("Filed under Car.").waitFor();
  assert.equal(uploads.length, 3);
  await box.getByRole("button", {name: "File this email"}).click();
  await filer.getByText("already filed under Car").waitFor();
  await filer.getByRole("button", {name: "Cancel"}).click();
  await box.context().close();
  // On a phone, with a very long email.
  box = await open(inbox, phone);
  await box.getByRole("button", {name: /Long letter/}).click();
  await box.getByRole("button", {name: "File this email"}).click();
  assert.equal(await box.locator("#file-attachments").isVisible(), false);
  await box.locator("#filer").getByLabel("Topic").fill("Health");
  await fits(box);
  await shot(box, "phone-file-email");
  await box.getByRole("button", {name: "File it"}).click();
  await box.getByText("Filed under Health.").waitFor();
  const address = await box.getByRole("link", {name: "Open it in Letters to file"}).getAttribute("href");
  await box.context().close();
  page = await open(address, computer);
  await page.locator("#reader").getByText("only the first part is saved").waitFor();
  await page.locator("#reader .letters-words").getByText("Plenty of words.").waitFor();
  await page.locator("#reader").getByRole("button", {name: "Close"}).click();

  // Topics, and searching the words of an email.
  assert.deepEqual(await chips(page), ["All (3)", "Car (1)", "Health (1)", "Home (1)"]);
  await page.locator("#search").fill("qx-4471");
  await page.waitForFunction(() => document.querySelectorAll('[data-block="letters"] li strong').length === 1);
  assert.deepEqual(await titles(page), ["Your car policy renews soon"]);
  await page.locator("#search").fill("aspen");
  assert.deepEqual(await titles(page), ["Lease 2026"]);
  await page.locator("#search").fill("");
  await page.getByRole("button", {name: "Health (1)"}).click();
  assert.deepEqual(await titles(page), ["Long letter"]);
  await page.getByRole("button", {name: "Rename the topic Health"}).click();
  await page.locator("#editor").getByLabel("New name").fill("Doctor");
  await page.locator("#editor").getByRole("button", {name: "Save"}).click();
  await page.getByRole("button", {name: "Doctor (1)", pressed: true}).waitFor();
  await page.getByRole("button", {name: "All (3)"}).click();
  await fits(page);
  await shot(page, "computer");
  await page.getByRole("button", {name: "Open Your car policy renews soon"}).last().click();
  await page.locator("#reader .letters-words").getByText("QX-4471").waitFor();
  await shot(page, "reader");
  await page.locator("#reader").getByRole("button", {name: "Close"}).click();

  // Today lists both reminders.
  let home = await open(hub + "#today", {viewport: {width: 1280, height: 1000}});
  const lines = home.locator("#everyday-today li");
  await lines.filter({hasText: "Lease 2026"}).waitFor();
  assert.deepEqual(await lines.locator("a").allTextContents(), ["Lease 2026", "Your car policy renews soon"]);
  assert.match(await lines.first().textContent(), /Tell them if I’m staying · /);
  await shot(home, "today");
  await home.context().close();

  page = await open(app, phone);
  await page.getByText("1 day late").waitFor();
  await fits(page);
  await shot(page, "phone", {fullPage: true});
  await page.getByRole("button", {name: "File a paper"}).click();
  await fits(page);
  await shot(page, "phone-add");
  await page.locator("#editor").getByRole("button", {name: "Cancel"}).click();
  // Done moves a yearly reminder on, and it can be undone.
  await page.getByRole("button", {name: "Mark the reminder for Lease 2026 as done"}).click();
  await page.getByText("The next reminder is set.").waitFor();
  assert.equal(await page.getByText("1 day late").count(), 0);
  await page.getByRole("button", {name: "Undo"}).click();
  await page.getByText("1 day late").waitFor();

  // A file handed over by another app.
  page = await open(app + "?file=scanned_file1", {...computer, colorScheme: "dark"});
  await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
  const add = page.locator("#editor");
  await add.getByRole("link", {name: "Scan of warranty.pdf"}).waitFor();
  assert.equal(await add.getByLabel("Name").inputValue(), "Scan of warranty");
  await add.getByLabel("Topic").fill("home");
  await shot(page, "dark");
  await add.getByRole("button", {name: "Save"}).click();
  await page.getByRole("button", {name: "Home (2)"}).waitFor();
  await page.getByRole("button", {name: "Edit Scan of warranty"}).click();
  await add.getByRole("button", {name: "Delete"}).click();
  await page.getByRole("button", {name: "Home (1)"}).waitFor();
  assert.ok(driveFiles.has("scanned_file1"));
  assert.deepEqual(errors, []);
  console.log("Passed: filing papers and emails, topics, search, reminders, phone layout and Today.");
} finally {
  await browser.close();
}
