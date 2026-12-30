// Opens pictures and writes them as another type.
import { module } from "./script.js";

const LIMIT = matchMedia("(pointer: coarse)").matches ? 16e6 : 120e6; // Phones can't draw more dots than this at once.
export const MIMES = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" };

async function heic(blob) {
  const worker = new Worker(new URL("./heic-worker.js", import.meta.url));
  try {
    const bytes = await blob.arrayBuffer();
    const { width, height, pixels, error } = await new Promise((resolve, reject) => {
      worker.onmessage = event => resolve(event.data);
      worker.onerror = () => reject(new Error("The part that opens iPhone photos couldn’t load. Check your internet connection, then try again."));
      worker.postMessage(bytes, [bytes]);
    });
    if (error) throw new Error("This photo couldn’t be opened. It may be damaged.");
    return await createImageBitmap(new ImageData(pixels, width, height));
  } finally { worker.terminate(); }
}
// iPhone photos say what they are near the start of the file, whatever the file is called.
const isHeic = async blob => /^ftyp(hei[cxms]|hev[cxms]|mif1|msf1)/.test(new TextDecoder("latin1").decode(await blob.slice(4, 12).arrayBuffer()));

export async function open(blob) {
  const drawing = /svg/.test(blob.type) || /\.svg$/i.test(blob.name || "");
  if (!drawing) try { return await createImageBitmap(blob); } catch { if (await isHeic(blob)) return heic(blob); }
  // Drawings have no size in dots, so they need the slower way.
  const url = URL.createObjectURL(drawing ? new Blob([blob], { type: "image/svg+xml" }) : blob), image = new Image();
  try {
    image.src = url;
    await image.decode();
    let width = image.naturalWidth || 1024, height = image.naturalHeight || 1024;
    if (drawing) { const grow = Math.max(1, 2048 / Math.max(width, height)); width = Math.round(width * grow); height = Math.round(height * grow); }
    return { source: image, width, height, close() { URL.revokeObjectURL(url); } };
  } catch {
    URL.revokeObjectURL(url);
    throw new Error("This picture couldn’t be opened. It may be damaged, or a kind this browser can’t show.");
  }
}
export async function draw(blob, { paper, longest } = {}) {
  const picture = await open(blob);
  try {
    let shrink = Math.min(1, Math.sqrt(LIMIT / (picture.width * picture.height)));
    if (longest) shrink = Math.min(shrink, longest / Math.max(picture.width, picture.height));
    const canvas = document.createElement("canvas"), context = canvas.getContext("2d");
    canvas.width = Math.max(1, Math.round(picture.width * shrink)); canvas.height = Math.max(1, Math.round(picture.height * shrink));
    context.imageSmoothingQuality = "high";
    if (paper) { context.fillStyle = "#fff"; context.fillRect(0, 0, canvas.width, canvas.height); }
    context.drawImage(picture.source || picture, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally { picture.close(); }
}
export async function encode(canvas, to, quality) {
  const blob = await new Promise(resolve => canvas.toBlob(resolve, MIMES[to], quality));
  if (!blob) throw new Error("This picture is too big for this device. Try a smaller size.");
  if (blob.type !== MIMES[to]) throw new Error("This browser can’t make WebP pictures. Choose JPG or PNG.");
  return blob;
}
export const canWebp = () => new Promise(resolve => { const canvas = document.createElement("canvas"); canvas.width = canvas.height = 1; canvas.toBlob(blob => resolve(blob?.type === "image/webp"), "image/webp"); });

export async function convert(file, { to, quality, longest }) {
  const canvas = await draw(file, { paper: to === "jpg", longest });
  const made = await encode(canvas, to, quality);
  canvas.width = canvas.height = 0;
  return made;
}

// ---- Pictures in a PDF ----

// Which way up a JPG is shown: 1 is as it's stored.
function turned(bytes) {
  const view = new DataView(bytes);
  for (let at = 2; at + 4 < view.byteLength && view.getUint8(at) === 0xff;) {
    const kind = view.getUint8(at + 1), size = view.getUint16(at + 2);
    if (kind === 0xda) break;
    if (kind === 0xe1 && size > 16 && view.getUint32(at + 4) === 0x45786966) {
      const start = at + 10, little = view.getUint16(start) === 0x4949, list = start + view.getUint32(start + 4, little);
      if (list + 2 > view.byteLength) return 1;
      for (let i = 0, count = view.getUint16(list, little); i < count && list + 14 + i * 12 <= view.byteLength; i++) if (view.getUint16(list + 2 + i * 12, little) === 0x112) return view.getUint16(list + 10 + i * 12, little);
    }
    at += 2 + size;
  }
  return 1;
}
// A JPG without the notes about where and how it was taken.
function withoutNotes(bytes) {
  const all = new Uint8Array(bytes), kept = [all.subarray(0, 2)];
  let at = 2;
  while (at + 4 < all.length && all[at] === 0xff && all[at + 1] !== 0xda) {
    const next = at + 2 + all[at + 2] * 256 + all[at + 3];
    if (all[at + 1] !== 0xe1 && all[at + 1] !== 0xed && all[at + 1] !== 0xfe) kept.push(all.subarray(at, next));
    at = next;
  }
  kept.push(all.subarray(at));
  return new Blob(kept).arrayBuffer();
}
// Puts a picture in a PDF. JPGs go in as they are, so nothing is lost and the file stays small.
export async function forPdf(pdf, blob, { quality = .92, longest } = {}) {
  if (!longest) {
    const bytes = await blob.arrayBuffer(), start = new Uint8Array(bytes, 0, Math.min(4, bytes.byteLength));
    try {
      if (start[0] === 0xff && start[1] === 0xd8 && turned(bytes) === 1) return await pdf.embedJpg(await withoutNotes(bytes));
      if (start[0] === 0x89 && start[1] === 0x50 && blob.size < 8e6) return await pdf.embedPng(bytes);
    } catch (error) { console.warn(error); }
  }
  const canvas = await draw(blob, { longest }), clear = !/jpe?g|hei[cf]|bmp/i.test(blob.type + (blob.name || "")) && seeThrough(canvas);
  if (clear) return pdf.embedPng(await (await encode(canvas, "png")).arrayBuffer());
  return pdf.embedJpg(await (await encode(canvas, "jpg", quality)).arrayBuffer());
}
function seeThrough(canvas) {
  const small = document.createElement("canvas"), context = small.getContext("2d", { willReadFrequently: true });
  small.width = Math.min(400, canvas.width); small.height = Math.min(400, canvas.height);
  context.drawImage(canvas, 0, 0, small.width, small.height);
  const { data } = context.getImageData(0, 0, small.width, small.height);
  for (let at = 3; at < data.length; at += 4) if (data[at] < 250) return true;
  return false;
}
const LETTER = [612, 792], A4 = [595.28, 841.89];
export async function album(files, { quality, longest, paper, title }, progress) {
  const lib = await module("pdf-lib.min.mjs"), pdf = await lib.PDFDocument.create();
  pdf.setTitle(title);
  pdf.setProducer("CM File converter");
  for (const [at, file] of files.entries()) {
    const picture = await forPdf(pdf, file, { quality, longest });
    // Each sheet lies the way its picture does, with a small margin.
    const sheet = picture.width > picture.height ? [...paper === "a4" ? A4 : LETTER].reverse() : paper === "a4" ? A4 : LETTER, page = pdf.addPage(sheet);
    const fit = Math.min((sheet[0] - 36) / picture.width, (sheet[1] - 36) / picture.height), width = picture.width * fit, height = picture.height * fit;
    page.drawImage(picture, { x: (sheet[0] - width) / 2, y: (sheet[1] - height) / 2, width, height });
    progress((at + 1) / files.length);
  }
  return new Blob([await pdf.save()], { type: "application/pdf" });
}
