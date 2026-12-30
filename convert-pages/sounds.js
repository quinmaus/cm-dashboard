// Writes sounds, or the sound of a video, as another type.
import { module } from "./script.js";

export const SOUNDS = {
  mp3: { codec: "mp3", format: "Mp3OutputFormat", mime: "audio/mpeg", encoder: ["mediabunny-mp3-encoder.min.mjs", "registerMp3Encoder"] },
  wav: { codec: "pcm-s16", format: "WavOutputFormat", mime: "audio/wav" },
  m4a: { codec: "aac", format: "Mp4OutputFormat", mime: "audio/mp4", encoder: ["mediabunny-aac-encoder.min.mjs", "registerAacEncoder"] },
  ogg: { codec: "opus", format: "OggOutputFormat", mime: "audio/ogg" },
  flac: { codec: "flac", format: "FlacOutputFormat", mime: "audio/flac", encoder: ["mediabunny-flac-encoder.min.mjs", "registerFlacEncoder"] }
};
const load = () => module("mediabunny.min.mjs");
export class Stopped extends Error {}

const added = new Set();
async function ready(media, to) {
  const { codec, encoder } = SOUNDS[to];
  if (codec.startsWith("pcm") || added.has(to) || await media.canEncodeAudio(codec, { numberOfChannels: 2, sampleRate: 48000 }).catch(() => false)) return;
  if (!encoder) throw new Error("This browser can’t make OGG sounds. Choose MP3 or M4A.");
  (await module(encoder[0]))[encoder[1]]();
  added.add(to);
}

export async function convert(file, { to, bitrate }, progress, signal) {
  const media = await load(), kind = SOUNDS[to];
  await ready(media, to);
  const input = new media.Input({ source: new media.BlobSource(file), formats: media.ALL_FORMATS });
  try {
    const track = await input.getPrimaryAudioTrack().catch(() => undefined);
    if (track === null) throw new Error("There’s no sound in this file.");
    const target = new media.BufferTarget(), output = new media.Output({ format: new media[kind.format](), target });
    const lossless = to === "wav" || to === "flac";
    if (track && await track.canDecode().catch(() => false)) {
      // Opus only comes in one speed, and MP3 and AAC stop at 48,000 samples a second.
      const rate = track.sampleRate, sampleRate = to === "ogg" ? 48000 : !lossless && rate > 48000 ? 48000 : undefined;
      const numberOfChannels = to === "mp3" && track.numberOfChannels > 2 || !lossless && track.numberOfChannels > 2 ? 2 : undefined;
      const work = await media.Conversion.init({ input, output, tracks: "primary", video: { discard: true }, showWarnings: false,
        audio: { codec: kind.codec, bitrate: lossless ? undefined : bitrate, forceTranscode: true, sampleRate, numberOfChannels } });
      if (work.isValid) {
        work.onProgress = progress;
        const stop = () => work.cancel();
        signal.addEventListener("abort", stop);
        try { await work.execute(); }
        catch (error) { if (signal.aborted) throw new Stopped(); throw error; }
        finally { signal.removeEventListener("abort", stop); }
        return new Blob([target.buffer], { type: kind.mime });
      }
    }
    // A few kinds of sound can only be opened by the browser's own player, which reads all of it at once.
    if (file.size > 400e6) throw new Error("This file is too big, or a kind of sound this browser can’t open.");
    const context = new OfflineAudioContext(2, 1, 48000), sound = await context.decodeAudioData(await file.arrayBuffer()).catch(() => null);
    if (!sound) throw new Error("This sound couldn’t be opened. It may be damaged, or a kind this browser can’t play.");
    if (signal.aborted) throw new Stopped();
    const source = new media.AudioBufferSource({ codec: kind.codec, bitrate: lossless ? undefined : bitrate });
    output.addAudioTrack(source);
    await output.start();
    await source.add(sound);
    await output.finalize();
    return new Blob([target.buffer], { type: kind.mime });
  } finally { input.dispose(); }
}
