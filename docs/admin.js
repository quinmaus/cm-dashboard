"use strict";

const byId = id => document.getElementById(id);
const appForm = byId("app-policy");
const userForm = byId("user-policy");
const roleForm = byId("administrator-form");
const email = userForm.elements.email;
const status = byId("admin-status");
const apps = { cal: "Calendar", checklist: "Checklist", messaging: "Messages", schedule: "Schedule", files: "Files",
  email: "Email", motivation: "Motivation", planning: "Notes & Routines", money: "Money Tracker", spaces: "Group Spaces", home: "Home & Errands",
  inventory: "Home Inventory", search: "Search" };
let accounts = [];
let owner = false;
let reviewer = false;
let level = 0;
let maintenance = false;
let auditCursor;
let signedInEmail = "";
const roleName = value => value === -1 ? "Invitation reviewer" : "Level " + value;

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
}

async function refresh() {
  const data = await cmSession.request("platform-admin-list");
  owner = Boolean(data.owner);
  reviewer = Boolean(data.reviewer);
  level = data.level || 0;
  byId("signed-in-role").textContent = owner ? "Signed in as Owner" :
    "Signed in as " + roleName(reviewer ? -1 : level) + (reviewer ? "" : " administrator");
  byId("signed-in-role").hidden = false;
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
  byId("app-availability").hidden = level < 2;
  byId("user-accounts").hidden = reviewer;
  byId("system-availability").hidden = level < 3;
  byId("system-toggle").textContent = maintenance ? "Re-enable CM Apps" : "Temporarily disable CM Apps";
  byId("system-status").textContent = maintenance ? "CM Apps is temporarily disabled." : "CM Apps is available.";
  byId("ban-control").hidden = byId("delete-control").hidden = !owner;
  byId("admin-audit").hidden = !owner;
  byId("admin-roles").hidden = level < 4;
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
          previousLevel: "Previous level", level: "Level", app: "App" };
        detail.textContent = (labels[key] || key) + " · " + (Array.isArray(value)
          ? value.map(app => apps[app] || app).join(", ") || "None"
          : typeof value === "boolean" ? value ? "Yes" : "No" : key === "app" ? apps[value] || value
            : (key === "level" || key === "previousLevel") && value === -1 ? roleName(value) : String(value));
        row.append(detail);
      }
      list.append(row);
    }
    auditCursor = next;
    byId("audit-more").hidden = !next;
  } finally {
    for (const control of controls) control.disabled = false;
  }
}

async function save(action, data) {
  const controls = byId("admin-controls");
  controls.inert = true;
  try {
    await cmSession.request("platform-admin-" + action, data);
    await refresh();
    if (owner) await refreshAudit();
    status.textContent = "Changes saved.";
  } catch (error) {
    status.textContent = error.message;
  } finally {
    controls.inert = false;
  }
}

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
  if (owner) await refreshAudit();
}).catch(error => { status.textContent = error.message; });
