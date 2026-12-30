// Checks Compare: what changed between made-up versions, then the whole app in a real browser with a stand-in for sign-in
// and Google Drive. Run node verify-compare.mjs from the repository, with Playwright available. Add part of a test's name to
// run only that one. SHOTS=folder saves pictures, and SEED=number changes the made-up documents.
import { createRequire } from "node:module";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { mockSignIn } from "./auth/mock.mjs";
import { compare } from "./compare-pages/diff.js";
import { writeWord } from "./compare-pages/word.js";
import { zipSync, unzipSync, strToU8, strFromU8 } from "./compare-pages/vendor/zip.min.mjs";
import { PDFDocument, StandardFonts } from "./pdf-pages/vendor/pdf-lib.min.mjs";

const { chromium, devices } = createRequire(import.meta.url)("playwright");
const folder = fileURLToPath(new URL("compare-pages/", import.meta.url)), shots = process.env.SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
let seed = Number(process.env.SEED) || 1;
const random = most => { seed = (seed * 16807) % 2147483647; return seed % most; };

// ---- Comparing ----

const paragraphs = text => text.split("\n").filter(Boolean).map(t => ({ kind: "p", runs: [{ t, f: "" }] }));
// Shows a result as text, with [-removed-] and {+added+}.
const marked = ({ rows }) => rows.map(row => (row.type === "same" || row.type === "change" ? "" : row.type + ": ") + row.ops.map(step => {
  const token = step.b === undefined ? row.left[step.a] : row.right[step.b], text = token.s + (token.break ? "¶" : token.t);
  return step.op === "del" ? "[-" + text + "-]" : step.op === "add" ? "{+" + text + "+}" : text;
}).join("").replaceAll("-][-", "").replaceAll("+}{+", "")).join("\n");
const diff = (a, b, options) => marked(compare(paragraphs(a), paragraphs(b), { spaces: true, ...options }));

// What a Word file says once every change in it is accepted or rejected.
async function resolved(blob, accept) {
  const xml = strFromU8(unzipSync(new Uint8Array(await blob.arrayBuffer()))["word/document.xml"]), [drop, keep] = accept ? ["del", "ins"] : ["ins", "del"], out = [];
  let open = "";
  for (const [, inside] of xml.matchAll(/<w:p>(.*?)<\/w:p>/gs)) {
    const [, look, rest] = /^<w:pPr>(.*?)<\/w:pPr>(.*)$/s.exec(inside);
    open += rest.replace(new RegExp("<w:" + drop + " .*?</w:" + drop + ">", "gs"), "").replace(new RegExp("</?w:" + keep + "( [^>]*)?>", "g"), "")
      .replace(/<w:tab\/>/g, "\t").replace(/<w:br\/>/g, "\n").replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
    // Without its mark, a paragraph runs into the next one.
    if (look.includes("<w:" + drop + " ")) continue;
    out.push(open);
    open = "";
  }
  if (open) out.push(open);
  return out;
}

// ---- Files ----

const names = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"';
const office = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/";
const words = (text, look = "") => "<w:r>" + (look && "<w:rPr>" + look + "</w:rPr>") + '<w:t xml:space="preserve">' + text + "</w:t></w:r>";
const line = (inside, look = "") => "<w:p>" + (look && "<w:pPr>" + look + "</w:pPr>") + (inside.startsWith("<") ? inside : words(inside)) + "</w:p>";
const item = (text, list = 1, level = 0) => line(text, '<w:numPr><w:ilvl w:val="' + level + '"/><w:numId w:val="' + list + '"/></w:numPr>');
const table = (...rows) => "<w:tbl>" + rows.map(row => "<w:tr>" + row.map(cell => "<w:tc>" + line(cell) + "</w:tc>").join("") + "</w:tr>").join("") + "</w:tbl>";
const picture = '<w:r><w:drawing><a:blip r:embed="pic"/></w:drawing></w:r>';
const dot = color => Buffer.from(color === "red" ? "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==" : "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
function docx(body, { image = "red", footnote, header } = {}) {
  const links = [["styles", "styles.xml"], ["numbering", "numbering.xml"], ["image", "media/picture.png", "pic"], ...footnote ? [["footnotes", "footnotes.xml"]] : [], ...header ? [["header", "header1.xml"]] : []];
  const level = (at, format, text) => '<w:lvl w:ilvl="' + at + '"><w:start w:val="1"/><w:numFmt w:val="' + format + '"/><w:lvlText w:val="' + text + '"/></w:lvl>';
  const files = {
    "_rels/.rels": '<Relationships><Relationship Id="a" Type="' + office + 'officeDocument" Target="word/document.xml"/></Relationships>',
    "word/_rels/document.xml.rels": "<Relationships>" + links.map(([type, target, id], at) => '<Relationship Id="' + (id || "r" + at) + '" Type="' + office + type + '" Target="' + target + '"/>').join("") + "</Relationships>",
    "word/styles.xml": "<w:styles " + names + '><w:style w:type="paragraph" w:styleId="Base"><w:name w:val="heading 2"/><w:pPr><w:outlineLvl w:val="1"/></w:pPr></w:style><w:style w:type="paragraph" w:styleId="Mine"><w:name w:val="Mine"/><w:basedOn w:val="Base"/></w:style></w:styles>',
    "word/numbering.xml": "<w:numbering " + names + '><w:abstractNum w:abstractNumId="0">' + level(0, "decimal", "%1.") + level(1, "lowerLetter", "%1.%2)") + '</w:abstractNum><w:abstractNum w:abstractNumId="1">' + level(0, "bullet", "") + '</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num></w:numbering>',
    "word/document.xml": "<w:document " + names + "><w:body>" + body + "</w:body></w:document>",
    ...footnote ? { "word/footnotes.xml": "<w:footnotes " + names + '><w:footnote w:type="separator"><w:p/></w:footnote><w:footnote>' + line(footnote) + "</w:footnote></w:footnotes>" } : {},
    ...header ? { "word/header1.xml": "<w:hdr " + names + ">" + line(header) + "</w:hdr>" } : {}
  };
  return Buffer.from(zipSync({ ...Object.fromEntries(Object.entries(files).map(([path, xml]) => [path, strToU8(xml)])), "word/media/picture.png": new Uint8Array(dot(image)) }));
}
// Writes text the way a word processor would: wrapped, a few lines a page, with a title and number on each page.
async function pdf(text, { width = 460, lines = 14, repeat = true, gap = 10 } = {}) {
  const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.TimesRoman), all = [];
  for (const one of text.split("\n")) {
    let row = "";
    for (const word of one.split(" ")) { if (row && font.widthOfTextAtSize(row + " " + word, 12) > width) { all.push(row); row = ""; } row += (row && " ") + word; }
    all.push(row, null);
  }
  let page, y = 0, left = 0;
  for (const row of all) {
    if (!left && row !== null) { page = doc.addPage([612, 792]); left = lines; y = 700; if (repeat) { page.drawText("Lease agreement", { x: 72, y: 760, size: 9, font }); page.drawText("Page " + doc.getPageCount(), { x: 290, y: 30, size: 9, font }); } }
    if (row === null) { y -= gap; continue; }
    page.drawText(row, { x: 72, y, size: 12, font });
    y -= 15; left--;
  }
  return Buffer.from(await doc.save());
}

// ---- The app ----

const types = { html: "text/html", js: "text/javascript", mjs: "text/javascript", css: "text/css" }, WORD = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
async function newPage(browser, { theme = "light", layout = {}, files = {}, picked, ...options } = {}) {
  const context = await browser.newContext({ viewport: { width: 1360, height: 860 }, acceptDownloads: true, ...options });
  await mockSignIn(context, "compare", { picked });
  const apps = Object.fromEntries(["cal", "checklist", "messaging", "document", "presentation", "pdf", "compare", "photo"].map(app => [app, true]));
  await context.route("https://script.google.com/**", route => route.fulfill({ json: { email: "test@example.com", theme, appAccess: apps, layout, banners: [], popups: [], requests: [] } }));
  await context.route("https://compare.charlesmaus.com/**", route => {
    const name = new URL(route.request().url()).pathname.slice(1) || "index.html";
    return existsSync(folder + name) ? route.fulfill({ body: readFileSync(folder + name), contentType: types[name.split(".").pop()] || "application/octet-stream" }) : route.fulfill({ status: 404 });
  });
  await context.route("https://www.googleapis.com/**", route => {
    const request = route.request(), url = new URL(request.url()), headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*, Authorization" };
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    assert.equal(request.method(), "GET", "Compare only reads");
    const [, id, exported] = /\/files\/([^/]+)(\/export)?$/.exec(url.pathname) || [], about = one => { const { body, hidden, ...rest } = files[one]; return { id: one, modifiedTime: "2026-12-26T18:00:00Z", ...rest }; };
    if (!id) return route.fulfill({ headers, json: { files: Object.keys(files).filter(one => !files[one].hidden).map(about) } });
    if (!files[id]) return route.fulfill({ status: 404, headers, json: {} });
    if (exported) { assert.equal(url.searchParams.get("mimeType"), WORD); return route.fulfill({ headers, body: files[id].body }); }
    return url.searchParams.get("alt") === "media" ? route.fulfill({ headers, body: files[id].body }) : route.fulfill({ headers, json: about(id) });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.errors = [];
  page.on("pageerror", error => page.errors.push(error.stack));
  page.on("console", message => { if (message.type() === "error" && !/status of 404/.test(message.text())) page.errors.push(message.text()); });
  await page.goto("https://compare.charlesmaus.com/");
  await page.locator("#versions textarea").first().waitFor();
  return { context, page };
}
const idle = page => page.waitForFunction(() => !document.documentElement.hasAttribute("data-busy"));
async function choose(page, side, ...files) {
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.locator('[data-side="' + side + '"]').getByRole("button", { name: "Choose a file" }).click()]);
  await chooser.setFiles(files.map(([name, buffer]) => ({ name, mimeType: "application/octet-stream", buffer })));
  await idle(page);
}
async function paste(page, older, newer) {
  await page.getByLabel("Older version").fill(older);
  await page.getByLabel("Newer version").fill(newer);
}
async function go(page) {
  await page.getByRole("button", { name: "Compare", exact: true }).click();
  await page.locator("#result").waitFor();
  await idle(page);
}
const back = async page => { await page.locator("#back").click(); await page.locator("#home").waitFor(); };
const total = page => page.locator("#total").textContent();
const rowTypes = page => page.locator("#rows .row").evaluateAll(all => all.map(one => one.dataset.type));
const shot = (page, name, options) => shots && page.screenshot({ path: shots + "/" + name + ".png", ...options });

const lease = ["Residential lease", "This lease is between the landlord and the tenant, and it starts on the first day of June.", "The tenant pays 900 dollars on the first day of each month. Rent paid after the fifth day has a late fee of 25 dollars.",
  "The landlord keeps the building in good repair, including the roof, the heating and the plumbing.", "Pets are not allowed in the apartment.", "The tenant gives 30 days of notice before moving out, in writing, and returns every key on the last day.",
  "Either side may end this lease early if the other side breaks one of its rules and does not fix the problem within two weeks."];
const newer = [lease[0], "This lease is between the landlord and the tenant, and it starts on the first day of July.", "The tenant pays 950 dollars on the first day of each month. Rent paid after the fifth day has a late fee of 25 dollars.",
  "Up to two cats are welcome.", lease[5], lease[3], lease[6]];

const tests = {
  "words, sentences and paragraphs"() {
    assert.equal(diff("The cat sat on the mat.", "The dog sat on the mat."), "The[- cat-]{+ dog+} sat on the mat.");
    assert.equal(diff("One. Two.", "One. New one. Two."), "One.{+ New one.+} Two.");
    assert.equal(diff("Pay $1,200.50 by 5:00 today.", "Pay $1,250.50 by 5:00 today."), "Pay $[-1,200.50-]{+1,250.50+} by 5:00 today.");
    assert.equal(diff("这是一个测试", "这是两个测试"), "这是[-一-]{+两+}个测试");
    assert.equal(diff("Same here.", "Same here."), "Same here.");
    assert.equal(diff("First one here.\nA whole other thing.", "First one here."), "First one here.\ndel: [-A whole other thing.-]");
    assert.equal(diff("", "All new."), "add: {+All new.+}");
  },
  "paragraphs split, joined and moved"() {
    assert.equal(diff("It rained all day long. We stayed home and read.", "It rained all day long.\nWe stayed home and read."), "It rained all day long.{+¶+}We stayed home and read.".replace("}We", "} We").replace("+} ", "+}"));
    const last = lease.join(" ");
    assert.deepEqual(compare(paragraphs(last), paragraphs(last.replace("within two weeks", "\nwithin two weeks")), { spaces: true }).rows.length, 1, "even a few words split off a long paragraph");
    const { rows, total } = compare(paragraphs(lease.join("\n")), paragraphs(newer.join("\n")), { spaces: true });
    assert.deepEqual([total.change, total.add, total.del, total.move], [2, 1, 1, 1]);
    const [from, to] = [rows.find(row => row.type === "moveOut"), rows.find(row => row.type === "moveIn")];
    assert.ok(from.partner === to && to.partner === from);
  },
  "what can be ignored"() {
    assert.equal(diff("“Don’t” ﬁnish\u00a0it", "\"Don't\" finish it"), "\"Don't\" finish it", "typed another way");
    assert.match(diff("Hello, World", "hello world"), /\[-/);
    assert.doesNotMatch(diff("Hello, World", "hello world", { capitals: true, punctuation: true }), /\[-|\{\+/);
    assert.match(diff("$5 + 3", "$5 3", { punctuation: true }), /\[- \+-\]/, "a sign isn't punctuation");
    assert.match(diff("two  spaces", "two spaces", { spaces: false }), /\[-/);
  },
  async "nothing is lost, in the result or in Word"() {
    const pool = ["a", "b", "the", "cat", ".", ",", "Dog", "dog", "“x”", "<&>", "don’t", "\t", "5.2"];
    const made = () => Array.from({ length: random(6) }, () => Array.from({ length: 1 + random(14) }, () => pool[random(pool.length)]).join(random(2) ? " " : "  ").trim()).filter(Boolean).join("\n");
    for (let round = 0; round < 1500; round++) {
      const texts = [made(), made()], sides = texts.map(paragraphs), options = { spaces: Boolean(random(2)), capitals: Boolean(random(2)), punctuation: Boolean(random(2)), breaks: Boolean(random(2)) };
      const result = compare(...sides, options), where = JSON.stringify([texts, options]);
      for (const [side, list, tokens] of [["a", sides[0], "left"], ["b", sides[1], "right"]]) {
        assert.deepEqual(result.rows.flatMap(row => row[side]), list.map((_, at) => at), where);
        for (const row of result.rows) assert.deepEqual(row.ops.flatMap(step => step[side] ?? []), row[tokens].map((_, at) => at), where);
      }
      if (round % 5) continue;
      const file = writeWord(result, ...sides, "Test"), text = side => side.map(one => one.runs[0].t);
      assert.deepEqual(await resolved(file, false), text(sides[0]), "rejected " + where);
      assert.deepEqual(await resolved(file, true), text(sides[1]), "accepted " + where);
    }
  },
  "long documents are quick"() {
    const long = () => Array.from({ length: 4000 }, () => Array.from({ length: 60 }, () => "word" + random(900)).join(" ")), older = long(), start = performance.now();
    const { total } = compare(paragraphs(older.join("\n")), paragraphs(older.flatMap((one, at) => at % 9 === 4 ? [one.replace(/ \w+ /, " changed ")] : at % 100 === 7 ? [] : [one]).join("\n")), { spaces: true });
    assert.deepEqual([total.del, total.add], [36, 0]);
    compare(paragraphs(older.join("\n")), paragraphs(long().join("\n")), { spaces: true });
    compare(paragraphs(older.slice(0, 500).join(" ")), paragraphs(older.slice(300, 800).join(" ")), { spaces: true });
    const took = performance.now() - start;
    assert.ok(took < 20000, Math.round(took) + " ms");
    return Math.round(took) + " ms";
  },
  async "pasted text, moving around and options"(browser) {
    const { page } = await newPage(browser);
    assert.ok(await page.locator("#compare").isDisabled());
    await shot(page, "home");
    await paste(page, lease.join("\n"), newer.join("\n\n"));
    await go(page);
    assert.equal(await total(page), "2 paragraphs changed, 1 added, 1 removed, 1 moved. 8 words added, 9 removed.");
    await shot(page, "computer");
    await page.locator("#later").click();
    assert.equal(await page.locator("#place").textContent(), "1 of 5");
    assert.match(await page.locator("[data-current]").textContent(), /June.*July/s);
    await page.keyboard.press("n");
    await page.keyboard.press("n");
    await page.keyboard.press("p");
    assert.equal(await page.locator("#place").textContent(), "2 of 5");
    await page.keyboard.press("p");
    await page.keyboard.press("p");
    assert.equal(await page.locator("#place").textContent(), "5 of 5", "goes around");
    await page.getByRole("button", { name: /Moved down/ }).click();
    assert.equal(await page.locator("[data-current]").getAttribute("data-type"), "moveIn");
    await page.getByRole("button", { name: "One column" }).click();
    assert.match(await page.locator("#rows").textContent(), /June July|JuneJuly/);
    await shot(page, "one-column");
    // Swapped, what was added is removed.
    await page.locator("#options > summary").click();
    await page.getByRole("button", { name: "Swap the two versions" }).click();
    assert.match(await total(page), /9 words added, 8 removed/);
    // A refresh keeps the result, the view and the options. Back goes to the two versions.
    await page.reload();
    await page.locator("#result").waitFor();
    assert.match(await total(page), /9 words added, 8 removed/);
    assert.equal(await page.locator("html").getAttribute("data-view"), "one");
    await page.goBack();
    await page.locator("#home").waitFor();
    assert.equal(await page.getByLabel("Older version").inputValue(), newer.join("\n\n"));
    await page.getByRole("button", { name: "Start over" }).click();
    assert.equal(await page.getByLabel("Older version").inputValue(), "");
    await paste(page, "Hello, World", "hello world");
    await go(page);
    await page.locator("#options > summary").click();
    await page.getByLabel("Ignore capital letters").check();
    await page.getByLabel("Ignore punctuation").check();
    assert.equal(await total(page), "Nothing changed. Both versions say the same thing.");
    assert.equal(await page.locator("#notes").textContent(), "Ignoring capital letters and punctuation.");
    assert.ok(await page.locator("#later").isDisabled());
    assert.deepEqual(page.errors, []);
  },
  async "hiding what stayed the same"(browser) {
    const { page } = await newPage(browser, { layout: { apps: { compare: { options: { unchanged: "hide", view: "one" } } } } });
    const text = Array.from({ length: 40 }, (_, at) => "Paragraph number " + at + " says something plain.");
    await paste(page, text.join("\n"), text.map((one, at) => at === 20 ? one.replace("plain", "new") : one).join("\n"));
    await go(page);
    assert.equal(await page.locator("html").getAttribute("data-view"), "one", "chosen in App manager");
    assert.deepEqual(await rowTypes(page), ["same", "change", "same"]);
    await page.getByRole("button", { name: "Show 19 paragraphs that stayed the same" }).click();
    assert.equal((await rowTypes(page)).length, 22);
    await page.locator("#options > summary").click();
    await page.getByLabel("Hide what stayed the same").uncheck();
    assert.equal((await rowTypes(page)).length, 40);
    assert.deepEqual(page.errors, []);
  },
  async "Word files, with everything in them"(browser) {
    const { page } = await newPage(browser, { theme: "dark" });
    const body = (count, bold, more) => line("The plan", '<w:pStyle w:val="Mine"/>') + line(words("Read this ") + words("very carefully", bold && "<w:b/>") + words(" before starting.")) +
      item("Gather the tools") + item("A sharp saw", 1, 1) + item("Cut the boards") + item("Wear gloves", 2) + table(["Boards", "Price"], ["Oak", count + " dollars"]) + line(picture) + more;
    const box = text => line(words("Beside the box.") + "<w:r><mc:AlternateContent><mc:Choice><w:drawing><w:txbxContent>" + line(text) + "</w:txbxContent></w:drawing></mc:Choice><mc:Fallback><w:pict><w:txbxContent>" + line(text) + "</w:txbxContent></w:pict></mc:Fallback></mc:AlternateContent></w:r>");
    const older = docx(body(40, false, box("Inside the box")), { footnote: "Prices from May.", header: "Draft one" });
    const newer = docx(body(55, true, box("Inside the big box") + line(words("Paint it") + '<w:ins>' + words(" twice") + "</w:ins><w:del><w:r><w:delText> once</w:delText></w:r></w:del>")), { image: "blue", footnote: "Prices from June.", header: "Draft two" });
    await choose(page, 0, ["Plan 1.docx", older], ["Plan 2.docx", newer]);
    assert.match(await page.locator("#versions").textContent(), /Plan 1.*Plan 2/s);
    await go(page);
    const text = await page.locator("#rows").textContent();
    for (const [name, wanted] of Object.entries({ numbers: /1\. Gather.*1\.a\) A sharp saw.*2\. Cut/s, bullets: /• Wear gloves/, table: /Oak │ 40 dollars.*Oak │ 55 dollars/s, box: /Inside the big box/, footnote: /Footnote Prices from June/, header: /Header Draft two/, tracked: /Paint it twice/ })) assert.match(text, wanted, name);
    assert.equal(text.match(/Inside the big box/g).length, 1, "text boxes are read once");
    assert.equal(await page.locator('[data-type="format"]').count(), 1);
    assert.deepEqual(await page.locator("span.look").allTextContents(), ["very", "carefully", "very", "carefully"], "on both sides");
    assert.equal(await page.locator("p.h2").count(), 2, "a heading from a style based on a heading");
    assert.equal(await page.locator("ins .picture img, del .picture img").count(), 2, "the picture was swapped");
    assert.match(await page.locator("#notes").textContent(), /“Plan 2” has tracked changes, which count as accepted here/);
    await shot(page, "word-dark");
    await page.locator("#options > summary").click();
    await page.getByLabel("Show formatting changes").uncheck();
    assert.equal(await page.locator('[data-type="format"]').count(), 0);
    await page.keyboard.press("Escape");
    await page.locator("#save > summary").click();
    const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download for Word" }).click()]);
    assert.equal(file.suggestedFilename(), "Plan 2 changes.docx");
    const saved = readFileSync(await file.path());
    if (shots) await file.saveAs(shots + "/changes.docx");
    assert.match((await resolved(new Blob([saved]), true)).join("\n"), /Oak │ 55 dollars/);
    // The marked file opens here too, and reads as the newer version.
    await back(page);
    await page.getByRole("button", { name: "Change the older version" }).click();
    await choose(page, 0, ["Marked.docx", saved]);
    await go(page);
    assert.doesNotMatch(await page.locator("#rows").textContent(), /40 dollars/);
    assert.deepEqual(page.errors, []);
  },
  async "PDFs"(browser) {
    const { page } = await newPage(browser);
    // The same words laid out differently aren't changes.
    await choose(page, 0, ["Lease.pdf", await pdf(lease.join("\n"), { lines: 5 })]);
    await choose(page, 1, ["Lease wide.pdf", await pdf(lease.join("\n"), { width: 330, lines: 9 })]);
    await go(page);
    assert.match(await total(page), /^Nothing changed/);
    assert.match(await page.locator("#notes").textContent(), /like a page number, which is left out/);
    await back(page);
    await page.getByRole("button", { name: "Change the newer version" }).click();
    await choose(page, 1, ["New lease.docx", docx(newer.map(one => line(one)).join(""))]);
    await go(page);
    assert.match(await total(page), /8 words added, 9 removed/);
    await shot(page, "pdf-and-word");
    // A word cut at the end of a line keeps its hyphen only when the other version has it.
    const cut = "This summer I will read books by a well-\nknown writer, who has made an unusu-\nally long list of them.";
    for (const [other, wanted] of [["This summer I will read books by a well-known writer, who has made an unusually long list of them.", /^Nothing changed/], ["This summer I will read books by a famous writer, who has made an unusually long list of them.", /^1 paragraph changed/]]) {
      await back(page);
      await page.getByRole("button", { name: "Start over" }).click();
      await choose(page, 0, ["Cut.pdf", await pdf(cut, { repeat: false, gap: 0 })]);
      await page.getByLabel("Newer version").fill(other);
      await go(page);
      assert.match(await total(page), wanted);
    }
    assert.deepEqual(page.errors, []);
  },
  async "files that can't be compared"(browser) {
    const { page } = await newPage(browser), empty = await PDFDocument.create();
    empty.addPage();
    for (const [name, buffer, wanted] of [["Old.doc", Buffer.from("d0cf11e0a1b11ae1", "hex"), /older Word file or has a password/], ["Notes.rtf", Buffer.from("{\\rtf1 hi}"), /rich text/], ["Scan.pdf", Buffer.from(await empty.save()), /pictures of pages/],
      ["Bad.pdf", Buffer.from("%PDF-1.4 nothing"), /damaged/], ["Sheet.xlsx", Buffer.from(zipSync({ "xl/workbook.xml": strToU8("<a/>") })), /isn’t a Word document/], ["Bad.docx", Buffer.from("PK nothing"), /damaged/], ["Photo.png", dot("red"), /can’t be compared/], ["Blank.docx", docx("<w:p/>"), /no words/]]) {
      await choose(page, 0, [name, buffer]);
      assert.match(await page.locator("#home-status").textContent(), wanted, name);
    }
    assert.ok(await page.locator("#compare").isDisabled());
    await choose(page, 0, ["Windows.txt", Buffer.from([0x63, 0x61, 0x66, 0xe9])]);
    await page.getByLabel("Newer version").fill("café");
    await go(page);
    assert.match(await total(page), /^Nothing changed/, "older text files");
    assert.deepEqual(page.errors, []);
  },
  async "Google Drive"(browser) {
    const files = { doc1: { name: "Lease draft", mimeType: "application/vnd.google-apps.document", body: docx(lease.map(one => line(one)).join("")) }, text2: { name: "Lease final.txt", mimeType: "text/plain", body: Buffer.from(newer.join("\n")), hidden: true } };
    const { page } = await newPage(browser, { files, picked: "text2" });
    await page.locator('[data-side="0"]').getByRole("button", { name: "Google Drive" }).click();
    await page.getByRole("button", { name: /Lease draft Google Doc|Lease draft/ }).click();
    await page.locator('[data-side="0"] .chosen').getByText("Google Doc").waitFor();
    await page.locator('[data-side="1"]').getByRole("button", { name: "Google Drive" }).click();
    await page.locator("#drive-files .file").waitFor();
    await shot(page, "drive");
    await page.getByRole("button", { name: "Find another file in Google Drive…" }).click();
    await page.locator('[data-side="1"] .chosen').getByText("Lease final").waitFor();
    await go(page);
    assert.match(await total(page), /8 words added, 9 removed/);
    assert.deepEqual(page.errors, []);
  },
  async "on a phone"(browser) {
    const { page } = await newPage(browser, { ...devices["iPhone 13"], defaultBrowserType: undefined });
    await shot(page, "phone-home");
    const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
    assert.ok(await fits());
    await paste(page, lease.join("\n"), newer.join("\n"));
    await go(page);
    assert.equal(await page.locator("html").getAttribute("data-view"), "one");
    assert.ok(await fits());
    await page.locator("#later").click();
    await shot(page, "phone");
    for (const menu of ["options", "save"]) {
      await page.locator("#" + menu + " > summary").click();
      const box = await page.locator("#" + menu + " .menu-body").boundingBox();
      assert.ok(box.x >= 0 && box.x + box.width <= page.viewportSize().width, menu + " fits");
    }
    assert.deepEqual(page.errors, []);
  },
  async "printing shows all of it"(browser) {
    const { page } = await newPage(browser), text = Array.from({ length: 120 }, (_, at) => "Line " + at + " of the document.");
    await paste(page, text.join("\n"), [...text.slice(0, 119), "The very end."].join("\n"));
    await go(page);
    const printed = await page.pdf({ format: "Letter" }), doc = await PDFDocument.load(printed);
    if (shots) (await import("node:fs")).writeFileSync(shots + "/print.pdf", printed);
    assert.ok(doc.getPageCount() > 2, doc.getPageCount() + " pages");
    assert.deepEqual(page.errors, []);
  }
};

const only = process.argv[2], browser = await chromium.launch();
let failed = 0;
for (const [name, test] of Object.entries(tests)) {
  if (only && !name.includes(only)) continue;
  try { const note = await test(browser); console.log("Passed: " + name + (note ? " (" + note + ")" : "") + "."); }
  catch (error) { failed++; console.error("FAILED: " + name + "\n" + (error.stack || error)); }
  await Promise.all(browser.contexts().map(context => context.close()));
}
await browser.close();
if (failed) process.exit(1);
