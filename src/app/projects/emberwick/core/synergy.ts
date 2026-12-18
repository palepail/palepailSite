/**
 * Mechanic synergy: which things a source (item, hero passive, boon or set bonus) PRODUCES in a
 * fight, and which it FEEDS ON. A burn applier produces 'burn'; something that multiplies burn,
 * scales with the target's burn or only fires while the target burns feeds on it. Bots use this
 * to value an item by how well it plugs into what the build already does, across set lines.
 *
 * Tags are coarse on purpose: a status id ('burn', 'barrier'…), 'debuff' (any debuff on the
 * enemy), 'dot' (poison/burn/bleed, which potency boosts), 'hit', 'crit', 'dodge', 'itemUse'
 * (cooldown items firing, haste, charge), 'buff' (any buff on yourself), 'lowHp' (pieces that
 * want you hurt; they count as making it too, so they pair up with each other) and 'stat:<key>'
 * for stat scaling.
 */
import type { Action, AmountLike, Effect, StatKey, Stats, StatusId } from './types';
import { STATUS_INFO } from './types';

/** Anything that can carry mechanics. */
export interface MechanicSource {
  stats?: Partial<Stats>;
  cooldown?: number;
  effects?: Effect[];
}

export interface Mechanics {
  produces: Set<string>;
  feeds: Set<string>;
}

const DOTS = new Set(['poison', 'burn', 'bleed']);

/** What a stat gives (produces) and what it needs to be worth anything (feeds). */
function statTags(key: StatKey, out: Mechanics): void {
  out.produces.add(`stat:${key}`);
  switch (key) {
    case 'crit':
      out.produces.add('crit');
      break;
    case 'dodge':
      out.produces.add('dodge');
      break;
    case 'haste':
      out.produces.add('itemUse');
      break;
    case 'potency':
      out.feeds.add('dot');
      break;
    case 'critDmg':
      out.feeds.add('crit');
      break;
    case 'attack':
    case 'lifesteal':
      out.feeds.add('hit');
      break;
    case 'barrier':
    case 'thorns':
    case 'regen':
      out.produces.add(key);
      break;
  }
}

/** Tags a condition or scaling term reads. */
function readTag(by: string, out: Mechanics): void {
  const [kind, what] = by.split(':');
  if ((kind === 'target' || kind === 'self') && what) {
    out.feeds.add(what);
    if (kind === 'target' && DOTS.has(what)) out.feeds.add('dot');
  } else if (kind === 'stat' && what) out.feeds.add(by);
  else if (by === 'targetDebuffs') out.feeds.add('debuff');
  else if (by === 'selfBuffs') out.feeds.add('buff');
  else if (by === 'missingHpPct') lowHp(out);
}

function lowHp(out: Mechanics): void {
  out.feeds.add('lowHp');
  out.produces.add('lowHp');
}

function readAmount(a: AmountLike | 'all' | undefined, out: Mechanics): void {
  if (a && typeof a === 'object') for (const s of a.scale ?? []) readTag(s.by, out);
}

function actionTags(a: Action, trigger: Effect['trigger'], out: Mechanics): void {
  switch (a.t) {
    case 'damage': {
      readAmount(a.amount, out);
      const kind = a.kind ?? (trigger === 'use' ? 'attack' : 'proc');
      if (kind === 'attack') {
        out.produces.add('hit');
        if (a.bonusCrit) out.produces.add('crit');
      }
      break;
    }
    case 'status': {
      readAmount(a.stacks, out);
      const s = a.status as StatusId;
      out.produces.add(s);
      if (STATUS_INFO[s].kind === 'debuff') {
        out.produces.add('debuff');
        if (DOTS.has(s)) out.produces.add('dot');
        // Blinded enemies miss, and a miss is a dodge.
        if (s === 'blind') out.produces.add('dodge');
      } else {
        out.produces.add('buff');
        if (s === 'evade') out.produces.add('dodge');
        else if (s === 'haste') out.produces.add('itemUse');
      }
      break;
    }
    case 'multiplyStatus':
      out.feeds.add(a.status);
      if (DOTS.has(a.status)) out.feeds.add('dot');
      break;
    case 'charge':
      out.produces.add('itemUse');
      break;
    case 'stat':
      readAmount(a.amount, out);
      statTags(a.stat, out);
      break;
    case 'heal':
      readAmount(a.amount, out);
      break;
  }
}

const TRIGGER_FEEDS: Partial<Record<Effect['trigger'], string>> = {
  hit: 'hit',
  crit: 'crit',
  dodge: 'dodge',
  itemUse: 'itemUse',
  applyDebuff: 'debuff',
};

export function mechanicsOf(src: MechanicSource): Mechanics {
  const out: Mechanics = { produces: new Set(), feeds: new Set() };
  for (const [k, v] of Object.entries(src.stats ?? {})) if ((v ?? 0) > 0) statTags(k as StatKey, out);
  if (src.cooldown) out.produces.add('itemUse');
  for (const e of src.effects ?? []) {
    const fed = TRIGGER_FEEDS[e.trigger];
    if (fed) out.feeds.add(fed);
    if (e.trigger === 'lowHp') lowHp(out);
    for (const w of e.when ?? []) readTag(w.by, out);
    for (const a of e.actions) actionTags(a, e.trigger, out);
  }
  return out;
}

/** How many of a build's sources produce / feed on each tag. */
export interface BuildProfile {
  produces: Map<string, number>;
  feeds: Map<string, number>;
}

export function buildProfile(sources: Mechanics[]): BuildProfile {
  const p: BuildProfile = { produces: new Map(), feeds: new Map() };
  for (const m of sources) {
    for (const t of m.produces) p.produces.set(t, (p.produces.get(t) ?? 0) + 1);
    for (const t of m.feeds) p.feeds.set(t, (p.feeds.get(t) ?? 0) + 1);
  }
  return p;
}

/** One source is a start; two or more and the build reliably does the thing. */
const saturate = (n: number) => Math.min(1, 0.6 * n);

/**
 * How well `item` plugs into the build: what it feeds on that the build produces, plus what it
 * produces that the build feeds on. 0 = no interplay; each fully met link adds up to 1.
 * Also reports whether the item is dead weight here (it only feeds on things nobody makes).
 */
export function synergyScore(item: Mechanics, build: BuildProfile): { score: number; starved: boolean } {
  let score = 0;
  let met = 0;
  let needs = 0;
  for (const t of item.feeds) {
    // Every build attacks; hit-feeders are judged on their own merits.
    if (t === 'hit') continue;
    needs++;
    const n = (build.produces.get(t) ?? 0) + (item.produces.has(t) ? 1 : 0);
    if (n > 0) met++;
    score += saturate(build.produces.get(t) ?? 0);
  }
  for (const t of item.produces) {
    if (t === 'hit') continue;
    score += 0.8 * saturate(build.feeds.get(t) ?? 0);
  }
  return { score, starved: needs > 0 && met === 0 };
}
