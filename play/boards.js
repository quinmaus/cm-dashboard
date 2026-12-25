// The rules of the newer group games. rules.js describes how they are called.
import { random, pick, shuffle, active, finish, finishByScore, nextTurn, NOT_YOURS } from "./turns.js";

const whole = (value, count) => Number.isInteger(value) && value >= 0 && value < count;

// Tic-Tac-Toe and Five in a Row: a square board where a line of enough marks wins.
function lineGame(size, need) {
  return {
    start(room) {
      room.game = { size, board: Array(size * size).fill(-1), turn: room.first % 2, last: -1, line: [] };
    },
    move(room, player, { cell }) {
      const { game } = room;
      if (game.turn !== player) return NOT_YOURS;
      if (!whole(cell, size * size) || game.board[cell] !== -1) return "Choose an open square.";
      game.board[cell] = player;
      game.last = cell;
      for (const [down, across] of [[0, 1], [1, 0], [1, 1], [1, -1]]) {
        const line = [cell];
        for (const way of [1, -1]) {
          for (let r = Math.floor(cell / size) + down * way, c = cell % size + across * way;
            r >= 0 && r < size && c >= 0 && c < size && game.board[r * size + c] === player; r += down * way, c += across * way) line.push(r * size + c);
        }
        if (line.length >= need) {
          game.line = line;
          return finish(room, [player]);
        }
      }
      if (!game.board.includes(-1)) return finish(room, []);
      nextTurn(room);
    },
    view: room => room.game
  };
}

const AROUND = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];

// Reversi: a disc must trap the other person's discs, which then change color.
function trapped(board, player, cell) {
  if (board[cell] !== -1) return [];
  return AROUND.flatMap(([down, across]) => {
    const line = [];
    for (let r = (cell >> 3) + down, c = (cell & 7) + across; r >= 0 && r < 8 && c >= 0 && c < 8; r += down, c += across) {
      const owner = board[r * 8 + c];
      if (owner === player) return line;
      if (owner === -1) return [];
      line.push(r * 8 + c);
    }
    return [];
  });
}
const reversi = {
  start(room) {
    const turn = room.first % 2;
    const board = Array(64).fill(-1);
    board[28] = board[35] = turn;
    board[27] = board[36] = 1 - turn;
    room.game = { size: 8, board, turn, last: -1, passed: -1 };
    reversi.count(room);
  },
  open: (board, player) => board.map((owner, cell) => cell).filter(cell => trapped(board, player, cell).length),
  count(room) {
    room.players.forEach((player, index) => { player.score = room.game.board.filter(owner => owner === index).length; });
    room.game.moves = reversi.open(room.game.board, room.game.turn);
  },
  move(room, player, { cell }) {
    const { game } = room;
    if (game.turn !== player) return NOT_YOURS;
    const flips = whole(cell, 64) ? trapped(game.board, player, cell) : [];
    if (!flips.length) return "Choose a square that traps the other color.";
    for (const flip of [cell, ...flips]) game.board[flip] = player;
    game.last = cell;
    game.passed = -1;
    nextTurn(room);
    reversi.count(room);
    if (game.moves.length) return;
    // Someone who can't move is passed over. When neither can, the game ends.
    game.passed = game.turn;
    nextTurn(room);
    reversi.count(room);
    if (!game.moves.length) finishByScore(room);
  },
  view: ({ game, phase }, viewer) => ({ ...game, moves: phase === "play" && viewer === game.turn ? game.moves : [] })
};

// Checkers: "a" and "b" are the men of players 0 and 1, and capitals are kings. Captures must be taken.
const owns = (piece, player) => piece.toLowerCase() === "ab"[player];
export function checkersMoves({ board, turn, low, chain }) {
  const ahead = turn === low ? -1 : 1;
  const steps = [], jumps = [];
  board.forEach((piece, from) => {
    if (!piece || !owns(piece, turn) || (chain >= 0 && chain !== from)) return;
    for (const down of piece === piece.toUpperCase() ? [-1, 1] : [ahead]) for (const across of [-1, 1]) {
      const at = distance => {
        const r = (from >> 3) + down * distance, c = (from & 7) + across * distance;
        return r < 0 || r > 7 || c < 0 || c > 7 ? -1 : r * 8 + c;
      };
      if (at(1) < 0) continue;
      if (!board[at(1)]) steps.push([from, at(1)]);
      else if (!owns(board[at(1)], turn) && at(2) >= 0 && !board[at(2)]) jumps.push([from, at(2)]);
    }
  });
  return jumps.length || chain >= 0 ? jumps : steps;
}
const checkers = {
  start(room) {
    const low = room.first % 2;
    const board = Array.from({ length: 64 }, (item, cell) => ((cell >> 3) + cell) % 2 === 0 ? "" : cell < 24 ? "ab"[1 - low] : cell > 39 ? "ab"[low] : "");
    room.game = { board, turn: low, low, chain: -1, last: [], quiet: 0, result: "" };
    room.game.moves = checkersMoves(room.game);
  },
  move(room, player, { from, to }) {
    const { game } = room;
    if (game.turn !== player) return NOT_YOURS;
    if (!game.moves.some(move => move[0] === from && move[1] === to)) {
      return game.moves.some(move => Math.abs(move[0] - move[1]) > 9) ? "You have to take a piece when you can." : "That piece can’t move there.";
    }
    const jump = Math.abs(from - to) > 9;
    const man = game.board[from] === "ab"[player];
    game.board[to] = game.board[from];
    game.board[from] = "";
    if (jump) game.board[(from + to) / 2] = "";
    game.quiet = jump || man ? 0 : game.quiet + 1;
    game.last = [from, to];
    const crowned = man && (to < 8 || to > 55);
    if (crowned) game.board[to] = "AB"[player];
    // The same piece keeps taking while it can. Becoming a king ends the turn.
    game.chain = jump && !crowned ? to : -1;
    game.moves = game.chain >= 0 ? checkersMoves(game) : [];
    if (game.moves.length) return;
    game.chain = -1;
    nextTurn(room);
    game.moves = checkersMoves(game);
    if (!game.moves.length) return finish(room, [player]);
    if (game.quiet >= 80) {
      game.result = "Forty moves each without a capture";
      finish(room, []);
    }
  },
  view: ({ game, phase }, viewer) => ({ ...game, moves: phase === "play" && viewer === game.turn ? game.moves : [] })
};

// Sea Battle: hidden ships on two 10 by 10 seas. A hit gives another shot.
export const FLEET = [5, 4, 3, 3, 2];
export function placeFleet() {
  const taken = new Set();
  return FLEET.map(length => {
    for (;;) {
      const across = random(2) === 1;
      const row = random(across ? 10 : 11 - length), column = random(across ? 11 - length : 10);
      const ship = Array.from({ length }, (item, index) => across ? row * 10 + column + index : (row + index) * 10 + column);
      if (ship.some(cell => taken.has(cell))) continue;
      for (const cell of ship) taken.add(cell);
      return ship;
    }
  });
}
const sea = {
  start(room) {
    room.game = { fleets: room.players.map(placeFleet), shots: room.players.map(() => []), ready: room.players.map(() => false), turn: -1, first: room.first % 2, last: -1 };
  },
  move(room, player, { shuffle: again, ready, cell }) {
    const { game } = room;
    if (game.turn < 0) {
      if (game.ready[player]) return "Waiting for the other player.";
      if (again === true) game.fleets[player] = placeFleet();
      else if (ready === true) game.ready[player] = true;
      else return "Place your ships first.";
      if (game.ready.every(Boolean)) game.turn = game.first;
      return;
    }
    if (game.turn !== player) return NOT_YOURS;
    const target = 1 - player;
    if (!whole(cell, 100) || game.shots[target].includes(cell)) return "Choose a square you haven’t tried.";
    game.shots[target].push(cell);
    game.last = cell;
    if (!game.fleets[target].some(ship => ship.includes(cell))) return nextTurn(room);
    room.players[player].score = game.fleets[target].filter(ship => ship.every(part => game.shots[target].includes(part))).length;
    if (room.players[player].score === FLEET.length) finish(room, [player]);
  },
  // Ships show to their owner, once they are sunk, and when the game ends.
  view({ game, phase }, viewer) {
    return { turn: game.turn, last: game.last, ready: game.ready, seas: game.fleets.map((fleet, index) => ({
      hits: game.shots[index].filter(cell => fleet.some(ship => ship.includes(cell))),
      misses: game.shots[index].filter(cell => !fleet.some(ship => ship.includes(cell))),
      ships: fleet.map(ship => index === viewer || phase === "done" || ship.every(cell => game.shots[index].includes(cell)) ? ship : null),
      sunk: fleet.map(ship => ship.every(cell => game.shots[index].includes(cell))) })) };
  }
};

// Mancala: pits 0 to 5 and store 6 are player 0's, and 7 to 12 and store 13 are player 1's.
const mancala = {
  start(room) {
    room.game = { pits: Array.from({ length: 14 }, (item, pit) => pit % 7 === 6 ? 0 : 4), turn: room.first % 2, last: -1, again: false };
  },
  move(room, player, { pit }) {
    const { game } = room;
    if (game.turn !== player) return NOT_YOURS;
    const side = player * 7;
    if (!whole(pit, 6) || !game.pits[side + pit]) return "Choose one of your pits with stones in it.";
    let at = side + pit;
    let stones = game.pits[at];
    game.pits[at] = 0;
    while (stones) {
      at = (at + 1) % 14;
      if (at === (1 - player) * 7 + 6) continue;
      game.pits[at]++;
      stones--;
    }
    const store = side + 6;
    // Ending in an empty pit of your own takes that stone and the ones across from it.
    if (at >= side && at < store && game.pits[at] === 1 && game.pits[12 - at]) {
      game.pits[store] += 1 + game.pits[12 - at];
      game.pits[at] = game.pits[12 - at] = 0;
    }
    game.last = at;
    game.again = at === store;
    if (!game.again) nextTurn(room);
    if ([0, 7].some(start => game.pits.slice(start, start + 6).every(count => !count))) {
      for (const start of [0, 7]) for (let i = start; i < start + 6; i++) {
        game.pits[start + 6] += game.pits[i];
        game.pits[i] = 0;
      }
    }
    room.players.forEach((person, index) => { person.score = game.pits[index * 7 + 6]; });
    if (game.pits[6] + game.pits[13] === 48) finishByScore(room);
  },
  view: room => room.game
};

// Five Dice: three rolls a turn, then one box of the score sheet.
const total = dice => dice.reduce((sum, die) => sum + die, 0);
const most = dice => Math.max(...[1, 2, 3, 4, 5, 6].map(face => dice.filter(die => die === face).length));
const run = (dice, length) => [1, 2, 3].some(first => first + length <= 7 && Array.from({ length }, (item, index) => first + index).every(face => dice.includes(face)));
const face = value => dice => value * dice.filter(die => die === value).length;
export const BOXES = {
  ones: face(1), twos: face(2), threes: face(3), fours: face(4), fives: face(5), sixes: face(6),
  three: dice => most(dice) > 2 ? total(dice) : 0,
  four: dice => most(dice) > 3 ? total(dice) : 0,
  house: dice => new Set(dice).size === 2 && most(dice) === 3 ? 25 : 0,
  small: dice => run(dice, 4) ? 30 : 0,
  large: dice => run(dice, 5) ? 40 : 0,
  five: dice => most(dice) === 5 ? 50 : 0,
  any: total
};
const UPPER = ["ones", "twos", "threes", "fours", "fives", "sixes"];
const dice = {
  start(room) {
    room.game = { sheets: room.players.map(() => ({})), turn: room.first % room.players.length };
    dice.turned(room);
  },
  turned(room) {
    Object.assign(room.game, { dice: [], rolls: 3 });
    if (Object.keys(room.game.sheets[room.game.turn]).length === 13) finishByScore(room);
  },
  move(room, player, { roll, keep, box }) {
    const { game } = room;
    if (game.turn !== player) return NOT_YOURS;
    if (roll === true) {
      if (!game.rolls) return "No rolls left. Choose a box to score.";
      const kept = game.dice.length && Array.isArray(keep) ? keep : [];
      game.dice = Array.from({ length: 5 }, (item, index) => kept[index] === true ? game.dice[index] : random(6) + 1);
      game.rolls--;
      return;
    }
    const sheet = game.sheets[player];
    if (!game.dice.length) return "Roll the dice first.";
    if (!Object.hasOwn(BOXES, box) || Object.hasOwn(sheet, box)) return "Choose an open box.";
    sheet[box] = BOXES[box](game.dice);
    const upper = total(UPPER.map(name => sheet[name] || 0));
    room.players[player].score = total(Object.values(sheet)) + (upper >= 63 ? 35 : 0);
    nextTurn(room);
    dice.turned(room);
  },
  view: ({ game }) => ({ ...game, worth: game.dice.length ? Object.fromEntries(Object.entries(BOXES).map(([name, score]) => [name, score(game.dice)])) : {} })
};

// Crazy Eights: cards are 0 to 51, by suit and then rank from ace to king. Eights are wild.
const suitOf = card => Math.floor(card / 13), rankOf = card => card % 13, EIGHT = 7;
const eights = {
  start(room) {
    const deck = shuffle(Array.from({ length: 52 }, (item, card) => card));
    const hands = room.players.map(() => deck.splice(0, room.players.length === 2 ? 7 : 5));
    const first = deck.findIndex(card => rankOf(card) !== EIGHT);
    const [top] = deck.splice(first, 1);
    room.game = { deck, hands, pile: [top], suit: suitOf(top), turn: room.first % room.players.length, drew: false, passes: 0, said: null };
  },
  fits: ({ pile, suit }, card) => rankOf(card) === EIGHT || suitOf(card) === suit || rankOf(card) === rankOf(pile.at(-1)),
  turned(room) { room.game.drew = false; },
  gone({ game }, player) {
    game.deck.unshift(...game.hands[player]);
    game.hands[player] = [];
  },
  move(room, player, { card, suit, draw, pass }) {
    const { game } = room;
    if (game.turn !== player) return NOT_YOURS;
    const hand = game.hands[player];
    if (draw === true) {
      if (game.drew) return "You already drew a card. Play one or pass.";
      if (!game.deck.length) game.deck = shuffle(game.pile.splice(0, game.pile.length - 1));
      if (!game.deck.length) return "There are no cards left to draw. Play one or pass.";
      hand.push(game.deck.pop());
      game.drew = true;
      game.said = { player, drew: true };
      return;
    }
    if (pass === true) {
      const empty = !game.deck.length && game.pile.length === 1;
      if (!game.drew && !empty) return "Draw a card before you pass.";
      game.passes = empty ? game.passes + 1 : 0;
      game.said = { player, passed: true };
      if (game.passes >= active(room).length) {
        // Nobody can go, so the fewest cards win.
        const fewest = Math.min(...active(room).map(index => game.hands[index].length));
        return finish(room, active(room).filter(index => game.hands[index].length === fewest));
      }
    } else {
      if (!hand.includes(card)) return "Choose one of your cards.";
      if (!eights.fits(game, card)) return "Match the suit or the number, or play an eight.";
      if (rankOf(card) === EIGHT && !whole(suit, 4)) return "Choose a suit for your eight.";
      hand.splice(hand.indexOf(card), 1);
      game.pile.push(card);
      game.suit = rankOf(card) === EIGHT ? suit : suitOf(card);
      game.passes = 0;
      game.said = { player, card };
      if (!hand.length) return finish(room, [player]);
    }
    nextTurn(room);
    eights.turned(room);
  },
  view({ game, phase }, viewer) {
    const { deck, hands, pile, suit, turn, drew, said } = game;
    const hand = [...hands[viewer] || []].sort((a, b) => a - b);
    return { turn, suit, drew, said, top: pile.at(-1), deck: deck.length, stuck: !deck.length && pile.length === 1, counts: hands.map(cards => cards.length), hand,
      fits: phase === "play" && viewer === turn ? hand.filter(card => eights.fits(game, card)) : [] };
  }
};

// Memory Race: a pair scores and gives another turn. A miss stays up until the next person turns a card.
const PAIRS = 12;
const pairs = {
  start(room) {
    const faces = shuffle(Array.from({ length: 24 }, (item, face) => face)).slice(0, PAIRS);
    room.game = { cards: shuffle([...faces, ...faces]), owner: Array(PAIRS * 2).fill(-1), up: [], turn: room.first % room.players.length };
  },
  turned({ game }) { if (game.up.length === 1) game.up = []; },
  move(room, player, { cell }) {
    const { game } = room;
    if (game.turn !== player) return NOT_YOURS;
    const up = game.up.length === 2 ? [] : game.up;
    if (!whole(cell, PAIRS * 2) || game.owner[cell] !== -1 || up.includes(cell)) return "Choose a card that’s face down.";
    game.up = [...up, cell];
    if (game.up.length < 2) return;
    const [first, second] = game.up;
    if (game.cards[first] !== game.cards[second]) return nextTurn(room);
    game.owner[first] = game.owner[second] = player;
    game.up = [];
    room.players[player].score++;
    if (!game.owner.includes(-1)) finishByScore(room);
  },
  view: ({ game }) => ({ turn: game.turn, up: game.up, owner: game.owner, cards: game.cards.map((face, cell) => game.owner[cell] !== -1 || game.up.includes(cell) ? face : -1) })
};

export default { tictactoe: lineGame(3, 3), five: lineGame(13, 5), reversi, checkers, sea, mancala, dice, eights, pairs };
