// The sound of the finished video: every clip, overlay and sound mixed together, sample by sample, so that it
// stays in time and cuts don't click.
import * as media from "./vendor/mediabunny.min.mjs";
import { place, continues, runs, loudness, ducking, total, PEAKS } from "./timeline.js";

export const RATE = 48000;
const divisor = (a, b) => b ? divisor(b, a % b) : a;
const TAPS = 32;
// The weights that turn one sample rate into another, for every position between two samples.
export function weights(rate) {
  const shared = divisor(rate, RATE), phases = RATE / shared, step = rate / shared, cutoff = Math.min(1, RATE / rate) * .97, table = new Float32Array(phases * TAPS * 2);
  for (let phase = 0; phase < phases; phase++) {
    let sum = 0;
    for (let tap = 0; tap < TAPS * 2; tap++) {
      const x = tap - TAPS + 1 - phase / phases, turn = Math.PI * x * cutoff, edge = Math.PI * x / TAPS;
      const value = Math.abs(x) >= TAPS ? 0 : (x ? Math.sin(turn) / turn : 1) * (.42 + .5 * Math.cos(edge) + .08 * Math.cos(2 * edge));
      table[phase * TAPS * 2 + tap] = value;
      sum += value;
    }
    for (let tap = 0; tap < TAPS * 2; tap++) table[phase * TAPS * 2 + tap] /= sum;
  }
  return { table, phases, step };
}

class Sound {
  constructor(track, start, end) {
    this.start = start;
    this.reader = new media.AudioBufferSink(track).buffers(Math.max(0, start - .05), end + .05);
    this.sides = [new Float32Array(0), new Float32Array(0)];
    this.origin = this.next = 0; // The first sample still held, and the one after the last, counted from the start of the video.
  }
  // Reads until this sample is here, or the sound ends.
  async until(sample) {
    while (!this.ended && this.next < sample) {
      const { value, done } = await this.reader.next();
      if (done) { this.ended = true; break; }
      const { buffer, timestamp } = value;
      if (!this.rate) {
        this.rate = buffer.sampleRate;
        this.base = Math.round(this.start * this.rate);
        this.origin = this.next = Math.round(timestamp * this.rate);
        if (this.rate !== RATE) this.change = weights(this.rate);
      }
      if (buffer.sampleRate !== this.rate) continue;
      // Times in files are rounded, so only a real gap or overlap moves the sound.
      const drift = Math.round(timestamp * this.rate) - this.next, gap = Math.abs(drift) > this.rate * .03 ? drift : 0;
      if (gap < 0 && buffer.length + gap <= 0) continue;
      const skip = Math.max(0, -gap), silence = Math.max(0, gap), size = buffer.length - skip, count = buffer.numberOfChannels;
      const left = buffer.getChannelData(0), right = count > 1 ? buffer.getChannelData(1) : left, middle = count > 2 ? buffer.getChannelData(2) : null;
      this.sides = [left, right].map((side, at) => {
        const longer = new Float32Array(this.sides[at].length + silence + size);
        longer.set(this.sides[at]);
        longer.set(side.subarray(skip), this.sides[at].length + silence);
        // Surround sound keeps voices in the middle.
        if (middle) for (let i = 0; i < size; i++) longer[longer.length - size + i] += middle[skip + i] * .7;
        return longer;
      });
      this.next += silence + size;
    }
  }
  // Two sides of sound for `count` samples of the finished video, starting `offset` samples into the clip.
  async fill(data, offset, count) {
    if (!this.rate) await this.until(1);
    if (!this.rate) return;
    const { change, base } = this, ratio = this.rate / RATE;
    await this.until(base + Math.ceil((offset + count) * ratio) + TAPS + 1);
    const [size, spare] = [this.sides[0].length, Math.floor(offset * ratio) + base - TAPS - this.origin];
    if (spare > 0) {
      this.sides = this.sides.map(side => side.slice(Math.min(spare, size)));
      this.origin += Math.min(spare, size);
    }
    this.sides.forEach((side, at) => {
      for (let frame = 0; frame < count; frame++) {
        if (!change) { data[at * count + frame] = side[base + offset + frame - this.origin] || 0; continue; }
        const spot = (offset + frame) * change.step, whole = Math.floor(spot / change.phases), row = (spot % change.phases) * TAPS * 2, start = base + whole - TAPS + 1 - this.origin;
        let sum = 0;
        if (start >= 0 && start + TAPS * 2 <= side.length) for (let tap = 0; tap < TAPS * 2; tap++) sum += side[start + tap] * change.table[row + tap];
        else for (let tap = 0; tap < TAPS * 2; tap++) sum += (side[start + tap] || 0) * change.table[row + tap];
        data[at * count + frame] = sum;
      }
    });
  }
  async stop() { await this.reader.return(); }
}

// Plays sound faster or slower without changing how high it is: short pieces are laid over each other, each moved
// a little to where it fits the one before.
const HOP = 960, PIECE = HOP * 2, REACH = 480;
const swell = Float32Array.from({ length: PIECE }, (_, at) => .5 - .5 * Math.cos(2 * Math.PI * at / PIECE));
class Stretched {
  constructor(sound, speed) {
    Object.assign(this, { sound, speed, piece: 0, next: null });
    this.held = [new Float32Array(0), new Float32Array(0)]; // The original, from sample `first` up to `have`.
    this.first = this.have = 0;
    this.tail = [new Float32Array(HOP), new Float32Array(HOP)];
    this.ready = [new Float32Array(0), new Float32Array(0)];
  }
  // Reads the original up to a sample, and lets go of what is well before `from`.
  async reach(from, until) {
    while (this.have < until) {
      const fresh = new Float32Array(RATE * 2);
      await this.sound.fill(fresh, this.have, RATE);
      const spare = Math.min(this.held[0].length, Math.max(0, from - REACH * 2 - this.first));
      this.held = this.held.map((old, side) => {
        const longer = new Float32Array(old.length - spare + RATE);
        longer.set(old.subarray(spare));
        longer.set(fresh.subarray(side * RATE, (side + 1) * RATE), old.length - spare);
        return longer;
      });
      this.first += spare;
      this.have += RATE;
    }
  }
  // Where the next piece should start, so that it carries on from what would have come next.
  best(wanted) {
    const [left, right] = this.held, low = Math.max(0, wanted - REACH), goal = this.next - this.first;
    const search = (from, to, step, skip) => {
      let best = -Infinity, found = from;
      for (let at = from; at <= to; at += step) {
        const spot = at - this.first;
        let sum = 0, size = 1e-6;
        for (let i = 0; i < HOP; i += skip) { const value = left[spot + i] + right[spot + i]; sum += (left[goal + i] + right[goal + i]) * value; size += value * value; }
        const score = sum / Math.sqrt(size);
        if (score > best) { best = score; found = at; }
      }
      return found;
    };
    const near = search(low, wanted + REACH, 8, 8);
    return search(Math.max(low, near - 7), near + 7, 1, 4);
  }
  async more() {
    const wanted = Math.round(this.piece++ * HOP * this.speed), first = this.next === null;
    let from = wanted;
    if (!first) {
      await this.reach(Math.min(Math.max(0, wanted - REACH), this.next), Math.max(wanted + REACH + 8, this.next) + PIECE);
      from = this.best(wanted);
    } else await this.reach(0, PIECE);
    this.ready = this.ready.map((old, side) => {
      const longer = new Float32Array(old.length + HOP), held = this.held[side], spot = from - this.first;
      longer.set(old);
      for (let at = 0; at < HOP; at++) {
        longer[old.length + at] = this.tail[side][at] + held[spot + at] * (first ? 1 : swell[at]);
        this.tail[side][at] = held[spot + HOP + at] * swell[HOP + at];
      }
      return longer;
    });
    this.next = from + HOP;
  }
  async fill(data, offset, count) {
    while (this.ready[0].length < count) await this.more();
    this.ready = this.ready.map((side, at) => { data.set(side.subarray(0, count), at * count); return side.slice(count); });
  }
  stop() { return this.sound.stop(); }
}

const FADE = 144;
export async function soundTrack(project, source, check) {
  const { clips } = project, spots = place(clips), level = loudness(project, ducking(project)), end = Math.round(total(clips) * RATE);
  const joins = (first, second) => continues(first, second) && Boolean(first.muted) === Boolean(second.muted) && first.volume === second.volume;
  const list = runs(project).filter(run => run.source.audio && !run.item.muted && run.item.volume > 0).map(run => {
    const index = spots.findIndex(({ clip }) => clip === run.item), clip = run.kind === "clip";
    return { ...run, first: Math.round(run.from * RATE), last: Math.min(end, Math.round(run.to * RATE)),
      fadeIn: !clip || !joins(clips[index - 1], run.item), fadeOut: !clip || !joins(run.item, clips[index + 1]) };
  });
  try {
    for (let at = 0; at < end;) {
      check();
      const count = Math.min(RATE, end - at), data = new Float32Array(count * 2);
      let parts = 0, loud = false;
      for (const run of list) {
        const from = Math.max(at, run.first), to = Math.min(at + count, run.last), size = to - from;
        if (size <= 0) { if (run.stream && run.last <= at) { await run.stream.stop(); run.stream = null; } continue; }
        if (!run.stream) {
          const sound = new Sound(run.source.audio, run.start, run.start + (run.to - run.from) * run.speed);
          run.stream = run.speed === 1 ? sound : new Stretched(sound, run.speed);
        }
        const piece = new Float32Array(size * 2);
        await run.stream.fill(piece, from - run.first, size);
        parts++;
        // The volume is worked out every few milliseconds and moves evenly in between.
        for (let step = 0, gain = level(run, from / RATE); step < size; step += 240) {
          const long = Math.min(240, size - step), next = level(run, (from + step + long) / RATE);
          if (gain > 1.001 || next > 1.001) loud = true;
          for (let i = 0; i < long; i++) {
            const frame = step + i, near = Math.min(run.fadeIn ? from - run.first + frame : FADE, run.fadeOut ? run.last - from - frame - 1 : FADE);
            const value = (gain + (next - gain) * i / long) * (near < FADE ? near / FADE : 1), spot = from - at + frame;
            data[spot] += piece[frame] * value;
            data[count + spot] += piece[size + frame] * value;
          }
          gain = next;
        }
      }
      // Sounds on top of each other can get louder than a file can hold, so the loudest moments are rounded off.
      if (parts > 1 || loud) for (let i = 0; i < data.length; i++) { const size = Math.abs(data[i]); if (size > .85) data[i] = Math.sign(data[i]) * (.85 + .15 * Math.tanh((size - .85) / .15)); }
      const sample = new media.AudioSample({ format: "f32-planar", sampleRate: RATE, numberOfChannels: 2, timestamp: at / RATE, data });
      await source.add(sample);
      sample.close();
      at += count;
    }
  } finally { for (const run of list) await run.stream?.stop(); }
}

// Reads how loud a source is all the way through, for the timeline, for finding quiet parts and for music that makes room.
export function readPeaks(source, arrived) {
  if (!source.audio) return Promise.resolve();
  return source.listening ||= (async () => {
    const peaks = source.peaks = new Float32Array(Math.ceil(source.duration * PEAKS) + 2);
    let told = Date.now(), rested = told;
    for await (const { buffer, timestamp } of new media.AudioBufferSink(source.audio).buffers()) {
      if (source.closed) return;
      const step = buffer.sampleRate / PEAKS, begin = timestamp * buffer.sampleRate;
      for (let side = 0; side < Math.min(2, buffer.numberOfChannels); side++) {
        const samples = buffer.getChannelData(side);
        for (let at = 0; at < samples.length; at += 3) { const spot = Math.floor((begin + at) / step), size = Math.abs(samples[at]); if (size > peaks[spot]) peaks[spot] = size; }
      }
      if (Date.now() - told > 700) { told = Date.now(); arrived?.(); }
      // Lets the page answer clicks while a long video is read.
      if (Date.now() - rested > 30) { await new Promise(resolve => setTimeout(resolve)); rested = Date.now(); }
    }
    source.heard = true;
    arrived?.();
  })().catch(error => { if (!source.closed) console.warn(error); source.heard = true; });
}
