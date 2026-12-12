import { fitGameScale, isGameScreen } from '../game-screen';
import {
  Component,
  OnInit,
  OnDestroy,
  ElementRef,
  ViewChild,
  HostListener,
  ChangeDetectorRef,
  ChangeDetectionStrategy,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import {
  NumberCrunchService,
  ActionEvent,
  LevelRecording,
  LeaderboardEntry,
} from '../../services/number-crunch.service';

interface GameCell {
  value: number;
  selected: boolean;
  x: number;
  y: number;
  type: 'normal' | 'assist';
  assistEffect?: 'heal' | 'damage';
}

enum GameState {
  LOADING = 'loading',
  MENU = 'menu',
  PLAYING = 'playing',
  OPTIONS = 'options',
  GAME_OVER = 'game_over',
  CHOOSE_UPGRADE = 'choose_upgrade',
  LEADERBOARD = 'leaderboard',
  LEADERBOARD_NAME_INPUT = 'leaderboard_name_input',
  GAUNTLET_WIN = 'gauntlet_win',
}

interface GameSettings {
  bgmVolume: number; // 0.0 to 1.0
  sfxVolume: number; // 0.0 to 1.0
  difficulty: 'easy' | 'normal' | 'hard';
  muted: boolean;
}

interface DamageText {
  x: number;
  y: number;
  value: number;
  lifetime: number;
  maxLifetime: number;
  type: 'enemy' | 'player';
  isHealing: boolean;
}

interface ConfettiParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  color: string;
  size: number;
  opacity: number;
  rotation: number;
  rotationSpeed: number;
  swayOffset: number;
  swaySpeed: number;
  windForce: number;
  lastDirectionChange: number;
  directionChangeTimer: number;
}

@Component({
  selector: 'app-number-crunch',
  imports: [RouterLink, CommonModule, FormsModule],
  templateUrl: './number-crunch.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './number-crunch.css',
})
export class NumberCrunch implements OnInit, OnDestroy {
  @ViewChild('gameCanvas', { static: true }) canvas!: ElementRef<HTMLCanvasElement>;
  @ViewChild('mobileInput') mobileInput!: ElementRef<HTMLInputElement>;
  private ctx!: CanvasRenderingContext2D;

  // Game state
  currentState: GameState = GameState.MENU;
  settings: GameSettings = {
    bgmVolume: 0.25,
    sfxVolume: 0.35,
    difficulty: 'normal',
    muted: false,
  };

  // Game constants
  private readonly GRID_SIZE = 10;
  private readonly CELL_SIZE = 40;
  private readonly CANVAS_SIZE = this.GRID_SIZE * this.CELL_SIZE;
  private readonly CANVAS_UI_HEIGHT = 100;

  // Character positions
  private readonly PLAYER_X = 75;
  private readonly PLAYER_Y = this.CANVAS_SIZE + 50;
  private readonly ENEMY_X = this.CANVAS_SIZE - 75;
  private readonly ENEMY_Y = this.CANVAS_SIZE + 50;

  // Health constants
  private readonly MAX_HEALTH = 120;
  private readonly ENEMY_MAX_HEALTH = 450;
  private readonly EASY_HEALTH = 150;
  private readonly HARD_HEALTH = 100;

  // Damage constants - base damage per tile by difficulty
  private readonly EASY_DAMAGE_BASE = 8;
  private readonly NORMAL_DAMAGE_BASE = 10;
  private readonly HARD_DAMAGE_BASE = 12;

  // Combat constants
  private readonly ENEMY_ATTACK_DAMAGE = 8;
  private readonly ENEMY_ATTACK_INTERVAL = 8000; // milliseconds

  // Upgrade constants - flat bonuses per upgrade
  private readonly HEALTH_UPGRADE_BONUS = 5; // +5 HP per health upgrade
  private readonly DAMAGE_UPGRADE_BONUS = 0.5; // +0.5 damage per tile per damage upgrade

  // Scramble constants
  private readonly SCRAMBLES_PER_LEVEL = 3;
  private readonly SCRAMBLE_ANIMATION_DURATION = 2000; // milliseconds

  // Scoring constants
  // (removed POINTS_PER_TILE as score now uses damage per tile)

  // Target number constants
  private readonly TARGET_BASE = 9;
  private readonly TARGET_RANDOM_MIN = 0;
  private readonly TARGET_RANDOM_MAX = 1;

  // Grid generation constants
  private readonly CELL_VALUE_MIN = 1;
  private readonly CELL_VALUE_MAX = 9;

  // Audio constants
  private readonly DEFAULT_BGM_VOLUME = 0.25;
  private readonly DEFAULT_SFX_VOLUME = 0.35;
  private readonly VOLUME_INCREMENT = 0.05;

  // Animation constants
  private readonly ANIMATION_FRAME_TIME_MS = 150;
  private readonly ENEMY_ANIMATION_FRAME_TIME_MS = 150;
  private readonly ATTACK_FRAME_TIME_MS = 100;
  private readonly ENEMY_ATTACK_FRAME_TIME_MS = 100;
  private readonly RUNNING_FRAME_TIME_MS = 120;

  // Sprite constants
  private readonly SPRITE_FRAME_WIDTH_PX = 192;
  private readonly SPRITE_FRAME_HEIGHT_PX = 192;
  private readonly CHARACTER_SCALE = 0.5;

  // UI constants
  private readonly CHARACTER_SIZE_PX = 30;
  private readonly HEALTH_BAR_WIDTH_PX = 40;
  private readonly TITLE_FONT_SIZE_PX = 32;
  private readonly SUBTITLE_FONT_SIZE_PX = 18;
  private readonly UI_TEXT_FONT_SIZE_PX = 14;
  private readonly TARGET_FONT_SIZE_PX = 18;
  private readonly DAMAGE_TEXT_FONT_SIZE_PX = 16;

  // Color constants
  private readonly PRIMARY_COLOR = '#1976d2';
  private readonly SECONDARY_COLOR = '#424242';
  private readonly GRID_BACKGROUND_COLOR = '#f8f9fa';
  private readonly BACKGROUND_COLOR = '#e3f2fd';
  private readonly LOW_HEALTH_BACKGROUND_COLOR = '#fce4ec';
  private readonly PLAYER_HEALTH_COLOR = '#4CAF50';
  private readonly ENEMY_HEALTH_COLOR = '#f44336';
  private readonly DAMAGE_TEXT_ENEMY_COLOR = '#ff4444';
  private readonly DAMAGE_TEXT_PLAYER_COLOR = '#4444ff';
  private readonly DAMAGE_TEXT_SHADOW_COLOR = '#000000';

  // Button colors
  private readonly BUTTON_DEFAULT_COLOR = '#FF9800';
  private readonly BUTTON_HOVER_COLOR = '#F57C00';
  private readonly BUTTON_DISABLED_COLOR = '#757575';
  private readonly BUTTON_DISABLED_HOVER_COLOR = '#616161';

  // Timing constants
  private readonly ENEMY_ATTACK_INTERVAL_MS = 8000;
  private readonly SCRAMBLE_ANIMATION_DURATION_MS = 2000;
  private readonly PLACEHOLDER_TIME_SECONDS = 60; // Not currently used

  // Font families
  private readonly PRIMARY_FONT = 'Cinzel, serif';
  private readonly UI_FONT = `bold 14px ${this.PRIMARY_FONT}`;
  private readonly TITLE_FONT = `bold 32px ${this.PRIMARY_FONT}`;
  private readonly SUBTITLE_FONT = `18px ${this.PRIMARY_FONT}`;
  private readonly TARGET_FONT = `18px ${this.PRIMARY_FONT}`;
  private readonly DAMAGE_FONT = `bold 16px ${this.PRIMARY_FONT}`;

  // Game state
  grid: GameCell[][] = [];
  currentGridSeed = 0; // Seed used to generate the current grid
  currentScrambleSeedIndex = 0; // Index for the next scramble seed to use
  targetNumber = 10;
  score = 0;
  lastHealthBonus = 0; // Track the last health bonus awarded
  lastScrambleBonus = 0; // Track the last scramble bonus awarded
  level = 1;
  playerHealth = this.MAX_HEALTH;
  enemyHealth = this.ENEMY_MAX_HEALTH; // Set to enemy max health
  timeLeft = 60; // seconds (placeholder, not used)
  nextTarget = 0; // Fixed next target for upgrade screen
  canvasScale = 1; // Current canvas scale factor for click coordinate adjustment

  // Combat timers
  private enemyAttackTimer = 0;
  private playerAttackTimer = 0;

  // Upgrade system
  damageMultiplier = 1.0;
  healthMultiplier = 1.0;
  damageUpgradeCount = 0; // Track damage upgrades for diminishing returns
  healthUpgradeCount = 0; // Track health upgrades for diminishing returns
  assistUpgradeCount = 0; // Track assist tile upgrades

  // Upgrade bonuses (flat values)
  healthBonus = 0; // Flat HP bonus from upgrades
  damageBonus = 0; // Flat damage bonus from upgrades
  assistBonus = 0; // Number of additional assist tiles from upgrades

  // Difficulty-based damage and enemy health
  damageBase = this.NORMAL_DAMAGE_BASE; // Base damage per tile, varies by difficulty
  enemyMaxHealth = this.ENEMY_MAX_HEALTH; // Enemy max health, varies by difficulty
  originalEnemyMaxHealth = this.ENEMY_MAX_HEALTH; // Original enemy health for damage scaling

  // Selection state
  isSelecting = false;
  selectionStart = { x: 0, y: 0 };
  selectionEnd = { x: 0, y: 0 };
  selectedSum = 0;

  // Animation state
  lastTime = 0;

  // Damage text display
  damageTexts: DamageText[] = [];

  // Confetti particles for Gauntlet win screen
  confettiParticles: ConfettiParticle[] = [];

  // Replay recording state
  private isRecording = false;
  private currentRecording: LevelRecording | null = null;
  private sessionId = '';
  private leaderboardSessionId = ''; // Session ID for leaderboard replay updates
  private sessionPlayerName = ''; // Player name for the current game session

  // Replay playback state
  private replayToPlay: LevelRecording | null = null;
  private isGauntletMode = false;
  private gauntletWins = 0; // Number of wins in current Gauntlet session
  private replayPlaybackStartTime = 0;
  private currentReplayActionIndex = 0;
  private isEnemyHealing = false;
  private isReplayComplete = false;
  private nextEnemyAttackTime = 0;
  private averageDPS = 0;
  private currentReplayAttackSprite = 1; // Alternates between 1 and 2 for replay sounds

  // Player sprite animation
  private playerSprite = new Image();
  private animationFrame = 0;
  private animationTimer = 0;
  private readonly ANIMATION_FRAME_TIME = this.ANIMATION_FRAME_TIME_MS; // ms per frame (adjust for desired speed)
  private readonly SPRITE_FRAME_WIDTH = this.SPRITE_FRAME_WIDTH_PX; // 192px total width / 8 frames
  private readonly SPRITE_FRAME_HEIGHT = this.SPRITE_FRAME_HEIGHT_PX; // Full height of sprite sheet

  // Monk sprite animation
  private monkSprite = new Image();
  private isMonkAnimationActive = false;
  private monkAnimationFrame = 0;
  private monkAnimationTimer = 0;
  private monkAnimationOpacity = 0;
  private readonly MONK_FRAME_TIME = 150; // ms per frame
  private readonly MONK_TOTAL_FRAMES = 10;
  private readonly MONK_FADE_TIME = 150; // ms for fade in/out

  // Heal effect sprite animation (synchronized with monk)
  private healEffectSprite = new Image();
  private isHealEffectActive = false;
  private healEffectFrame = 0;
  private readonly HEAL_EFFECT_FRAME_TIME = 150; // ms per frame
  private readonly HEAL_EFFECT_TOTAL_FRAMES = 10;

  // Archer shoot sprite animation (for assist damage)
  private archerShootSprite = new Image();
  private isArcherShootActive = false;
  private archerShootFrame = 0;
  private archerShootTimer = 0;
  private archerShootOpacity = 0;
  private isPlayerArcher = false; // True if archer is triggered by player, false if by replay
  private readonly ARCHER_SHOOT_FRAME_TIME = 150; // ms per frame
  private readonly ARCHER_SHOOT_TOTAL_FRAMES = 8;
  private readonly ARCHER_SHOOT_FADE_TIME = 150; // ms for fade in/out

  // Arrow sprite animation (hits enemy after archer shoot)
  private arrowSprite = new Image();
  private isArrowActive = false;
  private arrowTimer = 0;
  private arrowOpacity = 0;
  private isPlayerArrow = false; // True if arrow is triggered by player, false if by replay
  private arrowX = 0;
  private arrowY = 0;
  private arrowStartX = 0;
  private arrowStartY = 0;
  private arrowTargetX = 0;
  private arrowTargetY = 0;
  private readonly ARROW_FADE_IN_TIME = 100; // ms to fade in at hit
  private readonly ARROW_STAY_TIME = 200; // ms to stay visible
  private readonly ARROW_FADE_OUT_TIME = 200; // ms to fade out

  private readonly SPRITE_SCALE = this.CHARACTER_SCALE; // Scale down to fit character size

  // Enemy sprite animation
  private enemySprite = new Image();
  private enemyAnimationFrame = 0;
  private enemyAnimationTimer = 0;
  private readonly ENEMY_ANIMATION_FRAME_TIME = this.ENEMY_ANIMATION_FRAME_TIME_MS; // ms per frame (same speed as player)
  private readonly ENEMY_TOTAL_FRAMES = 7; // 7 frames for enemy idle animation

  // Enemy attack animation
  private enemyAttackSprite = new Image();
  private isEnemyAttacking = false;
  private enemyAttackAnimationFrame = 0;
  private enemyAttackAnimationTimer = 0;
  private readonly ENEMY_ATTACK_FRAME_TIME = this.ENEMY_ATTACK_FRAME_TIME_MS; // ms per frame (faster for attack)
  private readonly ENEMY_ATTACK_TOTAL_FRAMES = 4; // 4 frames for enemy attack animation (same as player)

  // Ribbon banner sprites for UI
  private ribbonYellow = new Image();
  private ribbonBlue = new Image();
  private ribbonBlack = new Image();
  private ribbonRed = new Image();
  private ribbonPurple = new Image();

  // Attack animation sprites
  private attackSprite1 = new Image();
  private attackSprite2 = new Image();
  private isAttacking = false;
  private attackAnimationFrame = 0;
  private attackAnimationTimer = 0;
  private currentAttackSprite = 1; // 1 or 2
  private nextAttackSprite = 1; // Alternates between 1 and 2
  private currentEnemyAttackSprite = 1; // 1 or 2 for enemy attacks
  private readonly ATTACK_FRAME_TIME = this.ATTACK_FRAME_TIME_MS; // ms per frame (faster for attack)
  private readonly ATTACK_TOTAL_FRAMES = 4; // 4 frames per attack animation

  // Running animation sprite (for upgrade screen)
  private runningSprite = new Image();
  private runningAnimationFrame = 0;
  private runningAnimationTimer = 0;
  private readonly RUNNING_FRAME_TIME = this.RUNNING_FRAME_TIME_MS; // ms per frame (slightly faster than idle)
  private readonly RUNNING_TOTAL_FRAMES = 6; // 6 frames for running animation

  // Leaderboard avatar sprites
  private avatarSprites: HTMLImageElement[] = [new Image(), new Image(), new Image(), new Image()];

  // Sound effects
  private playerAttackSound1 = new Audio();
  private playerAttackSound2 = new Audio();
  private enemyAttackSound = new Audio();
  private scrambleSound = new Audio();
  private playerDeathSound1 = new Audio(); // Grunt Ng 1
  private playerDeathSound2 = new Audio(); // Grunt Oh 3
  private playerDeathSound3 = new Audio(); // Grunt Oof 1
  private playerDeathSound4 = new Audio(); // Grunt Uoe 3
  private enemyDeathSound = new Audio(); // Grunt Ehh 1
  private upgradeSound = new Audio(); // harpsichord_positive_long
  private buttonSound = new Audio(); // Wood Block1
  private healSound = new Audio(); // 02_Heal_02
  private elasticTwangSound = new Audio(); // elastic_twang
  private bowImpactSound = new Audio(); // Bow Impact Hit 1
  private bgmAudio = new Audio();
  private fanfareSound = new Audio(); // FANFARE 8

  // Asset loading system
  private assetsToLoad: { [key: string]: boolean } = {};
  private loadedAssets: { [key: string]: boolean } = {};
  private loadingProgress = 0;
  private bgmStarted = false;
  private previousState: GameState = GameState.LOADING;
  private bgmFadeInProgress = false;
  private bgmFadeOutProgress = false;
  private windowHasFocus = true;

  // Scramble system
  scramblesRemaining = 3;
  isScrambling = false;
  scrambleTimer = 0;
  scrambleAnimation: {
    oldPos: { x: number; y: number };
    newPos: { x: number; y: number };
    value: number;
    type: string;
    assistEffect?: 'heal' | 'damage';
  }[] = [];

  // Slider dragging state
  private isDraggingBGM = false;
  private isDraggingSFX = false;

  // Leaderboard data
  private leaderboardEntries: LeaderboardEntry[] = [];
  private isLoadingLeaderboard = false;
  private isLeaderboardAvailable = true;

  // Leaderboard name input
  leaderboardNameInput = '';
  private isLeaderboardInputFocused = false;
  private pendingLeaderboardScore = 0;

  // Button positions and sizes (shared between drawing and click detection)
  private readonly MENU_PLAY_BUTTON = { x: this.CANVAS_SIZE / 2, y: 180, width: 200, height: 50 };
  private readonly MENU_GAUNTLET_BUTTON = {
    x: this.CANVAS_SIZE / 2,
    y: 230,
    width: 200,
    height: 50,
  };
  private readonly MENU_OPTIONS_BUTTON = {
    x: this.CANVAS_SIZE / 2,
    y: 280,
    width: 200,
    height: 50,
  };
  private readonly MENU_LEADERBOARD_BUTTON = {
    x: this.CANVAS_SIZE / 2,
    y: 330,
    width: 200,
    height: 50,
  };
  private readonly PLAYING_SCRAMBLE_BUTTON = {
    x: this.CANVAS_SIZE / 2,
    y: this.CANVAS_SIZE + 30,
    width: 120,
    height: 35,
  };
  private readonly OPTIONS_SOUND_BUTTON = {
    x: this.CANVAS_SIZE / 2,
    y: 130,
    width: 180,
    height: 40,
  };
  private readonly OPTIONS_EASY_BUTTON = {
    x: this.CANVAS_SIZE / 2,
    y: 230,
    width: 150,
    height: 40,
  };
  private readonly OPTIONS_NORMAL_BUTTON = {
    x: this.CANVAS_SIZE / 2,
    y: this.OPTIONS_EASY_BUTTON.y + this.OPTIONS_EASY_BUTTON.height + 10,
    width: 150,
    height: 40,
  };
  private readonly OPTIONS_HARD_BUTTON = {
    x: this.CANVAS_SIZE / 2,
    y: this.OPTIONS_NORMAL_BUTTON.y + this.OPTIONS_NORMAL_BUTTON.height + 10,
    width: 150,
    height: 40,
  };
  private readonly OPTIONS_BACK_BUTTON = {
    x: this.CANVAS_SIZE / 2,
    y: this.CANVAS_SIZE + 30,
    width: 160,
    height: 40,
  };
  private readonly LEADERBOARD_BACK_BUTTON = {
    x: this.CANVAS_SIZE / 2,
    y: this.CANVAS_SIZE + 60,
    width: 160,
    height: 40,
  };
  private readonly LEADERBOARD_NAME_SUBMIT_BUTTON = {
    x: this.CANVAS_SIZE / 2 - 100,
    y: 340,
    width: 160,
    height: 45,
  };
  private readonly LEADERBOARD_NAME_SKIP_BUTTON = {
    x: this.CANVAS_SIZE / 2 + 100,
    y: 340,
    width: 160,
    height: 45,
  };
  private readonly GAME_OVER_PLAY_AGAIN_BUTTON = {
    x: this.CANVAS_SIZE / 2,
    y: 300,
    width: 180,
    height: 50,
  };
  private readonly GAME_OVER_MAIN_MENU_BUTTON = {
    x: this.CANVAS_SIZE / 2,
    y: 380,
    width: 180,
    height: 50,
  };
  private readonly CHOOSE_UPGRADE_HEALTH_BUTTON = {
    x: this.CANVAS_SIZE / 2,
    y: 225,
    width: 160,
    height: 50,
  };
  private readonly CHOOSE_UPGRADE_DAMAGE_BUTTON = {
    x: this.CANVAS_SIZE / 2,
    y: 280,
    width: 160,
    height: 50,
  };
  private readonly CHOOSE_UPGRADE_ASSIST_BUTTON = {
    x: this.CANVAS_SIZE / 2,
    y: 335,
    width: 160,
    height: 50,
  };

  // Game loop
  private animationFrameId: number = 0;
  private gameLoopRunning = false;
  // Kept so ngOnDestroy removes the same functions ngOnInit added.
  private readonly handleVisibilityChangeListener = () => this.handleVisibilityChange();
  private readonly handleWindowFocusListener = () => this.handleWindowFocus();
  private readonly handleWindowBlurListener = () => this.handleWindowBlur();
  private readonly handleWindowResizeListener = () => this.handleWindowResize();

  constructor(
    private cdr: ChangeDetectorRef,
    private numberCrunchService: NumberCrunchService,
  ) {}

  // Damage application methods
  private applyPlayerDamageToEnemy(damage: number): number {
    let scaledDamage = damage;
    if (this.isGauntletMode && this.replayToPlay) {
      // Scale player damage based on replay's enemy health - tougher enemies require less damage proportionally
      scaledDamage = Math.round(damage * (120 / this.replayToPlay.enemyHealthAtStart));
    }
    this.enemyHealth = Math.max(0, this.enemyHealth - scaledDamage);

    // Create damage text above the enemy
    this.damageTexts.push({
      x: this.ENEMY_X + 20,
      y: this.ENEMY_Y - 30,
      value: scaledDamage,
      lifetime: 0,
      maxLifetime: 500,
      type: 'enemy',
      isHealing: false,
    });

    return scaledDamage;
  }

  private applyEnemyDamageToPlayer(damage: number): number {
    let scaledDamage = damage;
    if (this.isGauntletMode && this.replayToPlay) {
      // Scale enemy damage based on replay's enemy health - tougher enemies deal more damage proportionally
      scaledDamage = Math.round(damage * (120 / this.replayToPlay.enemyHealthAtStart));
    }
    this.playerHealth = Math.max(0, this.playerHealth - scaledDamage);

    // Create damage text above the player
    this.damageTexts.push({
      x: this.PLAYER_X - 20,
      y: this.PLAYER_Y - 30,
      value: scaledDamage,
      lifetime: 0,
      maxLifetime: 500,
      type: 'player',
      isHealing: false,
    });

    return scaledDamage;
  }

  // Asset loading functions
  private loadPlayerSprite(): Promise<void> {
    return new Promise((resolve) => {
      const timeout = setTimeout(() => {
        this.loadedAssets['playerSprite'] = true;
        this.updateLoadingProgress();
        resolve();
      }, 10000); // Increased to 10 seconds for iOS compatibility

      this.playerSprite.onload = () => {
        clearTimeout(timeout);
        this.loadedAssets['playerSprite'] = true;
        this.updateLoadingProgress();
        resolve();
      };
      this.playerSprite.onerror = (e) => {
        clearTimeout(timeout);
        this.loadedAssets['playerSprite'] = true;
        this.updateLoadingProgress();
        resolve();
      };
      this.playerSprite.crossOrigin = 'anonymous';
      this.playerSprite.src = 'resources/images/projects/numberCrunch/Warrior_Idle.png';
    });
  }

  private loadAttackSprites(): Promise<void> {
    return new Promise((resolve) => {
      let loadedCount = 0;
      const totalSprites = 2;
      let timeoutId: number;

      const checkComplete = () => {
        loadedCount++;
        if (loadedCount === totalSprites) {
          clearTimeout(timeoutId);
          this.loadedAssets['attackSprites'] = true;
          this.updateLoadingProgress();
          resolve();
        }
      };

      const handleError = () => {
        checkComplete(); // Continue even on error
      };

      // 10 second timeout for iOS compatibility
      timeoutId = window.setTimeout(() => {
        this.loadedAssets['attackSprites'] = true;
        this.updateLoadingProgress();
        resolve();
      }, 10000);

      this.attackSprite1.crossOrigin = 'anonymous';
      this.attackSprite1.onload = () => {
        checkComplete();
      };
      this.attackSprite1.onerror = (e) => {
        handleError();
      };
      this.attackSprite1.src = 'resources/images/projects/numberCrunch/Warrior_Attack1.png';

      this.attackSprite2.crossOrigin = 'anonymous';
      this.attackSprite2.onload = () => {
        checkComplete();
      };
      this.attackSprite2.onerror = (e) => {
        handleError();
      };
      this.attackSprite2.src = 'resources/images/projects/numberCrunch/Warrior_Attack2.png';
    });
  }

  private loadEnemyAttackSprite(): Promise<void> {
    return new Promise((resolve) => {
      const timeout = setTimeout(() => {
        this.loadedAssets['enemyAttackSprite'] = true;
        this.updateLoadingProgress();
        resolve();
      }, 10000); // Increased to 10 seconds for iOS compatibility

      this.enemyAttackSprite.onload = () => {
        clearTimeout(timeout);
        this.loadedAssets['enemyAttackSprite'] = true;
        this.updateLoadingProgress();
        resolve();
      };
      this.enemyAttackSprite.onerror = (e) => {
        clearTimeout(timeout);
        this.loadedAssets['enemyAttackSprite'] = true;
        this.updateLoadingProgress();
        resolve();
      };
      this.enemyAttackSprite.crossOrigin = 'anonymous';
      this.enemyAttackSprite.src = 'resources/images/projects/numberCrunch/Goblin_Red_Attack.png';
    });
  }

  private loadEnemySprite(): Promise<void> {
    return new Promise((resolve) => {
      const timeout = setTimeout(() => {
        this.loadedAssets['enemySprite'] = true;
        this.updateLoadingProgress();
        resolve();
      }, 10000); // Increased to 10 seconds for iOS compatibility

      this.enemySprite.onload = () => {
        clearTimeout(timeout);
        this.loadedAssets['enemySprite'] = true;
        this.updateLoadingProgress();
        resolve();
      };
      this.enemySprite.onerror = (e) => {
        clearTimeout(timeout);
        this.loadedAssets['enemySprite'] = true;
        this.updateLoadingProgress();
        resolve();
      };
      this.enemySprite.crossOrigin = 'anonymous';
      this.enemySprite.src = 'resources/images/projects/numberCrunch/Goblin_Red_Idle.png';
    });
  }

  private loadRunningSprite(): Promise<void> {
    return new Promise((resolve) => {
      const timeout = setTimeout(() => {
        this.loadedAssets['runningSprite'] = true;
        this.updateLoadingProgress();
        resolve();
      }, 10000); // Increased to 10 seconds for iOS compatibility

      this.runningSprite.onload = () => {
        clearTimeout(timeout);
        this.loadedAssets['runningSprite'] = true;
        this.updateLoadingProgress();
        resolve();
      };
      this.runningSprite.onerror = (e) => {
        clearTimeout(timeout);
        this.loadedAssets['runningSprite'] = true;
        this.updateLoadingProgress();
        resolve();
      };
      this.runningSprite.crossOrigin = 'anonymous';
      this.runningSprite.src = 'resources/images/projects/numberCrunch/Warrior_Run.png';
    });
  }

  private loadAvatarSprites(): Promise<void> {
    return new Promise((resolve) => {
      let loadedCount = 0;
      const totalAvatars = 4;
      let timeoutId: number;

      const checkComplete = () => {
        loadedCount++;
        if (loadedCount === totalAvatars) {
          clearTimeout(timeoutId);
          this.loadedAssets['avatarSprites'] = true;
          this.updateLoadingProgress();
          resolve();
        }
      };

      const handleError = () => {
        checkComplete(); // Continue even on error
      };

      // 10 second timeout for iOS compatibility
      timeoutId = window.setTimeout(() => {
        this.loadedAssets['avatarSprites'] = true;
        this.updateLoadingProgress();
        resolve();
      }, 10000);

      // Load avatars: 01, 02, 03, 05 (skipping 04)
      const avatarFiles = ['01', '02', '03', '05'];
      for (let i = 0; i < 4; i++) {
        this.avatarSprites[i].crossOrigin = 'anonymous';
        this.avatarSprites[i].onload = () => {
          checkComplete();
        };
        this.avatarSprites[i].onerror = (e) => {
          handleError();
        };
        this.avatarSprites[i].src =
          `resources/images/projects/numberCrunch/Avatars_${avatarFiles[i]}.png`;
      }
    });
  }

  private loadMonkSprite(): Promise<void> {
    return new Promise((resolve) => {
      const timeout = setTimeout(() => {
        this.loadedAssets['monkSprite'] = true;
        this.updateLoadingProgress();
        resolve();
      }, 10000); // Increased to 10 seconds for iOS compatibility

      this.monkSprite.onload = () => {
        clearTimeout(timeout);
        this.loadedAssets['monkSprite'] = true;
        this.updateLoadingProgress();
        resolve();
      };
      this.monkSprite.onerror = (e) => {
        clearTimeout(timeout);
        this.loadedAssets['monkSprite'] = true;
        this.updateLoadingProgress();
        resolve();
      };
      this.monkSprite.crossOrigin = 'anonymous';
      this.monkSprite.src = 'resources/images/projects/numberCrunch/Heal.png';
    });
  }

  private loadHealEffectSprite(): Promise<void> {
    return new Promise((resolve) => {
      const timeout = setTimeout(() => {
        this.loadedAssets['healEffectSprite'] = true;
        this.updateLoadingProgress();
        resolve();
      }, 10000); // Increased to 10 seconds for iOS compatibility

      this.healEffectSprite.onload = () => {
        clearTimeout(timeout);
        this.loadedAssets['healEffectSprite'] = true;
        this.updateLoadingProgress();
        resolve();
      };
      this.healEffectSprite.onerror = (e) => {
        clearTimeout(timeout);
        this.loadedAssets['healEffectSprite'] = true;
        this.updateLoadingProgress();
        resolve();
      };
      this.healEffectSprite.crossOrigin = 'anonymous';
      this.healEffectSprite.src = 'resources/images/projects/numberCrunch/Heal_Effect.png';
    });
  }

  private loadArcherShootSprite(): Promise<void> {
    return new Promise((resolve) => {
      const timeout = setTimeout(() => {
        this.loadedAssets['archerShootSprite'] = true;
        this.updateLoadingProgress();
        resolve();
      }, 10000); // Increased to 10 seconds for iOS compatibility

      this.archerShootSprite.onload = () => {
        clearTimeout(timeout);
        this.loadedAssets['archerShootSprite'] = true;
        this.updateLoadingProgress();
        resolve();
      };
      this.archerShootSprite.onerror = (e) => {
        clearTimeout(timeout);
        this.loadedAssets['archerShootSprite'] = true;
        this.updateLoadingProgress();
        resolve();
      };
      this.archerShootSprite.crossOrigin = 'anonymous';
      this.archerShootSprite.src = 'resources/images/projects/numberCrunch/Archer_Shoot.png';
    });
  }

  private loadArrowSprite(): Promise<void> {
    return new Promise((resolve) => {
      const timeout = setTimeout(() => {
        this.loadedAssets['arrowSprite'] = true;
        this.updateLoadingProgress();
        resolve();
      }, 10000); // Increased to 10 seconds for iOS compatibility

      this.arrowSprite.onload = () => {
        clearTimeout(timeout);
        this.loadedAssets['arrowSprite'] = true;
        this.updateLoadingProgress();
        resolve();
      };
      this.arrowSprite.onerror = (e) => {
        clearTimeout(timeout);
        this.loadedAssets['arrowSprite'] = true;
        this.updateLoadingProgress();
        resolve();
      };
      this.arrowSprite.crossOrigin = 'anonymous';
      this.arrowSprite.src = 'resources/images/projects/numberCrunch/Arrow.png';
    });
  }

  private loadSoundEffects(): Promise<void> {
    console.log('loadSoundEffects called');
    return new Promise((resolve) => {
      let loadedCount = 0;
      const totalSounds = 15; // Updated to match actual number of sounds
      let timeoutId: number;

      const checkComplete = () => {
        loadedCount++;
        if (loadedCount === totalSounds) {
          clearTimeout(timeoutId);
          this.loadedAssets['soundEffects'] = true;
          this.updateLoadingProgress();
          resolve();
        }
      };

      const handleError = () => {
        // On mobile/iOS, audio loading can fail due to autoplay restrictions or format issues
        // Continue loading other sounds instead of failing completely
        checkComplete();
      };

      // 10 second timeout for iOS compatibility
      timeoutId = window.setTimeout(() => {
        this.loadedAssets['soundEffects'] = true;
        this.updateLoadingProgress();
        resolve();
      }, 10000);

      // Player attack sounds - load MP3 directly
      this.loadAudio(
        this.playerAttackSound1,
        'resources/audio/projects/numberCrunch/Sword Attack 2',
      )
        .then(checkComplete)
        .catch(handleError);

      this.loadAudio(
        this.playerAttackSound2,
        'resources/audio/projects/numberCrunch/Sword Attack 3',
      )
        .then(checkComplete)
        .catch(handleError);

      // Enemy attack sound - load MP3 directly
      this.loadAudio(
        this.enemyAttackSound,
        'resources/audio/projects/numberCrunch/Torch Attack Strike 1',
      )
        .then(checkComplete)
        .catch(handleError);

      // Scramble sound - load MP3 directly
      this.loadAudio(this.scrambleSound, 'resources/audio/projects/numberCrunch/Collect_Special_3')
        .then(checkComplete)
        .catch(handleError);

      // Player death sounds - load MP3 directly
      this.loadAudio(this.playerDeathSound1, 'resources/audio/projects/numberCrunch/Grunt Ng 1')
        .then(checkComplete)
        .catch(handleError);

      this.loadAudio(this.playerDeathSound2, 'resources/audio/projects/numberCrunch/Grunt Oh 3')
        .then(checkComplete)
        .catch(handleError);

      this.loadAudio(this.playerDeathSound3, 'resources/audio/projects/numberCrunch/Grunt Oof 1')
        .then(checkComplete)
        .catch(handleError);

      this.loadAudio(this.playerDeathSound4, 'resources/audio/projects/numberCrunch/Grunt Uoe 3')
        .then(checkComplete)
        .catch(handleError);

      // Enemy death sound - load MP3 directly
      this.loadAudio(this.enemyDeathSound, 'resources/audio/projects/numberCrunch/Grunt Ehh 1')
        .then(checkComplete)
        .catch(handleError);

      // Upgrade screen sound - load MP3 directly
      this.loadAudio(
        this.upgradeSound,
        'resources/audio/projects/numberCrunch/harpsichord_positive_long',
      )
        .then(checkComplete)
        .catch(handleError);

      // Button sound effect - load MP3 directly
      this.loadAudio(this.buttonSound, 'resources/audio/projects/numberCrunch/Wood Block1')
        .then(checkComplete)
        .catch(handleError);

      // Heal sound effect - load MP3 directly
      this.loadAudio(this.healSound, 'resources/audio/projects/numberCrunch/02_Heal_02')
        .then(checkComplete)
        .catch(handleError);

      // Elastic twang sound effect - load MP3 directly
      this.loadAudio(this.elasticTwangSound, 'resources/audio/projects/numberCrunch/elastic_twang')
        .then(checkComplete)
        .catch(handleError);

      // Bow impact sound effect - load MP3 directly
      this.loadAudio(this.bowImpactSound, 'resources/audio/projects/numberCrunch/Bow Impact Hit 1')
        .then(checkComplete)
        .catch(handleError);

      // Fanfare sound effect - load MP3 directly
      this.loadAudio(this.fanfareSound, 'resources/audio/projects/numberCrunch/FANFARE 8')
        .then(() => {
          console.log(
            'Fanfare sound loaded successfully, duration:',
            this.fanfareSound.duration,
            'seconds',
          );
        })
        .catch((error) => {
          console.error('Failed to load fanfare sound:', error);
        })
        .then(checkComplete)
        .catch(handleError);
    });
  }

  private loadBGM(): Promise<void> {
    return new Promise((resolve) => {
      let timeoutId: number;

      // 5 second timeout for iOS compatibility
      timeoutId = window.setTimeout(() => {
        this.loadedAssets['bgm'] = true;
        this.updateLoadingProgress();
        resolve();
      }, 5000);

      this.loadAudio(this.bgmAudio, 'resources/audio/projects/numberCrunch/4. Ballad of Ashenwood')
        .then(() => {
          clearTimeout(timeoutId);
          this.loadedAssets['bgm'] = true;
          this.updateLoadingProgress();
          resolve();
        })
        .catch(() => {
          clearTimeout(timeoutId);
          // On mobile/iOS, BGM loading can fail due to autoplay restrictions
          // Mark as loaded anyway so game can continue
          this.loadedAssets['bgm'] = true;
          this.updateLoadingProgress();
          resolve();
        });
      this.bgmAudio.loop = true; // Loop the BGM
    });
  }

  private loadRibbonSprites(): Promise<void> {
    return new Promise((resolve) => {
      let loadedCount = 0;
      const totalSprites = 5; // Updated to include red and purple
      let timeoutId: number;

      const checkComplete = () => {
        loadedCount++;
        if (loadedCount === totalSprites) {
          clearTimeout(timeoutId);
          this.loadedAssets['ribbonSprites'] = true;
          this.updateLoadingProgress();
          resolve();
        }
      };

      const handleError = () => {
        checkComplete(); // Continue even if loading fails
      };

      // 10 second timeout for iOS compatibility
      timeoutId = window.setTimeout(() => {
        this.loadedAssets['ribbonSprites'] = true;
        this.updateLoadingProgress();
        resolve();
      }, 10000);

      // Load ribbon sprites
      this.ribbonYellow.onload = checkComplete;
      this.ribbonYellow.onerror = handleError;
      this.ribbonYellow.crossOrigin = 'anonymous';
      this.ribbonYellow.src = 'resources/images/projects/numberCrunch/Ribbon_Yellow.png';

      this.ribbonBlue.onload = checkComplete;
      this.ribbonBlue.onerror = handleError;
      this.ribbonBlue.crossOrigin = 'anonymous';
      this.ribbonBlue.src = 'resources/images/projects/numberCrunch/Ribbon_Blue.png';

      this.ribbonBlack.onload = checkComplete;
      this.ribbonBlack.onerror = handleError;
      this.ribbonBlack.crossOrigin = 'anonymous';
      this.ribbonBlack.src = 'resources/images/projects/numberCrunch/Ribbon_Black.png';

      // Add red and purple ribbons
      this.ribbonRed.onload = checkComplete;
      this.ribbonRed.onerror = handleError;
      this.ribbonRed.crossOrigin = 'anonymous';
      this.ribbonRed.src = 'resources/images/projects/numberCrunch/Ribbon_Red.png';

      this.ribbonPurple.onload = checkComplete;
      this.ribbonPurple.onerror = handleError;
      this.ribbonPurple.crossOrigin = 'anonymous';
      this.ribbonPurple.src = 'resources/images/projects/numberCrunch/Ribbon_Purple.png';
    });
  }

  private updateLoadingProgress() {
    const totalAssets = Object.keys(this.assetsToLoad).length;
    const loadedCount = Object.values(this.loadedAssets).filter((loaded) => loaded).length;
    this.loadingProgress = totalAssets > 0 ? (loadedCount / totalAssets) * 100 : 100;
  }

  private playButtonSound() {
    if (this.buttonSound && !this.settings.muted && this.windowHasFocus) {
      this.buttonSound.currentTime = 0; // Reset to beginning
      this.buttonSound.volume = this.settings.sfxVolume;
      this.buttonSound.play().catch(() => {}); // Ignore play errors
    }
  }

  private startBGM() {
    if (this.loadedAssets['bgm'] && this.bgmAudio) {
      this.updateBGMVolume();
      this.bgmAudio.currentTime = 0;
      this.bgmAudio.play().catch(() => {
        // If play fails, it will be retried on next user interaction
      });
    }
  }

  private startBGMAutomatically() {
    if (!this.bgmStarted && this.loadedAssets['bgm'] && this.bgmAudio) {
      this.startBGM();
      this.bgmStarted = true;
    }
  }

  private stopBGM() {
    if (this.bgmAudio) {
      this.bgmAudio.pause();
      this.bgmAudio.currentTime = 0;
    }
  }

  private updateBGMVolume() {
    if (this.bgmAudio) {
      if (this.settings.muted) {
        this.bgmAudio.muted = true;
        this.bgmAudio.volume = 0;
      } else {
        this.bgmAudio.muted = false;
        this.bgmAudio.volume = this.settings.bgmVolume;
      }
    }
  }

  private updateBGMVolumeForState() {
    if (this.bgmAudio) {
      // Detect state transitions
      const stateChanged = this.previousState !== this.currentState;
      this.previousState = this.currentState;

      // Determine target volume
      const shouldBeMuted =
        this.currentState === GameState.MENU || this.settings.muted || !this.windowHasFocus;
      const targetVolume = shouldBeMuted ? 0 : this.settings.bgmVolume;

      // Set muted property for iOS compatibility
      this.bgmAudio.muted = shouldBeMuted;

      // Handle fade transitions
      if (stateChanged) {
        if (this.currentState === GameState.PLAYING && this.previousState === GameState.MENU) {
          // Fade in when starting game
          this.startBGMFade(targetVolume, 'in');
        } else if (
          this.currentState === GameState.MENU &&
          this.previousState === GameState.PLAYING
        ) {
          // Fade out when returning to menu
          this.startBGMFade(0, 'out');
        } else {
          // Immediate change for other transitions
          this.bgmAudio.volume = targetVolume;
          this.bgmFadeInProgress = false;
          this.bgmFadeOutProgress = false;
        }
      } else {
        // Continue ongoing fades
        this.continueBGMFade();
      }
    }
  }

  private startBGMFade(targetVolume: number, direction: 'in' | 'out') {
    if (direction === 'in') {
      this.bgmFadeInProgress = true;
      this.bgmFadeOutProgress = false;
    } else {
      this.bgmFadeOutProgress = true;
      this.bgmFadeInProgress = false;
    }
    this.bgmFadeTarget = targetVolume;
    this.bgmFadeStartVolume = this.bgmAudio!.volume;
    this.bgmFadeProgress = 0;
  }

  private bgmFadeTarget = 0;
  private bgmFadeStartVolume = 0;
  private bgmFadeProgress = 0;

  private continueBGMFade() {
    if (!this.bgmAudio) return;

    if (this.bgmFadeInProgress || this.bgmFadeOutProgress) {
      this.bgmFadeProgress += 0.02; // Adjust fade speed here (higher = faster)

      if (this.bgmFadeProgress >= 1) {
        // Fade complete
        this.bgmAudio.volume = this.bgmFadeTarget;
        this.bgmFadeInProgress = false;
        this.bgmFadeOutProgress = false;
      } else {
        // Interpolate volume
        const t = this.easeInOutQuad(this.bgmFadeProgress);
        this.bgmAudio.volume =
          this.bgmFadeStartVolume + (this.bgmFadeTarget - this.bgmFadeStartVolume) * t;
      }
    }
  }

  private easeInOutQuad(t: number): number {
    return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
  }

  private easeOutQuad(t: number): number {
    return 1 - Math.pow(1 - t, 2);
  }

  /**
   * Loads an audio file with format fallbacks for better iOS compatibility.
   * Tries MP3 first (most compatible), then falls back to original format.
   */
  private loadAudio(audio: HTMLAudioElement, basePath: string): Promise<void> {
    return new Promise((resolve, reject) => {
      // All files are now MP3 - load directly
      const mp3Path = basePath + '.mp3';

      // 3 second timeout for iOS compatibility
      const timeoutId = setTimeout(() => {
        resolve(); // Resolve anyway to prevent hanging
      }, 3000);

      audio.oncanplaythrough = () => {
        clearTimeout(timeoutId);
        resolve();
      };
      audio.onerror = (e) => {
        clearTimeout(timeoutId);
        reject(e);
      };
      audio.src = mp3Path;
    });
  }

  private updateSFXVolume() {
    const volume = this.settings.muted ? 0 : this.settings.sfxVolume;
    const isMuted = this.settings.muted;

    if (this.playerAttackSound1) {
      this.playerAttackSound1.muted = isMuted;
      this.playerAttackSound1.volume = volume;
    }
    if (this.playerAttackSound2) {
      this.playerAttackSound2.muted = isMuted;
      this.playerAttackSound2.volume = volume;
    }
    if (this.enemyAttackSound) {
      this.enemyAttackSound.muted = isMuted;
      this.enemyAttackSound.volume = volume;
    }
    if (this.scrambleSound) {
      this.scrambleSound.muted = isMuted;
      this.scrambleSound.volume = volume / 2;
    }
    if (this.playerDeathSound1) {
      this.playerDeathSound1.muted = isMuted;
      this.playerDeathSound1.volume = Math.min(1, volume * 1.3);
    }
    if (this.playerDeathSound2) {
      this.playerDeathSound2.muted = isMuted;
      this.playerDeathSound2.volume = Math.min(1, volume * 1.3);
    }
    if (this.playerDeathSound3) {
      this.playerDeathSound3.muted = isMuted;
      this.playerDeathSound3.volume = Math.min(1, volume * 1.3);
    }
    if (this.playerDeathSound4) {
      this.playerDeathSound4.muted = isMuted;
      this.playerDeathSound4.volume = Math.min(1, volume * 1.3);
    }
    if (this.enemyDeathSound) {
      this.enemyDeathSound.muted = isMuted;
      this.enemyDeathSound.volume = Math.min(1, volume * 1.3);
    }
    if (this.upgradeSound) {
      this.upgradeSound.muted = isMuted;
      this.upgradeSound.volume = volume;
    }
    if (this.buttonSound) {
      this.buttonSound.muted = isMuted;
      this.buttonSound.volume = volume;
    }
    if (this.fanfareSound) {
      this.fanfareSound.muted = isMuted;
      this.fanfareSound.volume = volume;
    }
  }

  private async loadAllAssets(): Promise<void> {
    // Register assets to load
    this.assetsToLoad['playerSprite'] = false;
    this.loadedAssets['playerSprite'] = false;
    this.assetsToLoad['attackSprites'] = false;
    this.loadedAssets['attackSprites'] = false;
    this.assetsToLoad['enemySprite'] = false;
    this.loadedAssets['enemySprite'] = false;
    this.assetsToLoad['enemyAttackSprite'] = false;
    this.loadedAssets['enemyAttackSprite'] = false;
    this.assetsToLoad['runningSprite'] = false;
    this.loadedAssets['runningSprite'] = false;
    this.assetsToLoad['avatarSprites'] = false;
    this.loadedAssets['avatarSprites'] = false;
    this.assetsToLoad['monkSprite'] = false;
    this.loadedAssets['monkSprite'] = false;
    this.assetsToLoad['healEffectSprite'] = false;
    this.loadedAssets['healEffectSprite'] = false;
    this.assetsToLoad['archerShootSprite'] = false;
    this.loadedAssets['archerShootSprite'] = false;
    this.assetsToLoad['soundEffects'] = false;
    this.loadedAssets['soundEffects'] = false;
    this.assetsToLoad['bgm'] = false;
    this.loadedAssets['bgm'] = false;
    this.assetsToLoad['ribbonSprites'] = false;
    this.loadedAssets['ribbonSprites'] = false;

    // Load all assets with individual error handling
    const assetPromises = [
      this.loadPlayerSprite().catch(() => {
        this.loadedAssets['playerSprite'] = true;
        this.updateLoadingProgress();
      }),
      this.loadAttackSprites().catch(() => {
        this.loadedAssets['attackSprites'] = true;
        this.updateLoadingProgress();
      }),
      this.loadEnemySprite().catch(() => {
        this.loadedAssets['enemySprite'] = true;
        this.updateLoadingProgress();
      }),
      this.loadEnemyAttackSprite().catch(() => {
        this.loadedAssets['enemyAttackSprite'] = true;
        this.updateLoadingProgress();
      }),
      this.loadRunningSprite().catch(() => {
        this.loadedAssets['runningSprite'] = true;
        this.updateLoadingProgress();
      }),
      this.loadAvatarSprites().catch(() => {
        this.loadedAssets['avatarSprites'] = true;
        this.updateLoadingProgress();
      }),
      this.loadMonkSprite().catch(() => {
        this.loadedAssets['monkSprite'] = true;
        this.updateLoadingProgress();
      }),
      this.loadHealEffectSprite().catch(() => {
        this.loadedAssets['healEffectSprite'] = true;
        this.updateLoadingProgress();
      }),
      this.loadArcherShootSprite().catch(() => {
        this.loadedAssets['archerShootSprite'] = true;
        this.updateLoadingProgress();
      }),
      this.loadArrowSprite().catch(() => {
        this.loadedAssets['arrowSprite'] = true;
        this.updateLoadingProgress();
      }),
      this.loadSoundEffects().catch(() => {
        this.loadedAssets['soundEffects'] = true;
        this.updateLoadingProgress();
      }),
      this.loadBGM().catch(() => {
        this.loadedAssets['bgm'] = true;
        this.updateLoadingProgress();
      }),
      this.loadRibbonSprites().catch(() => {
        this.loadedAssets['ribbonSprites'] = true;
        this.updateLoadingProgress();
      }),
    ];

    try {
      await Promise.all(assetPromises);
      // Add more asset loading calls here as needed
    } catch (error) {
      console.error('Failed to load some assets:', error);
      // Continue with game even if assets fail to load
    }
  }

  ngOnInit() {
    document.body.classList.add('number-crunch-active');

    // Start in loading state
    this.currentState = GameState.LOADING;

    this.initializeGame();
    this.startGameLoop();

    // Add visibility change listener to handle screen off/on
    document.addEventListener('visibilitychange', this.handleVisibilityChangeListener);

    // Add window focus/blur listeners to pause BGM when window loses focus
    window.addEventListener('focus', this.handleWindowFocusListener);
    window.addEventListener('blur', this.handleWindowBlurListener);
    window.addEventListener('resize', this.handleWindowResizeListener);

    // Load assets asynchronously
    this.loadAllAssets()
      .then(() => {
        // Assets loaded, transition to menu (no BGM yet)
        this.currentState = GameState.MENU;
      })
      .catch(() => {
        // If loading fails, still start the game
        this.currentState = GameState.MENU;
      });
  }

  private handleVisibilityChange() {
    if (document.hidden) {
      // Page is hidden (screen off), pause BGM
      if (this.bgmAudio && !this.bgmAudio.paused) {
        this.bgmAudio.pause();
      }
    } else {
      // Page is visible again, resume BGM if it was playing, not muted, and in playing state
      if (
        this.bgmAudio &&
        this.bgmAudio.paused &&
        !this.settings.muted &&
        this.currentState === GameState.PLAYING
      ) {
        this.bgmAudio.play().catch(() => {}); // Ignore play errors
      }
    }
  }

  private handleWindowFocus() {
    this.windowHasFocus = true;
    // Window regained focus, update BGM volume state
    this.updateBGMVolumeForState();
  }

  private handleWindowBlur() {
    this.windowHasFocus = false;
    // Window lost focus, update BGM volume state
    this.updateBGMVolumeForState();

    // Pause all SFX that might be playing
    this.pauseAllSFX();
  }

  private handleWindowResize() {
    // Recalculate canvas size on window resize
    if (this.canvas) {
      this.setupCanvas();
    }
  }

  private pauseAllSFX() {
    // Pause any currently playing sound effects
    if (this.playerAttackSound1 && !this.playerAttackSound1.paused) {
      this.playerAttackSound1.pause();
    }
    if (this.playerAttackSound2 && !this.playerAttackSound2.paused) {
      this.playerAttackSound2.pause();
    }
    if (this.enemyAttackSound && !this.enemyAttackSound.paused) {
      this.enemyAttackSound.pause();
    }
    if (this.scrambleSound && !this.scrambleSound.paused) {
      this.scrambleSound.pause();
    }
    if (this.playerDeathSound1 && !this.playerDeathSound1.paused) {
      this.playerDeathSound1.pause();
    }
    if (this.playerDeathSound2 && !this.playerDeathSound2.paused) {
      this.playerDeathSound2.pause();
    }
    if (this.playerDeathSound3 && !this.playerDeathSound3.paused) {
      this.playerDeathSound3.pause();
    }
    if (this.playerDeathSound4 && !this.playerDeathSound4.paused) {
      this.playerDeathSound4.pause();
    }
    if (this.enemyDeathSound && !this.enemyDeathSound.paused) {
      this.enemyDeathSound.pause();
    }
    if (this.upgradeSound && !this.upgradeSound.paused) {
      this.upgradeSound.pause();
    }
    if (this.buttonSound && !this.buttonSound.paused) {
      this.buttonSound.pause();
    }
  }

  ngOnDestroy() {
    document.body.classList.remove('number-crunch-active');

    // Remove visibility change listener
    document.removeEventListener('visibilitychange', this.handleVisibilityChangeListener);

    // Remove window focus/blur listeners
    window.removeEventListener('focus', this.handleWindowFocusListener);
    window.removeEventListener('blur', this.handleWindowBlurListener);
    window.removeEventListener('resize', this.handleWindowResizeListener);

    // Stop game loop
    this.gameLoopRunning = false;
    if (this.animationFrameId) {
      cancelAnimationFrame(this.animationFrameId);
    }

    // Stop all sounds
    if (this.bgmAudio) {
      this.bgmAudio.pause();
      this.bgmAudio.currentTime = 0;
    }
    if (this.playerAttackSound1) {
      this.playerAttackSound1.pause();
      this.playerAttackSound1.currentTime = 0;
    }
    if (this.playerAttackSound2) {
      this.playerAttackSound2.pause();
      this.playerAttackSound2.currentTime = 0;
    }
    if (this.enemyAttackSound) {
      this.enemyAttackSound.pause();
      this.enemyAttackSound.currentTime = 0;
    }
    if (this.scrambleSound) {
      this.scrambleSound.pause();
      this.scrambleSound.currentTime = 0;
    }
    if (this.playerDeathSound1) {
      this.playerDeathSound1.pause();
      this.playerDeathSound1.currentTime = 0;
    }
    if (this.playerDeathSound2) {
      this.playerDeathSound2.pause();
      this.playerDeathSound2.currentTime = 0;
    }
    if (this.playerDeathSound3) {
      this.playerDeathSound3.pause();
      this.playerDeathSound3.currentTime = 0;
    }
    if (this.playerDeathSound4) {
      this.playerDeathSound4.pause();
      this.playerDeathSound4.currentTime = 0;
    }
    if (this.enemyDeathSound) {
      this.enemyDeathSound.pause();
      this.enemyDeathSound.currentTime = 0;
    }
    if (this.upgradeSound) {
      this.upgradeSound.pause();
      this.upgradeSound.currentTime = 0;
    }
    if (this.buttonSound) {
      this.buttonSound.pause();
      this.buttonSound.currentTime = 0;
    }
  }

  private initializeGame() {
    // Generate session ID and player name once per game session
    this.sessionId = `session_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    this.sessionPlayerName = this.numberCrunchService.generateRandomPlayerName();

    this.createGrid();
    this.setupCanvas();
  }

  private async startGauntletMode() {
    console.log('startGauntletMode called');
    try {
      // Get replays for the current target (level 1 target is always 10)
      const target = 10;
      const replays = await this.numberCrunchService.getReplaysByTarget(target, 200); // Get up to 200 replays

      if (replays.length > 0) {
        // Pick a random replay
        const randomIndex = Math.floor(Math.random() * replays.length);
        this.replayToPlay = replays[randomIndex];
        this.isGauntletMode = true;
        this.gauntletWins = 0; // Reset wins counter for new Gauntlet session

        // Reset all upgrades for fair Gauntlet gameplay
        this.assistUpgradeCount = 0;
        this.assistBonus = 0;
        this.healthMultiplier = 1.0;
        this.damageMultiplier = 1.0;

        this.replayPlaybackStartTime = 0; // Will be set when game starts
        this.currentReplayActionIndex = 0;
        this.isReplayComplete = false;
        this.nextEnemyAttackTime = 3000 + Math.random() * 2000; // 3-5 seconds

        // Load the grid layout from the replay
        this.loadGridFromReplaySeed(this.replayToPlay);

        // Calculate average DPS from replay
        if (this.replayToPlay && this.replayToPlay.actions.length > 0) {
          let totalDamage = 0;
          for (const action of this.replayToPlay.actions) {
            if (action.type === 'damage' && action.amount) {
              totalDamage += action.amount;
            }
          }
          const durationSeconds = (this.replayToPlay.endTime - this.replayToPlay.startTime) / 1000;
          this.averageDPS = totalDamage / durationSeconds;
        }

        // Set gauntlet enemy health to the player's health from the replay
        this.enemyMaxHealth = this.replayToPlay.playerHealthAtStart;
        this.enemyHealth = this.enemyMaxHealth;

        // Set gauntlet player health to 120
        this.playerHealth = 120;

        // Initialize scrambles for gauntlet mode
        this.scramblesRemaining = this.SCRAMBLES_PER_LEVEL;

        console.log('Starting gauntlet mode with replay:', this.replayToPlay);
      } else {
        console.log('No replays found for target', target, '- starting normal game');
        this.replayToPlay = null;
        this.isGauntletMode = false;
      }

      // Start the game
      this.currentState = GameState.PLAYING;
      // Don't call initializeGame() or createGrid() - grid is already loaded from replay
      this.startGameLoop();
    } catch (error) {
      console.error('Error starting gauntlet mode:', error);
      // Fallback to normal game
      this.replayToPlay = null;
      this.isGauntletMode = false;
      this.currentState = GameState.PLAYING;
      this.initializeGame();
      this.startRecording();
      this.startGameLoop();
    }
  }

  private initializeConfetti() {
    this.confettiParticles = [];
    const particleCount = 120; // Slightly fewer for better performance
    for (let i = 0; i < particleCount; i++) {
      this.confettiParticles.push({
        x: Math.random() * this.CANVAS_SIZE,
        y: -Math.random() * 100, // Start higher up
        vx: (Math.random() - 0.5) * 0.3, // Much slower initial horizontal movement
        vy: Math.random() * 0.8 + 0.3, // Slower, more varied falling speeds
        color: this.getRandomConfettiColor(),
        size: Math.random() * 6 + 3, // Larger, more varied sizes (3-9px)
        opacity: 0.8 + Math.random() * 0.2, // Start more opaque
        rotation: Math.random() * Math.PI * 2,
        rotationSpeed: (Math.random() - 0.5) * 0.4, // Faster, more varied spinning
        swayOffset: Math.random() * Math.PI * 2,
        swaySpeed: Math.random() * 0.03 + 0.01, // Varied sway frequencies
        windForce: (Math.random() - 0.5) * 0.02, // Random wind influence
        lastDirectionChange: 0,
        directionChangeTimer: Math.random() * 2000 + 1000, // 1-3 seconds between direction changes
      });
    }
  }

  private async pickNewGauntletReplay() {
    try {
      // Get replays for the current target (level 1 target is always 10)
      const target = 10;
      const replays = await this.numberCrunchService.getReplaysByTarget(target, 200);

      if (replays.length > 0) {
        let randomIndex;
        let attempts = 0;
        const maxAttempts = 10; // Prevent infinite loop

        // Try to pick a different replay than the current one
        do {
          randomIndex = Math.floor(Math.random() * replays.length);
          attempts++;
        } while (
          attempts < maxAttempts &&
          this.replayToPlay &&
          replays[randomIndex].sessionId === this.replayToPlay.sessionId
        );

        this.replayToPlay = replays[randomIndex];

        // Update enemy health and other replay-dependent properties
        this.enemyMaxHealth = this.replayToPlay.playerHealthAtStart;
        this.enemyHealth = this.enemyMaxHealth;

        // Recalculate average DPS
        if (this.replayToPlay.actions.length > 0) {
          let totalDamage = 0;
          for (const action of this.replayToPlay.actions) {
            if (action.type === 'damage' && action.amount) {
              totalDamage += action.amount;
            }
          }
          const durationSeconds = (this.replayToPlay.endTime - this.replayToPlay.startTime) / 1000;
          this.averageDPS = totalDamage / durationSeconds;
        }

        // Reset replay playback state for new enemy
        this.replayPlaybackStartTime = 0;
        this.currentReplayActionIndex = 0;
        this.isReplayComplete = false;
        this.currentReplayAttackSprite = 1;
        this.nextEnemyAttackTime = 3000 + Math.random() * 2000;

        // Load the grid layout from the new replay
        this.loadGridFromReplaySeed(this.replayToPlay);
      }
    } catch (error) {
      console.error('Error picking new Gauntlet replay:', error);
    }
  }

  private createGrid(seed?: number) {
    // If no seed provided, generate a random one
    if (seed === undefined) {
      this.currentGridSeed = Math.floor(Math.random() * 1000000);
    } else {
      this.currentGridSeed = seed;
    }

    this.grid = [];
    for (let y = 0; y < this.GRID_SIZE; y++) {
      this.grid[y] = [];
      for (let x = 0; x < this.GRID_SIZE; x++) {
        // Use seeded random for deterministic generation
        const seededValue = this.seededRandom(this.currentGridSeed + y * this.GRID_SIZE + x);
        this.grid[y][x] = {
          value:
            Math.floor(seededValue * (this.CELL_VALUE_MAX - this.CELL_VALUE_MIN + 1)) +
            this.CELL_VALUE_MIN,
          selected: false,
          x,
          y,
          type: 'normal',
        };
      }
    }

    // Add assist tiles based on level and upgrades
    const assistTileCount = 2 + this.assistUpgradeCount; // 2 at level 1, increases with upgrades
    this.placeAssistTiles(assistTileCount, this.currentGridSeed);
  }

  private createGridFromSeed(seed: number) {
    this.createGrid(seed);
  }

  private placeAssistTiles(count: number, seed: number) {
    const totalCells = this.GRID_SIZE * this.GRID_SIZE;
    const availablePositions: { x: number; y: number }[] = [];

    // Collect all positions
    for (let y = 0; y < this.GRID_SIZE; y++) {
      for (let x = 0; x < this.GRID_SIZE; x++) {
        availablePositions.push({ x, y });
      }
    }

    // Seeded shuffle positions
    let shuffleSeed = seed + 1000; // Use different seed portion for shuffling
    for (let i = availablePositions.length - 1; i > 0; i--) {
      shuffleSeed = (shuffleSeed * 9301 + 49297) % 233280;
      const j = Math.floor((shuffleSeed / 233280) * (i + 1));
      [availablePositions[i], availablePositions[j]] = [
        availablePositions[j],
        availablePositions[i],
      ];
    }

    // Place assist tiles in the first 'count' positions and determine effects
    for (let i = 0; i < Math.min(count, availablePositions.length); i++) {
      const pos = availablePositions[i];
      this.grid[pos.y][pos.x].type = 'assist';
      // Determine effect at spawn using seeded random (50/50 chance)
      const effectSeed = seed + 2000 + i; // Different seed for each tile's effect
      this.grid[pos.y][pos.x].assistEffect =
        this.seededRandom(effectSeed) < 0.5 ? 'heal' : 'damage';
    }
  }

  /** Screen point to board coordinates, from the canvas's actual size and position on screen. */
  private toBoard(clientX: number, clientY: number): { x: number; y: number } {
    const rect = this.canvas.nativeElement.getBoundingClientRect();
    return {
      x: (clientX - rect.left) * (this.CANVAS_SIZE / Math.max(1, rect.width)),
      y: (clientY - rect.top) * ((this.CANVAS_SIZE + this.CANVAS_UI_HEIGHT) / Math.max(1, rect.height)),
    };
  }

  private setupCanvas() {
    const canvas = this.canvas.nativeElement;

    // Full-screen on a phone: fit the whole board on screen (leaving room for the button under it).
    if (isGameScreen()) {
      const scale = fitGameScale(this.CANVAS_SIZE, this.CANVAS_SIZE + this.CANVAS_UI_HEIGHT, 56);
      this.canvasScale = scale;
      canvas.width = Math.round(this.CANVAS_SIZE * scale);
      canvas.height = Math.round((this.CANVAS_SIZE + this.CANVAS_UI_HEIGHT) * scale);
      canvas.style.width = `${canvas.width}px`;
      canvas.style.height = `${canvas.height}px`;
      this.ctx = canvas.getContext('2d')!;
      this.ctx.scale(scale, scale);
      return;
    }
    canvas.style.width = '';
    canvas.style.height = '';
    // Check if we're on mobile and adjust canvas size accordingly
    const isMobile = window.innerWidth <= 768;
    if (isMobile) {
      // On mobile, make canvas responsive to fit screen
      const maxCanvasSize = Math.min(window.innerWidth - 32, this.CANVAS_SIZE); // 32px for padding
      const scale = maxCanvasSize / this.CANVAS_SIZE;
      this.canvasScale = scale; // Store scale factor for click coordinate adjustment
      canvas.width = maxCanvasSize;
      canvas.height = (this.CANVAS_SIZE + this.CANVAS_UI_HEIGHT) * scale;
      // Scale the drawing context to maintain aspect ratio
      this.ctx = canvas.getContext('2d')!;
      this.ctx.scale(scale, scale);
    } else {
      // Desktop: use full size
      this.canvasScale = 1; // Reset scale factor
      canvas.width = this.CANVAS_SIZE;
      canvas.height = this.CANVAS_SIZE + this.CANVAS_UI_HEIGHT;
      this.ctx = canvas.getContext('2d')!;
    }
  }

  /**
   * Starts the main game loop using requestAnimationFrame.
   * This loop handles updating game state and rendering at ~60 FPS.
   */
  private startGameLoop() {
    // The menu buttons call this again; a second loop would speed the game up and outlive the page.
    if (this.gameLoopRunning) return;
    this.gameLoopRunning = true;
    const gameLoop = (currentTime: number) => {
      if (!this.gameLoopRunning) return;
      const deltaTime = currentTime - this.lastTime;
      this.lastTime = currentTime;

      this.update(deltaTime);
      this.render();

      this.animationFrameId = requestAnimationFrame(gameLoop);
    };

    this.animationFrameId = requestAnimationFrame(gameLoop);
  }

  /**
   * Updates all game state for the current frame.
   * @param deltaTime Time elapsed since last frame in milliseconds
   */
  private update(deltaTime: number) {
    // Update BGM volume based on current state
    this.updateBGMVolumeForState();

    // Update all animations - they should run continuously for smooth visuals
    // Update player idle animation
    this.animationTimer += deltaTime;
    if (this.animationTimer >= this.ANIMATION_FRAME_TIME) {
      this.animationTimer = 0;
      this.animationFrame = (this.animationFrame + 1) % 8; // 8 frames total
    }

    // Update enemy idle animation
    this.enemyAnimationTimer += deltaTime;
    if (this.enemyAnimationTimer >= this.ENEMY_ANIMATION_FRAME_TIME) {
      this.enemyAnimationTimer = 0;
      this.enemyAnimationFrame = (this.enemyAnimationFrame + 1) % this.ENEMY_TOTAL_FRAMES; // 7 frames total
    }

    // Update attack animation (completion logic runs on all screens)
    if (this.isAttacking) {
      this.attackAnimationTimer += deltaTime;
      if (this.attackAnimationTimer >= this.ATTACK_FRAME_TIME) {
        this.attackAnimationTimer = 0;
        this.attackAnimationFrame++;

        // Check if attack animation is complete
        if (this.attackAnimationFrame >= this.ATTACK_TOTAL_FRAMES) {
          this.isAttacking = false;
          this.attackAnimationFrame = 0;
          // Reset to idle animation
          this.animationFrame = 0;
          this.animationTimer = 0;
        }
      }
    }

    // Update enemy attack animation (completion logic runs on all screens)
    if (this.isEnemyAttacking) {
      if (this.isGauntletMode) {
        // In gauntlet mode, use same animation timing and frames as player
        this.enemyAttackAnimationTimer += deltaTime;
        if (this.enemyAttackAnimationTimer >= this.ATTACK_FRAME_TIME) {
          this.enemyAttackAnimationTimer = 0;
          this.enemyAttackAnimationFrame++;

          // Check if enemy attack animation is complete (use same frame count as player)
          if (this.enemyAttackAnimationFrame >= this.ATTACK_TOTAL_FRAMES) {
            this.isEnemyAttacking = false;
            this.enemyAttackAnimationFrame = 0;
            // Reset to idle animation (only in playing state to avoid menu glitches)
            if (this.currentState === GameState.PLAYING) {
              this.enemyAnimationFrame = 0;
              this.enemyAnimationTimer = 0;
            }
          }
        }
      } else {
        // Normal mode - use enemy-specific animation timing
        this.enemyAttackAnimationTimer += deltaTime;
        if (this.enemyAttackAnimationTimer >= this.ENEMY_ATTACK_FRAME_TIME) {
          this.enemyAttackAnimationTimer = 0;
          this.enemyAttackAnimationFrame++;

          // Check if enemy attack animation is complete
          if (this.enemyAttackAnimationFrame >= this.ENEMY_ATTACK_TOTAL_FRAMES) {
            this.isEnemyAttacking = false;
            this.enemyAttackAnimationFrame = 0;
            // Reset to idle animation (only in playing state to avoid menu glitches)
            if (this.currentState === GameState.PLAYING) {
              this.enemyAnimationFrame = 0;
              this.enemyAnimationTimer = 0;
            }
          }
        }
      }
    }

    // Update running animation (for upgrade screen) - runs on all screens
    this.runningAnimationTimer += deltaTime;
    if (this.runningAnimationTimer >= this.RUNNING_FRAME_TIME) {
      this.runningAnimationTimer = 0;
      this.runningAnimationFrame = (this.runningAnimationFrame + 1) % this.RUNNING_TOTAL_FRAMES; // 6 frames total
    }

    // Update monk animation
    if (this.isMonkAnimationActive) {
      this.monkAnimationTimer += deltaTime;

      // Handle fade in (first 300ms)
      if (this.monkAnimationTimer < this.MONK_FADE_TIME) {
        this.monkAnimationOpacity = this.monkAnimationTimer / this.MONK_FADE_TIME;
      }
      // Handle main animation (next 1500ms for 10 frames at 150ms each)
      else if (
        this.monkAnimationTimer <
        this.MONK_FADE_TIME + this.MONK_TOTAL_FRAMES * this.MONK_FRAME_TIME
      ) {
        this.monkAnimationOpacity = 1.0;
        const animationTime = this.monkAnimationTimer - this.MONK_FADE_TIME;
        this.monkAnimationFrame = Math.floor(animationTime / this.MONK_FRAME_TIME);
        // Update heal effect frame (synchronized with monk)
        this.healEffectFrame = Math.floor(animationTime / this.HEAL_EFFECT_FRAME_TIME);
      }
      // Handle fade out (last 300ms)
      else if (
        this.monkAnimationTimer <
        this.MONK_FADE_TIME * 2 + this.MONK_TOTAL_FRAMES * this.MONK_FRAME_TIME
      ) {
        const fadeOutTime =
          this.monkAnimationTimer -
          (this.MONK_FADE_TIME + this.MONK_TOTAL_FRAMES * this.MONK_FRAME_TIME);
        this.monkAnimationOpacity = 1.0 - fadeOutTime / this.MONK_FADE_TIME;
      }
      // Animation complete
      else {
        this.isMonkAnimationActive = false;
        this.monkAnimationFrame = 0;
        this.monkAnimationTimer = 0;
        this.monkAnimationOpacity = 0;
        this.isEnemyHealing = false; // Reset healing target

        // Also reset heal effect
        this.isHealEffectActive = false;
        this.healEffectFrame = 0;
      }
    }

    // Update archer shoot animation
    if (this.isArcherShootActive) {
      this.archerShootTimer += deltaTime;

      // Handle fade in (first 300ms)
      if (this.archerShootTimer < this.ARCHER_SHOOT_FADE_TIME) {
        this.archerShootOpacity = this.archerShootTimer / this.ARCHER_SHOOT_FADE_TIME;
      }
      // Handle main animation (next 1500ms for 10 frames at 150ms each)
      else if (
        this.archerShootTimer <
        this.ARCHER_SHOOT_FADE_TIME + this.ARCHER_SHOOT_TOTAL_FRAMES * this.ARCHER_SHOOT_FRAME_TIME
      ) {
        this.archerShootOpacity = 1.0;
        const animationTime = this.archerShootTimer - this.ARCHER_SHOOT_FADE_TIME;
        this.archerShootFrame = Math.floor(animationTime / this.ARCHER_SHOOT_FRAME_TIME);
      }
      // Handle fade out (last 300ms)
      else if (
        this.archerShootTimer <
        this.ARCHER_SHOOT_FADE_TIME * 2 +
          this.ARCHER_SHOOT_TOTAL_FRAMES * this.ARCHER_SHOOT_FRAME_TIME
      ) {
        const fadeOutTime =
          this.archerShootTimer -
          (this.ARCHER_SHOOT_FADE_TIME +
            this.ARCHER_SHOOT_TOTAL_FRAMES * this.ARCHER_SHOOT_FRAME_TIME);
        this.archerShootOpacity = 1.0 - fadeOutTime / this.ARCHER_SHOOT_FADE_TIME;
      }
      // Animation complete
      else {
        this.isArcherShootActive = false;
        this.archerShootFrame = 0;
        this.archerShootTimer = 0;
        this.archerShootOpacity = 0;
      }
    }

    // Update arrow animation
    if (this.isArrowActive) {
      this.arrowTimer += deltaTime;

      // Handle fade in and movement (200ms total for movement)
      if (this.arrowTimer < this.ARROW_FADE_IN_TIME + this.ARROW_STAY_TIME) {
        this.arrowOpacity = Math.min(1.0, this.arrowTimer / this.ARROW_FADE_IN_TIME);
        // Move arrow towards target during the movement phase
        const moveProgress = Math.min(
          1.0,
          this.arrowTimer / (this.ARROW_FADE_IN_TIME + this.ARROW_STAY_TIME),
        );
        // Use ease-out to make arrow appear faster (starts fast, slows down)
        const easedProgress = this.easeOutQuad(moveProgress);
        this.arrowX = this.arrowStartX + (this.arrowTargetX - this.arrowStartX) * easedProgress;
        this.arrowY = this.arrowStartY + (this.arrowTargetY - this.arrowStartY) * easedProgress; // Play bow impact sound when arrow arrives at target
        if (
          this.arrowTimer >= this.ARROW_FADE_IN_TIME + this.ARROW_STAY_TIME - deltaTime &&
          this.arrowTimer < this.ARROW_FADE_IN_TIME + this.ARROW_STAY_TIME &&
          this.bowImpactSound &&
          this.windowHasFocus &&
          !this.settings.muted
        ) {
          this.bowImpactSound.volume = 0.08;
          this.bowImpactSound.currentTime = 0; // Reset to beginning
          this.bowImpactSound.play().catch(() => {}); // Ignore play errors
        }
      }
      // Fade out (200ms)
      else if (
        this.arrowTimer <
        this.ARROW_FADE_IN_TIME + this.ARROW_STAY_TIME + this.ARROW_FADE_OUT_TIME
      ) {
        const fadeProgress =
          (this.arrowTimer - (this.ARROW_FADE_IN_TIME + this.ARROW_STAY_TIME)) /
          this.ARROW_FADE_OUT_TIME;
        this.arrowOpacity = 1.0 - fadeProgress;
        // Keep at target position during fade out
        this.arrowX = this.arrowTargetX;
        this.arrowY = this.arrowTargetY;
      }
      // Animation complete
      else {
        this.isArrowActive = false;
        this.arrowTimer = 0;
        this.arrowOpacity = 0;
      }
    }

    // Update damage texts - animate upward and fade out
    for (let i = this.damageTexts.length - 1; i >= 0; i--) {
      const damageText = this.damageTexts[i];
      damageText.lifetime += deltaTime;
      damageText.y -= 0.5 - damageText.lifetime / damageText.maxLifetime; // Move upward slowly

      // Move horizontally based on type
      if (damageText.type === 'enemy') {
        damageText.x += 0.3; // Move right for enemy damage
      } else if (damageText.type === 'player') {
        damageText.x -= 0.3; // Move left for player damage
      }

      // Remove expired damage texts
      if (damageText.lifetime >= damageText.maxLifetime) {
        this.damageTexts.splice(i, 1);
      }
    }

    // Update confetti particles for Gauntlet win screen
    if (this.currentState === GameState.GAUNTLET_WIN) {
      this.updateConfetti(deltaTime);
    }

    if (this.currentState !== GameState.PLAYING) return;

    // Handle scrambling animation
    if (this.isScrambling) {
      this.scrambleTimer += deltaTime;
      if (this.scrambleTimer >= this.SCRAMBLE_ANIMATION_DURATION) {
        // Animation duration
        this.finishScrambling();
      }
      return; // Don't update other game logic while scrambling
    }

    // Update enemy attack timer (skip in gauntlet mode - attacks come from replay)
    if (!this.isGauntletMode && !this.replayToPlay) {
      this.enemyAttackTimer += deltaTime;
      if (this.enemyAttackTimer >= this.ENEMY_ATTACK_INTERVAL) {
        // Attack interval
        this.enemyAttackTimer = 0;

        // Trigger enemy attack animation
        if (this.loadedAssets['enemyAttackSprite'] && !this.isEnemyAttacking) {
          this.isEnemyAttacking = true;
          this.enemyAttackAnimationFrame = 0;
          this.enemyAttackAnimationTimer = 0;

          // Play enemy attack sound effect
          if (
            this.settings.sfxVolume > 0 &&
            this.loadedAssets['soundEffects'] &&
            this.enemyAttackSound &&
            this.windowHasFocus &&
            !this.settings.muted
          ) {
            this.enemyAttackSound.currentTime = 0; // Reset to beginning
            this.enemyAttackSound.play().catch(() => {}); // Ignore play errors
          }
        }

        this.playerHealth = Math.max(0, this.playerHealth - Math.round(this.ENEMY_ATTACK_DAMAGE));

        // Create damage text above and to the left of player
        const playerX = this.PLAYER_X;
        const playerY = this.PLAYER_Y;
        this.damageTexts.push({
          x: playerX - 20, // Position to the left of player
          y: playerY - 30, // Position above player
          value: Math.round(this.ENEMY_ATTACK_DAMAGE),
          lifetime: 0,
          maxLifetime: 500, // 1 second
          type: 'player',
          isHealing: false,
        });
      }
    }

    // Handle replay playback in gauntlet mode
    if (this.isGauntletMode && this.replayToPlay) {
      this.updateReplayPlayback(deltaTime);
    }

    // Handle DPS-based damage chunks after replay is complete in gauntlet mode
    if (this.isGauntletMode && this.isReplayComplete) {
      this.enemyAttackTimer += deltaTime;
      if (this.enemyAttackTimer >= this.nextEnemyAttackTime) {
        this.enemyAttackTimer = 0;
        this.nextEnemyAttackTime = 3000 + Math.random() * 2000; // 3-5 seconds

        // Calculate damage chunk based on average DPS
        const chunkDuration = this.nextEnemyAttackTime / 1000; // Convert to seconds
        const damageChunk = Math.round(this.averageDPS * chunkDuration);

        // Apply damage scaling for gauntlet mode
        let scaledDamage = damageChunk;
        if (this.replayToPlay) {
          scaledDamage = Math.round(damageChunk * (120 / this.replayToPlay.enemyHealthAtStart));
        }

        this.playerHealth = Math.max(0, this.playerHealth - scaledDamage);

        // Create damage text above and to the left of player
        const playerX = this.PLAYER_X;
        const playerY = this.PLAYER_Y;
        this.damageTexts.push({
          x: playerX - 20, // Position to the left of player
          y: playerY - 30, // Position above player
          value: scaledDamage,
          lifetime: 0,
          maxLifetime: 500, // 1 second
          type: 'player',
          isHealing: false,
        });

        // Trigger enemy attack animation
        if (this.loadedAssets['attackSprites'] && !this.isEnemyAttacking) {
          this.isEnemyAttacking = true;
          this.enemyAttackAnimationFrame = 0;
          this.enemyAttackAnimationTimer = 0;
        }

        // Play alternating player attack sound for enemy attacks in gauntlet mode (even after replay completes)
        if (this.currentReplayAttackSprite === 1) {
          if (this.playerAttackSound1 && this.windowHasFocus && !this.settings.muted) {
            this.playerAttackSound1.volume = this.settings.sfxVolume;
            this.playerAttackSound1.currentTime = 0;
            this.playerAttackSound1.play().catch(() => {});
          }
          this.currentReplayAttackSprite = 2;
        } else {
          if (this.playerAttackSound2 && this.windowHasFocus && !this.settings.muted) {
            this.playerAttackSound2.volume = this.settings.sfxVolume;
            this.playerAttackSound2.currentTime = 0;
            this.playerAttackSound2.play().catch(() => {});
          }
          this.currentReplayAttackSprite = 1;
        }
      }
    }

    // Check win/lose conditions
    if (this.playerHealth <= 0) {
      // Play random player death sound
      const deathSounds = [
        this.playerDeathSound1,
        this.playerDeathSound2,
        this.playerDeathSound3,
        this.playerDeathSound4,
      ];
      const randomSound = deathSounds[Math.floor(Math.random() * deathSounds.length)];
      if (randomSound && this.windowHasFocus && !this.settings.muted) {
        randomSound.currentTime = 0; // Reset to beginning
        randomSound.play().catch(() => {}); // Ignore play errors
      }
      this.currentState = GameState.GAME_OVER;
      this.cdr.detectChanges(); // Force UI update to hide restart button immediately
      this.handleGameOverLeaderboard();
    }
    if (this.enemyHealth <= 0) {
      // Play enemy death sound
      if (this.enemyDeathSound && this.windowHasFocus && !this.settings.muted) {
        this.enemyDeathSound.currentTime = 0; // Reset to beginning
        this.enemyDeathSound.play().catch(() => {}); // Ignore play errors
      }

      // Save the completed level recording
      this.stopRecording(true);

      // Calculate health bonus for remaining health
      const healthPercentage = this.playerHealth / this.MAX_HEALTH;
      const healthBonus = Math.floor(this.targetNumber * 500 * healthPercentage);
      this.score += healthBonus;
      this.lastHealthBonus = healthBonus;

      // Calculate scramble bonus for remaining scrambles
      const scrambleBonus = this.scramblesRemaining * 50; // 50 points per remaining scramble
      this.score += scrambleBonus;
      this.lastScrambleBonus = scrambleBonus;

      // Check for Gauntlet win condition - skip upgrade screen for 5th win
      if (this.isGauntletMode && this.gauntletWins + 1 >= 5) {
        this.gauntletWins++;
        this.currentState = GameState.GAUNTLET_WIN;
        console.log('GAUNTLET WIN CONDITION MET!');
        console.log(
          'Playing fanfare sound, volume:',
          this.fanfareSound.volume,
          'muted:',
          this.fanfareSound.muted,
        );

        // Reset sound to beginning in case it was played before
        this.fanfareSound.currentTime = 0;

        this.fanfareSound
          .play()
          .then(() => {
            console.log('Fanfare sound started playing');
          })
          .catch((error) => {
            console.error('Failed to play fanfare sound:', error);
          });
        this.initializeConfetti(); // Initialize confetti particles
        this.scrambleAnimation = []; // Clear any ongoing scramble animations
        this.isMonkAnimationActive = false;
        this.isHealEffectActive = false;
        this.isArcherShootActive = false;
        this.isArrowActive = false;
        this.cdr.detectChanges(); // Force UI update
      } else {
        this.nextTarget = this.calculateNextTarget(); // Calculate next target once
        this.currentState = GameState.CHOOSE_UPGRADE; // Go to upgrade choice instead of directly to next level
        this.scrambleAnimation = []; // Clear any ongoing scramble animations
        this.isMonkAnimationActive = false;
        this.isHealEffectActive = false;
        this.isArcherShootActive = false;
        this.isArrowActive = false;

        // For Gauntlet mode, prepare the next enemy and grid for the upgrade screen
        if (this.isGauntletMode) {
          this.pickNewGauntletReplay();
        }

        this.cdr.detectChanges(); // Force UI update
      }

      // Play upgrade screen sound (only if not going to gauntlet win)
      if (this.currentState === GameState.CHOOSE_UPGRADE) {
        if (this.upgradeSound && this.windowHasFocus && !this.settings.muted) {
          this.upgradeSound.currentTime = 0; // Reset to beginning
          this.upgradeSound.play().catch(() => {}); // Ignore play errors
        }
      }
    }
  }

  private updateReplayPlayback(deltaTime: number) {
    if (!this.replayToPlay) return;

    // Initialize playback start time on first call
    if (this.replayPlaybackStartTime === 0) {
      this.replayPlaybackStartTime = Date.now();
      console.log('Starting replay playback');
    }

    const currentTime = Date.now() - this.replayPlaybackStartTime;

    // Add a 2-second delay before starting replay actions to let player see the initial grid
    const INITIAL_DELAY = 2000; // 2 seconds
    const adjustedTime = currentTime - INITIAL_DELAY;

    // Only start processing actions after the initial delay
    if (adjustedTime >= 0) {
      // Process actions that should have occurred by now
      while (
        this.currentReplayActionIndex < this.replayToPlay.actions.length &&
        this.replayToPlay.actions[this.currentReplayActionIndex].timestamp <= adjustedTime
      ) {
        const action = this.replayToPlay.actions[this.currentReplayActionIndex];
        this.executeReplayAction(action);
        this.currentReplayActionIndex++;
      }
    }

    // Check if replay is complete
    if (this.currentReplayActionIndex >= this.replayToPlay.actions.length) {
      console.log('Replay playback complete');
      this.isReplayComplete = true;
      // Could add logic here to end gauntlet mode or show results
    }
  }

  private executeReplayAction(action: ActionEvent) {
    console.log('Executing replay action:', action);

    switch (action.type) {
      case 'damage':
        if (action.amount) {
          // In gauntlet mode, replay damage hurts the player instead of the enemy
          this.applyEnemyDamageToPlayer(action.amount);

          if (action.isAssist) {
            //testing assist
            // Trigger assist animations for replay assist damage
            if (this.loadedAssets['archerShootSprite'] && !this.isArcherShootActive) {
              this.isArcherShootActive = true;
              this.archerShootFrame = 0;
              this.archerShootTimer = 0;
              this.archerShootOpacity = 0;
              this.isPlayerArcher = false; // This archer is triggered by replay
            }

            // Play elastic twang sound with slight delay
            setTimeout(() => {
              if (this.elasticTwangSound && this.windowHasFocus && !this.settings.muted) {
                this.elasticTwangSound.volume = 0.08;
                this.elasticTwangSound.currentTime = 0;
                this.elasticTwangSound.play().catch(() => {});
              }
            }, 500);

            // Trigger arrow animation when damage is applied
            setTimeout(() => {
              if (this.loadedAssets['arrowSprite'] && !this.isArrowActive) {
                this.isArrowActive = true;
                this.arrowTimer = 0;
                this.arrowOpacity = 0;
                this.isPlayerArrow = false; // This arrow is triggered by replay
                // Enemy assist arrow: falls from above and to the right of player, hitting player center
                this.arrowStartX = this.PLAYER_X + 50; // Above and to the right of player
                this.arrowStartY = this.PLAYER_Y - 60;
                this.arrowTargetX = this.PLAYER_X - 20; // Player center
                this.arrowTargetY = this.PLAYER_Y - 5;
                this.arrowX = this.arrowStartX;
                this.arrowY = this.arrowStartY;
              }
            }, 1300);
          } else {
            // Trigger enemy attack animation for regular replay damage
            if (this.loadedAssets['attackSprites'] && !this.isEnemyAttacking) {
              this.isEnemyAttacking = true;
              this.enemyAttackAnimationFrame = 0;
              this.enemyAttackAnimationTimer = 0;
            }

            // Play alternating player attack sound for enemy attacks in gauntlet mode
            if (this.currentReplayAttackSprite === 1) {
              if (this.playerAttackSound1 && this.windowHasFocus && !this.settings.muted) {
                this.playerAttackSound1.volume = this.settings.sfxVolume;
                this.playerAttackSound1.currentTime = 0;
                this.playerAttackSound1.play().catch(() => {});
              }
              this.currentReplayAttackSprite = 2;
            } else {
              if (this.playerAttackSound2 && this.windowHasFocus && !this.settings.muted) {
                this.playerAttackSound2.volume = this.settings.sfxVolume;
                this.playerAttackSound2.currentTime = 0;
                this.playerAttackSound2.play().catch(() => {});
              }
              this.currentReplayAttackSprite = 1;
            }
          }
        }
        break;

      case 'scramble':
        // In gauntlet mode, enemy scrambles only play sound - they don't scramble the board or reduce player scrambles
        // Don't increment currentScrambleSeedIndex so player can use all available seeds
        if (this.scrambleSound && this.windowHasFocus && !this.settings.muted) {
          this.scrambleSound.currentTime = 0;
          this.scrambleSound.play().catch(() => {});
        }
        break;

      case 'healing':
        if (action.amount && action.isAssist) {
          // In gauntlet mode, healing helps the enemy
          this.isEnemyHealing = true;

          // Create healing text above the enemy position
          this.damageTexts.push({
            x: this.ENEMY_X + 20,
            y: this.ENEMY_Y - 30,
            value: action.amount,
            lifetime: 0,
            maxLifetime: 500,
            type: 'enemy',
            isHealing: true,
          });

          // Play heal sound effect at 20% volume
          if (this.healSound && this.windowHasFocus && !this.settings.muted) {
            this.healSound.volume = 0.2; // 20% volume
            this.healSound.currentTime = 0; // Reset to beginning
            this.healSound.play().catch(() => {}); // Ignore play errors
          }

          // Trigger monk healing animation at enemy position
          if (this.loadedAssets['monkSprite'] && !this.isMonkAnimationActive) {
            this.isMonkAnimationActive = true;
            this.monkAnimationFrame = 0;
            this.monkAnimationTimer = 0;
            this.monkAnimationOpacity = 0;

            // Also start heal effect animation
            this.isHealEffectActive = true;
            this.healEffectFrame = 0;
          }

          // Delay the actual healing to match monk animation timing (after fade in)
          setTimeout(() => {
            this.enemyHealth += action.amount!; // Allow over-healing beyond maximum health
          }, 1000); // Delay by 1000ms so heal happens when monk is fully visible
        }
        break;
    }
  }

  /**
   * Main render method that delegates to state-specific renderers.
   * Each game state has its own rendering logic for optimal performance.
   */
  private render() {
    // Note: Each render method now sets its own background, so no global clear needed

    // Ensure BGM is playing during gameplay, options, and leaderboard
    if (
      (this.currentState === GameState.PLAYING ||
        this.currentState === GameState.OPTIONS ||
        this.currentState === GameState.LEADERBOARD) &&
      this.bgmAudio &&
      this.bgmAudio.paused &&
      !this.settings.muted
    ) {
      this.bgmAudio.play().catch(() => {
        // If play fails, it will be retried on next render
      });
    }

    switch (this.currentState) {
      case GameState.LOADING:
        this.renderLoading();
        break;
      case GameState.MENU:
        this.renderMenu();
        break;
      case GameState.PLAYING:
        this.renderGame();
        break;
      case GameState.OPTIONS:
        this.renderOptions();
        break;
      case GameState.GAME_OVER:
        this.renderGameOver();
        break;
      case GameState.CHOOSE_UPGRADE:
        this.renderChooseUpgrade();
        break;
      case GameState.LEADERBOARD:
        this.renderLeaderboard();
        break;
      case GameState.LEADERBOARD_NAME_INPUT:
        this.renderLeaderboardNameInput();
        break;
      case GameState.GAUNTLET_WIN:
        this.renderGauntletWin();
        break;
    }
  }

  private renderGame() {
    // Background - change to pink when health is at 20% or lower
    const backgroundColor =
      this.playerHealth <= 20 ? this.LOW_HEALTH_BACKGROUND_COLOR : this.BACKGROUND_COLOR;
    this.ctx.fillStyle = backgroundColor;
    this.ctx.fillRect(0, 0, this.CANVAS_SIZE, this.CANVAS_SIZE + this.CANVAS_UI_HEIGHT);

    // Draw grid
    this.drawGrid();

    // Draw scramble animation
    if (this.isScrambling && this.scrambleAnimation.length > 0) {
      this.drawScrambleAnimation();
    }

    // Draw selection
    if (this.isSelecting) {
      this.drawSelection();
    }

    // Draw UI
    this.drawUI();

    // Draw monk animation
    if (this.isMonkAnimationActive && this.loadedAssets['monkSprite'] && this.monkSprite.complete) {
      this.drawMonkAnimation();
    }

    // Draw heal effect animation (on top of player)
    if (
      this.isHealEffectActive &&
      this.loadedAssets['healEffectSprite'] &&
      this.healEffectSprite.complete
    ) {
      this.drawHealEffectAnimation();
    }

    // Draw archer shoot animation
    if (
      this.isArcherShootActive &&
      this.loadedAssets['archerShootSprite'] &&
      this.archerShootSprite.complete
    ) {
      this.drawArcherShootAnimation();
    }

    // Draw arrow animation
    if (this.isArrowActive && this.loadedAssets['arrowSprite'] && this.arrowSprite.complete) {
      this.drawArrowAnimation();
    }

    // Draw damage texts
    this.drawDamageTexts();
  }

  private renderMenu() {
    // Background
    this.ctx.fillStyle = this.BACKGROUND_COLOR;
    this.ctx.fillRect(0, 0, this.CANVAS_SIZE, this.CANVAS_SIZE + this.CANVAS_UI_HEIGHT);

    // Title ribbon banner
    if (this.loadedAssets['ribbonSprites'] && this.ribbonYellow.complete) {
      this.drawRibbon(this.ribbonYellow, this.CANVAS_SIZE / 2, 65, 450, 130, 'Number Crunch');
    } else {
      // Fallback text if ribbon not loaded
      this.ctx.fillStyle = '#1976d2';
      this.ctx.font = `bold 32px ${this.PRIMARY_FONT}`;
      this.ctx.textAlign = 'center';
      this.ctx.fillText('Number Crunch', this.CANVAS_SIZE / 2, 80);
    }

    // Subtitle
    this.ctx.font = `18px ${this.PRIMARY_FONT}`;
    this.ctx.fillStyle = '#424242';
    this.ctx.fillText('Match numbers to defeat enemies!', this.CANVAS_SIZE / 2, 125);

    // Draw buttons
    // Draw Campaign ribbon banner (clickable) - red
    if (this.loadedAssets['ribbonSprites'] && this.ribbonRed.complete) {
      this.drawRibbon(
        this.ribbonRed,
        this.MENU_PLAY_BUTTON.x,
        this.MENU_PLAY_BUTTON.y + 5,
        300,
        70,
        'Campaign',
      );
    } else {
      this.drawButton(
        'Campaign',
        this.MENU_PLAY_BUTTON.x,
        this.MENU_PLAY_BUTTON.y,
        this.MENU_PLAY_BUTTON.width,
        this.MENU_PLAY_BUTTON.height,
        '#4CAF50',
        '#45a049',
      );
    }
    // Draw Gauntlet ribbon banner
    if (this.loadedAssets['ribbonSprites'] && this.ribbonBlue.complete) {
      this.drawRibbon(
        this.ribbonBlue,
        this.MENU_GAUNTLET_BUTTON.x,
        this.MENU_GAUNTLET_BUTTON.y + 5,
        300,
        70,
        'Gauntlet',
      );
    } else {
      this.drawButton(
        'Gauntlet',
        this.MENU_GAUNTLET_BUTTON.x,
        this.MENU_GAUNTLET_BUTTON.y,
        this.MENU_GAUNTLET_BUTTON.width,
        this.MENU_GAUNTLET_BUTTON.height,
        '#2196F3',
        '#1976D2',
      );
    }
    // Draw Options ribbon banner (clickable)
    if (this.loadedAssets['ribbonSprites'] && this.ribbonYellow.complete) {
      this.drawRibbon(
        this.ribbonYellow,
        this.MENU_OPTIONS_BUTTON.x,
        this.MENU_OPTIONS_BUTTON.y + 5,
        300,
        70,
        'Options',
      );
    } else {
      this.drawButton(
        'Options',
        this.MENU_OPTIONS_BUTTON.x,
        this.MENU_OPTIONS_BUTTON.y,
        this.MENU_OPTIONS_BUTTON.width,
        this.MENU_OPTIONS_BUTTON.height,
        '#2196F3',
        '#1976D2',
      );
    }
    // Draw Leaderboard ribbon banner (clickable) - purple
    if (this.loadedAssets['ribbonSprites'] && this.ribbonPurple.complete) {
      this.drawRibbon(
        this.ribbonPurple,
        this.MENU_LEADERBOARD_BUTTON.x,
        this.MENU_LEADERBOARD_BUTTON.y + 5,
        300,
        70,
        'Leaderboard',
      );
    } else {
      this.drawButton(
        'Leaderboard',
        this.MENU_LEADERBOARD_BUTTON.x,
        this.MENU_LEADERBOARD_BUTTON.y,
        this.MENU_LEADERBOARD_BUTTON.width,
        this.MENU_LEADERBOARD_BUTTON.height,
        '#FF9800',
        '#F57C00',
      );
    }

    // Draw idle animations under the leaderboard button
    const characterY = this.MENU_LEADERBOARD_BUTTON.y + 80; // Position below the leaderboard button
    const playerX = this.CANVAS_SIZE / 2 - 40; // Left side, closer to center
    const enemyX = this.CANVAS_SIZE / 2 + 40; // Right side, closer to center

    // Draw player idle animation (flipped in gauntlet mode)
    if (this.loadedAssets['playerSprite'] && this.playerSprite && this.playerSprite.complete) {
      const frameWidth = this.SPRITE_FRAME_WIDTH;
      const frameHeight = this.SPRITE_FRAME_HEIGHT;
      const scaledWidth = frameWidth * this.SPRITE_SCALE;
      const scaledHeight = frameHeight * this.SPRITE_SCALE;

      if (this.isGauntletMode) {
        // Save context for flipping
        this.ctx.save();

        // Flip horizontally for gauntlet mode (player faces left)
        this.ctx.scale(-1, 1);
        this.ctx.drawImage(
          this.playerSprite,
          this.animationFrame * frameWidth, // source x
          0, // source y (idle animation is at top)
          frameWidth, // source width
          frameHeight, // source height
          -playerX - scaledWidth / 2, // destination x (flipped, so negate x and adjust)
          characterY - scaledHeight / 2, // destination y (centered)
          scaledWidth, // destination width
          scaledHeight, // destination height
        );

        // Restore context
        this.ctx.restore();
      } else {
        this.ctx.drawImage(
          this.playerSprite,
          this.animationFrame * frameWidth, // source x
          0, // source y (idle animation is at top)
          frameWidth, // source width
          frameHeight, // source height
          playerX - scaledWidth / 2, // destination x (centered)
          characterY - scaledHeight / 2, // destination y (centered)
          scaledWidth, // destination width
          scaledHeight, // destination height
        );
      }
    }

    // Draw enemy - use enemy sprite in menu
    if (this.loadedAssets['enemySprite'] && this.enemySprite && this.enemySprite.complete) {
      const frameWidth = this.SPRITE_FRAME_WIDTH;
      const frameHeight = this.SPRITE_FRAME_HEIGHT;
      const scaledWidth = frameWidth * this.SPRITE_SCALE;
      const scaledHeight = frameHeight * this.SPRITE_SCALE;

      // Save context for flipping
      this.ctx.save();

      // Always flip horizontally for enemy (faces left)
      this.ctx.scale(-1, 1);
      this.ctx.drawImage(
        this.enemySprite,
        this.enemyAnimationFrame * frameWidth, // source x
        0, // source y (idle animation is at top)
        frameWidth, // source width
        frameHeight, // source height
        -enemyX - scaledWidth / 2, // destination x (flipped, so negate x and adjust)
        characterY - scaledHeight / 2, // destination y (centered)
        scaledWidth, // destination width
        scaledHeight, // destination height
      );

      // Restore context
      this.ctx.restore();
    }
  }

  private renderLoading() {
    // Background
    this.ctx.fillStyle = this.BACKGROUND_COLOR;
    this.ctx.fillRect(0, 0, this.CANVAS_SIZE, this.CANVAS_SIZE + this.CANVAS_UI_HEIGHT);

    // Loading text
    this.ctx.fillStyle = '#1976d2';
    this.ctx.font = `bold 28px ${this.PRIMARY_FONT}`;
    this.ctx.textAlign = 'center';
    this.ctx.fillText('Loading...', this.CANVAS_SIZE / 2, this.CANVAS_SIZE / 2 - 20);

    // Progress bar background
    this.ctx.fillStyle = '#e0e0e0';
    this.ctx.fillRect(this.CANVAS_SIZE / 2 - 100, this.CANVAS_SIZE / 2 + 10, 200, 20);

    // Progress bar fill
    this.ctx.fillStyle = '#4CAF50';
    this.ctx.fillRect(
      this.CANVAS_SIZE / 2 - 100,
      this.CANVAS_SIZE / 2 + 10,
      (this.loadingProgress / 100) * 200,
      20,
    );

    // Progress text
    this.ctx.fillStyle = '#333';
    this.ctx.font = `16px ${this.PRIMARY_FONT}`;
    this.ctx.fillText(
      `${Math.round(this.loadingProgress)}%`,
      this.CANVAS_SIZE / 2,
      this.CANVAS_SIZE / 2 + 45,
    );
  }

  private renderOptions() {
    // Background
    this.ctx.fillStyle = this.BACKGROUND_COLOR;
    this.ctx.fillRect(0, 0, this.CANVAS_SIZE, this.CANVAS_SIZE + this.CANVAS_UI_HEIGHT);

    // Title ribbon
    if (this.loadedAssets['ribbonSprites'] && this.ribbonYellow.complete) {
      this.drawRibbon(this.ribbonYellow, this.CANVAS_SIZE / 2, 45, 350, 80, 'Options');
    } else {
      // Fallback text if ribbon not loaded
      this.ctx.fillStyle = '#1976d2';
      this.ctx.font = `bold 28px ${this.PRIMARY_FONT}`;
      this.ctx.textAlign = 'center';
      this.ctx.fillText('Options', this.CANVAS_SIZE / 2, 60);
    }

    // Draw volume sliders
    this.drawSlider('BGM Volume', this.CANVAS_SIZE / 2, 120, 200, 20, this.settings.bgmVolume);
    this.drawSlider('SFX Volume', this.CANVAS_SIZE / 2, 180, 200, 20, this.settings.sfxVolume);

    // Draw difficulty ribbons
    if (
      this.loadedAssets['ribbonSprites'] &&
      (this.settings.difficulty === 'easy' ? this.ribbonRed.complete : this.ribbonBlue.complete)
    ) {
      this.drawRibbon(
        this.settings.difficulty === 'easy' ? this.ribbonRed : this.ribbonBlue,
        this.OPTIONS_EASY_BUTTON.x,
        this.OPTIONS_EASY_BUTTON.y + 5,
        200,
        50,
        'Easy',
      );
    } else {
      this.drawButton(
        'Easy',
        this.OPTIONS_EASY_BUTTON.x,
        this.OPTIONS_EASY_BUTTON.y,
        this.OPTIONS_EASY_BUTTON.width,
        this.OPTIONS_EASY_BUTTON.height,
        this.settings.difficulty === 'easy' ? '#FF9800' : '#757575',
        this.settings.difficulty === 'easy' ? '#F57C00' : '#616161',
      );
    }

    if (
      this.loadedAssets['ribbonSprites'] &&
      (this.settings.difficulty === 'normal' ? this.ribbonRed.complete : this.ribbonBlue.complete)
    ) {
      this.drawRibbon(
        this.settings.difficulty === 'normal' ? this.ribbonRed : this.ribbonBlue,
        this.OPTIONS_NORMAL_BUTTON.x,
        this.OPTIONS_NORMAL_BUTTON.y + 5,
        200,
        50,
        'Normal',
      );
    } else {
      this.drawButton(
        'Normal',
        this.OPTIONS_NORMAL_BUTTON.x,
        this.OPTIONS_NORMAL_BUTTON.y,
        this.OPTIONS_NORMAL_BUTTON.width,
        this.OPTIONS_NORMAL_BUTTON.height,
        this.settings.difficulty === 'normal' ? '#FF9800' : '#757575',
        this.settings.difficulty === 'normal' ? '#F57C00' : '#616161',
      );
    }

    if (
      this.loadedAssets['ribbonSprites'] &&
      (this.settings.difficulty === 'hard' ? this.ribbonRed.complete : this.ribbonBlue.complete)
    ) {
      this.drawRibbon(
        this.settings.difficulty === 'hard' ? this.ribbonRed : this.ribbonBlue,
        this.OPTIONS_HARD_BUTTON.x,
        this.OPTIONS_HARD_BUTTON.y + 5,
        200,
        50,
        'Hard',
      );
    } else {
      this.drawButton(
        'Hard',
        this.OPTIONS_HARD_BUTTON.x,
        this.OPTIONS_HARD_BUTTON.y,
        this.OPTIONS_HARD_BUTTON.width,
        this.OPTIONS_HARD_BUTTON.height,
        this.settings.difficulty === 'hard' ? '#FF9800' : '#757575',
        this.settings.difficulty === 'hard' ? '#F57C00' : '#616161',
      );
    }

    // Draw back button ribbon
    if (this.loadedAssets['ribbonSprites'] && this.ribbonPurple.complete) {
      this.drawRibbon(
        this.ribbonPurple,
        this.OPTIONS_BACK_BUTTON.x,
        this.OPTIONS_BACK_BUTTON.y + 5,
        250,
        60,
        'Back',
      );
    } else {
      this.drawButton(
        'Back',
        this.OPTIONS_BACK_BUTTON.x,
        this.OPTIONS_BACK_BUTTON.y,
        this.OPTIONS_BACK_BUTTON.width,
        this.OPTIONS_BACK_BUTTON.height,
        '#9C27B0',
        '#7B1FA2',
      );
    }
  }

  private drawButton(
    text: string,
    x: number,
    y: number,
    width: number,
    height: number,
    color: string,
    hoverColor: string,
  ) {
    // Button background
    this.ctx.fillStyle = color;
    this.ctx.fillRect(x - width / 2, y - height / 2, width, height);

    // Button border
    this.ctx.strokeStyle = '#ffffff';
    this.ctx.lineWidth = 2;
    this.ctx.strokeRect(x - width / 2, y - height / 2, width, height);

    // Button text
    this.ctx.fillStyle = '#ffffff';
    this.ctx.font = `bold 16px ${this.PRIMARY_FONT}`;
    this.ctx.textAlign = 'center';
    this.ctx.fillText(text, x, y + 6);
  }

  private drawRibbon(
    ribbonImage: HTMLImageElement,
    x: number,
    y: number,
    totalWidth: number,
    height: number = 150,
    text?: string,
  ) {
    if (ribbonImage && ribbonImage.complete) {
      const sectionWidth = 150; // Each section is 150x150
      const sectionHeight = 150; // Full height of sprite sheet sections
      const leftX = x + 10 - totalWidth / 2; // Left edge of ribbon
      const topY = y - height / 2;

      // Calculate scale factor to fit the ribbon in the available space
      const minSections = 3; // Always use at least left + middle + right
      const minWidth = sectionWidth * minSections; // 450px minimum
      const scale = Math.min(totalWidth / minWidth, height / sectionHeight);
      const scaledSectionWidth = sectionWidth * scale;
      const scaledHeight = sectionHeight * scale;

      // Draw left section
      this.ctx.drawImage(
        ribbonImage,
        0, // source x (left section)
        0, // source y
        sectionWidth, // source width
        sectionHeight, // source height
        leftX, // destination x
        topY, // destination y
        scaledSectionWidth, // destination width
        scaledHeight, // destination height
      );

      // Calculate how many middle sections can fit
      const gapSize = 30; // 30px gap that needs to be filled
      const scaledGapSize = gapSize * scale;
      const remainingWidth = totalWidth - scaledSectionWidth * 2; // Subtract left and right
      const effectiveMiddleWidth = 63 * scale; // 64 pixels is the width of the middle section that is not transparent

      // Calculate right section position to avoid overlap
      const rightOverlap = 30; // 30px overlap to cover the last section's right gap
      const rightX = leftX + totalWidth - scaledSectionWidth - rightOverlap * scale;

      const middleSections = Math.max(
        0,
        Math.ceil((remainingWidth + scaledGapSize) / effectiveMiddleWidth),
      );

      // Draw middle sections (overlapping to fill transparent gaps)
      for (let i = 0; i < middleSections; i++) {
        const overlap = 65; // 60px overlap for first middle (left 30px + middle 30px gaps), 30px for subsequent
        const middleX = leftX + scaledSectionWidth - overlap * scale + i * effectiveMiddleWidth;

        // Calculate if this middle section would overlap with the right section
        const middleEndX = middleX + scaledSectionWidth;
        const rightStartX = rightX;
        const allowedOverlap = rightOverlap * scale; // Allow the intended overlap

        if (middleEndX > rightStartX + allowedOverlap) {
          // Middle section overlaps too much with right section, clip it
          const clipWidth = rightStartX + allowedOverlap - middleX;
          if (clipWidth > 0) {
            // Calculate source clipping to maintain aspect ratio
            const sourceClipRatio = clipWidth / scaledSectionWidth;
            const sourceClipWidth = sectionWidth * sourceClipRatio;

            this.ctx.drawImage(
              ribbonImage,
              sectionWidth, // source x (middle section)
              0, // source y
              sourceClipWidth, // source width (clipped)
              sectionHeight, // source height
              middleX, // destination x
              topY, // destination y
              clipWidth, // destination width (clipped)
              scaledHeight, // destination height
            );
          }
        } else {
          // No excessive overlap, draw full middle section
          this.ctx.drawImage(
            ribbonImage,
            sectionWidth, // source x (middle section)
            0, // source y
            sectionWidth, // source width
            sectionHeight, // source height
            middleX, // destination x (overlapping transparent areas)
            topY, // destination y
            scaledSectionWidth, // destination width
            scaledHeight, // destination height
          );
        }
      }

      // Draw right section
      this.ctx.drawImage(
        ribbonImage,
        sectionWidth * 2, // source x (right section)
        0, // source y
        sectionWidth, // source width
        sectionHeight, // source height
        rightX, // destination x
        topY, // destination y
        scaledSectionWidth, // destination width
        scaledHeight, // destination height
      );
    }

    // Draw text on top of the ribbon if provided
    if (text) {
      const baseFontSize = Math.floor(height * 0.25);
      const widthBasedFontSize = Math.floor((totalWidth - 1900) * 0.25);
      const fontSize = Math.max(baseFontSize, widthBasedFontSize);
      this.ctx.fillStyle = '#2e333dff';
      this.ctx.font = `bold ${fontSize}px ${this.PRIMARY_FONT}`;
      this.ctx.textAlign = 'center';

      // Split text into lines
      const lines = text.split(' ');
      const lineHeight = fontSize * 0.9;
      const totalTextHeight = lines.length * lineHeight;
      const startY = y - (totalTextHeight - lineHeight) / 2;

      lines.forEach((line, index) => {
        const lineY = startY + index * lineHeight;
        this.ctx.fillText(line, x, lineY);
      });
    }
  }

  private drawSlider(
    label: string,
    x: number,
    y: number,
    width: number,
    height: number,
    value: number,
    min: number = 0,
    max: number = 1,
  ) {
    // Slider track
    this.ctx.fillStyle = '#e0e0e0';
    this.ctx.fillRect(x - width / 2, y - height / 2, width, height);

    // Slider fill
    const fillWidth = (value / max) * width;
    this.ctx.fillStyle = '#4CAF50';
    this.ctx.fillRect(x - width / 2, y - height / 2, fillWidth, height);

    // Slider handle
    const handleX = x - width / 2 + fillWidth;
    this.ctx.fillStyle = '#ffffff';
    this.ctx.fillRect(handleX - 5, y - height / 2 - 5, 10, height + 10);
    this.ctx.strokeStyle = '#333';
    this.ctx.lineWidth = 2;
    this.ctx.strokeRect(handleX - 5, y - height / 2 - 5, 10, height + 10);

    // Label
    this.ctx.fillStyle = '#333';
    this.ctx.font = `16px ${this.PRIMARY_FONT}`;
    this.ctx.textAlign = 'center';
    this.ctx.fillText(`${label}: ${Math.round(value * 100)}%`, x, y - 25);
  }

  private renderGameOver() {
    // Background
    this.ctx.fillStyle = this.BACKGROUND_COLOR;
    this.ctx.fillRect(0, 0, this.CANVAS_SIZE, this.CANVAS_SIZE + this.CANVAS_UI_HEIGHT);

    // Game Over text - larger and more prominent
    this.ctx.fillStyle = '#c62828';
    this.ctx.font = `bold 48px ${this.PRIMARY_FONT}`;
    this.ctx.textAlign = 'center';
    this.ctx.fillText('GAME OVER', this.CANVAS_SIZE / 2, 120);

    // Subtitle
    this.ctx.font = `24px ${this.PRIMARY_FONT}`;
    this.ctx.fillStyle = '#c62828';
    this.ctx.fillText('Better luck next time!', this.CANVAS_SIZE / 2, 160);

    // Final score with difficulty multiplier
    const difficultyMultiplier = this.getDifficultyMultiplier();
    const finalScore = Math.round(this.score * difficultyMultiplier);
    this.ctx.fillStyle = '#c62828';
    this.ctx.font = `20px ${this.PRIMARY_FONT}`;
    this.ctx.fillText(`Final Score: ${finalScore}`, this.CANVAS_SIZE / 2, 200);
    this.ctx.fillText(`Level Reached: ${this.level}`, this.CANVAS_SIZE / 2, 230);

    // Draw buttons
    this.drawButton(
      'Play Again',
      this.GAME_OVER_PLAY_AGAIN_BUTTON.x,
      this.GAME_OVER_PLAY_AGAIN_BUTTON.y,
      this.GAME_OVER_PLAY_AGAIN_BUTTON.width,
      this.GAME_OVER_PLAY_AGAIN_BUTTON.height,
      '#4CAF50',
      '#45a049',
    );
    this.drawButton(
      'Main Menu',
      this.GAME_OVER_MAIN_MENU_BUTTON.x,
      this.GAME_OVER_MAIN_MENU_BUTTON.y,
      this.GAME_OVER_MAIN_MENU_BUTTON.width,
      this.GAME_OVER_MAIN_MENU_BUTTON.height,
      '#2196F3',
      '#1976D2',
    );
  }

  private async handleGameOverLeaderboard() {
    const difficultyMultiplier = this.getDifficultyMultiplier();
    const finalScore = Math.round(this.score * difficultyMultiplier);

    try {
      const topEntries = await this.numberCrunchService.getTopEntries(10);
      const qualifies =
        topEntries.length < 10 || finalScore > (topEntries[topEntries.length - 1]?.score || 0);

      if (qualifies) {
        // Store the score and show name input popup
        this.pendingLeaderboardScore = finalScore;
        this.leaderboardNameInput = '';
        this.leaderboardSessionId = this.sessionId; // Store session ID for replay updates
        this.isLeaderboardInputFocused = true; // Auto-focus the input
        this.currentState = GameState.LEADERBOARD_NAME_INPUT;
      }
    } catch (error) {
      console.error('Error handling leaderboard:', error);
    }
  }

  private renderGauntletWin() {
    // Background
    this.ctx.fillStyle = this.BACKGROUND_COLOR;
    this.ctx.fillRect(0, 0, this.CANVAS_SIZE, this.CANVAS_SIZE + this.CANVAS_UI_HEIGHT);

    // Congratulations banner - use smaller text
    if (this.loadedAssets['ribbonSprites'] && this.ribbonYellow.complete) {
      this.drawRibbon(this.ribbonYellow, this.CANVAS_SIZE / 2, 80, 450, 130, 'Congrats!');
    } else {
      // Fallback text if ribbon not loaded
      this.ctx.fillStyle = '#1976d2';
      this.ctx.font = `bold 28px ${this.PRIMARY_FONT}`;
      this.ctx.textAlign = 'center';
      this.ctx.fillText('Congrats!', this.CANVAS_SIZE / 2, 90);
    }

    // Subtitle - split into two lines
    this.ctx.font = `20px ${this.PRIMARY_FONT}`;
    this.ctx.fillStyle = '#424242';
    this.ctx.fillText('You defeated 5 enemies', this.CANVAS_SIZE / 2, 140);
    this.ctx.fillText('in Gauntlet mode!', this.CANVAS_SIZE / 2, 165);

    // Draw player sprite
    if (this.loadedAssets['playerSprite'] && this.playerSprite && this.playerSprite.complete) {
      const frameWidth = this.SPRITE_FRAME_WIDTH;
      const frameHeight = this.SPRITE_FRAME_HEIGHT;
      const scaledWidth = frameWidth * this.SPRITE_SCALE;
      const scaledHeight = frameHeight * this.SPRITE_SCALE;

      this.ctx.drawImage(
        this.playerSprite,
        this.animationFrame * frameWidth, // source x
        0, // source y (idle animation)
        frameWidth, // source width
        frameHeight, // source height
        this.CANVAS_SIZE / 2 - scaledWidth / 2, // destination x (centered)
        200, // destination y
        scaledWidth, // destination width
        scaledHeight, // destination height
      );
    }

    // Draw Return to Menu button
    this.drawButton('Return to Menu', this.CANVAS_SIZE / 2, 320, 200, 50, '#2196F3', '#1976D2');

    // Render confetti particles
    this.renderConfetti();
  }

  private renderChooseUpgrade() {
    // Background - use consistent light blue
    this.ctx.fillStyle = this.BACKGROUND_COLOR;
    this.ctx.fillRect(0, 0, this.CANVAS_SIZE, this.CANVAS_SIZE + this.CANVAS_UI_HEIGHT);

    // Victory text - dark blue for readability
    this.ctx.fillStyle = '#1976d2';
    this.ctx.font = `bold 32px ${this.PRIMARY_FONT}`;
    this.ctx.textAlign = 'center';
    this.ctx.fillText('Level Complete!', this.CANVAS_SIZE / 2, 80);

    // Level and target info - show NEXT level and target
    this.ctx.font = `20px ${this.PRIMARY_FONT}`;
    this.ctx.fillStyle = '#424242';
    const nextLevel = this.level + 1;
    this.ctx.fillText(`Next Level: ${nextLevel}`, this.CANVAS_SIZE / 2, 110);
    this.ctx.fillText(`Next Target: ${this.nextTarget}`, this.CANVAS_SIZE / 2, 135);

    // Upgrade choice text
    this.ctx.font = `18px ${this.PRIMARY_FONT}`;
    this.ctx.fillStyle = '#424242';
    this.ctx.fillText('Choose an Upgrade', this.CANVAS_SIZE / 2, 165);

    // Draw buttons
    this.drawButton(
      `Health`,
      this.CHOOSE_UPGRADE_HEALTH_BUTTON.x,
      this.CHOOSE_UPGRADE_HEALTH_BUTTON.y,
      this.CHOOSE_UPGRADE_HEALTH_BUTTON.width,
      this.CHOOSE_UPGRADE_HEALTH_BUTTON.height,
      '#FF9800',
      '#F57C00',
    );

    this.drawButton(
      `Damage`,
      this.CHOOSE_UPGRADE_DAMAGE_BUTTON.x,
      this.CHOOSE_UPGRADE_DAMAGE_BUTTON.y,
      this.CHOOSE_UPGRADE_DAMAGE_BUTTON.width,
      this.CHOOSE_UPGRADE_DAMAGE_BUTTON.height,
      '#FF5722',
      '#D84315',
    );

    this.drawButton(
      `Assist`,
      this.CHOOSE_UPGRADE_ASSIST_BUTTON.x,
      this.CHOOSE_UPGRADE_ASSIST_BUTTON.y,
      this.CHOOSE_UPGRADE_ASSIST_BUTTON.width,
      this.CHOOSE_UPGRADE_ASSIST_BUTTON.height,
      '#D4AF37',
      '#B8860B',
    );

    // Draw running animation at bottom center
    if (this.loadedAssets['runningSprite'] && this.runningSprite.complete) {
      const frameWidth = this.SPRITE_FRAME_WIDTH;
      const frameHeight = this.SPRITE_FRAME_HEIGHT;
      const scaledWidth = frameWidth * this.SPRITE_SCALE;
      const scaledHeight = frameHeight * this.SPRITE_SCALE;

      this.ctx.drawImage(
        this.runningSprite,
        this.runningAnimationFrame * frameWidth, // source x
        0, // source y
        frameWidth, // source width
        frameHeight, // source height
        this.CANVAS_SIZE / 2 - scaledWidth / 2, // destination x (centered)
        (this.CHOOSE_UPGRADE_DAMAGE_BUTTON.y +
          this.CHOOSE_UPGRADE_DAMAGE_BUTTON.height / 2 +
          (this.CANVAS_SIZE + this.CANVAS_UI_HEIGHT)) /
          2 -
          scaledHeight / 2, // destination y (halfway between bottom of last button and bottom of screen)
        scaledWidth, // destination width
        scaledHeight, // destination height
      );
    }
  }

  private getAvatarIndex(date: Date | any): number {
    // Handle Firestore Timestamp objects
    let dateObj: Date;
    if (date && typeof date.toDate === 'function') {
      // Firestore Timestamp
      dateObj = date.toDate();
    } else if (date instanceof Date) {
      // JavaScript Date
      dateObj = date;
    } else {
      // Fallback to current date if invalid
      dateObj = new Date();
    }

    // Ensure we have a valid date
    if (isNaN(dateObj.getTime())) {
      dateObj = new Date();
    }

    // Create a simple hash from the date string to ensure consistent avatar assignment
    const dateString = dateObj.toISOString();
    let hash = 0;
    for (let i = 0; i < dateString.length; i++) {
      hash = (hash << 5) - hash + dateString.charCodeAt(i);
      hash = hash & hash; // Convert to 32-bit integer
    }
    return Math.abs(hash) % 4; // Return 0-3 for the 4 avatars
  }

  private async loadLeaderboard() {
    this.isLoadingLeaderboard = true;
    try {
      // Check if leaderboard is available
      this.isLeaderboardAvailable = await this.numberCrunchService.isAvailable();
      if (this.isLeaderboardAvailable) {
        this.leaderboardEntries = await this.numberCrunchService.getTopEntries(10);
      } else {
        this.leaderboardEntries = [];
      }
    } catch (error) {
      console.warn('Leaderboard unavailable:', error);
      this.isLeaderboardAvailable = false;
      this.leaderboardEntries = [];
    } finally {
      this.isLoadingLeaderboard = false;
    }
  }

  private renderLeaderboard() {
    // Background
    this.ctx.fillStyle = this.BACKGROUND_COLOR;
    this.ctx.fillRect(0, 0, this.CANVAS_SIZE, this.CANVAS_SIZE + this.CANVAS_UI_HEIGHT);

    // Title ribbon
    if (this.loadedAssets['ribbonSprites'] && this.ribbonYellow.complete) {
      this.drawRibbon(this.ribbonYellow, this.CANVAS_SIZE / 2, 40, 350, 80, 'Leaderboard');
    } else {
      // Fallback text if ribbon not loaded
      this.ctx.fillStyle = '#1976d2';
      this.ctx.font = `bold 28px ${this.PRIMARY_FONT}`;
      this.ctx.textAlign = 'center';
      this.ctx.fillText('Leaderboard', this.CANVAS_SIZE / 2, 60);
    }

    // Back button ribbon
    if (this.loadedAssets['ribbonSprites'] && this.ribbonPurple.complete) {
      this.drawRibbon(
        this.ribbonPurple,
        this.LEADERBOARD_BACK_BUTTON.x,
        this.LEADERBOARD_BACK_BUTTON.y + 5,
        250,
        60,
        'Back',
      );
    } else {
      // Fallback button if ribbon not loaded
      this.drawButton(
        'Back',
        this.LEADERBOARD_BACK_BUTTON.x,
        this.LEADERBOARD_BACK_BUTTON.y,
        this.LEADERBOARD_BACK_BUTTON.width,
        this.LEADERBOARD_BACK_BUTTON.height,
        '#2196F3',
        '#1976D2',
      );
    }

    if (this.isLoadingLeaderboard) {
      this.ctx.fillStyle = '#424242';
      this.ctx.font = `20px ${this.PRIMARY_FONT}`;
      this.ctx.fillText('Loading...', this.CANVAS_SIZE / 2, 100);
      return;
    }

    if (!this.isLeaderboardAvailable) {
      this.ctx.fillStyle = '#ff6b6b';
      this.ctx.font = `18px ${this.PRIMARY_FONT}`;
      this.ctx.fillText('Leaderboard Unavailable', this.CANVAS_SIZE / 2, 100);
      this.ctx.fillStyle = '#666';
      this.ctx.font = `14px ${this.PRIMARY_FONT}`;
      this.ctx.fillText('Please disable ad blocker', this.CANVAS_SIZE / 2, 125);
      this.ctx.fillText('or privacy extensions', this.CANVAS_SIZE / 2, 145);
      return;
    }

    if (this.leaderboardEntries.length === 0) {
      this.ctx.fillStyle = '#424242';
      this.ctx.font = `20px ${this.PRIMARY_FONT}`;
      this.ctx.fillText('No scores yet!', this.CANVAS_SIZE / 2, 100);
      this.ctx.fillText('Be the first to play!', this.CANVAS_SIZE / 2, 130);
    } else {
      // Headers
      this.ctx.fillStyle = '#333';
      this.ctx.font = `bold 16px ${this.PRIMARY_FONT}`;
      this.ctx.textAlign = 'left';
      this.ctx.fillText('Rank', 30, 80);
      this.ctx.fillText('Name', 100, 80);
      this.ctx.fillText('Score', 200, 80);
      this.ctx.fillText('Lvl', 280, 80);
      this.ctx.fillText('Diff', 320, 80);

      // Entries
      this.ctx.font = `16px ${this.PRIMARY_FONT}`;
      this.leaderboardEntries.forEach((entry, index) => {
        const y = 110 + index * 35;
        const avatarIndex = this.getAvatarIndex(entry.date);

        // Draw avatar
        if (
          this.loadedAssets['avatarSprites'] &&
          this.avatarSprites[avatarIndex] &&
          this.avatarSprites[avatarIndex].complete
        ) {
          this.ctx.drawImage(this.avatarSprites[avatarIndex], 30, y - 20, 30, 30);
        }

        this.ctx.fillStyle = index < 3 ? '#FF9800' : '#424242'; // Gold for top 3
        this.ctx.fillText(`${index + 1}`, 60, y);
        this.ctx.fillText(entry.name || 'Anonymous', 100, y);
        this.ctx.fillText(entry.score?.toString() || '0', 200, y);
        this.ctx.fillText(entry.level?.toString() || '1', 280, y);
        this.ctx.fillText(entry.difficulty || 'normal', 320, y);
      });
    }
  }

  private handleLeaderboardClick(x: number, y: number) {
    // Back button
    if (
      this.isClickInButton(
        x,
        y,
        this.LEADERBOARD_BACK_BUTTON.x,
        this.LEADERBOARD_BACK_BUTTON.y,
        this.LEADERBOARD_BACK_BUTTON.width,
        this.LEADERBOARD_BACK_BUTTON.height,
      )
    ) {
      this.playButtonSound();
      this.currentState = GameState.MENU;
    }
  }

  private renderLeaderboardNameInput() {
    // Background - use the same background as other screens
    this.ctx.fillStyle = this.BACKGROUND_COLOR;
    this.ctx.fillRect(0, 0, this.CANVAS_SIZE, this.CANVAS_SIZE + this.CANVAS_UI_HEIGHT);

    // No overlay needed since we're using the full background

    // Auto-focus mobile input when entering this state (for iPhone compatibility)
    if (
      this.isLeaderboardInputFocused &&
      this.mobileInput &&
      !this.mobileInput.nativeElement.matches(':focus')
    ) {
      setTimeout(() => {
        if (this.mobileInput && this.currentState === GameState.LEADERBOARD_NAME_INPUT) {
          this.mobileInput.nativeElement.focus();
        }
      }, 100); // Slightly longer delay for iOS
    }

    // Title
    this.ctx.fillStyle = '#1976d2';
    this.ctx.font = `bold 28px ${this.PRIMARY_FONT}`;
    this.ctx.textAlign = 'center';
    this.ctx.fillText('Congratulations!', this.CANVAS_SIZE / 2, 80);
    this.ctx.fillText('Welcome to the', this.CANVAS_SIZE / 2, 110);
    this.ctx.fillText('Leaderboard!', this.CANVAS_SIZE / 2, 140);

    // Subtitle
    this.ctx.fillStyle = '#333';
    this.ctx.font = `20px ${this.PRIMARY_FONT}`;
    this.ctx.fillText('What is your Name:', this.CANVAS_SIZE / 2, 200);

    // Input field background
    this.ctx.fillStyle = '#f5f5f5';
    this.ctx.fillRect(50, 240, this.CANVAS_SIZE - 100, 40);
    this.ctx.strokeStyle = this.isLeaderboardInputFocused ? '#2196F3' : '#ccc';
    this.ctx.lineWidth = this.isLeaderboardInputFocused ? 2 : 1;
    this.ctx.strokeRect(50, 240, this.CANVAS_SIZE - 100, 40);

    // Input text
    this.ctx.fillStyle = '#333';
    this.ctx.font = `18px ${this.PRIMARY_FONT}`;
    this.ctx.textAlign = 'left';
    this.ctx.direction = 'ltr'; // Ensure left-to-right text direction
    const displayText = this.leaderboardNameInput || 'Type your name here...';
    this.ctx.fillText(displayText, 60, 265);

    // Character counter
    this.ctx.fillStyle = '#666';
    this.ctx.font = `14px ${this.PRIMARY_FONT}`;
    this.ctx.textAlign = 'right';
    this.ctx.fillText(`${this.leaderboardNameInput.length}/10`, this.CANVAS_SIZE - 60, 285);

    // Draw buttons
    this.drawButton(
      'Submit',
      this.LEADERBOARD_NAME_SUBMIT_BUTTON.x,
      this.LEADERBOARD_NAME_SUBMIT_BUTTON.y,
      this.LEADERBOARD_NAME_SUBMIT_BUTTON.width,
      this.LEADERBOARD_NAME_SUBMIT_BUTTON.height,
      '#4CAF50',
      '#45a049',
    );
    this.drawButton(
      'Skip',
      this.LEADERBOARD_NAME_SKIP_BUTTON.x,
      this.LEADERBOARD_NAME_SKIP_BUTTON.y,
      this.LEADERBOARD_NAME_SKIP_BUTTON.width,
      this.LEADERBOARD_NAME_SKIP_BUTTON.height,
      '#f44336',
      '#d32f2f',
    );
  }

  private handleLeaderboardNameInputClick(x: number, y: number) {
    // Check if clicking on input field (focus it)
    if (x >= 50 && x <= this.CANVAS_SIZE - 50 && y >= 240 && y <= 280) {
      this.isLeaderboardInputFocused = true;
      // Focus the mobile input for virtual keyboard
      if (this.mobileInput) {
        setTimeout(() => {
          this.mobileInput.nativeElement.focus();
        }, 10);
      }
      return;
    }

    // Clicking elsewhere defocuses the input
    this.isLeaderboardInputFocused = false;
    // Blur the mobile input
    if (this.mobileInput) {
      this.mobileInput.nativeElement.blur();
    }

    // Submit button
    if (
      this.isClickInButton(
        x,
        y,
        this.LEADERBOARD_NAME_SUBMIT_BUTTON.x,
        this.LEADERBOARD_NAME_SUBMIT_BUTTON.y,
        this.LEADERBOARD_NAME_SUBMIT_BUTTON.width,
        this.LEADERBOARD_NAME_SUBMIT_BUTTON.height,
      )
    ) {
      this.submitLeaderboardName();
    }
    // Skip button
    else if (
      this.isClickInButton(
        x,
        y,
        this.LEADERBOARD_NAME_SKIP_BUTTON.x,
        this.LEADERBOARD_NAME_SKIP_BUTTON.y,
        this.LEADERBOARD_NAME_SKIP_BUTTON.width,
        this.LEADERBOARD_NAME_SKIP_BUTTON.height,
      )
    ) {
      this.skipLeaderboardName();
    }
  }

  private handleLeaderboardNameInputKey(event: KeyboardEvent) {
    event.preventDefault(); // Prevent default browser behavior

    if (event.key === 'Enter') {
      this.submitLeaderboardName();
    } else if (event.key === 'Escape') {
      this.skipLeaderboardName();
    } else if (event.key === 'Backspace') {
      this.leaderboardNameInput = this.leaderboardNameInput.slice(0, -1);
    } else if (event.key.length === 1 && this.leaderboardNameInput.length < 10) {
      // Only allow alphanumeric characters and spaces
      if (/^[a-zA-Z0-9 ]$/.test(event.key)) {
        this.leaderboardNameInput += event.key;
      }
    }
  }

  private containsProfanity(name: string): boolean {
    // Basic profanity filter - common offensive words
    const profanityList = [
      'fuck',
      'shit',
      'damn',
      'bitch',
      'asshole',
      'bastard',
      'cunt',
      'dick',
      'pussy',
      'cock',
      'fag',
      'faggot',
      'nigger',
      'nigga',
      'chink',
      'gook',
      'spic',
      'wetback',
      'kike',
      'heeb',
      'crap',
      'piss',
      'tits',
      'boobs',
      'slut',
      'whore',
      'cum',
      'jizz',
      'wank',
      'twat',
    ];

    const lowerName = name.toLowerCase();
    return profanityList.some((word) => lowerName.includes(word));
  }

  private async submitLeaderboardName() {
    const name = this.leaderboardNameInput.trim();
    if (name && !this.containsProfanity(name)) {
      try {
        await this.numberCrunchService.addEntry({
          name: name,
          score: this.pendingLeaderboardScore,
          difficulty: this.settings.difficulty,
          level: this.level,
          date: new Date(),
        });

        // Update any replays from this session with the player name
        if (this.leaderboardSessionId) {
          await this.numberCrunchService.updateReplaysWithPlayerName(
            this.leaderboardSessionId,
            name,
          );
        }
      } catch (error) {
        console.error('Error submitting leaderboard entry:', error);
      }
    }
    this.currentState = GameState.GAME_OVER;
  }

  private skipLeaderboardName() {
    this.currentState = GameState.GAME_OVER;
  }

  private getAssistGlowColor(assistEffect?: 'heal' | 'damage'): {
    edgeColor: string;
    centerColor: string;
  } {
    if (assistEffect === 'heal') {
      return { edgeColor: '144, 238, 144', centerColor: '255, 255, 255' }; // Light green edges
    } else if (assistEffect === 'damage') {
      return { edgeColor: '255, 182, 193', centerColor: '255, 255, 255' }; // Light red edges
    } else {
      return { edgeColor: '255, 215, 0', centerColor: '255, 255, 255' }; // Gold edges (fallback)
    }
  }

  private drawGrid() {
    for (let y = 0; y < this.GRID_SIZE; y++) {
      for (let x = 0; x < this.GRID_SIZE; x++) {
        const cell = this.grid[y][x];
        const color = cell.selected ? '#4CAF50' : this.GRID_BACKGROUND_COLOR;

        this.ctx.fillStyle = color;
        this.ctx.fillRect(x * this.CELL_SIZE, y * this.CELL_SIZE, this.CELL_SIZE, this.CELL_SIZE);

        // Draw glow for assist tiles (after background so it's visible)
        if (cell.type === 'assist' && cell.value !== 0 && !this.isScrambling) {
          // Create edge-to-center glow effect with color based on assist effect
          const tileX = x * this.CELL_SIZE;
          const tileY = y * this.CELL_SIZE;
          const glowColors = this.getAssistGlowColor(cell.assistEffect);

          // Draw multiple inset rectangles with colored edges fading to white center
          for (let i = 0; i < 4; i++) {
            const inset = i * 2;
            // High opacity at edges, low opacity in center
            const isEdge = i < 2; // First two layers are at the edges
            const color = isEdge ? glowColors.edgeColor : glowColors.centerColor;
            const alpha = isEdge ? 0.3 + (i - 0) * 0.1 : 0.1 + (i - 2) * 0.2; // Higher opacity at edges
            this.ctx.fillStyle = `rgba(${color}, ${alpha})`;
            this.ctx.fillRect(
              tileX + inset,
              tileY + inset,
              this.CELL_SIZE - inset * 2,
              this.CELL_SIZE - inset * 2,
            );
          }
        }

        this.ctx.strokeStyle = '#ddd';
        this.ctx.lineWidth = 1;
        this.ctx.strokeRect(x * this.CELL_SIZE, y * this.CELL_SIZE, this.CELL_SIZE, this.CELL_SIZE);

        // Draw number (skip if value is 0, or if scrambling)
        if (cell.value !== 0 && !this.isScrambling) {
          // Keep numbers black for readability
          this.ctx.fillStyle = '#333';
          this.ctx.font = `bold 20px ${this.PRIMARY_FONT}`;
          this.ctx.textAlign = 'center';
          this.ctx.fillText(
            cell.value.toString(),
            x * this.CELL_SIZE + this.CELL_SIZE / 2,
            y * this.CELL_SIZE + this.CELL_SIZE / 2 + 7,
          );
        }
      }
    }
  }

  private drawScrambleAnimation() {
    const progress = Math.min(this.scrambleTimer / this.SCRAMBLE_ANIMATION_DURATION, 1); // Animation duration

    for (const anim of this.scrambleAnimation) {
      // Interpolate position
      const currentX = anim.oldPos.x + (anim.newPos.x - anim.oldPos.x) * progress;
      const currentY = anim.oldPos.y + (anim.newPos.y - anim.oldPos.y) * progress;

      // Draw glow effect for assist tiles
      if (anim.type === 'assist') {
        // Calculate tile position (center of the cell)
        const tileCenterX = currentX;
        const tileCenterY = currentY - 7; // Offset to align with number position
        const glowColors = this.getAssistGlowColor(anim.assistEffect);

        // Draw multiple inset rectangles with colored edges fading to white center
        for (let i = 0; i < 4; i++) {
          const inset = i * 2;
          // High opacity at edges, low opacity in center
          const isEdge = i < 2; // First two layers are at the edges
          const color = isEdge ? glowColors.edgeColor : glowColors.centerColor;
          const alpha = isEdge ? 0.3 + (i - 0) * 0.1 : 0.1 + (i - 2) * 0.2; // Higher opacity at edges
          this.ctx.fillStyle = `rgba(${color}, ${alpha})`;
          this.ctx.fillRect(
            tileCenterX - this.CELL_SIZE / 2 + inset,
            tileCenterY - this.CELL_SIZE / 2 + inset,
            this.CELL_SIZE - inset * 2,
            this.CELL_SIZE - inset * 2,
          );
        }
      }

      // Draw flying number
      this.ctx.fillStyle = '#333';
      this.ctx.font = `20px ${this.PRIMARY_FONT}`;
      this.ctx.textAlign = 'center';
      this.ctx.fillText(anim.value.toString(), currentX, currentY + 7);
    }
  }

  private drawSelection() {
    const startX = Math.min(this.selectionStart.x, this.selectionEnd.x);
    const startY = Math.min(this.selectionStart.y, this.selectionEnd.y);
    const endX = Math.max(this.selectionStart.x, this.selectionEnd.x);
    const endY = Math.max(this.selectionStart.y, this.selectionEnd.y);

    this.ctx.fillStyle = 'rgba(76, 175, 80, 0.3)';
    this.ctx.fillRect(
      startX * this.CELL_SIZE,
      startY * this.CELL_SIZE,
      (endX - startX + 1) * this.CELL_SIZE,
      (endY - startY + 1) * this.CELL_SIZE,
    );

    this.ctx.strokeStyle = '#4CAF50';
    this.ctx.lineWidth = 3;
    this.ctx.strokeRect(
      startX * this.CELL_SIZE,
      startY * this.CELL_SIZE,
      (endX - startX + 1) * this.CELL_SIZE,
      (endY - startY + 1) * this.CELL_SIZE,
    );
  }

  /**
   * Draws the game UI including health bars, buttons, and game information.
   * Handles difficulty-based health calculations and scramble button states.
   */
  private drawUI() {
    // Calculate player max health based on current difficulty and health multiplier
    let baseHealth;
    switch (this.settings.difficulty) {
      case 'easy':
        baseHealth = this.EASY_HEALTH;
        break;
      case 'normal':
        baseHealth = this.MAX_HEALTH;
        break;
      case 'hard':
        baseHealth = this.HARD_HEALTH;
        break;
      default:
        baseHealth = this.MAX_HEALTH;
    }
    const playerMaxHealth = Math.floor(baseHealth * this.healthMultiplier);
    this.drawCharacter(
      this.PLAYER_X,
      this.PLAYER_Y,
      'Player',
      this.playerHealth,
      playerMaxHealth,
      '#4CAF50',
    );
    this.drawCharacter(
      this.ENEMY_X,
      this.ENEMY_Y,
      this.isGauntletMode && this.replayToPlay?.playerName ? this.replayToPlay.playerName : 'Enemy',
      this.enemyHealth,
      this.enemyMaxHealth,
      '#f44336',
    );

    // Draw buttons
    if (this.scramblesRemaining > 0 && !this.isScrambling) {
      this.drawButton(
        'Scramble',
        this.PLAYING_SCRAMBLE_BUTTON.x,
        this.PLAYING_SCRAMBLE_BUTTON.y,
        this.PLAYING_SCRAMBLE_BUTTON.width,
        this.PLAYING_SCRAMBLE_BUTTON.height,
        '#FF9800',
        '#F57C00',
      );
    } else if (this.isScrambling) {
      this.drawButton(
        'Scrambling...',
        this.PLAYING_SCRAMBLE_BUTTON.x,
        this.PLAYING_SCRAMBLE_BUTTON.y,
        this.PLAYING_SCRAMBLE_BUTTON.width,
        this.PLAYING_SCRAMBLE_BUTTON.height,
        '#757575',
        '#616161',
      );
    }

    // Draw target below scramble button
    this.ctx.fillStyle = '#333';
    this.ctx.font = `18px ${this.PRIMARY_FONT}`;
    this.ctx.textAlign = 'center';
    this.ctx.fillText(`Target: ${this.targetNumber}`, this.CANVAS_SIZE / 2, this.CANVAS_SIZE + 75);

    // Draw level and scramble info on same line
    this.ctx.font = `14px ${this.PRIMARY_FONT}`;
    this.ctx.fillText(
      `Level: ${this.level} | Scrambles: ${this.scramblesRemaining}`,
      this.CANVAS_SIZE / 2,
      this.CANVAS_SIZE + 95,
    );
  }

  private startMonkAnimation() {
    this.isMonkAnimationActive = true;
    this.monkAnimationFrame = 0;
    this.monkAnimationTimer = 0;
    this.monkAnimationOpacity = 0;

    // Also start heal effect animation
    this.isHealEffectActive = true;
    this.healEffectFrame = 0;
  }

  private startArcherShootAnimation() {
    this.isArcherShootActive = true;
    this.archerShootFrame = 0;
    this.archerShootTimer = 0;
    this.archerShootOpacity = 0;
    this.isPlayerArcher = true; // This archer is triggered by player
  }

  private startArrowAnimation() {
    this.isArrowActive = true;
    this.arrowTimer = 0;
    this.arrowOpacity = 0;
    this.isPlayerArrow = true; // This arrow is triggered by player

    // Player-triggered arrows start from player side towards enemy center
    this.arrowStartX = this.ENEMY_X - 60;
    this.arrowStartY = this.ENEMY_Y - 40;
    this.arrowTargetX = this.ENEMY_X - 15;
    this.arrowTargetY = this.ENEMY_Y + 25;

    this.arrowX = this.arrowStartX;
    this.arrowY = this.arrowStartY;
  }

  private drawMonkAnimation() {
    this.ctx.save();
    this.ctx.globalAlpha = this.monkAnimationOpacity;

    // Position based on who is being healed
    let monkX: number;
    if (this.isGauntletMode && this.isEnemyHealing) {
      // Position to the right of the enemy (enemy side)
      monkX = this.ENEMY_X + 50;
    } else {
      // Position to the left of the player (player side)
      monkX = this.PLAYER_X - 50;
    }
    const monkY = this.PLAYER_Y - 20;

    // Draw the current frame of the monk animation
    const frameWidth = 192;
    const frameHeight = 192;
    const scaledWidth = frameWidth * this.CHARACTER_SCALE;
    const scaledHeight = frameHeight * this.CHARACTER_SCALE;

    if (this.isGauntletMode && this.isEnemyHealing) {
      // Flip horizontally when healing enemy (faces left toward enemy)
      this.ctx.scale(-1, 1);
      this.ctx.drawImage(
        this.monkSprite,
        this.monkAnimationFrame * frameWidth, // source x (current frame)
        0, // source y
        frameWidth, // source width
        frameHeight, // source height
        -monkX - scaledWidth / 2, // destination x (flipped)
        monkY - scaledHeight / 2, // destination y (centered)
        scaledWidth, // destination width
        scaledHeight, // destination height
      );
    } else {
      this.ctx.drawImage(
        this.monkSprite,
        this.monkAnimationFrame * frameWidth, // source x (current frame)
        0, // source y
        frameWidth, // source width
        frameHeight, // source height
        monkX - scaledWidth / 2, // destination x (centered)
        monkY - scaledHeight / 2, // destination y (centered)
        scaledWidth, // destination width
        scaledHeight, // destination height
      );
    }

    this.ctx.restore();
  }

  private drawHealEffectAnimation() {
    this.ctx.save();
    this.ctx.globalAlpha = this.monkAnimationOpacity; // Use same opacity as monk

    // Position directly on top of who is being healed
    let healX: number;
    if (this.isGauntletMode && this.isEnemyHealing) {
      healX = this.ENEMY_X; // On enemy
    } else {
      healX = this.PLAYER_X; // On player
    }
    const healY = this.PLAYER_Y;

    // Draw the current frame of the heal effect animation
    const frameWidth = 192;
    const frameHeight = 192;
    const scaledWidth = frameWidth * this.CHARACTER_SCALE;
    const scaledHeight = frameHeight * this.CHARACTER_SCALE;

    if (this.isGauntletMode) {
      // Flip horizontally for gauntlet mode to match player
      this.ctx.scale(-1, 1);
      this.ctx.drawImage(
        this.healEffectSprite,
        this.healEffectFrame * frameWidth, // source x (current frame)
        0, // source y
        frameWidth, // source width
        frameHeight, // source height
        -healX - scaledWidth / 2, // destination x (flipped)
        healY - scaledHeight / 2, // destination y (centered on target)
        scaledWidth, // destination width
        scaledHeight, // destination height
      );
    } else {
      this.ctx.drawImage(
        this.healEffectSprite,
        this.healEffectFrame * frameWidth, // source x (current frame)
        0, // source y
        frameWidth, // source width
        frameHeight, // source height
        healX - scaledWidth / 2, // destination x (centered on target)
        healY - scaledHeight / 2, // destination y (centered on target)
        scaledWidth, // destination width
        scaledHeight, // destination height
      );
    }

    this.ctx.restore();
  }

  private drawArcherShootAnimation() {
    this.ctx.save();
    this.ctx.globalAlpha = this.archerShootOpacity;

    // Position archer based on game mode
    let archerX: number;
    let archerY: number;
    let shouldFlip = false;

    if (this.isGauntletMode && !this.isPlayerArcher) {
      // In gauntlet mode, replay archer on enemy side and flip horizontally
      archerX = this.ENEMY_X + 50;
      archerY = this.ENEMY_Y + 20;
      shouldFlip = true;
    } else {
      // Normal mode or player archer in gauntlet mode: position below the player
      archerX = this.PLAYER_X - 50;
      archerY = this.PLAYER_Y + 20;
      shouldFlip = false;
    }

    // Draw the current frame of the archer shoot animation
    const frameWidth = 192;
    const frameHeight = 192;
    const scaledWidth = frameWidth * this.CHARACTER_SCALE;
    const scaledHeight = frameHeight * this.CHARACTER_SCALE;

    if (shouldFlip) {
      // Flip horizontally for enemy side
      this.ctx.scale(-1, 1);
      this.ctx.drawImage(
        this.archerShootSprite,
        this.archerShootFrame * frameWidth, // source x (current frame)
        0, // source y
        frameWidth, // source width
        frameHeight, // source height
        -archerX - scaledWidth / 2, // destination x (flipped)
        archerY - scaledHeight / 2, // destination y (centered)
        scaledWidth, // destination width
        scaledHeight, // destination height
      );
    } else {
      this.ctx.drawImage(
        this.archerShootSprite,
        this.archerShootFrame * frameWidth, // source x (current frame)
        0, // source y
        frameWidth, // source width
        frameHeight, // source height
        archerX - scaledWidth / 2, // destination x (centered)
        archerY - scaledHeight / 2, // destination y (centered)
        scaledWidth, // destination width
        scaledHeight, // destination height
      );
    }

    this.ctx.restore();
  }

  private drawArrowAnimation() {
    this.ctx.save();
    this.ctx.globalAlpha = this.arrowOpacity;

    // Draw the arrow sprite at its current position with appropriate rotation
    const frameWidth = 192; // Assuming same frame size as other sprites
    const frameHeight = 192;
    const scaledWidth = frameWidth * this.CHARACTER_SCALE;
    const scaledHeight = frameHeight * this.CHARACTER_SCALE;

    // Translate to arrow position and rotate based on direction
    this.ctx.translate(this.arrowX, this.arrowY);

    if (this.isGauntletMode && !this.isPlayerArrow) {
      // Replay arrows in gauntlet mode come from enemy to player, so rotate upward (45 degrees up)
      this.ctx.rotate(((-45 + 180) * Math.PI) / 180); // -45 degrees in radians
    } else {
      // Player arrows or normal mode: rotate downward (45 degrees down)
      this.ctx.rotate((45 * Math.PI) / 180); // 45 degrees in radians
    }

    this.ctx.drawImage(
      this.arrowSprite,
      0, // source x (single frame sprite)
      0, // source y
      frameWidth, // source width
      frameHeight, // source height
      -scaledWidth / 2, // destination x (centered on rotation point)
      -scaledHeight / 2, // destination y (centered on rotation point)
      scaledWidth, // destination width
      scaledHeight, // destination height
    );

    this.ctx.restore();
  }

  private drawDamageTexts() {
    for (const damageText of this.damageTexts) {
      // Calculate alpha based on lifetime (fade out over time)
      const alpha = 1 - damageText.lifetime / damageText.maxLifetime;

      this.ctx.save();
      this.ctx.globalAlpha = Math.max(alpha, 0);

      // Choose color based on damage type and healing
      const mainColor = damageText.isHealing ? '#44ff44' : '#ff4444'; // Green for healing, red for damage
      const shadowColor = '#000000'; // Black shadow for both

      // Draw shadow first (behind the main text)
      this.ctx.fillStyle = shadowColor;
      this.ctx.font = `bold 16px ${this.PRIMARY_FONT}`;
      this.ctx.textAlign = 'center';
      this.ctx.fillText(damageText.value.toString(), damageText.x, damageText.y);

      // Draw main damage text on top
      this.ctx.fillStyle = mainColor;
      this.ctx.font = `bold 16px ${this.PRIMARY_FONT}`;
      this.ctx.fillText(damageText.value.toString(), damageText.x + 1, damageText.y + 1);

      this.ctx.restore();
    }
  }

  private drawCharacter(
    x: number,
    y: number,
    label: string,
    health: number,
    maxHealth: number,
    color: string,
  ) {
    // Draw player with sprite animation if sprite is loaded, otherwise draw rectangle
    if (label === 'Player') {
      const frameWidth = this.SPRITE_FRAME_WIDTH;
      const frameHeight = this.SPRITE_FRAME_HEIGHT;
      const scaledWidth = frameWidth * this.SPRITE_SCALE;
      const scaledHeight = frameHeight * this.SPRITE_SCALE;

      // Check if attacking and attack sprites are loaded
      if (this.isAttacking && this.loadedAssets['attackSprites']) {
        const attackSprite =
          this.currentAttackSprite === 1 ? this.attackSprite1 : this.attackSprite2;
        if (attackSprite && attackSprite.complete) {
          this.ctx.drawImage(
            attackSprite,
            this.attackAnimationFrame * frameWidth, // source x
            0, // source y
            frameWidth, // source width
            frameHeight, // source height
            x - scaledWidth / 2, // destination x (centered)
            y - scaledHeight / 2, // destination y (centered)
            scaledWidth, // destination width
            scaledHeight, // destination height
          );
        } else {
          // Fallback to rectangle if attack sprite not available
          this.ctx.fillStyle = color;
          this.ctx.fillRect(
            x - this.CHARACTER_SIZE_PX / 2,
            y - this.CHARACTER_SIZE_PX / 2,
            this.CHARACTER_SIZE_PX,
            this.CHARACTER_SIZE_PX,
          );
        }
      } else if (this.playerSprite && this.playerSprite.complete) {
        // Draw idle animation
        this.ctx.drawImage(
          this.playerSprite,
          this.animationFrame * frameWidth, // source x
          0, // source y (idle animation is at top)
          frameWidth, // source width
          frameHeight, // source height
          x - scaledWidth / 2, // destination x (centered)
          y - scaledHeight / 2, // destination y (centered)
          scaledWidth, // destination width
          scaledHeight, // destination height
        );
      } else {
        // Fallback to rectangle if no sprites available
        this.ctx.fillStyle = color;
        this.ctx.fillRect(
          x - this.CHARACTER_SIZE_PX / 2,
          y - this.CHARACTER_SIZE_PX / 2,
          this.CHARACTER_SIZE_PX,
          this.CHARACTER_SIZE_PX,
        );
      }
    } else {
      // Draw enemy with sprite animation if sprite is loaded, otherwise draw rectangle
      const frameWidth = this.SPRITE_FRAME_WIDTH;
      const frameHeight = this.SPRITE_FRAME_HEIGHT;
      const scaledWidth = frameWidth * this.SPRITE_SCALE;
      const scaledHeight = frameHeight * this.SPRITE_SCALE;

      // Check if enemy is attacking and attack sprite is loaded
      if (this.isEnemyAttacking) {
        if (this.isGauntletMode && this.loadedAssets['attackSprites']) {
          // In gauntlet mode, use player attack sprites for enemy (always use sprite 1 for consistency)
          const attackSprite = this.attackSprite1;
          if (attackSprite && attackSprite.complete) {
            // Save context for flipping
            this.ctx.save();

            // Flip horizontally for enemy player sprite (faces left)
            this.ctx.scale(-1, 1);
            this.ctx.drawImage(
              attackSprite,
              this.enemyAttackAnimationFrame * frameWidth, // source x
              0, // source y
              frameWidth, // source width
              frameHeight, // source height
              -x - scaledWidth / 2, // destination x (flipped, so negate x and adjust)
              y - scaledHeight / 2, // destination y (centered)
              scaledWidth, // destination width
              scaledHeight, // destination height
            );

            // Restore context
            this.ctx.restore();
          } else {
            // Fallback to rectangle if attack sprite not available
            this.ctx.fillStyle = color;
            this.ctx.fillRect(
              x - this.CHARACTER_SIZE_PX / 2,
              y - this.CHARACTER_SIZE_PX / 2,
              this.CHARACTER_SIZE_PX,
              this.CHARACTER_SIZE_PX,
            );
          }
        } else if (
          this.loadedAssets['enemyAttackSprite'] &&
          this.enemyAttackSprite &&
          this.enemyAttackSprite.complete
        ) {
          // Normal mode - use enemy attack sprites
          // Save context for flipping
          this.ctx.save();

          // Flip horizontally for enemy (faces left)
          this.ctx.scale(-1, 1);
          this.ctx.drawImage(
            this.enemyAttackSprite,
            this.enemyAttackAnimationFrame * frameWidth, // source x
            0, // source y
            frameWidth, // source width
            frameHeight, // source height
            -x - scaledWidth / 2, // destination x (flipped, so negate x and adjust)
            y - scaledHeight / 2, // destination y (centered)
            scaledWidth, // destination width
            scaledHeight, // destination height
          );

          // Restore context
          this.ctx.restore();
        } else {
          // Fallback to rectangle if attack sprite not available
          this.ctx.fillStyle = color;
          this.ctx.fillRect(
            x - this.CHARACTER_SIZE_PX / 2,
            y - this.CHARACTER_SIZE_PX / 2,
            this.CHARACTER_SIZE_PX,
            this.CHARACTER_SIZE_PX,
          );
        }
      } else if (this.isGauntletMode && this.playerSprite && this.playerSprite.complete) {
        // In gauntlet mode, draw mirrored player sprite as enemy
        // Save context for flipping
        this.ctx.save();

        // Flip horizontally for enemy player sprite (faces left)
        this.ctx.scale(-1, 1);
        this.ctx.drawImage(
          this.playerSprite,
          this.animationFrame * frameWidth, // source x (use player animation frame for sync)
          0, // source y (idle animation is at top)
          frameWidth, // source width
          frameHeight, // source height
          -x - scaledWidth / 2, // destination x (flipped, so negate x and adjust)
          y - scaledHeight / 2, // destination y (centered)
          scaledWidth, // destination width
          scaledHeight, // destination height
        );

        // Restore context
        this.ctx.restore();
      } else if (!this.isGauntletMode && this.enemySprite && this.enemySprite.complete) {
        // Normal mode - draw enemy sprite
        // Save context for flipping
        this.ctx.save();

        // Flip horizontally for enemy (faces left)
        this.ctx.scale(-1, 1);
        this.ctx.drawImage(
          this.enemySprite,
          this.enemyAnimationFrame * frameWidth, // source x (use enemy animation frame)
          0, // source y (idle animation is at top)
          frameWidth, // source width
          frameHeight, // source height
          -x - scaledWidth / 2, // destination x (flipped, so negate x and adjust)
          y - scaledHeight / 2, // destination y (centered)
          scaledWidth, // destination width
          scaledHeight, // destination height
        );

        // Restore context
        this.ctx.restore();
      } else {
        // Fallback to rectangle if no sprites available
        this.ctx.fillStyle = color;
        this.ctx.fillRect(
          x - this.CHARACTER_SIZE_PX / 2,
          y - this.CHARACTER_SIZE_PX / 2,
          this.CHARACTER_SIZE_PX,
          this.CHARACTER_SIZE_PX,
        );
      }
    }

    // Health text above health bar
    this.ctx.fillStyle = '#333';
    this.ctx.font = `bold 12px ${this.PRIMARY_FONT}`;
    this.ctx.textAlign = 'center';
    this.ctx.fillText(`${Math.round(health)}`, x, y - 30);

    // Health bar - cap display at maxHealth but show actual health in text
    this.ctx.fillStyle = '#333';
    this.ctx.fillRect(x - this.HEALTH_BAR_WIDTH_PX / 2, y - 25, this.HEALTH_BAR_WIDTH_PX, 5);
    this.ctx.fillStyle = color;
    this.ctx.fillRect(
      x - this.HEALTH_BAR_WIDTH_PX / 2,
      y - 25,
      (Math.min(health, maxHealth) / maxHealth) * this.HEALTH_BAR_WIDTH_PX, // Cap bar at maxHealth
      5,
    );

    // Label
    this.ctx.fillStyle = '#333';
    this.ctx.font = `12px ${this.PRIMARY_FONT}`;
    this.ctx.textAlign = 'center';
    this.ctx.fillText(label, x, y + 25);
  }

  private handleMenuClick(x: number, y: number) {
    // Check Play Game ribbon
    const playRibbonLeft = this.MENU_PLAY_BUTTON.x - 150; // 300 / 2
    const playRibbonRight = this.MENU_PLAY_BUTTON.x + 150;
    const playRibbonTop = this.MENU_PLAY_BUTTON.y + 5 - 35; // 70 / 2
    const playRibbonBottom = this.MENU_PLAY_BUTTON.y + 5 + 35;
    if (
      x >= playRibbonLeft &&
      x <= playRibbonRight &&
      y >= playRibbonTop &&
      y <= playRibbonBottom
    ) {
      // Reset game state for new normal game
      this.resetGameState();
      this.currentState = GameState.PLAYING;
      this.initializeGame();
      this.startRecording();
      this.startGameLoop();
      this.playButtonSound();
      return;
    }

    // Check Gauntlet ribbon
    const gauntletRibbonLeft = this.MENU_GAUNTLET_BUTTON.x - 150; // 300 / 2
    const gauntletRibbonRight = this.MENU_GAUNTLET_BUTTON.x + 150;
    const gauntletRibbonTop = this.MENU_GAUNTLET_BUTTON.y + 5 - 35; // 70 / 2
    const gauntletRibbonBottom = this.MENU_GAUNTLET_BUTTON.y + 5 + 35;
    if (
      x >= gauntletRibbonLeft &&
      x <= gauntletRibbonRight &&
      y >= gauntletRibbonTop &&
      y <= gauntletRibbonBottom
    ) {
      // Start Gauntlet mode - retrieve a random replay for the current target
      this.startGauntletMode();
      this.playButtonSound();
      return;
    }

    // Check Options ribbon
    const optionsRibbonLeft = this.MENU_OPTIONS_BUTTON.x - 150; // 300 / 2
    const optionsRibbonRight = this.MENU_OPTIONS_BUTTON.x + 150;
    const optionsRibbonTop = this.MENU_OPTIONS_BUTTON.y + 5 - 35; // 70 / 2
    const optionsRibbonBottom = this.MENU_OPTIONS_BUTTON.y + 5 + 35;
    if (
      x >= optionsRibbonLeft &&
      x <= optionsRibbonRight &&
      y >= optionsRibbonTop &&
      y <= optionsRibbonBottom
    ) {
      this.currentState = GameState.OPTIONS;
      this.playButtonSound();
      return;
    }

    // Check Leaderboard ribbon
    const leaderboardRibbonLeft = this.MENU_LEADERBOARD_BUTTON.x - 150; // 300 / 2
    const leaderboardRibbonRight = this.MENU_LEADERBOARD_BUTTON.x + 150;
    const leaderboardRibbonTop = this.MENU_LEADERBOARD_BUTTON.y + 5 - 35; // 70 / 2
    const leaderboardRibbonBottom = this.MENU_LEADERBOARD_BUTTON.y + 5 + 35;
    if (
      x >= leaderboardRibbonLeft &&
      x <= leaderboardRibbonRight &&
      y >= leaderboardRibbonTop &&
      y <= leaderboardRibbonBottom
    ) {
      this.currentState = GameState.LEADERBOARD;
      this.loadLeaderboard();
      this.playButtonSound();
      return;
    }
  }

  @HostListener('mousedown', ['$event'])
  onMouseDown(event: MouseEvent) {
    // Map from where the canvas really is on screen to board coordinates.
    const { x, y } = this.toBoard(event.clientX, event.clientY);

    switch (this.currentState) {
      case GameState.MENU:
        this.handleMenuClick(x, y);
        break;
      case GameState.PLAYING:
        this.handleGameClick(x, y);
        break;
      case GameState.OPTIONS:
        this.handleOptionsClick(x, y);
        break;
      case GameState.GAME_OVER:
        this.handleGameOverClick(x, y);
        break;
      case GameState.CHOOSE_UPGRADE:
        this.handleChooseUpgradeClick(x, y);
        break;
      case GameState.LEADERBOARD:
        this.handleLeaderboardClick(x, y);
        break;
      case GameState.LEADERBOARD_NAME_INPUT:
        this.handleLeaderboardNameInputClick(x, y);
        break;
      case GameState.GAUNTLET_WIN:
        this.handleGauntletWinClick(x, y);
        break;
    }
  }

  private handleGauntletWinClick(x: number, y: number) {
    // Check if Return to Menu button was clicked
    if (this.isClickInButton(x, y, this.CANVAS_SIZE / 2, 320, 200, 50)) {
      this.playButtonSound();
      this.confettiParticles = []; // Clear confetti particles
      this.restartGame();
    }
  }

  @HostListener('keydown', ['$event'])
  onKeyDown(event: KeyboardEvent) {
    if (this.currentState === GameState.LEADERBOARD_NAME_INPUT) {
      this.handleLeaderboardNameInputKey(event);
    }
  }

  private handleGameClick(x: number, y: number) {
    // Don't allow interactions during scrambling
    if (this.isScrambling) {
      return;
    }

    // Check if scramble button was clicked
    if (
      this.scramblesRemaining > 0 &&
      !this.isScrambling &&
      this.isClickInButton(
        x,
        y,
        this.PLAYING_SCRAMBLE_BUTTON.x,
        this.PLAYING_SCRAMBLE_BUTTON.y,
        this.PLAYING_SCRAMBLE_BUTTON.width,
        this.PLAYING_SCRAMBLE_BUTTON.height,
      )
    ) {
      this.scrambleBoard();
      return;
    }

    const gridX = Math.floor(x / this.CELL_SIZE);
    const gridY = Math.floor(y / this.CELL_SIZE);

    if (gridX >= 0 && gridX < this.GRID_SIZE && gridY >= 0 && gridY < this.GRID_SIZE) {
      this.isSelecting = true;
      this.selectionStart = { x: gridX, y: gridY };
      this.selectionEnd = { x: gridX, y: gridY };
      this.updateSelection();
    }
  }

  private handleOptionsClick(x: number, y: number) {
    // BGM slider
    if (this.isClickInSlider(x, y, this.CANVAS_SIZE / 2, 120, 200, 20)) {
      this.isDraggingBGM = true;
      const sliderX = this.CANVAS_SIZE / 2 - 100;
      const relativeX = x - sliderX;
      this.settings.bgmVolume = Math.max(0, Math.min(1, relativeX / 200));
      this.updateBGMVolume();
    }
    // SFX slider
    else if (this.isClickInSlider(x, y, this.CANVAS_SIZE / 2, 180, 200, 20)) {
      this.isDraggingSFX = true;
      const sliderX = this.CANVAS_SIZE / 2 - 100;
      const relativeX = x - sliderX;
      this.settings.sfxVolume = Math.max(0, Math.min(1, relativeX / 200));
      this.updateSFXVolume();
    }
    // Easy difficulty ribbon
    else if (
      x >= this.OPTIONS_EASY_BUTTON.x - 100 && // 200 / 2
      x <= this.OPTIONS_EASY_BUTTON.x + 100 &&
      y >= this.OPTIONS_EASY_BUTTON.y + 5 - 25 && // 50 / 2
      y <= this.OPTIONS_EASY_BUTTON.y + 5 + 25
    ) {
      this.playButtonSound();
      this.settings.difficulty = 'easy';
    }
    // Normal difficulty ribbon
    else if (
      x >= this.OPTIONS_NORMAL_BUTTON.x - 100 && // 200 / 2
      x <= this.OPTIONS_NORMAL_BUTTON.x + 100 &&
      y >= this.OPTIONS_NORMAL_BUTTON.y + 5 - 25 && // 50 / 2
      y <= this.OPTIONS_NORMAL_BUTTON.y + 5 + 25
    ) {
      this.playButtonSound();
      this.settings.difficulty = 'normal';
    }
    // Hard difficulty ribbon
    else if (
      x >= this.OPTIONS_HARD_BUTTON.x - 100 && // 200 / 2
      x <= this.OPTIONS_HARD_BUTTON.x + 100 &&
      y >= this.OPTIONS_HARD_BUTTON.y + 5 - 25 && // 50 / 2
      y <= this.OPTIONS_HARD_BUTTON.y + 5 + 25
    ) {
      this.playButtonSound();
      this.settings.difficulty = 'hard';
    }
    // Back to menu ribbon
    else if (
      x >= this.OPTIONS_BACK_BUTTON.x - 125 && // 250 / 2
      x <= this.OPTIONS_BACK_BUTTON.x + 125 &&
      y >= this.OPTIONS_BACK_BUTTON.y + 5 - 30 && // 60 / 2
      y <= this.OPTIONS_BACK_BUTTON.y + 5 + 30
    ) {
      this.playButtonSound();
      this.isGauntletMode = false; // Reset gauntlet mode when returning to menu
      this.currentState = GameState.MENU;
    }
  }

  private handleGameOverClick(x: number, y: number) {
    // Play again button
    if (
      this.isClickInButton(
        x,
        y,
        this.GAME_OVER_PLAY_AGAIN_BUTTON.x,
        this.GAME_OVER_PLAY_AGAIN_BUTTON.y,
        this.GAME_OVER_PLAY_AGAIN_BUTTON.width,
        this.GAME_OVER_PLAY_AGAIN_BUTTON.height,
      )
    ) {
      this.playButtonSound();
      this.startGame();
    }
    // Main menu button
    else if (
      this.isClickInButton(
        x,
        y,
        this.GAME_OVER_MAIN_MENU_BUTTON.x,
        this.GAME_OVER_MAIN_MENU_BUTTON.y,
        this.GAME_OVER_MAIN_MENU_BUTTON.width,
        this.GAME_OVER_MAIN_MENU_BUTTON.height,
      )
    ) {
      this.playButtonSound();
      this.isGauntletMode = false; // Reset gauntlet mode when returning to menu
      this.currentState = GameState.MENU;
    }
  }

  /**
   * Handles click events on the upgrade choice screen.
   * Applies flat health or damage bonuses.
   * @param x Click x-coordinate
   * @param y Click y-coordinate
   */
  private handleChooseUpgradeClick(x: number, y: number) {
    // Health upgrade button - flat +5 HP bonus
    if (
      this.isClickInButton(
        x,
        y,
        this.CHOOSE_UPGRADE_HEALTH_BUTTON.x,
        this.CHOOSE_UPGRADE_HEALTH_BUTTON.y,
        this.CHOOSE_UPGRADE_HEALTH_BUTTON.width,
        this.CHOOSE_UPGRADE_HEALTH_BUTTON.height,
      )
    ) {
      this.playButtonSound();
      // Apply flat health bonus
      this.healthBonus += this.HEALTH_UPGRADE_BONUS;
      this.nextLevel();
    }
    // Damage upgrade button - flat +0.5 damage per tile bonus
    else if (
      this.isClickInButton(
        x,
        y,
        this.CHOOSE_UPGRADE_DAMAGE_BUTTON.x,
        this.CHOOSE_UPGRADE_DAMAGE_BUTTON.y,
        this.CHOOSE_UPGRADE_DAMAGE_BUTTON.width,
        this.CHOOSE_UPGRADE_DAMAGE_BUTTON.height,
      )
    ) {
      this.playButtonSound();
      // Apply flat damage bonus
      this.damageBonus += this.DAMAGE_UPGRADE_BONUS;
      this.nextLevel();
    }
    // Assist tile upgrade button - +1 assist tile
    else if (
      this.isClickInButton(
        x,
        y,
        this.CHOOSE_UPGRADE_ASSIST_BUTTON.x,
        this.CHOOSE_UPGRADE_ASSIST_BUTTON.y,
        this.CHOOSE_UPGRADE_ASSIST_BUTTON.width,
        this.CHOOSE_UPGRADE_ASSIST_BUTTON.height,
      )
    ) {
      this.playButtonSound();
      // Apply assist tile upgrade
      this.assistUpgradeCount++;
      this.nextLevel();
    }
  }

  private isClickInButton(
    clickX: number,
    clickY: number,
    buttonX: number,
    buttonY: number,
    buttonWidth: number,
    buttonHeight: number,
  ): boolean {
    return (
      clickX >= buttonX - buttonWidth / 2 &&
      clickX <= buttonX + buttonWidth / 2 &&
      clickY >= buttonY - buttonHeight / 2 &&
      clickY <= buttonY + buttonHeight / 2
    );
  }

  private isClickInSlider(
    clickX: number,
    clickY: number,
    sliderX: number,
    sliderY: number,
    sliderWidth: number,
    sliderHeight: number,
  ): boolean {
    return (
      clickX >= sliderX - sliderWidth / 2 &&
      clickX <= sliderX + sliderWidth / 2 &&
      clickY >= sliderY - sliderHeight / 2 - 10 && // Extra padding for handle
      clickY <= sliderY + sliderHeight / 2 + 10
    );
  }

  @HostListener('mousemove', ['$event'])
  onMouseMove(event: MouseEvent) {
    const rect = this.canvas.nativeElement.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;

    // Handle slider dragging in options menu
    if (this.currentState === GameState.OPTIONS) {
      if (this.isDraggingBGM) {
        const sliderX = this.CANVAS_SIZE / 2 - 100;
        const relativeX = x - sliderX;
        this.settings.bgmVolume = Math.max(0, Math.min(1, relativeX / 200));
        this.updateBGMVolume();
      } else if (this.isDraggingSFX) {
        const sliderX = this.CANVAS_SIZE / 2 - 100;
        const relativeX = x - sliderX;
        this.settings.sfxVolume = Math.max(0, Math.min(1, relativeX / 200));
        this.updateSFXVolume();
      }
      return;
    }

    // Handle grid selection in playing state
    if (this.currentState !== GameState.PLAYING || !this.isSelecting) return;

    const gridX = Math.floor(x / this.CELL_SIZE);
    const gridY = Math.floor(y / this.CELL_SIZE);

    if (gridX >= 0 && gridX < this.GRID_SIZE && gridY >= 0 && gridY < this.GRID_SIZE) {
      this.selectionEnd = { x: gridX, y: gridY };
      this.updateSelection();
    }
  }

  @HostListener('mouseup', ['$event'])
  onMouseUp(event: MouseEvent) {
    // Stop slider dragging and play test sound for SFX slider
    const wasDraggingSFX = this.isDraggingSFX;
    this.isDraggingBGM = false;
    this.isDraggingSFX = false;

    // Play test sound when SFX slider is released
    if (wasDraggingSFX && this.playerAttackSound1) {
      this.playerAttackSound1.currentTime = 0; // Reset to beginning
      this.playerAttackSound1.volume = this.settings.sfxVolume;
      this.playerAttackSound1.play().catch(() => {}); // Ignore play errors
    }

    if (this.currentState !== GameState.PLAYING) return;
    if (!this.isSelecting) return;

    this.isSelecting = false;

    // Check if selection matches target
    if (this.selectedSum === this.targetNumber) {
      this.processMatch();
    } else {
      // Clear selection
      this.clearSelection();
    }
  }

  @HostListener('touchstart', ['$event'])
  onTouchStart(event: TouchEvent) {
    if (event.touches.length === 0) return;

    const touch = event.touches[0];
    const { x, y } = this.toBoard(touch.clientX, touch.clientY);

    // Only prevent default if touch is on the canvas (not on buttons)
    if (
      x >= 0 &&
      x <= this.CANVAS_SIZE &&
      y >= 0 &&
      y <= this.CANVAS_SIZE + this.CANVAS_UI_HEIGHT
    ) {
      event.preventDefault(); // Prevent scrolling only when touching canvas
    }

    switch (this.currentState) {
      case GameState.MENU:
        this.handleMenuClick(x, y);
        break;
      case GameState.PLAYING:
        this.handleGameClick(x, y);
        break;
      case GameState.OPTIONS:
        this.handleOptionsClick(x, y);
        break;
      case GameState.GAME_OVER:
        this.handleGameOverClick(x, y);
        break;
      case GameState.CHOOSE_UPGRADE:
        this.handleChooseUpgradeClick(x, y);
        break;
      case GameState.LEADERBOARD:
        this.handleLeaderboardClick(x, y);
        break;
      case GameState.LEADERBOARD_NAME_INPUT:
        this.handleLeaderboardNameInputClick(x, y);
        break;
      case GameState.GAUNTLET_WIN:
        this.handleGauntletWinClick(x, y);
        break;
    }
  }

  @HostListener('touchmove', ['$event'])
  onTouchMove(event: TouchEvent) {
    if (event.touches.length === 0) return;

    const touch = event.touches[0];
    const { x, y } = this.toBoard(touch.clientX, touch.clientY);

    // Only prevent default if touch is on the canvas
    if (
      x >= 0 &&
      x <= this.CANVAS_SIZE &&
      y >= 0 &&
      y <= this.CANVAS_SIZE + this.CANVAS_UI_HEIGHT
    ) {
      event.preventDefault(); // Prevent scrolling only when touching canvas
    }

    // Handle slider dragging in options menu
    if (this.currentState === GameState.OPTIONS) {
      if (this.isDraggingBGM) {
        const sliderX = this.CANVAS_SIZE / 2 - 100;
        const relativeX = x - sliderX;
        this.settings.bgmVolume = Math.max(0, Math.min(1, relativeX / 200));
        this.updateBGMVolume();
      } else if (this.isDraggingSFX) {
        const sliderX = this.CANVAS_SIZE / 2 - 100;
        const relativeX = x - sliderX;
        this.settings.sfxVolume = Math.max(0, Math.min(1, relativeX / 200));
        this.updateSFXVolume();
      }
      return;
    }

    // Handle grid selection in playing state
    if (this.currentState !== GameState.PLAYING || !this.isSelecting) return;

    const gridX = Math.floor(x / this.CELL_SIZE);
    const gridY = Math.floor(y / this.CELL_SIZE);

    if (gridX >= 0 && gridX < this.GRID_SIZE && gridY >= 0 && gridY < this.GRID_SIZE) {
      this.selectionEnd = { x: gridX, y: gridY };
      this.updateSelection();
    }
  }

  @HostListener('touchend', ['$event'])
  onTouchEnd(event: TouchEvent) {
    // Stop slider dragging and play test sound for SFX slider
    const wasDraggingSFX = this.isDraggingSFX;
    this.isDraggingBGM = false;
    this.isDraggingSFX = false;

    // Play test sound when SFX slider is released
    if (wasDraggingSFX && this.playerAttackSound1) {
      this.playerAttackSound1.currentTime = 0; // Reset to beginning
      this.playerAttackSound1.volume = this.settings.sfxVolume;
      this.playerAttackSound1.play().catch(() => {}); // Ignore play errors
    }

    if (this.currentState !== GameState.PLAYING) return;
    if (!this.isSelecting) return;

    this.isSelecting = false;

    // Check if selection matches target
    if (this.selectedSum === this.targetNumber) {
      this.processMatch();
    } else {
      // Clear selection
      this.clearSelection();
    }
  }

  private startGame() {
    // Reset game state
    this.score = 0;
    this.level = 1;
    this.targetNumber = 10; // Reset target to initial value
    this.enemyAttackTimer = 0;
    this.scramblesRemaining = this.SCRAMBLES_PER_LEVEL; // Reset scrambles
    this.currentScrambleSeedIndex = 0; // Reset scramble seed index
    this.isScrambling = false;
    this.scrambleTimer = 0;
    this.damageMultiplier = 1.0; // Reset damage multiplier
    this.healthMultiplier = 1.0; // Reset health multiplier
    this.damageUpgradeCount = 0; // Reset damage upgrade counter
    this.healthUpgradeCount = 0; // Reset health upgrade counter
    this.assistUpgradeCount = 0; // Reset assist upgrade counter
    this.healthBonus = 0; // Reset health bonus
    this.damageBonus = 0; // Reset damage bonus
    this.damageBase = this.NORMAL_DAMAGE_BASE; // Reset damage base
    this.enemyMaxHealth = this.ENEMY_MAX_HEALTH; // Reset enemy max health
    this.nextAttackSprite = 1; // Reset attack alternation
    this.clearSelection();
    this.createGrid();

    // Log the grid seed for debugging
    console.log('Grid seed for level', this.level, ':', this.currentGridSeed);

    // Apply difficulty settings (now handles both player and enemy health)
    this.applyDifficultySettings();

    // Update audio volumes
    this.updateBGMVolume();
    this.updateSFXVolume();

    // Start BGM when game begins (if not already playing)
    if (this.bgmAudio && this.bgmAudio.paused) {
      this.startBGM();
    }

    // Start recording for the first level (only in normal mode)
    if (!this.isGauntletMode) {
      this.startRecording();
    }

    // Start playing
    this.currentState = GameState.PLAYING;
  }

  private applyDifficultySettings() {
    switch (this.settings.difficulty) {
      case 'easy':
        this.playerHealth = Math.floor(this.EASY_HEALTH + this.healthBonus);
        this.damageBase = this.EASY_DAMAGE_BASE;
        // Scale enemy health so it takes same number of hits: 450 * (8/10) = 360
        this.enemyMaxHealth = Math.floor(
          this.ENEMY_MAX_HEALTH * (this.EASY_DAMAGE_BASE / this.NORMAL_DAMAGE_BASE),
        );
        this.enemyHealth = this.enemyMaxHealth;
        break;
      case 'normal':
        this.playerHealth = Math.floor(this.MAX_HEALTH + this.healthBonus);
        this.damageBase = this.NORMAL_DAMAGE_BASE;
        // Standard enemy health: 450
        this.enemyMaxHealth = this.ENEMY_MAX_HEALTH;
        this.enemyHealth = this.enemyMaxHealth;
        break;
      case 'hard':
        this.playerHealth = Math.floor(this.HARD_HEALTH + this.healthBonus);
        this.damageBase = this.HARD_DAMAGE_BASE;
        // Scale enemy health so it takes same number of hits: 450 * (12/10) = 540
        this.enemyMaxHealth = Math.floor(
          this.ENEMY_MAX_HEALTH * (this.HARD_DAMAGE_BASE / this.NORMAL_DAMAGE_BASE),
        );
        this.enemyHealth = this.enemyMaxHealth;
        break;
    }
  }

  private getDifficultyMultiplier(): number {
    switch (this.settings.difficulty) {
      case 'easy':
        return 0.75;
      case 'normal':
        return 1.0;
      case 'hard':
        return 1.25;
      default:
        return 1.0; // Default to normal
    }
  }

  private updateSelection() {
    // Clear previous selection
    this.clearSelection();

    const startX = Math.min(this.selectionStart.x, this.selectionEnd.x);
    const startY = Math.min(this.selectionStart.y, this.selectionEnd.y);
    const endX = Math.max(this.selectionStart.x, this.selectionEnd.x);
    const endY = Math.max(this.selectionStart.y, this.selectionEnd.y);

    this.selectedSum = 0;

    for (let y = startY; y <= endY; y++) {
      for (let x = startX; x <= endX; x++) {
        this.grid[y][x].selected = true;
        this.selectedSum += this.grid[y][x].value;
      }
    }
  }

  private clearSelection() {
    for (let y = 0; y < this.GRID_SIZE; y++) {
      for (let x = 0; x < this.GRID_SIZE; x++) {
        this.grid[y][x].selected = false;
      }
    }
    this.selectedSum = 0;
  }

  scrambleBoard() {
    // In gauntlet mode, use the next scramble seed from the replay (there should always be 3 available)
    if (this.isGauntletMode && this.replayToPlay) {
      const seed = this.replayToPlay.scrambleSeeds[this.currentScrambleSeedIndex];
      this.currentScrambleSeedIndex++;
      this.seededScrambleBoard(seed);
      return;
    }

    // Use the next pre-generated seed for this scramble (normal mode)
    if (
      !this.isRecording ||
      !this.currentRecording ||
      this.currentScrambleSeedIndex >= this.currentRecording.scrambleSeeds.length
    ) {
      console.log('No more scramble seeds available or not recording');
      return;
    }

    const seed = this.currentRecording.scrambleSeeds[this.currentScrambleSeedIndex];
    this.currentScrambleSeedIndex++;

    this.seededScrambleBoard(seed);
  }

  private finishScrambling() {
    this.isScrambling = false;
    this.scrambleTimer = 0;
    this.scrambleAnimation = [];
  }

  private processMatch() {
    // Calculate proper bounds (same as updateSelection)
    const startX = Math.min(this.selectionStart.x, this.selectionEnd.x);
    const startY = Math.min(this.selectionStart.y, this.selectionEnd.y);
    const endX = Math.max(this.selectionStart.x, this.selectionEnd.x);
    const endY = Math.max(this.selectionStart.y, this.selectionEnd.y);

    // Count tiles with values and assist tiles using correct bounds
    let tilesWithValues = 0;
    let assistTiles = 0;
    for (let y = startY; y <= endY; y++) {
      for (let x = startX; x <= endX; x++) {
        if (this.grid[y][x].value !== 0) {
          tilesWithValues++;
          if (this.grid[y][x].type === 'assist') {
            assistTiles++;
          }
        }
      }
    }

    // Calculate total tiles in selection and empty tiles
    const totalTilesInSelection = (endX - startX + 1) * (endY - startY + 1);
    const emptyTiles = totalTilesInSelection - tilesWithValues;

    // Mark cells for removal using correct bounds
    for (let y = startY; y <= endY; y++) {
      for (let x = startX; x <= endX; x++) {
        this.grid[y][x].value = 0; // Mark for removal
      }
    }

    // Deal damage to enemy proportional to score earned (rounded to nearest whole number)
    let damageDealt = Math.round(tilesWithValues * (this.damageBase + this.damageBonus));

    // Record the damage action immediately (when player input occurs)
    this.recordAction('damage', damageDealt);

    // Delay the actual damage application and visual effects by 300ms
    setTimeout(() => {
      this.applyPlayerDamageToEnemy(damageDealt);
    }, 300);

    // Apply assist tile effects - use predetermined effects from spawn
    let totalHealAmount = 0;
    let totalAssistDamage = 0;
    let healingTiles = 0;

    if (assistTiles > 0) {
      // Use the predetermined effects from when tiles were spawned
      for (let y = startY; y <= endY; y++) {
        for (let x = startX; x <= endX; x++) {
          if (this.grid[y][x].type === 'assist' && this.grid[y][x].assistEffect) {
            if (this.grid[y][x].assistEffect === 'heal') {
              totalHealAmount += 8; // 8 HP per healing tile
              healingTiles++;
            } else if (this.grid[y][x].assistEffect === 'damage') {
              totalAssistDamage += Math.round(2 * (this.damageBase + this.damageBonus)); // 2x damage per damage tile
            }
          }
        }
      }

      // Apply healing effect if any tiles rolled heal
      if (totalHealAmount > 0) {
        // Record the healing action
        this.recordAction('healing', totalHealAmount, true);

        // Trigger monk animation immediately
        this.startMonkAnimation();

        // Play heal sound effect at 20% volume
        if (this.healSound && this.windowHasFocus && !this.settings.muted) {
          this.healSound.volume = 0.2; // 20% volume
          this.healSound.currentTime = 0; // Reset to beginning
          this.healSound.play().catch(() => {}); // Ignore play errors
        }

        // Delay the actual healing to match monk animation timing (after fade in)
        setTimeout(() => {
          this.playerHealth += totalHealAmount; // Allow over-healing beyond maximum health
        }, 1000); // Delay by 1000ms so heal happens when monk is fully visible

        // Create healing text above player (also delayed to match healing)
        setTimeout(() => {
          const playerX = this.PLAYER_X;
          const playerY = this.PLAYER_Y;
          this.damageTexts.push({
            x: playerX - 20, // Position to the left of player
            y: playerY - 30, // Position above player
            value: totalHealAmount,
            lifetime: 0,
            maxLifetime: 500,
            type: 'player',
            isHealing: true,
          });
        }, 1000);
      }

      // Apply damage effect if any tiles rolled damage
      if (totalAssistDamage > 0) {
        // Record the assist damage action
        this.recordAction('damage', totalAssistDamage, true);

        // Trigger archer shoot animation immediately
        this.startArcherShootAnimation();

        // Play elastic twang sound with slight delay from archer fade in
        setTimeout(() => {
          if (this.elasticTwangSound && this.windowHasFocus && !this.settings.muted) {
            this.elasticTwangSound.volume = 0.08; // Moderate volume
            this.elasticTwangSound.currentTime = 0; // Reset to beginning
            this.elasticTwangSound.play().catch(() => {}); // Ignore play errors
          }
        }, 500); // Delay by 500ms after archer animation starts (after fade in)

        setTimeout(() => {
          this.applyPlayerDamageToEnemy(totalAssistDamage);
          // Trigger arrow animation when damage is applied
          this.startArrowAnimation();
        }, 1300); // Delay by 1.3 seconds to match animation timing
      }
    }

    // Calculate score earned from this match (including bonus for empty tiles and assist damage)
    const baseScore = tilesWithValues * (this.damageBase + this.damageBonus);
    const emptyTileBonus = emptyTiles * 1; // 1 point per empty tile
    const assistDamageScore = totalAssistDamage; // Assist damage also contributes to score
    const scoreEarned = baseScore + emptyTileBonus + assistDamageScore;

    // Update total score
    this.score += scoreEarned;

    // Trigger attack animation
    this.triggerAttackAnimation();

    // Clear selection
    this.clearSelection();
  }

  private triggerAttackAnimation() {
    if (this.loadedAssets['attackSprites'] && !this.isAttacking) {
      this.isAttacking = true;
      this.attackAnimationFrame = 0;
      this.attackAnimationTimer = 0;
      // Alternate between attack 1 and 2
      this.currentAttackSprite = this.nextAttackSprite;
      this.nextAttackSprite = this.nextAttackSprite === 1 ? 2 : 1;

      // Play attack sound effect
      if (
        this.settings.sfxVolume > 0 &&
        this.loadedAssets['soundEffects'] &&
        this.windowHasFocus &&
        !this.settings.muted
      ) {
        if (this.currentAttackSprite === 1 && this.playerAttackSound1) {
          this.playerAttackSound1.currentTime = 0; // Reset to beginning
          this.playerAttackSound1.play().catch(() => {}); // Ignore play errors
        } else if (this.currentAttackSprite === 2 && this.playerAttackSound2) {
          this.playerAttackSound2.currentTime = 0; // Reset to beginning
          this.playerAttackSound2.play().catch(() => {}); // Ignore play errors
        }
      }
    }
  }

  private resetGameState() {
    // Reset all game state to initial values
    this.score = 0;
    this.lastHealthBonus = 0;
    this.lastScrambleBonus = 0;
    this.level = 1;
    this.targetNumber = 10; // Reset target to initial value
    this.playerHealth = this.MAX_HEALTH;
    this.enemyHealth = this.ENEMY_MAX_HEALTH; // Set to enemy max health
    this.scramblesRemaining = this.SCRAMBLES_PER_LEVEL; // Reset scrambles
    this.currentScrambleSeedIndex = 0; // Reset scramble seed index
    this.isScrambling = false;
    this.scrambleTimer = 0;
    this.scrambleAnimation = [];
    this.damageMultiplier = 1.0; // Reset damage multiplier
    this.healthBonus = 0; // Reset health bonus
    this.damageBonus = 0; // Reset damage bonus
    this.assistBonus = 0; // Reset assist bonus
    this.damageUpgradeCount = 0; // Reset upgrade counts
    this.healthUpgradeCount = 0;
    this.assistUpgradeCount = 0;
    this.enemyAttackTimer = 0; // Reset enemy attack timer
    this.playerAttackTimer = 0; // Reset player attack timer
    this.isEnemyAttacking = false; // Reset attack states
    this.isAttacking = false;
    this.isEnemyHealing = false;
    this.isReplayComplete = false;
    this.replayToPlay = null; // Clear any replay data
    this.isGauntletMode = false; // Reset to normal mode
    this.currentReplayActionIndex = 0;
    this.nextEnemyAttackTime = 0;
    this.averageDPS = 0;
    this.currentReplayAttackSprite = 1;
    // Reset animation states
    this.animationFrame = 0;
    this.animationTimer = 0;
    this.enemyAnimationFrame = 0;
    this.enemyAnimationTimer = 0;
    this.attackAnimationFrame = 0;
    this.attackAnimationTimer = 0;
    this.enemyAttackAnimationFrame = 0;
    this.enemyAttackAnimationTimer = 0;
    this.isMonkAnimationActive = false;
    this.isHealEffectActive = false;
    this.isArcherShootActive = false;
    this.isArrowActive = false;
    this.runningAnimationFrame = 0;
    this.runningAnimationTimer = 0;
    this.monkAnimationFrame = 0;
    this.monkAnimationTimer = 0;
    this.healEffectFrame = 0;
    this.archerShootFrame = 0;
    this.archerShootTimer = 0;
    this.arrowTimer = 0;
    // Clear damage texts
    this.damageTexts = [];
    // Reset selection state
    this.isSelecting = false;
    this.selectionStart = { x: 0, y: 0 };
    this.selectionEnd = { x: 0, y: 0 };
    this.selectedSum = 0;
  }

  private gameOver() {
    // Stop recording without saving (player lost)
    this.stopRecording(false);

    // Reset game
    this.score = 0;
    this.lastHealthBonus = 0;
    this.lastScrambleBonus = 0;
    this.level = 1;
    this.targetNumber = 10; // Reset target to initial value
    this.playerHealth = this.MAX_HEALTH;
    this.enemyHealth = this.ENEMY_MAX_HEALTH; // Set to enemy max health
    this.scramblesRemaining = this.SCRAMBLES_PER_LEVEL; // Reset scrambles
    this.currentScrambleSeedIndex = 0; // Reset scramble seed index
    this.isScrambling = false;
    this.scrambleTimer = 0;
    this.scrambleAnimation = [];
    this.damageMultiplier = 1.0; // Reset damage multiplier
    this.healthBonus = 0; // Reset health bonus
    this.damageBonus = 0; // Reset damage bonus
    this.createGrid();
  }

  private calculateNextTarget(): number {
    // Increase by 1 or 2 randomly from current target
    const increase = Math.random() < 0.5 ? 1 : 2;
    return this.targetNumber + increase;
  }

  private nextLevel() {
    console.log(
      'nextLevel called, isGauntletMode:',
      this.isGauntletMode,
      'gauntletWins:',
      this.gauntletWins,
    );
    this.score += 500 * this.level; // Add level completion bonus
    this.level++;

    // Clear any ongoing animations from the previous level
    this.scrambleAnimation = [];
    this.isMonkAnimationActive = false;
    this.isHealEffectActive = false;
    this.isArcherShootActive = false;
    this.isArrowActive = false;

    // Check for Gauntlet win condition
    if (this.isGauntletMode) {
      this.gauntletWins++;
      console.log('Gauntlet win check: gauntletWins now', this.gauntletWins);

      // Victory is now handled in the enemy death check above
    }

    this.targetNumber = this.nextTarget; // Use the pre-calculated next target
    this.scramblesRemaining = this.SCRAMBLES_PER_LEVEL; // Reset scrambles for new level
    this.currentScrambleSeedIndex = 0; // Reset scramble seed index for new level
    this.nextAttackSprite = 1; // Reset attack alternation for new level
    this.enemyAttackTimer = 0; // Reset enemy attack timer for new level
    this.isReplayComplete = false; // Reset replay completion flag for new level
    this.currentReplayAttackSprite = 1; // Reset replay sound alternation for new level

    // Reset replay playback timing for gauntlet mode to ensure delay on each level
    if (this.isGauntletMode) {
      this.replayPlaybackStartTime = 0; // Reset so delay is applied on new level
      this.currentReplayActionIndex = 0; // Reset action index for new level
    }

    // Reset player health and enemy health to maximum for new level
    if (this.isGauntletMode && this.replayToPlay) {
      // In gauntlet mode, preserve the replay-based enemy health
      this.enemyMaxHealth = this.replayToPlay.playerHealthAtStart;
      this.enemyHealth = this.enemyMaxHealth;
      this.playerHealth = 120 + this.healthBonus; // Apply accumulated health bonus
    } else {
      // Normal mode - apply difficulty settings
      this.applyDifficultySettings();
    }

    // Create new grid for normal mode, Gauntlet mode grid is loaded in pickNewGauntletReplay
    if (!this.isGauntletMode) {
      this.createGrid();
    }

    // Log the grid seed for debugging
    console.log('Grid seed for level', this.level, ':', this.currentGridSeed);

    // Start recording for the new level (only in normal mode)
    if (!this.isGauntletMode) {
      this.startRecording();
    }

    this.currentState = GameState.PLAYING; // Return to playing after upgrade choice
  }

  restartGame() {
    this.isGauntletMode = false; // Reset gauntlet mode when restarting
    this.gameOver();
    this.currentState = GameState.MENU;
  }

  toggleMute() {
    this.settings.muted = !this.settings.muted;
    this.updateBGMVolume();
    this.updateSFXVolume();
    this.cdr.markForCheck();
  }

  onMobileInputBeforeInput(event: InputEvent) {
    // Prevent default input behavior and handle manually to ensure cursor positioning
    event.preventDefault();

    // Only handle insertText events (actual character input)
    if (event.inputType === 'insertText' && event.data && this.leaderboardNameInput.length < 10) {
      // Append the new character to the end
      this.leaderboardNameInput += event.data;

      // Update input value and ensure cursor is at the end
      if (this.mobileInput) {
        const input = this.mobileInput.nativeElement;
        input.value = this.leaderboardNameInput;
        input.setSelectionRange(this.leaderboardNameInput.length, this.leaderboardNameInput.length);
      }
    } else if (event.inputType === 'deleteContentBackward') {
      // Handle backspace
      this.leaderboardNameInput = this.leaderboardNameInput.slice(0, -1);

      if (this.mobileInput) {
        const input = this.mobileInput.nativeElement;
        input.value = this.leaderboardNameInput;
        input.setSelectionRange(this.leaderboardNameInput.length, this.leaderboardNameInput.length);
      }
    }
  }

  // Mobile input methods for virtual keyboard support
  getMobileInputPosition() {
    // Position the input slightly off-screen but still accessible for iOS
    // iOS Safari sometimes has issues with inputs positioned too far off-screen
    const canvasRect = this.canvas.nativeElement.getBoundingClientRect();
    return {
      left: canvasRect.left + 10, // Position near the canvas but not interfering
      top: canvasRect.top + this.CANVAS_SIZE + 10, // Below the canvas
      width: 1,
      height: 1,
    };
  }

  onMobileInputChange(event: Event) {
    // Fallback for browsers that don't support beforeinput
    // Update the canvas display when mobile input changes
    this.leaderboardNameInput = (event.target as HTMLInputElement).value;
    // Ensure cursor stays at the end after input changes
    requestAnimationFrame(() => {
      if (this.mobileInput) {
        const input = this.mobileInput.nativeElement;
        input.setSelectionRange(this.leaderboardNameInput.length, this.leaderboardNameInput.length);
      }
    });
  }

  // Replay recording methods
  private startRecording() {
    this.isRecording = true;

    // Pre-generate all scramble seeds for this level
    const scrambleSeeds: number[] = [];
    for (let i = 0; i < this.SCRAMBLES_PER_LEVEL; i++) {
      scrambleSeeds.push(Math.floor(Math.random() * 1000000));
    }

    this.currentRecording = {
      sessionId: this.sessionId,
      target: this.targetNumber,
      difficulty: this.settings.difficulty,
      startTime: performance.now(),
      endTime: 0,
      actions: [],
      totalDamageDealt: 0,
      enemyHealthAtStart: this.enemyHealth,
      playerHealthAtStart: this.playerHealth,
      gridSeed: this.currentGridSeed, // Store the seed used to generate this grid
      scrambleSeeds: scrambleSeeds, // Pre-generated scramble seeds for the level
      playerName: this.sessionPlayerName, // Use the session player name
    };
    console.log(
      'Started recording for level',
      this.level,
      'target:',
      this.targetNumber,
      'grid seed:',
      this.currentGridSeed,
      'with',
      scrambleSeeds.length,
      'scramble seeds',
      'player:',
      this.sessionPlayerName,
    );
  }

  private stopRecording(save: boolean = false) {
    if (!this.isRecording || !this.currentRecording) {
      console.log('Not recording, cannot stop');
      return;
    }

    this.isRecording = false;
    this.currentRecording.endTime = performance.now();

    if (save) {
      console.log('Saving recording with', this.currentRecording.actions.length, 'actions');
      this.numberCrunchService.saveReplay(this.currentRecording);
    } else {
      console.log('Discarding recording');
    }

    this.currentRecording = null;
  }

  // Seeded random function for deterministic scrambling
  private seededRandom(seed: number): number {
    const x = Math.sin(seed) * 10000;
    return x - Math.floor(x);
  }

  // Deterministic scramble using seed
  private seededScrambleBoard(seed: number) {
    if (
      this.currentState !== GameState.PLAYING ||
      this.isScrambling ||
      this.scramblesRemaining <= 0
    ) {
      return;
    }

    // Record the scramble action with seed (only during live gameplay, not replay)
    if (!this.replayToPlay) {
      this.recordAction('scramble', seed);
    }

    // Play scramble sound effect
    if (this.scrambleSound && this.windowHasFocus && !this.settings.muted) {
      this.scrambleSound.currentTime = 0;
      this.scrambleSound.play().catch(() => {});
    }

    this.isScrambling = true;
    this.scrambleTimer = 0;
    this.scramblesRemaining--;

    // Collect all non-zero cells with their positions
    const originalCells: {
      x: number;
      y: number;
      value: number;
      type: string;
      assistEffect?: 'heal' | 'damage';
    }[] = [];
    for (let y = 0; y < this.GRID_SIZE; y++) {
      for (let x = 0; x < this.GRID_SIZE; x++) {
        if (this.grid[y][x].value !== 0) {
          originalCells.push({
            x,
            y,
            value: this.grid[y][x].value,
            type: this.grid[y][x].type || 'normal',
            assistEffect: this.grid[y][x].assistEffect as 'heal' | 'damage',
          });
        }
      }
    }

    // Create deterministic shuffled assignment using seed
    const shuffledIndices: number[] = [];
    for (let i = 0; i < originalCells.length; i++) {
      shuffledIndices.push(i);
    }

    // Seeded shuffle
    let rngSeed = seed;
    for (let i = shuffledIndices.length - 1; i > 0; i--) {
      rngSeed = (rngSeed * 9301 + 49297) % 233280; // Simple LCG
      const j = Math.floor((rngSeed / 233280) * (i + 1));
      [shuffledIndices[i], shuffledIndices[j]] = [shuffledIndices[j], shuffledIndices[i]];
    }

    // Create animation data
    this.scrambleAnimation = [];
    let cellIndex = 0;
    for (let y = 0; y < this.GRID_SIZE; y++) {
      for (let x = 0; x < this.GRID_SIZE; x++) {
        if (this.grid[y][x].value !== 0) {
          const sourceCell = originalCells[shuffledIndices[cellIndex]];

          this.scrambleAnimation.push({
            oldPos: {
              x: sourceCell.x * this.CELL_SIZE + this.CELL_SIZE / 2,
              y: sourceCell.y * this.CELL_SIZE + this.CELL_SIZE / 2,
            },
            newPos: {
              x: x * this.CELL_SIZE + this.CELL_SIZE / 2,
              y: y * this.CELL_SIZE + this.CELL_SIZE / 2,
            },
            value: sourceCell.value,
            type: sourceCell.type || 'normal',
            assistEffect: sourceCell.assistEffect as 'heal' | 'damage',
          });

          this.grid[y][x].value = sourceCell.value;
          this.grid[y][x].type = (sourceCell.type as 'normal' | 'assist') || 'normal';
          this.grid[y][x].assistEffect = sourceCell.assistEffect as 'heal' | 'damage' | undefined;
          cellIndex++;
        }
      }
    }
  }

  // Load grid from replay seed
  private loadGridFromReplaySeed(replay: LevelRecording) {
    this.currentGridSeed = replay.gridSeed;
    this.currentScrambleSeedIndex = 0; // Reset scramble seed index for replay
    this.createGridFromSeed(replay.gridSeed);
  }

  private recordAction(
    type: 'damage' | 'scramble' | 'healing',
    amount?: number,
    isAssist?: boolean,
  ) {
    if (!this.isRecording || !this.currentRecording) {
      console.log('Not recording, cannot record action:', type);
      return;
    }

    // Limit actions to 40 per recording
    if (this.currentRecording.actions.length >= 40) {
      console.log('Action limit reached, not recording:', type);
      return;
    }

    const action: ActionEvent = {
      timestamp: performance.now() - this.currentRecording.startTime,
      type,
      amount,
      isAssist,
    };

    this.currentRecording.actions.push(action);
    console.log('Recorded action:', type, amount ? `(${amount})` : '', isAssist ? '(assist)' : '');
  }

  onMobileInputFocus() {
    this.isLeaderboardInputFocused = true;
    // Ensure cursor is at the end of the input text after focus completes
    requestAnimationFrame(() => {
      if (this.mobileInput) {
        const input = this.mobileInput.nativeElement;
        input.value = this.leaderboardNameInput;
        input.setSelectionRange(this.leaderboardNameInput.length, this.leaderboardNameInput.length);
      }
    });
  }

  onMobileInputBlur() {
    this.isLeaderboardInputFocused = false;
  }

  private getRandomConfettiColor(): string {
    const colors = ['#FF6B6B', '#4ECDC4', '#45B7D1', '#FFA07A', '#98D8C8', '#F7DC6F', '#BB8FCE'];
    return colors[Math.floor(Math.random() * colors.length)];
  }

  private updateConfetti(deltaTime: number) {
    const gravity = 0.04; // Very light gravity for floating effect
    const airResistance = 0.98; // Air resistance for more natural movement
    const fadeSpeed = 0.003; // Slower fade for longer visibility

    for (let i = this.confettiParticles.length - 1; i >= 0; i--) {
      const p = this.confettiParticles[i];

      // Apply gravity
      p.vy += gravity;

      // Update sway motion
      p.swayOffset += p.swaySpeed;
      const swayAmount = Math.sin(p.swayOffset) * 0.8; // Stronger sway

      // Random direction changes for erratic paper movement
      p.lastDirectionChange += deltaTime;
      if (p.lastDirectionChange >= p.directionChangeTimer) {
        // Sudden direction change like paper caught in wind
        p.vx += (Math.random() - 0.5) * 0.6;
        p.lastDirectionChange = 0;
        p.directionChangeTimer = Math.random() * 2000 + 1000; // Reset timer
      }

      // Apply wind force that varies over time
      const windVariation = Math.sin(Date.now() * 0.001 + p.swayOffset) * p.windForce;
      p.vx += windVariation;

      // Apply air resistance
      p.vx *= airResistance;
      p.vy *= airResistance;

      // Update position with sway and current velocity
      p.x += p.vx * deltaTime * 0.1 + swayAmount * deltaTime * 0.03;
      p.y += p.vy * deltaTime * 0.1;

      // Update rotation (faster spinning for paper effect)
      p.rotation += p.rotationSpeed * (1 + Math.abs(p.vx) * 2); // Spin faster when moving

      // Fade out slower
      p.opacity -= fadeSpeed;

      // Remove particles that are off-screen or fully faded
      if (p.y > this.CANVAS_SIZE + this.CANVAS_UI_HEIGHT + 50 || p.opacity <= 0) {
        this.confettiParticles.splice(i, 1);
      }
    }

    // Respawn particles for continuous celebration
    if (this.confettiParticles.length < 60) {
      this.confettiParticles.push({
        x: Math.random() * this.CANVAS_SIZE,
        y: -20,
        vx: (Math.random() - 0.5) * 0.3,
        vy: Math.random() * 0.8 + 0.3,
        color: this.getRandomConfettiColor(),
        size: Math.random() * 6 + 3,
        opacity: 0.8 + Math.random() * 0.2,
        rotation: Math.random() * Math.PI * 2,
        rotationSpeed: (Math.random() - 0.5) * 0.4,
        swayOffset: Math.random() * Math.PI * 2,
        swaySpeed: Math.random() * 0.03 + 0.01,
        windForce: (Math.random() - 0.5) * 0.02,
        lastDirectionChange: 0,
        directionChangeTimer: Math.random() * 2000 + 1000,
      });
    }
  }

  private renderConfetti() {
    this.ctx.save();
    for (const p of this.confettiParticles) {
      this.ctx.globalAlpha = p.opacity;
      this.ctx.fillStyle = p.color;

      // Save context for rotation
      this.ctx.save();
      this.ctx.translate(p.x + p.size / 2, p.y + p.size / 2);
      this.ctx.rotate(p.rotation);

      // Draw irregular paper-like shapes instead of perfect rectangles
      const shapeType = Math.floor(p.swayOffset * 10) % 4; // Pseudo-random shape based on particle

      switch (shapeType) {
        case 0: // Rectangle
          this.ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size);
          break;
        case 1: // Slightly irregular rectangle
          this.ctx.fillRect(-p.size / 2, -p.size / 2, p.size * 0.9, p.size * 1.2);
          break;
        case 2: // Small square
          this.ctx.fillRect(-p.size / 4, -p.size / 4, p.size / 2, p.size / 2);
          break;
        case 3: // Thin rectangle
          this.ctx.fillRect(-p.size / 2, -p.size / 6, p.size, p.size / 3);
          break;
      }

      // Restore context
      this.ctx.restore();
    }
    this.ctx.restore();
  }
}
