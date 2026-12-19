import * as CONST from './monkeys.constants';
import {
  E,
  NetEntity,
  NetSlot,
  authorityFor,
  bulletByName,
  carveCrater,
  currentHost,
  gameOutcome,
  lerpEntity,
  lerpProjectiles,
  seededRng,
  withSeededRandom,
} from './monkeys-net';

const slot = (uid: string | null, name = 'x'): NetSlot => ({
  uid,
  name,
  vehicleIndex: 0,
  equippedIds: {},
  spawnX: 0,
  voice: 'aiai',
});

describe('seeded randomness', () => {
  it('gives the same sequence for the same seed', () => {
    const a = seededRng(12345);
    const b = seededRng(12345);
    const first = [a(), a(), a(), a()];
    expect([b(), b(), b(), b()]).toEqual(first);
    expect(first.every((n) => n >= 0 && n < 1)).toBe(true);
    expect(new Set(first).size).toBe(4);
  });

  it('gives a different sequence for a different seed', () => {
    expect(seededRng(1)()).not.toBe(seededRng(2)());
  });

  it('swaps Math.random only for the duration of the call', () => {
    const original = Math.random;
    const run = () => withSeededRandom(99, () => [Math.random(), Math.random()]);
    expect(run()).toEqual(run());
    expect(Math.random).toBe(original);
  });

  it('restores Math.random when the call throws', () => {
    const original = Math.random;
    expect(() =>
      withSeededRandom(1, () => {
        throw new Error('boom');
      }),
    ).toThrow('boom');
    expect(Math.random).toBe(original);
  });
});

describe('carveCrater', () => {
  const terrainY = CONST.CANVAS_HEIGHT - CONST.TERRAIN_BASE_Y_OFFSET;
  const solid = () =>
    Array.from({ length: CONST.TERRAIN_WIDTH }, () =>
      new Array<number>(CONST.TERRAIN_STRIP_HEIGHT).fill(1),
    );
  const count = (t: number[][]) => t.reduce((n, col) => n + col.reduce((a, b) => a + b, 0), 0);

  it('clears an ellipse and leaves the rest alone', () => {
    const terrain = solid();
    carveCrater(terrain, { x: 500, y: terrainY + 100, rx: 20, ry: 10 });
    expect(terrain[500][100]).toBe(0);
    expect(terrain[515][100]).toBe(0);
    expect(terrain[500][115]).toBe(1); // outside the short axis
    expect(terrain[530][100]).toBe(1); // outside the long axis
  });

  it('is idempotent, so replaying a crater list is harmless', () => {
    const once = solid();
    const twice = solid();
    const crater = { x: 300, y: terrainY + 50, rx: 30, ry: 30 };
    carveCrater(once, crater);
    carveCrater(twice, crater);
    carveCrater(twice, crater);
    expect(count(twice)).toBe(count(once));
  });

  it('gives the same terrain whatever order craters are applied in', () => {
    const a = solid();
    const b = solid();
    const c1 = { x: 300, y: terrainY + 50, rx: 30, ry: 30 };
    const c2 = { x: 320, y: terrainY + 60, rx: 25, ry: 40 };
    carveCrater(a, c1);
    carveCrater(a, c2);
    carveCrater(b, c2);
    carveCrater(b, c1);
    expect(b).toEqual(a);
  });

  it('ignores craters off the edge of the map', () => {
    const terrain = solid();
    const before = count(terrain);
    carveCrater(terrain, { x: -500, y: terrainY, rx: 20, ry: 20 });
    carveCrater(terrain, { x: 100, y: -500, rx: 20, ry: 20 });
    expect(count(terrain)).toBe(before);
  });
});

describe('bulletByName', () => {
  it('finds weapons and the fragments nested inside them', () => {
    for (const bullet of CONST.PLAYER_BULLETS) {
      expect(bulletByName(bullet.name).name).toBe(bullet.name);
      if (bullet.childBullet) {
        expect(bulletByName(bullet.childBullet.name).name).toBe(bullet.childBullet.name);
      }
    }
  });

  it('falls back to a real bullet for an unknown name', () => {
    expect(bulletByName('no such bullet').name).toBeTruthy();
  });
});

describe('frame interpolation', () => {
  const row = (x: number, y: number, aim = 45, health = 100): NetEntity => {
    const r = new Array<number>(12).fill(0);
    r[E.x] = x;
    r[E.y] = y;
    r[E.aim] = aim;
    r[E.health] = health;
    return r;
  };

  it('glides position and aim, and snaps everything else', () => {
    const shown = lerpEntity(row(100, 200, 40, 100), row(110, 220, 60, 70), 0.5);
    expect(shown[E.x]).toBe(105);
    expect(shown[E.y]).toBe(210);
    expect(shown[E.aim]).toBe(50);
    expect(shown[E.health]).toBe(70);
  });

  it('does not smooth a teleport', () => {
    const shown = lerpEntity(row(100, 200), row(900, 200), 0.5);
    expect(shown[E.x]).toBe(900);
  });

  it('returns the newest row when there is no previous one, or at the end', () => {
    const to = row(10, 20);
    expect(lerpEntity(undefined, to, 0.3)).toBe(to);
    expect(lerpEntity(row(0, 0), to, 1)).toBe(to);
  });

  it('matches projectiles by id and shows new ones where they are', () => {
    const from = [{ i: 1, x: 0, y: 0, o: 0, b: 'a' }];
    const to = [
      { i: 1, x: 10, y: 20, o: 0, b: 'a' },
      { i: 2, x: 50, y: 50, o: 0, b: 'a' },
    ];
    const shown = lerpProjectiles(from, to, 0.5);
    expect(shown[0]).toMatchObject({ i: 1, x: 5, y: 10 });
    expect(shown[1]).toMatchObject({ i: 2, x: 50, y: 50 });
  });
});

describe('who runs a turn', () => {
  it('keeps the original host while they are present', () => {
    expect(currentHost('m', ['a', 'm', 'z'])).toBe('m');
  });

  it('falls to the lowest uid when the host has gone, the same on every client', () => {
    expect(currentHost('m', ['z', 'b', 'c'])).toBe('b');
    expect(currentHost('m', ['c', 'z', 'b'])).toBe('b');
    expect(currentHost('m', [])).toBeNull();
  });

  it("gives a turn to the monkey's own player when they are connected", () => {
    expect(authorityFor(slot('p1'), ['p1', 'host'], 'host')).toBe('p1');
  });

  it('gives computer seats and absent players to the host', () => {
    expect(authorityFor(slot(null), ['p1', 'host'], 'host')).toBe('host');
    expect(authorityFor(slot('gone'), ['p1', 'host'], 'host')).toBe('host');
  });
});

describe('gameOutcome', () => {
  const seats = [slot('a'), slot('b'), slot(null)];

  it('goes on while two or more are standing and one is a person', () => {
    expect(gameOutcome([true, true, true], seats)).toBeNull();
    expect(gameOutcome([true, false, true], seats)).toBeNull();
  });

  it('names the last one standing, person or computer', () => {
    expect(gameOutcome([false, true, false], seats)).toBe(1);
    expect(gameOutcome([false, false, true], seats)).toBe(2);
  });

  it('ends with no winner when everyone is gone', () => {
    expect(gameOutcome([false, false, false], seats)).toBe(-1);
  });

  it('ends with no winner when only computers are left', () => {
    const four = [slot('a'), slot(null), slot(null), slot('b')];
    expect(gameOutcome([false, true, true, false], four)).toBe(-1);
  });
});
