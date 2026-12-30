// Shared by the guest page and the owner's page: covers, drawings, voice messages and the open book.

export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (value === undefined || value === null) continue;
    if (name in node) node[name] = value;
    else node.setAttribute(name, value);
  }
  node.append(...children.filter(child => child !== undefined && child !== null && child !== false));
  return node;
}
export const button = (text, onclick, className = "") => el("button", { type: "button", textContent: text, onclick, className });
export const plural = (count, word) => count.toLocaleString() + " " + word + (count === 1 ? "" : "s");
export const clock = seconds => Math.floor(seconds / 60) + ":" + String(Math.floor(seconds % 60)).padStart(2, "0");
const phone = matchMedia("(max-width: 640px), (pointer: coarse) and (max-height: 500px)");

export async function post(action, value, token) {
  let response;
  try {
    response = await fetch(window.CM_GUESTBOOK_API, { method: "POST", credentials: "omit", referrerPolicy: "no-referrer",
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, value, token, phone: phone.matches }) });
  } catch { throw Object.assign(new Error("Could not reach Guest book. Check your connection and try again."), { offline: true }); }
  if (!response.ok) throw Object.assign(new Error("Could not reach Guest book. Try again."), { offline: true });
  const body = await response.json();
  if (body.error) throw Object.assign(new Error(body.error), body);
  return body;
}
// Loads every page of a book, one group at a time.
export async function allPages(load) {
  const pages = [];
  let after;
  do {
    const group = await load(after);
    pages.push(...group.pages);
    after = group.more;
  } while (after);
  return pages;
}

// ---- Covers ----

// The same picture every time, so a cover doesn't change when it's drawn again.
function scatter(seed) {
  return () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
}
const at = (x, y, turn, size, shape) => `<g transform="translate(${x} ${y}) rotate(${turn}) scale(${size})">${shape}</g>`;
const LEAF = '<path d="M0 0C10-14 30-14 40 0C30 14 10 14 0 0z"/>';
const sprig = leaf => '<path d="M0 0C40-8 90-8 150 0" fill="none" stroke="currentColor" stroke-width="3"/>' +
  [[25, -4, -48], [25, -4, 48], [60, -6, -42], [60, -6, 42], [95, -5, -36], [95, -5, 36], [128, -2, -26], [128, -2, 26], [146, 0, 0]].map(([x, y, turn]) => at(x, y, turn, .8, leaf)).join("");
const bloom = (petal, heart, count = 6) => Array.from({ length: count }, (_, index) =>
  `<ellipse cx="0" cy="-17" rx="11" ry="17" fill="${petal}" transform="rotate(${index * 360 / count})"/>`).join("") + `<circle r="8" fill="${heart}"/>`;
const STAR = '<path d="M0-12L3-3L12 0L3 3L0 12L-3 3L-12 0L-3-3z"/>';
const FLAKE = '<g fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round">' +
  [0, 60, 120, 180, 240, 300].map(turn => `<path d="M0 0V-24M0-14L-6-20M0-14L6-20" transform="rotate(${turn})"/>`).join("") + "</g>";

function sprinkle(seed, count, draw) {
  const random = scatter(seed), items = [];
  // Pieces keep to the edges, so the title stays easy to read.
  while (items.length < count) {
    const x = 20 + random() * 560, y = 20 + random() * 760;
    const turn = random() * 360, size = random();
    if (x < 95 || x > 505 || y < 190 || y > 640) items.push(draw(x, y, turn, size, items.length));
  }
  return items.join("");
}

export const covers = {
  forest: { name: "Forest", art: () => at(70, 95, 32, 1.05, sprig(LEAF)) + at(530, 95, 148, 1.05, sprig(LEAF)) + at(70, 705, -32, 1.05, sprig(LEAF)) + at(530, 705, 212, 1.05, sprig(LEAF)) },
  blush: { name: "Blush", art: () => {
    const corner = '<g fill="#8fa58a" color="#8fa58a">' + at(10, 0, 20, .9, sprig(LEAF)) + at(0, 10, 70, .9, sprig(LEAF)) + "</g>" +
      at(45, 45, 10, 1.75, bloom("#fffaf6", "#d9a441")) + at(118, 32, 30, 1.1, bloom("#e58d93", "#fff1df", 5)) + at(32, 122, 50, 1.2, bloom("#d8727c", "#fff1df", 5));
    return at(48, 48, 0, 1, corner) + at(552, 752, 180, 1, corner);
  } },
  midnight: { name: "Midnight", art: () => sprinkle(11, 46, (x, y, turn, size) => at(x, y, 0, .35 + size * .95, STAR)) +
    '<path d="M320 92a58 58 0 1 0 38 96a48 48 0 1 1-38-96z"/>' },
  confetti: { name: "Confetti", art: () => sprinkle(5, 110, (x, y, turn, size, index) => {
    const color = ["#e8505b", "#f9a826", "#2fb380", "#3a86ff", "#9b5de5", "#ff70a6"][index % 6];
    return at(x, y, turn, .7 + size * .7, index % 3 ? `<rect x="-5" y="-11" width="10" height="22" rx="2" fill="${color}"/>` : `<circle r="7" fill="${color}"/>`);
  }) },
  garden: { name: "Garden", art: () => {
    const colors = [["#f4c95d", "#a45a2a"], ["#fff7ea", "#e8b23a"], ["#e9808b", "#fff1df"], ["#8f9fe0", "#fff1df"], ["#f2a15f", "#7a3d1d"]];
    const random = scatter(9);
    return Array.from({ length: 13 }, (_, index) => {
      const x = 42 + index * 43, y = 640 - random() * 70 - Math.abs(index - 6) * 14, [petal, heart] = colors[index % 5];
      return `<path d="M${x} 800C${x - 12} 740 ${x + 12} ${y + 60} ${x} ${y}" fill="none" stroke="#2f5b38" stroke-width="5"/>` +
        `<g fill="#3e7448">${at(x, 745, index % 2 ? -140 : -40, .9, LEAF)}</g>` + at(x, y, random() * 60, 1.15 + random() * .7, bloom(petal, heart, 5 + index % 3));
    }).join("");
  } },
  linen: { name: "Linen", art: () => '<path d="M200 175h80M320 175h80" stroke="currentColor" stroke-width="2"/>' + at(300, 175, 0, 1.1, STAR) +
    '<path d="M200 640h80M320 640h80" stroke="currentColor" stroke-width="2"/>' + at(300, 640, 0, 1.1, STAR) },
  winter: { name: "Winter", art: () => sprinkle(21, 34, (x, y, turn, size) => `<g opacity="${.45 + size * .55}">${at(x, y, turn, .5 + size * 1.1, FLAKE)}</g>`) },
  sunset: { name: "Sunset", art: () => '<circle cx="300" cy="655" r="120" fill="#ffd27a"/><path d="M0 655h600v145H0z" fill="#5b2a5e"/>' +
    '<g stroke="#ffd27a" stroke-width="5" stroke-linecap="round">' + [[175, 425, 676], [205, 395, 700], [235, 365, 724], [262, 338, 748]].map(([from, to, y]) => `<path d="M${from} ${y}H${to}"/>`).join("") + "</g>" +
    '<g fill="none" stroke="#5b2a5e" stroke-width="4" stroke-linecap="round"><path d="M92 170q14-14 24 0q10-14 24 0M150 125q11-11 19 0q8-11 19 0M455 150q14-14 24 0q10-14 24 0"/></g>' }
};

export function coverNode(book, tag = "div") {
  const node = el(tag, { className: "cover" });
  node.dataset.cover = book.cover;
  // The art is fixed text from this file. The owner's words are only ever set as text.
  const art = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  art.setAttribute("viewBox", "0 0 600 800");
  art.setAttribute("aria-hidden", "true");
  art.innerHTML = (covers[book.cover] || covers.forest).art();
  node.append(art, el("span", { className: "cover-frame" }), el("span", { className: "cover-words" },
    el("span", { className: "cover-small", textContent: "Guest book" }), el("strong", { textContent: book.title || "Untitled" }),
    book.date && el("span", { textContent: book.date })));
  const { length } = book.title || "";
  node.classList.add(length > 45 ? "cover-long" : length > 22 ? "cover-medium" : "cover-short");
  return node;
}

// ---- Drawings ----

// Keep the order, because pages store an ink by its position here.
export const inks = [["Black", "#22303c"], ["Blue", "#2456a6"], ["Sky", "#3f9bd1"], ["Green", "#2f7d4f"], ["Lime", "#8bb63c"],
  ["Yellow", "#eab308"], ["Orange", "#e4742b"], ["Red", "#c9343a"], ["Pink", "#e0679c"], ["Purple", "#7b4bb0"]];
export const paper = [1000, 750];

export function drawStroke(context, { c, w, p }, numbers = p.length) {
  context.globalCompositeOperation = c < 0 ? "destination-out" : "source-over";
  context.strokeStyle = context.fillStyle = c < 0 ? "#000" : inks[c][1];
  context.lineWidth = w;
  context.lineCap = context.lineJoin = "round";
  context.beginPath();
  if (numbers < 6) {
    context.arc(p[0], p[1], w / 2, 0, 7);
    context.fill();
    if (numbers < 4) return;
    context.beginPath();
  }
  context.moveTo(p[0], p[1]);
  for (let index = 2; index < numbers - 2; index += 2) {
    context.quadraticCurveTo(p[index], p[index + 1], (p[index] + p[index + 2]) / 2, (p[index + 1] + p[index + 3]) / 2);
  }
  context.lineTo(p[numbers - 2], p[numbers - 1]);
  context.stroke();
}

export function drawingCanvas(strokes, width = 1400) {
  const canvas = el("canvas", { width, height: width * paper[1] / paper[0] });
  const context = canvas.getContext("2d");
  context.scale(width / paper[0], width / paper[0]);
  for (const stroke of strokes) drawStroke(context, stroke);
  return canvas;
}

// Draws it again from the first stroke. Longer drawings go faster, so none takes more than ten seconds.
function replay(canvas, strokes, done) {
  const context = canvas.getContext("2d"), total = strokes.reduce((sum, { p }) => sum + p.length, 0);
  const time = Math.min(10000, 1200 + total * 6);
  let start, finished = 0;
  context.save();
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.restore();
  const kept = el("canvas", { width: canvas.width, height: canvas.height }), base = kept.getContext("2d");
  base.scale(canvas.width / paper[0], canvas.width / paper[0]);
  requestAnimationFrame(function frame(now) {
    if (!canvas.isConnected) return done();
    let left = Math.min(1, (now - (start ??= now)) / time) * total;
    for (let index = 0; index < finished; index++) left -= strokes[index].p.length;
    while (finished < strokes.length && left >= strokes[finished].p.length) {
      left -= strokes[finished].p.length;
      drawStroke(base, strokes[finished++]);
    }
    context.globalCompositeOperation = "source-over";
    context.clearRect(0, 0, ...paper);
    context.drawImage(kept, 0, 0, ...paper);
    if (finished === strokes.length) return done();
    const numbers = Math.floor(left / 2) * 2;
    if (numbers >= 2) drawStroke(context, strokes[finished], numbers);
    requestAnimationFrame(frame);
  });
}

// ---- Voice messages ----

// One player for the whole page, so two messages never talk over each other.
const speaker = typeof Audio === "function" ? new Audio() : null;
const SILENCE = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=";
let stopPlaying = () => {};
export let playing = false;
export function quiet() { stopPlaying(); }

export function soundBlob({ type, data }) {
  return new Blob([Uint8Array.from(atob(data), letter => letter.charCodeAt(0))], { type });
}

// `load` returns the recording as a Blob, and is only asked once.
export function player({ seconds, peaks }, load) {
  let blob, url, frame;
  const bars = el("span", { className: "voice-bars", "aria-hidden": "true" }, ...(peaks.length ? peaks : [10]).map(peak => {
    const bar = el("i");
    bar.style.height = Math.max(8, peak) + "%";
    return bar;
  }));
  const time = el("span", { className: "voice-time", textContent: clock(seconds) });
  const feedback = el("p", { className: "voice-status", role: "status" });
  const control = button("", toggle, "voice-play");
  const face = on => {
    control.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="' + (on ? "M7 7h10v10H7z" : "M8 5l12 7l-12 7z") + '"/></svg>';
    control.setAttribute("aria-label", on ? "Stop" : "Play voice message, " + clock(seconds));
  };
  face(false);
  const fetched = () => blob ||= load().catch(error => { blob = undefined; throw error; });
  function stop() {
    if (stopPlaying !== stop) return;
    stopPlaying = () => {};
    playing = false;
    cancelAnimationFrame(frame);
    speaker.onended = speaker.onerror = null;
    speaker.pause();
    if (url) URL.revokeObjectURL(url);
    url = undefined;
    face(false);
    time.textContent = clock(seconds);
    for (const bar of bars.children) bar.className = "";
  }
  async function toggle() {
    if (stopPlaying === stop) return stop();
    stopPlaying();
    stopPlaying = stop;
    playing = true;
    face(true);
    feedback.textContent = "";
    // Safari lets a page play sound only straight from a tap, so start silence now and swap in the message.
    speaker.src = SILENCE;
    speaker.play().catch(() => {});
    try {
      const sound = await fetched();
      if (stopPlaying !== stop) return;
      speaker.src = url = URL.createObjectURL(sound);
      speaker.onended = stop;
      speaker.onerror = () => { stop(); feedback.textContent = "This device can’t play this recording."; };
      await speaker.play();
      frame = requestAnimationFrame(function tick() {
        // Some recordings don't say how long they are, so go by the time measured while recording.
        const part = speaker.currentTime / seconds;
        time.textContent = clock(speaker.currentTime);
        [...bars.children].forEach((bar, index) => { bar.className = index / bars.children.length < part ? "on" : ""; });
        frame = requestAnimationFrame(tick);
      });
    } catch (error) {
      if (stopPlaying !== stop) return;
      stop();
      feedback.textContent = error.name === "NotAllowedError" ? "Ready. Tap play again." : error.name === "NotSupportedError" ? "This device can’t play this recording." : error.message;
    }
  }
  const node = el("div", { className: "voice" }, control, bars, time, feedback);
  // Fetching early means the message starts as soon as it's tapped.
  node.prepare = () => { fetched().catch(() => {}); };
  return node;
}

// ---- Pages ----

const day = value => new Date(value).toLocaleDateString(undefined, { dateStyle: "long" });

// One page of the book. `sound` loads a voice message's recording.
export function pageNode(page, { sound, replays = true, dated = true } = {}) {
  const { kind, name, prompt } = page;
  let body, extra;
  if (kind === "note") {
    body = el("p", { className: "page-note", textContent: page.text });
    body.style.color = inks[page.ink][1];
    const { length } = page.text, lines = page.text.split("\n").length;
    body.classList.add(length > 550 || lines > 14 ? "tiny" : length > 260 || lines > 9 ? "small" : length > 90 || lines > 5 ? "medium" : "large");
  } else if (kind === "drawing") {
    const canvas = drawingCanvas(page.strokes, 1000);
    canvas.className = "page-drawing";
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", "Drawing" + (name ? " by " + name : ""));
    body = canvas;
    if (replays) {
      extra = button("Watch it being drawn", () => {
        extra.disabled = true;
        replay(canvas, page.strokes, () => { extra.disabled = false; });
      }, "page-replay");
    }
  } else body = player(page, () => sound(page));
  const node = el("article", { className: "leaf page page-" + kind, "aria-label": "Page by " + (name || "a guest") },
    prompt && el("p", { className: "page-prompt", textContent: prompt }), el("div", { className: "page-body" }, body, extra),
    el("footer", {}, el("span", { className: "page-name", textContent: name || "A guest" }), dated && page.at && el("time", { textContent: day(page.at) })));
  node.prepare = body.prepare;
  return node;
}

export function titlePage(book, count) {
  return el("article", { className: "leaf page-title" }, el("span", { className: "cover-small", textContent: "Guest book" }), el("h2", { textContent: book.title }),
    book.date && el("p", { textContent: book.date }), el("p", { className: "page-count", textContent: count ? "Signed by " + plural(count, "guest") : "No pages yet" }));
}

// The open book: two pages side by side, or one on a narrow screen.
export function reader(book, pages, { sound, tools } = {}) {
  const narrow = matchMedia("(max-width: 760px), (orientation: portrait) and (max-width: 900px)");
  // The title page comes first, so a spread starts at an even number.
  let place = 0;
  const count = pages.length + 1;
  const spread = el("div", { className: "spread" });
  spread.dataset.cover = book.cover;
  const where = el("p", { className: "reader-place", role: "status" });
  const back = button("‹", () => turn(-1), "reader-turn"), next = button("›", () => turn(1), "reader-turn");
  back.setAttribute("aria-label", "Previous pages");
  next.setAttribute("aria-label", "Next pages");
  const node = el("div", { className: "reader", tabIndex: -1 }, el("div", { className: "reader-row" }, back, spread, next), where);
  const step = () => narrow.matches ? 1 : 2;

  function slot(index) {
    if (index >= count) return el("div", { className: "slot" }, el("div", { className: "leaf page-blank" }));
    const leaf = index ? pageNode(pages[index - 1], { sound }) : titlePage(book, pages.length);
    leaf.prepare?.();
    const page = pages[index - 1];
    if (page?.hidden) leaf.classList.add("is-hidden");
    return el("div", { className: "slot" }, leaf, page && tools && el("div", { className: "page-tools" }, ...tools(page)));
  }
  function draw(direction) {
    quiet();
    place = Math.max(0, Math.min(place, count - 1));
    if (step() === 2) place -= place % 2;
    spread.classList.toggle("single", step() === 1);
    spread.replaceChildren(...(step() === 2 ? [slot(place), slot(place + 1)] : [slot(place)]));
    if (direction) (direction > 0 ? spread.lastChild : spread.firstChild).firstChild.classList.add(direction > 0 ? "turn-on" : "turn-back");
    back.disabled = !place;
    next.disabled = place + step() >= count;
    const first = Math.max(1, place), last = Math.min(place + step() - 1, pages.length);
    where.textContent = !pages.length ? "" : !last ? "Title page" : (first === last ? "Page " + first : "Pages " + first + " and " + last) + " of " + pages.length;
  }
  function turn(direction) {
    if (direction < 0 ? !place : place + step() >= count) return;
    place += direction * step();
    draw(direction);
  }
  node.addEventListener("keydown", event => {
    if (event.key === "ArrowRight") turn(1);
    else if (event.key === "ArrowLeft") turn(-1);
  });
  let start;
  spread.addEventListener("touchstart", event => { start = event.touches.length === 1 ? [event.touches[0].clientX, event.touches[0].clientY] : null; }, { passive: true });
  spread.addEventListener("touchend", event => {
    if (!start) return;
    const x = event.changedTouches[0].clientX - start[0], y = event.changedTouches[0].clientY - start[1];
    if (Math.abs(x) > 50 && Math.abs(x) > 2 * Math.abs(y)) turn(x < 0 ? 1 : -1);
  }, { passive: true });
  const resize = () => node.isConnected ? draw() : narrow.removeEventListener("change", resize);
  narrow.addEventListener("change", resize);
  node.redraw = () => draw();
  node.go = index => { place = index; draw(); };
  draw();
  return node;
}
