// Diagrams in the person's own Google Drive. Diagrams, Document and Presentation share this file.
// The CM Apps sign-in only reaches files made with CM Apps, so nothing else in Drive is visible.
import { fromSvg, toSvg } from "./model.js";

const base = "https://www.googleapis.com";
const fields = "id,name,modifiedTime,trashed,capabilities(canEdit)";
const type = "image/svg+xml";
export class NeedsConnection extends Error {}
export class Missing extends Error {}

export const titleOf = file => file.name.replace(/\.svg$/i, "");

// `connection` is the page's google-drive.js, so one connection serves the whole page.
export function library(connection) {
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
      if (response.status === 404) throw new Missing("This diagram isn’t in your Google Drive. It may have been deleted, or it belongs to another account.");
      const problem = await response.json().catch(() => null);
      const busy = response.status === 429 || response.status >= 500 || /rateLimit/i.test(problem?.error?.errors?.[0]?.reason || "");
      if (busy && attempt < 2) { await pause(attempt); continue; }
      throw new Error(busy ? "Google Drive is busy. Try again in a minute." : problem?.error?.message || "Google Drive request failed (" + response.status + ").");
    }
  }
  const pause = attempt => new Promise(resolve => setTimeout(resolve, 900 * 2 ** attempt));
  const path = id => {
    if (!/^[\w-]+$/.test(id)) throw new Missing("This link doesn’t lead to a diagram.");
    return "/drive/v3/files/" + id;
  };

  async function list() {
    const files = [];
    let page;
    do {
      const query = new URLSearchParams({ q: "appProperties has { key='cmApp' and value='diagram' } and trashed = false",
        spaces: "drive", fields: "nextPageToken,files(" + fields + ")", orderBy: "modifiedTime desc", pageSize: 200, ...(page && { pageToken: page }) });
      const result = await (await request("/drive/v3/files?" + query)).json();
      files.push(...result.files);
      page = result.nextPageToken;
    } while (page && files.length < 1000);
    return files;
  }
  const info = async id => (await request(path(id) + "?fields=" + fields)).json();
  const read = async id => fromSvg(await (await request(path(id) + "?alt=media")).text());

  async function save(id, title, doc) {
    const boundary = "CM" + crypto.randomUUID();
    const about = { name: title + ".svg", mimeType: type, ...(!id && { appProperties: { cmApp: "diagram" } }) };
    const body = new Blob(["--" + boundary + "\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n", JSON.stringify(about),
      "\r\n--" + boundary + "\r\nContent-Type: " + type + "\r\n\r\n", toSvg(doc), "\r\n--" + boundary + "--\r\n"]);
    const result = await request("/upload" + (id ? path(id) : "/drive/v3/files") + "?uploadType=multipart&fields=" + fields,
      { method: id ? "PATCH" : "POST", body, headers: { "Content-Type": "multipart/related; boundary=" + boundary } });
    return result.json();
  }
  // Goes to Google Drive's trash, where it can be restored for 30 days.
  const remove = id => request(path(id), { method: "PATCH", body: '{"trashed":true}', headers: { "Content-Type": "application/json" } });
  return { list, info, read, save, remove };
}
