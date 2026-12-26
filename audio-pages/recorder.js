// Records the microphone, on its own or while the other tracks play. Every few seconds of it are kept in
// this browser, so a recording survives a closed tab.
import * as library from "./library.js";
import { RATE, shorts, wavHeader } from "./mix.js";
import { resample } from "./engine.js";

export const possible = () => Boolean(navigator.mediaDevices?.getUserMedia);
export async function microphones() {
  const all = await navigator.mediaDevices.enumerateDevices().catch(() => []);
  // Names only show once the microphone has been allowed.
  return all.filter(({ kind, label, deviceId }) => kind === "audioinput" && label && deviceId !== "default" && deviceId !== "communications");
}
const nameNow = () => "Recording " + new Date().toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).replace(":", ".");
export const fileOf = (parts, rate = RATE) => new Blob([wavHeader(parts.reduce((sum, part) => sum + (part.size ?? part.byteLength), 0), 1, rate), ...parts], { type: "audio/wav" });

// `along` plays the tracks while recording. Bluetooth and other delays are taken off, so the new sound lines up.
export async function start({ device, natural, along }, player, account, { heard, ended }) {
  const context = player.ready();
  let stream, own, node, release;
  const stopAll = () => { stream?.getTracks().forEach(track => track.stop()); node?.disconnect(); own?.close(); release?.(); };
  try {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: device ? { exact: device } : undefined, channelCount: 1, echoCancellation: !natural, noiseSuppression: !natural, autoGainControl: !natural } });
    } catch (error) {
      throw new Error({ NotFoundError: "No microphone was found. Plug one in and try again.", OverconstrainedError: "That microphone isn’t connected any more. Choose another one.", NotReadableError: "Another app is using the microphone, or it isn’t working. Close the other app and try again." }[error.name]
        || "The microphone couldn’t be used. Allow it for this site in your browser, then try again.");
    }
    let input = context, source;
    // Some browsers can't change a microphone's speed, so it gets a clock of its own.
    try { source = context.createMediaStreamSource(stream); }
    catch { input = own = new AudioContext(); await own.resume(); source = own.createMediaStreamSource(stream); }
    await input.audioWorklet.addModule(new URL("./microphone.js", import.meta.url));
    node = new AudioWorkletNode(input, "cm-microphone", { numberOfOutputs: 0, channelCount: 1, channelCountMode: "explicit" });
    source.connect(node);
    const rate = input.sampleRate, track = stream.getAudioTracks()[0], id = crypto.randomUUID(), origin = player.time;
    // The lock tells other tabs that this recording isn't left over.
    await new Promise(resolve => { if (!navigator.locks) return resolve(); navigator.locks.request(library.lockName(id), () => { resolve(); return new Promise(done => { release = done; }); }); });
    const parts = [];
    let waiting = [], count = 0, number = 0, from = 0, paused = false, over = false, peak = 0, problem = null;
    const elapsed = () => count / rate;
    function begin() {
      if (!along) { from = 0; return; }
      const starts = player.play(true) + player.delay() + (track.getSettings().latency || .01);
      // The same moment on the microphone's own clock.
      from = Math.round((own ? own.currentTime + starts - context.currentTime : starts) * rate);
    }
    function store() {
      if (!waiting.length) return;
      const data = new Blob(waiting);
      waiting = [];
      parts.push(data);
      library.keepPart({ recording: id, number: ++number, account, stamp: Date.now(), rate, data }).catch(error => console.warn(error));
    }
    function stop() {
      if (over) return;
      over = true;
      player.pause();
      store();
      stopAll();
      finish();
    }
    async function finish() {
      let file = null;
      try {
        if (count > rate * .05) file = await fileFrom(parts, rate);
      } catch (error) { problem = error; }
      ended({ id, file, origin, problem });
    }
    node.port.onmessage = ({ data: { data, end } }) => {
      if (over) return;
      let loud = 0;
      for (const value of data) loud = Math.max(loud, Math.abs(value));
      heard(loud);
      if (paused) return;
      const early = Math.min(data.length, Math.max(0, from - (end - data.length))), piece = data.subarray(early);
      if (!piece.length) return;
      waiting.push(shorts([piece]));
      count += piece.length;
      peak = Math.max(peak, loud);
      if (waiting.reduce((sum, part) => sum + part.length, 0) > rate * 3) store();
    };
    // A microphone that is unplugged ends the recording, and what was recorded stays.
    track.onended = stop;
    begin();
    return { stop, elapsed, along, get quiet() { return peak < .004; }, get paused() { return paused; },
      pause() {
        paused = !paused;
        if (paused) { player.pause(); return; }
        if (along) player.seek(origin + elapsed());
        begin();
      } };
  } catch (error) { stopAll(); throw error; }
}
export async function fileFrom(parts, rate = RATE) {
  let list = parts;
  if (rate !== RATE) {
    const data = new Int16Array(await new Blob(parts).arrayBuffer());
    list = [new Blob([shorts(await resample([Float32Array.from(data, value => value / 32767)], rate))])];
  }
  return new File([fileOf(list)], nameNow() + ".wav", { type: "audio/wav" });
}
