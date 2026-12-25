// The start page, the two views of an open PDF (Fill & sign, and Pages), and saving.
import * as connection from "./google-drive.js";
import * as library from "./library.js";
import * as engine from "./engine.js";
import * as signature from "./signature.js";

const byId = id => document.getElementById(id);
const status = byId("status"), homeStatus = byId("home-status"), editorStatus = byId("editor-status"), title = byId("title"), sheets = byId("sheets"), thumbs = byId("thumbs");
const starts = {
  fill: ["Fill in", "Type in the boxes, or anywhere on the page", "M4 20l1-5L16 4l4 4L9 19l-5 1zM13 7l4 4"],
  sign: ["Sign", "Add your signature, initials or the date", "M3 17c4-9 7-14 9-13 3 2-6 13-3 14 2 1 4-5 6-5s0 4 2 4 2-1 4-2M3 21h18"],
  merge: ["Merge", "Join several PDFs into one", "M4 4h9v12H4zM11 8h9v12h-9z"],
  split: ["Split", "Take pages out, or cut one PDF into several", "M5 3h14v6H5zM5 21h14v-6H5zM2 12h3M8 12h3M14 12h3M20 12h2"]
};
const kinds = { signature: "signature", initials: "initials" };
let account = "", driveFiles = [], work = null, view = "fill", zoom = 1, busy = false;
const uid = () => crypto.randomUUID();
const make = (tag, values = {}, ...inside) => { const node = Object.assign(document.createElement(tag), values); node.append(...inside); return node; };
const button = (text, run, values) => make("button", { type: "button", textContent: text, onclick: run, ...values });
// A letter or symbol, or a small line drawing. Screen readers skip it.
function icon(look, className = "icon") {
  const node = make("span", { className });
  node.setAttribute("aria-hidden", "true");
  if (look.length < 3) node.textContent = look + "\uFE0E";
  else node.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="' + look + '"/></svg>';
  return node;
}
const plural = (count, word) => count + " " + word + (count === 1 ? "" : "s");

function say(text, bad) {
  const place = work ? editorStatus : homeStatus;
  place.replaceChildren(...[text].flat());
  place.hidden = !text;
  place.toggleAttribute("data-bad", Boolean(bad));
}
// Runs one slow thing at a time and shows what went wrong.
async function run(message, task) {
  if (busy) return;
  busy = true;
  document.documentElement.toggleAttribute("data-busy", true);
  say(message);
  try {
    const result = await task();
    say(result || "");
    return true;
  } catch (error) {
    if (error instanceof engine.Cancelled) say("");
    else { console.warn(error); say(error?.message || String(error), true); }
  } finally {
    busy = false;
    document.documentElement.toggleAttribute("data-busy", false);
  }
}

// ---- Opening ----

const passwordDialog = byId("password-dialog");
const askPassword = name => again => new Promise(resolve => {
  byId("password-about").textContent = (again ? "That password didn’t work. " : "") + "Type the password for “" + name + "”. The copy you save won’t need one.";
  byId("password").value = "";
  passwordDialog.returnValue = "";
  passwordDialog.showModal();
  passwordDialog.onclose = () => resolve(passwordDialog.returnValue === "use" ? byId("password").value : null);
});
for (const dialog of [passwordDialog, byId("split-dialog")]) dialog.querySelector("[data-close]").onclick = () => dialog.close("");

async function load(files) {
  const opened = [];
  try {
    for (const file of files) {
      const source = await engine.open(file, file.name, askPassword(file.name));
      opened.push(source);
      source.proxies = await Promise.all(Array.from({ length: source.doc.numPages }, (_, at) => source.doc.getPage(at + 1)));
      source.form = Boolean(await source.doc.getFieldObjects().catch(() => null));
    }
    return opened;
  } catch (error) { opened.forEach(close); throw error; }
}
function close(source) { source.doc.loadingTask.destroy(); }
const pagesOf = source => source.proxies.map((_, index) => ({ id: uid(), source, index, turn: 0, items: [] }));
const bare = name => name.replace(/\.pdf$/i, "").slice(0, 110) || "PDF";

let wanted = "fill";
function choose(kind) {
  wanted = kind;
  byId("chooser").multiple = kind === "merge" || kind === "add";
  byId("chooser").click();
}
byId("chooser").onchange = event => {
  const files = [...event.target.files];
  event.target.value = "";
  if (files.length) take(files);
};
const isPdf = file => file.type === library.TYPE || /\.pdf$/i.test(file.name);
function take(files) {
  const good = files.filter(isPdf);
  if (!good.length) return say("Choose a PDF. Other kinds of files can’t be opened here.", true);
  return work ? add(good) : start(good, good.length > 1 ? "merge" : wanted);
}

async function start(files, kind) {
  await run(files.length > 1 ? "Opening " + files.length + " PDFs…" : "Opening “" + files[0].name + "”…", async () => {
    const sources = await load(files);
    show({ key: uid(), title: bare(files[0].name) + (files.length > 1 ? " (merged)" : ""), sources, pages: sources.flatMap(pagesOf), images: {}, edits: files.length > 1 ? 1 : 0 },
      ["merge", "split"].includes(kind) ? "pages" : "fill");
  });
  if (!work) return;
  if (work.edits) keepSoon(true);
  if (kind === "sign") arm("signature");
  if (kind === "merge" && work.sources.length === 1) say("Now choose Add PDF to join another one to this.");
  if (kind === "split" && work.pages.length > 1) openSplit();
}
async function add(files) {
  const mine = work;
  await run("Adding…", async () => {
    const sources = await load(files);
    if (work !== mine) return sources.forEach(close);
    if (![...work.sources, ...sources].every(source => source.arrange)) {
      sources.forEach(close);
      throw new Error("One of these PDFs is locked against joining it with others. Ask the person who made it for a copy you can change.");
    }
    const fresh = sources.flatMap(pagesOf);
    change(() => work.pages.push(...fresh));
    work.sources.push(...sources);
    if (!work.saved && !/\(merged\)$/.test(work.title)) title.value = work.title = work.title.slice(0, 110) + " (merged)";
    keepSoon(true);
    setView("pages");
    notices();
    thumbs.lastElementChild?.scrollIntoView({ block: "nearest" });
    return "Added " + plural(fresh.length, "page") + " at the end.";
  });
}
async function fromDrive() {
  let id = null;
  if (!await run("Choose a PDF in the Google Drive window.", async () => { id = await connection.pick("pdf"); }) || !id) return;
  return openDrive(id, wanted);
}
async function openDrive(id, kind = "fill") {
  let file;
  await run("Getting it from Google Drive…", async () => { file = await library.read(id); });
  if (file) await (work ? add([file]) : start([file], kind));
}

addEventListener("dragover", event => { if (event.dataTransfer?.types.includes("Files") && account) { event.preventDefault(); document.documentElement.dataset.dropping = ""; } });
addEventListener("dragleave", event => { if (!event.relatedTarget) delete document.documentElement.dataset.dropping; });
addEventListener("drop", event => {
  delete document.documentElement.dataset.dropping;
  if (!event.dataTransfer?.files.length || !account) return;
  event.preventDefault();
  wanted = "fill";
  take([...event.dataTransfer.files]);
});

// ---- Moving between the start page and a PDF ----

function show(next, first) {
  work = { saved: 0, past: [], future: [], picks: new Set(), kept: true, ...next };
  byId("home").hidden = true;
  byId("editor").hidden = false;
  document.documentElement.dataset.editing = "";
  title.value = work.title;
  document.title = work.title + " | PDF tools";
  zoom = 1;
  for (const source of work.sources) watch(source);
  if (history.state !== "open") history.pushState("open", "", location.pathname);
  setView(first);
  notices();
}
function watch(source) {
  const storage = source.doc.annotationStorage;
  storage.resetModified();
  storage.onSetModified = () => { queueMicrotask(() => storage.resetModified()); touched(); };
}
async function leave() {
  if (!work) return;
  finishText();
  disarm();
  const old = work;
  clearTimeout(timer);
  if (old.edits > old.saved) await keep(old); else await library.drop(old.key).catch(() => {});
  work = null;
  sheets.replaceChildren();
  thumbs.replaceChildren();
  byId("notices").replaceChildren();
  byId("save").open = false;
  delete document.documentElement.dataset.editing;
  document.title = "PDF tools | CM Apps";
  byId("editor").hidden = true;
  editorStatus.hidden = true;
  old.sources.forEach(close);
}
addEventListener("popstate", async () => { if (history.state !== "open" && work) { await leave(); showHome(); } });
byId("back").onclick = () => {
  if (work.edits > work.saved && !work.kept && !confirmClose()) return;
  history.back();
};
let closing = 0;
function confirmClose() {
  if (Date.now() - closing < 8000) return true;
  closing = Date.now();
  say("This isn’t saved, and this browser can’t keep a copy. Save it first, or press ← again to close it anyway.", true);
}

function notices() {
  const { sources } = work, list = sources.filter(source => source.stuck).map(source => "“" + source.name + "” can be read here, but changes to it can’t be saved, because of how it was protected or made.");
  for (const source of sources) if (!source.checked) {
    source.checked = true;
    engine.writable(source).then(good => { source.stuck = !good; if (!good && work?.sources.includes(source)) notices(); });
  }
  if (sources.some(source => source.signed)) list.push("This PDF was digitally signed. Saving a changed copy removes that proof, so keep the original too.");
  if (sources.some(source => source.adobeOnly)) list.push("This is an older kind of form that only works in Adobe Acrobat Reader. Open it there to fill it in.");
  if (sources.some(source => source.sums)) list.push("This form normally adds up some boxes by itself. That doesn’t happen here, so check the totals and type them in.");
  if (!canFill()) list.push("The person who made this PDF doesn’t allow filling it in. You can still arrange its pages.");
  if (!canArrange()) list.push("The person who made this PDF doesn’t allow changing its pages. You can still fill it in.");
  byId("notices").replaceChildren(...list.map(text => {
    const line = make("p", { className: "notice" }, text);
    line.append(button("×", () => line.remove(), { ariaLabel: "Dismiss" }));
    return line;
  }));
}
const canFill = () => work.sources.every(source => source.fill), canArrange = () => work.sources.every(source => source.arrange);

// ---- Changes, undo, and the copy kept in this browser ----

const snapshot = () => work.pages.map(page => ({ ...page, items: page.items.map(item => ({ ...item })) }));
function change(task) {
  work.past.push(snapshot());
  if (work.past.length > 100) work.past.shift();
  work.future = [];
  if (!busy) say("");
  task();
  touched();
}
function step(from, to) {
  finishText();
  if (!work[from].length) return;
  work[to].push(snapshot());
  work.pages = work[from].pop();
  picked = null;
  work.picks = new Set([...work.picks].filter(id => work.pages.some(page => page.id === id)));
  touched();
  // When no page moved or turned, only what was added needs drawing again.
  const same = view === "fill" && sheets.children.length === work.pages.length && work.pages.every((page, at) => sheets.children[at].page.id === page.id && sheets.children[at].page.turn === page.turn);
  if (!same) return refresh();
  work.pages.forEach((page, at) => { sheets.children[at].page = page; });
  redrawItems();
  showOptions();
}
byId("undo").onclick = () => step("past", "future");
byId("redo").onclick = () => step("future", "past");
function showUndo() { byId("undo").disabled = !work.past.length; byId("redo").disabled = !work.future.length; }

let timer;
function touched() {
  if (!work) return;
  work.edits++;
  showUndo();
  keepSoon();
}
let filesChanged = false;
function keepSoon(files) {
  filesChanged ||= Boolean(files) || !work.stored;
  clearTimeout(timer);
  timer = setTimeout(() => work && keep(work), 700);
}
async function keep(file) {
  const files = filesChanged && file.sources.map(({ blob, name }) => ({ blob, name }));
  filesChanged = false;
  const used = new Set(file.pages.flatMap(page => page.items.map(item => item.image)));
  try {
    await library.keep({ key: file.key, account, title: file.title, stamp: Date.now(), driveId: file.driveId,
      images: Object.fromEntries(Object.entries(file.images).filter(([id]) => used.has(id))),
      pages: file.pages.map(page => ({ ...page, source: file.sources.indexOf(page.source) })),
      values: file.sources.map(source => [...source.doc.annotationStorage.serializable.map || []]) }, files);
    file.kept = file.stored = true;
  } catch (error) { console.warn(error); file.kept = false; filesChanged = true; }
}
async function resume(draft) {
  await run("Opening “" + draft.title + "”…", async () => {
    const files = await library.contents(draft.key);
    if (!files) { await library.drop(draft.key); throw new Error("That unfinished PDF is no longer in this browser."); }
    const sources = await load(files.map(({ blob, name }) => new File([blob], name, { type: library.TYPE })));
    sources.forEach((source, at) => { for (const [key, value] of draft.values[at] || []) source.doc.annotationStorage.setValue(key, value); });
    show({ key: draft.key, title: draft.title, driveId: draft.driveId, sources, images: draft.images, edits: 1, stored: true,
      pages: draft.pages.map(page => ({ ...page, source: sources[page.source] })) }, "fill");
  });
}
addEventListener("beforeunload", event => { if (work && work.edits > work.saved && !work.kept) event.preventDefault(); });
document.addEventListener("visibilitychange", () => { if (document.hidden && work && work.edits > work.saved) { clearTimeout(timer); keep(work); } });

// ---- Views ----

function setView(next) {
  finishText();
  disarm();
  view = next;
  for (const name of ["fill", "pages"]) byId("view-" + name).setAttribute("aria-pressed", name === view);
  sheets.hidden = byId("zoom").hidden = view !== "fill";
  thumbs.hidden = byId("page-tools").hidden = view !== "pages";
  byId("fill-tools").hidden = view !== "fill" || !canFill();
  refresh();
}
byId("view-fill").onclick = () => setView("fill");
byId("view-pages").onclick = () => setView("pages");
function refresh() {
  showUndo();
  showOptions();
  if (view === "fill") buildSheets(); else buildThumbs();
}

const proxyOf = page => page.source.proxies[page.index];
const turnOf = page => (proxyOf(page).rotate + page.turn) % 360;
const viewportOf = (page, scale) => proxyOf(page).getViewport({ scale, rotation: turnOf(page) });

// Draws a page's picture. Large pages are drawn a little softer, because phones limit picture sizes.
async function paint(page, viewport, mode, annotationCanvasMap) {
  const sharp = Math.min(Math.max(1, devicePixelRatio), Math.sqrt(12e6 / (viewport.width * viewport.height)), 4000 / viewport.width, 4000 / viewport.height);
  const canvas = make("canvas", { width: Math.max(1, Math.round(viewport.width * sharp)), height: Math.max(1, Math.round(viewport.height * sharp)) });
  canvas.setAttribute("aria-hidden", "true");
  const task = proxyOf(page).render({ canvas, viewport, transform: [sharp, 0, 0, sharp, 0, 0], annotationMode: mode, annotationCanvasMap });
  return { canvas, task };
}

const near = root => new IntersectionObserver(entries => {
  for (const { isIntersecting, target } of entries) if (isIntersecting) target.draw?.(); else target.clear?.();
}, { root, rootMargin: "600px" });
let sheetWatcher, thumbWatcher;

const links = {
  getDestinationHash: () => "#", getAnchorUrl: () => "#", executeNamedAction() {}, executeSetOCGState() {}, getAttachmentContent: async () => null,
  addLinkAttributes(link, url) { link.href = url; link.target = "_blank"; link.rel = "noopener noreferrer nofollow"; }
};
const linksFor = source => ({ ...links, async goToDestination(to) {
  const place = typeof to === "string" ? await source.doc.getDestination(to) : to, first = place?.[0];
  const index = Number.isInteger(first) ? first : first && await source.doc.getPageIndex(first).catch(() => -1);
  const at = work.pages.findIndex(page => page.source === source && page.index === index);
  if (at >= 0) sheets.children[at].scrollIntoView();
} });

function buildSheets() {
  sheetWatcher?.disconnect();
  sheetWatcher = near(sheets);
  const top = sheets.scrollHeight ? sheets.scrollTop / sheets.scrollHeight : 0;
  const room = Math.max(200, sheets.clientWidth - (innerWidth < 700 ? 16 : 48));
  sheets.replaceChildren(...work.pages.map((page, at) => {
    const flat = viewportOf(page, 1), scale = Math.min(room / flat.width, 1.35) * zoom, viewport = viewportOf(page, scale);
    const layer = make("div", { className: "items" });
    const sheet = make("section", { className: "sheet", ariaLabel: "Page " + (at + 1) }, layer);
    sheet.style.width = viewport.width + "px";
    sheet.style.height = viewport.height + "px";
    sheet.style.setProperty("--total-scale-factor", scale);
    Object.assign(sheet, { page, layer, viewport, scale });
    let turn = 0, current;
    sheet.draw = async () => {
      if (current) return;
      const mine = ++turn, canvases = new Map();
      current = true;
      drawItems(sheet);
      try {
        const { canvas, task } = await paint(page, viewport, engine.AnnotationMode.ENABLE_FORMS, canvases);
        if (mine !== turn) return task.cancel();
        current = task;
        await task.promise;
        const annotations = await proxyOf(page).getAnnotations({ intent: "display" });
        if (mine !== turn) return;
        const div = make("div", { className: "annotationLayer" });
        sheet.querySelectorAll(":scope > :is(canvas, .annotationLayer)").forEach(old => old.remove());
        sheet.prepend(canvas, div);
        await new engine.AnnotationLayer({ div, page: proxyOf(page), viewport: viewport.clone({ dontFlip: true }), linkService: linksFor(page.source),
          annotationStorage: page.source.doc.annotationStorage, annotationCanvasMap: canvases }).render({ annotations, renderForms: page.source.fill, enableScripting: false });
        // The names people hear for a box come from the form itself.
        for (const box of div.querySelectorAll("input, select, textarea")) if (box.title && !box.ariaLabel) box.ariaLabel = box.title;
      } catch (error) {
        if (error?.name === "RenderingCancelledException" || mine !== turn) return;
        console.warn(error);
        sheet.prepend(make("p", { className: "unreadable" }, "This page couldn’t be shown."));
      }
    };
    // Pages far from view give their memory back.
    sheet.clear = () => {
      if (!current || sheet.contains(document.activeElement)) return;
      turn++;
      current.cancel?.();
      current = null;
      sheet.querySelectorAll(":scope > :is(canvas, .annotationLayer, .unreadable)").forEach(old => old.remove());
    };
    sheetWatcher.observe(sheet);
    return sheet;
  }));
  sheets.scrollTop = top * sheets.scrollHeight;
  sheets.toggleAttribute("data-armed", Boolean(armed));
}
const sheetOf = item => [...sheets.children].find(sheet => sheet.page.items.includes(item));
function setZoom(next) {
  finishText();
  zoom = Math.min(4, Math.max(.4, next));
  buildSheets();
}
byId("zoom-in").onclick = () => setZoom(zoom * 1.25);
byId("zoom-out").onclick = () => setZoom(zoom / 1.25);
byId("zoom-fit").onclick = () => setZoom(1);
let width = 0;
new ResizeObserver(() => {
  if (!work || view !== "fill" || Math.abs(sheets.clientWidth - width) < 24) return;
  width = sheets.clientWidth;
  // Redrawing would close the keyboard on phones that shrink the page for it.
  if (!sheets.contains(document.activeElement)) buildSheets();
}).observe(sheets);

// ---- Text, marks and signatures on a page ----

let picked = null, armed = null, editing = null, last = { size: 12, ink: "black", mark: 14 };
cmLayout.follow("ink", ink => { last.ink = ink; }, { opening: true });
const names = { text: "Text", check: "Check mark", cross: "Cross", image: "Signature" };

function place(node, item, { viewport, scale, page }) {
  const [left, top] = viewport.convertToViewportPoint(item.x, item.y);
  Object.assign(node.style, { left: left + "px", top: top + "px", width: item.w * scale + "px", height: item.h * scale + "px",
    transform: "rotate(" + (turnOf(page) - item.turn + 360) % 360 + "deg)" });
}
function face(item, scale, live) {
  if (item.type === "image") return make("img", { src: work.images[item.image], alt: "", draggable: false });
  if (item.type === "text") {
    const node = live ? make("textarea", { value: item.text, spellcheck: false, ariaLabel: "Text on the page", tabIndex: -1 }) : make("div", { className: "words", textContent: item.text });
    node.style.fontSize = item.size * scale + "px";
    node.style.color = engine.INK[item.ink];
    return node;
  }
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 1 1");
  for (const [from, to] of engine.marks[item.type]) {
    const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
    for (const [name, value] of Object.entries({ x1: from[0], y1: from[1], x2: to[0], y2: to[1], stroke: engine.INK[item.ink], "stroke-width": .13, "stroke-linecap": "round" })) line.setAttribute(name, value);
    svg.append(line);
  }
  return svg;
}
function drawItems(sheet) {
  sheet.layer.replaceChildren(...sheet.page.items.map(item => {
    const node = make("div", { className: "item", tabIndex: 0, ariaLabel: names[item.type] + (item.text ? ": " + item.text : "") }, face(item, sheet.scale, true));
    node.setAttribute("role", "group");
    node.dataset.type = item.type;
    node.item = item;
    place(node, item, sheet);
    if (item === picked) {
      node.classList.add("picked");
      if (item.type !== "text") node.append(make("span", { className: "resize" }));
    }
    wire(node, item, sheet);
    return node;
  }));
}
const nodeOf = item => [...sheetOf(item)?.layer.children || []].find(node => node.item === item);
function redrawItems() { for (const sheet of sheets.children) if (sheet.layer.children.length || sheet.page.items.length) drawItems(sheet); }
function pick(item, focus) {
  if (picked === item) return;
  if (editing && editing !== item) finishText();
  picked = item;
  redrawItems();
  showOptions();
  if (item && focus) nodeOf(item)?.focus({ preventScroll: true });
}

function wire(node, item, sheet) {
  node.onpointerdown = event => {
    if (event.button || editing === item) return;
    event.preventDefault();
    event.stopPropagation();
    const resizing = event.target.className === "resize", already = picked === item;
    pick(item, true);
    // Picking draws the item again, so follow the new one.
    const target = nodeOf(item), start = [event.clientX, event.clientY], before = { ...item };
    const corner = sheet.viewport.convertToViewportPoint(item.x, item.y);
    let moved = false, undo;
    const move = next => {
      if (next.pointerId !== event.pointerId) return;
      const across = next.clientX - start[0], along = next.clientY - start[1];
      if (!moved && Math.hypot(across, along) < 4) return;
      if (!moved) { moved = true; undo = snapshot(); target.setPointerCapture?.(event.pointerId); }
      if (resizing) {
        const box = sheet.getBoundingClientRect(), [x, y] = sheet.viewport.convertToPdfPoint(next.clientX - box.left, next.clientY - box.top);
        const { right, down } = engine.axes(item.turn), wide = (x - item.x) * right[0] + (y - item.y) * right[1], tall = (x - item.x) * down[0] + (y - item.y) * down[1];
        const grow = Math.max(8 / Math.min(before.w, before.h), Math.min(1200 / before.w, Math.max(wide / before.w, tall / before.h)));
        item.w = before.w * grow;
        item.h = before.h * grow;
      } else [item.x, item.y] = keepOn(sheet, item, corner[0] + across, corner[1] + along);
      place(target, item, sheet);
    };
    const end = done => {
      if (done.pointerId !== event.pointerId) return;
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", end);
      removeEventListener("pointercancel", end);
      if (moved) {
        work.past.push(undo);
        work.future = [];
        if (!["text", "image"].includes(item.type)) last.mark = item.h;
        touched();
      } else if (item.type === "text" && already && done.type === "pointerup") edit(item);
    };
    addEventListener("pointermove", move);
    addEventListener("pointerup", end);
    addEventListener("pointercancel", end);
  };
  node.ondblclick = () => { if (item.type === "text") edit(item); };
  node.onfocus = () => { if (picked !== item) pick(item, true); };
  node.onkeydown = event => {
    if (editing === item) { if (event.key === "Escape") { event.stopPropagation(); finishText(); nodeOf(item)?.focus(); } return; }
    const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (by) {
      const far = event.shiftKey ? 10 : 1, [left, top] = sheet.viewport.convertToViewportPoint(item.x, item.y);
      change(() => { [item.x, item.y] = keepOn(sheet, item, left + by[0] * far, top + by[1] * far); });
      place(node, item, sheet);
    } else if (event.key === "Delete" || event.key === "Backspace") remove(item);
    else if (event.key === "Enter" && item.type === "text") edit(item);
    else return;
    event.preventDefault();
  };
}
// Part of every item stays on the page, so nothing gets lost off the edge.
function keepOn(sheet, item, left, top) {
  const { right, down } = engine.axes(item.turn), at = (across, along) => sheet.viewport.convertToViewportPoint(item.x + right[0] * across + down[0] * along, item.y + right[1] * across + down[1] * along);
  const [x, y] = at(0, 0), middle = at(item.w / 2, item.h / 2), offset = [middle[0] - x, middle[1] - y];
  const clamp = (value, most) => Math.max(0, Math.min(most, value));
  return sheet.viewport.convertToPdfPoint(clamp(left + offset[0], sheet.viewport.width) - offset[0], clamp(top + offset[1], sheet.viewport.height) - offset[1]);
}
function remove(item) {
  const sheet = sheetOf(item);
  if (!sheet) return;
  change(() => { sheet.page.items = sheet.page.items.filter(other => other !== item); });
  picked = editing = null;
  drawItems(sheet);
  showOptions();
  announce(names[item.type] + " removed.");
}
const announce = text => { byId("announce").textContent = text; };

function edit(item) {
  const node = nodeOf(item), field = node?.querySelector("textarea");
  if (!field) return;
  editing = item;
  node.classList.add("editing");
  const before = item.text, undo = snapshot();
  field.focus({ preventScroll: true });
  field.select();
  field.oninput = () => {
    item.text = field.value;
    Object.assign(item, engine.measure(item.text || " ", item.size));
    place(node, item, sheetOf(item));
    touched();
  };
  field.onblur = () => {
    if (editing !== item) return;
    editing = null;
    const sheet = sheetOf(item), empty = !item.text.trim();
    if (empty && sheet) { sheet.page.items = sheet.page.items.filter(other => other !== item); picked = null; }
    // New text that stays empty was never really added.
    if (empty && item.fresh) work.past.pop();
    else if (item.text !== before && !item.fresh) { work.past.push(undo); work.future = []; }
    delete item.fresh;
    showUndo();
    if (sheet) drawItems(sheet);
    showOptions();
  };
  // Keeps what is being typed in view above a phone's keyboard.
  setTimeout(() => node.isConnected && node.scrollIntoView({ block: "nearest", inline: "nearest" }), 350);
}
function finishText() { if (editing) nodeOf(editing)?.querySelector("textarea").blur(); }

// ---- The tools ----

const tools = { text: ["Text", "T"], check: ["Check", "✓"], cross: ["Cross", "✕"], date: ["Date", "M4 5h16v15H4zM4 10h16M8 3v4M16 3v4"], signature: ["Signature", starts.sign[2]], initials: ["Initials", "AB"] };
const hint = make("span", { className: "hint" });
for (const [kind, [name, look]] of Object.entries(tools)) {
  const control = make("button", { type: "button", onclick: event => armed === kind ? disarm() : arm(kind, event.detail === 0) }, icon(look), name);
  control.dataset.tool = kind;
  control.setAttribute("aria-pressed", "false");
  byId("fill-tools").append(control);
}
const again = button("Change it", async () => { const kind = armed; disarm(); await sign(kind) && arm(kind); }, { hidden: true });
byId("fill-tools").append(hint, again);

const pictures = {};
async function sign(kind) {
  const picture = await signature.ask(kind, account, last.ink);
  if (picture) pictures[kind] = picture;
  return picture;
}
async function arm(kind, now) {
  finishText();
  if (!canFill()) return;
  if (kinds[kind]) {
    pictures[kind] ||= signature.remembered(account, kind);
    if (!pictures[kind] && !await sign(kind)) return;
  }
  pick(null);
  armed = kind;
  for (const control of byId("fill-tools").querySelectorAll("[data-tool]")) control.setAttribute("aria-pressed", control.dataset.tool === kind);
  const click = matchMedia("(pointer: coarse)").matches ? "Tap" : "Click";
  hint.textContent = click + " where " + (kind === "text" ? "you want to type." : kind === "check" || kind === "cross" ? "the marks go." : "it goes.");
  again.hidden = !kinds[kind];
  sheets.toggleAttribute("data-armed", true);
  // From the keyboard, it goes in the middle of the page in view and the arrow keys move it.
  if (now) {
    const room = sheets.getBoundingClientRect(), middle = room.top + room.height / 2;
    const sheet = [...sheets.children].find(one => one.getBoundingClientRect().bottom >= middle) || sheets.lastElementChild, box = sheet.getBoundingClientRect();
    await put(sheet, box.width / 2, Math.max(20, Math.min(box.height - 20, middle - box.top)));
  }
}
function disarm() {
  armed = null;
  hint.textContent = "";
  again.hidden = true;
  sheets.toggleAttribute("data-armed", false);
  for (const control of byId("fill-tools").querySelectorAll("[data-tool]")) control.setAttribute("aria-pressed", "false");
}
sheets.addEventListener("click", event => {
  const sheet = event.target.closest(".sheet");
  if (armed && sheet) {
    const box = sheet.getBoundingClientRect();
    put(sheet, event.clientX - box.left, event.clientY - box.top);
  } else if (!event.target.closest(".item")) pick(null);
});

async function put(sheet, left, top) {
  const kind = armed, turn = turnOf(sheet.page), item = { type: kind, turn, ink: last.ink };
  let shift = [0, 0];
  if (kind === "text" || kind === "date") {
    Object.assign(item, { type: "text", size: last.size, text: kind === "date" ? new Date().toLocaleDateString("en-US") : "" });
    Object.assign(item, engine.measure(item.text || " ", item.size));
    shift = [0, -item.h / 2];
  } else if (kinds[kind]) {
    const image = new Image(), flat = viewportOf(sheet.page, 1);
    image.src = pictures[kind];
    await image.decode();
    const shape = image.width / image.height, most = [Math.min(kind === "initials" ? 60 : 170, flat.width * .45), kind === "initials" ? 32 : 48];
    Object.assign(item, { type: "image", w: Math.min(most[0], most[1] * shape) });
    item.h = item.w / shape;
    item.image = Object.keys(work.images).find(id => work.images[id] === pictures[kind]) || uid();
    work.images[item.image] = pictures[kind];
    shift = [-item.w / 2, -item.h / 2];
  } else {
    item.w = item.h = last.mark;
    shift = [-item.w / 2, -item.h / 2];
  }
  const marking = Object.hasOwn(engine.marks, kind);
  change(() => {
    [item.x, item.y] = sheet.viewport.convertToPdfPoint(left + shift[0] * sheet.scale, top + shift[1] * sheet.scale);
    sheet.page.items.push(item);
  });
  if (!marking) disarm();
  // Several marks in a row are common, so that tool stays on.
  if (marking && armed) drawItems(sheet);
  else { picked = null; pick(item, true); }
  if (kind === "text") { item.fresh = true; edit(item); }
  announce(tools[kind][0] + " added.");
}

// What can be changed about the picked item
function showOptions() {
  const box = byId("options"), item = view === "fill" && picked && sheetOf(picked) ? picked : null;
  box.hidden = !item;
  if (!item) return;
  const resize = by => () => {
    const typing = editing === item;
    change(() => {
      if (item.type === "text") { item.size = last.size = Math.round(Math.max(5, Math.min(96, item.size * by))) || 5; Object.assign(item, engine.measure(item.text || " ", item.size)); }
      else { item.w *= by; item.h *= by; if (item.type !== "image") last.mark = item.h; }
    });
    drawItems(sheetOf(item));
    if (typing) { editing = null; edit(item); }
  };
  const controls = [button("Smaller", resize(1 / 1.15)), button("Larger", resize(1.15))];
  if (item.type !== "image") for (const [ink, name] of [["black", "Black"], ["blue", "Blue"]]) {
    const control = button(name, () => { change(() => { item.ink = last.ink = ink; }); drawItems(sheetOf(item)); showOptions(); }, { className: "ink-" + ink });
    control.setAttribute("aria-pressed", item.ink === ink);
    controls.push(control);
  }
  if (item.type === "text") controls.unshift(button("Edit", () => edit(item)));
  controls.push(button("Copy", () => {
    const sheet = sheetOf(item), copy = { ...item }, [left, top] = sheet.viewport.convertToViewportPoint(item.x, item.y);
    change(() => { [copy.x, copy.y] = keepOn(sheet, copy, left + 14, top + 14); sheet.page.items.push(copy); });
    pick(copy, true);
  }), button("Delete", () => remove(item)));
  // Pressing these must not close the text being typed.
  for (const control of controls) control.onpointerdown = event => { if (editing) event.preventDefault(); };
  box.replaceChildren(...controls);
}

// ---- The Pages view ----

function pageButtons() {
  const some = work.picks.size > 0, all = work.picks.size === work.pages.length, allowed = canArrange();
  const tool = (look, text, run, off, values) => make("button", { type: "button", onclick: run, disabled: off || !allowed, ...values }, icon(look), text);
  byId("page-tools").replaceChildren(
    tool("+", "Add PDF", () => choose("add")), tool("☁", "Add from Drive", fromDrive), make("span", { className: "gap" }),
    tool("↻", "Turn", () => arrange(pages => pages.map(page => work.picks.has(page.id) ? { ...page, turn: (page.turn + 90) % 360 } : page)), !some),
    tool("←", "Earlier", () => arrange(pages => shift(pages, -1)), !some || all), tool("→", "Later", () => arrange(pages => shift(pages, 1)), !some || all),
    tool("✕", "Remove", removePages, !some || all, { title: all ? "At least one page has to stay" : "" }), make("span", { className: "gap" }),
    tool("⇩", some && !all ? "Save " + plural(work.picks.size, "page") : "Save pages", savePicked, !some || all, { title: "Save only the pages you picked as a new PDF" }),
    tool(starts.split[2], "Split", openSplit, work.pages.length < 2),
    make("span", { className: "gap" }),
    make("button", { type: "button", textContent: all ? "Pick none" : "Pick all", onclick() { work.picks = new Set(all ? [] : work.pages.map(page => page.id)); showPicks(); } }),
    make("span", { className: "hint", textContent: some ? plural(work.picks.size, "page") + " picked" : "Pick pages to change them. Drag to move one." }));
}
function shift(pages, by) {
  const list = [...pages], order = by < 0 ? list.keys() : [...list.keys()].reverse();
  for (const at of order) {
    const other = list[at + by];
    if (work.picks.has(list[at].id) && other && !work.picks.has(other.id)) [list[at], list[at + by]] = [other, list[at]];
  }
  return list;
}
function arrange(next) {
  const top = thumbs.scrollTop, focused = document.activeElement?.textContent;
  change(() => { work.pages = next(work.pages); });
  buildThumbs();
  thumbs.scrollTop = top;
  [...byId("page-tools").children].find(control => control.textContent === focused)?.focus();
}
function removePages() {
  const count = work.picks.size;
  arrange(pages => pages.filter(page => !work.picks.has(page.id)));
  work.picks.clear();
  showPicks();
  say("Removed " + plural(count, "page") + ". Undo brings " + (count === 1 ? "it" : "them") + " back.");
}
function showPicks() {
  for (const thumb of thumbs.children) thumb.firstElementChild.setAttribute("aria-pressed", work.picks.has(thumb.page.id));
  pageButtons();
}
let dragged = null;
function buildThumbs() {
  thumbWatcher?.disconnect();
  thumbWatcher = near(thumbs);
  thumbs.replaceChildren(...work.pages.map((page, at) => {
    const flat = viewportOf(page, 1), scale = 150 / Math.max(flat.width, flat.height), viewport = viewportOf(page, scale);
    const paper = make("span", { className: "paper" });
    paper.style.width = viewport.width + "px";
    paper.style.height = viewport.height + "px";
    const from = work.sources.length > 1 ? page.source.name : "";
    const control = make("button", { type: "button", title: from }, make("span", { className: "frame" }, paper), make("span", { className: "number", textContent: at + 1 }));
    control.setAttribute("aria-label", "Page " + (at + 1) + (from ? ", from " + from : ""));
    control.setAttribute("aria-pressed", work.picks.has(page.id));
    control.onclick = event => {
      const from = work.pages.findIndex(other => other.id === work.recent);
      if (event.shiftKey && from >= 0) for (const other of work.pages.slice(Math.min(from, at), Math.max(from, at) + 1)) work.picks.add(other.id);
      else if (!work.picks.delete(page.id)) work.picks.add(page.id);
      work.recent = page.id;
      showPicks();
    };
    if (from) control.append(make("small", { textContent: from }));
    const thumb = make("li", { page, draggable: canArrange() }, control);
    thumb.draw = async () => {
      if (thumb.drawn) return;
      thumb.drawn = true;
      try {
        const { canvas, task } = await paint(page, viewport, engine.AnnotationMode.ENABLE_STORAGE);
        await task.promise;
        if (!thumb.drawn) return;
        paper.replaceChildren(canvas, ...page.items.map(item => {
          const node = make("span", { className: "item" }, face(item, scale));
          place(node, item, { viewport, scale, page });
          return node;
        }));
      } catch { /* It stays blank. */ }
    };
    thumb.clear = () => { thumb.drawn = false; paper.replaceChildren(); };
    thumb.ondragstart = event => { dragged = page; event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", ""); thumb.classList.add("dragged"); };
    thumb.ondragend = () => { dragged = null; thumb.classList.remove("dragged"); mark(null); };
    thumb.ondragover = event => {
      if (!dragged) return;
      event.preventDefault();
      const box = thumb.getBoundingClientRect();
      mark(thumb, event.clientX > box.left + box.width / 2 ? "after" : "before");
    };
    thumb.ondrop = event => {
      if (!dragged) return;
      event.preventDefault();
      event.stopPropagation();
      const moving = work.picks.has(dragged.id) ? work.pages.filter(other => work.picks.has(other.id)) : [dragged], after = thumb.dataset.drop === "after";
      dragged = null;
      if (moving.includes(page)) return mark(null);
      arrange(pages => { const rest = pages.filter(other => !moving.includes(other)); rest.splice(rest.indexOf(page) + (after ? 1 : 0), 0, ...moving); return rest; });
    };
    thumbWatcher.observe(thumb);
    return thumb;
  }));
  pageButtons();
}
function mark(thumb, side) {
  for (const other of thumbs.children) if (other !== thumb) delete other.dataset.drop;
  if (thumb) thumb.dataset.drop = side;
}

// ---- Saving ----

const fileName = (text = work.title) => (text.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").trim() || "PDF") + ".pdf";
const isWhole = pages => work.sources.length === 1 && pages.length === work.sources[0].doc.numPages;
const build = pages => engine.build(pages, work.images, { lock: byId("lock").checked });
function send(blob, name) {
  const link = make("a", { href: URL.createObjectURL(blob), download: name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}
const pdf = bytes => new Blob([bytes], { type: library.TYPE });
byId("save").ontoggle = () => {
  if (!byId("save").open) return;
  finishText();
  const used = new Set(work.pages.map(page => page.source)), form = [...used].some(source => source.form), whole = isWhole(work.pages) && used.size === 1;
  byId("lock-choice").hidden = !form || !whole;
  byId("save-note").textContent = [form && !whole && "In merged or shortened PDFs, the boxes can’t be filled in again.",
    [...used].some(source => source.locked) && "The copy won’t need the password."].filter(Boolean).join(" ");
  byId("save-note").hidden = !byId("save-note").textContent;
};
const closeSave = () => { byId("save").open = false; };
byId("download").onclick = () => {
  closeSave();
  const mine = work, edits = work.edits;
  run("Making your PDF…", async () => {
    send(pdf(await build(work.pages)), fileName());
    mine.saved = edits;
    return "Downloaded “" + fileName() + "”.";
  });
};
async function toDrive(id, name, bytes) {
  if (!await connection.resume()) await connection.connect();
  return library.save(id, name, bytes);
}
const driveLink = (id, text) => make("a", { href: "https://drive.google.com/file/d/" + encodeURIComponent(id) + "/view", target: "_blank", rel: "noopener", textContent: text });
byId("save-drive").onclick = () => {
  closeSave();
  const mine = work, edits = work.edits;
  run("Saving to Google Drive…", async () => {
    // Asked for first, because browsers only allow Google's window right after a click.
    if (!await connection.resume()) await connection.connect();
    const saved = await toDrive(mine.driveId, fileName(), await build(mine.pages));
    mine.driveId = saved.id;
    mine.saved = edits;
    return ["Saved “" + saved.name + "” to Google Drive. ", driveLink(saved.id, "Open it there")];
  });
};
function savePicked() {
  const pages = work.pages.filter(page => work.picks.has(page.id));
  const name = fileName(work.title + (pages.length === 1 ? " page " + (work.pages.indexOf(pages[0]) + 1) : " pages"));
  run("Making your PDF…", async () => {
    send(pdf(await build(pages)), name);
    return "Downloaded “" + name + "” with " + plural(pages.length, "page") + ".";
  });
}

const splitDialog = byId("split-dialog"), way = () => splitDialog.querySelector("[name=split]:checked").value;
function plan() {
  const count = work.pages.length;
  if (way() === "ranges") return engine.ranges(byId("split-ranges").value, count);
  const size = way() === "each" ? 1 : Math.floor(Number(byId("split-every").value));
  if (!(size >= 1)) throw new Error("Type how many pages go in each file.");
  return engine.every(size, count);
}
function showPlan() {
  let text, good = false;
  try { const files = plan(); text = "Makes " + plural(files.length, "file") + " from " + plural(work.pages.length, "page") + "."; good = true; }
  catch (error) { text = way() === "ranges" && !byId("split-ranges").value.trim() ? "Each group separated by a comma becomes its own file." : error.message; }
  byId("split-status").textContent = text;
  byId("split-drive").disabled = !good;
  splitDialog.querySelector("[type=submit]").disabled = !good;
}
function openSplit() {
  if (!canArrange()) return;
  byId("split-every").max = work.pages.length;
  splitDialog.returnValue = "";
  showPlan();
  splitDialog.showModal();
}
splitDialog.oninput = showPlan;
for (const [id, value] of [["split-every", "every"], ["split-ranges", "ranges"]]) byId(id).onfocus = () => { splitDialog.querySelector("[value=" + value + "]").checked = true; showPlan(); };
splitDialog.querySelector("form").onsubmit = event => { event.preventDefault(); split(false); };
byId("split-drive").onclick = () => split(true);
function split(drive) {
  let groups;
  try { groups = plan(); } catch { return showPlan(); }
  splitDialog.close();
  const pages = work.pages, base = work.title, digits = String(pages.length).length, taken = new Set();
  run("Splitting…", async () => {
    if (drive && !await connection.resume()) await connection.connect();
    const files = [];
    for (const [at, group] of groups.entries()) {
      say((drive ? "Saving" : "Making") + " file " + (at + 1) + " of " + groups.length + "…");
      const number = index => String(index + 1).padStart(digits, "0");
      let label = base + (group.length === 1 ? " page " + number(group[0]) : " pages " + number(group[0]) + "-" + number(group.at(-1)));
      while (taken.has(label)) label += " copy";
      taken.add(label);
      const bytes = await build(group.map(index => pages[index]));
      if (drive) await library.save(null, fileName(label), bytes); else files.push({ name: fileName(label), bytes });
    }
    if (drive) return "Saved " + plural(groups.length, "file") + " to Google Drive.";
    if (files.length === 1) send(pdf(files[0].bytes), files[0].name);
    else send(await engine.zip(files), fileName().replace(/\.pdf$/, "") + ".zip");
    return "Downloaded " + plural(files.length, "file") + (files.length > 1 ? " together in one ZIP." : ".");
  });
}

title.oninput = () => { work.title = title.value.trim() || "PDF"; document.title = work.title + " | PDF tools"; touched(); };
title.onblur = () => { if (work) title.value = work.title; };
title.onkeydown = event => { if (event.key === "Enter") title.blur(); };
document.addEventListener("pointerdown", event => { if (!event.target.closest?.("#save")) closeSave(); });
byId("save").onkeydown = event => { if (event.key === "Escape") { closeSave(); byId("save").firstElementChild.focus(); } };
document.addEventListener("keydown", event => {
  if (!work || document.querySelector("dialog[open]")) return;
  if (event.key === "Escape") { disarm(); pick(null); return; }
  if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
  const letter = event.key.toLowerCase();
  if (letter === "s") { event.preventDefault(); byId("save").open = true; byId("download").focus(); return; }
  // Boxes being typed in have their own undo.
  if (event.target.matches?.("input, textarea, select")) return;
  if (letter === "z" || letter === "y") { event.preventDefault(); (letter === "y" || event.shiftKey ? byId("redo") : byId("undo")).click(); }
});

// ---- The start page ----

for (const [kind, [name, about, look]] of Object.entries(starts)) {
  byId("starts").append(make("button", { type: "button", onclick: () => choose(kind) }, icon(look, "start-icon"), make("strong", { textContent: name }), make("small", { textContent: about })));
}
byId("from-drive").onclick = () => { wanted = "fill"; fromDrive(); };

const day = stamp => new Date(stamp).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric" });
async function showHome() {
  byId("home").hidden = false;
  const unfinished = await library.unfinished(account).catch(() => []);
  const list = () => {
    if (work) return;
    const row = (name, about, open, ...more) => make("li", {}, make("button", { type: "button", className: "file", onclick: open }, make("strong", { textContent: name }), make("small", { textContent: about })), ...more);
    byId("files").replaceChildren(
      ...unfinished.map(draft => row(draft.title, "Not finished. Kept in this browser until " + day(draft.stamp + 7 * 86400000), () => resume(draft),
        button("Discard", async () => { await library.drop(draft.key).catch(() => {}); showHome(); }, { ariaLabel: "Discard " + draft.title }))),
      ...driveFiles.map(file => row(bare(file.name), "In Google Drive, " + day(file.modifiedTime), () => openDrive(file.id), make("span", { className: "row-link" }, driveLink(file.id, "View")))));
    byId("saved-pdfs").hidden = !byId("files").children.length;
  };
  list();
  try {
    if (!await connection.resume()) return;
    driveFiles = await library.list();
    list();
  } catch (error) { console.warn(error); }
}

// ---- Signing in ----

byId("sign-in").onclick = () => cmSession.start().catch(error => { status.textContent = error.message; });
byId("sign-out").onclick = async () => {
  if (work) work.saved = Infinity;
  try { await cmSession.request("signout"); }
  finally { cmSession.clear(); location.reload(); }
};
if (history.state === "open") history.replaceState(null, "");
cmSession.load().then(session => {
  byId("sign-in").hidden = Boolean(session);
  if (!session) {
    // Someone signed out here on purpose, so leave nothing of theirs behind for the next person.
    if (sessionStorage.getItem("cm-apps.skip-shared-signin")) { signature.forget(); library.clear().catch(() => {}); }
    status.append("PDF tools is invite-only. ", make("a", { href: "https://login.charlesmaus.com/#invite-request-card", textContent: "Request access on the CM Apps homepage." }));
    return;
  }
  account = session.email.toLowerCase();
  byId("sign-out").hidden = false;
  return showHome();
}).catch(error => {
  status.textContent = error.message;
  byId("sign-in").hidden = false;
});
