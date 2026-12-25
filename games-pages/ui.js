// Small pieces that the solo and group games share.
export function el(tag, options = {}, ...children) {
  const node = document.createElement(tag);
  const { data, ...rest } = options;
  for (const [key, value] of Object.entries(rest)) {
    if (key.includes("-") || key === "role") node.setAttribute(key, value);
    else node[key] = value;
  }
  Object.assign(node.dataset, data);
  node.append(...children);
  return node;
}

export const button = (text, onclick, options = {}) => el("button", { type: "button", textContent: text, onclick, ...options });
export const clock = seconds => Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
export const plural = (count, word) => count + " " + word + (count === 1 ? "" : "s");

// The shared confetti. It does nothing for people who turned it off.
export const celebrate = () => window.cmConfetti?.rain();

export const random = max => Math.floor(Math.random() * max);
export function shuffle(list) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = random(i + 1);
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

// Counts seconds while the page is showing.
export function stopwatch(node, seconds, tick = () => {}) {
  let running = false;
  const show = () => { node.textContent = clock(seconds); };
  show();
  const timer = setInterval(() => {
    if (!running || document.hidden) return;
    seconds++;
    show();
    tick();
  }, 1000);
  return { get seconds() { return seconds; }, start() { running = true; }, pause() { running = false; }, stop() { clearInterval(timer); } };
}

const meanings = ["not in the word", "in the word, wrong place", "right place"];

// Six rows of five letters. Guesses are { word, marks }, and word is missing when the letters are hidden.
export function drawWords(grid, guesses, typing = "", small = false) {
  grid.className = "words" + (small ? " small" : "");
  grid.setAttribute("role", "img");
  grid.setAttribute("aria-label", guesses.length ? guesses.map(({ word, marks }, row) => "Guess " + (row + 1) + ": " + [...marks].map((mark, index) =>
    (word ? word[index].toUpperCase() + " " : "") + meanings[mark]).join(", ")).join(". ") : "No guesses yet");
  // Only tiles that change are touched, so the flip plays once.
  while (grid.children.length < 30) grid.append(el("span"));
  [...grid.children].forEach((tile, index) => {
    const row = Math.floor(index / 5), column = index % 5;
    const guess = guesses[row];
    const letter = guess ? guess.word?.[column] || "" : row === guesses.length ? typing[column] || "" : "";
    if (tile.textContent !== letter) tile.textContent = letter;
    const mark = guess ? guess.marks[column] : "";
    if ((tile.dataset.mark || "") !== mark) {
      if (mark) tile.dataset.mark = mark;
      else delete tile.dataset.mark;
    }
    tile.style.setProperty("--delay", column * 90 + "ms");
    tile.classList.toggle("filled", Boolean(letter) && !guess);
  });
}

// The on-screen keyboard. It also listens to a real one until stop() is called.
export function wordKeyboard(press) {
  const keys = el("div", { className: "keys" });
  for (const row of ["qwertyuiop", "asdfghjkl", ">zxcvbnm<"]) {
    keys.append(el("div", {}, ...[...row].map(key => button(key === ">" ? "Enter" : key === "<" ? "⌫" : key, () => press(key),
      { data: { key }, ...(key === "<" && { "aria-label": "Delete letter" }) }))));
  }
  // Pressing a key with the mouse shouldn't leave Enter pointing at it.
  keys.addEventListener("pointerdown", event => event.preventDefault());
  const type = event => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.target.closest("input, select, textarea, dialog, .site-header")) return;
    if (event.key === "Enter" && event.target.closest("button, a, summary")) return;
    const key = event.key === "Enter" ? ">" : event.key === "Backspace" ? "<" : event.key.toLowerCase();
    if (!/^[a-z<>]$/.test(key)) return;
    event.preventDefault();
    press(key);
  };
  document.addEventListener("keydown", type);
  return {
    keys,
    show(guesses, disabled) {
      const best = {};
      for (const { word, marks } of guesses) [...word].forEach((letter, index) => { best[letter] = Math.max(best[letter] ?? 0, marks[index]); });
      for (const key of keys.querySelectorAll("button")) {
        const mark = best[key.dataset.key];
        if (mark === undefined) delete key.dataset.mark;
        else key.dataset.mark = mark;
        key.disabled = disabled;
      }
    },
    stop: () => document.removeEventListener("keydown", type)
  };
}

// Moves between the cells of a grid of buttons with the arrow keys. Only one cell is in the tab order.
export function gridKeys(grid, columns) {
  const cells = () => [...grid.children];
  const focus = cell => {
    for (const other of cells()) other.tabIndex = other === cell ? 0 : -1;
    cell.focus();
  };
  cells().forEach((cell, index) => { cell.tabIndex = index ? -1 : 0; });
  grid.addEventListener("keydown", event => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns }[event.key];
    const list = cells();
    const index = list.indexOf(event.target);
    if (!step || index < 0) return;
    event.preventDefault();
    const next = index + step;
    if (next < 0 || next >= list.length || (Math.abs(step) === 1 && Math.floor(next / columns) !== Math.floor(index / columns))) return;
    focus(list[next]);
  });
}

// Players' colors, by seat.
export const colors = ["#2f74c0", "#d9731a", "#a8438c", "#3f8a4a", "#b8860b", "#0f8a8a"];

// The pictures on cards that come in pairs. The server's Memory Race refers to them by position.
export const PICTURES = { "🐶": "dog", "🐱": "cat", "🦊": "fox", "🐸": "frog", "🐼": "panda", "🐧": "penguin", "🦋": "butterfly", "🐢": "turtle",
  "🌻": "sunflower", "🌈": "rainbow", "🍎": "apple", "🍋": "lemon", "🍉": "watermelon", "🍕": "pizza", "🚀": "rocket", "🎈": "balloon", "🎸": "guitar", "⚽": "ball",
  "🌙": "moon", "🐝": "bee", "🍩": "doughnut", "🚲": "bicycle", "☂️": "umbrella", "🔑": "key" };

// Playing cards are numbered 0 to 51, by suit and then rank from ace to king.
export const SUITS = ["♠\uFE0E", "♥\uFE0E", "♦\uFE0E", "♣\uFE0E"];
const RANKS = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];
export const isRed = card => card > 12 && card < 39;
export const cardName = card => RANKS[card % 13] + SUITS[Math.floor(card / 13)];
const fullName = card => (["ace", ...RANKS.slice(1, 10), "jack", "queen", "king"][card % 13]) + " of " + ["spades", "hearts", "diamonds", "clubs"][Math.floor(card / 13)];
export function playingCard(card, press) {
  const node = el(press ? "button" : "span", { className: "playing-card" + (isRed(card) ? " red" : ""), "aria-label": fullName(card), ...(press ? { type: "button", onclick: press } : { role: "img" }) });
  node.append(el("b", { textContent: RANKS[card % 13] }), el("i", { textContent: SUITS[Math.floor(card / 13)] }));
  return node;
}
