// Turns a Word file, PDF or text into the paragraphs that diff.js compares. Everything happens in this browser.
import { unzipSync, strFromU8 } from "./vendor/zip.min.mjs";

export const WORD = "application/vnd.openxmlformats-officedocument.wordprocessingml.document", PDF = "application/pdf";
export const BIGGEST = 100 * 1024 * 1024;
const BULLET = /^\s*[•◦▪▫●○■□‣⁃·\uf000-\uf0ff*\-–—]\s+(?=\S)/;

// Marks where a line of a PDF ended in the middle of a word.
const CUT = "\u2060", CUTS = /[\p{L}-]+-\u2060[\p{L}\u2060-]+/gu;

// Gives { name, kind, paragraphs, notes }. The kind is "word", "pdf" or "text".
export async function readFile(file) {
  if (file.size > BIGGEST) throw new Error("“" + file.name + "” is over 100 MB, which is too big to compare here.");
  const bytes = new Uint8Array(await file.arrayBuffer()), starts = (...codes) => codes.every((code, at) => bytes[at] === code);
  const name = file.name.replace(/\.(docx|docm|dotx|pdf|txt|md|markdown|csv|text)$/i, "");
  if (starts(0x50, 0x4b)) return { name, kind: "word", ...readWord(bytes, file.name) };
  if (strFromU8(bytes.subarray(0, 1024), true).includes("%PDF-")) return { name, kind: "pdf", ...await readPdf(bytes, file.name) };
  if (starts(0xd0, 0xcf, 0x11, 0xe0)) throw new Error("“" + file.name + "” is an older Word file or has a password. Open it in Word, save it as a .docx file without a password, then choose that one.");
  if (starts(0x7b, 0x5c, 0x72, 0x74, 0x66)) throw new Error("“" + file.name + "” is a rich text (.rtf) file. Save it as a Word .docx file or a PDF, then choose that one.");
  return { name, kind: "text", paragraphs: readText(decode(bytes, file.name)), notes: [] };
}

function decode(bytes, name) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  if (bytes.subarray(0, 4096).includes(0)) throw new Error("“" + name + "” can’t be compared. Choose a Word (.docx), PDF or plain text file.");
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { return new TextDecoder("windows-1252").decode(bytes); }
}

// Each line is a paragraph. Empty lines only space them out.
export function readText(text) {
  return text.replace(/\r\n?|\u2028|\u2029/g, "\n").split("\n").filter(line => line.trim()).map(line => bulleted(line.trimEnd()));
}
function bulleted(line, more = {}) {
  const bullet = BULLET.exec(line);
  return bullet ? { kind: "li", level: 0, label: "•", ...more, runs: [{ t: line.slice(bullet[0].length), f: "" }] } : { kind: "p", ...more, runs: [{ t: line, f: "" }] };
}

// ---- Word files ----

const local = node => node.localName;
const kids = (node, name) => node ? [...node.children].filter(child => local(child) === name) : [];
const kid = (node, ...names) => names.reduce((found, name) => kids(found, name)[0], node);
const value = (node, name = "val") => node ? [...node.attributes].find(one => one.localName === name)?.value : undefined;
const on = node => Boolean(node) && !["0", "false", "none", "off"].includes(value(node));

function fingerprint(bytes) {
  let hash = 2166136261;
  for (let at = 0; at < bytes.length; at++) hash = Math.imul(hash ^ bytes[at], 16777619);
  return bytes.length + "-" + (hash >>> 0).toString(36);
}
const PICTURES = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", bmp: "image/bmp", webp: "image/webp" };

function readWord(bytes, name) {
  let files;
  try { files = unzipSync(bytes, { filter: file => /\.(xml|rels)$/i.test(file.name) || /\/media\//.test(file.name) }); }
  catch { throw new Error("“" + name + "” couldn’t be opened. It may be damaged."); }
  const xml = path => {
    if (!files[path]) return null;
    const parsed = new DOMParser().parseFromString(strFromU8(files[path]), "application/xml");
    return parsed.querySelector("parsererror") ? null : parsed.documentElement;
  };
  const relations = path => {
    const folder = path.slice(0, path.lastIndexOf("/") + 1), list = xml(folder + "_rels/" + path.slice(folder.length) + ".rels");
    return new Map([...list?.children || []].filter(one => value(one, "TargetMode") !== "External").map(one => {
      const target = value(one, "Target") || "";
      return [value(one, "Id"), { type: value(one, "Type") || "", path: target.startsWith("/") ? target.slice(1) : new URL(folder + target, "file:///").pathname.slice(1) }];
    }));
  };
  const main = [...relations("").values()].find(one => /\/officeDocument$/.test(one.type))?.path || "word/document.xml", root = xml(main);
  if (!root || !kid(root, "body")) throw new Error("“" + name + "” isn’t a Word document. Choose a Word (.docx), PDF or plain text file.");
  const linked = relations(main), part = type => [...linked.values()].filter(one => one.type.endsWith("/" + type)).map(one => one.path);
  const styles = readStyles(xml(part("styles")[0])), lists = readLists(xml(part("numbering")[0])), pictures = new Map(), notes = [];
  let tracked = false;

  function story(node, path, more = {}) {
    const links = path === main ? linked : relations(path), out = [];
    const blocks = (parent, cell) => {
      for (const child of parent.children) {
        const tag = local(child);
        if (tag === "p") paragraph(child, cell);
        else if (tag === "tbl") for (const row of rowsOf(child)) table(row, cell);
        else if (tag === "sdt") { const inside = kid(child, "sdtContent"); if (inside) blocks(inside, cell); }
        else if (["ins", "moveTo", "customXml", "smartTag"].includes(tag)) blocks(child, cell);
      }
    };
    // Rows and cells can sit inside content controls.
    const inside = (parent, wanted) => [...parent.children].flatMap(child => local(child) === wanted ? [child] : ["sdt", "sdtContent", "customXml", "ins"].includes(local(child)) ? inside(child, wanted) : []);
    const rowsOf = node => inside(node, "tr");
    // A table row is one line, with its cells side by side.
    function table(row, cell) {
      const runs = [];
      for (const [at, box] of inside(row, "tc").entries()) {
        const words = [];
        blocks(box, words);
        if (at) runs.push({ t: " │ ", f: "" });
        words.forEach((one, spot) => runs.push(...spot ? [{ t: " ", f: "" }] : [], ...one.runs));
      }
      const line = { kind: "row", ...more, runs };
      if (runs.some(run => run.pic || run.t.replace("│", "").trim())) (cell || out).push(line);
    }
    function paragraph(node, cell) {
      const look = kid(node, "pPr"), style = styles.get(value(kid(look, "pStyle"))) || {}, runs = [], boxes = [];
      inline(node, runs, boxes);
      const outline = Number(value(kid(look, "outlineLvl")) ?? style.outline ?? 9), number = kid(look, "numPr");
      const label = lists(value(kid(number, "numId")) ?? style.list, Number(value(kid(number, "ilvl")) ?? style.level ?? 0));
      const kind = label ? "li" : style.title ? "h1" : outline < 6 ? "h" + (outline + 1) : "p";
      const made = { kind, ...more, ...label ? label : {}, runs: runs.reduce((all, run) => {
        const last = all.at(-1);
        if (last && !run.pic && !last.pic && last.f === run.f) last.t += run.t; else all.push({ ...run });
        return all;
      }, []) };
      if (runs.some(run => run.pic || run.t.trim())) (cell || out).push(made);
      for (const box of boxes) blocks(box, cell);
    }
    function inline(parent, runs, boxes, f = "") {
      for (const child of parent.children) {
        const tag = local(child);
        if (tag === "r") {
          const look = kid(child, "rPr");
          inline(child, runs, boxes, (on(kid(look, "b")) ? "b" : "") + (on(kid(look, "i")) ? "i" : "") + (kid(look, "u") && on(kid(look, "u")) ? "u" : "") + (on(kid(look, "strike")) ? "s" : ""));
        }
        else if (tag === "t") runs.push({ t: child.textContent, f });
        else if (tag === "tab" || tag === "ptab") runs.push({ t: "\t", f });
        else if (tag === "br" || tag === "cr") runs.push({ t: "\n", f });
        else if (tag === "noBreakHyphen") runs.push({ t: "-", f });
        else if (tag === "sym") runs.push({ t: String.fromCodePoint(parseInt(value(child, "char"), 16) || 0xfffd), f });
        else if (["del", "moveFrom"].includes(tag)) tracked = true;
        else if (["ins", "moveTo"].includes(tag)) { tracked = true; inline(child, runs, boxes, f); }
        else if (tag === "drawing" || tag === "pict" || tag === "object") {
          for (const one of child.getElementsByTagName("*")) {
            if (local(one) === "blip" || local(one) === "imagedata") picture(value(one, "embed") ?? value(one, "id"), runs);
            // Text boxes hold paragraphs of their own.
            else if (local(one) === "txbxContent" && !within(one.parentElement, "txbxContent", child)) boxes.push(one);
          }
        }
        // Word keeps a second copy of newer drawings for older versions of Word.
        else if (tag === "AlternateContent") { const choice = kid(child, "Choice") || kid(child, "Fallback"); if (choice) inline(choice, runs, boxes, f); }
        else if (tag === "oMath" || tag === "oMathPara") runs.push({ t: [...child.getElementsByTagName("*")].filter(one => local(one) === "t").map(one => one.textContent).join(""), f });
        else if (["hyperlink", "sdt", "sdtContent", "smartTag", "customXml", "fldSimple", "dir", "bdo"].includes(tag)) inline(child, runs, boxes, f);
      }
    }
    function picture(id, runs) {
      const path = links.get(id)?.path, data = path && files[path];
      if (!data) return;
      if (!pictures.has(path)) {
        const type = PICTURES[path.split(".").pop().toLowerCase()];
        pictures.set(path, { t: "", f: "", pic: fingerprint(data), url: type && URL.createObjectURL(new Blob([data], { type })) });
      }
      runs.push(pictures.get(path));
    }
    blocks(node);
    return out;
  }
  const within = (node, tag, stop) => { for (; node && node !== stop; node = node.parentElement) if (local(node) === tag) return true; return false; };

  const paragraphs = story(kid(root, "body"), main);
  // Notes, headers and footers come after the document itself.
  for (const [type, tag, place] of [["footnotes", "footnote", "Footnote"], ["endnotes", "endnote", "Endnote"]]) for (const path of part(type)) {
    for (const note of kids(xml(path), tag)) if (!["separator", "continuationSeparator", "continuationNotice"].includes(value(note, "type"))) paragraphs.push(...story(note, path, { place }));
  }
  for (const [type, place] of [["header", "Header"], ["footer", "Footer"]]) {
    const seen = new Set();
    for (const path of part(type)) for (const line of files[path] && xml(path) ? story(xml(path), path, { place }) : []) {
      const text = line.runs.map(run => run.pic || run.t).join("");
      if (!seen.has(text)) paragraphs.push(line);
      seen.add(text);
    }
  }
  if (tracked) notes.push("has tracked changes, which count as accepted here");
  if (!paragraphs.length) throw new Error("“" + name + "” has no words in it.");
  return { paragraphs, notes };
}

function readStyles(root) {
  const all = new Map();
  for (const style of kids(root, "style")) {
    if (value(style, "type") !== "paragraph") continue;
    const look = kid(style, "pPr"), number = kid(look, "numPr");
    all.set(value(style, "styleId"), { basedOn: value(kid(style, "basedOn")), title: /^title$/i.test(value(kid(style, "name")) || ""),
      outline: value(kid(look, "outlineLvl")), list: value(kid(number, "numId")), level: value(kid(number, "ilvl")) });
  }
  const full = (style, depth = 0) => {
    const parent = depth < 20 && all.get(style.basedOn);
    if (!parent) return style;
    const from = full(parent, depth + 1);
    return { title: style.title, outline: style.outline ?? from.outline, list: style.list ?? from.list, level: style.level ?? from.level };
  };
  return new Map([...all].map(([id, style]) => [id, full(style)]));
}

// Works out the numbers Word shows in front of list items.
function readLists(root) {
  const kinds = new Map(kids(root, "abstractNum").map(one => [value(one, "abstractNumId"), new Map(kids(one, "lvl").map(level => [Number(value(level, "ilvl")),
    { format: value(kid(level, "numFmt")) || "decimal", text: value(kid(level, "lvlText")) ?? "", start: Number(value(kid(level, "start")) ?? 1) }]))]));
  const lists = new Map(kids(root, "num").map(one => [value(one, "numId"), { kind: value(kid(one, "abstractNumId")),
    starts: new Map(kids(one, "lvlOverride").filter(level => kid(level, "startOverride")).map(level => [Number(value(level, "ilvl")), Number(value(kid(level, "startOverride")))])) }]));
  const counts = new Map(), begun = new Set();
  return (id, level) => {
    const list = lists.get(id), levels = list && kinds.get(list.kind), mine = levels?.get(level);
    if (!mine || mine.format === "none") return null;
    if (mine.format === "bullet") return { level, label: "•" };
    if (!counts.has(list.kind)) counts.set(list.kind, []);
    const count = counts.get(list.kind);
    if (!begun.has(id)) { begun.add(id); for (const [at, start] of list.starts) count[at] = start - 1; }
    count[level] = (count[level] ?? mine.start - 1) + 1;
    count.length = level + 1;
    return { level, label: mine.text.replace(/%(\d)/g, (_, at) => numeral(count[at - 1] ?? levels.get(at - 1)?.start ?? 1, levels.get(at - 1)?.format)) };
  };
}
function numeral(number, format) {
  if (/Letter$/.test(format)) { const letter = String.fromCharCode(97 + (number - 1) % 26).repeat(Math.floor((number - 1) / 26) + 1); return format === "upperLetter" ? letter.toUpperCase() : letter; }
  if (/Roman$/.test(format)) {
    let text = "";
    for (const [size, mark] of [[1000, "m"], [900, "cm"], [500, "d"], [400, "cd"], [100, "c"], [90, "xc"], [50, "l"], [40, "xl"], [10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"]]) while (number >= size) { text += mark; number -= size; }
    return format === "upperRoman" ? text.toUpperCase() : text;
  }
  return format === "decimalZero" && number < 10 ? "0" + number : String(number);
}

// ---- PDFs ----

let pdfjs;
async function readPdf(bytes, name) {
  pdfjs ||= import("./vendor/pdf.min.mjs").then(library => { library.GlobalWorkerOptions.workerSrc = new URL("vendor/pdf.worker.min.mjs", import.meta.url).href; return library; }).catch(() => { pdfjs = null; throw new Error("Couldn’t load what’s needed to read PDFs. Check your internet connection and try again."); });
  const library = await pdfjs, task = library.getDocument({ data: bytes, cMapUrl: new URL("vendor/cmaps/", import.meta.url).href, isEvalSupported: false, verbosity: 0 });
  let doc;
  try { doc = await task.promise; }
  catch (error) { throw new Error(error?.name === "PasswordException" ? "“" + name + "” has a password. Save a copy without one, then choose that." : "“" + name + "” couldn’t be opened. It may be damaged."); }
  try {
    const pages = [], empty = [];
    for (let number = 1; number <= doc.numPages; number++) {
      const page = await doc.getPage(number), [left, bottom, right, top] = page.view;
      const lines = linesOf((await page.getTextContent()).items, bottom, top - bottom);
      if (!lines.length) empty.push(number);
      pages.push({ lines, width: right - left });
      page.cleanup();
    }
    if (empty.length === pages.length) throw new Error("“" + name + "” is made of pictures of pages, like a scan, so there are no words to compare.");
    const notes = [];
    if (empty.length) notes.push("has no readable words on page" + (empty.length > 1 ? "s " : " ") + (empty.length > 6 ? empty.slice(0, 6).join(", ") + " and " + (empty.length - 6) + " more" : empty.join(", ")));
    const edges = dropRepeats(pages);
    if (edges) notes.push("repeats a line at the edge of its pages, like a page number, which is left out");
    return { paragraphs: paragraphsOf(pages), notes, edges };
  } finally { task.destroy(); }
}

function linesOf(items, bottom, height) {
  const lines = [];
  let line = null;
  for (const item of items) {
    if (item.str === undefined) continue;
    const [, , c, d, x, y] = item.transform, size = Math.hypot(c, d) || item.height || 10;
    if (line && (Math.abs(line.y - y) > Math.max(line.size, size) * .5 || x < line.right - size * 3)) line = null;
    if (item.str) {
      if (!line) lines.push(line = { text: "", x, y, size, right: x, at: (y - bottom) / height });
      // A wide gap with no space in the file is still a gap to the reader.
      if (line.text && x - line.right > size * .25 && !/\s$/.test(line.text) && !/^\s/.test(item.str)) line.text += " ";
      line.text += item.str;
      line.right = Math.max(line.right, x + item.width);
      if (item.str.trim()) line.size = Math.max(line.size, size);
    }
    if (item.hasEOL) line = null;
  }
  return lines.map(one => ({ ...one, text: one.text.replace(/\s+/g, " ").trim() })).filter(one => one.text);
}

// Page numbers, and titles printed on every page, would break up the text around them.
function dropRepeats(pages) {
  if (pages.length < 2) return false;
  const shape = line => line.text.replace(/\d+/g, "#"), seen = new Map(), edge = line => line.at > .9 || line.at < .1;
  for (const page of pages) for (const text of new Set(page.lines.filter(edge).map(shape))) seen.set(text, (seen.get(text) || 0) + 1);
  let dropped = false;
  for (const page of pages) page.lines = page.lines.filter(line => { const drop = edge(line) && seen.get(shape(line)) >= Math.max(2, pages.length * .5); dropped ||= drop; return !drop; });
  return dropped;
}

function paragraphsOf(pages) {
  const all = pages.flatMap((page, number) => page.lines.map(line => ({ ...line, page: number }))), sizes = new Map(), out = [];
  for (const line of all) { const size = Math.round(line.size * 2) / 2; sizes.set(size, (sizes.get(size) || 0) + line.text.length); }
  const body = [...sizes].sort((a, b) => b[1] - a[1])[0]?.[0] || 10;
  // How far the lines around this one reach, so a short last line can be told from a full one.
  const reach = all.map((line, at) => Math.max(...all.slice(Math.max(0, at - 6), at + 7).filter(one => one.page === line.page && Math.abs(one.x - line.x) < 60).map(one => one.right)));
  let last = null;
  for (const [at, line] of all.entries()) {
    const before = all[at - 1], big = line.size > body * 1.15, open = last && !/[.!?:。]["'”’)]?$/.test(last.text);
    const gap = before && before.page === line.page ? before.y - line.y : null;
    const full = before && before.right > reach[at - 1] - line.size * 6;
    const goesOn = last && Math.abs(before.size - line.size) < line.size * .12 && !BULLET.test(line.text) && !/^\(?(\d{1,3}|[a-z]|[ivx]+)[.)]\s/i.test(line.text) &&
      (gap === null || gap < 0 ? open && (full || /^\p{Ll}/u.test(line.text)) : gap < line.size * 1.9 && (full || big) && line.x - before.x < line.size * 1.2);
    if (!goesOn) { out.push(last = { text: line.text, big, size: line.size }); continue; }
    // A word cut at the end of a line may or may not have a hyphen of its own. level() settles it.
    if (/\p{L}-$/u.test(last.text) && /^\p{L}/u.test(line.text)) last.text += CUT + line.text;
    else last.text += " " + line.text;
  }
  return out.map(({ text, big, size }) => big ? { kind: size > body * 1.6 ? "h1" : "h2", runs: [{ t: text, f: "" }] } : bulleted(text));
}

// Makes two kinds of file agree on things that aren't words. Gives the paragraphs of `one` to compare with `other`.
export function level(one, other) {
  let { paragraphs } = one;
  if (one.kind === "pdf") {
    const mine = vocabulary(one), theirs = vocabulary(other);
    paragraphs = paragraphs.map(paragraph => ({ ...paragraph, runs: paragraph.runs.map(run => ({ ...run, t: run.t.replace(CUTS, whole => {
      const kept = whole.replaceAll(CUT, ""), closed = whole.replaceAll("-" + CUT, "");
      for (const words of [theirs, mine]) for (const spelling of [kept, closed]) if (words.has(spelling.toLowerCase())) return spelling;
      return /-\u2060\p{Ll}/u.test(whole) ? closed : kept;
    }) })) }));
  }
  if (one.kind !== "word" || other.kind === "word") return paragraphs;
  // Word keeps list numbers and table cells apart from the words. PDFs and plain text don't.
  return paragraphs.filter(paragraph => !(other.edges && ["Header", "Footer"].includes(paragraph.place))).map(paragraph =>
    paragraph.kind === "li" && paragraph.label !== "•" ? { ...paragraph, label: "", runs: [{ t: paragraph.label + " ", f: "" }, ...paragraph.runs] }
      : paragraph.kind === "row" ? { ...paragraph, runs: paragraph.runs.map(run => run.t === " │ " ? { ...run, t: "\t" } : run) } : paragraph);
}
const vocabulary = one => new Set(one.paragraphs.flatMap(paragraph => paragraph.runs.map(run => run.t).join("").replace(CUTS, " ").toLowerCase().match(/[\p{L}-]+/gu) || []));
