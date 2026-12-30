// Opens sound files and writes the finished one.
import { RATE, BLOCK, Master, measure, shorts, wavHeader } from "./mix.js";

export class Cancelled extends Error {}
export const works = () => typeof AudioContext === "function" && typeof AudioWorkletNode === "function" && typeof OfflineAudioContext === "function";
const mediabunny = () => import("./vendor/mediabunny.min.mjs");

// Opened sounds are held in memory in full, so there is a limit to how much fits.
const small = matchMedia("(pointer: coarse)").matches || navigator.deviceMemory < 4;
const LIMIT = small ? 420e6 : 1500e6;
export const memoryOf = sources => sources.reduce((sum, { sound }) => sum + sound.length * sound.sides.length * 4, 0);
const tooLong = name => new Error("“" + name + "” is too long to fit with what’s already open. " + (small ? "Phones and tablets have room for about 20 minutes of music or 40 minutes of talking. Try a computer." : "There’s room for about an hour of music or two hours of talking."));

export async function open(blob, name, id, others = []) {
  const room = LIMIT - memoryOf(others), film = blob.type.startsWith("video/") || blob.size > 150e6;
  const media = await mediabunny(), input = new media.Input({ source: new media.BlobSource(blob), formats: media.ALL_FORMATS });
  let sides, silent = false;
  try {
    const track = await input.getPrimaryAudioTrack().catch(() => undefined), seconds = track && await input.getDurationFromMetadata().catch(() => null);
    silent = track === null;
    if (seconds * RATE * 4 > room) throw tooLong(name);
    const ways = [() => track && whole(media, track, room, name), async () => blob.size < 1e9 ? parts(await new OfflineAudioContext(2, 1, RATE).decodeAudioData(await blob.arrayBuffer())) : null];
    // The browser's own way is quicker, but reads the entire file at once.
    for (const way of film ? ways : ways.reverse()) {
      try { sides = await way(); } catch (error) { if (error.long) throw error; console.warn(error); }
      if (sides) break;
    }
  } finally { input.dispose(); }
  if (!sides) throw new Error(silent ? "“" + name + "” has no sound in it." : "“" + name + "” couldn’t be opened. It may be damaged, or a kind of sound this browser can’t play.");
  if (sides[0].length < RATE * .05) throw new Error("“" + name + "” is too short to use.");
  // Many voices are saved as two sides that are the same.
  if (sides[1] && sides[0].every((value, i) => value === sides[1][i])) sides.length = 1;
  if (sides[0].length * sides.length * 4 > room) throw tooLong(name);
  return { id, name, blob, sound: measure(sides) };
}
function parts(buffer) {
  const [left, right, middle] = Array.from({ length: Math.min(3, buffer.numberOfChannels) }, (_, at) => buffer.getChannelData(at));
  // Surround sound keeps voices in the middle.
  if (middle) for (let i = 0; i < left.length; i++) { left[i] += middle[i] * .7; right[i] += middle[i] * .7; }
  return right ? [left, right] : [left];
}
async function whole(media, track, room, name) {
  if (!await track.canDecode()) return null;
  const pieces = [];
  let rate, begin, length = 0, count = 1;
  for await (const { buffer, timestamp } of new media.AudioBufferSink(track).buffers()) {
    rate ??= buffer.sampleRate;
    begin ??= Math.max(0, Math.round(timestamp * rate));
    if (buffer.sampleRate !== rate) continue;
    const sides = parts(buffer);
    // Gaps in a recording stay as long as they were.
    const wanted = Math.round(timestamp * rate) - begin, at = wanted - length > rate * .03 ? wanted : length;
    pieces.push([at, sides]);
    length = at + buffer.length;
    count = Math.max(count, sides.length);
    if (length / rate * RATE * count * 4 > room) throw Object.assign(tooLong(name), { long: true });
  }
  if (!pieces.length) return null;
  const joined = Array.from({ length: count }, () => new Float32Array(length));
  for (const [at, sides] of pieces) joined.forEach((side, i) => side.set(sides[i] || sides[0], at));
  return rate === RATE ? joined : resample(joined, rate);
}
export async function resample(sides, rate) {
  const context = new OfflineAudioContext(sides.length, Math.ceil(sides[0].length / rate * RATE), RATE), buffer = context.createBuffer(sides.length, sides[0].length, rate), node = context.createBufferSource();
  sides.forEach((side, at) => buffer.copyToChannel(side, at));
  node.buffer = buffer;
  node.connect(context.destination);
  node.start();
  const made = await context.startRendering();
  return sides.map((_, at) => made.getChannelData(at));
}

// The same sound with the background noise taken out, made once for each file.
export function clean(source, progress) {
  if (source.clean) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./clean.js", import.meta.url), { type: "module" });
    worker.onmessage = ({ data }) => {
      if (!data.sides) return progress(data.share);
      source.clean = measure(data.sides);
      worker.terminate();
      resolve();
    };
    worker.onerror = event => { worker.terminate(); reject(new Error("The voice couldn’t be cleaned up. " + (event.message || "Try again."))); };
    worker.postMessage(source.sound.sides);
  });
}

// ---- The finished sound ----

const breathe = () => new Promise(resolve => { const channel = new MessageChannel(); channel.port1.onmessage = () => { channel.port1.close(); resolve(); }; channel.port2.postMessage(0); });
const STEP = 188; // Steps of 256 samples, about a second.
export async function make(made, kind, progress, signal, bitrate = 192000) {
  const master = new Master(made), pieces = [];
  let encoder;
  if (kind === "mp3") encoder = await mp3(bitrate);
  try {
    while (master.at < made.length) {
      if (signal?.aborted) throw new Cancelled();
      const from = master.at, count = Math.min(STEP * BLOCK, made.length - from), sides = master.read(STEP).map(side => side.subarray(0, count));
      if (encoder) await encoder.add(sides, from); else pieces.push(new Blob([shorts(sides)]));
      progress(Math.min(1, master.at / made.length));
      await breathe();
    }
    if (encoder) return await encoder.finish();
  } catch (error) { await encoder?.stop(); throw error; }
  return new Blob([wavHeader(made.length * 4, 2), ...pieces], { type: "audio/wav" });
}
async function mp3(bitrate) {
  const media = await mediabunny(), settings = { codec: "mp3", bitrate };
  if (!await media.canEncodeAudio("mp3", { numberOfChannels: 2, sampleRate: RATE, bitrate: settings.bitrate })) (await import("./vendor/mediabunny-mp3-encoder.min.mjs")).registerMp3Encoder();
  const target = new media.BufferTarget(), output = new media.Output({ format: new media.Mp3OutputFormat(), target }), source = new media.AudioSampleSource(settings);
  output.addAudioTrack(source);
  await output.start();
  return {
    async add([left, right], from) {
      const data = new Float32Array(left.length * 2);
      data.set(left); data.set(right, left.length);
      const sample = new media.AudioSample({ format: "f32-planar", sampleRate: RATE, numberOfChannels: 2, timestamp: from / RATE, data });
      await source.add(sample);
      sample.close();
    },
    async finish() { await output.finalize(); return new Blob([target.buffer], { type: "audio/mpeg" }); },
    stop: () => output.cancel().catch(() => {})
  };
}

// ---- Project files ----

// One file with everything in it: a mark, how long the description is, the description, then each sound as it was opened.
const MARK = "CMAUDIO1";
export function pack(about, sources) {
  const text = new TextEncoder().encode(JSON.stringify({ ...about, sources: sources.map(({ id, name, blob }) => ({ id, name, size: blob.size, type: blob.type })) }));
  return new Blob([MARK, new Uint32Array([text.length]), text, ...sources.map(({ blob }) => blob)], { type: "application/octet-stream" });
}
export async function unpack(file) {
  const bad = new Error("“" + file.name + "” isn’t an Audio studio project, or it’s damaged.");
  if (await file.slice(0, 8).text() !== MARK) throw bad;
  const size = new DataView(await file.slice(8, 12).arrayBuffer()).getUint32(0, true);
  let about, at = 12 + size;
  try { about = JSON.parse(await file.slice(12, at).text()); } catch { throw bad; }
  const number = value => Number.isFinite(value) && value >= 0, text = value => typeof value === "string", ids = new Set(about.sources?.map?.(({ id }) => id)), rows = new Set(about.tracks?.map?.(({ id }) => id));
  if (!ids.size || !rows.size || !about.clips?.length || !text(about.title) || !about.tracks.every(track => text(track.name) && number(track.volume)) ||
      !about.clips.every(clip => ids.has(clip.source) && rows.has(clip.track) && [clip.start, clip.end, clip.at, clip.volume, clip.fadeIn, clip.fadeOut].every(number) && clip.end > clip.start)) throw bad;
  const blobs = about.sources.map(source => { const blob = file.slice(at, at + source.size, source.type); at += source.size; return { id: source.id, name: String(source.name), blob }; });
  if (at > file.size) throw bad;
  return { ...about, sources: blobs };
}
