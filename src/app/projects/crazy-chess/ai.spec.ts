import { chooseMove, evaluate, pieceValue } from './ai';
import {
  Color,
  K,
  N,
  NO_RULES,
  P,
  Q,
  R,
  B,
  Rules,
  State,
  initialState,
  legalMoves,
  moveToString,
  play,
  sameMove,
} from './engine/engine';

const at = (name: string) => 'abcdefgh'.indexOf(name[0]) + (Number(name[1]) - 1) * 8;

function position(rules: Partial<Rules>, pieces: Record<string, string>, turn: Color = 'w'): State {
  const state = initialState({ ...NO_RULES, ...rules }, 1);
  state.board = new Array(64).fill([]);
  state.blocked = new Array(64).fill(false);
  const kinds: Record<string, number> = { P, N, B, R, Q, K };
  let id = 100;
  for (const [name, spec] of Object.entries(pieces)) {
    let k = 0;
    for (const letter of spec.slice(1)) k |= kinds[letter];
    state.board[at(name)] = [{ id: id++, c: spec[0] as Color, k, m: true, home: at(name) }];
  }
  state.turn = turn;
  return state;
}

const fixed = () => 0.5;

describe('computer player', () => {
  it('values a merged piece at a little more than its parts', () => {
    expect(pieceValue(R)).toBe(500);
    expect(pieceValue(R | N)).toBeGreaterThan(800);
  });

  it('scores the start as level and a missing queen as losing', () => {
    const start = initialState(NO_RULES);
    expect(evaluate(start)).toBe(0);
    start.board[at('d8')] = [];
    expect(evaluate(start)).toBeGreaterThan(800);
  });

  it('takes the king when it can', () => {
    const s = position({}, { a1: 'wR', h1: 'wK', a8: 'bK', b7: 'bQ' });
    expect(moveToString(chooseMove(s, 300, 3, fixed)!)).toBe('a1a8');
  });

  it('takes a free queen', () => {
    const s = position({}, { a1: 'wR', h1: 'wK', a5: 'bQ', h8: 'bK' });
    expect(moveToString(chooseMove(s, 300, 3, fixed)!)).toBe('a1a5');
  });

  it('moves its king out of a capture', () => {
    const s = position({}, { e1: 'wK', e8: 'bR', a8: 'bK' });
    const move = chooseMove(s, 300, 3, fixed)!;
    expect(move.from).toBe(at('e1'));
    expect(move.to & 7).not.toBe(4); // off the e-file
  });

  it('as black, takes a free rook', () => {
    const s = position({}, { a1: 'wR', h2: 'wK', a8: 'bQ', h8: 'bK' }, 'b');
    expect(moveToString(chooseMove(s, 300, 3, fixed)!)).toBe('a8a1');
  });

  it('uses both moves of a frenzy turn to win', () => {
    // The rook needs two moves to reach the king: a1-a7, then a7-h7.
    const s = position({ frenzy: true }, { a1: 'wR', b1: 'wK', h7: 'bK', a8: 'bP', b8: 'bP' });
    s.movesLeft = 2;
    const first = chooseMove(s, 500, 3, fixed)!;
    const next = play(s, first);
    const second = chooseMove(next, 500, 3, fixed)!;
    expect(play(next, second).winner).toBe('w');
  });

  it('always answers with a legal move, with every rule on', () => {
    const all: Rules = {
      blocked: true,
      noRepeat: true,
      merge: true,
      drops: true,
      wrap: true,
      wololo: true,
      frenzy: true,
      upgrade: true,
      lives: true,
      share: true,
    };
    let s = initialState(all, 5);
    for (let i = 0; i < 24 && !s.winner; i++) {
      const move = chooseMove(s, 30, 2)!;
      expect(legalMoves(s).some((m) => sameMove(m, move))).toBe(true);
      s = play(s, move);
    }
  });
});
