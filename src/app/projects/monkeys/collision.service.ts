import { Injectable, inject } from '@angular/core';
import { Player, Enemy } from './monkeys.types';
import * as CONST from './monkeys.constants';
import { DamageService } from './damage.service';

@Injectable({
  providedIn: 'root',
})
export class CollisionService {
  private damageService = inject(DamageService);

  /** Max height (px) an entity can step up in a single physics step without being blocked. */
  static readonly STEP_UP = 8;
  /** Feet within this many px above a surface count as standing on it. */
  static readonly GROUNDED_ZONE = 3;

  /** Last resolved body position per entity, used to sweep terrain checks between steps. */
  private lastPos = new WeakMap<Player | Enemy, { x: number; y: number }>();

  /** Forget an entity's previous position (spawn / teleport) so the next check doesn't sweep. */
  resetEntity(entity: Player | Enemy) {
    this.lastPos.delete(entity);
  }

  checkPlayerTerrainCollision(player: Player, terrain: number[][], physicsService: any) {
    this.resolveEntityTerrain(player, terrain, physicsService);
  }

  checkEnemiesTerrainCollision(enemies: Enemy[], terrain: number[][], physicsService: any) {
    for (const enemy of enemies) {
      if (enemy.body && enemy.active) this.resolveEntityTerrain(enemy, terrain, physicsService);
    }
  }

  /**
   * Resolve an entity's body against the terrain bitmap, swept from where it was after the
   * previous check:
   *  - horizontally, a rise taller than STEP_UP is a wall and blocks movement (no wall climbing);
   *  - vertically, the floor is the first solid pixel under the feet — not the topmost pixel in
   *    the column — so entities stand under overhangs / in tunnels and never tunnel through floors.
   */
  resolveEntityTerrain(entity: Player | Enemy, terrain: number[][], physicsService: any) {
    const body = entity.body;
    if (!body) return;
    const H = CONST.TANK_HALF_HEIGHT;
    const STEP = CollisionService.STEP_UP;
    let x = body.position.x;
    let y = body.position.y;
    let vx = body.velocity.x;
    let vy = body.velocity.y;

    let prev = this.lastPos.get(entity);
    // Treat big jumps (spawn, respawn, scripted moves) as teleports rather than sweeping them.
    if (!prev || Math.abs(prev.x - x) > 64 || Math.abs(prev.y - y) > 200) prev = { x, y };

    // ── Horizontal: walk column by column toward the new x, stopping at walls ──
    const feet = Math.min(prev.y, y) + H;
    const fromCol = Math.floor(prev.x);
    const toCol = Math.floor(x);
    if (toCol !== fromCol) {
      const dir = Math.sign(toCol - fromCol);
      for (let col = fromCol + dir; col !== toCol + dir; col += dir) {
        if (this.isWallAt(col, feet, terrain)) {
          x = dir > 0 ? col - 0.01 : col + 1;
          vx = 0;
          break;
        }
      }
    }

    // ── Vertical ──
    const prevBottom = prev.y + H;
    let bottom = y + H;
    if (vy < 0 || bottom < prevBottom) {
      // Moving up: stop at a ceiling instead of passing through overhangs.
      const headPrev = prev.y - H;
      const head = y - H;
      for (let py = Math.floor(headPrev); py >= Math.floor(head); py--) {
        if (this.isSolid(x, py, terrain)) {
          y = py + 1 + H;
          bottom = y + H;
          if (vy < 0) vy = 0;
          break;
        }
      }
    }
    const surface = this.findSurface(x, Math.min(prevBottom, bottom) - STEP, bottom, terrain);
    if (surface !== -1 && bottom > surface - CollisionService.GROUNDED_ZONE) {
      if (vy > 0) vy = 0;
      if (bottom > surface) y = surface - H;
      entity.terrainAngle = this.getTerrainAngleAt(x, terrain, surface);
    }

    if (x !== body.position.x || y !== body.position.y) {
      physicsService.Body.setPosition(body, { x, y });
    }
    if (vx !== body.velocity.x || vy !== body.velocity.y) {
      physicsService.Body.setVelocity(body, { x: vx, y: vy });
    }
    // keep entity.x/y in sync with the body so camera / rendering / hit tests never read stale data
    entity.x = x;
    entity.y = y;
    this.lastPos.set(entity, { x, y });
  }

  /** True if the entity (feet at `feetY`) is standing on terrain. */
  isGrounded(
    entity: Player | Enemy,
    terrain: number[][],
    tolerance = CollisionService.GROUNDED_ZONE,
  ) {
    if (!entity.body) return false;
    const bottom = entity.body.position.y + CONST.TANK_HALF_HEIGHT;
    return (
      this.findSurface(
        entity.body.position.x,
        bottom - CollisionService.STEP_UP,
        bottom + tolerance,
        terrain,
      ) !== -1
    );
  }

  /**
   * First terrain surface (world y of a solid pixel) between `fromY` and `toY` in the column at
   * `x`. If `fromY` itself is inside terrain, climbs up (at most STEP_UP*2) to the surface.
   * Returns -1 when there is no surface in range.
   */
  findSurface(x: number, fromY: number, toY: number, terrain: number[][]): number {
    const top = Math.floor(fromY);
    const end = Math.floor(toY);
    if (this.isSolid(x, top, terrain)) {
      let py = top;
      const limit = top - CollisionService.STEP_UP * 2;
      while (py > limit && this.isSolid(x, py - 1, terrain)) py--;
      return py;
    }
    for (let py = top + 1; py <= end; py++) {
      if (this.isSolid(x, py, terrain)) return py;
    }
    return -1;
  }

  /** Is there solid terrain in column `col` between step height and head height? */
  isWallAt(col: number, feetY: number, terrain: number[][]): boolean {
    const stepTop = feetY - CollisionService.STEP_UP - 1;
    const head = feetY - CONST.TANK_HALF_HEIGHT * 2;
    for (let py = stepTop; py >= head; py -= 3) {
      if (this.isSolid(col, py, terrain)) return true;
    }
    return this.isSolid(col, head, terrain);
  }

  /** Is the world-space pixel (x, y) solid terrain? */
  isSolid(x: number, y: number, terrain: number[][]): boolean {
    const ix = Math.floor(x);
    if (ix < 0 || ix >= CONST.TERRAIN_WIDTH) return false;
    const iy = Math.floor(y) - (CONST.CANVAS_HEIGHT - CONST.TERRAIN_BASE_Y_OFFSET);
    if (iy < 0 || iy >= CONST.TERRAIN_STRIP_HEIGHT) return false;
    return terrain[ix]?.[iy] === 1;
  }

  checkEntitiesFall(player: Player, enemies: Enemy[]) {
    // Check player fall
    if (player.y > CONST.CANVAS_HEIGHT + CONST.FALL_THRESHOLD_OFFSET) {
      this.damageService.applyDamage(player, { amount: player.health, source: 'fall' }, 'player');
    }

    // Check enemies fall
    for (const enemy of enemies) {
      if (enemy.active && enemy.y > CONST.CANVAS_HEIGHT + CONST.FALL_THRESHOLD_OFFSET) {
        this.damageService.applyDamage(enemy, { amount: enemy.health, source: 'fall' }, 'enemy');
        // Body removal handled in monkeys-game.service.ts updateEnemies
      }
    }
  }

  /**
   * Returns true if an entity at `entityX` is able to move in `direction` (+1 right, -1 left)
   * based on the forward slope. Shared by moveEntity() and wind-force gating so both systems
   * use identical cliff logic.
   */
  canTraverseSlopeInDirection(
    entityX: number,
    direction: number,
    terrain: number[][],
    feetY?: number,
  ): boolean {
    const lookAheadDist = CONST.TERRAIN_SLOPE_SAMPLE_DISTANCE;
    const lookAheadX = entityX + direction * lookAheadDist;
    if (feetY === undefined) {
      const hCurrent = this.getTerrainHeightAt(entityX, terrain);
      if (hCurrent === -1) return true;
      feetY = hCurrent;
    }
    // Blocked by a ledge taller than STEP_UP right in front of the entity.
    if (this.isWallAt(Math.floor(entityX) + direction, feetY, terrain)) return false;
    // Blocked if the column ahead is solid above the steepest climbable rise.
    const maxRise = Math.tan(CONST.MAX_CLIMB_ANGLE) * lookAheadDist;
    const probeTop = feetY - maxRise - 1;
    for (let py = probeTop; py >= probeTop - CONST.TANK_HALF_HEIGHT; py -= 3) {
      if (this.isSolid(lookAheadX, py, terrain)) return false;
    }
    return true;
  }

  getTerrainHeightAt(x: number, terrain: number[][]): number {
    const ix = Math.floor(x);
    if (ix < 0 || ix >= CONST.TERRAIN_WIDTH) return -1;

    for (let y = 0; y < CONST.TERRAIN_STRIP_HEIGHT; y++) {
      if (terrain[ix] && terrain[ix][y] === 1) {
        return CONST.CANVAS_HEIGHT - CONST.TERRAIN_BASE_Y_OFFSET + y;
      }
    }
    return -1;
  }

  /**
   * Slope angle at `x`. With `nearY` (the surface the entity stands on) the slope is sampled
   * from the surfaces nearest that height, so overhangs above don't skew it.
   */
  getTerrainAngleAt(x: number, terrain: number[][], nearY?: number): number {
    const d = CONST.TERRAIN_SLOPE_SAMPLE_DISTANCE;
    let h1: number;
    let h2: number;
    if (nearY === undefined) {
      h1 = this.getTerrainHeightAt(x - d, terrain);
      h2 = this.getTerrainHeightAt(x + d, terrain);
    } else {
      h1 = this.findSurface(x - d, nearY - d * 2, nearY + d * 2, terrain);
      h2 = this.findSurface(x + d, nearY - d * 2, nearY + d * 2, terrain);
    }
    if (h1 === -1 || h2 === -1) return 0;

    const slope = (h2 - h1) / (2 * d);
    const MAX_ANGLE = Math.PI / 4; // 45° — clamp out crater-edge sampling artifacts
    return Math.max(-MAX_ANGLE, Math.min(MAX_ANGLE, Math.atan(slope)));
  }
}
