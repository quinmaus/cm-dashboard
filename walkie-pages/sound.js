// Records, squeezes and plays voices. Each piece is a tenth of a second at 16,000 samples a second, stored as
// 4-bit IMA ADPCM, which every browser can do: 2 bytes for the first level, 1 for the step, 1 unused, 800 of sound.
const RATE = 16000, SAMPLES = 1600;
export const FRAME = 804;

const STEPS = [7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107, 118, 130, 143, 157, 173, 190,
  209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658, 724, 796, 876, 963, 1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024,
  3327, 3660, 4026, 4428, 4871, 5358, 5894, 6484, 7132, 7845, 8630, 9493, 10442, 11487, 12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767];
const TURNS = [-1, -1, -1, -1, 2, 4, 6, 8];
const within = (value, low, high) => value < low ? low : value > high ? high : value;

// Moves the level and step by one 4-bit code, the same way for both sides.
function follow(state, code) {
  const step = STEPS[state.step];
  let change = step >> 3;
  if (code & 4) change += step;
  if (code & 2) change += step >> 1;
  if (code & 1) change += step >> 2;
  state.level = within(state.level + (code & 8 ? -change : change), -32768, 32767);
  state.step = within(state.step + TURNS[code & 7], 0, 88);
  return state.level;
}

export function squeeze(samples, state, out = new Uint8Array(FRAME), offset = 0) {
  new DataView(out.buffer).setInt16(offset, state.level);
  out[offset + 2] = state.step;
  for (let i = 0; i < SAMPLES; i++) {
    const wanted = within(Math.round((samples[i] || 0) * 32767), -32768, 32767) - state.level;
    const step = STEPS[state.step];
    let size = Math.abs(wanted), code = wanted < 0 ? 8 : 0;
    if (size >= step) { code |= 4; size -= step; }
    if (size >= step >> 1) { code |= 2; size -= step >> 1; }
    if (size >= step >> 2) code |= 1;
    follow(state, code);
    out[offset + 4 + (i >> 1)] |= i & 1 ? code : code << 4;
  }
  return out;
}

export function unsqueeze(data) {
  const frames = Math.floor(data.length / FRAME);
  const samples = new Float32Array(frames * SAMPLES);
  const view = new DataView(data.buffer, data.byteOffset, data.length);
  for (let frame = 0; frame < frames; frame++) {
    const start = frame * FRAME;
    const state = { level: view.getInt16(start), step: Math.min(88, data[start + 2]) };
    for (let i = 0; i < SAMPLES; i++) {
      const pair = data[start + 4 + (i >> 1)];
      samples[frame * SAMPLES + i] = follow(state, i & 1 ? pair & 15 : pair >> 4) / 32768;
    }
  }
  return samples;
}

// iPhones route sound by what the page says it's doing. "playback" also plays with the ring switch off.
const purpose = type => { try { if (navigator.audioSession) navigator.audioSession.type = type; } catch { /* Older iPhones decide for themselves. */ } };

export function createSound() {
  let speaker, volume, next = 0, playing = new Set();
  let input, stream, graph, closing, opening, listener = null;

  // Browsers only allow sound after a click, so this is called from one.
  function start() {
    if (!speaker) {
      speaker = new AudioContext({ sampleRate: RATE, latencyHint: "interactive" });
      volume = speaker.createGain();
      volume.connect(speaker.destination);
    }
    if (!stream) purpose("playback");
    return speaker.resume();
  }

  // Pieces are lined up one after the other. The first waits a moment, so that a late one isn't heard as a gap.
  function play(samples, { live, ended } = {}) {
    if (!speaker || !samples.length) return;
    const now = Math.ceil(speaker.currentTime * RATE);
    let at = now;
    if (live) {
      if (next < now) next = now + RATE * 0.18;
      // After a stall, pieces arrive all at once. Skipping some keeps the talk live.
      else if (next > now + RATE * 3) return;
      at = next;
      next += samples.length;
    }
    const buffer = speaker.createBuffer(1, samples.length, RATE);
    buffer.copyToChannel(samples, 0);
    const source = speaker.createBufferSource();
    source.buffer = buffer;
    source.connect(volume);
    source.start(at / RATE);
    playing.add(source);
    source.onended = () => { playing.delete(source); ended?.(); };
    return () => { try { source.stop(); } catch { /* It has ended. */ } };
  }

  // Short beeps, as [pitch, seconds].
  function beep(...notes) {
    const samples = new Float32Array(Math.round(notes.reduce((total, [, seconds]) => total + seconds, 0) * RATE));
    let start = 0;
    for (const [pitch, seconds] of notes) {
      const length = Math.round(seconds * RATE);
      for (let i = 0; i < length && start + i < samples.length; i++) {
        const edge = Math.min(1, i / 80, (length - i) / 80);
        samples[start + i] = Math.sin(2 * Math.PI * pitch * i / RATE) * 0.16 * edge;
      }
      start += length;
    }
    // A beep after someone's turn waits for the last of their voice.
    if (speaker && next > speaker.currentTime * RATE) play(samples, { live: true });
    else play(samples);
  }

  // Opens the microphone, and keeps it for a while after each turn so that the next one starts at once.
  async function open() {
    clearTimeout(closing);
    if (stream?.getAudioTracks()[0].readyState === "live") return void input.resume();
    return opening ||= openNow().finally(() => { opening = null; });
  }
  async function openNow() {
    close();
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("This browser can’t use a microphone here.");
    purpose("play-and-record");
    try {
      input ||= new AudioContext();
      // Not waited for, because a browser that refuses never answers.
      input.resume();
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      if (!input.ready) input.ready = input.audioWorklet.addModule(new URL("./microphone.js?v=1", import.meta.url));
      await input.ready;
    } catch (error) {
      if (input) input.ready = null;
      close();
      throw new Error({ NotAllowedError: "Your microphone is blocked. Allow it for this site in your browser’s settings to talk. You can still listen.",
        NotFoundError: "No microphone was found. You can still listen.", NotReadableError: "Another app is using your microphone. Close it, then try again." }[error.name]
        || "Your microphone couldn’t be used. You can still listen.");
    }
    const source = input.createMediaStreamSource(stream);
    const low = new BiquadFilterNode(input, { type: "highpass", frequency: 120 });
    const high = new BiquadFilterNode(input, { type: "lowpass", frequency: 6800 });
    const node = new AudioWorkletNode(input, "cm-walkie", { numberOfOutputs: 0, channelCount: 1, channelCountMode: "explicit" });
    node.port.onmessage = ({ data }) => listener?.(data);
    source.connect(low).connect(high).connect(node);
    graph = [source, low, high, node];
  }
  function close() {
    clearTimeout(closing);
    for (const node of graph || []) node.disconnect();
    graph = null;
    for (const track of stream?.getTracks() || []) track.stop();
    stream = null;
    if (speaker) purpose("playback");
  }

  return {
    start, play, beep, open, close,
    get blocked() { return speaker?.state !== "running"; },
    listen(callback) { listener = callback; },
    closeSoon() { clearTimeout(closing); closing = setTimeout(close, 20000); },
    set muted(off) { if (volume) volume.gain.value = off ? 0 : 1; },
    // Stops what is playing now.
    hush() {
      for (const source of playing) try { source.stop(); } catch { /* It has ended. */ }
      next = 0;
    },
    stop() {
      listener = null;
      close();
      speaker?.close();
      input?.close();
      speaker = input = null;
    }
  };
}
