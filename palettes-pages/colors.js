// Color math for Color palettes, Sites and Presentation. sites-pages/ has a copy, because it is published by itself.
// Lightness, colorfulness and hue are in OKLCH, where equal steps look equally big.

const linear = part => part <= .04045 ? part / 12.92 : ((part + .055) / 1.055) ** 2.4;
const curved = part => part <= .0031308 ? part * 12.92 : 1.055 * part ** (1 / 2.4) - .055;

export const partsOf = color => [1, 3, 5].map(start => parseInt(color.slice(start, start + 2), 16));
export const hexOf = parts => "#" + parts.map(part => Math.round(Math.min(255, Math.max(0, part))).toString(16).padStart(2, "0")).join("");

// Accepts what people type, such as "abc", "#AABBCC" or "rgb(1, 2, 3)". Returns "" for anything else.
export function readColor(text) {
  const typed = String(text).trim().toLowerCase();
  const short = /^#?([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(typed);
  if (short) return "#" + short.slice(1).map(part => part + part).join("");
  const long = /^#?([0-9a-f]{6})$/.exec(typed);
  if (long) return "#" + long[1];
  const parts = /^rgb\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})\s*\)$/.exec(typed)?.slice(1).map(Number);
  return parts?.every(part => part < 256) ? hexOf(parts) : "";
}

export function labOf([red, green, blue]) {
  const [r, g, b] = [red, green, blue].map(part => linear(part / 255));
  const l = Math.cbrt(.4122214708 * r + .5363325363 * g + .0514459929 * b);
  const m = Math.cbrt(.2119034982 * r + .6806995451 * g + .1073969566 * b);
  const s = Math.cbrt(.0883024619 * r + .2817188376 * g + .6299787005 * b);
  return [.2104542553 * l + .793617785 * m - .0040720468 * s, 1.9779984951 * l - 2.428592205 * m + .4505937099 * s,
    .0259040371 * l + .7827717662 * m - .808675766 * s];
}

function partsOfLab([light, a, b]) {
  const l = (light + .3963377774 * a + .2158037573 * b) ** 3;
  const m = (light - .1055613458 * a - .0638541728 * b) ** 3;
  const s = (light - .0894841775 * a - 1.291485548 * b) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + .2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - .3413193965 * s,
    -.0041960863 * l - .7034186147 * m + 1.707614701 * s];
}

export function lchOf(color) {
  const [light, a, b] = labOf(partsOf(color));
  return { light, chroma: Math.hypot(a, b), hue: Math.atan2(b, a) * 180 / Math.PI };
}

// Screens can't show every combination, so the color gets as colorful as it can be at this lightness and hue.
export function colorOf({ light, chroma, hue }) {
  const angle = hue * Math.PI / 180;
  const at = amount => partsOfLab([light, amount * Math.cos(angle), amount * Math.sin(angle)]);
  const shown = parts => parts.every(part => part > -.0005 && part < 1.0005);
  let low = 0, high = chroma;
  if (shown(at(chroma))) low = chroma;
  else for (let step = 0; step < 18; step++) {
    const middle = (low + high) / 2;
    if (shown(at(middle))) low = middle; else high = middle;
  }
  return hexOf(at(low).map(part => 255 * curved(Math.min(1, Math.max(0, part)))));
}

export function brightness(color) {
  const [r, g, b] = partsOf(color).map(part => linear(part / 255));
  return .2126 * r + .7152 * g + .0722 * b;
}

// From 1, the same, to 21, black on white. Text needs 4.5, and large text or shapes need 3.
export function contrast(one, other) {
  const [dark, light] = [brightness(one), brightness(other)].sort((a, b) => a - b);
  return (light + .05) / (dark + .05);
}

export const distance = (one, other) => {
  const a = labOf(partsOf(one)), b = labOf(partsOf(other));
  return Math.hypot(...a.map((value, index) => value - b[index]));
};

export const textOn = color => contrast(color, "#ffffff") >= contrast(color, "#111111") ? "#ffffff" : "#111111";

// The same color, made just light or dark enough to stand out from another one.
export function readable(color, against, ratio) {
  if (contrast(color, against) >= ratio) return color;
  const lch = lchOf(color);
  const goal = contrast(against, "#ffffff") > contrast(against, "#000000") ? 1 : 0;
  let near = lch.light, far = goal, result = goal ? "#ffffff" : "#000000";
  for (let step = 0; step < 14; step++) {
    const light = (near + far) / 2, tried = colorOf({ ...lch, light });
    if (contrast(tried, against) >= ratio) { far = light; result = tried; } else near = light;
  }
  return result;
}

export function mix(color, other, share) {
  const a = partsOf(color), b = partsOf(other);
  return hexOf(a.map((part, index) => part * share + b[index] * (1 - share)));
}

const furthest = (colors, from) => [...colors].sort((a, b) => distance(b, from) - distance(a, from))[0];
export const mostColorful = colors => [...colors].sort((a, b) => lchOf(b).chroma - lchOf(a).chroma)[0];

// The four colors a Presentation theme uses: a dark one, a light one and two for shapes. All four are different.
export function slideColors(colors) {
  const order = [...colors].sort((a, b) => brightness(a) - brightness(b));
  const ink = readable(order[0], "#ffffff", 9);
  const last = lchOf(order.at(-1));
  const paper = contrast(order.at(-1), ink) >= 7 && last.light > .85 ? order.at(-1)
    : colorOf({ ...last, light: .965, chroma: Math.min(last.chroma, .025) });
  const taken = [ink, paper];
  // Shapes and quotes are drawn on both the dark and the light color, so they can't be close to either.
  const fit = color => {
    let next = readable(color, ink, 3);
    if (distance(next, paper) < .1) next = colorOf({ ...lchOf(next), light: lchOf(paper).light - .12 });
    for (let tries = 0; taken.some(other => distance(other, next) < .04) && tries < 6; tries++) {
      const lch = lchOf(next);
      next = readable(colorOf({ ...lch, light: lch.light - (lch.light > .72 ? .09 : -.09), hue: lch.hue + 12 }), ink, 3);
    }
    taken.push(next);
    return next;
  };
  const middle = order.slice(1, -1);
  const first = mostColorful(middle.length ? middle : colors);
  const rest = middle.filter(color => color !== first);
  return [ink, paper, fit(first), fit(rest.length ? furthest(rest, first) : middle.length && lchOf(order.at(-1)).chroma > .06 ? order.at(-1) : first)];
}

// The colors of a page in Sites. "main" is the position of the color for links and buttons.
export function pageColors({ colors, main }, background) {
  const chosen = colors[main];
  const second = furthest(colors.filter(color => color !== chosen && lchOf(color).chroma > .03), chosen) || chosen;
  const order = [...colors].sort((a, b) => brightness(a) - brightness(b));
  if (background === "dark") {
    const lch = lchOf(order[0]);
    const back = { ...lch, light: Math.min(lch.light, .22), chroma: Math.min(lch.chroma, .045) };
    const card = colorOf({ ...back, light: back.light + .05 });
    return { back: colorOf(back), card, ink: "#eef1f2", muted: "#b6c0c5",
      // Buttons have dark text (see drawStyles in sites-pages/page.js).
      accent: readable(readable(chosen, card, 4.5), "#15191c", 4.5), second: readable(second, card, 3) };
  }
  const lch = lchOf(order.at(-1));
  const back = background !== "tint" ? "#ffffff" : lch.light >= .9 ? order.at(-1) : colorOf({ ...lch, light: .95, chroma: Math.min(lch.chroma, .03) });
  const card = background === "tint" ? "#ffffff" : mix(second, "#ffffff", .09);
  const darker = brightness(back) < brightness(card) ? back : card;
  return { back, card, ink: "#1c2326", muted: readable("#566166", darker, 4.5), accent: readable(chosen, darker, 4.5), second: readable(second, darker, 3) };
}

const turn = (base, changes) => changes.map(([light, chroma, hue]) => colorOf({
  light: light === null ? base.light : light, chroma: base.chroma * chroma, hue: base.hue + hue }));

// Five colors that go with one color, which stays exactly as it is.
export const MATCHES = {
  similar: { title: "Neighbors", about: "Calm, from colors beside it", make: base => turn(base, [[.32, .7, -30], [null, 1, -32], [null, 1, 0], [.8, .8, 32], [.96, .2, 20]]) },
  opposite: { title: "Opposites", about: "Bold, with its opposite color", make: base => turn(base, [[.3, .6, 0], [null, 1, 0], [.82, .5, 0], [.68, 1, 180], [.96, .2, 180]]) },
  three: { title: "Three ways", about: "Lively, from around the color wheel", make: base => turn(base, [[.3, .6, 0], [null, 1, 0], [.72, .95, 120], [.72, .95, 240], [.96, .2, 0]]) },
  shades: { title: "Shades", about: "One color, from dark to light", make: base => turn(base, [[.28, .7, 0], [.45, .9, 0], [.62, 1, 0], [.8, .7, 0], [.95, .25, 0]]) }
};
export function matching(color, kind) {
  const base = lchOf(color);
  // A gray has no hue of its own, so its matches get a little color.
  if (base.chroma < .02 && kind !== "shades") Object.assign(base, { chroma: .09, hue: 250 });
  const made = MATCHES[kind].make(base);
  made[made.indexOf([...made].sort((a, b) => distance(a, color) - distance(b, color))[0])] = color;
  return [...new Set(made)];
}

// Finds the main colors in a picture's pixels (red, green, blue and see-through for each).
export function mainColors(data, count) {
  const cells = new Map();
  // Similar pixels are counted together first, which is quick and ignores tiny differences.
  for (let index = 0; index < data.length; index += 4) {
    if (data[index + 3] < 128) continue;
    const key = data[index] >> 3 << 10 | data[index + 1] >> 3 << 5 | data[index + 2] >> 3;
    const cell = cells.get(key) || [0, 0, 0, 0];
    cell[0] += data[index]; cell[1] += data[index + 1]; cell[2] += data[index + 2]; cell[3]++;
    cells.set(key, cell);
  }
  const points = [...cells.values()].map(([r, g, b, weight]) => ({ lab: labOf([r / weight, g / weight, b / weight]), weight }));
  if (!points.length) return [];
  const total = points.reduce((sum, point) => sum + point.weight, 0);
  const apart = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
  // Groups the colors around centers that start far from each other, so the same photo always gives the same answer.
  let centers = [[...points].sort((a, b) => b.weight - a.weight)[0].lab];
  const nearest = points.map(point => apart(point.lab, centers[0]));
  while (centers.length < Math.min(20, points.length)) {
    let best = 0, score = -1;
    points.forEach((point, index) => { const value = nearest[index] * Math.sqrt(point.weight); if (value > score) { best = index; score = value; } });
    if (score <= 0) break;
    const center = points[best].lab;
    centers.push(center);
    points.forEach((point, index) => { nearest[index] = Math.min(nearest[index], apart(point.lab, center)); });
  }
  let groups;
  for (let round = 0; round < 12; round++) {
    groups = centers.map(() => [0, 0, 0, 0]);
    for (const { lab, weight } of points) {
      let best = 0, least = Infinity;
      centers.forEach((center, index) => { const value = apart(lab, center); if (value < least) { least = value; best = index; } });
      const group = groups[best];
      group[0] += lab[0] * weight; group[1] += lab[1] * weight; group[2] += lab[2] * weight; group[3] += weight;
    }
    groups = groups.filter(group => group[3]);
    centers = groups.map(([l, a, b, weight]) => [l / weight, a / weight, b / weight]);
  }
  const options = centers.map((lab, index) => ({ lab, share: groups[index][3] / total, color: hexOf(partsOfLab(lab).map(part => 255 * curved(Math.min(1, Math.max(0, part))))) }));
  // Takes common and colorful ones that differ from those already taken.
  const worth = ({ lab, share }) => Math.sqrt(share) * (.35 + 4 * Math.hypot(lab[1], lab[2]));
  const taken = [options.sort((a, b) => worth(b) - worth(a))[0]];
  while (taken.length < count) {
    const next = options.filter(option => !taken.includes(option) && !taken.some(other => other.color === option.color))
      .map(option => ({ option, value: worth(option) ** .6 * Math.sqrt(Math.min(...taken.map(other => apart(other.lab, option.lab)))) }))
      .sort((a, b) => b.value - a.value)[0];
    if (!next) break;
    taken.push(next.option);
  }
  return taken.sort((a, b) => a.lab[0] - b.lab[0]).map(option => option.color);
}
