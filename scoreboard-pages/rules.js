// The rules for every kind of scoreboard. The service (scoreboard/worker.js) and the scorekeeper's page both use
// this file, so a tap shows on the phone right away and comes out the same on the service.
export class Problem extends Error {
  constructor(message, more) { super(message); this.more = more; }
}

export const text = (value, limit) => typeof value === "string" ? value.replace(/[\p{C}\s]+/gu, " ").trim().slice(0, limit).trim() : "";

// What each game starts with:
//   steps     the points each button adds
//   part      what a period is called, and parts how many there are
//   clock     "down", "up" or "off", and minutes on it
//   sets      {to, by, best, last}: points to win a set, the lead it takes, the most sets, and points in the deciding set
//   fouls     whether to count team fouls, which start over each period
//   timeouts  how many each team has, or 0 for none
//   turn      what the marker beside a team means, or "" for none
//   baseball  innings, balls, strikes and outs
//   list      any number of players or teams instead of two
const plain = { steps: [1], part: "", parts: 0, clock: "off", minutes: 0, sets: null, fouls: false, timeouts: 0, turn: "", baseball: false, list: false, low: false };
export const GAMES = {
  basketball: { title: "Basketball", ...plain, steps: [1, 2, 3], part: "Quarter", parts: 4, clock: "down", minutes: 8, fouls: true, timeouts: 5, turn: "Possession" },
  football: { title: "Football", ...plain, steps: [1, 2, 3, 6], part: "Quarter", parts: 4, clock: "down", minutes: 12, timeouts: 3, turn: "Possession" },
  soccer: { title: "Soccer", ...plain, part: "Half", parts: 2, clock: "up", minutes: 45 },
  hockey: { title: "Hockey", ...plain, part: "Period", parts: 3, clock: "down", minutes: 20, timeouts: 1 },
  volleyball: { title: "Volleyball", ...plain, sets: { to: 25, by: 2, best: 5, last: 15 }, timeouts: 2, turn: "Serving" },
  paddle: { title: "Table tennis or pickleball", ...plain, sets: { to: 11, by: 2, best: 3, last: 11 }, turn: "Serving" },
  baseball: { title: "Baseball or softball", ...plain, part: "Inning", parts: 7, baseball: true },
  simple: { title: "Two teams, any game", ...plain },
  list: { title: "Game night (a list of players or teams)", ...plain, steps: [1, 5, 10], list: true }
};
export const COLORS = ["#1d4ed8", "#c81e1e", "#15803d", "#7e22ce", "#c2410c", "#0f766e", "#be185d", "#a16207", "#334155", "#4d7c0f"];
export const TEAM_LIMIT = 40;
const HIGHEST = 99999;
const LONGEST = 180 * 60000;

const whole = (value, low, high) => {
  if (!Number.isInteger(value) || value < low || value > high) throw new Problem("Enter a whole number from " + low.toLocaleString("en-US") + " to " + high.toLocaleString("en-US") + ".");
  return value;
};
const cleanTeam = (input, id, index) => {
  const name = text(input?.name, 40);
  if (!name) throw new Problem("Give every team or player a name.");
  return { id, name, color: /^#[0-9a-f]{6}$/i.test(input.color) ? input.color.toLowerCase() : COLORS[index % COLORS.length] };
};
const fresh = team => ({ ...team, score: 0, sets: 0, fouls: 0, used: 0 });

function cleanRules(game, input = {}) {
  const normal = GAMES[game], rules = { ...normal };
  delete rules.title;
  if (input.steps !== undefined) {
    if (!Array.isArray(input.steps) || !input.steps.length || input.steps.length > 5) throw new Problem("Choose from 1 to 5 score buttons.");
    rules.steps = [...new Set(input.steps.map(step => whole(step, 1, 1000)))].sort((a, b) => a - b);
  }
  if (normal.parts && input.parts !== undefined) rules.parts = whole(input.parts, 1, 20);
  if (normal.clock !== "off") {
    if (input.clock !== undefined) {
      if (!["down", "up", "off"].includes(input.clock)) throw new Problem("Invalid request.");
      rules.clock = input.clock;
    }
    if (input.minutes !== undefined) rules.minutes = whole(input.minutes, 1, 180);
  }
  if (normal.sets && input.sets !== undefined) {
    const { to, by, best, last } = input.sets || {};
    if (![1, 3, 5, 7].includes(best)) throw new Problem("Invalid request.");
    rules.sets = { to: whole(to, 1, 100), by: whole(by, 1, 10), best, last: whole(last, 1, 100) };
  }
  if (normal.timeouts && input.timeouts !== undefined) rules.timeouts = whole(input.timeouts, 0, 9);
  if (normal.list) rules.low = input.low === true;
  return rules;
}

const fullClock = rules => rules.clock === "down" ? rules.minutes * 60000 : 0;
// Everything that a new game clears.
const start = board => Object.assign(board, { teams: board.teams.map(({ id, name, color }) => fresh({ id, name, color })), part: 1, bottom: false, turn: null,
  count: { balls: 0, strikes: 0, outs: 0 }, clock: { left: fullClock(board.rules), at: null }, done: [], final: false });

export function newBoard(input) {
  if (!input || typeof input !== "object") throw new Problem("Invalid request.");
  const game = input.game;
  if (!Object.hasOwn(GAMES, game)) throw new Problem("Choose a game.");
  const name = text(input.name, 80);
  if (!name) throw new Problem("Give the scoreboard a name.");
  const board = { name, game, rules: cleanRules(game, input.rules), nextId: 1, teams: [] };
  board.teams = cleanTeams(board, input.teams);
  return start(board);
}
// Keeps the ids of the teams that were already there, so their scores stay with them.
function cleanTeams(board, input) {
  const list = board.rules.list;
  if (!Array.isArray(input) || (list ? input.length < 1 : input.length !== 2)) throw new Problem(list ? "Add at least one player or team." : "This scoreboard needs two teams.");
  if (input.length > TEAM_LIMIT) throw new Problem("A scoreboard can have up to " + TEAM_LIMIT + " players or teams.");
  const old = new Map(board.teams.map(team => [team.id, team])), taken = new Set();
  return input.map((team, index) => {
    const known = old.get(team?.id), id = known && !taken.has(known.id) ? known.id : board.nextId++;
    taken.add(id);
    return { ...fresh({}), ...(id === known?.id && known), ...cleanTeam(team, id, index) };
  });
}
// Changes the name, teams and rules and keeps the game going.
export function changeSettings(board, input) {
  if (!input || typeof input !== "object") throw new Problem("Invalid request.");
  const name = text(input.name, 80);
  if (!name) throw new Problem("Give the scoreboard a name.");
  const rules = cleanRules(board.game, input.rules), before = board.rules;
  const next = { ...board, name, rules };
  next.teams = cleanTeams(next, input.teams);
  if (!next.teams.some(team => team.id === next.turn)) next.turn = null;
  next.teams.forEach(team => { team.used = Math.min(team.used, rules.timeouts); });
  // A clock that hasn't been touched takes the new length. One that is part way through a period stays.
  const untouched = board.clock.at === null && board.clock.left === fullClock(before);
  if (rules.clock !== before.clock || untouched) next.clock = { left: fullClock(rules), at: null };
  return next;
}

// ---- The clock ----

// Milliseconds the clock shows. "at" is when it was started, or null while it's stopped.
export function clockTime({ rules, clock }, now) {
  const run = clock.at === null ? 0 : Math.max(0, now - clock.at);
  return rules.clock === "down" ? Math.max(0, clock.left - run) : Math.min(LONGEST, clock.left + run);
}
export const clockRuns = (board, now) => board.clock.at !== null && (board.rules.clock === "up" || clockTime(board, now) > 0);
// Counting down shows tenths in the last minute, as gym clocks do.
export function clockText(board, now) {
  const time = clockTime(board, now), down = board.rules.clock === "down";
  if (down && time > 0 && time < 60000) return (Math.ceil(time / 100) / 10).toFixed(1);
  const seconds = down ? Math.ceil(time / 1000) : Math.floor(time / 1000);
  return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
}

// ---- Sets, periods and places ----

export const setsToWin = ({ sets }) => (sets.best + 1) / 2;
// The team that has won the set being played, if either has.
export function setWinner({ rules, teams, done, final }) {
  if (!rules.sets || final) return undefined;
  const [first, second] = [...teams].sort((a, b) => b.score - a.score);
  const to = done.length === rules.sets.best - 1 ? rules.sets.last : rules.sets.to;
  return first.score >= to && first.score - second.score >= rules.sets.by ? first : undefined;
}
const ending = number => number + (["th", "st", "nd", "rd"][number % 100 > 10 && number % 100 < 14 ? 0 : number % 10] || "th");
export function partText({ rules, part, bottom, done, final }) {
  if (final) return "Final";
  if (rules.sets) return rules.sets.best > 1 ? "Set " + (done.length + 1) : "";
  if (!rules.parts) return "";
  if (rules.baseball) return (bottom ? "Bottom " : "Top ") + ending(part);
  if (part > rules.parts) return part - rules.parts > 1 ? "Overtime " + (part - rules.parts) : "Overtime";
  return ending(part) + " " + rules.part.toLowerCase();
}
// Highest first, or lowest first for games such as golf. Teams with the same score share a place.
export function places({ rules, teams }) {
  const sign = rules.low ? 1 : -1, sorted = [...teams].sort((a, b) => sign * (a.score - b.score));
  return sorted.map(team => ({ team, place: sorted.findIndex(other => other.score === team.score) + 1 }));
}
// Who is ahead: the only leader, or undefined for a tie.
export function leader(board) {
  if (board.rules.list) {
    const [first, second] = places(board);
    return !second || second.place > 1 ? first.team : undefined;
  }
  const points = board.rules.sets ? "sets" : "score", [one, two] = board.teams;
  return one[points] === two[points] ? undefined : one[points] > two[points] ? one : two;
}

// ---- Keeping score ----

const nextHalf = board => {
  if (board.bottom) board.part++;
  board.bottom = !board.bottom;
  board.count = { balls: 0, strikes: 0, outs: 0 };
};
const signed = by => (by > 0 ? "+" : "−") + Math.abs(by).toLocaleString("en-US");

// Each one changes the board and returns what Undo calls it, or "" for something Undo skips.
const moves = {
  add(board, { team, by }) {
    const change = whole(by, -HIGHEST, HIGHEST), low = board.rules.list ? -HIGHEST : 0;
    const score = Math.min(HIGHEST, Math.max(low, team.score + change));
    if (!change || score === team.score) return undefined;
    team.score = score;
    return team.name + " " + signed(change);
  },
  score(board, { team, to }) {
    if (team.score === whole(to, board.rules.list ? -HIGHEST : 0, HIGHEST)) return undefined;
    team.score = to;
    return team.name + " set to " + to.toLocaleString("en-US");
  },
  foul(board, { team, by }) {
    if (!board.rules.fouls) throw new Problem("Invalid request.");
    const fouls = Math.min(99, Math.max(0, team.fouls + (by === -1 ? -1 : 1)));
    if (fouls === team.fouls) return undefined;
    team.fouls = fouls;
    return team.name + (by === -1 ? " foul removed" : " foul");
  },
  timeout(board, { team, by }) {
    const used = Math.min(board.rules.timeouts, Math.max(0, team.used + (by === -1 ? -1 : 1)));
    if (used === team.used) return undefined;
    team.used = used;
    return team.name + (by === -1 ? " timeout given back" : " timeout");
  },
  turn(board, { team }) {
    if (!board.rules.turn) throw new Problem("Invalid request.");
    board.turn = board.turn === team.id ? null : team.id;
    return board.rules.turn + ": " + (board.turn ? team.name : "nobody");
  },
  count(board, { what }) {
    if (!board.rules.baseball) throw new Problem("Invalid request.");
    const { count } = board;
    const batter = () => { count.balls = count.strikes = 0; };
    const out = () => {
      batter();
      if (++count.outs === 3) nextHalf(board);
    };
    if (what === "ball") { if (++count.balls === 4) batter(); return "Ball"; }
    if (what === "strike") { if (++count.strikes === 3) out(); return "Strike"; }
    if (what === "out") { out(); return "Out"; }
    if (what === "batter") { batter(); return "New batter"; }
    throw new Problem("Invalid request.");
  },
  // "from" is what the page showed, so two scorekeepers who tap at once move on only once.
  part(board, { from, by }, now) {
    if (!board.rules.parts) throw new Problem("Invalid request.");
    if (from !== partText(board)) return undefined;
    if (board.rules.baseball) {
      if (by === -1) {
        if (board.part === 1 && !board.bottom) return undefined;
        if (!board.bottom) board.part--;
        board.bottom = !board.bottom;
        board.count = { balls: 0, strikes: 0, outs: 0 };
      } else nextHalf(board);
    } else {
      const part = board.part + (by === -1 ? -1 : 1);
      if (part < 1 || part > 99) return undefined;
      board.part = part;
      board.teams.forEach(team => { team.fouls = 0; });
      board.clock = { left: fullClock(board.rules), at: null };
    }
    return "Moved to " + partText(board);
  },
  set(board, { from }) {
    const winner = setWinner(board);
    if (from !== board.done.length || !winner) return undefined;
    board.done.push(Object.fromEntries(board.teams.map(team => [team.id, team.score])));
    winner.sets++;
    const label = winner.name + " won set " + board.done.length;
    if (winner.sets >= setsToWin(board.rules)) board.final = true;
    else board.teams.forEach(team => { team.score = team.used = 0; });
    return label;
  },
  clock(board, { do: what, left }, now) {
    const { rules, clock } = board;
    if (rules.clock === "off") throw new Problem("Invalid request.");
    if (what === "start") {
      if (clockRuns(board, now)) return undefined;
      if (rules.clock === "down" && !clockTime(board, now)) throw new Problem("The clock is at 0:00. Set it first.");
      board.clock = { left: clockTime(board, now), at: now };
    } else if (what === "stop") board.clock = { left: clockTime(board, now), at: null };
    else if (what === "set") board.clock = { left: whole(left, 0, LONGEST), at: null };
    else throw new Problem("Invalid request.");
    return "";
  },
  swap(board) {
    if (board.rules.list) throw new Problem("Invalid request.");
    board.teams.reverse();
    return "Swapped sides";
  },
  final(board, { on }, now) {
    if (board.final === (on === true)) return undefined;
    board.final = on === true;
    if (board.final) board.clock = { left: clockTime(board, now), at: null };
    return board.final ? "Ended the game" : "Opened the game again";
  },
  fresh(board) {
    start(board);
    return "Started a new game";
  }
};
const NEEDS_TEAM = ["add", "score", "foul", "timeout", "turn"];
// These also bring the clock back when they're undone. After anything else, Undo leaves the clock running.
const WITH_CLOCK = ["part", "final", "fresh"];

// Applies one tap. Returns the new board and a label for Undo. The label is undefined when nothing changed.
export function play(board, move, now) {
  if (!move || typeof move !== "object" || !Object.hasOwn(moves, move.type)) throw new Problem("Invalid request.");
  if (board.final && !["final", "fresh", "swap"].includes(move.type)) throw new Problem("This game is over. Open it again to change the score.");
  const next = structuredClone(board), about = { ...move };
  if (NEEDS_TEAM.includes(move.type)) {
    about.team = next.teams.find(team => team.id === move.team);
    if (!about.team) throw new Problem("That team isn’t on the scoreboard any more.");
  }
  const label = moves[move.type](next, about, now);
  return { board: next, label };
}
export const undone = (before, now, type) => WITH_CLOCK.includes(type) ? before : { ...before, clock: now.clock };
