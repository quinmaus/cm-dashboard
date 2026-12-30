// Run with: node play/test-rules.mjs
import assert from "node:assert/strict";
import { GAMES, start, move, timer, leave, view, boxLines } from "./rules.js";
import { legalMoves, played, fromFen, FIRST } from "./chess.js";
import { FLEET, BOXES, checkersMoves } from "./boards.js";
import { answers, isWord, markGuess } from "../games-pages/words.js";

const room = (kind, count) => ({ kind, phase: "lobby", first: 0, until: 0, winners: [], removed: [],
  players: Array.from({ length: count }, (item, index) => ({ email: index + "@example.com", name: "P" + index, score: 0, online: true })) });
const play = (kind, count, now = 0) => { const value = room(kind, count); assert.equal(start(value, now), undefined); return value; };

assert.equal(markGuess("allay", "llama"), "12110");
assert.equal(markGuess("speed", "erase"), "10110");
assert.equal(new Set(answers).size, answers.length);
assert.ok(answers.every(isWord) && !isWord("zzzzz"));

for (const kind of Object.keys(GAMES)) assert.match(start(room(kind, 1), 0), new RegExp("at least " + GAMES[kind].min));
assert.match(start(room("truths", 2), 0), /at least 3/);

// Four in a Row: across, up, both diagonals, a full column, turns and a draw.
let four = play("four", 2);
const drop = columns => { let error; for (const column of columns) error = move(four, four.game.turn, { column }, 0); return error; };
assert.match(move(four, 1, { column: 0 }, 0), /turn/);
assert.match(move(four, 0, { column: 9 }, 0), /Choose/);
drop([0, 0, 1, 1, 2, 2, 3]);
assert.deepEqual([four.phase, four.winners, four.game.line.length], ["done", [0], 4]);
assert.match(move(four, 1, { column: 0 }, 0), /isn’t running/);
assert.equal(start(four, 0), undefined);
assert.equal(four.game.turn, 1, "The other player starts the next game");
drop([0, 1, 0, 1, 0, 1, 0]);
assert.deepEqual(four.winners, [1]);
four = play("four", 2); drop([0, 1, 1, 2, 2, 3, 2, 3, 3, 6, 3]);
assert.deepEqual(four.winners, [0]);
four = play("four", 2); drop([3, 2, 2, 1, 1, 0, 1, 0, 0, 6, 0]);
assert.deepEqual(four.winners, [0]);
four = play("four", 2);
assert.match(drop([0, 0, 0, 0, 0, 0, 0]), /full/);
// Rows never wrap around the edge.
four = play("four", 2); drop([4, 4, 5, 5, 6, 6, 0]);
assert.equal(four.phase, "play");
four = play("four", 2);
drop([0, 1, 0, 1, 1, 0, 0, 1, 0, 1, 1, 0, 2, 3, 2, 3, 3, 2, 2, 3, 2, 3, 3, 2, 4, 5, 4, 5, 5, 4, 4, 5, 4, 5, 5, 4, 6, 6, 6, 6, 6, 6]);
assert.deepEqual([four.phase, four.winners], ["done", []]);

// Dots and Boxes: closing a box scores and keeps the turn, and every box has four different lines.
let dots = play("dots", 3);
const sides = boxLines(12);
sides.forEach((line, index) => assert.equal(move(dots, index % 3, { line }, 0), undefined));
assert.deepEqual([dots.game.boxes[12], dots.players[0].score, dots.game.turn], [0, 1, 0]);
assert.match(move(dots, 0, { line: sides[0] }, 0), /open line/);
leave(dots, 0, 0);
assert.equal(dots.game.turn, 1);
assert.match(move(dots, 0, { line: 0 }, 0), /left this game/);
for (let line = 0; line < 60; line++) if (dots.game.lines[line] === -1) move(dots, dots.game.turn, { line }, 0);
assert.equal(dots.phase, "done");
assert.equal(dots.players.reduce((sum, { score }) => sum + score, 0), 25);
assert.ok(!dots.winners.includes(0) && dots.winners.length);

// Word Race: hidden letters, scoring, the timer and the end.
let race = play("race", 3);
const wrong = answers.filter(word => word !== race.game.word);
assert.match(move(race, 0, { word: "zzzzz" }, 0), /word list/);
move(race, 0, { word: wrong[0] }, 0);
assert.deepEqual(Object.keys(view(race, 1).boards[0].guesses[0]), ["marks"]);
assert.equal(view(race, 0).boards[0].guesses[0].word, wrong[0]);
assert.equal(view(race, 1).word, "");
move(race, 0, { word: race.game.word }, 0);
move(race, 1, { word: race.game.word.toUpperCase() }, 0);
assert.deepEqual(race.players.map(({ score }) => score), [8, 8, 0]);
for (let i = 0; i < 6; i++) move(race, 2, { word: wrong[i] }, 0);
assert.equal(race.game.show, true);
assert.equal(view(race, 2).word, race.game.word);
timer(race, 10000); timer(race, 200000); timer(race, 210000); timer(race, 400000); timer(race, 410000);
assert.deepEqual([race.phase, race.winners], ["done", [0, 1]]);
race = play("race", 2); leave(race, 1, 0);
assert.deepEqual([race.phase, race.winners], ["done", [0]]);

// Draw and Guess: only the drawer and people who have it can see the word.
let draw = play("draw", 3);
assert.equal(draw.game.order.length, 6);
assert.equal(view(draw, 1).choices.length, 0);
const [choice] = view(draw, 0).choices;
assert.match(move(draw, 0, { choice: "not offered" }, 0), /Choose/);
move(draw, 1, { text: "too soon" }, 0);
assert.equal(draw.game.log.length, 0);
move(draw, 0, { choice }, 0);
assert.equal(view(draw, 1).word, "");
assert.ok(!JSON.stringify(view(draw, 1)).includes(choice));
move(draw, 1, { text: "wrong" }, 0);
move(draw, 1, { text: " " + choice.toUpperCase() + "! " }, 0);
assert.equal(view(draw, 1).word, choice);
assert.ok(!JSON.stringify(view(draw, 2)).includes('"' + choice + '"'));
assert.deepEqual(draw.players.map(({ score }) => score), [3, 10, 0]);
move(draw, 2, { text: choice }, 79999);
assert.deepEqual([draw.game.step, draw.players[2].score], ["show", 5]);
timer(draw, 90000);
assert.equal(draw.game.drawer, 1);
draw.players[1].online = false;
timer(draw, 120000);
assert.equal(draw.game.drawer, 2, "Skips a drawer who isn’t here");
leave(draw, 2, 120000);
assert.equal(draw.game.drawer, 0);
leave(draw, 1, 120000);
assert.deepEqual([draw.phase, draw.winners], ["done", [0]]);

// Chess: the number of positions after a few moves is well known, and covers castling, passing pawns and pins.
const count = (position, depth) => {
  let sum = 0;
  for (const [from, to] of legalMoves(position)) {
    const crowned = position.board[from].toLowerCase() === "p" && (to < 8 || to > 55);
    for (const promote of crowned ? ["q", "r", "b", "n"] : ["q"]) sum += depth > 1 ? count(played(position, [from, to], promote), depth - 1) : 1;
  }
  return sum;
};
for (const [fen, depth, expected] of [[FIRST, 3, 8902], ["r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq -", 3, 97862],
  ["8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - -", 4, 43238], ["r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq -", 3, 9467],
  ["rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ -", 3, 62379]]) assert.equal(count(fromFen(fen), depth), expected, fen);
const square = name => (8 - name[1]) * 8 + name.charCodeAt(0) - 97;
const chessGame = moves => {
  const value = play("chess", 2);
  let error;
  for (const text of moves.split(" ")) error = move(value, value.game.turn, { from: square(text.slice(0, 2)), to: square(text.slice(2, 4)), promote: text[4] }, 0);
  return [value, error];
};
let [chess, error] = chessGame("f2f3 e7e5 g2g4 d8h4");
assert.deepEqual([error, chess.phase, chess.winners, chess.game.result], [undefined, "done", [1], "Checkmate"]);
[chess, error] = chessGame("e2e4 e7e5 e4e5");
assert.match(error, /can’t move there/);
assert.equal(view(chess, 1).moves.length, 0);
assert.match(move(chess, 1, { from: 0, to: 1 }, 0), /turn/);
[chess] = chessGame("g1f3 g8f6 f3g1 f6g8 g1f3 g8f6 f3g1 f6g8");
assert.deepEqual([chess.phase, chess.winners], ["done", []]);
assert.match(chess.game.result, /three times/);
[chess] = chessGame("e2e3 a7a5 d1h5 a8a6 h5a5 h7h5 h2h4 a6h6 a5c7 f7f6 c7d7 e8f7 d7b7 d8d3 b7b8 d3h7 b8c8 f7g6 c8e6");
assert.deepEqual([chess.phase, chess.winners, chess.game.result], ["done", [], "Stalemate"]);
[chess] = chessGame("a2a4 b7b5 a4b5 a7a6 b5a6 c8b7 a6b7 h7h6 b7a8n");
assert.equal(chess.game.position.board[0], "N");

// A person who moves at random reaches the end of every game with turns, without an error and with sensible scores.
const any = list => list[Math.floor(Math.random() * list.length)];
const choices = {
  chess: ({ moves, board }) => { const [from, to] = any(moves); return { from, to, promote: any(["q", "n"]) }; },
  checkers: ({ moves }) => { const [from, to] = any(moves); return { from, to }; },
  reversi: ({ moves }) => ({ cell: any(moves) }),
  tictactoe: ({ board }) => ({ cell: any(board.flatMap((owner, cell) => owner < 0 ? [cell] : [])) }),
  five: ({ board }) => ({ cell: any(board.flatMap((owner, cell) => owner < 0 ? [cell] : [])) }),
  mancala: ({ pits }, you) => ({ pit: any([0, 1, 2, 3, 4, 5].filter(pit => pits[you * 7 + pit])) }),
  sea: ({ seas }, you) => ({ cell: any(Array.from({ length: 100 }, (item, cell) => cell).filter(cell => ![...seas[1 - you].hits, ...seas[1 - you].misses].includes(cell))) }),
  dice: ({ dice, rolls, sheets }, you) => !dice.length || (rolls && Math.random() < .5) ? { roll: true, keep: dice.map(() => Math.random() < .5) } : { box: any(Object.keys(BOXES).filter(box => !(box in sheets[you]))) },
  eights: ({ fits, drew, stuck }) => fits.length ? { card: any(fits), suit: any([0, 1, 2, 3]) } : drew || stuck ? { pass: true } : { draw: true },
  pairs: ({ cards, owner }) => ({ cell: any(owner.flatMap((player, cell) => player < 0 && cards[cell] < 0 ? [cell] : [])) })
};
for (const [kind, choose] of Object.entries(choices)) for (let round = 0; round < (kind === "chess" ? 12 : 60); round++) {
  const { min, max } = GAMES[kind];
  const value = play(kind, min + round % (max - min + 1));
  if (kind === "sea") for (const player of [0, 1]) assert.equal(move(value, player, { ready: true }, 0), undefined);
  let steps = 0;
  while (value.phase === "play") {
    assert.ok(++steps < 5000, kind + " never ends");
    const { turn } = value.game;
    assert.ok(!value.players[turn].out, kind + " gave a turn to someone who left");
    assert.equal(move(value, turn, choose(view(value, turn), turn), 0), undefined, kind);
    if (value.phase === "play" && value.players.length > 2 && Math.random() < .01) leave(value, Math.floor(Math.random() * value.players.length), 0);
    if (kind === "eights") assert.equal(value.game.deck.length + value.game.pile.length + value.game.hands.flat().length, 52);
    if (kind === "mancala") assert.equal(value.game.pits.reduce((sum, stones) => sum + stones, 0), 48);
  }
  assert.ok(value.winners.every(index => !value.players[index].out));
  if (kind === "reversi") assert.equal(value.players[0].score + value.players[1].score, value.game.board.filter(owner => owner >= 0).length);
  if (kind === "pairs" && !value.players.some(({ out }) => out)) assert.equal(value.players.reduce((sum, { score }) => sum + score, 0), 12);
}

// Tic-Tac-Toe and Five in a Row never count a line around the edge.
const line = (kind, cells) => { const value = play(kind, 2); for (const cell of cells) move(value, value.game.turn, { cell }, 0); return value; };
assert.deepEqual(line("tictactoe", [0, 3, 1, 4, 2]).winners, [0]);
assert.deepEqual(line("tictactoe", [0, 1, 2, 4, 3, 5, 7, 6, 8]).winners, []);
assert.equal(line("five", [11, 40, 12, 60, 13, 80, 14, 100, 15]).phase, "play");
assert.equal(line("five", [0, 40, 14, 60, 28, 80, 42, 100, 56]).phase, "done");

// Checkers: captures must be taken, chains keep the turn, and becoming a king ends it.
const checkers = play("checkers", 2);
const position = (pieces, turn = 0) => {
  Object.assign(checkers, { phase: "play", winners: [] });
  Object.assign(checkers.game, { board: Array(64).fill(""), turn, low: 0, chain: -1, quiet: 0 });
  for (const [cell, piece] of Object.entries(pieces)) checkers.game.board[cell] = piece;
  checkers.game.moves = checkersMoves(checkers.game);
};
assert.equal(play("checkers", 2).game.moves.length, 7);
position({ 44: "a", 35: "b", 17: "b", 1: "b", 62: "a" });
assert.deepEqual(checkers.game.moves, [[44, 26]]);
assert.match(move(checkers, 0, { from: 62, to: 55 }, 0), /have to take/);
move(checkers, 0, { from: 44, to: 26 }, 0);
assert.deepEqual([checkers.game.turn, checkers.game.chain, checkers.game.moves], [0, 26, [[26, 8]]]);
move(checkers, 0, { from: 26, to: 8 }, 0);
assert.equal(checkers.game.turn, 1);
position({ 10: "a", 40: "b" });
move(checkers, 0, { from: 10, to: 1 }, 0);
assert.deepEqual([checkers.game.board[1], checkers.game.turn], ["A", 1]);

// Sea Battle: ships never touch the same square twice, and stay hidden until they sink.
const sea = play("sea", 2);
for (const fleet of sea.game.fleets) {
  assert.deepEqual(fleet.map(ship => ship.length), FLEET);
  assert.equal(new Set(fleet.flat()).size, 17);
  assert.ok(fleet.every(ship => new Set(ship.map(cell => cell % 10)).size === 1 || new Set(ship.map(cell => Math.floor(cell / 10))).size === 1));
}
assert.match(move(sea, 0, { cell: 5 }, 0), /Place your ships/);
move(sea, 0, { ready: true }, 0);
assert.equal(sea.game.turn, -1);
move(sea, 1, { ready: true }, 0);
assert.deepEqual(view(sea, 0).seas[1].ships, [null, null, null, null, null]);
assert.deepEqual(view(sea, -1).seas[0].ships, [null, null, null, null, null]);
const [small] = sea.game.fleets[1].slice(-1);
for (const cell of small) assert.equal(move(sea, 0, { cell }, 0), undefined);
assert.deepEqual([sea.game.turn, view(sea, 0).seas[1].ships[4], sea.players[0].score], [0, small, 1]);

// Mancala: an extra turn, and taking the stones across.
const mancala = play("mancala", 2);
move(mancala, 0, { pit: 2 }, 0);
assert.deepEqual([mancala.game.turn, mancala.game.again], [0, true]);
mancala.game.pits = [1, 0, 0, 0, 0, 0, 10, 4, 4, 4, 4, 7, 4, 10];
move(mancala, 0, { pit: 0 }, 0);
assert.deepEqual([mancala.phase, mancala.game.pits[6], mancala.game.pits[13], mancala.winners], ["done", 18, 30, [1]]);

// Five Dice: the boxes.
const worth = dice => Object.entries(BOXES).map(([name, score]) => score(dice));
assert.deepEqual(worth([2, 3, 4, 5, 6]), [0, 2, 3, 4, 5, 6, 0, 0, 0, 30, 40, 0, 20]);
assert.deepEqual(worth([3, 3, 3, 5, 5]), [0, 0, 9, 0, 10, 0, 19, 0, 25, 0, 0, 0, 19]);
assert.deepEqual(worth([6, 6, 6, 6, 6]), [0, 0, 0, 0, 0, 30, 30, 30, 0, 0, 0, 50, 30]);
assert.deepEqual(worth([1, 2, 3, 4, 1]).slice(9, 11), [30, 0]);
const dice = play("dice", 2);
assert.match(move(dice, 0, { box: "any" }, 0), /Roll/);
for (let i = 0; i < 3; i++) move(dice, 0, { roll: true, keep: [true, true, true, true, true] }, 0);
assert.match(move(dice, 0, { roll: true }, 0), /No rolls/);

// Crazy Eights and Memory Race never show what's hidden.
const eights = play("eights", 3);
assert.ok(!("hands" in view(eights, 0)) && view(eights, 0).hand.length === 5 && !view(eights, -1).hand.length);
assert.ok(view(play("pairs", 2), 0).cards.every(face => face === -1));
// Two Truths and a Lie: hidden until everyone has chosen, then a point for finding the lie or fooling someone.
const liars = room("truths", 4);
for (const player of liars.players) player.online = true;
start(liars, 0);
const sheet = name => ({ truths: [name + " one", name + " two"], lie: name + "  lie " });
assert.match(move(liars, 0, { truths: ["a", ""], lie: "b" }, 0), /all three/);
assert.match(move(liars, 0, { truths: ["Same", "same"], lie: "b" }, 0), /different/);
assert.match(move(liars, 0, { lie: "b" }, 0), /two truths/);
for (const index of [0, 1, 2]) move(liars, index, sheet("p" + index), 0);
assert.equal(liars.game.step, "write");
assert.ok(!JSON.stringify(view(liars, 3)).includes("p0"), "Someone's writing is showing early");
// The last person has lost their connection, so the time runs out without them.
liars.players[3].online = false;
move(liars, 2, sheet("p2"), 0);
assert.deepEqual([liars.game.step, liars.until], ["write", 30000]);
timer(liars, 1000);
assert.deepEqual([liars.game.step, liars.game.order.length, liars.game.order.includes(3)], ["guess", 3, false]);
for (let turn = 0; turn < 3; turn++) {
  const { author } = liars.game;
  const { items, lie } = liars.game.sheets[author];
  assert.equal(items[lie], "p" + author + " lie");
  const [right, wrong] = [0, 1, 2].filter(index => index !== author);
  assert.deepEqual([view(liars, right).lie, view(liars, -1).lie, view(liars, author).lie], [-1, -1, lie]);
  assert.match(move(liars, author, { vote: 0 }, 0), /your lie/);
  assert.match(move(liars, right, { vote: 3 }, 0), /Choose/);
  const before = liars.players.map(({ score }) => score);
  move(liars, right, { vote: lie }, 0);
  assert.match(move(liars, right, { vote: 0 }, 0), /already/);
  assert.deepEqual(view(liars, author).votes, {}, "A choice is showing early");
  move(liars, wrong, { vote: (lie + 1) % 3 }, 0);
  assert.equal(liars.game.step, "show");
  assert.deepEqual([right, author, wrong].map(index => liars.players[index].score - before[index]), [1, 1, 0]);
  assert.equal(view(liars, right).lie, lie);
  timer(liars, 0);
}
assert.deepEqual([liars.phase, view(liars, 0).all.length], ["done", 3]);
// Nobody writes anything, and a writer who leaves is skipped.
const quiet = play("truths", 3);
timer(quiet, 0);
assert.deepEqual([quiet.phase, quiet.winners], ["done", []]);
const five = room("truths", 5);
for (const player of five.players) player.online = true;
start(five, 0);
for (const index of [0, 1, 2, 3, 4]) move(five, index, sheet("r" + index), 0);
const gone = five.game.author;
leave(five, gone, 0);
assert.ok(five.phase === "play" && five.game.author !== gone && five.game.step === "guess");
console.log("Passed: the rules, scores, chess positions, hidden words, timers and leaving in every group game.");
