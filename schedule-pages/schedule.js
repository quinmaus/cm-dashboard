"use strict";

const byId = id => document.getElementById(id);
const create = byId("create");
const vote = byId("vote");
const dates = new Set();
const clock = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", timeZone: "UTC" });
const calendar = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const timeLabel = slot => slot === 48 ? "24:00" : clock.format(new Date(slot * 1800000));
const dateLabel = date => calendar.format(new Date(date));
let poll;
let selected;
let saved;

function status(message) {
  byId("status").textContent = message;
}

async function run(button, task) {
  button.disabled = true;
  status("");
  try {
    await task();
  } catch (error) {
    status(error.message);
  } finally {
    button.disabled = false;
  }
}

function startSignIn(event) {
  const button = event.currentTarget;
  button.disabled = true;
  cmSession.start().catch(error => {
    status(error.message);
    button.disabled = false;
  });
}

function renderDates() {
  byId("dates").replaceChildren(...Array.from(dates).sort().map(date => {
    const item = document.createElement("li");
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "secondary";
    remove.textContent = dateLabel(date) + " ×";
    remove.setAttribute("aria-label", "Remove " + dateLabel(date));
    remove.onclick = () => {
      dates.delete(date);
      renderDates();
      byId("date").focus();
    };
    item.append(remove);
    return item;
  }));
}

function setupCreate() {
  byId("home").hidden = false;
  for (const [name, first, last] of [["start", 0, 47], ["end", 1, 48]]) {
    const select = create.elements[name];
    for (let slot = first; slot <= last; slot++) select.add(new Option(timeLabel(slot), slot));
    cmLayout.follow(name, value => { select.value = value; }, { opening: true });
  }
  const local = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const id = crypto.randomUUID();
  const messageId = new URLSearchParams(location.search).get("message") || undefined;
  const spaceId = new URLSearchParams(location.search).get("space") || undefined;
  if (spaceId) byId("poll-scope").textContent = "Shared with members of the linked Group Space.";
  const zones = new Set([local, "UTC", ...(Intl.supportedValuesOf?.("timeZone") || [])]);
  for (const zone of Array.from(zones).sort()) create.elements.zone.add(new Option(zone, zone));
  create.elements.zone.value = local;
  byId("add-date").onclick = () => {
    const date = byId("date");
    if (!date.value || !date.reportValidity()) return;
    if (dates.size >= 14 && !dates.has(date.value)) return status("Choose up to 14 dates.");
    dates.add(date.value);
    date.value = "";
    status("");
    renderDates();
  };
  create.onsubmit = event => {
    event.preventDefault();
    const fields = new FormData(create);
    const chosen = new Set(dates);
    if (byId("date").value) chosen.add(byId("date").value);
    run(event.submitter, async () => {
      const result = await cmSession.request("poll-create", {
        id, messageId, spaceId, title: fields.get("title"), dates: Array.from(chosen),
        start: Number(fields.get("start")), end: Number(fields.get("end")), zone: fields.get("zone")
      });
      location.assign("?poll=" + encodeURIComponent(result.id));
    });
  };
}

function grid(target, interactive) {
  const table = document.createElement("table");
  table.setAttribute("aria-label", interactive ? "Select availability" : "Responses by time");
  const header = table.createTHead().insertRow();
  function heading(row, text, scope) {
    const item = document.createElement("th");
    item.scope = scope;
    item.textContent = text;
    row.append(item);
  }
  heading(header, "Time", "col");
  poll.dates.forEach(date => heading(header, dateLabel(date), "col"));
  const body = table.createTBody();
  for (let slot = poll.start; slot < poll.end; slot++) {
    const row = body.insertRow();
    heading(row, timeLabel(slot), "row");
    poll.dates.forEach((date, day) => {
      const index = day * (poll.end - poll.start) + slot - poll.start;
      const cell = row.insertCell();
      if (interactive) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "slot";
        button.setAttribute("aria-label", dateLabel(date) + " at " + timeLabel(slot));
        const reflect = () => {
          button.setAttribute("aria-pressed", selected[index]);
          button.textContent = selected[index] ? "✓" : "–";
        };
        button.onclick = () => {
          selected[index] = !selected[index];
          reflect();
        };
        reflect();
        cell.append(button);
      } else {
        const count = poll.counts[index];
        cell.textContent = count;
        cell.style.backgroundColor = "rgba(21, 158, 120, " + (count / (poll.responses || 1) * 0.58) + ")";
      }
    });
  }
  target.replaceChildren(table);
}

function showResults() {
  const peak = Math.max(...poll.counts);
  const people = poll.responses === 1 ? "person" : "people";
  byId("summary").textContent = poll.responses
    ? poll.responses + " " + people + " responded. Peak overlap is " + peak + " out of " + poll.responses + "."
    : "No responses yet.";
  grid(byId("results"), false);
}

function forgetSession() {
  sessionStorage.removeItem("cm-apps.session");
}

// Polls can be read and answered without an account, so carry on when a sign-in has ended.
async function pollRequest(action, value) {
  try {
    return await cmSession.request(action, value);
  } catch (error) {
    if (error.message !== "Sign in again.") throw error;
    forgetSession();
    byId("poll-sign-in").hidden = false;
    return cmSession.request(action, value);
  }
}

async function openPoll(pollId, session) {
  const storageKey = "cm-schedule.response." + pollId;
  const guest = new URLSearchParams(location.search).get("guest") || undefined;
  const access = { id: pollId, guest };
  const signIn = byId("poll-sign-in");
  signIn.hidden = Boolean(session);
  signIn.onclick = startSignIn;
  poll = await pollRequest("poll-read", access);
  status("");
  byId("poll").hidden = false;
  byId("share-message").href = "https://messaging.charlesmaus.com/?" + new URLSearchParams({ sharePoll: poll.id });
  try {
    saved = JSON.parse(localStorage.getItem(storageKey));
  } catch {}
  saved ||= { key: crypto.randomUUID() };
  const previous = poll.mySlots || saved.slots;
  selected = poll.counts.map((_, index) => previous?.[index] === "1");
  byId("title").textContent = poll.title;
  byId("zone").textContent = "All times are in " + poll.zone.replaceAll("_", " ") + ".";
  grid(byId("grid"), true);
  byId("share-message").hidden = poll.shared || !session;
  let managed = { organizer: false };
  const confirmation = byId("confirm-slot");
  const chosen = confirmation.elements.slot;
  function renderPoll() {
    showResults();
    vote.hidden = Boolean(poll.confirmed);
    confirmation.hidden = !managed.organizer || Boolean(poll.confirmed);
    if (!poll.confirmed) return;
    const { day, slot } = poll.confirmed;
    byId("confirmed").textContent = "Confirmed for " + dateLabel(day) + " at " + timeLabel(slot) + ".";
    byId("confirmed").hidden = false;
    const eventLink = byId("confirmed-event");
    eventLink.hidden = !managed.organizer || poll.shared;
    eventLink.href = "https://cal.charlesmaus.com/?" + new URLSearchParams({ event: poll.id });
  }
  renderPoll();
  byId("copy").onclick = event => run(event.currentTarget, async () => {
    await navigator.clipboard.writeText(location.href);
    status("Poll link copied.");
  });
  byId("refresh").onclick = event => run(event.currentTarget, async () => {
    poll = await pollRequest("poll-read", access);
    renderPoll();
  });
  vote.onsubmit = event => {
    event.preventDefault();
    run(event.submitter, async () => {
      const slots = selected.map(Number).join("");
      try {
        localStorage.setItem(storageKey, JSON.stringify(saved));
      } catch {}
      const result = await pollRequest("poll-submit", { ...access, slots, key: saved.key });
      saved.slots = slots;
      poll = result.poll;
      renderPoll();
      try {
        localStorage.setItem(storageKey, JSON.stringify(saved));
        status("Availability saved.");
      } catch {
        status("Availability saved. This browser could not remember the response after reload.");
      }
    });
  };
  if (session) {
    managed = await cmSession.request("poll-manage", { id: poll.id });
    if (managed.spaceId) {
      const group = byId("poll-space");
      group.href = "https://login.charlesmaus.com/?" + new URLSearchParams({ space: managed.spaceId }) + "#spaces";
      group.hidden = false;
    }
    if (managed.messageId) {
      const source = byId("source-message");
      source.href = "https://messaging.charlesmaus.com/?" + new URLSearchParams({ message: managed.messageId });
      source.hidden = false;
    }
    if (managed.organizer && !poll.confirmed) {
      chosen.add(new Option("Select a date and time", ""));
      for (const day of poll.dates) {
        for (let slot = poll.start; slot < poll.end; slot++) {
          chosen.add(new Option(dateLabel(day) + " · " + timeLabel(slot), day + "/" + slot));
        }
      }
      confirmation.onsubmit = event => {
        event.preventDefault();
        if (!window.confirm("Confirm this time and close voting?")) return;
        const [day, slot] = chosen.value.split("/");
        run(event.submitter, async () => {
          const result = await cmSession.request("poll-confirm", { id: poll.id, day, slot: Number(slot) });
          poll = result.poll;
          renderPoll();
          if (!poll.shared) byId("confirmed-event").focus();
        });
      };
    }
    renderPoll();
  }
}

async function init() {
  const pollId = new URLSearchParams(location.search).get("poll");
  if (pollId) status("Opening poll…");
  let session;
  try {
    session = await cmSession.load();
  } catch (error) {
    if (pollId) forgetSession();
    else {
      // Clearing signs out of every app, which a turned off Schedule shouldn't do.
      if (!error.turnedOff) cmSession.clear();
      status(error.message);
    }
  }
  if (pollId) return openPoll(pollId, session);
  setupCreate();
  const signIn = byId("sign-in");
  signIn.onclick = startSignIn;
  create.hidden = !session;
  signIn.hidden = Boolean(session);
}

init().catch(error => status(error.message));
