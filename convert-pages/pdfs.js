// Reads PDFs: a picture of each page, or the words in them.
import { module, vendor } from "./script.js";
import { encode } from "./pictures.js";

async function open(file) {
  const pdfjs = await module("pdf.min.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = vendor + "pdf.worker.min.mjs";
  const task = pdfjs.getDocument({ data: await file.arrayBuffer(), cMapUrl: vendor + "cmaps/", standardFontDataUrl: vendor + "standard_fonts/", wasmUrl: vendor + "wasm/", isEvalSupported: false });
  try { return { pdf: await task.promise, close: () => task.destroy() }; }
  catch (error) {
    throw new Error(error?.name === "PasswordException" ? "This PDF has a password, so it can’t be converted here." : "This PDF couldn’t be opened. It may be damaged.");
  }
}
export async function pages(file, { to, quality, dpi }, progress, stopped) {
  const { pdf, close } = await open(file), made = [];
  try {
    for (let at = 1; at <= pdf.numPages; at++) {
      stopped();
      const page = await pdf.getPage(at), plain = page.getViewport({ scale: 1 });
      // Posters and plans would need more dots than a browser can draw.
      const scale = Math.min(dpi / 72, 8000 / Math.max(plain.width, plain.height), Math.sqrt(16e6 / (plain.width * plain.height))), viewport = page.getViewport({ scale });
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(viewport.width); canvas.height = Math.round(viewport.height);
      await page.render({ canvas, viewport, background: "#fff" }).promise;
      made.push(await encode(canvas, to, quality));
      canvas.width = canvas.height = 0;
      page.cleanup();
      progress(at / pdf.numPages);
    }
  } finally { close(); }
  return made;
}
export async function text(file, progress, stopped) {
  const { pdf, close } = await open(file), sheets = [];
  try {
    for (let at = 1; at <= pdf.numPages; at++) {
      stopped();
      const { items } = await (await pdf.getPage(at)).getTextContent();
      let words = "", last = null;
      for (const item of items) {
        if (item.str && last && Math.abs(item.transform[5] - last.y) > last.size * 1.75 && words.endsWith("\n")) words += "\n";
        words += item.str + (item.hasEOL ? "\n" : "");
        if (item.str.trim()) last = { y: item.transform[5], size: item.height || Math.abs(item.transform[3]) || 10 };
      }
      sheets.push(words.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim());
      progress(at / pdf.numPages);
    }
  } finally { close(); }
  const all = sheets.filter(Boolean).join("\n\n");
  if (!all) throw new Error("There are no words to copy in this PDF. Its pages are pictures, like a scan.");
  return all + "\n";
}
