// monkeys-net.ts
// Wire formats and pure helpers for Monkeys multiplayer.
//
// The model: for every turn exactly one client (the "authority") runs the simulation. It streams
// what it sees as small frames, and when the turn ends it writes a full snapshot to the room's
// turn document. Every other client only draws frames and adopts snapshots — it never simulates,
// so there is nothing that can drift.

import { Bullet, CombatLogEntry, EntityState } from './monkeys.types';
import * as CONST from './monkeys.constants';

/** One seat in a game. `uid === null` is a computer player (run by the host). */
export interface NetSlot {
  uid: string | null;
  name: string;
  vehicleIndex: number;
  equippedIds: Record<string, string | null>;
  /** Where this monkey drops in, chosen by the host so every client agrees. */
  spawnX: number;
  /** Voice pack, chosen by the host. */
  voice: string;
}

/** [x, y, vx, terrainAngle, facing, aim, power, health, shield, fuel, stateCode, active] */
export type NetEntity = number[];
export const E = {
  x: 0,
  y: 1,
  vx: 2,
  terrainAngle: 3,
  facing: 4,
  aim: 5,
  power: 6,
  health: 7,
  shield: 8,
  fuel: 9,
  state: 10,
  active: 11,
} as const;

export const ENTITY_STATES: EntityState[] = [
  'idle',
  'moving',
  'charging',
  'shooting',
  'hurting',
  'pushback',
  'falling',
  'dead',
];

export interface NetProjectile {
  /** Stable id for the projectile's lifetime, so frames can be interpolated. */
  i: number;
  x: number;
  y: number;
  /** Owner's seat. */
  o: number;
  /** Bullet name (looked up in the bullet registry for its sprite). */
  b: string;
  /** Flight direction in radians, for bullets that point where they are going. */
  a?: number;
  /** Spin in radians per second (fragments and pellets). */
  s?: number;
  /** The main shot (the one the camera follows) rather than a fragment. */
  main?: 1;
}

export interface NetMine {
  x: number;
  y: number;
  batchId: number;
  health: number;
  /** Owner's seat. */
  o: number;
  bullet: Bullet;
  root: string;
  /** Seats standing on the mine when it landed; they don't set it off until they step away. */
  ign: number[];
}

export interface NetZone {
  x: number;
  y: number;
  o: number;
  radius: number;
  damage: number;
  turns: number;
  root: string;
  grounded: boolean;
}

export interface NetCrater {
  /** 0 = the terrain you stand on, 1 = the background layer behind it. */
  layer: 0 | 1;
  x: number;
  y: number;
  rx: number;
  ry: number;
}

export type NetEvent =
  | { k: 'sfx'; c: string }
  | { k: 'vo'; e: number; ev: string }
  | { k: 'boom'; x: number; y: number; shape: string; sprite?: string }
  | { k: 'crater'; c: NetCrater }
  | { k: 'dmg'; x: number; y: number; n: number; heal?: boolean }
  | { k: 'log'; l: CombatLogEntry }
  | { k: 'emote'; e: number; name: string; loop: boolean; delay?: number; z: 'front' | 'behind' }
  | { k: 'pan'; x: number; y: number };

/** What the authority streams while its turn is running. */
export interface NetFrame {
  /** Turn number this frame belongs to; frames for any other turn are ignored. */
  t: number;
  /** Sequence number within the turn; older frames are ignored. */
  q: number;
  /** 0 = playing, 1 = aftermath (explosions settling). */
  s: 0 | 1;
  e: NetEntity[];
  p: NetProjectile[];
  m: Array<[number, number, number, number, string]>; // x, y, batchId, owner, bullet name
  z: Array<[number, number, number, number]>; // x, y, radius, owner
  /** Wind speed and angle. */
  w: [number, number];
  /** Milliseconds into the turn, for the turn timer. */
  tt: number;
  /** Where the last shot landed, while the camera lingers there. */
  ip?: [number, number];
  ev?: NetEvent[];
}

/** The full game state at a turn boundary. Written to Firestore; the single source of truth. */
export interface TurnDoc {
  /** Which game in this room the turn belongs to (a room can play several). */
  g: number;
  turn: number;
  /** Seat whose turn this is. */
  current: number;
  /** uid of the client that simulates this turn. */
  authority: string;
  /** uid that wrote the document. */
  writer: string;
  /** Per seat: x, y, health, shield, fuel, facing, aim, active, delay. */
  ents: Array<{
    x: number;
    y: number;
    hp: number;
    sh: number;
    fuel: number;
    f: number;
    aim: number;
    on: boolean;
    d: number;
  }>;
  /** Turn order, as seats. */
  queue: number[];
  wind: [number, number];
  mines: NetMine[];
  zones: NetZone[];
  nextBatchId: number;
  /** Every crater so far. Carving is idempotent, so a client that missed some just re-applies. */
  craters: NetCrater[];
  log: CombatLogEntry[];
  /** Set when the game has ended. `winner` is a seat, or -1 for nobody. */
  over?: { winner: number };
}

// ── Seeded randomness ──────────────────────────────────────────────────────────────────────────

/** mulberry32: small, fast, and identical on every JavaScript engine. */
export function seededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Run `fn` with Math.random replaced by a seeded generator, so that world generation (terrain,
 * computer players, spawn points) comes out the same on every client. `fn` must be synchronous.
 */
export function withSeededRandom<T>(seed: number, fn: () => T): T {
  const original = Math.random;
  Math.random = seededRng(seed);
  try {
    return fn();
  } finally {
    Math.random = original;
  }
}

// ── Craters ────────────────────────────────────────────────────────────────────────────────────

/** Remove an ellipse of terrain. Only ever clears cells, so applying it twice is harmless. */
export function carveCrater(terrain: number[][], c: { x: number; y: number; rx: number; ry: number }) {
  const terrainY = CONST.CANVAS_HEIGHT - CONST.TERRAIN_BASE_Y_OFFSET;
  for (let x = c.x - c.rx; x < c.x + c.rx; x++) {
    for (let y = c.y - c.ry; y < c.y + c.ry; y++) {
      const dx = x - c.x;
      const dy = y - c.y;
      if (Math.sqrt((dx / c.rx) ** 2 + (dy / c.ry) ** 2) > 1) continue;
      const ix = Math.floor(x);
      const iy = Math.floor(y - terrainY);
      if (ix < 0 || ix >= CONST.TERRAIN_WIDTH || iy < 0 || iy >= CONST.TERRAIN_STRIP_HEIGHT) continue;
      if (terrain[ix] && terrain[ix][iy] !== 0) terrain[ix][iy] = 0;
    }
  }
}

// ── Bullets ────────────────────────────────────────────────────────────────────────────────────

let bulletRegistry: Map<string, Bullet> | null = null;

/** Every bullet in the game by name, including the fragments nested inside others. */
export function bulletByName(name: string): Bullet {
  if (!bulletRegistry) {
    const registry = new Map<string, Bullet>();
    const add = (b: Bullet | undefined) => {
      for (let cur = b; cur && !registry.has(cur.name); cur = cur.childBullet) {
        registry.set(cur.name, cur);
      }
    };
    const vehicles = [
      CONST.PLAYER_VEHICLE,
      CONST.ZOMBIE_LUPIN_VEHICLE,
      ...CONST.SELECTABLE_VEHICLES.map((v) => v.vehicle),
    ];
    for (const v of vehicles) {
      add(v.bullet);
      v.bulletOptions?.forEach(add);
    }
    CONST.PLAYER_BULLETS.forEach(add);
    bulletRegistry = registry;
  }
  return bulletRegistry.get(name) ?? CONST.PLAYER_VEHICLE.bullet;
}

// ── Frame interpolation ────────────────────────────────────────────────────────────────────────

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/**
 * Blend two entity rows. Position and aim glide; everything else (health, state, facing) takes the
 * newer value. A jump of more than 200px is a teleport and is not smoothed.
 */
export function lerpEntity(from: NetEntity | undefined, to: NetEntity, t: number): NetEntity {
  if (!from || t >= 1) return to;
  const out = to.slice();
  const far = Math.abs(to[E.x] - from[E.x]) > 200 || Math.abs(to[E.y] - from[E.y]) > 200;
  if (!far) {
    out[E.x] = lerp(from[E.x], to[E.x], t);
    out[E.y] = lerp(from[E.y], to[E.y], t);
  }
  out[E.aim] = lerp(from[E.aim], to[E.aim], t);
  out[E.power] = lerp(from[E.power], to[E.power], t);
  // Angles near ±π would spin the long way round if blended naively; slopes never get there.
  out[E.terrainAngle] = lerp(from[E.terrainAngle], to[E.terrainAngle], t);
  return out;
}

/** Blend projectile lists by id. Projectiles that are new in `to` appear where they are. */
export function lerpProjectiles(
  from: NetProjectile[],
  to: NetProjectile[],
  t: number,
): NetProjectile[] {
  if (t >= 1 || from.length === 0) return to;
  const prev = new Map(from.map((p) => [p.i, p]));
  return to.map((p) => {
    const a = prev.get(p.i);
    return a ? { ...p, x: lerp(a.x, p.x, t), y: lerp(a.y, p.y, t) } : p;
  });
}

/** Round to one decimal place: plenty for drawing, and it keeps frames small. */
export const r1 = (n: number) => Math.round(n * 10) / 10;
/** Round to three decimal places (angles in radians). */
export const r3 = (n: number) => Math.round(n * 1000) / 1000;

// ── Who runs what ──────────────────────────────────────────────────────────────────────────────

/**
 * The host: the room's original host while present, otherwise the lowest uid still here. Every
 * client computes this from the same inputs, so they agree without talking about it.
 */
export function currentHost(originalHost: string, present: Iterable<string>): string | null {
  const here = [...present].sort();
  if (here.includes(originalHost)) return originalHost;
  return here[0] ?? null;
}

/**
 * Which client simulates a seat's turn: its player if they are still connected, otherwise the host
 * (who also plays the computer seats, and takes over for players who left).
 */
export function authorityFor(
  slot: NetSlot | undefined,
  present: Iterable<string>,
  host: string | null,
): string | null {
  const here = new Set(present);
  if (slot?.uid && here.has(slot.uid)) return slot.uid;
  return host;
}

/**
 * Has the game ended? It ends when at most one monkey is left, or no human-seated monkey is.
 * Returns the winner's seat, -1 for no winner, or null while the game goes on.
 */
export function gameOutcome(alive: boolean[], slots: NetSlot[]): number | null {
  const standing = alive.map((a, i) => (a ? i : -1)).filter((i) => i >= 0);
  if (standing.length === 0) return -1;
  if (standing.length === 1) return standing[0];
  if (!standing.some((i) => slots[i]?.uid)) return -1;
  return null;
}
