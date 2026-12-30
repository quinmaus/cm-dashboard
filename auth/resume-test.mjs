// Drives the Resume builder in a browser against the real Apps Script code, and checks the PDF it makes. The sign-in service is replaced.
// Install document-pages first, then run node auth/resume-test.mjs. Set SHOTS to a folder for screenshots and the PDFs.
import {createRequire} from "node:module";
import {existsSync, readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
import assert from "node:assert/strict";
const root = fileURLToPath(new URL("..", import.meta.url));
process.chdir(root);
const require = createRequire(import.meta.url);
const {chromium} = createRequire(root + "document-pages/package.json")("playwright-core");
const pdfjs = await import("../pdf-pages/vendor/pdf.min.mjs");
pdfjs.GlobalWorkerOptions.workerSrc = new URL("../pdf-pages/vendor/pdf.worker.min.mjs", import.meta.url).href;
const {context: backend, records} = require("../verify-sessions.cjs");
const email = "resume-browser@example.com";
records.set(backend.platformUserKey_(email), JSON.stringify({email, resumeInvited: true}));

const app = "https://resume.charlesmaus.com/";
const browser = await chromium.launch({headless: true, env: {...process.env, LANG: "C.UTF-8", LC_ALL: "C.UTF-8"}, ...(process.env.CHROME && {executablePath: process.env.CHROME})});
const errors = [];
let offline = false;
async function open(options = {}) {
  const context = await browser.newContext({deviceScaleFactor: 2, reducedMotion: "reduce", ...options});
  context.setDefaultTimeout(10000);
  await context.route("**/*", route => {
    const request = route.request(), url = new URL(request.url());
    const headers = {"Access-Control-Allow-Origin": new URL(app).origin, "Access-Control-Allow-Credentials": "true", "Access-Control-Allow-Headers": "Content-Type"};
    if (request.method() === "OPTIONS") return route.fulfill({status: 204, headers});
    if (url.hostname === "script.google.com") return offline ? route.abort() : route.fulfill({headers, json: backend.doPost({postData: {contents: request.postData()}})});
    if (url.hostname === "signin.charlesmaus.com") {
      const session = url.pathname === "/session" ? backend.newAppSession_(email, "resume", Date.now() + 3600000, "test") : {};
      return route.fulfill({headers, json: {signedIn: true, ...session, ...(url.pathname === "/access" && backend.platformAppAccess_(email))}});
    }
    const path = "resume-pages" + (url.pathname === "/" ? "/index.html" : url.pathname);
    return url.origin + "/" === app && existsSync(path) ? route.fulfill({path}) : route.fulfill({status: 404});
  });
  const page = await context.newPage();
  page.on("pageerror", error => errors.push(error.message));
  page.on("dialog", dialog => dialog.accept());
  await page.goto(app);
  await page.locator("#workspace").waitFor();
  return page;
}
const phone = {viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true};
const shot = async (page, name, options) => { if (process.env.SHOTS) await page.screenshot({path: process.env.SHOTS + "/" + name + ".png", ...options}); };
const fits = async page => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "The page is wider than the screen");
const words = page => page.locator("#pages").evaluate(node => [...node.querySelectorAll("text")].map(text => text.textContent).join(" "));
const isSaved = page => page.locator("#saved", {hasText: /^Saved$/}).waitFor();
const stored = () => structuredClone(backend.resumeRequest_({email, app: "resume", ...backend.verifySession_(backend.newAppSession_(email, "resume", Date.now() + 3600000, "check").token, "resume")}, "resume-get"));
async function download(page, name) {
  const waiting = page.waitForEvent("download").catch(async () => { throw new Error("No PDF: " + await page.locator("#feedback").textContent()); });
  await page.locator("#download").click();
  const file = await waiting;
  if (process.env.SHOTS) await file.saveAs(process.env.SHOTS + "/" + name + ".pdf");
  const data = new Uint8Array(readFileSync(await file.path()));
  return {name: file.suggestedFilename(), data};
}
try {
  let page = await open({viewport: {width: 1440, height: 900}});
  await page.getByText("This is an example.").waitFor();
  assert.ok(await page.locator("#download").isDisabled());
  await shot(page, "start");
  const section = (id, on = page) => on.locator(`#details > [data-section="${id}"]`);
  await page.locator("#details").getByLabel("Name", {exact: true}).fill("Zoë Lindqvist");
  assert.equal(await page.getByLabel("Email", {exact: true}).inputValue(), email);
  await page.getByLabel("One line about you (optional)").fill("Barista and design student");
  await page.getByLabel("Phone").fill("(555) 010-0188");
  await page.getByLabel("City and state").fill("Boulder, CO");
  await page.getByLabel("Websites, one per line").fill("https://www.example.com/zoe/\nlinkedin.com/in/zoe-lindqvist");
  await section("summary").locator("summary").click();
  await page.getByLabel("Two or three sentences").fill("Friendly barista who loves clear, useful design. Looking for a summer internship where I can learn from a small team.");
  const add = async (id, button, {title, org, start, end, place, notes}) => {
    if (await section(id).getAttribute("open") === null) await section(id).locator("> summary").click();
    await section(id).getByRole("button", {name: button}).click();
    const entry = section(id).locator(".resume-entry").first();
    const boxes = entry.locator("input");
    for (const [index, value] of [title, org, start, end, place].entries()) if (value) await boxes.nth(index).fill(value);
    if (notes) await entry.locator("textarea").fill(notes);
  };
  await add("experience", "Add a job", {title: "Cashier", org: "Green Grocer", place: "Boulder, CO", start: "May 2023", end: "Jul 2024", notes: "Handled up to 150 customers a day"});
  await add("experience", "Add a job", {title: "Barista", org: "Alpine Coffee", place: "Boulder, CO", start: "Aug 2024", end: "Present",
    notes: "Open the shop and prepare for the morning rush\nTrained five new team members on drinks, safety and the register\nRedrew the menu boards, which cut questions at the counter"});
  await add("education", "Add a school", {title: "B.A. in Graphic Design", org: "Front Range College", place: "Boulder, CO", start: "2024", end: "2028", notes: "GPA 3.8, dean’s list for two terms"});
  await add("projects", "Add a project", {title: "Campus map redesign", org: "Student union", start: "2025", notes: "Made a map that works for people using wheelchairs, now printed for every visitor"});
  await add("awards", "Add an award", {title: "Student Design Prize", org: "Front Range College", start: "2025"});
  await section("skills").locator("summary").click();
  await page.getByLabel("Skills").fill("Design: Figma, Illustrator, typography\nPeople: customer service, training, Spanish");
  await isSaved(page);
  assert.equal(stored().details.experience[0].title, "Barista");
  assert.equal(stored().resumes.length, 0, "An untouched resume isn't saved yet");
  const shown = await words(page);
  for (const text of ["Zoë Lindqvist", "Alpine Coffee", "Aug 2024 – Present", "example.com/zoe", "Student Design Prize"]) assert.ok(shown.includes(text), text);
  assert.ok(!shown.includes("https://"));

  // Order, delete and undo in the details.
  await section("experience").getByRole("button", {name: "Move Cashier, Green Grocer up"}).click();
  assert.match(await words(page).then(async () => { await page.waitForTimeout(100); return words(page); }), /Cashier.*Barista ?.*Alpine/s);
  await section("experience").getByRole("button", {name: "Delete Cashier, Green Grocer"}).click();
  await page.waitForTimeout(100);
  assert.ok(!(await words(page)).includes("Cashier"));
  await page.locator("#feedback").getByRole("button", {name: "Undo"}).click();
  await section("experience").getByRole("button", {name: "Move Cashier, Green Grocer down"}).click();
  await page.waitForTimeout(100);
  assert.ok((await words(page)).includes("Cashier"));
  await shot(page, "details");

  // Every design makes a PDF with the same words and working links.
  await page.getByRole("tab", {name: "Design"}).click();
  await page.locator("#design-choices svg").nth(5).waitFor();
  for (const design of ["classic", "modern", "sidebar", "banner", "timeline", "minimal"]) {
    await page.locator(`#design-choices [data-design="${design}"]`).click();
    await page.waitForTimeout(100);
    if (process.env.SHOTS) await page.locator("#pages").screenshot({path: process.env.SHOTS + "/design-" + design + ".png"});
    const file = await download(page, design);
    assert.equal(file.name, "Zoë Lindqvist - My resume.pdf");
    const pdf = await pdfjs.getDocument({data: file.data, useWorkerFetch: false, verbosity: 0}).promise;
    assert.equal(pdf.numPages, 1);
    const sheet = await pdf.getPage(1);
    const text = (await sheet.getTextContent()).items.map(item => item.str).join(" ").replace(/\s+/g, " ");
    for (const part of ["Zoë Lindqvist", "Alpine Coffee", "Aug 2024 – Present", "dean’s list", "Figma"]) assert.ok(text.includes(part), design + " lost " + part);
    assert.deepEqual((await sheet.getAnnotations()).map(link => link.url).sort(), ["https://linkedin.com/in/zoe-lindqvist", "https://www.example.com/zoe/", "mailto:" + email]);
    // Measured widths match, so nothing overlaps or runs past the edge.
    const longest = (await sheet.getTextContent()).items.reduce((edge, item) => Math.max(edge, item.transform[4] + item.width), 0);
    assert.ok(longest < 612 - 30, design + " runs past the edge");
  }
  await shot(page, "designs");

  // A second resume with its own choices leaves the first one and the details alone.
  await page.getByRole("button", {name: "Copy", exact: true}).click();
  await page.locator("#naming input").fill("Design internships");
  await page.locator("#naming").getByRole("button", {name: "Save"}).click();
  await page.getByLabel("Navy", {exact: true}).check();
  await page.getByRole("tab", {name: "What’s in it"}).click();
  await page.getByRole("checkbox", {name: "Cashier, Green Grocer"}).uncheck();
  await page.getByRole("button", {name: "Move Projects up"}).click();
  await page.getByRole("button", {name: "Move Projects up"}).click();
  await page.locator("#include").getByLabel("One line about you").fill("Designer who knows coffee");
  await page.waitForTimeout(100);
  const second = await words(page);
  assert.ok(!second.includes("Cashier") && second.includes("Designer who knows coffee") && second.indexOf("Campus map") < second.indexOf("Alpine"));
  await shot(page, "include");
  await isSaved(page);
  let saved = stored();
  assert.deepEqual(saved.resumes.map(({name, color}) => [name, color]), [["My resume", "green"], ["Design internships", "navy"]]);
  assert.equal(saved.details.experience.length, 2);
  await page.reload();
  await page.locator("#workspace").waitFor();
  assert.equal(await page.locator("#current option:checked").textContent(), "Design internships");
  await page.locator("#current").selectOption({label: "My resume"});
  await page.waitForTimeout(100);
  assert.ok((await words(page)).includes("Cashier"));

  // A lost connection keeps the change and saves it later.
  offline = true;
  if (await section("contact").getAttribute("open") === null) await section("contact").locator("> summary").click();
  await page.getByLabel("Phone").fill("(555) 010-0199");
  await page.getByText("Not saved.").waitFor();
  offline = false;
  await page.locator("#saved").getByRole("button", {name: "Try again"}).click();
  await isSaved(page);
  assert.equal(stored().details.contact.phone, "(555) 010-0199");

  // Longer resumes continue on a second page, or shrink to one.
  if (await section("activities").getAttribute("open") === null) await section("activities").locator("> summary").click();
  for (let index = 0; index < 4; index++) await add("activities", "Add an activity", {title: "Volunteer " + index, org: "Shelter", start: "2023", notes: "Walked the dogs\nCleaned the kennels\nHelped visitors choose a pet"});
  await page.locator("#preview-note", {hasText: "2 pages"}).waitFor();
  if (process.env.SHOTS) await page.locator("#pages").screenshot({path: process.env.SHOTS + "/two-pages.png"});
  await page.getByRole("tab", {name: "Design"}).click();
  await page.getByLabel("Shrink to fit on one page").check();
  await page.getByText("a little smaller to fit").waitFor();
  assert.equal(await page.locator("#pages svg").count(), 1);

  // Printing shows only the pages, at their real size.
  await page.emulateMedia({media: "print"});
  assert.equal(await page.locator(".site-header").isVisible(), false);
  assert.equal(await page.locator(".resume-tabs").isVisible(), false);
  const printed = await page.pdf({preferCSSPageSize: true, printBackground: true});
  {
    const pdf = await pdfjs.getDocument({data: new Uint8Array(printed), verbosity: 0}).promise;
    assert.equal(pdf.numPages, 1);
    assert.deepEqual((await pdf.getPage(1)).view.map(Math.round), [0, 0, 612, 792]);
  }
  await page.emulateMedia({media: "screen"});

  // Letters the PDF can't show are named instead of going missing.
  await page.getByRole("tab", {name: "Your details"}).click();
  await page.locator("#details").getByLabel("Name", {exact: true}).fill("Zoë 林");
  await page.locator("#download").click();
  await page.getByText("The PDF can’t show 林").waitFor();
  await page.locator("#details").getByLabel("Name", {exact: true}).fill("Zoë Lindqvist");

  await page.getByRole("button", {name: "Delete", exact: true}).first().click();
  await page.getByText("My resume deleted.").waitFor();
  await isSaved(page).catch(() => {});
  assert.deepEqual(stored().resumes.map(({name}) => name), ["Design internships"]);
  await page.evaluate(() => { document.documentElement.dataset.theme = "dark"; });
  await shot(page, "dark");
  await page.context().close();

  page = await open(phone);
  await fits(page);
  await shot(page, "phone-details");
  await page.getByRole("tab", {name: "Design"}).tap();
  await page.locator("#design-choices svg").first().waitFor();
  await fits(page);
  await shot(page, "phone-design");
  await page.getByRole("tab", {name: "What’s in it"}).tap();
  await fits(page);
  await shot(page, "phone-include");
  await page.getByRole("tab", {name: "Preview"}).tap();
  await page.locator("#pages svg").first().waitFor();
  await fits(page);
  await shot(page, "phone-preview");
  assert.deepEqual(errors, []);
  console.log("Passed: Resume builder on computers and phones, six designs as PDFs, printing, saving and offline.");
} finally {
  await browser.close();
}
