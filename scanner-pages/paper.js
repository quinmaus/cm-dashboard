// Finds the paper in a photo, flattens it, and cleans it up. Pictures are { data, width, height } with RGBA data.
// Corners are [x, y] from 0 to 1, clockwise from the page's top left. Nothing here needs a page, so it runs in a worker.

export const WHOLE = [[0, 0], [1, 0], [1, 1], [0, 1]];
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

// Makes a picture smaller by averaging, so thin edges and letters don't flicker away.
export function shrink({ data, width, height }, longest) {
  const scale = longest / Math.max(width, height);
  if (scale >= 1) return { data, width, height };
  const wide = Math.max(1, Math.round(width * scale)), high = Math.max(1, Math.round(height * scale)), out = new Uint8ClampedArray(wide * high * 4);
  for (let y = 0; y < high; y++) {
    const top = Math.floor(y * height / high), bottom = Math.max(top + 1, Math.floor((y + 1) * height / high));
    for (let x = 0; x < wide; x++) {
      const left = Math.floor(x * width / wide), right = Math.max(left + 1, Math.floor((x + 1) * width / wide));
      let red = 0, green = 0, blue = 0;
      for (let row = top; row < bottom; row++) for (let at = (row * width + left) * 4, end = (row * width + right) * 4; at < end; at += 4) { red += data[at]; green += data[at + 1]; blue += data[at + 2]; }
      const count = (bottom - top) * (right - left), to = (y * wide + x) * 4;
      out[to] = red / count; out[to + 1] = green / count; out[to + 2] = blue / count; out[to + 3] = 255;
    }
  }
  return { data: out, width: wide, height: high };
}

// ---- Finding the paper ----

// The highest or lowest value around each spot, along rows and then columns.
function spread(from, width, height, radius, pick) {
  const across = new Float32Array(from.length), out = new Float32Array(from.length);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    let value = from[y * width + x];
    for (let near = Math.max(0, x - radius); near <= Math.min(width - 1, x + radius); near++) value = pick(value, from[y * width + near]);
    across[y * width + x] = value;
  }
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    let value = across[y * width + x];
    for (let near = Math.max(0, y - radius); near <= Math.min(height - 1, y + radius); near++) value = pick(value, across[near * width + x]);
    out[y * width + x] = value;
  }
  return out;
}
function blur(from, width, height) {
  const across = new Float32Array(from.length), out = new Float32Array(from.length);
  const pass = (source, target, step, x, y, at, last) => { const place = step === 1 ? x : y; target[at] = (source[place ? at - step : at] + 2 * source[at] + source[place < last ? at + step : at]) / 4; };
  for (let y = 0, at = 0; y < height; y++) for (let x = 0; x < width; x++, at++) pass(from, across, 1, x, y, at, width - 1);
  for (let y = 0, at = 0; y < height; y++) for (let x = 0; x < width; x++, at++) pass(across, out, width, x, y, at, height - 1);
  return out;
}
// How strongly the picture changes at each spot, and in which direction.
function edges({ data, width, height }, calm) {
  const count = width * height;
  let light = new Float32Array(count), blueness = new Float32Array(count), redness = new Float32Array(count);
  for (let at = 0; at < count; at++) {
    const red = data[at * 4], green = data[at * 4 + 1], blue = data[at * 4 + 2], gray = .299 * red + .587 * green + .114 * blue;
    light[at] = gray; blueness[at] = blue - gray; redness[at] = red - gray;
  }
  // Writing is thin and dark, so spreading the light over it and back leaves plain paper.
  if (calm) light = spread(spread(light, width, height, calm, Math.max), width, height, calm, Math.min);
  const channels = [light, blueness, redness].map(channel => blur(calm ? blur(channel, width, height) : channel, width, height));
  const strength = new Float32Array(count), across = new Float32Array(count), down = new Float32Array(count);
  for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
    const at = y * width + x;
    for (const channel of channels) {
      const right = channel[at + 1 - width] + 2 * channel[at + 1] + channel[at + 1 + width] - channel[at - 1 - width] - 2 * channel[at - 1] - channel[at - 1 + width];
      const below = channel[at + width - 1] + 2 * channel[at + width] + channel[at + width + 1] - channel[at - width - 1] - 2 * channel[at - width] - channel[at - width + 1];
      const much = Math.hypot(right, below) / 8;
      if (much > strength[at]) { strength[at] = much; across[at] = right / 8 / much; down[at] = below / 8 / much; }
    }
  }
  return { strength, across, down, light: channels[0], width, height };
}

// The straight lines with the most edge along them, as { angle, far }: x cos(angle) + y sin(angle) = far.
function straightLines({ strength, across, down, width, height }, least) {
  const angles = 180, reach = Math.ceil(Math.hypot(width, height)), votes = new Float32Array(angles * (reach * 2 + 1)), row = reach * 2 + 1;
  const cos = Float32Array.from({ length: angles }, (_, at) => Math.cos(at * Math.PI / 180)), sin = Float32Array.from({ length: angles }, (_, at) => Math.sin(at * Math.PI / 180));
  for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
    const at = y * width + x, much = strength[at];
    if (much < least) continue;
    // Only the middle of a soft edge counts.
    const stepX = Math.round(across[at]), stepY = Math.round(down[at]) * width;
    if (much < strength[at + stepX + stepY] || much < strength[at - stepX - stepY]) continue;
    const facing = Math.round(Math.atan2(down[at], across[at]) * 180 / Math.PI);
    for (let turn = facing - 4; turn <= facing + 4; turn++) {
      const angle = ((turn % angles) + angles) % angles;
      votes[angle * row + Math.round(x * cos[angle] + y * sin[angle]) + reach] += Math.min(much, least * 4) / least;
    }
  }
  const lines = [], enough = Math.min(width, height) * .12;
  while (lines.length < 26) {
    let best = 0, place = 0;
    for (let at = 0; at < votes.length; at++) if (votes[at] > best) { best = votes[at]; place = at; }
    if (best < enough) break;
    const angle = Math.floor(place / row), far = place % row - reach;
    lines.push({ angle: angle * Math.PI / 180, far });
    for (let turn = angle - 5; turn <= angle + 5; turn++) {
      const wrapped = ((turn % angles) + angles) % angles, middle = turn === wrapped ? far : -far;
      for (let near = Math.max(-reach, middle - 5); near <= Math.min(reach, middle + 5); near++) votes[wrapped * row + near + reach] = 0;
    }
  }
  return lines;
}
function crossing(one, two) {
  const under = Math.cos(one.angle) * Math.sin(two.angle) - Math.sin(one.angle) * Math.cos(two.angle);
  if (Math.abs(under) < .2) return null;
  return [(one.far * Math.sin(two.angle) - two.far * Math.sin(one.angle)) / under, (two.far * Math.cos(one.angle) - one.far * Math.cos(two.angle)) / under];
}
const areaOf = points => Math.abs(points.reduce((sum, [x, y], at) => { const [nextX, nextY] = points[(at + 1) % 4]; return sum + x * nextY - nextX * y; }, 0)) / 2;
// Clockwise on the screen, starting from the corner nearest the top left.
export function inOrder(points) {
  const middle = [0, 1].map(axis => points.reduce((sum, point) => sum + point[axis], 0) / 4);
  const around = [...points].sort((a, b) => Math.atan2(a[1] - middle[1], a[0] - middle[0]) - Math.atan2(b[1] - middle[1], b[0] - middle[0]));
  const first = around.reduce((best, point, at) => point[0] + point[1] < around[best][0] + around[best][1] ? at : best, 0);
  return [...around.slice(first), ...around.slice(0, first)];
}
// A page seen from an angle still has four fair corners.
export function sensible(points) {
  for (let at = 0; at < 4; at++) {
    const [before, here, after] = [points[(at + 3) % 4], points[at], points[(at + 1) % 4]], one = [before[0] - here[0], before[1] - here[1]], two = [after[0] - here[0], after[1] - here[1]];
    const cross = two[0] * one[1] - two[1] * one[0], sine = cross / (Math.hypot(...one) * Math.hypot(...two) || 1);
    if (!(sine > .55)) return false;
  }
  return true;
}

// How much of a side has an edge under it, and how often it is lighter inside.
function side(map, from, to, least) {
  const { strength, across, down, light, width, height } = map, long = Math.hypot(to[0] - from[0], to[1] - from[1]), alongX = (to[0] - from[0]) / long, alongY = (to[1] - from[1]) / long;
  // Clockwise corners have the inside on the right of each side, which on a screen is (-y, x).
  const inX = -alongY, inY = alongX, count = 40;
  let found = 0, lighter = 0, seen = 0;
  for (let step = 0; step < count; step++) {
    const x = from[0] + alongX * long * (step + .5) / count, y = from[1] + alongY * long * (step + .5) / count;
    let hit = false;
    for (let off = -2; off <= 2 && !hit; off++) {
      const column = Math.round(x + inX * off), row = Math.round(y + inY * off);
      if (column < 0 || row < 0 || column >= width || row >= height) continue;
      const at = row * width + column;
      hit = strength[at] >= least && Math.abs(across[at] * inX + down[at] * inY) > .93;
    }
    if (hit) found++;
    const inner = [Math.round(x + inX * 5), Math.round(y + inY * 5)], outer = [Math.round(x - inX * 5), Math.round(y - inY * 5)];
    if ([inner, outer].every(([column, row]) => column >= 0 && row >= 0 && column < width && row < height)) { seen++; if (light[inner[1] * width + inner[0]] > light[outer[1] * width + outer[0]] + 2) lighter++; }
  }
  return { found: found / count, lighter: seen ? lighter / seen : .5 };
}

// Returns { corners, sure } or null. Papers partly outside the photo end at the photo's edge.
export function findPaper(picture, { quick = false } = {}) {
  const small = shrink(picture, quick ? 240 : 360), { width, height } = small, map = edges(small, quick ? 2 : 3);
  const sorted = Float32Array.from(map.strength).sort(), least = clamp(sorted[Math.floor(sorted.length * .88)], 2.2, 9);
  const lines = straightLines(map, least), border = [{ angle: 0, far: 1 }, { angle: 0, far: width - 2 }, { angle: Math.PI / 2, far: 1 }, { angle: Math.PI / 2, far: height - 2 }].map(line => ({ ...line, border: true }));
  const all = [...lines, ...border], pairs = [];
  for (let one = 0; one < all.length; one++) for (let two = one + 1; two < all.length; two++) {
    let apart = Math.abs(all[one].angle - all[two].angle);
    apart = Math.min(apart, Math.PI - apart);
    if (apart < .6) pairs.push([all[one], all[two]]);
  }
  const memory = new Map(), whole = width * height, slack = Math.max(width, height) * .04;
  let best = null;
  for (let first = 0; first < pairs.length; first++) for (let second = first + 1; second < pairs.length; second++) {
    const [a, b] = pairs[first], [c, d] = pairs[second];
    if (a === c || a === d || b === c || b === d || [a, b, c, d].filter(line => line.border).length > 2) continue;
    const points = [crossing(a, c), crossing(c, b), crossing(b, d), crossing(d, a)];
    if (points.some(point => !point || point[0] < -slack || point[1] < -slack || point[0] > width + slack || point[1] > height + slack)) continue;
    const area = areaOf(points) / whole;
    if (area < .1) continue;
    const corners = inOrder(points);
    if (!sensible(corners)) continue;
    let sum = 0, weakest = 1, lighter = 0, edgesUsed = 0;
    for (let at = 0; at < 4; at++) {
      const from = corners[at], to = corners[(at + 1) % 4], middle = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2];
      const line = [a, b, c, d].reduce((near, line) => { const off = Math.abs(middle[0] * Math.cos(line.angle) + middle[1] * Math.sin(line.angle) - line.far); return off < near.off ? { line, off } : near; }, { off: Infinity }).line;
      let result;
      if (line.border) { result = { found: .45, lighter: .5 }; edgesUsed++; }
      else {
        const name = [...from, ...to].map(value => Math.round(value)).join();
        result = memory.get(name);
        if (!result) memory.set(name, result = side(map, from, to, least));
      }
      sum += result.found / 4;
      lighter += result.lighter / 4;
      weakest = Math.min(weakest, result.found);
    }
    const score = sum * .55 + weakest * .45 + Math.sqrt(area) * .3 + lighter * .2 - edgesUsed * .03;
    if (!best || score > best.score) best = { score, corners, sum, weakest };
  }
  if (!best || best.sum < .5 || best.weakest < .22) return null;
  const share = best.corners.map(([x, y]) => [clamp(x / width, 0, 1), clamp(y / height, 0, 1)]);
  return { corners: quick ? share : refine(picture, share), sure: best.sum > .68 && best.weakest > .42 };
}

// Moves each side onto the edge in a sharper copy of the photo, then a hair inside it.
function refine(picture, corners) {
  const { data, width, height } = shrink(picture, 1400), reach = Math.round(Math.max(width, height) / 360 * 3);
  const grayAt = (x, y) => {
    const column = clamp(Math.round(x), 0, width - 1), row = clamp(Math.round(y), 0, height - 1), at = (row * width + column) * 4;
    return [data[at], data[at + 1], data[at + 2]];
  };
  const spots = corners.map(([x, y]) => [x * width, y * height]);
  const sides = spots.map((from, at) => {
    const to = spots[(at + 1) % 4], long = Math.hypot(to[0] - from[0], to[1] - from[1]), along = [(to[0] - from[0]) / long, (to[1] - from[1]) / long], inward = [-along[1], along[0]], found = [];
    const atEdge = [from, to].every(([x, y]) => x < 9 || x > width - 9) || [from, to].every(([x, y]) => y < 9 || y > height - 9);
    if (!atEdge) for (let step = 2; step < 58; step++) {
      const x = from[0] + along[0] * long * step / 60, y = from[1] + along[1] * long * step / 60;
      let most = 0, place = 0;
      for (let off = -reach; off <= reach; off++) {
        const change = [0, 0, 0];
        for (const near of [1, 2, 3]) {
          const inner = grayAt(x + inward[0] * (off + near), y + inward[1] * (off + near)), outer = grayAt(x + inward[0] * (off - near), y + inward[1] * (off - near));
          for (let channel = 0; channel < 3; channel++) change[channel] += inner[channel] - outer[channel];
        }
        const much = Math.hypot(...change);
        if (much > most) { most = much; place = off; }
      }
      if (most > 24) found.push([long * step / 60, place]);
    }
    // A straight line through the spots, leaving out the ones that are far off it.
    let slope = 0, start = 0;
    if (found.length >= 12) {
      const middle = values => [...values].sort((a, b) => a - b)[values.length >> 1];
      const slopes = [];
      for (let one = 0; one < found.length; one++) for (let two = one + 8; two < found.length; two++) slopes.push((found[two][1] - found[one][1]) / (found[two][0] - found[one][0]));
      slope = middle(slopes);
      start = middle(found.map(([far, off]) => off - slope * far));
    }
    const inset = atEdge ? 0 : Math.max(width, height) * .0022, shift = start + inset;
    return [[from[0] + inward[0] * shift, from[1] + inward[1] * shift], [to[0] + inward[0] * (shift + slope * long), to[1] + inward[1] * (shift + slope * long)]];
  });
  const meet = ([a, b], [c, d]) => {
    const one = [b[0] - a[0], b[1] - a[1]], two = [d[0] - c[0], d[1] - c[1]], under = one[0] * two[1] - one[1] * two[0], share = ((c[0] - a[0]) * two[1] - (c[1] - a[1]) * two[0]) / under;
    return [a[0] + one[0] * share, a[1] + one[1] * share];
  };
  const exact = spots.map((_, at) => meet(sides[(at + 3) % 4], sides[at]));
  if (!exact.flat().every(Number.isFinite) || !sensible(exact)) return corners;
  return exact.map(([x, y]) => [clamp(x / width, 0, 1), clamp(y / height, 0, 1)]);
}

// ---- Flattening ----

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
// The real width of the paper divided by its height, worked out from how the photo's perspective bends it.
export function shapeOf(points, width, height) {
  const long = Math.max(width, height), lengths = points.map(([x, y], at) => Math.hypot(points[(at + 1) % 4][0] - x, points[(at + 1) % 4][1] - y));
  const plain = (lengths[0] + lengths[2]) / (lengths[1] + lengths[3]);
  const [one, two, four, three] = points.map(([x, y]) => [(x - width / 2) / long, (y - height / 2) / long, 1]);
  const second = dot(cross(one, four), three) / dot(cross(two, four), three), third = dot(cross(one, four), two) / dot(cross(three, four), two);
  const across = two.map((value, at) => value * second - one[at]), down = three.map((value, at) => value * third - one[at]);
  let square = -(across[0] * down[0] + across[1] * down[1]) / (across[2] * down[2]);
  // Most phone cameras see about this wide. It is used when the photo was taken from too straight above to tell.
  if (Math.abs(across[2] * down[2]) < .004 || !(square > .3 && square < 5)) square = .75 ** 2;
  const size = ([x, y, z]) => Math.sqrt((x * x + y * y) / square + z * z), shape = size(across) / size(down);
  return Number.isFinite(shape) && shape > plain / 1.8 && shape < plain * 1.8 ? shape : plain;
}
const PAPERS = [[8.5, 11], [8.27, 11.69], [8.5, 14]];
// Paper is nearly always one of a few shapes, so a close one is taken as exact.
export function settleShape(shape) {
  for (const [short, long] of PAPERS) for (const exact of [short / long, long / short]) if (Math.abs(shape / exact - 1) < .035) return exact;
  return shape;
}
export const sizeFor = shape => {
  for (const [short, long] of PAPERS) { if (Math.abs(shape / (short / long) - 1) < .004) return [short, long]; if (Math.abs(shape / (long / short) - 1) < .004) return [long, short]; }
  return shape > 1 ? [11, 11 / shape] : [11 * shape, 11];
};

// The eight numbers that carry a flat page (0 to 1) onto four points in the photo.
function carry([[x0, y0], [x1, y1], [x2, y2], [x3, y3]]) {
  const sumX = x0 - x1 + x2 - x3, sumY = y0 - y1 + y2 - y3, ax = x1 - x2, ay = y1 - y2, bx = x3 - x2, by = y3 - y2, under = ax * by - bx * ay;
  const g = (sumX * by - bx * sumY) / under, h = (ax * sumY - sumX * ay) / under;
  return [x1 - x0 + g * x1, x3 - x0 + h * x3, x0, y1 - y0 + g * y1, y3 - y0 + h * y3, y0, g, h];
}
export function flatten(picture, corners, turn, longest) {
  const real = corners.map(([x, y]) => [x * picture.width, y * picture.height]);
  const uncut = corners.every((corner, at) => corner.every((value, axis) => Math.abs(value - WHOLE[at][axis]) < .002));
  // A photo used whole keeps its own shape. It may be a screenshot, or already scanned.
  const upright = uncut ? picture.width / picture.height : settleShape(shapeOf(real, picture.width, picture.height));
  const shape = turn % 2 ? 1 / upright : upright, spots = real.map((_, at) => real[(at + 4 - turn) % 4]);
  const long = at => Math.hypot(spots[(at + 1) % 4][0] - spots[at][0], spots[(at + 1) % 4][1] - spots[at][1]);
  let height = Math.max(long(1), long(3), Math.max(long(0), long(2)) / shape), width = height * shape;
  const fit = Math.min(1, longest / Math.max(width, height));
  width = Math.max(1, Math.round(width * fit)); height = Math.max(1, Math.round(height * fit));
  // Reading far fewer spots than the photo has would make letters rough, so it's made smaller first.
  let source = picture;
  if (fit < .7) source = shrink(picture, Math.max(picture.width, picture.height) * Math.min(1, fit * 1.3));
  const { data, width: wide, height: high } = source, scaleX = wide / picture.width, scaleY = high / picture.height;
  const [a, b, c, d, e, f, g, h] = carry(spots.map(([x, y]) => [x * scaleX, y * scaleY])), out = new Uint8ClampedArray(width * height * 4);
  for (let y = 0, to = 0; y < height; y++) {
    const v = (y + .5) / height;
    for (let x = 0; x < width; x++, to += 4) {
      const u = (x + .5) / width, under = g * u + h * v + 1;
      const fromX = clamp((a * u + b * v + c) / under - .5, 0, wide - 1.001), fromY = clamp((d * u + e * v + f) / under - .5, 0, high - 1.001);
      const left = Math.max(0, fromX | 0), top = Math.max(0, fromY | 0), right = fromX - left, below = fromY - top, at = (top * wide + left) * 4;
      const stepX = left < wide - 1 ? 4 : 0, stepY = top < high - 1 ? wide * 4 : 0, one = (1 - right) * (1 - below), two = right * (1 - below), three = (1 - right) * below, four = right * below;
      for (let channel = 0; channel < 3; channel++) out[to + channel] = data[at + channel] * one + data[at + stepX + channel] * two + data[at + stepY + channel] * three + data[at + stepX + stepY + channel] * four + .5;
      out[to + 3] = 255;
    }
  }
  return { data: out, width, height, shape };
}

// ---- Cleaning up ----

// The color of the bare paper all over the page, on a coarse grid. Shadows are part of it, so dividing by it removes them.
function paperLight({ data, width, height }) {
  const cell = Math.max(6, Math.round(Math.max(width, height) / 90)), columns = Math.ceil(width / cell), rows = Math.ceil(height / cell), count = columns * rows, step = cell > 16 ? 2 : 1;
  const colors = new Float32Array(count * 3), light = new Float32Array(count), counts = new Uint32Array(256);
  for (let row = 0; row < rows; row++) for (let column = 0; column < columns; column++) {
    const at = row * columns + column, left = column * cell, top = row * cell, right = Math.min(width, left + cell), bottom = Math.min(height, top + cell);
    counts.fill(0);
    let total = 0;
    for (let y = top; y < bottom; y += step) for (let x = left; x < right; x += step) { const from = (y * width + x) * 4; counts[(data[from] * 77 + data[from + 1] * 151 + data[from + 2] * 28) >> 8]++; total++; }
    // The brighter part of each spot is paper, and the rest is writing.
    let level = 255;
    for (let passed = 0; level > 0; level--) { passed += counts[level]; if (passed >= total * .35) break; }
    let red = 0, green = 0, blue = 0, used = 0;
    for (let y = top; y < bottom; y += step) for (let x = left; x < right; x += step) {
      const from = (y * width + x) * 4;
      if ((data[from] * 77 + data[from + 1] * 151 + data[from + 2] * 28) >> 8 >= level) { red += data[from]; green += data[from + 1]; blue += data[from + 2]; used++; }
    }
    colors.set([red / used, green / used, blue / used], at * 3);
    light[at] = Math.max(1, (red * 77 + green * 151 + blue * 28) / 256 / used);
  }
  // The usual tint of the brightest spots is the paper's.
  const order = [...light.keys()].sort((a, b) => light[b] - light[a]).slice(0, Math.max(1, count >> 2));
  const tint = [0, 1, 2].map(channel => order.map(at => colors[at * 3 + channel] / light[at]).sort((a, b) => a - b)[order.length >> 1]);
  const around = spread(light, columns, rows, 9, Math.max), paper = new Uint8Array(count);
  let good = 0;
  for (let at = 0; at < count; at++) {
    const off = Math.max(...[0, 1, 2].map(channel => Math.abs(colors[at * 3 + channel] / light[at] - tint[channel])));
    if (light[at] > around[at] * .5 && off < .17) { paper[at] = 1; good++; }
  }
  // Mostly a picture, so only the overall light is evened out.
  if (good < count * .2) { const top = light[order[order.length >> 1]]; for (let at = 0; at < count; at++) for (let channel = 0; channel < 3; channel++) colors[at * 3 + channel] = top * tint[channel]; return { colors, columns, rows, cell }; }
  // Pictures and dark boxes take the light of the paper around them.
  let known = paper;
  while (good < count) {
    const next = known.slice();
    good = 0;
    for (let row = 0; row < rows; row++) for (let column = 0; column < columns; column++) {
      const at = row * columns + column;
      if (known[at]) { good++; continue; }
      let used = 0;
      const sum = [0, 0, 0];
      for (let y = Math.max(0, row - 1); y <= Math.min(rows - 1, row + 1); y++) for (let x = Math.max(0, column - 1); x <= Math.min(columns - 1, column + 1); x++) {
        const near = y * columns + x;
        if (known[near]) { used++; for (let channel = 0; channel < 3; channel++) sum[channel] += colors[near * 3 + channel]; }
      }
      if (used) { for (let channel = 0; channel < 3; channel++) colors[at * 3 + channel] = sum[channel] / used; next[at] = 1; good++; }
    }
    known = next;
  }
  for (let channel = 0; channel < 3; channel++) { const smooth = blur(Float32Array.from({ length: count }, (_, at) => colors[at * 3 + channel]), columns, rows); for (let at = 0; at < count; at++) colors[at * 3 + channel] = Math.max(1, smooth[at]); }
  return { colors, columns, rows, cell };
}

export const LOOKS = ["color", "gray", "bw", "photo"];
// Changes the picture in place. Black and white also returns its dots, eight to a byte, for a small PDF.
export function clean(picture, look) {
  if (look === "photo") return picture;
  const { data, width, height } = picture, { colors, columns, rows, cell } = paperLight(picture);
  // Paper becomes plain white and ink a little darker.
  const curve = new Uint8ClampedArray(1024);
  for (let at = 0; at < 1024; at++) curve[at] = 255 * clamp((at / 512 - .07) / (.9 - .07), 0, 1) ** 1.12;
  const gray = look === "color" ? null : new Uint8ClampedArray(width * height), wide = columns * 3;
  for (let y = 0; y < height; y++) {
    const down = clamp((y + .5) / cell - .5, 0, rows - 1), row = Math.min(rows - 1, down | 0), below = down - row, one = row * wide, two = Math.min(rows - 1, row + 1) * wide;
    for (let x = 0; x < width; x++) {
      const across = clamp((x + .5) / cell - .5, 0, columns - 1), column = Math.min(columns - 1, across | 0), beside = across - column, left = column * 3, right = Math.min(columns - 1, column + 1) * 3, at = (y * width + x) * 4;
      let sum = 0;
      for (let channel = 0; channel < 3; channel++) {
        const light = (colors[one + left + channel] * (1 - beside) + colors[one + right + channel] * beside) * (1 - below) + (colors[two + left + channel] * (1 - beside) + colors[two + right + channel] * beside) * below;
        const value = Math.min(1023, data[at + channel] / light * 512 | 0);
        if (gray) sum += value * (channel === 0 ? .299 : channel === 1 ? .587 : .114); else data[at + channel] = curve[value];
      }
      if (gray) gray[y * width + x] = look === "bw" ? sum / 2 : curve[sum | 0];
    }
  }
  if (look === "gray") for (let at = 0; at < gray.length; at++) data[at * 4] = data[at * 4 + 1] = data[at * 4 + 2] = gray[at];
  if (look !== "bw") return picture;
  return { ...picture, bits: inkOnly(picture, gray) };
}
// Compares each dot with the ones around it, so faint pencil and dark headings both come out.
function inkOnly({ data, width, height }, gray) {
  const reach = Math.max(4, Math.round(Math.max(width, height) / 110)), sums = new Float64Array((width + 1) * (height + 1)), row = width + 1, line = Math.ceil(width / 8), bits = new Uint8Array(line * height);
  for (let y = 0; y < height; y++) for (let x = 0, along = 0; x < width; x++) { along += gray[y * width + x]; sums[(y + 1) * row + x + 1] = sums[y * row + x + 1] + along; }
  for (let y = 0; y < height; y++) {
    const top = Math.max(0, y - reach), bottom = Math.min(height, y + reach + 1);
    for (let x = 0; x < width; x++) {
      const left = Math.max(0, x - reach), right = Math.min(width, x + reach + 1), at = y * width + x;
      const mean = (sums[bottom * row + right] - sums[top * row + right] - sums[bottom * row + left] + sums[top * row + left]) / ((bottom - top) * (right - left));
      const white = gray[at] >= Math.max(120, Math.min(212, mean * .87));
      if (white) bits[y * line + (x >> 3)] |= 128 >> (x & 7);
      data[at * 4] = data[at * 4 + 1] = data[at * 4 + 2] = white ? 255 : 0;
    }
  }
  return bits;
}
