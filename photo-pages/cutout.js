// Asks the worker which part of a photo is the subject.
import { canvasOf } from "./picture.js";

const SIZE = 640;
let worker;
export const forget = () => { worker?.terminate(); worker = null; };

// Gives { width, height, data }, or null when no subject was found. `progress` hears how much of the first download is done.
export function findSubject(photo, { width, height }, progress, signal) {
  const pixels = (wide, high) => {
    const canvas = canvasOf(wide, high), context = canvas.getContext("2d", { willReadFrequently: true });
    context.fillStyle = "#fff";
    context.fillRect(0, 0, wide, high);
    context.drawImage(photo, 0, 0, wide, high);
    return context.getImageData(0, 0, wide, high).data;
  };
  const colors = pixels(width, height), guide = new Uint8Array(width * height), small = pixels(SIZE, SIZE);
  for (let at = 0; at < guide.length; at++) guide[at] = colors[at * 4] * .299 + colors[at * 4 + 1] * .587 + colors[at * 4 + 2] * .114;
  return new Promise((resolve, reject) => {
    worker ||= new Worker(new URL("./cutout-worker.js?v=photo", import.meta.url), { type: "module" });
    const done = () => { signal.removeEventListener("abort", stop); worker && (worker.onmessage = worker.onerror = null); };
    const fail = message => { done(); forget(); reject(new Error(message)); };
    const stop = () => { done(); forget(); reject(new DOMException("Cancelled", "AbortError")); };
    signal.addEventListener("abort", stop);
    worker.onmessage = ({ data }) => {
      if (data.share !== undefined) progress(data.share);
      else if (data.working) progress(1, true);
      else if (data.nothing) { done(); resolve(null); }
      else if (data.mask) { done(); resolve({ width, height, data: data.mask }); }
      else { console.warn(data.error); fail(data.download ? "The background remover couldn’t be downloaded. Check your connection and try again, or erase by hand." : "This device couldn’t find the background by itself. You can erase it by hand."); }
    };
    worker.onerror = event => { event.preventDefault?.(); fail("The background remover couldn’t start in this browser. You can erase the background by hand."); };
    worker.postMessage({ pixels: small, guide, width, height }, [small.buffer, guide.buffer]);
  });
}
