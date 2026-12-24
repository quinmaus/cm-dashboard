"use strict";

const byId = id => document.getElementById(id);
const status = byId("status");
const workspace = byId("workspace");
const goals = byId("goals");
const claimDialog = byId("claim-dialog");
const importDialog = byId("import-dialog");
const importStatus = byId("import-status");
const importSubmit = byId("import-submit");
let importSlots = 0;
const periods = { daily: "Daily", weekly: "Weekly", monthly: "Monthly" };
let state, claimId, busy = false, clockOffset = 0, loadedDay;

function element(tag, text) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}

function action(label, handler) {
  const button = element("button", label);
  button.type = "button";
  button.onclick = handler;
  return button;
}

function render() {
  const scores = byId("scores");
  const store = byId("store");
  const active = byId("active");
  scores.replaceChildren();
  store.replaceChildren();
  active.replaceChildren();
  for (const [key, label] of Object.entries(periods)) {
    const goal = state.goals[key];
    const points = state.scores[key].points;
    const tile = element("div");
    tile.className = "goal";
    const progress = element("progress");
    progress.max = goal;
    progress.value = Math.min(points, goal);
    progress.setAttribute("aria-label", label + " progress");
    tile.append(element("strong", label), element("span", points + " / " + goal + " points"), progress);
    scores.append(tile);
    goals.elements[key].value = goal;
  }
  for (const task of state.tasks) {
    const row = element("li");
    const actions = element("div");
    actions.className = "task-actions";
    row.append(element("strong", task.title), element("small", task.points + " points"));
    if (task.claim) {
      const timer = element("span");
      timer.dataset.until = task.claim.until;
      row.append(timer);
      actions.append(action("Complete", () => save("complete", { id: task.id, claimId: task.claim.id })),
        action("Return to store", () => save("return", { id: task.id, claimId: task.claim.id })));
      active.append(row);
    } else {
      actions.append(action("Claim", () => {
        claimId = task.id;
        byId("claim").reset();
        const minutes = cmLayout.setting("minutes");
        byId("claim").elements.minutes.value = minutes === "none" ? "" : minutes;
        byId("claim-title").textContent = task.title;
        claimDialog.showModal();
      }), action("Remove", () => {
        if (window.confirm("Remove this task from your store?")) save("remove", { id: task.id });
      }));
      store.append(row);
    }
    row.append(actions);
  }
  if (!store.children.length) store.append(element("li", "No tasks available. Add one to get started."));
  if (!active.children.length) active.append(element("li", "No claimed tasks."));
  updateTimers();
}

const mountainDay = date => new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Denver", year: "numeric", month: "2-digit", day: "2-digit"
}).format(date);

async function save(action, value, after, feedback = status) {
  if (busy) return;
  busy = true;
  workspace.inert = claimDialog.inert = importDialog.inert = true;
  feedback.textContent = "";
  try {
    state = await cmSession.request("motivation-" + action, value);
    clockOffset = state.now - Date.now();
    loadedDay = mountainDay(new Date(state.now));
    after?.();
    render();
  } catch (error) {
    feedback.textContent = error.message;
  } finally {
    workspace.inert = claimDialog.inert = importDialog.inert = false;
    busy = false;
  }
}

const selectedImports = () => [...byId("import-tasks").querySelectorAll("input[type=checkbox]:checked")];
byId("import-checklist").onclick = async () => {
  const list = byId("import-tasks");
  list.replaceChildren();
  importSubmit.disabled = true;
  importStatus.textContent = "Loading Checklist tasks…";
  importDialog.showModal();
  try {
    const { tasks, slots } = await cmSession.request("motivation-checklist");
    importSlots = slots;
    for (const task of tasks) {
      const row = element("div");
      row.className = "import-task";
      const pick = element("input");
      pick.type = "checkbox";
      pick.value = task.id;
      pick.disabled = slots <= 0;
      const name = element("label");
      name.append(pick, task.title);
      const points = element("input");
      points.type = "number";
      points.min = 1;
      points.max = 10000;
      points.required = true;
      points.value = 5;
      points.disabled = true;
      points.setAttribute("aria-label", "Points for " + task.title);
      const award = element("label", "Points");
      award.append(points);
      pick.onchange = () => {
        points.disabled = !pick.checked;
        const count = selectedImports().length;
        importSubmit.disabled = !count || count > importSlots;
        importStatus.textContent = count > importSlots ? "Choose up to " + importSlots + " tasks." : "";
      };
      row.append(name, award);
      list.append(row);
    }
    importStatus.textContent = slots <= 0 ? "Your task store is full." :
      tasks.length ? "" : "No unfinished Checklist tasks are available to add.";
  } catch (error) {
    importStatus.textContent = error.message;
  }
};
byId("import-form").onsubmit = event => {
  event.preventDefault();
  const entries = selectedImports().map(pick => ({
    id: pick.value, points: pick.closest(".import-task").querySelector('input[type="number"]').valueAsNumber
  }));
  if (!entries.length || entries.length > importSlots) return;
  save("import", { entries }, () => {
    importDialog.close();
    status.textContent = entries.length === 1 ? "Added 1 task from Checklist." : "Added " + entries.length + " tasks from Checklist.";
  }, importStatus);
};
byId("import-cancel").onclick = () => importDialog.close();
importDialog.addEventListener("cancel", event => { if (busy) event.preventDefault(); });

function updateTimers() {
  const now = Date.now() + clockOffset;
  let expired = false;
  for (const timer of workspace.querySelectorAll("[data-until]")) {
    const seconds = Math.max(0, Math.ceil((Number(timer.dataset.until) - now) / 1000));
    expired ||= seconds === 0;
    timer.textContent = Math.floor(seconds / 60) + "m " + String(seconds % 60).padStart(2, "0") + "s left";
  }
  if (!busy && (expired || mountainDay(new Date(now)) !== loadedDay)) save("list");
}

byId("create").onsubmit = event => {
  event.preventDefault();
  const form = event.currentTarget;
  save("create", { id: crypto.randomUUID(), title: form.elements.title.value, points: form.elements.points.valueAsNumber }, () => form.reset());
};
goals.onsubmit = event => {
  event.preventDefault();
  save("goals", Object.fromEntries(Object.keys(periods).map(key => [key, goals.elements[key].valueAsNumber])));
};
byId("claim").onsubmit = event => {
  event.preventDefault();
  save("claim", { id: claimId, minutes: event.currentTarget.elements.minutes.valueAsNumber }, () => claimDialog.close());
};
byId("cancel").onclick = () => claimDialog.close();
byId("sign-in").onclick = () => cmSession.start().catch(error => { status.textContent = error.message; });
byId("sign-out").onclick = async () => {
  try { await cmSession.request("signout"); }
  finally { cmSession.clear(); location.reload(); }
};
cmSession.load().then(async session => {
  if (!session) { byId("sign-in").hidden = false; return; }
  byId("identity").textContent = session.email;
  byId("sign-out").hidden = false;
  await save("list");
  if (!state) return;
  workspace.hidden = false;
  setInterval(updateTimers, 1000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) save("list"); });
}).catch(error => {
  status.textContent = error.message;
  byId("sign-in").hidden = false;
});
