// Records the screen, with the microphone and the computer's sound if wanted. Every few seconds of it
// are kept in this browser, so a recording survives a closed tab.
import * as library from "./library.js";

// Phones have no way for a website to see the screen, though some say they do.
export const possible = () => Boolean(navigator.mediaDevices?.getDisplayMedia && typeof MediaRecorder === "function") && !navigator.userAgentData?.mobile && !/Android|iPhone|iPad/i.test(navigator.userAgent);
const kinds = ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm", "video/mp4"];

export async function start({ microphone, computer }, account, ended) {
  let screen, voice, mixer, release;
  const stopAll = () => { for (const stream of [screen, voice]) stream?.getTracks().forEach(track => track.stop()); mixer?.close(); release?.(); };
  try {
    try {
      screen = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 30, max: 30 } },
        audio: computer && { echoCancellation: false, noiseSuppression: false, autoGainControl: false }, systemAudio: computer ? "include" : "exclude", selfBrowserSurface: "exclude", surfaceSwitching: "include" });
    } catch (error) {
      if (error.name === "NotAllowedError") throw new Error("Nothing was recorded. Choose a screen, window or tab, then Share. On a Mac, your browser may also need Screen Recording turned on in System Settings, Privacy & Security.");
      throw error;
    }
    if (microphone) {
      try { voice = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); }
      catch (error) { throw new Error(error.name === "NotFoundError" ? "No microphone was found. Plug one in, or turn Microphone off and try again." : "The microphone couldn’t be used. Allow it for this site in your browser, or turn Microphone off and try again."); }
    }
    const heard = screen.getAudioTracks().length > 0, inputs = [heard && screen, voice].filter(Boolean), tracks = [...screen.getVideoTracks()];
    if (inputs.length) {
      mixer = new AudioContext();
      await mixer.resume();
      const mixed = mixer.createMediaStreamDestination();
      for (const stream of inputs) mixer.createMediaStreamSource(new MediaStream(stream.getAudioTracks())).connect(mixed);
      tracks.push(...mixed.stream.getAudioTracks());
    }
    const mimeType = kinds.find(kind => MediaRecorder.isTypeSupported(kind)), recorder = new MediaRecorder(new MediaStream(tracks), { mimeType, videoBitsPerSecond: 8e6, audioBitsPerSecond: 160000 });
    const id = crypto.randomUUID(), parts = [];
    // The lock tells other tabs that this recording isn't left over.
    await new Promise(resolve => { if (!navigator.locks) return resolve(); navigator.locks.request(library.lockName(id), () => { resolve(); return new Promise(done => { release = done; }); }); });
    let before = 0, since = performance.now(), problem = null;
    const elapsed = () => (before + (since === null ? 0 : performance.now() - since)) / 1000;
    recorder.ondataavailable = ({ data }) => {
      if (!data.size) return;
      parts.push(data);
      library.keepPart({ recording: id, number: parts.length, account, stamp: Date.now(), data }).catch(error => console.warn(error));
    };
    recorder.onerror = event => { problem = event.error; };
    recorder.onstop = () => {
      stopAll();
      const type = (recorder.mimeType || mimeType || "video/webm").split(";")[0];
      ended({ id, problem, file: parts.length ? new File(parts, "Screen recording " + new Date().toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).replace(":", ".") + (type.includes("mp4") ? ".mp4" : ".webm"), { type }) : null });
    };
    const stop = () => { if (recorder.state !== "inactive") recorder.stop(); };
    // The browser's own Stop sharing button ends the recording too.
    screen.getVideoTracks()[0].onended = stop;
    recorder.start(3000);
    since = performance.now();
    return { stop, elapsed, quiet: Boolean(computer) && !heard, get paused() { return recorder.state === "paused"; },
      pause() {
        if (recorder.state === "recording") { recorder.pause(); before += performance.now() - since; since = null; }
        else if (recorder.state === "paused") { recorder.resume(); since = performance.now(); }
      } };
  } catch (error) { stopAll(); throw error; }
}
