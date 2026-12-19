import { fitGameScale, isGameScreen, isLandscapeGameScreen } from '../game-screen';
import {
  Component,
  OnInit,
  OnDestroy,
  AfterViewInit,
  ElementRef,
  ViewChild,
  HostListener,
  ChangeDetectionStrategy,
  computed,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { CommonModule } from '@angular/common';

// Matter.js imports
// @ts-ignore
import * as Matter from 'matter-js';

// Local imports
import { GameState, RenderCommand, Bullet } from './monkeys.types';
import * as CONST from './monkeys.constants';
import { MonkeysGameService } from './monkeys-game.service';
import { MonkeysSpriteService } from './monkeys-sprite.service';
import { MonkeysAudioService } from './monkeys-audio.service';
import { MonkeysSfxService } from './monkeys-sfx.service';
import { ShieldAnimationService } from './shield-animation.service';
import { CameraController } from './camera-controller';
import { environment } from '../../../environments/environment';
import { MonkeysRenderContext } from './monkeys-render-context';
import { MonkeysBackgroundRenderer } from './monkeys-background.renderer';
import { MonkeysEffectsRenderer } from './monkeys-effects.renderer';
import { MonkeysEntityRenderer } from './monkeys-entity.renderer';
import { MonkeysUIRenderer, isPointInsideButton } from './monkeys-ui.renderer';
import { MonkeysDevToolsRenderer } from './monkeys-dev-tools.renderer';
import {
  MAX_SEATS,
  MultiplayerService,
  PlayerProfile,
  RoomDoc,
  normalizeRoomKey,
} from './multiplayer.service';
import { NetSlot, currentHost } from './monkeys-net';

@Component({
  selector: 'app-tmonkeys',
  imports: [RouterLink, CommonModule],
  templateUrl: './monkeys.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './monkeys.component.css',
})
export class MonkeysComponent implements OnInit, OnDestroy, AfterViewInit {
  @ViewChild('gameCanvas', { static: true }) canvas!: ElementRef<HTMLCanvasElement>;
  private ctx!: CanvasRenderingContext2D;
  private renderQueue: RenderCommand[] = [];

  // Camera system
  private cameraController = new CameraController();

  // Setup timer
  private setupStartTime: number = 0;

  // Mouse control for camera
  private isDragging = false;
  private lastMouseX = 0;
  private lastMouseY = 0;

  // Loading flag
  private isLoading = false;
  private loadingContext: 'menu' | 'game' = 'menu';

  // State tracking for audio transitions
  private previousGameState: GameState | null = null;

  // Player movement tracking
  private playerMovementStarted = false;

  // Prediction path toggle
  private showPrediction: boolean = true;

  // Turn message
  private turnMessage: string = '';
  private messageTimer: number = 0;
  private previousTurnId: string = '';
  private previousTurnState: string = '';

  // Game state
  get currentState(): GameState {
    return this.gameService.currentState;
  }

  /** Bullet options for the currently active player vehicle. */
  private get vehicleBulletOptions(): Bullet[] {
    return this.gameService.player?.vehicle?.bulletOptions ?? CONST.PLAYER_BULLETS;
  }

  private canvasScale = 1;
  private readonly tintCache = new Map<string, HTMLCanvasElement>();
  private readonly TERRAIN_TOOL_ENABLED = (environment as any).devMode ?? false;
  private readonly DEV_MODE = (environment as any).devMode ?? false;

  private frozenTime: number | null = null; // set when paused to freeze sprite animations
  private animationFrameId = 0;

  private readonly SLIDER_TRACK_LEFT = CONST.CANVAS_WIDTH / 2 - 220;
  private readonly SLIDER_TRACK_WIDTH = 440;
  private readonly SLIDER_BG_TRACK_Y = 410;
  private readonly SLIDER_SFX_TRACK_Y = 503;
  private draggingSlider: 'bg' | 'sfx' | null = null;
  private powerMarkerRatio: number | null = null;
  private draggingPowerMarker = false;
  private wasCharging = false;

  constructor(
    private gameService: MonkeysGameService,
    private spriteService: MonkeysSpriteService,
    private audioService: MonkeysAudioService,
    private sfxService: MonkeysSfxService,
    private shieldAnimService: ShieldAnimationService,
    private mpService: MultiplayerService,
  ) {}

  // ── Renderer instances (initialized after canvas is ready) ────────────────
  private rc!: MonkeysRenderContext;
  private bg!: MonkeysBackgroundRenderer;
  private effects!: MonkeysEffectsRenderer;
  private entity!: MonkeysEntityRenderer;
  private ui!: MonkeysUIRenderer;
  private devTools!: MonkeysDevToolsRenderer;

  private initRenderers(): void {
    this.rc = {
      ctx: this.ctx,
      renderTime: 0,
      queueDraw: (zIndex: number, fn: () => void) => this.queueDraw(zIndex, fn),
      gameService: this.gameService,
      spriteService: this.spriteService,
      cameraController: this.cameraController,
      shieldAnimService: this.shieldAnimService,
      tintCache: this.tintCache,
    };
    this.bg = new MonkeysBackgroundRenderer(this.rc);
    this.effects = new MonkeysEffectsRenderer(this.rc);
    this.entity = new MonkeysEntityRenderer(this.rc, this.bg);
    this.ui = new MonkeysUIRenderer(this.rc, this.audioService, this.bg);
    this.devTools = new MonkeysDevToolsRenderer(this.rc, this.ui);
  }

  ngOnInit() {
    this.loadingContext = 'menu';
    this.gameService.currentState = GameState.LOADING;
    this.sfxService.setVolume(this.audioService.sfxVolume);
    this.sfxService.setMuted(this.audioService.isMuted);
    Promise.all([
      this.spriteService.loadSprites(),
      this.spriteService
        .loadBackgroundMetadata()
        .then(() =>
          this.spriteService.loadRawSpritesheet(this.spriteService.BACKGROUND_TOOL_SPRITESHEET),
        )
        .catch((err) => console.error('Failed to load background sprites:', err)),
      this.spriteService
        .loadRawSpritesheet(this.spriteService.EQUIPMENT_SPRITESHEET)
        .catch((err) => console.warn('Failed to load equipment sprites:', err)),
      this.audioService
        .loadMenuAudio()
        .catch((err) => console.warn('Failed to load menu audio:', err)),
      // Pre-create the game audio element now so it exists when startGame() is clicked
      this.audioService.loadGameAudio().catch(() => {}),
      this.sfxService.loadBank().catch((err) => console.warn('Failed to load SFX bank:', err)),
    ])
      .then(() => {
        this.gameService.currentState = GameState.MENU;
      })
      .catch((error) => {
        console.error('Failed to load sprites:', error);
        this.gameService.currentState = GameState.MENU;
      });
  }

  private readonly onWindowBlur = () => {
    this.audioService.setFocusMuted(true);
    this.sfxService.setFocusMuted(true);
  };
  private readonly onWindowFocus = () => {
    this.audioService.setFocusMuted(false);
    this.sfxService.setFocusMuted(false);
  };
  private readonly onVisibilityChange = () => {
    this.audioService.setFocusMuted(document.hidden);
    this.sfxService.setFocusMuted(document.hidden);
  };
  private readonly onWindowKeyDown = (event: KeyboardEvent) => this.onKeyDown(event);
  private readonly onWindowKeyUp = (event: KeyboardEvent) => this.onKeyUp(event);
  private readonly onWindowMouseUp = () => {
    this.draggingSlider = null;
    this.draggingPowerMarker = false;
  };
  private readonly onCanvasMouseDownCamera = (event: MouseEvent) => this.onMouseDown(event);
  private readonly onCanvasMouseMoveCamera = (event: MouseEvent) => this.onMouseMove(event);
  private readonly onCanvasMouseUpCamera = () => this.onMouseUp();

  ngAfterViewInit() {
    this.initCanvas();
    this.initRenderers();
    this.canvas.nativeElement.addEventListener('click', (event) => this.onCanvasClick(event));
    this.canvas.nativeElement.addEventListener('mousedown', (event) =>
      this.onCanvasMouseDown(event),
    );
    this.canvas.nativeElement.addEventListener('mousemove', (event) =>
      this.onCanvasMouseMove(event),
    );
    window.addEventListener('mouseup', this.onWindowMouseUp);
    window.addEventListener('keydown', this.onWindowKeyDown);
    window.addEventListener('keyup', this.onWindowKeyUp);
    window.addEventListener('blur', this.onWindowBlur);
    window.addEventListener('focus', this.onWindowFocus);
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    this.canvas.nativeElement.addEventListener('mousedown', this.onCanvasMouseDownCamera);
    this.canvas.nativeElement.addEventListener('mousemove', this.onCanvasMouseMoveCamera);
    this.canvas.nativeElement.addEventListener('mouseup', this.onCanvasMouseUpCamera);
    this.canvas.nativeElement.addEventListener('mouseleave', this.onCanvasMouseUpCamera);
    // Apply initial focus state in case the page loaded without focus or in a background tab
    this.audioService.setFocusMuted(document.hidden || !document.hasFocus());
    this.sfxService.setFocusMuted(document.hidden || !document.hasFocus());
    this.renderLoop();
  }

  ngOnDestroy() {
    cancelAnimationFrame(this.animationFrameId);
    window.removeEventListener('mouseup', this.onWindowMouseUp);
    window.removeEventListener('keydown', this.onWindowKeyDown);
    window.removeEventListener('keyup', this.onWindowKeyUp);
    window.removeEventListener('blur', this.onWindowBlur);
    window.removeEventListener('focus', this.onWindowFocus);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    this.leaveRoom();
    this.gameService.destroy();
    this.audioService.destroy();
  }

  async startGame() {
    this.gameService.setMatterJS(Matter);
    this.canvas.nativeElement.focus();
    this.loadingContext = 'game';
    this.gameService.currentState = GameState.LOADING;
    this.isLoading = true;
    // Start game audio synchronously here, within the user-gesture tick, before any await.
    // This is the only reliable way to satisfy browser autoplay policy across async loads.
    this.audioService.startGameAudioOnGesture();
    try {
      await Promise.all([
        this.gameService.initGame(),
        this.spriteService.loadTerrainSpritesheet(),
        this.spriteService.loadInnerTerrainSpritesheet().catch(() => {}),
      ]);
    } catch (error) {
      console.error('Failed to start game:', error);
      this.loadingContext = 'menu';
      this.gameService.currentState = GameState.MENU;
      this.isLoading = false;
      return;
    }
    this.isLoading = false;
    this.cameraController.reset();
    this.ui.selectedBulletIndex = 0; // reset weapon selection on new game
    this.gameService.selectedWeaponSlotIndex = 0;
    // Set up camera follow for player during setup
    this.cameraController.setFollowTarget(this.gameService.player);
    this.cameraController.enableFollow();
    this.setupStartTime = Date.now();
    this.bg.generateBgTreeInstances();
    this.ui.resetGameOverAnim();
    this.shieldAnimService.reset();
  }

  // ── Multiplayer lobby ──────────────────────────────────────────────────────────────────────────

  /** Which lobby screen is showing: none, the create/join screen, or the room itself. */
  readonly lobbyView = signal<'closed' | 'entry' | 'room'>('closed');
  readonly lobbyKey = signal('');
  readonly lobbyPlayers = signal<Array<{ uid: string; name: string; ready: boolean; me: boolean }>>(
    [],
  );
  readonly lobbyRoom = signal<RoomDoc | null>(null);
  readonly lobbyError = signal('');
  readonly lobbyBusy = signal(false);
  readonly lobbyReady = signal(false);
  readonly joinCode = signal('');
  /** The in-game "leave?" prompt. */
  readonly leavePrompt = signal(false);
  readonly maxSeats = MAX_SEATS;

  private present: string[] = [];
  private startedGameId = -1;
  private mpStartSeen = false;

  get multiplayerAvailable(): boolean {
    return this.mpService.available;
  }

  /** The host is the room's creator while they are in the lobby, otherwise the lowest uid there. */
  readonly lobbyHost = computed(() => {
    const room = this.lobbyRoom();
    if (!room) return null;
    return currentHost(
      room.hostUid,
      this.lobbyPlayers().map((p) => p.uid),
    );
  });
  readonly isLobbyHost = computed(() => this.lobbyHost() === this.mpService.uid);
  readonly lobbySeats = computed(
    () => this.lobbyPlayers().length + (this.lobbyRoom()?.aiCount ?? 0),
  );
  readonly canStart = computed(
    () =>
      this.isLobbyHost() &&
      this.lobbySeats() >= 2 &&
      this.lobbySeats() <= MAX_SEATS &&
      this.lobbyPlayers().every((p) => p.ready || p.me),
  );

  /** Seat numbers for the computer players the host has added, for the lobby list. */
  readonly aiSeats = computed(() =>
    Array.from({ length: this.lobbyRoom()?.aiCount ?? 0 }, (_, i) => i + 1),
  );
  readonly startHint = computed(() =>
    this.lobbySeats() < 2
      ? 'Needs at least two monkeys: wait for a friend or add a computer player.'
      : 'Waiting for everyone to be ready.',
  );

  playerTag(p: { uid: string; me: boolean }): string {
    return p.me ? ' (you)' : '';
  }

  private myProfile(): PlayerProfile {
    const equippedIds: Record<string, string | null> = {};
    for (const [slot, item] of Object.entries(this.gameService.equipped)) {
      equippedIds[slot] = item?.id ?? null;
    }
    return {
      name: (this.gameService.playerName || 'Player').slice(0, 12),
      vehicleIndex: this.gameService.selectedVehicleIndex,
      equippedIds,
    };
  }

  openLobby(): void {
    this.lobbyError.set(
      this.mpService.available ? '' : "Multiplayer isn't set up on this site yet.",
    );
    this.lobbyView.set('entry');
  }

  closeLobby(): void {
    this.leaveRoom();
    this.lobbyView.set('closed');
  }

  private describeError(e: unknown): string {
    const code = (e as { code?: string })?.code ?? '';
    if (code === 'permission-denied') {
      return 'The room server refused the request. The Firestore rules for Monkeys rooms may not be deployed yet.';
    }
    if (code === 'unavailable') return "Can't reach the room server. Check your connection.";
    return 'Something went wrong. Please try again.';
  }

  async createRoom(): Promise<void> {
    if (this.lobbyBusy() || !this.mpService.available) return;
    this.lobbyBusy.set(true);
    this.lobbyError.set('');
    try {
      const key = await this.mpService.createRoom(this.myProfile());
      this.enterRoom(key);
    } catch (e) {
      this.lobbyError.set(this.describeError(e));
    } finally {
      this.lobbyBusy.set(false);
    }
  }

  async joinRoom(): Promise<void> {
    if (this.lobbyBusy() || !this.mpService.available) return;
    const key = normalizeRoomKey(this.joinCode());
    if (key.length !== 6) {
      this.lobbyError.set('Room codes are 6 characters.');
      return;
    }
    this.lobbyBusy.set(true);
    this.lobbyError.set('');
    try {
      const result = await this.mpService.joinRoom(key, this.myProfile());
      if (result === 'ok') this.enterRoom(key);
      else {
        this.lobbyError.set(
          result === 'missing'
            ? `No room with the code ${key}.`
            : result === 'full'
              ? 'That room is full.'
              : 'That room has a game in progress.',
        );
      }
    } catch (e) {
      this.lobbyError.set(this.describeError(e));
    } finally {
      this.lobbyBusy.set(false);
    }
  }

  private enterRoom(key: string): void {
    this.lobbyKey.set(key);
    this.lobbyReady.set(false);
    this.lobbyRoom.set(null);
    this.lobbyPlayers.set([]);
    this.startedGameId = -1;
    this.lobbyView.set('room');
    this.mpService.watchPlayers((players) => {
      this.lobbyPlayers.set(
        Object.entries(players)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([uid, p]) => ({
            uid,
            name: p.name,
            ready: p.ready,
            me: uid === this.mpService.uid,
          })),
      );
    });
    this.mpService.watchRoom(
      (room) => {
        if (!room) {
          this.leaveRoom();
          this.lobbyError.set('The room was closed.');
          this.lobbyView.set('entry');
          return;
        }
        const first = this.lobbyRoom() === null;
        this.lobbyRoom.set(room);
        // Joining remembers the game already played here, so only a new start launches one.
        if (first && room.state !== 'in_game') this.startedGameId = room.gameId;
        if (room.state === 'in_game' && room.gameId !== this.startedGameId) {
          this.startedGameId = room.gameId;
          void this.startMultiplayerGame(room);
        }
      },
      (e) => this.lobbyError.set(this.describeError(e)),
    );
  }

  private leaveRoom(): void {
    this.mpService.leave();
    this.gameService.leaveMultiplayer();
    this.lobbyKey.set('');
    this.lobbyRoom.set(null);
    this.lobbyPlayers.set([]);
    this.lobbyReady.set(false);
    this.leavePrompt.set(false);
    this.present = [];
  }

  leaveToMenu(): void {
    this.leaveRoom();
    this.lobbyView.set('closed');
    this.frozenTime = null;
    this.gameService.currentState = GameState.MENU;
  }

  toggleReady(): void {
    const ready = !this.lobbyReady();
    this.lobbyReady.set(ready);
    this.mpService
      .setReady(ready, this.myProfile())
      .catch((e) => this.lobbyError.set(this.describeError(e)));
  }

  changeAiCount(delta: number): void {
    const room = this.lobbyRoom();
    if (!room || !this.isLobbyHost()) return;
    const max = MAX_SEATS - this.lobbyPlayers().length;
    const next = Math.max(0, Math.min(max, room.aiCount + delta));
    if (next === room.aiCount) return;
    this.mpService.setAiCount(next).catch((e) => this.lobbyError.set(this.describeError(e)));
  }

  /** Host: fix the seats, pick the map, and tell everyone to start. */
  async hostStart(): Promise<void> {
    const room = this.lobbyRoom();
    if (!room || !this.canStart() || this.lobbyBusy()) return;
    this.lobbyBusy.set(true);
    this.lobbyError.set('');
    try {
      // The host's own loadout may have changed since joining; send the current one.
      await this.mpService.setReady(true, this.myProfile());
      const players = await this.mpService.readPlayers();
      const humans = Object.entries(players)
        .sort(([a], [b]) => a.localeCompare(b))
        .slice(0, MAX_SEATS);
      const aiCount = Math.max(0, Math.min(MAX_SEATS - humans.length, room.aiCount));
      await this.gameService.ensureEquipmentLoaded();
      const seats = [
        ...humans.map(([uid, p]) => ({
          uid,
          name: p.name,
          vehicleIndex: p.vehicleIndex,
          equippedIds: p.equippedIds ?? {},
        })),
        ...Array.from({ length: aiCount }, (_, i) => this.gameService.buildAiSeat(i)),
      ];
      const spawns = this.gameService.pickSpawns(seats.length);
      const voices = [...CONST.VOICE_PACK_NAMES];
      for (let i = voices.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [voices[i], voices[j]] = [voices[j], voices[i]];
      }
      const slots: NetSlot[] = seats.map((s, i) => ({
        ...s,
        spawnX: spawns[i],
        voice: voices[i % voices.length],
      }));
      const seed = Math.floor(Math.random() * 0xffffffff);
      await this.mpService.startGame(seed, slots, room.gameId + 1);
    } catch (e) {
      this.lobbyError.set(this.describeError(e));
    } finally {
      this.lobbyBusy.set(false);
    }
  }

  private async startMultiplayerGame(room: RoomDoc): Promise<void> {
    this.lobbyView.set('closed');
    this.leavePrompt.set(false);
    this.gameService.setMatterJS(Matter);
    this.canvas.nativeElement.focus();
    this.loadingContext = 'game';
    this.gameService.currentState = GameState.LOADING;
    this.isLoading = true;
    this.audioService.startGameAudioOnGesture();
    try {
      await this.mpService.connectRealtime(
        (frame, from) => this.gameService.mpOnFrame(frame, from),
        (uids) => {
          this.present = uids;
          this.gameService.mpSetPresent(uids);
        },
      );
      await Promise.all([
        this.gameService.initMultiplayerGame({
          gameId: room.gameId,
          seed: room.seed,
          slots: room.slots,
          myUid: this.mpService.uid,
          hostUid: room.hostUid,
          present: this.present,
          transport: {
            publishFrame: (frame) => this.mpService.publishFrame(frame),
            writeTurn: (turn) => this.mpService.writeTurn(turn),
          },
        }),
        this.spriteService.loadTerrainSpritesheet(),
        this.spriteService.loadInnerTerrainSpritesheet().catch(() => {}),
      ]);
    } catch (error) {
      console.error('Failed to start multiplayer game:', error);
      this.isLoading = false;
      this.loadingContext = 'menu';
      this.gameService.leaveMultiplayer();
      this.gameService.currentState = GameState.MENU;
      this.lobbyError.set('The game could not start.');
      this.lobbyView.set('room');
      return;
    }
    this.gameService.mpSetPresent(this.present);
    this.mpService.watchTurn((turn) => this.gameService.mpOnTurnDoc(turn));
    this.isLoading = false;
    this.mpStartSeen = false;
    this.frozenTime = null;
    this.cameraController.reset();
    this.cameraController.unlock();
    this.ui.selectedBulletIndex = 0;
    this.gameService.selectedWeaponSlotIndex = 0;
    this.cameraController.setFollowTarget(this.gameService.player);
    this.cameraController.enableFollow();
    this.setupStartTime = Date.now();
    this.previousTurnId = '';
    this.bg.generateBgTreeInstances();
    this.ui.resetGameOverAnim();
    this.shieldAnimService.reset();
  }

  /** After a multiplayer game: back to the room, ready for another. */
  backToRoom(): void {
    this.gameService.leaveMultiplayer();
    this.gameService.currentState = GameState.MENU;
    this.lobbyReady.set(false);
    this.lobbyView.set('room');
    this.mpService.setReady(false, this.myProfile()).catch(() => {});
    if (this.isLobbyHost()) this.mpService.reopenLobby().catch(() => {});
  }

  /** The line of text under the turn banner in a multiplayer game. */
  private mpBannerText(): string {
    const status = this.gameService.mpStatus;
    if (!status) return '';
    if (status.over) {
      return status.won
        ? 'You win!'
        : status.winnerName
          ? `${status.winnerName} wins`
          : 'Nobody wins';
    }
    if (!status.started) return 'Waiting for everyone to land...';
    if (status.out) return `You're out. Watching ${status.currentName}.`;
    return status.myTurn ? 'Your turn' : `${status.currentName}'s turn`;
  }

  private drawMpBanner(): void {
    const text = this.mpBannerText();
    if (!text) return;
    const ctx = this.ctx;
    ctx.save();
    ctx.font = 'bold 18px "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const width = ctx.measureText(text).width + 28;
    const x = CONST.CANVAS_WIDTH / 2;
    const y = CONST.CANVAS_HEIGHT - 24;
    ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
    ctx.beginPath();
    ctx.roundRect(x - width / 2, y - 15, width, 30, 15);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.fillText(text, x, y);
    ctx.restore();
  }

  private initCanvas() {
    const canvas = this.canvas.nativeElement;
    this.ctx = canvas.getContext('2d')!;

    // Set canvas size
    canvas.width = CONST.CANVAS_WIDTH;
    canvas.height = CONST.CANVAS_HEIGHT;

    // Scale for different screen sizes
    this.updateCanvasScale();
  }

  private updateCanvasScale() {
    const container = this.canvas.nativeElement.parentElement;
    if (container) {
      // Full-screen on a phone: as big as fits (the touch pad sits beside or under it).
      const maxWidth = isGameScreen()
        ? CONST.CANVAS_WIDTH *
          fitGameScale(CONST.CANVAS_WIDTH, CONST.CANVAS_HEIGHT, 0, isLandscapeGameScreen() ? 240 : 0)
        : Math.min(window.innerWidth - CONST.CANVAS_PADDING, CONST.CANVAS_WIDTH);
      this.canvasScale = maxWidth / CONST.CANVAS_WIDTH;
      this.canvas.nativeElement.style.width = `${maxWidth}px`;
      this.canvas.nativeElement.style.height = `${CONST.CANVAS_HEIGHT * this.canvasScale}px`;
    }
  }

  private render() {
    this.rc.renderTime = this.frozenTime ?? Date.now();
    this.renderFrame();
    // Mute button overlays every screen (terrain dev tools excluded)
    if (
      this.gameService.currentState !== GameState.TERRAIN_TOOL &&
      this.gameService.currentState !== GameState.LAYER_TOOL
    ) {
      this.ui.drawMuteButton();
    }
  }

  private renderFrame() {
    if (this.gameService.currentState === GameState.LOADING) {
      this.ui.drawLoadingScreen(this.loadingContext);
      return;
    }
    if (this.gameService.currentState === GameState.MENU) {
      this.ui.drawMenu(this.TERRAIN_TOOL_ENABLED, this.DEV_MODE);
      return;
    }
    if (this.gameService.currentState === GameState.EQUIPMENT_MENU) {
      this.ui.drawEquipmentMenu();
      return;
    }
    if (this.gameService.currentState === GameState.OPTIONS) {
      this.ui.drawOptions();
      return;
    }
    if (this.gameService.currentState === GameState.TERRAIN_TOOL) {
      this.devTools.drawTerrainTool();
      return;
    }
    if (this.gameService.currentState === GameState.LAYER_TOOL) {
      this.devTools.drawLayerTool();
      return;
    }

    if (this.isLoading) {
      this.ui.drawLoadingScreen(this.loadingContext);
      return;
    }

    this.shieldAnimService.update(
      this.gameService.player,
      this.gameService.enemies,
      this.rc.renderTime,
    );
    this.entity.updateHurtSpriteState();

    // Detect autofire (isCharging went false between frames, e.g. charge held to 100%)
    const nowCharging = this.gameService.isCharging;
    if (this.wasCharging && !nowCharging) {
      this.powerMarkerRatio = this.gameService.lastFiredPowerRatio;
    }
    this.wasCharging = nowCharging;

    // Check if setup is complete: minimum 1s elapsed AND all vehicles have landed
    if (
      this.gameService.currentState === GameState.SETUP &&
      Date.now() - this.setupStartTime >= 1000 &&
      this.gameService.areAllEntitiesSettled() &&
      this.gameService.isMultiplayer
    ) {
      // Multiplayer starts when the host's first turn arrives, not on this client's own clock.
      this.gameService.mpSetupSettled();
    } else if (
      this.gameService.currentState === GameState.SETUP &&
      Date.now() - this.setupStartTime >= 1000 &&
      this.gameService.areAllEntitiesSettled()
    ) {
      this.gameService.currentState = GameState.PLAYING;
      // Disable camera follow when setup is done
      this.cameraController.disableFollow();
      // Normalize initial delays
      this.gameService.startTurn();
      // Force camera pan to the first active turn holder when play begins.
      this.gameService.panToEntity = this.gameService.getCurrentTurnEntity();
    }

    if (this.gameService.mpStatus?.started && !this.mpStartSeen) {
      this.mpStartSeen = true;
      this.cameraController.disableFollow();
    }

    const currentTurn = this.gameService.getCurrentTurnEntity();
    const currentTurnEntity = currentTurn?.entity;

    if (
      this.gameService.currentState === GameState.PLAYING &&
      currentTurnEntity &&
      !this.gameService.projectile &&
      !this.gameService.isCharging
    ) {
      this.cameraController.enableIdleMode();
    } else {
      this.cameraController.disableIdleMode();
    }

    if (this.isDragging) {
      this.cameraController.resetIdleModeActivityTimer();
    }

    if (currentTurn) {
      const stateNow = (currentTurn.entity as any).turnState as string;
      const isStateTransition =
        this.previousTurnId === currentTurn.id && this.previousTurnState !== stateNow;
      const isPlayerTurn = currentTurn.type === 'player';
      const shouldRefocusForAction =
        stateNow === 'moving' || (stateNow === 'charging' && !isPlayerTurn);
      if (isStateTransition && shouldRefocusForAction) {
        this.gameService.panToEntity = currentTurn;
      }
      this.previousTurnState = stateNow;
    }

    // Update camera
    this.cameraController.update(
      this.gameService.player.x,
      this.gameService.player.y,
      this.gameService.player.body ? this.gameService.player.body.velocity.x : 0,
      this.gameService.isCharging,
      this.gameService.projectile,
      this.isDragging,
      this.gameService.keys['ArrowUp'] || this.gameService.keys['ArrowDown'],
      this.gameService.currentState,
      this.gameService.player.body,
      currentTurnEntity,
      this.gameService.aftermathImpactPos,
    );

    // Pan to entity if requested
    if (
      this.gameService.panToEntity &&
      this.gameService.panToEntity.entity &&
      isFinite(this.gameService.panToEntity.entity.x) &&
      isFinite(this.gameService.panToEntity.entity.y) &&
      this.gameService.currentState !== GameState.SETUP &&
      this.gameService.currentState !== GameState.PAUSED
    ) {
      if (!this.isDragging) {
        this.cameraController.panToEntity(this.gameService.panToEntity.entity);
        this.gameService.panToEntity = null;
      }
    } else if (this.gameService.panToEntity) {
      this.gameService.panToEntity = null; // Clear invalid request
    }

    // Pan to world position (e.g. planted mine centroid before detonation)
    if (
      this.gameService.panToPosition &&
      !this.isDragging &&
      this.gameService.currentState !== GameState.SETUP &&
      this.gameService.currentState !== GameState.PAUSED
    ) {
      this.cameraController.panToEntity(this.gameService.panToPosition);
      this.gameService.panToPosition = null;
    }

    // Pan to player when they start moving
    if (
      this.gameService.isPlayerTurn() &&
      !this.playerMovementStarted &&
      this.gameService.player.body &&
      Math.abs(this.gameService.player.body.velocity.x) > 0.1
    ) {
      this.playerMovementStarted = true;
      this.cameraController.panToEntity(this.gameService.player);
    }

    // Update turn message (not during setup phase)
    if (currentTurn && currentTurn.id !== this.previousTurnId) {
      if (this.gameService.currentState !== GameState.SETUP) {
        this.turnMessage = this.gameService.isMultiplayer
          ? currentTurn.type === 'player'
            ? 'Your Turn'
            : `${currentTurn.entity.displayName ?? 'Enemy'}'s Turn`
          : currentTurn.type === 'player'
            ? "Player's Turn"
            : "Enemy's Turn";
        this.messageTimer = 1500;
        this.previousTurnId = currentTurn.id;
        this.previousTurnState = (currentTurn.entity as any).turnState as string;
      }
      this.playerMovementStarted = false;
    }
    if (this.messageTimer > 0) {
      this.messageTimer -= 16;
      if (this.messageTimer <= 0) {
        this.turnMessage = '';
      }
    }

    // Draw sky (entire background)
    this.ctx.fillStyle = CONST.SKY_COLOR; // Sky blue
    this.ctx.fillRect(0, 0, CONST.CANVAS_WIDTH, CONST.CANVAS_HEIGHT);
    this.bg.drawParallaxBackground(this.cameraController.camera.x, this.cameraController.camera.y);

    // Reset render queue — all game-world sprite draws below are deferred until flush
    this.renderQueue = [];

    // Terrain is queued at layers 1–3, behind all entities
    this.bg.drawTerrain();
    // Instance trees queued at layers 5 / 8 — appear over terrain, behind all entities
    this.bg.queueEnvironmentTrees(this.cameraController.camera.x, this.cameraController.camera.y);

    // Draw charge bars (behind tanks)
    if (this.gameService.isPlayerTurn() && this.gameService.player.active) {
      this.entity.drawChargeBar(
        this.gameService.player,
        this.gameService.player.maxPower,
        this.powerMarkerRatio ?? undefined,
      );
    }
    for (const enemy of this.gameService.enemies) {
      if (enemy.active && enemy.entityState === 'charging') {
        this.entity.drawChargeBar(enemy, enemy.vehicle.power);
      }
    }

    // Draw player
    this.entity.drawPlayer(this.showPrediction);

    // Draw enemies
    this.entity.drawEnemies(this.showPrediction);

    // Draw poison zones (over entities)
    this.effects.drawPoisonZones();

    // Draw projectile
    if (this.gameService.projectile) {
      this.effects.drawProjectile();
    }
    this.effects.drawChildProjectiles();
    this.effects.drawPlantedMines();
    this.effects.drawExplosions();

    // Draw damage texts
    this.effects.drawDamageTexts();

    // Flush all queued game-world sprite draws in z-index order
    this.flushRenderQueue();

    // Draw UI (naturally on top of all queued sprites)
    this.ui.drawUI(this.turnMessage, this.messageTimer);
    this.ui.drawTurnQueue();
    this.ui.drawCombatLog();
    this.drawMpBanner();
  }

  /** Captures the current canvas transform and adds a draw command to the render queue. */
  private queueDraw(zIndex: number, draw: () => void): void {
    this.renderQueue.push({ zIndex, transform: this.ctx.getTransform(), draw });
  }

  /** Sorts the render queue by z-index and executes all commands, then clears the queue. */
  private flushRenderQueue(): void {
    this.renderQueue.sort((a, b) => a.zIndex - b.zIndex);
    for (const cmd of this.renderQueue) {
      this.ctx.save();
      this.ctx.setTransform(cmd.transform);
      cmd.draw();
      this.ctx.restore();
    }
    this.renderQueue = [];
  }

  private selectWeapon(index: number): void {
    const options = this.vehicleBulletOptions;
    if (index < 0 || index >= options.length) return;
    this.ui.selectedBulletIndex = index;
    this.gameService.selectedWeaponSlotIndex = index;
    this.gameService.player.vehicle.bullet = { ...options[index] };
    this.gameService.clearTrajectoryCache();
  }

  private renderLoop() {
    const currState = this.gameService.currentState;
    if (this.previousGameState !== currState) {
      this.handleStateTransitionAudio(currState);
      this.previousGameState = currState;
    }

    if (
      currState !== GameState.MENU &&
      currState !== GameState.OPTIONS &&
      currState !== GameState.TERRAIN_TOOL &&
      currState !== GameState.LAYER_TOOL &&
      currState !== GameState.EQUIPMENT_MENU
    ) {
      this.gameService.update();
    }
    this.render();
    this.animationFrameId = requestAnimationFrame(() => this.renderLoop());
  }

  private handleStateTransitionAudio(newState: GameState): void {
    if (newState === GameState.MENU) {
      this.loadingContext = 'menu';
      this.audioService.playMenu();
    }
    // Game audio is started synchronously in startGame() — no state-transition hook needed.
  }

  onKeyDown(event: KeyboardEvent) {
    // While the lobby is open the keyboard belongs to its text box.
    if (this.lobbyView() !== 'closed') return;
    // Prevent default browser behavior for game controls
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(event.key)) {
      event.preventDefault();
    }
    if (
      this.gameService.currentState === GameState.GAME_OVER_DELAY ||
      this.gameService.currentState === GameState.WIN_DELAY
    ) {
      return;
    }
    if (event.key === 'p' || event.key === 'P') {
      this.showPrediction = !this.showPrediction;
      event.preventDefault();
    }
    if (event.key === 'Escape' && this.gameService.isMultiplayer) {
      // A multiplayer game can't be paused; Escape offers to leave instead.
      this.leavePrompt.update((open) => !open);
      event.preventDefault();
      return;
    }
    if (event.key === 'Escape') {
      if (this.gameService.currentState === GameState.TERRAIN_TOOL) {
        this.gameService.currentState = GameState.MENU;
        event.preventDefault();
        return;
      }
      if (this.gameService.currentState === GameState.PLAYING) {
        this.gameService.currentState = GameState.PAUSED;
        this.gameService.pausePhysics();
        this.frozenTime = Date.now();
        this.cameraController.cancelPan();
        this.cameraController.lock();
        this.gameService.panToEntity = null;
      } else if (this.gameService.currentState === GameState.PAUSED) {
        this.gameService.currentState = GameState.PLAYING;
        this.gameService.resumePhysics();
        this.frozenTime = null;
        this.cameraController.unlock();
      }
      event.preventDefault();
    }
    if (event.key === 'r' || event.key === 'R') {
      if (
        this.gameService.currentState === GameState.GAME_OVER ||
        this.gameService.currentState === GameState.WIN
      ) {
        if (this.gameService.isMultiplayer) this.backToRoom();
        else this.gameService.currentState = GameState.MENU;
      }
      event.preventDefault();
    }

    // Name editing in equipment menu
    if (this.ui.isNameEditing && this.gameService.currentState === GameState.EQUIPMENT_MENU) {
      if (event.key === 'Enter' || event.key === 'Escape') {
        this.ui.isNameEditing = false;
      } else if (event.key === 'Backspace') {
        this.gameService.playerName = this.gameService.playerName.slice(0, -1);
      } else if (event.key.length === 1 && this.gameService.playerName.length < 10) {
        const ch = event.key;
        if (/^[a-zA-Z0-9 _-]$/.test(ch)) {
          this.gameService.playerName += ch;
        }
      }
      event.preventDefault();
      return;
    }

    this.gameService.keys[event.key] = true;
  }

  onKeyUp(event: KeyboardEvent) {
    if (this.lobbyView() !== 'closed') return;
    if (
      this.gameService.currentState === GameState.GAME_OVER_DELAY ||
      this.gameService.currentState === GameState.WIN_DELAY
    ) {
      this.gameService.keys[event.key] = false;
      return;
    }

    // Handle spacebar release for shooting
    if (event.key === ' ') {
      if (this.gameService.currentState !== GameState.PAUSED) {
        if (this.gameService.isCharging && !this.gameService.projectile) {
          this.gameService.shoot();
          this.powerMarkerRatio = this.gameService.lastFiredPowerRatio;
        }
        this.gameService.isCharging = false;
      }
    }
    this.gameService.keys[event.key] = false;
  }

  private clampCameraY(y: number): number {
    return this.cameraController.clampCameraY(y);
  }

  private isInteractionBlocked(): boolean {
    const s = this.gameService.currentState;
    return (
      s === GameState.GAME_OVER_DELAY ||
      s === GameState.WIN_DELAY ||
      s === GameState.TERRAIN_TOOL ||
      s === GameState.LOADING ||
      s === GameState.MENU ||
      s === GameState.SETUP
    );
  }

  onMouseMove(event: MouseEvent) {
    if (this.isInteractionBlocked()) {
      this.isDragging = false;
      return;
    }

    // Handle camera dragging
    if (this.isDragging && !this.draggingPowerMarker) {
      const deltaX = (event.clientX - this.lastMouseX) / this.canvasScale;
      const deltaY = (event.clientY - this.lastMouseY) / this.canvasScale;
      this.cameraController.camera.x -= deltaX * 2; // Increased sensitivity
      this.cameraController.camera.y -= deltaY * 2;
      // Clamp horizontal
      this.cameraController.camera.x = Math.max(
        0,
        Math.min(CONST.TERRAIN_WIDTH - CONST.CANVAS_WIDTH, this.cameraController.camera.x),
      );
      // Clamp vertical for manual drag (limited range)
      this.cameraController.camera.y = this.clampCameraY(this.cameraController.camera.y);
      this.lastMouseX = event.clientX;
      this.lastMouseY = event.clientY;
    }

    // Edge scrolling removed - only drag works now
  }

  onMouseDown(event: MouseEvent) {
    if (this.isInteractionBlocked()) {
      return;
    }

    this.cameraController.cancelPan();
    this.cameraController.resetIdleModeActivityTimer();
    this.isDragging = true;
    this.lastMouseX = event.clientX;
    this.lastMouseY = event.clientY;
  }

  onMouseUp() {
    if (this.isInteractionBlocked()) {
      this.isDragging = false;
      return;
    }

    this.isDragging = false;
    this.cameraController.lastActivityTime = Date.now();
  }

  @HostListener('window:resize')
  onResize() {
    this.updateCanvasScale();
  }

  // --- Touch pad (full-screen on phones) -------------------------------------------------------

  readonly movePad = [
    { key: 'ArrowLeft', text: '◀', label: 'Move left' },
    { key: 'ArrowRight', text: '▶', label: 'Move right' },
    { key: 'S', text: 'Skip', label: 'Skip turn' },
    { key: 'Escape', text: 'Pause', label: 'Pause' },
  ];
  readonly aimPad = [
    { key: 'ArrowUp', text: '▲', label: 'Aim up' },
    { key: 'ArrowDown', text: '▼', label: 'Aim down' },
    { key: ' ', text: 'Fire', label: 'Hold to charge, release to fire' },
  ];
  private readonly padHeld = new Set<string>();

  /** A pad button acts like holding its key down: Fire charges while held and shoots on release. */
  padPress(key: string, event: PointerEvent): void {
    event.preventDefault();
    (event.currentTarget as Element | null)?.setPointerCapture?.(event.pointerId);
    if (this.padHeld.has(key)) return;
    this.padHeld.add(key);
    this.onKeyDown(this.padKey(key));
  }

  padRelease(key: string): void {
    if (!this.padHeld.delete(key)) return;
    this.onKeyUp(this.padKey(key));
  }

  private padKey(key: string): KeyboardEvent {
    return { key, preventDefault: () => undefined } as KeyboardEvent;
  }

  private getCanvasCoords(event: MouseEvent): { x: number; y: number } {
    const rect = this.canvas.nativeElement.getBoundingClientRect();
    const cs = getComputedStyle(this.canvas.nativeElement);
    const borderLeft = parseFloat(cs.borderLeftWidth) || 0;
    const borderTop = parseFloat(cs.borderTopWidth) || 0;
    const borderRight = parseFloat(cs.borderRightWidth) || 0;
    const borderBottom = parseFloat(cs.borderBottomWidth) || 0;
    const contentWidth = rect.width - borderLeft - borderRight;
    const contentHeight = rect.height - borderTop - borderBottom;
    return {
      x: (event.clientX - rect.left - borderLeft) * (CONST.CANVAS_WIDTH / contentWidth),
      y: (event.clientY - rect.top - borderTop) * (CONST.CANVAS_HEIGHT / contentHeight),
    };
  }

  private onCanvasClick(event: MouseEvent) {
    // Unblock any autoplay-gated audio on the first user gesture
    this.audioService.unlockAudio();

    const { x, y } = this.getCanvasCoords(event);

    // Mute button is active on every screen except terrain tool, layer tool, and loading
    if (
      this.gameService.currentState !== GameState.TERRAIN_TOOL &&
      this.gameService.currentState !== GameState.LAYER_TOOL &&
      this.gameService.currentState !== GameState.LOADING &&
      !this.isLoading &&
      isPointInsideButton(x, y, this.ui.MUTE_BUTTON)
    ) {
      this.audioService.toggleMute();
      this.sfxService.setMuted(this.audioService.isMuted);
      return;
    }

    if (this.gameService.currentState === GameState.MENU) {
      this.handleMenuClick(x, y);
    } else if (this.gameService.currentState === GameState.EQUIPMENT_MENU) {
      this.ui.handleEquipmentMenuClick(x, y);
    } else if (this.gameService.currentState === GameState.OPTIONS) {
      this.handleOptionsClick(x, y);
    } else if (this.gameService.currentState === GameState.TERRAIN_TOOL) {
      this.devTools.handleTerrainToolClick(x, y);
    } else if (this.gameService.currentState === GameState.LAYER_TOOL) {
      this.devTools.handleLayerToolClick(x, y);
    } else if (
      this.gameService.currentState === GameState.PLAYING ||
      this.gameService.currentState === GameState.PAUSED ||
      this.gameService.currentState === GameState.AFTERMATH
    ) {
      if (isPointInsideButton(x, y, this.ui.combatLogToggleBtn)) {
        this.ui.combatLogMinimized = !this.ui.combatLogMinimized;
        return;
      }
      const bullets = this.vehicleBulletOptions;
      for (let i = 0; i < bullets.length; i++) {
        if (isPointInsideButton(x, y, this.ui.getWeaponBtnRect(i, bullets.length))) {
          this.selectWeapon(i);
          return;
        }
      }
    }
  }

  private handleMenuClick(x: number, y: number) {
    // Check Start Game button
    if (isPointInsideButton(x, y, this.ui.MENU_START_BUTTON)) {
      void this.startGame();
      return;
    }

    if (isPointInsideButton(x, y, this.ui.MENU_MULTIPLAYER_BUTTON)) {
      this.openLobby();
      return;
    }

    // Check Loadout button
    if (isPointInsideButton(x, y, this.ui.MENU_LOADOUT_BUTTON)) {
      this.ui.initLoadoutScreen();
      this.gameService.currentState = GameState.EQUIPMENT_MENU;
      return;
    }

    // Check Options button
    if (isPointInsideButton(x, y, this.ui.MENU_OPTIONS_BUTTON)) {
      this.gameService.currentState = GameState.OPTIONS;
      return;
    }

    if (this.TERRAIN_TOOL_ENABLED && isPointInsideButton(x, y, this.ui.MENU_TERRAIN_TOOL_BUTTON)) {
      void this.devTools.openTerrainTool();
    }

    if (this.DEV_MODE && isPointInsideButton(x, y, this.ui.MENU_TOOLS_BUTTON)) {
      this.devTools.openLayerTool();
    }
  }

  private handleOptionsClick(x: number, y: number) {
    if (isPointInsideButton(x, y, this.ui.OPTIONS_DIFFICULTY_EASY_BUTTON)) {
      this.gameService.difficulty = 'easy';
      this.gameService.saveDifficulty();
      return;
    }
    if (isPointInsideButton(x, y, this.ui.OPTIONS_DIFFICULTY_NORMAL_BUTTON)) {
      this.gameService.difficulty = 'normal';
      this.gameService.saveDifficulty();
      return;
    }
    if (isPointInsideButton(x, y, this.ui.OPTIONS_DIFFICULTY_HARD_BUTTON)) {
      this.gameService.difficulty = 'hard';
      this.gameService.saveDifficulty();
      return;
    }
    if (isPointInsideButton(x, y, this.ui.OPTIONS_BACK_BUTTON)) {
      this.gameService.currentState = GameState.MENU;
    }
  }

  private sliderHitTest(x: number, y: number, trackY: number): boolean {
    const left = this.SLIDER_TRACK_LEFT;
    const right = left + this.SLIDER_TRACK_WIDTH;
    return x >= left - 12 && x <= right + 12 && y >= trackY - 16 && y <= trackY + 16;
  }

  private applySliderX(x: number, which: 'bg' | 'sfx') {
    const v = Math.max(0, Math.min(1, (x - this.SLIDER_TRACK_LEFT) / this.SLIDER_TRACK_WIDTH));
    if (which === 'bg') {
      this.audioService.setBgVolume(v);
    } else {
      this.audioService.setSfxVolume(v);
      this.sfxService.setVolume(v);
    }
    this.audioService.saveOptions();
  }

  private onCanvasMouseDown(event: MouseEvent) {
    const { x, y } = this.getCanvasCoords(event);
    if (this.gameService.currentState === GameState.OPTIONS) {
      if (this.sliderHitTest(x, y, this.SLIDER_BG_TRACK_Y)) {
        this.draggingSlider = 'bg';
        this.applySliderX(x, 'bg');
      } else if (this.sliderHitTest(x, y, this.SLIDER_SFX_TRACK_Y)) {
        this.draggingSlider = 'sfx';
        this.applySliderX(x, 'sfx');
      }
      return;
    }
    if (this.gameService.isPlayerTurn() && this.gameService.player.active) {
      const bar = this.getPlayerChargeBarScreenRect();
      if (
        bar &&
        x >= bar.x - 6 &&
        x <= bar.x + bar.width + 6 &&
        y >= bar.y &&
        y <= bar.y + bar.height
      ) {
        this.powerMarkerRatio = Math.max(0, Math.min(1, 1 - (y - bar.y) / bar.height));
        this.draggingPowerMarker = true;
      }
    }
  }

  private onCanvasMouseMove(event: MouseEvent) {
    const { x, y } = this.getCanvasCoords(event);
    if (this.draggingSlider && this.gameService.currentState === GameState.OPTIONS) {
      this.applySliderX(x, this.draggingSlider);
      return;
    }
    if (this.draggingPowerMarker) {
      const bar = this.getPlayerChargeBarScreenRect();
      if (bar) {
        this.powerMarkerRatio = Math.max(0, Math.min(1, 1 - (y - bar.y) / bar.height));
      }
    }
  }

  private getPlayerChargeBarScreenRect(): {
    x: number;
    y: number;
    width: number;
    height: number;
  } | null {
    const p = this.gameService.player;
    if (!p.active) return null;
    const offsetX = p.facing === 1 ? -CONST.CHARGE_BAR_OFFSET_X : CONST.CHARGE_BAR_OFFSET_X;
    const worldX = p.x + offsetX;
    const worldY = p.y - CONST.CHARGE_BAR_HEIGHT / 2;
    const screen = this.cameraController.worldToScreen(worldX, worldY);
    return {
      x: screen.x,
      y: screen.y,
      width: CONST.CHARGE_BAR_WIDTH,
      height: CONST.CHARGE_BAR_HEIGHT,
    };
  }
}
