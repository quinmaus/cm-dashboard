"use strict";

const byId = id => document.getElementById(id);
const status = byId("status");
const editor = byId("editor");
const form = byId("editor-form");
const stage = byId("stage");
const CARD_LIMIT = 200;
let model = { decks: [], today: "", notes: false };
let account = "";
let round = null;

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function button(text, handler, className) {
  const control = el("button", text, className);
  control.type = "button";
  control.onclick = handler;
  return control;
}

const plural = (count, name) => count + " " + name + (count === 1 ? "" : "s");
const isDue = card => !card.due || card.due <= model.today;
const isMulti = () => round?.decks.length > 1;
const roundSize = () => Number(cmLayout.setting("round")) || Infinity;

function shuffle(items) {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index--) {
    const other = Math.floor(Math.random() * (index + 1));
    [result[index], result[other]] = [result[other], result[index]];
  }
  return result;
}

// ---- Study results ----

// Results wait in this browser until they're saved, so closing the page or losing the connection keeps them.
const pendingKey = () => "cm-flashcards.pending." + account;
// Used only when this browser can't store them.
let unstored;
function pending(change) {
  let waiting = unstored || {};
  try { waiting = unstored || JSON.parse(localStorage.getItem(pendingKey()) || "{}"); } catch { /* Start again. */ }
  if (change) {
    change(waiting);
    try { localStorage.setItem(pendingKey(), JSON.stringify(waiting)); } catch { unstored = waiting; }
  }
  return waiting;
}

function record(deck, card, known) {
  pending(waiting => (waiting[deck.id] ||= []).push([card.id, known]));
}

let saving;
function saveResults() {
  saving ||= sendResults().finally(() => { saving = null; });
  return saving;
}

async function sendResults() {
  // Results recorded while this runs are picked up by the next pass.
  for (let entry; (entry = Object.entries(pending())[0]);) {
    const [id, waiting] = entry;
    const results = waiting.slice(0, 1000);
    try {
      const { deck, today } = await cmSession.request("flashcards-progress", { id, results });
      model.today = today;
      model.decks = model.decks.map(item => item.id === id ? deck : item);
    } catch (error) {
      if (error.message !== "This deck was deleted.") throw error;
    }
    pending(all => {
      all[id] = (all[id] || []).slice(results.length);
      if (!all[id].length) delete all[id];
    });
  }
}

async function settle() {
  try {
    await saveResults();
    status.textContent = "";
  } catch (error) {
    status.textContent = "Your study results aren’t saved yet: " + error.message + " They’ll be saved next time you open Flashcards.";
  }
  if (!round) renderLibrary();
}

// ---- Decks ----

function renderLibrary() {
  const total = model.decks.reduce((sum, deck) => sum + deck.cards.filter(isDue).length, 0);
  byId("due-text").textContent = !model.decks.length ? "Make your first deck to start studying."
    : total ? plural(total, "card") + " in " + plural(model.decks.filter(deck => deck.cards.some(isDue)).length, "deck") + "."
      : "You’re all caught up. Cards come back here when it’s time to review them.";
  byId("study-due").hidden = !total;
  const find = byId("find");
  byId("find-field").hidden = model.decks.length < 6 && !find.value;
  const words = find.value.trim().toLowerCase();
  const shown = model.decks.filter(deck => !words || deck.title.toLowerCase().includes(words) ||
    deck.cards.some(card => (card.front + "\n" + card.back).toLowerCase().includes(words)));
  byId("decks").replaceChildren(...shown.map(deck => {
    const row = el("li");
    const due = deck.cards.filter(isDue).length;
    const known = deck.cards.filter(card => card.step >= 3).length;
    const text = el("div", undefined, "deck-text");
    text.append(el("strong", deck.title), el("span", [plural(deck.cards.length, "card"), due ? due + " ready" : "All caught up",
      known ? known + " known well" : ""].filter(Boolean).join(" · ")));
    const actions = el("div", undefined, "cards-actions");
    for (const [name, handler] of [["Study", () => go("study", deck)], ["Quiz", () => go("quiz", deck)], ["Edit", () => openEditor(deck)]]) {
      const control = button(name, handler);
      control.setAttribute("aria-label", name + " " + deck.title);
      actions.append(control);
    }
    row.append(text, actions);
    return row;
  }));
  if (!shown.length) byId("decks").append(el("li", words ? "No decks match." : "No decks yet."));
}

// ---- Rounds ----

// The address keeps the open round, so the Back button returns to the decks.
function go(mode, deck) {
  history.pushState(null, "", "?" + new URLSearchParams({ mode, deck: deck ? deck.id : "due" }));
  route();
}

function leave() {
  history.pushState(null, "", location.pathname);
  route();
}

function route() {
  const query = new URLSearchParams(location.search);
  const mode = query.get("mode");
  const chosen = query.get("deck") === "due" ? model.decks.filter(deck => deck.cards.some(isDue))
    : model.decks.filter(deck => deck.id === query.get("deck"));
  if (editor.open) editor.close();
  if (["study", "quiz"].includes(mode) && chosen.length) return startRound(mode, chosen);
  const wasOpen = round;
  round = null;
  byId("round").hidden = true;
  byId("library").hidden = false;
  renderLibrary();
  if (wasOpen) {
    byId("new-deck").focus({ preventScroll: true });
    settle();
  }
}

function startRound(mode, decks, only) {
  const every = decks.flatMap(deck => deck.cards.map(card => ({ deck, card })));
  const due = every.filter(({ card }) => isDue(card));
  // Studying covers the cards that are ready. With none ready, it goes over the whole deck.
  const from = only || (mode === "study" && due.length ? due : every);
  round = { mode, decks, queue: shuffle(from).slice(0, only ? Infinity : roundSize()), done: 0, right: 0, missed: new Set(),
    early: mode === "study" && !only && !due.length };
  round.total = round.queue.length;
  byId("library").hidden = true;
  byId("round").hidden = false;
  byId("round-bar").hidden = false;
  byId("meter").hidden = false;
  byId("side-field").hidden = mode !== "study";
  byId("kind-field").hidden = mode !== "quiz";
  byId("round-heading").textContent = (mode === "study" ? "Study" : "Quiz") + ": " + (isMulti() ? "Ready cards" : decks[0].title);
  scrollTo({ top: 0 });
  show();
  byId("round-heading").focus({ preventScroll: true });
}

function show() {
  const item = round.queue[0];
  byId("progress").textContent = item ? "Card " + (round.done + 1) + " of " + round.total : "";
  byId("meter").max = round.total;
  byId("meter").value = round.done;
  if (!item) finish();
  else if (round.mode === "study") showCard(item);
  else showQuestion(item);
}

function side(text, name, className) {
  const box = el("div", undefined, "side " + (className || ""));
  box.append(el("span", name, "side-name"), el("p", text));
  return box;
}

function showCard(item) {
  const first = byId("side").value;
  const second = first === "front" ? "back" : "front";
  const label = { front: "Front", back: "Back" };
  const face = el("div", undefined, "face");
  if (isMulti()) face.append(el("span", item.deck.title, "from"));
  face.append(side(item.card[first], label[first]));
  const actions = el("div", undefined, "answers");
  const flip = button("Show answer", () => {
    face.append(side(item.card[second], label[second], "answer"));
    const learning = button("Still learning", () => mark(item, false));
    const known = button("Got it", () => mark(item, true), "primary");
    learning.dataset.key = "1";
    known.dataset.key = "2";
    actions.replaceChildren(learning, known);
    known.focus({ preventScroll: true });
    actions.scrollIntoView({ block: "nearest" });
  }, "primary");
  flip.dataset.key = " ";
  actions.append(flip);
  const early = round.early ? [el("p", "Nothing is due in this deck, so this is extra practice.", "hint")] : [];
  stage.replaceChildren(...early, face, actions, el("p", "Keyboard: Space shows the answer, 1 is still learning, 2 is got it.", "hint keys"));
  flip.focus({ preventScroll: true });
}

function mark(item, known) {
  record(item.deck, item.card, known);
  round.queue.shift();
  if (known) {
    round.done++;
    if (!round.missed.has(item)) round.right++;
  } else {
    round.missed.add(item);
    // It comes back a few cards later in this round.
    round.queue.splice(3, 0, item);
  }
  show();
}

const plain = text => text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/^(?:the|an?) /, "");
// Text with no letters or numbers, such as a symbol, is compared as it is.
const same = (first, second) => plain(first) || plain(second) ? plain(first) === plain(second) : first.trim() === second.trim();

function showQuestion(item) {
  const { deck, card } = item;
  const face = el("div", undefined, "face");
  face.append(side(card.front, "Question"));
  const answers = el("div", undefined, "answers");
  const result = el("p", undefined, "result");
  result.setAttribute("role", "status");
  let answered = false;
  // Another card can have the same front and a different back, and both are right.
  const isRight = text => deck.cards.some(other => same(other.front, card.front) && same(other.back, text));
  function answer(right) {
    answered = true;
    result.className = "result " + (right ? "right" : "wrong");
    result.textContent = right ? "Correct." : "Not quite. The answer is: " + card.back;
    const settleAnswer = value => {
      record(deck, card, value);
      round.queue.shift();
      round.done++;
      if (value) round.right++;
      else round.missed.add(item);
      show();
    };
    const next = button(round.queue.length > 1 ? "Next" : "See score", () => settleAnswer(right), "primary");
    const actions = el("div", undefined, "cards-actions");
    actions.append(next);
    if (!right && byId("kind").value === "typed") actions.append(button("I was right", () => settleAnswer(true)));
    stage.append(actions);
    next.focus({ preventScroll: true });
    actions.scrollIntoView({ block: "nearest" });
  }
  const others = shuffle([...new Map(deck.cards.filter(other => !isRight(other.back)).map(other => [plain(other.back) || other.back, other.back])).values()]).slice(0, 3);
  if (byId("kind").value === "choice" && others.length) {
    answers.classList.add("choices");
    shuffle([card.back, ...others]).forEach((text, index) => {
      const control = button(text, () => {
        if (answered) return;
        for (const choice of answers.children) {
          choice.disabled = true;
          if (choice.textContent === card.back) choice.classList.add("right");
        }
        if (text !== card.back) control.classList.add("wrong");
        answer(text === card.back);
      });
      control.dataset.key = String(index + 1);
      answers.append(control);
    });
    stage.replaceChildren(face, answers, result);
  } else {
    const typed = el("form", undefined, "typed");
    const label = el("label", "Your answer ");
    const input = el("input");
    input.maxLength = 600;
    input.autocomplete = "off";
    input.autocapitalize = "off";
    input.spellcheck = false;
    label.append(input);
    const check = el("button", "Check");
    const skip = button("I don’t know", () => submit(""));
    typed.append(label, check, skip);
    const submit = text => {
      if (answered) return;
      input.disabled = check.disabled = skip.disabled = true;
      answer(Boolean(text.trim()) && isRight(text));
    };
    typed.onsubmit = event => { event.preventDefault(); if (input.value.trim()) submit(input.value); };
    stage.replaceChildren(face, typed, result);
    if (byId("kind").value === "choice") typed.before(el("p", "This deck needs more different answers for multiple choice, so type this one.", "hint"));
    input.focus({ preventScroll: true });
  }
}

function finish() {
  const { mode, decks, total, right, missed } = round;
  if (total && (mode === "study" || right / total >= .8)) window.cmConfetti?.rain();
  byId("round-bar").hidden = true;
  byId("meter").hidden = true;
  const heading = el("h3", mode === "quiz" ? "You got " + right + " of " + total + " right" + (total ? " (" + Math.round(right / total * 100) + "%)" : "")
    : "Round done: " + plural(total, "card") + " studied");
  heading.tabIndex = -1;
  const parts = [heading];
  if (missed.size) {
    parts.push(el("p", mode === "quiz" ? "Cards to go over again:" : "You missed these at least once, so they’ll come back sooner:"));
    const list = el("ul", undefined, "missed");
    for (const { card } of missed) {
      const row = el("li");
      row.append(el("strong", card.front), el("span", card.back));
      list.append(row);
    }
    parts.push(list);
  } else parts.push(el("p", mode === "quiz" ? "A perfect score." : "You knew every card."));
  const actions = el("div", undefined, "cards-actions");
  const saved = saveResults();
  // Start again from the saved decks, so the next round knows which cards are still ready.
  const again = (nextMode, only) => async event => {
    event.currentTarget.disabled = true;
    await saveResults().catch(() => {});
    const fresh = model.decks.filter(deck => decks.some(({ id }) => id === deck.id));
    const items = only && fresh.flatMap(deck => deck.cards.filter(card => [...missed].some(item => item.deck.id === deck.id && item.card.id === card.id))
      .map(card => ({ deck, card })));
    startRound(nextMode, fresh, items?.length ? items : undefined);
  };
  if (missed.size) actions.append(button("Study missed cards", again("study", true), "primary"));
  if (!isMulti()) actions.append(button(mode === "quiz" ? "New quiz" : "Study more", again(mode)));
  if (!isMulti() && mode === "study") actions.append(button("Take a quiz", again("quiz")));
  actions.append(button("Back to decks", leave));
  parts.push(actions);
  stage.replaceChildren(...parts);
  heading.focus({ preventScroll: true });
  saved.then(() => { status.textContent = ""; }, settle);
}

byId("side").onchange = () => { if (round?.queue.length) showCard(round.queue[0]); };
byId("kind").onchange = () => { if (round?.queue.length) showQuestion(round.queue[0]); };
document.addEventListener("keydown", event => {
  if (!round || editor.open || event.ctrlKey || event.metaKey || event.altKey || event.repeat ||
      event.target.closest("input, select, textarea, .site-header")) return;
  // Space already presses whichever button has focus.
  if (event.key === " " && event.target.closest("button")) return;
  const control = [...stage.querySelectorAll("[data-key]")].find(item => item.dataset.key === event.key && !item.disabled);
  if (!control) return;
  event.preventDefault();
  control.click();
});
byId("leave").onclick = leave;
byId("study-due").onclick = () => go("study");
byId("new-deck").onclick = () => openEditor();
byId("find").oninput = renderLibrary;
window.addEventListener("popstate", route);
// Save partway through a round too, such as when a phone is locked.
document.addEventListener("visibilitychange", () => {
  if (document.hidden && account && Object.keys(pending()).length) saveResults().catch(() => {});
});

// ---- Editor ----

let editing;
let dirty = false;
let working = false;
let made = [];
const rows = byId("rows");
const editorStatus = byId("editor-status");
const makerStatus = byId("maker-status");
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), byte => (byte % 36).toString(36)).join("");

function changed() {
  dirty = true;
  const cancel = byId("cancel");
  cancel.textContent = "Cancel";
  delete cancel.dataset.confirm;
}

function countRows() {
  byId("count").textContent = plural(rows.children.length, "card");
}

function addRow(card = { front: "", back: "" }) {
  const row = el("li");
  row.dataset.id = card.id || newId();
  for (const [name, title] of [["front", "Front"], ["back", "Back"]]) {
    const label = el("label", title + " ");
    const input = el("textarea");
    input.name = name;
    input.rows = 2;
    input.maxLength = makeCards.LIMITS[name];
    input.value = card[name];
    label.append(input);
    row.append(label);
  }
  const remove = button("Remove", () => {
    const next = row.nextElementSibling || row.previousElementSibling;
    row.remove();
    changed();
    countRows();
    (next?.querySelector("textarea") || byId("add-card")).focus();
  });
  remove.setAttribute("aria-label", "Remove this card");
  row.append(remove);
  rows.append(row);
  return row;
}

function openEditor(deck) {
  editing = deck ? { id: deck.id, revision: deck.revision } : { id: crypto.randomUUID(), revision: null };
  form.reset();
  byId("editor-heading").textContent = deck ? "Edit deck" : "New deck";
  form.elements.title.value = deck?.title || "";
  rows.replaceChildren();
  for (const card of deck?.cards || [undefined, undefined]) addRow(card);
  countRows();
  changed();
  dirty = false;
  byId("maker").open = false;
  byId("source").value = "";
  preview();
  editorStatus.textContent = "";
  const remove = byId("delete");
  remove.hidden = !deck;
  remove.textContent = "Delete deck";
  delete remove.dataset.confirm;
  editor.showModal();
  editor.scrollTop = 0;
  if (!deck) form.elements.title.focus();
}

async function work(control, then) {
  if (working) return;
  working = control.disabled = true;
  editorStatus.textContent = "Saving…";
  try {
    await then();
    editorStatus.textContent = "";
  } catch (error) {
    editorStatus.textContent = error.message;
  } finally { working = control.disabled = false; }
}

form.oninput = event => { if (event.target.name) changed(); };
form.onsubmit = event => {
  event.preventDefault();
  const cards = [];
  for (const row of rows.children) {
    const [front, back] = [...row.querySelectorAll("textarea")];
    const card = { id: row.dataset.id, front: front.value.trim(), back: back.value.trim() };
    if (!card.front && !card.back) continue;
    if (!card.front || !card.back) {
      editorStatus.textContent = "This card needs a front and a back.";
      (card.front ? back : front).focus();
      return;
    }
    cards.push(card);
  }
  if (!cards.length) { editorStatus.textContent = "Add at least one card."; return; }
  if (cards.length > CARD_LIMIT) { editorStatus.textContent = "A deck can have up to " + CARD_LIMIT + " cards. Split this one into two decks."; return; }
  if (JSON.stringify(cards).length > 58000) { editorStatus.textContent = "This deck has too much text. Split it into two decks."; return; }
  work(event.submitter || form.querySelector("button.primary"), async () => {
    const { deck, today } = await cmSession.request("flashcards-save", { ...editing, title: form.elements.title.value, cards });
    model.today = today;
    model.decks = [...model.decks.filter(({ id }) => id !== deck.id), deck].sort((a, b) => a.title.localeCompare(b.title));
    editor.close();
    renderLibrary();
  });
};

byId("add-card").onclick = () => {
  const row = addRow();
  changed();
  countRows();
  row.querySelector("textarea").focus();
  row.scrollIntoView({ block: "nearest" });
};

function closeEditor() {
  if (working) return;
  const cancel = byId("cancel");
  if (dirty && !cancel.dataset.confirm) {
    cancel.dataset.confirm = "1";
    cancel.textContent = "Discard changes";
    editorStatus.textContent = "You have changes that aren’t saved.";
    return;
  }
  editor.close();
}
byId("cancel").onclick = closeEditor;
editor.addEventListener("cancel", event => { if (event.target === editor) { event.preventDefault(); closeEditor(); } });
byId("delete").onclick = event => {
  const control = event.currentTarget;
  if (!control.dataset.confirm) {
    control.dataset.confirm = "1";
    control.textContent = "Click again to delete";
    return;
  }
  work(control, async () => {
    await cmSession.request("flashcards-delete", { id: editing.id });
    model.decks = model.decks.filter(({ id }) => id !== editing.id);
    editor.close();
    renderLibrary();
  });
};

// ---- Making cards ----

function preview() {
  const text = byId("source").value;
  const existing = new Set([...rows.children].map(row => JSON.stringify([...row.querySelectorAll("textarea")].map(input => input.value.trim()))));
  const result = makeCards.fromText(text);
  made = result.cards.filter(card => !existing.has(JSON.stringify([card.front, card.back])));
  byId("add-made").disabled = !made.length;
  byId("add-made").textContent = made.length ? "Add " + plural(made.length, "card") : "Add cards";
  makerStatus.textContent = !text.trim() ? "" : made.length
    ? "First card: " + made[0].front.slice(0, 60) + " → " + made[0].back.slice(0, 60) + (result.skipped ? ". " + plural(result.skipped, "line") + " couldn’t be made into a card." : "")
    : result.cards.length ? "These cards are already in the deck." : "No cards found yet. Put each one on its own line, like “word: meaning”.";
}

let typing;
byId("source").oninput = () => { clearTimeout(typing); typing = setTimeout(preview, 150); };
byId("add-made").onclick = () => {
  clearTimeout(typing);
  preview();
  if (!made.length) return;
  // Clear away the empty cards that a new deck starts with.
  for (const row of [...rows.children]) if ([...row.querySelectorAll("textarea")].every(input => !input.value.trim())) row.remove();
  const count = made.length;
  const first = made.map(addRow)[0];
  changed();
  countRows();
  byId("source").value = "";
  preview();
  makerStatus.textContent = "";
  byId("maker").open = false;
  editorStatus.textContent = "Added " + plural(count, "card") + ". Check them, then save the deck.";
  first.scrollIntoView({ block: "center" });
};

async function loadSource(name, read) {
  const draft = editing;
  makerStatus.textContent = "Opening…";
  try {
    const text = await read();
    if (editing !== draft || !editor.open) return;
    if (text === null) { makerStatus.textContent = ""; return; }
    byId("source").value = text;
    if (!form.elements.title.value.trim() && name) form.elements.title.value = name.slice(0, 100);
    preview();
    if (!text.trim()) makerStatus.textContent = "There’s no text in it.";
  } catch (error) {
    if (editing === draft) makerStatus.textContent = error.message;
  }
}
byId("from-file").onclick = () => byId("file").click();
byId("file").onchange = event => {
  const [file] = event.target.files;
  event.target.value = "";
  if (file) loadSource(file.name.replace(/\.[^.]+$/, ""), () => makeCards.fromFile(file));
};
byId("from-google").onclick = () => loadSource("", makeCards.fromGoogle);
let notes;
byId("maker").addEventListener("toggle", async () => {
  if (!byId("maker").open || !model.notes) return;
  try {
    ({ notes } = await cmSession.request("flashcards-notes"));
    byId("from-note").replaceChildren(new Option("Choose a note", ""), ...notes.map(note => new Option(note.title, note.id)));
    byId("note-field").hidden = !notes.length;
  } catch { byId("note-field").hidden = true; }
});
byId("from-note").onchange = event => {
  const note = notes.find(({ id }) => id === event.target.value);
  if (note) loadSource(note.title, async () => note.body);
};

// ---- Opening ----

byId("sign-in").onclick = () => cmSession.start().catch(error => { status.textContent = error.message; });
byId("sign-out").onclick = async () => {
  try { await cmSession.request("signout"); }
  catch { /* Clearing the session also signs this browser out. */ }
  cmSession.clear();
  location.reload();
};

(async () => {
  status.textContent = "Loading…";
  try {
    const session = await cmSession.load();
    byId("sign-in").hidden = Boolean(session);
    byId("sign-out").hidden = !session;
    if (!session) { status.textContent = "Sign in to see your flashcards."; return; }
    account = session.email.toLowerCase();
    model = await cmSession.request("flashcards-list");
    if (Object.keys(pending()).length) await saveResults().catch(() => {});
    cmLayout.follow("side", value => { byId("side").value = value; }, { opening: true });
    cmLayout.follow("quiz", value => { byId("kind").value = value; }, { opening: true });
    status.textContent = "";
    route();
  } catch (error) {
    status.textContent = error.message;
    byId("sign-in").hidden = false;
  }
})();
