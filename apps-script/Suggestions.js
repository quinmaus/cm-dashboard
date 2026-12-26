// The suggestion box. Anyone signed in to an app sends ideas and problems from its menu, and Level 4
// and the owner sort them in Administration.
const SUGGESTION_PREFIX = "platform.suggestion.";
const SUGGESTION_KINDS = ["idea", "problem"];
const SUGGESTION_STATUSES = ["new", "planned", "done", "declined"];
// Every app shares about 500 KB of Script Properties, so the box stays small.
const SUGGESTIONS_KEPT = 100;
const SUGGESTIONS_WAITING = 10;

const suggestionPrefix_ = email => SUGGESTION_PREFIX + emailDigest_(email.toLowerCase()) + ".";

// Newest first.
function suggestionsRead_(records) {
  return Object.entries(records).filter(([key]) => key.startsWith(SUGGESTION_PREFIX))
    .map(([key, json]) => ({ id: key.slice(SUGGESTION_PREFIX.length), ...JSON.parse(json) }))
    .sort((a, b) => b.at.localeCompare(a.at));
}

function suggestionSend_(email, value) {
  const { kind, app } = value || {};
  if (!SUGGESTION_KINDS.includes(kind)) throw new Error("Choose an idea or a problem.");
  if (!["login", ...PLATFORM_APPS, "other"].includes(app)) throw new Error("Choose which app this is about.");
  const text = announcementText_(value.text, "Suggestions", 500);
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const store = PropertiesService.getScriptProperties();
    const kept = suggestionsRead_(store.getProperties());
    const prefix = suggestionPrefix_(email);
    if (kept.filter(({ id, status }) => status === "new" && (SUGGESTION_PREFIX + id).startsWith(prefix)).length >= SUGGESTIONS_WAITING) {
      throw new Error("You have " + SUGGESTIONS_WAITING + " suggestions waiting to be read. You can send more once some have been looked at.");
    }
    if (kept.length >= SUGGESTIONS_KEPT) {
      const finished = kept.filter(({ status }) => ["done", "declined"].includes(status)).pop();
      if (!finished) throw new Error("The suggestion box is full right now. Try again later.");
      store.deleteProperty(SUGGESTION_PREFIX + finished.id);
    }
    store.setProperty(prefix + Utilities.getUuid(), JSON.stringify({ email, app, kind, text,
      at: new Date().toISOString(), status: "new", ...(platformPhone_ && { phone: true }) }));
  } finally {
    lock.releaseLock();
  }
  return {};
}

// The caller holds the script lock and has checked the actor's level.
function suggestionAdmin_(store, actor, action, value) {
  const key = SUGGESTION_PREFIX + value.id;
  const suggestion = JSON.parse(store.getProperty(key) || "null");
  if (!suggestion) throw new Error("This suggestion has already been deleted.");
  const { email, app } = suggestion;
  if (action === "platform-admin-suggestion-status") {
    if (!SUGGESTION_STATUSES.includes(value.status)) throw new Error("Choose a valid status.");
    store.setProperties({ [key]: JSON.stringify({ ...suggestion, status: value.status }),
      ...platformAuditEntry_(actor, "Sorted a suggestion", email, { app, status: value.status }) });
  } else if (action === "platform-admin-suggestion-delete") {
    store.setProperties(platformAuditEntry_(actor, "Deleted a suggestion", email, { app }));
    store.deleteProperty(key);
  } else throw new Error("Unknown administration action.");
  return {};
}
