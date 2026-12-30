// Reads and writes spreadsheets, away from the page. The library runs here so that a harmful file can't
// reach the page or the sign-in, and a file that never finishes can be stopped.
importScripts("vendor/xlsx.full.min.js");
const decode = bytes => {
  const start = new Uint8Array(bytes, 0, Math.min(3, bytes.byteLength));
  if (start[0] === 0xff && start[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (start[0] === 0xfe && start[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { return new TextDecoder("windows-1252").decode(bytes); }
};
// Numbers become numbers, except ones that would change, such as 00123 or a long card number.
const number = /^-?(0|[1-9]\d{0,14})(\.\d+)?$/;
onmessage = ({ data: { bytes, plain, to } }) => {
  try {
    const book = plain ? XLSX.read(decode(bytes).replace(/^\ufeff/, ""), { type: "string", raw: true }) : XLSX.read(bytes, { cellDates: false, cellNF: true, cellStyles: false });
    const sheets = book.SheetNames.filter((name, at) => !book.Workbook?.Sheets?.[at]?.Hidden && book.Sheets[name]["!ref"]);
    if (plain) for (const sheet of Object.values(book.Sheets)) {
      const widths = [];
      for (const [place, cell] of Object.entries(sheet)) {
        if (place[0] === "!") continue;
        const { c } = XLSX.utils.decode_cell(place), text = String(cell.v);
        widths[c] = Math.min(60, Math.max(widths[c] || 8, text.length + 2));
        if (number.test(text) && text.replace(/[-.]/g, "").length < 16) { cell.t = "n"; cell.v = Number(text); if (text.includes(".")) cell.z = "0." + "0".repeat(text.split(".")[1].length); delete cell.w; }
      }
      sheet["!cols"] = Array.from(widths, width => ({ wch: width || 8 }));
    }
    if (to === "xlsx") { const made = XLSX.write(book, { type: "array", bookType: "xlsx", compression: true }); return postMessage({ made }, [made]); }
    if (to === "csv") return postMessage({ sheets: sheets.map(name => ({ name, text: XLSX.utils.sheet_to_csv(book.Sheets[name], { blankrows: true }) })) });
    postMessage({ sheets: sheets.map(name => {
      const sheet = book.Sheets[name], area = XLSX.utils.decode_range(sheet["!ref"]), rows = [];
      for (let r = area.s.r; r <= area.e.r; r++) {
        const row = [];
        for (let c = area.s.c; c <= area.e.c; c++) { const cell = sheet[XLSX.utils.encode_cell({ r, c })]; row.push(cell ? { text: XLSX.utils.format_cell(cell), number: cell.t === "n" } : null); }
        while (row.length && !row.at(-1)?.text) row.pop();
        rows.push(row);
      }
      while (rows.length && !rows.at(-1).length) rows.pop();
      const merges = (sheet["!merges"] || []).map(({ s, e }) => ({ r: s.r - area.s.r, c: s.c - area.s.c, rows: e.r - s.r + 1, cols: e.c - s.c + 1 }));
      return { name, rows, merges };
    }) });
  } catch (error) { postMessage({ error: /password|encrypt/i.test(String(error?.message)) ? "locked" : "bad" }); }
};
