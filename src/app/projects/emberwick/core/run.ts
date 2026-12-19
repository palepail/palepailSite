/**
 * Emberwick — run state: backpack grid, shop, economy, boons, and turning a build into a
 * battle-ready unit. Pure logic (no Angular / three / DOM) so balance scripts can drive it.
 */
import {
  GRID_H,
  GRID_W,
  GameMode,
  GhostSnapshot,
  HeroId,
  ItemDef,
  PlacedItem,
  Rarity,
  Rng,
  RunMods,
  RunState,
  SetDef,
  ShopOffer,
  Source,
  Stats,
  UnitBuild,
  Rot,
} from './types';
import { BOONS, BOON_BY_ID, HERO_BY_ID, ITEMS, ITEM_BY_ID, SETS, SET_BY_ID, roundHpFactor } from './content';
import { BuildProfile, MechanicSource, Mechanics, buildProfile, mechanicsOf, synergyScore } from './synergy';
import { MAX_LEVEL, copiesIn, itemAtLevel, levelPower, recipeKey } from './forge';
import { RECIPE_BY_KEY } from './content';

/** Every economy knob in one place so a balance pass can tune it. */
export const ECON = {
  startGold: 10,
  winGold: 7,
  lossGold: 5,
  /** +1 gold per this many rounds. */
  goldRoundStep: 3,
  shopSlots: 5,
  rerollBase: 1,
  rerollStep: 1,
  cellBase: 3,
  /** Cell price rises by 1 every this many cells bought. */
  cellStep: 3,
  benchSize: 3,
  saleChance: 12,
  salePct: 30,
  descentLives: 3,
  descentRounds: 20,
  arenaLives: 4,
  arenaWins: 10,
  /**
   * Arena only: every hero gains arenaHpBase × (arenaHpScale × the descent hp-curve growth at that
   * round − 1) max HP, never less than 0. Builds are made to chew through enemies with many times
   * a hero's HP, so without this two heroes delete each other in a second or two. The bonus is the
   * same for every hero so that it does not multiply a tanky hero's head start.
   * arenaHpScale 0 switches it off.
   */
  arenaHpScale: 0.8,
  arenaHpBase: 100,
  bossEvery: 5,
  /** Weight multiplier for items sharing a set with something already owned. */
  ownedSetBias: 1.6,
  /** Weight multiplier for items in the hero's affinity sets. */
  affinityBias: 1.3,
  /** Weight multiplier for items the player holds a copy of that can still be forged (two
   *  copies make a ★2): rarer than a fresh item, so stacking copies is not a strategy by itself,
   *  but common enough that forging is a real plan. */
  ownedCopyBias: 0.4,
  /** …and for copies that cannot be forged any further (★3, or unique): rarely restocked. */
  maxedCopyBias: 0.1,
  /** Weight multiplier for items that fuse with something the player holds. */
  recipePartnerBias: 1.3,
  boonChoices: 3,
};

// ---------------------------------------------------------------------------------------------
// Grid
// ---------------------------------------------------------------------------------------------

export const cellIndex = (x: number, y: number) => y * GRID_W + x;

/** Quarter turns clockwise, 0–3 (older saves stored a boolean: true is one turn). */
export function turnsOf(rot: Rot): number {
  if (typeof rot === 'boolean') return rot ? 1 : 0;
  return Number.isInteger(rot) ? ((rot % 4) + 4) % 4 : 0;
}

interface Footprint {
  w: number;
  h: number;
  /** Covered cells as [dx, dy] from the top-left of the bounding box. */
  cells: [number, number][];
  key: string;
}

const FOOTPRINTS = new Map<string, Footprint[]>();

/** The item's footprint at each of the four quarter turns. */
function footprints(id: string): Footprint[] {
  const cached = FOOTPRINTS.get(id);
  if (cached) return cached;
  const def = ITEM_BY_ID[id];
  let [w, h] = def ? def.size : [1, 1];
  let cells: [number, number][] = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (!def?.shape || def.shape[y]?.[x] === '#') cells.push([x, y]);
  const out: Footprint[] = [];
  for (let t = 0; t < 4; t++) {
    const sorted = [...cells].sort((a, b) => a[1] - b[1] || a[0] - b[0]);
    out.push({ w, h, cells: sorted, key: `${w}x${h}:${sorted.map((c) => c.join(',')).join(' ')}` });
    // A quarter turn clockwise: (x, y) in a w×h box lands at (h - 1 - y, x) in an h×w box.
    cells = cells.map(([x, y]) => [h - 1 - y, x]);
    [w, h] = [h, w];
  }
  FOOTPRINTS.set(id, out);
  return out;
}

/** Bounding box of the item as turned, [width, height]. */
export function itemDims(id: string, rot: Rot): [number, number] {
  const f = footprints(id)[turnsOf(rot)];
  return [f.w, f.h];
}

/** The cells the item covers as turned, as [dx, dy] from the top-left of its bounding box. */
export function shapeCells(id: string, rot: Rot): readonly [number, number][] {
  return footprints(id)[turnsOf(rot)].cells;
}

/** How many backpack cells the item takes. */
export function itemArea(id: string): number {
  return footprints(id)[0].cells.length;
}

/** The turns that look different from one another: one for a square, two for a bar, four for an L. */
export function orientations(id: string): number[] {
  const seen = new Set<string>();
  const out: number[] = [];
  footprints(id).forEach((f, t) => {
    if (!seen.has(f.key)) {
      seen.add(f.key);
      out.push(t);
    }
  });
  return out;
}

/** The next different way to turn the item. */
export function nextRot(id: string, rot: Rot): number {
  const all = orientations(id);
  const key = footprints(id)[turnsOf(rot)].key;
  const at = all.findIndex((t) => footprints(id)[t].key === key);
  return all[(at + 1) % all.length];
}

export function cellsOf(p: { id: string; x: number; y: number; rot: Rot }): number[] {
  return shapeCells(p.id, p.rot).map(([dx, dy]) => cellIndex(p.x + dx, p.y + dy));
}

/** cell index -> item uid for every occupied cell. */
export function occupancy(items: PlacedItem[]): Map<number, number> {
  const occ = new Map<number, number>();
  for (const it of items) for (const c of cellsOf(it)) occ.set(c, it.uid);
  return occ;
}

export function canPlace(run: RunState, id: string, x: number, y: number, rot: Rot, ignoreUid = -1): boolean {
  const [w, h] = itemDims(id, rot);
  if (x < 0 || y < 0 || x + w > GRID_W || y + h > GRID_H) return false;
  const occ = occupancy(run.items);
  for (const [dx, dy] of shapeCells(id, rot)) {
    const c = cellIndex(x + dx, y + dy);
    if (!run.cells[c]) return false;
    const holder = occ.get(c);
    if (holder !== undefined && holder !== ignoreUid) return false;
  }
  return true;
}

/** First free position for an item (tries every way of turning it), or null. */
export function findSpot(run: RunState, id: string): { x: number; y: number; rot: number } | null {
  for (const rot of orientations(id))
    for (let y = 0; y < GRID_H; y++)
      for (let x = 0; x < GRID_W; x++) if (canPlace(run, id, x, y, rot)) return { x, y, rot };
  return null;
}

/** Number of distinct items orthogonally touching each placed item, by uid. */
export function adjacency(items: { uid: number; id: string; x: number; y: number; rot: Rot }[]): Map<number, number> {
  const occ = new Map<number, number>();
  for (const it of items) for (const c of cellsOf(it)) occ.set(c, it.uid);
  const out = new Map<number, number>();
  for (const it of items) {
    const seen = new Set<number>();
    for (const c of cellsOf(it)) {
      const x = c % GRID_W;
      const y = Math.floor(c / GRID_W);
      const around: [number, number][] = [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]];
      for (const [nx, ny] of around) {
        if (nx < 0 || ny < 0 || nx >= GRID_W || ny >= GRID_H) continue;
        const o = occ.get(cellIndex(nx, ny));
        if (o !== undefined && o !== it.uid) seen.add(o);
      }
    }
    out.set(it.uid, seen.size);
  }
  return out;
}

export function unlockedCount(run: RunState): number {
  return run.cells.reduce((n, c) => n + (c ? 1 : 0), 0);
}

export function canUnlockCell(run: RunState, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= GRID_W || y >= GRID_H || run.cells[cellIndex(x, y)]) return false;
  return (
    (x > 0 && run.cells[cellIndex(x - 1, y)]) ||
    (x < GRID_W - 1 && run.cells[cellIndex(x + 1, y)]) ||
    (y > 0 && run.cells[cellIndex(x, y - 1)]) ||
    (y < GRID_H - 1 && run.cells[cellIndex(x, y + 1)])
  );
}

// ---------------------------------------------------------------------------------------------
// Derived state
// ---------------------------------------------------------------------------------------------

export function setCounts(itemIds: string[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const id of itemIds) for (const s of ITEM_BY_ID[id]?.sets ?? []) counts[s] = (counts[s] ?? 0) + 1;
  return counts;
}

export interface SetProgress {
  set: SetDef;
  count: number;
  /** Number of tiers reached. */
  reached: number;
  /** Count needed for the next tier, or null when maxed. */
  next: number | null;
}

export function setProgress(itemIds: string[]): SetProgress[] {
  const counts = setCounts(itemIds);
  const out: SetProgress[] = [];
  for (const set of SETS) {
    const count = counts[set.id] ?? 0;
    if (!count) continue;
    const reached = set.tiers.filter((t) => count >= t.count).length;
    const next = set.tiers[reached]?.count ?? null;
    out.push({ set, count, reached, next });
  }
  return out.sort((a, b) => b.count - a.count);
}

export function runMods(run: RunState): Required<RunMods> {
  const m: Required<RunMods> = { income: 0, shopDiscount: 0, shopSlots: 0, rerollDiscount: 0, lives: 0, luck: 0, cellDiscount: 0 };
  const add = (r?: RunMods, copies = 1) => {
    if (!r) return;
    for (const k of Object.keys(r) as (keyof RunMods)[]) m[k] += (r[k] ?? 0) * copies;
  };
  add(HERO_BY_ID[run.heroId]?.passive.run);
  // A forged item carries the run bonuses of every copy that went into it.
  for (const it of run.items) add(ITEM_BY_ID[it.id]?.run, copiesIn(it.lvl));
  for (const b of run.boons) add(BOON_BY_ID[b]?.run);
  m.shopDiscount = Math.min(60, m.shopDiscount);
  return m;
}

/** Max HP every hero gains in an arena fight at `round` (see ECON.arenaHpScale). */
export function arenaHpBonus(round: number): number {
  return Math.round(ECON.arenaHpBase * Math.max(0, ECON.arenaHpScale * roundHpFactor(round) - 1));
}

function buildUnit(
  name: string,
  heroId: HeroId,
  items: { uid: number; id: string; x: number; y: number; rot: Rot; lvl?: number }[],
  boons: string[],
  bonusHp = 0,
): UnitBuild {
  const hero = HERO_BY_ID[heroId];
  const sources: Source[] = [];
  sources.push({
    key: 'hero',
    id: hero.id,
    name: hero.passive.name,
    type: 'hero',
    stats: hero.passive.stats,
    cooldown: hero.passive.cooldown,
    effects: hero.passive.effects,
  });
  const adj = adjacency(items);
  for (const it of items) {
    const def = ITEM_BY_ID[it.id];
    if (!def) continue;
    const lv = itemAtLevel(def, it.lvl);
    sources.push({
      key: `item:${it.uid}`,
      id: def.id,
      name: (it.lvl ?? 1) > 1 ? `${def.name} ★${it.lvl}` : def.name,
      type: 'item',
      stats: lv.stats,
      cooldown: def.cooldown,
      effects: lv.effects,
      adjacent: adj.get(it.uid) ?? 0,
    });
  }
  const counts = setCounts(items.map((i) => i.id));
  for (const set of SETS) {
    const n = counts[set.id] ?? 0;
    for (const tier of set.tiers) {
      if (n < tier.count) continue;
      sources.push({
        key: `set:${set.id}:${tier.count}`,
        id: set.id,
        name: `${set.name} (${tier.count})`,
        type: 'set',
        stats: tier.stats,
        effects: tier.effects,
      });
    }
  }
  for (const id of boons) {
    const b = BOON_BY_ID[id];
    if (!b) continue;
    sources.push({ key: `boon:${id}`, id, name: b.name, type: 'boon', stats: b.stats, cooldown: b.cooldown, effects: b.effects });
  }
  const stats: Stats = { ...hero.stats, maxHp: hero.stats.maxHp + bonusHp };
  return { name, visual: hero.id, stats, sources, setCounts: counts };
}

export function buildPlayerUnit(run: RunState): UnitBuild {
  const bonusHp = run.mode === 'arena' ? arenaHpBonus(run.round) : 0;
  return buildUnit(run.playerName || HERO_BY_ID[run.heroId].name, run.heroId, run.items, run.boons, bonusHp);
}

// ---------------------------------------------------------------------------------------------
// Ghosts (async PvP)
// ---------------------------------------------------------------------------------------------

/**
 * Which rules a saved rival build was made under. Raise it whenever builds from before a change
 * would no longer be a fair fight (item shapes, the backpack's size, a balance pass): players are
 * only ever matched with builds of the same version and the same round, so older ones are simply
 * never met again. 0 was everything before item shapes and the 9 × 6 backpack.
 */
export const GHOST_VERSION = 1;

/**
 * The value a rival build is stored and looked up under: its version and round in one number
 * (version 1, round 7 is 107). The database already indexes builds by round and only accepts
 * rounds up to 999, so this separates versions without a new field, index or rule. Null if the
 * round cannot be stored this way.
 */
export function ghostRoundKey(round: number, version = GHOST_VERSION): number | null {
  if (!Number.isInteger(round) || round < 1 || round > 99 || version < 0 || version > 9) return null;
  return version * 100 + round;
}

export function snapshot(run: RunState): GhostSnapshot {
  return {
    v: 1,
    name: run.playerName,
    heroId: run.heroId,
    round: run.round,
    wins: run.wins,
    items: run.items.map((i) => ({ id: i.id, x: i.x, y: i.y, rot: i.rot, ...((i.lvl ?? 1) > 1 ? { lvl: i.lvl } : {}) })),
    boons: [...run.boons],
  };
}

export function cleanName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  // Letters, digits, spaces and a little punctuation only; ghosts are shown to other players.
  return raw.replace(/[^\p{L}\p{N} _\-'.]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 16);
}

/**
 * Validate an untrusted snapshot (it comes from a public Firestore collection). Returns a clean
 * copy or null. Only content ids survive, so a hostile document can at worst describe a build
 * that a real player could not have afforded — never arbitrary stats or text.
 */
export function sanitizeGhost(raw: unknown): GhostSnapshot | null {
  if (!raw || typeof raw !== 'object') return null;
  const g = raw as Record<string, unknown>;
  const heroId = g['heroId'];
  if (typeof heroId !== 'string' || !HERO_BY_ID[heroId]) return null;
  const round = g['round'];
  if (typeof round !== 'number' || !Number.isInteger(round) || round < 1 || round > 999) return null;
  const itemsRaw = g['items'];
  const boonsRaw = g['boons'];
  if (!Array.isArray(itemsRaw) || itemsRaw.length > GRID_W * GRID_H) return null;
  if (!Array.isArray(boonsRaw) || boonsRaw.length > 12) return null;
  const taken = new Set<number>();
  const uniques = new Set<string>();
  const items: GhostSnapshot['items'] = [];
  for (const r of itemsRaw) {
    if (!r || typeof r !== 'object') return null;
    const o = r as Record<string, unknown>;
    const id = o['id'];
    const x = o['x'];
    const y = o['y'];
    const rawRot = o['rot'];
    const rot = rawRot === true ? 1 : typeof rawRot === 'number' && Number.isInteger(rawRot) && rawRot >= 0 && rawRot <= 3 ? rawRot : 0;
    const lvl = o['lvl'] === undefined ? 1 : o['lvl'];
    if (typeof id !== 'string' || typeof x !== 'number' || typeof y !== 'number') return null;
    if (typeof lvl !== 'number' || !Number.isInteger(lvl) || lvl < 1 || lvl > MAX_LEVEL) return null;
    const def = ITEM_BY_ID[id];
    if (!def || !Number.isInteger(x) || !Number.isInteger(y)) return null;
    // A unique item has only ever had one copy to forge with.
    if (def.unique && lvl > 1) return null;
    if (def.unique) {
      if (uniques.has(id)) return null;
      uniques.add(id);
    }
    const [w, h] = itemDims(id, rot);
    if (x < 0 || y < 0 || x + w > GRID_W || y + h > GRID_H) return null;
    for (const c of cellsOf({ id, x, y, rot })) {
      if (taken.has(c)) return null;
      taken.add(c);
    }
    items.push(lvl > 1 ? { id, x, y, rot, lvl } : { id, x, y, rot });
  }
  const boons: string[] = [];
  for (const b of boonsRaw) {
    if (typeof b !== 'string' || !BOON_BY_ID[b] || boons.includes(b)) return null;
    boons.push(b);
  }
  // A boon is earned every 5 rounds; allow one spare.
  if (boons.length > Math.floor(round / ECON.bossEvery) + 1) return null;
  const wins = typeof g['wins'] === 'number' && Number.isFinite(g['wins']) ? Math.max(0, Math.min(999, Math.floor(g['wins'] as number))) : 0;
  return { v: 1, name: cleanName(g['name']) || 'Nameless', heroId: heroId as HeroId, round, wins, items, boons };
}

/** `round` is the round the fight happens in (defaults to the round the ghost was saved at). */
export function buildGhostUnit(ghost: GhostSnapshot, round: number = ghost.round): UnitBuild {
  const items = ghost.items.map((i, n) => ({ ...i, uid: n + 1 }));
  return buildUnit(ghost.name, ghost.heroId, items, ghost.boons, arenaHpBonus(round));
}

// ---------------------------------------------------------------------------------------------
// Run lifecycle
// ---------------------------------------------------------------------------------------------

/**
 * Bring a run saved on the old 7 × 5 backpack onto today's grid: its cells and items move across
 * so that the starting block lands on the new starting block. Returns false if the save cannot
 * be read as either size.
 */
export function migrateGrid(run: RunState): boolean {
  if (run.cells.length === GRID_W * GRID_H) return true;
  const OLD_W = 7;
  const OLD_H = 5;
  if (run.cells.length !== OLD_W * OLD_H) return false;
  const dx = Math.floor((GRID_W - 3) / 2) - 2;
  const dy = Math.floor((GRID_H - 3) / 2) - 1;
  const cells = new Array<boolean>(GRID_W * GRID_H).fill(false);
  for (let y = 0; y < OLD_H; y++) for (let x = 0; x < OLD_W; x++) if (run.cells[y * OLD_W + x]) cells[cellIndex(x + dx, y + dy)] = true;
  run.cells = cells;
  for (const it of run.items) {
    it.x += dx;
    it.y += dy;
  }
  return true;
}

export function newRun(mode: GameMode, heroId: HeroId, playerName: string, seed: number): RunState {
  const hero = HERO_BY_ID[heroId];
  const cells = new Array<boolean>(GRID_W * GRID_H).fill(false);
  // A 3×3 block in the middle of the grid.
  const x0 = Math.floor((GRID_W - 3) / 2);
  const y0 = Math.floor((GRID_H - 3) / 2);
  for (let y = y0; y < y0 + 3; y++) for (let x = x0; x < x0 + 3; x++) cells[cellIndex(x, y)] = true;
  const lives = mode === 'descent' ? ECON.descentLives : ECON.arenaLives;
  const run: RunState = {
    v: 1,
    mode,
    seed: seed >>> 0,
    heroId,
    playerName: cleanName(playerName) || hero.name,
    round: 1,
    gold: hero.startGold ?? ECON.startGold,
    lives,
    maxLives: lives,
    wins: 0,
    losses: 0,
    cells,
    items: [],
    bench: [],
    boons: [],
    shop: [],
    rerolls: 0,
    cellsBought: 0,
    nextUid: 1,
    boonChoices: [],
    over: false,
    victory: false,
  };
  for (const id of hero.startItems) {
    if (!ITEM_BY_ID[id]) continue;
    const spot = findSpot(run, id);
    if (spot) run.items.push({ uid: run.nextUid++, id, ...spot });
    else run.bench.push({ uid: run.nextUid++, id });
  }
  const extra = runMods(run).lives;
  run.lives += extra;
  run.maxLives += extra;
  rollShop(run);
  return run;
}

export function isBossRound(round: number): boolean {
  return round % ECON.bossEvery === 0;
}

// ---------------------------------------------------------------------------------------------
// Shop
// ---------------------------------------------------------------------------------------------

function rarityWeight(r: Rarity, round: number, luck: number): number {
  const lucky = 1 + luck / 100;
  switch (r) {
    case 'common':
      return Math.max(14, 62 - 3.2 * round);
    case 'uncommon':
      return Math.min(42, 26 + 1.4 * round);
    case 'rare':
      return Math.min(34, 5 + 2.1 * round) * lucky;
    case 'legendary':
      // A slim chance from round 5, growing as the descent deepens.
      return round < 5 ? 0 : Math.min(16, (round - 4) * 1.6) * lucky;
  }
}

export function ownedIds(run: RunState): string[] {
  return [...run.items.map((i) => i.id), ...run.bench.map((i) => i.id)];
}

function shopPool(run: RunState, exclude: Set<string>): { def: ItemDef; w: number }[] {
  const mods = runMods(run);
  const owned = ownedIds(run);
  const counts = setCounts(owned);
  const hero = HERO_BY_ID[run.heroId];
  const pool: { def: ItemDef; w: number }[] = [];
  for (const def of ITEMS) {
    if (def.noShop || (def.minRound ?? 1) > run.round || exclude.has(def.id)) continue;
    if (def.unique && owned.includes(def.id)) continue;
    let w = rarityWeight(def.rarity, run.round, mods.luck);
    if (w <= 0) continue;
    if (def.sets.some((s) => (counts[s] ?? 0) > 0)) w *= ECON.ownedSetBias;
    if (def.sets.some((s) => hero.affinity.includes(s))) w *= ECON.affinityBias;
    const copies = [...run.items, ...run.bench].filter((i) => i.id === def.id);
    if (copies.length) {
      const forgeable = !def.unique && copies.some((c) => (c.lvl ?? 1) < MAX_LEVEL);
      w *= forgeable ? ECON.ownedCopyBias : ECON.maxedCopyBias;
    }
    if (owned.some((id) => id !== def.id && RECIPE_BY_KEY[recipeKey(id, def.id)])) w *= ECON.recipePartnerBias;
    pool.push({ def, w });
  }
  return pool;
}

export function priceOf(run: RunState, def: ItemDef, sale: boolean): number {
  const mods = runMods(run);
  let p = def.cost * (1 - mods.shopDiscount / 100);
  if (sale) p *= 1 - ECON.salePct / 100;
  return Math.max(1, Math.round(p));
}

/** Refill the shop, keeping frozen offers. */
export function rollShop(run: RunState): void {
  const rng = new Rng((run.seed ^ Math.imul(run.round, 0x9e3779b1) ^ Math.imul(run.rerolls + 1, 0x85ebca6b)) >>> 0);
  const slots = ECON.shopSlots + runMods(run).shopSlots;
  const kept = run.shop.filter((o) => o.frozen && !o.sold);
  const offers: ShopOffer[] = [...kept];
  const exclude = new Set(offers.map((o) => o.id));
  let key = Math.max(0, ...run.shop.map((o) => o.key)) + 1;
  while (offers.length < slots) {
    const pool = shopPool(run, exclude);
    if (!pool.length) break;
    const total = pool.reduce((s, p) => s + p.w, 0);
    let roll = rng.next() * total;
    let pick = pool[pool.length - 1].def;
    for (const p of pool) {
      roll -= p.w;
      if (roll <= 0) {
        pick = p.def;
        break;
      }
    }
    exclude.add(pick.id);
    const sale = rng.chance(ECON.saleChance);
    offers.push({ key: key++, id: pick.id, price: priceOf(run, pick, sale), sold: false, frozen: false, sale });
  }
  run.shop = offers;
}

export function rerollCost(run: RunState): number {
  return Math.max(1, ECON.rerollBase + run.rerolls * ECON.rerollStep - runMods(run).rerollDiscount);
}

export function reroll(run: RunState): boolean {
  const cost = rerollCost(run);
  if (run.gold < cost) return false;
  run.gold -= cost;
  run.rerolls++;
  rollShop(run);
  return true;
}

export function toggleFreeze(run: RunState, key: number): void {
  const o = run.shop.find((s) => s.key === key);
  if (o && !o.sold) o.frozen = !o.frozen;
}

export type BuyResult = { ok: true; uid: number; placed: boolean } | { ok: false; reason: 'gold' | 'space' | 'gone' };

/**
 * Buy an offer. It lands in the backpack if it fits (at `at` if given), otherwise on the bench.
 * With `toBench` it goes straight to the bench, for a player who dropped it there on purpose.
 */
export function buy(
  run: RunState,
  key: number,
  at?: { x: number; y: number; rot: Rot },
  toBench = false,
): BuyResult {
  const offer = run.shop.find((s) => s.key === key);
  if (!offer || offer.sold) return { ok: false, reason: 'gone' };
  if (run.gold < offer.price) return { ok: false, reason: 'gold' };
  const spot = toBench
    ? null
    : at && canPlace(run, offer.id, at.x, at.y, at.rot)
      ? at
      : findSpot(run, offer.id);
  if (!spot && run.bench.length >= ECON.benchSize) return { ok: false, reason: 'space' };
  run.gold -= offer.price;
  offer.sold = true;
  offer.frozen = false;
  const uid = run.nextUid++;
  if (spot) run.items.push({ uid, id: offer.id, x: spot.x, y: spot.y, rot: spot.rot });
  else run.bench.push({ uid, id: offer.id });
  applyLifeMods(run, ITEM_BY_ID[offer.id]?.run, 1);
  return { ok: true, uid, placed: !!spot };
}

function applyLifeMods(run: RunState, mods: RunMods | undefined, sign: number): void {
  const n = mods?.lives ?? 0;
  if (!n) return;
  run.maxLives = Math.max(1, run.maxLives + sign * n);
  run.lives = Math.max(1, Math.min(run.maxLives, run.lives + sign * n));
}

/** Half of what went into the item: a ★2 sells for two copies' worth. */
export function sellValue(id: string, lvl = 1): number {
  return Math.floor(((ITEM_BY_ID[id]?.cost ?? 0) * copiesIn(lvl)) / 2);
}

export function sell(run: RunState, uid: number): boolean {
  const i = run.items.findIndex((it) => it.uid === uid);
  const b = run.bench.findIndex((it) => it.uid === uid);
  const it = i >= 0 ? run.items[i] : b >= 0 ? run.bench[b] : null;
  if (!it) return false;
  if (i >= 0) run.items.splice(i, 1);
  else run.bench.splice(b, 1);
  run.gold += sellValue(it.id, it.lvl);
  applyLifeMods(run, ITEM_BY_ID[it.id]?.run, -copiesIn(it.lvl));
  return true;
}

/** Move an item (from the backpack or the bench) to a backpack position. */
export function place(run: RunState, uid: number, x: number, y: number, rot: Rot): boolean {
  const placed = run.items.find((it) => it.uid === uid);
  if (placed) {
    if (!canPlace(run, placed.id, x, y, rot, uid)) return false;
    placed.x = x;
    placed.y = y;
    placed.rot = rot;
    return true;
  }
  const b = run.bench.findIndex((it) => it.uid === uid);
  if (b < 0 || !canPlace(run, run.bench[b].id, x, y, rot)) return false;
  const [it] = run.bench.splice(b, 1);
  run.items.push({ uid: it.uid, id: it.id, x, y, rot, ...(it.lvl ? { lvl: it.lvl } : {}) });
  return true;
}

export function stash(run: RunState, uid: number): boolean {
  const i = run.items.findIndex((it) => it.uid === uid);
  if (i < 0 || run.bench.length >= ECON.benchSize) return false;
  const [it] = run.items.splice(i, 1);
  run.bench.push({ uid: it.uid, id: it.id, ...(it.lvl ? { lvl: it.lvl } : {}) });
  return true;
}

// ---------------------------------------------------------------------------------------------
// Forging and fusion (see forge.ts)
// ---------------------------------------------------------------------------------------------

export interface CombinePlan {
  kind: 'forge' | 'fuse';
  /** The item id that comes out (the same id when forging). */
  result: string;
  lvl: number;
}

/** What dropping item `src` onto `target` would make, or null if they do not combine. */
export function combinePlan(srcId: string, srcLvl: number | undefined, target: { id: string; lvl?: number }): CombinePlan | null {
  const sl = srcLvl ?? 1;
  const tl = target.lvl ?? 1;
  if (srcId === target.id) {
    if (sl !== tl || tl >= MAX_LEVEL || ITEM_BY_ID[srcId]?.unique) return null;
    return { kind: 'forge', result: srcId, lvl: tl + 1 };
  }
  const r = RECIPE_BY_KEY[recipeKey(srcId, target.id)];
  return r ? { kind: 'fuse', result: r.result, lvl: Math.min(sl, tl) } : null;
}

type Owned = { uid: number; id: string; lvl?: number };

function owned(run: RunState, uid: number): Owned | null {
  return run.items.find((i) => i.uid === uid) ?? run.bench.find((i) => i.uid === uid) ?? null;
}

function remove(run: RunState, uid: number): void {
  run.items = run.items.filter((i) => i.uid !== uid);
  run.bench = run.bench.filter((i) => i.uid !== uid);
}

export interface CombineResult {
  ok: boolean;
  reason?: 'gone' | 'no' | 'space' | 'gold';
  plan?: CombinePlan;
  /** The uid of the item that came out. */
  uid?: number;
}

/**
 * Combine `src` (already owned, or a just-bought copy with no home yet) into the owned item
 * `targetUid`. Forging keeps the target where it is; a fused item takes the target's place if it
 * fits there, else any free spot, else the bench.
 */
function combineInto(run: RunState, src: Owned, targetUid: number): CombineResult {
  const tgt = owned(run, targetUid);
  if (!tgt || tgt.uid === src.uid) return { ok: false, reason: 'gone' };
  const plan = combinePlan(src.id, src.lvl, tgt);
  if (!plan) return { ok: false, reason: 'no' };
  if (plan.kind === 'forge') {
    remove(run, src.uid);
    tgt.lvl = plan.lvl;
    return { ok: true, plan, uid: tgt.uid };
  }
  const savedItems = run.items.map((i) => ({ ...i }));
  const savedBench = run.bench.map((i) => ({ ...i }));
  const at = run.items.find((i) => i.uid === tgt.uid);
  remove(run, src.uid);
  remove(run, tgt.uid);
  const uid = run.nextUid++;
  const lvl = plan.lvl > 1 ? { lvl: plan.lvl } : {};
  // Where the old item stood if the new one fits there, turned as it was or any other way.
  const turned = at ? [turnsOf(at.rot), ...orientations(plan.result)].find((rot) => canPlace(run, plan.result, at.x, at.y, rot)) : undefined;
  const spot = at && turned !== undefined ? { x: at.x, y: at.y, rot: turned } : findSpot(run, plan.result);
  if (spot) run.items.push({ uid, id: plan.result, ...spot, ...lvl });
  else if (run.bench.length < ECON.benchSize) run.bench.push({ uid, id: plan.result, ...lvl });
  else {
    run.items = savedItems;
    run.bench = savedBench;
    run.nextUid--;
    return { ok: false, reason: 'space' };
  }
  applyLifeMods(run, ITEM_BY_ID[src.id]?.run, -copiesIn(src.lvl));
  applyLifeMods(run, ITEM_BY_ID[tgt.id]?.run, -copiesIn(tgt.lvl));
  return { ok: true, plan, uid };
}

/** Forge or fuse two items you own. */
export function combine(run: RunState, srcUid: number, targetUid: number): CombineResult {
  const src = owned(run, srcUid);
  return src ? combineInto(run, src, targetUid) : { ok: false, reason: 'gone' };
}

/** Buy a shop offer straight into an item you own: no backpack space needed. */
export function buyInto(run: RunState, key: number, targetUid: number): CombineResult {
  const offer = run.shop.find((s) => s.key === key);
  if (!offer || offer.sold) return { ok: false, reason: 'gone' };
  if (run.gold < offer.price) return { ok: false, reason: 'gold' };
  const tgt = owned(run, targetUid);
  if (!tgt || !combinePlan(offer.id, 1, tgt)) return { ok: false, reason: 'no' };
  const res = combineInto(run, { uid: -1, id: offer.id }, targetUid);
  if (!res.ok) return res;
  run.gold -= offer.price;
  offer.sold = true;
  offer.frozen = false;
  // Count the new copy's run bonuses as owned: a forged item keeps them, and fusing has
  // already taken them off again along with the parts.
  applyLifeMods(run, ITEM_BY_ID[offer.id]?.run, 1);
  return res;
}

/** Owned items that `srcId` (at `srcLvl`) could be forged or fused into, excluding `exceptUid`. */
export function combineTargets(run: RunState, srcId: string, srcLvl: number | undefined, exceptUid = -1): { uid: number; plan: CombinePlan }[] {
  const out: { uid: number; plan: CombinePlan }[] = [];
  for (const it of [...run.items, ...run.bench]) {
    if (it.uid === exceptUid) continue;
    const plan = combinePlan(srcId, srcLvl, it);
    if (plan) out.push({ uid: it.uid, plan });
  }
  return out;
}

export function cellCost(run: RunState): number {
  return Math.max(1, ECON.cellBase + Math.floor(run.cellsBought / ECON.cellStep) - runMods(run).cellDiscount);
}

export function buyCell(run: RunState, x: number, y: number): boolean {
  const cost = cellCost(run);
  if (run.gold < cost || !canUnlockCell(run, x, y)) return false;
  run.gold -= cost;
  run.cells[cellIndex(x, y)] = true;
  run.cellsBought++;
  return true;
}

// ---------------------------------------------------------------------------------------------
// After a fight
// ---------------------------------------------------------------------------------------------

export interface FightOutcome {
  won: boolean;
  gold: number;
  bonusGold: number;
  lifeLost: boolean;
  boss: boolean;
  runOver: boolean;
  victory: boolean;
}

export function fightGold(run: RunState, won: boolean): number {
  return (won ? ECON.winGold : ECON.lossGold) + Math.floor(run.round / ECON.goldRoundStep) + runMods(run).income;
}

export function rollBoonChoices(run: RunState, rng: Rng): string[] {
  const tier = Math.min(4, Math.max(1, Math.round(run.round / ECON.bossEvery)));
  const strict = BOONS.filter((b) => !run.boons.includes(b.id) && (b.tier === tier || b.tier === 0));
  const loose = BOONS.filter((b) => !run.boons.includes(b.id) && b.tier <= tier && !strict.includes(b));
  const pool = rng.shuffle([...strict]);
  if (pool.length < ECON.boonChoices) pool.push(...rng.shuffle([...loose]));
  return pool.slice(0, ECON.boonChoices).map((b) => b.id);
}

/** Apply the result of the fight for `run.round` and move to the next shop. */
export function finishFight(run: RunState, won: boolean, bonusGold: number): FightOutcome {
  const boss = isBossRound(run.round);
  const gold = fightGold(run, won) + (won ? bonusGold : 0);
  run.gold += gold;
  if (won) run.wins++;
  else {
    run.losses++;
    run.lives--;
  }
  const out: FightOutcome = { won, gold, bonusGold: won ? bonusGold : 0, lifeLost: !won, boss, runOver: false, victory: false };
  if (run.lives <= 0) {
    run.over = true;
    out.runOver = true;
    return out;
  }
  if (run.mode === 'arena' && run.wins >= ECON.arenaWins) {
    run.over = true;
    run.victory = true;
    out.runOver = true;
    out.victory = true;
    return out;
  }
  if (run.mode === 'descent' && won && run.round === ECON.descentRounds && !run.victory) {
    run.victory = true;
    out.victory = true;
  }
  // Boons: for beating a boss in the descent; every fifth round in the arena, win or lose.
  if (boss && (won || run.mode === 'arena')) {
    const rng = new Rng((run.seed ^ Math.imul(run.round, 0xc2b2ae35)) >>> 0);
    run.boonChoices = rollBoonChoices(run, rng);
  }
  // In the descent a lost fight is retried; the arena always moves on to a new opponent.
  if (won || run.mode === 'arena') run.round++;
  run.rerolls = 0;
  rollShop(run);
  return out;
}

export function chooseBoon(run: RunState, id: string): boolean {
  if (!run.boonChoices.includes(id)) return false;
  run.boons.push(id);
  run.boonChoices = [];
  applyLifeMods(run, BOON_BY_ID[id]?.run, 1);
  // New run mods (slots, discounts) apply to the shop already on the table.
  for (const o of run.shop) if (!o.sold) o.price = priceOf(run, ITEM_BY_ID[o.id], o.sale);
  return true;
}

// ---------------------------------------------------------------------------------------------
// Bots — used for arena opponents when no player ghosts are available, and by balance scripts.
// ---------------------------------------------------------------------------------------------

export interface BotStyle {
  /** Sets the bot commits to (it still buys good off-set items early). */
  focus: string[];
  /** 0..1: how much of its gold it spends on backpack cells when it runs out of room. */
  greed: number;
  /** How much the bot cares about mechanic synergy (items that feed on what the build already
   *  produces, across sets). 0 ignores it; 1 is a player who plays for combos. Default 1. */
  combo?: number;
}

/** How combo-aware bots weigh mechanic synergy (see itemValue). Exported for balance scripts. */
export const BOT_COMBO = {
  /** Value bonus per point of synergy score… */
  perPoint: 0.25,
  /** …up to this many points. */
  cap: 4,
  /** Value lost by an item that only feeds on things the build does not make. */
  starved: 0.3,
  /** The bonus a typical buy gets anyway; dividing it out keeps the bot's buy thresholds honest. */
  typical: 0,
  /** How keen the bot is to forge: value of a forge = the extra power it adds × this. */
  forge: 1.6,
};

const MECHANICS = new Map<string, Mechanics>();
function mechanics(key: string, src: MechanicSource | undefined): Mechanics | null {
  if (!src) return null;
  let m = MECHANICS.get(key);
  if (!m) MECHANICS.set(key, (m = mechanicsOf(src)));
  return m;
}

/** What the build's backpack, hero passive, boons and active set bonuses produce and feed on. */
export function botProfile(run: RunState, counts: Record<string, number>): BuildProfile {
  const list: (Mechanics | null)[] = run.items.map((i) => mechanics(`item:${i.id}`, ITEM_BY_ID[i.id]));
  list.push(mechanics(`hero:${run.heroId}`, HERO_BY_ID[run.heroId]?.passive));
  for (const b of run.boons) list.push(mechanics(`boon:${b}`, BOON_BY_ID[b]));
  for (const [setId, n] of Object.entries(counts)) {
    for (const tier of SET_BY_ID[setId]?.tiers ?? []) {
      if (n >= tier.count) list.push(mechanics(`set:${setId}:${tier.count}`, tier));
    }
  }
  return buildProfile(list.filter((m): m is Mechanics => !!m));
}

/** What a backpack cell is worth to the bot when it prices an item's footprint. */
const BOT_CELL_WORTH = 4.5;

/**
 * Rough worth of an item to this bot, before price. Items are balanced so that power follows
 * shop cost plus footprint, so that is the base; what the bot really shops for is synergy.
 */
function itemValue(def: ItemDef, run: RunState, style: BotStyle, counts: Record<string, number>, profile: BuildProfile): number {
  let v = def.cost + BOT_CELL_WORTH * itemArea(def.id);
  let syn = 1;
  for (const s of def.sets) {
    const have = counts[s] ?? 0;
    if (style.focus.includes(s)) {
      // The piece that completes a tier (2 / 4 / 6) is worth going out of the way for.
      const tier = (SET_BY_ID[s]?.tiers ?? []).some((t) => t.count === have + 1);
      syn = Math.max(syn, tier ? 2.6 : 1.9);
    } else if (have > 0) syn = Math.max(syn, 1.15);
  }
  v *= syn;
  const combo = style.combo ?? 1;
  if (combo > 0) {
    // Combo pieces: worth up to double when they plug into the build; an item that only feeds on
    // things nothing in the build makes is worth less (until the pieces it needs turn up).
    const { score, starved } = synergyScore(mechanics(`item:${def.id}`, def)!, profile);
    const C = BOT_COMBO;
    v *= (1 + combo * C.perPoint * Math.min(score, C.cap)) / (1 + combo * C.perPoint * C.typical);
    if (starved) v *= 1 - combo * C.starved;
  }
  if (!def.cooldown && !def.stats && def.run) v *= run.round < 8 ? 1.2 : 0.5;
  if (def.kind === 'weapon') {
    const weapons = run.items.reduce((n, i) => n + (ITEM_BY_ID[i.id]?.kind === 'weapon' ? 1 : 0), 0);
    if (weapons === 0) v *= 2;
    else if (weapons === 1) v *= 1.3;
  }
  return v;
}

/** Value for money: the real price of an item includes the backpack cells it will sit on. */
function offerScore(def: ItemDef, price: number, run: RunState, style: BotStyle, counts: Record<string, number>, profile: BuildProfile): number {
  const area = itemArea(def.id);
  return itemValue(def, run, style, counts, profile) / (price + area * Math.max(3, cellCost(run)));
}

/** Spend the run's gold the way a competent-but-not-perfect player would. */
export function botShop(run: RunState, rng: Rng, style: BotStyle): void {
  // Offers reserved last round get a fresh look along with everything else.
  for (const o of run.shop) o.frozen = false;
  const skip = new Set<number>();
  let saving = false;
  for (let guard = 0; guard < 40; guard++) {
    const counts = setCounts(ownedIds(run));
    const profile = botProfile(run, counts);
    const offers = run.shop
      .filter((o) => !o.sold && !skip.has(o.key))
      .map((o) => ({ o, def: ITEM_BY_ID[o.id], v: 0, into: -1 }))
      .filter((c) => !!c.def);
    for (const c of offers) {
      c.v = offerScore(c.def, c.o.price, run, style, counts, profile);
      // A copy that forges (or a part that fuses) into something owned needs no room of its own.
      const into = botCombineTarget(run, c.def.id, 1, -1, style, counts, profile);
      if (into) {
        const v = into.value / Math.max(1, c.o.price);
        if (v > c.v) {
          c.v = v;
          c.into = into.uid;
        }
      }
      c.v *= 0.95 + rng.next() * 0.1;
    }
    offers.sort((x, y) => y.v - x.v);
    const best = offers[0];
    // Look for something better before settling for filler.
    const canReroll = run.gold >= rerollCost(run) + 5 && run.rerolls < 1;
    if (best && best.into >= 0 && best.v > 0.6 && run.gold >= best.o.price) {
      if (buyInto(run, best.o.key, best.into).ok) continue;
      best.into = -1;
    }
    if (best && (best.v > 1.25 || (best.v > 0.6 && !canReroll))) {
      const price = best.o.price;
      const plan = findSpot(run, best.def.id) ? [] : botRoomPlan(run, best.def);
      if (plan && run.gold >= price + planCost(run, plan.length)) {
        botUnlock(run, plan);
        if (buy(run, best.o.key).ok) continue;
      } else if (run.gold >= price && botSwap(run, style, best.def, counts, profile)) {
        if (buy(run, best.o.key).ok) continue;
      } else if (plan && best.v > 1.7 && price + planCost(run, plan.length) <= run.gold + 2 * fightGold(run, true)) {
        // Worth waiting for: reserve it, put what is left into the room it needs, buy it next shop.
        best.o.frozen = true;
        botUnlock(run, plan.slice(0, affordableCells(run, plan.length, price > run.gold ? 0 : price)));
        saving = true;
        break;
      }
      skip.add(best.o.key);
      continue;
    }
    // Nothing worth buying: maybe reroll, keeping a little back.
    if (canReroll) {
      reroll(run);
      continue;
    }
    break;
  }
  botCombineOwned(run, style);
  // Spare gold goes into space for next round.
  while (!saving && rng.next() < style.greed && run.gold >= cellCost(run) + 2 && unlockedCount(run) < GRID_W * GRID_H) {
    if (!botBuyAnyCell(run, rng)) break;
  }
}

/**
 * The best owned item to forge or fuse `id` into, with what that is worth to the bot: forging is
 * worth the extra power on the kept copy, fusing is worth the new item minus the part it eats.
 */
function botCombineTarget(
  run: RunState,
  id: string,
  lvl: number | undefined,
  exceptUid: number,
  style: BotStyle,
  counts: Record<string, number>,
  profile: BuildProfile,
): { uid: number; value: number } | null {
  let best: { uid: number; value: number } | null = null;
  for (const t of combineTargets(run, id, lvl, exceptUid)) {
    const target = owned(run, t.uid)!;
    const tv = itemValue(ITEM_BY_ID[target.id], run, style, counts, profile) * levelPower(target.lvl);
    const value =
      t.plan.kind === 'forge'
        ? tv * (levelPower(t.plan.lvl) / levelPower(target.lvl) - 1) * BOT_COMBO.forge
        : itemValue(ITEM_BY_ID[t.plan.result], run, style, counts, profile) * levelPower(t.plan.lvl) - tv;
    if (value > 0 && (!best || value > best.value)) best = { uid: t.uid, value };
  }
  return best;
}

/** Forge every pair of owned copies, and fuse owned recipe pairs when the result is worth more. */
function botCombineOwned(run: RunState, style: BotStyle): void {
  for (let guard = 0; guard < 20; guard++) {
    const counts = setCounts(ownedIds(run));
    const profile = botProfile(run, counts);
    let done = false;
    for (const it of [...run.items, ...run.bench]) {
      const into = botCombineTarget(run, it.id, it.lvl, it.uid, style, counts, profile);
      if (!into) continue;
      // Fusing eats both parts: only worth it if the result beats keeping the second part too.
      const self = itemValue(ITEM_BY_ID[it.id], run, style, counts, profile) * levelPower(it.lvl);
      const plan = combinePlan(it.id, it.lvl, owned(run, into.uid)!);
      if (plan?.kind === 'fuse' && into.value <= self) continue;
      if (combine(run, it.uid, into.uid).ok) {
        done = true;
        break;
      }
    }
    if (!done) return;
  }
}

/** The fewest locked cells whose unlocking makes room for `def` (empty = it already fits), or null. */
function botRoomPlan(run: RunState, def: ItemDef): [number, number][] | null {
  const occ = occupancy(run.items);
  let best: [number, number][] | null = null;
  for (const rot of orientations(def.id)) {
    const [w, h] = itemDims(def.id, rot);
    for (let y = 0; y + h <= GRID_H; y++) {
      for (let x = 0; x + w <= GRID_W; x++) {
        const need: [number, number][] = [];
        let free = true;
        let open = false;
        for (const [dx, dy] of shapeCells(def.id, rot)) {
          const cell = cellIndex(x + dx, y + dy);
          if (occ.has(cell)) {
            free = false;
            break;
          }
          if (run.cells[cell]) open = true;
          else need.push([x + dx, y + dy]);
        }
        if (!free) continue;
        // A footprint with no unlocked cell of its own must at least border unlocked ground.
        if (!open && !need.some(([cx, cy]) => canUnlockCell(run, cx, cy))) continue;
        if (!best || need.length < best.length) best = need;
      }
    }
  }
  return best;
}

/** Gold needed to unlock `n` more cells at the rising cell price. */
function planCost(run: RunState, n: number): number {
  const discount = runMods(run).cellDiscount;
  let total = 0;
  for (let i = 0; i < n; i++) total += Math.max(1, ECON.cellBase + Math.floor((run.cellsBought + i) / ECON.cellStep) - discount);
  return total;
}

/** How many of `n` planned cells the bot can unlock now while keeping `reserve` gold. */
function affordableCells(run: RunState, n: number, reserve: number): number {
  let k = 0;
  while (k < n && planCost(run, k + 1) <= run.gold - reserve) k++;
  return k;
}

function botUnlock(run: RunState, plan: [number, number][]): void {
  const todo = [...plan];
  for (let guard = 0; guard < 40 && todo.length; guard++) {
    const i = todo.findIndex(([x, y]) => canUnlockCell(run, x, y));
    if (i < 0 || !buyCell(run, todo[i][0], todo[i][1])) return;
    todo.splice(i, 1);
  }
}

function botBuyAnyCell(run: RunState, rng: Rng): boolean {
  const options: [number, number][] = [];
  for (let y = 0; y < GRID_H; y++) for (let x = 0; x < GRID_W; x++) if (canUnlockCell(run, x, y)) options.push([x, y]);
  if (!options.length) return false;
  // Prefer cells that keep the backpack compact (more unlocked neighbours).
  const score = ([x, y]: [number, number]) =>
    [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]].filter(
      ([a, b]) => a >= 0 && b >= 0 && a < GRID_W && b < GRID_H && run.cells[cellIndex(a, b)],
    ).length + rng.next() * 0.5;
  options.sort((a, b) => score(b) - score(a));
  return buyCell(run, options[0][0], options[0][1]);
}

function botSwap(run: RunState, style: BotStyle, def: ItemDef, counts: Record<string, number>, profile: BuildProfile): boolean {
  const mine = run.items
    .map((it) => ({ it, v: itemValue(ITEM_BY_ID[it.id], run, style, counts, profile) }))
    .sort((a, b) => a.v - b.v);
  const incoming = itemValue(def, run, style, counts, profile);
  const worst = mine[0];
  if (!worst || worst.v * 1.5 > incoming) return false;
  const saved = { ...worst.it };
  sell(run, worst.it.uid);
  if (findSpot(run, def.id)) return true;
  // Did not help; undo.
  run.gold -= sellValue(saved.id);
  run.items.push(saved);
  return false;
}

export function randomBotStyle(heroId: HeroId, rng: Rng): BotStyle {
  const hero = HERO_BY_ID[heroId];
  const all = SETS.map((s) => s.id);
  const focus = new Set<string>();
  if (hero.affinity.length && rng.chance(75)) focus.add(rng.pick(hero.affinity));
  while (focus.size < 2) focus.add(rng.pick(all));
  return { focus: [...focus], greed: 0.4 + rng.next() * 0.5 };
}

const BOT_NAMES = [
  'Soot', 'Old Wick', 'Marrow', 'Gutter', 'Tallowfinger', 'Moth-Eaten', 'Bellwether', 'Cindermaw', 'Quill', 'Ashby',
  'Lampblack', 'Hollis', 'Verdigris', 'Thimble', 'Snuff', 'Candlewick', 'Briar', 'Dimsy', 'Pale Odo', 'Wren',
];

/**
 * A plausible opponent build for an arena round, grown by playing a bot through the shop phases
 * of rounds 1..round (it is assumed to win about `skill` of its fights for income purposes).
 */
export function botGhost(round: number, seed: number, skill = 0.6): GhostSnapshot {
  const rng = new Rng(seed);
  const heroes = Object.keys(HERO_BY_ID) as HeroId[];
  const heroId = rng.pick(heroes);
  const run = newRun('arena', heroId, rng.pick(BOT_NAMES), rng.int(0x7fffffff));
  const style = randomBotStyle(heroId, rng);
  let wins = 0;
  for (let r = 1; r <= round; r++) {
    run.round = r;
    if (r > 1) {
      const won = rng.next() < skill;
      if (won) wins++;
      run.gold += fightGold(run, won);
      if (isBossRound(r - 1)) {
        const choices = rollBoonChoices({ ...run, round: r - 1 }, rng);
        if (choices.length) {
          run.boons.push(rng.pick(choices));
          applyLifeMods(run, BOON_BY_ID[run.boons[run.boons.length - 1]]?.run, 1);
        }
      }
      run.rerolls = 0;
      rollShop(run);
    }
    botShop(run, rng, style);
  }
  const ghost = snapshot(run);
  ghost.wins = wins;
  return ghost;
}

export function setColor(setId: string): string {
  return SET_BY_ID[setId]?.color ?? '#8a8172';
}
