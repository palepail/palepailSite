import { PotionKind, Step, emptyCounts } from './board';
import { EVENTS } from './content';
import { reachable } from './map';
import {
  Enemy,
  RunState,
  buy,
  claim,
  enemyTurn,
  finishFight,
  dropWeights,
  newRun,
  nextArea,
  playerTurn,
  potionDamage,
  resolveEvent,
  shopStock,
  startFight,
  useAbility,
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

function enemy(uid: number, hp: number, extra: Partial<Enemy> = {}): Enemy {
  return {
    uid,
    key: 'test',
    name: `Enemy ${uid}`,
    icon: '?',
    hp,
    maxHp: hp,
    attack: 5,
    interval: 2,
    countdown: 2,
    poison: 0,
    sludge: 0,
    armor: 0,
    weak: [],
    resist: [],
    rank: 'normal',
    ...extra,
  };
}

/** A run with the venom character (no damage perks) and the given enemies. */
function runWith(enemies: Enemy[], character: PotionKind = 'venom', overrides: Partial<RunState> = {}): RunState {
  const state = newRun(character, createRng(1));
  state.enemies = enemies;
  state.targetUid = enemies[0]?.uid ?? 0;
  state.hp = 40;
  state.maxHp = 50;
  return Object.assign(state, overrides);
}

describe('run', () => {
  it('fire burns the target for 3 each, with +25% per cascade', () => {
    const state = runWith([enemy(1, 100)]);
    const result = playerTurn(state, [step(1, { fire: 3 }), step(2, { fire: 4 })]);
    // 3*3 + 4*3*1.25 = 24
    expect(result.hits).toEqual([{ uid: 1, damage: 24, killed: false, affinity: undefined }]);
    expect(result.combo).toBe(2);
  });

  it('weaknesses take 50% more and resistances half', () => {
    const weak = runWith([enemy(1, 100, { weak: ['fire'] })]);
    expect(playerTurn(weak, [step(1, { fire: 4 })]).hits[0]).toMatchObject({ damage: 18, affinity: 'weak' });
    const resist = runWith([enemy(1, 100, { resist: ['fire'] })]);
    expect(playerTurn(resist, [step(1, { fire: 4 })]).hits[0]).toMatchObject({ damage: 6, affinity: 'resist' });
  });

  it('the Pyromancer’s fire hits harder, and armor soaks some', () => {
    const state = runWith([enemy(1, 100, { armor: 2 })], 'fire');
    expect(playerTurn(state, [step(1, { fire: 3 })]).hits[0].damage).toBe(13);
  });

  it('carries extra damage over to the next enemy', () => {
    const state = runWith([enemy(1, 5), enemy(2, 30)]);
    const result = playerTurn(state, [step(1, { fire: 4 })]);
    expect(result.hits.map((h) => [h.uid, h.damage, h.killed])).toEqual([
      [1, 5, true],
      [2, 7, false],
    ]);
  });

  it('heals, shields, charges, poisons and delays', () => {
    const state = runWith([enemy(1, 50)]);
    const result = playerTurn(state, [step(1, { heal: 3, ward: 3, arcane: 3, venom: 3, frost: 3 })]);
    // The venom character heals 3 per potion and poisons 2.
    expect(result.healed).toBe(9);
    expect(state.shield).toBe(6);
    expect(state.mana).toBe(3);
    expect(state.enemies[0].poison).toBe(6);
    expect(state.frostCharge).toBe(3);
  });

  it('every 6 frost potions freeze the target, and the meter carries over', () => {
    const state = runWith([enemy(1, 500)]);
    expect(playerTurn(state, [step(1, { frost: 4 })]).freezes).toBe(0);
    expect(state.frostCharge).toBe(4);
    const result = playerTurn(state, [step(1, { frost: 3 })]);
    expect(result.freezes).toBe(1);
    expect(result.delayed).toBe(1);
    expect(state.enemies[0].countdown).toBe(3);
    expect(state.frostCharge).toBe(1);
    // A big clear can freeze more than once.
    expect(playerTurn(state, [step(1, { frost: 11 })]).freezes).toBe(2);
  });

  it('the Cryomancer freezes every 4 frost potions', () => {
    const state = runWith([enemy(1, 500)], 'frost');
    expect(playerTurn(state, [step(1, { frost: 4 })]).delayed).toBe(1);
  });

  it('enemies resistant to frost are delayed less', () => {
    const state = runWith([enemy(1, 50, { resist: ['frost'] })]);
    const result = playerTurn(state, [step(1, { frost: 6 })]);
    expect(result.freezes).toBe(1);
    expect(result.delayed).toBe(0);
  });

  it('enemies count down, attack at 0, and shields block first', () => {
    const state = runWith([enemy(1, 50)], 'venom', { shield: 3 });
    // No attack yet; the shield fades by 20% (rounded up).
    expect(enemyTurn(state)).toEqual([{ type: 'fade', amount: 1 }]);
    expect(enemyTurn(state)).toEqual([{ type: 'attack', uid: 1, damage: 3, blocked: 2, sludge: 0, reflected: 0 }]);
    expect(state.hp).toBe(37);
    expect(state.enemies[0].countdown).toBe(2);
  });

  it('shield fades each turn and never goes above max HP', () => {
    const state = runWith([enemy(1, 500, { countdown: 9 })], 'venom', { shield: 10 });
    enemyTurn(state);
    expect(state.shield).toBe(8);
    playerTurn(state, [step(1, { ward: 40 })]);
    expect(state.shield).toBe(state.maxHp);
  });

  it('poison ticks on the enemy turn and wears off', () => {
    const state = runWith([enemy(1, 10, { poison: 3 })]);
    enemyTurn(state);
    expect(state.enemies[0].hp).toBe(7);
    expect(state.enemies[0].poison).toBe(2);
  });

  it('each character’s ability needs a full gauge and does its own thing', () => {
    const fire = runWith([enemy(1, 100), enemy(2, 100)], 'fire');
    expect(useAbility(fire).hits).toEqual([]);
    fire.mana = fire.maxMana;
    expect(useAbility(fire).hits.map((h) => h.uid)).toEqual([1]);
    expect(fire.mana).toBe(0);

    const frost = runWith([enemy(1, 100), enemy(2, 100)], 'frost', { mana: 12 });
    useAbility(frost);
    expect(frost.enemies.map((e) => e.countdown)).toEqual([4, 4]);

    const venom = runWith([enemy(1, 100), enemy(2, 100, { weak: ['venom'] })], 'venom', { mana: 12 });
    expect(useAbility(venom).poisoned).toEqual([
      { uid: 1, amount: 9 },
      { uid: 2, amount: 14 },
    ]);

    const arcane = runWith([enemy(1, 100), enemy(2, 100)], 'arcane', { mana: 12 });
    expect(useAbility(arcane).hits.map((h) => h.damage)).toEqual([14, 14]);
  });

  it('each character’s element drops a little more often, and lenses add more', () => {
    const state = runWith([], 'fire');
    expect(dropWeights(state)).toEqual({ fire: 1.2, frost: 1, venom: 1, heal: 1, ward: 1, arcane: 1 });
    state.relics.push('fireLens', 'venomLens');
    expect(dropWeights(state)).toEqual({ fire: 1.45, frost: 1, venom: 1.25, heal: 1, ward: 1, arcane: 1 });
    expect(dropWeights(runWith([], 'heal')).heal).toBe(1.2);
  });

  it('the Apothecary heals more, and half of any overheal becomes shield', () => {
    const state = runWith([enemy(1, 50)], 'heal', { hp: 45 });
    const result = playerTurn(state, [step(1, { heal: 3 })]);
    // 3 potions x 4 = 12 healing: 5 to full HP, 7 over, half of it (3) into shield.
    expect(result.healed).toBe(5);
    expect(state.shield).toBe(3);
  });

  it('overheal can’t push shield past half max HP', () => {
    const state = runWith([enemy(1, 50)], 'heal', { hp: 50, shield: 22 });
    playerTurn(state, [step(1, { heal: 5 })]);
    expect(state.shield).toBe(25);
    playerTurn(state, [step(1, { heal: 5 })]);
    expect(state.shield).toBe(25);
  });

  it('Lifebloom heals and hits every enemy for half', () => {
    const state = runWith([enemy(1, 100), enemy(2, 100)], 'heal', { hp: 10, mana: 12 });
    const result = useAbility(state);
    expect(result.healed).toBe(18);
    expect(result.hits.map((h) => h.damage)).toEqual([9, 9]);
  });

  it('the Warden’s shield reflects half of what it blocks', () => {
    const state = runWith([enemy(1, 50, { countdown: 1, attack: 8 })], 'ward', { shield: 6 });
    const [attack] = enemyTurn(state);
    expect(attack).toMatchObject({ type: 'attack', damage: 2, blocked: 6, reflected: 3 });
    expect(state.enemies[0].hp).toBe(47);
  });

  it('Shield Bash hits for shield plus a bonus and spends half the shield', () => {
    const state = runWith([enemy(1, 100)], 'ward', { shield: 10, mana: 12 });
    expect(useAbility(state).hits[0].damage).toBe(18);
    expect(state.shield).toBe(5);
  });

  it('Second Wind saves you once, then is used up', () => {
    const state = runWith([enemy(1, 50, { countdown: 1 })], 'venom', { hp: 3, relics: ['secondWind'] });
    expect(enemyTurn(state).some((e) => e.type === 'secondWind')).toBe(true);
    expect(state.hp).toBe(25);
    expect(state.relics).not.toContain('secondWind');
  });

  it('+1 damage relics stack', () => {
    const state = runWith([], 'venom', { relics: ['emberCore', 'emberCore', 'runeStone'] });
    expect(potionDamage(state)).toEqual({ fire: 5, frost: 1, arcane: 3 });
    claim(state, { type: 'relic', relic: 'emberCore' });
    expect(potionDamage(state).fire).toBe(6);
    // Non-stacking relics are still one each.
    claim(state, { type: 'relic', relic: 'prism' });
    claim(state, { type: 'relic', relic: 'prism' });
    expect(state.relics.filter((r) => r === 'prism')).toHaveLength(1);
  });

  it('fight rewards never offer healing or Second Wind, and include the new boons', () => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 200; seed++) {
      const state = runWith([enemy(1, 0)]);
      for (const kind of ['fight', 'elite', 'boss'] as const) {
        const { choices } = finishFight(state, kind, createRng(seed));
        expect(choices).toHaveLength(3);
        for (const c of choices) {
          seen.add(c.type);
          expect(c.type).not.toBe('heal');
          if (c.type === 'relic') expect(c.relic).not.toBe('secondWind');
        }
      }
    }
    for (const type of ['relic', 'vitality', 'gold', 'charge', 'barrier', 'focus']) expect(seen).toContain(type);
  });

  it('new rewards charge, shield and focus your next fights', () => {
    const rng = createRng(4);
    const state = newRun('venom', rng);
    state.position = reachable(state.map, null)[0].id;
    claim(state, { type: 'charge' });
    claim(state, { type: 'barrier', amount: 8 });
    claim(state, { type: 'focus', amount: 1 });
    expect(state.maxMana).toBe(11);
    startFight(state, 'fight', rng);
    expect(state.mana).toBe(11);
    expect(state.shield).toBe(8);
    // Both are one fight only.
    startFight(state, 'fight', rng);
    expect(state.mana).toBe(0);
    expect(state.shield).toBe(0);
    for (let i = 0; i < 10; i++) claim(state, { type: 'focus', amount: 1 });
    expect(state.maxMana).toBe(8);
  });

  it('the shop sells Second Wind on its own while you have none', () => {
    const state = runWith([], 'venom', { gold: 200 });
    const stock = shopStock(state, createRng(3));
    const wind = stock.find((item) => item.id === 'secondWind')!;
    expect(stock.filter((i) => i.reward.type === 'relic' && i.reward.relic === 'secondWind')).toHaveLength(1);
    expect(buy(state, wind)).toBe(true);
    expect(state.relics).toContain('secondWind');
    expect(shopStock(state, createRng(3)).some((item) => item.id === 'secondWind')).toBe(false);
  });

  it('fights scale up by area, and the Cryomancer starts with shield', () => {
    const rng = createRng(4);
    const state = newRun('frost', rng);
    state.position = reachable(state.map, null)[0].id;
    startFight(state, 'boss', rng);
    const firstBoss = state.enemies[0];
    expect(firstBoss.rank).toBe('boss');
    expect(state.shield).toBe(8);
    nextArea(state, rng);
    state.position = reachable(state.map, null)[0].id;
    startFight(state, 'fight', rng);
    expect(state.enemies.length).toBe(2);
    expect(state.enemies.every((e) => e.rank === 'normal')).toBe(true);
  });

  it('pays gold for fights and offers relics after elites', () => {
    const rng = createRng(9);
    const state = runWith([enemy(1, 0)]);
    const before = state.gold;
    const reward = finishFight(state, 'elite', rng);
    expect(state.gold).toBe(before + reward.gold);
    expect(reward.choices).toHaveLength(3);
    expect(reward.choices.every((c) => c.type === 'relic')).toBe(true);
    claim(state, reward.choices[0]);
    expect(state.relics).toHaveLength(1);
  });

  it('shops sell things you can afford, once', () => {
    const rng = createRng(2);
    const state = runWith([], 'venom', { gold: 100 });
    const stock = shopStock(state, rng);
    const heal = stock.find((item) => item.id === 'heal')!;
    expect(buy(state, heal)).toBe(true);
    expect(state.gold).toBe(65);
    expect(buy(state, heal)).toBe(false);
    const relic = stock.find((item) => item.reward.type === 'relic' && item.price > state.gold)!;
    expect(buy(state, relic)).toBe(false);
  });

  it('every event choice resolves', () => {
    for (const event of EVENTS) {
      event.choices.forEach(({ detail }, choice) => {
        const state = runWith([], 'venom', { gold: 100 });
        const outcome = resolveEvent(state, event.id, choice, createRng(choice + 1));
        expect(outcome.text.length).toBeGreaterThan(0);
        // Only the "nothing happens" choices fall through to the default.
        if (detail !== 'Nothing happens.') expect(outcome.text).not.toBe('You move on.');
        expect(state.hp).toBeGreaterThan(0);
      });
    }
  });
});
