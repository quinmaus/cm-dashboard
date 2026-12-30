// What a beat is, and how it is turned into sound. Playing and saving use the same Engine, so what you
// hear is what you get. Nothing here needs a browser, so it can be tested on its own.
import { RATE, DRUMS, INSTRUMENTS, hit, note } from "./sounds.js";
export { RATE };
export const BLOCK = 256;
export const BAR = 16; // Steps in a bar. Four of them make a beat.
export const MOST = { rows: 16, patterns: 8, song: 64, times: 16, samples: 6, seconds: 6 };
export const TEMPO = [60, 200];

// ---- Notes ----

export const KEYS = ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"];
export const SCALES = {
  major: { name: "Major (bright)", steps: [0, 2, 4, 5, 7, 9, 11] },
  minor: { name: "Minor (moody)", steps: [0, 2, 3, 5, 7, 8, 10] },
  majorfive: { name: "Major, 5 notes (easy)", steps: [0, 2, 4, 7, 9], chords: "major" },
  minorfive: { name: "Minor, 5 notes (easy)", steps: [0, 3, 5, 7, 10], chords: "minor" },
  blues: { name: "Blues", steps: [0, 3, 5, 6, 7, 10], chords: "minor" },
  dorian: { name: "Dorian (smooth)", steps: [0, 2, 3, 5, 7, 9, 10] },
  harmonic: { name: "Harmonic minor (dramatic)", steps: [0, 2, 3, 5, 7, 8, 11] },
  all: { name: "Every note", steps: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], chords: "major" }
};
// Two octaves and the note on top.
export const heights = scale => SCALES[scale].steps.length * 2 + 1;
export const semitone = (scale, degree) => { const { steps } = SCALES[scale]; return Math.floor(degree / steps.length) * 12 + steps[degree % steps.length]; };
// Keys above F♯ go down instead of up, so that no key sounds much higher than the others.
const lowest = (beat, row) => INSTRUMENTS[row.sound].low + (beat.key > 6 ? beat.key - 12 : beat.key);
export const midi = (beat, row, degree) => lowest(beat, row) + semitone(beat.scale, degree);
export const noteName = number => KEYS[number % 12] + (Math.floor(number / 12) - 1);
export function chord(beat, row, degree) {
  const root = midi(beat, row, degree);
  if (!row.chords) return [root];
  const { steps } = SCALES[SCALES[beat.scale].chords || beat.scale], from = semitone(beat.scale, degree) % 12, place = steps.indexOf(from);
  if (place < 0) return [root, root + 3, root + 7];
  return [0, 2, 4].map(up => root - from + steps[(place + up) % 7] + (place + up >= 7 ? 12 : 0));
}
// Keeps a tune as close as it can be when the scale changes.
export function rescale(beat, scale) {
  const near = semi => { let best = 0; for (let at = 0; at < heights(scale); at++) if (Math.abs(semitone(scale, at) - semi) < Math.abs(semitone(scale, best) - semi)) best = at; return best; };
  for (const pattern of beat.patterns) for (const id of Object.keys(pattern.notes)) {
    const list = [];
    for (const one of pattern.notes[id]) { const moved = { ...one, degree: near(semitone(beat.scale, one.degree)) }; if (!list.some(other => other.at === moved.at && other.degree === moved.degree)) list.push(moved); }
    pattern.notes[id] = list;
  }
  beat.scale = scale;
}

// ---- Beats ----

export const kindOf = row => row.sample ? "own" : INSTRUMENTS[row.sound] ? "notes" : "drum";
export const stepsOf = pattern => pattern.bars * BAR;
export const hitsOf = (pattern, row) => (pattern.hits[row.id] || "").padEnd(stepsOf(pattern), ".");
// How hard a sound is played.
export const LEVELS = { "-": .45, x: .8, X: 1.15 };
export const stepLength = beat => RATE * 15 / beat.tempo;
export const patternLength = (beat, pattern) => Math.round(stepsOf(pattern) * stepLength(beat));
export const songLength = beat => beat.song.reduce((sum, { pattern, times }) => sum + times * patternLength(beat, beat.patterns.find(({ id }) => id === pattern)), 0);
export const newRow = (id, sound, more) => ({ id, name: (DRUMS[sound] || INSTRUMENTS[sound]).name, sound, volume: .8, pan: DRUMS[sound]?.pan || 0, room: INSTRUMENTS[sound] ? .15 : .05, echo: 0, muted: false, solo: false, chords: false, ...more });
export const newPattern = (id, name, bars = 1) => ({ id, name, bars, hits: {}, notes: {} });
export const freeName = beat => "ABCDEFGH".split("").find(name => !beat.patterns.some(pattern => pattern.name === name)) || "Loop";

// Reads a beat from a file. Anything that isn't as it should be is put right or left out.
export function read(data) {
  const bad = () => new Error("This isn’t a Beat maker file, or it’s damaged.");
  if (data?.kind !== "cm-beat" || !Array.isArray(data.rows) || !Array.isArray(data.patterns) || !data.patterns.length) throw bad();
  const number = (value, low, high, usual) => Number.isFinite(value) ? Math.min(high, Math.max(low, value)) : usual, whole = (...all) => Math.round(number(...all));
  const text = (value, most, usual) => typeof value === "string" && value.trim() ? value.trim().slice(0, most) : usual, has = (table, value) => typeof value === "string" && Object.hasOwn(table, value);
  const id = value => typeof value === "string" && /^[\w-]{1,40}$/.test(value) && !["__proto__", "constructor", "prototype"].includes(value), once = list => { const seen = new Set(); return list.filter(one => id(one?.id) && !seen.has(one.id) && seen.add(one.id)); };
  const samples = {};
  for (const [key, one] of Object.entries(data.samples || {}).slice(0, MOST.samples)) if (id(key) && typeof one?.data === "string" && one.data.length < MOST.seconds * RATE * 2.8 && /^[A-Za-z0-9+/]+=*$/.test(one.data)) samples[key] = { name: text(one.name, 60, "Sound"), data: one.data };
  const rows = once(data.rows.filter(row => row?.sample ? id(row.sample) && Object.hasOwn(samples, row.sample) : has(DRUMS, row?.sound) || has(INSTRUMENTS, row?.sound))).slice(0, MOST.rows).map(row => ({
    id: row.id, name: text(row.name, 40, "Sound"), ...(row.sample ? { sample: row.sample } : { sound: row.sound }), volume: number(row.volume, 0, 1.5, .8), pan: number(row.pan, -1, 1, 0),
    room: number(row.room, 0, 1, 0), echo: number(row.echo, 0, 1, 0), muted: row.muted === true, solo: row.solo === true, chords: row.chords === true }));
  const scale = has(SCALES, data.scale) ? data.scale : "minor";
  const patterns = once(data.patterns).slice(0, MOST.patterns).map((pattern, at) => {
    const kept = { ...newPattern(pattern.id, text(pattern.name, 20, "ABCDEFGH"[at])), bars: [1, 2, 4].includes(pattern.bars) ? pattern.bars : 1 }, steps = stepsOf(kept);
    for (const row of rows) {
      if (kindOf(row) === "notes") {
        const list = [];
        for (const one of Array.isArray(pattern.notes?.[row.id]) ? pattern.notes[row.id].slice(0, 600) : []) {
          const { at, degree } = one || {}, inside = (value, count) => Number.isInteger(value) && value >= 0 && value < count;
          if (!inside(at, steps) || !inside(degree, heights(scale)) || list.some(other => other.at === at && other.degree === degree)) continue;
          list.push({ at, degree, length: whole(one.length, 1, steps - at, 1), level: has(LEVELS, one.level) ? one.level : "x" });
        }
        if (list.length) kept.notes[row.id] = list;
      } else if (typeof pattern.hits?.[row.id] === "string") kept.hits[row.id] = pattern.hits[row.id].slice(0, steps).replace(/[^.\-xX]/g, ".").padEnd(steps, ".");
    }
    return kept;
  });
  if (!patterns.length) throw bad();
  const song = (Array.isArray(data.song) ? data.song : []).filter(part => patterns.some(({ id }) => id === part?.pattern)).slice(0, MOST.song).map(({ pattern, times }) => ({ pattern, times: whole(times, 1, MOST.times, 1) }));
  return { kind: "cm-beat", version: 1, title: text(data.title, 100, "My beat"), tempo: whole(data.tempo, ...TEMPO, 100), swing: number(data.swing, 0, .5, 0), volume: number(data.volume, 0, 1.2, .8), key: whole(data.key, 0, 11, 0), scale, rows, patterns, song, samples };
}

// ---- A person's own sounds ----

export function packSample(data) {
  const bytes = new Uint8Array(data.length * 2), view = new DataView(bytes.buffer);
  data.forEach((value, i) => view.setInt16(i * 2, Math.round(Math.max(-1, Math.min(1, value)) * 32767), true));
  let text = "";
  for (let at = 0; at < bytes.length; at += 32768) text += String.fromCharCode(...bytes.subarray(at, at + 32768));
  return btoa(text);
}
const opened = new Map();
export function sampleSound(samples, id) {
  const { data } = samples[id];
  if (opened.get(id)?.data !== data) {
    const text = atob(data), sound = new Float32Array(text.length >> 1);
    for (let i = 0; i < sound.length; i++) sound[i] = ((text.charCodeAt(2 * i) | text.charCodeAt(2 * i + 1) << 8) << 16 >> 16) / 32768;
    opened.set(id, { data, sound });
  }
  return opened.get(id).sound;
}
// Leaves out quiet at the start, so that the sound lands on the step, and evens out how loud it is.
export function tidySample(data) {
  let peak = 0;
  for (const value of data) peak = Math.max(peak, Math.abs(value));
  if (peak < .001) return null;
  let first = data.findIndex(value => Math.abs(value) > peak * .04);
  first = Math.max(0, first - 48);
  const kept = data.slice(first, first + MOST.seconds * RATE), fade = Math.min(kept.length, Math.round(RATE * .01));
  for (let i = 0; i < kept.length; i++) kept[i] *= .8 / peak * Math.min(1, (kept.length - 1 - i) / fade);
  return kept;
}

// ---- Turning it into sound ----

const COMBS = [1557, 1617, 1491, 1422, 1277, 1356], PASSES = [225, 556];
class Room {
  constructor(wider) { this.combs = COMBS.map(length => ({ line: new Float32Array(length + wider), at: 0, soft: 0 })); this.passes = PASSES.map(length => ({ line: new Float32Array(length + wider), at: 0 })); }
  next(value) {
    let out = 0;
    for (const comb of this.combs) { const back = comb.line[comb.at]; comb.soft = back * .7 + comb.soft * .3; comb.line[comb.at] = value + comb.soft * .8; if (++comb.at === comb.line.length) comb.at = 0; out += back; }
    for (const pass of this.passes) { const back = pass.line[pass.at]; pass.line[pass.at] = out + back * .5; out = back - out; if (++pass.at === pass.line.length) pass.at = 0; }
    return out * .11;
  }
}
// Loud moments are rounded off gently instead of being cut off.
const soften = value => { const loud = Math.abs(value); return loud <= .7 ? value : Math.sign(value) * (.7 + .3 * Math.tanh((loud - .7) / .3)); };
const LINE = RATE * 2;

// Makes the beat piece by piece. It looks at the beat again for every step, so changes are heard while it plays.
// `pattern` plays one loop without end. Without it, the song plays once. `only` leaves out all but one row.
export class Engine {
  constructor(beat, { pattern = null, part = 0, step = 0, only = null, placed } = {}) {
    Object.assign(this, { beat, pattern, only, placed, part, time: 0, step, base: step, start: 0, at: 0, done: false, quiet: 0, voices: [], gains: new Map() });
    this.echo = new Float32Array(LINE); this.echoAt = 0; this.echoSoft = 0;
    this.rooms = [new Room(0), new Room(23)];
    this.length = stepLength(beat);
  }
  current() {
    const { beat } = this;
    if (this.pattern) return beat.patterns.find(({ id }) => id === this.pattern) || beat.patterns[0];
    return beat.patterns.find(({ id }) => id === beat.song[this.part]?.pattern);
  }
  // Moves on to where the next step is, past the end of a loop or a part.
  settle() {
    const length = stepLength(this.beat);
    if (length !== this.length) { this.start += Math.round((this.step - this.base) * this.length); this.base = this.step; this.length = length; }
    for (;;) {
      const now = this.current();
      if (!now) { this.done = true; return; }
      const steps = stepsOf(now);
      if (this.step < steps) return;
      this.start += Math.round((this.step - this.base) * this.length);
      this.step = this.base = 0;
      if (!this.pattern && ++this.time >= this.beat.song[this.part].times) { this.time = 0; this.part++; }
    }
  }
  sounds(row) { return kindOf(row) === "own" ? sampleSound(this.beat.samples, row.sample) : hit(row.sound); }
  trigger(at) {
    const pattern = this.current(), { beat, step } = this;
    this.placed?.({ at, pattern: pattern.id, part: this.pattern ? null : this.part, step });
    for (const row of beat.rows) {
      const heard = !this.only || row.id === this.only;
      if (kindOf(row) === "notes") {
        if (heard) for (const one of pattern.notes[row.id] || []) if (one.at === step) {
          const pitches = chord(beat, row, one.degree), hold = Math.round(Math.min(one.length, stepsOf(pattern) - step) * this.length * .96);
          for (const pitch of pitches) this.voices.push({ row: row.id, data: note(row.sound, pitch, hold), from: at, level: LEVELS[one.level] * (pitches.length > 1 ? .62 : 1) });
        }
        continue;
      }
      const level = LEVELS[pattern.hits[row.id]?.[step]];
      if (!level) continue;
      const cut = kindOf(row) === "own" ? row.id : DRUMS[row.sound].cut === "self" ? row.id : DRUMS[row.sound].cut;
      if (cut) for (const voice of this.voices) if (voice.cut === cut && voice.from < at) voice.stop = Math.min(voice.stop ?? Infinity, at);
      this.voices.push({ row: row.id, cut, data: this.sounds(row), from: at, level, silent: !heard });
    }
  }
  read(count) {
    const left = new Float32Array(count), right = new Float32Array(count);
    for (let from = 0; from < count; from += BLOCK) this.block(left.subarray(from, from + BLOCK), right.subarray(from, from + BLOCK));
    return [left, right];
  }
  block(left, right) {
    const { beat, at } = this, count = left.length, end = at + count;
    while (!this.done) {
      this.settle();
      if (this.done) break;
      // Swing makes every second step a little late.
      const next = this.start + Math.round((this.step - this.base + (this.step % 2 ? beat.swing : 0)) * this.length);
      if (next >= end) break;
      this.trigger(Math.max(at, next));
      this.step++;
    }
    const alone = beat.rows.some(row => row.solo) && !this.only, roomSend = this.roomSend ||= new Float32Array(BLOCK), echoSend = this.echoSend ||= new Float32Array(BLOCK), rows = new Map();
    roomSend.fill(0); echoSend.fill(0);
    for (const row of beat.rows) {
      const wanted = row.volume * ((alone ? row.solo : !row.muted) ? 1 : 0), before = this.gains.get(row.id) ?? wanted;
      rows.set(row.id, { before, by: (wanted - before) / count, left: Math.min(1, 1 - row.pan), right: Math.min(1, 1 + row.pan), room: row.room, echo: row.echo });
      this.gains.set(row.id, wanted);
    }
    const CUT = 240;
    this.voices = this.voices.filter(voice => {
      const row = rows.get(voice.row), last = Math.min(voice.from + voice.data.length, voice.stop === undefined ? Infinity : voice.stop + CUT);
      if (!row || last <= at) return false;
      if (!voice.silent) for (let i = Math.max(0, voice.from - at), until = Math.min(count, last - at); i < until; i++) {
        const time = at + i;
        let value = voice.data[time - voice.from] * voice.level * (row.before + row.by * i);
        if (time > voice.stop) value *= 1 - (time - voice.stop) / CUT;
        left[i] += value * row.left; right[i] += value * row.right;
        roomSend[i] += value * row.room; echoSend[i] += value * row.echo;
      }
      return last > end;
    });
    // The echo comes back three steps later, first on one side and then on the other.
    const behind = Math.min(LINE / 2 - 1, Math.round(this.length * 3)), { echo, rooms } = this;
    let peak = 0;
    for (let i = 0; i < count; i++) {
      const once = echo[(this.echoAt - behind + LINE) % LINE], twice = echo[(this.echoAt - behind * 2 + LINE * 2) % LINE];
      this.echoSoft += (once - this.echoSoft) * .45;
      echo[this.echoAt] = echoSend[i] + this.echoSoft * .42;
      this.echoAt = (this.echoAt + 1) % LINE;
      const wet = roomSend[i] + once * .08;
      left[i] = soften((left[i] + rooms[0].next(wet) + once * .55 + twice * .1) * beat.volume);
      right[i] = soften((right[i] + rooms[1].next(wet) + twice * .42 + once * .12) * beat.volume);
      peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
    }
    this.quiet = peak < .0004 && !this.voices.length ? this.quiet + count : 0;
    this.at = end;
  }
}

// ---- Finished sounds ----

// A loop is made from its second time around, with the end of the sound before it already ringing,
// so it can be repeated without a gap or a click. A song rings out at the end.
export function* render(beat, { pattern = null, times = 1, only = null } = {}) {
  const engine = new Engine(beat, { pattern, only });
  if (pattern) {
    const once = patternLength(beat, engine.current()), all = once * times;
    for (let lead = Math.ceil((once + 5 * RATE) / once) * once; lead > 0; lead -= RATE) { engine.read(Math.min(RATE, lead)); yield { share: 0 }; }
    for (let made = 0; made < all;) { const count = Math.min(RATE, all - made), sides = engine.read(count); yield { sides, from: made, share: (made += count) / all }; }
    return;
  }
  const song = songLength(beat), most = song + 8 * RATE;
  for (let made = 0; made < most && !(made >= song && engine.quiet > RATE / 10);) { const count = made < song ? Math.min(RATE, song - made) : BLOCK * 20, sides = engine.read(count); yield { sides, from: made, share: Math.min(1, (made += count) / song) }; }
}
// The rows that can be heard, for giving each a track of its own.
export function heardRows(beat, pattern) {
  const alone = beat.rows.some(row => row.solo), used = pattern ? [pattern] : beat.song.map(part => part.pattern), patterns = beat.patterns.filter(({ id }) => used.includes(id));
  return beat.rows.filter(row => (alone ? row.solo : !row.muted) && row.volume > 0 && patterns.some(one => /[-xX]/.test(one.hits[row.id] || "") || one.notes[row.id]?.length));
}
