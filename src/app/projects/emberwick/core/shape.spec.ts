import { describe, expect, it } from 'vitest';
import { ITEMS, ITEM_BY_ID } from './content';
import { GHOST_VERSION, canPlace, cellIndex, cellsOf, findSpot, ghostRoundKey, migrateGrid, itemArea, itemDims, newRun, nextRot, orientations, place, sanitizeGhost, shapeCells, snapshot, turnsOf } from './run';

const cells = (id: string, rot: number) => shapeCells(id, rot).map((c) => c.join(',')).sort();

describe('item shapes', () => {
  it('reads a shape as the cells it covers', () => {
    // The pry bar is an L: ['##', '#.']
    expect(ITEM_BY_ID['pry_bar'].shape).toEqual(['##', '#.']);
    expect(cells('pry_bar', 0)).toEqual(['0,0', '0,1', '1,0']);
    expect(itemArea('pry_bar')).toBe(3);
    expect(itemArea('censer')).toBe(2);
  });

  it('turns an L four different ways, a bar two and a square one', () => {
    expect(orientations('pry_bar')).toEqual([0, 1, 2, 3]);
    expect(cells('pry_bar', 1)).toEqual(['0,0', '1,0', '1,1']);
    expect(cells('pry_bar', 2)).toEqual(['0,1', '1,0', '1,1']);
    expect(cells('pry_bar', 3)).toEqual(['0,0', '0,1', '1,1']);
    expect(orientations('censer')).toEqual([0, 1]);
    expect(orientations('mire_grimoire')).toEqual([0]);
    expect(nextRot('pry_bar', 3)).toBe(0);
    expect(nextRot('censer', 1)).toBe(0);
    // A bar turned twice looks the same as not turned: the next turn is still the sideways one.
    expect(nextRot('censer', 2)).toBe(1);
  });

  it('swaps width and height on odd turns', () => {
    expect(itemDims('rampart_maul', 0)).toEqual([2, 3]);
    expect(itemDims('rampart_maul', 1)).toEqual([3, 2]);
    expect(itemDims('rampart_maul', 2)).toEqual([2, 3]);
  });

  it('still understands the booleans older saves hold', () => {
    expect(turnsOf(false)).toBe(0);
    expect(turnsOf(true)).toBe(1);
    expect(itemDims('censer', true)).toEqual([2, 1]);
  });

  it('lets another item sit in the notch of an L', () => {
    const run = newRun('descent', 'warden', 'T', 1);
    run.items = [];
    run.cells.fill(true);
    run.items.push({ uid: 1, id: 'pry_bar', x: 0, y: 0, rot: 0 });
    // The L leaves (1,1) free.
    expect(cellsOf(run.items[0])).not.toContain(cellIndex(1, 1));
    expect(canPlace(run, 'tinderbox', 1, 1, 0)).toBe(true);
    expect(canPlace(run, 'tinderbox', 1, 0, 0)).toBe(false);
  });

  it('only fits a shape where every one of its cells is open', () => {
    const run = newRun('descent', 'warden', 'T', 1);
    run.items = [];
    run.cells.fill(false);
    for (const [x, y] of [[0, 0], [1, 0], [1, 1]]) run.cells[cellIndex(x, y)] = true;
    expect(canPlace(run, 'pry_bar', 0, 0, 0)).toBe(false);
    expect(canPlace(run, 'pry_bar', 0, 0, 1)).toBe(true);
    expect(findSpot(run, 'pry_bar')).toEqual({ x: 0, y: 0, rot: 1 });
  });

  it('keeps the turn through a saved rival build', () => {
    const run = newRun('descent', 'warden', 'T', 1);
    run.items = [];
    run.cells.fill(true);
    run.items.push({ uid: 1, id: 'pry_bar', x: 2, y: 1, rot: 0 });
    expect(place(run, 1, 2, 1, 2)).toBe(true);
    const ghost = sanitizeGhost(snapshot(run));
    expect(ghost?.items).toEqual([{ id: 'pry_bar', x: 2, y: 1, rot: 2 }]);
    // A turn that is not 0–3 is read as unturned rather than trusted.
    expect(sanitizeGhost({ ...snapshot(run), items: [{ id: 'pry_bar', x: 2, y: 1, rot: 9 }] })?.items[0].rot).toBe(0);
  });

  it('gives every shaped item a shape that matches its box', () => {
    const shaped = ITEMS.filter((i) => i.shape);
    expect(shaped.length).toBeGreaterThan(10);
    for (const item of shaped) {
      expect(item.shape!.length).toBe(item.size[1]);
      for (const row of item.shape!) expect(row.length).toBe(item.size[0]);
    }
  });
});

describe('the bigger backpack', () => {
  it('starts with a 3×3 block in the middle of a 9×6 grid', () => {
    const run = newRun('descent', 'warden', 'T', 1);
    expect(run.cells.length).toBe(54);
    const open = run.cells.map((c, i) => (c ? i : -1)).filter((i) => i >= 0);
    expect(open).toEqual([1, 2, 3].flatMap((y) => [3, 4, 5].map((x) => cellIndex(x, y))));
  });

  it('moves a run saved on the old 7×5 grid across, keeping every item on open cells', () => {
    const run = newRun('descent', 'warden', 'T', 1);
    // What an old save looked like: 35 cells, the block at x 2–4, y 1–3, plus one bought cell.
    const old = new Array<boolean>(35).fill(false);
    for (let y = 1; y <= 3; y++) for (let x = 2; x <= 4; x++) old[y * 7 + x] = true;
    old[2 * 7 + 5] = true;
    run.cells = old;
    run.items = [
      { uid: 1, id: 'censer', x: 2, y: 1, rot: false },
      { uid: 2, id: 'tinderbox', x: 5, y: 2, rot: false },
    ];
    expect(migrateGrid(run)).toBe(true);
    expect(run.cells.length).toBe(54);
    expect(run.cells.filter(Boolean).length).toBe(10);
    expect(run.items.map((i) => [i.x, i.y])).toEqual([[3, 1], [6, 2]]);
    for (const item of run.items) for (const c of cellsOf(item)) expect(run.cells[c]).toBe(true);
    // Already on the new grid: left alone.
    expect(migrateGrid(run)).toBe(true);
    expect(run.items[0].x).toBe(3);
  });

  it('refuses a save whose backpack is neither size', () => {
    const run = newRun('descent', 'warden', 'T', 1);
    run.cells = new Array<boolean>(12).fill(true);
    expect(migrateGrid(run)).toBe(false);
  });
});

describe('rival build versions', () => {
  it('stores version and round as one number', () => {
    expect(GHOST_VERSION).toBeGreaterThan(0);
    expect(ghostRoundKey(7, 1)).toBe(107);
    expect(ghostRoundKey(7, 2)).toBe(207);
    // Builds from before versions were stored under the bare round, which no key ever equals.
    for (let round = 1; round <= 99; round++) expect(ghostRoundKey(round)).toBeGreaterThan(99);
  });

  it('never gives two versions or two rounds the same key', () => {
    const keys = new Set<number>();
    for (let v = 0; v <= 9; v++) for (let round = 1; round <= 99; round++) keys.add(ghostRoundKey(round, v)!);
    expect(keys.size).toBe(990);
    expect(Math.max(...keys)).toBeLessThanOrEqual(999);
  });

  it('refuses rounds it cannot store', () => {
    expect(ghostRoundKey(0)).toBeNull();
    expect(ghostRoundKey(100)).toBeNull();
    expect(ghostRoundKey(2.5)).toBeNull();
  });
});
