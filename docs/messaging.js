"use strict";

window.openMessaging = () => {
  const panel = document.getElementById("messaging");
  panel.innerHTML = `
    <form class="message-form">
      <label>Recipient’s Google account email
        <input name="to" type="email" maxlength="254" required>
      </label>
      <label>Message
        <textarea name="body" maxlength="400" rows="3" required></textarea>
      </label>
      <button>Send message</button>
    </form>
    <p class="message-status" role="status"></p>
    <h3>Inbox</h3>
    <button type="button" class="message-refresh">Refresh inbox</button>
    <ul class="messages"></ul>`;
  const form = panel.querySelector("form");
  const send = form.querySelector("button");
  const status = panel.querySelector(".message-status");
  const inbox = panel.querySelector(".messages");
  const refresh = panel.querySelector(".message-refresh");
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
      body.textContent = message.body;
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "Delete";
      remove.addEventListener("click", () =>
        updateInbox("messages-delete", message.id, remove, "Message deleted."));
      item.append(from, date, body, remove);
      inbox.append(item);
    }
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
      status.textContent = success;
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
    send.disabled = true;
    status.textContent = "Sending…";
    try {
      await cmSession.request("messages-send", Object.fromEntries(new FormData(form)));
      form.reset();
      status.textContent = "Message sent.";
    } catch (error) {
      status.textContent = error.message;
    } finally {
      send.disabled = false;
    }
  });
  refresh.click();
};
