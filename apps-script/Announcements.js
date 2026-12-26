// Announcements that Level 4 administrators and the owner send to everyone from Administration. A banner stays at the top of
// every app until someone turns it off. A popup shows until each person acknowledges it.
const ANNOUNCEMENTS_KEY = "platform.announcements";
const ANNOUNCEMENTS_SEEN_PREFIX = "platform.announcements-seen.";
const ANNOUNCEMENT_KINDS = ["banner", "popup"];
const ANNOUNCEMENT_LENGTH = 1000;
const ANNOUNCEMENTS_AT_ONCE = 5;
// Script Properties hold at most 9 KB per value.
const ANNOUNCEMENTS_BYTES = 8900;
// A popup's picture is in the storage service as base64, cut into pieces that fit its limit for one
// value. The service shows pictures to browsers itself, at /picture/ and the picture's id.
const ANNOUNCEMENT_PICTURES = "announcements.picture.";
const ANNOUNCEMENT_PICTURE_BYTES = 4000000;
const ANNOUNCEMENT_PICTURE_PIECE = 1000000;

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
  return popups.filter(({ id }) => !seen.includes(id)).map(({ id, text, picture }) => ({ id, text, ...(picture && { picture }) }));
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

function announcementText_(value, name = "Announcements", limit = ANNOUNCEMENT_LENGTH) {
  const text = typeof value === "string" ? value.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f]/g, " ").trim() : "";
  if (!text || text.length > limit) throw new Error(name + " must be 1 to " + limit + " characters.");
  return text;
}

// Checks a new picture. The storage service checks that it really is a picture when it shows it.
function announcementPicture_(value) {
  const { data, alt = "", width, height } = value;
  const side = number => Number.isInteger(number) && number > 0 && number <= 10000;
  if (typeof data !== "string" || !data || data.length % 4 || !/^(\/9j\/|iVBORw0KGgo|R0lGOD|UklGR)/.test(data) ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(data) || !side(width) || !side(height)) throw new Error("Choose a JPEG, PNG, WebP or GIF picture.");
  if (data.length > Math.ceil(ANNOUNCEMENT_PICTURE_BYTES / 3) * 4) throw new Error("This picture is too large. Choose one under 4 MB.");
  return { data, picture: { id: Utilities.getUuid(), alt: announcementAlt_(alt), width, height } };
}

function announcementAlt_(alt) {
  if (typeof alt !== "string" || alt.length > 150) throw new Error("The picture’s description must be 150 characters or fewer.");
  return alt.replace(/[\u0000-\u001f]/g, " ").trim();
}

function announcementPictureSave_({ data, picture }) {
  const pieces = {};
  for (let start = 0; start < data.length; start += ANNOUNCEMENT_PICTURE_PIECE) {
    pieces[ANNOUNCEMENT_PICTURES + picture.id + "." + start / ANNOUNCEMENT_PICTURE_PIECE] = data.slice(start, start + ANNOUNCEMENT_PICTURE_PIECE);
  }
  cloudStore_().setProperties(pieces);
}

// The announcement has already changed, so a leftover picture that nothing shows isn't worth an error.
function announcementPictureRemove_(picture) {
  if (!picture) return;
  try { cloudStore_().update({ removePrefix: [ANNOUNCEMENT_PICTURES + picture.id + "."] }); } catch { /* Nothing shows it. */ }
}

// The caller holds the script lock and has checked the actor's level.
function announcementAdmin_(store, actor, action, value) {
  const active = announcementsRead_(store);
  if (["platform-admin-announcement-send", "platform-admin-announcement-edit"].includes(action)) {
    if (!ANNOUNCEMENT_KINDS.includes(value.kind)) throw new Error("Choose a banner or a popup.");
    const text = announcementText_(value.text);
    const editing = action.endsWith("edit");
    const announcement = editing ? active.find(({ id }) => id === value.id)
      : { id: Utilities.getUuid(), at: new Date().toISOString() };
    if (!announcement) throw new Error("This announcement is already off.");
    if (!editing && active.length >= ANNOUNCEMENTS_AT_ONCE) throw new Error("You can have up to " + ANNOUNCEMENTS_AT_ONCE + " announcements at once. Turn one off first.");
    // Only popups have pictures. A picture without data keeps the one that is there.
    const before = announcement.picture;
    const added = value.kind === "popup" && value.picture?.data ? announcementPicture_(value.picture) : null;
    const picture = added ? added.picture
      : value.kind === "popup" && value.picture && before ? { ...before, alt: announcementAlt_(value.picture.alt ?? before.alt) } : undefined;
    // Keeps its id when edited, so a popup doesn't come back for people who already acknowledged it.
    Object.assign(announcement, { kind: value.kind, text, picture });
    if (!editing) active.push(announcement);
    const next = JSON.stringify(active);
    if (Utilities.newBlob(next).getBytes().length > ANNOUNCEMENTS_BYTES) {
      throw new Error("Your announcements are too long together. Shorten this one, or turn another one off.");
    }
    if (added) announcementPictureSave_(added);
    store.setProperties({ [ANNOUNCEMENTS_KEY]: next,
      ...platformAuditEntry_(actor, editing ? "Edited an announcement" : "Sent an announcement", "",
        { kind: value.kind, message: text, ...(picture && { picture: true }) }) });
    if (before && before.id !== picture?.id) announcementPictureRemove_(before);
  } else if (action === "platform-admin-announcement-off") {
    const ended = active.find(({ id }) => id === value.id);
    if (!ended) throw new Error("This announcement is already off.");
    store.setProperties({ [ANNOUNCEMENTS_KEY]: JSON.stringify(active.filter(item => item !== ended)),
      ...platformAuditEntry_(actor, "Turned off an announcement", "", { kind: ended.kind, message: ended.text }) });
    announcementPictureRemove_(ended.picture);
  } else throw new Error("Unknown administration action.");
  return {};
}
