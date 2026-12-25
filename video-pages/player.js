// Plays the clips one after another as if they were already one video. One video element shows the current
// clip while the other waits at the start of the next, so a cut doesn't pause.
import { place, locate, continues, total } from "./timeline.js";

export function player(elements, { moved, stopped, failed }) {
  let clips = [], index = 0, time = 0, playing = false, [front, back] = elements, turn = 0, frame, wanted = null;
  for (const element of elements) {
    element.addEventListener("error", () => { if (element.source) { pause(); failed(element.source); } });
    element.addEventListener("seeked", () => { if (element === front && wanted !== null) { const at = wanted; wanted = null; element.currentTime = at; } });
  }
  const load = (element, source) => {
    if (element.source === source) return;
    element.source = source;
    element.src = source.url;
    if (element === front) wanted = null;
  };
  // Dragging asks for many moments at once, so only the newest waits.
  function go(element, at) {
    if (element === front && element.seeking && element.readyState) wanted = at;
    else if (Math.abs(element.currentTime - at) > .0005) element.currentTime = at;
  }
  const swap = () => { [front, back] = [back, front]; wanted = null; front.hidden = false; back.hidden = true; };
  function ready() {
    let next = index;
    while (continues(clips[next], clips[next + 1])) next++;
    const clip = clips[next + 1];
    if (!clip) return;
    load(back, clip.source);
    back.muted = Boolean(clip.muted);
    go(back, clip.start);
  }
  function peek(source, at) {
    if (front.source !== source && back.source === source) swap();
    load(front, source);
    go(front, at);
  }
  function seek(to) {
    if (!clips.length) return;
    time = Math.min(Math.max(0, to), total(clips));
    const spot = locate(clips, time);
    index = spot.index;
    peek(spot.clip.source, Math.min(spot.at, spot.clip.end - .001));
    front.muted = Boolean(spot.clip.muted);
    moved(time);
    if (playing) { back.pause(); front.play().catch(refused); ready(); }
  }
  function refused(error) { if (playing && error.name !== "AbortError") pause(); }
  function step() {
    if (!playing) return;
    frame = requestAnimationFrame(step);
    if (front.seeking || front.readyState < 2) return;
    const { clip, from, to } = place(clips)[index];
    if (front.currentTime < clip.end - .01 && !front.ended) { time = Math.max(from, Math.min(to, from + front.currentTime - clip.start)); moved(time); return; }
    const next = clips[index + 1];
    if (!next) { time = to; pause(); moved(time); return; }
    index++;
    if (!continues(clip, next) || front.ended) {
      front.pause();
      swap();
      load(front, next.source);
      go(front, next.start);
      front.muted = Boolean(next.muted);
      front.play().catch(refused);
      ready();
    }
    time = to;
    moved(time);
  }
  function play() {
    if (playing || !clips.length) return;
    playing = true;
    stopped(false);
    seek(time > total(clips) - .05 ? 0 : time);
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(step);
  }
  function pause() {
    if (!playing) return;
    playing = false;
    cancelAnimationFrame(frame);
    for (const element of elements) element.pause();
    stopped(true);
  }
  return { play, pause, seek, peek, get time() { return time; }, get playing() { return playing; },
    use(next, to = time) { clips = next; seek(to); },
    clear() { pause(); clips = []; time = 0; for (const element of elements) { element.source = null; element.removeAttribute("src"); element.load(); } } };
}
