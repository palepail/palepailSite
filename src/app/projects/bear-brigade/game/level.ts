import { BOSSES, BossKind, ENEMIES, GateOp, PotReward, W } from './content';
import { Rng, createRng, pick, randomInt } from '../../potion-crawl/game/rng';

/** Something placed along the path, `at` px of scrolling into the level. */
export type PlanItem =
  | { at: number; kind: 'wave'; enemies: { key: string; x: number; dy: number }[] }
  | { at: number; kind: 'gates'; left: GateOp; right: GateOp; leftShootable: boolean; rightShootable: boolean }
  | { at: number; kind: 'pot'; x: number; hp: number; reward: PotReward };

export interface LevelPlan {
  level: number;
  /** Scrolling distance before the boss arrives. */
  length: number;
  items: PlanItem[];
  boss: BossKind;
  /** Enemy toughness for this level. */
  hpScale: number;
}

/**
 * Builds a level: stretches of critter waves broken up by gates and honey pots, ending with a
 * boss. Higher levels are longer, with bigger, tougher waves and more kinds of critter.
 */
export function planLevel(level: number, seed = level * 7919): LevelPlan {
  const rng = createRng(seed);
  const length = 2600 + 300 * Math.min(level, 10);
  const kinds = Object.values(ENEMIES).filter((e) => e.from <= level);
  const items: PlanItem[] = [];
  let at = 260;
  let beat = 0;
  while (at < length - 200) {
    // A gate every third beat (starting with one, to grow the squad before the first wave),
    // a honey pot now and then, waves in between.
    if (beat % 3 === 0) items.push({ at, kind: 'gates', ...gatePair(rng, level) });
    else if (beat % 5 === 3) items.push({ at, kind: 'pot', x: 70 + rng() * (W - 140), hp: Math.round(14 + level * 9 + at / 120), reward: pick(rng, ['bears', 'bears', 'damage', 'rate', 'spread'] as PotReward[]) });
    else items.push({ at, kind: 'wave', enemies: wave(rng, level, at / length, kinds) });
    at += 210 + rng() * 90;
    beat++;
  }
  return { level, length, items, boss: BOSSES[(level - 1) % BOSSES.length], hpScale: 1 + 0.22 * (level - 1) };
}

function wave(rng: Rng, level: number, progress: number, kinds: (typeof ENEMIES)[string][]) {
  // Small at the start of a level, growing as the squad (hopefully) grows.
  const count = Math.round((3 + level * 0.8 + progress * (8 + level * 2.5) + rng() * 3) * 1.5);
  // Mostly one kind per wave, with a few of another mixed in.
  const main = pick(rng, kinds);
  const shape = randomInt(rng, 3);
  const center = 60 + rng() * (W - 120);
  return Array.from({ length: count }, (_, i) => {
    const key = rng() < 0.75 ? main.key : pick(rng, kinds).key;
    let x: number;
    let dy: number;
    if (shape === 0) {
      // A loose clump.
      x = center + (rng() - 0.5) * 120;
      dy = rng() * 90;
    } else if (shape === 1) {
      // Rows across the path.
      x = 30 + ((i % 6) / 5) * (W - 60) + (rng() - 0.5) * 16;
      dy = Math.floor(i / 6) * 34;
    } else {
      // A column charging down one side.
      x = center + (rng() - 0.5) * 50;
      dy = i * 22;
    }
    return { key, x: Math.max(16, Math.min(W - 16, x)), dy };
  });
}

/** Two gates side by side: usually one helps more than the other, and sometimes one hurts. */
function gatePair(rng: Rng, level: number): { left: GateOp; right: GateOp; leftShootable: boolean; rightShootable: boolean } {
  const good = (): GateOp =>
    pick(rng, [
      { kind: 'add', value: 3 + randomInt(rng, 3 + level) },
      { kind: 'add', value: 5 + randomInt(rng, 4 + level * 2) },
      { kind: 'mul', value: 2 },
      { kind: 'damage', value: 20 + 5 * randomInt(rng, 3) },
      { kind: 'rate', value: 20 + 5 * randomInt(rng, 3) },
    ] as GateOp[]);
  const bad = (): GateOp =>
    pick(rng, [
      { kind: 'add', value: -(3 + randomInt(rng, 3 + level)) },
      { kind: 'add', value: -(6 + randomInt(rng, 4 + level)) },
      { kind: 'div', value: 2 },
    ] as GateOp[]);
  const pair: GateOp[] = rng() < 0.55 ? [good(), bad()] : [good(), good()];
  if (rng() < 0.5) pair.reverse();
  // Negative "add" gates can be shot up toward positive.
  const shootable = (op: GateOp) => op.kind === 'add' && op.value < 0;
  return { left: pair[0], right: pair[1], leftShootable: shootable(pair[0]), rightShootable: shootable(pair[1]) };
}

/** Text for one side of a gate. */
export function gateLabel(op: GateOp): string {
  switch (op.kind) {
    case 'add':
      return op.value >= 0 ? `+${op.value}` : `${op.value}`;
    case 'mul':
      return `×${op.value}`;
    case 'div':
      return `÷${op.value}`;
    case 'damage':
      return `DMG +${op.value}%`;
    case 'rate':
      return `RATE +${op.value}%`;
  }
}

/** Whether a gate side helps (blue) or hurts (red). */
export function gateIsGood(op: GateOp): boolean {
  return op.kind === 'div' ? false : op.kind === 'add' ? op.value >= 0 : true;
}

