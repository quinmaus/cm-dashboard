// The drawing page: selecting, moving, connecting and typing. diagrams.js opens and saves files.
import { anchor, arrange, arrowStyles, branchColors, branchOf, childrenOf, clean, closest, depthOf, draw, grow, linePath, lineStyles,
  neededHeight, newNode, palette, rootOf, route, shapes, sides, sidesFor, textSizes, uid, visible } from "./model.js";

const byId = id => document.getElementById(id);
const canvas = byId("canvas"), page = byId("page"), view = byId("view"), drawing = byId("drawing"), marks = byId("marks");
const words = byId("words"), options = byId("options"), hint = byId("hint");
const setting = id => window.cmLayout.setting(id);
const touchSize = matchMedia("(pointer: coarse)");
const clipboardKey = "cm-diagrams.clipboard";

let doc = { v: 1, kind: "flow", nodes: [], edges: [] };
let selected = new Set();
let camera = { x: 0, y: 0, zoom: 1 };
let drawn = { routes: new Map(), area: null };
let past = [], future = [], before = "";
let editing = null, editedNew = false;
let action = null;
let changed = () => {};
let frame;

export const current = () => doc;
export const isEditing = () => Boolean(editing) || Boolean(action?.moved);

export function open(value, { onChange, fresh = false }) {
  finishText();
  action = null;
  pointers.clear();
  doc = value;
  changed = onChange;
  past = [];
  future = [];
  before = JSON.stringify(doc);
  selected = new Set(fresh && doc.kind === "mind" ? [rootOf(doc).id] : []);
  buildShapes();
  render();
  fit();
}

// Shows a newer copy from another device without moving the page.
export function replace(value) {
  doc = value;
  before = JSON.stringify(doc);
  past = [];
  future = [];
  selected = new Set([...selected].filter(id => find(id)));
  render();
}

const find = id => doc.nodes.find(node => node.id === id) || doc.edges.find(edge => edge.id === id);
const isNode = item => Boolean(item) && "shape" in item;
const nodesPicked = () => doc.nodes.filter(node => selected.has(node.id));
const edgesPicked = () => doc.edges.filter(edge => selected.has(edge.id));
const mind = () => doc.kind === "mind";

// ---- History ----

// Call after every finished change. One call is one step of Undo.
function commit() {
  if (mind()) arrange(doc);
  const now = JSON.stringify(doc);
  if (now !== before) {
    past.push(before);
    if (past.length > 200) past.shift();
    future = [];
    before = now;
    changed();
  }
  render();
}
function step(from, to) {
  finishText();
  if (!from.length) return;
  to.push(before);
  before = from.pop();
  doc = JSON.parse(before);
  selected = new Set([...selected].filter(id => find(id)));
  changed();
  render();
}
export const undo = () => step(past, future);
export const redo = () => step(future, past);

// ---- Drawing the page ----

const toScreen = ({ x, y }) => ({ x: x * camera.zoom + camera.x, y: y * camera.zoom + camera.y });
function toPage(event) {
  const box = canvas.getBoundingClientRect();
  return { x: (event.clientX - box.left - camera.x) / camera.zoom, y: (event.clientY - box.top - camera.y) / camera.zoom };
}

function render() {
  cancelAnimationFrame(frame);
  drawn = draw(doc, editing?.id);
  drawing.innerHTML = drawn.markup;
  place();
  byId("undo").disabled = !past.length;
  byId("redo").disabled = !future.length;
  const empty = !doc.nodes.length;
  hint.hidden = !empty && !(mind() && doc.nodes.length < 7 && !editing);
  hint.textContent = empty ? "Choose a shape to begin." : touchSize.matches ? "Select a topic, then use the buttons to add more."
    : "Tab adds a topic below the selected one. Enter adds one beside it. Just type to rename.";
}
const later = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(render); };

// Everything that depends on the zoom: the view, the selection marks, the text box and the options.
function place() {
  view.setAttribute("transform", `translate(${camera.x} ${camera.y}) scale(${camera.zoom})`);
  canvas.style.setProperty("--dots", 24 * camera.zoom * (camera.zoom < .5 ? 4 : 1) + "px");
  canvas.style.setProperty("--dots-x", camera.x + "px");
  canvas.style.setProperty("--dots-y", camera.y + "px");
  drawMarks();
  placeWords();
  placeOptions();
}

const handleSize = () => (touchSize.matches ? 9 : 5.5) / camera.zoom;
function drawMarks() {
  const thin = 1.5 / camera.zoom, size = handleSize(), picked = nodesPicked();
  let markup = "";
  for (const node of picked) {
    markup += `<rect class="picked" x="${node.x - 4 / camera.zoom}" y="${node.y - 4 / camera.zoom}" width="${node.w + 8 / camera.zoom}" height="${node.h + 8 / camera.zoom}" rx="${4 / camera.zoom}" stroke-width="${thin}"/>`;
  }
  for (const edge of edgesPicked()) {
    const path = drawn.routes.get(edge.id);
    if (path) markup += `<path class="picked-line" d="${linePath(path)}" stroke-width="${5 / camera.zoom}"/>`;
  }
  const single = selected.size === 1 && picked[0];
  if (single && !mind() && !editing && !action?.moved) {
    const away = (touchSize.matches ? 24 : 16) / camera.zoom;
    for (const [side, [dx, dy]] of Object.entries(sides)) {
      const spot = anchor(single, side);
      markup += `<circle class="connect" data-side="${side}" cx="${spot.x + dx * away}" cy="${spot.y + dy * away}" r="${size}" stroke-width="${thin}"/>`;
    }
    markup += `<rect class="resize" x="${single.x + single.w + 4 / camera.zoom - size}" y="${single.y + single.h + 4 / camera.zoom - size}" width="${size * 2}" height="${size * 2}" rx="${size / 3}" stroke-width="${thin}"/>`;
  }
  const edge = selected.size === 1 && edgesPicked()[0];
  if (edge && !editing) {
    const { points } = drawn.routes.get(edge.id);
    for (const [end, point] of [["from", points[0]], ["to", points.at(-1)]]) {
      markup += `<circle class="end" data-end="${end}" cx="${point.x}" cy="${point.y}" r="${size}" stroke-width="${thin}"/>`;
    }
  }
  if (action?.guides) for (const { x, y, from, to } of action.guides) {
    markup += `<path class="guide" d="${x === undefined ? `M${from} ${y}H${to}` : `M${x} ${from}V${to}`}" stroke-width="${1 / camera.zoom}"/>`;
  }
  if (action?.box) {
    const { x, y, w, h } = action.box;
    markup += `<rect class="lasso" x="${x}" y="${y}" width="${w}" height="${h}" stroke-width="${thin}"/>`;
  }
  if (action?.target) {
    const { x, y, w, h } = action.target;
    markup += `<rect class="target" x="${x}" y="${y}" width="${w}" height="${h}" rx="${6 / camera.zoom}" stroke-width="${thin * 2}"/>`;
  }
  if (action?.preview) markup += `<path class="preview" d="${linePath(action.preview)}" stroke-width="${2 / camera.zoom}"/>`;
  marks.innerHTML = markup;
}

// ---- Zoom ----

function zoomTo(zoom, center = { x: canvas.clientWidth / 2, y: canvas.clientHeight / 2 }) {
  zoom = Math.min(4, Math.max(.15, zoom));
  camera.x = center.x - (center.x - camera.x) * zoom / camera.zoom;
  camera.y = center.y - (center.y - camera.y) * zoom / camera.zoom;
  camera.zoom = zoom;
  place();
}
export function fit() {
  const wide = canvas.clientWidth, tall = canvas.clientHeight, area = drawn.area;
  if (!wide || !tall) return;
  if (!area) camera = { x: wide / 2, y: tall / 2, zoom: 1 };
  else {
    // The options sit at the top on computers and at the bottom on phones, so both ends keep some room.
    const pad = Math.min(72, wide * .1, tall * .14);
    const zoom = Math.max(.15, Math.min(wide < 640 ? 1 : 1.25, (wide - pad * 2) / Math.max(1, area.right - area.left), (tall - pad * 2) / Math.max(1, area.bottom - area.top)));
    camera = { zoom, x: wide / 2 - (area.left + area.right) / 2 * zoom, y: tall / 2 - (area.top + area.bottom) / 2 * zoom };
  }
  fitted = { ...camera };
  place();
}
let fitted;
const stillFits = () => Boolean(fitted) && Object.keys(fitted).every(key => fitted[key] === camera[key]);
// Brings a shape into view after the keyboard adds or picks it.
function reveal(node) {
  const from = toScreen(node), to = toScreen({ x: node.x + node.w, y: node.y + node.h }), pad = 64;
  const shift = (low, high, room) => high - low > room - pad * 2 ? pad - low : low < pad ? pad - low : high > room - pad ? room - pad - high : 0;
  camera.x += shift(from.x, to.x, canvas.clientWidth);
  camera.y += shift(from.y, to.y, canvas.clientHeight);
  place();
}
byId("zoom-in").onclick = () => zoomTo(camera.zoom * 1.25);
byId("zoom-out").onclick = () => zoomTo(camera.zoom / 1.25);
byId("zoom-fit").onclick = fit;
canvas.addEventListener("wheel", event => {
  if (event.target === words) return;
  event.preventDefault();
  const scale = event.deltaMode ? 24 : 1;
  if (event.ctrlKey || event.metaKey) {
    const box = canvas.getBoundingClientRect();
    zoomTo(camera.zoom * Math.exp(-Math.max(-60, Math.min(60, event.deltaY * scale)) * .01), { x: event.clientX - box.left, y: event.clientY - box.top });
  } else {
    camera.x -= (event.shiftKey ? event.deltaY : event.deltaX) * scale;
    camera.y -= (event.shiftKey ? 0 : event.deltaY) * scale;
    place();
  }
}, { passive: false });
let size;
new ResizeObserver(() => {
  const now = canvas.clientWidth + "x" + canvas.clientHeight;
  // Keep the middle of the page in the middle when the window or the phone's keyboard changes it.
  if (size && canvas.clientWidth && now !== size && stillFits() && !editing) fit();
  else if (size && canvas.clientWidth && now !== size) {
    const [wide, tall] = size.split("x").map(Number);
    if (wide) { camera.x += (canvas.clientWidth - wide) / 2; if (!editing) camera.y += (canvas.clientHeight - tall) / 2; }
    place();
    if (editing && isNode(find(editing.id))) reveal(find(editing.id));
  }
  if (canvas.clientWidth) size = now;
}).observe(canvas);

// ---- Adding shapes ----

const middle = () => ({ x: (canvas.clientWidth / 2 - camera.x) / camera.zoom, y: (canvas.clientHeight / 2 - camera.y) / camera.zoom });
const overlaps = (a, b, pad = 10) => a.x < b.x + b.w + pad && a.x + a.w + pad > b.x && a.y < b.y + b.h + pad && a.y + a.h + pad > b.y;

function addShape(shape, center) {
  finishText();
  const node = newNode(shape);
  const spot = center || middle();
  node.x = Math.round(spot.x - node.w / 2);
  node.y = Math.round(spot.y - node.h / 2);
  if (!center) while (doc.nodes.some(other => overlaps(node, other))) node.y += 24;
  doc.nodes.push(node);
  selected = new Set([node.id]);
  commit();
  reveal(node);
  startText(node.id, true);
}

// The next shape in a direction, joined with an arrow.
function addNext(from, side) {
  const [dx, dy] = sides[side], shape = ["pill", "text", "note"].includes(from.shape) || from.shape === "decision" ? "step" : from.shape;
  const node = newNode(shape, { color: from.shape === shape ? from.color : shapes[shape].color || "blue" });
  if (from.shape === shape) { node.w = from.w; node.h = shapes[shape].h; }
  node.x = from.x + from.w / 2 - node.w / 2 + dx * (from.w / 2 + node.w / 2 + 70);
  node.y = from.y + from.h / 2 - node.h / 2 + dy * (from.h / 2 + node.h / 2 + 56);
  // Move along until there is a free spot.
  while (doc.nodes.some(other => overlaps(node, other))) { node.x += dy ? node.w + 40 : 0; node.y += dx ? node.h + 30 : 0; }
  doc.nodes.push(node);
  doc.edges.push(newEdge(from.id, node.id, { fromSide: side }));
  selected = new Set([node.id]);
  commit();
  reveal(node);
  startText(node.id, true);
}
const newEdge = (from, to, values = {}) => ({ id: uid(), from, to, text: "", line: setting("line"), arrow: "end", ...values });

function addTopic(parent, after) {
  finishText();
  const root = rootOf(doc);
  const node = newNode("step", { parent: parent.id });
  if (parent === root) {
    const kids = childrenOf(doc, root.id), left = kids.filter(kid => kid.side === "left").length;
    node.color = branchColors[kids.length % branchColors.length];
    if (after ? after.side === "left" : left < kids.length - left) node.side = "left";
  } else {
    node.color = parent.color;
    if (parent.side) node.side = parent.side;
  }
  delete parent.folded;
  if (after) doc.nodes.splice(doc.nodes.indexOf(after) + 1, 0, node);
  else doc.nodes.push(node);
  selected = new Set([node.id]);
  commit();
  reveal(node);
  startText(node.id, true);
}
const topic = () => mind() && nodesPicked().length === 1 ? nodesPicked()[0] : null;
function addBeside(node) {
  if (node.parent) addTopic(find(node.parent), node);
  else addTopic(node);
}

function buildShapes() {
  const bar = byId("shapes");
  bar.hidden = mind();
  if (bar.children.length || mind()) return;
  for (const [id, shape] of Object.entries(shapes)) {
    const button = document.createElement("button");
    button.type = "button";
    button.title = shape.title;
    button.dataset.shape = id;
    button.innerHTML = shapeIcon(id) + "<span></span>";
    button.lastChild.textContent = shape.title;
    // A click adds the shape in the middle. Dragging puts it where the pointer lets go.
    button.onpointerdown = event => {
      if (event.button || event.pointerType === "touch") return;
      const from = { x: event.clientX, y: event.clientY };
      let ghost;
      const move = next => {
        if (!ghost && Math.hypot(next.clientX - from.x, next.clientY - from.y) < 6) return;
        if (!ghost) {
          ghost = document.createElement("div");
          ghost.className = "ghost";
          ghost.innerHTML = shapeIcon(id);
          document.body.append(ghost);
        }
        ghost.style.translate = next.clientX + "px " + next.clientY + "px";
      };
      const drop = next => {
        removeEventListener("pointermove", move);
        removeEventListener("pointerup", drop);
        removeEventListener("pointercancel", drop);
        if (!ghost) return;
        ghost.remove();
        // The click that follows a drag must not add a second shape.
        button.dataset.dragged = "1";
        setTimeout(() => delete button.dataset.dragged, 0);
        const box = canvas.getBoundingClientRect();
        if (next.type === "pointerup" && next.clientX > box.left && next.clientX < box.right && next.clientY > box.top && next.clientY < box.bottom) addShape(id, toPage(next));
      };
      addEventListener("pointermove", move);
      addEventListener("pointerup", drop);
      addEventListener("pointercancel", drop);
    };
    button.onclick = () => { if (!button.dataset.dragged) addShape(id); };
    bar.append(button);
  }
}
function shapeIcon(id) {
  if (id === "text") return '<svg viewBox="0 0 44 30" aria-hidden="true"><path d="M13 7h18M22 7v17" fill="none" stroke="currentColor" stroke-width="2.4"/></svg>';
  const { w, h } = shapes[id], scale = Math.min(40 / w, 26 / h);
  const node = newNode(id, { w: w * scale, h: h * scale, x: 22 - w * scale / 2, y: 15 - h * scale / 2, color: "white" });
  const { markup } = draw({ kind: "flow", nodes: [node], edges: [] });
  return '<svg viewBox="0 0 44 30" aria-hidden="true">' + markup + "</svg>";
}

// ---- Typing ----

export function startText(id, fresh = false) {
  const item = find(id);
  if (!item) return;
  finishText();
  editing = { id };
  editedNew = fresh;
  selected = new Set([id]);
  words.maxLength = isNode(item) ? 2000 : 200;
  words.value = item.text;
  words.hidden = false;
  render();
  words.focus({ preventScroll: true });
  words.select();
}
function placeWords() {
  if (!editing) return;
  const item = find(editing.id), node = isNode(item);
  const depth = node && mind() ? depthOf(doc, item) : 0;
  const size = node ? item.size : 13;
  // Phones zoom the page in on text boxes with small text.
  const font = Math.max(size * camera.zoom, touchSize.matches ? 16 : 11);
  const center = node ? { x: item.x + item.w / 2, y: item.y + item.h / 2 } : drawn.routes.get(item.id).label;
  const spot = toScreen(center);
  Object.assign(words.style, { fontSize: font + "px", fontWeight: item.bold ? "bold" : "normal",
    color: node && depth < 2 ? palette[item.color].text || "" : "", width: "", height: "0" });
  words.classList.toggle("on-shape", node);
  words.style.width = Math.max(80, (node ? item.w : 130) * camera.zoom - (node ? 8 : 0)) + "px";
  words.style.height = words.scrollHeight + "px";
  words.style.left = spot.x - words.offsetWidth / 2 + "px";
  words.style.top = spot.y - words.offsetHeight / 2 + "px";
}
words.oninput = () => {
  if (!editing) return;
  const item = find(editing.id);
  item.text = words.value;
  if (isNode(item)) { if (mind()) arrange(doc); else grow(item); }
  render();
};
export function finishText() {
  if (!editing) return;
  const item = find(editing.id), fresh = editedNew;
  editing = null;
  words.hidden = true;
  if (!item) return;
  item.text = item.text.replace(/\s+$/, "");
  // A new topic or text label left empty would be invisible, so it goes away again.
  if (fresh && !item.text && isNode(item) && (mind() || item.shape === "text")) {
    selected = new Set(item.parent ? [item.parent] : []);
    doc.nodes = doc.nodes.filter(node => node !== item);
  }
  commit();
}
words.onblur = () => { if (editing && !document.hidden) finishText(); };
words.onkeydown = event => {
  event.stopPropagation();
  if (event.isComposing) return;
  const id = editing?.id;
  if (event.key === "Escape" || (event.key === "Enter" && !event.shiftKey)) {
    event.preventDefault();
    finishText();
    if (isNode(find(id))) reveal(find(id));
    canvas.focus({ preventScroll: true });
  } else if (event.key === "Tab") {
    event.preventDefault();
    finishText();
    canvas.focus({ preventScroll: true });
    if (mind() && !event.shiftKey && find(id)) addTopic(find(id));
  }
};

// ---- Pointer ----

const pointers = new Map();
let pinch;
canvas.addEventListener("pointerdown", event => {
  if (event.target.closest("#options, .zoom, #words") || event.button > 1) return;
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  canvas.setPointerCapture(event.pointerId);
  if (pointers.size === 2) {
    cancel();
    pinch = spread();
    return;
  }
  if (pointers.size > 2) return;
  event.preventDefault();
  finishText();
  canvas.focus({ preventScroll: true });
  start(event);
});
function spread() {
  const [a, b] = [...pointers.values()], box = canvas.getBoundingClientRect();
  return { away: Math.hypot(a.x - b.x, a.y - b.y) || 1, x: (a.x + b.x) / 2 - box.left, y: (a.y + b.y) / 2 - box.top };
}

function start(event) {
  const at = toPage(event), extend = event.shiftKey || event.ctrlKey || event.metaKey;
  const base = { at, screen: { x: event.clientX, y: event.clientY }, moved: false };
  if (event.button === 1 || spaceDown) { action = { ...base, type: "pan", camera: { ...camera } }; return; }
  const near = handleAt(at, event);
  const single = selected.size === 1 && find([...selected][0]);
  if (near?.side) { action = { ...base, type: "connect", from: single, side: near.side }; return; }
  if (near?.end) { action = { ...base, type: "end", edge: single, end: near.end }; return; }
  if (near?.resize) { action = { ...base, type: "resize", node: single, w: single.w, h: single.h }; return; }
  const fold = event.target.closest("[data-fold]");
  if (fold) { find(fold.dataset.fold).folded = false; delete find(fold.dataset.fold).folded; commit(); return; }
  const id = event.target.closest("[data-node]")?.dataset.node || event.target.closest("[data-edge]")?.dataset.edge;
  if (id) {
    const already = selected.has(id);
    if (extend) { if (already) selected.delete(id); else selected.add(id); }
    else if (!already) selected = new Set([id]);
    const item = find(id);
    if (isNode(item) && selected.has(id)) {
      const moving = mind() ? (item.parent ? [item] : []) : nodesPicked();
      action = { ...base, type: moving.length ? "move" : "pan", item, again: already && !extend, camera: { ...camera },
        moving: moving.map(node => ({ node, x: node.x, y: node.y })) };
    } else action = { ...base, type: "press", item, again: already };
    render();
    announce();
    return;
  }
  if (event.pointerType === "touch") action = { ...base, type: "pan", camera: { ...camera }, clear: true };
  else {
    action = { ...base, type: "lasso", keep: extend ? new Set(selected) : new Set() };
    selected = new Set(action.keep);
  }
  render();
}

// Fingers need more room than the dots they aim at.
function handleAt(at, event) {
  const reach = (event.pointerType === "touch" ? 20 : 9) / camera.zoom;
  let best;
  for (const mark of marks.querySelectorAll(".connect, .end, .resize")) {
    const box = mark.getBBox(), away = Math.hypot(box.x + box.width / 2 - at.x, box.y + box.height / 2 - at.y);
    if (away <= reach && (!best || away < best.away)) best = { away, side: mark.dataset.side, end: mark.dataset.end, resize: mark.classList.contains("resize") };
  }
  return best;
}
const under = (at, skip, pad = 0) => [...visible(doc)].reverse().find(node => !skip?.includes(node.id) &&
  at.x >= node.x - pad && at.x <= node.x + node.w + pad && at.y >= node.y - pad && at.y <= node.y + node.h + pad);

canvas.addEventListener("pointermove", event => {
  if (!pointers.has(event.pointerId)) return;
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  if (pinch && pointers.size === 2) {
    const now = spread(), before = pinch;
    camera.x += now.x - before.x;
    camera.y += now.y - before.y;
    pinch = now;
    zoomTo(camera.zoom * now.away / before.away, now);
    return;
  }
  if (!action) return;
  const slip = event.pointerType === "touch" ? 8 : 3;
  const dx = event.clientX - action.screen.x, dy = event.clientY - action.screen.y;
  if (!action.moved && Math.hypot(dx, dy) < slip) return;
  action.moved = true;
  const at = toPage(event);
  moves[action.type]?.(at, { dx, dy, event });
});

const moves = {
  pan(at, { dx, dy }) {
    camera = { ...camera, x: action.camera.x + dx, y: action.camera.y + dy };
    place();
  },
  lasso(at) {
    const x = Math.min(at.x, action.at.x), y = Math.min(at.y, action.at.y);
    const box = action.box = { x, y, w: Math.abs(at.x - action.at.x), h: Math.abs(at.y - action.at.y) };
    selected = new Set([...action.keep, ...visible(doc).filter(node => overlaps(box, node, 0)).map(node => node.id)]);
    place();
  },
  move(at, { event }) {
    const shift = { x: at.x - action.at.x, y: at.y - action.at.y };
    if (mind()) {
      // Topics find their own place, so dragging one only chooses what it belongs to.
      const branch = branchOf(doc, action.item.id), over = under(at, branch, 6);
      action.target = over && over.id !== action.item.parent ? over : null;
      const { node, x, y } = action.moving[0];
      node.x = x + shift.x;
      node.y = y + shift.y;
      // Dropped beside the main topic, a topic changes sides.
      const root = rootOf(doc);
      action.flip = !over && node.parent === root.id && (at.x < root.x + root.w / 2) !== (node.side === "left");
      return later();
    }
    if (setting("snap") === "on" && !event.altKey) snap(shift); else action.guides = null;
    for (const { node, x, y } of action.moving) { node.x = Math.round(x + shift.x); node.y = Math.round(y + shift.y); }
    later();
  },
  resize(at) {
    const { node } = action;
    node.w = Math.round(Math.max(40, action.w + at.x - action.at.x));
    if (node.shape === "circle" && Math.abs(node.w - (action.h + at.y - action.at.y)) < 12) node.h = node.w;
    else node.h = Math.round(Math.max(24, action.h + at.y - action.at.y));
    node.h = Math.max(node.h, node.text ? neededHeight(node) : 24);
    later();
  },
  connect(at) {
    const target = under(at, [action.from.id], 14 / camera.zoom);
    action.target = target || null;
    action.toSide = target && sideNear(target, at);
    action.preview = previewTo(action.from, action.side, target, action.toSide, at);
    place();
  },
  end(at) {
    const { edge, end } = action, other = find(end === "from" ? edge.to : edge.from), otherSide = end === "from" ? edge.toSide : edge.fromSide;
    const target = under(at, [other.id], 14 / camera.zoom);
    action.target = target || null;
    action.toSide = target && sideNear(target, at);
    action.preview = previewTo(other, otherSide, target, action.toSide, at);
    place();
  }
};
// Near an edge, the arrow stays on that side. In the middle, it picks the best side itself.
function sideNear(node, at) {
  const inside = Math.abs(at.x - node.x - node.w / 2) < node.w * .28 && Math.abs(at.y - node.y - node.h / 2) < node.h * .28;
  return inside ? undefined : closest(node, at);
}
function previewTo(from, side, target, toSide, at) {
  const to = target || { id: "pointer", x: at.x - 1, y: at.y - 1, w: 2, h: 2, shape: "step" };
  const [fromSide] = sidesFor(from, to, side, toSide);
  return route({ nodes: [from, to] }, { from: from.id, to: to.id, fromSide, toSide, line: target ? setting("line") : "straight" });
}

// Lines the moving shapes up with the edges and centers of the others.
function snap(shift) {
  const reach = 6 / camera.zoom, ids = new Set(action.moving.map(({ node }) => node.id)), still = doc.nodes.filter(node => !ids.has(node.id));
  const box = { x: Math.min(...action.moving.map(item => item.x)), y: Math.min(...action.moving.map(item => item.y)) };
  box.w = Math.max(...action.moving.map(item => item.x + item.node.w)) - box.x;
  box.h = Math.max(...action.moving.map(item => item.y + item.node.h)) - box.y;
  action.guides = [];
  for (const [axis, side, across, acrossSide] of [["x", "w", "y", "h"], ["y", "h", "x", "w"]]) {
    let best;
    for (const other of still) for (const share of [.5, 0, 1]) for (const mine of [.5, 0, 1]) {
      if ((share === .5) !== (mine === .5)) continue;
      const line = other[axis] + other[side] * share, off = line - (box[axis] + shift[axis] + box[side] * mine);
      if (Math.abs(off) <= reach && (!best || Math.abs(off) < Math.abs(best.off))) best = { off, line, other };
    }
    if (!best) continue;
    shift[axis] += best.off;
    const mine = box[across] + shift[across];
    action.guides.push({ [axis]: best.line, from: Math.min(best.other[across], mine) - 12, to: Math.max(best.other[across] + best.other[acrossSide], mine + box[acrossSide]) + 12 });
  }
}

function release(event) {
  if (!pointers.delete(event.pointerId)) return;
  if (pinch) { if (!pointers.size) pinch = null; return; }
  const done = action;
  if (!done) return;
  if (event.type === "pointercancel") return cancel();
  action = null;
  if (done.moved) return finish[done.type]?.(done, event);
  if (done.type === "connect") return addNext(done.from, done.side);
  if (done.clear) selected = new Set();
  // On a touch screen, tapping the selected shape again edits its text.
  if (done.again && event.pointerType === "touch" && done.item) return startText(done.item.id);
  // Clicking one of several selected shapes picks just that one.
  if (done.again && done.item) selected = new Set([done.item.id]);
  render();
}
const finish = {
  move(done) {
    if (!mind()) return commit();
    const { item, target, flip } = done;
    if (target) {
      item.parent = target.id;
      if (target.side) item.side = target.side; else if (target.parent) delete item.side;
      const color = target.parent ? target.color : item.color;
      for (const id of branchOf(doc, item.id)) find(id).color = color;
      delete target.folded;
      // Put it last under its new topic.
      doc.nodes = [...doc.nodes.filter(node => node !== item), item];
    } else if (flip) { if (item.side) delete item.side; else item.side = "left"; }
    else reorder(item);
    commit();
  },
  resize: commit,
  lasso() { render(); announce(); },
  connect({ from, side, target, toSide }, event) {
    if (target) {
      const edge = newEdge(from.id, target.id, { fromSide: side, ...(toSide && { toSide }) });
      doc.edges.push(edge);
      selected = new Set([edge.id]);
      return commit();
    }
    // Let go over empty space: make the next shape there.
    const at = toPage(event), node = newNode("step", { color: shapes[from.shape].color ? "blue" : from.color === "white" ? "white" : "blue" });
    node.x = Math.round(at.x - node.w / 2);
    node.y = Math.round(at.y - node.h / 2);
    if (overlaps(node, from, 0)) return render();
    doc.nodes.push(node);
    doc.edges.push(newEdge(from.id, node.id, { fromSide: side }));
    selected = new Set([node.id]);
    commit();
    startText(node.id, true);
  },
  end({ edge, end, target, toSide }) {
    if (target) {
      edge[end] = target.id;
      if (toSide) edge[end + "Side"] = toSide; else delete edge[end + "Side"];
    }
    commit();
  }
};
// Dragging a topic up or down among its neighbors changes the order.
function reorder(item) {
  const row = childrenOf(doc, item.parent).filter(node => node.side === item.side).sort((a, b) => a.y + a.h / 2 - b.y - b.h / 2);
  const slots = doc.nodes.map((node, index) => row.includes(node) ? index : -1).filter(index => index >= 0);
  slots.forEach((slot, index) => { doc.nodes[slot] = row[index]; });
}
function cancel() {
  const was = action;
  action = null;
  if (was?.moved && ["move", "resize"].includes(was.type)) doc = JSON.parse(before);
  render();
}
canvas.addEventListener("pointerup", release);
canvas.addEventListener("pointercancel", release);
canvas.addEventListener("dblclick", event => {
  if (event.target.closest("#options, .zoom, #words")) return;
  const id = event.target.closest("[data-node]")?.dataset.node || event.target.closest("[data-edge]")?.dataset.edge;
  if (id) startText(id);
  else if (!mind() && !handleAt(toPage(event), event)) addShape("step", toPage(event));
});

// ---- Options for the selection ----

let optionsKey;
function placeOptions() {
  const nodes = nodesPicked(), edges = edgesPicked();
  options.hidden = Boolean(!nodes.length && !edges.length || editing || action?.moved);
  if (options.hidden) return;
  const key = JSON.stringify([doc.kind, nodes.map(({ id, shape, color, size, bold, folded, parent }) => [id, shape, color, size, bold, folded, Boolean(parent), childrenOf(doc, id).length]), edges]);
  if (key !== optionsKey) { optionsKey = key; buildOptions(nodes, edges); }
}
function buildOptions(nodes, edges) {
  const focused = options.contains(document.activeElement) && document.activeElement.dataset.key;
  const parts = [];
  const button = (key, text, run, label) => {
    const node = document.createElement("button");
    node.type = "button";
    node.textContent = text;
    node.dataset.key = key;
    if (label) { node.title = label; node.setAttribute("aria-label", label); }
    node.onclick = run;
    parts.push(node);
    return node;
  };
  const choice = (key, label, choices, value, run) => {
    const select = document.createElement("select");
    select.dataset.key = key;
    select.title = label;
    select.setAttribute("aria-label", label);
    for (const [id, title] of Object.entries(choices)) select.add(new Option(title, id));
    if (value === undefined) select.add(new Option("Mixed", ""), 0);
    select.value = value ?? "";
    select.onchange = () => { run(select.value); commit(); };
    parts.push(select);
  };
  const same = (list, field) => list.every(item => item[field] === list[0][field]) ? list[0][field] : undefined;
  if (mind() && nodes.length === 1) {
    button("child", "Add topic", () => addTopic(nodes[0]), "Add a topic below this one (Tab)");
    if (nodes[0].parent) button("beside", "Add beside", () => addBeside(nodes[0]), "Add a topic beside this one (Enter)");
    if (nodes[0].parent && childrenOf(doc, nodes[0].id).length) {
      button("fold", nodes[0].folded ? "Show branch" : "Hide branch", () => { if (nodes[0].folded) delete nodes[0].folded; else nodes[0].folded = true; commit(); });
    }
  }
  if (nodes.length) {
    const colors = document.createElement("div");
    colors.className = "colors";
    for (const [id, { title, fill, line }] of Object.entries(palette)) {
      const dot = button("color-" + id, "", () => {
        for (const node of nodesPicked()) {
          // A branch keeps one color, so its topics stay easy to tell apart.
          for (const item of mind() && node.parent ? branchOf(doc, node.id).map(find) : [node]) item.color = id;
        }
        commit();
      }, title);
      dot.style.cssText = `background:${fill};border-color:${line}`;
      dot.setAttribute("aria-pressed", String(nodes.every(node => node.color === id)));
      colors.append(parts.pop());
    }
    parts.push(colors);
    if (!mind()) choice("shape", "Shape", Object.fromEntries(Object.entries(shapes).map(([id, { title }]) => [id, title])), same(nodes, "shape"), value => {
      for (const node of nodesPicked()) { node.shape = value; grow(node); }
    });
    choice("size", "Text size", textSizes, same(nodes, "size"), value => { for (const node of nodesPicked()) { node.size = Number(value); grow(node); } });
    const bold = nodes.every(node => node.bold);
    button("bold", "B", () => { for (const node of nodesPicked()) { if (bold) delete node.bold; else { node.bold = true; grow(node); } } commit(); }, "Bold (Ctrl+B)").setAttribute("aria-pressed", String(bold));
  } else {
    if (edges.length === 1) button("label", edges[0].text ? "Edit label" : "Add label", () => startText(edges[0].id));
    choice("line", "Line", lineStyles, same(edges, "line"), value => { for (const edge of edgesPicked()) edge.line = value; });
    choice("arrow", "Arrowheads", arrowStyles, same(edges, "arrow"), value => { for (const edge of edgesPicked()) edge.arrow = value; });
    const dashed = edges.every(edge => edge.dashed);
    button("dashed", "Dashed", () => { for (const edge of edgesPicked()) { if (dashed) delete edge.dashed; else edge.dashed = true; } commit(); }).setAttribute("aria-pressed", String(dashed));
  }
  if (selected.size === 1 && nodes.length) button("text", "Edit text", () => startText(nodes[0].id));
  if (nodes.length && !mind()) button("copy", "Duplicate", duplicate, "Duplicate (Ctrl+D)");
  if (!mind() || nodes.some(node => node.parent)) button("delete", "Delete", removePicked, "Delete (Del)");
  options.replaceChildren(...parts);
  if (focused) options.querySelector('[data-key="' + focused + '"]')?.focus();
}

function removePicked() {
  finishText();
  let gone = new Set(selected), next;
  if (mind()) {
    const picked = nodesPicked().filter(node => node.parent);
    next = picked[0]?.parent;
    gone = new Set(picked.flatMap(node => branchOf(doc, node.id)));
  }
  if (!gone.size) return;
  doc.nodes = doc.nodes.filter(node => !gone.has(node.id));
  doc.edges = doc.edges.filter(edge => !gone.has(edge.id) && !gone.has(edge.from) && !gone.has(edge.to));
  selected = new Set(next && find(next) ? [next] : []);
  commit();
  canvas.focus({ preventScroll: true });
}

// ---- Copy, paste and duplicate ----

function copied() {
  const nodes = nodesPicked(), ids = new Set(nodes.map(node => node.id));
  return JSON.parse(JSON.stringify({ kind: "flow", nodes, edges: doc.edges.filter(edge => ids.has(edge.from) && ids.has(edge.to)) }));
}
function insert(items, shift) {
  const ids = new Map(items.nodes.map(node => [node.id, uid()]));
  const nodes = items.nodes.map(({ parent, side, folded, ...node }) => ({ ...node, id: ids.get(node.id), x: node.x + shift.x, y: node.y + shift.y }));
  doc.nodes.push(...nodes);
  doc.edges.push(...items.edges.map(edge => ({ ...edge, id: uid(), from: ids.get(edge.from), to: ids.get(edge.to) })));
  selected = new Set(nodes.map(node => node.id));
  commit();
}
function duplicate() {
  if (nodesPicked().length && !mind()) insert(copied(), { x: 28, y: 28 });
}
function copy() {
  if (!nodesPicked().length) return;
  // Kept in this browser, so shapes can be pasted into another diagram.
  try { localStorage.setItem(clipboardKey, JSON.stringify(copied())); } catch { /* Nothing to paste later. */ }
}
function paste() {
  if (mind()) return;
  let items;
  try { items = clean(JSON.parse(localStorage.getItem(clipboardKey))); } catch { return; }
  if (!items.nodes.length) return;
  const left = Math.min(...items.nodes.map(node => node.x)), top = Math.min(...items.nodes.map(node => node.y));
  const at = toScreen({ x: left, y: top }), seen = at.x > 0 && at.y > 0 && at.x < canvas.clientWidth - 60 && at.y < canvas.clientHeight - 60;
  let shift = { x: 28, y: 28 };
  if (!seen) shift = { x: middle().x - left - 80, y: middle().y - top - 40 };
  while (doc.nodes.some(node => Math.abs(node.x - left - shift.x) < 4 && Math.abs(node.y - top - shift.y) < 4)) shift = { x: shift.x + 28, y: shift.y + 28 };
  insert(items, shift);
}

// ---- Keyboard ----

let spaceDown = false;
addEventListener("keyup", event => { if (event.key === " ") { spaceDown = false; canvas.classList.remove("panning"); } });
addEventListener("blur", () => { spaceDown = false; canvas.classList.remove("panning"); });

function nearest(from, key) {
  const way = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[key];
  let best;
  for (const node of visible(doc)) {
    if (node === from) continue;
    const dx = node.x + node.w / 2 - from.x - from.w / 2, dy = node.y + node.h / 2 - from.y - from.h / 2;
    const ahead = dx * way[0] + dy * way[1], aside = Math.abs(dx * way[1]) + Math.abs(dy * way[0]);
    if (ahead > 4 && (!best || ahead + aside * 2 < best.far)) best = { node, far: ahead + aside * 2 };
  }
  return best?.node;
}
function pick(node) {
  selected = new Set([node.id]);
  render();
  reveal(node);
  announce();
}
canvas.addEventListener("keydown", event => {
  if (event.target !== canvas) return;
  const { key } = event, control = event.ctrlKey || event.metaKey, letter = key.toLowerCase();
  const handled = () => { event.preventDefault(); return true; };
  if (control && !event.altKey) {
    if (letter === "z") { handled(); if (event.shiftKey) redo(); else undo(); }
    else if (letter === "y") { handled(); redo(); }
    else if (letter === "a") { handled(); selected = new Set([...visible(doc), ...doc.edges].map(item => item.id)); render(); announce(); }
    else if (letter === "d") { handled(); duplicate(); }
    else if (letter === "c") { handled(); copy(); }
    else if (letter === "x") { handled(); copy(); removePicked(); }
    else if (letter === "v") { handled(); paste(); }
    else if (letter === "b" && nodesPicked().length) { handled(); options.querySelector('[data-key="bold"]')?.click(); }
    else if (key === "=" || key === "+") { handled(); zoomTo(camera.zoom * 1.25); }
    else if (key === "-") { handled(); zoomTo(camera.zoom / 1.25); }
    else if (key === "0") { handled(); fit(); }
    return;
  }
  if (event.altKey) return;
  const one = selected.size === 1 && find([...selected][0]);
  if (key === "Delete" || key === "Backspace") { handled(); removePicked(); }
  else if (key === "Escape") {
    // A second Escape lets the Tab key leave the canvas again.
    if (action?.moved) cancel();
    else if (selected.size) { selected = new Set(); render(); }
  } else if (key === "Tab" && topic() && !event.shiftKey) { handled(); addTopic(topic()); }
  else if (key === "Tab" && !mind() && selected.size) {
    const index = doc.nodes.findIndex(node => selected.has(node.id)) + (event.shiftKey ? -1 : 1);
    if (doc.nodes[index]) { handled(); pick(doc.nodes[index]); }
    else selected = new Set(), render();
  } else if (key === "Enter") {
    handled();
    if (topic()) addBeside(topic());
    else if (one) startText(one.id);
    else if (visible(doc).length) pick(visible(doc)[0]);
  } else if (key === "F2" && one) { handled(); startText(one.id); }
  else if (key.startsWith("Arrow")) {
    handled();
    if (mind()) { const next = nearest(topic() || rootOf(doc), key); if (next) pick(next); return; }
    const picked = nodesPicked(), far = event.shiftKey ? 20 : 4;
    const dx = { ArrowLeft: -far, ArrowRight: far }[key] || 0, dy = { ArrowUp: -far, ArrowDown: far }[key] || 0;
    if (!picked.length) { camera.x -= dx * 10; camera.y -= dy * 10; return place(); }
    for (const node of picked) { node.x += dx; node.y += dy; }
    commit();
  } else if (key === " " && !one) { handled(); spaceDown = true; canvas.classList.add("panning"); }
  else if (key.length === 1 && one && !event.isComposing) {
    // Typing over a selected shape replaces its text.
    handled();
    startText(one.id);
    words.value = key === " " ? "" : key;
    words.oninput();
  }
});
byId("undo").onclick = undo;
byId("redo").onclick = redo;
byId("canvas-help").textContent = "Press Enter to pick a shape. Use Tab to move between shapes, type to change the text, and press Delete to remove. In a mind map, arrow keys move between topics, Tab adds a topic below and Enter adds one beside.";

function announce() {
  const item = selected.size === 1 && find([...selected][0]);
  byId("announce").textContent = selected.size > 1 ? selected.size + " items selected" : !item ? "" :
    isNode(item) ? (mind() ? "Topic" : shapes[item.shape].title) + ": " + (item.text || "no text")
      : "Arrow from " + (find(item.from).text || "a shape") + " to " + (find(item.to).text || "a shape") + (item.text ? ", labeled " + item.text : "");
}
