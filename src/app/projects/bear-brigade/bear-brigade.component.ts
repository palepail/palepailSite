import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  HostListener,
  NgZone,
  OnDestroy,
  ViewChild,
  inject,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { isGameScreen } from '../game-screen';
import { BearAudio } from './game/audio';
import { ENEMIES, H, UPGRADES, UpgradeKey, Upgrades, W, upgradeCost } from './game/content';
import { BearBrigade } from './game/engine';
import { planLevel } from './game/level';
import { BearRenderer } from './game/render';
import { BearRenderer3D } from './game/render3d';
import { GameRenderer } from './game/renderer';

type Screen = 'menu' | 'playing' | 'paused' | 'won' | 'lost';

interface Save {
  level: number;
  coins: number;
  best: number;
  upgrades: Upgrades;
}

const SAVE_KEY = 'bear-brigade';
const NEW_SAVE: Save = { level: 1, coins: 0, best: 1, upgrades: { bears: 0, damage: 0, rate: 0 } };

/**
 * Bear Brigade: steer a squad of honey-blasting bears through hordes of woodland critters,
 * picking gates to grow the squad, cracking honey pots and toppling a boss at the end of each
 * level. Coins buy permanent upgrades between levels.
 */
@Component({
  selector: 'app-bear-brigade',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './bear-brigade.component.html',
  styleUrl: './bear-brigade.component.css',
})
export class BearBrigadeComponent implements AfterViewInit, OnDestroy {
  /** The 3D view (WebGL), and the 2D canvas over it for text (or for everything, without WebGL). */
  @ViewChild('canvas') private canvasRef!: ElementRef<HTMLCanvasElement>;
  @ViewChild('overlay') private overlayRef!: ElementRef<HTMLCanvasElement>;
  @ViewChild('frame') private frameRef!: ElementRef<HTMLElement>;
  private readonly zone = inject(NgZone);

  readonly screen = signal<Screen>('menu');
  readonly save = signal<Save>(this.load());
  /** Coins and kills from the run that just ended. */
  readonly result = signal<{ coins: number; kills: number; level: number; raided: boolean } | null>(null);
  readonly upgradeList = Object.values(UPGRADES);
  readonly critters = Object.values(ENEMIES);

  private game!: BearBrigade;
  private renderer!: GameRenderer;
  /** Set when WebGL isn't available and the flat 2D view is used instead. */
  readonly flat = signal(false);
  private frame = 0;
  private last = 0;
  private keys = new Set<string>();
  /** Touch drag: where the finger started, and where the squad was aiming then. */
  private drag: { pointerId: number; startX: number; startTarget: number } | null = null;
  private endTimer?: ReturnType<typeof setTimeout>;
  private musicTimer?: ReturnType<typeof setTimeout>;
  readonly audio = new BearAudio();
  /** Mirrors the audio settings for the toggle buttons. */
  readonly soundOn = signal(this.audio.sound);
  readonly musicOn = signal(this.audio.music);

  ngAfterViewInit(): void {
    const overlay = this.overlayRef.nativeElement.getContext('2d');
    if (!overlay) return;
    try {
      this.renderer = new BearRenderer3D(this.canvasRef.nativeElement, overlay);
    } catch {
      // No WebGL: draw everything flat on the 2D canvas.
      this.flat.set(true);
      this.renderer = new BearRenderer(overlay);
    }
    this.game = this.newGame();
    this.resize();
    // Starts once the player first taps or presses a key.
    this.audio.playMusic('menu');
    // The game loop runs outside Angular; only screen changes come back in.
    this.zone.runOutsideAngular(() => (this.frame = requestAnimationFrame((t) => this.loop(t))));
  }

  ngOnDestroy(): void {
    cancelAnimationFrame(this.frame);
    clearTimeout(this.endTimer);
    clearTimeout(this.musicTimer);
    this.renderer?.dispose();
    this.audio.dispose();
  }

  // --- Screens -------------------------------------------------------------------------------

  play(): void {
    this.audio.unlock();
    this.audio.click();
    this.audio.playMusic('march', this.save().level);
    this.game = this.newGame();
    this.renderer.reset();
    this.result.set(null);
    this.screen.set('playing');
    this.frameRef.nativeElement.focus();
  }

  togglePause(): void {
    if (this.screen() === 'playing') this.pause();
    else if (this.screen() === 'paused') {
      this.audio.click();
      this.audio.duck(false);
      this.last = performance.now();
      this.screen.set('playing');
    }
  }

  private pause(): void {
    this.screen.set('paused');
    this.audio.duck(true);
  }

  toggleSound(): void {
    this.audio.unlock();
    this.audio.setSound(!this.audio.sound);
    this.soundOn.set(this.audio.sound);
    this.audio.click();
  }

  toggleMusic(): void {
    this.audio.unlock();
    this.audio.setMusic(!this.audio.music);
    this.musicOn.set(this.audio.music);
    this.audio.click();
  }

  /** The first tap or key press anywhere allows audio; the menu tune starts then. */
  @HostListener('window:pointerdown')
  unlockAudio(): void {
    this.audio.unlock();
  }

  toMenu(): void {
    this.audio.click();
    this.audio.duck(false);
    this.audio.playMusic('menu');
    this.screen.set('menu');
    this.game = this.newGame();
  }

  buy(key: UpgradeKey): void {
    const save = this.save();
    const level = save.upgrades[key];
    const cost = upgradeCost(key, level);
    if (level >= UPGRADES[key].max || save.coins < cost) return;
    this.audio.buy();
    this.store({ ...save, coins: save.coins - cost, upgrades: { ...save.upgrades, [key]: level + 1 } });
  }

  cost(key: UpgradeKey): number {
    return upgradeCost(key, this.save().upgrades[key]);
  }

  maxed(key: UpgradeKey): boolean {
    return this.save().upgrades[key] >= UPGRADES[key].max;
  }

  /** Back to an earlier level (or the furthest reached) from the menu. */
  pickLevel(delta: number): void {
    const save = this.save();
    this.audio.click();
    this.store({ ...save, level: Math.max(1, Math.min(save.best, save.level + delta)) });
    this.game = this.newGame();
  }

  private newGame(): BearBrigade {
    return new BearBrigade(planLevel(this.save().level), this.save().upgrades);
  }

  private finish(won: boolean): void {
    const game = this.game;
    const save = this.save();
    const level = won ? save.level + 1 : save.level;
    this.store({ ...save, coins: save.coins + game.coins, level, best: Math.max(save.best, level) });
    this.result.set({ coins: game.coins, kills: game.kills, level: game.plan.level, raided: game.stash <= 0 });
    this.screen.set(won ? 'won' : 'lost');
    // The menu tune comes back under the result screen once the fanfare has played.
    clearTimeout(this.musicTimer);
    this.musicTimer = setTimeout(() => {
      if (this.screen() === 'won' || this.screen() === 'lost') this.audio.playMusic('menu');
    }, 1800);
  }

  // --- Loop ----------------------------------------------------------------------------------

  private loop(now: number): void {
    const dt = this.last ? Math.min(0.1, (now - this.last) / 1000) : 0;
    this.last = now;
    if (this.screen() === 'playing') {
      const speed = 330;
      if (this.keys.has('left')) this.game.targetX -= speed * dt;
      if (this.keys.has('right')) this.game.targetX += speed * dt;
      this.game.targetX = Math.max(0, Math.min(W, this.game.targetX));
      const events = this.game.step(dt);
      this.renderer.addEvents(events);
      this.audio.events(events);
      if (events.some((e) => e.type === 'boss')) this.audio.playMusic('boss', this.game.plan.level);
      if (events.some((e) => e.type === 'won' || e.type === 'lost') && !this.endTimer) {
        const won = this.game.state === 'won';
        // Let the last explosion play before the result screen.
        this.endTimer = setTimeout(() => this.zone.run(() => {
          this.endTimer = undefined;
          this.finish(won);
        }), 1100);
      }
    }
    this.renderer.draw(this.game, this.screen() === 'playing' ? dt : 0);
    this.frame = requestAnimationFrame((t) => this.loop(t));
  }

  // --- Input ---------------------------------------------------------------------------------

  onPointerDown(event: PointerEvent): void {
    if (event.pointerType === 'mouse') return;
    this.drag = { pointerId: event.pointerId, startX: event.clientX, startTarget: this.game.squadX };
    (event.currentTarget as Element).setPointerCapture?.(event.pointerId);
  }

  onPointerMove(event: PointerEvent): void {
    if (this.screen() !== 'playing') return;
    if (event.pointerType === 'mouse') {
      // A mouse steers directly: the squad follows the pointer along its row.
      const rect = this.frameRef.nativeElement.getBoundingClientRect();
      this.game.targetX = this.renderer.gameX(event.clientX - rect.left);
    } else if (this.drag?.pointerId === event.pointerId) {
      // A finger drags the squad, so it never hides under your thumb.
      this.game.targetX = this.drag.startTarget + (event.clientX - this.drag.startX) / this.renderer.pxPerUnit();
    }
  }

  onPointerUp(event: PointerEvent): void {
    if (this.drag?.pointerId === event.pointerId) this.drag = null;
  }

  @HostListener('window:keydown', ['$event'])
  onKeyDown(event: KeyboardEvent): void {
    this.audio.unlock();
    const key = this.keyName(event);
    if (key === 'pause') {
      this.togglePause();
      event.preventDefault();
    } else if (key && this.screen() === 'playing') {
      this.keys.add(key);
      event.preventDefault();
    }
  }

  @HostListener('window:keyup', ['$event'])
  onKeyUp(event: KeyboardEvent): void {
    const key = this.keyName(event);
    if (key) this.keys.delete(key);
  }

  @HostListener('window:blur')
  onBlur(): void {
    this.keys.clear();
    if (this.screen() === 'playing') this.pause();
  }

  private keyName(event: KeyboardEvent): 'left' | 'right' | 'pause' | null {
    switch (event.key) {
      case 'ArrowLeft':
      case 'a':
      case 'A':
        return 'left';
      case 'ArrowRight':
      case 'd':
      case 'D':
        return 'right';
      case 'Escape':
      case 'p':
      case 'P':
        return this.screen() === 'playing' || this.screen() === 'paused' ? 'pause' : null;
      default:
        return null;
    }
  }

  // --- Sizing & saving -----------------------------------------------------------------------

  @HostListener('window:resize')
  resize(): void {
    const frame = this.frameRef?.nativeElement;
    if (!frame || !this.renderer) return;
    // Full-screen on phones (scaling up to fill it); on desktop, as tall as fits comfortably.
    const scale = isGameScreen()
      ? Math.min(window.innerWidth / W, window.innerHeight / H)
      : Math.max(0.6, Math.min(1.3, (window.innerHeight - 200) / H, (window.innerWidth - 40) / W));
    const width = W * scale;
    const height = H * scale;
    frame.style.width = `${width}px`;
    frame.style.height = `${height}px`;
    this.renderer.resize(width, height, Math.min(window.devicePixelRatio || 1, 2));
  }

  private load(): Save {
    try {
      const saved = JSON.parse(localStorage.getItem(SAVE_KEY) ?? 'null');
      if (saved) return { ...NEW_SAVE, ...saved, upgrades: { ...NEW_SAVE.upgrades, ...saved.upgrades } };
    } catch {
      // No storage (private mode) or a bad save: start fresh.
    }
    return { ...NEW_SAVE, upgrades: { ...NEW_SAVE.upgrades } };
  }

  private store(save: Save): void {
    this.save.set(save);
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify(save));
    } catch {
      // Progress just won't persist.
    }
  }
}
