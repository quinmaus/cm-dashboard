import * as connection from "../auth/google-drive.js";
export {resume, connected, connect, disconnect, lock} from "../auth/google-drive.js";
const googleDoc = "application/vnd.google-apps.presentation";
export const pptx = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
const fields = "id,name,version,mimeType,modifiedTime,capabilities(canEdit)";
const base = "https://www.googleapis.com";

export const pick = () => connection.pick("presentation");

async function request(path, options = {}, retried = false) {
  const token = await connection.token();
  if (!token) throw Error("Reconnect Google Drive to continue.");
  const r = await fetch(base + path, { ...options, redirect: "error",
    headers: { ...options.headers, Authorization: "Bearer " + token } });
  if (r.status === 401) {
    connection.refused();
    if (!retried) return request(path, options, true);
    throw Error("Google access expired. Connect again.");
  }
  if (!r.ok) {
    const detail = await r.json().catch(() => null);
    throw Error(detail?.error?.message || "Google Drive request failed (" + r.status + ").");
  }
  return r;
}

export async function listDocs(query, page = "") {
  const params = new URLSearchParams({ q: "trashed = false and mimeType = '" + googleDoc + "'" +
    (query ? " and name contains '" + query.replaceAll("\\", "\\\\").replaceAll("'", "\\'") + "'" : ""),
    spaces: "drive", fields: "nextPageToken,files(" + fields + ")", orderBy: "modifiedTime desc", pageSize: 40 });
  if (page) params.set("pageToken", page);
  return (await request("/drive/v3/files?" + params)).json();
}

function filePath(id) {
  if (!/^[\w-]+$/.test(id)) throw Error("Invalid Google Slides presentation ID.");
  return "/drive/v3/files/" + id;
}

async function metadata(id) {
  return (await request(filePath(id) + "?supportsAllDrives=true&fields=" + fields)).json();
}

export async function openDoc(id) {
  const info = await metadata(id);
  if (info.mimeType !== googleDoc) throw Error("Select a Google Slides document.");
  const response = await request(filePath(id) + "/export?mimeType=" + encodeURIComponent(pptx));
  const bytes = new Uint8Array(await response.arrayBuffer());
  if ((await metadata(id)).version !== info.version) throw Error("This presentation changed while opening. Try again.");
  return { bytes, title: info.name, drive: info };
}

export async function publish(bytes, title, original) {
  const boundary = "CM" + crypto.randomUUID();
  const body = new Blob([
    "--" + boundary + "\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n",
    JSON.stringify({name: title, mimeType: googleDoc}),
    "\r\n--" + boundary + "\r\nContent-Type: " + pptx + "\r\n\r\n",
    bytes, "\r\n--" + boundary + "--\r\n"
  ]);
  if (original) {
    const latest = await metadata(original.id);
    if (!latest.capabilities?.canEdit || !original.version || latest.version !== original.version) {
      throw Object.assign(Error("The original changed or is read-only. Save a copy instead."), {conflict: true});
    }
  }
  const path = original ? filePath(original.id) : "/drive/v3/files";
  const result = await request("/upload" + path + "?uploadType=multipart&supportsAllDrives=true&fields=" + fields,
    { method: original ? "PATCH" : "POST", body, headers: {"Content-Type": "multipart/related; boundary=" + boundary} });
  return result.json();
}
