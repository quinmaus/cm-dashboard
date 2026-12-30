// The owner's pages. People in line and big screens use visit.js, and never sign in.
import { el, button, plural, joinLink, about, codeFor, connect } from "./shared.js";
import { guestPage, screenPage } from "./visit.js";

const byId = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
const idOf = name => /^[a-z2-7]{16}$/.test(params.get(name) || "") ? params.get(name) : "";

if (params.has("line") || params.has("screen")) {
  byId("home").hidden = true;
  if (params.has("line")) guestPage(idOf("line") || "a".repeat(16));
  else screenPage(idOf("screen") || "a".repeat(16));
} else start();

function start() {
  const session = window.cmSession;
  const status = byId("status"), deskStatus = byId("desk-status"), dialog = byId("dialog");
  const phone = matchMedia("(max-width: 640px), (pointer: coarse) and (max-height: 500px)");
  const token = () => sessionStorage.getItem("cm-apps.session");
  let lines = [], line, view, current = "", check, renewed = false;

  async function api(action, value) {
    const post = async () => {
      let response;
      try {
        response = await fetch(window.CM_SERVING_API, { method: "POST", credentials: "omit", referrerPolicy: "no-referrer",
          headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, value, token: token(), phone: phone.matches }) });
      } catch { throw Error("Could not reach Now serving. Check your connection and try again."); }
      if (!response.ok) throw Error("Now serving is unavailable. Try again.");
      const result = await response.json();
      if (result.error) throw Error(result.error);
      return result;
    };
    try { return await post(); }
    catch (error) {
      if (error.message !== "Sign in again.") throw error;
      // This renews a session that ran out while the page was open.
      await session.request("account");
      return post();
    }
  }

  async function work(control, run, feedback, busy = "") {
    if (control.disabled) return;
    control.disabled = true;
    feedback.textContent = busy;
    try { feedback.textContent = await run() || ""; }
    catch (error) { feedback.textContent = error.message; }
    finally { control.disabled = false; }
  }

  function openDialog(heading, ...content) {
    dialog.replaceChildren(el("h2", { id: "dialog-heading", textContent: heading }), ...content);
    dialog.showModal();
  }
  function confirmFirst(heading, text, action, run) {
    const feedback = el("p", { role: "status" });
    const yes = button(action, () => work(yes, async () => {
      await run();
      dialog.close();
    }, feedback, "Working…"), { className: "primary" });
    openDialog(heading, el("p", { textContent: text }), feedback, el("div", { className: "serving-actions" }, yes, button("Cancel", () => dialog.close())));
  }

  // ---- The list of lines ----

  const stateOf = ({ open, paused }) => !open ? "Not taking people" : paused ? "Paused" : "Open";
  function drawLines() {
    byId("line-list").replaceChildren(...lines.map(item => el("li", {},
      el("div", {}, el("a", { href: "?open=" + item.id, textContent: item.name, onclick: event => {
        if (event.ctrlKey || event.metaKey || event.shiftKey) return;
        event.preventDefault();
        go(item.id);
      } }), el("p", { textContent: item.waiting ? item.waiting + " waiting" : "Nobody waiting" })),
      el("span", { className: "serving-badge" + (item.open && !item.paused ? " on" : ""), textContent: stateOf(item) }),
      button("Delete", () => confirmFirst("Delete “" + item.name + "”?", "Everyone in it loses their place, and its code stops working. This can’t be undone.", "Delete line",
        async () => {
          ({ lines } = await api("delete", { id: item.id }));
          drawLines();
        }), { "aria-label": "Delete " + item.name }))));
    if (!lines.length) byId("line-list").append(el("li", { textContent: "Lines you start show up here." }));
  }
  async function loadLines() {
    try {
      ({ lines } = await api("list"));
      drawLines();
      byId("library").hidden = false;
      status.textContent = "";
    } catch (error) { status.textContent = error.message; }
  }
  const startForm = byId("start-form");
  startForm.addEventListener("submit", event => {
    event.preventDefault();
    work(startForm.querySelector("button"), async () => {
      const name = startForm.elements.name.value;
      const { id } = await api("create", { name, note: "", spots: 1, minutes: 5, names: false,
        size: window.cmLayout.setting("size") === "on" });
      startForm.reset();
      go(id);
      share(name);
    }, status, "Starting…");
  });

  // ---- One line ----

  function go(id) {
    history.pushState(null, "", id ? "?open=" + id : "./");
    route();
  }
  function route() {
    const id = new URLSearchParams(location.search).get("open") || "";
    if (dialog.open) dialog.close();
    line?.stop();
    clearInterval(check);
    line = view = null;
    current = id;
    byId("home").hidden = Boolean(id);
    byId("desk").hidden = true;
    document.title = "Now serving | CM Apps";
    if (!id) return loadLines();
    byId("desk").hidden = false;
    byId("desk").classList.add("loading");
    byId("desk-title").textContent = "Now serving";
    deskStatus.textContent = "Opening the line…";
    if (!/^[a-z2-7]{16}$/.test(id)) {
      deskStatus.textContent = "This line has ended.";
      return;
    }
    renewed = false;
    openLine(id);
  }
  function openLine(id) {
    line = connect(id, {
      hello: () => ({ token: token(), phone: phone.matches }),
      show(next) {
        const first = !view;
        view = next;
        draw();
        if (first) byId("desk-title").focus({ preventScroll: true });
      },
      async state(now, reason) {
        if (now === "ready") {
          renewed = false;
          byId("desk").classList.remove("loading");
          deskStatus.textContent = "";
        } else if (now === "lost") deskStatus.textContent = "Reconnecting… People in line keep their places.";
        else if (reason === "Sign in again." && !renewed) {
          // App sessions are short. Renew this one, then carry on.
          renewed = true;
          clearInterval(check);
          try {
            await session.request("account");
            if (current === id) openLine(id);
          } catch (error) { deskStatus.textContent = error.message; }
        } else {
          byId("desk").classList.add("loading");
          deskStatus.textContent = reason;
        }
      }
    });
    const mine = line;
    clearInterval(check);
    check = setInterval(() => mine.tell({ token: token(), phone: phone.matches }), 240000);
  }
  const ask = (control, message) => work(control, () => line.ask(message), deskStatus);
  // Buttons are drawn again with every change, so each is found by its name to keep the keyboard's place.
  const act = (text, message, label, props) => {
    const control = button(text, () => ask(control, message), { "aria-label": label, ...props });
    control.dataset.key = message.type + message.number;
    return control;
  };

  const since = at => {
    const minutes = Math.floor((Date.now() - at) / 60000);
    return minutes < 1 ? "just now" : minutes < 60 ? minutes + " min" : Math.floor(minutes / 60) + " hr " + minutes % 60 + " min";
  };
  const who = person => el("strong", {}, el("span", { className: "serving-number", textContent: "#" + person.number }), " " + person.name);
  const party = person => view.settings.size && "Party of " + person.size;
  const details = parts => el("p", { textContent: parts.filter(Boolean).join(" · ") });
  const nothing = text => el("li", { className: "serving-none", textContent: text });

  function draw() {
    if (!view) return;
    const focused = document.activeElement?.dataset?.key;
    const { settings, waiting, called, recent } = view;
    document.title = settings.name + " | Now serving";
    byId("desk-title").textContent = settings.name;
    byId("desk-state").textContent = stateOf(view);
    byId("desk-state").classList.toggle("on", view.open && !view.paused);
    pause.textContent = view.paused ? "Resume" : "Pause";
    close.textContent = view.open ? "Stop new people" : "Let people join";
    byId("called").replaceChildren(...called.map(person => {
      const label = "#" + person.number + " " + person.name;
      return el("li", {}, el("div", {}, who(person), details([party(person), person.coming ? "On the way" : !person.phone ? "No phone" : person.here ? "Their phone shows it" : "Phone isn’t showing the page",
        "Called " + since(person.at).replace(/min$/, "min ago")])),
      el("div", { className: "serving-actions" }, act("Done", { type: "done", number: person.number }, "Done with " + label),
        act("No-show", { type: "missed", number: person.number }, label + " didn’t show up"),
        act("Put back", { type: "back", number: person.number }, "Put " + label + " back at the front")));
    }));
    if (!called.length) byId("called").append(nothing("Nobody has been called."));
    const next = byId("next");
    next.textContent = waiting.length ? "Call next: #" + waiting[0].number + " " + waiting[0].name : "Nobody to call";
    if (!next.dataset.busy) next.disabled = !waiting.length;
    const people = waiting.reduce((sum, person) => sum + person.size, 0);
    byId("waiting-heading").textContent = waiting.length + " waiting" + (settings.size && people > waiting.length ? ", " + people + " people" : "");
    byId("waiting").replaceChildren(...waiting.map((person, index) => {
      const label = "#" + person.number + " " + person.name;
      return el("li", {}, el("div", {}, who(person), details([party(person), "Waiting " + since(person.at).replace("just now", "less than a minute"),
        !person.phone ? "No phone" : !person.here && "Phone isn’t showing the page"])),
      el("div", { className: "serving-actions" }, act("Call", { type: "call", number: person.number }, "Call " + label),
        index > 0 && act("Move to front", { type: "first", number: person.number }, "Move " + label + " to the front"),
        act("Remove", { type: "remove", number: person.number }, "Remove " + label)));
    }));
    if (!waiting.length) byId("waiting").append(nothing(view.open ? "Nobody is waiting. Share the code so people can join." : "Nobody is waiting."));
    byId("recent-box").hidden = !recent.length;
    const ends = { done: "Done", missed: "Missed their turn", left: "Left the line", removed: "Removed" };
    byId("recent").replaceChildren(...recent.map(person => el("li", {}, el("div", {}, who(person), details([party(person), ends[person.state]])),
      person.state !== "left" && act("Put back", { type: "back", number: person.number }, "Put #" + person.number + " " + person.name + " back at the front"))));
    byId("add-form").querySelector(".serving-size").hidden = !settings.size;
    if (focused) document.querySelector('#desk [data-key="' + focused + '"]')?.focus({ preventScroll: true });
  }
  setInterval(draw, 30000);

  const nextButton = byId("next");
  nextButton.addEventListener("click", async () => {
    if (!view?.waiting.length || nextButton.disabled) return;
    // Naming the person means that a double tap can't call two.
    const { number } = view.waiting[0];
    nextButton.dataset.busy = "1";
    await ask(nextButton, { type: "next", number });
    delete nextButton.dataset.busy;
    draw();
  });
  const addForm = byId("add-form");
  addForm.addEventListener("submit", event => {
    event.preventDefault();
    work(addForm.querySelector("button"), async () => {
      const { name, size } = addForm.elements;
      await line.ask({ type: "add", name: name.value, size: Number(size.value) });
      addForm.reset();
      name.focus();
    }, deskStatus);
  });

  function share(name = view.settings.name) {
    const link = joinLink(current);
    const feedback = el("p", { role: "status" });
    const copy = button("Copy link", async () => {
      try {
        await navigator.clipboard.writeText(link);
        feedback.textContent = "Link copied.";
      } catch { feedback.textContent = "Select the link above to copy it."; }
    }, { className: "primary" });
    openDialog("Invite people to the line", el("div", { className: "serving-sign" }, el("p", { className: "serving-sign-name", textContent: name }), codeFor(link),
      el("p", { className: "serving-sign-tip", textContent: "Scan to join the line" })), el("p", { className: "serving-link", textContent: link }), feedback,
    el("div", { className: "serving-actions" }, copy, button("Print a sign", () => print()), button("Close", () => dialog.close())));
  }

  function settings() {
    const now = view.settings;
    const feedback = el("p", { role: "status" });
    const field = (label, control) => el("label", { className: "serving-field" }, label, control);
    const box = (label, checked, help) => {
      const input = el("input", { type: "checkbox", checked });
      return { input, node: el("label", { className: "serving-check" }, input, el("span", {}, label, help && el("small", { textContent: help }))) };
    };
    const name = el("input", { maxLength: 60, required: true, value: now.name });
    const note = el("textarea", { maxLength: 200, rows: 2, value: now.note, placeholder: "We’re by the back door" });
    const spots = el("input", { type: "number", min: 1, max: 10, required: true, value: now.spots });
    const minutes = el("input", { type: "number", min: 1, max: 240, required: true, value: now.minutes });
    const size = box("Ask how many people are in each group", now.size), names = box("Show names on the big screen", now.names, "Otherwise it shows only numbers.");
    const save = el("button", { type: "submit", textContent: "Save" });
    openDialog("Line settings", el("form", { className: "serving-settings", onsubmit: event => {
      event.preventDefault();
      work(save, async () => {
        await line.ask({ type: "settings", value: { name: name.value, note: note.value, spots: Number(spots.value), minutes: Number(minutes.value),
          size: size.input.checked, names: names.input.checked } });
        dialog.close();
      }, feedback);
    } }, field("Name", name), field("Message for people in line", note),
    el("div", { className: "serving-row" }, field("Served at the same time", spots), field("Minutes each turn takes", minutes)),
    el("p", { className: "serving-help", textContent: "The minutes are only for guessing waits until a few people have been called." }), size.node, names.node, feedback,
    el("div", { className: "serving-actions" }, save, button("Cancel", () => dialog.close()))));
  }

  const pause = button("Pause", () => ask(pause, { type: "pause", on: !view.paused }));
  const close = button("Stop new people", () => ask(close, { type: "close", on: view.open }));
  byId("desk-actions").append(button("Show code", () => share(), { className: "primary" }),
    button("Open big screen", () => open("?screen=" + current, "_blank", "noopener")), pause, close, button("Settings", settings),
    button("Start over", () => confirmFirst("Start over?", "This takes everyone off the line and starts again from #1. The code stays the same.", "Start over", () => line.ask({ type: "reset" }))));

  byId("back").addEventListener("click", event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    go("");
  });
  addEventListener("popstate", route);
  byId("sign-in").addEventListener("click", () => session.start());
  byId("sign-out").addEventListener("click", () => {
    session.request("signout").catch(() => {});
    session.clear();
    location.href = "./";
  });

  (async () => {
    status.textContent = "Loading…";
    try {
      const account = await session.load();
      if (!account) {
        status.textContent = "Sign in to run a line. People joining one don’t need an account.";
        byId("sign-in").hidden = false;
        return;
      }
      byId("sign-out").hidden = false;
      route();
    } catch (error) {
      status.textContent = error.message;
      byId("sign-in").hidden = false;
    }
  })();
}
