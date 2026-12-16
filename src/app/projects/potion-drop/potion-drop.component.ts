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
import { MAX_TYPE, POTION_RADII, PotionWorld } from './physics';

/** A short expanding ring where two potions merged. */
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
  selector: 'app-potion-drop',
  imports: [RouterLink, CommonModule, FormsModule],
  templateUrl: './potion-drop.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './potion-drop.component.css',
})
export class PotionDropComponent implements OnInit, OnDestroy {
  @ViewChild('gameCanvas', { static: true }) canvas!: ElementRef<HTMLCanvasElement>;
  @ViewChild('mobileInput') mobileInput!: ElementRef<HTMLInputElement>;
  private ctx!: CanvasRenderingContext2D;

  // Physics (see physics.ts)
  private world!: PotionWorld;
  private rings: MergeRing[] = [];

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

  // Potion constants
  private readonly POTION_COLORS = [
    '#FF6B6B', // Small potion
    '#FF8E53', // Medium potion
    '#FFD93D', // Large potion
    '#6BCF7F', // Extra large potion
    '#4ECDC4', // Giant potion
    '#45B7D1', // Mega potion
    '#96CEB4', // Ultra potion
    '#FFEAA7', // Epic potion
    '#DDA0DD', // Legendary potion
    '#98D8C8', // Mythical potion
    '#F7DC6F', // Divine potion
  ];
  private readonly POTION_RADII = POTION_RADII;
  private readonly CONTAINER_WIDTH = 320;
  private readonly CONTAINER_TOP = 70;
  /** Where dropped potions start, above the danger line. */
  private readonly DROP_Y = 45;

  // Container positioning
  private get containerBottom(): number {
    return 70 + (this.CANVAS_SIZE + this.CANVAS_UI_HEIGHT - 70 - 50);
  }

  // Game state
  nextPotionType = 0;
  /** The potion after the next one, shown in the corner. */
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

  private setupCanvas(): boolean {
    const canvas = this.canvas.nativeElement;
    const isMobile = window.innerWidth <= 768;
    const scale = isMobile ? Math.min(window.innerWidth - 32, this.CANVAS_SIZE) / this.CANVAS_SIZE : 1;
    this.canvasScale = scale;
    // Draw at the screen's real pixel density so potions stay sharp on high-resolution screens.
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

    const left = (this.CANVAS_SIZE - this.CONTAINER_WIDTH) / 2;
    this.world = new PotionWorld({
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
    // play drop a potion, so the tap on "Play" doesn't drop one too.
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
    this.rings = this.rings.filter((ring) => (ring.age += deltaTime) < 450);
    if (this.currentState !== GameState.PLAYING) return;

    // Physics runs in fixed steps inside the world, so it feels the same at any frame rate.
    for (const merge of this.world.step(deltaTime)) {
      this.score += merge.points;
      const color = this.POTION_COLORS[Math.min(merge.type, MAX_TYPE)];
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

    // Only potions that have settled above the danger line count, not ones still falling.
    const potionAboveThreshold = this.world.overflowing();

    if (potionAboveThreshold) {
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
      // Reset warning timer if no potions are above threshold
      this.gameOverWarningStartTime = 0;
      this.showingGameOverTimer = false;
    }
  }

  private render() {
    // Clear canvas
    this.ctx.fillStyle = '#f0f0f0';
    this.ctx.fillRect(0, 0, this.CANVAS_SIZE, this.CANVAS_SIZE + this.CANVAS_UI_HEIGHT);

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
    this.ctx.fillStyle = '#333';
    this.ctx.font = 'bold 32px Arial';
    this.ctx.textAlign = 'center';
    this.ctx.fillText('Potion Drop', this.CANVAS_SIZE / 2, 80);

    this.ctx.font = '18px Arial';
    this.ctx.fillStyle = '#666';
    this.ctx.fillText('Drop potions and watch them merge!', this.CANVAS_SIZE / 2, 125);

    this.drawButton(
      'Play Game',
      this.MENU_PLAY_BUTTON.x,
      this.MENU_PLAY_BUTTON.y,
      this.MENU_PLAY_BUTTON.width,
      this.MENU_PLAY_BUTTON.height,
      '#4CAF50',
      '#45a049'
    );
    this.drawButton(
      'Leaderboard',
      this.MENU_LEADERBOARD_BUTTON.x,
      this.MENU_LEADERBOARD_BUTTON.y,
      this.MENU_LEADERBOARD_BUTTON.width,
      this.MENU_LEADERBOARD_BUTTON.height,
      '#FF9800',
      '#F57C00'
    );
  }

  private renderGame() {
    this.ctx.fillRect(0, 0, this.CANVAS_SIZE, this.CANVAS_SIZE + this.CANVAS_UI_HEIGHT);

    // Draw cauldron container
    this.drawCauldron();

    // Draw potions
    for (const potion of this.world.all()) {
      const { position, angle, circleRadius } = potion.body;
      this.drawPotion(position.x, position.y, circleRadius ?? this.POTION_RADII[potion.type], potion.type, angle, 1);
    }

    // Merge rings
    for (const ring of this.rings) {
      const t = ring.age / 450;
      this.ctx.strokeStyle = ring.color;
      this.ctx.globalAlpha = 1 - t;
      this.ctx.lineWidth = 3;
      this.ctx.beginPath();
      this.ctx.arc(ring.x, ring.y, 10 + t * 40, 0, Math.PI * 2);
      this.ctx.stroke();
    }
    this.ctx.globalAlpha = 1;

    // The potion about to drop, with a guide line showing where it will fall
    if (this.currentState === GameState.PLAYING) {
      const containerX = (this.CANVAS_SIZE - this.CONTAINER_WIDTH) / 2;
      const potionRadius = this.POTION_RADII[this.nextPotionType];
      const constrainedX = Math.max(
        containerX + potionRadius,
        Math.min(containerX + this.CONTAINER_WIDTH - potionRadius, this.mouseX),
      );
      this.ctx.strokeStyle = 'rgba(52, 73, 94, 0.25)';
      this.ctx.lineWidth = 2;
      this.ctx.setLineDash([4, 6]);
      this.ctx.beginPath();
      this.ctx.moveTo(constrainedX, this.DROP_Y + potionRadius);
      this.ctx.lineTo(constrainedX, this.containerBottom);
      this.ctx.stroke();
      this.ctx.setLineDash([]);
      const ready = Date.now() - this.lastDropTime >= this.DROP_COOLDOWN;
      this.drawPotion(constrainedX, this.DROP_Y, potionRadius, this.nextPotionType, 0, ready ? 0.9 : 0.4);
    }

    // Draw game over warning timer
    if (this.showingGameOverTimer && this.gameOverWarningStartTime > 0) {
      const currentTime = Date.now();
      const timeSinceWarning = currentTime - this.gameOverWarningStartTime;
      const remainingTime = Math.max(0, Math.ceil((4000 - timeSinceWarning) / 1000));

      // Draw warning background
      this.ctx.fillStyle = 'rgba(255, 0, 0, 0.8)';
      this.ctx.fillRect(this.CANVAS_SIZE / 2 - 50, this.CANVAS_SIZE / 2 - 30, 100, 60);

      // Draw timer text
      this.ctx.fillStyle = '#FFFFFF';
      this.ctx.font = 'bold 24px Arial';
      this.ctx.textAlign = 'center';
      this.ctx.fillText(remainingTime.toString(), this.CANVAS_SIZE / 2, this.CANVAS_SIZE / 2 + 10);

      // Draw warning text
      this.ctx.font = '12px Arial';
      this.ctx.fillText('GAME OVER', this.CANVAS_SIZE / 2, this.CANVAS_SIZE / 2 - 10);
    }

    // Draw next potion preview
    this.drawPotion(70, this.CANVAS_SIZE + 65, this.POTION_RADII[this.afterNextType] * 0.6, this.afterNextType, 0, 1);

    this.ctx.fillStyle = '#333';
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
    this.ctx.fillStyle = 'rgba(0, 0, 0, 0.7)';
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
    this.ctx.fillStyle = '#333';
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
    this.ctx.fillStyle = '#333';
    this.ctx.font = 'bold 24px Arial';
    this.ctx.textAlign = 'center';
    this.ctx.fillText('Enter Your Name', this.CANVAS_SIZE / 2, 80);

    // Input field background
    this.ctx.fillStyle = '#f5f5f5';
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
    hoverColor: string
  ) {
    // Similar button drawing as Number Crunch
    this.ctx.fillStyle = color;
    this.ctx.fillRect(x - width / 2, y - height / 2, width, height);

    this.ctx.fillStyle = '#fff';
    this.ctx.font = '16px Arial';
    this.ctx.textAlign = 'center';
    this.ctx.fillText(text, x, y + 5);
  }

  private drawCauldron() {
    const containerWidth = 320;
    const containerX = (this.CANVAS_SIZE - containerWidth) / 2;
    const containerY = 70; // Start just below drop area
    const containerHeight = this.containerBottom - containerY; // Height to reach container bottom

    // Draw container background
    this.ctx.fillStyle = 'rgba(44, 62, 80, 0.1)';
    this.ctx.fillRect(containerX, containerY, containerWidth, containerHeight);

    // Draw container border
    this.ctx.strokeStyle = '#34495e';
    this.ctx.lineWidth = 3;
    this.ctx.strokeRect(containerX, containerY, containerWidth, containerHeight);

    // Draw container rim/shadow effect
    this.ctx.strokeStyle = '#2c3e50';
    this.ctx.lineWidth = 1;
    this.ctx.strokeRect(containerX + 2, containerY + 2, containerWidth - 4, containerHeight - 4);

    // The danger line: potions that settle above it end the game.
    this.ctx.strokeStyle = this.gameOverWarningStartTime ? 'rgba(231, 76, 60, 0.9)' : 'rgba(231, 76, 60, 0.35)';
    this.ctx.lineWidth = 2;
    this.ctx.setLineDash([8, 6]);
    this.ctx.beginPath();
    this.ctx.moveTo(containerX, containerY);
    this.ctx.lineTo(containerX + containerWidth, containerY);
    this.ctx.stroke();
    this.ctx.setLineDash([]);
  }

  /**
   * A round potion: coloured liquid, a shine, and a cork that turns with the potion so you can
   * see it roll.
   */
  private drawPotion(x: number, y: number, radius: number, type: number, angle: number, alpha: number) {
    const ctx = this.ctx;
    const color = this.POTION_COLORS[type];
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(x, y);
    ctx.rotate(angle);
    // Cork
    ctx.fillStyle = '#a5743f';
    ctx.fillRect(-radius * 0.22, -radius * 1.12, radius * 0.44, radius * 0.3);
    // Bottle
    const gradient = ctx.createRadialGradient(-radius * 0.35, -radius * 0.35, radius * 0.1, 0, 0, radius);
    gradient.addColorStop(0, '#ffffff');
    gradient.addColorStop(0.25, color);
    gradient.addColorStop(1, color);
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    // Size number, so similar colours are easy to tell apart
    if (radius > 16) {
      ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
      ctx.font = `bold ${Math.round(radius * 0.6)}px Arial`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(type + 1), 0, radius * 0.05);
      ctx.textBaseline = 'alphabetic';
    }
    ctx.restore();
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

    // Drop the next potion where the pointer is, and line up the one after.
    this.world.drop(this.mouseX, this.DROP_Y, this.nextPotionType);
    this.nextPotionType = this.afterNextType;
    this.afterNextType = PotionWorld.randomDropType();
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
    this.nextPotionType = 0;
    this.score = 0;
    this.gameOver = false;
    this.gameStartTime = Date.now();
    this.gameOverWarningStartTime = 0;
    this.showingGameOverTimer = false;
    this.lastDropTime = 0;

    this.world.clear();
    this.rings = [];
    this.afterNextType = PotionWorld.randomDropType();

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
