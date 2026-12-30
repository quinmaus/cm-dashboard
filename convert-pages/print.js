// Turns a page the browser has laid out into a PDF with real text. The page is laid out in a hidden frame
// with the same fonts that go in the PDF, then every word, line, box and picture is copied to where it stood.
import { script, module, vendor } from "./script.js";
import { forPdf } from "./pictures.js";

const PT = .75; // A CSS pixel is three quarters of a point.
export const PAPER = { letter: [816, 1056], a4: [794, 1123] };

// Fonts with the same widths as the usual Office ones, so lines break where they did.
const FONTS = {
  sans: { files: "LiberationSans", up: .905, line: 1.149 },
  serif: { files: "LiberationSerif", up: .891, line: 1.149 },
  mono: { files: "LiberationMono", up: .833, line: 1.133 },
  calibri: { files: "Carlito", up: .952, line: 1.221 },
  cambria: { files: "Caladea", up: .9, line: 1.17 }
};
const kinds = [["calibri", /calibri|carlito|aptos|candara|corbel|segoe/i], ["cambria", /cambria|caladea/i],
  ["mono", /mono|courier|consol|menlo|code/i], ["sans", /arial|helvet|sans|verdana|tahoma|trebuchet|system-ui|roboto|inter|impact|franklin|gothic/i],
  ["serif", /serif|times|georgia|garamond|palatino|book|roman|baskerville|century|charter/i]];
const fontKind = families => {
  for (const name of families.split(",")) for (const [kind, look] of kinds) if (look.test(name)) return kind;
  return "sans";
};
const fontFile = (kind, bold, italic) => vendor + "fonts/" + FONTS[kind].files + "-" + (bold ? italic ? "BoldItalic" : "Bold" : italic ? "Italic" : "Regular") + ".ttf";
const faces = Object.keys(FONTS).flatMap(kind => [0, 1, 2, 3].map(at => "@font-face{font-family:cm-" + kind + ";font-weight:" + (at & 1 ? 700 : 400) + ";font-style:" + (at & 2 ? "italic" : "normal") + ";src:url(" + fontFile(kind, at & 1, at & 2) + ")}")).join("");
const steady = "*,*::before,*::after{font-kerning:none!important;font-variant-ligatures:none!important;hyphens:none!important;writing-mode:horizontal-tb!important;animation:none!important;transition:none!important}.cm-ready *{font-variant-caps:normal!important}.cm-shown::before{content:none!important}html,body{margin:0;padding:0}";

// A frame that can show a file but can't run anything in it, or load anything from the internet.
export async function frame(width, html = "", head = "") {
  const node = document.createElement("iframe");
  node.setAttribute("sandbox", "allow-same-origin");
  node.setAttribute("aria-hidden", "true");
  node.tabIndex = -1;
  node.style.cssText = "position:fixed;inset:0 auto auto -20000px;border:0;visibility:hidden;max-width:none;width:" + width + "px;height:1000px";
  const policy = "default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; font-src " + location.origin + " data: blob:";
  node.srcdoc = '<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="' + policy + '">' + head + "<style>" + faces + steady + "</style></head><body>" + html + "</body></html>";
  const ready = new Promise(resolve => { node.onload = resolve; });
  document.body.append(node);
  await ready;
  return node;
}

// ---- Getting the page ready ----

const roman = n => [[1000, "m"], [900, "cm"], [500, "d"], [400, "cd"], [100, "c"], [90, "xc"], [50, "l"], [40, "xl"], [10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"]].reduce((text, [size, sign]) => { while (n >= size) { text += sign; n -= size; } return text; }, "");
const letters = n => { let text = ""; for (; n > 0; n = Math.floor((n - 1) / 26)) text = String.fromCharCode(97 + (n - 1) % 26) + text; return text; };
export function numeral(n, style = "decimal") {
  if (/roman/.test(style) && n > 0 && n < 4000) return /upper/.test(style) ? roman(n).toUpperCase() : roman(n);
  if (/alpha|latin/.test(style) && n > 0) return /upper/.test(style) ? letters(n).toUpperCase() : letters(n);
  return style === "none" ? "" : style === "decimal-leading-zero" && n >= 0 && n < 10 ? "0" + n : { disc: "•", circle: "◦", square: "▪" }[style] ?? String(n);
}
// Bullets in Word's Symbol and Wingdings fonts have codes of their own.
const symbols = { "\uf0b7": "•", "\uf0a7": "▪", "\uf0a8": "□", "\uf0d8": "➢", "\uf0fc": "✓", "\uf0fe": "☑", "\uf06f": "□", "\uf071": "❑", "\uf076": "❖", "\uf0e0": "→", "\uf02d": "–" };
const fixSymbols = text => text.replace(/[\uf020-\uf0ff]/g, sign => symbols[sign] || "•");

// Text that only exists in a style, such as Word's list numbers, can't be measured until it is real.
function showNumbers(doc) {
  const view = doc.defaultView, counts = new Map();
  const change = (list, run) => { if (list && list !== "none") for (const [, name, value] of list.matchAll(/(\S+)\s+(-?\d+)/g)) run(name, Number(value)); };
  const count = style => {
    change(style.counterReset, (name, value) => counts.set(name, value));
    change(style.counterIncrement, (name, value) => counts.set(name, (counts.get(name) || 0) + value));
    change(style.counterSet, (name, value) => counts.set(name, value));
  };
  for (const node of [...doc.querySelectorAll("*")]) {
    const own = view.getComputedStyle(node);
    if (own.display === "none") continue;
    count(own);
    const before = view.getComputedStyle(node, "::before");
    if (!before.content || /^(none|normal)$/.test(before.content)) continue;
    count(before);
    let text = "";
    for (const [, words, name, style] of before.content.matchAll(/"((?:[^"\\]|\\.)*)"|counters?\(([^,)]+)(?:,[^)]*?([\w-]+))?\)/g)) {
      text += words !== undefined ? words.replace(/\\([0-9a-f]{1,6}) ?|\\(.)/gi, (_, code, sign) => code ? String.fromCodePoint(parseInt(code, 16)) : sign) : numeral(counts.get(name.trim()) || 0, style);
    }
    if (/url\(/.test(before.content)) text ||= "•";
    if (!text) continue;
    const span = doc.createElement("span"), tab = /\t$/.test(text), hang = -parseFloat(own.textIndent);
    span.textContent = fixSymbols(text.trimEnd() + (tab && !(hang > 0) ? "\u2003" : /\u00a0$/.test(text) ? "\u00a0" : ""));
    for (const name of ["fontFamily", "fontSize", "fontWeight", "fontStyle", "color", "textDecorationLine", "backgroundColor", "position", "inset"]) span.style[name] = before[name];
    // The words after a list number start where the lines below them do.
    if (tab && hang > 0) Object.assign(span.style, { display: "inline-block", minWidth: hang + "px", textIndent: "0", whiteSpace: "pre" });
    node.classList.add("cm-shown");
    node.prepend(span);
  }
}

// Small capitals are ordinary capitals, made smaller, so the PDF needs no special font.
function smallCaps(doc) {
  const view = doc.defaultView, walk = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT), found = [];
  while (walk.nextNode()) if (/\p{Ll}/u.test(walk.currentNode.data) && /small-caps/.test(view.getComputedStyle(walk.currentNode.parentElement).fontVariantCaps)) found.push(walk.currentNode);
  for (const node of found) node.replaceWith(...node.data.split(/([\p{Ll}\s]+)/u).filter(Boolean).map(part => {
    if (!/\p{Ll}/u.test(part)) return part;
    const small = doc.createElement("span");
    small.textContent = part.toUpperCase();
    small.style.fontSize = ".8em";
    return small;
  }));
}

export async function settle(doc, word) {
  const view = doc.defaultView, needed = new Set(), pins = [];
  showNumbers(doc);
  smallCaps(doc);
  const walk = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  const seen = new Set();
  while (walk.nextNode()) {
    const node = walk.currentNode;
    if (/[\uf020-\uf0ff]/.test(node.data)) node.data = fixSymbols(node.data);
    if (!node.data.trim() || seen.has(node.parentElement)) continue;
    seen.add(node.parentElement);
    const style = view.getComputedStyle(node.parentElement), kind = fontKind(style.fontFamily);
    pins.push([node.parentElement, kind]);
    needed.add((style.fontStyle === "normal" ? "" : "italic ") + (style.fontWeight >= 600 ? 700 : 400) + " 16px cm-" + kind);
  }
  // Word's line spacing counts from the font's own height, and CSS counts from its size.
  const paragraphs = word ? [...doc.querySelectorAll("p")].map(p => [p, FONTS[fontKind(view.getComputedStyle(p.querySelector("span") || p).fontFamily)].line]) : [];
  doc.body.classList.add("cm-ready");
  for (const [node, kind] of pins) node.style.setProperty("font-family", "cm-" + kind, "important");
  if (word) {
    const loosen = style => { if (/^[\d.]+$/.test(style.lineHeight)) style.lineHeight = "calc(var(--cm-line, 1.2) * " + style.lineHeight + ")"; };
    for (const sheet of doc.styleSheets) for (const rule of sheet.cssRules) if (rule.style) loosen(rule.style);
    for (const [p, line] of paragraphs) { p.style.setProperty("--cm-line", line); loosen(p.style); }
  }
  await Promise.all([...needed].map(font => doc.fonts.load(font)));
  await Promise.all([...doc.images].map(image => image.decode().catch(() => {})));
}

// ---- Reading the page ----

const paint = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
const colors = new Map();
function color(text) {
  if (!colors.has(text)) {
    paint.canvas.width = paint.canvas.height = 1;
    paint.fillStyle = text;
    paint.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = paint.getImageData(0, 0, 1, 1).data;
    colors.set(text, { r: r / 255, g: g / 255, b: b / 255, a: a / 255 });
  }
  return colors.get(text);
}
// Scripts whose letters join or change places are drawn as pictures, by the browser.
const joined = /[\u0590-\u08ff\u0900-\u0dff\u0e00-\u0eff\u1000-\u109f\u1780-\u17ff\ufb1d-\ufeff]/;
const cased = (text, style) => {
  const how = style.textTransform;
  return how === "uppercase" ? text.toUpperCase() : how === "lowercase" ? text.toLowerCase() : how === "capitalize" ? text.replace(/(^|[^\p{L}\p{N}'’])(\p{L})/gu, (_, before, letter) => before + letter.toUpperCase()) : text;
};

// Everything to draw in one part of the page, and the stretches that shouldn't be cut by the end of a sheet.
export function read(root) {
  const doc = root.ownerDocument, view = doc.defaultView, range = doc.createRange();
  const marks = [], whole = [], breaks = [], heads = [];
  const box = (x, y, w, h, shade, clear) => { if (shade.a && w > 0 && h > 0) marks.push({ type: "box", x, y, w, h, color: shade, alpha: shade.a * clear }); };

  function text(node, style, clear, lines, link) {
    const size = parseFloat(style.fontSize), kind = style.fontFamily.replace(/^cm-|"/g, ""), font = FONTS[kind];
    if (!size || style.visibility !== "visible" || !font) return;
    const shade = color(style.color), bold = style.fontWeight >= 600, italic = style.fontStyle !== "normal", spacing = parseFloat(style.letterSpacing) || 0;
    const add = (words, rect) => {
      if (rect.width <= 0 || !shade.a) return;
      whole.push([rect.top, rect.bottom]);
      marks.push({ type: "text", text: cased(words, style), x: rect.left, y: rect.top + Math.round(font.up * size), top: rect.top, bottom: rect.bottom, width: rect.width, size, kind, bold, italic, spacing, color: shade, alpha: shade.a * clear, rtl: style.direction === "rtl" });
    };
    for (const match of node.data.matchAll(/[^\s\u00ad]+/g)) {
      const from = match.index, to = from + match[0].length, space = /[^\S\n\t]/.test(node.data[to] || "") ? " " : "";
      range.setStart(node, from); range.setEnd(node, to);
      const rects = [...range.getClientRects()].filter(rect => rect.width > 0);
      if (rects.length < 2) { if (rects[0]) add(match[0] + space, rects[0]); continue; }
      // A word too long for its line is cut into one piece for each line.
      let piece = null, at = from;
      for (const sign of match[0]) {
        range.setStart(node, at); range.setEnd(node, at += sign.length);
        const rect = range.getBoundingClientRect();
        if (piece && Math.abs(piece.rect.top - rect.top) < size / 2) { piece.text += sign; piece.right = Math.max(piece.right, rect.right); }
        else { if (piece) add(piece.text, new DOMRect(piece.rect.left, piece.rect.top, piece.right - piece.rect.left, piece.rect.height)); piece = { text: sign, rect, right: rect.right }; }
      }
      if (piece) add(piece.text, new DOMRect(piece.rect.left, piece.rect.top, piece.right - piece.rect.left, piece.rect.height));
    }
    if (!lines.length && !link) return;
    range.selectNodeContents(node);
    for (const rect of range.getClientRects()) {
      if (rect.width <= 0) continue;
      const base = rect.top + Math.round(font.up * size), thick = Math.max(.7, size / 16);
      for (const line of lines) {
        const y = line.over === "line-through" ? base - size * .3 : line.over === "overline" ? rect.top : base + size * .1;
        if (line.dotted) for (let x = rect.left; x < rect.right - thick; x += thick * 4) box(x, y, thick, thick, line.color, clear);
        else box(rect.left, y, rect.width, thick, line.color, clear);
        if (line.double) box(rect.left, y + thick * 2, rect.width, thick, line.color, clear);
      }
      if (link) marks.push({ type: "link", x: rect.left, y: rect.top, w: rect.width, h: rect.height, link });
    }
  }

  function marker(node, style) {
    if (style.display !== "list-item" || style.listStyleType === "none" || node.querySelector(":scope > input[type=checkbox], :scope > p > input[type=checkbox]")) return;
    let n = 1;
    const list = node.parentElement;
    if (list?.localName === "ol") {
      const items = [...list.children].filter(item => item.localName === "li"), step = list.reversed ? -1 : 1;
      n = list.reversed && !list.hasAttribute("start") ? items.length : list.start;
      for (const item of items) { if (item.hasAttribute("value")) n = item.value; if (item === node) break; n += step; }
    }
    const signs = { disc: "•", circle: "◦", square: "▪" }, words = signs[style.listStyleType] || (/^"/.test(style.listStyleType) ? style.listStyleType.slice(1, -1) : numeral(n, style.listStyleType) + "."), size = parseFloat(style.fontSize);
    const first = doc.createTreeWalker(node, NodeFilter.SHOW_TEXT, part => part.data.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP).nextNode();
    const kind = fontKind(style.fontFamily), own = node.getBoundingClientRect();
    let y = own.top + size * 1.2;
    if (first) {
      range.selectNodeContents(first);
      const rect = [...range.getClientRects()].find(part => part.width > 0), look = view.getComputedStyle(first.parentElement);
      if (rect) y = rect.top + Math.round((FONTS[look.fontFamily.replace(/^cm-|"/g, "")] || FONTS.sans).up * parseFloat(look.fontSize));
    }
    const shade = color(style.color);
    marks.push({ type: "text", text: words + " ", x: own.left + (parseFloat(style.paddingLeft) || 0) - size * .45, end: true, y, top: y - size, bottom: y + size * .3, width: 0, size, kind, bold: style.fontWeight >= 600, italic: false, spacing: 0, color: shade, alpha: shade.a });
  }

  function element(node, clear, lines, link) {
    const style = view.getComputedStyle(node);
    if (style.display === "none") return;
    clear *= Number(style.opacity);
    if (!clear) return;
    const rect = node.getBoundingClientRect(), shown = style.visibility === "visible", tag = node.localName;
    if (/^(page|always|left|right)$/.test(style.breakBefore)) breaks.push(rect.top);
    if (/^(page|always|left|right)$/.test(style.breakAfter)) breaks.push(rect.bottom);
    if (tag === "thead") heads.push({ top: rect.top, bottom: rect.bottom, end: node.parentElement.getBoundingClientRect().bottom, from: marks.length });
    const head = tag === "thead" && heads.at(-1);
    if (tag === "tr" || style.breakInside.startsWith("avoid")) whole.push([rect.top, rect.bottom, true]);
    if (/^h[1-6]$/.test(tag)) {
      // A heading stays with the first line of what comes after it.
      const next = node.nextElementSibling?.getBoundingClientRect();
      whole.push([rect.top, next && next.top >= rect.top ? Math.min(next.bottom, Math.max(next.top, rect.bottom) + 34) : rect.bottom, true]);
    }
    if (shown) {
      const back = color(style.backgroundColor);
      if (back.a && node !== doc.body) for (const part of style.display === "inline" ? node.getClientRects() : [rect]) box(part.left, part.top, part.width, part.height, back, clear);
      for (const [side, x, y, w, h] of [["Top", rect.left, rect.top, rect.width, 0], ["Bottom", rect.left, rect.bottom, rect.width, 0], ["Left", rect.left, rect.top, 0, rect.height], ["Right", rect.right, rect.top, 0, rect.height]]) {
        const thick = parseFloat(style["border" + side + "Width"]), look = style["border" + side + "Style"];
        if (!thick || look === "none" || look === "hidden" || style.display === "inline") continue;
        const shade = color(style["border" + side + "Color"]), shift = /Bottom|Right/.test(side) ? -thick : 0;
        box(x + (w ? 0 : shift), y + (h ? 0 : shift), w || thick, h || thick, shade, clear);
      }
      marker(node, style);
    }
    if (tag === "img" || tag === "svg" || tag === "canvas") {
      if (shown && rect.width > 0 && rect.height > 0 && (tag !== "img" || node.naturalWidth)) {
        const inner = side => (parseFloat(style["padding" + side]) || 0) + (parseFloat(style["border" + side + "Width"]) || 0);
        whole.push([rect.top, rect.bottom]);
        marks.push({ type: "picture", node, x: rect.left + inner("Left"), y: rect.top + inner("Top"), w: rect.width - inner("Left") - inner("Right"), h: rect.height - inner("Top") - inner("Bottom"), alpha: clear });
        if (link) marks.push({ type: "link", x: rect.left, y: rect.top, w: rect.width, h: rect.height, link });
      }
      return;
    }
    if (tag === "input") {
      if (/^(checkbox|radio)$/.test(node.type)) for (const [x, y, w, h] of [[0, 0, rect.width, 1], [0, rect.height - 1, rect.width, 1], [0, 0, 1, rect.height], [rect.width - 1, 0, 1, rect.height], ...node.checked ? [[3, 3, rect.width - 6, rect.height - 6]] : []]) box(rect.left + x, rect.top + y, w, h, color("#333"), clear);
      return;
    }
    if (/^(script|style|title|template)$/.test(tag)) return;
    const over = style.textDecorationLine;
    if (over && over !== "none") lines = [...lines, ...over.split(" ").map(name => ({ over: name, color: color(style.textDecorationColor), dotted: /dotted|dashed/.test(style.textDecorationStyle), double: style.textDecorationStyle === "double" }))];
    if (tag === "a" && /^(https?|mailto):/i.test(node.href)) link = node.href;
    for (const child of node.childNodes) {
      if (child.nodeType === 3) text(child, style, clear, lines, link);
      else if (child.nodeType === 1) element(child, clear, lines, link);
    }
    if (head) head.to = marks.length;
  }
  element(root, 1, [], "");
  return { marks, whole, breaks, heads: heads.map(head => ({ ...head, marks: marks.slice(head.from, head.to) })) };
}

// ---- Cutting it into sheets ----

export function cut({ whole, breaks, heads }, top, bottom, room) {
  // Lines that share some height stay together, unless that would be too tall to be worth it.
  const spans = whole.filter(([from, to, wish]) => to - from <= (wish ? room * .5 : room)).sort((a, b) => a[0] - b[0]), blocks = [];
  for (const [from, to] of spans) {
    const last = blocks.at(-1);
    if (last && from < last.to - .5) { last.to = Math.max(last.to, to); last.lines.push([from, to]); } else blocks.push({ from, to, lines: [[from, to]] });
  }
  const forced = breaks.filter(at => at > top + 1 && at < bottom - 1).sort((a, b) => a - b), sheets = [];
  const repeated = at => heads.filter(head => head.bottom <= at + 1 && head.end > at + 2 && head.bottom - head.top < room * .3).at(-1);
  let start = top;
  while (start < bottom - 1 && sheets.length < 3000) {
    const head = sheets.length ? repeated(start) : undefined, limit = start + room - (head ? head.bottom - head.top : 0);
    let end = Math.min(limit, bottom);
    const force = forced.find(at => at > start + 1 && at <= limit);
    if (force) end = force;
    else if (limit < bottom) {
      const split = blocks.find(block => block.from < limit && block.to > limit);
      if (split && split.from > start + 1) end = split.from;
      // One block is taller than a sheet, so stop at the last line that fits.
      else if (split) end = split.lines.filter(([from, to]) => to > limit && from > start + room * .3 && from < limit).reduce((least, [from]) => Math.min(least, from), limit);
    }
    sheets.push({ start, end, head });
    start = end;
  }
  return sheets.length ? sheets : [{ start: top, end: bottom }];
}

// ---- Writing the PDF ----

export async function writer(title) {
  const [lib, fontkit] = await Promise.all([module("pdf-lib.min.mjs"), script("fontkit.umd.min.js", "fontkit")]);
  const pdf = await lib.PDFDocument.create();
  pdf.registerFontkit(fontkit);
  pdf.setTitle(title);
  pdf.setProducer("CM File converter");
  pdf.setCreator("CM File converter");
  const fonts = new Map(), pictures = new Map(), drawn = new Map(), numbers = [], later = [];
  let traced = false;
  async function font({ kind, bold, italic }) {
    const file = fontFile(kind, bold, italic);
    if (!fonts.has(file)) {
      const response = await fetch(file).catch(() => null);
      if (!response?.ok) throw new Error("A font couldn’t load. Check your internet connection, then try again.");
      const made = await pdf.embedFont(await response.arrayBuffer(), { subset: true, features: { liga: false, clig: false, kern: false } });
      fonts.set(file, { font: made, has: new Set(made.getCharacterSet()) });
    }
    return fonts.get(file);
  }
  // Letters the PDF's fonts don't have, drawn by the browser with the device's own fonts.
  async function trace(mark) {
    const key = [mark.text, mark.size, mark.bold, mark.italic, mark.kind, mark.color.r, mark.color.g, mark.color.b].join("|");
    if (!drawn.has(key)) {
      const canvas = document.createElement("canvas"), context = canvas.getContext("2d"), scale = 4, look = (mark.italic ? "italic " : "") + (mark.bold ? "700 " : "400 ") + mark.size * scale + "px " + (mark.kind === "serif" || mark.kind === "cambria" ? "serif" : mark.kind === "mono" ? "monospace" : "sans-serif");
      context.font = look;
      const words = mark.text.trimEnd(), wide = context.measureText(words).width;
      canvas.width = Math.max(1, Math.ceil(wide + scale * 4)); canvas.height = Math.ceil(mark.size * scale * 1.6);
      context.font = look;
      context.direction = mark.rtl ? "rtl" : "ltr";
      context.textAlign = "left";
      context.fillStyle = "rgb(" + [mark.color.r, mark.color.g, mark.color.b].map(value => Math.round(value * 255)).join(" ") + ")";
      context.fillText(words, scale * 2, mark.size * scale * 1.15);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
      drawn.set(key, { picture: await pdf.embedPng(await blob.arrayBuffer()), wide, scale });
    }
    traced = true;
    return drawn.get(key);
  }
  async function picture(node) {
    const key = node.localName === "img" ? node.src : node;
    if (!pictures.has(key)) {
      let blob;
      if (node.localName === "svg") {
        const { width, height } = node.getBoundingClientRect(), copy = node.cloneNode(true);
        copy.setAttribute("xmlns", "http://www.w3.org/2000/svg");
        copy.setAttribute("width", width); copy.setAttribute("height", height);
        blob = new Blob([new XMLSerializer().serializeToString(copy)], { type: "image/svg+xml" });
      } else if (node.localName === "canvas") blob = await new Promise(resolve => node.toBlob(resolve));
      else blob = await (await fetch(node.src)).blob();
      pictures.set(key, await forPdf(pdf, blob).catch(error => { console.warn(error); return null; }));
    }
    return pictures.get(key);
  }
  async function put(page, marks, shift, height, scale, clip) {
    const X = value => value * scale * PT, Y = value => height - (value + shift) * scale * PT;
    for (const mark of marks) {
      if (mark.type === "box") {
        let { x, y, w, h } = mark;
        if (clip) { const from = Math.max(y, clip[0]), to = Math.min(y + h, clip[1]); y = from; h = to - from; }
        if (h > 0) page.drawRectangle({ x: X(x), y: Y(y + h), width: X(w), height: X(h), color: lib.rgb(mark.color.r, mark.color.g, mark.color.b), opacity: mark.alpha < 1 ? mark.alpha : undefined });
      } else if (mark.type === "text") {
        const words = mark.text, { font: chosen, has } = await font(mark);
        if (joined.test(words) || [...words].some(sign => !has.has(sign.codePointAt(0)) && sign !== "\u200b")) {
          const { picture: image, wide, scale: fine } = await trace(mark), fit = mark.width ? mark.width / (wide / fine) : 1;
          page.drawImage(image, { x: X(mark.x - 2 * fit), y: Y(mark.y + mark.size * .45), width: X(image.width / fine * fit), height: X(image.height / fine), opacity: mark.alpha });
          continue;
        }
        const size = mark.size * scale * PT, clean = words.replace(/\u200b/g, ""), x = X(mark.x) - (mark.end ? chosen.widthOfTextAtSize(clean.trimEnd(), size) : 0);
        if (mark.spacing) page.pushOperators(lib.setCharacterSpacing(mark.spacing * scale * PT));
        page.drawText(clean, { x, y: Y(mark.y), size, font: chosen, color: lib.rgb(mark.color.r, mark.color.g, mark.color.b), opacity: mark.alpha < 1 ? mark.alpha : undefined });
        if (mark.spacing) page.pushOperators(lib.setCharacterSpacing(0));
      } else if (mark.type === "picture") {
        const image = await picture(mark.node);
        if (image) page.drawImage(image, { x: X(mark.x), y: Y(mark.y + mark.h), width: X(mark.w), height: X(mark.h), opacity: mark.alpha });
      } else if (mark.type === "link") {
        const link = pdf.context.register(pdf.context.obj({ Type: "Annot", Subtype: "Link", Rect: [X(mark.x), Y(mark.y + mark.h), X(mark.x + mark.w), Y(mark.y)], Border: [0, 0, 0], A: { Type: "Action", S: "URI", URI: lib.PDFString.of(mark.link) } }));
        page.node.addAnnot(link);
      }
    }
  }
  const inside = (mark, { start, end }) => {
    if (mark.type === "box") return mark.h <= 2.5 ? mark.y > start - 2.5 && mark.y < end + 1.5 : mark.y < end - .5 && mark.y + mark.h > start + .5;
    const top = mark.type === "text" ? mark.top : mark.y;
    return top >= start - 1 && top < end - 1;
  };
  return {
    pdf, lib,
    get traced() { return traced; },
    // Adds one laid-out part of a page as sheets of the given size, in CSS pixels.
    async add({ part, top, bottom, size: [wide, high], margins, scale = 1, back, header, footer, progress = () => {} }) {
      const room = (high - margins.top - margins.bottom) / scale, sheets = cut(part, top, bottom, room);
      for (const [at, sheet] of sheets.entries()) {
        const page = pdf.addPage([wide * PT, high * PT]), height = high * PT, number = numbers.length + 1;
        numbers.push(page);
        if (back) page.drawRectangle({ x: 0, y: 0, width: wide * PT, height, color: lib.rgb(back.r, back.g, back.b) });
        let shift = margins.top / scale - sheet.start;
        if (sheet.head) {
          await put(page, sheet.head.marks.map(mark => ({ ...mark, x: mark.x + (margins.left || 0) / scale })), margins.top / scale - sheet.head.top, height, scale);
          shift += sheet.head.bottom - sheet.head.top;
        }
        const shown = part.marks.filter(mark => inside(mark, sheet)).map(mark => ({ ...mark, x: mark.x + (margins.left || 0) / scale }));
        await put(page, shown, shift, height, scale, [sheet.start - 2.5, sheet.end + 1.5]);
        if (header) later.push([page, header, number, height, header.shift]);
        if (footer) later.push([page, footer, number, height, footer.shift]);
        progress((at + 1) / sheets.length);
        if (at % 8 === 7) await new Promise(resolve => setTimeout(resolve));
      }
    },
    async save() {
      // Headers and footers are drawn last, when the number of pages is known.
      for (const [page, part, number, height, shift] of later) {
        const marks = part.marks.map(mark => mark.type === "text" ? { ...mark, text: mark.text.replace(/\u2060\u2060\d+/g, String(numbers.length)).replace(/\u2060\d+/g, String(number)) } : mark);
        await put(page, marks, shift, height, 1);
      }
      return new Blob([await pdf.save()], { type: "application/pdf" });
    }
  };
}
