// Writes a Word file with the changes marked, so each one can be accepted or rejected in Word or Google Docs.
// Accepting everything gives the newer version's words, and rejecting everything gives the older version's.
import { zipSync, strToU8 } from "./vendor/zip.min.mjs";

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const SPACE = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const safe = text => text.replace(/[^\t\n\r\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function run(text, f = "", gone = false) {
  const look = [["b", "<w:b/>"], ["i", "<w:i/>"], ["s", "<w:strike/>"], ["u", '<w:u w:val="single"/>']].filter(([mark]) => f.includes(mark)).map(([, xml]) => xml).join("");
  const tag = gone ? "w:delText" : "w:t";
  const body = text.split(/([\t\n])/).filter(Boolean).map(part => part === "\t" ? "<w:tab/>" : part === "\n" ? "<w:br/>" : "<" + tag + ' xml:space="preserve">' + safe(part) + "</" + tag + ">").join("");
  return body && "<w:r>" + (look && "<w:rPr>" + look + "</w:rPr>") + body + "</w:r>";
}

export function writeWord({ rows }, A, B, title) {
  let number = 0;
  const when = new Date().toISOString().slice(0, 19) + "Z", by = () => ' w:id="' + ++number + '" w:author="Compare" w:date="' + when + '"';
  const pieces = token => token.pic ? [{ t: "[Picture]", f: "" }] : token.parts ? token.parts : [];
  function shape(paragraph, mark) {
    const { kind, level = 0, label } = paragraph, heading = /^h(\d)$/.exec(kind)?.[1];
    // Numbers are written out, so they stay as they were in each version.
    const list = kind === "li" && label === "•" ? '<w:numPr><w:ilvl w:val="' + Math.min(level, 8) + '"/><w:numId w:val="1"/></w:numPr>' : kind === "li" ? '<w:ind w:left="' + 720 * (level + 1) + '" w:hanging="360"/>' : "";
    return "<w:pPr>" + (heading ? '<w:pStyle w:val="Heading' + Math.min(heading, 6) + '"/>' : "") + list + (mark ? "<w:rPr><w:" + mark + by() + "/></w:rPr>" : "") + "</w:pPr>";
  }
  const lead = (paragraph, gone) => paragraph.kind === "li" && paragraph.label && paragraph.label !== "•" ? run(paragraph.label + "\t", "", gone) : "";
  const body = rows.map(row => {
    const { left, right, ops } = row, xml = [];
    const whole = row.a.length ? row.b.length ? "" : "del" : "ins";
    let a = 0, b = 0, inside = "", group = null;
    const shut = () => { if (group) { inside += "<w:" + group.kind + by() + ">" + group.xml + "</w:" + group.kind + ">"; group = null; } };
    const put = (kind, text, f) => {
      if (!text) return;
      if (group && group.kind !== kind) shut();
      if (!kind) inside += run(text, f);
      else (group ||= { kind, xml: "" }).xml += run(text, f, kind === "del");
    };
    const current = () => row.b.length ? B[row.b[Math.min(b, row.b.length - 1)]] : A[row.a[a]];
    let opening = current();
    const finish = mark => {
      shut();
      const label = lead(opening, whole === "del");
      xml.push("<w:p>" + shape(opening, mark) + (whole && label ? "<w:" + whole + by() + ">" + label + "</w:" + whole + ">" : label) + inside + "</w:p>");
      inside = "";
      opening = current();
    };
    const all = (kind, token) => { put(kind, token.s); for (const part of pieces(token)) put(kind, part.t, part.f); };
    for (const step of ops) {
      const old = left[step.a], now = right[step.b];
      if (step.op === "same") {
        if (now.break) { a++; b++; finish(); continue; }
        const words = (kind, token) => { for (const part of pieces(token)) put(kind, part.t, part.f); };
        if (old.s === now.s) put("", now.s); else { put("del", old.s); put("ins", now.s); }
        if (old.t === now.t) words("", now); else { words("del", old); words("ins", now); }
      } else {
        const kind = old ? "del" : "ins", token = old || now;
        if (token.break) { if (old) a++; else b++; finish(kind); } else all(kind, token);
      }
    }
    finish(whole);
    return xml.join("");
  }).join("");
  const headings = [1, 2, 3, 4, 5, 6].map(at => '<w:style w:type="paragraph" w:styleId="Heading' + at + '"><w:name w:val="heading ' + at + '"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="80"/><w:outlineLvl w:val="' + (at - 1) + '"/></w:pPr><w:rPr><w:b/><w:sz w:val="' + [36, 30, 26, 24, 22, 22][at - 1] + '"/></w:rPr></w:style>').join("");
  const files = {
    "[Content_Types].xml": '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
      '<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>',
    "_rels/.rels": '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>',
    "docProps/core.xml": '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>' + safe(title) + "</dc:title></cp:coreProperties>",
    "word/_rels/document.xml.rels": '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/></Relationships>',
    "word/styles.xml": "<w:styles " + SPACE + '><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="264" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>' + headings + "</w:styles>",
    "word/numbering.xml": "<w:numbering " + SPACE + '><w:abstractNum w:abstractNumId="0">' + Array.from({ length: 9 }, (_, at) => '<w:lvl w:ilvl="' + at + '"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="' + 720 * (at + 1) + '" w:hanging="360"/></w:pPr></w:lvl>').join("") + '</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>',
    "word/document.xml": "<w:document " + SPACE + "><w:body>" + body + '<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>'
  };
  return new Blob([zipSync(Object.fromEntries(Object.entries(files).map(([path, xml]) => [path, strToU8(HEAD + xml)])))], { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
}
