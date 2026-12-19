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
  /** Stays with the piece for the whole game (through moves, merges and respawns). */
  id: number;
  c: Color;
  /** Bit set of kinds. */
  k: number;
  /** Has moved (matters for castling). */
  m?: boolean;
  /** Has had its one upgrade (a promotion counts). */
  up?: boolean;
  /** The square it started on, where it comes back to under the lives rule. */
  home: number;
  /** Has used its second life (or never had one: pieces placed from hand). */
  spent?: boolean;
}

export interface Rules {
  /** A few walled-off squares in the middle that move every two turns. */
  blocked: boolean;
  /** You can't move a piece you moved on your previous turn. */
  noRepeat: boolean;
  /** Moving onto your own piece combines the two; the result moves like both. */
  merge: boolean;
  /** Captured pieces go to your hand, and a turn can be spent placing one. */
  drops: boolean;
  /** The left and right edges of the board are joined. */
  wrap: boolean;
  /** A bishop that ends its move next to enemy pawns converts them to its own side. */
  wololo: boolean;
  /** Every fourth turn of yours, you move twice. */
  frenzy: boolean;
  /** A piece reaching the far rank moves up, once: knight or bishop to rook, rook to queen. */
  upgrade: boolean;
  /** Every piece but the king comes back once, on its starting square, after being taken. */
  lives: boolean;
  /** Two of your pieces can stand on one square; a capture there takes both. */
  share: boolean;
}

export const RULE_KEYS: (keyof Rules)[] = [
  'blocked',
  'noRepeat',
  'merge',
  'drops',
  'wrap',
  'wololo',
  'frenzy',
  'upgrade',
  'lives',
  'share',
];

export const NO_RULES: Rules = {
  blocked: false,
  noRepeat: false,
  merge: false,
  drops: false,
  wrap: false,
  wololo: false,
  frenzy: false,
  upgrade: false,
  lives: false,
  share: false,
};

/** The pieces on one square: none, one, or (with the shared-squares rule) two of one colour. */
export type Cell = readonly Piece[];
const EMPTY: Cell = [];

export interface State {
  rules: Rules;
  seed: number;
  /** 64 squares, a1 = 0, h1 = 7, a8 = 56. In a shared square the later arrival is last. */
  board: Cell[];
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
  /** Ids of the pieces each side moved on its previous turn (for the no-repeat rule). */
  prev: { w: number[]; b: number[] };
  /** Ids of the pieces moved so far this turn. */
  cur: number[];
  /** Id for the next piece placed from hand. */
  nextId: number;
  /** Moves since the last capture, pawn move, drop or merge. */
  quiet: number;
  ply: number;
  winner: Color | 'draw' | null;
}

export interface Move {
  /** Origin square, or -1 for a drop. */
  from: number;
  to: number;
  /** Which piece of a shared square moves: 0 (the default) or 1. */
  i?: number;
  /** Kind a pawn part becomes on the far rank. */
  promo?: number;
  /** Kind placed from hand. */
  drop?: number;
  /** Arriving on your own piece: stand beside it (shared square) rather than merge with it. */
  share?: boolean;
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

/** Where the walls start for a seed: one or two files, on both middle ranks, so it's even. */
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
  const board: Cell[] = new Array(64).fill(EMPTY);
  const back = [R, N, B, Q, K, B, N, R];
  let id = 0;
  const put = (s: number, c: Color, k: number) => {
    board[s] = [{ id: id++, c, k, home: s }];
  };
  for (let f = 0; f < 8; f++) put(sq(f, 0), 'w', back[f]);
  for (let f = 0; f < 8; f++) put(sq(f, 1), 'w', P);
  for (let f = 0; f < 8; f++) put(sq(f, 6), 'b', P);
  for (let f = 0; f < 8; f++) put(sq(f, 7), 'b', back[f]);
  const blocked: boolean[] = new Array(64).fill(false);
  if (rules.blocked) for (const s of blockedSquares(seed)) blocked[s] = true;
  return {
    rules: { ...NO_RULES, ...rules },
    seed,
    board,
    blocked,
    turn: 'w',
    movesLeft: 1,
    turnNo: { w: 1, b: 0 },
    hands: { w: [0, 0, 0, 0, 0], b: [0, 0, 0, 0, 0] },
    ep: -1,
    prev: { w: [], b: [] },
    cur: [],
    nextId: id,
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

/** The square holding `color`'s king, or -1. */
export function kingSquare(state: State, color: Color): number {
  for (let s = 0; s < 64; s++) {
    for (const p of state.board[s]) if (p.c === color && p.k & K) return s;
  }
  return -1;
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

interface Arrival {
  to: number;
  share?: boolean;
}

/**
 * Everywhere `piece` (standing on `from`) could go, ignoring whose turn it is and the no-repeat
 * rule. A merged piece gets the moves of all its kinds. Arriving on one of your own pieces can
 * mean merging with it, sharing its square, or either, depending on the rules.
 */
function arrivals(state: State, from: number, piece: Piece): Arrival[] {
  const { board, blocked, rules } = state;
  const wrap = rules.wrap;
  const out: Arrival[] = [];
  const add = (to: number, share?: boolean) => {
    if (!out.some((a) => a.to === to && !!a.share === !!share)) out.push(share ? { to, share } : { to });
  };
  /** Arriving on one of your own pieces. A square never holds more than two. */
  const friend = (to: number, cell: Cell) => {
    if (cell.length !== 1) return;
    if (canMerge(rules, piece, cell[0])) add(to);
    if (rules.share) add(to, true);
  };
  /** A normal (non-pawn) arrival: empty, an enemy to capture, or a friend. */
  const land = (to: number) => {
    if (to < 0 || blocked[to]) return;
    const cell = board[to];
    if (cell.length === 0 || cell[0].c !== piece.c) add(to);
    else friend(to, cell);
  };
  const slide = (dirs: ReadonlyArray<[number, number]>) => {
    for (const [df, dr] of dirs) {
      let at = from;
      for (;;) {
        at = step(at, df, dr, wrap);
        // Off the board, a wall, or all the way round a wrapped rank to where we began.
        if (at < 0 || blocked[at] || at === from) break;
        const cell = board[at];
        if (cell.length === 0) {
          add(at);
          continue;
        }
        if (cell[0].c !== piece.c) add(at);
        else friend(at, cell);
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
      if (ahead.length === 0) {
        add(one);
        const two = step(one, 0, dir, false);
        if (
          rankOf(from) === pawnStartRank(piece.c) &&
          two >= 0 &&
          !blocked[two] &&
          board[two].length === 0
        ) {
          add(two);
        }
      } else if (ahead[0].c === piece.c) {
        friend(one, ahead);
      }
    }
    for (const df of [-1, 1]) {
      const to = step(from, df, dir, wrap);
      if (to < 0 || blocked[to]) continue;
      const cell = board[to];
      if (cell.length > 0 ? cell[0].c !== piece.c : epVictim(state, piece, to) >= 0) add(to);
    }
  }

  // Castling: an unmoved lone king and an unmoved rook, each alone on its square, with nothing
  // between them. (There is no "through check" restriction, because there is no check.)
  if (piece.k === K && !piece.m && board[from].length === 1) {
    const rank = piece.c === 'w' ? 0 : 7;
    if (from === sq(4, rank)) {
      const castle = (rookFile: number, between: number[], kingTo: number) => {
        const cell = board[sq(rookFile, rank)];
        const rook = cell[0];
        if (cell.length !== 1 || rook.c !== piece.c || !(rook.k & R) || rook.m) return;
        if (between.some((f) => board[sq(f, rank)].length > 0 || blocked[sq(f, rank)])) return;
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
  const cell = state.board[victimSq];
  return cell.length === 1 && cell[0].c !== piece.c && cell[0].k === P ? victimSq : -1;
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

/** The piece a move moves, or null for a drop. */
export function movingPiece(state: State, move: Move): Piece | null {
  return move.drop ? null : (state.board[move.from][move.i ?? 0] ?? null);
}

/** The square whose pieces this move captures, or -1. */
export function captureSquare(state: State, move: Move): number {
  const piece = movingPiece(state, move);
  if (!piece) return -1;
  const target = state.board[move.to];
  if (target.length > 0) return target[0].c !== piece.c ? move.to : -1;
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

/**
 * The squares of the enemy pawns this move would convert under the Wololo rule (for showing the
 * player, and for the computer player's move ordering).
 */
export function conversions(state: State, move: Move): number[] {
  if (!state.rules.wololo) return [];
  const piece = movingPiece(state, move);
  if (!piece) return [];
  const target = state.board[move.to];
  const merging = !move.share && target.length > 0 && target[0].c === piece.c;
  if (!((merging ? piece.k | target[0].k : piece.k) & B)) return [];
  const captured = captureSquare(state, move);
  return neighbours(move.to, state.rules.wrap).filter((s) => {
    const cell = state.board[s];
    return s !== captured && cell.length === 1 && cell[0].c !== piece.c && cell[0].k === P;
  });
}

/** Moves for the side to move, before the no-repeat rule is applied. */
function candidateMoves(state: State): Move[] {
  const c = state.turn;
  const moves: Move[] = [];
  const far = lastRank(c);

  for (let from = 0; from < 64; from++) {
    const cell = state.board[from];
    if (cell.length === 0 || cell[0].c !== c) continue;
    for (let i = 0; i < cell.length; i++) {
      const piece = cell[i];
      for (const arrival of arrivals(state, from, piece)) {
        const to = arrival.to;
        const move: Move = { from, to };
        if (i > 0) move.i = i;
        if (arrival.share) move.share = true;
        const target = state.board[to];
        const merging = !arrival.share && target.length > 0 && target[0].c === c;
        const kinds = merging ? piece.k | target[0].k : piece.k;
        if (kinds & P && rankOf(to) === far && rankOf(from) !== far) {
          for (const promo of [Q, R, B, N]) moves.push({ ...move, promo });
        } else {
          moves.push(move);
        }
      }
    }
  }

  if (state.rules.drops) {
    const hand = state.hands[c];
    HAND_KINDS.forEach((kind, i) => {
      if (hand[i] <= 0) return;
      for (let to = 0; to < 64; to++) {
        if (state.board[to].length > 0 || state.blocked[to]) continue;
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
  const rested = moves.filter((m) => m.drop || !tired.includes(movingPiece(state, m)!.id));
  // If resting those pieces would leave nothing to play, the rule is waived for this move.
  return rested.length > 0 ? rested : moves;
}

/** Is `color`'s king capturable right now (if it were the other side's move)? */
export function kingAttacked(state: State, color: Color): boolean {
  const king = kingSquare(state, color);
  if (king < 0) return false;
  const asEnemy: State = { ...state, turn: other(color), winner: null, ep: -1 };
  for (const move of candidateMoves(asEnemy)) {
    const cap = captureSquare(asEnemy, move);
    if (cap < 0) continue;
    if (cap === king) return true;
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
 * Where a piece taken under the lives rule comes back: its starting square if that is free,
 * otherwise the nearest free square (ties go towards its own side of the board). -1 if the
 * board is somehow full.
 */
function respawnSquare(board: Cell[], blocked: boolean[], piece: Piece): number {
  const free = (s: number) => board[s].length === 0 && !blocked[s];
  if (free(piece.home)) return piece.home;
  const hf = fileOf(piece.home);
  const hr = rankOf(piece.home);
  let best = -1;
  let bestDist = Infinity;
  for (let n = 0; n < 64; n++) {
    const s = piece.c === 'w' ? n : 63 - n;
    if (!free(s)) continue;
    const dist = Math.max(Math.abs(fileOf(s) - hf), Math.abs(rankOf(s) - hr));
    if (dist < bestDist) {
      bestDist = dist;
      best = s;
    }
  }
  return best;
}

/**
 * Play a move and return the new position. The move is assumed legal (use `legalMoves`); the
 * input state is not changed.
 */
export function applyMove(state: State, move: Move): State {
  const c = state.turn;
  const rules = state.rules;
  const board = state.board.slice();
  const hands = { w: state.hands.w.slice(), b: state.hands.b.slice() };
  let prev = state.prev;
  let cur = state.cur;
  let nextId = state.nextId;
  let ep = -1;
  let quiet = state.quiet + 1;
  /** Pieces that left the board this move; `taken` ones were captured directly. */
  const dead: Array<{ piece: Piece; taken: boolean }> = [];
  const to = move.to;
  let movedId = -1;
  /** The piece that just moved has a bishop in it (for the Wololo rule). */
  let preacher = false;

  if (move.drop) {
    // A piece from hand has already been through both of its lives.
    board[to] = [{ id: nextId++, c, k: move.drop, m: true, home: to, spent: true }];
    hands[c][handIndex(move.drop)]--;
    quiet = 0;
  } else {
    const from = move.from;
    const piece = state.board[from][move.i ?? 0];
    const target = board[to];
    const captured = captureSquare(state, move);
    let kinds = piece.k;
    let up = !!piece.up;
    let spent = !!piece.spent;

    board[from] = state.board[from].filter((p) => p !== piece);

    if (isCastle(piece, from, to)) {
      const rank = rankOf(from);
      const [rookFrom, rookTo] =
        to === sq(6, rank) ? [sq(7, rank), sq(5, rank)] : [sq(0, rank), sq(3, rank)];
      board[rookTo] = [{ ...board[rookFrom][0], m: true }];
      board[rookFrom] = EMPTY;
    }

    let beside: Piece | null = null;
    if (captured >= 0) {
      // Everything on the square goes — both pieces, if two were sharing it.
      for (const victim of board[captured]) dead.push({ piece: victim, taken: true });
      board[captured] = EMPTY;
      quiet = 0;
    } else if (target.length > 0) {
      if (move.share) {
        beside = target[0];
      } else {
        // Merge: one piece with both sets of moves. It has had its upgrade, or used its second
        // life, if either half had.
        kinds |= target[0].k;
        up = up || !!target[0].up;
        spent = spent || !!target[0].spent;
      }
      quiet = 0;
    }
    if (piece.k & P) quiet = 0;

    // A lone pawn's double step can be taken en passant on the very next move.
    if (piece.k === P && Math.abs(rankOf(to) - rankOf(from)) === 2 && fileOf(to) === fileOf(from)) {
      ep = (from + to) >> 1;
    }

    // Arriving on the far rank: the pawn part promotes, and with the upgrade rule the rest of
    // the piece moves up a step. Either way that is the piece's one upgrade.
    if (rankOf(to) === lastRank(c) && rankOf(from) !== lastRank(c)) {
      if (rules.upgrade && !up) {
        const next = upgraded(kinds & ~P) | (kinds & P);
        if (next !== kinds) {
          kinds = next;
          up = true;
        }
      }
      if (kinds & P) {
        kinds = (kinds & ~P) | (move.promo ?? Q);
        up = true;
      }
    }

    const arrived: Piece = { id: piece.id, c, k: kinds, m: true, home: piece.home };
    if (up) arrived.up = true;
    if (spent) arrived.spent = true;
    board[to] = beside ? [beside, arrived] : [arrived];
    movedId = piece.id;

    preacher = !!(kinds & B);
  }

  if (dead.length > 0) {
    const gone = dead.map((d) => d.piece.id);
    const drop = (ids: number[]) => (ids.some((id) => gone.includes(id)) ? ids.filter((id) => !gone.includes(id)) : ids);
    prev = { w: drop(prev.w), b: drop(prev.b) };
    cur = drop(cur);
    for (const { piece, taken } of dead) {
      if (piece.k & K) continue;
      if (rules.lives && !piece.spent) {
        // Its first death: back it comes, with no life to spare this time.
        const home = respawnSquare(board, state.blocked, piece);
        if (home >= 0) {
          board[home] = [{ ...piece, m: true, spent: true }];
          continue;
        }
      }
      if (taken && rules.drops) {
        // A merged piece comes apart: each kind goes to hand separately.
        for (const kind of HAND_KINDS) if (piece.k & kind) hands[c][handIndex(kind)]++;
      }
    }
  }

  if (movedId >= 0) cur = [...cur, movedId];

  // Wololo: a bishop that has just moved wins over every lone enemy pawn standing next to it.
  // (Pawns sharing a square, or merged into something bigger, are not swayed.)
  if (rules.wololo && preacher) {
    const turned: number[] = [];
    for (const s of neighbours(to, rules.wrap)) {
      const cell = board[s];
      if (cell.length !== 1 || cell[0].c === c || cell[0].k !== P) continue;
      const pawn: Piece = { ...cell[0], c, m: true };
      // It now marches the other way. One already standing on its new far rank promotes there.
      if (rankOf(s) === lastRank(c)) {
        pawn.k = Q;
        pawn.up = true;
      }
      board[s] = [pawn];
      turned.push(pawn.id);
    }
    if (turned.length > 0) {
      const keep = (ids: number[]) => ids.filter((id) => !turned.includes(id));
      prev = { w: keep(prev.w), b: keep(prev.b) };
      cur = keep(cur);
      quiet = 0;
    }
  }

  // Who still has a king?
  let whiteKing = false;
  let blackKing = false;
  for (const cell of board) {
    for (const p of cell) {
      if (p.k & K) {
        if (p.c === 'w') whiteKing = true;
        else blackKing = true;
      }
    }
  }
  let winner: State['winner'] = null;
  if (!whiteKing && !blackKing) winner = 'draw';
  else if (!whiteKing) winner = 'b';
  else if (!blackKing) winner = 'w';
  else if (quiet >= 100 || state.ply + 1 >= 600) winner = 'draw';

  const next: State = {
    rules,
    seed: state.seed,
    board,
    blocked: state.blocked,
    turn: c,
    movesLeft: state.movesLeft - 1,
    turnNo: state.turnNo,
    hands,
    ep,
    prev,
    cur,
    nextId,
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
  // Every two turns — once each side has moved — the walls jump somewhere new.
  if (state.rules.blocked && enemy === 'w') state.blocked = movedWalls(state);
}

/**
 * New places for the walls: the same number of them, on empty squares in the middle four ranks.
 * Picked from the game's seed and the turn number, so every client and the computer player's
 * search all see the same jump.
 */
function movedWalls(state: State): boolean[] {
  const count = state.blocked.reduce((n, b) => n + (b ? 1 : 0), 0);
  const free: number[] = [];
  for (let s = 16; s < 48; s++) if (state.board[s].length === 0) free.push(s);
  const random = rng((state.seed ^ Math.imul(state.turnNo.w, 0x9e3779b1)) >>> 0);
  const blocked: boolean[] = new Array(64).fill(false);
  for (let n = 0; n < count && free.length > 0; n++) {
    const pick = Math.floor(random() * free.length);
    blocked[free[pick]] = true;
    free.splice(pick, 1);
  }
  return blocked;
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

/**
 * "e2e4", "e7e8q" (promotion), "N@f3" (drop). Two marks can follow a board move: "~" when the
 * second piece of a shared square is the one moving, and "+" when it arrives to share a square
 * rather than merge. Compact enough to store one per move online.
 */
export function moveToString(move: Move): string {
  if (move.drop) return `${KIND_LETTER[move.drop]}@${squareName(move.to)}`;
  const promo = move.promo ? KIND_LETTER[move.promo].toLowerCase() : '';
  return (
    squareName(move.from) + squareName(move.to) + promo + (move.i ? '~' : '') + (move.share ? '+' : '')
  );
}

export function parseMove(text: string): Move | null {
  if (typeof text !== 'string') return null;
  if (text[1] === '@') {
    const drop = LETTER_KIND[text[0]];
    const to = parseSquare(text.slice(2, 4));
    return drop && drop !== K && to >= 0 && text.length === 4 ? { from: -1, to, drop } : null;
  }
  const match = /^([a-h][1-8])([a-h][1-8])([qrbn])?(~)?(\+)?$/.exec(text);
  if (!match) return null;
  const move: Move = { from: parseSquare(match[1]), to: parseSquare(match[2]) };
  if (match[3]) move.promo = LETTER_KIND[match[3].toUpperCase()];
  if (match[4]) move.i = 1;
  if (match[5]) move.share = true;
  return move;
}

export const sameMove = (a: Move, b: Move) =>
  a.from === b.from &&
  a.to === b.to &&
  (a.i ?? 0) === (b.i ?? 0) &&
  (a.promo ?? 0) === (b.promo ?? 0) &&
  (a.drop ?? 0) === (b.drop ?? 0) &&
  !!a.share === !!b.share;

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
