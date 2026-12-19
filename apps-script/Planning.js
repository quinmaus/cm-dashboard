const PLANNING_KINDS = ["note", "reminder", "routine"];
const PLANNING_NOTE_LIMIT = 4000;
const CHECKLIST_TEMPLATES = {
  weekly: ["Review the coming week", "Plan meals", "Check upcoming renewals"],
  groceries: ["Check the pantry", "Make the grocery list", "Put groceries away"],
  packing: ["Pack clothes", "Pack toiletries", "Pack chargers and documents"],
  project: ["Review goals", "Update the task list", "Share progress"]
};

function planningPrefix_(email) {
  return "planning." + emailDigest_(email.toLowerCase()) + ".";
}

function planningDay_() {
  return Utilities.formatDate(new Date(), "America/Denver", "yyyy-MM-dd");
}

function planningShift_(day, count) {
  return new Date(Date.parse(day) + count * 86400000).toISOString().slice(0, 10);
}

function planningItems_(records, email) {
  const prefix = planningPrefix_(email);
  return Object.entries(records).filter(([key]) => key.startsWith(prefix)).map(([, json]) => JSON.parse(json));
}

function planningRequest_(claims, action, value = {}) {
  if (typeof isChecklistApi_ !== "function" || !isChecklistApi_()) throw new Error("Planning is unavailable.");
  checklistSession_(claims, action);
  const store = PropertiesService.getScriptProperties();
  const prefix = planningPrefix_(claims.email);
  const today = planningDay_();
  if (action === "planning-list") return { items: planningItems_(store.getProperties(), claims.email), today };
  if (action === "planning-targets") {
    const targets = [];
    for (const [app, kind] of [["checklist", "task"], ["cal", "event"]]) {
      try { platformAccess_(claims.email, app, claims); } catch { continue; }
      const prefix = calendarPrefix_(claims.email);
      const items = kind === "task" ? readChecklist_(store, checklistKey_(claims.email))
        : Object.entries(store.getProperties()).filter(([key]) => key.startsWith(prefix)).map(([, json]) => JSON.parse(json));
      targets.push(...items.map(item => ({ kind, id: item.id, title: item.title, date: item.due || item.start })));
    }
    return { targets };
  }
  if (["planning-template", "planning-template-status", "planning-template-list"].includes(action)) {
    return planningTemplates_(claims.email, action, value);
  }
  if (!scheduleId_(value.id)) throw new Error("Choose an item.");
  const key = prefix + value.id;
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const item = JSON.parse(store.getProperty(key) || "null");
    if (action === "planning-save") {
      if (!PLANNING_KINDS.includes(value.kind) || (item && item.kind !== value.kind)) throw new Error("Invalid item type.");
      if ((item?.revision || null) !== (value.revision || null)) {
        if (!value.revision && item?.id === value.id) return { item, today };
        throw new Error("This item changed. Reload it before saving.");
      }
      const title = scheduleText_(value.title, 160);
      const updated = { ...item, id: value.id, kind: value.kind, title, revision: Utilities.getUuid() };
      if (Object.prototype.hasOwnProperty.call(value, "link")) {
        if (!value.link) delete updated.link;
        else if (item?.link?.kind !== value.link.kind || item.link.id !== value.link.id) {
          platformAccess_(claims.email, value.link.kind === "task" ? "checklist" : "cal", claims);
          updated.link = planningLink_(store, claims.email, value.link);
        }
      }
      if (value.kind === "note") {
        if (typeof value.body !== "string" || value.body.length > PLANNING_NOTE_LIMIT) throw new Error("Use up to " + PLANNING_NOTE_LIMIT + " characters for the note.");
        updated.body = value.body;
        updated.tag = calendarText_(value.tag || "", 40);
        updated.pinned = value.pinned === true;
      } else {
        if (!scheduleDate_(value.day)) throw new Error("Choose a valid date.");
        if (updated.day !== value.day) delete updated.snoozed;
        updated.day = value.day;
        if (value.kind === "routine") {
          if (!["fixed", "completion"].includes(value.mode) ||
              !Number.isInteger(value.every) || value.every < 1 || value.every > 365) {
            throw new Error("Choose a repeat interval from 1 to 365 days.");
          }
          if (!Number.isInteger(value.lead) || value.lead < 0 || value.lead > 30) throw new Error("Choose a reminder lead time from 0 to 30 days.");
          updated.mode = value.mode;
          updated.every = value.every;
          updated.lead = value.lead;
          if (!updated.history) updated.history = [];
        }
      }
      planningWrite_(store, key, updated);
      return { item: updated, today };
    }
    if (action === "planning-delete") {
      if (item) store.deleteProperty(key);
      return { deleted: value.id, today };
    }
    if (!item) throw new Error("This item is unavailable.");
    if (action === "planning-note-task" && item.kind === "note") {
      platformAccess_(claims.email, "checklist", claims);
      if (!scheduleId_(value.taskId)) throw new Error("Invalid task ID.");
      const checklist = checklistKey_(claims.email);
      const record = readChecklistRecord_(store, checklist);
      const existing = record.tasks.find(task => task.id === value.taskId);
      if (existing && item.link?.id === existing.id) return { item, task: existing };
      if (existing || item.link) throw new Error("This note already has a linked item.");
      const title = scheduleText_(value.title, 160);
      const task = { id: value.taskId, title, done: false };
      record.tasks.push(task);
      item.link = { kind: "task", id: task.id };
      item.revision = Utilities.getUuid();
      store.setProperties({ [key]: planningSerialize_(item), [checklist]: planningSerialize_(record) });
      return { item, task };
    }
    if (action === "planning-archive" && item.kind === "note") item.archived = value.archived === true;
    else if (action === "planning-pause" && item.kind === "routine") {
      item.paused = value.paused === true;
      if (!item.paused && item.day < today && item.mode === "fixed") {
        const elapsed = (Date.parse(today) - Date.parse(item.day)) / 86400000;
        item.day = planningShift_(item.day, Math.ceil(elapsed / item.every) * item.every);
      }
    } else if (action === "planning-snooze" && item.kind !== "note") {
      if (value.day !== item.day) throw new Error("Reload to see the current occurrence.");
      item.snoozed = planningShift_(today, 1);
    } else if (["planning-complete", "planning-skip"].includes(action) && item.kind !== "note") {
      if (item.kind === "reminder" && action === "planning-complete") item.done = true;
      else if (item.kind !== "routine") throw new Error("Choose a routine occurrence.");
      else {
        if (value.day !== item.day || item.paused) throw new Error("Reload to see the current occurrence.");
        const skipped = action === "planning-skip";
        if (!skipped && item.day > today) throw new Error("This occurrence is not due yet.");
        item.history.unshift({ day: item.day, recorded: today, skipped });
        item.history = item.history.slice(0, 100);
        item.day = planningShift_(!skipped && item.mode === "completion" ? today : item.day, item.every);
        delete item.snoozed;
      }
    } else throw new Error("Unknown planning action.");
    item.revision = Utilities.getUuid();
    planningWrite_(store, key, item);
    return { item, today };
  } finally {
    lock.releaseLock();
  }
}

function planningWrite_(store, key, item) {
  store.setProperty(key, planningSerialize_(item));
}

function planningSerialize_(item) {
  const serialized = JSON.stringify(item);
  if (Utilities.newBlob(serialized).getBytes().length > 8500) throw new Error("This item has reached its storage limit.");
  return serialized;
}

function planningLink_(store, email, link) {
  const { kind, id } = link;
  const valid = kind === "task" ? readChecklist_(store, checklistKey_(email)).some(task => task.id === id)
    : kind === "event" && scheduleId_(id) && store.getProperty(calendarPrefix_(email) + id);
  if (!valid) throw new Error("Choose a personal task or event that you can access.");
  return { kind, id };
}

function planningTemplates_(email, action, value) {
  const store = PropertiesService.getScriptProperties();
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const key = checklistKey_(email);
    const record = readChecklistRecord_(store, key);
    const lists = record.lists || [];
    if (action === "planning-template-list") return { lists };
    if (!scheduleId_(value.id)) throw new Error("Choose a checklist.");
    if (action === "planning-template") {
      if (!Object.prototype.hasOwnProperty.call(CHECKLIST_TEMPLATES, value.template)) throw new Error("Choose a checklist template.");
      if (lists.some(list => list.id === value.id)) return { lists };
      const title = scheduleText_(value.title, 100);
      lists.push({ id: value.id, title, tasks: CHECKLIST_TEMPLATES[value.template].map(task =>
        ({ id: Utilities.getUuid(), title: task, done: false })) });
      record.lists = lists;
    } else {
      const list = lists.find(item => item.id === value.id);
      const task = list?.tasks.find(item => item.id === value.taskId);
      if (!task || typeof value.done !== "boolean") throw new Error("Choose a checklist item.");
      task.done = value.done;
    }
    planningWrite_(store, key, record);
    return { lists };
  } finally {
    lock.releaseLock();
  }
}
