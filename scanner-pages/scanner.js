// The start page, the pages of an open scan, one page up close, and saving.
import * as connection from "./google-drive.js";
import * as drive from "./scan-drive.js";
import * as keeper from "./keep.js";
import * as engine from "./engine.js";
import * as camera from "./camera.js";
import { WHOLE, sensible, sizeFor } from "./paper.js";
import { writePdf } from "./pdf-file.js";

const byId = id => document.getElementById(id);
const status = byId("status"), homeStatus = byId("home-status"), editorStatus = byId("editor-status"), title = byId("title"), list = byId("pages"), single = byId("page"), stage = byId("stage"), tools = byId("page-tools");
const LOOKS = { color: "Color", gray: "Gray", bw: "Black & white", photo: "Original" }, MOST = 100;
const icons = {
  camera: "M4 7h4l2-3h4l2 3h4v12H4zM12 9.5a3.5 3.5 0 1 0 0 7a3.5 3.5 0 0 0 0-7", photos: "M3 5h18v14H3zM3 16l5-5l4 4l3-3l6 6M15.5 8.5h.01", corners: "M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5",
  turn: "M19 12a7 7 0 1 1-2.5-5.4M17 2.5v4.5h-4.5", trash: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13", retake: "M4 8h4l2-3h4l2 3h4v11H4zM9 13.5h6M12 10.5v6"
};
let account = "", saved = [], work = null, open = null, cropping = null, busy = false;
const uid = () => crypto.randomUUID();
const make = (tag, values = {}, ...inside) => { const node = Object.assign(document.createElement(tag), values); node.append(...inside); return node; };
const button = (text, run, values) => make("button", { type: "button", textContent: text, onclick: run, ...values });
function icon(look, className = "icon") {
  const node = make("span", { className });
  node.setAttribute("aria-hidden", "true");
  node.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="' + icons[look] + '"/></svg>';
  return node;
}
const plural = (count, word) => count + " " + word + (count === 1 ? "" : "s");
const announce = text => { byId("announce").textContent = text; };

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
  try { say(await task() || ""); return true; }
  catch (error) { if (error?.name === "AbortError") say(""); else { console.warn(error); say(error?.message || String(error), true); } }
  finally { busy = false; document.documentElement.toggleAttribute("data-busy", false); }
}

// ---- Making pages ----

// A page is { id, photo, corners, sure, turn, look }. What it looks like when finished is worked out from those
// and remembered in `made`, so undo and moving pages cost nothing.
const threads = engine.worker(), made = new Map();
const recipe = page => JSON.stringify([page.photo, page.corners, page.turn, page.look]);
let line = Promise.resolve();
// One at a time, because each one needs a lot of memory.
const inLine = task => { const result = line.then(task); line = result.catch(() => {}); return result; };
function finished(page) {
  const name = recipe(page), mine = work;
  if (!made.has(name)) {
    const making = { page: null, thumb: "", full: "" };
    made.set(name, making);
    making.ready = inLine(async () => {
      if (work !== mine) throw new DOMException("Closed", "AbortError");
      const done = await engine.finish(threads, await engine.readPhoto(mine.photos.get(page.photo)), page);
      if (work !== mine) throw new DOMException("Closed", "AbortError");
      Object.assign(making, { page: done, thumb: URL.createObjectURL(done.thumb), full: URL.createObjectURL(done.blob) });
      return making;
    });
    making.ready.catch(() => { if (made.get(name) === making) made.delete(name); });
  }
  return made.get(name);
}
function forget() { for (const { thumb, full } of made.values()) { URL.revokeObjectURL(thumb); URL.revokeObjectURL(full); } made.clear(); }

const firstLook = () => cmLayout.setting("look");
const today = () => { const now = new Date(); return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(part => String(part).padStart(2, "0")).join("-"); };
const fresh = () => ({ key: uid(), title: "Scan " + today(), pages: [], photos: new Map(), driveId: null, edits: 0 });

// Finds the paper in an opened photo and makes a page from it.
async function pageFrom({ blob, picture }, mine) {
  const found = await threads.ask("find", { picture }), photo = uid();
  mine.photos.set(photo, blob);
  return { id: uid(), photo, corners: found?.corners || WHOLE, sure: Boolean(found?.sure), turn: 0, look: mine.pages.at(-1)?.look || firstLook() };
}
function put(page, replace) {
  change(() => {
    const at = work.pages.findIndex(one => one.id === replace);
    if (at < 0) work.pages.push(page); else work.pages[at] = { ...page, id: replace, look: work.pages[at].look };
  });
}

let replacing = null;
function choose(replace = null) {
  replacing = replace;
  byId("chooser").multiple = !replace;
  byId("chooser").click();
}
byId("chooser").onchange = event => { const files = [...event.target.files]; event.target.value = ""; if (files.length) take(files, replacing); };
async function take(files, replace = null) {
  const photos = files.filter(file => file.type.startsWith("image/") || /\.(hei[cf]|jpe?g|png|webp)$/i.test(file.name));
  if (!photos.length) return say("Choose photos. Other kinds of files can’t be scanned.", true);
  if (!work) show(fresh());
  const mine = work, problems = [];
  await run("Finding the page…", async () => {
    for (const [at, file] of photos.entries()) {
      if (mine.pages.length >= MOST && !replace) { problems.push("A scan can have up to " + MOST + " pages."); break; }
      if (photos.length > 1) say("Finding the page in photo " + (at + 1) + " of " + photos.length + "…");
      try { const page = await pageFrom(await engine.openPhoto(file), mine); if (work !== mine) return; put(page, replace); }
      catch (error) { problems.push(error.message); }
    }
  });
  if (work !== mine) return;
  if (!work.pages.length) { await leave(); history.replaceState(null, ""); showHome(); return say(problems[0] || "Those photos couldn’t be opened.", true); }
  if (problems.length) say(problems.join(" "), true); else checkUnsure(photos.length);
}
function checkUnsure(count) {
  const unsure = work.pages.slice(-count).filter(page => !page.sure).length;
  if (unsure) say(count === 1 ? "The edges of the paper weren’t clear. Open the page and choose Edges to set them." : plural(unsure, "page") + " had unclear edges. Look for the “Check edges” mark.");
}
async function scan(replace = null) {
  if (!camera.available()) return choose(replace);
  if (busy) return;
  let count = 0;
  const began = work;
  try {
    await camera.open(async photo => {
      if (!work) show(fresh());
      if (work.pages.length >= MOST && !replace) throw new Error("A scan can have up to " + MOST + " pages.");
      const page = await pageFrom(photo, work);
      put(page, replace);
      count++;
      finished(page).ready.then(({ thumb }) => camera.showLast(thumb), () => {});
      return { count: work.pages.length, more: !replace };
    }, work?.pages.length);
  } catch (error) { return say(error.message, true); }
  if (work && count && (work === began || !began)) checkUnsure(count);
}

addEventListener("dragover", event => { if (event.dataTransfer?.types.includes("Files") && account) { event.preventDefault(); document.documentElement.dataset.dropping = ""; } });
addEventListener("dragleave", event => { if (!event.relatedTarget) delete document.documentElement.dataset.dropping; });
addEventListener("drop", event => {
  delete document.documentElement.dataset.dropping;
  if (!event.dataTransfer?.files.length || !account) return;
  event.preventDefault();
  if (!busy) take([...event.dataTransfer.files]);
});
addEventListener("paste", event => {
  const files = [...event.clipboardData?.files || []];
  if (files.length && account && !busy) { event.preventDefault(); take(files); }
});

// ---- Moving between the start page and a scan ----

function show(next) {
  work = { saved: 0, past: [], future: [], stored: new Set(), kept: true, ...next };
  open = cropping = null;
  homeStatus.replaceChildren();
  byId("home").hidden = true;
  byId("editor").hidden = false;
  document.documentElement.dataset.editing = "";
  title.value = work.title;
  document.title = work.title + " | Scanner";
  if (history.state !== "open") history.pushState("open", "", location.pathname);
  draw();
}
async function leave() {
  if (!work) return;
  const old = work;
  clearTimeout(timer);
  if (old.edits > old.saved && old.pages.length) await keep(old);
  else await keeper.drop(old.key).catch(() => {});
  work = open = cropping = null;
  forget();
  list.replaceChildren();
  stage.replaceChildren();
  byId("save").open = false;
  delete document.documentElement.dataset.editing;
  document.title = "Scanner | CM Apps";
  byId("editor").hidden = true;
  editorStatus.hidden = true;
}
// The Back button closes the page up close first, then the scan.
addEventListener("popstate", async () => {
  if (!work || history.state === "open") return;
  if (open) { closePage(); history.pushState("open", "", location.pathname); return; }
  await leave();
  showHome();
});
let closing = 0;
byId("back").onclick = async () => {
  if (open) return closePage();
  clearTimeout(timer);
  if (work.edits > work.saved && work.pages.length) {
    await keep(work);
    if (!work.kept && Date.now() - closing > 8000) {
      closing = Date.now();
      return say("This isn’t saved, and this browser couldn’t keep it. Save it first, or press ← again to close it anyway.", true);
    }
  }
  history.back();
};

// ---- Changes, undo, and the copy kept in this browser ----

const snapshot = () => work.pages.map(page => ({ ...page }));
function change(task) {
  work.past.push(snapshot());
  if (work.past.length > 100) work.past.shift();
  work.future = [];
  task();
  touched();
  draw();
}
function step(from, to) {
  if (!work?.[from].length || cropping) return;
  work[to].push(snapshot());
  work.pages = work[from].pop();
  if (!work.pages.some(page => page.id === open)) open = null;
  touched();
  draw();
}
byId("undo").onclick = () => step("past", "future");
byId("redo").onclick = () => step("future", "past");
let timer;
function touched() {
  work.edits++;
  clearTimeout(timer);
  timer = setTimeout(() => work && keep(work), 900);
}
async function keep(mine) {
  const { key, driveId, pages, photos, stored } = mine, wanted = [...new Set(pages.map(page => page.photo))], added = wanted.filter(id => !stored.has(id));
  try {
    const first = pages[0] && made.get(recipe(pages[0]))?.page?.thumb;
    if (first) mine.look = first;
    await keeper.keep({ key, account, title: mine.title, stamp: Date.now(), driveId, pages: pages.map(page => ({ ...page })), look: mine.look || null }, added.map(id => [id, photos.get(id)]));
    added.forEach(id => stored.add(id));
    mine.kept = true;
  } catch (error) { console.warn(error); mine.kept = false; }
}
const resume = draft => run("Opening “" + draft.title + "”…", async () => {
  const photos = await keeper.photosOf(draft.key), pages = draft.pages.filter(page => photos.has(page.photo));
  if (!pages.length) { await keeper.drop(draft.key); throw new Error("That scan is no longer kept in this browser."); }
  show({ key: draft.key, title: draft.title, driveId: draft.driveId, look: draft.look, pages, photos, stored: new Set(photos.keys()), edits: 1 });
});
addEventListener("beforeunload", event => { if (work?.pages.length && work.edits > work.saved && !work.kept) event.preventDefault(); });
document.addEventListener("visibilitychange", () => { if (document.hidden && work?.pages.length && work.edits > work.saved) { clearTimeout(timer); keep(work); } });

// ---- The pages ----

const pageOf = id => work.pages.find(page => page.id === id);
function draw() {
  byId("undo").disabled = !work.past.length || Boolean(cropping);
  byId("redo").disabled = !work.future.length || Boolean(cropping);
  byId("save").inert = !work.pages.length || Boolean(cropping);
  list.hidden = Boolean(open);
  single.hidden = !open;
  if (open) drawPage(); else drawPages();
}
// Shows a finished page as soon as it's ready.
function fill(node, page, which) {
  const making = finished(page), spot = make("span", { className: "waiting" }, "Cleaning up…");
  const place = () => { const image = make("img", { src: making[which], alt: "", draggable: false }); spot.replaceWith(image); };
  node.append(spot);
  if (making.page) place(); else making.ready.then(() => { if (spot.isConnected) place(); }, error => { if (spot.isConnected && error.name !== "AbortError") spot.textContent = error.message; });
}
function drawPages() {
  const focused = document.activeElement?.closest?.("#pages li")?.dataset.page;
  list.replaceChildren(...work.pages.map((page, at) => {
    const look = make("span", { className: "sheet" }), item = make("li", {}, make("button", { type: "button", onclick: () => openPage(page.id), ariaLabel: "Page " + (at + 1) + (page.sure ? "" : ", check its edges") },
      look, make("span", { className: "number", textContent: at + 1 })));
    item.dataset.page = page.id;
    fill(look, page, "thumb");
    if (!page.sure) item.append(make("span", { className: "check", textContent: "Check edges", ariaHidden: "true" }));
    item.draggable = true;
    item.ondragstart = event => { event.dataTransfer.setData("text/cm-page", page.id); event.dataTransfer.effectAllowed = "move"; item.classList.add("dragged"); };
    item.ondragend = () => item.classList.remove("dragged");
    const half = event => { const box = item.getBoundingClientRect(); return event.clientX > box.left + box.width / 2 ? "after" : "before"; };
    item.ondragover = event => { if (event.dataTransfer.types.includes("text/cm-page")) { event.preventDefault(); item.dataset.drop = half(event); } };
    item.ondragleave = () => { delete item.dataset.drop; };
    item.ondrop = event => {
      const id = event.dataTransfer.getData("text/cm-page");
      if (!id) return;
      event.preventDefault();
      const side = half(event), from = work.pages.findIndex(one => one.id === id);
      delete item.dataset.drop;
      let to = at + (side === "after" ? 1 : 0);
      if (from < to) to--;
      if (from >= 0 && from !== to) change(() => work.pages.splice(to, 0, ...work.pages.splice(from, 1)));
    };
    return item;
  }), make("li", { className: "more" }, ...(camera.available() ? [make("button", { type: "button", onclick: () => scan() }, icon("camera"), "Scan a page")] : []), make("button", { type: "button", onclick: () => choose() }, icon("photos"), "Add photos")));
  if (focused) list.querySelector('[data-page="' + focused + '"] button')?.focus({ preventScroll: true });
}

// ---- One page up close ----

function openPage(id) { open = id; cropping = null; say(""); draw(); }
function closePage() {
  if (cropping) { cropping = null; draw(); return; }
  const id = open;
  open = null;
  draw();
  const item = list.querySelector('[data-page="' + id + '"] button');
  item?.focus({ preventScroll: true });
  item?.scrollIntoView({ block: "nearest" });
}
const edit = (id, values) => change(() => { work.pages = work.pages.map(page => page.id === id ? { ...page, ...values } : page); });
function drawPage() {
  const page = pageOf(open), at = work.pages.indexOf(page), count = work.pages.length;
  if (cropping) return drawCrop(page);
  const sheet = make("div", { className: "sheet big" });
  stage.replaceChildren(sheet);
  stage.removeAttribute("data-crop");
  fill(sheet, page, "full");
  const go = next => () => { openPage(work.pages[next].id); announce("Page " + (next + 1)); };
  const move = to => () => { change(() => work.pages.splice(to, 0, ...work.pages.splice(at, 1))); announce("Now page " + (to + 1)); };
  const tool = (look, text, onclick) => make("button", { type: "button", className: "tool", onclick }, icon(look), text);
  const focused = document.activeElement?.closest?.("#page-tools button")?.textContent;
  tools.replaceChildren(
    make("div", { className: "turn-pages" }, button("‹", go(at - 1), { disabled: at === 0, ariaLabel: "Previous page" }), make("span", { textContent: "Page " + (at + 1) + " of " + count }), button("›", go(at + 1), { disabled: at === count - 1, ariaLabel: "Next page" })),
    make("div", { className: "looks", role: "group", ariaLabel: "Look" }, ...Object.entries(LOOKS).map(([look, name]) => button(name, () => { if (page.look !== look) edit(page.id, { look }); }, { ariaPressed: String(page.look === look) }))),
    ...(count > 1 && work.pages.some(one => one.look !== page.look) ? [button("Use " + LOOKS[page.look] + " on every page", () => change(() => { work.pages = work.pages.map(one => ({ ...one, look: page.look })); }), { className: "every" })] : []),
    make("div", { className: "tool-row" }, tool("corners", "Edges", () => startCrop(page)), tool("turn", "Turn", () => edit(page.id, { turn: (page.turn + 1) % 4 })),
      tool("retake", "Retake", () => scan(page.id)), tool("trash", "Delete", () => {
        change(() => { work.pages.splice(at, 1); open = work.pages[Math.min(at, work.pages.length - 1)]?.id || null; });
        say(["Deleted page " + (at + 1) + ". ", button("Undo", () => { step("past", "future"); if (pageOf(page.id)) openPage(page.id); }, { className: "link" })]);
      })),
    ...(count > 1 ? [make("div", { className: "tool-row" }, button("Move earlier", move(at - 1), { disabled: at === 0 }), button("Move later", move(at + 1), { disabled: at === count - 1 }))] : []),
    button("All pages", closePage, { className: "primary" }));
  if (focused) [...tools.querySelectorAll("button")].find(one => one.textContent === focused && !one.disabled)?.focus({ preventScroll: true });
}

// ---- Setting the edges ----

const names = ["Top left", "Top right", "Bottom right", "Bottom left"];
function startCrop(page) {
  cropping = { corners: page.corners.map(corner => [...corner]), url: URL.createObjectURL(work.photos.get(page.photo)) };
  say("");
  draw();
}
function drawCrop(page) {
  const mine = cropping, photo = make("img", { src: mine.url, alt: "The photo of this page", draggable: false }), frame = make("div", { className: "crop" }), glass = make("div", { className: "glass", hidden: true });
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"), shape = document.createElementNS("http://www.w3.org/2000/svg", "polygon");
  svg.setAttribute("viewBox", "0 0 1 1");
  svg.setAttribute("preserveAspectRatio", "none");
  svg.append(shape);
  let use;
  const grips = names.map((name, at) => {
    const grip = make("button", { type: "button", className: "grip", ariaLabel: name + " corner. Arrow keys move it." });
    grip.onpointerdown = event => {
      event.preventDefault();
      grip.focus();
      grip.setPointerCapture(event.pointerId);
      const box = frame.getBoundingClientRect(), off = [event.clientX - box.left - mine.corners[at][0] * box.width, event.clientY - box.top - mine.corners[at][1] * box.height];
      grip.onpointermove = next => { set(at, (next.clientX - box.left - off[0]) / box.width, (next.clientY - box.top - off[1]) / box.height); magnify(at); };
      grip.onpointerup = grip.onpointercancel = () => { grip.onpointermove = null; glass.hidden = true; };
      magnify(at);
    };
    grip.onkeydown = event => {
      const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
      if (!by) return;
      event.preventDefault();
      const far = (event.shiftKey ? 10 : 1);
      set(at, mine.corners[at][0] + by[0] * far / frame.clientWidth, mine.corners[at][1] + by[1] * far / frame.clientHeight);
    };
    return grip;
  });
  function set(at, x, y) { mine.corners[at] = [Math.min(1, Math.max(0, x)), Math.min(1, Math.max(0, y))]; place(); }
  // Corners that cross over each other don't make a page.
  const good = () => sensible(mine.corners.map(([x, y]) => [x * photo.naturalWidth, y * photo.naturalHeight]));
  function place() {
    shape.setAttribute("points", mine.corners.map(corner => corner.join()).join(" "));
    grips.forEach((grip, at) => Object.assign(grip.style, { left: mine.corners[at][0] * 100 + "%", top: mine.corners[at][1] * 100 + "%" }));
    use.disabled = photo.naturalWidth > 0 && !good();
    shape.toggleAttribute("data-bad", use.disabled);
  }
  // A finger hides the corner under it, so it is shown bigger at the top.
  function magnify(at) {
    const [x, y] = mine.corners[at], wide = frame.clientWidth * 3, high = frame.clientHeight * 3;
    glass.hidden = false;
    glass.classList.toggle("right", x < .5);
    Object.assign(glass.style, { backgroundImage: 'url("' + mine.url + '")', backgroundSize: wide + "px " + high + "px", backgroundPosition: 60 - x * wide + "px " + (60 - y * high) + "px" });
  }
  const end = () => { URL.revokeObjectURL(mine.url); cropping = null; };
  use = button("Use these edges", () => { const { corners } = mine; end(); edit(page.id, { corners, sure: true }); }, { className: "primary" });
  photo.onload = () => { fit(); place(); };
  function fit() {
    if (!photo.naturalWidth || !frame.isConnected) return;
    const room = [stage.clientWidth - 40, stage.clientHeight - 40], scale = Math.min(room[0] / photo.naturalWidth, room[1] / photo.naturalHeight);
    Object.assign(frame.style, { width: photo.naturalWidth * scale + "px", height: photo.naturalHeight * scale + "px" });
  }
  mine.fit = fit;
  frame.append(photo, svg, ...grips);
  stage.replaceChildren(frame, glass);
  stage.dataset.crop = "";
  tools.replaceChildren(
    make("p", { className: "hint", textContent: "Drag the four corners onto the corners of the paper." }),
    make("div", { className: "tool-row" }, button("Find them again", async () => {
      const found = await run("Finding the page…", async () => { const result = await threads.ask("find", { picture: await engine.readPhoto(work.photos.get(page.photo)) }); if (!result) throw new Error("The edges of the paper aren’t clear in this photo. Drag the corners instead."); mine.corners = result.corners; });
      if (found && cropping === mine) place();
    }), button("Whole photo", () => { mine.corners = WHOLE.map(corner => [...corner]); place(); })),
    make("div", { className: "tool-row" }, button("Cancel", () => { end(); draw(); }), use));
  place();
}
new ResizeObserver(() => cropping?.fit?.()).observe(stage);

// ---- Saving ----

const closeSave = () => { byId("save").open = false; };
const fileName = () => (work.title.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\.pdf$/i, "").replace(/\s+/g, " ").trim() || "Scan") + ".pdf";
let built = null;
async function build() {
  const small = byId("size").value === "small", paper = byId("paper").value, mine = work, name = JSON.stringify([mine.key, mine.title, small, paper, mine.pages.map(recipe)]);
  if (built?.name === name) return built.file;
  const pages = [];
  for (const [at, page] of mine.pages.entries()) {
    if (mine.pages.length > 1) say("Making page " + (at + 1) + " of " + mine.pages.length + "…");
    const { page: done } = await finished(page).ready;
    // Black and white is already small.
    const used = small && !done.bits ? await inLine(async () => engine.finish(threads, await engine.readPhoto(mine.photos.get(page.photo)), page, true)) : done;
    pages.push({ blob: used.jpeg || used.blob, bits: used.bits, width: used.width, height: used.height, size: sizeFor(done.shape) });
  }
  const file = new File([await writePdf(pages, { title: mine.title, paper })], fileName(), { type: "application/pdf" });
  built = { name, file };
  return file;
}
const sizeText = size => size < 1e6 ? Math.max(1, Math.round(size / 1000)) + " KB" : (size / 1e6).toFixed(1) + " MB";
function markSaved(mine, edits) { mine.saved = edits; if (mine.edits === edits) { clearTimeout(timer); mine.stored.clear(); keeper.drop(mine.key).catch(() => {}); } }
byId("download").onclick = () => {
  closeSave();
  const mine = work, { edits } = mine;
  run("Making your PDF…", async () => {
    const file = await build(), link = make("a", { href: URL.createObjectURL(file), download: file.name });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    markSaved(mine, edits);
    return "Downloaded “" + file.name + "”, " + sizeText(file.size) + ".";
  });
};
const driveLink = (id, text) => make("a", { href: "https://drive.google.com/file/d/" + encodeURIComponent(id) + "/view", target: "_blank", rel: "noopener", textContent: text });
byId("save-drive").onclick = () => {
  closeSave();
  const mine = work, { edits } = mine;
  run("Saving to Google Drive…", async () => {
    // Asked for first, because browsers only allow Google's window right after a click.
    if (!await connection.resume()) await connection.connect();
    const file = await build();
    say("Saving to Google Drive…");
    const done = await drive.save(mine.driveId, file.name, file);
    mine.driveId = done.id;
    markSaved(mine, edits);
    return ["Saved “" + done.name + "” to Google Drive. ", driveLink(done.id, "Open it there")];
  });
};
byId("share").onclick = () => {
  closeSave();
  const mine = work, { edits } = mine;
  run("Making your PDF…", async () => {
    const file = await build();
    try { await navigator.share({ files: [file], title: mine.title }); }
    catch (error) {
      // Phones only allow sharing right after a tap, and a long scan takes a moment to make.
      if (error.name === "NotAllowedError") return "Your PDF is ready. Open Save and tap Share again.";
      throw error;
    }
    markSaved(mine, edits);
  });
};
byId("share").hidden = !navigator.canShare?.({ files: [new File([""], "scan.pdf", { type: "application/pdf" })] });
byId("save").ontoggle = () => { if (work) byId("save-note").textContent = plural(work.pages.length, "page") + (work.driveId ? ". Google Drive’s copy is updated." : ""); };
cmLayout.follow("paper", value => { byId("paper").value = value; }, { opening: true });

title.oninput = () => { work.title = title.value.trim() || "Scan"; document.title = work.title + " | Scanner"; touched(); };
title.onblur = () => { if (work) title.value = work.title; };
title.onkeydown = event => { if (event.key === "Enter") title.blur(); };
document.addEventListener("pointerdown", event => { if (!event.target.closest?.("#save")) closeSave(); });
byId("save").onkeydown = event => { if (event.key === "Escape") { event.stopPropagation(); closeSave(); byId("save").firstElementChild.focus(); } };
document.addEventListener("keydown", event => {
  if (!work || busy || document.querySelector("dialog[open]")) return;
  const letter = event.key.toLowerCase(), typing = event.target.matches?.("input, textarea, select");
  if ((event.ctrlKey || event.metaKey) && !event.altKey) {
    if (letter === "s" && work.pages.length && !cropping) { event.preventDefault(); byId("save").open = true; byId("save-drive").focus(); }
    else if (!typing && (letter === "z" || letter === "y")) { event.preventDefault(); (letter === "y" || event.shiftKey ? byId("redo") : byId("undo")).click(); }
    return;
  }
  if (typing || event.altKey || !open) return;
  if (event.key === "Escape") closePage();
  else if (!cropping && (event.key === "ArrowLeft" || event.key === "ArrowRight")) { const next = work.pages[work.pages.findIndex(page => page.id === open) + (event.key === "ArrowLeft" ? -1 : 1)]; if (next) { event.preventDefault(); openPage(next.id); } }
});

// ---- The start page ----

for (const [look, name, about, go] of [["camera", "Scan with the camera", "One page after another", () => scan()], ["photos", "Choose photos", "Photos of paper you already have", () => choose()]]) {
  byId("starts").append(make("button", { type: "button", onclick: go }, icon(look, "start-icon"), make("strong", { textContent: name }), make("small", { textContent: about })));
}
const day = stamp => new Date(stamp).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric" });
let looks = [];
async function showHome() {
  byId("home").hidden = false;
  const unfinished = await keeper.kept(account).catch(() => []);
  const fillList = () => {
    if (work) return;
    looks.forEach(url => URL.revokeObjectURL(url));
    looks = [];
    const row = (name, about, go, ...more) => make("li", {}, make("button", { type: "button", className: "file", onclick: go }, make("strong", { textContent: name }), make("small", { textContent: about })), ...more);
    byId("files").replaceChildren(
      ...unfinished.map(draft => {
        const item = row(draft.title, plural(draft.pages.length, "page") + ", not saved yet. Kept in this browser until " + day(draft.stamp + keeper.DAYS * 86400000), () => resume(draft),
          button("Discard", async () => { await keeper.drop(draft.key).catch(() => {}); showHome(); }, { ariaLabel: "Discard " + draft.title }));
        if (draft.look) { const url = URL.createObjectURL(draft.look); looks.push(url); item.prepend(make("img", { src: url, alt: "" })); }
        return item;
      }),
      ...saved.map(file => make("li", {}, make("a", { className: "file", href: "https://drive.google.com/file/d/" + encodeURIComponent(file.id) + "/view", target: "_blank", rel: "noopener" }, make("strong", { textContent: file.name.replace(/\.pdf$/i, "") }), make("small", { textContent: "In Google Drive, " + day(file.modifiedTime) })))));
    byId("saved-scans").hidden = !byId("files").children.length;
  };
  fillList();
  try {
    if (!await connection.resume()) return;
    saved = await drive.list();
    fillList();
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
    if (sessionStorage.getItem("cm-apps.skip-shared-signin")) keeper.clear().catch(() => {});
    status.append("Scanner is invite-only. ", make("a", { href: "https://login.charlesmaus.com/#invite-request-card", textContent: "Request access on the CM Apps homepage." }));
    return;
  }
  account = session.email.toLowerCase();
  byId("sign-out").hidden = false;
  return showHome();
}).catch(error => {
  status.textContent = error.message;
  byId("sign-in").hidden = false;
});
