// Records the screen, the camera or both, with the microphone and the computer's sound if wanted. Every few
// seconds of it are kept in this browser, so a recording survives a closed tab.
import * as library from "./library.js";

const records = () => Boolean(navigator.mediaDevices?.getUserMedia && typeof MediaRecorder === "function");
// Phones have no way for a website to see the screen, though some say they do.
export const possible = () => records() && Boolean(navigator.mediaDevices.getDisplayMedia) && !navigator.userAgentData?.mobile && !/Android|iPhone|iPad/i.test(navigator.userAgent);
export const canFilm = records;
const kinds = ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm", "video/mp4"];
const soundKinds = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"];
const day = () => new Date().toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).replace(":", ".");

async function person(options) {
  const name = options.video ? options.audio ? "camera and microphone" : "camera" : "microphone";
  try { return await navigator.mediaDevices.getUserMedia(options); }
  catch (error) { throw new Error(error.name === "NotFoundError" ? "No " + name + " was found. Plug one in and try again, or record without it." : "The " + name + " couldn’t be used. Allow it for this site in your browser, and close other apps that are using it."); }
}
const voiceOptions = { echoCancellation: true, noiseSuppression: true };

// `screen` false films with the camera alone. With both, the camera is a video of its own, so it can be moved later.
export async function start({ screen: wantScreen = true, microphone, computer, camera }, account, ended) {
  let screen, voice, face, mixer, release;
  const stopAll = () => { for (const stream of [screen, voice, face]) stream?.getTracks().forEach(track => track.stop()); mixer?.close(); release?.(); };
  try {
    if (wantScreen) {
      try {
        screen = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 30, max: 30 } },
          audio: computer && { echoCancellation: false, noiseSuppression: false, autoGainControl: false }, systemAudio: computer ? "include" : "exclude", selfBrowserSurface: "exclude", surfaceSwitching: "include" });
      } catch (error) {
        if (error.name === "NotAllowedError") throw new Error("Nothing was recorded. Choose a screen, window or tab, then Share. On a Mac, your browser may also need Screen Recording turned on in System Settings, Privacy & Security.");
        throw error;
      }
    }
    if (camera) face = await person({ video: { width: { ideal: wantScreen ? 1280 : 1920 }, height: { ideal: wantScreen ? 720 : 1080 }, frameRate: { ideal: 30 }, facingMode: "user" }, audio: !wantScreen && microphone ? voiceOptions : false });
    if (microphone && wantScreen) voice = await person({ audio: voiceOptions });
    const main = screen || face, heard = Boolean(screen?.getAudioTracks().length), inputs = [heard && screen, voice].filter(Boolean), tracks = [...main.getVideoTracks()];
    if (inputs.length) {
      mixer = new AudioContext();
      await mixer.resume();
      const mixed = mixer.createMediaStreamDestination();
      for (const stream of inputs) mixer.createMediaStreamSource(new MediaStream(stream.getAudioTracks())).connect(mixed);
      tracks.push(...mixed.stream.getAudioTracks());
    } else if (!screen) tracks.push(...face.getAudioTracks());
    const id = crypto.randomUUID(), mimeType = kinds.find(kind => MediaRecorder.isTypeSupported(kind));
    // The lock tells other tabs that this recording isn't left over.
    await new Promise(resolve => { if (!navigator.locks) return resolve(); navigator.locks.request(library.lockName(id), () => { resolve(); return new Promise(done => { release = done; }); }); });
    let before = 0, since = performance.now(), problem = null;
    const elapsed = () => (before + (since === null ? 0 : performance.now() - since)) / 1000;
    const write = (stream, recording, name, bits) => {
      const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: bits, audioBitsPerSecond: 160000 }), parts = [];
      recorder.ondataavailable = ({ data }) => {
        if (!data.size) return;
        parts.push(data);
        library.keepPart({ recording, number: parts.length, account, stamp: Date.now(), data }).catch(error => console.warn(error));
      };
      recorder.onerror = event => { problem = event.error; };
      recorder.finished = new Promise(resolve => {
        recorder.onstop = () => {
          const type = (recorder.mimeType || mimeType || "video/webm").split(";")[0];
          resolve(parts.length ? new File(parts, name + " " + day() + (type.includes("mp4") ? ".mp4" : ".webm"), { type }) : null);
        };
      });
      return recorder;
    };
    const recorders = [write(new MediaStream(tracks), id, screen ? "Screen recording" : "Camera recording", 8e6)];
    if (screen && face) recorders.push(write(new MediaStream(face.getVideoTracks()), library.cameraOf(id), "Camera", 3e6));
    const stop = () => { for (const recorder of recorders) if (recorder.state !== "inactive") recorder.stop(); };
    // The browser's own Stop sharing button ends the recording too.
    main.getVideoTracks()[0].onended = stop;
    // When the screen stops by itself, so does the camera.
    recorders[0].addEventListener("stop", stop);
    Promise.all(recorders.map(recorder => recorder.finished)).then(([file, faceFile]) => { stopAll(); ended({ id, problem, file, camera: faceFile }); });
    for (const recorder of recorders) recorder.start(3000);
    since = performance.now();
    return { stop, elapsed, face, quiet: Boolean(computer) && !heard, get paused() { return recorders[0].state === "paused"; },
      pause() {
        const running = recorders[0].state === "recording";
        for (const recorder of recorders) if (recorder.state !== "inactive") recorder[running ? "pause" : "resume"]();
        if (running) { before += performance.now() - since; since = null; } else since = performance.now();
      } };
  } catch (error) { stopAll(); throw error; }
}

// Records a voice while the video plays.
export async function speak() {
  const stream = await person({ audio: voiceOptions }), mimeType = soundKinds.find(kind => MediaRecorder.isTypeSupported(kind)), recorder = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 160000 }), parts = [];
  recorder.ondataavailable = ({ data }) => { if (data.size) parts.push(data); };
  const finished = new Promise(resolve => {
    recorder.onstop = () => {
      stream.getTracks().forEach(track => track.stop());
      const type = (recorder.mimeType || mimeType || "audio/webm").split(";")[0];
      resolve(parts.length ? new File(parts, "Voice " + day() + (type.includes("mp4") ? ".m4a" : ".webm"), { type }) : null);
    };
  });
  await new Promise(resolve => { recorder.onstart = resolve; recorder.start(1000); });
  return { stop() { if (recorder.state !== "inactive") recorder.stop(); return finished; } };
}
