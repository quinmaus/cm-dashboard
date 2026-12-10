"use strict";

const byId = id => document.getElementById(id);
const appForm = byId("app-policy");
const userForm = byId("user-policy");
const email = userForm.elements.email;
const status = byId("admin-status");
const apps = { cal: "Calendar", checklist: "Checklist", messaging: "Messages", schedule: "Schedule", files: "Files", email: "Email", motivation: "Motivation" };
let accounts = [];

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
  byId("account-state").textContent = account?.deleted ? "Deleted" : account?.banned ? "Banned" : account ? "Active" : "";
  byId("delete-account").disabled = !account || Boolean(account.deleted);
}

async function refresh() {
  const data = await cmSession.request("platform-admin-list");
  accounts = data.accounts;
  byId("known-accounts").replaceChildren(...accounts.map(account => {
    const option = document.createElement("option");
    option.value = account.email;
    return option;
  }));
  showApps("paused-apps", data.paused);
  showAccount();
}

async function save(action, data) {
  const controls = byId("admin-controls");
  controls.inert = true;
  try {
    await cmSession.request("platform-admin-" + action, data);
    await refresh();
    status.textContent = "Changes saved.";
  } catch (error) {
    status.textContent = error.message;
  } finally {
    controls.inert = false;
  }
}

email.addEventListener("input", showAccount);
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
}).catch(error => { status.textContent = error.message; });
