// The page guests sign, usually on an iPad that everyone at an event shares. It needs no account.
// A guest goes from the closed book, to choosing, to making a page, to signing it. Then it closes for the next guest.
import { allPages, button, clock, coverNode, drawStroke, el, inks, pageNode, paper, player, playing, post, quiet, reader, soundBlob } from "../book.js?v=1";
import { add, start, waiting } from "../waiting.js?v=1";

const id = new URLSearchParams(location.search).get("book") || "";
const stage = document.getElementById("stage");
const idle = document.getElementById("idle");
let info; // { open, book, count }
let screen = "";
let prompt = "";
let recording; // Set while the microphone is on.
let leave = () => {}; // Cleans up the screen that is showing.

const icons = {
  note: "M5 27L8 19L22 5L27 10L13 24zM19 8L24 13", drawing: "M16 4a12 12 0 1 0 0 24c3 0 3-2 2-4s0-4 3-4h3c3 0 4-2 4-4c0-7-5-12-12-12M10 13h.01M16 9h.01M22 13h.01M9 19h.01",
  voice: "M16 4a4 4 0 0 0-4 4v8a4 4 0 0 0 8 0V8a4 4 0 0 0-4-4M7 15a9 9 0 0 0 18 0M16 24v4M11 28h10", read: "M16 8C12 5 8 5 4 6v19c4-1 8-1 12 2c4-3 8-3 12-2V6c-4-1-8-1-12 2zM16 8v19"
};
function icon(name) {
  const node = el("span", { className: "icon", "aria-hidden": "true" });
  node.innerHTML = '<svg viewBox="0 0 32 32"><path d="' + icons[name] + '" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  return node;
}

function show(name, ...nodes) {
  leave();
  leave = () => {};
  quiet();
  screen = name;
  stage.className = "screen-" + name;
  stage.replaceChildren(...nodes.filter(Boolean));
  scrollTo(0, 0);
  watch();
}
const top = (back, text = "Back") => el("header", { className: "top" }, button("‹ " + text, back, "plain"),
  back !== cover && button("Start over", cover, "plain"));

// ---- The closed book ----

const pending = () => {
  const { count, problem } = waiting;
  return !count ? "" : (count === 1 ? "1 page is" : count + " pages are") + " waiting on this device" + (problem ? ". " + problem : " until it’s back online.");
};
const updateWaiting = () => { const node = document.getElementById("waiting"); if (node) node.textContent = pending(); };

function cover() {
  const { open, book } = info;
  document.title = book.title;
  document.body.dataset.cover = book.cover;
  const closed = coverNode(book, open ? "button" : "div");
  if (open) {
    closed.type = "button";
    closed.setAttribute("aria-label", "Open " + book.title);
    closed.onclick = () => {
      stayAwake();
      closed.disabled = true;
      closed.classList.add("opening");
      setTimeout(choose, matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 420);
    };
  }
  show("cover", el("div", { className: "closed-book" }, closed),
    el("p", { className: "invite", textContent: open ? "Tap the book to sign it" : "This guest book is closed. Thank you for coming!" }),
    !open && book.read && info.count > 0 && button("Read the book", read, "big"),
    el("p", { id: "waiting", role: "status", textContent: pending() }),
    document.fullscreenEnabled && !document.fullscreenElement && button("Full screen", event => {
      event.currentTarget.remove();
      document.documentElement.requestFullscreen().catch(() => {});
    }, "plain corner"));
}
// Picks up a changed title, or the book being closed, between guests.
async function refresh() {
  try {
    const latest = await post("open", { id });
    const changed = JSON.stringify(latest) !== JSON.stringify(info);
    info = latest;
    if (changed && screen === "cover") cover();
  } catch { /* Keep going with what is already here. */ }
}
setInterval(() => { if (screen === "cover" && !document.hidden) refresh(); }, 60000);

// ---- Choosing ----

function choose() {
  const { book } = info;
  const { prompts } = book;
  prompt = prompts.includes(prompt) ? prompt : prompts[Math.floor(Math.random() * prompts.length)] || "";
  const question = el("p", { className: "question", textContent: prompt });
  const another = prompts.length > 1 && button("Ask me something else", () => {
    prompt = prompts[(prompts.indexOf(prompt) + 1) % prompts.length];
    question.textContent = prompt;
  }, "plain");
  const kinds = { note: ["Write a note", note], drawing: ["Draw a picture", draw], voice: ["Leave a voice message", voice] };
  show("choose", top(cover, "Close the book"), el("div", { className: "open-book" },
    el("section", { className: "sheet welcome" }, el("h1", { textContent: book.title }), book.welcome && el("p", { textContent: book.welcome }),
      prompt && el("div", { className: "ask" }, question, another)),
    el("section", { className: "sheet choices", "aria-label": "How to sign" },
      ...book.kinds.map(kind => {
        const choice = button("", () => kinds[kind][1](), "choice");
        choice.append(icon(kind), kinds[kind][0]);
        return choice;
      }),
      book.read && info.count > 0 && (() => {
        const choice = button("", read, "choice choice-read");
        choice.append(icon("read"), "Read what others left");
        return choice;
      })())));
}
const questionLine = () => prompt && el("p", { className: "question", textContent: prompt });

// ---- A note ----

function note(before = {}) {
  let ink = before.ink ?? 0;
  const text = el("textarea", { maxLength: 1000, value: before.text || "", placeholder: "Write your note here", "aria-label": "Your note" });
  const left = el("p", { className: "hint", role: "status" });
  const next = button("Next", () => sign({ kind: "note", text: text.value, ink }, note), "big");
  const update = () => {
    next.disabled = !text.value.trim();
    left.textContent = text.value.length > 850 ? 1000 - text.value.length + " letters left" : "";
  };
  text.oninput = update;
  text.style.color = inks[ink][1];
  update();
  // The light inks are hard to read as writing.
  const colors = swatches([0, 1, 3, 7, 9], ink, value => { ink = value; text.style.color = inks[ink][1]; });
  show("note", top(choose), el("div", { className: "sheet writing" }, questionLine(), text), el("div", { className: "tools" }, colors, left, next));
  text.focus();
}

function swatches(list, chosen, pick) {
  const group = el("div", { className: "swatches", role: "group", "aria-label": "Color" }, ...list.map(value => {
    const node = button("", () => {
      for (const other of group.children) other.setAttribute("aria-pressed", String(other === node));
      pick(value);
    }, "swatch");
    node.style.setProperty("--ink-color", inks[value][1]);
    node.setAttribute("aria-label", inks[value][0]);
    node.setAttribute("aria-pressed", String(value === chosen));
    return node;
  }));
  return group;
}

// ---- A drawing ----

const NUMBERS = 58000; // Just under what the service accepts.
function draw(before = {}) {
  const strokes = before.strokes || [];
  let ink = 1, width = 10, erasing = false, live, pointer, penUsed = 0, queued, removed = [];
  const canvas = el("canvas", { className: "pad", "aria-label": "Drawing paper. Draw with a finger, a pencil or a mouse." });
  const kept = el("canvas");
  const context = canvas.getContext("2d"), base = kept.getContext("2d");
  const hint = el("p", { className: "hint", role: "status" });
  const next = button("Next", () => sign({ kind: "drawing", strokes }, draw), "big");
  const undo = button("Undo", () => { removed = []; strokes.pop(); rebuild(); }), clear = button("Clear", () => {
    if (removed.length) { strokes.push(...removed); removed = []; }
    else removed = strokes.splice(0);
    rebuild();
  });
  const numbers = () => strokes.reduce((sum, { p }) => sum + p.length + 4, 0);

  function rebuild() {
    base.clearRect(0, 0, ...paper);
    for (const stroke of strokes) drawStroke(base, stroke);
    paint();
    update();
  }
  function update() {
    next.disabled = !strokes.some(({ c }) => c >= 0);
    undo.disabled = !strokes.length;
    clear.disabled = !strokes.length && !removed.length;
    clear.textContent = removed.length ? "Bring it back" : "Clear";
  }
  function paint() {
    queued = undefined;
    context.globalCompositeOperation = "source-over";
    context.clearRect(0, 0, ...paper);
    context.drawImage(kept, 0, 0, ...paper);
    if (live) drawStroke(context, live);
  }
  function size() {
    const shown = canvas.getBoundingClientRect().width;
    if (!shown) return;
    const pixels = Math.min(2400, Math.round(shown * Math.min(devicePixelRatio || 1, 2)));
    for (const [node, target] of [[canvas, context], [kept, base]]) {
      node.width = pixels;
      node.height = Math.round(pixels * paper[1] / paper[0]);
      target.setTransform(pixels / paper[0], 0, 0, pixels / paper[0], 0, 0);
    }
    rebuild();
  }
  const point = event => {
    const box = canvas.getBoundingClientRect();
    return [Math.round((event.clientX - box.left) / box.width * paper[0]), Math.round((event.clientY - box.top) / box.height * paper[1])]
      .map((value, index) => Math.max(0, Math.min(paper[index], value)));
  };
  canvas.onpointerdown = event => {
    if (event.button || pointer !== undefined) return;
    // A hand resting on the glass next to an Apple Pencil shouldn't draw.
    if (event.pointerType === "pen") penUsed = Date.now();
    else if (event.pointerType === "touch" && Date.now() - penUsed < 4000) return;
    if (numbers() > NUMBERS - 2000) { hint.textContent = "This page is full. It’s ready to sign."; return; }
    event.preventDefault();
    removed = [];
    pointer = event.pointerId;
    canvas.setPointerCapture(pointer);
    live = { c: erasing ? -1 : ink, w: erasing ? 60 : width, p: point(event) };
    paint();
  };
  canvas.onpointermove = event => {
    if (event.pointerId !== pointer) return;
    if (event.pointerType === "pen") penUsed = Date.now();
    const moves = event.getCoalescedEvents?.() || [];
    for (const move of moves.length ? moves : [event]) {
      const [x, y] = point(move), { p } = live;
      if (Math.hypot(x - p.at(-2), y - p.at(-1)) >= 3 && p.length < 8000) p.push(x, y);
    }
    queued ||= requestAnimationFrame(paint);
  };
  canvas.onpointerup = canvas.onpointercancel = event => {
    if (event.pointerId !== pointer) return;
    pointer = undefined;
    if (event.type === "pointercancel" && live.p.length < 6) live = undefined;
    else {
      strokes.push(live);
      drawStroke(base, live);
      live = undefined;
    }
    paint();
    update();
  };

  const eraser = button("Eraser", () => {
    erasing = !erasing;
    eraser.setAttribute("aria-pressed", String(erasing));
  }, "toggle");
  eraser.setAttribute("aria-pressed", "false");
  const colors = swatches(inks.map((_, index) => index), ink, value => {
    ink = value;
    if (erasing) eraser.click();
  });
  const sizes = el("div", { className: "sizes", role: "group", "aria-label": "Brush size" }, ...[["Thin", 5], ["Medium", 10], ["Thick", 26]].map(([name, value]) => {
    const node = button("", () => {
      width = value;
      for (const other of sizes.children) other.setAttribute("aria-pressed", String(other === node));
    }, "size");
    node.append(el("i"));
    node.firstChild.style.width = node.firstChild.style.height = 5 + value * .75 + "px";
    node.setAttribute("aria-label", name);
    node.setAttribute("aria-pressed", String(value === width));
    return node;
  }));
  show("draw", top(choose), questionLine(), el("div", { className: "sheet drawing" }, canvas),
    el("div", { className: "tools" }, colors, sizes, el("div", { className: "row" }, eraser, undo, clear), hint, next));
  const sized = new ResizeObserver(size);
  sized.observe(canvas);
  leave = () => sized.disconnect();
}

// ---- A voice message ----

function voice(before) {
  const { seconds: limit } = info.book;
  const time = el("p", { className: "voice-clock", textContent: clock(0) });
  const text = el("p", { className: "voice-help", role: "status", textContent: "Tap the microphone, then talk. You have up to " + (limit < 60 ? limit + " seconds" : limit === 60 ? "1 minute" : limit / 60 + " minutes") + "." });
  const microphone = button("", begin, "microphone");
  microphone.append(icon("voice"));
  microphone.setAttribute("aria-label", "Start recording");
  const area = el("div", { className: "sheet recorder" }, questionLine(), microphone, time, text);
  let gone = false;
  show("voice", top(choose), area);
  leave = () => { gone = true; recording?.cancel(); };
  if (before?.blob) finished(before);

  async function begin() {
    if (recording) return recording.stop();
    if (microphone.disabled) return;
    microphone.disabled = true;
    text.textContent = "Allow the microphone if this device asks.";
    let stream;
    try {
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder !== "function") throw Object.assign(new Error(), { name: "NotFoundError" });
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    } catch (error) {
      microphone.disabled = false;
      text.textContent = error.name === "NotAllowedError" ? "The microphone is turned off for this page. Allow it in the browser’s settings, or go back and write a note."
        : "This device has no microphone that works here. Go back to write or draw instead.";
      return;
    }
    const off = () => { for (const track of stream.getTracks()) track.stop(); };
    if (gone) return off();
    // MP4 plays everywhere. Browsers that can't record it make WebM.
    const type = ["audio/mp4;codecs=mp4a.40.2", "audio/mp4", "audio/webm;codecs=opus", "audio/webm", "audio/ogg"].find(value => MediaRecorder.isTypeSupported(value));
    const recorder = new MediaRecorder(stream, { ...(type && { mimeType: type }), audioBitsPerSecond: 64000 });
    const parts = [], levels = [];
    const audio = new (window.AudioContext || window.webkitAudioContext)();
    const meter = audio.createAnalyser(), heard = new Uint8Array(meter.fftSize = 1024);
    audio.createMediaStreamSource(stream).connect(meter);
    audio.resume().catch(() => {});
    let began, kept = true;
    const ticker = setInterval(() => {
      if (!began) return;
      meter.getByteTimeDomainData(heard);
      const level = Math.min(100, Math.round(heard.reduce((high, value) => Math.max(high, Math.abs(value - 128)), 0) / 128 * 130));
      levels.push(level);
      microphone.style.setProperty("--level", level / 100);
      const passed = (performance.now() - began) / 1000;
      time.textContent = clock(passed);
      if (limit - passed <= 10) text.textContent = Math.max(0, Math.ceil(limit - passed)) + " seconds left";
      if (passed >= limit) recording?.stop();
    }, 100);
    const end = () => {
      clearInterval(ticker);
      off();
      audio.close().catch(() => {});
      recording = undefined;
      microphone.classList.remove("on");
      microphone.setAttribute("aria-label", "Start recording");
    };
    recording = { stop() { if (recorder.state !== "inactive") recorder.stop(); }, cancel() { kept = false; this.stop(); end(); } };
    recorder.ondataavailable = event => { if (event.data.size) parts.push(event.data); };
    recorder.onstart = () => { began = performance.now(); };
    recorder.onerror = () => { kept = false; end(); text.textContent = "The recording stopped by itself. Try again."; };
    recorder.onstop = () => {
      if (!kept) return;
      const seconds = Math.max(1, Math.round((performance.now() - began) / 1000));
      end();
      const blob = new Blob(parts, { type: (recorder.mimeType || type || "audio/mp4").split(";")[0] });
      if (!blob.size) { text.textContent = "Nothing was recorded. Try again."; return; }
      // Forty bars, however long the message is.
      const bars = Math.min(40, levels.length);
      const peaks = Array.from({ length: bars }, (_, index) =>
        Math.max(...levels.slice(Math.floor(index * levels.length / bars), Math.floor((index + 1) * levels.length / bars))));
      finished({ blob, seconds, peaks });
    };
    recorder.start();
    microphone.disabled = false;
    microphone.classList.add("on");
    microphone.setAttribute("aria-label", "Stop recording");
    text.textContent = "Recording. Tap again when you’re done.";
  }

  function finished(message) {
    area.replaceChildren(...[questionLine(), el("p", { className: "voice-help", textContent: "Listen to it, or go on to sign your name." }),
      player(message, async () => message.blob)].filter(Boolean));
    stage.querySelector(".tools")?.remove();
    stage.append(el("div", { className: "tools" }, button("Record again", () => voice()), button("Next", () => sign({ kind: "voice", ...message }, voice), "big")));
  }
}
const letters = blob => new Promise((resolve, reject) => {
  const file = new FileReader();
  file.onload = () => resolve(file.result.slice(file.result.indexOf(",") + 1));
  file.onerror = () => reject(file.error);
  file.readAsDataURL(blob);
});

// ---- Signing ----

let lastName = "";
function sign(made, back) {
  const { book } = info;
  const name = el("input", { maxLength: 60, value: lastName, autocomplete: "off", placeholder: "Your name" });
  const preview = el("div", { className: "preview" });
  const feedback = el("p", { className: "hint", role: "status" });
  preview.append(pageNode({ ...made, prompt }, { sound: async () => made.blob, replays: false }));
  const signature = preview.querySelector(".page-name");
  const update = () => { lastName = name.value; signature.textContent = name.value.trim(); };
  name.oninput = update;
  update();
  const done = el("button", { className: "big", textContent: "Sign the book" });
  const form = el("form", { className: "sheet signing" }, el("label", {}, "Sign your name", name),
    el("p", { textContent: book.read ? "Anyone with this book’s link can see your page." : "The person who made this book will see your page." }), feedback, done);
  form.onsubmit = async event => {
    event.preventDefault();
    if (done.disabled) return;
    done.disabled = true;
    const { blob, ...page } = made;
    try {
      if (blob) Object.assign(page, { type: blob.type, data: await letters(blob) });
      await add(id, { ...page, name: name.value.trim(), prompt });
      thanks(name.value.trim());
    } catch {
      feedback.textContent = "That didn’t work. Try again.";
      done.disabled = false;
    }
  };
  show("sign", top(() => back(made)), el("div", { className: "signing-row" }, preview, form));
}

function thanks(name) {
  lastName = "";
  prompt = "";
  const closed = coverNode(info.book);
  show("thanks", el("div", { className: "closed-book closing" }, closed), el("h1", { textContent: name ? "Thank you, " + name + "!" : "Thank you!", tabIndex: -1 }),
    el("p", { textContent: "Your page is in the book." }), button("Close", cover, "big"));
  stage.querySelector("h1").focus({ preventScroll: true });
  const petals = shower();
  const timer = setTimeout(cover, 7000);
  leave = () => { clearTimeout(timer); petals?.remove(); };
  refresh();
}

// A few falling pieces in the book's own colors.
function shower() {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const box = el("div", { className: "shower", "aria-hidden": "true" }, ...Array.from({ length: 36 }, (_, index) => {
    const piece = el("i"), size = 7 + Math.random() * 9;
    piece.style.cssText = `left:${Math.random() * 100}%;width:${size}px;height:${size * (index % 3 ? 1.6 : 1)}px;background:${inks[[3, 5, 6, 8, 2, 9][index % 6]][1]};` +
      `border-radius:${index % 3 ? "60% 0" : "50%"};animation-delay:${Math.random() * 1.1}s;animation-duration:${2.6 + Math.random() * 1.8}s;--sway:${Math.random() * 160 - 80}px`;
    return piece;
  }));
  document.body.append(box);
  return box;
}

// ---- Reading ----

async function read() {
  const status = el("p", { role: "status", textContent: "Turning to the first page…" });
  const back = info.open ? choose : cover;
  show("read", top(back, info.open ? "Back" : "Close the book"), status);
  try {
    const pages = await allPages(after => post("read", { id, after }));
    if (!status.isConnected) return;
    const node = reader(info.book, pages, { sound: async page => soundBlob(await post("listen", { id, page: page.id })) });
    status.replaceWith(node);
    node.focus({ preventScroll: true });
  } catch (error) { status.textContent = error.message; }
}

// ---- Between guests ----

// Someone who walks away leaves a clean book for the next person.
const QUIET = 120000, NOTICE = 30;
let quietSince = 0, countdown;
function watch() { quietSince = Date.now(); }
for (const type of ["pointerdown", "pointermove", "keydown", "input", "wheel"]) addEventListener(type, watch, { passive: true });
setInterval(() => {
  if (["", "cover", "thanks", "error"].includes(screen) || recording || playing) return watch();
  if (idle.open || Date.now() - quietSince < QUIET) return;
  let left = NOTICE;
  const text = document.getElementById("idle-text");
  const tell = () => { text.textContent = "This page closes in " + left + (left === 1 ? " second" : " seconds") + " so the next guest can sign."; };
  tell();
  idle.showModal();
  countdown = setInterval(() => {
    if (--left > 0) return tell();
    idle.close();
    lastName = "";
    prompt = "";
    cover();
  }, 1000);
}, 1000);
idle.addEventListener("close", () => { clearInterval(countdown); watch(); });
document.getElementById("idle-stay").onclick = () => idle.close();

// Keeps the screen on, where the browser allows it.
let awake;
async function stayAwake() {
  if (awake && !awake.released) return;
  awake = await navigator.wakeLock?.request("screen").catch(() => undefined);
}
document.addEventListener("visibilitychange", () => {
  if (document.hidden) recording?.stop();
  else { stayAwake(); if (screen === "cover") refresh(); }
});

(async function load() {
  try {
    info = await post("open", { id });
    cover();
    start(id, updateWaiting);
  } catch (error) {
    show("error", el("h1", { textContent: "This guest book can’t open" }), el("p", { textContent: error.message }), button("Try again", load, "big"));
  }
})();
