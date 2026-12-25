// Chess. Square 0 is a8 and 63 is h1. White's pieces are capitals.
import { finish, nextTurn, NOT_YOURS } from "./turns.js";

const STRAIGHT = [[0, 1], [0, -1], [1, 0], [-1, 0]], DIAGONAL = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
const KNIGHT = [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]];
const ROYAL = [...STRAIGHT, ...DIAGONAL];
const isWhite = piece => piece !== "" && piece === piece.toUpperCase();
const step = (square, [down, across]) => {
  const row = (square >> 3) + down, column = (square & 7) + across;
  return row < 0 || row > 7 || column < 0 || column > 7 ? -1 : row * 8 + column;
};

function attacked(board, square, byWhite) {
  const mine = (at, kinds) => at >= 0 && board[at] && isWhite(board[at]) === byWhite && kinds.includes(board[at].toLowerCase());
  if (KNIGHT.some(way => mine(step(square, way), "n")) || ROYAL.some(way => mine(step(square, way), "k"))) return true;
  // White's pawns move up the board, so they attack from the row below.
  if ([-1, 1].some(across => mine(step(square, [byWhite ? 1 : -1, across]), "p"))) return true;
  return [[STRAIGHT, "rq"], [DIAGONAL, "bq"]].some(([ways, kinds]) => ways.some(way => {
    let at = step(square, way);
    while (at >= 0 && !board[at]) at = step(at, way);
    return mine(at, kinds);
  }));
}

// Moves a piece and returns the new position.
function played({ board, castle, passing, white }, [from, to], promote = "q") {
  board = [...board];
  const piece = board[from], kind = piece.toLowerCase();
  let taken = board[to];
  board[to] = piece;
  board[from] = "";
  if (kind === "p") {
    if (to === passing) {
      const beside = to + (white ? 8 : -8);
      taken = board[beside];
      board[beside] = "";
    }
    if (to < 8 || to > 55) board[to] = white ? promote.toUpperCase() : promote;
  }
  if (kind === "k" && Math.abs(to - from) === 2) {
    const rook = to > from ? from + 3 : from - 4;
    board[(from + to) / 2] = board[rook];
    board[rook] = "";
  }
  for (const [square, right] of [[60, "KQ"], [63, "K"], [56, "Q"], [4, "kq"], [7, "k"], [0, "q"]]) {
    if (from === square || to === square) castle = castle.replace(new RegExp("[" + right + "]", "g"), "");
  }
  return { board, castle, white: !white, passing: kind === "p" && Math.abs(to - from) === 16 ? (from + to) / 2 : -1, taken, quiet: kind !== "p" && !taken };
}

const inCheck = ({ board }, white) => attacked(board, board.indexOf(white ? "K" : "k"), !white);

// Every legal move as [from, to].
export function legalMoves(position) {
  const { board, castle, passing, white } = position;
  const moves = [];
  board.forEach((piece, from) => {
    if (!piece || isWhite(piece) !== white) return;
    const kind = piece.toLowerCase();
    const open = to => to >= 0 && (!board[to] || isWhite(board[to]) !== white);
    if (kind === "p") {
      const ahead = white ? -1 : 1;
      const one = step(from, [ahead, 0]);
      if (one >= 0 && !board[one]) {
        moves.push([from, one]);
        const two = step(one, [ahead, 0]);
        if (from >> 3 === (white ? 6 : 1) && !board[two]) moves.push([from, two]);
      }
      for (const across of [-1, 1]) {
        const to = step(from, [ahead, across]);
        if (to >= 0 && (to === passing || (board[to] && isWhite(board[to]) !== white))) moves.push([from, to]);
      }
    } else if (kind === "n" || kind === "k") {
      for (const way of kind === "n" ? KNIGHT : ROYAL) if (open(step(from, way))) moves.push([from, step(from, way)]);
      if (kind === "k" && !attacked(board, from, !white)) {
        if (castle.includes(white ? "K" : "k") && !board[from + 1] && !board[from + 2] && !attacked(board, from + 1, !white)) moves.push([from, from + 2]);
        if (castle.includes(white ? "Q" : "q") && !board[from - 1] && !board[from - 2] && !board[from - 3] && !attacked(board, from - 1, !white)) moves.push([from, from - 2]);
      }
    } else for (const way of kind === "r" ? STRAIGHT : kind === "b" ? DIAGONAL : ROYAL) {
      for (let to = step(from, way); open(to); to = step(to, way)) {
        moves.push([from, to]);
        if (board[to]) break;
      }
    }
  });
  return moves.filter(move => !inCheck(played(position, move), white));
}

export function fromFen(fen) {
  const [rows, turn, castle, passing] = fen.split(" ");
  const board = [...rows.replaceAll("/", "").replace(/\d/g, count => ".".repeat(count))].map(piece => piece === "." ? "" : piece);
  return { board, white: turn === "w", castle: castle === "-" ? "" : castle, passing: passing === "-" ? -1 : (8 - passing[1]) * 8 + passing.charCodeAt(0) - 97 };
}
export const FIRST = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -";
export { played };

// Kings alone, with one knight or bishop, or with bishops that all stand on one color.
function tooFew(board) {
  const rest = board.map((piece, square) => [piece.toLowerCase(), ((square >> 3) + square) % 2]).filter(([kind]) => kind && kind !== "k");
  return rest.length < 2 && !rest.some(([kind]) => "pqr".includes(kind)) ||
    rest.every(([kind, shade]) => kind === "b" && shade === rest[0][1]);
}

// Records the position, and ends the game if it's over.
function settle(room, position) {
  const { game } = room;
  const moves = legalMoves(position);
  const check = inCheck(position, position.white);
  const key = position.board.map(piece => piece || ".").join("") + position.white + position.castle +
    (moves.some(([from, to]) => to === position.passing && position.board[from].toLowerCase() === "p") ? position.passing : "");
  if (!position.quiet) Object.assign(game, { quiet: 0, seen: {} });
  else game.quiet++;
  game.seen[key] = (game.seen[key] || 0) + 1;
  Object.assign(game, { position, moves, check });
  const draw = !moves.length ? !check && "Stalemate" : tooFew(position.board) ? "Not enough pieces left to win"
    : game.seen[key] > 2 ? "The same position came up three times" : game.quiet > 99 ? "Fifty moves each without a capture or a pawn move" : "";
  if (draw || !moves.length) {
    game.result = draw || "Checkmate";
    finish(room, draw ? [] : [position.white ? 1 - game.white : game.white]);
  }
}

export default {
  start(room) {
    const white = room.first % 2;
    room.game = { white, turn: white, last: [], lost: [], quiet: 0, seen: {}, result: "" };
    settle(room, { ...fromFen(FIRST), quiet: true });
  },
  move(room, player, { from, to, promote }) {
    const { game } = room;
    if (game.turn !== player) return NOT_YOURS;
    if (!game.moves.some(move => move[0] === from && move[1] === to)) return game.check ? "You’re in check. Choose another move." : "That piece can’t move there.";
    const position = played(game.position, [from, to], ["q", "r", "b", "n"].includes(promote) ? promote : "q");
    if (position.taken) game.lost.push(position.taken);
    delete position.taken;
    game.last = [from, to];
    nextTurn(room);
    settle(room, position);
  },
  view: ({ game, phase }, viewer) => ({ turn: game.turn, board: game.position.board, white: game.white, last: game.last, lost: game.lost, check: game.check,
    result: game.result, moves: phase === "play" && viewer === game.turn ? game.moves : [] })
};
