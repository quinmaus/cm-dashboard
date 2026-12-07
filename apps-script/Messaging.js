function messagingRequest_(session, action, value) {
  if (typeof isChecklistApi_ !== "function" || !isChecklistApi_()) {
    throw new Error("Messaging is unavailable.");
  }
  checklistSession_(session, action);
  if (action === "account") return { email: session.email };
  if (action === "signout") return {};

  const store = PropertiesService.getScriptProperties();
  const sender = session.email.toLowerCase();
  if (action === "messages-list") return { messages: inboxWithPolls_(store, sender) };
  if (action === "messages-task") {
    return changeChecklistRecord_(store, checklistKey_(session.email), "add", value, false, session.email);
  }
  if (action !== "messages-send" && action !== "messages-delete") {
    throw new Error("Unknown messaging action.");
  }

  const sending = action === "messages-send";
  const recipient = sending && typeof value?.to === "string" ? value.to.trim().toLowerCase() : "";
  const body = sending && typeof value?.body === "string" ? value.body.trim() : "";
  if (sending && (recipient.length > 254 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(recipient))) {
    throw new Error("Enter the recipient’s Google account email.");
  }
  if (sending && (!body || body.length > 400)) {
    throw new Error("Enter a message between 1 and 400 characters.");
  }

  const key = inboxKey_(sending ? recipient : sender);
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const messages = readInbox_(store, key);
    if (!sending) {
      const remaining = messages.filter(message => message.id !== value);
      if (remaining.length) store.setProperty(key, JSON.stringify(remaining));
      else store.deleteProperty(key);
      return { messages: inboxWithPolls_(store, sender, remaining) };
    }

    messages.unshift({ id: Utilities.getUuid(), from: sender, body, sentAt: Date.now() });
    const serialized = JSON.stringify(messages);
    if (Utilities.newBlob(serialized).getBytes().length > 8500) {
      throw new Error("This inbox is full. Try again later.");
    }
    const rateKey = "messaging.rate." + emailDigest_(sender);
    const cache = CacheService.getScriptCache();
    if (cache.get(rateKey)) throw new Error("Wait a few seconds before sending again.");
    cache.put(rateKey, "1", 5);
    store.setProperty(key, serialized);
    return {};
  } finally {
    lock.releaseLock();
  }
}

function inboxWithPolls_(store, email, messages = readInbox_(store, inboxKey_(email))) {
  return messages.map(message => {
    const pollId = store.getProperty(messagePollKey_(email, message.id));
    return pollId ? { ...message, pollId } : message;
  });
}

function messagePollKey_(email, id) {
  return "messaging.poll." + emailDigest_(email) + "." + id;
}

function inboxKey_(email) {
  return "messaging.inbox." + emailDigest_(email);
}

function emailDigest_(email) {
  return Utilities.base64EncodeWebSafe(
    Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, email)
  );
}

function readInbox_(store, key) {
  return JSON.parse(store.getProperty(key) || "[]");
}
