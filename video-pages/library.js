// Videos in the person's own Google Drive, and unfinished work kept in this browser.
import * as connection from "./google-drive.js";

const base = "https://www.googleapis.com";
const fields = "id,name,mimeType,modifiedTime,size,trashed";
export class NeedsConnection extends Error {}

async function request(path, options = {}) {
  for (let attempt = 0; ; attempt++) {
    const token = await connection.token();
    if (!token) throw new NeedsConnection("Connect Google Drive to continue.");
    let response;
    try {
      response = await fetch(path.startsWith("https:") ? path : base + path, { ...options, redirect: "error", headers: { ...options.headers, Authorization: "Bearer " + token } });
    } catch {
      // Repeating a new file could save it twice.
      if (attempt < 2 && (!options.method || options.method === "GET")) { await pause(attempt); continue; }
      throw new Error("Couldn’t reach Google Drive. Check your internet connection.");
    }
    if (response.ok) return response;
    if (response.status === 401) {
      connection.refused();
      if (!attempt) continue;
      throw new NeedsConnection("Your Google Drive connection expired. Connect it again.");
    }
    if (response.status === 404) throw new Error("This video isn’t in your Google Drive any more. It may have been deleted, or it belongs to another account.");
    const problem = await response.json().catch(() => null);
    const busy = response.status === 429 || response.status >= 500 || /rateLimit/i.test(problem?.error?.errors?.[0]?.reason || "");
    if (busy && attempt < 2) { await pause(attempt); continue; }
    throw new Error(busy ? "Google Drive is busy. Try again in a minute." : problem?.error?.message || "Google Drive request failed (" + response.status + ").");
  }
}
const pause = attempt => new Promise(resolve => setTimeout(resolve, 900 * 2 ** attempt));

// Only videos saved by Video or chosen with Google's file picker are visible here.
export async function list() {
  const query = new URLSearchParams({ q: "mimeType contains 'video/' and trashed = false", spaces: "drive",
    fields: "files(" + fields + ")", orderBy: "modifiedTime desc", pageSize: 30 });
  return (await (await request("/drive/v3/files?" + query)).json()).files;
}

export const megabytes = bytes => bytes < 1e9 ? Math.max(1, Math.round(bytes / 1e6)) + " MB" : (bytes / 1e9).toFixed(1) + " GB";
export async function read(id, about) {
  if (!/^[\w-]+$/.test(id)) throw new Error("That file couldn’t be opened.");
  const path = "/drive/v3/files/" + id + "?supportsAllDrives=true";
  const info = await (await request(path + "&fields=" + fields)).json();
  if (!info.mimeType.startsWith("video/")) throw new Error("Choose a video.");
  if (Number(info.size) > 1e9) throw new Error("“" + info.name + "” is over 1 GB, which is too big to open from Google Drive. Download it, then open it from your device.");
  about(info);
  return new File([await (await request(path + "&alt=media")).blob()], info.name, { type: info.mimeType });
}

// Saves a new file, or a newer version of one that was saved here. Uses XMLHttpRequest, because fetch can't say how far it is.
export async function save(id, name, blob, progress, signal) {
  const start = await request("/upload/drive/v3/files" + (id ? "/" + id : "") + "?uploadType=resumable&fields=" + fields,
    { method: id ? "PATCH" : "POST", signal, body: JSON.stringify({ name, mimeType: blob.type }),
      headers: { "Content-Type": "application/json; charset=UTF-8", "X-Upload-Content-Type": blob.type } });
  const place = start.headers.get("Location");
  if (!place || new URL(place).origin !== base) throw new Error("Google Drive couldn’t start saving. Try again.");
  return new Promise((resolve, reject) => {
    const sending = new XMLHttpRequest(), stop = () => sending.abort();
    const fail = text => () => { signal?.removeEventListener("abort", stop); reject(new Error(text)); };
    sending.open("PUT", place);
    sending.setRequestHeader("Content-Type", blob.type);
    sending.upload.onprogress = event => progress(event.loaded / (event.total || blob.size));
    sending.onerror = fail("The connection to Google Drive was lost before the video was saved. Try again.");
    sending.onabort = fail("Saving to Google Drive was cancelled.");
    sending.onload = () => {
      if (sending.status < 200 || sending.status > 299) {
        let reason; try { reason = JSON.parse(sending.responseText).error.message; } catch {}
        return fail(/quota/i.test(reason || "") ? "Your Google Drive is full. Download the video instead, or free some space." : reason || "Google Drive couldn’t save the video (" + sending.status + "). Try again.")();
      }
      signal?.removeEventListener("abort", stop);
      resolve(JSON.parse(sending.responseText));
    };
    signal?.addEventListener("abort", stop);
    if (signal?.aborted) return stop();
    sending.send(blob);
  });
}

// ---- Unfinished work ----

const KEEP = 7 * 86400000, STORES = ["work", "files", "parts"];
let database;
function store(mode, run) {
  database ||= new Promise((resolve, reject) => {
    const opening = indexedDB.open("cm-video", 1);
    opening.onupgradeneeded = () => {
      opening.result.createObjectStore("work", { keyPath: "key" });
      opening.result.createObjectStore("files", { keyPath: "id" });
      opening.result.createObjectStore("parts", { keyPath: ["recording", "number"] });
    };
    opening.onsuccess = () => resolve(opening.result);
    opening.onerror = () => reject(opening.error);
  });
  return database.then(db => new Promise((resolve, reject) => {
    const change = db.transaction(STORES, mode), result = run(...STORES.map(name => change.objectStore(name)));
    change.oncomplete = () => resolve(result?.result);
    change.onerror = change.onabort = () => reject(change.error);
  }));
}
// `files` are the opened videos that aren't kept yet, because writing them takes a while.
export const keep = (work, files) => store("readwrite", (works, contents) => { files.forEach(file => contents.put(file)); works.put(work); });
export async function drop(key) {
  const work = await store("readonly", works => works.get(key));
  await store("readwrite", (works, contents) => { works.delete(key); for (const { id } of work?.sources || []) contents.delete(id); });
}
export const clear = () => store("readwrite", (...stores) => stores.forEach(each => { each.clear(); }));
export const content = id => store("readonly", (works, files) => files.get(id));
export async function unfinished(account) {
  const all = await store("readonly", works => works.getAll());
  for (const old of all.filter(work => work.stamp < Date.now() - KEEP)) await drop(old.key);
  return all.filter(work => work.account === account && work.stamp >= Date.now() - KEEP).sort((a, b) => b.stamp - a.stamp);
}

// How much unfinished work may take: most of what the browser has free, so that saving still has room.
export async function room() {
  const { quota = 0, usage = 0 } = await navigator.storage?.estimate?.().catch(() => ({})) || {};
  return quota ? Math.min(20e9, (quota - usage) * .6) : 1e9;
}

// ---- Project files, which hold the videos and everything done to them ----

const MARK = "CMVIDEO1";
export function pack(project, files) {
  const head = new TextEncoder().encode(JSON.stringify({ ...project, files: files.map(({ id, name, blob }) => ({ id, name, type: blob.type, size: blob.size })) }));
  return new Blob([MARK, new Uint32Array([head.length]), head, ...files.map(({ blob }) => blob)], { type: "application/octet-stream" });
}
export async function unpack(blob) {
  const start = MARK.length + 4, damaged = () => new Error("This project file is damaged, or was only partly downloaded.");
  if (await blob.slice(0, MARK.length).text() !== MARK) throw new Error("This isn’t a Video project file.");
  const size = new DataView(await blob.slice(MARK.length, start).arrayBuffer()).getUint32(0, true);
  if (size > 5e7 || start + size > blob.size) throw damaged();
  let project;
  try { project = JSON.parse(await blob.slice(start, start + size).text()); } catch { throw damaged(); }
  if (!Array.isArray(project.files) || !Array.isArray(project.clips)) throw damaged();
  let at = start + size;
  const files = project.files.map(({ id, name, type, size }) => ({ id: String(id), name: String(name), blob: blob.slice(at, at += size, type) }));
  if (at !== blob.size) throw damaged();
  return { project, files };
}

// ---- Recordings that were cut off ----

export const cameraOf = recording => recording + ":camera";

export const lockName = recording => "cm-video-" + recording;
const range = recording => IDBKeyRange.bound([recording, 0], [recording, Infinity]);
export const keepPart = part => store("readwrite", (works, files, parts) => { parts.put(part); });
export const dropParts = recording => store("readwrite", (works, files, parts) => { parts.delete(range(recording)); parts.delete(range(cameraOf(recording))); });
export const partsOf = recording => store("readonly", (works, files, parts) => parts.getAll(range(recording)));
export async function cutOff(account) {
  const found = new Map(), held = new Set((await navigator.locks?.query())?.held.map(lock => lock.name));
  const reading = [];
  await store("readonly", (works, files, parts) => { const cursor = parts.openCursor(); cursor.onsuccess = () => { const at = cursor.result; if (at) { const { recording, account, stamp } = at.value; reading.push({ recording, account, stamp }); at.continue(); } }; });
  for (const part of reading) if (!part.recording.endsWith(":camera")) found.set(part.recording, part);
  const left = [...found.values()].filter(({ recording }) => !held.has(lockName(recording)));
  for (const old of left.filter(({ stamp }) => stamp < Date.now() - KEEP)) await dropParts(old.recording);
  return left.filter(part => part.account === account && part.stamp >= Date.now() - KEEP);
}
