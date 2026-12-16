import { PotionKind } from './board';

export interface PotionInfo {
  kind: PotionKind;
  name: string;
  color: string;
  /** Each potion has its own bottle, so they're told apart without colour. */
  shape: string;
  effect: string;
}

export const POTIONS: Record<PotionKind, PotionInfo> = {
  fire: { kind: 'fire', shape: 'Round flask', name: 'Fire', color: '#ff5b3a', effect: 'Burns your target for 3 damage each' },
  frost: { kind: 'frost', shape: 'Tall vial', name: 'Frost', color: '#4fc8ff', effect: '1 damage each; a match of 3+ delays the target’s attack a turn' },
  venom: { kind: 'venom', shape: 'Cone flask', name: 'Venom', color: '#7fdc4a', effect: 'Poisons your target: it loses that much HP each turn, 1 less each time' },
  heal: { kind: 'heal', shape: 'Square bottle', name: 'Healing', color: '#ff7ab8', effect: 'Heals you 2 each' },
  ward: { kind: 'ward', shape: 'Crystal', name: 'Ward', color: '#ffd24a', effect: '2 shield each, which blocks enemy damage' },
  arcane: { kind: 'arcane', shape: 'Teardrop', name: 'Arcane', color: '#b18cff', effect: 'Charges your Arcane Burst, which hits every enemy' },
};

export interface EnemyTemplate {
  key: string;
  name: string;
  icon: string;
  hp: number;
  attack: number;
  /** Turns between attacks. */
  interval: number;
  /** Potions it turns to sludge when it attacks. */
  sludge?: number;
  /** Damage it ignores from each of your turns. */
  armor?: number;
  boss?: boolean;
}

/** Enemies by the floor they start appearing on. */
export const ENEMIES: (EnemyTemplate & { from: number })[] = [
  { key: 'bat', name: 'Cave Bat', icon: '🦇', hp: 12, attack: 2, interval: 1, from: 1 },
  { key: 'slime', name: 'Bog Slime', icon: '🟢', hp: 20, attack: 3, interval: 2, from: 1 },
  { key: 'rat', name: 'Cellar Rat', icon: '🐀', hp: 15, attack: 4, interval: 2, from: 1 },
  { key: 'spore', name: 'Sporecap', icon: '🍄', hp: 24, attack: 3, interval: 2, sludge: 1, from: 3 },
  { key: 'imp', name: 'Ember Imp', icon: '👺', hp: 22, attack: 7, interval: 3, from: 3 },
  { key: 'spider', name: 'Vial Spider', icon: '🕷️', hp: 22, attack: 5, interval: 2, from: 4 },
  { key: 'wraith', name: 'Bottle Wraith', icon: '👻', hp: 30, attack: 5, interval: 2, sludge: 2, from: 7 },
  { key: 'golem', name: 'Clay Golem', icon: '🗿', hp: 44, attack: 10, interval: 4, armor: 2, from: 7 },
];

/** A boss guards every fifth floor, cycling through these. */
export const BOSSES: EnemyTemplate[] = [
  { key: 'cauldron', name: 'Cauldron King', icon: '👑', hp: 110, attack: 9, interval: 3, sludge: 3, boss: true },
  { key: 'witch', name: 'Hex Witch', icon: '🧙', hp: 100, attack: 6, interval: 2, sludge: 2, armor: 1, boss: true },
  { key: 'drake', name: 'Alembic Drake', icon: '🐉', hp: 150, attack: 14, interval: 4, armor: 2, boss: true },
];

export type RelicId =
  | 'emberCore'
  | 'frostCrown'
  | 'viperFang'
  | 'bulwark'
  | 'manaPrism'
  | 'cascadeCharm'
  | 'volatileGlove'
  | 'vampiricVial'
  | 'thickGlass'
  | 'secondWind'
  | 'philosophersStone'
  | 'deepFlask';

export interface Relic {
  id: RelicId;
  name: string;
  icon: string;
  description: string;
}

export const RELICS: Record<RelicId, Relic> = {
  emberCore: { id: 'emberCore', name: 'Ember Core', icon: '🔥', description: 'Fire potions deal +1 damage.' },
  frostCrown: { id: 'frostCrown', name: 'Frost Crown', icon: '❄️', description: 'Frost matches delay attacks by 1 more turn.' },
  viperFang: { id: 'viperFang', name: 'Viper Fang', icon: '🐍', description: 'Venom potions poison twice as much.' },
  bulwark: { id: 'bulwark', name: 'Bulwark', icon: '🛡️', description: 'Ward potions give +1 shield.' },
  manaPrism: { id: 'manaPrism', name: 'Mana Prism', icon: '🔮', description: 'Arcane potions charge twice as fast.' },
  cascadeCharm: { id: 'cascadeCharm', name: 'Cascade Charm', icon: '🌊', description: 'Each cascade multiplies effects by +50% instead of +25%.' },
  volatileGlove: { id: 'volatileGlove', name: 'Volatile Glove', icon: '🧤', description: 'Specials going off deal 4 damage to every enemy.' },
  vampiricVial: { id: 'vampiricVial', name: 'Vampiric Vial', icon: '🩸', description: 'Heal 1 for every 5 damage you deal.' },
  thickGlass: { id: 'thickGlass', name: 'Thick Glass', icon: '🧱', description: 'Enemy attacks deal 1 less damage.' },
  secondWind: { id: 'secondWind', name: 'Second Wind', icon: '🪽', description: 'Once per run, survive a killing blow with half your HP.' },
  philosophersStone: { id: 'philosophersStone', name: "Philosopher's Stone", icon: '💎', description: 'Arcane Burst deals 50% more damage.' },
  deepFlask: { id: 'deepFlask', name: 'Deep Flask', icon: '🧪', description: 'Healing potions heal 3 instead of 2.' },
};
