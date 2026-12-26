// Goes offline and back in a real browser, against the built files. Google, the
// sign-in service and Apps Script are stand-ins. Build the app first, then run
// node offline/test.mjs document (or presentation, spreadsheet).
import {createServer} from "node:https";
import {execFileSync} from "node:child_process";
import {createRequire} from "node:module";
import {existsSync, mkdtempSync, readFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {fileURLToPath} from "node:url";
import assert from "node:assert/strict";

process.chdir(fileURLToPath(new URL("..", import.meta.url)));
const app = process.argv[2], shots = process.env.SHOTS;
const {chromium} = createRequire(process.cwd() + "/" + app + "-pages/package.json")("playwright-core");
const {unzipSync, strFromU8} = createRequire(process.cwd() + "/document-pages/package.json")("fflate");
const base = "https://" + app + ".charlesmaus.com/", email = "test@example.com";
const types = {html: "text/html", js: "text/javascript", css: "text/css", svg: "image/svg+xml", png: "image/png", webmanifest: "application/manifest+json", wasm: "application/wasm"};
const csp = readFileSync(app + "-pages/public/_headers", "utf8").split("Content-Security-Policy: ")[1].trim();
const kind = {document: "document", presentation: "presentation", spreadsheet: "spreadsheet"}[app];

// What the stand-in services say and what they received.
const net = {down: false, hang: false, signedIn: true, refused: null, signouts: 0, release: "", version: "7"};
const uploads = [], requests = [];
const file = (id, name) => ({id, name, version: net.version, mimeType: "application/vnd.google-apps." + kind, modifiedTime: "2026-01-0" + uploads.length % 9 + "T00:00:00Z", capabilities: {canEdit: true}});
const temp = mkdtempSync(tmpdir() + "/cm-offline-");
execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", temp + "/key", "-out", temp + "/cert", "-days", "1", "-subj", "/CN=test"], {stdio: "ignore"});
const server = createServer({key: readFileSync(temp + "/key"), cert: readFileSync(temp + "/cert")}, async (req, res) => {
  if (net.down) return req.socket.destroy();
  if (net.hang) return;
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = Buffer.concat(chunks), url = new URL(req.url, "https://" + req.headers.host.split(":")[0]);
  requests.push(url.href);
  const cors = {"Access-Control-Allow-Origin": base.slice(0, -1), "Access-Control-Allow-Credentials": "true", "Access-Control-Allow-Headers": "content-type, authorization", "Access-Control-Allow-Methods": "GET, POST, PATCH"};
  const json = (value, cookie) => { res.writeHead(200, {...cors, "Content-Type": "application/json", ...(cookie && {"Set-Cookie": cookie})}); res.end(JSON.stringify(value)); };
  if (req.method === "OPTIONS") { res.writeHead(204, cors); return res.end(); }
  const device = age => "cm-device=code-1; Domain=charlesmaus.com; Path=/; Secure; SameSite=Lax; Max-Age=" + age;
  if (url.hostname === "signin.charlesmaus.com") {
    if (url.pathname === "/signout") { net.signouts++; net.signedIn = false; return json({}, device(0)); }
    if (!net.signedIn) return json({signedIn: false}, device(0));
    if (url.pathname === "/session") return json({signedIn: true, token: "session", email}, device(86400));
    if (url.pathname === "/google") return json({signedIn: true, token: "drive", expires: Date.now() + 3600000});
    if (url.pathname === "/access") return json({signedIn: true, email, appAccess: {[app]: true}, appVisibility: {[app]: true}});
    return json({signedIn: true});
  }
  if (url.hostname === "script.google.com") {
    if (net.refused) return json({error: net.refused});
    return json(net.signedIn ? {email, theme: "dark", appAccess: {[app]: true}} : {error: "Sign in again."});
  }
  if (url.hostname === "www.googleapis.com") {
    if (!url.pathname.startsWith("/upload/")) return json(url.pathname.endsWith("/files") ? {files: []} : file(url.pathname.split("/").pop(), "Drive file"));
    const head = JSON.parse(body.toString("latin1").split("\r\n\r\n")[1].split("\r\n")[0]);
    const zip = body.subarray(body.indexOf("PK\x03\x04"), body.lastIndexOf("\r\n--"));
    uploads.push({method: req.method, name: head.name, files: unzipSync(new Uint8Array(zip))});
    return json(file(req.method === "POST" ? "file" + uploads.length : url.pathname.split("/").pop(), head.name));
  }
  if (url.origin + "/" !== base) { res.writeHead(404); return res.end(); }
  const path = app + "-pages/dist" + (url.pathname === "/" ? "/index.html" : url.pathname), found = existsSync(path);
  let content = readFileSync(found ? path : app + "-pages/dist/index.html");
  // A pretend new release: only the page and sw.js differ.
  if (net.release && url.pathname === "/") content = content.toString().replace("</body>", net.release + "</body>");
  if (net.release && url.pathname === "/assets/sw.js") content = content.toString().replace(/VERSION = "\w+"/, 'VERSION = "newer"');
  res.writeHead(200, {"Content-Type": found ? types[path.split(".").pop()] || "application/octet-stream" : "text/html", "Content-Security-Policy": csp, "Cache-Control": "no-cache", "Service-Worker-Allowed": "/"});
  res.end(content);
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const browser = await chromium.launch({channel: "chrome", headless: true,
  args: ["--no-proxy-server", "--ignore-certificate-errors", "--host-resolver-rules=MAP * 127.0.0.1:" + server.address().port]});
const context = await browser.newContext({ignoreHTTPSErrors: true, viewport: {width: 1300, height: 820}, acceptDownloads: true, deviceScaleFactor: shots ? 2 : 1});
context.setDefaultTimeout(20000);
const errors = [], pages = [];
const connect = async on => {
  net.down = !on;
  if (!on) server.closeAllConnections();
  await context.setOffline(!on);
};
const open = async (address = base) => {
  const page = await context.newPage();
  pages.push(page);
  page.on("pageerror", error => errors.push(error.message));
  page.on("dialog", dialog => dialog.accept());
  await page.goto(address);
  return page;
};
const until = async (check, what, ms = 25000) => {
  for (const end = Date.now() + ms; Date.now() < end;) {
    if (await check()) return;
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  throw Error("Timed out: " + what);
};
const button = (page, name) => page.getByRole("button", {name, exact: true}).first();
const stateText = page => page.locator(app === "document" ? ".saveState" : "#state").innerText();
const saved = page => until(async () => /saved on this device/i.test(await stateText(page)), "saved on this device");
const isAway = page => page.evaluate(() => document.documentElement.hasAttribute("data-offline"));

// The steps that differ between the three editors.
const editor = {
  document: {
    ready: page => page.locator(".cmChecklist button:enabled").first().waitFor(),
    async write(page, title, text) {
      await page.locator(".docx-page").first().click({position: {x: 300, y: 130}});
      await page.keyboard.type(text);
      await page.locator(".saveState").filter({hasText: /saved on this device/i}).waitFor();
    },
    fresh: page => button(page, "New").click(),
    async reopen(page, title, text) {
      await page.getByTitle("Open a document").click();
      await page.locator(".items b").first().click();
      await page.getByText(text).first().waitFor();
    },
    async queue(page) { await button(page, "Google Drive").click(); await button(page, "Save to Google Drive when online").click(); },
    has: (upload, text) => strFromU8(upload.files["word/document.xml"]).replace(/<[^>]+>/g, "").includes(text)
  },
  presentation: {
    ready: page => page.locator("#board").waitFor(),
    async write(page, title, text) {
      await page.locator("#name").fill(title);
      const box = await page.locator("#board").boundingBox();
      await page.mouse.dblclick(box.x + box.width * .25, box.y + box.height * .4);
      await page.locator("#edit").fill(text);
      await page.locator("#notes").click();
      await page.waitForTimeout(300);
      await saved(page);
    },
    fresh: page => button(page, "New").click(),
    async reopen(page, title, text) {
      await button(page, "Open").click();
      await page.locator("#dialog").getByText(title).first().click();
      await until(async () => await page.locator("#name").inputValue() === title, title + " opened");
    },
    async queue(page) {
      await button(page, "Google Drive").click();
      await button(page, "Save as new Google Slides presentation when online").click();
      await page.getByText("will be saved once you’re back online").waitFor();
      if (shots) await page.screenshot({path: shots + "/" + app + "-waiting.png"});
      await button(page, "Close").click();
    },
    has: (upload, text) => strFromU8(upload.files["ppt/slides/slide1.xml"]).includes(text)
  },
  spreadsheet: {
    ready: page => page.locator("#grid canvas").first().waitFor().then(() => page.waitForTimeout(1500)),
    async write(page, title, text) {
      await page.locator("#title").fill(title);
      const box = await page.locator("#grid").boundingBox();
      await page.mouse.click(box.x + 88, box.y + 136);
      await page.waitForTimeout(200);
      await page.keyboard.type(text, {delay: 40});
      await page.keyboard.press("Enter");
      await page.waitForTimeout(300);
      await saved(page);
    },
    fresh: page => button(page, "New").click().then(() => page.waitForTimeout(800)),
    async reopen(page, title) {
      await button(page, "Open").click();
      await page.locator("#panel button").filter({hasText: title}).first().click();
      await until(async () => await page.locator("#title").inputValue() === title, title + " opened");
      await page.waitForTimeout(800);
    },
    async queue(page) {
      await button(page, "Google Drive").click();
      await button(page, "Save as new Google Sheet when online").click();
      await page.getByText("will be saved once you’re back online").waitFor();
      if (shots) await page.screenshot({path: shots + "/" + app + "-waiting.png"});
      await button(page, "Close").click();
    },
    has: (upload, text) => Object.entries(upload.files).some(([name, data]) => /sharedStrings|sheet1/.test(name) && strFromU8(data).includes(text))
  }
}[app];

try {
  // Without ever having signed in, offline opening is refused.
  net.signedIn = false;
  let page = await open();
  await page.getByText(/^Sign in to open/).waitFor();
  net.signedIn = true;
  await page.evaluate(() => sessionStorage.clear());
  await page.reload();
  await editor.ready(page);
  await editor.write(page, "Online draft", "Written online");
  await until(() => page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.active?.state === "activated"), "program files kept");
  const kept = await page.evaluate(async () => (await (await caches.open("cm-offline-files")).keys()).map(r => new URL(r.url)).map(u => u.pathname + u.search));
  assert(kept.every(path => /^\/(assets\/|mark\.svg|\?files|\?page=)/.test(path)), "only program files are stored");
  await page.close();
  console.log("Program files kept:", kept.length);

  // Opens with no internet in a new tab, and edits.
  await connect(false);
  page = await open();
  await editor.ready(page);
  assert(await isAway(page));
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), "dark", "keeps the Appearance choice");
  await editor.reopen(page, "Online draft", "Written online");
  assert.match(await stateText(page), /saved on this device/i);
  await editor.fresh(page);
  await editor.write(page, "Offline draft", "Written offline");
  if (shots) await page.screenshot({path: shots + "/" + app + "-offline.png"});
  await editor.queue(page);
  await saved(page);
  assert.equal(uploads.length, 0);
  // A second file waits too, then is closed so it is sent from its saved copy.
  await editor.fresh(page);
  await editor.write(page, "Second draft", "Also offline");
  await editor.queue(page);
  await editor.fresh(page);
  await editor.write(page, "Third draft", "Stays here");
  assert.deepEqual(errors, []);
  console.log("Opened and edited offline");

  // Back online with another file open: both waiting files are sent, once each.
  await connect(true);
  await until(async () => !await isAway(page), "back online");
  await until(() => uploads.length === 2, "two files sent");
  await page.locator("#offline-notice.shown").waitFor();
  assert.match(await page.locator("#offline-notice").innerText(), /2 files were sent/);
  if (shots) await page.screenshot({path: shots + "/" + app + "-back.png"});
  assert(uploads.some(upload => editor.has(upload, "Written offline")) && uploads.some(upload => editor.has(upload, "Also offline")));
  assert(uploads.every(upload => upload.method === "POST"));
  await page.close();
  page = await open();
  await editor.ready(page);
  await page.waitForTimeout(2500);
  assert.equal(uploads.length, 2, "nothing is sent twice");
  console.log("Closed files caught up after reconnecting");

  // Dropping out in the middle of editing keeps the editor open and sends the open file later.
  await connect(false);
  await until(() => isAway(page), "noticed the drop");
  await editor.write(page, "Dropped draft", "During the drop");
  await editor.queue(page);
  await connect(true);
  await until(() => uploads.length === 3, "open file sent");
  assert(editor.has(uploads[2], "During the drop"));
  await page.waitForTimeout(1500);
  console.log("Open file caught up after a dropped connection");

  if (app === "document") {
    // Linked files sync by themselves: one open, one closed since.
    await connect(false);
    await until(() => isAway(page), "noticed the drop");
    await page.locator(".docx-page").first().click({position: {x: 300, y: 130}});
    await page.keyboard.press("Control+End");
    await page.keyboard.type(" and closed later");
    await page.getByText("Offline — saved on this device, syncs to Google Drive later").waitFor();
    await saved(page);
    await page.waitForTimeout(1200);
    if (shots) await page.screenshot({path: shots + "/document-linked.png"});
    await editor.fresh(page);
    await connect(true);
    await until(() => uploads.length === 4, "linked file sent");
    assert(uploads[3].method === "PATCH" && editor.has(uploads[3], "and closed later"));
    await page.waitForTimeout(1500);
    // Online, leaving a draft right after typing still syncs it.
    await editor.reopen(page, "", "and closed later");
    await page.locator(".docx-page").first().click({position: {x: 300, y: 130}});
    await page.keyboard.press("Control+End");
    await page.keyboard.type(" then left");
    await editor.fresh(page);
    await until(() => uploads.some(upload => upload.method === "PATCH" && editor.has(upload, "then left")), "left draft sent");
    console.log("Linked Google Doc caught up after being closed");
  } else {
    // An original that changed in the meantime is never overwritten.
    await connect(false);
    await until(() => isAway(page), "noticed the drop");
    await button(page, "Google Drive").click();
    await button(page, "Update original when online").click();
    await page.getByText("will be updated once you’re back online").waitFor();
    await button(page, "Close").click();
    net.version = "8";
    await connect(true);
    await page.locator("#offline-notice").filter({hasText: "the original changed"}).waitFor();
    assert.equal(uploads.length, 3);
    // Otherwise it is updated.
    await editor.fresh(page);
    await connect(false);
    await until(() => isAway(page), "noticed the drop");
    await editor.reopen(page, "Second draft");
    net.version = "7";
    await button(page, "Google Drive").click();
    await button(page, "Update original when online").click();
    await button(page, "Close").click();
    await connect(true);
    await until(() => uploads.length === 4, "original updated");
    assert.equal(uploads[3].method, "PATCH");
    await page.waitForTimeout(1500);
    console.log("Originals update later, unless they changed");
  }

  // A shared live file says why it can't open.
  await connect(false);
  const shared = await open(base + "?live=" + "a".repeat(8) + "-aaaa-aaaa-aaaa-aaaaaaaaaaaa");
  await shared.getByText(/Shared live files need the internet/).waitFor();
  await shared.getByRole("link", {name: "Open my files"}).waitFor();
  await shared.close();
  await connect(true);

  // A connection that hangs still opens the app.
  net.hang = true;
  const slow = await open();
  await editor.ready(slow);
  assert(await isAway(slow));
  net.hang = false;
  server.closeAllConnections();
  await slow.close();
  console.log("Shared files explain themselves, and a hanging connection opens offline");

  // A new release replaces the kept page.
  net.release = "<i id=newer></i>";
  let next = await open();
  await editor.ready(next);
  await until(() => next.evaluate(async () => Boolean(await (await caches.open("cm-offline-files")).match("/?page=newer"))), "new release kept");
  await until(() => next.evaluate(async () => (await (await caches.open("cm-offline-files")).keys()).filter(r => r.url.includes("?page=")).length === 1), "old page removed");
  await next.close();
  await connect(false);
  next = await open();
  await editor.ready(next);
  assert.equal(await next.locator("#newer").count(), 1);
  await next.close();
  console.log("New releases are kept for offline use");

  // CM Apps ending access still closes the editor, after saving.
  await connect(true);
  await page.bringToFront();
  await until(async () => !await isAway(page), "back online");
  net.refused = "This app is turned off.";
  await page.evaluate(() => dispatchEvent(new Event("online")));
  await page.getByText("This app is turned off.").waitFor();
  assert(await page.locator("#root").isHidden());
  net.refused = null;

  // Signing out ends offline opening, even when it happens in another app or offline.
  next = await open();
  await editor.ready(next);
  await context.clearCookies({name: "cm-device"}); // What the service does when another app signs out.
  await connect(false);
  const locked = await open();
  await locked.getByText(/^You’re offline\. Connect to the internet/).waitFor();
  await locked.close();
  await connect(true);
  await next.close();
  next = await open();
  await editor.ready(next);
  await connect(false);
  await until(() => isAway(next), "noticed the drop");
  await next.evaluate(() => document.getElementById("sign-out").click());
  await next.getByText(/^You’re offline\. Connect to the internet/).waitFor();
  assert.equal(net.signouts, 0);
  await connect(true);
  await until(() => net.signouts === 1, "sign-out finished later");
  await next.getByText(/^Sign in to open/).waitFor();
  console.log("Signing out ends offline opening");
  assert.deepEqual(errors, []);
  console.log("\n" + app + ": offline mode passed");
} catch (error) {
  for (const [i, page] of pages.entries()) if (!page.isClosed()) await page.screenshot({path: temp + "/" + app + i + ".png"}).then(() => console.log(temp + "/" + app + i + ".png")).catch(() => {});
  console.log("Uploads", uploads.map(upload => [upload.method, upload.name]), "errors", errors);
  throw error;
} finally { await browser.close(); server.closeAllConnections(); server.close(); }
