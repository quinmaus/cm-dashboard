// Shared by every page: building elements, dialogs, calling the Scoreboard service, and the live connection.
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
export const linkTo = (kind, id) => location.origin + "/?" + kind + "=" + id;

// Team colors can be any color, so the words on them are black or white, whichever is easier to read.
export function paint(node, color) {
  const [red, green, blue] = [1, 3, 5].map(at => parseInt(color.slice(at, at + 2), 16) / 255).map(part => part <= .04045 ? part / 12.92 : ((part + .055) / 1.055) ** 2.4);
  node.style.setProperty("--team", color);
  node.style.setProperty("--on-team", .2126 * red + .7152 * green + .0722 * blue > .179 ? "#000" : "#fff");
}

export async function post(action, value, token) {
  let response;
  try {
    response = await fetch(window.CM_SCOREBOARD_API, { method: "POST", credentials: "omit", referrerPolicy: "no-referrer",
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, value, token, phone: cmLayout.phone.matches }) });
  } catch { throw new Error("Could not reach Scoreboard. Check your connection and try again."); }
  if (!response.ok) throw new Error("Could not reach Scoreboard. Try again.");
  const body = await response.json();
  if (body.error) throw Object.assign(new Error(body.error), body);
  return body;
}
// For the signed-in owner.
export async function api(action, value) {
  try { return await post(action, value, sessionStorage.getItem("cm-apps.session")); }
  catch (error) {
    if (error.message !== "Sign in again.") throw error;
    // This renews a session that ran out while the page was open.
    await cmSession.request("account");
    return post(action, value, sessionStorage.getItem("cm-apps.session"));
  }
}

export async function work(control, feedback, run) {
  if (control.disabled) return;
  control.disabled = true;
  feedback.textContent = "";
  try { feedback.textContent = await run() || ""; }
  catch (error) { feedback.textContent = error.message; }
  finally { control.disabled = false; }
}

export const dialog = document.getElementById("dialog");
export function openDialog(title, ...nodes) {
  dialog.replaceChildren(el("h2", { id: "dialog-heading", textContent: title }), ...nodes.filter(Boolean));
  if (!dialog.open) dialog.showModal();
}
export const closeButton = (text = "Close") => button(text, () => dialog.close());
export function ask(title, message, action, run) {
  const feedback = el("p", { role: "status" });
  const confirm = button(action, () => work(confirm, feedback, async () => { await run(); dialog.close(); }), { className: "primary" });
  openDialog(title, el("p", { textContent: message }), feedback, el("div", { className: "scores-actions" }, confirm, closeButton("Cancel")));
}
export function copyButton(text, feedback) {
  return button("Copy link", async () => {
    try {
      await navigator.clipboard.writeText(text);
      feedback.textContent = "Link copied.";
    } catch { feedback.textContent = "Copy this link: " + text; }
  });
}

// Keeps the screen on while a game is open, where the browser allows it.
export function stayAwake() {
  const awake = () => { if (!document.hidden) navigator.wakeLock?.request("screen").catch(() => {}); };
  document.addEventListener("visibilitychange", awake);
  awake();
}

// Keeps a live connection to a scoreboard. hello() returns what the page says about itself, receive() gets each
// update, and offline() hears whether the connection is down. send() returns whether the message could go out.
export function follow(id, { hello, receive, offline, ended }) {
  let socket, retry, tries = 0, stopped = false, heard = 0, ready = false;
  const address = window.CM_SCOREBOARD_API.replace(/^http/, "ws") + "board/" + id;
  const lost = () => { ready = false; offline(true); };
  const again = () => {
    clearTimeout(retry);
    if (!stopped) retry = setTimeout(open, Math.min(15000, 700 * 2 ** tries++) * (.7 + Math.random() * .6));
  };
  async function open() {
    clearTimeout(retry);
    if (stopped) return;
    let first;
    try { first = await hello(); }
    catch (error) {
      if (error.message === "Sign in again." || error.turnedOff) { stop(); return ended(error); }
      lost();
      return again();
    }
    if (stopped) return;
    const mine = socket = new WebSocket(address);
    let problem;
    ready = false;
    heard = Date.now();
    mine.onopen = () => mine.send(JSON.stringify(first));
    mine.onmessage = ({ data }) => {
      heard = Date.now();
      if (data === "pong" || mine !== socket) return;
      const update = JSON.parse(data);
      if (update.problem) { problem = update; return; }
      const back = !ready;
      if (back) {
        ready = true;
        tries = 0;
        offline(false);
      }
      receive(update, back);
    };
    mine.onclose = () => {
      if (mine !== socket || stopped) return;
      if (problem) { stop(); return ended(Object.assign(new Error(problem.problem), problem)); }
      lost();
      again();
    };
  }
  const beat = setInterval(() => {
    if (socket?.readyState !== 1) return;
    // A phone that slept or changed networks can hold on to a dead connection.
    if (Date.now() - heard > 25000) {
      const dead = socket;
      socket = undefined;
      dead.close();
      lost();
      return again();
    }
    socket.send("ping");
  }, 10000);
  const checkIn = setInterval(async () => {
    const message = await hello().catch(() => null);
    if (message?.token && socket?.readyState === 1) socket.send(JSON.stringify(message));
  }, 240000);
  const wake = () => {
    if (document.hidden || stopped || socket?.readyState < 2 && Date.now() - heard < 15000) return;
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
    ready = false;
    clearTimeout(retry);
    clearInterval(beat);
    clearInterval(checkIn);
    document.removeEventListener("visibilitychange", wake);
    removeEventListener("online", wake);
    socket?.close();
  }
  function send(message) {
    if (!ready || socket?.readyState !== 1) return false;
    socket.send(JSON.stringify(message));
    return true;
  }
  open();
  return { stop, send };
}

// The design that every app shows, for people who aren't signed in.
export function showDesign() {
  cmSession.request("layout-get").then(result => cmLayout.update(result.layout)).catch(() => {});
}

// Always black on white, because many scanners can't read it the other way around. The border is part of the code.
export function codePicture(text, label) {
  const code = qrcode(0, "M"), border = 4;
  code.addData(text);
  code.make();
  const count = code.getModuleCount(), size = count + 2 * border;
  let path = "";
  for (let y = 0; y < count; y++) for (let x = 0; x < count; x++) if (code.isDark(y, x)) path += `M${x + border} ${y + border}h1v1h-1z`;
  const box = el("div", { className: "scores-code", role: "img", ariaLabel: label });
  box.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges"><path fill="#fff" d="M0 0h${size}v${size}H0z"/><path d="${path}"/></svg>`;
  return box;
}
