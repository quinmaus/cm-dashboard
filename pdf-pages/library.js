// PDFs in the person's own Google Drive, and unfinished work kept in this browser.
import * as connection from "./google-drive.js";

const base = "https://www.googleapis.com";
const fields = "id,name,mimeType,modifiedTime,size,trashed";
export const TYPE = "application/pdf";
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
    if (response.status === 404) throw new Error("This PDF isn’t in your Google Drive any more. It may have been deleted, or it belongs to another account.");
    const problem = await response.json().catch(() => null);
    const busy = response.status === 429 || response.status >= 500 || /rateLimit/i.test(problem?.error?.errors?.[0]?.reason || "");
    if (busy && attempt < 2) { await pause(attempt); continue; }
    throw new Error(busy ? "Google Drive is busy. Try again in a minute." : problem?.error?.message || "Google Drive request failed (" + response.status + ").");
  }
}
const pause = attempt => new Promise(resolve => setTimeout(resolve, 900 * 2 ** attempt));

// Only PDFs saved by PDF tools or chosen with Google's file picker are visible here.
export async function list() {
  const query = new URLSearchParams({ q: "mimeType = '" + TYPE + "' and trashed = false", spaces: "drive",
    fields: "files(" + fields + ")", orderBy: "modifiedTime desc", pageSize: 30 });
  return (await (await request("/drive/v3/files?" + query)).json()).files;
}

export async function read(id) {
  if (!/^[\w-]+$/.test(id)) throw new Error("That file couldn’t be opened.");
  const path = "/drive/v3/files/" + id + "?supportsAllDrives=true";
  const info = await (await request(path + "&fields=" + fields)).json();
  if (info.mimeType !== TYPE) throw new Error("Choose a PDF.");
  if (Number(info.size) > 100 * 1024 * 1024) throw new Error("“" + info.name + "” is over 100 MB, which is too big to open here.");
  return new File([await (await request(path + "&alt=media")).blob()], info.name, { type: TYPE });
}

// Saves a new file, or a newer version of one that was saved here.
export async function save(id, name, bytes) {
  const start = await request("/upload/drive/v3/files" + (id ? "/" + id : "") + "?uploadType=resumable&fields=" + fields,
    { method: id ? "PATCH" : "POST", body: JSON.stringify({ name, mimeType: TYPE }),
      headers: { "Content-Type": "application/json; charset=UTF-8", "X-Upload-Content-Type": TYPE } });
  const place = start.headers.get("Location");
  if (!place || new URL(place).origin !== base) throw new Error("Google Drive couldn’t start saving. Try again.");
  return (await request(place, { method: "PUT", body: new Blob([bytes], { type: TYPE }) })).json();
}

// ---- Unfinished work ----

const KEEP = 7 * 86400000;
let database;
function store(mode, run) {
  database ||= new Promise((resolve, reject) => {
    const opening = indexedDB.open("cm-pdf", 1);
    opening.onupgradeneeded = () => { opening.result.createObjectStore("work", { keyPath: "key" }); opening.result.createObjectStore("files", { keyPath: "key" }); };
    opening.onsuccess = () => resolve(opening.result);
    opening.onerror = () => reject(opening.error);
  });
  return database.then(db => new Promise((resolve, reject) => {
    const change = db.transaction(["work", "files"], mode), result = run(change.objectStore("work"), change.objectStore("files"));
    change.oncomplete = () => resolve(result?.result);
    change.onerror = change.onabort = () => reject(change.error);
  }));
}
// `files` is only written when the opened PDFs change, because they can be large.
export const keep = (work, files) => store("readwrite", (works, contents) => { works.put(work); if (files) contents.put({ key: work.key, files }); });
export const drop = key => store("readwrite", (works, contents) => { works.delete(key); contents.delete(key); });
export const clear = () => store("readwrite", (works, contents) => { works.clear(); contents.clear(); });
export const contents = key => store("readonly", (works, files) => files.get(key)).then(found => found?.files);
export async function unfinished(account) {
  const all = await store("readonly", works => works.getAll());
  for (const old of all.filter(work => work.stamp < Date.now() - KEEP)) await drop(old.key);
  return all.filter(work => work.account === account && work.stamp >= Date.now() - KEEP).sort((a, b) => b.stamp - a.stamp);
}
