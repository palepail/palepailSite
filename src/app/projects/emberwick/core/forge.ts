/**
 * Emberwick — forging and fusion.
 *
 *  Forging: two copies of the same item at the same level become one item a level higher
 *           (★1 → ★2 → ★3). A level multiplies the item's numbers (see LEVEL_POWER).
 *  Fusion:  a recipe turns two different items into a new one that the shop never sells.
 *
 * Level scaling multiplies damage, healing, stacks of stacking statuses, and stat bonuses.
 * Durations, cooldowns, chances, triggers and scaling that already follows the fight (your
 * Armor, the enemy's Poison…) are left alone, so an item keeps its shape and only hits harder.
 */
import type { Action, Amount, AmountLike, Effect, ItemDef, StatKey, Stats, StatusId } from './types';
import { STATUS_INFO } from './types';

export const MAX_LEVEL = 3;
/** Power multiplier at ★1, ★2, ★3. */
export const LEVEL_POWER = [1, 1.5, 2.1];

export function levelPower(level: number | undefined): number {
  return LEVEL_POWER[Math.max(1, Math.min(MAX_LEVEL, level ?? 1)) - 1];
}

/** How many ★1 copies went into an item of this level (2 per step). */
export function copiesIn(level: number | undefined): number {
  return 2 ** (Math.max(1, Math.min(MAX_LEVEL, level ?? 1)) - 1);
}

/** Chance-like stats grow at half the rate, so a ★3 item cannot push them past sensible caps. */
const HALF_RATE: Partial<Record<StatKey, boolean>> = { crit: true, dodge: true, haste: true, lifesteal: true };

const r2 = (n: number) => Math.round(n * 100) / 100;

export function scaleStats(stats: Partial<Stats> | undefined, f: number): Partial<Stats> | undefined {
  if (!stats || f === 1) return stats;
  const out: Partial<Stats> = {};
  for (const [k, v] of Object.entries(stats) as [StatKey, number][]) {
    const g = HALF_RATE[k] ? 1 + (f - 1) / 2 : f;
    out[k] = r2(v * g);
  }
  return out;
}

/** Terms that already follow the fight; scaling them again would double-count. */
function relative(by: string): boolean {
  return by.startsWith('stat:') || by.startsWith('self:') || by.startsWith('target:') || by === 'selfMaxHp' || by === 'targetMaxHp';
}

function scaleAmount(a: AmountLike, f: number): AmountLike {
  if (typeof a === 'number') return a >= 1 ? Math.max(1, Math.round(a * f)) : r2(a * f);
  const out: Amount = { base: a.base >= 1 ? Math.round(a.base * f) : r2(a.base * f) };
  if (a.scale) out.scale = a.scale.map((t) => (relative(t.by) ? { ...t } : { by: t.by, mult: r2(t.mult * f) }));
  return out;
}

const STACKING = (s: StatusId) => STATUS_INFO[s].mode === 'intensity';

function scaleAction(a: Action, f: number): Action {
  switch (a.t) {
    case 'damage':
    case 'heal':
      return { ...a, amount: scaleAmount(a.amount, f) };
    case 'status':
      return STACKING(a.status) ? { ...a, stacks: scaleAmount(a.stacks, f) } : { ...a };
    case 'stat':
      return { ...a, amount: scaleAmount(a.amount, HALF_RATE[a.stat] ? 1 + (f - 1) / 2 : f) };
    default:
      return { ...a };
  }
}

export function scaleEffects(effects: Effect[] | undefined, f: number): Effect[] | undefined {
  if (!effects || f === 1) return effects;
  return effects.map((e) => ({ ...e, actions: e.actions.map((a) => scaleAction(a, f)) }));
}

const SCALED = new Map<string, { stats?: Partial<Stats>; effects?: Effect[] }>();

/** An item's stats and effects at a level (cached). */
export function itemAtLevel(def: ItemDef, level: number | undefined): { stats?: Partial<Stats>; effects?: Effect[] } {
  const lvl = Math.max(1, Math.min(MAX_LEVEL, level ?? 1));
  if (lvl === 1) return { stats: def.stats, effects: def.effects };
  const key = `${def.id}@${lvl}`;
  let out = SCALED.get(key);
  if (!out) {
    const f = levelPower(lvl);
    out = { stats: scaleStats(def.stats, f), effects: scaleEffects(def.effects, f) };
    SCALED.set(key, out);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Recipes
// ---------------------------------------------------------------------------------------------

export interface Recipe {
  parts: [string, string];
  result: string;
}

export function recipeKey(a: string, b: string): string {
  return a < b ? `${a}+${b}` : `${b}+${a}`;
}
