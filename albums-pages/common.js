// Shared by every Shared album page: building the page, calling the service, photos, links and QR codes.
import qrcode from "./qrcode.js";

const api = window.CM_ALBUMS_API;

export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (value === undefined || value === null) continue;
    if (name in node) node[name] = value;
    else node.setAttribute(name, value);
  }
  node.append(...children.filter(child => child !== undefined && child !== null && child !== false));
  return node;
}
export const button = (text, onclick, className = "") => el("button", { type: "button", textContent: text, onclick, className });
export const plural = (count, word) => count + " " + word + (count === 1 ? "" : "s");
export const wait = time => new Promise(resolve => setTimeout(resolve, time));
export function newKey(size) {
  return Array.from(crypto.getRandomValues(new Uint8Array(size)), value => "abcdefghijklmnopqrstuvwxyz234567"[value % 32]).join("");
}

const phone = () => cmLayout.phone.matches;
async function reach(url, options) {
  try { return await fetch(url, { credentials: "omit", referrerPolicy: "no-referrer", ...options }); }
  catch { throw Object.assign(new Error("Could not reach Shared album. Check your connection and try again."), { retry: true }); }
}
async function read(response) {
  const body = await response.json().catch(() => ({ error: "Could not reach Shared album. Try again.", retry: true }));
  if (body.error) throw Object.assign(new Error(body.error), body);
  return body;
}
export async function post(action, value, token) {
  return read(await reach(api, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, value, token, phone: phone() }) }));
}
export async function upload(values) {
  const body = new FormData();
  for (const [name, value] of Object.entries({ ...values, phone: phone() })) body.append(name, value);
  return read(await reach(api + "upload", { method: "POST", body }));
}
export async function picture(code, id) {
  const response = await reach(api + code + "/" + id + (phone() ? "?phone" : ""));
  if (!response.ok) await read(response);
  return response.blob();
}

// ---- Previews ----

// Previews asked for close together arrive in one reply. Each comes after its length in 4 bytes.
const previews = new Map(), asked = [];
let timer;
async function fetchPreviews() {
  timer = undefined;
  const batch = asked.splice(0, 24).filter((item, index, all) => item.code === all[0].code || !asked.push(item));
  if (asked.length) timer = setTimeout(fetchPreviews, 0);
  try {
    const query = new URLSearchParams({ photos: batch.map(item => item.id).join(","), ...(phone() && { phone: "" }) });
    const response = await reach(api + batch[0].code + "/small?" + query);
    if (!response.ok) await read(response);
    const data = await response.arrayBuffer(), view = new DataView(data);
    let at = 0;
    for (const { done } of batch) {
      const size = view.getUint32(at);
      done(size ? URL.createObjectURL(new Blob([new Uint8Array(data, at + 4, size)], { type: "image/jpeg" })) : "");
      at += 4 + size;
    }
  } catch { for (const { done } of batch) done(""); }
}
function preview(code, id) {
  if (!previews.has(id)) {
    const url = new Promise(done => {
      asked.push({ code, id, done });
      timer ??= setTimeout(fetchPreviews, 40);
    });
    previews.set(id, url);
    // A preview that didn't arrive is asked for again next time.
    url.then(value => { if (!value) previews.delete(id); });
  }
  return previews.get(id);
}
const nearby = new IntersectionObserver(entries => {
  for (const { target, isIntersecting } of entries) if (isIntersecting) {
    nearby.unobserve(target);
    target.load();
  }
}, { rootMargin: "600px" });
// An <img> that loads a photo's preview when it is about to be on screen.
export function thumb(code, id, alt) {
  const node = el("img", { alt, decoding: "async", draggable: false });
  node.load = async tries => {
    const url = await preview(code, id);
    if (url) node.src = url;
    else if (!(tries > 2)) setTimeout(() => node.isConnected && node.load((tries || 0) + 1), 4000);
  };
  nearby.observe(node);
  return node;
}

// ---- Live updates ----

// Keeps a connection to the album. "news" gets each change, and "reload" runs when this page's link stopped working.
export function follow(code, news, reload) {
  let socket, tries = 0, over = false, beat;
  const stop = () => { over = true; clearInterval(beat); socket.close(); };
  const connect = () => {
    if (over) return;
    socket = new WebSocket(api.replace(/^http/, "ws") + code + "/live" + (phone() ? "?phone" : ""));
    let opened = false;
    socket.onopen = () => {
      opened = true;
      tries = 0;
      // Idle connections are cut after a while.
      beat = setInterval(() => socket.readyState === 1 && socket.send("ping"), 45000);
    };
    socket.onmessage = ({ data }) => {
      if (data === "pong") return;
      const change = JSON.parse(data);
      if (!change.ended) return news(change);
      stop();
      reload();
    };
    socket.onclose = () => {
      clearInterval(beat);
      if (over) return;
      tries += 1;
      setTimeout(connect, Math.min(2000 * 2 ** Math.min(tries, 5), 60000) * (opened ? .5 : 1) * (.7 + Math.random() * .6));
    };
  };
  connect();
  return stop;
}

// ---- Links ----

export const link = (kind, code) => location.origin + location.pathname + "?" + kind + "=" + code;
export function qrCode(text, label) {
  const code = qrcode(0, "M");
  code.addData(text);
  code.make();
  const size = code.getModuleCount(), scale = 10, edge = 4;
  const canvas = el("canvas", { className: "qr", width: (size + edge * 2) * scale, height: (size + edge * 2) * scale, role: "img", "aria-label": label });
  const paper = canvas.getContext("2d");
  paper.fillStyle = "#fff";
  paper.fillRect(0, 0, canvas.width, canvas.height);
  paper.fillStyle = "#000";
  for (let row = 0; row < size; row++) for (let column = 0; column < size; column++) {
    if (code.isDark(row, column)) paper.fillRect((column + edge) * scale, (row + edge) * scale, scale, scale);
  }
  return canvas;
}
export function download(blob, name) {
  const url = URL.createObjectURL(blob);
  el("a", { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
const two = value => String(value).padStart(2, "0");
export function photoName(title, person, time, number) {
  const date = new Date(time);
  return [title, [date.getFullYear(), two(date.getMonth() + 1), two(date.getDate())].join("-"), number, person].filter(Boolean).join(" ")
    .replace(/[\\/:*?"<>|]+/g, " ").trim() + ".jpg";
}
