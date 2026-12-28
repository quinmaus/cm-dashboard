"use strict";

const id = name => document.getElementById(name);
const status = id("status");
let email, connected = false, page, request = 0, folder = "INBOX", query = "";
let replyTo;

async function gmail(path, options = {}, retried = false) {
  const accessToken = await cmSession.google("mail");
  if (!accessToken) {
    id("connect").hidden = false;
    throw new Error("Gmail needs your permission. Choose Connect Gmail.");
  }
  const response = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/" + path, {
    ...options, credentials: "omit", cache: "no-store",
    headers: { Authorization: "Bearer " + accessToken, "Content-Type": "application/json" }
  });
  if (response.status === 401) {
    cmSession.forgetGoogle("mail");
    if (!retried) return gmail(path, options, true);
    throw new Error("Gmail did not accept the connection. Reload and try again.");
  }
  if (!response.ok) {
    const result = await response.json().catch(() => null);
    const reasons = [...(result?.error?.errors || []), ...(result?.error?.details || [])].map(entry => entry.reason);
    if (reasons.some(reason => ["ACCESS_TOKEN_SCOPE_INSUFFICIENT", "insufficientPermissions"].includes(reason))) {
      throw new Error("Gmail did not grant the required permission. Reconnect Gmail and allow the requested access.");
    }
    if (reasons.some(reason => ["SERVICE_DISABLED", "accessNotConfigured"].includes(reason))) {
      throw new Error("The Gmail API is disabled for CM Email. Contact the CM Apps administrator.");
    }
    const detail = result?.error?.message;
    throw new Error(`Gmail rejected the request (HTTP ${response.status}).${typeof detail === "string" ? " " + detail : ""}`);
  }
  return response.json();
}

function lock(error) {
  connected = false;
  closeReader();
  id("mailbox").hidden = true;
  id("messages").replaceChildren();
  id("message").textContent = "Select a message to read it.";
  if (id("composer").open) id("composer").close();
  if (id("filer").open) id("filer").close();
  replyTo = undefined;
  status.textContent = error.message;
}

async function checkAccess() {
  try { await cmSession.request("account"); }
  catch (error) { lock(error); throw error; }
}

// Phones show either the message list or one message, and the phone's own Back button closes a message.
const columns = document.querySelector(".mail-columns");
let listScroll = 0;
function showReader() {
  if (!columns.hasAttribute("data-reading")) {
    listScroll = scrollY;
    if (cmLayout.phone.matches) history.pushState({ reading: true }, "");
  }
  columns.setAttribute("data-reading", "");
  if (cmLayout.phone.matches) scrollTo(0, 0);
}
function closeReader() {
  if (!columns.hasAttribute("data-reading")) return;
  columns.removeAttribute("data-reading");
  if (cmLayout.phone.matches) scrollTo(0, listScroll);
}
function leaveReader() {
  if (history.state?.reading) history.back();
  else closeReader();
}
window.addEventListener("popstate", closeReader);

function report(error) { status.textContent = error.message; }
// "Sam Lee <sam@example.com>, other@example.com" -> "Sam Lee, other@example.com"
const displayName = value => value.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map(part => {
  const named = part.match(/^\s*"?([^"<]*?)"?\s*<[^<>]*>\s*$/);
  return (named?.[1] || part.replace(/[<>]/g, "")).trim();
}).filter(Boolean).join(", ");
function shortDate(date) {
  const now = new Date();
  if (date.toDateString() === now.toDateString()) return date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return date.toLocaleDateString(undefined, date.getFullYear() === now.getFullYear()
    ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" });
}
const header = (message, key) => message.payload?.headers?.find(item => item.name.toLowerCase() === key)?.value || "";
const decode = raw => new TextDecoder().decode(Uint8Array.from(
  atob(raw.replace(/-/g, "+").replace(/_/g, "/")), char => char.charCodeAt(0)));

function messagePart(part, mimeType) {
  if (part.filename || part.mimeType === "message/rfc822") return "";
  if (part.mimeType === mimeType && part.body?.data) return decode(part.body.data);
  for (const child of part.parts || []) {
    const text = messagePart(child, mimeType);
    if (text) return text;
  }
  return "";
}

function formattedBody(html) {
  const template = document.createElement("template");
  template.innerHTML = html;
  const allowed = new Set("a b blockquote br caption code dd div dl dt em h1 h2 h3 h4 h5 h6 hr i li ol p pre s small span strong sub sup table tbody td th thead tr u ul".split(" "));
  const omitted = new Set(["script", "style", "head", "iframe", "object", "form", "svg", "math", "template"]);
  function appendSafe(parent, children) {
    for (const child of children) {
      if (child.nodeType === Node.TEXT_NODE) {
        parent.append(child.textContent);
      } else if (child.nodeType === Node.ELEMENT_NODE && !omitted.has(child.localName)) {
        const tag = child.localName;
        const element = allowed.has(tag) ? document.createElement(tag) : parent;
        if (tag === "a") {
          const href = child.getAttribute("href")?.trim();
          if (/^https?:\/\//i.test(href || "")) {
            element.href = href;
            element.target = "_blank";
            element.rel = "noopener noreferrer";
          }
        }
        appendSafe(element, child.childNodes);
        if (element !== parent) parent.append(element);
      }
    }
  }
  const body = document.createElement("div");
  body.className = "mail-body";
  appendSafe(body, template.content.childNodes);
  return body;
}

function plainBody(text) {
  const body = document.createElement("pre");
  let offset = 0;
  for (const match of text.matchAll(/\[([^\]\r\n]+)\]\((https?:\/\/[^\s)]+)\)/gi)) {
    const link = document.createElement("a");
    link.textContent = match[1];
    link.href = match[2];
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    body.append(text.slice(offset, match.index), link);
    offset = match.index + match[0].length;
  }
  body.append(text.slice(offset));
  return body;
}

async function openMessage(messageId) {
  await checkAccess();
  const message = await gmail("messages/" + encodeURIComponent(messageId) + "?format=full");
  const title = document.createElement("h2");
  title.textContent = header(message, "subject") || "(No subject)";
  const sender = document.createElement("p");
  sender.textContent = header(message, "from");
  const payload = message.payload || {};
  const html = messagePart(payload, "text/html");
  let body = html ? formattedBody(html) : null;
  if (!body?.textContent.trim()) {
    body = plainBody(messagePart(payload, "text/plain") || message.snippet || "No message preview.");
  }
  const original = document.createElement("a");
  original.href = "https://mail.google.com/mail/?authuser=" + encodeURIComponent(email) + "#all/" + encodeURIComponent(message.id);
  original.textContent = "Open in Gmail";
  original.target = "_blank";
  original.rel = "noopener noreferrer";
  const reply = document.createElement("button");
  reply.textContent = "Reply";
  reply.onclick = () => compose(message);
  const remove = document.createElement("button");
  remove.textContent = "Delete";
  remove.onclick = () => changeMessage(message, remove, "trash");
  const archive = document.createElement("button");
  archive.textContent = "Archive";
  archive.hidden = !message.labelIds?.includes("INBOX");
  archive.onclick = () => changeMessage(message, archive, "archive");
  const file = document.createElement("button");
  file.textContent = "File this email";
  file.hidden = !window.cmAppAccess?.letters;
  file.onclick = () => fileMessage(message, body);
  const back = document.createElement("button");
  back.className = "mail-back";
  back.textContent = "‹ Back to messages";
  back.onclick = leaveReader;
  id("message").replaceChildren(back, title, sender, body, reply, " ", file, " ", archive, " ", remove, " ", original);
  showReader();
}

async function changeMessage(message, button, action) {
  const trash = action === "trash";
  if (trash && !window.confirm("Move this message to Gmail Trash?")) return;
  const buttons = [...id("message").querySelectorAll("button")];
  for (const control of buttons) control.disabled = true;
  try {
    await checkAccess();
    const options = { method: "POST" };
    if (!trash) options.body = JSON.stringify({ removeLabelIds: ["INBOX"] });
    await gmail("messages/" + encodeURIComponent(message.id) + (trash ? "/trash" : "/modify"), options);
    if (button.isConnected) {
      id("message").textContent = "Select a message to read it.";
      leaveReader();
    }
    await list();
    status.textContent = trash ? "Moved to Gmail Trash." : "Archived.";
  } catch (error) {
    report(error);
  } finally {
    for (const control of buttons) control.disabled = false;
  }
}

async function list(append = false) {
  const current = ++request;
  await checkAccess();
  const params = new URLSearchParams({ maxResults: cmLayout.setting("count") });
  if (folder) params.append("labelIds", folder);
  if (query) params.set("q", query);
  if (append && page) params.set("pageToken", page);
  status.textContent = "Loading mail…";
  const result = await gmail("messages?" + params);
  const messages = await Promise.all((result.messages || []).map(item =>
    gmail("messages/" + encodeURIComponent(item.id) + "?format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=To")));
  if (current !== request || !connected) return;
  if (!append) id("messages").replaceChildren();
  for (const message of messages) {
    const row = document.createElement("li");
    const button = document.createElement("button");
    const unread = message.labelIds?.includes("UNREAD");
    const sent = message.labelIds?.includes("SENT") && !message.labelIds?.includes("INBOX");
    const who = document.createElement("span");
    who.className = "mail-from";
    who.textContent = (sent ? "To " + displayName(header(message, "to")) : displayName(header(message, "from"))) || "(Unknown sender)";
    const when = document.createElement("time");
    const date = new Date(Number(message.internalDate));
    if (!Number.isNaN(date.getTime())) {
      when.dateTime = date.toISOString();
      when.textContent = shortDate(date);
    }
    const subject = document.createElement("span");
    subject.className = "mail-subject";
    subject.textContent = header(message, "subject") || "(No subject)";
    button.append(who, when, subject);
    button.classList.toggle("unread", Boolean(unread));
    if (unread) button.setAttribute("aria-label", "Unread: " + subject.textContent + ", from " + who.textContent);
    button.onclick = () => openMessage(message.id).catch(report);
    row.append(button);
    id("messages").append(row);
  }
  page = result.nextPageToken;
  id("more").hidden = !page;
  status.textContent = messages.length ? "" : "No messages found.";
}

// Opens the mailbox with the Gmail permission from the CM Apps sign-in.
async function openMailbox() {
  if (!await cmSession.google("mail")) {
    id("connect").hidden = false;
    return;
  }
  id("connect").hidden = true;
  connected = true;
  id("mailbox").hidden = false;
  await list();
}
id("connect").onclick = async () => {
  try {
    await cmSession.allowGoogle("mail");
    await openMailbox();
  } catch (error) { report(error); }
};

for (const [button, label] of [["inbox", "INBOX"], ["sent", "SENT"]]) {
  id(button).onclick = () => { folder = label; query = ""; id("search").reset(); list().catch(report); };
}
id("search").onsubmit = event => {
  event.preventDefault();
  folder = "";
  query = event.currentTarget.elements.query.value.trim();
  list().catch(report);
};
id("more").onclick = () => {
  const more = id("more");
  more.disabled = true;
  list(true).catch(report).finally(() => { more.disabled = false; });
};
function compose(message) {
  const form = id("send");
  form.reset();
  replyTo = message;
  id("send-status").textContent = "";
  if (message) {
    const address = header(message, "reply-to") || header(message, "from");
    form.elements.to.value = address.match(/<([^<>]+)>\s*$/)?.[1] || address.trim();
    const subject = header(message, "subject");
    form.elements.subject.value = /^re:/i.test(subject) ? subject : "Re: " + subject;
  }
  form.querySelector("h2").textContent = message ? "Reply" : "New message";
  id("composer").showModal();
}
id("compose").onclick = () => compose();
id("close-compose").onclick = () => id("composer").close();
id("send").onsubmit = async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = event.submitter;
  const { subject, body } = Object.fromEntries(new FormData(form));
  // Accept "a@b.com, c@d.com" and "Sam <sam@b.com>"; send bare addresses only.
  const addresses = form.elements.to.value.split(/[,;]/).map(part => part.trim()).filter(Boolean)
    .map(part => part.match(/<([^<>]+)>\s*$/)?.[1].trim() || part);
  const invalid = addresses.find(address => !/^[^\s@<>",;\r\n]+@[^\s@<>",;\r\n]+\.[^\s@<>",;\r\n]+$/.test(address));
  if (!addresses.length || invalid) {
    id("send-status").textContent = invalid ? "Check this address: " + invalid : "Add at least one recipient.";
    form.elements.to.focus();
    return;
  }
  const to = addresses.join(", ");
  const encode = value => btoa(Array.from(new TextEncoder().encode(value), byte => String.fromCharCode(byte)).join(""));
  const text = encode(body).match(/.{1,76}/g).join("\r\n");
  const parent = replyTo && header(replyTo, "message-id").match(/^<[^<>\s]+>$/)?.[0];
  const references = replyTo ? (header(replyTo, "references").match(/<[^<>\s]+>/g) || []).slice(-12) : [];
  if (parent) references.push(parent);
  const threadHeaders = parent ? ["In-Reply-To: " + parent, "References: " + references.join(" ")] : [];
  const mime = ["To: " + to, "Subject: =?UTF-8?B?" + encode(subject) + "?=", ...threadHeaders, "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64", "", text].join("\r\n");
  button.disabled = true;
  try {
    await checkAccess();
    await gmail("messages/send", { method: "POST", body: JSON.stringify({
      threadId: parent ? replyTo.threadId : undefined,
      raw: encode(mime).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
    }) });
    form.reset();
    id("send-status").textContent = "";
    id("composer").close();
    status.textContent = "Email sent.";
  } catch (error) {
    id("send-status").textContent = error.message;
  } finally { button.disabled = false; }
};

// ---- Letters to file ----

const lettersLink = (letter, text) => {
  const link = document.createElement("a");
  link.href = "https://letters.charlesmaus.com/?" + new URLSearchParams({ letter });
  link.textContent = text;
  return link;
};

// Files that came with an email. Pictures that are part of its text are left out.
function attachments(part) {
  const about = name => part.headers?.find(item => item.name.toLowerCase() === name)?.value || "";
  if (part.filename && part.body?.attachmentId && !(/^inline/i.test(about("content-disposition")) && about("content-id"))) return [part];
  return (part.parts || []).flatMap(attachments);
}

// The words of an email. A request to CM Apps has a size limit, so a very long one is cut.
function wordsOf(body) {
  const words = body.innerText.replace(/\u00a0/g, " ").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  let text = words;
  while (JSON.stringify(text).length > 48000) text = text.slice(0, Math.floor(text.length * Math.min(.95, 48000 / JSON.stringify(text).length)));
  return { text, cut: text.length < words.length };
}

let filing;
async function fileMessage(message, body) {
  const form = id("file-form"), files = attachments(message.payload || {});
  // Trying again after a lost answer uses the same ID, so nothing is filed twice.
  const current = filing = { message, letter: crypto.randomUUID(), files, saved: new Map(), ...wordsOf(body), busy: false };
  form.reset();
  form.elements.title.value = header(message, "subject").trim().slice(0, 120);
  id("file-status").textContent = "";
  id("file-topics").replaceChildren();
  const list = id("file-attachments");
  list.hidden = !files.length;
  list.querySelectorAll("label").forEach(label => label.remove());
  files.forEach((part, index) => {
    const label = document.createElement("label"), box = document.createElement("input");
    Object.assign(box, { type: "checkbox", name: "file", value: String(index), checked: index < 10 });
    label.append(box, part.filename);
    list.append(label);
  });
  id("filer").showModal();
  form.elements.topic.focus();
  try {
    const { topics, filed } = await cmSession.request("letters-topics", { mail: message.id });
    if (filing !== current) return;
    id("file-topics").append(...topics.map(topic => new Option("", topic)));
    if (filed) id("file-status").replaceChildren("This email is already filed under " + filed.topic + ". ", lettersLink(filed.id, "Open it"));
  } catch (error) { if (filing === current) id("file-status").textContent = error.message; }
}

id("file-form").onsubmit = async event => {
  event.preventDefault();
  const current = filing, form = event.currentTarget, note = id("file-status");
  if (current.busy) return;
  const data = new FormData(form), chosen = data.getAll("file").map(Number);
  if (chosen.length > 10) { note.textContent = "Choose up to 10 files."; return; }
  current.busy = true;
  const buttons = form.querySelectorAll("button");
  for (const control of buttons) control.disabled = true;
  note.textContent = chosen.length ? "Saving to Google Drive…" : "Filing…";
  try {
    if (chosen.length) {
      const drive = await import("./letters-drive.js");
      await drive.connect();
      for (const index of chosen) {
        if (current.saved.has(index)) continue;
        const part = current.files[index];
        const { data: raw } = await gmail("messages/" + encodeURIComponent(current.message.id) + "/attachments/" + encodeURIComponent(part.body.attachmentId));
        const bytes = Uint8Array.from(atob(raw.replace(/-/g, "+").replace(/_/g, "/")), char => char.charCodeAt(0));
        current.saved.set(index, await drive.upload(new File([bytes], part.filename, { type: part.mimeType })));
      }
      note.textContent = "Filing…";
    }
    const date = new Date(Number(current.message.internalDate));
    const day = [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(number => String(number).padStart(2, "0")).join("-");
    await cmSession.request("letters-save", { id: current.letter, title: data.get("title"), topic: data.get("topic"), notes: data.get("notes"),
      from: displayName(header(current.message, "from")).slice(0, 120), day, files: chosen.map(index => current.saved.get(index)),
      remind: data.get("remind") ? { day: data.get("remind"), note: data.get("todo") } : null,
      mail: current.message.id, text: current.text, cut: current.cut });
    id("filer").close();
    status.replaceChildren("Filed under " + data.get("topic").trim() + ". ", lettersLink(current.letter, "Open it in Letters to file"));
  } catch (error) {
    note.textContent = error.message;
  } finally {
    current.busy = false;
    for (const control of buttons) control.disabled = false;
  }
};
id("filer").addEventListener("cancel", event => { if (filing?.busy) event.preventDefault(); });
id("close-filer").onclick = () => id("filer").close();

id("sign-in").onclick = () => cmSession.start().catch(report);
id("logout").onclick = async () => {
  try { await cmSession.request("signout"); }
  finally { cmSession.clear(); location.reload(); }
};
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && connected) checkAccess().catch(report);
});
cmSession.load().then(session => {
  id("sign-in").hidden = Boolean(session);
  if (!session) return;
  email = session.email;
  id("identity").textContent = email;
  id("logout").hidden = false;
  openMailbox().catch(report);
}).catch(error => {
  report(error);
  id("sign-in").hidden = false;
});
