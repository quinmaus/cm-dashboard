"use strict";

// What visitors use on the iPad. It needs no account: the link carries the kiosk's key after the #.
(() => {
  const id = new URLSearchParams(location.search).get("kiosk");
  if (id === null) return;
  const { colors, el, button, post, clock } = cmKiosk;
  const host = document.getElementById("device");
  const keyName = "cm-kiosk.key." + id, waitingName = "cm-kiosk.waiting." + id;
  const FRAMES = { form: "https://forms.charlesmaus.com", site: "https://pages.charlesmaus.com" };
  // How long the question "Still there?" stays before the kiosk goes back to the start.
  const ASK = 15;
  document.querySelector("main").hidden = true;
  host.hidden = false;

  const store = {
    get(name) { try { return localStorage.getItem(name); } catch { return null; } },
    set(name, value) { try { value === null ? localStorage.removeItem(name) : localStorage.setItem(name, value); } catch { /* It lasts until the page closes. */ } }
  };
  let key = location.hash.slice(1) || store.get(keyName);
  let running = Boolean(key) && store.get(keyName) === key;
  let kiosk, rev, screen = "", active = Date.now(), asking, lock, leaving;
  // Sign-ins that are waiting for a connection.
  let waiting = [];
  try { waiting = JSON.parse(store.get(waitingName)) || []; } catch { /* Nothing readable was waiting. */ }
  const call = (action, value, wait) => post(action, { id, key, ...value }, undefined, wait);

  // ---- Drawing ----

  // Every screen replaces the one before, so nothing a visitor typed stays behind.
  function draw(name, ...nodes) {
    screen = name;
    active = Date.now();
    clearTimeout(leaving);
    asking?.remove();
    asking = undefined;
    host.className = "device device-" + name;
    if (kiosk) host.style.setProperty("--band", colors[kiosk.color] || colors.green);
    host.replaceChildren(...nodes.filter(Boolean));
    scrollTo(0, 0);
    host.querySelector("[data-focus]")?.focus({ preventScroll: true });
  }
  const bar = title => el("header", { className: "device-bar" }, button("← Start over", home, "device-back"), el("h1", { textContent: title, tabIndex: -1, "data-focus": "" }));
  const icons = {
    in: "M10 4h9v16h-9M4 12h10M10 8l4 4l-4 4", out: "M14 4H5v16h9M10 12h10M16 8l4 4l-4 4",
    box: "M4 8l8-4l8 4v9l-8 4l-8-4zM4 8l8 4l8-4M12 12v9", move: "M4 8h15M15 4l4 4l-4 4M20 16H5M9 12l-4 4l4 4", minus: "M4 4h16v16H4zM8 12h8", plus: "M4 4h16v16H4zM8 12h8M12 8v8",
    shelf: "M4 3v18M20 3v18M4 9h16M4 16h16M8 5v4M12 5v4M9 12v4M15 12v4", count: "M9 4H5v16h14V4h-4M9 3h6v4H9zM8.5 13.5l2.5 2.5l4.5-5", clock: "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M12 7v5l3 2",
    key: "M8 11a4 4 0 1 0 0 8a4 4 0 1 0 0-8M11 12l8-8M16 7l3 3",
    person: "M12 4a4 4 0 1 0 0 8a4 4 0 1 0 0-8M4 20a8 6 0 0 1 16 0",
    scan: "M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M8 8v8M12 8v8M16 8v8", look: "M10.5 4a6.5 6.5 0 1 0 0 13a6.5 6.5 0 1 0 0-13M15.5 15.5L21 21",
    notice: "M6 3h12v18H6zM9 8h6M9 12h6M9 16h4", form: "M6 3h12v18H6zM9 8h.01M12 8h3M9 12h.01M12 12h3M9 16h.01M12 16h3", site: "M3 5h18v14H3zM3 9h18M7 13h5M7 16h8"
  };
  function tile(icon, title, onclick) {
    const node = button("", onclick, "device-tile");
    // The icons are fixed drawings from the list above.
    node.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="${icons[icon]}"/></svg>`;
    node.append(el("span", { textContent: title }));
    return node;
  }
  const say = (title, text, ...actions) => draw("message", el("div", { className: "device-message" }, el("h1", { textContent: title, tabIndex: -1, "data-focus": "" }), el("p", { textContent: text }), ...actions));

  function home() {
    station.end();
    const tiles = kiosk.pages.flatMap(page => page.kind === "desk"
      ? [tile("in", "Sign in", () => signIn(page)), page.out && tile("out", "Sign out", signOut)]
      : page.kind === "station" ? [tile("box", page.name, station.open)]
        : icons[page.kind] ? [tile(page.kind, page.name, () => page.kind === "notice" ? notice(page) : frame(page))] : []).filter(Boolean);
    draw("home", el("div", { className: "device-welcome" }, el("h1", { textContent: kiosk.title }), kiosk.welcome && el("p", { textContent: kiosk.welcome })),
      el("div", { className: "device-tiles", role: "group", "aria-label": "Choose one" }, ...tiles),
      el("footer", { className: "device-foot" }, el("span", { className: "device-offline", role: "status" }), button("Staff", staff, "device-staff")));
    showWaiting();
  }
  function showWaiting() {
    const node = host.querySelector(".device-offline");
    if (node) node.textContent = waiting.length ? "No connection. Sign-ins are kept here and sent later." : "";
  }

  function notice(page) {
    draw("page", bar(page.name), el("div", { className: "device-sheet device-text", textContent: page.text }));
  }

  // Forms and Sites pages. A new frame each time, so nobody sees the last person's answers.
  function frame(page) {
    draw("frame", bar(page.name), el("iframe", { title: page.name, src: page.url + (page.kind === "form" ? "&kiosk=1" : ""), referrerPolicy: "no-referrer",
      sandbox: page.kind === "form" ? "allow-scripts allow-same-origin allow-forms" : "allow-same-origin" }));
  }
  // A form reports when someone is typing, and when it was sent. Pages from Sites run no scripts.
  addEventListener("message", event => {
    if (event.origin !== FRAMES.form || event.source !== host.querySelector("iframe")?.contentWindow) return;
    // Someone reading their results or changing an answer isn't sent away.
    if (event.data === "cm-kiosk.active") { clearTimeout(leaving); touch(); }
    if (event.data === "cm-kiosk.done") {
      touch();
      clearTimeout(leaving);
      leaving = setTimeout(home, 12000);
    }
  });

  function thanks(title, text) {
    draw("message", el("div", { className: "device-message", role: "status" }, el("span", { className: "device-check", "aria-hidden": "true", textContent: "✓" }),
      el("h1", { textContent: title, tabIndex: -1, "data-focus": "" }), text && el("p", { textContent: text }), button("Done", home, "device-large")));
    leaving = setTimeout(home, 6000);
  }

  // ---- Signing in and out ----

  const ask = (label, node, required) => el("label", { className: "device-field" }, el("span", {}, label, !required && el("small", { textContent: " (optional)" })), node);
  // Browsers must not suggest what earlier visitors typed.
  const plain = { autocomplete: "off", spellcheck: false, autocorrect: "off" };
  const nameBox = () => el("input", { ...plain, maxLength: 80, required: true, autocapitalize: "words", enterKeyHint: "next", "data-focus": "" });

  // `typed` and `problem` keep the name when the questions changed while someone was answering.
  function signIn(desk, typed = "", problem = "") {
    const name = Object.assign(nameBox(), { value: typed }), status = el("p", { className: "device-status", role: "alert", textContent: problem });
    const submit = el("button", { className: "device-large", textContent: "Sign in" });
    const fields = desk.questions.map((question, index) => {
      const { kind, label, required, options, text } = question;
      if (kind === "agree") {
        const box = el("input", { type: "checkbox", required });
        return { question, value: () => box.checked, node: el("div", { className: "device-agree" }, text && el("div", { className: "device-terms", tabIndex: 0, role: "region", "aria-label": label, textContent: text }),
          el("label", {}, box, el("span", { textContent: label }))) };
      }
      if (kind === "choice") {
        const group = "choice-" + index, boxes = options.map(option => el("input", { type: "radio", name: group, value: option, required }));
        return { question, value: () => boxes.find(box => box.checked)?.value || "", node: el("fieldset", { className: "device-field" }, el("legend", {}, label, !required && el("small", { textContent: " (optional)" })),
          el("div", { className: "device-choices" }, ...options.map((option, place) => el("label", {}, boxes[place], el("span", { textContent: option }))))) };
      }
      const box = el("input", { ...plain, type: { email: "email", phone: "tel" }[kind] || "text", maxLength: 300, required, ...(kind === "email" && { autocapitalize: "none" }) });
      return { question, value: () => box.value, node: ask(label, box, required) };
    });
    const request = crypto.randomUUID();
    const form = el("form", { className: "device-sheet", autocomplete: "off", onsubmit: async submitted => {
      submitted.preventDefault();
      if (submit.disabled) return;
      submit.disabled = true;
      status.textContent = "";
      const value = { request, name: name.value, answers: Object.fromEntries(fields.map(({ question, value }) => [question.id, value()])) };
      const first = name.value.trim();
      // Wait only a little while someone stands here. Sending it again later counts once.
      try { await post("sign-in", { id, key, ...value }, undefined, 8000); }
      catch (error) {
        if (!error.offline) {
          submit.disabled = false;
          status.textContent = error.message;
          status.scrollIntoView({ block: "center" });
          if (!error.changed) return check(error);
          await refresh();
          const next = kiosk?.pages.find(page => page.kind === "desk");
          if (form.isConnected && kiosk) next ? signIn(next, name.value, error.message) : home();
          return;
        }
        waiting.push({ ...value, at: Date.now() });
        store.set(waitingName, JSON.stringify(waiting));
      }
      // Someone may have started over while this was on its way.
      if (form.isConnected) thanks("Thanks, " + first, desk.thanks);
    } }, ask("Your name", name, true), ...fields.map(field => field.node), status, submit);
    draw("page", bar("Sign in"), form);
  }

  function signOut() {
    const name = nameBox(), status = el("p", { className: "device-status", role: "alert" }), choose = el("div", { className: "device-choose" });
    const submit = el("button", { className: "device-large", textContent: "Sign out" });
    name.oninput = () => choose.replaceChildren();
    const send = async visit => {
      if (submit.disabled) return;
      submit.disabled = true;
      status.textContent = "";
      try {
        await sendWaiting();
        const reply = await call("sign-out", { name: name.value, visit });
        if (!form.isConnected) return;
        if (!reply.choose) return thanks("Goodbye, " + reply.name, "You’re signed out.");
        choose.replaceChildren(el("p", { textContent: "More than one person has that name. When did you sign in?" }),
          ...reply.choose.map(({ id, at }) => button(clock(at), () => send(id))));
      } catch (error) {
        status.textContent = error.offline ? "There’s no connection right now. Tell someone at the desk that you’re leaving." : error.message;
        if (error.changed) refresh();
        else check(error);
      } finally { submit.disabled = false; }
    };
    const form = el("form", { className: "device-sheet", autocomplete: "off", onsubmit: submitted => { submitted.preventDefault(); send(); } },
      ask("Your name, the way you typed it when you signed in", name, true), choose, status, submit);
    draw("page", bar("Sign out"), form);
  }

  let sending;
  const sendWaiting = () => sending ||= (async () => {
    while (waiting.length) {
      try { await call("sign-in", waiting[0]); }
      catch (error) {
        // Keep it unless the service read it and can never take it.
        if (error.offline || error.shut || error.turnedOff || !error.changed) break;
      }
      waiting.shift();
      store.set(waitingName, waiting.length ? JSON.stringify(waiting) : null);
    }
    showWaiting();
  })().finally(() => { sending = undefined; });

  // ---- Staff ----

  // A number pad. `enter` gets what was typed, the line for problems, and whether the pad is still on the screen.
  // `secret` shows dots, and `hint` says something about what is typed so far.
  function keypad({ prompt, action, max, secret, problem = "", hint, enter: run }) {
    let typed = "";
    const dots = el("p", { className: "device-dots", role: "status" }), status = el("p", { className: "device-status", role: "alert", textContent: problem });
    const about = hint && el("p", { className: "device-hint", role: "status" });
    const show = () => {
      dots.textContent = secret ? "•".repeat(typed.length) : typed;
      if (secret) dots.setAttribute("aria-label", typed.length + (typed.length === 1 ? " digit" : " digits"));
      if (hint) about.textContent = hint(typed);
    };
    const press = digit => { if (enter.disabled) return; if (typed.length < max) typed += digit; status.textContent = ""; show(); };
    const enter = button(action, async () => {
      if (enter.disabled || !typed) return;
      enter.disabled = true;
      const tried = typed;
      try { await run(tried, status, () => pad.isConnected); }
      finally {
        typed = "";
        show();
        enter.disabled = false;
      }
    }, "device-enter");
    const erase = () => { if (enter.disabled) return; typed = typed.slice(0, -1); show(); };
    const pad = el("div", { className: "device-sheet device-pin" }, el("p", { textContent: prompt }), dots, about,
      el("div", { className: "device-pad" }, ..."123456789".split("").map(digit => button(digit, () => press(digit))),
        Object.assign(button("⌫", erase), { ariaLabel: "Delete" }), button("0", () => press("0")), enter), status);
    keys = pressed => {
      if (!pad.isConnected) return;
      if (/^\d$/.test(pressed.key)) press(pressed.key);
      else if (pressed.key === "Backspace") erase();
      else if (pressed.key === "Enter" && pressed.target.tagName !== "BUTTON") enter.click();
    };
    return pad;
  }
  function staff() {
    draw("page", bar("Staff"), keypad({ prompt: "Enter the staff PIN.", action: "Enter", max: 8, secret: true, async enter(pin, status, here) {
      try {
        const reply = await call("staff", { pin });
        if (here()) staffPage(pin, reply);
      } catch (error) {
        status.textContent = error.offline ? "The PIN can’t be checked without a connection." : error.message;
        check(error);
      }
    } }));
  }
  let keys;
  addEventListener("keydown", pressed => keys?.(pressed));

  function staffPage(pin, { out, here }) {
    const status = el("p", { className: "device-status", role: "status" }), list = el("ul", { className: "device-here" });
    const fill = people => list.replaceChildren(...people.map(person => {
      const leave = button("Sign out", async () => {
        leave.disabled = true;
        try {
          fill((await call("staff-out", { pin, visit: person.id })).here);
          status.textContent = person.name + " is signed out.";
        } catch (error) { status.textContent = error.message; leave.disabled = false; }
      });
      leave.setAttribute("aria-label", "Sign out " + person.name);
      return el("li", {}, el("span", {}, el("strong", { textContent: person.name }), " since " + clock(person.at)), leave);
    }), ...(people.length ? [] : [el("li", { textContent: "Nobody is signed in." })]));
    fill(here);
    draw("page", bar("Staff"), el("div", { className: "device-sheet" }, out && el("h2", { textContent: "Here now" }), out && list, waiting.length > 0 && el("p", { textContent: (waiting.length === 1 ? "1 sign-in is" : waiting.length + " sign-ins are") + " waiting for a connection. Keep the kiosk open until they’re sent." }), status,
      el("div", { className: "device-staff-actions" }, button("Back to the kiosk", home, "device-large"), button("Close the kiosk", close, "device-close"))));
  }

  const station = cmStation({ draw, home: () => home(), call, check, touch: () => touch(), refresh: () => refresh(), keypad, tile });

  // ---- Opening, closing and staying up to date ----

  async function stayAwake() {
    if (!running || document.hidden) return;
    try { lock = await navigator.wakeLock?.request("screen"); } catch { /* The iPad's own Auto-Lock setting decides. */ }
  }
  // Going back or forward stays on the kiosk.
  const hold = () => history.pushState(null, "", "?kiosk=" + encodeURIComponent(id));
  function start() {
    running = true;
    store.set(keyName, key);
    // The key leaves the address bar, so a visitor can't copy it.
    history.replaceState(null, "", "?kiosk=" + encodeURIComponent(id));
    hold();
    document.documentElement.requestFullscreen?.({ navigationUI: "hide" }).catch(() => {});
    stayAwake();
    home();
  }
  function close() {
    running = false;
    store.set(keyName, null);
    key = undefined;
    lock?.release().catch(() => {});
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    say("This kiosk is closed", "To use it again, open its link or its Home Screen icon.");
  }
  addEventListener("popstate", () => { if (running) hold(); });
  document.addEventListener("visibilitychange", () => { stayAwake(); if (!document.hidden) refresh(); });
  addEventListener("contextmenu", event => { if (running) event.preventDefault(); });
  addEventListener("hashchange", () => location.reload());

  function intro() {
    const steps = [["Add it to the Home Screen", "In Safari, tap Share, then Add to Home Screen. Open the kiosk from its new icon, so the address bar is gone."],
      ["Lock the iPad to this app", "In Settings, open Accessibility, then Guided Access, and turn it on. Come back here and press the top button (or the Home button) three times."],
      ["Keep it plugged in", "Set Auto-Lock to Never under Settings, Display & Brightness."]];
    draw("message", el("div", { className: "device-message device-intro" }, el("h1", { textContent: kiosk.title, tabIndex: -1, "data-focus": "" }),
      el("p", { textContent: "Get the iPad ready before visitors use it. Without Guided Access, visitors can leave this page." }),
      el("ol", {}, ...steps.map(([title, text]) => el("li", {}, el("strong", { textContent: title }), el("span", { textContent: text })))), button("Start the kiosk", start, "device-large")));
  }

  // A link that stopped working closes the kiosk. Everything else can fix itself.
  function check(error) {
    if (!error.shut && !error.turnedOff) return;
    station.end();
    kiosk = undefined;
    rev = undefined;
    say("This kiosk isn’t available", error.message, button("Try again", refresh, "device-large"));
  }
  let refreshing;
  const refresh = () => refreshing ||= (async () => {
    if (!key) return kiosk || screen ? undefined : say("This kiosk isn’t open", "Open the full link, or scan its QR code again.");
    try {
      const reply = await call("read", { rev });
      if (!key) return;
      const first = !kiosk;
      rev = reply.rev;
      if (reply.kiosk) kiosk = reply.kiosk;
      document.title = kiosk.title;
      if (first) {
        if (running) { hold(); stayAwake(); home(); } else intro();
      } else if (reply.kiosk && screen === "home") home();
      if (waiting.length) await sendWaiting();
    } catch (error) {
      if (!kiosk && !error.shut && !error.turnedOff) say("Can’t open the kiosk yet", error.message, button("Try again", refresh, "device-large"));
      else check(error);
    }
  })().finally(() => { refreshing = undefined; });

  // ---- Going back to the start when someone walks away ----

  function touch() {
    active = Date.now();
    asking?.remove();
    asking = undefined;
  }
  // "click" rather than "pointerdown", so the tap that closes the question can't reach what is behind it.
  for (const name of ["click", "keydown", "input", "wheel", "touchmove"]) addEventListener(name, touch, { capture: true, passive: true });
  // The first touch inside a frame moves the focus there.
  addEventListener("blur", touch);
  let checked = Date.now();
  setInterval(() => {
    // Checks for changes once a minute, or sooner while something is waiting to be sent.
    if (Date.now() - checked >= (waiting.length || !kiosk ? 20000 : 60000)) {
      checked = Date.now();
      refresh();
    }
    if (!running || !kiosk || ["home", "message"].includes(screen)) return;
    // Nothing tells the kiosk that someone is reading a page from Sites, so give them longer.
    const limit = host.querySelector("iframe") ? Math.max(kiosk.idle, 120) : kiosk.idle;
    const left = Math.ceil(limit - (Date.now() - active) / 1000);
    if (left <= 0) return home();
    if (left > ASK) return;
    if (!asking) {
      // The camera would cover the question.
      station.pause();
      asking = el("div", { className: "device-ask", role: "alertdialog", "aria-labelledby": "ask-title" }, el("div", {}, el("h2", { id: "ask-title", textContent: "Still there?" }), el("p"), button("I’m still here", touch, "device-large")));
      host.append(asking);
      asking.querySelector("button").focus();
    }
    asking.querySelector("p").textContent = "Going back to the start in " + left + (left === 1 ? " second." : " seconds.");
  }, 1000);
  addEventListener("online", refresh);

  say("Opening the kiosk…", "");
  screen = "";
  refresh();
})();
