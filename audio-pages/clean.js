// Takes steady background noise, such as a fan or hiss, out of a voice. It learns the noise from the
// quietest moments, then turns down whatever isn't clearly louder than that, one pitch at a time.
// Runs as a worker, so the page stays quick.
const SIZE = 1024, HOP = 256, HALF = SIZE / 2, KEEP = .07;
const frameWindow = Float32Array.from({ length: SIZE }, (_, i) => Math.sin(Math.PI * i / SIZE)); // Used twice, and four frames overlap.
const cosines = Float32Array.from({ length: HALF }, (_, i) => Math.cos(2 * Math.PI * i / SIZE)), sines = Float32Array.from({ length: HALF }, (_, i) => Math.sin(2 * Math.PI * i / SIZE));
const flipped = Uint16Array.from({ length: SIZE }, (_, i) => { let out = 0; for (let bit = 1; bit < SIZE; bit <<= 1) { out = out << 1 | (i & bit ? 1 : 0); } return out; });

export function transform(re, im) {
  for (let i = 0; i < SIZE; i++) { const j = flipped[i]; if (j > i) { let hold = re[i]; re[i] = re[j]; re[j] = hold; hold = im[i]; im[i] = im[j]; im[j] = hold; } }
  for (let half = 1; half < SIZE; half <<= 1) {
    const jump = HALF / half;
    for (let from = 0; from < SIZE; from += half * 2) for (let k = 0; k < half; k++) {
      const c = cosines[k * jump], s = sines[k * jump], a = from + k, b = a + half, x = re[b] * c + im[b] * s, y = im[b] * c - re[b] * s;
      re[b] = re[a] - x; im[b] = im[a] - y; re[a] += x; im[a] += y;
    }
  }
}

export function clean(sides, progress = () => {}) {
  const length = sides[0].length, frames = Math.ceil(length / HOP) + 3, re = new Float32Array(SIZE), im = new Float32Array(SIZE), power = new Float32Array(HALF + 1);
  // Left and right go through together as the two parts of one number, and are always turned down alike.
  const load = frame => {
    const from = (frame - 3) * HOP;
    for (let i = 0; i < SIZE; i++) { re[i] = (sides[0][from + i] || 0) * frameWindow[i]; im[i] = sides[1] ? (sides[1][from + i] || 0) * frameWindow[i] : 0; }
    transform(re, im);
    for (let k = 0; k <= HALF; k++) { const other = (SIZE - k) % SIZE; power[k] = (re[k] ** 2 + im[k] ** 2 + re[other] ** 2 + im[other] ** 2) / 2; }
  };
  const energy = new Float32Array(frames);
  for (let frame = 0; frame < frames; frame++) for (let i = Math.max(0, (frame - 3) * HOP), last = Math.min(length, (frame - 3) * HOP + SIZE); i < last; i++) energy[frame] += sides[0][i] ** 2 + (sides[1] ? sides[1][i] ** 2 : 0);
  // Complete silence says nothing about the noise.
  const order = [...energy.keys()].filter(frame => energy[frame] > 1e-7 && frame > 3 && frame < frames - 4).sort((a, b) => energy[a] - energy[b]);
  const out = sides.map(() => new Float32Array(length));
  if (order.length < 20) { sides.forEach((side, at) => out[at].set(side)); return out; }
  const quiet = order.slice(0, Math.min(400, Math.max(10, Math.floor(order.length * .08)))), noise = new Float32Array(HALF + 1);
  for (const frame of quiet) { load(frame); for (let k = 0; k <= HALF; k++) noise[k] += power[k] / quiet.length; }
  // Music and other sounds without pauses have no noise to learn, so they are left mostly alone.
  const apart = energy[order[Math.floor(order.length * .9)]] / energy[quiet.at(-1)], strength = Math.min(1, Math.max(0, (Math.log10(apart) - .5) / .7));
  const held = new Float32Array(HALF + 1).fill(1), wanted = new Float32Array(HALF + 1);
  for (let frame = 0; frame < frames; frame++) {
    load(frame);
    for (let k = 0; k <= HALF; k++) wanted[k] = Math.max(KEEP, 1 - 5 * noise[k] / ((power[Math.max(0, k - 1)] + power[k] * 2 + power[Math.min(HALF, k + 1)]) / 4 + 1e-20));
    for (let k = 0; k <= HALF; k++) {
      // Rumble below voices goes too.
      const near = k < 2 ? 0 : (wanted[Math.max(0, k - 1)] + wanted[k] * 2 + wanted[Math.min(HALF, k + 1)]) / 4;
      held[k] = near > held[k] ? held[k] + (near - held[k]) * .7 : Math.max(near, held[k] * .82);
      const gain = 1 - strength * (1 - held[k]), other = (SIZE - k) % SIZE;
      re[k] *= gain; im[k] *= gain;
      if (other !== k) { re[other] *= gain; im[other] *= gain; }
    }
    // Going back is the same sum with the two parts swapped.
    transform(im, re);
    const from = (frame - 3) * HOP;
    for (let i = Math.max(0, -from), last = Math.min(SIZE, length - from); i < last; i++) {
      out[0][from + i] += re[i] * frameWindow[i] / SIZE / 2;
      if (out[1]) out[1][from + i] += im[i] * frameWindow[i] / SIZE / 2;
    }
    if (frame % 2000 === 0) progress(frame / frames);
  }
  return out;
}

if (typeof WorkerGlobalScope !== "undefined" && self instanceof WorkerGlobalScope) self.onmessage = ({ data }) => {
  const sides = clean(data, share => self.postMessage({ share }));
  self.postMessage({ sides }, sides.map(side => side.buffer));
};
