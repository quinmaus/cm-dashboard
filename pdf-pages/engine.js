// Opens PDFs with pdf.js and writes the finished file with pdf-lib. Everything happens in this browser.
import * as pdfjs from "./vendor/pdf.min.mjs";

const vendor = new URL("vendor/", import.meta.url).href;
pdfjs.GlobalWorkerOptions.workerSrc = vendor + "pdf.worker.min.mjs";
export const MAX_BYTES = 100 * 1024 * 1024;
export class Cancelled extends Error {}

// ---- Opening ----

// `askPassword(again)` resolves with a password, or null to give up.
export async function open(blob, name, askPassword) {
  if (blob.size > MAX_BYTES) throw new Error("“" + name + "” is over 100 MB, which is too big to open here.");
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const signed = has(bytes, "/ByteRange");
  let password, gaveUp = false;
  const task = pdfjs.getDocument({ data: bytes, cMapUrl: vendor + "cmaps/", standardFontDataUrl: vendor + "standard_fonts/",
    wasmUrl: vendor + "wasm/", isEvalSupported: false });
  task.onPassword = async (use, reason) => {
    const value = await askPassword(reason === pdfjs.PasswordResponses.INCORRECT_PASSWORD);
    if (value === null) { gaveUp = true; task.destroy(); return; }
    use(password = value);
  };
  let doc;
  try { doc = await task.promise; }
  catch (error) {
    if (gaveUp) throw new Cancelled();
    throw new Error("“" + name + "” couldn’t be opened. It may be damaged, or it isn’t a PDF.");
  }
  try {
    if (!doc.numPages) throw new Error("“" + name + "” has no pages.");
    const granted = await doc.getPermissions(), flag = pdfjs.PermissionFlag;
    const allows = (...flags) => !granted || flags.some(one => new Set(granted).has(one));
    const fill = allows(flag.MODIFY_CONTENTS, flag.MODIFY_ANNOTATIONS, flag.FILL_INTERACTIVE_FORMS), arrange = allows(flag.MODIFY_CONTENTS, flag.ASSEMBLE);
    if (!fill && !arrange) throw new Error("The person who made “" + name + "” locked it against changes. Ask them for a copy you can change.");
    const { info } = await doc.getMetadata().catch(() => ({ info: {} }));
    return { blob, name, doc, password, fill, arrange, signed, locked: password !== undefined,
      adobeOnly: Boolean(info.IsXFAPresent && !info.IsAcroFormPresent), sums: Boolean(await doc.getCalculationOrderIds().catch(() => null)) };
  } catch (error) { task.destroy(); throw error; }
}
function has(bytes, text) {
  const codes = [...text].map(letter => letter.charCodeAt(0));
  for (let at = bytes.indexOf(codes[0]); at >= 0; at = bytes.indexOf(codes[0], at + 1)) if (codes.every((code, index) => bytes[at + index] === code)) return true;
  return false;
}

// ---- Drawing on screen ----

export const { AnnotationLayer, AnnotationMode } = pdfjs;

// The corner of an item and the directions it runs in, as PDF points. `turn` is how the page was turned when it was placed.
export function axes(turn) {
  const cos = [1, 0, -1, 0][turn / 90], sin = [0, 1, 0, -1][turn / 90];
  return { right: [cos, sin], down: [sin, -cos] };
}
// Letters are drawn in Arial, which has the same widths as the PDF's Helvetica.
export const LINE = 1.2, BASELINE = .9465, FAMILY = "Arial, 'Liberation Sans', Helvetica, sans-serif";
export const marks = { check: [[[.08, .55], [.38, .85]], [[.38, .85], [.92, .15]]], cross: [[[.12, .12], [.88, .88]], [[.88, .12], [.12, .88]]] };
export const INK = { black: "#111111", blue: "#1a3c9c" };

const measurer = document.createElement("canvas").getContext("2d");
export function measure(text, size) {
  const lines = text.split("\n");
  measurer.font = "100px " + FAMILY;
  return { w: Math.max(...lines.map(line => measurer.measureText(line).width)) * size / 100, h: lines.length * size * LINE };
}

// ---- Saving ----

// Builds one PDF from `pages`, each { source, index, turn, items }. `images` holds signature pictures by id.
export async function build(pages, images, { lock = false } = {}) {
  const lib = await import("./vendor/pdf-lib.min.mjs");
  const sources = [...new Set(pages.map(page => page.source))];
  const loaded = new Map();
  for (const source of sources) loaded.set(source, await load(lib, source));
  const only = sources.length === 1 && sources[0];
  // A whole PDF is changed in place, which keeps its form, bookmarks and layers.
  const whole = only && pages.length === only.doc.numPages;
  if (whole) {
    const out = loaded.get(only), all = out.getPages(), form = out.catalog.has(lib.PDFName.of("AcroForm"));
    if (form && lock) flatten(lib, out, all);
    if (pages.some((page, at) => page.index !== at)) reorder(lib, out, pages.map(page => all[page.index]));
    await draw(lib, out, pages.map(page => all[page.index]), pages, images);
    return finish(lib, out);
  }
  const out = await lib.PDFDocument.create({ updateMetadata: false });
  const placed = new Map();
  const links = [];
  for (const source of sources) {
    const from = loaded.get(source), all = from.getPages(), mine = pages.filter(page => page.source === source);
    const nodes = mine.map(page => all[page.index]);
    flatten(lib, from, nodes);
    mine.forEach(page => links.push(...takeLinks(lib, from, all, page)));
    const copies = await out.copyPages(from, mine.map(page => page.index));
    mine.forEach((page, at) => placed.set(page, copies[at]));
  }
  for (const page of pages) out.addPage(placed.get(page));
  putLinks(lib, out, pages, placed, links);
  await draw(lib, out, pages.map(page => placed.get(page)), pages, images);
  return finish(lib, out);
}

// Finds out early whether a PDF can be written, so nobody fills one in for nothing.
export async function writable(source) {
  if (source.blob.size > 25 * 1024 * 1024) return true;
  try { await load(await import("./vendor/pdf-lib.min.mjs"), source); return true; } catch { return false; }
}
async function load(lib, source) {
  const filled = source.doc.annotationStorage.size > 0;
  const bytes = filled ? await source.doc.saveDocument() : new Uint8Array(await source.blob.arrayBuffer());
  try {
    // Many PDFs are protected without asking for a password. An empty one opens those.
    const doc = await lib.PDFDocument.load(bytes, { password: source.password ?? "", updateMetadata: false });
    if (doc.getPageCount() !== source.doc.numPages) throw new Error("Not every page could be read.");
    return doc;
  } catch (error) {
    console.error(error);
    throw new Error("“" + source.name + "” can be read here but not changed, because of how it was protected or made.");
  }
}

// Removes everything the pages no longer use. Without this, pages that were taken out would still be inside the file.
async function finish(lib, out) {
  const { context } = out, kept = new Set(out.getPages().map(page => page.ref));
  for (const [ref, object] of context.enumerateIndirectObjects()) {
    if (!kept.has(ref) && (object instanceof lib.PDFPageLeaf || object instanceof lib.PDFDict && object.get(lib.PDFName.of("Type")) === lib.PDFName.of("Page"))) context.delete(ref);
  }
  // Anything pdf-lib still holds, such as new fonts, has to be written before looking for leftovers.
  await out.flush();
  const used = new Set(), waiting = [context.trailerInfo.Root, context.trailerInfo.Info];
  while (waiting.length) {
    const object = waiting.pop();
    if (object instanceof lib.PDFRef) {
      if (used.has(object)) continue;
      used.add(object);
      waiting.push(context.lookup(object));
    } else if (object instanceof lib.PDFDict) waiting.push(...object.values());
    else if (object instanceof lib.PDFArray) waiting.push(...object.asArray());
    else if (object instanceof lib.PDFStream) waiting.push(object.dict);
  }
  for (const [ref] of context.enumerateIndirectObjects()) if (!used.has(ref)) context.delete(ref);
  return out.save({ updateFieldAppearances: false });
}

function reorder(lib, out, order) {
  const name = lib.PDFName.of, root = out.catalog.Pages(), rootRef = out.catalog.get(name("Pages"));
  // Pages can take their size and fonts from a group above them, so give each its own before leaving the group.
  for (const { node } of order) for (const key of lib.PDFPageLeaf.InheritableEntries.map(name)) {
    const value = node.getInheritableAttribute(key);
    if (value && !node.get(key)) node.set(key, value);
  }
  for (const { node } of order) node.set(name("Parent"), rootRef);
  root.set(name("Kids"), out.context.obj(order.map(page => page.ref)));
  root.set(name("Count"), lib.PDFNumber.of(order.length));
  out.pageCache?.invalidate();
}

// Draws each form box's contents onto its page, then removes the box.
function flatten(lib, doc, pages) {
  const name = lib.PDFName.of, number = value => value instanceof lib.PDFNumber ? value.asNumber() : 0;
  const numbers = array => array instanceof lib.PDFArray && array.asArray().map(item => number(doc.context.lookup(item)));
  try {
    for (const field of doc.getForm().getFields()) {
      // Some forms leave drawing the boxes to the program that opens them.
      try { if (field.needsAppearancesUpdate?.()) field.defaultUpdateAppearances?.(doc.getForm().getDefaultFont()); } catch { /* It has nothing to draw. */ }
    }
  } catch { /* A damaged form still shows what its boxes already draw. */ }
  for (const page of pages) {
    const annotations = page.node.Annots();
    if (!annotations) continue;
    const keep = [];
    for (const entry of annotations.asArray()) {
      const box = doc.context.lookup(entry);
      if (!(box instanceof lib.PDFDict)) continue;
      if (box.lookup(name("Subtype")) !== name("Widget")) { keep.push(entry); continue; }
      const hidden = number(box.lookup(name("F"))) & 34;
      let look = box.lookup(name("AP"))?.lookup?.(name("N")), ref = box.lookup(name("AP"))?.get?.(name("N"));
      if (look instanceof lib.PDFDict && !(look instanceof lib.PDFStream)) {
        const state = box.lookup(name("AS"));
        ref = state && look.get(state);
        look = state && look.lookup(state);
      }
      const area = numbers(box.lookup(name("Rect"))), bounds = look instanceof lib.PDFStream && numbers(look.dict.lookup(name("BBox")));
      if (hidden || !area || !bounds) continue;
      const [a, b, c, d, e, f] = numbers(look.dict.lookup(name("Matrix"))) || [1, 0, 0, 1, 0, 0];
      const corners = [[0, 1], [2, 1], [0, 3], [2, 3]].map(([x, y]) => [a * bounds[x] + c * bounds[y] + e, b * bounds[x] + d * bounds[y] + f]);
      const left = Math.min(...corners.map(([x]) => x)), low = Math.min(...corners.map(([, y]) => y));
      const width = Math.max(...corners.map(([x]) => x)) - left, height = Math.max(...corners.map(([, y]) => y)) - low;
      if (!width || !height) continue;
      const x = Math.min(area[0], area[2]), y = Math.min(area[1], area[3]);
      const across = Math.abs(area[2] - area[0]) / width, up = Math.abs(area[3] - area[1]) / height;
      look.dict.set(name("Type"), name("XObject"));
      look.dict.set(name("Subtype"), name("Form"));
      const key = page.node.newXObject("CMBox", ref instanceof lib.PDFRef ? ref : doc.context.register(look));
      page.pushOperators(lib.pushGraphicsState(), lib.concatTransformationMatrix(across, 0, 0, up, x - left * across, y - low * up),
        lib.drawObject(key), lib.popGraphicsState());
    }
    page.node.set(name("Annots"), doc.context.obj(keep));
  }
  if (pages.length === doc.getPageCount()) doc.catalog.delete(name("AcroForm"));
}

// Links between pages point at the old file, so they are taken off and put back pointing at the new pages.
function takeLinks(lib, doc, all, page) {
  const name = lib.PDFName.of, found = [], { node } = all[page.index];
  const annotations = node.Annots();
  if (!annotations) return found;
  annotations.asArray().forEach((entry, at) => {
    const link = doc.context.lookup(entry);
    if (!(link instanceof lib.PDFDict)) return;
    link.delete(name("P"));
    const action = link.lookup(name("A"));
    const local = action instanceof lib.PDFDict && action.lookup(name("S")) === name("GoTo");
    const target = destination(lib, doc, local ? action.get(name("D")) : link.get(name("Dest")));
    link.delete(name("Dest"));
    if (local) link.delete(name("A"));
    if (!target) return;
    const [to, ...rest] = target.asArray();
    const index = to instanceof lib.PDFRef ? all.findIndex(other => other.ref === to) : to instanceof lib.PDFNumber ? to.asNumber() : -1;
    found.push({ page, at, source: page.source, index, rest: rest.map(item => doc.context.lookup(item) || lib.PDFNull) });
  });
  return found;
}
function destination(lib, doc, value) {
  const name = lib.PDFName.of;
  value = doc.context.lookup(value);
  if (value instanceof lib.PDFName) value = doc.catalog.lookup(name("Dests"))?.lookup?.(value);
  else if (value instanceof lib.PDFString || value instanceof lib.PDFHexString) {
    const wanted = value.decodeText(), waiting = [doc.catalog.lookup(name("Names"))?.lookup?.(name("Dests"))], seen = new Set();
    value = undefined;
    while (waiting.length && !value) {
      const branch = waiting.pop();
      if (!(branch instanceof lib.PDFDict) || seen.has(branch)) continue;
      seen.add(branch);
      const names = branch.lookup(name("Names")), kids = branch.lookup(name("Kids"));
      if (names instanceof lib.PDFArray) for (let at = 0; at + 1 < names.size(); at += 2) if (names.lookup(at)?.decodeText?.() === wanted) value = names.lookup(at + 1);
      if (kids instanceof lib.PDFArray) waiting.push(...kids.asArray().map(kid => doc.context.lookup(kid)));
    }
  }
  if (value instanceof lib.PDFDict) value = value.lookup(name("D"));
  return value instanceof lib.PDFArray && value.size() ? value : null;
}
function putLinks(lib, out, pages, placed, links) {
  for (const { page, at, source, index, rest } of links) {
    const target = pages.find(other => other.source === source && other.index === index);
    const link = target && out.context.lookup(placed.get(page).node.Annots()?.get(at));
    if (link) link.set(lib.PDFName.of("Dest"), out.context.obj([placed.get(target).ref, ...rest]));
  }
}

// Adds the text, marks and signatures, and turns the pages.
async function draw(lib, out, targets, pages, images) {
  const pictures = new Map();
  let font;
  const color = ink => lib.rgb(...[1, 3, 5].map(at => parseInt(INK[ink].slice(at, at + 2), 16) / 255));
  const picture = async key => {
    if (!pictures.has(key)) pictures.set(key, await out.embedPng(images[key] || key));
    return pictures.get(key);
  };
  for (const [at, page] of pages.entries()) {
    const target = targets[at];
    for (const item of page.items) {
      const { right, down } = axes(item.turn), rotate = lib.degrees(item.turn);
      const point = (across, along) => ({ x: item.x + right[0] * across + down[0] * along, y: item.y + right[1] * across + down[1] * along });
      if (item.type === "image") target.drawImage(await picture(item.image), { ...point(0, item.h), width: item.w, height: item.h, rotate });
      else if (item.type !== "text") {
        for (const [from, to] of marks[item.type]) target.drawLine({ start: point(from[0] * item.w, from[1] * item.h), end: point(to[0] * item.w, to[1] * item.h),
          thickness: item.h * .13, color: color(item.ink), lineCap: lib.LineCapStyle.Round });
      } else {
        font ||= await out.embedFont(lib.StandardFonts.Helvetica);
        const lines = item.text.split("\n");
        // Letters the font doesn't have come back as question marks.
        const covered = letter => { try { return letter === "?" || String(font.encodeText(letter)) !== "<3F>"; } catch { return false; } };
        if ([...lines.join("")].every(covered)) lines.forEach((line, row) => line && target.drawText(line, { ...point(0, (row * LINE + BASELINE) * item.size), size: item.size, font, color: color(item.ink), rotate }));
        else {
          // The PDF's own letters don't cover every language, so other writing goes in as a sharp picture.
          const { url, w, h } = textPicture(item);
          target.drawImage(await picture(url), { ...point(0, h), width: w, height: h, rotate });
        }
      }
    }
    if (page.turn) target.setRotation(lib.degrees((target.getRotation().angle + page.turn) % 360));
  }
}
function textPicture({ text, size, ink }) {
  const { w, h } = measure(text, size), scale = Math.min(6, 4000 / Math.max(w, h));
  const canvas = document.createElement("canvas"), pad = size * .1;
  canvas.width = Math.ceil((w + pad) * scale);
  canvas.height = Math.ceil(h * scale);
  const context = canvas.getContext("2d");
  context.scale(scale, scale);
  context.font = size + "px " + FAMILY;
  context.fillStyle = INK[ink];
  text.split("\n").forEach((line, row) => context.fillText(line, 0, (row * LINE + BASELINE) * size));
  return { url: canvas.toDataURL(), w: canvas.width / scale, h: canvas.height / scale };
}

// ---- Splitting ----

// Turns "1-3, 5" into [[0, 1, 2], [4]].
export function ranges(text, count) {
  const parts = text.split(/[,;\n]+/).map(part => part.trim()).filter(Boolean);
  if (!parts.length) throw new Error("Type the pages for each file, such as 1-3, 4-6.");
  return parts.map(part => {
    const found = /^(\d+)(?:\s*(?:-|–|to)\s*(\d+))?$/i.exec(part);
    const from = found && Number(found[1]), to = found && Number(found[2] || found[1]);
    if (!found || from < 1 || to < from || to > count) throw new Error("“" + part + "” doesn’t match pages 1 to " + count + ".");
    return Array.from({ length: to - from + 1 }, (_, at) => from - 1 + at);
  });
}
export const every = (size, count) => Array.from({ length: Math.ceil(count / size) }, (_, at) => Array.from({ length: Math.min(size, count - at * size) }, (_, inside) => at * size + inside));

export async function zip(files) {
  const { zip } = await import("./vendor/zip.min.mjs");
  return new Promise((resolve, reject) => zip(Object.fromEntries(files.map(({ name, bytes }) => [name, bytes])), { level: 0 },
    (error, data) => error ? reject(error) : resolve(new Blob([data], { type: "application/zip" }))));
}
