import { Injectable, inject } from '@angular/core';
import { MonkeysNetEvents } from './monkeys-net-events.service';
import { carveCrater } from './monkeys-net';
import { Explosion } from './monkeys.types';
import * as CONST from './monkeys.constants';

@Injectable({ providedIn: 'root' })
export class ImpactService {
  private readonly net = inject(MonkeysNetEvents);
  explosions: Explosion[] = [];
  /** The background terrain layer, so craters can be told apart when they are sent to others. */
  depthTerrain: number[][] | null = null;

  pushExplosion(x: number, y: number, bullet: any): void {
    this.net.push({
      k: 'boom',
      x,
      y,
      shape: bullet.explosionShape,
      sprite: bullet.explosionSprite,
    });
    this.explosions.push({
      x,
      y,
      radius: CONST.EXPLOSION_INITIAL_RADIUS,
      maxRadius: CONST.EXPLOSION_MAX_RADIUS,
      life: CONST.EXPLOSION_LIFETIME_FRAMES,
      shape: bullet.explosionShape,
      spriteName: bullet.explosionSprite,
    });
  }

  createCrater(
    centerX: number,
    centerY: number,
    terrain: number[][],
    bullet: any,
    radiusScale = 1,
  ): void {
    let craterRadiusX = bullet.craterRadius * radiusScale;
    let craterRadiusY = bullet.craterRadius * radiusScale;
    if (bullet.explosionShape === 'horizontal_oval') {
      craterRadiusX = bullet.craterRadius * 1.5 * radiusScale;
    } else if (bullet.explosionShape === 'vertical_oval') {
      craterRadiusY = bullet.craterRadius * 1.5 * radiusScale;
    }

    const crater = { x: centerX, y: centerY, rx: craterRadiusX, ry: craterRadiusY };
    carveCrater(terrain, crater);
    this.net.crater({ layer: terrain === this.depthTerrain ? 1 : 0, ...crater });
  }

  updateExplosions(): void {
    for (let i = this.explosions.length - 1; i >= 0; i--) {
      const explosion = this.explosions[i];
      explosion.radius += CONST.EXPLOSION_EXPANSION_RATE;
      explosion.life--;
      if (explosion.life <= 0 || explosion.radius >= explosion.maxRadius) {
        this.explosions.splice(i, 1);
      }
    }
  }
}
