"use strict";

const byId = id => document.getElementById(id);
const status = byId("status");
const workspace = byId("workspace");
const setup = byId("setup");
const editor = byId("editor");
const editorForm = byId("editor-form");
const soundKey = "cm-apps.focus-sound";
const pageTitle = document.title;
const SHOWN = 10;
let state, editing, busy = false, clockOffset = 0, shown = SHOWN, retryAt = 0;

function element(tag, text) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}

function duration(minutes) {
  const hours = Math.floor(minutes / 60);
  if (!hours) return minutes + " min";
  return hours + " h" + (minutes % 60 ? " " + minutes % 60 + " min" : "");
}

const shiftDay = (day, count) => new Date(Date.parse(day) + count * 86400000).toISOString().slice(0, 10);
const formatDay = (day, options) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...options }).format(new Date(day));
const dayName = day => day === state.today ? "Today" : day === shiftDay(state.today, -1) ? "Yesterday"
  : formatDay(day, { weekday: "short", month: "short", day: "numeric" });
const timeOfDay = time => new Intl.DateTimeFormat("en-US", { timeZone: "America/Denver", hour: "numeric", minute: "2-digit" }).format(time);
const serverNow = () => Date.now() + clockOffset;
const elapsed = timer => (timer.pausedAt || serverNow()) - timer.start - timer.paused;
const targetOf = key => state.targets.find(target => target.key === key);
const choiceOf = target => !target?.id ? "other" : target.kind + ":" + target.id;

// Classes and tasks, plus anything else the person types a name for.
function fillTargets(select, chosen, extra) {
  const named = state.targets.filter(target => target.kind === "other" && target.id);
  const groups = [["class", "Classes"], ["task", "Checklist tasks"], ["other", "Used before"]].map(([kind, label]) => {
    const group = element("optgroup");
    group.label = label;
    const items = [...state.sources, ...named].filter(source => source.kind === kind);
    // A finished task keeps its name on the sessions that used it.
    if (extra?.kind === kind && !items.some(item => item.id === extra.id)) items.push(extra);
    group.append(...items.map(item => new Option(item.title, kind + ":" + item.id)));
    return group;
  }).filter(group => group.children.length);
  select.replaceChildren(...groups, new Option("Something else", "other"));
  select.value = chosen;
  if (!select.value) select.value = groups.length ? select.options[0].value : "other";
}

function readTarget(form) {
  const { value } = form.elements.target;
  if (value === "other") {
    const title = form.elements.title.value.trim();
    return title && title !== "Other" ? { kind: "other", title } : null;
  }
  const at = value.indexOf(":");
  const target = { kind: value.slice(0, at), id: value.slice(at + 1) };
  if (target.kind === "other") target.title = state.targets.find(item => item.kind === "other" && item.id === target.id).title;
  return target;
}

function showSetup() {
  byId("setup-other").hidden = setup.elements.target.value !== "other";
  const custom = setup.elements.duration.value === "custom";
  byId("setup-custom").hidden = !custom;
  setup.elements.minutes.disabled = !custom;
}

function render() {
  const { timer, days, today, goal } = state;
  setup.hidden = Boolean(timer);
  byId("running").hidden = !timer;
  if (timer) {
    byId("running-target").textContent = timer.rest ? "Break" : targetOf(timer.target)?.title || "Other";
    byId("pause").textContent = timer.pausedAt ? "Resume" : "Pause";
    byId("finish").textContent = timer.rest ? "End break" : "Finish now";
    byId("cancel").hidden = Boolean(timer.rest);
  } else {
    fillTargets(setup.elements.target, setup.elements.target.value || preferred());
    showSetup();
  }

  const total = days[today] || 0;
  byId("today-total").textContent = duration(total);
  byId("today-goal").textContent = total >= goal ? "Goal of " + duration(goal) + " met" : "of " + duration(goal);
  byId("goal-progress").max = goal;
  byId("goal-progress").value = Math.min(total, goal);
  byId("goal").elements.goal.value = goal;

  const week = Array.from({ length: 7 }, (_, index) => shiftDay(today, index - 6));
  const top = Math.max(1, ...week.map(day => days[day] || 0));
  byId("week").replaceChildren(...week.map(day => {
    const minutes = days[day] || 0;
    const row = element("li");
    const bar = element("div");
    bar.className = "focus-bar";
    if (minutes) {
      const fill = element("i");
      fill.style.height = minutes / top * 80 + "%";
      const label = Math.floor(minutes / 60) + ":" + String(minutes % 60).padStart(2, "0");
      bar.append(element("span", minutes < 60 ? minutes + "m" : label), fill);
    }
    bar.setAttribute("aria-hidden", "true");
    const name = element("span", formatDay(day, { weekday: "short" }));
    name.setAttribute("aria-hidden", "true");
    row.title = formatDay(day, { weekday: "long", month: "long", day: "numeric" }) + ": " + duration(minutes);
    row.setAttribute("aria-label", row.title);
    if (day === today) row.setAttribute("aria-current", "date");
    row.append(bar, name);
    return row;
  }));
  const weekTotal = week.reduce((sum, day) => sum + (days[day] || 0), 0);
  byId("week-total").textContent = weekTotal ? duration(weekTotal) + " in the last 7 days" : "No time logged in the last 7 days.";

  const recent = key => state.sessions.filter(session => session.target === key && session.day >= week[0])
    .reduce((sum, session) => sum + session.minutes, 0);
  const totals = state.targets.filter(target => target.minutes).sort((first, second) => second.minutes - first.minutes);
  byId("totals").replaceChildren(...totals.map(target => {
    const row = element("li");
    row.append(element("strong", target.title), element("strong", duration(target.minutes)),
      element("small", { class: "Class", task: "Checklist task", other: "" }[target.kind]),
      element("small", recent(target.key) ? duration(recent(target.key)) + " in 7 days" : ""));
    return row;
  }));
  if (!totals.length) byId("totals").append(empty("Your totals show here after your first session."));

  byId("sessions").replaceChildren(...state.sessions.slice(0, shown).map(session => {
    const row = element("li");
    const about = element("div");
    const title = targetOf(session.target)?.title || "Other";
    about.append(element("strong", title),
      element("small", dayName(session.day) + (session.start ? " at " + timeOfDay(session.start) : ", added by hand")));
    const edit = element("button", "Edit");
    edit.type = "button";
    edit.setAttribute("aria-label", "Edit " + title + ", " + duration(session.minutes));
    edit.onclick = () => openEditor(session);
    row.append(about, element("span", duration(session.minutes)), edit);
    return row;
  }));
  if (!state.sessions.length) byId("sessions").append(empty("No sessions yet. Start the timer, or add time you already spent."));
  byId("more").hidden = state.sessions.length <= shown;
  tick();
}

const goalMet = () => (state.days[state.today] || 0) >= state.goal;

function empty(text) {
  const row = element("li", text);
  row.className = "focus-empty";
  return row;
}

// Links from other apps can choose a class or task, such as ?class=ID or ?task=ID.
function preferred() {
  const params = new URLSearchParams(location.search);
  for (const kind of ["class", "task"]) if (params.get(kind)) return kind + ":" + params.get(kind);
  return choiceOf(targetOf(state.sessions[0]?.target));
}

function announce({ minutes, title, rest, complete }) {
  byId("ended").textContent = rest ? "Your break is over."
    : minutes ? duration(minutes) + " logged" + (title && title !== "Other" ? " for " + title : "") + "."
    : "That was under a minute, so it wasn’t logged.";
  byId("after").hidden = !minutes || Boolean(rest);
  if (complete) chime();
}

function clearEnded() {
  byId("ended").textContent = "";
  byId("after").hidden = true;
}

async function save(action, value, { after, feedback = status } = {}) {
  if (busy) return;
  busy = true;
  workspace.inert = editorForm.inert = true;
  feedback.textContent = "";
  try {
    const result = await cmSession.request("focus-" + action, value);
    const { ended, now, ...rest } = result;
    const met = !state || goalMet();
    state = rest;
    // Finishing a session, or reaching the daily goal. Changing the goal itself doesn't count.
    if (ended?.complete && !ended.rest || action !== "goal" && !met && goalMet()) window.cmConfetti?.rain();
    clockOffset = now - Date.now();
    retryAt = 0;
    after?.();
    if (ended) announce(ended);
    else if (state.timer) clearEnded();
    render();
  } catch (error) {
    feedback.textContent = error.message;
    retryAt = Date.now() + 15000;
  } finally {
    workspace.inert = editorForm.inert = false;
    busy = false;
  }
}

function tick() {
  const timer = state?.timer;
  if (!timer) {
    document.title = pageTitle;
    return;
  }
  const length = timer.minutes * 60000;
  const left = Math.max(0, length - elapsed(timer));
  const seconds = Math.ceil(left / 1000);
  const hours = Math.floor(seconds / 3600);
  const text = (hours ? hours + ":" + String(Math.floor(seconds % 3600 / 60)).padStart(2, "0") : Math.floor(seconds / 60)) +
    ":" + String(seconds % 60).padStart(2, "0");
  byId("clock").textContent = text;
  byId("clock").classList.toggle("long", hours > 0);
  byId("ring").style.strokeDashoffset = 100 - left / length * 100;
  document.title = (timer.pausedAt ? "Paused" : text) + " | " + (timer.rest ? "Break" : "Focus");
  // The server logs the finished session. If it can't be reached, this tries again shortly.
  if (!left && !timer.pausedAt && !busy && Date.now() >= retryAt) save("list");
}

let audio;
// Browsers only allow sound after a click, so this gets it ready then.
function prepareSound() {
  if (!byId("sound").checked) return;
  try {
    audio ||= new AudioContext();
    audio.resume().catch(() => {});
  } catch { /* The page still shows that time is up. */ }
}

function chime() {
  if (!audio || !byId("sound").checked) return;
  [660, 880, 660, 880].forEach((pitch, index) => {
    const start = audio.currentTime + index * .35;
    const tone = audio.createOscillator();
    const volume = audio.createGain();
    tone.frequency.value = pitch;
    volume.gain.setValueAtTime(.25, start);
    volume.gain.exponentialRampToValueAtTime(.001, start + .33);
    tone.connect(volume).connect(audio.destination);
    tone.start(start);
    tone.stop(start + .34);
  });
}

function start(value) {
  prepareSound();
  save("start", { id: crypto.randomUUID(), ...value });
}

setup.onsubmit = event => {
  event.preventDefault();
  const length = setup.elements.duration.value;
  start({ target: readTarget(setup), minutes: length === "custom" ? setup.elements.minutes.valueAsNumber : Number(length) });
};
setup.addEventListener("change", showSetup);
byId("take-break").onclick = () => start({ rest: true, minutes: Number(cmLayout.setting("rest")) });
byId("skip-break").onclick = clearEnded;
byId("pause").onclick = () => {
  prepareSound();
  save(state.timer.pausedAt ? "resume" : "pause", { id: state.timer.id });
};
byId("finish").onclick = () => save("finish", { id: state.timer.id });
byId("cancel").onclick = () => {
  if (window.confirm("Discard this session without logging it?")) save("cancel", { id: state.timer.id });
};
byId("goal").onsubmit = event => {
  event.preventDefault();
  save("goal", { goal: byId("goal").elements.goal.valueAsNumber }, { after: () => { status.textContent = "Daily goal saved."; } });
};
byId("more").onclick = () => {
  shown += SHOWN;
  render();
};

function showEditorName() {
  byId("editor-other").hidden = editorForm.elements.target.value !== "other";
}

function openEditor(session) {
  editing = session?.id;
  const target = session && targetOf(session.target);
  editorForm.reset();
  byId("editor-status").textContent = "";
  byId("editor-heading").textContent = session ? "Edit session" : "Add time";
  byId("editor-delete").hidden = !session;
  byId("editor-day").hidden = editorForm.elements.day.disabled = Boolean(session);
  fillTargets(editorForm.elements.target, session ? choiceOf(target) : preferred(), target);
  editorForm.elements.day.value = editorForm.elements.day.max = state.today;
  editorForm.elements.day.min = shiftDay(state.today, -59);
  editorForm.elements.minutes.value = session?.minutes ?? "";
  showEditorName();
  editor.showModal();
}

byId("add").onclick = () => openEditor();
editorForm.elements.target.onchange = showEditorName;
editorForm.onsubmit = event => {
  event.preventDefault();
  const value = { id: editing || crypto.randomUUID(), target: readTarget(editorForm), minutes: editorForm.elements.minutes.valueAsNumber };
  if (!editing) value.day = editorForm.elements.day.value;
  save(editing ? "edit" : "add", value, { after: () => editor.close(), feedback: byId("editor-status") });
};
byId("editor-cancel").onclick = () => editor.close();
byId("editor-delete").onclick = () => {
  if (window.confirm("Delete this session?")) save("delete", { id: editing }, { after: () => editor.close(), feedback: byId("editor-status") });
};
editor.addEventListener("cancel", event => { if (busy) event.preventDefault(); });

byId("sound").checked = localStorage.getItem(soundKey) !== "off";
byId("sound").onchange = event => {
  localStorage.setItem(soundKey, event.target.checked ? "on" : "off");
  prepareSound();
};
cmLayout.follow("minutes", value => {
  setup.elements.duration.value = value;
  showSetup();
}, { opening: true });
cmLayout.follow("rest", value => { byId("take-break").textContent = "Take a " + value + "-minute break"; });

byId("sign-in").onclick = () => cmSession.start().catch(error => { status.textContent = error.message; });
byId("sign-out").onclick = async () => {
  try { await cmSession.request("signout"); }
  finally { cmSession.clear(); location.reload(); }
};
cmSession.load().then(async session => {
  if (!session) { byId("sign-in").hidden = false; return; }
  byId("sign-out").hidden = false;
  await save("list");
  if (!state) return;
  workspace.hidden = false;
  setInterval(tick, 500);
  // Another device may have started or stopped the timer.
  document.addEventListener("visibilitychange", () => { if (!document.hidden && !editor.open) save("list"); });
}).catch(error => {
  status.textContent = error.message;
  byId("sign-in").hidden = false;
});
