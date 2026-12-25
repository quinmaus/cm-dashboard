// Reads videos and writes the finished one, with Mediabunny and the browser's own video encoder.
import * as media from "./vendor/mediabunny.min.mjs";
import { total, runs } from "./timeline.js";
import { compose, sameness, pictureFrame } from "./compose.js";
import { RATE, soundTrack, readPeaks } from "./sound.js";

export class Cancelled extends Error {}
const stopIf = signal => { if (signal?.aborted) throw new Cancelled(); };
export const works = () => typeof VideoEncoder === "function" && typeof VideoDecoder === "function";

const read = blob => new media.Input({ source: new media.BlobSource(blob), formats: media.ALL_FORMATS });

export const isPicture = file => file.type.startsWith("image/") || /\.(png|jpe?g|webp|gif|avif|bmp|svg|heic)$/i.test(file.name || "");
async function openPicture(blob, name, id) {
  const url = URL.createObjectURL(blob), image = new Image();
  image.src = url;
  try { await image.decode(); }
  catch { URL.revokeObjectURL(url); throw new Error("“" + name + "” couldn’t be opened." + (/hei[cf]/i.test(blob.type + name) ? " This browser can’t show HEIC photos. Save it as a JPEG first." : " It may be damaged, or not a picture.")); }
  // Drawings made of lines may not say how big they are.
  const [wide, tall] = [image.naturalWidth || 1024, image.naturalHeight || 1024], scale = Math.min(1, 3840 / Math.max(wide, tall));
  const canvas = Object.assign(document.createElement("canvas"), { width: Math.max(1, Math.round(wide * scale)), height: Math.max(1, Math.round(tall * scale)) });
  canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
  return { id, kind: "image", blob, name, url, picture: pictureFrame(canvas), duration: 3600, width: canvas.width, height: canvas.height, thumbs: [{ at: 0, canvas }] };
}
export async function open(blob, name, id) {
  if (isPicture({ type: blob.type, name })) return openPicture(blob, name, id);
  let input = read(blob), video, audio;
  try {
    if (!await input.canRead()) throw new Error("kind");
    [video, audio] = [await input.getPrimaryVideoTrack(), await input.getPrimaryAudioTrack()];
    if (!video && !audio) throw new Error("empty");
  } catch {
    input.dispose();
    throw new Error("“" + name + "” couldn’t be opened. It may be damaged, or a kind of file this can’t read. MP4, MOV, WebM and MKV videos work, and so do MP3, M4A, WAV, OGG and FLAC sounds.");
  }
  try {
    // The cover of a song counts as a picture track, but it isn't a video.
    if (audio && (blob.type.startsWith("audio/") || /\.(mp3|m4a|wav|ogg|flac|aac)$/i.test(name))) video = null;
    if (video && !await video.canDecode()) {
      throw new Error("This browser can’t play the kind of video in “" + name + "”" + (video.codec === "hevc" ? " (HEVC). Try Chrome, Edge or Safari on another device, or on an iPhone choose Settings, Camera, Formats, Most Compatible before filming." : ". Try another browser, such as Chrome or Edge."));
    }
    // Recordings from a browser often don't say how long they are, which makes them impossible to move around in.
    if (!await input.getDurationFromMetadata().catch(() => null)) {
      blob = await tidy(input, blob, !video);
      input.dispose();
      input = read(blob);
      [video, audio] = [video && await input.getPrimaryVideoTrack(), await input.getPrimaryAudioTrack()];
    }
    const silent = Boolean(audio) && !await audio.canDecode();
    if (silent) audio = null;
    if (!video && !audio) throw new Error("This browser can’t play the sound in “" + name + "”. Try another browser, such as Chrome or Edge.");
    const duration = await input.computeDuration();
    if (!(duration > .1)) throw new Error("“" + name + "” is too short to edit.");
    const rate = video && (await video.computePacketStats(120).catch(() => null))?.averagePacketRate || 30;
    return { id, kind: video ? "video" : "sound", blob, name, input, video, audio, silent, duration, rate, width: video ? await video.getDisplayWidth() : 0, height: video ? await video.getDisplayHeight() : 0, url: URL.createObjectURL(blob), thumbs: [] };
  } catch (error) { input.dispose(); throw error; }
}
export function close(source) {
  source.closed = true;
  source.stopCopy?.();
  source.input?.dispose();
  URL.revokeObjectURL(source.url);
  if (source.playable) URL.revokeObjectURL(source.playable);
}

// Makes a smaller copy that every browser can play, for showing a video that only its decoder understands.
export async function playable(source) {
  const input = read(source.blob);
  try {
    const target = new media.BufferTarget(), output = new media.Output({ format: new media.WebMOutputFormat(), target }), size = sizeFor(source, Math.min(540, source.width, source.height));
    const conversion = await media.Conversion.init({ input, output, tracks: "primary", showWarnings: false, video: { codec: "vp8", bitrate: 2e6, forceTranscode: true, fit: "contain", ...size }, audio: { codec: "opus", bitrate: 128000 } });
    if (!conversion.isValid) throw new Error("No copy could be made.");
    source.stopCopy = () => conversion.cancel().catch(() => {});
    await conversion.execute();
    return source.playable = URL.createObjectURL(new Blob([target.buffer], { type: "video/webm" }));
  } finally { input.dispose(); }
}

// Writes the same picture and sound again, with the length and an index.
async function tidy(input, blob, soundOnly) {
  const webm = /webm|matroska/i.test(await input.getMimeType()), place = await destination(blob.size);
  try {
    const output = new media.Output({ format: webm ? new media.WebMOutputFormat() : new media.Mp4OutputFormat({ fastStart: place.start }), target: place.target });
    const conversion = await media.Conversion.init({ input, output, tracks: "primary", showWarnings: false });
    if (!conversion.isValid) throw new Error("This recording couldn’t be read.");
    await conversion.execute();
    return await place.finish((soundOnly ? "audio/" : "video/") + (webm ? "webm" : "mp4"));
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
  if (source.kind !== "video") return;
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

// One moment at full size, as a picture file.
export async function still(project, time, size, type = "image/png") {
  const canvas = Object.assign(document.createElement("canvas"), size), feeds = new Feeds(project);
  try {
    await feeds.go(time);
    compose(canvas.getContext("2d", { alpha: false }), size.width, size.height, project, time, item => feeds.frame(item));
    return await new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("The picture couldn’t be made.")), type, .92));
  } finally { feeds.close(); }
}

// ---- The finished video ----

export function sizeFor({ width, height }, choice) {
  const least = Math.min(width, height), most = Math.max(width, height);
  const scale = Math.min(1, 3840 / most, choice === "same" ? 1 : Number(choice) / least), even = value => Math.max(2, Math.round(value * scale / 2) * 2);
  return { width: even(width), height: even(height) };
}
const qualities = { small: .45, good: 1, best: 2 };
const bitrateFor = ({ width, height }, quality) => Math.round(8e6 * (width * height / 2073600) ** .75 * (qualities[quality] || 1));
export const estimate = (size, seconds, quality) => (bitrateFor(size, quality) + 160000) / 8 * seconds;

// The usual frame rates, so that films stay smooth. Fast ones are kept up to 60.
const rates = [24000 / 1001, 24, 25, 30000 / 1001, 30, 50, 60000 / 1001, 60];
export function rateOf(project) {
  const used = [...project.clips, ...project.layers].filter(item => item.source?.kind === "video").map(item => item.source.rate), most = Math.min(60, Math.max(0, ...used));
  return most < 23 ? 30 : rates.reduce((best, rate) => Math.abs(rate - most) < Math.abs(best - most) ? rate : best);
}

const hears = { numberOfChannels: 2, sampleRate: RATE, bitrate: 160000 };
async function voiceFor(kind) {
  if (kind === "webm") return await media.canEncodeAudio("opus", hears) ? "opus" : null;
  // Some browsers can make MP4 pictures but not MP4 sound.
  if (!await media.canEncodeAudio("aac", hears)) (await import("./vendor/mediabunny-aac-encoder.min.mjs")).registerAacEncoder();
  return "aac";
}
// Every way this browser could write the video, best first. When one stops working halfway, the next is tried.
async function ways(size, bitrate, sound) {
  const list = [];
  for (const [codec, kind] of [["avc", "mp4"], ["vp9", "webm"], ["vp8", "webm"]]) for (const hardwareAcceleration of ["no-preference", "prefer-software"]) {
    if (!await media.canEncodeVideo(codec, { ...size, bitrate, hardwareAcceleration }).catch(() => false)) continue;
    const voice = sound && await voiceFor(kind);
    if (!sound || voice) list.push({ codec, kind, voice, hardwareAcceleration });
  }
  if (!list.length) throw new Error("This browser can’t make videos this size. Choose a smaller size, or try Chrome or Edge on a computer.");
  return list;
}
const audible = project => runs(project).some(run => run.source.audio && !run.item.muted && run.item.volume > 0);
// Music that makes room for voices needs to know where they are.
const listen = project => project.sounds.some(sound => sound.duck) ? Promise.all([...new Set(runs(project).map(run => run.source))].map(source => readPeaks(source))) : null;

export async function make(project, size, quality, progress, signal) {
  const bitrate = bitrateFor(size, quality), options = await ways(size, bitrate, audible(project));
  await listen(project);
  let problem;
  for (const way of options) {
    try { return await attempt(project, size, bitrate, way, progress, signal); }
    catch (error) {
      if (error instanceof Cancelled) throw error;
      if (error?.name === "QuotaExceededError") throw new Error("There isn’t enough free space on this device for the finished video.");
      console.warn("Trying another way to make the video.", way.codec, way.hardwareAcceleration, error);
      problem = error;
    }
  }
  throw new Error("The video couldn’t be made. Close other tabs and try again, or choose a smaller size." + (problem?.message ? " (" + problem.message + ")" : ""));
}
async function attempt(project, size, bitrate, { codec, kind, voice, hardwareAcceleration }, progress, signal) {
  const length = total(project.clips), where = await destination(bitrate / 8 * length);
  const canvas = Object.assign(document.createElement("canvas"), size), context = canvas.getContext("2d", { alpha: false });
  const output = new media.Output({ format: kind === "mp4" ? new media.Mp4OutputFormat({ fastStart: where.start }) : new media.WebMOutputFormat(), target: where.target });
  const picture = new media.CanvasSource(canvas, { codec, bitrate, keyFrameInterval: 2, hardwareAcceleration }), sound = voice && new media.AudioSampleSource({ codec: voice, bitrate: 160000 });
  output.addVideoTrack(picture);
  if (sound) output.addAudioTrack(sound);
  let failed = false;
  // One side stopping stops the other, so nothing keeps working on a video that won't be finished.
  const check = () => { stopIf(signal); if (failed) throw new Cancelled(); };
  const guard = task => task.catch(error => { failed = true; throw error; });
  try {
    await output.start();
    const jobs = await Promise.allSettled([guard(pictureTrack({ project, context, size, source: picture, check, progress: time => progress(time / length) })), sound && guard(soundTrack(project, sound, check))]);
    stopIf(signal);
    const problems = jobs.filter(job => job.status === "rejected").map(job => job.reason);
    if (problems.length) throw problems.find(problem => !(problem instanceof Cancelled)) || problems[0];
    await output.finalize();
    const blob = await where.finish(kind === "mp4" ? "video/mp4" : "video/webm"), made = read(blob);
    // Reads the file back, so that a broken one is never handed over.
    try { if (!await made.getPrimaryVideoTrack() || Math.abs(await made.computeDuration() - length) > Math.max(.5, length * .01)) throw new Error("The finished file wasn’t complete."); }
    finally { made.dispose(); }
    return { blob, kind };
  } catch (error) {
    if (output.state !== "canceled") await output.cancel().catch(() => {});
    await where.drop();
    stopIf(signal);
    throw error;
  }
}

// Only the sound, for a podcast or a recording of a talk.
export async function makeSound(project, progress, signal) {
  if (!audible(project)) throw new Error("There’s no sound to save.");
  await listen(project);
  const length = total(project.clips), voice = await voiceFor("mp4"), target = new media.BufferTarget(), output = new media.Output({ format: new media.Mp4OutputFormat({ fastStart: "in-memory" }), target });
  const source = new media.AudioSampleSource({ codec: voice, bitrate: 192000 });
  output.addAudioTrack(source);
  try {
    await output.start();
    await soundTrack(project, { add: async sample => { progress(Math.min(1, sample.timestamp / length)); await source.add(sample); } }, () => stopIf(signal));
    await output.finalize();
    return { blob: new Blob([target.buffer], { type: "audio/mp4" }), kind: "m4a" };
  } catch (error) { if (output.state !== "canceled") await output.cancel().catch(() => {}); throw error; }
}

// Reads the frames that a moment needs. Moments are asked for in order, so nothing is read twice.
const EARLY = .002; // Times in files are rounded.
class Feeds {
  constructor(project) {
    this.list = runs(project).filter(run => run.kind !== "sound" && run.source.kind === "video").map(run => ({ run, now: null, next: null }));
    this.byItem = new Map(this.list.map(feed => [feed.run.item.id, feed]));
  }
  async go(time) {
    await Promise.all(this.list.map(async feed => {
      const { run } = feed;
      if (feed.over || time < run.from - .0005) return;
      if (time >= run.to - .0005) return this.drop(feed);
      const at = run.start + (time - run.from) * run.speed;
      feed.reader ||= new media.VideoSampleSink(run.source.video).samples(Math.max(0, at), run.start + (run.to - run.from) * run.speed + EARLY);
      while (true) {
        if (feed.next && (!feed.now || feed.next.timestamp <= at + EARLY)) { feed.now?.close(); feed.now = feed.next; feed.next = null; }
        if (feed.next || feed.done) break;
        const { value, done } = await feed.reader.next();
        if (done) feed.done = true;
        else if (feed.over) { value.close(); return; }
        else feed.next = value;
      }
      // Some videos end a little before their sound does.
      feed.now ||= await new media.VideoSampleSink(run.source.video).getSample(at);
    }));
  }
  frame(item) {
    if (item.source.kind === "image") return item.source.picture;
    const sample = this.byItem.get(item.id)?.now;
    return sample ? { width: sample.displayWidth, height: sample.displayHeight, draw: (context, ...spot) => sample.draw(context, ...spot) } : null;
  }
  id(item) { return this.byItem.get(item.id)?.now?.timestamp ?? ""; }
  async drop(feed) {
    feed.over = true;
    feed.now?.close(); feed.next?.close();
    feed.now = feed.next = null;
    await feed.reader?.return();
  }
  close() { for (const feed of this.list) if (!feed.over) this.drop(feed).catch(() => {}); }
}

async function pictureTrack({ project, context, size, source, check, progress }) {
  const { width, height } = size, rate = rateOf(project), length = total(project.clips), count = Math.max(1, Math.round(length * rate)), feeds = new Feeds(project);
  let held = null, from = 0;
  try {
    for (let tick = 0; tick < count; tick++) {
      check();
      const time = tick / rate;
      await feeds.go(time);
      const now = sameness(project, time, item => feeds.id(item));
      // Nothing changed, so the frame before stays longer. That makes slides and screen recordings quick and small.
      if (now === held && time - from < 1) continue;
      if (held !== null) { await source.add(from, time - from); progress(time); }
      compose(context, width, height, project, time, item => feeds.frame(item));
      held = now;
      from = time;
    }
    await source.add(from, Math.max(.001, length - from));
    progress(length);
  } finally { feeds.close(); }
}
