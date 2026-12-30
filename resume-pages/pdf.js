// Writes the pages from designs.js as a PDF with real text, so job sites can read it and links can be clicked.
// Loaded only when someone downloads one.
import { PDFDocument, PDFString, rgb } from "./vendor/pdf-lib.min.mjs";
import "./vendor/fontkit.min.js";
import { designs } from "./designs.js";

// The whole font goes in, about 100 KB each: this pdf-lib and fontkit fail when they keep only the letters used.
const files = { sans: "open-sans", serif: "pt-serif" };
const paint = color => rgb(...[1, 3, 5].map(start => parseInt(color.slice(start, start + 2), 16) / 255));

async function fontFile(name) {
  const response = await fetch("vendor/" + name + ".ttf");
  if (!response.ok) throw new Error("Could not load the letters for the PDF. Check your connection and try again.");
  return response.arrayBuffer();
}

export async function writePdf({ pages, width, height, name }, design) {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(window.fontkit);
  pdf.setTitle(name + " resume", { showInWindowTitleBar: true });
  pdf.setAuthor(name);
  pdf.setLanguage(document.documentElement.lang);
  const texts = pages.flat().filter(op => op.type === "text");
  const fonts = {}, missing = new Set();
  await Promise.all([...new Set(texts.map(op => op.font))].map(async style => {
    fonts[style] = await pdf.embedFont(await fontFile(files[designs[design].font] + "-" + style), { features: { liga: false, clig: false, calt: false, kern: false } });
  }));
  for (const style of Object.keys(fonts)) {
    const has = new Set(fonts[style].getCharacterSet());
    for (const op of texts) if (op.font === style) for (const letter of op.text) if (!has.has(letter.codePointAt(0))) missing.add(letter);
  }
  if (missing.size) {
    throw new Error("The PDF can’t show " + [...missing].slice(0, 8).join(" ") + ". Take " + (missing.size === 1 ? "it" : "them") +
      " out, or choose Print and save as a PDF there.");
  }
  for (const ops of pages) {
    const page = pdf.addPage([width, height]);
    const links = [];
    for (const op of ops) {
      if (op.type === "rect") page.drawRectangle({ x: op.x, y: height - op.y - op.height, width: op.width, height: op.height, color: paint(op.color) });
      else if (op.type === "dot") page.drawCircle({ x: op.x, y: height - op.y, size: op.radius, color: paint(op.color) });
      else {
        page.drawText(op.text, { x: op.x, y: height - op.y, size: op.size, font: fonts[op.font], color: paint(op.color) });
        if (op.link) {
          links.push(pdf.context.register(pdf.context.obj({ Type: "Annot", Subtype: "Link", Border: [0, 0, 0],
            Rect: [op.x, height - op.y - op.size * .3, op.x + fonts[op.font].widthOfTextAtSize(op.text, op.size), height - op.y + op.size * .9],
            A: { Type: "Action", S: "URI", URI: PDFString.of(encodeURI(decodeURI(op.link))) } })));
        }
      }
    }
    for (const link of links) page.node.addAnnot(link);
  }
  return new Blob([await pdf.save()], { type: "application/pdf" });
}
