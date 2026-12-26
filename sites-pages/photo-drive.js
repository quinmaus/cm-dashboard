// Pictures from Photo editor in the person's own Google Drive. Sites has a copy of this file.
const base = "https://www.googleapis.com";
const fields = "id,name,mimeType,modifiedTime,size,trashed";
const pause = attempt => new Promise(resolve => setTimeout(resolve, 900 * 2 ** attempt));
export const titleOf = file => file.name.replace(/\.(png|jpe?g|webp)$/i, "");

export function photoDrive(connection) {
  async function request(path, options = {}) {
    for (let attempt = 0; ; attempt++) {
      const token = await connection.token();
      if (!token) throw new Error("Connect Google Drive to continue.");
      let response;
      try {
        response = await fetch(base + path, { ...options, redirect: "error", headers: { ...options.headers, Authorization: "Bearer " + token } });
      } catch {
        // Repeating a new file could save it twice.
        if (attempt < 2 && (!options.method || options.method === "GET")) { await pause(attempt); continue; }
        throw new Error("Couldn’t reach Google Drive. Check your internet connection.");
      }
      if (response.ok) return response;
      if (response.status === 401) {
        connection.refused();
        if (!attempt) continue;
        throw new Error("Your Google Drive connection expired. Connect it again.");
      }
      if (response.status === 404) throw Object.assign(new Error("This photo isn’t in your Google Drive any more. It may have been deleted, or it belongs to another account."), { missing: true });
      const problem = await response.json().catch(() => null), reason = problem?.error?.errors?.[0]?.reason || "";
      const busy = response.status === 429 || response.status >= 500 || /rateLimit/i.test(reason);
      if (busy && attempt < 2) { await pause(attempt); continue; }
      throw new Error(busy ? "Google Drive is busy. Try again in a minute." : /quota/i.test(reason) ? "Your Google Drive is full. Download the photo instead, or free some space."
        : problem?.error?.message || "Google Drive request failed (" + response.status + ").");
    }
  }
  return {
    // Photos that were saved here, newest first.
    async list() {
      const query = new URLSearchParams({ q: "appProperties has { key='cmApp' and value='photo' } and trashed = false", spaces: "drive",
        fields: "files(" + fields + ")", orderBy: "modifiedTime desc", pageSize: 60 });
      return (await (await request("/drive/v3/files?" + query)).json()).files;
    },
    async read(id) {
      if (!/^[\w-]+$/.test(id)) throw new Error("That file couldn’t be opened.");
      const path = "/drive/v3/files/" + id + "?supportsAllDrives=true";
      const info = await (await request(path + "&fields=" + fields)).json();
      if (!info.mimeType.startsWith("image/")) throw new Error("Choose a photo.");
      if (Number(info.size) > 1e8) throw new Error("“" + info.name + "” is over 100 MB, which is too big to open.");
      return new File([await (await request(path + "&alt=media")).blob()], info.name, { type: info.mimeType });
    },
    // Saves a new file, or a newer version of one that was saved here.
    async save(id, name, blob) {
      const edge = "cm-photo-" + crypto.randomUUID();
      const about = { name, mimeType: blob.type, appProperties: { cmApp: "photo" } };
      const body = new Blob(["--" + edge + "\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n" + JSON.stringify(about) + "\r\n--" + edge + "\r\nContent-Type: " + blob.type + "\r\n\r\n", blob, "\r\n--" + edge + "--"]);
      return (await request("/upload/drive/v3/files" + (id ? "/" + id : "") + "?uploadType=multipart&fields=" + fields,
        { method: id ? "PATCH" : "POST", headers: { "Content-Type": "multipart/related; boundary=" + edge }, body })).json();
    }
  };
}

// Fills `place(file)` elements with small pictures as they come into view, a few at a time.
export function thumbnails(read) {
  const kept = new Map(), waiting = [], jobs = new WeakMap();
  let working = 0;
  const watcher = new IntersectionObserver(entries => {
    for (const { isIntersecting, target } of entries) if (isIntersecting) { watcher.unobserve(target); waiting.push(target); }
    next();
  }, { rootMargin: "200px" });
  async function small(file) {
    const bitmap = await createImageBitmap(await read(file.id)), scale = Math.min(1, 400 / Math.max(bitmap.width, bitmap.height)), canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    return canvas.toDataURL("image/png");
  }
  async function next() {
    if (working >= 3) return;
    const spot = waiting.shift();
    if (!spot) return;
    working++;
    const file = jobs.get(spot), key = file.id + file.modifiedTime;
    try {
      if (!kept.has(key)) kept.set(key, small(file));
      const image = new Image();
      image.alt = "";
      image.src = await kept.get(key);
      spot.replaceChildren(image);
    } catch { kept.delete(key); spot.textContent = "No preview"; }
    working--;
    next();
  }
  return {
    show(spot, file) { jobs.set(spot, file); watcher.observe(spot); next(); },
    stop() { watcher.disconnect(); waiting.length = 0; }
  };
}
