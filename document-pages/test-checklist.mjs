// Checks the Checklist button against the built files. Run npm run build first.
import {chromium} from "playwright-core";
import {readFileSync} from "node:fs";
import {unzipSync, strFromU8} from "fflate";
import assert from "node:assert/strict";
const browser = await chromium.launch({channel: "chrome", headless: true});
try {
  const page = await browser.newPage({viewport: {width: 1260, height: 820}});
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.route("https://login.charlesmaus.com/sso.html", route => route.fulfill({contentType: "text/html",
    body: `<script>addEventListener("message", ({source,origin,data})=>source.postMessage({type:"cm-sso-response",id:data.id,session:{token:"test-only",email:"test@example.com"}},origin))</script>`}));
  await page.route("https://script.google.com/**", route => route.fulfill({json: {email: "test@example.com", theme: "light", appAccess: {document: true}}}));
  const csp = readFileSync("public/_headers", "utf8").split("Content-Security-Policy: ")[1].trim();
  await page.route("https://document.charlesmaus.com/**", route => {
    const path = new URL(route.request().url()).pathname;
    return route.fulfill({path: "dist" + (path === "/" ? "/index.html" : path), headers: {"Content-Security-Policy": csp}});
  });
  await page.goto("https://document.charlesmaus.com/");
  await page.locator(".cmChecklist button:enabled").first().waitFor();

  // Each saved paragraph as "[x|]~text~" where ~ marks crossed-out text and the prefix says strike or plain.
  async function lines() {
    await page.waitForTimeout(150);
    const event = page.waitForEvent("download");
    await page.getByTitle("Download Word file").click();
    const xml = strFromU8(unzipSync(readFileSync(await (await event).path()))["word/document.xml"]);
    await page.locator(".docx-pages").focus();
    return page.evaluate(xml => {
      const dom = new DOMParser().parseFromString(xml, "text/xml"), all = (n, name) => [...n.getElementsByTagName(name)];
      return all(dom, "w:p").map(p => {
        const box = all(p, "w14:checkbox")[0], sdt = all(p, "w:sdt")[0];
        const text = all(p, "w:r").filter(r => !sdt?.contains(r)).map(r => {
          const strike = all(r, "w:strike")[0], on = strike && !["0", "false"].includes(strike.getAttribute("w:val"));
          const t = all(r, "w:t").map(t => t.textContent).join("");
          return on && t ? "~" + t + "~" : t;
        }).join("").replaceAll("~~", "");
        if (!box) return text;
        const checked = all(box, "w14:checked")[0].getAttribute("w14:val") === "1";
        if (sdt.getElementsByTagName("w:t")[0].textContent !== (checked ? "\u2611" : "\u2610")) return "box does not match its state";
        return (all(sdt, "w:tag")[0].getAttribute("w:val").endsWith("strike") ? "strike" : "plain") + "[" + (checked ? "x" : "") + "]" + text;
      });
    }, xml);
  }
  const step = async (name, expected) => { assert.deepEqual(await lines(), expected, name); console.log("OK", name); };
  const key = k => page.keyboard.press(k), type = t => page.keyboard.type(t);
  const button = page.getByRole("button", {name: "Checklist", exact: true});
  const option = async name => { await page.getByRole("button", {name: "Checklist options"}).click(); await page.getByRole("menuitemradio", {name}).click(); };
  const box = n => page.locator("button[data-docx-cc-widget=checkbox]").nth(n).click();
  const undo = () => key("Control+z");

  await page.mouse.click(360, 370);
  await option("Cross out when checked");
  await type("Milk"); await key("Enter"); await type("Eggs"); await key("Enter"); await type("Bread");
  await step("typing items, Enter adds a box", ["strike[]Milk", "strike[]Eggs", "strike[]Bread"]);
  await box(1);
  await step("checking crosses out the text", ["strike[]Milk", "strike[x]~Eggs~", "strike[]Bread"]);
  await undo();
  await step("one undo reverses the check", ["strike[]Milk", "strike[]Eggs", "strike[]Bread"]);
  await box(1); await undo();
  await step("undo works right after a click", ["strike[]Milk", "strike[]Eggs", "strike[]Bread"]);
  await box(1); await box(1);
  await step("unchecking removes the line", ["strike[]Milk", "strike[]Eggs", "strike[]Bread"]);
  await key("Control+End"); await key("Enter"); await key("Enter"); await type("Notes");
  await step("Enter on an empty item ends the list", ["strike[]Milk", "strike[]Eggs", "strike[]Bread", "Notes"]);
  await option("No cross-out");
  await box(3);
  await step("no cross-out keeps the text plain", ["strike[]Milk", "strike[]Eggs", "strike[]Bread", "plain[x]Notes"]);
  await key("Control+End"); await key("Home"); await key("Backspace");
  await step("Backspace at the start removes the box", ["strike[]Milk", "strike[]Eggs", "strike[]Bread", "Notes"]);
  await undo();
  await option("Cross out when checked");
  await step("switching style updates a checked item", ["strike[]Milk", "strike[]Eggs", "strike[]Bread", "strike[x]~Notes~"]);
  await key("End"); await key("Enter"); await type("New");
  await step("new item after a checked one is clean", ["strike[]Milk", "strike[]Eggs", "strike[]Bread", "strike[x]~Notes~", "strike[]New"]);
  await key("Home"); await key("ArrowLeft"); await key("ArrowLeft"); await key("ArrowLeft"); await key("Enter");
  await step("Enter splits a checked item", ["strike[]Milk", "strike[]Eggs", "strike[]Bread", "strike[x]~Not~", "strike[]es", "strike[]New"]);
  await undo();
  await step("one undo joins it again", ["strike[]Milk", "strike[]Eggs", "strike[]Bread", "strike[x]~Notes~", "strike[]New"]);
  await key("Control+a"); await button.click();
  await step("button clears the whole list", ["Milk", "Eggs", "Bread", "Notes", "New"]);
  await key("Control+a"); await key("Control+Shift+Digit9");
  await step("shortcut turns lines into items", ["strike[]Milk", "strike[]Eggs", "strike[]Bread", "strike[]Notes", "strike[]New"]);
  await key("Control+Home"); await key("Enter"); await type("First");
  await step("Enter at the start of an item", ["strike[]", "strike[]FirstMilk", "strike[]Eggs", "strike[]Bread", "strike[]Notes", "strike[]New"]);
  await box(1);
  await page.waitForTimeout(1500);
  await page.reload();
  await page.getByTitle("Open a document").click();
  await page.locator(".items b").first().click();
  await page.waitForTimeout(900);
  await box(2);
  await step("reopened draft is still clickable", ["strike[]", "strike[x]~FirstMilk~", "strike[x]~Eggs~", "strike[]Bread", "strike[]Notes", "strike[]New"]);
  assert.deepEqual(errors, []);
} catch (e) { await browser.contexts()[0]?.pages()[0]?.screenshot({path: "test.png"}); throw e; }
finally { await browser.close(); }
