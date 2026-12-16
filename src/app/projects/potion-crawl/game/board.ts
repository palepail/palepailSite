import { Rng, shuffled } from './rng';

/** The six potions. Each does something different in battle (see run.ts). */
export const POTION_KINDS = ['fire', 'frost', 'venom', 'heal', 'ward', 'arcane'] as const;
export type PotionKind = (typeof POTION_KINDS)[number];
/** Sludge is junk enemies drop on the board: it never matches, and clears when a match touches it. */
export type TileKind = PotionKind | 'sludge';
/**
 * volatile: made by matching 4 (or an L/T shape); clears its whole row and column when it goes.
 * elixir: made by matching 5 in a line; clears every potion of its colour when it goes, or of the
 * other potion's colour when swapped with it.
 */
export type Special = 'none' | 'volatile' | 'elixir';

export interface Tile {
  id: number;
  kind: TileKind;
  special: Special;
  /**
   * Webbed by a spider: can't be swapped and doesn't match. A match next to it tears the web;
   * lasers and elixirs still clear it.
   */
  locked?: boolean;
}

export interface Cell {
  r: number;
  c: number;
}

export type ClearCause = 'match' | 'volatile' | 'elixir' | 'splash';

export interface ClearedTile {
  cell: Cell;
  tile: Tile;
  cause: ClearCause;
}

export interface Move {
  id: number;
  from: Cell;
  to: Cell;
}

export interface Spawn {
  tile: Tile;
  cell: Cell;
  /** The row it falls from: negative, above the board. */
  fromRow: number;
}

export type KindCounts = Record<PotionKind, number>;

/** One round of clearing, falling and refilling. A swap produces one step per cascade. */
export interface Step {
  /** 1 for the swap's own matches, 2 for the first cascade, and so on. */
  combo: number;
  cleared: ClearedTile[];
  /** Tiles that became specials where a big match was made (they stay on the board). */
  upgraded: { cell: Cell; tile: Tile }[];
  falls: Move[];
  spawns: Spawn[];
  /** Potions used up this step, by kind, including the ones that became specials. */
  counts: KindCounts;
  /** Specials that went off this step. */
  triggered: Special[];
  /** Volatiles also fired diagonal lasers (Starburst Core). */
  diagonalLasers: boolean;
}

export type SwapResult =
  | { valid: false }
  | {
      valid: true;
      steps: Step[];
      reshuffle: Move[] | null;
      /** The reshuffle came from matching 5 (Chaos Orb), not from running out of moves. */
      chaosShuffle: boolean;
    };

/** Rule changes from relics. Everything is off by default. */
export interface BoardRules {
  /** Volatiles also clear both diagonals through them. */
  diagonalLasers?: boolean;
  /** Making a match of 5 reshuffles the board once the swap has resolved. */
  shuffleOnFive?: boolean;
  /** Volatiles are rainbow wildcards: they match with any potion around them. */
  wildVolatiles?: boolean;
}

/** How likely each potion is to drop in, relative to the others. Missing kinds count as 1. */
export type DropWeights = Partial<Record<PotionKind, number>>;

export function emptyCounts(): KindCounts {
  return { fire: 0, frost: 0, venom: 0, heal: 0, ward: 0, arcane: 0 };
}

const key = (cell: Cell) => cell.r * 100 + cell.c;

export class Board {
  readonly grid: (Tile | null)[][];
  private nextId = 1;

  constructor(
    readonly rows: number,
    readonly cols: number,
    private readonly rng: Rng,
    private readonly weights: DropWeights = {},
    readonly rules: BoardRules = {},
  ) {
    this.grid = Array.from({ length: rows }, () => Array<Tile | null>(cols).fill(null));
    this.fillWithoutMatches();
    if (!this.hasMove()) this.reshuffle();
  }

  at(cell: Cell): Tile | null {
    return this.grid[cell.r]?.[cell.c] ?? null;
  }

  inBounds(cell: Cell): boolean {
    return cell.r >= 0 && cell.r < this.rows && cell.c >= 0 && cell.c < this.cols;
  }

  static adjacent(a: Cell, b: Cell): boolean {
    return Math.abs(a.r - b.r) + Math.abs(a.c - b.c) === 1;
  }

  /** Every tile with its cell, top-left first. */
  tiles(): { cell: Cell; tile: Tile }[] {
    const all: { cell: Cell; tile: Tile }[] = [];
    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        const tile = this.grid[r][c];
        if (tile) all.push({ cell: { r, c }, tile });
      }
    }
    return all;
  }

  /**
   * Swaps two neighbouring tiles. A swap that makes no match (and isn't an elixir swap) is undone
   * and reported as invalid. Otherwise all matches, specials and cascades are resolved, and the
   * board is reshuffled if no move is left. Sludge can be swapped with a potion when the potion
   * makes a match in its new spot; two sludge can't be swapped with each other.
   */
  trySwap(a: Cell, b: Cell): SwapResult {
    const first = this.at(a);
    const second = this.at(b);
    if (!first || !second || !Board.adjacent(a, b)) return { valid: false };
    if (first.kind === 'sludge' && second.kind === 'sludge') return { valid: false };
    if (first.locked || second.locked) return { valid: false };

    this.swapTiles(a, b);
    let initial: Map<number, ClearedTile> | null = null;
    if (Board.isElixirSwap(first, second)) {
      // After the swap, `first` sits at b and `second` at a.
      initial = this.elixirSwapClears(b, first, a, second);
    } else if (this.findGroups().length === 0) {
      this.swapTiles(a, b);
      return { valid: false };
    }

    const steps = this.resolve([a, b], initial);
    const chaosShuffle =
      !!this.rules.shuffleOnFive && steps.some((step) => step.upgraded.some((u) => u.tile.special === 'elixir'));
    const reshuffle = chaosShuffle || !this.hasMove() ? this.reshuffle() : null;
    return { valid: true, steps, reshuffle, chaosShuffle };
  }

  /** Turns up to `count` plain potions into sludge. Returns the tiles that changed. */
  addSludge(count: number): { cell: Cell; tile: Tile }[] {
    const candidates = this.tiles().filter(({ tile }) => tile.kind !== 'sludge' && tile.special === 'none');
    const changed = shuffled(this.rng, candidates).slice(0, count);
    for (const { cell } of changed) {
      const tile: Tile = { id: this.nextId++, kind: 'sludge', special: 'none' };
      this.grid[cell.r][cell.c] = tile;
    }
    const result = changed.map(({ cell }) => ({ cell, tile: this.grid[cell.r][cell.c]! }));
    // Sludge can leave the board without a move; tidy up so play can continue.
    if (!this.hasMove()) this.reshuffle();
    return result;
  }

  /** Webs up to `count` plain potions so they can't be swapped or matched. Returns them. */
  lockTiles(count: number): { cell: Cell; tile: Tile }[] {
    const candidates = this.tiles().filter(({ tile }) => tile.kind !== 'sludge' && tile.special === 'none' && !tile.locked);
    const changed = shuffled(this.rng, candidates).slice(0, count);
    for (const { tile } of changed) tile.locked = true;
    if (!this.hasMove()) this.reshuffle();
    return changed;
  }

  /** Whether any swap would make a match. */
  hasMove(): boolean {
    return this.validMoves(true).length > 0;
  }

  /** A swap that would make a match, picked at random (for hints), or null if there's none. */
  findMove(random: () => number = Math.random): [Cell, Cell] | null {
    const moves = this.validMoves(false);
    return moves.length ? moves[Math.floor(random() * moves.length)] : null;
  }

  private validMoves(firstOnly: boolean): [Cell, Cell][] {
    const moves: [Cell, Cell][] = [];
    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        for (const next of [{ r, c: c + 1 }, { r: r + 1, c }]) {
          if (!this.inBounds(next)) continue;
          const a = this.grid[r][c];
          const b = this.grid[next.r][next.c];
          if (!a || !b || (a.kind === 'sludge' && b.kind === 'sludge') || a.locked || b.locked) continue;
          let works = Board.isElixirSwap(a, b);
          if (!works) {
            this.swapTiles({ r, c }, next);
            works = this.findGroups().length > 0;
            this.swapTiles({ r, c }, next);
          }
          if (works) {
            moves.push([{ r, c }, next]);
            if (firstOnly) return moves;
          }
        }
      }
    }
    return moves;
  }

  /** Rearranges the tiles so there's no match and at least one move. Returns the moves. */
  reshuffle(): Move[] {
    const before = this.tiles();
    const cells = before.map(({ cell }) => cell);
    for (let attempt = 0; attempt < 200; attempt++) {
      const order = shuffled(this.rng, before.map(({ tile }) => tile));
      cells.forEach((cell, i) => (this.grid[cell.r][cell.c] = order[i]));
      if (this.findGroups().length === 0 && this.hasMove()) break;
      if (attempt === 199) {
        // Very crowded with sludge: start fresh potions in the same places.
        this.fillWithoutMatches();
      }
    }
    const where = new Map(this.tiles().map(({ cell, tile }) => [tile.id, cell]));
    return before
      .filter(({ tile }) => where.has(tile.id))
      .map(({ cell, tile }) => ({ id: tile.id, from: cell, to: where.get(tile.id)! }));
  }

  // --- Internals -----------------------------------------------------------------------------

  private newPotion(): Tile {
    const total = POTION_KINDS.reduce((sum, kind) => sum + (this.weights[kind] ?? 1), 0);
    let roll = this.rng() * total;
    const kind = POTION_KINDS.find((k) => (roll -= this.weights[k] ?? 1) < 0) ?? POTION_KINDS[POTION_KINDS.length - 1];
    return { id: this.nextId++, kind, special: 'none' };
  }

  private fillWithoutMatches(): void {
    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        let tile: Tile;
        do {
          tile = this.newPotion();
        } while (
          (c >= 2 && this.grid[r][c - 1]?.kind === tile.kind && this.grid[r][c - 2]?.kind === tile.kind) ||
          (r >= 2 && this.grid[r - 1][c]?.kind === tile.kind && this.grid[r - 2][c]?.kind === tile.kind)
        );
        this.grid[r][c] = tile;
      }
    }
  }

  private swapTiles(a: Cell, b: Cell): void {
    const tile = this.grid[a.r][a.c];
    this.grid[a.r][a.c] = this.grid[b.r][b.c];
    this.grid[b.r][b.c] = tile;
  }

  /** With the Kaleidoscope rule, volatiles are wild: they count as any potion when matching. */
  private isWild(tile: Tile | null): boolean {
    return !!tile && !!this.rules.wildVolatiles && tile.special === 'volatile' && tile.kind !== 'sludge';
  }

  /**
   * Runs of 3+ matching potions, merged into groups where they cross (L and T shapes). A wild
   * volatile joins the run on either side of it, so it can complete two different colours at once.
   */
  private findGroups(): { cells: Cell[]; longest: Cell[]; crossed: boolean; kind: PotionKind }[] {
    const runs: { cells: Cell[]; horizontal: boolean; kind: PotionKind }[] = [];
    const scan = (horizontal: boolean) => {
      const outer = horizontal ? this.rows : this.cols;
      const inner = horizontal ? this.cols : this.rows;
      for (let o = 0; o < outer; o++) {
        const line = Array.from({ length: inner }, (_, n): Cell => (horizontal ? { r: o, c: n } : { r: n, c: o }));
        const found: { start: number; end: number; kind: PotionKind }[] = [];
        for (let i = 0; i < inner; i++) {
          // The longest run starting here: wilds fit anything, everything else must share a kind.
          let kind: PotionKind | null = null;
          let j = i;
          for (; j < inner; j++) {
            const tile = this.at(line[j]);
            if (!tile || tile.kind === 'sludge' || tile.locked) break;
            if (this.isWild(tile)) continue;
            if (kind === null) kind = tile.kind;
            else if (tile.kind !== kind) break;
          }
          if (kind && j - i >= 3 && !found.some((f) => f.kind === kind && f.start <= i && f.end >= j)) {
            found.push({ start: i, end: j, kind });
          }
        }
        for (const f of found) runs.push({ cells: line.slice(f.start, f.end), horizontal, kind: f.kind });
      }
    };
    scan(true);
    scan(false);

    // Union runs of the same kind that share a cell.
    const groups: { runs: typeof runs; cells: Map<number, Cell>; kind: PotionKind }[] = [];
    for (const run of runs) {
      const touching = groups.filter((g) => g.kind === run.kind && run.cells.some((cell) => g.cells.has(key(cell))));
      const merged = { runs: [run], cells: new Map(run.cells.map((cell) => [key(cell), cell])), kind: run.kind };
      for (const g of touching) {
        merged.runs.push(...g.runs);
        g.cells.forEach((cell, k) => merged.cells.set(k, cell));
        groups.splice(groups.indexOf(g), 1);
      }
      groups.push(merged);
    }
    return groups.map((g) => {
      const longest = g.runs.reduce((a, b) => (b.cells.length > a.cells.length ? b : a)).cells;
      return {
        cells: [...g.cells.values()],
        longest,
        crossed: g.runs.some((r) => r.horizontal) && g.runs.some((r) => !r.horizontal),
        kind: g.kind,
      };
    });
  }

  /**
   * An elixir swapped with a potion goes off without needing a match. Swapped with sludge it's
   * just a normal swap (it would otherwise wipe every sludge off the board).
   */
  private static isElixirSwap(a: Tile, b: Tile): boolean {
    return (a.special === 'elixir' || b.special === 'elixir') && a.kind !== 'sludge' && b.kind !== 'sludge';
  }

  /** What swapping an elixir clears: every potion of the other's kind (or everything, for two). */
  private elixirSwapClears(cellA: Cell, tileA: Tile, cellB: Cell, tileB: Tile): Map<number, ClearedTile> {
    const clears = new Map<number, ClearedTile>();
    const both = tileA.special === 'elixir' && tileB.special === 'elixir';
    const targetKind = tileA.special === 'elixir' ? tileB.kind : tileA.kind;
    for (const { cell, tile } of this.tiles()) {
      if (both ? tile.kind !== 'sludge' : tile.kind === targetKind) {
        clears.set(key(cell), { cell, tile, cause: 'elixir' });
      }
    }
    for (const [cell, tile] of [
      [cellA, tileA],
      [cellB, tileB],
    ] as const) {
      if (tile.special === 'elixir') clears.set(key(cell), { cell, tile, cause: 'elixir' });
    }
    return clears;
  }

  private resolve(swapped: Cell[], initial: Map<number, ClearedTile> | null): Step[] {
    const steps: Step[] = [];
    for (let combo = 1; combo < 50; combo++) {
      const clears = new Map<number, ClearedTile>(initial ?? []);
      const upgraded: { cell: Cell; tile: Tile }[] = [];
      const protectedCells = new Set<number>();
      const counts = emptyCounts();

      if (!initial) {
        const groups = this.findGroups();
        if (groups.length === 0) break;
        for (const group of groups) {
          const special: Special =
            group.longest.length >= 5 ? 'elixir' : group.longest.length === 4 || group.crossed ? 'volatile' : 'none';
          let home: Cell | undefined;
          if (special !== 'none') {
            const preferred = combo === 1 ? swapped.filter((s) => group.cells.some((g) => key(g) === key(s))) : [];
            const middle = group.longest[Math.floor(group.longest.length / 2)];
            home = [...preferred, middle, ...group.cells].find(
              (cell) => this.at(cell)!.special === 'none' && !protectedCells.has(key(cell)),
            );
          }
          for (const cell of group.cells) {
            if (home && key(cell) === key(home)) continue;
            clears.set(key(cell), { cell, tile: this.at(cell)!, cause: 'match' });
          }
          if (home) {
            const tile = this.at(home)!;
            counts[tile.kind as PotionKind]++;
            tile.special = special;
            protectedCells.add(key(home));
            clears.delete(key(home));
            upgraded.push({ cell: home, tile });
          }
        }
      }
      // The elixirs swapped have already gone off (that's what `initial` is).
      const triggered: Special[] = [];
      const spent = new Set<number>();
      if (initial) {
        for (const { tile, cell } of initial.values()) {
          if (tile.special === 'elixir' && swapped.some((s) => key(s) === key(cell))) {
            spent.add(tile.id);
            triggered.push('elixir');
          }
        }
      }
      initial = null;

      // Specials going off clear more, which can set off further specials.
      const queue = [...clears.values()];
      while (queue.length) {
        const { cell, tile } = queue.shift()!;
        if (tile.special === 'none' || tile.kind === 'sludge' || spent.has(tile.id)) continue;
        triggered.push(tile.special);
        const extra: Cell[] = [];
        if (tile.special === 'volatile') {
          for (let c = 0; c < this.cols; c++) extra.push({ r: cell.r, c });
          for (let r = 0; r < this.rows; r++) extra.push({ r, c: cell.c });
          if (this.rules.diagonalLasers) {
            for (let d = -Math.max(this.rows, this.cols); d <= Math.max(this.rows, this.cols); d++) {
              for (const diag of [
                { r: cell.r + d, c: cell.c + d },
                { r: cell.r + d, c: cell.c - d },
              ]) {
                if (this.inBounds(diag)) extra.push(diag);
              }
            }
          }
        } else {
          extra.push(...this.tiles().filter((t) => t.tile.kind === tile.kind).map((t) => t.cell));
        }
        for (const next of extra) {
          const nextTile = this.at(next);
          if (!nextTile || clears.has(key(next)) || protectedCells.has(key(next))) continue;
          const entry: ClearedTile = { cell: next, tile: nextTile, cause: tile.special };
          clears.set(key(next), entry);
          queue.push(entry);
        }
      }

      // Matches splash the sludge next to them, and tear webs off neighbouring potions.
      for (const { cell, cause } of [...clears.values()]) {
        if (cause !== 'match') continue;
        for (const near of [
          { r: cell.r - 1, c: cell.c },
          { r: cell.r + 1, c: cell.c },
          { r: cell.r, c: cell.c - 1 },
          { r: cell.r, c: cell.c + 1 },
        ]) {
          const tile = this.at(near);
          if (tile?.kind === 'sludge' && !clears.has(key(near))) {
            clears.set(key(near), { cell: near, tile, cause: 'splash' });
          } else if (tile?.locked && !clears.has(key(near))) {
            tile.locked = false;
          }
        }
      }

      const cleared = [...clears.values()];
      for (const { cell, tile } of cleared) {
        if (tile.kind !== 'sludge') counts[tile.kind]++;
        this.grid[cell.r][cell.c] = null;
      }
      const { falls, spawns } = this.collapse();
      steps.push({ combo, cleared, upgraded, falls, spawns, counts, triggered, diagonalLasers: !!this.rules.diagonalLasers });
    }
    return steps;
  }

  /** Drops tiles into gaps and fills the top with new potions. */
  private collapse(): { falls: Move[]; spawns: Spawn[] } {
    const falls: Move[] = [];
    const spawns: Spawn[] = [];
    for (let c = 0; c < this.cols; c++) {
      let write = this.rows - 1;
      for (let r = this.rows - 1; r >= 0; r--) {
        const tile = this.grid[r][c];
        if (!tile) continue;
        if (write !== r) {
          this.grid[write][c] = tile;
          this.grid[r][c] = null;
          falls.push({ id: tile.id, from: { r, c }, to: { r: write, c } });
        }
        write--;
      }
      const missing = write + 1;
      for (let r = write; r >= 0; r--) {
        const tile = this.newPotion();
        this.grid[r][c] = tile;
        spawns.push({ tile, cell: { r, c }, fromRow: r - missing });
      }
    }
    return { falls, spawns };
  }
}
