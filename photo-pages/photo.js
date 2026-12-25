// The start page, the editor and saving.
import * as connection from "./google-drive.js";
import * as keeper from "./keep.js";
import { photoDrive, thumbnails, titleOf } from "./photo-drive.js";
import { findSubject, forget } from "./cutout.js";
import * as picture from "./picture.js";

const byId = id => document.getElementById(id);
const status = byId("status"), homeStatus = byId("home-status"), editorStatus = byId("editor-status"), title = byId("title");
const stage = byId("stage"), view = byId("view"), cropBox = byId("crop-box"), textFrame = byId("text-box"), panel = byId("panel");
const drive = photoDrive(connection), previews = thumbnails(drive.read);
let account = "", driveFiles = [], work = null, busy = false;
const uid = () => crypto.randomUUID();
const make = (tag, values = {}, ...inside) => { const node = Object.assign(document.createElement(tag), values); node.append(...inside); return node; };
const button = (text, run, values) => make("button", { type: "button", textContent: text, onclick: run, ...values });
function icon(look, className = "icon") {
  const node = make("span", { className });
  node.setAttribute("aria-hidden", "true");
  node.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="' + look + '"/></svg>';
  return node;
}

function say(text, bad) {
  const spot = work ? editorStatus : homeStatus;
  spot.replaceChildren(...[text].flat());
  spot.hidden = !text;
  spot.toggleAttribute("data-bad", Boolean(bad));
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
    if (error.name === "AbortError") say("");
    else { console.warn(error); say(error?.message || String(error), true); }
  } finally {
    busy = false;
    document.documentElement.toggleAttribute("data-busy", false);
  }
}

// ---- Opening ----

const bare = name => titleOf({ name }).replace(/\.[a-z0-9]{2,4}$/i, "").slice(0, 110) || "Photo";
async function decode(file) {
  // Drawing the photo again also turns it the right way up and leaves out where it was taken.
  let source = await createImageBitmap(file).catch(() => null);
  if (!source) {
    const url = URL.createObjectURL(file);
    try { source = make("img", { src: url }); await source.decode(); }
    catch { throw new Error(/hei[cf]/i.test(file.type + file.name) ? "This browser can’t open HEIC photos. Open it in Safari, or save it as a JPEG first." : "“" + file.name + "” can’t be opened. Choose a JPEG, PNG or WebP photo."); }
    finally { URL.revokeObjectURL(url); }
  }
  const real = { width: source.width || 1000, height: source.height || 1000 }, size = picture.inside(real, picture.longest());
  const full = picture.canvasOf(size.width, size.height), context = full.getContext("2d");
  context.imageSmoothingQuality = "high";
  context.drawImage(source, 0, 0, size.width, size.height);
  source.close?.();
  return { full, reduced: size.width < real.width };
}
function smaller(canvas, longest) {
  const { width, height } = picture.inside(canvas, longest);
  if (width === canvas.width) return canvas;
  const small = picture.canvasOf(width, height), context = small.getContext("2d");
  context.imageSmoothingQuality = "high";
  context.drawImage(canvas, 0, 0, width, height);
  return small;
}
byId("chooser").onchange = event => {
  const [file] = event.target.files;
  event.target.value = "";
  if (file) take([file]);
};
function take(files) {
  const file = files.find(one => one.type.startsWith("image/") || /\.(jpe?g|png|webp|gif|avif|bmp|hei[cf]|svg)$/i.test(one.name));
  if (!file) return say("Choose a photo. Other kinds of files can’t be opened here.", true);
  if (work) return say("Close this photo before opening another one.");
  return start(file);
}
const start = (file, more = {}) => run("Opening “" + file.name + "”…", async () => {
  const { full, reduced } = await decode(file);
  show({ key: uid(), title: bare(file.name), file, full, edit: picture.fresh(full), edits: 0, ...more });
  return reduced && "This photo is very large, so it was opened at " + full.width + " × " + full.height + ".";
});
async function openSaved(id) {
  const draft = drafts.find(one => one.driveId === id);
  if (draft) return resume(draft);
  let file;
  await run("Getting it from Google Drive…", async () => { file = await drive.read(id); });
  if (file) await start(file);
}
async function fromDrive() {
  let id = null;
  if (await run("Choose a photo in the Google Drive window.", async () => { id = await connection.pick("photo"); }) && id) return openSaved(id);
}
addEventListener("dragover", event => { if (event.dataTransfer?.types.includes("Files") && account && !work) { event.preventDefault(); document.documentElement.dataset.dropping = ""; } });
addEventListener("dragleave", event => { if (!event.relatedTarget) delete document.documentElement.dataset.dropping; });
addEventListener("drop", event => {
  delete document.documentElement.dataset.dropping;
  if (!event.dataTransfer?.files.length || !account) return;
  event.preventDefault();
  take([...event.dataTransfer.files]);
});
addEventListener("paste", event => {
  const files = [...event.clipboardData?.files || []];
  if (files.length && account && !work) { event.preventDefault(); take(files); }
});

// ---- Moving between the start page and a photo ----

function show(next) {
  const small = smaller(next.full, 1600);
  work = { saved: 0, past: [], future: [], stored: false, kept: true, shape: null, small, memory: {}, original: {}, clear: picture.seeThrough(small), ...next };
  picked = null;
  brush.kind = null;
  homeStatus.replaceChildren();
  byId("home").hidden = true;
  byId("editor").hidden = false;
  document.documentElement.dataset.editing = "";
  title.value = work.title;
  document.title = work.title + " | Photo editor";
  if (history.state !== "open") history.pushState("open", "", location.pathname);
  lookPictures = null;
  open(tab);
  showUndo();
  if (work.edit.texts.length) loadFont();
}
async function leave() {
  if (!work) return;
  const old = work;
  clearTimeout(timer);
  if (old.edits) await keep(old);
  else await keeper.drop(old.key).catch(() => {});
  work = null;
  forget();
  panel.replaceChildren();
  byId("save").open = false;
  delete document.documentElement.dataset.editing;
  document.title = "Photo editor | CM Apps";
  byId("editor").hidden = true;
  editorStatus.hidden = true;
}
addEventListener("popstate", async () => { if (history.state !== "open" && work) { cutting?.abort(); await leave(); showHome(); } });
let closing = 0;
byId("back").onclick = async () => {
  clearTimeout(timer);
  if (work.edits > work.saved) {
    await keep(work);
    if (!work.kept && Date.now() - closing > 8000) {
      closing = Date.now();
      return say("This isn’t saved, and this browser couldn’t keep it. Save it first, or press ← again to close it anyway.", true);
    }
  }
  history.back();
};

// ---- Changes, undo, and the copy kept in this browser ----

const copy = edit => ({ ...edit, crop: { ...edit.crop }, adjust: { ...edit.adjust }, background: { ...edit.background }, texts: edit.texts.map(text => ({ ...text })) });
let merging = null;
// Changes with the same `name` in a row, such as moving one slider, are undone together.
function change(task, name = null) {
  if (!name || merging !== name) {
    work.past.push(copy(work.edit));
    // Masks are large, so fewer steps are kept once there are many of them.
    if (work.past.length > 100 || new Set(work.past.map(edit => edit.mask)).size > 25) work.past.shift();
    if (!busy) say("");
  }
  merging = name;
  work.future = [];
  task(work.edit);
  touched();
  redraw();
}
const settle = () => { merging = null; };
function step(from, to) {
  if (!work?.[from].length) return;
  settle();
  work[to].push(copy(work.edit));
  work.edit = work[from].pop();
  work.wish = lookPictures = null;
  if (!work.edit.texts.some(text => text.id === picked)) picked = null;
  touched();
  drawPanel();
  redraw();
}
// Takes back a drag that a second finger turned into a zoom.
function takeBack() { step("past", "future"); work.future.pop(); showUndo(); }
byId("undo").onclick = () => step("past", "future");
byId("redo").onclick = () => step("future", "past");
function showUndo() { byId("undo").disabled = !work.past.length; byId("redo").disabled = !work.future.length; }

let timer, lookPictures = null;
function touched() {
  work.edits++;
  showUndo();
  clearTimeout(timer);
  timer = setTimeout(() => work && keep(work), 900);
}
async function keep(mine) {
  const { key, driveId, full, edit, edits, saved } = mine;
  try {
    const size = Math.max(edit.crop.width, edit.crop.height), look = picture.finish(smaller(mine.small, 480), full, edit, { most: Math.min(size, 320) });
    await keeper.keep({ key, account, title: mine.title, stamp: Date.now(), driveId, saved: edits <= saved, edit: copy(edit), look: look.toDataURL("image/png") }, mine.stored ? null : mine.file);
    mine.stored = mine.kept = true;
  } catch (error) { console.warn(error); mine.kept = false; }
}
const resume = draft => run("Opening “" + draft.title + "”…", async () => {
  const file = await keeper.photoOf(draft.key);
  if (!file) { await keeper.drop(draft.key); throw new Error("That photo is no longer kept in this browser."); }
  const { full } = await decode(file);
  show({ key: draft.key, title: draft.title, driveId: draft.driveId, file, full, edit: draft.edit, edits: 1, saved: draft.saved ? 1 : 0, stored: true });
});
addEventListener("beforeunload", event => { if (work && work.edits > work.saved && !work.kept) event.preventDefault(); });
document.addEventListener("visibilitychange", () => { if (document.hidden && work && work.edits > work.saved) { clearTimeout(timer); keep(work); } });

// ---- The view ----

// `scale` is screen pixels for each photo pixel. `left` and `top` are where the photo's corner is on the stage.
let tab = "crop", zoom = 1, middle = null, scale = 1, left = 0, top = 0, comparing = false;
const cropping = () => tab === "crop" && !comparing;
function area() {
  if (!cropping()) return work.edit.crop;
  // While cropping, all of the straightened photo shows.
  const { width, height } = picture.frame(work.full, work.edit), turn = Math.abs(work.edit.angle) * Math.PI / 180, wide = width * Math.cos(turn) + height * Math.sin(turn), high = width * Math.sin(turn) + height * Math.cos(turn);
  return { x: (width - wide) / 2, y: (height - high) / 2, width: wide, height: high };
}
function place() {
  const { x, y, width, height } = area(), wide = stage.clientWidth, high = stage.clientHeight, edge = cropping() ? 26 : 12;
  scale = Math.min((wide - edge * 2) / width, (high - edge * 2) / height, 3) * zoom;
  const clamp = (value, size, room) => size * scale <= room - edge * 2 ? .5 : Math.min(1 - (room / 2 - edge) / (size * scale), Math.max((room / 2 - edge) / (size * scale), value));
  middle ||= { x: .5, y: .5 };
  middle = { x: clamp(middle.x, width, wide), y: clamp(middle.y, height, high) };
  left = wide / 2 - (x + width * middle.x) * scale;
  top = high / 2 - (y + height * middle.y) * scale;
}
const toPhoto = event => { const box = stage.getBoundingClientRect(); return { x: (event.clientX - box.left - left) / scale, y: (event.clientY - box.top - top) / scale }; };
function zoomTo(next, at = { x: stage.clientWidth / 2, y: stage.clientHeight / 2 }) {
  const { x, y, width, height } = area(), spot = { x: (at.x - left) / scale, y: (at.y - top) / scale }, before = zoom;
  zoom = Math.min(8, Math.max(1, next));
  const now = scale * zoom / before;
  middle = { x: (spot.x + (stage.clientWidth / 2 - at.x) / now - x) / width, y: (spot.y + (stage.clientHeight / 2 - at.y) / now - y) / height };
  redraw();
}
function panBy(across, down) {
  const { width, height } = area();
  middle = { x: middle.x - across / scale / width, y: middle.y - down / scale / height };
  redraw();
}
byId("zoom-in").onclick = () => zoomTo(zoom * 1.5);
byId("zoom-out").onclick = () => zoomTo(zoom / 1.5);
byId("zoom-fit").onclick = () => zoomTo(1);
stage.addEventListener("wheel", event => {
  if (!work) return;
  event.preventDefault();
  if (event.ctrlKey || event.metaKey || !event.deltaX && Math.abs(event.deltaY) >= 50) { const box = stage.getBoundingClientRect(); zoomTo(zoom * Math.exp(-event.deltaY * (event.deltaMode ? .05 : .0025)), { x: event.clientX - box.left, y: event.clientY - box.top }); }
  else panBy(-event.deltaX, -event.deltaY);
}, { passive: false });
new ResizeObserver(() => work && redraw()).observe(stage);

let waiting = 0;
const redraw = () => { waiting ||= requestAnimationFrame(() => { waiting = 0; if (work) draw(); }); };
let squares;
function draw() {
  const sharp = Math.min(3, devicePixelRatio || 1), wide = Math.round(stage.clientWidth * sharp), high = Math.round(stage.clientHeight * sharp);
  if (!wide || !high) return;
  place();
  if (view.width !== wide || view.height !== high) Object.assign(view, { width: wide, height: high });
  const context = view.getContext("2d"), { full, small, memory } = work, { crop, angle } = work.edit;
  const edit = comparing ? { ...work.edit, look: "none", adjust: {}, mask: null, background: { kind: "none" }, texts: [] } : work.edit;
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.clearRect(0, 0, wide, high);
  context.save();
  context.beginPath();
  context.setTransform(scale * sharp, 0, 0, scale * sharp, left * sharp, top * sharp);
  if (cropping()) {
    const { width, height } = picture.frame(full, edit), shape = new Path2D(), outline = new Path2D();
    shape.rect(-width / 2, -height / 2, width, height);
    outline.addPath(shape, new DOMMatrix().translate(width / 2, height / 2).rotate(angle));
    context.clip(outline);
  } else { context.rect(crop.x, crop.y, crop.width, crop.height); context.clip(); }
  if (edit.mask || brush.live || work.clear) {
    if (!squares) {
      const tile = picture.canvasOf(20, 20), inner = tile.getContext("2d");
      inner.fillStyle = "#fff"; inner.fillRect(0, 0, 20, 20);
      inner.fillStyle = "#d9dfda"; inner.fillRect(0, 0, 10, 10); inner.fillRect(10, 10, 10, 10);
      squares = context.createPattern(tile, "repeat");
    }
    context.save();
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.fillStyle = squares;
    context.fillRect(0, 0, wide, high);
    context.restore();
  }
  try { picture.drawPhoto(context, small, full, edit, comparing ? work.original : memory, comparing ? {} : { brushed: brush.live, ghost: tab === "background" && brush.kind === "restore" }); }
  catch (error) { say(error.message, true); }
  for (const text of edit.texts) picture.drawText(context, text);
  context.restore();
  if (cropping()) {
    context.setTransform(scale * sharp, 0, 0, scale * sharp, left * sharp, top * sharp);
    context.fillStyle = getComputedStyle(stage).backgroundColor;
    context.globalAlpha = .68;
    context.beginPath();
    context.rect(-1e5, -1e5, 3e5, 3e5);
    context.rect(crop.x, crop.y, crop.width, crop.height);
    context.fill("evenodd");
    context.globalAlpha = 1;
  }
  if (tab === "background" && brush.kind && brush.at && !comparing) {
    context.setTransform(sharp, 0, 0, sharp, 0, 0);
    for (const [color, line] of [["#000a", 3], ["#fff", 1.5]]) { context.beginPath(); context.arc(brush.at.x, brush.at.y, brush.size / 2, 0, Math.PI * 2); context.strokeStyle = color; context.lineWidth = line; context.stroke(); }
  }
  showBoxes();
  byId("zoom-out").disabled = byId("zoom-fit").disabled = zoom <= 1.001;
  byId("zoom-in").disabled = zoom >= 7.99;
}
function showBoxes() {
  const { crop, texts } = work.edit, text = tab === "text" && !comparing && texts.find(one => one.id === picked);
  cropBox.hidden = !cropping();
  if (cropping()) Object.assign(cropBox.style, { left: left + crop.x * scale + "px", top: top + crop.y * scale + "px", width: crop.width * scale + "px", height: crop.height * scale + "px" });
  textFrame.hidden = !text;
  if (text) {
    const { width, height } = picture.textBox(text);
    Object.assign(textFrame.style, { left: left + (text.x - width / 2) * scale + "px", top: top + (text.y - height / 2) * scale + "px", width: width * scale + "px", height: height * scale + "px", transform: "rotate(" + text.angle + "deg)" });
    textFrame.ariaLabel = "Text: " + (text.text || "empty") + ". Arrow keys move it.";
  }
}

const before = byId("before"), compare = on => { if (comparing !== on && work) { comparing = on; before.ariaPressed = String(on); redraw(); } };
before.onpointerdown = event => { before.setPointerCapture(event.pointerId); compare(true); };
before.onpointerup = before.onpointercancel = before.onblur = () => compare(false);
before.onkeydown = event => { if ([" ", "Enter"].includes(event.key)) { event.preventDefault(); compare(true); } };
before.onkeyup = () => compare(false);
before.oncontextmenu = event => event.preventDefault();

// ---- Touching the photo ----

const fingers = new Map();
let gesture = null, pinch = null;
// Follows one pointer until it is lifted. `move` gets how far it went in photo pixels.
function follow(event, move, done = () => {}) {
  const from = toPhoto(event);
  gesture = { id: event.pointerId, move: next => { const now = toPhoto(next); move(now.x - from.x, now.y - from.y, next); }, done };
}
stage.addEventListener("pointerdown", event => {
  if (!work || busy || event.button || event.target.closest(".view-tools, #editor-status")) return;
  fingers.set(event.pointerId, event);
  stage.setPointerCapture(event.pointerId);
  if (fingers.size === 2) {
    gesture?.done(false);
    gesture = null;
    const [a, b] = [...fingers.values()];
    pinch = { apart: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 };
    return;
  }
  if (fingers.size > 2) return;
  // Clicking the photo shouldn't take the keyboard away from the page's shortcuts.
  if (!event.target.closest("[tabindex], button")) document.activeElement?.blur();
  if (cropping()) return touchCrop(event);
  if (tab === "background" && brush.kind) return touchBrush(event);
  touchText(event);
});
stage.addEventListener("pointermove", event => {
  if (!work) return;
  if (tab === "background" && brush.kind) { const box = stage.getBoundingClientRect(); brush.at = { x: event.clientX - box.left, y: event.clientY - box.top }; redraw(); }
  if (!fingers.has(event.pointerId)) return;
  fingers.set(event.pointerId, event);
  if (pinch && fingers.size === 2) {
    const [a, b] = [...fingers.values()], apart = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), x = (a.clientX + b.clientX) / 2, y = (a.clientY + b.clientY) / 2, box = stage.getBoundingClientRect();
    panBy(x - pinch.x, y - pinch.y);
    place();
    zoomTo(zoom * apart / Math.max(1, pinch.apart), { x: x - box.left, y: y - box.top });
    place();
    pinch = { apart, x, y };
  } else if (gesture?.id === event.pointerId) for (const each of event.getCoalescedEvents?.().length ? event.getCoalescedEvents() : [event]) gesture.move(each);
});
function lifted(event) {
  if (!fingers.delete(event.pointerId)) return;
  if (fingers.size < 2) pinch = null;
  if (gesture?.id === event.pointerId) { const { done } = gesture; gesture = null; done(event.type === "pointerup"); }
  if (event.pointerType !== "mouse") { brush.at = null; redraw(); }
}
stage.addEventListener("pointerup", lifted);
stage.addEventListener("pointercancel", lifted);
stage.addEventListener("pointerleave", () => { if (!fingers.size) { brush.at = null; redraw(); } });
const pan = event => {
  let last = { x: event.clientX, y: event.clientY };
  follow(event, (across, down, next) => { panBy(next.clientX - last.x, next.clientY - last.y); place(); last = { x: next.clientX, y: next.clientY }; });
};

// ---- Cropping ----

const sides = { nw: "top left corner", n: "top side", ne: "top right corner", e: "right side", se: "bottom right corner", s: "bottom side", sw: "bottom left corner", w: "left side" };
for (const [side, name] of Object.entries(sides)) {
  const handle = button("", null, { className: "grip " + side, ariaLabel: "Move the " + name + " with the arrow keys", title: "" });
  handle.dataset.side = side;
  handle.onkeydown = event => {
    const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (!by) return;
    event.preventDefault();
    const far = Math.max(1, Math.max(work.edit.crop.width, work.edit.crop.height) / 100) * (event.shiftKey ? 5 : 1), from = { ...work.edit.crop };
    change(edit => { edit.crop = resized(from, side, by[0] * far, by[1] * far); }, "crop " + side);
    cropDone();
  };
  cropBox.append(handle);
}
cropBox.append(make("i"));
function resized(from, side, across, down) {
  const least = Math.min(24 / scale, from.width, from.height), east = side.includes("e"), west = side.includes("w"), south = side.includes("s"), north = side.includes("n"), { shape } = work;
  let width = Math.max(least, from.width + (east ? across : west ? -across : 0)), height = Math.max(least, from.height + (south ? down : north ? -down : 0));
  if (shape) {
    // Follow whichever way the pointer went further.
    if (side.length === 1 ? east || west : width / from.width > height / from.height) height = width / shape; else width = height * shape;
  }
  const x = west ? from.x + from.width - width : east || !shape ? from.x : from.x + (from.width - width) / 2, y = north ? from.y + from.height - height : south || !shape ? from.y : from.y + (from.height - height) / 2;
  return picture.reachCrop(work.full, work.edit, from, { x, y, width, height }, Boolean(shape));
}
function touchCrop(event) {
  const from = { ...work.edit.crop }, side = event.target.closest(".grip")?.dataset.side, at = toPhoto(event);
  const inside = at.x > from.x && at.x < from.x + from.width && at.y > from.y && at.y < from.y + from.height;
  if (!side && !inside) return zoom > 1 && pan(event);
  let moved = false;
  settle();
  follow(event, (across, down) => {
    if (!moved && Math.hypot(across, down) * scale < 3) return;
    moved = true;
    change(edit => { edit.crop = side ? resized(from, side, across, down) : picture.reachCrop(work.full, edit, from, { ...from, x: from.x + across, y: from.y + down }); }, "crop drag");
  }, good => { if (moved) { if (good) cropDone(); else takeBack(); settle(); } });
}
// The crop as the person last set it, which straightening shrinks only as much as it has to.
function cropDone() { work.wish = null; showSize(); }
function showSize() { const spot = byId("crop-size"); if (spot) spot.textContent = Math.round(work.edit.crop.width) + " × " + Math.round(work.edit.crop.height) + " pixels"; }
const shapes = { free: ["Free", () => null], original: ["Original", () => { const { width, height } = picture.frame(work.full, work.edit); return width / height; }], square: ["Square", () => 1], "4:3": ["4:3", () => 4 / 3], "3:2": ["3:2", () => 3 / 2], "5:4": ["5:4", () => 5 / 4], "16:9": ["16:9", () => 16 / 9] };
function setShape(name, tall = work.tall) {
  settle();
  work.shapeName = name;
  work.tall = tall;
  let shape = shapes[name][1]();
  if (shape && name.includes(":") && tall) shape = 1 / shape;
  work.shape = shape;
  if (shape) { change(edit => { edit.crop = picture.shapeCrop(work.full, edit, shape); }); cropDone(); }
  drawPanel();
  redraw();
}
function wholeEdit(task) {
  settle();
  change(edit => {
    task(edit);
    if (work.shape) { work.shape = edit.crop.width / edit.crop.height; work.tall = work.shape < 1; }
  });
  cropDone();
  zoom = 1;
  drawPanel();
}

// ---- Panels ----

const group = (name, ...inside) => make("section", { className: "group" }, ...name ? [make("h3", { textContent: name })] : [], ...inside);
const row = (...inside) => make("div", { className: "row" }, ...inside);
const chip = (text, on, act, values) => { const node = button(text, act, { className: "chip", ...values }); node.ariaPressed = String(Boolean(on)); return node; };
const tool = (text, look, act, values) => { const node = button("", act, { className: "tool", ...values }); node.append(icon(look), make("span", { textContent: text })); return node; };
function slider(name, value, { min = -100, max = 100, step = 1, unit = "" }, act) {
  const number = make("output", { textContent: value + unit }), range = make("input", { type: "range", min, max, step, value });
  range.oninput = () => { number.textContent = Number(range.value) + unit; act(Number(range.value)); };
  range.onchange = settle;
  return make("label", { className: "slider" }, make("span", { textContent: name }), number, range);
}
const swatches = ["#ffffff", "#000000", "#d3312a", "#f28c28", "#f7d038", "#3f9b4f", "#2f7fd1", "#7a4fb5", "#e66fa6"];
const colorNames = ["White", "Black", "Red", "Orange", "Yellow", "Green", "Blue", "Purple", "Pink"];
function colors(value, act) {
  const any = make("input", { type: "color", value, ariaLabel: "Another color", title: "Another color" }), list = make("div", { className: "swatches" });
  const mark = now => list.querySelectorAll("button").forEach((node, at) => { node.ariaPressed = String(swatches[at] === now); });
  list.append(...swatches.map((color, at) => { const node = button("", () => { settle(); any.value = color; mark(color); act(color); settle(); }, { ariaLabel: colorNames[at], title: colorNames[at] }); node.style.setProperty("--swatch", color); return node; }), any);
  any.oninput = () => { mark(any.value); act(any.value); };
  any.onchange = settle;
  mark(value);
  return list;
}

function lookList() {
  if (!lookPictures) {
    const { full, small } = work, tiny = smaller(small, 220), all = picture.frame(full, work.edit), side = Math.min(all.width, all.height);
    lookPictures = Object.keys(picture.looks).map(look => {
      const plain = { ...picture.fresh(full), turn: work.edit.turn, flip: work.edit.flip, look, crop: { x: (all.width - side) / 2, y: (all.height - side) / 2, width: side, height: side } };
      return picture.finish(tiny, full, plain, { most: 132 });
    });
  }
  return make("div", { className: "looks", role: "group", ariaLabel: "Looks" }, ...Object.entries(picture.looks).map(([look, [name]], at) => {
    const node = chip("", work.edit.look === look, () => { settle(); if (work.edit.look !== look) change(edit => { edit.look = look; }); drawPanel(); });
    node.append(lookPictures[at], make("span", { textContent: name }));
    return node;
  }));
}

const tabs = {
  crop: ["Crop", "M6 2v16h16M2 6h16v16", () => {
    const { edit, full } = work, chosen = work.shapeName || "free", turn = times => wholeEdit(now => { for (let time = 0; time < times; time++) picture.turnRight(full, now); lookPictures = null; });
    return [
      group("Shape", make("div", { className: "chips", role: "group", ariaLabel: "Shape" }, ...Object.entries(shapes).map(([name, [text]]) => chip(text, chosen === name, () => setShape(name)))),
        ...chosen.includes(":") ? [row(chip("Wide", !work.tall, () => setShape(chosen, false)), chip("Tall", work.tall, () => setShape(chosen, true)))] : []),
      group("Straighten", slider("Tilt", edit.angle, { min: -45, max: 45, step: .5, unit: "°" }, angle => { change(now => { work.wish ||= { ...now.crop }; now.angle = angle; now.crop = picture.fitCrop(full, now, work.wish); }, "angle"); showSize(); })),
      group("Turn", make("div", { className: "tools" }, tool("Left", "M4 4v6h6M4.5 10a8 8 0 1 1-1 6", () => turn(3), { title: "Turn left" }), tool("Right", "M20 4v6h-6M19.500 10a8 8 0 1 0 1 6", () => turn(1), { title: "Turn right" }),
        tool("Flip", "M12 3v18M8 7l-5 10h5zM16 7l5 10h-5z", () => wholeEdit(now => { picture.flipOver(full, now); lookPictures = null; }), { title: "Flip left to right" }))),
      group("", row(make("small", { id: "crop-size" }), button("Reset", () => { work.shapeName = "free"; work.shape = null; wholeEdit(now => {
        const back = picture.fresh(full), was = picture.placing(full, now).inverse();
        // Words stay on the same part of the photo.
        Object.assign(now, { turn: 0, flip: false, angle: 0, crop: back.crop, texts: now.texts.map(text => { const { x, y } = was.transformPoint(text); return { ...text, x, y }; }) });
        lookPictures = null;
      }); }, { className: "small" })))
    ];
  }],
  adjust: ["Adjust", "M4 7h10M18 7h2M4 17h2M10 17h10M16 4.500v5M8 14.500v5", () => [
    group("Looks", lookList()),
    group("Light and color", ...Object.entries(picture.sliders).map(([name, text]) => slider(text, work.edit.adjust[name] || 0, {}, value => change(edit => { edit.adjust[name] = value; }, name))),
      row(button("Reset", () => { settle(); change(edit => { edit.adjust = {}; edit.look = "none"; }); drawPanel(); }, { className: "small" })))
  ]],
  text: ["Text", "M5 7V4h14v3M12 4v16M9 20h6", textPanel],
  background: ["Background", "M12 3a4 4 0 0 1 4 4c0 3-1.800 5-4 5s-4-2-4-5a4 4 0 0 1 4-4M4 21c0-5 3.500-7 8-7s8 2 8 7", backgroundPanel]
};
for (const [name, [text, look]] of Object.entries(tabs)) {
  const node = button("", () => open(name), { id: "tab-" + name, role: "tab" });
  node.setAttribute("aria-controls", "panel");
  node.append(icon(look), make("span", { textContent: text }));
  byId("tabs").append(node);
}
byId("tabs").onkeydown = event => {
  const all = Object.keys(tabs), at = all.indexOf(tab), to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: all.length - 1 }[event.key];
  if (to === undefined) return;
  event.preventDefault();
  event.stopPropagation();
  open(all[(to + all.length) % all.length]);
  byId("tab-" + tab).focus();
};
function open(name) {
  settle();
  if (name !== tab) { zoom = 1; middle = null; }
  tab = name;
  brush.at = null;
  stage.dataset.tab = tab;
  for (const node of byId("tabs").children) { const on = node.id === "tab-" + tab; node.ariaSelected = String(on); node.tabIndex = on ? 0 : -1; }
  panel.setAttribute("aria-labelledby", "tab-" + tab);
  drawPanel();
  panel.scrollTop = 0;
  redraw();
}
function drawPanel() {
  // Keep the keyboard where it was when the panel is drawn again.
  const all = () => [...panel.querySelectorAll("button, input, select, textarea")], at = all().indexOf(document.activeElement);
  panel.replaceChildren(...tabs[tab][2]());
  if (at >= 0) all()[at]?.focus({ preventScroll: true });
  if (tab === "crop") showSize();
  stage.toggleAttribute("data-brush", tab === "background" && Boolean(brush.kind));
}

// ---- Text ----

let picked = null, fontReady = false;
const loadFont = () => { if (!fontReady) document.fonts.load('500 40px "CM Caveat"').then(() => { fontReady = true; if (work) redraw(); }, () => {}); };
const chosenText = () => work.edit.texts.find(text => text.id === picked);
function pick(id) {
  if (picked === id && tab === "text") return;
  picked = id;
  settle();
  if (tab === "text") drawPanel(); else open("text");
  redraw();
}
function setText(values, name) { change(edit => { Object.assign(edit.texts.find(text => text.id === picked), values); }, name && name + picked); }
function addText() {
  loadFont();
  const { crop, texts } = work.edit, like = texts.find(text => text.id === picked) || texts.at(-1), side = Math.min(crop.width, crop.height), id = uid();
  settle();
  change(edit => edit.texts.push({ font: "clean", color: "#ffffff", style: window.cmLayout?.setting("words") || "shadow", size: Math.max(8, side * .11), align: "center", ...like && { font: like.font, color: like.color, style: like.style, size: like.size },
    id, text: "", angle: 0, x: crop.x + crop.width / 2, y: crop.y + crop.height * [.5, .8, .2, .65, .35][texts.length % 5] }));
  picked = id;
  drawPanel();
  byId("words").focus();
}
function removeText() {
  settle();
  change(edit => { edit.texts = edit.texts.filter(text => text.id !== picked); });
  picked = null;
  drawPanel();
}
function textPanel() {
  const text = chosenText(), { texts, crop } = work.edit, side = Math.min(crop.width, crop.height), parts = [group("", button("+ Add text", addText, { className: "primary", id: "add-text" }))];
  if (texts.length > 1 || texts.length && !text) parts.push(group("Your text", make("div", { className: "chips" }, ...texts.map(one => chip(one.text.trim().split("\n")[0].slice(0, 24) || "Empty", one === text, () => pick(one.id))))));
  if (!text) { if (!texts.length) parts.push(make("p", { className: "hint", textContent: "Add words to your photo, then drag them where you want." })); return parts; }
  const words = make("textarea", { id: "words", rows: 2, maxLength: 500, value: text.text, placeholder: "Type your text", ariaLabel: "Text" });
  words.oninput = () => setText({ text: words.value }, "words");
  words.onblur = settle;
  const choose = (name, value, choices, key) => {
    const select = make("select", {}, ...Object.entries(choices).map(([id, choice]) => make("option", { value: id, textContent: [choice].flat()[0] })));
    select.value = value;
    select.onchange = () => { settle(); setText({ [key]: select.value }); if (select.value === "hand") loadFont(); };
    return make("label", {}, make("span", { textContent: name }), select);
  };
  const percent = Math.round(text.size / side * 1000) / 10;
  parts.push(
    group("", words, make("div", { className: "pair" }, choose("Lettering", text.font, picture.fonts, "font"), choose("Style", text.style, picture.styles, "style"))),
    group("Color", colors(text.color, color => setText({ color }, "ink"))),
    group("", slider("Size", percent, { min: 2, max: Math.max(60, Math.ceil(percent)), step: .5 }, value => setText({ size: side * value / 100 }, "size")), slider("Tilt", Math.round(text.angle), { min: -180, max: 180, unit: "°" }, angle => setText({ angle }, "tilt")),
      make("div", { className: "chips", role: "group", ariaLabel: "Lines" }, ...["left", "center", "right"].map(align => chip({ left: "Left", center: "Middle", right: "Right" }[align], text.align === align, () => { settle(); setText({ align }); drawPanel(); })))),
    group("", row(button("Remove text", removeText, { className: "small" }))));
  return parts;
}
function touchText(event) {
  const at = toPhoto(event), hold = event.target.closest(".grip")?.dataset.hold, text = hold ? chosenText() : work.edit.texts.findLast(one => {
    const { width, height } = picture.textBox(one), turn = -one.angle * Math.PI / 180, x = at.x - one.x, y = at.y - one.y, slack = 8 / scale;
    return one.text.trim() && Math.abs(x * Math.cos(turn) - y * Math.sin(turn)) <= width / 2 + slack && Math.abs(x * Math.sin(turn) + y * Math.cos(turn)) <= height / 2 + slack;
  }) || (event.target.closest("#text-box") && chosenText());
  if (!text) { if (tab === "text" && picked) { picked = null; settle(); drawPanel(); redraw(); } return zoom > 1 && pan(event); }
  pick(text.id);
  const from = { ...text }, { crop } = work.edit;
  let moved = false;
  follow(event, (across, down, next) => {
    if (!moved && Math.hypot(across, down) * scale < 4) return;
    moved = true;
    if (!hold) return setText({ x: Math.min(crop.x + crop.width, Math.max(crop.x, from.x + across)), y: Math.min(crop.y + crop.height, Math.max(crop.y, from.y + down)) }, "drag");
    const now = toPhoto(next), far = spot => Math.hypot(spot.x - from.x, spot.y - from.y);
    if (hold === "size") return setText({ size: Math.min(Math.max(crop.width, crop.height), Math.max(6 / scale, from.size * far(now) / Math.max(1 / scale, far(at)))) }, "drag");
    let angle = from.angle + (Math.atan2(now.y - from.y, now.x - from.x) - Math.atan2(at.y - from.y, at.x - from.x)) * 180 / Math.PI;
    angle = (angle + 540) % 360 - 180;
    // Settles on straight.
    for (const straight of [-180, -90, 0, 90, 180]) if (Math.abs(angle - straight) < 3) angle = straight;
    setText({ angle }, "drag");
  }, good => { if (moved) { settle(); if (good) drawPanel(); else takeBack(); } });
}
textFrame.append(make("span", { className: "grip turn", title: "Drag to tilt" }), make("span", { className: "grip size", title: "Drag to resize" }));
textFrame.children[0].dataset.hold = "turn";
textFrame.children[1].dataset.hold = "size";
stage.ondblclick = () => { if (tab === "text" && picked) { byId("words").focus(); byId("words").select(); } };
textFrame.onkeydown = event => {
  const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key], text = chosenText();
  if (!by || !text) return;
  event.preventDefault();
  const far = Math.max(work.edit.crop.width, work.edit.crop.height) / (event.shiftKey ? 25 : 200);
  setText({ x: text.x + by[0] * far, y: text.y + by[1] * far }, "keys");
};

// ---- The background ----

// `live` is the mask a stroke is changing, and `kind` is erase, restore or null.
const brush = { kind: null, size: 44, live: null, at: null };
function touchBrush(event) {
  const { edit, full } = work, size = edit.mask || picture.inside(full, 1600), canvas = edit.mask ? picture.maskCanvas(edit.mask) : picture.canvasOf(size.width, size.height), context = canvas.getContext("2d");
  if (!edit.mask) context.fillRect(0, 0, size.width, size.height);
  const back = picture.placing(full, edit).inverse(), ratio = size.width / full.width, reach = Math.max(.7, brush.size / 2 / scale * ratio);
  const dot = context.createRadialGradient(0, 0, 0, 0, 0, reach);
  dot.addColorStop(0, "#000"); dot.addColorStop(.7, "#000"); dot.addColorStop(1, "#0000");
  context.globalCompositeOperation = brush.kind === "erase" ? "destination-out" : "source-over";
  context.fillStyle = dot;
  const spotOf = at => { const { x, y } = back.transformPoint(at); return { x: x * ratio, y: y * ratio }; };
  const stamp = ({ x, y }) => { context.setTransform(1, 0, 0, 1, x, y); context.fillRect(-reach, -reach, reach * 2, reach * 2); };
  let last = spotOf(toPhoto(event));
  stamp(last);
  brush.live = canvas;
  redraw();
  follow(event, (across, down, next) => {
    const now = spotOf(toPhoto(next)), steps = Math.max(1, Math.ceil(Math.hypot(now.x - last.x, now.y - last.y) / Math.max(1, reach / 4)));
    for (let step = 1; step <= steps; step++) stamp({ x: last.x + (now.x - last.x) * step / steps, y: last.y + (now.y - last.y) * step / steps });
    last = now;
    redraw();
  }, good => {
    brush.live = null;
    if (!good) { work.memory.cutOf = null; return redraw(); }
    const first = !edit.mask;
    settle();
    change(now => { now.mask = picture.readMask(canvas); });
    if (first) drawPanel();
  });
}
let cutting = null;
const workingDialog = byId("working-dialog"), bar = byId("working-bar"), note = byId("working-note");
byId("working-cancel").onclick = () => cutting?.abort();
workingDialog.oncancel = event => { event.preventDefault(); cutting?.abort(); };
const removeBackground = () => run("", async () => {
  const mine = work;
  // Kept first, in case a phone runs out of memory.
  if (mine.edits) await keep(mine);
  cutting = new AbortController();
  bar.value = 0;
  note.textContent = "Getting ready…";
  workingDialog.showModal();
  try {
    // An earlier mask is replaced, so look at the whole photo again.
    const mask = await findSubject(mine.small, picture.inside(mine.full, 1600), (share, thinking) => {
      if (thinking) { bar.removeAttribute("value"); note.textContent = "Looking for the main person or thing. This can take up to a minute on a phone."; }
      else { bar.value = share; note.textContent = share < 1 ? "Downloading the background remover, only this once: " + Math.floor(share * 100) + "%" : "Getting ready…"; }
    }, cutting.signal);
    if (work !== mine) return;
    if (!mask) return "Nothing stood out from the background. You can erase it by hand with the brush.";
    settle();
    change(edit => { edit.mask = mask; });
    byId("announce").textContent = "The background was removed.";
  } finally { cutting = null; workingDialog.close(); if (work === mine) drawPanel(); }
});
function backgroundPanel() {
  const { edit, clear } = work, parts = [], behind = kind => { settle(); change(now => { now.background = { ...now.background, kind }; }); drawPanel(); };
  if (edit.mask) parts.push(group("", row(button("Put the background back", () => { settle(); brush.kind = null; change(now => { now.mask = null; if (!clear || now.background.kind === "blur") now.background = { ...now.background, kind: "none" }; }); drawPanel(); }, { className: "small" }))));
  else parts.push(group("", button("Remove background", removeBackground, { className: "primary", id: "remove-background" }), make("p", { className: "hint", textContent: "Keeps the main person or thing. It happens on this device, so your photo isn’t sent anywhere. The first time, it downloads about 45 MB." })));
  if (edit.mask || clear) {
    const { kind, color } = edit.background;
    parts.push(group("Behind it", make("div", { className: "chips", role: "group", ariaLabel: "Behind it" }, chip("See-through", kind === "none", () => behind("none")), chip("Color", kind === "color", () => behind("color")), ...edit.mask ? [chip("Blur", kind === "blur", () => behind("blur"))] : []),
      ...kind === "color" ? [colors(color, value => change(now => { now.background = { kind: "color", color: value }; }, "behind"))] : []));
  }
  const use = kind => { brush.kind = brush.kind === kind ? null : kind; drawPanel(); redraw(); };
  parts.push(group(edit.mask ? "Fix the edges" : "Or erase by hand", make("div", { className: "tools" }, tool("Erase", "M4 16l9-10 7 6-7 8H8zM8.500 11l7 6", () => use("erase"), { ariaPressed: String(brush.kind === "erase") }), tool("Bring back", "M4 20l4-1L20 7l-3-3L5 16zM14.500 6.500l3 3", () => use("restore"), { ariaPressed: String(brush.kind === "restore"), disabled: !edit.mask })),
    ...brush.kind ? [slider("Brush size", brush.size, { min: 6, max: 160 }, value => { brush.size = value; }), make("p", { className: "hint", textContent: "Zoom in for small details. On a touch screen, use two fingers to zoom and move." })] : []));
  return parts;
}

// ---- Saving ----

const safe = name => name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").trim() || "Photo";
const closeSave = () => { byId("save").open = false; };
const size = byId("size"), kind = byId("kind");
const canCopy = Boolean(window.ClipboardItem && navigator.clipboard?.write);
const leavesHoles = () => work.edit.background.kind !== "color" && (work.clear || work.edit.mask && work.edit.background.kind === "none");
byId("save").ontoggle = () => {
  if (!byId("save").open || !work) return;
  const { width, height } = work.edit.crop, longest = Math.max(width, height), choices = ["same", 2560, 1920, 1280, 800].filter(choice => choice === "same" || choice < longest);
  size.replaceChildren(...choices.map(choice => { const by = choice === "same" ? 1 : choice / longest; return make("option", { value: choice, textContent: (choice === "same" ? "Full" : { 2560: "Large", 1920: "Medium", 1280: "Small", 800: "Tiny" }[choice]) + " (" + Math.round(width * by) + " × " + Math.round(height * by) + ")" }); }));
  const wish = work.size || window.cmLayout?.setting("size") || "same";
  size.value = choices.some(choice => String(choice) === wish) ? wish : "same";
  kind.value = work.kind || (leavesHoles() ? "png" : "jpeg");
  byId("copy").hidden = !canCopy;
  byId("share").hidden = !navigator.canShare?.({ files: [new File([""], "photo.png", { type: "image/png" })] });
  showNote();
};
size.onchange = () => { work.size = size.value; };
kind.onchange = () => { work.kind = kind.value; showNote(); };
function showNote() { byId("save-note").textContent = kind.value === "jpeg" && leavesHoles() ? "JPEG can’t be see-through, so the empty parts turn white." : "Your original photo stays as it is."; }
async function finished(type = "image/" + kind.value) {
  // Waits for the message on the page to show, because making a large picture stops the page for a moment.
  await new Promise(resolve => setTimeout(resolve, 30));
  if (work.edit.texts.length) await document.fonts.load('500 40px "CM Caveat"').catch(() => {});
  const canvas = picture.finish(work.full, work.full, work.edit, { most: size.value === "same" ? Infinity : Number(size.value), solid: type === "image/jpeg" });
  const blob = await new Promise(resolve => canvas.toBlob(resolve, type, .92));
  if (!blob) throw new Error("This device couldn’t make the picture. Choose a smaller size.");
  return blob;
}
const nameOf = blob => safe(work.title) + (blob.type === "image/png" ? ".png" : ".jpg");
// Changes made while saving are still unsaved.
async function markSaved(mine, edits) { mine.saved = edits; if (edits) await keep(mine); }
byId("download").onclick = () => { closeSave(); run("Making your photo…", async () => {
  const mine = work, { edits } = mine, blob = await finished(), name = nameOf(blob), url = URL.createObjectURL(blob), link = make("a", { href: url, download: name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 600000);
  await markSaved(mine, edits);
  return "Downloaded “" + name + "”.";
}); };
const driveLink = (id, text) => make("a", { href: "https://drive.google.com/file/d/" + encodeURIComponent(id) + "/view", target: "_blank", rel: "noopener", textContent: text });
byId("save-drive").onclick = () => { closeSave(); run("Saving to Google Drive…", async () => {
  // Asked for first, because browsers only allow Google's window right after a click.
  if (!await connection.resume()) await connection.connect();
  const mine = work, { edits } = mine, blob = await finished();
  let saved;
  try { saved = await drive.save(mine.driveId, nameOf(blob), blob); }
  // It was deleted from Drive since, so save it as a new one.
  catch (error) { if (!error.missing || !mine.driveId) throw error; saved = await drive.save(null, nameOf(blob), blob); }
  mine.driveId = saved.id;
  await markSaved(mine, edits);
  return ["Saved “" + saved.name + "” to Google Drive. Use Insert photo in Document, Presentation or Sites to add it there. ", driveLink(saved.id, "Open it in Drive"), "."];
}); };
byId("copy").onclick = () => { closeSave(); run("Copying…", async () => {
  // Safari only allows copying right after a click, so it gets the promise instead of the finished picture.
  await navigator.clipboard.write([new ClipboardItem({ "image/png": finished("image/png") })]).catch(error => { console.warn(error); throw new Error("This browser didn’t allow copying the photo. Download it instead."); });
  return "Copied. You can paste it into other apps.";
}); };
byId("share").onclick = () => { closeSave(); run("Making your photo…", async () => {
  const mine = work, { edits } = mine, blob = await finished();
  await navigator.share({ files: [new File([blob], nameOf(blob), { type: blob.type })] });
  await markSaved(mine, edits);
}); };
title.oninput = () => { work.title = title.value.trim() || "Photo"; document.title = work.title + " | Photo editor"; touched(); };
title.onblur = () => { if (work) title.value = work.title; };
title.onkeydown = event => { if (event.key === "Enter") title.blur(); };
document.addEventListener("pointerdown", event => { if (!event.target.closest?.("#save")) closeSave(); });
byId("save").onkeydown = event => { if (event.key === "Escape") { closeSave(); byId("save").firstElementChild.focus(); } };
document.addEventListener("keydown", event => {
  if (!work || busy || document.querySelector("dialog[open]")) return;
  const letter = event.key.toLowerCase(), typing = event.target.matches?.("textarea, select, input:not([type=range])");
  if ((event.ctrlKey || event.metaKey) && !event.altKey) {
    if (letter === "s") { event.preventDefault(); byId("save").open = true; byId("download").focus(); return; }
    // Boxes being typed in have their own undo.
    if (!typing && (letter === "z" || letter === "y")) { event.preventDefault(); (letter === "y" || event.shiftKey ? byId("redo") : byId("undo")).click(); }
    return;
  }
  if (typing || event.altKey || event.target.closest?.("#save, .site-header")) return;
  if ((event.key === "Delete" || event.key === "Backspace") && tab === "text" && picked) { event.preventDefault(); removeText(); }
  else if (event.key === "Escape" && tab === "text" && picked) { picked = null; drawPanel(); redraw(); }
  else if (event.key === "+" || event.key === "=") zoomTo(zoom * 1.5);
  else if (event.key === "-") zoomTo(zoom / 1.5);
});

// ---- The start page ----

const starts = [
  ["Choose a photo", matchMedia("(pointer: coarse)").matches ? "Pick one, or take a new one with the camera" : "Crop it, fix the light, add text or remove the background", "M3 5h18v14H3zM3 16l5-5 4 4 3-3 6 5M15.500 9h.01", () => byId("chooser").click()],
  ["Open from Google Drive", "Choose a photo you keep there", "M4 7h6l2 3h8v9H4z", () => fromDrive()]
];
for (const [name, about, look, act] of starts) byId("starts").append(make("button", { type: "button", onclick: act }, icon(look, "start-icon"), make("strong", { textContent: name }), make("small", { textContent: about })));

const day = stamp => new Date(stamp).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric" });
let drafts = [];
async function showHome() {
  byId("home").hidden = false;
  drafts = await keeper.kept(account).catch(() => []);
  const list = () => {
    if (work) return;
    const tile = (name, about, look, act, ...more) => make("li", {}, make("button", { type: "button", className: "file", onclick: act }, look, make("strong", { textContent: name }), make("small", { textContent: about })), ...more);
    const saved = new Set(driveFiles.map(file => file.id));
    byId("files").replaceChildren(
      ...drafts.filter(draft => !(draft.saved && saved.has(draft.driveId))).map(draft => tile(draft.title, (draft.saved ? "Saved. Can still be changed" : "Not saved. Kept") + " in this browser until " + day(draft.stamp + keeper.DAYS * 86400000), make("span", { className: "thumb" }, make("img", { src: draft.look, alt: "" })), () => resume(draft),
        button("Discard", async () => { await keeper.drop(draft.key).catch(() => {}); showHome(); }, { className: "small", ariaLabel: "Discard " + draft.title }))),
      ...driveFiles.map(file => { const look = make("span", { className: "thumb" }); previews.show(look, file); return tile(titleOf(file), "In Google Drive, " + day(file.modifiedTime), look, () => openSaved(file.id), driveLink(file.id, "View")); }));
    byId("saved-photos").hidden = !byId("files").children.length;
  };
  list();
  try {
    if (!await connection.resume()) return;
    driveFiles = await drive.list();
    list();
  } catch (error) { console.warn(error); }
}

// ---- Signing in ----

byId("sign-in").onclick = () => cmSession.start().catch(error => { status.textContent = error.message; });
byId("sign-out").onclick = async () => {
  try { await cmSession.request("signout"); }
  finally { cmSession.clear(); location.reload(); }
};
if (history.state === "open") history.replaceState(null, "");
cmSession.load().then(session => {
  byId("sign-in").hidden = Boolean(session);
  if (!session) {
    // Someone signed out here on purpose, so leave nothing of theirs behind for the next person.
    if (sessionStorage.getItem("cm-apps.skip-shared-signin")) keeper.clear().catch(() => {});
    status.append("Photo editor is invite-only. ", make("a", { href: "https://login.charlesmaus.com/#invite-request-card", textContent: "Request access on the CM Apps homepage." }));
    return;
  }
  account = session.email.toLowerCase();
  byId("sign-out").hidden = false;
  if (!picture.works()) {
    status.textContent = "This browser can’t edit photos. Use a current version of Chrome, Edge, Safari or Firefox.";
    return;
  }
  return showHome();
}).catch(error => {
  status.textContent = error.message;
  byId("sign-in").hidden = false;
});
