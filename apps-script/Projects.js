// Boards with cards. A board is private to its owner, or shared with everyone in one Group Space.
// Script Properties hold the small board records, which decide who may open a board. The cards are in the
// storage service (Storage.js), one record each, so people moving different cards don't overwrite each other.
const PROJECT_PREFIX = "project.";
// Boards share Script Properties with every app, so new ones stop once those pass 400 KB. A board's cards
// stay under 90 KB together, so they fit in the cache.
const PROJECT_LIMITS = { boards: 20, columns: 8, cards: 200, bytes: 90000, store: 400000, checks: 15, details: 2000 };

const projectKey_ = id => PROJECT_PREFIX + id;
const projectCardPrefix_ = id => "projects." + id + ".";

function projectBoards_(records) {
  return Object.entries(records).filter(([key]) => key.startsWith(PROJECT_PREFIX))
    .map(([, json]) => JSON.parse(json));
}

// The cards of several boards, by board id. Pages check for changes every 30 seconds, so cards are also
// cached. Each change to a board's cards gives the board a new version, so an old copy is never used.
function projectCards_(boards) {
  const cache = CacheService.getScriptCache();
  const result = {};
  const missing = boards.filter(board => {
    const saved = cache.get(projectCacheKey_(board));
    if (saved) result[board.id] = JSON.parse(saved);
    return !saved;
  });
  if (!missing.length) return result;
  const records = Object.entries(cloudStore_().getProperties(...missing.map(board => projectCardPrefix_(board.id))));
  for (const board of missing) {
    const cards = records.filter(([key]) => key.startsWith(projectCardPrefix_(board.id))).map(([, json]) => JSON.parse(json));
    result[board.id] = projectSort_(cards);
    projectCache_(cache, board, result[board.id]);
  }
  return result;
}

const projectCacheKey_ = board => "projects." + board.id + "." + board.version;
const projectSort_ = cards => cards.sort((a, b) => a.rank - b.rank || a.id.localeCompare(b.id));

function projectCache_(cache, board, cards) {
  try { cache.put(projectCacheKey_(board), JSON.stringify(cards), 21600); }
  catch { /* The cards are read from the storage service instead. */ }
}

// The last column holds finished cards.
const projectDone_ = (board, card) => card.column === board.columns[board.columns.length - 1].id;

// The space of a shared board, or null when it's private or this person isn't in the space.
function projectSpace_(records, board, email, useSpaces) {
  const json = useSpaces && board.space && records[SPACE_PREFIX + board.space];
  const space = json ? JSON.parse(json) : null;
  return space && spaceRole_(space, email) ? space : null;
}

function projectAllowed_(records, board, email, useSpaces) {
  return board.space ? Boolean(projectSpace_(records, board, email, useSpaces)) : board.owner === email;
}

// Every board this person can open, with its space and cards.
function projectVisible_(records, email, claims) {
  if (!platformCanUse_(email, "projects", claims)) return [];
  const useSpaces = platformCanUse_(email, "spaces", claims);
  const boards = projectBoards_(records).filter(board => projectAllowed_(records, board, email, useSpaces));
  const cards = projectCards_(boards);
  return boards.map(board => ({ board, space: projectSpace_(records, board, email, useSpaces), cards: cards[board.id] }));
}

// For Search and Today, which leave projects out while the storage service can't be reached.
function projectVisibleElsewhere_(records, email) {
  try { return projectVisible_(records, email); }
  catch { return []; }
}

// Sharing a board gives everyone in the space the app, as sharing a file does. The caller holds the script lock.
function projectInvite_(store, actor, space, emails = [space.owner, ...space.members]) {
  platformAutoInvite_(store, actor, emails, "projects");
}

// Cards go first, so a board is never lost while its cards remain.
function projectRemove_(store, boards) {
  if (!boards.length) return;
  cloudStore_().update({ removePrefix: boards.map(board => projectCardPrefix_(board.id)) });
  for (const board of boards) store.deleteProperty(projectKey_(board.id));
}

// The creator and the space's owner can change or delete a board.
const projectManage_ = (records, board, email) => board.owner === email ||
  Boolean(board.space) && JSON.parse(records[SPACE_PREFIX + board.space]).owner === email;

function projectView_(records, board, email, cards = projectCards_([board])[board.id]) {
  const space = board.space ? JSON.parse(records[SPACE_PREFIX + board.space]) : null;
  const members = space ? [space.owner, ...space.members] : [];
  return {
    id: board.id, title: board.title, columns: board.columns, revision: board.revision, space: space ? spaceSummary_(space) : null,
    mine: board.owner === email, manage: projectManage_(records, board, email), members,
    // Someone who left the space no longer holds its cards.
    cards: cards.map(card => ({ ...card, assignee: members.includes(card.assignee) ? card.assignee : "" })),
    today: planningDay_()
  };
}

function projectColumns_(columns) {
  if (!Array.isArray(columns) || columns.length < 2 || columns.length > PROJECT_LIMITS.columns ||
      columns.some(column => !scheduleId_(column?.id)) || new Set(columns.map(column => column.id)).size !== columns.length) {
    throw new Error("A board needs 2 to " + PROJECT_LIMITS.columns + " columns.");
  }
  return columns.map(column => ({ id: column.id, title: scheduleText_(column.title, 40) }));
}

function projectCard_(input, members) {
  const checks = input.checks || [];
  if (!Array.isArray(checks) || checks.length > PROJECT_LIMITS.checks) throw new Error("A card can have up to " + PROJECT_LIMITS.checks + " steps.");
  if (input.due && !scheduleDate_(input.due)) throw new Error("Choose a valid due date.");
  if (input.assignee && !members.includes(input.assignee)) throw new Error("Choose a current member of the space.");
  if (typeof input.details !== "string" || input.details.length > PROJECT_LIMITS.details) throw new Error("Use up to 2,000 characters for the details.");
  return { title: scheduleText_(input.title, 160), ...(input.details.trim() && { details: input.details.trim() }),
    ...(input.due && { due: input.due }), ...(input.assignee && { assignee: input.assignee }),
    ...(checks.length && { checks: checks.map(check => ({ title: scheduleText_(check?.title, 100), done: check.done === true })) }) };
}

// Where a card goes in a column: before another card, or at the end. Cards exclude the one being moved.
function projectRank_(cards, column, before) {
  const list = cards.filter(card => card.column === column);
  const at = before ? list.findIndex(card => card.id === before) : -1;
  if (at < 0) return list.length ? list[list.length - 1].rank + 1 : 1;
  return at ? (list[at - 1].rank + list[at].rank) / 2 : list[at].rank - 1;
}

function projectRequest_(claims, action, value) {
  if (typeof isChecklistApi_ !== "function" || !isChecklistApi_()) throw new Error("Projects is unavailable.");
  checklistSession_(claims, action);
  const input = value || {};
  const store = PropertiesService.getScriptProperties();
  const email = claims.email.toLowerCase();
  if (action === "projects-list") {
    const records = store.getProperties();
    const spaces = platformCanUse_(email, "spaces", claims)
      ? spaceSpaces_(records).filter(space => spaceRole_(space, email)).map(spaceSummary_) : [];
    const today = planningDay_();
    const boards = projectVisible_(records, email, claims).map(({ board, space, cards }) => {
      const open = cards.filter(card => !projectDone_(board, card));
      return { id: board.id, title: board.title, space: space ? spaceSummary_(space) : null, total: cards.length, open: open.length,
        late: open.filter(card => card.due && card.due < today).length };
    }).sort((a, b) => a.title.localeCompare(b.title));
    return { boards, spaces };
  }
  if (!scheduleId_(input.id)) throw new Error("Choose a project.");
  const useSpaces = platformCanUse_(email, "spaces", claims);
  const open = records => {
    const board = JSON.parse(records[projectKey_(input.id)] || "null");
    if (!board || !projectAllowed_(records, board, email, useSpaces)) throw new Error("This project is unavailable.");
    return board;
  };
  if (action === "projects-get") {
    const records = store.getProperties();
    return projectView_(records, open(records), email);
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const records = store.getProperties();
    const write = board => {
      const json = planningSerialize_(board);
      store.setProperty(projectKey_(board.id), json);
      records[projectKey_(board.id)] = json;
    };
    if (action === "projects-board-save") {
      const current = records[projectKey_(input.id)] ? open(records) : null;
      if (current && !input.revision && current.owner === email) return projectView_(records, current, email);
      if ((current?.revision || null) !== (input.revision || null)) throw new Error("This project changed. Reload it before saving.");
      const columns = projectColumns_(input.columns);
      const target = input.space || "";
      if (!current && projectBoards_(records).filter(board => board.owner === email).length >= PROJECT_LIMITS.boards) {
        throw new Error("You can have up to " + PROJECT_LIMITS.boards + " projects. Delete one first.");
      }
      if (!current && Utilities.newBlob(Object.entries(records).flat().join("")).getBytes().length > PROJECT_LIMITS.store) {
        throw new Error("CM Apps is almost out of space for new projects. Tell the site's owner.");
      }
      if (current && !projectManage_(records, current, email)) throw new Error("Only the project's creator or the space's owner can change it.");
      if (target !== (current?.space || "")) {
        if (current && current.owner !== email) throw new Error("Only the project's creator can change who it's shared with.");
        if (target) {
          platformAccess_(claims.email, "spaces", claims);
          spaceRequire_(spaceGet_(store, target), email);
        }
      }
      const cards = current ? projectCards_([current])[current.id] : [];
      const lost = current?.columns.find(column => !columns.some(kept => kept.id === column.id) && cards.some(card => card.column === column.id));
      if (lost) throw new Error("Move or delete the cards in " + lost.title + " before removing it.");
      const board = { id: input.id, title: scheduleText_(input.title, 100), owner: current?.owner || email, space: target, columns, revision: Utilities.getUuid(),
        version: current?.version || Utilities.getUuid() };
      write(board);
      if (board.space && board.space !== current?.space) projectInvite_(store, email, JSON.parse(records[SPACE_PREFIX + board.space]));
      return projectView_(records, board, email, cards);
    }
    const board = open(records);
    if (action === "projects-board-delete") {
      if (!projectManage_(records, board, email)) throw new Error("Only the project's creator or the space's owner can delete it.");
      projectRemove_(store, [board]);
      return {};
    }
    if (!scheduleId_(input.cardId)) throw new Error("Choose a card.");
    const cards = projectCards_([board])[board.id];
    const card = cards.find(item => item.id === input.cardId);
    const others = cards.filter(item => item !== card);
    // Saves the changed card, or removes it, then marks older cached copies as out of date.
    const finish = updated => {
      const key = projectCardPrefix_(board.id) + input.cardId;
      const next = projectSort_([...others, ...(updated ? [updated] : [])]);
      const json = JSON.stringify(next);
      if (json.length > JSON.stringify(cards).length && Utilities.newBlob(json).getBytes().length > PROJECT_LIMITS.bytes) {
        throw new Error("This project is full. Delete finished cards first.");
      }
      cloudStore_().update(updated ? { set: { [key]: JSON.stringify(updated) } } : { remove: [key] });
      board.version = Utilities.getUuid();
      write(board);
      projectCache_(CacheService.getScriptCache(), board, next);
      return projectView_(records, board, email, next);
    };
    if (action === "projects-card-delete") return card ? finish() : projectView_(records, board, email, cards);
    if (!card && (action === "projects-card-move" || input.revision)) throw new Error("Someone deleted this card.");
    if (!board.columns.some(column => column.id === input.column)) throw new Error("Choose a column.");
    if (action === "projects-card-move") {
      return finish({ ...card, column: input.column, rank: projectRank_(others, input.column, input.before) });
    }
    if (action !== "projects-card-save") throw new Error("Unknown Projects action.");
    if (card && !input.revision) return projectView_(records, board, email, cards);
    if (card && card.revision !== input.revision) throw new Error("Someone changed this card. Close it and open it again.");
    if (!card && others.length >= PROJECT_LIMITS.cards) throw new Error("A project can have up to " + PROJECT_LIMITS.cards + " cards. Delete finished ones first.");
    const space = board.space ? JSON.parse(records[SPACE_PREFIX + board.space]) : null;
    return finish({ id: input.cardId, ...projectCard_(input, space ? [space.owner, ...space.members] : []), column: input.column,
      rank: card?.column === input.column ? card.rank : projectRank_(others, input.column), revision: Utilities.getUuid() });
  } finally {
    lock.releaseLock();
  }
}
