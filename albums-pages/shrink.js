// Makes a photo small enough to send, on the device it is on. The copy has no location or camera details in it.
import { el } from "./common.js";

// Finds when a JPEG says it was taken. Other kinds of photos use the file's date.
async function takenAt(file) {
  try {
    const view = new DataView(await file.slice(0, 131072).arrayBuffer());
    if (view.getUint16(0) !== 0xffd8) return file.lastModified;
    for (let at = 2; at + 4 < view.byteLength; at += 2 + view.getUint16(at + 2)) {
      if (view.getUint16(at) === 0xffe1 && view.getUint32(at + 4) === 0x45786966) {
        const start = at + 10, little = view.getUint16(start) === 0x4949;
        const entry = (list, tag) => {
          for (let index = 0; index < view.getUint16(list, little); index++) {
            const place = list + 2 + index * 12;
            if (view.getUint16(place, little) === tag) return start + view.getUint32(place + 8, little);
          }
        };
        const details = entry(start + view.getUint32(start + 4, little), 0x8769);
        const text = details && entry(details, 0x9003);
        if (!text) break;
        const [, year, month, day, hour, minute, second] = /^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/
          .exec(String.fromCharCode(...new Uint8Array(view.buffer, text, 19)));
        return new Date(year, month - 1, day, hour, minute, second).getTime();
      }
      if (view.getUint8(at) !== 0xff || view.getUint16(at) === 0xffda) break;
    }
  } catch { /* Not every photo has this. */ }
  return file.lastModified;
}

const jpeg = (canvas, quality) => new Promise((done, fail) => canvas.toBlob(blob => blob ? done(blob) : fail(new Error("This photo is too large for this device.")), "image/jpeg", quality));
function draw(image, side, width, height) {
  const scale = Math.min(1, side / Math.max(width, height));
  const canvas = el("canvas", { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }), paper = canvas.getContext("2d");
  // See-through pictures get a white back, because JPEGs can't be see-through.
  paper.fillStyle = "#fff";
  paper.fillRect(0, 0, canvas.width, canvas.height);
  paper.imageSmoothingQuality = "high";
  paper.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
}

export async function shrink(file) {
  const url = URL.createObjectURL(file), image = el("img", { src: url });
  try {
    await image.decode().catch(() => {
      throw new Error(file.type.startsWith("video/") ? "Videos can’t be added." : /\.hei[cf]$/i.test(file.name) ? "This browser can’t open HEIC photos. Try from the iPhone that took it."
        : "This file can’t be opened as a photo.");
    });
    const large = draw(image, 1920, image.naturalWidth, image.naturalHeight), { width, height } = large;
    let result = await jpeg(large, .82);
    for (const quality of [.7, .55, .4]) if (result.size > 900000) result = await jpeg(large, quality);
    const small = await jpeg(draw(large, 560, width, height), .72);
    // Phones run out of memory without this.
    large.width = 0;
    return { image: result, small, width, height, taken: await takenAt(file) };
  } finally { URL.revokeObjectURL(url); }
}
