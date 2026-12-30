// One open channel: the connection, the talk button and everything around it.
import { createSound, squeeze, unsqueeze, FRAME } from "./sound.js";

export function el(tag, options = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(options)) {
    if (key.includes("-") || key === "role") node.setAttribute(key, value);
    else node[key] = value;
  }
  node.append(...children);
  return node;
}
export const button = (text, onclick, options = {}) => el("button", { type: "button", textContent: text, onclick, ...options });

const LIMIT = 60;
const session = window.cmSession;
const clock = seconds => Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
const loudness = samples => Math.min(1, Math.sqrt(samples.reduce((total, sample) => total + sample * sample, 0) / samples.length) * 5);

// place is { kind: "channel" or "space", id }. create is a new channel's name. guest is { id, name } for someone without an account.
export function openChannel(root, { place, create, guest, leave }) {
  const sound = createSound();
  const link = location.origin + "/?" + (place.kind === "space" ? "space" : "live") + "=" + place.id;
  const beeps = () => cmLayout.setting("beeps") === "on";
  const tapToTalk = () => cmLayout.setting("talk") === "tap";
  let socket, channel, checkIn, retry, misses = 0, renewed = false, stopped = false, on = false, muted = false, lock;
  // What this device is doing: "", "asking" (waiting for the microphone or the server) or "talking".
  let mine = "", held = false, granted = false, ready = false, queue = [], voice, startedAt = 0, ending, pressedAt = 0;
  let talking = null, replay = null, noteTimer;

  const title = el("h2", { textContent: create || "" });
  const connection = el("p", { className: "connection", role: "status", textContent: "Connecting…" });
  const face = el("span", { className: "face" });
  const detail = el("small");
  const talk = el("button", { type: "button", className: "talk", disabled: true }, face, detail);
  const note = el("p", { className: "note", role: "status" });
  const announce = el("p", { className: "unseen", role: "status" });
  const turnOn = el("div", { className: "turn-on card" }, el("p", { textContent: "Turn on your walkie-talkie to hear people and talk to them. Your browser will ask to use your microphone." }),
    button("Turn on", () => power(), { className: "primary" }));
  const mute = button("Turn sound off", () => {
    muted = !muted;
    sound.muted = muted;
    mute.setAttribute("aria-pressed", muted);
    mute.textContent = muted ? "Turn sound on" : "Turn sound off";
    draw();
  }, { "aria-pressed": "false" });
  const people = el("ul", { className: "people" });
  const peopleTitle = el("h3", { textContent: "On the channel" });
  const clips = el("ul", { className: "clips" });
  const clipsEmpty = el("p");
  const invite = invitePanel();
  const options = optionsPanel();
  root.replaceChildren(title, connection,
    el("div", { className: "deck" },
      el("section", { className: "handset", "aria-label": "Talk" }, turnOn, talk, note, announce, el("div", { className: "row" }, mute)),
      el("div", { className: "side" },
        el("section", { className: "card" }, peopleTitle, people),
        el("section", { className: "card" }, el("h3", { textContent: "Recent messages" }), clipsEmpty, clips),
        invite.panel, options.panel)));

  function say(text, stay) {
    clearTimeout(noteTimer);
    note.textContent = text;
    if (!stay) noteTimer = setTimeout(() => { note.textContent = ""; }, 6000);
  }

  // ---- Turning on ----
  // Browsers only play sound after a click, so someone who opened a link has to press Turn on first.
  async function power() {
    on = true;
    turnOn.hidden = true;
    sound.start();
    keepAwake();
    draw();
    // Asks for the microphone now, so the question doesn't interrupt the first message.
    try {
      await sound.open();
      if (!stopped && !mine) sound.closeSoon();
    } catch (error) { if (!stopped) say(error.message, true); }
    if (stopped) sound.stop();
  }
  // A phone that turns its screen off stops hearing the channel.
  async function keepAwake() {
    if (!on || document.hidden) return;
    try { lock = await navigator.wakeLock?.request("screen"); } catch { /* The battery may be low. */ }
    if (stopped) lock?.release();
  }
  function shown() {
    if (document.hidden) return release();
    if (on) sound.start();
    keepAwake();
    if (socket?.readyState > 1) { clearTimeout(retry); connect(); }
  }

  // ---- Talking ----
  const other = () => talking && talking !== me()?.id ? channel?.people.find(({ id }) => id === talking) : null;
  const me = () => channel?.people.find(({ you }) => you);
  const send = data => { if (socket?.readyState === 1) socket.send(data instanceof Uint8Array ? data : JSON.stringify(data)); };

  function press() {
    if (held || !on || talk.disabled) return;
    if (other()) return say(other().name + " is talking. Wait for them to finish.");
    if (ending) finish();
    held = true;
    granted = ready = false;
    queue = [];
    voice = { level: 0, step: 0 };
    mine = "asking";
    pressedAt = Date.now();
    note.textContent = "";
    stopReplay();
    sound.start();
    sound.listen(piece);
    send({ type: "talk" });
    sound.open().then(() => { ready = true; begin(); }, error => { release(); say(error.message, true); });
    draw();
  }
  // Sound is kept from the first moment, and sent once the server says it's this person's turn.
  function piece(samples) {
    if (!mine) return;
    talk.style.setProperty("--level", loudness(samples));
    const packet = new Uint8Array(FRAME + 1);
    packet[0] = 1;
    packet.set(squeeze(samples, voice), 1);
    if (granted) send(packet);
    else if (queue.length < 30) queue.push(packet);
  }
  function begin() {
    if (!granted || !ready || !held || mine === "talking") return;
    mine = "talking";
    startedAt = Date.now();
    navigator.vibrate?.(30);
    draw();
  }
  function release() {
    if (!held) return;
    held = false;
    if (mine === "talking") {
      // The last word is still on its way out of the microphone.
      ending = setTimeout(finish, 180);
      return draw();
    }
    finish();
    if (Date.now() - pressedAt < 400 && !tapToTalk()) say("Hold the button down while you talk.");
  }
  function finish() {
    clearTimeout(ending);
    ending = null;
    held = false;
    mine = "";
    queue = [];
    sound.listen(null);
    sound.closeSoon();
    talk.style.removeProperty("--level");
    send({ type: "done" });
    draw();
  }

  let ignoreClick = false;
  talk.addEventListener("pointerdown", event => {
    if (event.button || !event.isPrimary) return;
    ignoreClick = true;
    if (tapToTalk()) return held ? release() : press();
    // Keeps the turn while the finger slides off the button.
    try { talk.setPointerCapture(event.pointerId); } catch { /* The finger is already up. */ }
    press();
  });
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) talk.addEventListener(type, () => { if (!tapToTalk()) release(); });
  // The click of this press comes right after it, if it comes at all.
  talk.addEventListener("pointerup", () => setTimeout(() => { ignoreClick = false; }, 50));
  // A click with no press before it comes from a screen reader or a switch, which can't hold a button.
  talk.addEventListener("click", () => {
    if (ignoreClick) return;
    if (held) release();
    else press();
  });
  talk.addEventListener("contextmenu", event => event.preventDefault());
  // Space works anywhere on the page, except where it types or presses something else.
  let key = false;
  function keyDown(event) {
    const onButton = event.target === talk;
    if (!(event.key === " " || (onButton && event.key === "Enter")) || event.ctrlKey || event.metaKey || event.altKey) return;
    if (!onButton && event.target.closest?.("input, select, textarea, button, a, summary, dialog, [contenteditable]")) return;
    event.preventDefault();
    if (event.repeat || key) return;
    key = true;
    if (tapToTalk() && held) release();
    else press();
  }
  function keyUp(event) {
    if (!key || ![" ", "Enter"].includes(event.key)) return;
    event.preventDefault();
    key = false;
    if (!tapToTalk()) release();
  }
  const away = () => { key = false; release(); };
  document.addEventListener("keydown", keyDown);
  document.addEventListener("keyup", keyUp);
  window.addEventListener("blur", away);
  document.addEventListener("visibilitychange", shown);

  // ---- Listening ----
  function setTalking(id) {
    if (id === talking) return;
    const before = other();
    talking = id;
    const now = other();
    if (now) {
      stopReplay();
      if (on && beeps()) sound.beep([880, 0.05], [1320, 0.07]);
    } else if (before && on && beeps()) sound.beep([1175, 0.05], [880, 0.08]);
    if (!now) talk.style.removeProperty("--level");
  }
  function hear(data) {
    const kind = data[0];
    if (kind === 1 && on && data.length === FRAME + 1) {
      const samples = unsqueeze(data.subarray(1));
      if (other()) talk.style.setProperty("--level", loudness(samples));
      sound.play(samples, { live: true });
    } else if (kind === 2 && replay && new DataView(data.buffer).getUint32(1) === replay.id && !replay.stop) {
      const current = replay;
      current.stop = sound.play(unsqueeze(data.subarray(5)), { ended: () => { if (replay === current) { replay = null; drawClips(); } } });
      drawClips();
    }
  }
  function stopReplay() {
    const old = replay;
    replay = null;
    old?.stop?.();
    if (old) drawClips();
  }
  function playClip(id) {
    const again = replay?.id === id;
    stopReplay();
    if (again) return;
    if (!on) return say("Press Turn on first.");
    if (muted) mute.click();
    if (mine || other()) return say("Wait until nobody is talking.");
    sound.start();
    replay = { id };
    drawClips();
    send({ type: "play", id });
  }

  // ---- Drawing ----
  function draw() {
    const connected = Boolean(channel) && socket?.readyState === 1;
    const speaker = other();
    const elsewhere = talking && talking === me()?.id && !mine && !ending;
    talk.hidden = !on;
    talk.disabled = !connected;
    talk.dataset.state = !connected ? "off" : mine || (speaker ? "hearing" : elsewhere ? "hearing" : "");
    talk.setAttribute("aria-pressed", String(Boolean(held)));
    const seconds = mine === "talking" ? Math.floor((Date.now() - startedAt) / 1000) : 0;
    const label = !connected ? "Not connected" : mine === "talking" ? "Talk now" : mine ? "One moment…" : speaker ? speaker.name : elsewhere ? "You" : tapToTalk() ? "Tap to talk" : "Hold to talk";
    if (face.textContent !== label) face.textContent = label;
    const small = mine === "talking" ? seconds > LIMIT - 11 ? Math.max(0, LIMIT - seconds) + " seconds left" : clock(seconds)
      : mine || !connected ? "" : speaker ? muted ? "is talking, but your sound is off" : "is talking" : elsewhere ? "are talking on another device"
        : matchMedia("(hover: hover)").matches ? "or use the space bar" : "";
    if (detail.textContent !== small) detail.textContent = small;
    const news = speaker ? speaker.name + " is talking" : mine === "talking" ? "Talk now" : "";
    if (announce.textContent !== news) announce.textContent = news;
    if (mine === "talking" && seconds >= LIMIT && held) {
      release();
      say("A message can be a minute long. Press again to keep going.");
    }
    for (const row of people.children) row.classList.toggle("talking", row.dataset.id === (mine === "talking" ? me()?.id : talking));
  }
  const ticker = setInterval(draw, 250);

  function drawPeople() {
    peopleTitle.textContent = "On the channel (" + channel.people.length + ")";
    people.replaceChildren(...channel.people.map(({ id, name, you, owner, guest: isGuest }) => {
      const row = el("li", {}, el("i", { "aria-hidden": "true" }), el("span", { textContent: name }), " ",
        el("small", { textContent: [you && "You", owner && "Owner", isGuest && "Guest"].filter(Boolean).join(" · ") }));
      row.dataset.id = id;
      if (channel.owner && !channel.space && !you) row.append(button("Remove", () => {
        if (confirm("Remove " + name + " from this channel? They can’t come back with the link.")) send({ type: "remove", person: id });
      }, { "aria-label": "Remove " + name }));
      return row;
    }));
  }
  function drawClips() {
    clipsEmpty.textContent = !channel.keep ? "Messages on this channel aren’t kept."
      : channel.clips.length ? "Everyone on the channel can play these again. Each one is deleted after 24 hours." : "Missed something? The last 30 messages can be played again here for 24 hours.";
    // Rows are kept while they stay the same, so the keyboard doesn't lose its place.
    const old = new Map([...clips.children].map(row => [row.dataset.key, row]));
    const rows = channel.clips.slice().reverse().map(({ id, name, at, ms, you }) => {
      const active = replay?.id === id;
      const length = clock(Math.max(1, Math.round(ms / 1000)));
      const time = new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
      const rowKey = id + ":" + active + ":" + name;
      if (old.has(rowKey)) return old.get(rowKey);
      const row = el("li", {}, button(active ? "Stop" : "Play", () => { playClip(id); clips.querySelector('[data-key^="' + id + ':"] button')?.focus(); }, { "aria-label": (active ? "Stop" : "Play") + " message from " + name + " at " + time }),
        el("span", {}, el("strong", { textContent: you ? "You" : name }), el("small", { textContent: time + " · " + length })));
      if (you || channel.owner) row.append(button("Delete", () => send({ type: "erase", id }), { "aria-label": "Delete message from " + name + " at " + time }));
      row.dataset.key = rowKey;
      return row;
    });
    if (rows.length !== clips.children.length || rows.some((row, index) => clips.children[index] !== row)) clips.replaceChildren(...rows);
  }

  function invitePanel() {
    const address = el("input", { readOnly: true, value: link, "aria-label": "Link to this channel", onfocus: () => address.select() });
    const copy = button("Copy link", async () => {
      try {
        await navigator.clipboard.writeText(link);
        copy.textContent = "Copied";
        setTimeout(() => { copy.textContent = "Copy link"; }, 2000);
      } catch { address.select(); }
    }, { className: "primary" });
    const about = el("p");
    const row = el("div", { className: "row" }, address, copy);
    if (navigator.share) row.append(button("Share…", () => navigator.share({ title: channel.title, url: link }).catch(() => {})));
    const panel = el("details", { className: "card", open: Boolean(create) }, el("summary", { textContent: "Invite people" }), about, row);
    const feedback = el("p", { role: "status" });
    async function post(space, name, control) {
      control.disabled = true;
      try {
        await session.request("spaces-message", { id: space, messageId: crypto.randomUUID(), body: "Talk with me on the walkie-talkie: " + link });
        feedback.textContent = "Posted to " + name + ".";
      } catch (error) { feedback.textContent = error.message; }
      control.disabled = false;
    }
    if (place.kind === "space") {
      const tell = button("Post to this space", () => post(place.id, channel.title, tell));
      panel.append(el("div", { className: "row" }, tell), feedback);
    } else if (!guest) {
      session.request("spaces-list").then(({ spaces }) => {
        if (!spaces.length) return;
        const choice = el("select", { "aria-label": "Group Space" }, new Option("Choose a Group Space", ""), ...spaces.map(space => new Option(space.title, space.id)));
        const tell = button("Post to space", () => {
          if (!choice.value) return void (feedback.textContent = "Choose a Group Space first.");
          post(choice.value, choice.selectedOptions[0].text, tell);
        });
        panel.append(el("div", { className: "row" }, choice, tell), feedback);
      }).catch(() => { /* This person doesn't use Group Spaces. */ });
    }
    return { panel, draw() {
      about.textContent = channel.space ? "Only members of this Group Space can join. This link brings them here."
        : channel.guests ? "Anyone with this link can join and talk. They don’t need an account." : "Anyone who opens this link and signs in can join and talk.";
    } };
  }
  function optionsPanel() {
    const guests = el("input", { type: "checkbox", onchange: () => send({ type: "settings", guests: guests.checked }) });
    const keep = el("input", { type: "checkbox", onchange: () => {
      if (!keep.checked && channel.clips.length && !confirm("Stop keeping messages, and delete the ones that are here now?")) return void (keep.checked = true);
      send({ type: "settings", keep: keep.checked });
    } });
    const name = el("input", { maxLength: 40, required: true, "aria-label": "Channel name", autocomplete: "off" });
    const rename = el("form", { className: "row", onsubmit: event => {
      event.preventDefault();
      if (name.value.trim()) send({ type: "settings", title: name.value });
      name.blur();
    } }, name, el("button", { type: "submit", textContent: "Rename" }));
    const guestRow = el("label", { className: "check" }, guests, "Let people without an account join with the link");
    const remove = button("Delete channel", () => {
      if (confirm("Delete “" + channel.title + "” for everyone? This can’t be undone.")) send({ type: "delete" });
    });
    const panel = el("details", { className: "card", hidden: true }, el("summary", { textContent: "Channel settings" }), rename, guestRow,
      el("label", { className: "check" }, keep, "Keep messages for 24 hours, so people can play them again"), remove);
    return { panel, draw() {
      panel.hidden = !channel.owner;
      rename.hidden = guestRow.hidden = remove.hidden = channel.space;
      guests.checked = channel.guests;
      keep.checked = channel.keep;
      if (document.activeElement !== name) name.value = channel.title;
    } };
  }

  function show() {
    title.textContent = channel.title;
    document.title = channel.title + " | Walkie-talkie";
    connection.textContent = "";
    setTalking(channel.talking);
    drawPeople();
    drawClips();
    invite.draw();
    options.draw();
    draw();
  }

  // ---- The connection ----
  function connect() {
    socket = new WebSocket("wss://walkie-api.charlesmaus.com/" + place.kind + "/" + place.id);
    socket.binaryType = "arraybuffer";
    const current = socket;
    const enter = () => current.send(JSON.stringify(guest ? { guest: guest.id, name: guest.name } : { token: sessionStorage.getItem("cm-apps.session"), create }));
    current.onopen = () => {
      enter();
      clearInterval(checkIn);
      checkIn = setInterval(() => { if (current.readyState === 1) enter(); }, 240000);
    };
    current.onmessage = event => {
      if (current !== socket || stopped) return;
      if (typeof event.data !== "string") return hear(new Uint8Array(event.data));
      const data = JSON.parse(event.data);
      if (data.channel) {
        channel = data.channel;
        renewed = false;
        misses = 0;
        create = undefined;
        show();
      }
      if ("talking" in data) { setTalking(data.talking); draw(); }
      if (data.go) {
        // They may have let go before the answer came.
        if (!held) return send({ type: "done" });
        granted = true;
        for (const packet of queue.splice(0)) send(packet);
        begin();
      }
      if (data.wait) { release(); say(data.wait + " is talking. Wait for them to finish."); }
      if (data.over) { release(); say("A message can be a minute long. Press again to keep going."); }
      if (data.full) say("Storage for saved messages is full, so that one can’t be played again.");
      if (data.gone) { stopReplay(); say("That message has been deleted."); }
    };
    current.onclose = async event => {
      if (current !== socket || stopped) return;
      clearInterval(checkIn);
      const cut = mine === "talking";
      release();
      if (cut) say("The connection dropped, so the end of your message may be missing.");
      setTalking(null);
      stopReplay();
      draw();
      if (event.code === 4003 && event.reason === "Sign in again." && !renewed) {
        // Asking for the account also renews a session that has run out.
        renewed = true;
        if (await session.request("account").catch(() => null)) return stopped || connect();
      }
      if ([4003, 4004, 4005].includes(event.code)) {
        stop();
        root.replaceChildren(el("h2", { textContent: "Channel closed" }), el("p", { textContent: event.reason, role: "status" }),
          button(guest ? "Done" : "Back to all channels", leave, { className: "primary" }));
        return;
      }
      misses++;
      connection.textContent = misses > 2 ? "Still trying to reach the channel. " + (navigator.onLine === false ? "This device is offline."
        : event.code === 1006 ? "The channel may be full, or this network may be blocking walkie-api.charlesmaus.com." : event.reason || "Error " + event.code + ".")
        : channel ? "Reconnecting…" : "Connecting…";
      retry = setTimeout(connect, Math.min(1500 * misses, 15000));
    };
  }

  function stop() {
    stopped = true;
    clearInterval(ticker);
    clearInterval(checkIn);
    clearTimeout(retry);
    clearTimeout(ending);
    clearTimeout(noteTimer);
    document.removeEventListener("keydown", keyDown);
    document.removeEventListener("keyup", keyUp);
    window.removeEventListener("blur", away);
    document.removeEventListener("visibilitychange", shown);
    lock?.release();
    sound.stop();
    socket.close();
  }

  draw();
  connect();
  // Coming from a button on this page counts as the click that browsers want.
  if (navigator.userActivation?.hasBeenActive) power();
  return stop;
}
