"use strict";

const byId = id => document.getElementById(id);
const appForm = byId("app-policy");
const userForm = byId("user-policy");
const email = userForm.elements.email;
const status = byId("admin-status");
const apps = { cal: "Calendar", checklist: "Checklist", messaging: "Messages", schedule: "Schedule", files: "Files", email: "Email", motivation: "Motivation" };
let accounts = [];
let owner = false;
let auditCursor;

for (const group of ["paused-apps", "restricted-apps"]) {
  for (const [value, title] of Object.entries(apps)) {
    const label = document.createElement("label");
    const input = document.createElement("input");
    input.type = "checkbox";
    input.value = value;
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
  const account = accounts.find(user => user.email.toLowerCase() === email.value.trim().toLowerCase());
  showApps("restricted-apps", account?.restricted || []);
  userForm.elements.motivationInvited.checked = Boolean(account?.motivationInvited);
  userForm.elements.emailInvited.checked = Boolean(account?.emailInvited);
  userForm.elements.banned.checked = Boolean(account?.banned);
  byId("account-state").textContent = account?.deleted ? "Deleted" : account?.banned ? "Banned" :
    account?.administrator ? "Administrator" : account ? "Active" : "";
  byId("delete-account").disabled = !account || Boolean(account.deleted);
}

async function refresh() {
  const data = await cmSession.request("platform-admin-list");
  owner = data.owner;
  accounts = data.accounts;
  byId("known-accounts").replaceChildren(...accounts.map(account => {
    const option = document.createElement("option");
    option.value = account.email;
    return option;
  }));
  showApps("paused-apps", data.paused);
  showAccount();
  byId("admin-roles").hidden = byId("admin-audit").hidden = !owner;
  if (owner) {
    const rows = accounts.filter(account => account.administrator).map(account => {
      const row = document.createElement("li");
      const revoke = document.createElement("button");
      revoke.type = "button";
      revoke.textContent = "Remove administrator role";
      revoke.onclick = () => save("role", { email: account.email, administrator: false });
      row.append(account.email + " ", revoke);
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
          banned: "Banned", emailInvited: "Email invite", motivationInvited: "Motivation invite" };
        detail.textContent = (labels[key] || key) + " · " + (Array.isArray(value)
          ? value.map(app => apps[app] || app).join(", ") || "None" : value ? "Yes" : "No");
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
byId("administrator-form").onsubmit = event => {
  event.preventDefault();
  const address = event.currentTarget.elements.email.value;
  if (window.confirm("Grant administrator access to " + address + "?")) {
    save("role", { email: address, administrator: true });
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
  save("access", { email: email.value, banned: userForm.elements.banned.checked, emailInvited: userForm.elements.emailInvited.checked, motivationInvited: userForm.elements.motivationInvited.checked, apps: readApps("restricted-apps") });
});
byId("revoke").addEventListener("click", () => {
  if (email.reportValidity()) save("revoke", { email: email.value });
});
byId("delete-account").addEventListener("click", () => {
  if (!email.reportValidity()) return;
  const confirm = window.prompt("Permanently delete this CM Apps account and its private data. Type the account email to confirm.");
  if (confirm !== null) save("delete", { email: email.value, confirm });
});

cmSession.load().then(async session => {
  if (!session) {
    status.textContent = "Sign in on the CM Apps homepage, then return here.";
    return;
  }
  await refresh();
  status.textContent = "";
  byId("admin-controls").hidden = false;
  if (owner) await refreshAudit();
}).catch(error => { status.textContent = error.message; });
