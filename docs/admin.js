"use strict";

const byId = id => document.getElementById(id);
const appForm = byId("app-policy");
const userForm = byId("user-policy");
const roleForm = byId("administrator-form");
const email = userForm.elements.email;
const status = byId("admin-status");
const apps = { cal: "Calendar", checklist: "Checklist", messaging: "Messages", walkie: "Walkie-talkie", schedule: "Schedule", kiosk: "Kiosk", forms: "Forms", drop: "File drop", boxoffice: "Box office", files: "Files",
  email: "Email", motivation: "Motivation", sites: "Sites", signs: "Digital signs", planning: "Notes & Routines", meetings: "Meeting notes", school: "School", flashcards: "Flashcards", projects: "Projects", albums: "Shared album", resume: "Resume builder", money: "Money Tracker", spaces: "Group Spaces", home: "Home & Errands", recipes: "Recipes & Meals",
  inventory: "Home Inventory", checkout: "Checkout", letters: "Letters to file", shop: "Shop", cars: "Car care", focus: "Focus", countdowns: "Countdowns", guestbook: "Guest book", memories: "Memory jar", games: "Games", songs: "Song requests", scoreboard: "Scoreboard", serving: "Now serving", booth: "Photo booth", document: "Document", spreadsheet: "Spreadsheet", presentation: "Presentation", pdf: "PDF tools", convert: "File converter", scanner: "Scanner", compare: "Compare", photo: "Photo editor", palettes: "Color palettes", video: "Video", audio: "Audio studio", podcast: "Podcast", beats: "Beat maker", diagrams: "Diagrams", citations: "Citations", search: "Search" };
let accounts = [];
let owner = false;
let reviewer = false;
let layoutManager = false;
// The apps this person can change in App manager.
let adminApps = [];
let level = 0;
// Whether all of CM Apps is off, for each kind of device.
const devices = { computer: "computers", phone: "phones" };
let maintenance = { computer: false, phone: false };
let auditCursor;
let signedInEmail = "";
const roleName = value => value === -1 ? "Invitation reviewer" : value === -2 ? "Layout manager" : value === -3 ? "Mix" : value === -4 ? "App administrator" : "Level " + value;
// Every level outside Levels 1 to 4. The Mix level offers whatever is listed here.
const specialties = [-1, -2, -4];
const appNames = list => list.map(app => cmDesigner.pageNames[app]).join(", ");
const mixName = mix => "Mix (" + mix.map(roleName).join(" + ") + ")";

// Mirrors the checks in apps-script/PlatformAdmin.js. Each level adds to the one before it.
const levelPermissions = [
  { level: -3, title: "Mix", adds: ["Do everything in the two or more specialty levels picked for them, such as Invitation reviewer and App administrator"] },
  { level: -4, title: "App administrator", adds: [
    "Change the settings, look and page sections of the chosen apps with App manager",
    "Publish those settings to everyone who uses those apps"] },
  { level: -2, title: "Layout manager", adds: [
    "Design the menu, look and page sections of every app with Layout manager",
    "Publish a design to everyone, or go back to the previous one"] },
  { level: -1, title: "Invitation reviewer", adds: [
    "See pending invitation requests",
    "Approve or decline invitation requests"] },
  { level: 1, title: "Level 1", adds: [
    "Open user accounts and see their app access",
    "Temporarily restrict or restore a regular account’s access to apps, on computers, phones or both",
    "Sign a regular account out of every device (revoke sessions)"] },
  { level: 2, title: "Level 2", adds: [
    "Restrict or sign out administrators below their level",
    "Invite people to apps",
    "See, approve or decline invitation requests",
    "Temporarily disable up to two apps for everyone on computers, and up to two on phones",
    "See this list of what each level can do"] },
  { level: 3, title: "Level 3", adds: [
    "Remove a person’s app invitations",
    "Clear a person’s invitation rejections so they can request again",
    "Temporarily disable any number of apps at once",
    "Turn off banners and popups",
    "Keep using Administration while CM Apps is disabled"] },
  { level: 4, title: "Level 4", adds: [
    "Temporarily disable or re-enable all of CM Apps, on computers, phones or both",
    "Ban or unban accounts",
    "Clear invitation rejections for every account at once",
    "Send and edit announcements to everyone, as a banner or a popup, with links, pictures and GIFs",
    "Read, sort and delete the suggestions people send",
    "Design the menu, look and page sections of every app with Layout manager, or go back to the previous design",
    "Change the settings, look and page sections of any app with App manager",
    "See all administrators and their levels",
    "Give, change or remove any level except Level 3 and Level 4",
    "See, refresh and export the administrator activity log to Google Sheets",
    "See exported activity logs, which are shared with other Level 4 administrators"] },
  { level: 5, title: "Owner", adds: [
    "Give, change or remove Level 3 and Level 4",
    "Delete accounts and allow deleted accounts to be created again",
    "Manage administrators at every level"] }
];

function permissionsFor(value) {
  if (value === -3) return mySpecialties().flatMap(permissionsFor);
  if (value < 0) return levelPermissions.find(entry => entry.level === value).adds;
  const seen = new Set();
  return levelPermissions.filter(entry => entry.level > 0 && entry.level <= value)
    .flatMap(entry => entry.adds).filter(item => !seen.has(item) && seen.add(item));
}

const mySpecialties = () => specialties.filter(value => ({ "-1": reviewer, "-2": layoutManager, "-4": adminApps.length > 0 })[value]);

// The how-to page for each level, made in Sites and shared only with the levels it's for.
// The Owner gets the Level 4 guide, and a Mix gets the guide for each of its levels.
const guides = {
  "-4": "cmadminappadministratorguide",
  "-2": "cmadminlayoutmanagerguide",
  "-1": "cmadmininvitationreviewerguide",
  1: "cmadminlvl1guide",
  2: "cmadminlvl2guide",
  3: "cmadminlvl3guide",
  4: "cmadminlvl4guide"
};
function showGuide(role) {
  const levels = (role === -3 ? mySpecialties() : [Math.min(role, 4)]).filter(value => guides[value]);
  const banner = byId("admin-guide");
  banner.hidden = !levels.length;
  banner.replaceChildren("Before using the admin panel view your admin guide: ", ...levels.flatMap((value, index) => {
    const link = document.createElement("a");
    link.href = "https://pages.charlesmaus.com/" + guides[value];
    link.target = "_blank";
    link.rel = "noopener";
    link.textContent = roleName(value) + " guide";
    return index ? [", ", link] : [link];
  }));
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
    "You are " + (value === -1 ? "an invitation reviewer" : value === -2 ? "a layout manager" : value === -4 ? "an app administrator" : value === -3 ? "a mix of " + mySpecialties().map(roleName).join(" and ") : "a " + roleName(value) + " administrator") +
    (adminApps.length ? " for " + appNames(adminApps) : "") + ". You can:";
  byId("my-permissions-list").replaceChildren(...listItems(permissionsFor(value)));
  byId("my-permissions").hidden = false;
  if (value < 2) return;
  byId("admin-level-list").replaceChildren(...levelPermissions.map(entry => {
    const panel = document.createElement("section");
    panel.className = "level-panel" + (entry.level === value ? " current" : "");
    const heading = document.createElement("h3");
    heading.textContent = entry.title + (entry.level === value ? " (you)" : "");
    const intro = document.createElement("p");
    intro.textContent = entry.level < 0 ? "Can only:" : entry.level === 1 ? "Can:" :
      "Everything " + (entry.level === 2 ? "Level 1" : levelPermissions.find(e => e.level === entry.level - 1).title) + " can do, plus:";
    const list = document.createElement("ul");
    list.className = "permission-list";
    list.append(...listItems(entry.adds));
    panel.append(heading, intro, list);
    return panel;
  }));
}

// The dropdown's choices, by the id of the section each one opens. App manager shares Layout manager's section.
const actions = [
  { id: "invitation-requests", title: "Review invitation requests", allowed: () => reviewer || level >= 2 },
  { id: "user-accounts", title: "Manage a user account", allowed: () => level >= 1 },
  { id: "app-availability", title: "Turn apps on or off", allowed: () => level >= 2 },
  { id: "system-availability", title: "Turn all of CM Apps on or off", allowed: () => level >= 4 },
  { id: "announcements", title: "Announcements", allowed: () => level >= 3 },
  { id: "suggestions", title: "Suggestions", allowed: () => level >= 4 },
  { id: "layout-manager", title: "Design the apps with Layout manager", allowed: () => level >= 4 || layoutManager },
  { id: "app-manager", section: "layout-manager", title: "App manager: settings for one app", allowed: () => level >= 4 || adminApps.length > 0 },
  { id: "admin-roles", title: "Manage administrators", allowed: () => level >= 4 },
  { id: "admin-audit", title: "See administrator activity", allowed: () => level >= 4 },
  { id: "admin-audit-exports", title: "Open exported logs", allowed: () => level >= 4 },
  { id: "admin-levels", title: "See what each level can do", allowed: () => level >= 2 }
];
const actionSelect = byId("admin-action");
const systemControls = {
  computer: { status: byId("system-status"), toggle: byId("system-toggle") },
  phone: { status: byId("system-status-phone"), toggle: byId("system-toggle-phone") }
};

let shownAction = "";
function showAction() {
  const chosen = actions.find(({ id }) => id === actionSelect.value);
  for (const { id, section = id } of actions) byId(section).hidden = section !== (chosen?.section || chosen?.id);
  byId("action-panel").classList.toggle("open", Boolean(actionSelect.value));
  shownAction = actionSelect.value;
  if (chosen) byId(chosen.section || chosen.id).setAttribute("aria-label", chosen.title);
  if (shownAction === "layout-manager") cmDesigner.openLayout();
  if (shownAction === "app-manager") cmDesigner.openApps(level >= 4 ? Object.keys(cmDesigner.pageNames) : adminApps);
}

function showActions(waiting) {
  const available = actions.filter(action => action.allowed());
  // Before anything is loaded, a #section link opens that section.
  const wanted = actionSelect.value || location.hash.slice(1);
  const prompt = new Option("What would you like to do?", "");
  prompt.hidden = prompt.disabled = true;
  actionSelect.replaceChildren(prompt, ...available.map(({ id, title }) =>
    new Option(title + (waiting[id] ? " (" + waiting[id] + ")" : ""), id)));
  actionSelect.value = available.length === 1 ? available[0].id : available.some(({ id }) => id === wanted) ? wanted : "";
  showAction();
}

function accountRestriction(address, editingRole = false) {
  const normalized = address.trim().toLowerCase();
  if (normalized === signedInEmail) return "You can’t edit your own account in Administration.";
  const targetLevel = accounts.find(account => account.email.toLowerCase() === normalized)?.adminLevel || 0;
  if (!owner && editingRole && targetLevel > 2) return "Only the owner can change Level 3 and 4 administrators.";
  if (level === 1 && targetLevel !== 0) return "Level 1 administrators can’t manage other administrators.";
  if (!owner && !reviewer && targetLevel > 0 && targetLevel >= level) {
    return "You can only manage administrator accounts below your level.";
  }
  return "";
}

const accountRole = account => (account.adminLevel === -3 ? mixName(account.mix || []) : roleName(account.adminLevel)) +
  (account.adminApps ? " for " + appNames(account.adminApps) : "");

function showRoleRestriction() {
  const restriction = accountRestriction(roleForm.elements.email.value, true);
  byId("administrator-role-status").textContent = restriction;
  byId("save-administrator-level").disabled = Boolean(restriction);
}

const appRows = new Map();
const pausedRows = new Map();
// One checkbox for computers and one for phones.
function deviceCells(name) {
  const inputs = {}, cells = [];
  for (const [device, title] of Object.entries(devices)) {
    const cell = document.createElement("td");
    inputs[device] = Object.assign(document.createElement("input"), { type: "checkbox" });
    inputs[device].setAttribute("aria-label", name + " on " + title);
    cell.append(inputs[device]);
    cells.push(cell);
  }
  return { inputs, cells };
}
function appHeading(title) {
  const name = document.createElement("th");
  name.scope = "row";
  name.textContent = title;
  return name;
}
for (const [app, title] of Object.entries(apps)) {
  const paused = deviceCells("Turn off " + title);
  const pausedRow = document.createElement("tr");
  pausedRow.append(appHeading(title), ...paused.cells);
  byId("paused-app-rows").append(pausedRow);
  pausedRows.set(app, paused.inputs);

  const row = document.createElement("tr");
  const invitation = document.createElement("td");
  const { inputs: restricted, cells } = deviceCells("Temporarily restrict " + title);
  const invited = app === "search" ? null : document.createElement("input");
  if (invited) {
    invited.type = "checkbox";
    invited.setAttribute("aria-label", "Invite to " + title);
    invitation.append(invited);
  } else invitation.textContent = "Automatic";
  row.append(appHeading(title), invitation, ...cells);
  byId("account-app-rows").append(row);
  appRows.set(app, { invited, restricted });
}

const pausedOn = device => [...pausedRows].filter(([, inputs]) => inputs[device].checked).map(([app]) => app);

function showAccount() {
  const account = accounts.find(user => user.email.toLowerCase() === email.value.trim().toLowerCase());
  const restriction = accountRestriction(email.value);
  for (const [app, { invited, restricted }] of appRows) {
    const everywhere = account?.restricted || [];
    restricted.computer.checked = everywhere.includes(app);
    // Without their own list, phones have the same restrictions as computers.
    restricted.phone.checked = (account?.restrictedPhone || everywhere).includes(app);
    if (invited) {
      invited.checked = Boolean(account?.[app + "Invited"]);
      invited.disabled = level < (invited.checked ? 3 : 2);
    }
  }
  userForm.elements.banned.checked = Boolean(account?.banned);
  byId("account-state").textContent = restriction || (account?.deleted ? "Deleted" : account?.banned ? "Banned" :
    account?.adminLevel ? accountRole(account) : account ? "Active" : "");
  byId("account-apps").disabled = userForm.elements.banned.disabled =
    byId("save-user-access").disabled = Boolean(restriction) || Boolean(account?.deleted);
  byId("revoke").disabled = Boolean(restriction);
  byId("delete-account").disabled = Boolean(restriction) || !account || Boolean(account.deleted);
  byId("allow-recreation").hidden = !owner || Boolean(restriction) || !account?.deleted;
  const rejected = account?.rejectedApps || [];
  byId("rejection-control").hidden = level < 3 || Boolean(restriction) || !rejected.length;
  byId("rejected-apps").textContent = "Previously rejected from " + rejected.map(app => apps[app] || app).join(", ") + ".";
}

// The announcement being edited in the form, or null when writing a new one.
let editing = null;
// Its picture: null, or the saved one, or a new one with its data.
let announcementPicture = null;
function editAnnouncement(announcement) {
  const form = byId("announcement-form");
  editing = announcement;
  form.reset();
  announcementPicture = editing?.picture || null;
  form.elements.alt.value = announcementPicture?.alt || "";
  byId("announcement-feedback").textContent = byId("announcement-picture-problem").textContent = "";
  showLinkFields(false);
  if (editing) {
    form.elements.text.value = editing.text;
    form.elements.kind.value = editing.kind;
    form.elements.text.focus();
  }
  byId("announcement-save").textContent = editing ? "Save changes" : "Send announcement";
  byId("announcement-cancel").hidden = byId("announcement-editing").hidden = !editing;
  byId("announcement-editing").textContent = editing ? "You’re editing an announcement that is on now. People who already pressed “Got it” on a popup won’t see it again." : "";
  previewAnnouncement();
}

function announcementImage(picture) {
  const image = cmLayout.announcementPicture(picture);
  if (picture.data) image.src = "data:" + picture.type + ";base64," + picture.data;
  return image;
}

function previewAnnouncement() {
  const { text, kind, alt } = byId("announcement-form").elements;
  const popup = kind.value === "popup";
  byId("announcement-picture").hidden = !popup;
  byId("announcement-alt").hidden = byId("announcement-picture-remove").hidden = !announcementPicture;
  const words = document.createElement("p");
  words.append(...cmLayout.announcementText(text.value.trim()));
  const box = byId("announcement-preview").querySelector("div");
  box.className = popup ? "announcement-preview-popup" : "site-banners";
  box.replaceChildren(words, ...(popup && announcementPicture ? [announcementImage({ ...announcementPicture, alt: alt.value })] : []));
  byId("announcement-preview").hidden = !kind.value || !(text.value.trim() || (popup && announcementPicture));
}

function showLinkFields(open) {
  byId("announcement-link-fields").hidden = !open;
  byId("announcement-link").setAttribute("aria-expanded", String(open));
  byId("announcement-link-words").value = byId("announcement-link-address").value = byId("announcement-link-problem").textContent = "";
}

function insertLink() {
  const { text } = byId("announcement-form").elements;
  const typed = byId("announcement-link-address").value.trim();
  // Brackets and parentheses mark where a link starts and ends in the message.
  const address = /^[a-z][a-z0-9+.-]*:\/\//i.test(typed) ? typed : "https://" + typed;
  const words = byId("announcement-link-words").value.replace(/[[\]\s]+/g, " ").trim();
  if (!URL.canParse(address) || !/^https?:$/.test(new URL(address).protocol) || !new URL(address).hostname.includes(".")) {
    byId("announcement-link-problem").textContent = "Enter a web address, such as example.com.";
    return;
  }
  const link = new URL(address).href.replace(/\(/g, "%28").replace(/\)/g, "%29");
  const added = words ? "[" + words + "](" + link + ")" : link;
  const { selectionStart: start, selectionEnd: end, value } = text;
  if (value.length - (end - start) + added.length + 2 > text.maxLength) {
    byId("announcement-link-problem").textContent = "The message is too long to add this link.";
    return;
  }
  const before = /\S$/.test(value.slice(0, start)) ? " " : "", after = /^\w/.test(value.slice(end)) ? " " : "";
  text.setRangeText(before + added + after, start, end, "end");
  showLinkFields(false);
  text.focus();
  previewAnnouncement();
}

// GIFs are sent as they are, because drawing one again would stop it moving. Other pictures are shrunk,
// which also removes where and when a photo was taken.
async function readPicture(file) {
  let bitmap;
  try { bitmap = await createImageBitmap(file); } catch { throw new Error("This picture can’t be opened. Use a JPEG, PNG, WebP or GIF picture."); }
  let { width, height } = bitmap;
  let blob = file;
  if (file.type === "image/gif") {
    if (file.size > 4000000) throw new Error("This GIF is over 4 MB. Choose a smaller one.");
  } else {
    const scale = Math.min(1, 1600 / Math.max(width, height));
    const canvas = document.createElement("canvas");
    width = canvas.width = Math.max(1, Math.round(width * scale));
    height = canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext("2d");
    context.drawImage(bitmap, 0, 0, width, height);
    const make = type => new Promise(resolve => canvas.toBlob(resolve, type, .85));
    // WebP keeps see-through areas. Browsers that can't make it return a PNG, so use JPEG there unless it's small.
    blob = await make("image/webp");
    if (blob?.type !== "image/webp" && !(blob?.size < 700000)) {
      context.globalCompositeOperation = "destination-over";
      context.fillStyle = "#fff";
      context.fillRect(0, 0, width, height);
      blob = await make("image/jpeg");
    }
    if (!blob || blob.size > 4000000) throw new Error("This picture is too large.");
  }
  const data = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(",")[1]);
    reader.onerror = () => reject(new Error("This picture can’t be opened."));
    reader.readAsDataURL(blob);
  });
  return { data, type: blob.type, width, height };
}

function showAnnouncements(announcements) {
  if (editing && !announcements.some(({ id }) => id === editing.id)) editAnnouncement(null);
  const rows = announcements.map(({ id, kind, text, at, picture }) => {
    const row = document.createElement("li");
    const message = document.createElement("p");
    message.append(...cmLayout.announcementText(text));
    const details = document.createElement("small");
    details.textContent = (kind === "banner" ? "Banner" : "Popup") + " · Sent " + new Date(at).toLocaleString();
    const off = document.createElement("button");
    off.type = "button";
    off.textContent = "Turn off";
    off.onclick = () => save("announcement-off", { id });
    const edit = document.createElement("button");
    edit.type = "button";
    edit.textContent = "Edit";
    edit.onclick = () => editAnnouncement({ id, kind, text, picture });
    row.append(message, ...(picture ? [announcementImage(picture)] : []), details, " ", ...(level >= 4 ? [edit, " "] : []), off);
    return row;
  });
  if (!rows.length) {
    const empty = document.createElement("li");
    empty.textContent = "No announcements are on.";
    rows.push(empty);
  }
  byId("announcement-list").replaceChildren(...rows);
  cmLayout.showBanners(announcements.filter(({ kind }) => kind === "banner"));
}

const suggestionStatuses = { new: "New", planned: "Planned", done: "Done", declined: "Not planned" };
const suggestionApp = app => app === "other" ? "Something else" : apps[app] || cmDesigner.pageNames[app] || app;
let suggestions = [];

function showSuggestions() {
  const statusFilter = byId("suggestion-status"), appFilter = byId("suggestion-app");
  const chosen = { status: statusFilter.value || "new", app: appFilter.value };
  const count = status => suggestions.filter(item => status === "all" || item.status === status).length;
  statusFilter.replaceChildren(...Object.entries({ ...suggestionStatuses, all: "All" })
    .map(([value, title]) => new Option(title + " (" + count(value) + ")", value)));
  statusFilter.value = chosen.status;
  // Keeps the chosen app when its last suggestion is deleted, so the list doesn't change to every app.
  const used = [...new Set([...suggestions.map(({ app }) => app), ...(chosen.app ? [chosen.app] : [])])];
  appFilter.replaceChildren(new Option("Every app", ""), ...used.map(app => new Option(suggestionApp(app), app))
    .sort((a, b) => a.text.localeCompare(b.text)));
  appFilter.value = chosen.app;
  const rows = suggestions.filter(({ status, app }) => (chosen.status === "all" || status === chosen.status) &&
    (!chosen.app || app === chosen.app)).map(({ id, email, app, kind, text, at, status, phone }) => {
    const row = document.createElement("li");
    const heading = document.createElement("strong");
    heading.textContent = (kind === "idea" ? "Idea" : "Problem") + " · " + suggestionApp(app);
    const message = document.createElement("p");
    message.textContent = text;
    const details = document.createElement("small");
    details.textContent = email + " · " + new Date(at).toLocaleString() + (phone ? " · Sent from a phone" : "");
    const choice = document.createElement("select");
    choice.append(...Object.entries(suggestionStatuses).map(([value, title]) => new Option(title, value)));
    choice.value = status;
    choice.setAttribute("aria-label", "Status");
    choice.onchange = async () => {
      if (!await save("suggestion-status", { id, status: choice.value })) choice.value = status;
    };
    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "Delete";
    remove.onclick = () => {
      if (window.confirm("Delete this suggestion? This can’t be undone.")) save("suggestion-delete", { id });
    };
    const controls = document.createElement("div");
    controls.className = "admin-actions";
    controls.append(choice, remove);
    row.append(heading, message, details, controls);
    return row;
  });
  if (!rows.length) {
    const empty = document.createElement("li");
    empty.textContent = suggestions.length ? "No suggestions match." : "No suggestions yet.";
    rows.push(empty);
  }
  byId("suggestion-list").replaceChildren(...rows);
}
byId("suggestion-status").onchange = byId("suggestion-app").onchange = showSuggestions;

async function refresh() {
  const data = await cmSession.request("platform-admin-list");
  owner = Boolean(data.owner);
  reviewer = Boolean(data.reviewer);
  layoutManager = Boolean(data.layoutManager);
  adminApps = data.adminApps || [];
  level = data.level || 0;
  const role = owner ? 5 : mySpecialties().length > 1 ? -3 : mySpecialties()[0] ?? level;
  byId("signed-in-role").textContent = owner ? "Signed in as Owner" :
    "Signed in as " + (role === -3 ? mixName(mySpecialties()) : roleName(role)) + (role < 0 ? "" : " administrator");
  byId("signed-in-role").hidden = false;
  showGuide(role);
  showPermissions(role);
  maintenance = { computer: data.maintenance, phone: data.maintenancePhone ?? data.maintenance };
  accounts = data.accounts || [];
  const storageUsed = byId("storage-used");
  storageUsed.hidden = !data.storage;
  if (data.storage) {
    const percent = Math.round(data.storage.used / data.storage.limit * 100);
    storageUsed.textContent = "Shared storage: " + Math.round(data.storage.used / 1000) + " of " + data.storage.limit / 1000 + " KB used (" + percent + "%)." +
      (percent >= 80 ? " It’s nearly full, and apps can’t save once it is. Export the activity log to make room." : "");
  }
  // Only Level 3 and higher get these, and only Level 4 and higher can write them.
  byId("announcement-form").hidden = level < 4;
  if (data.announcements) showAnnouncements(data.announcements);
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
  const paused = { computer: data.paused || [], phone: data.pausedPhone || data.paused || [] };
  for (const [app, inputs] of pausedRows) {
    for (const device of Object.keys(devices)) inputs[device].checked = paused[device].includes(app);
  }
  showAccount();
  showRoleRestriction();
  if (data.suggestions) {
    suggestions = data.suggestions;
    showSuggestions();
  }
  showActions({ "invitation-requests": requests.length, suggestions: suggestions.filter(({ status }) => status === "new").length });
  for (const [device, { status, toggle }] of Object.entries(systemControls)) {
    const title = devices[device];
    toggle.textContent = (maintenance[device] ? "Re-enable" : "Temporarily disable") + " CM Apps on " + title;
    status.textContent = "CM Apps is " + (maintenance[device] ? "temporarily disabled" : "available") + " on " + title + ".";
  }
  byId("ban-control").hidden = level < 4;
  byId("delete-control").hidden = !owner;
  byId("clear-all-rejections").hidden = level < 4;
  for (const option of byId("administrator-level").options) {
    option.hidden = !owner && Number(option.value) > 2;
    option.disabled = option.hidden;
  }
  if (!owner && byId("administrator-level").selectedOptions[0]?.disabled) byId("administrator-level").value = "1";
  if (level >= 4) {
    const rows = accounts.filter(account => account.adminLevel).map(account => {
      const row = document.createElement("li");
      row.append(account.email + " · " + accountRole(account) + " ");
      if (accountRestriction(account.email, true)) return row;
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
          previousComputer: "Previously paused on computers", previousPhone: "Previously paused on phones",
          pausedComputer: "Paused on computers", pausedPhone: "Paused on phones",
          restrictedComputer: "Restricted on computers", restrictedPhone: "Restricted on phones",
          banned: "Banned", emailInvited: "Email invite", motivationInvited: "Motivation invite",
          previousLevel: "Previous level", level: "Level", mix: "Levels in the mix", adminApps: "Apps they manage", app: "App", kind: "Type", message: "Message", picture: "Picture", apps: "Apps", link: "Opened a share link", cleared: "Rejections cleared", status: "Status" };
        detail.textContent = (labels[key] || key) + " · " + (Array.isArray(value)
          ? value.map(item => key === "mix" ? roleName(item) : apps[item] || cmDesigner.pageNames[item] || item).join(", ") || "None"
          : typeof value === "boolean" ? value ? "Yes" : "No" : key === "status" ? suggestionStatuses[value] || value : key === "app" ? apps[value] || cmDesigner.pageNames[value] || value
            : (key === "level" || key === "previousLevel") && value < 0 ? roleName(value) : String(value));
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
    return true;
  } catch (error) {
    status.textContent = error.message;
  } finally {
    controls.inert = false;
  }
}

actionSelect.addEventListener("change", () => {
  // Both managers share one editor, so check before unpublished changes are replaced.
  const next = { "layout-manager": "layout", "app-manager": "apps" }[actionSelect.value];
  if (next && !cmDesigner.canLeave(next)) {
    actionSelect.value = shownAction;
    return;
  }
  status.textContent = "";
  history.replaceState(null, "", "#" + actionSelect.value);
  showAction();
});
email.addEventListener("input", showAccount);
for (const [device, { toggle }] of Object.entries(systemControls)) toggle.onclick = () => {
  if (maintenance[device] || window.confirm("Temporarily disable CM Apps on " + devices[device] +
      " for all users? Level 4 administrators can re-enable it.")) {
    save("maintenance", { disabled: !maintenance[device], device });
  }
};
byId("mix-levels").append(...specialties.map(value => {
  const label = document.createElement("label");
  const input = Object.assign(document.createElement("input"), { type: "checkbox", value });
  input.onchange = () => { showRoleChoices(); showRoleRestriction(); };
  label.append(input, " " + roleName(value));
  return label;
}));
byId("administrator-apps").append(...Object.entries(cmDesigner.pageNames).map(([app, title]) => {
  const label = document.createElement("label");
  const input = Object.assign(document.createElement("input"), { type: "checkbox", value: app });
  input.onchange = showRoleRestriction;
  label.append(input, " " + title);
  return label;
}));
const checkedIn = id => [...byId(id).querySelectorAll("input:checked")].map(input => input.value);
const checkOnly = (id, values) => {
  for (const input of byId(id).querySelectorAll("input")) input.checked = values.map(String).includes(input.value);
};
function showRoleChoices() {
  const chosen = byId("administrator-level").value;
  byId("mix-levels").hidden = chosen !== "-3";
  byId("administrator-apps").hidden = chosen !== "-4" && !(chosen === "-3" && checkedIn("mix-levels").includes("-4"));
}
byId("administrator-level").addEventListener("change", () => { showRoleChoices(); showRoleRestriction(); });
roleForm.elements.email.addEventListener("input", event => {
  // Start from what an administrator already has, so saving changes only what's edited here.
  const account = accounts.find(user => user.adminLevel && user.email.toLowerCase() === event.target.value.trim().toLowerCase());
  if (account && !accountRestriction(account.email, true)) {
    byId("administrator-level").value = account.adminLevel;
    checkOnly("mix-levels", account.mix || []);
    checkOnly("administrator-apps", account.adminApps || []);
    showRoleChoices();
  }
  showRoleRestriction();
});
roleForm.onsubmit = event => {
  event.preventDefault();
  const address = event.currentTarget.elements.email.value;
  if (accountRestriction(address, true)) return;
  const nextLevel = Number(event.currentTarget.elements.level.value);
  const mix = checkedIn("mix-levels").map(Number);
  const managed = byId("administrator-apps").hidden ? null : checkedIn("administrator-apps");
  if (nextLevel === -3 && mix.length < 2) {
    byId("administrator-role-status").textContent = "Choose two or more levels to mix.";
    return;
  }
  if (managed && !managed.length) {
    byId("administrator-role-status").textContent = "Choose at least one app they can manage.";
    return;
  }
  if (window.confirm("Grant administrator access to " + address + "?")) {
    save("role", { email: address, level: nextLevel, ...(nextLevel === -3 && { mix }), ...(managed && { adminApps: managed }) });
  }
};
byId("announcement-form").onsubmit = async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const kind = form.elements.kind.value;
  const text = form.elements.text.value;
  if (!editing && !window.confirm("Send this " + kind + " to everyone who uses CM Apps?")) return;
  const button = byId("announcement-save");
  const label = button.textContent;
  button.textContent = "Saving…";
  const alt = form.elements.alt.value;
  const picture = kind === "popup" && announcementPicture
    ? { alt, ...(announcementPicture.data && { data: announcementPicture.data, width: announcementPicture.width, height: announcementPicture.height }) } : undefined;
  if (await save(editing ? "announcement-edit" : "announcement-send", { ...(editing && { id: editing.id }), kind, text, picture })) editAnnouncement(null);
  else {
    button.textContent = label;
    byId("announcement-feedback").textContent = status.textContent;
  }
};
byId("announcement-form").addEventListener("input", previewAnnouncement);
byId("announcement-form").elements.picture.onchange = async event => {
  const input = event.currentTarget;
  const problem = byId("announcement-picture-problem");
  const [file] = input.files;
  if (!file) return;
  const button = byId("announcement-save");
  input.disabled = button.disabled = true;
  problem.textContent = "Adding the picture…";
  try {
    announcementPicture = await readPicture(file);
    byId("announcement-form").elements.alt.value = "";
    problem.textContent = "";
  } catch (error) {
    problem.textContent = error.message;
  } finally {
    // The preview shows the chosen picture, so the same file can be picked again.
    input.value = "";
    input.disabled = button.disabled = false;
    previewAnnouncement();
  }
};
byId("announcement-picture-remove").onclick = () => {
  announcementPicture = null;
  previewAnnouncement();
};
byId("announcement-link").onclick = () => {
  const { text } = byId("announcement-form").elements;
  showLinkFields(byId("announcement-link-fields").hidden);
  if (byId("announcement-link-fields").hidden) return;
  byId("announcement-link-words").value = text.value.slice(text.selectionStart, text.selectionEnd).slice(0, 100);
  byId("announcement-link-words").focus();
};
byId("announcement-link-insert").onclick = insertLink;
byId("announcement-link-fields").onkeydown = event => {
  // Enter would send the announcement.
  if (event.key !== "Enter" || event.target.tagName !== "INPUT") return;
  event.preventDefault();
  insertLink();
};
byId("announcement-cancel").onclick = () => editAnnouncement(null);
byId("audit-reload").onclick = () => refreshAudit().catch(error => { status.textContent = error.message; });
byId("audit-more").onclick = () => refreshAudit(true).catch(error => { status.textContent = error.message; });
byId("audit-exports-reload").onclick = () => refreshAuditExports().catch(error => { status.textContent = error.message; });
byId("audit-export").onclick = async event => {
  const button = event.currentTarget;
  const message = byId("audit-export-status");
  button.disabled = true;
  message.textContent = "Connecting to Google Drive…";
  try {
    const driveToken = await cmSession.allowGoogle("drive");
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
  save("pause", { apps: pausedOn("computer"), phoneApps: pausedOn("phone") });
});
userForm.addEventListener("submit", event => {
  event.preventDefault();
  if (byId("save-user-access").disabled) return;
  const data = { email: email.value, banned: userForm.elements.banned.checked, apps: [], phoneApps: [] };
  for (const [app, { invited, restricted }] of appRows) {
    if (restricted.computer.checked) data.apps.push(app);
    if (restricted.phone.checked) data.phoneApps.push(app);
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
