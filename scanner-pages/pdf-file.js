// Writes a PDF with one picture on each page. A page is { blob, width, height, size: [inches wide, inches high] },
// where blob is a JPEG, or { bits, … } for black and white, with eight dots to a byte and white as 1.
const POINTS = 72, LETTER = [8.5, 11], A4 = [8.27, 11.69];
export const canPack = typeof CompressionStream === "function";

async function pack(bits, width, height) {
  // Each row is written as what changed from the row above, which is mostly nothing.
  const line = Math.ceil(width / 8), rows = new Uint8Array((line + 1) * height);
  for (let y = 0; y < height; y++) {
    rows[y * (line + 1)] = 2;
    for (let x = 0; x < line; x++) rows[y * (line + 1) + 1 + x] = bits[y * line + x] - (y ? bits[(y - 1) * line + x] : 0);
  }
  return new Uint8Array(await new Response(new Blob([rows]).stream().pipeThrough(new CompressionStream("deflate"))).arrayBuffer());
}
const words = text => "<FEFF" + [...Array(text.length).keys()].map(at => text.charCodeAt(at).toString(16).padStart(4, "0")).join("").toUpperCase() + ">";
const round = value => String(Math.round(value * 100) / 100);

export async function writePdf(pages, { title = "Scan", paper = "match", when = new Date() } = {}) {
  const parts = [], starts = [], encode = text => new TextEncoder().encode(text);
  let length = 0;
  const add = part => { const bytes = typeof part === "string" ? encode(part) : part; parts.push(bytes); length += bytes.length; };
  const object = (number, ...body) => { starts[number] = length; add(number + " 0 obj\n"); body.forEach(add); add("\nendobj\n"); };
  // The second line tells programs that the file isn't plain text.
  add("%PDF-1.5\n");
  add(new Uint8Array([37, 200, 201, 202, 203, 10]));
  const day = when.toISOString().replace(/[-:T]/g, "").slice(0, 14);
  object(1, "<< /Type /Catalog /Pages 2 0 R >>");
  object(2, "<< /Type /Pages /Count " + pages.length + " /Kids [" + pages.map((_, at) => 4 + at * 3 + " 0 R").join(" ") + "] >>");
  object(3, "<< /Title " + words(title) + " /Producer (CM Scanner) /CreationDate (D:" + day + "Z) >>");
  for (const [at, page] of pages.entries()) {
    const first = 4 + at * 3, [wide, high] = page.size, tall = high >= wide;
    const sheet = paper === "match" ? page.size : tall ? (paper === "a4" ? A4 : LETTER) : [...(paper === "a4" ? A4 : LETTER)].reverse();
    // A receipt keeps its real shape in the middle of a bigger sheet.
    const fit = Math.min(sheet[0] / wide, sheet[1] / high), [width, height] = [wide * fit * POINTS, high * fit * POINTS], [sheetWide, sheetHigh] = sheet.map(value => value * POINTS);
    const draw = "q " + round(width) + " 0 0 " + round(height) + " " + round((sheetWide - width) / 2) + " " + round((sheetHigh - height) / 2) + " cm /Page Do Q";
    object(first, "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 " + round(sheetWide) + " " + round(sheetHigh) + "] /Resources << /XObject << /Page " + (first + 2) + " 0 R >> >> /Contents " + (first + 1) + " 0 R >>");
    object(first + 1, "<< /Length " + draw.length + " >>\nstream\n" + draw + "\nendstream");
    const packed = page.bits && canPack, bytes = packed ? await pack(page.bits, page.width, page.height) : new Uint8Array(await page.blob.arrayBuffer());
    object(first + 2, "<< /Type /XObject /Subtype /Image /Width " + page.width + " /Height " + page.height + (packed
      ? " /ColorSpace /DeviceGray /BitsPerComponent 1 /Filter /FlateDecode /DecodeParms << /Predictor 15 /Colors 1 /BitsPerComponent 1 /Columns " + page.width + " >>"
      : " /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode") + " /Length " + bytes.length + " >>\nstream\n", bytes, "\nendstream");
  }
  const table = length, count = starts.length;
  add("xref\n0 " + count + "\n0000000000 65535 f \n" + starts.slice(1).map(start => String(start).padStart(10, "0") + " 00000 n \n").join(""));
  add("trailer\n<< /Size " + count + " /Root 1 0 R /Info 3 0 R >>\nstartxref\n" + table + "\n%%EOF\n");
  return new Blob(parts, { type: "application/pdf" });
}
