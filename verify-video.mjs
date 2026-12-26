// Trims, joins, captions, records and saves videos in a real browser, with a stand-in for sign-in and Google
// Drive, then measures the finished files. Run node verify-video.mjs from the repository, with Playwright and ffmpeg.
import { createRequire } from "node:module";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, copyFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
import { mockSignIn } from "./auth/mock.mjs";
import * as time from "./video-pages/timeline.js";

const { chromium, devices } = createRequire(import.meta.url)("playwright");
const folder = fileURLToPath(new URL("video-pages/", import.meta.url)), files = mkdtempSync(tmpdir() + "/cm-video-");
const types = { html: "text/html", js: "text/javascript", mjs: "text/javascript", css: "text/css" };
const shots = process.env.SHOTS;
if (shots) mkdirSync(shots, { recursive: true });

// ---- Videos to try, and measuring what was made ----

const ffmpeg = (...args) => execFileSync("ffmpeg", ["-v", "error", "-y", ...args], { maxBuffer: 1 << 28 });
// Gets brighter by 18 steps a second, and beeps for a tenth of a second at each whole second, so any moment can be recognized.
function sample(name, { seconds = 10, size = "640x360", rate = 44100, fps = 30, sound = true, codec = ["-c:v", "libx264", "-pix_fmt", "yuv420p", "-g", "60"], extra = [] } = {}) {
  ffmpeg("-f", "lavfi", "-i", "color=gray:s=" + size + ":r=" + fps + ":d=" + seconds + ",geq=lum='30+18*T':cb=128:cr=128",
    ...sound ? ["-f", "lavfi", "-i", "aevalsrc='0.5*sin(2*PI*1000*t)*lt(mod(t,1),0.1)':s=" + rate + ":d=" + seconds] : [], ...codec, ...extra, files + "/" + name);
  return files + "/" + name;
}
// The moment in a sample that has this gray. Video keeps gray in a narrower range than pictures do.
const timeOf = gray => (gray - 16.3) / 20.96;
function measure(path) {
  const info = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_streams", "-show_format", "-of", "json", path])), video = info.streams.find(stream => stream.codec_type === "video"), audio = info.streams.find(stream => stream.codec_type === "audio");
  const [width, height] = [video.width, video.height];
  // One gray value for the middle of the picture, 30 times a second.
  const gray = [...ffmpeg("-i", path, "-vf", "fps=30,crop=iw/4:ih/8:iw*3/8:ih*7/16,scale=1:1:flags=area,format=gray", "-f", "rawvideo", "-")];
  const beeps = [];
  if (audio) {
    const raw = ffmpeg("-i", path, "-vn", "-ac", "1", "-ar", "8000", "-f", "f32le", "-"), loud = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
    let quiet = 1e9;
    loud.forEach((value, at) => { if (Math.abs(value) > .15) { if (quiet > 400) beeps.push(at / 8000); quiet = 0; } else quiet++; });
  }
  return { width, height, video: video.codec_name, audio: audio?.codec_name, seconds: Number(info.format.duration), at: moment => timeOf(gray[Math.round(moment * 30)]), beeps };
}
const near = (value, wanted, by, what) => assert.ok(Math.abs(value - wanted) <= by, what + ": " + value + " should be about " + wanted);
function nearAll(values, wanted, by, what) { assert.equal(values.length, wanted.length, what + ": " + values.map(value => value.toFixed(2)) + " should be " + wanted); values.forEach((value, at) => near(value, wanted[at], by, what)); }
function region(path, moment, crop) {
  const raw = ffmpeg("-i", path, "-frames:v", "1", "-vf", "fps=30,trim=start=" + moment + ",crop=" + crop + ",format=gray", "-f", "rawvideo", "-");
  return { darkest: Math.min(...raw), brightest: Math.max(...raw) };
}

// How loud a tone is around a moment, and how high it is.
function wave(path, moment, long = .2, filter = "anull") {
  const raw = ffmpeg("-i", path, "-vn", "-af", filter + ",pan=mono|c0=c0", "-ar", "48000", "-ss", String(moment), "-t", String(long), "-f", "f32le", "-");
  return new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
}
const volume = (path, moment, filter) => { const sound = wave(path, moment, .2, filter); return Math.sqrt(sound.reduce((sum, value) => sum + value * value, 0) / sound.length * 2); };
const pitch = (path, moment, long) => { const sound = wave(path, moment, long); let turns = 0; for (let at = 1; at < sound.length; at++) if (sound[at - 1] < 0 && sound[at] >= 0) turns++; return turns / long; };
function colorAt(path, moment, x, y) {
  const [r, g, b] = ffmpeg("-i", path, "-frames:v", "1", "-vf", "fps=30,trim=start=" + moment + ",crop=8:8:(iw-8)*" + x + ":(ih-8)*" + y + ",scale=1:1:flags=area,format=rgb24", "-f", "rawvideo", "-"), most = Math.max(r, g, b);
  return most < 40 ? "black" : most - Math.min(r, g, b) < 25 ? "gray" : most === r ? "red" : most === g ? "green" : "blue";
}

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
async function newPage(browser, { theme = "light", change = text => text, ...options } = {}) {
  const context = await browser.newContext({ viewport: { width: 1360, height: 860 }, acceptDownloads: true, ...options });
  await mockSignIn(context, "video");
  const apps = Object.fromEntries(["cal", "checklist", "messaging", "document", "presentation", "pdf", "video"].map(app => [app, true]));
  await context.route("https://script.google.com/**", route => route.fulfill({ json: { email: "test@example.com", theme, appAccess: apps, layout: {}, banners: [], popups: [], requests: [] } }));
  await context.route("https://video.charlesmaus.com/**", route => {
    const name = new URL(route.request().url()).pathname.slice(1) || "index.html";
    return existsSync(folder + name) ? route.fulfill({ body: name === "engine.js" ? change(readFileSync(folder + name, "utf8")) : readFileSync(folder + name), contentType: types[name.split(".").pop()] || "application/octet-stream" }) : route.fulfill({ status: 404 });
  });
  const drive = await mockDrive(context), page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.errors = [];
  page.on("pageerror", error => page.errors.push(error.stack));
  page.on("console", message => { if (message.type() === "error" && !/status of 404/.test(message.text())) page.errors.push(message.text()); });
  await page.goto("https://video.charlesmaus.com/");
  await page.locator("#home").waitFor();
  return { context, page, drive };
}
const idle = page => page.waitForFunction(() => !document.documentElement.hasAttribute("data-busy"), null, { timeout: 120000 });
async function open(page, ...paths) {
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.locator("#starts button", { hasText: "Open a video" }).click()]);
  await chooser.setFiles(paths);
  await page.locator("#editor").waitFor();
  await idle(page);
}
async function addVideo(page, path) {
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), tool(page, "add")]);
  await chooser.setFiles(path);
  await page.waitForTimeout(100);
  await idle(page);
}
let made = 0;
async function save(page, size) {
  await page.locator("#save > summary").click();
  if (size) await page.locator("#size").selectOption(size);
  const [saved] = await Promise.all([page.waitForEvent("download", { timeout: 120000 }), page.locator("#download").click()]);
  const path = files + "/made" + (++made) + "." + saved.suggestedFilename().split(".").pop();
  copyFileSync(await saved.path(), path);
  await idle(page);
  return { path, name: saved.suggestedFilename(), ...measure(path) };
}
const tool = (page, name) => page.locator('#tools [data-tool="' + name + '"]').click();
// Clicks this moment on the ruler above the clips.
async function go(page, moment) {
  const all = await page.locator("#ruler").evaluate(node => Number(node.ariaValueMax)), box = await page.locator("#ruler").boundingBox();
  await page.mouse.click(box.x + 14 + (box.width - 28) * moment / all, box.y + 6);
}
// The gray in the middle of the picture on the page.
const brightness = page => page.evaluate(() => { const canvas = document.getElementById("picture"); return canvas.getContext("2d").getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data[0]; });
const settle = page => page.waitForTimeout(350);
const tab = (page, name) => page.locator("#tab-" + name).click();
const addText = async (page, text) => { await tab(page, "caption"); await page.locator("#add-caption").click(); await page.keyboard.type(text); };
const pick = (page, name, value) => page.locator('#panel [data-part="' + name + '"]').first().selectOption(value);
const slide = (page, name, value) => page.locator('#panel [data-part="' + name + '"]').first().fill(String(value));
async function addFile(page, name, path) {
  await tab(page, name);
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.locator("#add-" + name).click()]);
  await chooser.setFiles(path);
  await page.waitForTimeout(100);
  await idle(page);
}

const tests = {
  "times and captions"(_, ok) {
    const source = { duration: 10 }, clip = (id, start, end) => ({ id, source, start, end });
    const caption = { id: "c", text: "Hi" }, spans = clips => time.shown(clips, [caption]).map(({ start, end }) => [start, end].map(value => Number(value.toFixed(3))));
    let clips = [clip("a", 0, 10)];
    time.setTimes(clips, caption, 6, 8);
    assert.deepEqual(spans(clips), [[6, 8]]);
    assert.deepEqual(spans([clip("a", 2, 10)]), [[4, 6]], "trimming earlier moves it along");
    assert.deepEqual(spans([clip("a", 7, 10)]), [[0, 1]], "trimming into it shortens it");
    assert.deepEqual(spans([clip("a", 0, 7)]), [[6, 7]]);
    assert.deepEqual(spans([clip("a", 0, 5)]), [], "a caption that was cut out doesn't show");
    assert.ok(time.split(clips, [caption], 7, "b"));
    assert.deepEqual(spans(clips), [[6, 8]], "splitting inside a caption changes nothing");
    assert.deepEqual(spans([clips[0]]), [[6, 7]]);
    clips = [clip("a", 0, 4), clip("b", 5, 10)];
    time.setTimes(clips, caption, 3, 6);
    assert.deepEqual(spans(clips), [[3, 6]], "a caption may be put across a cut");
    clips = [clip("a", 0, 10)];
    time.setTimes(clips, caption, 7, 8);
    time.split(clips, [caption], 6, "b");
    assert.deepEqual(spans([clips[1], clips[0]]), [[1, 2]], "it moves with its clip");
    assert.equal(time.split(clips, [caption], 6.02, "x"), false);
    assert.deepEqual(["75", "1:15.5", "1:00:01", "0:07,5", "x", "1:"].map(time.readClock), [75, 75.5, 3601, 7.5, null, null]);
    assert.deepEqual([time.clock(59.96), time.clock(3725.5), time.clock(9.9, false)], ["1:00.0", "1:02:05.5", "0:09"]);
    assert.equal(time.subtitles([{ caption: { text: "One\n\nTwo" }, start: 3661.5, end: 3662 }]), "1\n01:01:01,500 --> 01:01:02,000\nOne\nTwo\n");
    ok("captions stay with their moment through trims, splits and moves");
  },
  async "trimming and cutting"(browser, ok) {
    const { page } = await newPage(browser);
    await open(page, sample("a.mp4"));
    if (shots) { await page.waitForTimeout(800); await page.screenshot({ path: shots + "/opened.png" }); }
    // A part without the tag could be an old one that the browser kept
    const parts = await page.evaluate(() => performance.getEntriesByType("resource").map(({ name }) => new URL(name)).filter(({ pathname }) => /^\/[a-z-]+\.js$/.test(pathname) && !["/config.js"].includes(pathname)).map(({ pathname, search }) => pathname + search));
    assert.ok(parts.length > 12 && parts.every(name => name.includes("?v=")), "every part has a tag: " + parts);
    // Trim both ends by dragging
    await page.locator(".clip-face").click();
    const strip = await page.locator(".clip").boundingBox(), perSecond = strip.width / 10;
    for (const [side, by] of [["end", -2], ["start", 1.5]]) {
      const box = await page.locator(".handle." + side).boundingBox(), x = box.x + box.width / 2, y = box.y + 30;
      const each = (await page.locator(".clip").boundingBox()).width / (side === "end" ? 10 : 8);
      await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + by * each, y, { steps: 6 });
      if (side === "end") { await page.waitForTimeout(300); near(timeOf(await brightness(page)), 8, .6, "the picture follows the handle"); }
      await page.mouse.up();
    }
    assert.ok(perSecond > 50);
    assert.match(await page.locator("#clock").textContent(), /\/ 0:06\.5/);
    // Take out the middle: what was 4 to 6
    await go(page, 2.5); await tool(page, "split");
    await go(page, 4.5); await tool(page, "split");
    assert.equal(await page.locator(".clip").count(), 3);
    await page.locator(".clip-face").nth(1).click();
    await tool(page, "remove");
    assert.match(await page.locator("#clock").textContent(), /\/ 0:04\.5/);
    const result = await save(page);
    assert.deepEqual([result.name, result.video, result.audio, result.width, result.height], ["a.mp4", "h264", "aac", 640, 360]);
    near(result.seconds, 4.5, .08, "length");
    for (const [moment, was] of [[.2, 1.7], [2.3, 3.8], [2.7, 6.2], [4.3, 7.8]]) near(result.at(moment), was, .25, "picture at " + moment);
    // A handle can stop a hair after 8 seconds, where the next beep starts.
    nearAll(result.beeps.filter(at => at < 4.4), [.5, 1.5, 2.5, 3.5], .06, "beeps");
    ok("a trimmed video with its middle taken out has the right pictures and sound");
    for (let at = 0; at < 6; at++) if (await page.locator("#undo").isEnabled()) await page.locator("#undo").click();
    assert.match(await page.locator("#clock").textContent(), /\/ 0:10\.0/);
    ok("undo brings everything back");
    assert.deepEqual(page.errors, []);
  },
  async "joining, order and mute"(browser, ok) {
    const { page } = await newPage(browser);
    await open(page, sample("one.mp4", { seconds: 3 }));
    await addVideo(page, sample("two.webm", { seconds: 4, size: "360x640", rate: 48000, codec: ["-c:v", "libvpx-vp9", "-deadline", "realtime", "-cpu-used", "8", "-c:a", "libopus"] }));
    await page.locator(".notice", { hasText: "different shapes" }).waitFor();
    assert.match(await page.locator("#clock").textContent(), /\/ 0:07\.0/);
    // The added clip is chosen. Put it first, then turn off the other one's sound.
    await tool(page, "earlier");
    await page.locator(".clip-face").nth(1).click();
    await tool(page, "mute");
    let result = await save(page);
    assert.deepEqual([result.width, result.height], [360, 640]);
    near(result.seconds, 7, .08, "length");
    near(result.at(3), 3, .25, "first clip"); near(result.at(5), 1, .25, "second clip");
    nearAll(result.beeps, [0, 1, 2, 3], .06, "only the first clip beeps");
    await page.locator("#undo").click(); await page.locator("#undo").click();
    result = await save(page);
    assert.deepEqual([result.width, result.height], [640, 360]);
    nearAll(result.beeps, [0, 1, 2, 3, 4, 5, 6], .06, "beeps");
    assert.ok(region(result.path, 5, "100:360:0:0").brightest < 24, "black bars beside the tall video");
    ok("two videos of different kinds, shapes and sound rates join in any order");
    // Playing crosses from one to the other
    await go(page, 2.4);
    await page.locator("#play").click();
    await page.waitForFunction(() => Number(document.getElementById("ruler").ariaValueNow) > 4, null, { timeout: 8000 });
    near(timeOf(await brightness(page)), 1.6, 1.3, "the second video is playing");
    await page.waitForFunction(() => document.getElementById("play").ariaLabel === "Play", null, { timeout: 9000 });
    assert.match(await page.locator("#clock").textContent(), /0:07\.0 \/ 0:07\.0/);
    ok("playing goes from clip to clip and stops at the end");
    assert.deepEqual(page.errors, []);
  },
  async "captions"(browser, ok) {
    const { page } = await newPage(browser);
    await open(page, sample("talk.mp4", { sound: false, size: "1280x720" }));
    await go(page, 2);
    await addText(page, "Hello there, this is a caption");
    await go(page, 6);
    await addText(page, "Second one");
    await page.locator('.picked [data-part="place"]').selectOption("top");
    await page.locator('.picked [data-part="look"]').selectOption("yellow");
    await page.locator('.picked [data-part="End"]').fill("0:07");
    await page.keyboard.press("Tab");
    assert.equal(await page.locator('.picked [data-part="End"]').inputValue(), "0:07.0");
    if (shots) { await page.waitForTimeout(500); await page.screenshot({ path: shots + "/captions.png" }); }
    // Remove the first second, so both captions move
    await go(page, 1); await tool(page, "start");
    const result = await save(page);
    assert.equal(result.audio, undefined);
    near(result.seconds, 9, .08, "length");
    const low = "600:90:340:620", high = "600:80:340:20", white = spot => spot.brightest - spot.darkest > 80;
    for (const [moment, bottom, top] of [[.8, false, false], [1.15, true, false], [3.85, true, false], [4.2, false, false], [5.2, false, true], [5.85, false, true], [6.2, false, false]]) {
      assert.deepEqual([white(region(result.path, moment, low)), white(region(result.path, moment, high))], [bottom, top], "captions at " + moment);
    }
    ok("captions show at the right times and places in the finished video");
    await page.locator("#save > summary").click();
    const [srt] = await Promise.all([page.waitForEvent("download"), page.locator("#save-captions").click()]);
    assert.match(readFileSync(await srt.path(), "utf8"), /^1\n00:00:0[01],\d{3} --> 00:00:0[34],\d{3}\nHello there, this is a caption\n\n2\n/);
    ok("captions download on their own");
    // Closed without the last change saved, it waits on the start page.
    await tab(page, "caption");
    await page.locator('[data-part="line"]').first().click();
    await page.locator(".picked textarea").fill("Changed");
    await page.locator("#back").click();
    await page.locator(".file", { hasText: "Not finished" }).click();
    await page.locator("#editor").waitFor(); await idle(page);
    assert.equal(await page.locator(".clip").count(), 1);
    await tab(page, "caption");
    await page.locator(".caption-line", { hasText: "Changed" }).waitFor();
    ok("unfinished work is there after closing");
    assert.deepEqual(page.errors, []);
  },
  async "frames that last long, and turned videos"(browser, ok) {
    const { page } = await newPage(browser);
    // One picture a second, like a screen where little moves
    await open(page, sample("still.mp4", { seconds: 6, fps: 1, sound: false }));
    await go(page, 2.5);
    await addText(page, "Between frames");
    const result = await save(page), low = "300:46:170:310";
    assert.ok(region(result.path, 2.2, low).brightest < 200 && region(result.path, 2.7, low).brightest > 200, "a caption can start while a frame is showing");
    near(result.seconds, 6, .08, "length");
    ok("captions start on time over a still picture");
    ffmpeg("-display_rotation", "90", "-i", sample("flat.mp4", { seconds: 2 }), "-c", "copy", files + "/turned.mp4");
    await page.locator("#back").click();
    await open(page, files + "/turned.mp4");
    const turned = await save(page);
    assert.deepEqual([turned.width, turned.height], [360, 640]);
    ok("a video filmed upright stays upright");
    await page.locator("#back").click();
    await open(page, sample("big.mp4", { seconds: 2, size: "1920x1080" }));
    const smaller = await save(page, "720");
    assert.deepEqual([smaller.width, smaller.height], [1280, 720]);
    ok("a smaller size can be chosen");
    assert.deepEqual(page.errors, []);
  },
  async "recording the screen"(browser, ok) {
    const { page, context } = await newPage(browser, { permissions: ["microphone"] });
    const record = async () => {
      await page.locator("#starts button", { hasText: "Record your screen" }).click();
      await page.locator("#record-computer").check();
      if (shots) await page.screenshot({ path: shots + "/record.png" });
      await page.locator("#record-dialog [type=submit]").click();
      await page.locator("#recording-dialog").waitFor();
    };
    await record();
    await page.waitForTimeout(2500);
    await page.locator("#recording-pause").click();
    assert.equal(await page.locator("#recording-state").textContent(), "Paused");
    if (shots) await page.screenshot({ path: shots + "/recording.png" });
    await page.waitForTimeout(1500);
    await page.locator("#recording-pause").click();
    await page.waitForTimeout(1500);
    await page.locator("#recording-stop").click();
    await page.locator("#editor").waitFor(); await idle(page);
    const length = await page.locator("#ruler").evaluate(node => Number(node.ariaValueMax));
    near(length, 4, .9, "the pause is left out");
    await go(page, length / 2);
    await page.waitForFunction(() => [...document.querySelectorAll("#media video")].some(video => video.currentTime > 1), null, { timeout: 5000 });
    const result = await save(page);
    assert.deepEqual([result.video, result.audio], ["h264", "aac"]);
    near(result.seconds, length, .2, "length");
    assert.ok(result.beeps.length > 1, "it has sound");
    ok("a recording with sound opens in the editor and saves as MP4");
    await page.locator("#back").click();
    await page.locator("#home").waitFor();
    await record();
    await page.waitForTimeout(7000);
    // The tab goes away in the middle
    await page.close({ runBeforeUnload: false });
    const again = await context.newPage();
    await again.goto("https://video.charlesmaus.com/");
    await again.locator(".file", { hasText: "cut off" }).click();
    await again.locator("#editor").waitFor(); await idle(again);
    near(await again.locator("#ruler").evaluate(node => Number(node.ariaValueMax)), 6, 1.6, "what was recorded is kept");
    await again.waitForTimeout(1500);
    await again.locator("#back").click();
    await again.locator(".file", { hasText: "Not finished" }).waitFor();
    assert.equal(await again.locator(".file", { hasText: "cut off" }).count(), 0);
    ok("a recording cut off by a closed tab can be opened");
    assert.deepEqual(page.errors, []);
  },
  async "Google Drive, cancelling and wrong files"(browser, ok) {
    const { page, drive } = await newPage(browser);
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.locator("#starts button", { hasText: "Open a video" }).click()]);
    await chooser.setFiles({ name: "notes.mp4", mimeType: "video/mp4", buffer: Buffer.from("not a video") });
    await page.locator("#home-status", { hasText: "couldn’t be opened" }).waitFor();
    drive.saved.set("picked", { id: "picked", name: "From Drive.mp4", mimeType: "video/mp4", body: readFileSync(sample("drive.mp4", { seconds: 2 })), modifiedTime: new Date().toISOString() });
    await page.locator("#starts button", { hasText: "Google Drive" }).click();
    await page.locator("#editor").waitFor(); await idle(page);
    assert.equal(await page.locator("#title").inputValue(), "From Drive");
    await page.locator("#save > summary").click();
    await page.locator("#save-drive").click();
    await page.locator("#editor-status", { hasText: "Saved “From Drive.mp4” to Google Drive" }).waitFor({ timeout: 60000 });
    assert.equal(drive.saved.size, 2, "the original is still there");
    ok("a video opens from Google Drive and saves there as a new file");
    await page.locator("#back").click();
    await open(page, sample("long.mp4", { seconds: 60, size: "1920x1080" }));
    await page.locator("#save > summary").click();
    await page.locator("#download").click();
    await page.waitForFunction(() => document.getElementById("making-bar").value > .02, null, { timeout: 30000 });
    if (shots) await page.screenshot({ path: shots + "/making.png" });
    await page.locator("#making-cancel").click();
    await idle(page);
    assert.equal(await page.locator("#making-dialog").isVisible(), false);
    assert.equal(await page.locator("#editor-status").isVisible(), false);
    await go(page, 1); await tool(page, "end");
    near((await save(page)).seconds, 1, .15, "a video can be made after cancelling");
    ok("making a video can be cancelled");
    assert.deepEqual(page.errors, []);
  },
  async "long videos and browsers without MP4"(browser, ok) {
    // Treats every video as too long for memory
    const long = await newPage(browser, { change: text => text.replace("bytes > 150e6", "bytes > 0") });
    await open(long.page, sample("disk.mp4", { seconds: 5, size: "1920x1080" }));
    const result = await save(long.page);
    near(result.seconds, 5, .08, "length");
    nearAll(result.beeps, [0, 1, 2, 3, 4], .06, "beeps");
    ok("long videos are written to disk instead of memory");
    const other = await newPage(browser, { change: text => text.replace('["avc", "mp4"], ', "") });
    await open(other.page, files + "/disk.mp4");
    const webm = await save(other.page);
    assert.deepEqual([webm.name, webm.video, webm.audio], ["disk.webm", "vp9", "opus"]);
    nearAll(webm.beeps, [0, 1, 2, 3, 4], .06, "beeps");
    await other.page.locator("#editor-status", { hasText: "For an MP4" }).waitFor();
    ok("a browser that can't make MP4 makes WebM and says so");
    assert.deepEqual([...long.page.errors, ...other.page.errors], []);
  },
  async "speed, volume, fades and changes between clips"(browser, ok) {
    const { page } = await newPage(browser);
    await open(page, sample("fast.mp4", { seconds: 8 }));
    await pick(page, "speed", "2");
    assert.match(await page.locator("#clock").textContent(), /\/ 0:04\.0/);
    let result = await save(page);
    near(result.seconds, 4, .08, "length");
    for (const moment of [.5, 2, 3.5]) near(result.at(moment), moment * 2, .3, "picture at double speed");
    nearAll(result.beeps, [0, .5, 1, 1.5, 2, 2.5, 3, 3.5], .07, "beeps at double speed");
    await pick(page, "speed", "0.5");
    result = await save(page);
    near(result.seconds, 16, .1, "slow length"); near(result.at(10), 5, .3, "slow picture");
    ffmpeg("-f", "lavfi", "-i", "color=gray:s=320x180:r=30:d=4", "-f", "lavfi", "-i", "aevalsrc='0.4*sin(2*PI*440*t)':s=44100:d=4", "-pix_fmt", "yuv420p", files + "/tone.mp4");
    await page.locator("#back").click();
    await open(page, files + "/tone.mp4");
    await pick(page, "speed", "1.5");
    result = await save(page);
    near(pitch(result.path, 1, .5), 440, 3, "the pitch stays the same"); near(volume(result.path, 1), .4, .03, "it stays as loud");
    await page.locator("#back").click();
    await open(page, files + "/fast.mp4");
    ok("clips play faster and slower, with the same pitch");
    await slide(page, "volume", .5);
    await pick(page, "fadeIn", "4");
    result = await save(page);
    // Each beep fills half of what is measured.
    near(volume(result.path, 6), .177, .02, "half as loud"); near(volume(result.path, 1), .046, .02, "fading in");
    ok("volume and fades");
    await go(page, 4); await tool(page, "split");
    await pick(page, "enter", "fade");
    await settle(page);
    assert.match(await page.locator("#clock").textContent(), /\/ 0:07\.0/);
    result = await save(page);
    near(result.seconds, 7, .08, "length"); near(result.at(2), 2, .25, "before"); near(result.at(3.5), 4, .4, "half of each"); near(result.at(5), 6, .25, "after");
    for (const kind of ["black", "white", "slide", "cover", "wipe", "circle", "zoom"]) { await pick(page, "enter", kind); await go(page, 3.5); await settle(page); }
    ok("one clip fades into the next");
    await go(page, 2.6); await page.locator("#play").click();
    await page.waitForFunction(() => Number(document.getElementById("ruler").ariaValueNow) > 5, null, { timeout: 8000 });
    await page.locator("#play").click();
    await settle(page);
    near(timeOf(await brightness(page)), await page.locator("#ruler").evaluate(node => Number(node.ariaValueNow)) + 1, .4, "playing through it stays on time");
    ok("playing goes through a change");
    assert.deepEqual(page.errors, []);
  },
  async "colors, zoom, turning and shapes"(browser, ok) {
    const { page } = await newPage(browser);
    ffmpeg("-f", "lavfi", "-i", "color=red:s=320x360:d=2:r=30", "-f", "lavfi", "-i", "color=blue:s=320x360:d=2:r=30", "-filter_complex", "hstack", "-c:v", "libx264", "-pix_fmt", "yuv420p", files + "/sides.mp4");
    await open(page, files + "/sides.mp4");
    const seen = async spots => { const { path } = await save(page); return spots.map(([x, y]) => colorAt(path, 1, x, y)); };
    assert.deepEqual(await seen([[.1, .5], [.9, .5]]), ["red", "blue"]);
    await page.locator('#panel [data-part="flip"]').click();
    assert.deepEqual(await seen([[.1, .5], [.9, .5]]), ["blue", "red"]);
    await page.locator('#panel [data-part="turn"]').click();
    let made = await save(page);
    assert.deepEqual([made.width, made.height], [360, 640]);
    ok("clips flip and turn");
    await page.locator('#panel [data-part="reset"]').click();
    await slide(page, "zoom", 2);
    await settle(page);
    // Pull the picture to the right, so that only its left side shows
    const box = await page.locator("#screen").boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down(); await page.mouse.move(box.x + box.width * 1.1, box.y + box.height / 2, { steps: 5 }); await page.mouse.up();
    assert.deepEqual(await seen([[.1, .5], [.9, .5]]), ["red", "red"]);
    ok("zoomed clips move by dragging the picture");
    await page.locator('#panel [data-part="reset"]').click();
    await page.locator('#panel [data-part="group-colors"]').click();
    await page.locator('#panel [data-part="chip-gray"]').click();
    assert.ok((await seen([[.1, .5], [.9, .5]])).every(color => ["gray", "black"].includes(color)));
    await page.locator('#panel [data-part="chip-none"]').click();
    ok("color looks");
    await tab(page, "frame");
    await page.locator('#panel [data-part="chip-9:16"]').click();
    made = await save(page);
    assert.deepEqual([made.width, made.height], [360, 640]);
    assert.equal(colorAt(made.path, 1, .1, .05), "black");
    await page.locator('#panel [data-part="chip-blur"]').click();
    if (shots) { await settle(page); await page.screenshot({ path: shots + "/tall.png" }); }
    assert.deepEqual((await seen([[.05, .05], [.95, .95]])), ["red", "blue"]);
    await page.locator('#panel [data-part="fill-all"]').click();
    assert.deepEqual((await seen([[.05, .05], [.95, .95]])), ["red", "blue"]);
    ok("tall videos with a blurred background, or filled");
    assert.deepEqual(page.errors, []);
  },
  async "photos, overlays, green screen and hiding things"(browser, ok) {
    const { page } = await newPage(browser);
    ffmpeg("-f", "lavfi", "-i", "color=blue:s=800x450", "-frames:v", "1", files + "/blue.png");
    ffmpeg("-f", "lavfi", "-i", "color=0x00ff00:s=200x200", "-vf", "drawbox=x=60:y=60:w=80:h=80:color=red:t=fill", "-frames:v", "1", files + "/green.png");
    ffmpeg("-f", "lavfi", "-i", "color=red:s=320x180:r=30:d=3", "-pix_fmt", "yuv420p", files + "/little.mp4");
    await open(page, files + "/blue.png");
    assert.match(await page.locator("#clock").textContent(), /\/ 0:04\.0/);
    await page.locator('#panel [data-part="long"]').fill("0:06"); await page.keyboard.press("Tab");
    await addFile(page, "layer", files + "/green.png");
    let made = await save(page);
    near(made.seconds, 6, .08, "length");
    assert.deepEqual([[.5, .5], [.35, .5], [.1, .1]].map(([x, y]) => colorAt(made.path, 1, x, y)), ["red", "green", "blue"]);
    await page.locator('#panel [data-part="group-green"]').click();
    await page.locator('#panel [data-part="key"]').check();
    await page.locator('#panel [data-part="key-corner"]').click();
    if (shots) { await settle(page); await page.screenshot({ path: shots + "/overlay.png" }); }
    made = await save(page);
    assert.deepEqual([[.5, .5], [.35, .5]].map(([x, y]) => colorAt(made.path, 1, x, y)), ["red", "blue"]);
    ok("photos become clips, and a green background can be taken out");
    // Drag it to the top left, and make it smaller by its corner
    const box = await page.locator("#screen").boundingBox(), at = (x, y) => [box.x + box.width * x, box.y + box.height * y];
    await page.mouse.move(...at(.5, .5)); await page.mouse.down(); await page.mouse.move(...at(.25, .3), { steps: 5 }); await page.mouse.up();
    made = await save(page);
    assert.deepEqual([[.25, .3], [.5, .5]].map(([x, y]) => colorAt(made.path, 1, x, y)), ["red", "blue"]);
    const hold = await page.locator("#corner").boundingBox(), wide = (await page.locator("#hold").boundingBox()).width;
    await page.mouse.move(hold.x + 11, hold.y + 11); await page.mouse.down(); await page.mouse.move(hold.x - 40, hold.y - 40, { steps: 4 }); await page.mouse.up();
    assert.ok((await page.locator("#hold").boundingBox()).width < wide - 60, "the corner changes its size");
    ok("overlays are placed by dragging them on the picture");
    await addFile(page, "layer", files + "/little.mp4");
    await pick(page, "place", "1 1");
    for (const kind of ["box", "arrow", "spot"]) await page.locator("#add-" + kind).click();
    await page.locator('#panel [data-part="remove"]').first().waitFor();
    made = await save(page);
    assert.equal(colorAt(made.path, 1, .8, .8), "red");
    assert.equal(colorAt(made.path, 4, .8, .8), "blue", "a short video on top ends");
    ok("a video plays in a corner");
    await page.locator("#back").click();
    // Fine stripes under a blur can't be told apart any more
    ffmpeg("-f", "lavfi", "-i", "color=white:s=640x360:d=1:r=30", "-vf", "geq=lum='if(mod(floor(X/4),2),235,16)':cb=128:cr=128", "-pix_fmt", "yuv420p", files + "/stripes.mp4");
    await open(page, files + "/stripes.mp4");
    await tab(page, "layer"); await page.locator("#add-blur").click();
    made = await save(page);
    const under = region(made.path, .5, "120:60:260:150"), beside = region(made.path, .5, "60:60:20:150");
    assert.ok(under.brightest - under.darkest < 50 && beside.brightest - beside.darkest > 150, "blurred " + JSON.stringify([under, beside]));
    ok("private things are blurred");
    assert.deepEqual(page.errors, []);
  },
  async "music, quiet gaps, freezing and copies"(browser, ok) {
    const { page } = await newPage(browser);
    // Someone "talks" from 2 to 4 and from 7 to 8
    ffmpeg("-f", "lavfi", "-i", "color=gray:s=640x360:r=30:d=10,geq=lum='30+18*T':cb=128:cr=128", "-f", "lavfi", "-i", "aevalsrc='0.5*sin(2*PI*1000*t)*(between(t,2,4)+between(t,7,8))':s=48000:d=10", "-pix_fmt", "yuv420p", files + "/talking.mp4");
    ffmpeg("-f", "lavfi", "-i", "aevalsrc='0.3*sin(2*PI*300*t)':s=44100:d=3", files + "/tune.mp3");
    await open(page, files + "/talking.mp4");
    await addFile(page, "sound", files + "/tune.mp3");
    await page.locator('#panel [data-part="loop"]').check();
    await page.locator('#panel [data-part="duck"]').check();
    if (shots) { await page.waitForTimeout(1200); await page.screenshot({ path: shots + "/sound.png" }); }
    let made = await save(page);
    near(volume(made.path, .8), .3, .05, "music alone"); near(volume(made.path, 9.4), .3, .05, "it repeats"); near(volume(made.path, 3, "lowpass=f=450,lowpass=f=450"), .07, .035, "quieter while someone talks");
    ok("music repeats and makes room for voices");
    await page.locator("#save > summary").click();
    const [sound] = await Promise.all([page.waitForEvent("download", { timeout: 60000 }), page.locator("#save-sound").click()]);
    assert.match(sound.suggestedFilename(), /\.m4a$/); await idle(page);
    ok("only the sound can be saved");
    await page.locator('#panel [data-part="remove"]').first().click();
    await page.locator(".clip-face").click();
    await page.locator('#panel [data-part="gaps"]').click();
    await page.locator("#editor-status", { hasText: "Took out" }).waitFor();
    made = await save(page);
    near(made.seconds, 3.6, .3, "only the talking is left"); near(made.at(.6), 2.45, .35, "picture"); near(made.at(3), 7.35, .5, "picture");
    ok("quiet gaps are cut out");
    await page.locator("#undo").click();
    await go(page, 5);
    await page.locator('#panel [data-part="freeze"]').click();
    await idle(page);
    assert.equal(await page.locator(".clip").count(), 3);
    made = await save(page);
    near(made.seconds, 12, .1, "length"); for (const [moment, was] of [[4, 4], [5.2, 5], [6.8, 5], [8, 6]]) near(made.at(moment), was, .3, "picture at " + moment);
    ok("a frame can be held");
    await page.locator(".clip-face").first().click();
    await tool(page, "copy");
    assert.equal(await page.locator(".clip").count(), 4);
    // Drag the last clip to the front
    const last = await page.locator(".clip").last().boundingBox(), first = await page.locator(".clip").first().boundingBox();
    await page.mouse.move(last.x + last.width / 2, last.y + 20); await page.mouse.down(); await page.mouse.move(first.x + 5, first.y + 20, { steps: 8 }); await page.mouse.up();
    await settle(page);
    near(timeOf(await brightness(page)), 5, .4, "the last clip is first now");
    ok("clips are copied, and put in order by dragging");
    assert.deepEqual(page.errors, []);
  },
  async "titles, caption files, project files and voices"(browser, ok) {
    const { page } = await newPage(browser, { permissions: ["microphone"] });
    await open(page, sample("project.mp4", { seconds: 6, sound: false, size: "1280x720" }));
    await tab(page, "caption");
    await page.locator("#add-title").click();
    await page.keyboard.type("My title");
    for (const motion of ["rise", "pop", "type", "fade"]) await pick(page, "motion", motion);
    const box = await page.locator("#screen").boundingBox();
    await go(page, 1); await settle(page);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down(); await page.mouse.move(box.x + box.width * .5, box.y + box.height * .2, { steps: 4 }); await page.mouse.up();
    assert.equal(await page.locator('#panel [data-part="place"]').inputValue(), "own");
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.locator("#open-captions").click()]);
    await chooser.setFiles({ name: "words.vtt", mimeType: "text/vtt", buffer: Buffer.from("WEBVTT\n\n00:01.000 --> 00:02.500\nFirst <b>words</b>\n\nx\n00:03.000 --> 00:04.000 align:start\nSecond") });
    await page.locator("#editor-status", { hasText: "Added 2 captions" }).waitFor();
    assert.equal(await page.locator(".bar.caption").count(), 3);
    if (shots) await page.screenshot({ path: shots + "/titles.png" });
    ok("titles move by dragging, and caption files open");
    await tab(page, "sound");
    await page.locator("#add-voice").click();
    await page.locator("#speaking").waitFor();
    await page.waitForTimeout(2500);
    await page.locator("#speaking-stop").click();
    await page.locator(".bar.sound").waitFor();
    const before = await save(page);
    assert.ok(before.beeps.length > 0, "the voice is heard");
    ok("a voice is recorded over the video");
    await page.locator("#save > summary").click();
    const [file] = await Promise.all([page.waitForEvent("download"), page.locator("#save-project").click()]);
    assert.equal(file.suggestedFilename(), "project.cmvideo");
    copyFileSync(await file.path(), files + "/project.cmvideo");
    const other = await newPage(browser);
    await open(other.page, files + "/project.cmvideo");
    assert.deepEqual(await Promise.all([".clip", ".bar.caption", ".bar.sound"].map(name => other.page.locator(name).count())), [1, 3, 1]);
    const after = await save(other.page);
    near(after.seconds, before.seconds, .05, "length"); assert.equal(after.beeps.length, before.beeps.length);
    ok("a project file opens on another computer and makes the same video");
    assert.deepEqual([...page.errors, ...other.page.errors], []);
  },
  async "the camera, and videos that stop playing or saving"(browser, ok) {
    const { page } = await newPage(browser, { permissions: ["microphone", "camera"] });
    await page.locator("#starts button", { hasText: "Record your screen" }).click();
    await page.locator("#record-camera").check();
    await page.locator("#record-dialog [type=submit]").click();
    await page.locator("#recording-dialog").waitFor();
    assert.ok(await page.locator("#face").isVisible());
    await page.waitForTimeout(2500);
    await page.locator("#recording-stop").click();
    await page.locator(".bar.layer").waitFor({ timeout: 20000 }); await idle(page); await settle(page);
    if (shots) await page.screenshot({ path: shots + "/camera.png" });
    assert.equal((await save(page)).video, "h264");
    ok("the camera is recorded beside the screen, in a corner");
    await page.locator("#back").click();
    await page.locator("#starts button", { hasText: "Record yourself" }).click();
    assert.equal(await page.locator("#record-camera").isVisible(), false);
    await page.locator("#record-dialog [type=submit]").click();
    await page.locator("#recording-dialog").waitFor();
    await page.waitForTimeout(1500);
    await page.locator("#recording-stop").click();
    await page.locator("#editor").waitFor(); await idle(page);
    ok("the camera records alone");
    // The first way of writing the video fails halfway
    const broken = await newPage(browser, { change: text => text.replace("compose(context, width, height, project, time, item => feeds.frame(item));\n      held", 'if (!window.brokeOnce && tick > 20) { window.brokeOnce = true; throw new Error("Encoder stopped"); }\n      compose(context, width, height, project, time, item => feeds.frame(item));\n      held') });
    await open(broken.page, sample("again.mp4", { seconds: 3 }));
    near((await save(broken.page)).seconds, 3, .08, "length");
    assert.ok(await broken.page.evaluate(() => window.brokeOnce));
    ok("saving tries another way when one fails");
    // The browser refuses to play it, but can read it
    await broken.page.evaluate(() => { const real = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "src"); let first = true; Object.defineProperty(HTMLMediaElement.prototype, "src", { ...real, set(value) { real.set.call(this, first ? "data:video/mp4,no" : value); first = false; } }); });
    await broken.page.locator("#back").click();
    await open(broken.page, files + "/again.mp4");
    await broken.page.waitForFunction(() => document.getElementById("editor-status").hidden && document.querySelector("#media video")?.readyState > 1, null, { timeout: 30000 });
    await go(broken.page, 2); await settle(broken.page);
    near(timeOf(await brightness(broken.page)), 2, .4, "the copy shows the right moment");
    ok("a video that won't play gets a copy that does");
    assert.deepEqual([...page.errors, ...broken.page.errors.filter(text => !/ERR_|Failed to load/.test(text))], []);
  },
  async "sounds from Audio studio"(browser, ok) {
    const { page, context } = await newPage(browser);
    ffmpeg("-f", "lavfi", "-i", "aevalsrc='0.3*sin(2*PI*300*t)':s=48000:d=2", files + "/studio.wav");
    await context.route("https://audio.charlesmaus.com/**", route => route.fulfill({ contentType: "text/html", body: "<button>Use in Video</button>" }));
    const studio = await context.newPage();
    await studio.goto("https://audio.charlesmaus.com/");
    await studio.evaluate(data => {
      const file = new Blob([Uint8Array.from(atob(data), letter => letter.charCodeAt())], { type: "audio/wav" });
      window.answers = [];
      addEventListener("message", ({ origin, source, data }) => { if (origin !== "https://video.charlesmaus.com") return; if (data.type === "cm-audio-ready") source.postMessage({ type: "cm-audio", id: "1", name: "My jingle", file }, origin); else answers.push(data); });
      document.querySelector("button").onclick = () => open("https://video.charlesmaus.com/?from=audio");
    }, readFileSync(files + "/studio.wav").toString("base64"));
    const [video] = await Promise.all([context.waitForEvent("page"), studio.locator("button").click()]);
    await video.locator("#home-status", { hasText: "“My jingle” is ready" }).waitFor();
    assert.deepEqual(await studio.evaluate(() => answers), [{ type: "cm-audio-done", id: "1" }]);
    assert.equal(new URL(video.url()).search, "");
    await open(video, sample("under.mp4", { seconds: 4, sound: false }));
    await video.locator(".bar.sound", { hasText: "My jingle" }).waitFor();
    near(volume((await save(video)).path, 1), .3, .05, "it is heard");
    ok("a sound made in Audio studio is added to the video");
    assert.deepEqual(page.errors, []);
  },
  async "hundreds of random changes"(browser, ok) {
    const { page } = await newPage(browser);
    ffmpeg("-f", "lavfi", "-i", "aevalsrc='0.3*sin(2*PI*300*t)':s=44100:d=3", files + "/random.mp3");
    ffmpeg("-f", "lavfi", "-i", "color=orange:s=300x200", "-frames:v", "1", files + "/random.png");
    await open(page, sample("r1.mp4", { seconds: 6 }), sample("r2.mp4", { seconds: 5, size: "360x640", fps: 25 }), files + "/random.png");
    await addFile(page, "sound", files + "/random.mp3");
    await addFile(page, "layer", files + "/random.png");
    const seed = Number(process.env.SEED) || 7;
    // Changes anything at random, and checks after each change that everything still fits together.
    const problem = await page.evaluate(async seed => {
      const { app } = await import("/ui.js"), time = await import("/timeline.js");
      const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }, any = list => list[Math.floor(random() * list.length)], tool = name => () => document.querySelector('[data-tool="' + name + '"]').click();
      const setAny = () => { const node = any([...document.querySelectorAll("#panel :is(select, input[type=checkbox], input[type=range])")]); if (!node) return; if (node.matches("select")) node.value = any([...node.options]).value; else if (node.type === "checkbox") node.checked = !node.checked; else { node.value = Number(node.min) + random() * (node.max - node.min); node.dispatchEvent(new Event("input")); } node.dispatchEvent(new Event("change")); };
      const moves = { seek: () => app.player.seek(random() * time.total(app.work.clips)), split: tool("split"), start: tool("start"), end: tool("end"), earlier: tool("earlier"), later: tool("later"), remove: tool("remove"), copy: tool("copy"), undo: () => document.getElementById("undo").click(), redo: () => document.getElementById("redo").click(),
        pick: () => { const kind = any(["clip", "caption", "layer", "sound"]), item = any(app.work[kind + "s"]); if (item) { if (kind === "clip") { app.picked = { clip: item.id }; app.refreshPicks("clip"); } else app.pick(kind, item); } }, mark: () => app.addMark(any(["blur", "box", "arrow", "spot"])), text: () => { app.addText(random() < .3); app.edit("text", () => { app.work.captions.at(-1).text = "Words " + seed; }); }, set: setAny, frame: () => { app.showTab("frame"); app.refresh(); any([...document.querySelectorAll('#panel [data-part^="chip-"]')]).click(); } };
      const names = [...Object.keys(moves), "set", "set", "set", "pick", "pick", "seek", "seek"], done = [];
      for (let at = 0; at < 600; at++) {
        const name = any(names);
        done.push(name);
        moves[name]();
        const { clips, captions, layers, sounds } = app.work, spots = time.place(clips), all = time.total(clips), fail = text => text + " after " + done.slice(-6).join(", ") + " (" + at + ")";
        if (!clips.length || !(all > .05)) return fail("no video left");
        if (clips.length > 25) while (app.work.clips.length > 8) { app.picked = { clip: app.work.clips.at(-1).id }; tool("remove")(); }
        for (const { clip, from, to } of spots) if (!(to > from) || clip.start < -.001 || clip.end > clip.source.duration + .001 || !Number.isFinite(from)) return fail("a clip is broken " + JSON.stringify([from, to, clip.start, clip.end]));
        if (spots.some((spot, index) => index > 1 && spot.from < spots[index - 2].to - .001)) return fail("three clips at once");
        for (const run of time.runs(app.work, random() < .5)) if (!(run.to >= run.from) || !Number.isFinite(run.start) || run.start < -.001) return fail("something plays at the wrong time");
        for (const item of [...layers, ...sounds]) if (!(item.at >= 0) || item.at > all) return fail("something is outside the video");
        for (const { start, end } of time.shown(clips, captions)) if (!(end > start) || start < 0 || end > all + .001) return fail("text is outside the video");
        if (Math.abs(document.getElementById("ruler").ariaValueMax - all) > .11) return fail("the clock is wrong");
        if (at % 40 === 0) await new Promise(resolve => setTimeout(resolve, 60));
      }
    }, seed);
    assert.equal(problem, undefined);
    await settle(page);
    if (shots) await page.screenshot({ path: shots + "/random.png" });
    // Whatever came out of it can be played and saved
    await page.evaluate(async () => { const { app } = await import("/ui.js"); while (app.work.clips.length > 4) app.change(() => app.work.clips.pop()); for (const clip of app.work.clips) if (clip.source.kind === "image") clip.end = Math.min(clip.end, clip.start + 3); app.refresh(0); });
    const length = await page.locator("#ruler").evaluate(node => Number(node.ariaValueMax));
    await page.locator("#play").click(); await page.waitForTimeout(1500);
    near((await save(page)).seconds, length, .15, "length");
    ok("600 random changes keep everything together, and the result saves");
    assert.deepEqual(page.errors, []);
  },
  async "a phone in dark mode"(browser, ok) {
    const { page } = await newPage(browser, { ...devices["iPhone 13"], defaultBrowserType: undefined, theme: "dark" }), shot = name => shots && page.screenshot({ path: shots + "/" + name + ".png" });
    const fits = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "nothing is wider than the phone");
    assert.equal(await page.locator("#starts button", { hasText: "Record your screen" }).count(), 0);
    await fits(); await shot("phone-home");
    await open(page, sample("phone.mp4", { seconds: 6, size: "360x640" }));
    await go(page, 3);
    await page.locator("#tab-caption").tap();
    await page.locator("#add-caption").tap();
    await page.keyboard.type("From my phone");
    await page.waitForTimeout(500);
    await fits(); await shot("phone-editor");
    await tool(page, "split");
    assert.equal(await page.locator(".clip").count(), 2);
    await page.locator("#save > summary").tap();
    await shot("phone-save");
    await page.locator("#save > summary").tap();
    near((await save(page)).seconds, 6, .1, "length");
    ok("editing on a phone");
    assert.deepEqual(page.errors, []);
  }
};

const browser = await chromium.launch({ args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] }), only = process.argv[2];
let failed = 0;
for (const [name, test] of Object.entries(tests)) {
  if (only && !name.includes(only)) continue;
  try { await test(browser, text => console.log("Passed: " + text + ".")); }
  catch (error) { failed++; console.error("FAILED: " + name + "\n" + error.stack); }
}
await browser.close();
process.exitCode = failed ? 1 : 0;
