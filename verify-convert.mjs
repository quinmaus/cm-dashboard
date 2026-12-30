// Changes real files in a real browser, with a stand-in for sign-in, then reads the finished files with other programs.
// Needs ffmpeg, LibreOffice and Poppler. Run node verify-convert.mjs from the repository, with Playwright available.
const HEIC = "AAAAHGZ0eXBoZWljAAAAAG1pZjFoZWljbWlhZgAAAX1tZXRhAAAAAAAAACFoZGxyAAAAAAAAAABwaWN0AAAAAAAAAAAAAAAAAAAAACJpbG9jAAAAAERAAAEAAQAAAAABoQABAAAAAAAAAHAAAAAjaWluZgAAAAAAAQAAABVpbmZlAgAAAAABAABodmMxAAAAAA5waXRtAAAAAAABAAAA/WlwcnAAAADdaXBjbwAAAHZodmNDAQNwAAAAkAAAAAAAHvAA/P34+AAADwNgAAEAGEABDAH//wNwAAADAJAAAAMAAAMAHroCQGEAAQAqQgEBA3AAAAMAkAAAAwAAAwAeoCCBBZbq5Ka5uAhoMCAAAAMDIAAAAwAhYgABAAZEAcFzwIkAAAATY29scm5jbHgAAQANAAaAAAAAFGlzcGUAAAAAAAAAQAAAAEAAAAAoY2xhcAAAAEAAAAABAAAAMAAAAAEAAAAAAAAAAv////AAAAACAAAAEHBpeGkAAAAAAwgICAAAABhpcG1hAAAAAAAAAAEAAQWBAgMFhAAAAHhtZGF0AAAAbCgBrw7gV4YDk6/2u4n//ow7kP5tL0wU/77R2n+MiJ//y0eLFf2d7WbBnoq1WvjHVHknutyTh8Djlx/xPRFnq1QQRvdf9HftaoMKmAvVXMs5OvKasdKNtVCKtHa8isoX1RgF/3n/f7t1vj4ITg==";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { mockSignIn } from "./auth/mock.mjs";
import { zipSync, unzipSync } from "./convert-pages/vendor/fflate.mjs";

const require = createRequire(import.meta.url), { chromium, devices } = require("playwright");
const folder = fileURLToPath(new URL("convert-pages/", import.meta.url)), spot = mkdtempSync(tmpdir() + "/convert-"), shots = process.env.SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const types = { html: "text/html", js: "text/javascript", mjs: "text/javascript", css: "text/css", wasm: "application/wasm", ttf: "font/ttf" };
const run = (name, ...args) => execFileSync(name, args, { cwd: spot, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
const text = value => new TextEncoder().encode(value);

// ---- Files to try ----

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const p = (words, about = "") => "<w:p>" + (about && "<w:pPr>" + about + "</w:pPr>") + "<w:r><w:t>" + words + "</w:t></w:r></w:p>";
const field = code => '<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> ' + code + ' </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>1</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>';
const row = (cells, about = "") => "<w:tr>" + about + cells.map(cell => "<w:tc>" + p(cell) + "</w:tc>").join("") + "</w:tr>";
function word() {
  const kinds = "http://schemas.openxmlformats.org/", part = "application/vnd.openxmlformats-officedocument.wordprocessingml.";
  const files = {
    "[Content_Types].xml": '<Types xmlns="' + kinds + 'package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' + [["document", "document.main"], ["styles", "styles"], ["numbering", "numbering"], ["header1", "header"], ["footer1", "footer"]].map(([name, type]) => '<Override PartName="/word/' + name + '.xml" ContentType="' + part + type + '+xml"/>').join("") + "</Types>",
    "_rels/.rels": '<Relationships xmlns="' + kinds + 'package/2006/relationships"><Relationship Id="a" Type="' + kinds + 'officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    "word/_rels/document.xml.rels": '<Relationships xmlns="' + kinds + 'package/2006/relationships">' + [["styles", "styles"], ["numbering", "numbering"], ["header", "header1"], ["footer", "footer1"]].map(([type, name]) => '<Relationship Id="' + type + '" Type="' + kinds + "officeDocument/2006/relationships/" + type + '" Target="' + name + '.xml"/>').join("") + "</Relationships>",
    "word/styles.xml": "<w:styles " + W + '><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:pPr><w:spacing w:after="160" w:line="259" w:lineRule="auto"/></w:pPr></w:style><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:rPr><w:b/><w:sz w:val="32"/></w:rPr></w:style></w:styles>',
    "word/numbering.xml": "<w:numbering " + W + '><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="lowerLetter"/><w:lvlText w:val="%1)"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>',
    "word/header1.xml": "<w:hdr " + W + ">" + p("Riverside news") + "</w:hdr>",
    "word/footer1.xml": "<w:ftr " + W + "><w:p><w:r><w:t xml:space=\"preserve\">Page </w:t></w:r>" + field("PAGE") + '<w:r><w:t xml:space="preserve"> of </w:t></w:r>' + field("NUMPAGES") + "</w:p></w:ftr>",
    "word/document.xml": "<w:document " + W + "><w:body>" + p("Spring plan", '<w:pStyle w:val="Heading1"/>') + p("Café, naïve and Łódź. Then 日本語.") + ["Rakes", "Gloves", "Water"].map(item => p(item, '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>')).join("")
      + Array.from({ length: 60 }, (_, at) => p("Paragraph " + (at + 1) + " says that everyone should bring a hat, because there is very little shade by the river in the afternoon.")).join("")
      + '<w:tbl><w:tblPr><w:tblW w:w="9000" w:type="dxa"/></w:tblPr><w:tblGrid><w:gridCol w:w="4500"/><w:gridCol w:w="4500"/></w:tblGrid>' + row(["Volunteer", "Job"], "<w:trPr><w:tblHeader/></w:trPr>") + Array.from({ length: 70 }, (_, at) => row(["Person " + (at + 1), "Job " + (at + 1)])).join("") + "</w:tbl>" + p("The end")
      + '<w:sectPr><w:headerReference w:type="default" r:id="header"/><w:footerReference w:type="default" r:id="footer"/><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>'
  };
  return Buffer.from(zipSync(Object.fromEntries(Object.entries(files).map(([name, xml]) => [name, text('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' + xml)]))));
}
const notes = "# Trip plan\n\nSome **bold** words, a [link](https://example.com/a%20b) and `code`.\n\n- One\n- Two\n  - Inside\n\n1. First\n2. Second\n\n| Item | Cost |\n|---|---|\n| Tent | 80 |\n\n<script>top.ran = 1</script><img src=x onerror=\"top.ran = 1\">\n";
const page = '<!doctype html><title>My page</title><style>h1{color:#06c}.b{background:#fde;border:2px solid #a00}</style><script>top.ran=1</script><h1 onclick="top.ran=1">Hello page</h1><p class="b">Boxed words</p><img src="https://tracker.example/pixel.png"><a href="javascript:top.ran=1">Bad link</a><p style="break-before:page">Second sheet</p>';
const XLSX = require("./convert-pages/vendor/xlsx.full.min.js");
function sheets() {
  const book = XLSX.utils.book_new(), hours = XLSX.utils.aoa_to_sheet([["Name", "Hours", "Pay"], ...Array.from({ length: 90 }, (_, at) => ["Person " + (at + 1), at / 4, at * 12.5])]);
  for (let at = 2; at < 92; at++) hours["C" + at].z = "$#,##0.00";
  XLSX.utils.book_append_sheet(book, hours, "Hours");
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([["Añejo", 'a, "b"']]), "Notes");
  return XLSX.write(book, { type: "buffer", bookType: "xlsx" });
}
const make = (name, ...args) => { run("ffmpeg", "-v", "error", "-y", ...args, name); return readFileSync(spot + "/" + name); };
const tone = ["-f", "lavfi", "-i", "sine=frequency=440:duration=2:sample_rate=44100"];

// ---- The browser ----

async function open(browser, options = {}) {
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 }, acceptDownloads: true, ...options });
  await mockSignIn(context, "convert");
  await context.route("https://script.google.com/**", route => route.fulfill({ json: { email: "test@example.com", theme: options.theme || "light", appAccess: { document: true, pdf: true, convert: true }, layout: options.layout || {}, banners: [], popups: [], requests: [] } }));
  const outside = [];
  await context.route(url => !/^(blob|data)/.test(url.protocol) && !/charlesmaus\.com$|script\.google\.com$/.test(url.hostname), route => { outside.push(route.request().url()); return route.abort(); });
  await context.route("https://convert.charlesmaus.com/**", route => {
    const name = new URL(route.request().url()).pathname.slice(1) || "index.html";
    return existsSync(folder + name) ? route.fulfill({ body: readFileSync(folder + name), contentType: types[name.split(".").pop()] || "application/octet-stream" }) : route.fulfill({ status: 404 });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  page.errors = []; page.outside = outside;
  page.on("pageerror", error => page.errors.push(error.stack));
  await page.goto("https://convert.charlesmaus.com/");
  await page.locator("#home").waitFor();
  return page;
}
const file = (name, buffer, mimeType = "") => ({ name, mimeType, buffer: Buffer.from(buffer) });
const add = (page, ...files) => page.locator("#chooser").setInputFiles(files);
const pick = (page, kind, to) => page.locator('input[name="to-' + kind + '"][value="' + to + '"]').check({ force: true });
async function convert(page) {
  await page.locator("#go").click();
  await page.waitForFunction(() => document.getElementById("stop").hidden, null, { timeout: 60000 });
  return page.locator(".list small").allTextContents();
}
async function download(page, press = () => page.locator(".row-actions button", { hasText: "Download" }).first().click()) {
  const [saved] = await Promise.all([page.waitForEvent("download"), press()]);
  return { name: saved.suggestedFilename(), bytes: readFileSync(await saved.path()) };
}
// One file, changed to one type, on a page of its own.
async function change(browser, item, kind, to) {
  const page = await open(browser);
  await add(page, item);
  await pick(page, kind, to);
  const [note] = await convert(page);
  const made = await page.locator(".row-actions button", { hasText: "Download" }).count() ? await download(page) : {};
  const ran = await page.evaluate(() => window.ran);
  assert.equal(ran, undefined, "nothing in a file runs");
  assert.deepEqual(page.outside, [], "nothing is loaded from or sent to the internet");
  assert.deepEqual(page.errors, []);
  await page.context().close();
  if (made.bytes) writeFileSync(spot + "/" + to + "-" + made.name, made.bytes);
  return { ...made, note, path: spot + "/" + to + "-" + made.name };
}
const words = path => run("pdftotext", "-layout", path, "-");
const pagesOf = path => words(path).split("\f").slice(0, -1);
const looks = path => { const [width, height] = run("ffprobe", "-v", "error", "-show_entries", "stream=width,height", "-of", "csv=p=0", path).trim().split(",").map(Number); return { width, height, rgb: execFileSync("ffmpeg", ["-v", "error", "-i", path, "-f", "rawvideo", "-pix_fmt", "rgb24", "-frames:v", "1", "-"], { maxBuffer: 1e8 }) }; };
const near = (rgb, at, color) => color.every((value, i) => Math.abs(rgb[at * 3 + i] - value) < 30);

const tests = {
  async "Word to PDF"(browser, ok) {
    const made = await change(browser, file("Plan.docx", word()), "document", "pdf"), pages = pagesOf(made.path);
    assert.equal(made.name, "Plan.pdf");
    assert.match(made.note, /small pictures/);
    for (const part of ["Spring plan", "Café, naïve and Łódź", "Paragraph 60", "Person 70", "The end"]) assert.ok(pages.join().includes(part), part);
    assert.match(pages[0], /a\)\s+Rakes[\s\S]*b\)\s+Gloves[\s\S]*c\)\s+Water/);
    ok("words, accents and Word's own list letters are real text");
    pages.forEach((page, at) => { assert.ok(page.includes("Riverside news")); assert.ok(page.includes("Page " + (at + 1) + " of " + pages.length), page.slice(-200)); });
    ok("every page has its header and right page number");
    const tables = pages.filter(page => /Person \d+/.test(page));
    assert.ok(tables.length > 1 && tables.every(page => page.includes("Volunteer")));
    ok("a long table repeats its top row");
    writeFileSync(spot + "/Plan.docx", word());
    run("soffice", "-env:UserInstallation=file://" + spot + "/office1", "--headless", "--convert-to", "pdf", "Plan.docx");
    const other = pagesOf(spot + "/Plan.pdf");
    assert.ok(Math.abs(other.length - pages.length) <= 1, "LibreOffice makes " + other.length + " pages, not " + pages.length);
    ok("it takes as many pages as in LibreOffice, give or take one");
    const box = run("pdffonts", made.path);
    assert.match(box, /Carlito/); assert.ok(made.bytes.length < 400000);
  },
  async "Markdown and web pages"(browser, ok) {
    const [pdf, docx, html, txt, web, webText] = await Promise.all([change(browser, file("Trip.md", notes), "document", "pdf"), change(browser, file("Trip.md", notes), "document", "docx"), change(browser, file("Trip.md", notes), "document", "html"), change(browser, file("Trip.md", notes), "document", "txt"), change(browser, file("page.html", page), "document", "pdf"), change(browser, file("page.html", page), "document", "txt")]);
    assert.match(words(pdf.path), /Trip plan[\s\S]*Some bold words, a link and code\.[\s\S]*•\s+One[\s\S]*◦\s+Inside[\s\S]*2\.\s+Second[\s\S]*Tent\s+80/);
    assert.ok(pdf.bytes.includes("https://example.com/a%20b") || run("pdftohtml", "-stdout", "-i", pdf.path).includes("https://example.com/a%20b"));
    ok("Markdown becomes a PDF with lists, tables and working links");
    const xml = new TextDecoder().decode(unzipSync(new Uint8Array(docx.bytes))["word/document.xml"]);
    assert.match(xml, /Heading1/); assert.match(xml, /<w:b\/>/); assert.match(xml, /w:hyperlink/);
    run("soffice", "-env:UserInstallation=file://" + spot + "/office2", "--headless", "--convert-to", "pdf", "--outdir", "word", docx.path);
    assert.match(words(spot + "/word/docx-Trip.pdf"), /Trip plan[\s\S]*Some bold words[\s\S]*1\.\s+First[\s\S]*Tent\s+80/);
    ok("the Word file opens in another program");
    const made = html.bytes.toString();
    assert.ok(!/<script|onerror|javascript:/i.test(made)); assert.match(made, /<h1[^>]*>Trip plan<\/h1>/);
    assert.match(txt.bytes.toString(), /- One\n- Two\n {2}- Inside/); assert.match(txt.bytes.toString(), /Item\tCost\nTent\t80/);
    const pages = pagesOf(web.path);
    assert.equal(pages.length, 2); assert.match(pages[0], /Boxed words/); assert.match(pages[1], /Second sheet/);
    assert.match(webText.bytes.toString(), /Hello page/);
    ok("web pages convert without running or loading anything");
  },
  async "spreadsheets"(browser, ok) {
    const people = "Name,Zip,Score\nAna,00123,4.50\nJosé,80202,-3\n\"Lee, Kim\",1234567890123456789,12\n";
    const [csv, excel, pdf] = await Promise.all([change(browser, file("hours.xlsx", sheets()), "table", "csv"), change(browser, file("people.csv", people), "table", "xlsx"), change(browser, file("hours.xlsx", sheets()), "table", "pdf")]);
    const files = unzipSync(new Uint8Array(csv.bytes));
    assert.deepEqual(Object.keys(files), ["hours - Hours.csv", "hours - Notes.csv"]);
    assert.match(new TextDecoder().decode(files["hours - Hours.csv"]), /Person 3,0\.5,\$25\.00/);
    assert.match(new TextDecoder().decode(files["hours - Notes.csv"]), /Añejo,"a, ""b"""/);
    ok("each sheet becomes a CSV with the values as shown");
    const cells = XLSX.read(excel.bytes).Sheets.Sheet1;
    assert.deepEqual([cells.B2.v, cells.B3.v, cells.B4.v, cells.A3.v, cells.C2.v], ["00123", 80202, "1234567890123456789", "José", 4.5]);
    ok("numbers are numbers in Excel, and ZIP codes and long numbers stay whole");
    const pages = pagesOf(pdf.path);
    assert.ok(pages.length >= 3 && pages.slice(0, -1).every(page => /Name\s+Hours\s+Pay/.test(page)));
    ok("a spreadsheet PDF repeats its headings");
  },
  async "pictures"(browser, ok) {
    const heic = await change(browser, file("IMG_1.HEIC", Buffer.from(HEIC, "base64")), "picture", "jpg"), seen = looks(heic.path);
    assert.equal(heic.name, "IMG_1.jpg"); assert.deepEqual([seen.width, seen.height], [64, 48]);
    assert.ok(near(seen.rgb, 64 * 20 + 8, [220, 30, 30]) && near(seen.rgb, 64 * 20 + 56, [30, 60, 220]));
    ok("an iPhone photo becomes a JPG with the right colors");
    const clear = make("clear.png", "-f", "lavfi", "-i", "color=c=red@0.0:s=300x200,format=rgba", "-frames:v", "1"), photo = make("photo.jpg", "-f", "lavfi", "-i", "testsrc=s=1200x800", "-frames:v", "1");
    // Marks the photo as taken sideways, with a place in the notes.
    const note = Buffer.concat([Buffer.from("Exif\0\0MM\0*\0\0\0\x08\0\x01\x01\x12\0\x03\0\0\0\x01\0\x06\0\0\0\0\0\0SecretPlace", "latin1")]), size = Buffer.alloc(2); size.writeUInt16BE(note.length + 2);
    const turned = Buffer.concat([photo.subarray(0, 2), Buffer.from([0xff, 0xe1]), size, note, photo.subarray(2)]);
    const [white, small, straight, webp, svg] = await Promise.all([change(browser, file("clear.png", clear), "picture", "jpg"), change(browser, file("photo.jpg", photo), "picture", "webp"), change(browser, file("side.jpg", turned), "picture", "pdf"), change(browser, file("side.jpg", turned), "picture", "png"),
      change(browser, file("star.svg", '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 10"><rect width="20" height="10" fill="#00f"/></svg>'), "picture", "png")]);
    assert.ok(near(looks(white.path).rgb, 5, [255, 255, 255])); assert.equal(looks(small.path).width, 1200);
    assert.deepEqual([looks(webp.path).width, looks(webp.path).height], [800, 1200]);
    assert.ok(near(looks(svg.path).rgb, 5, [0, 0, 255]));
    assert.ok(!straight.bytes.includes("SecretPlace")); assert.match(run("pdfinfo", straight.path), /612 x 792/);
    ok("see-through turns white in a JPG, sideways photos stand up, and the notes about where they were taken are left out");
    const page = await open(browser);
    await add(page, file("a.jpg", photo), file("b.jpg", photo), file("c.png", clear));
    await pick(page, "picture", "pdf");
    await page.getByLabel("Put them all in one PDF").check();
    const rows = await convert(page), { name, bytes } = await download(page);
    assert.equal(name, "a and 2 more.pdf"); assert.match(rows[0], /3 pages/);
    writeFileSync(spot + "/all.pdf", bytes);
    assert.match(run("pdfinfo", spot + "/all.pdf"), /Pages:\s+3/);
    await page.locator(".more select").first().selectOption("800");
    await pick(page, "picture", "png");
    await convert(page);
    const zip = await download(page, () => page.locator("#all").click()), inside = unzipSync(new Uint8Array(zip.bytes));
    assert.deepEqual(Object.keys(inside), ["a.png", "b.png", "c.png"]);
    writeFileSync(spot + "/a.png", inside["a.png"]);
    assert.equal(looks(spot + "/a.png").width, 800);
    ok("several pictures go in one PDF, or a zip, at a chosen size");
  },
  async "sound"(browser, ok) {
    const wav = make("tone.wav", ...tone, "-ac", "2", "-metadata", "title=My song"), film = make("film.webm", "-f", "lavfi", "-i", "testsrc=d=2:s=320x240", ...tone, "-c:v", "libvpx", "-c:a", "libopus"), silent = make("silent.webm", "-f", "lavfi", "-i", "testsrc=d=1:s=64x64", "-c:v", "libvpx");
    const about = path => run("ffprobe", "-v", "error", "-show_entries", "stream=codec_type,codec_name:format=duration", "-of", "csv=p=0", path).trim().split("\n");
    const loud = path => Number(execFileSync("sh", ["-c", 'ffmpeg -hide_banner -i "$1" -af volumedetect -f null - 2>&1', "sh", path], { encoding: "utf8" }).match(/mean_volume: (-?[\d.]+)/)[1]);
    const made = await Promise.all([["mp3", "mp3"], ["m4a", "aac"], ["ogg", "opus"], ["flac", "flac"]].map(async ([to, codec]) => {
      const done = await change(browser, file("tone.wav", wav), "sound", to), [stream, seconds] = about(done.path);
      assert.equal(done.name, "tone." + to); assert.equal(stream, codec + ",audio"); assert.ok(Math.abs(seconds - 2) < .15, to + " lasts " + seconds);
      assert.ok(Math.abs(loud(done.path) - loud(spot + "/tone.wav")) < 1.5, to + " is as loud");
    }));
    assert.equal(made.length, 4);
    ok("a sound becomes MP3, M4A, OGG and FLAC, just as long and as loud");
    const [heard, back, none] = await Promise.all([change(browser, file("film.webm", film, "video/webm"), "sound", "mp3"), change(browser, file("tone.flac", readFileSync(spot + "/flac-tone.flac")), "sound", "wav"), change(browser, file("silent.webm", silent), "sound", "mp3")]);
    assert.equal(about(heard.path).length, 2); assert.equal(about(back.path)[0], "pcm_s16le,audio");
    assert.match(none.note, /no sound in this file/);
    ok("a video gives its sound, and a silent one says so");
  },
  async "PDFs"(browser, ok) {
    const page = await open(browser);
    await add(page, file("Trip.md", "# Page one\n\nHello there.\n\n<p style='break-before:page'>Page two</p>"));
    await convert(page);
    const { bytes } = await download(page);
    await page.context().close();
    const [jpg, txt, bad] = await Promise.all([change(browser, file("Trip.pdf", bytes), "pdf", "jpg"), change(browser, file("Trip.pdf", bytes), "pdf", "txt"), change(browser, file("broken.pdf", "%PDF-1.4 nothing"), "pdf", "png")]);
    const pages = unzipSync(new Uint8Array(jpg.bytes));
    assert.deepEqual(Object.keys(pages), ["Trip - page 1.jpg", "Trip - page 2.jpg"]);
    writeFileSync(spot + "/one.jpg", pages["Trip - page 1.jpg"]);
    assert.equal(looks(spot + "/one.jpg").width, 1275);
    assert.match(txt.bytes.toString(), /Page one\n+Hello there\.\n+Page two/);
    assert.match(bad.note, /couldn’t be opened/);
    ok("pages become pictures, words become text, and a broken PDF says so");
  },
  async "the page"(browser, ok) {
    const page = await open(browser), photo = make("two.jpg", "-f", "lavfi", "-i", "testsrc=s=900x600", "-frames:v", "1");
    if (shots) await page.screenshot({ path: shots + "/start.png" });
    await add(page, file("old.doc", "x"), file("empty.txt", ""), file("slides.pptx", "x"));
    assert.match(await page.locator("#home-status").textContent(), /save it as \.docx first.*empty.*PowerPoint/s);
    await add(page, file("a.jpg", photo), file("b.jpg", "not a picture"), file("Trip.md", notes), file("broken.docx", "PK nothing"), file("old.docx", Buffer.from([0xd0, 0xcf, 0x11, 0xe0])), file("people.csv", "A,B\n1,2\n"));
    await pick(page, "picture", "png");
    const rows = await convert(page);
    assert.match(rows[0], /a\.png/); assert.match(rows[1], /couldn’t be opened/);
    assert.ok(rows.some(row => /damaged/.test(row)) && rows.some(row => /password, or it’s the older/.test(row)), rows.join("\n"));
    assert.match(await page.locator("#progress").textContent(), /4 files|3 files/);
    ok("a file that fails says why and doesn't stop the others");
    await pick(page, "picture", "webp");
    assert.equal(await page.locator(".group").first().locator("button", { hasText: "Download" }).count(), 0);
    assert.match(await page.locator("#go").textContent(), /Convert \d more files/);
    await page.locator("#clear").click();
    assert.ok(await page.locator("#files").isHidden());
    ok("changing the type asks to convert again, and the list can be cleared");
    const long = make("long.wav", "-f", "lavfi", "-i", "anoisesrc=d=900:r=44100", "-ac", "2");
    await add(page, file("long.wav", long.length < 50e6 ? long : long.subarray(0, 49e6)));
    await page.locator("#go").click();
    await page.waitForTimeout(400);
    await page.locator("#stop").click();
    await page.locator("#go").waitFor();
    assert.match(await page.locator("#progress").textContent(), /Stopped/);
    ok("Stop stops");
    assert.deepEqual(page.errors, []);
    await page.context().close();
  },
  async "phone and dark mode"(browser, ok) {
    const page = await open(browser, { ...devices["iPhone 14"], theme: "dark" }), wide = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    assert.ok(await wide() <= 0);
    if (shots) await page.screenshot({ path: shots + "/phone-start.png" });
    await add(page, file("IMG_4021.HEIC", Buffer.from(HEIC, "base64")), file("A very long name for a sound that goes on and on for a while.wav", make("p.wav", ...tone)), file("Trip.md", notes));
    assert.ok(await wide() <= 0);
    await convert(page);
    assert.ok(await wide() <= 0);
    for (const button of await page.locator("#files button:visible").all()) assert.ok((await button.boundingBox()).height >= 40, await button.textContent());
    if (shots) await page.screenshot({ path: shots + "/phone.png", fullPage: true });
    await page.context().close();
    ok("everything fits on a phone, in dark mode");
  }
};

const browser = await chromium.launch(), wanted = process.argv[2] || "";
const results = await Promise.allSettled(Object.entries(tests).filter(([name]) => name.toLowerCase().includes(wanted.toLowerCase())).map(async ([name, test]) => {
  try { await test(browser, about => console.log("ok  " + name + ": " + about)); }
  catch (error) { console.error("FAILED  " + name + "\n" + error.stack); throw error; }
}));
await browser.close();
if (results.some(result => result.status === "rejected")) process.exit(1);
console.log("File converter works.");
