// Pieces that the rules of every group game share.
export const random = max => crypto.getRandomValues(new Uint32Array(1))[0] % max;
export const pick = list => list[random(list.length)];
export function shuffle(list) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = random(i + 1);
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}
export const active = room => room.players.map((player, index) => index).filter(index => !room.players[index].out);

export function finish(room, winners) {
  room.phase = "done";
  room.until = 0;
  room.winners = winners;
  room.counted = false;
}

// The winners of games with points: whoever still playing has the most, and nobody if that's nothing.
export function finishByScore(room) {
  const left = active(room);
  const best = Math.max(0, ...left.map(index => room.players[index].score));
  finish(room, best ? left.filter(index => room.players[index].score === best) : []);
}

export function nextTurn(room) {
  const { players, game } = room;
  do game.turn = (game.turn + 1) % players.length; while (players[game.turn].out);
}
export const NOT_YOURS = "It isn’t your turn yet.";
