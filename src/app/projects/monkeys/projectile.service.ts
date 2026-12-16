import { Injectable, inject } from '@angular/core';
import {
  Player,
  Enemy,
  Projectile,
  Explosion,
  DamageText,
  FuseTimerModifier,
  ExplodeOnLowSpeedModifier,
  PlantedMine,
  PoisonZone,
  PoisonZoneModifier,
} from './monkeys.types';
import * as CONST from './monkeys.constants';
import { MonkeysSfxService } from './monkeys-sfx.service';
import { DamageService } from './damage.service';
import { ImpactService } from './impact.service';

@Injectable({
  providedIn: 'root',
})
export class ProjectileService {
  private damageService = inject(DamageService);
  private impactService = inject(ImpactService);

  constructor(private sfxService: MonkeysSfxService) {}

  projectile: Projectile | null = null;
  childProjectiles: Projectile[] = [];
  plantedMines: PlantedMine[] = [];
  poisonZones: PoisonZone[] = [];
  nextBatchId = 0;
  lastImpactPos: { x: number; y: number } | null = null;
  /** Entities whose shield just broke this frame — drained by game service to trigger emotes. */
  shieldBrokeEntities: (Player | Enemy)[] = [];

  get explosions() {
    return this.impactService.explosions;
  }

  isProjectileInFlight(): boolean {
    return this.projectile !== null || this.childProjectiles.length > 0;
  }

  get damageTexts(): DamageText[] {
    return this.damageService.damageTexts;
  }

  updateTrajectoryProjectile(
    terrain: number[][],
    physicsService: any,
    player: Player,
    enemies: Enemy[],
    depthTerrain?: number[][],
  ) {
    if (!this.projectile) return;

    // Physics-primary projectile (e.g. apple) — delegate to separate update
    if (this.projectile.body && !this.projectile.trajectory) {
      this.updatePhysicsPrimaryProjectile(terrain, physicsService, player, enemies, depthTerrain);
      return;
    }

    if (!this.projectile.trajectory || this.projectile.trajectoryIndex === undefined) return;

    const index = this.projectile.trajectoryIndex;
    const positions = this.projectile.trajectory;

    if (index >= positions.length) {
      this.destroyTrajectoryProjectile(terrain, player, enemies, physicsService, depthTerrain);
      return;
    }

    // Set position to current trajectory point
    const prevX = this.projectile.x;
    const prevY = this.projectile.y;
    this.projectile.x = positions[index].x;
    this.projectile.y = positions[index].y;

    // Check if projectile went off game area
    if (
      this.projectile.x < -CONST.OFFSCREEN_EXPLODE_MARGIN_X ||
      this.projectile.x > CONST.TERRAIN_WIDTH + CONST.OFFSCREEN_EXPLODE_MARGIN_X ||
      this.projectile.y > CONST.TERRAIN_HEIGHT + CONST.OFFSCREEN_EXPLODE_MARGIN_Y_BOTTOM ||
      this.projectile.y < -CONST.OFFSCREEN_EXPLODE_MARGIN_Y_TOP
    ) {
      this.destroyTrajectoryProjectile(terrain, player, enemies, physicsService, depthTerrain);
      return;
    }

    // Sweep the segment from previous position to current position to catch tunneling
    const terrainY = CONST.CANVAS_HEIGHT - CONST.TERRAIN_BASE_Y_OFFSET;
    const segDx = this.projectile.x - prevX;
    const segDy = this.projectile.y - prevY;
    const segLen = Math.sqrt(segDx * segDx + segDy * segDy);
    const steps = Math.ceil(segLen);
    let hitX = this.projectile.x;
    let hitY = this.projectile.y;
    let terrainHit = false;
    // Where along this segment (if anywhere) the shell reaches an entity/shield — terrain only
    // counts if it is struck before that point.
    const entityT = this.entityHitT(this.projectile, player, enemies, prevX, prevY);
    for (let s = 0; s <= steps; s++) {
      const t = steps === 0 ? 1 : s / steps;
      if (entityT >= 0 && t > entityT) break;
      const sx = Math.floor(prevX + segDx * t);
      const sy = Math.floor(prevY + segDy * t);
      const localY = sy - terrainY;
      if (
        sx >= 0 &&
        sx < CONST.TERRAIN_WIDTH &&
        localY >= 0 &&
        localY < terrain[sx]?.length &&
        terrain[sx][localY] === 1
      ) {
        hitX = sx;
        hitY = sy;
        terrainHit = true;
        break;
      }
    }
    if (terrainHit) {
      this.projectile.x = hitX;
      this.projectile.y = hitY;
      this.destroyTrajectoryProjectile(terrain, player, enemies, physicsService, depthTerrain);
      return;
    }
    if (entityT >= 0) {
      // Reached an entity before any terrain: stop at the contact point and resolve the hit
      // (shield deflection or direct hit) there.
      this.projectile.x = prevX + segDx * entityT;
      this.projectile.y = prevY + segDy * entityT;
    }

    // Check offset neighbours at current position for near-miss terrain
    const px = Math.floor(this.projectile.x);
    const py = Math.floor(this.projectile.y);
    const terrainLocalY = py - terrainY;

    if (
      entityT < 0 &&
      px >= 0 &&
      px < CONST.TERRAIN_WIDTH &&
      terrainLocalY >= 0 &&
      terrainLocalY < terrain[px]?.length &&
      terrain[px][terrainLocalY] === 1
    ) {
      this.destroyTrajectoryProjectile(terrain, player, enemies, physicsService, depthTerrain);
      return;
    }

    // Check offsets for collision
    const checkOffsets = [
      [-1, 0],
      [1, 0],
      [0, -1],
      [0, 1],
    ];
    let collided = false;
    for (const [offsetX, offsetY] of checkOffsets) {
      const checkX = px + offsetX;
      const checkY = py + offsetY;
      const terrainCheckY = checkY - terrainY;

      if (
        checkX >= 0 &&
        checkX < CONST.TERRAIN_WIDTH &&
        terrainCheckY >= 0 &&
        terrainCheckY < terrain[checkX]?.length &&
        terrain[checkX][terrainCheckY] === 1
      ) {
        collided = true;
        break;
      }
    }
    if (collided && entityT < 0) {
      this.destroyTrajectoryProjectile(terrain, player, enemies, physicsService, depthTerrain);
      return;
    }

    // Check shield boundary (skipped for ignore_shield bullets e.g. poison zone)
    if (!this.projectile.bullet.modifiers?.some((m) => m.type === 'ignore_shield')) {
      const shieldedEntities: (Player | Enemy)[] = [player, ...enemies];
      for (const entity of shieldedEntities) {
        if (!entity.active) continue;
        const shield = entity.vehicle?.shieldRadius;
        if (!shield || (entity.currentShieldHealth ?? 0) <= 0) continue;
        if ((this.projectile.owner as object) === (entity as object)) continue;
        const sdx = this.projectile.x - entity.x;
        const sdy = this.projectile.y - entity.y;
        const sdist = Math.sqrt(sdx * sdx + sdy * sdy);
        const ownerDist = Math.hypot(
          this.projectile.owner.x - entity.x,
          this.projectile.owner.y - entity.y,
        );
        if (sdist < shield + 0.01 && ownerDist >= shield) {
          const scale = shield / Math.max(sdist, 0.001);
          this.projectile.x = entity.x + sdx * scale;
          this.projectile.y = entity.y + sdy * scale;
          entity.currentShieldHealth = Math.max(
            0,
            (entity.currentShieldHealth ?? 0) - this.projectile.bullet.damage,
          );
          entity.shieldHitAngle = Math.atan2(sdy, sdx);
          if ((entity.currentShieldHealth ?? 0) <= 0) {
            this.sfxService.play({ category: 'shield_break' });
            this.shieldBrokeEntities.push(entity);
          }
          // Shield deflects projectile whether it broke or held
          const hasBounce =
            this.projectile.bullet.modifiers?.some(
              (m) => m.type === 'bounce_entity' || m.type === 'bounce_terrain',
            ) ?? false;
          if (hasBounce) {
            this.sfxService.play({ category: 'bounce' });
            // Reflect the trajectory off the shield normal
            const nx = sdx / Math.max(sdist, 0.001);
            const ny = sdy / Math.max(sdist, 0.001);
            const positions = this.projectile.trajectory!;
            const idx = this.projectile.trajectoryIndex!;
            for (let i = idx + 1; i < positions.length; i++) {
              const rx = positions[i].x - entity.x;
              const ry = positions[i].y - entity.y;
              const dot2 = rx * nx + ry * ny;
              positions[i].x = entity.x + rx - 2 * dot2 * nx;
              positions[i].y = entity.y + ry - 2 * dot2 * ny;
            }
            return;
          }
          this.sfxService.play({ category: this.projectile.bullet.sfxImpact ?? 'explosion' });
          this.destroyTrajectoryProjectile(terrain, player, enemies, physicsService, depthTerrain);
          return;
        }
      }
    }

    // Check collision with entities (swept from the previous trajectory point)
    if (this.checkEntityCollisions(this.projectile, player, enemies, prevX, prevY)) {
      this.destroyTrajectoryProjectile(terrain, player, enemies, physicsService, depthTerrain);
      return;
    }

    // Advance to next position
    this.projectile.trajectoryIndex++;
  }

  destroyTrajectoryProjectile(
    terrain: number[][],
    player: Player,
    enemies: Enemy[],
    physicsService: any,
    depthTerrain?: number[][],
  ) {
    if (!this.projectile) return;

    const explosionX = this.projectile.x;
    const explosionY = this.projectile.y;
    const projectileSnapshot = this.projectile;

    // Stick-on-terrain: plant mine instead of exploding
    if (projectileSnapshot.bullet.modifiers?.some((m) => m.type === 'stick_on_terrain')) {
      this.plantMine(projectileSnapshot, explosionX, explosionY, terrain, player, enemies);
      this.projectile = null;
      return;
    }

    // Poison-zone: plant an animated poison cloud instead of exploding
    const poisonMod = projectileSnapshot.bullet.modifiers?.find((m) => m.type === 'poison_zone') as
      PoisonZoneModifier | undefined;
    if (poisonMod) {
      this.sfxService.play({ category: projectileSnapshot.bullet.sfxImpact ?? 'explosion' });
      this.poisonZones.push({
        x: explosionX,
        y: explosionY,
        vy: 0,
        owner: projectileSnapshot.owner,
        radius: poisonMod.radius,
        damage: poisonMod.damage,
        turnsUntilExpiry: 2,
        rootBulletName: projectileSnapshot.rootBulletName,
        grounded: false,
        spawnMs: Date.now(),
      });
      this.lastImpactPos = { x: explosionX, y: explosionY };
      this.projectile = null;
      return;
    }

    this.sfxService.play({ category: projectileSnapshot.bullet.sfxImpact ?? 'explosion' });

    this.impactService.pushExplosion(explosionX, explosionY, projectileSnapshot.bullet);

    // Create crater first so the knockback wall-check uses post-explosion terrain.
    this.impactService.createCrater(explosionX, explosionY, terrain, projectileSnapshot.bullet);
    if (depthTerrain) {
      const depthScale = 0.45 + Math.random() * 0.35; // 0.45x–0.80x random size
      const offsetX = (Math.random() - 0.5) * 20; // ±10px random offset
      const offsetY = (Math.random() - 0.5) * 20;
      this.impactService.createCrater(
        explosionX + offsetX,
        explosionY + offsetY,
        depthTerrain,
        projectileSnapshot.bullet,
        depthScale,
      );
    }

    this.calculateExplosionDamage(
      explosionX,
      explosionY,
      projectileSnapshot,
      player,
      enemies,
      physicsService,
      terrain,
    );

    this.lastImpactPos = { x: explosionX, y: explosionY };

    // Spawn child projectiles if this bullet has a child tier
    if (projectileSnapshot.bullet.childBullet && (projectileSnapshot.bullet.childCount ?? 0) > 0) {
      this.spawnChildProjectiles(
        explosionX,
        explosionY,
        projectileSnapshot.owner,
        projectileSnapshot.bullet,
        physicsService,
        projectileSnapshot.rootBulletName,
      );
    }

    this.projectile = null;
  }

  calculateExplosionDamage(
    explosionX: number,
    explosionY: number,
    projectile: any,
    player: Player,
    enemies: Enemy[],
    physicsService: any,
    terrain: number[][],
  ) {
    const maxDamage = projectile.bullet.damage;
    const damageRadius = projectile.bullet.explosionRadius ?? 50;
    let radiusX = damageRadius;
    let radiusY = damageRadius;
    if (projectile.bullet.explosionShape === 'horizontal_oval') {
      radiusX = damageRadius * 1.5;
    } else if (projectile.bullet.explosionShape === 'vertical_oval') {
      radiusY = damageRadius * 1.5;
    }
    // For 'circle', keep as is

    const attackerName = (projectile.owner as Player | Enemy).displayName ?? 'Unknown';
    const weaponName = projectile.rootBulletName;

    /** Returns { inRange, effectiveDist } for an entity considering all hitbox spheres. */
    const getExplosionHit = (
      entity: Player | Enemy,
    ): { inRange: boolean; effectiveDist: number } => {
      // Base hitbox
      const dx = entity.x - explosionX;
      const dy = entity.y - explosionY;
      const baseDist = Math.sqrt(dx * dx + dy * dy);
      let bestEffective = Math.max(0, baseDist - CONST.TANK_COLLISION_RADIUS);
      let inRange = Math.sqrt((dx / radiusX) ** 2 + (dy / radiusY) ** 2) <= 1;
      // Extra hitboxes
      for (const hb of entity.vehicle?.hitboxes ?? []) {
        const hbX = entity.x + entity.facing * (hb.offX ?? 0) - explosionX;
        const hbY = entity.y + hb.offY - explosionY;
        const hbDist = Math.sqrt(hbX * hbX + hbY * hbY);
        const hbEffective = Math.max(0, hbDist - hb.radius);
        if (Math.sqrt((hbX / radiusX) ** 2 + (hbY / radiusY) ** 2) <= 1) {
          inRange = true;
        }
        if (hbEffective < bestEffective) {
          bestEffective = hbEffective;
        }
      }
      return { inRange, effectiveDist: bestEffective };
    };

    // Damage player
    if (player.active) {
      const { inRange, effectiveDist } = getExplosionHit(player);
      if (inRange) {
        const damage = Math.round(maxDamage * Math.max(0, 1 - effectiveDist / radiusX));
        const rawDamage = projectile.owner === player ? damage * 0.5 : damage;
        const actualDamage = Math.round(rawDamage * (1 - (player.vehicle.armor ?? 0)));
        this.damageService.applyDamage(
          player,
          { amount: actualDamage, source: 'explosion', attackerName, weaponName },
          'player',
        );
        physicsService.applyExplosionKnockback(
          player,
          explosionX,
          explosionY,
          projectile,
          radiusX,
          radiusY,
        );
      }
    }

    // Damage enemies
    for (const enemy of enemies) {
      if (enemy.active) {
        const { inRange, effectiveDist } = getExplosionHit(enemy);
        if (inRange) {
          const damage = Math.round(
            maxDamage * Math.max(0, 1 - effectiveDist / radiusX) * (1 - (enemy.vehicle.armor ?? 0)),
          );
          const result = this.damageService.applyDamage(
            enemy,
            { amount: damage, source: 'explosion', attackerName, weaponName },
            'enemy',
          );
          physicsService.applyExplosionKnockback(
            enemy,
            explosionX,
            explosionY,
            projectile,
            radiusX,
            radiusY,
          );
          if (projectile.owner === player && player.vehicle.lifesteal && result.actualAmount > 0) {
            const heal = Math.round(result.actualAmount * (player.vehicle.lifesteal / 100));
            if (heal > 0) {
              player.health = Math.min(player.health + heal, player.vehicle.health);
              this.damageService.damageTexts.push({
                x: player.x,
                y: player.y - 30,
                damage: heal,
                life: CONST.DAMAGE_TEXT_LIFETIME,
                isHeal: true,
              });
            }
          }
          if (result.wasKilled && enemy.body) {
            physicsService.removeBody(enemy.body);
          }
        }
      }
    }

    // Destroy planted mines caught in the blast from a different weapon type (no chain detonation).
    // Same-type mines are immune (e.g. corn explosion won't destroy other corn mines).
    for (let mi = this.plantedMines.length - 1; mi >= 0; mi--) {
      const mine = this.plantedMines[mi];
      if (mine.rootBulletName === projectile.rootBulletName) continue;
      const mdx = mine.x - explosionX;
      const mdy = mine.y - explosionY;
      const mDist = Math.sqrt(mdx * mdx + mdy * mdy);
      if (mDist <= radiusX) {
        this.plantedMines.splice(mi, 1);
      }
    }
  }

  private findChildShieldHit(
    child: Projectile,
    player: Player,
    enemies: Enemy[],
  ): Player | Enemy | null {
    const entities: (Player | Enemy)[] = [player, ...enemies];
    for (const entity of entities) {
      if (!entity.active) continue;
      if ((entity as object) === (child.owner as object)) continue;
      const shield = entity.vehicle?.shieldRadius;
      if (!shield || (entity.currentShieldHealth ?? 0) <= 0) continue;
      const dx = child.x - entity.x;
      const dy = child.y - entity.y;
      if (Math.sqrt(dx * dx + dy * dy) < shield) return entity;
    }
    return null;
  }

  private findEntityCollision(
    child: Projectile,
    player: Player,
    enemies: Enemy[],
  ): Player | Enemy | null {
    const entities: (Player | Enemy)[] = [player, ...enemies];
    const ownerGrace = Date.now() - (child.spawnTimeMs ?? 0) < 500;
    for (const entity of entities) {
      if (!entity.active) continue;
      if (ownerGrace && (entity as object) === (child.owner as object)) continue;
      const dx = entity.x - child.x;
      const baseR = CONST.PROJECTILE_RADIUS + CONST.TANK_COLLISION_RADIUS;
      // Base hitbox
      if (Math.sqrt(dx * dx + (entity.y - child.y) ** 2) < baseR) return entity;
      // Extra hitboxes (e.g. snowman upper sphere)
      for (const hb of entity.vehicle?.hitboxes ?? []) {
        const hbR = CONST.PROJECTILE_RADIUS + hb.radius;
        const hbX = entity.x + entity.facing * (hb.offX ?? 0);
        const hbDx = hbX - child.x;
        if (Math.sqrt(hbDx * hbDx + (entity.y + hb.offY - child.y) ** 2) < hbR) return entity;
      }
    }
    return null;
  }

  /**
   * Earliest point along the segment (fromX,fromY) → (projectile.x,projectile.y) where the
   * projectile touches an entity hitbox or shield. Returns t in [0,1], or -1 for no hit.
   * Sweeping the segment (instead of testing only the end point) stops fast shells from
   * passing straight through a target between two frames.
   */
  entityHitT(
    projectile: Projectile,
    player: Player,
    enemies: Enemy[],
    fromX = projectile.x,
    fromY = projectile.y,
  ): number {
    const entities: (Player | Enemy)[] = [player, ...enemies];
    const ignoresShield =
      projectile.bullet.modifiers?.some((m) => m.type === 'ignore_shield') ?? false;
    // Brief owner grace so a shell can't clip its own (extra) hitboxes as it leaves the barrel.
    const ownerGrace =
      projectile.spawnTimeMs !== undefined && Date.now() - projectile.spawnTimeMs < 150;
    const x1 = projectile.x;
    const y1 = projectile.y;
    let best = -1;
    const consider = (cx: number, cy: number, r: number) => {
      const t = segmentCircleT(fromX, fromY, x1, y1, cx, cy, r);
      if (t >= 0 && (best < 0 || t < best)) best = t;
    };

    for (const entity of entities) {
      if (!entity.active) continue;
      const isOwner = (entity as object) === (projectile.owner as object);

      if (!(isOwner && ownerGrace)) {
        // Direct body hit using gameplay collision radius (tighter than visual TANK_BODY_RADIUS)
        consider(entity.x, entity.y, CONST.PROJECTILE_RADIUS + CONST.TANK_COLLISION_RADIUS);
        // Extra hitboxes (e.g. snowman upper sphere)
        for (const hb of entity.vehicle?.hitboxes ?? []) {
          consider(
            entity.x + entity.facing * (hb.offX ?? 0),
            entity.y + hb.offY,
            CONST.PROJECTILE_RADIUS + hb.radius,
          );
        }
      }

      // Shield hit (skip owner, shields with no health, and ignore_shield bullets)
      if (!ignoresShield && !isOwner) {
        const shield = entity.vehicle?.shieldRadius;
        if (shield && (entity.currentShieldHealth ?? 0) > 0) consider(entity.x, entity.y, shield);
      }
    }
    return best;
  }

  /**
   * Swept entity hit test. On a hit, moves the projectile back to the contact point (so the
   * explosion happens where it struck, not past the target) and returns true.
   */
  checkEntityCollisions(
    projectile: Projectile,
    player: Player,
    enemies: Enemy[],
    fromX?: number,
    fromY?: number,
  ): boolean {
    const prev = projectile.body?.positionPrev;
    const x0 = fromX ?? prev?.x ?? projectile.x;
    const y0 = fromY ?? prev?.y ?? projectile.y;
    const t = this.entityHitT(projectile, player, enemies, x0, y0);
    if (t < 0) return false;
    projectile.x = x0 + (projectile.x - x0) * t;
    projectile.y = y0 + (projectile.y - y0) * t;
    return true;
  }

  spawnShotgunPellets(
    barrelX: number,
    barrelY: number,
    aimAngleRad: number,
    owner: Player | Enemy,
    bullet: any,
    physicsService: any,
    rootBulletName: string = '',
  ): void {
    const pellet = bullet.childBullet;
    if (!pellet) return;
    const count: number = bullet.shotgunCount ?? 1;
    const spread: number = bullet.shotgunSpreadRad ?? 0;
    for (let i = 0; i < count; i++) {
      const deviation = (Math.random() - 0.5) * spread;
      const angleRad = aimAngleRad + deviation;
      // Negate Y because canvas Y increases downward but aimAngleRad uses math convention
      const speed = pellet.speed * (0.85 + Math.random() * 0.3);
      const vx = Math.cos(angleRad) * speed;
      const vy = -Math.sin(angleRad) * speed;

      const body = physicsService.Bodies.circle(barrelX, barrelY, CONST.PROJECTILE_RADIUS, {
        frictionAir: 0.015,
        restitution: 0,
        friction: CONST.PROJECTILE_FRICTION,
      });
      physicsService.Body.setVelocity(body, { x: vx, y: vy });
      physicsService.World.add(physicsService.world, body);

      this.childProjectiles.push({
        body,
        x: barrelX,
        y: barrelY,
        owner,
        bullet: pellet,
        rootBulletName: rootBulletName || bullet.name || '',
        spawnTimeMs: Date.now(),
        spinRate: (Math.random() * 8 + 4) * (Math.random() < 0.5 ? 1 : -1),
      });
    }
  }

  private updatePhysicsPrimaryProjectile(
    terrain: number[][],
    physicsService: any,
    player: Player,
    enemies: Enemy[],
    depthTerrain?: number[][],
  ): void {
    const proj = this.projectile!;
    const body = proj.body!;
    const terrainBaseY = CONST.CANVAS_HEIGHT - CONST.TERRAIN_BASE_Y_OFFSET;

    // Apply wind (shared formula with the trajectory preview)
    physicsService.applyWindToProjectile(body, proj.bullet.weight);

    // Sync world-space position
    proj.x = body.position.x;
    proj.y = body.position.y;

    // Out-of-bounds — destroy
    if (
      proj.x < -CONST.OFFSCREEN_EXPLODE_MARGIN_X ||
      proj.x > CONST.TERRAIN_WIDTH + CONST.OFFSCREEN_EXPLODE_MARGIN_X ||
      proj.y > CONST.TERRAIN_HEIGHT + CONST.OFFSCREEN_EXPLODE_MARGIN_Y_BOTTOM ||
      proj.y < -CONST.OFFSCREEN_EXPLODE_MARGIN_Y_TOP
    ) {
      this.destroyTrajectoryProjectile(terrain, player, enemies, physicsService, depthTerrain);
      return;
    }

    // Explode when rolling average speed falls below threshold.
    // Using a 30-frame window prevents hang-time at the arc apex from triggering the explosion.
    const lowSpeedModifier = proj.bullet.modifiers?.find(
      (m) => m.type === 'explode_on_low_speed',
    ) as ExplodeOnLowSpeedModifier | undefined;
    if (lowSpeedModifier) {
      const vel = body.velocity;
      const spd = Math.sqrt(vel.x * vel.x + vel.y * vel.y);
      proj.lowSpeedSamples ??= [];
      proj.lowSpeedSamples.push(spd);
      if (proj.lowSpeedSamples.length > 30) proj.lowSpeedSamples.shift();
      if (proj.lowSpeedSamples.length === 30) {
        const avgSpd = proj.lowSpeedSamples.reduce((a, b) => a + b, 0) / 30;
        if (avgSpd < lowSpeedModifier.threshold) {
          this.destroyTrajectoryProjectile(terrain, player, enemies, physicsService, depthTerrain);
          return;
        }
      }
    }

    // Shield boundary check
    const shieldedTarget = this.findChildShieldHit(proj, player, enemies);
    if (shieldedTarget) {
      const sdx = proj.x - shieldedTarget.x;
      const sdy = proj.y - shieldedTarget.y;
      const sdist = Math.max(Math.sqrt(sdx * sdx + sdy * sdy), 0.001);
      shieldedTarget.currentShieldHealth = Math.max(
        0,
        (shieldedTarget.currentShieldHealth ?? 0) - proj.bullet.damage,
      );
      shieldedTarget.shieldHitAngle = Math.atan2(sdy, sdx);
      if ((shieldedTarget.currentShieldHealth ?? 0) <= 0) {
        this.sfxService.play({ category: 'shield_break' });
        this.shieldBrokeEntities.push(shieldedTarget);
      }
      // Shield deflects projectile whether it broke or held
      const hasBounce =
        proj.bullet.modifiers?.some(
          (m) => m.type === 'bounce_entity' || m.type === 'bounce_terrain',
        ) ?? false;
      if (hasBounce) {
        const nx = sdx / sdist;
        const ny = sdy / sdist;
        const vel = body.velocity;
        const dot = vel.x * nx + vel.y * ny;
        const restitution = 0.7;
        physicsService.Body.setVelocity(body, {
          x: (vel.x - 2 * dot * nx) * restitution,
          y: (vel.y - 2 * dot * ny) * restitution,
        });
        // Push projectile out to the shield surface
        const pushDist = (shieldedTarget.vehicle.shieldRadius ?? 0) + CONST.PROJECTILE_RADIUS + 2;
        physicsService.Body.setPosition(body, {
          x: shieldedTarget.x + nx * pushDist,
          y: shieldedTarget.y + ny * pushDist,
        });
        this.sfxService.play({ category: 'bounce' });
        return;
      }
      this.sfxService.play({ category: proj.bullet.sfxImpact ?? 'explosion' });
      physicsService.World.remove(physicsService.world, body);
      this.projectile = null;
      return;
    }

    // Entity collision — bounce or explode
    const hasBounceEntity = proj.bullet.modifiers?.some((m) => m.type === 'bounce_entity') ?? false;
    if (hasBounceEntity) {
      const hitEntity = this.findEntityCollision(proj, player, enemies);
      if (hitEntity) {
        const vel = body.velocity;
        const speed = Math.sqrt(vel.x * vel.x + vel.y * vel.y);
        const dx = proj.x - hitEntity.x;
        const dy = proj.y - hitEntity.y;
        const dist = Math.max(Math.sqrt(dx * dx + dy * dy), 0.001);
        const nx = dx / dist;
        const ny = dy / dist;
        const dot = vel.x * nx + vel.y * ny;
        const restitution = 0.6;
        physicsService.Body.setVelocity(body, {
          x: (vel.x - 2 * dot * nx) * restitution,
          y: (vel.y - 2 * dot * ny) * restitution,
        });
        const pushDist = CONST.PROJECTILE_RADIUS + CONST.TANK_COLLISION_RADIUS + 2;
        physicsService.Body.setPosition(body, {
          x: hitEntity.x + nx * pushDist,
          y: hitEntity.y + ny * pushDist,
        });
        this.sfxService.play({ category: 'bounce' });
        const speedRatio = Math.min(1, speed / proj.bullet.speed);
        const armor = hitEntity.vehicle.armor ?? 0;
        const rawDamage = Math.round(proj.bullet.damage * speedRatio * (1 - armor));
        const attackerName = (proj.owner as Player | Enemy).displayName ?? 'Unknown';
        const isPlayer = (hitEntity as object) === (player as object);
        this.damageService.applyDamage(
          hitEntity,
          { amount: rawDamage, source: 'explosion', attackerName, weaponName: proj.rootBulletName },
          isPlayer ? 'player' : 'enemy',
        );
        physicsService.applyExplosionKnockback(
          hitEntity,
          proj.x,
          proj.y,
          proj,
          proj.bullet.explosionRadius,
          proj.bullet.explosionRadius,
        );
        return;
      }
    } else {
      if (this.checkEntityCollisions(proj, player, enemies)) {
        this.destroyTrajectoryProjectile(terrain, player, enemies, physicsService, depthTerrain);
        return;
      }
    }

    // Terrain hit check
    const r = CONST.PROJECTILE_RADIUS;
    const tbY = Math.floor(terrainBaseY);
    const isTerrainAt = (wx: number, wy: number): boolean => {
      const col = Math.floor(wx);
      const ly = Math.floor(wy) - tbY;
      return (
        col >= 0 &&
        col < CONST.TERRAIN_WIDTH &&
        ly >= 0 &&
        ly < (terrain[col]?.length ?? 0) &&
        terrain[col][ly] === 1
      );
    };
    const bottomHit = isTerrainAt(proj.x, proj.y + r) || isTerrainAt(proj.x, proj.y);
    const lateralHit = isTerrainAt(proj.x + r, proj.y) || isTerrainAt(proj.x - r, proj.y);
    const terrainHit = bottomHit || lateralHit;

    if (terrainHit) {
      const bounceTerrainMod = proj.bullet.modifiers?.find((m) => m.type === 'bounce_terrain') as
        import('./monkeys.types').BounceTerrainModifier | undefined;
      if (!bounceTerrainMod) {
        this.destroyTrajectoryProjectile(terrain, player, enemies, physicsService, depthTerrain);
        return;
      }
      const px = Math.floor(proj.x);
      const colData = terrain[px];
      let surfaceWorldY = proj.y - r;
      if (colData) {
        // Scan downward from bullet center — finds floor below, not cliff top above.
        const startLY = Math.max(0, Math.floor(proj.y) - tbY);
        for (let ly = startLY; ly < colData.length; ly++) {
          if (colData[ly] === 1) {
            surfaceWorldY = tbY + ly;
            break;
          }
        }
      }
      const getSY = (col: number): number => {
        if (col < 0 || col >= CONST.TERRAIN_WIDTH) return surfaceWorldY;
        const cd = terrain[col];
        if (!cd) return surfaceWorldY;
        for (let ly = 0; ly < cd.length; ly++) {
          if (cd[ly] === 1) return tbY + ly;
        }
        return surfaceWorldY;
      };
      let nx: number, ny: number;
      if (lateralHit && !bottomHit) {
        // Cliff face — getSY returns the cliff top, not the face. Use horizontal outward normal.
        const hitRight = isTerrainAt(proj.x + r, proj.y);
        nx = hitRight ? -1 : 1;
        ny = 0;
      } else {
        const span = 4;
        const slope = (getSY(px + span) - getSY(px - span)) / (span * 2);
        nx = slope;
        ny = -1;
        const nLen = Math.sqrt(nx * nx + 1);
        nx /= nLen;
        ny /= nLen;
      }

      const vel = body.velocity;
      const dot = vel.x * nx + vel.y * ny;
      if (dot < 0) {
        const restitution = bounceTerrainMod.restitution ?? 0.35;
        // Use the normal-component speed to decide bounce vs roll.
        // Using total post-bounce speed falsely classifies rolling as a bounce
        // because the large horizontal speed dominates the total.
        const normalImpactSpeed = Math.abs(dot) * restitution;
        if (normalImpactSpeed > 1.5) {
          const bouncedVx = (vel.x - 2 * dot * nx) * restitution;
          const bouncedVy = (vel.y - 2 * dot * ny) * restitution;
          physicsService.Body.setVelocity(body, { x: bouncedVx, y: bouncedVy });
          this.sfxService.play({ category: 'bounce' });
        } else {
          const ROLLING_FRICTION = 0.97;
          physicsService.Body.setVelocity(body, {
            x: (vel.x - dot * nx) * ROLLING_FRICTION,
            y: (vel.y - dot * ny) * ROLLING_FRICTION,
          });
        }
      }
      // Depenetration: push out of floor whenever bottomHit, regardless of lateralHit.
      // In a tight crater both flags are true simultaneously, causing the old
      // !lateralHit guard to skip the snap and let gravity accumulate.
      if (bottomHit) {
        physicsService.Body.setPosition(body, { x: proj.x, y: getSY(px) - r - 1 });
        proj.y = getSY(px) - r - 1; // keep render in sync
      }
    }
  }

  spawnPhysicsPrimaryProjectile(
    barrelX: number,
    barrelY: number,
    aimAngleRad: number,
    owner: Player | Enemy,
    bullet: any,
    physicsService: any,
    rootBulletName: string = '',
    power: number = 200,
  ): void {
    const speed = (power / 100) * bullet.speed;
    const vx = Math.cos(aimAngleRad) * speed;
    const vy = -Math.sin(aimAngleRad) * speed;

    const body = physicsService.Bodies.circle(barrelX, barrelY, CONST.PROJECTILE_RADIUS, {
      frictionAir: 0,
      restitution: 0.75,
      friction: CONST.PROJECTILE_FRICTION,
    });
    physicsService.Body.setVelocity(body, { x: vx, y: vy });
    physicsService.World.add(physicsService.world, body);

    this.projectile = {
      body,
      x: barrelX,
      y: barrelY,
      owner,
      bullet,
      rootBulletName: rootBulletName || bullet.name || '',
      spawnTimeMs: Date.now(),
      spinRate: (Math.random() * 8 + 4) * (Math.random() < 0.5 ? 1 : -1),
    };
  }

  spawnChildProjectiles(
    impactX: number,
    impactY: number,
    owner: Player | Enemy,
    parentBullet: any,
    physicsService: any,
    rootBulletName: string = '',
  ): void {
    const childBullet = parentBullet.childBullet;
    const childCount: number = parentBullet.childCount ?? 1;
    if (!childBullet) return;

    // Spawn fragments raised above the impact point so they start outside the
    // entity's collision radius (PROJECTILE_RADIUS + TANK_COLLISION_RADIUS) and don't
    // detonate on the very first update tick.
    const spawnOffsetY = -(CONST.PROJECTILE_RADIUS + CONST.TANK_COLLISION_RADIUS + 2);
    const spawnY = impactY + spawnOffsetY;

    // Spread childCount angles evenly from -60° to +60° from straight up
    for (let i = 0; i < childCount; i++) {
      const spreadFraction = childCount === 1 ? 0 : i / (childCount - 1) - 0.5;
      const spreadAngleDeg = spreadFraction * 120; // -60° to +60°
      const angleRad = -Math.PI / 2 + (spreadAngleDeg * Math.PI) / 180;

      const speed = childBullet.speed * 0.4;
      const vx = Math.cos(angleRad) * speed;
      const vy = Math.sin(angleRad) * speed;

      const body = physicsService.Bodies.circle(impactX, spawnY, CONST.PROJECTILE_RADIUS, {
        frictionAir: 0,
        restitution: 0,
        friction: CONST.PROJECTILE_FRICTION,
      });
      physicsService.Body.setVelocity(body, { x: vx, y: vy });
      physicsService.World.add(physicsService.world, body);

      this.childProjectiles.push({
        body,
        x: impactX,
        y: spawnY,
        owner,
        bullet: childBullet,
        rootBulletName: rootBulletName || parentBullet.name || '',
        spawnTimeMs: Date.now(),
        spinRate: (Math.random() * 8 + 4) * (Math.random() < 0.5 ? 1 : -1),
      });
    }
  }

  updateChildProjectiles(
    terrain: number[][],
    player: Player,
    enemies: Enemy[],
    physicsService: any,
    depthTerrain?: number[][],
  ): void {
    const terrainBaseY = CONST.CANVAS_HEIGHT - CONST.TERRAIN_BASE_Y_OFFSET;

    for (let i = this.childProjectiles.length - 1; i >= 0; i--) {
      const child = this.childProjectiles[i];

      // Trajectory-based child (no physics body — e.g. twin corn stick)
      if (!child.body) {
        if (child.trajectory && child.trajectoryIndex !== undefined) {
          this.updateTrajectoryChild(
            i,
            child,
            terrain,
            player,
            enemies,
            physicsService,
            depthTerrain,
          );
        }
        continue;
      }

      // Apply wind (shared formula with the trajectory preview)
      physicsService.applyWindToProjectile(child.body, child.bullet.weight);

      // Sync world-space position
      child.x = child.body.position.x;
      child.y = child.body.position.y;

      // Out-of-bounds check
      if (
        child.x < -CONST.OFFSCREEN_EXPLODE_MARGIN_X ||
        child.x > CONST.TERRAIN_WIDTH + CONST.OFFSCREEN_EXPLODE_MARGIN_X ||
        child.y > CONST.TERRAIN_HEIGHT + CONST.OFFSCREEN_EXPLODE_MARGIN_Y_BOTTOM ||
        child.y < -CONST.OFFSCREEN_EXPLODE_MARGIN_Y_TOP
      ) {
        this.destroyChildProjectile(i, terrain, player, enemies, physicsService, depthTerrain);
        continue;
      }

      // Timer fuse: only explode if bullet has fuse_timer modifier
      const fuseModifier = child.bullet.modifiers?.find((m) => m.type === 'fuse_timer') as
        FuseTimerModifier | undefined;
      if (fuseModifier && Date.now() - (child.spawnTimeMs ?? 0) >= fuseModifier.ms) {
        this.destroyChildProjectile(i, terrain, player, enemies, physicsService, depthTerrain);
        continue;
      }

      // Explode when rolling average speed falls below threshold (30-frame window, same hang-time guard as primary).
      const lowSpeedModifier = child.bullet.modifiers?.find(
        (m) => m.type === 'explode_on_low_speed',
      ) as ExplodeOnLowSpeedModifier | undefined;
      if (lowSpeedModifier) {
        const vel = child.body.velocity;
        const spd = Math.sqrt(vel.x * vel.x + vel.y * vel.y);
        child.lowSpeedSamples ??= [];
        child.lowSpeedSamples.push(spd);
        if (child.lowSpeedSamples.length > 30) child.lowSpeedSamples.shift();
        if (child.lowSpeedSamples.length === 30) {
          const avgSpd = child.lowSpeedSamples.reduce((a, b) => a + b, 0) / 30;
          if (avgSpd < lowSpeedModifier.threshold) {
            this.destroyChildProjectile(i, terrain, player, enemies, physicsService, depthTerrain);
            continue;
          }
        }
      }

      // Shield boundary check — damage shield and absorb child projectile without explosion
      const shieldedTarget = this.findChildShieldHit(child, player, enemies);
      if (shieldedTarget) {
        const dx = child.x - shieldedTarget.x;
        const dy = child.y - shieldedTarget.y;
        shieldedTarget.currentShieldHealth = Math.max(
          0,
          (shieldedTarget.currentShieldHealth ?? 0) - child.bullet.damage,
        );
        shieldedTarget.shieldHitAngle = Math.atan2(dy, dx);
        if ((shieldedTarget.currentShieldHealth ?? 0) <= 0) {
          this.sfxService.play({ category: 'shield_break' });
          this.shieldBrokeEntities.push(shieldedTarget);
        } else {
          this.sfxService.play({ category: child.bullet.sfxImpact ?? 'explosion' });
        }
        physicsService.World.remove(physicsService.world, child.body);
        this.childProjectiles.splice(i, 1);
        continue;
      }

      // Entity collision — bounce if modifier, otherwise explode
      const hasBounceEntity =
        child.bullet.modifiers?.some((m) => m.type === 'bounce_entity') ?? false;
      if (hasBounceEntity) {
        const hitEntity = this.findEntityCollision(child, player, enemies);
        if (hitEntity) {
          const vel = child.body.velocity;
          const speed = Math.sqrt(vel.x * vel.x + vel.y * vel.y);
          // Normal: from entity center toward projectile
          const dx = child.x - hitEntity.x;
          const dy = child.y - hitEntity.y;
          const dist = Math.max(Math.sqrt(dx * dx + dy * dy), 0.001);
          const nx = dx / dist;
          const ny = dy / dist;
          // Reflect velocity with restitution
          const dot = vel.x * nx + vel.y * ny;
          const restitution = 0.6;
          physicsService.Body.setVelocity(child.body, {
            x: (vel.x - 2 * dot * nx) * restitution,
            y: (vel.y - 2 * dot * ny) * restitution,
          });
          // Push projectile outside collision radius to prevent re-collision next frame
          const pushDist = CONST.PROJECTILE_RADIUS + CONST.TANK_COLLISION_RADIUS + 2;
          physicsService.Body.setPosition(child.body, {
            x: hitEntity.x + nx * pushDist,
            y: hitEntity.y + ny * pushDist,
          });
          this.sfxService.play({ category: 'bounce' });
          // Speed-scaled damage with armor reduction
          const speedRatio = Math.min(1, speed / child.bullet.speed);
          const armor = hitEntity.vehicle.armor ?? 0;
          const rawDamage = Math.round(child.bullet.damage * speedRatio * (1 - armor));
          const attackerName = (child.owner as Player | Enemy).displayName ?? 'Unknown';
          const isPlayer = (hitEntity as object) === (player as object);
          this.damageService.applyDamage(
            hitEntity,
            {
              amount: rawDamage,
              source: 'explosion',
              attackerName,
              weaponName: child.rootBulletName,
            },
            isPlayer ? 'player' : 'enemy',
          );
          physicsService.applyExplosionKnockback(
            hitEntity,
            child.x,
            child.y,
            child,
            child.bullet.explosionRadius,
            child.bullet.explosionRadius,
          );
          continue;
        }
      } else {
        // Standard: explode on entity contact
        if (this.checkEntityCollisions(child, player, enemies)) {
          this.destroyChildProjectile(i, terrain, player, enemies, physicsService, depthTerrain);
          continue;
        }
      }

      // Terrain hit check — test bottom edge, center, and lateral edges
      const r = CONST.PROJECTILE_RADIUS;
      const tbY = Math.floor(terrainBaseY);
      const isTerrainAt = (wx: number, wy: number): boolean => {
        const col = Math.floor(wx);
        const ly = Math.floor(wy) - tbY;
        return (
          col >= 0 &&
          col < CONST.TERRAIN_WIDTH &&
          ly >= 0 &&
          ly < (terrain[col]?.length ?? 0) &&
          terrain[col][ly] === 1
        );
      };
      const bottomHit =
        isTerrainAt(child.x, child.y + r) || // bottom edge
        isTerrainAt(child.x, child.y); // center (already embedded)
      const lateralHit =
        isTerrainAt(child.x + r, child.y) || // right edge
        isTerrainAt(child.x - r, child.y); // left edge
      const terrainHit = bottomHit || lateralHit;

      if (terrainHit) {
        const bounceTerrainMod = child.bullet.modifiers?.find(
          (m) => m.type === 'bounce_terrain',
        ) as import('./monkeys.types').BounceTerrainModifier | undefined;
        if (!bounceTerrainMod) {
          this.destroyChildProjectile(i, terrain, player, enemies, physicsService, depthTerrain);
          continue;
        }
        const px = Math.floor(child.x);

        // Scan downward from bullet center for surface Y — avoids snapping to cliff top above.
        const colData = terrain[px];
        let surfaceWorldY = child.y - r;
        if (colData) {
          const startLY = Math.max(0, Math.floor(child.y) - tbY);
          for (let ly = startLY; ly < colData.length; ly++) {
            if (colData[ly] === 1) {
              surfaceWorldY = tbY + ly;
              break;
            }
          }
        }

        // Compute reflection normal: horizontal outward normal for cliff walls, slope-based for floors.
        const getSY = (col: number): number => {
          if (col < 0 || col >= CONST.TERRAIN_WIDTH) return surfaceWorldY;
          const cd = terrain[col];
          if (!cd) return surfaceWorldY;
          for (let ly = 0; ly < cd.length; ly++) {
            if (cd[ly] === 1) return tbY + ly;
          }
          return surfaceWorldY;
        };
        let nx: number, ny: number;
        if (lateralHit && !bottomHit) {
          const hitRight = isTerrainAt(child.x + r, child.y);
          nx = hitRight ? -1 : 1;
          ny = 0;
        } else {
          const span = 4;
          const slope = (getSY(px + span) - getSY(px - span)) / (span * 2);
          nx = slope;
          ny = -1;
          const nLen = Math.sqrt(nx * nx + 1);
          nx /= nLen;
          ny /= nLen;
        }

        const vel = child.body.velocity;
        const dot = vel.x * nx + vel.y * ny;

        if (dot < 0) {
          const restitution = bounceTerrainMod.restitution ?? 0.35;
          // Use the normal-component speed to decide bounce vs roll.
          // Using total post-bounce speed falsely classifies rolling as a bounce
          // because the large horizontal speed dominates the total.
          const normalImpactSpeed = Math.abs(dot) * restitution;
          if (normalImpactSpeed > 1.5) {
            // True bounce — reflect with restitution
            const bouncedVx = (vel.x - 2 * dot * nx) * restitution;
            const bouncedVy = (vel.y - 2 * dot * ny) * restitution;
            physicsService.Body.setVelocity(child.body, { x: bouncedVx, y: bouncedVy });
            this.sfxService.play({ category: 'bounce' });
          } else {
            // Rolling / resting — zero only the into-surface component, keep tangential.
            const ROLLING_FRICTION = 0.97;
            physicsService.Body.setVelocity(child.body, {
              x: (vel.x - dot * nx) * ROLLING_FRICTION,
              y: (vel.y - dot * ny) * ROLLING_FRICTION,
            });
          }
        }
        // Depenetration: push out of floor whenever bottomHit, regardless of lateralHit.
        // In a tight crater both flags are true simultaneously, causing the old
        // !lateralHit guard to skip the snap and let gravity accumulate.
        if (bottomHit) {
          const snappedY = getSY(px) - r - 1;
          physicsService.Body.setPosition(child.body, { x: child.x, y: snappedY });
          child.y = snappedY; // keep render in sync
        }
        continue;
      }
    }
  }

  updatePoisonZonePhysics(terrain: number[][], windSpeed: number): void {
    // Hurricane-force winds clear all zones
    if (windSpeed >= 40) {
      this.poisonZones = [];
      return;
    }
    const tbY = CONST.CANVAS_HEIGHT - CONST.TERRAIN_BASE_Y_OFFSET;
    for (const zone of this.poisonZones) {
      if (zone.grounded) {
        // Re-check terrain: if the ground beneath was destroyed, let the zone fall again
        const px = Math.floor(zone.x);
        const col = terrain[px];
        const ly = Math.floor(zone.y) - tbY;
        if (!col || ly < 0 || col[ly] !== 1) {
          zone.grounded = false;
        } else {
          continue;
        }
      }
      zone.vy += CONST.GRAVITY_STRENGTH;
      zone.y += zone.vy;
      // Terrain column scan — find first solid pixel at or below zone center
      const px = Math.floor(zone.x);
      const col = terrain[px];
      if (col) {
        const startLY = Math.max(0, Math.floor(zone.y) - tbY);
        for (let ly = startLY; ly < col.length; ly++) {
          if (col[ly] === 1) {
            zone.y = tbY + ly;
            zone.vy = 0;
            zone.grounded = true;
            break;
          }
        }
      }
      // Clamp to canvas bottom
      if (zone.y >= CONST.CANVAS_HEIGHT) {
        zone.y = CONST.CANVAS_HEIGHT;
        zone.vy = 0;
        zone.grounded = true;
      }
    }
  }

  private updateTrajectoryChild(
    index: number,
    child: Projectile,
    terrain: number[][],
    player: Player,
    enemies: Enemy[],
    physicsService: any,
    depthTerrain?: number[][],
  ): void {
    const positions = child.trajectory!;
    const idx = child.trajectoryIndex!;

    if (idx >= positions.length) {
      this.destroyChildProjectile(index, terrain, player, enemies, physicsService, depthTerrain);
      return;
    }

    const prevX = child.x;
    const prevY = child.y;
    child.x = positions[idx].x;
    child.y = positions[idx].y;

    const marginX = CONST.OFFSCREEN_EXPLODE_MARGIN_X;
    const marginYBot = CONST.OFFSCREEN_EXPLODE_MARGIN_Y_BOTTOM;
    const marginYTop = CONST.OFFSCREEN_EXPLODE_MARGIN_Y_TOP;
    if (
      child.x < -marginX ||
      child.x > CONST.TERRAIN_WIDTH + marginX ||
      child.y > CONST.TERRAIN_HEIGHT + marginYBot ||
      child.y < -marginYTop
    ) {
      this.destroyChildProjectile(index, terrain, player, enemies, physicsService, depthTerrain);
      return;
    }

    const tbY = Math.floor(CONST.CANVAS_HEIGHT - CONST.TERRAIN_BASE_Y_OFFSET);
    const segDx = child.x - prevX;
    const segDy = child.y - prevY;
    const steps = Math.ceil(Math.sqrt(segDx * segDx + segDy * segDy));
    for (let s = 0; s <= steps; s++) {
      const t = steps === 0 ? 1 : s / steps;
      const sx = Math.floor(prevX + segDx * t);
      const sy = Math.floor(prevY + segDy * t);
      const ly = sy - tbY;
      if (
        sx >= 0 &&
        sx < CONST.TERRAIN_WIDTH &&
        ly >= 0 &&
        ly < (terrain[sx]?.length ?? 0) &&
        terrain[sx][ly] === 1
      ) {
        child.x = sx;
        child.y = sy;
        this.destroyChildProjectile(index, terrain, player, enemies, physicsService, depthTerrain);
        return;
      }
    }

    const px = Math.floor(child.x);
    const py = Math.floor(child.y);
    const ly2 = py - tbY;
    if (
      px >= 0 &&
      px < CONST.TERRAIN_WIDTH &&
      ly2 >= 0 &&
      ly2 < (terrain[px]?.length ?? 0) &&
      terrain[px][ly2] === 1
    ) {
      this.destroyChildProjectile(index, terrain, player, enemies, physicsService, depthTerrain);
      return;
    }

    if (this.checkEntityCollisions(child, player, enemies, prevX, prevY)) {
      this.destroyChildProjectile(index, terrain, player, enemies, physicsService, depthTerrain);
      return;
    }

    child.trajectoryIndex!++;
  }

  private destroyChildProjectile(
    index: number,
    terrain: number[][],
    player: Player,
    enemies: Enemy[],
    physicsService: any,
    depthTerrain?: number[][],
  ): void {
    const child = this.childProjectiles[index];

    // Stick-on-terrain: plant mine instead of exploding
    if (child.bullet.modifiers?.some((m) => m.type === 'stick_on_terrain')) {
      this.plantMine(child, child.x, child.y, terrain, player, enemies);
      if (child.body) physicsService.World.remove(physicsService.world, child.body);
      this.childProjectiles.splice(index, 1);
      return;
    }

    if (child.body) physicsService.World.remove(physicsService.world, child.body);

    this.sfxService.play({ category: child.bullet.sfxImpact ?? 'explosion' });

    this.impactService.pushExplosion(child.x, child.y, child.bullet);

    this.impactService.createCrater(child.x, child.y, terrain, child.bullet);
    if (depthTerrain) {
      const depthScale = 0.45 + Math.random() * 0.35;
      const offsetX = (Math.random() - 0.5) * 20;
      const offsetY = (Math.random() - 0.5) * 20;
      this.impactService.createCrater(
        child.x + offsetX,
        child.y + offsetY,
        depthTerrain,
        child.bullet,
        depthScale,
      );
    }

    this.calculateExplosionDamage(
      child.x,
      child.y,
      child,
      player,
      enemies,
      physicsService,
      terrain,
    );

    // Cascade to next tier if child also has children
    if (child.bullet.childBullet && (child.bullet.childCount ?? 0) > 0) {
      this.spawnChildProjectiles(
        child.x,
        child.y,
        child.owner,
        child.bullet,
        physicsService,
        child.rootBulletName,
      );
    }

    this.childProjectiles.splice(index, 1);
  }

  updateExplosions(): void {
    this.impactService.updateExplosions();
  }

  /** Detonate a batch of planted mines (all from same firing event). No state changes — caller handles aftermath. */
  detonateMinesBatch(
    batch: PlantedMine[],
    terrain: number[][],
    player: Player,
    enemies: Enemy[],
    physicsService: any,
    depthTerrain?: number[][],
  ): void {
    for (const mine of batch) {
      const fakeProjectile = {
        owner: mine.owner,
        bullet: mine.bullet,
        rootBulletName: mine.rootBulletName,
        x: mine.x,
        y: mine.y,
      };
      this.sfxService.play({ category: mine.bullet.sfxImpact ?? 'explosion' });
      this.impactService.pushExplosion(mine.x, mine.y, mine.bullet);
      this.impactService.createCrater(mine.x, mine.y, terrain, mine.bullet);
      if (depthTerrain) {
        this.impactService.createCrater(mine.x, mine.y, depthTerrain, mine.bullet, 0.6);
      }
      this.calculateExplosionDamage(
        mine.x,
        mine.y,
        fakeProjectile,
        player,
        enemies,
        physicsService,
        terrain,
      );
      this.lastImpactPos = { x: mine.x, y: mine.y };
    }
  }

  /** Distance at which an entity sets off a planted mine (body contact, or its active shield). */
  private mineTriggerRadius(entity: Player | Enemy): number {
    const shieldRadius =
      (entity.vehicle?.shieldRadius ?? 0) > 0 && (entity.currentShieldHealth ?? 0) > 0
        ? entity.vehicle!.shieldRadius!
        : 0;
    return Math.max(CONST.TANK_COLLISION_RADIUS + 20, shieldRadius);
  }

  /**
   * Plant a sticky mine where a shell stopped. If it stopped in the air (e.g. it struck a monkey
   * directly) it drops to the ground below. Entities already in range are ignored until they move
   * away, so the mine stays visible until its owner's next turn instead of popping instantly.
   */
  private plantMine(
    shell: Projectile,
    x: number,
    y: number,
    terrain: number[][],
    player: Player,
    enemies: Enemy[],
  ): void {
    const terrainY = CONST.CANVAS_HEIGHT - CONST.TERRAIN_BASE_Y_OFFSET;
    const ix = Math.floor(x);
    const column = terrain[ix];
    if (column) {
      for (let ly = Math.max(0, Math.floor(y) - terrainY); ly < column.length; ly++) {
        if (column[ly] === 1) {
          y = Math.min(y, terrainY + ly);
          break;
        }
      }
    }
    const ignoreUntilClear = [player, ...enemies].filter(
      (e) => e.active && Math.hypot(e.x - x, e.y - y) < this.mineTriggerRadius(e),
    );
    this.plantedMines.push({
      x,
      y,
      batchId: shell.batchId ?? 0,
      health: 30,
      owner: shell.owner,
      bullet: shell.bullet,
      rootBulletName: shell.rootBulletName,
      ignoreUntilClear,
    });
  }

  /** Check each planted mine for entity proximity. On contact, detonate ALL touching mines and return the entity that triggered them. */
  checkPlantedMineContacts(
    player: Player,
    enemies: Enemy[],
    terrain: number[][],
    physicsService: any,
    depthTerrain?: number[][],
  ): Player | Enemy | null {
    const entities: (Player | Enemy)[] = [player, ...enemies];
    let contactedEntity: Player | Enemy | null = null;
    const triggeredMines: PlantedMine[] = [];
    for (let i = this.plantedMines.length - 1; i >= 0; i--) {
      const mine = this.plantedMines[i];
      for (const entity of entities) {
        if (!entity.active) continue;
        const inRange =
          Math.hypot(entity.x - mine.x, entity.y - mine.y) < this.mineTriggerRadius(entity);
        const ignored = mine.ignoreUntilClear?.indexOf(entity) ?? -1;
        if (ignored >= 0) {
          // Was beside the mine when it landed: arm against it once it has moved away.
          if (!inRange) mine.ignoreUntilClear!.splice(ignored, 1);
          continue;
        }
        if (inRange) {
          triggeredMines.push(mine);
          this.plantedMines.splice(i, 1);
          contactedEntity = contactedEntity ?? entity;
          break; // one entity per mine; continue to next mine
        }
      }
    }
    if (triggeredMines.length > 0) {
      this.detonateMinesBatch(
        triggeredMines,
        terrain,
        player,
        enemies,
        physicsService,
        depthTerrain,
      );
    }
    return contactedEntity;
  }
}

/**
 * Smallest t in [0,1] at which the point (x0,y0)+t·((x1,y1)-(x0,y0)) is within `r` of (cx,cy),
 * or -1 if the segment never comes that close.
 */
export function segmentCircleT(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  cx: number,
  cy: number,
  r: number,
): number {
  const fx = x0 - cx;
  const fy = y0 - cy;
  const c = fx * fx + fy * fy - r * r;
  if (c <= 0) return 0; // starts inside
  const dx = x1 - x0;
  const dy = y1 - y0;
  const a = dx * dx + dy * dy;
  if (a === 0) return -1;
  const b = 2 * (fx * dx + fy * dy);
  const disc = b * b - 4 * a * c;
  if (disc < 0) return -1;
  const t = (-b - Math.sqrt(disc)) / (2 * a);
  return t >= 0 && t <= 1 + 1e-9 ? Math.min(t, 1) : -1;
}
