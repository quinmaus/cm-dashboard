// Google Drive access for CM Document.
// The token comes from a popup on login.charlesmaus.com and is kept for this
// tab only (sessionStorage), so reloading the page doesn't drop the connection.
const hub = "https://login.charlesmaus.com";
export const googleDoc = "application/vnd.google-apps.document";
export const word = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const fields = "id,name,mimeType,modifiedTime,capabilities(canEdit)";
const base = "https://www.googleapis.com";
const storeKey = "cm-document.drive";
let session = restore();

// Thrown when the Google Doc changed outside CM Document since the last sync.
export class Conflict extends Error {
  constructor(latest) {
    super("This Google Doc was changed in Google Docs since your last sync.");
    this.latest = latest;
  }
}
// Thrown when the connection is missing or expired; the UI offers Reconnect.
export class NeedsConnection extends Error {}

function restore() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(storeKey));
    return saved?.expires > Date.now() ? saved : null;
  } catch { return null; }
}
function remember(value) {
  session = value;
  try { value ? sessionStorage.setItem(storeKey, JSON.stringify(value)) : sessionStorage.removeItem(storeKey); }
  catch {}
}

export function disconnect() { remember(null); }
export function connected() { return session?.expires > Date.now() ? session : null; }

// Opens the connection popup. With pick=true it also shows Google's file
// picker and resolves with the chosen file's ID; picking grants access to
// that one file without asking for full Drive permission.
export function authorize({pick = false, all = false, hint = ""} = {}) {
  const nonce = crypto.randomUUID();
  const params = new URLSearchParams({nonce, access: all ? "all" : "limited"});
  if (pick) params.set("pick", "1");
  if (hint) params.set("hint", hint);
  const size = pick ? "width=920,height=680" : "width=540,height=610";
  const popup = window.open(hub + "/document-drive.html#" + params, "_blank", "popup," + size);
  if (!popup) throw Error("Your browser blocked the Google Drive window. Allow popups for document.charlesmaus.com and try again.");
  return new Promise((resolve, reject) => {
    const stop = () => { clearInterval(timer); removeEventListener("message", receive); };
    const deadline = Date.now() + 300000;
    const timer = setInterval(() => {
      if (popup.closed || Date.now() > deadline) {
        stop();
        reject(Error(pick ? "No Google Doc was chosen." : "Google Drive connection was cancelled."));
      }
    }, 800);
    function receive({origin, source, data}) {
      if (origin !== hub || source !== popup || data?.nonce !== nonce ||
          data.type !== "cm-document-drive" || !data.token || !Number.isFinite(data.expires)) return;
      stop();
      remember({token: data.token, all: Boolean(all || session?.all), expires: Date.now() + (data.expires - 60) * 1000});
      resolve(data.file || null);
    }
    addEventListener("message", receive);
  });
}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function request(path, options = {}) {
  for (let attempt = 0; ; attempt++) {
    const current = connected();
    if (!current) throw new NeedsConnection("Reconnect Google Drive to continue.");
    let r;
    try {
      r = await fetch(base + path, {...options, redirect: "error",
        headers: {...options.headers, Authorization: "Bearer " + current.token}});
    } catch {
      if (attempt < 3) { await wait(800 * 2 ** attempt); continue; }
      throw Error("Couldn't reach Google Drive. Check your internet connection.");
    }
    if (r.ok) return r;
    const detail = await r.json().catch(() => null);
    const reason = detail?.error?.errors?.[0]?.reason || "";
    if (r.status === 401) {
      disconnect();
      throw new NeedsConnection("Your Google Drive connection expired. Reconnect to keep syncing.");
    }
    const transient = r.status === 429 || r.status >= 500 ||
      (r.status === 403 && /rateLimit|backendError/i.test(reason));
    if (transient && attempt < 3) { await wait(1000 * 2 ** attempt + Math.random() * 400); continue; }
    if (r.status === 404) throw Error("CM Document can't open this Google Doc. It may have been deleted, or it was never opened through CM Document. Use Open from Google Drive to choose it again.");
    if (r.status === 403 && /insufficient|appNotAuthorized|forbidden/i.test(reason))
      throw Error("Google didn't give CM Document access to this file. Use Open from Google Drive to choose it again.");
    if (r.status === 403 && /exportSizeLimit/i.test(reason))
      throw Error("This Google Doc is larger than Google's 10 MB export limit, so it can't be opened here.");
    if (transient) throw Error("Google Drive is busy right now. Your edits are safe on this device. Try again in a minute.");
    throw Error(detail?.error?.message || "Google Drive request failed (" + r.status + ").");
  }
}

function filePath(id) {
  if (!/^[\w-]+$/.test(id)) throw Error("Invalid Google Doc ID.");
  return "/drive/v3/files/" + id;
}

// The link stored with each draft: which Doc it is and the modifiedTime we
// last read or wrote. Drive's `version` also changes for invisible events,
// which caused false "document changed" errors, so it is no longer used.
function link(info) {
  return {id: info.id, name: info.name, modifiedTime: info.modifiedTime,
    canEdit: info.capabilities?.canEdit !== false};
}

export async function metadata(id) {
  return (await request(filePath(id) + "?supportsAllDrives=true&fields=" + fields)).json();
}

export async function listDocs(query, page = "") {
  const params = new URLSearchParams({q: "trashed = false and mimeType = '" + googleDoc + "'" +
    (query ? " and name contains '" + query.replaceAll("\\", "\\\\").replaceAll("'", "\\'") + "'" : ""),
    spaces: "drive", fields: "nextPageToken,files(" + fields + ")", orderBy: "modifiedTime desc", pageSize: 40,
    supportsAllDrives: true, includeItemsFromAllDrives: true});
  if (page) params.set("pageToken", page);
  return (await request("/drive/v3/files?" + params)).json();
}

export async function openDoc(id) {
  const info = await metadata(id);
  if (info.mimeType !== googleDoc) throw Error("Choose a Google Docs document.");
  const response = await request(filePath(id) + "/export?mimeType=" + encodeURIComponent(word));
  const bytes = new Uint8Array(await response.arrayBuffer());
  return {bytes, title: info.name, drive: link(info)};
}

// Has the Doc changed in Google Docs since `linked` was recorded?
export async function changedSince(linked) {
  const latest = await metadata(linked.id);
  return latest.modifiedTime !== linked.modifiedTime ? latest : null;
}

// Creates a new Google Doc (linked = null) or replaces the linked one.
// force skips the conflict check (the user chose to overwrite).
export async function save(bytes, title, linked, {force = false} = {}) {
  if (linked && !force) {
    const latest = await metadata(linked.id);
    if (latest.capabilities?.canEdit === false) throw Error("You only have view access to this Google Doc. Save a copy instead.");
    if (latest.modifiedTime !== linked.modifiedTime) throw new Conflict(latest);
  }
  const boundary = "CM" + crypto.randomUUID();
  const body = new Blob([
    "--" + boundary + "\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n",
    JSON.stringify({name: title, mimeType: googleDoc}),
    "\r\n--" + boundary + "\r\nContent-Type: " + word + "\r\n\r\n",
    bytes, "\r\n--" + boundary + "--\r\n"
  ]);
  const path = linked ? filePath(linked.id) : "/drive/v3/files";
  const result = await request("/upload" + path + "?uploadType=multipart&supportsAllDrives=true&fields=" + fields,
    {method: linked ? "PATCH" : "POST", body, headers: {"Content-Type": "multipart/related; boundary=" + boundary}});
  return link(await result.json());
}
