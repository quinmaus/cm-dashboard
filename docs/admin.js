"use strict";

const byId = id => document.getElementById(id);
const appForm = byId("app-policy");
const userForm = byId("user-policy");
const inviteForm = byId("invite-policy");
const roleForm = byId("administrator-form");
const email = userForm.elements.email;
const status = byId("admin-status");
const apps = { cal: "Calendar", checklist: "Checklist", messaging: "Messages", schedule: "Schedule", files: "Files",
  email: "Email", motivation: "Motivation", planning: "Notes & Routines", money: "Money Tracker", spaces: "Group Spaces", home: "Home & Errands",
  search: "Search" };
let accounts = [];
let owner = false;
let level = 0;
let maintenance = false;
let auditCursor;
let signedInEmail = "";

function accountRestriction(address) {
  const normalized = address.trim().toLowerCase();
  if (normalized === signedInEmail) return "You can’t edit your own account in Administration.";
  if (!owner && accounts.some(account => account.adminLevel && account.email.toLowerCase() === normalized)) {
    return "Only the owner can edit another administrator’s account.";
  }
  return "";
}

function showRoleRestriction() {
  const restriction = accountRestriction(roleForm.elements.email.value);
  byId("administrator-role-status").textContent = restriction;
  byId("save-administrator-level").disabled = Boolean(restriction);
}

for (const group of ["paused-apps", "restricted-apps", "invitable-apps"]) {
  for (const [value, title] of Object.entries(apps)) {
    if (group === "invitable-apps" && value === "search") continue;
    const label = document.createElement("label");
    const input = document.createElement("input");
    input.type = "checkbox";
    input.value = value;
    if (group === "invitable-apps") input.name = value + "Invited";
    label.append(input, " " + title);
    const item = document.createElement("div");
    item.append(label);
    byId(group).append(item);
  }
}

const appInputs = group => [...byId(group).querySelectorAll("input")];
const readApps = group => appInputs(group).filter(input => input.checked).map(input => input.value);
function showApps(group, selected) {
  for (const input of appInputs(group)) input.checked = selected.includes(input.value);
}

function showAccount() {
  const restriction = accountRestriction(email.value);
  const account = accounts.find(user => user.email.toLowerCase() === email.value.trim().toLowerCase());
  for (const input of appInputs("restricted-apps")) {
    const restricted = Boolean(account?.restricted?.includes(input.value));
    const missing = input.value === "search" ? !account?.searchEligible : !account?.[input.value + "Invited"];
    input.checked = restricted || missing;
    input.disabled = missing && !restricted;
  }
  userForm.elements.banned.checked = Boolean(account?.banned);
  byId("account-state").textContent = restriction || (account?.deleted ? "Deleted" : account?.banned ? "Banned" :
    account?.adminLevel ? "Administrator · Level " + account.adminLevel : account ? "Active" : "");
  byId("restricted-apps").disabled = userForm.elements.banned.disabled =
    byId("save-user-access").disabled = byId("revoke").disabled = Boolean(restriction);
  byId("delete-account").disabled = Boolean(restriction) || !account || Boolean(account.deleted);
  byId("allow-recreation").hidden = !owner || Boolean(restriction) || !account?.deleted;
}

function showInvites() {
  const address = inviteForm.elements.email.value;
  const account = accounts.find(user => user.email.toLowerCase() === address.trim().toLowerCase());
  const restriction = accountRestriction(address) || (account?.deleted ? "This account has been deleted." : "");
  byId("invite-account-status").textContent = restriction;
  for (const input of appInputs("invitable-apps")) {
    input.checked = Boolean(account?.[input.name]);
    input.disabled = Boolean(restriction) || level < (input.checked ? 3 : 2);
  }
  byId("save-app-invites").disabled = Boolean(restriction);
}

async function refresh() {
  const data = await cmSession.request("platform-admin-list");
  owner = data.owner;
  level = data.level;
  maintenance = data.maintenance;
  accounts = data.accounts;
  const requests = data.invitationRequests || [];
  const requestList = byId("invitation-request-list");
  requestList.replaceChildren(...requests.map(request => {
    const row = document.createElement("li");
    const target = accounts.find(account => account.email.toLowerCase() === request.email.toLowerCase());
    row.textContent = request.email + " · " + apps[request.app] + " · " + new Date(request.at).toLocaleString();
    if (level >= 2 && !accountRestriction(request.email) && !target?.banned) {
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
  showApps("paused-apps", data.paused);
  showAccount();
  showInvites();
  showRoleRestriction();
  byId("app-availability").hidden = level < 2;
  byId("invite-only-apps").hidden = level < 2;
  byId("system-availability").hidden = level < 3;
  byId("system-toggle").textContent = maintenance ? "Re-enable CM Apps" : "Temporarily disable CM Apps";
  byId("system-status").textContent = maintenance ? "CM Apps is temporarily disabled." : "CM Apps is available.";
  byId("ban-control").hidden = byId("delete-control").hidden = !owner;
  byId("admin-audit").hidden = !owner;
  byId("admin-roles").hidden = level < 4;
  for (const option of byId("administrator-level").options) option.hidden = !owner && Number(option.value) > 2;
  if (level >= 4) {
    const rows = accounts.filter(account => account.adminLevel).map(account => {
      const row = document.createElement("li");
      row.append(account.email + " · Level " + account.adminLevel + " ");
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
        const labels = { previous: "Previously paused", paused: "Paused", restricted: "Restricted",
          banned: "Banned", emailInvited: "Email invite", motivationInvited: "Motivation invite",
          previousLevel: "Previous level", level: "Level", app: "App" };
        detail.textContent = (labels[key] || key) + " · " + (Array.isArray(value)
          ? value.map(app => apps[app] || app).join(", ") || "None"
          : typeof value === "boolean" ? value ? "Yes" : "No" : key === "app" ? apps[value] || value : String(value));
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
  if (accountRestriction(address)) return;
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
  if (accountRestriction(email.value)) return;
  const restrictions = appInputs("restricted-apps").filter(input => input.checked && !input.disabled).map(input => input.value);
  save("access", { email: email.value, banned: userForm.elements.banned.checked, apps: restrictions });
});
inviteForm.elements.email.addEventListener("input", showInvites);
inviteForm.onsubmit = event => {
  event.preventDefault();
  if (byId("save-app-invites").disabled) return;
  const data = { email: inviteForm.elements.email.value };
  for (const input of appInputs("invitable-apps")) {
    if (!input.disabled) data[input.name] = input.checked;
  }
  save("invites", data);
};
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
