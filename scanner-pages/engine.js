// Opens photos and makes finished pages from them. The slow part runs in paper-worker.js.
export const LONGEST = 3600, SHARP = 2900, SMALL = 1700;

// A worker of its own. The camera and the pages each have one, so neither waits for the other.
export function worker() {
  const waiting = new Map(), thread = new Worker(new URL("./paper-worker.js?v=scanner", import.meta.url), { type: "module" });
  let count = 0;
  thread.onmessage = ({ data: { id, result, error } }) => { const job = waiting.get(id); waiting.delete(id); if (error) job.reject(new Error(error)); else job.resolve(result); };
  thread.onerror = event => { event.preventDefault(); for (const job of waiting.values()) job.reject(new Error("This browser couldn’t start the scanner. Update it, or try another one.")); waiting.clear(); };
  return {
    ask: (task, value) => new Promise((resolve, reject) => {
      const id = ++count;
      waiting.set(id, { resolve, reject });
      thread.postMessage({ id, task, value }, value.picture ? [value.picture.data.buffer] : []);
    }),
    stop: () => thread.terminate()
  };
}

export function canvasOf(width, height) { return Object.assign(document.createElement("canvas"), { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) }); }
export const blobOf = (canvas, type, quality) => new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("This photo is too big for this browser.")), type, quality));
function drawn(source, longest) {
  const width = source.videoWidth || source.width, height = source.videoHeight || source.height, scale = Math.min(1, longest / Math.max(width, height)), canvas = canvasOf(width * scale, height * scale);
  const context = canvas.getContext("2d", { willReadFrequently: true });
  // Paper with a see-through background is white, not black.
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingQuality = "high";
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}
export function dots(source, longest) {
  const canvas = drawn(source, longest), { data, width, height } = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);
  return { data, width, height };
}
async function decode(file) {
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (bitmap) return bitmap;
  const url = URL.createObjectURL(file);
  try { const image = Object.assign(new Image(), { src: url }); await image.decode(); return image; }
  catch { throw new Error(/hei[cf]/i.test(file.type + file.name) ? "This browser can’t open HEIC photos. Open it in Safari, or save it as a JPEG first." : "“" + (file.name || "That photo") + "” can’t be opened. Choose a JPEG, PNG or WebP photo."); }
  finally { URL.revokeObjectURL(url); }
}
// Drawing a photo again turns it the right way up, and leaves out where it was taken.
export async function openPhoto(source) {
  const picture = source instanceof Blob ? await decode(source) : source, canvas = drawn(picture, LONGEST);
  picture.close?.();
  const blob = await blobOf(canvas, "image/jpeg", .93), { data, width, height } = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);
  return { blob, picture: { data, width, height } };
}
export async function readPhoto(blob) {
  const bitmap = await decode(blob), picture = dots(bitmap, LONGEST);
  bitmap.close?.();
  return picture;
}
// A finished page: a picture to show and save, a small one for the list, and its dots when it's black and white.
export async function finish(threads, picture, { corners, turn, look }, small) {
  const made = await threads.ask("make", { picture, corners, turn, look, longest: small ? SMALL : SHARP });
  const canvas = canvasOf(made.width, made.height);
  canvas.getContext("2d").putImageData(new ImageData(made.data, made.width, made.height), 0, 0);
  const blob = made.bits ? await blobOf(canvas, "image/png") : await blobOf(canvas, "image/jpeg", small ? .68 : .84);
  const jpeg = made.bits && typeof CompressionStream !== "function" ? await blobOf(canvas, "image/jpeg", .7) : null;
  return { blob, jpeg, bits: made.bits, width: made.width, height: made.height, shape: made.shape, thumb: small ? null : await blobOf(drawn(canvas, 420), "image/jpeg", .85) };
}
