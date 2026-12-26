"use strict";

// School's calculator. It uses the page helpers in school.js, which loads after this file and calls start().
const cmCalculator = (() => {
  const { read, work, solve, format, fraction, units, convert, common } = cmMath;
  const storeKey = "cm-school.calculator";
  const parts = { calculate: "Calculate", graph: "Graph", convert: "Convert", formulas: "Formulas" };
  const panels = {};
  let part = "calculate";
  let started = false;

  // Recent answers and graphs stay in this browser. Saved formulas follow the account.
  const saved = (() => {
    const usual = { degrees: true, graphDegrees: false, history: [], functions: [] };
    try {
      const old = JSON.parse(localStorage.getItem(storeKey));
      return Array.isArray(old?.history) && Array.isArray(old.functions) ? { ...usual, ...old } : usual;
    } catch { return usual; }
  })();
  function remember() {
    try { localStorage.setItem(storeKey, JSON.stringify(saved)); } catch { /* It still works without a copy. */ }
  }

  function group(label, choices, chosen, choose, className = "school-switch") {
    const box = el("div", undefined, className);
    box.setAttribute("role", "group");
    box.setAttribute("aria-label", label);
    const mark = value => { for (const control of box.children) control.setAttribute("aria-pressed", String(control.dataset.value === String(value))); };
    for (const [value, title] of choices) {
      const control = button(title, () => { mark(value); choose(value); });
      control.dataset.value = value;
      box.append(control);
    }
    mark(chosen);
    box.mark = mark;
    return box;
  }
  const angles = (chosen, choose) => {
    const box = group("Angles", [["true", "Degrees"], ["false", "Radians"]], chosen, value => choose(value === "true"), "school-switch calc-angle");
    return box;
  };
  function mathInput(control) {
    Object.assign(control, { autocomplete: "off", spellcheck: false, autocapitalize: "off" });
    control.setAttribute("autocorrect", "off");
    return control;
  }
  function card(title, ...content) {
    const box = el("section", undefined, "card");
    box.append(el("h2", title), ...content);
    return box;
  }
  function tableOf(headings, rows) {
    const scroll = el("div", undefined, "calc-scroll");
    const table = el("table");
    const line = (tag, cells) => {
      const node = el("tr");
      node.append(...cells.map(cell => {
        const item = el(tag);
        if (tag === "th") item.scope = "col";
        item.append(cell);
        return item;
      }));
      return node;
    };
    table.append(line("th", headings), ...rows.map(cells => line("td", cells)));
    scroll.append(table);
    return scroll;
  }
  // A number as the calculator reads it back, with every digit.
  const typed = value => {
    const text = String(value).replace("e+", "E").replace("e", "E");
    return value < 0 ? "(" + text + ")" : text;
  };

  // ---- Calculate
  function calculatePanel() {
    const entry = mathInput(Object.assign(el("input", undefined, "calc-entry"), { type: "text", maxLength: 400, placeholder: "2(3 + 4)^2 or 2x + 3 = 11" }));
    entry.setAttribute("aria-label", "Calculation or equation");
    const answer = el("p", undefined, "calc-answer");
    answer.setAttribute("role", "status");
    const extra = el("p", undefined, "calc-extra");
    const history = el("ul", undefined, "calc-history");
    const clear = button("Clear history", () => { saved.history = []; remember(); list(); });

    // Each answer's own keys replace the selected text, then the cursor goes where typing continues.
    function insert(text, back = 0) {
      const start = entry.selectionStart ?? entry.value.length;
      const end = entry.selectionEnd ?? start;
      if (entry.value.length - (end - start) + text.length > entry.maxLength) return;
      entry.setRangeText(text, start, end, "end");
      const at = start + text.length - back;
      entry.focus();
      entry.setSelectionRange(at, at);
      entry.scrollLeft = entry.scrollWidth;
    }

    function result(text) {
      const parsed = read(text);
      const values = { ans: saved.history[0]?.value ?? 0 };
      const names = parsed.names.filter(name => name !== "ans");
      if (names.length > 1) return { problem: "This has more than one letter. Save it as a formula to fill them in.", action: ["Save as a formula", () => editFormula(null, text)] };
      if (!parsed.right) {
        if (names.length) return { problem: names[0] + " has no value. Add an = sign to solve for it, such as 2x + 3 = 11.",
          action: names[0] === "x" ? ["Graph it", () => { graph.add(text); open("graph"); }] : null };
        const value = work(text, values, saved.degrees);
        return { shown: format(value), value };
      }
      if (!names.length) {
        const [left, right] = [parsed.left(values, saved.degrees), parsed.right(values, saved.degrees)];
        return { shown: Math.abs(left - right) <= 1e-12 * Math.max(Math.abs(left), Math.abs(right)) ? "True" : "Not true" };
      }
      const { answers, more, every } = solve(parsed, names[0], values, saved.degrees);
      if (every) return { shown: "Every " + names[0] + " works" };
      if (!answers.length) return { problem: "No real value of " + names[0] + " solves this." };
      return { shown: answers.map(value => names[0] + " = " + format(value)).join(" or ") + (more ? " …" : ""), value: answers[0], count: answers.length,
        note: more ? "These are the " + answers.length + " closest to zero. There are more." : "" };
    }

    function enter() {
      const text = entry.value.trim();
      if (!text) return;
      extra.replaceChildren();
      let found;
      try { found = result(text); } catch (error) { found = { problem: error.message }; }
      answer.classList.toggle("calc-problem", Boolean(found.problem));
      answer.textContent = found.problem || found.shown;
      if (found.action) extra.append(button(...found.action));
      if (found.problem) return;
      const over = found.value !== undefined && (found.count || 1) === 1 ? fraction(found.value) : "";
      extra.append([over && "As a fraction: " + over, found.note].filter(Boolean).join(" "));
      saved.history.unshift({ text, shown: found.shown, value: found.value ?? saved.history[0]?.value });
      saved.history.length = Math.min(saved.history.length, 30);
      remember();
      list();
      entry.select();
    }

    function list() {
      history.replaceChildren(...saved.history.map(item => {
        const line = el("li");
        const again = button(item.text, () => { entry.value = item.text; entry.focus(); }, "calc-typed");
        again.setAttribute("aria-label", "Edit " + item.text);
        const use = button(item.shown, () => insert(item.value === undefined ? "" : typed(item.value)));
        use.setAttribute("aria-label", "Use the answer " + item.shown);
        line.append(again, use);
        return line;
      }));
      clear.hidden = !saved.history.length;
      if (!saved.history.length) history.append(el("li", "Your answers show here."));
    }

    // [what the key shows, what it types, how far the cursor goes back, what a screen reader says]
    const keys = [
      ["sin", "sin()", 1, "Sine"], ["cos", "cos()", 1, "Cosine"], ["tan", "tan()", 1, "Tangent"], ["ln", "ln()", 1, "Natural logarithm"], ["log", "log()", 1, "Logarithm"], ["√", "√()", 1, "Square root"],
      ["sin⁻¹", "asin()", 1, "Inverse sine"], ["cos⁻¹", "acos()", 1, "Inverse cosine"], ["tan⁻¹", "atan()", 1, "Inverse tangent"], ["x²", "^2", 0, "Squared"], ["xʸ", "^", 0, "To the power of"], ["|x|", "abs()", 1, "Absolute value"],
      ["x", "x", 0, "The letter x"], ["=", " = ", 0, "Equals sign, for an equation"], ["π", "π", 0, "Pi"], ["e", "e", 0, "e"], ["n!", "!", 0, "Factorial"], ["%", "%", 0, "Percent"],
      ["7"], ["8"], ["9"], ["÷", " ÷ ", 0, "Divide"], ["(", "(", 0, "Open parenthesis"], [")", ")", 0, "Close parenthesis"],
      ["4"], ["5"], ["6"], ["×", " × ", 0, "Times"], [",", ", ", 0, "Comma"], ["Ans", "ans", 0, "Last answer"],
      ["1"], ["2"], ["3"], ["−", " − ", 0, "Minus"], ["C"], ["⌫"],
      ["0"], ["."], ["EE", "E", 0, "Times ten to the power of"], ["+", " + ", 0, "Plus"], ["Enter"]
    ];
    const keypad = el("div", undefined, "calc-keys");
    for (const [face, text = face, back = 0, name] of keys) {
      const control = button(face, () => {
        if (face === "Enter") return enter();
        if (face === "C") { entry.value = answer.textContent = ""; extra.replaceChildren(); return entry.focus(); }
        if (face !== "⌫") return insert(text, back);
        const [start, end] = [entry.selectionStart, entry.selectionEnd];
        entry.setRangeText("", start === end ? Math.max(0, start - 1) : start, end, "end");
        entry.focus();
      }, face === "Enter" ? "primary calc-enter" : /^[\d.]$/.test(face) ? undefined : "calc-tool");
      // Keeps the cursor where it is in the box.
      control.onpointerdown = event => event.preventDefault();
      const label = { C: "Clear", "⌫": "Delete one character" }[face] || name;
      if (label) control.setAttribute("aria-label", label);
      keypad.append(control);
    }

    // On a phone the keys here take the place of its own keyboard, until someone asks for that.
    const keyboard = button("Use keyboard", () => {
      const own = entry.inputMode === "none";
      entry.inputMode = own ? "text" : "none";
      keyboard.textContent = own ? "Hide keyboard" : "Use keyboard";
      entry.blur();
      entry.focus();
    });
    const phone = () => {
      keyboard.hidden = !cmLayout.phone.matches;
      entry.inputMode = keyboard.hidden ? "text" : "none";
      keyboard.textContent = "Use keyboard";
    };
    cmLayout.phone.addEventListener("change", phone);
    phone();

    const form = el("form");
    form.onsubmit = event => { event.preventDefault(); enter(); };
    form.append(entry);
    const tools = el("div", undefined, "calc-row");
    tools.append(angles(saved.degrees, value => { saved.degrees = value; remember(); }), keyboard);
    const columns = el("div", undefined, "calc-columns");
    const main = el("section", undefined, "card");
    main.append(tools, form, answer, extra, keypad);
    tools.style.marginBottom = ".65rem";
    columns.append(main, card("History", history, clear));
    list();
    return { node: columns, shown: () => { if (!cmLayout.phone.matches) entry.focus(); } };
  }

  // ---- Graph
  const graph = (() => {
    const limit = 6;
    let box, view, stage, canvas, readout, rows, addButton, table, marks, windowInputs, angleSwitch;
    let traced = null, points = [], timer = 0, frame = 0;
    const functions = saved.functions.slice(0, limit).filter(item => typeof item?.text === "string")
      .map((item, index) => ({ text: item.text, color: index + 1, hidden: item.hidden === true }));

    function keep() {
      saved.functions = functions.map(({ text, hidden }) => ({ text, hidden }));
      remember();
    }
    function compile(item) {
      item.run = item.upright = null;
      item.problem = "";
      const text = item.text.trim();
      if (!text) return;
      try {
        const parsed = read(text.replace(/^\s*(y|[a-zA-Z]\s*\(\s*x\s*\))\s*=/, ""));
        const others = parsed.names.filter(name => name !== "x");
        if (parsed.right) {
          if (parsed.lone !== "x" || parsed.names.length > 1) throw new Error("Write it as y = …, or as x = 3 for an upright line.");
          item.upright = work(text.slice(text.indexOf("=") + 1), {}, saved.graphDegrees);
        } else {
          if (others.length) throw new Error("Use x as the only letter.");
          item.run = at => parsed.run({ x: at }, saved.graphDegrees);
        }
      } catch (error) { item.problem = error.message; }
    }
    const drawn = () => functions.filter(item => !item.hidden && (item.run || item.upright !== null));
    const curves = () => drawn().filter(item => item.run);
    const nameOf = item => "y = " + item.text.trim().replace(/^\s*(y|[a-zA-Z]\s*\(\s*x\s*\))\s*=\s*/, "");
    const swatch = item => { const mark = el("i"); mark.style.setProperty("--series", `var(--graph-${item.color})`); return mark; };

    function standard() {
      const { clientWidth: width, clientHeight: height } = canvas;
      // One unit is as long across as up, so circles and slopes look right.
      const tall = 10 * (height / width || .7);
      view = saved.graphDegrees ? { left: -360, right: 360, bottom: -3, top: 3 } : { left: -10, right: 10, bottom: -tall, top: tall };
    }
    const across = at => (at - view.left) / (view.right - view.left) * canvas.clientWidth;
    const up = at => (view.top - at) / (view.top - view.bottom) * canvas.clientHeight;
    const atX = pixel => view.left + pixel / canvas.clientWidth * (view.right - view.left);
    const atY = pixel => view.top - pixel / canvas.clientHeight * (view.top - view.bottom);

    function step(span, room) {
      const rough = span / room;
      const base = 10 ** Math.floor(Math.log10(rough));
      return [1, 2, 5, 10].map(size => size * base).find(size => size >= rough);
    }
    // Degrees read best in 90s and 45s.
    const stepX = () => {
      const span = view.right - view.left, room = Math.max(3, canvas.clientWidth / 80);
      return saved.graphDegrees && span >= 90 ? [15, 30, 45, 90, 180, 360].find(size => size >= span / room) || step(span, room) : step(span, room);
    };

    function paint() {
      frame = 0;
      const { clientWidth: width, clientHeight: height } = canvas;
      if (!width || !view) return;
      const scale = devicePixelRatio || 1;
      if (canvas.width !== Math.round(width * scale) || canvas.height !== Math.round(height * scale)) {
        canvas.width = Math.round(width * scale);
        canvas.height = Math.round(height * scale);
      }
      const context = canvas.getContext("2d");
      const styles = getComputedStyle(canvas);
      const color = name => styles.getPropertyValue(name).trim();
      context.setTransform(scale, 0, 0, scale, 0, 0);
      context.clearRect(0, 0, width, height);
      context.font = "12px " + styles.fontFamily;

      const gapX = stepX(), gapY = step(view.top - view.bottom, Math.max(3, height / 55));
      const line = (x1, y1, x2, y2) => { context.beginPath(); context.moveTo(x1, y1); context.lineTo(x2, y2); context.stroke(); };
      const ticks = (from, to, gap) => Array.from({ length: Math.max(0, Math.floor(to / gap) - Math.ceil(from / gap) + 1) }, (item, index) => (Math.ceil(from / gap) + index) * gap);
      const [axisX, axisY] = [across(0), up(0)];
      context.lineWidth = 1;
      context.strokeStyle = color("--line");
      for (const at of ticks(view.left, view.right, gapX)) line(across(at), 0, across(at), height);
      for (const at of ticks(view.bottom, view.top, gapY)) line(0, up(at), width, up(at));
      context.strokeStyle = color("--muted");
      line(axisX, 0, axisX, height);
      line(0, axisY, width, axisY);

      for (const item of drawn()) {
        context.strokeStyle = color("--graph-" + item.color);
        context.lineWidth = 2.5;
        context.lineJoin = "round";
        if (item.upright !== null) { line(across(item.upright), 0, across(item.upright), height); continue; }
        context.beginPath();
        let last = null;
        for (let pixel = 0; pixel <= width; pixel += .5) {
          const value = item.run(atX(pixel));
          if (!Number.isFinite(value)) { last = null; continue; }
          const y = Math.max(-1e5, Math.min(1e5, up(value)));
          if (last && !(Math.abs(y - last.y) > 8 && broken(item.run, atX(last.pixel), atX(pixel), last.value, value))) context.lineTo(pixel, y);
          else context.moveTo(pixel, y);
          last = { pixel, y, value };
        }
        context.stroke();
      }

      // Numbers sit beside the axes, or at the edge when an axis is out of view.
      const halo = (text, x, y) => {
        context.strokeStyle = color("--surface");
        context.lineWidth = 4;
        context.lineJoin = "round";
        context.strokeText(text, x, y);
        context.fillStyle = color("--muted");
        context.fillText(text, x, y);
      };
      const numbersY = Math.max(4, Math.min(height - 17, axisY + 5));
      context.textAlign = "center";
      context.textBaseline = "top";
      for (const at of ticks(view.left, view.right, gapX)) if (Math.abs(at) > gapX / 2 && across(at) > 14 && across(at) < width - 14) halo(format(at, 6), across(at), numbersY);
      const right = axisX > 44;
      context.textAlign = right ? "right" : "left";
      context.textBaseline = "middle";
      for (const at of ticks(view.bottom, view.top, gapY)) if (Math.abs(at) > gapY / 2 && up(at) > 10 && up(at) < height - 10) halo(format(at, 6), right ? Math.min(width - 6, axisX - 6) : Math.max(6, axisX + 6), up(at));

      const spot = (x, y, fill, size = 4.5) => {
        context.beginPath();
        context.arc(across(x), up(y), size, 0, Math.PI * 2);
        context.fillStyle = fill;
        context.fill();
        context.lineWidth = 2;
        context.strokeStyle = color("--surface");
        context.stroke();
      };
      for (const point of points) spot(point.x, point.y, color("--ink"), 4);
      if (traced !== null) {
        context.strokeStyle = color("--muted");
        context.lineWidth = 1;
        context.setLineDash([4, 4]);
        line(across(traced), 0, across(traced), height);
        context.setLineDash([]);
        for (const item of curves()) {
          const value = item.run(traced);
          if (Number.isFinite(value)) spot(traced, value, color("--graph-" + item.color), 5.5);
        }
      }
    }
    // Whether a curve jumps between two places, like tan x at 90°, instead of only being steep.
    function broken(run, low, high, first, last) {
      const jump = Math.abs(last - first);
      for (let count = 0; count < 12; count += 1) {
        const middle = (low + high) / 2, value = run(middle);
        if (!Number.isFinite(value)) return true;
        if (Math.abs(value - first) > Math.abs(last - value)) { high = middle; last = value; } else { low = middle; first = value; }
      }
      return Math.abs(last - first) > jump / 8;
    }

    // Zeros, highs, lows and crossings that are in view.
    function findPoints() {
      const found = [];
      const width = Math.min(1200, Math.max(300, canvas.clientWidth)), wide = view.right - view.left, tall = view.top - view.bottom;
      // An uneven start keeps the samples off round numbers.
      const places = Array.from({ length: width + 1 }, (item, index) => view.left + (index + .37) / width * wide);
      const add = (kind, x, y, items) => {
        if (Math.abs(x) < wide * 1e-8) x = 0;
        if (Math.abs(y) < tall * 1e-8) y = 0;
        if (x < view.left || x > view.right || y < view.bottom || y > view.top) return;
        const same = found.find(point => point.kind === kind && point.items[0] === items[0] && point.items[1] === items[1] && Math.abs(point.x - x) < wide * 1e-5);
        if (!same) found.push({ kind, x, y, items });
      };
      const zeros = (run, report) => {
        const values = places.map(run);
        for (let index = 0; index < width; index += 1) {
          if (values[index] === 0 && values[index + 1] !== 0) { report(places[index]); continue; }
          if (!(values[index] * values[index + 1] < 0)) continue;
          let [low, high] = [places[index], places[index + 1]];
          const sign = Math.sign(values[index]);
          for (let count = 0; count < 60; count += 1) {
            const middle = (low + high) / 2;
            if (Math.sign(run(middle)) === sign) low = middle; else high = middle;
          }
          if (Math.abs(run(low)) < tall * 1e-6 && Math.abs(run(high)) < tall * 1e-6) report((low + high) / 2);
        }
        return values;
      };
      const extremes = (run, values, report) => {
        for (let index = 1; index < width; index += 1) {
          const [before, at, after] = [values[index - 1], values[index], values[index + 1]];
          const high = at >= before && at > after, low = at <= before && at < after;
          if ((!high && !low) || ![before, at, after].every(Number.isFinite)) continue;
          let [from, to] = [places[index - 1], places[index + 1]];
          for (let count = 0; count < 60; count += 1) {
            const [a, b] = [from + (to - from) * .382, from + (to - from) * .618];
            if (high ? run(a) >= run(b) : run(a) <= run(b)) to = b; else from = a;
          }
          const place = (from + to) / 2, value = run(place), nudge = wide * 1e-6;
          // A turn is level or a corner, not one side of a jump, and not the start of a flat stretch.
          const beside = [run(place - nudge), run(place + nudge)];
          if (!beside.every(item => Number.isFinite(item) && Math.abs(item - value) < tall * 1e-3)) continue;
          if (high ? value >= before && value > after : value <= before && value < after) report(high ? "High point" : "Low point", place, value);
        }
      };
      const shown = curves();
      for (const item of shown) {
        const values = zeros(item.run, x => add("Zero", x, 0, [item]));
        extremes(item.run, values, (kind, x, y) => {
          add(kind, x, y, [item]);
          if (Math.abs(y) < tall * 1e-8) add("Zero", x, 0, [item]);
        });
        const start = item.run(0);
        if (Number.isFinite(start)) add("Crosses the y-axis", 0, start, [item]);
      }
      shown.forEach((first, index) => shown.slice(index + 1).forEach(second => {
        const gap = x => first.run(x) - second.run(x);
        const meet = x => add("Crossing", x, first.run(x), [first, second]);
        const values = zeros(gap, meet);
        extremes(gap, values, (kind, x, y) => { if (Math.abs(y) < tall * 1e-8) meet(x); });
      }));
      return found.sort((a, b) => a.x - b.x).slice(0, 60);
    }

    // Round numbers that came from a search: 1.41421, not 1.4142135623.
    const brief = value => format(value, 6);
    function settle() {
      clearTimeout(timer);
      points = [];
      timer = setTimeout(() => {
        if (!view || !canvas.clientWidth) return;
        points = findPoints();
        marks.replaceChildren(points.length ? tableOf(["Point", "x", "y", "Function"], points.map(point => {
          const names = el("span");
          point.items.forEach((item, index) => names.append(index ? " and " : "", swatch(item), nameOf(item)));
          return [point.kind, brief(point.x), brief(point.y), names];
        })) : el("p", curves().length ? "No zeros, turns or crossings in view." : "Add a function first."));
        for (const [name, input] of Object.entries(windowInputs)) if (document.activeElement !== input) input.value = Number(view[name].toPrecision(6));
        request();
      }, 150);
      request();
    }
    const request = () => { frame ||= requestAnimationFrame(paint); };

    function trace(x) {
      traced = x;
      readout.hidden = x === null || !curves().length;
      if (!readout.hidden) {
        const near = points.filter(point => Math.abs(point.x - x) < 1e-12 * Math.max(1, Math.abs(x)));
        readout.classList.toggle("calc-away", across(x) < canvas.clientWidth / 2);
        readout.replaceChildren(el("strong", "x = " + brief(x)), ...curves().map(item => {
          const exact = item.run(x), line = el("span");
          const value = Math.abs(exact) < (view.top - view.bottom) * 1e-9 ? 0 : exact;
          const kinds = near.filter(point => point.items.includes(item)).map(point => point.kind.toLowerCase());
          line.append(swatch(item), "y = " + brief(value) + (kinds.length ? " (" + [...new Set(kinds)].join(", ") + ")" : ""));
          return line;
        }));
      }
      request();
    }
    function zoom(amount, x = canvas.clientWidth / 2, y = canvas.clientHeight / 2) {
      const [atRow, atColumn] = [atX(x), atY(y)];
      const next = { left: atRow + (view.left - atRow) * amount, right: atRow + (view.right - atRow) * amount,
        bottom: atColumn + (view.bottom - atColumn) * amount, top: atColumn + (view.top - atColumn) * amount };
      if (fits(next)) { view = next; settle(); }
    }
    const fits = next => Object.values(next).every(Number.isFinite) && [[next.left, next.right], [next.bottom, next.top]].every(([low, high]) =>
      high - low > 1e-9 * Math.max(1e-3, Math.abs(low), Math.abs(high)) && high - low < 1e12);
    function move(x, y) {
      const [byX, byY] = [x / canvas.clientWidth * (view.right - view.left), y / canvas.clientHeight * (view.top - view.bottom)];
      view = { left: view.left - byX, right: view.right - byX, bottom: view.bottom + byY, top: view.top + byY };
      settle();
    }
    function fit() {
      const values = curves().flatMap(item => Array.from({ length: 400 }, (one, index) => item.run(view.left + index / 399 * (view.right - view.left)))).filter(Number.isFinite).sort((a, b) => a - b);
      if (!values.length) return;
      // The few most extreme values are left out, so a function that shoots up doesn't flatten the rest.
      const cut = Math.floor(values.length * .02);
      let [low, high] = [values[cut], values[values.length - 1 - cut]];
      const space = (high - low) * .1 || Math.abs(high) * .5 || 1;
      view = { ...view, bottom: low - space, top: high + space };
      settle();
    }

    function drawTable() {
      const data = Object.fromEntries([...table.querySelectorAll("input")].map(input => [input.name, input.value]));
      const output = table.lastChild;
      try {
        const start = work(data["table-start"], {}, saved.graphDegrees), gap = work(data["table-step"], {}, saved.graphDegrees);
        if (!curves().length) throw new Error("Add a function first.");
        const headings = curves().map(item => { const head = el("span"); head.append(swatch(item), nameOf(item)); return head; });
        output.replaceChildren(tableOf(["x", ...headings], Array.from({ length: 11 }, (item, index) => {
          const x = Number((start + index * gap).toPrecision(12));
          return [format(x, 8), ...curves().map(curve => format(curve.run(x), 8))];
        })));
      } catch (error) { output.replaceChildren(el("p", error.message)); }
    }

    function changed() {
      keep();
      trace(null);
      settle();
      drawTable();
    }
    function drawRows() {
      rows.replaceChildren(...functions.map(item => {
        const line = el("li");
        line.style.setProperty("--series", `var(--graph-${item.color})`);
        const input = mathInput(Object.assign(el("input"), { type: "text", value: item.text, maxLength: 200, placeholder: "x^2 − 4" }));
        input.setAttribute("aria-label", "Function, y =");
        const problem = el("p", item.problem);
        const toggle = button("", () => { item.hidden = !item.hidden; mark(); changed(); }, "calc-swatch");
        const mark = () => {
          toggle.setAttribute("aria-pressed", String(!item.hidden));
          toggle.setAttribute("aria-label", "Show " + (item.text || "this function"));
          toggle.title = item.hidden ? "Show" : "Hide";
        };
        mark();
        input.oninput = () => { item.text = input.value; compile(item); problem.textContent = item.problem; mark(); changed(); };
        const away = button("Remove", () => { functions.splice(functions.indexOf(item), 1); drawRows(); changed(); });
        away.setAttribute("aria-label", "Remove " + (item.text || "this function"));
        line.append(toggle, el("span", "y ="), input, away, problem);
        return line;
      }));
      addButton.hidden = functions.length >= limit;
    }
    function add(text = "") {
      const empty = functions.find(item => !item.text.trim());
      if (!empty && functions.length >= limit) functions.pop();
      const item = empty || { color: [1, 2, 3, 4, 5, 6].find(color => !functions.some(other => other.color === color)), hidden: false };
      item.text = text;
      if (!empty) functions.push(item);
      compile(item);
      keep();
      if (box) { drawRows(); changed(); }
      return item;
    }

    function listen() {
      const held = new Map();
      let moved = false;
      const spotOf = event => { const area = canvas.getBoundingClientRect(); return { x: event.clientX - area.left, y: event.clientY - area.top }; };
      const follow = ({ x }) => {
        const near = points.filter(point => Math.abs(across(point.x) - x) < 7).sort((a, b) => Math.abs(across(a.x) - x) - Math.abs(across(b.x) - x))[0];
        // Rounded to what a pixel can tell apart, so moving over the graph shows tidy numbers.
        const tidy = 10 ** Math.floor(Math.log10((view.right - view.left) / canvas.clientWidth));
        trace(near ? near.x : Number((Math.round(atX(x) / tidy) * tidy).toPrecision(12)));
      };
      canvas.onpointerdown = event => {
        canvas.setPointerCapture(event.pointerId);
        held.set(event.pointerId, spotOf(event));
        if (held.size === 1) moved = false;
      };
      canvas.onpointermove = event => {
        const now = spotOf(event), before = held.get(event.pointerId);
        if (!before) { if (event.pointerType === "mouse") follow(now); return; }
        if (!moved && Math.hypot(now.x - before.x, now.y - before.y) < 4) return;
        moved = true;
        trace(null);
        if (held.size === 1) move(now.x - before.x, now.y - before.y);
        else {
          const other = [...held].find(([id]) => id !== event.pointerId)[1];
          const far = Math.hypot(now.x - other.x, now.y - other.y), was = Math.hypot(before.x - other.x, before.y - other.y);
          if (far > 10 && was > 10) zoom(was / far, (now.x + other.x) / 2, (now.y + other.y) / 2);
          move((now.x - before.x) / 2, (now.y - before.y) / 2);
        }
        held.set(event.pointerId, now);
      };
      canvas.onpointerup = canvas.onpointercancel = event => {
        const last = held.get(event.pointerId);
        held.delete(event.pointerId);
        if (last && !moved && event.type === "pointerup") follow(spotOf(event));
      };
      canvas.onpointerleave = event => { if (event.pointerType === "mouse" && !held.size) trace(null); };
      canvas.addEventListener("wheel", event => {
        event.preventDefault();
        const { x, y } = spotOf(event);
        zoom(1.0015 ** Math.max(-300, Math.min(300, event.deltaY * (event.deltaMode ? 30 : 1))), x, y);
      }, { passive: false });
      canvas.onkeydown = event => {
        const side = { ArrowLeft: -1, ArrowRight: 1 }[event.key], rise = { ArrowUp: 1, ArrowDown: -1 }[event.key];
        if (event.ctrlKey || event.metaKey || event.altKey) return;
        if (event.key === "+" || event.key === "=") zoom(.8);
        else if (event.key === "-") zoom(1.25);
        else if (rise) move(0, rise * 40);
        else if (side && event.shiftKey) move(-side * 40, 0);
        else if (side) {
          const next = traced === null ? (view.left + view.right) / 2 : traced + side * stepX() / 10;
          trace(Number(Math.min(view.right, Math.max(view.left, next)).toPrecision(12)));
        } else if (event.key === "Escape" && traced !== null) trace(null);
        else return;
        event.preventDefault();
      };
      new ResizeObserver(() => { if (canvas.clientWidth) { if (!view) standard(); settle(); } }).observe(canvas);
      new MutationObserver(request).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    }

    function panel() {
      box = el("div", undefined, "calc-columns calc-graph");
      rows = el("ul", undefined, "calc-functions");
      addButton = button("Add a function", () => { add(); rows.lastChild.querySelector("input").focus(); });
      canvas = el("canvas");
      canvas.tabIndex = 0;
      canvas.setAttribute("role", "img");
      canvas.setAttribute("aria-label", "Graph. Left and right arrows read values, up and down or Shift with an arrow moves, plus and minus zoom. The same values are in the tables below.");
      readout = el("p", undefined, "calc-readout");
      readout.setAttribute("aria-live", "polite");
      readout.hidden = true;
      stage = el("div", undefined, "calc-stage");
      stage.append(canvas, readout);
      const controls = el("div", undefined, "school-actions");
      controls.append(button("Zoom in", () => zoom(.7)), button("Zoom out", () => zoom(1 / .7)), button("Fit height", fit), button("Start over", () => { standard(); settle(); }));

      const frameBox = el("details"), fields = el("div", undefined, "school-fields");
      windowInputs = Object.fromEntries([["left", "x from"], ["right", "x to"], ["bottom", "y from"], ["top", "y to"]].map(([name, title]) => {
        const input = field(fields, "window-" + name, title, "number", "", { step: "any" });
        input.onchange = () => {
          const next = { ...view, [name]: input.value === "" ? NaN : Number(input.value) };
          if (fits(next)) { view = next; settle(); }
        };
        return [name, input];
      }));
      frameBox.append(el("summary", "Set the edges"), fields);

      const pointsBox = el("details");
      pointsBox.open = !cmLayout.phone.matches;
      marks = el("div", undefined, "calc-points");
      pointsBox.append(el("summary", "Zeros, turns and crossings in view"), marks);

      const valuesBox = el("details");
      table = el("div");
      const settings = el("div", undefined, "school-fields");
      mathInput(field(settings, "table-start", "Start at x =", "text", "-5")).oninput = drawTable;
      mathInput(field(settings, "table-step", "Go up by", "text", "1")).oninput = drawTable;
      table.append(settings, el("div"));
      valuesBox.append(el("summary", "Table of values"), table);

      angleSwitch = angles(saved.graphDegrees, value => {
        saved.graphDegrees = value;
        functions.forEach(compile);
        standard();
        changed();
      });
      const list = card("Functions", rows, addButton, angleSwitch);
      addButton.style.marginBlock = ".65rem";
      const area = el("section", undefined, "card");
      area.append(stage, controls, pointsBox, valuesBox, frameBox);
      box.append(list, area);
      functions.forEach(compile);
      if (!functions.length) add();
      drawRows();
      listen();
      drawTable();
      return { node: box, shown: () => { if (!view) standard(); settle(); } };
    }
    return { panel, add };
  })();

  // ---- Convert
  function convertPanel() {
    const kinds = select(el("div"), "convert-kind", "Convert", Object.entries(units).map(([key, [title]]) => [key, title]));
    const fields = el("div", undefined, "calc-row");
    const amount = mathInput(field(fields, "convert-amount", "Amount", "text", "1", { maxLength: 100 }));
    const from = select(fields, "convert-from", "From", []);
    const swap = button("Swap", () => { [from.value, to.value] = [to.value, from.value]; draw(); });
    fields.append(swap);
    const to = select(fields, "convert-to", "To", []);
    for (const control of [amount, from, to]) control.parentElement.classList.add("calc-wide");
    const answer = el("p", undefined, "calc-result");
    answer.setAttribute("role", "status");
    const every = el("div");

    const symbol = key => ({ C: "°C", F: "°F", um: "µm", m3: "m³", cm3: "cm³", ft3: "ft³", in3: "in³", m2: "m²", km2: "km²", cm2: "cm²", ft2: "ft²", in2: "in²", yd2: "yd²", mi2: "mi²", mps: "m/s", kph: "km/h", fps: "ft/s", floz: "fl oz", deg: "°", L: "L" })[key] || key;
    function choose() {
      const [, list, first, second] = units[kinds.value];
      for (const control of [from, to]) control.replaceChildren(...Object.entries(list).map(([key, [title]]) => new Option(title + " (" + symbol(key) + ")", key)));
      from.value = first;
      to.value = second;
      draw();
    }
    function draw() {
      try {
        const value = work(amount.value, {}, true), list = units[kinds.value][1];
        const show = key => format(convert(value, kinds.value, from.value, key), 10) + " " + symbol(key);
        answer.textContent = format(value, 10) + " " + symbol(from.value) + " = " + show(to.value);
        every.replaceChildren(tableOf(["Unit", "Same amount"], Object.keys(list).filter(key => key !== from.value).map(key => [list[key][0], show(key)])));
      } catch (error) {
        answer.textContent = amount.value.trim() ? error.message : "Type an amount.";
        every.replaceChildren();
      }
    }
    kinds.onchange = choose;
    amount.oninput = from.onchange = to.onchange = draw;
    choose();
    const columns = el("div", undefined, "calc-columns");
    const main = card("Convert units", kinds.parentElement, fields, answer);
    kinds.parentElement.style.marginBottom = ".65rem";
    columns.append(main, card("In every unit", every));
    return { node: columns, shown: () => {} };
  }

  // ---- Formulas
  let formulas = null, chosen = null, loading = false;
  let formulaList, formulaBox, formulaStatus;
  const makeId = () => crypto.randomUUID();

  function editFormula(item, text = "") {
    // The editor offers the classes, so it waits for them.
    if (!model) { formulaStatus.textContent = "Your classes haven’t loaded, so formulas can’t be saved yet. Refresh the page to try again."; return; }
    const id = item?.id || makeId();
    show(item ? "Edit formula" : "Save a formula", () => {
      field(fields, "name", "Name", "text", item?.name, { required: true, maxLength: 80, placeholder: "Area of a circle" });
      mathInput(field(fields, "text", "Formula", "text", item?.text || text, { required: true, maxLength: 200, placeholder: "A = π r^2" }));
      fields.append(el("p", "Each letter is one value, and letters side by side multiply. Use v_0 for a letter with a small number, and type pi for π."));
      field(fields, "note", "Notes", "text", item?.note, { maxLength: 200, placeholder: "r = radius" });
      select(fields, "classId", "Class", [["", "No class"], ...classChoices(item?.classId)], item?.classId || "");
    }, async value => {
      const parsed = read(value.text);
      if (!parsed.names.length) throw new Error("Use at least one letter, so there’s something to fill in.");
      formulas = (await cmSession.request("school-formula-save", { id, name: value.name, text: value.text, note: value.note, classId: value.classId })).formulas;
      pick(formulas.find(formula => formula.id === id));
      open("formulas");
    }, { remove: item && { sure: "Delete this formula?", run: async () => {
      formulas = (await cmSession.request("school-formula-delete", { id })).formulas;
      if (chosen?.id === id) pick(null);
      drawFormulas();
    } } });
  }

  async function loadFormulas() {
    if (formulas || loading) return;
    loading = true;
    formulaStatus.textContent = "Loading your formulas…";
    try {
      formulas = (await cmSession.request("school-formulas")).formulas;
      formulaStatus.textContent = "";
    } catch (error) { formulaStatus.textContent = error.message; } finally { loading = false; }
    drawFormulas();
  }

  function formulaRow(item) {
    const line = el("li"), name = button(item.name, () => {
      pick(item);
      if (cmLayout.phone.matches) formulaBox.scrollIntoView({ block: "start" });
    }, "school-title");
    if (chosen === item) name.setAttribute("aria-current", "true");
    line.append(name, el("p", item.text, "calc-math"));
    const owner = item.classId && model?.classes.find(entry => entry.id === item.classId);
    if (owner) {
      const about = el("p", undefined, "school-about");
      about.append(dot(owner.color), owner.name);
      line.append(about);
    }
    return line;
  }
  function drawFormulas() {
    if (!formulaList) return;
    const list = items => { const node = el("ul", undefined, "calc-formulas"); node.append(...items.map(formulaRow)); return node; };
    const own = [...formulas || []].sort((a, b) => a.name.localeCompare(b.name));
    formulaList.replaceChildren(...(own.length ? [list(own)] : formulas ? [el("p", "You haven’t saved any yet.")] : []),
      ...common.flatMap(([title, items]) => [el("h3", title), list(items)]));
  }

  function pick(item) {
    chosen = item;
    drawFormulas();
    if (!item) return formulaBox.replaceChildren(el("h2", "Work it out"), el("p", "Choose a formula, or save your own. Then fill in what you know, and leave one box empty to solve for it."));
    const heading = el("h2", item.name), math = el("p", item.text, "calc-math");
    math.style.cssText = "color: var(--ink); font-size: 1.25rem; margin: .2rem 0;";
    const content = [heading, math, ...(item.note ? [el("p", item.note)] : [])];
    const controls = el("div", undefined, "school-actions");
    let parsed;
    try { parsed = read(item.text); } catch (error) { content.push(el("p", error.message)); }
    if (parsed) {
      const inputs = el("form", undefined, "school-fields"), answer = el("p", undefined, "calc-result");
      answer.setAttribute("role", "status");
      const boxes = parsed.names.map(name => [name, mathInput(field(inputs, "value-" + name, name, "text", "", { maxLength: 60 }))]);
      const draw = () => {
        const known = {}, empty = [];
        let bad = "";
        for (const [name, input] of boxes) {
          input.placeholder = "";
          if (!input.value.trim()) empty.push([name, input]);
          else try { known[name] = work(input.value, {}, saved.degrees); } catch (error) { bad ||= name + ": " + error.message; }
        }
        answer.classList.remove("calc-problem");
        const say = text => { answer.textContent = text; };
        if (bad) return say(bad);
        if (!parsed.right) {
          if (empty.length) return say("Fill in " + empty.map(([name]) => name).join(", ") + ".");
          try { return say("= " + format(work(item.text, known, saved.degrees))); } catch (error) { return say(error.message); }
        }
        if (!empty.length) {
          const left = parsed.left(known, saved.degrees), right = parsed.right(known, saved.degrees);
          return say(Math.abs(left - right) <= 1e-9 * Math.max(Math.abs(left), Math.abs(right)) ? "Both sides match." : "The sides don’t match: " + format(left, 10) + " and " + format(right, 10) + ".");
        }
        if (empty.length > 1) return say(empty.length === boxes.length ? "Fill in what you know and leave one empty." : "Leave only one empty. Still needed: " + empty.map(([name]) => name).join(", ") + ".");
        const [name, input] = empty[0];
        input.placeholder = "Solving for " + name;
        try {
          const { answers, more, every } = solve(parsed, name, known, saved.degrees);
          say(every ? "Every " + name + " works." : answers.length ? answers.map(value => name + " = " + format(value, 10)).join(" or ") + (more ? " …" : "") : "No real value of " + name + " fits.");
        } catch (error) { say(error.message); }
      };
      inputs.oninput = draw;
      inputs.onsubmit = event => { event.preventDefault(); draw(); };
      const angled = /sin|cos|tan|sec|csc|cot/.test(item.text);
      content.push(inputs, answer);
      inputs.style.marginTop = ".8rem";
      if (angled) content.push(angles(saved.degrees, value => { saved.degrees = value; remember(); panels.calculate?.node.querySelector(".calc-angle").mark(value); draw(); }));
      controls.append(button("Clear", () => { for (const [, input] of boxes) input.value = ""; draw(); boxes[0]?.[1].focus(); }));
      if (/^\s*(y|[a-zA-Z]\s*\(\s*x\s*\))\s*=/.test(item.text) && parsed.names.filter(name => !["x", "y", "f", "g", "h"].includes(name)).length === 0) {
        controls.append(button("Graph it", () => { graph.add(item.text); open("graph"); }));
      }
      draw();
    }
    if (item.id) controls.append(button("Edit", () => editFormula(item)));
    formulaBox.replaceChildren(...content, controls);
  }

  function formulasPanel() {
    // Common formulas work the same way as saved ones, but can't be changed.
    for (const kind of common) kind[1] = kind[1].map(([name, text, note]) => ({ name, text, note }));
    formulaList = el("div");
    formulaStatus = el("p");
    formulaStatus.setAttribute("role", "status");
    formulaBox = el("section", undefined, "card");
    const columns = el("div", undefined, "calc-columns");
    columns.append(formulaBox, card("Formulas", button("Save a formula", () => editFormula(), "primary"), formulaStatus, formulaList));
    pick(null);
    return { node: columns, shown: loadFormulas };
  }

  // ---- The page
  const builders = { calculate: calculatePanel, graph: graph.panel, convert: convertPanel, formulas: formulasPanel };
  let views, tabs;
  function open(next) {
    part = Object.hasOwn(parts, next) ? next : "calculate";
    // Saving a formula from another part needs this one ready first.
    for (const name of new Set(["formulas", part])) {
      if (panels[name]) continue;
      panels[name] = builders[name]();
      panels[name].node.classList.add("calc-part");
      panels[name].node.hidden = true;
      byId("calculator").append(panels[name].node);
    }
    for (const [name, { node }] of Object.entries(panels)) node.hidden = name !== part;
    tabs.mark(part);
    view(true);
    panels[part].shown();
  }
  function view(calculator) {
    byId("calculator").hidden = !calculator;
    byId("classes-view").hidden = calculator;
    views.mark(calculator ? "calculator" : "classes");
    const url = new URL(location.href);
    if (calculator) url.search = "?calculator=" + part;
    else if (url.searchParams.has("calculator")) url.search = selected ? "?" + new URLSearchParams({ class: selected }) : "";
    history.replaceState(history.state, "", url);
  }
  function start() {
    if (started) return;
    started = true;
    views = group("School pages", [["classes", "Classes and work"], ["calculator", "Calculator"]], "classes", value => value === "calculator" ? open(part) : view(false));
    byId("views").replaceWith(views);
    views.id = "views";
    tabs = group("Calculator parts", Object.entries(parts), part, open);
    byId("calculator").append(tabs);
    const asked = new URLSearchParams(location.search).get("calculator");
    if (asked !== null) open(asked);
  }
  return { start };
})();
