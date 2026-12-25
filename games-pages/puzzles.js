// Solo puzzles: Hangman, Word Search, Picture Cross, Fifteen and Lights Out.
import { el, button, celebrate, clock, plural, random, shuffle, stopwatch, wordKeyboard, gridKeys } from "./ui.js";

const TOPICS = {
  Animals: "alligator,antelope,armadillo,badger,beaver,buffalo,camel,caribou,cheetah,chipmunk,cougar,coyote,dolphin,donkey,elephant,falcon,ferret,flamingo,gazelle,giraffe,gopher,gorilla,hamster,hedgehog,iguana,jaguar,kangaroo,leopard,lobster,meerkat,moose,octopus,ostrich,otter,parrot,pelican,penguin,porcupine,possum,rabbit,raccoon,reindeer,salamander,scorpion,seahorse,squirrel,tortoise,walrus,weasel,wombat",
  Food: "applesauce,avocado,bagel,biscuit,blueberry,broccoli,burrito,cabbage,caramel,cashew,cauliflower,cheesecake,chocolate,cinnamon,coconut,cornbread,cranberry,cucumber,cupcake,doughnut,dumpling,eggplant,enchilada,gingerbread,grapefruit,hamburger,hazelnut,honeydew,lasagna,lemonade,macaroni,marshmallow,meatball,mushroom,noodles,oatmeal,omelet,pancake,pineapple,pistachio,popcorn,pretzel,pumpkin,raspberry,sandwich,spaghetti,spinach,strawberry,waffle,zucchini",
  Places: "airport,alaska,aquarium,argentina,bakery,barcelona,bookstore,brazil,california,campground,canada,castle,cathedral,chicago,colorado,denver,desert,egypt,farmhouse,florida,forest,greenhouse,harbor,hawaii,hospital,iceland,island,jamaica,kitchen,library,lighthouse,london,market,mexico,montana,morocco,mountain,museum,norway,orchard,paris,playground,portugal,restaurant,savannah,seattle,stadium,theater,vermont,village",
  Nature: "avalanche,blizzard,blossom,boulder,canyon,cavern,cliff,clover,cyclone,daffodil,dandelion,driftwood,earthquake,evergreen,firefly,geyser,glacier,hurricane,juniper,lagoon,lavender,lightning,maple,marigold,meadow,mistletoe,moonlight,mushroom,nectar,pebble,pinecone,prairie,rainbow,ravine,sagebrush,sapling,seashell,snowflake,starlight,stream,sunflower,sunrise,thunder,tornado,tulip,tundra,valley,volcano,waterfall,wildflower",
  "Around the house": "armchair,backpack,basket,bathtub,blanket,blender,bookcase,broomstick,bucket,calendar,candle,carpet,ceiling,chimney,closet,cupboard,curtain,dishwasher,doorbell,dresser,drawer,faucet,fireplace,flashlight,freezer,hallway,hammer,keyboard,ladder,laundry,lightbulb,mailbox,mattress,microwave,mirror,napkin,notebook,pillow,refrigerator,saucepan,scissors,screwdriver,staircase,telephone,television,toaster,toothbrush,umbrella,vacuum,wardrobe",
  "Things to do": "archery,badminton,baking,baseball,basketball,bicycling,birdwatching,bowling,camping,canoeing,cartwheel,climbing,cooking,crochet,dancing,drawing,fencing,fishing,football,gardening,gymnastics,hiking,hopscotch,jogging,juggling,karate,kayaking,knitting,origami,painting,photography,pottery,puzzles,quilting,reading,running,sailing,scrapbook,singing,skateboard,skating,skiing,snowboard,softball,surfing,swimming,tennis,volleyball,whittling,wrestling"
};
const topics = Object.entries(TOPICS).map(([title, words]) => [title, words.split(",")]);

const FIGURE = ['<circle cx="70" cy="34" r="10"/>', '<path d="M70 44v30"/>', '<path d="M70 52L56 64"/>', '<path d="M70 52l14 12"/>', '<path d="M70 74L58 92"/>', '<path d="M70 74l12 18"/>'];
export function hangman(root, game) {
  const stats = el("p", { className: "stats" });
  const figure = el("div", { className: "figure", role: "img" });
  const topic = el("p", { className: "muted" }), letters = el("p", { className: "letters" });
  const message = el("p", { className: "message", role: "status" });
  const after = el("div", { className: "game-actions" });
  const board = wordKeyboard(press);
  root.append(stats, figure, topic, letters, message, after, board.keys);
  let state = game.load() || { row: 0 };

  const missed = () => [...state.tried].filter(letter => !state.word.includes(letter)).length;
  const solved = () => [...state.word].every(letter => state.tried.includes(letter));
  function fresh() {
    const [title, words] = topics[random(topics.length)];
    state = { row: state.row, topic: title, word: words[random(words.length)], tried: "" };
    draw();
    // The button that was pressed is gone now.
    letters.focus({ preventScroll: true });
  }
  function press(letter) {
    if (!/[a-z]/.test(letter) || state.tried.includes(letter) || solved() || missed() === 6) return;
    state.tried += letter;
    if (solved()) {
      state.row++;
      celebrate();
      game.report(state.row);
    } else if (missed() === 6) state.row = 0;
    draw();
  }
  function draw() {
    const wrong = missed(), won = solved(), over = won || wrong === 6;
    stats.textContent = plural(state.row, "word") + " in a row" + (game.best ? " · Best " + game.best : "");
    figure.innerHTML = '<svg viewBox="0 0 110 104"><path d="M8 100h60M20 100V6h50v18"/><g>' + FIGURE.slice(0, wrong).join("") + "</g></svg>";
    figure.setAttribute("aria-label", plural(6 - wrong, "wrong guess").replace("guesss", "guesses") + " left");
    topic.textContent = state.topic;
    letters.replaceChildren(...[...state.word].map(letter => {
      const known = state.tried.includes(letter);
      return el("span", { textContent: known || over ? letter : "", className: over && !known ? "shown" : "" });
    }));
    letters.setAttribute("aria-label", [...state.word].map(letter => state.tried.includes(letter) || over ? letter : "blank").join(" "));
    message.textContent = won ? "You got it!" : over ? "The word was " + state.word + "." : "";
    after.replaceChildren(...(over ? [button("Next word", fresh, { className: "primary" })] : []));
    for (const key of board.keys.querySelectorAll("button")) {
      const { key: letter } = key.dataset;
      if (state.tried.includes(letter)) key.dataset.mark = state.word.includes(letter) ? 2 : 0;
      else delete key.dataset.mark;
      key.disabled = over || state.tried.includes(letter);
    }
    if (over) after.firstChild.focus({ preventScroll: true });
    game.store(state);
  }
  letters.tabIndex = -1;
  letters.setAttribute("role", "img");
  if (state.word) draw();
  else fresh();
  return board.stop;
}

const SEARCH = { easy: [8, 6, [[0, 1], [1, 0]]], medium: [10, 9, [[0, 1], [1, 0], [1, 1], [-1, 1]]], hard: [13, 13, [[0, 1], [1, 0], [1, 1], [-1, 1], [0, -1], [-1, 0], [-1, -1], [1, -1]]] };
// Hides words from one topic in a square of letters.
export function makeSearch(level) {
  const [size, count, ways] = SEARCH[level];
  for (;;) {
    const [title, words] = topics[random(topics.length)];
    const letters = Array(size * size).fill(""), placed = [];
    for (const word of shuffle(words.filter(word => word.length <= Math.min(size - 1, 10)))) {
      if (placed.length === count) break;
      if (placed.some(other => other.includes(word) || word.includes(other))) continue;
      for (let tries = 0; tries < 60; tries++) {
        const [down, across] = ways[random(ways.length)], row = random(size), column = random(size);
        const lastRow = row + down * (word.length - 1), lastColumn = column + across * (word.length - 1);
        if (Math.min(lastRow, lastColumn) < 0 || Math.max(lastRow, lastColumn) >= size) continue;
        const cells = [...word].map((letter, index) => (row + down * index) * size + column + across * index);
        if (cells.some((cell, index) => letters[cell] && letters[cell] !== word[index])) continue;
        cells.forEach((cell, index) => { letters[cell] = word[index]; });
        placed.push(word);
        break;
      }
    }
    if (placed.length < count) continue;
    return { topic: title, size, words: placed.sort(), found: {}, seconds: 0, letters: letters.map(letter => letter || "abcdefghijklmnoprstuvwy"[random(23)]).join("") };
  }
}
export function search(root, game) {
  let state = game.load() || makeSearch(game.level);
  const { size } = state;
  const time = el("strong");
  const topic = el("span", { textContent: state.topic });
  const watch = stopwatch(time, state.seconds, save);
  const cells = [...state.letters].map((letter, index) => el("button", { type: "button", textContent: letter, onclick: event => { if (!event.detail) choose(index); } }));
  const grid = el("div", { className: "search", role: "group", "aria-label": "Letters", style: "--columns:" + size }, ...cells);
  const list = el("ul", { className: "search-words" });
  const message = el("p", { className: "message", role: "status" });
  root.append(el("div", { className: "scores" }, topic, el("span", {}, "Time ", time), button("New game", () => { game.store(null); restart(); })), grid, message, list);
  gridKeys(grid, size);
  let first = -1, from = -1, line = [];
  let ended = () => {};
  function restart() { ended(); root.replaceChildren(); ended = search(root, game); }

  function save() { state.seconds = watch.seconds; game.store(state); }
  // The straight line from one letter towards another, in the nearest of the eight directions.
  function between(start, end) {
    const row = Math.floor(start / size), column = start % size;
    const down = Math.floor(end / size) - row, across = end % size - column;
    const long = Math.max(Math.abs(down), Math.abs(across));
    if (!long) return [start];
    const angle = Math.round(Math.atan2(down, across) / (Math.PI / 4)) * Math.PI / 4;
    const stepDown = Math.round(Math.sin(angle)), stepAcross = Math.round(Math.cos(angle));
    const cells = [];
    for (let i = 0; i <= long; i++) {
      const r = row + stepDown * i, c = column + stepAcross * i;
      if (Math.min(r, c) < 0 || Math.max(r, c) >= size) break;
      cells.push(r * size + c);
    }
    return cells;
  }
  function check() {
    const text = line.map(cell => state.letters[cell]).join("");
    const word = state.words.find(word => !state.found[word] && (word === text || word === [...text].reverse().join("")));
    if (word) {
      state.found[word] = line;
      if (Object.keys(state.found).length === state.words.length) return win();
      message.textContent = "";
      save();
    }
    return Boolean(word);
  }
  function choose(cell) {
    if (first < 0) { first = cell; line = [cell]; }
    else { line = between(first, cell); check(); first = -1; line = []; }
    draw();
  }
  function win() {
    watch.pause();
    draw();
    celebrate();
    message.textContent = "You found them all in " + clock(watch.seconds) + ".";
    game.report(watch.seconds);
    game.store(null);
    return true;
  }
  const at = event => cells.indexOf(document.elementFromPoint(event.clientX, event.clientY));
  grid.addEventListener("pointerdown", event => {
    from = at(event);
    if (from < 0) return;
    grid.setPointerCapture(event.pointerId);
    if (first < 0) line = [from];
    draw();
  });
  grid.addEventListener("pointermove", event => {
    const cell = from < 0 ? -1 : at(event);
    if (cell < 0 || (cell === from && line.length < 2)) return;
    first = -1;
    line = between(from, cell);
    draw();
  });
  grid.addEventListener("pointerup", () => {
    if (from < 0) return;
    // Pressing one letter and then another works too.
    if (line.length < 2) choose(from);
    else { check(); line = []; draw(); }
    from = -1;
  });
  grid.addEventListener("pointercancel", () => { from = -1; line = []; draw(); });
  function draw() {
    const used = new Set(Object.values(state.found).flat());
    cells.forEach((cell, index) => { cell.className = line.includes(index) ? "aim" : used.has(index) ? "found" : ""; });
    list.replaceChildren(...state.words.map(word => el("li", { textContent: word, className: state.found[word] ? "found" : "", "aria-label": word + (state.found[word] ? ", found" : "") })));
  }
  draw();
  save();
  watch.start();
  return () => { watch.stop(); ended(); };
}

const runs = line => {
  const list = line.map(Number).join("").split("0").filter(Boolean).map(run => run.length);
  return list.length ? list : [0];
};
// What every way of filling a line agrees on. known: 1 filled, 0 empty, -1 not known yet.
function settle(known, clue) {
  const blocks = clue[0] ? clue : [], size = known.length;
  const memo = new Map(), can = [new Set(), new Set()];
  function fill(at, block) {
    const key = at * 20 + block;
    if (memo.has(key)) return memo.get(key);
    let works = false;
    if (at >= size) works = block === blocks.length;
    else {
      if (known[at] !== 1 && fill(at + 1, block)) { works = true; can[0].add(at); }
      const end = at + blocks[block];
      if (block < blocks.length && end <= size && !known.slice(at, end).includes(0) && known[end] !== 1 && fill(end + 1, block + 1)) {
        works = true;
        for (let i = at; i < end; i++) can[1].add(i);
        if (end < size) can[0].add(end);
      }
    }
    memo.set(key, works);
    return works;
  }
  fill(0, 0);
  return known.map((value, index) => value >= 0 ? value : can[0].has(index) && can[1].has(index) ? -1 : can[1].has(index) ? 1 : 0);
}
// Whether the clues lead to one picture without guessing.
export function solvePicture(rows, columns) {
  const size = rows.length, cells = Array(size * size).fill(-1);
  for (let changed = true; changed;) {
    changed = false;
    for (let line = 0; line < size * 2; line++) {
      const places = Array.from({ length: size }, (item, i) => line < size ? line * size + i : i * size + line - size);
      settle(places.map(place => cells[place]), line < size ? rows[line] : columns[line - size]).forEach((value, i) => {
        if (cells[places[i]] !== value) { cells[places[i]] = value; changed = true; }
      });
    }
  }
  return cells;
}
export function makePicture(level) {
  const size = { easy: 5, medium: 10, hard: 15 }[level];
  for (;;) {
    // Mirrored blobs look like little creatures, crowns and masks.
    let cells = Array(size * size);
    for (let row = 0; row < size; row++) for (let column = 0; column <= (size - 1) / 2; column++) cells[row * size + column] = cells[row * size + size - 1 - column] = Math.random() < .56;
    if (size > 5) cells = cells.map((cell, index) => {
      const row = Math.floor(index / size), column = index % size;
      let near = 0;
      for (const [r, c] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) if (row + r >= 0 && row + r < size && column + c >= 0 && column + c < size) near += cells[(row + r) * size + column + c] ? 1 : 0;
      return near >= 3 ? true : near <= 1 ? false : cell;
    });
    const rows = Array.from({ length: size }, (item, row) => runs(cells.slice(row * size, row * size + size)));
    const columns = Array.from({ length: size }, (item, column) => runs(cells.filter((cell, index) => index % size === column)));
    const share = cells.filter(Boolean).length / cells.length;
    if (share < .4 || share > .75 || solvePicture(rows, columns).includes(-1)) continue;
    return { size, rows, columns, marks: Array(size * size).fill(0), seconds: 0 };
  }
}
export function picture(root, game) {
  let state = game.load() || makePicture(game.level);
  const { size } = state;
  const time = el("strong");
  const watch = stopwatch(time, state.seconds, save);
  let tool = 1, painting = null, over = false, ended = () => {};
  const cells = state.marks.map((mark, index) => button("", event => { if (!event.detail) { set(index, state.marks[index] === tool ? 0 : tool); draw(); } }));
  const grid = el("div", { className: "cells", role: "group", "aria-label": "Picture" }, ...cells);
  const tools = el("div", { className: "choices", role: "group", "aria-label": "What pressing does" });
  const message = el("p", { className: "message", role: "status", textContent: "The numbers say how many squares in a row are filled." });
  const clue = (numbers, name) => el("div", { "aria-label": name + ": " + numbers.join(", "), role: "img" }, ...numbers.map(number => el("b", { textContent: number })));
  const across = el("div", { className: "columns" }, ...state.columns.map((numbers, index) => clue(numbers, "Column " + (index + 1))));
  const down = el("div", { className: "rows" }, ...state.rows.map((numbers, index) => clue(numbers, "Row " + (index + 1))));
  root.append(el("div", { className: "scores" }, el("span", {}, "Time ", time), button("New game", () => { game.store(null); ended(); root.replaceChildren(); ended = picture(root, game); })),
    el("div", { className: "cross", style: "--columns:" + size, data: { size } }, el("span"), across, down, grid), message, tools);
  gridKeys(grid, size);

  function save() { state.seconds = watch.seconds; game.store(state); }
  const line = (index, isRow) => state.marks.filter((mark, cell) => (isRow ? Math.floor(cell / size) : cell % size) === index).map(mark => mark === 1);
  const done = (index, isRow) => runs(line(index, isRow)).join() === (isRow ? state.rows : state.columns)[index].join();
  function set(cell, value) {
    if (over || state.marks[cell] === value) return;
    state.marks[cell] = value;
    if (state.rows.every((numbers, index) => done(index, true)) && state.columns.every((numbers, index) => done(index, false))) {
      over = true;
      watch.pause();
      celebrate();
      message.textContent = "Solved in " + clock(watch.seconds) + ".";
      game.report(watch.seconds);
      game.store(null);
    } else save();
  }
  grid.addEventListener("contextmenu", event => event.preventDefault());
  grid.addEventListener("pointerdown", event => {
    const cell = cells.indexOf(event.target);
    if (cell < 0) return;
    const use = event.button === 2 ? 2 : tool;
    painting = { from: state.marks[cell], to: state.marks[cell] === use ? 0 : use };
    grid.setPointerCapture(event.pointerId);
    set(cell, painting.to);
    draw();
  });
  grid.addEventListener("pointermove", event => {
    if (!painting) return;
    const cell = cells.indexOf(document.elementFromPoint(event.clientX, event.clientY));
    // Dragging only changes squares like the first one, so it can't wipe out earlier work.
    if (cell < 0 || state.marks[cell] !== painting.from) return;
    set(cell, painting.to);
    draw();
  });
  for (const type of ["pointerup", "pointercancel"]) grid.addEventListener(type, () => { painting = null; });
  function draw() {
    cells.forEach((cell, index) => {
      const mark = state.marks[index];
      cell.className = mark === 1 ? "filled" : "";
      cell.textContent = mark === 2 && !over ? "×" : "";
      cell.setAttribute("aria-label", "Row " + (Math.floor(index / size) + 1) + ", column " + (index % size + 1) + ", " + ["empty", "filled", "crossed out"][mark]);
    });
    [...across.children].forEach((node, index) => node.classList.toggle("done", done(index, false)));
    [...down.children].forEach((node, index) => node.classList.toggle("done", done(index, true)));
    grid.classList.toggle("over", over);
    tools.replaceChildren(...(over ? [] : [["■ Fill", 1], ["× Cross out", 2]].map(([text, value]) => button(text, () => { tool = value; draw(); tools.children[value - 1].focus(); }, { "aria-pressed": String(tool === value) }))));
  }
  draw();
  save();
  watch.start();
  return () => { watch.stop(); ended(); };
}

export function fifteen(root, game) {
  const size = { easy: 3, medium: 4, hard: 5 }[game.level], last = size * size - 1;
  const moves = el("strong"), grid = el("div", { className: "fifteen", role: "group", "aria-label": "Tiles", style: "--columns:" + size });
  const message = el("p", { className: "message", role: "status" });
  root.append(el("div", { className: "scores" }, el("span", {}, "Moves ", moves), button("New game", fresh)), grid, message);
  let state = game.load(), over = false;
  const tiles = Array.from({ length: last }, (item, index) => button(String(index + 1), () => press(state.order.indexOf(index))));
  grid.append(...tiles);
  const near = cell => [cell % size ? cell - 1 : -1, cell % size < size - 1 ? cell + 1 : -1, cell - size, cell + size].filter(other => other >= 0 && other <= last);
  function fresh() {
    // Mixed by sliding, so it can always be solved.
    const order = Array.from({ length: last + 1 }, (item, index) => index);
    let gap = last, before = -1;
    for (let i = 0; i < size ** 4 || order.every((tile, index) => tile === index); i++) {
      const options = near(gap).filter(cell => cell !== before);
      const next = options[random(options.length)];
      [order[gap], order[next]] = [order[next], order[gap]];
      before = gap;
      gap = next;
    }
    state = { order, moves: 0 };
    over = false;
    message.textContent = "Slide the tiles into order, with the gap last.";
    draw();
  }
  function press(cell) {
    const gap = state.order.indexOf(last);
    const sameRow = Math.floor(cell / size) === Math.floor(gap / size), sameColumn = cell % size === gap % size;
    if (over || cell === gap || !(sameRow || sameColumn)) return;
    // A press further away slides the whole line.
    const step = (cell > gap ? 1 : -1) * (sameRow ? 1 : size);
    for (let at = gap; at !== cell; at += step) {
      state.order[at] = state.order[at + step];
      state.moves++;
    }
    state.order[cell] = last;
    over = state.order.every((tile, index) => tile === index);
    draw();
    if (!over) return;
    celebrate();
    message.textContent = "Solved in " + plural(state.moves, "move") + ".";
    game.report(state.moves);
    game.store(null);
  }
  function draw() {
    moves.textContent = state.moves;
    const gap = state.order.indexOf(last);
    state.order.forEach((tile, cell) => {
      if (tile === last) return;
      const node = tiles[tile];
      node.style.setProperty("--x", cell % size);
      node.style.setProperty("--y", Math.floor(cell / size));
      node.classList.toggle("home", tile === cell);
      // Reads and tabs in the order shown.
      node.setAttribute("aria-label", tile + 1 + ", row " + (Math.floor(cell / size) + 1) + ", column " + (cell % size + 1) + (near(gap).includes(cell) ? ", next to the gap" : ""));
    });
    game.store(over ? null : state);
  }
  const keys = event => {
    const gap = state.order.indexOf(last);
    const cell = { ArrowLeft: gap % size < size - 1 ? gap + 1 : -1, ArrowRight: gap % size ? gap - 1 : -1, ArrowUp: gap + size, ArrowDown: gap - size }[event.key];
    if (cell === undefined || event.target.closest("input, select, dialog, .site-header")) return;
    event.preventDefault();
    if (cell >= 0 && cell <= last) press(cell);
  };
  document.addEventListener("keydown", keys);
  if (state) { message.textContent = "Slide the tiles into order, with the gap last."; draw(); }
  else fresh();
  return () => document.removeEventListener("keydown", keys);
}

export function lights(root, game) {
  const size = { easy: 4, medium: 5, hard: 6 }[game.level];
  const time = el("strong"), message = el("p", { className: "message", role: "status" });
  let state = game.load(), watch, over = false;
  const cells = Array.from({ length: size * size }, (item, index) => button("", () => press(index)));
  const grid = el("div", { className: "lights", role: "group", "aria-label": "Lights", style: "--columns:" + size }, ...cells);
  root.append(el("div", { className: "scores" }, el("span", {}, "Time ", time), button("New game", fresh), button("Start over", () => {
    if (over) return;
    state.on = [...state.start];
    draw();
  })), grid, message);
  gridKeys(grid, size);
  function flip(on, cell) {
    const row = Math.floor(cell / size), column = cell % size;
    for (const [r, c] of [[0, 0], [-1, 0], [1, 0], [0, -1], [0, 1]]) {
      if (row + r >= 0 && row + r < size && column + c >= 0 && column + c < size) on[(row + r) * size + column + c] ^= 1;
    }
  }
  function begin() {
    watch?.stop();
    watch = stopwatch(time, state.seconds, () => { state.seconds = watch.seconds; game.store(state); });
    watch.start();
    over = false;
    message.textContent = "Turn off every light. Pressing one also changes its neighbors.";
    draw();
  }
  function fresh() {
    const on = Array(size * size).fill(0);
    // Mixed by pressing, so it can always be solved.
    while (on.filter(Boolean).length < size) for (const cell of shuffle(cells.map((item, index) => index)).slice(0, size * 2 - 2)) flip(on, cell);
    state = { on, start: [...on], seconds: 0 };
    begin();
  }
  function press(cell) {
    if (over) return;
    flip(state.on, cell);
    over = !state.on.includes(1);
    draw();
    if (!over) return;
    watch.pause();
    celebrate();
    message.textContent = "Lights out in " + clock(watch.seconds) + ".";
    game.report(watch.seconds);
    game.store(null);
  }
  function draw() {
    state.on.forEach((on, index) => {
      cells[index].className = on ? "on" : "";
      cells[index].setAttribute("aria-label", "Row " + (Math.floor(index / size) + 1) + ", column " + (index % size + 1) + ", " + (on ? "on" : "off"));
    });
    if (!over) game.store(state);
  }
  if (state) begin();
  else fresh();
  return () => watch.stop();
}
