"use strict";

// The page for people sending files, which needs no account.
(() => {
  const id = new URLSearchParams(location.search).get("to");
  if (id === null) return;
  const { el, button, call, post, PART, each, patient, when, plural, size } = cmDrop;
  const host = document.getElementById("send");
  const LIMIT = 20;
  let password;
  let sending = false;
  let chosen = [];
  document.getElementById("home").hidden = true;
  host.hidden = false;
  addEventListener("beforeunload", event => { if (sending || chosen.length) event.preventDefault(); });
  // A file dropped beside the box would otherwise open in place of this page.
  for (const type of ["dragover", "drop"]) addEventListener(type, event => event.preventDefault());

  // The design and announcements that every app shows.
  cmSession.request("layout-get").then(({ layout, banners }) => {
    cmLayout.update(layout);
    cmLayout.showBanners(banners);
  }).catch(() => {});

  function show(title, ...nodes) {
    document.title = title;
    host.replaceChildren(...nodes, el("p", { className: "send-foot" }, "Only send files to people you know. Never send passwords or card numbers. Made with ",
      el("a", { href: "https://login.charlesmaus.com/", textContent: "CM Apps" }), "."));
  }
  const card = (...nodes) => el("div", { className: "card send-card" }, ...nodes);

  function field(label, control) {
    const problem = el("span", { className: "send-problem", id: control.id + "-problem", hidden: true });
    control.setAttribute("aria-describedby", problem.id);
    const say = message => {
      problem.textContent = message;
      problem.hidden = !message;
      control.toggleAttribute("aria-invalid", Boolean(message));
    };
    control.addEventListener("input", () => say(""));
    return { node: el("label", { className: "drop-field" }, label, control, problem), control, say };
  }

  function showPassword(message) {
    const box = field("Password", el("input", { id: "password", type: "password", maxLength: 100, autocomplete: "off", required: true }));
    const go = el("button", { textContent: "Continue", className: "primary" });
    show("Password needed", card(el("h1", { textContent: "This link needs a password" }),
      el("p", { textContent: "Enter the password you got from the person who sent you this link. It isn’t your Google or CM Apps password." }),
      el("form", { noValidate: true, onsubmit: async event => {
        event.preventDefault();
        if (!box.control.value) return box.say("Enter the password.");
        password = box.control.value;
        go.disabled = true;
        await load();
      } }, box.node, go)));
    if (message) box.say(message);
    box.control.focus();
  }

  function showForm(link) {
    let key = crypto.randomUUID();
    let room = link.room;
    const input = el("input", { type: "file", multiple: true, id: "files", className: "send-input" });
    const list = el("ul", { className: "send-files" });
    const filesProblem = el("p", { className: "send-problem", id: "files-problem", role: "alert", hidden: true });
    input.setAttribute("aria-describedby", "files-problem files-limits");
    const zone = el("label", { className: "send-zone" }, input, el("strong", { textContent: "Choose files" }), el("span", { className: "send-hint", textContent: "or drop them here" }));
    const name = field("Your name", el("input", { id: "name", maxLength: 80, autocomplete: "name" }));
    const note = field("Note (optional)", el("textarea", { id: "note", maxLength: 1000, rows: 2 }));
    const status = el("p", { className: "send-status", role: "status" });
    const bar = el("progress", { max: 1, value: 0, hidden: true });
    bar.setAttribute("aria-label", "Sending");
    const submit = el("button", { textContent: "Send", className: "primary" });
    const stop = button("Stop", () => { controller.stopped = true; stop.disabled = true; status.textContent = "Stopping…"; });
    stop.hidden = true;
    let controller = {};
    const say = message => { filesProblem.textContent = message; filesProblem.hidden = !message; };

    function changed() {
      // Different files are a different delivery.
      if (controller.started) post("cancel", { id, key }).catch(() => {});
      controller = {};
      key = crypto.randomUUID();
      status.textContent = "";
      draw();
    }
    function add(files) {
      const problems = [];
      for (const file of files) {
        if (chosen.some(other => other.name === file.name && other.size === file.size && other.lastModified === file.lastModified)) continue;
        if (file.size > link.most) problems.push("“" + file.name + "” is over " + size(link.most) + ".");
        else if (chosen.length >= LIMIT) { problems.push("You can send up to " + LIMIT + " files at a time."); break; }
        else chosen.push(file);
      }
      changed();
      say(problems.join(" ") || tooMuch());
    }
    const total = () => chosen.reduce((sum, file) => sum + file.size, 0);
    const tooMuch = () => total() > room ? "There is only room for " + size(room) + " right now. Remove some files." : "";
    function draw() {
      list.replaceChildren(...chosen.map(file => el("li", {}, el("span", { className: "send-name", textContent: file.name }), el("small", { textContent: size(file.size) }),
        sending ? "" : Object.assign(button("Remove", () => {
          chosen = chosen.filter(other => other !== file);
          changed();
          say(tooMuch());
          (list.querySelector("button") || input).focus();
        }), { ariaLabel: "Remove " + file.name }))));
      submit.textContent = chosen.length ? "Send " + plural(chosen.length, "file") : "Send";
    }
    input.onchange = () => { add(input.files); input.value = ""; };
    let over = 0;
    zone.ondragenter = () => { over++; zone.classList.add("over"); };
    zone.ondragleave = () => { if (!--over) zone.classList.remove("over"); };
    zone.ondrop = event => {
      over = 0;
      zone.classList.remove("over");
      if (sending) return;
      const items = [...event.dataTransfer.items].filter(item => item.kind === "file");
      const files = items.filter(item => !item.webkitGetAsEntry?.()?.isDirectory).map(item => item.getAsFile()).filter(Boolean);
      add(files);
      if (files.length < items.length) say("Folders can’t be sent. Open the folder and choose the files inside it.");
    };

    function busy(on) {
      sending = on;
      form.classList.toggle("sending", on);
      for (const control of [input, name.control, note.control, submit]) control.disabled = on;
      bar.hidden = stop.hidden = !on;
      stop.disabled = false;
      draw();
    }
    async function send() {
      const files = chosen, run = controller = { started: true };
      const all = total() || 1;
      let left = 0;
      const progress = () => {
        bar.value = 1 - left / all;
        status.textContent = "Sending… " + Math.floor((1 - left / all) * 100) + "%. Keep this page open.";
      };
      let { missing, done } = await patient(() => post("start", { id, key, password,
        delivery: { name: name.control.value, note: note.control.value, files: files.map(file => ({ name: file.name, size: file.size, type: file.type })) } }));
      while (!done) {
        const parts = missing.flatMap((numbers, index) => numbers.map(number => ({ index, number, bytes: Math.min(PART, files[index].size - number * PART) })));
        left = parts.reduce((sum, part) => sum + part.bytes, 0);
        progress();
        await each(parts, async ({ index, number, bytes }) => {
          let data;
          try { data = await files[index].slice(number * PART, number * PART + bytes).arrayBuffer(); }
          catch { throw new Error("“" + files[index].name + "” couldn’t be read. Remove it, then choose it again."); }
          // With no content type, browsers don't ask for permission before every piece.
          await patient(() => {
            if (run.stopped) throw Object.assign(new Error("Stopped. Nothing was sent."), { stopped: true });
            return call("part/" + id + "/" + key + "/" + index + "/" + number, new Blob([data]));
          });
          left -= bytes;
          if (!run.stopped) progress();
        });
        ({ missing, done } = await patient(() => post("finish", { id, key })));
      }
    }
    const form = el("form", { className: "card send-form", noValidate: true, onsubmit: async event => {
      event.preventDefault();
      if (sending) return;
      name.say("");
      say("");
      if (!chosen.length) { say("Choose a file first."); input.focus(); return; }
      if (tooMuch()) { say(tooMuch()); return; }
      if (!name.control.value.trim()) { name.say("Add your name."); name.control.focus(); return; }
      busy(true);
      status.textContent = "Starting…";
      try {
        await send();
        const count = chosen.length;
        chosen = [];
        sending = false;
        showSent(link, count);
      } catch (error) {
        busy(false);
        if (error.stopped || error.lost) changed();
        status.textContent = error.field ? "" : error.message + (controller.started && error.retry ? " Send carries on where it stopped." : "");
        if (error.room !== undefined) room = error.room;
        if (error.field === "name") { name.say(error.message); name.control.focus(); }
        else if (error.field) say(error.message);
        if (error.closed || error.ask) { chosen = []; await load(); }
      }
    } }, zone, el("p", { className: "send-small", id: "files-limits", textContent: "Up to " + LIMIT + " files, " + size(link.most) + " each." }), filesProblem, list, name.node, note.node,
      bar, status, el("div", { className: "drop-actions" }, submit, stop),
      el("p", { className: "send-small", textContent: "Only the person who made this link gets your files. They are deleted from here within 30 days." }));
    // Typing after a failed try sends the new name or note, not the first one.
    for (const { control } of [name, note]) control.addEventListener("input", () => { if (controller.started) changed(); });
    show(link.title, card(el("h1", { textContent: link.title }), link.about && el("p", { className: "send-text", textContent: link.about }),
      link.closes && el("p", {}, el("strong", { textContent: "Send by: " }), when(link.closes))),
      room > 0 ? form : card(el("p", { textContent: "There is no room for more files right now. Ask the person who gave you the link to make room, then try again." }), button("Try again", () => load())));
  }

  function showSent(link, count) {
    const heading = el("h1", { textContent: "Sent", tabIndex: -1 });
    show("Sent", card(heading, el("p", { textContent: plural(count, "file") + " arrived for “" + link.title + "”. You can close this page." }), button("Send more", () => load())));
    heading.focus({ preventScroll: true });
    scrollTo(0, 0);
    window.cmConfetti?.rain();
  }

  async function load() {
    if (!host.firstChild) host.replaceChildren(el("p", { role: "status", textContent: "Opening…" }));
    try {
      const link = await post("read", { id, password });
      if (!link.closed) return showForm(link);
      show(link.title, card(el("h1", { textContent: link.title }), el("p", { textContent: link.closed === "time" ? "This link closed on " + when(link.closes) + "." : "This link isn’t taking files right now." })));
    } catch (error) {
      if (error.ask) return showPassword(error.wrong && error.message);
      show("File drop", card(el("h1", { textContent: "This link can’t open" }), el("p", { textContent: error.message }), button("Try again", () => load())));
    }
  }
  load();
})();
