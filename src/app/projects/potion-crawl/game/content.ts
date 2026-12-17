import { PotionKind } from './board';

/** The four potions that deal damage. Each enemy is weak to some and resists others. */
export const ELEMENTS = ['fire', 'frost', 'venom', 'arcane'] as const;
export type Element = (typeof ELEMENTS)[number];

/** Damage multipliers against an enemy weak to, or resistant to, an element. */
export const WEAK = 1.5;
export const RESIST = 0.5;

export interface PotionInfo {
  kind: PotionKind;
  name: string;
  icon: string;
  color: string;
  /** Each potion has its own bottle, so they're told apart without colour. */
  shape: string;
  effect: string;
}

export const POTIONS: Record<PotionKind, PotionInfo> = {
  fire: { kind: 'fire', name: 'Fire', icon: '🔥', shape: 'Round flask', color: '#ff5b3a', effect: 'Burns your target for 3 damage each.' },
  frost: { kind: 'frost', name: 'Frost', icon: '❄️', shape: 'Tall vial', color: '#4fc8ff', effect: '1 damage each. Every 6 frost potions freeze your target, delaying its attack a turn.' },
  venom: { kind: 'venom', name: 'Venom', icon: '🐍', shape: 'Cone flask', color: '#7fdc4a', effect: 'Poisons your target 1 each: it loses that much HP per turn, 1 less each time.' },
  arcane: { kind: 'arcane', name: 'Arcane', icon: '🔮', shape: 'Teardrop', color: '#b18cff', effect: '2 damage each, and charges your special ability.' },
  heal: { kind: 'heal', name: 'Healing', icon: '💗', shape: 'Heart bottle', color: '#ff7ab8', effect: 'Heals you 2 each.' },
  ward: { kind: 'ward', name: 'Ward', icon: '🛡️', shape: 'Crystal', color: '#aeb7c4', effect: '2 shield each. Shield blocks enemy damage, fades by a fifth each turn, and can’t go above your max HP.' },
};

// --- Characters --------------------------------------------------------------------------------

/** Each character specializes in one kind of potion: the four elements, healing or shields. */
export interface Character {
  kind: PotionKind;
  name: string;
  title: string;
  icon: string;
  hp: number;
  /** What they're best at, shown on the character select. */
  perks: string[];
  ability: { name: string; description: string };
}

export const CHARACTERS: Record<PotionKind, Character> = {
  fire: {
    kind: 'fire',
    name: 'Ember',
    title: 'Pyromancer',
    icon: '🧙‍♀️',
    hp: 50,
    perks: ['Fire potions deal 5 damage instead of 3.', 'Low HP: win fights quickly.'],
    ability: { name: 'Fireball', description: 'Huge fire damage to your target, ignoring armor.' },
  },
  frost: {
    kind: 'frost',
    name: 'Rime',
    title: 'Cryomancer',
    icon: '🧝',
    hp: 60,
    perks: ['Frost deals 2, and freezes every 4 frost potions instead of 6.', 'Starts every fight with 8 shield.'],
    ability: { name: 'Blizzard', description: 'Frost damage to every enemy and delays all their attacks 2 turns.' },
  },
  venom: {
    kind: 'venom',
    name: 'Thorn',
    title: 'Venomancer',
    icon: '🧌',
    hp: 52,
    perks: ['Venom poisons 2 per potion instead of 1.', 'Healing potions heal 3 instead of 2.'],
    ability: { name: 'Plague', description: 'Heavily poisons every enemy.' },
  },
  arcane: {
    kind: 'arcane',
    name: 'Vex',
    title: 'Arcanist',
    icon: '🧙',
    hp: 45,
    perks: ['Arcane deals 3 damage instead of 2.', 'Charges the special ability twice as fast.'],
    ability: { name: 'Arcane Storm', description: 'Arcane damage to every enemy.' },
  },
  heal: {
    kind: 'heal',
    name: 'Sage',
    title: 'Apothecary',
    icon: '🧝‍♀️',
    hp: 44,
    perks: ['Healing potions heal 4 instead of 2.', 'Half of any healing past full HP becomes shield, up to half your max HP.'],
    ability: { name: 'Lifebloom', description: 'Heals you a lot, and hits every enemy for half as much.' },
  },
  ward: {
    kind: 'ward',
    name: 'Bastion',
    title: 'Warden',
    icon: '💂',
    hp: 56,
    perks: [
      'Ward potions give 3 shield instead of 2. Starts every fight with 10 shield.',
      'Half the damage your shield blocks is reflected back at the attacker.',
    ],
    ability: { name: 'Shield Bash', description: 'Hits your target for your shield plus a bonus, using up half the shield.' },
  },
};

/** The order characters appear on the select screen. */
export const CHARACTER_ORDER: PotionKind[] = ['fire', 'frost', 'venom', 'arcane', 'heal', 'ward'];

// --- Enemies -----------------------------------------------------------------------------------

export interface EnemyTemplate {
  key: string;
  name: string;
  icon: string;
  hp: number;
  attack: number;
  /** Turns between attacks. */
  interval: number;
  weak?: Element[];
  resist?: Element[];
  /** Potions it turns to sludge when it attacks. */
  sludge?: number;
  /** Damage it ignores from each of your turns. */
  armor?: number;
  /** Heals itself by the damage its attacks deal to your HP. */
  drain?: boolean;
  /** Takes turns retracting into its shell (gaining this much shield) and attacking. */
  shell?: number;
  /** Its attacks poison you this much. */
  venom?: number;
  /** Potions it webs when it attacks: webbed potions can't be swapped or matched. */
  web?: number;
  /** Its attacks splat ink over part of the board for a few turns. */
  ink?: boolean;
  /** Instead of attacking, it takes over your board and makes a swap of its own. */
  jester?: boolean;
}

/** How an area looks: the arena behind the board, the board itself, and the light on it. */
export interface AreaTheme {
  /** CSS background for the arena around the board. */
  arena: string;
  board: {
    /** Gradient behind the cells, top to bottom. */
    top: string;
    bottom: string;
    /** The two alternating cell colours (checkerboard). */
    cellA: string;
    cellB: string;
    /** Line drawn around each cell, if any. */
    cellEdge?: string;
    frame: string;
    /** Decoration drawn over the board surface. */
    pattern: 'stone' | 'water' | 'gilded';
  };
  light: { sky: number; ground: number; rim: number };
}

export interface Area {
  name: string;
  description: string;
  theme: AreaTheme;
  enemies: EnemyTemplate[];
  elites: EnemyTemplate[];
  /** One of these guards the end of the area. */
  bosses: EnemyTemplate[];
}

/** Stats are for the first area; later areas scale them up (see run.ts). */
export const AREAS: Area[] = [
  {
    name: 'The Cellar',
    description: 'Damp shelves of forgotten brews, and the vermin that drink them.',
    // Candlelit stone and old wooden shelving.
    theme: {
      arena:
        'radial-gradient(ellipse at 50% -10%, rgba(255, 170, 80, 0.28) 0%, transparent 55%),' +
        'repeating-linear-gradient(180deg, transparent 0 86px, rgba(60, 34, 16, 0.85) 86px 98px, rgba(20, 10, 4, 0.6) 98px 102px),' +
        'linear-gradient(180deg, #3a2a1f 0%, #221710 100%)',
      board: {
        top: '#5a4a3d',
        bottom: '#3a2e25',
        cellA: 'rgba(0, 0, 0, 0.22)',
        cellB: 'rgba(255, 235, 200, 0.06)',
        cellEdge: 'rgba(20, 12, 6, 0.55)',
        frame: '#8a5a2b',
        pattern: 'stone',
      },
      light: { sky: 0xffe2b8, ground: 0x3a2414, rim: 0xff9a40 },
    },
    enemies: [
      { key: 'bat', name: 'Cave Bat', icon: '🦇', hp: 16, attack: 3, interval: 1, weak: ['arcane'], resist: ['venom'] },
      { key: 'slime', name: 'Bog Slime', icon: '🟢', hp: 26, attack: 4, interval: 2, weak: ['fire'], resist: ['venom'] },
      { key: 'rat', name: 'Cellar Rat', icon: '🐀', hp: 20, attack: 5, interval: 2, weak: ['venom'] },
      { key: 'spore', name: 'Sporecap', icon: '🍄', hp: 28, attack: 4, interval: 2, sludge: 1, weak: ['fire'], resist: ['frost'] },
      { key: 'snail', name: 'Shell Snail', icon: '🐌', hp: 22, attack: 4, interval: 2, shell: 8, weak: ['frost'], resist: ['fire'] },
    ],
    elites: [
      { key: 'ratking', name: 'Rat King', icon: '🐁', hp: 60, attack: 8, interval: 2, weak: ['frost'], resist: ['venom'] },
      { key: 'ooze', name: 'Great Ooze', icon: '🫠', hp: 75, attack: 6, interval: 2, sludge: 2, weak: ['fire', 'arcane'], resist: ['venom', 'frost'] },
      { key: 'bigsnail', name: 'Armored Snail', icon: '🐚', hp: 60, attack: 8, interval: 2, shell: 18, weak: ['frost'], resist: ['fire'] },
    ],
    bosses: [{ key: 'cauldron', name: 'Cauldron King', icon: '👑', hp: 150, attack: 10, interval: 3, sludge: 3, weak: ['frost'], resist: ['venom'] }],
  },
  {
    name: 'The Flooded Crypt',
    description: 'Cracked vials leak into still water. Something stirs beneath.',
    // Cold slate, green-blue water and tarnished bronze.
    theme: {
      arena:
        'radial-gradient(ellipse at 50% 120%, rgba(60, 200, 190, 0.35) 0%, transparent 60%),' +
        'repeating-radial-gradient(ellipse at 50% 115%, transparent 0 22px, rgba(140, 230, 220, 0.07) 22px 25px),' +
        'linear-gradient(180deg, #102a33 0%, #0a1a22 60%, #0b2a2c 100%)',
      board: {
        top: '#17323a',
        bottom: '#0d2027',
        cellA: 'rgba(0, 10, 20, 0.28)',
        cellB: 'rgba(150, 240, 230, 0.06)',
        frame: '#4f8f7a',
        pattern: 'water',
      },
      light: { sky: 0xbff3ff, ground: 0x0c2a30, rim: 0x40e0c8 },
    },
    enemies: [
      { key: 'imp', name: 'Ember Imp', icon: '👺', hp: 24, attack: 7, interval: 3, weak: ['frost'], resist: ['fire'] },
      { key: 'spider', name: 'Vial Spider', icon: '🕷️', hp: 24, attack: 4, interval: 2, web: 2, weak: ['fire'], resist: ['venom'] },
      { key: 'wraith', name: 'Bottle Wraith', icon: '👻', hp: 30, attack: 5, interval: 2, sludge: 2, weak: ['arcane'], resist: ['venom', 'frost'] },
      { key: 'wisp', name: 'Frost Wisp', icon: '💠', hp: 22, attack: 4, interval: 1, weak: ['fire'], resist: ['frost'] },
      { key: 'vampire', name: 'Vampire Bat', icon: '🦇', hp: 22, attack: 4, interval: 1, drain: true, weak: ['fire'], resist: ['venom'] },
      { key: 'octopus', name: 'Ink Octopus', icon: '🐙', hp: 30, attack: 5, interval: 2, ink: true, weak: ['fire'], resist: ['frost'] },
      { key: 'toad', name: 'Venom Toad', icon: '🐸', hp: 26, attack: 3, interval: 2, venom: 3, weak: ['frost'], resist: ['venom'] },
    ],
    elites: [
      { key: 'golem', name: 'Clay Golem', icon: '🗿', hp: 70, attack: 11, interval: 3, armor: 3, weak: ['frost'], resist: ['venom'] },
      { key: 'lich', name: 'Drowned Lich', icon: '💀', hp: 60, attack: 7, interval: 2, sludge: 2, weak: ['fire'], resist: ['frost', 'arcane'] },
    ],
    bosses: [
      { key: 'witch', name: 'Hex Witch', icon: '🧙‍♂️', hp: 140, attack: 8, interval: 2, sludge: 3, armor: 1, weak: ['venom'], resist: ['arcane'] },
      { key: 'jester', name: 'Grinning Jester', icon: '🃏', hp: 150, attack: 0, interval: 2, jester: true, weak: ['arcane'], resist: ['venom'] },
    ],
  },
  {
    name: "The Alchemist's Sanctum",
    description: 'The heart of the laboratory, where the great work went wrong.',
    // Dark marble, gold inlay and arcane light.
    theme: {
      arena:
        'radial-gradient(circle at 50% 45%, transparent 0 38%, rgba(255, 200, 90, 0.16) 38.4% 39%, transparent 39.4% 46%, rgba(255, 200, 90, 0.1) 46.3% 46.8%, transparent 47.2%),' +
        'radial-gradient(ellipse at 50% 0%, rgba(190, 120, 255, 0.35) 0%, transparent 60%),' +
        'linear-gradient(180deg, #2a1640 0%, #160b24 100%)',
      board: {
        top: '#2e2238',
        bottom: '#1a1222',
        cellA: 'rgba(0, 0, 0, 0.3)',
        cellB: 'rgba(255, 220, 150, 0.05)',
        cellEdge: 'rgba(230, 180, 90, 0.35)',
        frame: '#e6b85a',
        pattern: 'gilded',
      },
      light: { sky: 0xf1dcff, ground: 0x2a1240, rim: 0xffc860 },
    },
    enemies: [
      { key: 'mercury', name: 'Quicksilver', icon: '🪩', hp: 30, attack: 6, interval: 2, weak: ['frost'], resist: ['arcane'] },
      { key: 'homunculus', name: 'Homunculus', icon: '🧟', hp: 34, attack: 8, interval: 3, weak: ['arcane'], resist: ['venom'] },
      { key: 'shade', name: 'Shade', icon: '🌑', hp: 26, attack: 5, interval: 1, sludge: 1, weak: ['fire'], resist: ['frost'] },
      { key: 'glass', name: 'Glass Golem', icon: '🧊', hp: 38, attack: 9, interval: 3, armor: 2, weak: ['fire'], resist: ['frost'] },
      { key: 'leech', name: 'Blood Leech', icon: '🪱', hp: 32, attack: 6, interval: 2, drain: true, weak: ['fire'], resist: ['frost'] },
      { key: 'plague', name: 'Plague Moth', icon: '🦋', hp: 28, attack: 4, interval: 2, venom: 4, weak: ['fire'], resist: ['venom'] },
    ],
    elites: [
      { key: 'chimera', name: 'Gilded Chimera', icon: '🦁', hp: 85, attack: 12, interval: 3, weak: ['venom'], resist: ['fire'] },
      { key: 'eye', name: 'Watching Eye', icon: '👁️', hp: 70, attack: 6, interval: 1, weak: ['arcane'], resist: ['venom'] },
      { key: 'kraken', name: 'Abyssal Kraken', icon: '🦑', hp: 85, attack: 10, interval: 3, ink: true, web: 2, weak: ['arcane'], resist: ['frost'] },
    ],
    bosses: [{ key: 'drake', name: 'Alembic Drake', icon: '🐉', hp: 180, attack: 15, interval: 3, armor: 2, sludge: 2, weak: ['frost'], resist: ['fire'] }],
  },
];

// --- Relics ------------------------------------------------------------------------------------

export type RelicId =
  | 'emberCore'
  | 'frostCrown'
  | 'viperFang'
  | 'runeStone'
  | 'bulwark'
  | 'manaPrism'
  | 'cascadeCharm'
  | 'volatileGlove'
  | 'vampiricVial'
  | 'thickGlass'
  | 'secondWind'
  | 'philosophersStone'
  | 'deepFlask'
  | 'luckyCoin'
  | 'prism'
  | 'fireLens'
  | 'frostLens'
  | 'venomLens'
  | 'arcaneLens'
  // Newer relics
  | 'kindling'
  | 'thornedBuckler'
  | 'sludgeSponge'
  | 'hourglass'
  | 'manaSiphon'
  | 'wardingCharm'
  | 'refractor'
  | 'kaleidoscope'
  // Boss relics
  | 'miasma'
  | 'contagion'
  | 'overflowChalice'
  | 'aegisMantle'
  | 'wellspring'
  | 'starburstCore'
  | 'chaosOrb';

export interface Relic {
  id: RelicId;
  name: string;
  icon: string;
  description: string;
}

export const RELICS: Record<RelicId, Relic> = {
  emberCore: { id: 'emberCore', name: 'Ember Core', icon: '🔥', description: 'Fire potions deal +1 damage. Stacks.' },
  frostCrown: { id: 'frostCrown', name: 'Frost Crown', icon: '❄️', description: 'Each freeze delays attacks 1 more turn.' },
  viperFang: { id: 'viperFang', name: 'Viper Fang', icon: '🐍', description: 'Venom potions poison +1. Stacks.' },
  runeStone: { id: 'runeStone', name: 'Rune Stone', icon: '🪨', description: 'Arcane potions deal +1 damage. Stacks.' },
  bulwark: { id: 'bulwark', name: 'Bulwark', icon: '🛡️', description: 'Ward potions give +1 shield.' },
  manaPrism: { id: 'manaPrism', name: 'Mana Prism', icon: '🔮', description: 'Arcane potions charge your ability 50% faster.' },
  cascadeCharm: { id: 'cascadeCharm', name: 'Cascade Charm', icon: '🌊', description: 'Each cascade multiplies effects by +50% instead of +25%.' },
  volatileGlove: { id: 'volatileGlove', name: 'Volatile Glove', icon: '🧤', description: 'Specials going off deal 4 damage to every enemy.' },
  vampiricVial: { id: 'vampiricVial', name: 'Vampiric Vial', icon: '🩸', description: 'Heal 1 for every 5 damage you deal.' },
  thickGlass: { id: 'thickGlass', name: 'Thick Glass', icon: '🧱', description: 'Enemy attacks deal 2 less damage.' },
  secondWind: { id: 'secondWind', name: 'Second Wind', icon: '🪽', description: 'Survive one killing blow with half your HP. Used up when it saves you.' },
  philosophersStone: { id: 'philosophersStone', name: "Philosopher's Stone", icon: '💎', description: 'Your special ability is 50% stronger.' },
  deepFlask: { id: 'deepFlask', name: 'Deep Flask', icon: '🧪', description: 'Healing potions heal +1.' },
  luckyCoin: { id: 'luckyCoin', name: 'Lucky Coin', icon: '🪙', description: 'Gain 50% more gold.' },
  prism: { id: 'prism', name: 'Split Prism', icon: '🌈', description: 'Hitting a weakness deals double damage instead of +50%.' },
  fireLens: { id: 'fireLens', name: 'Ember Lens', icon: '🏮', description: 'Fire potions drop 25% more often.' },
  frostLens: { id: 'frostLens', name: 'Frost Lens', icon: '🧊', description: 'Frost potions drop 25% more often.' },
  venomLens: { id: 'venomLens', name: 'Venom Lens', icon: '🌿', description: 'Venom potions drop 25% more often.' },
  arcaneLens: { id: 'arcaneLens', name: 'Arcane Lens', icon: '✨', description: 'Arcane potions drop 25% more often.' },
  kindling: { id: 'kindling', name: 'Kindling', icon: '🪵', description: 'Fire potions also scorch every other enemy for 1 each.' },
  thornedBuckler: { id: 'thornedBuckler', name: 'Thorned Buckler', icon: '🌵', description: 'A quarter of the damage your shield blocks is thrown back at the attacker.' },
  sludgeSponge: { id: 'sludgeSponge', name: 'Sludge Sponge', icon: '🧽', description: 'Each sludge you clear deals 3 damage to your target.' },
  hourglass: { id: 'hourglass', name: 'Hourglass', icon: '⏳', description: 'Enemies start every fight 1 turn slower.' },
  manaSiphon: { id: 'manaSiphon', name: 'Mana Siphon', icon: '🔋', description: 'Each enemy you defeat charges your special bar by 3.' },
  wardingCharm: { id: 'wardingCharm', name: 'Warding Charm', icon: '📿', description: 'Start every fight with 6 extra shield.' },
  refractor: { id: 'refractor', name: 'Refractor', icon: '🔆', description: 'Potions destroyed by lasers and elixirs count double.' },
  kaleidoscope: { id: 'kaleidoscope', name: 'Kaleidoscope', icon: '🪩', description: 'Volatile potions turn rainbow and match with any potion around them.' },
  // Boss relics: only offered after beating a boss.
  miasma: { id: 'miasma', name: 'Miasma', icon: '☁️', description: 'Boss relic. Venom potions also poison every other enemy for half as much.' },
  contagion: { id: 'contagion', name: 'Contagion', icon: '🦠', description: "Boss relic. When a poisoned enemy dies, its remaining poison spreads to every other enemy." },
  overflowChalice: { id: 'overflowChalice', name: 'Overflowing Chalice', icon: '🏆', description: 'Boss relic. Healing can raise your HP up to 50% past its max. The extra fades after each fight.' },
  aegisMantle: { id: 'aegisMantle', name: 'Aegis Mantle', icon: '🧥', description: 'Boss relic. Your shield fades half as fast, so more carries over to the next turn.' },
  wellspring: { id: 'wellspring', name: 'Wellspring', icon: '⛲', description: 'Boss relic. Your special bar keeps its charge between fights.' },
  starburstCore: { id: 'starburstCore', name: 'Starburst Core', icon: '💥', description: 'Boss relic. Volatile potions (from matching 4) also fire diagonal lasers.' },
  chaosOrb: { id: 'chaosOrb', name: 'Chaos Orb', icon: '🌀', description: 'Boss relic. Matching 5 shuffles the board and hits every enemy for 8.' },
};

/** Relics only offered after a boss. They never show up in shops, events or elite rewards. */
export const BOSS_RELICS: readonly RelicId[] = [
  'miasma',
  'contagion',
  'overflowChalice',
  'aegisMantle',
  'wellspring',
  'starburstCore',
  'chaosOrb',
];

/** Relics you can own more than one of; each copy adds its bonus again. */
export const STACKABLE_RELICS: readonly RelicId[] = ['emberCore', 'runeStone', 'viperFang'];

/**
 * One-use items held in the relic bar. They never show up as rewards or random relics: the shop
 * sells them on their own, and they're used up when they go off.
 */
export const CONSUMABLE_RELICS: readonly RelicId[] = ['secondWind'];

// --- Shops -------------------------------------------------------------------------------------

export const SHOP_PRICES = {
  relic: [90, 115, 140],
  heal: 35,
  vitality: 60,
  secondWind: 75,
};

// --- Events ------------------------------------------------------------------------------------

export interface EventChoice {
  label: string;
  /** Shown under the label: the cost or risk. */
  detail: string;
}

export interface GameEvent {
  id: string;
  title: string;
  icon: string;
  text: string;
  choices: EventChoice[];
}

/** Random encounters on the map. What each choice does is in run.ts (`resolveEvent`). */
export const EVENTS: GameEvent[] = [
  {
    id: 'cauldron',
    title: 'Bubbling Cauldron',
    icon: '⚗️',
    text: 'An unattended cauldron bubbles away, giving off a sweet, strange smell.',
    choices: [
      { label: 'Drink deeply', detail: 'Half the time +8 max HP; otherwise lose 8 HP.' },
      { label: 'Bottle some to sell', detail: 'Gain 30 gold.' },
      { label: 'Leave it', detail: 'Nothing happens.' },
    ],
  },
  {
    id: 'alchemist',
    title: 'Trapped Alchemist',
    icon: '🧑‍🔬',
    text: 'An old alchemist is pinned under a fallen shelf. "Help me, and I\'ll make it worth your while!"',
    choices: [
      { label: 'Lift the shelf', detail: 'Lose 8 HP. Gain a relic.' },
      { label: 'Take their purse', detail: 'Gain 45 gold.' },
      { label: 'Walk on', detail: 'Nothing happens.' },
    ],
  },
  {
    id: 'shrine',
    title: 'Dusty Shrine',
    icon: '🕯️',
    text: 'A small shrine to a forgotten patron of brewers. A bowl waits for offerings.',
    choices: [
      { label: 'Offer 40 gold', detail: 'Heal to full HP.' },
      { label: 'Pray', detail: '+4 max HP.' },
      { label: 'Leave', detail: 'Nothing happens.' },
    ],
  },
  {
    id: 'chest',
    title: 'Ornate Chest',
    icon: '🧰',
    text: 'A gilded chest sits alone in the middle of the room. It seems to be… breathing?',
    choices: [
      { label: 'Open it', detail: 'Half the time 70 gold; otherwise it’s a mimic and you fight an elite.' },
      { label: 'Leave it', detail: 'Nothing happens.' },
    ],
  },
  {
    id: 'pool',
    title: 'Sludge Pool',
    icon: '🫧',
    text: 'Something glints at the bottom of a pool of foul-smelling sludge.',
    choices: [
      { label: 'Wade in', detail: 'Lose 12 HP. Gain a relic.' },
      { label: 'Fish with a stick', detail: 'Gain 20 gold.' },
    ],
  },
  {
    id: 'gambler',
    title: 'Ghostly Gambler',
    icon: '🎲',
    text: 'A translucent figure shuffles cards. "Care for a little wager, traveller?"',
    choices: [
      { label: 'Bet 30 gold', detail: 'Half the time win 75 gold.' },
      { label: 'Decline', detail: 'Nothing happens.' },
    ],
  },
  {
    id: 'fountain',
    title: 'Fountain of Clarity',
    icon: '⛲',
    text: 'Clear water flows from a carved stone basin, humming with power.',
    choices: [
      { label: 'Drink', detail: 'Start your next fight with your ability fully charged.' },
      { label: 'Bathe', detail: 'Heal 15 HP.' },
    ],
  },
];
