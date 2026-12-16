import { PotionKind, Step, emptyCounts } from './board';
import { BOSS_RELICS, EVENTS } from './content';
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
  jesterPlay,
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
    diagonalLasers: false,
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
    shield: 0,
    shell: 0,
    shelled: false,
    drain: false,
    venom: 0,
    web: 0,
    ink: false,
    jester: false,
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
    expect(enemyTurn(state)).toEqual([
      { type: 'attack', uid: 1, damage: 3, blocked: 2, sludge: 0, reflected: 0, drained: 0, venom: 0, web: 0, ink: false },
    ]);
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

  it('regular fights only offer minor rewards: no relics, no healing', () => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 200; seed++) {
      const { choices } = finishFight(runWith([enemy(1, 0)]), 'fight', createRng(seed));
      expect(choices).toHaveLength(3);
      for (const c of choices) seen.add(c.type);
    }
    expect([...seen].sort()).toEqual(['barrier', 'charge', 'focus', 'gold', 'vitality']);
    // Elites and bosses never hand out Second Wind either.
    for (let seed = 1; seed <= 200; seed++) {
      for (const kind of ['elite', 'boss'] as const) {
        for (const c of finishFight(runWith([enemy(1, 0)]), kind, createRng(seed)).choices) {
          expect(c.type === 'relic' && c.relic === 'secondWind').toBe(false);
        }
      }
    }
  });

  it('vampires heal by the damage that gets through your shield', () => {
    const state = runWith([enemy(1, 30, { hp: 20, maxHp: 30, countdown: 1, attack: 6, drain: true })], 'fire', { shield: 2 });
    const events = enemyTurn(state);
    expect(events).toContainEqual(expect.objectContaining({ type: 'attack', damage: 4, blocked: 2, drained: 4 }));
    expect(state.enemies[0].hp).toBe(24);
  });

  it('snails retract into their shell, which soaks damage, then come out to attack', () => {
    const state = runWith([enemy(1, 40, { countdown: 1, interval: 1, shell: 8 })], 'fire');
    expect(enemyTurn(state)).toContainEqual({ type: 'shell', uid: 1, amount: 8 });
    expect(state.hp).toBe(40);
    // 2 fire = 10 damage: 8 into the shell, 2 through.
    const hit = playerTurn(state, [step(1, { fire: 2 })]).hits[0];
    expect(hit).toMatchObject({ damage: 2, blocked: 8 });
    expect(state.enemies[0].hp).toBe(38);
    // Next time it acts it comes out and attacks, dropping the shell.
    expect(enemyTurn(state).some((e) => e.type === 'attack')).toBe(true);
    expect(state.enemies[0]).toMatchObject({ shelled: false, shield: 0 });
  });

  it('venomous bites poison you; your poison ticks each enemy turn and ignores shield', () => {
    const state = runWith([enemy(1, 40, { countdown: 1, interval: 5, attack: 3, venom: 3 })], 'fire');
    enemyTurn(state);
    expect(state.poison).toBe(3);
    expect(state.hp).toBe(37);
    state.shield = 10;
    const events = enemyTurn(state);
    expect(events[0]).toEqual({ type: 'playerPoison', damage: 3 });
    expect(state.hp).toBe(34);
    expect(state.poison).toBe(2);
    // A bite fully blocked by shield doesn't poison.
    const blocked = runWith([enemy(1, 40, { countdown: 1, attack: 3, venom: 3 })], 'fire', { shield: 10 });
    enemyTurn(blocked);
    expect(blocked.poison).toBe(0);
  });

  it('webbing and ink attacks are reported for the board', () => {
    const state = runWith([enemy(1, 40, { countdown: 1, web: 2, ink: true })], 'fire');
    expect(enemyTurn(state)).toContainEqual(expect.objectContaining({ type: 'attack', web: 2, ink: true }));
  });

  it("the Jester's matches are used against you", () => {
    const state = runWith([enemy(1, 100, { hp: 80, jester: true, countdown: 1 })], 'fire', { shield: 4 });
    const events = enemyTurn(state);
    // It plays the board instead of attacking (the shield fade still happens).
    expect(events).toContainEqual({ type: 'jester', uid: 1 });
    expect(events.some((e) => e.type === 'attack')).toBe(false);
    state.shield = 4;
    const result = jesterPlay(state, 1, [step(1, { fire: 3, venom: 3, heal: 3, ward: 3 })]);
    // Area 1: fire 3 each = 9, 4 blocked; venom poisons 3; it heals 6 and shields 6.
    expect(result).toMatchObject({ damage: 5, blocked: 4, poisoned: 3, healed: 6, shielded: 6 });
    expect(state.hp).toBe(35);
    expect(state.poison).toBe(3);
    expect(state.enemies[0]).toMatchObject({ hp: 86, shield: 6 });
  });

  it('areas can have more than one boss', () => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 30; seed++) {
      const rng = createRng(seed);
      const state = newRun('fire', rng);
      state.area = 1;
      state.position = reachable(state.map, null)[0].id;
      startFight(state, 'boss', rng);
      seen.add(state.enemies[0].key);
    }
    expect([...seen].sort()).toEqual(['jester', 'witch']);
  });

  it('Miasma poisons the other enemies for half', () => {
    const state = runWith([enemy(1, 100), enemy(2, 100), enemy(3, 100)], 'fire', { relics: ['miasma'] });
    const result = playerTurn(state, [step(1, { venom: 4 })]);
    expect(result.poisoned).toBe(4);
    expect(result.spread).toEqual([
      { uid: 2, amount: 2 },
      { uid: 3, amount: 2 },
    ]);
  });

  it('Contagion spreads a dead enemy’s poison to the rest', () => {
    const state = runWith([enemy(1, 3, { poison: 9 }), enemy(2, 100, { countdown: 5 })], 'fire', { relics: ['contagion'] });
    const events = enemyTurn(state);
    // The first enemy takes 3 from poison and dies with 8 left, which passes to the second.
    expect(events).toContainEqual({ type: 'contagion', uid: 1, amount: 8, to: [2] });
    // The second enemy's poison then ticks on its own turn this round: 8 -> 7.
    expect(state.enemies[1].poison).toBe(7);
    // Without the relic, nothing spreads.
    const plain = runWith([enemy(1, 3, { poison: 9 }), enemy(2, 100, { countdown: 5 })], 'fire');
    expect(enemyTurn(plain).some((e) => e.type === 'contagion')).toBe(false);
  });

  it('the Overflowing Chalice lets healing go past max HP until the fight ends', () => {
    const state = runWith([enemy(1, 100)], 'heal', { hp: 50, relics: ['overflowChalice'] });
    playerTurn(state, [step(1, { heal: 5 })]);
    expect(state.hp).toBe(70);
    playerTurn(state, [step(1, { heal: 5 })]);
    expect(state.hp).toBe(75);
    finishFight(state, 'fight', createRng(1));
    expect(state.hp).toBe(50);
  });

  it('the Aegis Mantle halves shield fade, and the Wellspring keeps charge between fights', () => {
    const fade = (relics: RunState['relics']) => {
      const state = runWith([enemy(1, 100, { countdown: 5 })], 'fire', { shield: 20, relics });
      enemyTurn(state);
      return state.shield;
    };
    expect(fade([])).toBe(16);
    expect(fade(['aegisMantle'])).toBe(18);

    const rng = createRng(4);
    const state = newRun('fire', rng);
    state.relics.push('wellspring');
    state.position = reachable(state.map, null)[0].id;
    startFight(state, 'fight', rng);
    state.mana = 7;
    finishFight(state, 'fight', rng);
    startFight(state, 'fight', rng);
    expect(state.mana).toBe(7);
  });

  it('Refractor counts lasered potions twice; Chaos Orb hits everyone after a 5-match', () => {
    const laserStep: Step = {
      ...step(1, { fire: 3 }),
      cleared: [0, 1, 2].map((i) => ({
        cell: { r: 0, c: i },
        tile: { id: i, kind: 'fire', special: 'none' },
        cause: i === 0 ? 'match' : 'volatile',
      })),
    };
    const plain = runWith([enemy(1, 100)], 'venom');
    const refracted = runWith([enemy(1, 100)], 'venom', { relics: ['refractor'] });
    expect(playerTurn(plain, [laserStep]).hits[0].damage).toBe(9);
    expect(playerTurn(refracted, [laserStep]).hits[0].damage).toBe(15);

    const fiveStep: Step = {
      ...step(1, {}),
      upgraded: [{ cell: { r: 0, c: 0 }, tile: { id: 1, kind: 'fire', special: 'elixir' } }],
    };
    const chaos = runWith([enemy(1, 100), enemy(2, 100)], 'venom', { relics: ['chaosOrb'] });
    expect(playerTurn(chaos, [fiveStep]).hits.map((h) => h.damage)).toEqual([8, 8]);
  });

  it('smaller relics: Kindling, Thorned Buckler, Sludge Sponge, Mana Siphon, Hourglass, Warding Charm', () => {
    const kindling = runWith([enemy(1, 100), enemy(2, 100)], 'venom', { relics: ['kindling'] });
    expect(playerTurn(kindling, [step(1, { fire: 2 })]).hits).toEqual([
      { uid: 1, damage: 6, killed: false, affinity: undefined },
      { uid: 2, damage: 2, killed: false, affinity: undefined },
    ]);

    const buckler = runWith([enemy(1, 100, { countdown: 1, attack: 8 })], 'fire', { shield: 20, relics: ['thornedBuckler'] });
    expect(enemyTurn(buckler)).toContainEqual(expect.objectContaining({ type: 'attack', blocked: 8, reflected: 2 }));

    const sponge = runWith([enemy(1, 100)], 'venom', { relics: ['sludgeSponge'] });
    const sludgeStep: Step = {
      ...step(1, {}),
      cleared: [{ cell: { r: 0, c: 0 }, tile: { id: 1, kind: 'sludge', special: 'none' }, cause: 'splash' }],
    };
    expect(playerTurn(sponge, [sludgeStep]).hits[0].damage).toBe(3);

    const siphon = runWith([enemy(1, 2), enemy(2, 100)], 'venom', { relics: ['manaSiphon'] });
    expect(playerTurn(siphon, [step(1, { fire: 1 })]).mana).toBe(3);

    const fight = (relics: RunState['relics']) => {
      const rng = createRng(4);
      const state = newRun('fire', rng);
      state.relics.push(...relics);
      state.position = reachable(state.map, null)[0].id;
      startFight(state, 'fight', rng);
      return state;
    };
    const charmed = fight(['hourglass', 'wardingCharm']);
    const plainRun = fight([]);
    expect(charmed.shield).toBe(6);
    expect(charmed.enemies.map((e) => e.countdown)).toEqual(plainRun.enemies.map((e) => e.countdown + 1));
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

  it('pays gold for fights and offers one random relic after elites', () => {
    const rng = createRng(9);
    const state = runWith([enemy(1, 0)]);
    const before = state.gold;
    const reward = finishFight(state, 'elite', rng);
    expect(state.gold).toBe(before + reward.gold);
    expect(reward.choices).toHaveLength(1);
    const [choice] = reward.choices;
    expect(choice.type).toBe('relic');
    if (choice.type === 'relic') expect(BOSS_RELICS).not.toContain(choice.relic);
    claim(state, choice);
    expect(state.relics).toHaveLength(1);
  });

  it('bosses offer a choice of boss relics', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const { choices } = finishFight(runWith([enemy(1, 0)]), 'boss', createRng(seed));
      expect(choices).toHaveLength(3);
      for (const c of choices) expect(c.type === 'relic' && BOSS_RELICS.includes(c.relic)).toBe(true);
    }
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
