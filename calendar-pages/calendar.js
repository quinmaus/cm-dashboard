"use strict";

const byId = id => document.getElementById(id);
const { date, iso, today, shift, week, format, short, overlaps, summary } = cmCalendar;
const form = byId("event-form");
const fields = form.elements;
const editor = byId("editor");
const status = byId("status");
const invitationId = () => new URLSearchParams(location.search).get("invite");
const inviteForm = byId("invite-form");
let inviteRequest = 0;
let selected = today();
let events = [];
let requestNumber = 0;
let wholePeriod = false;
let ready = false;
let editing;
let saving = false;
let tasks = [];
let money = [];
let planning = [];
let school = [];

function monthShift(day, count) {
  const first = date(day.slice(0, 7) + "-01");
  first.setUTCMonth(first.getUTCMonth() + count);
  return iso(first);
}

function range() {
  if (byId("view").value === "week") {
    const from = week(selected);
    return { from, to: shift(from, 6) };
  }
  const from = week(monthShift(selected, 0));
  const last = shift(monthShift(selected, 1), -1);
  return { from, to: shift(week(last), 6) };
}

function render() {
  const { from, to } = range();
  const monthView = byId("view").value === "month";
  const currentDay = today();
  byId("period").textContent = monthView
    ? format(selected, { month: "long", year: "numeric" })
    : short(from) + " – " + format(to, { month: "short", day: "numeric", year: "numeric" });
  const grid = byId("days");
  const focusedDay = grid.contains(document.activeElement) && document.activeElement.dataset.day;
  grid.replaceChildren();
  for (let day = from; day <= to; day = shift(day, 1)) {
    const targetDay = day;
    const count = events.filter(event => overlaps(event, day)).length +
      tasks.filter(task => task.due === day).length +
      [...money, ...planning, ...school].filter(entry => entry.day === day).length;
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.day = day;
    button.setAttribute("aria-label", format(day, { dateStyle: "full" }) + ", " + count + (count === 1 ? " item" : " items"));
    button.setAttribute("aria-pressed", String(day === selected));
    if (day === currentDay) button.setAttribute("aria-current", "date");
    if (monthView && day.slice(0, 7) !== selected.slice(0, 7)) button.classList.add("outside");
    const dayNumber = document.createElement("span");
    dayNumber.textContent = Number(day.slice(8));
    button.append(dayNumber);
    if (count) {
      const badge = document.createElement("span");
      badge.className = "count";
      badge.setAttribute("aria-hidden", "true");
      badge.textContent = count;
      button.append(badge);
    }
    button.addEventListener("click", () => {
      const moved = monthView && targetDay.slice(0, 7) !== selected.slice(0, 7);
      selected = targetDay;
      wholePeriod = false;
      if (moved) refresh();
      else render();
      grid.querySelector('[data-day="' + targetDay + '"]')?.focus();
    });
    grid.append(button);
  }
  if (focusedDay) grid.querySelector('[data-day="' + focusedDay + '"]')?.focus();
  byId("agenda-heading").textContent = wholePeriod ? "Period agenda" :
    format(selected, { weekday: "long", month: "long", day: "numeric" });
  byId("range-toggle").setAttribute("aria-pressed", String(wholePeriod));
  byId("range-toggle").textContent = wholePeriod ? "Show selected day" : "Show whole period";
  const agenda = byId("events");
  agenda.replaceChildren();
  const visible = events.filter(event => {
    if (!wholePeriod) return overlaps(event, selected);
    if (!monthView) return true;
    const first = monthShift(selected, 0);
    const last = shift(monthShift(selected, 1), -1);
    return event.start.slice(0, 10) <= last && (event.end.slice(0, 10) > first || overlaps(event, first));
  });
  for (const event of visible) {
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "event";
    const title = document.createElement("strong");
    title.textContent = event.title;
    const timing = document.createElement("span");
    timing.textContent = summary(event);
    button.append(title, timing);
    if (event.location) {
      const location = document.createElement("span");
      location.textContent = event.location;
      button.append(location);
    }
    button.addEventListener("click", () => openEditor(event));
    item.append(button);
    agenda.append(item);
  }
  for (const task of tasks) {
    if (!wholePeriod && task.due !== selected) continue;
    if (wholePeriod && monthView && task.due.slice(0, 7) !== selected.slice(0, 7)) continue;
    const item = document.createElement("li");
    const anchor = document.createElement("a");
    anchor.href = "https://checklist.charlesmaus.com/?" + new URLSearchParams({ task: task.id });
    anchor.textContent = (task.done ? "Completed task · " : "Task · ") + task.title + " · " + short(task.due);
    item.append(anchor);
    agenda.append(item);
  }
  for (const entry of [...money, ...planning]) {
    if (!wholePeriod && entry.day !== selected) continue;
    if (wholePeriod && monthView && entry.day.slice(0, 7) !== selected.slice(0, 7)) continue;
    const item = document.createElement("li");
    const anchor = document.createElement("a");
    anchor.href = entry.kind
      ? "https://login.charlesmaus.com/?" + new URLSearchParams({ planning: entry.id }) + "#planning"
      : "https://login.charlesmaus.com/#money";
    const label = entry.kind === "routine" ? "Routine · " : entry.kind === "reminder" ? "Reminder · " : "";
    anchor.textContent = label + entry.title + " · " + short(entry.day);
    item.append(anchor);
    agenda.append(item);
  }
  for (const work of school) {
    if (!wholePeriod && work.day !== selected) continue;
    if (wholePeriod && monthView && work.day.slice(0, 7) !== selected.slice(0, 7)) continue;
    const item = document.createElement("li");
    const anchor = document.createElement("a");
    anchor.href = "https://school.charlesmaus.com/?" + new URLSearchParams({ class: work.classId, work: work.id });
    anchor.textContent = (work.done ? "Finished · " : "") + work.className + " · " + work.title + " · " + short(work.day);
    item.append(anchor);
    agenda.append(item);
  }
  byId("agenda-empty").hidden = !ready || agenda.children.length > 0;
  byId("agenda-empty").textContent = wholePeriod ? "Nothing scheduled in this period." : "Nothing scheduled on this day.";
}

async function refresh() {
  const request = ++requestNumber;
  ready = false;
  events = [];
  tasks = [];
  money = [];
  planning = [];
  school = [];
  byId("retry").hidden = true;
  status.textContent = "Loading events…";
  render();
  try {
    const response = await cmSession.request("calendar-list", range());
    if (request !== requestNumber) return;
    events = response.events;
    tasks = response.tasks || [];
    money = response.money || [];
    planning = response.planning || [];
    school = response.school || [];
    ready = true;
    status.textContent = response.school === null ? "School work can’t be shown right now." : "";
    render();
  } catch (error) {
    if (request !== requestNumber) return;
    status.textContent = error.message === "Sign in again." ? "Session expired. Sign out and sign in again." : error.message;
    byId("retry").hidden = false;
  }
}

function step(count) {
  selected = byId("view").value === "week" ? shift(selected, count * 7) : monthShift(selected, count);
  refresh();
}

function toggleTimes() {
  for (const input of [fields.startTime, fields.endTime]) {
    input.disabled = fields.allDay.checked;
    input.parentElement.hidden = fields.allDay.checked;
  }
}

function openEditor(event) {
  editing = event || { id: crypto.randomUUID(), revision: null };
  form.reset();
  fields.title.value = event?.title ?? "";
  fields.allDay.checked = event?.allDay ?? false;
  fields.startDate.value = event?.start.slice(0, 10) ?? selected;
  fields.endDate.value = event?.end.slice(0, 10) ?? selected;
  fields.startTime.value = event && !event.allDay ? event.start.slice(11) : "09:00";
  const length = Number(cmLayout.setting("length"));
  fields.endTime.value = event && !event.allDay ? event.end.slice(11) :
    String(9 + Math.floor(length / 60)).padStart(2, "0") + ":" + String(length % 60).padStart(2, "0");
  fields.location.value = event?.location ?? "";
  fields.notes.value = event?.notes ?? "";
  const readOnly = Boolean(event?.readOnly);
  byId("editor-heading").textContent = readOnly ? "Event invitation" : event ? "Edit event" : "New event";
  byId("editor-status").textContent = readOnly ? "Organized by " + event.invitedBy : "";
  byId("delete").hidden = !event;
  byId("delete").textContent = readOnly ? "Remove from my calendar" : "Delete";
  byId("save").hidden = readOnly;
  byId("cancel").textContent = readOnly ? "Close" : "Cancel";
  const source = byId("event-source");
  const notes = byId("event-notes-link");
  notes.hidden = !event || readOnly;
  if (event) notes.href = "https://login.charlesmaus.com/?" + new URLSearchParams({ forEvent: event.id }) + "#planning";
  source.hidden = !event?.pollId;
  source.href = event?.pollId ? "https://schedule.charlesmaus.com/?" + new URLSearchParams({ poll: event.pollId }) : "#";
  toggleTimes();
  for (const input of [fields.title, fields.allDay, fields.startDate, fields.endDate, fields.location, fields.notes]) {
    input.disabled = readOnly;
  }
  if (readOnly) fields.startTime.disabled = fields.endTime.disabled = true;
  byId("event-invitations").hidden = !event || readOnly;
  byId("invite-links").replaceChildren();
  byId("invite-status").textContent = "";
  inviteForm.reset();
  inviteRequest++;
  if (event && !readOnly) loadEventInvites();
  if (!editor.open) editor.showModal();
  (readOnly ? byId("cancel") : fields.title).focus();
}

function inviteButton(text, handler) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = text;
  button.onclick = handler;
  return button;
}

async function loadEventInvites(action = "calendar-invite-list", values = {}) {
  const request = ++inviteRequest;
  const feedback = byId("invite-status");
  feedback.textContent = "Loading invitations…";
  try {
    const { invites } = await cmSession.request(action, { eventId: editing.id, ...values });
    if (request !== inviteRequest) return;
    const list = byId("invite-links");
    list.replaceChildren();
    for (const invite of invites) {
      const row = document.createElement("li");
      if (invite.response) {
        row.append(invite.email + (invite.response === "removed" ? " · Removed from their calendar " : " · Declined "),
          inviteButton("Clear response", () => loadEventInvites("calendar-invite-remove", { id: invite.id })));
        list.append(row);
        continue;
      }
      const url = new URL("/", location.origin);
      url.searchParams.set("invite", invite.id);
      const link = document.createElement("a");
      link.href = url.href;
      link.textContent = "Invitation link";
      link.setAttribute("aria-label", "Invitation link for " + invite.email);
      row.append(invite.email + (invite.accepted ? " · Accepted " : " · Pending "), link,
        inviteButton("Copy link", async () => {
          try { await navigator.clipboard.writeText(link.href); feedback.textContent = "Invitation link copied."; }
          catch { feedback.textContent = "Copy the address from the invitation link."; }
        }),
        inviteButton("Remove", () => loadEventInvites("calendar-invite-remove", { id: invite.id })));
      list.append(row);
    }
    feedback.textContent = invites.length ? "" : "No invitations yet.";
    if (action === "calendar-invite-add") inviteForm.reset();
  } catch (error) {
    if (request === inviteRequest) feedback.textContent = error.message;
  }
}

inviteForm.onsubmit = async event => {
  event.preventDefault();
  const button = event.submitter;
  button.disabled = true;
  try { await loadEventInvites("calendar-invite-add", { email: inviteForm.elements.email.value }); }
  finally { button.disabled = false; }
};

function calendarNoticePanel(panelId, listId, heading) {
  let panel = byId(panelId);
  if (!panel) {
    panel = document.createElement("section");
    panel.id = panelId;
    panel.className = "card";
    panel.hidden = true;
    const title = document.createElement("h2");
    title.id = panelId + "-heading";
    title.textContent = heading;
    panel.setAttribute("aria-labelledby", title.id);
    panel.append(title);
    byId("calendar").before(panel);
  }
  let list = byId(listId);
  if (!list) {
    list = document.createElement("ul");
    list.id = listId;
    list.setAttribute("aria-live", "polite");
    panel.append(list);
  }
  return { panel, list };
}

async function refreshInvitations() {
  const { invites, notices = [], updates = [] } = await cmSession.request("calendar-invite-inbox");
  const { panel, list } = calendarNoticePanel("calendar-invitations", "invitation-inbox", "Event invitations");
  list.replaceChildren();
  for (const invite of invites) {
    const row = document.createElement("li");
    const accept = inviteButton("Accept", async () => {
      accept.disabled = decline.disabled = true;
      try { await acceptInvitation(invite.id); }
      catch (error) { status.textContent = error.message; }
      finally { accept.disabled = decline.disabled = false; }
    });
    const decline = inviteButton("Decline", async () => {
      accept.disabled = decline.disabled = true;
      try {
        await cmSession.request("calendar-invite-decline", { id: invite.id });
        await refreshInvitations();
        status.textContent = "Invitation declined.";
      } catch (error) { status.textContent = error.message; }
      finally { accept.disabled = decline.disabled = false; }
    });
    accept.setAttribute("aria-label", "Accept invitation to " + invite.event.title);
    decline.setAttribute("aria-label", "Decline invitation to " + invite.event.title);
    row.append(invite.event.title + " · " + summary(invite.event) + " · From " + invite.organizer + " ", accept, decline);
    list.append(row);
  }
  panel.hidden = !invites.length;
  const { panel: responsePanel, list: responses } =
    calendarNoticePanel("calendar-responses", "response-notices", "Guest responses");
  responses.replaceChildren();
  for (const notice of notices) {
    const row = document.createElement("li");
    const dismiss = inviteButton("Dismiss", async () => {
      dismiss.disabled = true;
      try {
        await cmSession.request("calendar-invite-dismiss", { id: notice.id });
        await refreshInvitations();
      } catch (error) { status.textContent = error.message; }
      finally { dismiss.disabled = false; }
    });
    row.append(notice.email + (notice.response === "removed"
      ? " removed “" + notice.title + "” from their calendar. "
      : " declined “" + notice.title + "”. "), dismiss);
    responses.append(row);
  }
  responsePanel.hidden = !notices.length;
  const { panel: updatePanel, list: updateList } =
    calendarNoticePanel("calendar-updates", "event-update-notices", "Event updates");
  updateList.replaceChildren();
  for (const update of updates) {
    const row = document.createElement("li");
    const dismiss = inviteButton("Dismiss", async () => {
      dismiss.disabled = true;
      try {
        const { id, revision, deleted } = update;
        await cmSession.request("calendar-invite-dismiss-update", { id, revision, deleted });
        await refreshInvitations();
      } catch (error) { status.textContent = error.message; }
      finally { dismiss.disabled = false; }
    });
    const details = update.event ? " · " + summary(update.event) : "";
    row.append(update.organizer + (update.deleted ? " deleted “" : " updated “") + update.title + "”" + details + " ", dismiss);
    updateList.append(row);
  }
  updatePanel.hidden = !updates.length;
}

async function acceptInvitation(id) {
  const { event } = await cmSession.request("calendar-invite-accept", { id });
  if (invitationId() === id) history.replaceState(null, "", "/?" + new URLSearchParams({ event: event.id }));
  selected = event.start.slice(0, 10);
  wholePeriod = false;
  await Promise.all([refresh(), refreshInvitations()]);
  status.textContent = "Added to your calendar.";
}

async function mutate(action, value, nextDay) {
  saving = true;
  for (const id of ["save", "delete", "cancel"]) byId(id).disabled = true;
  byId("editor-status").textContent = "Working…";
  try {
    await cmSession.request(action, value);
    if (action === "calendar-invite-leave" && new URLSearchParams(location.search).get("event") === editing.id) {
      history.replaceState(null, "", "/");
    }
    editor.close();
    if (nextDay) selected = nextDay;
    await refresh();
  } catch (error) {
    byId("editor-status").textContent = error.message;
  } finally {
    saving = false;
    for (const id of ["save", "delete", "cancel"]) byId(id).disabled = false;
  }
}

fields.allDay.addEventListener("change", toggleTimes);
fields.startDate.addEventListener("change", () => {
  if (fields.endDate.value < fields.startDate.value) fields.endDate.value = fields.startDate.value;
});
form.addEventListener("submit", event => {
  event.preventDefault();
  if (saving || editing.readOnly) return;
  const allDay = fields.allDay.checked;
  const start = fields.startDate.value + (allDay ? "" : "T" + fields.startTime.value);
  const end = fields.endDate.value + (allDay ? "" : "T" + fields.endTime.value);
  if (end < start || (!allDay && end === start)) {
    byId("editor-status").textContent = "Choose an end after the start, or the same date for an all-day event.";
    return;
  }
  mutate("calendar-save", {
    id: editing.id, revision: editing.revision, title: fields.title.value,
    start, end, allDay, location: fields.location.value, notes: fields.notes.value
  }, fields.startDate.value);
});
byId("delete").addEventListener("click", () => {
  if (saving) return;
  if (editing.readOnly) {
    if (window.confirm("Remove this event from your calendar and notify the organizer?")) {
      mutate("calendar-invite-leave", { id: editing.invitationId });
    }
  } else if (window.confirm("Delete this event?")) {
    mutate("calendar-delete", { id: editing.id, revision: editing.revision });
  }
});
editor.addEventListener("cancel", event => { if (saving) event.preventDefault(); });
byId("cancel").addEventListener("click", () => editor.close());
byId("add").addEventListener("click", () => openEditor());
byId("previous").addEventListener("click", () => step(-1));
byId("next").addEventListener("click", () => step(1));
byId("today").addEventListener("click", () => { selected = today(); wholePeriod = false; refresh(); });
byId("view").addEventListener("change", refresh);
cmLayout.follow("view", value => { byId("view").value = value; if (requestNumber) refresh(); }, { opening: true });
// A link to a day or an event opens on that day.
if (!/[?&](day|event)=/.test(location.search)) {
  cmLayout.follow("agenda", value => { wholePeriod = value === "period"; if (requestNumber) render(); }, { opening: true });
}
byId("retry").addEventListener("click", refresh);
byId("range-toggle").addEventListener("click", () => { wholePeriod = !wholePeriod; render(); });

const signIn = byId("sign-in");
function signInError(error) {
  status.textContent = error.message;
  signIn.hidden = false;
  signIn.disabled = false;
}
signIn.addEventListener("click", () => {
  signIn.disabled = true;
  cmSession.start().catch(signInError);
});
byId("sign-out").addEventListener("click", () => { cmSession.clear(); location.reload(); });
cmSession.load().then(async session => {
  if (!session) {
    if (invitationId()) byId("account").textContent = "Sign in with your Google account. The event will be added after sign-in.";
    signIn.hidden = false;
    return;
  }
  byId("account").textContent = session.email;
  byId("sign-out").hidden = false;
  byId("calendar").hidden = false;
  const params = new URLSearchParams(location.search);
  if (invitationId()) {
    try { await acceptInvitation(invitationId()); }
    catch (error) { await Promise.all([refresh(), refreshInvitations()]); status.textContent = error.message; }
    return;
  }
  refreshInvitations().catch(error => { status.textContent = error.message; });
  const day = params.get("day");
  if (day && /^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(Date.parse(day)) &&
      new Date(day).toISOString().slice(0, 10) === day) selected = day;
  const id = params.get("event");
  if (!id) return refresh();
  try {
    const { event } = await cmSession.request("calendar-get", { id });
    selected = event.start.slice(0, 10);
    await refresh();
    openEditor(event);
  } catch (error) {
    await refresh();
    status.textContent = error.message;
  }
}).catch(signInError);
window.addEventListener("pageshow", event => { if (event.persisted && ready) refresh(); });
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && ready && !editor.open) {
    refresh();
    refreshInvitations().catch(error => { status.textContent = error.message; });
  }
});
