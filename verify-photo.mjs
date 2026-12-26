// Crops, adjusts, cuts out, writes on and saves photos in a real browser, with a stand-in for sign-in and Google Drive,
// then measures the finished pictures. Run node verify-photo.mjs from the repository, with Playwright available. Add part
// of a test's name to run only that one. After building Document and Presentation, --insert checks Insert photo there and in Sites.
import { createRequire } from "node:module";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { mockSignIn } from "./auth/mock.mjs";

const { chromium, devices } = createRequire(import.meta.url)("playwright");
const folder = fileURLToPath(new URL("photo-pages/", import.meta.url));
const types = { html: "text/html", js: "text/javascript", mjs: "text/javascript", css: "text/css", wasm: "application/wasm", woff2: "font/woff2" };
const shots = process.env.SHOTS;
if (shots) mkdirSync(shots, { recursive: true });

async function mockDrive(context, saved = new Map()) {
  await context.route("https://www.googleapis.com/**", route => {
    const request = route.request(), url = new URL(request.url()), id = url.pathname.split("/files/")[1];
    const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*, Authorization", "Access-Control-Allow-Methods": "*" };
    const about = ({ body, ...file }) => ({ ...file, size: String(body.length) });
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    if (url.pathname.startsWith("/upload")) {
      const sent = request.postDataBuffer(), start = sent.indexOf("\r\n\r\n") + 4, end = sent.indexOf("\r\n--cm-photo", start), body = sent.subarray(sent.indexOf("\r\n\r\n", end) + 4, sent.lastIndexOf("\r\n--cm-photo"));
      const file = { id: id || "saved" + (saved.size + 1), ...JSON.parse(sent.subarray(start, end)), modifiedTime: new Date(Date.now() + saved.size * 1000).toISOString(), body };
      saved.set(file.id, file);
      return route.fulfill({ headers, json: about(file) });
    }
    if (!id) {
      assert.match(url.searchParams.get("q"), /cmApp.*photo/);
      return route.fulfill({ headers, json: { files: [...saved.values()].filter(file => file.appProperties?.cmApp === "photo").map(about) } });
    }
    const file = saved.get(id);
    if (!file) return route.fulfill({ status: 404, headers, json: {} });
    return url.searchParams.get("alt") === "media" ? route.fulfill({ headers, contentType: file.mimeType, body: file.body }) : route.fulfill({ headers, json: about(file) });
  });
  return saved;
}
async function serve(context, app, root) {
  await context.route("https://" + app + ".charlesmaus.com/**", route => {
    const name = new URL(route.request().url()).pathname.slice(1) || "index.html";
    return existsSync(root + name) ? route.fulfill({ body: readFileSync(root + name), contentType: types[name.split(".").pop()] || "application/octet-stream" }) : route.fulfill({ status: 404 });
  });
}
async function newPage(browser, { theme = "light", layout = {}, saved, ...options } = {}) {
  const context = await browser.newContext({ viewport: { width: 1360, height: 860 }, acceptDownloads: true, ...options });
  await mockSignIn(context, "photo");
  const apps = Object.fromEntries(["cal", "checklist", "messaging", "document", "presentation", "sites", "pdf", "photo", "video"].map(app => [app, true]));
  await context.route("https://script.google.com/**", route => route.fulfill({ json: { email: "test@example.com", theme, appAccess: apps, layout, banners: [], popups: [], requests: [] } }));
  await serve(context, "photo", folder);
  const drive = await mockDrive(context, saved), page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.errors = [];
  page.on("pageerror", error => page.errors.push(error.stack));
  page.on("console", message => { if (message.type() === "error" && !/status of 404/.test(message.text())) page.errors.push(message.text()); });
  await page.goto("https://photo.charlesmaus.com/");
  await page.locator("#home").waitFor();
  return { context, page, drive };
}

// ---- Photos to try, and measuring what was made ----

// Four colored quarters, so that turning, flipping and cropping can be recognized.
const QUARTERS = { red: [200, 40, 40], green: [40, 160, 60], blue: [40, 70, 200], gray: [128, 128, 128] };
const draw = (page, code, type = "image/png") => page.evaluate(async ([code, type]) => {
  const canvas = document.createElement("canvas"), context = canvas.getContext("2d");
  new Function("canvas", "context", code)(canvas, context);
  const blob = await new Promise(resolve => canvas.toBlob(resolve, type, .95));
  return [...new Uint8Array(await blob.arrayBuffer())];
}, [code, type]).then(bytes => Buffer.from(bytes));
const quarters = page => draw(page, `canvas.width = 800; canvas.height = 600; ${Object.values(QUARTERS).map((color, at) => `context.fillStyle = "rgb(${color})"; context.fillRect(${at % 2 * 400}, ${at > 1 ? 300 : 0}, 400, 300);`).join("")}`);
async function open(page, buffer, name = "Test.png") {
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.locator("#starts button").first().click()]);
  await chooser.setFiles({ name, mimeType: name.endsWith("png") ? "image/png" : "image/jpeg", buffer });
  await page.locator("#editor").waitFor();
  await idle(page);
}
const idle = page => page.waitForFunction(() => !document.documentElement.hasAttribute("data-busy"), null, { timeout: 90000 });
const tab = (page, name) => page.getByRole("tab", { name }).click();
const press = (page, name) => page.locator("#panel").getByRole("button", { name, exact: true }).click();
const slide = (page, name, value) => page.locator("#panel .slider", { hasText: name }).locator("input").evaluate((node, value) => { node.value = value; node.dispatchEvent(new Event("input", { bubbles: true })); node.dispatchEvent(new Event("change", { bubbles: true })); }, value);
async function measure(page, buffer, spots) {
  return page.evaluate(async ([bytes, spots]) => {
    const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)])), canvas = document.createElement("canvas"), context = canvas.getContext("2d");
    canvas.width = bitmap.width; canvas.height = bitmap.height;
    context.drawImage(bitmap, 0, 0);
    return { width: bitmap.width, height: bitmap.height, at: spots.map(([x, y]) => [...context.getImageData(Math.min(bitmap.width - 1, Math.round(x * bitmap.width)), Math.min(bitmap.height - 1, Math.round(y * bitmap.height)), 1, 1).data]) };
  }, [[...buffer], spots]);
}
const corners = [[.1, .1], [.9, .1], [.1, .9], [.9, .9]];
async function save(page, { size, kind } = {}) {
  await page.locator("#save > summary").click();
  if (size) await page.locator("#size").selectOption(size);
  if (kind) await page.locator("#kind").selectOption(kind);
  const [saved] = await Promise.all([page.waitForEvent("download"), page.locator("#download").click()]);
  await idle(page);
  return { name: saved.suggestedFilename(), body: readFileSync(await saved.path()) };
}
function near(value, wanted, by, what) { assert.ok(value.length === undefined ? Math.abs(value - wanted) <= by : value.every((part, at) => at > 2 || Math.abs(part - wanted[at]) <= by), what + ": " + value + " should be about " + wanted); }
async function looks(page, body, wanted, what) { const { at } = await measure(page, body, corners); wanted.forEach((name, spot) => near(at[spot], QUARTERS[name], 6, what + ", corner " + spot)); }
const shot = (page, name) => shots && page.screenshot({ path: shots + "/" + name + ".png" });
const drag = async (page, from, to) => { await page.mouse.move(...from); await page.mouse.down(); await page.mouse.move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, { steps: 4 }); await page.mouse.move(...to, { steps: 4 }); await page.mouse.up(); };
const middleOf = async spot => { const { x, y, width, height } = await spot.boundingBox(); return [x + width / 2, y + height / 2]; };

const tests = {
  async "crop, turn, flip and straighten"(browser) {
    const { page } = await newPage(browser);
    await open(page, await quarters(page));
    let made = await save(page);
    assert.equal(made.name, "Test.jpg");
    await looks(page, made.body, ["red", "green", "blue", "gray"], "untouched");
    await press(page, "Right");
    made = await save(page);
    let size = await measure(page, made.body, []);
    assert.deepEqual([size.width, size.height], [600, 800]);
    await looks(page, made.body, ["blue", "red", "gray", "green"], "turned right");
    await press(page, "Flip");
    await looks(page, (await save(page)).body, ["red", "blue", "green", "gray"], "then flipped");
    await press(page, "Left");
    await looks(page, (await save(page)).body, ["blue", "gray", "red", "green"], "then turned left");
    await press(page, "Reset");
    await looks(page, (await save(page)).body, ["red", "green", "blue", "gray"], "reset");
    // Pull the bottom right corner to the middle.
    const box = await page.locator("#crop-box").boundingBox();
    await drag(page, [box.x + box.width, box.y + box.height], [box.x + box.width / 2, box.y + box.height / 2]);
    size = await measure(page, (await save(page)).body, corners);
    near(size.width, 400, 4, "cropped width"); near(size.height, 300, 4, "cropped height");
    size.at.slice(0, 3).forEach(color => near(color, QUARTERS.red, 6, "cropped to red"));
    // Move it to the far corner. It stops at the edge.
    const now = await page.locator("#crop-box").boundingBox();
    await drag(page, [now.x + now.width / 2, now.y + now.height / 2], [now.x + now.width * 3, now.y + now.height * 3]);
    size = await measure(page, (await save(page)).body, corners);
    near(size.width, 400, 4, "moved width"); near(size.at[3], QUARTERS.gray, 6, "moved to gray");
    await page.keyboard.press("Control+z"); await page.keyboard.press("Control+z");
    await looks(page, (await save(page)).body, ["red", "green", "blue", "gray"], "undone");
    await page.keyboard.press("Control+y");
    near((await measure(page, (await save(page)).body, [])).width, 400, 4, "redone");
    await page.keyboard.press("Control+z");
    await press(page, "16:9");
    size = await measure(page, (await save(page)).body, []);
    assert.deepEqual([size.width, size.height], [800, 450]);
    await press(page, "Tall");
    size = await measure(page, (await save(page)).body, []);
    near(size.width / size.height, 9 / 16, .01, "tall shape");
    await press(page, "Reset");
    await slide(page, "Tilt", 20);
    await shot(page, "straighten");
    size = await measure(page, (await save(page, { kind: "png" })).body, [[0, 0], [1, 0], [0, 1], [1, 1]]);
    near(size.width / size.height, 4 / 3, .01, "tilted shape");
    for (const color of size.at) assert.equal(color[3], 255, "no empty corners");
    await slide(page, "Tilt", 0);
    assert.equal((await measure(page, (await save(page)).body, [])).width, 800, "tilting back gives the whole photo back");
    await page.locator(".grip.se").focus();
    await page.keyboard.press("ArrowLeft");
    near((await measure(page, (await save(page)).body, [])).width, 792, 1, "arrow keys crop");
    assert.deepEqual(page.errors, []);
  },
  async "light, color, looks and sizes"(browser) {
    const { page } = await newPage(browser);
    await open(page, await quarters(page), "Holiday.photo.jpg");
    await tab(page, "Adjust");
    const gray = async () => (await measure(page, (await save(page)).body, corners)).at;
    await slide(page, "Brightness", 40);
    assert.ok((await gray())[3][0] > 145);
    await slide(page, "Brightness", -40);
    assert.ok((await gray())[3][0] < 110);
    await slide(page, "Brightness", 0);
    await slide(page, "Color", -100);
    for (const [red, green, blue] of await gray()) near([red, green, blue], [red, red, red], 4, "no color");
    await slide(page, "Color", 0);
    await slide(page, "Warmth", 60);
    const [warm] = (await gray()).slice(3);
    assert.ok(warm[0] > warm[2] + 15, "warm");
    await press(page, "Reset");
    near((await gray())[3], QUARTERS.gray, 3, "reset");
    await page.locator(".looks button", { hasText: "Black and white" }).click();
    const [red] = await gray();
    near(red, [red[0], red[0], red[0]], 4, "black and white");
    await shot(page, "adjust");
    // Holding Original shows the photo as it was.
    const color = () => page.evaluate(() => { const view = document.getElementById("view"); return [...view.getContext("2d").getImageData(view.width / 2 - 60, view.height / 2 - 60, 1, 1).data]; });
    near(await color(), red, 4, "shown in black and white");
    await page.mouse.move(...await middleOf(page.locator("#before")));
    await page.mouse.down();
    await page.waitForTimeout(100);
    near(await color(), QUARTERS.red, 4, "original shown");
    await page.mouse.up();
    // A large photo can be saved smaller.
    await page.locator("#back").click();
    await page.locator("#home").waitFor();
    await open(page, await draw(page, `canvas.width = 5000; canvas.height = 2500; context.fillStyle = "#888"; context.fillRect(0, 0, 5000, 2500);`, "image/jpeg"), "Big.jpg");
    assert.match(await page.locator("#editor-status").textContent(), /4096 × 2048/);
    const size = await measure(page, (await save(page, { size: "1280" })).body, []);
    assert.deepEqual([size.width, size.height], [1280, 640]);
    assert.deepEqual(page.errors, []);
  },
  async "text"(browser) {
    const { page } = await newPage(browser);
    await open(page, await draw(page, `canvas.width = 800; canvas.height = 600; context.fillStyle = "#446"; context.fillRect(0, 0, 800, 600);`));
    await tab(page, "Text");
    await press(page, "+ Add text");
    await page.keyboard.type("Hello <b>there</b>");
    await page.locator("#panel select").nth(1).selectOption("plain");
    const inked = async body => page.evaluate(async bytes => {
      const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)])), canvas = document.createElement("canvas"), context = canvas.getContext("2d");
      canvas.width = bitmap.width; canvas.height = bitmap.height; context.drawImage(bitmap, 0, 0);
      const { data } = context.getImageData(0, 0, canvas.width, canvas.height), box = [1e9, 1e9, -1, -1];
      for (let at = 0; at < data.length; at += 4) if (data[at] > 200) { const x = at / 4 % canvas.width, y = Math.floor(at / 4 / canvas.width); box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y); }
      return box;
    }, [...body]);
    const first = await inked((await save(page)).body);
    near((first[0] + first[2]) / 2, 400, 12, "text starts in the middle");
    const spot = await middleOf(page.locator("#text-box")), per = (await page.evaluate(() => document.getElementById("stage").clientWidth - 24)) / 800;
    await drag(page, spot, [spot[0] - 80, spot[1] + 100]);
    const moved = await inked((await save(page)).body);
    assert.ok(moved[1] > first[1] + 60 && moved[0] < first[0] - 40, "dragging moves text: " + [first, moved, per]);
    const grip = await middleOf(page.locator("#text-box .size"));
    await drag(page, grip, [grip[0] - 90, grip[1] - 20]);
    const smaller = await inked((await save(page)).body);
    assert.ok(smaller[2] - smaller[0] < (moved[2] - moved[0]) * .85, "dragging the corner makes it smaller");
    const turn = await middleOf(page.locator("#text-box .turn")), now = await middleOf(page.locator("#text-box"));
    await drag(page, turn, [now[0] + 200, now[1]]);
    const upright = await inked((await save(page)).body);
    assert.ok(upright[3] - upright[1] > (upright[2] - upright[0]) * 2, "dragging the top dot turns it: " + upright);
    await shot(page, "text");
    await page.keyboard.press("Escape");
    await page.locator("#text-box").waitFor({ state: "hidden" });
    await tab(page, "Adjust");
    await page.mouse.click(...now);
    await page.locator("#words").waitFor();
    assert.equal(await page.locator("#words").inputValue(), "Hello <b>there</b>", "clicking text chooses it");
    // Text stays on its part of the photo when the photo turns.
    await tab(page, "Crop");
    await press(page, "Right");
    const [x0, y0, x1, y1] = await inked((await save(page)).body);
    near((x0 + x1) / 2, 600 - (upright[1] + upright[3]) / 2, 20, "turned text across"); near((y0 + y1) / 2, (upright[0] + upright[2]) / 2, 20, "turned text down");
    await tab(page, "Text");
    await page.locator("#panel .chip", { hasText: "Hello" }).click().catch(() => {});
    await press(page, "Remove text");
    assert.equal((await inked((await save(page)).body))[2], -1);
    await page.keyboard.press("Control+z");
    assert.ok((await inked((await save(page)).body))[2] > 0, "undo brings text back");
    assert.deepEqual(page.errors, []);
  },
  async "background"(browser) {
    const { page, drive } = await newPage(browser);
    // A plain cup on a plain table.
    const cup = await draw(page, `canvas.width = 900; canvas.height = 700; const sky = context.createLinearGradient(0, 0, 0, 700); sky.addColorStop(0, "#9fc4dd"); sky.addColorStop(1, "#c9b99a"); context.fillStyle = sky; context.fillRect(0, 0, 900, 700);
      context.fillStyle = "#b3202a"; context.beginPath(); context.roundRect(320, 200, 240, 330, 30); context.fill(); context.lineWidth = 34; context.strokeStyle = "#a01c25"; context.beginPath(); context.arc(575, 350, 75, -1.4, 1.4); context.stroke(); context.fillStyle = "#e9e0d8"; context.beginPath(); context.ellipse(440, 205, 118, 26, 0, 0, 7); context.fill();`, "image/jpeg");
    await open(page, cup, "Cup.jpg");
    await tab(page, "Background");
    await page.locator("#remove-background").click();
    await page.locator("#working-dialog").waitFor();
    await idle(page);
    await page.getByText("Fix the edges").waitFor();
    await shot(page, "background");
    let made = await save(page);
    assert.equal(made.name, "Cup.png");
    let { at } = await measure(page, made.body, [[.05, .05], [.95, .9], [.48, .55], [.4, .7]]);
    assert.deepEqual(at.map(color => color[3] > 128), [false, false, true, true], "only the cup is left: " + JSON.stringify(at));
    await press(page, "Color");
    await page.locator('#panel [aria-label="Yellow"]').click();
    made = await save(page);
    assert.equal(made.name, "Cup.jpg");
    near((await measure(page, made.body, [[.05, .05]])).at[0], [247, 208, 56], 4, "yellow behind");
    await press(page, "Blur");
    const [blurred] = (await measure(page, (await save(page)).body, [[.05, .05]])).at;
    near(blurred, [159, 196, 221], 14, "blurred background");
    await shot(page, "blur");
    await press(page, "See-through");
    // Erase part of the cup, then bring it back.
    await press(page, "Erase");
    const stage = await page.locator("#stage").boundingBox(), middle = [stage.x + stage.width / 2, stage.y + stage.height / 2];
    await drag(page, [middle[0] - 30, middle[1]], [middle[0] + 30, middle[1]]);
    ({ at } = await measure(page, (await save(page)).body, [[.5, .5], [.48, .7]]));
    assert.deepEqual(at.map(color => color[3] > 128), [false, true], "erased a hole");
    await press(page, "Bring back");
    await shot(page, "brush");
    await drag(page, [middle[0] - 40, middle[1]], [middle[0] + 40, middle[1]]);
    ({ at } = await measure(page, (await save(page)).body, [[.5, .5]]));
    assert.ok(at[0][3] > 240 && at[0][0] > 120, "brought it back");
    await page.keyboard.press("Control+z");
    ({ at } = await measure(page, (await save(page)).body, [[.5, .5]]));
    assert.ok(at[0][3] < 20, "undo");
    // Saved to Drive, closed, and opened again with everything still changeable.
    await page.locator("#save > summary").click();
    await page.locator("#save-drive").click();
    await page.getByText("Saved “Cup.png” to Google Drive").waitFor();
    await idle(page);
    assert.equal(drive.get("saved1").mimeType, "image/png");
    await page.locator("#back").click();
    await page.locator("#files .file", { hasText: "In Google Drive" }).click();
    await page.locator("#editor").waitFor();
    await idle(page);
    await tab(page, "Background");
    await press(page, "Put the background back");
    await page.locator("#save > summary").click();
    await page.locator("#save-drive").click();
    await page.getByText("Saved “Cup.jpg” to Google Drive").waitFor();
    assert.equal(drive.size, 1, "the same file is saved again");
    near((await measure(page, drive.get("saved1").body, [[.05, .05]])).at[0], [159, 196, 221], 6, "background is back");
    assert.deepEqual(page.errors, []);
  },
  async "keeping, Drive, phones"(browser) {
    const saved = new Map([["picked", { id: "picked", name: "Lake.png", mimeType: "image/png", modifiedTime: "2026-02-02T00:00:00Z" }]]);
    const { page, context } = await newPage(browser, { ...devices["Pixel 7"], theme: "dark", saved });
    saved.get("picked").body = await quarters(page);
    await shot(page, "phone-home");
    await open(page, await quarters(page));
    await tab(page, "Text");
    await press(page, "+ Add text");
    await page.locator("#words").fill("Kept");
    await shot(page, "phone-text");
    await page.waitForTimeout(1300);
    await page.reload();
    await page.locator("#files .file", { hasText: "Not saved" }).click();
    await page.locator("#editor").waitFor();
    await idle(page);
    await tab(page, "Text");
    await page.locator("#panel .chip", { hasText: "Kept" }).click().catch(() => {});
    assert.equal(await page.locator("#words").inputValue(), "Kept");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "nothing is wider than the phone");
    for (const name of ["Crop", "Adjust", "Background"]) { await tab(page, name); await page.waitForTimeout(100); await shot(page, "phone-" + name.toLowerCase()); }
    // Two fingers zoom.
    const touch = await context.newCDPSession(page), box = await page.locator("#stage").boundingBox(), x = box.x + box.width / 2, y = box.y + box.height / 2;
    const send = (type, apart) => touch.send("Input.dispatchTouchEvent", { type, touchPoints: apart ? [{ x: x - apart, y, id: 0 }, { x: x + apart, y, id: 1 }] : [] });
    await send("touchStart", 30); await send("touchMove", 60); await send("touchMove", 90); await send("touchEnd");
    assert.ok(await page.locator("#zoom-out").isEnabled(), "pinching zooms");
    await page.goBack();
    await page.locator("#home").waitFor();
    // Choosing from Google Drive
    await page.locator("#starts button", { hasText: "Google Drive" }).click();
    await page.locator("#editor").waitFor();
    assert.equal(await page.locator("#title").inputValue(), "Lake");
    await page.locator("#back").click();
    await page.locator("#home").waitFor();
    assert.equal(await page.locator("#files .file", { hasText: "Lake" }).count(), 0, "an untouched photo isn’t kept");
    await page.getByRole("button", { name: "Discard Test" }).click();
    await page.locator("#saved-photos").waitFor({ state: "hidden" });
    assert.deepEqual(page.errors, []);
  }
};

// Insert photo in the built Document and Presentation, and the picture window itself.
async function insert(app, browser) {
  const context = await browser.newContext({ viewport: { width: 1360, height: 860 } }), page = await context.newPage(), errors = [];
  page.setDefaultTimeout(15000);
  page.on("pageerror", error => errors.push(error.stack));
  page.on("dialog", dialog => { errors.push(dialog.message()); dialog.dismiss(); });
  try {
    await mockSignIn(context, app);
    await context.route("https://script.google.com/**", route => route.fulfill({ json: { email: "test@example.com", theme: "light", appAccess: { [app]: true } } }));
    const root = fileURLToPath(new URL(app + "-pages/", import.meta.url)), csp = readFileSync(root + "public/_headers", "utf8").split("Content-Security-Policy: ")[1].trim();
    await context.route("https://" + app + ".charlesmaus.com/**", route => {
      const { pathname } = new URL(route.request().url());
      return route.fulfill({ path: root + "dist" + (pathname === "/" ? "/index.html" : pathname), headers: { "Content-Security-Policy": csp } });
    });
    const saved = await mockDrive(context);
    await page.goto("https://" + app + ".charlesmaus.com/");
    // Noisy, so that it's a large file, with see-through sides.
    const body = await draw(page, `canvas.width = 1500; canvas.height = 1000; const noise = context.createImageData(700, 1000); for (let at = 0; at < noise.data.length; at++) noise.data[at] = at % 4 === 3 ? 255 : 120 + Math.random() * 135; context.putImageData(noise, 400, 0);`);
    saved.set("one", { id: "one", name: "Our dog.png", mimeType: "image/png", modifiedTime: "2026-02-02T00:00:00Z", appProperties: { cmApp: "photo" }, body });
    if (app === "document") {
      await page.locator(".cmChecklist button:enabled").first().waitFor();
      await page.mouse.click(680, 400);
      await page.keyboard.type("Before ");
      await page.locator(".docx-menubar__trigger", { hasText: "Insert" }).click();
      await page.getByRole("menuitem", { name: "Photo from Photo editor" }).click();
    } else await page.locator("#bar").getByRole("button", { name: "Photo" }).click();
    const choice = page.locator(".insert-photo-list button", { hasText: "Our dog" });
    await choice.locator("img").waitFor();
    await shot(page, "insert-" + app);
    await choice.click();
    await page.locator(".insert-photo").waitFor({ state: "detached" });
    if (app === "document") {
      await page.locator(".docx-pages img, .docx-pages image").first().waitFor();
      await page.keyboard.type(" after");
      await page.waitForTimeout(400);
      const event = page.waitForEvent("download");
      await page.getByTitle("Download Word file").click();
      const { unzipSync, strFromU8 } = createRequire(root)("fflate"), word = unzipSync(readFileSync(await (await event).path()));
      assert.ok(Object.keys(word).some(name => /^word\/media\/.*\.png$/.test(name)));
      assert.match(strFromU8(word["word/document.xml"]), /Before[\s\S]*<w:drawing[\s>][\s\S]*Our dog[\s\S]*after/);
    } else {
      await page.locator("#selection").waitFor();
      await page.waitForTimeout(300);
      // The see-through sides show the slide, not black.
      const dark = await page.evaluate(() => [...document.querySelectorAll("canvas")].filter(canvas => canvas.width > 400).map(canvas => { const { width, height } = canvas, { data } = canvas.getContext("2d").getImageData(0, 0, width, height); let count = 0; for (let at = 0; at < data.length; at += 4) if (data[at + 3] === 255 && data[at] + data[at + 1] + data[at + 2] < 20) count++; return count / width / height; }));
      assert.ok(dark.length && Math.max(...dark) < .02, "see-through parts stay see-through: " + dark);
    }
    await shot(page, "inserted-" + app);
    assert.deepEqual(errors, []);
    console.log("OK Insert photo in " + app);
  } catch (error) { console.log(errors); await page.screenshot({ path: (shots || "/tmp") + "/failed-" + app + ".png" }); throw error; }
  finally { await context.close(); }
}

const browser = await chromium.launch(), wanted = process.argv[2];
let failed = 0;
const attempt = async (name, task) => { try { await task(); console.log("OK", name); } catch (error) { failed++; console.log("FAILED", name, error); } };
if (wanted === "--insert") await Promise.all(["document", "presentation"].map(app => attempt("insert " + app, () => insert(app, browser))));
else await Promise.all(Object.entries(tests).filter(([name]) => !wanted || name.includes(wanted)).map(([name, test]) => attempt(name, () => test(browser))));
await browser.close();
process.exitCode = failed ? 1 : 0;
