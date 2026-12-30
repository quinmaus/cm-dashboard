// The live camera: shows the paper it sees, and takes one page after another.
import { dots, openPhoto, worker } from "./engine.js";

const byId = id => document.getElementById(id);
const dialog = byId("camera"), video = byId("camera-view"), outline = byId("camera-outline"), note = byId("camera-note"), shutter = byId("camera-take"), light = byId("camera-light"), done = byId("camera-done"), last = byId("camera-last");
export const available = () => Boolean(navigator.mediaDevices?.getUserMedia);
let stream = null, watcher = null, timer = 0, taking = false, onPhoto = null, opening = 0;

const stopStream = () => { stream?.getTracks().forEach(track => track.stop()); stream = null; video.srcObject = null; };
async function connect() {
  const mine = ++opening;
  stopStream();
  shutter.disabled = true;
  light.hidden = true;
  note.textContent = "Starting the camera…";
  const next = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: "environment" }, width: { ideal: 3840 }, height: { ideal: 2160 } } });
  // It was closed while the browser was asking.
  if (mine !== opening || !dialog.open) return next.getTracks().forEach(track => track.stop());
  stream = next;
  video.srcObject = next;
  await video.play().catch(() => {});
  shutter.disabled = taking;
  note.textContent = "Point the camera at the page";
  const track = next.getVideoTracks()[0];
  light.hidden = !track.getCapabilities?.().torch;
  light.ariaPressed = "false";
}

// The video covers the window, so its edges can be outside it.
function onScreen([x, y]) {
  const { clientWidth: wide, clientHeight: high, videoWidth, videoHeight } = video, scale = Math.min(wide / videoWidth, high / videoHeight);
  return [(wide - videoWidth * scale) / 2 + x * videoWidth * scale, (high - videoHeight * scale) / 2 + y * videoHeight * scale];
}
let shown = null, missed = 0;
function draw(corners) {
  if (corners) {
    // Small shakes are smoothed out, and a real move is followed right away.
    const far = shown ? Math.max(...corners.flatMap((corner, at) => corner.map((value, axis) => Math.abs(value - shown[at][axis])))) : 1;
    shown = far > .12 ? corners : corners.map((corner, at) => corner.map((value, axis) => shown[at][axis] + (value - shown[at][axis]) * .5));
    missed = 0;
  } else if (++missed > 3) shown = null;
  outline.setAttribute("points", shown ? shown.map(onScreen).map(point => point.join()).join(" ") : "");
  if (!taking && stream) note.textContent = shown ? "Page found. Hold still and press the button" : "Point the camera at the page";
}
async function look() {
  if (!dialog.open) return;
  try {
    if (stream && video.videoWidth && !taking && !document.hidden) draw((await watcher.ask("find", { picture: dots(video, 240), quick: true }))?.corners);
  } catch (error) { console.warn(error); return; }
  timer = setTimeout(look, 120);
}

// Phones often give a sharper photo than their video, but some never answer.
async function take() {
  const track = stream.getVideoTracks()[0];
  if (video.videoWidth * video.videoHeight < 5e6 && typeof ImageCapture === "function") {
    try {
      const photo = await Promise.race([new ImageCapture(track).takePhoto(), new Promise(resolve => setTimeout(resolve, 2500))]);
      if (photo) return await openPhoto(photo);
    } catch { /* The video is used instead. */ }
  }
  return openPhoto(video);
}
shutter.onclick = async () => {
  if (taking || !stream) return;
  taking = true;
  shutter.disabled = true;
  dialog.classList.add("flash");
  setTimeout(() => dialog.classList.remove("flash"), 200);
  note.textContent = "Taking the photo…";
  try {
    const { count, more } = await onPhoto(await take());
    if (!more) return dialog.close();
    note.textContent = "Page " + count + " added";
    done.textContent = "Done (" + count + ")";
    await new Promise(resolve => setTimeout(resolve, 700));
  } catch (error) {
    note.textContent = error.message;
    await new Promise(resolve => setTimeout(resolve, 2500));
  } finally { taking = false; shutter.disabled = !stream; }
};
light.onclick = async () => {
  const on = light.ariaPressed !== "true";
  try { await stream.getVideoTracks()[0].applyConstraints({ advanced: [{ torch: on }] }); light.ariaPressed = String(on); } catch { light.hidden = true; }
};
export function showLast(url) { last.src = url; last.hidden = false; }
done.onclick = () => dialog.close();
// Phones stop the camera while another app is open.
document.addEventListener("visibilitychange", () => { if (!document.hidden && dialog.open && stream?.getVideoTracks()[0].readyState === "ended") connect().catch(() => dialog.close()); });

// Opens the camera. `photo` gets each photo and answers { count, more }. Resolves when the camera is closed.
export async function open(photo, count = 0) {
  onPhoto = photo;
  shown = null;
  last.hidden = true;
  outline.setAttribute("points", "");
  done.textContent = count ? "Done (" + count + ")" : "Done";
  dialog.showModal();
  const closed = new Promise(resolve => dialog.addEventListener("close", resolve, { once: true }));
  watcher = worker();
  try {
    await connect();
    look();
    await closed;
  } catch (error) {
    dialog.close();
    throw new Error(error.name === "NotAllowedError" ? "The camera is turned off for this site. Allow it in your browser’s settings, or use Choose photos."
      : error.name === "NotFoundError" || error.name === "OverconstrainedError" ? "No camera was found. Use Choose photos instead." : error.name === "NotReadableError" ? "Another app is using the camera. Close it and try again." : "The camera couldn’t start. Use Choose photos instead.");
  } finally {
    opening++;
    clearTimeout(timer);
    stopStream();
    watcher.stop();
  }
}
