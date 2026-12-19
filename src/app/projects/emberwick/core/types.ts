/**
 * Emberwick — shared contracts.
 *
 * Emberwick is a 1-hero autobattler roguelite. Between fights the player buys items that occupy
 * cells of a backpack grid; in a fight every item acts on its own cooldown. This file is the single
 * source of truth for the data shapes and the combat rules. Nothing here imports Angular or
 * three.js: `core/` must run headless in Node (balance scripts) as well as in the browser.
 *
 * Keep this file to types, constants and tiny pure helpers.
 */

// ---------------------------------------------------------------------------------------------
// Stats
// ---------------------------------------------------------------------------------------------

export interface Stats {
  /** Maximum hit points. */
  maxHp: number;
  /** Flat damage added to every attack hit (before multipliers). */
  attack: number;
  /** Reduces attack/proc damage: taken = dmg * 60 / (60 + armor). Never affects pure damage. */
  armor: number;
  /** Percent. Cooldowns charge (100 + haste)% as fast. May go negative; floor at -60. */
  haste: number;
  /** Percent chance for an attack hit to crit. */
  crit: number;
  /** Percent bonus damage on a crit, added on top of the base +50%. */
  critDmg: number;
  /** Percent of attack damage dealt (after armor/barrier) healed to the attacker. */
  lifesteal: number;
  /** Percent chance to dodge an incoming attack hit. Capped at 60. */
  dodge: number;
  /** Hit points healed on every 1s tick. */
  regen: number;
  /** Percent bonus to stacks of *intensity* debuffs this unit applies (poison, burn, bleed). */
  potency: number;
  /** Thorns stacks the unit starts every battle with. */
  thorns: number;
  /** Barrier the unit starts every battle with. */
  barrier: number;
}

export type StatKey = keyof Stats;

export const ZERO_STATS: Readonly<Stats> = Object.freeze({
  maxHp: 0,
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
});

// ---------------------------------------------------------------------------------------------
// Statuses
// ---------------------------------------------------------------------------------------------

/**
 * Every status is stored as a single number per unit.
 *
 * INTENSITY statuses — the number is a stack count:
 *  - poison   debuff. Each 1s tick: take `stacks` pure damage. Never decays on its own.
 *  - burn     debuff. Each 1s tick: take `stacks` pure damage, then lose 25% of stacks (min 1).
 *  - bleed    debuff. Whenever the afflicted unit uses an item (any cooldown trigger): take
 *             `stacks` pure damage. Loses 1 stack per 1s tick.
 *  - regen    buff.   Each 1s tick: heal `stacks`, then lose 1 stack.
 *  - might    buff.   +1 damage per attack hit per stack. Permanent for the battle.
 *  - barrier  buff.   Absorbs attack/proc damage (after armor) point for point. Not pure damage.
 *  - thorns   buff.   When hit by an attack, the attacker takes `stacks` pure damage. Permanent.
 *  - evade    buff.   The next attack hit against this unit misses and consumes 1 stack.
 *
 * DURATION statuses — the number is seconds remaining; applying adds seconds:
 *  - blind    debuff. Attack hits miss 50% of the time.
 *  - slow     debuff. Cooldowns charge 35% slower.
 *  - weak     debuff. Deals 30% less attack damage.
 *  - exposed  debuff. Takes 30% more attack/proc damage.
 *  - stun     debuff. Cooldowns do not charge. After a stun ends the unit is immune to stun for 4s.
 *             A single application is capped at 2s and total remaining stun is capped at 3s.
 *  - haste    buff.   Cooldowns charge 35% faster.
 */
export type StatusId =
  | 'poison'
  | 'burn'
  | 'bleed'
  | 'blind'
  | 'slow'
  | 'weak'
  | 'exposed'
  | 'stun'
  | 'regen'
  | 'might'
  | 'barrier'
  | 'thorns'
  | 'evade'
  | 'haste';

export interface StatusInfo {
  id: StatusId;
  name: string;
  kind: 'buff' | 'debuff';
  /** intensity = stack count, duration = seconds. */
  mode: 'intensity' | 'duration';
  /** UI colour (hex). */
  color: string;
  desc: string;
}

export const STATUS_INFO: Readonly<Record<StatusId, StatusInfo>> = {
  poison: { id: 'poison', name: 'Poison', kind: 'debuff', mode: 'intensity', color: '#8fbf4a', desc: 'Takes damage equal to its stacks every second. Does not fade.' },
  burn: { id: 'burn', name: 'Burn', kind: 'debuff', mode: 'intensity', color: '#ff8a3c', desc: 'Takes damage equal to its stacks every second, then a quarter of the stacks burn away.' },
  bleed: { id: 'bleed', name: 'Bleed', kind: 'debuff', mode: 'intensity', color: '#c8324a', desc: 'Takes damage equal to its stacks whenever it uses an item. Loses 1 stack per second.' },
  blind: { id: 'blind', name: 'Blind', kind: 'debuff', mode: 'duration', color: '#6c6a8a', desc: 'Attacks miss half the time.' },
  slow: { id: 'slow', name: 'Slow', kind: 'debuff', mode: 'duration', color: '#7fc4d8', desc: 'Items charge 35% slower.' },
  weak: { id: 'weak', name: 'Weak', kind: 'debuff', mode: 'duration', color: '#a08a6a', desc: 'Attacks deal 30% less damage.' },
  exposed: { id: 'exposed', name: 'Exposed', kind: 'debuff', mode: 'duration', color: '#d86aa8', desc: 'Takes 30% more damage from attacks.' },
  stun: { id: 'stun', name: 'Stun', kind: 'debuff', mode: 'duration', color: '#f2d75c', desc: 'Items do not charge.' },
  regen: { id: 'regen', name: 'Regen', kind: 'buff', mode: 'intensity', color: '#7fd89a', desc: 'Heals for its stacks every second, then loses 1 stack.' },
  might: { id: 'might', name: 'Might', kind: 'buff', mode: 'intensity', color: '#e8643c', desc: 'Each attack deals +1 damage per stack.' },
  barrier: { id: 'barrier', name: 'Barrier', kind: 'buff', mode: 'intensity', color: '#c9d4e8', desc: 'Absorbs damage from attacks before health.' },
  thorns: { id: 'thorns', name: 'Thorns', kind: 'buff', mode: 'intensity', color: '#6f9a54', desc: 'Attackers take damage equal to its stacks.' },
  evade: { id: 'evade', name: 'Evade', kind: 'buff', mode: 'intensity', color: '#b9a6e8', desc: 'The next attack against it misses.' },
  haste: { id: 'haste', name: 'Haste', kind: 'buff', mode: 'duration', color: '#f2c14a', desc: 'Items charge 35% faster.' },
};

export const STATUS_IDS = Object.keys(STATUS_INFO) as StatusId[];
export const DEBUFF_IDS = STATUS_IDS.filter((s) => STATUS_INFO[s].kind === 'debuff');
export const BUFF_IDS = STATUS_IDS.filter((s) => STATUS_INFO[s].kind === 'buff');

// ---------------------------------------------------------------------------------------------
// Effect language (items, hero passives, set bonuses, boons and enemy abilities all use this)
// ---------------------------------------------------------------------------------------------

/**
 * When an effect fires. "Owner" is the unit holding the source.
 *
 *  use          the source's own cooldown completed (source must have `cooldown`)
 *  battleStart  once at t=0, in source order
 *  hit          owner landed an attack hit (fires per hit; `target` = the unit hit)
 *  crit         owner landed a critical attack hit (in addition to `hit`)
 *  hurt         owner lost hp/barrier to an enemy attack hit (`target` = the attacker)
 *  dodge        owner avoided an attack (dodge stat, evade stack or attacker's blind)
 *  kill         owner killed an enemy
 *  itemUse      any OTHER cooldown source of the owner was used
 *  tick         every 1s tick
 *  lowHp        once per battle, the first time the owner drops to 50% hp or less
 *  fatal        once per battle, when the owner would die: effects run first and if the owner
 *               ends above 0 hp it survives (a `heal` in here is the classic "second wind")
 *  applyDebuff  owner applied a debuff to an enemy (does not chain from itself)
 */
export type Trigger =
  | 'use'
  | 'battleStart'
  | 'hit'
  | 'crit'
  | 'hurt'
  | 'dodge'
  | 'kill'
  | 'itemUse'
  | 'tick'
  | 'lowHp'
  | 'fatal'
  | 'applyDebuff';

/**
 * A number that can scale with battle state: value = base + Σ (mult × quantity).
 * Final values are rounded to the nearest integer at the point of use (min 0).
 */
export interface Amount {
  base: number;
  scale?: ScaleTerm[];
}

export interface ScaleTerm {
  /**
   *  stat:<StatKey>          owner's current stat (e.g. 'stat:armor')
   *  self:<StatusId>         owner's current stacks/seconds of a status
   *  target:<StatusId>       target's current stacks/seconds of a status
   *  targetDebuffs           number of distinct debuffs on the target
   *  selfBuffs               number of distinct buffs on the owner
   *  missingHpPct            owner's missing hp, 0..100
   *  targetMissingHpPct      target's missing hp, 0..100
   *  targetMaxHp             target's max hp
   *  selfMaxHp               owner's max hp
   *  adjacent                number of items orthogonally touching this item in the backpack
   *  setCount:<setId>        number of the owner's items belonging to a set
   *  uses                    how many times this source has been used this battle
   *  time                    seconds elapsed in the battle
   */
  by: string;
  mult: number;
}

/** Shorthand accepted anywhere an Amount is: a bare number means `{ base: n }`. */
export type AmountLike = number | Amount;

export type TargetSel =
  /** The unit this effect is naturally aimed at: for use/hit/crit/kill/applyDebuff the enemy
   *  being attacked (front-most living enemy if none), for hurt/dodge the attacker. */
  | 'enemy'
  | 'allEnemies'
  | 'randomEnemy'
  | 'self'
  | 'allAllies';

export type Action =
  /**
   * Deal damage.
   *  kind 'attack' (default when the effect trigger is 'use'): adds owner's attack stat (× attackScale,
   *    default 1) and might, can crit, can miss (blind / dodge / evade), is reduced by armor,
   *    absorbed by barrier, heals via lifesteal, and fires hit/crit/hurt/dodge triggers and thorns.
   *  kind 'proc' (default for every other trigger): flat amount, cannot crit or miss, reduced by
   *    armor and barrier, fires NO triggers (so procs can never loop).
   *  kind 'pure': like proc but ignores armor and barrier.
   * `hits` repeats the damage (each hit rolls separately; attack hits each fire `hit`).
   */
  | {
      t: 'damage';
      amount: AmountLike;
      kind?: 'attack' | 'proc' | 'pure';
      to?: TargetSel;
      hits?: number;
      attackScale?: number;
      /** Extra crit chance (percent) for this action only. */
      bonusCrit?: number;
    }
  /** Apply a status. Stacks for duration statuses are seconds. `to` defaults to 'enemy' for
   *  debuffs and 'self' for buffs. Potency applies to poison/burn/bleed sent to enemies. */
  | { t: 'status'; status: StatusId; stacks: AmountLike; to?: TargetSel }
  /** Heal. `to` defaults to 'self'. Healing cannot exceed max hp. */
  | { t: 'heal'; amount: AmountLike; to?: TargetSel }
  /** Remove `count` debuffs entirely (worst first: stun, then highest stacks). Default to 'self'. */
  | { t: 'cleanse'; count: number; to?: TargetSel }
  /** Remove up to `stacks` of a buff from a target (default 'enemy'). 'all' removes everything. */
  | { t: 'strip'; status: StatusId; stacks: AmountLike | 'all'; to?: TargetSel }
  /** Change a stat for the rest of the battle. maxHp gains also heal the same amount. */
  | { t: 'stat'; stat: StatKey; amount: AmountLike; to?: TargetSel }
  /** Advance the owner's cooldown sources by `seconds`. which: 'all' | 'others' (all but this
   *  source) | 'random' (one random other) | 'self'. A source can be charged past ready at most
   *  once per 0.1s step so charge loops stay bounded. */
  | { t: 'charge'; seconds: number; which?: 'all' | 'others' | 'random' | 'self' }
  /** Multiply the target's current stacks of a status by `factor` (e.g. 2 doubles poison). */
  | { t: 'multiplyStatus'; status: StatusId; factor: number; to?: TargetSel }
  /** Player only: gain gold when the battle is won. Ignored for enemies and in PvP ghosts. */
  | { t: 'gold'; amount: number };

export interface Effect {
  trigger: Trigger;
  /** Percent chance (default 100). */
  chance?: number;
  /** Fire only on every Nth occurrence of the trigger (default 1). */
  every?: number;
  /** Max times this effect may fire per battle (default unlimited; lowHp/fatal are always 1). */
  limit?: number;
  /** Minimum seconds between firings (default 0). */
  icd?: number;
  /** Extra condition, all must hold. Same vocabulary as ScaleTerm.by, compared with >= `min`
   *  (or <= `max`). e.g. { by: 'target:poison', min: 10 }. */
  when?: { by: string; min?: number; max?: number }[];
  actions: Action[];
}

/** Run-level (out of combat) modifiers. Summed across everything the player owns. */
export interface RunMods {
  /** Extra gold after every fight (win or lose). */
  income?: number;
  /** Percent discount on shop item prices. */
  shopDiscount?: number;
  /** Extra item slots offered in the shop. */
  shopSlots?: number;
  /** Flat reduction of the reroll price (min 1). */
  rerollDiscount?: number;
  /** Extra lives granted once when acquired. */
  lives?: number;
  /** Percent bonus to the chance of rare+ items appearing. */
  luck?: number;
  /** Flat reduction of the price of backpack cells (min 1). */
  cellDiscount?: number;
}

// ---------------------------------------------------------------------------------------------
// Content definitions
// ---------------------------------------------------------------------------------------------

export type Rarity = 'common' | 'uncommon' | 'rare' | 'legendary';
export const RARITIES: Rarity[] = ['common', 'uncommon', 'rare', 'legendary'];

export type ItemKind = 'weapon' | 'armor' | 'trinket' | 'tome' | 'relic';

/** How far an item is turned: quarter turns clockwise (0–3), or the boolean older saves used. */
export type Rot = boolean | number;

export interface ItemDef {
  id: string;
  name: string;
  kind: ItemKind;
  rarity: Rarity;
  /** Shop price in gold. Selling returns half, rounded down. */
  cost: number;
  /** Bounding box of the footprint in backpack cells, [width, height]. Max 3 per side. */
  size: [number, number];
  /**
   * The cells the item really covers inside that box, one string per row, '#' filled and '.'
   * empty: ['##', '#.'] is an L. Omit for a full rectangle. Items turn in quarter turns.
   */
  shape?: string[];
  /** Sets this item counts towards (0–2). */
  sets: string[];
  /** Passive stats, always on. */
  stats?: Partial<Stats>;
  /** Seconds between `use` triggers. Omit for purely passive items. */
  cooldown?: number;
  effects?: Effect[];
  run?: RunMods;
  /** Rules text shown on the card. Plain text; wrap keywords in [brackets] to have the UI
   *  colour them (status names, e.g. "[Poison]"). Must match the effects exactly. */
  text: string;
  /** One short line of flavour. */
  flavor?: string;
  /** Max copies a build may hold (default unlimited). */
  unique?: boolean;
  /** Only offered from this round on (default 1). */
  minRound?: number;
  /** Never appears in the shop (hero starting items that are hero-exclusive). */
  noShop?: boolean;
}

export interface SetTier {
  /** Number of set items required. */
  count: number;
  stats?: Partial<Stats>;
  effects?: Effect[];
  /** Rules text for this tier. */
  text: string;
}

export interface SetDef {
  id: string;
  name: string;
  /** Hex colour used for UI accents, item card trim and VFX tinting. */
  color: string;
  /** One line describing the theme. */
  blurb: string;
  /** Ascending by count. Tiers are cumulative: reaching tier 2 keeps tier 1. */
  tiers: SetTier[];
}

/** Boss rewards: permanent passives that take no backpack space. */
export interface BoonDef {
  id: string;
  name: string;
  /** Which boss tier (1–4) may offer it; higher tiers are stronger. 0 = any. */
  tier: number;
  stats?: Partial<Stats>;
  cooldown?: number;
  effects?: Effect[];
  run?: RunMods;
  text: string;
  flavor?: string;
}

export type HeroId = 'warden' | 'apothecary' | 'pyre' | 'duelist' | 'countess' | 'tinker';

export interface HeroDef {
  id: HeroId;
  name: string;
  /** e.g. "The Ashen Warden". */
  title: string;
  /** Two or three words: what this hero is about, shown under the name. */
  specialty: string;
  /** A sentence or two of character. */
  bio: string;
  stats: Stats;
  /** The hero's innate ability. */
  passive: {
    name: string;
    text: string;
    stats?: Partial<Stats>;
    cooldown?: number;
    effects?: Effect[];
    run?: RunMods;
  };
  /** Item ids placed in the backpack at the start of a run. */
  startItems: string[];
  /** Starting gold (default 10). */
  startGold?: number;
  /** Set ids this hero leans towards (shop weights them slightly). */
  affinity: string[];
  /** How the hero is unlocked. Omit = available from the start. */
  unlock?: { text: string; stat: 'bestRound' | 'bossKills' | 'pvpWins' | 'runs'; value: number };
}

export type EnemyVisual =
  | 'rat'
  | 'moth'
  | 'husk'
  | 'crow'
  | 'tallow'
  | 'bramble'
  | 'wisp'
  | 'knight'
  | 'witch'
  | 'hound'
  | 'golem'
  | 'mimic'
  | 'cultist'
  | 'wraith'
  | 'boss_bellringer'
  | 'boss_broodmother'
  | 'boss_tallowking'
  | 'boss_snuffer';

export type VisualKey = HeroId | EnemyVisual;

export interface EnemyAbility {
  id: string;
  name: string;
  cooldown?: number;
  effects: Effect[];
  /** Short rules text for the enemy inspect panel. */
  text: string;
}

export interface EnemyDef {
  id: string;
  name: string;
  visual: EnemyVisual;
  /** Stats at "level 1"; the encounter builder scales maxHp and attack with the round. */
  stats: Stats;
  abilities: EnemyAbility[];
  /** Earliest round this enemy can appear in. */
  minRound: number;
  /** Rough threat budget used by the encounter builder (1 = fodder, 3 = elite). */
  threat: number;
  boss?: boolean;
  blurb?: string;
}

// ---------------------------------------------------------------------------------------------
// Battle-ready units
// ---------------------------------------------------------------------------------------------

/** Anything that contributes stats/effects to a unit in battle, flattened to one shape. */
export interface Source {
  /** Unique within the unit, e.g. "item:3", "hero", "set:rot:2", "boon:wick". */
  key: string;
  /** Content id (item id, boon id, ability id…) for icons and text. */
  id: string;
  name: string;
  type: 'item' | 'hero' | 'set' | 'boon' | 'ability';
  stats?: Partial<Stats>;
  cooldown?: number;
  effects?: Effect[];
  /** Number of orthogonally adjacent items (items only). */
  adjacent?: number;
}

export interface UnitBuild {
  name: string;
  visual: VisualKey;
  /** Base stats before sources. */
  stats: Stats;
  sources: Source[];
  /** setId -> number of items, for 'setCount:' scaling. */
  setCounts?: Record<string, number>;
  boss?: boolean;
}

// ---------------------------------------------------------------------------------------------
// Battle runtime (implemented in core/battle.ts)
// ---------------------------------------------------------------------------------------------

export type Side = 0 | 1;

export interface SourceState {
  source: Source;
  /** Seconds charged towards `cooldown` (0..cooldown). */
  charge: number;
  uses: number;
}

export interface UnitState {
  /** Stable id within the battle: side * 10 + index. */
  uid: number;
  side: Side;
  index: number;
  build: UnitBuild;
  /** Current stats (base + sources + in-battle changes). */
  stats: Stats;
  hp: number;
  alive: boolean;
  status: Record<StatusId, number>;
  sources: SourceState[];
}

export type DamageKind = 'attack' | 'proc' | 'pure' | StatusId | 'fatigue' | 'thorns';

export type BattleEvent =
  /** A cooldown source fired. `targetUid` is its natural target (for lunge direction). */
  | { e: 'use'; t: number; uid: number; sourceKey: string; sourceId: string; targetUid: number | null; attack: boolean }
  /** A non-cooldown source triggered (for UI flashes). */
  | { e: 'proc'; t: number; uid: number; sourceKey: string; sourceId: string }
  | { e: 'damage'; t: number; uid: number; fromUid: number | null; amount: number; absorbed: number; kind: DamageKind; crit: boolean; sourceId: string | null }
  | { e: 'miss'; t: number; uid: number; fromUid: number; reason: 'dodge' | 'blind' | 'evade' }
  | { e: 'heal'; t: number; uid: number; amount: number; lifesteal: boolean }
  /** `total` is the new value; `delta` the change (negative when removed/expired). */
  | { e: 'status'; t: number; uid: number; status: StatusId; delta: number; total: number }
  | { e: 'stat'; t: number; uid: number; stat: StatKey; delta: number }
  | { e: 'death'; t: number; uid: number; killerUid: number | null }
  | { e: 'saved'; t: number; uid: number; sourceId: string }
  | { e: 'fatigue'; t: number; level: number }
  | { e: 'end'; t: number; winner: Side | null };

export interface BattleResult {
  winner: Side | null;
  time: number;
  /** Gold from `gold` actions earned by side 0 (only paid on a win). */
  bonusGold: number;
  /** Per-uid totals for the post-fight summary. */
  damageBySource: Record<string, number>;
  healingBySource: Record<string, number>;
}

/** Battle tuning constants. */
export const BATTLE = {
  /** Fixed simulation step in seconds. */
  step: 0.1,
  /** Statuses tick every this many seconds. */
  tick: 1,
  /**
   * Sudden death (called "fatigue" in the code) starts after this many seconds, so two builds
   * that can't hurt each other don't stall forever…
   */
  fatigueStart: 30,
  /**
   * …and every 2s after that it deepens a level. Each level every unit takes level² × 2 damage
   * plus `suddenPct` × level percent of its own maximum health, past any barrier…
   */
  fatigueEvery: 2,
  suddenPct: 2,
  /** …while healing fades away, reaching nothing at this level. */
  suddenHealFade: 8,
  /**
   * A backstop that sudden death should always beat: the side with the higher hp fraction wins
   * (the player, if level).
   */
  maxTime: 75,
  armorK: 60,
  baseCritBonus: 50,
  dodgeCap: 60,
  blindMiss: 50,
  slowPct: 35,
  hastePct: 35,
  weakPct: 30,
  exposedPct: 30,
  minHaste: -60,
} as const;

// ---------------------------------------------------------------------------------------------
// Run state (implemented in core/run.ts)
// ---------------------------------------------------------------------------------------------

export interface PlacedItem {
  /** Unique per run. */
  uid: number;
  id: string;
  /** Top-left cell. */
  x: number;
  y: number;
  /** Quarter turns clockwise, 0–3. Older saves hold a boolean: true is one turn. */
  rot: Rot;
  /** Forge level, 1–3 (absent = 1). */
  lvl?: number;
}

/** The backpack, fully unlocked. It was 7 × 5 until item shapes arrived and needed the room. */
export const GRID_W = 9;
export const GRID_H = 6;

export type GameMode = 'descent' | 'arena';

export interface ShopOffer {
  /** Unique per shop roll. */
  key: number;
  id: string;
  price: number;
  sold: boolean;
  /** Frozen offers survive rerolls and the next round. */
  frozen: boolean;
  /** Price was cut for this offer. */
  sale: boolean;
}

export interface RunState {
  v: 1;
  mode: GameMode;
  seed: number;
  heroId: HeroId;
  playerName: string;
  /** The fight the player is about to have (1-based). */
  round: number;
  gold: number;
  lives: number;
  maxLives: number;
  wins: number;
  losses: number;
  /** GRID_W × GRID_H, row-major. true = unlocked. */
  cells: boolean[];
  items: PlacedItem[];
  /** Items bought but not yet placed (a small bench that does NOT count in battle). */
  bench: { uid: number; id: string; lvl?: number }[];
  boons: string[];
  shop: ShopOffer[];
  rerolls: number;
  cellsBought: number;
  nextUid: number;
  /** Boons on offer after a boss kill; empty when none pending. */
  boonChoices: string[];
  over: boolean;
  victory: boolean;
}

/** What the arena stores about another player's build. Kept tiny and id-only so a hostile
 *  document cannot inject stats: every ghost is rebuilt locally from content ids. */
export interface GhostSnapshot {
  v: 1;
  name: string;
  heroId: HeroId;
  round: number;
  wins: number;
  items: { id: string; x: number; y: number; rot: Rot; lvl?: number }[];
  boons: string[];
}

// ---------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------

export function amountOf(a: AmountLike): Amount {
  return typeof a === 'number' ? { base: a } : a;
}

export function addStats(into: Stats, add: Partial<Stats> | undefined): Stats {
  if (!add) return into;
  for (const k of Object.keys(add) as StatKey[]) into[k] += add[k] ?? 0;
  return into;
}

/** Deterministic RNG (mulberry32). All randomness in core/ goes through one of these. */
export class Rng {
  private s: number;
  constructor(seed: number) {
    this.s = seed >>> 0 || 0x9e3779b9;
  }
  next(): number {
    let t = (this.s += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  int(n: number): number {
    return Math.floor(this.next() * n);
  }
  pick<T>(arr: readonly T[]): T {
    return arr[this.int(arr.length)];
  }
  chance(pct: number): boolean {
    return this.next() * 100 < pct;
  }
  shuffle<T>(arr: T[]): T[] {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = this.int(i + 1);
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }
}
