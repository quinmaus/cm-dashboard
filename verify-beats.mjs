// Makes, plays, keeps and finishes beats in a real browser, with a stand-in for sign-in, Google Drive and Audio studio,
// then measures the finished files. Run node verify-beats.mjs from the repository, with Playwright and ffmpeg.
import { createRequire } from "node:module";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
import { mockSignIn } from "./auth/mock.mjs";
import * as beats from "./beats-pages/beat.js";
import { DRUMS, INSTRUMENTS, hit, note } from "./beats-pages/sounds.js";
import { start, starters } from "./beats-pages/starters.js";

const { chromium, devices } = createRequire(import.meta.url)("playwright");
const files = mkdtempSync(tmpdir() + "/cm-beats-"), types = { html: "text/html", js: "text/javascript", mjs: "text/javascript", css: "text/css" }, shots = process.env.SHOTS, { RATE } = beats;
if (shots) mkdirSync(shots, { recursive: true });
const near = (value, wanted, by, what) => assert.ok(Math.abs(value - wanted) <= by, what + ": " + value + " should be about " + wanted);
const ffmpeg = (...args) => execFileSync("ffmpeg", ["-v", "error", "-y", ...args], { maxBuffer: 1 << 28 });
function measure(path) {
  const { streams: [stream], format } = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_streams", "-show_format", "-of", "json", path])), raw = ffmpeg("-i", path, "-af", "pan=mono|c0=c0", "-ar", "48000", "-f", "f32le", "-");
  const data = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length)), found = [];
  let quiet = 1e9;
  data.forEach((value, at) => { if (Math.abs(value) > .15) { if (quiet > 2400) found.push(at / RATE); quiet = 0; } else quiet++; });
  return { codec: stream.codec_name, channels: stream.channels, rate: Number(stream.sample_rate), seconds: Number(format.duration), data, hits: found, peak: data.reduce((most, value) => Math.max(most, Math.abs(value)), 0) };
}

// ---- The browser ----

async function mockDrive(context) {
  const saved = new Map(), state = { saved, writes: 0, down: false };
  let clock = Date.parse("2026-12-27T00:00:00Z");
  state.touch = file => { file.modifiedTime = new Date(clock += 1000).toISOString(); };
  await context.route("https://www.googleapis.com/**", route => {
    const request = route.request(), url = new URL(request.url()), id = url.pathname.split("/files/")[1], about = ({ body, ...file }) => file;
    const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*, Authorization", "Access-Control-Allow-Methods": "*" };
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    if (state.down) return route.abort();
    if (url.pathname.startsWith("/upload")) {
      const boundary = /boundary=(.+)$/.exec(request.headers()["content-type"])[1], [, first, second] = request.postData().split("--" + boundary), inside = part => part.slice(part.indexOf("\r\n\r\n") + 4, -2);
      const file = { ...saved.get(id), id: id || "saved" + (saved.size + 1), trashed: false, ...JSON.parse(inside(first)), body: inside(second) };
      state.touch(file); state.writes++;
      saved.set(file.id, file);
      return route.fulfill({ headers, json: about(file) });
    }
    if (!id) { const mine = /value='beat'/.test(url.searchParams.get("q")); return route.fulfill({ headers, json: { files: [...saved.values()].filter(() => mine).filter(({ trashed }) => !trashed).map(about) } }); }
    const file = saved.get(id);
    if (!file) return route.fulfill({ status: 404, headers, json: {} });
    if (request.method() === "PATCH") { Object.assign(file, JSON.parse(request.postData())); return route.fulfill({ headers, json: about(file) }); }
    return url.searchParams.get("alt") === "media" ? route.fulfill({ headers, contentType: "application/json", body: file.body }) : route.fulfill({ headers, json: about(file) });
  });
  return state;
}
const serve = (context, app) => { const folder = fileURLToPath(new URL(app + "-pages/", import.meta.url)); return context.route("https://" + app + ".charlesmaus.com/**", route => { const name = new URL(route.request().url()).pathname.slice(1) || "index.html"; return existsSync(folder + name) ? route.fulfill({ body: readFileSync(folder + name), contentType: types[name.split(".").pop()] || "application/octet-stream" }) : route.fulfill({ status: 404 }); }); };
async function newPage(browser, { theme = "light", drive: connected = true, studio, ...options } = {}) {
  const context = await browser.newContext({ viewport: { width: 1360, height: 860 }, acceptDownloads: true, ...options });
  const signIn = await mockSignIn(context, "beats"), apps = Object.fromEntries(["cal", "checklist", "messaging", "document", "video", "audio", "beats"].map(app => [app, true]));
  signIn.needed = !connected;
  await context.route("https://script.google.com/**", route => route.fulfill({ json: { email: "test@example.com", theme, appAccess: apps, layout: {}, banners: [], popups: [], requests: [] } }));
  await serve(context, "beats");
  if (studio === "real") {
    await serve(context, "audio");
    // Both sites sign in here, so the answer names whichever one asked.
    await context.route("https://signin.charlesmaus.com/**", route => {
      const request = route.request(), headers = { "Access-Control-Allow-Origin": request.headers().origin, "Access-Control-Allow-Credentials": "true", "Access-Control-Allow-Headers": "Content-Type" };
      return request.method() === "OPTIONS" ? route.fulfill({ status: 204, headers }) : route.fulfill({ headers, json: { signedIn: true, token: "test-only", email: "test@example.com", expires: Date.now() + 3600000 } });
    });
  } else await context.route("https://audio.charlesmaus.com/**", route => route.fulfill({ contentType: "text/html", body: "<title>Audio</title><script>" + (studio || "") + "</script>" }));
  const drive = await mockDrive(context), page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.errors = [];
  page.on("pageerror", error => page.errors.push(error.stack));
  page.on("console", message => { if (message.type() === "error" && !/status of 404|ERR_FAILED/.test(message.text())) page.errors.push(message.text()); });
  await page.goto("https://beats.charlesmaus.com/");
  await page.locator("#starts .start").first().waitFor();
  return { context, page, drive, signIn };
}
const idle = page => page.waitForFunction(() => !document.documentElement.hasAttribute("data-busy"), null, { timeout: 120000 });
async function begin(page, name = "Blank") { await page.locator(".start-open", { has: page.getByText(name, { exact: true }) }).click(); await page.locator("#editor").waitFor(); await idle(page); }
const row = (page, name) => page.locator("#grid .row", { has: page.locator(".name", { hasText: new RegExp("^" + name + "$") }) });
const cell = (page, name, step) => row(page, name).locator('[data-step="' + step + '"]');
const line = (page, name) => row(page, name).locator("button[data-step]").evaluateAll(nodes => nodes.map(node => node.dataset.level || ".").join(""));
// The menu sets its choices just after it opens, so wait for that before choosing.
async function openSave(page) {
  await page.evaluate(() => { const menu = document.getElementById("save"); window.saveOpen = new Promise(done => menu.addEventListener("toggle", done, { once: true })); });
  await page.locator("#save > summary").click();
  await page.evaluate(() => window.saveOpen.then(() => {}));
}
async function finish(page, { what = "loop", times = "1", kind = "wav" } = {}) {
  await openSave(page);
  await page.locator("#what").selectOption(what);
  if (what === "loop") await page.locator("#times").selectOption(times);
  await page.locator("#kind").selectOption(kind);
  const [saved] = await Promise.all([page.waitForEvent("download", { timeout: 120000 }), page.locator("#download").click()]), path = files + "/" + Math.random().toString(36).slice(2) + "." + kind;
  copyFileSync(await saved.path(), path);
  await idle(page);
  return { name: saved.suggestedFilename(), ...measure(path) };
}
const setSlider = (node, value) => node.evaluate((input, value) => { input.value = value; input.dispatchEvent(new Event("input")); input.dispatchEvent(new Event("change")); }, value);
const whole = (beat, options) => { const sides = [[], []]; for (const piece of beats.render(beat, options)) piece.sides?.forEach((side, at) => sides[at].push(side)); return sides.map(list => { const all = new Float32Array(list.reduce((sum, { length }) => sum + length, 0)); let at = 0; for (const one of list) { all.set(one, at); at += one.length; } return all; }); };
let count = 0;
const uid = () => "id" + count++;

const tests = {
  "sounds and timing"(_, ok) {
    for (const id of Object.keys(DRUMS)) { const data = hit(id); assert.ok(data.every(Number.isFinite), id); near(data.reduce((most, value) => Math.max(most, Math.abs(value)), 0), DRUMS[id].peak, .02, id); assert.ok(Math.abs(data.at(-1)) < 1e-6); }
    for (const id of Object.keys(INSTRUMENTS)) for (const up of [0, 12, 24]) {
      const number = INSTRUMENTS[id].low + up, data = note(id, number, RATE), pitch = 440 * 2 ** ((number - 69) / 12);
      const strength = cents => { const turn = 2 * Math.PI * pitch * 2 ** (cents / 1200) / RATE; let c = 0, s = 0; for (let i = 4800; i < 43200; i++) { c += data[i] * Math.cos(turn * i); s += data[i] * Math.sin(turn * i); } return Math.hypot(c, s); };
      const best = [-90, -60, -30, -10, 0, 10, 30, 60, 90].reduce((most, cents) => strength(cents) > strength(most) ? cents : most);
      assert.ok(Math.abs(best) <= 10, id + " is in tune at " + number + ": " + best);
    }
    ok("every drum is clean and every instrument is in tune");
    // A kick on each beat, at 120 beats a minute, with swung hats
    const beat = start("blank", uid), [kick, , , hat] = beat.rows, [loop] = beat.patterns, placed = [];
    beat.tempo = 120; beat.swing = .4; loop.hits = { [kick.id]: "x...x...x...x...", [hat.id]: ".x.............." };
    const engine = new beats.Engine(beat, { pattern: loop.id, placed: place => placed.push(place) });
    engine.read(RATE * 4);
    near(placed.length, 33, 1, "steps in four seconds");
    assert.deepEqual(placed.slice(0, 5).map(({ at }) => at), [0, 8400, 12000, 20400, 24000]);
    assert.equal(placed[16].at, RATE * 2);
    ok("steps land on the exact sample, and swing delays every second one");
    for (const { id } of starters) {
      const one = start(id, uid);
      assert.deepEqual(beats.read(JSON.parse(JSON.stringify(one))), one, id + " is a proper beat");
      const [twice] = whole(one, { pattern: one.patterns[0].id, times: 2 }), half = twice.length / 2;
      assert.ok(Number.isInteger(half) && twice.slice(0, half).every((value, i) => Math.abs(value - twice[half + i]) < 1e-5), id + " repeats without a seam");
      const [song] = whole(one), peak = song.reduce((most, value) => Math.max(most, Math.abs(value)), 0);
      assert.ok(peak > .3 && peak < 1, id + " is loud enough and never cut off: " + peak);
      assert.ok(song.length >= beats.songLength(one) && Math.abs(song.at(-1)) < .002, id + " rings out");
    }
    ok("ready-made beats loop without a gap and end quietly");
    // Every row on its own adds up to the whole
    const full = start("house", uid), id = full.patterns[0].id; full.volume = .3;
    const [together] = whole(full, { pattern: id }), sum = new Float32Array(together.length);
    for (const { id: only } of beats.heardRows(full, id)) whole(full, { pattern: id, only })[0].forEach((value, i) => { sum[i] += value; });
    assert.ok(together.every((value, i) => Math.abs(value - sum[i]) < 1e-3));
    ok("separate tracks add up to the whole beat");
  },
  "keys, chords and files"(_, ok) {
    const beat = start("blank", uid), keys = beat.rows.at(-1), names = degree => beats.chord(beat, keys, degree).map(beats.noteName);
    beat.scale = "major"; keys.chords = true;
    assert.deepEqual([0, 3, 4, 5].map(degree => names(degree).join(" ")), ["C4 E4 G4", "F4 A4 C5", "G4 B4 D5", "A4 C5 E5"]);
    beat.key = 9; beat.scale = "minor";
    assert.deepEqual(names(0), ["A3", "C4", "E4"]);
    beat.scale = "minorfive";
    assert.deepEqual(names(0), ["A3", "C4", "E4"]);
    beat.scale = "major"; beat.key = 0;
    beat.patterns[0].notes[keys.id] = [0, 2, 4, 7].map((degree, at) => ({ at, degree, length: 1, level: "x" }));
    beats.rescale(beat, "majorfive");
    assert.deepEqual(beat.patterns[0].notes[keys.id].map(({ degree }) => beats.noteName(beats.midi(beat, keys, degree))), ["C4", "E4", "G4", "C5"]);
    ok("chords are right, and a tune survives a new scale");
    for (const bad of [null, {}, { kind: "cm-beat" }, { kind: "cm-beat", rows: [], patterns: [] }, { kind: "cm-beat", rows: [], patterns: [{ id: "<b>" }] }]) assert.throws(() => beats.read(bad), /isn’t a Beat maker file/);
    const odd = beats.read({ kind: "cm-beat", tempo: 9999, swing: "no", scale: "constructor", key: -4, rows: [null, { id: "a", sound: "toString" }, { id: "a", sound: "kick", volume: 1e9, name: 7 }, { id: "a", sound: "snare" }, { id: "__proto__", sound: "kick" }, { id: "s", sample: "gone" }, { id: "n", sound: "keys" }],
      patterns: [{ id: "p", bars: 99, hits: { a: "x<X>zzzzzzzzzzzzzzzzzzzzzzzzzzzz" }, notes: { n: [{ at: 15, degree: 2, length: 50 }, { at: -1, degree: 0 }, null] } }], song: [{ pattern: "q", times: 1 }, { pattern: "p", times: 1e9 }], samples: { s2: { data: "<script>" } } });
    assert.deepEqual([odd.tempo, odd.swing, odd.scale, odd.key, odd.rows.map(({ id }) => id), odd.rows[0].sound, odd.patterns[0].hits.a, odd.patterns[0].notes.n, odd.song, odd.samples], [200, 0, "minor", 0, ["a", "n"], "kick", "x.X.............", [{ at: 15, degree: 2, length: 1, level: "x" }], [{ pattern: "p", times: 16 }], {}]);
    ok("damaged files are refused or put right");
  },
  async "making a beat"(browser, ok) {
    const { page, drive } = await newPage(browser);
    await begin(page);
    for (const step of [0, 4, 8, 12]) await cell(page, "Kick", step).click();
    assert.equal(await line(page, "Kick"), "x...x...x...x...");
    await cell(page, "Kick", 12).click();
    assert.equal(await line(page, "Kick"), "x...x...x.......");
    const from = await cell(page, "Hi-hat", 0).boundingBox(), to = await cell(page, "Hi-hat", 9).boundingBox();
    await page.mouse.move(from.x + 5, from.y + 8); await page.mouse.down(); await page.mouse.move(to.x + 5, to.y + 8, { steps: 3 }); await page.mouse.up();
    assert.equal(await line(page, "Hi-hat"), "xxxxxxxxxx......");
    await page.locator("#undo").click();
    assert.equal(await line(page, "Hi-hat"), "................", "one drag is one step to undo");
    await page.locator("#redo").click();
    await page.locator("#brushes button", { hasText: "Loudly" }).click();
    await cell(page, "Snare", 4).click();
    assert.equal(await line(page, "Snare"), "....X...........");
    ok("squares fill by clicking and dragging, with undo");
    await cell(page, "Snare", 4).focus();
    await page.keyboard.press("ArrowRight"); await page.keyboard.press("Enter");
    assert.equal(await line(page, "Snare"), "....XX..........");
    await page.keyboard.press("Space");
    await page.waitForFunction(() => document.querySelector("#play").textContent === "Stop");
    assert.equal(await line(page, "Snare"), "....XX..........", "the space bar plays instead");
    await page.locator("#grid .now").first().waitFor();
    // Changes while it plays
    await cell(page, "Clap", 4).click();
    await page.waitForTimeout(700);
    if (shots) await page.screenshot({ path: shots + "/playing.png" });
    await page.keyboard.press("Space");
    await page.waitForFunction(() => document.querySelector("#play").textContent === "Play");
    ok("the keyboard fills squares and plays");
    // Notes
    await row(page, "Electric piano").locator(".name").click();
    await page.locator("#work").evaluate(node => { node.scrollTop = 9999; });
    const area = await page.locator(".notes").boundingBox(), spot = (step, degree) => [area.x + area.width * (step + .5) / 16, area.y + area.height * (1 - (degree + .5) / 15)];
    await page.mouse.move(...spot(0, 7)); await page.mouse.down(); await page.mouse.move(...spot(3, 7), { steps: 4 }); await page.mouse.up();
    const span = () => page.locator(".notes b").evaluateAll(nodes => nodes.map(node => [node.style.left, node.style.width].map(parseFloat)));
    assert.deepEqual(await span(), [[0, 25]]);
    await page.mouse.click(...spot(8, 4));
    assert.deepEqual(await span(), [[0, 25], [50, 25]], "a new note is as long as the last");
    await page.mouse.move(...spot(9, 4)); await page.mouse.down(); await page.mouse.move(...spot(13, 4), { steps: 4 }); await page.mouse.up();
    assert.deepEqual(await span(), [[0, 25], [50, 37.5]]);
    await page.mouse.click(...spot(1, 7));
    assert.deepEqual(await span(), [[50, 37.5]], "clicking a note takes it out");
    await page.locator(".notes").focus(); await page.keyboard.press("ArrowUp"); await page.keyboard.press("Enter"); await page.keyboard.press("Shift+ArrowRight");
    assert.equal((await span()).length, 2);
    assert.match(await page.locator("#announce").textContent(), /squares long/);
    ok("notes can be added, stretched and taken out, also with the keyboard");
    await page.locator("#bars").selectOption("2");
    assert.equal(await line(page, "Kick"), "x...x...x.......x...x...x.......", "a longer loop repeats what was there");
    await page.locator("#scale").selectOption("major"); await page.locator("#key").selectOption("4");
    await page.locator("#tempo").fill("500"); await page.locator("#tempo").press("Enter");
    assert.equal(await page.locator("#tempo").inputValue(), "200");
    await page.locator("#tempo").fill("120"); await page.locator("#tempo").press("Enter");
    await page.locator("#copy-loop").click();
    assert.equal(await page.locator("#loops [aria-pressed=true]").textContent(), "B");
    await page.locator("#add-part").click();
    assert.equal(await page.locator("#song button").count(), 2);
    assert.equal(await page.locator("#song-length").textContent(), "0:20");
    await page.locator("#song button").first().click(); await page.locator('#song-tools [title="Repeat it less"]').click();
    assert.equal(await page.locator("#song-length").textContent(), "0:16");
    await page.locator("#play-song").click(); await page.locator("#play").click();
    await page.locator("#song .playing").waitFor();
    await page.locator("#play").click();
    ok("loops line up into a song");
    await page.waitForFunction(() => document.querySelector("#saved").textContent === "Saved in Google Drive", null, { timeout: 20000 });
    const [file] = drive.saved.values();
    assert.equal(file.name, "My beat.cmbeat"); assert.deepEqual(file.appProperties, { cmApp: "beat" });
    beats.read(JSON.parse(file.body));
    await page.locator("#add-sound").selectOption("cowbell");
    assert.equal(await page.locator("#grid .row").count(), 8);
    await page.locator("#panel button", { hasText: "Remove" }).click();
    assert.equal(await page.locator("#grid .row").count(), 7);
    if (shots) await page.screenshot({ path: shots + "/editor.png" });
    assert.deepEqual(page.errors, []);
    ok("it is saved in Google Drive by itself");
  },
  async "finished files"(browser, ok) {
    const { page } = await newPage(browser);
    await begin(page);
    for (const step of [0, 4, 8, 12]) await cell(page, "Kick", step).click();
    await page.locator("#tempo").fill("120"); await page.locator("#tempo").press("Enter");
    const loop = await finish(page, { times: "2" });
    assert.deepEqual([loop.codec, loop.channels, loop.rate, loop.name], ["pcm_s16le", 2, 48000, "My beat.wav"]);
    near(loop.seconds, 4, .0001, "exactly two bars");
    assert.equal(loop.hits.length, 8); loop.hits.forEach((at, i) => near(at, i * .5, .006, "kick " + i));
    const song = await finish(page, { what: "song", kind: "mp3" });
    assert.equal(song.codec, "mp3"); assert.ok(song.seconds > 7.9 && song.seconds < 10, "rings out: " + song.seconds); assert.ok(song.hits.length >= 16);
    ok("WAV and MP3 files have the right beats at the right times");
    // A person's own sound, with quiet before it
    ffmpeg("-f", "lavfi", "-i", "aevalsrc='0.4*sin(2*PI*700*t)*between(t,0.5,0.8)':s=44100:d=1.5", files + "/my clap.wav");
    await page.locator("#sample-chooser").setInputFiles(files + "/my clap.wav"); await idle(page);
    await row(page, "Kick").locator('[data-part="muted"]').click();
    await cell(page, "my clap", 2).click();
    const own = await finish(page);
    near(own.hits[0], .25, .004, "own sound lands on its square"); assert.equal(own.hits.length, 1);
    const [saved] = await Promise.all([page.waitForEvent("download"), openSave(page).then(() => page.locator("#save-file").click())]);
    copyFileSync(await saved.path(), files + "/mine.cmbeat");
    writeFileSync(files + "/notes.wav", "not a sound");
    await page.locator("#sample-chooser").setInputFiles(files + "/notes.wav"); await idle(page);
    assert.match(await page.locator("#editor-status").textContent(), /couldn’t be opened/);
    await page.locator("#back").click(); await page.locator("#home").waitFor();
    await page.locator("#chooser").setInputFiles(files + "/mine.cmbeat"); await page.locator("#editor").waitFor(); await idle(page);
    assert.equal(await line(page, "my clap"), "..x.............");
    assert.deepEqual((await finish(page)).hits.length, 1);
    await page.locator("#back").click(); await page.locator("#home").waitFor();
    await page.locator("#chooser").setInputFiles(files + "/my clap.wav");
    await page.locator("#home-status[data-bad]").waitFor();
    assert.deepEqual(page.errors, []);
    ok("own sounds and beat files work, and wrong files are explained");
  },
  async "keeping beats"(browser, ok) {
    const { page, drive, signIn, context } = await newPage(browser, { drive: false });
    await begin(page, "Hip hop");
    await page.locator("#back").click(); await page.locator("#home").waitFor(); await page.waitForTimeout(300);
    assert.equal(await page.locator("#files li").count(), 0, "an unchanged ready-made beat isn't kept");
    await begin(page, "Hip hop");
    await cell(page, "Kick", 1).click();
    await page.locator("#title").fill("Demo one");
    assert.match(await page.locator("#saved").textContent(), /Kept in this browser/);
    await page.locator("#back").click(); await page.locator("#home").waitFor();
    await page.locator("#files .file", { hasText: "Demo one" }).waitFor();
    await page.reload();
    await page.locator("#files .file", { hasText: "Kept in this browser until" }).click(); await page.locator("#editor").waitFor(); await idle(page);
    assert.equal((await line(page, "Kick")).slice(0, 3), "xx.");
    ok("beats stay in the browser without Google Drive");
    signIn.needed = false;
    await page.locator("#saved button").click();
    await page.waitForFunction(() => document.querySelector("#saved").textContent === "Saved in Google Drive");
    assert.equal(drive.saved.size, 1);
    // Changed on another device in the meantime
    drive.touch(drive.saved.get("saved1"));
    await cell(page, "Kick", 2).click();
    await page.locator("#editor-status", { hasText: "Demo one (copy)" }).waitFor();
    assert.equal(drive.saved.size, 2);
    // No internet, then back again
    drive.down = true;
    await cell(page, "Kick", 3).click();
    await page.waitForFunction(() => /Not in Google Drive yet/.test(document.querySelector("#saved").textContent), null, { timeout: 25000 });
    await page.locator("#back").click(); await page.locator("#home").waitFor({ timeout: 20000 });
    drive.down = false;
    await page.reload();
    await page.waitForFunction(() => { const items = [...document.querySelectorAll("#files small")]; return items.length === 2 && items.every(node => /^In Google Drive/.test(node.textContent)); });
    assert.equal(JSON.parse(drive.saved.get("saved2").body).patterns[0].hits[JSON.parse(drive.saved.get("saved2").body).rows[0].id].slice(0, 4), "xxxx");
    ok("two devices never overwrite each other, and lost internet loses nothing");
    if (shots) await page.screenshot({ path: shots + "/home.png", fullPage: true });
    const other = await context.newPage();
    await page.locator("#files .file", { hasText: "(copy)" }).click(); await page.locator("#editor").waitFor(); await idle(page);
    assert.equal((await line(page, "Kick")).slice(0, 4), "xxxx");
    await page.locator("#back").click(); await page.locator("#home").waitFor();
    await other.close();
    const gone = page.locator("#files li", { hasText: "(copy)" }).getByRole("button", { name: /^Delete/ });
    await gone.click(); await gone.click(); await idle(page);
    await page.waitForFunction(() => document.querySelectorAll("#files li").length === 1);
    assert.equal(drive.saved.get("saved2").trashed, true);
    await page.locator(".listen").first().click(); await page.locator('.listen[title="Stop"]').waitFor(); await page.locator('.listen[title="Stop"]').click();
    assert.deepEqual(page.errors, []);
    ok("deleting asks first, and ready-made beats can be heard");
  },
  async "Audio studio"(browser, ok) {
    const side = `const ask = setInterval(() => opener.postMessage({ type: "cm-beats-ready" }, "https://beats.charlesmaus.com"), 200);
      addEventListener("message", ({ data }) => { if (data.type !== "cm-beats") return; clearInterval(ask); opener.postMessage({ type: "cm-beats-error", id: data.id, message: "Audio studio is full." }, "https://beats.charlesmaus.com"); });`;
    const { page } = await newPage(browser, { studio: side });
    await begin(page, "House"); await openSave(page);
    await Promise.all([page.waitForEvent("popup"), page.locator("#to-audio").click()]);
    await page.locator("#editor-status", { hasText: "Audio studio is full." }).waitFor();
    ok("a problem in Audio studio is shown");
    // The real page
    const { context, page: maker } = await newPage(browser, { studio: "real" }), problems = [];
    await context.addInitScript(() => { const add = Worklet.prototype.addModule; Worklet.prototype.addModule = async function (url) { return add.call(this, URL.createObjectURL(await (await fetch(url)).blob())); }; });
    const hand = async apart => {
      await openSave(maker); await maker.locator("#what").selectOption("loop"); await maker.locator("#apart").setChecked(apart);
      const [studio] = await Promise.all([maker.waitForEvent("popup"), maker.locator("#to-audio").click()]);
      studio.setDefaultTimeout(20000); studio.on("pageerror", error => problems.push(error.stack));
      await maker.locator("#editor-status", { hasText: "Your beat is in the Audio studio tab." }).waitFor({ timeout: 60000 });
      return studio;
    };
    await begin(maker, "House");
    const studio = await hand(true);
    await studio.locator("#editor").waitFor(); await idle(studio);
    const names = await studio.locator('.head input[type="text"]').evaluateAll(nodes => nodes.map(node => node.value));
    assert.deepEqual(names, ["Kick", "Clap", "Hi-hat", "Open hi-hat", "Shaker", "Synth bass", "Organ"]);
    assert.equal(await studio.locator("#title").inputValue(), "House beat A");
    if (shots) await studio.screenshot({ path: shots + "/audio-studio.png" });
    await studio.waitForTimeout(1500);
    ok("each sound gets its own track in Audio studio");
    const second = await hand(false);
    await second.locator("#waiting", { hasText: "House beat A" }).waitFor();
    if (shots) await second.screenshot({ path: shots + "/audio-waiting.png" });
    await second.locator("#files .file", { hasText: "House beat A" }).click();
    await second.locator("#editor").waitFor(); await second.waitForFunction(() => document.querySelectorAll("#rows .row").length === 8);
    assert.deepEqual([...problems, ...page.errors, ...maker.errors], []);
    ok("a beat can join a mix that was started earlier");
  },
  async "phone and dark"(browser, ok) {
    for (const [name, options] of [["phone", { ...devices["Pixel 7"] }], ["dark", { theme: "dark" }], ["tablet", { ...devices["iPad Mini"], defaultBrowserType: undefined }]]) {
      const { page } = await newPage(browser, options);
      if (shots) await page.screenshot({ path: shots + "/" + name + "-home.png" });
      await begin(page, "Trap");
      if (name === "phone") {
        assert.equal(await row(page, "Hi-hat").locator("button[data-step]").count(), 16, "one bar at a time");
        await cell(page, "Hi-hat", 1).tap();
        assert.equal((await line(page, "Hi-hat")).slice(0, 4), "xxx.");
        await page.locator("#pages button").last().click();
        assert.equal(await line(page, "Hi-hat"), "x.x.x.x.x-x-xxxx");
        const area = await page.locator(".notes").evaluate(node => { node.scrollIntoView({ block: "center" }); const { x, y, width, height } = node.getBoundingClientRect(); return { x, y, width, height }; }), before = await page.locator(".notes b").count();
        await page.touchscreen.tap(area.x + area.width * .97, area.y + area.height * .5);
        assert.equal(await page.locator(".notes b").count(), before + 1);
        await page.locator("#work").evaluate(node => { node.scrollTop = 0; });
      }
      await page.waitForTimeout(200);
      if (shots) await page.screenshot({ path: shots + "/" + name + "-editor.png" });
      if (shots && name === "phone") { await page.locator("#panel").scrollIntoViewIfNeeded(); await page.locator("#work").evaluate(node => { node.scrollTop = 9999; }); await page.screenshot({ path: shots + "/phone-notes.png" }); }
      const wide = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
      assert.ok(wide[0] <= wide[1], "nothing sticks out sideways: " + wide);
      assert.ok((await page.locator("#work").boundingBox()).height > 300, "the squares have room");
      await openSave(page);
      const menu = await page.locator(".save-menu").boundingBox();
      assert.ok(menu.x >= 0 && menu.x + menu.width <= wide[1]);
      if (shots) await page.screenshot({ path: shots + "/" + name + "-finish.png" });
      assert.deepEqual(page.errors, []);
      ok(name + " layout fits");
    }
  }
};

const wanted = process.argv[2] || "", browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });
let failed = 0;
for (const [name, test] of Object.entries(tests).filter(([name]) => name.includes(wanted))) {
  console.log(name);
  try { await test(browser, text => console.log("  ✓ " + text)); }
  catch (error) { failed++; console.log("  ✗ " + (error.stack || error)); if (shots) for (const [at, page] of browser.contexts().flatMap(context => context.pages()).entries()) await page.screenshot({ path: shots + "/failed" + at + ".png" }).catch(() => {}); }
  for (const context of browser.contexts()) await context.close();
}
await browser.close();
if (failed) { console.log(failed + " failed"); process.exit(1); }
console.log("Passed: Beat maker.");
