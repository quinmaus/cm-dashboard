// Plays every game in a real browser against the local server. See README.md.
import assert from "node:assert/strict";
import { existsSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
const { chromium, devices } = createRequire(import.meta.url)(process.env.PLAYWRIGHT || "../document-pages/node_modules/playwright-core");
const shots = process.env.SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const browser = await chromium.launch();
const problems = [];
const site = "https://games.charlesmaus.com/";
// Names are new each time, so an earlier run's scores don't matter.
const run = Date.now().toString(36);

async function person(name, { phone, theme = "light" } = {}) {
  const context = await browser.newContext(phone ? devices["iPhone 13"] : { viewport: { width: 1280, height: 900 }, deviceScaleFactor: shots ? 2 : 1 });
  await context.grantPermissions(["local-network-access", "clipboard-write", "clipboard-read"], { origin: site.slice(0, -1) }).catch(() => context.grantPermissions(["clipboard-write"], { origin: site.slice(0, -1) }));
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on("pageerror", error => problems.push(name + ": " + error.message));
  page.on("console", message => { if (message.type() === "error" && !/net::ERR|status of 404/.test(message.text())) problems.push(name + ": " + message.text()); });
  page.on("dialog", dialog => dialog.accept());
  page.posted = [];
  await page.addInitScript(token => {
    if (!sessionStorage.getItem("cm-apps.session")) sessionStorage.setItem("cm-apps.session", token);
    const Socket = window.WebSocket;
    window.WebSocket = class extends Socket { constructor(url) { super(url.replace("wss://play.charlesmaus.com", "ws://127.0.0.1:8794")); window.lastSocket = this; } };
  }, name + "-" + run);
  await page.route("https://script.google.com/**", route => {
    const { action, value } = route.request().postDataJSON();
    const access = { cal: true, checklist: true, games: true, spaces: true };
    const json = action === "spaces-list" ? { spaces: [{ id: "s1", title: "Family" }] }
      : action === "spaces-message" ? (page.posted.push(value), {}) : action === "layout-get" ? { layout: {}, banners: [] }
        : { email: name + "-" + run + "@example.com", appAccess: access, theme, layout: {}, banners: [], popups: [], requests: [] };
    return route.fulfill({ json });
  });
  await page.route("https://play.charlesmaus.com/**", async route => {
    const reply = await fetch("http://127.0.0.1:8794" + new URL(route.request().url()).pathname, { method: "POST", headers: { Origin: site.slice(0, -1) }, body: route.request().postData() });
    return route.fulfill({ status: reply.status, headers: { "Access-Control-Allow-Origin": site.slice(0, -1), "Content-Type": "application/json" }, body: await reply.text() });
  });
  await page.route(site + "**", route => {
    const path = new URL(route.request().url()).pathname;
    const file = "games-pages" + (path === "/" ? "/index.html" : path);
    return existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404 });
  });
  return page;
}
const button = (page, name, exact = true) => page.getByRole("button", { name, exact });
const shot = async (page, name) => { if (shots) { await page.waitForTimeout(700); await page.screenshot({ path: shots + "/" + name + ".png" }); } };
const fits = async page => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "The page is wider than the screen at " + page.url());

async function solo() {
  const page = await person("solo", { phone: true });
  await page.goto(site);
  await button(page, "Play Word Guess").waitFor();
  await fits(page);
  await shot(page, "phone-hub");

  await button(page, "Play Word Guess").tap();
  const { answer, wrong } = await page.evaluate(async () => {
    const { answers } = await import("/words.js");
    const now = new Date();
    const day = now.getFullYear() + "-" + String(now.getMonth() + 1).padStart(2, "0") + "-" + String(now.getDate()).padStart(2, "0");
    const answer = answers[((Date.parse(day) - Date.parse("2026-12-24")) / 86400000 % answers.length + answers.length) % answers.length];
    return { answer, wrong: answers.filter(word => word !== answer && word[0] === answer[0])[0] };
  });
  const type = async word => { for (const letter of word) await button(page, letter).tap(); await button(page, "Enter").tap(); };
  await type("zzzzz");
  await page.getByText("isn’t in the word list").waitFor();
  for (let i = 0; i < 5; i++) await button(page, "Delete letter").tap();
  await type(wrong);
  await shot(page, "phone-word");
  await fits(page);
  await page.waitForTimeout(400);
  // A guess is kept after closing the page, and saved to the account.
  await page.reload();
  await page.waitForFunction(() => document.querySelectorAll(".words [data-mark]").length === 5);
  await type(answer);
  await page.getByText("Solved 1 of 1 · Streak 1").waitFor();

  await button(page, "All games").tap();
  await button(page, "Play 2048").tap();
  for (let i = 0; i < 40; i++) await page.keyboard.press(["ArrowLeft", "ArrowDown", "ArrowRight", "ArrowDown"][i % 4]);
  const total = () => page.locator(".tile b").evaluateAll(tiles => tiles.length);
  assert.ok(await total() > 1);
  await page.waitForTimeout(250);
  const overlap = await page.locator(".tile").evaluateAll(tiles => new Set(tiles.map(tile => tile.style.cssText)).size === tiles.length);
  assert.ok(overlap, "Two 2048 tiles share a place");
  await fits(page);
  await shot(page, "phone-2048");
  const score = await page.locator(".scores strong").first().textContent();
  await button(page, "All games").tap();
  await page.getByText("Best " + score).waitFor();

  await button(page, "Play Memory Match").tap();
  const cards = page.locator(".memory button");
  assert.equal(await cards.count(), 12);
  const seen = {};
  for (let i = 0; i < 12; i++) {
    await cards.nth(i).tap();
    (seen[await cards.nth(i).textContent()] ||= []).push(i);
  }
  await page.waitForTimeout(1200);
  await shot(page, "phone-memory");
  for (const pair of Object.values(seen)) {
    if (await cards.nth(pair[0]).evaluate(card => card.className) === "found") continue;
    for (const card of pair) await cards.nth(card).tap();
  }
  await page.getByText(/All 6 pairs in/).waitFor();
  await fits(page);

  // Solves the sudoku with the app's own solver, through the number pad.
  await button(page, "All games").tap();
  await button(page, "Play Sudoku").tap();
  const cells = page.locator(".sudoku button");
  const values = () => cells.evaluateAll(list => list.map(cell => Number(cell.textContent) || 0));
  const solution = await page.evaluate(async clues => (await import("/solo.js")).solveSudoku(clues), await values());
  assert.equal(solution.length, 1, "A sudoku has more than one solution");
  const clues = await values();
  const first = clues.indexOf(0);
  await cells.nth(first).tap();
  await button(page, "Notes").tap();
  for (const note of ["1", "2", "9"]) await page.locator(".number-pad").getByRole("button", { name: note, exact: true }).tap();
  await fits(page);
  await shot(page, "phone-sudoku");
  await button(page, "Notes").tap();
  for (let i = 0; i < 81; i++) if (!clues[i]) {
    await cells.nth(i).tap();
    await page.locator(".number-pad").getByRole("button", { name: String(solution[0][i]), exact: true }).tap();
  }
  await page.getByText(/^Solved in/).waitFor();

  await button(page, "All games").tap();
  await button(page, "Play Mines").tap();
  const field = page.locator(".mines button");
  await field.nth(40).tap();
  const state = () => page.evaluate(() => JSON.parse(localStorage.getItem(Object.keys(localStorage).find(key => key.endsWith("mines-easy")))));
  const mines = (await state()).mines;
  assert.equal(mines.length, 10);
  assert.ok(![30, 31, 32, 39, 40, 41, 48, 49, 50].some(cell => mines.includes(cell)), "The first square wasn't safe");
  await button(page, "Flag").tap();
  await field.nth(mines[0]).tap();
  await button(page, "Flag").tap();
  await shot(page, "phone-mines");
  for (let i = 0; i < 81; i++) if (!mines.includes(i) && !(await field.nth(i).getAttribute("class"))) await field.nth(i).tap();
  await page.getByText(/^Cleared in/).waitFor();
  await fits(page);
  await button(page, "All games").tap();
  await page.getByText(/^Easy \d+ turns$/).waitFor();
  // The scores come back on another device.
  const other = await person("solo");
  await other.goto(site);
  await other.getByText("Solved 1 of 1").waitFor();
  await other.getByText("Best " + score).waitFor();
  await other.getByText(/^Easy \d+ turns$/).waitFor();
  await button(other, "Clear my scores").click();
  await other.getByText("Your scores are cleared.").waitFor();
  assert.equal(await other.getByText("Solved 1 of 1").count(), 0);
}

// Starts a game as the first person, and lets the others in by its link.
async function room(title, host, ...others) {
  await host.goto(site);
  await button(host, "Start " + title).click();
  await host.getByText("Waiting for someone to join").waitFor();
  const link = await host.getByLabel("Link to this game").inputValue();
  for (const page of others) {
    await page.goto(link);
    await page.getByText("Waiting for the host to start").waitFor();
  }
  await host.getByText(others.length + 1 + " players here").waitFor();
  return link;
}

async function turns() {
  const ann = await person("ann"), ben = await person("ben", { phone: true }), cam = await person("cam");
  const link = await room("Four in a Row", ann, ben);
  await shot(ann, "computer-lobby");
  await ann.getByLabel("Group Space").selectOption("Family");
  await button(ann, "Post to space").click();
  await ann.getByText("Posted to Family").waitFor();
  assert.ok(ann.posted[0].body.includes(link));
  // A third person can only watch.
  await cam.goto(link);
  await button(cam, "Join game").click();
  await cam.getByText("This game is full").waitFor();
  await button(ann, "Start game").click();
  await ann.locator(".turn.yours").waitFor();
  await cam.getByText("You’re watching").waitFor();
  const drop = async (page, column) => {
    await page.locator(".turn.yours").waitFor();
    await page.locator(".four button").nth(column).click();
    await page.getByText("’s turn").or(page.getByText(/ won!/)).first().waitFor();
  };
  // Pressing out of turn does nothing.
  await ben.locator(".four button").nth(0).tap();
  await ben.getByText("It isn’t your turn yet.").waitFor();
  for (const [page, column] of [[ann, 3], [ben, 2], [ann, 3], [ben, 4], [ann, 3]]) await drop(page, column);
  // The unfinished game is on the other person's list, with their turn.
  await ben.goto(site);
  await ben.locator("#open-games").getByText("Your turn").waitFor();
  await fits(ben);
  await button(ben, "Open Four in a Row").tap();
  await drop(ben, 1);
  await shot(ben, "phone-four");
  await shot(ann, "computer-four");
  await drop(ann, 3);
  await ann.getByText("You won!").waitFor();
  await ben.getByText(/ann-.* won!/).waitFor();
  assert.equal(await cam.locator(".four .winning").count(), 4);
  await button(ann, "Play again").click();
  await ben.locator(".turn.yours").waitFor();
  await button(ben, "Leave game").tap();
  await ann.getByText("You won!").waitFor();
  await ann.goto(site);
  await ann.getByText("Won 2 of 2").waitFor();

  await room("Dots and Boxes", ann, ben, cam);
  await button(ann, "Start game").click();
  const people = [ann, ben, cam];
  await ann.locator(".turn.yours").waitFor();
  for (let line = 0; line < 60; line++) {
    // Whoever's turn it is draws the next line.
    let done = false;
    for (let tries = 0; !done && tries < 60; tries++) {
      for (const page of people) {
        if (done || !await page.locator(".turn.yours").count()) continue;
        const target = page.locator(line < 30 ? ".dots .across" : ".dots .down").nth(line % 30);
        if (await target.evaluate(node => node.classList.contains("drawn"))) { done = true; break; }
        await target.click();
        await page.waitForFunction(([kind, index]) => document.querySelectorAll(kind)[index].classList.contains("drawn"), [line < 30 ? ".dots .across" : ".dots .down", line % 30]);
        done = true;
      }
      if (!done) await ann.waitForTimeout(25);
    }
    assert.ok(done, "Nobody could draw line " + line);
    if (line === 41) { await shot(ben, "phone-dots"); await shot(ann, "computer-dots"); await fits(ben); }
  }
  await ann.getByText(/won!|tied!/).waitFor();
  const points = await ann.locator(".players strong").allTextContents();
  assert.equal(points.reduce((sum, value) => sum + Number(value), 0), 25);
}

async function timed() {
  const dee = await person("dee", { theme: "dark" }), eli = await person("eli", { phone: true }), fay = await person("fay");
  await room("Word Race", dee, eli, fay);
  await button(dee, "Start game").click();
  await dee.getByText("Word 1 of 3").waitFor();
  await dee.keyboard.type("crane");
  await dee.keyboard.press("Enter");
  await dee.waitForFunction(() => document.querySelectorAll(".words:not(.small) [data-mark]").length === 5);
  // Others see the colors, never the letters.
  await eli.waitForFunction(() => document.querySelectorAll(".words.small [data-mark]").length === 5);
  assert.equal((await eli.locator(".words.small").allTextContents()).join(""), "");
  for (const word of ["cloud", "might"]) { await dee.keyboard.type(word); await dee.keyboard.press("Enter"); await dee.waitForTimeout(150); }
  await eli.keyboard.type("stone"); await eli.keyboard.press("Enter");
  await shot(dee, "computer-race");
  await shot(eli, "phone-race");
  await fits(eli);
  await button(fay, "Leave game").click();
  await dee.getByText("left", { exact: true }).waitFor();

  await room("Draw and Guess", dee, eli);
  await button(dee, "Start game").click();
  await dee.getByText("Your turn to draw. Choose a word:").waitFor();
  await eli.getByText("is choosing a word").waitFor();
  const word = await dee.locator(".board-area .choices button").first().textContent();
  await dee.locator(".board-area .choices button").first().click();
  await dee.getByText("Draw “" + word + "”").waitFor();
  assert.ok(!(await eli.locator("body").innerText()).includes(word));
  const box = await dee.locator("canvas").boundingBox();
  const sketch = async (color, points) => {
    await button(dee, color).click();
    await dee.mouse.move(box.x + points[0][0] * box.width, box.y + points[0][1] * box.height);
    await dee.mouse.down();
    for (const [x, y] of points.slice(1)) await dee.mouse.move(box.x + x * box.width, box.y + y * box.height, { steps: 6 });
    await dee.mouse.up();
  };
  const circle = (x, y, r) => Array.from({ length: 25 }, (item, i) => [x + Math.cos(i / 12 * Math.PI) * r * .75, y + Math.sin(i / 12 * Math.PI) * r]);
  await sketch("Orange", circle(.5, .4, .22));
  await sketch("Green", [[.5, .62], [.5, .9]]);
  await sketch("Blue", [[.2, .9], [.8, .9]]);
  const inked = page => page.locator("canvas").evaluate(canvas => {
    const { data } = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);
    let count = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i] + data[i + 1] + data[i + 2] < 700) count++;
    return count;
  });
  await eli.waitForTimeout(400);
  const drawn = await inked(dee);
  assert.ok(drawn > 5000 && Math.abs(await inked(eli) - drawn) < drawn * .03, "The drawing arrived differently");
  await eli.getByLabel("Your guess").fill("a wrong guess");
  await button(eli, "Guess").tap();
  await dee.getByText("a wrong guess").waitFor();
  await shot(dee, "computer-draw");
  await shot(eli, "phone-draw");
  await fits(eli);
  // Reconnecting brings the whole drawing back.
  await eli.evaluate(() => window.lastSocket.close());
  await eli.getByText("Reconnecting…").waitFor();
  await eli.getByText("Drawing 1 of 4").waitFor();
  await eli.waitForTimeout(300);
  assert.ok(Math.abs(await inked(eli) - drawn) < drawn * .03, "The drawing was lost after reconnecting");
  await eli.getByLabel("Your guess").fill(word.toUpperCase());
  await button(eli, "Guess").tap();
  await dee.getByText(/got it! \+/).waitFor();
  await eli.getByText("It was “" + word + "”").waitFor();
  // The next turn starts by itself with a clean sheet.
  await eli.getByText("Your turn to draw. Choose a word:").waitFor({ timeout: 12000 });
  assert.equal(await inked(eli), 0);
  await button(dee, /^Remove eli/, false).click();
  await eli.getByText("The host removed you from this game").waitFor();
  await dee.getByText("You won!").waitFor();
}

async function access() {
  // Rooms that don't exist, other sites and made-up requests get nothing.
  const lost = await person("lost");
  await lost.goto(site + "?live=" + crypto.randomUUID());
  await lost.getByText("This game is no longer available").waitFor();
  const local = "http://127.0.0.1:8794";
  assert.equal((await fetch(local + "/room/" + crypto.randomUUID())).status, 404);
  assert.equal((await fetch(local + "/player", { method: "POST", headers: { Origin: "https://example.com" }, body: "{}" })).status, 403);
  const ask = async (action, value, token = "check-" + run) => (await fetch(local + "/player", { method: "POST", headers: { Origin: site.slice(0, -1) }, body: JSON.stringify({ token, action, value }) })).json();
  assert.match((await ask("get", {}, "")).error, /Sign in/);
  for (const value of [{ game: "2048", score: -1 }, { game: "2048", score: 1.5 }, { game: "__proto__", score: 1 }]) assert.match((await ask("best", value)).error, /Invalid/);
  await ask("best", { game: "mines-easy", score: 50 });
  assert.equal((await ask("best", { game: "mines-easy", score: 60 })).best["mines-easy"], 50);
  assert.equal((await ask("name", { name: "  A\u0000 long   name that goes on and on  " })).name, "A long name that goes on");
  const hub = await person("hub", { theme: "dark" });
  await hub.goto(site);
  await button(hub, "Play Sudoku").waitFor();
  await shot(hub, "computer-hub-dark");
  const day = await person("day");
  await day.goto(site);
  await button(day, "Play Sudoku").waitFor();
  await shot(day, "computer-hub");
}

const parts = { solo, turns, timed, access };
const results = await Promise.allSettled(Object.entries(parts).filter(([name]) => !process.argv[2] || process.argv.slice(2).includes(name)).map(async ([name, part]) => {
  try { await part(); console.log("Passed: " + name); }
  catch (error) { console.log("FAILED: " + name + "\n" + error.stack.split("\n").slice(0, 14).join("\n")); throw error; }
}));
await browser.close();
if (problems.length) console.log("Page errors:\n" + [...new Set(problems)].join("\n"));
process.exit(problems.length || results.some(({ status }) => status === "rejected") ? 1 : 0);
