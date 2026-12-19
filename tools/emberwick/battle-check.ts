/**
 * Emberwick battle sim checks. Run:
 *   npx esbuild tools/emberwick/battle-check.ts --bundle --platform=node --format=esm \
 *     --outfile="$TEMP/emberwick-battle-check.mjs" && node "$TEMP/emberwick-battle-check.mjs"
 */
import { Battle, computeStats, simulate } from '../../src/app/projects/emberwick/core/battle';
import {
  Action,
  BATTLE,
  BattleEvent,
  Effect,
  Source,
  Stats,
  Trigger,
  UnitBuild,
  ZERO_STATS,
} from '../../src/app/projects/emberwick/core/types';

// ---------------------------------------------------------------------------------------------
// tiny harness
// ---------------------------------------------------------------------------------------------

let passed = 0;
let failed = 0;
let current = '';

function test(name: string, fn: () => void): void {
  current = name;
  const before = failed;
  try {
    fn();
  } catch (err) {
    failed++;
    console.log(`  FAIL ${name}: threw ${(err as Error).stack ?? err}`);
    return;
  }
  if (failed === before) {
    passed++;
    console.log(`  ok   ${name}`);
  }
}

function check(cond: boolean, msg: string): void {
  if (!cond) {
    failed++;
    console.log(`  FAIL ${current}: ${msg}`);
  }
}

function eq(actual: unknown, expected: unknown, msg: string): void {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  check(a === b, `${msg}: expected ${b}, got ${a}`);
}

function near(actual: number, expected: number, tol: number, msg: string): void {
  check(Math.abs(actual - expected) <= tol, `${msg}: expected ${expected} ±${tol}, got ${actual}`);
}

// ---------------------------------------------------------------------------------------------
// builders
// ---------------------------------------------------------------------------------------------

const S = (p: Partial<Stats> = {}): Stats => ({ ...ZERO_STATS, maxHp: 100, ...p });

let keySeq = 0;
function src(cooldown: number | undefined, effects: Effect[], extra: Partial<Source> = {}): Source {
  const key = `item:${keySeq++}`;
  return { key, id: key, name: key, type: 'item', cooldown, effects, ...extra };
}
const eff = (trigger: Trigger, actions: Action[], extra: Partial<Effect> = {}): Effect => ({ trigger, actions, ...extra });
const unit = (name: string, stats: Partial<Stats>, sources: Source[] = []): UnitBuild => ({ name, visual: 'rat', stats: S(stats), sources });

/** A cooldown attack of `amount`. */
const sword = (amount: number, cd = 1, extra: Partial<Extract<Action, { t: 'damage' }>> = {}): Source =>
  src(cd, [eff('use', [{ t: 'damage', amount, ...extra }])]);
/** A cooldown source that does nothing. */
const idle = (cd = 1): Source => src(cd, [eff('use', [{ t: 'heal', amount: 0 }])]);
const atStart = (actions: Action[]): Source => src(undefined, [eff('battleStart', actions)]);

const TANK = 1_000_000;

interface Run {
  battle: Battle;
  events: BattleEvent[];
}

/** Run until done or until `until` seconds, checking invariants every step. */
function run(a: UnitBuild[], b: UnitBuild[], seed = 1, until = Infinity): Run {
  const battle = new Battle(a, b, seed);
  const events: BattleEvent[] = [];
  let guard = 0;
  while (!battle.done && battle.time < until - 1e-9) {
    for (const e of battle.step()) events.push(e);
    for (const u of battle.units) {
      if (!(Number.isFinite(u.hp) && u.hp >= 0 && u.hp <= u.stats.maxHp)) throw new Error(`hp out of range: ${u.hp}/${u.stats.maxHp}`);
      for (const s of u.sources) if (!(Number.isFinite(s.charge) && s.charge >= 0)) throw new Error(`bad charge ${s.charge}`);
    }
    if (++guard > 5000) throw new Error('battle did not end');
  }
  for (const e of events) {
    for (const v of Object.values(e)) if (typeof v === 'number' && !Number.isFinite(v)) throw new Error(`non-finite in ${JSON.stringify(e)}`);
  }
  return { battle, events };
}

type Ev<K extends BattleEvent['e']> = Extract<BattleEvent, { e: K }>;
function of<K extends BattleEvent['e']>(events: BattleEvent[], e: K): Ev<K>[] {
  return events.filter((x) => x.e === e) as Ev<K>[];
}
const dmgTo = (events: BattleEvent[], uid: number, kind?: string): Ev<'damage'>[] =>
  of(events, 'damage').filter((d) => d.uid === uid && (kind === undefined || d.kind === kind));

// ---------------------------------------------------------------------------------------------
// tests
// ---------------------------------------------------------------------------------------------

function midFight(): [UnitBuild[], UnitBuild[]] {
  const hero: UnitBuild = {
    name: 'Hero',
    visual: 'warden',
    stats: S({ maxHp: 220, attack: 4, armor: 15, crit: 15, lifesteal: 10, dodge: 8, regen: 1, potency: 20 }),
    setCounts: { rot: 3 },
    sources: [
      { key: 'item:a', id: 'blade', name: 'Blade', type: 'item', cooldown: 1.4, adjacent: 2, stats: { attack: 3 },
        effects: [eff('use', [{ t: 'damage', amount: { base: 8, scale: [{ by: 'adjacent', mult: 2 }] } }])] },
      { key: 'item:b', id: 'fang', name: 'Fang', type: 'item', cooldown: 2.1,
        effects: [eff('use', [{ t: 'damage', amount: 4, hits: 2 }, { t: 'status', status: 'poison', stacks: { base: 1, scale: [{ by: 'setCount:rot', mult: 1 }] } }])] },
      { key: 'item:c', id: 'torch', name: 'Torch', type: 'item', cooldown: 3,
        effects: [eff('use', [{ t: 'status', status: 'burn', stacks: 5, to: 'allEnemies' }]), eff('hit', [{ t: 'status', status: 'burn', stacks: 1 }], { chance: 30 })] },
      { key: 'item:d', id: 'buckler', name: 'Buckler', type: 'item', stats: { armor: 10, barrier: 12 },
        effects: [eff('hurt', [{ t: 'damage', amount: 3 }], { icd: 1 }), eff('lowHp', [{ t: 'status', status: 'barrier', stacks: 30 }])] },
      { key: 'item:e', id: 'hourglass', name: 'Hourglass', type: 'item', cooldown: 5,
        effects: [eff('use', [{ t: 'charge', seconds: 1, which: 'others' }, { t: 'status', status: 'haste', stacks: 2 }])] },
      { key: 'set:rot:1', id: 'rot', name: 'Rot', type: 'set',
        effects: [eff('applyDebuff', [{ t: 'heal', amount: 1 }]), eff('tick', [{ t: 'damage', amount: { base: 0, scale: [{ by: 'target:poison', mult: 0.5 }] } }], { when: [{ by: 'target:poison', min: 6 }] })] },
      { key: 'boon:x', id: 'wick', name: 'Wick', type: 'boon', effects: [eff('fatal', [{ t: 'heal', amount: 40 }]), eff('kill', [{ t: 'gold', amount: 1 }])] },
    ],
  };
  const foe = (name: string, hp: number): UnitBuild => ({
    name,
    visual: 'husk',
    stats: S({ maxHp: hp, attack: 3, armor: 5, thorns: 1 }),
    sources: [
      { key: 'ab:1', id: 'bite', name: 'Bite', type: 'ability', cooldown: 1.6,
        effects: [eff('use', [{ t: 'damage', amount: 6 }, { t: 'status', status: 'bleed', stacks: 2 }], {})] },
      { key: 'ab:2', id: 'howl', name: 'Howl', type: 'ability', cooldown: 6,
        effects: [eff('use', [{ t: 'status', status: 'weak', stacks: 2 }, { t: 'status', status: 'might', stacks: 1, to: 'allAllies' }, { t: 'status', status: 'stun', stacks: 1 }], {})] },
      { key: 'ab:3', id: 'spite', name: 'Spite', type: 'ability', effects: [eff('dodge', [{ t: 'status', status: 'evade', stacks: 1 }], { limit: 2 })] },
    ],
  });
  return [[hero], [foe('A', 90), foe('B', 110), foe('C', 130)]];
}

console.log('Emberwick battle checks');

test('determinism: same seed, identical event stream', () => {
  const [a, b] = midFight();
  const r1 = run(a, b, 1234);
  const r2 = run(a, b, 1234);
  check(JSON.stringify(r1.events) === JSON.stringify(r2.events), 'event streams differ for the same seed');
  eq(r1.battle.result(), r2.battle.result(), 'results differ');
  const r3 = run(a, b, 99);
  check(JSON.stringify(r1.events) !== JSON.stringify(r3.events), 'different seeds gave identical streams');
  eq(of(r1.events, 'end').length, 1, "'end' events");
  check(r1.events.length > 50, 'mid fight produced too few events');
});

test('advance(dt) equals stepping; quiet simulate matches', () => {
  const [a, b] = midFight();
  const r1 = run(a, b, 7);
  const battle = new Battle(a, b, 7);
  const events: BattleEvent[] = [];
  let guard = 0;
  while (!battle.done && guard++ < 100000) for (const e of battle.advance(0.016)) events.push(e);
  check(JSON.stringify(events) === JSON.stringify(r1.events), 'advance() stream differs from step() stream');
  const q = simulate(a, b, 7);
  eq(q.winner, r1.battle.winner, 'quiet winner');
  eq(q.time, r1.battle.time, 'quiet time');
  eq(q.events, r1.events.length, 'quiet event count');
  eq(q.damageBySource, r1.battle.result().damageBySource, 'quiet damage table');
  const big = new Battle(a, b, 7);
  const once = big.advance(1000);
  check(big.done && JSON.stringify(once) === JSON.stringify(r1.events), 'one huge advance() differs');
});

test('computeStats: sums sources and clamps', () => {
  const st = computeStats({ name: 'x', visual: 'rat', stats: S({ maxHp: 50, haste: -100, dodge: 90 }), sources: [{ key: 'a', id: 'a', name: 'a', type: 'item', stats: { maxHp: 25, attack: 3 } }] });
  eq([st.maxHp, st.attack, st.haste, st.dodge], [75, 3, BATTLE.minHaste, BATTLE.dodgeCap], 'stats');
});

test('armor formula, plain attack, attackScale', () => {
  const r = run([unit('a', { maxHp: TANK }, [sword(30)])], [unit('b', { maxHp: TANK, armor: 60 }, [idle()])], 1, 3);
  eq(dmgTo(r.events, 10, 'attack')[0].amount, 15, '30 into 60 armor');
  const r2 = run([unit('a', { maxHp: TANK, attack: 10 }, [sword(5, 1, { attackScale: 2 })])], [unit('b', { maxHp: TANK }, [idle()])], 1, 3);
  eq(dmgTo(r2.events, 10, 'attack')[0].amount, 25, '5 + 10×2');
  const r3 = run([unit('a', { maxHp: TANK, attack: 0 }, [sword(0)])], [unit('b', { maxHp: TANK, armor: 500 }, [idle()])], 1, 3);
  eq(dmgTo(r3.events, 10, 'attack')[0].amount, 1, 'min 1');
});

test('poison: ticks for stacks, never decays', () => {
  const r = run([unit('a', { maxHp: TANK }, [atStart([{ t: 'status', status: 'poison', stacks: 5 }]), idle()])], [unit('b', { maxHp: TANK }, [idle()])], 1, 6);
  const d = dmgTo(r.events, 10, 'poison');
  eq(d.map((x) => x.amount), [5, 5, 5, 5, 5, 5], 'poison ticks');
  eq(d.map((x) => x.t), [1, 2, 3, 4, 5, 6], 'tick times');
  eq(r.battle.units[1].status.poison, 5, 'stacks after 6s');
  eq(r.battle.units[1].hp, TANK - 30, 'hp');
  eq(r.battle.result().damageBySource['0:item:' + (keySeq - 3)], 30, 'poison attributed to its source');
});

test('burn: ticks then loses 25% (min 1)', () => {
  const r = run([unit('a', { maxHp: TANK }, [atStart([{ t: 'status', status: 'burn', stacks: 8 }]), idle()])], [unit('b', { maxHp: TANK }, [idle()])], 1, 10);
  eq(dmgTo(r.events, 10, 'burn').map((x) => x.amount), [8, 6, 4, 3, 2, 1], 'burn sequence');
  eq(r.battle.units[1].status.burn, 0, 'burn gone');
});

test('bleed: damage on item use, -1 per tick', () => {
  const r = run([unit('a', { maxHp: TANK }, [atStart([{ t: 'status', status: 'bleed', stacks: 5 }])])], [unit('b', { maxHp: TANK }, [idle(0.5)])], 3, 8);
  const uses = of(r.events, 'use').filter((u) => u.uid === 10);
  const d = dmgTo(r.events, 10, 'bleed');
  check(d.length >= 8 && d.length <= 11, `bleed hits ${d.length}`);
  eq(d[0].amount, 5, 'first bleed hit');
  for (let i = 0; i < d.length; i++) {
    const expected = 5 - Math.floor(d[i].t - 1e-9) - (Number.isInteger(d[i].t) ? 0 : 0);
    // A use on a whole second happens before that second's tick decay.
    const exp2 = Number.isInteger(d[i].t) ? 5 - (d[i].t - 1) : expected;
    eq(d[i].amount, exp2, `bleed amount at t=${d[i].t}`);
  }
  eq(d.length, uses.filter((u) => u.t <= 5 + 1e-9).length, 'one bleed hit per use while bleeding');
  eq(r.battle.units[1].status.bleed, 0, 'bleed decayed away');
  eq(dmgTo(r.events, 0).length, 0, 'applier unharmed');
});

test('blind: ~50% of attacks miss', () => {
  let miss = 0;
  let hit = 0;
  for (let seed = 1; seed <= 6; seed++) {
    const r = run([unit('a', { maxHp: TANK }, [sword(1, 0.2)])], [unit('b', { maxHp: TANK }, [atStart([{ t: 'status', status: 'blind', stacks: 100 }]), idle()])], seed, 29);
    miss += of(r.events, 'miss').filter((m) => m.reason === 'blind').length;
    hit += dmgTo(r.events, 10, 'attack').length;
  }
  check(miss + hit > 700, `too few attacks: ${miss + hit}`);
  near(miss / (miss + hit), 0.5, 0.05, 'blind miss rate');
});

test('dodge stat capped at 60%; miss fires dodge trigger', () => {
  let miss = 0;
  let hit = 0;
  let procs = 0;
  for (let seed = 1; seed <= 6; seed++) {
    const counter = src(undefined, [eff('dodge', [{ t: 'status', status: 'might', stacks: 1 }])]);
    const r = run([unit('a', { maxHp: TANK }, [sword(1, 0.2)])], [unit('b', { maxHp: TANK, dodge: 100 }, [counter, idle()])], seed, 29);
    miss += of(r.events, 'miss').filter((m) => m.reason === 'dodge').length;
    hit += dmgTo(r.events, 10, 'attack').length;
    procs += of(r.events, 'proc').filter((p) => p.sourceKey === counter.key).length;
  }
  near(miss / (miss + hit), 0.6, 0.05, 'dodge rate');
  eq(procs, miss, 'dodge trigger per miss');
});

test('slow / haste status / haste stat change charge speed', () => {
  const uses = (a: UnitBuild, b: UnitBuild): number => of(run([a], [b], 5, 20).events, 'use').filter((u) => u.uid === 0).length;
  const foe = unit('b', { maxHp: TANK }, []);
  const base = uses(unit('a', { maxHp: TANK }, [idle(1)]), foe);
  const slowed = uses(unit('a', { maxHp: TANK }, [idle(1)]), unit('b', { maxHp: TANK }, [atStart([{ t: 'status', status: 'slow', stacks: 100 }])]));
  const hasted = uses(unit('a', { maxHp: TANK }, [idle(1), atStart([{ t: 'status', status: 'haste', stacks: 100 }])]), foe);
  const statHaste = uses(unit('a', { maxHp: TANK, haste: 50 }, [idle(1)]), foe);
  const floor = uses(unit('a', { maxHp: TANK, haste: -500 }, [idle(1)]), foe);
  eq(base, 20, 'base uses in 20s');
  near(slowed, 13, 1, 'slowed uses');
  near(hasted, 27, 1, 'hasted uses');
  near(statHaste, 30, 1, 'haste-stat uses');
  near(floor, 8, 1, 'haste floor -60');
});

test('stun: 2s per application, 3s total, 4s immunity, no charging', () => {
  // 5s stun at start is capped to 2s.
  const r = run([unit('a', { maxHp: TANK }, [idle(0.5)])], [unit('b', { maxHp: TANK }, [atStart([{ t: 'status', status: 'stun', stacks: 5 }])])], 2, 6);
  const st = of(r.events, 'status').filter((s) => s.status === 'stun');
  eq(st[0].total, 2, 'single application cap');
  const firstUse = of(r.events, 'use').filter((u) => u.uid === 0)[0].t;
  check(firstUse >= 2.3 && firstUse <= 2.6, `first use after the stun: ${firstUse}`);
  // Two applications cap at 3 total.
  const r2 = run([unit('a', { maxHp: TANK }, [idle(0.5)])], [unit('b', { maxHp: TANK }, [atStart([{ t: 'status', status: 'stun', stacks: 2 }, { t: 'status', status: 'stun', stacks: 2 }])])], 2, 1);
  eq(of(r2.events, 'status').filter((s) => s.status === 'stun').map((s) => s.total), [2, 3], 'total cap');
  // Repeated stuns respect the 4s immunity window.
  const stunner = src(0.5, [eff('use', [{ t: 'status', status: 'stun', stacks: 1 }])]);
  const r3 = run([unit('a', { maxHp: TANK }, [idle(0.5)])], [unit('b', { maxHp: TANK }, [stunner])], 2, 29);
  const ev = of(r3.events, 'status').filter((s) => s.status === 'stun' && s.uid === 0);
  let lastEnd = -Infinity;
  let applications = 0;
  let ends = 0;
  for (const s of ev) {
    check(s.total <= 3 + 1e-9, `stun total ${s.total} > 3`);
    if (s.delta > 0) {
      applications++;
      check(s.t - lastEnd >= 4 - 1e-6 || lastEnd === -Infinity || s.total - s.delta > 0, `stun re-applied ${s.t - lastEnd}s after it ended`);
    } else if (s.total === 0) {
      lastEnd = s.t;
      ends++;
    }
  }
  check(ends >= 3 && applications > ends, `stun cycles: ${applications} applications, ${ends} ends`);
  // a chain of re-applied stuns lasts at most 3s in total
  let chainStart = -1;
  for (const s of ev) {
    if (s.delta > 0 && chainStart < 0) chainStart = s.t;
    if (s.total === 0) {
      check(s.t - chainStart <= 3.1001, `stun chain lasted ${s.t - chainStart}s`);
      chainStart = -1;
    }
  }
  const usesA = of(r3.events, 'use').filter((u) => u.uid === 0).length;
  check(usesA > 15 && usesA < 45, `victim still acts between stuns: ${usesA}`);
});

test('barrier absorbs attack damage; pure ignores it', () => {
  const r = run([unit('a', { maxHp: TANK }, [sword(30)])], [unit('b', { maxHp: TANK, barrier: 20 }, [idle()])], 1, 1.5);
  const d = dmgTo(r.events, 10, 'attack')[0];
  eq([d.amount, d.absorbed], [10, 20], 'amount/absorbed');
  eq(r.battle.units[1].status.barrier, 0, 'barrier used up');
  eq(r.battle.units[1].hp, TANK - 10, 'hp');
  const r2 = run([unit('a', { maxHp: TANK }, [sword(30, 1, { kind: 'pure' })])], [unit('b', { maxHp: TANK, barrier: 20, armor: 300 }, [idle()])], 1, 1.5);
  const p = dmgTo(r2.events, 10, 'pure')[0];
  eq([p.amount, p.absorbed, r2.battle.units[1].status.barrier], [30, 0, 20], 'pure');
});

test('thorns: attacker takes pure damage per attack hit', () => {
  const r = run([unit('a', { maxHp: TANK, armor: 500, barrier: 50 }, [sword(5, 1, { hits: 2 })])], [unit('b', { maxHp: TANK, thorns: 3 }, [idle()])], 1, 3.5);
  const hits = dmgTo(r.events, 10, 'attack').length;
  const th = dmgTo(r.events, 0, 'thorns');
  eq(hits, 6, 'attack hits');
  eq(th.map((t) => t.amount), [3, 3, 3, 3, 3, 3], 'thorns hits');
  eq(r.battle.units[0].status.barrier, 50, 'thorns bypass barrier');
  eq(r.battle.result().damageBySource['10:thorns'], 18, 'thorns attribution');
});

test('evade: consumes a stack per missed attack', () => {
  const r = run([unit('a', { maxHp: TANK }, [sword(5)])], [unit('b', { maxHp: TANK }, [atStart([{ t: 'status', status: 'evade', stacks: 2 }]), idle()])], 1, 4.5);
  eq(of(r.events, 'miss').map((m) => m.reason), ['evade', 'evade'], 'misses');
  eq(dmgTo(r.events, 10, 'attack').length, 2, 'later attacks land');
  eq(r.battle.units[1].status.evade, 0, 'evade spent');
});

test('regen: stat + status heal each tick, status loses 1', () => {
  const r = run(
    [unit('a', { maxHp: 1000, regen: 2 }, [atStart([{ t: 'status', status: 'regen', stacks: 3 }]), idle()])],
    [unit('b', { maxHp: TANK }, [atStart([{ t: 'damage', amount: 50, kind: 'pure' }])])],
    1,
    5,
  );
  eq(of(r.events, 'heal').map((h) => h.amount), [5, 4, 3, 2, 2], 'heals');
  eq(r.battle.units[0].hp, 1000 - 50 + 16, 'hp');
});

test('might, weak, exposed, crit', () => {
  const first = (a: UnitBuild, b: UnitBuild): Extract<BattleEvent, { e: 'damage' }> => dmgTo(run([a], [b], 1, 1.5).events, 10, 'attack')[0];
  const dummy = unit('b', { maxHp: TANK }, [idle()]);
  eq(first(unit('a', { maxHp: TANK }, [atStart([{ t: 'status', status: 'might', stacks: 4 }]), sword(10)]), dummy).amount, 14, 'might');
  eq(first(unit('a', { maxHp: TANK }, [sword(10)]), unit('b', { maxHp: TANK }, [atStart([{ t: 'status', status: 'weak', stacks: 9 }])])).amount, 7, 'weak');
  eq(first(unit('a', { maxHp: TANK }, [atStart([{ t: 'status', status: 'exposed', stacks: 9 }]), sword(10)]), dummy).amount, 13, 'exposed');
  const c = first(unit('a', { maxHp: TANK, crit: 100, critDmg: 50 }, [sword(10)]), dummy);
  eq([c.amount, c.crit], [20, true], 'crit');
  const c2 = first(unit('a', { maxHp: TANK }, [sword(10, 1, { bonusCrit: 100 })]), dummy);
  eq([c2.amount, c2.crit], [15, true], 'bonusCrit');
  // proc damage: exposed + armor + barrier, never crits
  const procSrc = src(1, [eff('use', [{ t: 'damage', amount: 20, kind: 'proc' }])]);
  const r = run([unit('a', { maxHp: TANK, crit: 100, attack: 50 }, [atStart([{ t: 'status', status: 'exposed', stacks: 9 }]), procSrc])], [unit('b', { maxHp: TANK, armor: 60, barrier: 5 }, [])], 1, 1.5);
  const p = dmgTo(r.events, 10, 'proc')[0];
  eq([p.amount, p.absorbed, p.crit], [8, 5, false], 'proc: 20×1.3×0.5 = 13 → 5 absorbed');
});

test('lifesteal heals a percent of damage dealt (incl. barrier), carries fractions', () => {
  const r = run(
    [unit('a', { maxHp: 1000, lifesteal: 50 }, [sword(20)])],
    [unit('b', { maxHp: TANK, barrier: 8 }, [atStart([{ t: 'damage', amount: 100, kind: 'pure' }])])],
    1,
    1.5,
  );
  const h = of(r.events, 'heal');
  eq(h.map((x) => [x.amount, x.lifesteal]), [[10, true]], 'lifesteal heal');
  const r2 = run(
    [unit('a', { maxHp: 1000, lifesteal: 10 }, [sword(4)])],
    [unit('b', { maxHp: TANK }, [atStart([{ t: 'damage', amount: 100, kind: 'pure' }])])],
    1,
    10.5,
  );
  eq(of(r2.events, 'heal').reduce((s, x) => s + x.amount, 0), 4, '10 hits × 4 × 10%');
});

test('potency scales poison/burn/bleed sent to enemies only', () => {
  const r = run(
    [unit('a', { maxHp: TANK, potency: 50 }, [atStart([{ t: 'status', status: 'poison', stacks: 4 }, { t: 'status', status: 'burn', stacks: 1 }, { t: 'status', status: 'poison', stacks: 4, to: 'self' }, { t: 'status', status: 'slow', stacks: 4 }])])],
    [unit('b', { maxHp: TANK }, [])],
    1,
    0.1,
  );
  eq([r.battle.units[1].status.poison, r.battle.units[1].status.burn, r.battle.units[0].status.poison], [6, 2, 4], 'stacks');
  near(r.battle.units[1].status.slow, 3.9, 0.11, 'durations unaffected');
});

test('fatal: saves once, then dies', () => {
  const wick = src(undefined, [eff('fatal', [{ t: 'heal', amount: 30 }])]);
  const r = run([unit('a', { maxHp: 50 }, [wick])], [unit('b', { maxHp: TANK }, [sword(40)])], 1);
  const saved = of(r.events, 'saved');
  const deaths = of(r.events, 'death');
  eq(saved.length, 1, 'saved once');
  eq(saved[0].sourceId, wick.id, 'saved by');
  eq(deaths.length, 1, 'one death');
  check(deaths[0].t > saved[0].t, 'death after the save');
  eq(deaths[0].killerUid, 10, 'killer');
  eq(r.battle.winner, 1, 'winner');
  eq(dmgTo(r.events, 0, 'attack').length, 3, '50 → 10 → saved at 30 → dead');
});

test('lowHp fires exactly once; kill trigger fires', () => {
  const rally = src(undefined, [eff('lowHp', [{ t: 'heal', amount: 60 }])]);
  const trophy = src(undefined, [eff('kill', [{ t: 'gold', amount: 3 }])]);
  const r = run([unit('a', { maxHp: TANK }, [sword(30), trophy])], [unit('b', { maxHp: 100 }, [rally]), unit('c', { maxHp: 20 }, [])], 1);
  eq(of(r.events, 'proc').filter((p) => p.sourceKey === rally.key).length, 1, 'lowHp procs');
  eq(of(r.events, 'heal').filter((h) => h.uid === 10).map((h) => h.amount), [60], 'lowHp heal');
  eq(r.battle.winner, 0, 'winner');
  eq(r.battle.result().bonusGold, 6, 'kill gold for 2 kills');
});

test('charge action stays bounded', () => {
  const loop = src(1, [eff('use', [{ t: 'charge', seconds: 1, which: 'all' }, { t: 'damage', amount: 1 }])]);
  const loop2 = src(2, [eff('use', [{ t: 'charge', seconds: 1000, which: 'all' }]), eff('itemUse', [{ t: 'charge', seconds: 1000, which: 'all' }])]);
  const r = run([unit('a', { maxHp: TANK }, [loop, loop2, idle(3)])], [unit('b', { maxHp: TANK }, [idle()])], 1, 10);
  const perStep = new Map<string, number>();
  for (const u of of(r.events, 'use')) {
    const k = `${u.t}|${u.uid}|${u.sourceKey}`;
    perStep.set(k, (perStep.get(k) ?? 0) + 1);
  }
  check([...perStep.values()].every((n) => n === 1), 'a source fired twice in one step');
  const usesLoop = of(r.events, 'use').filter((u) => u.sourceKey === loop.key).length;
  check(usesLoop >= 88 && usesLoop <= 100, `self-charging item fires about once per step: ${usesLoop}`);
  const full = run([unit('a', { maxHp: 500 }, [loop, loop2])], [unit('b', { maxHp: 500 }, [loop, loop2])], 1);
  check(full.battle.done, 'looping fight ends');
});

test('fatigue ends every fight by maxTime; healing halved', () => {
  const r = run([unit('a', { maxHp: 100 }, [])], [unit('b', { maxHp: 100 }, [])], 1);
  check(r.battle.done && r.battle.time <= 40, `idle 100hp fight ends by fatigue: t=${r.battle.time}`);
  eq(r.battle.winner, 0, 'double KO goes to the player (side 0)');
  eq(of(r.events, 'fatigue')[0], { e: 'fatigue', t: BATTLE.fatigueStart, level: 1 }, 'first fatigue pulse');
  eq(dmgTo(r.events, 0, 'fatigue').slice(0, 3).map((d) => d.amount), [4, 12, 24], 'sudden death damage: level² × 2 plus 2% of max hp per level');
  const im = (): UnitBuild => unit('im', { maxHp: 1e7, regen: 1e6, armor: 1e5, dodge: 60 }, [sword(1), src(undefined, [eff('fatal', [{ t: 'heal', amount: 1e9 }])])]);
  const r2 = run([im()], [im()], 1);
  check(r2.battle.done && r2.battle.time < BATTLE.maxTime - 5, `sudden death ends even immortals, well before maxTime: ${r2.battle.time}`);
  eq(of(r2.events, 'end').length, 1, 'end once');
  // two huge units: the one that has taken more damage falls first
  const r3 = run([unit('a', { maxHp: 1e7 }, [sword(50000)])], [unit('b', { maxHp: 1e7 }, [sword(10)])], 1);
  check(r3.battle.winner === 0 && r3.battle.time < BATTLE.maxTime, `the less hurt side outlasts sudden death: t=${r3.battle.time}`);
  // healing fades out in sudden death
  const healer = src(1, [eff('use', [{ t: 'heal', amount: 10 }])]);
  const r4 = run([unit('a', { maxHp: 5000 }, [healer])], [unit('b', { maxHp: 5000 }, [atStart([{ t: 'damage', amount: 2000, kind: 'pure' }])])], 1);
  const heals = of(r4.events, 'heal');
  check(heals.filter((h) => h.t < 29.9).every((h) => h.amount === 10), 'full heals before fatigue');
  const late = heals.filter((h) => h.t > 30.05);
  check(late.length > 3 && late.every((h) => h.amount < 10), 'smaller heals in sudden death');
  check(late.every((h, i) => i === 0 || h.amount <= late[i - 1].amount), 'heals keep shrinking');
  check(!heals.some((h) => h.t > BATTLE.fatigueStart + BATTLE.fatigueEvery * BATTLE.suddenHealFade), 'no healing once it has faded out');
  for (let seed = 1; seed <= 40; seed++) {
    const [a, b] = midFight();
    const s = simulate(a, b, seed);
    check(s.time <= BATTLE.maxTime + 1e-6 && s.winner !== null, `seed ${seed} ended t=${s.time}`);
  }
});

test('targeting with 3 enemies: enemy / allEnemies / randomEnemy', () => {
  const foes = (): UnitBuild[] => [unit('x', { maxHp: 30 }, []), unit('y', { maxHp: 30 }, []), unit('z', { maxHp: 30 }, [])];
  const r = run([unit('a', { maxHp: TANK }, [sword(10)])], foes(), 1);
  eq(dmgTo(r.events, 10).length + dmgTo(r.events, 11).length + dmgTo(r.events, 12).length, 9, 'hits');
  eq(of(r.events, 'damage').filter((d) => d.kind === 'attack').map((d) => d.uid), [10, 10, 10, 11, 11, 11, 12, 12, 12], 'front-most first');
  eq(of(r.events, 'death').map((d) => d.uid), [10, 11, 12], 'death order');
  eq(r.battle.winner, 0, 'winner');
  const r2 = run([unit('a', { maxHp: TANK }, [sword(10, 1, { to: 'allEnemies' })])], foes(), 1);
  eq(of(r2.events, 'damage').filter((d) => d.kind === 'attack').length, 9, 'allEnemies hits');
  check(r2.battle.time <= 3.01, `cleave kills all in 3 swings: ${r2.battle.time}`);
  const big = (): UnitBuild[] => [unit('x', { maxHp: TANK }, []), unit('y', { maxHp: TANK }, []), unit('z', { maxHp: TANK }, [])];
  const r3 = run([unit('a', { maxHp: TANK }, [sword(1, 0.2, { to: 'randomEnemy' })])], big(), 4, 29);
  const counts = [10, 11, 12].map((u) => dmgTo(r3.events, u, 'attack').length);
  const total = counts[0] + counts[1] + counts[2];
  check(counts.every((c) => c > total * 0.25 && c < total * 0.42), `random spread ${counts.join('/')}`);
  // multi-hit: second hit retargets when the first target dies
  const r4 = run([unit('a', { maxHp: TANK }, [sword(30, 1, { hits: 3 })])], foes(), 1, 1.2);
  eq(of(r4.events, 'death').map((d) => d.uid), [10, 11, 12], 'multi-hit retargets');
});

test('gold: only side 0 earns bonus gold', () => {
  const purse = (): Source => src(1, [eff('use', [{ t: 'gold', amount: 2 }])]);
  const r = run([unit('a', { maxHp: TANK }, [purse()])], [unit('b', { maxHp: TANK }, [purse(), purse()])], 1, 5);
  eq(r.battle.result().bonusGold, 10, 'side 0 gold');
  const r2 = run([unit('a', { maxHp: TANK }, [])], [unit('b', { maxHp: TANK }, [purse()])], 1, 5);
  eq(r2.battle.result().bonusGold, 0, 'side 1 gold ignored');
});

test('triggers: hit/hurt procs do not loop, applyDebuff does not chain', () => {
  const venom = src(undefined, [eff('hit', [{ t: 'status', status: 'poison', stacks: 1 }, { t: 'damage', amount: 2 }])]);
  const echo = src(undefined, [eff('applyDebuff', [{ t: 'status', status: 'burn', stacks: 1 }, { t: 'status', status: 'weak', stacks: 1 }])]);
  const spikes = src(undefined, [eff('hurt', [{ t: 'damage', amount: 3 }, { t: 'damage', amount: 1, kind: 'attack' }])]);
  const mirror = src(undefined, [eff('hit', [{ t: 'damage', amount: 1, kind: 'attack' }])]);
  const r = run([unit('a', { maxHp: TANK }, [sword(10), venom, echo, mirror])], [unit('b', { maxHp: TANK }, [spikes, mirror, idle()])], 1, 1.5);
  eq(of(r.events, 'use').filter((u) => u.uid === 0).length, 1, 'one swing');
  eq(r.battle.units[1].status.poison, 1, 'poison from hit');
  eq(of(r.events, 'status').filter((s) => s.uid === 10 && s.status === 'burn' && s.delta > 0).length, 1, 'applyDebuff fired once (its own burn/weak did not chain)');
  eq(of(r.events, 'proc').filter((p) => p.sourceKey === echo.key).length, 1, 'echo procs');
  eq(dmgTo(r.events, 10, 'proc').map((d) => d.amount), [2], 'hit proc');
  eq(dmgTo(r.events, 0, 'proc').map((d) => d.amount), [3], 'hurt proc');
  // explicit attacks inside reactive triggers resolve but fire no further triggers
  eq(dmgTo(r.events, 10, 'attack').length, 2, 'swing + one mirror attack');
  eq(dmgTo(r.events, 0, 'attack').length, 1, 'one riposte');
  eq(of(r.events, 'proc').filter((p) => p.sourceKey === mirror.key).length, 1, 'mirror fired once');
});

test('gating: chance, every, limit, icd, when', () => {
  const every3 = src(undefined, [eff('hit', [{ t: 'gold', amount: 1 }], { every: 3 })]);
  const limit2 = src(undefined, [eff('hit', [{ t: 'gold', amount: 100 }], { limit: 2 })]);
  const icd = src(undefined, [eff('hit', [{ t: 'gold', amount: 10000 }], { icd: 5 })]);
  const r = run([unit('a', { maxHp: TANK }, [sword(1, 0.5), every3, limit2, icd])], [unit('b', { maxHp: TANK }, [])], 1, 15.2);
  const hits = dmgTo(r.events, 10, 'attack').length;
  eq(hits, 30, 'hits');
  eq(r.battle.result().bonusGold, 10 + 200 + 30000, 'every 3rd of 30, limit 2, icd 5s over 15s');
  let procs = 0;
  let total = 0;
  for (let seed = 1; seed <= 5; seed++) {
    const ch = src(undefined, [eff('hit', [{ t: 'gold', amount: 1 }], { chance: 25 })]);
    const rr = run([unit('a', { maxHp: TANK }, [sword(1, 0.2), ch])], [unit('b', { maxHp: TANK }, [])], seed, 29);
    procs += rr.battle.result().bonusGold;
    total += dmgTo(rr.events, 10, 'attack').length;
  }
  near(procs / total, 0.25, 0.05, 'chance 25%');
  const exec = src(1, [eff('use', [{ t: 'damage', amount: 500, kind: 'pure' }], { when: [{ by: 'targetMissingHpPct', min: 50 }] })]);
  const r2 = run([unit('a', { maxHp: TANK }, [sword(10, 0.5), exec])], [unit('b', { maxHp: 100 }, [])], 1);
  eq(dmgTo(r2.events, 10, 'pure').length, 1, 'execute fired once it was allowed');
  check(dmgTo(r2.events, 10, 'pure')[0].t >= 2.5, 'execute waited for 50% missing hp');
  const calm = src(1, [eff('use', [{ t: 'gold', amount: 1 }], { when: [{ by: 'time', max: 3 }] })]);
  const r3 = run([unit('a', { maxHp: TANK }, [calm])], [unit('b', { maxHp: TANK }, [])], 1, 10);
  eq(r3.battle.result().bonusGold, 3, 'when max');
});

test('scale terms', () => {
  const amount = (by: string, mult: number, a: Partial<UnitBuild> = {}, selfStart: Action[] = [], foeStart: Action[] = []): number => {
    const s = src(1, [eff('use', [{ t: 'damage', kind: 'pure', amount: { base: 1, scale: [{ by, mult }] } }])], { adjacent: 3 });
    const r = run(
      [{ ...unit('a', { maxHp: 200, armor: 40 }, [atStart(selfStart), s]), ...a }],
      [unit('b', { maxHp: 400 }, [atStart(foeStart)])],
      1,
      1.05,
    );
    return dmgTo(r.events, 10, 'pure').filter((d) => d.sourceId === s.id)[0].amount;
  };
  eq(amount('stat:armor', 0.5), 21, 'stat:armor');
  eq(amount('self:might', 2, {}, [{ t: 'status', status: 'might', stacks: 5 }]), 11, 'self:might');
  eq(amount('target:poison', 1, {}, [{ t: 'status', status: 'poison', stacks: 7 }]), 8, 'target:poison');
  eq(amount('targetDebuffs', 10, {}, [{ t: 'status', status: 'poison', stacks: 1 }, { t: 'status', status: 'weak', stacks: 9 }, { t: 'status', status: 'slow', stacks: 9 }]), 31, 'targetDebuffs');
  eq(amount('selfBuffs', 10, {}, [{ t: 'status', status: 'might', stacks: 1 }, { t: 'status', status: 'thorns', stacks: 2 }]), 21, 'selfBuffs');
  eq(amount('missingHpPct', 1, {}, [], [{ t: 'damage', amount: 50, kind: 'pure' }]), 26, 'missingHpPct');
  eq(amount('targetMissingHpPct', 1, {}, [{ t: 'damage', amount: 100, kind: 'pure' }]), 26, 'targetMissingHpPct');
  eq(amount('targetMaxHp', 0.1), 41, 'targetMaxHp');
  eq(amount('selfMaxHp', 0.1), 21, 'selfMaxHp');
  eq(amount('adjacent', 4), 13, 'adjacent');
  eq(amount('setCount:ember', 5, { setCounts: { ember: 4 } }), 21, 'setCount');
  eq(amount('setCount:none', 5), 1, 'setCount missing');
  eq(amount('uses', 7), 8, 'uses (counts the current use)');
  eq(amount('time', 10), 11, 'time');
});

test('cleanse / strip / multiplyStatus / stat', () => {
  const debuffs: Action[] = [
    { t: 'status', status: 'poison', stacks: 9 },
    { t: 'status', status: 'burn', stacks: 4 },
    { t: 'status', status: 'stun', stacks: 1 },
    { t: 'status', status: 'slow', stacks: 20 },
  ];
  const r = run([unit('a', { maxHp: TANK }, [atStart(debuffs)])], [unit('b', { maxHp: TANK }, [atStart([{ t: 'cleanse', count: 2 }])])], 1, 0.1);
  const st = r.battle.units[1].status;
  eq([st.stun, st.slow > 19, st.poison, st.burn], [0, false, 9, 4], 'cleanse removes stun then highest');
  const r2 = run(
    [unit('a', { maxHp: TANK }, [atStart([{ t: 'strip', status: 'barrier', stacks: 6 }, { t: 'strip', status: 'thorns', stacks: 'all' }, { t: 'status', status: 'poison', stacks: 3 }, { t: 'multiplyStatus', status: 'poison', factor: 2 }, { t: 'stat', stat: 'armor', amount: -5, to: 'enemy' }, { t: 'stat', stat: 'maxHp', amount: 50 }])])],
    [unit('b', { maxHp: TANK, barrier: 10, thorns: 4, armor: 20 }, [])],
    1,
    0.1,
  );
  const b = r2.battle.units[1];
  eq([b.status.barrier, b.status.thorns, b.status.poison, b.stats.armor], [4, 0, 6, 15], 'strip/multiply/stat');
  eq([r2.battle.units[0].stats.maxHp, r2.battle.units[0].hp], [TANK + 50, TANK + 50], 'maxHp gain heals');
  eq(of(r2.events, 'stat').length, 2, 'stat events');
});

test('status events: duration statuses emit on apply and expiry only', () => {
  const r = run([unit('a', { maxHp: TANK }, [atStart([{ t: 'status', status: 'slow', stacks: 2 }])])], [unit('b', { maxHp: TANK }, [])], 1, 5);
  const ev = of(r.events, 'status').filter((s) => s.status === 'slow');
  eq(ev.map((s) => [s.t, s.delta > 0, s.total]), [[0, true, 2], [2, false, 0]], 'slow events');
});

test('defensive: malformed content never throws', () => {
  const junk = {
    name: 'junk',
    visual: 'rat',
    stats: { maxHp: NaN, attack: Infinity } as unknown as Stats,
    sources: [
      { key: 'j1', id: 'j1', name: 'j', type: 'item', cooldown: 0, effects: [{ trigger: 'use', actions: [{ t: 'damage', amount: { base: NaN, scale: [{ by: 'nonsense:thing', mult: 2 }] }, hits: 9999 }, { t: 'status', status: 'frostbite', stacks: 3 }, { t: 'wat' }] }] },
      { key: 'j2', id: 'j2', name: 'j', type: 'item', cooldown: -4, effects: [{ trigger: 'use', actions: [{ t: 'heal', amount: -5 }, { t: 'charge', seconds: NaN }, { t: 'stat', stat: 'luck', amount: 3 }, { t: 'damage', amount: 1, to: 'nobody' }] }, { trigger: 'whenever', actions: [] }, { trigger: 'hit' }, null] },
      { key: 'j3', id: 'j3', name: 'j', type: 'item', effects: [{ trigger: 'use', actions: [{ t: 'damage', amount: 5 }] }, { trigger: 'tick', actions: [{ t: 'multiplyStatus', status: 'poison', factor: Infinity, to: 'self' }, { t: 'status', status: 'poison', stacks: 1e308, to: 'self' }] }] },
      null,
    ],
  } as unknown as UnitBuild;
  const warn = console.warn;
  let warned = 0;
  console.warn = () => void warned++;
  try {
    const r = run([junk], [junk], 1);
    check(r.battle.done, 'junk fight ended');
    const r2 = run([], [junk], 1);
    eq(r2.battle.winner, 1, 'empty side loses');
    const s = simulate([junk, junk, junk], [junk], 3);
    check(s.winner !== null && Number.isFinite(s.time), 'simulate junk');
  } finally {
    console.warn = warn;
  }
  eq(warned, 1, 'unknown scale term warned once');
});

// ---------------------------------------------------------------------------------------------
// benchmark
// ---------------------------------------------------------------------------------------------

{
  const [a, b] = midFight();
  for (let i = 0; i < 300; i++) simulate(a, b, i + 1);
  const N = 5000;
  let wins = 0;
  let time = 0;
  let events = 0;
  const t0 = performance.now();
  for (let i = 0; i < N; i++) {
    const r = simulate(a, b, i + 1);
    if (r.winner === 0) wins++;
    time += r.time;
    events += r.events;
  }
  const ms = performance.now() - t0;
  console.log(
    `\nbench: ${N} fights in ${ms.toFixed(0)} ms = ${Math.round((N / ms) * 1000)} fights/sec ` +
      `(avg fight ${(time / N).toFixed(1)}s, ${(events / N).toFixed(0)} events, side 0 wins ${((wins / N) * 100).toFixed(1)}%)`,
  );
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
