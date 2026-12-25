// Runs the real Worker, Apps Script code and pages together. Only Google is replaced.
// Run npm ci in forms, then npm test. Set CHROME to a browser path if Playwright's own isn't installed,
// and SHOTS to a folder to save pictures of each page.
import {Miniflare, Response as MfResponse} from "miniflare";
import {createRequire} from "node:module";
import {readFileSync} from "node:fs";
import {extname} from "node:path";
import {fileURLToPath} from "node:url";
import assert from "node:assert/strict";
process.chdir(fileURLToPath(new URL("..", import.meta.url)));
const require = createRequire(import.meta.url);
const {context, records} = require("../verify-sessions.cjs");
let playwright;
try { playwright = require("playwright"); } catch { playwright = createRequire(process.cwd() + "/document-pages/package.json")("playwright-core"); }

const site = "https://forms.charlesmaus.com", api = "https://forms-api.charlesmaus.com/";
let backend = true;
const mf = new Miniflare({modules: true, modulesRules: [{type: "ESModule", include: ["**/*.js"]}], rootPath: "forms", scriptPath: "worker.js",
  compatibilityDate: "2026-01-01", bindings: {SITE: site, SESSION_API: "https://script.google.com/macros/s/test/exec"},
  durableObjects: {FORMS: {className: "Form", useSQLite: true}, LIBRARIES: {className: "Library", useSQLite: true}},
  async outboundService(request) {
    if (!backend) return new MfResponse("down", {status: 503});
    return MfResponse.json(context.doPost({postData: {contents: await request.text()}}));
  }});

const change = (email, values) => {
  const key = context.platformUserKey_(email);
  records.set(key, JSON.stringify({email, ...JSON.parse(records.get(key) || "{}"), ...values}));
};
const owner = "forms-maker@example.com", other = "forms-other@example.com";
for (const email of [owner, other]) change(email, {formsInvited: true, spreadsheetInvited: true, checklistInvited: true});
const until = () => Date.now() + 3600000;
const token = email => context.newAppSession_(email, "forms", until(), "browser").token;
const tokens = {[owner]: token(owner), [other]: token(other)};
const call = async (action, value, email, headers = {}) => (await mf.dispatchFetch(api, {method: "POST",
  headers: {Origin: site, "Content-Type": "application/json", ...headers}, body: JSON.stringify({action, value, token: tokens[email], phone: false})})).json();

// ---- The service ----
const id = crypto.randomUUID();
const signup = {kind: "signup", title: "Potluck", questions: [
  {id: "aaaaaaaa", type: "short", title: "Name", required: true},
  {id: "bbbbbbbb", type: "choice", title: "Bring", required: true, options: [{id: "cccccccc", text: "Salad", spots: 1}, {id: "dddddddd", text: "Drinks"}]}]};
assert.equal((await mf.dispatchFetch(api, {method: "POST", headers: {Origin: "https://example.com"}, body: "{}"})).status, 403);
assert.match((await call("list")).error, /Sign in/);
let saved = await call("save", {id, revision: null, open: false, form: signup}, owner);
assert.equal(saved.closed, "off");
assert.equal((await call("read", {id})).form.questions, undefined);
assert.match((await call("submit", {id, key: crypto.randomUUID(), answers: {}})).error, /closed/);
assert.match((await call("save", {id, revision: null, open: true, form: signup}, owner)).error, /changed somewhere else/);
for (const action of ["get", "results", "clear", "delete"]) assert.match((await call(action, {id}, other)).error, /available/, action);
assert.match((await call("save", {id, revision: saved.revision, open: true, form: signup}, other)).error, /available/);
assert.deepEqual((await call("list", {}, other)).forms, []);
saved = await call("save", {id, revision: saved.revision, open: true, form: signup}, owner);
const read = await call("read", {id});
assert.equal(read.form.questions[1].options[0].left, 1);
const first = crypto.randomUUID();
const send = (answers, key = crypto.randomUUID(), form = id) => call("submit", {id: form, key, answers});
assert.deepEqual(Object.keys((await send({})).fields), ["aaaaaaaa", "bbbbbbbb"]);
// Two people going for the last spot at the same moment.
const race = await Promise.all([send({aaaaaaaa: "Ann", bbbbbbbb: "cccccccc"}, first), send({aaaaaaaa: "Bo", bbbbbbbb: "cccccccc"})]);
assert.deepEqual(race.map(reply => Boolean(reply.sent)).sort(), [false, true]);
assert.match(race.find(reply => reply.error).fields.bbbbbbbb, /filled up/);
assert.ok((await send({aaaaaaaa: "=1+1", bbbbbbbb: "dddddddd", zzzzzzzz: "extra"}, first)).sent);
assert.match((await send({aaaaaaaa: "Cy", bbbbbbbb: "eeeeeeee"})).fields.bbbbbbbb, /Choose again/);
assert.ok((await send({aaaaaaaa: "Di", bbbbbbbb: "dddddddd"})).sent);
// A removed question and choice keep their names in the results.
const edited = structuredClone(signup);
edited.questions.shift();
edited.questions[0].options.shift();
saved = await call("save", {id, revision: saved.revision, open: true, form: edited}, owner);
let results = await call("results", {id}, owner);
assert.equal(results.retired.questions[0].title, "Name");
assert.equal(results.retired.options.cccccccc, "Salad");
await call("remove", {id, answer: results.answers[0].id}, owner);
const before = results.count;
results = await call("results", {id}, owner);
assert.equal(results.count, before - 1);
saved = await call("save", {id, revision: saved.revision, open: true, form: {...edited, limit: results.count}}, owner);
assert.equal((await call("read", {id})).closed, "full");
saved = await call("save", {id, revision: saved.revision, open: true, form: {...edited, closes: "2020-01-01T00:00:00Z"}}, owner);
assert.equal((await call("read", {id})).closed, "time");
for (const bad of [{...signup, title: ""}, {...signup, kind: "x"}, {...signup, questions: [signup.questions[0], signup.questions[0]]},
  {...signup, questions: [{id: "aaaaaaaa", type: "choice", title: "A", options: []}]}, {...signup, limit: 1.5}, {...signup, closes: "soon"}, null]) {
  assert.ok((await call("save", {id: crypto.randomUUID(), revision: null, form: bad}, owner)).error, JSON.stringify(bad));
}
console.log("Passed: owner-only forms, open and closed forms, the last spot, required answers and removed questions.");

const quizId = crypto.randomUUID();
const quiz = {kind: "quiz", title: "Quiz", showScore: true, showAnswers: true, questions: [
  {id: "aaaaaaaa", type: "short", title: "Capital of France", accept: ["Paris"], points: 2},
  {id: "bbbbbbbb", type: "checks", title: "Even", options: [{id: "cccccccc", text: "2", correct: true}, {id: "dddddddd", text: "4", correct: true}, {id: "eeeeeeee", text: "5"}]},
  {id: "ffffffff", type: "number", title: "6 × 7", accept: ["42"]}, {id: "gggggggg", type: "long", title: "Comments"}]};
let quizSaved = await call("save", {id: quizId, revision: null, open: true, form: quiz}, owner);
const publicQuiz = await call("read", {id: quizId});
assert.doesNotMatch(JSON.stringify(publicQuiz), /Paris|correct|accept/);
const taker = crypto.randomUUID();
const graded = await send({aaaaaaaa: " paris ", bbbbbbbb: ["cccccccc"], ffffffff: 42}, taker, quizId);
assert.deepEqual([graded.score.points, graded.score.total], [3, 4]);
assert.equal((await send({aaaaaaaa: "Rome"}, taker, quizId)).score.points, 3, "a sent quiz can't be changed");
quizSaved = await call("save", {id: quizId, revision: quizSaved.revision, open: true, form: {...quiz, showAnswers: false}}, owner);
assert.equal((await call("read", {id: quizId, key: taker})).receipt.score.key, undefined);
console.log("Passed: quiz scoring, with the right answers kept from people until they answer.");

// ---- The pages ----
const browser = await playwright.chromium.launch(process.env.CHROME ? {executablePath: process.env.CHROME} : {});
const types = {".html": "text/html", ".js": "text/javascript", ".css": "text/css"};
const uploads = [];
const errors = [];
async function open(options, email) {
  const page = await browser.newPage({viewport: {width: 1280, height: 900}, deviceScaleFactor: 2, ...options});
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (/Content Security|Uncaught/.test(message.text())) errors.push(message.text()); });
  await page.route("**/*", async route => {
    const request = route.request(), url = new URL(request.url());
    const cors = {"Access-Control-Allow-Origin": site, "Access-Control-Allow-Credentials": "true", "Access-Control-Allow-Headers": "content-type,authorization", "Access-Control-Allow-Methods": "POST,GET,PATCH"};
    if (url.origin === site) {
      const path = url.pathname === "/" ? "/index.html" : url.pathname;
      return route.fulfill({contentType: types[extname(path)], body: readFileSync("forms-pages" + path)});
    }
    if (request.method() === "OPTIONS") return route.fulfill({status: 204, headers: cors});
    if (url.href === api) {
      const reply = await mf.dispatchFetch(api, {method: "POST", headers: {Origin: site}, body: request.postData()});
      return route.fulfill({headers: cors, contentType: "application/json", body: await reply.text()});
    }
    if (url.hostname === "script.google.com") return route.fulfill({headers: cors, json: context.doPost({postData: {contents: request.postData()}})});
    if (url.hostname === "signin.charlesmaus.com") {
      return route.fulfill({headers: cors, json: !email ? {signedIn: false} : url.pathname === "/session" ? {signedIn: true, email, token: token(email)}
        : url.pathname === "/google" ? {signedIn: true, token: "google", expires: until()} : {signedIn: true}});
    }
    if (url.hostname === "www.googleapis.com") {
      if (request.method() === "GET") return route.fulfill({headers: cors, json: {id: "sheet1", trashed: false}});
      uploads.push({method: request.method(), body: request.postDataBuffer().toString()});
      return route.fulfill({headers: cors, json: {id: "sheet1"}});
    }
    return route.fulfill({status: 404, headers: cors, body: ""});
  });
  return page;
}
const shot = (page, name, options) => process.env.SHOTS && page.screenshot({path: process.env.SHOTS + "/" + name + ".png", ...options});
const phone = {viewport: {width: 390, height: 844}, hasTouch: true, isMobile: true};
const fits = async (page, name) => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), name + " is wider than the screen");

const maker = await open({}, owner);
await maker.goto(site);
await maker.getByRole("link", {name: "Potluck"}).waitFor();
await maker.waitForFunction(() => document.querySelector('[data-app-link="forms"][aria-current]'));
await shot(maker, "library");
await maker.getByRole("button", {name: /^Sign-up/}).click();
await maker.getByRole("textbox", {name: "Title", exact: true}).fill("Neighborhood potluck");
await maker.getByLabel("Description (optional)").fill("Saturday at 5 PM in the park.");
await maker.getByRole("textbox", {name: "Question 2", exact: true}).fill("What will you bring?");
const options = maker.getByRole("textbox", {name: /^Choice/});
await options.nth(0).fill("Salad");
await maker.getByLabel("Spots").nth(0).fill("1");
await options.nth(1).fill("Drinks");
await options.nth(1).press("Enter");
await options.nth(2).fill("Dessert");
await maker.getByRole("button", {name: "Rating", exact: true}).click();
await maker.keyboard.type("How excited are you?");
await shot(maker, "builder", {fullPage: true});
await maker.getByRole("button", {name: "Remove: Question 3"}).click();
await maker.getByRole("button", {name: "Undo"}).click();
assert.equal(await maker.getByRole("textbox", {name: "Question 3", exact: true}).inputValue(), "How excited are you?");
await maker.getByRole("button", {name: "Preview"}).click();
await maker.getByRole("dialog").getByText("1 spot left").waitFor();
await maker.getByRole("button", {name: "Close", exact: true}).click();
await maker.getByRole("button", {name: "Open for answers"}).click();
const address = await maker.getByRole("textbox", {name: "Link"}).inputValue();
await shot(maker, "share");
await maker.getByRole("button", {name: "Done"}).click();
assert.equal(await maker.locator("#save").textContent(), "Saved");

const guest = await open(phone);
await guest.goto(address);
await guest.getByRole("heading", {name: "Neighborhood potluck"}).waitFor();
assert.equal(await guest.locator(".site-header").isVisible(), false);
await fits(guest, "answer page");
await guest.getByRole("button", {name: "Send answers"}).click();
await guest.getByText("Answer this question.").first().waitFor();
await guest.getByLabel("Your name").fill("Dana");
await guest.getByText("Salad").click();
await guest.locator(".form-rating label").nth(3).click();
await shot(guest, "answer-phone", {fullPage: true});

// Someone else takes the spot first. Nothing typed is lost.
const rival = await open({});
await rival.goto(address);
await rival.getByLabel("Your name").fill("Eli");
await rival.getByText("Salad").click();
await shot(rival, "answer-computer", {fullPage: true});
await rival.getByRole("button", {name: "Send answers"}).click();
await rival.getByText("Your answers were sent").waitFor();
await guest.getByRole("button", {name: "Send answers"}).click();
await guest.locator(".form-status", {hasText: "filled up"}).waitFor();
assert.equal(await guest.getByLabel("Your name").inputValue(), "Dana");
assert.equal(await guest.getByText("Full", {exact: true}).isVisible(), true);
await guest.getByText("Dessert").click();
await guest.getByRole("button", {name: "Send answers"}).click();
await guest.getByText("Your answers were sent").waitFor();
await guest.getByRole("button", {name: "Send another answer"}).click();
await guest.getByLabel("Your name").fill("=HYPERLINK(1)");
await guest.getByText("Drinks").click();
await guest.getByRole("button", {name: "Send answers"}).click();
await guest.getByText("Your answers were sent").waitFor();

await maker.getByRole("tab", {name: /Answers/}).click();
await maker.getByRole("heading", {name: "What will you bring?"}).waitFor();
await maker.getByText("3 answers").first().waitFor();
await maker.getByRole("button", {name: "Save to Google Sheets"}).click();
await maker.getByText("Saved 3 answers to Google Sheets.").waitFor();
assert.equal(await maker.getByRole("link", {name: "Open in Spreadsheet"}).getAttribute("href"), "https://spreadsheet.charlesmaus.com/?sheet=sheet1");
assert.match(uploads[0].body, /"'=HYPERLINK\(1\)"/);
await shot(maker, "answers", {fullPage: true});
await maker.getByRole("button", {name: "Update the Google Sheet"}).click();
await maker.getByRole("button", {name: "Update", exact: true}).click();
await maker.waitForFunction(() => !document.querySelector("#dialog").open);
assert.deepEqual(uploads.map(item => item.method), ["POST", "PATCH"]);
const [file] = await Promise.all([maker.waitForEvent("download"), maker.getByRole("button", {name: "Download CSV"}).click()]);
assert.equal(file.suggestedFilename(), "Neighborhood potluck answers.csv");
await maker.getByRole("button", {name: "Each person"}).click();
await maker.getByText("Eli").click();
await maker.getByText("Salad").waitFor();
await maker.getByRole("button", {name: "Delete this answer"}).click();
await maker.getByRole("button", {name: "Delete", exact: true}).last().click();
await maker.locator("strong", {hasText: "Eli"}).waitFor({state: "detached"});

// Settings, unsaved changes and closing.
await maker.getByRole("tab", {name: "Settings"}).click();
await maker.getByLabel(/change their answers/).check();
await shot(maker, "settings");
await maker.getByRole("button", {name: "Save changes"}).click();
await maker.getByText("Saved.", {exact: true}).waitFor();
await guest.reload();
await guest.getByRole("button", {name: "Change your answers"}).click();
assert.equal(await guest.getByLabel("Your name").inputValue(), "=HYPERLINK(1)");
await guest.getByLabel("Your name").fill("Fay");
await guest.getByRole("button", {name: "Save changes"}).click();
await guest.getByText("Your answers were sent").waitFor();
await maker.getByRole("button", {name: "Close form"}).click();
await maker.getByText(/^Closed\./).waitFor();
await guest.evaluate(() => localStorage.clear());
await guest.reload();
await guest.getByText("isn’t open for answers").waitFor();

// A quiz, taken in the browser.
quizSaved = await call("get", {id: quizId}, owner);
await call("save", {id: quizId, revision: quizSaved.revision, open: true, form: quiz}, owner);
await guest.goto(site + "/?form=" + quizId);
await guest.getByLabel("Capital of France").fill("Rome");
await guest.getByRole("button", {name: "Send answers"}).click();
await guest.getByText("You scored 0 out of 4").waitFor();
await guest.getByText("Correct answer: Paris").waitFor();
await shot(guest, "quiz-phone", {fullPage: true});

// The phone layout for the person making forms, in dark mode.
records.set("theme." + context.emailDigest_(owner), "dark");
const pocket = await open(phone, owner);
await pocket.goto(site);
await pocket.getByRole("link", {name: "Neighborhood potluck"}).waitFor();
await fits(pocket, "library");
await shot(pocket, "library-phone");
for (const tab of ["questions", "settings", "answers"]) {
  await pocket.goto(address.replace("form=", "open=") + "&tab=" + tab);
  await pocket.locator("#panel .card").first().waitFor();
  await pocket.waitForFunction(() => document.documentElement.dataset.theme === "dark");
  await fits(pocket, tab);
  await shot(pocket, tab + "-phone", {fullPage: true});
}
await pocket.goBack();
await pocket.goBack();
assert.deepEqual(errors, []);

// Taking Forms away from the owner closes their forms. Losing touch with Apps Script doesn't.
// A new session clears what the service remembers about the owner.
const fresh = () => { tokens[owner] = token(owner); return call("list", {}, owner); };
await fresh();
change(owner, {formsInvited: false});
assert.match((await call("read", {id: quizId})).error, /right now/);
change(owner, {formsInvited: true});
assert.ok((await fresh()).forms.length);
backend = false;
assert.equal((await call("read", {id: quizId})).form.title, "Quiz");
await browser.close();
await mf.dispose();
console.log("Passed: making, sharing, answering, scoring, saving to Google Sheets and closing forms, on a computer and a phone.");
