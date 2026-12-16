// camera-controller.ts
import * as CONST from './monkeys.constants';
import { GameState } from './monkeys.types';

interface Camera {
  x: number;
  y: number;
  width: number;
  height: number;
}

class CameraController {
  camera: Camera;
  public lastActivityTime = Date.now();
  private previousIsDragging = false;
  private readonly DEFAULT_LERP = 0.02;
  private readonly PROJECTILE_LERP = 0.08;
  private readonly EXPLODED_LERP = 0.05;
  private readonly RECENTER_LERP = 0.1;
  private readonly CATCHUP_LERP = 0.8;
  private readonly CATCHUP_DISTANCE_THRESHOLD = 150;
  private readonly CAMERA_Y_MIN = -500;
  /**
   * Highest the camera goes while following a bullet: the top of the terrain stays on screen
   * (ground near the bottom edge) and high lobs simply leave the top of the screen until they
   * come back down, instead of the camera panning up into empty sky.
   */
  private readonly PROJECTILE_CAMERA_Y_MIN =
    CONST.CANVAS_HEIGHT - CONST.TERRAIN_BASE_Y_OFFSET - CONST.CANVAS_HEIGHT * 0.85;
  private readonly CAMERA_Y_MAX = 100;
  private readonly IDLE_MODE_AUTO_FOCUS_MS = 2000;
  private hasLanded = false;
  private landingCounter = 0;
  private panTargetX: number | null = null;
  private panTargetY: number | null = null;
  private isPanning = false;
  private followTarget: any = null;
  public isFollowing = false;
  private projectileTrackStartMs: number | null = null;
  private lastUpdateMs = 0;
  /** How far ahead of the bullet (in 60 Hz game ticks) the camera leads. */
  private readonly LOOKAHEAD_TICKS = 18;
  /** Look-ahead ramps in over this long so the camera doesn't lurch at the moment of firing. */
  private readonly LOOKAHEAD_RAMP_MS = 400;
  /** The bullet is always kept at least this far inside the screen edges while tracking. */
  private readonly BULLET_MARGIN_X = 160;
  private readonly BULLET_MARGIN_Y = 110;
  private isIdleMode = false;
  private idleModeActivityTime = Date.now();
  private isLocked = false;

  lock() {
    this.isLocked = true;
  }

  unlock() {
    this.isLocked = false;
    // Treat unlock like a drag-release so timers reset and nothing snaps back.
    this.lastActivityTime = Date.now();
    this.idleModeActivityTime = Date.now();
  }

  constructor() {
    const initialPlayerY =
      CONST.CANVAS_HEIGHT -
      CONST.TERRAIN_BASE_Y_OFFSET -
      CONST.PLAYER_HOVER_HEIGHT -
      CONST.SPAWN_HEIGHT_OFFSET;
    const initialCameraY = initialPlayerY - (CONST.CANVAS_HEIGHT * 2) / 3;
    this.camera = {
      x: 0,
      y: initialCameraY,
      width: CONST.CANVAS_WIDTH,
      height: CONST.CANVAS_HEIGHT,
    };
  }

  reset() {
    this.hasLanded = false;
    this.landingCounter = 0;
    this.lastActivityTime = Date.now();
  }

  setFollowTarget(target: any) {
    this.followTarget = target;
  }

  enableFollow() {
    this.isFollowing = true;
  }

  disableFollow() {
    this.isFollowing = false;
  }

  enableIdleMode() {
    if (!this.isIdleMode) {
      this.idleModeActivityTime = Date.now();
    }
    this.isIdleMode = true;
  }

  disableIdleMode() {
    this.isIdleMode = false;
  }

  resetIdleModeActivityTimer() {
    this.idleModeActivityTime = Date.now();
  }

  cancelPan() {
    this.isPanning = false;
    this.panTargetX = null;
    this.panTargetY = null;
  }

  panToEntity(entity: any) {
    if (!entity || !isFinite(entity.x) || !isFinite(entity.y)) return;
    const { targetX, targetY } = this.getCenterTargets(entity.x, entity.y);
    this.panTargetX = targetX;
    this.panTargetY = targetY;
    if (Math.abs(targetX - this.camera.x) > 5 || Math.abs(targetY - this.camera.y) > 5) {
      this.isPanning = true;
    }
  }

  /**
   * Camera position that frames a world point the standard way: centred horizontally, with the
   * point two-thirds of the way down the screen, clamped to the camera's bounds. Used for
   * panning, following, idle focus and explosion framing alike.
   */
  private getCenterTargets(worldX: number, worldY: number): { targetX: number; targetY: number } {
    return {
      targetX: this.clampCameraX(worldX - this.camera.width / 2),
      targetY: this.clampCameraY(worldY - this.camera.height * (2 / 3)),
    };
  }

  private clampCameraX(x: number): number {
    return Math.max(0, Math.min(CONST.TERRAIN_WIDTH - this.camera.width, x));
  }

  /**
   * Clamps camera Y-axis to defined bounds for manual drag and projectile tracking
   * @param y The Y coordinate to clamp
   * @returns The clamped Y coordinate
   */
  clampCameraY(y: number): number {
    return Math.max(this.CAMERA_Y_MIN, Math.min(this.CAMERA_Y_MAX, y));
  }

  /**
   * Camera position while following a shell: centred on a point a short way ahead of it (on its
   * precomputed path, or extrapolated from velocity for physics-driven shells), never above
   * PROJECTILE_CAMERA_Y_MIN so high lobs leave the top of the screen instead.
   */
  private projectileTarget(projectile: any): { targetX: number; targetY: number } {
    const pos = projectile.position ?? { x: projectile.x, y: projectile.y };
    const trackElapsed =
      this.projectileTrackStartMs !== null ? Date.now() - this.projectileTrackStartMs : 0;
    // Lead in 60 Hz ticks, ramped in so the camera doesn't lurch the moment the shot fires.
    const lead = Math.min(1, trackElapsed / this.LOOKAHEAD_RAMP_MS) * this.LOOKAHEAD_TICKS;
    let ahead = pos;
    if (projectile.trajectory?.length && projectile.trajectoryIndex !== undefined) {
      const i = Math.min(
        projectile.trajectoryIndex + Math.round(lead),
        projectile.trajectory.length - 1,
      );
      ahead = projectile.trajectory[i];
    } else if (projectile.body) {
      ahead = {
        x: pos.x + projectile.body.velocity.x * lead,
        y: pos.y + projectile.body.velocity.y * lead,
      };
    }
    return {
      targetX: this.clampCameraX(ahead.x - this.camera.width / 2),
      targetY: Math.max(
        this.PROJECTILE_CAMERA_Y_MIN,
        this.clampCameraY(ahead.y - this.camera.height / 2),
      ),
    };
  }

  update(
    playerX: number,
    playerY: number,
    playerVelocityX: number,
    isCharging: boolean,
    projectile: any | null,
    isDragging: boolean,
    isAdjustingAngle: boolean,
    currentState: GameState,
    playerBody: any,
    currentTurnEntity: any,
    aftermathImpactPos: { x: number; y: number } | null,
  ) {
    // When locked only drag is allowed (drag is handled directly in the component).
    if (this.isLocked) return;

    if (!isDragging && this.previousIsDragging) {
      this.lastActivityTime = Date.now();
      this.idleModeActivityTime = Date.now();
    }
    this.previousIsDragging = isDragging;

    if (isDragging) {
      this.idleModeActivityTime = Date.now();
      // Manual camera drag should always override existing pan targets.
      this.cancelPan();
    }

    let targetX = this.camera.x;
    let targetY = this.camera.y;
    let isFollowingFall = false;

    // Follow target if enabled (high priority, but allow manual override)
    if (this.isFollowing && this.followTarget && !isDragging && !projectile && !this.isPanning) {
      const targets = this.getCenterTargets(this.followTarget.x, this.followTarget.y);
      targetX = targets.targetX;
      targetY = targets.targetY;
    }

    // Update activity time
    if (Math.abs(playerVelocityX) > 0.1 || isCharging || isAdjustingAngle || isDragging) {
      this.lastActivityTime = Date.now();
    }

    // Follow player when falling at game start
    if (
      !this.hasLanded &&
      (currentState === GameState.SETUP ||
        currentState === GameState.PLAYING ||
        currentState === GameState.AFTERMATH) &&
      !isDragging &&
      !projectile
    ) {
      const targets = this.getCenterTargets(playerX, playerY);
      targetX = targets.targetX;
      targetY = targets.targetY;
      isFollowingFall = true;
      if (playerBody && playerBody.velocity.y <= 0.1) {
        this.landingCounter++;
        if (this.landingCounter > 10) {
          this.hasLanded = true;
        }
      } else {
        this.landingCounter = 0;
      }
    }

    // Shell / explosion tracking takes priority over panning, but doesn't cancel a pending pan —
    // it just suppresses it until tracking ends so the camera returns to the turn entity.
    const hasActiveTracking = !!(projectile || aftermathImpactPos);

    // Track when projectile tracking starts so we can ramp the look-ahead smoothly
    if (projectile && this.projectileTrackStartMs === null) {
      this.projectileTrackStartMs = Date.now();
    } else if (!projectile) {
      this.projectileTrackStartMs = null;
    }

    const trackTarget = projectile
      ? this.projectileTarget(projectile)
      : aftermathImpactPos
        ? this.getCenterTargets(aftermathImpactPos.x, aftermathImpactPos.y)
        : null;
    if (trackTarget) {
      targetX = trackTarget.targetX;
      targetY = trackTarget.targetY;
    }

    // Pan to entity if panning and no active projectile/explosion tracking
    if (
      this.isPanning &&
      !hasActiveTracking &&
      this.panTargetX !== null &&
      this.panTargetY !== null &&
      isFinite(this.panTargetX) &&
      isFinite(this.panTargetY)
    ) {
      targetX = this.panTargetX;
      targetY = this.panTargetY;
      // Check if close enough
      if (
        Math.abs(this.camera.x - this.panTargetX) < 5 &&
        Math.abs(this.camera.y - this.panTargetY) < 5
      ) {
        this.isPanning = false;
        this.panTargetX = null;
        this.panTargetY = null;
      }
    }

    let shouldAutoFocusInIdleMode = false;
    if (
      this.isIdleMode &&
      !isDragging &&
      !this.isPanning &&
      !projectile &&
      !aftermathImpactPos &&
      Date.now() - this.idleModeActivityTime >= this.IDLE_MODE_AUTO_FOCUS_MS
    ) {
      const focusEntityX = currentTurnEntity?.x ?? playerX;
      const focusEntityY = currentTurnEntity?.y ?? playerY;
      const focusTargets = this.getCenterTargets(focusEntityX, focusEntityY);
      targetX = focusTargets.targetX;
      targetY = focusTargets.targetY;
      shouldAutoFocusInIdleMode = true;
    }

    // Determine if we're currently recentering
    const isRecentering = shouldAutoFocusInIdleMode;

    // Smooth camera movement with variable lerp
    let lerpFactor = this.DEFAULT_LERP; // Default smooth lerp
    if (projectile) {
      lerpFactor = this.PROJECTILE_LERP; // Smooth lerp for projectile tracking
    } else if (aftermathImpactPos) {
      lerpFactor = this.EXPLODED_LERP; // Slower lerp for aftermath impact tracking
    } else if (this.isPanning) {
      lerpFactor = this.RECENTER_LERP; // Smooth lerp for panning
    } else if (isRecentering) {
      lerpFactor = this.RECENTER_LERP; // Smooth lerp for recentering
    } else if (isFollowingFall) {
      lerpFactor = 0.2; // Smooth follow for fall
    } else if (
      Math.abs(targetX - this.camera.x) > this.CATCHUP_DISTANCE_THRESHOLD ||
      Math.abs(targetY - this.camera.y) > this.CATCHUP_DISTANCE_THRESHOLD
    ) {
      lerpFactor = this.CATCHUP_LERP; // Faster lerp when catching up otherwise
    }
    if (!isFinite(targetX)) targetX = this.camera.x;
    if (!isFinite(targetY)) targetY = this.camera.y;
    // Lerp factors are tuned per 60 Hz frame; scale them by real elapsed time so the camera
    // moves at the same speed on 60, 120 and 144 Hz displays.
    const nowMs = performance.now();
    const frames = this.lastUpdateMs ? Math.min(4, (nowMs - this.lastUpdateMs) / (1000 / 60)) : 1;
    this.lastUpdateMs = nowMs;
    const k = lerpFactor >= 1 ? 1 : 1 - Math.pow(1 - lerpFactor, frames);
    this.camera.x += (targetX - this.camera.x) * k;
    this.camera.y += (targetY - this.camera.y) * k;

    // Keep a tracked bullet inside a margin — smoothing alone lags behind fast shells. The
    // vertical cap below still wins, so high lobs leave the top of the screen.
    if (projectile) {
      const bx = projectile.position?.x ?? projectile.x;
      const by = projectile.position?.y ?? projectile.y;
      if (isFinite(bx) && isFinite(by)) {
        const mx = this.BULLET_MARGIN_X;
        const my = this.BULLET_MARGIN_Y;
        this.camera.x = Math.min(Math.max(this.camera.x, bx - (this.camera.width - mx)), bx - mx);
        this.camera.y = Math.min(Math.max(this.camera.y, by - (this.camera.height - my)), by - my);
      }
    }

    // Clamp to world bounds (standardized clamping for consistent behavior)
    this.camera.x = this.clampCameraX(this.camera.x);
    this.camera.y = this.clampCameraY(this.camera.y);
    if (projectile) this.camera.y = Math.max(this.PROJECTILE_CAMERA_Y_MIN, this.camera.y);
  }

  worldToScreen(worldX: number, worldY: number): { x: number; y: number } {
    return { x: worldX - this.camera.x, y: worldY - this.camera.y };
  }
}

export { CameraController };
