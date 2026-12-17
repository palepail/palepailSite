import { BoardRules, DropWeights, POTION_KINDS, PotionKind, Special, Step, emptyCounts } from './board';
import {
  AREAS,
  CHARACTERS,
  EVENTS,
  Element,
  EnemyTemplate,
  RELICS,
  RESIST,
  RelicId,
  SHOP_PRICES,
  STACKABLE_RELICS,
  CONSUMABLE_RELICS,
  BOSS_RELICS,
  WEAK,
} from './content';
import { AreaMap, MapNode, generateMap } from './map';
import { Rng, pick, randomInt, shuffled } from './rng';

export interface Enemy {
  uid: number;
  key: string;
  name: string;
  icon: string;
  hp: number;
  maxHp: number;
  attack: number;
  interval: number;
  /** Turns until it attacks; it attacks when this reaches 0. */
  countdown: number;
  poison: number;
  sludge: number;
  armor: number;
  weak: Element[];
  resist: Element[];
  rank: 'normal' | 'elite' | 'boss';
  /** Soaks your damage before HP (a snail's shell). Poison gets through. */
  shield: number;
  /** Shield a snail gains each time it retracts (0 for everything else). */
  shell: number;
  /** In its shell right now: it comes out to attack next time it acts. */
  shelled: boolean;
  drain: boolean;
  venom: number;
  web: number;
  ink: boolean;
  jester: boolean;
}

export interface RunState {
  /** The character, by the potion they specialize in. */
  character: PotionKind;
  /** Index into AREAS. */
  area: number;
  map: AreaMap;
  /** The map node you're on, or null before the first room of an area. */
  position: string | null;
  /** Nodes visited in this area, in order. */
  visited: string[];
  hp: number;
  maxHp: number;
  shield: number;
  mana: number;
  maxMana: number;
  gold: number;
  relics: RelicId[];
  enemies: Enemy[];
  targetUid: number;
  turns: number;
  /** Rooms entered this run, across all areas. */
  roomsReached: number;
  /** Frost potions matched toward the next freeze (see `frostThreshold`). */
  frostCharge: number;
  /** From the Fountain of Clarity or a Charged Crystal: start the next fight fully charged. */
  chargedNextFight: boolean;
  /** From a Barrier Flask: extra shield at the start of the next fight. */
  shieldNextFight: number;
  /** Poison on you (from toads and moths): it hurts each enemy turn, 1 less each time. */
  poison: number;
}

export type FightKind = 'fight' | 'elite' | 'boss';

export interface Hit {
  uid: number;
  damage: number;
  killed: boolean;
  /** How the enemy took it: 'weak' for a weakness, 'resist' for a resistance. */
  affinity?: 'weak' | 'resist';
  /** Damage its shell soaked up. */
  blocked?: number;
}

/** What one swap did, for the HUD. */
export interface TurnResult {
  hits: Hit[];
  healed: number;
  shielded: number;
  mana: number;
  poisoned: number;
  delayed: number;
  /** How many times frost froze the target this turn. */
  freezes: number;
  /** The best cascade reached (1 = no cascade). */
  combo: number;
  /** Poison put on enemies other than the target (Miasma, Contagion). */
  spread: { uid: number; amount: number }[];
}

export interface AbilityResult {
  hits: Hit[];
  poisoned: { uid: number; amount: number }[];
  delayed: number;
  healed: number;
  /** Poison spread by Contagion from enemies the ability killed. */
  spread: { uid: number; amount: number }[];
}

export type EnemyEvent =
  | { type: 'poison'; uid: number; damage: number; killed: boolean }
  | {
      type: 'attack';
      uid: number;
      damage: number;
      blocked: number;
      sludge: number;
      reflected: number;
      /** HP the attacker healed by draining you. */
      drained: number;
      /** Poison it put on you. */
      venom: number;
      /** Potions it webs. */
      web: number;
      /** It splats ink on the board. */
      ink: boolean;
    }
  | { type: 'shell'; uid: number; amount: number }
  | { type: 'jester'; uid: number }
  | { type: 'playerPoison'; damage: number }
  | { type: 'secondWind'; hp: number }
  | { type: 'contagion'; uid: number; amount: number; to: number[] }
  | { type: 'fade'; amount: number };

/** Shield left over at the end of each enemy turn loses this share (half with the Aegis Mantle). */
export const SHIELD_FADE = 0.2;

/** The most HP you can heal to: past max with the Overflowing Chalice. */
export const hpCap = (state: RunState) => (has(state, 'overflowChalice') ? Math.floor(state.maxHp * 1.5) : state.maxHp);

/** Board rule changes from relics. */
export function boardRules(state: RunState): BoardRules {
  return {
    diagonalLasers: has(state, 'starburstCore'),
    shuffleOnFive: has(state, 'chaosOrb'),
    wildVolatiles: has(state, 'kaleidoscope'),
  };
}

/** Damage Chaos Orb deals to every enemy when matching 5 shuffles the board. */
export const CHAOS_DAMAGE = 8;

export type Reward =
  | { type: 'relic'; relic: RelicId }
  | { type: 'heal'; amount: number }
  | { type: 'vitality'; amount: number }
  | { type: 'gold'; amount: number }
  /** Start the next fight with your ability ready. */
  | { type: 'charge' }
  /** Start the next fight with extra shield. */
  | { type: 'barrier'; amount: number }
  /** Your ability needs this much less charge (for the rest of the run). */
  | { type: 'focus'; amount: number };

/** The ability can't get cheaper than this much charge. */
export const MIN_MAX_MANA = 8;

export interface ShopItem {
  id: string;
  reward: Reward;
  price: number;
  sold: boolean;
}

export interface EventOutcome {
  text: string;
  /** Some choices lead into a fight. */
  fight?: FightKind;
}

export const MAX_MANA = 12;
const HP_SCALE = [1.3, 2.3, 2.8];
const ATTACK_SCALE = [1, 1.5, 1.75];

let nextUid = 1;

export function newRun(character: PotionKind, rng: Rng): RunState {
  const hp = CHARACTERS[character].hp;
  return {
    character,
    area: 0,
    map: generateMap(rng),
    position: null,
    visited: [],
    hp,
    maxHp: hp,
    shield: 0,
    mana: 0,
    maxMana: MAX_MANA,
    gold: 25,
    relics: [],
    enemies: [],
    targetUid: 0,
    turns: 0,
    roomsReached: 0,
    chargedNextFight: false,
    shieldNextFight: 0,
    poison: 0,
    frostCharge: 0,
  };
}

export const alive = (state: RunState) => state.enemies.filter((e) => e.hp > 0);
export const has = (state: RunState, relic: RelicId) => state.relics.includes(relic);
/** Copies owned of a relic (stackable relics can be owned more than once). */
export const count = (state: RunState, relic: RelicId) => state.relics.filter((r) => r === relic).length;
export const won = (state: RunState) => state.enemies.length > 0 && alive(state).length === 0;
export const lost = (state: RunState) => state.hp <= 0;
export const isLastArea = (state: RunState) => state.area === AREAS.length - 1;

/** Moves to a room on the map. */
export function enter(state: RunState, node: MapNode): void {
  state.position = node.id;
  state.visited.push(node.id);
  state.roomsReached++;
}

export function currentNode(state: RunState): MapNode | undefined {
  return state.map.nodes.find((n) => n.id === state.position);
}

/** The enemy your potions hit: the chosen one, or the first still standing. */
export function target(state: RunState): Enemy | undefined {
  return alive(state).find((e) => e.uid === state.targetUid) ?? alive(state)[0];
}

// --- Fights ------------------------------------------------------------------------------------

/** Sets up a fight in the current room. Enemies get tougher by area and by how deep you are. */
export function startFight(state: RunState, kind: FightKind, rng: Rng): void {
  const area = AREAS[state.area];
  const row = currentNode(state)?.row ?? 0;
  let templates: EnemyTemplate[];
  if (kind === 'boss') {
    templates = [pick(rng, area.bosses)];
  } else if (kind === 'elite') {
    templates = [pick(rng, area.elites)];
    if (state.area === 2) templates.push(pick(rng, area.enemies));
  } else {
    const count = state.area === 0 ? (row <= 1 ? 1 : 1 + randomInt(rng, 2)) : state.area === 1 ? 2 : 2 + randomInt(rng, 2);
    templates = Array.from({ length: count }, () => pick(rng, area.enemies));
  }
  const rowScale = 1 + 0.06 * row;
  const slower = has(state, 'hourglass') ? 1 : 0;
  state.enemies = templates.map((template, i) => {
    const hp = Math.round(template.hp * HP_SCALE[state.area] * rowScale);
    const rank = kind === 'boss' ? 'boss' : kind === 'elite' && i === 0 ? 'elite' : 'normal';
    return {
      uid: nextUid++,
      key: template.key,
      name: template.name,
      icon: template.icon,
      hp,
      maxHp: hp,
      attack: Math.round(template.attack * ATTACK_SCALE[state.area] * rowScale),
      interval: template.interval,
      // Stagger groups so they don't all strike on the same turn.
      countdown: template.interval + (i % 2) + slower,
      poison: 0,
      sludge: template.sludge ?? 0,
      armor: template.armor ?? 0,
      weak: template.weak ?? [],
      resist: template.resist ?? [],
      rank,
      shield: 0,
      shell: Math.round((template.shell ?? 0) * ATTACK_SCALE[state.area]),
      shelled: false,
      drain: !!template.drain,
      venom: Math.round((template.venom ?? 0) * ATTACK_SCALE[state.area]),
      web: template.web ?? 0,
      ink: !!template.ink,
      jester: !!template.jester,
    };
  });
  state.targetUid = state.enemies[0].uid;
  state.shield =
    (state.character === 'ward' ? 10 : state.character === 'frost' ? 8 : 0) +
    state.shieldNextFight +
    (has(state, 'wardingCharm') ? 6 : 0);
  // The Wellspring keeps whatever charge you ended the last fight with.
  state.mana = state.chargedNextFight ? state.maxMana : has(state, 'wellspring') ? Math.min(state.mana, state.maxMana) : 0;
  state.frostCharge = 0;
  state.chargedNextFight = false;
  state.shieldNextFight = 0;
  state.poison = 0;
}

/** How hard an element hits an enemy: more against a weakness, less against a resistance. */
export function affinity(state: RunState, enemy: Enemy, element: Element): { multiplier: number; kind?: 'weak' | 'resist' } {
  if (enemy.weak.includes(element)) return { multiplier: has(state, 'prism') ? 2 : WEAK, kind: 'weak' };
  if (enemy.resist.includes(element)) return { multiplier: RESIST, kind: 'resist' };
  return { multiplier: 1 };
}

/** Each character's own element drops this much more often. */
export const SIGNATURE_DROP_BONUS = 0.2;
/** A lens relic makes its element drop this much more often. */
export const LENS_DROP_BONUS = 0.25;

const LENSES: Record<Element, RelicId> = {
  fire: 'fireLens',
  frost: 'frostLens',
  venom: 'venomLens',
  arcane: 'arcaneLens',
};

/** How often each potion drops onto the board: the character's element and lenses raise it. */
export function dropWeights(state: RunState): DropWeights {
  const weights: DropWeights = {};
  for (const kind of POTION_KINDS) {
    const lens = LENSES[kind as Element];
    weights[kind] =
      1 + (state.character === kind ? SIGNATURE_DROP_BONUS : 0) + (lens && has(state, lens) ? LENS_DROP_BONUS : 0);
  }
  return weights;
}

/** Frost potions needed to freeze the target: fewer for the Cryomancer. */
export function frostThreshold(state: RunState): number {
  return state.character === 'frost' ? 4 : 6;
}

/** Damage per potion for each damaging element, for this character and relics. */
export function potionDamage(state: RunState): Record<'fire' | 'frost' | 'arcane', number> {
  return {
    fire: (state.character === 'fire' ? 5 : 3) + count(state, 'emberCore'),
    frost: state.character === 'frost' ? 2 : 1,
    arcane: (state.character === 'arcane' ? 3 : 2) + count(state, 'runeStone'),
  };
}

/**
 * Applies a swap's potions. Each cascade multiplies what its potions do: +25% per cascade
 * (+50% with the Cascade Charm). Damage uses the target's weaknesses and resistances.
 */
export function playerTurn(state: RunState, steps: Step[]): TurnResult {
  state.turns++;
  const perCascade = has(state, 'cascadeCharm') ? 0.5 : 0.25;
  const weighted = emptyCounts();
  let frostPotions = 0;
  const triggered: Special[] = [];
  let sludgeCleared = 0;
  let chaos = false;
  for (const step of steps) {
    const multiplier = 1 + perCascade * (step.combo - 1);
    for (const kind of POTION_KINDS) weighted[kind] += step.counts[kind] * multiplier;
    frostPotions += step.counts.frost;
    triggered.push(...step.triggered);
    for (const { tile, cause } of step.cleared) {
      if (tile.kind === 'sludge') sludgeCleared++;
      // Refractor: potions taken by lasers and elixirs count twice.
      else if (has(state, 'refractor') && (cause === 'volatile' || cause === 'elixir')) weighted[tile.kind] += multiplier;
    }
    if (step.upgraded.some((u) => u.tile.special === 'elixir')) chaos = true;
  }

  const result: TurnResult = {
    hits: [],
    healed: 0,
    shielded: 0,
    mana: 0,
    poisoned: 0,
    delayed: 0,
    freezes: 0,
    combo: steps.reduce((best, step) => Math.max(best, step.combo), 1),
    spread: [],
  };

  // Direct damage goes to the target; anything past its last HP carries on to the next enemy.
  const first = target(state);
  if (first) {
    const each = potionDamage(state);
    let best: Hit['affinity'];
    let damage = 0;
    for (const element of ['fire', 'frost', 'arcane'] as const) {
      if (!weighted[element]) continue;
      const { multiplier, kind } = affinity(state, first, element);
      damage += weighted[element] * each[element] * multiplier;
      if (kind === 'weak' || (kind === 'resist' && !best)) best = kind;
    }
    damage = Math.max(0, Math.round(damage) - first.armor);
    for (const enemy of [first, ...alive(state).filter((e) => e !== first)]) {
      if (damage <= 0) break;
      const blocked = Math.min(enemy.shield, damage);
      enemy.shield -= blocked;
      damage -= blocked;
      const dealt = Math.min(enemy.hp, damage);
      enemy.hp -= dealt;
      damage -= dealt;
      result.hits.push({
        uid: enemy.uid,
        damage: dealt,
        killed: enemy.hp <= 0,
        affinity: enemy === first ? best : undefined,
        ...(blocked ? { blocked } : {}),
      });
    }
  }

  if (has(state, 'volatileGlove') && triggered.length) {
    for (const enemy of alive(state)) dealDamage(result.hits, enemy, 4 * triggered.length);
  }
  if (has(state, 'kindling') && weighted.fire && first) {
    const scorch = Math.round(weighted.fire);
    for (const enemy of alive(state).filter((e) => e !== first)) {
      dealDamage(result.hits, enemy, Math.round(scorch * affinity(state, enemy, 'fire').multiplier));
    }
  }
  if (has(state, 'sludgeSponge') && sludgeCleared && target(state)) dealDamage(result.hits, target(state)!, 3 * sludgeCleared);
  if (has(state, 'chaosOrb') && chaos) {
    for (const enemy of alive(state)) dealDamage(result.hits, enemy, CHAOS_DAMAGE);
  }

  const stillTarget = target(state);
  if (stillTarget) {
    const perPotion = (state.character === 'venom' ? 2 : 1) + count(state, 'viperFang');
    result.poisoned = Math.round(weighted.venom * perPotion * affinity(state, stillTarget, 'venom').multiplier);
    stillTarget.poison += result.poisoned;
    // Miasma: the cloud reaches every other enemy at half strength.
    if (has(state, 'miasma') && weighted.venom) {
      for (const enemy of alive(state).filter((e) => e !== stillTarget)) {
        const amount = Math.floor((weighted.venom * perPotion * affinity(state, enemy, 'venom').multiplier) / 2);
        if (amount <= 0) continue;
        enemy.poison += amount;
        result.spread.push({ uid: enemy.uid, amount });
      }
    }
    // Frost builds toward a freeze, like a small special: every few frost potions delay the
    // target's attack.
    state.frostCharge += frostPotions;
    const threshold = frostThreshold(state);
    result.freezes = Math.floor(state.frostCharge / threshold);
    state.frostCharge %= threshold;
    if (result.freezes) {
      const each = 1 + (has(state, 'frostCrown') ? 1 : 0) - (stillTarget.resist.includes('frost') ? 1 : 0);
      result.delayed = Math.max(0, result.freezes * each);
      stillTarget.countdown += result.delayed;
    }
  }

  const dealtTotal = result.hits.reduce((sum, hit) => sum + hit.damage, 0);
  const healEach =
    2 + (state.character === 'venom' ? 1 : 0) + (state.character === 'heal' ? 2 : 0) + (has(state, 'deepFlask') ? 1 : 0);
  const heal = Math.round(weighted.heal * healEach) + (has(state, 'vampiricVial') ? Math.floor(dealtTotal / 5) : 0);
  result.healed = Math.max(0, Math.min(heal, hpCap(state) - state.hp));
  state.hp += result.healed;
  const wardEach = 2 + (has(state, 'bulwark') ? 1 : 0) + (state.character === 'ward' ? 1 : 0);
  const fromWard = Math.round(weighted.ward * wardEach);
  // Half the Apothecary's healing past full HP becomes shield, but only up to half her max HP.
  const overheal =
    state.character === 'heal'
      ? Math.max(0, Math.min(Math.floor((heal - result.healed) / 2), Math.floor(state.maxHp / 2) - state.shield - fromWard))
      : 0;
  result.shielded = fromWard + overheal;
  // Shield never goes above max HP.
  result.shielded = Math.max(0, Math.min(result.shielded, state.maxHp - state.shield));
  state.shield += result.shielded;
  const charge = (state.character === 'arcane' ? 2 : 1) * (has(state, 'manaPrism') ? 1.5 : 1);
  const siphon = has(state, 'manaSiphon') ? 3 * result.hits.filter((h) => h.killed).length : 0;
  result.mana = Math.min(Math.round(weighted.arcane * charge) + siphon, state.maxMana - state.mana);
  state.mana += result.mana;
  result.spread.push(...spreadContagion(state).flatMap((c) => c.to.map((uid) => ({ uid, amount: c.amount }))));
  return result;
}

/**
 * Contagion: an enemy that died while poisoned passes its remaining poison to every other
 * living enemy. Returns what spread, from whom, to whom.
 */
function spreadContagion(state: RunState): { uid: number; amount: number; to: number[] }[] {
  if (!has(state, 'contagion')) return [];
  const spread: { uid: number; amount: number; to: number[] }[] = [];
  for (const dead of state.enemies.filter((e) => e.hp <= 0 && e.poison > 0)) {
    const others = alive(state);
    const amount = dead.poison;
    dead.poison = 0;
    if (!others.length) continue;
    for (const enemy of others) enemy.poison += amount;
    spread.push({ uid: dead.uid, amount, to: others.map((e) => e.uid) });
  }
  return spread;
}

function dealDamage(hits: Hit[], enemy: Enemy, amount: number, affinityKind?: Hit['affinity']): void {
  // A shell soaks damage first.
  const blocked = Math.min(enemy.shield, amount);
  enemy.shield -= blocked;
  const dealt = Math.min(enemy.hp, amount - blocked);
  enemy.hp -= dealt;
  const hit = hits.find((h) => h.uid === enemy.uid);
  if (hit) {
    hit.damage += dealt;
    hit.killed ||= enemy.hp <= 0;
    if (blocked) hit.blocked = (hit.blocked ?? 0) + blocked;
  } else {
    hits.push({ uid: enemy.uid, damage: dealt, killed: enemy.hp <= 0, affinity: affinityKind, ...(blocked ? { blocked } : {}) });
  }
}

// --- Abilities ---------------------------------------------------------------------------------

export function abilityReady(state: RunState): boolean {
  return state.mana >= state.maxMana && alive(state).length > 0;
}

/** The ability's power: it grows with the area. Shield Bash also adds your current shield. */
export function abilityPower(state: RunState): number {
  const base = { fire: 26, frost: 9, venom: 9, arcane: 14, heal: 18, ward: 8 }[state.character];
  const growth = { fire: 12, frost: 4, venom: 5, arcane: 6, heal: 7, ward: 4 }[state.character];
  const power = Math.round((base + growth * state.area) * (has(state, 'philosophersStone') ? 1.5 : 1));
  return state.character === 'ward' ? power + state.shield : power;
}

/** Uses the character's special ability. It doesn't use up your turn. */
export function useAbility(state: RunState): AbilityResult {
  const result: AbilityResult = { hits: [], poisoned: [], delayed: 0, healed: 0, spread: [] };
  if (!abilityReady(state)) return result;
  state.mana = 0;
  const power = abilityPower(state);
  const strike = (enemy: Enemy, amount: number, element?: Element) => {
    const { multiplier, kind } = element ? affinity(state, enemy, element) : { multiplier: 1, kind: undefined };
    dealDamage(result.hits, enemy, Math.round(amount * multiplier), kind);
  };
  switch (state.character) {
    case 'fire': {
      const enemy = target(state);
      if (enemy) strike(enemy, power, 'fire');
      break;
    }
    case 'frost':
      for (const enemy of alive(state)) {
        strike(enemy, power, 'frost');
        if (enemy.hp > 0) enemy.countdown += 2;
      }
      result.delayed = 2;
      break;
    case 'venom':
      for (const enemy of alive(state)) {
        const amount = Math.round(power * affinity(state, enemy, 'venom').multiplier);
        enemy.poison += amount;
        result.poisoned.push({ uid: enemy.uid, amount });
      }
      break;
    case 'arcane':
      for (const enemy of alive(state)) strike(enemy, power, 'arcane');
      break;
    case 'heal':
      result.healed = Math.max(0, Math.min(power, hpCap(state) - state.hp));
      state.hp += result.healed;
      for (const enemy of alive(state)) strike(enemy, Math.round(power / 2));
      break;
    case 'ward': {
      const enemy = target(state);
      if (enemy) strike(enemy, power);
      state.shield = Math.floor(state.shield / 2);
      break;
    }
  }
  result.spread = spreadContagion(state).flatMap((c) => c.to.map((uid) => ({ uid, amount: c.amount })));
  if (!alive(state).some((e) => e.uid === state.targetUid)) state.targetUid = alive(state)[0]?.uid ?? 0;
  return result;
}

/**
 * The enemies' turn: poison ticks, every countdown goes down by one, and enemies at 0 attack
 * (shield blocks first) and reset their countdown.
 */
export function enemyTurn(state: RunState): EnemyEvent[] {
  const events: EnemyEvent[] = [];
  // Your own poison hurts first, ignoring shield.
  if (state.poison > 0) {
    const damage = state.poison;
    state.hp -= damage;
    state.poison--;
    events.push({ type: 'playerPoison', damage });
    saveWithSecondWind(state, events);
    if (state.hp <= 0) return events;
  }
  for (const enemy of alive(state)) {
    if (enemy.poison > 0) {
      const dealt = Math.min(enemy.hp, enemy.poison);
      enemy.hp -= dealt;
      enemy.poison--;
      events.push({ type: 'poison', uid: enemy.uid, damage: dealt, killed: enemy.hp <= 0 });
      if (enemy.hp <= 0) {
        for (const c of spreadContagion(state)) events.push({ type: 'contagion', ...c });
        continue;
      }
    }
    enemy.countdown--;
    if (enemy.countdown > 0) continue;
    enemy.countdown = enemy.interval;
    // The Jester plays your board instead of attacking (see `jesterPlay`).
    if (enemy.jester) {
      events.push({ type: 'jester', uid: enemy.uid });
      continue;
    }
    // Snails alternate: retract into the shell, then come out to attack.
    if (enemy.shell && !enemy.shelled) {
      enemy.shelled = true;
      enemy.shield = enemy.shell;
      events.push({ type: 'shell', uid: enemy.uid, amount: enemy.shell });
      continue;
    }
    if (enemy.shelled) {
      enemy.shelled = false;
      enemy.shield = 0;
    }
    const damage = Math.max(0, enemy.attack - (has(state, 'thickGlass') ? 2 : 0));
    const blocked = Math.min(state.shield, damage);
    state.shield -= blocked;
    state.hp -= damage - blocked;
    // Vampires heal by what gets through; venom only takes if the bite does.
    const drained = enemy.drain ? Math.min(enemy.maxHp - enemy.hp, damage - blocked) : 0;
    enemy.hp += drained;
    const venom = damage - blocked > 0 ? enemy.venom : 0;
    state.poison += venom;
    // The Warden's shield throws half of what it blocks back at the attacker.
    const reflectShare = (state.character === 'ward' ? 0.5 : 0) + (has(state, 'thornedBuckler') ? 0.25 : 0);
    const reflected = Math.min(enemy.hp, Math.ceil(blocked * reflectShare));
    enemy.hp -= reflected;
    events.push({
      type: 'attack',
      uid: enemy.uid,
      damage: damage - blocked,
      blocked,
      sludge: enemy.sludge,
      reflected,
      drained,
      venom,
      web: enemy.web,
      ink: enemy.ink,
    });
    saveWithSecondWind(state, events);
    if (state.hp <= 0) break;
  }
  // Enemies killed by reflected blows spread their poison too.
  for (const c of spreadContagion(state)) events.push({ type: 'contagion', ...c });
  // Shield fades a little each turn, so it has to be kept up rather than stockpiled.
  const fade = Math.ceil(state.shield * SHIELD_FADE * (has(state, 'aegisMantle') ? 0.5 : 1));
  if (fade > 0 && state.hp > 0) {
    state.shield -= fade;
    events.push({ type: 'fade', amount: fade });
  }
  if (!alive(state).some((e) => e.uid === state.targetUid)) state.targetUid = alive(state)[0]?.uid ?? 0;
  return events;
}

/** Second Wind: one use, spent the moment it saves you. */
function saveWithSecondWind(state: RunState, events: EnemyEvent[]): void {
  if (state.hp > 0 || !has(state, 'secondWind')) return;
  state.relics.splice(state.relics.indexOf('secondWind'), 1);
  state.hp = Math.ceil(state.maxHp / 2);
  events.push({ type: 'secondWind', hp: state.hp });
}

/** What the Jester's swap did to you and to itself. */
export interface JesterResult {
  damage: number;
  blocked: number;
  healed: number;
  shielded: number;
  poisoned: number;
  secondWind: boolean;
}

/**
 * The Jester's turn on your board: the potions it matches work for it. Fire, frost and arcane hit
 * you (shield blocks), venom poisons you, healing heals it and ward shields it. Cascades count
 * like yours, and it all grows with the area.
 */
export function jesterPlay(state: RunState, uid: number, steps: Step[]): JesterResult {
  const jester = state.enemies.find((e) => e.uid === uid);
  const result: JesterResult = { damage: 0, blocked: 0, healed: 0, shielded: 0, poisoned: 0, secondWind: false };
  if (!jester) return result;
  const scale = ATTACK_SCALE[state.area];
  const weighted = emptyCounts();
  for (const step of steps) {
    const multiplier = 1 + 0.25 * (step.combo - 1);
    for (const kind of POTION_KINDS) weighted[kind] += step.counts[kind] * multiplier;
  }
  const damage = Math.round((weighted.fire * 3 + weighted.frost + weighted.arcane * 2) * scale);
  result.blocked = Math.min(state.shield, damage);
  state.shield -= result.blocked;
  result.damage = damage - result.blocked;
  state.hp -= result.damage;
  result.poisoned = Math.round(weighted.venom * scale);
  state.poison += result.poisoned;
  result.healed = Math.min(jester.maxHp - jester.hp, Math.round(weighted.heal * 2 * scale));
  jester.hp += result.healed;
  result.shielded = Math.round(weighted.ward * 2 * scale);
  jester.shield += result.shielded;
  const events: EnemyEvent[] = [];
  saveWithSecondWind(state, events);
  result.secondWind = events.length > 0;
  return result;
}

// --- Rewards, shops, rests and events ----------------------------------------------------------

export function gainGold(state: RunState, amount: number): number {
  const gained = Math.round(amount * (has(state, 'luckyCoin') ? 1.5 : 1));
  state.gold += gained;
  return gained;
}

/**
 * Relics that can still be found in shops, events and elite rewards: ones you don't own, plus
 * stackable ones. Never one-use items or boss relics.
 */
function unownedRelics(state: RunState, rng: Rng): RelicId[] {
  return shuffled(
    rng,
    (Object.keys(RELICS) as RelicId[]).filter(
      (id) =>
        !CONSUMABLE_RELICS.includes(id) &&
        !BOSS_RELICS.includes(id) &&
        (STACKABLE_RELICS.includes(id) || !has(state, id)),
    ),
  );
}

/** Boss relics you don't have yet. */
function unownedBossRelics(state: RunState, rng: Rng): RelicId[] {
  return shuffled(rng, BOSS_RELICS.filter((id) => !has(state, id)));
}

/** Ends a won fight: gold, and three rewards to choose from. Elites and bosses offer relics. */
export function finishFight(state: RunState, kind: FightKind, rng: Rng): { gold: number; choices: Reward[] } {
  state.shield = 0;
  state.poison = 0;
  state.enemies = [];
  // Extra HP from the Overflowing Chalice only lasts the fight.
  state.hp = Math.min(state.hp, state.maxHp);
  if (!has(state, 'wellspring')) state.mana = 0;
  const gold = gainGold(state, kind === 'boss' ? 60 : kind === 'elite' ? 25 + randomInt(rng, 12) : 8 + randomInt(rng, 7) + 3 * state.area);
  const asRelic = (relic: RelicId): Reward => ({ type: 'relic', relic });
  let choices: Reward[];
  if (kind === 'fight') {
    // Regular fights: minor rewards only.
    choices = shuffled(rng, fightBoons(state)).slice(0, 3);
  } else if (kind === 'elite') {
    // Mini-bosses: one random relic.
    choices = unownedRelics(state, rng).slice(0, 1).map(asRelic);
  } else {
    // Bosses: a choice of boss relics (normal relics once you have them all).
    const bossRelics = unownedBossRelics(state, rng).slice(0, 3);
    choices = [...bossRelics, ...unownedRelics(state, rng)].slice(0, 3).map(asRelic);
  }
  if (choices.length === 0) choices.push({ type: 'gold', amount: 40 + 10 * state.area });
  return { gold, choices };
}

/** The non-relic rewards a normal fight can offer (no healing: that comes from rests and shops). */
function fightBoons(state: RunState): Reward[] {
  const boons: Reward[] = [
    { type: 'vitality', amount: 4 },
    { type: 'gold', amount: 20 + 10 * state.area },
    { type: 'barrier', amount: 8 + 4 * state.area },
  ];
  if (!state.chargedNextFight) boons.push({ type: 'charge' });
  if (state.maxMana > MIN_MAX_MANA) boons.push({ type: 'focus', amount: 1 });
  return boons;
}

export function claim(state: RunState, reward: Reward): void {
  switch (reward.type) {
    case 'relic':
      if (STACKABLE_RELICS.includes(reward.relic) || !has(state, reward.relic)) state.relics.push(reward.relic);
      break;
    case 'heal':
      state.hp = Math.min(state.maxHp, state.hp + reward.amount);
      break;
    case 'vitality':
      state.maxHp += reward.amount;
      state.hp += reward.amount;
      break;
    case 'gold':
      gainGold(state, reward.amount);
      break;
    case 'charge':
      state.chargedNextFight = true;
      break;
    case 'barrier':
      state.shieldNextFight += reward.amount;
      break;
    case 'focus':
      state.maxMana = Math.max(MIN_MAX_MANA, state.maxMana - reward.amount);
      break;
  }
}

/** After a boss: on to the next area with a new map, healed halfway. */
export function nextArea(state: RunState, rng: Rng): void {
  state.area++;
  state.map = generateMap(rng);
  state.position = null;
  state.visited = [];
  state.hp = Math.min(state.maxHp, state.hp + Math.round(state.maxHp * 0.5));
}

export function shopStock(state: RunState, rng: Rng): ShopItem[] {
  const relics = unownedRelics(state, rng).slice(0, 3);
  const items: ShopItem[] = relics.map((relic, i) => ({
    id: `relic-${relic}`,
    reward: { type: 'relic', relic },
    price: SHOP_PRICES.relic[i] + 15 * state.area,
    sold: false,
  }));
  items.push({ id: 'heal', reward: { type: 'heal', amount: Math.round(state.maxHp * 0.4) }, price: SHOP_PRICES.heal, sold: false });
  items.push({ id: 'vitality', reward: { type: 'vitality', amount: 8 }, price: SHOP_PRICES.vitality, sold: false });
  if (!has(state, 'secondWind')) {
    items.push({ id: 'secondWind', reward: { type: 'relic', relic: 'secondWind' }, price: SHOP_PRICES.secondWind, sold: false });
  }
  return items;
}

export function buy(state: RunState, item: ShopItem): boolean {
  if (item.sold || state.gold < item.price) return false;
  state.gold -= item.price;
  item.sold = true;
  claim(state, item.reward);
  return true;
}

export type RestChoice = 'sleep' | 'train';

export function rest(state: RunState, choice: RestChoice): string {
  if (choice === 'sleep') {
    const healed = Math.min(state.maxHp - state.hp, Math.round(state.maxHp * 0.35));
    state.hp += healed;
    return `You rest and recover ${healed} HP.`;
  }
  state.maxHp += 6;
  state.hp += 6;
  return 'You train hard: +6 max HP.';
}

export function pickEvent(rng: Rng) {
  return pick(rng, EVENTS);
}

/** What an event choice does. Choices match the order in content.ts. */
export function resolveEvent(state: RunState, eventId: string, choice: number, rng: Rng): EventOutcome {
  const coin = () => rng() < 0.5;
  const hurt = (amount: number) => {
    state.hp = Math.max(1, state.hp - amount);
  };
  const relic = () => {
    const found = unownedRelics(state, rng)[0];
    if (!found) {
      gainGold(state, 50);
      return 'a pile of gold instead';
    }
    state.relics.push(found);
    return `the ${RELICS[found].name}`;
  };
  switch (`${eventId}:${choice}`) {
    case 'cauldron:0':
      if (coin()) {
        state.maxHp += 8;
        state.hp += 8;
        return { text: 'It tastes of starlight. +8 max HP!' };
      }
      hurt(8);
      return { text: 'It burns going down. You lose 8 HP.' };
    case 'cauldron:1':
      return { text: `You sell the bottles for ${gainGold(state, 30)} gold.` };
    case 'alchemist:0':
      hurt(8);
      return { text: `The shelf is heavy (−8 HP), but the grateful alchemist gives you ${relic()}.` };
    case 'alchemist:1':
      return { text: `You take ${gainGold(state, 45)} gold and leave them to it.` };
    case 'shrine:0':
      if (state.gold < 40) return { text: "You don't have enough gold. Nothing happens." };
      state.gold -= 40;
      state.hp = state.maxHp;
      return { text: 'Warmth floods through you. You are fully healed.' };
    case 'shrine:1':
      state.maxHp += 4;
      state.hp += 4;
      return { text: 'You feel a little sturdier. +4 max HP.' };
    case 'chest:0':
      if (coin()) return { text: `The chest is full of coins: ${gainGold(state, 70)} gold!` };
      return { text: 'The chest bares its teeth. It’s a mimic!', fight: 'elite' };
    case 'pool:0':
      hurt(12);
      return { text: `You come out filthy (−12 HP), holding ${relic()}.` };
    case 'pool:1':
      return { text: `You fish out ${gainGold(state, 20)} gold.` };
    case 'gambler:0':
      if (state.gold < 30) return { text: '"No coin, no game," the ghost sighs.' };
      state.gold -= 30;
      if (coin()) return { text: `You win! The ghost pays out ${gainGold(state, 75)} gold.` };
      return { text: 'You lose. The ghost cackles and fades away with your 30 gold.' };
    case 'fountain:0':
      state.chargedNextFight = true;
      return { text: 'Power hums in your veins. Your ability will be ready at the start of the next fight.' };
    case 'fountain:1': {
      const healed = Math.min(15, state.maxHp - state.hp);
      state.hp += healed;
      return { text: `The water is refreshing. You heal ${healed} HP.` };
    }
    default:
      return { text: 'You move on.' };
  }
}

/** How a reward is shown on cards and shelves. */
export function describeReward(reward: Reward): { icon: string; art: string; name: string; text: string } {
  switch (reward.type) {
    case 'relic': {
      const relic = RELICS[reward.relic];
      return { icon: relic.icon, art: `relics/${relic.id}`, name: relic.name, text: relic.description };
    }
    case 'heal':
      return { icon: '💗', art: 'rewards/heal', name: 'Healing draught', text: `Heal ${reward.amount} HP.` };
    case 'vitality':
      return { icon: '❤️', art: 'rewards/vitality', name: 'Vitality tonic', text: `+${reward.amount} max HP.` };
    case 'gold':
      return { icon: '🪙', art: 'rewards/gold', name: 'Coin purse', text: `${reward.amount} gold.` };
    case 'charge':
      return { icon: '⚡', art: 'rewards/charge', name: 'Charged Crystal', text: 'Start your next fight with your ability ready.' };
    case 'barrier':
      return { icon: '🫧', art: 'rewards/barrier', name: 'Barrier Flask', text: `Start your next fight with +${reward.amount} shield.` };
    case 'focus':
      return {
        icon: '🎯',
        art: 'rewards/focus',
        name: 'Focus Rune',
        text: `Your ability needs ${reward.amount} less charge for the rest of the run.`,
      };
  }
}
