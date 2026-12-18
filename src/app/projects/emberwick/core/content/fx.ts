/**
 * Emberwick content — tiny builders for the effect language in ../types.
 * Pure data helpers only; nothing here adds rules of its own.
 */
import type { Action, Amount, AmountLike, Effect, StatKey, StatusId, TargetSel, Trigger } from '../types';

/** Scaling amount: sc(4, ['target:burn', 0.5]) = 4 + 50% of the target's burn. */
export function sc(base: number, ...terms: [string, number][]): Amount {
  return { base, scale: terms.map(([by, mult]) => ({ by, mult })) };
}

export interface AtkOpts {
  hits?: number;
  attackScale?: number;
  bonusCrit?: number;
  to?: TargetSel;
}

/** Attack damage (adds the owner's attack stat and might, can crit/miss, fires hit triggers). */
export function atk(amount: AmountLike, o: AtkOpts = {}): Action {
  return { t: 'damage', amount, kind: 'attack', ...o };
}

/** Flat damage reduced by armor and barrier; fires no triggers. */
export function proc(amount: AmountLike, to?: TargetSel): Action {
  return to ? { t: 'damage', amount, kind: 'proc', to } : { t: 'damage', amount, kind: 'proc' };
}

/** Flat damage that ignores armor and barrier; fires no triggers. */
export function pure(amount: AmountLike, to?: TargetSel): Action {
  return to ? { t: 'damage', amount, kind: 'pure', to } : { t: 'damage', amount, kind: 'pure' };
}

export function st(status: StatusId, stacks: AmountLike, to?: TargetSel): Action {
  return to ? { t: 'status', status, stacks, to } : { t: 'status', status, stacks };
}

export function heal(amount: AmountLike, to?: TargetSel): Action {
  return to ? { t: 'heal', amount, to } : { t: 'heal', amount };
}

export function cleanse(count: number, to?: TargetSel): Action {
  return to ? { t: 'cleanse', count, to } : { t: 'cleanse', count };
}

export function strip(status: StatusId, stacks: AmountLike | 'all', to?: TargetSel): Action {
  return to ? { t: 'strip', status, stacks, to } : { t: 'strip', status, stacks };
}

export function stat(key: StatKey, amount: AmountLike, to?: TargetSel): Action {
  return to ? { t: 'stat', stat: key, amount, to } : { t: 'stat', stat: key, amount };
}

export function charge(seconds: number, which: 'all' | 'others' | 'random' | 'self'): Action {
  return { t: 'charge', seconds, which };
}

export function mult(status: StatusId, factor: number, to?: TargetSel): Action {
  return to ? { t: 'multiplyStatus', status, factor, to } : { t: 'multiplyStatus', status, factor };
}

export function gold(amount: number): Action {
  return { t: 'gold', amount };
}

export function on(trigger: Trigger, actions: Action[], opts: Omit<Effect, 'trigger' | 'actions'> = {}): Effect {
  return { trigger, ...opts, actions };
}
