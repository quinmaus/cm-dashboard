// Writes a Word file from headings, paragraphs, lists, tables and pictures.
import { module } from "./script.js";
import { draw, encode } from "./pictures.js";

const TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
// Word refuses files with control characters in them.
const safe = text => text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "").replace(/[&<>"]/g, sign => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[sign]);
const BLOCKS = /^(p|div|section|article|header|footer|main|aside|nav|figure|figcaption|h[1-6]|ul|ol|li|dl|dt|dd|pre|blockquote|address|form|fieldset|details|summary|table|hr|center)$/;
const WIDE = 9360; // The width between the margins, in twentieths of a point.

export async function wordFile(doc, title) {
  const { zipSync } = await module("fflate.mjs");
  const links = [], media = [], lists = [];
  const link = url => { let at = links.indexOf(url); if (at < 0) at = links.push(url) - 1; return "link" + at; };

  // Pictures are drawn again as JPG or PNG, because Word can't show every kind a web page can.
  const pictures = new Map();
  for (const node of doc.querySelectorAll("img")) {
    if (!/^data:image\//i.test(node.getAttribute("src") || "")) continue;
    try {
      const blob = await (await fetch(node.getAttribute("src"))).blob(), photo = blob.type === "image/jpeg", canvas = await draw(blob);
      const made = photo || blob.type === "image/png" ? blob : await encode(canvas, "png");
      const wanted = Number(node.getAttribute("width")) || canvas.width, width = Math.min(wanted, 624), height = width * canvas.height / canvas.width, fit = Math.min(1, 860 / height);
      media.push({ name: "picture" + media.length + (photo ? ".jpg" : ".png"), bytes: new Uint8Array(await made.arrayBuffer()) });
      pictures.set(node, { at: media.length - 1, width: Math.round(width * fit * 9525), height: Math.round(height * fit * 9525), alt: node.alt });
    } catch (error) { console.warn(error); }
  }

  const run = (words, look) => {
    const marks = (look.code ? '<w:rFonts w:ascii="Courier New" w:hAnsi="Courier New" w:cs="Courier New"/>' : "") + (look.bold ? "<w:b/>" : "") + (look.italic ? "<w:i/>" : "") + (look.strike ? "<w:strike/>" : "")
      + (look.link ? '<w:color w:val="1A5FB4"/>' : "") + (look.mark ? '<w:highlight w:val="yellow"/>' : "") + (look.underline || look.link ? '<w:u w:val="single"/>' : "") + (look.raise ? '<w:vertAlign w:val="' + look.raise + '"/>' : "");
    return "<w:r>" + (marks ? "<w:rPr>" + marks + "</w:rPr>" : "") + words + "</w:r>";
  };
  const wordsIn = text => text.split(/(\n|\t)/).map(part => part === "\n" ? "<w:br/>" : part === "\t" ? "<w:tab/>" : part ? '<w:t xml:space="preserve">' + safe(part) + "</w:t>" : "").join("");
  const drawing = ({ at, width, height, alt }) => '<w:drawing><wp:inline><wp:extent cx="' + width + '" cy="' + height + '"/><wp:docPr id="' + (at + 1) + '" name="Picture ' + (at + 1) + '" descr="' + safe(alt || "") + '"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="' + (at + 1) + '" name="Picture ' + (at + 1) + '"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="media' + at + '"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="' + width + '" cy="' + height + '"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing>';

  // One part of the page. `out` collects paragraphs, and `line` is the one being written.
  function blocks(root, base, look = {}) {
    const out = [];
    let line = "", spaced = true, start = null;
    const end = (always, style = base) => {
      if (!line && !always) return;
      const marks = (style.name ? '<w:pStyle w:val="' + style.name + '"/>' : "") + (style.list && !style.listed ? '<w:numPr><w:ilvl w:val="' + Math.min(8, style.depth) + '"/><w:numId w:val="' + style.list + '"/></w:numPr>' : "")
        + (style.rule ? '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="BBBBBB"/></w:pBdr>' : "") + (style.list && style.listed ? '<w:ind w:left="' + 720 * (Math.min(8, style.depth) + 1) + '"/>' : "") + (style.align ? '<w:jc w:val="' + style.align + '"/>' : "");
      out.push("<w:p>" + (marks ? "<w:pPr>" + marks + "</w:pPr>" : "") + line + "</w:p>");
      line = ""; spaced = true;
      if (style.list) style.listed = true;
    };
    const inline = (node, style, look) => {
      if (node.nodeType === 3) {
        let words = look.exact ? node.data.replace(/\n$/, "") : node.data.replace(/[ \t\n\r]+/g, " ");
        if (!look.exact && spaced) words = words.replace(/^ /, "");
        if (!words) return;
        spaced = !look.exact && words.endsWith(" ");
        const made = run(wordsIn(words), look);
        line += look.link ? '<w:hyperlink r:id="' + link(look.link) + '">' + made + "</w:hyperlink>" : made;
        return;
      }
      if (node.nodeType !== 1 || /^(style|script|head|title|template|svg)$/.test(node.localName)) return;
      const tag = node.localName;
      if (tag === "br") { line += run("<w:br/>", {}); spaced = true; return; }
      if (tag === "img") { if (pictures.has(node)) { line += run(drawing(pictures.get(node)), {}); spaced = false; } else if (node.alt) { line += run(wordsIn("[" + node.alt + "]"), look); spaced = false; } return; }
      if (tag === "input") { if (node.type === "checkbox") { line += run(wordsIn(node.checked ? "☑ " : "☐ "), look); spaced = true; } return; }
      if (BLOCKS.test(tag)) { end(false, style); block(node, tag, style, look); return; }
      const own = node.getAttribute("style") || "", next = { ...look };
      if (/^(b|strong|th)$/.test(tag) || /font-weight:\s*(bold|[6-9]00)/i.test(own)) next.bold = true;
      if (/^(i|em|cite|dfn|var)$/.test(tag) || /font-style:\s*italic/i.test(own)) next.italic = true;
      if (/^(u|ins)$/.test(tag) || /text-decoration[^;]*underline/i.test(own)) next.underline = true;
      if (/^(s|strike|del)$/.test(tag) || /text-decoration[^;]*line-through/i.test(own)) next.strike = true;
      if (/^(code|kbd|samp|tt)$/.test(tag)) next.code = true;
      if (tag === "mark") next.mark = true;
      if (tag === "sup") next.raise = "superscript";
      if (tag === "sub") next.raise = "subscript";
      if (tag === "a" && /^(https?:|mailto:)/i.test(node.getAttribute("href") || "")) next.link = node.getAttribute("href").trim();
      node.childNodes.forEach(child => inline(child, style, next));
    };
    const block = (node, tag, style, look) => {
      const own = node.getAttribute("style") || "", align = (own.match(/text-align:\s*(center|right|justify)/i)?.[1] || (tag === "center" ? "center" : node.getAttribute("align")) || "").toLowerCase();
      const next = { ...style, align: { center: "center", right: "right", justify: "both" }[align] || style.align };
      // An item's first paragraph has the bullet, and the rest line up under it.
      const inItem = style.list && tag !== "li" && !/^(ul|ol)$/.test(tag);
      if (/^h[1-6]$/.test(tag)) next.name = node.classList.contains("title") ? "Title" : "Heading" + tag[1];
      if (tag === "p" && node.classList.contains("subtitle")) next.name = "Subtitle";
      if (tag === "p" && node.classList.contains("line")) next.name = "Line";
      if (tag === "blockquote") next.name = "Quote";
      if (tag === "hr") { end(true, { rule: true }); return; }
      if (tag === "pre") { next.name = "Code"; look = { ...look, exact: true, code: true }; }
      if (tag === "table") { out.push(table(node, look)); return; }
      if (tag === "ul" || tag === "ol") {
        next.depth = style.list ? style.depth + 1 : 0;
        lists.push({ ordered: tag === "ol", start: tag === "ol" ? node.start : 1, depth: next.depth });
        next.list = lists.length; next.listed = false; next.name = undefined;
        node.childNodes.forEach(child => inline(child, next, look));
        end(false, next);
        return;
      }
      if (tag === "li") { next.listed = false; node.childNodes.forEach(child => inline(child, next, look)); end(!next.listed, next); return; }
      node.childNodes.forEach(child => inline(child, inItem ? Object.assign(style, { align: next.align }) : next, look));
      end(tag === "p" && !inItem, inItem ? style : next);
    };
    root.childNodes.forEach(child => inline(child, base, look));
    end(false);
    return out;
  }
  function table(node, look) {
    const rows = [...node.rows], down = new Map();
    // Cells that reach down are written again, empty, in each row they cover.
    const lines = rows.map(row => {
      const cells = [];
      let at = 0;
      const covered = () => { while (down.get(at)?.left > 0) { const above = down.get(at); above.left--; cells.push({ wide: above.wide, held: true }); at += above.wide; } };
      for (const cell of row.cells) {
        covered();
        const wide = Math.max(1, cell.colSpan), tall = Math.max(1, cell.rowSpan);
        if (tall > 1) down.set(at, { left: tall - 1, wide });
        cells.push({ cell, wide, tall });
        at += wide;
      }
      covered();
      return { cells, count: at, head: row.parentElement.localName === "thead" };
    });
    const count = Math.max(1, ...lines.map(line => line.count)), each = Math.floor(WIDE / count);
    return '<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="' + each * count + '" w:type="dxa"/></w:tblPr><w:tblGrid>' + ('<w:gridCol w:w="' + each + '"/>').repeat(count) + "</w:tblGrid>" + lines.map(({ cells, count: used, head }) => {
      if (used < count) cells.push({ wide: count - used });
      return "<w:tr>" + (head ? "<w:trPr><w:tblHeader/></w:trPr>" : "") + cells.map(({ cell, wide, tall, held }) => {
        const inner = cell ? blocks(cell, {}, cell.localName === "th" ? { ...look, bold: true } : look) : [];
        // Word needs every cell to end with a paragraph.
        if (!inner.length || inner.at(-1).startsWith("<w:tbl>")) inner.push("<w:p/>");
        return '<w:tc><w:tcPr><w:tcW w:w="' + each * wide + '" w:type="dxa"/>' + (wide > 1 ? '<w:gridSpan w:val="' + wide + '"/>' : "") + (held ? "<w:vMerge/>" : tall > 1 ? '<w:vMerge w:val="restart"/>' : "") + "</w:tcPr>" + inner.join("") + "</w:tc>";
      }).join("") + "</w:tr>";
    }).join("") + "</w:tbl><w:p/>";
  }

  const body = blocks(doc.body, {}).join("") || "<w:p/>";
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n', main = "http://schemas.openxmlformats.org/wordprocessingml/2006/main", relation = "http://schemas.openxmlformats.org/officeDocument/2006/relationships", packed = "http://schemas.openxmlformats.org/package/2006/";
  const level = (at, ordered, start) => '<w:lvl w:ilvl="' + at + '"><w:start w:val="' + start + '"/><w:numFmt w:val="' + (ordered ? ["decimal", "lowerLetter", "lowerRoman"][at % 3] : "bullet") + '"/><w:lvlText w:val="' + (ordered ? "%" + (at + 1) + "." : ["•", "◦", "▪"][at % 3]) + '"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="' + 720 * (at + 1) + '" w:hanging="360"/></w:pPr></w:lvl>';
  const nine = run => Array.from({ length: 9 }, (_, at) => run(at)).join("");
  const styled = (id, name, paragraph, text, more = "") => '<w:style w:type="paragraph" w:styleId="' + id + '"><w:name w:val="' + name + '"/><w:basedOn w:val="Normal"/>' + more + "<w:qFormat/><w:pPr>" + paragraph + "</w:pPr><w:rPr>" + text + "</w:rPr></w:style>";
  const heading = (at, size) => styled("Heading" + at, "heading " + at, '<w:keepNext/><w:keepLines/><w:spacing w:before="' + (at < 3 ? 320 : 240) + '" w:after="100" w:line="259" w:lineRule="auto"/><w:outlineLvl w:val="' + (at - 1) + '"/>', '<w:b/><w:sz w:val="' + size + '"/>', '<w:next w:val="Normal"/>');
  const files = {
    "[Content_Types].xml": head + '<Types xmlns="' + packed + 'content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpg" ContentType="image/jpeg"/><Override PartName="/word/document.xml" ContentType="' + TYPE + '.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>',
    "_rels/.rels": head + '<Relationships xmlns="' + packed + 'relationships"><Relationship Id="rId1" Type="' + relation + '/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="' + packed + 'relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>',
    "docProps/core.xml": head + '<cp:coreProperties xmlns:cp="' + packed + 'metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>' + safe(title) + "</dc:title></cp:coreProperties>",
    "word/document.xml": head + '<w:document xmlns:w="' + main + '" xmlns:r="' + relation + '" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>' + body + '<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>',
    "word/styles.xml": head + '<w:styles xmlns:w="' + main + '"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="264" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>'
      + [36, 30, 26, 24, 22, 22].map((size, at) => heading(at + 1, size)).join("") + styled("Title", "Title", '<w:spacing w:after="160"/>', '<w:b/><w:sz w:val="48"/>') + styled("Subtitle", "Subtitle", '<w:spacing w:after="200"/>', '<w:color w:val="666666"/><w:sz w:val="26"/>')
      + styled("Line", "Line", '<w:spacing w:after="0"/>', "") + styled("Quote", "Quote", '<w:pBdr><w:left w:val="single" w:sz="18" w:space="10" w:color="C9CFC9"/></w:pBdr><w:ind w:left="360"/>', '<w:color w:val="555555"/>') + styled("Code", "Code", '<w:shd w:val="clear" w:color="auto" w:fill="F1F1EE"/><w:spacing w:line="240" w:lineRule="auto"/>', '<w:sz w:val="19"/>')
      + '<w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/><w:pPr><w:spacing w:after="0"/></w:pPr><w:tblPr><w:tblBorders>' + ["top", "left", "bottom", "right", "insideH", "insideV"].map(side => "<w:" + side + ' w:val="single" w:sz="4" w:space="0" w:color="AAAAAA"/>').join("") + '</w:tblBorders><w:tblCellMar><w:top w:w="40" w:type="dxa"/><w:left w:w="100" w:type="dxa"/><w:bottom w:w="40" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style></w:styles>',
    "word/numbering.xml": head + '<w:numbering xmlns:w="' + main + '">' + lists.map(({ ordered, start, depth }, at) => '<w:abstractNum w:abstractNumId="' + at + '"><w:multiLevelType w:val="hybridMultilevel"/>' + nine(each => level(each, ordered, each === depth ? start : 1)) + "</w:abstractNum>").join("") + lists.map((_, at) => '<w:num w:numId="' + (at + 1) + '"><w:abstractNumId w:val="' + at + '"/></w:num>').join("") + "</w:numbering>",
    "word/_rels/document.xml.rels": head + '<Relationships xmlns="' + packed + 'relationships"><Relationship Id="styles" Type="' + relation + '/styles" Target="styles.xml"/><Relationship Id="numbering" Type="' + relation + '/numbering" Target="numbering.xml"/>' + links.map((url, at) => '<Relationship Id="link' + at + '" Type="' + relation + '/hyperlink" Target="' + safe(url) + '" TargetMode="External"/>').join("") + media.map(({ name }, at) => '<Relationship Id="media' + at + '" Type="' + relation + '/image" Target="media/' + name + '"/>').join("") + "</Relationships>"
  };
  const parts = Object.fromEntries(Object.entries(files).map(([name, text]) => [name, new TextEncoder().encode(text)]));
  for (const { name, bytes } of media) parts["word/media/" + name] = [bytes, { level: 0 }];
  return new Blob([zipSync(parts)], { type: TYPE });
}
