// Finds the subject of a photo with a small neural network, on this device. Runs apart from the page, so the page stays quick.
import * as ort from "./vendor/ort.wasm.min.mjs";

const SIZE = 640, PARTS = ["./vendor/cutout-0.bin", "./vendor/cutout-1.bin"], TOTAL = 30120000, CACHE = "cm-photo-cutout-1";
ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = new URL("./vendor/", import.meta.url).href;
ort.env.logLevel = "error";

// The network is a 30 MB download the first time, and is kept in this browser after that.
async function part(address, heard) {
  const url = new URL(address, import.meta.url).href;
  const cache = await caches.open(CACHE).catch(() => null), kept = await cache?.match(url);
  if (kept) { const bytes = new Uint8Array(await kept.arrayBuffer()); heard(bytes.length); return bytes; }
  const response = await fetch(url);
  if (!response.ok) throw new Error("status " + response.status);
  const pieces = [], reader = response.body.getReader();
  for (let next; !(next = await reader.read()).done;) { pieces.push(next.value); heard(next.value.length); }
  const blob = new Blob(pieces);
  await cache?.put(url, new Response(blob)).catch(() => {});
  return new Uint8Array(await blob.arrayBuffer());
}
let loading;
function load() {
  return loading ||= (async () => {
    let got = 0;
    const heard = bytes => { got += bytes; postMessage({ share: Math.min(1, got / TOTAL) }); };
    const parts = await Promise.all(PARTS.map(address => part(address, heard)));
    const network = await new Response(new Blob(parts).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
    return ort.InferenceSession.create(new Uint8Array(network), { executionProviders: ["wasm"] });
  })().catch(error => { loading = null; throw Object.assign(error, { download: true }); });
}

// Averages each value with its neighbors up to `reach` away.
function blur(from, width, height, reach) {
  const across = new Float32Array(from.length), result = new Float32Array(from.length);
  for (let y = 0; y < height; y++) {
    let sum = 0, many = 0;
    const row = y * width;
    for (let x = 0; x < Math.min(reach, width); x++) { sum += from[row + x]; many++; }
    for (let x = 0; x < width; x++) {
      if (x + reach < width) { sum += from[row + x + reach]; many++; }
      if (x - reach > 0) { sum -= from[row + x - reach - 1]; many--; }
      across[row + x] = sum / many;
    }
  }
  const sums = new Float64Array(width);
  let many = 0;
  const add = (y, sign) => { for (let x = 0, row = y * width; x < width; x++) sums[x] += sign * across[row + x]; many += sign; };
  for (let y = 0; y < Math.min(reach, height); y++) add(y, 1);
  for (let y = 0; y < height; y++) {
    if (y + reach < height) add(y + reach, 1);
    if (y - reach > 0) add(y - reach - 1, -1);
    for (let x = 0, row = y * width; x < width; x++) result[row + x] = sums[x] / many;
  }
  return result;
}
// Clears specks: pieces apart from the rest that are tiny next to the largest one.
function tidy(mask) {
  const piece = new Int32Array(mask.length), sizes = [0], stack = [];
  for (let start = 0; start < mask.length; start++) {
    if (piece[start] || mask[start] < .2) continue;
    const number = sizes.length;
    sizes.push(0);
    piece[start] = number;
    stack.push(start);
    while (stack.length) {
      const at = stack.pop(), x = at % SIZE;
      sizes[number]++;
      for (const next of [x > 0 && at - 1, x < SIZE - 1 && at + 1, at - SIZE, at + SIZE]) if (next !== false && next >= 0 && next < mask.length && !piece[next] && mask[next] >= .2) { piece[next] = number; stack.push(next); }
    }
  }
  const largest = sizes.reduce((most, size) => Math.max(most, size), 0);
  for (let at = 0; at < mask.length; at++) if (sizes[piece[at]] < largest * .015) mask[at] = 0;
}
// Enlarges the network's answer and pulls its edges onto the edges in the photo (a guided filter).
function refine(mask, guide, width, height) {
  const large = new Float32Array(width * height), light = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    const v = Math.min(SIZE - 1, Math.max(0, (y + .5) * SIZE / height - .5)), top = Math.floor(v), down = v - top, below = Math.min(SIZE - 1, top + 1);
    for (let x = 0; x < width; x++) {
      const u = Math.min(SIZE - 1, Math.max(0, (x + .5) * SIZE / width - .5)), left = Math.floor(u), over = u - left, right = Math.min(SIZE - 1, left + 1);
      large[y * width + x] = (mask[top * SIZE + left] * (1 - over) + mask[top * SIZE + right] * over) * (1 - down) + (mask[below * SIZE + left] * (1 - over) + mask[below * SIZE + right] * over) * down;
      light[y * width + x] = guide[y * width + x] / 255;
    }
  }
  const reach = Math.max(2, Math.round(Math.max(width, height) / 200)), times = (a, b) => a.map((value, at) => value * b[at]);
  const averageLight = blur(light, width, height, reach), averageMask = blur(large, width, height, reach);
  const both = blur(times(light, large), width, height, reach), square = blur(times(light, light), width, height, reach);
  const slope = new Float32Array(large.length), base = new Float32Array(large.length);
  for (let at = 0; at < large.length; at++) {
    slope[at] = (both[at] - averageLight[at] * averageMask[at]) / (square[at] - averageLight[at] ** 2 + .0004);
    base[at] = averageMask[at] - slope[at] * averageLight[at];
  }
  const slopes = blur(slope, width, height, reach), bases = blur(base, width, height, reach), result = new Uint8Array(large.length);
  // A little contrast clears the faint haze left around the subject.
  for (let at = 0; at < result.length; at++) result[at] = 255 * Math.min(1, Math.max(0, (slopes[at] * light[at] + bases[at] - .12) / .76));
  return result;
}

// Takes RGBA pixels of the photo squeezed into a SIZE square, and its brightness at width × height.
// Gives one value for each of those: 0 is background, 255 is subject.
onmessage = async ({ data: { pixels, guide, width, height } }) => {
  try {
    const session = await load();
    postMessage({ working: true });
    const count = SIZE * SIZE, input = new Float32Array(count * 3);
    let most = 1;
    for (let at = 0; at < pixels.length; at++) if (at % 4 < 3 && pixels[at] > most) most = pixels[at];
    for (let at = 0; at < count; at++) for (let color = 0; color < 3; color++) input[color * count + at] = pixels[at * 4 + color] / most - .5;
    const result = await session.run({ [session.inputNames[0]]: new ort.Tensor("float32", input, [1, 3, SIZE, SIZE]) }, [session.outputNames[0]]);
    const values = result[session.outputNames[0]].data, mask = new Float32Array(count);
    let low = Infinity, high = -Infinity;
    for (const value of values) { if (value < low) low = value; if (value > high) high = value; }
    // Nothing stood out from the background.
    if (high < .3) return postMessage({ nothing: true });
    for (let at = 0; at < count; at++) mask[at] = (values[at] - low) / (high - low);
    tidy(mask);
    const fine = refine(mask, guide, width, height);
    postMessage({ mask: fine }, [fine.buffer]);
  } catch (error) { postMessage({ error: String(error?.message || error), download: Boolean(error?.download) }); }
};
