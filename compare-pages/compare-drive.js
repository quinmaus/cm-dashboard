// Documents in the person's own Google Drive. Compare only reads them.
import * as connection from "./google-drive.js";
import { BIGGEST, PDF, WORD } from "./read.js";

const base = "https://www.googleapis.com/drive/v3/files", GOOGLE = "application/vnd.google-apps.document", fields = "id,name,mimeType,modifiedTime,size";
export class NeedsConnection extends Error {}
const pause = attempt => new Promise(resolve => setTimeout(resolve, 900 * 2 ** attempt));

async function request(path) {
  for (let attempt = 0; ; attempt++) {
    const token = await connection.token();
    if (!token) throw new NeedsConnection("Connect Google Drive to continue.");
    let response;
    try { response = await fetch(base + path, { redirect: "error", headers: { Authorization: "Bearer " + token } }); }
    catch {
      if (attempt < 2) { await pause(attempt); continue; }
      throw new Error("Couldn’t reach Google Drive. Check your internet connection.");
    }
    if (response.ok) return response;
    if (response.status === 401) {
      connection.refused();
      if (!attempt) continue;
      throw new NeedsConnection("Your Google Drive connection expired. Connect it again.");
    }
    if (response.status === 404) throw new Error("This document isn’t in your Google Drive any more. It may have been deleted, or it belongs to another account.");
    const problem = await response.json().catch(() => null), reason = problem?.error?.errors?.[0]?.reason || "";
    if (/exportSizeLimit/i.test(reason)) throw new Error("This Google Doc is over Google’s 10 MB limit. Download it from Google Docs as a Word file, then choose that file.");
    const busy = response.status === 429 || response.status >= 500 || /rateLimit/i.test(reason);
    if (busy && attempt < 2) { await pause(attempt); continue; }
    throw new Error(busy ? "Google Drive is busy. Try again in a minute." : problem?.error?.message || "Google Drive request failed (" + response.status + ").");
  }
}

// Only documents made with CM Apps, or chosen in Google's file picker, are visible here.
export async function list() {
  const types = [GOOGLE, WORD, PDF, "text/plain"].map(type => "mimeType = '" + type + "'").join(" or ");
  return (await (await request("?" + new URLSearchParams({ q: "(" + types + ") and trashed = false", spaces: "drive", fields: "files(" + fields + ")", orderBy: "modifiedTime desc", pageSize: 50 }))).json()).files;
}
export async function read(id) {
  if (!/^[\w-]+$/.test(id)) throw new Error("That document couldn’t be opened.");
  const path = "/" + id, info = await (await request(path + "?supportsAllDrives=true&fields=" + fields)).json();
  if (Number(info.size) > BIGGEST) throw new Error("“" + info.name + "” is over 100 MB, which is too big to compare here.");
  const google = info.mimeType === GOOGLE, blob = await (await request(path + (google ? "/export?mimeType=" + encodeURIComponent(WORD) : "?supportsAllDrives=true&alt=media"))).blob();
  return { google, file: new File([blob], google ? info.name + ".docx" : info.name) };
}
