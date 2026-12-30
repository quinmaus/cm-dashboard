// Plays a beat. It is made a little ahead of what is heard, by the same code that makes the finished file.
import { RATE, BLOCK, LEVELS, Engine, chord, kindOf, sampleSound } from "./beat.js";
import { hit, note } from "./sounds.js";

const STEP = 8 * BLOCK; // About a twentieth of a second, so a change is heard soon after it is made.
export function createPlayer({ moved, stopped }) {
  let context, engine, playing = false, began = 0, next = 0, queue = new Set(), places = [], timer, frame, taps = [];
  function ready() {
    context ||= new AudioContext({ sampleRate: RATE, latencyHint: "interactive" });
    if (context.state !== "running") context.resume();
    return context;
  }
  const heard = () => (context.currentTime - began - (context.outputLatency || context.baseLatency || 0)) * RATE;
  const over = () => engine.done && engine.quiet > RATE / 10;
  function fill() {
    // Hidden tabs are only given a turn once a second.
    const ahead = document.hidden ? 3 : .2;
    while (playing && !over()) {
      if (began && next > context.currentTime + ahead) break;
      const sides = engine.read(STEP), buffer = context.createBuffer(2, STEP, RATE), node = context.createBufferSource();
      sides.forEach((side, at) => buffer.copyToChannel(side, at));
      // The first piece takes longest to make, so the clock starts after it.
      if (!began) next = began = Math.ceil((context.currentTime + .05) * RATE) / RATE;
      node.buffer = buffer;
      node.connect(context.destination);
      node.start(next);
      node.onended = () => { queue.delete(node); node.disconnect(); };
      queue.add(node);
      next += STEP / RATE;
    }
  }
  function silence() { for (const node of queue) { node.onended = null; node.stop(); node.disconnect(); } queue.clear(); }
  function show() {
    const now = heard();
    let place;
    while (places.length && places[0].at <= now) place = places.shift();
    if (place) moved(place);
    if (over() && now >= engine.at - engine.quiet) stop();
  }
  function step() { if (!playing) return; show(); if (playing) frame = requestAnimationFrame(step); }
  // `where` says which loop to repeat, or where in the song to begin.
  function play(beat, where) {
    ready();
    silence();
    clearInterval(timer);
    cancelAnimationFrame(frame);
    places = [];
    began = 0;
    engine = new Engine(beat, { ...where, placed: place => places.push(place) });
    playing = true;
    fill();
    timer = setInterval(() => { fill(); if (document.hidden && playing) show(); }, 40);
    stopped(false);
    frame = requestAnimationFrame(step);
  }
  function stop() {
    if (!playing) return;
    playing = false;
    clearInterval(timer);
    cancelAnimationFrame(frame);
    silence();
    stopped(true);
  }
  document.addEventListener("visibilitychange", () => { if (playing) fill(); });
  // One sound on its own, for trying it out.
  function tap(beat, row, { degree, level = "x" } = {}) {
    ready();
    for (const old of taps) old.gain.setTargetAtTime(0, context.currentTime, .012);
    const kind = kindOf(row), sounds = kind === "notes" ? chord(beat, row, degree ?? 0).map(pitch => note(row.sound, pitch, RATE * .35)) : [kind === "own" ? sampleSound(beat.samples, row.sample) : hit(row.sound)];
    taps = sounds.map(data => {
      const buffer = context.createBuffer(1, data.length, RATE), node = context.createBufferSource(), loud = context.createGain(), side = context.createStereoPanner();
      buffer.copyToChannel(data, 0);
      node.buffer = buffer;
      loud.gain.value = Math.min(1, LEVELS[level] * row.volume * beat.volume * (sounds.length > 1 ? .62 : 1));
      side.pan.value = row.pan;
      node.connect(loud).connect(side).connect(context.destination);
      node.start();
      node.onended = () => side.disconnect();
      return loud;
    });
  }
  return { play, stop, tap, get playing() { return playing; }, get context() { return context; },
    get looping() { return engine?.pattern; }, set looping(id) { if (engine?.pattern) engine.pattern = id; } };
}
