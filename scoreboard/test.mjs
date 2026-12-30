// Runs the real Worker, Apps Script code and pages together. Only Google is replaced.
// Run npm ci in scoreboard, then npm test. Set CHROME to a browser path if Playwright's own isn't installed,
// and SHOTS to a folder to save pictures of each page.
import {Miniflare, Response as MfResponse} from "miniflare";
import {createRequire} from "node:module";
import {readFileSync} from "node:fs";
import {extname} from "node:path";
import {fileURLToPath} from "node:url";
import assert from "node:assert/strict";
import {GAMES, clockText, clockTime, newBoard, partText, places, play, setWinner} from "../scoreboard-pages/rules.js";
process.chdir(fileURLToPath(new URL("..", import.meta.url)));
const require = createRequire(import.meta.url);
// Uses the stand-in for Google at the top of verify-sessions.cjs, without waiting for that file's own checks.
const [setup, rest] = readFileSync("verify-sessions.cjs", "utf8").split("\nconst verifier = ");
assert.ok(rest);
const {context, records} = new Function("require", setup + "\nreturn { context, records };")(require);
records.set("session.secret", crypto.randomUUID());
let playwright;
try { playwright = require("playwright"); } catch { playwright = createRequire(process.cwd() + "/document-pages/package.json")("playwright-core"); }

const site = "https://scoreboard.charlesmaus.com", api = "https://scoreboard-api.charlesmaus.com/";
let backend = true;
const mf = new Miniflare({modules: true, modulesRules: [{type: "ESModule", include: ["**/*.js"]}], rootPath: ".", scriptPath: "scoreboard/worker.js",
  compatibilityDate: "2026-01-01", bindings: {SITE: site, SESSION_API: "https://script.google.com/macros/s/test/exec"},
  durableObjects: {BOARDS: {className: "Board", useSQLite: true}, CODES: {className: "Codes", useSQLite: true}, LIBRARIES: {className: "Library", useSQLite: true}},
  async outboundService(request) {
    if (!backend) return new MfResponse("down", {status: 503});
    return MfResponse.json(context.doPost({postData: {contents: await request.text()}}));
  }});
const server = await mf.ready;

const change = (email, values) => {
  const key = context.platformUserKey_(email);
  records.set(key, JSON.stringify({email, ...JSON.parse(records.get(key) || "{}"), ...values}));
};
const owner = "coach@example.com", other = "other@example.com";
for (const email of [owner, other]) change(email, {scoreboardInvited: true, checklistInvited: true});
const until = () => Date.now() + 3600000;
const token = email => context.newAppSession_(email, "scoreboard", until(), "browser").token;
const tokens = {[owner]: token(owner), [other]: token(other)};
let address = 0;
const call = async (action, value, email) => (await mf.dispatchFetch(api, {method: "POST",
  headers: {Origin: site, "CF-Connecting-IP": "10.0.0." + address}, body: JSON.stringify({action, value, token: tokens[email], phone: false})})).json();
const eventually = async (check, what) => {
  for (let tries = 0; tries < 100; tries++) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 50)); }
  assert.fail(what);
};
const pair = [{name: "Hawks"}, {name: "Owls"}];
const make = (game, rules, teams = pair) => newBoard({game, name: "Test", teams, rules});

// ---- The rules ----
for (const game of Object.keys(GAMES)) assert.equal(make(game).teams[0].score, 0, game);
for (const wrong of [null, {}, {game: "constructor", name: "x", teams: pair}, {game: "simple", name: " ", teams: pair}, {game: "simple", name: "x", teams: [pair[0]]},
  {game: "list", name: "x", teams: Array(41).fill(pair[0])}, {game: "simple", name: "x", teams: pair, rules: {steps: [0]}}, {game: "volleyball", name: "x", teams: pair, rules: {sets: {to: 25, by: 2, best: 4, last: 15}}}]) {
  assert.throws(() => newBoard(wrong));
}
// Plays moves in a row, one second apart.
let time = 1000000;
const run = (board, ...moves) => moves.reduce((board, move) => play(board, move, time += 1000).board, board);
const [A, B] = [1, 2];
const add = (team, by) => ({type: "add", team, by});
let ball = run(make("basketball"), add(A, 3), add(B, 2), add(B, -1), add(A, -5));
assert.deepEqual(ball.teams.map(team => team.score), [0, 1], "two teams never go below 0");
assert.throws(() => play(ball, add(9, 1), time), /isn’t on/);
for (const wrong of [{type: "constructor"}, null, add(A, 1.5), add(A, "1"), {type: "count", what: "ball"}, {type: "score", team: A, to: -1}]) assert.throws(() => play(ball, wrong, time));
// The clock counts from when it was started, stops by itself at 0:00, and can't start there.
assert.equal(clockText(ball, time), "8:00");
ball = run(ball, {type: "clock", do: "start"});
assert.equal(clockTime(ball, time + 90000), 390000);
assert.equal(clockText(ball, time + 90000), "6:30");
assert.equal(clockText(ball, time + 479500), "0.5");
assert.equal(clockText(ball, time + 999999), "0:00");
time += 999999;
assert.throws(() => play(ball, {type: "clock", do: "start"}, time), /Set it first/);
ball = run(ball, {type: "foul", team: A}, {type: "timeout", team: B}, {type: "part", from: "1st quarter", by: 1}, {type: "part", from: "1st quarter", by: 1});
assert.equal(partText(ball), "2nd quarter", "two scorekeepers who tap at once move on one period");
assert.equal(clockText(ball, time), "8:00");
assert.deepEqual([ball.teams[0].fouls, ball.teams[1].used], [0, 1]);
ball = run(ball, ...["2nd", "3rd", "4th"].map(part => ({type: "part", from: part + " quarter", by: 1})));
assert.equal(partText(ball), "Overtime");
ball = run(ball, {type: "final", on: true});
assert.throws(() => play(ball, add(A, 1), time), /over/);
assert.equal(partText(ball), "Final");
const soccer = run(make("soccer"), {type: "clock", do: "start"});
assert.equal(clockText(soccer, time + 2700000 + 61000), "46:01", "soccer keeps counting past 45:00");
// Sets need a two-point lead, the last one is shorter, and three of five win.
let volley = run(make("volleyball"), {type: "score", team: A, to: 25}, {type: "score", team: B, to: 24});
assert.equal(setWinner(volley), undefined);
assert.equal(play(volley, {type: "set", from: 0}, time).label, undefined);
volley = run(volley, add(A, 1), {type: "set", from: 0}, {type: "set", from: 0});
assert.deepEqual([volley.teams[0].sets, volley.teams[0].score, volley.done], [1, 0, [{1: 26, 2: 24}]]);
for (const [index, team] of [B, A, B].entries()) volley = run(volley, {type: "score", team, to: 25}, {type: "set", from: index + 1});
assert.equal(partText(volley), "Set 5");
volley = run(volley, {type: "score", team: A, to: 15});
assert.equal(setWinner(volley).name, "Hawks");
volley = run(volley, {type: "set", from: 4});
assert.ok(volley.final);
// Baseball.
const count = what => ({type: "count", what});
let base = run(make("baseball"), count("ball"), count("strike"), count("strike"));
assert.deepEqual(base.count, {balls: 1, strikes: 2, outs: 0});
base = run(base, count("strike"));
assert.deepEqual(base.count, {balls: 0, strikes: 0, outs: 1});
assert.deepEqual(run(base, ...Array(4).fill(count("ball"))).count, {balls: 0, strikes: 0, outs: 1});
base = run(base, count("out"), count("out"));
assert.equal(partText(base), "Bottom 1st");
base = run(base, {type: "part", from: "Bottom 1st", by: 1});
assert.equal(partText(base), "Top 2nd");
assert.equal(partText(run(base, {type: "part", from: "Top 2nd", by: -1})), "Bottom 1st");
assert.equal(partText({...base, part: 11}), "Top 11th");
// Places, with a tie, and with the lowest score first.
const three = [{name: "Ann"}, {name: "Bo"}, {name: "Cy"}];
const list = run(make("list", {}, three), add(1, 5), add(2, 5), add(3, -3));
assert.deepEqual(places(list).map(({team, place}) => team.name + place), ["Ann1", "Bo1", "Cy3"]);
assert.deepEqual(places({...list, rules: {...list.rules, low: true}}).map(({team, place}) => team.name + place), ["Cy1", "Ann2", "Bo2"]);
console.log("Passed: the rules, clocks, sets, innings and places.");

// ---- The service ----
const id = crypto.randomUUID(), game = {game: "basketball", name: "Hawks vs. Owls", teams: pair};
assert.equal((await mf.dispatchFetch(api, {method: "POST", headers: {Origin: "https://example.com"}, body: "{}"})).status, 403);
assert.match((await call("list")).error, /Sign in/);
assert.match((await call("create", {id, board: {...game, name: ""}}, owner)).error, /name/);
assert.equal((await call("create", {id, board: game}, owner)).id, id);
for (const action of ["settings", "helper", "delete"]) assert.match((await call(action, {id, board: game}, other)).error, /available/, action);
assert.match((await call("create", {id, board: game}, other)).error, /available/);
assert.match((await call("constructor", {id}, owner)).error, /Invalid/);

// A page's connection. It remembers everything it hears.
async function join(hello, board = id) {
  const {webSocket: socket, status} = await mf.dispatchFetch(api + "board/" + board, {headers: {Origin: site, Upgrade: "websocket"}});
  assert.equal(status, 101);
  const page = {heard: [], state: {}, closed: false, say: message => socket.send(JSON.stringify(message)),
    async tap(message, tap = crypto.randomUUID()) {
      const answers = page.heard.filter(item => item.tap === tap).length;
      page.say({tap, ...message});
      await eventually(() => page.heard.filter(item => item.tap === tap).length > answers || page.closed, "an answer to a tap");
      return page.heard.findLast(item => item.tap === tap);
    }};
  socket.addEventListener("message", ({data}) => { const message = JSON.parse(data); page.heard.push(message); Object.assign(page.state, message); });
  socket.addEventListener("close", () => { page.closed = true; });
  socket.accept();
  page.say(hello);
  await eventually(() => page.heard.length || page.closed, "a first message");
  return page;
}
const mine = await join({token: tokens[owner]}), viewer = await join({});
const {share} = mine.state;
assert.match(share.code, /^\d{6}$/);
assert.deepEqual(Object.keys(viewer.state).sort(), ["board", "now"], "people watching never get the links or the code");
assert.match((await join({token: tokens[other]})).state.problem, /available/);
assert.match((await join({helper: crypto.randomUUID()})).state.problem, /link/);
assert.match((await join({}, crypto.randomUUID())).state.problem, /available/);
assert.equal((await call("find", {code: share.code.slice(0, 3) + " " + share.code.slice(3)})).id, id);
assert.match((await call("find", {code: "12"})).error, /No scoreboard/);
address = 9;
let slowed;
for (let tries = 0; tries < 20; tries++) slowed = (await call("find", {code: "000000"})).error;
assert.match(slowed, /Wait a minute/, "guessing codes is slow");
address = 0;
const helper = await join({helper: share.helper});
assert.equal(helper.state.share, undefined, "helpers don't get the owner's links");
const scores = page => page.state.board.teams.map(team => team.score);
const tap = crypto.randomUUID();
await mine.tap({move: add(A, 2)}, tap);
await mine.tap({move: add(A, 2)}, tap);
assert.deepEqual(scores(mine), [2, 0], "a tap that is sent twice counts once");
await Promise.all([mine.tap({move: add(B, 3)}), helper.tap({move: add(B, 2)}), helper.tap({move: add(A, 1)})]);
await eventually(() => [mine, helper, viewer].every(page => scores(page).join() === "3,5"), "everyone sees taps made at once");
// Undo takes back only what the page showed.
const stale = mine.state.undo.id;
await helper.tap({move: add(B, 1)});
assert.match((await mine.tap({undo: stale})).refused, /just changed/);
await mine.tap({move: {type: "clock", do: "start"}});
await mine.tap({undo: mine.state.undo.id});
assert.deepEqual(scores(mine), [3, 5]);
assert.ok(mine.state.board.clock.at, "undoing points leaves the clock running");
await mine.tap({move: {type: "fresh"}});
assert.deepEqual(scores(mine), [0, 0]);
await mine.tap({undo: mine.state.undo.id});
assert.deepEqual(scores(mine), [3, 5]);
assert.equal(mine.state.board.clock.at, null);
// People watching can't score.
assert.match((await viewer.tap({move: add(A, 1)}) || viewer.state).problem, /only watch/);
// Settings keep the score, and Undo stops there.
assert.equal((await call("settings", {id, board: {name: "Final", teams: [{id: B, name: "Owls"}, {id: A, name: "Red Hawks", color: "#FF0000"}], rules: {steps: [3, 1]}}}, owner)).error, undefined);
await eventually(() => mine.state.board.name === "Final", "new settings");
assert.deepEqual(mine.state.board.teams.map(({name, score, color}) => [name, score, color]), [["Owls", 5, "#1d4ed8"], ["Red Hawks", 3, "#ff0000"]]);
assert.equal(mine.state.undo, null);
await call("helper", {id}, owner);
await eventually(() => helper.closed && mine.state.share.helper !== share.helper, "the old helper link stops working");
assert.match(helper.state.problem, /turned off/);
assert.equal((await call("list", {}, owner)).boards[0].teams[0].score, 5);
assert.deepEqual((await call("list", {}, other)).boards, []);
console.log("Passed: keeping score together, undo, helpers, TV codes, and scoreboards only their owner can change.");

// ---- The pages ----
const browser = await playwright.chromium.launch(process.env.CHROME ? {executablePath: process.env.CHROME} : {});
const types = {".html": "text/html", ".js": "text/javascript", ".css": "text/css"};
const errors = [], sockets = new Set();
async function open(options, email) {
  const context_ = await browser.newContext({viewport: {width: 1280, height: 900}, deviceScaleFactor: 2, ...options});
  context_.setDefaultTimeout(10000);
  const page = await context_.newPage();
  page.on("pageerror", error => errors.push(error.message));
  await page.routeWebSocket(/scoreboard-api/, route => {
    const socket = new WebSocket(route.url().replace(/^wss:\/\/[^/]+\//, server.href.replace("http", "ws")), {headers: {Origin: site}});
    const early = [];
    sockets.add(route);
    socket.onopen = () => early.splice(0).forEach(data => socket.send(data));
    route.onMessage(data => socket.readyState ? socket.send(data) : early.push(data));
    socket.onmessage = ({data}) => route.send(data);
    socket.onclose = ({code, reason}) => { sockets.delete(route); route.close({code, reason}).catch(() => {}); };
    route.onClose(() => { sockets.delete(route); socket.close(); });
  });
  await page.route("**/*", async route => {
    const request = route.request(), url = new URL(request.url());
    const cors = {"Access-Control-Allow-Origin": site, "Access-Control-Allow-Credentials": "true", "Access-Control-Allow-Headers": "content-type,authorization", "Access-Control-Allow-Methods": "POST,GET"};
    if (url.origin === site) {
      const path = url.pathname === "/" ? "/index.html" : url.pathname;
      return route.fulfill({contentType: types[extname(path)], body: readFileSync("scoreboard-pages" + path)});
    }
    if (request.method() === "OPTIONS") return route.fulfill({status: 204, headers: cors});
    if (url.href === api) {
      const reply = await mf.dispatchFetch(api, {method: "POST", headers: {Origin: site, "CF-Connecting-IP": "10.1.0.1"}, body: request.postData()});
      return route.fulfill({headers: cors, contentType: "application/json", body: await reply.text()});
    }
    if (url.hostname === "script.google.com") return route.fulfill({headers: cors, json: context.doPost({postData: {contents: request.postData()}})});
    if (url.hostname === "signin.charlesmaus.com") {
      return route.fulfill({headers: cors, json: !email ? {signedIn: false} : url.pathname === "/session" ? {signedIn: true, email, token: token(email)} : {signedIn: true}});
    }
    return route.fulfill({status: 404, headers: cors, body: ""});
  });
  return page;
}
const shot = (page, name, options) => process.env.SHOTS && page.screenshot({path: process.env.SHOTS + "/" + name + ".png", ...options});
const phone = {viewport: {width: 390, height: 844}, hasTouch: true, isMobile: true};
const fits = async (page, name) => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), name + " is wider than the screen");

const link = kind => site + "/?" + kind + "=";
const phoneView = await open(phone, owner);
await phoneView.goto(site);
await phoneView.getByRole("link", {name: "Final"}).waitFor();
assert.equal(await phoneView.getByLabel(/^Game/).inputValue(), "basketball");
await phoneView.getByLabel("First team").fill("Riverside");
await phoneView.getByLabel("Second team").fill("Lakeview");
await shot(phoneView, "home-phone", {fullPage: true});
await fits(phoneView, "the list");
await phoneView.getByRole("button", {name: "Create scoreboard"}).click();
await phoneView.getByRole("heading", {name: "Riverside vs. Lakeview"}).waitFor();
await phoneView.getByRole("button", {name: "Show on a TV"}).click();
const code = (await phoneView.locator(".scores-tv-code").textContent()).trim();
await shot(phoneView, "share-phone");
await phoneView.getByRole("button", {name: "Done"}).click();

// A TV opens the short address and types the code.
const tv = await open({viewport: {width: 1920, height: 1080}, deviceScaleFactor: 1});
// Playwright can't follow a made-up redirect, so this goes where the site's _redirects file sends /tv.
const [from, to] = readFileSync("scoreboard-pages/_redirects", "utf8").split(" ");
assert.equal(from, "/tv");
await tv.goto(site + to);
await tv.getByLabel("Code").fill("000000");
await tv.getByRole("button", {name: "Show the scoreboard"}).click();
await tv.getByText("No scoreboard has that code").waitFor();
await tv.getByLabel("Code").fill(code);
await shot(tv, "tv-code");
await tv.getByRole("button", {name: "Show the scoreboard"}).click();
await tv.getByRole("heading", {name: "Riverside", exact: true}).waitFor();
const onTv = () => tv.locator(".tv-score").allTextContents().then(all => all.join("-"));
const press = (page, name) => page.getByRole("button", {name, exact: true}).click();
await press(phoneView, "Add 2 to Riverside");
await eventually(async () => await onTv() === "2-0", "the TV shows a tap");
// Quick taps all count.
await phoneView.evaluate(() => { const node = [...document.querySelectorAll("button")].find(node => node.ariaLabel === "Add 3 to Lakeview"); for (let count = 0; count < 9; count++) node.click(); });
await eventually(async () => await onTv() === "2-27", "nine quick taps");
await phoneView.getByRole("button", {name: "Undo: Lakeview +3"}).click();
await eventually(async () => await onTv() === "2-24", "undo");
await press(phoneView, "Riverside: 2. Type a score");
await phoneView.getByRole("dialog").getByLabel("Score").fill("31");
await press(phoneView, "Set score");
await press(phoneView, "Possession: Riverside");
await press(phoneView, "Raise fouls: Lakeview");
await press(phoneView, "Lower timeouts left: Riverside");
await press(phoneView, "Next quarter");
await press(phoneView, "Set clock");
await phoneView.getByLabel("Minutes").fill("4");
await phoneView.getByLabel("Seconds").fill("37");
await phoneView.getByRole("dialog").getByRole("button", {name: "Set clock"}).click();
await press(phoneView, "Raise fouls: Riverside");
await press(phoneView, "Start");
await tv.locator(".tv-time", {hasText: "4:35"}).waitFor();
await press(phoneView, "Stop");
await tv.getByText("2nd quarter").waitFor();
const stays = async name => assert.ok(await tv.evaluate(() => {
  const whole = document.documentElement, inside = node => { const box = node.getBoundingClientRect(); return box.top >= -1 && box.left >= -1 && box.bottom <= innerHeight + 1 && box.right <= innerWidth + 1; };
  return whole.scrollHeight <= innerHeight && whole.scrollWidth <= innerWidth && [...document.querySelectorAll(".tv-score, .tv h2, .tv-extras, .tv-time, .tv-sets, .tv-list li")].every(inside);
}), name + " fits the TV");
await stays("basketball");
await shot(tv, "tv-basketball");
await phoneView.evaluate(() => scrollTo(0, 0));
await shot(phoneView, "keeper-phone");
await fits(phoneView, "the scorekeeper's page");
assert.deepEqual(await phoneView.evaluate(() => [...document.querySelectorAll(".keeper-team")].flatMap(card => [...card.querySelectorAll("button")].filter(node => node.getBoundingClientRect().right > card.getBoundingClientRect().right - 4).map(node => node.ariaLabel))), [], "buttons stay inside their team's box");
assert.ok(await phoneView.evaluate(() => [...document.querySelectorAll(".keeper-stepper span")].every(node => node.scrollWidth <= node.clientWidth)), "labels fit between their buttons");

// Taps made without a connection wait, then all count once.
const helperPage = await open(phone);
await phoneView.getByRole("button", {name: "Helpers"}).click();
await shot(phoneView, "helpers-phone");
await phoneView.getByRole("button", {name: "Done"}).click();
const party = new URL(phoneView.url()).searchParams.get("open");
const secret = (await join({token: tokens[owner]}, party)).state.share.helper;
await helperPage.goto(link("help") + party + "#" + secret);
await press(helperPage, "Add 1 to Lakeview");
await eventually(async () => await onTv() === "31-25", "a helper scores");
assert.equal(await helperPage.getByRole("button", {name: "Settings"}).count(), 0);
assert.equal(await helperPage.locator(".site-header").isVisible(), false);
for (const route of [...sockets]) route.close({code: 1012, reason: "Restart"});
await phoneView.getByText("Reconnecting").waitFor();
await press(phoneView, "Add 2 to Riverside");
await press(phoneView, "Add 2 to Riverside");
await phoneView.getByRole("button", {name: "Riverside: 35. Type a score"}).waitFor();
await eventually(async () => await onTv() === "35-25", "taps made while reconnecting");
await eventually(async () => await phoneView.getByText("Reconnecting").count() === 0, "back online");
// The clock running out shows on the TV.
await press(phoneView, "Set clock");
await phoneView.getByLabel("Minutes").fill("0");
await phoneView.getByLabel("Seconds").fill("1");
await phoneView.getByRole("dialog").getByRole("button", {name: "Set clock"}).click();
await press(phoneView, "Start");
await tv.locator(".tv-over", {hasText: "0:00"}).waitFor();
await phoneView.getByRole("button", {name: "Start", exact: true}).waitFor();
await press(phoneView, "End game");
await phoneView.getByRole("dialog").getByRole("button", {name: "End game"}).click();
await tv.getByText("Winner").waitFor();
await stays("the final score");
await tv.waitForTimeout(700);
await shot(tv, "tv-final");

// Settings, on a computer.
const desk = await open({}, owner);
await desk.goto(link("open") + party);
await press(desk, "Settings");
await shot(desk, "settings");
await desk.getByRole("textbox", {name: "Name"}).nth(1).fill("<img src=x onerror=alert(1)>");
await desk.getByRole("dialog").getByRole("button", {name: "Save"}).click();
await tv.getByText("<img src=x").waitFor();
assert.equal(await tv.locator("img").count(), 0);

// Volleyball and baseball, then a list, each made on the page.
async function create(name, fill) {
  await desk.goto(site);
  await desk.getByLabel(/^Game/).selectOption(name);
  await fill();
  await desk.getByRole("button", {name: "Create scoreboard"}).click();
  await desk.locator(".keeper").waitFor();
  await desk.getByText(/^\d+ watching$/).waitFor();
  await tv.goto(link("screen") + new URL(desk.url()).searchParams.get("open"));
  await tv.locator(".tv").waitFor();
}
const typeScore = async (team, score) => {
  await desk.getByRole("button", {name: new RegExp("^" + team + ": .*Type a score$")}).click();
  await desk.getByRole("dialog").getByLabel("Score").fill(String(score));
  await press(desk, "Set score");
};
await create("volleyball", async () => { await desk.getByLabel("First team").fill("Setters"); await desk.getByLabel("Second team").fill("Net Gains Volleyball Club"); });
await typeScore("Setters", 25);
await typeScore("Net Gains Volleyball Club", 20);
await desk.getByText("Setters wins this set, 25–20.").waitFor();
await press(desk, "Start the next set");
await typeScore("Setters", 9);
await press(desk, "Serving: Setters");
await tv.getByText("Set 2", {exact: true}).waitFor();
await eventually(async () => await onTv() === "9-0", "set 2");
await stays("volleyball");
await shot(tv, "tv-volleyball");
await shot(desk, "keeper-volleyball");
await create("baseball", async () => {});
await press(desk, "Strike");
await press(desk, "Out");
await tv.getByText("Top 1st").waitFor();
await stays("baseball");
await shot(tv, "tv-baseball");
await create("list", () => desk.getByLabel(/^Players or teams/).fill(["Priya", "Leo", "Sam", "Ava", "Noah", "Zoe"].join("\n")));
for (const [name, score] of [["Priya", 45], ["Leo", 60], ["Sam", 45], ["Ava", 25], ["Noah", 80], ["Zoe", 10]]) await typeScore(name, score);
await press(desk, "Add 5 to Zoe");
await eventually(async () => (await tv.locator(".tv-list li").allTextContents()).join() === "1Noah80,2Leo60,3Priya45,3Sam45,5Ava25,6Zoe15", "the TV sorts players");
await stays("a list");
await shot(tv, "tv-list");
await shot(desk, "keeper-list");
// The longest list still fits.
await create("list", () => desk.getByLabel(/^Players or teams/).fill(Array.from({length: 40}, (_, index) => "Player number " + (index + 1)).join("\n")));
await stays("40 players");
await shot(tv, "tv-40");
for (const [name, size] of [["small", {width: 1024, height: 768}], ["portrait", {width: 1080, height: 1920}]]) {
  await tv.setViewportSize(size);
  await tv.goto(link("screen") + id);
  await tv.locator(".tv").waitFor();
  await stays("a " + name + " screen");
  await shot(tv, "tv-" + name);
}

// On phones: watching, and the owner's page in dark mode.
const watcher = await open(phone);
await watcher.goto(link("screen") + party);
await watcher.locator(".tv-score").first().waitFor();
await fits(watcher, "watching on a phone");
await shot(watcher, "watch-phone");
records.set("theme." + context.emailDigest_(owner), "dark");
await phoneView.goto(desk.url());
await phoneView.waitForFunction(() => document.documentElement.dataset.theme === "dark");
await phoneView.locator(".keeper-list").waitFor();
await fits(phoneView, "a list on a phone");
await shot(phoneView, "keeper-list-dark");
await phoneView.getByRole("link", {name: "← All scoreboards"}).click();
await phoneView.getByRole("link", {name: "Riverside vs. Lakeview"}).waitFor();

// Deleting closes every open page and the code.
await desk.goto(link("open") + party);
await press(desk, "Settings");
await press(desk, "Delete scoreboard");
await desk.getByRole("dialog").getByRole("button", {name: "Delete scoreboard"}).click();
await watcher.getByText("This scoreboard was deleted.").waitFor();
await desk.getByRole("heading", {name: "Your scoreboards"}).waitFor();
assert.match((await call("find", {code})).error, /No scoreboard/);
const stranger = await open({});
await stranger.goto(site);
await stranger.getByText("Scoreboard is invite-only.").waitFor();
assert.deepEqual(errors, []);

// Taking the app away closes scoreboards to new viewers. Losing touch with Apps Script doesn't.
const fresh = () => { tokens[owner] = token(owner); return call("list", {}, owner); };
await fresh();
change(owner, {scoreboardInvited: false});
assert.match((await join({})).state.problem, /right now/);
change(owner, {scoreboardInvited: true});
assert.ok((await fresh()).boards.length);
backend = false;
assert.ok((await join({})).state.board);
await browser.close();
await mf.dispose();
console.log("Passed: scoring on a phone, the TV, helpers, reconnecting, every kind of game, and deleting.");
