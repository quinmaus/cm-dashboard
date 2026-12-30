"use strict";

const byId = id => document.getElementById(id);
const status = byId("status");
const workspace = byId("workspace");
const form = byId("moment-form");
const text = form.elements.text;
const note = byId("note");
const paper = ["--notes-1", "--notes-2", "--notes-3", "--notes-4", "--notes-5"];
// `writing` is "today", "yesterday", or null while today's moment is shown. `photo` is what goes with it:
// undefined leaves the saved one alone, null takes it away, and text is a new one.
let state, writing = "today", photo, busy = false;
// The jar that is open on the page, and the moment in the dialog.
let jar, shown;
const wantedYear = new URLSearchParams(location.search).get("year");

function element(tag, content, className) {
  const node = document.createElement(tag);
  if (content !== undefined) node.textContent = content;
  if (className) node.className = className;
  return node;
}

const format = (day, options) => new Date(day + "T12:00:00Z").toLocaleDateString("en-US", { timeZone: "UTC", ...options });
const longDay = day => format(day, { weekday: "long", month: "long", day: "numeric" });
const moments = count => count + (count === 1 ? " moment" : " moments");
const source = data => "data:image/jpeg;base64," + data;
const thisYear = () => state.today.slice(0, 4);
// The same day always gets the same paper.
const number = day => Number(day.slice(5, 7)) * 31 + Number(day.slice(8));
const color = day => "var(" + paper[number(day) % paper.length] + ")";

// A jar with up to 60 folded notes in it, piled from the bottom.
function drawJar(count) {
  const make = (tag, attributes) => {
    const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
    return node;
  };
  const picture = make("svg", { viewBox: "0 0 200 250", class: "memory-jar" });
  picture.append(make("path", { class: "glass", d: "M50 42h100v14c0 12 28 18 28 46v116c0 14-10 24-24 24H46c-14 0-24-10-24-24V102c0-28 28-34 28-46z" }));
  for (let index = 0; index < Math.min(count, 60); index++) {
    const row = Math.floor(index / 6), column = index % 6;
    const x = 44 + column * 22.4 + (row % 2 ? 4 : -4) + (index * 7 % 5) - 2, y = 222 - row * 13.5 - (index * 5 % 4);
    const piece = make("g", { transform: "translate(" + x + " " + y + ") rotate(" + ((index * 37 % 50) - 25) + ")" });
    piece.append(make("rect", { x: -11, y: -7, width: 22, height: 14, rx: 1.5, style: "fill: var(" + paper[index * 3 % 5] + ")" }),
      make("path", { class: "fold", d: "M0-7v14" }));
    picture.append(piece);
  }
  picture.append(make("rect", { class: "lid", x: 42, y: 14, width: 116, height: 28, rx: 7 }), make("path", { class: "shine", d: "M38 112v70" }));
  return picture;
}

const dirty = () => writing !== null && (photo !== undefined || text.value.trim() !== (writing === "today" && state?.moment?.text || ""));

async function loadPhoto(day, picture) {
  picture.hidden = true;
  picture.removeAttribute("src");
  picture.dataset.day = day;
  const { photo: data } = await cmSession.request("memories-photo", { day });
  // Another moment may have been opened by now.
  if (!data || picture.dataset.day !== day) return;
  picture.src = source(data);
  picture.hidden = false;
}

function showPhoto() {
  const kept = photo === undefined && writing === "today" && state.moment?.photo;
  byId("photo").hidden = !photo && !kept;
  byId("photo-add").textContent = photo || kept ? "Change photo" : "Add photo";
  if (photo) {
    delete byId("photo-picture").dataset.day;
    byId("photo-picture").hidden = false;
    byId("photo-picture").src = source(photo);
  } else if (kept) loadPhoto(state.today, byId("photo-picture")).catch(error => { byId("moment-status").textContent = error.message; });
}

function write(which) {
  writing = which;
  photo = undefined;
  byId("moment-status").textContent = "";
  form.hidden = !which;
  byId("saved").hidden = Boolean(which);
  if (which) {
    const changing = which === "today" && state.moment;
    byId("write-heading").textContent = which === "today" ? "Today’s good moment" : "Yesterday’s good moment";
    byId("write-day").textContent = longDay(state[which]);
    text.value = changing ? state.moment.text : "";
    byId("moment-save").textContent = changing ? "Save" : "Put it in the jar";
    byId("moment-delete").hidden = !changing;
    byId("moment-cancel").hidden = which === "today" && !changing;
    showPhoto();
  } else {
    byId("saved-text").textContent = state.moment.text;
    byId("saved-photo").hidden = true;
    if (state.moment.photo) loadPhoto(state.today, byId("saved-photo")).catch(() => {});
  }
  byId("missed").hidden = !state.missed || which === "yesterday";
}

function render() {
  const year = thisYear();
  const now = state.jars.find(item => item.year === year) || { count: 0, open: state.today >= year + "-12-31" };
  byId("now-heading").textContent = year;
  byId("now-jar").replaceChildren(drawJar(now.count));
  byId("now-count").textContent = now.count ? moments(now.count) + " in the jar" : "The jar is empty";
  const left = Math.round((Date.parse(year + "-12-31") - Date.parse(state.today)) / 86400000);
  byId("now-opens").textContent = now.open ? "It’s December 31. Time to look back." :
    "Sealed until December 31, " + (left === 1 ? "tomorrow" : left + " days away");
  byId("now-open").hidden = !now.open || !now.count;
  const past = state.jars.filter(item => item.year !== year);
  document.querySelector(".memories-shelf").hidden = !past.length;
  byId("shelf").replaceChildren(...past.map(item => {
    const row = element("li"), open = element("button");
    open.type = "button";
    open.append(drawJar(item.count), element("strong", item.year), element("small", moments(item.count)));
    if (item.folded) open.append(element("small", item.folded + " still folded"));
    open.onclick = () => openJar(item.year);
    row.append(open);
    return row;
  }));
}

// Runs one request at a time and shows what went wrong.
async function run(action, value, feedback, done) {
  if (busy) return false;
  busy = true;
  workspace.inert = byId("opened").inert = true;
  feedback.textContent = "";
  try {
    done(await cmSession.request("memories-" + action, value));
    return true;
  } catch (error) {
    feedback.textContent = error.message;
    return false;
  } finally {
    workspace.inert = byId("opened").inert = false;
    busy = false;
  }
}

function update(result) {
  state = result;
  render();
  write(state.moment ? null : "today");
}

form.onsubmit = event => {
  event.preventDefault();
  run("save", { day: state[writing], text: text.value, ...(photo !== undefined && { photo }) }, byId("moment-status"), update);
};
byId("moment-delete").onclick = () => {
  if (window.confirm("Take today’s moment out of the jar?")) run("delete", { day: state.today }, byId("moment-status"), update);
};
const leave = () => !dirty() || window.confirm("Leave without saving what you wrote?");
byId("moment-cancel").onclick = () => { if (leave()) write(state.moment ? null : "today"); };
byId("saved-change").onclick = () => { write("today"); text.focus(); };
byId("missed-add").onclick = () => {
  if (!leave()) return;
  write("yesterday");
  text.focus();
};

// Shrinks a photo until it fits. Drawing it again also removes where and when it was taken.
async function readPhoto(file) {
  let bitmap;
  try { bitmap = await createImageBitmap(file); } catch { throw new Error("This photo can’t be opened. Use a JPEG or PNG."); }
  for (const size of [1200, 1000, 800, 600]) {
    const scale = Math.min(1, size / Math.max(bitmap.width, bitmap.height));
    const canvas = element("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    for (const quality of [.8, .65, .5]) {
      const data = canvas.toDataURL("image/jpeg", quality).split(",")[1];
      if (data.length <= 136000) return data;
    }
  }
  throw new Error("This photo is too detailed to save. Try another one.");
}

byId("photo-add").onclick = () => byId("photo-file").click();
byId("photo-file").onchange = async event => {
  const [file] = event.target.files;
  event.target.value = "";
  if (!file) return;
  const kind = writing;
  byId("moment-status").textContent = "Adding the photo…";
  try {
    const data = await readPhoto(file);
    if (writing !== kind) return;
    photo = data;
    byId("moment-status").textContent = "";
    showPhoto();
  } catch (error) { byId("moment-status").textContent = error.message; }
};
byId("photo-remove").onclick = () => {
  photo = writing === "today" && state.moment?.photo ? null : undefined;
  delete byId("photo-picture").dataset.day;
  showPhoto();
};

// An opened jar.
function showJar() {
  const folded = jar.moments.filter(moment => !moment.open);
  byId("opened-heading").textContent = jar.year;
  byId("opened-actions").hidden = !folded.length;
  byId("opened-about").textContent = folded.length ? folded.length + " of " + moments(jar.moments.length) + " still folded"
    : jar.moments.length ? moments(jar.moments.length) + " from " + jar.year : "This jar is empty now.";
  byId("folded").replaceChildren(...folded.map((moment, index) => {
    const row = element("li"), open = element("button");
    open.type = "button";
    open.setAttribute("aria-label", "Unfold moment " + (index + 1));
    open.style.setProperty("--note", color(moment.day));
    open.style.setProperty("--turn", number(moment.day) * 7 % 11 - 5 + "deg");
    open.onclick = () => unfold(moment);
    row.append(open);
    return row;
  }));
  const months = new Map();
  for (const moment of jar.moments.filter(item => item.open)) {
    const month = moment.day.slice(0, 7);
    months.set(month, [...months.get(month) || [], moment]);
  }
  byId("months").replaceChildren(...[...months.values()].flatMap(list => {
    const rows = element("ul");
    rows.append(...list.map(moment => {
      const row = element("li"), open = element("button");
      open.type = "button";
      open.style.setProperty("--note", color(moment.day));
      open.append(element("small", format(moment.day, { weekday: "short", month: "short", day: "numeric" }) + (moment.photo ? " · Photo" : "")), element("span", moment.text));
      open.onclick = () => showNote(moment);
      row.append(open);
      return row;
    }));
    return [element("h3", format(list[0].day, { month: "long" })), rows];
  }));
}

function openJar(year) {
  if (!leave()) return;
  run("year", { year }, status, result => {
    jar = result;
    workspace.hidden = true;
    byId("opened").hidden = false;
    showJar();
    scrollTo(0, 0);
    byId("opened-heading").focus();
  });
}

function showNote(moment) {
  shown = moment;
  byId("note-status").textContent = "";
  note.style.setProperty("--note", color(moment.day));
  byId("note-day").textContent = longDay(moment.day);
  byId("note-text").textContent = moment.text;
  byId("note-next").hidden = !jar.moments.some(item => !item.open);
  byId("note-photo").hidden = true;
  delete byId("note-photo").dataset.day;
  if (moment.photo) loadPhoto(moment.day, byId("note-photo")).catch(error => { if (shown === moment) byId("note-status").textContent = error.message; });
  if (note.open) note.close();
  note.showModal();
}

// The note opens right away. If the reply is lost, it's folded again the next time.
function remember(days) {
  cmSession.request("memories-open", { year: jar.year, days }).then(({ jar: changed }) => {
    state.jars = state.jars.map(item => item.year === changed.year ? changed : item);
    render();
  }).catch(error => { byId(note.open ? "note-status" : "opened-about").textContent = error.message; });
}

function unfold(moment) {
  const first = jar.moments.every(item => !item.open);
  moment.open = true;
  const last = jar.moments.every(item => item.open);
  showJar();
  showNote(moment);
  // The first and the last one get confetti, so a whole year of them doesn't bury the page.
  if (first || last) window.cmConfetti?.rain();
  remember([moment.day]);
}

// A surprise each time, not in order.
function unfoldNext() {
  const folded = jar.moments.filter(moment => !moment.open);
  if (folded.length) unfold(folded[Math.floor(Math.random() * folded.length)]);
}
byId("unfold-next").onclick = byId("note-next").onclick = unfoldNext;
byId("unfold-all").onclick = () => {
  const days = jar.moments.filter(moment => !moment.open).map(moment => moment.day);
  for (const moment of jar.moments) moment.open = true;
  showJar();
  window.cmConfetti?.rain();
  remember(days);
};
byId("note-close").onclick = () => note.close();
byId("note-delete").onclick = () => {
  const { day } = shown;
  if (!window.confirm("Delete this moment for good?")) return;
  run("delete", { day }, byId("note-status"), result => {
    update(result);
    jar.moments = jar.moments.filter(moment => moment.day !== day);
    note.close();
    showJar();
  });
};
byId("now-open").onclick = () => openJar(thisYear());
byId("opened-back").onclick = () => {
  byId("opened").hidden = true;
  workspace.hidden = false;
  scrollTo(0, 0);
};

addEventListener("beforeunload", event => { if (state && dirty()) event.preventDefault(); });
byId("sign-in").onclick = () => cmSession.start().catch(error => { status.textContent = error.message; });
byId("sign-out").onclick = async () => {
  try { await cmSession.request("signout"); }
  finally { cmSession.clear(); location.reload(); }
};
cmSession.load().then(async session => {
  if (!session) { byId("sign-in").hidden = false; return; }
  byId("sign-out").hidden = false;
  // Coming back tries again after a failed load, and starts a new day after midnight.
  document.addEventListener("visibilitychange", () => {
    if (document.hidden || note.open || !byId("opened").hidden || state && (dirty() || writing === "yesterday")) return;
    run("list", undefined, status, update).then(done => { if (done) workspace.hidden = false; });
  });
  if (!await run("list", undefined, status, update)) return;
  workspace.hidden = false;
  if (wantedYear && state.jars.some(item => item.year === wantedYear && item.open)) openJar(wantedYear);
}).catch(error => {
  status.textContent = error.message;
  byId("sign-in").hidden = false;
});
