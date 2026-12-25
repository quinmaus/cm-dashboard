"use strict";

// The pages for people who make forms. People answering one use only answer.js.
if (!new URLSearchParams(location.search).has("form")) (() => {
  const { el, button, draw, intro, when } = cmForms;
  const byId = id => document.getElementById(id);
  const status = byId("status");
  const editorStatus = byId("editor-status");
  const dialog = byId("dialog");
  const panel = byId("panel");
  const types = { short: "Short text", long: "Long text", choice: "Multiple choice", checks: "Checkboxes", dropdown: "Dropdown",
    rating: "Rating", number: "Number", date: "Date", email: "Email address" };
  const kinds = { survey: ["Survey", "Ask what people think."], signup: ["Sign-up", "Give each choice a number of spots."],
    quiz: ["Quiz", "Mark the right answers and score itself."] };
  const states = { "": "Open", off: "Not open", time: "Closed", full: "Full" };
  const tabs = ["questions", "settings", "answers"];
  const picks = question => ["choice", "checks", "dropdown"].includes(question.type);
  const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), value => "abcdefghijklmnopqrstuvwxyz234567"[value % 32]).join("");
  const link = id => location.origin + location.pathname + "?form=" + id;
  const plural = (count, word) => count + " " + word + (count === 1 ? "" : "s");

  // The open form: { id, revision, open, form, count, closed, sheet }.
  let current;
  let tab = "questions";
  let dirty = false;
  let results;
  let view;

  async function api(action, value) {
    try { return await cmForms.post(action, value, sessionStorage.getItem("cm-apps.session")); }
    catch (error) {
      if (error.message !== "Sign in again.") throw error;
      // This renews a session that ran out while the page was open.
      await cmSession.request("account");
      return cmForms.post(action, value, sessionStorage.getItem("cm-apps.session"));
    }
  }

  async function work(control, busy, run, feedback = editorStatus) {
    if (control.disabled) return;
    control.disabled = true;
    feedback.textContent = busy;
    try { feedback.textContent = await run() || ""; }
    catch (error) { feedback.textContent = error.message; }
    finally { control.disabled = false; }
  }

  function ask(title, message, action, run) {
    const feedback = el("p", { role: "status" });
    const confirm = button(action, () => work(confirm, "Working…", async () => { await run(); dialog.close(); }, feedback), "primary");
    dialog.replaceChildren(el("h2", { id: "dialog-heading", textContent: title }), el("p", { textContent: message }), feedback,
      el("div", { className: "forms-actions" }, confirm, button("Cancel", () => dialog.close())));
    dialog.showModal();
  }

  // ---- The list of forms ----

  const option = text => ({ id: newId(), text });
  const question = (type, title, more) => ({ id: newId(), type, title, help: "", required: false, ...more });
  const starts = {
    survey: () => [question("choice", "How was it?", { options: ["Great", "Good", "Not so good"].map(option) }),
      question("long", "What could be better?")],
    signup: () => [question("short", "Your name", { required: true }),
      question("choice", "What would you like to sign up for?", { required: true, options: ["First choice", "Second choice"].map(text => ({ ...option(text), spots: 5 })) })],
    quiz: () => [question("short", "Your name", { required: true }),
      question("choice", "What is 2 + 2?", { points: 1, options: [option("3"), { ...option("4"), correct: true }, option("5")] })]
  };

  async function create(form, control, feedback = status) {
    await work(control, "Creating…", async () => {
      current = await api("save", { id: crypto.randomUUID(), revision: null, open: false, form });
      go(current.id, "questions");
    }, feedback);
  }

  byId("kinds").append(...Object.entries(kinds).map(([kind, [title, about]]) => {
    const control = button("", () => create({ kind, title: "Untitled " + title.toLowerCase(), showScore: true, questions: starts[kind]() }, control));
    control.append(el("strong", { textContent: title }), el("span", { textContent: about }));
    return control;
  }));

  let forms = [];
  function drawList() {
    const byName = cmLayout.setting("order") === "name";
    const sorted = [...forms].sort((a, b) => byName ? a.title.localeCompare(b.title) : b.updated - a.updated);
    byId("form-list").replaceChildren(...sorted.map(form => el("li", {},
      el("div", {}, el("a", { href: "?open=" + form.id, textContent: form.title, onclick: event => {
        if (event.ctrlKey || event.metaKey || event.shiftKey) return;
        event.preventDefault();
        go(form.id, "questions");
      } }),
      el("p", { textContent: kinds[form.kind][0] + " · " + plural(form.count, "answer") + (form.closes && !form.closed ? " · Open until " + when(form.closes) : "") })),
      badge(form.closed),
      el("div", { className: "forms-actions" }, button("Answers", () => go(form.id, "answers")),
        !form.closed && copyButton(form.id, status)))),
    ...(forms.length ? [] : [el("li", { textContent: "You have no forms yet. Start one above." })]));
  }
  cmLayout.follow("order", drawList);

  const badge = closed => el("span", { className: "forms-badge" + (closed ? "" : " on"), textContent: states[closed] });
  const copyButton = (id, feedback) => button("Copy link", async () => {
    try {
      await navigator.clipboard.writeText(link(id));
      feedback.textContent = "Link copied. Anyone with it can answer.";
    } catch { feedback.textContent = "Copy this link: " + link(id); }
  });

  // ---- Moving between pages ----

  function go(id, next = "questions") {
    if (!leave(id)) return;
    history.pushState(null, "", id ? "?" + new URLSearchParams({ open: id, ...(next !== "questions" && { tab: next }) }) : location.pathname);
    route();
  }
  const leave = id => !dirty || id === current?.id || confirm("Leave without saving your changes?");

  async function route() {
    const query = new URLSearchParams(location.search);
    const id = query.get("open");
    tab = tabs.includes(query.get("tab")) ? query.get("tab") : "questions";
    const here = view = {};
    byId("home").hidden = Boolean(id);
    byId("editor").hidden = !id;
    document.title = "Forms | CM Apps";
    if (!id) {
      current = undefined;
      setDirty(false);
      status.textContent = "Loading your forms…";
      try {
        const list = (await api("list")).forms;
        if (here !== view) return;
        forms = list;
        drawList();
        status.textContent = "";
      } catch (error) { if (here === view) status.textContent = error.message; }
      return;
    }
    if (current?.id !== id) {
      current = undefined;
      results = undefined;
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
        editorStatus.textContent = "";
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
  addEventListener("beforeunload", event => { if (dirty) event.preventDefault(); });
  byId("back").onclick = event => { event.preventDefault(); go(); };

  for (const node of document.querySelectorAll("[data-tab]")) {
    node.onclick = () => current && go(current.id, node.dataset.tab);
    node.onkeydown = event => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
      if (!step || !current) return;
      const next = tabs[(tabs.indexOf(node.dataset.tab) + step + tabs.length) % tabs.length];
      go(current.id, next);
      byId("tab-" + next).focus();
    };
  }

  // ---- Editing ----

  function setDirty(value) {
    dirty = value;
    const save = byId("save");
    if (save) save.textContent = value ? "Save changes" : "Saved";
    save?.classList.toggle("primary", value);
  }
  const changed = () => { if (!dirty) setDirty(true); };

  // Leaves out choices with no text, so an extra empty line never stops a save.
  function tidy(form) {
    return { ...form, questions: form.questions.map(item => picks(item)
      ? { ...item, options: (item.options || []).filter(choice => choice.text.trim()) } : item) };
  }

  let saving = false;
  async function save(open = current.open) {
    // Typing while a save is on its way stays unsaved, so it isn't lost.
    if (saving) throw new Error("Still saving. Try again in a moment.");
    saving = true;
    const { id, revision, form } = current;
    const sent = JSON.stringify(form);
    try {
      const saved = await api("save", { id, revision, open, form: tidy(form) });
      if (current?.id !== id) return;
      const same = JSON.stringify(current.form) === sent;
      // Someone in the middle of a box keeps the form that the boxes on the page belong to.
      const typing = panel.contains(document.activeElement);
      const acting = byId("editor-actions").contains(document.activeElement);
      current = { ...saved, form: same && !typing ? saved.form : current.form };
      results = undefined;
      setDirty(!same);
      drawHead();
      if (same && !typing && tab !== "answers") drawPanel();
      if (acting) byId("save").focus();
    } finally { saving = false; }
  }

  function drawHead() {
    const { id, form, open, closed, count } = current;
    byId("editor-title").textContent = form.title || "Untitled";
    document.title = (form.title || "Untitled") + " | Forms";
    const state = byId("editor-state");
    state.hidden = false;
    state.textContent = states[closed];
    state.classList.toggle("on", !closed);
    byId("tab-answers").textContent = "Answers" + (count ? " (" + count + ")" : "");
    const saveButton = button("Saved", () => work(saveButton, "Saving…", async () => { await save(); return "Saved."; }));
    saveButton.id = "save";
    const openButton = open
      ? button("Close form", () => work(openButton, "Closing…", async () => { await save(false); return "Closed. People with the link can’t send answers now."; }))
      : button("Open for answers", () => work(openButton, "Opening…", async () => { await save(true); share(); }), "primary");
    byId("editor-actions").replaceChildren(saveButton, openButton, ...(open ? [copyButton(id, editorStatus)] : []),
      button("Preview", preview), button("Make a copy", event => ask("Make a copy?", "The copy has the same questions and settings, and no answers. It starts closed.",
        "Make a copy", async () => {
          if (dirty) await save();
          const title = "Copy of " + current.form.title;
          const copy = await api("save", { id: crypto.randomUUID(), revision: null, open: false, form: { ...tidy(current.form), title: title.slice(0, 120) } });
          current = copy;
          results = undefined;
          go(copy.id);
        })),
      button("Delete", () => ask("Delete this form?", count ? "This also deletes " + plural(count, "answer") + ". You can’t undo it." : "You can’t undo it.",
        "Delete", async () => {
          await api("delete", { id });
          setDirty(false);
          go();
        }), "forms-delete"));
    setDirty(dirty);
  }

  function share() {
    const { id, closed, form } = current;
    const field = el("input", { value: link(id), readOnly: true, onfocus: () => field.select() });
    const feedback = el("p", { role: "status" });
    dialog.replaceChildren(el("h2", { id: "dialog-heading", textContent: closed ? "Your form isn’t taking answers yet" : "Your form is open" }),
      el("p", { textContent: closed === "time" ? "Its closing time, " + when(form.closes) + ", has passed. Change it in Settings."
        : closed === "full" ? "It already has as many answers as its limit in Settings." : "Anyone with this link can answer. They don’t need an account." }),
      el("label", { className: "forms-field" }, "Link", field), feedback,
      el("div", { className: "forms-actions" }, Object.assign(copyButton(id, feedback), { className: "primary" }),
        el("a", { href: link(id), target: "_blank", rel: "noopener", textContent: "Open the form" }), button("Done", () => dialog.close())));
    dialog.showModal();
  }

  function preview() {
    const form = tidy(current.form);
    const sample = { ...form, questions: form.questions.map(({ accept, ...item }) => ({ ...item, ...(item.options && {
      options: item.options.map(({ spots, ...choice }) => ({ ...choice, ...(form.kind === "signup" && spots && { left: spots }) })) }) })) };
    const node = draw(sample, { send: async () => { throw new Error("This is a preview, so nothing was sent."); } });
    dialog.replaceChildren(el("div", { className: "forms-heading" }, el("strong", { id: "dialog-heading", textContent: "Preview" }), button("Close", () => dialog.close())),
      ...intro(sample).filter(Boolean), node);
    dialog.showModal();
  }

  function drawEditor() {
    drawHead();
    for (const node of document.querySelectorAll("[data-tab]")) {
      const selected = node.dataset.tab === tab;
      node.setAttribute("aria-selected", String(selected));
      node.tabIndex = selected ? 0 : -1;
    }
    panel.setAttribute("aria-labelledby", "tab-" + tab);
    drawPanel();
  }
  const drawPanel = () => ({ questions: drawQuestions, settings: drawSettings, answers: drawAnswers })[tab]();

  // An input kept in step with one value of the form.
  function input(target, name, props = {}, tag = "input") {
    const node = el(tag, { ...props, value: target[name] ?? "" });
    node.addEventListener("input", () => {
      target[name] = props.type === "number" ? (node.value === "" ? undefined : Number(node.value)) : node.value;
      changed();
    });
    return node;
  }
  function check(target, name, text, after) {
    const node = el("input", { type: "checkbox", checked: Boolean(target[name]) });
    node.addEventListener("change", () => { target[name] = node.checked; changed(); after?.(); });
    return el("label", { className: "forms-check" }, node, text);
  }
  function select(target, name, choices, label, after) {
    const node = el("select", { "aria-label": label }, ...Object.entries(choices).map(([value, text]) => new Option(text, value)));
    node.value = target[name];
    node.onchange = () => { target[name] = node.value; changed(); after?.(); };
    return node;
  }
  const labeled = (text, node, className = "forms-field") => el("label", { className }, text, node);

  // Redraws after adding, moving or removing something, then puts the cursor where it belongs.
  function redraw(focus) {
    changed();
    drawQuestions();
    if (focus) panel.querySelector(focus)?.focus();
  }

  function drawQuestions() {
    const { form } = current;
    const title = input(form, "title", { maxLength: 120, required: true, className: "forms-title" });
    title.addEventListener("input", () => { byId("editor-title").textContent = title.value || "Untitled"; });
    panel.replaceChildren(
      el("section", { className: "card" }, labeled("Title", title),
        labeled("Description (optional)", input(form, "description", { maxLength: 2000, rows: 2 }, "textarea"))),
      ...form.questions.map((item, index) => questionCard(form, item, index)),
      el("div", { className: "forms-add" }, el("strong", { textContent: "Add a question" }),
        el("div", { className: "forms-actions" }, ...Object.entries(types).map(([type, text]) => button(text, () => {
          const added = question(type, "", picks({ type }) ? { options: [option(""), option("")] } : {});
          form.questions.push(added);
          redraw("#title-" + added.id);
        })))));
  }

  function questionCard(form, item, index) {
    const { questions } = form;
    const number = "Question " + (index + 1);
    const move = step => {
      questions.splice(index, 1);
      questions.splice(index + step, 0, item);
      redraw("#" + (step < 0 ? "up-" : "down-") + item.id + ":not(:disabled), #title-" + item.id);
    };
    const control = (text, label, run, props = {}) => Object.assign(button(text, run), { title: label, ariaLabel: label + ": " + number, ...props });
    return el("section", { className: "card forms-question", "aria-label": number },
      el("div", { className: "forms-question-head" },
        labeled(number, input(item, "title", { id: "title-" + item.id, maxLength: 300, placeholder: "Type your question" })),
        labeled("Type", select(item, "type", types, undefined, () => {
          if (picks(item) && !item.options?.length) item.options = [option(""), option("")];
          redraw("#title-" + item.id);
        }))),
      labeled("Help text (optional)", input(item, "help", { maxLength: 500 })),
      details(form, item, number),
      el("div", { className: "forms-actions" },
        check(item, "required", "Required"),
        el("span", { className: "forms-gap" }),
        control("↑", "Move up", () => move(-1), { id: "up-" + item.id, disabled: !index }),
        control("↓", "Move down", () => move(1), { id: "down-" + item.id, disabled: index === questions.length - 1 }),
        control("Duplicate", "Duplicate", () => {
          const copy = { ...structuredClone(item), id: newId() };
          copy.options?.forEach(choice => { choice.id = newId(); });
          questions.splice(index + 1, 0, copy);
          redraw("#title-" + copy.id);
        }),
        control("Remove", "Remove", () => {
          questions.splice(index, 1);
          redraw(questions.length ? "#title-" + questions[Math.max(0, index - 1)].id : ".forms-add button");
          editorStatus.replaceChildren("Question removed. ", button("Undo", () => {
            editorStatus.textContent = "";
            if (current?.form.questions !== questions) return;
            questions.splice(index, 0, item);
            redraw("#title-" + item.id);
          }));
        }, { className: "forms-delete" })));
  }

  function details(form, item, number) {
    const quiz = form.kind === "quiz";
    const parts = [];
    if (picks(item)) {
      parts.push(el("ul", { className: "forms-options" }, ...item.options.map((choice, index) => {
        const name = "Choice " + (index + 1);
        const text = input(choice, "text", { id: "option-" + choice.id, maxLength: 200, placeholder: name, "aria-label": name + " of " + number });
        text.onkeydown = event => {
          if (event.key !== "Enter" || event.isComposing) return;
          event.preventDefault();
          const added = option("");
          item.options.splice(index + 1, 0, added);
          redraw("#option-" + added.id);
        };
        return el("li", {}, quiz && check(choice, "correct", "Correct"), text,
          form.kind === "signup" && labeled("Spots", input(choice, "spots", { type: "number", min: 1, max: 5000, placeholder: "Any" }), "forms-spots"),
          Object.assign(button("×", () => {
            item.options.splice(index, 1);
            if (!item.options.length) item.options.push(option(""));
            redraw("#option-" + item.options[Math.max(0, index - 1)].id);
          }), { ariaLabel: "Remove " + name.toLowerCase() + " of " + number, title: "Remove" }));
      })), button("Add a choice", () => {
        const added = option("");
        item.options.push(added);
        redraw("#option-" + added.id);
      }));
    }
    if (item.type === "rating") {
      item.scale ||= 5;
      const scale = select(item, "scale", Object.fromEntries([3, 4, 5, 6, 7, 8, 9, 10].map(value => [value, "1 to " + value])), undefined, () => { item.scale = Number(item.scale); });
      parts.push(el("div", { className: "forms-row" }, labeled("Scale", scale),
        labeled("Label for 1", input(item, "low", { maxLength: 40, placeholder: "Poor" })),
        labeled("Label for the highest", input(item, "high", { maxLength: 40, placeholder: "Great" }))));
    }
    if (quiz) {
      const row = el("div", { className: "forms-row" });
      if (["short", "number"].includes(item.type)) {
        const accept = el("input", { value: (item.accept || []).join("; "), placeholder: item.type === "number" ? "42" : "Paris; paris, france" });
        accept.oninput = () => { item.accept = accept.value.split(";").map(text => text.trim()).filter(Boolean); changed(); };
        row.append(labeled("Correct answers, separated by ;", accept));
      }
      if (picks(item) || ["short", "number"].includes(item.type)) {
        item.points ??= 1;
        row.append(labeled("Points", input(item, "points", { type: "number", min: 0, max: 100 }), "forms-spots"));
        parts.push(row);
      } else parts.push(el("p", { textContent: "This type of question isn’t scored." }));
    }
    return el("div", { className: "forms-details" }, ...parts);
  }

  function drawSettings() {
    const { form } = current;
    // The time box shows this device's time, and the form keeps the exact moment.
    const local = form.closes ? new Date(Date.parse(form.closes) - new Date(form.closes).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : "";
    const closes = el("input", { type: "datetime-local", value: local });
    closes.oninput = () => { form.closes = closes.value ? new Date(closes.value).toISOString() : ""; changed(); };
    const names = Object.fromEntries(Object.entries(kinds).map(([kind, [title]]) => [kind, title]));
    panel.replaceChildren(el("section", { className: "card forms-settings" },
      labeled("Kind of form", select(form, "kind", names, undefined, drawSettings)),
      el("p", { textContent: kinds[form.kind][1] }),
      labeled("Stop taking answers at (optional)", closes),
      labeled("Stop after this many answers (optional)", input(form, "limit", { type: "number", min: 1, max: 5000, placeholder: "No limit" })),
      check(form, "once", "One answer per person"),
      el("p", { textContent: "This works by remembering the browser, so someone could answer again from another device." }),
      form.kind !== "quiz" && check(form, "edit", "People can change their answers later, from the same browser"),
      form.kind === "quiz" && check(form, "showScore", "Show people their score after they answer", drawSettings),
      form.kind === "quiz" && form.showScore && check(form, "showAnswers", "Show the correct answers with the score"),
      labeled("Message after sending (optional)", input(form, "thanks", { maxLength: 500, rows: 2, placeholder: "Thank you." }, "textarea"))));
  }

  // ---- Answers ----

  let people;
  async function drawAnswers() {
    const here = view = {};
    const { id } = current;
    people ??= cmLayout.setting("answers") === "people";
    if (!results) {
      panel.replaceChildren(el("p", { role: "status", textContent: "Loading answers…" }));
      try {
        const loaded = await api("results", { id });
        if (here !== view) return;
        results = loaded;
        current.count = loaded.count;
        current.closed = loaded.closed;
        drawHead();
      } catch (error) {
        if (here === view) panel.replaceChildren(el("p", { textContent: error.message }), button("Try again", drawAnswers));
        return;
      }
    }
    const refresh = button("Refresh", () => { results = undefined; drawAnswers(); });
    if (!results.answers.length) {
      panel.replaceChildren(el("section", { className: "card" }, el("p", { textContent: current.open
        ? "No answers yet. Copy the link and send it to people." : "No answers yet. Open the form for answers, then send people the link." }), refresh));
      return;
    }
    const show = value => { people = value; drawAnswers(); };
    const toggle = [["Summary", false], ["Each person", true]].map(([text, value]) =>
      Object.assign(button(text, () => show(value)), { ariaPressed: String(people === value) }));
    const sheet = button(results.sheet ? "Update the Google Sheet" : "Save to Google Sheets", () => results.sheet
      ? ask("Update the Google Sheet?", "This replaces everything in the sheet with the latest answers, including changes you made there.", "Update", async () => { editorStatus.textContent = await toSheet() || ""; })
      : work(sheet, "Saving to Google Sheets…", toSheet));
    panel.replaceChildren(
      el("div", { className: "forms-actions forms-answer-actions" }, el("div", { className: "forms-toggle", role: "group", "aria-label": "Show" }, ...toggle),
        refresh, sheet, button("Download CSV", download),
        button("Delete all answers", () => ask("Delete all answers?", "This deletes " + plural(results.count, "answer") + " and keeps the form. You can’t undo it.", "Delete all", async () => {
          await api("clear", { id });
          results = undefined;
          drawAnswers();
        }), "forms-delete")),
      ...(results.sheet ? [sheetLinks(results.sheet)] : []),
      ...(people ? [eachPerson()] : summary()));
  }

  const columns = () => [...results.form.questions, ...results.retired.questions.map(item => ({ ...item, removed: true }))];
  const heading = item => item.title + (item.removed ? " (removed question)" : "");
  const choiceName = (item, id) => item.options?.find(choice => choice.id === id)?.text || results.retired.options[id] || String(id);
  function shown(item, value) {
    if (value === undefined) return "";
    return [value].flat().map(part => picks(item) ? choiceName(item, part) : String(part)).join(", ");
  }

  function bars(rows, total, label) {
    return el("table", { className: "forms-bars", "aria-label": label }, el("tbody", {}, ...rows.map(([name, count, mark]) => {
      const part = count / (total || 1) * 100;
      const share = Math.round(part) + "%";
      const bar = el("span", { className: "forms-bar" });
      bar.style.width = part + "%";
      return el("tr", { title: name + ": " + count + " of " + total + " (" + share + ")" },
        el("th", { scope: "row", textContent: name + (mark ? " ✓" : "") }), el("td", { className: "forms-track" }, bar),
        el("td", { textContent: count }), el("td", { textContent: share }));
    })));
  }

  function summary() {
    const { answers, form } = results;
    const cards = [];
    if (form.kind === "quiz") {
      const total = answers[0].grade.total;
      const average = answers.reduce((sum, item) => sum + item.grade.points, 0) / answers.length;
      if (total) cards.push(el("section", { className: "card" }, el("h3", { textContent: "Average score" }),
        el("p", { className: "forms-figure", textContent: Number(average.toFixed(1)) + " out of " + total })));
    }
    for (const item of columns()) {
      const given = answers.map(answer => answer.values[item.id]).filter(value => value !== undefined);
      if (item.removed && !given.length) continue;
      const card = el("section", { className: "card" }, el("h3", { textContent: heading(item) }),
        el("p", { textContent: plural(given.length, "answer") + (item.type === "checks" ? ". People could pick more than one." : "") }));
      if (!given.length) { /* Nothing to show yet. */ }
      else if (picks(item)) {
        const counts = new Map((item.options || []).map(choice => [choice.id, 0]));
        for (const pick of given.flat()) counts.set(pick, (counts.get(pick) || 0) + 1);
        card.append(bars([...counts].map(([id, count]) => [choiceName(item, id), count,
          form.kind === "quiz" && item.options?.find(choice => choice.id === id)?.correct]), given.length, heading(item)));
      } else if (["rating", "number"].includes(item.type) && given.every(value => typeof value === "number")) {
        const average = given.reduce((sum, value) => sum + value, 0) / given.length;
        card.append(el("p", { className: "forms-figure", textContent: Number(average.toFixed(2)) + " on average" }));
        if (item.type === "rating") {
          const highest = given.reduce((high, value) => Math.max(high, value), item.scale);
          card.append(bars(Array.from({ length: highest }, (_, index) => [String(index + 1), given.filter(value => value === index + 1).length]), given.length, heading(item)));
        } else {
          const [low, high] = given.reduce(([low, high], value) => [Math.min(low, value), Math.max(high, value)], [Infinity, -Infinity]);
          card.append(el("p", { textContent: "From " + low + " to " + high }));
        }
      } else {
        const latest = given.map(value => shown(item, value)).reverse();
        const list = el("ul", { className: "forms-texts" }, ...latest.slice(0, 5).map(text => el("li", { textContent: text })));
        card.append(list);
        if (latest.length > 5) {
          const all = button("Show all " + latest.length, () => {
            list.append(...latest.slice(5).map(text => el("li", { textContent: text })));
            all.remove();
          });
          card.append(all);
        }
      }
      cards.push(card);
    }
    return cards;
  }

  function eachPerson() {
    const newest = [...results.answers].reverse();
    const list = el("ul", { className: "forms-people" });
    const more = button("Show more", () => add());
    function add() {
      list.append(...newest.slice(list.children.length, list.children.length + 25).map(answer => {
        const items = columns().filter(item => answer.values[item.id] !== undefined || !item.removed);
        const first = items.find(item => ["short", "email"].includes(item.type) && answer.values[item.id]);
        const name = first ? shown(first, answer.values[first.id]) : "Answer " + answer.id;
        const node = el("details", {}, el("summary", {}, el("strong", { textContent: name }), " ",
          el("span", { textContent: when(answer.at) + (answer.grade?.total ? " · " + answer.grade.points + " out of " + answer.grade.total : "") })));
        // Long lists open quicker when each person's answers are drawn only once they're wanted.
        node.addEventListener("toggle", () => node.append(el("dl", {}, ...items.flatMap(item => {
          const mark = answer.grade?.marks[item.id];
          return [el("dt", { textContent: heading(item) }), el("dd", { textContent: (mark === undefined ? "" : mark ? "✓ " : "✗ ") + (shown(item, answer.values[item.id]) || "No answer") })];
        })), button("Delete this answer", () => ask("Delete this answer?", "You can’t undo it.", "Delete", async () => {
          await api("remove", { id: current.id, answer: answer.id });
          results = undefined;
          drawAnswers();
        }), "forms-delete")), { once: true });
        return el("li", {}, node);
      }));
      more.hidden = list.children.length >= newest.length;
    }
    add();
    return el("section", { className: "card" }, list, more);
  }

  // ---- Spreadsheet ----

  function csv() {
    const quiz = results.form.kind === "quiz" && results.answers.some(answer => answer.grade?.total);
    const items = columns();
    const stamp = at => new Date(at - new Date(at).getTimezoneOffset() * 60000).toISOString().slice(0, 16).replace("T", " ");
    const rows = [["Sent", ...(quiz ? ["Score", "Out of"] : []), ...items.map(heading)],
      ...results.answers.map(({ at, values, grade }) => [stamp(at), ...(quiz ? [grade.points, grade.total] : []),
        ...items.map(item => typeof values[item.id] === "number" ? values[item.id] : shown(item, values[item.id]))])];
    return rows.map(row => row.map(value => {
      const cell = String(value);
      // Anyone can answer, so text that a spreadsheet would run as a formula stays text.
      const literal = typeof value === "string" && /^[\s\uFEFF]*[=+\-@]/.test(cell) ? "'" + cell : cell;
      return '"' + literal.replaceAll('"', '""') + '"';
    }).join(",")).join("\r\n");
  }

  function download() {
    const url = URL.createObjectURL(new Blob(["\uFEFF" + csv()], { type: "text/csv" }));
    el("a", { href: url, download: (results.form.title.replace(/[\\/:*?"<>|]+/g, " ").trim() || "Form") + " answers.csv" }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  function sheetLinks(id) {
    return el("p", {}, "Saved answers: ", window.cmAppAccess?.spreadsheet && el("a", { href: "https://spreadsheet.charlesmaus.com/?sheet=" + id, textContent: "Open in Spreadsheet" }),
      window.cmAppAccess?.spreadsheet && " · ", el("a", { href: "https://docs.google.com/spreadsheets/d/" + id + "/edit", target: "_blank", rel: "noopener", textContent: "Open in Google Sheets" }));
  }

  async function drive(path, options, retried) {
    const token = await cmSession.allowGoogle("drive");
    const response = await fetch("https://www.googleapis.com" + path, { ...options, headers: { ...options?.headers, Authorization: "Bearer " + token } });
    if (response.status === 401 && !retried) {
      cmSession.forgetGoogle("drive");
      return drive(path, options, true);
    }
    if (response.status === 404) return null;
    if (!response.ok) throw new Error("Google Drive couldn’t save the answers. Try again.");
    return response.json();
  }

  async function toSheet() {
    const { id } = current;
    // Google's permission window has to open from the click, before anything else waits.
    await cmSession.allowGoogle("drive");
    const latest = await api("results", { id });
    if (current?.id !== id) return;
    results = latest;
    const previous = results.sheet && await drive("/drive/v3/files/" + results.sheet + "?fields=id,trashed");
    const existing = previous && !previous.trashed ? previous.id : "";
    const boundary = "cm" + crypto.randomUUID();
    const metadata = existing ? {} : { name: results.form.title + " (answers)", mimeType: "application/vnd.google-apps.spreadsheet" };
    const body = new Blob(["--" + boundary + "\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n" + JSON.stringify(metadata) +
      "\r\n--" + boundary + "\r\nContent-Type: text/csv; charset=UTF-8\r\n\r\n", csv(), "\r\n--" + boundary + "--\r\n"]);
    const file = await drive("/upload/drive/v3/files" + (existing ? "/" + existing : "") + "?uploadType=multipart&fields=id",
      { method: existing ? "PATCH" : "POST", body, headers: { "Content-Type": "multipart/related; boundary=" + boundary } });
    if (!file) throw new Error("Google Drive couldn’t save the answers. Try again.");
    if (file.id !== results.sheet) {
      await api("sheet", { id, sheet: file.id });
      results.sheet = current.sheet = file.id;
    }
    if (current?.id === id && tab === "answers") drawAnswers();
    return "Saved " + plural(results.answers.length, "answer") + " to Google Sheets.";
  }

  // ---- Start ----

  byId("sign-in").onclick = event => {
    event.currentTarget.disabled = true;
    cmSession.start().catch(error => { status.textContent = error.message; byId("sign-in").disabled = false; });
  };
  byId("sign-out").onclick = async event => {
    event.currentTarget.disabled = true;
    await cmSession.request("signout").catch(() => {});
    cmSession.clear();
    location.reload();
  };

  (async () => {
    status.textContent = "Opening Forms…";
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
      status.append("Forms is invite-only. ", el("a", { href: "https://login.charlesmaus.com/#invite-request-card", textContent: "Request access on the CM Apps homepage." }));
      return;
    }
    byId("sign-out").hidden = false;
    byId("library").hidden = false;
    route();
  })();
})();
