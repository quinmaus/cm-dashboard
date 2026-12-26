// Where sounds sit on the tracks, and how they are mixed. Playing and saving use the same mix, so what
// you hear is what you get. Nothing here needs a browser, so it can be tested on its own.
export const RATE = 48000;
// Waveforms and loudness are measured in steps of a hundredth of a second.
export const CELL = 480;
export const LEAST = .05;

// Times are kept on whole samples, so that pieces of a split sound still meet exactly.
export const exact = time => Math.round(time * RATE) / RATE;
export const lengthOf = clip => clip.end - clip.start;
export const endOf = clip => clip.at + lengthOf(clip);
export const total = clips => clips.reduce((most, clip) => Math.max(most, endOf(clip)), 0);
export const clipsOn = (clips, track) => clips.filter(clip => clip.track === track).sort((a, b) => a.at - b.at);
export const clock = (seconds, tenths = true) => {
  const value = tenths ? Math.round(seconds * 10) / 10 : Math.floor(seconds + .001), hours = Math.floor(value / 3600), minutes = Math.floor(value / 60) % 60, rest = value % 60;
  const text = (tenths ? rest.toFixed(1) : String(rest)).padStart(tenths ? 4 : 2, "0");
  return (hours ? hours + ":" + String(minutes).padStart(2, "0") : minutes) + ":" + text;
};
export function readClock(text) {
  const parts = text.trim().replace(",", ".").split(":");
  if (parts.length > 3 || !parts.every((part, at) => at === parts.length - 1 ? /^\d+(\.\d*)?$/.test(part) : /^\d+$/.test(part))) return null;
  return parts.reduce((sum, part) => sum * 60 + Number(part), 0);
}

// ---- Measuring ----

export function measure(sides) {
  const length = sides[0].length, cells = Math.ceil(length / CELL), peaks = new Float32Array(cells), levels = new Float32Array(cells);
  for (let cell = 0; cell < cells; cell++) {
    const last = Math.min(length, (cell + 1) * CELL);
    let peak = 0, sum = 0;
    for (const side of sides) for (let i = cell * CELL; i < last; i++) { const value = side[i]; sum += value * value; if (value > peak) peak = value; else if (-value > peak) peak = -value; }
    peaks[cell] = peak;
    levels[cell] = Math.sqrt(sum / sides.length / (last - cell * CELL));
  }
  return { sides, length, peaks, levels };
}
// The sound a clip plays: as it was, or with its voice cleaned up.
export const soundOf = clip => clip.clean && clip.source.clean || clip.source.sound;
const cellsOf = clip => soundOf(clip).levels.subarray(Math.floor(clip.start * RATE / CELL), Math.ceil(clip.end * RATE / CELL));
const rank = (values, share) => { const sorted = Float32Array.from(values).sort(); return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))] || 0; };

// The volume that makes this clip about as loud as others, going by its louder parts and leaving pauses out.
export function evenVolume(clip) {
  const levels = cellsOf(clip), limit = rank(levels, .95) * .2;
  let sum = 0, count = 0;
  for (const level of levels) if (level > limit) { sum += level * level; count++; }
  return count ? Math.min(4, Math.max(.05, .1 / Math.sqrt(sum / count))) : 1;
}

// ---- Editing ----

// The nearest time to `at` where a sound of this length fits on the track without covering another.
export function free(clips, track, length, at, except) {
  const others = clipsOn(clips, track).filter(clip => clip !== except), fits = time => time >= 0 && others.every(clip => time + length <= clip.at + 1e-6 || time >= endOf(clip) - 1e-6);
  const spots = [Math.max(0, at), ...others.flatMap(clip => [endOf(clip), clip.at - length])].filter(fits);
  return exact(spots.reduce((best, time) => Math.abs(time - at) < Math.abs(best - at) ? time : best));
}
// How far each end of a clip can be dragged: to the end of the sound, or up to the next clip.
export function trimmed(clips, clip, side, time) {
  const row = clipsOn(clips, clip.track), index = row.indexOf(clip);
  if (side === "start") {
    const before = index ? endOf(row[index - 1]) : 0, start = exact(Math.min(clip.end - LEAST, Math.max(0, clip.start - clip.at + before, time)));
    return { start, at: exact(clip.at + start - clip.start) };
  }
  const after = row[index + 1]?.at ?? Infinity;
  return { end: exact(Math.max(clip.start + LEAST, Math.min(clip.source.sound.length / RATE, clip.start + after - clip.at, time))) };
}
export function split(clips, clip, time, id) {
  const cut = exact(clip.start + time - clip.at);
  if (cut < clip.start + LEAST || cut > clip.end - LEAST) return null;
  const second = { ...clip, id, start: cut, at: exact(clip.at + cut - clip.start), fadeIn: 0 };
  Object.assign(clip, { end: cut, fadeOut: 0 });
  clips.push(second);
  return second;
}
// Moves a clip against the one before it, along with everything after it on that track.
export function closeGap(clips, clip) {
  const row = clipsOn(clips, clip.track), index = row.indexOf(clip), by = clip.at - (index ? endOf(row[index - 1]) : 0);
  if (by > 1e-6) for (const later of row.slice(index)) later.at = exact(later.at - by);
  return by > 1e-6 ? by : 0;
}
// The parts of a clip worth keeping when its long silences are taken out, as times in its sound.
export function spoken(clip, longest = .7, around = .2) {
  const levels = cellsOf(clip), loud = rank(levels, .95), quiet = Math.max(1e-4, rank(levels, .1));
  if (loud < .003) return [[clip.start, clip.end]];
  const limit = Math.max(.0015, Math.min(loud * .15, loud / quiet > 4 ? quiet * (loud / quiet) ** .35 : 0)), first = Math.floor(clip.start * RATE / CELL), step = CELL / RATE;
  const kept = [];
  let begin = clip.start, since = null;
  const close = until => {
    if (since !== null && until - since >= longest) {
      const stop = since <= clip.start ? clip.start : since + around, next = until >= clip.end ? clip.end : until - around;
      if (stop - begin > LEAST) kept.push([begin, stop]);
      begin = next;
    }
    since = null;
  };
  // A single loud step, such as a tap, doesn't count as talking.
  levels.forEach((level, at) => {
    const time = Math.max(clip.start, (first + at) * step);
    if (level < limit) since ??= time;
    else if ((levels[at + 1] ?? 0) >= limit || (levels[at + 2] ?? 0) >= limit) close(time);
  });
  close(clip.end);
  if (clip.end - begin > LEAST) kept.push([begin, clip.end]);
  return kept.map(times => times.map(exact));
}
export function cutSilences(clips, clip, newId) {
  const kept = spoken(clip), before = lengthOf(clip), pieces = [];
  if (!kept.length || kept.length === 1 && kept[0][1] - kept[0][0] > before - .01) return null;
  let at = clip.at;
  for (const [index, [start, end]] of kept.entries()) {
    pieces.push({ ...clip, id: index ? newId() : clip.id, start, end, at, fadeIn: index ? 0 : clip.fadeIn, fadeOut: index === kept.length - 1 ? clip.fadeOut : 0 });
    at = exact(at + end - start);
  }
  clips.splice(clips.indexOf(clip), 1, ...pieces);
  return { pieces, removed: before - (at - clip.at) };
}

// ---- Mixing ----

const EDGE = 144; // Three thousandths of a second at each cut, so it doesn't click.
const DUCK = 2400, LOW = .22;
export function plan({ tracks, clips }) {
  const alone = tracks.some(track => track.solo), heard = tracks.filter(track => alone ? track.solo : !track.muted), parts = [];
  for (const track of heard) {
    const row = clipsOn(clips, track.id), meets = (a, b) => a && b && a.source === b.source && Boolean(a.clean) === Boolean(b.clean) && Math.abs(a.end - b.start) < 1e-6 && Math.abs(endOf(a) - b.at) < 1e-6;
    row.forEach((clip, index) => {
      const sound = soundOf(clip), from = Math.round(clip.at * RATE), start = Math.round(clip.start * RATE), count = Math.min(sound.length, Math.round(clip.end * RATE)) - start;
      if (count <= 0) return;
      let fadeIn = Math.max(meets(row[index - 1], clip) ? 0 : EDGE, Math.round((clip.fadeIn || 0) * RATE)), fadeOut = Math.max(meets(clip, row[index + 1]) ? 0 : EDGE, Math.round((clip.fadeOut || 0) * RATE));
      const over = Math.max(1, (fadeIn + fadeOut) / count);
      parts.push({ sound, from, start, count, gain: clip.volume * track.volume, fadeIn: fadeIn / over, fadeOut: fadeOut / over, duck: Boolean(track.duck) });
    });
  }
  const length = Math.round(total(clips) * RATE);
  return { parts, length, duck: parts.some(part => part.duck) && parts.some(part => !part.duck) ? ducking(parts, length) : null };
}
// How much the quieter tracks are turned down at each twentieth of a second: a little before someone talks, until they stop.
function ducking(parts, length) {
  const count = Math.ceil(length / DUCK) + 2, busy = new Uint8Array(count), curve = new Float32Array(count).fill(1);
  for (const { sound, from, start, count: size, gain, duck } of parts) {
    if (duck || !gain) continue;
    for (let at = 0; at < size; at += CELL) if (sound.levels[Math.floor((start + at) / CELL)] * gain > .012) busy[Math.floor((from + at) / DUCK)] = 1;
  }
  for (let at = 0, last = -Infinity; at < count; at++) { if (busy[at]) last = at; if (at - last <= 14) curve[at] = LOW; }
  const down = (1 - LOW) / 6, up = (1 - LOW) / 16;
  for (let at = count - 2; at >= 0; at--) curve[at] = Math.min(curve[at], curve[at + 1] + down);
  for (let at = 1; at < count; at++) curve[at] = Math.min(curve[at], curve[at - 1] + up);
  return curve;
}
export function mix({ parts, duck: curve }, from, count) {
  const sides = [new Float32Array(count), new Float32Array(count)];
  for (const { sound, from: first, start, count: size, gain, fadeIn, fadeOut, duck } of parts) {
    const begin = Math.max(from, first), end = Math.min(from + count, first + size);
    if (begin >= end || !gain) continue;
    const left = sound.sides[0], right = sound.sides[1] || left, lower = duck && curve;
    for (let at = begin; at < end; at++) {
      const spot = at - first, after = size - 1 - spot;
      let volume = gain;
      if (spot < fadeIn) volume *= Math.sin(spot / fadeIn * Math.PI / 2) ** 2;
      if (after < fadeOut) volume *= Math.sin(after / fadeOut * Math.PI / 2) ** 2;
      if (lower) { const place = at / DUCK, whole = Math.floor(place), next = curve[whole + 1] ?? 1; volume *= curve[whole] + (next - curve[whole]) * (place - whole); }
      sides[0][at - from] += left[start + spot] * volume;
      sides[1][at - from] += right[start + spot] * volume;
    }
  }
  return sides;
}

// The finished sound, read from start to end. Where tracks add up to more than a file can hold, it is
// turned down just before the loud moment and comes back over about a quarter of a second.
export const BLOCK = 256;
const TOP = .97;
export class Master {
  constructor(made, from = 0) { this.made = made; this.at = from; this.edge = null; }
  // `blocks` steps of 256 samples.
  read(blocks) {
    const count = blocks * BLOCK, longer = mix(this.made, this.at, count + BLOCK), needed = new Float32Array(blocks + 1);
    for (let block = 0; block <= blocks; block++) {
      let peak = 0;
      for (const side of longer) for (let i = block * BLOCK; i < (block + 1) * BLOCK; i++) peak = Math.max(peak, Math.abs(side[i]));
      needed[block] = peak > TOP ? TOP / peak : 1;
    }
    this.edge ??= needed[0];
    for (let block = 0; block < blocks; block++) {
      const next = Math.min(needed[block], needed[block + 1], this.edge + .015);
      if (this.edge < 1 || next < 1) for (const side of longer) for (let i = 0; i < BLOCK; i++) side[block * BLOCK + i] *= this.edge + (next - this.edge) * i / BLOCK;
      this.edge = next;
    }
    this.at += count;
    return longer.map(side => side.subarray(0, count));
  }
}
export function shorts(sides) {
  const count = sides[0].length, data = new Int16Array(count * sides.length);
  sides.forEach((side, at) => { for (let i = 0; i < count; i++) data[i * sides.length + at] = Math.round(Math.max(-1, Math.min(1, side[i])) * 32767); });
  return data;
}
export function wavHeader(bytes, channels, rate = RATE) {
  const view = new DataView(new ArrayBuffer(44)), word = (at, text) => [...text].forEach((letter, i) => view.setUint8(at + i, letter.charCodeAt(0)));
  word(0, "RIFF"); view.setUint32(4, 36 + bytes, true); word(8, "WAVEfmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, channels, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate * channels * 2, true); view.setUint16(32, channels * 2, true); view.setUint16(34, 16, true); word(36, "data"); view.setUint32(40, bytes, true);
  return view.buffer;
}
