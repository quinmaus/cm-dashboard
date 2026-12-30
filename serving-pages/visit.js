// The pages that work without an account: a person's place in line, and the big screen.
import { el, button, plural, joinLink, about, codeFor, sound, stayAwake, connect } from "./shared.js";

const root = document.getElementById("visit");
const title = text => { document.title = text; };
const message = (heading, text, ...more) => root.replaceChildren(el("div", { className: "visit-card" }, el("h1", { textContent: heading }), text && el("p", { textContent: text }), ...more));

// This phone's place in this line. Without storage it lasts until the page closes.
function keyFor(id) {
  const name = "cm-serving." + id;
  let key;
  try { key = localStorage.getItem(name); } catch { /* A new one, below. */ }
  if (!key) {
    key = crypto.randomUUID();
    try { localStorage.setItem(name, key); } catch { /* Private browsing. */ }
  }
  return key;
}

export function guestPage(id) {
  root.hidden = false;
  message("Opening the line…");
  const lost = el("p", { className: "visit-lost", role: "status", hidden: true, textContent: "Reconnecting… Keep this page open." });
  const key = keyFor(id);
  let before, form, shape;

  const line = connect(id, {
    hello: () => ({ ticket: key }),
    show,
    state(now, reason) {
      lost.hidden = now !== "lost";
      if (now !== "ended") return;
      stayAwake(false);
      title("Line ended | Now serving");
      message("This line has ended", reason === "This line has ended." ? "Ask whoever is running it for a new code." : reason);
    }
  });

  async function act(control, ask, feedback) {
    control.disabled = true;
    feedback.textContent = "";
    try { await line.ask(ask); }
    catch (error) { feedback.textContent = error.message; }
    finally { control.disabled = false; }
  }

  const servingNow = ({ serving, paused }) => paused ? "Paused for a moment" : serving.length ? "Now serving " + serving.map(number => "#" + number).join(", ") : "";

  function joinForm(view) {
    const feedback = el("p", { role: "status" });
    const name = el("input", { name: "name", maxLength: 24, required: true, autocomplete: "given-name", enterKeyHint: "go" });
    const size = el("input", { name: "size", type: "number", min: 1, max: 30, value: 1, required: true, inputMode: "numeric" });
    const submit = el("button", { type: "submit", textContent: "Join the line" });
    const facts = el("p", { className: "visit-facts" });
    const sizeBox = el("label", { className: "serving-field" }, "How many people?", size);
    const node = el("form", { className: "visit-card", onsubmit: event => {
      event.preventDefault();
      sound.wake();
      act(submit, { type: "join", name: name.value, size: Number(size.value) }, feedback);
    } });
    const heading = el("h1"), note = el("p", { className: "visit-note" }), again = el("p", { className: "visit-again" });
    const boxes = el("div", { className: "visit-boxes" }, el("label", { className: "serving-field" }, "Your name", name), sizeBox, submit);
    node.append(again, heading, note, facts, boxes, feedback);
    // Only the words change while someone is typing.
    return { node, update(view) {
      const { you } = view;
      again.textContent = { done: "Thanks for coming! You can join again if you like.", left: "You left the line.",
        missed: "You were called, but missed your turn. Talk to whoever is running the line, or join again.",
        removed: "You were taken off the line. Talk to whoever is running it if that’s a mistake." }[you?.state] || "";
      again.hidden = !again.textContent;
      if (you && !name.value) name.value = you.name;
      heading.textContent = view.name;
      note.textContent = view.note;
      note.hidden = !view.note;
      boxes.hidden = !view.open;
      facts.textContent = !view.open ? "This line isn’t taking new people right now."
        : [view.waiting ? plural(view.waiting, "group") + " waiting" : "Nobody is waiting", view.waiting && !view.paused && about(view.wait), servingNow(view)]
          .filter(Boolean).join(" · ").replace(/groups?/, word => view.size ? word : view.waiting === 1 ? "person" : "people");
      sizeBox.hidden = size.disabled = !view.size;
    } };
  }

  function show(view) {
    const { you } = view;
    const state = you?.state;
    const active = state === "waiting" || state === "called";
    stayAwake(active);
    // Sounds only for something new, so reloading the page doesn't ring again.
    if (before && state === "called" && before.state !== "called") {
      sound.chime(4);
      navigator.vibrate?.([400, 200, 400, 200, 800]);
    } else if (before && state === "waiting" && you.ahead === 0 && before.ahead > 0) {
      sound.chime();
      navigator.vibrate?.(300);
    }
    before = { ...you };
    document.documentElement.classList.toggle("visit-called", state === "called");
    if (!active) {
      title(view.name + " | Now serving");
      form ||= joinForm(view);
      form.update(view);
      if (shape !== "form") root.replaceChildren(form.node, lost);
      shape = "form";
      return;
    }
    const next = [state, you.number, you.coming].join();
    form = null;
    if (shape !== next) {
      const feedback = el("p", { role: "status" });
      const leave = button("Leave the line", () => {
        if (confirm("Leave the line? You’ll lose your place.")) act(leave, { type: "leave" }, feedback);
      }, { className: "visit-leave" });
      const coming = button("I’m on my way", () => act(coming, { type: "coming" }, feedback), { className: "primary" });
      const quiet = button("Turn on sound", async () => {
        await sound.wake();
        sound.chime();
        quiet.hidden = true;
      }, { className: "visit-sound", hidden: sound.ready });
      root.replaceChildren(el("div", { className: "visit-card visit-ticket" },
        el("p", { className: "visit-line" }),
        el("p", { className: "visit-label", textContent: state === "called" ? "It’s your turn!" : "Your number", role: state === "called" ? "alert" : undefined }),
        el("p", { className: "visit-number", textContent: "#" + you.number }),
        el("p", { className: "visit-place", "aria-live": "polite" }), el("p", { className: "visit-facts" }), el("p", { className: "visit-note" }),
        state === "called" && !you.coming && coming, state === "waiting" && quiet,
        state === "waiting" && el("p", { className: "visit-tip", textContent: "Keep this page open and your screen on. Your phone rings when it’s your turn, if its sound is on." }),
        leave, feedback), lost);
      shape = next;
    }
    const put = (name, text) => {
      const node = root.querySelector(name);
      if (node.textContent !== text) node.textContent = text;
      node.hidden = !text;
    };
    put(".visit-line", view.name);
    put(".visit-note", view.note);
    if (state === "called") {
      title("It’s your turn! | " + view.name);
      put(".visit-place", you.coming ? "They know you’re on your way." : "Head over now, " + you.name + ".");
      put(".visit-facts", "");
    } else {
      const place = you.ahead ? you.ahead + " ahead of you" : "You’re next!";
      title(place + " | " + view.name);
      put(".visit-place", place);
      put(".visit-facts", [!view.paused && you.ahead > 0 && about(you.wait).replace(/^a/, "A"), servingNow(view)].filter(Boolean).join(" · "));
    }
  }
}

export function screenPage(id) {
  root.hidden = false;
  message("Opening the line…");
  stayAwake(true);
  const link = joinLink(id);
  const heading = el("h1"), numbers = el("div", { className: "screen-numbers", "aria-live": "polite" }), next = el("ol", { className: "screen-next" });
  const nextBox = el("section", {}, el("h2", { textContent: "Up next" }), next);
  const note = el("p", { className: "screen-note" }), count = el("p", { className: "screen-count" });
  const join = el("section", { className: "screen-join" }, el("h2", { textContent: "Scan to join" }), codeFor(link));
  const lost = el("p", { className: "visit-lost", role: "status", hidden: true, textContent: "Reconnecting…" });
  const full = button("Full screen", () => document.documentElement.requestFullscreen(), { hidden: !document.fullscreenEnabled });
  const loud = button("Turn on sound", async () => {
    await sound.wake();
    sound.chime();
    loud.hidden = true;
  });
  const page = el("div", { className: "screen" }, el("header", {}, heading, el("div", { className: "screen-tools" }, loud, full)),
    el("section", { className: "screen-now" }, el("h2", { textContent: "Now serving" }), numbers), el("aside", {}, join, nextBox), el("footer", {}, note, count, lost));
  document.addEventListener("fullscreenchange", () => { full.hidden = Boolean(document.fullscreenElement); });
  let before;
  const person = ({ number, name }, tag) => el(tag, {}, el("strong", { textContent: "#" + number }), name && el("span", { textContent: name }));
  connect(id, {
    hello: () => ({ screen: true }),
    state(now, reason) {
      lost.hidden = now !== "lost";
      if (now === "ended") message("This line has ended", reason === "This line has ended." ? "" : reason);
    },
    show(view) {
      if (!page.isConnected) root.replaceChildren(page);
      title(view.name + " | Now serving");
      heading.textContent = view.name;
      note.textContent = view.note;
      count.textContent = view.waiting ? view.waiting + " waiting" : "Nobody is waiting";
      join.hidden = !view.open;
      nextBox.hidden = !view.next.length;
      next.replaceChildren(...view.next.map(entry => person(entry, "li")));
      const called = view.serving.map(({ number }) => number);
      const fresh = before && called.filter(number => !before.includes(number));
      if (fresh?.length) sound.chime(2);
      const shown = JSON.stringify([view.serving, view.paused]);
      if (numbers.dataset.shown !== shown) {
        numbers.dataset.shown = shown;
        numbers.dataset.count = view.serving.length;
        numbers.replaceChildren(...view.serving.map(entry => {
          const node = person(entry, "p");
          node.classList.toggle("fresh", Boolean(fresh?.includes(entry.number)));
          return node;
        }));
        if (view.paused || !view.serving.length) numbers.append(el("p", { className: "screen-quiet", textContent: view.paused ? "Paused for a moment" : "Starting soon" }));
      }
      before = called;
    }
  });
}
