import { DropWeights, POTION_KINDS, PotionKind, Special, Step, emptyCounts } from './board';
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
}

export type FightKind = 'fight' | 'elite' | 'boss';

export interface Hit {
  uid: number;
  damage: number;
  killed: boolean;
  /** How the enemy took it: 'weak' for a weakness, 'resist' for a resistance. */
  affinity?: 'weak' | 'resist';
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
}

export interface AbilityResult {
  hits: Hit[];
  poisoned: { uid: number; amount: number }[];
  delayed: number;
  healed: number;
}

export type EnemyEvent =
  | { type: 'poison'; uid: number; damage: number; killed: boolean }
  | { type: 'attack'; uid: number; damage: number; blocked: number; sludge: number; reflected: number }
  | { type: 'secondWind'; hp: number }
  | { type: 'fade'; amount: number };

/** Shield left over at the end of each enemy turn loses this share. */
export const SHIELD_FADE = 0.2;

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
    templates = [area.boss];
  } else if (kind === 'elite') {
    templates = [pick(rng, area.elites)];
    if (state.area === 2) templates.push(pick(rng, area.enemies));
  } else {
    const count = state.area === 0 ? (row <= 1 ? 1 : 1 + randomInt(rng, 2)) : state.area === 1 ? 2 : 2 + randomInt(rng, 2);
    templates = Array.from({ length: count }, () => pick(rng, area.enemies));
  }
  const rowScale = 1 + 0.06 * row;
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
      countdown: template.interval + (i % 2),
      poison: 0,
      sludge: template.sludge ?? 0,
      armor: template.armor ?? 0,
      weak: template.weak ?? [],
      resist: template.resist ?? [],
      rank,
    };
  });
  state.targetUid = state.enemies[0].uid;
  state.shield = (state.character === 'ward' ? 10 : state.character === 'frost' ? 8 : 0) + state.shieldNextFight;
  state.mana = state.chargedNextFight ? state.maxMana : 0;
  state.frostCharge = 0;
  state.chargedNextFight = false;
  state.shieldNextFight = 0;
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
  for (const step of steps) {
    const multiplier = 1 + perCascade * (step.combo - 1);
    for (const kind of POTION_KINDS) weighted[kind] += step.counts[kind] * multiplier;
    frostPotions += step.counts.frost;
    triggered.push(...step.triggered);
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
      const dealt = Math.min(enemy.hp, damage);
      enemy.hp -= dealt;
      damage -= dealt;
      result.hits.push({ uid: enemy.uid, damage: dealt, killed: enemy.hp <= 0, affinity: enemy === first ? best : undefined });
    }
  }

  if (has(state, 'volatileGlove') && triggered.length) {
    for (const enemy of alive(state)) dealDamage(result.hits, enemy, 4 * triggered.length);
  }

  const stillTarget = target(state);
  if (stillTarget) {
    const perPotion = (state.character === 'venom' ? 2 : 1) + count(state, 'viperFang');
    result.poisoned = Math.round(weighted.venom * perPotion * affinity(state, stillTarget, 'venom').multiplier);
    stillTarget.poison += result.poisoned;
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
  result.healed = Math.min(heal, state.maxHp - state.hp);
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
  result.mana = Math.min(Math.round(weighted.arcane * charge), state.maxMana - state.mana);
  state.mana += result.mana;
  return result;
}

function dealDamage(hits: Hit[], enemy: Enemy, amount: number, affinityKind?: Hit['affinity']): void {
  const dealt = Math.min(enemy.hp, amount);
  enemy.hp -= dealt;
  const hit = hits.find((h) => h.uid === enemy.uid);
  if (hit) {
    hit.damage += dealt;
    hit.killed ||= enemy.hp <= 0;
  } else {
    hits.push({ uid: enemy.uid, damage: dealt, killed: enemy.hp <= 0, affinity: affinityKind });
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
  const result: AbilityResult = { hits: [], poisoned: [], delayed: 0, healed: 0 };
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
      result.healed = Math.min(power, state.maxHp - state.hp);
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
  if (!alive(state).some((e) => e.uid === state.targetUid)) state.targetUid = alive(state)[0]?.uid ?? 0;
  return result;
}

/**
 * The enemies' turn: poison ticks, every countdown goes down by one, and enemies at 0 attack
 * (shield blocks first) and reset their countdown.
 */
export function enemyTurn(state: RunState): EnemyEvent[] {
  const events: EnemyEvent[] = [];
  for (const enemy of alive(state)) {
    if (enemy.poison > 0) {
      const dealt = Math.min(enemy.hp, enemy.poison);
      enemy.hp -= dealt;
      enemy.poison--;
      events.push({ type: 'poison', uid: enemy.uid, damage: dealt, killed: enemy.hp <= 0 });
      if (enemy.hp <= 0) continue;
    }
    enemy.countdown--;
    if (enemy.countdown > 0) continue;
    enemy.countdown = enemy.interval;
    const damage = Math.max(0, enemy.attack - (has(state, 'thickGlass') ? 2 : 0));
    const blocked = Math.min(state.shield, damage);
    state.shield -= blocked;
    state.hp -= damage - blocked;
    // The Warden's shield throws half of what it blocks back at the attacker.
    const reflected = state.character === 'ward' ? Math.min(enemy.hp, Math.ceil(blocked / 2)) : 0;
    enemy.hp -= reflected;
    events.push({ type: 'attack', uid: enemy.uid, damage: damage - blocked, blocked, sludge: enemy.sludge, reflected });
    if (state.hp <= 0 && has(state, 'secondWind')) {
      // One use: it's spent once it saves you.
      state.relics.splice(state.relics.indexOf('secondWind'), 1);
      state.hp = Math.ceil(state.maxHp / 2);
      events.push({ type: 'secondWind', hp: state.hp });
    }
    if (state.hp <= 0) break;
  }
  // Shield fades a little each turn, so it has to be kept up rather than stockpiled.
  const fade = Math.ceil(state.shield * SHIELD_FADE);
  if (fade > 0 && state.hp > 0) {
    state.shield -= fade;
    events.push({ type: 'fade', amount: fade });
  }
  if (!alive(state).some((e) => e.uid === state.targetUid)) state.targetUid = alive(state)[0]?.uid ?? 0;
  return events;
}

// --- Rewards, shops, rests and events ----------------------------------------------------------

export function gainGold(state: RunState, amount: number): number {
  const gained = Math.round(amount * (has(state, 'luckyCoin') ? 1.5 : 1));
  state.gold += gained;
  return gained;
}

/** Relics that can still be found: ones you don't own, plus stackable ones. Never one-use items. */
function unownedRelics(state: RunState, rng: Rng): RelicId[] {
  return shuffled(
    rng,
    (Object.keys(RELICS) as RelicId[]).filter(
      (id) => !CONSUMABLE_RELICS.includes(id) && (STACKABLE_RELICS.includes(id) || !has(state, id)),
    ),
  );
}

/** Chance a normal fight offers a relic among its three rewards. */
export const FIGHT_RELIC_CHANCE = 0.3;

/** Ends a won fight: gold, and three rewards to choose from. Elites and bosses offer relics. */
export function finishFight(state: RunState, kind: FightKind, rng: Rng): { gold: number; choices: Reward[] } {
  state.shield = 0;
  state.mana = 0;
  state.enemies = [];
  const gold = gainGold(state, kind === 'boss' ? 60 : kind === 'elite' ? 25 + randomInt(rng, 12) : 8 + randomInt(rng, 7) + 3 * state.area);
  const relics = unownedRelics(state, rng);
  const choices: Reward[] =
    kind === 'fight'
      ? [
          // Relics mostly come from elites, bosses, shops and events.
          ...relics.slice(0, rng() < FIGHT_RELIC_CHANCE ? 1 : 0).map((relic): Reward => ({ type: 'relic', relic })),
          ...shuffled(rng, fightBoons(state)),
        ].slice(0, 3)
      : relics.slice(0, 3).map((relic): Reward => ({ type: 'relic', relic }));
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
export function describeReward(reward: Reward): { icon: string; name: string; text: string } {
  switch (reward.type) {
    case 'relic': {
      const relic = RELICS[reward.relic];
      return { icon: relic.icon, name: relic.name, text: relic.description };
    }
    case 'heal':
      return { icon: '💗', name: 'Healing draught', text: `Heal ${reward.amount} HP.` };
    case 'vitality':
      return { icon: '❤️', name: 'Vitality tonic', text: `+${reward.amount} max HP.` };
    case 'gold':
      return { icon: '🪙', name: 'Coin purse', text: `${reward.amount} gold.` };
    case 'charge':
      return { icon: '⚡', name: 'Charged Crystal', text: 'Start your next fight with your ability ready.' };
    case 'barrier':
      return { icon: '🫧', name: 'Barrier Flask', text: `Start your next fight with +${reward.amount} shield.` };
    case 'focus':
      return { icon: '🎯', name: 'Focus Rune', text: `Your ability needs ${reward.amount} less charge for the rest of the run.` };
  }
}
