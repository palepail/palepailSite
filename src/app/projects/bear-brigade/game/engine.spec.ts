import { BOSSES, SQUAD_Y, Upgrades, W } from './content';
import { BearBrigade } from './engine';
import { LevelPlan, gateIsGood, gateLabel, planLevel, resolveGates } from './level';

const NO_UPGRADES: Upgrades = { bears: 0, damage: 0, rate: 0 };

/** A level with nothing in it but what the test adds. */
function emptyPlan(extra: Partial<LevelPlan> = {}): LevelPlan {
  return { level: 1, length: 100000, items: [], boss: BOSSES[0], hpScale: 1, ...extra };
}

describe('Bear Brigade level plans', () => {
  it('are the same every time for a level, and get longer and harder', () => {
    expect(planLevel(3)).toEqual(planLevel(3));
    const one = planLevel(1);
    const five = planLevel(5);
    expect(five.length).toBeGreaterThan(one.length);
    expect(five.hpScale).toBeGreaterThan(one.hpScale);
    const enemies = (p: LevelPlan) => p.items.flatMap((i) => (i.kind === 'wave' ? i.enemies : []));
    expect(enemies(five).length).toBeGreaterThan(enemies(one).length);
    // Level 1 only has the starter critters.
    expect(new Set(enemies(one).map((e) => e.key))).toEqual(new Set(['squirrel', 'rabbit', 'hedgehog']));
  });

  it('mix waves, gates and honey pots, in order along the path', () => {
    const plan = planLevel(2);
    const kinds = new Set(plan.items.map((i) => i.kind));
    expect(kinds).toEqual(new Set(['wave', 'gates', 'pot']));
    const at = plan.items.map((i) => i.at);
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(at[at.length - 1]).toBeLessThan(plan.length);
  });

  it('make gate choices that are never a near-tie, scaled to the squad', () => {
    let leftBetter = 0;
    let rightBetter = 0;
    for (const bears of [8, 30, 120]) {
      for (let i = 0; i < 200; i++) {
        const rolls = [(i * 0.618) % 1, (i * 0.37) % 1, (i * 0.11) % 1];
        // ×2 against +N: N is the squad size scaled by 0.65–0.88 or 1.12–1.4.
        const g = resolveGates('addMul', rolls, bears);
        expect(g.left).toEqual({ kind: 'mul', value: 2 });
        const ratio = (g.right as { value: number }).value / Math.max(5, bears);
        expect(ratio < 0.92 || ratio > 1.08).toBe(true);
        expect(ratio).toBeGreaterThan(0.5);
        expect(ratio).toBeLessThan(1.5);
        if (ratio < 1) leftBetter++;
        else rightBetter++;
      }
    }
    // Either side can be the better one.
    expect(leftBetter).toBeGreaterThan(100);
    expect(rightBetter).toBeGreaterThan(100);
    // Flipping swaps the sides; shoot-up gates have a cap above the sure side.
    const shoot = resolveGates('shoot', [0.2, 0.5, 0.5], 40, true);
    expect(shoot.leftShootable).toBe(true);
    expect(shoot.leftMax).toBeGreaterThan((shoot.right as { value: number }).value);
    // Plans hold the style; the numbers come later from the live squad.
    const gates = planLevel(2).items.filter((i) => i.kind === 'gates');
    expect(gates.every((g) => 'style' in g)).toBe(true);
  });

  it('label gates', () => {
    expect(gateLabel({ kind: 'add', value: 5 })).toBe('+5');
    expect(gateLabel({ kind: 'add', value: -3 })).toBe('-3');
    expect(gateLabel({ kind: 'mul', value: 2 })).toBe('×2');
    expect(gateIsGood({ kind: 'div', value: 2 })).toBe(false);
    expect(gateIsGood({ kind: 'add', value: -3 })).toBe(false);
  });
});

describe('Bear Brigade engine', () => {
  it('starts with 5 bears plus upgrades, firing honey upward', () => {
    const game = new BearBrigade(emptyPlan(), { bears: 3, damage: 0, rate: 0 });
    expect(game.bears).toBe(8);
    for (let i = 0; i < 30; i++) game.step(1 / 60);
    expect(game.bullets.length).toBeGreaterThan(0);
    expect(game.bullets.every((b) => b.vy < 0)).toBe(true);
  });

  it('steers toward the target, staying on the path', () => {
    const game = new BearBrigade(emptyPlan(), NO_UPGRADES);
    game.targetX = 9999;
    for (let i = 0; i < 60; i++) game.step(1 / 60);
    expect(game.squadX).toBeGreaterThan(W - 40);
    expect(game.squadX).toBeLessThan(W);
  });

  it('shoots down critters for coins', () => {
    const game = new BearBrigade(
      emptyPlan({ items: [{ at: 0, kind: 'wave', enemies: [{ key: 'squirrel', x: W / 2, dy: 0 }] }] }),
      NO_UPGRADES,
    );
    for (let i = 0; i < 300 && game.kills === 0; i++) game.step(1 / 60);
    expect(game.kills).toBe(1);
    expect(game.coins).toBe(1);
    expect(game.bears).toBe(5);
  });

  it('critters that reach the squad knock bears out', () => {
    const game = new BearBrigade(emptyPlan(), NO_UPGRADES);
    // A badger right on top of the squad.
    game['spawnEnemy']('badger', game.squadX, SQUAD_Y);
    const events = game.step(1 / 60);
    expect(events).toContainEqual(expect.objectContaining({ type: 'bump', lost: 4 }));
    expect(game.bears).toBe(1);
  });

  it('applies the gate on the side the squad passes', () => {
    const game = new BearBrigade(
      emptyPlan({
        items: [{ at: 0, kind: 'gates', left: { kind: 'mul', value: 2 }, right: { kind: 'add', value: -3 }, leftShootable: false, rightShootable: true }],
      }),
      NO_UPGRADES,
    );
    game.targetX = 0;
    for (let i = 0; i < 60 * 12 && game.gates.length + (game.distance < 1 ? 1 : 0) > 0; i++) game.step(1 / 60);
    expect(game.gates.length).toBe(0);
    expect(game.bears).toBe(10);
  });

  it('shooting a negative gate counts it up', () => {
    const game = new BearBrigade(
      emptyPlan({
        items: [{ at: 0, kind: 'gates', left: { kind: 'add', value: 3 }, right: { kind: 'add', value: -4 }, leftShootable: false, rightShootable: true }],
      }),
      NO_UPGRADES,
    );
    game.targetX = W; // stand on (and shoot) the right side
    let before = 0;
    for (let i = 0; i < 60 * 12; i++) {
      if (game.gates.length) before = (game.gates[0].right.op as { value: number }).value;
      game.step(1 / 60);
      if (!game.gates.length && game.distance > 10) break;
    }
    expect(before).toBeGreaterThan(-4);
    expect(game.bears).toBe(5 + before);
  });

  it('honey pots give their reward when broken', () => {
    const game = new BearBrigade(emptyPlan({ items: [{ at: 0, kind: 'pot', x: W / 2, hp: 5, reward: 'bears' }] }), NO_UPGRADES);
    const events = [];
    for (let i = 0; i < 60 * 6; i++) events.push(...game.step(1 / 60));
    expect(events.some((e) => e.type === 'pot')).toBe(true);
    expect(game.bears).toBe(9);
  });

  it('beating the boss wins the level; losing every bear loses it', () => {
    const win = new BearBrigade(emptyPlan({ length: 10 }), { bears: 20, damage: 10, rate: 10 });
    win.boss = null;
    let events: string[] = [];
    for (let i = 0; i < 60 * 120 && win.state === 'playing'; i++) events.push(...win.step(1 / 60).map((e) => e.type));
    expect(events).toContain('boss');
    expect(win.state).toBe('won');
    expect(win.coins).toBeGreaterThanOrEqual(35);

    const lose = new BearBrigade(emptyPlan(), NO_UPGRADES);
    lose.bears = 1;
    lose['spawnEnemy']('wolf', lose.squadX, SQUAD_Y);
    events = lose.step(1 / 60).map((e) => e.type);
    expect(events).toContain('lost');
    expect(lose.state).toBe('lost');
  });

  it('critters that slip past raid the honey stash, and an empty stash loses the level', () => {
    const game = new BearBrigade(emptyPlan(), NO_UPGRADES);
    game.targetX = 0;
    for (let i = 0; i < 30; i++) game.step(1 / 60);
    game.coins = 20;
    // A badger well clear of the squad, just past its line: it takes 16% of the stash and
    // steals 3× its 4-coin bounty.
    game['spawnEnemy']('badger', W - 20, SQUAD_Y + 60);
    const events = game.step(1 / 60);
    expect(events).toContainEqual(expect.objectContaining({ type: 'leak', amount: 16, coins: 12 }));
    expect(game.stash).toBe(84);
    expect(game.coins).toBe(8);
    expect(game.bears).toBe(5);
    game.stash = 4;
    game['spawnEnemy']('squirrel', W - 20, SQUAD_Y + 60);
    expect(game.step(1 / 60)).toContainEqual({ type: 'lost', reason: 'stash' });
    expect(game.state).toBe('lost');
  });

  it('bears beyond the ones on screen make each shot hit harder', () => {
    const game = new BearBrigade(emptyPlan(), NO_UPGRADES);
    const base = game.shotDamage;
    game.bears = 96;
    expect(game.formation().length).toBe(48);
    expect(game.shotDamage).toBeCloseTo(base * 2, 5);
  });
});
