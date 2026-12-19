/**
 * Emberwick content — public surface: every catalogue, id lookups and a self-check.
 */
import type {
  Action,
  AmountLike,
  BoonDef,
  Effect,
  EnemyDef,
  HeroDef,
  ItemDef,
  RunMods,
  SetDef,
  Stats,
  StatusId,
} from '../types';
import { GRID_H, GRID_W, RARITIES, STATUS_IDS, STATUS_INFO, ZERO_STATS } from '../types';
import { BOONS } from './boons';
import { ENEMIES } from './enemies';
import { SCALING } from './encounters';
import { HEROES } from './heroes';
import { ITEMS } from './items';
import { SETS } from './sets';
import { RECIPES } from './fusions';
import { Recipe, recipeKey } from '../forge';

export { BOONS } from './boons';
export { ENEMIES } from './enemies';
export { SCALING, buildEncounter, encounterPreview, enemyUnit, roundHpFactor } from './encounters';
export { HEROES } from './heroes';
export { ITEMS } from './items';
export { RECIPES } from './fusions';
export { SETS } from './sets';

function byId<T extends { id: string }>(list: readonly T[]): Record<string, T> {
  const out: Record<string, T> = {};
  for (const x of list) out[x.id] = x;
  return out;
}

export const ITEM_BY_ID: Record<string, ItemDef> = byId(ITEMS);
export const SET_BY_ID: Record<string, SetDef> = byId(SETS);
export const BOON_BY_ID: Record<string, BoonDef> = byId(BOONS);
export const HERO_BY_ID: Record<string, HeroDef> = byId(HEROES);
export const ENEMY_BY_ID: Record<string, EnemyDef> = byId(ENEMIES);

/** Fusion result for two item ids (either order), if a recipe exists. */
export const RECIPE_BY_KEY: Record<string, Recipe> = Object.fromEntries(RECIPES.map((r) => [recipeKey(r.parts[0], r.parts[1]), r]));

// ---------------------------------------------------------------------------------------------
// Vocabulary (runtime mirrors of the unions in ../types)
// ---------------------------------------------------------------------------------------------

export const TRIGGERS = [
  'use',
  'battleStart',
  'hit',
  'crit',
  'hurt',
  'dodge',
  'kill',
  'itemUse',
  'tick',
  'lowHp',
  'fatal',
  'applyDebuff',
] as const;

export const ACTION_TYPES = [
  'damage',
  'status',
  'heal',
  'cleanse',
  'strip',
  'stat',
  'charge',
  'multiplyStatus',
  'gold',
] as const;

const TARGETS = ['enemy', 'allEnemies', 'randomEnemy', 'self', 'allAllies'];
const DAMAGE_KINDS = ['attack', 'proc', 'pure'];
const CHARGE_WHICH = ['all', 'others', 'random', 'self'];
const ITEM_KINDS = ['weapon', 'armor', 'trinket', 'tome', 'relic'];
const STAT_KEYS = Object.keys(ZERO_STATS);
const RUN_KEYS = ['income', 'shopDiscount', 'shopSlots', 'rerollDiscount', 'lives', 'luck', 'cellDiscount'];
const PLAIN_SCALES = [
  'targetDebuffs',
  'selfBuffs',
  'missingHpPct',
  'targetMissingHpPct',
  'targetMaxHp',
  'selfMaxHp',
  'adjacent',
  'uses',
  'time',
];
const HERO_IDS = ['warden', 'apothecary', 'pyre', 'duelist', 'countess', 'tinker'];
const REGULAR_VISUALS = [
  'rat',
  'moth',
  'husk',
  'crow',
  'tallow',
  'bramble',
  'wisp',
  'knight',
  'witch',
  'hound',
  'golem',
  'mimic',
  'cultist',
  'wraith',
];
const BOSS_VISUALS = ['boss_bellringer', 'boss_broodmother', 'boss_tallowking', 'boss_snuffer'];
const PRICE_RANGE: Record<string, [number, number]> = {
  common: [3, 4],
  uncommon: [5, 7],
  rare: [8, 11],
  legendary: [14, 18],
};

const isStatus = (s: string): s is StatusId => (STATUS_IDS as string[]).includes(s);

// ---------------------------------------------------------------------------------------------
// Effect walking (shared with tools/emberwick/content-check.ts)
// ---------------------------------------------------------------------------------------------

/** Anything that carries effects: an item, a set tier, a boon, a hero passive, an enemy ability. */
export interface EffectHolder {
  /** Human-readable location for messages, e.g. "item censer". */
  where: string;
  cooldown?: number;
  effects?: Effect[];
  stats?: Partial<Stats>;
  run?: RunMods;
  text: string;
  /** Enemy abilities may use 'setCount'-free vocabulary only; flagged for stricter checks. */
  enemy?: boolean;
}

/** Every scale/condition string used by an effect (Amount.scale[].by and when[].by). */
export function effectRefs(e: Effect): string[] {
  const refs: string[] = [];
  const amt = (a: AmountLike | 'all' | undefined): void => {
    if (a && typeof a === 'object' && a.scale) for (const t of a.scale) refs.push(t.by);
  };
  for (const w of e.when ?? []) refs.push(w.by);
  for (const a of e.actions) {
    if (a.t === 'damage' || a.t === 'heal' || a.t === 'stat') amt(a.amount);
    else if (a.t === 'status' || a.t === 'strip') amt(a.stacks);
  }
  return refs;
}

/** Statuses an action touches directly (applied, stripped or multiplied). */
export function actionStatus(a: Action): StatusId | null {
  return a.t === 'status' || a.t === 'strip' || a.t === 'multiplyStatus' ? a.status : null;
}

export function allHolders(): EffectHolder[] {
  const out: EffectHolder[] = [];
  for (const i of ITEMS) out.push({ where: `item ${i.id}`, cooldown: i.cooldown, effects: i.effects, stats: i.stats, run: i.run, text: i.text });
  for (const s of SETS) for (const t of s.tiers) out.push({ where: `set ${s.id} tier ${t.count}`, effects: t.effects, stats: t.stats, text: t.text });
  for (const b of BOONS) out.push({ where: `boon ${b.id}`, cooldown: b.cooldown, effects: b.effects, stats: b.stats, run: b.run, text: b.text });
  for (const h of HEROES) out.push({ where: `hero ${h.id} passive`, cooldown: h.passive.cooldown, effects: h.passive.effects, stats: h.passive.stats, run: h.passive.run, text: h.passive.text });
  for (const e of ENEMIES) for (const a of e.abilities) out.push({ where: `enemy ${e.id} ability ${a.id}`, cooldown: a.cooldown, effects: a.effects, text: a.text, enemy: true });
  return out;
}

// ---------------------------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------------------------

function checkScale(by: string, where: string, problems: string[]): void {
  if (PLAIN_SCALES.includes(by)) return;
  const i = by.indexOf(':');
  const head = i < 0 ? by : by.slice(0, i);
  const tail = i < 0 ? '' : by.slice(i + 1);
  if (head === 'stat') {
    if (!STAT_KEYS.includes(tail)) problems.push(`${where}: unknown stat in scale '${by}'`);
  } else if (head === 'self' || head === 'target') {
    if (!isStatus(tail)) problems.push(`${where}: unknown status in scale '${by}'`);
  } else if (head === 'setCount') {
    if (!SET_BY_ID[tail]) problems.push(`${where}: unknown set in scale '${by}'`);
  } else {
    problems.push(`${where}: unknown scale term '${by}'`);
  }
}

function checkStats(stats: Partial<Stats> | undefined, where: string, problems: string[]): void {
  for (const k of Object.keys(stats ?? {})) {
    if (!STAT_KEYS.includes(k)) problems.push(`${where}: unknown stat key '${k}'`);
    else if (typeof (stats as Record<string, unknown>)[k] !== 'number') problems.push(`${where}: stat '${k}' is not a number`);
  }
}

function checkHolder(h: EffectHolder, problems: string[]): void {
  const where = h.where;
  if (!h.text || !h.text.trim()) problems.push(`${where}: text missing`);
  checkStats(h.stats, where, problems);
  for (const k of Object.keys(h.run ?? {})) if (!RUN_KEYS.includes(k)) problems.push(`${where}: unknown run mod '${k}'`);
  if (h.cooldown !== undefined && !(h.cooldown >= 0.5 && h.cooldown <= 10)) problems.push(`${where}: cooldown ${h.cooldown} out of range`);

  const effects = h.effects ?? [];
  const hasUse = effects.some((e) => e.trigger === 'use');
  if (hasUse && h.cooldown === undefined) problems.push(`${where}: has a 'use' effect but no cooldown`);
  if (!hasUse && h.cooldown !== undefined) problems.push(`${where}: has a cooldown but no 'use' effect`);

  const touched = new Set<StatusId>();
  for (const e of effects) {
    if (!(TRIGGERS as readonly string[]).includes(e.trigger)) problems.push(`${where}: unknown trigger '${e.trigger}'`);
    if (e.chance !== undefined && !(e.chance > 0 && e.chance <= 100)) problems.push(`${where}: chance ${e.chance} out of range`);
    if (e.every !== undefined && !(Number.isInteger(e.every) && e.every >= 1)) problems.push(`${where}: 'every' must be a positive integer`);
    if (e.limit !== undefined && !(Number.isInteger(e.limit) && e.limit >= 1)) problems.push(`${where}: 'limit' must be a positive integer`);
    if (e.icd !== undefined && e.icd < 0) problems.push(`${where}: negative icd`);
    if (!e.actions.length) problems.push(`${where}: effect with no actions`);
    for (const ref of effectRefs(e)) {
      checkScale(ref, where, problems);
      if (h.enemy && (ref === 'adjacent' || ref.startsWith('setCount:'))) problems.push(`${where}: enemy ability uses '${ref}'`);
      const m = /^(?:self|target):(.+)$/.exec(ref);
      if (m && isStatus(m[1])) touched.add(m[1]);
    }
    for (const w of e.when ?? []) if (w.min === undefined && w.max === undefined) problems.push(`${where}: 'when' on '${w.by}' has neither min nor max`);
    for (const a of e.actions) {
      if (!(ACTION_TYPES as readonly string[]).includes(a.t)) {
        problems.push(`${where}: unknown action '${(a as { t: string }).t}'`);
        continue;
      }
      const to = (a as { to?: string }).to;
      if (to !== undefined && !TARGETS.includes(to)) problems.push(`${where}: unknown target '${to}'`);
      const s = actionStatus(a);
      if (s !== null) {
        if (!isStatus(s)) problems.push(`${where}: unknown status '${s}'`);
        else touched.add(s);
      }
      if (a.t === 'damage') {
        if (a.kind !== undefined && !DAMAGE_KINDS.includes(a.kind)) problems.push(`${where}: unknown damage kind '${a.kind}'`);
        if (a.hits !== undefined && !(Number.isInteger(a.hits) && a.hits >= 1 && a.hits <= 6)) problems.push(`${where}: hits out of range`);
        if (a.kind === 'attack' && e.trigger !== 'use') problems.push(`${where}: attack-kind damage outside a 'use' effect can loop through hit triggers`);
      }
      if (a.t === 'stat' && !STAT_KEYS.includes(a.stat)) problems.push(`${where}: unknown stat '${a.stat}'`);
      if (a.t === 'charge') {
        if (a.which !== undefined && !CHARGE_WHICH.includes(a.which)) problems.push(`${where}: unknown charge target '${a.which}'`);
        if (!(a.seconds > 0 && a.seconds <= 3)) problems.push(`${where}: charge seconds out of range`);
        if (a.which === 'self' && h.cooldown === undefined) problems.push(`${where}: charges itself but has no cooldown`);
        if (e.trigger === 'itemUse' && e.every === undefined && e.icd === undefined) problems.push(`${where}: unbounded charge on itemUse (add 'every' or 'icd')`);
      }
      if (a.t === 'multiplyStatus' && !(a.factor > 0 && a.factor <= 3)) problems.push(`${where}: multiplyStatus factor out of range`);
      if (a.t === 'gold') {
        if (h.enemy) problems.push(`${where}: enemy ability grants gold`);
        if (e.limit === undefined && e.trigger !== 'lowHp' && e.trigger !== 'fatal' && e.trigger !== 'battleStart') problems.push(`${where}: unbounded gold (add 'limit')`);
      }
      if (a.t === 'status' && a.status === 'stun' && typeof a.stacks === 'number' && a.stacks > 2) problems.push(`${where}: stun application above the 2s cap`);
    }
  }

  // Text <-> effects: every [Keyword] must be a status, and every status touched must be named.
  const named = new Set<string>();
  const re = /\[([^\]]+)\]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(h.text ?? ''))) named.add(m[1]);
  const statusNames = STATUS_IDS.map((s) => STATUS_INFO[s].name);
  for (const n of named) if (!statusNames.includes(n)) problems.push(`${where}: text keyword [${n}] is not a status`);
  for (const s of touched) if (!named.has(STATUS_INFO[s].name)) problems.push(`${where}: uses ${s} but text never mentions [${STATUS_INFO[s].name}]`);
}

function dupes(list: readonly { id: string }[], label: string, problems: string[]): void {
  const seen = new Set<string>();
  for (const x of list) {
    if (!/^[a-z][a-z0-9_]*$/.test(x.id)) problems.push(`${label} ${x.id}: id is not lowercase snake_case`);
    if (seen.has(x.id)) problems.push(`${label} ${x.id}: duplicate id`);
    seen.add(x.id);
  }
}

/** Per-status count of items that apply it / pay off on it (used by validation and the report). */
export function statusCoverage(): Record<StatusId, { appliedBy: string[]; payoffs: string[] }> {
  const cov = {} as Record<StatusId, { appliedBy: string[]; payoffs: string[] }>;
  for (const s of STATUS_IDS) cov[s] = { appliedBy: [], payoffs: [] };
  const add = (list: string[], id: string): void => {
    if (!list.includes(id)) list.push(id);
  };
  for (const item of ITEMS) {
    if (item.stats?.thorns) add(cov.thorns.appliedBy, item.id);
    if (item.stats?.barrier) add(cov.barrier.appliedBy, item.id);
    for (const e of item.effects ?? []) {
      for (const a of e.actions) {
        if (a.t === 'status') add(cov[a.status].appliedBy, item.id);
        if (a.t === 'multiplyStatus') add(cov[a.status].payoffs, item.id);
      }
      for (const ref of effectRefs(e)) {
        const m = /^(?:self|target):(.+)$/.exec(ref);
        if (m && isStatus(m[1])) add(cov[m[1]].payoffs, item.id);
        if (ref === 'targetDebuffs') for (const s of STATUS_IDS) if (STATUS_INFO[s].kind === 'debuff') add(cov[s].payoffs, item.id);
        if (ref === 'selfBuffs') for (const s of STATUS_IDS) if (STATUS_INFO[s].kind === 'buff') add(cov[s].payoffs, item.id);
      }
    }
  }
  return cov;
}

/** Returns a list of problems with the content; empty means clean. */
export function validateContent(): string[] {
  const problems: string[] = [];

  dupes(ITEMS, 'item', problems);
  dupes(SETS, 'set', problems);
  dupes(BOONS, 'boon', problems);
  dupes(HEROES, 'hero', problems);
  dupes(ENEMIES, 'enemy', problems);
  const abilityIds: { id: string }[] = [];
  for (const e of ENEMIES) for (const a of e.abilities) abilityIds.push(a);
  dupes(abilityIds, 'ability', problems);

  for (const h of allHolders()) checkHolder(h, problems);

  // ---- fusion recipes ----
  const seenRecipes = new Set<string>();
  for (const r of RECIPES) {
    const k = recipeKey(r.parts[0], r.parts[1]);
    if (seenRecipes.has(k)) problems.push(`recipe ${k}: listed twice`);
    seenRecipes.add(k);
    if (r.parts[0] === r.parts[1]) problems.push(`recipe ${k}: both parts are the same item (that is forging)`);
    for (const p of r.parts) if (!ITEM_BY_ID[p]) problems.push(`recipe ${k}: unknown part '${p}'`);
    const out = ITEM_BY_ID[r.result];
    if (!out) problems.push(`recipe ${k}: unknown result '${r.result}'`);
    else if (!out.noShop) problems.push(`recipe ${k}: result '${r.result}' is sold in the shop`);
  }

  // ---- items ----
  const perSet: Record<string, number> = {};
  for (const s of SETS) perSet[s.id] = 0;
  for (const it of ITEMS) {
    const where = `item ${it.id}`;
    if (!it.name) problems.push(`${where}: name missing`);
    if (!ITEM_KINDS.includes(it.kind)) problems.push(`${where}: unknown kind '${it.kind}'`);
    if (!RARITIES.includes(it.rarity)) problems.push(`${where}: unknown rarity '${it.rarity}'`);
    if (it.sets.length > 2) problems.push(`${where}: more than 2 sets`);
    if (new Set(it.sets).size !== it.sets.length) problems.push(`${where}: repeated set id`);
    for (const s of it.sets) {
      if (!SET_BY_ID[s]) problems.push(`${where}: unknown set '${s}'`);
      else perSet[s]++;
    }
    const [w, h] = it.size;
    if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1 || w > 3 || h > 3) problems.push(`${where}: size ${w}x${h} out of range`);
    else if (Math.min(w, h) > Math.min(GRID_W, GRID_H) || Math.max(w, h) > Math.max(GRID_W, GRID_H)) problems.push(`${where}: does not fit the backpack`);
    if (it.shape) {
      const rows = it.shape;
      const filled = (x: number, y: number) => rows[y]?.[x] === '#';
      if (rows.length !== h || rows.some((r) => r.length !== w || /[^#.]/.test(r))) problems.push(`${where}: shape does not match size ${w}x${h}`);
      else {
        // Every row and column of the box is used (or the box is too big), and the cells join up.
        const cells: [number, number][] = [];
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (filled(x, y)) cells.push([x, y]);
        const rowsUsed = new Set(cells.map((c) => c[1])).size;
        const colsUsed = new Set(cells.map((c) => c[0])).size;
        if (rowsUsed !== h || colsUsed !== w) problems.push(`${where}: shape leaves an empty row or column`);
        if (cells.length === w * h) problems.push(`${where}: shape is a full rectangle (omit it)`);
        const seen = new Set<string>();
        const stack = cells.slice(0, 1);
        while (stack.length) {
          const [x, y] = stack.pop()!;
          if (seen.has(x + ',' + y)) continue;
          seen.add(x + ',' + y);
          for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]] as [number, number][]) if (filled(nx, ny)) stack.push([nx, ny]);
        }
        if (seen.size !== cells.length) problems.push(`${where}: shape is in more than one piece`);
      }
    }
    const range = PRICE_RANGE[it.rarity];
    // Fused items are priced at what their parts cost, whatever their rarity.
    if (range && !it.noShop && (it.cost < range[0] || it.cost > range[1])) problems.push(`${where}: cost ${it.cost} outside ${it.rarity} range ${range[0]}-${range[1]}`);
    if (it.rarity === 'legendary' && (it.minRound ?? 1) < 5) problems.push(`${where}: legendary with minRound < 5`);
    if (it.kind === 'weapon' && it.cooldown === undefined) problems.push(`${where}: weapon without a cooldown`);
    if (it.kind === 'weapon' && it.cooldown !== undefined && (it.cooldown < 0.8 || it.cooldown > 6)) problems.push(`${where}: weapon cooldown outside 0.8-6s`);
    if (!it.stats && !it.effects?.length && !it.run) problems.push(`${where}: does nothing`);
    if (!it.flavor) problems.push(`${where}: flavor missing`);
  }
  for (const s of SETS) if (perSet[s.id] < 6) problems.push(`set ${s.id}: only ${perSet[s.id]} items, top tier unreachable`);

  // ---- sets ----
  for (const s of SETS) {
    if (!/^#[0-9a-f]{6}$/i.test(s.color)) problems.push(`set ${s.id}: bad colour '${s.color}'`);
    if (!s.blurb) problems.push(`set ${s.id}: blurb missing`);
    const counts = s.tiers.map((t) => t.count);
    if (counts.join(',') !== '2,4,6') problems.push(`set ${s.id}: tiers must be at 2, 4, 6 (got ${counts.join(', ')})`);
    for (const t of s.tiers) if (!t.stats && !t.effects?.length) problems.push(`set ${s.id} tier ${t.count}: does nothing`);
  }

  // ---- heroes ----
  if (HEROES.map((h) => h.id).join(',') !== HERO_IDS.join(',')) problems.push(`heroes: expected exactly ${HERO_IDS.join(', ')}`);
  for (const h of HEROES) {
    const where = `hero ${h.id}`;
    checkStats(h.stats, where, problems);
    for (const k of STAT_KEYS) if (typeof (h.stats as unknown as Record<string, unknown>)[k] !== 'number') problems.push(`${where}: base stat '${k}' missing`);
    if (h.stats.maxHp < 60 || h.stats.maxHp > 130) problems.push(`${where}: maxHp ${h.stats.maxHp} out of range`);
    if (!h.startItems.length || h.startItems.length > 2) problems.push(`${where}: needs 1-2 start items`);
    let cells = 0;
    let hasWeapon = false;
    for (const id of h.startItems) {
      const it = ITEM_BY_ID[id];
      if (!it) {
        problems.push(`${where}: start item '${id}' missing`);
        continue;
      }
      cells += it.shape ? it.shape.join('').split('#').length - 1 : it.size[0] * it.size[1];
      if (it.cooldown !== undefined && it.effects?.some((e) => e.actions.some((a) => a.t === 'damage'))) hasWeapon = true;
      if ((it.minRound ?? 1) > 1) problems.push(`${where}: start item '${id}' is round-gated`);
    }
    if (cells > 4) problems.push(`${where}: start items cover ${cells} cells (max 4)`);
    if (!hasWeapon) problems.push(`${where}: start kit has no damaging cooldown item`);
    if (!h.affinity.length) problems.push(`${where}: no affinity`);
    for (const s of h.affinity) if (!SET_BY_ID[s]) problems.push(`${where}: unknown affinity set '${s}'`);
    if (!h.title || !h.specialty || !h.bio || !h.passive.name) problems.push(`${where}: missing title/specialty/bio/passive name`);
  }
  for (const id of ['warden', 'apothecary', 'pyre']) if (HERO_BY_ID[id]?.unlock) problems.push(`hero ${id}: must be available from the start`);
  for (const id of ['duelist', 'countess', 'tinker']) if (HERO_BY_ID[id] && !HERO_BY_ID[id].unlock) problems.push(`hero ${id}: must have an unlock`);

  // ---- boons ----
  for (const b of BOONS) {
    if (!Number.isInteger(b.tier) || b.tier < 0 || b.tier > 4) problems.push(`boon ${b.id}: tier ${b.tier} out of range`);
    if (!b.stats && !b.effects?.length && !b.run) problems.push(`boon ${b.id}: does nothing`);
  }
  for (let t = 1; t <= 4; t++) {
    const n = BOONS.filter((b) => b.tier === t).length;
    if (n < 3) problems.push(`boons: tier ${t} has only ${n} boons (a pick of 3 needs at least 3)`);
  }

  // ---- enemies ----
  const visualUse: Record<string, number> = {};
  for (const e of ENEMIES) {
    const where = `enemy ${e.id}`;
    checkStats(e.stats, where, problems);
    visualUse[e.visual] = (visualUse[e.visual] ?? 0) + 1;
    const visuals = e.boss ? BOSS_VISUALS : REGULAR_VISUALS;
    if (!visuals.includes(e.visual)) problems.push(`${where}: visual '${e.visual}' not valid for a ${e.boss ? 'boss' : 'regular'}`);
    if (!e.abilities.length) problems.push(`${where}: no abilities`);
    if (!e.abilities.some((a) => a.cooldown !== undefined)) problems.push(`${where}: no cooldown ability`);
    if (e.stats.maxHp <= 0) problems.push(`${where}: no hp`);
    if (!e.boss && (e.threat < 1 || e.threat > 3)) problems.push(`${where}: threat ${e.threat} out of range`);
    if (e.minRound < 1) problems.push(`${where}: minRound < 1`);
    if (!e.blurb) problems.push(`${where}: blurb missing`);
  }
  for (const v of REGULAR_VISUALS) {
    if (!visualUse[v]) problems.push(`enemies: visual '${v}' unused`);
    else if (visualUse[v] > 2) problems.push(`enemies: visual '${v}' used ${visualUse[v]} times (max 2)`);
  }
  for (const v of BOSS_VISUALS) if (visualUse[v] !== 1) problems.push(`enemies: boss visual '${v}' must be used exactly once`);
  for (const id of SCALING.boss.order) if (!ENEMY_BY_ID[id]?.boss) problems.push(`SCALING.boss.order: '${id}' is not a boss`);
  if (!ENEMIES.some((e) => !e.boss && e.minRound <= 1 && e.threat <= 2)) problems.push('enemies: nothing can appear in round 1');

  // ---- coverage of the effect language across the item catalogue ----
  const trig: Record<string, number> = {};
  const act: Record<string, number> = {};
  for (const it of ITEMS) {
    const t = new Set<string>();
    const a = new Set<string>();
    for (const e of it.effects ?? []) {
      t.add(e.trigger);
      for (const x of e.actions) a.add(x.t);
    }
    for (const k of t) trig[k] = (trig[k] ?? 0) + 1;
    for (const k of a) act[k] = (act[k] ?? 0) + 1;
  }
  for (const k of TRIGGERS) if ((trig[k] ?? 0) < 3) problems.push(`coverage: trigger '${k}' used by only ${trig[k] ?? 0} items (want 3+)`);
  for (const k of ACTION_TYPES) if ((act[k] ?? 0) < 3) problems.push(`coverage: action '${k}' used by only ${act[k] ?? 0} items (want 3+)`);
  const cov = statusCoverage();
  for (const s of STATUS_IDS) {
    if (cov[s].appliedBy.length < 3) problems.push(`coverage: status '${s}' applied by only ${cov[s].appliedBy.length} items (want 3+)`);
    if (cov[s].payoffs.length < 2) problems.push(`coverage: status '${s}' has only ${cov[s].payoffs.length} payoff items (want 2+)`);
  }

  return problems;
}
