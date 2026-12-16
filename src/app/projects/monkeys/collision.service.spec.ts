import { TestBed } from '@angular/core/testing';
import { CollisionService } from './collision.service';
import { segmentCircleT } from './projectile.service';
import * as CONST from './monkeys.constants';
import { Player } from './monkeys.types';

const BASE = CONST.CANVAS_HEIGHT - CONST.TERRAIN_BASE_Y_OFFSET; // world y of terrain row 0
const H = CONST.TANK_HALF_HEIGHT;

function emptyTerrain(): number[][] {
  return Array.from({ length: CONST.TERRAIN_WIDTH }, () =>
    new Array<number>(CONST.TERRAIN_STRIP_HEIGHT).fill(0),
  );
}

/** Fill world-space rectangle [x0,x1) × [y0,y1) with solid terrain. */
function fill(t: number[][], x0: number, x1: number, y0: number, y1: number) {
  for (let x = x0; x < x1; x++) {
    for (let y = y0; y < y1; y++) t[x][y - BASE] = 1;
  }
}

const physics = {
  Body: {
    setPosition: (b: any, p: { x: number; y: number }) => (b.position = { ...p }),
    setVelocity: (b: any, v: { x: number; y: number }) => (b.velocity = { ...v }),
  },
};

function makeEntity(x: number, y: number): Player {
  return {
    x,
    y,
    facing: 1,
    terrainAngle: 0,
    body: { position: { x, y }, velocity: { x: 0, y: 0 } },
  } as unknown as Player;
}

/** Integrate the body by its velocity (plus optional gravity) and resolve against terrain. */
function step(c: CollisionService, e: Player, t: number[][], gravity = 0.55) {
  const b = e.body;
  b.velocity = { x: b.velocity.x, y: b.velocity.y + gravity };
  b.position = { x: b.position.x + b.velocity.x, y: b.position.y + b.velocity.y };
  c.resolveEntityTerrain(e, t, physics);
}

describe('CollisionService terrain resolution', () => {
  let c: CollisionService;
  const FLOOR = BASE + 200;

  beforeEach(() => {
    c = TestBed.inject(CollisionService);
  });

  it('lands on the floor beneath an overhang instead of falling through it', () => {
    const t = emptyTerrain();
    fill(t, 0, CONST.TERRAIN_WIDTH, FLOOR, FLOOR + 50); // floor
    fill(t, 100, 300, BASE, BASE + 20); // overhang far above
    const e = makeEntity(150, BASE + 60);
    for (let i = 0; i < 120; i++) step(c, e, t);
    expect(e.y).toBe(FLOOR - H);
    expect(c.isGrounded(e, t)).toBe(true);
  });

  it('does not snap up onto the overhang top when standing underneath it', () => {
    const t = emptyTerrain();
    fill(t, 0, CONST.TERRAIN_WIDTH, FLOOR, FLOOR + 50);
    fill(t, 100, 300, FLOOR - 60, FLOOR - 40); // low ceiling, 20px above head
    const e = makeEntity(150, FLOOR - H);
    for (let i = 0; i < 30; i++) step(c, e, t);
    expect(e.y).toBe(FLOOR - H);
  });

  it('blocks walking into a wall taller than a step (no wall climbing)', () => {
    const t = emptyTerrain();
    fill(t, 0, CONST.TERRAIN_WIDTH, FLOOR, FLOOR + 50);
    fill(t, 160, 400, FLOOR - 80, FLOOR); // cliff
    const e = makeEntity(150, FLOOR - H);
    for (let i = 0; i < 40; i++) {
      e.body.velocity = { x: 2, y: e.body.velocity.y };
      step(c, e, t);
    }
    expect(e.x).toBeLessThan(160);
    expect(e.y).toBe(FLOOR - H);
    expect(c.canTraverseSlopeInDirection(e.x, 1, t, e.y + H)).toBe(false);
  });

  it('steps up small ledges', () => {
    const t = emptyTerrain();
    fill(t, 0, CONST.TERRAIN_WIDTH, FLOOR, FLOOR + 50);
    fill(t, 160, 400, FLOOR - 5, FLOOR); // 5px ledge
    const e = makeEntity(150, FLOOR - H);
    for (let i = 0; i < 20; i++) {
      e.body.velocity = { x: 1, y: e.body.velocity.y };
      step(c, e, t);
    }
    expect(e.x).toBeGreaterThan(160);
    expect(e.y).toBe(FLOOR - 5 - H);
  });

  it('climbs a 30° slope but not a 60° one', () => {
    const t = emptyTerrain();
    fill(t, 0, CONST.TERRAIN_WIDTH, FLOOR, FLOOR + 50);
    for (let x = 200; x < 400; x++) {
      const rise = Math.floor((x - 200) * Math.tan(Math.PI / 6));
      fill(t, x, x + 1, FLOOR - rise, FLOOR);
    }
    for (let x = 600; x < 700; x++) {
      const rise = Math.floor((x - 600) * Math.tan(Math.PI / 3));
      fill(t, x, x + 1, FLOOR - rise, FLOOR);
    }
    expect(c.canTraverseSlopeInDirection(250, 1, t, c.findSurface(250, FLOOR - 40, FLOOR, t))).toBe(
      true,
    );
    expect(c.canTraverseSlopeInDirection(620, 1, t, c.findSurface(620, FLOOR - 60, FLOOR, t))).toBe(
      false,
    );
  });

  it('does not tunnel through a thin platform when falling fast', () => {
    const t = emptyTerrain();
    fill(t, 0, CONST.TERRAIN_WIDTH, BASE + 150, BASE + 153); // 3px platform
    const e = makeEntity(500, BASE + 20);
    e.body.velocity = { x: 0, y: 40 };
    for (let i = 0; i < 30; i++) step(c, e, t);
    expect(e.y).toBe(BASE + 150 - H);
  });

  it('stops at a ceiling when knocked upward', () => {
    const t = emptyTerrain();
    fill(t, 0, CONST.TERRAIN_WIDTH, FLOOR, FLOOR + 50);
    fill(t, 0, CONST.TERRAIN_WIDTH, FLOOR - 70, FLOOR - 60);
    const e = makeEntity(500, FLOOR - H);
    c.resolveEntityTerrain(e, t, physics);
    e.body.velocity = { x: 0, y: -20 };
    step(c, e, t, 0);
    step(c, e, t, 0);
    expect(e.y - H).toBeGreaterThanOrEqual(FLOOR - 60);
    expect(e.body.velocity.y).toBe(0);
  });

  it('keeps entity x/y in sync with its body', () => {
    const t = emptyTerrain();
    fill(t, 0, CONST.TERRAIN_WIDTH, FLOOR, FLOOR + 50);
    const e = makeEntity(500, FLOOR - 100);
    for (let i = 0; i < 60; i++) {
      step(c, e, t);
      expect(e.x).toBe(e.body.position.x);
      expect(e.y).toBe(e.body.position.y);
    }
  });
});

describe('segmentCircleT', () => {
  it('finds the first contact along a segment that passes through a circle', () => {
    // From x=0 to x=100 along y=0; circle at x=50 radius 10 → contact at x=40.
    expect(segmentCircleT(0, 0, 100, 0, 50, 0, 10)).toBeCloseTo(0.4, 5);
  });

  it('catches a fast shell that skips over the target between frames', () => {
    // Endpoints both 30px from the centre, but the segment passes right through it.
    expect(segmentCircleT(-30, 0, 30, 0, 0, 0, 27)).toBeGreaterThanOrEqual(0);
  });

  it('misses when the segment stays outside', () => {
    expect(segmentCircleT(0, 30, 100, 30, 50, 0, 10)).toBe(-1);
    expect(segmentCircleT(0, 0, 30, 0, 50, 0, 10)).toBe(-1);
  });

  it('returns 0 when starting inside', () => {
    expect(segmentCircleT(50, 0, 100, 0, 50, 0, 10)).toBe(0);
  });
});
