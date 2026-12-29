// Drives Home Inventory in a browser against the real Apps Script code, with a handheld scanner's typing, printed
// labels and a stand-in camera that films one of those labels. The sign-in service is replaced.
// Install document-pages first, then run node auth/inventory-test.mjs. Set SHOTS to a folder for screenshots.
import {createRequire} from "node:module";
import {existsSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {fileURLToPath} from "node:url";
import assert from "node:assert/strict";
const root = fileURLToPath(new URL("..", import.meta.url));
process.chdir(root);
const require = createRequire(import.meta.url);
const {chromium} = createRequire(root + "document-pages/package.json")("playwright-core");
const {context: backend, records} = require("../verify-sessions.cjs");
const email = "inventory-browser@example.com";
records.set(backend.platformUserKey_(email), JSON.stringify({email, inventoryInvited: true}));
const oldId = crypto.randomUUID();
records.set(backend.inventoryPrefix_(email) + oldId, JSON.stringify({id: oldId, revision: "a", title: "Flashlight", location: "Hall closet", category: "Tools", notes: "", file: "", maintenanceId: "", quantity: 2}));

const folder = mkdtempSync(tmpdir() + "/inventory-"), film = folder + "/camera.y4m";
const launch = args => chromium.launch({headless: true, args, ...(process.env.CHROME && {executablePath: process.env.CHROME})});
let browser = await launch();
const errors = [];
let offline = false, loseAnswer = false;
const address = "https://inventory.charlesmaus.com/";
async function open(options = {}) {
  const context = await browser.newContext({deviceScaleFactor: 2, permissions: ["camera"], ...options});
  context.setDefaultTimeout(10000);
  await context.addInitScript(() => { window.print = () => {}; });
  await context.route("**/*", route => {
    const request = route.request(), url = new URL(request.url());
    const headers = {"Access-Control-Allow-Origin": new URL(address).origin, "Access-Control-Allow-Credentials": "true", "Access-Control-Allow-Headers": "Content-Type"};
    if (request.method() === "OPTIONS") return route.fulfill({status: 204, headers});
    if (url.hostname === "script.google.com") {
      if (offline) return route.abort();
      const json = backend.doPost({postData: {contents: request.postData()}});
      if (loseAnswer) { loseAnswer = false; return route.abort(); }
      return route.fulfill({headers, json});
    }
    if (url.hostname === "signin.charlesmaus.com") {
      const session = url.pathname === "/session" ? backend.newAppSession_(email, "inventory", Date.now() + 3600000, "test") : {};
      return route.fulfill({headers, json: {signedIn: true, ...session, ...(url.pathname === "/access" && backend.platformAppAccess_(email))}});
    }
    const path = "inventory-pages" + (url.pathname === "/" ? "/index.html" : url.pathname);
    return url.origin === new URL(address).origin && existsSync(path) ? route.fulfill({path}) : route.fulfill({status: 404});
  });
  const page = await context.newPage();
  page.on("pageerror", error => errors.push(error.message));
  page.on("dialog", dialog => dialog.accept());
  await page.goto(address);
  await page.locator("#inventory-workspace").waitFor();
  return page;
}
const shot = async (page, name, options) => { if (process.env.SHOTS) await page.screenshot({path: process.env.SHOTS + "/" + name + ".png", ...options}); };
const fits = async page => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth &&
  [...document.querySelectorAll("dialog[open]")].every(dialog => dialog.scrollWidth <= dialog.clientWidth)), "Something is wider than the screen");
// What a handheld scanner does.
const scan = async (page, code) => { await page.keyboard.type(code); await page.keyboard.press("Enter"); };
const closed = (page, id) => page.locator("#" + id).waitFor({state: "hidden"});
const rows = page => page.locator("#panel .inventory-rows li").evaluateAll(items => items.map(item => item.children[0].textContent + ": " + item.children[1].textContent));
const soup = "041196910759", beans = "4006381333931";
try {
  let page = await open({viewport: {width: 1280, height: 900}});
  // Items from before are still there, outside any slot.
  await page.locator("#item-list").getByText("Hall closet").waitFor();
  assert.equal(await page.locator("#item-list .inventory-where li").textContent(), "Not in a slot2");

  const tab = name => page.getByRole("button", {name, exact: true}).click();
  const addPlace = async (name, slots) => {
    const form = page.locator("#place-editor");
    await form.getByLabel("Name").fill(name);
    if (slots) await form.getByLabel("How many slots").fill(String(slots));
    await form.getByRole("button", {name: "Save"}).click();
    await closed(page, "place-editor");
  };
  await tab("Rooms");
  for (const name of ["Kitchen", "Garage"]) { await page.getByRole("button", {name: "Add room"}).click(); await addPlace(name); }
  const room = name => page.locator(".inventory-room").filter({has: page.getByRole("heading", {name, exact: true})});
  await room("Kitchen").getByRole("button", {name: "Add shelf"}).click();
  await addPlace("Pantry", 12);
  await room("Garage").getByRole("button", {name: "Add shelf"}).click();
  await addPlace("Tool shelf", 3);
  assert.equal(await room("Kitchen").locator(".inventory-slots button").count(), 12);
  // Numbers sort as numbers.
  assert.equal(await room("Kitchen").locator(".inventory-slots button strong").nth(9).textContent(), "Slot 10");
  const codes = () => page.evaluate(() => allSlots().map(slot => [slot.path, slot.code]));
  const slotCode = Object.fromEntries(await codes());
  const [slot1, slot2] = ["Kitchen › Pantry › Slot 1", "Kitchen › Pantry › Slot 2"].map(path => slotCode[path]);

  // A new product: scan the slot, add to it, scan the product, name it once.
  const panel = page.locator("#panel"), stock = page.locator("#stock"), editor = page.locator("#editor");
  await scan(page, slot1);
  await panel.getByText("This slot is empty.").waitFor();
  await panel.getByRole("button", {name: "Add to slot"}).click();
  await scan(page, soup);
  await page.getByText(soup + " isn’t in your inventory yet.").waitFor();
  await page.getByRole("button", {name: "Add a new item"}).click();
  await editor.getByLabel("Item name").fill("Tomato soup");
  await editor.getByLabel("How many").fill("4");
  assert.equal(await editor.getByLabel("Put them in").locator("option:checked").textContent(), "Slot 1");
  // Scanning while typing somewhere else adds the barcode and leaves the text alone.
  await editor.getByLabel("Notes").fill("Low salt");
  await editor.getByLabel("Notes").focus();
  await page.waitForTimeout(100);
  await scan(page, "I-SECOND");
  assert.equal(await editor.getByLabel("Notes").inputValue(), "Low salt");
  assert.equal(await editor.locator("#code-list li").count(), 2);
  await editor.getByRole("button", {name: "Remove barcode I-SECOND"}).click();
  await editor.getByRole("button", {name: "Save item"}).click();
  await closed(page, "editor");
  assert.deepEqual(await rows(page), ["Tomato soup: 4"]);

  // Each scan in the Add form counts one more. An answer that gets lost doesn't count twice.
  await scan(page, slot2);
  await panel.getByRole("button", {name: "Add to slot"}).click();
  await scan(page, soup);
  await page.waitForTimeout(100);
  await scan(page, "0" + soup);
  await stock.getByText("Tomato soup: 2").waitFor();
  loseAnswer = true;
  await stock.locator("#save-stock").click();
  await stock.locator(".dialog-status").filter({hasText: /./}).filter({hasNotText: "Saving"}).waitFor();
  await stock.locator("#save-stock").click();
  await closed(page, "stock");
  assert.deepEqual(await rows(page), ["Tomato soup: 2"]);

  // Scanning an item shows its slots and how many are in each.
  await scan(page, soup);
  await panel.getByRole("heading", {name: "Tomato soup"}).waitFor();
  assert.deepEqual(await rows(page), ["Kitchen › Pantry › Slot 1: 4", "Kitchen › Pantry › Slot 2: 2"]);
  await shot(page, "item");
  // Removing, with too many first.
  await panel.getByRole("button", {name: "Remove"}).nth(1).click();
  await stock.getByLabel("How many").fill("3");
  await stock.locator("#save-stock").click();
  await stock.getByText("Only 2 are in this slot.").waitFor();
  await stock.getByLabel("How many").fill("1");
  await stock.locator("#save-stock").click();
  await closed(page, "stock");
  assert.deepEqual(await rows(page), ["Kitchen › Pantry › Slot 1: 4", "Kitchen › Pantry › Slot 2: 1"]);

  // Putting away something that isn't in a slot, by scanning where it goes.
  await panel.getByRole("button", {name: "Close"}).click();
  await tab("Items");
  await page.getByRole("button", {name: "Flashlight"}).click();
  await panel.getByRole("button", {name: "Put away"}).click();
  await scan(page, slotCode["Garage › Tool shelf › Slot 1"]);
  await stock.getByText("Going in Garage › Tool shelf › Slot 1").waitFor();
  await stock.locator("#save-stock").click();
  await closed(page, "stock");
  assert.deepEqual(await rows(page), ["Garage › Tool shelf › Slot 1: 2"]);
  // Adding an item with no barcode yet, and scanning one onto it.
  await scan(page, beans);
  await page.locator("#unknown").getByLabel("Or it belongs to").selectOption({label: "Flashlight"});
  await page.locator("#unknown").getByRole("button", {name: "Add the barcode"}).click();
  await panel.getByText("Barcode " + beans).waitFor();

  // An audit by scanning: 3 soups instead of 4, and a flashlight that wasn't listed.
  await scan(page, slot1);
  await panel.getByRole("button", {name: "Audit slot"}).click();
  const audit = page.locator("#audit");
  for (const code of [soup, soup, beans, soup]) { await page.waitForTimeout(80); await scan(page, code); }
  await audit.getByText("Tomato soup: 3 counted").waitFor();
  await audit.getByText("Not listed here").waitFor();
  await shot(page, "audit");
  offline = true;
  await audit.getByRole("button", {name: "Save audit"}).click();
  await audit.locator(".dialog-status").filter({hasText: /./}).filter({hasNotText: "Saving"}).waitFor();
  offline = false;
  await audit.getByRole("button", {name: "Save audit"}).click();
  await closed(page, "audit");
  assert.deepEqual(await rows(page), ["Flashlight: 1", "Tomato soup: 3"]);
  await panel.getByText("Last audited").waitFor();
  await panel.getByText("Latest changes").click();
  await panel.getByText("Audit: Tomato soup was 4, now 3").waitFor();
  await shot(page, "slot");
  await panel.getByRole("button", {name: "Close"}).click();

  // Finding things, and the history.
  await page.locator("#filter").fill("slot 2");
  assert.deepEqual(await page.locator("#item-list h2").allTextContents(), ["Tomato soup"]);
  await page.locator("#filter").fill("");
  await page.locator("#place").selectOption({label: "Garage"});
  assert.deepEqual(await page.locator("#item-list h2").allTextContents(), ["Flashlight"]);
  await page.locator("#place").selectOption("");
  await fits(page);
  await shot(page, "computer-items");
  await tab("History");
  await page.getByText("Moved 2 × Flashlight").waitFor();
  assert.equal(await page.locator("#history-list li").count(), 6);
  await tab("Rooms");
  await fits(page);
  await shot(page, "computer-rooms");

  // Printed labels: 3 on the first sheet after 12 used ones, and every barcode can be read back.
  await page.getByRole("button", {name: "Print all slot labels"}).click();
  await page.locator("#print").getByLabel("Copies of each").fill("2");
  await page.locator("#print").getByLabel("First free label").fill("13");
  await page.locator("#print").getByRole("button", {name: "Print", exact: true}).click();
  assert.equal(await page.locator("#labels .label-sheet").count(), 2);
  assert.equal(await page.locator("#labels svg").count(), 30);
  await page.emulateMedia({media: "print"});
  assert.ok(await page.locator("#labels .label-sheet > div").evaluateAll(cells => cells.every(cell => cell.scrollHeight <= cell.clientHeight)));
  await page.locator(".label-sheet").first().screenshot({path: folder + "/sheet.png"});
  await shot(page, "labels");
  const pdf = await page.pdf({preferCSSPageSize: true, printBackground: false, ...(process.env.SHOTS && {path: process.env.SHOTS + "/labels.pdf"})});
  assert.equal(pdf.toString("latin1").match(/\/Type \/Page\b/g).length, 2);
  const picture = "data:image/png;base64," + (await import("node:fs")).readFileSync(folder + "/sheet.png").toString("base64");
  await page.emulateMedia({media: "screen"});
  await page.addScriptTag({url: "zxing.js"});
  const readBack = await page.evaluate(async source => {
    const image = new Image();
    image.src = source;
    await image.decode();
    const canvas = Object.assign(document.createElement("canvas"), {width: image.width, height: image.height}), paper = canvas.getContext("2d");
    paper.drawImage(image, 0, 0);
    await ZXingWASM.prepareZXingModule({overrides: {locateFile: name => name}, fireImmediately: true});
    const found = await ZXingWASM.readBarcodes(paper.getImageData(0, 0, canvas.width, canvas.height), {formats: ["Code128"], tryHarder: true, maxNumberOfSymbols: 100});
    return found.map(result => result.text);
  }, picture);
  assert.equal(readBack.length, 18);
  assert.ok(readBack.every(code => Object.values(slotCode).includes(code)));

  // Films the label of slot 1 for the camera, a little tilted, as raw 4:2:0 video.
  const frame = Buffer.from(await page.evaluate(async code => {
    const svg = cmLabels.barcode(code);
    svg.setAttribute("width", 760);
    svg.setAttribute("height", 200);
    const image = new Image();
    image.src = "data:image/svg+xml;base64," + btoa(new XMLSerializer().serializeToString(svg));
    await image.decode();
    const canvas = Object.assign(document.createElement("canvas"), {width: 1280, height: 720}), paper = canvas.getContext("2d");
    paper.fillStyle = "#bbb"; paper.fillRect(0, 0, 1280, 720);
    paper.translate(640, 360); paper.rotate(.12);
    paper.fillStyle = "#fff"; paper.fillRect(-400, -130, 800, 260);
    paper.drawImage(image, -380, -100, 760, 200);
    const {data} = paper.getImageData(0, 0, 1280, 720);
    let text = "";
    for (let at = 0; at < data.length; at += 4) text += String.fromCharCode(16 + data[at] * 219 / 255);
    return btoa(text);
  }, slot1), "base64");
  const still = Buffer.concat([Buffer.from("FRAME\n"), frame, Buffer.alloc(640 * 360 * 2, 128)]);
  writeFileSync(film, Buffer.concat([Buffer.from("YUV4MPEG2 W1280 H720 F10:1 Ip A1:1 C420jpeg\n"), ...Array(5).fill(still)]));
  await browser.close();

  browser = await launch(["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--use-file-for-fake-video-capture=" + film]);
  page = await open({viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true});
  await fits(page);
  await shot(page, "phone-items", {fullPage: true});
  await page.locator("#scan-form .use-camera").click();
  await page.locator("#panel").getByRole("heading", {name: "Slot 1", exact: true}).waitFor();
  await closed(page, "camera");
  assert.equal(await page.locator("#camera video").evaluate(video => video.srcObject), null);
  await fits(page);
  await shot(page, "phone-slot");
  // In an audit the camera stays open, and one barcode that stays in view counts once.
  await page.locator("#panel").getByRole("button", {name: "Audit slot"}).click();
  await fits(page);
  await shot(page, "phone-audit");
  await page.locator("#audit .use-camera").click();
  await page.locator("#camera-note").getByText("This is the right slot.").waitFor();
  await fits(page);
  await shot(page, "phone-camera");
  await page.locator("#camera-done").click();
  await page.locator("#audit .cancel").click();
  await page.locator("#panel").getByRole("button", {name: "Add to slot"}).click();
  await fits(page);
  await shot(page, "phone-add");
  await page.locator("#stock .cancel").click();
  await page.locator("#panel").getByRole("button", {name: "Close"}).click();
  await page.getByRole("button", {name: "Rooms", exact: true}).click();
  await fits(page);
  await shot(page, "phone-rooms", {fullPage: true});
  // Deleting a room keeps what was in it.
  await page.locator(".inventory-room").filter({hasText: "Pantry"}).getByRole("button", {name: "Edit room"}).click();
  await page.locator("#remove-place").click();
  await closed(page, "place-editor");
  await page.getByRole("button", {name: "Items", exact: true}).click();
  assert.match(await page.locator("#item-list article").filter({hasText: "Tomato soup"}).textContent(), /4 in total.*Not in a slot4/);
  assert.deepEqual(errors, []);
  console.log("Passed: Home Inventory rooms, shelves, slots, scanning, camera, audits, labels, history and phone layout.");
} finally {
  await browser.close();
  rmSync(folder, {recursive: true, force: true});
}
