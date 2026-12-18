import { H, SQUAD_Y, W } from './content';
import { BearBrigade, GameEvent } from './engine';
import { gateIsGood, gateLabel } from './level';
import { GameRenderer } from './renderer';

interface Puff {
  x: number;
  y: number;
  age: number;
  life: number;
  color: string;
  size: number;
}

interface FloatText {
  x: number;
  y: number;
  age: number;
  text: string;
  color: string;
}

/**
 * Draws Bear Brigade flat, top-down, onto a 2D canvas: the fallback when WebGL isn't available
 * (the usual renderer is the 3D one in render3d.ts).
 */
export class BearRenderer implements GameRenderer {
  private readonly sprites = new Map<string, HTMLCanvasElement>();
  private background?: HTMLCanvasElement;
  private puffs: Puff[] = [];
  private texts: FloatText[] = [];
  private shake = 0;
  private stashFlash = 0;
  private scale = 1;

  constructor(private readonly ctx: CanvasRenderingContext2D) {}

  resize(cssWidth: number, _cssHeight: number, dpr: number): void {
    this.scale = cssWidth / W;
    this.ctx.canvas.width = Math.round(cssWidth * dpr);
    this.ctx.canvas.height = Math.round(H * this.scale * dpr);
    this.ctx.setTransform(this.scale * dpr, 0, 0, this.scale * dpr, 0, 0);
  }

  gameX(screenX: number): number {
    return screenX / this.scale;
  }

  pxPerUnit(): number {
    return this.scale;
  }

  reset(): void {
    this.puffs = [];
    this.texts = [];
    this.shake = 0;
  }

  dispose(): void {
    this.sprites.clear();
  }

  /** Turns game events into puffs, numbers and screen shake. */
  addEvents(events: GameEvent[]): void {
    for (const e of events) {
      if (e.type === 'kill') {
        this.puffs.push({ x: e.x, y: e.y, age: 0, life: e.big ? 0.5 : 0.3, color: e.big ? '#ffd27a' : '#f4e2c0', size: e.big ? 34 : 18 });
        if (e.big) this.shake = Math.max(this.shake, 0.15);
      } else if (e.type === 'bump') {
        this.puffs.push({ x: e.x, y: e.y, age: 0, life: 0.4, color: '#ff5a4e', size: 26 });
        this.texts.push({ x: e.x, y: e.y - 10, age: 0, text: `-${e.lost} 🐻`, color: '#ff6b5e' });
        this.shake = Math.max(this.shake, 0.2);
      } else if (e.type === 'gate') {
        this.texts.push({ x: e.x, y: e.y, age: 0, text: e.text, color: e.good ? '#7fd3ff' : '#ff7b84' });
      } else if (e.type === 'leak') {
        this.texts.push({ x: e.x, y: H - 60, age: 0, text: `-${e.amount}% 🍯` + (e.coins ? `  -${e.coins} 🪙` : ''), color: '#ff9a3c' });
        this.stashFlash = 0.4;
      } else if (e.type === 'pot') {
        this.puffs.push({ x: e.x, y: e.y, age: 0, life: 0.5, color: '#ffc23d', size: 40 });
        this.texts.push({ x: e.x, y: e.y - 14, age: 0, text: e.text, color: '#ffd45e' });
      }
    }
  }

  draw(game: BearBrigade, dt: number): void {
    const ctx = this.ctx;
    ctx.save();
    if (this.shake > 0) {
      this.shake = Math.max(0, this.shake - dt);
      const m = this.shake * 24;
      ctx.translate((Math.random() - 0.5) * m, (Math.random() - 0.5) * m);
    }
    this.drawBackground(game.distance);
    this.drawGates(game);
    this.drawPots(game);
    this.drawBullets(game);
    this.drawEnemies(game);
    this.drawBoss(game);
    this.drawSquad(game);
    this.drawEffects(dt);
    ctx.restore();
    this.drawHud(game);
  }

  // --- Pieces --------------------------------------------------------------------------------

  private drawBackground(distance: number): void {
    const ctx = this.ctx;
    this.background ??= this.makeBackground();
    const offset = distance % H;
    ctx.drawImage(this.background, 0, offset - H);
    ctx.drawImage(this.background, 0, offset);
  }

  /** One screen of forest: grass and trees either side of a dirt path, tiling vertically. */
  private makeBackground(): HTMLCanvasElement {
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#3f7a3a';
    ctx.fillRect(0, 0, W, H);
    let seed = 42;
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 900; i++) {
      ctx.fillStyle = rand() < 0.5 ? 'rgba(20, 60, 20, 0.35)' : 'rgba(140, 200, 90, 0.18)';
      ctx.fillRect(rand() * W, rand() * H, 2, 4 + rand() * 4);
    }
    // The path, gently wavy so tiles meet seamlessly (period = H).
    ctx.fillStyle = '#9c7a4f';
    ctx.beginPath();
    for (let y = 0; y <= H; y += 8) {
      const x = 52 + Math.sin((y / H) * Math.PI * 2) * 8;
      if (y === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    for (let y = H; y >= 0; y -= 8) ctx.lineTo(W - 52 + Math.sin((y / H) * Math.PI * 2 + 1.5) * 8, y);
    ctx.closePath();
    ctx.fill();
    for (let i = 0; i < 160; i++) {
      ctx.fillStyle = rand() < 0.5 ? 'rgba(60, 40, 20, 0.35)' : 'rgba(220, 190, 140, 0.35)';
      ctx.beginPath();
      ctx.arc(70 + rand() * (W - 140), rand() * H, 1 + rand() * 2.5, 0, Math.PI * 2);
      ctx.fill();
    }
    // Trees along both edges (drawn twice where they cross the seam so tiles match).
    const trees = ['🌲', '🌳', '🌲', '🍄', '🌲', '🌿'];
    for (let i = 0; i < 18; i++) {
      const left = i % 2 === 0;
      const y = (i / 18) * H + rand() * 20;
      const x = left ? 6 + rand() * 26 : W - 6 - rand() * 26;
      const icon = trees[Math.floor(rand() * trees.length)];
      const size = icon === '🍄' || icon === '🌿' ? 18 : 34 + rand() * 10;
      for (const dy of [0, H, -H]) this.blit(ctx, icon, x, y + dy, size);
    }
    return canvas;
  }

  private drawGates(game: BearBrigade): void {
    const ctx = this.ctx;
    for (const gate of game.gates) {
      for (const [side, x0] of [
        [gate.left, 0],
        [gate.right, W / 2],
      ] as const) {
        const good = gateIsGood(side.op);
        ctx.fillStyle = good ? 'rgba(60, 160, 255, 0.42)' : 'rgba(255, 70, 90, 0.42)';
        ctx.fillRect(x0 + 6, gate.y - 16, W / 2 - 12, 32);
        ctx.strokeStyle = good ? 'rgba(170, 225, 255, 0.95)' : 'rgba(255, 180, 185, 0.95)';
        ctx.lineWidth = 2;
        ctx.strokeRect(x0 + 6, gate.y - 16, W / 2 - 12, 32);
        ctx.fillStyle = '#fff';
        ctx.font = '800 20px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.strokeStyle = 'rgba(0,0,0,0.55)';
        ctx.lineWidth = 4;
        const label = gateLabel(side.op) + (side.shootable ? ' ⬆' : '');
        ctx.strokeText(label, x0 + W / 4, gate.y + 1);
        ctx.fillText(label, x0 + W / 4, gate.y + 1);
      }
    }
  }

  private drawPots(game: BearBrigade): void {
    const ctx = this.ctx;
    for (const pot of game.pots) {
      this.blit(ctx, '🍯', pot.x, pot.y, 34);
      if (pot.flash > 0) this.flash(pot.x, pot.y, 16);
      this.label(Math.ceil(pot.hp).toString(), pot.x, pot.y + 24, '#ffe9a8', 13);
    }
  }

  private drawBullets(game: BearBrigade): void {
    const ctx = this.ctx;
    ctx.fillStyle = '#ffc93b';
    for (const b of game.bullets) ctx.fillRect(b.x - 2, b.y - 4, 4, 8);
  }

  private drawEnemies(game: BearBrigade): void {
    const ctx = this.ctx;
    for (const e of game.enemies) {
      this.blit(ctx, e.kind.icon, e.x, e.y, e.kind.radius * 2.2);
      if (e.flash > 0) this.flash(e.x, e.y, e.kind.radius);
      if (e.hp < e.maxHp && e.kind.power >= 3) this.healthBar(e.x, e.y - e.kind.radius - 6, e.kind.radius * 2, e.hp / e.maxHp);
    }
  }

  private drawBoss(game: BearBrigade): void {
    const boss = game.boss;
    if (!boss || game.state === 'won') return;
    this.blit(this.ctx, boss.kind.icon, boss.x, boss.y, boss.kind.radius * 2.3);
    if (boss.flash > 0) this.flash(boss.x, boss.y, boss.kind.radius * 0.55, 0.25);
    this.label(boss.kind.name, W / 2, 62, '#fff', 14);
    this.healthBar(W / 2, 74, W - 60, boss.hp / boss.maxHp, '#ff5a4e', 10);
  }

  private drawSquad(game: BearBrigade): void {
    const ctx = this.ctx;
    // Back to front so nearer bears overlap farther ones.
    const spots = game.formation().sort((a, b) => a.y - b.y);
    for (const s of spots) this.blit(ctx, '🐻', s.x, s.y, 24);
    if (game.bears > 0) {
      const y = SQUAD_Y - game.squadRadius * 0.55 - 18;
      ctx.fillStyle = 'rgba(20, 12, 4, 0.7)';
      ctx.beginPath();
      ctx.roundRect(game.squadX - 26, y - 11, 52, 22, 11);
      ctx.fill();
      this.label(`${game.bears}`, game.squadX, y + 1, '#ffd98a', 15);
    }
  }

  private drawEffects(dt: number): void {
    const ctx = this.ctx;
    this.puffs = this.puffs.filter((p) => (p.age += dt) < p.life);
    for (const p of this.puffs) {
      const t = p.age / p.life;
      ctx.globalAlpha = 1 - t;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * (0.4 + t), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    this.texts = this.texts.filter((t) => (t.age += dt) < 1.1);
    for (const t of this.texts) {
      ctx.globalAlpha = Math.min(1, (1.1 - t.age) * 2);
      this.label(t.text, t.x, t.y - t.age * 40, t.color, 18);
    }
    ctx.globalAlpha = 1;
  }

  private drawHud(game: BearBrigade): void {
    const ctx = this.ctx;
    // Progress through the level, top centre (leaving the corners for buttons).
    const x = 70;
    const w = W - 140;
    ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
    ctx.beginPath();
    ctx.roundRect(x, 14, w, 12, 6);
    ctx.fill();
    ctx.fillStyle = game.boss ? '#ff6a5e' : '#ffd25e';
    ctx.beginPath();
    ctx.roundRect(x, 14, Math.max(12, w * game.progress), 12, 6);
    ctx.fill();
    this.label(`Level ${game.plan.level}   🪙 ${game.coins}`, W / 2, 40, '#ffe9b0', 12);
    this.stashFlash = Math.max(0, this.stashFlash - 1 / 60);
    drawStash(ctx, game.stash, this.stashFlash > 0);
  }

  // --- Helpers -------------------------------------------------------------------------------

  private label(text: string, x: number, y: number, color: string, size: number): void {
    const ctx = this.ctx;
    ctx.font = `800 ${size}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.6)';
    ctx.strokeText(text, x, y);
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
  }

  private healthBar(cx: number, y: number, width: number, ratio: number, color = '#ff6a5e', height = 4): void {
    const ctx = this.ctx;
    ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
    ctx.fillRect(cx - width / 2, y, width, height);
    ctx.fillStyle = color;
    ctx.fillRect(cx - width / 2, y, width * Math.max(0, ratio), height);
  }

  private flash(x: number, y: number, r: number, alpha = 0.55): void {
    const ctx = this.ctx;
    ctx.globalAlpha = alpha;
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  /** Draws an emoji, rendered once per size into a small cached image. */
  private blit(ctx: CanvasRenderingContext2D, icon: string, x: number, y: number, size: number): void {
    const px = Math.round(size);
    const key = `${icon}@${px}`;
    let sprite = this.sprites.get(key);
    if (!sprite) {
      sprite = document.createElement('canvas');
      // Rendered at 2× for sharpness on high-density screens.
      sprite.width = sprite.height = px * 2 + 8;
      const sctx = sprite.getContext('2d')!;
      sctx.font = `${px * 2 * 0.86}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`;
      sctx.textAlign = 'center';
      sctx.textBaseline = 'middle';
      sctx.fillText(icon, sprite.width / 2, sprite.height / 2 + px * 0.12);
      this.sprites.set(key, sprite);
    }
    const half = sprite.width / 4;
    ctx.drawImage(sprite, x - half, y - half, half * 2, half * 2);
  }
}

/** The honey stash bar along the bottom of the screen: critters that slip past raid it. */
export function drawStash(ctx: CanvasRenderingContext2D, stash: number, flash: boolean): void {
  const x = 60;
  const w = W - 120;
  const y = H - 24;
  ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
  ctx.beginPath();
  ctx.roundRect(x, y, w, 12, 6);
  ctx.fill();
  ctx.fillStyle = flash ? '#ff5a4e' : stash > 35 ? '#ffc23d' : '#ff8a3c';
  ctx.beginPath();
  ctx.roundRect(x, y, Math.max(0, (w * stash) / 100), 12, 6);
  ctx.fill();
  ctx.font = '800 11px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 3;
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.6)';
  const text = `🍯 Honey stash ${Math.ceil(stash)}%`;
  ctx.strokeText(text, W / 2, y - 9);
  ctx.fillStyle = '#ffe9b0';
  ctx.fillText(text, W / 2, y - 9);
}
