import { sections, lists, normalOrder, designs, colors, families, hasEntry, hasSection, sectionTitle, orderOf, layout, drawPage, sample } from "./designs.js";

const cmSession = window.cmSession, cmLayout = window.cmLayout;
const byId = id => document.getElementById(id);
const status = byId("status"), feedback = byId("feedback"), saved = byId("saved");
const wide = matchMedia("(min-width: 64rem)");
const tabs = ["details", "include", "design", "preview"];
const rememberKey = "cm-resume.current";
let details, resumes, current, tab = "details";
// Which entry of each section is open, so it stays open when the list is drawn again.
const open = new Set();

function el(tag, attributes = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (name in node) node[name] = value;
    else node.setAttribute(name, value);
  }
  node.append(...children.filter(child => child !== undefined && child !== false));
  return node;
}

const button = (text, onclick, label, attributes) => el("button", { type: "button", textContent: text, onclick, ...(label && { ariaLabel: label }), ...attributes });
const capital = text => text[0].toUpperCase() + text.slice(1);

// ---- Saving ----
// Every change saves by itself after a short pause. `waiting` holds what has changed since it was last saved.

const waiting = new Set();
// Keep this the same as RESUME_DETAILS_LIMIT in apps-script/Resume.js.
const detailsLimit = 55000;
let timer, sending = false;

function changed(what) {
  waiting.add(what);
  saved.textContent = "Saving…";
  clearTimeout(timer);
  timer = setTimeout(save, 1200);
  draw();
}

async function save() {
  clearTimeout(timer);
  if (sending || !waiting.size) return;
  sending = true;
  try {
    while (waiting.size) {
      const [what] = waiting;
      waiting.delete(what);
      try {
        if (what === details && JSON.stringify(details).length > detailsLimit) throw new Error("Your details are too long to save. Shorten or delete some.");
        const { revision } = await cmSession.request(what === details ? "resume-details-save" : "resume-save", what);
        what.revision = revision;
      } catch (error) {
        // A resume that was deleted in the meantime has nothing left to save.
        if (what === details || resumes.includes(what)) waiting.add(what);
        throw error;
      }
    }
    saved.textContent = "Saved";
  } catch (error) {
    saved.replaceChildren("Not saved. " + error.message + " ", button("Try again", save));
  } finally {
    sending = false;
  }
}

window.addEventListener("beforeunload", event => { if (waiting.size || sending) event.preventDefault(); });
document.addEventListener("visibilitychange", () => { if (document.hidden) save(); });

// ---- Preview ----

const canvas = document.createElement("canvas").getContext("2d");
const widths = new Map();
function measureWith(family) {
  return (text, style, size) => {
    const key = family + style + text;
    if (!widths.has(key)) {
      if (widths.size > 20000) widths.clear();
      canvas.font = (style === "bold" ? "bold " : style === "italic" ? "italic " : "") + "200px '" + family + "', sans-serif";
      canvas.fontKerning = "none";
      canvas.textRendering = "optimizeSpeed";
      widths.set(key, canvas.measureText(text).width / 200);
    }
    return widths.get(key) * size;
  };
}

const isEmpty = () => !Object.values(details.contact).some((text, index) => text && Object.keys(details.contact)[index] !== "email") &&
  !details.summary && !Object.keys(sections).some(id => hasSection(details, id));
const pagesOf = (resume, from = isEmpty() ? sample : details) => layout(from, resume, measureWith(families[designs[resume.design].font]));

let drawing;
function draw() {
  cancelAnimationFrame(drawing);
  drawing = requestAnimationFrame(() => {
    const result = pagesOf(current), empty = isEmpty();
    byId("pages").replaceChildren(...result.pages.map((ops, index) => {
      const page = drawPage(ops, result, current.design);
      page.setAttribute("role", "img");
      page.setAttribute("aria-label", (empty ? "Example resume" : "Your resume") + ", page " + (index + 1) + " of " + result.pages.length);
      return page;
    }));
    byId("pages").classList.toggle("example", empty);
    byId("preview-note").textContent = empty ? "This is an example. It turns into yours as you fill in your details." :
      result.tooLong ? "This is too long for one page. Leave something out under What’s in it, or shorten your details." :
      result.pages.length > 1 ? result.pages.length + " pages" : result.shrunk ? "The text was made a little smaller to fit on one page." : "";
    for (const id of ["download", "print"]) byId(id).disabled = empty;
    if (tab === "design") drawDesigns();
  });
}

// ---- Your details ----

const entryLabels = {
  experience: ["Job title", "Company or organization", "Add a job"],
  education: ["Degree or program", "School", "Add a school"],
  projects: ["Project", "For whom, or with whom", "Add a project"],
  activities: ["Role", "Group or organization", "Add an activity"],
  awards: ["Award", "From", "Add an award"],
  certificates: ["Certificate", "From", "Add a certificate"],
  custom: ["Title", "Organization", "Add an entry"]
};
const listHints = {
  skills: "Computers: spreadsheets, photo editing\nPeople: customer service, teaching",
  languages: "English, Spanish", interests: "Hiking, photography"
};

function field(target, name, text, { area, wide: across, label = text, ...attributes } = {}) {
  const control = el(area ? "textarea" : "input", { value: target[name] || "", maxLength: 120, ...(area ? { rows: 3 } : { type: "text", autocomplete: "off" }), ...attributes });
  control.oninput = () => {
    target[name] = control.value;
    changed(details);
  };
  if (label !== text) control.ariaLabel = label;
  return el("label", { className: across || area ? "wide" : "" }, text, control);
}

function group(id, title, fill) {
  const node = el("details", { className: "card", open: open.has(id) });
  node.dataset.section = id;
  node.ontoggle = () => { node.open ? open.add(id) : open.delete(id); };
  node.append(el("summary", {}, el("h2", { textContent: title })));
  fill(node);
  return node;
}

function move(rows, from, to) {
  rows.splice(to, 0, ...rows.splice(from, 1));
}

function entryName(item) {
  return [item.title, item.org].map(text => text?.trim()).filter(Boolean).join(", ") || "New entry";
}

function entries(id, node) {
  const rows = details[id], [title, org, add] = entryLabels[id];
  const redraw = focus => {
    const next = group(id, sections[id], node => entries(id, node));
    node.replaceWith(next);
    if (focus) next.querySelector(focus)?.focus();
  };
  if (id === "custom") node.append(el("div", { className: "resume-fields" }, field(details, "customTitle", "Heading for this section", { maxLength: 40, placeholder: "Publications", wide: true })));
  rows.forEach((item, index) => {
    const name = el("span", { textContent: entryName(item) });
    const box = el("details", { className: "resume-entry", open: open.has(item.id) }, el("summary", {}, name));
    box.dataset.entry = item.id;
    box.ontoggle = () => { box.open ? open.add(item.id) : open.delete(item.id); };
    box.addEventListener("input", () => { name.textContent = entryName(item); });
    const shift = step => { move(rows, index, index + step); changed(details); redraw(`[data-entry="${item.id}"] > summary`); };
    box.append(el("div", { className: "resume-fields" },
      field(item, "title", title), field(item, "org", org),
      field(item, "start", ["awards", "certificates"].includes(id) ? "Date" : "Start", { maxLength: 30, placeholder: "Aug 2024" }),
      field(item, "end", "End", { maxLength: 30, placeholder: "Present" }),
      field(item, "place", "Place", { maxLength: 80, wide: true }),
      field(item, "notes", "What you did, one point per line", { area: true, maxLength: 3000, rows: 4 })),
    el("div", { className: "resume-actions" },
      button("Move up", () => shift(-1), "Move " + entryName(item) + " up", { disabled: !index }),
      button("Move down", () => shift(1), "Move " + entryName(item) + " down", { disabled: index === rows.length - 1 }),
      button("Delete", () => {
        rows.splice(index, 1);
        changed(details);
        redraw(".resume-add");
        feedback.replaceChildren(entryName(item) + " deleted. ", button("Undo", () => {
          rows.splice(Math.min(index, rows.length), 0, item);
          changed(details);
          feedback.textContent = "";
          showDetails();
        }));
      }, "Delete " + entryName(item))));
    node.append(box);
  });
  node.append(button(add, () => {
    const item = { id: crypto.randomUUID(), title: "", org: "", place: "", start: "", end: "", notes: "" };
    // The newest usually comes first.
    rows.unshift(item);
    open.add(item.id);
    redraw(`[data-entry="${item.id}"] input`);
  }, undefined, { className: "resume-add", disabled: rows.length >= 40 }));
}

function showDetails() {
  const { contact } = details;
  byId("details").replaceChildren(
    group("contact", "Name and contact", node => node.append(el("div", { className: "resume-fields" },
      field(contact, "name", "Name", { maxLength: 80, autocomplete: "name" }),
      field(contact, "headline", "One line about you (optional)", { placeholder: "Student and community volunteer" }),
      field(contact, "email", "Email", { type: "email", autocomplete: "email" }),
      field(contact, "phone", "Phone", { type: "tel", maxLength: 40, autocomplete: "tel" }),
      field(contact, "place", "City and state", { maxLength: 80, wide: true }),
      field(contact, "links", "Websites, one per line (optional)", { area: true, maxLength: 600, rows: 2, placeholder: "linkedin.com/in/yourname" })))),
    group("summary", "Summary", node => node.append(el("div", { className: "resume-fields" },
      field(details, "summary", "Two or three sentences (optional)", { area: true, maxLength: 1500, rows: 4 })))),
    ...normalOrder.map(id => group(id, sections[id], lists.includes(id)
      ? node => node.append(el("div", { className: "resume-fields" }, field(details, id, id === "skills" ? "Separate them with commas. Start a line with a group name if you like." : "Separate them with commas.",
        { area: true, maxLength: 1500, placeholder: listHints[id], label: sections[id] })))
      : node => entries(id, node))));
}

// ---- What's in this resume ----

function showInclude() {
  const hidden = new Set(current.hidden);
  const check = (id, text, className = "") => {
    const box = el("input", { type: "checkbox", checked: !hidden.has(id) });
    box.onchange = () => {
      const now = new Set(current.hidden);
      box.checked ? now.delete(id) : now.add(id);
      current.hidden = [...now];
      changed(current);
      if (sections[id]) showInclude();
    };
    box.dataset.part = id;
    return el("label", { className: "resume-check " + className }, box, text);
  };
  const order = orderOf(current), filled = order.filter(id => hasSection(details, id));
  const own = (name, text, attributes) => {
    const control = el(attributes.rows ? "textarea" : "input", { value: current[name], ...attributes });
    control.oninput = () => { current[name] = control.value; changed(current); };
    return el("label", { className: "wide" }, text, control);
  };
  const rows = filled.map((id, index) => {
    const title = sectionTitle(details, id);
    const shift = step => {
      // Empty sections keep their place, so only trade with the next one that shows.
      const from = order.indexOf(id), to = order.indexOf(filled[index + step]);
      [order[from], order[to]] = [order[to], order[from]];
      current.order = order;
      changed(current);
      showInclude();
      const again = byId("include").querySelector(`[data-row="${id}"]`);
      const pressed = again.querySelectorAll("button")[step < 0 ? 0 : 1];
      (pressed.disabled ? again.querySelector("button:not(:disabled)") : pressed)?.focus();
    };
    const row = el("li", {}, el("div", { className: "resume-section" }, check(id, title),
      el("span", { className: "resume-actions" }, button("↑", () => shift(-1), "Move " + title + " up", { disabled: !index }),
        button("↓", () => shift(1), "Move " + title + " down", { disabled: index === filled.length - 1 }))));
    row.dataset.row = id;
    if (!lists.includes(id) && !hidden.has(id)) row.append(...details[id].filter(hasEntry).map(item => check(item.id, entryName(item), "resume-part")));
    return row;
  });
  byId("include").replaceChildren(
    el("section", { className: "card" }, el("h2", { textContent: "Sections" }),
      details.summary?.trim() || current.summary ? check("summary", "Summary") : "",
      rows.length ? el("ul", { className: "resume-order" }, ...rows) : el("p", { textContent: "The sections you fill in under Your details are listed here." })),
    el("section", { className: "card" }, el("h2", { textContent: "Different words for this one" }), el("div", { className: "resume-fields" },
      own("headline", "One line about you", { type: "text", maxLength: 120, autocomplete: "off", placeholder: details.contact.headline || "Same as in your details" }),
      own("summary", "Summary", { rows: 4, maxLength: 1500, placeholder: details.summary || "Same as in your details" }))));
}

// ---- Design ----

function drawDesigns() {
  const from = isEmpty() ? sample : details;
  for (const label of byId("design-choices").children) {
    const design = label.dataset.design, resume = { ...current, design };
    const result = pagesOf(resume, from);
    const page = drawPage(result.pages[0], result, design);
    page.setAttribute("aria-hidden", "true");
    label.querySelector("svg")?.remove();
    label.append(page);
  }
}

function choices(name, title, options) {
  const set = el("fieldset", {}, el("legend", { textContent: title }));
  for (const [value, text] of Object.entries(options)) {
    const input = el("input", { type: "radio", name, value, checked: current[name] === value });
    input.onchange = () => { current[name] = value; changed(current); };
    set.append(el("label", { className: "resume-check" }, input, text));
  }
  return set;
}

function showDesign() {
  byId("design-choices").replaceChildren(...Object.entries(designs).map(([id, { title, about }]) => {
    const input = el("input", { type: "radio", name: "design", value: id, checked: current.design === id });
    input.onchange = () => { current.design = id; changed(current); };
    const label = el("label", {}, input, el("strong", { textContent: title }), el("small", { textContent: about }));
    label.dataset.design = id;
    return label;
  }));
  const palette = el("fieldset", { className: "resume-colors" }, el("legend", { textContent: "Color" }));
  for (const [id, color] of Object.entries(colors)) {
    const input = el("input", { type: "radio", name: "color", value: id, checked: current.color === id, ariaLabel: capital(id), title: capital(id) });
    input.style.setProperty("--swatch", color);
    input.onchange = () => { current.color = id; changed(current); };
    palette.append(input);
  }
  const fit = el("input", { type: "checkbox", checked: current.fit });
  fit.onchange = () => { current.fit = fit.checked; changed(current); };
  byId("look").replaceChildren(el("section", { className: "card" }, palette,
    choices("size", "Text", { small: "Small", medium: "Medium", large: "Large" }),
    choices("paper", "Paper", { letter: "Letter (US)", a4: "A4" }),
    el("label", { className: "resume-check" }, fit, "Shrink to fit on one page")));
}

// ---- Resumes ----

function showTab(name) {
  tab = name === "preview" && wide.matches ? "details" : name;
  for (const id of tabs) {
    const control = byId("tab-" + id);
    control.setAttribute("aria-selected", String(id === tab));
    control.tabIndex = id === tab ? 0 : -1;
    byId("panel-" + id).hidden = id !== tab && !(id === "preview" && wide.matches);
  }
  ({ details: showDetails, include: showInclude, design: showDesign })[tab]?.();
  draw();
}

function choose(resume) {
  current = resume;
  try { localStorage.setItem(rememberKey, resume.id); } catch { /* Private windows can refuse. */ }
  byId("current").replaceChildren(...resumes.map(({ id, name }) => new Option(name, id, false, id === resume.id)));
  showTab(tab);
}

const start = name => ({ id: crypto.randomUUID(), name, design: "modern", color: "green", size: cmLayout.setting("size"), paper: cmLayout.setting("paper"),
  fit: false, headline: "", summary: "", order: [], hidden: [] });

function add(resume) {
  resumes.push(resume);
  waiting.add(resume);
  choose(resume);
  changed(resume);
}

function askName(title, name, done) {
  const form = byId("naming-form");
  byId("naming-heading").textContent = title;
  form.elements.name.value = name;
  form.onsubmit = event => {
    event.preventDefault();
    const chosen = form.elements.name.value.trim();
    if (!chosen) return;
    byId("naming").close();
    done(chosen);
  };
  byId("naming").showModal();
  form.elements.name.select();
}

byId("naming-cancel").onclick = () => byId("naming").close();
byId("current").onchange = event => choose(resumes.find(({ id }) => id === event.target.value));
byId("new").onclick = () => askName("New resume", "", name => { add(start(name)); feedback.textContent = name + " uses the details you filled in. Pick a design for it."; showTab("design"); });
byId("copy").onclick = () => askName("Copy " + current.name, (current.name + " copy").slice(0, 60), name => {
  const { revision, created, ...rest } = structuredClone(current);
  add({ ...rest, id: crypto.randomUUID(), name });
  feedback.textContent = name + " is ready. Changes to it don’t affect the first one.";
});
byId("rename").onclick = () => askName("Rename resume", current.name, name => { current.name = name; choose(current); changed(current); });
byId("delete").onclick = async () => {
  const gone = current;
  if (!confirm("Delete " + gone.name + "? Your details stay.")) return;
  byId("delete").disabled = true;
  try {
    // Wait for a save that is on its way, so it can't bring the resume back.
    clearTimeout(timer);
    waiting.delete(gone);
    while (sending) await new Promise(resolve => setTimeout(resolve, 100));
    if (gone.revision) await cmSession.request("resume-delete", { id: gone.id, revision: gone.revision });
    waiting.delete(gone);
    resumes.splice(resumes.indexOf(gone), 1);
    if (resumes.length) choose(resumes[0]);
    else { resumes.push(start("My resume")); choose(resumes[0]); }
    feedback.textContent = gone.name + " deleted.";
    saved.textContent = "";
  } catch (error) {
    feedback.textContent = error.message;
  } finally {
    byId("delete").disabled = false;
    if (waiting.size) save();
  }
};

for (const id of tabs) byId("tab-" + id).onclick = () => showTab(id);
document.querySelector(".resume-tabs").onkeydown = event => {
  const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
  if (!step) return;
  const shown = tabs.filter(id => id !== "preview" || !wide.matches);
  const next = shown[(shown.indexOf(tab) + step + shown.length) % shown.length];
  showTab(next);
  byId("tab-" + next).focus();
};
wide.addEventListener("change", () => { if (current) showTab(tab); });

// ---- Finished copies ----

byId("download").onclick = async () => {
  byId("download").disabled = true;
  feedback.textContent = "Making your PDF…";
  try {
    const { writePdf } = await import("./pdf.js");
    const result = pagesOf(current);
    const link = el("a", { href: URL.createObjectURL(await writePdf(result, current.design)),
      download: (result.name + " - " + current.name).replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_") + ".pdf" });
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    feedback.textContent = "Your PDF is downloaded.";
    window.cmConfetti?.rain();
  } catch (error) {
    feedback.textContent = error.message;
  } finally {
    byId("download").disabled = isEmpty();
  }
};

const printPage = document.head.appendChild(el("style"));
function preparePrint() {
  if (current) printPage.textContent = "@page { size: " + (current.paper === "a4" ? "A4" : "letter") + "; margin: 0; }";
}
window.addEventListener("beforeprint", preparePrint);
byId("print").onclick = () => { preparePrint(); window.print(); };

// ---- Start ----

const invite = () => el("a", { href: "https://login.charlesmaus.com/#invite-request-card", textContent: "Request access on the CM Apps homepage." });
byId("sign-in").onclick = () => cmSession.start().catch(error => { status.textContent = error.message; });
byId("sign-out").onclick = async () => {
  await save();
  try { await cmSession.request("signout"); }
  finally { waiting.clear(); cmSession.clear(); location.reload(); }
};

try {
  const session = await cmSession.load();
  byId("sign-in").hidden = Boolean(session);
  if (!session) status.append("Resume builder is invite-only. ", invite());
  else {
    byId("sign-out").hidden = false;
    const [result] = await Promise.all([cmSession.request("resume-get"),
      ...Object.values(families).flatMap(family => ["", "bold ", "italic "].map(style => document.fonts.load(style + "16px '" + family + "'")))]);
    details = result.details || { contact: { name: "", headline: "", email: session.email || "", phone: "", place: "", links: "" }, summary: "", customTitle: "",
      ...Object.fromEntries(Object.keys(sections).map(id => [id, lists.includes(id) ? "" : []])) };
    resumes = result.resumes.length ? result.resumes : [start("My resume")];
    if (isEmpty()) open.add("contact");
    byId("workspace").hidden = false;
    let last;
    try { last = localStorage.getItem(rememberKey); } catch { /* Private windows can refuse. */ }
    choose(resumes.find(({ id }) => id === last) || resumes[0]);
  }
} catch (error) {
  status.replaceChildren(error.message, " ", invite());
  byId("sign-in").hidden = false;
}
