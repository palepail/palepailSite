import * as Matter from 'matter-js';

/** Ornament sizes, smallest to largest. Two of the same size merge into the next one. */
export const ORNAMENT_RADII = [13, 17, 21, 26, 33, 42, 52, 66, 85, 108, 137];
export const MAX_TYPE = ORNAMENT_RADII.length - 1;
/** Only the smaller ornaments are ever dropped, the smallest most often (like Suika). */
const DROP_WEIGHTS = [5, 4, 3, 2, 1];
/** Physics runs at a fixed rate, whatever the screen's refresh rate. */
export const STEP_MS = 1000 / 60;
/** A dropped ornament only counts toward game over after this long. */
const SETTLE_MS = 1200;
/** Merged ornaments start at this share of their size and grow into place over a few steps. */
const GROW_FROM = 0.55;
const GROW_PER_STEP = 1.09;

export interface Container {
  left: number;
  right: number;
  /** The danger line: ornaments resting above it end the game. */
  top: number;
  bottom: number;
}

export interface Ornament {
  id: number;
  type: number;
  body: Matter.Body;
  /** Simulation time when it was dropped or created. */
  bornAt: number;
}

export interface MergeEvent {
  /** The new ornament's type, or MAX_TYPE + 1 when two of the largest vanish. */
  type: number;
  x: number;
  y: number;
  points: number;
}

/**
 * The Suika-style physics: ornaments in a container that merge when two of the same size touch.
 * Rendering and input are the component's job; this only simulates.
 */
export class OrnamentWorld {
  readonly engine: Matter.Engine;
  private readonly ornaments = new Map<number, Ornament>();
  private readonly byBody = new Map<number, Ornament>();
  /** Pairs of touching same-size ornaments seen this step, by ornament id. */
  private readonly touching: [Ornament, Ornament][] = [];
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
    // Same-size ornaments merge on any contact, not just the moment they first touch, so two
    // that end up resting side by side still merge.
    Matter.Events.on(this.engine, 'collisionStart', this.collect);
    Matter.Events.on(this.engine, 'collisionActive', this.collect);
  }

  /** The type of the next ornament to drop: one of the five smallest, smaller ones more likely. */
  static randomDropType(random: () => number = Math.random): number {
    const total = DROP_WEIGHTS.reduce((a, b) => a + b, 0);
    let roll = random() * total;
    return DROP_WEIGHTS.findIndex((w) => (roll -= w) < 0);
  }

  all(): Ornament[] {
    return [...this.ornaments.values()];
  }

  /** Drops a ornament at x (clamped to fit the container), centred at height y. */
  drop(x: number, y: number, type: number): Ornament {
    const r = ORNAMENT_RADII[type];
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
   * Whether a settled ornament pokes above the danger line. Freshly dropped ornaments, and ones
   * still bouncing around, don't count.
   */
  overflowing(): boolean {
    for (const ornament of this.ornaments.values()) {
      const { position, speed } = ornament.body;
      const top = position.y - ORNAMENT_RADII[ornament.type];
      if (top < this.container.top && this.time - ornament.bornAt > SETTLE_MS && speed < 1.5) return true;
    }
    return false;
  }

  clear(): void {
    for (const ornament of this.ornaments.values()) Matter.Composite.remove(this.engine.world, ornament.body);
    this.ornaments.clear();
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

  private add(x: number, y: number, type: number, scale: number): Ornament {
    const body = Matter.Bodies.circle(x, y, ORNAMENT_RADII[type] * scale, {
      // Low bounce and low friction: ornaments settle quickly but still roll into gaps.
      restitution: 0.12,
      friction: 0.06,
      frictionStatic: 0.4,
      frictionAir: 0.008,
      density: 0.0012,
      slop: 0.02,
    });
    const ornament: Ornament = { id: this.nextId++, type, body, bornAt: this.time };
    this.ornaments.set(ornament.id, ornament);
    this.byBody.set(body.id, ornament);
    Matter.Composite.add(this.engine.world, body);
    return ornament;
  }

  private remove(ornament: Ornament): void {
    Matter.Composite.remove(this.engine.world, ornament.body);
    this.ornaments.delete(ornament.id);
    this.byBody.delete(ornament.body.id);
  }

  /** Each ornament merges at most once per step, so nothing duplicates. */
  private resolveMerges(): MergeEvent[] {
    const merged = new Set<number>();
    const events: MergeEvent[] = [];
    for (const [a, b] of this.touching) {
      if (merged.has(a.id) || merged.has(b.id) || !this.ornaments.has(a.id) || !this.ornaments.has(b.id)) continue;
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
        // Two of the largest ornaments: both vanish for a big bonus.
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

  /** Merged ornaments grow to full size a little each step instead of shoving their neighbours. */
  private grow(): void {
    for (const ornament of this.ornaments.values()) {
      const target = ORNAMENT_RADII[ornament.type];
      const current = ornament.body.circleRadius ?? target;
      if (current >= target - 0.01) continue;
      const factor = Math.min(GROW_PER_STEP, target / current);
      Matter.Body.scale(ornament.body, factor, factor);
    }
  }

  private addWalls(): void {
    const { left, right, top, bottom } = this.container;
    // Thick walls so small, fast ornaments can't tunnel through.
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
