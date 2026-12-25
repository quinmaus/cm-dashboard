// The person's sources, shared by the Citations app and CM Document. They are one JSON file in the
// person's own Google Drive, reached with the limited drive.file permission from the CM Apps sign-in.
const base = "https://www.googleapis.com";
const marker = "citations";
const YEAR = 365 * 86400000;
const wait = time => new Promise(resolve => setTimeout(resolve, time));

export class NeedsDrive extends Error {
  constructor() { super("Citations keeps your sources in your Google Drive. Connect it to continue."); }
}

export const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), byte => (byte % 36).toString(36)).join("");

async function request(path, options = {}) {
  for (let attempt = 0; ; attempt++) {
    const token = await cmSession.google("drive");
    if (!token) throw new NeedsDrive();
    let response;
    try {
      response = await fetch(base + path, { ...options, cache: "no-store", referrerPolicy: "no-referrer",
        headers: { ...options.headers, Authorization: "Bearer " + token } });
    } catch {
      if (attempt < 2) { await wait(700 * 2 ** attempt); continue; }
      throw new Error("Couldn’t reach Google Drive. Check your connection and try again.");
    }
    if (response.ok) return response;
    if (response.status === 401) {
      cmSession.forgetGoogle("drive");
      if (!attempt) continue;
      throw new NeedsDrive();
    }
    const reason = (await response.json().catch(() => null))?.error?.errors?.[0]?.reason || "";
    if ((response.status === 429 || response.status >= 500 || /rateLimit|backendError/i.test(reason)) && attempt < 2) {
      await wait(1000 * 2 ** attempt);
      continue;
    }
    if (/storageQuota/i.test(reason)) throw new Error("Your Google Drive is full, so this couldn’t be saved.");
    throw new Error("Google Drive couldn’t finish this (" + response.status + "). Try again.");
  }
}

// ---- Merging. Each record keeps the time it last changed, and the newest wins. ----

const empty = () => ({ version: 1, projects: [], sources: [] });
function mergeLists(...lists) {
  const byId = new Map();
  for (const item of lists.flat()) {
    if (!item || typeof item.id !== "string") continue;
    const known = byId.get(item.id);
    if (!known || (item.updated || 0) > (known.updated || 0)) byId.set(item.id, item);
  }
  // Deleted records stay for a while, so another open tab can't bring them back.
  return [...byId.values()].filter(item => !item.deleted || item.updated > Date.now() - YEAR);
}
export const merge = (...models) => ({ version: 1,
  projects: mergeLists(...models.map(model => model?.projects || [])),
  sources: mergeLists(...models.map(model => model?.sources || [])) });

// ---- The file ----

let fileId;
async function find() {
  const query = new URLSearchParams({ q: "trashed = false and appProperties has { key='cmApp' and value='" + marker + "' }",
    spaces: "drive", fields: "files(id)", orderBy: "createdTime", pageSize: "10" });
  return (await (await request("/drive/v3/files?" + query)).json()).files || [];
}

async function readFile(id) {
  const text = await (await request("/drive/v3/files/" + encodeURIComponent(id) + "?alt=media")).text();
  let model;
  try { model = JSON.parse(text || "{}"); } catch { /* Handled below. */ }
  // Never carry on with a file that can't be read, because saving would replace it.
  if (!model || typeof model !== "object" || (model.sources && !Array.isArray(model.sources)) || (model.projects && !Array.isArray(model.projects))) {
    throw new Error("The CM Citations file in your Google Drive can’t be read. Use File versions in Google Drive to go back to an earlier one.");
  }
  if (model.version > 1) throw new Error("Your sources were saved by a newer version of Citations. Reload this page.");
  return model;
}

// Two devices that start at the same moment can each make a file, so every match is read.
export async function load() {
  const files = await find();
  fileId = files[0]?.id;
  return merge(empty(), ...await Promise.all(files.map(file => readFile(file.id))));
}

async function write(model) {
  const metadata = { name: "CM Citations.json", mimeType: "application/json", appProperties: { cmApp: marker },
    description: "Your sources from CM Citations. Deleting this file deletes them." };
  const boundary = "cm" + crypto.randomUUID();
  const body = "--" + boundary + "\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n" + JSON.stringify(fileId ? {} : metadata) +
    "\r\n--" + boundary + "\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n" + JSON.stringify(model) + "\r\n--" + boundary + "--";
  const path = "/upload/drive/v3/files" + (fileId ? "/" + encodeURIComponent(fileId) : "") + "?uploadType=multipart&fields=id";
  const saved = await request(path, { method: fileId ? "PATCH" : "POST", body, headers: { "Content-Type": "multipart/related; boundary=" + boundary } });
  fileId = (await saved.json()).id;
}

// Saves changed records on top of whatever another tab or device saved since. One save runs at a time.
let queue = Promise.resolve();
export function save(changes) {
  const job = async () => {
    const model = merge(await load(), changes);
    await write(model);
    return model;
  };
  queue = queue.catch(() => {}).then(job);
  return queue;
}

export const active = list => list.filter(item => !item.deleted);
