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
import { LeaderboardService } from '../../services/leaderboard.service';
import {
  Snowfall,
  drawCase,
  drawFestiveButton,
  drawGarland,
  drawOrnament,
  drawSky,
  drawSnowbank,
  drawSparkles,
  ornamentColor,
} from './holiday-art';
import { MAX_TYPE, ORNAMENT_RADII, OrnamentWorld } from './physics';

/** A short expanding ring where two ornaments merged. */
interface MergeRing {
  x: number;
  y: number;
  color: string;
  age: number;
}

enum GameState {
  LOADING = 'loading',
  MENU = 'menu',
  PLAYING = 'playing',
  GAME_OVER = 'game_over',
  LEADERBOARD = 'leaderboard',
  LEADERBOARD_NAME_INPUT = 'leaderboard_name_input',
}

interface GameSettings {
  bgmVolume: number;
  sfxVolume: number;
  difficulty: 'easy' | 'normal' | 'hard';
  muted: boolean;
}

@Component({
  selector: 'app-ornament-drop',
  imports: [RouterLink, CommonModule, FormsModule],
  templateUrl: './ornament-drop.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './ornament-drop.component.css',
})
export class OrnamentDropComponent implements OnInit, OnDestroy {
  @ViewChild('gameCanvas', { static: true }) canvas!: ElementRef<HTMLCanvasElement>;
  @ViewChild('mobileInput') mobileInput!: ElementRef<HTMLInputElement>;
  private ctx!: CanvasRenderingContext2D;

  // Physics (see physics.ts)
  private world!: OrnamentWorld;
  private rings: MergeRing[] = [];
  private readonly snow = new Snowfall(400, 500);
  private time = 0;

  // Game state
  currentState: GameState = GameState.MENU;
  settings: GameSettings = {
    bgmVolume: 0.25,
    sfxVolume: 0.35,
    difficulty: 'normal',
    muted: false,
  };

  // Game constants
  private readonly CANVAS_SIZE = 400;
  private readonly CANVAS_UI_HEIGHT = 100;
  private canvasScale = 1;

  // Ornament constants
  private readonly ORNAMENT_RADII = ORNAMENT_RADII;
  private readonly CONTAINER_WIDTH = 320;
  private readonly CONTAINER_TOP = 70;
  /** Where dropped ornaments start, above the danger line. */
  private readonly DROP_Y = 45;

  // Container positioning
  private get containerBottom(): number {
    return 70 + (this.CANVAS_SIZE + this.CANVAS_UI_HEIGHT - 70 - 50);
  }

  // Game state
  nextOrnamentType = 0;
  /** The ornament after the next one, shown in the corner. */
  private afterNextType = 0;
  score = 0;
  gameOver = false;

  // Drop cooldown
  private lastDropTime = 0;
  private readonly DROP_COOLDOWN = 500; // 0.5 seconds in milliseconds

  // Game over detection
  private gameStartTime = 0;
  private gameOverWarningStartTime = 0;
  private showingGameOverTimer = false;

  // Mouse tracking
  mouseX = this.CANVAS_SIZE / 2; // Default to center

  // Leaderboard
  leaderboardNameInput = '';
  private isLeaderboardInputFocused = false;
  private pendingLeaderboardScore = 0;

  // Button positions
  private readonly MENU_PLAY_BUTTON = { x: this.CANVAS_SIZE / 2, y: 180, width: 200, height: 50 };
  private readonly MENU_LEADERBOARD_BUTTON = {
    x: this.CANVAS_SIZE / 2,
    y: 250,
    width: 200,
    height: 50,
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

  // Animation
  private animationFrameId: number = 0;
  private lastTime = 0;

  constructor(private cdr: ChangeDetectorRef, private leaderboardService: LeaderboardService) {}

  ngOnInit() {
    // No 2D canvas (canvas disabled, or a test environment): nothing to run.
    if (!this.initializeGame()) return;
    this.startGameLoop();
  }

  ngOnDestroy() {
    if (this.animationFrameId) {
      cancelAnimationFrame(this.animationFrameId);
    }
    this.world?.dispose();
  }

  private initializeGame(): boolean {
    return this.setupCanvas();
  }

  /** Sizes the canvas for the screen (sharp on high-density screens). Safe to call again on resize. */
  private sizeCanvas(): boolean {
    const canvas = this.canvas.nativeElement;
    const isMobile = window.innerWidth <= 768;
    // Full-screen on a phone: fit the whole case on screen (with room for the button under it).
    const scale = isGameScreen()
      ? fitGameScale(this.CANVAS_SIZE, this.CANVAS_SIZE + this.CANVAS_UI_HEIGHT, 56)
      : isMobile
        ? Math.min(window.innerWidth - 32, this.CANVAS_SIZE) / this.CANVAS_SIZE
        : 1;
    this.canvasScale = scale;
    // Draw at the screen's real pixel density so ornaments stay sharp on high-resolution screens.
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const width = this.CANVAS_SIZE * scale;
    const height = (this.CANVAS_SIZE + this.CANVAS_UI_HEIGHT) * scale;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    const ctx = canvas.getContext('2d');
    if (!ctx) return false;
    this.ctx = ctx;
    this.ctx.setTransform(scale * dpr, 0, 0, scale * dpr, 0, 0);

    return true;
  }

  /** Rotating a phone or resizing the window re-fits the canvas without restarting the game. */
  @HostListener('window:resize')
  onResize(): void {
    if (this.ctx) this.sizeCanvas();
  }

  private setupCanvas(): boolean {
    const canvas = this.canvas.nativeElement;
    if (!this.sizeCanvas()) return false;

    const left = (this.CANVAS_SIZE - this.CONTAINER_WIDTH) / 2;
    this.world = new OrnamentWorld({
      left,
      right: left + this.CONTAINER_WIDTH,
      top: this.CONTAINER_TOP,
      bottom: this.containerBottom,
    });

    // Set up input event listeners
    canvas.addEventListener('mousemove', (event) => {
      const rect = canvas.getBoundingClientRect();
      this.mouseX = (event.clientX - rect.left) / this.canvasScale;
    });

    canvas.addEventListener('click', (event) => {
      if (this.currentState === GameState.PLAYING) {
        this.handleGameClick(event);
      } else if (this.currentState === GameState.MENU) {
        this.handleMenuClick(event);
      } else if (this.currentState === GameState.GAME_OVER) {
        this.handleGameOverClick(event);
      } else if (this.currentState === GameState.LEADERBOARD) {
        this.handleLeaderboardClick(event);
      }
    });

    // Touch: put a finger down and drag to aim, lift to drop. Only touches that start during
    // play drop a ornament, so the tap on "Play" doesn't drop one too.
    const touchX = (touch: Touch) => (touch.clientX - canvas.getBoundingClientRect().left) / this.canvasScale;
    let aiming = false;
    canvas.addEventListener(
      'touchstart',
      (event) => {
        event.preventDefault();
        const touch = event.touches[0];
        this.mouseX = touchX(touch);
        aiming = this.currentState === GameState.PLAYING;
        if (aiming) return; // drop on release
        if (this.currentState === GameState.MENU) {
          this.handleMenuClick(event);
        } else if (this.currentState === GameState.GAME_OVER) {
          this.handleGameOverClick(event);
        } else if (this.currentState === GameState.LEADERBOARD) {
          this.handleLeaderboardClick(event);
        }
      },
      { passive: false },
    );
    canvas.addEventListener(
      'touchmove',
      (event) => {
        event.preventDefault();
        this.mouseX = touchX(event.touches[0]);
      },
      { passive: false },
    );
    canvas.addEventListener('touchend', (event) => {
      event.preventDefault();
      if (aiming && this.currentState === GameState.PLAYING) this.handleGameClick(event);
      aiming = false;
    });
    return true;
  }

  private startGameLoop() {
    const gameLoop = (currentTime: number) => {
      const deltaTime = this.lastTime ? currentTime - this.lastTime : 0;
      this.lastTime = currentTime;

      this.update(deltaTime);
      this.render();

      this.animationFrameId = requestAnimationFrame(gameLoop);
    };

    this.animationFrameId = requestAnimationFrame(gameLoop);
  }

  private update(deltaTime: number) {
    this.time += deltaTime;
    this.snow.update(deltaTime);
    this.rings = this.rings.filter((ring) => (ring.age += deltaTime) < 450);
    if (this.currentState !== GameState.PLAYING) return;

    // Physics runs in fixed steps inside the world, so it feels the same at any frame rate.
    for (const merge of this.world.step(deltaTime)) {
      this.score += merge.points;
      const color = ornamentColor(Math.min(merge.type, MAX_TYPE));
      this.rings.push({ x: merge.x, y: merge.y, color, age: 0 });
    }

    this.checkGameOver();
  }

  private checkGameOver() {
    const currentTime = Date.now();

    // Don't check for game over until 0.5 seconds after game start
    if (currentTime - this.gameStartTime < 500) {
      return;
    }

    // Only ornaments that have settled above the danger line count, not ones still falling.
    const ornamentAboveThreshold = this.world.overflowing();

    if (ornamentAboveThreshold) {
      // Start or continue the warning timer
      if (this.gameOverWarningStartTime === 0) {
        this.gameOverWarningStartTime = currentTime;
      }

      const timeSinceWarning = currentTime - this.gameOverWarningStartTime;

      // Show timer after 1 second (showing 3-second countdown)
      if (timeSinceWarning >= 1000 && !this.showingGameOverTimer) {
        this.showingGameOverTimer = true;
      }

      // Game over after 4 seconds
      if (timeSinceWarning >= 4000) {
        this.gameOver = true;
        this.currentState = GameState.GAME_OVER;
        this.pendingLeaderboardScore = this.score;
        this.showingGameOverTimer = false;
      }
    } else {
      // Reset warning timer if no ornaments are above threshold
      this.gameOverWarningStartTime = 0;
      this.showingGameOverTimer = false;
    }
  }

  private render() {
    // A snowy night behind everything
    const height = this.CANVAS_SIZE + this.CANVAS_UI_HEIGHT;
    drawSky(this.ctx, this.CANVAS_SIZE, height);
    this.snow.draw(this.ctx);
    drawGarland(this.ctx, this.CANVAS_SIZE, this.time);

    switch (this.currentState) {
      case GameState.MENU:
        this.renderMenu();
        break;
      case GameState.PLAYING:
        this.renderGame();
        break;
      case GameState.GAME_OVER:
        this.renderGameOver();
        break;
      case GameState.LEADERBOARD:
        this.renderLeaderboard();
        break;
      case GameState.LEADERBOARD_NAME_INPUT:
        this.renderLeaderboardNameInput();
        break;
    }
  }

  private renderMenu() {
    const ctx = this.ctx;
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 34px Arial';
    ctx.textAlign = 'center';
    ctx.fillText('Ornament Drop', this.CANVAS_SIZE / 2, 84);
    ctx.font = '16px Arial';
    ctx.fillStyle = '#ffd86b';
    ctx.fillText('Drop ornaments and merge matching ones!', this.CANVAS_SIZE / 2, 118);

    this.drawButton('Play Game', this.MENU_PLAY_BUTTON.x, this.MENU_PLAY_BUTTON.y, this.MENU_PLAY_BUTTON.width, this.MENU_PLAY_BUTTON.height, '#4CAF50', '');
    this.drawButton(
      'Leaderboard',
      this.MENU_LEADERBOARD_BUTTON.x,
      this.MENU_LEADERBOARD_BUTTON.y,
      this.MENU_LEADERBOARD_BUTTON.width,
      this.MENU_LEADERBOARD_BUTTON.height,
      '#FF9800',
      '',
    );

    // A row of ornaments along the bottom, every size.
    drawSnowbank(ctx, this.CANVAS_SIZE, this.containerBottom, this.CANVAS_UI_HEIGHT);
    let x = 22;
    for (let type = 0; type < 7; type++) {
      const r = ORNAMENT_RADII[type];
      drawOrnament(ctx, x + r, this.containerBottom - r + 6, r, type, Math.sin(this.time / 900 + type) * 0.15, 1);
      x += r * 2 + 6;
    }
  }


  private renderGame() {
    // Draw the glass case
    this.drawCauldron();

    // Draw ornaments
    for (const ornament of this.world.all()) {
      const { position, angle, circleRadius } = ornament.body;
      drawOrnament(this.ctx, position.x, position.y, circleRadius ?? this.ORNAMENT_RADII[ornament.type], ornament.type, angle, 1);
    }

    // Sparkles where ornaments merged
    for (const ring of this.rings) drawSparkles(this.ctx, ring.x, ring.y, ring.color, ring.age / 450);

    // The ornament about to drop, with a guide line showing where it will fall
    if (this.currentState === GameState.PLAYING) {
      const containerX = (this.CANVAS_SIZE - this.CONTAINER_WIDTH) / 2;
      const ornamentRadius = this.ORNAMENT_RADII[this.nextOrnamentType];
      const constrainedX = Math.max(
        containerX + ornamentRadius,
        Math.min(containerX + this.CONTAINER_WIDTH - ornamentRadius, this.mouseX),
      );
      this.ctx.strokeStyle = 'rgba(255, 255, 255, 0.3)';
      this.ctx.lineWidth = 2;
      this.ctx.setLineDash([4, 6]);
      this.ctx.beginPath();
      this.ctx.moveTo(constrainedX, this.DROP_Y + ornamentRadius);
      this.ctx.lineTo(constrainedX, this.containerBottom);
      this.ctx.stroke();
      this.ctx.setLineDash([]);
      const ready = Date.now() - this.lastDropTime >= this.DROP_COOLDOWN;
      drawOrnament(this.ctx, constrainedX, this.DROP_Y, ornamentRadius, this.nextOrnamentType, 0, ready ? 1 : 0.45);
    }

    // Draw game over warning timer
    if (this.showingGameOverTimer && this.gameOverWarningStartTime > 0) {
      const currentTime = Date.now();
      const timeSinceWarning = currentTime - this.gameOverWarningStartTime;
      const remainingTime = Math.max(0, Math.ceil((4000 - timeSinceWarning) / 1000));

      // Draw warning background
      this.ctx.fillStyle = 'rgba(200, 16, 46, 0.88)';
      this.ctx.beginPath();
      this.ctx.roundRect(this.CANVAS_SIZE / 2 - 50, this.CANVAS_SIZE / 2 - 30, 100, 60, 12);
      this.ctx.fill();

      // Draw timer text
      this.ctx.fillStyle = '#FFFFFF';
      this.ctx.font = 'bold 24px Arial';
      this.ctx.textAlign = 'center';
      this.ctx.fillText(remainingTime.toString(), this.CANVAS_SIZE / 2, this.CANVAS_SIZE / 2 + 10);

      // Draw warning text
      this.ctx.font = '12px Arial';
      this.ctx.fillText('GAME OVER', this.CANVAS_SIZE / 2, this.CANVAS_SIZE / 2 - 10);
    }

    // The snowbank with the next ornament and the score
    drawSnowbank(this.ctx, this.CANVAS_SIZE, this.containerBottom + 4, this.CANVAS_UI_HEIGHT);
    drawOrnament(this.ctx, 70, this.CANVAS_SIZE + 66, this.ORNAMENT_RADII[this.afterNextType] * 0.6, this.afterNextType, 0, 1);

    this.ctx.fillStyle = '#1b3358';
    this.ctx.font = '16px Arial';
    this.ctx.textAlign = 'left';
    this.ctx.fillText('Next:', 20, this.CANVAS_SIZE + 70);

    // Draw score
    this.ctx.textAlign = 'right';
    this.ctx.fillText(`Score: ${this.score}`, this.CANVAS_SIZE - 20, this.CANVAS_SIZE + 70);
  }

  private renderGameOver() {
    this.renderGame();

    // Overlay
    this.ctx.fillStyle = 'rgba(10, 22, 48, 0.78)';
    this.ctx.fillRect(0, 0, this.CANVAS_SIZE, this.CANVAS_SIZE + this.CANVAS_UI_HEIGHT);

    this.ctx.fillStyle = '#fff';
    this.ctx.font = 'bold 28px Arial';
    this.ctx.textAlign = 'center';
    this.ctx.fillText('Game Over!', this.CANVAS_SIZE / 2, 150);

    this.ctx.font = '20px Arial';
    this.ctx.fillText(`Final Score: ${this.score}`, this.CANVAS_SIZE / 2, 190);

    this.drawButton(
      'Play Again',
      this.GAME_OVER_PLAY_AGAIN_BUTTON.x,
      this.GAME_OVER_PLAY_AGAIN_BUTTON.y,
      this.GAME_OVER_PLAY_AGAIN_BUTTON.width,
      this.GAME_OVER_PLAY_AGAIN_BUTTON.height,
      '#4CAF50',
      '#45a049'
    );
    this.drawButton(
      'Main Menu',
      this.GAME_OVER_MAIN_MENU_BUTTON.x,
      this.GAME_OVER_MAIN_MENU_BUTTON.y,
      this.GAME_OVER_MAIN_MENU_BUTTON.width,
      this.GAME_OVER_MAIN_MENU_BUTTON.height,
      '#f44336',
      '#d32f2f'
    );
  }

  private renderLeaderboard() {
    // Similar to Number Crunch leaderboard rendering
    this.ctx.fillStyle = '#ffffff';
    this.ctx.font = 'bold 24px Arial';
    this.ctx.textAlign = 'center';
    this.ctx.fillText('Leaderboard', this.CANVAS_SIZE / 2, 50);

    this.drawButton(
      'Back',
      this.LEADERBOARD_BACK_BUTTON.x,
      this.LEADERBOARD_BACK_BUTTON.y,
      this.LEADERBOARD_BACK_BUTTON.width,
      this.LEADERBOARD_BACK_BUTTON.height,
      '#f44336',
      '#d32f2f'
    );
  }

  private renderLeaderboardNameInput() {
    // Similar to Number Crunch name input
    this.ctx.fillStyle = '#ffffff';
    this.ctx.font = 'bold 24px Arial';
    this.ctx.textAlign = 'center';
    this.ctx.fillText('Enter Your Name', this.CANVAS_SIZE / 2, 80);

    // Input field background
    this.ctx.fillStyle = '#ffffff';
    this.ctx.fillRect(50, 240, this.CANVAS_SIZE - 100, 40);
    this.ctx.strokeStyle = this.isLeaderboardInputFocused ? '#2196F3' : '#ccc';
    this.ctx.lineWidth = this.isLeaderboardInputFocused ? 2 : 1;
    this.ctx.strokeRect(50, 240, this.CANVAS_SIZE - 100, 40);

    // Input text
    this.ctx.fillStyle = '#333';
    this.ctx.font = '18px Arial';
    this.ctx.textAlign = 'left';
    const displayText = this.leaderboardNameInput || 'Type your name here...';
    this.ctx.fillText(displayText, 60, 265);

    this.drawButton(
      'Submit',
      this.LEADERBOARD_NAME_SUBMIT_BUTTON.x,
      this.LEADERBOARD_NAME_SUBMIT_BUTTON.y,
      this.LEADERBOARD_NAME_SUBMIT_BUTTON.width,
      this.LEADERBOARD_NAME_SUBMIT_BUTTON.height,
      '#4CAF50',
      '#45a049'
    );
    this.drawButton(
      'Skip',
      this.LEADERBOARD_NAME_SKIP_BUTTON.x,
      this.LEADERBOARD_NAME_SKIP_BUTTON.y,
      this.LEADERBOARD_NAME_SKIP_BUTTON.width,
      this.LEADERBOARD_NAME_SKIP_BUTTON.height,
      '#f44336',
      '#d32f2f'
    );
  }

  private drawButton(
    text: string,
    x: number,
    y: number,
    width: number,
    height: number,
    color: string,
    _hoverColor: string,
  ) {
    // Holiday colours: green for go, gold for the leaderboard, red for back or cancel.
    const festive: Record<string, string> = { '#4CAF50': '#1e8f4e', '#FF9800': '#c9962b', '#f44336': '#c8102e' };
    drawFestiveButton(this.ctx, text, x, y, width, height, festive[color] ?? color);
  }


  private drawCauldron() {
    const left = (this.CANVAS_SIZE - this.CONTAINER_WIDTH) / 2;
    drawCase(this.ctx, left, this.CONTAINER_TOP, this.CONTAINER_WIDTH, this.containerBottom, this.gameOverWarningStartTime > 0, this.time);
  }




  private isClickInButton(
    clickX: number,
    clickY: number,
    buttonX: number,
    buttonY: number,
    buttonWidth: number,
    buttonHeight: number
  ): boolean {
    return (
      clickX >= buttonX - buttonWidth / 2 &&
      clickX <= buttonX + buttonWidth / 2 &&
      clickY >= buttonY - buttonHeight / 2 &&
      clickY <= buttonY + buttonHeight / 2
    );
  }

  @HostListener('keydown', ['$event'])
  onKeyDown(event: KeyboardEvent) {
    if (this.currentState === GameState.LEADERBOARD_NAME_INPUT) {
      this.handleLeaderboardNameInputKey(event);
    }
  }

  private handleLeaderboardNameInputKey(event: KeyboardEvent) {
    event.preventDefault();

    if (event.key === 'Enter') {
      this.submitLeaderboardName();
    } else if (event.key === 'Escape') {
      this.skipLeaderboardName();
    } else if (event.key === 'Backspace') {
      this.leaderboardNameInput = this.leaderboardNameInput.slice(0, -1);
    } else if (event.key.length === 1 && this.leaderboardNameInput.length < 10) {
      if (/^[a-zA-Z0-9 ]$/.test(event.key)) {
        this.leaderboardNameInput += event.key;
      }
    }
  }

  private submitLeaderboardName() {
    const name = this.leaderboardNameInput.trim();
    if (name) {
      // Submit to leaderboard (similar to Number Crunch)
      this.leaderboardService.addEntry({
        name: name,
        score: this.pendingLeaderboardScore,
        difficulty: this.settings.difficulty,
        level: 1, // Suika doesn't have levels
        date: new Date(),
      });
    }
    this.currentState = GameState.GAME_OVER;
  }

  private skipLeaderboardName() {
    this.currentState = GameState.GAME_OVER;
  }

  private handleGameClick(event: MouseEvent | TouchEvent) {
    const currentTime = Date.now();
    if (currentTime - this.lastDropTime < this.DROP_COOLDOWN) {
      return; // Prevent spamming drops
    }
    this.lastDropTime = currentTime;

    // Drop the next ornament where the pointer is, and line up the one after.
    this.world.drop(this.mouseX, this.DROP_Y, this.nextOrnamentType);
    this.nextOrnamentType = this.afterNextType;
    this.afterNextType = OrnamentWorld.randomDropType();
  }

  private handleMenuClick(event: MouseEvent | TouchEvent) {
    const rect = this.canvas.nativeElement.getBoundingClientRect();
    const scale = this.canvasScale;
    const clickX = ((event instanceof MouseEvent ? event.clientX : event.touches[0].clientX) - rect.left) / scale;
    const clickY = ((event instanceof MouseEvent ? event.clientY : event.touches[0].clientY) - rect.top) / scale;

    // Check play button
    if (
      clickX >= this.MENU_PLAY_BUTTON.x - this.MENU_PLAY_BUTTON.width / 2 &&
      clickX <= this.MENU_PLAY_BUTTON.x + this.MENU_PLAY_BUTTON.width / 2 &&
      clickY >= this.MENU_PLAY_BUTTON.y - this.MENU_PLAY_BUTTON.height / 2 &&
      clickY <= this.MENU_PLAY_BUTTON.y + this.MENU_PLAY_BUTTON.height / 2
    ) {
      this.startGame();
    }

    // Check leaderboard button
    if (
      clickX >= this.MENU_LEADERBOARD_BUTTON.x - this.MENU_LEADERBOARD_BUTTON.width / 2 &&
      clickX <= this.MENU_LEADERBOARD_BUTTON.x + this.MENU_LEADERBOARD_BUTTON.width / 2 &&
      clickY >= this.MENU_LEADERBOARD_BUTTON.y - this.MENU_LEADERBOARD_BUTTON.height / 2 &&
      clickY <= this.MENU_LEADERBOARD_BUTTON.y + this.MENU_LEADERBOARD_BUTTON.height / 2
    ) {
      this.showLeaderboard();
    }
  }

  private handleGameOverClick(event: MouseEvent | TouchEvent) {
    const rect = this.canvas.nativeElement.getBoundingClientRect();
    const scale = this.canvasScale;
    const clickX = ((event instanceof MouseEvent ? event.clientX : event.touches[0].clientX) - rect.left) / scale;
    const clickY = ((event instanceof MouseEvent ? event.clientY : event.touches[0].clientY) - rect.top) / scale;

    // Check play again button
    if (
      clickX >= this.GAME_OVER_PLAY_AGAIN_BUTTON.x - this.GAME_OVER_PLAY_AGAIN_BUTTON.width / 2 &&
      clickX <= this.GAME_OVER_PLAY_AGAIN_BUTTON.x + this.GAME_OVER_PLAY_AGAIN_BUTTON.width / 2 &&
      clickY >= this.GAME_OVER_PLAY_AGAIN_BUTTON.y - this.GAME_OVER_PLAY_AGAIN_BUTTON.height / 2 &&
      clickY <= this.GAME_OVER_PLAY_AGAIN_BUTTON.y + this.GAME_OVER_PLAY_AGAIN_BUTTON.height / 2
    ) {
      this.startGame();
    }

    // Check main menu button
    if (
      clickX >= this.GAME_OVER_MAIN_MENU_BUTTON.x - this.GAME_OVER_MAIN_MENU_BUTTON.width / 2 &&
      clickX <= this.GAME_OVER_MAIN_MENU_BUTTON.x + this.GAME_OVER_MAIN_MENU_BUTTON.width / 2 &&
      clickY >= this.GAME_OVER_MAIN_MENU_BUTTON.y - this.GAME_OVER_MAIN_MENU_BUTTON.height / 2 &&
      clickY <= this.GAME_OVER_MAIN_MENU_BUTTON.y + this.GAME_OVER_MAIN_MENU_BUTTON.height / 2
    ) {
      this.currentState = GameState.MENU;
    }
  }

  private handleLeaderboardClick(event: MouseEvent | TouchEvent) {
    const rect = this.canvas.nativeElement.getBoundingClientRect();
    const scale = this.canvasScale;
    const clickX = ((event instanceof MouseEvent ? event.clientX : event.touches[0].clientX) - rect.left) / scale;
    const clickY = ((event instanceof MouseEvent ? event.clientY : event.touches[0].clientY) - rect.top) / scale;

    // Check back button
    if (
      clickX >= this.LEADERBOARD_BACK_BUTTON.x - this.LEADERBOARD_BACK_BUTTON.width / 2 &&
      clickX <= this.LEADERBOARD_BACK_BUTTON.x + this.LEADERBOARD_BACK_BUTTON.width / 2 &&
      clickY >= this.LEADERBOARD_BACK_BUTTON.y - this.LEADERBOARD_BACK_BUTTON.height / 2 &&
      clickY <= this.LEADERBOARD_BACK_BUTTON.y + this.LEADERBOARD_BACK_BUTTON.height / 2
    ) {
      this.currentState = GameState.MENU;
    }
  }

  private startGame() {
    // Reset game state
    this.nextOrnamentType = 0;
    this.score = 0;
    this.gameOver = false;
    this.gameStartTime = Date.now();
    this.gameOverWarningStartTime = 0;
    this.showingGameOverTimer = false;
    this.lastDropTime = 0;

    this.world.clear();
    this.rings = [];
    this.afterNextType = OrnamentWorld.randomDropType();

    this.currentState = GameState.PLAYING;
  }

  private showLeaderboard() {
    this.currentState = GameState.LEADERBOARD;
  }

  // Mobile input methods (similar to Number Crunch)
  getMobileInputPosition() {
    const canvasRect = this.canvas.nativeElement.getBoundingClientRect();
    return {
      left: -100,
      top: canvasRect.top + this.CANVAS_SIZE / 2,
      width: 1,
      height: 1,
    };
  }

  onMobileInputBeforeInput(event: any) {
    event.preventDefault();

    if (event.inputType === 'insertText' && event.data && this.leaderboardNameInput.length < 10) {
      this.leaderboardNameInput += event.data;
      if (this.mobileInput) {
        const input = this.mobileInput.nativeElement;
        input.value = this.leaderboardNameInput;
        input.setSelectionRange(this.leaderboardNameInput.length, this.leaderboardNameInput.length);
      }
    } else if (event.inputType === 'deleteContentBackward') {
      this.leaderboardNameInput = this.leaderboardNameInput.slice(0, -1);
      if (this.mobileInput) {
        const input = this.mobileInput.nativeElement;
        input.value = this.leaderboardNameInput;
        input.setSelectionRange(this.leaderboardNameInput.length, this.leaderboardNameInput.length);
      }
    }
  }

  public onMobileInputChange(event: any) {
    this.leaderboardNameInput = event.target.value;
    requestAnimationFrame(() => {
      if (this.mobileInput) {
        const input = this.mobileInput.nativeElement;
        input.setSelectionRange(this.leaderboardNameInput.length, this.leaderboardNameInput.length);
      }
    });
  }

  public onMobileInputFocus() {
    this.isLeaderboardInputFocused = true;
    requestAnimationFrame(() => {
      if (this.mobileInput) {
        const input = this.mobileInput.nativeElement;
        input.value = this.leaderboardNameInput;
        input.setSelectionRange(this.leaderboardNameInput.length, this.leaderboardNameInput.length);
      }
    });
  }

  public onMobileInputBlur() {
    this.isLeaderboardInputFocused = false;
  }

  public toggleMute() {
    this.settings.muted = !this.settings.muted;
  }

  public restartGame() {
    this.currentState = GameState.MENU;
  }
}
