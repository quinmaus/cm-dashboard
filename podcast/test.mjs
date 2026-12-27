// Makes, publishes, plays and takes down podcasts with the real Worker, Apps Script code and app in a browser.
// Run npm ci and npm test here, with ffmpeg installed. Set SHOTS to a folder to keep screenshots.
import {Miniflare, Response as MfResponse} from "miniflare";
import {createRequire} from "node:module";
import {execFileSync} from "node:child_process";
import {existsSync, mkdtempSync, readFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {extname} from "node:path";
import {fileURLToPath} from "node:url";
import assert from "node:assert/strict";
import {cleanEpisode, cleanShow, drawFeed, drawShow, length} from "../podcast-pages/show.js";
const require = createRequire(import.meta.url);
process.chdir(fileURLToPath(new URL("..", import.meta.url)));
const {chromium, devices} = require("playwright");
const {context, records} = require("../verify-sessions.cjs");

const files = mkdtempSync(tmpdir() + "/cm-podcast-");
const ffmpeg = (...args) => execFileSync("ffmpeg", ["-v", "error", "-y", ...args]);
function sound(name, seconds, ...how) {
  ffmpeg("-f", "lavfi", "-i", "aevalsrc='0.2*sin(2*PI*(300+20*floor(t))*t)':s=44100:d=" + seconds, ...how, files + "/" + name);
  return readFileSync(files + "/" + name);
}

// ---- What a podcast may hold ----
const attack = `"><script>alert(1)</script>]]><img src=x onerror=alert(1)>'&`;
const nasty = cleanShow({title: attack, author: attack, description: attack + "\n\nhttps://example.com/\"onmouseover=\"alert(1)", html: "x", listed: true});
assert.equal(nasty.html, undefined);
const nastyEpisode = {id: "bcdfghjk", ...cleanEpisode({title: attack + "\u0000\ud800", notes: attack}), sound: crypto.randomUUID(), type: "audio/mpeg", seconds: 61, size: 5, published: Date.now()};
for (const tag of drawShow(nasty, [nastyEpisode], {slug: "x", address: path => path, cover: "/cover/x.jpg"}).match(/<[^>]*>/g)) {
  assert.match(tag, /^<\/?(main|header|article|div|h1|h2|h3|p|br|a|img|audio|details|summary)( controls| (class|href|rel|src|alt|preload|aria-label|aria-hidden)="[^"<>]*")*>$/, tag);
}
for (const bad of [null, {}, {title: " "}, {title: "x".repeat(121)}, {title: "x", email: "nope"}, {title: "x", description: "x".repeat(3001)}]) assert.throws(() => cleanShow(bad));
assert.deepEqual([0, 20, 60, 3599, 3600, 5400].map(length), ["", "20 sec", "1 min", "60 min", "1 hr", "1 hr 30 min"].map((text, at) => at === 3 ? length(3599) : text));

// ---- The Worker ----
const SESSION_API = "https://script.google.com/macros/s/test/exec", origin = "https://listen.charlesmaus.com", editor = "https://podcast.charlesmaus.com";
const mf = new Miniflare({name: "cm-podcast", modulesRoot: ".", modules: ["podcast/worker.js", "podcast-pages/show.js"].map(path => ({type: "ESModule", path})), compatibilityDate: "2026-01-01", bindings: {SESSION_API},
  durableObjects: {DIRECTORY: {className: "Directory", useSQLite: true}, SOUNDS: {className: "Sound", useSQLite: true}},
  outboundService: async request => MfResponse.json(context.doPost({postData: {contents: await request.text()}}))});
const session = email => {
  const key = context.platformUserKey_(email);
  records.set(key, JSON.stringify({email, ...JSON.parse(records.get(key) || "{}"), podcastInvited: true}));
  return context.newAppSession_(email, "podcast", Date.now() + 3600000).token;
};
const ana = session("ana@example.com"), ben = session("ben@example.com"), quin = session("owner@example.com");
const call = (body, headers = {}) => mf.dispatchFetch(origin + "/api", {method: "POST", body: JSON.stringify(body), headers: {"Content-Type": "application/json", Origin: editor, ...headers}});
const api = async (token, action, value) => (await call({token, action, value})).json();
const visit = (path, headers = {}, method = "GET") => mf.dispatchFetch(origin + path, {method, headers});
const part = async (token, id, number, bytes, from = editor) => (await mf.dispatchFetch(origin + "/upload/" + id + "/" + number, {method: "POST", body: bytes, headers: {Origin: from, Authorization: token}})).json().catch(() => ({refused: true}));
async function upload(token, episode, bytes, seconds = 10) {
  const started = await api(token, "sound-start", {episode, size: bytes.length, seconds});
  if (started.error) return started;
  for (let at = 0; at < bytes.length; at += started.part) assert.deepEqual(await part(token, started.sound, at / started.part, bytes.subarray(at, at + started.part)), {});
  return api(token, "sound-finish", {sound: started.sound});
}
assert.equal((await call({token: ana, action: "list"}, {Origin: "https://evil.example"})).status, 403);
assert.equal((await call({token: ana, action: "list"}, {Origin: origin})).status, 403);
assert.equal((await call({token: ana, action: "list"}, {"Content-Type": "text/plain"})).status, 405);
for (const token of ["x.y", undefined, context.newAppSession_("ana@example.com", "login", Date.now() + 1e6).token]) assert.match((await api(token, "list")).error, /Sign in/);
assert.match((await api(ana, "constructor")).error, /Invalid/);
let show = await api(ana, "save", {about: nasty});
const {id} = show;
show = await api(ana, "episode-save", {show: id, title: attack, notes: attack});
const {episode} = show;
assert.match(episode, /^[a-z2-9]{8}$/);
assert.match((await api(ana, "episode-publish", {id: episode, live: true})).error, /Add a sound/);
// Sounds
const mp3 = sound("long.mp3", 300, "-b:a", "192k"), m4a = sound("short.m4a", 3, "-c:a", "aac"), wav = sound("short.wav", 1);
assert.ok(mp3.length > 7e6 && mp3.length < 8e6);
assert.match((await api(ana, "sound-start", {episode, size: 100e6 + 1, seconds: 1})).error, /up to 100 MB/);
for (const size of [0, -5, 1.5, "9999", NaN]) assert.ok((await api(ana, "sound-start", {episode, size, seconds: 1})).error);
assert.match((await upload(ana, episode, wav)).error, /MP3 or M4A/);
const started = await api(ana, "sound-start", {episode, size: mp3.length, seconds: 300});
assert.match((await part(ben, started.sound, 0, mp3.subarray(0, 4e6))).error, /no longer/);
assert.match((await part("x.y", started.sound, 0, mp3.subarray(0, 4e6))).error, /Sign in/);
assert.equal((await part(ana, started.sound, 0, mp3.subarray(0, 100), "https://evil.example")).refused, true);
for (const [number, bytes] of [[0, mp3.subarray(0, 100)], [1, mp3.subarray(0, 4e6)], [9, mp3.subarray(0, 100)]]) assert.match((await part(ana, started.sound, number, bytes)).error, /changed while/);
assert.match((await api(ana, "sound-finish", {sound: started.sound})).error, /didn’t arrive/);
await part(ana, started.sound, 1, mp3.subarray(4e6));
assert.match((await api(ana, "sound-finish", {sound: started.sound})).error, /didn’t arrive/, "a missing first part");
await part(ana, started.sound, 0, mp3.subarray(0, 4e6));
await part(ana, started.sound, 0, mp3.subarray(0, 4e6));
show = await api(ana, "sound-finish", {sound: started.sound});
assert.equal(show.list[0].sound, started.sound);
assert.equal(show.used, mp3.length);
assert.match((await part(ana, started.sound, 0, mp3.subarray(0, 4e6))).error, /already finished/);
// Drafts are private, except with a pass.
const path = "/audio/" + started.sound + ".mp3";
assert.equal((await visit(path)).status, 404);
const link = await api(ana, "sound-link", {sound: started.sound});
assert.ok(Buffer.from(await (await visit(link.path)).arrayBuffer()).equals(mp3));
for (const bad of ["x", "9999999999999." + "0".repeat(64), link.path.split("pass=")[1].replace(/^\d/, "9")]) assert.equal((await visit(path + "?pass=" + bad)).status, 404, bad);
// Other people
for (const [action, value] of [["get", {id}], ["save", {id, about: nasty}], ["publish", {id, slug: "stolen"}], ["unpublish", {id}], ["delete", {id}], ["cover-save", {id, data: null}], ["cover-get", {id}], ["episode-save", {id: episode, title: "x"}],
  ["episode-save", {show: id, title: "x"}], ["episode-publish", {id: episode, live: true}], ["episode-delete", {id: episode}], ["sound-start", {episode, size: 5000, seconds: 1}], ["sound-finish", {sound: started.sound}], ["sound-link", {sound: started.sound}]]) {
  assert.match((await api(ben, action, value)).error, /no longer available/, action);
}
for (const action of ["all-list", "all-block"]) assert.match((await api(ana, action, {id, blocked: true})).error, /Only the owner/);
// Publishing
for (const slug of ["ab", "api", "audio", "a b", "-ab", "../x", "Abc", undefined]) assert.ok((await api(ana, "publish", {id, slug})).error, String(slug));
await api(ana, "episode-publish", {id: episode, live: true});
assert.equal((await visit(path)).status, 404, "a public episode of a private podcast");
assert.equal((await visit("/nasty-show")).status, 404);
show = await api(ana, "publish", {id, slug: "nasty-show"});
const page = await visit("/nasty-show");
assert.match(page.headers.get("Content-Security-Policy"), /^default-src 'none'; style-src 'nonce-[^']+'; img-src 'self'; media-src 'self'; form-action 'none'/);
assert.equal(page.headers.get("X-Robots-Tag"), null);
assert.doesNotMatch(await page.text(), /<script|<form|onerror=alert\(1\)>/);
assert.equal((await visit("/nasty-show/" + episode)).status, 200);
assert.equal((await visit("/nasty-show/bbbbbbbb")).status, 404);
assert.equal((await mf.dispatchFetch(origin + "/nasty-show", {method: "POST"})).status, 405);
// Listening
const whole = await visit(path);
assert.equal(whole.headers.get("Content-Length"), String(mp3.length));
assert.equal(whole.headers.get("Content-Type"), "audio/mpeg");
assert.ok(Buffer.from(await whole.arrayBuffer()).equals(mp3));
const head = await visit(path, {}, "HEAD");
assert.deepEqual([head.status, head.headers.get("Content-Length"), head.headers.get("Accept-Ranges")], [200, String(mp3.length), "bytes"]);
for (const [range, first, last] of [["bytes=0-1", 0, 1], ["bytes=999990-1000009", 999990, 1000009], ["bytes=5000000-", 5e6, mp3.length - 1], ["bytes=-500", mp3.length - 500, mp3.length - 1], ["bytes=1000000-1999999", 1e6, 1999999], ["bytes=7000000-999999999", 7e6, mp3.length - 1]]) {
  const piece = await visit(path, {Range: range});
  assert.deepEqual([piece.status, piece.headers.get("Content-Range"), piece.headers.get("Content-Length")], [206, `bytes ${first}-${last}/${mp3.length}`, String(last - first + 1)], range);
  assert.ok(Buffer.from(await piece.arrayBuffer()).equals(mp3.subarray(first, last + 1)), range);
}
assert.equal((await visit(path, {Range: "bytes=99999999-"})).status, 416);
assert.equal((await visit(path, {Range: "bytes=0-1,5-6"})).status, 200);
assert.match((await visit(path + "?download=1")).headers.get("Content-Disposition"), /^attachment; filename\*=UTF-8''[\w%.!~*()-]+\.mp3$/);
// Someone who stops halfway leaves nothing broken.
const halfway = (await visit(path)).body.getReader();
await halfway.read();
await halfway.cancel();
assert.equal((await visit(path)).status, 200);
const plays = async () => (await api(ana, "get", {id})).list[0].plays;
const before = await plays();
const listen = (ip, range, agent = "Mozilla/5.0") => visit(path, {"CF-Connecting-IP": ip, "User-Agent": agent, ...(range && {Range: range})}).then(reply => reply.body?.cancel());
await listen("1.1.1.1", "bytes=0-"); await listen("1.1.1.1", "bytes=0-"); await listen("1.1.1.1", "bytes=5000-"); await listen("2.2.2.2", "bytes=0-1"); await listen("3.3.3.3", "", "Twitterbot/1.0");
assert.equal(await plays(), before + 1);
await listen("2.2.2.2");
assert.equal(await plays(), before + 2);
await visit(link.path, {"CF-Connecting-IP": "4.4.4.4"});
// The feed, read back by a real XML reader below.
const feed = await visit("/nasty-show/feed.xml");
assert.match(feed.headers.get("Content-Type"), /^application\/rss\+xml/);
const nastyFeed = await feed.text();
assert.doesNotMatch(nastyFeed, /itunes:block|<script/);
assert.match(drawFeed(origin, "x", cleanShow({title: "x"}), null, []), /<itunes:block>Yes/);
// Covers
const jpeg = readFileSync((ffmpeg("-f", "lavfi", "-i", "color=orange:s=1400x1400", "-frames:v", "1", files + "/cover.jpg"), files + "/cover.jpg")).toString("base64");
assert.match((await api(ana, "cover-save", {id, data: btoa("<svg onload=alert(1)>")})).error, /Choose the picture/);
show = await api(ana, "cover-save", {id, data: jpeg});
const cover = "/cover/" + show.cover + ".jpg";
assert.equal((await visit(cover)).headers.get("Content-Type"), "image/jpeg");
assert.equal((await visit(cover, {}, "HEAD")).status, 200);
assert.equal((await api(ana, "cover-get", {id})).data, jpeg);
assert.match(await (await visit("/nasty-show/feed.xml")).text(), new RegExp(`<itunes:image href="${origin + cover}"/>`));
// A new sound replaces the old one, and frees its space.
show = await upload(ana, episode, m4a, 3);
assert.equal(show.used, m4a.length);
assert.equal((await visit(path)).status, 404);
const short = "/audio/" + show.list[0].sound + ".m4a";
assert.equal((await visit(short)).headers.get("Content-Type"), "audio/mp4");
const stored = await mf.getDurableObjectNamespace("SOUNDS");
assert.equal((await stored.get(stored.idFromName(started.sound)).check()).size, 0, "the old sound is really erased");
// The owner of CM Apps
const [listed] = (await api(quin, "all-list")).shows;
assert.deepEqual([listed.email, listed.slug, listed.public], ["ana@example.com", "nasty-show", 1]);
await api(quin, "all-block", {id, blocked: true});
for (const closed of ["/nasty-show", "/nasty-show/feed.xml", "/nasty-show/" + episode, short, cover]) assert.equal((await visit(closed)).status, 404, closed);
assert.match((await api(ana, "publish", {id, slug: "nasty-show"})).error, /took this podcast down/);
await api(quin, "all-block", {id, blocked: false});
assert.equal((await visit(short)).status, 200);
// Unpublishing, limits and deleting
const bens = await api(ben, "save", {about: {title: "Ben"}});
assert.match((await api(ben, "publish", {id: bens.id, slug: "nasty-show"})).error, /taken/);
await api(ana, "episode-publish", {id: episode, live: false});
assert.equal((await visit(short)).status, 404);
assert.doesNotMatch(await (await visit("/nasty-show/feed.xml")).text(), /<item>/);
const [{published}] = (await api(ana, "episode-publish", {id: episode, live: true})).list;
assert.equal((await api(ana, "get", {id})).list[0].published, published);
await api(ana, "unpublish", {id});
for (const closed of ["/nasty-show", short, cover]) assert.equal((await visit(closed)).status, 404, closed);
assert.match((await api(ben, "publish", {id: bens.id, slug: "nasty-show"})).error, /taken/, "the address stays reserved");
const full = [];
for (let number = 0; number < 3; number++) {
  const made = await api(ben, "episode-save", {show: bens.id, title: "Big " + number});
  full.push(await api(ben, "sound-start", {episode: made.episode, size: 100e6, seconds: 1}));
}
assert.equal(full.filter(reply => reply.sound).length, 2);
assert.match(full[2].error, /you have 0 MB left/);
await api(ben, "delete", {id: bens.id});

// Everyone together stops at 1 GB, however much room one person has left.
const crowd = [];
for (let number = 0; number < 6; number++) {
  const token = session("crowd" + number + "@example.com"), {id} = await api(token, "save", {about: {title: "Crowd"}});
  for (const title of ["One", "Two"]) crowd.push({token, id, ...await api(token, "sound-start", {episode: (await api(token, "episode-save", {show: id, title})).episode, size: 99e6, seconds: 1})});
}
assert.equal(crowd.filter(reply => reply.sound).length, 10);
assert.match(crowd[10].error, /out of space for now/);
for (const {token, id} of crowd) await api(token, "delete", {id});
assert.equal((await api(ben, "list")).used, 0);
for (let number = 0; number < 5; number++) assert.ok((await api(ben, "save", {about: {title: "Show " + number}})).id);
assert.match((await api(ben, "save", {about: {title: "One more"}})).error, /up to 5/);
await api(ana, "delete", {id});
assert.equal((await visit(short)).status, 404);
assert.deepEqual((await api(ana, "list")).shows, []);
console.log("Passed: podcast contents, private drafts, sending and playing sounds, plays, feeds, covers, limits, other people's podcasts, and the owner's controls.");

// ---- The app, in a browser ----
const browser = await chromium.launch({args: ["--autoplay-policy=no-user-gesture-required"]});
const types = {".html": "text/html", ".js": "text/javascript", ".css": "text/css"}, errors = [];
async function open(token, options = {}, theme = "light") {
  const made = await browser.newContext({viewport: {width: 1280, height: 900}, deviceScaleFactor: process.env.SHOTS ? 2 : 1, ...options});
  made.setDefaultTimeout(10000);
  await made.addInitScript(token => { if (token && location.hostname === "podcast.charlesmaus.com" && !sessionStorage.getItem("cm-apps.session")) sessionStorage.setItem("cm-apps.session", token); }, token);
  await made.route("**/*", async route => {
    const request = route.request(), url = new URL(request.url());
    if (["blob:", "data:"].includes(url.protocol)) return route.fallback();
    if (url.origin === origin) {
      const {host, "content-length": size, "accept-encoding": zip, ...headers} = Object.fromEntries(Object.entries(await request.allHeaders()).filter(([name]) => !name.startsWith(":")));
      const reply = await mf.dispatchFetch(url.href, {method: request.method(), headers, body: request.postDataBuffer() || undefined});
      const {"content-encoding": encoding, ...sent} = Object.fromEntries(reply.headers);
      return route.fulfill({status: reply.status, headers: sent, body: Buffer.from(await reply.arrayBuffer())}).catch(() => {});
    }
    if (url.hostname === "script.google.com") {
      const reply = context.doPost({postData: {contents: request.postData()}});
      return route.fulfill({json: JSON.parse(request.postData()).action === "theme-get" ? {...reply, theme} : reply, headers: {"Access-Control-Allow-Origin": "*"}});
    }
    if (url.hostname === "signin.charlesmaus.com") return route.fulfill({json: {signedIn: false}, headers: {"Access-Control-Allow-Origin": editor, "Access-Control-Allow-Credentials": "true", "Access-Control-Allow-Headers": "Content-Type"}});
    // The other side of Use in Podcast.
    if (url.hostname === "audio.charlesmaus.com") return route.fulfill({contentType: "text/html", body: `<button>Use in Podcast</button><script>window.answers = [];
      addEventListener("message", async ({origin, source, data}) => { if (origin !== "${editor}") return; if (data.type !== "cm-audio-ready") return answers.push(data);
        source.postMessage({type: "cm-audio", id: "1", name: "Spring interview", file: new Blob([Uint8Array.from(atob("${sound("from-audio.mp3", 65, "-b:a", "128k").toString("base64")}"), c => c.charCodeAt(0))], {type: "audio/mpeg"})}, origin); });
      document.querySelector("button").onclick = () => open("${editor}/?from=audio");</script>`});
    const path = "podcast-pages" + (url.pathname === "/" ? "/index.html" : url.pathname);
    return url.origin === editor && existsSync(path) ? route.fulfill({body: readFileSync(path), contentType: types[extname(path)]}) : route.fulfill({status: 404});
  });
  made.on("page", page => {
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => { if (message.type() === "error" && !/40[134]|ERR_FAILED/.test(message.text())) errors.push(message.text()); });
  });
  return made;
}
const shot = (page, name, fullPage) => process.env.SHOTS && page.screenshot({path: process.env.SHOTS + "/" + name + ".png", fullPage});
const fits = async page => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "The page is wider than the screen");
const rows = page => page.locator("#episodes li");
try {
  const own = await open(ana), page = await own.newPage();
  await page.goto(editor);
  await page.getByText("You haven’t made a podcast yet").waitFor();
  assert.equal(await page.locator("#all").isVisible(), false);
  await page.getByRole("button", {name: "New podcast"}).click();
  await page.getByLabel("Name", {exact: true}).fill("Foothills Field Notes");
  await page.getByLabel("Who makes it").fill("Ana and the Nature Club");
  await page.getByLabel("Description").fill("Short walks and long talks about the birds, plants and people of the Front Range.\n\nNew episodes every other week. More at https://example.com/nature-club.");
  ffmpeg("-f", "lavfi", "-i", "gradients=s=1800x1300:c0=#e9b44c:c1=#1d4f91:x0=0:y0=0:x1=1800:y1=1300:d=1", "-frames:v", "1", files + "/art.png");
  await page.locator("#cover-file").setInputFiles(files + "/art.png");
  await page.locator("#cover-preview img").waitFor();
  await page.getByLabel("Page color").selectOption("blue");
  await page.locator("[name=category]").selectOption("Science");
  await page.locator("[name=listed]").check();
  await shot(page, "details");
  await page.locator("#details").getByRole("button", {name: "Save"}).click();
  await page.getByRole("heading", {name: "Foothills Field Notes"}).waitFor();
  assert.deepEqual(await page.locator("#cover img").evaluate(async img => { await img.decode(); return [img.naturalWidth, img.naturalHeight]; }), [1400, 1400]);
  // An episode from a file, which is long enough to be sent in parts.
  await page.getByRole("button", {name: "New episode"}).click();
  await page.locator("#sound-file").setInputFiles(files + "/short.wav");
  await page.getByText("Use an MP3 or M4A sound").waitFor();
  await page.locator("#sound-file").setInputFiles(files + "/long.mp3");
  assert.equal(await page.locator("#episode [name=title]").inputValue(), "long");
  await page.locator("#episode [name=title]").fill("Who lives in the ponderosas?");
  await page.locator("#episode [name=notes]").fill("We follow a pygmy nuthatch for a morning.\n\nWith guest Rosa Lindqvist.");
  await shot(page, "episode");
  // A part that fails is sent again.
  let failed = 0;
  await page.route(origin + "/upload/**/1", route => failed++ ? route.fallback() : route.abort());
  await page.locator("#episode").getByRole("button", {name: "Publish", exact: true}).click();
  await page.locator("#publishing").waitFor();
  assert.equal(failed, 2);
  assert.equal(await page.locator("[name=slug]").inputValue(), "foothills-field-notes");
  await shot(page, "publish");
  await page.locator("[name=slug]").fill("Field Notes");
  await page.locator("#publishing").getByRole("button", {name: "Publish"}).click();
  await page.getByText("Published. Copy the link").waitFor();
  assert.match(await rows(page).first().innerText(), /Public.*5 min · 7\.2 MB/s);
  // A draft
  await page.getByRole("button", {name: "New episode"}).click();
  await page.locator("#episode [name=title]").fill("Winter tracks");
  await page.locator("#episode").getByRole("button", {name: "Publish", exact: true}).click();
  await page.getByText("Choose a sound to publish").waitFor();
  await page.getByRole("button", {name: "Save as draft"}).click();
  await rows(page).nth(1).waitFor();
  assert.match(await rows(page).first().innerText(), /Winter tracks.*Draft.*No sound yet/s);
  assert.equal(await rows(page).first().getByRole("button", {name: "Publish"}).isDisabled(), true);
  // Listening again while editing, and the preview
  await rows(page).nth(1).getByRole("button", {name: "Edit"}).click();
  await page.waitForFunction(() => document.getElementById("sound-player").duration > 290);
  await page.locator("#episode [name=title]").fill("Who lives in the pines?");
  await page.locator("#episode").getByRole("button", {name: "Save", exact: true}).click();
  await rows(page).filter({hasText: "Who lives in the pines?"}).waitFor();
  await page.getByRole("button", {name: "Preview"}).click();
  const frame = page.frameLocator("#preview iframe");
  await frame.getByRole("heading", {name: "Who lives in the pines?"}).waitFor();
  assert.equal(await frame.getByText("Winter tracks").count(), 0);
  await shot(page, "preview");
  await page.locator("#preview [data-close]").click();
  await fits(page);
  await shot(page, "show", true);
  // A listener without an account
  const visitor = await (await open(null)).newPage();
  await visitor.goto(origin + "/field-notes");
  assert.equal(await visitor.title(), "Foothills Field Notes");
  assert.equal(await visitor.getByText("Winter tracks").count(), 0);
  assert.equal(await visitor.locator("header img").evaluate(async img => { await img.decode(); return img.naturalWidth; }), 1400);
  assert.match(await visitor.locator("article .facts").innerText(), /2\d{3} · 5 min/);
  const heard = await visitor.locator("audio").evaluate(async audio => {
    await audio.play();
    await new Promise(resolve => { audio.ontimeupdate = () => audio.currentTime > .3 && resolve(); });
    audio.currentTime = 250;
    await new Promise(resolve => { audio.onseeked = resolve; });
    audio.pause();
    return [Math.round(audio.duration), Math.round(audio.currentTime)];
  });
  assert.deepEqual(heard, [300, 250]);
  await shot(visitor, "public", true);
  await visitor.getByRole("link", {name: "Who lives in the pines?"}).click();
  await visitor.getByText("Rosa Lindqvist").waitFor();
  await shot(visitor, "public-episode", true);
  // Real XML readers, for both feeds
  for (const [text, title] of [[await (await visit("/field-notes/feed.xml")).text(), "Foothills Field Notes"], [nastyFeed, attack]]) {
    const read = await visitor.evaluate(text => {
      const xml = new DOMParser().parseFromString(text, "application/xml"), item = xml.querySelector("item"), of = (node, name) => node.getElementsByTagName(name)[0]?.textContent;
      return {bad: xml.querySelector("parsererror")?.textContent, title: of(xml, "title"), url: item.querySelector("enclosure").getAttribute("url"), size: Number(item.querySelector("enclosure").getAttribute("length")), date: of(item, "pubDate"), seconds: of(item, "itunes:duration"), items: xml.querySelectorAll("item").length};
    }, text);
    assert.deepEqual([read.bad, read.title, read.items, read.size, read.seconds], [undefined, title, 1, mp3.length, "300"]);
    assert.ok(Date.parse(read.date) > Date.now() - 86400000);
    assert.match(read.url, /^https:\/\/listen\.charlesmaus\.com\/audio\/[a-f0-9-]{36}\.mp3$/);
  }
  await page.reload();
  await page.getByRole("heading", {name: "Foothills Field Notes"}).waitFor();
  assert.match(await rows(page).filter({hasText: "pines"}).innerText(), /1 play/);
  // From Audio studio
  const studio = await own.newPage();
  await studio.goto("https://audio.charlesmaus.com/");
  const [tab] = await Promise.all([own.waitForEvent("page"), studio.locator("button").click()]);
  await tab.getByText("“Spring interview” from Audio studio is ready").waitFor();
  assert.deepEqual(await studio.evaluate(() => answers), [{type: "cm-audio-done", id: "1"}]);
  assert.equal(new URL(tab.url()).search, "");
  await shot(tab, "from-audio");
  await tab.getByRole("button", {name: "Open Foothills Field Notes"}).click();
  await tab.locator("#episode").waitFor();
  assert.equal(await tab.locator("#episode [name=title]").inputValue(), "Spring interview");
  await tab.getByRole("button", {name: "Save as draft"}).click();
  await rows(tab).filter({hasText: /Spring interview.*Draft.*1 min · 1\.0 MB/s}).waitFor();
  assert.equal(await tab.locator("#waiting").isVisible(), false);
  // Without an opener, such as after a restored tab, it says what to do.
  await studio.goto(editor + "/?from=audio");
  await studio.getByText("Download it in Audio studio").waitFor();
  // Phones and the dark appearance
  const phone = await (await open(ana, {...devices["Pixel 7"]}, "dark")).newPage();
  await phone.goto(editor);
  await phone.getByRole("button", {name: "Open Foothills Field Notes"}).waitFor();
  await fits(phone);
  await shot(phone, "phone-list");
  await phone.getByRole("button", {name: "Open Foothills Field Notes"}).click();
  await rows(phone).first().waitFor();
  await fits(phone);
  await shot(phone, "phone-show", true);
  await phone.getByRole("button", {name: "New episode"}).click();
  await fits(phone);
  await shot(phone, "phone-episode");
  await phone.goto(origin + "/field-notes");
  await fits(phone);
  await shot(phone, "phone-public", true);
  // The owner's list
  const boss = await (await open(quin)).newPage();
  await boss.goto(editor);
  await boss.locator("#all-shows").getByText("ana@example.com").waitFor();
  await shot(boss, "owner");
  await boss.getByRole("button", {name: "Take down"}).click();
  await boss.getByRole("button", {name: "Click again to take down"}).click();
  await boss.getByRole("button", {name: "Allow again"}).waitFor();
  assert.equal((await visit("/field-notes")).status, 404);
  await boss.getByRole("button", {name: "Allow again"}).click();
  await boss.getByRole("button", {name: "Take down"}).waitFor();
  // Deleting, and going back
  await rows(page).filter({hasText: "Winter tracks"}).getByRole("button", {name: "Delete"}).click();
  await page.getByRole("button", {name: "Click again to delete", exact: true}).click();
  await page.waitForFunction(() => !document.getElementById("episodes").textContent.includes("Winter tracks"));
  await page.goBack();
  await page.locator("#library").waitFor();
  await page.goForward();
  await page.locator("#delete").click();
  await page.locator("#delete").click();
  await page.getByText("You haven’t made a podcast yet").waitFor();
  assert.equal((await visit("/field-notes")).status, 404);
  const stranger = await (await open(null)).newPage();
  await stranger.goto(editor);
  await stranger.getByText("Podcast is invite-only").waitFor();
  assert.deepEqual(errors, []);
  console.log("Passed: making, publishing, hearing, previewing and deleting podcasts in a browser, sounds from Audio studio, phones, and the owner's list.");
} finally { await browser.close(); await mf.dispose(); }
