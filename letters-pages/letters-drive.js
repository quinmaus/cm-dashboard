// Files for Letters to file in the person's own Google Drive. Email has a copy of this file.
import * as connection from "./google-drive.js";

const base = "https://www.googleapis.com";
const folderType = "application/vnd.google-apps.folder";
const pause = attempt => new Promise(resolve => setTimeout(resolve, 900 * 2 ** attempt));
export const { connect, resume, pick } = connection;
export const MAX_BYTES = 100 * 1024 * 1024;
export const validId = id => /^[\w-]{5,150}$/.test(id || "");

async function request(path, options = {}) {
  for (let attempt = 0; ; attempt++) {
    const token = await connection.token();
    if (!token) throw new Error("Allow Google Drive to continue.");
    let response;
    try {
      response = await fetch(path.startsWith("https:") ? path : base + path,
        { ...options, redirect: "error", headers: { ...options.headers, Authorization: "Bearer " + token } });
    } catch {
      // Repeating a new file could save it twice.
      if (attempt < 2 && (!options.method || options.method === "GET")) { await pause(attempt); continue; }
      throw new Error("Couldn’t reach Google Drive. Check your internet connection.");
    }
    if (response.ok) return response;
    if (response.status === 401) {
      connection.refused();
      if (!attempt) continue;
      throw new Error("Your Google Drive connection expired. Reload the page, then try again.");
    }
    if (response.status === 404) throw new Error("That file isn’t in your Google Drive any more, or it belongs to another account.");
    const problem = await response.json().catch(() => null), reason = problem?.error?.errors?.[0]?.reason || "";
    const busy = response.status === 429 || response.status >= 500 || /rateLimit/i.test(reason);
    if (busy && attempt < 2) { await pause(attempt); continue; }
    throw new Error(busy ? "Google Drive is busy. Try again in a minute." : /quota/i.test(reason) ? "Your Google Drive is full. Free some space, then try again."
      : problem?.error?.message || "Google Drive request failed (" + response.status + ").");
  }
}

// The Drive folder new files go in. It can be renamed or moved, and is made again if it was deleted.
let folder;
function home() {
  folder ||= (async () => {
    const query = new URLSearchParams({ q: "appProperties has { key='cmApp' and value='letters' } and mimeType = '" + folderType + "' and trashed = false",
      spaces: "drive", fields: "files(id)", orderBy: "createdTime", pageSize: 1 });
    const [found] = (await (await request("/drive/v3/files?" + query)).json()).files;
    return (found || await (await request("/drive/v3/files?fields=id", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Letters to file", mimeType: folderType, appProperties: { cmApp: "letters" } }) })).json()).id;
  })();
  folder.catch(() => { folder = undefined; });
  return folder;
}

const about = file => ({ id: file.id, name: file.name.trim().slice(0, 150) || "File",
  type: /^[\w.+-]+\/[\w.+-]+$/.test(file.mimeType) ? file.mimeType.slice(0, 100) : "application/octet-stream" });

export async function upload(file) {
  if (file.size > MAX_BYTES) throw new Error("“" + file.name + "” is over 100 MB, which is too big to add.");
  const type = file.type || "application/octet-stream";
  const start = await request("/upload/drive/v3/files?uploadType=resumable&fields=id,name,mimeType", { method: "POST",
    headers: { "Content-Type": "application/json; charset=UTF-8", "X-Upload-Content-Type": type },
    body: JSON.stringify({ name: file.name, mimeType: type, parents: [await home()] }) });
  const place = start.headers.get("Location");
  if (!place || new URL(place).origin !== base) throw new Error("Google Drive couldn’t start saving. Try again.");
  return about(await (await request(place, { method: "PUT", body: file })).json());
}

// What a file already in Drive is called. It must be one that CM Apps saved or that was picked.
export async function info(id) {
  return about(await (await request("/drive/v3/files/" + encodeURIComponent(id) + "?supportsAllDrives=true&fields=id,name,mimeType")).json());
}

export async function read(id) {
  return (await request("/drive/v3/files/" + encodeURIComponent(id) + "?supportsAllDrives=true&alt=media")).blob();
}
