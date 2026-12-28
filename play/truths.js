// Two Truths and a Lie. Everyone writes two true things and a lie, then the room looks for each person's lie.
import { shuffle, active, finish, finishByScore } from "./turns.js";

export const TRUTHS = { write: 300000, away: 30000, guess: 60000, show: 12000, length: 140 };
const clean = text => typeof text === "string" ? text.replace(/[\p{C}\s]+/gu, " ").trim().slice(0, TRUTHS.length) : "";
// The people a step waits for. Someone who has lost their connection doesn't hold up the rest.
const here = room => active(room).filter(index => room.players[index].online);

const truths = {
  start(room, now) {
    // sheets go by position: { items, lie }, with the three already mixed.
    room.game = { step: "write", sheets: room.players.map(() => null), order: [], turn: -1, author: -1, votes: {} };
    room.until = now + TRUTHS.write;
  },
  move(room, player, { truths: facts, lie, vote }, now) {
    const { game } = room;
    if (game.step === "write") {
      if (!Array.isArray(facts) || facts.length !== 2) return "Write two truths and a lie.";
      const items = [...facts, lie].map(clean);
      if (!items.every(Boolean)) return "Fill in all three.";
      if (new Set(items.map(item => item.toLowerCase())).size < 3) return "Write three different things.";
      const order = shuffle([0, 1, 2]);
      game.sheets[player] = { items: order.map(from => items[from]), lie: order.indexOf(2) };
      return truths.check(room, now);
    }
    if (game.step !== "guess") return "Wait for the next person.";
    if (player === game.author) return "The others are looking for your lie.";
    if (![0, 1, 2].includes(vote)) return "Choose one of the three.";
    if (player in game.votes) return "You already chose.";
    game.votes[player] = vote;
    truths.check(room, now);
  },
  check(room, now) {
    const { game } = room;
    const waiting = here(room);
    if (game.step === "write") {
      if (!game.sheets.some(Boolean) || !waiting.every(index => game.sheets[index])) return;
      // A phone that went to sleep gets a little longer.
      if (active(room).some(index => !game.sheets[index])) room.until = Math.min(room.until, now + TRUTHS.away);
      else truths.begin(room, now);
    } else if (game.step === "guess" && Object.keys(game.votes).length && waiting.every(index => index === game.author || index in game.votes)) truths.reveal(room, now);
  },
  begin(room, now) {
    const { game } = room;
    game.order = shuffle(active(room).filter(index => game.sheets[index]));
    truths.next(room, now);
  },
  next(room, now) {
    const { game } = room;
    do game.turn++; while (game.turn < game.order.length && room.players[game.order[game.turn]].out);
    if (game.turn >= game.order.length) return finishByScore(room);
    Object.assign(game, { step: "guess", author: game.order[game.turn], votes: {} });
    room.until = now + TRUTHS.guess;
  },
  // One point for finding the lie, and one to its writer for each person who missed it.
  reveal(room, now) {
    const { game } = room;
    const { lie } = game.sheets[game.author];
    for (const [player, vote] of Object.entries(game.votes)) room.players[vote === lie ? player : game.author].score++;
    game.step = "show";
    room.until = now + TRUTHS.show;
  },
  timer(room, now) {
    const { game } = room;
    if (game.step === "guess") truths.reveal(room, now);
    else if (game.step === "show") truths.next(room, now);
    // Whoever hasn't written anything can still guess.
    else if (game.sheets.some((sheet, index) => sheet && !room.players[index].out)) truths.begin(room, now);
    else finish(room, []);
  },
  left(room, player, now) {
    if (room.game.step === "guess" && player === room.game.author) truths.next(room, now);
    else truths.check(room, now);
  },
  // Nobody else learns which one is the lie, or what people chose, until everyone has.
  view(room, viewer) {
    const { step, sheets, order, turn, author, votes } = room.game;
    const done = room.phase === "done";
    const shown = step === "show" || done;
    return { step, turn: Math.min(turn + 1, order.length), turns: order.length, author, ready: sheets.map(Boolean), mine: sheets[viewer] || null,
      items: author >= 0 ? sheets[author].items : [], lie: author >= 0 && (shown || viewer === author) ? sheets[author].lie : -1,
      voted: Object.keys(votes).map(Number), votes: shown ? votes : viewer in votes ? { [viewer]: votes[viewer] } : {},
      all: done ? order.map(index => ({ player: index, ...sheets[index] })) : [] };
  }
};
export default truths;
