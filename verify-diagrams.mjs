// Draws, saves and reopens diagrams in a real browser, with a stand-in for sign-in and Google Drive.
// Run node verify-diagrams.mjs from the repository, with Playwright available. After building Document
// and Presentation, run it with --insert to check Insert diagram in both.
import { createRequire } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { mockSignIn } from "./auth/mock.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const folder = fileURLToPath(new URL("diagrams-pages/", import.meta.url));
const types = { html: "text/html", js: "text/javascript", css: "text/css" };
const shots = process.env.SHOTS;

// Just enough of Drive: list, read, create, change and trash.
export async function mockDrive(context, files = new Map()) {
  let count = files.size;
  const state = { files, writes: 0, down: false };
  await context.route("https://www.googleapis.com/**", route => {
    const request = route.request(), url = new URL(request.url()), id = url.pathname.split("/files/")[1];
    const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "*" };
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    if (state.down) return route.fulfill({ status: 503, headers, json: {} });
    const about = file => ({ id: file.id, name: file.name, modifiedTime: file.modifiedTime, trashed: Boolean(file.trashed) });
    if (request.method() === "GET" && !id) return route.fulfill({ headers, json: { files: [...files.values()].filter(file => !file.trashed).reverse().map(about) } });
    const file = files.get(id);
    if (id && !file) return route.fulfill({ status: 404, headers, json: { error: { message: "File not found" } } });
    if (request.method() === "GET") return url.searchParams.get("alt") === "media" ? route.fulfill({ headers, contentType: "image/svg+xml", body: file.body }) : route.fulfill({ headers, json: about(file) });
    state.writes++;
    const next = file || { id: "file" + ++count };
    if (url.pathname.startsWith("/upload")) {
      const text = request.postDataBuffer().toString("utf8");
      const [, json, , body] = text.split("\r\n\r\n").flatMap(part => part.split(/\r\n--CM/));
      Object.assign(next, JSON.parse(json), { body });
    } else Object.assign(next, JSON.parse(request.postData()));
    next.modifiedTime = new Date(Date.UTC(2026, 0, 1) + state.writes * 60000).toISOString();
    files.set(next.id, next);
    return route.fulfill({ headers, json: about(next) });
  });
  return state;
}

export async function newPage(browser, options = {}) {
  const context = await browser.newContext({ viewport: { width: 1360, height: 860 }, ...options });
  const sign = await mockSignIn(context, "diagrams");
  const apps = Object.fromEntries(["cal", "checklist", "messaging", "document", "presentation", "diagrams"].map(app => [app, true]));
  await context.route("https://script.google.com/**", route => route.fulfill({ json: { email: "test@example.com", theme: options.theme || "light", appAccess: apps, layout: options.layout || {}, banners: [], popups: [], requests: [] } }));
  await context.route("https://diagrams.charlesmaus.com/**", route => {
    const name = new URL(route.request().url()).pathname.slice(1) || "index.html";
    return existsSync(folder + name) ? route.fulfill({ body: readFileSync(folder + name), contentType: types[name.split(".").pop()] }) : route.fulfill({ status: 404 });
  });
  const drive = await mockDrive(context, options.files);
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  page.errors = [];
  page.on("pageerror", error => page.errors.push(error.stack));
  page.on("console", message => { if (message.type() === "error" && !/status of (503|404)/.test(message.text())) page.errors.push(message.text()); });
  return { context, page, drive, sign };
}

async function run() {
  const browser = await chromium.launch();
  let page;
  const saved = () => page.waitForFunction(() => document.getElementById("save-state").dataset.state === "saved");
  const read = drive => JSON.parse(/<metadata id="cm-diagram">(.*?)<\/metadata>/s.exec([...drive.files.values()].at(-1).body)[1]
    .replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&"));
  const shot = name => shots && page.screenshot({ path: shots + "/" + name + ".png" });
  const ok = name => console.log("OK", name);
  const key = (...names) => names.reduce((before, name) => before.then(() => page.keyboard.press(name)), Promise.resolve());
  const type = text => page.keyboard.type(text);
  const box = text => page.locator("#drawing [data-node]", { hasText: text }).locator(":scope > :first-child").boundingBox();
  const middle = async text => { const { x, y, width, height } = await box(text); return [x + width / 2, y + height / 2]; };
  const drag = async (from, to) => { await page.mouse.move(...from); await page.mouse.down(); await page.mouse.move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, { steps: 4 }); await page.mouse.move(...to, { steps: 4 }); await page.mouse.up(); };
  try {
    const first = await newPage(browser);
    page = first.page;
    const { drive } = first;
    await page.goto("https://diagrams.charlesmaus.com/");
    await page.getByText("No diagrams yet").waitFor();
    await shot("gallery-empty");

    // A flowchart
    await page.getByRole("button", { name: /^Flowchart/ }).click();
    await page.locator("#drawing [data-node]").nth(4).waitFor();
    assert.equal(drive.writes, 0, "an untouched template isn't saved");
    await shot("flow-template");
    await page.locator("#title").fill("Morning plan");
    await saved();
    assert.match(page.url(), /\?file=file1$/);
    assert.equal(drive.files.get("file1").name, "Morning plan.svg");
    ok("naming a new flowchart saves it");

    await page.mouse.click(...await middle("First step"));
    await type("Make coffee & <b>toast</b>");
    await key("Enter");
    await saved();
    assert.ok(read(drive).nodes.some(node => node.text === "Make coffee & <b>toast</b>"));
    assert.equal(await page.locator("#drawing b").count(), 0);
    ok("typing replaces a shape's text, and markup stays text");

    const before = read(drive).nodes.find(node => node.text === "Finish");
    const [x, y] = await middle("Finish");
    await drag([x, y], [x - 180, y + 90]);
    await saved();
    const after = read(drive).nodes.find(node => node.text === "Finish");
    assert.ok(after.x < before.x - 80 && after.y > before.y + 40, JSON.stringify([before, after]));
    ok("dragging moves a shape");
    await shot("flow-moved");
    await key("Control+z");
    await saved();
    assert.deepEqual(read(drive).nodes.find(node => node.text === "Finish"), before);
    await key("Control+y");
    await saved();
    assert.deepEqual(read(drive).nodes.find(node => node.text === "Finish"), after);
    ok("undo and redo");

    // Connect Make changes to Finish by dragging from its bottom dot.
    await page.mouse.click(...await middle("Make changes"));
    const dot = await page.locator('.connect[data-side="bottom"]').boundingBox();
    await drag([dot.x + dot.width / 2, dot.y + dot.height / 2], await middle("Finish"));
    await saved();
    let doc = read(drive);
    const id = text => doc.nodes.find(node => node.text === text).id;
    assert.ok(doc.edges.some(edge => edge.from === id("Make changes") && edge.to === id("Finish") && edge.fromSide === "bottom"));
    await shot("flow-connected");
    await page.locator('[data-key="label"]').click();
    await type("Give up");
    await key("Enter");
    await page.locator('[data-key="dashed"]').click();
    await saved();
    assert.ok(read(drive).edges.some(edge => edge.text === "Give up" && edge.dashed));
    ok("dragging a dot makes an arrow, which takes a label and a dashed line");

    // A click on a dot adds the next step.
    await page.mouse.click(...await middle("Finish"));
    const next = await page.locator('.connect[data-side="left"]').boundingBox();
    await page.mouse.click(next.x + next.width / 2, next.y + next.height / 2);
    await type("Go outside");
    await key("Escape");
    await saved();
    doc = read(drive);
    assert.ok(doc.edges.some(edge => edge.from === id("Finish") && edge.to === id("Go outside")));
    ok("clicking a dot adds a joined shape");

    // Colors, shape, duplicate and delete
    await page.getByRole("button", { name: "Purple" }).click();
    await page.locator('[data-key="shape"]').selectOption("database");
    await key("Escape");
    await page.mouse.click(...await middle("Go outside"));
    await key("Control+d");
    await saved();
    assert.equal(read(drive).nodes.filter(node => node.text === "Go outside" && node.color === "purple" && node.shape === "database").length, 2);
    await key("Delete");
    await saved();
    assert.equal(read(drive).nodes.filter(node => node.text === "Go outside").length, 1);
    ok("color, shape, duplicate and delete");

    await page.locator('#shapes [data-shape="note"]').click();
    await type("Remember the umbrella, the keys and the long list of other things that need to come along today");
    await key("Enter");
    await saved();
    const note = read(drive).nodes.find(node => node.text.startsWith("Remember"));
    assert.ok(note.h > 84);
    ok("a shape grows to hold its text");
    await page.locator("#zoom-fit").click();
    await key("Escape");
    await shot("flow-full");

    // Lasso, then move together
    const area = await page.locator("#canvas").boundingBox();
    await drag([area.x + 6, area.y + 6], [area.x + area.width - 90, area.y + area.height - 60]);
    assert.equal(await page.locator("#marks .picked").count(), read(drive).nodes.length);
    await key("Escape");
    ok("dragging over an empty spot selects everything inside");

    // Pictures
    const download = async name => { await page.locator("#use > summary").click(); const event = page.waitForEvent("download"); await page.getByRole("button", { name }).click(); return readFileSync(await (await event).path()); };
    const png = await download("Download PNG");
    assert.equal(png.subarray(1, 4).toString(), "PNG");
    if (shots) (await import("node:fs")).writeFileSync(shots + "/export.png", png);
    await page.waitForTimeout(1300);
    assert.match((await download("Download SVG")).toString(), /^<svg /);
    await first.context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.waitForTimeout(1300);
    await page.locator("#use > summary").click();
    await page.getByRole("button", { name: "Copy picture" }).click();
    await page.getByText("Copied").waitFor();
    assert.deepEqual(await page.evaluate(async () => (await navigator.clipboard.read())[0].types), ["image/png"]);
    ok("PNG, SVG and copied pictures");
    await page.waitForTimeout(1300);

    // Reopen from the list
    await page.locator("#back").click();
    await page.locator("#files img").first().waitFor();
    await shot("gallery");
    await page.getByRole("link", { name: /Morning plan/ }).click();
    await page.locator("#drawing [data-node]").first().waitFor();
    assert.equal(await page.locator("#drawing [data-node]").count(), read(drive).nodes.length);
    await page.goBack();
    await page.locator("#files a").first().waitFor();
    ok("the list, a preview, reopening and the Back button");

    // A mind map from the keyboard
    await page.getByRole("button", { name: /^Mind map/ }).click();
    await page.locator("#drawing [data-node]").nth(4).waitFor();
    await type("Summer trip");
    await key("Enter");
    await key("ArrowRight");
    await type("Places to stay");
    await key("Tab");
    await type("Cabin by the lake");
    await key("Enter", "Enter");
    await type("Campground");
    await key("Tab");
    await type("Bring the big tent");
    await key("Enter");
    await saved();
    doc = read(drive);
    assert.equal(doc.kind, "mind");
    const parent = text => doc.nodes.find(node => node.id === doc.nodes.find(node => node.text === text).parent)?.text;
    assert.equal(parent("Cabin by the lake"), "Places to stay");
    assert.equal(parent("Campground"), "Places to stay");
    assert.equal(parent("Bring the big tent"), "Campground");
    await shot("mind");
    ok("a mind map typed with Tab and Enter");
    await drag(await middle("Campground"), await middle("Third idea"));
    await saved();
    doc = read(drive);
    assert.equal(parent("Campground"), "Third idea");
    assert.equal(parent("Bring the big tent"), "Campground");
    assert.equal(doc.nodes.find(node => node.text === "Bring the big tent").side, "left");
    ok("dragging a topic onto another moves its branch");
    await page.mouse.click(...await middle("Third idea"));
    await page.getByRole("button", { name: "Hide branch" }).click();
    await saved();
    assert.equal(await page.locator("#drawing [data-node]").count(), doc.nodes.length - 2);
    await page.locator("[data-fold]").click();
    await saved();
    assert.equal(await page.locator("#drawing [data-node]").count(), doc.nodes.length);
    ok("branches hide and show");
    await page.mouse.click(...await middle("Third idea"));
    await key("Delete");
    await saved();
    assert.equal(read(drive).nodes.length, doc.nodes.length - 3);
    ok("deleting a topic deletes its branch");
    const overlap = read(drive).nodes.some((a, i, all) => all.some((b, j) => j > i && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h));
    assert.equal(overlap, false);

    // Out of reach, then back
    drive.down = true;
    await page.mouse.click(...await middle("Second idea"));
    await type("Food");
    await key("Enter");
    await page.waitForFunction(() => document.getElementById("save-state").dataset.state === "failed", null, { timeout: 9000 });
    drive.down = false;
    await page.reload();
    await page.locator("#drawing", { hasText: "Food" }).waitFor();
    await saved();
    assert.ok(read(drive).nodes.some(node => node.text === "Food"));
    ok("changes made while Drive is down survive a reload and save later");

    // Changed on two devices
    drive.down = true;
    await page.mouse.click(...await middle("Food"));
    await type("From here");
    await key("Enter");
    await page.waitForTimeout(100);
    const file = [...drive.files.values()].at(-1);
    file.body = file.body.replaceAll("Food", "From there");
    file.modifiedTime = "2027-01-01T00:00:00.000Z";
    await page.goto("about:blank");
    drive.down = false;
    await page.goto("https://diagrams.charlesmaus.com/?file=" + file.id);
    await page.locator("#drawing", { hasText: "From there" }).waitFor();
    await page.getByText("changed on another device").waitFor();
    await page.locator("#back").click();
    await page.getByRole("link", { name: /from this device/ }).waitFor();
    await page.waitForFunction(() => !document.body.textContent.includes("On this device only"));
    assert.match([...drive.files.values()].at(-1).body, /From here/);
    ok("changes on two devices are both kept");

    // Deleting
    const link = page.locator("#files li", { hasText: "from this device" });
    await link.getByRole("button", { name: /Delete/ }).click();
    await link.getByRole("button", { name: /Delete/ }).click();
    await page.getByText("Google Drive trash").waitFor();
    assert.equal([...drive.files.values()].at(-1).trashed, true);
    ok("deleting takes two clicks and uses the Drive trash");

    // A file someone tampered with
    drive.files.set("bad", { id: "bad", name: "Bad.svg", modifiedTime: "2026-05-05T00:00:00Z", body: '<svg xmlns="http://www.w3.org/2000/svg"><script>window.hacked=1</script><metadata id="cm-diagram">' +
      JSON.stringify({ kind: "flow", nodes: [{ id: 'a" onload="hacked=1', x: 0 }, { id: "ok", x: "1e9", y: null, w: -5, color: "url(x)", shape: "__proto__", text: "Fine" }], edges: [{ id: "e", from: "ok", to: "gone" }] }) + "</metadata></svg>" });
    await page.goto("https://diagrams.charlesmaus.com/?file=bad");
    await page.locator("#drawing", { hasText: "Fine" }).waitFor();
    assert.equal(await page.locator("#drawing [data-node]").count(), 1);
    assert.equal(await page.evaluate(() => window.hacked), undefined);
    ok("a changed file can't add anything else to the page");
    assert.deepEqual(page.errors, []);
    await first.context.close();

    // Phone
    const phone = await newPage(browser, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, files: drive.files });
    page = phone.page;
    await page.goto("https://diagrams.charlesmaus.com/");
    await page.locator("#files img").first().waitFor();
    await shot("phone-gallery");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
    await page.getByRole("button", { name: /^Flowchart/ }).tap();
    await page.locator("#drawing [data-node]").nth(4).waitFor();
    await page.touchscreen.tap(...await middle("First step"));
    await shot("phone-flow");
    await page.touchscreen.tap(...await middle("First step"));
    await page.locator("#words").waitFor();
    await page.locator("#words").fill("Tapped");
    await key("Enter");
    await saved();
    assert.ok(read(phone.drive).nodes.some(node => node.text === "Tapped"));
    const right = await page.locator('.connect[data-side="left"]').boundingBox();
    await page.touchscreen.tap(right.x + right.width / 2, right.y + right.height / 2);
    await page.locator("#words").fill("Next");
    await key("Enter");
    await saved();
    assert.ok(read(phone.drive).nodes.some(node => node.text === "Next"));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
    await shot("phone-flow-2");
    ok("tapping selects, edits and adds on a phone");
    assert.deepEqual(page.errors, []);
    await phone.context.close();

    // Drive not allowed yet
    const fresh = await newPage(browser, { theme: "dark" });
    page = fresh.page;
    fresh.sign.needed = true;
    await page.goto("https://diagrams.charlesmaus.com/");
    await page.getByRole("button", { name: "Connect Google Drive" }).waitFor();
    await page.getByRole("button", { name: /^Mind map/ }).click();
    await type("Kept here");
    await key("Enter");
    await page.getByText("Saved on this device only").waitFor();
    await shot("dark-mind");
    await page.locator("#save-connect").click();
    await saved();
    assert.equal(fresh.sign.prompts, 1);
    assert.equal(fresh.drive.files.size, 1);
    await page.locator("#back").click();
    await page.locator("#files img").first().waitFor();
    await shot("dark-gallery");
    ok("works before Google Drive is connected, then saves there");
    assert.deepEqual(page.errors, []);
  } catch (error) { console.log(page.errors); await page.screenshot({ path: (shots || "/tmp") + "/failed.png" }); throw error; }
  finally { await browser.close(); }
}

// Insert diagram in the built Document and Presentation.
async function runInsert(app) {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1360, height: 860 } });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.stack));
  page.on("dialog", dialog => { errors.push(dialog.message()); dialog.dismiss(); });
  try {
    await mockSignIn(context, app);
    await context.route("https://script.google.com/**", route => route.fulfill({ json: { email: "test@example.com", theme: "light", appAccess: { [app]: true } } }));
    const root = fileURLToPath(new URL(app + "-pages/", import.meta.url));
    const csp = readFileSync(root + "public/_headers", "utf8").split("Content-Security-Policy: ")[1].trim();
    await context.route("https://" + app + ".charlesmaus.com/**", route => {
      const { pathname } = new URL(route.request().url());
      return route.fulfill({ path: root + "dist" + (pathname === "/" ? "/index.html" : pathname), headers: { "Content-Security-Policy": csp } });
    });
    const doc = { kind: "mind", nodes: [{ id: "a", text: "Trip", color: "dark", size: 18 }, { id: "b", parent: "a", text: "Food", color: "blue" }] };
    await mockDrive(context, new Map([["one", { id: "one", name: "Trip map.svg", modifiedTime: "2026-02-02T00:00:00Z",
      body: '<svg xmlns="http://www.w3.org/2000/svg"><metadata id="cm-diagram">' + JSON.stringify(doc) + "</metadata></svg>" }]]));
    await page.goto("https://" + app + ".charlesmaus.com/");
    if (app === "document") {
      await page.locator(".cmChecklist button:enabled").first().waitFor();
      await page.mouse.click(680, 400);
      await page.keyboard.type("Before ");
      await page.locator(".docx-menubar__trigger", { hasText: "Insert" }).click();
      await page.getByRole("menuitem", { name: "Diagram" }).click();
    } else await page.locator("#bar").getByRole("button", { name: "Diagram" }).click();
    const choice = page.locator(".insert-diagram-list button", { hasText: "Trip map" });
    await choice.locator("img").waitFor();
    if (shots) await page.screenshot({ path: shots + "/insert-" + app + ".png" });
    await choice.click();
    await page.locator(".insert-diagram").waitFor({ state: "detached" });
    if (app === "document") {
      await page.locator(".docx-pages img, .docx-pages image").first().waitFor();
      await page.keyboard.type(" after");
      await page.waitForTimeout(400);
      const event = page.waitForEvent("download");
      await page.getByTitle("Download Word file").click();
      const { unzipSync, strFromU8 } = createRequire(root)("fflate");
      const word = unzipSync(readFileSync(await (await event).path()));
      assert.ok(Object.keys(word).some(name => /^word\/media\/.*\.png$/.test(name)));
      assert.match(strFromU8(word["word/document.xml"]), /Before[\s\S]*<w:drawing[\s>][\s\S]*Trip map[\s\S]*after/);
    } else await page.locator("#selection").waitFor();
    if (shots) await page.screenshot({ path: shots + "/inserted-" + app + ".png" });
    assert.deepEqual(errors, []);
    console.log("OK Insert diagram in " + app);
  } catch (error) { console.log(errors); await page.screenshot({ path: (shots || "/tmp") + "/failed-" + app + ".png" }); throw error; }
  finally { await browser.close(); }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) await (process.argv.includes("--insert") ? Promise.all(["document", "presentation"].map(runInsert)) : run());
