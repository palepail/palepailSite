import { MAX_TYPE, POTION_RADII, PotionWorld } from './physics';

const CONTAINER = { left: 40, right: 360, top: 70, bottom: 450 };

/** Runs the world for `seconds` of simulated time; returns all merges. */
function run(world: PotionWorld, seconds: number) {
  const merges = [];
  for (let t = 0; t < seconds * 60; t++) merges.push(...world.step(1000 / 60));
  return merges;
}

describe('PotionWorld', () => {
  it('merges two same-size potions into the next size', () => {
    const world = new PotionWorld(CONTAINER);
    world.drop(150, 300, 2);
    world.drop(160, 200, 2);
    const merges = run(world, 2);
    expect(merges.map((m) => m.type)).toEqual([3]);
    expect(world.all().map((p) => p.type)).toEqual([3]);
  });

  it('merges potions that are already resting against each other', () => {
    const world = new PotionWorld(CONTAINER);
    // Two medium potions side by side on the floor, touching from the start.
    const r = POTION_RADII[3];
    const a = world.drop(100, CONTAINER.bottom - r, 3);
    const b = world.drop(100 + 2 * r - 1, CONTAINER.bottom - r, 3);
    expect(a.type).toBe(b.type);
    run(world, 1);
    expect(world.all().map((p) => p.type)).toEqual([4]);
  });

  it('never merges one potion twice in a step', () => {
    const world = new PotionWorld(CONTAINER);
    // Three of the same size piled together: one merge, one left over.
    world.drop(200, 420, 1);
    world.drop(200 + POTION_RADII[1] * 2, 420, 1);
    world.drop(200 + POTION_RADII[1], 390, 1);
    run(world, 2);
    const types = world.all().map((p) => p.type).sort();
    expect(types).toEqual([1, 2]);
  });

  it('grows merged potions to full size', () => {
    const world = new PotionWorld(CONTAINER);
    world.drop(200, 300, 4);
    world.drop(205, 200, 4);
    run(world, 2);
    const [merged] = world.all();
    expect(merged.body.circleRadius).toBeCloseTo(POTION_RADII[5], 0);
  });

  it('two of the largest potions vanish for a bonus', () => {
    const world = new PotionWorld(CONTAINER);
    world.drop(120, 300, MAX_TYPE);
    world.drop(280, 100, MAX_TYPE);
    const merges = run(world, 3);
    expect(merges[0]).toMatchObject({ type: MAX_TYPE + 1, points: 1000 });
    expect(world.all()).toHaveLength(0);
  });

  it('keeps every potion inside the container, even a big pile', () => {
    const world = new PotionWorld(CONTAINER);
    let seed = 7;
    const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 40; i++) {
      world.drop(CONTAINER.left + random() * 320, 40, PotionWorld.randomDropType(random));
      run(world, 0.4);
    }
    run(world, 3);
    for (const potion of world.all()) {
      const { x, y } = potion.body.position;
      const r = POTION_RADII[potion.type];
      expect(x - r).toBeGreaterThan(CONTAINER.left - 3);
      expect(x + r).toBeLessThan(CONTAINER.right + 3);
      expect(y + r).toBeLessThan(CONTAINER.bottom + 3);
    }
  });

  it('only counts settled potions above the line toward game over', () => {
    const world = new PotionWorld(CONTAINER);
    world.drop(200, 40, 0);
    // Just dropped and falling: not an overflow.
    expect(world.overflowing()).toBe(false);
    run(world, 2);
    expect(world.overflowing()).toBe(false);
    // Fill the container with big potions that can't merge with each other.
    for (const type of [10, 9, 8, 7, 6, 10]) {
      world.drop(200, 40, type);
      run(world, 1.5);
    }
    run(world, 2);
    expect(world.overflowing()).toBe(true);
  });

  it('steps the same however the frames are sliced', () => {
    const sliced = (frame: number) => {
      const world = new PotionWorld(CONTAINER);
      world.drop(180, 100, 4);
      for (let t = 0; t < 2000; t += frame) world.step(frame);
      return world.all()[0].body.position.y;
    };
    expect(sliced(1000 / 60)).toBeCloseTo(sliced(1000 / 120), 0);
  });

  it('drops small potions, the smallest most often', () => {
    const counts = [0, 0, 0, 0, 0];
    for (let i = 0; i < 3000; i++) counts[PotionWorld.randomDropType()]++;
    expect(counts.every((c) => c > 0)).toBe(true);
    expect(counts[0]).toBeGreaterThan(counts[4] * 2);
  });
});
