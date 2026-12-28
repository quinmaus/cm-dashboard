"use strict";

// Checks tickets at the door. The person who runs the event opens it in the Door tab, and helpers
// open it from the door link, which needs no account. Keeps working when the connection drops.
window.cmDoor = (() => {
  const { el, button, plural, post, clock, day, time, spaced, work } = cmBox;
  // The same as readCode in boxoffice/model.js.
  const readCode = value => value.slice(0, 200).toUpperCase().replace(/[^0-9A-Z]/g, "").replace(/[IL]/g, "1").replace(/O/g, "0");
  const plain = value => value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

  let sound;
  function signal(good) {
    navigator.vibrate?.(good ? 80 : [120, 80, 120]);
    // Browsers allow sound only after a tap, such as “Scan tickets”.
    if (sound?.state !== "running") return;
    const tone = sound.createOscillator(), volume = sound.createGain(), now = sound.currentTime;
    tone.frequency.value = good ? 880 : 220;
    volume.gain.setValueAtTime(.18, now);
    volume.gain.exponentialRampToValueAtTime(.001, now + (good ? .18 : .45));
    tone.connect(volume).connect(sound.destination);
    tone.start(now);
    tone.stop(now + .5);
  }

  // Finds QR codes in the camera's picture. Phones without their own reader use jsQR.
  let loading;
  async function reader() {
    if (window.BarcodeDetector && (await BarcodeDetector.getSupportedFormats().catch(() => [])).includes("qr_code")) {
      const detector = new BarcodeDetector({ formats: ["qr_code"] });
      return async video => (await detector.detect(video))[0]?.rawValue;
    }
    await (loading ||= new Promise((resolve, reject) => {
      document.head.append(el("script", { src: "jsqr.js?v=1", onload: resolve, onerror: () => { loading = undefined; reject(new Error("The scanner couldn’t load. Check your connection and try again.")); } }));
    }));
    const canvas = el("canvas"), paper = canvas.getContext("2d", { willReadFrequently: true });
    return async video => {
      const scale = Math.min(1, 640 / Math.max(video.videoWidth, video.videoHeight));
      canvas.width = Math.round(video.videoWidth * scale);
      canvas.height = Math.round(video.videoHeight * scale);
      paper.drawImage(video, 0, 0, canvas.width, canvas.height);
      return jsQR(paper.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height)?.data;
    };
  }

  // Draws the door into `host`. Returns a function that stops it.
  function mount(host, { id, key }) {
    const waitingKey = "cm-boxoffice.door." + id;
    let list = [], event, rev, stopped = false, offline = false, camera, busy = false;
    // Check-ins made without a connection: {ticket, at}. They are kept until the service has them.
    let waiting = [];
    try { waiting = JSON.parse(localStorage.getItem(waitingKey)) || []; } catch { /* None are kept. */ }
    const keep = () => { try { localStorage.setItem(waitingKey, JSON.stringify(waiting)); } catch { /* They stay in memory. */ } };

    const feedback = el("p", { role: "status", className: "box-status", textContent: "Opening the guest list…" });
    const title = el("div", { className: "door-title" });
    const connection = el("p", { className: "door-offline", role: "status", hidden: true });
    const figure = el("strong"), bar = el("progress", { max: 1, value: 0, "aria-label": "Guests who are here" });
    const result = el("div", { className: "door-result", role: "status", "aria-live": "assertive", hidden: true });
    const video = el("video", { muted: true, playsInline: true, "aria-label": "Camera" });
    const screen = el("div", { className: "door-camera", hidden: true }, video, el("span", { className: "door-frame", "aria-hidden": "true" }));
    const scan = button("Scan tickets", () => camera ? stopCamera() : startCamera(), "primary door-scan");
    const light = button("Light", async () => {
      const on = light.getAttribute("aria-pressed") !== "true";
      try {
        await camera.stream.getVideoTracks()[0].applyConstraints({ advanced: [{ torch: on }] });
        light.setAttribute("aria-pressed", String(on));
      } catch { feedback.textContent = "This phone’s light can’t be turned on here."; }
    });
    light.hidden = true;
    const search = el("input", { type: "search", autocomplete: "off", autocapitalize: "characters", spellcheck: false, placeholder: "Name or code" });
    const found = el("ul", { className: "door-list" });
    const main = el("div", { hidden: true },
      el("section", { className: "card door-card" }, title, connection, el("p", { className: "door-count" }, figure), bar,
        result, screen, el("div", { className: "box-actions" }, scan, light), feedback),
      el("section", { className: "card" }, el("form", { onsubmit: submitted => {
        submitted.preventDefault();
        const code = readCode(search.value);
        if (code.length !== 10) return;
        check(code);
        search.value = "";
        drawFound();
      } }, el("label", { className: "box-field" }, "No code to scan? Find them here", search)), found));
    const opening = el("p", { role: "status", textContent: "Opening the guest list…" });
    host.replaceChildren(opening, main);
    search.oninput = () => drawFound();

    const active = () => list.filter(ticket => !ticket.returned);
    function drawCount() {
      const all = active(), here = all.filter(ticket => ticket.used).length;
      figure.textContent = here.toLocaleString("en-US") + " of " + plural(all.length, "guest") + (all.length === 1 ? " is" : " are") + " here";
      bar.max = all.length || 1;
      bar.value = here;
      connection.hidden = !offline && !waiting.length;
      connection.textContent = offline ? "No connection. Keep going: tickets are checked against the list on this device" + (waiting.length ? ", and " + plural(waiting.length, "check-in") + " will be sent later." : ".")
        : "Sending " + plural(waiting.length, "check-in") + "…";
    }
    const about = ticket => [event.kinds > 1 && ticket.type, ticket.of > 1 && "Ticket " + ticket.number + " of " + ticket.of].filter(Boolean).join(" · ");
    function drawFound() {
      const words = plain(search.value).split(/\s+/).filter(Boolean), code = readCode(search.value);
      if (!words.length) return found.replaceChildren();
      const matches = active().filter(ticket => words.every(word => plain(ticket.name).includes(word)) || code.length >= 3 && ticket.code.startsWith(code));
      found.replaceChildren(...matches.slice(0, 30).map(ticket => el("li", {},
        el("div", {}, el("strong", { textContent: ticket.name }), el("p", { textContent: [about(ticket), ticket.used ? "In at " + clock(ticket.used) : spaced(ticket.code)].filter(Boolean).join(" · ") })),
        ticket.used ? Object.assign(button("Undo", () => undo(ticket)), { ariaLabel: "Undo check-in: " + ticket.name })
          : Object.assign(button("Check in", () => check(ticket.code), "primary"), { ariaLabel: "Check in " + ticket.name + (ticket.of > 1 ? ", ticket " + ticket.number : "") }))),
      ...(matches.length > 30 ? [el("li", { textContent: "Keep typing to see the other " + (matches.length - 30) + "." })] : []),
      ...(matches.length ? [] : [el("li", { textContent: "Nobody by that name or code." })]));
    }
    const redraw = () => { drawCount(); drawFound(); };

    // Puts check-ins that are still waiting on top of the list from the service.
    function overlay() {
      for (const { ticket, at } of waiting) {
        const item = list.find(({ id }) => id === ticket);
        if (item && !item.used) item.used = at;
      }
    }

    function showResult(kind, heading, lines, ...actions) {
      result.hidden = false;
      result.className = "door-result door-" + kind;
      result.replaceChildren(el("span", { className: "door-mark", "aria-hidden": "true", textContent: { good: "✓", used: "!", bad: "✕" }[kind] }),
        el("div", {}, el("strong", { textContent: heading }), ...lines.filter(Boolean).map(line => el("p", { textContent: line })),
          actions.some(Boolean) && el("div", { className: "box-actions" }, ...actions)));
      signal(kind === "good");
    }

    async function admit(ticket, at = Date.now()) {
      let reply;
      // Once the connection is gone, nobody waits for it. The list is tried again every 15 seconds.
      if (!offline) {
        try { reply = await post("check-in", { id, key, ticket: ticket.id, at }, undefined, 5000); }
        catch (error) {
          if (!error.offline) throw error;
          offline = true;
        }
      }
      if (!reply) {
        if (ticket.used) return { result: "used", used: ticket.used };
        waiting.push({ ticket: ticket.id, at });
        keep();
        reply = { result: "in", used: at };
      }
      if (reply.used) ticket.used = reply.used;
      if (reply.result === "returned") ticket.returned = Date.now();
      return reply;
    }

    async function check(text) {
      if (busy) return;
      busy = true;
      feedback.textContent = "";
      const code = readCode(text);
      try {
        let ticket = list.find(item => item.code === code);
        // Someone may have taken their ticket a moment ago.
        if (!ticket && code.length === 10) {
          await refresh();
          ticket = list.find(item => item.code === code);
        }
        if (!ticket) return showResult("bad", "Not a ticket for this event", [offline ? "It may be newer than the list on this device, because there’s no connection." : "Check the date and the name of the event on their ticket."]);
        const reply = ticket.returned ? { result: "returned" } : await admit(ticket);
        if (stopped) return;
        if (reply.result === "in") {
          const others = active().filter(item => item.party === ticket.party && !item.used);
          const rest = others.length && button("Let in the other " + (others.length > 1 ? others.length : "one") + " too", () => work(rest, "", async () => {
            for (const other of others) await admit(other);
            showResult("good", "Come in", [ticket.name, plural(others.length + 1, "ticket") + " checked in"]);
            redraw();
          }, feedback));
          showResult("good", "Come in", [ticket.name, about(ticket)], rest);
        } else if (reply.result === "used") showResult("used", "Already used", [ticket.name, about(ticket), "It was checked in at " + clock(reply.used) + "."]);
        else if (reply.result === "returned") showResult("bad", "This ticket was given back or canceled", [ticket.name]);
        else showResult("bad", "Not a ticket for this event", []);
        redraw();
      } catch (error) { showResult("bad", "Couldn’t check this ticket", [error.message]); }
      finally { busy = false; }
    }

    async function undo(ticket) {
      feedback.textContent = "";
      const queued = waiting.findIndex(item => item.ticket === ticket.id);
      try {
        if (queued >= 0) {
          waiting.splice(queued, 1);
          keep();
        } else await post("check-out", { id, key, ticket: ticket.id });
        ticket.used = null;
        result.hidden = true;
      } catch (error) { feedback.textContent = error.message; }
      redraw();
    }

    // Sends what is waiting, then gets the list if anything in it changed.
    async function sync() {
      while (waiting.length) {
        const [item] = waiting;
        const reply = await post("check-in", { id, key, ticket: item.ticket, at: item.at }, undefined, 6000);
        waiting = waiting.filter(other => other !== item);
        keep();
        // Our own earlier try may have arrived even though its answer didn't.
        const name = list.find(ticket => ticket.id === item.ticket)?.name || "Someone";
        if (reply.result === "used" && Math.abs(reply.used - item.at) > 1000) feedback.textContent = name + "’s ticket was used twice: at " + clock(reply.used) + " at another door, and at " + clock(item.at) + " here.";
        if (reply.result === "returned") feedback.textContent = name + "’s ticket had been given back before you let them in.";
      }
      const fresh = await post("door", { id, key, rev }, undefined, 10000);
      if (!fresh.tickets) return;
      ({ rev, event, tickets: list } = fresh);
      overlay();
    }
    let running;
    const refresh = () => running ||= (async () => {
      try {
        await sync();
        offline = false;
        if (stopped) return;
        drawTitle();
        opening.hidden = true;
        main.hidden = false;
        if (feedback.textContent === "Opening the guest list…") feedback.textContent = "";
        redraw();
      } catch (error) {
        if (stopped) return;
        offline = Boolean(error.offline);
        if (event && offline) return drawCount();
        if (event && !error.shut && !error.turnedOff) { feedback.textContent = error.message; return; }
        stopCamera();
        main.hidden = true;
        opening.hidden = false;
        opening.replaceChildren(error.message + " ", button("Try again", () => { opening.textContent = "Opening the guest list…"; refresh(); }));
      } finally { running = undefined; }
    })();
    function drawTitle() {
      const { starts, at } = event;
      // Someone testing the scanner early, or opening an old link, should notice.
      const near = Math.abs(at.starts - Date.now()) < 43200000 || at.starts < Date.now() && (at.ends || at.starts) > Date.now() - 43200000;
      title.replaceChildren(el("h2", { textContent: event.title }), el("p", { textContent: day(starts) + ", " + time(starts) + (event.place ? " · " + event.place : "") }),
        ...(near ? [] : [el("p", { className: "door-date", textContent: at.starts > Date.now() ? "This event hasn’t started. Tickets you check in now count as used." : "This event is over." })]));
    }

    async function startCamera() {
      feedback.textContent = "Starting the camera…";
      try { sound ||= new AudioContext(); sound.resume().catch(() => {}); } catch { /* It works without sound. */ }
      const mine = camera = {};
      const gone = () => stopped || camera !== mine;
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error("This browser can’t use the camera. Type the code or the name instead.");
        const [read, stream] = await Promise.all([reader(), navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: "environment", width: { ideal: 1280 }, height: { ideal: 720 } } })
          .then(stream => { mine.stream = stream; return stream; })]);
        if (gone()) return stream.getTracks().forEach(track => track.stop());
        video.srcObject = stream;
        screen.hidden = false;
        scan.textContent = "Stop scanning";
        light.hidden = !stream.getVideoTracks()[0].getCapabilities?.().torch;
        light.setAttribute("aria-pressed", "false");
        await video.play();
        feedback.textContent = "Point the camera at the code on a ticket.";
        navigator.wakeLock?.request("screen").then(lock => { if (gone()) lock.release(); else mine.lock = lock; }).catch(() => {});
        let last = "", seen = 0;
        (async function look() {
          if (gone()) return;
          const text = video.readyState >= 2 && !document.hidden ? await read(video).catch(() => "") : "";
          if (gone()) return;
          // A ticket held in front of the camera counts once, until it has been away for a moment.
          if (text && !busy) {
            if (text !== last || Date.now() - seen > 2000) check(text);
            last = text;
            seen = Date.now();
          }
          setTimeout(look, 120);
        })();
      } catch (error) {
        if (camera !== mine) return;
        stopCamera();
        feedback.textContent = { NotAllowedError: "The camera is blocked. Allow it for this site in your browser’s settings, or type the code or the name instead.",
          NotFoundError: "This device has no camera. Type the code or the name instead.", NotReadableError: "Another app is using the camera. Close it and try again." }[error.name] || error.message;
      }
    }
    function stopCamera() {
      camera?.stream?.getTracks().forEach(track => track.stop());
      camera?.lock?.release().catch(() => {});
      camera = undefined;
      video.srcObject = null;
      screen.hidden = true;
      light.hidden = true;
      scan.textContent = "Scan tickets";
      feedback.textContent = "";
    }

    const timer = setInterval(() => { if (!document.hidden && !busy) refresh(); }, 15000);
    const back = () => { if (!document.hidden) refresh(); };
    document.addEventListener("visibilitychange", back);
    addEventListener("online", back);
    refresh();
    return () => {
      stopped = true;
      stopCamera();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", back);
      removeEventListener("online", back);
    };
  }

  return { mount };
})();

(() => {
  const id = new URLSearchParams(location.search).get("door");
  if (id === null) return;
  const host = cmBox.openPublic();
  document.title = "Door | Box office";
  cmDoor.mount(host, { id, key: location.hash.slice(1) });
  addEventListener("hashchange", () => location.reload());
})();
