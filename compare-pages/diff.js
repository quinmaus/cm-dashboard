// Works out what changed between two lists of paragraphs. No page or library is needed, so it can be tested on its own.
//
// A paragraph is { kind, level, label, runs: [{ t, f, pic }] }, where t is text, f its formatting and pic names a picture.
// compare() gives rows: { type, a: [paragraph numbers], b: [...], ops, partner }. An op is { op, a, b } for one token, where
// op is "same", "del", "add", or "quietA" and "quietB" for something only one side has that the person chose to ignore.

const WORD = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]\p{M}*|\p{N}+(?:[.,:]\p{N}+)+|[\p{L}\p{N}\p{M}_]+(?:['’][\p{L}\p{M}]+)*/u;
const PIECE = new RegExp("(\\s*)(?:(" + WORD.source + ")|(\\S[\\p{M}\\p{Emoji_Modifier}\\ufe0f]*(?:\\u200d\\S[\\p{M}\\p{Emoji_Modifier}\\ufe0f]*)*)|$)", "gu");
const INVISIBLE = /[\u00ad\u200b\u2060\ufeff]/g;
export const BREAK = "¶";

// The same letters typed another way count as the same: curly quotes, joined letters like ﬁ, and special spaces.
const plain = text => text.normalize("NFKC").replace(INVISIBLE, "").replace(/[‘’‚‛′]/g, "'").replace(/[“”„‟″]/g, '"');

// Splits a paragraph into words and marks. Each remembers the space before it.
function tokens(paragraph) {
  const all = [];
  let text = "", at = 0;
  const marks = [];
  for (const run of paragraph.runs) {
    marks.push({ from: text.length, run });
    text += run.pic ? "\ufffc" : run.t;
  }
  const runAt = place => { while (marks[at + 1]?.from <= place) at++; return marks[at].run; };
  for (const found of text.matchAll(PIECE)) {
    const [whole, space, word, mark] = found;
    if (!whole) continue;
    const body = word ?? mark ?? "", start = found.index + space.length, run = runAt(Math.min(start, text.length - 1));
    if (body.startsWith("\ufffc") && run.pic) { all.push({ s: space, t: "", pic: run.pic, url: run.url, f: "" }); continue; }
    // A word can change formatting half way. Its pieces keep their own look.
    const parts = [{ t: "", f: run.f || "" }];
    for (let place = start; place < start + body.length; place++) {
      const f = runAt(place).f || "";
      if (parts.at(-1).f !== f) parts.push({ t: "", f });
      parts.at(-1).t += text[place];
    }
    all.push({ s: space, t: body, f: parts.map(part => part.f + ":" + part.t.length).join(), parts, word: word !== undefined });
  }
  return all;
}

function keyFor(token, options) {
  if (token.break) return options.breaks ? "" : BREAK;
  if (token.pic) return "\ufffc" + token.pic;
  let key = plain(token.t);
  if (options.punctuation && !token.word && !/[\p{S}\p{N}]/u.test(key)) return "";
  if (options.capitals) key = key.toLowerCase();
  return options.spaces || !token.t ? key : token.s.replace(/\u00a0/g, " ") + key;
}

// ---- Finding what two lists have in common ----

// Calls same(i, j) for each matching pair, in order. Lists hold numbers.
function match(a, b, same) {
  const jobs = [[0, a.length, 0, b.length]], pairs = [];
  while (jobs.length) {
    let [a0, a1, b0, b1] = jobs.pop();
    while (a0 < a1 && b0 < b1 && a[a0] === b[b0]) pairs.push([a0++, b0++]);
    while (a0 < a1 && b0 < b1 && a[a1 - 1] === b[b1 - 1]) pairs.push([--a1, --b1]);
    if (a0 === a1 || b0 === b1) continue;
    // Things only one side has can't match, and leaving them out makes the rest quick.
    const inA = new Set(a.slice(a0, a1)), inB = new Set(b.slice(b0, b1)), left = [], right = [];
    for (let i = a0; i < a1; i++) if (inB.has(a[i])) left.push(i);
    for (let j = b0; j < b1; j++) if (inA.has(b[j])) right.push(j);
    if (!left.length || !right.length) continue;
    const found = shortest(left.map(i => a[i]), right.map(j => b[j]));
    if (found) { for (const [i, j] of found) pairs.push([left[i], right[j]]); continue; }
    // Too different for the exact way. Line up the things that appear once on each side, then look between them.
    const anchors = once(a, b, left, right);
    if (!anchors.length) continue;
    let [i0, j0] = [a0, b0];
    for (const [i, j] of [...anchors, [a1, b1]]) { jobs.push([i0, i, j0, j]); if (i < a1) pairs.push([i, j]); [i0, j0] = [i + 1, j + 1]; }
  }
  pairs.sort((one, two) => one[0] - two[0]).forEach(([i, j]) => same(i, j));
}

// Myers' shortest edit. Gives up, with null, when the lists have too little in common.
function shortest(a, b, most = 1500) {
  const n = a.length, m = b.length, middle = most + 1, far = new Int32Array(2 * most + 3), trail = [];
  for (let d = 0; d <= Math.min(n + m, most); d++) {
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && far[middle + k - 1] < far[middle + k + 1]) ? far[middle + k + 1] : far[middle + k - 1] + 1;
      while (x < n && x - k < m && a[x] === b[x - k]) x++;
      far[middle + k] = x;
      if (x >= n && x - k >= m) {
        trail.push(far.slice(middle - d, middle + d + 1));
        return walk(trail, n, m);
      }
    }
    trail.push(far.slice(middle - d, middle + d + 1));
  }
  return null;
}
function walk(trail, x, y) {
  const pairs = [];
  for (let d = trail.length - 1; d > 0; d--) {
    const before = trail[d - 1], at = k => before[k + d - 1] ?? -1, k = x - y;
    const last = k === -d || (k !== d && at(k - 1) < at(k + 1)) ? k + 1 : k - 1, x0 = at(last), y0 = x0 - last;
    const start = last === k + 1 ? x0 : x0 + 1;
    while (x > start) pairs.push([--x, --y]);
    [x, y] = [x0, y0];
  }
  while (x > 0 && y > 0) pairs.push([--x, --y]);
  return pairs;
}
// The longest run of pairs, in order on both sides, of things that appear exactly once in each.
function once(a, b, left, right) {
  const count = (list, spots) => { const seen = new Map(); for (const i of spots) seen.set(list[i], seen.has(list[i]) ? -1 : i); return seen; };
  const inA = count(a, left), inB = count(b, right), piles = [], back = new Map();
  for (const i of left) {
    const j = inB.get(a[i]);
    if (inA.get(a[i]) !== i || j === undefined || j < 0) continue;
    let low = 0, high = piles.length;
    while (low < high) { const mid = (low + high) >> 1; if (piles[mid][1] < j) low = mid + 1; else high = mid; }
    const pair = [i, j];
    back.set(pair, piles[low - 1]);
    piles[low] = pair;
  }
  const chain = [];
  for (let pair = piles.at(-1); pair; pair = back.get(pair)) chain.unshift(pair);
  return chain;
}

// ---- Words inside a paragraph ----

function join(paragraphs, list) {
  return list.flatMap((number, at) => at ? [{ s: "", t: "", break: true, f: "" }, ...paragraphs[number].tokens] : paragraphs[number].tokens);
}
function words(left, right, options) {
  const ids = new Map(), number = key => { if (!ids.has(key)) ids.set(key, ids.size); return ids.get(key); };
  const keep = side => side.flatMap((token, at) => { const key = keyFor(token, options); return key ? [{ at, id: number(key), size: Math.max(1, token.t.length) }] : []; });
  const a = keep(left), b = keep(right), steps = [];
  let i = 0, j = 0;
  const until = (x, y) => { while (i < x) steps.push({ op: "del", i: i++ }); while (j < y) steps.push({ op: "add", j: j++ }); };
  match(a.map(one => one.id), b.map(one => one.id), (x, y) => { until(x, y); steps.push({ op: "same", i: i++, j: j++ }); });
  until(a.length, b.length);
  settle(steps, a, b, left, right);
  // Put back what was ignored, next to its neighbors.
  const ops = [];
  let x = 0, y = 0;
  for (const step of [...steps, { op: "end" }]) {
    const nextA = step.i === undefined ? null : a[step.i].at, nextB = step.j === undefined ? null : b[step.j].at;
    const endA = step.op === "end" ? left.length : nextA ?? x, endB = step.op === "end" ? right.length : nextB ?? y;
    while (x < endA) ops.push({ op: "quietA", a: x++ });
    while (y < endB) ops.push({ op: "quietB", b: y++ });
    if (step.op === "end") break;
    const op = { op: step.op };
    if (nextA !== null) { op.a = nextA; x++; }
    if (nextB !== null) { op.b = nextB; y++; }
    ops.push(op);
  }
  return ops;
}

// Makes the changes read the way a person would mark them.
function settle(steps, a, b, left, right) {
  // A short word that happens to match between two bigger changes is part of the change.
  const groups = [];
  for (const step of steps) {
    const same = step.op === "same";
    if (groups.at(-1)?.same !== same) groups.push({ same, steps: [], del: 0, add: 0 });
    const group = groups.at(-1);
    group.steps.push(step);
    if (step.i !== undefined) group.del += a[step.i].size;
    if (step.j !== undefined) group.add += b[step.j].size;
  }
  const out = [];
  for (let at = 0; at < groups.length; at++) {
    const group = groups[at], before = out.at(-1), after = groups[at + 1];
    const swallow = group.same && before && after && !group.steps.some(step => left[a[step.i].at].break) &&
      group.del * 2 < Math.min(Math.max(before.del, before.add), Math.max(after.del, after.add)) &&
      Math.min(before.del, before.add) > 0 && Math.min(after.del, after.add) > 0;
    if (!swallow) { if (before && !before.same && !group.same) merge(before, group); else out.push(group); continue; }
    merge(before, { steps: group.steps.flatMap(({ i, j }) => [{ op: "del", i }, { op: "add", j }]), del: group.del, add: group.add });
  }
  function merge(into, group) { into.steps.push(...group.steps); into.del += group.del; into.add += group.add; }
  // Within a change, everything removed comes before everything added.
  for (const group of out) if (!group.same) group.steps = [...group.steps.filter(step => step.op === "del"), ...group.steps.filter(step => step.op === "add")];
  steps.length = 0;
  for (const group of out) steps.push(...group.steps);
  slide(steps, "del", "i", a, left);
  slide(steps, "add", "j", b, right);
}
// "One. [New. ]Two." and "One[. New]. Two." mean the same. Pick the one that starts and ends with a sentence or a phrase.
function slide(steps, op, side, list, tokens) {
  const end = step => { if (step[side] === undefined) return 0; const token = tokens[list[step[side]].at]; return token.break || /[.!?。]$/.test(token.t) ? 3 : /[,;:)]$/.test(token.t) ? 1 : 0; };
  for (let from = 0; from < steps.length; from++) {
    if (steps[from].op !== op) continue;
    let to = from;
    while (steps[to + 1]?.op === op) to++;
    if (steps[from - 1]?.op !== "same" && from || steps[to + 1] && steps[to + 1].op !== "same") { from = to; continue; }
    const ids = at => list[steps[at][side]].id;
    let best = 0, score = -1;
    const rate = shift => {
      const before = from + shift - 1, last = to + shift;
      return (before < 0 ? 3 : end(steps[before])) + (last === steps.length - 1 ? 3 : end(steps[last]));
    };
    let low = 0, high = 0;
    while (from + low > 0 && steps[from + low - 1].op === "same" && ids(from + low - 1) === ids(to + low)) low--;
    while (steps[to + high + 1]?.op === "same" && ids(from + high) === ids(to + high + 1)) high++;
    for (let shift = low; shift <= high; shift++) { const mine = rate(shift); if (mine > score || (mine === score && Math.abs(shift) < Math.abs(best))) [best, score] = [shift, mine]; }
    // Sliding renames which steps are the change. The words on each side stay in order.
    const other = side === "i" ? "j" : "i";
    for (; best < 0; best++) { from--; swap(from, to--, true); }
    for (; best > 0; best--) { swap(from++, ++to, false); }
    function swap(first, last, earlier) {
      const [gives, takes] = earlier ? [first, last] : [last, first];
      steps[takes].op = "same"; steps[takes][other] = steps[gives][other];
      steps[gives].op = op; delete steps[gives][other];
    }
    from = to;
  }
}

// ---- Whole documents ----

const alike = (one, two) => {
  if (!one.count || !two.count) return 0;
  const [small, large] = one.bag.size < two.bag.size ? [one, two] : [two, one];
  let shared = 0;
  for (const [key, count] of small.bag) shared += Math.min(count, large.bag.get(key) || 0);
  return 2 * shared / (one.count + two.count);
};
function measure(list, options) {
  const bag = new Map();
  let count = 0;
  for (const token of list) {
    const key = keyFor(token, { ...options, capitals: true, spaces: true, breaks: true });
    if (!key) continue;
    // Words say more about a paragraph than its commas do.
    const weight = token.word || token.pic ? 4 : 1;
    bag.set(key, (bag.get(key) || 0) + weight);
    count += weight;
  }
  return { bag, count };
}

// Lines up paragraphs that aren't exactly the same but are mostly alike.
function pairUp(A, B, a0, a1, b0, b1) {
  const n = a1 - a0, m = b1 - b0, pairs = [];
  if (!n || !m) return pairs;
  // Very long stretches only look near the matching spot.
  const band = n * m > 400000 ? Math.max(40, Math.ceil(200000 / n)) : m, near = i => [Math.max(1, Math.round(i * m / n) - band), Math.min(m, Math.round(i * m / n) + band)];
  const best = Array.from({ length: n + 1 }, () => new Float32Array(m + 1)), took = Array.from({ length: n + 1 }, () => new Uint8Array(m + 1));
  for (let i = 1; i <= n; i++) {
    const [low, high] = near(i);
    for (let j = 1; j <= m; j++) {
      best[i][j] = Math.max(best[i - 1][j], best[i][j - 1]);
      if (j < low || j > high) continue;
      const score = alike(A[a0 + i - 1], B[b0 + j - 1]);
      if (score >= .4 && best[i - 1][j - 1] + score > best[i][j]) { best[i][j] = best[i - 1][j - 1] + score; took[i][j] = 1; }
    }
  }
  for (let i = n, j = m; i && j;) {
    if (took[i][j]) pairs.unshift([a0 + --i, b0 + --j]);
    else if (best[i - 1][j] >= best[i][j - 1]) i--; else j--;
  }
  return pairs;
}

const lookOf = paragraph => [paragraph.kind, paragraph.kind === "li" ? paragraph.level || 0 : ""].join();
const wordCount = list => list.reduce((sum, token) => sum + (token.word ? 1 : 0), 0);

// options: capitals, punctuation, spaces and breaks are ignored when true. formatting is checked when true.
export function compare(before, after, options = {}) {
  const read = paragraphs => paragraphs.map(paragraph => {
    const list = tokens(paragraph);
    return { ...paragraph, tokens: list, key: list.map(token => keyFor(token, options)).filter(Boolean).join("\u0001"), ...measure(list, options) };
  });
  const A = read(before), B = read(after), ids = new Map(), number = key => { if (!ids.has(key)) ids.set(key, ids.size); return ids.get(key); };
  const rows = [], exact = [];
  match(A.map(one => number(one.key)), B.map(one => number(one.key)), (i, j) => exact.push([i, j]));

  // Between the paragraphs that are the same, pair up the ones that are alike. The rest were added or removed.
  let i = 0, j = 0;
  const alone = (x, y) => { while (i < x) rows.push({ type: "del", a: [i++], b: [] }); while (j < y) rows.push({ type: "add", a: [], b: [j++] }); };
  for (const [x, y] of [...exact, [A.length, B.length]]) {
    for (const [p, q] of pairUp(A, B, i, x, j, y)) { alone(p, q); rows.push({ type: "change", a: [i++], b: [j++] }); }
    alone(x, y);
    if (x < A.length) rows.push({ type: "same", a: [i++], b: [j++] });
  }
  gather(rows, A, B, options);
  moved(rows, A, B);

  const total = { change: 0, add: 0, del: 0, move: 0, format: 0, wordsAdded: 0, wordsRemoved: 0 };
  for (const row of rows) {
    const left = row.left = join(A, row.a), right = row.right = join(B, row.b);
    if (row.type === "del" || row.type === "moveOut") row.ops = left.map((_, at) => ({ op: "del", a: at }));
    else if (row.type === "add" || row.type === "moveIn") row.ops = right.map((_, at) => ({ op: "add", b: at }));
    else {
      row.ops = words(left, right, options);
      if (row.ops.some(step => step.op === "del" || step.op === "add")) row.type = "change";
      else {
        row.type = "same";
        if (options.formatting) {
          for (const step of row.ops) if (step.op === "same" && left[step.a].t === right[step.b].t && left[step.a].f !== right[step.b].f) step.look = true;
          row.look = lookOf(A[row.a[0]]) !== lookOf(B[row.b[0]]);
          if (row.look || row.ops.some(step => step.look)) row.type = "format";
        }
      }
    }
    if (row.type === "moveOut") { total.move++; continue; }
    if (row.type in total) total[row.type]++;
    if (row.type !== "moveIn") {
      total.wordsRemoved += wordCount(row.ops.filter(step => step.op === "del").map(step => left[step.a]));
      total.wordsAdded += wordCount(row.ops.filter(step => step.op === "add").map(step => right[step.b]));
    }
  }
  return { rows, total, words: [wordCount(A.flatMap(one => one.tokens)), wordCount(B.flatMap(one => one.tokens))] };
}

// A paragraph that was split in two, or two that were joined, belong in one row.
function gather(rows, A, B, options) {
  for (let at = 0; at < rows.length; at++) {
    if (rows[at].type !== "change") continue;
    for (let again = true; again;) {
      again = false;
      const row = rows[at], size = list => list.reduce((sum, one) => sum + one.count, 0);
      const now = alike(measure(join(A, row.a), options), measure(join(B, row.b), options)), all = size(row.a.map(at => A[at])) + size(row.b.map(at => B[at]));
      // The next or earlier paragraph on one side, looking past the other side's own.
      for (const [step, side] of [[1, "add"], [1, "del"], [-1, "add"], [-1, "del"]]) {
        let next = at + step;
        while (rows[next] && ["add", "del"].includes(rows[next].type) && rows[next].type !== side) next += step;
        const extra = rows[next];
        if (extra?.type !== side) continue;
        const a = side === "del" ? (step > 0 ? [...row.a, ...extra.a] : [...extra.a, ...row.a]) : row.a;
        const b = side === "add" ? (step > 0 ? [...row.b, ...extra.b] : [...extra.b, ...row.b]) : row.b;
        // Most of its words have to be ones this row was missing.
        const added = size([...extra.a.map(at => A[at]), ...extra.b.map(at => B[at])]), best = (now * all + 2 * added) / (all + added);
        if (!added || alike(measure(join(A, a), options), measure(join(B, b), options)) < now + .6 * (best - now)) continue;
        Object.assign(row, { a, b });
        rows.splice(next, 1);
        if (next < at) at--;
        again = true;
        break;
      }
    }
  }
}

// The same paragraph removed in one place and added in another was moved.
function moved(rows, A, B) {
  const gone = new Map();
  for (const row of rows) if (row.type === "del" && A[row.a[0]].count >= 12) { const { key } = A[row.a[0]]; gone.set(key, [...(gone.get(key) || []), row]); }
  for (const row of rows) {
    const from = row.type === "add" && gone.get(B[row.b[0]].key)?.shift();
    if (!from) continue;
    Object.assign(from, { type: "moveOut", partner: row });
    Object.assign(row, { type: "moveIn", partner: from });
  }
}
