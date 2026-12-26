// Plays the mix. It is made a little ahead of what is heard, by the same code that makes the finished file.
import { RATE, BLOCK, Master } from "./mix.js";

const STEP = 20 * BLOCK; // About a tenth of a second.
export function player({ moved, stopped }) {
  let context, made = { parts: [], length: 0 }, time = 0, playing = false, onward = false, began = 0, start = 0, master, next = 0, queue = new Set(), timer, frame;
  function ready() {
    context ||= new AudioContext({ sampleRate: RATE, latencyHint: "interactive" });
    if (context.state !== "running") context.resume();
    return context;
  }
  const delay = () => context.outputLatency || context.baseLatency || 0;
  const now = () => Math.max(start, start + context.currentTime - began - delay());
  function fill() {
    // Hidden tabs are only given a turn once a second.
    const until = context.currentTime + (document.hidden ? 3 : .45);
    while (playing && next < until && (onward || master.at < made.length)) {
      const buffer = context.createBuffer(2, STEP, RATE), node = context.createBufferSource();
      master.read(STEP / BLOCK).forEach((side, at) => buffer.copyToChannel(side, at));
      node.buffer = buffer;
      node.connect(context.destination);
      node.start(next);
      node.onended = () => { queue.delete(node); node.disconnect(); };
      queue.add(node);
      next += STEP / RATE;
    }
  }
  function silence() { for (const node of queue) { node.onended = null; node.stop(); node.disconnect(); } queue.clear(); }
  function launch(from) {
    silence();
    // On a whole sample, so the pieces meet exactly.
    began = Math.ceil((context.currentTime + .06) * RATE) / RATE;
    start = Math.round(from * RATE) / RATE;
    master = new Master(made, Math.round(from * RATE));
    next = began;
    fill();
  }
  function step() {
    if (!playing) return;
    time = now();
    if (!onward && time >= made.length / RATE) { time = made.length / RATE; return pause(); }
    moved(time);
    frame = requestAnimationFrame(step);
  }
  // `endless` keeps going past the last sound, for recording. Returns when it starts on the sound card's clock.
  function play(endless = false) {
    ready();
    if (playing) return began;
    if (!endless && !made.length) return;
    if (!endless && time > made.length / RATE - .05) time = 0;
    playing = true;
    onward = endless;
    launch(time);
    timer = setInterval(() => { fill(); if (document.hidden && !onward && now() >= made.length / RATE) step(); }, 100);
    stopped(false);
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(step);
    return began;
  }
  function pause() {
    if (!playing) return;
    playing = false;
    clearInterval(timer);
    cancelAnimationFrame(frame);
    silence();
    moved(time);
    stopped(true);
  }
  document.addEventListener("visibilitychange", () => { if (playing) fill(); });
  return { play, pause, ready, delay,
    get time() { return time; }, get playing() { return playing; }, get context() { return context; },
    seek(to) { time = Math.max(0, to); if (playing) launch(time); moved(time); },
    use(plan) { made = plan; if (playing) launch(time = now()); },
    clear() { pause(); made = { parts: [], length: 0 }; time = 0; } };
}
