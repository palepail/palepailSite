import { TestBed } from '@angular/core/testing';
import { PhysicsService } from './physics.service';
import * as CONST from './monkeys.constants';

describe('PhysicsService wind', () => {
  const g = CONST.GRAVITY_STRENGTH * 0.001 * (1000 / 60) ** 2;
  let p: PhysicsService;
  beforeEach(() => (p = TestBed.inject(PhysicsService)));

  it('is a fixed fraction of gravity at full wind, scaling linearly', () => {
    expect(p.windAccel(1, CONST.WIND_MAX_SPEED, 0).x).toBeCloseTo(CONST.WIND_MAX_ACCEL_G * g, 6);
    expect(p.windAccel(1, CONST.WIND_MAX_SPEED / 2, 0).x).toBeCloseTo(
      (CONST.WIND_MAX_ACCEL_G * g) / 2,
      6,
    );
  });

  it('pushes left for a leftward wind and less for heavier shots', () => {
    expect(p.windAccel(1, 40, Math.PI).x).toBeLessThan(0);
    expect(Math.abs(p.windAccel(8, 40, 0).x)).toBeCloseTo(Math.abs(p.windAccel(1, 40, 0).x) / 8, 6);
  });

  it('is zero with no wind', () => {
    expect(p.windAccel(1, 0, 0)).toEqual({ x: 0, y: 0 });
  });
});
