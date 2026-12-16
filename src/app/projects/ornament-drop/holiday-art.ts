/** Holiday-themed drawing for Ornament Drop: ornaments, a snowy night sky, and decorations. */

type Pattern = 'plain' | 'glitter' | 'stripes' | 'snowflake' | 'band' | 'dots' | 'candy' | 'zigzag' | 'star';

interface OrnamentStyle {
  base: string;
  /** Colour for the pattern. */
  accent: string;
  pattern: Pattern;
  cap: 'gold' | 'silver';
}

/** One ornament style per size, smallest to largest. */
export const ORNAMENTS: OrnamentStyle[] = [
  { base: '#d7263d', accent: '#ffffff', pattern: 'plain', cap: 'gold' },
  { base: '#e9b949', accent: '#fff6d6', pattern: 'glitter', cap: 'gold' },
  { base: '#1e8f4e', accent: '#ffffff', pattern: 'stripes', cap: 'silver' },
  { base: '#b9c4d6', accent: '#2f6fd6', pattern: 'snowflake', cap: 'silver' },
  { base: '#2f6fd6', accent: '#f4c542', pattern: 'band', cap: 'gold' },
  { base: '#7b3fb8', accent: '#f4c542', pattern: 'dots', cap: 'gold' },
  { base: '#f5f1ea', accent: '#d7263d', pattern: 'candy', cap: 'silver' },
  { base: '#b3122b', accent: '#f4c542', pattern: 'zigzag', cap: 'gold' },
  { base: '#14703c', accent: '#f4c542', pattern: 'dots', cap: 'gold' },
  { base: '#e1a72f', accent: '#b3122b', pattern: 'star', cap: 'gold' },
  { base: '#8e1027', accent: '#ffe08a', pattern: 'snowflake', cap: 'gold' },
];

export const ornamentColor = (type: number) => ORNAMENTS[Math.min(type, ORNAMENTS.length - 1)].base;

/** Draws one ornament, rotated with its body so you can see it roll. */
export function drawOrnament(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  type: number,
  angle: number,
  alpha: number,
): void {
  const style = ORNAMENTS[Math.min(type, ORNAMENTS.length - 1)];
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(x, y);
  ctx.rotate(angle);

  // Wire hook and metal cap.
  const metal = style.cap === 'gold' ? ['#fff3b0', '#d4a72c', '#8a6514'] : ['#ffffff', '#b8c0cc', '#6b7585'];
  ctx.strokeStyle = metal[1];
  ctx.lineWidth = Math.max(1, r * 0.06);
  ctx.beginPath();
  ctx.arc(0, -r * 1.2, r * 0.13, Math.PI * 0.15, Math.PI * 0.85, true);
  ctx.stroke();
  const capW = r * 0.44;
  const capH = r * 0.24;
  const capGradient = ctx.createLinearGradient(-capW / 2, 0, capW / 2, 0);
  capGradient.addColorStop(0, metal[2]);
  capGradient.addColorStop(0.45, metal[0]);
  capGradient.addColorStop(1, metal[2]);
  ctx.fillStyle = capGradient;
  ctx.fillRect(-capW / 2, -r - capH * 0.6, capW, capH);

  // Glass ball.
  const body = ctx.createRadialGradient(-r * 0.35, -r * 0.4, r * 0.05, 0, 0, r);
  body.addColorStop(0, lighten(style.base, 0.55));
  body.addColorStop(0.35, style.base);
  body.addColorStop(1, darken(style.base, 0.45));
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();

  ctx.save();
  ctx.clip();
  drawPattern(ctx, style, r, type);
  ctx.restore();

  // Shine.
  ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
  ctx.beginPath();
  ctx.ellipse(-r * 0.38, -r * 0.42, r * 0.22, r * 0.12, -0.7, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.3)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

function drawPattern(ctx: CanvasRenderingContext2D, style: OrnamentStyle, r: number, type: number): void {
  ctx.fillStyle = style.accent;
  ctx.strokeStyle = style.accent;
  switch (style.pattern) {
    case 'plain':
      break;
    case 'glitter': {
      let seed = type * 97 + 13;
      const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
      ctx.globalAlpha *= 0.9;
      for (let i = 0; i < 22; i++) {
        const a = rand() * Math.PI * 2;
        const d = Math.sqrt(rand()) * r;
        ctx.fillRect(Math.cos(a) * d, Math.sin(a) * d, Math.max(1, r * 0.07), Math.max(1, r * 0.07));
      }
      break;
    }
    case 'stripes':
      ctx.globalAlpha *= 0.85;
      for (const y of [-0.45, 0, 0.45]) ctx.fillRect(-r, y * r - r * 0.07, r * 2, r * 0.14);
      break;
    case 'band':
      ctx.fillRect(-r, -r * 0.16, r * 2, r * 0.32);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.6)';
      ctx.fillRect(-r, -r * 0.2, r * 2, r * 0.04);
      ctx.fillRect(-r, r * 0.16, r * 2, r * 0.04);
      break;
    case 'dots':
      for (let row = -2; row <= 2; row++) {
        for (let col = -2; col <= 2; col++) {
          const dx = (col + (row % 2 ? 0.5 : 0)) * r * 0.42;
          const dy = row * r * 0.38;
          ctx.beginPath();
          ctx.arc(dx, dy, r * 0.07, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      break;
    case 'candy':
      ctx.save();
      ctx.rotate(-0.6);
      for (let i = -4; i <= 4; i++) ctx.fillRect(i * r * 0.4, -r * 1.2, r * 0.18, r * 2.4);
      ctx.restore();
      break;
    case 'zigzag':
      ctx.lineWidth = r * 0.1;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      for (let i = 0; i <= 8; i++) {
        const x = -r + (i * r) / 4;
        ctx.lineTo(x, i % 2 ? -r * 0.12 : r * 0.12);
      }
      ctx.stroke();
      break;
    case 'snowflake':
      drawSnowflake(ctx, 0, 0, r * 0.55, Math.max(1.2, r * 0.06));
      break;
    case 'star':
      drawStar(ctx, 0, 0, r * 0.5, r * 0.22, 5);
      ctx.fill();
      break;
  }
}

export function drawSnowflake(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, width: number): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  for (let i = 0; i < 6; i++) {
    ctx.rotate(Math.PI / 3);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, -size);
    ctx.moveTo(0, -size * 0.55);
    ctx.lineTo(-size * 0.25, -size * 0.75);
    ctx.moveTo(0, -size * 0.55);
    ctx.lineTo(size * 0.25, -size * 0.75);
    ctx.stroke();
  }
  ctx.restore();
}

function drawStar(ctx: CanvasRenderingContext2D, x: number, y: number, outer: number, inner: number, points: number): void {
  ctx.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const radius = i % 2 ? inner : outer;
    const a = (i * Math.PI) / points - Math.PI / 2;
    ctx.lineTo(x + Math.cos(a) * radius, y + Math.sin(a) * radius);
  }
  ctx.closePath();
}

// --- Scenery -----------------------------------------------------------------------------------

interface Flake {
  x: number;
  y: number;
  size: number;
  speed: number;
  drift: number;
}

/** Gently falling snow behind the play area. */
export class Snowfall {
  private readonly flakes: Flake[];

  constructor(
    private readonly width: number,
    private readonly height: number,
    count = 70,
  ) {
    this.flakes = Array.from({ length: count }, () => this.flake(Math.random() * height));
  }

  update(ms: number): void {
    const s = ms / 1000;
    for (const flake of this.flakes) {
      flake.y += flake.speed * s;
      flake.drift += s;
      flake.x += Math.sin(flake.drift) * 8 * s;
      if (flake.y > this.height + 4) Object.assign(flake, this.flake(-4));
    }
  }

  draw(ctx: CanvasRenderingContext2D): void {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
    for (const flake of this.flakes) {
      ctx.beginPath();
      ctx.arc(flake.x, flake.y, flake.size, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private flake(y: number): Flake {
    const size = 0.8 + Math.random() * 2;
    return { x: Math.random() * this.width, y, size, speed: 12 + size * 14, drift: Math.random() * 10 };
  }
}

/** A night sky with a few stars. */
export function drawSky(ctx: CanvasRenderingContext2D, width: number, height: number): void {
  const sky = ctx.createLinearGradient(0, 0, 0, height);
  sky.addColorStop(0, '#0a1630');
  sky.addColorStop(1, '#1f3b6a');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.7)';
  for (let i = 0; i < 30; i++) {
    const x = (i * 137.5) % width;
    const y = (i * 61.3) % (height * 0.6);
    ctx.fillRect(x, y, 1.2, 1.2);
  }
}

const BULBS = ['#ff4d4d', '#ffd84d', '#4dd2ff', '#6dff7a', '#ff7af2'];

/** A garland of twinkling lights draped across the top. */
export function drawGarland(ctx: CanvasRenderingContext2D, width: number, time: number): void {
  const sag = (x: number) => 12 + Math.sin((x / width) * Math.PI * 3) * 6;
  ctx.strokeStyle = '#1d5c35';
  ctx.lineWidth = 3;
  ctx.beginPath();
  for (let x = 0; x <= width; x += 8) ctx.lineTo(x, sag(x));
  ctx.stroke();
  for (let i = 0; i < 14; i++) {
    const x = (i + 0.5) * (width / 14);
    const on = Math.sin(time / 400 + i * 1.7) > -0.3;
    const color = BULBS[i % BULBS.length];
    ctx.fillStyle = on ? color : darken(color, 0.6);
    if (on) {
      ctx.shadowColor = color;
      ctx.shadowBlur = 8;
    }
    ctx.beginPath();
    ctx.ellipse(x, sag(x) + 6, 3.2, 4.6, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
  }
}

/** The frosted glass case the ornaments drop into, with a candy-cane danger line. */
export function drawCase(
  ctx: CanvasRenderingContext2D,
  left: number,
  top: number,
  width: number,
  bottom: number,
  warning: boolean,
  time: number,
): void {
  ctx.fillStyle = 'rgba(210, 230, 255, 0.1)';
  ctx.fillRect(left, top, width, bottom - top);
  ctx.strokeStyle = 'rgba(220, 235, 255, 0.75)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(left, top - 20);
  ctx.lineTo(left, bottom);
  ctx.lineTo(left + width, bottom);
  ctx.lineTo(left + width, top - 20);
  ctx.stroke();
  // Snow piled on the rim of each side.
  ctx.fillStyle = '#f4f8ff';
  for (const x of [left, left + width]) {
    ctx.beginPath();
    ctx.ellipse(x, top - 20, 9, 5, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  // Candy-cane danger line: brighter, and flashing, while something is over it.
  const flash = warning && Math.sin(time / 120) > 0;
  ctx.lineWidth = 4;
  ctx.setLineDash([10, 10]);
  ctx.globalAlpha = warning ? (flash ? 1 : 0.6) : 0.55;
  ctx.strokeStyle = '#ffffff';
  ctx.beginPath();
  ctx.moveTo(left, top);
  ctx.lineTo(left + width, top);
  ctx.stroke();
  ctx.lineDashOffset = 10;
  ctx.strokeStyle = '#e0243b';
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.lineDashOffset = 0;
  ctx.globalAlpha = 1;
}

/** A snowbank along the bottom, where the score and next ornament sit. */
export function drawSnowbank(ctx: CanvasRenderingContext2D, width: number, top: number, height: number): void {
  const snow = ctx.createLinearGradient(0, top, 0, top + height);
  snow.addColorStop(0, '#ffffff');
  snow.addColorStop(1, '#d6e4f5');
  ctx.fillStyle = snow;
  ctx.beginPath();
  ctx.moveTo(0, top + 10);
  for (let x = 0; x <= width; x += 20) ctx.quadraticCurveTo(x + 10, top - 4 + (x % 40 ? 6 : 0), x + 20, top + 8);
  ctx.lineTo(width, top + height);
  ctx.lineTo(0, top + height);
  ctx.closePath();
  ctx.fill();
}

/** Gold sparkles bursting out where two ornaments merged. `t` runs from 0 to 1. */
export function drawSparkles(ctx: CanvasRenderingContext2D, x: number, y: number, color: string, t: number): void {
  ctx.save();
  ctx.globalAlpha = 1 - t;
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.arc(x, y, 10 + t * 34, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = '#ffe27a';
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + t;
    const d = 12 + t * 40;
    drawStar(ctx, x + Math.cos(a) * d, y + Math.sin(a) * d, 5 * (1 - t) + 1, 2 * (1 - t) + 0.5, 4);
    ctx.fill();
  }
  ctx.restore();
}

/** A rounded festive button. */
export function drawFestiveButton(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  width: number,
  height: number,
  color: string,
): void {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.roundRect(x - width / 2, y - height / 2, width, height, 12);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
  ctx.lineWidth = 2;
  ctx.setLineDash([6, 5]);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 17px Arial';
  ctx.textAlign = 'center';
  ctx.fillText(text, x, y + 6);
}

function lighten(hex: string, amount: number): string {
  return mix(hex, '#ffffff', amount);
}

function darken(hex: string, amount: number): string {
  return mix(hex, '#000000', amount);
}

function mix(a: string, b: string, amount: number): string {
  const parse = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [r1, g1, b1] = parse(a);
  const [r2, g2, b2] = parse(b);
  const m = (x: number, y: number) => Math.round(x + (y - x) * amount);
  return `rgb(${m(r1, r2)}, ${m(g1, g2)}, ${m(b1, b2)})`;
}
