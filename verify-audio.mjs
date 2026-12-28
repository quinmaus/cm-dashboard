// Records, trims, mixes and saves sound in a real browser, with a stand-in for sign-in, Google Drive and Video,
// then measures the finished files. Run node verify-audio.mjs from the repository, with Playwright and ffmpeg.
import { createRequire } from "node:module";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, copyFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
import { mockSignIn } from "./auth/mock.mjs";
import * as sound from "./audio-pages/mix.js";
import { clean } from "./audio-pages/clean.js";

const { chromium, devices } = createRequire(import.meta.url)("playwright");
const folder = fileURLToPath(new URL("audio-pages/", import.meta.url)), files = mkdtempSync(tmpdir() + "/cm-audio-");
const types = { html: "text/html", js: "text/javascript", mjs: "text/javascript", css: "text/css" };
const shots = process.env.SHOTS;
if (shots) mkdirSync(shots, { recursive: true });

// ---- Sounds to try, and measuring what was made ----

const ffmpeg = (...args) => execFileSync("ffmpeg", ["-v", "error", "-y", ...args], { maxBuffer: 1 << 28 });
// `wave` is a formula of the time in seconds, such as a tone.
function sample(name, wave, { seconds = 6, rate = 44100, extra = [] } = {}) {
  ffmpeg("-f", "lavfi", "-i", "aevalsrc='" + wave + "':s=" + rate + ":d=" + seconds, ...extra, files + "/" + name);
  return files + "/" + name;
}
const tone = (pitch, loud = .3) => loud + "*sin(2*PI*" + pitch + "*t)";
const beeps = "0.5*sin(2*PI*1000*t)*lt(mod(t,1),0.1)";
function measure(path) {
  const info = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_streams", "-show_format", "-of", "json", path])), raw = ffmpeg("-i", path, "-vn", "-af", "pan=mono|c0=c0", "-ar", "48000", "-f", "f32le", "-");
  const data = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length)), found = [];
  let quiet = 1e9;
  data.forEach((value, at) => { if (Math.abs(value) > .12) { if (quiet > 2400) found.push(at / 48000); quiet = 0; } else quiet++; });
  // How strong one pitch is between two moments.
  const pitch = (hertz, from, to) => { let c = 0, s = 0; const first = Math.round(from * 48000), last = Math.min(data.length, Math.round(to * 48000)); for (let i = first; i < last; i++) { const turn = 2 * Math.PI * hertz * i / 48000; c += data[i] * Math.cos(turn); s += data[i] * Math.sin(turn); } return 2 * Math.hypot(c, s) / (last - first); };
  const level = (from, to) => { let sum = 0; const first = Math.round(from * 48000), last = Math.round(to * 48000); for (let i = first; i < last; i++) sum += data[i] ** 2; return Math.sqrt(sum / (last - first)); };
  return { codec: info.streams[0].codec_name, channels: info.streams[0].channels, rate: Number(info.streams[0].sample_rate), seconds: Number(info.format.duration), data, beeps: found, pitch, level, peak: data.reduce((most, value) => Math.max(most, Math.abs(value)), 0) };
}
const near = (value, wanted, by, what) => assert.ok(Math.abs(value - wanted) <= by, what + ": " + value + " should be about " + wanted);
function nearAll(values, wanted, by, what) { assert.equal(values.length, wanted.length, what + ": " + values.map(value => value.toFixed(2)) + " should be " + wanted); values.forEach((value, at) => near(value, wanted[at], by, what)); }

// ---- The browser ----

async function mockDrive(context) {
  const saved = new Map(), state = { saved };
  let pending;
  await context.route("https://www.googleapis.com/**", route => {
    const request = route.request(), url = new URL(request.url()), id = url.pathname.split("/files/")[1];
    const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*, Authorization", "Access-Control-Allow-Methods": "*", "Access-Control-Expose-Headers": "Location" };
    const about = ({ body, ...file }) => ({ ...file, size: String(body.length) });
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    if (request.method() === "PUT") {
      const file = { ...pending, body: request.postDataBuffer() || Buffer.from("sent"), modifiedTime: new Date().toISOString() };
      saved.set(file.id, file);
      return route.fulfill({ headers, json: about(file) });
    }
    if (url.pathname.startsWith("/upload")) {
      pending = { id: id || "saved" + (saved.size + 1), ...JSON.parse(request.postData()) };
      return route.fulfill({ headers: { ...headers, Location: "https://www.googleapis.com/upload/drive/v3/files?upload_id=1" } });
    }
    if (!id) return route.fulfill({ headers, json: { files: [...saved.values()].map(about) } });
    const file = saved.get(id);
    if (!file) return route.fulfill({ status: 404, headers, json: {} });
    return url.searchParams.get("alt") === "media" ? route.fulfill({ headers, contentType: file.mimeType, body: file.body }) : route.fulfill({ headers, json: about(file) });
  });
  return state;
}
async function newPage(browser, { theme = "light", video, ...options } = {}) {
  const context = await browser.newContext({ viewport: { width: 1360, height: 860 }, acceptDownloads: true, ...options });
  await mockSignIn(context, "audio");
  const apps = Object.fromEntries(["cal", "checklist", "messaging", "document", "presentation", "pdf", "video", "audio"].map(app => [app, true]));
  await context.route("https://script.google.com/**", route => route.fulfill({ json: { email: "test@example.com", theme, appAccess: apps, layout: {}, banners: [], popups: [], requests: [] } }));
  await context.route("https://audio.charlesmaus.com/**", route => {
    const name = new URL(route.request().url()).pathname.slice(1) || "index.html";
    return existsSync(folder + name) ? route.fulfill({ body: readFileSync(folder + name), contentType: types[name.split(".").pop()] || "application/octet-stream" }) : route.fulfill({ status: 404 });
  });
  if (video === "real") {
    const site = fileURLToPath(new URL("video-pages/", import.meta.url));
    await context.route("https://video.charlesmaus.com/**", route => {
      const name = new URL(route.request().url()).pathname.slice(1) || "index.html";
      return existsSync(site + name) ? route.fulfill({ body: readFileSync(site + name), contentType: types[name.split(".").pop()] || "application/octet-stream" }) : route.fulfill({ status: 404 });
    });
    // Both sites sign in here, so the answer names whichever one asked.
    await context.route("https://signin.charlesmaus.com/**", route => {
      const request = route.request(), headers = { "Access-Control-Allow-Origin": request.headers().origin, "Access-Control-Allow-Credentials": "true", "Access-Control-Allow-Headers": "Content-Type" };
      return request.method() === "OPTIONS" ? route.fulfill({ status: 204, headers }) : route.fulfill({ headers, json: { signedIn: true, token: "test-only", email: "test@example.com", expires: Date.now() + 3600000 } });
    });
  } else await context.route("https://video.charlesmaus.com/**", route => route.fulfill({ contentType: "text/html", body: "<title>Video</title><script>" + (video || "") + "</script>" }));
  // Playwright can't stand in for files that a sound worklet asks for, so the page fetches this one itself.
  await context.addInitScript(() => { const add = Worklet.prototype.addModule; Worklet.prototype.addModule = async function (url) { return add.call(this, URL.createObjectURL(await (await fetch(url)).blob())); }; });
  const drive = await mockDrive(context), page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.errors = [];
  page.on("pageerror", error => page.errors.push(error.stack));
  page.on("console", message => { if (message.type() === "error" && !/status of 404/.test(message.text())) page.errors.push(message.text()); });
  await page.goto("https://audio.charlesmaus.com/");
  await page.locator("#home").waitFor();
  return { context, page, drive };
}
const idle = page => page.waitForFunction(() => !document.documentElement.hasAttribute("data-busy"), null, { timeout: 120000 });
async function choose(page, button, ...paths) {
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), button.click()]);
  await chooser.setFiles(paths);
  await page.waitForTimeout(100);
  await idle(page);
}
async function open(page, ...paths) {
  await choose(page, page.locator("#starts button", { hasText: "Open a sound" }), ...paths);
  await page.locator("#editor").waitFor();
}
const tool = (page, name) => page.locator('#tools [data-tool="' + name + '"]');
const addSound = (page, path) => choose(page, tool(page, "add"), path);
let made = 0;
async function save(page, kind = "wav") {
  await page.locator("#save > summary").click();
  await page.locator("#kind").selectOption(kind);
  const [saved] = await Promise.all([page.waitForEvent("download", { timeout: 120000 }), page.locator("#download").click()]);
  const path = files + "/made" + (++made) + "." + saved.suggestedFilename().split(".").pop();
  copyFileSync(await saved.path(), path);
  await idle(page);
  return { path, name: saved.suggestedFilename(), ...measure(path) };
}
const clips = page => page.locator(".clip").evaluateAll(nodes => nodes.map(node => node.firstElementChild.ariaLabel.match(/from ([\d:.]+) to ([\d:.]+)/).slice(1).map(text => text.split(":").reduce((sum, part) => sum * 60 + Number(part), 0))));
const length = async page => (await clips(page)).reduce((most, [, end]) => Math.max(most, end), 0);
// Pixels for each second, from the marks above the tracks.
const perSecond = async page => { const [[from, to]] = await clips(page), box = await page.locator(".clip").first().boundingBox(); return box.width / (to - from); };
async function go(page, moment) {
  const scale = await perSecond(page), box = await page.locator("#ruler").boundingBox();
  await page.mouse.click(box.x + scale * moment, box.y + 8);
}
async function dragBy(page, node, x, y = 0) {
  const box = await node.boundingBox(), from = [box.x + box.width / 2, box.y + box.height * .7];
  await page.mouse.move(...from); await page.mouse.down(); await page.mouse.move(from[0] + x, from[1] + y, { steps: 8 }); await page.mouse.up();
}
const setSlider = (node, value) => node.evaluate((input, value) => { input.value = value; input.dispatchEvent(new Event("input")); input.dispatchEvent(new Event("change")); }, value);

// Stands in for Video's side of Use in Video: it says it is ready, takes the sound and answers.
const videoSide = answer => `const ask = setInterval(() => opener.postMessage({ type: "cm-audio-ready" }, "https://audio.charlesmaus.com"), 200);
  window.got = []; addEventListener("message", async ({ origin, source, data }) => {
    if (origin !== "https://audio.charlesmaus.com" || source !== opener || data.type !== "cm-audio") return;
    clearInterval(ask); got.push({ id: data.id, name: data.name, type: data.file.type, size: data.file.size });
    opener.postMessage({ type: "${answer}", id: data.id, message: "Video is full." }, "https://audio.charlesmaus.com");
  });`;

const tests = {
  "placing, silences and mixing"(_, ok) {
    const { RATE } = sound, wave = (seconds, value) => sound.measure([Float32Array.from({ length: seconds * RATE }, (_, i) => value(i / RATE))]);
    const source = { sound: wave(10, time => .5 * Math.sin(time * 2000)) }, clip = (id, at, start, end, more) => ({ id, track: "a", source, at, start, end, volume: 1, fadeIn: 0, fadeOut: 0, ...more });
    const list = [clip("x", 0, 0, 2), clip("y", 3, 1, 3)];
    for (const [length, at, wanted] of [[.5, 2.1, 2.1], [.5, 0, 2], [3, 1, 5], [1, 2.4, 2], [2, 9, 9]]) assert.equal(sound.free(list, "a", length, at), wanted, length + " long at " + at);
    assert.equal(sound.free(list, "b", 9, 1), 1);
    assert.deepEqual(sound.trimmed(list, list[0], "end", 9), { end: 3 }, "a sound can't be stretched over the next");
    assert.deepEqual(sound.trimmed(list, list[1], "start", -5), { start: 0, at: 2 });
    assert.deepEqual(sound.trimmed(list, list[1], "end", 50), { end: 10 });
    assert.equal(sound.closeGap(list, list[1]), 1);
    assert.equal(list[1].at, 2);
    ok("sounds never cover each other");
    // Split pieces play exactly what was there before.
    const whole = [clip("x", .3, 0, 9, { fadeIn: 1, fadeOut: 1 })], tracks = [{ id: "a", volume: 1 }], before = sound.mix(sound.plan({ tracks, clips: whole }), 0, RATE * 10)[0];
    sound.split(whole, whole[0], 4.1234567, "z"); sound.split(whole, whole[1], 6.7654321, "w");
    const after = sound.mix(sound.plan({ tracks, clips: whole }), 0, RATE * 10)[0];
    assert.equal(whole.length, 3);
    assert.ok(before.every((value, i) => value === after[i]));
    ok("splitting changes nothing that is heard");
    // Talking for 2 seconds, then 3 of quiet, with a little noise throughout
    const talk = wave(15, time => (time % 5 < 2 ? .3 * Math.sin(time * 1500) : 0) + .004 * Math.sin(time * 9000)), spoken = [{ ...clip("t", 1, 0, 15), source: { sound: talk } }];
    const cut = sound.cutSilences(spoken, spoken[0], () => "n" + spoken.length + Math.random());
    assert.equal(cut.pieces.length, 3);
    near(cut.removed, 2.6 * 2 + 2.8, .1, "silence taken out");
    near(sound.total(spoken), 1 + 15 - cut.removed, .001, "length");
    assert.equal(sound.cutSilences([whole[0]], whole[0], () => "x"), null, "steady sound has no silences");
    ok("long silences go and the talking stays");
    // Two loud tracks together stay within what a file can hold, however they are read.
    const loud = { sound: wave(4, time => .9 * Math.sin(time * 700)) }, both = sound.plan({ tracks: [{ id: "a", volume: 1 }, { id: "b", volume: 1 }], clips: [{ ...clip("p", 0, 0, 4), source: loud }, { ...clip("q", 1, 0, 2, { track: "b" }), source: loud }] });
    const master = new sound.Master(both), other = new sound.Master(both), small = [];
    for (let at = 0; at < 75; at++) small.push(...master.read(10)[0]);
    const big = other.read(750)[0];
    assert.ok(big.every((value, i) => Math.abs(value) <= .9701 && Math.abs(value - small[i]) < 1e-6));
    near(big.slice(0, RATE * .9).reduce((most, value) => Math.max(most, value), 0), .9, .001, "quiet enough parts are left alone");
    // Music gets quieter while someone talks and comes back
    const music = sound.plan({ tracks: [{ id: "a", volume: 1 }, { id: "b", volume: 1, duck: true }], clips: [{ ...clip("p", 5, 0, 2), source: loud }, clip("q", 0, 0, 10, { track: "b" })] });
    const [early, during, later] = [2, 6, 9.5].map(time => music.duck[Math.round(time * 20)]);
    assert.deepEqual([early, Math.round(during * 100), later], [1, 22, 1]);
    ok("loud mixes don't distort, and music makes room for talking");
    // Cleaning up
    let seed = 1;
    const noise = () => { seed = seed * 16807 % 2147483647; return seed / 2147483647 * 2 - 1; }, pure = Float32Array.from({ length: RATE * 8 }, (_, i) => i / RATE % 4 < 2 ? .3 * Math.sin(i * .03) : 0), noisy = pure.map(value => value + .01 * noise()), [cleaned] = clean([noisy]);
    const level = (data, from, to) => Math.sqrt(data.subarray(from * RATE, to * RATE).reduce((sum, value) => sum + value ** 2, 0) / RATE / (to - from));
    assert.ok(level(cleaned, 2.7, 3.7) < level(noisy, 2.7, 3.7) / 8, "the noise is much quieter");
    near(level(cleaned, .5, 1.5) / level(pure, .5, 1.5), 1, .02, "the voice is as loud as before");
    ok("background noise goes and the voice stays");
    assert.deepEqual(["75", "1:15.5", "x", "1:"].map(sound.readClock), [75, 75.5, null, null]);
  },
  async "opening, trimming and saving"(browser, ok) {
    const { page } = await newPage(browser);
    await open(page, sample("beeps.mp3", beeps, { seconds: 10 }));
    near(await length(page), 10, .06, "length");
    if (shots) await page.screenshot({ path: shots + "/opened.png" });
    let result = await save(page);
    assert.deepEqual([result.name, result.codec, result.channels, result.rate], ["beeps.wav", "pcm_s16le", 2, 48000]);
    nearAll(result.beeps, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], .06, "beeps");
    ok("a sound opens and saves as WAV just as it was");
    // Take off both ends by dragging, then cut the middle out and close the gap
    const each = await perSecond(page);
    await dragBy(page, page.locator(".handle.end"), -2 * each);
    await dragBy(page, page.locator(".handle.start"), 1.5 * each);
    near(await length(page), 8, .06, "it stays where it was");
    await go(page, 4); await tool(page, "split").click();
    await go(page, 6); await tool(page, "split").click();
    assert.equal(await page.locator(".clip").count(), 3);
    await page.locator(".clip-face").nth(1).click();
    await page.keyboard.press("Delete");
    await page.locator(".clip-face").nth(1).click();
    await tool(page, "gap").click();
    near(await length(page), 6, .06, "length");
    result = await save(page, "mp3");
    assert.deepEqual([result.name, result.codec, result.rate], ["beeps.mp3", "mp3", 48000]);
    near(result.seconds, 6, .12, "length");
    nearAll(result.beeps.filter(at => at < 5.9), [2, 3, 4, 5], .08, "beeps");
    ok("trimmed ends and a cut middle are right in the finished MP3");
    for (let at = 0; at < 9; at++) if (await page.locator("#undo").isEnabled()) await page.locator("#undo").click();
    near(await length(page), 10, .06, "undo");
    ok("undo brings everything back");
    // Playing moves the red line and stops at the end
    await go(page, 9);
    await page.locator("#play").click();
    await page.waitForFunction(() => document.getElementById("play").ariaLabel === "Pause");
    await page.waitForFunction(() => document.getElementById("play").ariaLabel === "Play" && /^0:10\.\d \/ 0:10/.test(document.getElementById("clock").textContent), null, { timeout: 6000 });
    ok("playing stops at the end");
    assert.deepEqual(page.errors, []);
  },
  async "mixing tracks"(browser, ok) {
    const { page } = await newPage(browser);
    await open(page, sample("low.wav", tone(300), { seconds: 6 }), sample("high.ogg", tone(2000), { seconds: 3, rate: 48000 }));
    assert.equal(await page.locator(".row").count(), 2);
    const each = await perSecond(page);
    await dragBy(page, page.locator(".clip").nth(1), each);
    near((await clips(page))[1][0], 1, .11, "dragged later");
    await setSlider(page.locator('.row:nth-child(1) [data-part="volume"]'), .5);
    await page.locator(".clip-face").nth(0).click({ position: { x: 20, y: 50 } });
    await setSlider(page.locator('[data-part="detail-fadeOut"]'), 2);
    let result = await save(page);
    near(result.seconds, 6, .01, "length");
    near(result.pitch(300, .2, .8), .15, .01, "half as loud"); near(result.pitch(300, 4.9, 5.1), .075, .01, "halfway through the fade"); assert.ok(result.pitch(300, 5.9, 5.99) < .01, "faded out");
    assert.ok(result.pitch(2000, .1, .8) < .005); near(result.pitch(2000, 1.3, 3.7), .3, .02, "second track"); assert.ok(result.pitch(2000, 4.3, 5) < .005);
    ok("tracks mix with their own times, volumes and fades");
    await page.locator('.row:nth-child(2) [data-part="muted"]').click();
    assert.ok((await save(page)).pitch(2000, 1.3, 3.7) < .002);
    await page.locator('.row:nth-child(2) [data-part="muted"]').click(); await page.locator('.row:nth-child(2) [data-part="solo"]').click();
    result = await save(page);
    assert.ok(result.pitch(300, 1.3, 3.7) < .002 && result.pitch(2000, 1.3, 3.7) > .28);
    await page.locator('.row:nth-child(2) [data-part="solo"]').click();
    ok("mute and solo are in the finished sound");
    await page.locator(".clip-face").nth(0).click({ position: { x: 20, y: 50 } });
    await page.locator('#details [data-part="duck"]').check();
    if (shots) { await page.waitForTimeout(200); await page.screenshot({ path: shots + "/mixing.png" }); }
    near((await save(page)).pitch(300, 1.5, 3.5), .15 * .22, .01, "quieter under the other track");
    await page.locator('#details [data-part="duck"]').uncheck();
    ok("a track gets quieter while another one plays");
    // To a row of its own, and onto another row
    const box = await page.locator(".new-row").boundingBox(), from = await page.locator(".clip").nth(1).boundingBox();
    await dragBy(page, page.locator(".clip").nth(1), 0, box.y + 20 - (from.y + from.height * .7));
    assert.equal(await page.locator(".row").count(), 3);
    await page.locator('#details [data-part="track"]').selectOption({ label: "low" });
    near((await clips(page)).find(([, end]) => end - 6 > .5)?.[0] ?? -1, 6, .1, "it goes to the nearest free place");
    await tool(page, "copy").click();
    near(await length(page), 12, .15, "a copy follows");
    ok("sounds move between tracks without covering each other");
    // An undone mix keeps its shape after closing
    await page.locator("#back").click();
    await page.locator("#home").waitFor();
    await page.locator(".file", { hasText: "3 tracks" }).click();
    await page.locator("#editor").waitFor(); await idle(page);
    near(await length(page), 12, .15, "after closing");
    assert.equal(await page.locator(".row").count(), 3);
    const [project] = await Promise.all([page.waitForEvent("download"), (async () => { await page.locator("#save > summary").click(); await page.locator("#save-project").click(); })()]);
    assert.match(project.suggestedFilename(), /\.cmaudio$/);
    copyFileSync(await project.path(), files + "/mine.cmaudio");
    await page.locator("#back").click();
    await open(page, files + "/mine.cmaudio");
    near(await length(page), 12, .15, "from the project file");
    result = await save(page);
    near(result.pitch(300, .2, .8), .15, .01, "track volume is kept");
    ok("a mix comes back after closing, and from its project file");
    assert.deepEqual(page.errors, []);
  },
  async "silences, noise and videos"(browser, ok) {
    const { page } = await newPage(browser);
    ffmpeg("-f", "lavfi", "-i", "color=gray:s=320x180:d=12", "-f", "lavfi", "-i", "aevalsrc='0.3*sin(2*PI*400*t)*lt(mod(t,4),1.5)+0.01*(random(0)*2-1)':s=44100:d=12", "-c:v", "libx264", "-pix_fmt", "yuv420p", files + "/talk.mp4");
    await open(page, files + "/talk.mp4");
    near(await length(page), 12, .1, "length");
    ok("a video opens as just its sound");
    await page.locator('#details [data-part="clean"]').click();
    await idle(page);
    await page.waitForFunction(() => document.querySelector('#details [data-part="clean"]').checked);
    let result = await save(page);
    assert.ok(result.level(2, 3.8) < .0012, "noise: " + result.level(2, 3.8)); near(result.pitch(400, .3, 1.2), .3, .02, "voice");
    ok("cleaning up takes the noise out of the pauses");
    await tool(page, "silences").click();
    await page.locator("#editor-status", { hasText: "Took out" }).waitFor();
    assert.equal(await page.locator(".clip").count(), 3);
    near(await length(page), 12 - 2.1 * 2 - 2.3, .15, "length");
    if (shots) await page.screenshot({ path: shots + "/silences.png" });
    await page.locator('#details [data-part="even"]').click();
    near((await save(page)).level(.2, 1.3), .1, .015, "evened out");
    ok("long silences are cut and the volume evens out");
    assert.deepEqual(page.errors, []);
  },
  async "recording"(browser, ok) {
    const { page, context } = await newPage(browser, { permissions: ["microphone"] });
    const record = async () => {
      if (await page.locator("#editor").isVisible()) await tool(page, "record").click(); else await page.locator("#starts button", { hasText: "Record" }).click();
      if (shots) await page.screenshot({ path: shots + "/record.png" });
      await page.locator("#record-dialog [type=submit]").click();
      await page.locator("#recording-dialog").waitFor();
    };
    await record();
    await page.waitForTimeout(2500);
    if (shots) await page.screenshot({ path: shots + "/recording.png" });
    await page.locator("#recording-pause").click();
    assert.equal(await page.locator("#recording-state").textContent(), "Paused");
    await page.waitForTimeout(1500);
    await page.locator("#recording-pause").click();
    await page.waitForTimeout(1500);
    await page.locator("#recording-stop").click();
    await page.locator("#editor").waitFor(); await idle(page);
    near(await length(page), 4, .8, "the pause is left out");
    const first = await save(page);
    assert.ok(first.beeps.length > 1 && first.peak > .1, "it has sound");
    ok("a recording opens in the editor, without the pause");
    // Along with the first one, from one second in
    await go(page, 1);
    await record();
    await page.waitForTimeout(2000);
    await page.locator("#recording-stop").click();
    await page.waitForFunction(() => document.querySelectorAll(".row").length === 2); await idle(page);
    const [, [from, to]] = await clips(page);
    near(from, 1, .06, "it starts at the red line"); near(to - from, 1.9, .6, "its length");
    ok("recording along makes a new track in the right place");
    await page.locator("#back").click();
    await page.locator("#home").waitFor();
    await record();
    await page.waitForTimeout(7000);
    // The tab goes away in the middle
    await page.close({ runBeforeUnload: false });
    const again = await context.newPage();
    await again.goto("https://audio.charlesmaus.com/");
    await again.locator(".file", { hasText: "cut off" }).click();
    await again.locator("#editor").waitFor(); await idle(again);
    near(await length(again), 6, 1.6, "what was recorded is kept");
    await again.waitForTimeout(1500);
    await again.locator("#back").click();
    await again.locator("#home").waitFor();
    await again.waitForTimeout(500);
    assert.equal(await again.locator(".file", { hasText: "cut off" }).count(), 0);
    ok("a recording cut off by a closed tab can be opened");
    assert.deepEqual(page.errors, []);
  },
  async "Google Drive, Video and wrong files"(browser, ok) {
    const { page, drive, context } = await newPage(browser, { video: videoSide("cm-audio-done") });
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.locator("#starts button", { hasText: "Open a sound" }).click()]);
    await chooser.setFiles({ name: "notes.mp3", mimeType: "audio/mpeg", buffer: Buffer.from("not a sound") });
    await page.locator("#home-status", { hasText: "couldn’t be opened" }).waitFor();
    ffmpeg("-f", "lavfi", "-i", "color=gray:s=320x180:d=2", "-c:v", "libx264", "-pix_fmt", "yuv420p", files + "/mute.mp4");
    await choose(page, page.locator("#starts button", { hasText: "Open a sound" }), files + "/mute.mp4");
    await page.locator("#home-status", { hasText: "has no sound" }).waitFor();
    ok("files without sound say so");
    drive.saved.set("picked", { id: "picked", name: "From Drive.wav", mimeType: "audio/wav", body: readFileSync(sample("drive.wav", beeps, { seconds: 3 })), modifiedTime: new Date().toISOString() });
    await page.locator("#starts button", { hasText: "Google Drive" }).click();
    await page.locator("#editor").waitFor(); await idle(page);
    assert.equal(await page.locator("#title").inputValue(), "From Drive");
    await page.locator("#save > summary").click();
    if (shots) await page.screenshot({ path: shots + "/save.png" });
    await page.locator("#save-drive").click();
    await page.locator("#editor-status", { hasText: "Saved “From Drive.mp3” to Google Drive" }).waitFor({ timeout: 60000 });
    assert.equal(drive.saved.size, 2, "the original is still there");
    ok("a sound opens from Google Drive and saves there as a new file");
    await page.locator("#save > summary").click();
    const [video] = await Promise.all([context.waitForEvent("page"), page.locator("#to-video").click()]);
    await page.locator("#editor-status", { hasText: "in the Video tab" }).waitFor();
    assert.equal(video.url(), "https://video.charlesmaus.com/?from=audio");
    const got = await video.evaluate(() => window.got);
    assert.deepEqual(got.map(({ id, ...rest }) => rest), [{ name: "From Drive", type: "audio/wav", size: 44 + 3 * 48000 * 4 }]);
    ok("Use in Video hands the sound to the Video tab");
    await video.close();
    const refused = await newPage(browser, { video: videoSide("cm-audio-error") });
    await open(refused.page, files + "/drive.wav");
    await refused.page.locator("#save > summary").click();
    await refused.page.locator("#to-video").click();
    await refused.page.locator("#editor-status[data-bad]", { hasText: "Video is full." }).waitFor();
    ok("a problem in Video is shown here");
    assert.deepEqual([...page.errors, ...refused.page.errors], []);
  },
  async "Use in Podcast"(browser, ok) {
    const { page, context } = await newPage(browser);
    await context.route("https://podcast.charlesmaus.com/**", route => route.fulfill({ contentType: "text/html", body: "<title>Podcast</title><script>" + videoSide("cm-audio-done") + "</script>" }));
    await open(page, sample("episode one.wav", tone(500), { seconds: 20 }));
    await page.locator("#save > summary").click();
    const [podcast] = await Promise.all([context.waitForEvent("page"), page.locator("#to-podcast").click()]);
    await page.locator("#editor-status", { hasText: "in the Podcast tab" }).waitFor();
    assert.equal(podcast.url(), "https://podcast.charlesmaus.com/?from=audio");
    const [got] = await podcast.evaluate(() => window.got);
    assert.deepEqual([got.name, got.type], ["episode one", "audio/mpeg"]);
    near(got.size, 20 * 16000, 8000, "128 kbps");
    assert.deepEqual(page.errors, []);
    ok("Use in Podcast hands over a 128 kbps MP3");
  },
  async "the real Video page"(browser, ok) {
    const { page, context } = await newPage(browser, { video: "real" });
    await open(page, sample("theme tune.wav", tone(500), { seconds: 3 }));
    await page.locator("#save > summary").click();
    const [video] = await Promise.all([context.waitForEvent("page"), page.locator("#to-video").click()]);
    const problems = [];
    video.on("pageerror", error => problems.push(error.stack));
    await page.locator("#editor-status", { hasText: "in the Video tab" }).waitFor();
    // Video holds the sound until a video is open.
    ffmpeg("-f", "lavfi", "-i", "color=gray:s=320x180:d=6", "-c:v", "libx264", "-pix_fmt", "yuv420p", files + "/plain.mp4");
    await video.locator("#home").waitFor();
    if (shots) await video.screenshot({ path: shots + "/video-waiting.png" });
    await video.locator("#chooser").setInputFiles(files + "/plain.mp4");
    await video.locator("#editor").waitFor(); await idle(video);
    await video.getByText("theme tune").first().waitFor();
    if (shots) { await video.waitForTimeout(500); await video.screenshot({ path: shots + "/video-with-sound.png" }); }
    assert.deepEqual([...page.errors, ...problems], []);
    ok("the sound lands in Video's own editor");
  },
  async "phone and dark"(browser, ok) {
    for (const [name, options] of [["phone", { ...devices["Pixel 7"] }], ["dark", { theme: "dark" }]]) {
      const { page } = await newPage(browser, options);
      if (shots) await page.screenshot({ path: shots + "/" + name + "-home.png" });
      await open(page, sample("a song.wav", tone(300) + "*(0.6+0.4*sin(t*5))", { seconds: 8 }), sample("a voice.wav", "0.5*sin(2*PI*700*t)*sin(t*9)*lt(mod(t,3),2)", { seconds: 5 }));
      if (shots) await page.screenshot({ path: shots + "/" + name + "-editor.png" });
      const wide = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
      assert.ok(wide[0] <= wide[1], "nothing sticks out sideways: " + wide);
      assert.ok((await page.locator("#timeline").boundingBox()).height > 180, "the tracks have room");
      await page.locator("#save > summary").click();
      const menu = await page.locator(".save-menu").boundingBox();
      assert.ok(menu.x >= 0 && menu.x + menu.width <= wide[1]);
      assert.deepEqual(page.errors, []);
      ok(name + " layout fits");
    }
  }
};

const wanted = process.argv[2] || "", browser = await chromium.launch({ args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required"] });
let failed = 0;
// Each test has its own browser window, so they run side by side. Recording goes by the clock, so it goes alone.
const runOne = async ([name, test]) => {
  const lines = [];
  try { await test(browser, text => lines.push("  ✓ " + text)); } catch (error) { failed++; if (shots) for (const [at, page] of browser.contexts().flatMap(context => context.pages()).entries()) await page.screenshot({ path: shots + "/failed" + at + ".png" }).catch(() => {}); lines.push("  ✗ " + (error.stack || error)); }
  console.log([name, ...lines].join("\n"));
};
const list = Object.entries(tests).filter(([name]) => name.includes(wanted)), alone = ([name]) => name === "recording";
await Promise.all(list.filter(one => !alone(one)).map(runOne));
for (const one of list.filter(alone)) await runOne(one);
await browser.close();
if (failed) { console.log(failed + " failed"); process.exit(1); }
console.log("Passed: Audio studio.");
