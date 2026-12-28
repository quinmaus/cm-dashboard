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

// guest: someone who isn't signed in.
async function person(name, { phone, theme = "light", guest } = {}) {
  const context = await browser.newContext(phone ? devices["iPhone 13"] : { viewport: { width: 1280, height: 900 }, deviceScaleFactor: shots ? 2 : 1 });
  await context.grantPermissions(["local-network-access", "clipboard-write", "clipboard-read"], { origin: site.slice(0, -1) }).catch(() => context.grantPermissions(["clipboard-write"], { origin: site.slice(0, -1) }));
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on("pageerror", error => problems.push(name + ": " + error.message));
  page.on("console", message => { if (message.type() === "error" && !/net::ERR|status of 404/.test(message.text())) problems.push(name + ": " + message.text()); });
  page.on("dialog", dialog => dialog.accept());
  page.posted = [];
  await page.addInitScript(token => {
    if (token && !sessionStorage.getItem("cm-apps.session")) sessionStorage.setItem("cm-apps.session", token);
    const Socket = window.WebSocket;
    window.WebSocket = class extends Socket { constructor(url) { super(url.replace("wss://play.charlesmaus.com", "ws://127.0.0.1:8794")); window.lastSocket = this; } };
  }, guest ? "" : name + "-" + run);
  if (guest) await page.route("https://login.charlesmaus.com/**", route => route.fulfill({ contentType: "text/html", body: "<title>Sign in</title>" }));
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

// Everyone at the table, until the game has gone on for a while: whoever's turn it is presses something they may.
async function playOn(people, targets, moves, done = () => false) {
  for (let made = 0, tries = 0; made < moves; tries++) {
    assert.ok(tries < moves * 60, "Nobody could move after " + made + " moves");
    if (await people[0].getByText(/won!|It’s a draw|tied!/).count() || await done(made)) return;
    let moved = false;
    for (const page of people) {
      if (!await page.locator(".turn.yours").count()) continue;
      for (const target of targets) {
        const options = page.locator(target);
        const count = await options.count();
        if (!count) continue;
        await options.nth(Math.floor(Math.random() * count)).click({ timeout: 1500 }).catch(() => {});
        await page.waitForTimeout(60);
        moved = true;
        break;
      }
      if (moved) break;
    }
    if (moved) made++;
    else await people[0].waitForTimeout(40);
  }
}

async function tables() {
  const names = { "Tic-Tac-Toe": "tictactoe", "Five in a Row": "five", Reversi: "reversi", Checkers: "checkers", Chess: "chess", Mancala: "mancala", "Memory Race": "pairs" };
  await Promise.all(Object.entries({
    "Tic-Tac-Toe": [[".place .open"], 9], "Five in a Row": [[".place .open"], 24], Reversi: [[".place .open"], 26],
    Checkers: [[".pieces .target", ".pieces .movable:not(.selected)"], 44], Chess: [[".pieces + .choices button", ".pieces .target", ".pieces .movable:not(.selected)"], 40],
    Mancala: [[".mancala .pit:not(:disabled)"], 14], "Memory Race": [[".memory button:not(.up, .found)"], 18]
  }).map(async ([title, [targets, moves]], index) => {
    const id = names[title], theme = index % 2 ? "dark" : "light";
    const gus = await person("gus" + index, { theme }), hal = await person("hal" + index, { phone: true, theme });
    await room(title, gus, hal);
    await button(gus, "Start game").click();
    await playOn([gus, hal], targets, moves);
    await shot(gus, "computer-" + id);
    await shot(hal, "phone-" + id);
    await fits(gus);
    await fits(hal);
    // The board is still there after reloading.
    await hal.reload();
    await hal.locator(".board-area button").first().waitFor();
    await gus.context().close();
    await hal.context().close();
  }));

  const ivy = await person("ivy"), jon = await person("jon", { phone: true }), kim = await person("kim", { theme: "dark" });
  await room("Sea Battle", ivy, jon);
  await button(ivy, "Start game").click();
  await button(ivy, "Shuffle ships").click();
  assert.equal(await jon.locator(".sea:visible").count(), 1);
  assert.equal(await jon.locator(".own .ship").count(), 17);
  await button(ivy, "Ready").click();
  await ivy.getByText("Waiting for the other player").waitFor();
  await button(jon, "Ready").tap();
  assert.equal(await jon.locator(".target .ship").count(), 0, "The other player's ships are showing");
  await playOn([ivy, jon], [".target .sea.can-move button:not(.hit, .miss)"], 36);
  await shot(ivy, "computer-sea");
  await shot(jon, "phone-sea");
  await fits(jon);

  await room("Five Dice", ivy, jon, kim);
  await button(ivy, "Start game").click();
  await button(ivy, "Roll the dice").click();
  await ivy.locator(".die").first().click();
  const kept = await ivy.locator(".die").first().getAttribute("aria-label");
  await button(ivy, /^Roll again/, false).click();
  await ivy.getByText("Roll again (1 left)").waitFor();
  assert.equal(await ivy.locator(".die").first().getAttribute("aria-label"), kept, "The kept die changed");
  await shot(ivy, "computer-dice");
  await ivy.locator(".sheet button").last().click();
  await playOn([ivy, jon, kim], [".board-area .choices .primary:visible", ".sheet button"], 21);
  await shot(jon, "phone-dice");
  await fits(jon);

  await room("Crazy Eights", ivy, jon, kim);
  await button(ivy, "Start game").click();
  await ivy.locator(".hand .playing-card").first().waitFor();
  assert.equal(await jon.locator(".hand .playing-card").count(), await ivy.locator(".hand .playing-card").count());
  await playOn([ivy, jon, kim], [".board-area .choices button", ".hand .playing-card:not(:disabled)", ".pile .face-down:not(:disabled)", ".pile > button"], 12);
  await shot(kim, "computer-eights-dark");
  await shot(jon, "phone-eights");
  await fits(jon);
  await playOn([ivy, jon, kim], [".board-area .choices button", ".hand .playing-card:not(:disabled)", ".pile .face-down:not(:disabled)", ".pile > button"], 160);
  await ivy.getByText(/won!|tied!/).waitFor();
}

// Two Truths and a Lie, with a guest.
async function lies() {
  const ora = await person("ora"), pat = await person("pat", { phone: true }), quy = await person("quy", { theme: "dark", guest: true });
  await ora.goto(site);
  await button(ora, "Start Two Truths and a Lie").click();
  const link = await ora.getByLabel("Link to this game").inputValue();
  await pat.goto(link);
  await ora.getByText("You need at least 3 players. 2 here so far.").waitFor();
  assert.ok(await button(ora, "Start game").isDisabled());
  await quy.goto(link);
  await quy.getByRole("textbox", { name: "Your name", exact: true }).fill("Quy");
  await button(quy, "Join game").click();
  await button(ora, "Start game").click();
  const people = [ora, pat, quy];
  const written = [["I grew up on a farm", "I can juggle four things", "I’ve met an astronaut"], ["I have a twin", "I was in a parade", "I speak three languages"], ["I once missed a flight by a minute because I was buying a sandwich and stopped to pet a dog", "I collect stamps", "<b>I climbed a volcano</b>"]];
  for (const [index, page] of people.entries()) {
    await page.getByText("Write two truths and a lie about yourself").waitFor();
    for (const [box, name] of ["First truth", "Second truth", "The lie"].entries()) await page.getByRole("textbox", { name }).fill(written[index][box]);
    if (index === 1) { await shot(pat, "phone-truths-write"); await fits(pat); }
    if (index === 2) {
      // Others being ready doesn't clear what someone is writing, and a finished sheet can still change.
      await button(ora, "Change mine").click();
      await ora.getByRole("textbox", { name: "The lie" }).fill("I’ve been to the moon");
      await button(ora, "I’m ready").click();
      await ora.getByText("Waiting for Quy.").waitFor();
      written[0][2] = "I’ve been to the moon";
      assert.equal(await quy.getByRole("textbox", { name: "The lie" }).inputValue(), written[2][2]);
    }
    await button(page, "I’m ready").click();
  }
  for (let turn = 1; turn <= 3; turn++) {
    await ora.getByText("Person " + turn + " of 3").waitFor();
    const texts = await ora.locator(".statements button span").allTextContents();
    const author = written.findIndex(items => items.includes(texts[0]));
    assert.deepEqual([...texts].sort(), [...written[author]].sort());
    const lie = texts.indexOf(written[author][2]);
    const [right, wrong] = [0, 1, 2].filter(index => index !== author);
    assert.equal(await people[right].locator(".statements .lie").count(), 0);
    await people[author].getByText("Can they spot your lie?").waitFor();
    assert.equal(await ora.locator(".turn.yours").count(), 0);
    assert.equal(await ora.locator(".players li").evaluateAll(list => list.findIndex(item => item.classList.contains("now"))), author, "The wrong person is marked");
    if (turn === 1) { await shot(people[author], "truths-author"); await shot(people[right], "truths-guess"); }
    await people[right].locator(".statements button").nth(lie).click();
    await people[right].getByText("Your choice").waitFor();
    if (turn === 1) { await people[right].reload(); await people[right].getByText("Your choice").waitFor(); }
    await people[wrong].locator(".statements button").nth((lie + 1) % 3).click();
    await people[right].getByText("You found it! 1 of 2 people found the lie.").waitFor();
    await people[wrong].getByText("You were fooled.").waitFor();
    if (turn === 1) { await shot(pat, "phone-truths-show"); await shot(ora, "computer-truths-show"); await shot(quy, "computer-truths-show-dark"); }
    await fits(pat);
    if (turn < 3) await ora.getByText("Person " + (turn + 1) + " of 3").waitFor({ timeout: 20000 });
  }
  await ora.getByText("Everyone’s lies").waitFor({ timeout: 20000 });
  assert.equal(await ora.locator(".all-lies p").count(), 3);
  await shot(pat, "phone-truths-end");
  assert.equal((await ora.locator(".players strong").allTextContents()).reduce((sum, value) => sum + Number(value), 0), 6);
  // A new game starts with empty boxes.
  await button(ora, "Play again").click();
  await pat.getByText("Write two truths and a lie about yourself").waitFor();
  assert.equal(await pat.getByRole("textbox", { name: "First truth" }).inputValue(), "");
}

// Playing from a link without an account.
async function guests() {
  const lia = await person("lia"), max = await person("max", { phone: true, guest: true }), ned = await person("ned", { guest: true });
  await max.goto(site);
  await max.getByText("Sign in to play.").waitFor();
  assert.equal(await button(max, "Start Chess").count(), 0);
  await lia.goto(site);
  await button(lia, "Start Tic-Tac-Toe").click();
  await lia.getByText("They don’t need an account").waitFor();
  const link = await lia.getByLabel("Link to this game").inputValue();
  await max.goto(link);
  await max.getByText("You’re invited to a game").waitFor();
  await shot(max, "phone-guest");
  await fits(max);
  await max.getByRole("textbox", { name: "Your name", exact: true }).fill("Max");
  await button(max, "Join game").tap();
  await max.getByText("Waiting for the host to start").waitFor();
  await lia.getByText("guest", { exact: true }).waitFor();
  assert.equal(await max.getByLabel("Group Space").count(), 0);
  await shot(lia, "computer-guest-lobby");
  await button(lia, "Start game").click();
  // Reloading brings a guest straight back to their place.
  await max.locator(".place").waitFor();
  await max.reload();
  await max.getByText("Max (you)").waitFor();
  // Some presses miss while the board redraws, so there is room for more than nine.
  await playOn([lia, max], [".place .open"], 30);
  await lia.getByText(/won!|It’s a draw/).waitFor();
  assert.equal(await button(max, "Play again").count(), 0, "A guest can start a game");
  await button(max, "Leave game").tap();

  // The host can keep people without an account out, and remove them.
  await lia.goto(site);
  await button(lia, "Start Memory Race").click();
  const second = await lia.getByLabel("Link to this game").inputValue();
  await ned.goto(second);
  await ned.getByRole("textbox", { name: "Your name", exact: true }).fill("Ned");
  await button(ned, "Join game").click();
  await lia.getByText("Ned").waitFor();
  await lia.getByLabel("Let people without an account join").uncheck();
  await lia.getByText("and signs in can play").waitFor();
  await max.goto(second);
  await button(max, "Join game").tap();
  await max.getByText("The host only lets people with an account join").waitFor();
  await button(lia, "Remove Ned").click();
  await ned.getByText("The host removed you").waitFor();

  // A guest can't make a game, or use the account server.
  await ned.goto(site + "?live=" + crypto.randomUUID());
  await button(ned, "Join game").click();
  await ned.getByText("This game is no longer available").waitFor();
  const made = await new Promise(resolve => {
    const socket = new WebSocket("ws://127.0.0.1:8794/room/" + crypto.randomUUID(), { headers: { Origin: site.slice(0, -1) } });
    socket.onopen = () => socket.send(JSON.stringify({ guest: crypto.randomUUID(), name: "Sly", create: "chess" }));
    socket.onclose = event => resolve(event.code);
  });
  assert.ok([4004, 1006].includes(made), "A guest made a game");
}

// The newer solo games, by touch and with a keyboard.
async function more() {
  const read = (page, key) => page.evaluate(key => JSON.parse(localStorage.getItem(Object.keys(localStorage).find(name => name.endsWith(":" + key)))), key);
  const phone = await person("moe", { phone: true }), desk = await person("nia", { theme: "dark" });
  const open = async (page, title) => { await page.goto(site); await button(page, "Play " + title).click(); await fits(page); };

  await open(phone, "Hangman");
  let state = await read(phone, "hangman");
  for (const letter of new Set(state.word)) await button(phone, letter).tap();
  await phone.getByText("You got it!").waitFor();
  await phone.getByText("1 word in a row · Best 1").waitFor();
  await button(phone, "Next word").tap();
  state = await read(phone, "hangman");
  for (const letter of [..."abcdefghijklmnopqrstuvwxyz"].filter(letter => !state.word.includes(letter)).slice(0, 4)) await button(phone, letter).tap();
  await shot(phone, "phone-hangman");

  await open(phone, "Word Search");
  state = await read(phone, "search-easy");
  const tile = async (page, grid, index) => { const box = await page.locator(grid + " button").nth(index).boundingBox(); return [box.x + box.width / 2, box.y + box.height / 2]; };
  // Finds where a word is in the letters.
  const locate = ({ letters, size }, word) => {
    for (let start = 0; start < letters.length; start++) for (const [down, across] of [[0, 1], [1, 0], [1, 1], [-1, 1], [0, -1], [-1, 0], [-1, -1], [1, -1]]) {
      const cells = [...word].map((letter, i) => [Math.floor(start / size) + down * i, start % size + across * i]);
      if (cells.every(([r, c], i) => r >= 0 && c >= 0 && r < size && c < size && letters[r * size + c] === word[i])) return [cells[0], cells.at(-1)].map(([r, c]) => r * size + c);
    }
  };
  for (const [index, word] of state.words.entries()) {
    const [from, to] = locate(state, word);
    if (index % 2) { await phone.locator(".search button").nth(from).tap(); await phone.locator(".search button").nth(to).tap(); }
    else {
      await phone.mouse.move(...await tile(phone, ".search", from));
      await phone.mouse.down();
      await phone.mouse.move(...await tile(phone, ".search", to), { steps: 8 });
      await phone.mouse.up();
    }
    if (index === 3) await shot(phone, "phone-search");
  }
  await phone.getByText("You found them all").waitFor();

  await open(desk, "Picture Cross");
  await button(desk, "Medium").click();
  state = await read(desk, "picture-medium");
  const cells = await desk.evaluate(async ({ rows, columns }) => (await import("/puzzles.js")).solvePicture(rows, columns), state);
  const filled = cells.flatMap((value, index) => value ? [index] : []);
  for (const [index, cell] of filled.entries()) {
    if (index === Math.floor(filled.length * .6)) {
      await desk.locator(".cells button").nth(cells.indexOf(0)).click({ button: "right" });
      await shot(desk, "computer-picture-dark");
    }
    await desk.locator(".cells button").nth(cell).click();
  }
  await desk.getByText(/^Solved in/).waitFor();
  await open(phone, "Picture Cross");
  await button(phone, "Hard").tap();
  await fits(phone);
  await shot(phone, "phone-picture");

  await open(phone, "Fifteen");
  state = await read(phone, "fifteen-easy");
  // Shortest way to put the tiles in order.
  const goal = "012345678", ways = new Map([[state.order.join(""), null]]);
  for (const at of ways.keys()) {
    if (at === goal) break;
    const gap = at.indexOf("8");
    for (const cell of [gap % 3 ? gap - 1 : -1, gap % 3 < 2 ? gap + 1 : -1, gap - 3, gap + 3]) {
      if (cell < 0 || cell > 8) continue;
      const next = [...at]; [next[gap], next[cell]] = [next[cell], next[gap]];
      if (!ways.has(next.join(""))) ways.set(next.join(""), [at, Number(at[cell]) + 1]);
    }
  }
  const path = [];
  for (let at = goal; ways.get(at); [at] = ways.get(at)) path.unshift(ways.get(at)[1]);
  await shot(phone, "phone-fifteen");
  for (const tile of path) await phone.locator(".fifteen button").nth(tile - 1).tap();
  await phone.getByText("Solved in " + path.length + " move").waitFor();

  await open(desk, "Lights Out");
  state = await read(desk, "lights-easy");
  await shot(desk, "computer-lights-dark");
  // Tries every set of presses.
  const effect = Array.from({ length: 16 }, (item, cell) => [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].reduce((bits, [r, c]) => {
    const row = (cell >> 2) + r, column = (cell & 3) + c;
    return row >= 0 && row < 4 && column >= 0 && column < 4 ? bits | 1 << row * 4 + column : bits;
  }, 0));
  const target = state.on.reduce((bits, on, cell) => bits | on << cell, 0);
  let presses = 0;
  while (effect.reduce((bits, change, cell) => presses >> cell & 1 ? bits ^ change : bits, 0) !== target) presses++;
  for (let cell = 0; cell < 16; cell++) if (presses >> cell & 1) await desk.locator(".lights button").nth(cell).click();
  await desk.getByText("Lights out in").waitFor();

  await open(phone, "Solitaire");
  await shot(phone, "phone-solitaire");
  const count = () => read(phone, "solitaire").then(({ piles, stock, waste, homes }) => piles.reduce((sum, { cards }) => sum + cards.length, 0) + stock.length + waste.length + homes.reduce((a, b) => a + b));
  for (let turn = 0; turn < 60; turn++) {
    const face = phone.locator(".solitaire button[data-card]");
    if (turn % 2) await face.nth(Math.floor(Math.random() * await face.count())).tap({ timeout: 800 }).catch(() => {});
    else await phone.locator(".solitaire > div:first-child button").tap();
    assert.equal(await count(), 52, "Solitaire lost a card");
  }
  await button(phone, "Undo").tap();
  assert.equal(await count(), 52);
  // A nearly finished deal, to check dragging, the Finish button and the win.
  await desk.goto(site);
  await button(desk, "Play Solitaire").waitFor();
  await desk.evaluate(() => {
    const key = Object.keys(localStorage).find(name => /^cm-games:.*:player$/.test(name)).replace(/player$/, "solitaire");
    localStorage.setItem(key, JSON.stringify({ stock: [], waste: [], homes: [11, 11, 11, 11], seconds: 65,
      piles: [[12], [11 + 13], [12 + 13], [12 + 26, 11], [11 + 26], [12 + 39], [11 + 39]].map(cards => ({ cards, down: 0 })) }));
  });
  await button(desk, "Play Solitaire").click();
  const card = value => desk.locator('[data-card="' + value + '"]');
  const from = await card(24).boundingBox(), to = await card(12).boundingBox();
  await desk.mouse.move(from.x + 20, from.y + 20);
  await desk.mouse.down();
  await desk.mouse.move(to.x + 25, to.y + 40, { steps: 8 });
  await desk.mouse.up();
  assert.deepEqual((await read(desk, "solitaire")).piles[0].cards, [12, 24], "Dragging a card didn't move it");
  await shot(desk, "computer-solitaire-dark");
  await button(desk, "Finish").click();
  await desk.getByText(/^You won in 1:/).waitFor();

  await open(desk, "Snake");
  await button(desk, "Start").click();
  await desk.keyboard.press("ArrowUp");
  await desk.waitForTimeout(500);
  await shot(desk, "computer-snake-dark");
  await desk.getByText(/^The snake crashed/).waitFor();
  await open(phone, "Snake");
  await shot(phone, "phone-snake");

  await open(phone, "Falling Blocks");
  await button(phone, "Start").tap();
  for (let i = 0; i < 14; i++) {
    for (let step = 0; step < 4; step++) await button(phone, i % 2 ? "Left" : "Right").dispatchEvent("pointerdown").then(() => button(phone, i % 2 ? "Left" : "Right").dispatchEvent("pointerup"));
    await button(phone, "Turn").tap();
    if (i === 8) await shot(phone, "phone-blocks");
    await button(phone, "Drop").tap();
  }
  for (let i = 0; i < 30 && !await phone.getByText("The blocks reached the top").count(); i++) await button(phone, "Drop").tap();
  await phone.getByText("The blocks reached the top").waitFor();
  const blocks = await phone.locator(".scores strong").first().textContent();
  assert.equal(await phone.locator(".scores strong").nth(1).textContent(), blocks);

  await open(phone, "Brick Breaker");
  await button(phone, "Start").tap();
  await phone.waitForFunction(() => Number(document.querySelector(".scores strong").textContent) >= 10);
  await shot(phone, "phone-bricks");
  await button(phone, "Pause").tap();
  await phone.getByText("Paused").waitFor();

  await open(desk, "Echo");
  await desk.evaluate(() => {
    window.pattern = [];
    new MutationObserver(list => { for (const { target, oldValue } of list) if (target.classList.contains("lit") && !oldValue?.includes("lit") && target.disabled) window.pattern.push([...target.parentNode.children].indexOf(target)); })
      .observe(document.querySelector(".echo"), { subtree: true, attributeFilter: ["class"], attributeOldValue: true });
  });
  await button(desk, "Start").click();
  for (let round = 1; round <= 3; round++) {
    await desk.getByText("Your turn").waitFor();
    if (round === 3) await shot(desk, "computer-echo-dark");
    // The last press of the round before can be in the list too.
    const pattern = (await desk.evaluate(() => window.pattern.splice(0))).slice(-round);
    for (const index of pattern) await desk.locator(".echo button").nth(index).click();
  }
  await desk.getByText("Score 3").waitFor();
  await button(desk, "All games").click();
  await desk.getByText("Best 3", { exact: true }).waitFor();
  await button(desk, "Words").click();
  assert.equal(await desk.locator(".game-card:visible").count(), 6);
  await button(phone, "All games").tap();
  await button(phone, "Arcade").tap();
  await shot(phone, "phone-hub-arcade");
  await fits(phone);
}

// The account check failing for a moment must not lose a score or close a game.
async function busy() {
  const page = await person("busy", {});
  await page.goto(site);
  await page.getByText("CM Apps didn’t answer").waitFor();
  await button(page, "Play Hangman").click();
  const { word } = await page.evaluate(() => JSON.parse(localStorage.getItem(Object.keys(localStorage).find(name => name.endsWith(":hangman")))));
  for (const letter of new Set(word)) await page.keyboard.press(letter);
  await page.getByText("You got it!").waitFor();
  await page.waitForTimeout(500);
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem(Object.keys(localStorage).find(name => name.endsWith(":waiting")))).length), 1, "A score was lost");
  await button(page, "All games").click();
  await button(page, "Start Chess").click();
  await page.getByText("Still trying to reach the game server").waitFor({ timeout: 20000 });
}

const parts = { solo, turns, timed, access, tables, guests, more, busy, lies };
const results = await Promise.allSettled(Object.entries(parts).filter(([name]) => !process.argv[2] || process.argv.slice(2).includes(name)).map(async ([name, part]) => {
  try { await part(); console.log("Passed: " + name); }
  catch (error) { console.log("FAILED: " + name + "\n" + error.stack.split("\n").slice(0, 14).join("\n")); throw error; }
}));
await browser.close();
if (problems.length) console.log("Page errors:\n" + [...new Set(problems)].join("\n"));
process.exit(problems.length || results.some(({ status }) => status === "rejected") ? 1 : 0);
