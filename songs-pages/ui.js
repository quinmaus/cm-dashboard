// Shared by every page: building elements, calling the Song requests service, and the live connection.
import qrcode from "./qrcode.js";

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
export const button = (text, onclick, props = {}) => el("button", { type: "button", textContent: text, onclick, ...props });
export const plural = (count, word) => count.toLocaleString("en-US") + " " + word + (count === 1 ? "" : "s");
export const linkTo = (kind, id) => location.origin + "/?" + kind + "=" + id;

export async function post(action, value, token) {
  let response;
  try {
    response = await fetch(window.CM_SONGS_API, { method: "POST", credentials: "omit", referrerPolicy: "no-referrer",
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, value, token, phone: cmLayout.phone.matches }) });
  } catch { throw new Error("Could not reach Song requests. Check your connection and try again."); }
  if (!response.ok) throw new Error("Could not reach Song requests. Try again.");
  const body = await response.json();
  if (body.error) throw Object.assign(new Error(body.error), body);
  return body;
}

export async function work(control, feedback, run) {
  if (control.disabled) return;
  control.disabled = true;
  feedback.textContent = "";
  try { feedback.textContent = await run() || ""; }
  catch (error) { feedback.textContent = error.message; }
  finally { control.disabled = false; }
}

// Title and artist, as text only.
export const songName = ({ title, artist }) => el("span", { className: "song-name" }, el("strong", { textContent: title }), artist && el("span", { textContent: artist }));

// Replaces a list without dropping keyboard focus. Controls that should keep it have a data-key.
export function redraw(host, nodes) {
  const key = host.contains(document.activeElement) && document.activeElement.dataset.key;
  host.replaceChildren(...nodes);
  if (key) host.querySelector('[data-key="' + key + '"]')?.focus({ preventScroll: true });
}

// Keeps a live connection to an event. hello() returns what the page says about itself, receive() gets
// each update, and offline() hears whether the connection is down. Returns a function that ends it.
export function follow(id, { hello, receive, offline, ended }) {
  let socket, retry, checkIn, tries = 0, stopped = false, heard = 0;
  const address = window.CM_SONGS_API.replace(/^http/, "ws") + "event/" + id;
  const again = () => {
    clearTimeout(retry);
    if (!stopped) retry = setTimeout(open, Math.min(30000, 1000 * 2 ** tries++) * (.7 + Math.random() * .6));
  };
  async function open() {
    clearTimeout(retry);
    if (stopped) return;
    let first;
    try { first = await hello(); }
    catch (error) {
      if (error.message === "Sign in again.") { stop(); return ended(error); }
      offline(true);
      return again();
    }
    if (stopped) return;
    const mine = socket = new WebSocket(address);
    let problem;
    heard = Date.now();
    mine.onopen = () => mine.send(JSON.stringify(first));
    mine.onmessage = ({ data }) => {
      heard = Date.now();
      if (data === "pong" || mine !== socket) return;
      const update = JSON.parse(data);
      if (update.problem) { problem = update; return; }
      tries = 0;
      offline(false);
      receive(update);
    };
    mine.onclose = () => {
      if (mine !== socket || stopped) return;
      if (problem) { stop(); return ended(Object.assign(new Error(problem.problem), problem)); }
      offline(true);
      again();
    };
  }
  const beat = setInterval(() => {
    if (socket?.readyState !== 1) return;
    // A phone that slept or changed networks can hold on to a dead connection.
    if (Date.now() - heard > 70000) {
      const dead = socket;
      socket = undefined;
      dead.close();
      offline(true);
      return again();
    }
    socket.send("ping");
  }, 25000);
  checkIn = setInterval(async () => {
    const message = await hello().catch(() => null);
    if (message?.token && socket?.readyState === 1) socket.send(JSON.stringify(message));
  }, 240000);
  const wake = () => {
    if (document.hidden || stopped || socket?.readyState < 2 && Date.now() - heard < 30000) return;
    const old = socket;
    socket = undefined;
    old?.close();
    tries = 0;
    open();
  };
  document.addEventListener("visibilitychange", wake);
  addEventListener("online", wake);
  function stop() {
    stopped = true;
    clearTimeout(retry);
    clearInterval(beat);
    clearInterval(checkIn);
    document.removeEventListener("visibilitychange", wake);
    removeEventListener("online", wake);
    socket?.close();
  }
  open();
  return stop;
}

// The design and announcements that every app shows, for people who aren't signed in.
export function showDesign(banners = true) {
  cmSession.request("layout-get").then(result => {
    cmLayout.update(result.layout);
    if (banners) cmLayout.showBanners(result.banners);
  }).catch(() => {});
}

// ---- QR codes ----

// The empty border that scanners need.
const BORDER = 4;
function cells(text) {
  const code = qrcode(0, "M");
  code.addData(text);
  code.make();
  const count = code.getModuleCount(), dark = [];
  for (let y = 0; y < count; y++) for (let x = 0; x < count; x++) if (code.isDark(y, x)) dark.push([x + BORDER, y + BORDER]);
  return { size: count + 2 * BORDER, dark };
}
// Always black on white, because many scanners can't read it the other way around.
export function codePicture(text) {
  const { size, dark } = cells(text);
  const box = el("div", { className: "songs-code", role: "img", ariaLabel: "QR code for this event" });
  box.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges"><path fill="#fff" d="M0 0h${size}v${size}H0z"/><path d="${dark.map(([x, y]) => `M${x} ${y}h1v1h-1z`).join("")}"/></svg>`;
  return box;
}
export function codeFile(text) {
  const { size, dark } = cells(text);
  const scale = Math.ceil(1200 / size), canvas = document.createElement("canvas");
  canvas.width = canvas.height = size * scale;
  const context = canvas.getContext("2d");
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = "#000";
  for (const [x, y] of dark) context.fillRect(x * scale, y * scale, scale, scale);
  return new Promise(resolve => canvas.toBlob(resolve, "image/png"));
}
