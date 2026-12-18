/**
 * Emberwick arena — the diorama: a round painted stage on an old table, the candle that lights
 * it, a handful of out-of-focus props and the light rig. Everything is built procedurally.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { PALETTE, facet, glow, paint } from '../materials';
import { fbm1, makeRng, vnoise } from './util';

export const STAGE_RADIUS = 4.2;
export const TABLE_Y = -0.8;
export const CANDLE_X = -3.35;
export const CANDLE_Z = -3.3;
export const FLAME_Y = 3.14;

// ---------------------------------------------------------------------------------------------
// Procedural textures
// ---------------------------------------------------------------------------------------------

function newCanvas(size: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Emberwick: 2D canvas is not available for procedural textures.');
  return { canvas, ctx };
}

/** A slightly wobbly, hand-inked circle. */
function inkCircle(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, wobble: number, seed: number): void {
  ctx.beginPath();
  const steps = 160;
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    // integer frequencies so the loop closes
    const rr = r + Math.sin(a * 3 + seed) * wobble + Math.sin(a * 7 + seed * 2.3) * wobble * 0.5;
    const x = cx + Math.cos(a) * rr;
    const y = cy + Math.sin(a) * rr;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function drawBoard(size: number): { map: THREE.CanvasTexture; rough: THREE.CanvasTexture } {
  const rnd = makeRng(0xe3be7);
  const { canvas, ctx } = newCanvas(size);
  const { canvas: rCanvas, ctx: rctx } = newCanvas(size);
  const c = size / 2;
  const R = size / 2;
  const u = size / 1024; // drawing unit

  // --- base: dark painted planks -------------------------------------------------------------
  ctx.fillStyle = '#33261d';
  ctx.fillRect(0, 0, size, size);
  rctx.fillStyle = '#c4c4c4';
  rctx.fillRect(0, 0, size, size);

  const plankW = size / 7;
  for (let p = 0; p < 7; p++) {
    const x0 = p * plankW + (rnd() - 0.5) * 6 * u;
    const shade = 0.82 + rnd() * 0.3;
    ctx.fillStyle = `rgba(${Math.round(58 * shade)},${Math.round(43 * shade)},${Math.round(32 * shade)},0.85)`;
    ctx.fillRect(x0, 0, plankW, size);
    // grain
    for (let g = 0; g < 46; g++) {
      const gx = x0 + rnd() * plankW;
      const light = rnd() > 0.5;
      ctx.strokeStyle = light ? `rgba(150,118,84,${0.03 + rnd() * 0.06})` : `rgba(10,6,4,${0.06 + rnd() * 0.12})`;
      ctx.lineWidth = (0.6 + rnd() * 1.6) * u;
      ctx.beginPath();
      const ph = rnd() * 6.28;
      const amp = (1 + rnd() * 4) * u;
      for (let y = 0; y <= size; y += size / 24) {
        const xx = gx + Math.sin(y * 0.006 / u + ph) * amp;
        if (y === 0) ctx.moveTo(xx, y);
        else ctx.lineTo(xx, y);
      }
      ctx.stroke();
    }
    // seam
    ctx.fillStyle = 'rgba(6,4,3,0.75)';
    ctx.fillRect(x0 - 1.5 * u, 0, 3 * u, size);
    rctx.fillStyle = '#f2f2f2';
    rctx.fillRect(x0 - 2 * u, 0, 4 * u, size);
  }

  // --- painted outer band --------------------------------------------------------------------
  const ringPaint = (r0: number, r1: number, style: string, rough: string): void => {
    ctx.fillStyle = style;
    ctx.beginPath();
    ctx.arc(c, c, R * r1, 0, Math.PI * 2);
    ctx.arc(c, c, R * r0, 0, Math.PI * 2, true);
    ctx.fill('evenodd');
    rctx.fillStyle = rough;
    rctx.beginPath();
    rctx.arc(c, c, R * r1, 0, Math.PI * 2);
    rctx.arc(c, c, R * r0, 0, Math.PI * 2, true);
    rctx.fill('evenodd');
  };
  ringPaint(0.86, 0.975, 'rgba(92,30,27,0.78)', '#8e8e8e');
  ringPaint(0.0, 0.2, 'rgba(28,34,40,0.55)', '#9a9a9a');

  // tick marks on the band
  ctx.lineCap = 'round';
  for (let i = 0; i < 72; i++) {
    const a = (i / 72) * Math.PI * 2 + (rnd() - 0.5) * 0.006;
    const long = i % 9 === 0;
    const mid = i % 3 === 0;
    const r0 = R * (long ? 0.87 : mid ? 0.9 : 0.925);
    const r1 = R * 0.965;
    ctx.strokeStyle = `rgba(214,198,160,${long ? 0.8 : 0.5})`;
    ctx.lineWidth = (long ? 4 : 2.2) * u;
    ctx.beginPath();
    ctx.moveTo(c + Math.cos(a) * r0, c + Math.sin(a) * r0);
    ctx.lineTo(c + Math.cos(a) * r1, c + Math.sin(a) * r1);
    ctx.stroke();
  }

  // --- compass rose ---------------------------------------------------------------------------
  const point = (ang: number, len: number, half: number, light: string, dark: string): void => {
    const tipX = c + Math.cos(ang) * R * len;
    const tipY = c + Math.sin(ang) * R * len;
    const lx = c + Math.cos(ang + Math.PI / 2) * R * half;
    const ly = c + Math.sin(ang + Math.PI / 2) * R * half;
    const rx = c + Math.cos(ang - Math.PI / 2) * R * half;
    const ry = c + Math.sin(ang - Math.PI / 2) * R * half;
    ctx.fillStyle = light;
    ctx.beginPath();
    ctx.moveTo(c, c);
    ctx.lineTo(lx, ly);
    ctx.lineTo(tipX, tipY);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = dark;
    ctx.beginPath();
    ctx.moveTo(c, c);
    ctx.lineTo(rx, ry);
    ctx.lineTo(tipX, tipY);
    ctx.closePath();
    ctx.fill();
    rctx.fillStyle = '#909090';
    rctx.beginPath();
    rctx.moveTo(lx, ly);
    rctx.lineTo(tipX, tipY);
    rctx.lineTo(rx, ry);
    rctx.lineTo(c, c);
    rctx.closePath();
    rctx.fill();
  };
  for (let i = 0; i < 4; i++) point(Math.PI / 4 + (i * Math.PI) / 2, 0.44, 0.06, 'rgba(70,104,98,0.75)', 'rgba(30,48,46,0.8)');
  for (let i = 0; i < 4; i++) point((i * Math.PI) / 2, 0.69, 0.075, 'rgba(206,190,152,0.82)', 'rgba(110,38,32,0.85)');

  // concentric hand-inked circles
  const rings: [number, number, number][] = [
    [0.2, 3.2, 0.55],
    [0.45, 2.2, 0.4],
    [0.7, 4.2, 0.6],
    [0.735, 1.6, 0.35],
    [0.86, 3.4, 0.6],
    [0.975, 4.5, 0.7],
  ];
  for (let i = 0; i < rings.length; i++) {
    const [rr, lw, al] = rings[i];
    ctx.strokeStyle = `rgba(212,196,158,${al})`;
    ctx.lineWidth = lw * u;
    inkCircle(ctx, c, c, R * rr, 2.2 * u, i * 1.7);
    ctx.stroke();
  }

  // little glyphs between 0.74 and 0.85
  ctx.strokeStyle = 'rgba(206,190,152,0.5)';
  ctx.lineWidth = 2.4 * u;
  for (let i = 0; i < 32; i++) {
    const a = ((i + 0.5) / 32) * Math.PI * 2;
    const gx = c + Math.cos(a) * R * 0.795;
    const gy = c + Math.sin(a) * R * 0.795;
    ctx.save();
    ctx.translate(gx, gy);
    ctx.rotate(a + Math.PI / 2);
    ctx.beginPath();
    const strokes = 2 + Math.floor(rnd() * 3);
    for (let s = 0; s < strokes; s++) {
      const x0 = (rnd() - 0.5) * 22 * u;
      const y0 = (rnd() - 0.5) * 30 * u;
      ctx.moveTo(x0, y0);
      if (rnd() > 0.6) ctx.arc(x0, y0, (4 + rnd() * 6) * u, 0, Math.PI * (0.6 + rnd()));
      else ctx.lineTo(x0 + (rnd() - 0.5) * 20 * u, y0 + (rnd() - 0.5) * 28 * u);
    }
    ctx.stroke();
    ctx.restore();
  }

  // standing marks for the two sides (dashed circles) — world x = +-1.95
  ctx.setLineDash([10 * u, 9 * u]);
  ctx.lineWidth = 2.6 * u;
  ctx.strokeStyle = 'rgba(214,198,160,0.42)';
  for (const sx of [-1, 1]) {
    ctx.beginPath();
    ctx.arc(c + (sx * 1.95 * R) / STAGE_RADIUS, c - (0.15 * R) / STAGE_RADIUS, R * 0.115, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.setLineDash([]);

  // centre boss
  ctx.fillStyle = 'rgba(24,18,14,0.9)';
  ctx.beginPath();
  ctx.arc(c, c, R * 0.045, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(214,150,70,0.85)';
  ctx.beginPath();
  ctx.arc(c, c, R * 0.018, 0, Math.PI * 2);
  ctx.fill();

  // --- wear ------------------------------------------------------------------------------------
  // chipped paint: specks of bare wood over everything
  for (let i = 0; i < 1500; i++) {
    const a = rnd() * 6.283;
    const rr = Math.sqrt(rnd()) * R;
    const x = c + Math.cos(a) * rr;
    const y = c + Math.sin(a) * rr;
    const s = (0.8 + rnd() * rnd() * 7) * u;
    ctx.fillStyle = rnd() > 0.5 ? `rgba(46,34,25,${0.3 + rnd() * 0.5})` : `rgba(20,14,10,${0.2 + rnd() * 0.4})`;
    ctx.beginPath();
    ctx.ellipse(x, y, s, s * (0.4 + rnd() * 0.8), rnd() * 3.14, 0, Math.PI * 2);
    ctx.fill();
    if (s > 3 * u) {
      rctx.fillStyle = '#e6e6e6';
      rctx.beginPath();
      rctx.ellipse(x, y, s, s * 0.6, 0, 0, Math.PI * 2);
      rctx.fill();
    }
  }
  // scratches: pieces dragged across the board for years
  for (let i = 0; i < 520; i++) {
    const x = rnd() * size;
    const y = rnd() * size;
    const a = rnd() * 6.283;
    const len = (8 + rnd() * rnd() * 190) * u;
    const bend = (rnd() - 0.5) * 0.5;
    const light = rnd() > 0.35;
    ctx.strokeStyle = light ? `rgba(226,208,176,${0.04 + rnd() * 0.16})` : `rgba(8,5,4,${0.1 + rnd() * 0.25})`;
    ctx.lineWidth = (0.5 + rnd() * 1.3) * u;
    const mx = x + Math.cos(a + bend) * len * 0.5;
    const my = y + Math.sin(a + bend) * len * 0.5;
    const ex = x + Math.cos(a) * len;
    const ey = y + Math.sin(a) * len;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(mx, my, ex, ey);
    ctx.stroke();
    rctx.strokeStyle = `rgba(250,250,250,${0.25 + rnd() * 0.5})`;
    rctx.lineWidth = (0.8 + rnd() * 1.6) * u;
    rctx.beginPath();
    rctx.moveTo(x, y);
    rctx.quadraticCurveTo(mx, my, ex, ey);
    rctx.stroke();
  }
  // stains and handling grime
  for (let i = 0; i < 60; i++) {
    const x = rnd() * size;
    const y = rnd() * size;
    const r = (30 + rnd() * 150) * u;
    const dark = rnd() > 0.3;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, dark ? `rgba(6,4,3,${0.1 + rnd() * 0.22})` : `rgba(150,120,90,${0.03 + rnd() * 0.05})`);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
    const g2 = rctx.createRadialGradient(x, y, 0, x, y, r);
    g2.addColorStop(0, dark ? 'rgba(255,255,255,0.16)' : 'rgba(60,60,60,0.2)');
    g2.addColorStop(1, 'rgba(128,128,128,0)');
    rctx.fillStyle = g2;
    rctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  // a wax spill near the candle side (upper left of the canvas = far left of the stage)
  {
    const wx = c - R * 0.52;
    const wy = c - R * 0.56;
    ctx.fillStyle = 'rgba(214,196,150,0.5)';
    rctx.fillStyle = '#4a4a4a';
    for (let i = 0; i < 7; i++) {
      const ox = (rnd() - 0.5) * 70 * u;
      const oy = (rnd() - 0.5) * 60 * u;
      const s = (10 + rnd() * 26) * u;
      ctx.beginPath();
      ctx.ellipse(wx + ox, wy + oy, s, s * 0.8, rnd() * 3, 0, Math.PI * 2);
      ctx.fill();
      rctx.beginPath();
      rctx.ellipse(wx + ox, wy + oy, s, s * 0.8, 0, 0, Math.PI * 2);
      rctx.fill();
    }
  }
  // edge darkening
  const eg = ctx.createRadialGradient(c, c, R * 0.35, c, c, R);
  eg.addColorStop(0, 'rgba(0,0,0,0)');
  eg.addColorStop(1, 'rgba(0,0,0,0.42)');
  ctx.fillStyle = eg;
  ctx.fillRect(0, 0, size, size);

  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  const rough = new THREE.CanvasTexture(rCanvas);
  rough.anisotropy = 4;
  return { map, rough };
}

function drawTableWood(size: number): THREE.CanvasTexture {
  const rnd = makeRng(0x7ab1e);
  const { canvas, ctx } = newCanvas(size);
  ctx.fillStyle = '#1d130d';
  ctx.fillRect(0, 0, size, size);
  const planks = 4;
  const ph = size / planks;
  for (let p = 0; p < planks; p++) {
    const y0 = p * ph;
    const shade = 0.8 + rnd() * 0.35;
    ctx.fillStyle = `rgb(${Math.round(34 * shade)},${Math.round(22 * shade)},${Math.round(15 * shade)})`;
    ctx.fillRect(0, y0, size, ph);
    for (let g = 0; g < 38; g++) {
      const gy = y0 + rnd() * ph;
      const light = rnd() > 0.55;
      ctx.strokeStyle = light ? `rgba(120,84,54,${0.04 + rnd() * 0.08})` : `rgba(4,2,1,${0.1 + rnd() * 0.22})`;
      ctx.lineWidth = 0.6 + rnd() * 2;
      const k = 1 + Math.floor(rnd() * 3); // integer periods => tiles horizontally
      const phs = rnd() * 6.28;
      const amp = 1 + rnd() * 5;
      ctx.beginPath();
      for (let x = 0; x <= size; x += size / 32) {
        const yy = gy + Math.sin((x / size) * Math.PI * 2 * k + phs) * amp;
        if (x === 0) ctx.moveTo(x, yy);
        else ctx.lineTo(x, yy);
      }
      ctx.stroke();
    }
    ctx.fillStyle = 'rgba(2,1,1,0.85)';
    ctx.fillRect(0, y0 - 1.5, size, 3);
  }
  // knots
  for (let i = 0; i < 5; i++) {
    const x = size * (0.1 + rnd() * 0.8);
    const y = size * (0.1 + rnd() * 0.8);
    for (let r = 14; r > 2; r -= 3) {
      ctx.strokeStyle = `rgba(6,3,2,${0.15 + rnd() * 0.2})`;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.ellipse(x, y, r * 1.8, r, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 3);
  tex.anisotropy = 4;
  return tex;
}

function drawHalo(size: number): THREE.CanvasTexture {
  const { canvas, ctx } = newCanvas(size);
  const c = size / 2;
  const g = ctx.createRadialGradient(c, c, 0, c, c, c);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.12, 'rgba(255,255,255,0.55)');
  g.addColorStop(0.35, 'rgba(255,255,255,0.16)');
  g.addColorStop(0.7, 'rgba(255,255,255,0.035)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ---------------------------------------------------------------------------------------------
// Geometry helpers
// ---------------------------------------------------------------------------------------------

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3(1, 1, 1);

/** Bake a transform into a geometry (returns the same geometry). */
function xf<T extends THREE.BufferGeometry>(geo: T, x: number, y: number, z: number, ry = 0, rx = 0, rz = 0): T {
  _q.setFromEuler(_e.set(rx, ry, rz));
  _m.compose(_p.set(x, y, z), _q, _s);
  geo.applyMatrix4(_m);
  return geo;
}

function lathe(profile: [number, number][], segments: number): THREE.LatheGeometry {
  const pts: THREE.Vector2[] = [];
  for (const [r, y] of profile) pts.push(new THREE.Vector2(r, y));
  return new THREE.LatheGeometry(pts, segments);
}

// ---------------------------------------------------------------------------------------------
// Environment
// ---------------------------------------------------------------------------------------------

export class Environment {
  readonly group = new THREE.Group();
  readonly key: THREE.SpotLight;
  readonly glowLight: THREE.PointLight;
  readonly rim: THREE.DirectionalLight;
  readonly hemi: THREE.HemisphereLight;
  /** Rest position of the flame (world space). */
  readonly flamePos = new THREE.Vector3(CANDLE_X, FLAME_Y, CANDLE_Z);
  /** Current, flickering flame position (world space). */
  readonly flameNow = new THREE.Vector3(CANDLE_X, FLAME_Y, CANDLE_Z);

  private readonly flame: THREE.Mesh;
  private readonly halo: THREE.Sprite;
  private readonly haloMat: THREE.SpriteMaterial;
  private readonly geos: THREE.BufferGeometry[] = [];
  private readonly mats: THREE.Material[] = [];
  private readonly texs: THREE.Texture[] = [];
  private disposed = false;

  constructor(shadowSize: number) {
    this.group.name = 'emberwick-environment';
    this.buildStage();
    this.buildTable();
    this.buildProps();

    // --- candle ------------------------------------------------------------------------------
    const brass = paint(PALETTE.brass);
    const stick = this.merge([
      xf(new THREE.CylinderGeometry(0.6, 0.66, 0.07, 20), 0, 0.035, 0),
      lathe(
        [
          [0.44, 0.07],
          [0.3, 0.17],
          [0.11, 0.3],
          [0.08, 1.18],
          [0.17, 1.3],
          [0.08, 1.44],
          [0.07, 2.68],
          [0.2, 2.8],
          [0.35, 2.88],
          [0.37, 2.98],
          [0.0, 2.98],
        ],
        14,
      ),
    ]);
    const stickMesh = this.mesh(stick, brass, CANDLE_X, TABLE_Y, CANDLE_Z);
    stickMesh.castShadow = false; // sits right under the key light's near plane

    const waxTop = TABLE_Y + 2.98 + 0.75;
    const wax = this.mesh(
      this.own(new THREE.CylinderGeometry(0.17, 0.19, 0.75, 12)),
      paint(PALETTE.wax, { emissive: PALETTE.tallow, emissiveIntensity: 0.35 }),
      CANDLE_X,
      waxTop - 0.375,
      CANDLE_Z,
    );
    wax.castShadow = false;
    const wick = this.mesh(this.own(new THREE.CylinderGeometry(0.012, 0.014, 0.1, 5)), paint(PALETTE.soot), CANDLE_X, waxTop + 0.04, CANDLE_Z);
    wick.castShadow = false;
    wick.receiveShadow = false;

    const flameGeo = this.own(
      lathe(
        [
          [0.0, -0.17],
          [0.07, -0.13],
          [0.1, -0.05],
          [0.078, 0.05],
          [0.035, 0.15],
          [0.0, 0.24],
        ],
        10,
      ),
    );
    this.flame = new THREE.Mesh(flameGeo, glow(PALETTE.flame, 3.2));
    this.flame.position.copy(this.flamePos);
    this.flame.castShadow = false;
    this.flame.receiveShadow = false;
    this.group.add(this.flame);

    const haloTex = drawHalo(128);
    this.texs.push(haloTex);
    this.haloMat = new THREE.SpriteMaterial({
      map: haloTex,
      color: 0xffffff,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      transparent: true,
      fog: false,
    });
    this.mats.push(this.haloMat);
    this.halo = new THREE.Sprite(this.haloMat);
    this.halo.position.copy(this.flamePos);
    this.halo.scale.set(3.2, 3.2, 1);
    this.halo.renderOrder = 5;
    this.group.add(this.halo);

    // --- lights ------------------------------------------------------------------------------
    // The one shadow caster: a wide spot standing in for the candle's light across the board.
    this.key = new THREE.SpotLight(0xffa052, 100, 30, 1.12, 0.6, 2);
    this.key.position.copy(this.flamePos);
    this.key.target.position.set(0.7, 0, 0.5);
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(shadowSize, shadowSize);
    this.key.shadow.bias = -0.0005;
    this.key.shadow.normalBias = 0.03;
    this.key.shadow.radius = 3.5;
    this.key.shadow.camera.near = 0.6;
    this.key.shadow.camera.far = 22;
    this.group.add(this.key);
    this.group.add(this.key.target);

    // Unshadowed omnidirectional spill of the same flame (lights the candlestick, table, props).
    this.glowLight = new THREE.PointLight(0xffa052, 20, 16, 2);
    this.glowLight.position.copy(this.flamePos);
    this.group.add(this.glowLight);

    // Cold rim from behind/above.
    this.rim = new THREE.DirectionalLight(0x6070e0, 2.2);
    this.rim.position.set(2.5, 6.5, -8);
    this.rim.target.position.set(0, 0.8, 0);
    this.group.add(this.rim);
    this.group.add(this.rim.target);

    this.hemi = new THREE.HemisphereLight(0x1a2238, 0x080606, 0.35);
    this.group.add(this.hemi);
  }

  // -- construction helpers --------------------------------------------------------------------

  private own<T extends THREE.BufferGeometry>(geo: T): T {
    this.geos.push(geo);
    return geo;
  }

  private merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
    const merged = mergeGeometries(parts, false);
    if (merged) {
      for (const p of parts) p.dispose();
      return this.own(merged);
    }
    // Should not happen (all parts are indexed position/normal/uv); fall back to the first part.
    for (let i = 1; i < parts.length; i++) parts[i].dispose();
    return this.own(parts[0]);
  }

  private carved(geo: THREE.BufferGeometry): THREE.BufferGeometry {
    const out = facet(geo);
    if (out !== geo) geo.dispose();
    return this.own(out);
  }

  private mesh(geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, ry = 0): THREE.Mesh {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.rotation.y = ry;
    m.castShadow = true;
    m.receiveShadow = true;
    this.group.add(m);
    return m;
  }

  private buildStage(): void {
    const tex = drawBoard(1024);
    this.texs.push(tex.map, tex.rough);
    const topMat = new THREE.MeshStandardMaterial({
      map: tex.map,
      roughnessMap: tex.rough,
      bumpMap: tex.rough,
      bumpScale: 0.45,
      roughness: 0.92,
      metalness: 0.0,
    });
    this.mats.push(topMat);
    const top = new THREE.Mesh(this.own(new THREE.CircleGeometry(STAGE_RADIUS, 72)), topMat);
    top.rotation.x = -Math.PI / 2;
    top.receiveShadow = true;
    this.group.add(top);

    // worn stone drum under the painted top
    const drum = this.mesh(
      this.carved(new THREE.CylinderGeometry(STAGE_RADIUS + 0.14, STAGE_RADIUS + 0.3, 0.5, 40)),
      paint(PALETTE.stone),
      0,
      -0.27,
      0,
    );
    drum.castShadow = true;
    // wooden rim around the top edge
    const rim = new THREE.Mesh(this.own(new THREE.TorusGeometry(STAGE_RADIUS + 0.08, 0.1, 6, 56)), paint(PALETTE.wood));
    rim.rotation.x = Math.PI / 2;
    rim.position.y = -0.03;
    rim.castShadow = true;
    rim.receiveShadow = true;
    this.group.add(rim);
    // plinth foot
    this.mesh(this.carved(new THREE.CylinderGeometry(STAGE_RADIUS + 0.5, STAGE_RADIUS + 0.62, 0.3, 28)), paint(PALETTE.wood), 0, TABLE_Y + 0.15, 0);

    // brass studs around the drum
    const studs = 22;
    const studGeo = this.own(new THREE.SphereGeometry(0.075, 8, 5));
    const inst = new THREE.InstancedMesh(studGeo, paint(PALETTE.brass), studs);
    const m = new THREE.Matrix4();
    for (let i = 0; i < studs; i++) {
      const a = (i / studs) * Math.PI * 2 + 0.07;
      m.makeTranslation(Math.cos(a) * (STAGE_RADIUS + 0.22), -0.26, Math.sin(a) * (STAGE_RADIUS + 0.22));
      inst.setMatrixAt(i, m);
    }
    inst.instanceMatrix.needsUpdate = true;
    inst.castShadow = false;
    inst.receiveShadow = true;
    this.group.add(inst);
  }

  private buildTable(): void {
    const wood = drawTableWood(512);
    this.texs.push(wood);
    const mat = new THREE.MeshStandardMaterial({ map: wood, roughness: 0.82, metalness: 0.0 });
    this.mats.push(mat);
    const table = new THREE.Mesh(this.own(new THREE.BoxGeometry(27, 0.6, 19)), mat);
    table.position.set(0, TABLE_Y - 0.3, -1.5);
    table.receiveShadow = true;
    table.castShadow = false;
    this.group.add(table);
  }

  private buildProps(): void {
    const rnd = makeRng(0xb00c5);
    const ty = TABLE_Y;

    // --- stacked books (back right) ---------------------------------------------------------
    const bookSpecs: { w: number; h: number; d: number; ry: number; dx: number; dz: number; col: number }[] = [
      { w: 1.9, h: 0.34, d: 1.4, ry: 0.22, dx: 0, dz: 0, col: PALETTE.oxblood },
      { w: 1.7, h: 0.26, d: 1.25, ry: -0.12, dx: 0.06, dz: -0.04, col: PALETTE.verdigris },
      { w: 1.35, h: 0.3, d: 1.05, ry: 0.5, dx: -0.1, dz: 0.08, col: PALETTE.ink },
    ];
    const pages: THREE.BufferGeometry[] = [];
    let by = ty;
    const bx = 4.9;
    const bz = -3.7;
    for (const b of bookSpecs) {
      const t = 0.045;
      const cover = this.merge([
        xf(new THREE.BoxGeometry(b.w, t, b.d), 0, t / 2, 0),
        xf(new THREE.BoxGeometry(b.w, t, b.d), 0, b.h - t / 2, 0),
        xf(new THREE.BoxGeometry(t, b.h, b.d), -b.w / 2 + t / 2, b.h / 2, 0),
      ]);
      xf(cover, bx + b.dx, by, bz + b.dz, b.ry);
      const cm = new THREE.Mesh(cover, paint(b.col));
      cm.castShadow = true;
      cm.receiveShadow = true;
      this.group.add(cm);
      pages.push(xf(xf(new THREE.BoxGeometry(b.w - 0.12, b.h - t * 2, b.d - 0.1), 0.02, b.h / 2, 0), bx + b.dx, by, bz + b.dz, b.ry));
      by += b.h;
    }
    const pageMesh = new THREE.Mesh(this.merge(pages), paint(PALETTE.bone));
    pageMesh.receiveShadow = true;
    this.group.add(pageMesh);

    // --- a second, unlit candle stub on top of the books ----------------------------------
    const stub = this.merge([
      xf(new THREE.CylinderGeometry(0.3, 0.34, 0.05, 12), 0, 0.025, 0),
      xf(new THREE.CylinderGeometry(0.13, 0.15, 0.42, 9), 0, 0.26, 0),
    ]);
    this.mesh(stub, paint(PALETTE.wax), bx - 0.15, by, bz + 0.1);
    this.mesh(this.own(new THREE.CylinderGeometry(0.012, 0.012, 0.09, 4)), paint(PALETTE.soot), bx - 0.15, by + 0.5, bz + 0.1).castShadow = false;

    // --- bottle (right) --------------------------------------------------------------------
    const bottle = this.own(
      lathe(
        [
          [0.0, 0.0],
          [0.36, 0.0],
          [0.39, 0.1],
          [0.39, 0.95],
          [0.3, 1.22],
          [0.12, 1.42],
          [0.11, 1.82],
          [0.15, 1.85],
          [0.15, 1.92],
          [0.0, 1.92],
        ],
        12,
      ),
    );
    this.mesh(bottle, paint(PALETTE.verdigris, { transparent: true, opacity: 0.82 }), 6.2, ty, -1.9);
    this.mesh(this.own(new THREE.CylinderGeometry(0.1, 0.085, 0.16, 7)), paint(PALETTE.wood), 6.2, ty + 1.98, -1.9).castShadow = false;

    // --- hanging moth-eaten cloth (back left) ---------------------------------------------
    const cloth = new THREE.PlaneGeometry(4.2, 6, 12, 14);
    const pos = cloth.attributes['position'] as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const hang = (3 - y) / 6; // 0 at the top, 1 at the hem
      pos.setZ(i, Math.sin(x * 2.3) * 0.28 * (0.3 + hang) + Math.sin(y * 1.4 + x * 0.8) * 0.12);
      if (y < -2.9) pos.setY(i, y + rnd() * 0.9 - 0.25);
      pos.setX(i, x * (1 - hang * 0.12) + Math.sin(y * 1.1) * 0.08);
    }
    // eat some holes: drop a few quads, more toward the hem
    const idx = cloth.index;
    if (idx) {
      const kept: number[] = [];
      const quads = idx.count / 6;
      for (let qd = 0; qd < quads; qd++) {
        const row = Math.floor(qd / 12);
        const chance = 0.02 + (row / 14) * 0.14;
        if (rnd() < chance) continue;
        for (let k = 0; k < 6; k++) kept.push(idx.getX(qd * 6 + k));
      }
      cloth.setIndex(kept);
    }
    cloth.computeVertexNormals();
    const clothMesh = new THREE.Mesh(this.carved(cloth), paint(PALETTE.moth, { side: THREE.DoubleSide }));
    clothMesh.position.set(-6.4, 3.3, -7.6);
    clothMesh.rotation.y = 0.38;
    clothMesh.castShadow = false;
    clothMesh.receiveShadow = true;
    this.group.add(clothMesh);

    // --- ink pot and quill (front left, will sit in the foreground blur) -------------------
    this.mesh(this.carved(new THREE.CylinderGeometry(0.26, 0.34, 0.42, 8)), paint(PALETTE.ink), -5.6, ty + 0.21, 3.1);
    const quill = this.own(xf(new THREE.ConeGeometry(0.07, 1.7, 5), 0, 0.85, 0, 0, 0.0, -0.5));
    this.mesh(quill, paint(PALETTE.bone), -5.55, ty + 0.3, 3.1).castShadow = false;

    // --- a few loose coins (front right) ---------------------------------------------------
    const coins: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 5; i++) {
      coins.push(xf(new THREE.CylinderGeometry(0.14, 0.14, 0.035, 10), 4.9 + rnd() * 0.9, 0.018 + (i === 4 ? 0.035 : 0), 3.3 + rnd() * 0.7, rnd() * 3));
    }
    const coinMesh = this.mesh(this.merge(coins), paint(PALETTE.brass), 0, ty, 0);
    coinMesh.castShadow = false;
  }

  // -- runtime ------------------------------------------------------------------------------

  setShadowMapSize(size: number): void {
    const sh = this.key.shadow;
    if (sh.mapSize.x === size) return;
    sh.mapSize.set(size, size);
    if (sh.map) {
      sh.map.dispose();
      sh.map = null;
    }
    sh.needsUpdate = true;
  }

  /**
   * Flicker the candle. `keyIntensity`/`glowIntensity` are the mood's values already multiplied by
   * any cue dimming; `flameScale` sizes the visible flame.
   */
  update(time: number, keyColor: THREE.Color, keyIntensity: number, glowIntensity: number, flameScale: number, gutter: number): void {
    // Layered noise: a slow breathing, a quick shiver, and rare deeper dips.
    const slow = fbm1(time * 0.9);
    const fast = fbm1(time * 6.3 + 40);
    const dip = Math.max(0, vnoise(time * 0.37 + 9) - 0.62) * 1.6;
    const shake = 1 + gutter * 2.5;
    const flick = Math.max(0.05, 1 + slow * 0.07 + fast * 0.05 * shake - dip * 0.35);

    const jx = fbm1(time * 2.1 + 3) * 0.035 * shake;
    const jz = fbm1(time * 1.7 + 17) * 0.035 * shake;
    const jy = fbm1(time * 3.3 + 29) * 0.02;
    this.flameNow.set(this.flamePos.x + jx, this.flamePos.y + jy, this.flamePos.z + jz);

    this.key.color.copy(keyColor);
    this.key.intensity = keyIntensity * flick;
    this.key.position.copy(this.flameNow);
    this.glowLight.color.copy(keyColor);
    this.glowLight.intensity = glowIntensity * flick;
    this.glowLight.position.copy(this.flameNow);

    const fs = Math.max(0.05, flameScale);
    this.flame.position.set(this.flamePos.x + jx * 0.6, this.flamePos.y + (fs - 1) * 0.17, this.flamePos.z + jz * 0.6);
    this.flame.scale.set(fs * (1 - fast * 0.08), fs * (1 + fast * 0.16 + slow * 0.08), fs * (1 - fast * 0.08));
    this.flame.rotation.z = jx * 5;
    this.flame.rotation.x = -jz * 5;

    this.halo.position.copy(this.flameNow);
    const hs = 3.2 * (0.6 + 0.4 * fs) * (0.92 + 0.08 * flick);
    this.halo.scale.set(hs, hs, 1);
    this.haloMat.color.copy(keyColor).multiplyScalar(0.55 * flick * Math.min(1.2, fs));
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.key.shadow.map) this.key.shadow.map.dispose();
    this.key.dispose();
    this.glowLight.dispose();
    this.rim.dispose();
    this.hemi.dispose();
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
    for (const t of this.texs) t.dispose();
    this.geos.length = 0;
    this.mats.length = 0;
    this.texs.length = 0;
    this.group.clear();
  }
}
