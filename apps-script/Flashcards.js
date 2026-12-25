// Decks are private to each account. A deck's cards are split over numbered pages, because Script
// Properties hold at most 9 KB per value.
const FLASHCARDS_DECK_LIMIT = 40;
const FLASHCARDS_CARD_LIMIT = 200;
const FLASHCARDS_PAGE_BYTES = 8000;
// Every app shares one property store of about 500 KB, so decks may never fill it.
const FLASHCARDS_ACCOUNT_BYTES = 60000;
const FLASHCARDS_STORE_BYTES = 400000;
// Days until a card returns, by the number of times in a row it was known.
const FLASHCARDS_DAYS = [0, 1, 2, 4, 8, 16, 32];

function flashcardsPrefix_(email) {
  return "flashcards." + emailDigest_(email.toLowerCase()) + ".";
}

const flashcardsBytes_ = text => Utilities.newBlob(text).getBytes().length;

// Cards are stored as [id, front, back, step, due]. A card that was never studied has no step or due.
function flashcardsDeck_(records, key) {
  const deck = JSON.parse(records[key]);
  deck.cards = [];
  for (let page = 0; page < deck.pages; page++) deck.cards.push(...JSON.parse(records[key + ".p" + page]));
  return deck;
}

function flashcardsView_({ pages, cards, ...deck }) {
  return { ...deck, cards: cards.map(([id, front, back, step = 0, due = ""]) => ({ id, front, back, step, due })) };
}

function flashcardsWrite_(store, records, email, key, { cards, ...deck }, progress) {
  const pages = [];
  let page = [], size = 2;
  for (const card of cards) {
    const bytes = flashcardsBytes_(JSON.stringify(card)) + 1;
    if (page.length && size + bytes > FLASHCARDS_PAGE_BYTES) {
      pages.push(page);
      page = [];
      size = 2;
    }
    page.push(card);
    size += bytes;
  }
  if (page.length) pages.push(page);
  const updates = { [key]: JSON.stringify({ ...deck, pages: pages.length }) };
  pages.forEach((item, index) => { updates[key + ".p" + index] = JSON.stringify(item); });
  const own = name => name === key || name.startsWith(key + ".p");
  const others = Object.entries(records).filter(([name]) => !own(name));
  const total = entries => entries.reduce((sum, [name, value]) => sum + flashcardsBytes_(name + value), 0);
  const added = total(Object.entries(updates));
  // Making a deck smaller, or only recording progress, always works.
  const growing = !progress && added > total(Object.entries(records).filter(([name]) => own(name)));
  if (growing && total(others.filter(([name]) => name.startsWith(flashcardsPrefix_(email)))) + added > FLASHCARDS_ACCOUNT_BYTES) {
    throw new Error("Your decks are full. Delete some cards or a deck to make room.");
  }
  if (growing && total(others) + added > FLASHCARDS_STORE_BYTES) {
    throw new Error("CM Apps is low on space, so new cards can’t be saved right now.");
  }
  store.setProperties(updates);
  for (const name of Object.keys(records)) if (own(name) && !(name in updates)) store.deleteProperty(name);
}

function flashcardsRequest_(claims, action, value) {
  value = value || {};
  const email = claims.email;
  const store = PropertiesService.getScriptProperties();
  const prefix = flashcardsPrefix_(email);
  const today = planningDay_();
  if (action === "flashcards-list") {
    const records = store.getProperties();
    const decks = Object.keys(records).filter(key => key.startsWith(prefix) && scheduleId_(key.slice(prefix.length)))
      .map(key => flashcardsView_(flashcardsDeck_(records, key))).sort((a, b) => a.title.localeCompare(b.title));
    return { decks, today, notes: platformCanUse_(email, "planning", claims) };
  }
  if (action === "flashcards-notes") {
    platformAccess_(email, "planning", claims);
    return { notes: planningItems_(store.getProperties(), email).filter(item => item.kind === "note" && !item.archived && item.body)
      .map(({ id, title, body }) => ({ id, title, body })).sort((a, b) => a.title.localeCompare(b.title)) };
  }
  if (!["flashcards-save", "flashcards-delete", "flashcards-progress"].includes(action) || !scheduleId_(value.id)) {
    throw new Error("Choose a deck.");
  }
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    platformAccess_(email, "flashcards", claims);
    const records = store.getProperties();
    const key = prefix + value.id;
    const saved = records[key] ? flashcardsDeck_(records, key) : null;
    if (action === "flashcards-delete") {
      if (saved) for (const name of Object.keys(records)) if (name === key || name.startsWith(key + ".p")) store.deleteProperty(name);
      return { deleted: value.id };
    }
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
      flashcardsWrite_(store, records, email, key, saved, true);
      return { deck: flashcardsView_(saved), today };
    }
    if ((saved?.revision || null) !== (value.revision || null)) {
      throw new Error("This deck changed somewhere else. Reload the page before saving.");
    }
    if (!saved && Object.keys(records).filter(name => name.startsWith(prefix) && scheduleId_(name.slice(prefix.length))).length >= FLASHCARDS_DECK_LIMIT) {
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
    flashcardsWrite_(store, records, email, key, deck);
    return { deck: flashcardsView_(deck), today };
  } finally {
    lock.releaseLock();
  }
}
