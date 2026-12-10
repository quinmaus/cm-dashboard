const PLATFORM_APPS = ["cal", "checklist", "messaging", "schedule", "files", "email", "motivation"];
const PLATFORM_USER_PREFIX = "platform.user.";
const PLATFORM_PAUSED_KEY = "platform.paused";
const PLATFORM_AUDIT_PREFIX = "platform.audit.";

function platformIsAdmin_(email) {
  if (checklistIsAdmin_(email)) return true;
  const store = PropertiesService.getScriptProperties();
  const account = JSON.parse(store.getProperty(platformUserKey_(email)) || "{}");
  return account.administrator === true && !account.banned && !account.deleted;
}

function platformAuditEntry_(actor, action, target = "", details = {}) {
  const at = new Date().toISOString();
  const id = at + "." + Utilities.getUuid();
  return { [PLATFORM_AUDIT_PREFIX + id]: JSON.stringify({ id, at, actor, action, target, details }) };
}

function platformUserKey_(email) {
  return PLATFORM_USER_PREFIX + emailDigest_(email.toLowerCase());
}

function platformAccess_(email, app, claims) {
  const store = PropertiesService.getScriptProperties();
  const policy = email ? JSON.parse(store.getProperty(platformUserKey_(email)) || "{}") : {};
  if (policy.banned || policy.deleted) throw new Error("This CM Apps account is blocked.");
  if (claims && claims.generation !== policy.generation) throw new Error("Sign in again.");
  if (JSON.parse(store.getProperty(PLATFORM_PAUSED_KEY) || "[]").includes(app)) {
    throw new Error("This app is temporarily unavailable.");
  }
  if (app === "email" && policy.emailInvited !== true && (!email || !checklistIsAdmin_(email))) {
    throw new Error("Email is invite-only. Ask the CM Apps administrator for access.");
  }
  if (app === "motivation" && policy.motivationInvited !== true && (!email || !checklistIsAdmin_(email))) {
    throw new Error("Motivation is invite-only. Ask the CM Apps administrator for access.");
  }
  if (policy.restricted?.includes(app)) throw new Error("Your account does not have access to this app.");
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

function platformAdmin_(actor, action, value = {}) {
  if (typeof isChecklistApi_ !== "function" || !isChecklistApi_()) throw new Error("Administrator access is required.");
  const store = PropertiesService.getScriptProperties();
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const owner = checklistIsAdmin_(actor);
    if (!platformIsAdmin_(actor)) throw new Error("Administrator access is required.");
    if (action === "platform-admin-audit") {
      if (!owner) throw new Error("Only the owner can view the audit log.");
      const records = store.getProperties();
      const keys = Object.keys(records).filter(key => key.startsWith(PLATFORM_AUDIT_PREFIX) &&
        (!value.before || key < PLATFORM_AUDIT_PREFIX + value.before)).sort().reverse();
      const entries = keys.slice(0, 30).map(key => JSON.parse(records[key]));
      store.setProperties(platformAuditEntry_(actor, "Viewed audit log"));
      return { entries, next: keys.length > 30 ? entries[entries.length - 1].id : null };
    }
    if (action === "platform-admin-list") {
      const accounts = new Map();
      for (const [key, json] of Object.entries(store.getProperties())) {
        if (key.startsWith(CHECKLIST_ACTIVITY_PREFIX) || key.startsWith("messaging.session.")) {
          const { email, lastSignIn } = JSON.parse(json);
          const id = email.toLowerCase();
          accounts.set(id, { email, lastSignIn: Math.max(lastSignIn || 0, accounts.get(id)?.lastSignIn || 0) });
        }
      }
      for (const [key, json] of Object.entries(store.getProperties())) {
        if (key.startsWith(PLATFORM_USER_PREFIX)) {
          const policy = JSON.parse(json);
          const id = policy.email.toLowerCase();
          accounts.set(id, { ...accounts.get(id), ...policy });
        }
      }
      store.setProperties(platformAuditEntry_(actor, "Opened user management"));
      return { owner, accounts: [...accounts.values()].filter(account => !checklistIsAdmin_(account.email))
        .sort((a, b) => a.email.localeCompare(b.email)), paused: JSON.parse(store.getProperty(PLATFORM_PAUSED_KEY) || "[]") };
    }
    if (action === "platform-admin-pause") {
      const paused = platformValidateApps_(value.apps);
      const previous = JSON.parse(store.getProperty(PLATFORM_PAUSED_KEY) || "[]");
      store.setProperties({ [PLATFORM_PAUSED_KEY]: JSON.stringify(paused),
        ...platformAuditEntry_(actor, "Changed app availability", "", { previous, paused }) });
      return {};
    }
    const email = typeof value.email === "string" ? value.email.trim() : "";
    if (email.length > 254 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email) ||
        checklistIsAdmin_(email)) throw new Error("Choose a valid email other than the owner.");
    const key = platformUserKey_(email);
    const account = JSON.parse(store.getProperty(key) || JSON.stringify({ email }));
    if (!owner && (account.administrator || email.toLowerCase() === actor.toLowerCase())) {
      throw new Error("Only the owner can manage administrator accounts.");
    }
    if (action === "platform-admin-role") {
      if (!owner) throw new Error("Only the owner can manage administrator roles.");
      if (typeof value.administrator !== "boolean") throw new Error("Choose an administrator role.");
      if (value.administrator && (account.banned || account.deleted)) throw new Error("Choose an active account.");
      account.administrator = value.administrator;
      store.setProperties({ [key]: JSON.stringify(account), ...platformAuditEntry_(actor,
        account.administrator ? "Granted administrator access" : "Revoked administrator access", account.email) });
      return {};
    }
    if (action === "platform-admin-access") {
      if (account.deleted) throw new Error("This account has been deleted.");
      if (typeof value.banned !== "boolean") throw new Error("Choose an account status.");
      account.restricted = platformValidateApps_(value.apps);
      if (value.banned && !account.banned) account.generation = Utilities.getUuid();
      if (typeof value.motivationInvited === "boolean") account.motivationInvited = value.motivationInvited;
      account.banned = value.banned;
      if (typeof value.emailInvited === "boolean") account.emailInvited = value.emailInvited;
      store.setProperties({ [key]: JSON.stringify(account), ...platformAuditEntry_(actor, "Changed user access", account.email, {
        banned: account.banned, restricted: account.restricted, emailInvited: Boolean(account.emailInvited),
        motivationInvited: Boolean(account.motivationInvited)
      }) });
    } else if (action === "platform-admin-delete") {
      if (value.confirm !== account.email) throw new Error("Type the account email to confirm deletion.");
      account.deleted = account.banned = true;
      account.administrator = false;
      account.generation = Utilities.getUuid();
      store.setProperties({ [key]: JSON.stringify(account), ...platformAuditEntry_(actor, "Deleted account", account.email) });
      platformDeletePrivateData_(store, account.email);
    } else if (action === "platform-admin-revoke") {
      account.generation = Utilities.getUuid();
      store.setProperties({ [key]: JSON.stringify(account), ...platformAuditEntry_(actor, "Revoked sessions", account.email) });
    } else throw new Error("Unknown administration action.");
    return {};
  } finally {
    lock.releaseLock();
  }
}

function platformValidateApps_(apps) {
  if (!Array.isArray(apps) || apps.length > PLATFORM_APPS.length || apps.some(app => !PLATFORM_APPS.includes(app))) {
    throw new Error("Choose valid apps.");
  }
  return [...new Set(apps)];
}

function platformDeletePrivateData_(store, email) {
  const normalized = email.toLowerCase();
  const addresses = [...new Set([email, normalized])];
  const exact = addresses.flatMap(address => [checklistKey_(address), checklistActivityKey_(address), inboxKey_(address),
    "messaging.session." + emailDigest_(address), "preferences." + emailDigest_(address)]);
  const prefixes = addresses.flatMap(address => [calendarPrefix_(address), "messaging.poll." + emailDigest_(address) + "."]);
  exact.push("theme." + emailDigest_(normalized), "motivation." + emailDigest_(normalized));
  prefixes.push(planningPrefix_(normalized), everydayPrefix_(normalized));
  const records = store.getProperties();
  for (const [key, json] of Object.entries(records)) {
    if (exact.includes(key) || prefixes.some(prefix => key.startsWith(prefix))) store.deleteProperty(key);
    else if (key.startsWith("calendar.invite.")) {
      const invite = JSON.parse(json);
      if (invite.email === normalized || invite.owner.toLowerCase() === normalized) store.deleteProperty(key);
    }
  }
}
