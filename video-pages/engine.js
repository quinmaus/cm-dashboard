// Reads videos and writes the finished one, with Mediabunny and the browser's own video encoder.
import * as media from "./vendor/mediabunny.min.mjs";
import { place, shown, total, draw, continues } from "./timeline.js";

export class Cancelled extends Error {}
const RATE = 48000;
const stopIf = signal => { if (signal?.aborted) throw new Cancelled(); };
export const works = () => typeof VideoEncoder === "function" && typeof VideoDecoder === "function";

const read = blob => new media.Input({ source: new media.BlobSource(blob), formats: media.ALL_FORMATS });

export async function open(blob, name, id) {
  let input = read(blob), video, audio, duration;
  try {
    if (!await input.canRead()) throw new Error("kind");
    video = await input.getPrimaryVideoTrack();
  } catch {
    input.dispose();
    throw new Error("“" + name + "” couldn’t be opened. It may be damaged, or not a video.");
  }
  try {
    if (!video) throw new Error("“" + name + "” has no picture. Choose a video.");
    if (!await video.canDecode()) {
      throw new Error("This browser can’t play the kind of video in “" + name + "”" + (video.codec === "hevc" ? " (HEVC). Try Chrome, Edge or Safari on another device, or on an iPhone choose Settings, Camera, Formats, Most Compatible before filming." : ". Try another browser, such as Chrome or Edge."));
    }
    // Recordings from a browser often don't say how long they are, which makes them impossible to move around in.
    if (!await input.getDurationFromMetadata().catch(() => null)) {
      blob = await tidy(input, blob);
      input.dispose();
      input = read(blob);
      video = await input.getPrimaryVideoTrack();
    }
    audio = await input.getPrimaryAudioTrack();
    const silent = audio && !await audio.canDecode();
    if (silent) audio = null;
    duration = await input.computeDuration();
    if (!(duration > .1)) throw new Error("“" + name + "” is too short to edit.");
    return { id, blob, name, input, video, audio, silent, duration, width: await video.getDisplayWidth(), height: await video.getDisplayHeight(), url: URL.createObjectURL(blob), thumbs: [] };
  } catch (error) { input.dispose(); throw error; }
}
export function close(source) {
  source.closed = true;
  source.input.dispose();
  URL.revokeObjectURL(source.url);
}

// Writes the same picture and sound again, with the length and an index.
async function tidy(input, blob) {
  const webm = /webm|matroska/i.test(await input.getMimeType()), place = await destination(blob.size);
  try {
    const output = new media.Output({ format: webm ? new media.WebMOutputFormat() : new media.Mp4OutputFormat({ fastStart: place.start }), target: place.target });
    const conversion = await media.Conversion.init({ input, output, tracks: "primary", showWarnings: false });
    if (!conversion.isValid) throw new Error("This recording couldn’t be read.");
    await conversion.execute();
    return await place.finish(webm ? "video/webm" : "video/mp4");
  } catch (error) { await place.drop(); throw error; }
}

// Long videos are written to the browser's disk, because they don't fit in memory.
const DISK = "cm-video-";
async function destination(bytes) {
  if (bytes > 150e6) {
    try {
      const root = await navigator.storage.getDirectory(), name = DISK + crypto.randomUUID(), handle = await root.getFileHandle(name, { create: true });
      const target = new media.StreamTarget(await handle.createWritable(), { chunked: true });
      return { target, start: false, drop: () => root.removeEntry(name).catch(() => {}), finish: async type => { const file = await handle.getFile(); return file.slice(0, file.size, type); } };
    } catch (error) { console.warn(error); }
  }
  const target = new media.BufferTarget();
  return { target, start: "in-memory", drop: async () => {}, finish: async type => new Blob([target.buffer], { type }) };
}
// Removes written videos left from earlier days, or all of them when someone signs out.
export async function sweep(everything) {
  try {
    const root = await navigator.storage.getDirectory();
    for await (const [name, handle] of root.entries()) {
      if (name.startsWith(DISK) && (everything || (await handle.getFile()).lastModified < Date.now() - 86400000)) await root.removeEntry(name).catch(() => {});
    }
  } catch {}
}

// Small pictures for the timeline, spread over the whole video and drawn as they arrive.
export async function pictures(source, height, arrived) {
  const width = Math.round(height * Math.min(2.4, Math.max(.4, source.width / source.height)));
  const count = Math.min(60, Math.max(6, Math.ceil(source.duration / 2)));
  const times = Array.from({ length: count }, (_, at) => source.duration * (at + .5) / count);
  try {
    for await (const found of new media.CanvasSink(source.video, { width, height, fit: "cover" }).canvasesAtTimestamps(times)) {
      if (source.closed) return;
      if (found) { source.thumbs.push({ at: found.timestamp, canvas: found.canvas }); arrived(); }
    }
  } catch (error) { if (!source.closed) console.warn(error); }
}

// ---- The finished video ----

export function sizeFor({ width, height }, choice) {
  const least = Math.min(width, height), most = Math.max(width, height);
  const scale = Math.min(1, 3840 / most, choice === "same" ? 1 : Number(choice) / least), even = value => Math.max(2, Math.round(value * scale / 2) * 2);
  return { width: even(width), height: even(height) };
}
const bitrateFor = ({ width, height }) => Math.round(8e6 * (width * height / 2073600) ** .75);
export const estimate = (size, seconds) => (bitrateFor(size) + 160000) / 8 * seconds;

async function encoders(size, bitrate, sound) {
  for (const [codec, kind] of [["avc", "mp4"], ["vp9", "webm"], ["vp8", "webm"]]) {
    if (!await media.canEncodeVideo(codec, { ...size, bitrate })) continue;
    if (!sound) return { codec, kind };
    if (kind === "webm") { if (await media.canEncodeAudio("opus", { numberOfChannels: 2, sampleRate: RATE, bitrate: 160000 })) return { codec, kind, voice: "opus" }; continue; }
    // Some browsers can make MP4 pictures but not MP4 sound.
    if (!await media.canEncodeAudio("aac", { numberOfChannels: 2, sampleRate: RATE, bitrate: 160000 })) (await import("./vendor/mediabunny-aac-encoder.min.mjs")).registerAacEncoder();
    return { codec, kind, voice: "aac" };
  }
  throw new Error("This browser can’t make videos this size. Choose a smaller size, or try Chrome or Edge on a computer.");
}

export async function make(clips, captions, size, progress, signal) {
  const spots = place(clips), length = total(clips), bitrate = bitrateFor(size), heard = clips.some(clip => clip.source.audio && !clip.muted);
  const { codec, kind, voice } = await encoders(size, bitrate, heard);
  const where = await destination(estimate(size, length)), canvas = Object.assign(document.createElement("canvas"), size), context = canvas.getContext("2d", { alpha: false });
  const output = new media.Output({ format: kind === "mp4" ? new media.Mp4OutputFormat({ fastStart: where.start }) : new media.WebMOutputFormat(), target: where.target });
  const picture = new media.CanvasSource(canvas, { codec, bitrate, keyFrameInterval: 2 }), sound = heard && new media.AudioSampleSource({ codec: voice, bitrate: 160000 });
  output.addVideoTrack(picture);
  if (sound) output.addAudioTrack(sound);
  let failed = false;
  // One side stopping stops the other, so nothing keeps working on a video that won't be finished.
  const check = () => { stopIf(signal); if (failed) throw new Cancelled(); };
  const guard = task => task.catch(error => { failed = true; throw error; });
  try {
    await output.start();
    const jobs = await Promise.allSettled([guard(pictureTrack({ spots, words: shown(clips, captions), context, size, source: picture, check, progress: time => progress(time / length) })), sound && guard(soundTrack(spots, sound, check))]);
    stopIf(signal);
    const problems = jobs.filter(job => job.status === "rejected").map(job => job.reason);
    if (problems.length) throw problems.find(problem => !(problem instanceof Cancelled)) || problems[0];
    await output.finalize();
    return { blob: await where.finish(kind === "mp4" ? "video/mp4" : "video/webm"), kind };
  } catch (error) {
    if (output.state !== "canceled") await output.cancel().catch(() => {});
    await where.drop();
    if (error?.name === "QuotaExceededError") throw new Error("There isn’t enough free space on this device for the finished video.");
    throw error;
  }
}

async function pictureTrack({ spots, words, context, size, source, check, progress }) {
  const { width, height } = size, changes = [...new Set(words.flatMap(({ start, end }) => [start, end]))].sort((a, b) => a - b);
  for (const { clip, from, to } of spots) {
    const sink = new media.VideoSampleSink(clip.source.video);
    let held = null, at = from;
    // Shows the held frame until the given time, in steps when a caption appears or goes meanwhile.
    const show = async until => {
      const steps = [at, ...changes.filter(time => time > at + .002 && time < until - .002), until];
      for (let step = 1; step < steps.length; step++) {
        const [start, end] = [steps[step - 1], steps[step]], now = (start + end) / 2;
        if (end - start < .0005) continue;
        context.fillStyle = "#000";
        context.fillRect(0, 0, width, height);
        held?.drawWithFit(context, { fit: "contain" });
        draw(context, width, height, words.filter(word => word.start <= now && word.end > now).map(word => word.caption));
        await source.add(start, end - start);
      }
      at = until;
      progress(until);
    };
    try {
      for await (const sample of sink.samples(clip.start, clip.end)) {
        try { check(); } catch (error) { sample.close(); throw error; }
        const time = Math.min(to, Math.max(from, from + sample.timestamp - clip.start));
        // Slow motion has more frames than a screen shows, so some are skipped.
        if (held && time - at >= .014) await show(time);
        held?.close();
        held = sample;
      }
      held ||= await sink.getSample(clip.start);
      await show(to);
    } finally { held?.close(); }
  }
}

// ---- Sound ----

// Sound is joined sample by sample, so that it stays in time and cuts don't click.
async function soundTrack(spots, source, check) {
  for (const [index, { clip, from, to }] of spots.entries()) {
    const first = Math.round(from * RATE), last = Math.round(to * RATE), stream = clip.source.audio && !clip.muted ? new Sound(clip) : null;
    const fadeIn = !continues(spots[index - 1]?.clip, clip), fadeOut = !continues(clip, spots[index + 1]?.clip), fade = 144;
    try {
      for (let at = first; at < last;) {
        check();
        const count = Math.min(RATE, last - at), data = new Float32Array(count * 2);
        if (stream) {
          await stream.fill(data, at - first, count);
          for (let frame = 0; frame < count; frame++) {
            const near = Math.min(fadeIn ? at - first + frame : fade, fadeOut ? last - at - frame - 1 : fade);
            if (near < fade) { data[frame] *= near / fade; data[count + frame] *= near / fade; }
          }
        }
        const sample = new media.AudioSample({ format: "f32-planar", sampleRate: RATE, numberOfChannels: 2, timestamp: at / RATE, data });
        await source.add(sample);
        sample.close();
        at += count;
      }
    } finally { await stream?.stop(); }
  }
}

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
  constructor(clip) {
    this.clip = clip;
    this.reader = new media.AudioBufferSink(clip.source.audio).buffers(Math.max(0, clip.start - .05), clip.end + .05);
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
        this.base = Math.round(this.clip.start * this.rate);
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
