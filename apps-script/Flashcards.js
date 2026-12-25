// Decks are private to each account. They are in the storage service (Storage.js), one record per deck.
const FLASHCARDS_DECK_LIMIT = 40;
const FLASHCARDS_CARD_LIMIT = 200;
// Days until a card returns, by the number of times in a row it was known.
const FLASHCARDS_DAYS = [0, 1, 2, 4, 8, 16, 32];

function flashcardsPrefix_(email) {
  return "flashcards." + emailDigest_(email.toLowerCase()) + ".";
}

// Cards are stored as [id, front, back, step, due]. A card that was never studied has no step or due.
function flashcardsView_({ cards, ...deck }) {
  return { ...deck, cards: cards.map(([id, front, back, step = 0, due = ""]) => ({ id, front, back, step, due })) };
}

function flashcardsRequest_(claims, action, value) {
  value = value || {};
  const email = claims.email;
  const store = cloudStore_();
  const prefix = flashcardsPrefix_(email);
  const today = planningDay_();
  if (action === "flashcards-list") {
    const decks = Object.values(store.getProperties(prefix)).map(json => flashcardsView_(JSON.parse(json))).sort((a, b) => a.title.localeCompare(b.title));
    return { decks, today, notes: platformCanUse_(email, "planning", claims) };
  }
  if (action === "flashcards-notes") {
    platformAccess_(email, "planning", claims);
    return { notes: planningItems_(PropertiesService.getScriptProperties().getProperties(), email).filter(item => item.kind === "note" && !item.archived && item.body)
      .map(({ id, title, body }) => ({ id, title, body })).sort((a, b) => a.title.localeCompare(b.title)) };
  }
  if (!["flashcards-save", "flashcards-delete", "flashcards-progress"].includes(action) || !scheduleId_(value.id)) {
    throw new Error("Choose a deck.");
  }
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    platformAccess_(email, "flashcards", claims);
    const key = prefix + value.id;
    if (action === "flashcards-delete") {
      store.deleteProperty(key);
      return { deleted: value.id };
    }
    const saved = JSON.parse(store.getProperty(key) || "null");
    if (action === "flashcards-progress") {
      if (!saved) throw new Error("This deck was deleted.");
      if (!Array.isArray(value.results) || !value.results.length || value.results.length > 1000) throw new Error("Invalid study results.");
      const cards = new Map(saved.cards.map(card => [card[0], card]));
      for (const result of value.results) {
        const [id, known] = Array.isArray(result) ? result : [];
        if (typeof known !== "boolean") throw new Error("Invalid study results.");
        const card = cards.get(id);
        if (!card) continue;
        const [, , , step = 0, due = ""] = card;
        // Studying early never moves a card further away.
        if (known && due > today) continue;
        const next = known ? Math.min(step + 1, FLASHCARDS_DAYS.length - 1) : 0;
        card[3] = next;
        card[4] = planningShift_(today, FLASHCARDS_DAYS[next]);
      }
      // The deck keeps its revision, so studying in one tab doesn't block editing in another.
      store.setProperty(key, JSON.stringify(saved));
      return { deck: flashcardsView_(saved), today };
    }
    if ((saved?.revision || null) !== (value.revision || null)) {
      throw new Error("This deck changed somewhere else. Reload the page before saving.");
    }
    if (!saved && Object.keys(store.getProperties(prefix)).length >= FLASHCARDS_DECK_LIMIT) {
      throw new Error("You can keep up to " + FLASHCARDS_DECK_LIMIT + " decks.");
    }
    const title = typeof value.title === "string" ? value.title.trim() : "";
    if (!title || title.length > 100) throw new Error("Name the deck with 1 to 100 characters.");
    if (!Array.isArray(value.cards) || !value.cards.length) throw new Error("Add at least one card.");
    if (value.cards.length > FLASHCARDS_CARD_LIMIT) throw new Error("A deck can have up to " + FLASHCARDS_CARD_LIMIT + " cards.");
    const before = new Map((saved?.cards || []).map(card => [card[0], card]));
    const seen = new Set();
    const cards = value.cards.map(card => {
      const id = card?.id;
      if (typeof id !== "string" || !/^[a-z0-9]{6,12}$/.test(id) || seen.has(id)) throw new Error("A card is invalid.");
      seen.add(id);
      const side = (text, limit, name) => {
        const clean = typeof text === "string" ? text.trim() : "";
        if (!clean || clean.length > limit) throw new Error("Each card needs a " + name + " of up to " + limit + " characters.");
        return clean;
      };
      return [id, side(card.front, 300, "front"), side(card.back, 600, "back"), ...(before.get(id) || []).slice(3)];
    });
    const deck = { id: value.id, title, revision: Utilities.getUuid(), cards };
    store.setProperty(key, JSON.stringify(deck));
    return { deck: flashcardsView_(deck), today };
  } finally {
    lock.releaseLock();
  }
}
