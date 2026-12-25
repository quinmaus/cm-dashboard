// Run with: node play/test-rules.mjs
import assert from "node:assert/strict";
import { GAMES, start, move, timer, leave, view, boxLines } from "./rules.js";
import { answers, isWord, markGuess } from "../games-pages/words.js";

const room = (kind, count) => ({ kind, phase: "lobby", first: 0, until: 0, winners: [], removed: [],
  players: Array.from({ length: count }, (item, index) => ({ email: index + "@example.com", name: "P" + index, score: 0, online: true })) });
const play = (kind, count, now = 0) => { const value = room(kind, count); assert.equal(start(value, now), undefined); return value; };

assert.equal(markGuess("allay", "llama"), "12110");
assert.equal(markGuess("speed", "erase"), "10110");
assert.equal(new Set(answers).size, answers.length);
assert.ok(answers.every(isWord) && !isWord("zzzzz"));

for (const kind of Object.keys(GAMES)) assert.match(start(room(kind, 1), 0), /at least 2/);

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
console.log("Passed: the rules, scores, hidden words, timers and leaving in every group game.");
