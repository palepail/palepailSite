import * as THREE from 'three';
import { Special, TileKind } from './board';
import { POTIONS } from './content';

type Shape = 'glow' | 'flame' | 'snow' | 'bubble' | 'star' | 'heart' | 'hex';

/** How the particles of one potion kind look and move. */
interface ParticleStyle {
  shape: Shape;
  colors: string[];
  count: number;
  size: number;
  life: [number, number];
  /** Initial speed outward, in a random direction. */
  speed: [number, number];
  /** Extra initial upward speed. */
  up: number;
  /** Upward acceleration (negative falls). */
  lift: number;
  /** How quickly particles slow down. */
  drag: number;
  /** Spin around the burst's centre, in radians per second. */
  swirl: number;
  /** Side-to-side sway. */
  sway: number;
  additive: boolean;
}

const STYLES: Record<TileKind, ParticleStyle> = {
  // Flames lick upwards and flicker.
  fire: { shape: 'flame', colors: ['#ffe066', '#ff9a2e', '#ff4a1c'], count: 20, size: 1.3, life: [0.6, 1.1], speed: [0.3, 1.1], up: 2.4, lift: 2, drag: 1.2, swirl: 0, sway: 2.5, additive: true },
  // Snowflakes burst outward and drift down.
  frost: { shape: 'snow', colors: ['#ffffff', '#b8ecff', '#4fc8ff'], count: 15, size: 1.05, life: [0.8, 1.2], speed: [1.8, 3], up: 0.3, lift: -1.3, drag: 3, swirl: 1.5, sway: 1.2, additive: true },
  // Bubbles wobble up and pop.
  venom: { shape: 'bubble', colors: ['#d9ff9c', '#7fdc4a', '#4caf32'], count: 14, size: 0.95, life: [0.7, 1.15], speed: [0.2, 0.9], up: 1.3, lift: 0.9, drag: 1, swirl: 0, sway: 3.5, additive: false },
  // Stars spiral outward.
  arcane: { shape: 'star', colors: ['#ffffff', '#dccbff', '#b18cff'], count: 20, size: 0.95, life: [0.6, 1], speed: [1.6, 2.6], up: 0, lift: 0, drag: 1.6, swirl: 7, sway: 0, additive: true },
  // Hearts float gently up.
  heal: { shape: 'heart', colors: ['#ffe0ee', '#ff9cc9', '#ff6aa8'], count: 11, size: 1.05, life: [0.9, 1.3], speed: [0.3, 0.8], up: 1.2, lift: 0.4, drag: 1, swirl: 0, sway: 2, additive: false },
  // Silvery shield shards snap outward and hang.
  ward: { shape: 'hex', colors: ['#ffffff', '#d6dce5', '#9aa5b4'], count: 14, size: 0.95, life: [0.5, 0.8], speed: [3, 4.2], up: 0, lift: 0, drag: 5.5, swirl: 0, sway: 0, additive: true },
  // Muck splatters and falls.
  sludge: { shape: 'glow', colors: ['#6b7a4e', '#46522f', '#2f3820'], count: 14, size: 0.8, life: [0.45, 0.75], speed: [1, 2.2], up: 1.2, lift: -8, drag: 0.4, swirl: 0, sway: 0, additive: false },
};

const RAINBOW = ['#ff5b3a', '#ffd24a', '#7fdc4a', '#4fc8ff', '#b18cff', '#ff7ab8'];

interface Burst {
  points: THREE.Points;
  velocities: Float32Array;
  phases: Float32Array;
  center: THREE.Vector3;
  style: ParticleStyle;
  age: number;
  life: number;
  baseSize: number;
}

interface Fx {
  object: THREE.Object3D;
  age: number;
  delay: number;
  life: number;
  update: (t: number) => void;
}

const colorOf = (kind: TileKind) => (kind === 'sludge' ? '#6b7a4e' : POTIONS[kind].color);

/**
 * Particle bursts, shockwaves and flashes. Each potion kind has its own particle style, and
 * making a volatile (match 4) or an elixir (match 5+) sets off a bigger celebration.
 */
export class Effects {
  private readonly textures: Record<Shape, THREE.Texture>;
  private bursts: Burst[] = [];
  private fx: Fx[] = [];
  private readonly light = new THREE.PointLight(0xffffff, 0, 14, 1.5);
  private readonly flash: THREE.Mesh;
  private lightLevel = 0;
  private flashLevel = 0;

  constructor(
    private readonly group: THREE.Group,
    camera: THREE.Camera,
  ) {
    this.textures = {
      glow: this.texture((ctx) => this.drawGlow(ctx)),
      flame: this.texture((ctx) => this.drawFlame(ctx)),
      snow: this.texture((ctx) => this.drawSnow(ctx)),
      bubble: this.texture((ctx) => this.drawBubble(ctx)),
      star: this.texture((ctx) => this.drawStar(ctx)),
      heart: this.texture((ctx) => this.drawHeart(ctx)),
      hex: this.texture((ctx) => this.drawHex(ctx)),
    };
    this.light.position.z = 1.6;
    group.add(this.light);
    // A full-view plane just in front of the camera, for screen flashes.
    this.flash = new THREE.Mesh(
      new THREE.PlaneGeometry(4, 4),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthTest: false, depthWrite: false }),
    );
    this.flash.position.z = -0.5;
    this.flash.renderOrder = 10;
    camera.add(this.flash);
  }

  /** The particles for one potion being used up. */
  burst(at: THREE.Vector3, kind: TileKind, scale = 1): void {
    this.spawn(at, STYLES[kind], scale);
  }

  /** A volatile or elixir was just made. */
  celebrate(at: THREE.Vector3, kind: TileKind, special: Special): void {
    const color = colorOf(kind);
    if (special === 'volatile') {
      this.shockwave(at, color, 3.2, 0.55, 0);
      this.burst(at, kind, 2.5);
      this.glow(at, color, 18);
    } else if (special === 'elixir') {
      this.shockwave(at, '#fff1a8', 4.5, 0.7, 0);
      this.shockwave(at, color, 3.6, 0.7, 0.12);
      this.shockwave(at, '#ffffff', 2.6, 0.6, 0.24);
      this.burst(at, kind, 3.5);
      this.spawn(at, { ...STYLES.arcane, colors: RAINBOW, count: 60, size: 1.1, speed: [2.5, 5], swirl: 4, life: [0.9, 1.4] }, 1);
      this.pillar(at);
      this.glow(at, '#fff1a8', 40);
      this.screenFlash(0.55);
    }
  }

  /** A volatile going off: bright bars along its row and column. */
  crossBeams(center: THREE.Vector3, width: number, height: number, z: number): void {
    for (const horizontal of [true, false]) {
      const bar = new THREE.Mesh(
        new THREE.PlaneGeometry(horizontal ? width : 0.5, horizontal ? 0.5 : height),
        new THREE.MeshBasicMaterial({ color: 0xfff6c0, transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending }),
      );
      bar.position.set(horizontal ? 0 : center.x, horizontal ? center.y : 0, z);
      this.add(bar, 0.45, 0, (t) => {
        (bar.material as THREE.MeshBasicMaterial).opacity = 0.9 * (1 - t);
        bar.scale.set(horizontal ? 1 : 1 - 0.6 * t, horizontal ? 1 - 0.6 * t : 1, 1);
      });
    }
    this.glow(center, '#fff6c0', 14);
  }

  /** A straight laser between two points (used for Starburst Core's diagonals). */
  beam(from: THREE.Vector3, to: THREE.Vector3, z: number): void {
    const length = from.distanceTo(to) + 0.9;
    const bar = new THREE.Mesh(
      new THREE.PlaneGeometry(length, 0.42),
      new THREE.MeshBasicMaterial({ color: 0xffd0f6, transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending }),
    );
    bar.position.set((from.x + to.x) / 2, (from.y + to.y) / 2, z);
    bar.rotation.z = Math.atan2(to.y - from.y, to.x - from.x);
    this.add(bar, 0.45, 0, (t) => {
      (bar.material as THREE.MeshBasicMaterial).opacity = 0.9 * (1 - t);
      bar.scale.set(1, 1 - 0.6 * t, 1);
    });
  }

  /** An elixir going off: arcs of light to every potion it takes. */
  arcs(from: THREE.Vector3, targets: THREE.Vector3[], kind: TileKind): void {
    const color = new THREE.Color(colorOf(kind)).lerp(new THREE.Color('#ffffff'), 0.4);
    targets.forEach((to, i) => {
      const mid = from.clone().lerp(to, 0.5);
      mid.z += 1 + from.distanceTo(to) * 0.15;
      const curve = new THREE.QuadraticBezierCurve3(from.clone(), mid, to.clone());
      const tube = new THREE.Mesh(
        new THREE.TubeGeometry(curve, 16, 0.035, 5),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }),
      );
      this.add(tube, 0.5, i * 0.015, (t) => {
        (tube.material as THREE.MeshBasicMaterial).opacity = t < 0.2 ? t * 5 : 1 - (t - 0.2) / 0.8;
      });
    });
    this.glow(from, colorOf(kind), 25);
  }

  update(dt: number): void {
    this.bursts = this.bursts.filter((burst) => this.stepBurst(burst, dt));
    this.fx = this.fx.filter((fx) => {
      fx.age += dt;
      if (fx.age < fx.delay) return true;
      if (!fx.object.parent) this.group.add(fx.object);
      const t = Math.min(1, (fx.age - fx.delay) / fx.life);
      fx.update(t);
      if (t < 1) return true;
      this.remove(fx.object);
      return false;
    });
    this.lightLevel *= Math.exp(-dt * 7);
    this.light.intensity = this.lightLevel;
    this.flashLevel *= Math.exp(-dt * 6);
    (this.flash.material as THREE.MeshBasicMaterial).opacity = this.flashLevel;
  }

  dispose(): void {
    for (const burst of this.bursts) this.remove(burst.points);
    for (const fx of this.fx) this.remove(fx.object);
    this.bursts = [];
    this.fx = [];
    Object.values(this.textures).forEach((t) => t.dispose());
    this.flash.geometry.dispose();
    (this.flash.material as THREE.Material).dispose();
  }

  // --- Particles -------------------------------------------------------------------------------

  private spawn(at: THREE.Vector3, style: ParticleStyle, scale: number): void {
    const count = Math.round(style.count * scale);
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const velocities = new Float32Array(count * 3);
    const phases = new Float32Array(count);
    const color = new THREE.Color();
    for (let i = 0; i < count; i++) {
      positions.set([at.x + (Math.random() - 0.5) * 0.3, at.y + (Math.random() - 0.5) * 0.3, at.z], i * 3);
      color.set(style.colors[i % style.colors.length]);
      colors.set([color.r, color.g, color.b], i * 3);
      const angle = Math.random() * Math.PI * 2;
      const speed = (style.speed[0] + Math.random() * (style.speed[1] - style.speed[0])) * Math.sqrt(scale);
      velocities.set([Math.cos(angle) * speed, Math.sin(angle) * speed + style.up, Math.random() * 1.5], i * 3);
      phases[i] = Math.random() * Math.PI * 2;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const baseSize = style.size * (scale > 1 ? 1.25 : 1);
    const points = new THREE.Points(
      geometry,
      new THREE.PointsMaterial({
        size: baseSize,
        map: this.textures[style.shape],
        vertexColors: true,
        transparent: true,
        depthWrite: false,
        blending: style.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      }),
    );
    this.group.add(points);
    const life = style.life[0] + Math.random() * (style.life[1] - style.life[0]);
    this.bursts.push({ points, velocities, phases, center: at.clone(), style, age: 0, life, baseSize });
  }

  private stepBurst(burst: Burst, dt: number): boolean {
    burst.age += dt;
    const { style, velocities, phases } = burst;
    const positions = burst.points.geometry.getAttribute('position') as THREE.BufferAttribute;
    const slow = Math.exp(-style.drag * dt);
    for (let i = 0; i < positions.count; i++) {
      let vx = velocities[i * 3] * slow;
      let vy = velocities[i * 3 + 1] * slow + style.lift * dt;
      if (style.swirl) {
        const angle = style.swirl * dt;
        [vx, vy] = [vx * Math.cos(angle) - vy * Math.sin(angle), vx * Math.sin(angle) + vy * Math.cos(angle)];
      }
      velocities[i * 3] = vx;
      velocities[i * 3 + 1] = vy;
      const sway = style.sway ? Math.sin(burst.age * 9 + phases[i]) * style.sway * dt * 0.4 : 0;
      positions.setXYZ(
        i,
        positions.getX(i) + vx * dt + sway,
        positions.getY(i) + vy * dt,
        positions.getZ(i) + velocities[i * 3 + 2] * dt,
      );
    }
    positions.needsUpdate = true;
    const t = burst.age / burst.life;
    const material = burst.points.material as THREE.PointsMaterial;
    material.opacity = Math.max(0, 1 - t * t);
    // Flames shrink as they burn out; bubbles swell before popping.
    material.size = burst.baseSize * (style.shape === 'flame' ? 1 - 0.6 * t : style.shape === 'bubble' ? 1 + 0.4 * t : 1);
    if (t < 1) return true;
    this.remove(burst.points);
    return false;
  }

  // --- Big effects -----------------------------------------------------------------------------

  private shockwave(at: THREE.Vector3, color: string, size: number, life: number, delay: number): void {
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.42, 0.5, 48),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }),
    );
    ring.position.copy(at);
    ring.position.z += 0.05;
    this.add(ring, life, delay, (t) => {
      const eased = 1 - (1 - t) ** 3;
      ring.scale.setScalar(0.6 + eased * size);
      (ring.material as THREE.MeshBasicMaterial).opacity = 0.95 * (1 - t);
    });
  }

  private pillar(at: THREE.Vector3): void {
    const beam = new THREE.Mesh(
      new THREE.PlaneGeometry(1.6, 14),
      new THREE.MeshBasicMaterial({
        map: this.textures.glow,
        color: 0xfff1a8,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    beam.position.set(at.x, at.y + 5, at.z + 0.6);
    this.add(beam, 0.8, 0, (t) => {
      beam.scale.x = 0.4 + 1.4 * Math.sin(Math.PI * Math.min(1, t * 1.3));
      (beam.material as THREE.MeshBasicMaterial).opacity = t < 0.15 ? t / 0.15 : 1 - (t - 0.15) / 0.85;
    });
  }

  private glow(at: THREE.Vector3, color: string, intensity: number): void {
    this.light.position.set(at.x, at.y, 1.6);
    this.light.color.set(color);
    this.lightLevel = Math.max(this.lightLevel, intensity);
  }

  private screenFlash(amount: number): void {
    this.flashLevel = Math.max(this.flashLevel, amount);
  }

  private add(object: THREE.Object3D, life: number, delay: number, update: (t: number) => void): void {
    update(0);
    if (delay <= 0) this.group.add(object);
    this.fx.push({ object, age: 0, delay, life, update });
  }

  private remove(object: THREE.Object3D): void {
    object.removeFromParent();
    const mesh = object as THREE.Mesh;
    mesh.geometry?.dispose();
    (mesh.material as THREE.Material | undefined)?.dispose();
  }

  // --- Particle textures -----------------------------------------------------------------------

  private texture(draw: (ctx: CanvasRenderingContext2D) => void): THREE.Texture {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 64;
    const ctx = canvas.getContext('2d')!;
    ctx.translate(32, 32);
    draw(ctx);
    return new THREE.CanvasTexture(canvas);
  }

  private drawGlow(ctx: CanvasRenderingContext2D): void {
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 32);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.45, 'rgba(255,255,255,0.4)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(-32, -32, 64, 64);
  }

  private drawFlame(ctx: CanvasRenderingContext2D): void {
    const g = ctx.createRadialGradient(0, 8, 2, 0, 4, 26);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.5, 'rgba(255,255,255,0.55)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(0, -30);
    ctx.bezierCurveTo(14, -10, 22, 6, 0, 28);
    ctx.bezierCurveTo(-22, 6, -14, -10, 0, -30);
    ctx.fill();
  }

  private drawSnow(ctx: CanvasRenderingContext2D): void {
    ctx.strokeStyle = 'white';
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    for (let i = 0; i < 6; i++) {
      ctx.save();
      ctx.rotate((i * Math.PI) / 3);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(0, -26);
      ctx.moveTo(0, -14);
      ctx.lineTo(-7, -21);
      ctx.moveTo(0, -14);
      ctx.lineTo(7, -21);
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawBubble(ctx: CanvasRenderingContext2D): void {
    ctx.fillStyle = 'rgba(255,255,255,0.25)';
    ctx.strokeStyle = 'white';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(0, 0, 24, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = 'white';
    ctx.beginPath();
    ctx.arc(-9, -9, 6, 0, Math.PI * 2);
    ctx.fill();
  }

  private drawStar(ctx: CanvasRenderingContext2D): void {
    this.drawGlow(ctx);
    ctx.fillStyle = 'white';
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const r = i % 2 ? 6 : 30;
      const a = (i * Math.PI) / 4;
      ctx.lineTo(Math.sin(a) * r, -Math.cos(a) * r);
    }
    ctx.fill();
  }

  private drawHeart(ctx: CanvasRenderingContext2D): void {
    ctx.fillStyle = 'white';
    ctx.beginPath();
    ctx.moveTo(0, 22);
    ctx.bezierCurveTo(-30, 2, -22, -26, 0, -10);
    ctx.bezierCurveTo(22, -26, 30, 2, 0, 22);
    ctx.fill();
  }

  private drawHex(ctx: CanvasRenderingContext2D): void {
    ctx.strokeStyle = 'white';
    ctx.fillStyle = 'rgba(255,255,255,0.3)';
    ctx.lineWidth = 5;
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3;
      ctx.lineTo(Math.cos(a) * 24, Math.sin(a) * 24);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
}
