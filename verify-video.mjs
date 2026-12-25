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
const brightness = page => page.evaluate(() => {
  const video = document.querySelector("#screen video:not([hidden])"), canvas = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }), context = canvas.getContext("2d");
  context.drawImage(video, video.videoWidth / 2, video.videoHeight / 2, 8, 8, 0, 0, 1, 1);
  return context.getImageData(0, 0, 1, 1).data[0];
});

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
    await page.locator("#add-caption").click();
    await page.keyboard.type("Hello there, this is a caption");
    await go(page, 6);
    await page.locator("#add-caption").click();
    await page.keyboard.type("Second one");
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
    await page.locator('[data-part="line"]').first().click();
    await page.locator(".picked textarea").fill("Changed");
    await page.locator("#back").click();
    await page.locator(".file", { hasText: "Not finished" }).click();
    await page.locator("#editor").waitFor(); await idle(page);
    assert.equal(await page.locator(".clip").count(), 1);
    await page.locator(".caption-line", { hasText: "Changed" }).waitFor();
    ok("unfinished work is there after closing");
    assert.deepEqual(page.errors, []);
  },
  async "frames that last long, and turned videos"(browser, ok) {
    const { page } = await newPage(browser);
    // One picture a second, like a screen where little moves
    await open(page, sample("still.mp4", { seconds: 6, fps: 1, sound: false }));
    await go(page, 2.5);
    await page.locator("#add-caption").click();
    await page.keyboard.type("Between frames");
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
    await page.waitForFunction(() => document.querySelector("#screen video:not([hidden])").currentTime > 1, null, { timeout: 5000 });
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
  async "a phone in dark mode"(browser, ok) {
    const { page } = await newPage(browser, { ...devices["iPhone 13"], defaultBrowserType: undefined, theme: "dark" }), shot = name => shots && page.screenshot({ path: shots + "/" + name + ".png" });
    const fits = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "nothing is wider than the phone");
    assert.equal(await page.locator("#starts button", { hasText: "Record" }).count(), 0);
    await fits(); await shot("phone-home");
    await open(page, sample("phone.mp4", { seconds: 6, size: "360x640" }));
    await go(page, 3);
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
