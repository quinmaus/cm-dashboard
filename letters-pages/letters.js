import * as drive from "./letters-drive.js";

const byId = id => document.getElementById(id);
const status = byId("status");
const feedback = byId("feedback");
const editor = byId("editor");
const form = byId("editor-form");
const fields = byId("editor-fields");
const reader = byId("reader");
const search = byId("search");
const pageSize = 20;
const maxFiles = 10;
const names = new Intl.Collator("en-US", { numeric: true, sensitivity: "base" });
const starters = ["Bank", "Car", "Health", "Home", "Insurance", "School", "Taxes", "Work"];
const repeats = { "": "Once", monthly: "Every month", yearly: "Every year" };
const params = new URLSearchParams(location.search);
let model, account, submit, remove, saving = false, topic = "", shown = pageSize;
const requested = params.get("letter");
// Letters whose email words contain what was searched for. The words aren't in the list, so the server looks.
let found = { query: "", ids: new Set() }, searching;

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function button(text, handler, label) {
  const control = el("button", text);
  control.type = "button";
  control.onclick = handler;
  if (label) control.setAttribute("aria-label", label);
  return control;
}

function link(href, text, outside) {
  const anchor = el("a", text);
  anchor.href = href;
  if (outside) Object.assign(anchor, { target: "_blank", rel: "noopener noreferrer" });
  return anchor;
}

function field(name, text, type, value = "", attributes = {}, wide = false) {
  const label = el("label", text, wide ? "wide" : "");
  const control = el(["textarea", "select"].includes(type) ? type : "input");
  if (type === "select") control.append(...Object.entries(attributes.choices).map(([id, title]) => new Option(title, id)));
  else if (type !== "textarea") control.type = type;
  const { choices, ...rest } = attributes;
  Object.assign(control, { name, value }, rest);
  label.append(control);
  fields.append(label);
  return control;
}

function suggest(control, values) {
  const list = el("datalist");
  list.id = control.name + "-suggestions";
  list.append(...values.map(value => new Option("", value)));
  control.setAttribute("list", list.id);
  fields.append(list);
}

const unique = values => [...new Set(values.filter(Boolean))].sort(names.compare);
const topics = () => unique(model.items.map(item => item.topic));
const daysUntil = day => Math.round((cmCalendar.date(day) - cmCalendar.date(model.today)) / 86400000);
const longDay = day => cmCalendar.format(day, { month: "short", day: "numeric",
  ...(day.slice(0, 4) !== model.today.slice(0, 4) && { year: "numeric" }) });
const fileLink = file => link("https://drive.google.com/file/d/" + encodeURIComponent(file.id) + "/view?" + new URLSearchParams({ authuser: account }), file.name, true);
const about = item => [item.from, longDay(item.day), item.topic].filter(Boolean).join(" · ");

function whenText({ day, repeat }) {
  const days = daysUntil(day);
  return (days < 0 ? (days === -1 ? "1 day" : -days + " days") + " late · was " + longDay(day)
    : days === 0 ? "Today" : days === 1 ? "Tomorrow" : longDay(day) + " · in " + days + " days") +
    (repeat ? " · " + repeats[repeat].toLowerCase() : "");
}

function show(title, inputs, handler, { save = "Save", onRemove } = {}) {
  if (!model || saving) return;
  byId("editor-heading").textContent = title;
  byId("editor-status").textContent = "";
  form.querySelector(".primary").textContent = save;
  fields.replaceChildren();
  inputs();
  submit = handler;
  remove = onRemove;
  byId("remove").hidden = !onRemove;
  editor.showModal();
  fields.querySelector("input")?.focus();
}

// The PDFs and photos of a letter. New ones go to Google Drive when the letter is saved.
function filePart(files, title) {
  const part = el("fieldset", undefined, "wide");
  const list = el("ul", undefined, "letters-files");
  const chooser = Object.assign(el("input"), { type: "file", multiple: true, accept: "application/pdf,image/*", hidden: true });
  const note = el("p");
  note.setAttribute("role", "status");
  const draw = () => {
    list.replaceChildren(...files.map(file => {
      const row = el("li");
      row.append(file.id ? fileLink(file) : el("span", file.name), button("Remove", () => { files.splice(files.indexOf(file), 1); draw(); }, "Remove " + file.name));
      return row;
    }));
  };
  const add = added => {
    const room = maxFiles - files.length;
    files.push(...added.slice(0, room));
    note.textContent = added.length > room ? "One letter can have up to " + maxFiles + " files." : "";
    if (!title.value && added.length) title.value = added[0].name.replace(/\.\w{2,5}$/, "").slice(0, 120);
    draw();
  };
  chooser.onchange = () => {
    const large = [...chooser.files].find(file => file.size > drive.MAX_BYTES);
    add([...chooser.files].filter(file => file.size <= drive.MAX_BYTES));
    if (large) note.textContent = "“" + large.name + "” is over 100 MB, which is too big to add.";
    chooser.value = "";
  };
  const actions = el("div", undefined, "letters-actions");
  actions.append(button("Add PDFs or photos", () => chooser.click()), button("Choose from Google Drive", async () => {
    try {
      note.textContent = "";
      const id = await drive.pick("letters");
      if (id && !files.some(file => file.id === id)) add([await drive.info(id)]);
    } catch (error) { note.textContent = error.message; }
  }));
  part.append(el("legend", "Files"), list, actions, chooser, note);
  fields.append(part);
  draw();
}

function editLetter(item, start = {}) {
  const id = item?.id || crypto.randomUUID();
  const files = [...(item?.files || start.files || [])];
  show(item ? "Edit letter" : "File a paper", () => {
    const title = field("title", "Name", "text", item?.title, { required: true, maxLength: 120, autocomplete: "off" }, true);
    filePart(files, title);
    const subject = field("topic", "Topic", "text", item?.topic ?? topic, { required: true, maxLength: 40, autocomplete: "off" });
    suggest(subject, unique([...topics(), ...starters]));
    field("day", "Date on it", "date", item?.day ?? model.today, { required: true });
    const from = field("from", "Who it’s from (optional)", "text", item?.from, { maxLength: 120, autocomplete: "off" }, true);
    suggest(from, unique(model.items.map(other => other.from)));
    field("notes", "Notes (optional)", "textarea", item?.notes, { maxLength: 1000, rows: 3 }, true);
    const ahead = cmLayout.setting("remind");
    const day = field("remind", "Remind me on (optional)", "date", item ? item.remind?.day : ahead === "none" ? "" : cmCalendar.shift(model.today, Number(ahead)));
    const repeat = field("repeat", "How often", "select", item?.remind?.repeat || "", { choices: repeats });
    const todo = field("todo", "What to do (optional)", "text", item?.remind?.note, { maxLength: 100, placeholder: "Reply, pay, renew", autocomplete: "off" }, true);
    const toggle = () => { for (const control of [repeat, todo]) control.parentNode.hidden = !day.value; };
    day.oninput = toggle;
    toggle();
    if (start.files?.length) title.value = start.files[0].name.replace(/\.\w{2,5}$/, "").slice(0, 120);
  }, async data => {
    if (files.some(file => !file.id)) {
      byId("editor-status").textContent = "Saving to Google Drive…";
      await drive.connect();
      // Each one is kept as it finishes, so trying again doesn't save it twice.
      for (const [index, file] of files.entries()) if (!file.id) files[index] = await drive.upload(file);
      byId("editor-status").textContent = "Saving…";
    }
    return cmSession.request("letters-save", { id, revision: item?.revision, title: data.get("title"), topic: data.get("topic"), from: data.get("from"),
      day: data.get("day"), notes: data.get("notes"), files,
      remind: data.get("remind") ? { day: data.get("remind"), repeat: data.get("repeat"), note: data.get("todo") } : null });
  }, { onRemove: item && {
    question: "Delete " + item.title + "?" + (item.files.length ? " Its files stay in your Google Drive." : "") + (item.mail ? " The email stays in Gmail." : ""),
    run: () => cmSession.request("letters-delete", { id, revision: item.revision })
  } });
}

function renameTopic() {
  const from = topic;
  show("Rename topic", () => {
    const name = field("to", "New name", "text", from, { required: true, maxLength: 40, autocomplete: "off" }, true);
    suggest(name, topics().filter(other => other !== from));
    fields.append(el("p", "Every letter in " + from + " moves to the new name. Use the name of another topic to combine them.", "wide"));
  }, async data => {
    const inside = model.items.find(item => item.topic === from)?.id;
    const result = await cmSession.request("letters-topic", { from, to: data.get("to") });
    topic = result.items.find(item => item.id === inside)?.topic || "";
    return result;
  });
}

let opened;
async function openLetter(item) {
  opened = item;
  byId("reader-heading").textContent = item.title;
  const body = byId("reader-body");
  body.replaceChildren(el("p", about(item)));
  if (item.remind) body.append(el("p", "Reminder: " + (item.remind.note ? item.remind.note + " · " : "") + whenText(item.remind)));
  if (item.notes) body.append(el("h3", "Notes"), Object.assign(el("p", item.notes), { style: "white-space: pre-wrap" }));
  const pictures = [];
  if (item.files.length) {
    const list = el("ul", undefined, "letters-files");
    for (const file of item.files) {
      const row = el("li");
      row.append(fileLink(file));
      list.append(row);
      if (/^image\/(jpeg|png|webp|gif)$/.test(file.type)) pictures.push({ file, row });
    }
    body.append(el("h3", "Files"), list);
  }
  let words;
  if (item.mail) {
    body.append(el("h3", "Email"));
    if (item.words) body.append(words = el("p", "Loading…", "letters-words"));
    if (item.cut) body.append(el("p", "This email is long, so only the first part is saved here."));
    body.append(link("https://mail.google.com/mail/?authuser=" + encodeURIComponent(account) + "#all/" + encodeURIComponent(item.mail), "Open in Gmail", true));
  }
  if (!reader.open) reader.showModal();
  if (words) cmSession.request("letters-text", { id: item.id }).then(({ text }) => { words.textContent = text; }, error => { words.textContent = error.message; });
  if (!pictures.length || !await drive.resume().catch(() => false)) return;
  for (const { file, row } of pictures) {
    // Without a preview, the link still opens the photo.
    const picture = await drive.read(file.id).catch(() => null);
    if (!picture || !row.isConnected) continue;
    const image = new Image();
    image.alt = file.name;
    image.src = URL.createObjectURL(picture);
    image.onload = () => URL.revokeObjectURL(image.src);
    image.onerror = () => image.remove();
    row.append(image);
  }
}

function done(item) {
  const { remind } = item;
  act(() => cmSession.request("letters-done", { id: item.id, revision: item.revision }),
    remind.repeat ? "Done. The next reminder is set." : "Reminder done.", () => {
      const now = model.items.find(other => other.id === item.id);
      if (now) act(() => cmSession.request("letters-save", { ...now, remind }), "The reminder is back.");
    });
}

function card(block, title, control) {
  const section = el("section", undefined, "card");
  section.dataset.block = block;
  const top = el("div", undefined, "letters-top");
  top.append(el("h2", title), ...(control ? [control] : []));
  section.append(top);
  byId("blocks").append(section);
  return section;
}

function row(title, lines, controls) {
  const node = el("li");
  const text = el("div");
  text.append(el("strong", title), ...lines.filter(Boolean));
  const actions = el("div", undefined, "letters-actions");
  actions.append(...controls);
  node.append(text, actions);
  return node;
}

function render() {
  const query = search.value.trim().toLowerCase();
  const matches = item => !query || [item.title, item.topic, item.from, item.notes, item.remind?.note, ...item.files.map(file => file.name)]
    .some(text => (text || "").toLowerCase().includes(query)) || found.query === query && found.ids.has(item.id);
  const groups = topics();
  if (!groups.includes(topic)) topic = "";
  byId("search-field").hidden = !model.items.length;
  byId("blocks").replaceChildren();
  const open = item => button("Open", () => openLetter(item), "Open " + item.title);

  const reminders = model.items.filter(item => item.remind).sort((a, b) => a.remind.day.localeCompare(b.remind.day));
  if (reminders.length) {
    const late = reminders.filter(item => item.remind.day <= model.today).length;
    const list = el("ul");
    list.append(...reminders.map(item => {
      const node = row(item.title, [el("p", whenText(item.remind), "letters-when"), item.remind.note && el("p", item.remind.note)],
        [button("Done", () => done(item), "Mark the reminder for " + item.title + " as done"), open(item)]);
      node.className = item.remind.day < model.today ? "overdue" : daysUntil(item.remind.day) <= 4 ? "soon" : "";
      return node;
    }));
    card("reminders", "Reminders" + (late ? " (" + late + " due)" : "")).append(list);
  }

  const section = card("letters", "Your letters", topic ? button("Rename topic", renameTopic, "Rename the topic " + topic) : undefined);
  if (groups.length) {
    const bar = el("div", undefined, "letters-topics");
    bar.setAttribute("role", "group");
    bar.setAttribute("aria-label", "Topics");
    for (const name of ["", ...groups]) {
      const count = name ? model.items.filter(item => item.topic === name).length : model.items.length;
      const chip = button((name || "All") + " (" + count + ")", () => {
        topic = name;
        shown = pageSize;
        render();
        byId("blocks").querySelector('.letters-topics [aria-pressed="true"]')?.focus();
      });
      chip.setAttribute("aria-pressed", String(topic === name));
      bar.append(chip);
    }
    section.append(bar);
  }
  const letters = model.items.filter(item => (!topic || item.topic === topic) && matches(item));
  if (cmLayout.setting("order") === "name") letters.sort((a, b) => names.compare(a.title, b.title));
  const list = el("ul");
  list.append(...letters.slice(0, shown).map(item => {
    const kinds = [item.mail && "Email", item.files.length && (item.files.length === 1 ? "1 file" : item.files.length + " files")].filter(Boolean).join(" · ");
    const node = row(item.title, [el("p", about(item)), kinds && el("p", kinds), item.notes && el("p", item.notes, "letters-notes")],
      [open(item), button("Edit", () => editLetter(item), "Edit " + item.title)]);
    node.id = "letter-" + item.id;
    return node;
  }));
  if (!letters.length) {
    list.append(el("li", !model.items.length ? "Nothing is filed yet. File a paper here, or open an email in Email and choose File this email."
      : "No letters match your search."));
  }
  section.append(list);
  if (letters.length > shown) {
    const more = button("Show more", () => { shown += pageSize; render(); });
    more.className = "letters-more";
    section.append(more);
  }
  window.cmLayout?.arrange();
}

function update(result) {
  model = result;
  render();
}

// A change made without the editor, such as Done, with an optional way to undo it.
async function act(task, message, undo) {
  if (saving) return;
  saving = true;
  byId("workspace").setAttribute("aria-busy", "true");
  feedback.textContent = "Saving…";
  try {
    update(await task());
    feedback.replaceChildren(message, ...(undo ? [" ", button("Undo", undo)] : []));
  } catch (error) {
    feedback.textContent = error.message;
  } finally {
    saving = false;
    byId("workspace").removeAttribute("aria-busy");
  }
}

async function run(task) {
  if (saving) return;
  saving = true;
  const buttons = form.querySelectorAll("button");
  for (const control of buttons) control.disabled = true;
  byId("editor-status").textContent = "Saving…";
  try {
    update(await task());
    feedback.textContent = "";
    editor.close();
  } catch (error) {
    byId("editor-status").textContent = error.message;
  } finally {
    saving = false;
    for (const control of buttons) control.disabled = false;
  }
}

form.onsubmit = event => {
  event.preventDefault();
  const data = new FormData(form);
  run(async () => submit(data));
};
byId("remove").onclick = () => { if (remove && window.confirm(remove.question)) run(remove.run); };
editor.addEventListener("cancel", event => { if (saving) event.preventDefault(); });
byId("cancel").onclick = () => { if (!saving) editor.close(); };
byId("add").onclick = () => editLetter();
byId("reader-close").onclick = () => reader.close();
byId("reader-edit").onclick = () => { reader.close(); editLetter(opened); };
search.oninput = () => {
  shown = pageSize;
  if (!model) return;
  render();
  clearTimeout(searching);
  const query = search.value.trim().toLowerCase();
  if (query.length < 3 || found.query === query || !model.items.some(item => item.words)) return;
  searching = setTimeout(async () => {
    const { ids } = await cmSession.request("letters-search", { query }).catch(() => ({ ids: [] }));
    if (search.value.trim().toLowerCase() !== query) return;
    found = { query, ids: new Set(ids) };
    render();
  }, 400);
};
cmLayout.follow("order", () => { if (model) render(); });

// Another CM Apps site can hand over a file it saved in Google Drive, with ?file= and its ID.
async function fileFromDrive(id) {
  try {
    if (!await drive.resume()) {
      feedback.replaceChildren("Allow Google Drive to file this. ", button("Allow Google Drive", async () => {
        try { await drive.connect(); await fileFromDrive(id); }
        catch (error) { feedback.textContent = error.message; }
      }));
      return;
    }
    const file = await drive.info(id);
    feedback.textContent = "";
    editLetter(undefined, { files: [file] });
  } catch (error) { feedback.textContent = error.message; }
}

byId("sign-in").onclick = () => cmSession.start().catch(error => { status.textContent = error.message; });
byId("sign-out").onclick = async () => {
  try { await cmSession.request("signout"); }
  finally { cmSession.clear(); location.reload(); }
};
cmSession.load().then(async session => {
  byId("sign-in").hidden = Boolean(session);
  if (!session) {
    status.append("Letters to file is invite-only. ", link("https://login.charlesmaus.com/#invite-request-card", "Request access on the CM Apps homepage."));
    return;
  }
  account = session.email;
  byId("sign-out").hidden = false;
  update(await cmSession.request("letters-list"));
  byId("workspace").hidden = false;
  if (requested || params.has("file")) history.replaceState(null, "", location.pathname);
  const letter = model.items.find(item => item.id === requested);
  if (letter) openLetter(letter);
  else if (requested) feedback.textContent = "That letter isn’t here any more.";
  if (drive.validId(params.get("file"))) fileFromDrive(params.get("file"));
}).catch(error => {
  status.replaceChildren(error.message, " ", link("https://login.charlesmaus.com/#invite-request-card", "CM Apps homepage"));
  byId("sign-in").hidden = false;
});
