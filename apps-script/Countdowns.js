// Countdowns, at countdowns.charlesmaus.com and on Today. The browser works out how many days are left.
// Every app shares one small property store, so each person's countdowns are saved as short lists in one record.
const COUNTDOWN_KINDS = ["birthday", "anniversary", "trip", "due", "other"];
// The dates of these are in docs/countdown-dates.js.
const COUNTDOWN_HOLIDAYS = ["newyear", "mlk", "lunar", "valentine", "presidents", "patrick", "ramadan", "eidfitr", "passover",
  "easter", "mother", "memorial", "eidadha", "juneteenth", "father", "independence", "pioneer", "labor", "rosh", "yom", "columbus", "diwali",
  "halloween", "veterans", "thanksgiving", "hanukkah", "eve", "christmas", "kwanzaa", "nye"];
// How many days ahead a countdown shows on Today. -1 keeps it off Today, and 366 shows it all year.
const COUNTDOWN_LEADS = [-1, 0, 1, 3, 7, 14, 30, 90, 366];
const COUNTDOWN_LIMIT = 60;
const COUNTDOWN_FOLLOW_LIMIT = 30;
const COUNTDOWN_BYTES = 7000;

function countdownsKey_(email) {
  return "countdowns." + emailDigest_(email.toLowerCase());
}

function countdownsLead_(lead) {
  if (!COUNTDOWN_LEADS.includes(lead)) throw new Error("Choose when it shows on Today.");
  return lead;
}

// Open tasks and assignments with a due date, from the apps this person can use.
// A source that can't be read is left out of `read`, so nothing that follows it is forgotten.
function countdownsDue_(store, claims) {
  const email = claims.email;
  const due = [];
  const read = [];
  if (platformCanUse_(email, "checklist", claims)) {
    read.push("task");
    due.push(...readChecklist_(store, checklistKey_(email)).filter(task => task.due)
      .map(({ id, title, due, done }) => ({ source: "task", id, title, day: due, done: done === true })));
  }
  // School is a separate app, so Countdowns also works without it.
  if (typeof schoolWork_ === "function" && platformCanUse_(email, "school", claims)) {
    try {
      due.push(...schoolWork_(email).filter(work => work.due)
        .map(({ id, title, due, done, className }) => ({ source: "work", id, title, day: due, done, note: className })));
      read.push("work");
    } catch { /* The storage service can't be reached. The rest still shows. */ }
  }
  return { due, read };
}

function countdownsItem_(value) {
  const kind = COUNTDOWN_KINDS.indexOf(value.kind);
  if (kind < 0) throw new Error("Choose a type.");
  const title = scheduleText_(value.title, 80);
  if (!scheduleDate_(value.day) || value.day < "1900-01-01" || value.day > "2199-12-31") throw new Error("Choose a valid date.");
  const yearly = value.yearly === true;
  // Without a year, the saved one is only a placeholder.
  const noYear = yearly && value.noYear === true;
  return [value.id, kind, title, value.day, (yearly ? 1 : 0) + (noYear ? 2 : 0), countdownsLead_(value.lead)];
}

function countdownsRequest_(claims, action, value) {
  value = value || {};
  const store = PropertiesService.getScriptProperties();
  const key = countdownsKey_(claims.email);
  platformAccess_(claims.email, "countdowns", claims);
  const read = () => JSON.parse(store.getProperty(key) || '{"items":[],"holidays":{},"follows":[]}');
  const reply = (state, { due }) => ({
    items: state.items.map(([id, kind, title, day, flags, lead]) => ({ id, kind: COUNTDOWN_KINDS[kind], title, day, lead,
      yearly: Boolean(flags & 1), noYear: Boolean(flags & 2) })),
    holidays: state.holidays,
    due: due.filter(item => !item.done).map(({ done, ...item }) => {
      const follow = state.follows.find(([source, id]) => source === item.source && id === item.id);
      return { ...item, ...(follow && { lead: follow[2] }) };
    }),
    today: planningDay_()
  });
  if (action === "countdowns-list") return reply(read(), countdownsDue_(store, claims));
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const state = read();
    const sources = countdownsDue_(store, claims);
    const size = () => Utilities.newBlob(JSON.stringify(state)).getBytes().length;
    const before = size();
    if (action === "countdowns-save") {
      if (!scheduleId_(value.id)) throw new Error("Try adding this countdown again.");
      const item = countdownsItem_(value);
      const index = state.items.findIndex(([id]) => id === value.id);
      if (index >= 0) state.items[index] = item;
      else if (state.items.length >= COUNTDOWN_LIMIT) throw new Error("You can have up to " + COUNTDOWN_LIMIT + " countdowns. Delete one to make room.");
      else state.items.push(item);
    } else if (action === "countdowns-delete") {
      state.items = state.items.filter(([id]) => id !== value.id);
    } else if (action === "countdowns-holidays") {
      const { chosen } = value;
      if (!Array.isArray(chosen) || !chosen.every(id => COUNTDOWN_HOLIDAYS.includes(id))) throw new Error("Choose holidays from the list.");
      const lead = countdownsLead_(value.lead);
      state.holidays = Object.fromEntries([...new Set(chosen)].map(id => [id, state.holidays[id] ?? lead]));
    } else if (action === "countdowns-holiday") {
      if (!Object.hasOwn(state.holidays, value.id)) throw new Error("This holiday is no longer in your countdowns.");
      if (value.lead === null) delete state.holidays[value.id];
      else state.holidays[value.id] = countdownsLead_(value.lead);
    } else if (action === "countdowns-follow") {
      const others = state.follows.filter(([source, id]) => source !== value.source || id !== value.id);
      if (value.lead !== null) {
        if (!sources.due.some(item => item.source === value.source && item.id === value.id && !item.done)) {
          throw new Error("This due date is no longer open. Reload to see the latest list.");
        }
        others.push([value.source, value.id, countdownsLead_(value.lead)]);
      }
      state.follows = others;
      // Forget tasks and assignments that were deleted.
      state.follows = state.follows.filter(([source, id]) => !sources.read.includes(source) ||
        sources.due.some(item => item.source === source && item.id === id));
      if (value.lead !== null && state.follows.length > COUNTDOWN_FOLLOW_LIMIT) {
        throw new Error("You can count down to " + COUNTDOWN_FOLLOW_LIMIT + " due dates at a time. Stop one to make room.");
      }
    } else throw new Error("Invalid Countdowns action.");
    const after = size();
    if (after > COUNTDOWN_BYTES && after > before) throw new Error("Countdowns is full. Delete one to make room.");
    store.setProperty(key, JSON.stringify(state));
    return reply(state, sources);
  } finally {
    lock.releaseLock();
  }
}
