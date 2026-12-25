const CHECKLIST_PRESENCE_MS = 150000;
const CHECKLIST_ACTIVITY_PREFIX = "checklist.activity.";

function checklistIsAdmin_(email) {
  if (typeof isChecklistApi_ !== "function" || !isChecklistApi_()) return false;
  const owner = Session.getEffectiveUser().getEmail();
  return Boolean(owner && email.toLowerCase() === owner.toLowerCase());
}

function checklistSession_(session, action) {
  if (!session.sid) throw new Error("Sign in again.");
  const store = PropertiesService.getScriptProperties();
  const key = session.app === "messaging"
    ? "messaging.session." + emailDigest_(session.email)
    : checklistActivityKey_(session.email);
  const now = Date.now();
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const account = checklistReadSessions_(store, key, session.sid);
    if (!account && action !== "exchange") throw new Error("Sign in again.");
    const record = account || { email: session.email, lastSignIn: now, sessions: {} };
    for (const sid of Object.keys(record.sessions)) {
      if (record.sessions[sid].expires <= now) delete record.sessions[sid];
    }
    if (action === "exchange") {
      const sessions = Object.keys(record.sessions);
      if (sessions.length >= 24) {
        sessions.sort((first, second) => record.sessions[first].seen - record.sessions[second].seen);
        delete record.sessions[sessions[0]];
      }
      record.lastSignIn = now;
      record.sessions[session.sid] = { seen: now, expires: session.expires };
      if (session.parent) record.sessions[session.sid].parent = session.parent;
    } else {
      const current = record.sessions[session.sid];
      if (!current) throw new Error("Sign in again.");
      if (action === "signout") delete record.sessions[session.sid];
      else if (now - current.seen < 30000) return;
      else current.seen = now;
    }
    checklistSaveSessions_(store, key, record);
  } finally {
    lock.releaseLock();
  }
}

// Script Properties hold about 500 KB for every app together. If they're ever full, sign-ins are kept in
// the cache instead, for up to six hours, so people can still get in and make room.
function checklistReadSessions_(store, key, sid) {
  const saved = JSON.parse(store.getProperty(key) || "null");
  if (saved?.sessions[sid]) return saved;
  const cached = JSON.parse(CacheService.getScriptCache().get(key) || "null");
  if (!cached) return saved;
  return { ...saved, ...cached, sessions: { ...saved?.sessions, ...cached.sessions } };
}

function checklistSaveSessions_(store, key, record) {
  const cache = CacheService.getScriptCache();
  const serialized = JSON.stringify(record);
  try { store.setProperty(key, serialized); }
  catch {
    // Take ended sessions out of the stored copy too, which only makes it shorter, so signing out lasts.
    const saved = JSON.parse(store.getProperty(key) || "null");
    const ended = Object.keys(saved?.sessions || {}).filter(sid => !record.sessions[sid]);
    if (ended.length) {
      for (const sid of ended) delete saved.sessions[sid];
      store.setProperty(key, JSON.stringify(saved));
    }
    cache.put(key, serialized, 21600);
    return;
  }
  if (cache.get(key)) cache.remove(key);
}

// Ends every app session that came from one shared sign-in.
function checklistEndSessions_(email, parent) {
  if (!parent) return;
  const store = PropertiesService.getScriptProperties();
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    for (const key of [checklistActivityKey_(email), "messaging.session." + emailDigest_(email)]) {
      const record = checklistReadSessions_(store, key);
      if (!record) continue;
      for (const sid of Object.keys(record.sessions)) {
        if (record.sessions[sid].parent === parent) delete record.sessions[sid];
      }
      checklistSaveSessions_(store, key, record);
    }
  } finally {
    lock.releaseLock();
  }
}

function checklistActivityKey_(email) {
  return CHECKLIST_ACTIVITY_PREFIX + checklistKey_(email).slice("checklist.account.".length);
}

function checklistAccounts_(store) {
  const now = Date.now();
  const records = store.getProperties();
  return Object.keys(records).filter(key => key.startsWith(CHECKLIST_ACTIVITY_PREFIX)).map(key => {
    const record = JSON.parse(records[key]);
    const active = Object.values(record.sessions).some(session =>
      session.expires > now && now - session.seen < CHECKLIST_PRESENCE_MS);
    return { email: record.email, lastSignIn: record.lastSignIn, active };
  }).sort((first, second) => first.email.localeCompare(second.email));
}

function checklistRequest_(session, action, value) {
  if (typeof isChecklistApi_ !== "function" || !isChecklistApi_()) throw new Error("Use the checklist site.");
  const legacyLogin = session.app === "login" && !session.sid;
  if (!legacyLogin) checklistSession_(session, action);
  if (action === "signout" || action === "ping") return {};
  const admin = session.app === "checklist" && checklistIsAdmin_(session.email);
  if (action === "account") return { email: session.email, admin };
  const store = PropertiesService.getScriptProperties();
  if (action.startsWith("admin-")) {
    if (!admin) throw new Error("Administrator access is required.");
    if (action === "admin-users") {
      const accounts = checklistAccounts_(store);
      store.setProperties(platformAuditEntry_(session.email, "Opened Checklist administration"));
      return { accounts };
    }
    if (!value || typeof value.email !== "string" || !store.getProperty(checklistActivityKey_(value.email))) {
      throw new Error("Choose a checklist account.");
    }
    const key = checklistKey_(value.email);
    if (action === "admin-list") {
      const tasks = readChecklist_(store, key);
      store.setProperties(platformAuditEntry_(session.email, "Viewed user checklist", value.email));
      return { tasks };
    }
    if (action === "admin-add" || action === "admin-remove") {
      const audit = platformAuditEntry_(session.email,
        action === "admin-add" ? "Added checklist task" : "Removed checklist task", value.email);
      return { tasks: changeChecklistRecord_(store, key, action.slice(6), value.task, true, undefined, audit).tasks };
    }
    throw new Error("Unknown admin action.");
  }
  const key = checklistKey_(session.email);
  if (action === "list") return readChecklistRecord_(store, key);
  return changeChecklistRecord_(store, key, action, value, false);
}

function changeChecklistRecord_(store, key, action, value, admin, sourceEmail, audit) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const record = readChecklistRecord_(store, key);
    if (action === "acknowledge") {
      record.removals = record.removals.filter(notice => notice.id !== value);
    } else if (action === "add") {
      const input = typeof value === "string" ? { title: value } : value || {};
      const title = typeof input.title === "string" ? input.title.trim() : "";
      if (!title || title.length > 160) throw new Error("Enter a task between 1 and 160 characters.");
      if (input.id !== undefined && !scheduleId_(input.id)) throw new Error("Invalid task ID.");
      if (input.due && !scheduleDate_(input.due)) throw new Error("Choose a valid due date.");
      const task = { id: input.id || Utilities.getUuid(), title, done: false };
      if (sourceEmail) {
        if (!scheduleId_(input.messageId) ||
            !readInbox_(store, inboxKey_(sourceEmail.toLowerCase())).some(message => message.id === input.messageId)) {
          throw new Error("Message is unavailable.");
        }
        task.messageId = input.messageId;
      }
      if (input.due) task.due = input.due;
      if (admin) task.admin = true;
      if (record.tasks.some(item => item.id === task.id)) return record;
      record.tasks.push(task);
    } else {
      if (!["complete", "reopen", "remove", "due"].includes(action)) throw new Error("Unknown checklist action.");
      const index = record.tasks.findIndex(task => task.id === (action === "due" ? value?.id : value));
      if (index < 0) throw new Error("That task was removed. Reload to see the latest checklist.");
      if (action === "remove") {
        const [task] = record.tasks.splice(index, 1);
        record.removals.push({ id: task.id, title: task.title, admin });
      } else if (action === "due") {
        if (value.due && !scheduleDate_(value.due)) throw new Error("Choose a valid due date.");
        if (value.due) record.tasks[index].due = value.due;
        else delete record.tasks[index].due;
      } else record.tasks[index].done = action === "complete";
    }
    const serialized = JSON.stringify(record);
    if (Utilities.newBlob(serialized).getBytes().length > 8950) {
      throw new Error("This checklist is full. The checklist owner can acknowledge previous removals to make room.");
    }
    if (audit) store.setProperties({ [key]: serialized, ...audit });
    else store.setProperty(key, serialized);
    return record;
  } finally {
    lock.releaseLock();
  }
}
