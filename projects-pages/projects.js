"use strict";

const byId = id => document.getElementById(id);
const status = byId("status");
const cardEditor = byId("card-editor");
const cardForm = byId("card-form");
const projectEditor = byId("project-editor");
const projectForm = byId("project-form");
const query = new URLSearchParams(location.search);
let selected = query.get("project");
let wantedCard = query.get("card");
let wantedSpace = query.get("space");
let spaces = [];
let board, editing, saving = false, dragged = null;
// Moves show at once and save one after another. Replies only redraw the board after the last one.
let queue = Promise.resolve(), waiting = 0;

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function button(text, handler) {
  const control = el("button", text);
  control.type = "button";
  control.onclick = handler;
  return control;
}

const address = id => "./" + (id ? "?" + new URLSearchParams({ project: id }) : "");
const shortDay = day => cmCalendar.format(day, { month: "short", day: "numeric",
  ...(day.slice(0, 4) !== cmCalendar.today().slice(0, 4) && { year: "numeric" }) });
const lastColumn = () => board.columns[board.columns.length - 1].id;
const cardsIn = column => board.cards.filter(card => card.column === column);
const idle = () => !saving && !waiting && !dragged && !cardEditor.open && !projectEditor.open;

function go(id) {
  selected = id;
  board = null;
  history.pushState(null, "", address(id));
  open();
}

function plainClick(anchor, id) {
  anchor.onclick = event => {
    if (event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    go(id);
  };
}

function renderList(projects) {
  byId("board-view").hidden = true;
  byId("list-view").hidden = false;
  document.title = "Projects | CM Apps";
  const list = byId("project-list");
  list.replaceChildren();
  for (const [block, heading, items, empty] of [
    ["personal", "Only you", projects.filter(project => !project.space), "No private projects yet."],
    ["shared", "Shared with a Group Space", projects.filter(project => project.space), "No shared projects yet."]
  ]) {
    const section = el("section");
    section.dataset.block = block;
    const rows = el("ul");
    for (const project of items) {
      const anchor = el("a", undefined, "card");
      anchor.href = address(project.id);
      plainClick(anchor, project.id);
      anchor.append(el("strong", project.title));
      if (project.space) anchor.append(el("small", project.space.title));
      anchor.append(el("small", !project.total ? "No cards yet" : !project.open ? "All " + project.total + " finished"
        : project.open + " open, " + (project.total - project.open) + " finished"));
      if (project.late) anchor.append(el("small", project.late + " overdue", "late"));
      const row = el("li");
      row.append(anchor);
      rows.append(row);
    }
    section.append(el("h2", heading), items.length ? rows : el("p", empty));
    list.append(section);
  }
  window.cmLayout?.arrange();
}

function renderCard(card) {
  const row = el("li", undefined, "project-card");
  row.id = "card-" + card.id;
  row.draggable = true;
  const finished = card.column === lastColumn();
  row.classList.toggle("finished", finished);
  // Not a real button, because Firefox can't drag a card by one.
  const face = el("div", undefined, "face");
  face.tabIndex = 0;
  face.setAttribute("role", "button");
  face.onclick = () => editCard(card);
  face.onkeydown = event => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    editCard(card);
  };
  face.append(el("strong", card.title));
  if (card.due) {
    const late = !finished && card.due < board.today;
    face.append(el("small", (late ? "Overdue · " : "Due ") + shortDay(card.due), late ? "late" : ""));
  }
  const facts = [card.checks?.length && card.checks.filter(check => check.done).length + " of " + card.checks.length + " steps",
    card.assignee].filter(Boolean);
  if (facts.length) face.append(el("small", facts.join(" · ")));
  const move = el("label", "Move to", "move");
  const choice = el("select");
  for (const column of board.columns) choice.add(new Option(column.title, column.id));
  choice.value = card.column;
  choice.setAttribute("aria-label", "Move " + card.title + " to");
  choice.onchange = () => moveCard(card.id, choice.value);
  move.append(choice);
  row.append(face, move);
  row.ondragstart = event => {
    dragged = card.id;
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", card.title);
    row.classList.add("dragging");
  };
  row.ondragend = () => {
    dragged = null;
    dropLine.remove();
    row.classList.remove("dragging");
  };
  return row;
}

const dropLine = el("li", undefined, "drop-line");
dropLine.setAttribute("aria-hidden", "true");

function renderBoard() {
  byId("list-view").hidden = true;
  byId("board-view").hidden = false;
  document.title = board.title + " | Projects";
  byId("board-title").textContent = board.title;
  byId("board-sharing").textContent = board.space ? "Shared with everyone in " + board.space.title : "Only you can see this project.";
  byId("board-settings").hidden = !board.manage;
  const columns = byId("columns");
  const left = columns.scrollLeft;
  const focused = document.activeElement?.closest?.(".project-card")?.id;
  columns.replaceChildren(...board.columns.map(column => {
    const section = el("section", undefined, "column");
    const cards = cardsIn(column.id);
    const heading = el("h3", column.title);
    heading.append(el("span", String(cards.length)));
    const list = el("ul");
    list.append(...(cards.length ? cards.map(renderCard) : [el("li", "No cards", "empty")]));
    section.ondragover = event => {
      if (!dragged) return;
      event.preventDefault();
      const next = [...list.querySelectorAll(".project-card:not(.dragging)")].find(row => {
        const box = row.getBoundingClientRect();
        return event.clientY < box.top + box.height / 2;
      });
      if (dropLine.parentNode !== list || dropLine.nextSibling !== (next || null)) list.insertBefore(dropLine, next || null);
    };
    section.ondragenter = event => { if (dragged) event.preventDefault(); };
    section.ondragleave = event => { if (!section.contains(event.relatedTarget)) dropLine.remove(); };
    section.ondrop = event => {
      if (!dragged) return;
      event.preventDefault();
      let next = dropLine.parentNode === list ? dropLine.nextSibling : null;
      while (next && (!next.id || next.id === "card-" + dragged)) next = next.nextSibling;
      const id = dragged;
      dragged = null;
      dropLine.remove();
      moveCard(id, column.id, next?.id.slice("card-".length));
    };
    section.append(heading, list, button("Add card", () => editCard(null, column.id)));
    return section;
  }));
  columns.scrollLeft = left;
  if (focused) byId(focused)?.querySelector(".face").focus({ preventScroll: true });
}

function moveCard(id, column, before) {
  const card = board.cards.find(item => item.id === id);
  if (!card) return;
  const place = cardsIn(card.column);
  const following = place[place.indexOf(card) + 1]?.id;
  const finished = card.column !== column && column === lastColumn();
  if (card.column === column && before === following) return;
  const project = board.id;
  board.cards = board.cards.filter(item => item !== card);
  card.column = column;
  const at = before ? board.cards.findIndex(item => item.id === before) : -1;
  board.cards.splice(at < 0 ? board.cards.length : at, 0, card);
  renderBoard();
  status.textContent = "";
  waiting++;
  queue = queue.then(() => cmSession.request("projects-card-move", { id: project, cardId: id, column, before })).then(result => {
    waiting--;
    if (finished) window.cmConfetti?.rain();
    if (!waiting && selected === project && !saving) { board = result; renderBoard(); }
  }, async error => {
    waiting--;
    if (selected !== project) return;
    status.textContent = "Couldn't move the card. " + error.message;
    // Shows where the card really is.
    if (!waiting) await cmSession.request("projects-get", { id: project })
      .then(result => { if (selected === project) { board = result; renderBoard(); } }).catch(() => {});
  });
}

function addRow(list, value, { label, limit, max, check }) {
  if (list.children.length >= limit) return;
  const row = el("div", undefined, "projects-row");
  row.dataset.id = value.id || "";
  if (check) {
    const done = el("input");
    Object.assign(done, { type: "checkbox", checked: value.done === true });
    done.setAttribute("aria-label", "Step finished");
    row.append(done);
  }
  const input = el("input");
  Object.assign(input, { value: value.title || "", maxLength: max, required: !check });
  input.setAttribute("aria-label", label);
  input.onkeydown = event => {
    // Enter moves to a new step instead of saving the card.
    if (!check || event.key !== "Enter" || event.isComposing) return;
    event.preventDefault();
    byId("add-step").click();
  };
  const remove = button("Remove", () => row.remove());
  remove.setAttribute("aria-label", "Remove this " + label.toLowerCase());
  row.append(input, remove);
  list.append(row);
  return input;
}
const step = value => addRow(byId("card-steps"), value, { label: "Step", limit: 15, max: 100, check: true });
const columnRow = value => addRow(byId("project-columns"), value, { label: "Column name", limit: 8, max: 40 });

function editCard(card, column) {
  if (saving) return;
  editing = card ? { id: card.id, revision: card.revision } : { id: crypto.randomUUID() };
  byId("card-heading").textContent = card ? "Card" : "New card";
  byId("card-status").textContent = "";
  byId("card-delete").hidden = !card;
  const { title, details, due, assignee, column: place } = cardForm.elements;
  title.value = card?.title || "";
  details.value = card?.details || "";
  due.value = card?.due || "";
  place.replaceChildren(...board.columns.map(item => new Option(item.title, item.id)));
  place.value = card?.column || column;
  assignee.replaceChildren(new Option("Nobody", ""), ...board.members.map(member => new Option(member, member)));
  assignee.value = card?.assignee || "";
  byId("card-assignee").hidden = !board.members.length;
  byId("card-steps").replaceChildren();
  for (const check of card?.checks || []) step(check);
  cardEditor.showModal();
  if (!card) title.focus();
}

function editProject(project, space = "") {
  if (saving) return;
  editing = project ? { id: project.id, revision: project.revision } : { id: crypto.randomUUID() };
  byId("project-heading").textContent = project ? "Project settings" : "New project";
  byId("project-status").textContent = "";
  byId("project-delete").hidden = !project;
  const choice = projectForm.elements.space;
  projectForm.elements.title.value = project?.title || "";
  const offered = project?.space && !spaces.some(item => item.id === project.space.id) ? [...spaces, project.space] : spaces;
  choice.replaceChildren(new Option("Only me", ""), ...offered.map(item => new Option("Everyone in " + item.title, item.id)));
  choice.value = project ? project.space?.id || "" : offered.some(item => item.id === space) ? space : "";
  // Only the creator can change who a project is shared with.
  choice.disabled = Boolean(project && !project.mine);
  byId("project-space").hidden = !offered.length;
  choice.onchange = () => { byId("project-space-note").hidden = !choice.value; };
  choice.onchange();
  byId("project-columns").replaceChildren();
  const names = cmLayout.setting("columns") === "two" ? ["To do", "Done"] : ["To do", "In progress", "Done"];
  for (const column of project?.columns || names.map(title => ({ title }))) columnRow(column);
  projectEditor.showModal();
  if (!project) projectForm.elements.title.focus();
}

// Saves from a form: turns its buttons off, shows errors in the form, and closes it when done.
async function save(editor, feedback, run) {
  if (saving) return;
  saving = true;
  const controls = [...editor.querySelectorAll("button")];
  for (const control of controls) control.disabled = true;
  feedback.textContent = "Saving…";
  try {
    // Moves that are still saving go first.
    await queue;
    const show = await run();
    editor.close();
    show();
  } catch (error) {
    feedback.textContent = error.message;
  } finally {
    saving = false;
    for (const control of controls) control.disabled = false;
  }
}

const saveCard = (action, value) => save(cardEditor, byId("card-status"), async () => {
  const finished = value?.column === lastColumn() && board.cards.find(card => card.id === editing.id)?.column !== value.column;
  const result = await cmSession.request(action, { id: board.id, cardId: editing.id, ...value });
  if (finished) window.cmConfetti?.rain();
  return () => { board = result; status.textContent = ""; renderBoard(); };
});

cardForm.onsubmit = event => {
  event.preventDefault();
  const { title, details, due, assignee, column } = cardForm.elements;
  const checks = [...byId("card-steps").children].map(row => {
    const [done, name] = row.querySelectorAll("input");
    return { title: name.value.trim(), done: done.checked };
  }).filter(check => check.title);
  saveCard("projects-card-save", { revision: editing.revision, title: title.value, details: details.value,
    due: due.value, assignee: assignee.value, column: column.value, checks });
};
byId("card-delete").onclick = () => {
  if (window.confirm("Delete this card? You can't undo this.")) saveCard("projects-card-delete");
};
byId("add-step").onclick = () => step({})?.focus();
// A new column goes before the last one, which holds finished cards.
byId("add-column").onclick = () => {
  const input = columnRow({});
  if (!input) return;
  const list = byId("project-columns");
  if (list.children.length > 2) list.insertBefore(input.parentNode, list.children[list.children.length - 2]);
  input.focus();
};

projectForm.onsubmit = event => {
  event.preventDefault();
  const columns = [...byId("project-columns").children].map(row => {
    // Keeps the same id if saving fails and is tried again.
    row.dataset.id ||= crypto.randomUUID();
    return { id: row.dataset.id, title: row.querySelector("input").value };
  });
  const value = { ...editing, title: projectForm.elements.title.value, space: projectForm.elements.space.value, columns };
  save(projectEditor, byId("project-status"), async () => {
    const result = await cmSession.request("projects-board-save", value);
    return () => {
      if (selected !== result.id) history.pushState(null, "", address(result.id));
      selected = result.id;
      board = result;
      status.textContent = "";
      renderBoard();
    };
  });
};
byId("project-delete").onclick = () => {
  if (!window.confirm("Delete " + board.title + " and all its cards" + (board.space ? " for everyone in " + board.space.title : "") + "? You can't undo this.")) return;
  save(projectEditor, byId("project-status"), async () => {
    await cmSession.request("projects-board-delete", { id: board.id });
    return () => go(null);
  });
};
for (const [editor, cancel] of [[cardEditor, "card-cancel"], [projectEditor, "project-cancel"]]) {
  editor.addEventListener("cancel", event => { if (saving) event.preventDefault(); });
  byId(cancel).onclick = () => editor.close();
}
byId("new-project").onclick = () => editProject();
byId("board-settings").onclick = () => editProject(board);
plainClick(byId("all-projects"), null);

// Loads the list, or the open project. Quiet refreshes leave alone anything the person is doing.
async function load(quiet) {
  const project = selected;
  const list = project && quiet ? null : await cmSession.request("projects-list");
  if (list) spaces = list.spaces;
  const result = project && await cmSession.request("projects-get", { id: project });
  if (project !== selected || (quiet && !idle())) return;
  if (!project) {
    renderList(list.boards);
    return;
  }
  board = result;
  renderBoard();
  if (wantedCard) {
    const row = byId("card-" + wantedCard);
    wantedCard = null;
    if (row) {
      row.classList.add("highlight");
      row.scrollIntoView({ block: "center", inline: "center" });
    }
  }
}

async function open() {
  byId("list-view").hidden = byId("board-view").hidden = true;
  status.textContent = "Loading…";
  const project = selected;
  try {
    await load();
    if (project === selected) status.textContent = "";
  } catch (error) {
    if (project !== selected) return;
    status.textContent = error.message + " ";
    if (project) {
      const back = el("a", "All projects");
      back.href = address();
      plainClick(back, null);
      status.append(back);
    }
  }
}

window.addEventListener("popstate", () => {
  cardEditor.close();
  projectEditor.close();
  selected = new URLSearchParams(location.search).get("project");
  open();
});

byId("sign-in").onclick = () => cmSession.start().catch(error => { status.textContent = error.message; });
byId("sign-out").onclick = async () => {
  try { await cmSession.request("signout"); }
  finally { cmSession.clear(); location.reload(); }
};
cmSession.load().then(async session => {
  byId("sign-in").hidden = Boolean(session);
  if (!session) {
    const request = el("a", "Request access on the CM Apps homepage.");
    request.href = "https://login.charlesmaus.com/#invite-request-card";
    status.append("Projects is invite-only. ", request);
    return;
  }
  byId("sign-out").hidden = false;
  await open();
  if (wantedSpace && !selected) editProject(null, wantedSpace);
  wantedSpace = null;
  // Shows changes that other people in the space make.
  const refresh = () => {
    if (!document.hidden && idle() && (board || !selected)) load(true).catch(error => { status.textContent = error.message; });
  };
  document.addEventListener("visibilitychange", refresh);
  window.setInterval(refresh, 30000);
}).catch(error => {
  const home = el("a", "CM Apps homepage");
  home.href = "https://login.charlesmaus.com/#invite-request-card";
  status.replaceChildren(error.message, " ", home);
  byId("sign-in").hidden = false;
});
