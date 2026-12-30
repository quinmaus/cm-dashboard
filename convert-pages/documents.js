// Opens Word files, notes and web pages, and writes them as another type.
import { script, module } from "./script.js";
import { frame, settle, read, writer, PAPER } from "./print.js";
import { wordFile } from "./word-file.js";

export const WORD = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const parse = html => new DOMParser().parseFromString(html, "text/html");
const escape = text => text.replace(/[&<>"]/g, sign => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[sign]);

export function decode(bytes) {
  const start = new Uint8Array(bytes, 0, Math.min(3, bytes.byteLength));
  if (start[0] === 0xff && start[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (start[0] === 0xfe && start[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { return new TextDecoder("windows-1252").decode(bytes); }
}
// Takes out everything that could run, or fetch something, when the page is opened.
function clean(doc) {
  doc.querySelectorAll("script,iframe,frame,object,embed,link,base,meta,template,audio,video,portal,foreignObject").forEach(node => node.remove());
  doc.querySelectorAll("noscript").forEach(node => node.replaceWith(...node.childNodes));
  for (const node of doc.querySelectorAll("*")) for (const { name, value } of [...node.attributes]) {
    if (/^on/i.test(name) || name === "srcdoc" || /^(href|src|action|formaction|xlink:href)$/i.test(name) && /^\s*(javascript|vbscript|data:text)/i.test(value.replace(/[\u0000-\u0020]/g, ""))) node.removeAttribute(name);
  }
  return doc;
}
const isZip = bytes => new Uint8Array(bytes, 0, Math.min(2, bytes.byteLength)).join() === "80,75";
function checkWord(bytes) {
  if (!isZip(bytes)) throw new Error(new Uint8Array(bytes)[0] === 0xd0 ? "This Word file has a password, or it’s the older .doc type. Open it in Word and save it as .docx first." : "This Word file couldn’t be opened. It may be damaged.");
}

// The words, headings, lists, tables and pictures, without a layout.
async function plainPage(file, type) {
  const bytes = await file.arrayBuffer();
  if (type === "docx") {
    checkWord(bytes);
    const mammoth = await script("mammoth.browser.min.js", "mammoth");
    const { value } = await mammoth.convertToHtml({ arrayBuffer: bytes }, { styleMap: ["u => u", "strike => s", "p[style-name='Title'] => h1.title:fresh", "p[style-name='Subtitle'] => p.subtitle:fresh"] })
      .catch(() => { throw new Error("This Word file couldn’t be opened. It may be damaged."); });
    // A tab would be lost in a web page, so it becomes a wide space.
    return clean(parse(value.replace(/\t/g, "\u2003")));
  }
  const text = decode(bytes).replace(/^\ufeff/, "").replace(/\r\n?/g, "\n");
  if (type === "md") {
    const { marked } = await module("marked.esm.js");
    return clean(parse(await marked.parse(text.replace(/^---\n[\s\S]*?\n---\n/, ""), { gfm: true })));
  }
  if (type === "txt") return parse(text.split("\n").map(line => '<p class="line">' + escape(line) + "</p>").join(""));
  return clean(parse(text));
}

const look = `body{font:11pt/1.5 Arial,sans-serif;color:#1b1b1b;overflow-wrap:break-word}h1,h2,h3,h4,h5,h6{line-height:1.25;margin:1.3em 0 .5em}h1{font-size:2em}h2{font-size:1.5em}h3{font-size:1.2em}
body>:first-child{margin-top:0}p,ul,ol,blockquote,pre,table{margin:0 0 .8em}li>p{margin:0}ul,ol{padding-left:2em}li>ul,li>ol{margin:0}code,pre{font-family:"Courier New",monospace;font-size:.9em}code{background:#f1f1ee}pre{padding:.8em;background:#f1f1ee;white-space:pre-wrap}
pre code{background:none;font-size:1em}blockquote{margin-left:0;padding-left:1em;border-left:3px solid #c9cfc9;color:#555}table{border-collapse:collapse;max-width:100%}td,th{padding:.35em .6em;border:1px solid #c4c9c4;text-align:left;vertical-align:top}th{background:#eef1ee}
td>p,th>p{margin:0}img{max-width:100%;height:auto}hr{border:0;border-top:1px solid #bbb;margin:1.5em 0}a{color:#1a5fb4}.title{font-size:2.2em}.subtitle{color:#666;font-size:1.2em}`;
const titleOf = (doc, name) => doc.title.trim() || name;

// ---- Text ----

function plainText(doc) {
  let out = "";
  const line = (count = 1) => { out = out.replace(/[ \t]+$/, ""); while (out && !out.endsWith("\n".repeat(count))) out += "\n"; };
  const walk = (node, depth, exact) => {
    if (node.nodeType === 3) {
      const words = exact ? node.data : node.data.replace(/[ \t\n\r]+/g, " ");
      out += !exact && /(^|\s)$/.test(out) ? words.replace(/^ /, "") : words;
      return;
    }
    if (node.nodeType !== 1 || /^(style|script|head|title|template|svg)$/.test(node.localName)) return;
    const tag = node.localName;
    if (tag === "br") { out += "\n"; return; }
    if (tag === "hr") { line(2); out += "----------\n\n"; return; }
    if (tag === "img") { if (node.alt) out += "[" + node.alt + "]"; return; }
    if (tag === "input" && node.type === "checkbox") { out += node.checked ? "[x] " : "[ ] "; return; }
    if (tag === "table") {
      line(2);
      for (const row of node.rows) out += [...row.cells].map(cell => { const before = out; out = ""; walkAll(cell, depth, false); const words = out.trim().replace(/\s*\n\s*/g, " "); out = before; return words; }).join("\t") + "\n";
      out += "\n";
      return;
    }
    if (tag === "li") {
      line();
      const list = node.parentElement, items = [...list.children].filter(item => item.localName === "li");
      out += "  ".repeat(Math.max(0, depth - 1)) + (list.localName === "ol" ? list.start + items.indexOf(node) + ". " : "- ");
      walkAll(node, depth, exact);
      line();
      return;
    }
    const block = /^(p|div|section|article|header|footer|main|aside|nav|figure|figcaption|h[1-6]|ul|ol|dl|dt|dd|pre|blockquote|address|form|fieldset|details|summary)$/.test(tag), apart = /^(p|h[1-6]|pre|blockquote|ul|ol|dl|figure)$/.test(tag) && !node.closest("li");
    if (block) line(apart ? 2 : 1);
    walkAll(node, depth + /^(ul|ol)$/.test(tag), exact || tag === "pre");
    if (block) line(apart ? 2 : 1);
  };
  const walkAll = (node, depth, exact) => node.childNodes.forEach(child => walk(child, depth, exact));
  walkAll(doc.body, 0, false);
  return out.replace(/\u2003/g, "\t").replace(/[ \t\u00a0]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim() + "\n";
}

// ---- PDF ----

const MARGIN = 72;
export async function pagePdf(html, head, { title, paper, sideways, fit, least = .3 }, progress) {
  const size = sideways ? [...PAPER[paper]].reverse() : PAPER[paper], width = size[0] - MARGIN * 2;
  let node = await frame(width, html, head);
  try {
    // Something wider than the paper is laid out on a wider sheet, then made smaller.
    let wide = Math.ceil(Math.max(node.contentDocument.documentElement.scrollWidth, node.contentDocument.body.scrollWidth));
    if (wide > width + 2) { wide = Math.min(wide, Math.round(width / least)); node.style.width = wide + "px"; } else wide = width;
    const doc = node.contentDocument;
    // A picture never needs more than one page.
    const room = (size[1] - MARGIN * 2) * wide / width;
    for (const image of doc.images) if (image.getBoundingClientRect().height > room) Object.assign(image.style, { height: Math.floor(room) - 4 + "px", width: "auto" });
    await settle(doc);
    if (fit) fit(doc);
    const made = await writer(title), part = read(doc.body), back = doc.defaultView.getComputedStyle(doc.body).backgroundColor, tint = back.match(/[\d.]+/g)?.map(Number) || [];
    await made.add({ part, top: 0, bottom: Math.max(1, ...part.marks.map(mark => mark.bottom ?? mark.y + mark.h)), size, scale: width / wide, margins: { top: MARGIN, bottom: MARGIN, left: MARGIN },
      back: tint.length && tint[3] !== 0 && tint.slice(0, 3).some(value => value < 252) ? { r: tint[0] / 255, g: tint[1] / 255, b: tint[2] / 255 } : null, progress });
    return { blob: await made.save(), traced: made.traced };
  } finally { node.remove(); }
}

// Fills in what Word works out by itself and docx-preview doesn't. A paragraph without a style gets the
// default one by name, and page numbers become a mark that turns into the real number on each sheet.
// Also finds the styles that leave no room between their own paragraphs, such as lists.
async function readyWord(bytes) {
  const JSZip = await script("jszip.min.js", "JSZip"), zip = await JSZip.loadAsync(bytes).catch(() => { throw new Error("This Word file couldn’t be opened. It may be damaged."); });
  const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
  if (!zip.file("word/document.xml") && !zip.file("_rels/.rels")) throw new Error("This Word file couldn’t be opened. It may be damaged.");
  const read = async name => new DOMParser().parseFromString(await zip.file(name).async("string"), "application/xml");
  const child = (node, name) => node && [...node.children].find(each => each.localName === name), value = node => node?.getAttributeNS(W, "val");
  let normal, close = [], tops = [];
  if (zip.file("word/styles.xml")) {
    const styles = [...(await read("word/styles.xml")).getElementsByTagNameNS(W, "style")].filter(style => style.getAttributeNS(W, "type") === "paragraph"), byName = new Map(styles.map(style => [style.getAttributeNS(W, "styleId"), style]));
    normal = styles.find(style => /^(1|true|on)$/.test(style.getAttributeNS(W, "default")))?.getAttributeNS(W, "styleId");
    close = [...byName.keys()].filter(id => {
      for (let style = byName.get(id), depth = 0; style && depth < 12; style = byName.get(value(child(style, "basedOn"))), depth++) { const own = child(child(style, "pPr"), "contextualSpacing"); if (own) return !/^(0|false|off)$/.test(value(own) || ""); }
      return false;
    });
  }
  for (const name of Object.keys(zip.files).filter(name => /^word\/(document|footnotes|endnotes|(header|footer)\d*)\.xml$/.test(name))) {
    const doc = await read(name);
    if (normal) for (const p of doc.getElementsByTagNameNS(W, "p")) {
      let about = child(p, "pPr");
      if (!about) p.prepend(about = doc.createElementNS(W, "w:pPr"));
      if (!child(about, "pStyle")) { const style = doc.createElementNS(W, "w:pStyle"); style.setAttributeNS(W, "w:val", normal); about.prepend(style); }
    }
    if (name === "word/document.xml") tops = [...doc.getElementsByTagNameNS(W, "tbl")].map(table => {
      const rows = [...table.children].filter(row => row.localName === "tr"), at = rows.findIndex(row => { const mark = child(child(row, "trPr"), "tblHeader"); return !mark || /^(0|false|off)$/.test(value(mark) || ""); });
      return at < 0 ? 0 : at;
    });
    if (!/header|footer/.test(name)) { zip.file(name, new XMLSerializer().serializeToString(doc)); continue; }
    const markFor = code => /\bNUMPAGES\b|\bSECTIONPAGES\b/.test(code) ? "\u2060\u20600" : /\bPAGE\b/.test(code) ? "\u20600" : "";
    const swap = (texts, mark) => texts.forEach((node, at) => { node.textContent = at ? "" : mark; });
    for (const field of doc.getElementsByTagNameNS(W, "fldSimple")) { const mark = markFor(field.getAttributeNS(W, "instr") || ""); if (mark) swap([...field.getElementsByTagNameNS(W, "t")], mark); }
    let code = "", texts = [], part = "";
    for (const node of [...doc.getElementsByTagNameNS(W, "*")]) {
      if (node.localName === "fldChar") {
        const kind = node.getAttributeNS(W, "fldCharType");
        if (kind === "begin") { code = ""; texts = []; part = "code"; }
        else if (kind === "separate") part = "shown";
        else if (kind === "end") {
          const mark = markFor(code);
          if (mark && texts.length) swap(texts, mark);
          else if (mark) { const words = doc.createElementNS(W, "w:t"), run = doc.createElementNS(W, "w:r"); words.textContent = mark; run.append(words); node.parentNode.after(run); }
          part = "";
        }
      } else if (part === "code" && node.localName === "instrText") code += node.textContent;
      else if (part === "shown" && node.localName === "t") texts.push(node);
    }
    zip.file(name, new XMLSerializer().serializeToString(doc));
  }
  return { ready: await zip.generateAsync({ type: "arraybuffer" }), close, tops };
}
// Colors for the first row, first column and every other row, and top rows that repeat on each page.
function dressTables(doc, tops) {
  const tables = [...doc.querySelectorAll("section > article table")];
  for (const [at, table] of tables.entries()) {
    const has = name => table.classList.contains(name), rows = [...table.rows], last = rows.length - 1;
    for (const [r, row] of rows.entries()) {
      if (has("first-row") && r === 0) row.classList.add("first-row");
      else if (has("last-row") && r === last) row.classList.add("last-row");
      else if (!row.matches(".odd-row, .even-row")) row.classList.add((r - has("first-row")) % 2 ? "even-row" : "odd-row");
      if (has("first-col")) row.cells[0]?.classList.add("first-col");
      if (has("last-col")) row.cells[row.cells.length - 1]?.classList.add("last-col");
      if (!has("no-vband")) [...row.cells].forEach((cell, c) => { if (!cell.matches(".odd-col, .even-col, .first-col, .last-col")) cell.classList.add((c - has("first-col")) % 2 ? "even-col" : "odd-col"); });
    }
    if (tables.length === tops.length && tops[at]) table.createTHead().append(...rows.slice(0, tops[at]));
  }
}
// docx-preview places tabs half a second after it draws the page. This runs that step when the fonts are ready.
let preview;
async function wordPreview() {
  if (!preview) {
    const JSZip = await script("jszip.min.js", "JSZip"), response = await fetch(new URL("./vendor/docx-preview.min.js", import.meta.url)).catch(() => null);
    if (!response?.ok) throw new Error("Part of the converter couldn’t load. Check your internet connection, then try again.");
    const later = [], out = { exports: {} };
    new Function("exports", "module", "require", "setTimeout", await response.text())(out.exports, out, () => JSZip, run => later.push(run));
    preview = { ...out.exports, renderAsync: out.exports.renderAsync, later };
  }
  return preview;
}
async function wordPdf(file, title, progress) {
  const bytes = await file.arrayBuffer();
  checkWord(bytes);
  const { ready, close, tops } = await readyWord(bytes), docx = await wordPreview(), node = await frame(1200);
  try {
    const doc = node.contentDocument;
    docx.later.length = 0;
    await docx.renderAsync(ready, doc.body, doc.head.appendChild(doc.createElement("div")), { inWrapper: false, experimental: true, renderAltChunks: false, useBase64URL: true, ignoreFonts: true })
      .catch(error => { console.warn(error); throw new Error("This Word file couldn’t be opened. It may be damaged."); });
    dressTables(doc, tops);
    const names = new Set(close.map(id => "docx_" + id.replace(/[ .]+/g, "-").replace(/[&]+/g, "and").toLowerCase()));
    if (names.size) for (const p of doc.querySelectorAll("p + p")) {
      const before = p.previousElementSibling, same = [...p.classList].find(name => names.has(name));
      if (same && before.classList.contains(same)) { before.style.marginBottom = "0"; p.style.marginTop = "0"; }
    }
    await settle(doc, true);
    docx.later.splice(0).forEach(run => run());
    const made = await writer(title), sections = [...doc.querySelectorAll("section.docx")], view = doc.defaultView, equations = Boolean(doc.querySelector("math"));
    for (const [at, section] of sections.entries()) {
      const style = view.getComputedStyle(section), box = section.getBoundingClientRect(), high = parseFloat(style.minHeight) || PAPER.letter[1];
      const header = section.querySelector(":scope > header"), footer = section.querySelector(":scope > footer"), bodies = [...section.children].filter(child => child !== header && child !== footer);
      const parts = bodies.map(body => read(body)), part = { marks: parts.flatMap(each => each.marks), whole: parts.flatMap(each => each.whole), breaks: parts.flatMap(each => each.breaks), heads: parts.flatMap(each => each.heads) };
      const top = Math.min(...bodies.map(body => body.getBoundingClientRect().top)), end = Math.max(top + 1, ...part.marks.map(mark => mark.bottom ?? mark.y + mark.h));
      const foot = footer?.getBoundingClientRect(), margins = { top: Math.min(top - box.top, high * .45), bottom: Math.min(high * .45, Math.max(parseFloat(style.paddingBottom) || 0, foot ? box.bottom - foot.top : 0)), left: -box.left };
      const beside = (element, shift) => { const made = read(element); made.marks = made.marks.map(mark => ({ ...mark, x: mark.x - box.left })); made.shift = shift; return made; };
      await made.add({ part, top, bottom: end, size: [box.width, high], margins, header: header && beside(header, -box.top), footer: footer && beside(footer, high - box.bottom + Math.max(0, foot.bottom - Math.max(foot.top, ...[...footer.children].map(line => line.getBoundingClientRect().bottom)))), progress: share => progress((at + share) / sections.length) });
    }
    return { blob: await made.save(), traced: made.traced, equations };
  } finally { node.remove(); }
}

// ---- Everything ----

export async function convert(file, type, { to, paper }, name, progress) {
  if (to === "pdf") {
    const done = type === "docx" ? await wordPdf(file, name, progress) : await (async () => {
      if (type === "txt") {
        const text = decode(await file.arrayBuffer()).replace(/^\ufeff/, "").replace(/\r\n?/g, "\n");
        // Columns lined up with spaces only stay lined up when every letter is as wide as the next.
        const columns = /\S {3,}\S|\S\t/.test(text);
        return pagePdf("<pre>" + escape(text) + "</pre>", "<style>pre{margin:0;font:" + (columns ? '9.5pt/1.35 "Courier New"' : "11pt/1.45 Arial") + ";white-space:pre-wrap;overflow-wrap:break-word;tab-size:4}</style>", { title: name, paper }, progress);
      }
      const doc = await plainPage(file, type), own = type === "html" ? [...doc.querySelectorAll("style")].map(node => node.outerHTML).join("") : "";
      doc.querySelectorAll("style").forEach(node => node.remove());
      const holder = document.createElement("div");
      for (const { name, value } of doc.body.attributes) if (/^(class|style|bgcolor|id)$/.test(name)) holder.setAttribute(name, value);
      return pagePdf(doc.body.innerHTML, "<style>" + look + "</style>" + own, { title: titleOf(doc, name), paper }, progress);
    })();
    const notes = [];
    if (done.traced) notes.push("Some letters or emoji went in as small pictures, so they can’t be selected.");
    if (done.equations) notes.push("Check the equations. They can look different.");
    return { blob: done.blob, note: notes.join(" ") };
  }
  const doc = await plainPage(file, type);
  if (to === "txt") return { blob: new Blob([type === "txt" ? decode(await file.arrayBuffer()) : plainText(doc)], { type: "text/plain;charset=utf-8" }) };
  if (to === "docx") return { blob: await wordFile(doc, titleOf(doc, name)) };
  doc.querySelectorAll("style").forEach(node => node.remove());
  const page = '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>' + escape(titleOf(doc, name)) + "</title>\n<style>\n" + look + "\nbody{max-width:46rem;margin:2rem auto;padding:0 1rem}\n</style>\n</head>\n<body>\n" + doc.body.innerHTML + "\n</body>\n</html>\n";
  return { blob: new Blob([page], { type: "text/html;charset=utf-8" }) };
}
