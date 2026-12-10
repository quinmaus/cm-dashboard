const PLATFORM_APPS = ["cal", "checklist", "messaging", "schedule", "files", "email", "motivation"];
const PLATFORM_USER_PREFIX = "platform.user.";
const PLATFORM_PAUSED_KEY = "platform.paused";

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

function platformAdmin_(owner, action, value = {}) {
  if (!checklistIsAdmin_(owner)) throw new Error("Administrator access is required.");
  const store = PropertiesService.getScriptProperties();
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
    return { accounts: [...accounts.values()].filter(account => account.email.toLowerCase() !== owner.toLowerCase())
      .sort((a, b) => a.email.localeCompare(b.email)), paused: JSON.parse(store.getProperty(PLATFORM_PAUSED_KEY) || "[]") };
  }
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    if (action === "platform-admin-pause") {
      store.setProperty(PLATFORM_PAUSED_KEY, JSON.stringify(platformValidateApps_(value.apps)));
      return {};
    }
    const email = typeof value.email === "string" ? value.email.trim() : "";
    if (email.length > 254 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email) ||
        email.toLowerCase() === owner.toLowerCase()) throw new Error("Choose a valid email other than the administrator.");
    const key = platformUserKey_(email);
    const account = JSON.parse(store.getProperty(key) || JSON.stringify({ email }));
    if (action === "platform-admin-access") {
      if (account.deleted) throw new Error("This account has been deleted.");
      if (typeof value.banned !== "boolean") throw new Error("Choose an account status.");
      account.restricted = platformValidateApps_(value.apps);
      if (value.banned && !account.banned) account.generation = Utilities.getUuid();
      if (typeof value.motivationInvited === "boolean") account.motivationInvited = value.motivationInvited;
      account.banned = value.banned;
      if (typeof value.emailInvited === "boolean") account.emailInvited = value.emailInvited;
      store.setProperty(key, JSON.stringify(account));
    } else if (action === "platform-admin-delete") {
      if (value.confirm !== account.email) throw new Error("Type the account email to confirm deletion.");
      account.deleted = account.banned = true;
      account.generation = Utilities.getUuid();
      store.setProperty(key, JSON.stringify(account));
      platformDeletePrivateData_(store, account.email);
    } else if (action === "platform-admin-revoke") {
      account.generation = Utilities.getUuid();
      store.setProperty(key, JSON.stringify(account));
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
