import { Step, emptyCounts } from './board';
import {
  RunState,
  advance,
  arcaneBurst,
  enemyTurn,
  encounter,
  newRun,
  playerTurn,
  rewardChoices,
  won,
} from './run';
import { createRng } from './rng';

function step(combo: number, counts: Partial<ReturnType<typeof emptyCounts>>): Step {
  return {
    combo,
    cleared: [],
    upgraded: [],
    falls: [],
    spawns: [],
    counts: { ...emptyCounts(), ...counts },
    triggered: [],
  };
}

function runWith(enemyHp: number[], overrides: Partial<RunState> = {}): RunState {
  const state = newRun(createRng(1));
  state.enemies = enemyHp.map((hp, i) => ({
    ...state.enemies[0],
    uid: 100 + i,
    hp,
    maxHp: hp,
    attack: 5,
    interval: 2,
    countdown: 2,
    armor: 0,
    sludge: 0,
  }));
  state.targetUid = 100;
  return Object.assign(state, overrides);
}

describe('run', () => {
  it('fire burns the target for 3 each, with +25% per cascade', () => {
    const state = runWith([100]);
    const result = playerTurn(state, [step(1, { fire: 3 }), step(2, { fire: 4 })]);
    // 3*3 + 4*3*1.25 = 24
    expect(result.hits).toEqual([{ uid: 100, damage: 24, killed: false }]);
    expect(state.enemies[0].hp).toBe(76);
    expect(result.combo).toBe(2);
  });

  it('carries extra damage over to the next enemy', () => {
    const state = runWith([5, 30]);
    const result = playerTurn(state, [step(1, { fire: 4 })]);
    expect(result.hits).toEqual([
      { uid: 100, damage: 5, killed: true },
      { uid: 101, damage: 7, killed: false },
    ]);
  });

  it('heals, shields, charges mana, poisons and delays', () => {
    const state = runWith([50], { hp: 30 });
    const result = playerTurn(state, [step(1, { heal: 3, ward: 3, arcane: 3, venom: 3, frost: 3 })]);
    expect(result.healed).toBe(6);
    expect(state.hp).toBe(36);
    expect(state.shield).toBe(6);
    expect(state.mana).toBe(3);
    expect(state.enemies[0].poison).toBe(3);
    expect(state.enemies[0].countdown).toBe(3);
  });

  it('does not heal past max HP', () => {
    const state = runWith([50], { hp: 49 });
    expect(playerTurn(state, [step(1, { heal: 5 })]).healed).toBe(1);
  });

  it('enemies count down, attack when they reach 0, and shields block first', () => {
    const state = runWith([50], { shield: 3 });
    expect(enemyTurn(state)).toEqual([]);
    const events = enemyTurn(state);
    expect(events).toEqual([{ type: 'attack', uid: 100, damage: 2, blocked: 3, sludge: 0 }]);
    expect(state.hp).toBe(48);
    expect(state.shield).toBe(0);
    expect(state.enemies[0].countdown).toBe(2);
  });

  it('poison ticks on the enemy turn and wears off', () => {
    const state = runWith([10]);
    state.enemies[0].poison = 3;
    enemyTurn(state);
    expect(state.enemies[0].hp).toBe(7);
    expect(state.enemies[0].poison).toBe(2);
  });

  it('Arcane Burst needs a full gauge and hits everyone', () => {
    const state = runWith([40, 40]);
    expect(arcaneBurst(state)).toEqual([]);
    state.mana = state.maxMana;
    const hits = arcaneBurst(state);
    expect(hits.map((h) => h.damage)).toEqual([12, 12]);
    expect(state.mana).toBe(0);
  });

  it('Second Wind saves you once', () => {
    const state = runWith([50], { hp: 3, relics: ['secondWind'] });
    state.enemies[0].countdown = 1;
    const events = enemyTurn(state);
    expect(events.some((e) => e.type === 'secondWind')).toBe(true);
    expect(state.hp).toBe(25);
  });

  it('every fifth floor is a single boss', () => {
    const rng = createRng(4);
    const boss = encounter(5, rng);
    expect(boss).toHaveLength(1);
    expect(boss[0].boss).toBe(true);
    expect(encounter(3, rng).every((e) => !e.boss)).toBe(true);
  });

  it('offers three different rewards and moves on to a harder floor', () => {
    const rng = createRng(9);
    const state = runWith([0]);
    expect(won(state)).toBe(true);
    const choices = rewardChoices(state, rng);
    expect(choices).toHaveLength(3);
    const relics = choices.filter((c) => c.type === 'relic').map((c) => c.type === 'relic' && c.relic);
    expect(new Set(relics).size).toBe(relics.length);
    advance(state, choices[0], rng);
    expect(state.floor).toBe(2);
    expect(state.enemies.length).toBeGreaterThan(0);
    expect(state.shield).toBe(0);
  });
});
