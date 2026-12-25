// The signature window: draw one, type one, or take it from a photo. Resolves with a transparent PNG.
import { INK } from "./engine.js";

const byId = id => document.getElementById(id);
const dialog = byId("signature-dialog"), pad = byId("pad"), status = byId("signature-status"), typed = byId("signature-name");
const hands = { "CM Great Vibes": "Flowing", "CM Caveat": "Casual" };
const key = (account, kind) => "cm-pdf.signature." + account + "." + kind;
let way = "draw", hand = "CM Great Vibes", strokes = [], photo = null, settle;

export const remembered = (account, kind) => { try { return localStorage.getItem(key(account, kind)); } catch { return null; } };
export function forget() {
  try { for (const name of Object.keys(localStorage)) if (name.startsWith("cm-pdf.signature.")) localStorage.removeItem(name); } catch { /* Nothing was kept. */ }
}

export function ask(kind, account, ink) {
  byId("signature-heading").textContent = kind === "initials" ? "Your initials" : "Your signature";
  status.textContent = "";
  strokes = [];
  photo = null;
  typed.value = "";
  byId("photo-preview").hidden = true;
  byId("signature-keep").checked = Boolean(remembered(account, kind));
  byId("inks").querySelector("[value=" + ink + "]").checked = true;
  choose("draw");
  dialog.returnValue = "";
  dialog.showModal();
  return new Promise(resolve => {
    settle = picture => {
      settle = null;
      if (picture) try {
        if (byId("signature-keep").checked) localStorage.setItem(key(account, kind), picture);
        else localStorage.removeItem(key(account, kind));
      } catch { /* It still works until the page closes. */ }
      dialog.close();
      resolve(picture);
    };
  });
}
dialog.addEventListener("close", () => settle?.(null));
dialog.querySelector("[data-close]").onclick = () => dialog.close();
dialog.querySelector("form").onsubmit = async event => {
  event.preventDefault();
  try {
    const picture = trim(way === "draw" ? strokes.length && pad : way === "type" ? typed.value.trim() && await written() : photo && paperless(photo));
    if (picture) return settle?.(picture);
    status.textContent = way === "photo" ? photo ? "No writing was found in that photo. Try one with more light." : "Choose a photo first." : way === "type" ? "Type your name first." : "Draw in the box first.";
  } catch (error) { status.textContent = error.message; }
};

const ink = () => INK[byId("inks").querySelector(":checked").value];
byId("inks").onchange = () => { redraw(); showHands(); if (photo) showPhoto(); };
function choose(next) {
  way = next;
  status.textContent = "";
  for (const button of byId("signature-ways").children) button.setAttribute("aria-pressed", button.dataset.way === way);
  for (const panel of dialog.querySelectorAll("[data-panel]")) panel.hidden = panel.dataset.panel !== way;
  redraw();
  if (way === "type") { showHands(); typed.focus(); }
}
for (const button of byId("signature-ways").children) button.onclick = () => choose(button.dataset.way);

// ---- Drawing ----

const brush = pad.getContext("2d", { willReadFrequently: true });
const spot = event => {
  const box = pad.getBoundingClientRect();
  return [(event.clientX - box.left) * pad.width / box.width, (event.clientY - box.top) * pad.height / box.height];
};
pad.onpointerdown = event => {
  if (event.button) return;
  event.preventDefault();
  pad.setPointerCapture(event.pointerId);
  const stroke = [spot(event)];
  strokes.push(stroke);
  status.textContent = "";
  redraw();
  pad.onpointermove = move => { for (const each of move.getCoalescedEvents?.().length ? move.getCoalescedEvents() : [move]) stroke.push(spot(each)); redraw(); };
  pad.onpointerup = pad.onpointercancel = () => { pad.onpointermove = null; };
};
byId("pad-clear").onclick = () => { strokes = []; redraw(); };
function redraw() {
  brush.clearRect(0, 0, pad.width, pad.height);
  brush.strokeStyle = brush.fillStyle = ink();
  brush.lineWidth = 9;
  brush.lineCap = brush.lineJoin = "round";
  for (const stroke of strokes) {
    brush.beginPath();
    brush.moveTo(...stroke[0]);
    if (stroke.length < 3) brush.lineTo(stroke.at(-1)[0] + .1, stroke.at(-1)[1]);
    for (let at = 1; at < stroke.length - 1; at++) {
      const [x, y] = stroke[at], [nextX, nextY] = stroke[at + 1];
      brush.quadraticCurveTo(x, y, (x + nextX) / 2, (y + nextY) / 2);
    }
    if (stroke.length > 2) brush.lineTo(...stroke.at(-1));
    brush.stroke();
  }
}

// ---- Typing ----

for (const [family, title] of Object.entries(hands)) {
  const button = document.createElement("button");
  button.type = "button";
  button.dataset.family = family;
  button.title = title;
  button.style.fontFamily = "'" + family + "', cursive";
  button.onclick = () => { hand = family; showHands(); };
  byId("hands").append(button);
}
function showHands() {
  for (const button of byId("hands").children) {
    button.textContent = typed.value.trim() || button.title;
    button.style.color = ink();
    button.setAttribute("aria-pressed", button.dataset.family === hand);
  }
}
typed.oninput = () => { status.textContent = ""; showHands(); };
async function written() {
  const font = "200px '" + hand + "', cursive", text = typed.value.trim();
  await document.fonts.load(font, text);
  const canvas = document.createElement("canvas"), context = canvas.getContext("2d", { willReadFrequently: true });
  context.font = font;
  canvas.width = Math.min(4000, context.measureText(text).width + 240);
  canvas.height = 480;
  context.font = font;
  context.fillStyle = ink();
  context.fillText(text, 120, 290, canvas.width - 240);
  return canvas;
}

// ---- A photo ----

byId("photo-choose").onclick = () => byId("photo").click();
byId("photo").onchange = async event => {
  const [file] = event.target.files;
  event.target.value = "";
  if (!file) return;
  status.textContent = "";
  try {
    const image = await createImageBitmap(file), scale = Math.min(1, 1400 / Math.max(image.width, image.height));
    photo = document.createElement("canvas");
    photo.width = Math.max(1, Math.round(image.width * scale));
    photo.height = Math.max(1, Math.round(image.height * scale));
    photo.getContext("2d", { willReadFrequently: true }).drawImage(image, 0, 0, photo.width, photo.height);
    image.close();
    showPhoto();
  } catch { photo = null; status.textContent = "That picture couldn’t be opened. Try a JPEG or PNG."; }
};
function showPhoto() {
  const picture = trim(paperless(photo));
  byId("photo-preview").hidden = !picture;
  if (picture) byId("photo-preview").firstElementChild.src = picture;
  else status.textContent = "No writing was found in that photo. Try one with more light.";
}
// Keeps what is clearly darker than the paper around it, so shadows on the paper don't show.
function paperless(source) {
  const { width, height } = source, canvas = document.createElement("canvas"), context = canvas.getContext("2d", { willReadFrequently: true });
  canvas.width = width;
  canvas.height = height;
  const { data } = source.getContext("2d").getImageData(0, 0, width, height);
  const light = new Float32Array(width * height);
  for (let at = 0; at < light.length; at++) {
    const see = data[at * 4 + 3] / 255;
    light[at] = (data[at * 4] * .299 + data[at * 4 + 1] * .587 + data[at * 4 + 2] * .114) * see + 255 * (1 - see);
  }
  // Running totals give the average around each point in one step.
  const wide = width + 1, sums = new Float64Array(wide * (height + 1)), reach = Math.max(8, Math.round(Math.max(width, height) / 16));
  for (let y = 0; y < height; y++) for (let x = 0, row = 0; x < width; x++) {
    row += light[y * width + x];
    sums[(y + 1) * wide + x + 1] = sums[y * wide + x + 1] + row;
  }
  const result = context.createImageData(width, height), [red, green, blue] = [1, 3, 5].map(at => parseInt(ink().slice(at, at + 2), 16));
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const left = Math.max(0, x - reach), right = Math.min(width, x + reach), top = Math.max(0, y - reach), low = Math.min(height, y + reach);
    const paper = (sums[low * wide + right] - sums[top * wide + right] - sums[low * wide + left] + sums[top * wide + left]) / ((right - left) * (low - top));
    const dark = (paper - light[y * width + x]) / Math.max(paper, 1), at = (y * width + x) * 4;
    result.data[at] = red; result.data[at + 1] = green; result.data[at + 2] = blue;
    result.data[at + 3] = Math.max(0, Math.min(1, (dark - .14) / .2)) * 255;
  }
  context.putImageData(result, 0, 0);
  return canvas;
}

// Cuts away the empty space around the writing. Null when there is none.
function trim(canvas) {
  if (!canvas) return null;
  const { width, height } = canvas, { data } = canvas.getContext("2d").getImageData(0, 0, width, height);
  let left = width, right = -1, top = height, low = -1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (data[(y * width + x) * 4 + 3] > 40) {
    left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); low = Math.max(low, y);
  }
  if (right < 0) return null;
  const pad = 6, cut = document.createElement("canvas");
  cut.width = right - left + 1 + pad * 2;
  cut.height = low - top + 1 + pad * 2;
  cut.getContext("2d").drawImage(canvas, left, top, right - left + 1, low - top + 1, pad, pad, right - left + 1, low - top + 1);
  return cut.toDataURL();
}
