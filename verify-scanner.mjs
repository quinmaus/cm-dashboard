// Checks Scanner: finding, flattening and cleaning drawn "photos" of paper, then the whole app in a real browser with
// a stand-in for the camera, sign-in and Google Drive. Run node verify-scanner.mjs from the repository, with Playwright
// available. Add part of a test's name to run only that one. SHOTS=folder saves pictures, and SEED=number changes the photos.
import { createRequire } from "node:module";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { mockSignIn } from "./auth/mock.mjs";
import * as paper from "./scanner-pages/paper.js";
import * as pdfjs from "./pdf-pages/vendor/pdf.min.mjs";

const { chromium, devices } = createRequire(import.meta.url)("playwright");
const folder = fileURLToPath(new URL("scanner-pages/", import.meta.url)), shots = process.env.SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdf-pages/vendor/pdf.worker.min.mjs", import.meta.url).href;
let seed = Number(process.env.SEED) || 1;
const random = (low = 0, high = 1) => { seed = (seed * 16807) % 2147483647; return low + (high - low) * seed / 2147483647; };

// ---- Drawn photos ----

// What is on the paper at a spot, from 0 to 1 each way. Rows of "words", a dark heading, a blue box and a red one.
function ink(u, v) {
  if (u > .1 && u < .6 && v > .06 && v < .1) return [30, 30, 30];
  if (u > .1 && u < .3 && v > .8 && v < .92) return [40, 80, 190];
  if (u > .6 && u < .9 && v > .8 && v < .92) return [200, 40, 40];
  if (u > .1 && u < .9 && v > .15 && v < .75 && (v * 40) % 1 < .35 && Math.sin(Math.floor(u * 90) * 12.9 + Math.floor(v * 40) * 78.2) > -.5) return [45, 45, 50];
  return null;
}
// Turns the four corners of a flat sheet, `shape` wide and 1 high, in front of a camera.
function pose(shape, width, height, { tilt = 0, lean = 0, turn = 0, size = .8 } = {}) {
  const lens = .75 * Math.max(width, height), points = [[-shape / 2, -.5], [shape / 2, -.5], [shape / 2, .5], [-shape / 2, .5]].map(([x, y]) => {
    const across = x * Math.cos(turn) - y * Math.sin(turn), down = x * Math.sin(turn) + y * Math.cos(turn), y1 = down * Math.cos(tilt), z1 = down * Math.sin(tilt);
    return [across * Math.cos(lean) + z1 * Math.sin(lean), y1, z1 * Math.cos(lean) - across * Math.sin(lean)];
  });
  const at = far => points.map(([x, y, z]) => [x / (z + far) * lens + width / 2, y / (z + far) * lens + height / 2]);
  let far = 1;
  while (at(far).some(([x, y]) => Math.abs(x - width / 2) > width / 2 * size || Math.abs(y - height / 2) > height / 2 * size)) far *= 1.02;
  return at(far);
}
function photo({ shape = 8.5 / 11, width = 900, height = 1200, table = [120, 84, 56], sheet = [236, 232, 224], shadow = 0, noise = 5, corners = null, draw = ink, ...angles } = {}) {
  const spots = corners || pose(shape, width, height, angles), data = new Uint8ClampedArray(width * height * 4);
  // From the photo back to the sheet: the opposite of what the scanner does.
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = spots, sx = x0 - x1 + x2 - x3, sy = y0 - y1 + y2 - y3, ax = x1 - x2, ay = y1 - y2, bx = x3 - x2, by = y3 - y2, under = ax * by - bx * ay;
  const g = (sx * by - bx * sy) / under, h = (ax * sy - sx * ay) / under, a = x1 - x0 + g * x1, b = x3 - x0 + h * x3, d = y1 - y0 + g * y1, e = y3 - y0 + h * y3;
  const grain = Array.from({ length: 64 }, () => random(-9, 9));
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const m = [e - h * y0, h * x0 - b, b * y0 - x0 * e, y0 * g - d, a - x0 * g, x0 * d - a * y0, d * h - e * g, b * g - a * h, a * e - b * d];
    const w = m[6] * x + m[7] * y + m[8], u = (m[0] * x + m[1] * y + m[2]) / w, v = (m[3] * x + m[4] * y + m[5]) / w, on = u >= 0 && u <= 1 && v >= 0 && v <= 1;
    const color = on ? draw(u, v) || sheet : table.map(value => value + grain[(x >> 4) & 63]);
    // The shadow of a hand and phone, darker toward one corner with a soft edge.
    const light = 1 - shadow / (1 + Math.exp((x / width + y / height - .9) * 14)), at = (y * width + x) * 4;
    for (let channel = 0; channel < 3; channel++) data[at + channel] = color[channel] * light + random(-noise, noise);
    data[at + 3] = 255;
  }
  return { data, width, height, corners: spots.map(([x, y]) => [x / width, y / height]) };
}
// How far the found corners are from the real ones, as a share of the photo's longer side. The page may be found turned.
function off(found, real, { width, height }) {
  const long = Math.max(width, height);
  return Math.min(...[0, 1, 2, 3].map(turn => Math.max(...found.map(([x, y], at) => Math.hypot((x - real[(at + turn) % 4][0]) * width, (y - real[(at + turn) % 4][1]) * height) / long))));
}
const colorAt = ({ data, width, height }, u, v) => { const at = (Math.floor(v * height) * width + Math.floor(u * width)) * 4; return [...data.slice(at, at + 3)]; };

// ---- The app ----

const types = { html: "text/html", js: "text/javascript", css: "text/css" };
async function mockDrive(context) {
  const files = new Map();
  let pending;
  await context.route("https://www.googleapis.com/**", route => {
    const request = route.request(), url = new URL(request.url()), id = url.pathname.split("/files/")[1];
    const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*, Authorization", "Access-Control-Allow-Methods": "*", "Access-Control-Expose-Headers": "Location" };
    const about = ({ body, ...file }) => ({ ...file, size: String(body.length) });
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    if (request.method() === "PUT") {
      const file = { ...pending, body: request.postDataBuffer(), modifiedTime: new Date().toISOString() };
      files.set(file.id, file);
      return route.fulfill({ headers, json: about(file) });
    }
    if (url.pathname.startsWith("/upload")) {
      if (id && !files.has(id)) return route.fulfill({ status: 404, headers, json: {} });
      pending = { id: id || "saved" + (files.size + 1), ...JSON.parse(request.postData()) };
      assert.deepEqual(pending.appProperties, { cmApp: "scan" });
      return route.fulfill({ headers: { ...headers, Location: "https://www.googleapis.com/upload/drive/v3/files?upload_id=1" } });
    }
    assert.match(url.searchParams.get("q"), /cmApp.*scan/);
    return route.fulfill({ headers, json: { files: [...files.values()].map(about) } });
  });
  return files;
}
async function newPage(browser, { theme = "light", layout = {}, camera = null, signedIn = true, ...options } = {}) {
  const context = await browser.newContext({ viewport: { width: 1360, height: 860 }, acceptDownloads: true, ...options });
  await mockSignIn(context, "scanner");
  const apps = Object.fromEntries(["cal", "checklist", "messaging", "document", "presentation", "pdf", "scanner", "photo"].map(app => [app, true]));
  await context.route("https://script.google.com/**", route => route.fulfill({ json: { email: "test@example.com", theme, appAccess: apps, layout, banners: [], popups: [], requests: [] } }));
  await context.route("https://scanner.charlesmaus.com/**", route => {
    const name = new URL(route.request().url()).pathname.slice(1) || "index.html";
    return existsSync(folder + name) ? route.fulfill({ body: readFileSync(folder + name), contentType: types[name.split(".").pop()] || "application/octet-stream" }) : route.fulfill({ status: 404 });
  });
  const drive = await mockDrive(context), page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.errors = [];
  page.on("pageerror", error => page.errors.push(error.stack));
  page.on("console", message => { if (message.type() === "error" && !/status of 404/.test(message.text())) page.errors.push(message.text()); });
  // A camera that sees a drawn photo, or that isn't allowed.
  if (camera) await page.addInitScript(camera => {
    navigator.mediaDevices.getUserMedia = async () => {
      if (camera === "denied") throw new DOMException("No", "NotAllowedError");
      const image = new Image(), canvas = document.createElement("canvas");
      image.src = camera;
      await image.decode();
      Object.assign(canvas, { width: image.width, height: image.height });
      const context = canvas.getContext("2d"), draw = () => context.drawImage(image, 0, 0);
      draw();
      setInterval(draw, 60);
      return window.cameraStream = canvas.captureStream(20);
    };
  }, camera);
  await page.goto("https://scanner.charlesmaus.com/");
  await page.locator("#home").waitFor();
  return { context, page, drive };
}
// Turns drawn dots into a JPEG file, using the browser.
async function jpeg(page, picture) {
  const text = await page.evaluate(async ([dots, width, height]) => {
    const raw = atob(dots), data = new Uint8ClampedArray(raw.length), canvas = document.createElement("canvas");
    for (let at = 0; at < raw.length; at++) data[at] = raw.charCodeAt(at);
    Object.assign(canvas, { width, height });
    canvas.getContext("2d").putImageData(new ImageData(data, width, height), 0, 0);
    return canvas.toDataURL("image/jpeg", .92);
  }, [Buffer.from(picture.data.buffer).toString("base64"), picture.width, picture.height]);
  return { url: text, buffer: Buffer.from(text.split(",")[1], "base64") };
}
const idle = page => page.waitForFunction(() => !document.documentElement.hasAttribute("data-busy") && !document.querySelector(".waiting"), null, { timeout: 30000 });
async function add(page, button, ...photos) {
  const files = [];
  for (const [at, picture] of photos.entries()) files.push({ name: "Photo " + (at + 1) + ".jpg", mimeType: "image/jpeg", buffer: (await jpeg(page, picture)).buffer });
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByRole("button", { name: button }).click()]);
  await chooser.setFiles(files);
  await page.locator("#pages li[data-page]").first().waitFor({ state: "attached" });
  await idle(page);
}
async function save(page, { size, sheet } = {}) {
  await page.locator("#save > summary").click();
  if (size) await page.locator("#size").selectOption(size);
  if (sheet) await page.locator("#paper").selectOption(sheet);
  const [file] = await Promise.all([page.waitForEvent("download"), page.locator("#download").click()]);
  await idle(page);
  return { name: file.suggestedFilename(), body: readFileSync(await file.path()) };
}
// Reads a finished PDF back: its page sizes in points, its title, and the pictures inside.
async function read(body) {
  const doc = await pdfjs.getDocument({ data: new Uint8Array(body), verbosity: 0 }).promise, pages = [];
  for (let at = 1; at <= doc.numPages; at++) {
    const page = await doc.getPage(at), { fnArray, argsArray } = await page.getOperatorList(), found = fnArray.findIndex(name => name === pdfjs.OPS.paintImageXObject);
    pages.push({ size: page.view.slice(2).map(Math.round), image: argsArray[found].slice(1, 3) });
  }
  const { info } = await doc.getMetadata();
  return { pages, title: info.Title };
}
const shot = (page, name) => shots && page.screenshot({ path: shots + "/" + name + ".png" });
const pagesIn = page => page.locator("#pages li[data-page]").evaluateAll(all => all.map(one => one.dataset.page));

const tests = {
  "finds paper, at many angles, on many tables"() {
    let close = 0, sure = 0, worst = 0;
    const tables = [[120, 84, 56], [40, 40, 44], [150, 120, 90], [70, 90, 120], [170, 172, 170], [96, 120, 88]], count = 36;
    for (let at = 0; at < count; at++) {
      const picture = photo({ shape: [8.5 / 11, 8.27 / 11.69, .45, 11 / 8.5][at % 4], table: tables[at % 6], shadow: at % 3 * .22, tilt: random(-.55, .55), lean: random(-.4, .4), turn: random(-.5, .5), size: random(.6, .94) });
      const found = paper.findPaper(picture), far = found ? off(found.corners, picture.corners, picture) : 1;
      if (far < .012) { close++; worst = Math.max(worst, far); if (found.sure) sure++; } else console.log("  missed photo " + at + ", off by " + far.toFixed(3) + (found?.sure ? ", and was sure" : ""));
    }
    assert.ok(close >= count - 1, close + " of " + count + " found");
    return close + " of " + count + " found, off by at most " + (worst * 100).toFixed(1) + "%, sure of " + sure;
  },
  "doesn't make up paper that isn't there"() {
    for (const draw of [() => null, (u, v) => (Math.sin(u * 9) + Math.cos(v * 7)) * 30 + 120 > 130 ? [130, 130, 128] : [124, 125, 124]]) {
      const found = paper.findPaper(photo({ corners: [[0, 0], [900, 0], [900, 1200], [0, 1200]], draw, sheet: [90, 90, 90] }));
      assert.ok(!found?.sure, "nothing to be sure about");
    }
  },
  "keeps the paper's real shape"() {
    for (const [shape, exact] of [[8.5 / 11, true], [8.27 / 11.69, true], [11 / 8.5, true], [.4, false], [1, false]]) for (const angles of [{}, { tilt: .5 }, { tilt: -.35, lean: .3 }, { lean: -.45, turn: .2 }]) {
      const picture = photo({ shape, ...angles }), real = picture.corners.map(([x, y]) => [x * picture.width, y * picture.height]), got = paper.settleShape(paper.shapeOf(real, picture.width, picture.height));
      if (exact) assert.equal(got, shape, "exactly " + shape); else assert.ok(Math.abs(got / shape - 1) < .04, got + " should be " + shape);
    }
    assert.deepEqual([paper.sizeFor(8.5 / 11), paper.sizeFor(11.69 / 8.27), paper.sizeFor(.5)], [[8.5, 11], [11.69, 8.27], [5.5, 11]]);
  },
  "takes out shadows and tints, and keeps ink and color"() {
    const picture = photo({ tilt: .3, shadow: .5, sheet: [226, 214, 190] }), flat = () => paper.flatten(picture, picture.corners, 0, 2900);
    const color = paper.clean(flat(), "color");
    for (const [u, v] of [[.05, .05], [.95, .12], [.5, .78], [.05, .95], [.95, .95]]) assert.ok(Math.min(...colorAt(color, u, v)) > 243, "white paper at " + [u, v] + ": " + colorAt(color, u, v));
    assert.ok(Math.max(...colorAt(color, .3, .08)) < 70, "dark heading");
    const [blue, red] = [colorAt(color, .2, .86), colorAt(color, .75, .86)];
    assert.ok(blue[2] > blue[0] + 80, "blue stays blue: " + blue);
    assert.ok(red[0] > red[2] + 80, "red stays red: " + red);
    const gray = colorAt(paper.clean(flat(), "gray"), .75, .86);
    assert.ok(gray[0] === gray[1] && gray[1] === gray[2]);
    const dark = paper.clean(flat(), "bw");
    assert.equal(dark.bits.length, Math.ceil(dark.width / 8) * dark.height);
    assert.ok(dark.data.every((value, at) => at % 4 === 3 || value === 0 || value === 255), "only black and white");
    assert.deepEqual([colorAt(dark, .3, .08)[0], colorAt(dark, .95, .05)[0], colorAt(dark, .2, .86)[0]], [0, 255, 0]);
    const plain = colorAt(paper.clean(flat(), "photo"), .95, .95);
    assert.ok(Math.abs(plain[0] - 226) < 25 && plain[0] > plain[2] + 15, "original keeps its tint");
  },
  "turns pages the right way"() {
    const picture = photo({ shadow: 0 }), heading = [[.3, .08], [.92, .3], [.7, .92], [.08, .7]];
    for (const [turn, [u, v]] of heading.entries()) {
      const flat = paper.flatten(picture, picture.corners, turn, 1500);
      assert.equal(flat.width < flat.height, turn % 2 === 0);
      assert.ok(colorAt(flat, u, v)[0] < 80, "the heading after " + turn + " turns");
    }
  },
  async "photos to a PDF, with every tool"(browser) {
    const { page, drive } = await newPage(browser);
    await shot(page, "home");
    await add(page, "Choose photos", photo({ tilt: .3, turn: .15, shadow: .4 }), photo({ shape: 11 / 8.5, lean: .2 }), photo({ shape: .42, table: [60, 60, 64] }));
    assert.equal((await pagesIn(page)).length, 3);
    await shot(page, "pages");
    let made = await save(page), file = await read(made.body);
    assert.match(made.name, /^Scan \d{4}-\d\d-\d\d\.pdf$/);
    assert.deepEqual(file.pages.slice(0, 2).map(one => one.size), [[612, 792], [792, 612]]);
    assert.ok(Math.abs(file.pages[2].size[0] / 792 - .42) < .02 && file.pages[2].size[1] === 792, "the receipt keeps its shape: " + file.pages[2].size);
    await page.locator("#title").fill("Café: notes/1");
    file = await read((made = await save(page, { sheet: "a4" })).body);
    assert.equal(made.name, "Café notes 1.pdf");
    assert.equal(file.title, "Café: notes/1");
    assert.deepEqual(file.pages.map(one => one.size), [[595, 842], [842, 595], [595, 842]]);
    const best = made.body.length;
    made = await save(page, { size: "small", sheet: "match" });
    assert.ok(made.body.length < best * .9, "smaller: " + made.body.length + " of " + best);
    // One page up close: looks, turning, moving, deleting and undo.
    const first = await pagesIn(page);
    await page.getByRole("button", { name: "Page 1", exact: true }).click();
    await idle(page);
    await shot(page, "page");
    await page.getByRole("button", { name: "Black & white", exact: true }).click();
    await idle(page);
    await shot(page, "black-and-white");
    await page.getByRole("button", { name: "Use Black & white on every page" }).click();
    await page.getByRole("button", { name: "Turn" }).click();
    await idle(page);
    await page.getByRole("button", { name: "Move later" }).click();
    await page.getByText("Page 2 of 3").waitFor();
    await page.getByRole("button", { name: "All pages" }).click();
    assert.deepEqual(await pagesIn(page), [first[1], first[0], first[2]]);
    made = await save(page, { size: "best" });
    file = await read(made.body);
    assert.deepEqual(file.pages.map(one => one.size[0] > one.size[1]), [true, true, false]);
    assert.ok(made.body.length < best / 2, "black and white is small: " + made.body.length + " of " + best);
    await page.getByRole("button", { name: "Page 2", exact: true }).click();
    await page.getByRole("button", { name: "Delete" }).click();
    await page.getByText("Page 2 of 2").waitFor();
    await page.locator("#editor-status").getByRole("button", { name: "Undo" }).click();
    await page.getByText("Page 2 of 3").waitFor();
    await page.keyboard.press("Escape");
    // Dragging a page in front of another.
    await page.locator("#pages li[data-page]").nth(2).dragTo(page.locator("#pages li[data-page]").first(), { targetPosition: { x: 5, y: 60 } });
    assert.deepEqual(await pagesIn(page), [first[2], first[1], first[0]]);
    await page.keyboard.press("Control+z");
    assert.deepEqual(await pagesIn(page), [first[1], first[0], first[2]]);
    // Google Drive, twice into the same file, and again after it was deleted there.
    for (const wanted of [1, 1]) {
      await page.locator("#save > summary").click();
      await page.locator("#save-drive").click();
      await page.getByRole("link", { name: "Open it there" }).waitFor();
      await idle(page);
      assert.equal(drive.size, wanted);
    }
    assert.equal((await read([...drive.values()][0].body)).pages.length, 3);
    drive.clear();
    await page.locator("#save > summary").click();
    await page.locator("#save-drive").click();
    await page.getByRole("link", { name: "Open it there" }).waitFor();
    await idle(page);
    assert.equal(drive.size, 1);
    await page.locator("#back").click();
    await page.locator("#files").getByText("In Google Drive").waitFor();
    assert.equal(await page.locator("#files li").count(), 1, "a saved scan isn't kept as unfinished");
    assert.deepEqual(page.errors, []);
  },
  async "setting the edges"(browser) {
    const { page } = await newPage(browser), picture = photo({ tilt: .2, table: [222, 220, 216], noise: 1, sheet: [226, 224, 220] });
    await add(page, "Choose photos", picture);
    await page.locator("#pages button").first().click();
    await page.getByRole("button", { name: "Edges" }).click();
    await page.getByRole("button", { name: "Whole photo" }).click();
    const box = await page.locator(".crop").boundingBox(), use = page.getByRole("button", { name: "Use these edges" });
    for (const [at, [x, y]] of picture.corners.entries()) {
      const from = [[0, 0], [1, 0], [1, 1], [0, 1]][at];
      await page.mouse.move(box.x + from[0] * box.width, box.y + from[1] * box.height);
      await page.mouse.down();
      await page.mouse.move(box.x + x * box.width, box.y + y * box.height, { steps: 5 });
      if (at === 1) { assert.ok(await page.locator(".glass").isVisible()); await shot(page, "edges"); }
      await page.mouse.up();
    }
    await page.keyboard.press("ArrowRight");
    // Crossed corners can't be used.
    const grip = page.getByRole("button", { name: /^Top left/ }), spot = await grip.boundingBox();
    await page.mouse.move(spot.x + 11, spot.y + 11);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * .95, box.y + box.height * .95, { steps: 4 });
    assert.ok(await use.isDisabled());
    await page.mouse.move(spot.x + 11, spot.y + 11, { steps: 4 });
    await page.mouse.up();
    await use.click();
    await idle(page);
    assert.equal(await page.locator(".check:visible").count(), 0);
    assert.deepEqual((await read((await save(page)).body)).pages[0].size, [612, 792]);
    // The browser's Back button goes to the pages first, and then out.
    await page.goBack();
    await page.locator("#pages").waitFor();
    await page.goBack();
    await page.locator("#home").waitFor();
    assert.deepEqual(page.errors, []);
  },
  async "the camera"(browser) {
    const helper = await newPage(browser), { url } = await jpeg(helper.page, photo({ width: 1080, height: 1440, tilt: .35, turn: -.12, shadow: .35, size: .82 }));
    await helper.context.close();
    const { page } = await newPage(browser, { ...devices["iPhone 13"], defaultBrowserType: undefined, camera: url });
    await shot(page, "phone-home");
    await page.getByRole("button", { name: "Scan with the camera" }).click();
    await page.getByText("Page found").waitFor();
    await shot(page, "phone-camera");
    for (const count of [1, 2]) {
      await page.waitForFunction(() => !document.getElementById("camera-take").disabled);
      await page.getByRole("button", { name: "Take the photo" }).click();
      await page.getByRole("button", { name: "Done (" + count + ")" }).waitFor();
    }
    await page.getByRole("button", { name: "Done (2)" }).click();
    await idle(page);
    await page.waitForFunction(() => !document.getElementById("camera-view").srcObject);
    assert.equal(await page.evaluate(() => window.cameraStream.getTracks().every(track => track.readyState === "ended")), true, "the camera is off");
    assert.equal((await pagesIn(page)).length, 2);
    await shot(page, "phone-pages");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "fits the phone");
    const before = await pagesIn(page);
    await page.locator("#pages button").first().click();
    await idle(page);
    await shot(page, "phone-page");
    await page.getByRole("button", { name: "Retake" }).click();
    await page.waitForFunction(() => document.getElementById("camera").open && !document.getElementById("camera-take").disabled);
    await page.getByRole("button", { name: "Take the photo" }).click();
    await page.locator("#camera").waitFor({ state: "hidden" });
    await page.getByText("Page 1 of 2").waitFor();
    await idle(page);
    await page.getByRole("button", { name: "Edges" }).click();
    await shot(page, "phone-edges");
    await page.getByRole("button", { name: "Cancel" }).click();
    await page.getByRole("button", { name: "All pages" }).click();
    assert.deepEqual(await pagesIn(page), before);
    assert.equal((await read((await save(page)).body)).pages.length, 2);
    assert.deepEqual(page.errors, []);
  },
  async "a camera that isn't allowed, and files that aren't photos"(browser) {
    const { page } = await newPage(browser, { camera: "denied" });
    await page.getByRole("button", { name: "Scan with the camera" }).click();
    await page.getByText("The camera is turned off for this site").waitFor();
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByRole("button", { name: "Choose photos" }).click()]);
    await chooser.setFiles([{ name: "broken.jpg", mimeType: "image/jpeg", buffer: Buffer.from("no") }]);
    await page.getByText("“broken.jpg” can’t be opened").waitFor();
    assert.ok(await page.locator("#home").isVisible());
    assert.deepEqual(page.errors, []);
  },
  async "keeping, reopening and discarding a scan"(browser) {
    const { page } = await newPage(browser, { theme: "dark", layout: { apps: { scanner: { options: { look: "bw", paper: "letter" } } } } });
    await add(page, "Choose photos", photo({}), photo({ tilt: .2 }));
    await page.locator("#title").fill("Lab notes");
    await shot(page, "dark");
    await page.locator("#back").click();
    await page.locator("#files").getByText("Lab notes").waitFor();
    await page.reload();
    await page.locator("#files").getByText("2 pages, not saved yet").waitFor();
    await shot(page, "dark-home");
    await page.locator("#files .file").click();
    await page.locator("#pages li[data-page]").nth(1).waitFor();
    await idle(page);
    await page.locator("#pages button").first().click();
    assert.equal(await page.getByRole("button", { name: "Black & white", exact: true }).getAttribute("aria-pressed"), "true", "the look chosen in App manager");
    await page.getByRole("button", { name: "All pages" }).click();
    assert.equal(await page.locator("#paper").inputValue(), "letter");
    await page.locator("#back").click();
    await page.getByRole("button", { name: "Discard Lab notes" }).click();
    await page.locator("#saved-scans").waitFor({ state: "hidden" });
    const left = await page.evaluate(() => new Promise(resolve => { indexedDB.open("cm-scanner").onsuccess = event => { event.target.result.transaction("photos").objectStore("photos").count().onsuccess = done => resolve(done.target.result); }; }));
    assert.equal(left, 0, "its photos are gone too");
    assert.deepEqual(page.errors, []);
  }
};

const only = process.argv[2], browser = await chromium.launch();
let failed = 0;
for (const [name, test] of Object.entries(tests)) {
  if (only && !name.includes(only)) continue;
  try { const note = await test(browser); console.log("Passed: " + name + (note ? " (" + note + ")" : "") + "."); }
  catch (error) { failed++; console.error("FAILED: " + name + "\n" + (error.stack || error)); }
  await Promise.all(browser.contexts().map(context => context.close()));
}
await browser.close();
if (failed) process.exit(1);
