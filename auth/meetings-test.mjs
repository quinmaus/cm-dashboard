// Drives Meeting notes and its lines on Today in a browser against the real Apps Script code. The sign-in service is replaced.
// Install document-pages first, then run node auth/meetings-test.mjs. Set SHOTS to a folder for screenshots.
import {createRequire} from "node:module";
import {existsSync} from "node:fs";
import {fileURLToPath} from "node:url";
import assert from "node:assert/strict";
const root = fileURLToPath(new URL("..", import.meta.url));
process.chdir(root);
const require = createRequire(import.meta.url);
const {chromium} = createRequire(root + "document-pages/package.json")("playwright-core");
const {context: backend, records} = require("../verify-sessions.cjs");
const alex = "alex@example.com", sam = "sam@example.com";
const today = backend.planningDay_();
const shift = count => backend.planningShift_(today, count);
for (const email of [alex, sam]) {
  records.set(backend.platformUserKey_(email), JSON.stringify({email, meetingsInvited: true, calInvited: true, spacesInvited: true, planningInvited: true}));
}
const spaceId = crypto.randomUUID();
records.set("space." + spaceId, JSON.stringify({id: spaceId, title: "Student council", owner: alex, members: [sam], invites: [], tasks: [], polls: []}));

const folders = {"https://meetings.charlesmaus.com": "meetings-pages", "https://login.charlesmaus.com": "docs"};
const browser = await chromium.launch({headless: true, ...(process.env.CHROME && {executablePath: process.env.CHROME})});
const errors = [];
let offline = false, delay = 0;
const sent = [];
async function open(address, {email = alex, ...options} = {}) {
  const context = await browser.newContext({deviceScaleFactor: 2, permissions: ["clipboard-read", "clipboard-write"], ...options});
  context.setDefaultTimeout(10000);
  await context.route("**/*", async route => {
    const request = route.request(), url = new URL(request.url());
    const origin = new URL(address).origin;
    const headers = {"Access-Control-Allow-Origin": origin, "Access-Control-Allow-Credentials": "true", "Access-Control-Allow-Headers": "Content-Type"};
    if (request.method() === "OPTIONS") return route.fulfill({status: 204, headers});
    if (url.hostname === "script.google.com") {
      if (offline) return route.abort();
      const contents = request.postData();
      sent.push(JSON.parse(contents).action);
      const json = backend.doPost({postData: {contents}});
      if (delay) await new Promise(resolve => setTimeout(resolve, delay));
      return route.fulfill({headers, json});
    }
    if (url.hostname === "signin.charlesmaus.com") {
      const app = origin.includes("login") ? "login" : "meetings";
      const session = url.pathname === "/session" ? backend.newAppSession_(email, app, Date.now() + 3600000, "test") : {};
      return route.fulfill({headers, json: {signedIn: true, ...session, ...(url.pathname === "/access" && backend.platformAppAccess_(email))}});
    }
    const path = folders[url.origin] + (url.pathname === "/" ? "/index.html" : url.pathname);
    return existsSync(path) ? route.fulfill({path}) : route.fulfill({status: 404});
  });
  const page = await context.newPage();
  page.on("pageerror", error => errors.push(error.message));
  page.on("dialog", dialog => dialog.accept());
  await page.goto(address);
  return page;
}
const app = "https://meetings.charlesmaus.com/", hub = "https://login.charlesmaus.com/";
const desk = {viewport: {width: 1280, height: 900}};
const phone = {viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true};
const shot = async (page, name, options) => {
  if (!process.env.SHOTS) return;
  await page.locator(".site-confetti").waitFor({state: "detached"});
  await page.locator("#saving").waitFor({state: "hidden"});
  await page.screenshot({path: process.env.SHOTS + "/" + name + ".png", ...options});
};
const fits = async page => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "The page is wider than the screen");
const saved = page => page.locator("#saving").getByText("Saved", {exact: true}).waitFor();
const reads = (page, text) => page.waitForFunction(words => [...document.querySelectorAll("#topics textarea")].some(box => box.value === words), text);
const values = (page, selector) => page.locator(selector).evaluateAll(boxes => boxes.map(box => box.value));
const list = (page, name) => page.locator('[data-block="' + name + '"]');
const editor = page => page.locator("#editor");
async function plan(page, {title, day, time, people, space}) {
  if (title) await editor(page).getByLabel("Name").fill(title);
  if (day) await editor(page).getByLabel("Date").fill(day);
  if (time) await editor(page).getByLabel("Time").fill(time);
  if (people) await editor(page).getByLabel("Who’s coming?").fill(people);
  if (space) await editor(page).getByLabel("Who can open it").selectOption({label: space});
  await editor(page).getByRole("button", {name: "Save"}).click();
  await editor(page).waitFor({state: "hidden"});
}
try {
  let page = await open(app, desk);
  await page.getByText("No meetings coming up").waitFor();
  await page.locator("#new-meeting").click();
  assert.equal(await editor(page).getByLabel("Date").inputValue(), today);
  await plan(page, {title: "Spring dance planning", day: shift(-1), time: "15:30", people: "Sam, Priya, Coach Lee", space: "Everyone in Student council"});
  await page.locator("#meeting-title").getByText("Spring dance planning").waitFor();
  // Several added in a row while each one takes a while to save.
  delay = 150;
  const add = async (name, text) => {
    await page.getByLabel(name).fill(text);
    await page.getByLabel(name).press("Enter");
  };
  for (const topic of ["Theme and date", "Budget", "Music", "Decorations"]) await add("New topic", topic);
  assert.deepEqual(await values(page, '[aria-label="Topic"]'), ["Theme and date", "Budget", "Music", "Decorations"]);
  await saved(page);
  assert.deepEqual(await page.locator(".topic-time").allTextContents(), ["3:30 PM", "3:40 PM", "3:50 PM", "4:00 PM"]);
  await page.locator("#agenda-total").getByText("40 minutes planned").waitFor();
  await page.getByLabel("Minutes").nth(1).fill("20");
  await page.getByLabel("Minutes").nth(1).press("Tab");
  await page.locator("#topics li").nth(2).getByText("4:00 PM").waitFor();
  await page.getByRole("button", {name: "Move topic up"}).nth(3).click();
  assert.deepEqual(await values(page, '[aria-label="Topic"]'), ["Theme and date", "Budget", "Decorations", "Music"]);
  // Typing goes on while earlier words are being saved, and nothing is lost or moved.
  const notes = page.getByLabel("Notes on this topic");
  await notes.first().pressSequentially("Two favorites: under the sea, and city lights.", {delay: 5});
  await page.locator("#saving").getByText("Saving…").waitFor();
  await notes.first().pressSequentially("\nCity lights won 9 to 4.", {delay: 25});
  await saved(page);
  assert.equal(await notes.first().inputValue(), "Two favorites: under the sea, and city lights.\nCity lights won 9 to 4.");
  await notes.nth(1).fill("We have $450 from the bake sale.\nTickets at $5 should cover the rest.");
  await notes.nth(1).blur();
  await page.getByLabel("Covered").first().check();
  await page.getByLabel("Covered").nth(1).check();
  await add("New decision", "The theme is City lights");
  await add("New decision", "Tickets are $5, and $7 at the door");
  const todo = async (title, who, due) => {
    await page.getByLabel("New to-do").fill(title);
    await page.locator("#add-action").getByLabel("Who does it").fill(who);
    await page.locator("#add-action").getByLabel("Due date").fill(due);
    await page.locator("#add-action button").click();
  };
  await todo("Book the gym", "me", shift(1));
  await todo("Ask three DJs for prices", sam, shift(3));
  await todo("Design the tickets", "Priya", "");
  await saved(page);
  // "Me" becomes a name that everyone understands.
  assert.deepEqual(await values(page, '#actions [aria-label="Who does it"]'), [alex, sam, "Priya"]);
  delay = 0;
  await fits(page);
  await page.evaluate(() => { document.activeElement.blur(); scrollTo(0, 0); });
  await shot(page, "computer", {fullPage: true});

  // Two people write in the same notes, and both are kept.
  const address = page.url();
  const other = await open(address, {...desk, email: sam});
  await reads(other, "Two favorites: under the sea, and city lights.\nCity lights won 9 to 4.");
  await other.getByRole("button", {name: "Edit details"}).click();
  assert.equal(await other.locator("#delete-meeting").isVisible(), false);
  assert.equal(await editor(other).getByLabel("Who can open it").isDisabled(), true);
  await editor(other).getByRole("button", {name: "Cancel"}).click();
  await other.getByLabel("Notes on this topic").nth(3).fill("Sam knows a DJ.");
  await page.getByLabel("Notes on this topic").nth(3).fill("Playlist by Friday.");
  await other.getByLabel("Notes on this topic").nth(3).blur();
  await saved(other);
  await page.getByLabel("Notes on this topic").nth(3).blur();
  await reads(page, "Sam knows a DJ.\nPlaylist by Friday.");
  await other.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await reads(other, "Sam knows a DJ.\nPlaylist by Friday.");
  // Someone else's words don't disturb the box a person is in.
  await other.getByLabel("Notes on this topic").nth(2).focus();
  await page.getByLabel("Topic", {exact: true}).nth(2).fill("Decorations and lights");
  await page.getByLabel("Topic", {exact: true}).nth(2).blur();
  await saved(page);
  await other.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await other.waitForFunction(() => document.querySelectorAll('[aria-label="Topic"]')[2].value === "Decorations and lights");
  assert.equal(await other.evaluate(() => [...document.querySelectorAll("#topics textarea")].indexOf(document.activeElement)), 2);

  // Offline words wait, and are saved afterwards.
  offline = true;
  await page.getByLabel("Notes on this topic").nth(2).fill("Borrow string lights from the drama club.");
  await page.getByLabel("Notes on this topic").nth(2).blur();
  await page.locator("#saving").getByText("You’re offline").waitFor();
  await add("New decision", "Doors open at 7");
  offline = false;
  await page.getByRole("button", {name: "Try again"}).click();
  await saved(page);
  await page.reload();
  await reads(page, "Borrow string lights from the drama club.");
  assert.equal((await values(page, "#decisions textarea")).length, 3);
  // An emptied title comes back, and leaving right after typing still saves.
  await page.getByLabel("Topic", {exact: true}).first().fill("");
  await page.getByLabel("Topic", {exact: true}).first().blur();
  assert.equal(await page.getByLabel("Topic", {exact: true}).first().inputValue(), "Theme and date");

  await page.getByRole("button", {name: "Copy summary"}).click();
  await page.getByText("Summary copied").waitFor();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  assert.match(copied, /^Spring dance planning\n.*3:30 PM to 4:20 PM\nWith Sam, Priya, Coach Lee\n\nAgenda\n- Theme and date\n  Two favorites/);
  assert.match(copied, /Decisions\n- The theme is City lights[\s\S]*Who does what next\n- alex@example\.com: Book the gym \(due /);
  await page.getByRole("button", {name: "Add to Calendar"}).click();
  await page.getByRole("link", {name: "In your Calendar"}).waitFor();
  assert.match(records.get(backend.calendarPrefix_(alex) + new URL(address).searchParams.get("meeting")), new RegExp(shift(-1) + "T16:20"));

  // The next meeting has what wasn't covered, and the to-dos that are still open.
  await page.getByLabel("Notes on this topic").nth(3).fill("Sam knows a DJ.\nPlaylist by Friday.\nNo slow songs first.");
  await page.getByRole("button", {name: "Plan next meeting"}).click();
  assert.equal(await editor(page).getByLabel("Date").inputValue(), shift(6));
  await plan(page, {});
  await page.waitForFunction(old => location.href !== old && !document.getElementById("meeting-view").hidden, address);
  assert.deepEqual(await values(page, '[aria-label="Topic"]'), ["Decorations and lights", "Music"]);
  assert.deepEqual(await page.locator("#earlier-list strong").allTextContents(), ["Book the gym", "Ask three DJs for prices", "Design the tickets"]);
  await fits(page);
  await page.evaluate(() => scrollTo(0, 0));
  await shot(page, "next", {fullPage: true});
  await page.goBack();
  await reads(page, "Sam knows a DJ.\nPlaylist by Friday.\nNo slow songs first.");

  // Every meeting
  await page.getByRole("link", {name: "‹ All meetings"}).click();
  await list(page, "coming").getByText("Spring dance planning").waitFor();
  assert.deepEqual(await list(page, "open").locator("strong").allTextContents(), ["Book the gym"]);
  await page.getByRole("button", {name: "Everyone’s (3)"}).click();
  assert.equal(await list(page, "open").locator("strong").count(), 3);
  await page.locator("#new-meeting").click();
  await plan(page, {title: "Call with Coach Lee", day: shift(2), time: "16:00"});
  await page.locator("#meeting-title").getByText("Call with Coach Lee").waitFor();
  await page.getByText("Only you can see this meeting.").waitFor();
  await page.getByRole("link", {name: "‹ All meetings"}).click();
  await list(page, "coming").getByText("Call with Coach Lee").waitFor();
  await shot(page, "list");
  await page.locator("#search").fill("bake sale");
  await list(page, "coming").getByText("No coming meetings match.").waitFor();
  assert.equal(await list(page, "past").locator("li").count(), 1);
  await page.locator("#search").fill("");
  assert.equal(await list(page, "coming").locator("li").count(), 2);

  page = await open(address, phone);
  await reads(page, "Borrow string lights from the drama club.");
  await fits(page);
  await shot(page, "phone", {fullPage: true});
  await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
  await shot(page, "phone-dark", {fullPage: true});
  page = await open(app, phone);
  await list(page, "coming").getByText("Call with Coach Lee").waitFor();
  await fits(page);
  await shot(page, "phone-list", {fullPage: true});
  await page.locator("#new-meeting").click();
  await fits(page);
  await shot(page, "phone-new");

  page = await open(hub + "#today", desk);
  const line = page.locator("#everyday-today li");
  await line.filter({hasText: "Book the gym"}).waitFor();
  assert.equal(await line.count(), 1);
  assert.match(await line.textContent(), /From Spring dance planning · Due /);
  page = await open(await line.locator("a").getAttribute("href"), desk);
  const wanted = page.locator("#actions li.highlight");
  await wanted.waitFor();
  assert.equal(await wanted.getByLabel("To-do", {exact: true}).inputValue(), "Book the gym");
  await wanted.getByLabel("Done", {exact: true}).check();
  await saved(page);
  await page.getByRole("button", {name: "Edit details"}).click();
  await editor(page).getByRole("button", {name: "Delete meeting"}).click();
  await list(page, "past").getByText("No past meetings yet.").waitFor();
  assert.deepEqual(errors, []);
  console.log("Passed: Meeting notes agendas, typing while saving, two people at once, offline, follow-ups, search, phone layout and Today.");
} finally {
  await browser.close();
}
