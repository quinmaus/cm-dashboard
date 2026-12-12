const hub = "https://login.charlesmaus.com";
const googleDoc = "application/vnd.google-apps.presentation";
export const pptx = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
const fields = "id,name,version,mimeType,modifiedTime,capabilities(canEdit)";
const base = "https://www.googleapis.com";
let session;

export function disconnect() { session = null; }
export function connected() { return session?.expires > Date.now() ? session : null; }

export function authorize(all = false) {
  const nonce = crypto.randomUUID();
  const popup = window.open(hub + "/presentation-drive.html#nonce=" + nonce + "&access=" + (all ? "all" : "limited"),
    "_blank", "popup,width=540,height=610");
  if (!popup) throw Error("Allow popups for CM Presentation and try again.");
  return new Promise((resolve, reject) => {
    const stop = () => {
      clearInterval(timer);
      removeEventListener("message", receive);
    };
    const deadline = Date.now() + 240000;
    const timer = setInterval(() => {
      if (popup.closed || Date.now() > deadline) {
        stop();
        reject(Error("Drive connection cancelled or timed out."));
      }
    }, 800);
    function receive({origin, source, data}) {
      if (origin !== hub || source !== popup || data?.nonce !== nonce ||
          data.type !== "cm-presentation-drive" || !data.token || !Number.isFinite(data.expires)) return;
      stop();
      session = { token: data.token, all, expires: Date.now() + (data.expires - 40) * 1000 };
      resolve();
    }
    addEventListener("message", receive);
  });
}

async function request(path, options = {}) {
  const current = connected();
  if (!current) throw Error("Reconnect Google Drive to continue.");
  const r = await fetch(base + path, { ...options, redirect: "error",
    headers: { ...options.headers, Authorization: "Bearer " + current.token } });
  if (r.status === 401) {
    disconnect();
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
      throw Error("The original changed or is read-only. Save a copy instead.");
    }
  }
  const path = original ? filePath(original.id) : "/drive/v3/files";
  const result = await request("/upload" + path + "?uploadType=multipart&supportsAllDrives=true&fields=" + fields,
    { method: original ? "PATCH" : "POST", body, headers: {"Content-Type": "multipart/related; boundary=" + boundary} });
  return result.json();
}
