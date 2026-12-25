// Checks the Citations button against the built files. Run npm run build first.
import {chromium} from "playwright-core";
import {readFileSync} from "node:fs";
import {unzipSync, strFromU8} from "fflate";
import assert from "node:assert/strict";
import {mockDrive, sample} from "../citations-pages/fixture.mjs";
const browser = await chromium.launch({channel: "chrome", headless: true});
try {
  const page = await browser.newPage({viewport: {width: 1260, height: 820}, serviceWorkers: "block", deviceScaleFactor: process.argv[2] ? 2 : 1});
  page.setDefaultTimeout(6000);
  const errors = [], alerts = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("dialog", d => { alerts.push(d.message()); d.accept(); });
  const {drive} = await mockDrive(page.context(), "document", sample());
  const csp = readFileSync("public/_headers", "utf8").split("Content-Security-Policy: ")[1].trim();
  await page.route("https://document.charlesmaus.com/**", route => {
    const path = new URL(route.request().url()).pathname;
    return route.fulfill({path: "dist" + (path === "/" ? "/index.html" : path), headers: {"Content-Security-Policy": csp}});
  });
  await page.goto("https://document.charlesmaus.com/");
  const button = page.getByRole("button", {name: "Citations", exact: true}), window = page.getByRole("dialog", {name: "Citations"});
  await button.waitFor();

  // Each saved paragraph, with _italics_ and {citation or bibliography controls}.
  async function lines() {
    await page.waitForTimeout(150);
    const event = page.waitForEvent("download");
    await page.getByTitle("Download Word file").click();
    const xml = strFromU8(unzipSync(readFileSync(await (await event).path()))["word/document.xml"]);
    await page.locator(".docx-pages").focus();
    return page.evaluate(xml => {
      const all = (n, name) => [...n.getElementsByTagName(name)];
      const show = r => { const i = all(r, "w:i")[0], t = all(r, "w:t").map(t => t.textContent).join(""); return t && i && !["0", "false"].includes(i.getAttribute("w:val")) ? "_" + t + "_" : t; };
      return all(new DOMParser().parseFromString(xml, "text/xml"), "w:p").map(p => [...p.children].map(n =>
        n.tagName === "w:sdt" ? "{" + all(n, "w:r").map(show).join("") + "}" : n.tagName === "w:r" ? show(n) : "").join("").replaceAll("__", ""));
    }, xml);
  }
  const step = async (name, expected) => { assert.deepEqual(await lines(), expected, name); console.log("OK", name); };
  const type = t => page.keyboard.type(t);
  async function act(name, {pick = [], pageNumber, style} = {}) {
    await button.click();
    await window.getByText("Kucsko").waitFor();
    if (style) await window.getByLabel("Style").selectOption(style);
    for (const title of pick) await window.locator(".citeList label", {hasText: new RegExp(title, "i")}).click();
    if (pageNumber) await window.getByLabel("Page, if you need one").fill(pageNumber);
    await window.getByRole("button", {name}).click();
    await window.waitFor({state: "detached"});
  }

  await page.mouse.click(360, 370);
  await type("Design matters");
  await act("Add citation", {pick: ["everyday"], pageNumber: "12"});
  await type(". Cells are warm");
  await step("typing goes on after a citation", ["Design matters {(Norman, 2013, p. 12)}. Cells are warm"]);
  await act("Add citation", {pick: ["complexity", "thermometry"]});
  await type(".");
  await step("a second work by one author adds letters to the first", ["Design matters {(Norman, 2013a, p. 12)}. Cells are warm {(Kucsko et al., 2013; Norman, 2013b)}."]);
  await page.keyboard.press("Control+z"); await page.keyboard.press("Control+z");
  await step("one undo takes the citation out", ["Design matters {(Norman, 2013, p. 12)}. Cells are warm"]);
  await page.keyboard.press("Control+y"); await page.keyboard.press("Control+y");
  await act("Add bibliography");
  const apa = ["{References}",
    "{Kucsko, G., Maurer, P., & Yao, N. (2013). Nanometre-scale thermometry in a living cell. _Nature_, _500_(7460), 54–58. https://doi.org/10.1038/nature12373}",
    "{Norman, D. (2013a). _The design of everyday things_. Basic Books.}", "{Norman, D. (2013b). _Living with complexity_. MIT Press.}"];
  const body = "Design matters {(Norman, 2013a, p. 12)}. Cells are warm {(Kucsko et al., 2013; Norman, 2013b)}.";
  await step("the bibliography goes at the end", [body, ...apa, ""]);
  if (process.argv[2]) await page.screenshot({path: process.argv[2] + "/bibliography.png"});
  await act("Update bibliography", {style: "mla"});
  const after = await lines();
  assert.equal(after[0], "Design matters {(Norman, _Design of Everyday Things_ 12)}. Cells are warm {(Kucsko et al.; Norman, _Living with Complexity_)}.");
  assert.equal(after[1], "{Works Cited}");
  assert.match(after[4], /^\{---\. _Living/);
  assert.equal(after.length, 6);
  await page.keyboard.press("Control+z");
  await step("one undo brings the old style back", [body, ...apa, ""]);
  await act("Update bibliography");
  await step("updating twice changes nothing", [body, ...apa, ""]);

  // Someone else's source, which this account's list doesn't have.
  drive.file.sources = drive.file.sources.filter(({id}) => id !== "norman02");
  await page.locator(".docx-pages").focus(); await page.keyboard.press("Control+Home"); await page.keyboard.press("End");
  await type(" Snow is cold"); await act("Add citation", {pick: ["Snow safety"]});
  await page.waitForTimeout(100);
  const mixed = await lines();
  assert.ok(mixed[0].includes("Norman, 2013b)}") && mixed[0].endsWith("Snow is cold {(_Snow safety_, n.d.)}"));
  assert.deepEqual([mixed.length, mixed[4]], [7, apa[3]]);
  assert.match(mixed[5], /^\{_Snow safety_\. \(n\.d\.\)/);
  assert.match(alerts.join(), /1 cited source isn't in your Citations list/);

  await page.keyboard.press("Backspace"); await page.keyboard.press("Backspace");
  assert.ok((await lines())[0].endsWith("Snow is cold "));
  console.log("OK Backspace deletes a whole citation");

  await page.waitForTimeout(1500);
  await page.reload();
  await page.getByTitle("Open a document").click();
  await page.locator(".items b").first().click();
  await page.waitForTimeout(700);
  await act("Update bibliography");
  assert.equal((await lines()).length, 6);
  console.log("OK a reopened draft still updates");
  if (process.argv[2]) {
    await button.click(); await window.getByText("Kucsko").waitFor(); await window.locator(".citeList label").first().click();
    await page.screenshot({path: process.argv[2] + "/document.png"});
    await page.keyboard.press("Escape");
    await page.setViewportSize({width: 390, height: 844}); await page.waitForTimeout(700);
    await page.screenshot({path: process.argv[2] + "/document-phone.png"});
  }
  assert.deepEqual(errors, []);
} catch (e) { await browser.contexts()[0]?.pages()[0]?.screenshot({path: "test.png"}); throw e; }
finally { await browser.close(); }
