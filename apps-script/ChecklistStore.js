const CHECKLIST_KEY = "checklist.v1";

function getChecklist() {
  return readChecklist_(checklistStore_());
}

function updateChecklist(action, value) {
  return changeChecklist_(checklistStore_(), CHECKLIST_KEY, LockService.getUserLock(), action, value);
}

function changeChecklist_(store, key, lock, action, value) {
  lock.waitLock(10000);
  try {
    const tasks = readChecklist_(store, key);
    if (action === "add") {
      const title = typeof value === "string" ? value.trim() : "";
      if (!title || title.length > 160) throw new Error("Enter a task between 1 and 160 characters.");
      tasks.push({ id: Utilities.getUuid(), title, done: false });
    } else {
      if (!["complete", "reopen", "remove"].includes(action)) throw new Error("Unknown checklist action.");
      const index = tasks.findIndex(task => task.id === value);
      if (index < 0) throw new Error("That task was removed. Reload to see the latest checklist.");
      if (action === "remove") tasks.splice(index, 1);
      else tasks[index].done = action === "complete";
    }
    const serialized = JSON.stringify(tasks);
    if (Utilities.newBlob(serialized).getBytes().length > 8500) {
      throw new Error("Your checklist is full. Remove a task to make room.");
    }
    store.setProperty(key, serialized);
    return tasks;
  } finally {
    lock.releaseLock();
  }
}

function checklistStore_() {
  const email = Session.getActiveUser().getEmail();
  if (!email || email !== Session.getEffectiveUser().getEmail()) {
    throw new Error("Sign in through CM Apps to access your checklist.");
  }
  return PropertiesService.getUserProperties();
}

function readChecklist_(store, key = CHECKLIST_KEY) {
  return readChecklistRecord_(store, key).tasks;
}

function readChecklistRecord_(store, key) {
  const record = JSON.parse(store.getProperty(key) || "[]");
  return Array.isArray(record) ? { tasks: record, removals: [] } : record;
}
