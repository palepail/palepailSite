import { Board, BoardRules, Tile, TileKind } from './board';
import { createRng } from './rng';

const KINDS: Record<string, TileKind> = {
  f: 'fire',
  i: 'frost',
  v: 'venom',
  h: 'heal',
  w: 'ward',
  a: 'arcane',
  s: 'sludge',
};

/**
 * Lays out a board from rows of space-separated tokens: a letter for the kind, followed by * for
 * a volatile or ! for an elixir.
 */
function boardFrom(rows: string[], seed = 1, rules: BoardRules = {}): Board {
  const layout = rows.map((row) => row.trim().split(/\s+/));
  const board = new Board(layout.length, layout[0].length, createRng(seed), {}, rules);
  let id = 10_000;
  layout.forEach((row, r) =>
    row.forEach((token, c) => {
      const tile: Tile = {
        id: id++,
        kind: KINDS[token[0]],
        special: token[1] === '*' ? 'volatile' : token[1] === '!' ? 'elixir' : 'none',
      };
      board.grid[r][c] = tile;
    }),
  );
  return board;
}

const kinds = (board: Board) => board.grid.map((row) => row.map((t) => t?.kind));

describe('Board', () => {
  it('starts full, with no matches and at least one move', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const board = new Board(7, 7, createRng(seed));
      expect(board.tiles().length).toBe(49);
      expect(board.hasMove()).toBe(true);
      // A swap that makes no match is refused, so a fresh board has no match already.
      const grid = kinds(board);
      for (let r = 0; r < 7; r++) {
        for (let c = 0; c < 5; c++) {
          expect(grid[r][c] === grid[r][c + 1] && grid[r][c] === grid[r][c + 2]).toBe(false);
          expect(grid[c][r] === grid[c + 1][r] && grid[c][r] === grid[c + 2][r]).toBe(false);
        }
      }
    }
  });

  it('refuses swaps that make no match, and leaves the board as it was', () => {
    const board = boardFrom(['f i v', 'h w a', 'i v f']);
    const before = kinds(board);
    expect(board.trySwap({ r: 0, c: 0 }, { r: 0, c: 1 }).valid).toBe(false);
    expect(kinds(board)).toEqual(before);
  });

  it('refuses swaps between tiles that are not neighbours', () => {
    const board = boardFrom(['f i f f', 'h w a v', 'i v h w']);
    expect(board.trySwap({ r: 0, c: 0 }, { r: 0, c: 2 }).valid).toBe(false);
  });

  it('clears a match of three and counts the potions', () => {
    const board = boardFrom(['i f f w', 'f h a v', 'w v h a', 'h a w v']);
    const result = board.trySwap({ r: 0, c: 0 }, { r: 1, c: 0 });
    expect(result.valid).toBe(true);
    if (!result.valid) return;
    expect(result.steps[0].combo).toBe(1);
    expect(result.steps[0].counts.fire).toBe(3);
    expect(result.steps[0].cleared.map((c) => c.cell)).toEqual(
      expect.arrayContaining([
        { r: 0, c: 0 },
        { r: 0, c: 1 },
        { r: 0, c: 2 },
      ]),
    );
    expect(board.tiles().length).toBe(16);
  });

  it('turns a match of four into a volatile potion on the swapped cell', () => {
    const board = boardFrom(['f f i f', 'h w f v', 'w v h a', 'h a w v']);
    const result = board.trySwap({ r: 0, c: 2 }, { r: 1, c: 2 });
    expect(result.valid).toBe(true);
    if (!result.valid) return;
    const first = result.steps[0];
    expect(first.upgraded).toHaveLength(1);
    expect(first.upgraded[0].cell).toEqual({ r: 0, c: 2 });
    expect(first.upgraded[0].tile.special).toBe('volatile');
    expect(first.counts.fire).toBe(4);
    expect(first.cleared.filter((c) => c.cause === 'match')).toHaveLength(3);
  });

  it('turns a match of five into an elixir', () => {
    const board = boardFrom(['f f i f f', 'h w f v a', 'w v h a i', 'h a w v h']);
    const result = board.trySwap({ r: 0, c: 2 }, { r: 1, c: 2 });
    expect(result.valid).toBe(true);
    if (!result.valid) return;
    expect(result.steps[0].upgraded[0].tile.special).toBe('elixir');
  });

  it('turns an L shape into a volatile potion', () => {
    // Swapping the bottom-left fire up completes column 0 and row 2 at once.
    const l = boardFrom(['f h w a', 'f v a i', 'i f f v', 'f a w h']);
    const swap = l.trySwap({ r: 2, c: 0 }, { r: 3, c: 0 });
    expect(swap.valid).toBe(true);
    if (!swap.valid) return;
    expect(swap.steps[0].upgraded[0]?.tile.special).toBe('volatile');
    expect(swap.steps[0].counts.fire).toBe(5);
  });

  it('a volatile potion clears its row and column when matched', () => {
    const v = boardFrom(['h f f* i', 'a v i f', 'w a h v', 'v h a w']);
    const swap = v.trySwap({ r: 0, c: 3 }, { r: 1, c: 3 });
    expect(swap.valid).toBe(true);
    if (!swap.valid) return;
    const first = swap.steps[0];
    expect(first.triggered).toContain('volatile');
    const byVolatile = first.cleared.filter((c) => c.cause === 'volatile').map((c) => c.cell);
    // The rest of row 0 and all of column 2.
    expect(byVolatile).toEqual(
      expect.arrayContaining([
        { r: 0, c: 0 },
        { r: 1, c: 2 },
        { r: 2, c: 2 },
        { r: 3, c: 2 },
      ]),
    );
  });

  it('volatiles only fire diagonal lasers with the Starburst Core rule', () => {
    const layout = ['h f f* i', 'a v i f', 'w a h v', 'v h a w'];
    const diagonals = [
      { r: 1, c: 1 },
      { r: 2, c: 0 },
      { r: 1, c: 3 },
    ];
    for (const diagonalLasers of [false, true]) {
      const swap = boardFrom(layout, 1, { diagonalLasers }).trySwap({ r: 0, c: 3 }, { r: 1, c: 3 });
      expect(swap.valid).toBe(true);
      if (!swap.valid) return;
      const byVolatile = swap.steps[0].cleared.filter((c) => c.cause === 'volatile').map((c) => c.cell);
      for (const cell of diagonals) {
        expect(byVolatile.some((c) => c.r === cell.r && c.c === cell.c)).toBe(diagonalLasers);
      }
      expect(swap.steps[0].diagonalLasers).toBe(diagonalLasers);
    }
  });

  it('with the Kaleidoscope rule, a volatile is wild and matches any colour', () => {
    const layout = ['f f a h', 'w v i* a', 'h a w v'];
    // Swapping the frost volatile up next to two fire potions: only a match if it's wild.
    expect(boardFrom(layout).trySwap({ r: 0, c: 2 }, { r: 1, c: 2 }).valid).toBe(false);
    const swap = boardFrom(layout, 1, { wildVolatiles: true }).trySwap({ r: 0, c: 2 }, { r: 1, c: 2 });
    expect(swap.valid).toBe(true);
    if (!swap.valid) return;
    const first = swap.steps[0];
    const matched = first.cleared.filter((c) => c.cause === 'match').map((c) => c.cell);
    expect(matched).toEqual(
      expect.arrayContaining([
        { r: 0, c: 0 },
        { r: 0, c: 1 },
        { r: 0, c: 2 },
      ]),
    );
    // It's still a volatile: matching it sets off its lasers.
    expect(first.triggered).toContain('volatile');
  });

  it('a wild volatile between two colours completes both lines', () => {
    const board = boardFrom(['f f h i i', 'a w v* h a', 'w h a v w'], 1, { wildVolatiles: true });
    const swap = board.trySwap({ r: 0, c: 2 }, { r: 1, c: 2 });
    expect(swap.valid).toBe(true);
    if (!swap.valid) return;
    const matched = swap.steps[0].cleared.filter((c) => c.cause === 'match').map((c) => `${c.cell.r},${c.cell.c}`);
    expect(matched).toEqual(expect.arrayContaining(['0,0', '0,1', '0,2', '0,3', '0,4']));
  });

  it('webbed potions cannot be swapped or matched until a match next to them tears the web', () => {
    const board = boardFrom(['f f a w', 'h v f i', 'w a h v', 'v h w a']);
    // Web the fire at (1,2): moving it up would otherwise complete the top row.
    board.at({ r: 1, c: 2 })!.locked = true;
    expect(board.trySwap({ r: 0, c: 2 }, { r: 1, c: 2 }).valid).toBe(false);
    // A webbed potion also breaks a line it's in.
    const line = boardFrom(['f f a f', 'h v f i', 'w a h v']);
    line.at({ r: 0, c: 1 })!.locked = true;
    expect(line.trySwap({ r: 0, c: 2 }, { r: 1, c: 2 }).valid).toBe(false);
    // A match next to a web tears it off without clearing the potion.
    const tear = boardFrom(['f f a w', 'h v f i', 'w a h v']);
    const webbed = tear.at({ r: 1, c: 1 })!;
    webbed.locked = true;
    const swap = tear.trySwap({ r: 0, c: 2 }, { r: 1, c: 2 });
    expect(swap.valid).toBe(true);
    expect(webbed.locked).toBe(false);
  });

  it('lockTiles webs plain potions and keeps a move available', () => {
    const board = new Board(7, 7, createRng(5));
    const webbed = board.lockTiles(6);
    expect(webbed).toHaveLength(6);
    expect(board.tiles().filter((t) => t.tile.locked)).toHaveLength(6);
    expect(board.hasMove()).toBe(true);
  });

  it('lasered potions are counted, so their effects apply', () => {
    const swap = boardFrom(['h f f* i', 'a v i f', 'w a h v', 'v h a w']).trySwap({ r: 0, c: 3 }, { r: 1, c: 3 });
    if (!swap.valid) throw new Error('expected a valid swap');
    const first = swap.steps[0];
    // Every potion the laser took (e.g. the heal at row 0 and in column 2) is in the counts.
    const lasered = first.cleared.filter((c) => c.cause === 'volatile' && c.tile.kind === 'heal').length;
    expect(lasered).toBeGreaterThan(0);
    expect(first.counts.heal).toBeGreaterThanOrEqual(lasered);
  });

  it('matching 5 shuffles the board only with the Chaos Orb rule', () => {
    const layout = ['f f i f f', 'h w f v a', 'w v h a i', 'h a w v h'];
    const plain = boardFrom(layout).trySwap({ r: 0, c: 2 }, { r: 1, c: 2 });
    const chaos = boardFrom(layout, 1, { shuffleOnFive: true }).trySwap({ r: 0, c: 2 }, { r: 1, c: 2 });
    if (!plain.valid || !chaos.valid) throw new Error('expected valid swaps');
    expect(plain.chaosShuffle).toBe(false);
    expect(chaos.chaosShuffle).toBe(true);
    expect(chaos.reshuffle).not.toBeNull();
  });

  it('swapping an elixir clears every potion of the other kind', () => {
    const board = boardFrom(['h! f a v', 'f w f i', 'a i v f', 'w a h w']);
    const result = board.trySwap({ r: 0, c: 0 }, { r: 0, c: 1 });
    expect(result.valid).toBe(true);
    if (!result.valid) return;
    const first = result.steps[0];
    expect(first.counts.fire).toBe(4);
    expect(first.triggered).toEqual(['elixir']);
    // The elixir's own kind (heal) is not cleared beyond the elixir itself.
    expect(first.counts.heal).toBe(1);
  });

  it('matches splash the sludge next to them', () => {
    const board = boardFrom(['i f f w', 'f s a v', 'w v h a', 'h a w v']);
    const result = board.trySwap({ r: 0, c: 0 }, { r: 1, c: 0 });
    expect(result.valid).toBe(true);
    if (!result.valid) return;
    const splashed = result.steps[0].cleared.filter((c) => c.cause === 'splash');
    expect(splashed.map((c) => c.cell)).toEqual([{ r: 1, c: 1 }]);
  });

  it('sludge can be swapped when the potion moving into its place makes a match', () => {
    const board = boardFrom(['s f f w', 'f h a v', 'w v h a']);
    const result = board.trySwap({ r: 0, c: 0 }, { r: 1, c: 0 });
    expect(result.valid).toBe(true);
    if (!result.valid) return;
    // The fire potion completed the row; the sludge it swapped with was splashed by the match.
    const cleared = result.steps[0].cleared;
    expect(cleared.filter((c) => c.tile.kind === 'fire').length).toBe(3);
    expect(cleared.some((c) => c.tile.kind === 'sludge' && c.cause === 'splash')).toBe(true);
  });

  it('sludge cannot be swapped when nothing would match', () => {
    const board = boardFrom(['s f a w', 'h i f v', 'w v h a']);
    expect(board.trySwap({ r: 0, c: 0 }, { r: 1, c: 0 }).valid).toBe(false);
    expect(kinds(board)[0][0]).toBe('sludge');
    const two = boardFrom(['s s f', 'f h a', 'w v h']);
    expect(two.trySwap({ r: 0, c: 0 }, { r: 0, c: 1 }).valid).toBe(false);
  });

  it('an elixir swapped with sludge needs a match like any other swap', () => {
    const board = boardFrom(['s h! a w', 'f i v h', 'w v h a']);
    expect(board.trySwap({ r: 0, c: 0 }, { r: 0, c: 1 }).valid).toBe(false);
    expect(board.tiles().filter((t) => t.tile.kind === 'sludge')).toHaveLength(1);
  });

  it('finds moves that swap a potion into a sludge spot', () => {
    // The only match available: fire (1,0) into the sludge at (0,0) completes the top row.
    const board = boardFrom(['s f f', 'f h a', 'w v h']);
    expect(board.hasMove()).toBe(true);
    const move = board.findMove(() => 0);
    expect(move).toEqual([
      { r: 0, c: 0 },
      { r: 1, c: 0 },
    ]);
  });

  it('refills the board after every step, and reports cascades with rising combo numbers', () => {
    let cascades = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const board = new Board(7, 7, createRng(seed));
      // Find any valid swap and play it.
      outer: for (let r = 0; r < 7; r++) {
        for (let c = 0; c < 6; c++) {
          const result = board.trySwap({ r, c }, { r, c: c + 1 });
          if (!result.valid) continue;
          result.steps.forEach((step, i) => expect(step.combo).toBe(i + 1));
          if (result.steps.length > 1) cascades++;
          break outer;
        }
      }
      expect(board.tiles().length).toBe(49);
      expect(board.hasMove()).toBe(true);
    }
    expect(cascades).toBeGreaterThan(0);
  });

  it('finds a swap that really makes a match, for hints', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const board = new Board(7, 7, createRng(seed));
      const move = board.findMove(createRng(seed + 100));
      expect(move).not.toBeNull();
      expect(board.trySwap(move![0], move![1]).valid).toBe(true);
    }
  });

  it('drops favoured potions more often', () => {
    const share = (weights: Record<string, number>) => {
      let fire = 0;
      let total = 0;
      for (let seed = 1; seed <= 60; seed++) {
        const tiles = new Board(7, 7, createRng(seed), weights).tiles();
        fire += tiles.filter((t) => t.tile.kind === 'fire').length;
        total += tiles.length;
      }
      return fire / total;
    };
    const even = share({});
    const favoured = share({ fire: 2 });
    expect(even).toBeGreaterThan(0.12);
    expect(even).toBeLessThan(0.21);
    expect(favoured).toBeGreaterThan(even * 1.4);
  });

  it('turns potions into sludge and keeps a move available', () => {
    const board = new Board(7, 7, createRng(3));
    const changed = board.addSludge(5);
    expect(changed).toHaveLength(5);
    expect(board.tiles().filter((t) => t.tile.kind === 'sludge')).toHaveLength(5);
    expect(board.hasMove()).toBe(true);
  });

  it('every fall and spawn lands on the cell the tile now occupies', () => {
    const board = new Board(7, 7, createRng(11));
    for (let r = 0; r < 7; r++) {
      for (let c = 0; c < 6; c++) {
        const result = board.trySwap({ r, c }, { r, c: c + 1 });
        if (!result.valid) continue;
        const last = result.steps[result.steps.length - 1];
        if (result.reshuffle) return;
        for (const spawn of last.spawns) expect(board.at(spawn.cell)?.id).toBe(spawn.tile.id);
        for (const fall of last.falls) expect(board.at(fall.to)?.id).toBe(fall.id);
        return;
      }
    }
  });
});
