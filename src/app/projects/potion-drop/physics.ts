import * as Matter from 'matter-js';

/** Potion sizes, smallest to largest. Two of the same size merge into the next one. */
export const POTION_RADII = [13, 17, 21, 26, 33, 42, 52, 66, 85, 108, 137];
export const MAX_TYPE = POTION_RADII.length - 1;
/** Only the smaller potions are ever dropped, the smallest most often (like Suika). */
const DROP_WEIGHTS = [5, 4, 3, 2, 1];
/** Physics runs at a fixed rate, whatever the screen's refresh rate. */
export const STEP_MS = 1000 / 60;
/** A dropped potion only counts toward game over after this long. */
const SETTLE_MS = 1200;
/** Merged potions start at this share of their size and grow into place over a few steps. */
const GROW_FROM = 0.55;
const GROW_PER_STEP = 1.09;

export interface Container {
  left: number;
  right: number;
  /** The danger line: potions resting above it end the game. */
  top: number;
  bottom: number;
}

export interface Potion {
  id: number;
  type: number;
  body: Matter.Body;
  /** Simulation time when it was dropped or created. */
  bornAt: number;
}

export interface MergeEvent {
  /** The new potion's type, or MAX_TYPE + 1 when two of the largest vanish. */
  type: number;
  x: number;
  y: number;
  points: number;
}

/**
 * The Suika-style physics: potions in a container that merge when two of the same size touch.
 * Rendering and input are the component's job; this only simulates.
 */
export class PotionWorld {
  readonly engine: Matter.Engine;
  private readonly potions = new Map<number, Potion>();
  private readonly byBody = new Map<number, Potion>();
  /** Pairs of touching same-size potions seen this step, by potion id. */
  private readonly touching: [Potion, Potion][] = [];
  private nextId = 1;
  private readonly collect = (event: Matter.IEventCollision<Matter.Engine>) => {
    for (const pair of event.pairs) {
      const a = this.byBody.get(pair.bodyA.id);
      const b = this.byBody.get(pair.bodyB.id);
      if (a && b && a.type === b.type) this.touching.push([a, b]);
    }
  };
  private time = 0;
  private accumulator = 0;

  constructor(readonly container: Container) {
    this.engine = Matter.Engine.create({
      gravity: { x: 0, y: 1, scale: 0.0012 },
      // More solver passes keep tall stacks firm instead of sagging and jittering.
      positionIterations: 12,
      velocityIterations: 8,
      enableSleeping: false,
    });
    this.addWalls();
    // Same-size potions merge on any contact, not just the moment they first touch, so two
    // that end up resting side by side still merge.
    Matter.Events.on(this.engine, 'collisionStart', this.collect);
    Matter.Events.on(this.engine, 'collisionActive', this.collect);
  }

  /** The type of the next potion to drop: one of the five smallest, smaller ones more likely. */
  static randomDropType(random: () => number = Math.random): number {
    const total = DROP_WEIGHTS.reduce((a, b) => a + b, 0);
    let roll = random() * total;
    return DROP_WEIGHTS.findIndex((w) => (roll -= w) < 0);
  }

  all(): Potion[] {
    return [...this.potions.values()];
  }

  /** Drops a potion at x (clamped to fit the container), centred at height y. */
  drop(x: number, y: number, type: number): Potion {
    const r = POTION_RADII[type];
    const clamped = Math.max(this.container.left + r, Math.min(this.container.right - r, x));
    return this.add(clamped, y, type, 1);
  }

  /**
   * Advances the simulation by `ms` of real time, in fixed steps. Returns the merges that
   * happened, for scoring and effects.
   */
  step(ms: number): MergeEvent[] {
    // After a pause (tab hidden), don't try to catch up all at once.
    this.accumulator = Math.min(this.accumulator + ms, STEP_MS * 5);
    const merges: MergeEvent[] = [];
    while (this.accumulator >= STEP_MS) {
      this.accumulator -= STEP_MS;
      this.time += STEP_MS;
      this.touching.length = 0;
      Matter.Engine.update(this.engine, STEP_MS);
      merges.push(...this.resolveMerges());
      this.grow();
    }
    return merges;
  }

  /**
   * Whether a settled potion pokes above the danger line. Freshly dropped potions, and ones
   * still bouncing around, don't count.
   */
  overflowing(): boolean {
    for (const potion of this.potions.values()) {
      const { position, speed } = potion.body;
      const top = position.y - POTION_RADII[potion.type];
      if (top < this.container.top && this.time - potion.bornAt > SETTLE_MS && speed < 1.5) return true;
    }
    return false;
  }

  clear(): void {
    for (const potion of this.potions.values()) Matter.Composite.remove(this.engine.world, potion.body);
    this.potions.clear();
    this.byBody.clear();
    this.accumulator = 0;
  }

  dispose(): void {
    this.clear();
    Matter.Events.off(this.engine, 'collisionStart', this.collect);
    Matter.Events.off(this.engine, 'collisionActive', this.collect);
    Matter.Engine.clear(this.engine);
  }

  // --- Internals -------------------------------------------------------------------------------

  private add(x: number, y: number, type: number, scale: number): Potion {
    const body = Matter.Bodies.circle(x, y, POTION_RADII[type] * scale, {
      // Low bounce and low friction: potions settle quickly but still roll into gaps.
      restitution: 0.12,
      friction: 0.06,
      frictionStatic: 0.4,
      frictionAir: 0.008,
      density: 0.0012,
      slop: 0.02,
    });
    const potion: Potion = { id: this.nextId++, type, body, bornAt: this.time };
    this.potions.set(potion.id, potion);
    this.byBody.set(body.id, potion);
    Matter.Composite.add(this.engine.world, body);
    return potion;
  }

  private remove(potion: Potion): void {
    Matter.Composite.remove(this.engine.world, potion.body);
    this.potions.delete(potion.id);
    this.byBody.delete(potion.body.id);
  }

  /** Each potion merges at most once per step, so nothing duplicates. */
  private resolveMerges(): MergeEvent[] {
    const merged = new Set<number>();
    const events: MergeEvent[] = [];
    for (const [a, b] of this.touching) {
      if (merged.has(a.id) || merged.has(b.id) || !this.potions.has(a.id) || !this.potions.has(b.id)) continue;
      merged.add(a.id);
      merged.add(b.id);
      const x = (a.body.position.x + b.body.position.x) / 2;
      const y = (a.body.position.y + b.body.position.y) / 2;
      const velocity = {
        x: (a.body.velocity.x + b.body.velocity.x) / 2,
        y: (a.body.velocity.y + b.body.velocity.y) / 2,
      };
      this.remove(a);
      this.remove(b);
      const type = a.type + 1;
      if (type > MAX_TYPE) {
        // Two of the largest potions: both vanish for a big bonus.
        events.push({ type, x, y, points: 1000 });
        continue;
      }
      const grown = this.add(x, y, type, GROW_FROM);
      // Merges count as settled at once, so they don't hide a real overflow.
      grown.bornAt = this.time - SETTLE_MS;
      Matter.Body.setVelocity(grown.body, velocity);
      events.push({ type, x, y, points: ((type + 1) * (type + 2)) / 2 * 10 });
    }
    return events;
  }

  /** Merged potions grow to full size a little each step instead of shoving their neighbours. */
  private grow(): void {
    for (const potion of this.potions.values()) {
      const target = POTION_RADII[potion.type];
      const current = potion.body.circleRadius ?? target;
      if (current >= target - 0.01) continue;
      const factor = Math.min(GROW_PER_STEP, target / current);
      Matter.Body.scale(potion.body, factor, factor);
    }
  }

  private addWalls(): void {
    const { left, right, top, bottom } = this.container;
    // Thick walls so small, fast potions can't tunnel through.
    const thick = 100;
    const height = bottom - top + 400;
    const wall = { isStatic: true, friction: 0.1, restitution: 0.1 };
    Matter.Composite.add(this.engine.world, [
      Matter.Bodies.rectangle((left + right) / 2, bottom + thick / 2, right - left + thick * 2, thick, wall),
      Matter.Bodies.rectangle(left - thick / 2, bottom - height / 2, thick, height, wall),
      Matter.Bodies.rectangle(right + thick / 2, bottom - height / 2, thick, height, wall),
    ]);
  }
}
