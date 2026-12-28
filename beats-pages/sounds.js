// Every drum and instrument, made from math instead of recordings, so there is nothing to download or license.
// Nothing here needs a browser, so it can be tested on its own.
export const RATE = 48000;

// The same "random" noise each time, so a beat always sounds the same.
function noise(seed) {
  let state = seed;
  return () => { state = Math.imul(state ^ state >>> 15, 0x2c1b3c6d) + 0x9e3779b9 | 0; const mixed = Math.imul(state ^ state >>> 12, 0x297a2d39); return ((mixed ^ mixed >>> 15) >>> 0) / 2147483648 - 1; };
}
const TURN = 2 * Math.PI;
function made(seconds, value) {
  const data = new Float32Array(Math.round(seconds * RATE));
  for (let i = 0; i < data.length; i++) data[i] = value(i / RATE, i);
  return data;
}
// A standard two-pole filter. `kind` is low, high or band.
function filter(data, kind, hertz, sharp = .707) {
  const turn = TURN * Math.min(hertz, RATE * .45) / RATE, wide = Math.sin(turn) / (2 * sharp), cos = Math.cos(turn), all = 1 + wide;
  const [b0, b1, b2] = kind === "low" ? [(1 - cos) / 2, 1 - cos, (1 - cos) / 2] : kind === "high" ? [(1 + cos) / 2, -1 - cos, (1 + cos) / 2] : [wide, 0, -wide];
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < data.length; i++) {
    const x = data[i], y = (b0 * x + b1 * x1 + b2 * x2 + 2 * cos * y1 - (1 - wide) * y2) / all;
    x2 = x1; x1 = x; y2 = y1; y1 = y; data[i] = y;
  }
  return data;
}
const shape = (data, value) => { for (let i = 0; i < data.length; i++) data[i] = value(data[i], i / RATE); return data; };
const add = (data, other, loud = 1) => { for (let i = 0; i < Math.min(data.length, other.length); i++) data[i] += other[i] * loud; return data; };
// The loudest moment at `peak`, and an end that is always silent.
function finish(data, peak) {
  let most = 0;
  for (const value of data) most = Math.max(most, Math.abs(value));
  const last = Math.min(data.length, Math.round(RATE * .008)), scale = most ? peak / most : 0;
  for (let i = 0; i < data.length; i++) data[i] *= scale * Math.min(1, (data.length - 1 - i) / last);
  return data;
}
// A tone that falls from `high` above its pitch, as a drum does when it is hit.
const falling = (seconds, pitch, high, fall, fade, drive = 0) => { let turn = 0; return made(seconds, time => { turn += TURN * (pitch + high * Math.exp(-time * fall)) / RATE; const value = Math.sin(turn) * Math.exp(-time * fade); return drive ? Math.tanh(value * drive) : value; }); };
const hiss = (seconds, seed, fade) => { const next = noise(seed); return made(seconds, time => next() * Math.exp(-time * fade)); };
const metal = (seconds, seed, fade, low = 7000) => {
  const pitches = [205.3, 304.4, 369.6, 522.7, 540, 800].map(pitch => pitch * 1.42), next = noise(seed);
  return filter(filter(made(seconds, time => pitches.reduce((sum, pitch) => sum + (time * pitch % 1 < .5 ? 1 : -1), 0) * .14 + next() * .5), "high", low), "high", low * .7).map((value, i) => value * Math.exp(-i / RATE * fade));
};
const snare = (seed, pitch, fade, loud) => add(filter(hiss(.42, seed, fade), "high", 1300), add(falling(.42, pitch, 70, 45, 26), falling(.42, pitch * 1.74, 40, 45, 34), .5), loud);
const burst = (seed, band, sharp, times, fade) => { const next = noise(seed); return filter(made(.4, time => { const since = time - times.findLast(start => start <= time); return next() * (time >= times.at(-1) ? Math.exp(-since * fade) : Math.exp(-since * 190)); }), "band", band, sharp); };

// `cut` names sounds that stop each other: an open hi-hat ends when the closed one is played.
export const DRUMS = {
  kick: { name: "Kick", group: "Kicks", peak: .95, cut: "self", make: () => add(falling(.45, 49, 170, 42, 8.5, 1.8), hiss(.45, 3, 420), .18) },
  deep: { name: "Deep kick", group: "Kicks", peak: .95, cut: "self", make: () => falling(1.3, 43, 110, 34, 3.1, 1.5) },
  dusty: { name: "Dusty kick", group: "Kicks", peak: .85, cut: "self", make: () => filter(add(falling(.35, 58, 90, 30, 13, 2.4), hiss(.35, 5, 60), .12), "low", 1100) },
  snare: { name: "Snare", group: "Snares and claps", peak: .8, make: () => snare(11, 185, 17, .9) },
  crisp: { name: "Crisp snare", group: "Snares and claps", peak: .75, make: () => snare(12, 240, 27, .5) },
  brush: { name: "Dusty snare", group: "Snares and claps", peak: .65, make: () => filter(snare(13, 165, 15, .7), "low", 4200) },
  clap: { name: "Clap", group: "Snares and claps", peak: .75, make: () => burst(21, 1250, 1.1, [0, .011, .021, .032], 17) },
  snap: { name: "Finger snap", group: "Snares and claps", peak: .6, make: () => burst(22, 2300, 2.6, [0, .009], 34) },
  rim: { name: "Rim", group: "Snares and claps", peak: .6, make: () => made(.12, time => (Math.sin(TURN * 1720 * time) + .8 * Math.sin(TURN * 815 * time)) * Math.exp(-time * 85)) },
  hat: { name: "Hi-hat", group: "Hi-hats and cymbals", peak: .42, pan: .15, cut: "hat", make: () => metal(.14, 31, 48) },
  open: { name: "Open hi-hat", group: "Hi-hats and cymbals", peak: .4, pan: .15, cut: "hat", make: () => metal(.7, 32, 7.5) },
  ride: { name: "Ride", group: "Hi-hats and cymbals", peak: .35, pan: .3, make: () => add(metal(1.4, 33, 3.4, 5200), made(1.4, time => Math.sin(TURN * 3150 * time) * Math.exp(-time * 6)), .08) },
  crash: { name: "Crash", group: "Hi-hats and cymbals", peak: .5, pan: -.25, make: () => add(metal(2.4, 34, 2, 4200), filter(hiss(2.4, 35, 2.6), "high", 3800), .5) },
  shaker: { name: "Shaker", group: "Percussion", peak: .35, pan: -.3, make: () => { const next = noise(41); return filter(made(.16, time => next() * Math.min(1, time / .028) * Math.exp(-Math.max(0, time - .028) * 34)), "high", 5200); } },
  tom: { name: "High tom", group: "Percussion", peak: .8, pan: .25, make: () => add(falling(.6, 148, 90, 26, 7.5), hiss(.6, 42, 90), .1) },
  floor: { name: "Low tom", group: "Percussion", peak: .85, pan: -.2, make: () => add(falling(.8, 88, 70, 22, 5.5), hiss(.8, 43, 90), .1) },
  conga: { name: "Conga", group: "Percussion", peak: .7, pan: .3, make: () => add(falling(.35, 212, 60, 60, 13), hiss(.35, 44, 240), .2) },
  cowbell: { name: "Cowbell", group: "Percussion", peak: .5, pan: -.25, make: () => filter(made(.4, time => ((time * 541 % 1 < .5 ? 1 : -1) + (time * 806 % 1 < .5 ? 1 : -1)) * (Math.exp(-time * 40) + .5 * Math.exp(-time * 9))), "band", 1500, .8) },
  block: { name: "Wood block", group: "Percussion", peak: .55, pan: .2, make: () => made(.14, time => (Math.sin(TURN * 1060 * time) + .5 * Math.sin(TURN * 1590 * time)) * Math.exp(-time * 52)) }
};

// ---- Instruments ----

// A sawtooth without the harsh whistling that a plain one has on high notes.
function saw(pitch, start = 0) {
  const step = pitch / RATE;
  let at = start;
  return (bend = 1) => {
    const by = step * bend;
    at += by; if (at >= 1) at -= 1;
    const soft = at < by ? (t => t + t - t * t - 1)(at / by) : at > 1 - by ? (t => t * t + t + t + 1)((at - 1) / by) : 0;
    return 2 * at - 1 - soft;
  };
}
// Rises at the start and lets go after `hold` seconds.
const held = (rise, hold, release) => time => Math.min(1, time / rise) * (time < hold ? 1 : Math.max(0, 1 - (time - hold) / release) ** 2);
// A low-pass filter whose brightness changes during the note.
function sweeping(data, brightness, sharp) {
  let low = 0, band = 0;
  for (let i = 0; i < data.length; i++) {
    const g = Math.tan(Math.PI * Math.min(brightness(i / RATE), 16000) / RATE), k = 1 / sharp, a = 1 / (1 + g * (g + k)), v = data[i] - low, first = a * band + g * a * v, second = low + g * first;
    band = 2 * first - band; low = 2 * second - low; data[i] = second;
  }
  return data;
}
// `low` is the note at the bottom of the instrument, and `peak` its loudness. Loudness stays even from note to note.
export const INSTRUMENTS = {
  sub: { name: "Deep bass", low: 36, peak: .7, make(pitch, hold) { const env = held(.004, hold, .09); return made(hold + .09, time => Math.tanh((Math.sin(TURN * pitch * time) + .22 * Math.sin(TURN * 2 * pitch * time)) * 1.3) * env(time) * Math.exp(-time * .5)); } },
  bass: { name: "Synth bass", low: 36, peak: .6, make(pitch, hold) { const env = held(.004, hold, .07), wave = saw(pitch); return sweeping(made(hold + .07, time => (wave() + Math.sin(TURN * pitch * time)) * env(time)), time => pitch * 3 + 2200 * Math.exp(-time * 9), 1.3); } },
  keys: { name: "Electric piano", low: 60, peak: .42, make(pitch, hold) { const env = held(.003, hold, .22); return made(hold + .22, time => (Math.sin(TURN * pitch * time + 1.3 * Math.exp(-time * 3.5) * Math.sin(TURN * pitch * time)) + .12 * Math.exp(-time * 16) * Math.sin(TURN * pitch * 7 * time)) * env(time) * Math.exp(-time * 1.5)); } },
  piano: { name: "Soft piano", low: 60, peak: .45, make(pitch, hold) { const env = held(.003, hold, .2), parts = Array.from({ length: 7 }, (_, i) => i + 1).filter(part => pitch * part < 14000); return made(hold + .2, time => parts.reduce((sum, part) => sum + Math.sin(TURN * pitch * part * Math.sqrt(1 + .0004 * part * part) * time) / part ** 1.5 * Math.exp(-time * (.9 + part * .9)), 0) * env(time)); } },
  pluck: { name: "Plucked strings", low: 60, peak: .5, make(pitch, hold) {
    const long = RATE / pitch - .5, whole = Math.floor(long), part = long - whole, next = noise(51), line = Float32Array.from({ length: whole + 1 }, () => next()), env = held(.001, Math.max(hold, .35), .25);
    filter(line, "low", 5000);
    let at = 0, before = 0;
    return made(Math.max(hold, .35) + .25, time => { const now = line[at], after = line[(at + 1) % line.length], value = now * part + after * (1 - part), out = (value + before) / 2 * .996; before = value; line[at] = out; at = (at + 1) % line.length; return out * env(time); });
  } },
  bell: { name: "Bells", low: 72, peak: .34, make(pitch, hold) { const long = Math.max(hold, .5) + .5, env = held(.002, long - .4, .4); return made(long, time => Math.sin(TURN * pitch * time + 1.6 * Math.exp(-time * 3) * Math.sin(TURN * pitch * 3.5 * time)) * Math.exp(-time * 2.6) * env(time)); } },
  pad: { name: "Soft pad", low: 60, peak: .34, make(pitch, hold) { const env = held(Math.min(.14, hold / 2), hold, .45), waves = [saw(pitch * .9955), saw(pitch, .35), saw(pitch * 1.0047, .7)]; return sweeping(made(hold + .45, time => (waves[0]() + waves[1]() + waves[2]()) * env(time)), time => 900 + 700 * Math.min(1, time), .8); } },
  organ: { name: "Organ", low: 60, peak: .34, make(pitch, hold) { const env = held(.006, hold, .06), parts = [[.5, .5], [1, 1], [2, .6], [3, .35], [4, .3], [8, .12]].filter(([part]) => pitch * part < 14000); return made(hold + .06, time => parts.reduce((sum, [part, loud]) => sum + loud * Math.sin(TURN * pitch * part * time), 0) * env(time)); } },
  lead: { name: "Synth lead", low: 60, peak: .36, make(pitch, hold) { const env = held(.006, hold, .1), one = saw(pitch), two = saw(pitch, .42); return sweeping(made(hold + .1, time => { const bend = 1 + .006 * Math.min(1, Math.max(0, time - .2) * 4) * Math.sin(TURN * 5.5 * time); return (one(bend) - two(bend)) * env(time); }), time => 2400 + 2600 * Math.exp(-time * 7), 1.1); } }
};

const hits = new Map(), notes = new Map();
export function hit(id) {
  if (!hits.has(id)) hits.set(id, finish(DRUMS[id].make(), DRUMS[id].peak));
  return hits.get(id);
}
// One note, `hold` samples long before it is let go. The last ones used are remembered.
export function note(id, midi, hold) {
  const key = id + "|" + midi + "|" + hold;
  let data = notes.get(key);
  if (data) notes.delete(key);
  else data = finish(INSTRUMENTS[id].make(440 * 2 ** ((midi - 69) / 12), hold / RATE), INSTRUMENTS[id].peak);
  notes.set(key, data);
  if (notes.size > 500) notes.delete(notes.keys().next().value);
  return data;
}
