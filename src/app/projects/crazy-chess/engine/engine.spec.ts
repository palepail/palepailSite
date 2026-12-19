import {
  B,
  Color,
  K,
  Move,
  N,
  NO_RULES,
  P,
  Q,
  R,
  Rules,
  State,
  applyMove,
  blockedSquares,
  initialState,
  kingAttacked,
  legalMoves,
  moveToString,
  parseMove,
  play,
  replay,
  replayLenient,
  squareName,
} from './engine';

const at = (name: string) => 'abcdefgh'.indexOf(name[0]) + (Number(name[1]) - 1) * 8;

/** An empty board with the given pieces, e.g. { e1: 'wK', a7: 'bP', c3: 'wRP' }. */
function position(
  rules: Partial<Rules>,
  pieces: Record<string, string>,
  turn: Color = 'w',
): State {
  const state = initialState({ ...NO_RULES, ...rules }, 1);
  state.board = new Array(64).fill(null);
  state.blocked = new Array(64).fill(false);
  const kinds: Record<string, number> = { P, N, B, R, Q, K };
  for (const [name, spec] of Object.entries(pieces)) {
    let k = 0;
    for (const letter of spec.slice(1)) k |= kinds[letter];
    state.board[at(name)] = { c: spec[0] as Color, k, m: true };
  }
  state.turn = turn;
  state.turnNo = turn === 'w' ? { w: 1, b: 0 } : { w: 1, b: 1 };
  return state;
}

const targets = (state: State, from: string) =>
  legalMoves(state)
    .filter((m) => m.from === at(from))
    .map((m) => squareName(m.to))
    .sort();
const find = (state: State, text: string): Move => {
  const want = parseMove(text)!;
  const move = legalMoves(state).find(
    (m) => m.from === want.from && m.to === want.to && (m.promo ?? 0) === (want.promo ?? 0) && (m.drop ?? 0) === (want.drop ?? 0),
  );
  if (!move) throw new Error(`${text} is not legal here`);
  return move;
};
const go = (state: State, ...moves: string[]) => moves.reduce((s, m) => play(s, find(s, m)), state);
const kindsAt = (state: State, name: string) => state.board[at(name)]?.k ?? 0;

describe('plain chess', () => {
  it('has 20 opening moves', () => {
    expect(legalMoves(initialState(NO_RULES)).length).toBe(20);
  });

  it('alternates turns', () => {
    const s = go(initialState(NO_RULES), 'e2e4');
    expect(s.turn).toBe('b');
    expect(go(s, 'e7e5').turn).toBe('w');
  });

  it('captures en passant only on the next move', () => {
    const s = go(initialState(NO_RULES), 'e2e4', 'a7a6', 'e4e5', 'd7d5');
    expect(targets(s, 'e5')).toContain('d6');
    const taken = go(s, 'e5d6');
    expect(kindsAt(taken, 'd5')).toBe(0);
    expect(kindsAt(taken, 'd6')).toBe(P);
    const late = go(s, 'a2a3', 'a6a5');
    expect(targets(late, 'e5')).not.toContain('d6');
  });

  it('castles both ways, moving the rook too', () => {
    const s = position({}, { e1: 'wK', a1: 'wR', h1: 'wR', e8: 'bK' });
    for (const name of ['e1', 'a1', 'h1']) s.board[at(name)]!.m = false;
    expect(targets(s, 'e1')).toEqual(expect.arrayContaining(['c1', 'g1']));
    const short = go(s, 'e1g1');
    expect(kindsAt(short, 'g1')).toBe(K);
    expect(kindsAt(short, 'f1')).toBe(R);
    expect(kindsAt(short, 'h1')).toBe(0);
    const long = go(s, 'e1c1');
    expect(kindsAt(long, 'd1')).toBe(R);
  });

  it('does not castle once the king has moved, or through a piece', () => {
    const moved = position({}, { e1: 'wK', h1: 'wR', e8: 'bK' });
    moved.board[at('h1')]!.m = false;
    expect(targets(moved, 'e1')).not.toContain('g1');
    const blockedPath = position({}, { e1: 'wK', h1: 'wR', g1: 'wN', e8: 'bK' });
    blockedPath.board[at('e1')]!.m = false;
    blockedPath.board[at('h1')]!.m = false;
    expect(targets(blockedPath, 'e1')).not.toContain('g1');
  });

  it('promotes a pawn to the chosen piece', () => {
    const s = position({}, { a7: 'wP', e1: 'wK', e8: 'bK' });
    expect(legalMoves(s).filter((m) => m.from === at('a7')).length).toBe(4);
    expect(kindsAt(go(s, 'a7a8n'), 'a8')).toBe(N);
    expect(kindsAt(go(s, 'a7a8q'), 'a8')).toBe(Q);
  });

  it('is won by capturing the king', () => {
    const s = position({}, { a1: 'wR', e1: 'wK', a8: 'bK' });
    const won = go(s, 'a1a8');
    expect(won.winner).toBe('w');
    expect(legalMoves(won)).toEqual([]);
  });

  it('lets a king walk into danger (there is no check)', () => {
    const s = position({}, { e1: 'wK', a2: 'bR', e8: 'bK' });
    expect(targets(s, 'e1')).toContain('e2');
    expect(kingAttacked(s, 'w')).toBe(false);
    expect(kingAttacked(go(s, 'e1e2', 'e8d8'), 'w')).toBe(true);
  });

  it('is a draw when the side to move has nothing to play', () => {
    // Black's king is boxed in by its own pawn and two blocked squares, and the pawn is stuck.
    const s = position({}, { a8: 'bK', a7: 'bP', a6: 'wP', g1: 'wK', h1: 'wR' }, 'w');
    s.blocked[at('b8')] = true;
    s.blocked[at('b7')] = true;
    const next = play(s, find(s, 'h1h2'));
    expect(next.winner).toBe('draw');
  });

  it('is a draw after 100 quiet moves', () => {
    const s = position({}, { e1: 'wK', e8: 'bK', a1: 'wR' });
    s.quiet = 99;
    expect(applyMove(s, find(s, 'a1a2')).winner).toBe('draw');
  });
});

describe('rule: blocked squares', () => {
  it('picks the same even set of middle squares for a seed', () => {
    for (let seed = 0; seed < 50; seed++) {
      const squares = blockedSquares(seed);
      expect(blockedSquares(seed)).toEqual(squares);
      expect([2, 4]).toContain(squares.length);
      for (const s of squares) expect([3, 4]).toContain(s >> 3);
      // Mirrored between the two sides.
      for (const s of squares) expect(squares).toContain((s & 7) + (7 - (s >> 3)) * 8);
    }
  });

  it('stops sliders, landings and pawns, but not knight jumps', () => {
    const s = position({}, { a4: 'wR', b3: 'wN', d3: 'wP', e1: 'wK', e8: 'bK' });
    s.blocked[at('c4')] = true;
    s.blocked[at('d4')] = true;
    expect(targets(s, 'a4')).toContain('b4');
    expect(targets(s, 'a4')).not.toContain('c4');
    expect(targets(s, 'a4')).not.toContain('e4');
    expect(targets(s, 'd3')).toEqual([]);
    expect(targets(s, 'b3')).toContain('c5'); // jumps past c4
    expect(targets(s, 'b3')).not.toContain('d4');
  });
});

describe('rule: no repeat', () => {
  it("rests the piece moved on a side's previous turn", () => {
    const s = go(initialState({ ...NO_RULES, noRepeat: true }), 'g1f3', 'a7a6');
    expect(targets(s, 'f3')).toEqual([]);
    expect(targets(s, 'b1').length).toBeGreaterThan(0);
    const later = go(s, 'b1c3', 'b7b6');
    expect(targets(later, 'f3').length).toBeGreaterThan(0);
    expect(targets(later, 'c3')).toEqual([]);
  });

  it('is waived when nothing else can move', () => {
    const s = position({ noRepeat: true }, { e1: 'wK', e8: 'bK' });
    const next = go(s, 'e1e2', 'e8e7');
    expect(targets(next, 'e2').length).toBeGreaterThan(0);
  });

  it('forgets a rested piece that gets captured', () => {
    const s = position({ noRepeat: true }, { a1: 'wR', e1: 'wK', a8: 'bR', e8: 'bK' });
    const next = go(s, 'a1a7', 'a8a7');
    expect(next.prev.w).toEqual([]);
  });
});

describe('rule: merging', () => {
  it('combines two of your pieces into one that moves like both', () => {
    const s = position({ merge: true }, { a1: 'wR', b2: 'wN', e1: 'wK', e8: 'bK' });
    expect(targets(s, 'b2')).not.toContain('a1'); // not a knight move away
    const lined = position({ merge: true }, { a1: 'wR', a4: 'wN', e1: 'wK', e8: 'bK' });
    const merged = go(lined, 'a1a4', 'e8d8');
    expect(kindsAt(merged, 'a4')).toBe(R | N);
    expect(kindsAt(merged, 'a1')).toBe(0);
    expect(targets(merged, 'a4')).toEqual(expect.arrayContaining(['a8', 'h4', 'b6', 'c5']));
  });

  it('gives rook plus pawn a diagonal capture', () => {
    const s = position({ merge: true }, { a2: 'wP', a1: 'wR', b4: 'bN', e1: 'wK', e8: 'bK' });
    const merged = go(s, 'a1a2', 'e8d8', 'a2a3', 'd8e8');
    expect(kindsAt(merged, 'a3')).toBe(R | P);
    expect(targets(merged, 'a3')).toContain('b4');
  });

  it('never merges a king, or two pieces that add nothing to each other', () => {
    const s = position({ merge: true }, { e1: 'wK', e2: 'wR', a1: 'wR', a2: 'wR', e8: 'bK' });
    expect(targets(s, 'e1')).not.toContain('e2');
    expect(targets(s, 'e2')).not.toContain('e1');
    expect(targets(s, 'a1')).not.toContain('a2');
  });

  it('does not let a queen swallow a rook or bishop, which would add nothing', () => {
    const s = position({ merge: true }, { d1: 'wQ', d4: 'wR', f3: 'wB', b3: 'wN', e1: 'wK', e8: 'bK' });
    expect(targets(s, 'd1')).not.toContain('d4');
    expect(targets(s, 'd1')).not.toContain('f3');
    expect(targets(s, 'd4')).not.toContain('d1');
    expect(targets(s, 'd1')).toContain('b3'); // a knight does add something
  });

  it('is off without the rule', () => {
    const s = position({}, { a1: 'wR', a4: 'wN', e1: 'wK', e8: 'bK' });
    expect(targets(s, 'a1')).not.toContain('a4');
  });

  it('promotes the pawn part of a merged piece on the far rank', () => {
    const s = position({ merge: true }, { a7: 'wRP', e1: 'wK', e8: 'bK' });
    expect(kindsAt(go(s, 'a7a8n'), 'a8')).toBe(R | N);
  });
});

describe('rule: drops', () => {
  it('puts captured pieces in hand, split into their kinds', () => {
    const s = position({ drops: true, merge: true }, { a1: 'wR', a8: 'bNB', e1: 'wK', e8: 'bK' });
    const next = go(s, 'a1a8');
    expect(next.hands.w).toEqual([0, 1, 1, 0, 0]);
  });

  it('spends a turn placing one on an empty square', () => {
    const s = position({ drops: true }, { e1: 'wK', e8: 'bK' });
    s.hands.w = [0, 1, 0, 0, 0];
    const next = go(s, 'N@f6');
    expect(kindsAt(next, 'f6')).toBe(N);
    expect(next.hands.w[1]).toBe(0);
    expect(next.turn).toBe('b');
  });

  it('cannot drop on a piece, a blocked square, or a pawn on the far rank', () => {
    const s = position({ drops: true }, { e1: 'wK', e8: 'bK' });
    s.hands.w = [1, 0, 0, 0, 0];
    s.blocked[at('d4')] = true;
    const drops = legalMoves(s).filter((m) => m.drop).map((m) => squareName(m.to));
    expect(drops).not.toContain('e1');
    expect(drops).not.toContain('d4');
    expect(drops).not.toContain('a8');
    expect(drops).toContain('a7');
  });

  it('keeps nothing without the rule', () => {
    const s = position({}, { a1: 'wR', a8: 'bN', e1: 'wK', e8: 'bK' });
    expect(go(s, 'a1a8').hands.w).toEqual([0, 0, 0, 0, 0]);
  });
});

describe('rule: wrap-around', () => {
  it('joins the left and right edges for every piece', () => {
    const s = position({ wrap: true }, { a4: 'wR', h1: 'wN', a2: 'wP', h3: 'bN', e1: 'wK', e8: 'bK' });
    expect(targets(s, 'a4')).toContain('h4'); // one step left, across the edge
    expect(targets(s, 'h1')).toContain('a3'); // knight across the edge
    expect(targets(s, 'a2')).toContain('h3'); // pawn captures across the edge
  });

  it('lets a slider go round a clear rank without landing on itself', () => {
    const s = position({ wrap: true }, { a4: 'wR', e1: 'wK', e8: 'bK' });
    const onRank = targets(s, 'a4').filter((name) => name[1] === '4');
    expect(onRank.length).toBe(7);
    expect(onRank).not.toContain('a4');
  });

  it('is off without the rule', () => {
    const s = position({}, { a4: 'wR', b4: 'wP', e1: 'wK', e8: 'bK' });
    expect(targets(s, 'a4')).not.toContain('h4');
  });
});

describe('rule: atomic captures', () => {
  it('removes the capturer and neighbours, but spares lone pawns', () => {
    const s = position(
      { atomic: true },
      { a1: 'wR', a5: 'bN', b5: 'bB', b6: 'bP', a6: 'bR', h1: 'wK', h8: 'bK' },
    );
    const next = go(s, 'a1a5');
    expect(kindsAt(next, 'a5')).toBe(0); // the capturer is gone too
    expect(kindsAt(next, 'b5')).toBe(0);
    expect(kindsAt(next, 'a6')).toBe(0);
    expect(kindsAt(next, 'b6')).toBe(P);
    expect(kindsAt(next, 'a1')).toBe(0);
  });

  it('wins by blowing up the king', () => {
    const s = position({ atomic: true }, { a1: 'wR', a8: 'bN', b8: 'bK', h1: 'wK' });
    expect(go(s, 'a1a8').winner).toBe('w');
  });

  it("forbids captures that would destroy the mover's own king", () => {
    const s = position({ atomic: true }, { e1: 'wK', d1: 'wR', d2: 'bN', e2: 'bP', h8: 'bK' });
    expect(targets(s, 'e1')).not.toContain('d2'); // a king can't capture
    expect(targets(s, 'e1')).not.toContain('e2');
    expect(targets(s, 'd1')).not.toContain('d2'); // the blast would reach e1
  });

  it('warns when a capture next to the king is possible', () => {
    const s = position({ atomic: true }, { a1: 'wR', a8: 'bN', b8: 'bK', h1: 'wK' }, 'b');
    expect(kingAttacked(s, 'b')).toBe(true);
  });
});

describe('rule: frenzy', () => {
  it('gives two moves on every fourth turn', () => {
    let s = initialState({ ...NO_RULES, frenzy: true });
    const white = ['a2a3', 'b2b3', 'c2c3'];
    const black = ['a7a6', 'b7b6', 'c7c6'];
    for (let i = 0; i < 3; i++) s = go(s, white[i], black[i]);
    expect(s.turn).toBe('w');
    expect(s.movesLeft).toBe(2);
    s = go(s, 'd2d3');
    expect(s.turn).toBe('w');
    expect(s.movesLeft).toBe(1);
    s = go(s, 'e2e3');
    expect(s.turn).toBe('b');
    expect(s.movesLeft).toBe(2);
    s = go(s, 'd7d6', 'e7e6');
    expect(s.turn).toBe('w');
    expect(s.movesLeft).toBe(1);
  });

  it('ends at once if the first move takes the king', () => {
    const s = position({ frenzy: true }, { a1: 'wR', a8: 'bK', e1: 'wK' });
    s.movesLeft = 2;
    expect(go(s, 'a1a8').winner).toBe('w');
  });

  it('rests both pieces from a double move under no-repeat', () => {
    const s = position({ frenzy: true, noRepeat: true }, { a1: 'wR', h1: 'wR', c1: 'wN', e1: 'wK', e8: 'bK' });
    s.movesLeft = 2;
    const next = go(s, 'a1a2', 'h1h2', 'e8d8');
    expect(targets(next, 'a2')).toEqual([]);
    expect(targets(next, 'h2')).toEqual([]);
    expect(targets(next, 'c1').length).toBeGreaterThan(0);
  });
});

describe('rule: upgrades', () => {
  it('moves a knight or bishop up to a rook, and a rook up to a queen', () => {
    const base = { e1: 'wK', e8: 'bK' };
    expect(kindsAt(go(position({ upgrade: true }, { ...base, b6: 'wN' }), 'b6a8'), 'a8')).toBe(R);
    expect(kindsAt(go(position({ upgrade: true }, { ...base, a6: 'wB' }), 'a6c8'), 'c8')).toBe(R);
    expect(kindsAt(go(position({ upgrade: true }, { ...base, a1: 'wR' }), 'a1a8'), 'a8')).toBe(Q);
  });

  it('upgrades once, on arriving, not while moving along the far rank', () => {
    const s = position({ upgrade: true }, { b6: 'wN', e1: 'wK', h7: 'bK' });
    const arrived = go(s, 'b6a8', 'h7h6');
    expect(kindsAt(go(arrived, 'a8b8'), 'b8')).toBe(R);
  });

  it('upgrades each part of a merged piece', () => {
    const s = position({ upgrade: true, merge: true }, { a7: 'wNR', e1: 'wK', h7: 'bK' });
    expect(kindsAt(go(s, 'a7a8'), 'a8')).toBe(R | Q);
  });

  it('is off without the rule', () => {
    const s = position({}, { b6: 'wN', e1: 'wK', e8: 'bK' });
    expect(kindsAt(go(s, 'b6a8'), 'a8')).toBe(N);
  });
});

describe('notation and replay', () => {
  it('round-trips moves through text', () => {
    for (const text of ['e2e4', 'a7a8q', 'h2h1n', 'N@f3', 'P@a2']) {
      expect(moveToString(parseMove(text)!)).toBe(text);
    }
  });

  it('rejects nonsense', () => {
    for (const text of ['', 'e2', 'e2e9', 'z1a1', 'K@e4', 'a7a8k', 'a7a8p', 'e2e4qq']) {
      expect(parseMove(text)).toBeNull();
    }
  });

  it('rebuilds a game from its move list', () => {
    const rules = { ...NO_RULES, drops: true, frenzy: true };
    const moves = ['e2e4', 'd7d5', 'e4d5', 'd8d5', 'b1c3', 'd5a5'];
    const direct = go(initialState(rules, 3), ...moves);
    expect(replay(rules, 3, moves)).toEqual(direct);
  });

  it('refuses a list containing an illegal move', () => {
    expect(replay(NO_RULES, 0, ['e2e4', 'e7e5', 'e4e6'])).toBeNull();
    expect(replay(NO_RULES, 0, ['e2e4', 'e2e4'])).toBeNull();
  });

  it('passes over bad entries when asked to, and keeps going', () => {
    const { state, played, skipped } = replayLenient(NO_RULES, 0, [
      'e2e4',
      'e2e4', // not legal: skipped
      'e7e5',
      'garbage',
      42,
      'g1f3',
    ]);
    expect(skipped).toBe(3);
    expect(played).toEqual(['e2e4', 'e7e5', 'g1f3']);
    expect(state).toEqual(replay(NO_RULES, 0, played));
  });

  it('plays random games with every rule on without breaking', () => {
    const all: Rules = {
      blocked: true,
      noRepeat: true,
      merge: true,
      drops: true,
      wrap: true,
      atomic: true,
      frenzy: true,
      upgrade: true,
    };
    let seed = 12345;
    const random = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    for (let game = 0; game < 30; game++) {
      let s = initialState(all, game);
      const played: string[] = [];
      while (!s.winner) {
        const moves = legalMoves(s);
        expect(moves.length).toBeGreaterThan(0);
        const move = moves[Math.floor(random() * moves.length)];
        played.push(moveToString(move));
        s = play(s, move);
        const kings = s.board.filter((p) => p && p.k & K).length;
        expect(kings).toBe(s.winner && s.winner !== 'draw' ? 1 : s.winner === 'draw' ? kings : 2);
        for (let i = 0; i < 64; i++) if (s.blocked[i]) expect(s.board[i]).toBeNull();
        expect(s.hands.w.concat(s.hands.b).every((n) => n >= 0)).toBe(true);
      }
      expect(replay(all, game, played)).toEqual(s);
    }
  });
});
