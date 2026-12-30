const PLATFORM_APPS = ["cal", "checklist", "messaging", "walkie", "schedule", "kiosk", "forms", "drop", "boxoffice", "files", "email", "motivation", "sites", "signs",
  "planning", "meetings", "school", "flashcards", "projects", "albums", "resume", "money", "spaces", "home", "recipes", "inventory", "checkout", "letters", "shop", "cars", "focus", "countdowns", "guestbook", "memories", "games", "songs", "scoreboard", "serving", "booth", "document", "spreadsheet", "presentation", "pdf", "convert", "scanner", "compare", "photo", "palettes", "video", "audio", "podcast", "beats", "diagrams", "citations", "search"];
const PLATFORM_USER_PREFIX = "platform.user.";
const PLATFORM_PAUSED_KEY = "platform.paused";
const PLATFORM_AUDIT_PREFIX = "platform.audit.";
const PLATFORM_EXPORT_PREFIX = "platform.audit-export.";
const PLATFORM_MAINTENANCE_KEY = "platform.maintenance";
const PLATFORM_REQUEST_PREFIX = "platform.invite-request.";
const PLATFORM_INVITATION_REVIEWER = -1;
const PLATFORM_LAYOUT_MANAGER = -2;
// A mix combines two or more of the specialty levels, which are the ones outside Levels 1 to 4.
const PLATFORM_MIX = -3;
// An app administrator uses App manager, for the apps in account.adminApps only.
const PLATFORM_APP_ADMINISTRATOR = -4;
const PLATFORM_SPECIALTIES = [PLATFORM_INVITATION_REVIEWER, PLATFORM_LAYOUT_MANAGER, PLATFORM_APP_ADMINISTRATOR];
// The levels a page in Sites can be shared with.
const PLATFORM_LEVEL_NAMES = { 1: "Level 1", 2: "Level 2", 3: "Level 3", 4: "Level 4", [PLATFORM_INVITATION_REVIEWER]: "Invitation reviewer",
  [PLATFORM_LAYOUT_MANAGER]: "Layout manager", [PLATFORM_APP_ADMINISTRATOR]: "App administrator" };
const PLATFORM_INVITABLE = Object.fromEntries(PLATFORM_APPS.filter(app => app !== "search").map(app => [app, app + "Invited"]));

// Phones and computers keep separate settings. doPost sets this from what the browser reports, so it
// is a convenience, not a lock: only something turned off on both can't be opened another way.
let platformPhone_ = false;

// The phone value is stored beside the computer one. Until there is one, phones use the computer's.
function deviceRead_(store, key, phone = platformPhone_) {
  return (phone && store.getProperty(key + ".phone")) || store.getProperty(key);
}

// Saves a person's setting for the device they are using, and leaves the other device as it was.
function deviceSave_(store, key, value, original) {
  if (platformPhone_) store.setProperty(key + ".phone", value);
  else store.setProperties({ [key]: value, [key + ".phone"]: deviceRead_(store, key, true) || original });
}

const platformRestricted_ = (account, phone = platformPhone_) => (phone && account.restrictedPhone) || account.restricted || [];
const platformDeviceNames_ = phone => phone ? ["phones", "computer"] : ["computers", "phone"];

// One log entry when phones and computers match, and one for each when they differ.
function platformDeviceLog_(name, computer, phone) {
  return [...computer].sort().join() === [...phone].sort().join() ? { [name]: computer }
    : { [name + "Computer"]: computer, [name + "Phone"]: phone };
}

function platformRequestKey_(email, app) {
  return PLATFORM_REQUEST_PREFIX + emailDigest_(email.toLowerCase()) + "." + app;
}

function platformInvitationRequest_(email, action, value = {}) {
  const store = PropertiesService.getScriptProperties();
  if (action === "invite-request-list") {
    const account = JSON.parse(store.getProperty(platformUserKey_(email)) || "{}");
    const owner = checklistIsAdmin_(email);
    return { requests: Object.entries(PLATFORM_INVITABLE).map(([app, field]) => {
      const request = JSON.parse(store.getProperty(platformRequestKey_(email, app)) || "{}");
      return { app, status: owner || account[field] ? "granted" : request.status || "available",
        previouslyRejected: request.previouslyRejected === true || request.status === "declined" };
    }) };
  }
  const app = value.app;
  if (action !== "invite-request-create" || !Object.hasOwn(PLATFORM_INVITABLE, app)) throw new Error("Choose an invite-only app.");
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    platformAccess_(email, "login");
    const account = JSON.parse(store.getProperty(platformUserKey_(email)) || "{}");
    if (checklistIsAdmin_(email) || account[PLATFORM_INVITABLE[app]]) return { status: "granted" };
    const key = platformRequestKey_(email, app);
    const existing = JSON.parse(store.getProperty(key) || "{}");
    if (existing.status === "pending") return { status: "pending" };
    const note = calendarText_(value.note ?? "", 500);
    store.setProperty(key, JSON.stringify({ email, app, note, at: new Date().toISOString(), status: "pending",
      previouslyRejected: existing.previouslyRejected === true || existing.status === "declined" }));
    return { status: "pending" };
  } finally {
    lock.releaseLock();
  }
}

function platformAccountLevel_(account) {
  return Number.isInteger(account.adminLevel) ? account.adminLevel : account.administrator === true ? 1 : 0;
}

function platformAdminLevel_(email) {
  if (!email) return 0;
  if (checklistIsAdmin_(email)) return 5;
  const store = PropertiesService.getScriptProperties();
  const account = JSON.parse(store.getProperty(platformUserKey_(email)) || "{}");
  return account.banned || account.deleted ? 0 : platformAccountLevel_(account);
}

function platformSpecialties_(store, email, level) {
  if (level !== PLATFORM_MIX) return PLATFORM_SPECIALTIES.filter(specialty => specialty === level);
  const { mix } = JSON.parse(store.getProperty(platformUserKey_(email)) || "{}");
  return PLATFORM_SPECIALTIES.filter(specialty => mix?.includes(specialty));
}

function platformLevelList_() {
  return [1, 2, 3, 4, ...PLATFORM_SPECIALTIES].map(level => ({ level, name: PLATFORM_LEVEL_NAMES[level] }));
}

// What Sites may know about someone opening a page that is shared with certain people. They may
// have no CM Apps account. A mix counts as each of its levels.
function platformVisitor_(store, email) {
  const account = JSON.parse(store.getProperty(platformUserKey_(email)) || "{}");
  if (account.banned) return { blocked: true, levels: [] };
  const level = platformAdminLevel_(email);
  return { blocked: false, levels: level > 0 && level < 5 ? [level] : platformSpecialties_(store, email, level) };
}

function platformAdminApps_(store, email, specialties) {
  if (!specialties.includes(PLATFORM_APP_ADMINISTRATOR)) return [];
  const { adminApps } = JSON.parse(store.getProperty(platformUserKey_(email)) || "{}");
  return LAYOUT_PAGES.filter(app => adminApps?.includes(app));
}

function platformMix_(mix) {
  if (!Array.isArray(mix) || mix.length < 2 || new Set(mix).size !== mix.length ||
      !mix.every(specialty => PLATFORM_SPECIALTIES.includes(specialty))) {
    throw new Error("Choose two or more levels to mix.");
  }
  return PLATFORM_SPECIALTIES.filter(specialty => mix.includes(specialty));
}

function platformAppChoice_(apps) {
  if (!Array.isArray(apps) || !apps.length || !apps.every(app => LAYOUT_PAGES.includes(app))) {
    throw new Error("Choose at least one app for this app administrator.");
  }
  return LAYOUT_PAGES.filter(app => apps.includes(app));
}

function platformIsAdmin_(email) {
  return platformAdminLevel_(email) !== 0;
}
function platformAuditEntry_(actor, action, target = "", details = {}) {
  const at = new Date().toISOString();
  const id = at + "." + Utilities.getUuid();
  return { [PLATFORM_AUDIT_PREFIX + id]: JSON.stringify({ id, at, actor, action, target, details }) };
}

function platformAuditCsv_(entries) {
  const rows = [["Time (UTC)", "Administrator", "Action", "Target", "Details"],
    ...entries.map(entry => [entry.at, entry.actor, entry.action, entry.target, JSON.stringify(entry.details || {})])];
  return rows.map(row => row.map(value => {
    const cell = String(value ?? "");
    const literal = /^[\s\uFEFF]*[=+\-@]/.test(cell) ? "'" + cell : cell;
    return '"' + literal.replace(/"/g, '""') + '"';
  }).join(",")).join("\r\n");
}

function platformGoogleRequest_(url, token, options = {}) {
  return UrlFetchApp.fetch(url, { ...options, headers: { Authorization: "Bearer " + token },
    muteHttpExceptions: true, followRedirects: false });
}

function platformRequireDriveApi_(response) {
  const reason = JSON.parse(response.getContentText()).error?.errors?.[0]?.reason;
  if (reason === "accessNotConfigured" || reason === "SERVICE_DISABLED") {
    throw new Error("The Google Drive API must be enabled for CM Apps.");
  }
}

function platformExportAudit_(actor, value, store) {
  const token = value.driveToken;
  if (typeof token !== "string" || !/^[\w.-]{20,4096}$/.test(token)) throw new Error("Authorize Google Drive to export the log.");
  // The shared sign-in's Drive token carries no email permission, so ask Drive whose token it is.
  const identity = platformGoogleRequest_("https://www.googleapis.com/drive/v3/about?fields=user", token);
  if (identity.getResponseCode() !== 200) {
    platformRequireDriveApi_(identity);
    throw new Error("Google Drive could not confirm your account. Try again in a minute.");
  }
  const { user } = JSON.parse(identity.getContentText());
  if (user?.emailAddress?.toLowerCase() !== actor.toLowerCase()) {
    throw new Error("Choose the Google account you use to sign in to CM Apps.");
  }
  if (platformAdminLevel_(actor) < 4) throw new Error("Level 4 administrator access is required.");
  const records = store.getProperties();
  const keys = Object.keys(records).filter(key => key.startsWith(PLATFORM_AUDIT_PREFIX)).sort().reverse();
  const entries = keys.map(key => JSON.parse(records[key]));
  const at = new Date().toISOString();
  const name = "CM Apps administrator activity " + at.slice(0, 10);
  const boundary = "cm_" + Utilities.getUuid();
  const metadata = JSON.stringify({ name, mimeType: "application/vnd.google-apps.spreadsheet" });
  const upload = platformGoogleRequest_(
    "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id&ignoreDefaultVisibility=true",
    token, { method: "post", contentType: "multipart/related; boundary=" + boundary,
      payload: "--" + boundary + "\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n" + metadata +
        "\r\n--" + boundary + "\r\nContent-Type: text/csv; charset=UTF-8\r\n\r\n" +
        platformAuditCsv_(entries) + "\r\n--" + boundary + "--" });
  if (upload.getResponseCode() >= 300) {
    platformRequireDriveApi_(upload);
    throw new Error("Google Drive could not create the audit spreadsheet. Try authorizing Drive again.");
  }
  const { id } = JSON.parse(upload.getContentText());
  const recipients = Object.entries(store.getProperties()).filter(([key]) => key.startsWith(PLATFORM_USER_PREFIX))
    .map(([, json]) => JSON.parse(json))
    .filter(account => account.email && account.email.toLowerCase() !== actor.toLowerCase() &&
      !account.banned && !account.deleted && platformAccountLevel_(account) === 4)
    .map(account => account.email);
  const owner = Session.getEffectiveUser().getEmail();
  if (owner && owner.toLowerCase() !== actor.toLowerCase()) recipients.push(owner);
  const failed = [];
  for (const email of recipients) {
    if (platformAdminLevel_(email) < 4) continue;
    try {
      const permission = platformGoogleRequest_("https://www.googleapis.com/drive/v3/files/" + encodeURIComponent(id) +
        "/permissions?sendNotificationEmail=false", token, { method: "post", contentType: "application/json",
        payload: JSON.stringify({ type: "user", role: "reader", emailAddress: email }) });
      if (permission.getResponseCode() >= 300) failed.push(email);
    } catch {
      failed.push(email);
    }
  }
  const exported = { id, at, name, actor, count: entries.length, failed };
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    // Save the archive link before clearing only the entries included in this sheet.
    const link = () => store.setProperty(PLATFORM_EXPORT_PREFIX + id, JSON.stringify(exported));
    try { link(); }
    catch (error) {
      // With the shared store full, make room with an entry that is already in the sheet.
      if (failed.length || !keys.length) throw error;
      for (const key of keys.splice(0, 3)) store.deleteProperty(key);
      link();
    }
    if (!failed.length) {
      for (const key of keys) store.deleteProperty(key);
    }
  } finally {
    lock.releaseLock();
  }
  return { failed };
}

function platformUserKey_(email) {
  return PLATFORM_USER_PREFIX + emailDigest_(email.toLowerCase());
}

// Checks the sitewide switches, which also apply to people without an account.
function platformAvailable_(app, recovery) {
  const store = PropertiesService.getScriptProperties();
  const [here, other] = platformDeviceNames_(platformPhone_);
  const stop = (name, everywhere, both) => {
    throw Object.assign(new Error(both ? everywhere : name + " is turned off on " + here + ". You can still use it on a " + other + "."),
      { turnedOff: true });
  };
  const disabled = phone => deviceRead_(store, PLATFORM_MAINTENANCE_KEY, phone) === "true";
  if (disabled(platformPhone_) && !recovery?.()) {
    stop("CM Apps", "CM Apps is temporarily disabled.", disabled(!platformPhone_));
  }
  const paused = phone => platformPaused_(store, phone).includes(app);
  if (paused(platformPhone_)) stop("This app", "This app is temporarily unavailable.", paused(!platformPhone_));
}

function platformPaused_(store, phone) {
  return JSON.parse(deviceRead_(store, PLATFORM_PAUSED_KEY, phone) || "[]");
}

function platformAccess_(email, app, claims, action, includeRestricted = false) {
  const store = PropertiesService.getScriptProperties();
  const policy = email ? JSON.parse(store.getProperty(platformUserKey_(email)) || "{}") : {};
  if (policy.banned || policy.deleted) throw new Error("This CM Apps account is blocked.");
  if (claims && claims.generation !== policy.generation) throw new Error("Sign in again.");
  platformAvailable_(app, () => app === "login" && platformAdminLevel_(email) >= 3 &&
    (!claims || action === "account" || action === "signout" || action?.startsWith("platform-admin-")));
  if (!includeRestricted && platformRestricted_(policy).includes(app)) throw new Error("Your access to this app is temporarily restricted.");
  if (app === "search" && !platformSearchEligible_(email, claims)) {
    throw new Error("Search unlocks when you have access to at least three apps.");
  }
  if (Object.hasOwn(PLATFORM_INVITABLE, app) && policy[PLATFORM_INVITABLE[app]] !== true &&
      (!email || !checklistIsAdmin_(email))) {
    throw new Error("This app is invite-only. Request access from the CM Apps homepage.");
  }
  return policy;
}

function platformRegister_(email) {
  const store = PropertiesService.getScriptProperties();
  const key = platformUserKey_(email);
  if (store.getProperty(key)) return;
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    if (!store.getProperty(key)) store.setProperty(key, JSON.stringify({ email }));
  } finally {
    lock.releaseLock();
  }
}

function platformCanUse_(email, app, claims, includeRestricted = false) {
  try {
    platformAccess_(email, app, claims, undefined, includeRestricted);
    return true;
  } catch { return false; }
}

function platformAppAccess_(email, claims) {
  const appAccess = {}, appVisibility = {};
  for (const app of PLATFORM_APPS) {
    appAccess[app] = platformCanUse_(email, app, claims);
    appVisibility[app] = appAccess[app] || platformCanUse_(email, app, claims, true);
  }
  return { appAccess, appVisibility };
}

function platformSearchEligible_(email, claims) {
  let count = 0;
  for (const app of Object.keys(PLATFORM_INVITABLE)) {
    if (platformCanUse_(email, app, claims) && ++count === 3) return true;
  }
  return false;
}

function platformAdmin_(actor, action, value = {}) {
  if (typeof isChecklistApi_ !== "function" || !isChecklistApi_()) throw new Error("Administrator access is required.");
  const store = PropertiesService.getScriptProperties();
  if (action === "platform-admin-audit-export") {
    if (platformAdminLevel_(actor) < 4) throw new Error("Level 4 administrator access is required.");
    return platformExportAudit_(actor, value, store);
  }
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const level = platformAdminLevel_(actor);
    const owner = level === 5;
    const specialties = platformSpecialties_(store, actor, level);
    const reviewer = specialties.includes(PLATFORM_INVITATION_REVIEWER);
    const layoutManager = specialties.includes(PLATFORM_LAYOUT_MANAGER);
    const adminApps = platformAdminApps_(store, actor, specialties);
    const appManager = action.startsWith("platform-admin-app-settings");
    if (!level) throw new Error("Administrator access is required.");
    const maintenance = phone => deviceRead_(store, PLATFORM_MAINTENANCE_KEY, phone) === "true";
    if (maintenance(platformPhone_) && level < 3) throw new Error("CM Apps is temporarily disabled.");
    if (level < 0 && action !== "platform-admin-list" && !(reviewer && action === "platform-admin-invite-request") &&
        !(layoutManager && action.startsWith("platform-admin-layout")) && !(adminApps.length && appManager)) {
      throw new Error(level === PLATFORM_MIX ? "Your administrator level can’t do this." : reviewer
        ? "Invitation reviewers can only review invitation requests." : layoutManager
        ? "Layout managers can only use Layout manager." : "App administrators can only use App manager.");
    }
    if (level < 0 && !reviewer && action === "platform-admin-list") {
      store.setProperties(platformAuditEntry_(actor, layoutManager ? "Opened Layout manager" : "Opened App manager"));
      return { ...(layoutManager && { layoutManager }), ...(adminApps.length && { adminApps }) };
    }
    if (appManager) {
      if (level < 4 && !adminApps.includes(value.app)) throw new Error("Only Level 4 and this app’s administrators can change its settings.");
      return layoutAppAdmin_(store, actor, action, value);
    }
    if (action === "platform-admin-maintenance") {
      if (level < 4) throw new Error("Level 4 administrator access is required.");
      if (typeof value.disabled !== "boolean") throw new Error("Choose a valid system status.");
      if (![undefined, "computer", "phone"].includes(value.device)) throw new Error("Choose computers or phones.");
      const next = phone => String(value.device === (phone ? "computer" : "phone") ? maintenance(phone) : value.disabled);
      store.setProperties({ [PLATFORM_MAINTENANCE_KEY]: next(false), [PLATFORM_MAINTENANCE_KEY + ".phone"]: next(true),
        ...platformAuditEntry_(actor, (value.disabled ? "Disabled CM Apps" : "Re-enabled CM Apps") +
          (value.device ? " on " + value.device + "s" : "")) });
      return {};
    }
    if (action.startsWith("platform-admin-layout")) {
      if (level < 4 && !layoutManager) throw new Error("Only Level 4 and layout managers can change the design.");
      return layoutAdmin_(store, actor, action, value);
    }
    if (action.startsWith("platform-admin-announcement")) {
      const needed = action === "platform-admin-announcement-off" ? 3 : 4;
      if (level < needed) throw new Error("Level " + needed + " administrator access is required.");
      return announcementAdmin_(store, actor, action, value);
    }
    if (action.startsWith("platform-admin-suggestion")) {
      if (level < 4) throw new Error("Level 4 administrator access is required.");
      return suggestionAdmin_(store, actor, action, value);
    }
    if (action === "platform-admin-audit-exports") {
      if (level < 4) throw new Error("Level 4 administrator access is required.");
      return { exports: Object.entries(store.getProperties()).filter(([key]) => key.startsWith(PLATFORM_EXPORT_PREFIX))
        .map(([, json]) => JSON.parse(json)).sort((a, b) => b.at.localeCompare(a.at)) };
    }
    if (action === "platform-admin-audit") {
      if (level < 4) throw new Error("Level 4 administrator access is required.");
      const records = store.getProperties();
      const keys = Object.keys(records).filter(key => key.startsWith(PLATFORM_AUDIT_PREFIX) &&
        (!value.before || key < PLATFORM_AUDIT_PREFIX + value.before)).sort().reverse();
      const entries = keys.slice(0, 30).map(key => JSON.parse(records[key]));
      platformLogView_(store, actor, "Viewed audit log");
      return { entries, next: keys.length > 30 ? entries[entries.length - 1].id : null };
    }
    if (action === "platform-admin-list") {
      const records = store.getProperties();
      const invitationRequests = Object.entries(records)
        .filter(([key]) => key.startsWith(PLATFORM_REQUEST_PREFIX))
        .map(([, json]) => JSON.parse(json))
        .filter(request => request.status === "pending")
        .sort((a, b) => a.at.localeCompare(b.at));
      if (reviewer) {
        store.setProperties(platformAuditEntry_(actor, "Opened invitation requests"));
        return { reviewer, ...(layoutManager && { layoutManager }), ...(adminApps.length && { adminApps }), invitationRequests };
      }
      const accounts = new Map();
      for (const [key, json] of Object.entries(records)) {
        if (key.startsWith(CHECKLIST_ACTIVITY_PREFIX) || key.startsWith("messaging.session.")) {
          const { email, lastSignIn } = JSON.parse(json);
          const id = email.toLowerCase();
          accounts.set(id, { email, lastSignIn: Math.max(lastSignIn || 0, accounts.get(id)?.lastSignIn || 0) });
        }
      }
      for (const [key, json] of Object.entries(records)) {
        if (key.startsWith(PLATFORM_USER_PREFIX)) {
          const policy = JSON.parse(json);
          const id = policy.email.toLowerCase();
          accounts.set(id, { ...accounts.get(id), ...policy });
        }
      }
      platformLogView_(store, actor, "Opened user management");
      return { owner, level, ...(owner && { storage: platformStorage_(records) }), maintenance: maintenance(false), maintenancePhone: maintenance(true),
        ...(level >= 2 && { invitationRequests }), ...(level >= 3 && { announcements: announcementsRead_(store) }),
        ...(level >= 4 && { suggestions: suggestionsRead_(records) }),
        accounts: [...accounts.values()].filter(account => !checklistIsAdmin_(account.email))
        .map(({ generation, ...account }) => ({ ...account, adminLevel: platformAccountLevel_(account),
          searchEligible: platformSearchEligible_(account.email), rejectedApps: platformRejectedApps_(records, account.email) }))
        .sort((a, b) => a.email.localeCompare(b.email)), paused: platformPaused_(store, false),
        pausedPhone: platformPaused_(store, true) };
    }
    if (action === "platform-admin-pause") {
      if (level < 2) throw new Error("Level 2 administrator access is required.");
      const previous = platformPaused_(store, false);
      const previousPhone = platformPaused_(store, true);
      const paused = platformValidateApps_(value.apps);
      // An Administration page left open from before phones had their own list sends only one.
      const pausedPhone = value.phoneApps !== undefined ? platformValidateApps_(value.phoneApps)
        : store.getProperty(PLATFORM_PAUSED_KEY + ".phone") ? previousPhone : null;
      // Level 3 and higher can turn off more, and Level 2 can save around those.
      const tooMany = (next, before) => next.length > 2 && next.some(app => !before.includes(app));
      if (level < 3 && (tooMany(paused, previous) || tooMany(pausedPhone || [], previousPhone))) {
        throw new Error("You can disable up to two apps at a time on computers, and up to two on phones.");
      }
      store.setProperties({ [PLATFORM_PAUSED_KEY]: JSON.stringify(paused),
        ...(pausedPhone && { [PLATFORM_PAUSED_KEY + ".phone"]: JSON.stringify(pausedPhone) }),
        ...platformAuditEntry_(actor, "Changed app availability", "",
          { ...platformDeviceLog_("previous", previous, previousPhone), ...platformDeviceLog_("paused", paused, pausedPhone || paused) }) });
      return {};
    }
    if (action === "platform-admin-clear-all-rejections") {
      if (level < 4) throw new Error("Level 4 administrator access is required.");
      const updates = {};
      for (const [key, json] of Object.entries(store.getProperties())) {
        if (!key.startsWith(PLATFORM_REQUEST_PREFIX)) continue;
        const cleared = platformClearedRejection_(json);
        if (cleared) updates[key] = cleared;
      }
      const cleared = Object.keys(updates).length;
      store.setProperties({ ...updates, ...platformAuditEntry_(actor, "Cleared all invitation rejections", "", { cleared }) });
      return { cleared };
    }
    const email = typeof value.email === "string" ? value.email.trim() : "";
    if (email.length > 254 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email) ||
        checklistIsAdmin_(email)) throw new Error("Choose a valid email other than the owner.");
    const key = platformUserKey_(email);
    const account = JSON.parse(store.getProperty(key) || JSON.stringify({ email }));
    const targetLevel = platformAccountLevel_(account);
    if (email.toLowerCase() === actor.toLowerCase()) {
      throw new Error("You can’t manage your own account in Administration.");
    }
    if (level === 1 && targetLevel !== 0) throw new Error("Level 1 administrators can’t manage other administrators.");
    if (!owner && !reviewer && targetLevel >= level) {
      throw new Error("You can only manage administrator accounts below your level.");
    }
    if (action === "platform-admin-role") {
      const nextLevel = value.level;
      if (!Number.isInteger(nextLevel) || nextLevel < PLATFORM_APP_ADMINISTRATOR || nextLevel > 4) {
        throw new Error("Choose a valid administrator role.");
      }
      if (level < 4) throw new Error("Level 4 administrator access is required.");
      if (!owner && (targetLevel > 2 || nextLevel > 2)) {
        throw new Error("Only the owner can give, change or remove Level 3 or 4.");
      }
      if (nextLevel && (account.banned || account.deleted)) throw new Error("Choose an active account.");
      const mix = nextLevel === PLATFORM_MIX ? platformMix_(value.mix) : undefined;
      const adminApps = nextLevel === PLATFORM_APP_ADMINISTRATOR || mix?.includes(PLATFORM_APP_ADMINISTRATOR)
        ? platformAppChoice_(value.adminApps) : undefined;
      account.adminLevel = nextLevel;
      delete account.mix;
      delete account.adminApps;
      if (mix) account.mix = mix;
      if (adminApps) account.adminApps = adminApps;
      delete account.administrator;
      store.setProperties({ [key]: JSON.stringify(account), ...platformAuditEntry_(actor,
        nextLevel ? "Set administrator level" : "Revoked administrator access", account.email,
        { previousLevel: targetLevel, level: nextLevel, ...(mix && { mix }), ...(adminApps && { adminApps }) }) });
      return {};
    }
    if (action === "platform-admin-invite-request") {
      if (!reviewer && level < 2) throw new Error("Level 2 administrator access is required.");
      if (!Object.hasOwn(PLATFORM_INVITABLE, value.app) || !["approve", "decline"].includes(value.decision)) {
        throw new Error("Choose a valid request decision.");
      }
      if (account.banned || account.deleted) throw new Error("This account is blocked.");
      const requestKey = platformRequestKey_(account.email, value.app);
      const request = JSON.parse(store.getProperty(requestKey) || "{}");
      if (request.status !== "pending") throw new Error("This request has already been handled.");
      const approved = value.decision === "approve";
      const updates = { [requestKey]: JSON.stringify({ ...request, status: approved ? "granted" : "declined",
        previouslyRejected: request.previouslyRejected === true || !approved }) };
      if (approved) {
        account[PLATFORM_INVITABLE[value.app]] = true;
        updates[key] = JSON.stringify(account);
      }
      store.setProperties({ ...updates, ...platformAuditEntry_(actor,
        approved ? "Approved invitation request" : "Declined invitation request", account.email, { app: value.app }) });
    } else if (action === "platform-admin-invites") {
      if (level < 2) throw new Error("Level 2 administrator access is required.");
      if (account.deleted) throw new Error("This account has been deleted.");
      const updates = platformUpdateInvites_(account, value, level);
      store.setProperties({ [key]: JSON.stringify(account), ...platformInvitationUpdates_(store, account, updates),
        ...platformAuditEntry_(actor, "Changed app invitations", account.email, updates) });
    } else if (action === "platform-admin-access") {
      if (account.deleted) throw new Error("This account has been deleted.");
      if (typeof value.banned !== "boolean") throw new Error("Choose an account status.");
      if (level < 4 && value.banned !== Boolean(account.banned)) throw new Error("Level 4 administrator access is required to ban or unban users.");
      const invites = platformUpdateInvites_(account, value, level);
      account.restricted = platformValidateApps_(value.apps);
      if (value.phoneApps !== undefined) account.restrictedPhone = platformValidateApps_(value.phoneApps);
      if (value.banned && !account.banned) account.generation = Utilities.getUuid();
      account.banned = value.banned;
      store.setProperties({ [key]: JSON.stringify(account), ...platformInvitationUpdates_(store, account, invites), ...platformAuditEntry_(actor, "Changed user access", account.email, {
        banned: account.banned,
        ...platformDeviceLog_("restricted", platformRestricted_(account, false), platformRestricted_(account, true)), ...invites
      }) });
    } else if (action === "platform-admin-delete") {
      if (!owner) throw new Error("Only the owner can delete users.");
      if (value.confirm !== account.email) throw new Error("Type the account email to confirm deletion.");
      account.deleted = account.banned = true;
      account.adminLevel = 0;
      delete account.administrator;
      account.generation = Utilities.getUuid();
      store.setProperties({ [key]: JSON.stringify(account), ...platformAuditEntry_(actor, "Deleted account", account.email) });
      platformDeletePrivateData_(store, account.email);
    } else if (action === "platform-admin-allow-recreation") {
      if (!owner) throw new Error("Only the owner can allow account recreation.");
      if (!account.deleted) throw new Error("Choose a deleted account.");
      platformDeletePrivateData_(store, account.email);
      const fresh = { email: account.email, generation: Utilities.getUuid() };
      store.setProperties({ [key]: JSON.stringify(fresh),
        ...platformAuditEntry_(actor, "Allowed account recreation", account.email) });
    } else if (action === "platform-admin-clear-rejections") {
      if (level < 3) throw new Error("Level 3 administrator access is required.");
      if (value.app !== undefined && !Object.hasOwn(PLATFORM_INVITABLE, value.app)) throw new Error("Choose an invite-only app.");
      const updates = {};
      for (const app of value.app ? [value.app] : Object.keys(PLATFORM_INVITABLE)) {
        const requestKey = platformRequestKey_(account.email, app);
        const cleared = platformClearedRejection_(store.getProperty(requestKey));
        if (cleared) updates[requestKey] = cleared;
      }
      const cleared = Object.keys(updates).map(requestKey => requestKey.slice(requestKey.lastIndexOf(".") + 1));
      store.setProperties({ ...updates, ...platformAuditEntry_(actor, "Cleared invitation rejections", account.email,
        { apps: cleared }) });
    } else if (action === "platform-admin-revoke") {
      account.generation = Utilities.getUuid();
      store.setProperties({ [key]: JSON.stringify(account), ...platformAuditEntry_(actor, "Revoked sessions", account.email) });
    } else throw new Error("Unknown administration action.");
    return {};
  } finally {
    lock.releaseLock();
  }
}

// Being invited to a file or event also grants its app. An administrator's ban, restriction,
// decline or removed invitation still wins. The caller must hold the script lock.
function platformAutoInvite_(store, actor, emails, app, details = {}) {
  const field = PLATFORM_INVITABLE[app];
  for (const email of emails) {
    if (checklistIsAdmin_(email)) continue;
    const key = platformUserKey_(email);
    const account = JSON.parse(store.getProperty(key) || JSON.stringify({ email }));
    if (account[field] || account.banned || account.deleted ||
        [false, true].every(phone => platformRestricted_(account, phone).includes(app))) continue;
    const requestKey = platformRequestKey_(email, app);
    const request = JSON.parse(store.getProperty(requestKey) || "null");
    // Only an administrator removing an invitation leaves a blank status with no app name.
    if (request && (request.status === "declined" || (!request.status && !request.app))) continue;
    account[field] = true;
    const updates = { [key]: JSON.stringify(account) };
    if (request) updates[requestKey] = JSON.stringify({ ...request, status: "granted" });
    store.setProperties({ ...updates, ...platformAuditEntry_(actor, "Automatic app invitation", account.email, { app, ...details }) });
  }
}

// Live file owners send their editors here, so each one can open the app.
function platformShareInvite_(claims, value) {
  const emails = value?.emails;
  if (!Array.isArray(emails) || !emails.length || emails.length > 20 || emails.some(email =>
    typeof email !== "string" || email.length > 254 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email))) {
    throw new Error("Enter valid editor emails.");
  }
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    platformAutoInvite_(PropertiesService.getScriptProperties(), claims.email,
      [...new Set(emails.map(email => email.toLowerCase()))], claims.app);
  } finally {
    lock.releaseLock();
  }
  return {};
}

// Opening the link to a live file, game or walkie-talkie channel grants its app. Ask its server whether it
// exists first, so a made-up link opens nothing. A Group Space's channel is only for the space's members.
function platformLinkInvite_(claims, value) {
  const { target, live, space } = value || {};
  const id = target === "walkie" && space ? space : live;
  if (!["document", "spreadsheet", "presentation", "games", "walkie"].includes(target) || !/^[a-f0-9-]{36}$/.test(id || "")) {
    throw new Error("This link is invalid.");
  }
  if (platformCanUse_(claims.email, target, claims)) return {};
  if (target === "walkie" && space) {
    platformAccess_(claims.email, "spaces", claims);
    spaceRequire_(spaceGet_(PropertiesService.getScriptProperties(), id), claims.email);
  } else {
    const server = { games: "https://play.charlesmaus.com/room/", walkie: "https://walkie-api.charlesmaus.com/channel/" }[target] || "https://live.charlesmaus.com/" + target + "/";
    const code = UrlFetchApp.fetch(server + id, { muteHttpExceptions: true, followRedirects: false }).getResponseCode();
    if (code === 404) throw new Error({ games: "This game is no longer available. Ask for a new link.", walkie: "This channel is no longer available. Ask for a new link." }[target]
      || "This shared file is no longer available. Ask the owner for a new link.");
    if (code !== 204) throw new Error("Could not check this link. Try again.");
  }
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    platformAutoInvite_(PropertiesService.getScriptProperties(), claims.email, [claims.email], target, { link: true });
  } finally {
    lock.releaseLock();
  }
  // Explains a ban, restriction, decline or removed invitation.
  platformAccess_(claims.email, target, claims);
  return {};
}

function platformClearedRejection_(json) {
  const request = JSON.parse(json || "{}");
  if (request.previouslyRejected !== true && request.status !== "declined") return null;
  return JSON.stringify({ ...request, status: request.status === "declined" ? "" : request.status, previouslyRejected: false });
}

function platformRejectedApps_(records, email) {
  return Object.keys(PLATFORM_INVITABLE).filter(app => {
    const json = records[platformRequestKey_(email, app)];
    return Boolean(json && platformClearedRejection_(json));
  });
}

function platformInvitationUpdates_(store, account, updates) {
  return Object.fromEntries(Object.entries(PLATFORM_INVITABLE)
    .filter(([, field]) => Object.hasOwn(updates, field))
    .map(([app, field]) => {
      const key = platformRequestKey_(account.email, app);
      const previous = JSON.parse(store.getProperty(key) || "{}");
      return [key, JSON.stringify({ status: updates[field] ? "granted" : "",
        previouslyRejected: previous.previouslyRejected === true || previous.status === "declined" })];
    }));
}

function platformUpdateInvites_(account, value, level) {
  const updates = {};
  for (const invite of Object.values(PLATFORM_INVITABLE)) {
    if (typeof value[invite] !== "boolean" || value[invite] === Boolean(account[invite])) continue;
    if (level < (value[invite] ? 2 : 3)) throw new Error("Your level cannot change this invitation.");
    updates[invite] = account[invite] = value[invite];
  }
  return updates;
}

function platformValidateApps_(apps) {
  if (!Array.isArray(apps) || apps.length > PLATFORM_APPS.length || apps.some(app => !PLATFORM_APPS.includes(app))) {
    throw new Error("Choose valid apps.");
  }
  return [...new Set(apps)];
}

// The owner can still open Administration when the shared store is full, because exporting the activity
// log there is how to make room. Nobody else gets in without being logged.
function platformLogView_(store, actor, action) {
  try { store.setProperties(platformAuditEntry_(actor, action)); }
  catch (error) { if (!checklistIsAdmin_(actor)) throw error; }
}

// How much of the store that every app shares is in use. Google allows 500 KB.
function platformStorage_(records) {
  const used = Utilities.newBlob(Object.entries(records).flat().join("")).getBytes().length;
  return { used, limit: 500000 };
}

function platformDeletePrivateData_(store, email) {
  const normalized = email.toLowerCase();
  // Records in the storage service go first, so if it can't be reached, nothing is half deleted.
  // Boards shared with a Group Space stay with the space.
  const records = store.getProperties();
  const boards = projectBoards_(records).filter(board => board.owner === normalized && !board.space);
  cloudStore_().update({ removePrefix: [flashcardsPrefix_(normalized), carPrefix_(normalized), palettesPrefix_(normalized), memoriesPrefix_(normalized), memoryPhotosPrefix_(normalized), checkoutPrefix_(normalized), inventoryPrefix_(normalized), meetingPrefix_(normalized), letterPrefix_(normalized), letterTextPrefix_(normalized), resumePrefix_(normalized), schoolPrefix_(normalized), schoolFormulasKey_(normalized), recipePrefix_(normalized), shoppingKey_(normalized),
    ...boards.map(board => projectCardPrefix_(board.id))] });
  schoolForget_(normalized);
  const addresses = [...new Set([email, normalized])];
  const exact = addresses.flatMap(address => [checklistKey_(address), checklistActivityKey_(address), inboxKey_(address),
    "messaging.session." + emailDigest_(address), "preferences." + emailDigest_(address), "preferences." + emailDigest_(address) + ".phone"]);
  const prefixes = addresses.flatMap(address => [calendarPrefix_(address), "messaging.poll." + emailDigest_(address) + "."]);
  exact.push(...["theme.", "confetti.", "sidebar.", "money-preferences."].flatMap(name =>
    [name + emailDigest_(normalized), name + emailDigest_(normalized) + ".phone"]), "motivation." + emailDigest_(normalized),
    announcementsSeenKey_(normalized), focusKey_(normalized), countdownsKey_(normalized));
  prefixes.push("motivation." + emailDigest_(normalized) + ".tasks.");
  exact.push(...Object.keys(PLATFORM_INVITABLE).map(app => platformRequestKey_(email, app)));
  prefixes.push(inventoryPrefix_(email));
  prefixes.push(planningPrefix_(normalized), everydayPrefix_(normalized), suggestionPrefix_(normalized));
  exact.push(...boards.map(board => projectKey_(board.id)));
  for (const [key, json] of Object.entries(records)) {
    if (exact.includes(key) || prefixes.some(prefix => key.startsWith(prefix))) store.deleteProperty(key);
    else if (key.startsWith("calendar.invite.")) {
      const invite = JSON.parse(json);
      if (invite.email === normalized || invite.owner.toLowerCase() === normalized) store.deleteProperty(key);
    }
  }
}
