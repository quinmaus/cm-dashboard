"use strict";

// Downloads files that people sent, and saves them to the owner's Google Drive.
window.cmDropSave = (() => {
  const { el } = cmDrop;

  // Always saved as plain bytes, so a file someone sent never opens as a page on this site.
  function download(name, blob) {
    const url = URL.createObjectURL(new Blob([blob], { type: "application/octet-stream" }));
    el("a", { href: url, download: name }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  // Two people often send files with the same name.
  function different(files) {
    const used = new Set();
    return files.map(file => {
      const [, start, end] = file.name.match(/^(.+?)(\.[^.]*)?$/);
      let name = file.name;
      for (let count = 2; used.has(name.toLowerCase()); count++) name = start + " (" + count + ")" + (end || "");
      used.add(name.toLowerCase());
      return { ...file, name };
    });
  }

  // ---- One .zip. Files go in as they are, because most are already compressed. ----

  const table = Uint32Array.from({ length: 256 }, (_, value) => {
    for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ value >>> 1 : value >>> 1;
    return value;
  });
  function crc(bytes) {
    let sum = -1;
    for (const byte of bytes) sum = table[(sum ^ byte) & 255] ^ sum >>> 8;
    return ~sum >>> 0;
  }
  async function zip(files, date) {
    const parts = [], index = [];
    let at = 0;
    const time = date.getHours() << 11 | date.getMinutes() << 5 | date.getSeconds() >> 1;
    const day = date.getFullYear() - 1980 << 9 | date.getMonth() + 1 << 5 | date.getDate();
    for (const { name, blob } of files) {
      const bytes = new Uint8Array(await blob.arrayBuffer()), title = new TextEncoder().encode(name), sum = crc(bytes);
      // The same details go before each file and again in the list at the end. 0x800 says that names are in UTF-8.
      const head = (length, start) => {
        const view = new DataView(new ArrayBuffer(length));
        let place = start;
        for (const [value, width] of [[20, 2], [0x800, 2], [0, 2], [time, 2], [day, 2], [sum, 4], [bytes.length, 4], [bytes.length, 4], [title.length, 2]]) {
          if (width === 2) view.setUint16(place, value, true);
          else view.setUint32(place, value, true);
          place += width;
        }
        return view;
      };
      const first = head(30, 4), listed = head(46, 6);
      first.setUint32(0, 0x04034b50, true);
      listed.setUint32(0, 0x02014b50, true);
      listed.setUint16(4, 20, true);
      listed.setUint32(42, at, true);
      parts.push(first, title, blob);
      index.push(listed, title);
      at += 30 + title.length + bytes.length;
    }
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, files.length, true);
    end.setUint16(10, files.length, true);
    end.setUint32(12, index.reduce((sum, part) => sum + part.byteLength, 0), true);
    end.setUint32(16, at, true);
    return new Blob([...parts, ...index, end]);
  }

  // ---- Google Drive ----

  const base = "https://www.googleapis.com";
  async function drive(path, options = {}) {
    const token = await cmSession.google("drive");
    if (!token) throw new Error("Allow Google Drive, then try again.");
    let response;
    try { response = await fetch(path.startsWith(base + "/") ? path : base + path, { ...options, headers: { ...options.headers, Authorization: "Bearer " + token } }); }
    catch { throw new Error("Could not reach Google Drive. Check your connection and try again."); }
    if (response.ok) return response;
    if (response.status === 401) cmSession.forgetGoogle("drive");
    const problem = await response.json().catch(() => null);
    throw new Error(response.status === 401 ? "Google Drive needs you to try again." : problem?.error?.message || "Google Drive could not save the file.");
  }
  const json = { "Content-Type": "application/json; charset=UTF-8" };
  const folderType = "application/vnd.google-apps.folder";
  // Finds a folder that File drop made before, even if it was renamed or moved.
  async function folder(mark, name, parent) {
    const query = "mimeType='" + folderType + "' and trashed=false and appProperties has { key='cmDrop' and value='" + mark + "' }";
    const { files } = await (await drive("/drive/v3/files?" + new URLSearchParams({ q: query, fields: "files(id)", pageSize: 1 }))).json();
    if (files.length) return files[0].id;
    return (await (await drive("/drive/v3/files?fields=id", { method: "POST", headers: json,
      body: JSON.stringify({ name, mimeType: folderType, appProperties: { cmDrop: mark }, ...(parent && { parents: [parent] }) }) })).json()).id;
  }
  const linkFolder = async link => folder(link.id, link.title, await folder("all", "File drop"));
  async function toDrive(parent, file, blob, about) {
    const type = file.type || "application/octet-stream";
    const start = await drive("/upload/drive/v3/files?uploadType=resumable&fields=id", { method: "POST", headers: { ...json, "X-Upload-Content-Type": type },
      body: JSON.stringify({ name: file.name, mimeType: type, description: about, parents: [parent] }) });
    const place = start.headers.get("Location");
    if (!place || new URL(place).origin !== base) throw new Error("Google Drive could not start saving. Try again.");
    await drive(place, { method: "PUT", body: blob });
  }
  return { download, different, zip, linkFolder, toDrive };
})();
