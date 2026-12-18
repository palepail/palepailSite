/**
 * Emberwick balance report: plays thousands of whole Descent runs with shop bots and a mirror
 * "arena" tournament of bot ghosts, then prints the numbers the balance targets are written in.
 *
 *   npx esbuild tools/emberwick/balance.ts --bundle --platform=node --format=esm \
 *     --outfile="$TEMP/emberwick-balance.mjs" && node "$TEMP/emberwick-balance.mjs" [args]
 *
 * Args:
 *   --scale=N     multiply every sample count (default 1; 0.25 for a quick look)
 *   --brief       only the curve, archetype, hero, set and arena tables
 *   --endless     let runs continue to round 30 (adds an endless section)
 *   --no-arena    skip the ghost tournament
 *   --seed=N      base seed (default 1)
 *   --combo=N     how much the shop bots play for mechanic synergy (default 1; 0 = set-only bots)
 *   --S.key=N     override a SCALING knob for this run (e.g. --S.hpGrowth=1.2), --B.key=N for
 *                 SCALING.boss, --E.key=N for ECON, --C.key=N for BOT_COMBO: for exploring before editing the source
 */
import { Battle } from '../../src/app/projects/emberwick/core/battle';
import {
  BOONS,
  ENEMIES,
  HEROES,
  ITEMS,
  ITEM_BY_ID,
  SCALING,
  SETS,
  buildEncounter,
} from '../../src/app/projects/emberwick/core/content/index';
import {
  BotStyle,
  BOT_COMBO,
  ECON,
  botShop,
  buildGhostUnit,
  buildPlayerUnit,
  buy,
  buyCell,
  canUnlockCell,
  cellCost,
  chooseBoon,
  fightGold,
  findSpot,
  finishFight,
  isBossRound,
  newRun,
  randomBotStyle,
  rollBoonChoices,
  rollShop,
  setCounts,
  snapshot,
  unlockedCount,
} from '../../src/app/projects/emberwick/core/run';
import {
  BATTLE,
  BattleEvent,
  GRID_H,
  GRID_W,
  GhostSnapshot,
  HeroId,
  Rng,
  RunState,
  UnitBuild,
} from '../../src/app/projects/emberwick/core/types';

declare const process: { argv: string[]; hrtime: { bigint(): bigint } };

// ---------------------------------------------------------------------------------------------
// args / helpers
// ---------------------------------------------------------------------------------------------

const ARGS = process.argv.slice(2);
const flag = (name: string) => ARGS.includes(`--${name}`);
const opt = (name: string, d: number) => {
  const a = ARGS.find((x) => x.startsWith(`--${name}=`));
  return a ? Number(a.split('=')[1]) : d;
};
const SCALE = opt('scale', 1);
const BRIEF = flag('brief');
const ENDLESS = flag('endless');
const BASE_SEED = opt('seed', 1);
const COMBO = opt('combo', 1);
for (const a of ARGS) {
  const m = /^--([SBEC])\.(\w+)=(.+)$/.exec(a);
  if (!m) continue;
  const target = (m[1] === 'S' ? SCALING : m[1] === 'B' ? SCALING.boss : m[1] === 'C' ? BOT_COMBO : ECON) as unknown as Record<string, number>;
  target[m[2]] = Number(m[3]);
}
const MAX_ROUND = ENDLESS ? 30 : ECON.descentRounds;

function mix(a: number, b: number, c = 0): number {
  let h = (a ^ 0x9e3779b9) >>> 0;
  h = Math.imul(h ^ (b + 0x7f4a7c15), 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h ^ (c + 0x165667b1), 0xc2b2ae35) >>> 0;
  h ^= h >>> 16;
  return h >>> 0 || 1;
}

const pad = (s: string | number, n: number) => {
  const t = String(s);
  return t.length >= n ? t : t + ' '.repeat(n - t.length);
};
const lpad = (s: string | number, n: number) => {
  const t = String(s);
  return t.length >= n ? t : ' '.repeat(n - t.length) + t;
};
const pct = (x: number, d = 0) => (Number.isFinite(x) ? (x * 100).toFixed(d) + '%' : '  -');
const f1 = (x: number) => (Number.isFinite(x) ? x.toFixed(1) : '-');
const mean = (a: number[]) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : NaN);
function quantile(a: number[], q: number): number {
  if (!a.length) return NaN;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
}

const ENEMY_ID_BY_NAME: Record<string, string> = {};
for (const e of ENEMIES) ENEMY_ID_BY_NAME[e.name] = e.id;

// ---------------------------------------------------------------------------------------------
// one fight
// ---------------------------------------------------------------------------------------------

interface FightResult {
  won: boolean;
  time: number;
  hpPct: number;
  fatigue: boolean;
  timeout: boolean;
  bonusGold: number;
  dmg: Record<string, number>;
  heal: Record<string, number>;
}

/** kind -> damage, [0] dealt by side 0, [1] dealt to side 0. */
const KIND_DMG: [Record<string, number>, Record<string, number>] = [{}, {}];

function fight(a: UnitBuild, b: UnitBuild[], seed: number, rec: boolean): FightResult {
  const battle = new Battle([a], b, seed, { quiet: !rec });
  while (!battle.done) {
    const evs: BattleEvent[] = battle.step();
    if (rec) {
      for (const ev of evs) {
        if (ev.e !== 'damage') continue;
        const bucket = KIND_DMG[ev.uid >= 10 ? 0 : 1];
        bucket[ev.kind] = (bucket[ev.kind] ?? 0) + ev.amount + ev.absorbed;
      }
    }
  }
  const p = battle.units[0];
  const r = battle.result();
  return {
    won: battle.winner === 0,
    time: battle.time,
    hpPct: p.hp / p.stats.maxHp,
    fatigue: battle.fatigueLevel > 0,
    timeout: battle.time >= BATTLE.maxTime - 1e-6,
    bonusGold: r.bonusGold,
    dmg: r.damageBySource,
    heal: r.healingBySource,
  };
}

// ---------------------------------------------------------------------------------------------
// bots
// ---------------------------------------------------------------------------------------------

type Archetype = 'focused' | 'affinity' | 'goodstuff' | 'random';

/** The floor: buys whatever, wherever, and unlocks cells at random. */
function randomShop(run: RunState, rng: Rng): void {
  for (let guard = 0; guard < 30; guard++) {
    const offers = run.shop.filter((o) => !o.sold && o.price <= run.gold);
    const roll = rng.next();
    if (offers.length && roll < 0.7) {
      const o = rng.pick(offers);
      if (findSpot(run, o.id)) buy(run, o.key);
      else if (run.gold >= cellCost(run)) randomCell(run, rng);
      else o.sold = true;
    } else if (roll < 0.85 && run.gold >= cellCost(run) && unlockedCount(run) < GRID_W * GRID_H) {
      randomCell(run, rng);
    } else if (!offers.length) break;
  }
}

/** Ignores sets entirely: always the rarest thing it can afford, room bought as needed. */
const RARITY_RANK: Record<string, number> = { common: 0, uncommon: 1, rare: 2, legendary: 3 };
function goodstuffShop(run: RunState, rng: Rng): void {
  const skip = new Set<number>();
  for (let guard = 0; guard < 40; guard++) {
    const offers = run.shop.filter((o) => !o.sold && !skip.has(o.key) && o.price <= run.gold);
    if (!offers.length) break;
    offers.sort((a, b) => RARITY_RANK[ITEM_BY_ID[b.id].rarity] - RARITY_RANK[ITEM_BY_ID[a.id].rarity] || b.price - a.price);
    const o = offers[0];
    for (let i = 0; i < 8 && !findSpot(run, o.id) && run.gold >= cellCost(run) + o.price; i++) randomCell(run, rng);
    if (findSpot(run, o.id)) buy(run, o.key);
    else skip.add(o.key);
  }
  while (run.gold >= cellCost(run) + 3 && unlockedCount(run) < GRID_W * GRID_H && rng.next() < 0.6) randomCell(run, rng);
}

function randomCell(run: RunState, rng: Rng): void {
  const options: [number, number][] = [];
  for (let y = 0; y < GRID_H; y++) for (let x = 0; x < GRID_W; x++) if (canUnlockCell(run, x, y)) options.push([x, y]);
  if (!options.length) return;
  const [x, y] = rng.pick(options);
  buyCell(run, x, y);
}

// ---------------------------------------------------------------------------------------------
// stats containers
// ---------------------------------------------------------------------------------------------

class RoundAgg {
  n = 0; // first attempts
  w = 0;
  all = 0; // all attempts
  fatigue = 0;
  timeout = 0;
  times: number[] = [];
  hpWin: number[] = [];
  cells = 0;
  items = 0;
  leftover = 0;
  shops = 0;
  lossesHere = 0;
}

class Held {
  // per round: fights (first attempt) with this thing present, and wins.
  n: number[] = [];
  w: number[] = [];
  dmg = 0;
  heal = 0;
  fights = 0;
  add(round: number, won: boolean) {
    this.n[round] = (this.n[round] ?? 0) + 1;
    if (won) this.w[round] = (this.w[round] ?? 0) + 1;
  }
}

class Group {
  runs = 0;
  clears = 0;
  depth: number[] = []; // rounds cleared (wins)
  deathRound: number[] = []; // round the run died in (21 = cleared)
  rounds: RoundAgg[] = [];
  round(r: number): RoundAgg {
    return (this.rounds[r] ??= new RoundAgg());
  }
}

const groups = new Map<string, Group>();
const group = (k: string) => {
  let g = groups.get(k);
  if (!g) groups.set(k, (g = new Group()));
  return g;
};

// "held" stats are collected over the competent bots only (focused + affinity).
const heldItem = new Map<string, Held>();
const LEGENDARIES = ITEMS.filter((d) => d.rarity === 'legendary');
const heldBoon = new Map<string, Held>();
const heldTier = new Map<string, Held>();
const heldEnemy = new Map<string, Held>();
const heldSetEnemy = new Map<string, Held>();
const totalPlayerDmg = { v: 0 };
const playerDmgWhenHeld = new Map<string, number>();
const held = (m: Map<string, Held>, k: string) => {
  let h = m.get(k);
  if (!h) m.set(k, (h = new Held()));
  return h;
};
const itemPicks = new Map<string, number>(); // runs that ever held the item
let competentRuns = 0;

// ---------------------------------------------------------------------------------------------
// one run
// ---------------------------------------------------------------------------------------------

function playRun(heroId: HeroId, arch: Archetype, focus: string[], seed: number, keys: string[], recDamage: boolean): void {
  const rng = new Rng(mix(seed, 77));
  const run = newRun('descent', heroId, 'bot', seed);
  const style: BotStyle = { focus, greed: 0.5 + rng.next() * 0.3, combo: COMBO };
  const competent = arch === 'focused' || arch === 'affinity';
  const gs = keys.map(group);
  const everHeld = new Set<string>();
  let attempt = 0;
  let lastRound = 0;

  while (!run.over && run.round <= MAX_ROUND) {
    const round = run.round;
    const first = round !== lastRound;
    attempt = first ? 0 : attempt + 1;
    lastRound = round;

    if (arch === 'random') randomShop(run, rng);
    else if (arch === 'goodstuff') goodstuffShop(run, rng);
    else botShop(run, rng, style);

    const player = buildPlayerUnit(run);
    const foes = buildEncounter(round, new Rng(mix(seed, round, attempt)));
    const res = fight(player, foes, mix(seed, round * 31 + attempt, 5), recDamage);

    for (const g of gs) {
      const ra = g.round(round);
      ra.all++;
      ra.times.push(res.time);
      if (res.fatigue) ra.fatigue++;
      if (res.timeout) ra.timeout++;
      if (!res.won) ra.lossesHere++;
      if (first) {
        ra.n++;
        if (res.won) ra.w++;
        ra.cells += unlockedCount(run);
        ra.items += run.items.length;
        ra.leftover += run.gold;
        ra.shops++;
      }
      if (res.won) ra.hpWin.push(res.hpPct);
    }

    if (competent && round <= ECON.descentRounds) {
      const ids = new Set(run.items.map((i) => i.id));
      for (const id of ids) everHeld.add(id);
      // damage attribution
      const byKey: Record<string, string> = {};
      for (const s of player.sources) byKey[`0:${s.key}`] = s.type === 'item' ? s.id : `${s.type}:${s.id}`;
      let total = 0;
      const perId: Record<string, number> = {};
      for (const k of Object.keys(res.dmg)) {
        if (!k.startsWith('0:')) continue;
        total += res.dmg[k];
        const id = byKey[k] ?? k.slice(2);
        perId[id] = (perId[id] ?? 0) + res.dmg[k];
      }
      const perHeal: Record<string, number> = {};
      for (const k of Object.keys(res.heal)) {
        if (!k.startsWith('0:')) continue;
        const id = byKey[k] ?? k.slice(2);
        perHeal[id] = (perHeal[id] ?? 0) + res.heal[k];
      }
      totalPlayerDmg.v += total;
      for (const id of ids) {
        const h = held(heldItem, id);
        h.fights++;
        h.dmg += perId[id] ?? 0;
        h.heal += perHeal[id] ?? 0;
        playerDmgWhenHeld.set(id, (playerDmgWhenHeld.get(id) ?? 0) + total);
        if (first) h.add(round, res.won);
        // Legendaries are payoffs: compare builds focused on their set with builds that are not.
        const def = ITEM_BY_ID[id];
        if (first && def?.rarity === 'legendary') {
          held(heldItem, `${def.sets.some((s) => focus.includes(s)) ? 'fit' : 'off'}:${id}`).add(round, res.won);
        }
      }
      // …and builds focused on a legendary's set that do not hold it, as its fair baseline.
      if (first && round >= 5) {
        for (const def of LEGENDARIES) {
          if (!ids.has(def.id) && def.sets.some((s) => focus.includes(s))) held(heldItem, `fitno:${def.id}`).add(round, res.won);
        }
      }
      for (const k of Object.keys(perId)) {
        if (ITEM_BY_ID[k]) continue;
        const h = held(heldItem, `~${k}`);
        h.fights++;
        h.dmg += perId[k];
        playerDmgWhenHeld.set(`~${k}`, (playerDmgWhenHeld.get(`~${k}`) ?? 0) + total);
      }
      if (first) {
        for (const b of run.boons) held(heldBoon, b).add(round, res.won);
        const counts = setCounts(run.items.map((i) => i.id));
        for (const set of SETS) {
          const n = counts[set.id] ?? 0;
          const tier = n >= 6 ? 6 : n >= 4 ? 4 : n >= 2 ? 2 : 0;
          if (tier) held(heldTier, `${set.id}:${tier}`).add(round, res.won);
        }
        const foeIds = new Set(foes.map((f) => ENEMY_ID_BY_NAME[f.name] ?? f.name));
        for (const e of foeIds) {
          held(heldEnemy, e).add(round, res.won);
          if (arch === 'focused') for (const s of focus) held(heldSetEnemy, `${s}|${e}`).add(round, res.won);
        }
      }
    }

    finishFight(run, res.won, res.bonusGold);
    if (run.boonChoices.length) chooseBoon(run, rng.pick(run.boonChoices));
    if (!ENDLESS && run.victory) break;
  }

  if (competent) {
    competentRuns++;
    for (const id of everHeld) itemPicks.set(id, (itemPicks.get(id) ?? 0) + 1);
  }
  const cleared = run.wins >= ECON.descentRounds;
  for (const g of gs) {
    g.runs++;
    if (cleared) g.clears++;
    g.depth.push(run.wins);
    g.deathRound.push(run.over && !cleared ? run.round : run.over ? run.round : ECON.descentRounds + 1);
  }
}

// ---------------------------------------------------------------------------------------------
// drive
// ---------------------------------------------------------------------------------------------

const t0 = process.hrtime.bigint();
const SET_IDS = SETS.map((s) => s.id);
const HERO_IDS = HEROES.map((h) => h.id);
const N = (n: number) => Math.max(1, Math.round(n * SCALE));
let runCounter = 0;
const nextSeed = () => mix(BASE_SEED, ++runCounter, 99);

// focused: every hero × (8 singles + 28 pairs)
const FOCI: string[][] = [];
for (const s of SET_IDS) FOCI.push([s]);
for (let i = 0; i < SET_IDS.length; i++) for (let j = i + 1; j < SET_IDS.length; j++) FOCI.push([SET_IDS[i], SET_IDS[j]]);

for (const hero of HERO_IDS) {
  for (const focus of FOCI) {
    const reps = N(focus.length === 1 ? 24 : 8);
    for (let k = 0; k < reps; k++) {
      const keys = ['arch:focused', `focusHero:${hero}`, ...focus.map((s) => `set:${s}`), `focus:${focus.join('+')}`];
      if (focus.length === 1) keys.push(`single:${focus[0]}`);
      playRun(hero, 'focused', focus, nextSeed(), keys, runCounter % 6 === 0);
    }
  }
}
for (const hero of HEROES) {
  for (let k = 0; k < N(400); k++) playRun(hero.id, 'affinity', hero.affinity, nextSeed(), ['arch:affinity', `hero:${hero.id}`], false);
  for (let k = 0; k < N(110); k++) playRun(hero.id, 'goodstuff', [], nextSeed(), ['arch:goodstuff', `gsHero:${hero.id}`], false);
  for (let k = 0; k < N(80); k++) playRun(hero.id, 'random', [], nextSeed(), ['arch:random'], false);
}
const tRuns = Number(process.hrtime.bigint() - t0) / 1e9;

// ---------------------------------------------------------------------------------------------
// report
// ---------------------------------------------------------------------------------------------

function line(g: Group, label: string): string {
  return `${pad(label, 22)} runs ${lpad(g.runs, 5)}  clear ${lpad(pct(g.clears / g.runs, 1), 6)}  depth mean ${lpad(f1(mean(g.depth)), 5)}  median death round ${lpad(quantile(g.deathRound, 0.5), 3)}  (p25 ${quantile(g.deathRound, 0.25)}, p75 ${quantile(g.deathRound, 0.75)})`;
}

function curve(key: string, title: string): void {
  const g = groups.get(key);
  if (!g) return;
  console.log(`\n== ${title} ==`);
  console.log(' rd   n     win1   tMed  tP90  fatig  75s  hp%win  cells items gold  lossesHere/run');
  for (let r = 1; r <= MAX_ROUND; r++) {
    const ra = g.rounds[r];
    if (!ra || !ra.n) continue;
    console.log(
      `${isBossRound(r) ? '*' : ' '}${lpad(r, 2)} ${lpad(ra.n, 5)}  ${lpad(pct(ra.w / ra.n), 5)}  ${lpad(f1(quantile(ra.times, 0.5)), 5)} ${lpad(f1(quantile(ra.times, 0.9)), 5)}  ${lpad(pct(ra.fatigue / ra.all), 4)} ${lpad(pct(ra.timeout / ra.all, 1), 5)}  ${lpad(pct(mean(ra.hpWin)), 5)}  ${lpad(f1(ra.cells / ra.shops), 5)} ${lpad(f1(ra.items / ra.shops), 5)} ${lpad(f1(ra.leftover / ra.shops), 4)}  ${lpad((ra.lossesHere / g.runs).toFixed(2), 5)}`,
    );
  }
}

/** Round-controlled win-rate delta of "held" vs the baseline curve of the competent bots. */
function baselineCurve(): number[] {
  const out: number[] = [];
  for (let r = 1; r <= ECON.descentRounds; r++) {
    let n = 0;
    let w = 0;
    for (const k of ['arch:focused', 'arch:affinity']) {
      const ra = groups.get(k)?.rounds[r];
      if (ra) {
        n += ra.n;
        w += ra.w;
      }
    }
    out[r] = n ? w / n : NaN;
  }
  return out;
}
function delta(h: Held, base: number[]): { n: number; d: number; wr: number } {
  let n = 0;
  let excess = 0;
  let w = 0;
  for (let r = 1; r <= ECON.descentRounds; r++) {
    const nr = h.n[r] ?? 0;
    if (!nr) continue;
    n += nr;
    w += h.w[r] ?? 0;
    excess += (h.w[r] ?? 0) - nr * base[r];
  }
  return { n, d: n ? excess / n : NaN, wr: n ? w / n : NaN };
}

console.log(`Emberwick balance report — ${runCounter} runs in ${tRuns.toFixed(1)}s (scale ${SCALE}${ENDLESS ? ', endless to 30' : ''})`);

console.log('\n== Archetypes ==');
for (const a of ['focused', 'affinity', 'goodstuff', 'random']) {
  const g = groups.get(`arch:${a}`);
  if (g) console.log(line(g, a));
}

curve('arch:focused', 'Focused bot: per-round (first-attempt win rate; * = boss)');
if (!BRIEF) {
  curve('arch:affinity', 'Affinity bot: per-round');
  curve('arch:goodstuff', 'Goodstuff bot: per-round');
  curve('arch:random', 'Random bot: per-round');
}

console.log('\n== Heroes (affinity-focused) ==');
for (const h of HERO_IDS) console.log(line(group(`hero:${h}`), h));
console.log('\n== Heroes (across all focus configs) ==');
for (const h of HERO_IDS) console.log(line(group(`focusHero:${h}`), h));
if (!BRIEF) {
  console.log('\n== Heroes (goodstuff) ==');
  for (const h of HERO_IDS) console.log(line(group(`gsHero:${h}`), h));
}

console.log('\n== Set focus (all runs whose focus includes the set) ==');
{
  const clears = SET_IDS.map((s) => group(`set:${s}`).clears / group(`set:${s}`).runs);
  const med = quantile(clears, 0.5);
  for (const s of SET_IDS) {
    const g = group(`set:${s}`);
    console.log(`${line(g, s)}  x${(g.clears / g.runs / (med || 1e-9)).toFixed(2)} of median`);
  }
  console.log('-- single-set focus --');
  for (const s of SET_IDS) console.log(line(group(`single:${s}`), s));
}

console.log('\n== First-attempt win rate by round band (b5/b10/b15/b20 = bosses) ==');
{
  const bands: [string, number[]][] = [['1-4', [1, 2, 3, 4]], ['b5', [5]], ['6-9', [6, 7, 8, 9]], ['b10', [10]], ['11-14', [11, 12, 13, 14]], ['b15', [15]], ['16-19', [16, 17, 18, 19]], ['b20', [20]]];
  const row = (label: string, g: Group) =>
    console.log(
      pad(label, 14) +
        bands
          .map(([, rs]) => {
            let n = 0;
            let w = 0;
            for (const r of rs) {
              n += g.rounds[r]?.n ?? 0;
              w += g.rounds[r]?.w ?? 0;
            }
            return lpad(n >= 8 ? pct(w / n) : '.', 7);
          })
          .join(''),
    );
  console.log(pad('', 14) + bands.map(([l]) => lpad(l, 7)).join(''));
  for (const a of ['focused', 'affinity', 'goodstuff', 'random']) row(a, group(`arch:${a}`));
  for (const h of HERO_IDS) row(`hero:${h}`, group(`hero:${h}`));
  for (const s of SET_IDS) row(`set:${s}`, group(`set:${s}`));
}

const base = baselineCurve();

if (!BRIEF) {
  console.log('\n== Focus pairs (clear%, mean depth) ==');
  const rows = FOCI.filter((f) => f.length === 2).map((f) => {
    const g = group(`focus:${f.join('+')}`);
    return { k: f.join('+'), c: g.clears / g.runs, d: mean(g.depth), n: g.runs };
  });
  rows.sort((a, b) => b.d - a.d);
  console.log(rows.map((r) => `${pad(r.k, 18)} ${lpad(pct(r.c), 4)} ${lpad(f1(r.d), 5)}`).join('\n'));

  console.log('\n== Set tiers: round-controlled win-rate delta when active (competent bots) ==');
  for (const s of SET_IDS) {
    const parts = [2, 4, 6].map((t) => {
      const h = heldTier.get(`${s}:${t}`);
      if (!h) return `${t}: -`;
      const d = delta(h, base);
      return `${t}pc ${d.d >= 0 ? '+' : ''}${(d.d * 100).toFixed(1)} (n${d.n})`;
    });
    console.log(`${pad(s, 10)} ${parts.join('   ')}`);
  }
  console.log('-- share of competent runs alive at round R holding a 4pc / 6pc of any set --');
  {
    const g1 = groups.get('arch:focused');
    const g2 = groups.get('arch:affinity');
    for (const r of [6, 8, 10, 14, 18]) {
      const alive = (g1?.rounds[r]?.n ?? 0) + (g2?.rounds[r]?.n ?? 0);
      let n4 = 0;
      let n6 = 0;
      for (const s of SET_IDS) {
        n4 += (heldTier.get(`${s}:4`)?.n[r] ?? 0) + (heldTier.get(`${s}:6`)?.n[r] ?? 0);
        n6 += heldTier.get(`${s}:6`)?.n[r] ?? 0;
      }
      console.log(`round ${lpad(r, 2)}: 4pc+ ${pct(n4 / alive)}  6pc ${pct(n6 / alive)}  (sets per run, can exceed 100%)`);
    }
  }

  console.log('\n== Items: pick rate, round-controlled win delta, damage share when held (competent bots) ==');
  console.log(pad('item', 22) + pad('rar', 5) + 'cost cells  pick%   n     delta   dmg%  heal/fight');
  const rows2 = ITEMS.map((def) => {
    const h = heldItem.get(def.id);
    const d = h ? delta(h, base) : { n: 0, d: NaN, wr: NaN };
    const share = h ? h.dmg / (playerDmgWhenHeld.get(def.id) || 1) : NaN;
    return { def, d, share, heal: h ? h.heal / Math.max(1, h.fights) : NaN, pick: (itemPicks.get(def.id) ?? 0) / competentRuns };
  });
  rows2.sort((a, b) => (b.d.d || -9) - (a.d.d || -9));
  for (const r of rows2) {
    const fl = r.d.n < 150 ? ' (low n)' : r.d.d > 0.1 ? '  <<< STRONG' : r.d.d < -0.08 ? '  <<< WEAK' : '';
    console.log(
      `${pad(r.def.id, 22)}${pad(r.def.rarity.slice(0, 4), 5)}${lpad(r.def.cost, 3)} ${lpad(r.def.size[0] * r.def.size[1], 4)}  ${lpad(pct(r.pick), 5)} ${lpad(r.d.n, 6)}  ${lpad((r.d.d >= 0 ? '+' : '') + (r.d.d * 100).toFixed(1), 6)}  ${lpad(pct(r.share), 5)}  ${lpad(f1(r.heal), 5)}${fl}`,
    );
  }
  console.log('\n== Legendaries: win delta of holding it, in builds focused on its set (vs the same builds without it) ==');
  for (const def of LEGENDARIES) {
    const get = (k: string) => {
      const h = heldItem.get(`${k}:${def.id}`);
      return h ? delta(h, base) : { n: 0, d: NaN };
    };
    const fit = get('fit');
    const no = get('fitno');
    const off = get('off');
    const fmt = (d: number, n: number) => `${lpad((d >= 0 ? '+' : '') + (d * 100).toFixed(1), 6)} (n${n})`;
    console.log(`${pad(def.id, 22)} in-build ${fmt(fit.d - no.d, fit.n)}   bought off-build ${off.n ? fmt(off.d - no.d, off.n) : '   never'}`);
  }
  console.log('-- non-item damage sources (share of player damage in fights where they dealt any) --');
  const others = [...heldItem.entries()].filter(([k]) => k.startsWith('~')).map(([k, h]) => ({ k: k.slice(1), share: h.dmg / (playerDmgWhenHeld.get(k) || 1), tot: h.dmg / totalPlayerDmg.v }));
  others.sort((a, b) => b.tot - a.tot);
  for (const o of others.slice(0, 30)) console.log(`${pad(o.k, 26)} ${lpad(pct(o.share), 5)} when present   ${lpad(pct(o.tot, 1), 6)} of all player damage`);

  console.log('\n== Boons: round-controlled win delta when held ==');
  const rows3 = BOONS.map((b) => ({ b, d: heldBoon.get(b.id) ? delta(heldBoon.get(b.id) as Held, base) : { n: 0, d: NaN, wr: NaN } }));
  rows3.sort((a, b) => (b.d.d || -9) - (a.d.d || -9));
  for (const r of rows3) console.log(`${pad(r.b.id, 18)} tier ${r.b.tier}  n ${lpad(r.d.n, 6)}  ${lpad((r.d.d >= 0 ? '+' : '') + (r.d.d * 100).toFixed(1), 6)}`);

  console.log('\n== Enemies: round-controlled win delta when present (negative = harder than its round) ==');
  const rows4 = ENEMIES.map((e) => ({ e, d: heldEnemy.get(e.id) ? delta(heldEnemy.get(e.id) as Held, base) : { n: 0, d: NaN, wr: NaN } }));
  rows4.sort((a, b) => (a.d.d || 9) - (b.d.d || 9));
  for (const r of rows4) console.log(`${pad(r.e.id, 18)} n ${lpad(r.d.n, 6)}  win ${lpad(pct(r.d.wr), 4)}  delta ${lpad((r.d.d >= 0 ? '+' : '') + (r.d.d * 100).toFixed(1), 6)}`);

  console.log('\n== Set focus × enemy: win delta vs that set\'s own average (hard counters <= -15) ==');
  {
    const setAvg: Record<string, number> = {};
    for (const s of SET_IDS) {
      let n = 0;
      let ex = 0;
      for (const e of ENEMIES) {
        const h = heldSetEnemy.get(`${s}|${e.id}`);
        if (!h) continue;
        const d = delta(h, base);
        n += d.n;
        ex += d.d * d.n;
      }
      setAvg[s] = n ? ex / n : 0;
    }
    console.log(pad('', 18) + SET_IDS.map((s) => lpad(s.slice(0, 7), 8)).join(''));
    for (const e of ENEMIES) {
      const cells = SET_IDS.map((s) => {
        const h = heldSetEnemy.get(`${s}|${e.id}`);
        if (!h) return lpad('-', 8);
        const d = delta(h, base);
        if (d.n < 40) return lpad('.', 8);
        const v = (d.d - setAvg[s]) * 100;
        return lpad((v >= 0 ? '+' : '') + v.toFixed(0) + (v <= -15 ? '!' : ''), 8);
      });
      console.log(pad(e.id, 18) + cells.join(''));
    }
  }

  console.log('\n== Damage by kind (sampled focused runs) ==');
  for (const side of [0, 1] as const) {
    const b = KIND_DMG[side];
    const tot = Object.values(b).reduce((s, v) => s + v, 0) || 1;
    const parts = Object.entries(b).sort((x, y) => y[1] - x[1]).map(([k, v]) => `${k} ${pct(v / tot)}`);
    console.log(`${side === 0 ? 'player deals: ' : 'player takes: '}${parts.join(', ')}`);
  }
}

if (ENDLESS) {
  console.log('\n== Endless (rounds 21-30, focused) ==');
  const g = group('arch:focused');
  for (let r = 21; r <= 30; r++) {
    const ra = g.rounds[r];
    if (ra?.n) console.log(`round ${r}: n ${ra.n}  win1 ${pct(ra.w / ra.n)}  tMed ${f1(quantile(ra.times, 0.5))}  fatigue ${pct(ra.fatigue / ra.all)}`);
  }
}

// ---------------------------------------------------------------------------------------------
// arena mirror tournament
// ---------------------------------------------------------------------------------------------

function growGhost(heroId: HeroId, style: BotStyle, round: number, seed: number, skill = 0.6): GhostSnapshot {
  // Mirrors run.ts botGhost, but with a chosen hero and a known style.
  const rng = new Rng(seed);
  const run = newRun('arena', heroId, 'bot', rng.int(0x7fffffff));
  for (let r = 1; r <= round; r++) {
    run.round = r;
    if (r > 1) {
      const won = rng.next() < skill;
      run.gold += fightGold(run, won);
      if (isBossRound(r - 1)) {
        const choices = rollBoonChoices({ ...run, round: r - 1 }, rng);
        if (choices.length) run.boons.push(rng.pick(choices));
      }
      run.rerolls = 0;
      rollShop(run);
    }
    botShop(run, rng, style);
  }
  return snapshot(run);
}

if (!flag('no-arena')) {
  const t1 = process.hrtime.bigint();
  console.log('\n== Arena mirror (bot ghosts, round-robin sample): win rate by hero ==');
  console.log(pad('round', 7) + HERO_IDS.map((h) => lpad(h.slice(0, 9), 10)).join('') + '   tMed  fatigue');
  const setRows: string[] = [];
  for (const round of [3, 6, 10, 15]) {
    const ghosts: { hero: HeroId; focus: string[]; unit: UnitBuild }[] = [];
    const rng = new Rng(mix(BASE_SEED, round, 4242));
    for (const hero of HERO_IDS) {
      for (let k = 0; k < Math.max(40, N(80)); k++) {
        const style = { ...randomBotStyle(hero, rng), combo: COMBO };
        const g = growGhost(hero, style, round, rng.int(0x7fffffff) + 1);
        ghosts.push({ hero, focus: style.focus, unit: buildGhostUnit(g) });
      }
    }
    const hw: Record<string, [number, number]> = {};
    const sw: Record<string, [number, number]> = {};
    const times: number[] = [];
    let fat = 0;
    let fights = 0;
    for (let i = 0; i < ghosts.length; i++) {
      for (let k = 0; k < 24; k++) {
        const j = rng.int(ghosts.length);
        if (j === i || ghosts[j].hero === ghosts[i].hero) continue;
        const a = ghosts[i];
        const b = ghosts[j];
        const res = fight(a.unit, [b.unit], rng.int(0x7fffffff) + 1, false);
        fights++;
        times.push(res.time);
        if (res.fatigue) fat++;
        const tally = (x: typeof a, won: boolean) => {
          (hw[x.hero] ??= [0, 0])[1]++;
          if (won) hw[x.hero][0]++;
          for (const s of x.focus) {
            (sw[s] ??= [0, 0])[1]++;
            if (won) sw[s][0]++;
          }
        };
        tally(a, res.won);
        tally(b, !res.won);
      }
    }
    console.log(
      pad(`r${round}`, 7) +
        HERO_IDS.map((h) => {
          const v = hw[h] ? hw[h][0] / hw[h][1] : NaN;
          return lpad(pct(v) + (v > 0.58 || v < 0.42 ? '!' : ''), 10);
        }).join('') +
        `   ${lpad(f1(quantile(times, 0.5)), 4)}  ${pct(fat / fights)}`,
    );
    setRows.push(pad(`r${round}`, 7) + SET_IDS.map((s) => lpad(pct(sw[s] ? sw[s][0] / sw[s][1] : NaN), 10)).join(''));
  }
  console.log('\n== Arena mirror: win rate by focus set ==');
  console.log(pad('round', 7) + SET_IDS.map((s) => lpad(s, 10)).join(''));
  for (const r of setRows) console.log(r);
  console.log(`(arena ${(Number(process.hrtime.bigint() - t1) / 1e9).toFixed(1)}s)`);
}

console.log(`\ntotal ${(Number(process.hrtime.bigint() - t0) / 1e9).toFixed(1)}s`);
