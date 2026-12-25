// The solo games. Each mount(root, game) draws one game and returns a function that stops it.
// game: { level, best, report(score), load(), store(state) }. Unfinished games are kept on this device.
import { el, button, celebrate, clock, plural, random, shuffle, stopwatch, drawWords, wordKeyboard, gridKeys, PICTURES } from "./ui.js";
import { snake, blocks, bricks, echo } from "./arcade.js";
import { hangman, search, picture, fifteen, lights } from "./puzzles.js";
import { solitaire } from "./cards.js";
import { answers, isWord, markGuess } from "./words.js";

const localDay = () => {
  const now = new Date();
  return now.getFullYear() + "-" + String(now.getMonth() + 1).padStart(2, "0") + "-" + String(now.getDate()).padStart(2, "0");
};
const dailyWord = day => answers[(((Date.parse(day) - Date.parse("2026-12-24")) / 86400000) % answers.length + answers.length) % answers.length];

function word(root, game) {
  const tabs = el("div", { className: "choices", role: "group", "aria-label": "Which word" });
  const grid = el("div");
  const message = el("p", { className: "message", role: "status" });
  const after = el("div", { className: "game-actions" });
  const stats = el("p", { className: "stats" });
  const day = localDay();
  let mode = "daily", state, typing = "", messageTimer;
  const board = wordKeyboard(press);
  root.append(tabs, stats, grid, message, after, board.keys);

  const solved = () => state.guesses.at(-1) === state.answer;
  const over = () => solved() || state.guesses.length === 6;
  function say(text, stay) {
    clearTimeout(messageTimer);
    message.textContent = text;
    if (!stay) messageTimer = setTimeout(() => { message.textContent = ""; }, 2500);
  }
  function open(next, fresh) {
    mode = next;
    typing = "";
    say("", true);
    const saved = game.load() || {};
    if (mode === "daily") {
      const synced = game.player.daily?.day === day ? game.player.daily.guesses : [];
      const local = saved.daily?.day === day ? saved.daily.guesses : [];
      state = { answer: dailyWord(day), guesses: synced.length >= local.length ? [...synced] : local };
    } else state = !fresh && saved.free || { answer: answers[random(answers.length)], guesses: [] };
    draw();
  }
  function draw() {
    tabs.replaceChildren(...[["daily", "Today’s word"], ["free", "Unlimited"]].map(([id, title]) =>
      button(title, () => open(id), { "aria-pressed": String(id === mode) })));
    const guesses = state.guesses.map(guess => ({ word: guess, marks: markGuess(guess, state.answer) }));
    drawWords(grid, guesses, typing);
    board.show(guesses, over());
    const { played, won, streak, longest, last } = game.player.word;
    // A missed day ends the streak, even before the next game is played.
    const current = last && Date.parse(day) - Date.parse(last) <= 86400000 ? streak : 0;
    stats.textContent = mode === "free" ? "Play as many as you like. These don’t change your streak."
      : played ? "Solved " + won + " of " + played + " · Streak " + current + " · Longest " + longest : "Everyone gets the same word each day.";
    after.replaceChildren();
    if (!over()) return;
    say(solved() ? ["Got it in one!", "Brilliant!", "Great!", "Nice work!", "Got there!", "Phew!"][state.guesses.length - 1]
      : "The word was " + state.answer.toUpperCase() + ".", true);
    if (mode === "free") after.append(button("New word", () => open("free", true), { className: "primary" }));
    else {
      after.append(button("Copy result", async event => {
        const squares = guesses.map(({ marks }) => [...marks].map(mark => ["⬜", "🟨", "🟩"][mark]).join("")).join("\n");
        try {
          await navigator.clipboard.writeText("CM Games Word Guess " + day + " " + (solved() ? guesses.length : "X") + "/6\n" + squares);
          event.target.textContent = "Copied";
        } catch { event.target.textContent = "Couldn’t copy"; }
      }), button("Play another word", () => open("free", (game.load()?.free?.guesses || []).length === 0)));
    }
  }
  function press(key) {
    if (over()) return;
    if (key === "<") typing = typing.slice(0, -1);
    else if (key !== ">") typing = (typing + key).slice(0, 5);
    else if (typing.length < 5) return say("That needs five letters.");
    else if (!isWord(typing)) return say("“" + typing.toUpperCase() + "” isn’t in the word list.");
    else {
      state.guesses.push(typing);
      if (solved()) celebrate();
      typing = "";
      say("", true);
      const saved = game.load() || {};
      if (mode === "daily") {
        saved.daily = { day, guesses: state.guesses };
        game.record("daily", { day, guesses: [...state.guesses], solved: solved() }).then(() => { if (mode === "daily" && root.isConnected) draw(); });
      } else saved.free = over() ? undefined : state;
      game.store(saved);
    }
    draw();
  }
  open("daily");
  return () => { board.stop(); clearTimeout(messageTimer); };
}

// 2048. Tiles keep their identity between moves, so they slide instead of jumping.
export function slide(tiles, direction) {
  const horizontal = direction === "left" || direction === "right";
  const back = direction === "right" || direction === "down";
  let points = 0, moved = false;
  const kept = [];
  for (let lane = 0; lane < 4; lane++) {
    const line = tiles.filter(tile => (horizontal ? tile.row : tile.column) === lane)
      .sort((a, b) => ((horizontal ? a.column - b.column : a.row - b.row) * (back ? -1 : 1)));
    let place = 0, previous;
    for (const tile of line) {
      if (previous && previous.value === tile.value && !previous.merged) {
        previous.value *= 2;
        previous.merged = true;
        points += previous.value;
        moved = true;
        continue;
      }
      const at = back ? 3 - place : place;
      if ((horizontal ? tile.column : tile.row) !== at) moved = true;
      const next = { ...tile, merged: false, fresh: false, [horizontal ? "column" : "row"]: at };
      kept.push(next);
      previous = next;
      place++;
    }
  }
  return { tiles: kept, points, moved };
}

function twenty48(root, game) {
  const score = el("strong");
  const best = el("strong");
  const board = el("div", { className: "slide-board", tabIndex: 0, role: "application", "aria-label": "2048 board. Use the arrow keys or swipe." });
  const message = el("p", { className: "message", role: "status" });
  const nodes = new Map();
  let state, id = 0;
  root.append(el("div", { className: "scores" }, el("span", {}, "Score ", score), el("span", {}, "Best ", best), button("New game", () => {
    if (state.score && !state.over && !confirm("Start a new game? This one will end.")) return;
    game.report(state.score);
    begin();
  })), board, message);

  function add() {
    const open = [];
    for (let row = 0; row < 4; row++) for (let column = 0; column < 4; column++) {
      if (!state.tiles.some(tile => tile.row === row && tile.column === column)) open.push({ row, column });
    }
    if (open.length) state.tiles.push({ ...open[random(open.length)], value: Math.random() < .9 ? 2 : 4, id: ++id, fresh: true });
  }
  function begin() {
    state = { tiles: [], score: 0, over: false, won: false };
    message.textContent = "";
    add();
    add();
    draw();
  }
  function draw() {
    for (const [key, node] of nodes) if (!state.tiles.some(tile => tile.id === key)) {
      node.remove();
      nodes.delete(key);
    }
    for (const tile of state.tiles) {
      let node = nodes.get(tile.id);
      if (!node) {
        node = el("span", { className: "tile" }, el("b"));
        nodes.set(tile.id, node);
        board.append(node);
      }
      node.style.setProperty("--x", tile.column);
      node.style.setProperty("--y", tile.row);
      node.dataset.value = Math.min(tile.value, 4096);
      const face = node.firstChild;
      if (face.textContent !== String(tile.value)) face.textContent = tile.value;
      node.dataset.size = String(tile.value).length;
      face.classList.remove("pop");
      if (tile.merged || tile.fresh) {
        void face.offsetWidth;
        face.classList.add("pop");
      }
    }
    score.textContent = state.score.toLocaleString();
    best.textContent = Math.max(game.best || 0, state.score).toLocaleString();
    game.store(state.over ? null : state);
  }
  function go(direction) {
    if (state.over) return;
    const result = slide(state.tiles, direction);
    if (!result.moved) return;
    state.tiles = result.tiles;
    state.score += result.points;
    add();
    message.textContent = "";
    if (!state.won && state.tiles.some(tile => tile.value >= 2048)) {
      state.won = true;
      celebrate();
      message.textContent = "You made 2048! Keep going for a higher score.";
    }
    if (!["left", "right", "up", "down"].some(way => slide(state.tiles, way).moved)) {
      state.over = true;
      message.textContent = "No moves left. You scored " + state.score.toLocaleString() + ".";
      game.report(state.score);
    }
    draw();
  }
  const keys = event => {
    const direction = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" }[event.key];
    if (!direction || event.target.closest("select, input, .site-header")) return;
    event.preventDefault();
    go(direction);
  };
  document.addEventListener("keydown", keys);
  let from;
  board.addEventListener("pointerdown", event => { from = [event.clientX, event.clientY]; board.setPointerCapture(event.pointerId); });
  board.addEventListener("pointermove", event => {
    if (!from) return;
    const x = event.clientX - from[0], y = event.clientY - from[1];
    if (Math.max(Math.abs(x), Math.abs(y)) < 28) return;
    from = null;
    go(Math.abs(x) > Math.abs(y) ? x > 0 ? "right" : "left" : y > 0 ? "down" : "up");
  });
  for (const type of ["pointerup", "pointercancel"]) board.addEventListener(type, () => { from = null; });
  const saved = game.load();
  if (saved) {
    state = saved;
    id = Math.max(0, ...state.tiles.map(tile => tile.id));
    draw();
  } else begin();
  return () => {
    document.removeEventListener("keydown", keys);
    game.report(state.score);
  };
}

const MINES = { easy: [9, 9, 10], medium: [10, 14, 24], hard: [12, 18, 42] };
function mines(root, game) {
  const [columns, rows, count] = MINES[game.level];
  const time = el("strong");
  const left = el("strong");
  const message = el("p", { className: "message", role: "status" });
  const grid = el("div", { className: "mines", role: "group", "aria-label": "Minefield" });
  grid.style.setProperty("--columns", columns);
  let flagging = false, state;
  const flag = button("Flag", () => {
    flagging = !flagging;
    flag.setAttribute("aria-pressed", String(flagging));
  }, { "aria-pressed": "false", title: "Tap squares to flag them. With a mouse, right-click works too." });
  root.append(el("div", { className: "scores" }, el("span", {}, "Mines ", left), el("span", {}, "Time ", time), flag, button("New game", () => begin(true))),
    el("p", { className: "stats" }, "Open every square without a mine. Numbers count the mines around them."), grid, message);
  let watch;
  const near = cell => {
    const row = Math.floor(cell / columns), column = cell % columns, list = [];
    for (let r = Math.max(0, row - 1); r <= Math.min(rows - 1, row + 1); r++) {
      for (let c = Math.max(0, column - 1); c <= Math.min(columns - 1, column + 1); c++) if (r * columns + c !== cell) list.push(r * columns + c);
    }
    return list;
  };
  const around = cell => near(cell).filter(other => state.mines.includes(other)).length;
  const cells = Array.from({ length: columns * rows }, (item, cell) => button("", () => flagging ? mark(cell) : open(cell), {
    oncontextmenu: event => { event.preventDefault(); mark(cell); },
    onkeydown: event => { if (event.key.toLowerCase() === "f") mark(cell); } }));
  grid.append(...cells);
  gridKeys(grid, columns);

  function begin(fresh) {
    state = !fresh && game.load() || { mines: [], open: [], flags: [], seconds: 0, over: "" };
    watch?.stop();
    watch = stopwatch(time, state.seconds, save);
    if (state.open.length) watch.start();
    message.textContent = "";
    draw();
  }
  function save() {
    state.seconds = watch.seconds;
    game.store(state.over || !state.open.length ? null : state);
  }
  function mark(cell) {
    if (state.over || state.open.includes(cell)) return;
    state.flags = state.flags.includes(cell) ? state.flags.filter(other => other !== cell) : [...state.flags, cell];
    draw();
    save();
  }
  function open(cell) {
    if (state.over || state.flags.includes(cell)) return;
    // The first square and the ones around it are always safe.
    if (!state.mines.length) {
      const safe = [cell, ...near(cell)];
      state.mines = shuffle(cells.map((item, index) => index).filter(index => !safe.includes(index))).slice(0, count);
      watch.start();
    }
    let queue = [cell];
    // Choosing an open number whose mines are all flagged opens the rest around it.
    if (state.open.includes(cell)) {
      if (near(cell).filter(other => state.flags.includes(other)).length !== around(cell)) return;
      queue = near(cell).filter(other => !state.flags.includes(other));
    }
    const done = new Set(state.open);
    while (queue.length) {
      const next = queue.pop();
      if (done.has(next) || state.flags.includes(next)) continue;
      done.add(next);
      if (!state.mines.includes(next) && !around(next)) queue.push(...near(next));
    }
    state.open = [...done];
    if (state.open.some(other => state.mines.includes(other))) {
      state.over = "lost";
      message.textContent = "That was a mine. Try again!";
    } else if (state.open.length === cells.length - count) {
      state.over = "won";
      state.flags = [...state.mines];
      celebrate();
      message.textContent = "Cleared in " + clock(Math.max(1, watch.seconds)) + "!";
      game.report(Math.max(1, watch.seconds));
    }
    if (state.over) watch.pause();
    draw();
    save();
  }
  function draw() {
    left.textContent = count - state.flags.length;
    cells.forEach((node, cell) => {
      const open = state.open.includes(cell), flagged = state.flags.includes(cell), mine = state.mines.includes(cell);
      const show = open || (state.over === "lost" && mine && !flagged);
      const number = open && !mine ? around(cell) : 0;
      node.className = show ? mine ? "mine" : "open" : flagged ? "flag" : "";
      node.dataset.number = number || "";
      node.textContent = show ? mine ? "✹" : number || "" : flagged ? "⚑" : "";
      node.setAttribute("aria-label", "Row " + (Math.floor(cell / columns) + 1) + ", column " + (cell % columns + 1) + ", " +
        (show ? mine ? "mine" : number ? plural(number, "mine") + " nearby" : "clear" : flagged ? "flagged" : "closed"));
    });
  }
  begin();
  return () => { watch.stop(); };
}

// Sudoku puzzles are made here. Every one has a single solution.
const boxOf = cell => Math.floor(cell / 27) * 3 + Math.floor(cell % 9 / 3);
export function solveSudoku(cells, limit = 2, order = list => list) {
  const rows = Array(9).fill(0), columns = Array(9).fill(0), boxes = Array(9).fill(0);
  const board = [...cells];
  board.forEach((value, cell) => {
    if (!value) return;
    rows[Math.floor(cell / 9)] |= 1 << value;
    columns[cell % 9] |= 1 << value;
    boxes[boxOf(cell)] |= 1 << value;
  });
  const found = [];
  const step = () => {
    let best = -1, options, fewest = 10;
    for (let cell = 0; cell < 81 && fewest > 1; cell++) {
      if (board[cell]) continue;
      const used = rows[Math.floor(cell / 9)] | columns[cell % 9] | boxes[boxOf(cell)];
      const list = [1, 2, 3, 4, 5, 6, 7, 8, 9].filter(value => !(used & 1 << value));
      if (list.length < fewest) [best, options, fewest] = [cell, list, list.length];
    }
    if (best < 0) return found.push([...board]) >= limit;
    for (const value of order(options)) {
      const bit = 1 << value, row = Math.floor(best / 9), column = best % 9, box = boxOf(best);
      board[best] = value; rows[row] |= bit; columns[column] |= bit; boxes[box] |= bit;
      if (step()) return true;
      board[best] = 0; rows[row] ^= bit; columns[column] ^= bit; boxes[box] ^= bit;
    }
    return false;
  };
  step();
  return found;
}
const CLUES = { easy: 42, medium: 34, hard: 27 };
export function makeSudoku(level) {
  const [solution] = solveSudoku(Array(81).fill(0), 1, shuffle);
  const clues = [...solution];
  let left = 81;
  for (const cell of shuffle([...clues.keys()])) {
    if (left <= CLUES[level]) break;
    const value = clues[cell];
    clues[cell] = 0;
    if (solveSudoku(clues).length === 1) left--;
    else clues[cell] = value;
  }
  return { clues, solution };
}

function sudoku(root, game) {
  const time = el("strong");
  const message = el("p", { className: "message", role: "status" });
  const grid = el("div", { className: "sudoku", role: "group", "aria-label": "Sudoku grid" });
  let state, watch, selected = -1, noting = false;
  const cells = Array.from({ length: 81 }, (item, cell) => button("", () => choose(cell), { onfocus: () => { if (selected !== cell) choose(cell); } }));
  grid.append(...cells);
  gridKeys(grid, 9);
  const notes = button("Notes", () => {
    noting = !noting;
    notes.setAttribute("aria-pressed", String(noting));
  }, { "aria-pressed": "false", title: "Pencil in the numbers a square could be." });
  const pad = el("div", { className: "number-pad" }, ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map(value =>
    button(String(value), () => enter(value), { data: { value } })));
  root.append(el("div", { className: "scores" }, el("span", {}, "Time ", time), notes, button("Erase", () => enter(0)), button("New game", () => {
    if (!state.over && state.values.some((value, cell) => value && !state.clues[cell]) && !confirm("Start a new puzzle? This one will be lost.")) return;
    begin(true);
  })), grid, pad, message);

  function begin(fresh) {
    state = !fresh && game.load();
    if (!state) {
      const { clues } = makeSudoku(game.level);
      state = { clues, values: [...clues], notes: {}, seconds: 0, over: false };
    }
    selected = -1;
    message.textContent = "";
    watch?.stop();
    watch = stopwatch(time, state.seconds, save);
    watch.start();
    draw();
    save();
  }
  function save() {
    state.seconds = watch.seconds;
    game.store(state.over ? null : state);
  }
  function choose(cell) {
    selected = cell;
    draw();
  }
  const sees = (a, b) => a !== b && (a % 9 === b % 9 || Math.floor(a / 9) === Math.floor(b / 9) || boxOf(a) === boxOf(b));
  function enter(value) {
    if (state.over) return;
    if (selected < 0) return void (message.textContent = "Choose a square first.");
    if (state.clues[selected]) return;
    message.textContent = "";
    if (noting && value) {
      if (state.values[selected]) return;
      const list = state.notes[selected] || [];
      state.notes[selected] = list.includes(value) ? list.filter(other => other !== value) : [...list, value].sort();
    } else {
      state.values[selected] = state.values[selected] === value ? 0 : value;
      delete state.notes[selected];
      // A placed number can't go anywhere it sees, so take it out of those notes.
      if (state.values[selected]) for (const cell of Object.keys(state.notes)) {
        if (sees(Number(cell), selected)) state.notes[cell] = state.notes[cell].filter(other => other !== value);
      }
    }
    if (state.values.every(Boolean)) {
      if (state.values.some((item, cell) => clashes(cell))) message.textContent = "Some numbers repeat. They’re marked in red.";
      else {
        state.over = true;
        watch.pause();
        celebrate();
        message.textContent = "Solved in " + clock(Math.max(1, watch.seconds)) + "!";
        game.report(Math.max(1, watch.seconds));
      }
    }
    draw();
    save();
  }
  const clashes = cell => Boolean(state.values[cell]) && state.values.some((value, other) => value === state.values[cell] && sees(cell, other));
  function draw() {
    const chosen = selected >= 0 ? state.values[selected] : 0;
    cells.forEach((node, cell) => {
      const value = state.values[cell], list = state.notes[cell] || [];
      node.className = [state.clues[cell] ? "clue" : "", cell === selected ? "selected" : selected >= 0 && sees(cell, selected) ? "seen" : "",
        chosen && value === chosen && cell !== selected ? "same" : "", clashes(cell) ? "clash" : ""].filter(Boolean).join(" ");
      if (value || !list.length) node.textContent = value || "";
      else node.replaceChildren(el("small", {}, ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map(note => el("i", { textContent: list.includes(note) ? note : "" }))));
      node.setAttribute("aria-label", "Row " + (Math.floor(cell / 9) + 1) + ", column " + (cell % 9 + 1) + ", " +
        (value ? value + (state.clues[cell] ? ", given" : "") + (clashes(cell) ? ", repeats" : "") : list.length ? "notes " + list.join(" ") : "empty"));
    });
    for (const key of pad.children) key.disabled = state.over || state.values.filter(value => value === Number(key.dataset.value)).length >= 9 && !noting && chosen !== Number(key.dataset.value);
  }
  const keys = event => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.target.closest("select, input, .site-header")) return;
    if (/^[1-9]$/.test(event.key)) enter(Number(event.key));
    else if (["Backspace", "Delete", "0"].includes(event.key)) enter(0);
    else if (event.key.toLowerCase() === "n") notes.click();
    else return;
    event.preventDefault();
  };
  document.addEventListener("keydown", keys);
  begin();
  return () => { watch.stop(); document.removeEventListener("keydown", keys); };
}

const CARDS = { easy: [4, 6], medium: [4, 10], hard: [5, 15] };
function memory(root, game) {
  const [columns, pairs] = CARDS[game.level];
  const count = el("strong");
  const message = el("p", { className: "message", role: "status" });
  const grid = el("div", { className: "memory", role: "group", "aria-label": "Cards" });
  grid.style.setProperty("--columns", columns);
  let state, turned, timer;
  root.append(el("div", { className: "scores" }, el("span", {}, "Turns ", count), button("New game", begin)),
    el("p", { className: "stats" }, "Turn over two cards at a time to find the pairs."), grid, message);
  function begin() {
    clearTimeout(timer);
    const pictures = shuffle(Object.keys(PICTURES)).slice(0, pairs);
    state = { cards: shuffle([...pictures, ...pictures]), found: [], turns: 0 };
    turned = [];
    message.textContent = "";
    grid.replaceChildren(...state.cards.map((picture, card) => button("", () => turn(card))));
    gridKeys(grid, columns);
    draw();
  }
  function hide() {
    clearTimeout(timer);
    turned = [];
  }
  function turn(card) {
    // Choosing the next card turns a wrong pair back straight away.
    if (turned.length === 2) hide();
    if (turned.includes(card) || state.found.includes(state.cards[card])) return draw();
    turned.push(card);
    if (turned.length === 2) {
      state.turns++;
      const [first, second] = turned.map(index => state.cards[index]);
      if (first === second) {
        state.found.push(first);
        turned = [];
      } else timer = setTimeout(() => { hide(); draw(); }, 1100);
    }
    if (state.found.length === pairs) {
      celebrate();
      message.textContent = "All " + pairs + " pairs in " + plural(state.turns, "turn") + "!";
      game.report(state.turns);
    }
    draw();
  }
  function draw() {
    count.textContent = state.turns;
    [...grid.children].forEach((node, card) => {
      const picture = state.cards[card], found = state.found.includes(picture), up = found || turned.includes(card);
      node.className = found ? "found" : up ? "up" : "";
      node.textContent = up ? picture : "";
      node.setAttribute("aria-label", "Card " + (card + 1) + (up ? ", " + PICTURES[picture] + (found ? ", found" : "") : ", face down"));
    });
  }
  begin();
  return () => clearTimeout(timer);
}

const levels = { easy: "Easy", medium: "Medium", hard: "Hard" };
const bestTimes = game => best => Object.entries(levels).filter(([level]) => best[game + "-" + level]).map(([level, title]) => title + " " + clock(best[game + "-" + level])).join(" · ");
const bestMoves = game => best => Object.entries(levels).filter(([level]) => best[game + "-" + level]).map(([level, title]) => title + " " + plural(best[game + "-" + level], "move")).join(" · ");
const most = game => best => best[game] ? "Best " + best[game].toLocaleString() : "";
// score: more is better, and the game shows its own best.
export const SOLO = {
  word: { title: "Word Guess", type: "words", about: "Find the five-letter word in six guesses.", mount: word,
    best: (best, { won, played }) => played ? "Solved " + won + " of " + played : "" },
  sudoku: { title: "Sudoku", type: "puzzles", about: "Fill every row, column and box with 1 to 9.", mount: sudoku, levels, best: bestTimes("sudoku") },
  mines: { title: "Mines", type: "puzzles", about: "Clear the field without setting one off.", mount: mines, levels, best: bestTimes("mines") },
  2048: { title: "2048", type: "puzzles", about: "Slide matching tiles together to make 2048.", mount: twenty48, score: true, best: most("2048") },
  memory: { title: "Memory Match", type: "cards", about: "Find all the matching pairs.", mount: memory, levels,
    best: best => Object.entries(levels).filter(([level]) => best["memory-" + level]).map(([level, title]) => title + " " + best["memory-" + level] + " turns").join(" · ") },
  solitaire: { title: "Solitaire", type: "cards", about: "Sort the whole deck by suit, ace to king.", mount: solitaire, best: best => best.solitaire ? "Best " + clock(best.solitaire) : "" },
  blocks: { title: "Falling Blocks", type: "arcade", about: "Turn and drop blocks to fill whole rows.", mount: blocks, score: true, best: most("blocks") },
  snake: { title: "Snake", type: "arcade", about: "Eat, grow, and don’t bump into yourself.", mount: snake, score: true, best: most("snake") },
  bricks: { title: "Brick Breaker", type: "arcade", about: "Bounce the ball to break every brick.", mount: bricks, score: true, best: most("bricks") },
  echo: { title: "Echo", type: "arcade", about: "Repeat a pattern of colors that keeps growing.", mount: echo, score: true, best: most("echo") },
  hangman: { title: "Hangman", type: "words", about: "Guess the word one letter at a time.", mount: hangman, score: true,
    best: best => best.hangman ? "Best " + plural(best.hangman, "word") + " in a row" : "" },
  search: { title: "Word Search", type: "words", about: "Find the words hidden in the letters.", mount: search, levels, best: bestTimes("search") },
  picture: { title: "Picture Cross", type: "puzzles", about: "Use the numbers to fill in a hidden picture.", mount: picture, levels, best: bestTimes("picture") },
  fifteen: { title: "Fifteen", type: "puzzles", about: "Slide the tiles back into order.", mount: fifteen, levels, best: bestMoves("fifteen") },
  lights: { title: "Lights Out", type: "puzzles", about: "Turn off every light. Each press flips its neighbors.", mount: lights, levels, best: bestTimes("lights") }
};
// The order on the page. A plain object would list 2048 first.
export const SOLO_ORDER = ["word", "solitaire", "sudoku", "blocks", "2048", "snake", "hangman", "mines", "search", "bricks", "picture", "memory", "fifteen", "lights", "echo"];
