// Drives Flashcards in a browser against the real Apps Script code. Google and the sign-in service are replaced.
// Install document-pages first, then run node auth/flashcards-test.mjs. Set SHOTS to a folder for screenshots.
import {createRequire} from "node:module";
import {existsSync, readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {deflateRawSync} from "node:zlib";
import assert from "node:assert/strict";
const root = fileURLToPath(new URL("..", import.meta.url));
process.chdir(root);
const require = createRequire(import.meta.url);
const {chromium} = createRequire(root + "document-pages/package.json")("playwright-core");
const {context: backend, records} = require("../verify-sessions.cjs");
const email = "cards-browser@example.com";
records.set(backend.platformUserKey_(email), JSON.stringify({email, flashcardsInvited: true, planningInvited: true, moneyInvited: true}));
const key = backend.planningPrefix_(email) + "note";
records.set(key, JSON.stringify({id: "note", kind: "note", title: "Capitals", body: "France: Paris\nJapan: Tokyo\nKenya: Nairobi\nPeru: Lima"}));

function docx(xml) {
  const name = Buffer.from("word/document.xml"), data = Buffer.from(xml), packed = deflateRawSync(data);
  const local = Buffer.alloc(30), entry = Buffer.alloc(46), end = Buffer.alloc(22);
  local.writeUInt32LE(0x04034b50); local.writeUInt16LE(8, 8); local.writeUInt16LE(name.length, 26);
  entry.writeUInt32LE(0x02014b50); entry.writeUInt16LE(8, 10); entry.writeUInt32LE(packed.length, 20);
  entry.writeUInt32LE(data.length, 24); entry.writeUInt16LE(name.length, 28);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10);
  end.writeUInt32LE(46 + name.length, 12); end.writeUInt32LE(30 + name.length + packed.length, 16);
  return Buffer.concat([local, name, packed, entry, name, end]);
}
const p = text => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`;
const word = docx(`<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${p("Chapter one")}${p("")}
  <w:tbl><w:tr><w:tc>${p("osmosis")}</w:tc><w:tc>${p("movement of water")}</w:tc></w:tr></w:tbl>
  ${p("What is ATP?")}${p("The cell’s energy: a molecule")}</w:body></w:document>`);

const origin = "https://flashcards.charlesmaus.com";
const browser = await chromium.launch({headless: true, ...(process.env.CHROME && {executablePath: process.env.CHROME})});
const errors = [];
let offline = false;
async function open(options = {}) {
  const context = await browser.newContext(options);
  context.setDefaultTimeout(10000);
  await context.route("**/*", route => {
    const request = route.request(), url = new URL(request.url());
    const headers = {"Access-Control-Allow-Origin": origin, "Access-Control-Allow-Credentials": "true", "Access-Control-Allow-Headers": "*, Authorization, Content-Type"};
    if (request.method() === "OPTIONS") return route.fulfill({status: 204, headers});
    if (url.hostname === "script.google.com") return offline ? route.abort() : route.fulfill({headers, json: backend.doPost({postData: {contents: request.postData()}})});
    if (url.hostname === "signin.charlesmaus.com") {
      const session = url.pathname === "/session" ? backend.newAppSession_(email, "flashcards", Date.now() + 3600000, "test") : {};
      return route.fulfill({headers, json: {signedIn: true, ...session, ...(url.pathname === "/google" && {token: "google-token", expires: Date.now() + 3600000}),
        ...(url.pathname === "/access" && backend.platformAppAccess_(email))}});
    }
    if (url.pathname === "/picker.html") return route.fulfill({contentType: "text/html",
      body: `<script>const q=new URLSearchParams(location.hash.slice(1));if(q.get("app")==="flashcards")opener.postMessage({type:"cm-drive-pick",nonce:q.get("nonce"),id:"doc"},"${origin}");setTimeout(close,200)</script>`});
    if (url.hostname === "www.googleapis.com") {
      assert.equal(request.headers().authorization, "Bearer google-token");
      return route.fulfill({headers, body: word});
    }
    const path = "flashcards-pages" + (url.pathname === "/" ? "/index.html" : url.pathname);
    if (url.origin !== origin || !existsSync(path)) return route.fulfill({status: 404});
    return route.fulfill({path});
  });
  const page = await context.newPage();
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(origin);
  await page.locator("#library").waitFor();
  return page;
}
const shot = async (page, name) => { if (process.env.SHOTS) await page.screenshot({path: process.env.SHOTS + "/" + name + ".png"}); };
const deckOf = title => backend.flashcardsRequest_({email}, "flashcards-list").decks.find(deck => deck.title === title);
try {
  const page = await open({viewport: {width: 1280, height: 860}, deviceScaleFactor: 2});
  await page.getByText("Make your first deck").waitFor();
  // How text is read.
  const read = text => page.evaluate(value => makeCards.fromText(value), text);
  const pairs = async text => (await read(text)).cards.map(card => [card.front, card.back]);
  assert.deepEqual(await pairs("1. cat: gato\n- dog - perro\nbird – pájaro\nfish\tpez\twater\nuno = one"),
    [["cat", "gato"], ["dog", "perro"], ["bird", "pájaro"], ["fish", "pez · water"], ["uno", "one"]]);
  assert.deepEqual(await pairs("Q: Capital of Peru?\nA: Lima\n\nWho wrote Hamlet?\nShakespeare\n\nWhat is 2+2? 4\n\nphotosynthesis\nPlants make food\nfrom light"),
    [["Capital of Peru?", "Lima"], ["Who wrote Hamlet?", "Shakespeare"], ["What is 2+2?", "4"], ["photosynthesis", "Plants make food\nfrom light"]]);
  assert.deepEqual(await read("Just a title\n\nMeet at 10:30"), {cards: [], skipped: 2});
  assert.deepEqual(await page.evaluate(async () => makeCards.fromText(await makeCards.fromFile(new File(['"a, b",c\nd,"e ""f"""'], "x.csv"))).cards),
    [{front: "a, b", back: "c"}, {front: "d", back: 'e "f"'}]);
  // Make a deck from a note, then add from a Word file and a Google Doc.
  await page.getByRole("button", {name: "New deck"}).click();
  await page.locator("#maker summary").click();
  await page.locator("#from-note").selectOption({label: "Capitals"});
  await page.getByRole("button", {name: "Add 4 cards"}).waitFor();
  await shot(page, "make");
  await page.getByRole("button", {name: "Add 4 cards"}).click();
  assert.equal(await page.locator("#rows li").count(), 4);
  await shot(page, "editor");
  await page.getByRole("button", {name: "Save deck"}).click();
  await page.locator("#decks").getByText("Capitals").waitFor();
  await page.getByRole("button", {name: "New deck"}).click();
  await page.getByLabel("Deck name").fill("Biology");
  await page.locator("#maker summary").click();
  await page.locator("#file").setInputFiles({name: "bio.docx", mimeType: "application/octet-stream", buffer: word});
  await page.getByRole("button", {name: "Add 2 cards"}).waitFor();
  await page.locator("#source").fill("");
  await page.locator("#add-made:disabled").waitFor();
  await page.getByRole("button", {name: "Google Doc"}).click();
  await page.getByRole("button", {name: "Add 2 cards"}).click();
  await page.getByRole("button", {name: "Cancel"}).click();
  await page.getByRole("button", {name: "Discard changes"}).waitFor();
  await page.getByRole("button", {name: "Save deck"}).click();
  await page.locator("#decks").getByText("Biology").waitFor();
  assert.equal(deckOf("Biology").cards.map(card => card.front).join(), "osmosis,What is ATP?");
  await shot(page, "decks");
  // Study: miss the first card once, then know everything.
  await page.getByRole("button", {name: "Study Capitals"}).click();
  await page.keyboard.press("Space");
  await page.getByRole("button", {name: "Got it"}).waitFor();
  await shot(page, "study");
  await page.keyboard.press("1");
  for (let left = 4; left; left--) {
    await page.getByRole("button", {name: "Show answer"}).click();
    await page.getByRole("button", {name: "Got it"}).click();
  }
  await page.getByText("Round done: 4 cards studied").waitFor();
  assert.equal(await page.locator(".missed li").count(), 1);
  await page.getByRole("button", {name: "Take a quiz"}).click();
  const quiz = page.locator("#stage");
  const answers = {France: "Paris", Japan: "Tokyo", Kenya: "Nairobi", Peru: "Lima"};
  for (let index = 0; index < 4; index++) {
    const question = await quiz.locator(".side p").textContent();
    assert.equal(await quiz.locator(".choices button").count(), 4);
    const wrong = Object.values(answers).find(answer => answer !== answers[question]);
    await quiz.getByRole("button", {name: index ? answers[question] : wrong, exact: true}).click();
    if (!index) await shot(page, "quiz");
    await quiz.getByRole("button", {name: index < 3 ? "Next" : "See score"}).click();
  }
  await page.getByText("You got 3 of 4 right (75%)").waitFor();
  await shot(page, "score");
  // Typed answers ignore capitals and accents. The Back button returns to the decks.
  await page.getByRole("button", {name: "New quiz"}).click();
  await page.getByLabel("Answer by").selectOption("typed");
  await page.getByLabel("Your answer").fill(" " + answers[await quiz.locator(".side p").textContent()].toUpperCase() + "!");
  await page.getByRole("button", {name: "Check"}).click();
  await page.getByText("Correct.").waitFor();
  await page.getByRole("button", {name: "Next"}).click();
  await page.goBack();
  await page.locator("#library").waitFor();
  await page.waitForFunction(() => !Object.keys(JSON.parse(localStorage.getItem("cm-flashcards.pending.cards-browser@example.com") || "{}")).length);
  assert.ok(deckOf("Capitals").cards.every(card => card.due));
  // Results made while offline are saved the next time.
  await page.getByRole("button", {name: "Study Biology"}).click();
  offline = true;
  await page.getByRole("button", {name: "Show answer"}).click();
  await page.getByRole("button", {name: "Got it"}).click();
  await page.getByRole("button", {name: "Back to decks"}).click();
  await page.getByText("Your study results aren’t saved yet").waitFor();
  assert.equal(deckOf("Biology").cards.filter(card => card.step === 1).length, 0);
  offline = false;
  await page.reload();
  await page.locator("#decks").getByText("1 ready").first().waitFor();
  assert.equal(deckOf("Biology").cards.filter(card => card.step === 1).length, 1);
  // Edit and delete.
  await page.getByRole("button", {name: "Edit Biology"}).click();
  await page.getByRole("button", {name: "Remove this card"}).first().click();
  await page.getByRole("button", {name: "Save deck"}).click();
  await page.locator("#editor").waitFor({state: "hidden"});
  assert.equal(deckOf("Biology").cards.length, 1);
  await page.getByRole("button", {name: "Edit Biology"}).click();
  await page.getByRole("button", {name: "Delete deck"}).click();
  await page.getByRole("button", {name: "Click again to delete"}).click();
  await page.locator("#editor").waitFor({state: "hidden"});
  assert.equal(deckOf("Biology"), undefined);
  // Phones, light and dark.
  const phone = await open({viewport: {width: 390, height: 844}, deviceScaleFactor: 2, hasTouch: true, isMobile: true});
  const fits = async name => {
    assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name + " fits a phone");
    await shot(phone, "phone-" + name);
  };
  await fits("decks");
  await phone.getByRole("button", {name: "Quiz Capitals"}).tap();
  await fits("quiz");
  await phone.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
  await phone.getByRole("button", {name: "Back to decks"}).tap();
  await phone.getByRole("button", {name: "Study Capitals"}).tap();
  await phone.getByRole("button", {name: "Show answer"}).tap();
  await fits("study-dark");
  await phone.getByRole("button", {name: "Back to decks"}).tap();
  await phone.getByRole("button", {name: "Edit Capitals"}).tap();
  await fits("editor-dark");
  assert.ok(await phone.locator("#editor").evaluate(node => node.scrollWidth <= node.clientWidth), "the editor fits a phone");
  assert.deepEqual(errors, []);
  console.log("Passed: Flashcards decks, cards from notes, Word and Google Docs, study, quizzes, offline results and phones.");
} finally { await browser.close(); }
