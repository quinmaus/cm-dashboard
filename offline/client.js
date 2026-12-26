// Offline mode shared by Document, Spreadsheet and Presentation: who may open
// the app without internet, whether the internet is there, and catching up
// with Google Drive afterwards. See README.md in this folder.
import "./offline.css";

const service = "https://signin.charlesmaus.com";
const app = document.documentElement.dataset.app;
const accountKey = "cm-offline.account", signOutKey = "cm-offline.sign-out", themeKey = "cm-offline.theme";
const read = key => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
const write = (key, value) => {
  try { value ? localStorage.setItem(key, JSON.stringify(value)) : localStorage.removeItem(key); } catch {}
};
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// ---- Who may open the app offline ----
// The sign-in service keeps this cookie while the browser is signed in, and
// removes it when someone signs out of any CM app.
const device = () => document.cookie.match(/(?:^|; )cm-device=([\w-]+)/)?.[1];

export function remember(email) {
  write(accountKey, device() && {email, device: device()});
}
export const forget = () => write(accountKey, null);
export function remembered() {
  const saved = read(accountKey);
  return saved?.email && saved.device === device() ? saved.email : null;
}

// Every way of signing out also ends offline opening. Without internet, the
// sign-in service hears about it the next time this app opens online.
export function withSignOut(session) {
  const clear = session.clear;
  session.clear = () => {
    clear();
    forget();
    document.cookie = "cm-device=; Domain=charlesmaus.com; Path=/; Max-Age=0; Secure";
    if (away || !navigator.onLine) write(signOutKey, true);
  };
  return session;
}
async function ask(path) {
  const response = await fetch(service + path, {method: "POST", credentials: "include", cache: "no-store",
    referrerPolicy: "no-referrer", headers: {"Content-Type": "application/json"}, body: "{}", signal: AbortSignal.timeout(8000)});
  if (!response.ok) throw Error("CM Apps sign-in is unavailable.");
  return response.json();
}
async function finishSignOut() {
  if (!read(signOutKey)) return;
  await ask("/signout");
  write(signOutKey, null);
}

// ---- Checking the account ----
// Resolves with {account}, {denied: message or null} or {offline: true}.
// Only an answer from CM Apps denies access; a failed connection never does.
export async function verify() {
  const session = window.cmSession;
  let account;
  try {
    await finishSignOut();
    account = await session.load();
  } catch (error) {
    // Errors that CM Apps answered with carry this field; connection errors don't.
    if (!Object.hasOwn(error, "turnedOff")) return {offline: true};
    forget();
    return {denied: error.message};
  }
  if (account) return {account};
  const status = await ask("/status").catch(() => null);
  if (!status) return {offline: true};
  const access = status.signedIn ? await session.navigationAccess() : null;
  // Signed in and allowed, or no answer about access: CM Apps is having trouble.
  if (status.signedIn && (!access || access.appAccess?.[app])) return {offline: true, access};
  forget();
  return {denied: null, access};
}
// Like verify(), but stops waiting when the connection hangs.
export async function verifyOrGiveUp() {
  if (!navigator.onLine) return {offline: true};
  let done = false;
  const hanging = async () => {
    while (!done) {
      await wait(5000);
      if (!done && !await ask("/status").catch(() => null)) return {offline: true};
    }
  };
  try { return await Promise.race([verify(), hanging()]); }
  finally { done = true; }
}

// ---- Whether the internet is there ----
let away = false;
const listeners = new Set();
export const offline = () => away;
// Calls back with true when the connection drops, and false once it is back
// and the account has been checked again.
export function onConnection(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
export function setOffline(value) {
  if (away === value) return;
  away = value;
  document.documentElement.toggleAttribute("data-offline", value);
  for (const listener of listeners) listener(value);
}

// The Appearance choice comes from the account, so keep the last one for opening offline.
export function openOffline() {
  const theme = read(themeKey);
  if (theme) document.documentElement.dataset.theme ||= theme;
  setOffline(true);
}
new MutationObserver(() => write(themeKey, document.documentElement.dataset.theme))
  .observe(document.documentElement, {attributes: true, attributeFilter: ["data-theme"]});

let note, hide;
export function notice(text) {
  note ||= document.body.appendChild(Object.assign(document.createElement("div"), {id: "offline-notice"}));
  note.setAttribute("role", "status");
  note.textContent = text;
  note.classList.add("shown");
  clearTimeout(hide);
  hide = setTimeout(() => note.classList.remove("shown"), 7000);
}

// Keeps checking the account while the editor is open. `denied` runs once if
// access ends. Nothing is locked just because the connection dropped.
export function watch(email, {verified, denied}) {
  let checking = null, stopped = false;
  function check() {
    return checking ||= (async () => {
      const result = navigator.onLine ? await verifyOrGiveUp() : {offline: true};
      if (stopped) return;
      if (result.offline) return setOffline(true);
      if (result.account && result.account.email.toLowerCase() === email) {
        remember(email);
        verified?.();
        return setOffline(false);
      }
      stopped = true;
      clearInterval(timer);
      // Another account signed in on this browser: start again as that account.
      await denied(result.account ? {reload: true} : result);
    })().finally(() => { checking = null; });
  }
  let last = Date.now();
  const timer = setInterval(() => {
    if (document.hidden || Date.now() - last < (away ? 15000 : 60000)) return;
    last = Date.now();
    check();
  }, 5000);
  addEventListener("offline", () => { if (!stopped) setOffline(true); });
  addEventListener("online", check);
  document.addEventListener("visibilitychange", () => { if (!document.hidden && !stopped) check(); });
  onConnection(value => value && notice("You’re offline. Changes save on this device."));
  if (away) check();
}

// Keeps the program files on this device. The files list is in sw.js.
export async function keepFiles() {
  if (navigator.connection?.saveData) return;
  await wait(3000);
  await navigator.serviceWorker?.register("/assets/sw.js", {scope: "/"}).catch(() => {});
}

// ---- Drafts waiting for Google Drive ----
// The tab with a draft open sends that draft itself, so other tabs leave it alone.
const lockName = key => "cm-draft:" + key;
let release = () => {}, released;
// Waits while another tab is sending this draft, but not for longer than 10 seconds.
export async function holdDraft(key) {
  release();
  if (!navigator.locks) return;
  // Resolves once the previous draft is free for catchUp().
  const free = released;
  const closed = new Promise(resolve => { release = resolve; });
  const held = new Promise(resolve => {
    released = navigator.locks.request(lockName(key), {mode: "shared"}, () => { resolve(); return closed; }).catch(resolve);
  });
  await Promise.race([Promise.all([free, held]), wait(10000)]);
}
// Sends every waiting draft that no tab has open. `send(key)` resolves with
// the title once sent, or null when there was nothing to send.
export async function catchUp(keys, send) {
  const sent = [], failed = [];
  const attempt = async key => {
    try {
      const title = await send(key);
      if (title) sent.push(title);
    } catch (error) { failed.push(error.message || String(error)); }
  };
  for (const key of keys) {
    if (away) break;
    if (!navigator.locks) await attempt(key);
    else await navigator.locks.request(lockName(key), {ifAvailable: true}, lock => lock && attempt(key));
  }
  if (failed.length && !away) notice(failed[0]);
  else if (sent.length) notice(sent.length === 1 ? "“" + sent[0] + "” was sent to Google Drive." : sent.length + " files were sent to Google Drive.");
}
