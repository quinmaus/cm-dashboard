// Finished scans in the person's own Google Drive.
import * as connection from "./google-drive.js";

const base = "https://www.googleapis.com", fields = "id,name,mimeType,modifiedTime,size,trashed", TYPE = "application/pdf";
const pause = attempt => new Promise(resolve => setTimeout(resolve, 900 * 2 ** attempt));

async function request(path, options = {}) {
  for (let attempt = 0; ; attempt++) {
    const token = await connection.token();
    if (!token) throw new Error("Connect Google Drive to continue.");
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
      throw new Error("Your Google Drive connection expired. Save it again to reconnect.");
    }
    if (response.status === 404) throw Object.assign(new Error("This scan isn’t in your Google Drive any more."), { missing: true });
    const problem = await response.json().catch(() => null), reason = problem?.error?.errors?.[0]?.reason || "";
    const wait = response.status === 429 || response.status >= 500 || /rateLimit/i.test(reason);
    if (wait && attempt < 2) { await pause(attempt); continue; }
    throw new Error(wait ? "Google Drive is busy. Try again in a minute." : /quota/i.test(reason) ? "Your Google Drive is full. Download the PDF instead, or free some space."
      : problem?.error?.message || "Google Drive request failed (" + response.status + ").");
  }
}
// Scans that were saved here, newest first.
export async function list() {
  const query = new URLSearchParams({ q: "appProperties has { key='cmApp' and value='scan' } and trashed = false", spaces: "drive",
    fields: "files(" + fields + ")", orderBy: "modifiedTime desc", pageSize: 30 });
  return (await (await request("/drive/v3/files?" + query)).json()).files;
}
// Saves a new file, or a newer version of one that was saved here. One that was deleted since is saved as new.
export async function save(id, name, blob) {
  let start;
  try {
    start = await request("/upload/drive/v3/files" + (id ? "/" + id : "") + "?uploadType=resumable&fields=" + fields,
      { method: id ? "PATCH" : "POST", body: JSON.stringify({ name, mimeType: TYPE, appProperties: { cmApp: "scan" } }),
        headers: { "Content-Type": "application/json; charset=UTF-8", "X-Upload-Content-Type": TYPE } });
  } catch (error) { if (id && error.missing) return save(null, name, blob); throw error; }
  const place = start.headers.get("Location");
  if (!place || new URL(place).origin !== base) throw new Error("Google Drive couldn’t start saving. Try again.");
  return (await request(place, { method: "PUT", body: blob })).json();
}
