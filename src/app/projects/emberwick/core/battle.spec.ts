import { Battle } from './battle';
import { BATTLE, BattleEvent, Effect, Source, Stats, UnitBuild } from './types';

const ZERO: Stats = {
  maxHp: 100,
  attack: 0,
  armor: 0,
  haste: 0,
  crit: 0,
  critDmg: 0,
  lifesteal: 0,
  dodge: 0,
  regen: 0,
  potency: 0,
  thorns: 0,
  barrier: 0,
};

let keys = 0;
const source = (cooldown: number | undefined, effects: Effect[]): Source => {
  const key = `item:${keys++}`;
  return { key, id: key, name: key, type: 'item', cooldown, effects };
};
const unit = (stats: Partial<Stats>, sources: Source[] = []): UnitBuild => ({
  name: 'u',
  visual: 'rat',
  stats: { ...ZERO, ...stats },
  sources,
});

function fight(a: UnitBuild, b: UnitBuild) {
  const battle = new Battle([a], [b], 1);
  const events: BattleEvent[] = [];
  for (let guard = 0; !battle.done && guard < 5000; guard++) events.push(...battle.step());
  return { battle, events };
}

describe('Emberwick sudden death', () => {
  it('starts at 30 seconds and ends a fight neither side can win', () => {
    const { battle, events } = fight(unit({ maxHp: 5000 }), unit({ maxHp: 5000 }));
    const first = events.find((e) => e.e === 'fatigue');
    expect(first?.t).toBeCloseTo(BATTLE.fatigueStart);
    expect(battle.done).toBe(true);
    expect(battle.time).toBeLessThan(BATTLE.maxTime - 5);
  });

  it('gives the win to the player when both fall in the same instant', () => {
    const { battle } = fight(unit({ maxHp: 300 }), unit({ maxHp: 300 }));
    expect(battle.units.every((u) => u.hp <= 0)).toBe(true);
    expect(battle.winner).toBe(0);
  });

  it('hurts more every pulse, as a growing share of each unit\'s own health', () => {
    const { events } = fight(unit({ maxHp: 1000 }), unit({ maxHp: 100000 }));
    const hits = (uid: number) =>
      events.filter((e) => e.e === 'damage' && e.kind === 'fatigue' && e.uid === uid).map((e) => (e as { amount: number }).amount);
    const small = hits(0);
    const big = hits(10);
    // level² × 2, plus 2% of maximum health per level
    expect(small.slice(0, 3)).toEqual([2 + 20, 8 + 40, 18 + 60]);
    expect(big.slice(0, 3)).toEqual([2 + 2000, 8 + 4000, 18 + 6000]);
    for (let i = 1; i < small.length; i++) expect(small[i]).toBeGreaterThan(small[i - 1]);
  });

  it('cannot be out-healed: healing fades to nothing', () => {
    const regen = unit({ maxHp: 1000, regen: 100000 });
    const { battle, events } = fight(regen, unit({ maxHp: 1000, regen: 100000 }));
    expect(battle.done).toBe(true);
    expect(battle.time).toBeLessThan(BATTLE.maxTime - 5);
    const fadedAt = BATTLE.fatigueStart + BATTLE.fatigueEvery * BATTLE.suddenHealFade;
    expect(events.some((e) => e.e === 'heal' && e.t > fadedAt)).toBe(false);
  });

  it('goes past a barrier', () => {
    const shield = source(undefined, [
      { trigger: 'battleStart', actions: [{ t: 'status', status: 'barrier', stacks: 100000, target: 'self' }] } as unknown as Effect,
    ]);
    const { battle } = fight(unit({ maxHp: 500 }, [shield]), unit({ maxHp: 500 }, [shield]));
    expect(battle.done).toBe(true);
    expect(battle.time).toBeLessThan(BATTLE.maxTime - 5);
  });

  it('lets the less hurt side win when one falls first', () => {
    // One side opens with a blow, so the same share of health finishes the other sooner.
    const blow = () =>
      source(undefined, [
        { trigger: 'battleStart', actions: [{ t: 'damage', amount: 400, kind: 'pure' }] } as unknown as Effect,
      ]);
    expect(fight(unit({ maxHp: 1000 }, [blow()]), unit({ maxHp: 1000 })).battle.winner).toBe(0);
    expect(fight(unit({ maxHp: 1000 }), unit({ maxHp: 1000 }, [blow()])).battle.winner).toBe(1);
  });
});
