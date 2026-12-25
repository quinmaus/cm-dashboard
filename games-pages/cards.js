// Solitaire: seven piles, one card drawn at a time, and as many times through the deck as needed.
import { el, button, celebrate, clock, shuffle, stopwatch, playingCard, isRed, SUITS } from "./ui.js";

const suitOf = card => Math.floor(card / 13), rankOf = card => card % 13;

export function solitaire(root, game) {
  const time = el("strong"), message = el("p", { className: "message", role: "status" });
  const undo = button("Undo", () => { state = past.pop(); draw(); });
  const finish = button("Finish", complete, { className: "primary" });
  const table = el("div", { className: "solitaire" });
  root.append(el("div", { className: "scores" }, el("span", {}, "Time ", time), undo, button("New game", fresh), finish), table, message);
  let state = game.load(), past = [], watch, over = false, timer;

  // homes counts the cards of each suit put away. A pile's first "down" cards are face down.
  function fresh() {
    const deck = shuffle(Array.from({ length: 52 }, (item, index) => index));
    state = { piles: Array.from({ length: 7 }, (item, index) => ({ down: index, cards: deck.splice(0, index + 1) })), stock: deck, waste: [], homes: [0, 0, 0, 0], seconds: 0 };
    begin();
  }
  function begin() {
    clearTimeout(timer);
    watch?.stop();
    past = [];
    over = false;
    message.textContent = "Press a card to send it where it fits, or drag it.";
    watch = stopwatch(time, state.seconds, save);
    watch.start();
    draw();
  }
  function save() {
    state.seconds = watch.seconds;
    game.store(over ? null : state);
  }
  function change(act) {
    past.push(structuredClone(state));
    if (past.length > 300) past.shift();
    act();
    message.textContent = "";
    for (const pile of state.piles) if (pile.cards.length && pile.down >= pile.cards.length) pile.down = pile.cards.length - 1;
    over = state.homes.every(count => count === 13);
    draw();
    if (!over) return;
    watch.pause();
    celebrate();
    message.textContent = "You won in " + clock(watch.seconds) + "!";
    game.report(watch.seconds);
  }

  // A place is "waste", "home0" to "home3" or "pile0" to "pile6". Moving takes a card and all those on top of it.
  const pileOf = place => place.startsWith("pile") ? state.piles[place[4]] : null;
  function held(place, card) {
    const pile = pileOf(place);
    if (pile) return pile.cards.slice(pile.cards.indexOf(card));
    return [card];
  }
  function fits(cards, place) {
    const [first] = cards;
    if (place.startsWith("home")) return cards.length === 1 && suitOf(first) === Number(place[4]) && state.homes[place[4]] === rankOf(first);
    const pile = pileOf(place);
    if (!pile) return false;
    if (!pile.cards.length) return rankOf(first) === 12;
    const top = pile.cards.at(-1);
    return isRed(top) !== isRed(first) && rankOf(top) === rankOf(first) + 1;
  }
  function move(from, card, to) {
    const cards = held(from, card);
    if (over || from === to || !fits(cards, to)) return false;
    change(() => {
      if (from === "waste") state.waste.pop();
      else if (from.startsWith("home")) state.homes[from[4]]--;
      else pileOf(from).cards.splice(-cards.length);
      if (to.startsWith("home")) state.homes[to[4]]++;
      else pileOf(to).cards.push(...cards);
    });
    return true;
  }
  function send(from, card) {
    const pile = pileOf(from);
    const places = [...(from.startsWith("home") ? [] : ["home" + suitOf(card)]), ...[0, 1, 2, 3, 4, 5, 6].map(index => "pile" + index)];
    // Moving a king that is already at the bottom of a pile gains nothing.
    const useful = places.find(to => to !== from && fits(held(from, card), to) && !(pile && to.startsWith("pile") && !pileOf(to).cards.length && pile.cards[0] === card));
    if (useful) move(from, card, useful);
    else message.textContent = "That card doesn’t fit anywhere yet.";
  }
  function turnStock() {
    if (over || !(state.stock.length + state.waste.length)) return;
    change(() => {
      if (state.stock.length) state.waste.push(state.stock.pop());
      else { state.stock = state.waste.reverse(); state.waste = []; }
    });
  }
  const ready = () => !over && !state.stock.length && state.waste.length < 2 && state.piles.every(pile => !pile.down);
  // Once every card is face up, the rest is only putting them away.
  function complete() {
    const next = [...(state.waste.length ? [["waste", state.waste.at(-1)]] : []), ...state.piles.map((pile, index) => ["pile" + index, pile.cards.at(-1)])]
      .filter(([, card]) => card !== undefined).sort(([, a], [, b]) => rankOf(a) - rankOf(b)).find(([, card]) => fits([card], "home" + suitOf(card)));
    if (!next) return;
    move(...next, "home" + suitOf(next[1]));
    if (!over) timer = setTimeout(complete, 90);
  }

  let drag = null, dragged = false;
  function face(place, card) {
    const node = playingCard(card, () => { if (!dragged) send(place, card); });
    node.dataset.card = card;
    return node;
  }
  table.addEventListener("pointerdown", event => {
    dragged = false;
    const node = event.target.closest("[data-card]");
    if (!node || event.button) return;
    const place = node.closest("[data-place]");
    drag = { place: place.dataset.place, card: Number(node.dataset.card), x: event.clientX, y: event.clientY, id: event.pointerId,
      nodes: place.dataset.place.startsWith("pile") ? [...place.children].slice([...place.children].indexOf(node)) : [node] };
  });
  table.addEventListener("pointermove", event => {
    if (!drag || event.pointerId !== drag.id) return;
    const x = event.clientX - drag.x, y = event.clientY - drag.y;
    if (!dragged && Math.hypot(x, y) < 8) return;
    if (!dragged) table.setPointerCapture(event.pointerId);
    dragged = true;
    for (const node of drag.nodes) {
      node.classList.add("dragged");
      node.style.translate = x + "px " + y + "px";
    }
  });
  const drop = event => {
    if (!drag || event.pointerId !== drag.id) return;
    const { place, card, nodes } = drag;
    drag = null;
    if (!dragged) return;
    // The click that follows a drag doesn't count.
    setTimeout(() => { dragged = false; });
    // The dragged cards ignore the pointer, so this finds what is under them.
    const box = nodes[0].getBoundingClientRect();
    const spots = event.type === "pointerup" ? [[event.clientX, event.clientY], [box.left + box.width / 2, box.top + 8]] : [];
    for (const [x, y] of spots) {
      const under = document.elementFromPoint(x, y)?.closest("[data-place]");
      if (under && move(place, card, under.dataset.place)) return;
    }
    draw();
  };
  table.addEventListener("pointerup", drop);
  table.addEventListener("pointercancel", drop);

  function draw() {
    const active = document.activeElement?.closest?.(".solitaire") && document.activeElement;
    const had = active && (active.dataset.card || active.className);
    const stock = button(state.stock.length ? "" : state.waste.length ? "↻" : "", turnStock, { className: state.stock.length ? "playing-card face-down" : "slot stock",
      "aria-label": state.stock.length ? "Turn over a card. " + state.stock.length + " left" : "Go through the cards again", disabled: !(state.stock.length + state.waste.length) });
    const waste = el("div", { data: { place: "waste" } }, state.waste.length ? face("waste", state.waste.at(-1)) : el("span", { className: "slot" }));
    const homes = state.homes.map((count, suit) => el("div", { data: { place: "home" + suit } },
      count ? face("home" + suit, suit * 13 + count - 1) : el("span", { className: "slot", textContent: SUITS[suit] })));
    const piles = state.piles.map(({ cards, down }, index) => el("div", { className: "column", data: { place: "pile" + index } },
      ...(cards.length ? cards.map((card, at) => at < down ? el("span", { className: "playing-card face-down", role: "img", "aria-label": "Face down" }) : face("pile" + index, card)) : [el("span", { className: "slot" })])));
    table.replaceChildren(el("div", {}, stock), waste, el("div"), ...homes, ...piles);
    undo.disabled = !past.length || over;
    finish.hidden = !ready();
    if (had) (table.querySelector('[data-card="' + had + '"]') || (active.className.includes("face-down") || active.className.includes("stock") ? table.querySelector("button") : null))?.focus();
    save();
  }
  if (state) begin();
  else fresh();
  return () => { clearTimeout(timer); watch.stop(); };
}
