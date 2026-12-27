// Runs the real server, Apps Script code and pages together, with a tone in place of a microphone. Only Google is
// replaced. Run npm ci in walkie, then npm test. SHOTS=folder saves pictures. Add
// server or pages to run only that part: node test.mjs pages
import { Miniflare, Response as MfResponse } from "miniflare";
import { createRequire } from "node:module";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
process.chdir(fileURLToPath(new URL("..", import.meta.url)));
const require = createRequire(import.meta.url);
const { context: backend, records } = require("../verify-sessions.cjs");
let playwright;
try { playwright = require("playwright"); } catch { playwright = createRequire(process.cwd() + "/document-pages/package.json")("playwright-core"); }
const { squeeze, unsqueeze, FRAME } = await import("../walkie-pages/sound.js");

const site = "https://walkie.charlesmaus.com";
let answering = true;
const mf = new Miniflare({ modules: true, modulesRules: [{ type: "ESModule", include: ["**/*.js"] }], rootPath: "walkie", scriptPath: "worker.js",
  compatibilityDate: "2026-01-01", bindings: { SITE: site, SESSION_API: "https://script.google.com/macros/s/test/exec", SAVED_LIMIT: 1000000 },
  durableObjects: { CHANNELS: { className: "Channel", useSQLite: true }, PEOPLE: { className: "Person", useSQLite: true }, LEDGER: { className: "Ledger", useSQLite: true } },
  async outboundService(request) {
    if (!answering) return new MfResponse("down", { status: 503 });
    return MfResponse.json(backend.doPost({ postData: { contents: await request.text() } }));
  } });
const base = (await mf.ready).href;

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, what) {
  for (let tries = 0; tries < 100; tries++) { if (await check()) return; await wait(50); }
  assert.fail("Never happened: " + what);
}
const change = (email, values) => {
  const key = backend.platformUserKey_(email);
  records.set(key, JSON.stringify({ email, ...JSON.parse(records.get(key) || "{}"), ...values }));
};
const people = ["ana", "ben", "cleo", "dev"].map(name => name + "@example.com");
for (const email of people) change(email, { walkieInvited: true, checklistInvited: true, spacesInvited: true });
const tokenFor = (email, app = "walkie") => backend.newAppSession_(email, app, Date.now() + 3600000, "browser").token;
const uuid = () => crypto.randomUUID();
const space = uuid();
records.set("space." + space, JSON.stringify({ id: space, title: "Family", owner: people[0], members: [people[1]], invites: [], tasks: [], polls: [] }));

const only = process.argv[2];

// ---- Squeezing sound ----
const tone = (pitch, frame) => Float32Array.from({ length: 1600 }, (_, i) => Math.sin(2 * Math.PI * pitch * (frame * 1600 + i) / 16000) * 0.5);
{
  const state = { level: 0, step: 0 };
  let error = 0, power = 0;
  for (let frame = 0; frame < 10; frame++) {
    const samples = tone(440, frame);
    const back = unsqueeze(squeeze(samples, state));
    if (frame) for (let i = 0; i < 1600; i++) { error += (samples[i] - back[i]) ** 2; power += samples[i] ** 2; }
  }
  assert.ok(power / error > 300, "voices come back clearly");
  assert.ok(unsqueeze(squeeze(new Float32Array(1600).fill(5), { level: 0, step: 0 })).every(sample => Math.abs(sample) <= 1));
}

// ---- The server ----
async function join(kind, id, hello, { quiet } = {}) {
  const response = await mf.dispatchFetch(base + kind + "/" + id, { headers: { Upgrade: "websocket", Origin: site } });
  const socket = response.webSocket;
  const seat = { socket, sounds: [], notes: [], clips: [], closed: null, send: data => socket.send(data instanceof Uint8Array ? data : JSON.stringify(data)) };
  socket.accept();
  socket.addEventListener("message", ({ data }) => {
    if (typeof data !== "string") { const bytes = new Uint8Array(data); (bytes[0] === 2 ? seat.clips : seat.sounds).push(bytes); return; }
    const message = JSON.parse(data);
    if (message.channel) seat.channel = message.channel;
    else seat.notes.push(message);
  });
  socket.addEventListener("close", ({ code, reason }) => { seat.closed = { code, reason }; });
  seat.send(hello);
  if (!quiet) await until(() => seat.channel || seat.closed, "joining");
  return seat;
}
const as = (email, create) => ({ token: tokenFor(email), create });
const packet = () => { const data = new Uint8Array(FRAME + 1); data[0] = 1; squeeze(tone(440, 0), { level: 0, step: 0 }, data, 1); return data; };
const call = async (email, action, value) => (await mf.dispatchFetch(base + "person", { method: "POST", headers: { Origin: site }, body: JSON.stringify({ token: tokenFor(email), action, value }) })).json();
const exists = (id, headers) => mf.dispatchFetch(base + "channel/" + id, { headers });

async function server() {
  const id = uuid();
  assert.equal((await exists(id)).status, 404);
  assert.equal((await join("channel", id, as(people[1]))).closed.code, 4004, "a made-up link makes no channel");
  const ana = await join("channel", id, as(people[0], "  Stage \n crew "));
  assert.equal(ana.channel.title, "Stage crew");
  assert.equal((await exists(id)).status, 204);
  assert.deepEqual(await (await exists(id, { Origin: site })).json(), { guests: false });
  assert.equal((await exists(id, { Origin: "https://example.com" })).status, 403);
  assert.equal((await mf.dispatchFetch(base + "channel/" + id, { headers: { Upgrade: "websocket", Origin: "https://example.com" } })).status, 403);
  const ben = await join("channel", id, as(people[1]));
  assert.doesNotMatch(JSON.stringify(ben.channel), /example\.com/, "emails stay on the server");
  assert.deepEqual(ben.channel.people.map(({ name, you, owner }) => [name, you, owner]), [["ana", false, true], ["ben", true, false]]);
  assert.equal((await join("channel", id, { token: "nope" })).closed.code, 4003);
  assert.equal((await join("channel", id, { guest: uuid(), name: "Gus" })).closed.code, 4005, "guests need the owner's permission");

  // One person at a time.
  ana.send({ type: "talk" });
  await until(() => ana.notes.some(note => note.go), "Ana's turn");
  ben.send({ type: "talk" });
  await until(() => ben.notes.some(note => note.wait === "ana"), "Ben waits");
  ben.send(packet());
  for (let i = 0; i < 5; i++) ana.send(packet());
  await until(() => ben.sounds.length === 5, "sound arrives");
  assert.equal(ana.sounds.length, 0);
  assert.deepEqual([...ben.sounds[0]], [...packet()]);
  ben.send({ type: "done" });
  await wait(100);
  assert.ok(ana.channel.talking || ana.notes.some(note => note.talking), "Ben can't end Ana's turn");
  ana.send({ type: "done" });
  await until(() => ben.channel.clips.length === 1 && !ben.channel.talking, "the message is kept");
  assert.deepEqual(ben.channel.clips.map(({ name, ms, you }) => [name, ms, you]), [["ana", 500, false]]);
  ben.send({ type: "play", id: ben.channel.clips[0].id });
  await until(() => ben.clips.length === 1, "playing again");
  assert.equal(ben.clips[0].length, 5 + 5 * FRAME);
  ben.send({ type: "erase", id: ben.channel.clips[0].id });
  await wait(150);
  assert.equal(ben.channel.clips.length, 1, "Ben can't erase what Ana said");

  // Someone who vanishes while talking loses the turn, and what they said is kept.
  ben.send({ type: "talk" });
  await until(() => ben.notes.some(note => note.go), "Ben's turn");
  for (let i = 0; i < 4; i++) ben.send(packet());
  await wait(100);
  ben.socket.close();
  await until(() => ana.channel.people.length === 1 && !ana.channel.talking && ana.channel.clips.length === 2, "Ben left");
  const ben2 = await join("channel", id, as(people[1]));
  ben2.send({ type: "talk" });
  await until(() => ben2.notes.some(note => note.go), "Ben's silent turn");
  await wait(5200);
  assert.equal(ana.channel.talking, null, "a silent turn ends");
  // A minute at most.
  ben2.notes.length = 0;
  ben2.send({ type: "talk" });
  for (let i = 0; i < 620; i++) ben2.send(packet());
  await until(() => ben2.notes.some(note => note.over), "the minute is up");
  await until(() => ana.channel.clips.some(({ ms }) => ms === 61000), "a full minute is kept");
  // Broken sound ends the connection, not the channel.
  ben2.send({ type: "talk" });
  ben2.send(new Uint8Array([1, 2, 3]));
  await until(() => ben2.closed, "bad sound");
  assert.equal(ben2.closed.code, 4002);

  // Settings are the owner's.
  const cleo = await join("channel", id, as(people[2]));
  for (const message of [{ type: "settings", guests: true, title: "Mine", keep: false }, { type: "delete" }, { type: "remove", person: ana.channel.people[0].id }]) cleo.send(message);
  await wait(200);
  assert.deepEqual([ana.closed, ana.channel.title, ana.channel.guests, ana.channel.keep], [null, "Stage crew", false, true]);
  ana.send({ type: "settings", guests: true, title: "Backstage" });
  await until(() => cleo.channel.title === "Backstage" && cleo.channel.guests, "settings");
  await until(async () => (await call(people[2], "get")).channels[id]?.title === "Backstage", "the new name in lists");
  const guest = uuid();
  const gus = await join("channel", id, { guest, name: "Gus" });
  assert.ok(gus.channel.people.some(({ name, guest }) => name === "Gus" && guest));
  gus.send({ type: "talk" });
  await until(() => gus.notes.some(note => note.go), "a guest can talk");
  ana.send({ type: "settings", guests: false });
  await until(() => gus.closed?.code === 4005 && !ana.channel.talking, "guests turned off");
  ana.send({ type: "remove", person: ana.channel.people.find(({ name }) => name === "cleo").id });
  await until(() => cleo.closed?.code === 4003, "Cleo is removed");
  assert.equal((await join("channel", id, as(people[2]))).closed.code, 4003);
  assert.equal((await call(people[2], "get")).channels[id], undefined);
  ana.send({ type: "settings", keep: false });
  await until(() => !ana.channel.keep && !ana.channel.clips.length, "nothing kept");
  ana.send({ type: "talk" });
  for (let i = 0; i < 5; i++) ana.send(packet());
  ana.send({ type: "done" });
  await wait(200);
  assert.equal(ana.channel.clips.length, 0);
  assert.match((await call(people[0], "forget", { id })).error, /your channel/);

  // All channels share one limit, here 1 MB. Erasing makes room again.
  ana.send({ type: "settings", keep: true });
  await until(() => ana.channel.keep, "keeping again");
  const speak = async (seat, frames) => {
    seat.notes.length = 0;
    seat.send({ type: "talk" });
    for (let i = 0; i < frames; i++) seat.send(packet());
    seat.send({ type: "done" });
  };
  await speak(ana, 600);
  await until(() => ana.channel.clips.length === 1, "the first long message");
  const other = await join("channel", uuid(), as(people[3], "Another"));
  await speak(other, 600);
  await until(() => other.channel.clips.length === 1, "a second one still fits");
  await speak(other, 100);
  await until(() => other.notes.some(note => note.full), "no more room");
  assert.equal(other.channel.clips.length, 1);
  ana.send({ type: "erase", id: ana.channel.clips[0].id });
  await until(() => !ana.channel.clips.length, "erased");
  await wait(100);
  await speak(other, 100);
  await until(() => other.channel.clips.length === 2, "room again");
  await speak(ana, 600);
  await until(() => ana.notes.some(note => note.full), "full from the other channel");
  other.send({ type: "delete" });
  await until(() => other.closed, "the other channel is deleted");
  await wait(100);
  await speak(ana, 600);
  await until(() => ana.channel.clips.length === 1, "deleting a channel makes room");

  // Two devices are one person, and don't hear themselves.
  const tablet = await join("channel", id, as(people[0]));
  assert.equal(tablet.channel.people.length, 1);
  ana.send({ type: "talk" });
  ana.send(packet());
  await wait(100);
  assert.equal(tablet.sounds.length, 0);
  tablet.socket.close();
  await wait(100);
  assert.ok(ana.notes.at(-1).talking || ana.channel.talking, "closing one device doesn't end the other's turn");
  ana.send({ type: "done" });

  // Group Spaces.
  const home = await join("space", space, as(people[1]));
  assert.deepEqual([home.channel.title, home.channel.owner, home.channel.space], ["Family", false, true]);
  assert.match((await join("space", space, as(people[3]))).closed.reason, /do not have access/);
  assert.equal((await join("space", space, { guest, name: "Gus" })).closed.code, 4005);
  assert.equal((await exists(space)).status, 404, "a space's channel isn't an open link");
  const boss = await join("space", space, as(people[0]));
  assert.equal(boss.channel.owner, true);
  assert.equal(home.channel.owner, false);
  for (const message of [{ type: "settings", guests: true, title: "X" }, { type: "delete" }]) boss.send(message);
  await wait(150);
  assert.deepEqual([boss.closed, boss.channel.title, boss.channel.guests], [null, "Family", false]);
  assert.deepEqual((await call(people[1], "get")).channels[space], undefined);
  records.set("space." + space, JSON.stringify({ ...JSON.parse(records.get("space." + space)), members: [] }));
  home.send(as(people[1]));
  await until(() => home.closed?.code === 4003, "leaving the space ends the channel at the next check");
  answering = false;
  boss.send(as(people[0]));
  await wait(2500);
  assert.equal(boss.closed, null, "a busy sign-in check keeps people on");
  answering = true;
  boss.socket.close();
  records.set("space." + space, JSON.stringify({ ...JSON.parse(records.get("space." + space)), members: [people[1]] }));

  assert.equal((await call(people[1], "name", { name: " Benny \n" })).name, "Benny");
  assert.ok((await call(people[1], "name", { name: " " })).error);
  ana.send({ type: "delete" });
  await until(() => ana.closed?.code === 4004, "deleted");
  assert.equal((await exists(id)).status, 404);
  await until(async () => !(await call(people[0], "get")).channels[id], "gone from the list");
  console.log("Passed: turns, sound, messages kept and erased, limits, guests, removal, Group Spaces and deleting.");
}

// ---- The pages ----
async function pages() {
  // The microphone is a steady 440 Hz tone.
  const wav = tmpdir() + "/walkie-tone.wav";
  {
    const rate = 48000, samples = rate * 2, data = Buffer.alloc(44 + samples * 2);
    data.write("RIFF", 0); data.writeUInt32LE(36 + samples * 2, 4); data.write("WAVEfmt ", 8); data.writeUInt32LE(16, 16); data.writeUInt16LE(1, 20); data.writeUInt16LE(1, 22);
    data.writeUInt32LE(rate, 24); data.writeUInt32LE(rate * 2, 28); data.writeUInt16LE(2, 32); data.writeUInt16LE(16, 34); data.write("data", 36); data.writeUInt32LE(samples * 2, 40);
    for (let i = 0; i < samples; i++) data.writeInt16LE(Math.round(Math.sin(2 * Math.PI * 440 * i / rate) * 12000), 44 + i * 2);
    writeFileSync(wav, data);
  }
  const shots = process.env.SHOTS;
  if (shots) mkdirSync(shots, { recursive: true });
  const browser = await playwright.chromium.launch({ args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--use-file-for-fake-audio-capture=" + wav, "--autoplay-policy=user-gesture-required"] });
  const problems = [];
  async function open(email, { phone, path = "/", microphone = true, theme = "light", guest } = {}) {
    const context = await browser.newContext(phone ? playwright.devices["iPhone 13"] : { viewport: { width: 1280, height: 900 }, deviceScaleFactor: shots ? 2 : 1 });
    await context.grantPermissions(["local-network-access", "clipboard-write", "clipboard-read"], { origin: site });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    page.posted = [];
    page.on("pageerror", error => problems.push(email + ": " + error.message));
    page.on("console", message => { if (message.type() === "error" && !/net::ERR|status of 40[34]/.test(message.text())) problems.push(email + ": " + message.text()); });
    page.on("dialog", dialog => dialog.accept());
    await page.addInitScript(({ token, base, microphone }) => {
      if (token && !sessionStorage.getItem("cm-apps.session")) sessionStorage.setItem("cm-apps.session", token);
      const Socket = window.WebSocket;
      window.WebSocket = class extends Socket { constructor(url) { super(url.replace("wss://walkie-api.charlesmaus.com/", base)); window.lastSocket = this; } };
      window.heard = [];
      if (!microphone) navigator.mediaDevices.getUserMedia = async () => { throw new DOMException("Denied", "NotAllowedError"); };
      // Playwright can't stand in for files that a sound worklet asks for, so the page fetches this one itself.
      const add = Worklet.prototype.addModule;
      Worklet.prototype.addModule = async function (url) { return add.call(this, URL.createObjectURL(await (await fetch(url)).blob())); };
      const start = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function (at) {
        if (this.context.state === "running") window.heard.push({ at, samples: Array.from(this.buffer.getChannelData(0)) });
        return start.call(this, at);
      };
    }, { token: guest ? "" : tokenFor(email), base: base.replace("http", "ws"), microphone });
    await page.route(/https:\/\/(login|signin)\.charlesmaus\.com\/.*/, route => route.fulfill({ contentType: "text/html", body: "<title>Sign in</title>" }));
    await page.route("https://script.google.com/**", route => {
      const body = route.request().postDataJSON();
      if (body.action === "spaces-message") page.posted.push(body.value);
      if (body.action === "theme-get" && theme === "dark") return route.fulfill({ json: { ...backend.doPost({ postData: { contents: JSON.stringify(body) } }), theme } });
      return route.fulfill({ json: JSON.parse(JSON.stringify(backend.doPost({ postData: { contents: JSON.stringify(body) } }))) });
    });
    await page.route("https://walkie-api.charlesmaus.com/**", async route => {
      const request = route.request();
      const reply = await mf.dispatchFetch(base + new URL(request.url()).pathname.slice(1), { method: request.method(), headers: { Origin: site }, body: request.postData() || undefined });
      return route.fulfill({ status: reply.status, headers: { "Access-Control-Allow-Origin": site, "Content-Type": "application/json" }, body: await reply.text() });
    });
    await page.route(site + "/**", route => {
      const { pathname } = new URL(route.request().url());
      const file = "walkie-pages" + (pathname === "/" ? "/index.html" : pathname);
      return existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404 });
    });
    await page.goto(site + path);
    return page;
  }
  const button = (page, name, exact = true) => page.getByRole("button", { name, exact });
  const shot = async (page, name) => { if (shots) await page.screenshot({ path: shots + "/" + name + ".png", fullPage: true }); };
  const fits = async page => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "The page is wider than the screen at " + page.url());
  const face = (page, text) => page.locator(".talk .face", { hasText: text }).waitFor().catch(async error => { throw new Error("Expected “" + text + "”, but the page says: " + await page.locator(".handset").innerText(), { cause: error }); });
  // The pitch of the voice that was played, and whether any piece started late or overlapped.
  const voice = page => page.evaluate(() => {
    const pieces = window.heard.filter(({ samples }) => samples.length === 1600);
    const all = pieces.slice(3).flatMap(({ samples }) => samples);
    let crossings = 0;
    for (let i = 1; i < all.length; i++) if (all[i - 1] < 0 && all[i] >= 0) crossings++;
    return { pieces: pieces.length, pitch: crossings / (all.length / 16000), even: pieces.every(({ at }, index) => !index || Math.abs(at - pieces[index - 1].at - 0.1) < 0.0002) };
  });

  await call(people[1], "name", { name: "Benny" });
  const host = await open(people[0]);
  await host.getByLabel("Channel name").fill("Stage crew");
  await shot(host, "computer-start");
  await button(host, "Start channel").click();
  await face(host, "Hold to talk");
  await fits(host);
  const address = await host.getByLabel("Link to this channel").inputValue();
  const member = await open(people[1], { phone: true, path: address.slice(site.length) });
  await button(member, "Turn on").tap();
  await face(member, "Hold to talk");
  await fits(member);
  await host.locator(".people li", { hasText: "Benny" }).waitFor();

  // Hold on the computer, hear it on the phone.
  const talkButton = await host.locator(".talk").boundingBox();
  await host.mouse.move(talkButton.x + talkButton.width / 2, talkButton.y + talkButton.height / 2);
  await host.mouse.down();
  await face(host, "Talk now");
  await face(member, "ana");
  await wait(2000);
  await shot(host, "computer-talking");
  await shot(member, "phone-hearing");
  await member.locator(".talk").dispatchEvent("pointerdown", { button: 0, isPrimary: true, pointerId: 5 });
  await member.getByText("ana is talking. Wait for them to finish.").waitFor();
  await host.mouse.up();
  await face(host, "Hold to talk");
  await face(member, "Hold to talk");
  const heard = await voice(member);
  assert.ok(heard.pieces >= 18, "only " + heard.pieces + " pieces arrived");
  assert.ok(Math.abs(heard.pitch - 440) < 12, "the voice sounds wrong: " + heard.pitch);
  assert.ok(heard.even, "pieces don't line up");
  assert.equal((await voice(host)).pieces, 0, "people don't hear themselves");
  // Playing it again.
  await member.evaluate(() => { window.heard = []; });
  await button(member, "Play message from ana at", false).tap();
  await button(member, "Stop message from ana at", false).waitFor();
  await button(member, "Play message from ana at", false).waitFor();
  assert.ok(await member.evaluate(() => window.heard[0].samples.length >= 18 * 1600));

  // The space bar, and letting go by leaving the window.
  await host.locator("body").click({ position: { x: 700, y: 880 } });
  await host.keyboard.down("Space");
  await face(host, "Talk now");
  await host.keyboard.up("Space");
  await face(host, "Hold to talk");
  await host.keyboard.down("Space");
  await face(host, "Talk now");
  await host.evaluate(() => window.dispatchEvent(new Event("blur")));
  await face(host, "Hold to talk");
  await host.keyboard.up("Space");
  // A screen reader's click starts and stops.
  await host.locator(".talk").evaluate(node => node.click());
  await face(host, "Talk now");
  await host.locator(".talk").evaluate(node => node.click());
  await face(host, "Hold to talk");
  // A quick tap explains itself.
  await member.locator(".talk").tap();
  await member.getByText("Hold the button down while you talk.").waitFor();

  // Phones: hold with a finger.
  const finger = await member.context().newCDPSession(member);
  const spot = await member.locator(".talk").boundingBox();
  await finger.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: spot.x + 80, y: spot.y + 80 }] });
  await face(member, "Talk now");
  await face(host, "Benny");
  await wait(700);
  await finger.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: spot.x + 80, y: spot.y - 60 }] });
  await wait(300);
  await face(member, "Talk now");
  await shot(member, "phone-talking");
  await finger.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await face(host, "Hold to talk");
  assert.ok(Math.abs((await voice(host)).pitch - 440) < 12);

  // Tap to start and stop, for people who can't hold a button.
  await member.evaluate(() => { const { setting } = cmLayout; cmLayout.setting = (id, ...rest) => id === "talk" ? "tap" : setting(id, ...rest); });
  await face(member, "Tap to talk");
  await member.locator(".talk").tap();
  await face(member, "Talk now");
  await wait(300);
  await face(member, "Talk now");
  await member.locator(".talk").tap();
  await face(member, "Tap to talk");

  // Losing the connection while talking, then getting it back.
  await host.keyboard.down("Space");
  await face(host, "Talk now");
  await host.evaluate(() => window.lastSocket.close());
  await host.getByText("The connection dropped", { exact: false }).waitFor();
  await host.keyboard.up("Space");
  await face(host, "Hold to talk");
  await until(async () => await member.locator(".people li").count() === 2, "back on the channel");

  // Posting to a Group Space, then a guest.
  await host.getByLabel("Group Space", { exact: true }).selectOption({ label: "Family" });
  await button(host, "Post to space").click();
  await host.getByText("Posted to Family.").waitFor();
  assert.equal(host.posted[0].body, "Talk with me on the walkie-talkie: " + address);
  const outsider = await open("", { path: address.slice(site.length), guest: true, phone: true });
  await outsider.getByText("Sign in to join it", { exact: false }).waitFor();
  await host.getByText("Channel settings").click();
  await host.getByLabel("Let people without an account join with the link").check();
  await host.getByText("They don’t need an account.", { exact: false }).waitFor();
  await outsider.reload();
  await outsider.getByLabel("Your name", { exact: true }).fill("Gus");
  await shot(outsider, "phone-guest");
  await button(outsider, "Join channel").tap();
  await face(outsider, "Hold to talk");
  await fits(outsider);
  await host.locator(".people li", { hasText: "Guest" }).waitFor();
  await shot(host, "computer-channel");
  await button(host, "Remove Gus").click();
  await outsider.getByText("The owner removed you from this channel").waitFor();

  // The links in a Group Space open the app for a member who doesn't have it yet, and nobody else.
  change(people[3], { walkieInvited: false });
  for (const [email, text] of [[people[1], "Turn on"], [people[3], "The channel could not be opened"]]) {
    change(email, { walkieInvited: false });
    const visitor = await browser.newContext();
    const page = await visitor.newPage();
    page.setDefaultTimeout(8000);
    await page.addInitScript(tokens => { sessionStorage.setItem("cm-apps.session", tokens[location.hostname.split(".")[0]] || ""); }, { login: tokenFor(email, "login") });
    let arrived;
    await page.route(/^https:/, route => {
      const url = new URL(route.request().url());
      if (url.hostname === "walkie.charlesmaus.com") { arrived = url.search; return route.fulfill({ contentType: "text/html", body: "Turn on" }); }
      const file = "docs" + (url.pathname === "/" ? "/index.html" : url.pathname);
      if (url.hostname === "login.charlesmaus.com" && existsSync(file)) return route.fulfill({ path: file });
      if (url.hostname === "script.google.com") return route.fulfill({ json: JSON.parse(JSON.stringify(backend.doPost({ postData: { contents: route.request().postData() } }))) });
      return route.fulfill({ status: 404 });
    });
    await page.goto("https://login.charlesmaus.com/?open=walkie&space=" + space);
    await page.getByText(text).first().waitFor();
    assert.equal(arrived, email === people[1] ? "?space=" + space : undefined);
    await visitor.close();
  }

  // Without a microphone, people can still listen.
  const listener = await open(people[2], { path: address.slice(site.length), microphone: false, theme: "dark" });
  await button(listener, "Turn on").click();
  await listener.getByText("Your microphone is blocked", { exact: false }).waitFor();
  await host.locator("#open h2").click();
  await host.keyboard.down("Space");
  await face(listener, "ana");
  await wait(800);
  await shot(listener, "computer-dark");
  await host.keyboard.up("Space");
  await face(listener, "Hold to talk");
  assert.ok((await voice(listener)).pieces > 5);

  // The list, a Group Space's channel, and leaving.
  await button(member, "← All channels").tap();
  await button(member, "Open Stage crew").waitFor();
  await button(member, "Open Family").waitFor();
  await fits(member);
  await shot(member, "phone-list");
  await button(member, "Open Family").tap();
  await face(member, "Tap to talk");
  await member.getByText("Invite people").tap();
  await member.getByText("Only members of this Group Space can join.", { exact: false }).waitFor();
  await member.goBack();
  await button(member, "Leave Stage crew").tap();
  await button(member, "Open Stage crew").waitFor({ state: "detached" });
  await button(host, "Delete channel").click();
  await host.getByText("This channel was deleted").waitFor();
  await button(host, "Back to all channels").click();
  await host.getByText("Channels you start or join show up here.").waitFor();
  assert.deepEqual(problems, []);
  console.log("Passed: talking and hearing in a browser, on computers and phones, by mouse, finger, keyboard and screen reader, guests, no microphone and reconnecting.");
  await browser.close();
}
if (only !== "pages") await server();
if (only !== "server") await pages();
await mf.dispose();
process.exit(0);
