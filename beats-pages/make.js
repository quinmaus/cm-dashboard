// Writes finished sound files, and reads a person's own sounds.
import { RATE, render, tidySample } from "./beat.js";

export class Cancelled extends Error {}
export const works = () => typeof AudioContext === "function" && typeof OfflineAudioContext === "function" && typeof indexedDB === "object";
const breathe = () => new Promise(resolve => { const channel = new MessageChannel(); channel.port1.onmessage = () => { channel.port1.close(); resolve(); }; channel.port2.postMessage(0); });

export async function make(beat, what, kind, progress, signal) {
  const pieces = [], encoder = kind === "mp3" ? await mp3() : null;
  let length = 0;
  try {
    for (const { sides, from, share } of render(beat, what)) {
      if (signal?.aborted) throw new Cancelled();
      if (sides) { length = from + sides[0].length; if (encoder) await encoder.add(sides, from); else pieces.push(new Blob([shorts(sides)])); }
      progress(share);
      await breathe();
    }
    if (encoder) return await encoder.finish();
  } catch (error) { await encoder?.stop(); throw error; }
  return new Blob([wavHeader(length * 4), ...pieces], { type: "audio/wav" });
}
function shorts([left, right]) {
  const data = new DataView(new ArrayBuffer(left.length * 4)), value = one => Math.max(-32768, Math.min(32767, Math.round(one * 32767)));
  for (let i = 0; i < left.length; i++) { data.setInt16(i * 4, value(left[i]), true); data.setInt16(i * 4 + 2, value(right[i]), true); }
  return data.buffer;
}
function wavHeader(size) {
  const data = new DataView(new ArrayBuffer(44)), text = (at, words) => [...words].forEach((letter, i) => data.setUint8(at + i, letter.charCodeAt()));
  text(0, "RIFF"); data.setUint32(4, size + 36, true); text(8, "WAVEfmt "); data.setUint32(16, 16, true); data.setUint16(20, 1, true); data.setUint16(22, 2, true);
  data.setUint32(24, RATE, true); data.setUint32(28, RATE * 4, true); data.setUint16(32, 4, true); data.setUint16(34, 16, true); text(36, "data"); data.setUint32(40, size, true);
  return data.buffer;
}
async function mp3() {
  const media = await import("./vendor/mediabunny.min.mjs"), bitrate = 192000;
  if (!await media.canEncodeAudio("mp3", { numberOfChannels: 2, sampleRate: RATE, bitrate })) (await import("./vendor/mediabunny-mp3-encoder.min.mjs")).registerMp3Encoder();
  const target = new media.BufferTarget(), output = new media.Output({ format: new media.Mp3OutputFormat(), target }), source = new media.AudioSampleSource({ codec: "mp3", bitrate });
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

export async function openSample(file) {
  if (file.size > 50e6) throw new Error("“" + file.name + "” is too big. Choose a short sound, or trim it in Audio studio first.");
  let sound;
  try { sound = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(await file.arrayBuffer()); } catch { throw new Error("“" + file.name + "” couldn’t be opened. Choose a sound file, such as an MP3 or a WAV."); }
  const data = new Float32Array(sound.length), count = Math.min(2, sound.numberOfChannels);
  for (let side = 0; side < count; side++) sound.getChannelData(side).forEach((value, i) => { data[i] += value / count; });
  const tidy = tidySample(data);
  if (!tidy) throw new Error("“" + file.name + "” has no sound in it.");
  return tidy;
}
