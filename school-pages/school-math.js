"use strict";

// The calculator's math, without anything from the page, so it can be tested on its own. Text is read by
// the parser here and never run as code.
globalThis.cmMath = (() => {
  const fail = message => { throw new Error(message); };
  const snap = value => Math.abs(value) < 1e-15 ? 0 : value;
  const whole = value => Number.isInteger(value) ? value : NaN;
  const turn = degrees => degrees ? 180 : Math.PI;

  // Exact at the angles school problems use, where the computer's π is slightly off.
  const near = (part, step) => Math.abs(part - step) < 3e-15 * Math.max(1, Math.abs(part));
  function exact(angle, degrees, ahead) {
    const part = angle / turn(degrees) * 6;
    const step = Math.round(part);
    if (!near(part, step)) return undefined;
    return { 0: 0, 1: .5, 3: 1, 5: .5, 6: 0, 7: -.5, 9: -1, 11: -.5 }[(((step + ahead) % 12) + 12) % 12];
  }
  const radians = (angle, degrees) => degrees ? (angle % 360) * Math.PI / 180 : angle;
  const sine = (angle, degrees) => exact(angle, degrees, 0) ?? Math.sin(radians(angle, degrees));
  const cosine = (angle, degrees) => exact(angle, degrees, 3) ?? Math.cos(radians(angle, degrees));
  const tangent = (angle, degrees) => {
    const below = cosine(angle, degrees);
    if (!below) return NaN;
    const quarter = angle / turn(degrees) * 4;
    const step = Math.round(quarter);
    return near(quarter, step) && step % 2
      ? (((step % 4) + 4) % 4 === 1 ? 1 : -1) : sine(angle, degrees) / below;
  };
  const inverse = run => (value, degrees) => run(value) * (degrees ? 180 / Math.PI : 1);

  function factorial(value) {
    if (!Number.isInteger(value) || value < 0) return NaN;
    let result = 1;
    for (let count = 2; count <= value && Number.isFinite(result); count += 1) result *= count;
    return result;
  }
  function permutations(all, chosen) {
    if (!Number.isInteger(all) || !Number.isInteger(chosen) || all < 0 || chosen < 0) return NaN;
    if (chosen > all) return 0;
    let result = 1;
    for (let count = 0; count < chosen && Number.isFinite(result); count += 1) result *= all - count;
    return result;
  }
  function combinations(all, chosen) {
    if (!Number.isInteger(all) || !Number.isInteger(chosen) || all < 0 || chosen < 0) return NaN;
    if (chosen > all) return 0;
    let result = 1;
    for (let count = 1; count <= Math.min(chosen, all - chosen) && Number.isFinite(result); count += 1) result = result * (all - count + 1) / count;
    return Math.round(result);
  }
  const divisor = (a, b) => { [a, b] = [Math.abs(whole(a)), Math.abs(whole(b))]; while (b) [a, b] = [b, a % b]; return a; };

  // Roots of negative numbers are real when the root is odd, such as (−8)^(1/3).
  function power(base, exponent) {
    if (base < 0 && !Number.isInteger(exponent)) {
      for (let under = 3; under < 100; under += 2) {
        const over = exponent * under;
        if (Math.abs(over - Math.round(over)) < 1e-10) return (Math.round(over) % 2 ? -1 : 1) * Math.pow(-base, exponent);
      }
      return NaN;
    }
    return base === 0 && exponent < 0 ? NaN : Math.pow(base, exponent);
  }
  function root(value, degree) {
    if (!degree) return NaN;
    const result = value < 0 && Math.abs(degree % 2) === 1 ? -Math.pow(-value, 1 / degree) : power(value, 1 / degree);
    const rounded = Math.round(result);
    return Math.pow(rounded, degree) === value ? rounded : result;
  }
  const logarithm = (value, base) => {
    if (value <= 0 || base <= 0 || base === 1) return NaN;
    const result = Math.log(value) / Math.log(base);
    const rounded = Math.round(result);
    return Math.pow(base, rounded) === value ? rounded : result;
  };

  // [fewest inputs, most inputs, what it does]. The last input is true when angles are in degrees.
  const angled = { sin: sine, cos: cosine, tan: tangent,
    sec: (value, degrees) => 1 / (cosine(value, degrees) || NaN), csc: (value, degrees) => 1 / (sine(value, degrees) || NaN),
    cot: (value, degrees) => cosine(value, degrees) / (sine(value, degrees) || NaN),
    asin: inverse(Math.asin), acos: inverse(Math.acos), atan: inverse(Math.atan) };
  const plain = {
    sinh: [1, 1, Math.sinh], cosh: [1, 1, Math.cosh], tanh: [1, 1, Math.tanh],
    sqrt: [1, 1, value => value < 0 ? NaN : Math.sqrt(value)], cbrt: [1, 1, Math.cbrt], root: [2, 2, root],
    ln: [1, 1, value => value > 0 ? Math.log(value) : NaN], log: [1, 2, (value, base = 10) => logarithm(value, base)],
    exp: [1, 1, Math.exp], abs: [1, 1, Math.abs], round: [1, 2, (value, places = 0) => Number(Math.round(value + "e" + places) + "e-" + places)],
    floor: [1, 1, Math.floor], ceil: [1, 1, Math.ceil], min: [1, 20, Math.min], max: [1, 20, Math.max],
    mean: [1, 20, (...values) => values.reduce((sum, value) => sum + value, 0) / values.length],
    mod: [2, 2, (a, b) => b ? a - b * Math.floor(a / b) : NaN], gcd: [2, 2, divisor], lcm: [2, 2, (a, b) => a && b ? Math.abs(a * b) / divisor(a, b) : 0],
    nCr: [2, 2, combinations], nPr: [2, 2, permutations]
  };
  const functions = { ...plain, ...Object.fromEntries(Object.entries(angled).map(([name, run]) => [name, [1, 1, run]])) };
  const isFunction = name => Object.hasOwn(functions, name);
  const aliases = { arcsin: "asin", arccos: "acos", arctan: "atan" };
  const names = [...Object.keys(functions), ...Object.keys(aliases), "pi", "ans"].sort((a, b) => b.length - a.length);
  const inverses = { sin: "asin", cos: "acos", tan: "atan" };
  const raised = "⁰¹²³⁴⁵⁶⁷⁸⁹⁻";

  // Letters next to each other are separate variables, as in class: ma is m × a. A name can have a subscript: v_0.
  function words(run) {
    const found = [];
    const exact = names.find(name => name.toLowerCase() === run.toLowerCase());
    if (exact) return [exact];
    let at = 0;
    while (at < run.length) {
      const name = names.find(item => run.startsWith(item, at));
      found.push(name || run[at]);
      at += (name || " ").length;
    }
    return found;
  }

  function tokens(text) {
    const list = [];
    const calls = [];
    const source = text.replace(/[−–—]/g, "-").replace(/[×·⋅]/g, "*").replace(/÷/g, "/").replace(/\*\*/g, "^").replace(/\[|\{/g, "(").replace(/\]|\}/g, ")")
      .replace(new RegExp("[" + raised + "]+", "g"), match => "^(" + [...match].map(item => "0123456789-"[raised.indexOf(item)]).join("") + ")");
    let at = 0;
    while (at < source.length) {
      const rest = source.slice(at);
      const space = rest.match(/^\s+/);
      if (space) { at += space[0].length; continue; }
      const grouped = !calls.includes(true) && rest.match(/^\d{1,3}(,\d{3})+(?!\d)(\.\d+)?(E[+-]?\d+)?/);
      const number = grouped || rest.match(/^(\d+\.?\d*|\.\d+)(E[+-]?\d+)?/);
      if (number) {
        list.push({ type: "number", value: Number(number[0].replaceAll(",", "")) });
        at += number[0].length;
        continue;
      }
      const run = rest.match(/^\p{L}+/u);
      if (run) {
        for (const name of words(run[0])) {
          const word = Object.hasOwn(aliases, name) ? aliases[name] : name;
          list.push(isFunction(word) ? { type: "function", value: word }
            : word === "pi" || word === "π" ? { type: "constant", value: Math.PI }
            : word === "e" ? { type: "constant", value: Math.E } : { type: "name", value: word });
        }
        at += run[0].length;
        const subscript = source.slice(at).match(/^_([\p{L}\d]+)/u);
        const last = list.at(-1);
        if (subscript) {
          if (last.type !== "name") fail("Only a variable can have a subscript.");
          last.value += "_" + subscript[1];
          at += subscript[0].length;
        }
        continue;
      }
      const sign = rest[0];
      if (sign === "√") list.push({ type: "function", value: "sqrt" });
      else if ("+-*/^()=,!%|°".includes(sign)) {
        if (sign === "(") calls.push(list.at(-1)?.type === "function");
        if (sign === ")") calls.pop();
        list.push({ type: sign });
      } else fail("“" + [...rest][0] + "” can’t be used here.");
      at += [...(sign === "√" ? sign : rest)][0].length;
    }
    return list;
  }

  // Turns text into something that can be worked out again and again: { run(values, degrees), names }.
  // An equation also has its two sides.
  function read(text) {
    if (text.length > 400) fail("This is too long.");
    const list = tokens(text);
    if (!list.length) fail("Type something to work out.");
    const used = new Set();
    let at = 0, bars = 0, depth = 0;
    const peek = () => list[at]?.type;
    const take = type => peek() === type ? list[at++] : null;
    const starts = () => ["number", "constant", "name", "function", "("].includes(peek()) || (peek() === "|" && !bars);

    function sum() {
      if (++depth > 100) fail("This has too many parentheses.");
      let left = product();
      while (peek() === "+" || peek() === "-") {
        const add = list[at++].type === "+", first = left, second = product();
        left = (values, degrees) => {
          const a = first(values, degrees), b = second(values, degrees), total = add ? a + b : a - b;
          // 0.3 − 0.1 × 3 is 0, not a tiny leftover.
          return Math.abs(total) < 4e-16 * Math.max(Math.abs(a), Math.abs(b)) ? 0 : total;
        };
      }
      depth -= 1;
      return left;
    }
    function product() {
      let left = signed();
      for (;;) {
        const first = left;
        if (take("/")) {
          const second = signed();
          left = (values, degrees) => { const below = second(values, degrees); return below ? first(values, degrees) / below : NaN; };
        } else if (take("*") || starts()) {
          if (peek() === "number" && list[at - 1].type === "number") fail("Put × or another sign between the two numbers.");
          const second = signed();
          left = (values, degrees) => first(values, degrees) * second(values, degrees);
        } else return left;
      }
    }
    function signed() {
      let minus = false;
      while (peek() === "-" || peek() === "+") minus = list[at++].type === "-" ? !minus : minus;
      const value = raisedTo();
      return minus ? (values, degrees) => -value(values, degrees) : value;
    }
    function raisedTo() {
      const base = marked();
      if (!take("^")) return base;
      const exponent = signed();
      return (values, degrees) => power(base(values, degrees), exponent(values, degrees));
    }
    function marked() {
      let value = single();
      for (;;) {
        const inner = value;
        if (take("!")) value = (values, degrees) => factorial(inner(values, degrees));
        else if (take("%")) value = (values, degrees) => inner(values, degrees) / 100;
        else if (take("°")) value = (values, degrees) => degrees ? inner(values, degrees) : inner(values, degrees) * Math.PI / 180;
        else return value;
      }
    }
    function inside(close) {
      const outer = bars;
      bars = close === "|" ? 1 : 0;
      const value = sum();
      // A missing closing parenthesis at the very end is fine.
      if (!take(close) && (close === "|" || at < list.length)) fail(close === "|" ? "Close the absolute value with another |." : "Check the parentheses.");
      bars = outer;
      return value;
    }
    function single() {
      const token = list[at++];
      if (!token) fail("Something is missing at the end.");
      if (token.type === "number" || token.type === "constant") return () => token.value;
      if (token.type === "name") {
        used.add(token.value);
        return values => values[token.value];
      }
      if (token.type === "(") return inside(")");
      if (token.type === "|") {
        const value = inside("|");
        return (values, degrees) => Math.abs(value(values, degrees));
      }
      if (token.type === "function") return called(token.value);
      fail(token.type === ")" ? "Check the parentheses." : token.type === "=" ? "Use only one = sign." : "Something is missing next to “" + shown(token.type) + "”.");
    }
    function called(name) {
      let exponent = null;
      if (take("^")) {
        const minus = take("-");
        exponent = minus ? null : marked();
        if (minus) {
          if (list[at]?.value !== 1 || !inverses[name]) fail("Put the power after the parentheses.");
          at += 1;
          name = inverses[name];
        }
      }
      const [fewest, most, run] = functions[name];
      const inputs = [];
      if (take("(")) {
        const outer = bars;
        bars = 0;
        do inputs.push(sum()); while (take(","));
        if (!take(")") && at < list.length) fail("Check the parentheses.");
        bars = outer;
      } else {
        // sin 2x means sin(2x), and sin x cos x means sin(x) × cos(x).
        if (peek() === undefined) fail("Put a value after " + name + ".");
        // √2x means √(2) × x.
        const short = name === "sqrt" || name === "cbrt";
        let input = peek() === "-" ? signed() : short ? marked() : raisedTo();
        while (!short && ["number", "constant", "name"].includes(peek())) {
          const first = input, second = raisedTo();
          input = (values, degrees) => first(values, degrees) * second(values, degrees);
        }
        inputs.push(input);
      }
      if (inputs.length < fewest || inputs.length > most) fail(name + " needs " + (fewest === most ? fewest : "at least " + fewest) + (fewest === 1 ? " value." : " values, with a comma between them."));
      const angle = Object.hasOwn(angled, name);
      const value = (values, degrees) => {
        const ready = inputs.map(input => input(values, degrees));
        return ready.some(Number.isNaN) ? NaN : angle ? run(ready[0], degrees) : run(...ready);
      };
      return exponent ? (values, degrees) => power(value(values, degrees), exponent(values, degrees)) : value;
    }

    const left = sum();
    const right = take("=") ? sum() : null;
    if (at < list.length) fail(peek() === "=" ? "Use only one = sign." : peek() === ")" ? "Check the parentheses." : "Check the part near “" + shown(peek()) + "”.");
    const lone = list[0].type === "name" && list[1]?.type === "=" ? list[0].value : null;
    return { names: [...used], left, right, lone, run: right ? (values, degrees) => left(values, degrees) - right(values, degrees) : left };
  }
  const shown = type => ({ "*": "×", "/": "÷", "-": "−" })[type] || type;

  function work(text, values = {}, degrees = true) {
    const parsed = read(text);
    if (parsed.right) fail("Use Calculate to solve an equation.");
    const missing = parsed.names.filter(name => values[name] === undefined);
    if (missing.length) fail(missing.join(", ") + (missing.length === 1 ? " has" : " have") + " no value.");
    return checked(parsed.run(values, degrees));
  }
  function checked(value) {
    if (Number.isNaN(value)) fail("This has no real answer, as when dividing by zero or taking the square root of a negative number.");
    if (!Number.isFinite(value)) fail("This is too large to work out.");
    return snap(value) === 0 ? 0 : value;
  }

  // The values of one variable that make both sides equal, closest to zero first. It looks for places where
  // the difference changes sign or touches zero, so any formula works, not only straight lines and parabolas.
  const places = (() => {
    const list = [0];
    for (let step = -12 * 60; step <= 15 * 60; step += 1) list.push(10 ** (step / 60) * 1.000123, -(10 ** (step / 60)) * 1.000123);
    for (let step = 1; step <= 3000; step += 1) list.push(step * .12017, -step * .12017);
    return list.sort((a, b) => a - b);
  })();
  function solve(parsed, name, values = {}, degrees = true) {
    if (!parsed.right) fail("An equation needs an = sign.");
    const known = { ...values };
    const difference = at => { known[name] = at; return parsed.run(known, degrees); };
    const size = at => { known[name] = at; return Math.max(Math.abs(parsed.left(known, degrees)), Math.abs(parsed.right(known, degrees))); };
    // y = … needs no searching.
    if (parsed.lone === name) {
      known[name] = NaN;
      const direct = parsed.right(known, degrees);
      if (!Number.isNaN(direct)) return { answers: [checked(direct)] };
    }
    const fits = (at, share) => { const gap = Math.abs(difference(at)); return gap <= share * size(at) || gap === 0; };
    // Far from zero, x + 1 and x only look equal. A real answer stops fitting a little to either side.
    const good = at => {
      const gap = Math.abs(difference(at));
      return gap === 0 || (fits(at, 1e-9) && [1.0001, .9999].some(nudge => !(Math.abs(difference(at * nudge)) <= gap * 100)));
    };
    const points = places.map(at => [at, difference(at)]).filter(([, gap]) => Number.isFinite(gap));
    if (!points.length) return { answers: [] };
    if (points.filter(([at]) => fits(at, 1e-12)).length > points.length * .9) return { answers: [], every: true };
    const answers = [];
    const add = at => {
      // Prefer the round number when it fits at least as well: 2 instead of 2.00000001.
      for (const digits of [3, 6, 9, 12]) {
        const round = Number(at.toPrecision(digits));
        if (Math.abs(round - at) <= 1e-6 * Math.abs(at) && Math.abs(difference(round)) <= Math.max(Math.abs(difference(at)), 4e-16 * size(round))) { at = round; break; }
      }
      if (Math.abs(at) < 1e-11 && good(0)) at = 0;
      if (good(at) && !answers.some(other => Math.abs(other - at) <= 1e-7 * Math.max(Math.abs(at), Math.abs(other)))) answers.push(at);
    };
    for (let index = 0; index < points.length; index += 1) {
      const [at, gap] = points[index];
      if (gap === 0) { add(at); continue; }
      const next = points[index + 1], before = points[index - 1];
      if (next && next[1] !== 0 && Math.sign(next[1]) !== Math.sign(gap)) {
        let [low, high] = [at, next[0]];
        for (let count = 0; count < 200; count += 1) {
          const middle = (low + high) / 2;
          if (middle === low || middle === high) break;
          const value = difference(middle);
          if (value === 0) { low = high = middle; break; }
          if (Math.sign(value) === Math.sign(gap)) low = middle; else high = middle;
        }
        add(Math.abs(difference(low)) <= Math.abs(difference(high)) ? low : high);
      } else if (next && before && Math.abs(gap) <= Math.abs(before[1]) && Math.abs(gap) <= Math.abs(next[1]) &&
        Math.sign(before[1]) === Math.sign(gap)) {
        let [low, high] = [before[0], next[0]];
        for (let count = 0; count < 120; count += 1) {
          const [a, b] = [low + (high - low) * .382, low + (high - low) * .618];
          if (Math.abs(difference(a)) <= Math.abs(difference(b))) high = b; else low = a;
        }
        add((low + high) / 2);
      }
    }
    answers.sort((a, b) => Math.abs(a) - Math.abs(b) || b - a);
    return { answers: answers.slice(0, 6), more: answers.length > 6 };
  }

  // Up to 12 digits, which hides the computer's own rounding: 0.1 + 0.2 is 0.3.
  function format(value, digits = 12) {
    if (!Number.isFinite(value)) return "Undefined";
    const rounded = Number(value.toPrecision(digits));
    if (!rounded) return "0";
    const size = Math.floor(Math.log10(Math.abs(rounded)));
    if (size >= 12 || size < -6) {
      const [base, exponent] = rounded.toExponential().split("e");
      return base.replace("-", "−") + " × 10" + [...String(Number(exponent))].map(item => raised["0123456789-".indexOf(item)]).join("");
    }
    return rounded.toLocaleString("en-US", { maximumFractionDigits: 20, maximumSignificantDigits: digits }).replace("-", "−");
  }

  // The fraction a decimal stands for, when it has a small one.
  function fraction(value) {
    if (Number.isInteger(value) || !Number.isFinite(value) || Math.abs(value) > 1e6) return "";
    let [over, lastOver, under, lastUnder, rest] = [1, 0, 0, 1, Math.abs(value)];
    for (let count = 0; count < 20; count += 1) {
      const part = Math.floor(rest);
      [over, lastOver, under, lastUnder] = [part * over + lastOver, over, part * under + lastUnder, under];
      if (under > 1000) return "";
      if (Math.abs(over / under - Math.abs(value)) <= 1e-13 * Math.abs(value)) return under === 1 ? "" : (value < 0 ? "−" : "") + over + "/" + under;
      rest = 1 / (rest - part);
    }
    return "";
  }

  // Each unit is worth this many of the first one. Temperatures also start from a different zero.
  const units = {
    length: ["Length", { m: ["Meters", 1], km: ["Kilometers", 1000], cm: ["Centimeters", .01], mm: ["Millimeters", .001], um: ["Micrometers", 1e-6], nm: ["Nanometers", 1e-9],
      in: ["Inches", .0254], ft: ["Feet", .3048], yd: ["Yards", .9144], mi: ["Miles", 1609.344], nmi: ["Nautical miles", 1852], ly: ["Light-years", 9460730472580800] }, "ft", "m"],
    mass: ["Weight and mass", { kg: ["Kilograms", 1], g: ["Grams", .001], mg: ["Milligrams", 1e-6], t: ["Metric tons", 1000],
      lb: ["Pounds", .45359237], oz: ["Ounces", .028349523125], ton: ["US tons", 907.18474], st: ["Stones", 6.35029318] }, "lb", "kg"],
    temperature: ["Temperature", { C: ["Celsius", 1, 273.15], F: ["Fahrenheit", 5 / 9, 459.67 * 5 / 9], K: ["Kelvin", 1, 0] }, "F", "C"],
    volume: ["Volume", { L: ["Liters", 1], mL: ["Milliliters", .001], m3: ["Cubic meters", 1000], cm3: ["Cubic centimeters", .001], gal: ["US gallons", 3.785411784], qt: ["US quarts", .946352946],
      pt: ["US pints", .473176473], cup: ["US cups", .2365882365], floz: ["US fluid ounces", .0295735295625], tbsp: ["Tablespoons", .01478676478125], tsp: ["Teaspoons", .00492892159375],
      ft3: ["Cubic feet", 28.316846592], in3: ["Cubic inches", .016387064] }, "gal", "L"],
    area: ["Area", { m2: ["Square meters", 1], km2: ["Square kilometers", 1e6], cm2: ["Square centimeters", 1e-4], ha: ["Hectares", 1e4], ft2: ["Square feet", .09290304],
      in2: ["Square inches", 6.4516e-4], yd2: ["Square yards", .83612736], ac: ["Acres", 4046.8564224], mi2: ["Square miles", 2589988.110336] }, "ac", "m2"],
    speed: ["Speed", { mps: ["Meters per second", 1], kph: ["Kilometers per hour", 1 / 3.6], mph: ["Miles per hour", .44704], fps: ["Feet per second", .3048], kn: ["Knots", 1852 / 3600] }, "mph", "kph"],
    time: ["Time", { s: ["Seconds", 1], ms: ["Milliseconds", .001], min: ["Minutes", 60], h: ["Hours", 3600], d: ["Days", 86400], wk: ["Weeks", 604800], y: ["Years (365.25 days)", 31557600] }, "h", "min"],
    energy: ["Energy", { J: ["Joules", 1], kJ: ["Kilojoules", 1000], cal: ["Calories (small)", 4.184], kcal: ["Food calories (kcal)", 4184], Wh: ["Watt-hours", 3600], kWh: ["Kilowatt-hours", 3.6e6],
      BTU: ["BTU", 1055.05585262], eV: ["Electronvolts", 1.602176634e-19] }, "kcal", "J"],
    force: ["Force", { N: ["Newtons", 1], kN: ["Kilonewtons", 1000], lbf: ["Pounds of force", 4.4482216152605], dyn: ["Dynes", 1e-5] }, "lbf", "N"],
    power: ["Power", { W: ["Watts", 1], kW: ["Kilowatts", 1000], hp: ["Horsepower", 745.69987158227022] }, "hp", "W"],
    pressure: ["Pressure", { Pa: ["Pascals", 1], kPa: ["Kilopascals", 1000], atm: ["Atmospheres", 101325], bar: ["Bars", 1e5], psi: ["Pounds per square inch", 6894.757293168], mmHg: ["Millimeters of mercury", 133.322387415] }, "atm", "kPa"],
    angle: ["Angle", { deg: ["Degrees", 1], rad: ["Radians", 180 / Math.PI], rev: ["Full turns", 360], arcmin: ["Arcminutes", 1 / 60], arcsec: ["Arcseconds", 1 / 3600] }, "deg", "rad"],
    data: ["Data", { B: ["Bytes", 1], bit: ["Bits", .125], KB: ["Kilobytes", 1000], MB: ["Megabytes", 1e6], GB: ["Gigabytes", 1e9], TB: ["Terabytes", 1e12],
      KiB: ["Kibibytes (1,024 bytes)", 1024], MiB: ["Mebibytes", 1048576], GiB: ["Gibibytes", 1073741824] }, "GB", "MB"]
  };
  function convert(value, kind, from, to) {
    const list = units[kind][1];
    if (from === to) return value;
    const [, size, zero = 0] = list[from], [, other, start = 0] = list[to];
    const result = (value * size + zero - start) / other;
    return Math.abs(result) < 1e-11 && zero !== start ? 0 : result;
  }

  // Formulas everyone has. The notes say what each letter means.
  const common = [
    ["Math", [
      ["Area of a circle", "A = π r^2", "r = radius"], ["Circumference of a circle", "C = 2 π r", "r = radius"],
      ["Area of a triangle", "A = b h / 2", "b = base, h = height"], ["Pythagorean theorem", "a^2 + b^2 = c^2", "c = longest side"],
      ["Quadratic equation", "a x^2 + b x + c = 0", "Leave x empty to find its roots"], ["Slope", "m = (y_2 − y_1) / (x_2 − x_1)", "From two points on a line"],
      ["Distance between points", "d = √((x_2 − x_1)^2 + (y_2 − y_1)^2)", ""], ["Volume of a sphere", "V = (4/3) π r^3", "r = radius"],
      ["Volume of a cylinder", "V = π r^2 h", "r = radius, h = height"], ["Compound interest", "A = P (1 + r/n)^(n t)", "P = starting amount, r = yearly rate (5% or 0.05), n = times a year, t = years"]]],
    ["Science", [
      ["Speed", "v = d / t", "d = distance, t = time"], ["Final velocity", "v = v_0 + a t", "v_0 = starting velocity, a = acceleration"],
      ["Distance while accelerating", "d = v_0 t + a t^2 / 2", "v_0 = starting velocity, a = acceleration"], ["Force", "F = m a", "m = mass (kg), a = acceleration (m/s²)"],
      ["Kinetic energy", "K = m v^2 / 2", "m = mass (kg), v = speed (m/s)"], ["Density", "D = m / V", "m = mass, V = volume"],
      ["Ohm’s law", "V = I R", "V = volts, I = amps, R = ohms"], ["Ideal gas law", "P V = n R T", "P = atm, V = liters, n = moles, R = 0.082057, T = kelvin"],
      ["Molarity", "M = n / V", "n = moles, V = liters"], ["Celsius to Fahrenheit", "F = 9/5 C + 32", ""]]]
  ];

  return { read, work, solve, format, fraction, units, convert, common };
})();
