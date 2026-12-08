"use strict";

window.openMessaging = () => {
  const panel = document.getElementById("messaging");
  panel.innerHTML = `
    <section class="compose-pane" aria-label="Write a message">
    <h3>New message</h3>
    <form class="message-form">
      <label>Recipient’s Google account email
        <input name="to" type="email" maxlength="254" required>
      </label>
      <label>Message
        <textarea name="body" maxlength="400" rows="3" required></textarea>
      </label>
      <label class="message-email-option">
        <input name="gmail" type="checkbox">
        <span>Also email via Gmail <small>Opens a draft for you to send.</small></span>
      </label>
      <button>Send message</button>
    </form>
    <p class="message-status" role="status"></p>
    <p class="message-email-status" role="status" hidden></p>
    </section>
    <section class="inbox-pane" aria-label="Inbox">
    <h3>Inbox</h3>
    <button type="button" class="message-refresh">Refresh inbox</button>
    <ul class="messages"></ul>
    </section>`;
  const form = panel.querySelector("form");
  const send = form.querySelector("button");
  const status = panel.querySelector(".message-status");
  const emailStatus = panel.querySelector(".message-email-status");
  const inbox = panel.querySelector(".messages");
  const refresh = panel.querySelector(".message-refresh");
  const params = new URLSearchParams(location.search);
  let requestedMessage = params.get("message");
  const pollId = params.get("sharePoll");
  const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
  const pollUrl = id => "https://schedule.charlesmaus.com/?poll=" + id;
  if (uuid.test(pollId || "")) form.elements.body.value = pollUrl(pollId);
  panel.hidden = false;

  function render(messages) {
    inbox.replaceChildren();
    if (!messages.length) {
      const empty = document.createElement("li");
      empty.textContent = "Your inbox is empty.";
      inbox.append(empty);
    }
    for (const message of messages) {
      const item = document.createElement("li");
      const from = document.createElement("strong");
      from.textContent = message.from;
      const date = document.createElement("time");
      const sentAt = new Date(message.sentAt);
      date.dateTime = sentAt.toISOString();
      date.textContent = sentAt.toLocaleString();
      const body = document.createElement("p");
      for (const [index, line] of message.body.split("\n").entries()) {
        if (index) body.append(document.createElement("br"));
        const sharedPoll = /^https:\/\/schedule\.charlesmaus\.com\/\?poll=([\w-]+)$/.exec(line.trim());
        if (sharedPoll && uuid.test(sharedPoll[1])) {
          const anchor = document.createElement("a");
          anchor.href = pollUrl(sharedPoll[1]);
          anchor.textContent = "Open scheduling poll";
          body.append(anchor);
        } else body.append(line);
      }
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "Delete";
      remove.addEventListener("click", () =>
        updateInbox("messages-delete", message.id, remove, "Message deleted."));
      const plan = document.createElement("a");
      plan.href = message.pollId ? pollUrl(message.pollId) :
        "https://schedule.charlesmaus.com/?" + new URLSearchParams({ message: message.id });
      plan.textContent = message.pollId ? "Open linked poll" : "Create scheduling poll";
      item.append(from, date, body, taskForm(message), plan, remove);
      inbox.append(item);
      if (requestedMessage === message.id) {
        item.tabIndex = -1;
        item.focus();
        item.scrollIntoView({ block: "center" });
        requestedMessage = null;
      }
    }
  }

  function taskForm(message) {
    const details = document.createElement("details");
    details.innerHTML = `
      <summary>Create task</summary>
      <form class="message-form">
        <label>Task title <input name="title" maxlength="160" required></label>
        <label>Due date (optional) <input name="due" type="date"></label>
        <button>Save to my checklist</button>
        <p role="status"></p>
      </form>`;
    const task = details.querySelector("form");
    const result = task.querySelector("p");
    const id = crypto.randomUUID();
    task.elements.title.value = message.body.slice(0, 160);
    task.onsubmit = async event => {
      event.preventDefault();
      const button = event.submitter;
      button.disabled = true;
      result.textContent = "Saving…";
      try {
        await cmSession.request("messages-task", {
          ...Object.fromEntries(new FormData(task)), id, messageId: message.id
        });
        const link = document.createElement("a");
        link.href = "https://checklist.charlesmaus.com/?task=" + id;
        link.textContent = "Open task";
        result.replaceChildren("Task saved. ", link);
        for (const field of task.elements) field.disabled = true;
        window.reloadChecklist?.();
        window.refreshToday?.();
      } catch (error) {
        result.textContent = error.message;
        button.disabled = false;
      }
    };
    return details;
  }

  let inboxBusy = false;
  async function updateInbox(action, value, button, success = "") {
    if (inboxBusy) return;
    inboxBusy = true;
    button.disabled = true;
    status.textContent = "Updating inbox…";
    try {
      const result = await cmSession.request(action, value);
      render(result.messages);
      status.textContent = requestedMessage ? "That message is unavailable." : success;
      requestedMessage = null;
    } catch (error) {
      status.textContent = error.message;
    } finally {
      inboxBusy = false;
      button.disabled = false;
    }
  }

  refresh.addEventListener("click", () => updateInbox("messages-list", undefined, refresh));
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (send.disabled) return;
    const { to, body, gmail } = Object.fromEntries(new FormData(form));
    const draft = gmail ? new URL("https://mail.google.com/mail/") : null;
    let popup;
    if (draft) {
      draft.search = new URLSearchParams({
        view: "cm", fs: "1", to: to.trim(), su: "Message from CM Apps", body: body.trim()
      });
      popup = window.open("about:blank", "_blank");
      if (popup) popup.opener = null;
    }
    send.disabled = true;
    status.textContent = "Sending…";
    try {
      await cmSession.request("messages-send", { to, body });
      form.reset();
      status.textContent = "Message sent.";
      if (draft) {
        const link = document.createElement("a");
        link.href = draft.href;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.textContent = "Open Gmail draft";
        emailStatus.replaceChildren("To send the email too, review the draft in Gmail. ", link);
        emailStatus.hidden = false;
        if (popup && !popup.closed) popup.location.replace(draft.href);
      } else {
        emailStatus.replaceChildren();
        emailStatus.hidden = true;
      }
    } catch (error) {
      if (popup && !popup.closed) popup.close();
      status.textContent = error.message;
    } finally {
      send.disabled = false;
    }
  });
  refresh.click();
};
