// The rules of the group games. The server runs them, so nobody can see a secret word or move out of turn.
// Every function takes the room's state and changes it. A returned string is shown to the player as an error.
import { answers, isWord, markGuess } from "../games-pages/words.js";
import drawWords from "./draw-words.js";
import chess from "./chess.js";
import boards from "./boards.js";
import truths from "./truths.js";
import { pick, active, finish, finishByScore, nextTurn } from "./turns.js";

export const GAMES = {
  four: { title: "Four in a Row", min: 2, max: 2, turns: true },
  dots: { title: "Dots and Boxes", min: 2, max: 4, turns: true },
  race: { title: "Word Race", min: 2, max: 8 },
  draw: { title: "Draw and Guess", min: 2, max: 8 },
  truths: { title: "Two Truths and a Lie", min: 3, max: 12 },
  chess: { title: "Chess", min: 2, max: 2, turns: true },
  checkers: { title: "Checkers", min: 2, max: 2, turns: true },
  reversi: { title: "Reversi", min: 2, max: 2, turns: true },
  tictactoe: { title: "Tic-Tac-Toe", min: 2, max: 2, turns: true },
  five: { title: "Five in a Row", min: 2, max: 2, turns: true },
  sea: { title: "Sea Battle", min: 2, max: 2, turns: true },
  mancala: { title: "Mancala", min: 2, max: 2, turns: true },
  dice: { title: "Five Dice", min: 2, max: 6, turns: true },
  eights: { title: "Crazy Eights", min: 2, max: 6, turns: true },
  pairs: { title: "Memory Race", min: 2, max: 4, turns: true }
};

// Four in a Row: 7 columns by 6 rows, with cell 0 at the top left.
const four = {
  start(room) {
    room.game = { board: Array(42).fill(-1), turn: room.first % 2, last: -1, line: [] };
  },
  move(room, player, { column }) {
    const { game } = room;
    if (game.turn !== player) return "It isn’t your turn yet.";
    if (!Number.isInteger(column) || column < 0 || column > 6) return "Choose a column.";
    let row = 5;
    while (row >= 0 && game.board[row * 7 + column] !== -1) row--;
    if (row < 0) return "That column is full.";
    game.last = row * 7 + column;
    game.board[game.last] = player;
    for (const [down, across] of [[0, 1], [1, 0], [1, 1], [1, -1]]) {
      const line = [game.last];
      for (const way of [1, -1]) {
        for (let r = row + down * way, c = column + across * way;
          r >= 0 && r < 6 && c >= 0 && c < 7 && game.board[r * 7 + c] === player; r += down * way, c += across * way) line.push(r * 7 + c);
      }
      if (line.length >= 4) {
        game.line = line;
        return finish(room, [player]);
      }
    }
    if (!game.board.includes(-1)) return finish(room, []);
    nextTurn(room);
  },
  view: room => room.game
};

// Dots and Boxes: 5 by 5 boxes. Lines 0 to 29 run across, row by row, and 30 to 59 run down.
export const boxLines = box => {
  const row = Math.floor(box / 5), column = box % 5;
  return [row * 5 + column, (row + 1) * 5 + column, 30 + row * 6 + column, 30 + row * 6 + column + 1];
};
const dots = {
  start(room) {
    room.game = { lines: Array(60).fill(-1), boxes: Array(25).fill(-1), turn: room.first % room.players.length, last: -1 };
  },
  move(room, player, { line }) {
    const { game } = room;
    if (game.turn !== player) return "It isn’t your turn yet.";
    if (!Number.isInteger(line) || line < 0 || line > 59 || game.lines[line] !== -1) return "Choose an open line.";
    game.lines[line] = player;
    game.last = line;
    let closed = false;
    game.boxes.forEach((owner, box) => {
      if (owner !== -1 || boxLines(box).some(side => game.lines[side] === -1)) return;
      game.boxes[box] = player;
      room.players[player].score++;
      closed = true;
    });
    if (!game.boxes.includes(-1)) return finishByScore(room);
    // Closing a box gives another turn.
    if (!closed) nextTurn(room);
  },
  view: room => room.game
};

// Word Race: everyone guesses the same word. Fewer guesses and finishing sooner score more.
const RACE = { rounds: 3, round: 180000, show: 9000 };
const race = {
  start(room, now) {
    room.game = { round: 0, used: [] };
    race.next(room, now);
  },
  next(room, now) {
    const { game } = room;
    game.round++;
    do game.word = pick(answers); while (game.used.includes(game.word));
    game.used.push(game.word);
    game.show = false;
    game.finished = 0;
    game.boards = room.players.map(() => ({ guesses: [], done: false, points: 0 }));
    room.until = now + RACE.round;
  },
  move(room, player, { word }, now) {
    const { game } = room;
    const board = game.boards[player];
    if (game.show || board.done) return "Wait for the next word.";
    word = typeof word === "string" ? word.toLowerCase() : "";
    if (!/^[a-z]{5}$/.test(word)) return "Enter a five-letter word.";
    if (!isWord(word)) return "“" + word.toUpperCase() + "” isn’t in the word list.";
    const marks = markGuess(word, game.word);
    board.guesses.push({ word, marks });
    if (marks === "22222") {
      board.done = true;
      board.points = 7 - board.guesses.length + Math.max(0, 3 - game.finished++);
      room.players[player].score += board.points;
    } else if (board.guesses.length === 6) board.done = true;
    race.check(room, now);
  },
  check(room, now) {
    if (!room.game.show && active(room).every(index => room.game.boards[index].done)) race.reveal(room, now);
  },
  reveal(room, now) {
    room.game.show = true;
    room.until = now + RACE.show;
  },
  timer(room, now) {
    if (!room.game.show) race.reveal(room, now);
    else if (room.game.round === RACE.rounds) finishByScore(room);
    else race.next(room, now);
  },
  left: (room, player, now) => race.check(room, now),
  // Other people's letters stay hidden until the round ends.
  view(room, viewer) {
    const { round, word, show, boards } = room.game;
    const open = show || room.phase === "done";
    return { round, rounds: RACE.rounds, show, word: open ? word : "", boards: boards.map(({ guesses, done, points }, index) =>
      ({ done, points, guesses: guesses.map(guess => open || index === viewer ? guess : { marks: guess.marks }) })) };
  }
};

// Draw and Guess: each person draws while the others guess. With two or three people, everyone draws twice.
const DRAW = { pick: 20000, draw: 80000, show: 7000, log: 40 };
const plain = text => text.toLowerCase().replace(/[^a-z0-9]/g, "");
const draw = {
  start(room, now) {
    const order = room.players.map((player, index) => (index + room.first) % room.players.length);
    room.game = { order: order.length < 4 ? [...order, ...order] : order, turn: -1, used: [], log: [] };
    draw.next(room, now);
  },
  next(room, now) {
    const { game } = room;
    do game.turn++; while (game.turn < game.order.length && room.players[game.order[game.turn]].out);
    if (game.turn >= game.order.length) return finishByScore(room);
    game.drawer = game.order[game.turn];
    game.step = "pick";
    game.word = "";
    game.solved = [];
    game.log = [];
    game.choices = [];
    while (game.choices.length < 3) {
      const word = pick(drawWords);
      if (!game.used.includes(word) && !game.choices.includes(word)) game.choices.push(word);
    }
    room.clearDrawing = true;
    room.until = now + DRAW.pick;
  },
  choose(room, word, now) {
    const { game } = room;
    game.word = word;
    game.used.push(word);
    game.step = "draw";
    room.until = now + DRAW.draw;
  },
  move(room, player, { choice, text }, now) {
    const { game } = room;
    if (player === game.drawer) {
      if (game.step !== "pick" || !game.choices.includes(choice)) return "Choose one of the words.";
      return draw.choose(room, choice, now);
    }
    text = typeof text === "string" ? text.trim().slice(0, 60) : "";
    if (game.step !== "draw" || !text) return;
    if (game.solved.includes(player)) return "You already have it.";
    if (plain(text) === plain(game.word)) {
      const points = 5 + Math.round(5 * Math.max(0, room.until - now) / DRAW.draw);
      room.players[player].score += points;
      room.players[game.drawer].score += 3;
      game.solved.push(player);
      game.log.push({ player, solved: points });
      draw.check(room, now);
    } else game.log.push({ player, text });
    game.log = game.log.slice(-DRAW.log);
  },
  // Only waits for people who are here to guess.
  check(room, now) {
    const { game } = room;
    const guessers = active(room).filter(index => index !== game.drawer && room.players[index].online);
    if (game.step === "draw" && game.solved.length && guessers.every(index => game.solved.includes(index))) draw.reveal(room, now);
  },
  reveal(room, now) {
    room.game.step = "show";
    room.until = now + DRAW.show;
  },
  timer(room, now) {
    const { game } = room;
    if (game.step === "pick") {
      // Skip someone who isn't here.
      if (room.players[game.drawer].online) draw.choose(room, game.choices[0], now);
      else draw.next(room, now);
    } else if (game.step === "draw") draw.reveal(room, now);
    else draw.next(room, now);
  },
  left(room, player, now) {
    if (player === room.game.drawer) draw.next(room, now);
    else draw.check(room, now);
  },
  view(room, viewer) {
    const { game } = room;
    const known = viewer === game.drawer || game.solved.includes(viewer) || game.step === "show" || room.phase === "done";
    return { turn: game.turn + 1, turns: game.order.length, drawer: game.drawer, step: game.step, solved: game.solved, log: game.log,
      choices: viewer === game.drawer && game.step === "pick" ? game.choices : [],
      word: known ? game.word : "", hint: game.word.replace(/[a-z0-9]/g, "_") };
  }
};

// Each game has start, move and view. Timed games add timer and left. Games with turns can add
// gone, for what someone leaving had, and turned, for a turn that starts because of it.
const rules = { four, dots, race, draw, truths, chess, ...boards };

export function start(room, now) {
  const { min } = GAMES[room.kind];
  // People who left or were removed don't come back for the next game unless they rejoin.
  room.players = room.players.filter(player => !player.out);
  if (room.players.length < min) return "You need at least " + min + " players to start.";
  room.phase = "play";
  room.winners = [];
  room.until = 0;
  for (const player of room.players) player.score = 0;
  rules[room.kind].start(room, now);
  room.first++;
}

export function move(room, player, value, now) {
  if (room.phase !== "play") return "This game isn’t running.";
  if (room.players[player]?.out) return "You left this game. You can join the next one.";
  return rules[room.kind].move(room, player, value, now);
}

export function timer(room, now) {
  if (room.phase === "play" && room.until) rules[room.kind].timer(room, now);
}

// Someone left or was removed. The game goes on while enough people are playing.
export function leave(room, player, now) {
  if (room.players[player].out) return;
  if (room.phase === "lobby") return void room.players.splice(player, 1);
  // The board refers to people by position, so they keep their place until the next game starts.
  room.players[player].out = true;
  if (room.phase !== "play") return;
  const left = active(room);
  if (left.length < GAMES[room.kind].min) return GAMES[room.kind].turns || left.length === 1 ? finish(room, left) : finishByScore(room);
  if (GAMES[room.kind].turns) {
    rules[room.kind].gone?.(room, player);
    if (room.game.turn === player) {
      nextTurn(room);
      rules[room.kind].turned?.(room);
    }
  } else rules[room.kind].left(room, player, now);
}

export const view = (room, viewer) => room.game ? rules[room.kind].view(room, viewer) : null;
export const turnOf = room => room.phase === "play" && GAMES[room.kind].turns ? room.game.turn : -1;
