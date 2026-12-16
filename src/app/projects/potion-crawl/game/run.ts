import { POTION_KINDS, PotionKind, Special, Step, emptyCounts } from './board';
import { BOSSES, ENEMIES, EnemyTemplate, RELICS, RelicId } from './content';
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
  boss: boolean;
}

export interface RunState {
  floor: number;
  hp: number;
  maxHp: number;
  shield: number;
  mana: number;
  maxMana: number;
  relics: RelicId[];
  enemies: Enemy[];
  targetUid: number;
  turns: number;
  secondWindUsed: boolean;
}

/** What one swap did, for the HUD. */
export interface TurnResult {
  hits: { uid: number; damage: number; killed: boolean }[];
  healed: number;
  shielded: number;
  mana: number;
  poisoned: number;
  delayed: number;
  /** The best cascade reached (1 = no cascade). */
  combo: number;
}

export type EnemyEvent =
  | { type: 'poison'; uid: number; damage: number; killed: boolean }
  | { type: 'attack'; uid: number; damage: number; blocked: number; sludge: number }
  | { type: 'secondWind'; hp: number };

export type Reward =
  | { type: 'relic'; relic: RelicId }
  | { type: 'rest'; heal: number }
  | { type: 'vitality'; maxHp: number };

export const START_HP = 50;
export const MAX_MANA = 12;
/** Fraction of max HP restored after each fight. */
export const AFTER_FIGHT_HEAL = 0.15;

let nextUid = 1;

export function newRun(rng: Rng): RunState {
  const state: RunState = {
    floor: 1,
    hp: START_HP,
    maxHp: START_HP,
    shield: 0,
    mana: 0,
    maxMana: MAX_MANA,
    relics: [],
    enemies: [],
    targetUid: 0,
    turns: 0,
    secondWindUsed: false,
  };
  state.enemies = encounter(1, rng);
  state.targetUid = state.enemies[0].uid;
  return state;
}

export function isBossFloor(floor: number): boolean {
  return floor % 5 === 0;
}

/** The enemies for a floor: tougher and more numerous as you go down. */
export function encounter(floor: number, rng: Rng): Enemy[] {
  if (isBossFloor(floor)) {
    return [makeEnemy(BOSSES[(floor / 5 - 1) % BOSSES.length], floor)];
  }
  const pool = ENEMIES.filter((e) => e.from <= floor);
  const count = floor <= 2 ? 1 : floor <= 6 ? 1 + randomInt(rng, 2) : 2 + randomInt(rng, 2);
  return Array.from({ length: count }, () => makeEnemy(pick(rng, pool), floor));
}

function makeEnemy(template: EnemyTemplate, floor: number): Enemy {
  // Later loops through the bosses get much tougher.
  const hpScale = 1 + 0.13 * (floor - 1);
  const attackScale = 1 + 0.08 * (floor - 1);
  const hp = Math.round(template.hp * hpScale);
  return {
    uid: nextUid++,
    key: template.key,
    name: template.name,
    icon: template.icon,
    hp,
    maxHp: hp,
    attack: Math.round(template.attack * attackScale),
    interval: template.interval,
    countdown: template.interval,
    poison: 0,
    sludge: template.sludge ?? 0,
    armor: template.armor ?? 0,
    boss: template.boss ?? false,
  };
}

export const alive = (state: RunState) => state.enemies.filter((e) => e.hp > 0);
export const has = (state: RunState, relic: RelicId) => state.relics.includes(relic);

/** The enemy your potions hit: the chosen one, or the first still standing. */
export function target(state: RunState): Enemy | undefined {
  return alive(state).find((e) => e.uid === state.targetUid) ?? alive(state)[0];
}

/**
 * Applies a swap's potions. Each cascade multiplies what its potions do: +25% per cascade
 * (+50% with the Cascade Charm).
 */
export function playerTurn(state: RunState, steps: Step[]): TurnResult {
  state.turns++;
  const perCascade = has(state, 'cascadeCharm') ? 0.5 : 0.25;
  const weighted = emptyCounts();
  let bigFrost = false;
  const triggered: Special[] = [];
  for (const step of steps) {
    const multiplier = 1 + perCascade * (step.combo - 1);
    for (const kind of POTION_KINDS) weighted[kind] += step.counts[kind] * multiplier;
    if (step.counts.frost >= 3) bigFrost = true;
    triggered.push(...step.triggered);
  }
  const amount = (kind: PotionKind, each: number) => Math.round(weighted[kind] * each);

  const result: TurnResult = {
    hits: [],
    healed: 0,
    shielded: 0,
    mana: 0,
    poisoned: 0,
    delayed: 0,
    combo: steps.reduce((best, step) => Math.max(best, step.combo), 1),
  };

  // Direct damage goes to the target; anything past its last HP carries on to the next enemy.
  let damage = amount('fire', has(state, 'emberCore') ? 4 : 3) + amount('frost', 1);
  const first = target(state);
  if (first && damage > 0) damage = Math.max(0, damage - first.armor);
  for (const enemy of [first, ...alive(state).filter((e) => e !== first)]) {
    if (!enemy || damage <= 0) break;
    const dealt = Math.min(enemy.hp, damage);
    enemy.hp -= dealt;
    damage -= dealt;
    result.hits.push({ uid: enemy.uid, damage: dealt, killed: enemy.hp <= 0 });
  }

  if (has(state, 'volatileGlove') && triggered.length) {
    for (const enemy of alive(state)) {
      const dealt = Math.min(enemy.hp, 4 * triggered.length);
      enemy.hp -= dealt;
      addHit(result, enemy.uid, dealt, enemy.hp <= 0);
    }
  }

  const stillTarget = target(state);
  if (stillTarget) {
    result.poisoned = amount('venom', has(state, 'viperFang') ? 2 : 1);
    stillTarget.poison += result.poisoned;
    if (bigFrost) {
      result.delayed = has(state, 'frostCrown') ? 2 : 1;
      stillTarget.countdown += result.delayed;
    }
  }

  const dealtTotal = result.hits.reduce((sum, hit) => sum + hit.damage, 0);
  const heal = amount('heal', has(state, 'deepFlask') ? 3 : 2) + (has(state, 'vampiricVial') ? Math.floor(dealtTotal / 5) : 0);
  result.healed = Math.min(heal, state.maxHp - state.hp);
  state.hp += result.healed;
  result.shielded = amount('ward', has(state, 'bulwark') ? 3 : 2);
  state.shield += result.shielded;
  result.mana = Math.min(amount('arcane', has(state, 'manaPrism') ? 2 : 1), state.maxMana - state.mana);
  state.mana += result.mana;
  return result;
}

function addHit(result: TurnResult, uid: number, damage: number, killed: boolean): void {
  const hit = result.hits.find((h) => h.uid === uid);
  if (hit) {
    hit.damage += damage;
    hit.killed ||= killed;
  } else {
    result.hits.push({ uid, damage, killed });
  }
}

export function burstReady(state: RunState): boolean {
  return state.mana >= state.maxMana && alive(state).length > 0;
}

export function burstDamage(state: RunState): number {
  const base = 10 + 2 * state.floor;
  return Math.round(base * (has(state, 'philosophersStone') ? 1.5 : 1));
}

/** Spends a full Arcane gauge to hit every enemy. Doesn't use up your turn. */
export function arcaneBurst(state: RunState): TurnResult['hits'] {
  if (!burstReady(state)) return [];
  state.mana = 0;
  const damage = burstDamage(state);
  return alive(state).map((enemy) => {
    const dealt = Math.min(enemy.hp, damage);
    enemy.hp -= dealt;
    return { uid: enemy.uid, damage: dealt, killed: enemy.hp <= 0 };
  });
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
    const damage = Math.max(0, enemy.attack - (has(state, 'thickGlass') ? 1 : 0));
    const blocked = Math.min(state.shield, damage);
    state.shield -= blocked;
    state.hp -= damage - blocked;
    events.push({ type: 'attack', uid: enemy.uid, damage: damage - blocked, blocked, sludge: enemy.sludge });
    if (state.hp <= 0 && has(state, 'secondWind') && !state.secondWindUsed) {
      state.secondWindUsed = true;
      state.hp = Math.ceil(state.maxHp / 2);
      events.push({ type: 'secondWind', hp: state.hp });
    }
    if (state.hp <= 0) break;
  }
  if (!alive(state).some((e) => e.uid === state.targetUid)) state.targetUid = alive(state)[0]?.uid ?? 0;
  return events;
}

export const won = (state: RunState) => alive(state).length === 0;
export const lost = (state: RunState) => state.hp <= 0;

/** Three choices after a fight: mostly relics you don't have yet, sometimes a rest or more HP. */
export function rewardChoices(state: RunState, rng: Rng): Reward[] {
  const relics = shuffled(rng, (Object.keys(RELICS) as RelicId[]).filter((id) => !has(state, id)));
  const choices: Reward[] = relics.slice(0, 2).map((relic) => ({ type: 'relic', relic }));
  const third: Reward =
    state.hp < state.maxHp * 0.6 || relics.length < 3
      ? { type: 'rest', heal: Math.round(state.maxHp * 0.4) }
      : rng() < 0.5
        ? { type: 'vitality', maxHp: 10 }
        : { type: 'relic', relic: relics[2] };
  choices.push(third);
  return choices;
}

/** Applies the chosen reward and sets up the next floor. */
export function advance(state: RunState, reward: Reward, rng: Rng): void {
  if (reward.type === 'relic') state.relics.push(reward.relic);
  if (reward.type === 'vitality') {
    state.maxHp += reward.maxHp;
    state.hp += reward.maxHp;
  }
  const heal = Math.round(state.maxHp * AFTER_FIGHT_HEAL) + (reward.type === 'rest' ? reward.heal : 0);
  state.hp = Math.min(state.maxHp, state.hp + heal);
  state.shield = 0;
  state.floor++;
  state.enemies = encounter(state.floor, rng);
  state.targetUid = state.enemies[0].uid;
}
