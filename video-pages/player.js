// Plays the project as if it were already one video. Each stretch of a file that is needed now or soon has a video
// element of its own, waiting at the right moment, so that cuts don't pause. The page draws what they show.
import { runs, loudness, ducking, total } from "./timeline.js";

const MOST = 9, SOON = 1.6;
export function player(room, { moved, stopped, failed, painted }) {
  const pool = [];
  let quiet = false, list = [], length = 0, level = () => 1, time = 0, playing = false, before = 0, frame, mixer = null, out, waiting = 0;
  const local = (run, at = time) => Math.min(run.start + Math.max(0, at - run.from) * run.speed, run.start + (run.to - run.from) * run.speed - .001);

  function create() {
    const element = document.createElement("video");
    Object.assign(element, { playsInline: true, preload: "auto", disableRemotePlayback: true });
    const slot = { element, source: null, key: null, want: null };
    element.addEventListener("error", () => { if (slot.source && !slot.source.broken) { slot.source.broken = true; failed(slot.source); } });
    element.addEventListener("seeked", () => { if (slot.want !== null) { const at = slot.want; slot.want = null; element.currentTime = at; } painted(); });
    element.addEventListener("loadeddata", painted);
    room.append(element);
    pool.push(slot);
    return slot;
  }
  function load(slot, source) {
    const url = source.playable || source.url;
    if (slot.url === url) return;
    Object.assign(slot, { source, url, want: null });
    slot.element.src = url;
  }
  // Dragging asks for many moments at once, so only the newest waits.
  function move(slot, at) {
    const { element } = slot;
    if (element.seeking && element.readyState) slot.want = at;
    else if (Math.abs(element.currentTime - at) > .0005) element.currentTime = at;
  }
  function connect(slot) {
    if (!mixer || slot.gain) return;
    try {
      slot.gain = mixer.createGain();
      mixer.createMediaElementSource(slot.element).connect(slot.gain).connect(out);
    } catch (error) { console.warn(error); slot.gain = null; }
  }
  function hear(slot, value) {
    if (slot.gain) slot.gain.gain.setTargetAtTime(value, mixer.currentTime, .012);
    else slot.element.volume = Math.min(1, value);
  }
  // Gives everything that plays now or soon an element, and puts the rest to rest.
  function prepare() {
    const needed = list.filter(run => run.source.kind !== "image" && !run.source.broken && run.to > time - .0005 && run.from < time + SOON && (run.kind === "clip" || run.kind === "layer" || playing)).sort((a, b) => a.from - b.from).slice(0, MOST);
    // At the very end the last frame stays.
    if (!needed.some(run => run.kind === "clip")) { const last = list.findLast(run => run.kind === "clip"); if (last && last.source.kind !== "image" && !last.source.broken && time >= last.to - .0005) needed.unshift(last); }
    const keys = new Set(needed.map(run => run.key));
    for (const run of needed) {
      let slot = pool.find(slot => slot.key === run.key);
      const free = pool.filter(slot => !keys.has(slot.key));
      slot ||= free.find(slot => slot.source === run.source && Math.abs(slot.element.currentTime - local(run)) < 1) || free.find(slot => slot.source === run.source) || (pool.length < MOST ? null : free[0]) || create();
      slot.key = run.key;
      load(slot, run.source);
      connect(slot);
    }
    for (const slot of pool) if (!keys.has(slot.key)) { slot.key = null; if (!slot.element.paused) slot.element.pause(); }
    return needed;
  }
  const slotOf = run => pool.find(slot => slot.key === run.key);
  const active = run => time >= run.from - .0005 && time < run.to - .0005;

  function settle() {
    for (const run of prepare()) {
      const slot = slotOf(run);
      if (!slot.element.paused) slot.element.pause();
      move(slot, active(run) || time >= run.to - .0005 ? local(run) : run.start);
    }
  }
  function seek(to) {
    if (!list.length) return;
    time = Math.min(Math.max(0, to), length);
    if (playing) { for (const slot of pool) slot.jump = true; prepare(); } else settle();
    moved(time);
    painted();
  }
  function refused(error) { if (playing && error.name !== "AbortError") pause(); }
  function step(now) {
    if (!playing) return;
    frame = requestAnimationFrame(step);
    const passed = Math.min(.25, (now - before) / 1000);
    before = now;
    const needed = prepare(), main = needed.find(run => run.kind === "clip" && active(run)), lead = main && slotOf(main), element = lead?.element;
    const stuck = element && !element.ended && (element.seeking || element.readyState < 3 || element.paused);
    waiting = stuck ? waiting + passed : 0;
    if (!stuck) {
      time += passed;
      if (element && !element.ended && !lead.jump) {
        // The picture leads. Small differences are evened out, so that nothing stutters.
        const real = main.from + (element.currentTime - main.start) / main.speed, off = real - time;
        if (Math.abs(off) < .3) time += off * .12; else lead.jump = true;
      }
    }
    if (time >= length - .001) { time = length; pause(); return; }
    for (const run of needed) {
      const slot = slotOf(run), { element } = slot;
      if (!active(run)) { if (!element.paused) element.pause(); if (run.from > time) move(slot, run.start); continue; }
      hear(slot, quiet ? 0 : level(run, time));
      if (slot !== lead && waiting > .25) { if (!element.paused) element.pause(); continue; }
      const at = local(run), off = Math.abs(element.currentTime - at);
      if (element.playbackRate !== run.speed) element.playbackRate = run.speed;
      if (slot.jump || (off > (slot === lead ? .4 : .18) && !element.seeking)) { slot.jump = false; move(slot, at); }
      if (element.paused && !element.ended && !slot.asked) { slot.asked = true; element.play().catch(refused).finally(() => { slot.asked = false; }); }
    }
    moved(time);
    painted();
  }
  function play() {
    if (playing || !list.length) return;
    // Sound goes through a mixer, for fades and for making quiet sound louder. Browsers allow it after a click.
    if (!mixer && window.AudioContext) {
      try { mixer = new AudioContext(); out = mixer.createDynamicsCompressor(); Object.assign(out.threshold, { value: -2 }); out.ratio.value = 20; out.attack.value = .002; out.connect(mixer.destination); } catch (error) { console.warn(error); mixer = null; }
      while (pool.length < 4) create().element.load();
    }
    mixer?.resume().catch(() => {});
    playing = true;
    if (time > length - .05) time = 0;
    for (const slot of pool) slot.jump = false;
    settle();
    stopped(false);
    before = performance.now();
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(step);
  }
  function pause() {
    if (!playing) return;
    playing = false;
    cancelAnimationFrame(frame);
    for (const { element } of pool) element.pause();
    stopped(true);
    seek(time);
  }
  // The picture an item shows now, or null until it is there.
  function frameOf(item) {
    if (item.source.kind === "image") return item.source.picture;
    const run = list.find(run => run.key === item.id || run.clips?.includes(item.id)), element = run && slotOf(run)?.element;
    return element?.readyState >= 2 && element.videoWidth ? { width: element.videoWidth, height: element.videoHeight, draw: (context, ...spot) => context.drawImage(element, ...spot) } : null;
  }
  return { play, pause, seek, frameOf, get time() { return time; }, get playing() { return playing; }, set quiet(value) { quiet = value; }, get settled() { return !pool.some(({ key, element }) => key && (element.seeking || element.readyState < 2)); },
    use(project, to = time) { list = runs(project, true); length = total(project.clips); level = loudness(project, ducking(project)); seek(to); },
    clear() { pause(); list = []; time = 0; for (const slot of pool) { slot.element.removeAttribute("src"); slot.element.load(); slot.element.remove(); slot.gain?.disconnect(); } pool.length = 0; } };
}
