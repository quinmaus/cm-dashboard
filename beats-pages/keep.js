// Beats in the person's own Google Drive, and a copy in this browser until Drive has it.
import * as connection from "./google-drive.js";

const base = "https://www.googleapis.com", fields = "id,name,modifiedTime,trashed", type = "application/json";
export class NeedsConnection extends Error {}
export class Missing extends Error {}
export const titleOf = file => file.name.replace(/\.cmbeat$/i, "");

async function request(path, options = {}) {
  for (let attempt = 0; ; attempt++) {
    const token = await connection.token();
    if (!token) throw new NeedsConnection("Connect Google Drive to continue.");
    let response;
    try {
      response = await fetch(base + path, { ...options, redirect: "error", headers: { ...options.headers, Authorization: "Bearer " + token } });
    } catch {
      // Repeating a new file could save it twice.
      if (attempt < 2 && options.method !== "POST") { await pause(attempt); continue; }
      throw new Error("Couldn’t reach Google Drive. Check your internet connection.");
    }
    if (response.ok) return response;
    if (response.status === 401) {
      connection.refused();
      if (!attempt) continue;
      throw new NeedsConnection("Your Google Drive connection expired. Connect it again.");
    }
    if (response.status === 404) throw new Missing("This beat isn’t in your Google Drive any more. It may have been deleted, or it belongs to another account.");
    const problem = await response.json().catch(() => null);
    const busy = response.status === 429 || response.status >= 500 || /rateLimit/i.test(problem?.error?.errors?.[0]?.reason || "");
    if (busy && attempt < 2) { await pause(attempt); continue; }
    throw new Error(busy ? "Google Drive is busy. Try again in a minute." : /quota/i.test(problem?.error?.errors?.[0]?.reason || "") ? "Your Google Drive is full." : problem?.error?.message || "Google Drive request failed (" + response.status + ").");
  }
}
const pause = attempt => new Promise(resolve => setTimeout(resolve, 900 * 2 ** attempt));

export async function list() {
  const files = [];
  let page;
  do {
    const query = new URLSearchParams({ q: "appProperties has { key='cmApp' and value='beat' } and trashed = false", spaces: "drive", fields: "nextPageToken,files(" + fields + ")", orderBy: "modifiedTime desc", pageSize: 200, ...(page && { pageToken: page }) });
    const result = await (await request("/drive/v3/files?" + query)).json();
    files.push(...result.files);
    page = result.nextPageToken;
  } while (page && files.length < 1000);
  return files;
}
const info = async id => (await request("/drive/v3/files/" + id + "?fields=" + fields)).json();
export async function open(id) {
  // Asked for first. If the beat changes in between, saving notices.
  const about = await info(id);
  return { about, data: await (await request("/drive/v3/files/" + id + "?alt=media")).json() };
}
async function write(id, title, beat) {
  const boundary = "CM" + crypto.randomUUID(), about = { name: title + ".cmbeat", mimeType: type, ...(!id && { appProperties: { cmApp: "beat" } }) };
  const body = new Blob(["--" + boundary + "\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n", JSON.stringify(about), "\r\n--" + boundary + "\r\nContent-Type: " + type + "\r\n\r\n", JSON.stringify(beat), "\r\n--" + boundary + "--\r\n"]);
  return (await request("/upload/drive/v3/files" + (id ? "/" + id : "") + "?uploadType=multipart&fields=" + fields, { method: id ? "PATCH" : "POST", body, headers: { "Content-Type": "multipart/related; boundary=" + boundary } })).json();
}
// Goes to Google Drive's trash, where it can be restored for 30 days.
export const remove = id => request("/drive/v3/files/" + id, { method: "PATCH", body: '{"trashed":true}', headers: { "Content-Type": type } });

// Saves over the beat's own file. If another device changed it since, or it was deleted, both are kept.
export async function send({ driveId, known, beat }) {
  let apart = false;
  if (driveId) {
    const now = await info(driveId).catch(error => { if (error instanceof Missing) return null; throw error; });
    if (!now || now.trashed) driveId = null;
    else if (now.modifiedTime !== known) { driveId = null; apart = true; }
  }
  const title = apart ? beat.title.slice(0, 92) + " (copy)" : beat.title, saved = await write(driveId, title, { ...beat, title });
  return { driveId: saved.id, known: saved.modifiedTime, title, apart };
}

// ---- Copies in this browser ----

export const KEEP = 30 * 86400000;
let database;
function store(mode, run) {
  database ||= new Promise((resolve, reject) => {
    const opening = indexedDB.open("cm-beats", 1);
    opening.onupgradeneeded = () => opening.result.createObjectStore("work", { keyPath: "key" });
    opening.onsuccess = () => resolve(opening.result);
    opening.onerror = () => reject(opening.error);
  });
  return database.then(db => new Promise((resolve, reject) => {
    const change = db.transaction("work", mode), result = run(change.objectStore("work"));
    change.oncomplete = () => resolve(result?.result);
    change.onerror = change.onabort = () => reject(change.error);
  }));
}
export const keep = work => store("readwrite", works => { works.put(work); });
export const drop = key => store("readwrite", works => { works.delete(key); });
export const clear = () => store("readwrite", works => { works.clear(); });
export const find = key => store("readonly", works => works.get(key));
export async function drafts(account) {
  const all = await store("readonly", works => works.getAll()), old = work => work.stamp < Date.now() - KEEP;
  for (const work of all.filter(old)) await drop(work.key);
  return all.filter(work => work.account === account && !old(work)).sort((a, b) => b.stamp - a.stamp);
}

// One tab at a time works on a copy. Resolves with a function that lets go, or null when another tab has it.
export const claim = key => new Promise(resolve => {
  if (!navigator.locks) return resolve(() => {});
  navigator.locks.request("cm-beats-" + key, { ifAvailable: true }, lock => lock ? new Promise(free => resolve(free)) : resolve(null)).catch(() => resolve(null));
});
