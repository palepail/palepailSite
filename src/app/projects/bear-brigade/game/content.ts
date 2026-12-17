/** Bear Brigade: what's in the game. Positions and speeds are in the 360 × 640 play area. */

export const W = 360;
export const H = 640;
/** Where the squad stands. */
export const SQUAD_Y = 560;
/** How fast the forest path scrolls toward the squad (px/s). */
export const SCROLL_SPEED = 70;
/** Bears drawn (and firing) at most; more bears than this make each shot hit harder instead. */
export const MAX_VISIBLE_BEARS = 48;

export interface EnemyKind {
  key: string;
  name: string;
  icon: string;
  hp: number;
  /** Walking speed toward the squad (px/s), on top of nothing: they walk, the path scrolls. */
  speed: number;
  /** Bears knocked out if it reaches the squad. */
  power: number;
  radius: number;
  /** Coins for knocking it out. */
  coins: number;
  /** Weaves side to side. */
  zigzag?: boolean;
  /** How hard it steers toward the squad (0 = straight down). */
  homing: number;
  /** First level it appears on. */
  from: number;
}

export const ENEMIES: Record<string, EnemyKind> = {
  squirrel: { key: 'squirrel', name: 'Squirrel', icon: '🐿️', hp: 3, speed: 72, power: 1, radius: 11, coins: 1, homing: 0.5, from: 1 },
  rabbit: { key: 'rabbit', name: 'Rabbit', icon: '🐇', hp: 4, speed: 96, power: 1, radius: 11, coins: 1, zigzag: true, homing: 0.3, from: 1 },
  hedgehog: { key: 'hedgehog', name: 'Hedgehog', icon: '🦔', hp: 9, speed: 44, power: 2, radius: 13, coins: 2, homing: 0.6, from: 1 },
  raccoon: { key: 'raccoon', name: 'Raccoon', icon: '🦝', hp: 12, speed: 62, power: 2, radius: 14, coins: 2, homing: 0.7, from: 2 },
  skunk: { key: 'skunk', name: 'Skunk', icon: '🦨', hp: 10, speed: 54, power: 3, radius: 14, coins: 2, zigzag: true, homing: 0.5, from: 2 },
  badger: { key: 'badger', name: 'Badger', icon: '🦡', hp: 26, speed: 40, power: 4, radius: 16, coins: 4, homing: 0.8, from: 3 },
  beaver: { key: 'beaver', name: 'Beaver', icon: '🦫', hp: 34, speed: 34, power: 5, radius: 17, coins: 5, homing: 0.6, from: 4 },
  wolf: { key: 'wolf', name: 'Wolf', icon: '🐺', hp: 40, speed: 84, power: 4, radius: 17, coins: 6, homing: 1, from: 6 },
};

export interface BossKind {
  key: string;
  name: string;
  icon: string;
  hp: number;
  speed: number;
  radius: number;
  /** Minions it calls in, and how often (seconds). */
  minion: string;
  summonEvery: number;
}

/** One guards the end of each level, in turn. */
export const BOSSES: BossKind[] = [
  { key: 'stag', name: 'Stag King', icon: '🦌', hp: 360, speed: 9, radius: 46, minion: 'squirrel', summonEvery: 2.4 },
  { key: 'boar', name: 'Iron Tusk', icon: '🐗', hp: 440, speed: 11, radius: 44, minion: 'hedgehog', summonEvery: 2.8 },
  { key: 'owl', name: 'Great Horned Owl', icon: '🦉', hp: 400, speed: 8, radius: 44, minion: 'rabbit', summonEvery: 2.0 },
];

/** What passing through one side of a gate does. */
export type GateOp =
  | { kind: 'add'; value: number }
  | { kind: 'mul'; value: number }
  | { kind: 'div'; value: number }
  | { kind: 'damage'; value: number }
  | { kind: 'rate'; value: number };

/** Rewards inside honey pots. */
export type PotReward = 'bears' | 'damage' | 'rate' | 'spread';

/** Permanent upgrades bought with coins between levels. */
export type UpgradeKey = 'bears' | 'damage' | 'rate';

export interface Upgrade {
  key: UpgradeKey;
  name: string;
  icon: string;
  description: string;
  /** Cost of the first level; each further level costs more. */
  cost: number;
  max: number;
}

export const UPGRADES: Record<UpgradeKey, Upgrade> = {
  bears: { key: 'bears', name: 'Bigger Brigade', icon: '🐻', description: '+1 starting bear', cost: 20, max: 15 },
  damage: { key: 'damage', name: 'Sticky Honey', icon: '🍯', description: '+15% damage', cost: 25, max: 15 },
  rate: { key: 'rate', name: 'Quick Paws', icon: '🐾', description: '+12% fire rate', cost: 25, max: 15 },
};

export function upgradeCost(key: UpgradeKey, level: number): number {
  return Math.round(UPGRADES[key].cost * Math.pow(1.45, level));
}

export type Upgrades = Record<UpgradeKey, number>;
