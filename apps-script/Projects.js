// Boards with cards. A board is private to its owner, or shared with everyone in one Group Space.
// Each card has its own property, so people moving different cards don't overwrite each other.
const PROJECT_PREFIX = "project.";
// All of CM Apps shares one 500 KB store, so everything in one person's boards is capped at 40 KB.
// Boards also stop growing once the whole store passes 400 KB, which leaves room for the other apps to save.
const PROJECT_LIMITS = { boards: 12, columns: 8, cards: 100, bytes: 40000, store: 400000, checks: 15 };

const projectKey_ = id => PROJECT_PREFIX + id;
const projectCardPrefix_ = id => projectKey_(id) + ".card.";

function projectBoards_(records) {
  return Object.entries(records).filter(([key]) => key.startsWith(PROJECT_PREFIX) && !key.includes(".card."))
    .map(([, json]) => JSON.parse(json));
}

function projectCards_(records, board) {
  const prefix = projectCardPrefix_(board.id);
  return Object.entries(records).filter(([key]) => key.startsWith(prefix)).map(([, json]) => JSON.parse(json))
    .sort((a, b) => a.rank - b.rank || a.id.localeCompare(b.id));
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

// Every board this person can open, with its space and cards. Search, Group Spaces and Today use it too.
function projectVisible_(records, email, claims) {
  if (!platformCanUse_(email, "projects", claims)) return [];
  const useSpaces = platformCanUse_(email, "spaces", claims);
  return projectBoards_(records).filter(board => projectAllowed_(records, board, email, useSpaces))
    .map(board => ({ board, space: projectSpace_(records, board, email, useSpaces), cards: projectCards_(records, board) }));
}

// Characters used by every board that this person made.
function projectSize_(records, owner) {
  const ids = new Set(projectBoards_(records).filter(board => board.owner === owner).map(board => board.id));
  return Object.entries(records).filter(([key]) => key.startsWith(PROJECT_PREFIX) && ids.has(key.split(".")[1]))
    .reduce((total, [key, json]) => total + key.length + json.length, 0);
}

// Sharing a board gives everyone in the space the app, as sharing a file does. The caller holds the script lock.
function projectInvite_(store, actor, space, emails = [space.owner, ...space.members]) {
  platformAutoInvite_(store, actor, emails, "projects");
}

const projectRemove_ = (store, records, board) => {
  const prefix = projectCardPrefix_(board.id);
  for (const key of Object.keys(records)) if (key.startsWith(prefix)) store.deleteProperty(key);
  store.deleteProperty(projectKey_(board.id));
};

function projectView_(records, board, email) {
  const space = board.space ? JSON.parse(records[SPACE_PREFIX + board.space]) : null;
  const members = space ? [space.owner, ...space.members] : [];
  return {
    id: board.id, title: board.title, columns: board.columns, revision: board.revision, space: space ? spaceSummary_(space) : null,
    mine: board.owner === email, manage: board.owner === email || space?.owner === email, members,
    // Someone who left the space no longer holds its cards.
    cards: projectCards_(records, board).map(card => ({ ...card, assignee: members.includes(card.assignee) ? card.assignee : "" })),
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
  if (typeof input.details !== "string" || input.details.length > 1000) throw new Error("Use up to 1,000 characters for the details.");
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
    // Keeps the copy in step with the store, so the reply doesn't read everything again.
    const write = (key, item, owner) => {
      const json = planningSerialize_(item);
      if (owner && json.length > (records[key] || "").length &&
          projectSize_(records, owner) - (records[key] || "").length + json.length > PROJECT_LIMITS.bytes) {
        throw new Error("The projects " + (owner === email ? "you" : "this project's creator") + " made are full. Delete finished cards or old projects first.");
      }
      if (owner && json.length > (records[key] || "").length &&
          Object.entries(records).reduce((total, [name, saved]) => total + name.length + saved.length, 0) > PROJECT_LIMITS.store) {
        throw new Error("CM Apps is almost out of storage, so projects can't grow right now. Tell the site's owner.");
      }
      store.setProperty(key, json);
      records[key] = json;
    };
    const erase = key => {
      store.deleteProperty(key);
      delete records[key];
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
      if (current && !projectView_(records, current, email).manage) throw new Error("Only the project's creator or the space's owner can change it.");
      if (target !== (current?.space || "")) {
        if (current && current.owner !== email) throw new Error("Only the project's creator can change who it's shared with.");
        if (target) {
          platformAccess_(claims.email, "spaces", claims);
          spaceRequire_(spaceGet_(store, target), email);
        }
      }
      const cards = current ? projectCards_(records, current) : [];
      const lost = current?.columns.find(column => !columns.some(kept => kept.id === column.id) && cards.some(card => card.column === column.id));
      if (lost) throw new Error("Move or delete the cards in " + lost.title + " before removing it.");
      const board = { id: input.id, title: scheduleText_(input.title, 100), owner: current?.owner || email, space: target, columns, revision: Utilities.getUuid() };
      write(projectKey_(board.id), board, board.owner);
      if (board.space && board.space !== current?.space) projectInvite_(store, email, JSON.parse(records[SPACE_PREFIX + board.space]));
      return projectView_(records, board, email);
    }
    const board = open(records);
    const view = () => projectView_(records, board, email);
    if (action === "projects-board-delete") {
      if (!view().manage) throw new Error("Only the project's creator or the space's owner can delete it.");
      projectRemove_(store, records, board);
      return {};
    }
    if (!scheduleId_(input.cardId)) throw new Error("Choose a card.");
    const key = projectCardPrefix_(board.id) + input.cardId;
    const card = JSON.parse(records[key] || "null");
    const others = projectCards_(records, board).filter(item => item.id !== input.cardId);
    if (action === "projects-card-delete") {
      if (card) erase(key);
      return view();
    }
    if (action === "projects-card-save" && !card && input.revision) throw new Error("Someone deleted this card.");
    if (action === "projects-card-move" && !card) throw new Error("Someone deleted this card.");
    if (!board.columns.some(column => column.id === input.column)) throw new Error("Choose a column.");
    if (action === "projects-card-move") {
      write(key, { ...card, column: input.column, rank: projectRank_(others, input.column, input.before) });
      return view();
    }
    if (action !== "projects-card-save") throw new Error("Unknown Projects action.");
    if (card && !input.revision) return view();
    if (card && card.revision !== input.revision) throw new Error("Someone changed this card. Close it and open it again.");
    if (!card && others.length >= PROJECT_LIMITS.cards) throw new Error("A project can have up to " + PROJECT_LIMITS.cards + " cards. Delete finished ones first.");
    const updated = { id: input.cardId, ...projectCard_(input, view().members), column: input.column,
      rank: card?.column === input.column ? card.rank : projectRank_(others, input.column), revision: Utilities.getUuid() };
    write(key, updated, board.owner);
    return view();
  } finally {
    lock.releaseLock();
  }
}
