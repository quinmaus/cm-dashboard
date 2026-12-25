// Announcements that Level 4 administrators and the owner send to everyone from Administration. A banner stays at the top of
// every app until someone turns it off. A popup shows until each person acknowledges it.
const ANNOUNCEMENTS_KEY = "platform.announcements";
const ANNOUNCEMENTS_SEEN_PREFIX = "platform.announcements-seen.";
const ANNOUNCEMENT_KINDS = ["banner", "popup"];
// Script Properties hold at most 9 KB per value, and these two limits stay under it in any language.
const ANNOUNCEMENT_LENGTH = 500;
const ANNOUNCEMENTS_AT_ONCE = 5;

function announcementsRead_(store = PropertiesService.getScriptProperties()) {
  return JSON.parse(store.getProperty(ANNOUNCEMENTS_KEY) || "[]");
}

const announcementsSeenKey_ = email => ANNOUNCEMENTS_SEEN_PREFIX + emailDigest_(email.toLowerCase());

// Signed-out pages show banners too, so this has nothing about who sent them.
function announcementBanners_(store) {
  return announcementsRead_(store).filter(({ kind }) => kind === "banner").map(({ id, text }) => ({ id, text }));
}

function announcementPopups_(store, email) {
  const popups = announcementsRead_(store).filter(({ kind }) => kind === "popup");
  if (!popups.length) return [];
  const seen = JSON.parse(store.getProperty(announcementsSeenKey_(email)) || "[]");
  return popups.filter(({ id }) => !seen.includes(id)).map(({ id, text }) => ({ id, text }));
}

function announcementSeen_(email, value) {
  const ids = value?.ids;
  if (!Array.isArray(ids) || ids.length > ANNOUNCEMENTS_AT_ONCE) throw new Error("Choose a valid announcement.");
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const store = PropertiesService.getScriptProperties();
    const key = announcementsSeenKey_(email);
    const seen = JSON.parse(store.getProperty(key) || "[]");
    // Forgets the ones that have been turned off, so this never grows.
    const next = announcementsRead_(store).filter(({ id, kind }) => kind === "popup" && (seen.includes(id) || ids.includes(id)));
    store.setProperty(key, JSON.stringify(next.map(({ id }) => id)));
  } finally {
    lock.releaseLock();
  }
  return {};
}

function announcementText_(value, name = "Announcements") {
  const text = typeof value === "string" ? value.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f]/g, " ").trim() : "";
  if (!text || text.length > ANNOUNCEMENT_LENGTH) throw new Error(name + " must be 1 to " + ANNOUNCEMENT_LENGTH + " characters.");
  return text;
}

// The caller holds the script lock and has checked the actor's level.
function announcementAdmin_(store, actor, action, value) {
  const active = announcementsRead_(store);
  if (["platform-admin-announcement-send", "platform-admin-announcement-edit"].includes(action)) {
    if (!ANNOUNCEMENT_KINDS.includes(value.kind)) throw new Error("Choose a banner or a popup.");
    const text = announcementText_(value.text);
    if (action.endsWith("edit")) {
      const edited = active.find(({ id }) => id === value.id);
      if (!edited) throw new Error("This announcement is already off.");
      // Keeps its id, so a popup doesn't come back for people who already acknowledged it.
      Object.assign(edited, { kind: value.kind, text });
      store.setProperties({ [ANNOUNCEMENTS_KEY]: JSON.stringify(active),
        ...platformAuditEntry_(actor, "Edited an announcement", "", { kind: value.kind, message: text }) });
      return {};
    }
    if (active.length >= ANNOUNCEMENTS_AT_ONCE) throw new Error("You can have up to " + ANNOUNCEMENTS_AT_ONCE + " announcements at once. Turn one off first.");
    active.push({ id: Utilities.getUuid(), kind: value.kind, text, at: new Date().toISOString() });
    store.setProperties({ [ANNOUNCEMENTS_KEY]: JSON.stringify(active),
      ...platformAuditEntry_(actor, "Sent an announcement", "", { kind: value.kind, message: text }) });
  } else if (action === "platform-admin-announcement-off") {
    const ended = active.find(({ id }) => id === value.id);
    if (!ended) throw new Error("This announcement is already off.");
    store.setProperties({ [ANNOUNCEMENTS_KEY]: JSON.stringify(active.filter(item => item !== ended)),
      ...platformAuditEntry_(actor, "Turned off an announcement", "", { kind: ended.kind, message: ended.text }) });
  } else throw new Error("Unknown administration action.");
  return {};
}
