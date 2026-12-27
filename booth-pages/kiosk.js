// The booth itself, on an iPad or another device with a camera. Nobody signs in here: the link is enough.
import { button, dress, el, fullScreen, link, newKey, plural, post, qrCode, stayAwake, upload, wait } from "./common.js";
import { dealer } from "./dares.js";
import { drawItem, props } from "./props.js";
import { applyFilter, cover, cssFilter, drawStrip, filters, layouts, themes } from "./strip.js";

const pens = { "#ffffff": "White", "#1c1c22": "Black", "#ff3b5c": "Red", "#ffd23f": "Yellow", "#3a86ff": "Blue" };
// How long a screen waits for a touch before the next guests get a fresh start.
const idle = { pick: 45, review: 150, share: 60 };

export async function kiosk(code) {
  const page = document.getElementById("show");
  page.className = "kiosk";
  const cacheKey = "cm-booth." + code;
  let booth, open = true, stream, audio, deal, filter, photos = [], items = [];

  // The live picture stays in one <video>, because some iPads pause a camera that moves between elements.
  const video = el("video", { muted: true, playsInline: true, autoplay: true, className: "kiosk-video", "aria-hidden": "true" });
  const screen = el("div", { className: "kiosk-screen" });
  const queueNote = el("p", { className: "kiosk-queue", role: "status" });
  const flash = el("div", { className: "kiosk-flash" });
  page.replaceChildren(video, screen, queueNote, flash);
  page.addEventListener("contextmenu", event => event.preventDefault());

  // ---- Settings ----

  // Returns whether anything changed.
  async function refresh() {
    const before = JSON.stringify([booth, open]);
    try {
      const result = await post("booth", { code });
      ({ booth, open } = result);
      try { localStorage.setItem(cacheKey, JSON.stringify(result)); } catch { /* It works without a copy. */ }
    } catch (error) {
      // Without internet, the booth carries on with the settings it had.
      if (error.retry && !booth) {
        try { ({ booth, open } = JSON.parse(localStorage.getItem(cacheKey))); } catch { /* There is no copy yet. */ }
      }
      if (!error.retry || !booth) throw error;
    }
    if (JSON.stringify([booth, open]) === before) return false;
    dress(page, themes[booth.theme]);
    document.title = booth.title;
    deal = dealer(booth);
    return true;
  }

  // ---- Strips waiting to be sent ----
  // They stay on this device until the service has them, so bad party Wi-Fi never loses one.

  const store = new Promise((resolve, reject) => {
    const request = indexedDB.open("cm-booth", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("strips", { keyPath: "strip" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  // Used when a browser doesn't allow storage, such as in private browsing.
  const loose = new Map();
  async function stored(mode, run) {
    const shelf = (await store).transaction("strips", mode).objectStore("strips");
    return new Promise((resolve, reject) => {
      const request = run(shelf);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }
  async function keep(strip) {
    try { await stored("readwrite", shelf => shelf.put(strip)); } catch { loose.set(strip.strip, strip); }
  }
  const waiting = async () => [...await stored("readonly", shelf => shelf.getAll()).catch(() => []), ...loose.values()];

  let sending = false, again = false;
  const sent = new Set();
  async function send() {
    if (sending) { again = true; return; }
    sending = true;
    let left = 0, problem = "";
    try {
      do {
        again = false;
        left = 0;
        for (const { image, small, ...strip } of await waiting()) {
          try {
            await upload({ ...strip, image: new Blob([image], { type: "image/jpeg" }), small: new Blob([small], { type: "image/jpeg" }) });
            await stored("readwrite", shelf => shelf.delete(strip.strip)).catch(() => {});
            loose.delete(strip.strip);
            sent.add(strip.strip);
          } catch (error) {
            left++;
            if (!error.retry) problem = error.message;
          }
        }
      } while (again);
    } finally { sending = false; }
    queueNote.textContent = left ? plural(left, "strip") + " waiting to be sent. " + (problem || "This happens by itself when the internet is back.") : "";
    onsent();
  }
  let onsent = () => {};
  setInterval(send, 20000);
  addEventListener("online", send);

  // ---- Camera and sound ----

  async function startCamera(deviceId) {
    stream?.getTracks().forEach(track => track.stop());
    const size = { width: { ideal: 1920 }, height: { ideal: 1440 } };
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("This browser can’t use the camera here. Try Safari or Chrome.");
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { ...size, ...(deviceId ? { deviceId: { exact: deviceId } } : { facingMode: "user" }) } });
    } catch (error) {
      if (error.name === "OverconstrainedError" && deviceId) return startCamera();
      throw new Error({ NotAllowedError: "The camera is blocked. Allow it for this site in the browser’s settings, then reload the page.",
        NotFoundError: "This device doesn’t have a camera.", NotReadableError: "Another app is using the camera. Close it, then try again." }[error.name]
        || "The camera didn’t start. Reload the page and try again.");
    }
    const track = stream.getVideoTracks()[0];
    // A camera facing away from people isn't shown like a mirror.
    video.classList.toggle("away", track.getSettings().facingMode === "environment");
    video.srcObject = stream;
    await video.play();
    // iPads stop the camera when they sleep.
    track.onended = () => { startCamera(deviceId).catch(error => { queueNote.textContent = error.message; }); };
  }
  document.addEventListener("visibilitychange", () => { if (!document.hidden && stream) video.play().catch(() => {}); });

  function tone(pitch, length, volume = .15, type = "sine") {
    if (!audio || !booth.sound) return;
    const source = audio.createOscillator(), gain = audio.createGain(), now = audio.currentTime;
    source.type = type;
    source.frequency.value = pitch;
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(.0001, now + length);
    source.connect(gain).connect(audio.destination);
    source.start();
    source.stop(now + length);
  }
  function click() {
    tone(1900, .05, .2, "square");
    setTimeout(() => tone(900, .08, .2, "square"), 70);
  }

  // ---- Screens ----

  // Each new screen stops the timers of the one before it.
  let turn = 0, resting;
  function show(name, ...nodes) {
    turn++;
    clearInterval(resting);
    onsent = () => {};
    page.dataset.screen = name;
    video.style.filter = "";
    video.style.clipPath = "";
    screen.className = "kiosk-screen " + name;
    screen.replaceChildren(...nodes.filter(Boolean));
    return turn;
  }
  // Goes back to the start when nobody touches the screen, after a warning they can stop.
  let touched = Date.now();
  page.addEventListener("pointerdown", () => { touched = Date.now(); }, true);
  page.addEventListener("keydown", () => { touched = Date.now(); }, true);
  function rest(seconds, warning) {
    touched = Date.now();
    resting = setInterval(() => {
      const left = Math.ceil(seconds - (Date.now() - touched) / 1000);
      warning(left);
      if (left <= 0) start();
    }, 500);
  }

  function trouble(message, action) {
    show("setup", el("div", { className: "kiosk-card" }, el("h1", { textContent: booth?.title || "Photo booth" }),
      el("p", { role: "alert", textContent: message }), action || button("Try again", () => location.reload(), "big")));
  }

  function setup() {
    const note = el("p", { role: "status" });
    const turnOn = button("Turn on the camera", async () => {
      turnOn.disabled = true;
      note.textContent = "Allow the camera when your browser asks.";
      try {
        const Sound = window.AudioContext || window.webkitAudioContext;
        audio ||= Sound && new Sound();
        audio?.resume();
        let saved;
        try { saved = localStorage.getItem("cm-booth.camera"); } catch { /* The front camera is used. */ }
        await startCamera(saved);
        ready();
      } catch (error) {
        note.textContent = error.message;
        turnOn.disabled = false;
      }
    }, "big");
    show("setup", el("div", { className: "kiosk-card" }, el("h1", { textContent: booth.title }),
      el("p", { textContent: "Set up this device as the photo booth. Prop it up at eye level, plug it in, and stand about an arm’s length or two away." }), turnOn, note));
  }

  async function ready() {
    const cameras = (await navigator.mediaDevices.enumerateDevices()).filter(device => device.kind === "videoinput");
    const note = el("p", { role: "status" });
    const current = stream.getVideoTracks()[0].getSettings().deviceId;
    const choice = el("select", { onchange: async () => {
      try {
        await startCamera(choice.value);
        localStorage.setItem("cm-booth.camera", choice.value);
      } catch (error) { note.textContent = error.message; }
    } }, ...cameras.map((camera, index) => new Option(camera.label || "Camera " + (index + 1), camera.deviceId, false, camera.deviceId === current)));
    show("ready", el("div", { className: "kiosk-card low" }, el("p", { textContent: "Check that everyone fits in the picture." }),
      cameras.length > 1 && el("label", {}, "Camera ", choice), note,
      button("Start the booth", () => { fullScreen(); stayAwake(); start(); }, "big")));
  }

  // The screen between groups. Nothing from the last group shows here.
  function start() {
    photos = [];
    items = [];
    filter = booth.filters[0];
    const here = show("start");
    const draw = () => {
      if (!open) return screen.replaceChildren(el("div", { className: "kiosk-card" }, el("h1", { textContent: booth.title }), el("p", { textContent: "The photo booth is closed. Thanks for coming!" })));
      const { cells } = layouts[booth.layout];
      const go = button("", booth.filters.length > 1 ? pick : () => shoot(), "kiosk-go");
      go.append(el("span", { className: "kiosk-title", textContent: booth.title }), booth.caption && el("span", { className: "kiosk-caption", textContent: booth.caption }),
        el("span", { className: "big", textContent: "Tap to start" }),
        el("span", { className: "kiosk-small", textContent: plural(cells.length, "photo") + ", then your strip goes to your phone. The host gets a copy"
          + (booth.wall ? ", and it may show on the party screen." : " too.") }));
      screen.replaceChildren(go);
    };
    draw();
    // Picks up changes the host made, such as closing the booth. A closed booth keeps checking.
    const check = () => refresh().then(changed => { if (changed && here === turn) { filter = booth.filters[0]; draw(); } })
      .catch(error => { if (here === turn) trouble(error.message); });
    check();
    resting = setInterval(check, 60000);
    send();
  }

  function pick() {
    const chips = booth.filters.map(name => {
      const chip = button(filters[name].title, () => {
        filter = name;
        video.style.filter = cssFilter(name);
        for (const other of chips) other.setAttribute("aria-pressed", String(other === chip));
      }, "chip");
      chip.setAttribute("aria-pressed", String(name === filter));
      return chip;
    });
    show("pick", el("h2", { textContent: "Pick a look" }), el("div", { className: "kiosk-bar" },
      el("div", { className: "kiosk-chips" }, ...chips), button("Take photos", () => shoot(), "big")));
    video.style.filter = cssFilter(filter);
    rest(idle.pick, () => {});
  }

  // Dims what the strip will cut off, so nobody gets cropped out.
  function frame({ width, height }) {
    const fit = () => {
      const across = innerWidth, down = innerHeight, scale = Math.min(across / width, down / height);
      const side = (across - width * scale) / 2, top = (down - height * scale) / 2;
      video.style.clipPath = "inset(" + top + "px " + side + "px)";
    };
    fit();
    return fit;
  }

  // Takes what is inside the frame above. The saved photo isn't mirrored, so words on shirts read the right way.
  function snap({ width, height }) {
    const across = innerWidth, down = innerHeight;
    const [left, top, seenWidth, seenHeight] = cover(video, across, down);
    const fit = Math.min(seenWidth / width, seenHeight / height);
    const canvas = el("canvas", { width, height });
    canvas.getContext("2d").drawImage(video, left + (seenWidth - width * fit) / 2, top + (seenHeight - height * fit) / 2, width * fit, height * fit, 0, 0, width, height);
    applyFilter(canvas, filter);
    return canvas;
  }

  // Takes every photo, or only the one being taken again.
  async function shoot(only) {
    const { cells } = layouts[booth.layout];
    const places = only === undefined ? cells.map((_, index) => index) : [only];
    // Never the first photo, so people have seen how the countdown works.
    const surprise = booth.surprise && places.length > 1 ? 1 + Math.floor(Math.random() * (places.length - 1)) : -1;
    const dare = el("p", { className: "kiosk-dare" }), count = el("p", { className: "kiosk-count", role: "timer" });
    const tray = el("div", { className: "kiosk-tray" }, ...cells.map((_, index) => photos[index] && index !== only ? thumb(photos[index]) : el("span", { textContent: index + 1 })));
    const here = show("shoot", dare, count, tray);
    video.style.filter = cssFilter(filter);
    const fit = frame(cells[0]);
    addEventListener("resize", fit);
    try {
      for (const place of places) {
        const text = deal();
        dare.textContent = text || (places.length > 1 ? "Photo " + (place + 1) + " of " + cells.length : "Get ready");
        dare.classList.remove("in");
        void dare.offsetWidth;
        dare.classList.add("in");
        count.textContent = "";
        // Time to read the dare before the countdown.
        await wait(text ? 1900 : 900);
        for (let left = booth.countdown; left > 0; left--) {
          if (here !== turn) return;
          count.textContent = left;
          count.classList.remove("in");
          void count.offsetWidth;
          count.classList.add("in");
          tone(left === 1 ? 880 : 587, .16);
          await wait(1000);
          if (place === surprise && left > 1) break;
        }
        if (here !== turn) return;
        photos[place] = snap(cells[place]);
        click();
        count.textContent = place === surprise ? "Surprise!" : "";
        count.classList.toggle("words", place === surprise);
        flash.classList.remove("on");
        void flash.offsetWidth;
        flash.classList.add("on");
        tray.children[place].replaceWith(thumb(photos[place]));
        await wait(place === surprise ? 1500 : 900);
        count.classList.remove("words");
      }
    } finally { removeEventListener("resize", fit); }
    if (here === turn) review(only ?? 0);
  }
  const thumb = photo => {
    const canvas = el("canvas", { width: 160, height: Math.round(160 * photo.height / photo.width) });
    canvas.getContext("2d").drawImage(photo, 0, 0, canvas.width, canvas.height);
    return canvas;
  };

  // ---- Stickers, drawing and keeping the strip ----

  function review(first = 0) {
    const layout = layouts[booth.layout];
    const base = el("canvas");
    drawStrip(base, booth, photos);
    const one = layout.cells.length === 1;
    const stage = el("canvas", { className: "kiosk-stage" }), mini = el("canvas", { className: "kiosk-mini", width: layout.width / 2, height: layout.height / 2 });
    let place = first, view, chosen, pen = "", done = [];

    function draw() {
      const paper = stage.getContext("2d"), scale = stage.width / view.width;
      paper.setTransform(scale, 0, 0, scale, -view.x * scale, -view.y * scale);
      paper.drawImage(base, 0, 0);
      for (const item of items) drawItem(paper, item);
      if (chosen) {
        paper.save();
        paper.translate(chosen.x, chosen.y);
        paper.rotate(chosen.turn);
        paper.setLineDash([12, 10]);
        paper.lineWidth = 4;
        const half = chosen.size * .56;
        paper.strokeStyle = "#000";
        paper.strokeRect(-half, -half, half * 2, half * 2);
        paper.lineDashOffset = 11;
        paper.strokeStyle = "#fff";
        paper.strokeRect(-half, -half, half * 2, half * 2);
        paper.restore();
      }
      const little = mini.getContext("2d");
      little.setTransform(.5, 0, 0, .5, 0, 0);
      little.drawImage(base, 0, 0);
      for (const item of items) drawItem(little, item);
      if (!one) {
        const cell = layout.cells[place];
        little.strokeStyle = themes[booth.theme].stage.button;
        little.lineWidth = 16;
        little.strokeRect(cell.x - 4, cell.y - 4, cell.width + 8, cell.height + 8);
      }
      for (const control of adjust.children) control.disabled = !chosen;
      undo.disabled = !done.length;
    }
    function look(index) {
      place = index;
      chosen = undefined;
      const cell = layout.cells[place], pad = 40;
      view = one ? { x: 0, y: 0, width: layout.width, height: layout.height }
        : { x: cell.x - pad, y: cell.y - pad, width: cell.width + pad * 2, height: cell.height + pad * 2 };
      stage.width = 1200;
      stage.height = Math.round(1200 * view.height / view.width);
      stage.style.setProperty("--ratio", view.width / view.height);
      draw();
    }
    // Every change can be undone, one at a time.
    const remember = () => { done.push(structuredClone(items)); if (done.length > 40) done.shift(); };

    const point = (canvas, event, area) => {
      const box = canvas.getBoundingClientRect();
      return [area.x + (event.clientX - box.left) / box.width * area.width, area.y + (event.clientY - box.top) / box.height * area.height];
    };
    // One finger moves a sticker or draws. Two fingers resize and turn it.
    const fingers = new Map();
    let grip, stroke, moved = false;
    const spread = () => {
      const [[ax, ay], [bx, by]] = [...fingers.values()];
      return { size: Math.hypot(bx - ax, by - ay), turn: Math.atan2(by - ay, bx - ax), x: (ax + bx) / 2, y: (ay + by) / 2 };
    };
    const hold = () => {
      grip = chosen && (fingers.size > 1 ? { ...spread(), item: { ...chosen } } : fingers.size ? { x: [...fingers.values()][0][0], y: [...fingers.values()][0][1], item: { ...chosen } } : undefined);
    };
    stage.onpointerdown = event => {
      if (fingers.size > 1) return;
      stage.setPointerCapture(event.pointerId);
      const at = point(stage, event, view);
      fingers.set(event.pointerId, at);
      if (!booth.stickers) return;
      if (pen) {
        if (fingers.size > 1) return;
        remember();
        items.push(stroke = { color: pen, points: [at] });
      } else {
        if (fingers.size === 1) {
          moved = false;
          chosen = items.findLast(item => item.prop && Math.hypot(item.x - at[0], item.y - at[1]) < item.size * .55);
        }
        hold();
      }
      draw();
    };
    stage.onpointermove = event => {
      if (!fingers.has(event.pointerId)) return;
      const at = point(stage, event, view);
      fingers.set(event.pointerId, at);
      if (stroke) stroke.points.push(at.map(Math.round));
      else if (grip) {
        if (!moved) { moved = true; remember(); }
        const now = fingers.size > 1 ? spread() : { x: at[0], y: at[1] };
        chosen.x = Math.min(layout.width, Math.max(0, grip.item.x + now.x - grip.x));
        chosen.y = Math.min(layout.height, Math.max(0, grip.item.y + now.y - grip.y));
        if (fingers.size > 1) {
          chosen.size = Math.min(1400, Math.max(60, grip.item.size * now.size / grip.size));
          chosen.turn = grip.item.turn + now.turn - grip.turn;
        }
      } else return;
      draw();
    };
    stage.onpointerup = stage.onpointercancel = event => {
      fingers.delete(event.pointerId);
      stroke = undefined;
      hold();
    };
    mini.onclick = event => {
      const [x, y] = point(mini, event, { x: 0, y: 0, width: layout.width, height: layout.height });
      const index = layout.cells.findIndex(cell => x >= cell.x && x <= cell.x + cell.width && y >= cell.y && y <= cell.y + cell.height + 24);
      if (index >= 0) look(index);
    };

    const change = run => () => { remember(); run(); draw(); };
    const undo = button("Undo", () => { items = done.pop() || []; chosen = undefined; draw(); });
    const adjust = el("div", { className: "kiosk-adjust" },
      button("Bigger", change(() => { chosen.size = Math.min(1400, chosen.size * 1.2); })),
      button("Smaller", change(() => { chosen.size = Math.max(60, chosen.size / 1.2); })),
      button("Turn", change(() => { chosen.turn += Math.PI / 12; })),
      button("Remove", change(() => { items = items.filter(item => item !== chosen); chosen = undefined; })));
    const setPen = color => {
      pen = color;
      chosen = undefined;
      for (const other of colors) other.setAttribute("aria-pressed", String(other.dataset.color === pen));
      draw();
    };
    const colors = Object.entries(pens).map(([color, name]) => {
      const node = el("button", { type: "button", className: "kiosk-pen", "aria-label": name + " pen", "aria-pressed": "false", onclick: () => setPen(pen === color ? "" : color) });
      node.dataset.color = color;
      node.style.setProperty("--pen", color);
      return node;
    });
    const stickers = Object.entries(props).map(([prop, { title }]) => {
      const node = el("button", { type: "button", className: "kiosk-sticker", "aria-label": "Add " + title, onclick: () => {
        remember();
        setPen("");
        const cell = layout.cells[place], size = cell.height * .42;
        // Each new sticker lands a little beside the last one.
        const step = items.length % 4 * size * .22;
        items.push(chosen = { prop, x: cell.x + cell.width / 2 + step, y: cell.y + cell.height * .4 + step, size, turn: 0 });
        draw();
      } });
      const canvas = el("canvas", { width: 120, height: 120 });
      drawItem(canvas.getContext("2d"), { prop, x: 60, y: 60, size: 104, turn: 0 });
      node.append(canvas);
      return node;
    });

    const warning = el("p", { className: "kiosk-small", role: "status" });
    const keepIt = button("Keep it", async () => {
      keepIt.disabled = true;
      warning.textContent = "Printing your strip…";
      const here = turn;
      try { await finish(base); }
      catch { if (here === turn) { warning.textContent = "That didn’t work. Try again."; keepIt.disabled = false; } }
    }, "big");
    const mainArea = el("div", { className: "kiosk-work" }, stage,
      booth.stickers && el("div", { className: "kiosk-tools" }, el("div", { className: "kiosk-stickers" }, ...stickers),
        el("div", { className: "kiosk-row" }, el("div", { className: "kiosk-pens" }, ...colors), adjust, undo)));
    show("review", el("h2", { textContent: booth.stickers ? "Make it yours" : "How does it look?" }), mainArea,
      el("div", { className: "kiosk-side" }, !one && mini, !one && el("p", { className: "kiosk-small", textContent: "Tap a photo to work on it." }),
        keepIt, button("Retake this photo", () => shoot(place)), button("Start over", start), warning));
    look(first);
    rest(idle.review, left => { if (!keepIt.disabled) warning.textContent = left <= 20 ? "Still there? Starting over in " + left + "." : ""; });
  }

  const jpeg = (canvas, quality) => new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob.arrayBuffer()) : reject(new Error("No picture")), "image/jpeg", quality));

  async function finish(base) {
    const paper = base.getContext("2d");
    const clean = el("canvas", { width: base.width, height: base.height });
    clean.getContext("2d").drawImage(base, 0, 0);
    const done = clean.getContext("2d");
    for (const item of items) drawItem(done, item);
    const little = el("canvas", { width: 300, height: Math.round(300 * paper.canvas.height / paper.canvas.width) });
    const smallPaper = little.getContext("2d");
    smallPaper.imageSmoothingQuality = "high";
    smallPaper.drawImage(clean, 0, 0, little.width, little.height);
    let image = await jpeg(clean, .9);
    // The service takes up to 1.8 MB.
    for (let quality = .8; image.byteLength > 1700000; quality -= .1) image = await jpeg(clean, quality);
    const strip = newKey(16);
    await keep({ code, strip, layout: booth.layout, image, small: await jpeg(little, .8) });
    share(strip, clean);
    send();
  }

  // ---- Sharing ----

  function share(strip, canvas) {
    canvas.className = "kiosk-print";
    canvas.style.setProperty("--ratio", canvas.width / canvas.height);
    const state = el("p", { className: "kiosk-small", role: "status", textContent: "Sending your strip…" });
    const left = el("p", { className: "kiosk-small" });
    const next = button("Done", start, "big");
    // The strip's link has the booth's id, but not the key that opens the booth.
    show("share", el("div", { className: "kiosk-slot" }, canvas), el("div", { className: "kiosk-card" },
      el("h2", { textContent: "Get it on your phone" }), qrCode(link("strip", code.split("-")[0] + "-" + strip), "QR code that opens your strip"),
      el("p", { textContent: "Point your phone’s camera at the code, then tap the link." }), state, next, left));
    const update = () => {
      state.textContent = sent.has(strip) ? "Your strip is ready." : navigator.onLine && !queueNote.textContent ? "Sending your strip…"
        : "There’s no internet right now. Scan the code anyway, and your strip will show up there later.";
    };
    onsent = update;
    window.cmConfetti?.rain();
    rest(idle.share, time => { left.textContent = time <= 20 ? "Ready for the next group in " + Math.max(time, 0) + "." : ""; });
  }

  // ---- Opening the booth ----

  show("setup", el("div", { className: "kiosk-card" }, el("p", { textContent: "Opening the booth…" })));
  try { await refresh(); }
  catch (error) { return trouble(error.message); }
  send();
  setup();
}
