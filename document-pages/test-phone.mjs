// Checks the phone layout and home-screen install against the built files. Run npm run build first.
import {chromium, devices} from "playwright-core";
import {existsSync, readFileSync} from "node:fs";
import {unzipSync, strFromU8} from "fflate";
import assert from "node:assert/strict";
const browser = await chromium.launch({channel: "chrome", headless: true});
const types = {js: "text/javascript", css: "text/css", svg: "image/svg+xml", png: "image/png", webmanifest: "application/manifest+json", wasm: "application/wasm"};
let page;
try {
  const context = await browser.newContext({...devices["Pixel 7"], acceptDownloads: true});
  const errors = [], served = [];
  await context.route("https://login.charlesmaus.com/sso.html", route => route.fulfill({contentType: "text/html",
    body: `<script>addEventListener("message", ({source,origin,data})=>source.postMessage({type:"cm-sso-response",id:data.id,session:{token:"test-only",email:"test@example.com"}},origin))</script>`}));
  await context.route("https://script.google.com/**", route => route.fulfill({json: {email: "test@example.com", theme: "light", appAccess: {document: true, cal: true}}}));
  const csp = readFileSync("public/_headers", "utf8").split("Content-Security-Policy: ")[1].trim();
  await context.route("https://document.charlesmaus.com/**", route => {
    const path = new URL(route.request().url()).pathname, file = "dist" + (path === "/" ? "/index.html" : path);
    served.push(path);
    // Cloudflare Pages answers a missing file with the home page.
    const found = existsSync(file);
    return route.fulfill({body: readFileSync(found ? file : "dist/index.html"), contentType: found && types[file.split(".").pop()] || "text/html",
      headers: {"Content-Security-Policy": csp, ...(path === "/assets/sw.js" && {"Service-Worker-Allowed": "/"})}});
  });
  page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on("pageerror", e => errors.push(e.message));
  await page.goto("https://document.charlesmaus.com/");
  const checklist = page.getByRole("button", {name: "Checklist", exact: true}), box = s => page.locator(s).first().boundingBox();
  await page.locator(".cmChecklist button:enabled").first().waitFor();
  const word = async () => {
    const event = page.waitForEvent("download");
    await page.getByTitle("Menu", {exact: true}).tap();
    await page.getByRole("button", {name: "Download Word file"}).tap();
    const xml = strFromU8(unzipSync(readFileSync(await (await event).path()))["word/document.xml"]);
    await page.locator(".cmDialog").waitFor({state: "detached"});
    await page.locator(".docx-pages").focus();
    return xml;
  };

  const {width, height} = page.viewportSize();
  assert(!await page.locator(".site-header").isVisible() && !await page.getByTestId("docx-editor-ruler-row").count());
  const top = (await box(".docx-editor__scroll-container")).y;
  assert(top < 120, "header takes " + top + "px");
  assert((await box(".docx-toolbar")).y > height - 80);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
  console.log("Phone layout OK");

  await page.locator(".docx-page").first().tap({position: {x: 160, y: 100}});
  await page.keyboard.type("Hello from a phone");
  await page.keyboard.press("Enter");
  await checklist.tap();
  await page.keyboard.type("Milk");
  await page.locator('.docx-toolbar [data-slot="text.bold"]').tap();
  await page.keyboard.type(" bold");
  const text = await page.locator(".docx-line").first().boundingBox();
  assert(text.x >= 0 && text.x < 30, "text starts at " + text.x);
  await page.locator(".saveState").filter({hasText: "Saved on this device"}).waitFor();
  let xml = await word();
  assert(xml.includes("Hello from a phone") && xml.includes("w14:checkbox") && xml.includes("<w:b"));
  assert(/w:w="12240"/.test(xml), "page size is unchanged");
  console.log("Typing, checklist, bold and Word download OK");

  for (let i = 0; i < 24; i++) await page.keyboard.press("Enter");
  await page.keyboard.type("Last line");
  await page.setViewportSize({width, height: 480}); // the keyboard opens
  await page.waitForTimeout(500);
  const caret = await box("[data-docx-caret]"), bar = await box(".docx-toolbar");
  assert(bar.y > 400 && bar.y + bar.height <= 480, "formatting bar sits above the keyboard");
  assert(caret.y > top && caret.y + caret.height <= bar.y, "caret stays in view");
  await page.setViewportSize({width, height});
  console.log("Keyboard room OK");

  await page.getByText("Insert", {exact: true}).first().tap();
  await page.locator(".docx-menubar").getByText("Table", {exact: true}).tap();
  const inside = r => r.x >= 0 && r.x + r.width <= width && r.y + r.height <= height;
  assert(inside(await box(".docx-menubar__menu")) && inside(await box(".docx-menubar__submenu-panel")), "menus fit the screen");
  await page.keyboard.press("Escape"); await page.keyboard.press("Escape");
  console.log("Menus open by tap and fit");

  await page.getByText("File", {exact: true}).first().tap();
  await page.getByText("Export", {exact: true}).first().tap();
  const exported = page.waitForEvent("download", {timeout: 20000});
  await page.getByText(/PDF/i).first().tap();
  const pdf = readFileSync(await (await exported).path()).toString("latin1");
  const size = pdf.match(/\/MediaBox\s*\[0 0 ([\d.]+) ([\d.]+)/).slice(1).map(Number).map(Math.round);
  assert.deepEqual(size, [612, 792]);
  console.log("PDF is full Letter size");

  await page.getByTitle("Menu", {exact: true}).tap();
  await page.getByRole("button", {name: "Find and headings"}).tap();
  await page.locator(".docx-nav__search-input:visible, .docx-nav [role=tab]:visible").first().waitFor();
  assert(await page.locator("#account-controls").count() === 1 && await page.locator(".site-header .site-links").count() === 1, "borrowed controls went back");
  console.log("Menu and find OK");

  const manifest = JSON.parse(readFileSync("dist/assets/app.webmanifest", "utf8"));
  for (const icon of manifest.icons) assert(existsSync("dist" + icon.src));
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForTimeout(1500);
  await page.reload();
  await page.locator(".cmChecklist button:enabled").first().waitFor();
  const kept = await page.evaluate(async () => (await (await caches.open("cm-document-files")).keys()).map(r => new URL(r.url).pathname));
  assert(kept.includes("/") && kept.some(p => p.endsWith(".js")));
  assert(kept.every(p => p === "/" || /^\/assets\/.+-[\w-]{8}\.\w+$/.test(p)), "only program files are stored");
  served.length = 0;
  await page.reload();
  await page.locator(".cmChecklist button:enabled").first().waitFor();
  assert(!served.some(p => /-[\w-]{8}\.js$/.test(p)), "program files came from the device");
  await page.getByTitle("Open a document").tap();
  await page.locator(".items b").first().tap();
  await page.getByText("Last line").first().waitFor();
  console.log("Reopens from stored files, draft recovered");

  assert.deepEqual(errors, []);
} catch (e) { await page?.screenshot({path: "test.png"}); throw e; }
finally { await browser.close(); }
