// The screens of the newer group games. group.js describes what each one returns.
import { el, button, gridKeys, playingCard, cardName, SUITS, PICTURES, colors } from "./ui.js";

const FACES = Object.keys(PICTURES);
const spot = (cell, columns) => "Row " + (Math.floor(cell / columns) + 1) + ", column " + (cell % columns + 1);

// Tic-Tac-Toe, Five in a Row and Reversi: press a square to put a piece on it.
function place(kind) {
  return (root, send) => {
    let cells;
    const grid = el("div", { className: "place " + kind, role: "group", "aria-label": "Board" });
    root.append(grid);
    return { update({ game, you, phase, players }) {
      const { size, board, last, line = [], moves } = game;
      if (!cells) {
        cells = board.map((owner, cell) => button("", () => send({ type: "move", cell })));
        grid.style.setProperty("--columns", size);
        grid.append(...cells);
        gridKeys(grid, size);
      }
      const mine = phase === "play" && game.turn === you;
      grid.classList.toggle("can-move", mine);
      grid.style.setProperty("--mine", colors[you] || "transparent");
      board.forEach((owner, cell) => {
        const node = cells[cell];
        node.className = [owner >= 0 ? "piece" : mine && (!moves || moves.includes(cell)) ? "open" : "", cell === last ? "last" : "", line.includes(cell) ? "winning" : ""].join(" ").trim();
        node.style.setProperty("--piece", colors[owner] || "transparent");
        if (kind === "tictactoe") node.textContent = owner < 0 ? "" : "XO"[owner];
        node.setAttribute("aria-label", spot(cell, size) + ", " + (owner >= 0 ? players[owner].name : moves?.includes(cell) ? "open to you" : "empty"));
      });
    } };
  };
}

const CHESS = { k: ["♚", "king"], q: ["♛", "queen"], r: ["♜", "rook"], b: ["♝", "bishop"], n: ["♞", "knight"], p: ["♟", "pawn"] };
const glyph = piece => CHESS[piece.toLowerCase()][0] + "\uFE0E";

// Chess and Checkers: press a piece, then where it goes. Everyone sees their own side at the bottom.
function pieces(kind) {
  return (root, send) => {
    const grid = el("div", { className: "pieces " + kind, role: "group", "aria-label": "Board" });
    const lost = [el("p", { className: "lost" }), el("p", { className: "lost" })];
    const crown = el("div", { className: "choices", role: "group", "aria-label": "Turn the pawn into" });
    let selected = -1, latest, flipped = false;
    const cells = Array.from({ length: 64 }, (item, index) => button("", () => press(flipped ? 63 - index : index)));
    grid.append(...cells);
    gridKeys(grid, 8);
    root.append(...(kind === "chess" ? [lost[0], grid, crown, lost[1]] : [grid]));

    const targets = () => latest.game.moves.filter(([from]) => from === selected).map(([, to]) => to);
    function press(square) {
      const { game } = latest;
      crown.replaceChildren();
      if (selected >= 0 && targets().includes(square)) {
        const move = { type: "move", from: selected, to: square };
        if (kind === "chess" && game.board[selected].toLowerCase() === "p" && (square < 8 || square > 55)) {
          crown.append(...["q", "r", "b", "n"].map(promote => button(glyph(promote) + " " + CHESS[promote][1], () => { crown.replaceChildren(); send({ ...move, promote }); })));
          crown.firstChild.focus();
          return;
        }
        selected = -1;
        send(move);
      } else selected = square !== selected && game.moves.some(([from]) => from === square) ? square : -1;
      draw();
    }
    function draw() {
      const { game, players } = latest;
      const open = targets();
      cells.forEach((node, index) => {
        const square = flipped ? 63 - index : index;
        const piece = game.board[square];
        const white = piece && piece === piece.toUpperCase();
        node.className = [((square >> 3) + square) % 2 ? "dark" : "light", game.last.includes(square) ? "last" : "", square === selected ? "selected" : "",
          open.includes(square) ? "target" : "", game.moves.some(([from]) => from === square) ? "movable" : "",
          kind === "chess" && game.check && piece?.toLowerCase() === "k" && white === (game.turn === game.white) ? "check" : ""].join(" ");
        let name = "empty";
        if (kind === "chess") {
          node.textContent = piece ? glyph(piece) : "";
          node.dataset.side = piece ? white ? "white" : "black" : "";
          if (piece) name = (white ? "white " : "black ") + CHESS[piece.toLowerCase()][1];
        } else {
          const owner = piece ? "ab".indexOf(piece.toLowerCase()) : -1;
          node.replaceChildren(...(piece ? [el("span", { textContent: white ? "♛\uFE0E" : "", style: "--piece:" + colors[owner] })] : []));
          if (piece) name = players[owner].name + (white ? ", king" : "");
        }
        node.setAttribute("aria-label", "abcdefgh"[square & 7] + (8 - (square >> 3)) + ", " + name + (open.includes(square) ? ", can move here" : ""));
      });
    }
    return { update(room) {
      latest = room;
      const { game, you } = room;
      const bottom = kind === "chess" ? game.white : game.low;
      flipped = you === 1 - bottom;
      if (!game.moves.some(([from]) => from === selected)) selected = -1;
      // A piece that can keep taking has to, so it's already chosen.
      if (game.chain >= 0 && game.moves.length) selected = game.chain;
      crown.replaceChildren();
      if (kind === "chess") {
        const taken = white => game.lost.filter(piece => (piece === piece.toUpperCase()) === white).sort((a, b) => "qrbnp".indexOf(a.toLowerCase()) - "qrbnp".indexOf(b.toLowerCase())).map(glyph).join("");
        lost[0].textContent = taken(!flipped);
        lost[1].textContent = taken(flipped);
      }
      draw();
    } };
  };
}

function sea(root, send) {
  const wrap = el("div", { className: "seas" });
  const setup = el("div", { className: "choices" }, button("Shuffle ships", () => send({ type: "move", shuffle: true })),
    button("Ready", () => send({ type: "move", ready: true }), { className: "primary" }));
  root.append(setup, wrap);
  const boards = [];
  function build(index) {
    const grid = el("div", { className: "sea", role: "group" });
    const cells = Array.from({ length: 100 }, (item, cell) => button("", () => send({ type: "move", cell })));
    grid.append(...cells);
    gridKeys(grid, 10);
    const title = el("h3"), fleet = el("p", { className: "fleet" });
    return boards[index] = { node: el("section", {}, title, grid, fleet), grid, cells, title, fleet };
  }
  return { update({ game, you, players, phase }) {
    const setting = game.turn < 0;
    setup.hidden = !setting || you < 0 || game.ready[you];
    if (!boards.length) {
      // The sea to shoot at comes first.
      const order = you === 1 ? [0, 1] : [1, 0];
      wrap.append(...order.map(index => build(index).node));
    }
    boards.forEach(({ node, grid, cells, title, fleet }, index) => {
      const { hits, misses, ships, sunk } = game.seas[index];
      const target = you >= 0 && index !== you;
      const aiming = target && phase === "play" && game.turn === you;
      node.hidden = setting && target;
      node.className = target ? "target" : "own";
      title.textContent = index === you ? "Your ships" : players[index].name + "’s sea";
      grid.setAttribute("aria-label", title.textContent);
      grid.classList.toggle("can-move", aiming);
      cells.forEach((cell, at) => {
        const ship = ships.findIndex(parts => parts?.includes(at));
        const hit = hits.includes(at), miss = misses.includes(at);
        cell.className = [ship >= 0 ? "ship" : "", ship >= 0 && sunk[ship] ? "sunk" : "", hit ? "hit" : miss ? "miss" : "", at === game.last && game.turn >= 0 && (hit || miss) ? "last" : ""].join(" ").trim();
        cell.disabled = !aiming;
        cell.setAttribute("aria-label", "ABCDEFGHIJ"[at % 10] + (Math.floor(at / 10) + 1) + (hit ? ", hit" : miss ? ", miss" : ship >= 0 ? ", ship" : ""));
      });
      fleet.replaceChildren(...[5, 4, 3, 3, 2].map((length, ship) => el("span", { className: sunk[ship] ? "gone" : "", textContent: "■".repeat(length), "aria-label": "Ship of " + length + (sunk[ship] ? ", sunk" : "") })));
    });
  } };
}

function mancala(root, send) {
  const board = el("div", { className: "mancala", role: "group", "aria-label": "Board" });
  root.append(board, el("p", { className: "muted", textContent: "Stones go round to the right, one in each pit. Ending in your store gives you another turn." }));
  const stones = count => el("span", { className: "stones", "aria-hidden": "true" }, ...Array.from({ length: Math.min(count, 14) }, () => el("i")));
  return { update({ game, you, players, phase }) {
    const me = you === 1 ? 1 : 0, them = 1 - me;
    const mine = phase === "play" && game.turn === you;
    const pit = (side, index) => {
      const at = side * 7 + index, count = game.pits[at];
      const node = button("", () => send({ type: "move", pit: index }), { className: "pit" + (at === game.last ? " last" : ""), disabled: !(mine && side === you && count),
        "aria-label": players[side].name + ", pit " + (index + 1) + ", " + count + " stones" });
      node.append(stones(count), el("b", { textContent: count }));
      return node;
    };
    const store = side => el("div", { className: "store" + (game.last === side * 7 + 6 ? " last" : ""), style: "--piece:" + colors[side] },
      el("small", { textContent: players[side].name }), stones(game.pits[side * 7 + 6]), el("b", { textContent: game.pits[side * 7 + 6] }));
    const had = [...board.querySelectorAll("button")].indexOf(document.activeElement);
    board.classList.toggle("can-move", mine);
    board.replaceChildren(store(them), ...[5, 4, 3, 2, 1, 0].map(index => pit(them, index)), ...[0, 1, 2, 3, 4, 5].map(index => pit(me, index)), store(me));
    if (had >= 0) board.querySelectorAll("button")[had].focus();
  } };
}

const BOXES = [["ones", "Ones"], ["twos", "Twos"], ["threes", "Threes"], ["fours", "Fours"], ["fives", "Fives"], ["sixes", "Sixes"], ["bonus", "Bonus", "35 when the six above reach 63"],
  ["three", "Three of a kind", "All dice"], ["four", "Four of a kind", "All dice"], ["house", "Full house", "25"], ["small", "Small run", "Four in order: 30"], ["large", "Large run", "Five in order: 40"],
  ["five", "Five of a kind", "50"], ["any", "Anything", "All dice"]];
const PIPS = [[], [4], [0, 8], [0, 4, 8], [0, 2, 6, 8], [0, 2, 4, 6, 8], [0, 2, 3, 5, 6, 8]];
function dice(root, send) {
  let keep = [], latest;
  const tray = el("div", { className: "dice", role: "group", "aria-label": "Dice" });
  const roll = button("Roll", () => send({ type: "move", roll: true, keep }), { className: "primary" });
  const hint = el("p", { className: "muted" });
  const table = el("table", { className: "sheet" });
  root.append(tray, el("div", { className: "choices" }, roll), hint, el("div", { className: "sheet-wrap" }, table));
  function draw() {
    const { game, you, phase } = latest;
    const mine = phase === "play" && game.turn === you;
    tray.replaceChildren(...Array.from({ length: 5 }, (item, index) => {
      const value = game.dice[index];
      const die = button("", () => { keep[index] = !keep[index]; draw(); tray.children[index].focus(); }, { className: "die" + (keep[index] ? " kept" : ""), disabled: !mine || !value || !game.rolls,
        "aria-pressed": String(Boolean(keep[index])), "aria-label": value ? "Die showing " + value + (keep[index] ? ", kept" : "") : "Not rolled yet" });
      die.append(...Array.from({ length: 9 }, (item, pip) => el("i", { className: value && PIPS[value].includes(pip) ? "pip" : "" })));
      return die;
    }));
    roll.hidden = !mine || !game.rolls;
    roll.textContent = game.dice.length ? "Roll again (" + game.rolls + " left)" : "Roll the dice";
    hint.textContent = !mine ? "" : !game.dice.length ? "You get three rolls." : game.rolls ? "Press the dice you want to keep, then roll again. Or choose a box to score." : "Choose a box to score.";
  }
  return { update(room) {
    // Kept dice stay kept through a turn.
    if (!latest || latest.game.turn !== room.game.turn || !room.game.dice.length) keep = [];
    latest = room;
    draw();
    const { game, you, players, phase } = room;
    const mine = phase === "play" && game.turn === you && game.dice.length > 0;
    const upper = sheet => BOXES.slice(0, 6).reduce((sum, [id]) => sum + (sheet[id] || 0), 0);
    table.replaceChildren(el("thead", {}, el("tr", {}, el("th", { textContent: "Box", scope: "col" }), ...players.map((player, index) => el("th", { textContent: index === you ? "You" : player.name, scope: "col", className: index === game.turn && phase === "play" ? "now" : "" })))),
      el("tbody", {}, ...BOXES.map(([id, title, about]) => el("tr", {}, el("th", { scope: "row" }, title, ...(about ? [el("small", { textContent: about })] : [])),
        ...players.map((player, index) => {
          const sheet = game.sheets[index];
          if (id === "bonus") return el("td", { textContent: upper(sheet) >= 63 ? "35" : upper(sheet) + "/63", className: "muted" });
          if (id in sheet) return el("td", { textContent: sheet[id] });
          if (index !== you || !mine) return el("td");
          return el("td", {}, button(String(game.worth[id]), () => send({ type: "move", box: id }), { "aria-label": "Score " + game.worth[id] + " in " + title }));
        }))), el("tr", { className: "total" }, el("th", { textContent: "Total", scope: "row" }), ...players.map(player => el("td", { textContent: player.score })))));
  } };
}

function eights(root, send) {
  const others = el("div", { className: "opponents" });
  const middle = el("div", { className: "pile" });
  const said = el("p", { className: "muted", role: "status" });
  const suits = el("div", { className: "choices", role: "group", "aria-label": "Choose a suit" });
  const hand = el("div", { className: "hand", role: "group", "aria-label": "Your cards" });
  root.append(others, middle, said, suits, hand);
  return { update({ game, you, players, phase }) {
    const mine = phase === "play" && game.turn === you;
    others.replaceChildren(...game.counts.map((count, index) => [count, index]).filter(([, index]) => index !== you && !players[index].out).map(([count, index]) =>
      el("span", { className: index === game.turn && phase === "play" ? "now" : "" }, el("i", { className: "card-back" }), players[index].name + ": " + count)));
    const deck = button("", () => send({ type: "move", draw: true }), { className: "playing-card face-down", disabled: !mine || game.drew || game.stuck, "aria-label": "Draw a card. " + game.deck + " left" });
    middle.replaceChildren(el("div", {}, deck, el("small", { textContent: "Draw" })), el("div", {}, playingCard(game.top), el("small", { className: "suit" + (game.suit % 3 ? " red" : ""), textContent: "Match " + SUITS[game.suit] })));
    if (mine && (game.drew || game.stuck)) middle.append(button("Pass", () => send({ type: "move", pass: true })));
    const last = game.said;
    const who = last && (last.player === you ? "You" : players[last.player]?.name);
    said.textContent = !last ? "Match the suit or the number. Eights go on anything." : who + (last.drew ? " drew a card." : last.passed ? " passed." : " played the " + cardName(last.card) + (last.card % 13 === 7 ? " and chose " + SUITS[game.suit] : "") + ".");
    suits.replaceChildren();
    hand.replaceChildren(...game.hand.map(card => {
      const node = playingCard(card, () => {
        if (card % 13 !== 7) return send({ type: "move", card });
        suits.replaceChildren(...SUITS.map((suit, index) => button(suit, () => send({ type: "move", card, suit: index }), { className: index % 3 ? "red" : "", "aria-label": ["Spades", "Hearts", "Diamonds", "Clubs"][index] })));
        suits.firstChild.focus();
      });
      node.disabled = !game.fits.includes(card);
      return node;
    }));
  } };
}

function pairs(root, send) {
  const grid = el("div", { className: "memory", role: "group", "aria-label": "Cards", style: "--columns:6" });
  const cells = Array.from({ length: 24 }, (item, cell) => button("", () => send({ type: "move", cell })));
  grid.append(...cells);
  gridKeys(grid, 6);
  root.append(grid);
  return { update({ game, players }) {
    game.cards.forEach((face, cell) => {
      const node = cells[cell], owner = game.owner[cell];
      node.className = owner >= 0 ? "found" : game.up.includes(cell) ? "up" : "";
      node.textContent = face < 0 ? "" : FACES[face];
      node.style.setProperty("--piece", colors[owner] || "transparent");
      node.setAttribute("aria-label", "Card " + (cell + 1) + (face < 0 ? ", face down" : ", " + PICTURES[FACES[face]] + (owner >= 0 ? ", " + players[owner].name : "")));
    });
  } };
}

export const boards = { chess: pieces("chess"), checkers: pieces("checkers"), reversi: place("reversi"), tictactoe: place("tictactoe"), five: place("five"), sea, mancala, dice, eights, pairs };

// What to say above the board, for games that need more than whose turn it is.
export function boardNote({ kind, game, you, players, phase }) {
  if (phase === "done") return game.result ? game.result + ". " : "";
  if (kind === "sea" && game.turn < 0) return you < 0 ? "Both players are placing their ships." : game.ready[you] ? "Waiting for the other player to be ready." : "Shuffle until you like where your ships are.";
  const turn = game.turn === you ? "Your turn" : players[game.turn].name + "’s turn";
  if (kind === "chess" && game.check) return turn + " · Check!";
  if (kind === "reversi" && game.passed >= 0) return turn + " again. " + (game.passed === you ? "You" : players[game.passed].name) + " couldn’t move.";
  if (kind === "checkers" && game.chain >= 0) return turn + " · Keep taking";
  return turn;
}
