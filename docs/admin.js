"use strict";

const byId = id => document.getElementById(id);
const appForm = byId("app-policy");
const userForm = byId("user-policy");
const roleForm = byId("administrator-form");
const email = userForm.elements.email;
const status = byId("admin-status");
const apps = { cal: "Calendar", checklist: "Checklist", messaging: "Messages", schedule: "Schedule", files: "Files",
  email: "Email", motivation: "Motivation", planning: "Notes & Routines", money: "Money Tracker", spaces: "Group Spaces", home: "Home & Errands",
  inventory: "Home Inventory", document: "Document", spreadsheet: "Spreadsheet", presentation: "Presentation", search: "Search" };
let accounts = [];
let owner = false;
let reviewer = false;
let level = 0;
let maintenance = false;
let auditCursor;
let signedInEmail = "";
const roleName = value => value === -1 ? "Invitation reviewer" : "Level " + value;

// Mirrors the checks in apps-script/PlatformAdmin.js. Each level adds to the one before it.
const levelPermissions = [
  { level: -1, title: "Invitation reviewer", adds: [
    "See pending invitation requests",
    "Approve or decline invitation requests"] },
  { level: 1, title: "Level 1", adds: [
    "Open user accounts and see their app access",
    "See pending invitation requests",
    "Temporarily restrict or restore a person’s access to apps",
    "Sign a person out of every device (revoke sessions)"] },
  { level: 2, title: "Level 2", adds: [
    "Invite people to apps",
    "Approve or decline invitation requests",
    "Temporarily disable up to two apps for everyone"] },
  { level: 3, title: "Level 3", adds: [
    "Remove a person’s app invitations",
    "Temporarily disable or re-enable all of CM Apps",
    "Keep using Administration while CM Apps is disabled",
    "Clear a person’s invitation rejections so they can request again"] },
  { level: 4, title: "Level 4", adds: [
    "See this list of what each level can do",
    "See all administrators and their levels",
    "Make a regular account a Level 1 or Level 2 administrator",
    "Clear invitation rejections for every account at once",
    "See, refresh and export the administrator activity log to Google Sheets",
    "See exported activity logs, which are shared with other Level 4 administrators"] },
  { level: 5, title: "Owner", adds: [
    "Make anyone an invitation reviewer or Level 1 to 4 administrator, change any role, or remove it",
    "Ban or unban accounts",
    "Delete accounts and allow deleted accounts to be created again",
    "Disable any number of apps at once",
    "Design the menu, look and page sections of every app with Layout manager",
    "Manage administrators at every level"] }
];

function permissionsFor(value) {
  if (value === -1) return levelPermissions[0].adds;
  const seen = new Set();
  return levelPermissions.filter(entry => entry.level > 0 && entry.level <= value)
    .flatMap(entry => entry.adds).filter(item => !seen.has(item) && seen.add(item));
}

function listItems(items) {
  return items.map(text => {
    const item = document.createElement("li");
    item.textContent = text;
    return item;
  });
}

function showPermissions(value) {
  byId("my-permissions-summary").textContent = value === 5 ? "You are the Owner and can do everything in Administration." :
    "You are " + (value === -1 ? "an invitation reviewer" : "a " + roleName(value) + " administrator") + ". You can:";
  byId("my-permissions-list").replaceChildren(...listItems(permissionsFor(value)));
  byId("my-permissions").hidden = false;
  if (value < 4) return;
  byId("admin-level-list").replaceChildren(...levelPermissions.map(entry => {
    const panel = document.createElement("section");
    panel.className = "level-panel" + (entry.level === value ? " current" : "");
    const heading = document.createElement("h3");
    heading.textContent = entry.title + (entry.level === value ? " (you)" : "");
    const intro = document.createElement("p");
    intro.textContent = entry.level === -1 ? "Can only:" : entry.level === 1 ? "Can:" :
      "Everything " + (entry.level === 2 ? "Level 1" : levelPermissions.find(e => e.level === entry.level - 1).title) + " can do, plus:";
    const list = document.createElement("ul");
    list.className = "permission-list";
    list.append(...listItems(entry.adds));
    panel.append(heading, intro, list);
    return panel;
  }));
}

// The dropdown's choices, by the id of the section each one opens.
const actions = [
  { id: "invitation-requests", title: "Review invitation requests", allowed: () => true },
  { id: "user-accounts", title: "Manage a user account", allowed: () => !reviewer },
  { id: "app-availability", title: "Turn apps on or off", allowed: () => level >= 2 },
  { id: "system-availability", title: "Turn all of CM Apps on or off", allowed: () => level >= 3 },
  { id: "layout-manager", title: "Design the apps with Layout manager", allowed: () => owner },
  { id: "admin-roles", title: "Manage administrators", allowed: () => level >= 4 },
  { id: "admin-audit", title: "See administrator activity", allowed: () => level >= 4 },
  { id: "admin-audit-exports", title: "Open exported logs", allowed: () => level >= 4 },
  { id: "admin-levels", title: "See what each level can do", allowed: () => level >= 4 }
];
const actionSelect = byId("admin-action");

function showAction() {
  for (const { id } of actions) byId(id).hidden = id !== actionSelect.value;
  byId("action-panel").classList.toggle("open", Boolean(actionSelect.value));
  if (actionSelect.value === "layout-manager") window.openLayoutManager();
}

function showActions(pendingRequests) {
  const available = actions.filter(action => action.allowed());
  // Before anything is loaded, a #section link opens that section.
  const wanted = actionSelect.value || location.hash.slice(1);
  const prompt = new Option("What would you like to do?", "");
  prompt.hidden = prompt.disabled = true;
  actionSelect.replaceChildren(prompt, ...available.map(({ id, title }) =>
    new Option(title + (id === "invitation-requests" && pendingRequests ? " (" + pendingRequests + ")" : ""), id)));
  actionSelect.value = available.length === 1 ? available[0].id : available.some(({ id }) => id === wanted) ? wanted : "";
  showAction();
}

function accountRestriction(address, editingRole = false) {
  const normalized = address.trim().toLowerCase();
  if (normalized === signedInEmail) return "You can’t edit your own account in Administration.";
  const targetLevel = accounts.find(account => account.email.toLowerCase() === normalized)?.adminLevel || 0;
  if (!owner && editingRole && targetLevel !== 0) {
    return "Only the owner can change an existing administrator’s role.";
  }
  if (!owner && !reviewer && targetLevel > 0 && targetLevel >= level) {
    return "You can only manage administrator accounts below your level.";
  }
  return "";
}

function showRoleRestriction() {
  const restriction = accountRestriction(roleForm.elements.email.value, true);
  byId("administrator-role-status").textContent = restriction;
  byId("save-administrator-level").disabled = Boolean(restriction);
}

const appRows = new Map();
for (const [app, title] of Object.entries(apps)) {
  const label = document.createElement("label");
  const pause = document.createElement("input");
  pause.type = "checkbox";
  pause.value = app;
  label.append(pause, " " + title);
  const item = document.createElement("div");
  item.append(label);
  byId("paused-apps").append(item);

  const row = document.createElement("tr");
  const name = document.createElement("th");
  name.scope = "row";
  name.textContent = title;
  const invitation = document.createElement("td");
  const restrictedCell = document.createElement("td");
  const restricted = document.createElement("input");
  restricted.type = "checkbox";
  restricted.setAttribute("aria-label", "Temporarily restrict " + title);
  restrictedCell.append(restricted);
  const invited = app === "search" ? null : document.createElement("input");
  if (invited) {
    invited.type = "checkbox";
    invited.setAttribute("aria-label", "Invite to " + title);
    invitation.append(invited);
  } else invitation.textContent = "Automatic";
  row.append(name, invitation, restrictedCell);
  byId("account-app-rows").append(row);
  appRows.set(app, { invited, restricted });
}

const appInputs = group => [...byId(group).querySelectorAll("input")];
const readApps = group => appInputs(group).filter(input => input.checked).map(input => input.value);
function showApps(group, selected) {
  for (const input of appInputs(group)) input.checked = selected.includes(input.value);
}

function showAccount() {
  const account = accounts.find(user => user.email.toLowerCase() === email.value.trim().toLowerCase());
  const restriction = accountRestriction(email.value);
  for (const [app, { invited, restricted }] of appRows) {
    restricted.checked = Boolean(account?.restricted?.includes(app));
    if (invited) {
      invited.checked = Boolean(account?.[app + "Invited"]);
      invited.disabled = level < (invited.checked ? 3 : 2);
    }
  }
  userForm.elements.banned.checked = Boolean(account?.banned);
  byId("account-state").textContent = restriction || (account?.deleted ? "Deleted" : account?.banned ? "Banned" :
    account?.adminLevel ? roleName(account.adminLevel) : account ? "Active" : "");
  byId("account-apps").disabled = userForm.elements.banned.disabled =
    byId("save-user-access").disabled = Boolean(restriction) || Boolean(account?.deleted);
  byId("revoke").disabled = Boolean(restriction);
  byId("delete-account").disabled = Boolean(restriction) || !account || Boolean(account.deleted);
  byId("allow-recreation").hidden = !owner || Boolean(restriction) || !account?.deleted;
  const rejected = account?.rejectedApps || [];
  byId("rejection-control").hidden = level < 3 || Boolean(restriction) || !rejected.length;
  byId("rejected-apps").textContent = "Previously rejected from " + rejected.map(app => apps[app] || app).join(", ") + ".";
}

async function refresh() {
  const data = await cmSession.request("platform-admin-list");
  owner = Boolean(data.owner);
  reviewer = Boolean(data.reviewer);
  level = data.level || 0;
  byId("signed-in-role").textContent = owner ? "Signed in as Owner" :
    "Signed in as " + roleName(reviewer ? -1 : level) + (reviewer ? "" : " administrator");
  byId("signed-in-role").hidden = false;
  showPermissions(owner ? 5 : reviewer ? -1 : level);
  maintenance = data.maintenance;
  accounts = data.accounts || [];
  const requests = data.invitationRequests || [];
  const requestList = byId("invitation-request-list");
  requestList.replaceChildren(...requests.map(request => {
    const row = document.createElement("li");
    const target = accounts.find(account => account.email.toLowerCase() === request.email.toLowerCase());
    row.textContent = request.email + " · " + apps[request.app] + " · " + new Date(request.at).toLocaleString();
    if (request.previouslyRejected) {
      const history = document.createElement("p");
      history.textContent = "Invitation previously rejected";
      if (level >= 3 && !accountRestriction(request.email)) {
        const clear = document.createElement("button");
        clear.type = "button";
        clear.textContent = "Clear rejection";
        clear.onclick = () => save("clear-rejections", { email: request.email, app: request.app });
        history.append(" ", clear);
      }
      row.append(history);
    }
    if (request.note) {
      const note = document.createElement("p");
      note.textContent = request.note;
      row.append(note);
    }
    if ((reviewer || level >= 2) && !accountRestriction(request.email) && !target?.banned) {
      for (const [decision, title] of [["approve", "Approve"], ["decline", "Decline"]]) {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = title;
        button.onclick = () => save("invite-request", { email: request.email, app: request.app, decision });
        row.append(" ", button);
      }
    }
    return row;
  }));
  if (!requests.length) {
    const empty = document.createElement("li");
    empty.textContent = "No pending requests.";
    requestList.append(empty);
  }
  byId("known-accounts").replaceChildren(...accounts.map(account => {
    const option = document.createElement("option");
    option.value = account.email;
    return option;
  }));
  showApps("paused-apps", data.paused || []);
  showAccount();
  showRoleRestriction();
  showActions(requests.length);
  byId("system-toggle").textContent = maintenance ? "Re-enable CM Apps" : "Temporarily disable CM Apps";
  byId("system-status").textContent = maintenance ? "CM Apps is temporarily disabled." : "CM Apps is available.";
  byId("ban-control").hidden = byId("delete-control").hidden = !owner;
  byId("clear-all-rejections").hidden = level < 4;
  for (const option of byId("administrator-level").options) {
    option.hidden = !owner && ![1, 2].includes(Number(option.value));
    option.disabled = option.hidden;
  }
  if (!owner && byId("administrator-level").selectedOptions[0]?.disabled) byId("administrator-level").value = "1";
  if (level >= 4) {
    const rows = accounts.filter(account => account.adminLevel).map(account => {
      const row = document.createElement("li");
      row.append(account.email + " · " + roleName(account.adminLevel) + " ");
      if (!owner) return row;
      const revoke = document.createElement("button");
      revoke.type = "button";
      revoke.textContent = "Remove administrator role";
      revoke.onclick = () => save("role", { email: account.email, level: 0 });
      row.append(revoke);
      return row;
    });
    byId("administrator-list").replaceChildren(...rows);
  }
}

async function refreshAudit(older = false) {
  const controls = [byId("audit-reload"), byId("audit-more")];
  for (const control of controls) control.disabled = true;
  try {
    const { entries, next } = await cmSession.request("platform-admin-audit", older ? { before: auditCursor } : {});
    const list = byId("audit-entries");
    if (!older) list.replaceChildren();
    for (const entry of entries) {
      const row = document.createElement("li");
      const heading = document.createElement("strong");
      heading.textContent = entry.action + (entry.target ? " · " + entry.target : "");
      const byline = document.createElement("small");
      byline.textContent = new Date(entry.at).toLocaleString() + " · " + entry.actor;
      row.append(heading, byline);
      for (const [key, value] of Object.entries(entry.details || {})) {
        const detail = document.createElement("small");
        const labels = { previous: "Previously paused", paused: "Paused", restricted: "Temporarily restricted",
          banned: "Banned", emailInvited: "Email invite", motivationInvited: "Motivation invite",
          previousLevel: "Previous level", level: "Level", app: "App", apps: "Apps", link: "Opened a share link", cleared: "Rejections cleared" };
        detail.textContent = (labels[key] || key) + " · " + (Array.isArray(value)
          ? value.map(app => apps[app] || app).join(", ") || "None"
          : typeof value === "boolean" ? value ? "Yes" : "No" : key === "app" ? apps[value] || value
            : (key === "level" || key === "previousLevel") && value === -1 ? roleName(value) : String(value));
        row.append(detail);
      }
      list.append(row);
    }
    if (!older && !entries.length) {
      const empty = document.createElement("li");
      empty.textContent = "There are no live log entries.";
      list.append(empty);
    }
    auditCursor = next;
    byId("audit-more").hidden = !next;
  } finally {
    for (const control of controls) control.disabled = false;
  }
}

async function refreshAuditExports() {
  const { exports } = await cmSession.request("platform-admin-audit-exports");
  const rows = exports.map(entry => {
    const row = document.createElement("li");
    const link = document.createElement("a");
    link.href = "https://docs.google.com/spreadsheets/d/" + encodeURIComponent(entry.id) + "/edit";
    link.target = "_blank";
    link.rel = "noopener";
    link.textContent = entry.name;
    row.append(link, " · " + new Date(entry.at).toLocaleString() + " · " + entry.actor + " · " + entry.count + " entries");
    if (entry.failed.length) row.append(" · Google Drive could not share with " + entry.failed.join(", "));
    return row;
  });
  if (!rows.length) {
    const empty = document.createElement("li");
    empty.textContent = "No logs have been exported yet.";
    rows.push(empty);
  }
  byId("audit-exports").replaceChildren(...rows);
}

function authorizeAuditExport() {
  const oauth = window.google?.accounts?.oauth2;
  if (!oauth || !window.CM_GMAIL_CLIENT_ID) throw new Error("Google authorization is unavailable. Refresh the page and try again.");
  return new Promise((resolve, reject) => {
    const scope = "https://www.googleapis.com/auth/drive.file";
    const client = oauth.initTokenClient({
      client_id: window.CM_GMAIL_CLIENT_ID,
      scope: "openid email " + scope,
      login_hint: signedInEmail,
      include_granted_scopes: false,
      callback: result => {
        if (result.error || !result.access_token || !oauth.hasGrantedAllScopes(result, scope)) {
          reject(new Error("Google Drive permission was not granted."));
          return;
        }
        resolve(result.access_token);
      },
      error_callback: () => reject(new Error("Google authorization was closed or blocked."))
    });
    client.requestAccessToken({ prompt: "" });
  });
}

byId("clear-rejections").onclick = () => save("clear-rejections", { email: email.value.trim() });
byId("clear-all-rejections").onclick = () => {
  if (window.confirm("Clear invitation rejections for every account? Everyone who was rejected can request those apps again.")) {
    save("clear-all-rejections", {});
  }
};

async function save(action, data) {
  const controls = byId("admin-controls");
  controls.inert = true;
  try {
    await cmSession.request("platform-admin-" + action, data);
    await refresh();
    if (level >= 4) await refreshAudit();
    status.textContent = "Changes saved.";
  } catch (error) {
    status.textContent = error.message;
  } finally {
    controls.inert = false;
  }
}

actionSelect.addEventListener("change", () => {
  status.textContent = "";
  history.replaceState(null, "", "#" + actionSelect.value);
  showAction();
});
email.addEventListener("input", showAccount);
byId("system-toggle").onclick = () => {
  if (maintenance || window.confirm("Temporarily disable CM Apps for all users? Level 3 and higher administrators can re-enable it.")) {
    save("maintenance", { disabled: !maintenance });
  }
};
roleForm.elements.email.addEventListener("input", showRoleRestriction);
roleForm.onsubmit = event => {
  event.preventDefault();
  const address = event.currentTarget.elements.email.value;
  if (accountRestriction(address, true)) return;
  if (window.confirm("Grant administrator access to " + address + "?")) {
    save("role", { email: address, level: Number(event.currentTarget.elements.level.value) });
  }
};
byId("audit-reload").onclick = () => refreshAudit().catch(error => { status.textContent = error.message; });
byId("audit-more").onclick = () => refreshAudit(true).catch(error => { status.textContent = error.message; });
byId("audit-exports-reload").onclick = () => refreshAuditExports().catch(error => { status.textContent = error.message; });
byId("audit-export").onclick = async event => {
  const button = event.currentTarget;
  const message = byId("audit-export-status");
  button.disabled = true;
  message.textContent = "Waiting for Google Drive authorization…";
  try {
    const driveToken = await authorizeAuditExport();
    message.textContent = "Creating and sharing the spreadsheet…";
    const { failed } = await cmSession.request("platform-admin-audit-export", { driveToken });
    message.textContent = failed.length
      ? "The live log was kept because Google Drive could not share with " + failed.join(", ") + "."
      : "Exported to Google Sheets. The exported entries were cleared from the live log.";
    await Promise.all([refreshAudit(), refreshAuditExports()]);
  } catch (error) {
    message.textContent = error.message;
  } finally {
    button.disabled = false;
  }
};
appForm.addEventListener("submit", event => {
  event.preventDefault();
  save("pause", { apps: readApps("paused-apps") });
});
userForm.addEventListener("submit", event => {
  event.preventDefault();
  if (byId("save-user-access").disabled) return;
  const data = { email: email.value, banned: userForm.elements.banned.checked, apps: [] };
  for (const [app, { invited, restricted }] of appRows) {
    if (restricted.checked) data.apps.push(app);
    if (invited && !invited.disabled) data[app + "Invited"] = invited.checked;
  }
  save("access", data);
});
byId("revoke").addEventListener("click", () => {
  if (email.reportValidity()) save("revoke", { email: email.value });
});
byId("delete-account").addEventListener("click", () => {
  if (!email.reportValidity()) return;
  const confirm = window.prompt("Permanently delete this CM Apps account and its private data. Type the account email to confirm.");
  if (confirm !== null) save("delete", { email: email.value, confirm });
});
byId("allow-recreation").addEventListener("click", () => {
  if (!email.reportValidity() || accountRestriction(email.value)) return;
  if (window.confirm("Allow " + email.value.trim() + " to create a new CM Apps account? Deleted data won’t be restored.")) {
    save("allow-recreation", { email: email.value });
  }
});

cmSession.load().then(async session => {
  if (!session) {
    status.textContent = "Sign in on the CM Apps homepage, then return here.";
    return;
  }
  signedInEmail = session.email.toLowerCase();
  await refresh();
  status.textContent = "";
  byId("admin-controls").hidden = false;
  if (level >= 4) await Promise.all([refreshAudit(), refreshAuditExports()]);
}).catch(error => { status.textContent = error.message; });
