"use strict";

// Turns text, Word files and Google Docs into cards. Everything happens in this browser.
window.makeCards = (() => {
  const LIMITS = { front: 300, back: 600 };
  const marker = /^\s*(?:[-*•◦▪‣]|\d{1,3}[.)])\s+/;
  const question = /^(?:q|question)(?:\s*\d+)?\s*:\s*(.+)$/i;
  const answer = /^(?:a|answer)(?:\s*\d+)?\s*:\s*(.+)$/i;
  const divided = /^(.+?)(?:\s+[-–—=]\s+|\s*[–—]\s+|\s*:\s+|\s*::\s*)(.+)$/;
  const asked = /^(.+?\?)\s+(.+)$/;

  function fromText(text) {
    const cards = [];
    let skipped = 0;
    let group = [];
    const add = (front, back) => {
      front = front.trim();
      back = back.trim();
      if (!front || !back || front.length > LIMITS.front || back.length > LIMITS.back) skipped++;
      else cards.push({ front, back });
    };
    // Lines with nothing to divide them: the first is the front and the rest are the back.
    const finish = () => {
      if (group.length > 1 && group.length <= 7) add(group[0], group.slice(1).join("\n"));
      else skipped += group.length;
      group = [];
    };
    const lines = text.replace(/\r\n?/g, "\n").split("\n");
    for (let index = 0; index < lines.length; index++) {
      const raw = lines[index];
      const line = raw.replace(marker, "").trim();
      if (!line) { finish(); continue; }
      const tab = raw.trim().indexOf("\t");
      if (tab > 0) {
        finish();
        add(raw.trim().slice(0, tab), raw.trim().slice(tab + 1).replace(/\t+/g, " · "));
        continue;
      }
      let next = index + 1;
      while (next < lines.length && !lines[next].trim()) next++;
      const following = lines[next]?.replace(marker, "").trim() || "";
      const asks = question.exec(line);
      const answers = asks && answer.exec(following);
      if (answers) {
        finish();
        add(asks[1], answers[1]);
        index = next;
        continue;
      }
      if (line.endsWith("?") && following && !following.endsWith("?")) {
        finish();
        add(line, answer.exec(following)?.[1] || following);
        index = next;
        continue;
      }
      const parts = asked.exec(line) || divided.exec(line);
      if (parts) {
        finish();
        add(parts[1], parts[2]);
      } else group.push(line);
    }
    finish();
    return { cards, skipped };
  }

  // Reads one file out of a zip archive, which is what a .docx is.
  async function unzip(buffer, name) {
    const view = new DataView(buffer);
    let end = buffer.byteLength - 22;
    while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
    if (end < 0) throw new Error("This isn’t a Word document that can be read.");
    let entry = view.getUint32(end + 16, true);
    for (let left = view.getUint16(end + 10, true); left; left--) {
      const nameLength = view.getUint16(entry + 28, true);
      if (new TextDecoder().decode(new Uint8Array(buffer, entry + 46, nameLength)) === name) {
        if (view.getUint32(entry + 24, true) > 50000000) throw new Error("This document is too long.");
        const start = view.getUint32(entry + 42, true);
        const from = start + 30 + view.getUint16(start + 26, true) + view.getUint16(start + 28, true);
        const packed = new Blob([new Uint8Array(buffer, from, view.getUint32(entry + 20, true))]);
        const plain = view.getUint16(entry + 10, true) === 0 ? packed
          : new Response(packed.stream().pipeThrough(new DecompressionStream("deflate-raw")));
        return plain.text();
      }
      entry += 46 + nameLength + view.getUint16(entry + 30, true) + view.getUint16(entry + 32, true);
    }
    throw new Error("This isn’t a Word document that can be read.");
  }

  // Paragraphs become lines, and a table row becomes one line with a tab between its cells.
  async function fromWord(buffer) {
    const xml = new DOMParser().parseFromString(await unzip(buffer, "word/document.xml"), "application/xml");
    const words = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
    const is = (node, name) => node.namespaceURI === words && node.localName === name;
    const paragraph = node => {
      let text = "";
      for (const part of node.getElementsByTagNameNS(words, "*")) {
        if (is(part, "t")) text += part.textContent;
        else if (is(part, "tab") && is(part.parentNode, "r")) text += "\t";
        else if (is(part, "br")) text += "\n";
      }
      return text;
    };
    const lines = [];
    const walk = parent => {
      for (const node of parent.children) {
        if (is(node, "p")) lines.push(paragraph(node));
        else if (is(node, "tr")) {
          lines.push([...node.children].filter(cell => is(cell, "tc")).map(cell =>
            [...cell.getElementsByTagNameNS(words, "p")].map(paragraph).join(" ").replace(/\s+/g, " ").trim()).join("\t"));
        } else walk(node);
      }
    };
    walk(xml.documentElement);
    return lines.join("\n").trim();
  }

  async function fromFile(file) {
    if (file.size > 15000000) throw new Error("Choose a file smaller than 15 MB.");
    if (/\.docx$/i.test(file.name)) return fromWord(await file.arrayBuffer());
    if (/\.(txt|csv|tsv|md)$/i.test(file.name)) {
      const text = await file.text();
      // Spreadsheet exports: a quoted or plain first column, then the rest.
      return /\.csv$/i.test(file.name) ? text.split(/\r?\n/).map(line => {
        const cells = [...line.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g)].map(cell => (cell[1]?.replace(/""/g, '"') ?? cell[2]).trim());
        return cells.join("\t");
      }).join("\n") : text;
    }
    throw new Error("Choose a .docx, .txt or .csv file.");
  }

  const hub = "https://login.charlesmaus.com";
  // Google's file picker gives CM Apps access to the one Doc that's chosen. Resolves with its ID, or null.
  function pick() {
    const nonce = crypto.randomUUID();
    const popup = window.open(hub + "/picker.html#" + new URLSearchParams({ nonce, kind: "document", app: "flashcards" }), "_blank", "popup,width=920,height=680");
    if (!popup) throw new Error("Your browser blocked the Google Drive window. Allow popups for this site and try again.");
    return new Promise(resolve => {
      const finish = id => { clearInterval(timer); removeEventListener("message", receive); resolve(id); };
      const deadline = Date.now() + 600000;
      const timer = setInterval(() => { if (popup.closed || Date.now() > deadline) finish(null); }, 800);
      function receive({ origin, source, data }) {
        if (origin === hub && source === popup && data?.type === "cm-drive-pick" && data.nonce === nonce &&
            typeof data.id === "string") finish(data.id);
      }
      addEventListener("message", receive);
    });
  }

  // Call this from a click, because it may open Google's windows. Resolves with null if nothing was chosen.
  async function fromGoogle() {
    await cmSession.allowGoogle("drive");
    const id = await pick();
    if (!id) return null;
    const type = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    const download = async () => fetch("https://www.googleapis.com/drive/v3/files/" + encodeURIComponent(id) + "/export?" +
      new URLSearchParams({ mimeType: type }), { headers: { Authorization: "Bearer " + await cmSession.google("drive") } });
    let response = await download();
    if (response.status === 401) {
      cmSession.forgetGoogle("drive");
      response = await download();
    }
    if (!response.ok) throw new Error("Google could not open this Doc. Try again.");
    return fromWord(await response.arrayBuffer());
  }

  return { fromText, fromFile, fromGoogle, LIMITS };
})();
