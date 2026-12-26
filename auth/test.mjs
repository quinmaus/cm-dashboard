// Signs in through the real Worker, Apps Script code and app pages in a browser.
// Only Google is replaced. Build document-pages first, then run npm test here.
import {Miniflare, Response as MfResponse} from "miniflare";
import {createServer} from "node:https";
import {execFileSync} from "node:child_process";
import {createRequire} from "node:module";
import {createHash, createHmac} from "node:crypto";
import {existsSync, readFileSync, mkdtempSync} from "node:fs";
import {tmpdir} from "node:os";
import {extname} from "node:path";
import {fileURLToPath} from "node:url";
import assert from "node:assert/strict";
const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL("..", import.meta.url));
process.chdir(root);
const {chromium} = createRequire(root + "document-pages/package.json")("playwright-core");
const {context, records, authKey: signingKey} = require("../verify-sessions.cjs");
const email = "browser@example.com";

const google = {consents: [], refreshes: 0, valid: true, life: 3600, decline: false, grants: new Map(), refused: 0};
const jwt = claims => "x." + Buffer.from(JSON.stringify(claims)).toString("base64url") + ".x";
const scopeUrl = "https://www.googleapis.com/auth/";
async function outbound(request) {
  const url = new URL(request.url);
  if (url.hostname === "script.google.com") return MfResponse.json(context.doPost({postData: {contents: await request.text()}}));
  assert.equal(url.href, "https://oauth2.googleapis.com/token");
  const form = new URLSearchParams(await request.text());
  assert.equal(form.get("client_secret"), "test-secret");
  if (form.get("grant_type") === "refresh_token") {
    google.refreshes++;
    if (!google.valid) return MfResponse.json({error: "invalid_grant"}, {status: 400});
    return MfResponse.json({access_token: "access:" + form.get("scope").replace(scopeUrl, ""), expires_in: google.life});
  }
  const grant = google.grants.get(form.get("code"));
  assert.equal(createHash("sha256").update(form.get("code_verifier")).digest("base64url"), grant.challenge);
  return MfResponse.json({access_token: "unused", scope: grant.scope,
    refresh_token: grant.offline ? "refresh-secret" : undefined,
    id_token: jwt({aud: "test-client", iss: "https://accounts.google.com", sub: "sub-" + grant.email, email: grant.email,
      email_verified: true, exp: Date.now() / 1000 + 3600})});
}
const mf = new Miniflare({modules: true, scriptPath: "auth/worker.js", compatibilityDate: "2026-01-01",
  bindings: {CLIENT_ID: "test-client", CLIENT_SECRET: "test-secret", SIGNING_KEY: signingKey, TOKEN_KEY: "ab".repeat(32),
    SESSION_API: "https://script.google.com/macros/s/test/exec"},
  durableObjects: {VAULTS: {className: "Vault", useSQLite: true}}, outboundService: outbound});

const folders = {login: "docs", cal: "calendar-pages", email: "email-pages", checklist: "checklist-pages",
  messaging: "messaging-pages", schedule: "schedule-pages", document: "document-pages/dist"};
const types = {".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".wasm": "application/wasm"};
const gmailTokens = [];
async function serve(req, res) {
  const url = new URL(req.url, "https://" + req.headers.host.split(":")[0]);
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = Buffer.concat(chunks);
  const json = value => { res.writeHead(200, {"Content-Type": "application/json", "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*"}); res.end(JSON.stringify(value)); };
  if (url.hostname === "signin.charlesmaus.com") {
    const reply = await mf.dispatchFetch(url, {method: req.method, redirect: "manual", headers: req.headers, body: body.length ? body : undefined});
    const headers = Object.fromEntries([...reply.headers].filter(([name]) => name !== "set-cookie"));
    delete headers["content-encoding"]; delete headers["content-length"];
    res.writeHead(reply.status, {...headers, "Set-Cookie": reply.headers.getSetCookie()});
    return res.end(Buffer.from(await reply.arrayBuffer()));
  }
  if (url.hostname === "accounts.google.com") {
    const query = url.searchParams, scopes = query.get("scope").split(" ").filter(scope => scope.startsWith(scopeUrl));
    google.consents.push(scopes.map(scope => scope.slice(scopeUrl.length)).join());
    const back = new URL(query.get("redirect_uri"));
    back.searchParams.set("state", query.get("state"));
    if (scopes.length && google.decline) back.searchParams.set("error", "access_denied");
    else {
      const code = "code-" + google.consents.length;
      google.grants.set(code, {email: google.email || email, challenge: query.get("code_challenge"), scope: query.get("scope"), offline: query.get("access_type") === "offline"});
      back.searchParams.set("code", code);
    }
    res.writeHead(302, {Location: back.href}); return res.end();
  }
  if (req.method === "OPTIONS") return json({});
  if (url.hostname === "script.google.com") return json(context.doPost({postData: {contents: body.toString()}}));
  if (url.hostname === "gmail.googleapis.com") { gmailTokens.push(req.headers.authorization); return json({messages: []}); }
  if (url.hostname === "www.googleapis.com") {
    if (google.refused) { google.refused--; res.writeHead(401, {"Access-Control-Allow-Origin": "*"}); return res.end("{}"); }
    return json({files: [{id: "one", name: req.headers.authorization, modifiedTime: new Date().toISOString()}]});
  }
  const folder = folders[url.hostname.split(".")[0]];
  let path = folder + (url.pathname === "/" ? "/index.html" : url.pathname);
  // Checklist and Messages are published with the login page's copies of these files.
  if (["messaging-pages/login.js", "checklist-pages/config.js"].includes(path)) path = "docs/" + path.split("/")[1];
  if (!folder || !existsSync(path)) { res.writeHead(404); return res.end(); }
  const headers = {"Content-Type": types[extname(path)] || "application/octet-stream"};
  if (folder.startsWith("document")) headers["Content-Security-Policy"] = readFileSync("document-pages/public/_headers", "utf8").split("Content-Security-Policy: ")[1].trim();
  res.writeHead(200, headers); res.end(readFileSync(path));
}
const temp = mkdtempSync(tmpdir() + "/cm-auth-");
execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", temp + "/key", "-out", temp + "/cert", "-days", "1", "-subj", "/CN=test"], {stdio: "ignore"});
const server = createServer({key: readFileSync(temp + "/key"), cert: readFileSync(temp + "/cert")},
  (req, res) => serve(req, res).catch(error => { console.error(req.url, error); res.writeHead(500); res.end(); }));
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const browser = await chromium.launch({headless: true, ...(process.env.CHROME ? {executablePath: process.env.CHROME} : {channel: "chrome"}),
  args: ["--no-proxy-server", "--ignore-certificate-errors", "--host-resolver-rules=MAP * 127.0.0.1:" + server.address().port]});
const site = name => "https://" + name + ".charlesmaus.com/";
const fresh = async () => {
  const made = await browser.newContext({ignoreHTTPSErrors: true});
  made.setDefaultTimeout(15000);
  return made;
};
const open = async (where, address) => {
  const page = await where.newPage();
  page.on("pageerror", error => console.error(page.url(), error.message));
  await page.goto(address);
  return page;
};
const policy = change => {
  const key = context.platformUserKey_(google.email || email);
  records.set(key, JSON.stringify({email: google.email || email, ...JSON.parse(records.get(key) || "{}"), ...change}));
};
const api = (path, headers, body = "{}") => mf.dispatchFetch("https://signin.charlesmaus.com" + path, {method: "POST", body, headers});
try {
  // The service answers only CM Apps sites.
  const jsonType = {"Content-Type": "application/json"};
  assert.equal((await api("/session", {...jsonType, Origin: "https://evil.example"})).status, 403);
  assert.equal((await api("/session", {...jsonType, Origin: "https://files.charlesmaus.com"})).status, 403);
  assert.equal((await api("/session", {"Content-Type": "text/plain", Origin: "https://email.charlesmaus.com"})).status, 405);
  assert.deepEqual(await (await api("/session", {...jsonType, Origin: "https://email.charlesmaus.com"})).json(), {signedIn: false});
  const forged = Buffer.from(JSON.stringify({email, sid: "x", expires: Date.now() + 1e6})).toString("base64url") + "." + "A".repeat(43);
  assert.deepEqual(await (await api("/session", {...jsonType, Origin: "https://email.charlesmaus.com", Cookie: "__Host-cm-session=" + forged})).json(), {signedIn: false});
  const away = await mf.dispatchFetch("https://signin.charlesmaus.com/callback?code=x&state=" + "a".repeat(32));
  assert.equal(away.status, 400);
  const check = value => mf.dispatchFetch("https://signin.charlesmaus.com/verify", {method: "POST", body: value});
  const claims = Buffer.from(JSON.stringify({email, expires: Date.now() + 1e6})).toString("base64url");
  const mac = purpose => createHmac("sha256", signingKey).update(purpose + "." + claims).digest("base64url");
  assert.equal((await check(claims + "." + mac("assertion"))).status, 204);
  assert.equal((await check(claims + "." + mac("session"))).status, 403);
  assert.equal((await check("junk")).status, 403);
  console.log("Passed: other sites, forged cookies and stray callbacks are refused.");

  policy({calInvited: true, checklistInvited: true, messagingInvited: true, emailInvited: true, documentInvited: true});
  const main = await fresh();
  const mail = await open(main, site("email"));
  await mail.locator("#sign-in").click();
  await mail.locator("#mailbox").waitFor();
  assert.equal(mail.url(), site("email"));
  assert.deepEqual(google.consents, ["", "drive.file,calendar.events.owned,gmail.modify"]);
  assert.equal(gmailTokens[0], "Bearer access:gmail.modify");
  assert.equal(await mail.locator("#connect").isVisible(), false);
  console.log("Passed: one sign-in, one permission screen, and Email opens without Connect Gmail.");

  // New tabs open signed in, with Drive and Calendar ready.
  const doc = await open(main, site("document"));
  await doc.locator(".saveState").waitFor({timeout: 30000});
  // Document may open offline while this browser stays signed in.
  const mayOpenOffline = () => doc.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem("cm-offline.account") || "{}");
    return Boolean(saved.device) && document.cookie.includes("cm-device=" + saved.device);
  });
  assert.equal(await mayOpenOffline(), true);
  assert(!(await doc.evaluate(() => document.cookie)).includes(email.split("@")[0]));
  google.refused = 1;
  await doc.getByRole("button", {name: "Google Drive", exact: true}).click();
  await doc.getByText("Bearer access:drive.file").waitFor();
  assert.equal(await doc.getByRole("button", {name: "Connect Google Drive"}).count(), 0);
  const cal = await open(main, site("cal"));
  await cal.locator("#account", {hasText: email}).waitFor();
  assert.equal(await cal.evaluate(() => cmSession.google("calendar")), "access:calendar.events.owned");
  assert.match(await cal.evaluate(() => cmSession.google("mail").catch(error => error.message)), /cannot use/);
  const list = await open(main, site("checklist"));
  await list.waitForFunction(() => sessionStorage.getItem("cm-apps.session"));
  const inbox = await open(main, site("messaging"));
  await inbox.waitForFunction(() => sessionStorage.getItem("cm-apps.session"));
  assert.equal(await inbox.evaluate(() => cmSession.google("send")), "access:gmail.modify");
  assert.equal(google.consents.length, 2);
  console.log("Passed: Document, Calendar, Checklist and Messages open in new tabs with no extra prompt.");

  // An expired app session renews itself.
  const expired = context.signSession_({email, app: "checklist", expires: Date.now() - 1});
  await list.evaluate(token => sessionStorage.setItem("cm-apps.session", token), expired);
  assert.equal(await list.evaluate(() => cmSession.request("list").then(result => Array.isArray(result.tasks))), true);
  console.log("Passed: an expired app session renews by itself.");

  // Signing out of one app signs out the others.
  await mail.locator("#logout").click();
  await mail.locator("#sign-in").waitFor();
  await list.waitForTimeout(500);
  assert.equal(await mayOpenOffline(), false);
  assert.match(await list.evaluate(() => cmSession.request("list").catch(error => error.message)), /Sign in/);
  await cal.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await cal.locator("#sign-in").waitFor();
  const again = await open(main, site("email"));
  await again.locator("#sign-in").waitFor();
  console.log("Passed: signing out of one app signs out every app.");

  // Signing back in needs no new permission, and returns to the same address.
  await again.goto(site("cal") + "?view=week#x");
  await again.locator("#sign-in").click();
  await again.locator("#account", {hasText: email}).waitFor();
  assert.equal(again.url(), site("cal") + "?view=week#x");
  assert.equal(google.consents.length, 3);
  console.log("Passed: signing back in asks for no new permission.");

  // The menu's Sign out button is under Quick Add in every app, and ends every session.
  const menuPages = [];
  for (const name of ["login", "cal", "checklist", "messaging", "email", "document"]) {
    const menuPage = await open(main, site(name));
    const signOut = menuPage.locator(".site-links .site-sign-out");
    await signOut.waitFor();
    const above = await menuPage.locator(".site-links .site-action").boundingBox();
    const below = await signOut.boundingBox();
    assert(below.y >= above.y + above.height && Math.abs(below.x - above.x) < 1 && Math.abs(below.width - above.width) < 1, name + ": Sign out is under Quick Add");
    assert.equal(await signOut.count(), 1);
    menuPages.push(menuPage);
  }
  await menuPages[0].locator(".site-sign-out").click();
  await menuPages[0].locator("#sign-in").waitFor();
  assert.equal(await menuPages[0].locator(".site-sign-out").count(), 0);
  await menuPages[4].reload();
  await menuPages[4].locator("#sign-in").waitFor();
  assert.equal(await menuPages[4].locator(".site-sign-out").count(), 0);
  console.log("Passed: the menu's Sign out button signs out every app and only shows while signed in.");

  // Declining Gmail still signs in.
  const ended = await fresh();
  google.email = "second@example.com";
  policy({emailInvited: true});
  google.decline = true;
  const second = await open(ended, site("email"));
  await second.locator("#sign-in").click();
  await second.locator("#connect").waitFor();
  assert.equal(await second.locator("#identity").textContent(), "second@example.com");
  // Someone without Quick Add can still sign out from the menu.
  await second.locator(".site-sign-out").waitFor();
  assert.equal(await second.locator(".site-links .site-action").isVisible(), false);
  google.decline = false; google.life = 200;
  const count = google.consents.length;
  await second.locator("#connect").click();
  await second.locator("#mailbox").waitFor();
  assert.deepEqual(google.consents.slice(count), ["gmail.modify"]);
  console.log("Passed: declining Gmail still signs in, and Connect Gmail asks once.");

  // When Google ends the permission, Email offers Connect Gmail again.
  google.valid = false;
  await second.reload();
  await second.locator("#connect").waitFor();
  google.valid = true;
  await second.locator("#connect").click();
  await second.locator("#mailbox").waitFor();
  console.log("Passed: a permission ended by Google is asked for again.");

  // A different Google account in the permission window is refused.
  google.email = "third@example.com";
  const wrong = await open(ended, "https://signin.charlesmaus.com/start?app=email&need=mail");
  await wrong.getByText("Different Google account").waitFor();
  // Returning to another site is not possible.
  google.email = "second@example.com";
  const elsewhere = await open(ended, "https://signin.charlesmaus.com/start?app=email&return=" + encodeURIComponent("https://evil.example/"));
  assert.equal(elsewhere.url(), site("email"));
  console.log("Passed: account mix-ups and outside return addresses are refused.");

  // The owner turns apps off on phones in Administration, and computers keep them.
  const signIn = async (where, address) => {
    const page = await open(where, site("login"));
    google.email = address;
    await page.locator("#sign-in").click();
    await page.locator("#sign-out").waitFor({state: "attached"});
    return page;
  };
  const computer = await fresh();
  await (await signIn(computer, "owner@example.com")).close();
  const adminPage = await open(computer, site("login") + "admin.html#app-availability");
  for (const name of ["Document", "Schedule"]) await adminPage.getByLabel("Turn off " + name + " on phones").check();
  if (process.env.SHOTS) await adminPage.screenshot({path: process.env.SHOTS + "/admin-apps.png", fullPage: true});
  await adminPage.getByRole("button", {name: "Save availability"}).click();
  await adminPage.getByText("Changes saved.").waitFor();
  const phone = await browser.newContext({ignoreHTTPSErrors: true, viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true, deviceScaleFactor: 2});
  phone.setDefaultTimeout(15000);
  const phoneHome = await signIn(phone, "owner@example.com");
  await phoneHome.locator('[data-app-link="email"]').waitFor({state: "attached"});
  assert.equal(await phoneHome.locator('[data-app-link="document"]').count(), 0);
  await phoneHome.getByRole("button", {name: "Menu", exact: true}).click();
  if (process.env.SHOTS) await phoneHome.screenshot({path: process.env.SHOTS + "/phone-menu.png"});
  for (const name of ["document", "schedule"]) {
    const page = await open(phone, site(name));
    await page.getByText("This app is turned off on phones. You can still use it on a computer.").first().waitFor();
    assert.equal(await page.locator("#sign-in").isVisible(), false);
    if (process.env.SHOTS) await page.screenshot({path: process.env.SHOTS + "/phone-" + name + ".png"});
  }
  // Notification preferences are separate too. Group Spaces opens over the homepage.
  await phoneHome.keyboard.press("Escape");
  await phoneHome.evaluate(() => { location.hash = "#spaces"; });
  await phoneHome.getByText("Notification preferences").click();
  const polls = phoneHome.locator("#notification-preferences [name=polls]");
  await polls.uncheck();
  await phoneHome.getByRole("button", {name: "Save preferences"}).click();
  await phoneHome.getByText("Preferences saved.").waitFor();
  if (process.env.SHOTS) await phoneHome.locator("#spaces").screenshot({path: process.env.SHOTS + "/phone-spaces.png"});
  await phoneHome.locator("#spaces-window .home-window-close").click();
  // Appearance on the phone leaves the computer alone, and the closed app didn't sign the phone out.
  await phoneHome.getByRole("button", {name: "Menu", exact: true}).click();
  await phoneHome.getByLabel("Appearance").selectOption("dark");
  await phoneHome.locator('html[data-theme="dark"]').waitFor();
  await phoneHome.reload();
  await phoneHome.locator('html[data-theme="dark"]').waitFor();
  const computerHome = await open(computer, site("login") + "#spaces");
  await computerHome.locator("#notification-preferences [name=polls]:checked").waitFor({state: "attached"});
  await computerHome.locator("#spaces-window .home-window-close").click();
  await computerHome.locator(".site-links summary", {hasText: "Suite"}).click();
  await computerHome.locator('[data-app-link="document"]').waitFor();
  assert.equal(await computerHome.locator("html").getAttribute("data-theme"), "light");
  await (await open(computer, site("document"))).locator("#root").waitFor();
  // One person's restrictions, and all of CM Apps, on phones only.
  await adminPage.locator("#admin-action").selectOption("user-accounts");
  await adminPage.locator("#user-accounts [name=email]").fill(email);
  await adminPage.getByLabel("Temporarily restrict Calendar on phones").check();
  if (process.env.SHOTS) await adminPage.screenshot({path: process.env.SHOTS + "/admin-user.png", fullPage: true});
  await adminPage.getByRole("button", {name: "Save user access"}).click();
  await adminPage.getByText("Changes saved.").waitFor();
  assert.equal(await adminPage.getByLabel("Temporarily restrict Calendar on phones").isChecked(), true);
  assert.equal(await adminPage.getByLabel("Temporarily restrict Calendar on computers").isChecked(), false);
  await adminPage.locator("#admin-action").selectOption("system-availability");
  adminPage.once("dialog", dialog => dialog.accept());
  await adminPage.getByRole("button", {name: "Temporarily disable CM Apps on phones"}).click();
  await adminPage.getByRole("button", {name: "Re-enable CM Apps on phones"}).waitFor();
  if (process.env.SHOTS) await adminPage.screenshot({path: process.env.SHOTS + "/admin-system.png", fullPage: true});
  await adminPage.setViewportSize({width: 390, height: 844});
  for (const action of ["app-availability", "user-accounts"]) {
    await adminPage.locator("#admin-action").selectOption(action);
    assert.ok(await adminPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth), action + " fits a phone");
    assert.ok(await adminPage.locator("#" + action + " table").evaluate(table => table.offsetWidth <= table.parentElement.clientWidth), action + " table fits");
    if (process.env.SHOTS) await adminPage.screenshot({path: process.env.SHOTS + "/small-" + action + ".png", fullPage: true});
  }
  console.log("Passed: apps, restrictions and Appearance are separate for phones and computers.");
} finally {
  await browser.close();
  server.close();
  await mf.dispose();
}
