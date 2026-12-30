// Shared by every Photo booth page: building the page, calling the service, links and QR codes.
import qrcode from "./qrcode.js";

const api = window.CM_BOOTH_API;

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

const phone = () => cmLayout.phone.matches;
async function reach(url, options) {
  try { return await fetch(url, { credentials: "omit", referrerPolicy: "no-referrer", ...options }); }
  catch { throw Object.assign(new Error("Could not reach Photo booth. Check your connection and try again."), { retry: true }); }
}
async function read(response) {
  const body = await response.json().catch(() => ({ error: "Could not reach Photo booth. Try again.", retry: true }));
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
// Gets a strip's picture. "small" is a preview for lists.
export async function picture(code, small) {
  const query = [small && "small", phone() && "phone"].filter(Boolean).join("&");
  const response = await reach(api + code + (query && "?" + query));
  if (!response.ok) await read(response);
  return response.blob();
}
// Shows a strip's picture in an <img> once it has loaded.
export function photo(code, alt, small = true) {
  const node = el("img", { alt, decoding: "async" });
  picture(code, small).then(blob => {
    node.src = URL.createObjectURL(blob);
    node.onload = () => URL.revokeObjectURL(node.src);
  }).catch(() => node.classList.add("missing"));
  return node;
}

export const link = (kind, code) => location.origin + location.pathname + "?" + kind + "=" + code;
export function newKey(size) {
  return Array.from(crypto.getRandomValues(new Uint8Array(size)), value => "abcdefghijklmnopqrstuvwxyz234567"[value % 32]).join("");
}

export function qrCode(text, label) {
  const code = qrcode(0, "M");
  code.addData(text);
  code.make();
  const size = code.getModuleCount(), scale = 8, edge = 4;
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
export const fileName = title => title.replace(/[\\/:*?"<>|]+/g, " ").trim() || "Photo booth";

// Colors the page for a booth's theme.
export function dress(node, theme) {
  for (const [name, value] of Object.entries(theme.stage)) node.style.setProperty("--booth-" + name, value);
  node.style.setProperty("--booth-font", theme.font);
}
export async function fullScreen() {
  try { await document.documentElement.requestFullscreen?.({ navigationUI: "hide" }); } catch { /* iPhones don't have it. */ }
}
export async function stayAwake() {
  const hold = () => navigator.wakeLock?.request("screen").catch(() => {});
  await hold();
  document.addEventListener("visibilitychange", () => { if (!document.hidden) hold(); });
}
