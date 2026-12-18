import { BOSSES, BossKind, ENEMIES, GateOp, PotReward, W } from './content';
import { Rng, createRng, pick, randomInt } from '../../potion-crawl/game/rng';

/** Something placed along the path, `at` px of scrolling into the level. */
export type PlanItem =
  | { at: number; kind: 'wave'; enemies: { key: string; x: number; dy: number }[] }
  | ({ at: number; kind: 'gates' } & (
      | { style: GateStyle; rolls: number[]; flip: boolean }
      /** Fixed numbers (for tests and scripted moments). */
      | { left: GateOp; right: GateOp; leftShootable: boolean; rightShootable: boolean }
    ))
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
    if (beat % 3 === 0) items.push({ at, kind: 'gates', ...gatePair(rng, level, beat === 0, at / length) });
    else if (beat % 5 === 3) items.push({ at, kind: 'pot', x: 70 + rng() * (W - 140), hp: Math.round(14 + level * 9 + at / 120), reward: pick(rng, ['bears', 'bears', 'damage', 'rate', 'spread'] as PotReward[]) });
    else items.push({ at, kind: 'wave', enemies: wave(rng, level, at / length, kinds) });
    at += 210 + rng() * 90;
    beat++;
  }
  return { level, length, items, boss: BOSSES[(level - 1) % BOSSES.length], hpScale: 1 + 0.18 * (level - 1) };
}

function wave(rng: Rng, level: number, progress: number, kinds: (typeof ENEMIES)[string][]) {
  // Small at the start of a level, growing as the squad (hopefully) grows.
  const count = Math.round((3 + level * 0.5 + progress * (8 + level * 2) + rng() * 3) * 1.5);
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

/**
 * The kind of choice a gate pair offers. Numbers are filled in when the gate appears, from the
 * squad's size then. One side is always genuinely better (by roughly 12–35%), but the sides are
 * in different terms (×2 vs +N, bears vs %), so which one takes a moment's thought.
 */
export type GateStyle =
  /** ×2 against +N, with N about the squad's size. */
  | 'addMul'
  /** +N bears against a damage or fire-rate boost worth about the same. */
  | 'addPower'
  /** Damage against fire rate. */
  | 'powerPower'
  /** A sure +N against a negative gate you can shoot up past N (if you spend the shots). */
  | 'shoot'
  /** Two losses: ÷2 against -N, N about half the squad. Pick the lesser one. */
  | 'badBad';

function gatePair(rng: Rng, level: number, first: boolean, progress: number): { style: GateStyle; rolls: number[]; flip: boolean } {
  // The opening gate always offers growth; two-loss gates only come later, from level 2.
  const styles: [GateStyle, number][] = first
    ? [
        ['addMul', 1],
        ['addPower', 1],
      ]
    : [
        ['addMul', 2],
        ['addPower', 3],
        ['powerPower', 1],
        ['shoot', 2],
        ['badBad', level >= 2 && progress > 0.33 ? 1 : 0],
      ];
  let roll = rng() * styles.reduce((sum, [, w]) => sum + w, 0);
  const style = styles.find(([, w]) => (roll -= w) < 0)?.[0] ?? 'addPower';
  return { style, rolls: [rng(), rng(), rng()], flip: rng() < 0.5 };
}

export interface ResolvedGates {
  left: GateOp;
  right: GateOp;
  leftShootable: boolean;
  rightShootable: boolean;
  /** How high a shootable side can be raised. */
  leftMax?: number;
  rightMax?: number;
}

/**
 * Fills in a gate pair's numbers for a squad of `bears`. The second side's value is the first's
 * times `off(r0)`: 0.65–0.88 or 1.12–1.4, never a near-tie, with a coin flip for which is better.
 */
export function resolveGates(style: GateStyle, rolls: number[], bears: number, flip = false, level = 1): ResolvedGates {
  const squad = Math.max(5, bears);
  // Bear gifts never get too small to matter, so a small squad can still grow.
  const base = Math.max(squad, 4 + 2 * level);
  const [r0, r1, r2] = rolls;
  const off = r0 < 0.5 ? 0.65 + r0 * 2 * 0.23 : 1.12 + (r0 - 0.5) * 2 * 0.28;
  const near = (base: number) => Math.max(2, Math.round(base * off));
  const round5 = (n: number) => Math.max(10, Math.min(200, Math.round(n / 5) * 5));
  let pair: ResolvedGates;
  switch (style) {
    case 'addMul':
      pair = { left: { kind: 'mul', value: 2 }, right: { kind: 'add', value: near(squad) }, leftShootable: false, rightShootable: false };
      break;
    case 'addPower': {
      const n = Math.max(3, Math.round(base * (0.25 + 0.35 * r1)));
      // +n bears adds n/squad of your firepower; the boost is that, times `off`.
      const percent = round5((n / squad) * 100 * off);
      pair = {
        left: { kind: 'add', value: n },
        right: { kind: r2 < 0.5 ? 'damage' : 'rate', value: percent },
        leftShootable: false,
        rightShootable: false,
      };
      break;
    }
    case 'powerPower': {
      const x = round5(20 + r1 * 30);
      pair = { left: { kind: 'damage', value: x }, right: { kind: 'rate', value: round5(x * off) }, leftShootable: false, rightShootable: false };
      break;
    }
    case 'shoot': {
      const n = Math.max(3, Math.round(base * (0.3 + 0.3 * r1)));
      pair = {
        left: { kind: 'add', value: n },
        right: { kind: 'add', value: -Math.max(2, Math.round(n * 0.5)) },
        leftShootable: false,
        rightShootable: true,
        rightMax: Math.round(n * 1.45),
      };
      break;
    }
    case 'badBad':
      pair = { left: { kind: 'div', value: 2 }, right: { kind: 'add', value: -near(squad / 2) }, leftShootable: false, rightShootable: false };
      break;
  }
  if (!flip) return pair;
  return {
    left: pair.right,
    right: pair.left,
    leftShootable: pair.rightShootable,
    rightShootable: pair.leftShootable,
    leftMax: pair.rightMax,
    rightMax: pair.leftMax,
  };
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

