// The computer player: a time-limited alpha-beta search over the same engine the game uses.
// It doesn't know any chess theory — it counts material, likes the centre, and looks a few moves
// ahead — which keeps it honest under whatever mix of rules is switched on.

import {
  B,
  Color,
  HAND_KINDS,
  K,
  Move,
  N,
  P,
  Q,
  R,
  State,
  applyMove,
  captureSquare,
  conversions,
  fileOf,
  legalMoves,
  movingPiece,
  neighbours,
  rankOf,
} from './engine/engine';

const VALUE: Record<number, number> = { [P]: 100, [N]: 300, [B]: 320, [R]: 500, [Q]: 900 };
const WIN = 1_000_000;

/** What a piece is worth: the sum of its parts, plus a little for being several things at once. */
export function pieceValue(kinds: number): number {
  let total = 0;
  let parts = 0;
  for (const kind of HAND_KINDS) {
    if (kinds & kind) {
      total += VALUE[kind];
      parts++;
    }
  }
  return parts > 1 ? Math.round(total * 1.05) : total;
}

/** The position's score from White's point of view. */
export function evaluate(state: State): number {
  if (state.winner === 'w') return WIN;
  if (state.winner === 'b') return -WIN;
  if (state.winner === 'draw') return 0;
  let score = 0;
  const lives = state.rules.lives;
  for (let s = 0; s < 64; s++) {
    const cell = state.board[s];
    if (cell.length === 0) continue;
    const f = fileOf(s);
    const r = rankOf(s);
    for (const piece of cell) {
      if (piece.k & K) continue;
      const sign = piece.c === 'w' ? 1 : -1;
      let value = pieceValue(piece.k);
      // A piece that will come back once is worth half as much again.
      if (lives && !piece.spent) value *= 1.5;
      // Central files and ranks are worth a little; pawns are worth more the further they get.
      value += (3.5 - Math.abs(3.5 - f)) * 4 + (3.5 - Math.abs(3.5 - r)) * 4;
      if (piece.k & P) value += (piece.c === 'w' ? r : 7 - r) * 6;
      score += sign * value;
    }
    // Two pieces on one square can be lost to a single capture.
    if (cell.length > 1) score -= (cell[0].c === 'w' ? 1 : -1) * 40;
  }
  // A piece in hand is nearly as good as one on the board.
  HAND_KINDS.forEach((kind, i) => {
    score += (state.hands.w[i] - state.hands.b[i]) * VALUE[kind] * 0.85;
  });
  return score;
}

/**
 * Moves worth searching, best guesses first. With drops on there can be hundreds of placements,
 * so only the interesting ones are kept: next to either king, and the four centre squares.
 */
function searchMoves(state: State, full: boolean): Move[] {
  const moves = legalMoves(state);
  let keep = moves;
  if (!full && state.rules.drops && moves.some((m) => m.drop)) {
    const hot = new Set<number>([27, 28, 35, 36]);
    state.board.forEach((cell, s) => {
      if (cell.some((p) => p.k & K)) for (const n of neighbours(s, state.rules.wrap)) hot.add(n);
    });
    keep = moves.filter((m) => !m.drop || hot.has(m.to));
    if (keep.length === 0) keep = moves;
  }
  const score = (m: Move): number => {
    const cap = captureSquare(state, m);
    if (cap >= 0) {
      const victims = state.board[cap];
      if (victims.some((p) => p.k & K)) return 100_000;
      const gain = victims.reduce((sum, p) => sum + pieceValue(p.k), 0);
      return 1000 + gain - pieceValue(movingPiece(state, m)!.k) / 10;
    }
    if (m.promo) return 800 + VALUE[m.promo];
    if (m.drop) return 50;
    return conversions(state, m).length * 300;
  };
  return keep
    .map((m) => ({ m, s: score(m) }))
    .sort((a, b) => b.s - a.s)
    .map((x) => x.m);
}

class OutOfTime extends Error {}

/**
 * Pick a move for the side to move. Searches one ply deeper at a time until `budgetMs` runs out
 * and returns the best move from the last depth it finished.
 */
export function chooseMove(
  state: State,
  budgetMs = 700,
  maxDepth = 5,
  random: () => number = Math.random,
): Move | null {
  const root = searchMoves(state, true);
  if (root.length === 0) return null;
  if (root.length === 1) return root[0];
  const deadline = Date.now() + budgetMs;
  let nodes = 0;

  // Scores are always from White's side; whoever is to move picks the max or the min. (A plain
  // negamax would be wrong here: with frenzy the same side can move twice in a row.)
  const search = (s: State, depth: number, alpha: number, beta: number): number => {
    if ((++nodes & 255) === 0 && Date.now() > deadline) throw new OutOfTime();
    if (s.winner) return evaluate(s) + (s.winner === 'w' ? depth : s.winner === 'b' ? -depth : 0);
    if (depth <= 0) return evaluate(s);
    const moves = searchMoves(s, false);
    if (moves.length === 0) return 0;
    if (s.turn === 'w') {
      let best = -Infinity;
      for (const m of moves) {
        best = Math.max(best, search(applyMove(s, m), depth - 1, alpha, beta));
        alpha = Math.max(alpha, best);
        if (alpha >= beta) break;
      }
      return best;
    }
    let best = Infinity;
    for (const m of moves) {
      best = Math.min(best, search(applyMove(s, m), depth - 1, alpha, beta));
      beta = Math.min(beta, best);
      if (alpha >= beta) break;
    }
    return best;
  };

  const sign = state.turn === 'w' ? 1 : -1;
  let order = root;
  let bestMove = root[0];
  for (let depth = 1; depth <= maxDepth; depth++) {
    const scored: Array<{ m: Move; s: number }> = [];
    try {
      for (const m of order) {
        // A small random nudge so equal moves aren't always played in the same order.
        const value = search(applyMove(state, m), depth - 1, -Infinity, Infinity) * sign;
        scored.push({ m, s: value + random() * 4 });
      }
    } catch (e) {
      if (!(e instanceof OutOfTime)) throw e;
      break;
    }
    scored.sort((a, b) => b.s - a.s);
    order = scored.map((x) => x.m);
    bestMove = order[0];
    if (scored[0].s > WIN / 2) break; // a forced win: no need to look further
  }
  return bestMove;
}

/** Which side is ahead, for the status line: positive favours `color`. */
export function advantage(state: State, color: Color): number {
  return evaluate(state) * (color === 'w' ? 1 : -1);
}
