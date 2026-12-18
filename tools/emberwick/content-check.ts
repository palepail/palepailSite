/**
 * Emberwick content check: validates the catalogue and prints a summary.
 *
 *   npx esbuild tools/emberwick/content-check.ts --bundle --platform=node --format=esm \
 *     --outfile="$TEMP/emberwick-content-check.mjs" && node "$TEMP/emberwick-content-check.mjs"
 */
import {
  ACTION_TYPES,
  BOONS,
  ENEMIES,
  HEROES,
  ITEMS,
  SCALING,
  SETS,
  TRIGGERS,
  allHolders,
  buildEncounter,
  encounterPreview,
  statusCoverage,
  validateContent,
} from '../../src/app/projects/emberwick/core/content/index';
import { RARITIES, Rng, STATUS_IDS } from '../../src/app/projects/emberwick/core/types';

declare const process: { exitCode?: number; argv: string[] };

function pad(s: string | number, n: number): string {
  const t = String(s);
  return t.length >= n ? t : t + ' '.repeat(n - t.length);
}

function table(title: string, head: string[], rows: (string | number)[][]): void {
  const widths = head.map((h, i) => Math.max(h.length, ...rows.map((r) => String(r[i]).length)) + 2);
  console.log(`\n${title}`);
  console.log(head.map((h, i) => pad(h, widths[i])).join(''));
  console.log(widths.map((w) => '-'.repeat(w - 1) + ' ').join(''));
  for (const r of rows) console.log(r.map((c, i) => pad(c, widths[i])).join(''));
}

const problems = validateContent();

console.log('EMBERWICK CONTENT CHECK');
console.log(
  `items ${ITEMS.length} · sets ${SETS.length} · heroes ${HEROES.length} · boons ${BOONS.length} · enemies ${ENEMIES.filter((e) => !e.boss).length} + ${ENEMIES.filter((e) => e.boss).length} bosses`,
);

// ---- items per set / rarity ----
const kinds = ['weapon', 'armor', 'trinket', 'tome', 'relic'];
const groups = [...SETS.map((s) => ({ id: s.id, name: s.name })), { id: '', name: '(neutral)' }];
table(
  'Items per set × rarity (bridge items count once for each of their sets)',
  ['set', ...RARITIES, 'total', ...kinds],
  groups.map((g) => {
    const its = ITEMS.filter((i) => (g.id ? i.sets.includes(g.id) : i.sets.length === 0));
    return [
      g.id ? `${g.id} (${g.name})` : g.name,
      ...RARITIES.map((r) => its.filter((i) => i.rarity === r).length),
      its.length,
      ...kinds.map((k) => its.filter((i) => i.kind === k).length),
    ];
  }),
);
table(
  'Items per rarity × kind',
  ['rarity', ...kinds, 'total', 'avg cost', 'avg cells'],
  RARITIES.map((r) => {
    const its = ITEMS.filter((i) => i.rarity === r);
    const avg = (f: (i: (typeof ITEMS)[number]) => number): string =>
      its.length ? (its.reduce((s, i) => s + f(i), 0) / its.length).toFixed(1) : '-';
    return [r, ...kinds.map((k) => its.filter((i) => i.kind === k).length), its.length, avg((i) => i.cost), avg((i) => i.size[0] * i.size[1])];
  }),
);
console.log(
  `bridges: ${ITEMS.filter((i) => i.sets.length === 2).length} · unique: ${ITEMS.filter((i) => i.unique).length} · noShop: ${ITEMS.filter((i) => i.noShop).length} · with run mods: ${ITEMS.filter((i) => i.run).length}`,
);

// ---- statuses ----
const cov = statusCoverage();
const everywhere: Record<string, number> = {};
for (const h of allHolders()) {
  const seen = new Set<string>();
  for (const e of h.effects ?? []) for (const a of e.actions) if (a.t === 'status') seen.add(a.status);
  for (const s of seen) everywhere[s] = (everywhere[s] ?? 0) + 1;
}
table(
  'Statuses (item counts; "all sources" adds sets, boons, passives and enemy abilities)',
  ['status', 'applied by', 'payoffs', 'all sources'],
  STATUS_IDS.map((s) => [s, cov[s].appliedBy.length, cov[s].payoffs.length, everywhere[s] ?? 0]),
);

// ---- triggers / actions ----
function usage(pick: 'trigger' | 'action'): Record<string, { items: number; all: number }> {
  const out: Record<string, { items: number; all: number }> = {};
  for (const h of allHolders()) {
    const seen = new Set<string>();
    for (const e of h.effects ?? []) {
      if (pick === 'trigger') seen.add(e.trigger);
      else for (const a of e.actions) seen.add(a.t);
    }
    for (const k of seen) {
      out[k] ??= { items: 0, all: 0 };
      out[k].all++;
      if (h.where.startsWith('item ')) out[k].items++;
    }
  }
  return out;
}
const tu = usage('trigger');
table('Trigger usage', ['trigger', 'items', 'all sources'], TRIGGERS.map((t) => [t, tu[t]?.items ?? 0, tu[t]?.all ?? 0]));
const au = usage('action');
table('Action usage', ['action', 'items', 'all sources'], ACTION_TYPES.map((t) => [t, au[t]?.items ?? 0, au[t]?.all ?? 0]));

// ---- scale terms ----
const scaleUse: Record<string, number> = {};
for (const h of allHolders()) {
  for (const e of h.effects ?? []) {
    const refs = [...(e.when ?? []).map((w) => w.by)];
    for (const a of e.actions) {
      const amt = a.t === 'damage' || a.t === 'heal' || a.t === 'stat' ? a.amount : a.t === 'status' || a.t === 'strip' ? a.stacks : undefined;
      if (amt && typeof amt === 'object') for (const t of amt.scale ?? []) refs.push(t.by);
    }
    for (const r of refs) {
      const key = r.includes(':') ? r.slice(0, r.indexOf(':') + 1) + '*' : r;
      scaleUse[key] = (scaleUse[key] ?? 0) + 1;
    }
  }
}
table('Scale terms (all sources)', ['term', 'uses'], Object.keys(scaleUse).sort().map((k) => [k, scaleUse[k]]));

// ---- encounters ----
const rounds = [1, 2, 3, 4, 5, 7, 9, 10, 12, 14, 15, 17, 19, 20, 22, 25, 30];
table(
  `Encounter samples (seed 7; hp growth ${SCALING.hpGrowth}, attack growth ${SCALING.atkGrowth})`,
  ['round', 'room', 'units', 'total hp', 'units (hp / attack / armor)'],
  rounds.map((r) => {
    const units = buildEncounter(r, new Rng(7 * 1000 + r));
    return [
      r,
      encounterPreview(r),
      units.length,
      units.reduce((s, u) => s + u.stats.maxHp, 0),
      units.map((u) => `${u.name} ${u.stats.maxHp}/${u.stats.attack}/${u.stats.armor}`).join(', '),
    ];
  }),
);

// Determinism + shape over many seeds.
let shapeProblems = 0;
const sizeCount = [0, 0, 0, 0];
for (let seed = 1; seed <= 200; seed++) {
  for (let r = 1; r <= 40; r++) {
    const a = buildEncounter(r, new Rng(seed * 97 + r));
    const b = buildEncounter(r, new Rng(seed * 97 + r));
    if (JSON.stringify(a) !== JSON.stringify(b)) shapeProblems++;
    if (a.length < 1 || a.length > 3) shapeProblems++;
    if (r <= 20) sizeCount[a.length]++;
    const boss = r % 5 === 0;
    if (boss !== !!a[0].boss) shapeProblems++;
    if (r <= SCALING.gentleRounds && a.length > 2) shapeProblems++;
    for (const u of a) {
      if (!(u.stats.maxHp >= 1) || !u.sources.length) shapeProblems++;
      u.sources.forEach((s, i) => {
        if (s.key !== `ability:${i}` || s.type !== 'ability') shapeProblems++;
      });
    }
  }
}
console.log(`\nencounter fuzz (200 seeds × 40 rounds): ${shapeProblems} problems · sizes in rounds 1-20: solo ${sizeCount[1]}, duo ${sizeCount[2]}, trio ${sizeCount[3]}`);
if (shapeProblems) problems.push(`encounter fuzz found ${shapeProblems} problems`);

console.log(`\n${problems.length ? `PROBLEMS (${problems.length}):` : 'No problems found.'}`);
for (const p of problems) console.log(`  - ${p}`);
if (problems.length) process.exitCode = 1;
