"use strict";

// Prints Code 128 barcodes on Letter sheets of 30 labels. Phones and handheld scanners both read them.
window.cmLabels = (() => {
  // The bar and space widths of each Code 128 symbol, from 0 to the stop symbol (106).
  const widths = ("212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 " +
    "123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 " +
    "131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 " +
    "213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 " +
    "112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 " +
    "421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 2331112").split(" ");

  function symbols(code) {
    // Digits in pairs (set C) take half the space, so product numbers stay easy to scan.
    const pairs = /^(\d\d){2,}$/.test(code);
    const values = pairs ? [105, ...code.match(/../g).map(Number)] : [104, ...Array.from(code, letter => letter.charCodeAt(0) - 32)];
    const check = values.reduce((sum, value, index) => sum + value * (index || 1), 0) % 103;
    return [...values, check, 106];
  }

  function barcode(code) {
    const space = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(space, "svg"), path = document.createElementNS(space, "path");
    // Ten empty units on each side, which scanners need.
    let x = 10, bars = "";
    for (const symbol of symbols(code)) {
      Array.from(widths[symbol], Number).forEach((width, index) => {
        if (index % 2 === 0) bars += "M" + x + " 0h" + width + "v1h-" + width + "z";
        x += width;
      });
    }
    path.setAttribute("d", bars);
    svg.setAttribute("viewBox", "0 0 " + (x + 10) + " 1");
    svg.setAttribute("preserveAspectRatio", "none");
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", "Barcode " + code);
    svg.append(path);
    return svg;
  }

  // labels: { code, name, detail }. `start` is the first unused label on the sheet, from 1.
  function print(labels, start) {
    const host = document.getElementById("labels");
    const cells = [...Array(start - 1).fill(null), ...labels];
    host.replaceChildren();
    for (let at = 0; at < cells.length; at += 30) {
      const sheet = document.createElement("div");
      sheet.className = "label-sheet";
      for (const label of cells.slice(at, at + 30)) {
        const cell = document.createElement("div");
        if (label) {
          const name = document.createElement("strong"), detail = document.createElement("span"), number = document.createElement("small");
          name.textContent = label.name;
          detail.textContent = label.detail || "";
          number.textContent = label.code;
          cell.append(name, detail, barcode(label.code), number);
        }
        sheet.append(cell);
      }
      host.append(sheet);
    }
    host.hidden = false;
    document.body.classList.add("printing-labels");
    window.print();
  }
  window.addEventListener("afterprint", () => {
    document.body.classList.remove("printing-labels");
    document.getElementById("labels").hidden = true;
  });
  return { print, barcode };
})();
