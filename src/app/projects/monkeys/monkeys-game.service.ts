// monkeys-game.service.ts
// Service handling core game logic for Monkeys

import { Injectable, inject } from '@angular/core';
import {
  Player,
  Enemy,
  GameState,
  AftermathCallout,
  TurnEntity,
  Projectile,
  TerrainChunkPlacement,
  Vehicle,
  EquipmentItem,
  EquipmentSlot,
  EquipmentStats,
  PlantedMine,
  EmoteName,
  ActiveEmote,
} from './monkeys.types';
import * as CONST from './monkeys.constants';
import { MonkeysSpriteService } from './monkeys-sprite.service';
import { EnemyFactoryService } from './enemy-factory.service';
import { TerrainService } from './terrain.service';
import { PhysicsService } from './physics.service';
import { TurnService } from './turn.service';
import { EquipmentService } from './equipment.service';
import { ProjectileService } from './projectile.service';
import { CollisionService } from './collision.service';
import { MonkeysSfxService } from './monkeys-sfx.service';
import { DamageService } from './damage.service';
import { ImpactService } from './impact.service';
import { MonkeysNetEvents } from './monkeys-net-events.service';
import {
  E,
  ENTITY_STATES,
  NetEntity,
  NetEvent,
  NetFrame,
  NetProjectile,
  NetSlot,
  TurnDoc,
  authorityFor,
  bulletByName,
  carveCrater,
  currentHost,
  gameOutcome,
  lerpEntity,
  lerpProjectiles,
  r1,
  r3,
  withSeededRandom,
} from './monkeys-net';

const TICK_MS = 1000 / 60;
const MAX_TICKS_PER_FRAME = 5;

/** The simulating client sends a frame every this many ticks (15 a second). */
const FRAME_EVERY_TICKS = 4;
const FRAME_MS = TICK_MS * FRAME_EVERY_TICKS;
/** With nothing changing, a frame still goes out this often so others know we are alive. */
const KEEPALIVE_MS = 1000;
/** How long the simulating client may stay silent before someone else takes the turn over. */
const SILENCE_LIMIT_MS = 8000;
/** The same, when presence already says that client is gone. */
const GONE_LIMIT_MS = 2000;
/** Each client waits this much longer than the one before it, so takeovers don't collide. */
const TAKEOVER_STAGGER_MS = 3000;
/** The host waits up to this long for every player to connect before the first turn. */
const START_WAIT_MS = 10000;

/** How the game service reaches the network; the component wires it to MultiplayerService. */
export interface MpTransport {
  publishFrame(frame: NetFrame): void;
  writeTurn(turn: TurnDoc): Promise<boolean>;
}

interface MpSession {
  /** Which game in the room this is; turn documents from another game are ignored. */
  gameId: number;
  slots: NetSlot[];
  myUid: string;
  mySeat: number;
  /** The room's original host. */
  hostUid: string;
  /** uids currently connected. */
  present: Set<string>;
  transport: MpTransport;
  /** Turn number; 0 until the first turn document arrives. */
  turn: number;
  /** Seat whose turn it is. */
  current: number;
  /** uid simulating this turn. */
  authority: string | null;
  /** We ended the turn and are waiting for the turn document to come back. */
  awaiting: boolean;
  over: { winner: number } | null;
  startedAt: number;
  // Sending
  seq: number;
  ticks: number;
  lastSent: string;
  lastSentAt: number;
  // Receiving
  lastSeq: number;
  lastHeardAt: number;
  from: NetFrame | null;
  to: NetFrame | null;
  toAt: number;
  /** Frames for the next turn that arrived before its turn document. */
  early: Array<{ frame: NetFrame; from: string }>;
  prevStates: number[];
  takingOver: boolean;
}

@Injectable({
  providedIn: 'root',
})
export class MonkeysGameService {
  // Matter.js functions (passed from component)
  public Engine: any;
  public Runner: any;
  public Bodies: any;
  public World: any;
  public Events: any;
  public Body: any;
  public Composite: any;

  // Game data
  player: Player;
  enemies: Enemy[] = [];
  panToEntity: any = null;
  panToPosition: { x: number; y: number } | null = null;
  currentState: GameState = GameState.MENU;
  difficulty: 'easy' | 'normal' | 'hard' = 'normal';

  // Mine detonation state machine
  private pendingDetonationBatches: Array<{
    centroid: { x: number; y: number };
    mines: PlantedMine[];
  }> = [];
  private detonationPanMs = 0;
  private detonationPhase: 'panning' | 'exploding' = 'panning';

  // Turn-based system
  private lastUpdateTime = 0;
  private tickAccumulator = 0;

  // Flags
  isCharging = false;
  chargeStartTime = 0;
  lastFiredPowerRatio: number | null = null;
  private shooterThisTurn: Player | Enemy | null = null;

  // Aftermath
  private readonly MIN_AFTERMATH_MS = 1500;
  aftermathStartMs = 0;
  aftermathImpactPos: { x: number; y: number } | null = null;
  aftermathCallouts: AftermathCallout[] = [];
  private aftermathActionCost = CONST.ACTION_COST_WEAPON_1;
  selectedWeaponSlotIndex = 0;

  // Input
  keys: { [key: string]: boolean } = {};

  // Game over delay
  private gameOverTimer: number = 0;
  private winTimer: number = 0;

  // Equipment properties (delegated to EquipmentService)
  get playerName(): string {
    return this.equipmentService.playerName;
  }

  set playerName(value: string) {
    this.equipmentService.playerName = value;
  }

  private damageService = inject(DamageService);
  private impactService = inject(ImpactService);
  private net = inject(MonkeysNetEvents);

  // Multiplayer: null in single player. See the "Multiplayer" section at the end of the class.
  private mp: MpSession | null = null;
  /** Every monkey by seat number — the same order on every client. */
  private netEntities: (Player | Enemy)[] = [];
  private projectileIds = new WeakMap<object, number>();
  private nextProjectileId = 1;
  private sentTexts = new WeakSet<object>();
  private sentLog = new WeakSet<object>();
  private projectileSeenAt = new Map<number, number>();

  constructor(
    private spriteService: MonkeysSpriteService,
    private enemyFactory: EnemyFactoryService,
    private terrainService: TerrainService,
    private physicsService: PhysicsService,
    private turnService: TurnService,
    private equipmentService: EquipmentService,
    private projectileService: ProjectileService,
    private collisionService: CollisionService,
    private sfxService: MonkeysSfxService,
  ) {
    this.player = this.createInitialPlayer();
    void this.equipmentService.loadEquipmentData();
    this.loadDifficulty();
  }

  saveDifficulty(): void {
    localStorage.setItem('monkeys_options_game', JSON.stringify({ difficulty: this.difficulty }));
  }

  private loadDifficulty(): void {
    const raw = localStorage.getItem('monkeys_options_game');
    if (!raw) return;
    try {
      const data = JSON.parse(raw) as { difficulty?: string };
      if (
        data.difficulty === 'easy' ||
        data.difficulty === 'normal' ||
        data.difficulty === 'hard'
      ) {
        this.difficulty = data.difficulty;
      }
    } catch {
      // ignore malformed data
    }
  }

  setMatterJS(matter: any) {
    this.physicsService.setMatterJS(matter);
    // Also set on main service for backward compatibility
    this.Engine = matter.Engine;
    this.Runner = matter.Runner;
    this.Bodies = matter.Bodies;
    this.World = matter.World;
    this.Events = matter.Events;
    this.Body = matter.Body;
    this.Composite = matter.Composite;
  }

  private createEntity(entity: Player | Enemy, x: number, y: number) {
    entity.x = x;
    entity.y = y;
    entity.terrainAngle = this.collisionService.getTerrainAngleAt(x, this.terrainService.terrain);
    this.collisionService.resetEntity(entity);
    this.physicsService.createEntity(entity, x, y);
  }

  private createInitialPlayer(): Player {
    return {
      body: null,
      x: CONST.PLAYER_START_X,
      y: 0,
      angle: CONST.PLAYER_START_ANGLE,
      power: CONST.PLAYER_START_POWER,
      maxPower: CONST.MAX_POWER,
      health: CONST.PLAYER_START_HEALTH,
      movementFuel: CONST.PLAYER_START_MOVEMENT_FUEL,
      color: '#4ECDC4',
      active: true,
      facing: CONST.PLAYER_START_FACING,
      terrainAngle: CONST.PLAYER_START_TERRAIN_ANGLE,
      vehicle: null as any, // Will be assigned in initPlayer
      turnState: 'turn_start',
      delay: 0,
      entityState: 'idle',
    };
  }

  /** Resets all transient game state. Called before every new game session. */
  cleanupGame(): void {
    // Projectiles & zones
    this.projectileService.projectile = null;
    this.projectileService.childProjectiles = [];
    this.projectileService.plantedMines = [];
    this.projectileService.poisonZones = [];
    this.projectileService.nextBatchId = 0;
    this.projectileService.lastImpactPos = null;
    this.projectileService.shieldBrokeEntities = [];
    // Damage
    this.damageService.resetLog();
    this.damageService.damageTexts = [];
    this.damageService.lowHealthCrossedEntities = [];
    // Emotes
    this.player.emote = undefined;
    for (const e of this.enemies) e.emote = undefined;
    // Physics cache
    this.physicsService.clearTrajectoryCache();
    // Timers
    this.gameOverTimer = 0;
    this.winTimer = 0;
  }

  async initGame() {
    this.leaveMultiplayer();
    this.cleanupGame();
    await this.terrainService.loadTerrainMetadata();
    this.terrainService.generateTerrain();
    this.impactService.depthTerrain = this.terrainService.depthTerrain;
    this.physicsService.initPhysics();
    this.rollWind();
    this.initPlayer();
    this.spawnEnemies();
    this.assignVoicePacks();
    this.turnService.initTurnQueue(this.player, this.enemies);
    this.turnService.startTurn();
    this.currentState = GameState.SETUP;
  }

  getItemsForSlot(slot: EquipmentSlot): EquipmentItem[] {
    return this.equipmentService.getItemsForSlot(slot);
  }

  getEquippedSetBonus(): EquipmentStats | null {
    return this.equipmentService.getEquippedSetBonus();
  }

  private initPlayer() {
    const baseVehicle =
      CONST.SELECTABLE_VEHICLES[this.equipmentService.selectedVehicleIndex]?.vehicle ??
      CONST.PLAYER_VEHICLE;
    const vehicle: Vehicle = {
      ...baseVehicle,
      bullet: { ...baseVehicle.bullet },
    };
    this.equipmentService.applyEquipmentToVehicle(vehicle);
    this.player.vehicle = vehicle;
    this.player.displayName = this.playerName || 'You';
    this.player.active = true;
    this.player.x = Math.random() * (CONST.TERRAIN_WIDTH - 200) + 100;
    this.player.y =
      CONST.CANVAS_HEIGHT -
      CONST.TERRAIN_BASE_Y_OFFSET -
      CONST.PLAYER_HOVER_HEIGHT -
      CONST.SPAWN_HEIGHT_OFFSET;
    this.player.maxPower = this.player.vehicle.power;
    this.player.health = this.player.vehicle.health;
    this.player.currentShieldHealth = this.player.vehicle.shieldHealth ?? 0;
    this.player.movementFuel = this.player.vehicle.fuel;

    this.createEntity(this.player, this.player.x, this.player.y);
  }

  private assignVoicePacks(): void {
    // Shuffle pack names then assign one per entity (cycles if more entities than packs)
    const packs = [...CONST.VOICE_PACK_NAMES].sort(() => Math.random() - 0.5);
    const allEntities = [this.player, ...this.enemies];
    allEntities.forEach((entity, i) => {
      entity.vehicle.voicePack = packs[i % packs.length];
    });
    const activePacks = [...new Set(allEntities.map((e) => e.vehicle.voicePack!))];
    void this.sfxService.loadVoiceAssets(activePacks);
  }

  private spawnEnemies() {
    this.enemies = [];
    const numEnemies = 3; // Spawn 3 enemies for now
    for (let i = 0; i < numEnemies; i++) {
      let x: number;
      let attempts = 0;
      do {
        x = Math.random() * (CONST.TERRAIN_WIDTH - 200) + 100;
        attempts++;
        if (attempts > 100) break; // Prevent infinite loop
      } while ([this.player, ...this.enemies].some((entity) => Math.abs(entity.x - x) < 200));
      const terrainHeight = this.collisionService.getTerrainHeightAt(
        x,
        this.terrainService.terrain,
      );
      const y =
        terrainHeight !== -1
          ? terrainHeight - CONST.TANK_HALF_HEIGHT - CONST.SPAWN_HEIGHT_OFFSET
          : CONST.CANVAS_HEIGHT -
            CONST.TERRAIN_BASE_Y_OFFSET -
            CONST.PLAYER_HOVER_HEIGHT -
            CONST.SPAWN_HEIGHT_OFFSET;

      const { vehicle: enemyVehicle } = this.enemyFactory.buildEnemyVehicle(
        this.difficulty,
        this.equipmentService.equipmentItems,
        this.equipmentService.equipmentSets,
      );
      const enemy: Enemy = {
        body: null,
        x: x,
        y: y,
        angle: (enemyVehicle.minAimAngle + enemyVehicle.maxAimAngle) / 2,
        health: enemyVehicle.health,
        color: '#FF6B6B',
        active: true,
        facing: Math.random() > 0.5 ? 1 : -1,
        terrainAngle: 0, // Will be set in createEntity
        vehicle: enemyVehicle,
        turnState: 'turn_start',
        targetPower: 0,
        power: 0,
        delay: 0,
        stuckCounter: 0,
        assessCounter: 0,
        lastX: x,
        lastY: y,
        movementFuel: enemyVehicle.fuel,
        currentShieldHealth: enemyVehicle.shieldHealth ?? 0,
        entityState: 'idle',
      };
      enemy.displayName = `Enemy ${i + 1}`;
      this.createEntity(enemy, x, y);
      this.enemies.push(enemy);
    }
  }

  private updateEnemies() {
    for (const enemy of this.enemies) {
      if (enemy.body && enemy.active) {
        this.physicsService.updateEntityPhysics(enemy);
        this.stopWalkIfAirborne(enemy);
        this.applyWindToEntity(enemy);
        // Kill enemies that have fallen off the map before AI or terrain-snap runs
        if (enemy.y > CONST.CANVAS_HEIGHT + CONST.FALL_THRESHOLD_OFFSET) {
          this.damageService.applyDamage(enemy, { amount: enemy.health, source: 'fall' }, 'enemy');
          this.physicsService.removeBody(enemy.body);
        }
      }
    }

    this.collisionService.checkEnemiesTerrainCollision(
      this.enemies,
      this.terrainService.terrain,
      this.physicsService,
    );
  }

  private handleTurns() {
    if (this.currentState !== GameState.PLAYING) return;

    const currentTurn = this.getCurrentTurnEntity();
    if (this.mp) {
      if (this.mp.awaiting) return;
      // The turn belongs to one monkey. If it died mid-turn, wait for the dust to settle and
      // pass the turn on — never start acting for whoever is next in the queue.
      const designated = this.netEntities[this.mp.current];
      if (currentTurn?.entity !== designated || designated.health <= 0) {
        if (
          !this.projectileService.isProjectileInFlight() &&
          this.projectileService.explosions.length === 0 &&
          this.damageService.damageTexts.length === 0
        ) {
          this.endTurn(0);
        }
        return;
      }
    }
    if (!currentTurn) return;
    const entity = currentTurn.entity;
    if (!entity.active) return;

    if (
      this.turnService.turnTime > this.turnService.TIMEOUT_MS &&
      entity.turnState !== 'bullet_in_flight'
    ) {
      if (currentTurn.type === 'player') {
        this.damageService.addToLog({
          type: 'timeout',
          attackerName: this.player.displayName ?? 'You',
          targetName: '',
          weaponName: '',
          totalDamage: 0,
          wasFatal: false,
        });
      }
      this.endTurn();
      return;
    }

    if (currentTurn.type === 'player') {
      this.performPlayerAction(entity as Player);
    } else {
      this.performEnemyAction(entity as Enemy);
    }
  }

  private performSharedTurnStates(entity: Player | Enemy): boolean {
    if (entity.entityState === 'charging') {
      this.performCharging(entity);
      return true;
    }
    switch (entity.turnState) {
      case 'bullet_in_flight':
        if (!this.projectileService.isProjectileInFlight()) {
          this.aftermathImpactPos = this.projectileService.lastImpactPos;
          this.aftermathStartMs = Date.now();
          this.aftermathCallouts = [];
          this.currentState = GameState.AFTERMATH;
        }
        return true;
      default:
        return false;
    }
  }

  private moveEntity(entity: Player | Enemy, direction: number): boolean {
    if (entity.movementFuel! <= 0) return false;

    const terrain = this.terrainService.terrain;
    // No walking (or steering) while airborne — only grounded entities can drive.
    if (!this.collisionService.isGrounded(entity, terrain, 6)) {
      this.sfxService.stopWalkLoop(entity);
      return true;
    }

    const moveSpeed = CONST.PLAYER_MOVE_SPEED;
    const vx = direction * moveSpeed;

    // Delegate slope check to CollisionService — the single source of truth for cliff traversal.
    const canMove = this.collisionService.canTraverseSlopeInDirection(
      entity.x,
      direction,
      terrain,
      entity.body.position.y + CONST.TANK_HALF_HEIGHT,
    );

    if (canMove) {
      this.Body.setVelocity(entity.body, { x: vx, y: entity.body.velocity.y });
      entity.movementFuel! -= 0.5;
      entity.facing = direction;
      this.sfxService.ensureWalkLoop(entity, { category: entity.vehicle?.sfxWalk ?? 'walk' });
      return true;
    } else {
      this.Body.setVelocity(entity.body, { x: 0, y: entity.body.velocity.y });
      this.sfxService.stopWalkLoop(entity);
      return false;
    }
  }

  private prepareAggressiveTerrainClearingShot(enemy: Enemy) {
    enemy.moveDirection = 0;
    enemy.movementTimer = 0;
    enemy.targetAngle = undefined;
    enemy.targetPower = undefined;
    enemy.forceTerrainClearingShot = true;
    enemy.turnState = 'aiming';
    enemy.entityState = 'idle';
    enemy.stuckCounter = 0;
    this.sfxService.stopWalkLoop(enemy);
  }

  private performCharging(entity: Player | Enemy) {
    this.sfxService.stopWalkLoop(entity);
    const chargeTime =
      Date.now() -
      (entity === this.player ? this.chargeStartTime : (entity as Enemy).chargeStartTime!);
    const maxPower = entity === this.player ? entity.maxPower : entity.vehicle.power;
    const chargeRatio = Math.min(chargeTime / CONST.MAX_CHARGE_TIME, 1);
    entity.power = CONST.MIN_POWER + (maxPower - CONST.MIN_POWER) * chargeRatio;

    const shouldFire =
      entity === this.player
        ? chargeTime >= CONST.MAX_CHARGE_TIME
        : entity.power >= ((entity as Enemy).targetPower ?? maxPower);

    if (shouldFire) {
      if (entity === this.player) {
        this.shoot();
      } else {
        this.enemyShoot(entity as Enemy, entity.power);
      }
      entity.turnState = 'bullet_in_flight';
    }
  }

  /** Stop the walk-loop sound for an entity that is no longer on the ground. */
  private stopWalkIfAirborne(entity: Player | Enemy): void {
    if (!entity.body) return;
    if (!this.collisionService.isGrounded(entity, this.terrainService.terrain)) {
      this.sfxService.stopWalkLoop(entity);
    }
  }

  /**
   * Apply wind force to vehicles. Lives here rather than PhysicsService so it can use
   * CollisionService.canTraverseSlopeInDirection() — the same cliff check used by movement.
   */
  private applyWindToEntity(entity: Player | Enemy) {
    if (!entity.body || this.physicsService.windSpeed <= 0) return;
    // Skip if entity is on the ground — same grounded test as the collision service.
    if (this.collisionService.isGrounded(entity, this.terrainService.terrain)) return;
    this.Body.applyForce(entity.body, entity.body.position, {
      x:
        (this.physicsService.windSpeed *
          0.75 *
          CONST.WIND_VEHICLE_FORCE_SCALE *
          Math.cos(this.physicsService.windAngle)) /
        (entity.vehicle?.weight ?? 10),
      y: 0,
    });
  }

  private performPlayerAction(player: Player) {
    if (this.performSharedTurnStates(player)) return;

    // Check for skip
    if (this.keys['S']) {
      this.damageService.addToLog({
        type: 'pass',
        attackerName: this.player.displayName ?? 'You',
        targetName: '',
        weaponName: '',
        totalDamage: 0,
        wasFatal: false,
      });
      this.endTurn();
      return;
    }

    switch (player.turnState) {
      case 'turn_start':
        // Check for win condition
        if (
          !this.mp &&
          this.enemies.every((e) => !e.active) &&
          this.currentState !== GameState.WIN_DELAY &&
          this.currentState !== GameState.WIN
        ) {
          this.currentState = GameState.WIN_DELAY;
          this.winTimer = 1.5;
          this.keys = {};
          this.isCharging = false;
          if (this.player.vehicle.voicePack) {
            this.sfxService.playVo(this.player, this.player.vehicle.voicePack, 'win');
          }
          break;
        }
        // Apply poison zone damage only to the player (their turn)
        this.applyPoisonZoneDamage(this.player, true);
        this.tickPoisonZonesForOwner(this.player);
        if (this.checkPoisonWinLoss()) break;
        // Reset fuel at turn start
        player.movementFuel = player.vehicle.fuel;
        {
          const batches = this.groupMinesByBatch(player);
          if (batches.length > 0) {
            this.pendingDetonationBatches = batches;
            this.startPanningBatch();
            player.turnState = 'detonating_mines';
            break;
          }
        }
        player.turnState = 'idle';
        break;

      case 'detonating_mines':
        if (
          !this.mp &&
          this.enemies.every((e) => !e.active) &&
          this.currentState !== GameState.WIN_DELAY &&
          this.currentState !== GameState.WIN
        ) {
          this.currentState = GameState.WIN_DELAY;
          this.winTimer = 1.5;
          this.keys = {};
          this.isCharging = false;
          if (this.player.vehicle.voicePack) {
            this.sfxService.playVo(this.player, this.player.vehicle.voicePack, 'win');
          }
          break;
        }
        if (this.detonationPhase === 'panning') {
          this.tickHoppingMines(this.pendingDetonationBatches[0].mines);
          this.detonateCurrentBatchIfContact();
        }
        if (this.detonationPhase === 'panning' && Date.now() - this.detonationPanMs >= 700) {
          const batch = this.pendingDetonationBatches[0];
          // Remove from render list just before detonation
          const batchSet = new Set(batch.mines);
          this.projectileService.plantedMines = this.projectileService.plantedMines.filter(
            (m) => !batchSet.has(m),
          );
          this.projectileService.detonateMinesBatch(
            batch.mines,
            this.terrainService.terrain,
            this.player,
            this.enemies,
            this.physicsService,
            this.terrainService.depthTerrain,
          );
          this.detonationPhase = 'exploding';
        } else if (
          this.detonationPhase === 'exploding' &&
          this.projectileService.explosions.length === 0 &&
          this.damageService.damageTexts.length === 0
        ) {
          this.pendingDetonationBatches.shift();
          if (this.pendingDetonationBatches.length > 0) {
            this.startPanningBatch();
          } else {
            player.turnState = 'idle';
          }
        }
        break;

      case 'idle':
        // Player is ready for input - no action needed here
        break;

      case 'aiming':
        // Player is aiming - handled in input
        break;
    }
  }

  private performEnemyAction(enemy: Enemy) {
    if (this.performSharedTurnStates(enemy)) return;

    const target: Player | Enemy = enemy.target ?? this.player;
    if (enemy.entityState === 'moving') {
      if (enemy.lastX === undefined) {
        enemy.lastX = enemy.x;
        enemy.lastY = enemy.y;
      }
      if (enemy.movementTimer! > 0) {
        const movedThisFrame = this.moveEntity(enemy, enemy.moveDirection!);
        if (!movedThisFrame && enemy.behavior === 'aggressive') {
          this.prepareAggressiveTerrainClearingShot(enemy);
          return;
        }
        enemy.movementTimer! -= 16;
      } else {
        // Stop moving and assess again or aim
        this.Body.setVelocity(enemy.body, { x: 0, y: enemy.body.velocity.y });
        enemy.moveDirection = 0;
        enemy.movementTimer = 0;
        this.sfxService.stopWalkLoop(enemy);
        // After moving, reassess or go to aiming
        const newDx = target.x - enemy.x;
        const newDistance = Math.abs(newDx);
        const maxReassess = (enemy.reassessCount ?? 0) >= 3;
        if (!maxReassess && (newDistance > 500 || newDistance < 100)) {
          enemy.turnState = 'assess'; // Reassess if still not ideal
          enemy.entityState = 'idle';
        } else {
          enemy.facing = newDx > 0 ? 1 : -1;
          enemy.targetAngle = undefined;
          enemy.targetPower = undefined;
          enemy.turnState = 'aiming';
          enemy.entityState = 'idle';
        }
      }
      // Check for stuck
      const moved = Math.hypot(enemy.x - enemy.lastX!, enemy.y - enemy.lastY!);
      if (moved < 1) {
        enemy.stuckCounter += 16;
      } else {
        enemy.stuckCounter = 0;
      }
      if (enemy.stuckCounter > CONST.ENEMY_STUCK_THRESHOLD) {
        if (enemy.behavior === 'aggressive') {
          this.prepareAggressiveTerrainClearingShot(enemy);
          return;
        }
        enemy.turnState = 'aiming';
        enemy.entityState = 'idle';
        enemy.targetAngle = undefined;
        enemy.targetPower = undefined;
        enemy.stuckCounter = 0;
        this.sfxService.stopWalkLoop(enemy);
      }
      enemy.lastX = enemy.x;
      enemy.lastY = enemy.y;
      return;
    }
    switch (enemy.turnState) {
      case 'turn_start':
        // Apply poison zone damage only to this enemy (their turn)
        this.applyPoisonZoneDamage(enemy, false);
        this.tickPoisonZonesForOwner(enemy);
        if (this.checkPoisonWinLoss()) break;
        // Reset fuel at turn start
        enemy.movementFuel = enemy.vehicle.fuel;
        enemy.angle = enemy.angle || (enemy.vehicle.minAimAngle + enemy.vehicle.maxAimAngle) / 2;
        enemy.forceTerrainClearingShot = false;
        enemy.targetAngle = undefined;
        enemy.targetPower = undefined;
        enemy.reassessCount = 0;
        enemy.stuckCounter = 0;
        // Randomize weapon each turn from available bullet options
        if (enemy.vehicle.bulletOptions && enemy.vehicle.bulletOptions.length > 1) {
          enemy.vehicle.bullet =
            enemy.vehicle.bulletOptions[
              Math.floor(Math.random() * enemy.vehicle.bulletOptions.length)
            ];
        }
        enemy.target = this.pickEnemyTarget(enemy);
        {
          const batches = this.groupMinesByBatch(enemy);
          if (batches.length > 0) {
            this.pendingDetonationBatches = batches;
            this.startPanningBatch();
            enemy.turnState = 'detonating_mines';
            break;
          }
        }
        enemy.turnState = 'assess';
        enemy.assessCounter = CONST.ENEMY_ASSESS_DELAY;
        break;

      case 'detonating_mines':
        if (this.detonationPhase === 'panning') {
          this.tickHoppingMines(this.pendingDetonationBatches[0].mines);
          this.detonateCurrentBatchIfContact();
        }
        if (this.detonationPhase === 'panning' && Date.now() - this.detonationPanMs >= 700) {
          const batch = this.pendingDetonationBatches[0];
          // Remove from render list just before detonation
          const batchSet = new Set(batch.mines);
          this.projectileService.plantedMines = this.projectileService.plantedMines.filter(
            (m) => !batchSet.has(m),
          );
          this.projectileService.detonateMinesBatch(
            batch.mines,
            this.terrainService.terrain,
            this.player,
            this.enemies,
            this.physicsService,
            this.terrainService.depthTerrain,
          );
          this.detonationPhase = 'exploding';
        } else if (
          this.detonationPhase === 'exploding' &&
          this.projectileService.explosions.length === 0 &&
          this.damageService.damageTexts.length === 0
        ) {
          this.pendingDetonationBatches.shift();
          if (this.pendingDetonationBatches.length > 0) {
            this.startPanningBatch();
          } else {
            enemy.turnState = 'assess';
            enemy.assessCounter = CONST.ENEMY_ASSESS_DELAY;
          }
        }
        break;

      case 'assess':
        enemy.assessCounter -= 16;
        if (enemy.assessCounter > 0) {
          return;
        }
        // Assess situation and decide action
        const dx = target.x - enemy.x;
        const dy = target.y - enemy.y;
        const distance = Math.sqrt(dx * dx + dy * dy);

        // Set behavior
        if (!enemy.behavior) {
          if (enemy.health < 50) {
            enemy.behavior = 'defensive';
          } else {
            const rand = Math.random();
            enemy.behavior = rand < 0.4 ? 'aggressive' : rand < 0.7 ? 'defensive' : 'flanking';
          }
        }

        // Decide based on distance, fuel, and behavior
        let moveCloserThreshold = 400;
        let moveAwayThreshold = 150;
        if (enemy.behavior === 'aggressive') {
          moveCloserThreshold = 300;
          moveAwayThreshold = 100;
        } else if (enemy.behavior === 'defensive') {
          moveCloserThreshold = 500;
          moveAwayThreshold = 200;
        }

        enemy.reassessCount = (enemy.reassessCount ?? 0) + 1;
        const forceShot = enemy.reassessCount >= 3;

        if (!forceShot && distance > moveCloserThreshold && enemy.movementFuel! > 10) {
          // Too far, move closer or flank
          if (enemy.behavior === 'flanking') {
            enemy.moveDirection =
              Math.abs(dx) > distance * 0.5 ? (dy > 0 ? -1 : 1) : dx > 0 ? 1 : -1; // Perpendicular
          } else {
            enemy.moveDirection = dx > 0 ? 1 : -1; // Toward player
          }
          enemy.movementTimer = 1000 + Math.random() * 1000; // 1-2 seconds
          enemy.entityState = 'moving';
        } else if (!forceShot && distance < moveAwayThreshold && enemy.movementFuel! > 5) {
          // Too close, move away
          enemy.moveDirection = dx > 0 ? -1 : 1; // Away from player
          enemy.movementTimer = 800 + Math.random() * 600; // 0.8-1.4 seconds
          enemy.entityState = 'moving';
        } else {
          // Good distance (or forced after too many reassessments), aim and shoot
          enemy.facing = dx > 0 ? 1 : -1; // Face toward player
          enemy.targetAngle = undefined;
          enemy.targetPower = undefined;
          enemy.turnState = 'aiming';
          enemy.entityState = 'idle';
        }
        break;

      case 'aiming':
        if (enemy.targetAngle === undefined) {
          // Calculate precise angle to target
          const dx = target.x - enemy.x;
          const dy = target.y - enemy.y;
          const distance = Math.sqrt(dx * dx + dy * dy);

          if (enemy.forceTerrainClearingShot) {
            let directAngleDeg = (Math.atan2(-dy, dx) * 180) / Math.PI;
            directAngleDeg -= (enemy.terrainAngle * 180) / Math.PI;
            directAngleDeg = ((directAngleDeg % 360) + 360) % 360;

            enemy.facing = dx > 0 ? 1 : -1;

            let relativeAngleDeg = enemy.facing === 1 ? directAngleDeg : 180 - directAngleDeg;
            relativeAngleDeg = Math.max(
              enemy.vehicle.minAimAngle,
              Math.min(enemy.vehicle.maxAimAngle, relativeAngleDeg),
            );

            const maxFallbackPower = Math.max(20, enemy.vehicle.power);
            enemy.targetAngle = relativeAngleDeg;
            if (distance < 200) {
              enemy.targetPower = maxFallbackPower * (0.3 + Math.random() * 0.25);
            } else if (distance < 400) {
              enemy.targetPower = maxFallbackPower * (0.55 + Math.random() * 0.25);
            } else {
              enemy.targetPower = maxFallbackPower * (0.8 + Math.random() * 0.2);
            }

            enemy.forceTerrainClearingShot = false;
            enemy.angle =
              enemy.angle || (enemy.vehicle.minAimAngle + enemy.vehicle.maxAimAngle) / 2;
            enemy.chargeStartTime = Date.now();
            enemy.entityState = 'charging';
            return;
          }

          if (distance <= 50) {
            // Too close: fire a tactical shot instead of skipping turn.
            // Option A: low-power nearby dig shot to create cover.
            // Option B: high-angle shot to improve spacing/angle next turn.
            const maxPower = Math.max(20, enemy.vehicle.power);
            const useDigShot = Math.random() < 0.65;
            if (useDigShot) {
              enemy.facing = dx > 0 ? -1 : 1; // Aim away from player for nearby cover crater.
              enemy.targetAngle = Math.min(
                enemy.vehicle.maxAimAngle,
                enemy.vehicle.minAimAngle +
                  (enemy.vehicle.maxAimAngle - enemy.vehicle.minAimAngle) * 0.8,
              );
              enemy.targetPower = maxPower * (0.1 + Math.random() * 0.1);
            } else {
              enemy.facing = dx > 0 ? 1 : -1; // Keep line to player and lob a high arc.
              enemy.targetAngle = enemy.vehicle.maxAimAngle;
              enemy.targetPower = maxPower * (0.45 + Math.random() * 0.4);
            }

            enemy.angle =
              enemy.angle || (enemy.vehicle.minAimAngle + enemy.vehicle.maxAimAngle) / 2;
            enemy.chargeStartTime = Date.now();
            enemy.entityState = 'charging';
            return;
          }

          const angleRad = Math.atan2(-dy, dx);
          let angleDeg = (angleRad * 180) / Math.PI;

          // Adjust for terrain angle
          angleDeg -= (enemy.terrainAngle * 180) / Math.PI;

          // Normalize to 0-360
          angleDeg = ((angleDeg % 360) + 360) % 360;

          // Determine facing
          if (angleDeg <= 90) {
            enemy.facing = 1;
          } else if (angleDeg <= 180) {
            enemy.facing = -1;
          } else {
            enemy.facing = angleDeg <= 270 ? -1 : 1;
          }

          // Trajectory-based aiming
          let bestHit: { angle: number; power: number; dist: number } | null = null;
          const angleStep = 10; // degrees
          const maxPower = Math.max(20, enemy.vehicle.power);
          const powerStep = Math.max(10, Math.round(maxPower / 10)); // 10 bands up to max power.
          for (
            let relAng = enemy.vehicle.minAimAngle;
            relAng <= enemy.vehicle.maxAimAngle;
            relAng += angleStep
          ) {
            const barrel = this.getBarrelPose(enemy, relAng);
            for (let pow = 20; pow <= maxPower; pow += powerStep) {
              const { positions } = this.simulateTrajectory(
                barrel.x,
                barrel.y,
                barrel.angleRad,
                pow,
                enemy.vehicle.bullet,
              );
              for (const pos of positions) {
                const distToTarget = Math.hypot(pos.x - target.x, pos.y - target.y);
                if (distToTarget < 50 && (!bestHit || distToTarget < bestHit.dist)) {
                  bestHit = { angle: relAng, power: pow, dist: distToTarget };
                }
              }
            }
          }

          const scatter =
            CONST.DIFFICULTY_SCATTER[this.difficulty] ?? CONST.DIFFICULTY_SCATTER['normal'];
          const angleScatter = (Math.random() * 2 - 1) * scatter.angleDeg;
          const powerScatter = (Math.random() * 2 - 1) * scatter.powerFrac;

          if (bestHit) {
            const maxPower = Math.max(20, enemy.vehicle.power);
            enemy.targetAngle = Math.max(
              enemy.vehicle.minAimAngle,
              Math.min(enemy.vehicle.maxAimAngle, bestHit.angle + angleScatter),
            );
            enemy.targetPower = Math.max(
              10,
              Math.min(maxPower, bestHit.power + powerScatter * maxPower),
            );
          } else {
            // Fallback to old logic
            let relativeAngleDeg: number;
            if (enemy.facing === 1) {
              relativeAngleDeg = angleDeg;
            } else {
              relativeAngleDeg = 180 - angleDeg;
            }
            relativeAngleDeg = Math.max(
              enemy.vehicle.minAimAngle,
              Math.min(enemy.vehicle.maxAimAngle, relativeAngleDeg + angleScatter),
            );
            enemy.targetAngle = relativeAngleDeg;
            const maxFallbackPower = Math.max(20, enemy.vehicle.power);
            if (distance < 200) {
              enemy.targetPower = maxFallbackPower * (0.3 + Math.random() * 0.25);
            } else if (distance < 400) {
              enemy.targetPower = maxFallbackPower * (0.55 + Math.random() * 0.25);
            } else {
              enemy.targetPower = maxFallbackPower * (0.8 + Math.random() * 0.2);
            }
            enemy.targetPower = Math.max(
              10,
              Math.min(maxFallbackPower, enemy.targetPower + powerScatter * maxFallbackPower),
            );
          }

          enemy.angle = enemy.angle || (enemy.vehicle.minAimAngle + enemy.vehicle.maxAimAngle) / 2;
          enemy.chargeStartTime = Date.now();
          enemy.entityState = 'charging';
        }
        break;
    }
  }

  private enemyShoot(enemy: Enemy, power: number) {
    this.launchProjectile(enemy, power);
    enemy.chargeStartTime = 0;
    enemy.entityState = 'shooting';
    enemy.shotReleaseStartMs = Date.now();
    this.shooterThisTurn = enemy;
    this.sfxService.play({ category: enemy.vehicle.sfxFire ?? 'fire' });
  }

  private pickEnemyTarget(enemy: Enemy): Player | Enemy {
    const candidates: (Player | Enemy)[] = [
      ...(this.player.active ? [this.player] : []),
      ...this.enemies.filter((e) => e !== enemy && e.active),
    ];
    if (candidates.length === 0) return this.player;
    return candidates[Math.floor(Math.random() * candidates.length)];
  }

  getCurrentTurnEntity(): TurnEntity | null {
    return this.turnService.getCurrentTurnEntity();
  }

  isPlayerTurn(): boolean {
    const current = this.getCurrentTurnEntity();
    return current?.type === 'player';
  }

  endTurn(actionCost: number = 100) {
    if (this.mp) {
      this.mpEndTurn(actionCost);
      return;
    }
    if (this.turnService._turnQueue.length === 0) return;

    // Normalize delays first
    this.turnService.startTurn();

    // Then add actionCost to the current entity's delay
    this.turnService._turnQueue[0].entity.delay += actionCost;

    // Resort queue by entity.delay
    this.turnService._turnQueue.sort((a, b) => a.entity.delay - b.entity.delay);

    if (Math.random() < CONST.WIND_CHANGE_CHANCE) {
      this.rollWind();
      this.sfxService.play({ category: 'wind_gust' });
    }

    // Reset turn time
    this.turnService.turnTime = 0;
    this.shooterThisTurn = null;

    // Stop any walk loops from the previous turn
    this.sfxService.stopWalkLoop(this.player);
    for (const e of this.enemies) {
      this.sfxService.stopWalkLoop(e);
    }

    // Reset player-specific flags
    if (this.isPlayerTurn()) {
      this.isCharging = false;
      this.chargeStartTime = 0;
      this.keys = {};
    }
    this.aftermathActionCost = CONST.ACTION_COST_WEAPON_1;
    if (this.player.entityState === 'charging' || this.player.entityState === 'shooting') {
      this.player.entityState = 'idle';
    }

    // Set next entity's turn state to turn_start
    const nextEntity = this.getCurrentTurnEntity();
    if (nextEntity) {
      const nextEntityObj = nextEntity.entity as any;
      nextEntityObj.turnState = 'turn_start';
    }

    // Clean up projectiles owned by previous entity
    const prevEntity = this.turnService._turnQueue[this.turnService._turnQueue.length - 1]; // Since resorted, last is previous
    if (prevEntity) {
      if (this.projectile && this.projectile.owner === prevEntity.entity) {
        // destroyTrajectoryProjectile handles damage internally
        this.projectileService.destroyTrajectoryProjectile(
          this.terrainService.terrain,
          this.player,
          this.enemies,
          this.physicsService,
          this.terrainService.depthTerrain,
        );
      }
    }

    this.panToEntity = nextEntity;
  }

  /**
   * Roll a new wind. Strength comes from weighted tiers so most turns have wind worth reading
   * (the old r⁴ curve was nearly always ~0 with rare huge spikes). Direction can be anywhere —
   * up and down included — since wind is capped at WIND_MAX_ACCEL_G of gravity: a full upward
   * gale stretches shots ~40% instead of letting them float away.
   */
  private rollWind(): void {
    const between = (lo: number, hi: number) => lo + Math.random() * (hi - lo);
    const r = Math.random();
    const speed =
      r < 0.25
        ? between(0, 8) // calm
        : r < 0.7
          ? between(8, 30) // breeze
          : r < 0.95
            ? between(30, 55) // strong
            : between(60, CONST.WIND_MAX_SPEED); // gale
    this.physicsService.windSpeed = Math.round(speed);
    this.physicsService.windAngle = Math.random() * Math.PI * 2;
    this.physicsService.clearTrajectoryCache();
  }

  /**
   * Advance the game by real elapsed time in fixed 60 Hz ticks. Everything in the simulation
   * (physics, projectile trajectories, movement fuel, AI timers) is tuned per tick, so running a
   * whole tick at a fixed rate keeps the game identical on 60, 120 and 144 Hz displays.
   */
  update() {
    const now = performance.now();
    const elapsed = this.lastUpdateTime ? Math.min(now - this.lastUpdateTime, 250) : TICK_MS;
    this.lastUpdateTime = now;
    this.tickAccumulator += elapsed;
    let ticks = 0;
    while (this.tickAccumulator >= TICK_MS && ticks < MAX_TICKS_PER_FRAME) {
      this.tick(TICK_MS / 1000);
      this.tickAccumulator -= TICK_MS;
      ticks++;
    }
    // Drop the backlog after a long stall rather than fast-forwarding through it.
    if (ticks === MAX_TICKS_PER_FRAME) this.tickAccumulator = 0;
  }

  private tick(deltaTime: number) {
    if (!this.mp) {
      this.simulate(deltaTime);
      return;
    }
    if (this.mpBeforeTick()) {
      this.simulate(deltaTime);
      this.mpAfterSimulate();
    }
  }

  /** One 60 Hz step of the real game. In multiplayer only the client running the turn does this. */
  private simulate(deltaTime: number) {
    const now = Date.now();

    // Check for game over early
    if (
      !this.mp &&
      this.player.health <= 0 &&
      this.currentState !== GameState.GAME_OVER_DELAY &&
      this.currentState !== GameState.GAME_OVER
    ) {
      this.currentState = GameState.GAME_OVER_DELAY;
      this.gameOverTimer = 2.0;
      this.keys = {};
      this.isCharging = false;
      if (this.player.vehicle.voicePack) {
        this.sfxService.playVo(this.player, this.player.vehicle.voicePack, 'lose');
      }
    }

    if (this.currentState === GameState.GAME_OVER_DELAY) {
      this.gameOverTimer -= deltaTime;
      if (this.gameOverTimer <= 0) {
        this.currentState = GameState.GAME_OVER;
      }
    }

    if (this.currentState === GameState.WIN_DELAY) {
      this.winTimer -= deltaTime;
      if (this.winTimer <= 0) {
        this.currentState = GameState.WIN;
      }
    }

    // Freeze on game over, win, or pause
    if (
      this.currentState === GameState.GAME_OVER ||
      this.currentState === GameState.WIN ||
      this.currentState === GameState.PAUSED
    ) {
      return;
    }

    // One fixed physics step per tick, then sync entities and resolve them against the terrain.
    this.physicsService.stepOnce();
    this.physicsService.updateEntityPhysics(this.player);
    for (const enemy of this.enemies) {
      if (enemy.body && enemy.active) this.physicsService.updateEntityPhysics(enemy);
    }
    this.collisionService.checkPlayerTerrainCollision(
      this.player,
      this.terrainService.terrain,
      this.physicsService,
    );
    this.collisionService.checkEnemiesTerrainCollision(
      this.enemies,
      this.terrainService.terrain,
      this.physicsService,
    );

    // AFTERMATH: run physics + effects only, then exit
    if (this.currentState === GameState.AFTERMATH) {
      this.physicsService.updateEntityPhysics(this.player);
      this.stopWalkIfAirborne(this.player);
      this.updateEnemies();
      this.collisionService.checkPlayerTerrainCollision(
        this.player,
        this.terrainService.terrain,
        this.physicsService,
      );
      this.collisionService.checkEntitiesFall(this.player, this.enemies);
      this.projectileService.updateExplosions();
      this.damageService.updateDamageTexts();
      this.turnService.updateTurnQueue(deltaTime);
      this.handleAftermath();
      return;
    }

    this.handleInput(this.keys);

    this.turnService.turnTime = now - this.turnService.turnStartTime;

    // Update player physics
    this.physicsService.updateEntityPhysics(this.player);
    this.stopWalkIfAirborne(this.player);
    this.applyWindToEntity(this.player);

    // Update enemies
    this.updateEnemies();

    // Handle turns
    this.handleTurns();

    // Update projectile if exists
    if (this.projectileService.projectile) {
      this.projectileService.updateTrajectoryProjectile(
        this.terrainService.terrain,
        this.physicsService,
        this.player,
        this.enemies,
        this.terrainService.depthTerrain,
      );
    }

    // Update child projectiles (cluster fragments etc.)
    if (this.projectileService.childProjectiles.length > 0) {
      this.projectileService.updateChildProjectiles(
        this.terrainService.terrain,
        this.player,
        this.enemies,
        this.physicsService,
        this.terrainService.depthTerrain,
      );
    }

    // Update poison zone gravity / terrain snap
    this.projectileService.updatePoisonZonePhysics(
      this.terrainService.terrain,
      this.physicsService.windSpeed,
    );

    // Check planted mine contacts (entity walks into a mine — ends their turn)
    if (this.currentState === GameState.PLAYING && !this.projectileService.isProjectileInFlight()) {
      const hitEntity = this.projectileService.checkPlantedMineContacts(
        this.player,
        this.enemies,
        this.terrainService.terrain,
        this.physicsService,
        this.terrainService.depthTerrain,
      );
      if (hitEntity) {
        this.aftermathActionCost = this.isPlayerTurn()
          ? CONST.ACTION_COST_INTERRUPTED
          : CONST.ACTION_COST_WEAPON_1;
        this.aftermathImpactPos = this.projectileService.lastImpactPos;
        this.aftermathStartMs = Date.now();
        this.aftermathCallouts = [];
        this.currentState = GameState.AFTERMATH;
      }
    }

    // Check player collision with terrain
    this.collisionService.checkPlayerTerrainCollision(
      this.player,
      this.terrainService.terrain,
      this.physicsService,
    );

    // Check if entities fell off the screen
    this.collisionService.checkEntitiesFall(this.player, this.enemies);

    // Update explosions
    this.projectileService.updateExplosions();

    // Update damage texts
    this.damageService.updateDamageTexts();

    // Drain shield-broke notifications — play exclamation emote
    for (const entity of this.projectileService.shieldBrokeEntities) {
      this.playEmote(entity, 'exclamation');
    }
    this.projectileService.shieldBrokeEntities = [];

    // Drain low-health-crossed notifications — play small_sweat emote
    for (const entity of this.damageService.lowHealthCrossedEntities) {
      this.playEmote(entity, 'small_sweat');
    }
    this.damageService.lowHealthCrossedEntities = [];

    // Tick emote expiry for all entities
    this.tickEmoteExpiry(this.player);
    for (const e of this.enemies) {
      this.tickEmoteExpiry(e);
    }

    // Continuous grumble check — every frame, regardless of whose turn it is
    this.updateGrumbleEmote(this.player);
    for (const e of this.enemies) {
      if (e.active) this.updateGrumbleEmote(e);
    }

    // Update turn queue (remove inactive enemies)
    this.turnService.updateTurnQueue(deltaTime);

    // Check for turn timeout
    if (
      this.currentState === GameState.PLAYING &&
      this.turnService.turnTime > this.turnService.TIMEOUT_MS
    ) {
      this.endTurn(150);
    }
  }

  handleInput(keys: { [key: string]: boolean }) {
    if (this.mp && !this.mpIsMyTurn) return;
    if (this.currentState === GameState.PLAYING) {
      const isOnTerrain = this.collisionService.isGrounded(
        this.player,
        this.terrainService.terrain,
        6,
      );
      const oldFacing = this.player.facing;

      // Handle facing changes (allowed anytime)
      if (keys['ArrowLeft'] && this.player.facing !== -1) {
        this.player.facing = -1;
      }
      if (keys['ArrowRight'] && this.player.facing !== 1) {
        this.player.facing = 1;
      }

      if (isOnTerrain) {
        if (
          keys['ArrowLeft'] &&
          this.player.body &&
          !this.isCharging &&
          !this.projectile &&
          this.player.turnState === 'idle' &&
          this.player.movementFuel > 0 &&
          this.isPlayerTurn()
        ) {
          this.moveEntity(this.player, -1);
        }
        if (
          keys['ArrowRight'] &&
          this.player.body &&
          !this.isCharging &&
          !this.projectile &&
          this.player.turnState === 'idle' &&
          this.player.movementFuel > 0 &&
          this.isPlayerTurn()
        ) {
          this.moveEntity(this.player, 1);
        }

        if (!keys['ArrowLeft'] && !keys['ArrowRight']) {
          this.sfxService.stopWalkLoop(this.player);
        }

        if (keys['ArrowUp'] && !this.isCharging && !this.projectile) {
          this.player.targetAngle = Math.min(
            this.player.vehicle.maxAimAngle,
            (this.player.targetAngle ?? this.player.angle) + CONST.ANGLE_ADJUST_SPEED / 400,
          );
        }
        if (keys['ArrowDown'] && !this.isCharging && !this.projectile) {
          this.player.targetAngle = Math.max(
            this.player.vehicle.minAimAngle,
            (this.player.targetAngle ?? this.player.angle) - CONST.ANGLE_ADJUST_SPEED / 400,
          );
        }

        if (
          keys[' '] &&
          !this.projectile &&
          !this.isCharging &&
          this.isPlayerTurn() &&
          this.player.turnState === 'idle'
        ) {
          this.isCharging = true;
          this.chargeStartTime = Date.now();
          this.player.chargeStartTime = Date.now();
          this.player.power = CONST.MIN_POWER;
          this.player.entityState = 'charging';
        }
      }
    }
  }

  /**
   * World-space barrel direction and muzzle position for an entity — the single source for
   * firing, AI aim search, prediction lines and the angle readout. `aimDeg` defaults to the
   * entity's current aim; the AI passes candidate angles.
   */
  getBarrelPose(
    entity: Player | Enemy,
    aimDeg: number = entity.angle,
  ): { angleRad: number; x: number; y: number } {
    const baseAngleRad = (aimDeg * Math.PI) / 180;
    const angleRad =
      -entity.terrainAngle + (entity.facing === -1 ? Math.PI - baseAngleRad : baseAngleRad);
    return {
      angleRad,
      x: entity.x + Math.cos(angleRad) * CONST.BARREL_LENGTH,
      y: entity.y - Math.sin(angleRad) * CONST.BARREL_LENGTH,
    };
  }

  /** Spawn the shot for `entity`'s current aim and weapon (shared by player and enemies). */
  private launchProjectile(entity: Player | Enemy, power: number) {
    const { angleRad, x, y } = this.getBarrelPose(entity);
    const bullet = entity.vehicle.bullet;

    if (bullet.modifiers?.some((m) => m.type === 'bounce_entity')) {
      this.projectileService.spawnPhysicsPrimaryProjectile(
        x,
        y,
        angleRad,
        entity,
        bullet,
        this.physicsService,
        bullet.name,
        power,
      );
      return;
    }
    if (bullet.shotgunCount) {
      this.projectileService.spawnShotgunPellets(
        x,
        y,
        angleRad,
        entity,
        bullet,
        this.physicsService,
        bullet.name,
      );
      return;
    }

    const twinAngles = this.getTwinAngles(angleRad, bullet);
    const batchId = twinAngles.length > 1 ? this.projectileService.nextBatchId++ : 0;
    twinAngles.forEach((twinAngle, i) => {
      const { positions } = this.simulateTrajectory(x, y, twinAngle, power, bullet);
      if (i === 0) {
        this.projectileService.projectile = {
          x,
          y,
          trajectory: positions,
          trajectoryIndex: 0,
          owner: entity,
          bullet,
          rootBulletName: bullet.name,
          batchId,
        };
      } else {
        // Additional twin trajectories fly as body-less child projectiles
        this.projectileService.childProjectiles.push({
          x,
          y,
          trajectory: positions,
          trajectoryIndex: 0,
          owner: entity,
          bullet,
          rootBulletName: bullet.name,
          spawnTimeMs: Date.now(),
          batchId,
          spinRate: bullet.bulletRotationSpeed ?? undefined,
        });
      }
    });
  }

  private getTwinAngles(baseAngle: number, bullet: any): number[] {
    const count: number = bullet.twinCount ?? 1;
    if (count <= 1) return [baseAngle];
    const spread: number = bullet.twinSpreadRad ?? 0;
    return Array.from({ length: count }, (_, i) => {
      const t = count === 1 ? 0 : i / (count - 1) - 0.5;
      return baseAngle + t * spread;
    });
  }

  private applyMineHopIfInRange(ownerMines: PlantedMine[]): void {
    const HOP_PROXIMITY = 150;
    const HOP_VX = 2.5; // fixed horizontal speed (px/frame)
    const HOP_VY = -5.0; // fixed initial vertical speed (upward); gravity=0.5 lands in 20 frames at same height
    const HOP_FRAMES = 20;
    const entities: (Player | Enemy)[] = [this.player, ...this.enemies];
    for (const mine of ownerMines) {
      let closestEntity: Player | Enemy | null = null;
      let closestDist = Infinity;
      for (const entity of entities) {
        if (!entity.active) continue;
        if (entity === mine.owner) continue;
        const dx = entity.x - mine.x;
        const dy = entity.y - mine.y;
        const dist = Math.sqrt(dx * dx + dy * dy);
        if (dist < HOP_PROXIMITY && dist < closestDist) {
          closestDist = dist;
          closestEntity = entity;
        }
      }
      if (!closestEntity) continue;
      // Hop direction is determined solely by which horizontal side the nearest entity is on
      const dirX = closestEntity.x >= mine.x ? 1 : -1;
      mine.vx = HOP_VX * dirX;
      mine.vy = HOP_VY;
      mine.hopFramesLeft = HOP_FRAMES;
    }
  }

  private tickHoppingMines(mines: PlantedMine[]): void {
    const HOP_GRAVITY = 0.5;
    for (const mine of mines) {
      if (!mine.hopFramesLeft) continue;
      mine.x += mine.vx!;
      mine.y += mine.vy!;
      mine.vy! += HOP_GRAVITY;
      mine.hopFramesLeft--;
      if (mine.hopFramesLeft <= 0) {
        mine.vx = undefined;
        mine.vy = undefined;
      }
    }
  }

  /** After a hop tick, checks if any mine in the current batch is touching an entity.
   * If so, detonates immediately (skipping the remainder of the 700ms pan timer).
   * Returns true if early detonation was triggered. */
  private detonateCurrentBatchIfContact(): boolean {
    if (this.pendingDetonationBatches.length === 0) return false;
    const batch = this.pendingDetonationBatches[0];
    const entities: (Player | Enemy)[] = [this.player, ...this.enemies];
    const contactRadius = CONST.TANK_COLLISION_RADIUS + 20;
    const hasContact = batch.mines.some((mine) =>
      entities.some((entity) => {
        if (!entity.active) return false;
        const dx = entity.x - mine.x;
        const dy = entity.y - mine.y;
        const shieldRadius =
          (entity.vehicle?.shieldRadius ?? 0) > 0 && (entity.currentShieldHealth ?? 0) > 0
            ? entity.vehicle!.shieldRadius!
            : 0;
        const triggerRadius = Math.max(contactRadius, shieldRadius);
        return Math.sqrt(dx * dx + dy * dy) < triggerRadius;
      }),
    );
    if (!hasContact) return false;

    // Force immediate detonation
    const batchSet = new Set(batch.mines);
    this.projectileService.plantedMines = this.projectileService.plantedMines.filter(
      (m) => !batchSet.has(m),
    );
    this.projectileService.detonateMinesBatch(
      batch.mines,
      this.terrainService.terrain,
      this.player,
      this.enemies,
      this.physicsService,
      this.terrainService.depthTerrain,
    );
    this.detonationPhase = 'exploding';
    return true;
  }

  /** Called when a batch becomes the active (first) entry in pendingDetonationBatches.
   * Computes each mine's hop velocity toward the nearest entity now (just-in-time) so that later
   * batches use post-explosion entity positions rather than stale T=0 positions. */
  private startPanningBatch(): void {
    const batch = this.pendingDetonationBatches[0];
    this.applyMineHopIfInRange(batch.mines);
    // Recompute centroid using projected landing positions now that hop velocities are set
    batch.centroid = {
      x:
        batch.mines.reduce((s, m) => {
          if (m.hopFramesLeft !== undefined && m.vx !== undefined) {
            return s + m.x + m.vx * m.hopFramesLeft;
          }
          return s + m.x;
        }, 0) / batch.mines.length,
      y:
        batch.mines.reduce((s, m) => {
          if (m.hopFramesLeft !== undefined && m.vy !== undefined) {
            const n = m.hopFramesLeft;
            return s + m.y + m.vy * n + 0.5 * 0.5 * n * n;
          }
          return s + m.y;
        }, 0) / batch.mines.length,
    };
    this.detonationPhase = 'panning';
    this.detonationPanMs = Date.now();
    this.panToPosition = batch.centroid;
    this.net.push({ k: 'pan', x: r1(batch.centroid.x), y: r1(batch.centroid.y) });
  }

  private groupMinesByBatch(
    owner: Player | Enemy,
  ): Array<{ centroid: { x: number; y: number }; mines: PlantedMine[] }> {
    const ownerMines = this.projectileService.plantedMines.filter((m) => m.owner === owner);
    if (ownerMines.length === 0) return [];
    const groups = new Map<number, PlantedMine[]>();
    for (const mine of ownerMines) {
      const arr = groups.get(mine.batchId) ?? [];
      arr.push(mine);
      groups.set(mine.batchId, arr);
    }
    // Mines stay in plantedMines for rendering during the pan; they'll be removed at detonation time.
    // Centroid starts at current positions; startPanningBatch() will refine it after computing hop velocities.
    return Array.from(groups.entries())
      .sort(([a], [b]) => a - b)
      .map(([, mines]) => ({
        centroid: {
          x: mines.reduce((s, m) => s + m.x, 0) / mines.length,
          y: mines.reduce((s, m) => s + m.y, 0) / mines.length,
        },
        mines,
      }));
  }

  public shoot() {
    this.launchProjectile(this.player, this.player.power);

    this.lastFiredPowerRatio = this.player.power / this.player.maxPower;
    const slotCosts = [
      CONST.ACTION_COST_WEAPON_1,
      CONST.ACTION_COST_WEAPON_2,
      CONST.ACTION_COST_WEAPON_3,
    ];
    this.aftermathActionCost =
      slotCosts[this.selectedWeaponSlotIndex] ?? CONST.ACTION_COST_WEAPON_1;
    this.isCharging = false;
    this.player.chargeStartTime = 0;
    this.player.entityState = 'shooting';
    this.player.shotReleaseStartMs = Date.now();
    this.player.turnState = 'bullet_in_flight';
    this.shooterThisTurn = this.player;
    this.sfxService.play({ category: this.player.vehicle.sfxFire ?? 'fire' });
  }

  getEntityDisplayedAngle(entity: Player | Enemy): number {
    const trueAngleRad = this.getBarrelPose(entity).angleRad;
    let trueAngleDeg = (trueAngleRad * 180) / Math.PI;
    if (entity.facing === -1) {
      trueAngleDeg = 180 - trueAngleDeg;
    }
    return Math.round(trueAngleDeg);
  }

  get terrainInteriorPlacements() {
    return this.terrainService.terrainInteriorPlacements;
  }

  get terrainBottomPlacements() {
    return this.terrainService.terrainBottomPlacements;
  }

  get terrainChunkPlacements() {
    return this.terrainService.terrainChunkPlacements;
  }

  get terrain() {
    return this.terrainService.terrain;
  }

  get depthTerrain() {
    return this.terrainService.depthTerrain;
  }

  get innerTerrainTileIndex() {
    return this.terrainService.innerTerrainTileIndex;
  }

  get hasAimGuide() {
    return this.projectileService.projectile !== null;
  }

  get windSpeed(): number {
    return this.physicsService.windSpeed;
  }
  get windAngle(): number {
    return this.physicsService.windAngle;
  }

  simulateTrajectory(
    barrelEndX: number,
    barrelEndY: number,
    angleRad: number,
    power: number,
    bullet: any,
    ignoreWind = false,
  ) {
    return this.physicsService.simulateTrajectory(
      barrelEndX,
      barrelEndY,
      angleRad,
      power,
      bullet,
      ignoreWind ? 0 : this.physicsService.windSpeed,
      ignoreWind ? 0 : this.physicsService.windAngle,
      this.terrainService.terrain,
    );
  }

  clearTrajectoryCache() {
    this.physicsService.clearTrajectoryCache();
  }

  get turnStartTime() {
    return this.turnService.turnStartTime;
  }

  get turnQueue() {
    return this.turnService.turnQueue;
  }

  get equipped() {
    return this.equipmentService.equipped;
  }

  get equipmentSets() {
    return this.equipmentService.equipmentSets;
  }

  get selectedVehicleIndex(): number {
    return this.equipmentService.selectedVehicleIndex;
  }

  set selectedVehicleIndex(value: number) {
    this.equipmentService.selectedVehicleIndex = value;
  }

  saveLoadout(): void {
    this.equipmentService.saveLoadout();
  }

  pausePhysics() {
    this.physicsService.pausePhysics();
  }

  resumePhysics() {
    this.physicsService.resumePhysics();
  }

  // Getters for properties moved to services
  get projectile() {
    return this.projectileService.projectile;
  }

  get lastImpactPos() {
    return this.projectileService.lastImpactPos;
  }

  get explosions() {
    return this.projectileService.explosions;
  }

  get damageTexts() {
    return this.damageService.damageTexts;
  }

  get combatLog() {
    return this.damageService.combatLog;
  }

  get childProjectiles() {
    return this.projectileService.childProjectiles;
  }

  get plantedMines() {
    const active = this.projectileService.plantedMines;
    if (this.pendingDetonationBatches.length === 0 || this.detonationPhase !== 'panning')
      return active;
    const pending = this.pendingDetonationBatches.flatMap((b) => b.mines);
    return [...active, ...pending];
  }

  get poisonZones() {
    return this.projectileService.poisonZones;
  }

  playEmote(
    entity: Player | Enemy,
    name: EmoteName,
    opts?: { loop?: boolean; loopDelayMs?: number; zLayer?: 'front' | 'behind' },
  ): void {
    // The poison grumble is worked out locally by every client, so it isn't sent.
    if (name !== 'grumble') {
      this.net.push({
        k: 'emote',
        e: this.net.seatOf(entity),
        name,
        loop: opts?.loop ?? false,
        delay: opts?.loopDelayMs,
        z: opts?.zLayer ?? 'behind',
      });
    }
    entity.emote = {
      name,
      startTime: Date.now(),
      loop: opts?.loop ?? false,
      loopDelayMs: opts?.loopDelayMs,
      zLayer: opts?.zLayer ?? 'behind',
    };
  }

  clearEmote(entity: Player | Enemy): void {
    entity.emote = undefined;
  }

  private tickEmoteExpiry(entity: Player | Enemy): void {
    const emote = entity.emote;
    if (!emote) return;
    const def = this.spriteService.getEmoteDefinition(emote.name);
    if (!def) return;
    const cycleMs = def.frameCount * def.frameDurationMs;
    const now = Date.now();
    if (!emote.loop) {
      if (now - emote.startTime >= cycleMs) entity.emote = undefined;
      return;
    }
    // Looping emote: after cycle ends, wait loopDelayMs before restarting
    if (emote.nextPlayTime !== undefined) {
      if (now >= emote.nextPlayTime) {
        emote.startTime = now;
        emote.nextPlayTime = undefined;
      }
      return;
    }
    if (now - emote.startTime >= cycleMs) {
      if (emote.loopDelayMs) {
        emote.nextPlayTime = now + emote.loopDelayMs;
      } else {
        emote.startTime = now;
      }
    }
  }

  private isInPoisonZone(entity: Player | Enemy): boolean {
    return this.projectileService.poisonZones.some((z) => {
      const dx = entity.x - z.x;
      const dy = entity.y - z.y;
      return Math.sqrt(dx * dx + dy * dy) < z.radius;
    });
  }

  private updateGrumbleEmote(entity: Player | Enemy): void {
    if (this.isInPoisonZone(entity)) {
      if (entity.emote?.name !== 'grumble') {
        this.playEmote(entity, 'grumble', { loop: true, loopDelayMs: 5000 });
      }
    } else if (entity.emote?.name === 'grumble') {
      this.clearEmote(entity);
    }
  }

  private applyPoisonZoneDamage(entity: Player | Enemy, isPlayer: boolean): void {
    for (const zone of this.projectileService.poisonZones) {
      const dx = entity.x - zone.x;
      const dy = entity.y - zone.y;
      if (Math.sqrt(dx * dx + dy * dy) < zone.radius) {
        this.damageService.applyDamage(
          entity,
          {
            amount: zone.damage,
            source: 'poison',
            attackerName: (zone.owner as Player | Enemy).displayName ?? 'Unknown',
            weaponName: zone.rootBulletName,
          },
          isPlayer ? 'player' : 'enemy',
        );
      }
    }
  }

  private tickPoisonZonesForOwner(owner: Player | Enemy): void {
    for (const zone of this.projectileService.poisonZones) {
      if (zone.owner === owner) zone.turnsUntilExpiry--;
    }
    this.projectileService.poisonZones = this.projectileService.poisonZones.filter(
      (z) => z.turnsUntilExpiry > 0,
    );
  }

  /** Returns true if a win/loss transition was triggered by poison damage. */
  private checkPoisonWinLoss(): boolean {
    // Multiplayer decides the outcome when the turn ends, in one place, for everyone.
    if (this.mp) return false;
    if (this.enemies.every((e) => !e.active)) {
      if (this.currentState !== GameState.WIN_DELAY && this.currentState !== GameState.WIN) {
        this.currentState = GameState.WIN_DELAY;
        this.winTimer = 1.5;
        this.keys = {};
        this.isCharging = false;
        if (this.player.vehicle.voicePack) {
          this.sfxService.playVo(this.player, this.player.vehicle.voicePack, 'win');
        }
      }
      return true;
    }
    if (this.player.health <= 0) {
      if (
        this.currentState !== GameState.GAME_OVER_DELAY &&
        this.currentState !== GameState.GAME_OVER
      ) {
        this.currentState = GameState.GAME_OVER_DELAY;
        this.gameOverTimer = 2.0;
        this.keys = {};
        this.isCharging = false;
        if (this.player.vehicle.voicePack) {
          this.sfxService.playVo(this.player, this.player.vehicle.voicePack, 'lose');
        }
      }
      return true;
    }
    return false;
  }

  areAllEntitiesSettled(): boolean {
    return this.turnService.areAllEntitiesSettled([this.player, ...this.enemies]);
  }

  startTurn() {
    this.turnService.startTurn();
  }

  private handleAftermath() {
    const elapsed = Date.now() - this.aftermathStartMs;
    const effectsDone =
      this.projectileService.explosions.length === 0 && this.damageService.damageTexts.length === 0;
    if (effectsDone && elapsed >= this.MIN_AFTERMATH_MS) {
      this.aftermathImpactPos = null;
      this.aftermathCallouts = [];
      this.currentState = GameState.PLAYING;
      if (this.shooterThisTurn && !this.damageService.anyDamageAppliedThisTurn) {
        this.damageService.addToLog({
          type: 'miss',
          attackerName: this.shooterThisTurn.displayName ?? 'Unknown',
          targetName: '',
          weaponName: '',
          totalDamage: 0,
          wasFatal: false,
        });
      }
      this.damageService.flushBatch();
      this.endTurn(this.calculateActionCost(this.aftermathActionCost));
    }
  }

  private calculateActionCost(base: number): number {
    if (!this.isPlayerTurn()) return base;
    const modifier = this.player.vehicle.actionDelay ?? 0;
    return Math.round(base * (1 + modifier / 100));
  }

  // ══════════════════════════════════════════════════════════════════════════════════════════
  // Multiplayer
  //
  // For each turn one client — the "authority" — runs the game exactly as in single player. It
  // sends everyone else small frames of what is happening, and when the turn ends it writes the
  // whole game state to the room's turn document. The other clients never simulate: they draw the
  // frames, and adopt the turn document when it arrives. Even the client that wrote the document
  // waits for it to come back before moving on, so the document is the only thing that ever
  // advances the game.
  //
  // The authority is the player whose monkey is up; the host runs computer players, and takes
  // over for players who have gone.
  // ══════════════════════════════════════════════════════════════════════════════════════════

  private mpLastDoc: TurnDoc | null = null;
  private mpEntries: TurnEntity[] | null = null;

  get isMultiplayer(): boolean {
    return this.mp !== null;
  }

  /** True when this client's own monkey is up and it is the one simulating. */
  get mpIsMyTurn(): boolean {
    const mp = this.mp;
    return (
      !!mp &&
      !mp.over &&
      !mp.awaiting &&
      mp.turn > 0 &&
      mp.authority === mp.myUid &&
      mp.current === mp.mySeat
    );
  }

  /** What the screen should say about the multiplayer game, or null in single player. */
  get mpStatus(): {
    started: boolean;
    myTurn: boolean;
    currentName: string;
    out: boolean;
    over: boolean;
    won: boolean;
    winnerName: string;
  } | null {
    const mp = this.mp;
    if (!mp) return null;
    const winner = mp.over && mp.over.winner >= 0 ? mp.slots[mp.over.winner] : null;
    return {
      started: mp.turn > 0,
      myTurn: this.mpIsMyTurn,
      currentName: mp.slots[mp.current]?.name ?? '',
      out: mp.turn > 0 && this.player.health <= 0,
      over: !!mp.over,
      won: !!mp.over && mp.over.winner === mp.mySeat,
      winnerName: winner?.name ?? '',
    };
  }

  leaveMultiplayer(): void {
    this.mp = null;
    this.mpLastDoc = null;
    this.mpEntries = null;
    this.netEntities = [];
    this.net.reset();
    this.net.seatOf = () => -1;
  }

  /** Build a monkey's vehicle from its seat. Every client gets the same result from the same seat. */
  private buildSeatVehicle(slot: NetSlot): Vehicle {
    const choice = CONST.SELECTABLE_VEHICLES[slot.vehicleIndex];
    const base = choice && !choice.locked ? choice.vehicle : CONST.PLAYER_VEHICLE;
    const vehicle: Vehicle = {
      ...base,
      bullet: {
        ...base.bullet,
        ...(base.bullet.childBullet ? { childBullet: { ...base.bullet.childBullet } } : {}),
      },
    };
    if (vehicle.attack !== undefined) {
      vehicle.bullet.damage = Math.round((vehicle.bullet.damage * vehicle.attack) / 100);
      if (vehicle.bullet.childBullet) {
        vehicle.bullet.childBullet.damage = Math.round(
          (vehicle.bullet.childBullet.damage * vehicle.attack) / 100,
        );
      }
    }
    const loadout = {} as Record<EquipmentSlot, EquipmentItem | null>;
    for (const s of ['headgear', 'torso', 'legs', 'footwear', 'accessory'] as EquipmentSlot[]) {
      const id = slot.equippedIds?.[s];
      loadout[s] =
        (id && this.equipmentService.equipmentItems.find((i) => i.id === id && i.slot === s)) ||
        null;
    }
    this.enemyFactory.applyLoadoutToVehicle(vehicle, loadout, this.equipmentService.equipmentSets);
    vehicle.voicePack = slot.voice;
    return vehicle;
  }

  ensureEquipmentLoaded(): Promise<void> {
    return this.equipmentService.loadEquipmentData();
  }

  /** Host: invent a computer player's seat, so every client builds the same one. */
  buildAiSeat(index: number): Omit<NetSlot, 'spawnX' | 'voice'> {
    const loadout = this.enemyFactory.buildEnemyLoadout(
      this.difficulty,
      this.equipmentService.equipmentItems,
      this.equipmentService.equipmentSets,
    );
    const equippedIds: Record<string, string | null> = {};
    for (const [slot, item] of Object.entries(loadout)) equippedIds[slot] = item?.id ?? null;
    return {
      uid: null,
      name: `CPU ${index + 1}`,
      vehicleIndex: Math.random() < 0.35 ? 1 : 0,
      equippedIds,
    };
  }

  /** Host: pick where each monkey drops in, at least 200px apart where the map allows. */
  pickSpawns(count: number): number[] {
    const spawns: number[] = [];
    for (let i = 0; i < count; i++) {
      let x = 0;
      for (let attempt = 0; attempt < 100; attempt++) {
        x = Math.round(Math.random() * (CONST.TERRAIN_WIDTH - 200) + 100);
        if (spawns.every((other) => Math.abs(other - x) >= 200)) break;
      }
      spawns.push(x);
    }
    return spawns;
  }

  async initMultiplayerGame(opts: {
    gameId: number;
    seed: number;
    slots: NetSlot[];
    myUid: string;
    hostUid: string;
    present: string[];
    transport: MpTransport;
  }): Promise<void> {
    this.leaveMultiplayer();
    this.cleanupGame();
    await this.terrainService.loadTerrainMetadata();
    await this.equipmentService.loadEquipmentData();
    const mySeat = opts.slots.findIndex((s) => s.uid === opts.myUid);
    if (mySeat < 0) throw new Error('This player has no seat in the game');

    // Same seed, same terrain, on every client.
    withSeededRandom(opts.seed, () => this.terrainService.generateTerrain());
    this.impactService.depthTerrain = this.terrainService.depthTerrain;
    this.physicsService.initPhysics();
    this.physicsService.windSpeed = 0;
    this.physicsService.windAngle = 0;
    this.physicsService.clearTrajectoryCache();

    const spawnY =
      CONST.CANVAS_HEIGHT -
      CONST.TERRAIN_BASE_Y_OFFSET -
      CONST.PLAYER_HOVER_HEIGHT -
      CONST.SPAWN_HEIGHT_OFFSET;
    this.player = this.createInitialPlayer();
    this.enemies = [];
    this.netEntities = [];
    opts.slots.forEach((slot, seat) => {
      const vehicle = this.buildSeatVehicle(slot);
      let entity: Player | Enemy;
      if (seat === mySeat) {
        const p = this.player;
        p.vehicle = vehicle;
        p.maxPower = vehicle.power;
        p.health = vehicle.health;
        p.currentShieldHealth = vehicle.shieldHealth ?? 0;
        p.movementFuel = vehicle.fuel;
        entity = p;
      } else {
        const enemy: Enemy = {
          body: null,
          x: slot.spawnX,
          y: spawnY,
          angle: (vehicle.minAimAngle + vehicle.maxAimAngle) / 2,
          health: vehicle.health,
          color: '#FF6B6B',
          active: true,
          facing: 1,
          terrainAngle: 0,
          vehicle,
          turnState: 'turn_start',
          targetPower: 0,
          power: 0,
          delay: 0,
          stuckCounter: 0,
          assessCounter: 0,
          movementFuel: vehicle.fuel,
          currentShieldHealth: vehicle.shieldHealth ?? 0,
          entityState: 'idle',
        };
        this.enemies.push(enemy);
        entity = enemy;
      }
      entity.displayName = slot.name;
      entity.facing = slot.spawnX < CONST.TERRAIN_WIDTH / 2 ? 1 : -1;
      this.createEntity(entity, slot.spawnX, spawnY);
      this.netEntities.push(entity);
    });
    void this.sfxService.loadVoiceAssets([...new Set(opts.slots.map((s) => s.voice))]);

    for (const entity of this.netEntities) entity.delay = Math.round(100 - entity.vehicle.speed);
    this.turnService._turnQueue = [...this.mpQueueEntries()];
    this.turnService.currentTurnIndex = 0;
    this.turnService.turnTime = 0;
    this.turnService.startTurn();

    this.net.logCraters = true;
    this.net.seatOf = (entity) => this.netEntities.indexOf(entity as Player | Enemy);
    this.projectileSeenAt.clear();
    this.mp = {
      gameId: opts.gameId,
      slots: opts.slots,
      myUid: opts.myUid,
      mySeat,
      hostUid: opts.hostUid,
      present: new Set(opts.present),
      transport: opts.transport,
      turn: 0,
      current: 0,
      authority: null,
      awaiting: false,
      over: null,
      startedAt: Date.now(),
      seq: 0,
      ticks: 0,
      lastSent: '',
      lastSentAt: 0,
      lastSeq: 0,
      lastHeardAt: Date.now(),
      from: null,
      to: null,
      toAt: 0,
      early: [],
      prevStates: [],
      takingOver: false,
    };
    this.currentState = GameState.SETUP;
  }

  /** One turn-queue entry per seat, built once per game. */
  private mpQueueEntries(): TurnEntity[] {
    if (!this.mpEntries) {
      let enemyIndex = 0;
      this.mpEntries = this.netEntities.map((entity) => {
        const isMe = entity === this.player;
        const baseDelay = 100 - entity.vehicle.speed;
        return {
          id: isMe ? 'player' : `enemy_${enemyIndex++}`,
          type: isMe ? ('player' as const) : ('enemy' as const),
          entity,
          baseDelay,
          delay: entity.delay,
        };
      });
    }
    return this.mpEntries;
  }

  mpSetPresent(uids: string[]): void {
    if (this.mp) this.mp.present = new Set(uids);
  }

  /**
   * Called once the monkeys have landed. The host publishes the first turn; everyone (the host
   * included) starts playing when that document arrives.
   */
  mpSetupSettled(): void {
    const mp = this.mp;
    if (!mp || mp.turn > 0 || mp.awaiting) return;
    if (currentHost(mp.hostUid, mp.present) !== mp.myUid) return;
    const humans = mp.slots.filter((s) => s.uid).map((s) => s.uid!);
    const everyoneHere = humans.every((uid) => mp.present.has(uid));
    if (!everyoneHere && Date.now() - mp.startedAt < START_WAIT_MS) return;

    // Shuffle the starting order a little, as single player does.
    for (const entity of this.netEntities) {
      const speed = entity.vehicle.speed;
      entity.delay = Math.round(100 - speed + (Math.random() - 0.5) * 2 * 0.05 * speed);
    }
    this.mpSortQueue();
    this.rollWind();
    const first = this.turnService._turnQueue[0];
    this.mpPublishTurn(1, first ? this.netEntities.indexOf(first.entity) : 0);
  }

  /** Drop the dead from the turn queue and order it by delay, keeping ties in their old order. */
  private mpSortQueue(): void {
    const queue = this.turnService._turnQueue;
    const order = new Map(queue.map((te, i) => [te, i]));
    this.turnService._turnQueue = queue
      .filter((te) => te.entity.active && te.entity.health > 0)
      .sort((a, b) => a.entity.delay - b.entity.delay || order.get(a)! - order.get(b)!);
  }

  private mpMarkDead(): void {
    for (const entity of this.netEntities) {
      if (entity.health <= 0 && entity.active) {
        entity.active = false;
        entity.entityState = 'dead';
        this.sfxService.stopWalkLoop(entity);
      }
    }
  }

  /** Decide what this tick is. Returns true when this client should run the real simulation. */
  private mpBeforeTick(): boolean {
    const mp = this.mp!;
    this.net.recording = false;
    // Before the first turn everyone just watches their own monkeys drop in; after the last one
    // only the win/lose timers run.
    if (mp.over || mp.turn === 0) return true;
    if (mp.authority === mp.myUid) {
      this.net.recording = true;
      return true;
    }
    this.mpSpectate();
    return false;
  }

  private mpAfterSimulate(): void {
    const mp = this.mp;
    if (!mp || !this.net.recording) return;
    this.net.recording = false;
    this.mpMarkDead();
    if (this.turnService._turnQueue.some((te) => !te.entity.active)) this.mpSortQueue();

    mp.ticks++;
    if (mp.ticks % FRAME_EVERY_TICKS !== 0) return;
    const frame = this.mpBuildFrame();
    const key = JSON.stringify([frame.s, frame.e, frame.p, frame.m, frame.z, frame.w, frame.ip]);
    const now = Date.now();
    if (!frame.ev && key === mp.lastSent && now - mp.lastSentAt < KEEPALIVE_MS) return;
    mp.lastSent = key;
    mp.lastSentAt = now;
    frame.q = ++mp.seq;
    mp.transport.publishFrame(frame);
  }

  private mpBuildFrame(): NetFrame {
    const mp = this.mp!;
    const e: NetEntity[] = this.netEntities.map((entity) => [
      r1(entity.x),
      r1(entity.y),
      r1(entity.body?.velocity.x ?? 0),
      r3(entity.terrainAngle),
      entity.facing,
      r1(entity.angle),
      r1(entity.power || 0),
      r1(entity.health),
      r1(entity.currentShieldHealth ?? 0),
      r1(entity.movementFuel ?? 0),
      Math.max(0, ENTITY_STATES.indexOf(entity.entityState)),
      entity.active ? 1 : 0,
    ]);

    const toNet = (p: Projectile, main: boolean): NetProjectile => {
      let id = this.projectileIds.get(p);
      if (id === undefined) {
        id = this.nextProjectileId++;
        this.projectileIds.set(p, id);
      }
      const pos = p.body ? p.body.position : p;
      const out: NetProjectile = {
        i: id,
        x: r1(pos.x),
        y: r1(pos.y),
        o: this.netEntities.indexOf(p.owner),
        b: p.bullet.name,
      };
      if (p.bullet.rotatesToVelocity && p.body?.velocity) {
        out.a = r3(Math.atan2(p.body.velocity.y, p.body.velocity.x));
      }
      if (p.spinRate !== undefined) out.s = r3(p.spinRate);
      if (main) out.main = 1;
      return out;
    };
    const p: NetProjectile[] = [];
    if (this.projectileService.projectile) p.push(toNet(this.projectileService.projectile, true));
    for (const child of this.projectileService.childProjectiles) p.push(toNet(child, false));

    const events: NetEvent[] = this.net.drain();
    for (const text of this.damageService.damageTexts) {
      if (this.sentTexts.has(text)) continue;
      this.sentTexts.add(text);
      events.push({ k: 'dmg', x: r1(text.x), y: r1(text.y), n: text.damage, heal: text.isHeal });
    }
    for (const entry of this.damageService.combatLog) {
      if (this.sentLog.has(entry)) continue;
      this.sentLog.add(entry);
      events.push({ k: 'log', l: entry });
    }

    const frame: NetFrame = {
      t: mp.turn,
      q: 0,
      s: this.currentState === GameState.AFTERMATH ? 1 : 0,
      e,
      p,
      m: [...new Set(this.plantedMines)].map((mine) => [
        r1(mine.x),
        r1(mine.y),
        mine.batchId,
        this.netEntities.indexOf(mine.owner),
        mine.bullet.name,
      ]),
      z: this.projectileService.poisonZones.map((zone) => [
        r1(zone.x),
        r1(zone.y),
        zone.radius,
        this.netEntities.indexOf(zone.owner),
      ]),
      w: [this.physicsService.windSpeed, r3(this.physicsService.windAngle)],
      tt: Math.round(this.turnService.turnTime),
    };
    if (this.aftermathImpactPos) {
      frame.ip = [r1(this.aftermathImpactPos.x), r1(this.aftermathImpactPos.y)];
    }
    if (events.length > 0) frame.ev = events;
    return frame;
  }

  // ── Watching someone else's turn ─────────────────────────────────────────────────────────────

  /** A frame arrived from the network. */
  mpOnFrame(frame: NetFrame, from: string): void {
    const mp = this.mp;
    if (!mp || mp.over || from === mp.myUid) return;
    if (frame.t === mp.turn + 1) {
      // The next turn's frames can beat its turn document here; keep them until it lands.
      if (mp.early.length < 90) mp.early.push({ frame, from });
      return;
    }
    if (frame.t !== mp.turn || from !== mp.authority || frame.q <= mp.lastSeq) return;
    mp.lastSeq = frame.q;
    mp.lastHeardAt = Date.now();
    mp.from = mp.to;
    mp.to = frame;
    mp.toAt = performance.now();
    for (const event of frame.ev ?? []) this.mpApplyEvent(event);
  }

  private mpApplyEvent(event: NetEvent): void {
    switch (event.k) {
      case 'sfx':
        this.sfxService.play({ category: event.c });
        break;
      case 'vo': {
        const entity = this.netEntities[event.e];
        if (entity?.vehicle.voicePack) {
          this.sfxService.playVo(entity, entity.vehicle.voicePack, event.ev);
        }
        break;
      }
      case 'boom':
        this.impactService.explosions.push({
          x: event.x,
          y: event.y,
          radius: CONST.EXPLOSION_INITIAL_RADIUS,
          maxRadius: CONST.EXPLOSION_MAX_RADIUS,
          life: CONST.EXPLOSION_LIFETIME_FRAMES,
          shape: event.shape,
          spriteName: event.sprite,
        });
        break;
      case 'crater':
        carveCrater(
          event.c.layer === 1 ? this.terrainService.depthTerrain : this.terrainService.terrain,
          event.c,
        );
        this.net.craters.push(event.c);
        this.physicsService.clearTrajectoryCache();
        break;
      case 'dmg':
        this.damageService.damageTexts.push({
          x: event.x,
          y: event.y,
          damage: event.n,
          life: CONST.DAMAGE_TEXT_LIFETIME,
          isHeal: event.heal,
        });
        break;
      case 'log':
        this.sentLog.add(event.l);
        this.damageService.addToLog(event.l);
        break;
      case 'emote': {
        const entity = this.netEntities[event.e];
        if (entity) {
          this.playEmote(entity, event.name as EmoteName, {
            loop: event.loop,
            loopDelayMs: event.delay,
            zLayer: event.z,
          });
        }
        break;
      }
      case 'pan':
        this.panToPosition = { x: event.x, y: event.y };
        break;
    }
  }

  /** One tick of watching: glide toward the newest frame and keep local effects moving. */
  private mpSpectate(): void {
    const mp = this.mp!;
    if (mp.to) {
      const t = mp.from ? Math.min(1, (performance.now() - mp.toAt) / FRAME_MS) : 1;
      this.mpShowFrame(mp.from, mp.to, t);
    }
    this.projectileService.updateExplosions();
    this.damageService.updateDamageTexts();
    for (const entity of this.netEntities) {
      this.tickEmoteExpiry(entity);
      if (entity.active) this.updateGrumbleEmote(entity);
    }
    this.mpWatchdog();
  }

  private mpShowFrame(from: NetFrame | null, to: NetFrame, t: number): void {
    const mp = this.mp!;
    const now = Date.now();
    to.e.forEach((row, seat) => {
      const entity = this.netEntities[seat];
      if (!entity) return;
      const shown = lerpEntity(from?.e[seat], row, t);
      entity.x = shown[E.x];
      entity.y = shown[E.y];
      if (entity.body) {
        this.Body.setPosition(entity.body, { x: entity.x, y: entity.y });
        // Nothing steps physics while watching; the velocity is only there for the walk animation.
        this.Body.setVelocity(entity.body, { x: row[E.vx], y: 0 });
      }
      entity.terrainAngle = shown[E.terrainAngle];
      entity.facing = row[E.facing];
      entity.angle = shown[E.aim];
      entity.targetAngle = undefined;
      entity.power = shown[E.power];
      entity.health = row[E.health];
      entity.currentShieldHealth = row[E.shield];
      entity.movementFuel = row[E.fuel];
      entity.active = row[E.active] === 1;

      // Animations run on local clocks, so start them when the state changes rather than copying
      // the state every frame (the renderer ends 'shooting' and 'hurting' by itself).
      const state = ENTITY_STATES[row[E.state]] ?? 'idle';
      const changed = mp.prevStates[seat] !== row[E.state];
      mp.prevStates[seat] = row[E.state];
      if (state === 'dead') {
        entity.entityState = 'dead';
      } else if (state === 'charging') {
        entity.entityState = 'charging';
        const maxPower = entity === this.player ? this.player.maxPower : entity.vehicle.power;
        const ratio = Math.min(
          1,
          Math.max(0, (entity.power - CONST.MIN_POWER) / (maxPower - CONST.MIN_POWER)),
        );
        entity.chargeStartTime = now - ratio * CONST.MAX_CHARGE_TIME;
      } else if (changed && state !== 'hurting') {
        entity.entityState = state;
        if (state === 'shooting') entity.shotReleaseStartMs = now;
      }

      if (state === 'moving' && Math.abs(row[E.vx]) > 0.1 && entity.active) {
        this.sfxService.ensureWalkLoop(entity, { category: entity.vehicle?.sfxWalk ?? 'walk' });
      } else {
        this.sfxService.stopWalkLoop(entity);
      }
    });

    const toProjectile = (p: NetProjectile): Projectile => {
      let seenAt = this.projectileSeenAt.get(p.i);
      if (seenAt === undefined) {
        seenAt = now;
        this.projectileSeenAt.set(p.i, seenAt);
      }
      return {
        x: p.x,
        y: p.y,
        owner: this.netEntities[p.o] ?? this.player,
        bullet: bulletByName(p.b),
        rootBulletName: p.b,
        spinRate: p.s,
        spawnTimeMs: seenAt,
        netAngle: p.a,
      };
    };
    const projectiles = lerpProjectiles(from?.p ?? [], to.p, t);
    const main = projectiles.find((p) => p.main);
    this.projectileService.projectile = main ? toProjectile(main) : null;
    this.projectileService.childProjectiles = projectiles.filter((p) => !p.main).map(toProjectile);
    if (to.p.length === 0) this.projectileSeenAt.clear();

    this.projectileService.plantedMines = to.m.map(([x, y, batchId, owner, name]) => ({
      x,
      y,
      batchId,
      health: 1,
      owner: this.netEntities[owner] ?? this.player,
      bullet: bulletByName(name),
      rootBulletName: name,
    }));

    // Poison clouds keep their object while the list is the same length, so their animation
    // doesn't restart every frame.
    const zones = this.projectileService.poisonZones;
    if (zones.length === to.z.length) {
      to.z.forEach(([x, y], i) => {
        zones[i].x = x;
        zones[i].y = y;
      });
    } else {
      this.projectileService.poisonZones = to.z.map(([x, y, radius, owner], i) => ({
        x,
        y,
        vy: 0,
        owner: this.netEntities[owner] ?? this.player,
        radius,
        damage: 0,
        turnsUntilExpiry: 1,
        rootBulletName: '',
        grounded: true,
        spawnMs: zones[i]?.spawnMs ?? now,
      }));
    }

    if (
      this.physicsService.windSpeed !== to.w[0] ||
      Math.abs(this.physicsService.windAngle - to.w[1]) > 0.0005
    ) {
      this.physicsService.windSpeed = to.w[0];
      this.physicsService.windAngle = to.w[1];
      this.physicsService.clearTrajectoryCache();
    }
    this.turnService.turnTime = to.tt;
    this.currentState = to.s === 1 ? GameState.AFTERMATH : GameState.PLAYING;
    this.aftermathImpactPos = to.ip ? { x: to.ip[0], y: to.ip[1] } : null;
  }

  /** If whoever is running the turn goes quiet, someone has to pick it up. */
  private mpWatchdog(): void {
    const mp = this.mp!;
    if (mp.takingOver || mp.awaiting || !mp.authority || !mp.present.has(mp.myUid)) return;
    const others = [...mp.present].filter((uid) => uid !== mp.authority).sort();
    const rank = others.indexOf(mp.myUid);
    const limit =
      (mp.present.has(mp.authority) ? SILENCE_LIMIT_MS : GONE_LIMIT_MS) +
      rank * TAKEOVER_STAGGER_MS;
    if (Date.now() - mp.lastHeardAt < limit) return;

    // Restart the turn from what we last saw, with this client running it. If the monkey whose
    // turn it was has died, the turn passes to the next one.
    mp.takingOver = true;
    this.mpMarkDead();
    this.mpSortQueue();
    const designated = this.netEntities[mp.current];
    const next = this.turnService._turnQueue[0];
    const seat = designated.active || !next ? mp.current : this.netEntities.indexOf(next.entity);
    this.mpPublishTurn(mp.turn + 1, seat, mp.myUid);
  }

  // ── Turn documents ───────────────────────────────────────────────────────────────────────────

  private mpEndTurn(actionCost: number): void {
    const mp = this.mp!;
    if (mp.awaiting || mp.over || mp.turn === 0 || mp.authority !== mp.myUid) return;
    const designated = this.netEntities[mp.current];

    // A shot still in the air when the turn runs out goes off where it is, as in single player.
    if (this.projectile && this.projectile.owner === designated) {
      this.projectileService.destroyTrajectoryProjectile(
        this.terrainService.terrain,
        this.player,
        this.enemies,
        this.physicsService,
        this.terrainService.depthTerrain,
      );
    }
    this.mpMarkDead();

    this.turnService.startTurn();
    if (designated.active) designated.delay += actionCost;
    this.mpSortQueue();

    if (Math.random() < CONST.WIND_CHANGE_CHANCE) {
      this.rollWind();
      this.sfxService.play({ category: 'wind_gust' });
    }
    this.turnService.turnTime = 0;
    this.shooterThisTurn = null;
    for (const entity of this.netEntities) this.sfxService.stopWalkLoop(entity);
    this.isCharging = false;
    this.chargeStartTime = 0;
    if (mp.current === mp.mySeat) this.keys = {};
    this.aftermathActionCost = CONST.ACTION_COST_WEAPON_1;
    if (this.player.entityState === 'charging' || this.player.entityState === 'shooting') {
      this.player.entityState = 'idle';
    }

    const next = this.turnService._turnQueue[0];
    this.mpPublishTurn(mp.turn + 1, next ? this.netEntities.indexOf(next.entity) : mp.current);
  }

  /**
   * Write the next turn. Nothing changes locally until the document comes back through
   * mpOnTurnDoc — if somebody else got there first, theirs is the one everyone adopts.
   */
  private mpPublishTurn(turn: number, current: number, authority?: string): void {
    const mp = this.mp!;
    const host = currentHost(mp.hostUid, mp.present) ?? mp.myUid;
    const alive = this.netEntities.map((e) => e.active && e.health > 0);
    const winner = turn > 1 ? gameOutcome(alive, mp.slots) : null;
    const doc = this.mpBuildTurnDoc(
      turn,
      current,
      authority ?? authorityFor(mp.slots[current], mp.present, host) ?? mp.myUid,
      winner,
    );
    mp.awaiting = true;
    const attempt = () => {
      mp.transport.writeTurn(doc).catch(() => {
        // Offline or refused: try again while this is still the turn we are waiting for.
        setTimeout(() => {
          if (this.mp === mp && mp.awaiting && mp.turn < doc.turn) attempt();
        }, 1000);
      });
    };
    attempt();
  }

  private mpBuildTurnDoc(
    turn: number,
    current: number,
    authority: string,
    winner: number | null,
  ): TurnDoc {
    const mp = this.mp!;
    const seat = (entity: Player | Enemy) => this.netEntities.indexOf(entity);
    // While only watching, the mines and poison clouds on screen are drawings without their
    // stats; the last turn document has the real ones.
    const watching = mp.authority !== mp.myUid ? this.mpLastDoc : null;
    const doc: TurnDoc = {
      g: mp.gameId,
      turn,
      current,
      authority,
      writer: mp.myUid,
      ents: this.netEntities.map((e) => ({
        x: r1(e.x),
        y: r1(e.y),
        hp: r1(Math.max(0, e.health)),
        sh: r1(e.currentShieldHealth ?? 0),
        fuel: r1(e.movementFuel ?? 0),
        f: e.facing,
        aim: r1(e.angle),
        on: e.active && e.health > 0,
        d: e.delay,
      })),
      queue: this.turnService._turnQueue.map((te) => seat(te.entity)),
      wind: [this.physicsService.windSpeed, this.physicsService.windAngle],
      mines: watching
        ? watching.mines
        : this.projectileService.plantedMines.map((mine) => ({
            x: r1(mine.x),
            y: r1(mine.y),
            batchId: mine.batchId,
            health: mine.health,
            o: seat(mine.owner),
            bullet: mine.bullet,
            root: mine.rootBulletName,
            ign: (mine.ignoreUntilClear ?? []).map(seat).filter((s) => s >= 0),
          })),
      zones: watching
        ? watching.zones
        : this.projectileService.poisonZones.map((zone) => ({
            x: r1(zone.x),
            y: r1(zone.y),
            o: seat(zone.owner),
            radius: zone.radius,
            damage: zone.damage,
            turns: zone.turnsUntilExpiry,
            root: zone.rootBulletName,
            grounded: zone.grounded,
          })),
      nextBatchId: watching ? watching.nextBatchId : this.projectileService.nextBatchId,
      craters: this.net.craters,
      log: this.damageService.combatLog,
    };
    if (winner !== null) doc.over = { winner };
    return doc;
  }

  /** The room's turn document changed. This is the only thing that moves the game forward. */
  mpOnTurnDoc(doc: TurnDoc): void {
    const mp = this.mp;
    if (!mp || mp.over || doc.g !== mp.gameId || doc.turn <= mp.turn) return;
    const wasWatching = mp.turn > 0 && mp.authority !== mp.myUid;
    this.mpLastDoc = doc;
    mp.turn = doc.turn;
    mp.current = doc.current;
    mp.authority = doc.authority;
    mp.awaiting = false;
    mp.takingOver = false;
    mp.seq = 0;
    mp.ticks = 0;
    mp.lastSent = '';
    mp.lastSeq = 0;
    mp.lastHeardAt = Date.now();
    mp.from = null;
    mp.to = null;
    mp.prevStates = [];

    doc.ents.forEach((s, seat) => {
      const entity = this.netEntities[seat];
      if (!entity) return;
      // The client that just ran the turn is already exactly here; only the others need moving.
      const moved = Math.abs(entity.x - s.x) > 0.06 || Math.abs(entity.y - s.y) > 0.06;
      entity.health = s.hp;
      entity.currentShieldHealth = s.sh;
      entity.movementFuel = s.fuel;
      entity.facing = s.f;
      entity.angle = s.aim;
      entity.targetAngle = undefined;
      entity.delay = s.d;
      entity.active = s.on;
      if (!s.on) entity.entityState = 'dead';
      else if (entity.entityState !== 'hurting') entity.entityState = 'idle';
      entity.chargeStartTime = 0;
      if (moved || wasWatching) {
        entity.x = s.x;
        entity.y = s.y;
        if (entity.body) {
          this.Body.setPosition(entity.body, { x: s.x, y: s.y });
          this.Body.setVelocity(entity.body, { x: 0, y: 0 });
          this.collisionService.resetEntity(entity);
        }
      }
      this.sfxService.stopWalkLoop(entity);
    });

    const entries = this.mpQueueEntries();
    this.turnService._turnQueue = doc.queue
      .map((seat) => entries[seat])
      .filter((te): te is TurnEntity => !!te);
    this.turnService.turnTime = 0;
    this.turnService.startTurn();

    this.physicsService.windSpeed = doc.wind[0];
    this.physicsService.windAngle = doc.wind[1];

    // Terrain: carving only ever removes, so if we are missing any craters, redo them all.
    if (doc.craters.length !== this.net.craters.length) {
      for (const crater of doc.craters) {
        carveCrater(
          crater.layer === 1 ? this.terrainService.depthTerrain : this.terrainService.terrain,
          crater,
        );
      }
      this.net.craters = [...doc.craters];
    }
    this.physicsService.clearTrajectoryCache();

    this.projectileService.projectile = null;
    this.projectileService.childProjectiles = [];
    this.projectileSeenAt.clear();
    this.pendingDetonationBatches = [];
    this.projectileService.plantedMines = doc.mines.map((m) => ({
      x: m.x,
      y: m.y,
      batchId: m.batchId,
      health: m.health,
      owner: this.netEntities[m.o] ?? this.player,
      bullet: m.bullet,
      rootBulletName: m.root,
      ignoreUntilClear: (m.ign ?? []).map((s) => this.netEntities[s]).filter(Boolean),
    }));
    const oldZones = this.projectileService.poisonZones;
    this.projectileService.poisonZones = doc.zones.map((z, i) => ({
      x: z.x,
      y: z.y,
      vy: 0,
      owner: this.netEntities[z.o] ?? this.player,
      radius: z.radius,
      damage: z.damage,
      turnsUntilExpiry: z.turns,
      rootBulletName: z.root,
      grounded: z.grounded,
      spawnMs: oldZones[i]?.spawnMs ?? Date.now(),
    }));
    this.projectileService.nextBatchId = doc.nextBatchId;

    this.damageService.combatLog = [...doc.log];
    for (const entry of this.damageService.combatLog) this.sentLog.add(entry);
    for (const text of this.damageService.damageTexts) this.sentTexts.add(text);
    this.damageService.flushBatch();

    this.isCharging = false;
    this.chargeStartTime = 0;
    this.shooterThisTurn = null;
    this.aftermathImpactPos = null;
    this.aftermathCallouts = [];
    this.aftermathActionCost = CONST.ACTION_COST_WEAPON_1;
    this.currentState = GameState.PLAYING;

    if (doc.over) {
      mp.over = doc.over;
      this.keys = {};
      const won = doc.over.winner === mp.mySeat;
      if (won) {
        this.currentState = GameState.WIN_DELAY;
        this.winTimer = 1.5;
      } else {
        this.currentState = GameState.GAME_OVER_DELAY;
        this.gameOverTimer = 2.0;
      }
      if (this.player.vehicle.voicePack) {
        this.sfxService.playVo(this.player, this.player.vehicle.voicePack, won ? 'win' : 'lose');
      }
      return;
    }

    const designated = this.netEntities[doc.current];
    if (designated) designated.turnState = 'turn_start';
    if (doc.current === mp.mySeat) this.keys = {};
    this.panToEntity = this.turnService._turnQueue[0] ?? null;

    // Frames for this turn that arrived before the document.
    const early = mp.early;
    mp.early = [];
    for (const { frame, from } of early) this.mpOnFrame(frame, from);
  }

  destroy() {
    this.physicsService.pausePhysics();
  }
}
