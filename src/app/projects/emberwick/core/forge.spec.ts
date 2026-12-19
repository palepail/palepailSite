import { ITEM_BY_ID } from './content';
import { itemAtLevel, levelPower } from './forge';
import { ECON, buy, buyInto, combine, combinePlan, newRun, sanitizeGhost, sellValue, snapshot } from './run';
import type { RunState } from './types';

function freshRun(): RunState {
  const run = newRun('descent', 'warden', 'test', 7);
  run.items = [];
  run.bench = [];
  return run;
}

describe('buying', () => {
  const offer = (run: RunState, id: string, price = 3) => {
    run.shop = [{ key: 1, id, price, sold: false, frozen: false, sale: false }];
    run.gold = 20;
  };

  it('puts an item in the backpack when there is room', () => {
    const run = freshRun();
    offer(run, 'censer');
    const res = buy(run, 1);
    expect(res.ok && res.placed).toBe(true);
    expect(run.items.map((i) => i.id)).toEqual(['censer']);
    expect(run.gold).toBe(17);
  });

  it('puts it straight on the bench when asked to, even with room in the backpack', () => {
    const run = freshRun();
    offer(run, 'censer');
    const res = buy(run, 1, undefined, true);
    expect(res.ok && !res.placed).toBe(true);
    expect(run.items).toEqual([]);
    expect(run.bench.map((b) => b.id)).toEqual(['censer']);
    expect(run.shop[0].sold).toBe(true);
  });

  it('refuses a bench purchase when the bench is full, and takes no gold', () => {
    const run = freshRun();
    for (let i = 0; i < ECON.benchSize; i++) run.bench.push({ uid: 50 + i, id: 'tinderbox' });
    offer(run, 'censer');
    expect(buy(run, 1, undefined, true)).toEqual({ ok: false, reason: 'space' });
    expect(run.gold).toBe(20);
    expect(run.shop[0].sold).toBe(false);
  });
});

describe('forging and fusion', () => {
  it('forges two copies at the same level, up to ★3', () => {
    expect(combinePlan('censer', 1, { id: 'censer' })).toEqual({ kind: 'forge', result: 'censer', lvl: 2 });
    expect(combinePlan('censer', 1, { id: 'censer', lvl: 2 })).toBeNull();
    expect(combinePlan('censer', 3, { id: 'censer', lvl: 3 })).toBeNull();
  });

  it('fuses recipe parts in either order, at the lower level', () => {
    expect(combinePlan('flame_fans', 2, { id: 'censer', lvl: 1 })).toEqual({ kind: 'fuse', result: 'brimstone_hook', lvl: 1 });
    expect(combinePlan('censer', 1, { id: 'flame_fans' })?.result).toBe('brimstone_hook');
    expect(combinePlan('censer', 1, { id: 'tinderbox' })).toBeNull();
  });

  it('forging keeps the target in place and removes the other copy', () => {
    const run = freshRun();
    run.items.push({ uid: 1, id: 'censer', x: 2, y: 1, rot: false });
    run.bench.push({ uid: 2, id: 'censer' });
    expect(combine(run, 2, 1).ok).toBe(true);
    expect(run.items).toEqual([{ uid: 1, id: 'censer', x: 2, y: 1, rot: false, lvl: 2 }]);
    expect(run.bench).toEqual([]);
  });

  it('fusing replaces both parts with the result where the target was', () => {
    const run = freshRun();
    run.items.push({ uid: 1, id: 'censer', x: 3, y: 1, rot: false }, { uid: 2, id: 'flame_fans', x: 4, y: 1, rot: false });
    const res = combine(run, 2, 1);
    expect(res.ok).toBe(true);
    expect(run.items.map((i) => [i.id, i.x, i.y])).toEqual([['brimstone_hook', 3, 1]]);
  });

  it('buys a shop copy straight into an owned item without needing room', () => {
    const run = freshRun();
    run.items.push({ uid: 1, id: 'censer', x: 2, y: 1, rot: false });
    run.cells = run.cells.map(() => false);
    run.shop = [{ key: 99, id: 'censer', price: 3, sale: false, sold: false, frozen: false }];
    run.gold = 5;
    expect(buyInto(run, 99, 1).ok).toBe(true);
    expect(run.gold).toBe(2);
    expect(run.items[0].lvl).toBe(2);
    expect(run.shop[0].sold).toBe(true);
  });

  it('a forged item sells for every copy in it', () => {
    expect(sellValue('censer', 1)).toBe(1);
    expect(sellValue('censer', 2)).toBe(3);
    expect(sellValue('censer', 3)).toBe(6);
  });

  it('scales damage and stacks but not durations or cooldowns', () => {
    const def = ITEM_BY_ID['hoar_hatchet'];
    const two = itemAtLevel(def, 2);
    const actions = two.effects![0].actions;
    const dmg = actions.find((a) => a.t === 'damage');
    const slow = actions.find((a) => a.t === 'status' && a.status === 'slow');
    expect(dmg && dmg.t === 'damage' ? dmg.amount : null).toBe(Math.round(4 * levelPower(2)));
    expect(slow && slow.t === 'status' ? slow.stacks : null).toBe(1.5);
  });

  it('ghost snapshots keep levels, and reject impossible ones', () => {
    const run = freshRun();
    run.items.push({ uid: 1, id: 'censer', x: 0, y: 0, rot: false, lvl: 2 });
    const ghost = snapshot(run);
    expect(sanitizeGhost(ghost)?.items[0].lvl).toBe(2);
    expect(sanitizeGhost({ ...ghost, items: [{ id: 'censer', x: 0, y: 0, rot: false, lvl: 4 }] })).toBeNull();
    expect(sanitizeGhost({ ...ghost, items: [{ id: 'spore_pouch', x: 0, y: 0, rot: false, lvl: 2 }] })).toBeNull();
  });
});
