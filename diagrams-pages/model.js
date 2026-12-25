// What a diagram is and how it is drawn. The editor, the pictures people download, and the
// Insert diagram window in Document and Presentation all use this one file, so they always match.

// Pastel colors that stay readable when printed. Index 0 is plain white.
export const palette = {
  white: { title: "White", fill: "#ffffff", line: "#50665e" },
  gray: { title: "Gray", fill: "#eceeec", line: "#76827c" },
  green: { title: "Green", fill: "#dcefe3", line: "#2e7d5b" },
  blue: { title: "Blue", fill: "#dbe9f8", line: "#2f6da8" },
  purple: { title: "Purple", fill: "#e8e0f5", line: "#7450a8" },
  pink: { title: "Pink", fill: "#f8dee6", line: "#b0476b" },
  orange: { title: "Orange", fill: "#fbe5cf", line: "#b8691a" },
  yellow: { title: "Yellow", fill: "#fcf3c5", line: "#94780c" },
  dark: { title: "Dark green", fill: "#19594a", line: "#104639", text: "#ffffff" }
};
export const branchColors = ["green", "blue", "orange", "purple", "pink", "yellow"];
export const shapes = {
  step: { title: "Step", w: 150, h: 64 },
  pill: { title: "Start or end", w: 140, h: 52 },
  decision: { title: "Decision", w: 160, h: 104 },
  data: { title: "Input or output", w: 160, h: 64 },
  document: { title: "Document", w: 150, h: 78 },
  database: { title: "Database", w: 120, h: 92 },
  circle: { title: "Circle", w: 92, h: 92 },
  note: { title: "Note", w: 150, h: 84, color: "yellow" },
  text: { title: "Text", w: 140, h: 36 }
};
export const lineStyles = { elbow: "Square corners", curve: "Curved", straight: "Straight" };
export const arrowStyles = { end: "One arrow", both: "Both ends", none: "No arrow" };
export const textSizes = { 12: "Small", 14: "Normal", 18: "Large", 24: "Extra large" };
export const FONT = "Arial, Helvetica, sans-serif";
const INK = "#172b26";
const LIMIT = 1500; // items in one diagram
export const uid = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), byte => byte.toString(16).padStart(2, "0")).join("");
const own = (table, key) => Object.hasOwn(table, key);
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

// ---- Reading a saved diagram ----

// Copies only known settings, because the file could have been changed outside CM Apps.
export function clean(value) {
  if (!value || typeof value !== "object" || !Array.isArray(value.nodes)) throw new Error("This file isn’t a CM Apps diagram.");
  const kind = value.kind === "mind" ? "mind" : "flow";
  const number = (item, fallback, low, high) => Number.isFinite(item) ? clamp(item, low, high) : fallback;
  const text = item => typeof item === "string" ? item.slice(0, 2000) : "";
  const id = item => typeof item === "string" && /^[\w-]{1,40}$/.test(item);
  const nodes = new Map();
  for (const item of value.nodes.slice(0, LIMIT)) {
    if (!item || !id(item.id) || nodes.has(item.id)) continue;
    const shape = own(shapes, item.shape) ? item.shape : "step";
    const node = { id: item.id, x: number(item.x, 0, -1e5, 1e5), y: number(item.y, 0, -1e5, 1e5),
      w: number(item.w, shapes[shape].w, 30, 3000), h: number(item.h, shapes[shape].h, 20, 3000), shape, text: text(item.text),
      color: own(palette, item.color) ? item.color : "white", size: own(textSizes, item.size) ? Number(item.size) : 14 };
    if (item.bold === true) node.bold = true;
    if (kind === "mind") {
      if (id(item.parent)) node.parent = item.parent;
      if (item.side === "left") node.side = "left";
      if (item.folded === true) node.folded = true;
    }
    nodes.set(node.id, node);
  }
  if (kind === "mind") {
    // Every topic must lead back to the one main topic.
    const root = [...nodes.values()].find(node => !node.parent) || [...nodes.values()][0];
    for (const node of nodes.values()) {
      if (node === root) { delete node.parent; continue; }
      const seen = new Set([node.id]);
      let above = nodes.get(node.parent);
      while (above && above !== root && !seen.has(above.id)) { seen.add(above.id); above = nodes.get(above.parent); }
      if (above !== root) node.parent = root.id;
    }
  }
  const edges = [];
  const used = new Set();
  for (const item of kind === "flow" && Array.isArray(value.edges) ? value.edges.slice(0, LIMIT) : []) {
    if (!item || !id(item.id) || used.has(item.id) || !nodes.has(item.from) || !nodes.has(item.to) || item.from === item.to) continue;
    used.add(item.id);
    const edge = { id: item.id, from: item.from, to: item.to, text: text(item.text).slice(0, 200),
      line: own(lineStyles, item.line) ? item.line : "elbow", arrow: own(arrowStyles, item.arrow) ? item.arrow : "end" };
    if (item.dashed === true) edge.dashed = true;
    if (own(sides, item.fromSide)) edge.fromSide = item.fromSide;
    if (own(sides, item.toSide)) edge.toSide = item.toSide;
    edges.push(edge);
  }
  return { v: 1, kind, nodes: [...nodes.values()], edges };
}

export function newNode(shape, values = {}) {
  const { w, h, color = "white" } = shapes[shape];
  return { id: uid(), x: 0, y: 0, w, h, shape, text: "", color, size: 14, ...values };
}

export function template(kind, line = "elbow") {
  if (kind === "mind") {
    const root = newNode("step", { text: "Main topic", color: "dark", size: 18, bold: true });
    const topics = ["First idea", "Second idea", "Third idea", "Fourth idea"].map((text, index) =>
      newNode("step", { parent: root.id, text, color: branchColors[index], ...(index > 1 && { side: "left" }) }));
    return arrange({ v: 1, kind: "mind", nodes: [root, ...topics], edges: [] });
  }
  if (kind !== "flow") return { v: 1, kind: "flow", nodes: [], edges: [] };
  const place = (shape, x, y, text, color) => {
    const node = newNode(shape, { text, ...(color && { color }) });
    return { ...node, x: x - node.w / 2, y: y - node.h / 2 };
  };
  const start = place("pill", 0, 0, "Start", "green");
  const first = place("step", 0, 120, "First step", "blue");
  const choice = place("decision", 0, 260, "Ready?", "yellow");
  const fix = place("step", 240, 260, "Make changes", "orange");
  const end = place("pill", 0, 400, "Finish", "green");
  const join = (from, to, values = {}) => ({ id: uid(), from: from.id, to: to.id, text: "", line, arrow: "end", ...values });
  return { v: 1, kind: "flow", nodes: [start, first, choice, fix, end], edges: [join(start, first), join(first, choice),
    join(choice, end, { text: "Yes" }), join(choice, fix, { text: "No", fromSide: "right", toSide: "left" }),
    join(fix, first, { fromSide: "top", toSide: "right" })] };
}

// ---- Text ----

let context;
const widths = new Map();
export function textWidth(text, size, bold) {
  const key = size + (bold ? "b" : "n") + text;
  if (widths.has(key)) return widths.get(key);
  context ||= globalThis.document?.createElement("canvas").getContext("2d");
  if (context) context.font = (bold ? "bold " : "") + size + "px " + FONT;
  const width = context ? context.measureText(text).width : text.length * size * (bold ? .58 : .53);
  if (widths.size > 20000) widths.clear();
  widths.set(key, width);
  return width;
}

export function wrap(text, room, size, bold) {
  const lines = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    for (const word of paragraph.split(/(?<=\s)/)) {
      if (!line || textWidth((line + word).trimEnd(), size, bold) <= room) line += word;
      else { lines.push(line.trimEnd()); line = word; }
      // A long word breaks wherever the shape ends.
      while (textWidth(line.trimEnd(), size, bold) > room && line.trimEnd().length > 1) {
        let cut = line.length - 1;
        while (cut > 1 && textWidth(line.slice(0, cut), size, bold) > room) cut--;
        lines.push(line.slice(0, cut));
        line = line.slice(cut);
      }
    }
    lines.push(line.trimEnd());
  }
  return lines;
}

// The part of each shape that text fits in, as shares of its width and height.
const inner = { decision: [.62, .5], circle: [.72, .7], data: [.74, 1], pill: [.84, 1], database: [1, .7], document: [1, .8] };
const LINE = 1.3;
function room(node) {
  const [across, down] = inner[node.shape] || [1, 1];
  return { across: Math.max(12, node.w * across - (node.shape === "text" ? 8 : 20)), down };
}
export const linesOf = node => node.text ? wrap(node.text, room(node).across, node.size, node.bold) : [];
export function neededHeight(node) {
  const { down } = room(node);
  return Math.ceil((Math.max(1, linesOf(node).length) * node.size * LINE + (node.shape === "text" ? 6 : 16)) / down);
}
// Shapes grow to hold their text. They keep their top edge, so arrows above don't move.
export function grow(node) { node.h = Math.max(node.h, neededHeight(node)); return node; }

// ---- Mind maps ----

const GAP = { x: 56, y: 14 };
export const childrenOf = (doc, id) => doc.nodes.filter(node => node.parent === id);
export const rootOf = doc => doc.nodes.find(node => !node.parent);
export function depthOf(doc, node) {
  let depth = 0;
  const byId = new Map(doc.nodes.map(item => [item.id, item]));
  for (let at = node; at?.parent && depth < LIMIT; at = byId.get(at.parent)) depth++;
  return depth;
}
export function branchOf(doc, id) {
  const all = [id];
  for (let index = 0; index < all.length; index++) all.push(...childrenOf(doc, all[index]).map(node => node.id));
  return all;
}

// Puts every topic in its place around the main topic, which stays where it is.
export function arrange(doc) {
  const root = rootOf(doc);
  if (doc.kind !== "mind" || !root) return doc;
  const kids = new Map();
  for (const node of doc.nodes) if (node.parent) kids.set(node.parent, [...(kids.get(node.parent) || []), node]);
  const center = { x: root.x + root.w / 2, y: root.y + root.h / 2 };
  const measure = (node, depth) => {
    const widest = depth ? 220 : 280;
    const pad = depth > 1 ? 22 : 32;
    const words = Math.max(...(node.text || "Topic").split("\n").map(line => textWidth(line, node.size, node.bold)));
    node.shape = "step";
    node.w = Math.ceil(clamp(words + pad, 60, widest));
    node.h = Math.ceil(linesOf(node).length * node.size * LINE + (depth ? 16 : 28)) || 34;
    node.h = Math.max(node.h, depth ? 32 : 52);
    for (const child of kids.get(node.id) || []) {
      if (depth) { if (node.side) child.side = node.side; else delete child.side; }
      measure(child, depth + 1);
    }
  };
  measure(root, 0);
  const shown = node => node.folded ? [] : kids.get(node.id) || [];
  const tall = new Map();
  const height = nodes => nodes.reduce((sum, node) => sum + size(node), 0) + GAP.y * Math.max(0, nodes.length - 1);
  const size = node => {
    if (!tall.has(node)) tall.set(node, Math.max(node.h, height(shown(node))));
    return tall.get(node);
  };
  const place = (nodes, edge, middle, left) => {
    let y = middle - height(nodes) / 2;
    for (const node of nodes) {
      node.x = left ? edge - node.w : edge;
      node.y = y + size(node) / 2 - node.h / 2;
      place(shown(node), left ? node.x - GAP.x : node.x + node.w + GAP.x, y + size(node) / 2, left);
      y += size(node) + GAP.y;
    }
  };
  root.x = center.x - root.w / 2;
  root.y = center.y - root.h / 2;
  delete root.folded;
  for (const left of [false, true]) {
    place(shown(root).filter(node => (node.side === "left") === left), left ? root.x - GAP.x - 10 : root.x + root.w + GAP.x + 10, center.y, left);
  }
  return doc;
}

// The topics and shapes on the page. Folded branches keep their topics but don't show them.
export function visible(doc) {
  if (doc.kind !== "mind") return doc.nodes;
  const hidden = new Set(doc.nodes.filter(node => node.folded).flatMap(node => branchOf(doc, node.id).slice(1)));
  return hidden.size ? doc.nodes.filter(node => !hidden.has(node.id)) : doc.nodes;
}

// ---- Arrows ----

export const sides = { top: [0, -1], right: [1, 0], bottom: [0, 1], left: [-1, 0] };
const opposite = { top: "bottom", bottom: "top", left: "right", right: "left" };
export function anchor(node, side) {
  const [dx, dy] = sides[side];
  // The slanted ends of this shape sit inside its box.
  const inset = node.shape === "data" && dx ? Math.min(20, node.w / 5) / 2 : 0;
  return { x: node.x + node.w / 2 + dx * (node.w / 2 - inset), y: node.y + node.h / 2 + dy * node.h / 2 };
}

// Which sides an arrow uses when nobody chose them.
export function sidesFor(from, to, fromSide, toSide) {
  const across = Math.max(to.x - from.x - from.w, from.x - to.x - to.w);
  const down = Math.max(to.y - from.y - from.h, from.y - to.y - to.h);
  const right = to.x + to.w / 2 >= from.x + from.w / 2, below = to.y + to.h / 2 >= from.y + from.h / 2;
  const auto = down >= Math.min(24, across) && down > -8 ? (below ? "bottom" : "top") : right ? "right" : "left";
  return [fromSide || (toSide ? closest(from, anchor(to, toSide)) : auto), toSide || (fromSide ? closest(to, anchor(from, fromSide)) : opposite[auto])];
}
export function closest(node, point) {
  return Object.keys(sides).reduce((best, side) => {
    const spot = anchor(node, side);
    const away = Math.hypot(spot.x - point.x, spot.y - point.y);
    return !best || away < best.away ? { side, away } : best;
  }, null).side;
}

const ROOM = 20;
const crosses = (box, a, b, pad) => Math.max(a.x, b.x) > box.x - pad && Math.min(a.x, b.x) < box.x + box.w + pad &&
  Math.max(a.y, b.y) > box.y - pad && Math.min(a.y, b.y) < box.y + box.h + pad;

// The shortest path with square corners and few turns that stays off the shapes.
function elbow(from, to, fromSide, toSide, boxes) {
  const p = anchor(from, fromSide), q = anchor(to, toSide), out = sides[fromSide], back = sides[toSide];
  const gap = out[0] === -back[0] && out[1] === -back[1] ? (q.x - p.x) * out[0] + (q.y - p.y) * out[1] : -1;
  const stub = gap > 0 ? Math.min(ROOM, gap / 2) : ROOM;
  const s = { x: p.x + out[0] * stub, y: p.y + out[1] * stub }, e = { x: q.x + back[0] * stub, y: q.y + back[1] * stub };
  const middle = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
  const all = [from, to, ...boxes];
  const line = (axis, side) => [...new Set([s[axis], e[axis], middle[axis], ...all.flatMap(box => [box[axis] - ROOM, box[axis] + box[side] + ROOM])]
    .map(value => Math.round(value * 10) / 10))].sort((a, b) => a - b);
  const xs = line("x", "w"), ys = line("y", "h");
  const at = (list, value) => list.reduce((best, item, index) => Math.abs(item - value) < Math.abs(list[best] - value) ? index : best, 0);
  const start = [at(xs, s.x), at(ys, s.y)], goal = [at(xs, e.x), at(ys, e.y)];
  const directions = [[0, -1], [1, 0], [0, 1], [-1, 0]];
  const facing = ([dx, dy]) => directions.findIndex(([x, y]) => x === dx && y === dy);
  const key = (x, y, d) => (y * xs.length + x) * 4 + d;
  const last = facing([-back[0], -back[1]]);
  const cost = new Map([[key(...start, facing(out)), 0]]), previous = new Map(), done = new Set();
  const open = [[0, ...start, facing(out)]];
  let found;
  while (open.length) {
    let best = 0;
    for (let index = 1; index < open.length; index++) if (open[index][0] < open[best][0]) best = index;
    const [spent, x, y, d] = open.splice(best, 1)[0];
    const here = key(x, y, d);
    if (done.has(here)) continue;
    done.add(here);
    if (x === goal[0] && y === goal[1] && d === last) { found = here; break; }
    directions.forEach(([dx, dy], next) => {
      if ((next + 2) % 4 === d) return;
      const turn = next === d ? 0 : 60;
      if (x === goal[0] && y === goal[1] && next === last) return step(key(x, y, next), spent + turn, x, y, next);
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= xs.length || ny >= ys.length) return;
      const a = { x: xs[x], y: ys[y] }, b = { x: xs[nx], y: ys[ny] };
      if (all.some((box, index) => crosses(box, a, b, index < 2 ? -.5 : 4))) return;
      // Among equal paths, prefer the one that turns halfway.
      const off = turn && (dx ? Math.abs(b.y - middle.y) : Math.abs(b.x - middle.x)) * .02;
      step(key(nx, ny, next), spent + turn + off + Math.abs(b.x - a.x) + Math.abs(b.y - a.y), nx, ny, next);
    });
    function step(id, total, nx, ny, next) {
      if (total >= (cost.get(id) ?? Infinity)) return;
      cost.set(id, total);
      previous.set(id, here);
      open.push([total, nx, ny, next]);
    }
  }
  if (found === undefined) return null;
  const path = [];
  for (let id = found; id !== undefined; id = previous.get(id)) {
    const cell = Math.floor(id / 4);
    path.unshift({ x: xs[cell % xs.length], y: ys[Math.floor(cell / xs.length)] });
  }
  return straighten([p, ...path, q]);
}

// Drops repeated points and points in the middle of a straight run.
function straighten(points) {
  const near = (a, b) => Math.abs(a - b) < .6;
  const result = [];
  for (const point of points) {
    if (result.length && near(result.at(-1).x, point.x) && near(result.at(-1).y, point.y)) continue;
    const [a, b] = result.slice(-2);
    if (b && ((near(a.x, b.x) && near(b.x, point.x)) || (near(a.y, b.y) && near(b.y, point.y)))) result.pop();
    result.push(point);
  }
  return result;
}

const routes = new Map();
// The points an arrow passes through, and where its label goes.
export function route(doc, edge, nodes = new Map(doc.nodes.map(node => [node.id, node]))) {
  const from = nodes.get(edge.from), to = nodes.get(edge.to);
  const [fromSide, toSide] = sidesFor(from, to, edge.fromSide, edge.toSide);
  const p = anchor(from, fromSide), q = anchor(to, toSide);
  if (edge.line === "straight") return { points: [p, q], label: { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 } };
  if (edge.line === "curve") {
    const pull = Math.max(30, Math.min(160, Math.hypot(q.x - p.x, q.y - p.y) / 2));
    const a = { x: p.x + sides[fromSide][0] * pull, y: p.y + sides[fromSide][1] * pull };
    const b = { x: q.x + sides[toSide][0] * pull, y: q.y + sides[toSide][1] * pull };
    const middle = axis => (p[axis] + 3 * a[axis] + 3 * b[axis] + q[axis]) / 8;
    return { points: [p, a, b, q], curve: true, label: { x: middle("x"), y: middle("y") } };
  }
  const box = ({ x, y, w, h, shape }) => [x, y, w, h, shape];
  const others = doc.nodes.filter(node => node !== from && node !== to && node.shape !== "text");
  const key = JSON.stringify([box(from), box(to), fromSide, toSide]);
  let saved = routes.get(key);
  // Go around other shapes only when the direct path runs into them.
  const blocking = points => others.filter(node => points.some((point, index) => index && crosses(node, points[index - 1], point, 2)));
  if (!saved) {
    saved = elbow(from, to, fromSide, toSide, []) || [p, q];
    if (routes.size > 4000) routes.clear();
    routes.set(key, saved);
  }
  let points = saved;
  const avoid = new Set();
  for (let attempt = 0; attempt < 4; attempt++) {
    const hits = blocking(points).filter(node => !avoid.has(node));
    if (!hits.length) break;
    hits.forEach(node => avoid.add(node));
    const around = [...avoid];
    const longer = key + JSON.stringify(around.map(box));
    const next = routes.get(longer) || elbow(from, to, fromSide, toSide, around);
    if (!next) break;
    routes.set(longer, next);
    points = next;
  }
  return { points, label: halfway(points) };
}

function halfway(points) {
  const long = points.slice(1).map((point, index) => Math.hypot(point.x - points[index].x, point.y - points[index].y));
  let left = long.reduce((sum, value) => sum + value, 0) / 2;
  for (const [index, value] of long.entries()) {
    if (left <= value && value) {
      const share = left / value, a = points[index], b = points[index + 1];
      return { x: a.x + (b.x - a.x) * share, y: a.y + (b.y - a.y) * share };
    }
    left -= value;
  }
  return points[0];
}

// ---- Drawing ----

const escapes = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
// XML has no way to write control characters, so one would make the whole picture unreadable.
export const escape = text => String(text).replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, "").replace(/[&<>"]/g, mark => escapes[mark]);
const n = value => Math.round(value * 100) / 100;

function outline({ x, y, w, h, shape }) {
  const X = share => n(x + w * share), Y = share => n(y + h * share);
  const box = radius => `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" rx="${n(radius)}"/>`;
  if (shape === "pill") return box(Math.min(w, h) / 2);
  if (shape === "decision") return `<path d="M${X(.5)} ${Y(0)}L${X(1)} ${Y(.5)}L${X(.5)} ${Y(1)}L${X(0)} ${Y(.5)}Z" stroke-linejoin="round"/>`;
  if (shape === "circle") return `<ellipse cx="${X(.5)}" cy="${Y(.5)}" rx="${n(w / 2)}" ry="${n(h / 2)}"/>`;
  if (shape === "data") {
    const slant = Math.min(20, w / 5);
    return `<path d="M${n(x + slant)} ${Y(0)}L${X(1)} ${Y(0)}L${n(x + w - slant)} ${Y(1)}L${X(0)} ${Y(1)}Z" stroke-linejoin="round"/>`;
  }
  if (shape === "document") return `<path d="M${X(0)} ${Y(0)}H${X(1)}V${Y(.88)}C${X(.75)} ${Y(.72)} ${X(.6)} ${Y(.84)} ${X(.5)} ${Y(.9)}S${X(.2)} ${Y(1.06)} ${X(0)} ${Y(.92)}Z" stroke-linejoin="round"/>`;
  if (shape === "database") {
    const lip = n(Math.min(14, h / 7)), rx = n(w / 2);
    return `<path d="M${X(0)} ${n(y + lip)}V${n(y + h - lip)}A${rx} ${lip} 0 0 0 ${X(1)} ${n(y + h - lip)}V${n(y + lip)}"/><ellipse cx="${X(.5)}" cy="${n(y + lip)}" rx="${rx}" ry="${lip}"/>`;
  }
  if (shape === "note") {
    const fold = Math.min(18, w / 4, h / 4);
    return `<path d="M${X(0)} ${Y(0)}H${n(x + w - fold)}L${X(1)} ${n(y + fold)}V${Y(1)}H${X(0)}Z" stroke-linejoin="round"/><path d="M${n(x + w - fold)} ${Y(0)}V${n(y + fold)}H${X(1)}" fill="none" stroke-linejoin="round"/>`;
  }
  if (shape === "text") return `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" fill="transparent" stroke="none"/>`;
  return box(Math.min(8, h / 6));
}

function words(node, color) {
  const lines = linesOf(node);
  if (!lines.length) return "";
  const step = node.size * LINE;
  // Text sits below the lid of a database and above the wave of a document.
  const shift = node.shape === "database" ? Math.min(14, node.h / 7) * .9 : node.shape === "document" ? -node.h * .06 : 0;
  const x = n(node.x + node.w / 2), top = node.y + node.h / 2 + shift - (lines.length - 1) * step / 2 + node.size * .35;
  return `<text text-anchor="middle" font-size="${node.size}"${node.bold ? ' font-weight="bold"' : ""} fill="${color}">` +
    lines.map((line, index) => `<tspan x="${x}" y="${n(top + index * step)}">${escape(line)}</tspan>`).join("") + "</text>";
}

function nodeMarkup(node, depth, editing) {
  const { fill, line, text = INK } = palette[node.color];
  const paint = depth > 1 ? ["#ffffff", INK] : [fill, text];
  return `<g data-node="${node.id}" fill="${paint[0]}" stroke="${line}" stroke-width="1.6">${outline(node)}` +
    `<g stroke="none">${editing === node.id ? "" : words(node, paint[1])}</g></g>`;
}

export function linePath({ points, curve }) {
  const at = point => n(point.x) + " " + n(point.y);
  if (curve) return `M${at(points[0])}C${at(points[1])} ${at(points[2])} ${at(points[3])}`;
  let path = "M" + at(points[0]);
  points.slice(1, -1).forEach((corner, index) => {
    const before = points[index], after = points[index + 2];
    const toward = point => {
      const away = Math.hypot(point.x - corner.x, point.y - corner.y) || 1, radius = Math.min(10, away / 2);
      return { x: corner.x + (point.x - corner.x) / away * radius, y: corner.y + (point.y - corner.y) / away * radius };
    };
    path += "L" + at(toward(before)) + "Q" + at(corner) + " " + at(toward(after));
  });
  return path + "L" + at(points.at(-1));
}

function head(tip, tail) {
  const long = Math.hypot(tip.x - tail.x, tip.y - tail.y) || 1, ux = (tip.x - tail.x) / long, uy = (tip.y - tail.y) / long;
  const side = turn => n(tip.x - ux * 10 - uy * 5 * turn) + " " + n(tip.y - uy * 10 + ux * 5 * turn);
  return `<path d="M${n(tip.x)} ${n(tip.y)}L${side(1)}L${side(-1)}Z" fill="${INK}" stroke="${INK}" stroke-width="1" stroke-linejoin="round"/>`;
}

const labelSize = text => ({ w: textWidth(text, 13) + 10, h: 19 });
function edgeMarkup(edge, drawn, editing) {
  const { points, label } = drawn, path = linePath(drawn);
  let text = "";
  if (edge.text && editing !== edge.id) {
    const { w, h } = labelSize(edge.text);
    text = `<rect x="${n(label.x - w / 2)}" y="${n(label.y - h / 2)}" width="${n(w)}" height="${h}" rx="4" fill="#ffffff"/>` +
      `<text x="${n(label.x)}" y="${n(label.y + 4.6)}" text-anchor="middle" font-size="13" fill="${INK}">${escape(edge.text)}</text>`;
  }
  return `<g data-edge="${edge.id}"><path class="reach" d="${path}" fill="none" stroke="transparent" stroke-width="16"/>` +
    `<path d="${path}" fill="none" stroke="${INK}" stroke-width="1.6"${edge.dashed ? ' stroke-dasharray="6 5"' : ""}/>` +
    (edge.arrow === "none" ? "" : head(points.at(-1), points.at(-2))) + (edge.arrow === "both" ? head(points[0], points[1]) : "") + text + "</g>";
}

function branchMarkup(node, parent) {
  const left = node.side === "left", y = n(node.y + node.h / 2), from = n(parent.parent ? (left ? parent.x : parent.x + parent.w) : parent.x + parent.w / 2);
  const start = n(parent.y + parent.h / 2), end = n(left ? node.x + node.w : node.x);
  const edge = parent.parent ? from : n(left ? parent.x : parent.x + parent.w), middle = n((edge + end) / 2);
  return `<path d="M${edge} ${start}C${middle} ${start} ${middle} ${y} ${end} ${y}" fill="none" stroke="${palette[node.color].line}" stroke-width="2"/>`;
}

// Everything on the page as SVG markup, with the area it covers.
export function draw(doc, editing) {
  const shown = visible(doc), nodes = new Map(doc.nodes.map(node => [node.id, node]));
  const area = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  const cover = (x, y) => {
    area.left = Math.min(area.left, x); area.right = Math.max(area.right, x);
    area.top = Math.min(area.top, y); area.bottom = Math.max(area.bottom, y);
  };
  const drawn = new Map();
  const lines = [], items = [];
  for (const node of shown) {
    cover(node.x, node.y);
    cover(node.x + node.w, node.y + node.h);
    const depth = doc.kind === "mind" ? depthOf(doc, node) : 0;
    if (node.parent) lines.push(branchMarkup(node, nodes.get(node.parent)));
    items.push(nodeMarkup(node, depth, editing));
    if (node.folded) {
      const x = n(node.side === "left" ? node.x - 14 : node.x + node.w + 14), y = n(node.y + node.h / 2), count = branchOf(doc, node.id).length - 1;
      items.push(`<g data-fold="${node.id}"><circle cx="${x}" cy="${y}" r="11" fill="#ffffff" stroke="${palette[node.color].line}" stroke-width="1.6"/>` +
        `<text x="${x}" y="${n(y + 4)}" text-anchor="middle" font-size="11" fill="${INK}">+${count}</text></g>`);
      cover(x - 12, y); cover(x + 12, y);
    }
  }
  for (const edge of doc.edges) {
    const path = route(doc, edge, nodes);
    drawn.set(edge.id, path);
    for (const point of path.points) cover(point.x, point.y);
    if (edge.text) {
      const { w, h } = labelSize(edge.text);
      cover(path.label.x - w / 2, path.label.y - h / 2); cover(path.label.x + w / 2, path.label.y + h / 2);
    }
    lines.push(edgeMarkup(edge, path, editing));
  }
  // Branches go behind topics. Arrows go in front, so their labels stay readable.
  const markup = doc.kind === "mind" ? lines.join("") + items.join("") : items.join("") + lines.join("");
  return { markup, routes: drawn, area: Number.isFinite(area.left) ? area : null };
}

// ---- Files and pictures ----

const PAD = 24;
export function picture(doc) {
  const { markup, area } = draw(doc);
  const { left, top, right, bottom } = area || { left: 0, top: 0, right: 200, bottom: 120 };
  const width = Math.ceil(right - left + PAD * 2), height = Math.ceil(bottom - top + PAD * 2);
  return { width, height, body: markup.replace(/<path class="reach"[^>]*\/>/g, ""), box: [n(left - PAD), n(top - PAD), width, height].join(" ") };
}

// A diagram is saved as an ordinary SVG picture with the editable diagram inside it.
export function toSvg(doc, editable = true) {
  const { width, height, body, box } = picture(doc);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${box}" font-family="${FONT}">` +
    (editable ? `<metadata id="cm-diagram">${escape(JSON.stringify(doc))}</metadata>` : "") +
    `<rect x="${box.split(" ")[0]}" y="${box.split(" ")[1]}" width="${width}" height="${height}" fill="#ffffff"/>${body}</svg>`;
}

// Reads only the diagram. The drawing in the file is never shown, so nothing in it can run.
export function fromSvg(text) {
  const file = new DOMParser().parseFromString(text, "image/svg+xml");
  const saved = file.getElementById("cm-diagram")?.textContent;
  let value;
  try { value = JSON.parse(saved); } catch { /* Not one of ours. */ }
  return arrange(clean(value));
}

export async function toPng(doc, scale = 2) {
  const { width, height } = picture(doc);
  // Browsers limit how large a picture can be, and phones have less room.
  const sized = Math.min(scale, 8000 / Math.max(width, height), Math.sqrt(16e6 / (width * height)));
  const image = new Image();
  image.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(toSvg(doc, false));
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(width * sized);
  canvas.height = Math.round(height * sized);
  canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("This diagram is too large to turn into a picture.");
  return { blob, width, height };
}
