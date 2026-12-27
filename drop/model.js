// Checks what people type and send.
export class Problem extends Error {
  constructor(message, more) { super(message); this.more = more; }
}

export const PART = 1048576;
export const FILES_LIMIT = 20;
export const partsOf = size => Math.ceil(size / PART);
export const isUuid = value => typeof value === "string" && /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
export const isLink = value => typeof value === "string" && /^[a-z2-7]{16}$/.test(value);
export const newLink = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), value => "abcdefghijklmnopqrstuvwxyz234567"[value % 32]).join("");

// Characters that hide or reorder text could make "photo[reversed]gpj.exe" look like a picture.
const hidden = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u061C\u200B\u200E\u200F\u2028-\u202E\u2060-\u2069\uFEFF]/g;
const tidy = (value, limit) => typeof value === "string" ? value.replace(hidden, "").trim().slice(0, limit) : "";
const line = (value, limit) => tidy(typeof value === "string" ? value.replace(/\s+/g, " ") : "", limit);

export function cleanDrop(value) {
  const title = line(value?.title, 120);
  if (!title) throw new Problem("Give the link a name.");
  const closes = value.closes || "";
  if (closes && (typeof closes !== "string" || Number.isNaN(Date.parse(closes)))) throw new Problem("Choose the closing date again.");
  return {title, about: tidy(value.about, 1000), closes: closes && new Date(closes).toISOString()};
}

export function cleanFileName(value) {
  let name = line(value, 1000).replace(/[\\/:*?"<>|]/g, "_").replace(/^\.+|[. ]+$/g, "");
  // Shortens long names in the middle, so the type at the end stays.
  if (name.length > 150) name = name.slice(0, 130) + name.slice(-20);
  return name || "file";
}

export function cleanDelivery(value, most) {
  const name = line(value?.name, 80);
  if (!name) throw new Problem("Add your name.", {field: "name"});
  const list = Array.isArray(value.files) ? value.files : [];
  if (!list.length) throw new Problem("Choose a file first.", {field: "files"});
  if (list.length > FILES_LIMIT) throw new Problem("Send up to " + FILES_LIMIT + " files at a time.", {field: "files"});
  const files = list.map(file => {
    const size = file?.size, title = cleanFileName(file?.name);
    if (!Number.isSafeInteger(size) || size < 0) throw new Problem("Choose the files again.", {field: "files"});
    if (size > most) throw new Problem("“" + title + "” is over " + most / 1048576 + " MB.", {field: "files"});
    return {name: title, size, type: /^[\w.+-]{1,60}\/[\w.+-]{1,100}$/.test(file.type) ? file.type : ""};
  });
  return {name, note: tidy(value.note, 1000), files};
}
