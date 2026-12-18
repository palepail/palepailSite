/**
 * Emberwick content — turning EnemyDefs into battle-ready units and rounds into encounters.
 *
 * Enemy numbers are authored at "level 1" (see ./enemies). Two curves take them down the Wick:
 *   hp factor     = hpMult  × Π (1 + (hpGrowth − 1) × hpGrowthDamp ^ i)   for i = 0 … round − 2
 *   attack factor = atkMult × Π (1 + (atkGrowth − 1) × atkGrowthDamp ^ i)
 * (with a damp of 1 these are plain hpGrowth ^ (round − 1) curves).
 * The attack factor multiplies the attack/barrier/regen stats AND the flat parts of
 * damage, heal and intensity-status amounts inside abilities, so a round-18 poisoner applies far
 * more poison than a round-2 one. Thorns and bleed, which are paid once per hero action, follow
 * the factor ^ SCALING.perHitExp. Durations, evade, percentages and stat-/hp-/status-relative
 * scale terms are left alone (they already follow the unit).
 *
 * An encounter is normalised: whatever the composition, every unit is multiplied by
 * refThreat / totalThreat, so total enemy hp and dps sit on the curve and composition only changes
 * the *shape* of the fight. Groups get a small bonus because focus fire thins their damage early.
 */
import type {
  Action,
  Amount,
  AmountLike,
  Effect,
  EnemyDef,
  Rng,
  Source,
  StatKey,
  Stats,
  StatusId,
  UnitBuild,
} from '../types';
import { ENEMIES } from './enemies';

// ---------------------------------------------------------------------------------------------
// Tunables — the balance pass should only need to touch this object
// ---------------------------------------------------------------------------------------------

export const SCALING = {
  /** Global multipliers on every enemy (1 = as authored: ~40 hp / ~3 dps at round 1). */
  hpMult: 2.05,
  atkMult: 4.2,
  /** Growth from round 1 to round 2. */
  hpGrowth: 1.38,
  atkGrowth: 1.12,
  /** Each later round's growth rate is the previous one's × this (1 = plain geometric growth).
   *  The hero's power climbs fastest in the first shops, so the dark has to as well. */
  hpGrowthDamp: 0.94,
  atkGrowthDamp: 1,
  /** Extra per-round growth applied on top for every round past `endlessFrom`. */
  endlessFrom: 20,
  endlessHpGrowth: 1.04,
  endlessAtkGrowth: 1.03,
  /** Armor is a percentage-like stat; it only creeps up: armor × (1 + armorPerRound × (round−1)). */
  armorPerRound: 0.02,
  /** Thorns answer every hit and bleed answers every item use, and the hero's hit and use rates
   *  grow with every item bought. So enemy thorns and bleed follow the attack factor raised to
   *  this power instead of the factor itself (otherwise they scale twice). */
  perHitExp: 0.5,
  /** Poison and burn ignore armor, barrier, dodge and blind, which soak most of an attack by the
   *  late rounds. Enemy poison/burn stacks are the attack factor × this so they do not outgrow it. */
  dotMult: 0.5,
  /** An encounter's total threat is normalised to this (a lone threat-2 enemy is "as authored"). */
  refThreat: 2,
  /** Bonus per unit beyond the first (groups lose damage as members die). */
  groupHpBonus: 0.1,
  groupAtkBonus: 0.06,
  /** Composition complexity allowed per round: min(threatMax, threatBase + threatPerRound × (round−1)). */
  threatBase: 2.2,
  threatPerRound: 0.3,
  threatMax: 7,
  /** Rounds up to this one only ever field solo or duo fodder/bruisers. */
  gentleRounds: 3,
  /** The round before a boss tends towards an elite fight. */
  preBossEliteChance: 60,
  boss: {
    every: 5,
    /** Order of bosses at rounds 5, 10, 15, 20; cycles afterwards. */
    order: ['boss_bellringer', 'boss_broodmother', 'boss_tallowking', 'boss_snuffer'],
    hpMult: 0.8,
    atkMult: 0.58,
    /** From this round on, bosses bring one add… */
    addFromRound: 25,
    /** …which fights at this fraction of a normal lone enemy of that depth. */
    addShare: 0.35,
    /** Each full cycle of four bosses past the first multiplies boss hp/attack again. */
    cycleHpMult: 1.15,
    cycleAtkMult: 1.1,
  },
};

// ---------------------------------------------------------------------------------------------
// Unit scaling
// ---------------------------------------------------------------------------------------------

const INTENSITY: Record<StatusId, boolean> = {
  poison: true,
  burn: true,
  bleed: true,
  regen: true,
  might: true,
  barrier: true,
  thorns: true,
  evade: false,
  blind: false,
  slow: false,
  weak: false,
  exposed: false,
  stun: false,
  haste: false,
};

/** Stats whose `stat` action amounts scale with the attack factor. */
const POWER_STATS: Partial<Record<StatKey, boolean>> = { attack: true, thorns: true, barrier: true, regen: true };

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Scale terms that already follow the unit (or the hero) and must not be scaled again. */
function isRelativeTerm(by: string): boolean {
  return (
    by.startsWith('stat:') ||
    by.startsWith('self:') ||
    by.startsWith('target:') ||
    by.startsWith('setCount:') ||
    by === 'selfMaxHp' ||
    by === 'targetMaxHp' ||
    by === 'adjacent'
  );
}

function scaleAmount(a: AmountLike, f: number, minOne = false): AmountLike {
  if (typeof a === 'number') {
    const v = round2(a * f);
    return minOne && a >= 1 ? Math.max(1, v) : v;
  }
  const base = round2(a.base * f);
  const out: Amount = { base: minOne && a.base >= 1 ? Math.max(1, base) : base };
  if (a.scale) {
    out.scale = a.scale.map((t) => (isRelativeTerm(t.by) ? { ...t } : { by: t.by, mult: round2(t.mult * f) }));
  }
  return out;
}

/** Factor for effects that are paid per hero action (thorns, bleed). */
function perHit(f: number): number {
  return Math.pow(Math.max(0, f), SCALING.perHitExp);
}

function scaleAction(a: Action, f: number): Action {
  switch (a.t) {
    case 'damage':
      return { ...a, amount: scaleAmount(a.amount, f) };
    case 'heal':
      return { ...a, amount: scaleAmount(a.amount, f) };
    case 'status':
      if (!INTENSITY[a.status]) return { ...a };
      if (a.status === 'bleed' || a.status === 'thorns') return { ...a, stacks: scaleAmount(a.stacks, perHit(f), true) };
      if (a.status === 'poison' || a.status === 'burn') return { ...a, stacks: scaleAmount(a.stacks, f * SCALING.dotMult, true) };
      return { ...a, stacks: scaleAmount(a.stacks, f, true) };
    case 'strip':
      return a.stacks !== 'all' && INTENSITY[a.status] ? { ...a, stacks: scaleAmount(a.stacks, f) } : { ...a };
    case 'stat':
      return POWER_STATS[a.stat] ? { ...a, amount: scaleAmount(a.amount, f) } : { ...a };
    default:
      return { ...a };
  }
}

function scaleEffect(e: Effect, f: number): Effect {
  return { ...e, actions: e.actions.map((a) => scaleAction(a, f)) };
}

/** Π (1 + (growth − 1) × damp ^ i) for i = 0 … round − 2. */
function damped(growthRate: number, damp: number, round: number): number {
  let f = 1;
  let g = growthRate - 1;
  for (let i = 1; i < round; i++) {
    f *= 1 + g;
    g *= damp;
  }
  return f;
}

function growth(round: number): { hp: number; atk: number } {
  const r = Math.max(1, Math.floor(round));
  const past = Math.max(0, r - SCALING.endlessFrom);
  return {
    hp: SCALING.hpMult * damped(SCALING.hpGrowth, SCALING.hpGrowthDamp, r) * Math.pow(SCALING.endlessHpGrowth, past),
    atk: SCALING.atkMult * damped(SCALING.atkGrowth, SCALING.atkGrowthDamp, r) * Math.pow(SCALING.endlessAtkGrowth, past),
  };
}

/**
 * How much the hp curve has grown by `round`, relative to round 1 (1 at round 1). The arena uses
 * it to keep hero-versus-hero fights about as long as a descent fight of the same depth.
 */
export function roundHpFactor(round: number): number {
  return growth(round).hp / SCALING.hpMult;
}

function buildUnit(def: EnemyDef, round: number, hpMult: number, atkMult: number): UnitBuild {
  const g = growth(round);
  const hpF = g.hp * hpMult;
  const atkF = g.atk * atkMult;
  const r = Math.max(1, Math.floor(round));

  const stats: Stats = { ...def.stats };
  stats.maxHp = Math.max(1, Math.round(def.stats.maxHp * hpF));
  stats.attack = Math.round(def.stats.attack * atkF * 10) / 10;
  stats.thorns = Math.round(def.stats.thorns * perHit(atkF));
  stats.barrier = Math.round(def.stats.barrier * atkF);
  stats.regen = Math.round(def.stats.regen * atkF);
  stats.armor = Math.round(def.stats.armor * (1 + SCALING.armorPerRound * (r - 1)));
  if (def.stats.thorns > 0) stats.thorns = Math.max(1, stats.thorns);

  const sources: Source[] = def.abilities.map((ab, i) => {
    const s: Source = {
      key: `ability:${i}`,
      id: ab.id,
      name: ab.name,
      type: 'ability',
      effects: ab.effects.map((e) => scaleEffect(e, atkF)),
    };
    if (ab.cooldown !== undefined) s.cooldown = ab.cooldown;
    return s;
  });

  const unit: UnitBuild = { name: def.name, visual: def.visual, stats, sources };
  if (def.boss) unit.boss = true;
  return unit;
}

/**
 * A battle-ready enemy for the given round. `mult` (default 1) multiplies both the hp and the
 * attack factor — the encounter builder uses it to share one budget between several units.
 */
export function enemyUnit(def: EnemyDef, round: number, mult = 1): UnitBuild {
  return buildUnit(def, round, mult, mult);
}

// ---------------------------------------------------------------------------------------------
// Composition
// ---------------------------------------------------------------------------------------------

type Role = 'fodder' | 'bruiser' | 'caster' | 'tank' | 'elite';

/** Which enemies can fill which slot. An enemy may serve several roles. */
const ROLES: Record<Role, string[]> = {
  fodder: ['rat', 'plague_rat', 'moth', 'moth_swarm', 'wisp'],
  bruiser: ['husk', 'rot_husk', 'crow', 'tallow', 'bramble', 'hound', 'mimic', 'cultist'],
  caster: ['witch', 'cultist', 'tallow', 'wisp'],
  tank: ['bramble', 'knight', 'golem', 'husk'],
  elite: ['knight', 'cinder_knight', 'golem', 'wraith'],
};

/** Front-to-back order: index 0 is the front-most unit (what the hero hits first). */
const ROLE_ORDER: Role[] = ['tank', 'elite', 'bruiser', 'fodder', 'caster'];

interface Template {
  slots: Role[];
  minRound: number;
  weight: number;
  /** Not used after this round (keeps late rounds from fielding a lone rat pair). */
  maxRound?: number;
}

const TEMPLATES: Template[] = [
  { slots: ['bruiser'], minRound: 1, weight: 5, maxRound: 9 },
  { slots: ['fodder', 'fodder'], minRound: 1, weight: 4, maxRound: 7 },
  { slots: ['fodder', 'fodder', 'fodder'], minRound: 4, weight: 3 },
  { slots: ['bruiser', 'fodder'], minRound: 4, weight: 5 },
  { slots: ['elite'], minRound: 6, weight: 3 },
  { slots: ['tank', 'caster'], minRound: 5, weight: 5 },
  { slots: ['bruiser', 'bruiser'], minRound: 6, weight: 4 },
  { slots: ['caster', 'fodder', 'fodder'], minRound: 6, weight: 3 },
  { slots: ['elite', 'fodder'], minRound: 7, weight: 4 },
  { slots: ['elite', 'caster'], minRound: 8, weight: 4 },
  { slots: ['tank', 'bruiser', 'fodder'], minRound: 11, weight: 4 },
  { slots: ['elite', 'bruiser'], minRound: 12, weight: 4 },
  { slots: ['elite', 'caster', 'fodder'], minRound: 14, weight: 4 },
  { slots: ['elite', 'elite'], minRound: 16, weight: 2 },
];

const ENEMY_MAP: Record<string, EnemyDef> = {};
for (const e of ENEMIES) ENEMY_MAP[e.id] = e;

function threatBudget(round: number): number {
  return Math.min(SCALING.threatMax, SCALING.threatBase + SCALING.threatPerRound * (round - 1));
}

function candidates(role: Role, round: number): EnemyDef[] {
  return ROLES[role]
    .map((id) => ENEMY_MAP[id])
    .filter((d): d is EnemyDef => !!d && !d.boss && d.minRound <= round);
}

function weightedPick<T extends { weight: number }>(list: T[], rng: Rng): T {
  let total = 0;
  for (const t of list) total += t.weight;
  let roll = rng.next() * total;
  for (const t of list) {
    roll -= t.weight;
    if (roll < 0) return t;
  }
  return list[list.length - 1];
}

function isBossRound(round: number): boolean {
  return round > 0 && round % SCALING.boss.every === 0;
}

function pickComposition(round: number, rng: Rng): { def: EnemyDef; role: Role }[] {
  const budget = threatBudget(round);
  let pool = TEMPLATES.filter((t) => t.minRound <= round && (t.maxRound === undefined || round <= t.maxRound));
  if (round <= SCALING.gentleRounds) {
    pool = pool.filter((t) => t.slots.length <= 2 && t.slots.every((s) => s === 'fodder' || s === 'bruiser'));
  } else if (isBossRound(round + 1) && rng.chance(SCALING.preBossEliteChance)) {
    const elites = pool.filter((t) => t.slots.includes('elite'));
    if (elites.length) pool = elites;
  }

  for (let attempt = 0; attempt < 12 && pool.length; attempt++) {
    const tpl = weightedPick(pool, rng);
    const picked: { def: EnemyDef; role: Role }[] = [];
    let ok = true;
    for (const role of tpl.slots) {
      // Fodder may repeat (a pack of rats); anything bigger should not be a mirror match.
      const opts = candidates(role, round).filter(
        (d) => role === 'fodder' || !picked.some((p) => p.def.id === d.id),
      );
      if (!opts.length) {
        ok = false;
        break;
      }
      picked.push({ def: rng.pick(opts), role });
    }
    if (!ok) continue;
    let threat = 0;
    for (const p of picked) threat += p.def.threat;
    if (threat > budget + 0.001) continue;
    return picked;
  }

  // Fallback: the plainest thing that can exist this round.
  const plain = candidates('bruiser', round);
  return [{ def: plain.length ? rng.pick(plain) : ENEMY_MAP['husk'], role: 'bruiser' }];
}

function bossFor(round: number): { def: EnemyDef; cycle: number } {
  const order = SCALING.boss.order;
  const n = Math.max(1, Math.round(round / SCALING.boss.every)) - 1;
  return { def: ENEMY_MAP[order[n % order.length]], cycle: Math.floor(n / order.length) };
}

/**
 * The enemy side for a round: 1–3 units, front-most first. Deterministic for a given rng state.
 * Boss rounds (every 5th) field the boss alone through round 20; in the endless descent bosses
 * cycle, grow per cycle and bring one add from `SCALING.boss.addFromRound`.
 */
export function buildEncounter(round: number, rng: Rng): UnitBuild[] {
  const r = Math.max(1, Math.floor(round));

  if (isBossRound(r)) {
    const { def, cycle } = bossFor(r);
    const b = SCALING.boss;
    const units = [
      buildUnit(def, r, b.hpMult * Math.pow(b.cycleHpMult, cycle), b.atkMult * Math.pow(b.cycleAtkMult, cycle)),
    ];
    if (r >= b.addFromRound) {
      const adds = [...candidates('caster', r), ...candidates('fodder', r)];
      if (adds.length) {
        const add = rng.pick(adds);
        units.push(enemyUnit(add, r, (b.addShare * SCALING.refThreat) / add.threat));
      }
    }
    return units;
  }

  const comp = pickComposition(r, rng);
  comp.sort((a, b) => ROLE_ORDER.indexOf(a.role) - ROLE_ORDER.indexOf(b.role));
  let threat = 0;
  for (const c of comp) threat += c.def.threat;
  const share = SCALING.refThreat / threat;
  const extra = comp.length - 1;
  const hpMult = share * (1 + SCALING.groupHpBonus * extra);
  const atkMult = share * (1 + SCALING.groupAtkBonus * extra);
  return comp.map((c) => buildUnit(c.def, r, hpMult, atkMult));
}

// ---------------------------------------------------------------------------------------------
// Flavour
// ---------------------------------------------------------------------------------------------

const ROOMS: string[] = [
  'The Cellar Stair',
  'A Pantry of Candle Ends',
  'The Dripping Landing',
  'Hall of Hung Coats',
  'The Belfry', // 5 — the Bellringer
  'The Thorn Garden, Indoors',
  'A Chapel with No Door',
  'The Wax Works',
  'The Quiet Nursery',
  'The Nest', // 10 — the Broodmother
  'The Flooded Library',
  'Gallery of Turned Portraits',
  'The Long Table',
  'The Antechamber',
  'The Throne of Drippings', // 15 — the Tallow King
  'The Unswept Stair',
  'A Room That Remembers You',
  'The Ember Vault',
  'The Last Landing',
  'The Bottom of the Wick', // 20 — the Snuffer
];

const DEEP_ROOMS: string[] = [
  'A Stair That Should Not Be',
  'The Same Room, Darker',
  'Somewhere Under the Bottom',
  'The Hall of Second Tries',
];

const BOSS_RETURN: Record<string, string> = {
  boss_bellringer: 'The Belfry, Again',
  boss_broodmother: 'The Nest, Regrown',
  boss_tallowking: 'The Throne, Relit',
  boss_snuffer: 'Below the Bottom',
};

/** A short title for the room the round is fought in. */
export function encounterPreview(round: number): string {
  const r = Math.max(1, Math.floor(round));
  if (r <= ROOMS.length) return ROOMS[r - 1];
  if (isBossRound(r)) return BOSS_RETURN[bossFor(r).def.id] ?? 'Something Familiar';
  return DEEP_ROOMS[(r - ROOMS.length - 1) % DEEP_ROOMS.length];
}
