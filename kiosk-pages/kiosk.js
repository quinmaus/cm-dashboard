"use strict";

// The pages for people who set up kiosks. Visitors use only device.js.
if (!new URLSearchParams(location.search).has("kiosk")) (() => {
  const { colors, el, button, moment, clock, qr, save: saveFile } = cmKiosk;
  const byId = id => document.getElementById(id);
  const status = byId("status");
  const editorStatus = byId("editor-status");
  const dialog = byId("dialog");
  const panel = byId("panel");
  const tabs = ["pages", "visitors", "device"];
  const kinds = { desk: "Sign-in desk", notice: "Notice", form: "Form", site: "Page from Sites", station: "Inventory station" };
  const questionKinds = { text: "Short answer", choice: "Pick one", email: "Email address", phone: "Phone number", agree: "Something to agree to" };
  const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), value => "abcdefghijklmnopqrstuvwxyz234567"[value % 32]).join("");
  const newPin = () => String(crypto.getRandomValues(new Uint32Array(1))[0] % 10000).padStart(4, "0");
  const link = ({ id, key }) => location.origin + location.pathname + "?kiosk=" + id + "#" + key;
  const count = (value, word) => value.toLocaleString("en-US") + " " + word + (value === 1 ? "" : "s");

  // The open kiosk: { id, revision, kiosk, key, seen, here }.
  let current;
  let tab = "pages";
  let dirty = false;
  let view;
  let since = "week";

  async function api(action, value) {
    try { return await cmKiosk.post(action, value, sessionStorage.getItem("cm-apps.session")); }
    catch (error) {
      if (error.message !== "Sign in again.") throw error;
      // This renews a session that ran out while the page was open.
      await cmSession.request("account");
      return cmKiosk.post(action, value, sessionStorage.getItem("cm-apps.session"));
    }
  }
  const work = (control, busy, run, feedback = editorStatus) => cmKiosk.work(control, busy, run, feedback);

  function ask(title, message, action, run) {
    const feedback = el("p", { role: "status", className: "desk-status" });
    const confirm = button(action, () => work(confirm, "Working…", async () => { await run(); dialog.close(); }, feedback), "primary");
    dialog.replaceChildren(el("h2", { id: "dialog-heading", textContent: title }), el("p", { textContent: message }), feedback,
      el("div", { className: "desk-actions" }, confirm, button("Cancel", () => dialog.close())));
    dialog.showModal();
  }

  // ---- The list of kiosks ----

  const fresh = {
    desk: () => ({ id: newId(), kind: "desk", out: true, thanks: "Please take a seat. Someone will be with you soon.", questions: [{ id: newId(), label: "Who are you here to see?", kind: "text", required: false }] }),
    notice: () => ({ id: newId(), kind: "notice", name: "", text: "" }),
    form: () => ({ id: newId(), kind: "form", name: "", url: "" }),
    site: () => ({ id: newId(), kind: "site", name: "", url: "" }),
    station: () => ({ id: newId(), kind: "station", name: "Inventory" })
  };
  byId("new-kiosk").onclick = () => work(byId("new-kiosk"), "Creating…", async () => {
    current = await api("save", { id: crypto.randomUUID(), revision: null, kiosk: { title: "Front desk", welcome: "Welcome! Please sign in.", color: "green",
      idle: Number(cmLayout.setting("idle")) || 60, keep: Number(cmLayout.setting("keep")) || 90, pin: newPin(), pages: [fresh.desk()] } });
    go(current.id);
    byId("kiosk-title")?.select();
  }, status);

  // A running kiosk checks in at least every few minutes.
  const online = seen => seen && Date.now() - seen < 600000;
  const lastSeen = seen => online(seen) ? "Running now" : seen ? "Last open " + moment(seen) : "Not opened on a device yet";

  function drawList(kiosks) {
    byId("kiosk-list").replaceChildren(...kiosks.sort((a, b) => a.title.localeCompare(b.title)).map(item => {
      const swatch = el("span", { className: "desk-swatch", "aria-hidden": "true" });
      swatch.style.background = colors[item.color];
      return el("li", {}, swatch, el("div", {}, el("a", { href: "?open=" + item.id, textContent: item.title, onclick: clicked => {
        if (clicked.ctrlKey || clicked.metaKey || clicked.shiftKey) return;
        clicked.preventDefault();
        go(item.id);
      } }), el("p", { textContent: count(item.pages, "page") + " · " + lastSeen(item.seen) })),
      item.out && el("span", { className: "desk-badge" + (item.here ? " on" : ""), textContent: item.here + " here now" }),
      el("div", { className: "desk-actions" }, button("Visitors", () => go(item.id, "visitors"))));
    }), ...(kiosks.length ? [] : [el("li", { textContent: "No kiosks yet. Make one, then open its link on an iPad." })]));
  }

  // ---- Moving between pages ----

  function go(id, next = "pages") {
    if (!leave(id)) return;
    history.pushState(null, "", id ? "?" + new URLSearchParams({ open: id, ...(next !== "pages" && { tab: next }) }) : location.pathname);
    route();
  }
  const leave = id => !dirty || id === current?.id || confirm("Leave without saving your changes?");

  async function route() {
    const query = new URLSearchParams(location.search);
    const id = query.get("open");
    tab = tabs.includes(query.get("tab")) ? query.get("tab") : "pages";
    const here = view = {};
    byId("home").hidden = Boolean(id);
    byId("editor").hidden = !id;
    document.title = "Kiosk | CM Apps";
    if (!id) {
      current = undefined;
      setDirty(false);
      status.textContent = "Loading your kiosks…";
      try {
        const { kiosks } = await api("list");
        if (here !== view) return;
        drawList(kiosks);
        status.textContent = "";
      } catch (error) { if (here === view) status.textContent = error.message; }
      return;
    }
    if (current?.id !== id) {
      current = undefined;
      setDirty(false);
      byId("editor-title").textContent = "";
      byId("editor-state").hidden = true;
      byId("editor-actions").replaceChildren();
      panel.replaceChildren();
      editorStatus.textContent = "Opening…";
      try {
        const loaded = await api("get", { id });
        if (here !== view) return;
        current = loaded;
      } catch (error) {
        if (here === view) editorStatus.textContent = error.message;
        return;
      }
    }
    editorStatus.textContent = "";
    drawEditor();
  }

  addEventListener("popstate", () => {
    const id = new URLSearchParams(location.search).get("open");
    if (leave(id)) route();
    else history.pushState(null, "", "?" + new URLSearchParams({ open: current.id, tab }));
  });
  addEventListener("beforeunload", leaving => { if (dirty) leaving.preventDefault(); });
  byId("back").onclick = clicked => { clicked.preventDefault(); go(); };

  for (const node of document.querySelectorAll("[data-tab]")) {
    node.onclick = () => current && go(current.id, node.dataset.tab);
    node.onkeydown = pressed => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[pressed.key];
      if (!step || !current) return;
      const next = tabs[(tabs.indexOf(node.dataset.tab) + step + tabs.length) % tabs.length];
      go(current.id, next);
      byId("tab-" + next).focus();
    };
  }

  // ---- Setting up ----

  function setDirty(value) {
    dirty = value;
    const save = byId("save");
    if (save) save.textContent = value ? "Save changes" : "Saved";
    save?.classList.toggle("primary", value);
  }
  const changed = () => { if (!dirty) setDirty(true); };

  let saving = false;
  async function save() {
    // Typing while a save is on its way stays unsaved, so it isn't lost.
    if (saving) throw new Error("Still saving. Try again in a moment.");
    saving = true;
    const { id, revision, kiosk } = current;
    const sent = JSON.stringify(kiosk);
    try {
      const saved = await api("save", { id, revision, kiosk });
      if (current?.id !== id) return;
      // The boxes on the page belong to this copy of the kiosk, so it stays.
      const same = JSON.stringify(kiosk) === sent;
      const acting = byId("editor-actions").contains(document.activeElement);
      current = { ...saved, kiosk };
      setDirty(!same);
      drawHead();
      if (acting) byId("save").focus();
    } finally { saving = false; }
  }

  function drawHead() {
    const { id, kiosk, seen, here } = current;
    byId("editor-title").textContent = kiosk.title || "Untitled";
    document.title = (kiosk.title || "Untitled") + " | Kiosk";
    const state = byId("editor-state");
    state.hidden = false;
    state.textContent = lastSeen(seen);
    state.classList.toggle("on", Boolean(online(seen)));
    byId("tab-visitors").textContent = "Visitors" + (here ? " (" + here.toLocaleString("en-US") + " here)" : "");
    const saveButton = button("Saved", () => work(saveButton, "Saving…", async () => { await save(); return online(current.seen) ? "Saved. The iPad changes within a minute." : "Saved."; }));
    saveButton.id = "save";
    byId("editor-actions").replaceChildren(saveButton,
      button("Delete", () => ask("Delete this kiosk?", "The iPad stops working as a kiosk, and the visitor list is erased. You can’t undo it.", "Delete", async () => {
        await api("delete", { id });
        setDirty(false);
        go();
      }), "desk-delete"));
    setDirty(dirty);
  }

  function drawEditor() {
    drawHead();
    for (const node of document.querySelectorAll("[data-tab]")) {
      const selected = node.dataset.tab === tab;
      node.setAttribute("aria-selected", String(selected));
      node.tabIndex = selected ? 0 : -1;
    }
    panel.setAttribute("aria-labelledby", "tab-" + tab);
    ({ pages: drawPages, visitors: drawVisitors, device: drawDevice })[tab]();
  }

  // An input kept in step with one value of the kiosk.
  function input(target, name, props = {}, tag = "input") {
    const node = el(tag, { ...props, value: target[name] ?? "" });
    node.addEventListener("input", () => { target[name] = node.value; changed(); });
    return node;
  }
  const labeled = (text, node, help) => el("label", { className: "desk-field" }, text, node, help && el("small", { textContent: help }));
  const check = (target, name, text) => {
    const box = el("input", { type: "checkbox", checked: Boolean(target[name]), onchange: () => { target[name] = box.checked; changed(); } });
    return el("label", { className: "desk-check" }, box, text);
  };
  const pick = (target, name, choices, after) => {
    const node = el("select", {}, ...choices.map(([value, text]) => new Option(text, value)));
    node.value = target[name];
    node.onchange = () => { target[name] = typeof choices[0][0] === "number" ? Number(node.value) : node.value; changed(); after?.(); };
    return node;
  };
  // Buttons that move or remove one item of a list.
  function order(list, index, name, redraw) {
    const move = step => { list.splice(index + step, 0, ...list.splice(index, 1)); changed(); redraw(list[index + step].id); };
    const act = (text, label, run, disabled) => Object.assign(button(text, run), { ariaLabel: label + " " + name, title: label, disabled });
    return el("div", { className: "desk-order" }, act("↑", "Move up", () => move(-1), !index), act("↓", "Move down", () => move(1), index === list.length - 1),
      act("×", "Remove", () => { list.splice(index, 1); changed(); redraw(list[Math.max(0, index - 1)]?.id); }));
  }

  function drawQuestion(questions, index, redraw) {
    const question = questions[index], place = "question " + (index + 1);
    const choices = question.kind === "choice" && el("textarea", { rows: Math.min(8, Math.max(3, question.options.length + 1)), value: question.options.join("\n"), placeholder: "One choice on each line" });
    if (choices) choices.oninput = () => { question.options = choices.value.split("\n").map(line => line.trim()).filter(Boolean); changed(); };
    return el("li", { id: "item-" + question.id }, el("div", { className: "desk-item" }, input(question, "label", { maxLength: 150, "aria-label": "Words for " + place, placeholder: question.kind === "agree" ? "Such as: I agree to the visitor rules" : "Your question" }),
      Object.assign(pick(question, "kind", Object.entries(questionKinds), () => {
        if (question.kind === "choice") question.options ||= [];
        redraw(question.id);
      }), { ariaLabel: "Kind of " + place }), order(questions, index, place, redraw)),
    choices && labeled("Choices", choices), question.kind === "agree" && labeled("What they agree to (optional)", input(question, "text", { maxLength: 3000, rows: 4 }, "textarea"), "It’s shown above the box they check."),
    check(question, "required", question.kind === "agree" ? "They have to agree to sign in" : "They have to answer"));
  }

  function drawPage(pages, index, redraw) {
    const page = pages[index], place = "page " + (index + 1);
    const head = el("div", { className: "desk-heading" }, el("h4", { textContent: kinds[page.kind] }), order(pages, index, place, redraw));
    if (page.kind === "desk") {
      const list = el("ul", { className: "desk-questions" });
      const draw = focus => {
        list.replaceChildren(...page.questions.map((question, place) => drawQuestion(page.questions, place, draw)));
        add.hidden = page.questions.length >= 10;
        if (focus) list.querySelector("#item-" + focus + " input")?.focus();
      };
      const add = button("Add a question", () => {
        const question = { id: newId(), label: "", kind: "text", required: false };
        page.questions.push(question);
        changed();
        draw(question.id);
      });
      draw();
      return el("li", { id: "item-" + page.id }, head, el("p", { textContent: "Visitors type their name, then answer your questions." }), list, add,
        check(page, "out", "Visitors sign out when they leave"), labeled("Message after signing in (optional)", input(page, "thanks", { maxLength: 300 })));
    }
    if (page.kind === "station") {
      return el("li", { id: "item-" + page.id }, head, el("p", {}, "People check things out and in, and add, move or remove items. The items are the ones in your ", el("a", { href: "https://inventory.charlesmaus.com/", textContent: "Home Inventory" }),
        ". Everyone enters a user number and PIN, which you set under People in ", el("a", { href: "https://checkout.charlesmaus.com/#people", textContent: "Checkout" }), "."),
      labeled("Name on the button", input(page, "name", { maxLength: 40 })));
    }
    return el("li", { id: "item-" + page.id }, head, labeled("Name on the button", input(page, "name", { maxLength: 40, placeholder: { notice: "Such as Wi-Fi or Rules", form: "Such as Give feedback", site: "Such as About us" }[page.kind] })),
      page.kind === "notice" ? labeled("Words on the page", input(page, "text", { maxLength: 5000, rows: 5 }, "textarea"))
        : labeled("Link", input(page, "url", { type: "url", maxLength: 300, placeholder: page.kind === "form" ? "https://forms.charlesmaus.com/?form=…" : "https://pages.charlesmaus.com/…" }),
          page.kind === "form" ? "Copy it from Share in Forms. The form has to be open for answers." : "Copy it from Sites. Pages with a password, or for certain people, can’t open on a kiosk."));
  }

  function drawPages() {
    const { kiosk } = current;
    const title = input(kiosk, "title", { id: "kiosk-title", maxLength: 80, required: true, className: "desk-title" });
    title.addEventListener("input", () => { byId("editor-title").textContent = title.value || "Untitled"; });
    const swatches = el("div", { className: "desk-colors", role: "radiogroup", "aria-label": "Color" }, ...Object.entries(colors).map(([id, value]) => {
      const name = id[0].toUpperCase() + id.slice(1);
      const choice = el("input", { type: "radio", name: "color", value: id, checked: id === kiosk.color, "aria-label": name, title: name, onchange: () => { kiosk.color = id; changed(); } });
      choice.style.setProperty("--swatch", value);
      return choice;
    }));
    const list = el("ul", { className: "desk-pages" });
    const add = el("div", { className: "desk-actions" });
    const draw = focus => {
      list.replaceChildren(...kiosk.pages.map((page, index) => drawPage(kiosk.pages, index, draw)));
      add.replaceChildren(...(kiosk.pages.length >= 8 ? [] : Object.entries(kinds).filter(([kind]) => !["desk", "station"].includes(kind) || !kiosk.pages.some(page => page.kind === kind))
        .map(([kind, name]) => button("Add " + { desk: "a sign-in desk", notice: "a notice", form: "a form", site: "a page from Sites", station: "an inventory station" }[kind], () => {
          const page = fresh[kind]();
          kiosk.pages.push(page);
          changed();
          draw(page.id);
        }))));
      if (focus) list.querySelector("#item-" + focus + " input")?.focus();
    };
    draw();
    panel.replaceChildren(
      el("section", { className: "card" }, el("h3", { textContent: "Welcome screen" }), labeled("Name", title),
        labeled("Welcome message (optional)", input(kiosk, "welcome", { maxLength: 300 })), el("div", { className: "desk-field" }, "Color", swatches)),
      el("section", { className: "card" }, el("h3", { textContent: "Pages" }), el("p", { textContent: "Visitors can open only these." }), list, add),
      el("section", { className: "card" }, el("h3", { textContent: "Settings" }), el("div", { className: "desk-row" },
        labeled("Staff PIN", input(kiosk, "pin", { inputMode: "numeric", maxLength: 8, autocomplete: "off" }), "4 to 8 digits. Staff need it to see who is here or close the kiosk."),
        labeled("Go back to the start after", pick(kiosk, "idle", [[30, "30 seconds"], [60, "1 minute"], [120, "2 minutes"], [300, "5 minutes"]]), "When nobody is touching the screen."),
        labeled("Erase visits after", pick(kiosk, "keep", [[7, "7 days"], [30, "30 days"], [90, "90 days"], [365, "1 year"]]), "Old visits are erased for good."))));
  }

  // ---- Visitors ----

  const ranges = { today: "Today", week: "Last 7 days", month: "Last 30 days", all: "Everything" };
  function start(range) {
    const day = new Date();
    day.setHours(0, 0, 0, 0);
    if (range === "all") return 0;
    day.setDate(day.getDate() - { today: 0, week: 6, month: 29 }[range]);
    return day.getTime();
  }

  async function drawVisitors() {
    const here = view = {};
    const { id } = current;
    if (!panel.querySelector("#visit-list")) panel.replaceChildren(el("p", { role: "status", textContent: "Loading visitors…" }));
    let loaded;
    try { loaded = await api("visits", { id, since: start(since) }); }
    catch (error) {
      if (here === view) panel.replaceChildren(el("p", { textContent: error.message }), button("Try again", drawVisitors));
      return;
    }
    if (here !== view) return;
    // Unsaved changes in Set up stay, so only the numbers are taken from here.
    Object.assign(current, { here: loaded.here, seen: loaded.seen });
    drawHead();
    const { visits } = loaded, present = new Set(loaded.present), out = loaded.kiosk.pages.some(page => page.out);
    const figure = (value, label) => el("div", {}, el("strong", { textContent: value.toLocaleString("en-US") }), el("span", { textContent: label }));
    const search = el("input", { type: "search", placeholder: "Name or answer", "aria-label": "Find a visitor", value: panel.querySelector("#visit-search")?.value || "", id: "visit-search" });
    const range = el("select", { "aria-label": "Show visits from" }, ...Object.entries(ranges).map(([value, text]) => new Option(text, value)));
    range.value = since;
    range.onchange = () => { since = range.value; drawVisitors(); };
    const list = el("ul", { id: "visit-list", className: "desk-visits" }), more = button("Show more", () => add());

    const row = visit => {
      const inside = present.has(visit.id);
      const leaveButton = button("Sign out", () => work(leaveButton, "Signing out…", async () => { await api("out", { id, visit: visit.id }); drawVisitors(); return visit.name + " is signed out."; }));
      leaveButton.setAttribute("aria-label", "Sign out " + visit.name);
      const remove = button("Delete", () => ask("Delete this visit?", visit.name + "’s visit on " + moment(visit.at) + " is erased. You can’t undo it.", "Delete", async () => { await api("remove", { id, visit: visit.id }); drawVisitors(); }), "desk-delete");
      remove.setAttribute("aria-label", "Delete the visit of " + visit.name);
      return el("li", {}, el("div", {}, el("strong", { textContent: visit.name }),
        el("p", { textContent: moment(visit.at) + (visit.out ? " to " + (new Date(visit.out).toDateString() === new Date(visit.at).toDateString() ? clock(visit.out) : moment(visit.out)) : out && !inside ? " · didn’t sign out" : "") }),
        visit.answers.length > 0 && el("dl", {}, ...visit.answers.map(([label, answer]) => el("div", {}, el("dt", { textContent: label }), el("dd", { textContent: answer }))))),
      inside && el("span", { className: "desk-badge on", textContent: "Here now" }), el("div", { className: "desk-actions" }, inside && leaveButton, remove));
    };
    let matches = [];
    function add() {
      list.append(...matches.slice(list.children.length, list.children.length + 50).map(row));
      more.hidden = list.children.length >= matches.length;
    }
    function find() {
      const words = search.value.toLowerCase().trim();
      matches = visits.filter(visit => !words || (visit.name + " " + visit.answers.map(([, answer]) => answer).join(" ")).toLowerCase().includes(words))
        .sort((a, b) => present.has(b.id) - present.has(a.id) || b.at - a.at);
      list.replaceChildren();
      add();
      if (!matches.length) list.append(el("li", { textContent: visits.length ? "Nobody matches that." : "No visits in this time." }));
    }
    search.oninput = find;
    const today = start("today");
    panel.replaceChildren(el("div", { className: "desk-figures" }, out && figure(loaded.here, "here now"), figure(visits.filter(visit => visit.at >= today).length, "today"), figure(visits.length, ranges[since].toLowerCase())),
      el("div", { className: "desk-actions" }, range, button("Refresh", drawVisitors), visits.length > 0 && button("Download list", () => download(loaded.kiosk, visits)),
        button("Erase all visits", () => ask("Erase every visit?", "The whole visitor list of this kiosk is erased, including people who are here now. You can’t undo it.", "Erase", async () => { await api("clear", { id }); drawVisitors(); }), "desk-delete")),
      el("section", { className: "card" }, search, list, more));
    find();
  }

  function download({ title, pages }, visits) {
    const stamp = at => at ? new Date(at - new Date(at).getTimezoneOffset() * 60000).toISOString().slice(0, 16).replace("T", " ") : "";
    // Questions change over time, so the columns are today's questions, then older ones that these visits answered.
    const labels = [...new Set([...pages.flatMap(page => page.questions || []).map(question => question.label), ...visits.flatMap(visit => visit.answers.map(([label]) => label))])];
    const rows = [["Name", "Signed in", "Signed out", ...labels], ...visits.map(visit => {
      const answers = new Map(visit.answers);
      return [visit.name, stamp(visit.at), stamp(visit.out), ...labels.map(label => answers.get(label) || "")];
    })];
    // Anyone can sign in, so text that a spreadsheet would run as a formula stays text.
    const cell = value => '"' + (/^[\s\uFEFF]*[=+\-@]/.test(value) ? "'" + value : value).replaceAll('"', '""') + '"';
    saveFile(new Blob(["\uFEFF" + rows.map(row => row.map(cell).join(",")).join("\r\n")], { type: "text/csv" }), title + " visitors.csv");
  }

  // ---- The iPad ----

  function drawDevice() {
    const address = link(current), feedback = el("p", { role: "status", className: "desk-status" });
    const copyButton = button("Copy link", () => cmKiosk.copy(address, feedback, "Link copied."), "primary");
    const step = (title, text) => el("li", {}, el("strong", { textContent: title }), " ", text);
    panel.replaceChildren(
      ...(dirty ? [el("p", { className: "card desk-unsaved", textContent: "You have changes that aren’t saved yet. The iPad shows them after you save." })] : []),
      el("section", { className: "card desk-open" }, el("div", {}, el("h3", { textContent: "Open it on the iPad" }),
        el("p", { textContent: "Point the iPad’s camera at the code, or send it the link. The iPad doesn’t need an account. Anyone with the link can sign people in and out, but not see the list." }),
        el("div", { className: "desk-actions" }, copyButton, el("a", { className: "desk-button", href: address, target: "_blank", rel: "noopener", textContent: "Try it here" }),
          button("Make a new link", () => ask("Make a new link?", "The old link stops working, so the iPad has to be set up again.", "Make a new link", async () => {
            const { key, seen } = await api("key-reset", { id: current.id });
            Object.assign(current, { key, seen });
            drawEditor();
            editorStatus.textContent = "Made a new link. Open it on the iPad.";
          }))), feedback), qr(address, "QR code that opens this kiosk")),
      el("section", { className: "card" }, el("h3", { textContent: "Lock the iPad to the kiosk" }),
        el("p", { textContent: "A web page can’t stop people from leaving the browser. Guided Access, which is built into every iPad, does." }),
        el("ol", { className: "desk-steps" }, step("Add it to the Home Screen.", "In Safari, tap Share, then Add to Home Screen. Open the kiosk from its new icon, and tap Start the kiosk."),
          step("Turn on Guided Access.", "In Settings, open Accessibility, then Guided Access. Turn it on and set a passcode there."),
          step("Lock it.", "Go back to the kiosk and press the top button three times, or the Home button on older iPads. Then tap Start."),
          step("Keep the screen on.", "In Settings, open Display & Brightness and set Auto-Lock to Never. Keep the iPad plugged in.")),
        el("p", { textContent: "To unlock it, press the button three times again and enter the Guided Access passcode. To close the kiosk itself, tap Staff and enter your PIN." }),
        el("p", { textContent: "If you’re signed in to CM Apps or other sites on that iPad, sign out first." })));
  }

  // ---- Start ----

  byId("sign-in").onclick = clicked => {
    clicked.currentTarget.disabled = true;
    cmSession.start().catch(error => { status.textContent = error.message; byId("sign-in").disabled = false; });
  };
  byId("sign-out").onclick = async clicked => {
    clicked.currentTarget.disabled = true;
    await cmSession.request("signout").catch(() => {});
    cmSession.clear();
    location.reload();
  };

  (async () => {
    status.textContent = "Opening Kiosk…";
    let session;
    try { session = await cmSession.load(); }
    catch (error) {
      status.textContent = error.message;
      byId("sign-in").hidden = false;
      return;
    }
    status.textContent = "";
    byId("sign-in").hidden = Boolean(session);
    if (!session) {
      status.append("Kiosk is invite-only. ", el("a", { href: "https://login.charlesmaus.com/#invite-request-card", textContent: "Request access on the CM Apps homepage." }));
      return;
    }
    byId("sign-out").hidden = false;
    byId("library").hidden = false;
    route();
  })();
})();
