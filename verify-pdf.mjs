// Fills in, signs, merges and splits PDFs in a real browser, with a stand-in for sign-in and Google Drive,
// then reads the saved files back. Run node verify-pdf.mjs from the repository, with Playwright available.
import { createRequire } from "node:module";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { mockSignIn } from "./auth/mock.mjs";
import * as lib from "./pdf-pages/vendor/pdf-lib.min.mjs";
import * as engineless from "./pdf-pages/vendor/pdf.min.mjs";

const { chromium, devices } = createRequire(import.meta.url)("playwright");
const folder = fileURLToPath(new URL("pdf-pages/", import.meta.url));
const types = { html: "text/html", js: "text/javascript", mjs: "text/javascript", css: "text/css", wasm: "application/wasm", woff2: "font/woff2" };
const shots = process.env.SHOTS, keepFiles = process.env.OUT;
if (keepFiles) mkdirSync(keepFiles, { recursive: true });
engineless.GlobalWorkerOptions.workerSrc = new URL("pdf-pages/vendor/pdf.worker.min.mjs", import.meta.url).href;

// ---- PDFs to try ----

async function plain(label, count, turn = 0) {
  const doc = await lib.PDFDocument.create(), font = await doc.embedFont(lib.StandardFonts.Helvetica);
  for (let at = 1; at <= count; at++) {
    const page = doc.addPage([612, 792]);
    page.drawText(label + " page " + at, { x: 72, y: 700, size: 24, font });
    if (turn) page.setRotation(lib.degrees(turn));
  }
  // A link from the first page to the last one
  const [first, last] = [doc.getPages()[0], doc.getPages().at(-1)];
  first.node.set(lib.PDFName.of("Annots"), doc.context.obj([doc.context.register(doc.context.obj({ Type: "Annot", Subtype: "Link", Rect: [72, 600, 200, 620], P: first.ref, Dest: [last.ref, "Fit"] }))]));
  return Buffer.from(await doc.save());
}
async function form() {
  const doc = await lib.PDFDocument.create(), font = await doc.embedFont(lib.StandardFonts.Helvetica), page = doc.addPage([612, 792]), fields = doc.getForm();
  page.drawText("Volunteer form", { x: 72, y: 720, size: 24, font });
  for (const [name, y] of [["Full name", 660], ["City", 620]]) {
    page.drawText(name, { x: 72, y, size: 12, font });
    fields.createTextField(name).addToPage(page, { x: 180, y: y - 6, width: 240, height: 22, borderWidth: 1 });
  }
  page.drawText("Weekends", { x: 72, y: 580, size: 12, font });
  fields.createCheckBox("Weekends").addToPage(page, { x: 180, y: 576, width: 16, height: 16, borderWidth: 1 });
  const choice = fields.createDropdown("Shift");
  choice.addOptions(["Morning", "Evening"]);
  choice.addToPage(page, { x: 180, y: 530, width: 120, height: 22, borderWidth: 1 });
  page.drawText("Shift", { x: 72, y: 536, size: 12, font });
  page.drawText("Signed ______________________", { x: 72, y: 460, size: 12, font });
  doc.addPage([612, 792]).drawText("Rules for volunteers", { x: 72, y: 700, size: 24, font });
  return Buffer.from(await doc.save());
}
async function locked(options) {
  const doc = await lib.PDFDocument.load(await plain("Secret", 2));
  doc.encrypt(options);
  return Buffer.from(await doc.save());
}

// ---- Reading what was saved ----

async function read(bytes) {
  const doc = await engineless.getDocument({ data: new Uint8Array(bytes), standardFontDataUrl: folder + "vendor/standard_fonts/", verbosity: 0 }).promise;
  const pages = [];
  for (let at = 1; at <= doc.numPages; at++) {
    const page = await doc.getPage(at), { items } = await page.getTextContent();
    pages.push({ text: items.map(item => item.str).join(" "), rotate: page.rotate, items, notes: await page.getAnnotations(), view: page.view });
  }
  return { doc, pages, fields: await doc.getFieldObjects().then(found => found && (found instanceof Map ? Object.fromEntries(found) : found)) };
}
// Every piece of the file, unpacked, to be sure removed pages are really gone.
async function insides(bytes) {
  const doc = await lib.PDFDocument.load(bytes);
  return doc.context.enumerateIndirectObjects().map(([, object]) => {
    if (object instanceof lib.PDFRawStream) try { return Buffer.from(lib.decodePDFRawStream(object).decode()).toString("latin1"); } catch { return ""; }
    return String(object);
  }).join("\n");
}
const hex = text => Buffer.from(text, "latin1").toString("hex").toUpperCase();
function unzip(bytes) {
  const files = {};
  for (let at = 0; bytes.readUInt32LE(at) === 0x04034b50;) {
    const flags = bytes.readUInt16LE(at + 6), nameSize = bytes.readUInt16LE(at + 26), extra = bytes.readUInt16LE(at + 28), start = at + 30 + nameSize + extra;
    assert.equal(bytes.readUInt16LE(at + 8), 0, "files are stored as they are");
    let size = bytes.readUInt32LE(at + 18), next = start + size;
    if (flags & 8 && !size) { next = bytes.indexOf(Buffer.from([0x50, 0x4b, 7, 8]), start); size = next - start; next += 16; }
    files[bytes.toString("utf8", at + 30, at + 30 + nameSize)] = bytes.subarray(start, start + size);
    at = next;
  }
  return files;
}

// ---- The browser ----

async function mockDrive(context) {
  const files = new Map(), state = { files };
  let pending;
  await context.route("https://www.googleapis.com/**", route => {
    const request = route.request(), url = new URL(request.url()), id = url.pathname.split("/files/")[1];
    const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "*", "Access-Control-Expose-Headers": "Location" };
    const about = ({ body, ...file }) => ({ ...file, size: String(body.length) });
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    if (request.method() === "PUT") {
      const file = { ...pending, body: request.postDataBuffer(), modifiedTime: new Date().toISOString() };
      files.set(file.id, file);
      return route.fulfill({ headers, json: about(file) });
    }
    if (url.pathname.startsWith("/upload")) {
      pending = { id: id || "saved" + (files.size + 1), ...JSON.parse(request.postData()) };
      return route.fulfill({ headers: { ...headers, Location: "https://www.googleapis.com/upload/drive/v3/files?upload_id=1" } });
    }
    if (!id) return route.fulfill({ headers, json: { files: [...files.values()].map(about) } });
    const file = files.get(id);
    if (!file) return route.fulfill({ status: 404, headers, json: {} });
    return url.searchParams.get("alt") === "media" ? route.fulfill({ headers, contentType: "application/pdf", body: file.body }) : route.fulfill({ headers, json: about(file) });
  });
  return state;
}
export async function newPage(browser, options = {}) {
  const context = await browser.newContext({ viewport: { width: 1360, height: 860 }, acceptDownloads: true, ...options });
  await mockSignIn(context, "pdf");
  const apps = Object.fromEntries(["cal", "checklist", "messaging", "document", "presentation", "pdf", "diagrams"].map(app => [app, true]));
  await context.route("https://script.google.com/**", route => route.fulfill({ json: { email: "test@example.com", theme: options.theme || "light", appAccess: apps, layout: {}, banners: [], popups: [], requests: [] } }));
  await context.route("https://pdf.charlesmaus.com/**", route => {
    const name = new URL(route.request().url()).pathname.slice(1) || "index.html";
    return existsSync(folder + name) ? route.fulfill({ body: readFileSync(folder + name), contentType: types[name.split(".").pop()] || "application/octet-stream" }) : route.fulfill({ status: 404 });
  });
  const drive = await mockDrive(context), page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.errors = [];
  page.on("pageerror", error => page.errors.push(error.stack));
  page.on("console", message => { if (message.type() === "error" && !/status of 404/.test(message.text())) page.errors.push(message.text()); });
  await page.goto("https://pdf.charlesmaus.com/");
  await page.locator("#home").waitFor();
  return { context, page, drive };
}
const file = (name, buffer) => ({ name, mimeType: "application/pdf", buffer });
async function openFiles(page, start, ...files) {
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.locator("#starts button", { hasText: start }).click()]);
  await chooser.setFiles(files);
}
const idle = page => page.waitForFunction(() => !document.documentElement.hasAttribute("data-busy"));
async function download(page, press) {
  const [saved] = await Promise.all([page.waitForEvent("download"), press()]);
  const bytes = readFileSync(await saved.path()), name = saved.suggestedFilename();
  await idle(page);
  if (keepFiles) writeFileSync(keepFiles + "/" + name, bytes);
  return { bytes, name };
}
const save = page => download(page, async () => { await page.locator("#save > summary").click(); await page.locator("#download").click(); });
const tool = (page, name) => page.locator('#fill-tools [data-tool="' + name + '"]').click();
const sheet = (page, at = 0) => page.locator(".sheet").nth(at);
// Clicks a point given in the PDF's own points, from the top left of the page as shown.
async function clickAt(page, x, y, at = 0) {
  const scale = await sheet(page, at).evaluate(node => node.scale);
  await sheet(page, at).click({ position: { x: x * scale, y: y * scale } });
}
async function drawSignature(page) {
  const box = await page.locator("#pad").boundingBox();
  await page.mouse.move(box.x + 40, box.y + 80);
  await page.mouse.down();
  for (let at = 1; at <= 20; at++) await page.mouse.move(box.x + 30 + at * 12, box.y + 80 + Math.sin(at) * 45);
  await page.mouse.up();
  await page.locator("#signature-use").click();
}

const tests = {
  async "filling in a form, signing it and saving it"(browser, ok) {
    const { page, drive } = await newPage(browser), shot = name => shots && page.screenshot({ path: shots + "/" + name + ".png" });
    await shot("home");
    await openFiles(page, "Fill in", file("Volunteer form.pdf", await form()));
    await page.locator('.annotationLayer input[type="text"], .annotationLayer textarea').first().waitFor();
    const boxes = page.locator(".annotationLayer :is(input:not([type=checkbox]), textarea)");
    await boxes.nth(0).fill("Ana Pérez");
    await boxes.nth(1).fill("Denver");
    await page.locator(".annotationLayer input[type=checkbox]").check();
    await page.locator(".annotationLayer select").selectOption("Evening");
    await tool(page, "text");
    await clickAt(page, 300, 420);
    await page.keyboard.type("Line one");
    await page.keyboard.press("Enter");
    await page.keyboard.type("Line two");
    await page.keyboard.press("Escape");
    await tool(page, "check");
    await clickAt(page, 80, 380);
    await clickAt(page, 110, 380);
    await page.keyboard.press("Escape");
    await tool(page, "date");
    await clickAt(page, 420, 330);
    await tool(page, "signature");
    await page.locator("#signature-dialog").waitFor();
    await shot("signature");
    await drawSignature(page);
    await clickAt(page, 190, 325);
    assert.equal(await page.locator(".item").count(), 5);
    await shot("filled");
    const { bytes, name } = await save(page), result = await read(bytes), values = Object.fromEntries(Object.entries(result.fields).map(([key, parts]) => [key, parts.at(-1).value]));
    assert.equal(name, "Volunteer form.pdf");
    assert.equal(values["Full name"], "Ana Pérez");
    assert.equal(values.City, "Denver");
    assert.notEqual(values.Weekends, "Off");
    assert.equal([values.Shift].flat()[0], "Evening");
    for (const text of ["Line one", "Line two", new Date().toLocaleDateString("en-US")]) assert.ok(result.pages[0].text.includes(text), text);
    ok("form boxes keep what was typed, and still work in the saved PDF");
    const line = result.pages[0].items.find(item => item.str === "Line one");
    assert.ok(Math.abs(line.transform[4] - 300) < 1.5 && Math.abs(line.transform[5] - (792 - 420 - 4)) < 4, line.transform.join());
    ok("text lands where it was clicked");

    // Locked
    await page.locator("#save > summary").click();
    await page.locator("#lock").check();
    const flat = await download(page, () => page.locator("#download").click()), closed = await read(flat.bytes);
    assert.equal(closed.fields, null);
    assert.ok(closed.pages[0].text.includes("Ana Pérez") && closed.pages[0].text.includes("Evening"));
    ok("locking draws the boxes onto the page");

    await page.locator("#save > summary").click();
    await page.locator("#save-drive").click();
    await page.getByText("to Google Drive.").waitFor();
    assert.equal(drive.files.size, 1);
    await page.locator("#title").fill("Finished form");
    await page.locator("#save > summary").click();
    await page.locator("#save-drive").click();
    await page.getByText("Saved “Finished form.pdf”").waitFor();
    assert.deepEqual([...drive.files.values()].map(one => one.name), ["Finished form.pdf"]);
    assert.equal((await read([...drive.files.values()][0].body)).pages.length, 2);
    await page.locator("#back").click();
    await page.getByRole("button", { name: /Finished form/ }).click();
    await page.locator(".annotationLayer").first().waitFor();
    ok("saving to Google Drive twice updates the same copy, which opens again");
    assert.deepEqual(page.errors, []);
  },

  async "moving, resizing, undo and other languages"(browser, ok) {
    const { page } = await newPage(browser), shot = name => shots && page.screenshot({ path: shots + "/" + name + ".png" });
    await openFiles(page, "Fill in", file("Sideways.pdf", await plain("Sideways", 1, 90)));
    await sheet(page).locator("canvas").waitFor();
    await tool(page, "text");
    await clickAt(page, 200, 300);
    await page.keyboard.type("Upright");
    await page.keyboard.press("Escape");
    let result = await read((await save(page)).bytes), item = result.pages[0].items.find(one => one.str === "Upright");
    // Shown turned 90°, a point at (200, 300) from the top left is x = 300, y = 200 in the PDF.
    assert.ok(Math.abs(item.transform[5] - 200) < 1.5 && Math.abs(item.transform[4] - 304) < 4 && item.transform[1] > 0, item.transform.join());
    ok("text stays upright on a page that is stored sideways");
    const box = await page.locator(".item").boundingBox();
    await page.mouse.move(box.x + 10, box.y + 6);
    await page.mouse.down();
    await page.mouse.move(box.x + 70, box.y + 66, { steps: 5 });
    await page.mouse.up();
    const after = await page.locator(".item").boundingBox();
    assert.ok(Math.abs(after.x - box.x - 60) < 2 && Math.abs(after.y - box.y - 60) < 2);
    await page.locator("#undo").click();
    assert.ok(Math.abs((await page.locator(".item").boundingBox()).x - box.x) < 1);
    await page.locator("#undo").click();
    assert.equal(await page.locator(".item").count(), 0);
    await page.locator("#redo").click();
    assert.equal(await page.locator(".item").count(), 1);
    ok("dragging, undo and redo");
    await tool(page, "check");
    await clickAt(page, 400, 200);
    await page.keyboard.press("Escape");
    await page.locator('.item[data-type="check"]').click();
    const small = await page.locator('.item[data-type="check"]').boundingBox(), grip = await page.locator(".resize").boundingBox();
    await page.mouse.move(grip.x + 8, grip.y + 8);
    await page.mouse.down();
    await page.mouse.move(grip.x + 48, grip.y + 48, { steps: 4 });
    await page.mouse.up();
    assert.ok((await page.locator('.item[data-type="check"]').boundingBox()).width > small.width + 25);
    await page.keyboard.press("Delete");
    assert.equal(await page.locator('.item[data-type="check"]').count(), 0);
    ok("resizing and deleting");
    await tool(page, "text");
    await clickAt(page, 200, 400);
    await page.keyboard.insertText("你好 مرحبا");
    await page.keyboard.press("Escape");
    const other = await lib.PDFDocument.load((await save(page)).bytes);
    assert.ok(other.context.enumerateIndirectObjects().some(([, one]) => one instanceof lib.PDFRawStream && String(one.dict.get(lib.PDFName.of("Subtype"))) === "/Image"));
    ok("other languages are saved");
    await shot("sideways");
    assert.deepEqual(page.errors, []);
  },

  async "merging, arranging and splitting"(browser, ok) {
    const { page } = await newPage(browser), shot = name => shots && page.screenshot({ path: shots + "/" + name + ".png" });
    await openFiles(page, "Merge", file("Apple.pdf", await plain("Apple", 3)), file("Form.pdf", await form()));
    await page.locator(".thumbs canvas").nth(4).waitFor();
    let result = await read((await save(page)).bytes);
    assert.deepEqual(result.pages.map(one => one.text.slice(0, 12)), ["Apple page 1", "Apple page 2", "Apple page 3", "Volunteer fo", "Rules for vo"]);
    assert.equal(result.pages[0].notes[0].dest[0].num, (await result.doc.getPage(3)).ref.num);
    ok("merging keeps every page, and links still work");

    const thumb = at => page.locator(".thumbs li > button").nth(at), press = name => page.locator("#page-tools button", { hasText: name }).click();
    await thumb(0).click();
    await press("Later");
    await press("Turn");
    await thumb(1).click();
    await thumb(2).click();
    await shot("pages");
    await press("Remove");
    const { bytes } = await save(page);
    result = await read(bytes);
    assert.deepEqual(result.pages.map(one => [one.text.slice(0, 12), one.rotate]), [["Apple page 2", 0], ["Apple page 1", 90], ["Volunteer fo", 0], ["Rules for vo", 0]]);
    const all = await insides(bytes);
    assert.ok(all.includes(hex("Apple page 2")) && !all.includes(hex("Apple page 3")), "removed pages are not left inside the file");
    assert.equal(result.pages[1].notes.length ? result.pages[1].notes[0].dest : undefined, undefined);
    ok("reordering, turning and removing pages, with nothing left behind");
    await page.locator(".thumbs li").nth(3).dragTo(page.locator(".thumbs li").nth(0), { targetPosition: { x: 10, y: 60 } });
    assert.match((await read((await save(page)).bytes)).pages[0].text, /^Rules/);
    ok("dragging a page moves it");

    await press("Split");
    await page.locator("#split-ranges").fill("1-2, 4, 9");
    assert.match(await page.locator("#split-status").textContent(), /“9” doesn’t match pages 1 to 4/);
    await page.locator("#split-ranges").fill("1-2, 4");
    await shot("split");
    const zipped = await download(page, () => page.locator("#split-dialog [type=submit]").click()), files = unzip(zipped.bytes);
    assert.match(zipped.name, /\.zip$/);
    assert.deepEqual(Object.keys(files), ["Apple (merged) pages 1-2.pdf", "Apple (merged) page 4.pdf"]);
    assert.deepEqual(await Promise.all(Object.values(files).map(async one => (await read(one)).pages.length)), [2, 1]);
    ok("splitting makes one file for each group");
    await thumb(1).click();
    assert.equal((await read((await download(page, () => press("Save 1 page"))).bytes)).pages.length, 1);
    ok("saving only the picked pages");
    assert.deepEqual(page.errors, []);
  },

  async "a whole PDF put in a new order"(browser, ok) {
    const { page } = await newPage(browser);
    await openFiles(page, "Split", file("Form.pdf", await form()));
    await page.locator("#split-dialog [data-close]").click();
    await page.locator(".thumbs li > button").nth(1).click();
    await page.locator("#page-tools button", { hasText: "Earlier" }).click();
    const result = await read((await save(page)).bytes);
    assert.deepEqual(result.pages.map(one => one.text.slice(0, 5)), ["Rules", "Volun"]);
    assert.equal(Object.keys(result.fields).length, 4);
    ok("moving pages in one PDF keeps its form working");
    assert.deepEqual(page.errors, []);
  },

  async "passwords, restrictions and damaged files"(browser, ok) {
    const { page } = await newPage(browser);
    await openFiles(page, "Fill in", file("Secret.pdf", await locked({ userPassword: "open sesame", ownerPassword: "owner", permissions: { modifying: true, annotating: true, fillingForms: true, documentAssembly: true } })));
    await page.locator("#password").fill("wrong");
    await page.keyboard.press("Enter");
    await page.getByText("That password didn’t work").waitFor();
    await page.locator("#password").fill("open sesame");
    await page.keyboard.press("Enter");
    await sheet(page).locator("canvas").waitFor();
    await tool(page, "text");
    await clickAt(page, 100, 300);
    await page.keyboard.type("Added");
    await page.keyboard.press("Escape");
    assert.match((await read((await save(page)).bytes)).pages[0].text, /Secret page 1.*Added/);
    ok("a PDF with a password opens and saves");
    await page.locator("#back").click();
    await openFiles(page, "Fill in", file("Secret.pdf", await locked({ userPassword: "a", ownerPassword: "b" })));
    await page.locator("#password-dialog [data-close]").click();
    await idle(page);
    assert.ok(await page.locator("#home").isVisible());
    await openFiles(page, "Fill in", file("Final.pdf", await locked({ userPassword: "", ownerPassword: "owner", permissions: { printing: "highResolution" } })));
    await page.getByText("locked it against changes").waitFor();
    await openFiles(page, "Fill in", file("Fill only.pdf", await locked({ userPassword: "", ownerPassword: "owner", permissions: { fillingForms: true } })));
    await page.getByText("doesn’t allow changing its pages").waitFor();
    await page.locator("#view-pages").click();
    assert.ok(await page.locator("#page-tools button", { hasText: "Add PDF" }).isDisabled());
    await page.locator("#back").click();
    await openFiles(page, "Fill in", file("Broken.pdf", Buffer.from("not a pdf at all")));
    await page.getByText("“Broken.pdf” couldn’t be opened").waitFor();
    ok("cancelled passwords, restricted PDFs and damaged files say what is wrong");
    assert.deepEqual(page.errors, []);
  },

  async "a phone in dark mode"(browser, ok) {
    const { page } = await newPage(browser, { ...devices["iPhone 13"], defaultBrowserType: undefined, theme: "dark" }), shot = name => shots && page.screenshot({ path: shots + "/" + name + ".png" });
    const fits = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "nothing is wider than the phone");
    await fits();
    await shot("phone-home");
    await openFiles(page, "Sign", file("Volunteer form.pdf", await form()));
    await page.locator("#signature-dialog").waitFor();
    await shot("phone-signature");
    await drawSignature(page);
    const scale = await sheet(page).evaluate(node => node.scale);
    await sheet(page).tap({ position: { x: 190 * scale, y: 325 * scale } });
    await page.locator(".item img").waitFor();
    await tool(page, "text");
    await sheet(page).tap({ position: { x: 300 * scale, y: 420 * scale } });
    await page.keyboard.type("From my phone");
    await shot("phone-fill");
    await page.locator("#view-pages").tap();
    await page.locator(".thumbs canvas").nth(1).waitFor();
    await page.locator(".thumbs li > button").nth(1).tap();
    await shot("phone-pages");
    await fits();
    await page.locator("#save > summary").tap();
    await shot("phone-save");
    const { pages } = await read((await download(page, () => page.locator("#download").tap())).bytes);
    assert.ok(pages[0].text.includes("From my phone"));
    ok("signing and typing on a phone");
    assert.deepEqual(page.errors, []);
  },

  async "unfinished work and signing out"(browser, ok) {
    const { page } = await newPage(browser);
    await openFiles(page, "Sign", file("Form.pdf", await form()));
    await page.locator("#signature-dialog [data-way=type]").click();
    await page.locator("#signature-name").fill("Ana Pérez");
    if (shots) await page.screenshot({ path: shots + "/signature-type.png" });
    await page.locator("#signature-keep").check();
    await page.locator("#signature-use").click();
    await clickAt(page, 200, 325);
    await page.locator(".annotationLayer :is(input:not([type=checkbox]), textarea)").first().fill("Half done");
    await page.waitForTimeout(1200);
    await page.reload();
    await page.getByRole("button", { name: /^Form/ }).click();
    await page.locator(".item img").waitFor();
    await page.waitForFunction(() => [...document.querySelectorAll(".annotationLayer :is(input, textarea)")].some(box => box.value === "Half done"));
    assert.equal((await read((await save(page)).bytes)).fields["Full name"].at(-1).value, "Half done");
    ok("a reload keeps unfinished work");
    await tool(page, "signature");
    assert.ok(!await page.locator("#signature-dialog").isVisible());
    ok("a remembered signature is ready to place");
    await page.locator("#title").fill("Changed");
    await page.waitForTimeout(1000);
    await page.locator("#back").click();
    await page.locator("#files .file").first().waitFor();
    await page.evaluate(() => { cmSession.clear(); location.reload(); });
    await page.locator("#sign-in").waitFor();
    await page.waitForFunction(() => !Object.keys(localStorage).some(name => name.startsWith("cm-pdf")));
    await page.waitForFunction(() => new Promise(resolve => { const opening = indexedDB.open("cm-pdf"); opening.onsuccess = () => { const count = opening.result.transaction("files").objectStore("files").count(); count.onsuccess = () => { opening.result.close(); resolve(count.result === 0); }; }; }));
    ok("signing out removes unfinished PDFs and the signature");
    assert.deepEqual(page.errors, []);
  }
};

const only = process.argv[2], browser = await chromium.launch();
let failed = 0;
// Each one has its own browser profile, so they can run side by side.
await Promise.all(Object.entries(tests).filter(([name]) => !only || name.includes(only)).map(async ([name, test]) => {
  try { await test(browser, message => console.log("OK", message)); }
  catch (error) {
    failed++;
    console.error("FAILED", name, error);
    const pages = browser.contexts().flatMap(context => context.pages());
    for (const page of pages) if (page.errors?.length) console.error(page.errors.map(text => text.slice(0, 400)));
  }
}));
await browser.close();
if (failed) process.exit(1);
