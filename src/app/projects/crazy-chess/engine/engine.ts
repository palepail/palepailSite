// Crazy Chess rules engine: chess with a set of optional rule changes.
// Pure TypeScript — no Angular, no browser — so the game, the computer player, the online replay
// and the tests all run the same code.
//
// The game is won by capturing the king. There is no check or checkmate: with merged pieces,
// drops and explosions "is this king safe" stops being a useful question, so a king that can be
// taken simply gets taken. (The screen still warns when a king is under attack.)

export type Color = 'w' | 'b';

// A piece's kinds are a bit set, so a merged piece is just several bits.
export const P = 1;
export const N = 2;
export const B = 4;
export const R = 8;
export const Q = 16;
export const K = 32;
export const KINDS = [P, N, B, R, Q, K] as const;
export const KIND_LETTER: Record<number, string> = { 1: 'P', 2: 'N', 4: 'B', 8: 'R', 16: 'Q', 32: 'K' };
const LETTER_KIND: Record<string, number> = { P, N, B, R, Q, K };
/** Kinds that can be held in hand and dropped, in hand-array order. */
export const HAND_KINDS = [P, N, B, R, Q] as const;

export interface Piece {
  c: Color;
  /** Bit set of kinds. */
  k: number;
  /** Has moved (matters for castling). */
  m?: boolean;
}

export interface Rules {
  /** A few squares in the middle that nothing can land on or slide through. */
  blocked: boolean;
  /** You can't move a piece you moved on your previous turn. */
  noRepeat: boolean;
  /** Moving onto your own piece combines the two; the result moves like both. */
  merge: boolean;
  /** Captured pieces go to your hand, and a turn can be spent placing one. */
  drops: boolean;
  /** The left and right edges of the board are joined. */
  wrap: boolean;
  /** A capture explodes: the capturing piece and everything next to it but pawns is removed. */
  atomic: boolean;
  /** Every fourth turn of yours, you move twice. */
  frenzy: boolean;
  /** Any piece reaching the far rank moves up: knight or bishop to rook, rook to queen. */
  upgrade: boolean;
}

export const RULE_KEYS: (keyof Rules)[] = [
  'blocked',
  'noRepeat',
  'merge',
  'drops',
  'wrap',
  'atomic',
  'frenzy',
  'upgrade',
];

export const NO_RULES: Rules = {
  blocked: false,
  noRepeat: false,
  merge: false,
  drops: false,
  wrap: false,
  atomic: false,
  frenzy: false,
  upgrade: false,
};

export interface State {
  rules: Rules;
  /** 64 squares, a1 = 0, h1 = 7, a8 = 56. */
  board: (Piece | null)[];
  blocked: boolean[];
  turn: Color;
  /** Moves the side to move still has this turn (2 at the start of a frenzy turn). */
  movesLeft: number;
  /** How many turns each side has started. */
  turnNo: { w: number; b: number };
  /** Pieces in hand, counted per HAND_KINDS. */
  hands: { w: number[]; b: number[] };
  /** En passant target square, or -1. */
  ep: number;
  /** Squares of the pieces each side moved on its previous turn (for the no-repeat rule). */
  prev: { w: number[]; b: number[] };
  /** Squares of the pieces moved so far this turn. */
  cur: number[];
  /** Moves since the last capture, pawn move, drop or merge. */
  quiet: number;
  ply: number;
  winner: Color | 'draw' | null;
}

export interface Move {
  /** Origin square, or -1 for a drop. */
  from: number;
  to: number;
  /** Kind a pawn part becomes on the far rank. */
  promo?: number;
  /** Kind placed from hand. */
  drop?: number;
}

export const other = (c: Color): Color => (c === 'w' ? 'b' : 'w');
export const fileOf = (sq: number) => sq & 7;
export const rankOf = (sq: number) => sq >> 3;
export const sq = (file: number, rank: number) => rank * 8 + file;
const lastRank = (c: Color) => (c === 'w' ? 7 : 0);
const pawnDir = (c: Color) => (c === 'w' ? 1 : -1);
const pawnStartRank = (c: Color) => (c === 'w' ? 1 : 6);

/** mulberry32 — the same sequence on every machine, so an online game's board matches. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The blocked squares for a seed: one or two files, on both middle ranks, so it's even. */
export function blockedSquares(seed: number): number[] {
  const random = rng(seed);
  const first = Math.floor(random() * 8);
  const files = [first];
  if (random() < 0.6) {
    const second = (first + 2 + Math.floor(random() * 5)) % 8;
    files.push(second);
  }
  return files.flatMap((f) => [sq(f, 3), sq(f, 4)]).sort((a, b) => a - b);
}

export function initialState(rules: Rules, seed = 0): State {
  const board: (Piece | null)[] = new Array(64).fill(null);
  const back = [R, N, B, Q, K, B, N, R];
  for (let f = 0; f < 8; f++) {
    board[sq(f, 0)] = { c: 'w', k: back[f] };
    board[sq(f, 1)] = { c: 'w', k: P };
    board[sq(f, 6)] = { c: 'b', k: P };
    board[sq(f, 7)] = { c: 'b', k: back[f] };
  }
  const blocked: boolean[] = new Array(64).fill(false);
  if (rules.blocked) for (const s of blockedSquares(seed)) blocked[s] = true;
  return {
    rules: { ...rules },
    board,
    blocked,
    turn: 'w',
    movesLeft: 1,
    turnNo: { w: 1, b: 0 },
    hands: { w: [0, 0, 0, 0, 0], b: [0, 0, 0, 0, 0] },
    ep: -1,
    prev: { w: [], b: [] },
    cur: [],
    quiet: 0,
    ply: 0,
    winner: null,
  };
}

// ── Geometry ───────────────────────────────────────────────────────────────────────────────────

/** The square `df` files and `dr` ranks away, or -1 if that is off the board. */
function step(from: number, df: number, dr: number, wrap: boolean): number {
  const r = rankOf(from) + dr;
  if (r < 0 || r > 7) return -1;
  let f = fileOf(from) + df;
  if (f < 0 || f > 7) {
    if (!wrap) return -1;
    f = (f + 8) & 7;
  }
  return sq(f, r);
}

const KING_STEPS: ReadonlyArray<[number, number]> = [
  [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1],
];
const KNIGHT_STEPS: ReadonlyArray<[number, number]> = [
  [1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2],
];
const ROOK_DIRS: ReadonlyArray<[number, number]> = [[1, 0], [0, 1], [-1, 0], [0, -1]];
const BISHOP_DIRS: ReadonlyArray<[number, number]> = [[1, 1], [-1, 1], [-1, -1], [1, -1]];

/** The squares touching `s` (across the edge too, when the board wraps). */
export function neighbours(s: number, wrap: boolean): number[] {
  const out: number[] = [];
  for (const [df, dr] of KING_STEPS) {
    const t = step(s, df, dr, wrap);
    if (t >= 0 && !out.includes(t)) out.push(t);
  }
  return out;
}

// ── Moves ──────────────────────────────────────────────────────────────────────────────────────

/** A queen already moves like a rook and a bishop, so those add nothing to a piece that has one. */
const reach = (kinds: number) => (kinds & Q ? kinds & ~(R | B) : kinds);

/**
 * Can `mover` be combined onto its own `target`? Kings never merge, and the result must be able
 * to do something neither piece could alone (so no queen swallowing a bishop).
 */
function canMerge(rules: Rules, mover: Piece, target: Piece): boolean {
  if (!rules.merge || (mover.k | target.k) & K) return false;
  const union = reach(mover.k | target.k);
  return union !== reach(mover.k) && union !== reach(target.k);
}

/**
 * Every square the piece on `from` could move to, ignoring whose turn it is and the no-repeat
 * rule. A merged piece gets the moves of all its kinds.
 */
function destinations(state: State, from: number): number[] {
  const piece = state.board[from]!;
  const { board, blocked, rules } = state;
  const wrap = rules.wrap;
  const out: number[] = [];
  const add = (to: number) => {
    if (!out.includes(to)) out.push(to);
  };
  /** A normal (non-pawn) arrival: empty, an enemy to capture, or a friend to merge with. */
  const land = (to: number) => {
    if (to < 0 || blocked[to]) return;
    const target = board[to];
    if (!target || target.c !== piece.c || canMerge(rules, piece, target)) add(to);
  };
  const slide = (dirs: ReadonlyArray<[number, number]>) => {
    for (const [df, dr] of dirs) {
      let at = from;
      for (;;) {
        at = step(at, df, dr, wrap);
        // Off the board, a blocked square, or all the way round a wrapped rank to where we began.
        if (at < 0 || blocked[at] || at === from) break;
        const target = board[at];
        if (!target) {
          add(at);
          continue;
        }
        if (target.c !== piece.c || canMerge(rules, piece, target)) add(at);
        break;
      }
    }
  };

  if (piece.k & K) for (const [df, dr] of KING_STEPS) land(step(from, df, dr, wrap));
  if (piece.k & N) for (const [df, dr] of KNIGHT_STEPS) land(step(from, df, dr, wrap));
  if (piece.k & (R | Q)) slide(ROOK_DIRS);
  if (piece.k & (B | Q)) slide(BISHOP_DIRS);

  if (piece.k & P) {
    const dir = pawnDir(piece.c);
    const one = step(from, 0, dir, false);
    if (one >= 0 && !blocked[one]) {
      const ahead = board[one];
      if (!ahead) {
        add(one);
        const two = step(one, 0, dir, false);
        if (rankOf(from) === pawnStartRank(piece.c) && two >= 0 && !blocked[two] && !board[two]) {
          add(two);
        }
      } else if (ahead.c === piece.c && canMerge(rules, piece, ahead)) {
        add(one);
      }
    }
    for (const df of [-1, 1]) {
      const to = step(from, df, dir, wrap);
      if (to < 0 || blocked[to]) continue;
      const target = board[to];
      if ((target && target.c !== piece.c) || (!target && epVictim(state, piece, to) >= 0)) add(to);
    }
  }

  // Castling: an unmoved lone king and an unmoved rook with nothing between them. (There is no
  // "through check" restriction, because there is no check.)
  if (piece.k === K && !piece.m) {
    const rank = piece.c === 'w' ? 0 : 7;
    if (from === sq(4, rank)) {
      const castle = (rookFile: number, between: number[], kingTo: number) => {
        const rook = board[sq(rookFile, rank)];
        if (!rook || rook.c !== piece.c || !(rook.k & R) || rook.m) return;
        if (between.some((f) => board[sq(f, rank)] || blocked[sq(f, rank)])) return;
        add(sq(kingTo, rank));
      };
      castle(7, [5, 6], 6);
      castle(0, [1, 2, 3], 2);
    }
  }
  return out;
}

/**
 * The square of the pawn `piece` would take en passant by stepping to `to`, or -1. The pawn must
 * be an enemy one: in a frenzy turn the en passant square may have been made by your own move.
 */
function epVictim(state: State, piece: Piece, to: number): number {
  if (to !== state.ep) return -1;
  const victimSq = to - 8 * pawnDir(piece.c);
  const victim = state.board[victimSq];
  return victim && victim.c !== piece.c && victim.k === P ? victimSq : -1;
}

/** Is this move a castle? (A lone king never otherwise moves two files along its home rank.) */
function isCastle(piece: Piece, from: number, to: number): boolean {
  const rank = piece.c === 'w' ? 0 : 7;
  return (
    piece.k === K &&
    !piece.m &&
    from === sq(4, rank) &&
    (to === sq(6, rank) || to === sq(2, rank))
  );
}

/** The square of the piece this move captures, or -1. */
export function captureSquare(state: State, move: Move): number {
  if (move.drop) return -1;
  const piece = state.board[move.from];
  if (!piece) return -1;
  const target = state.board[move.to];
  if (target) return target.c !== piece.c ? move.to : -1;
  // Only a diagonal pawn step onto the en passant square captures.
  if (
    piece.k & P &&
    fileOf(move.to) !== fileOf(move.from) &&
    rankOf(move.to) - rankOf(move.from) === pawnDir(piece.c)
  ) {
    return epVictim(state, piece, move.to);
  }
  return -1;
}

/** Squares emptied by an explosion at `at` (not counting the capturing piece itself). */
function blastSquares(state: State, at: number): number[] {
  return neighbours(at, state.rules.wrap).filter((s) => {
    const p = state.board[s];
    return p && p.k !== P; // lone pawns survive, as in atomic chess
  });
}

/** Moves for the side to move, before the no-repeat rule is applied. */
function candidateMoves(state: State): Move[] {
  const c = state.turn;
  const moves: Move[] = [];
  const far = lastRank(c);
  const atomic = state.rules.atomic;
  let ownKing = -1;
  if (atomic) ownKing = state.board.findIndex((p) => p && p.c === c && p.k & K);

  for (let from = 0; from < 64; from++) {
    const piece = state.board[from];
    if (!piece || piece.c !== c) continue;
    for (const to of destinations(state, from)) {
      const move: Move = { from, to };
      if (atomic && captureSquare(state, move) >= 0) {
        // You may not blow up your own king: it can't capture, and nothing may capture beside it.
        if (from === ownKing || neighbours(to, state.rules.wrap).includes(ownKing)) continue;
      }
      const target = state.board[to];
      const kinds = target && target.c === c ? piece.k | target.k : piece.k;
      if (kinds & P && rankOf(to) === far && rankOf(from) !== far) {
        for (const promo of [Q, R, B, N]) moves.push({ from, to, promo });
      } else {
        moves.push(move);
      }
    }
  }

  if (state.rules.drops) {
    const hand = state.hands[c];
    HAND_KINDS.forEach((kind, i) => {
      if (hand[i] <= 0) return;
      for (let to = 0; to < 64; to++) {
        if (state.board[to] || state.blocked[to]) continue;
        if (kind === P && rankOf(to) === far) continue; // a pawn there could never move
        moves.push({ from: -1, to, drop: kind });
      }
    });
  }
  return moves;
}

/** Every legal move for the side to move. Empty when the game is over. */
export function legalMoves(state: State): Move[] {
  if (state.winner) return [];
  const moves = candidateMoves(state);
  if (!state.rules.noRepeat) return moves;
  const tired = state.prev[state.turn];
  if (tired.length === 0) return moves;
  const rested = moves.filter((m) => m.from < 0 || !tired.includes(m.from));
  // If resting those pieces would leave nothing to play, the rule is waived for this move.
  return rested.length > 0 ? rested : moves;
}

/** Is `color`'s king capturable right now (if it were the other side's move)? */
export function kingAttacked(state: State, color: Color): boolean {
  const king = state.board.findIndex((p) => p && p.c === color && p.k & K);
  if (king < 0) return false;
  const asEnemy: State = { ...state, turn: other(color), winner: null, ep: -1 };
  for (const move of candidateMoves(asEnemy)) {
    const cap = captureSquare(asEnemy, move);
    if (cap < 0) continue;
    if (cap === king) return true;
    if (state.rules.atomic && neighbours(move.to, state.rules.wrap).includes(king)) return true;
  }
  return false;
}

// ── Playing a move ─────────────────────────────────────────────────────────────────────────────

function handIndex(kind: number): number {
  return HAND_KINDS.indexOf(kind as (typeof HAND_KINDS)[number]);
}

/** One rank-up for every kind in a piece: knight or bishop to rook, rook to queen. */
function upgraded(kinds: number): number {
  let out = kinds;
  if (kinds & (N | B)) out = (out & ~(N | B)) | R;
  if (kinds & R) out = (kinds & (N | B) ? out : out & ~R) | Q;
  return out;
}

/**
 * Play a move and return the new position. The move is assumed legal (use `legalMoves`); the
 * input state is not changed.
 */
export function applyMove(state: State, move: Move): State {
  const c = state.turn;
  const board = state.board.slice();
  const hands = { w: state.hands.w.slice(), b: state.hands.b.slice() };
  const prev = { w: state.prev.w.slice(), b: state.prev.b.slice() };
  let cur = state.cur.slice();
  let ep = -1;
  let quiet = state.quiet + 1;

  /** A piece left the board: forget it in the no-repeat lists. */
  const vanish = (s: number) => {
    board[s] = null;
    prev.w = prev.w.filter((x) => x !== s);
    prev.b = prev.b.filter((x) => x !== s);
    cur = cur.filter((x) => x !== s);
  };

  let landed = true; // false if the moving piece was destroyed by its own capture
  const to = move.to;

  if (move.drop) {
    board[to] = { c, k: move.drop, m: true };
    hands[c][handIndex(move.drop)]--;
    quiet = 0;
  } else {
    const from = move.from;
    const piece = board[from]!;
    const target = board[to];
    const captured = captureSquare(state, move);
    let kinds = piece.k;

    if (isCastle(piece, from, to)) {
      const rank = rankOf(from);
      const [rookFrom, rookTo] = to === sq(6, rank) ? [sq(7, rank), sq(5, rank)] : [sq(0, rank), sq(3, rank)];
      board[rookTo] = { ...board[rookFrom]!, m: true };
      board[rookFrom] = null;
    }

    if (captured >= 0) {
      const victim = board[captured]!;
      if (state.rules.drops) {
        // A merged piece comes apart: each kind goes to hand separately. Kings are never held.
        for (const kind of HAND_KINDS) if (victim.k & kind) hands[c][handIndex(kind)]++;
      }
      vanish(captured);
      quiet = 0;
    } else if (target) {
      kinds |= target.k; // merge
      vanish(to);
      quiet = 0;
    }
    if (piece.k & P) quiet = 0;

    // A lone pawn's double step can be taken en passant on the very next move.
    if (piece.k === P && Math.abs(rankOf(to) - rankOf(from)) === 2 && fileOf(to) === fileOf(from)) {
      ep = (from + to) >> 1;
    }

    // Arriving on the far rank: the pawn part promotes, and with the upgrade rule the rest of
    // the piece moves up a step too.
    if (rankOf(to) === lastRank(c) && rankOf(from) !== lastRank(c)) {
      const before = kinds;
      if (state.rules.upgrade) kinds = upgraded(before & ~P) | (before & P);
      if (kinds & P) kinds = (kinds & ~P) | (move.promo ?? Q);
    }

    board[from] = null;
    prev[c] = prev[c].filter((x) => x !== from);
    cur = cur.filter((x) => x !== from);
    board[to] = { c, k: kinds, m: true };

    if (captured >= 0 && state.rules.atomic) {
      for (const s of blastSquares({ ...state, board }, to)) vanish(s);
      vanish(to);
      landed = false;
    }
  }

  if (landed && !move.drop) cur.push(to);

  // Who still has a king?
  let whiteKing = false;
  let blackKing = false;
  for (const p of board) {
    if (p && p.k & K) {
      if (p.c === 'w') whiteKing = true;
      else blackKing = true;
    }
  }
  let winner: State['winner'] = null;
  if (!whiteKing && !blackKing) winner = 'draw';
  else if (!whiteKing) winner = 'b';
  else if (!blackKing) winner = 'w';
  else if (quiet >= 100 || state.ply + 1 >= 600) winner = 'draw';

  const next: State = {
    rules: state.rules,
    board,
    blocked: state.blocked,
    turn: c,
    movesLeft: state.movesLeft - 1,
    turnNo: state.turnNo,
    hands,
    ep,
    prev,
    cur,
    quiet,
    ply: state.ply + 1,
    winner,
  };

  if (next.movesLeft <= 0 && !winner) passTurn(next);
  return next;
}

/** Hand the move to the other side (mutates a state that `applyMove` has just built). */
function passTurn(state: State): void {
  const c = state.turn;
  const enemy = other(c);
  state.prev = { ...state.prev, [c]: state.cur } as State['prev'];
  state.cur = [];
  state.turn = enemy;
  state.turnNo = { ...state.turnNo, [enemy]: state.turnNo[enemy] + 1 } as State['turnNo'];
  state.movesLeft = state.rules.frenzy && state.turnNo[enemy] % 4 === 0 ? 2 : 1;
}

/**
 * Play a move in a real game (as opposed to inside a search): like `applyMove`, and it also
 * settles the rare positions where the side to move has nothing to play — a stuck second frenzy
 * move just ends the turn, and a side with no move at all is a draw.
 */
export function play(state: State, move: Move): State {
  const next = applyMove(state, move);
  if (next.winner) return next;
  if (legalMoves(next).length > 0) return next;
  if (next.turn === state.turn && next.movesLeft > 0) {
    passTurn(next);
    next.ep = -1;
    if (legalMoves(next).length > 0) return next;
  }
  next.winner = 'draw';
  return next;
}

// ── Notation ───────────────────────────────────────────────────────────────────────────────────

export const squareName = (s: number) => 'abcdefgh'[fileOf(s)] + (rankOf(s) + 1);

function parseSquare(name: string): number {
  const f = 'abcdefgh'.indexOf(name[0]);
  const r = Number(name[1]) - 1;
  return f < 0 || !(r >= 0 && r <= 7) ? -1 : sq(f, r);
}

/** "e2e4", "e7e8q" (promotion) or "N@f3" (drop). Compact enough to store one per move online. */
export function moveToString(move: Move): string {
  if (move.drop) return `${KIND_LETTER[move.drop]}@${squareName(move.to)}`;
  const promo = move.promo ? KIND_LETTER[move.promo].toLowerCase() : '';
  return squareName(move.from) + squareName(move.to) + promo;
}

export function parseMove(text: string): Move | null {
  if (typeof text !== 'string') return null;
  if (text[1] === '@') {
    const drop = LETTER_KIND[text[0]];
    const to = parseSquare(text.slice(2, 4));
    return drop && drop !== K && to >= 0 && text.length === 4 ? { from: -1, to, drop } : null;
  }
  const from = parseSquare(text.slice(0, 2));
  const to = parseSquare(text.slice(2, 4));
  if (from < 0 || to < 0 || text.length > 5) return null;
  if (text.length === 5) {
    const promo = LETTER_KIND[text[4].toUpperCase()];
    return promo && promo !== K && promo !== P ? { from, to, promo } : null;
  }
  return { from, to };
}

export const sameMove = (a: Move, b: Move) =>
  a.from === b.from && a.to === b.to && (a.promo ?? 0) === (b.promo ?? 0) && (a.drop ?? 0) === (b.drop ?? 0);

/**
 * Rebuild a game from its move list. Returns null if any move is not legal where it is played.
 */
export function replay(rules: Rules, seed: number, moves: string[]): State | null {
  const { state, skipped } = replayLenient(rules, seed, moves);
  return skipped > 0 ? null : state;
}

/**
 * Rebuild an online game, passing over any entry that is not a legal move where it stands. An
 * online move list can only grow, so one bad entry (a bug, or someone meddling) would otherwise
 * end the game for good; skipping it leaves the game playable, and every client skips the same
 * entries so they still agree.
 */
export function replayLenient(
  rules: Rules,
  seed: number,
  moves: unknown[],
): { state: State; played: string[]; skipped: number } {
  let state = initialState(rules, seed);
  const played: string[] = [];
  let skipped = 0;
  for (const text of moves) {
    const move = typeof text === 'string' ? parseMove(text) : null;
    const legal = move && legalMoves(state).find((m) => sameMove(m, move));
    if (!legal) {
      skipped++;
      continue;
    }
    state = play(state, legal);
    played.push(text as string);
  }
  return { state, played, skipped };
}
