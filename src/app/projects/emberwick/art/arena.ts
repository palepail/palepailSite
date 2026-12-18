/**
 * Emberwick — the arena renderer.
 *
 * "Tabletop miniatures by candlelight": a round painted stage on an old table in a dark room, lit
 * by one flickering candle (the only shadow caster) and a cold rim from behind. This class owns
 * the WebGLRenderer, scene, camera and post chain; the Angular component only drives the public
 * API below from its own requestAnimationFrame loop.
 */
import * as THREE from 'three';
import type { BattleEvent, DamageKind, Side, StatusId, VisualKey } from '../core/types';
import { STATUS_IDS, STATUS_INFO } from '../core/types';
import { PALETTE, disposeMaterials, rimUniforms } from './materials';
import { Environment, STAGE_RADIUS } from './arena/environment';
import { Piece, STATUS_INDEX, makeShellGeometry } from './arena/piece';
import { Post } from './arena/post';
import { Atmosphere, DECAL_CRACKED, DECAL_FROST, DECAL_GLOW, DECAL_PULSE, DECAL_THORNS, Decals, Mist, ParticlePool } from './arena/vfx';
import type { Mood } from './arena/util';
import { clamp, clamp01, cloneMood, copyMood, createMoods, damp, easeInOutCubic, fbm1, lerp, lerpMood, smooth01, wrapAngle } from './arena/util';

export interface ArenaUnit {
  uid: number;
  side: Side;
  index: number;
  visual: VisualKey;
  name: string;
  boss?: boolean;
}
export type ArenaView = 'menu' | 'select' | 'shop' | 'battle';

type Quality = 'low' | 'high';

interface Shot {
  tx: number;
  ty: number;
  tz: number;
  az: number;
  el: number;
  dist: number;
  fov: number;
  /** Lens shift in NDC units (moves the image; negative x = left). */
  sx: number;
  sy: number;
  /** Half-height of the in-focus band, in screen fractions. */
  band: number;
}

const SHOT_KEYS = ['tx', 'ty', 'tz', 'az', 'el', 'dist', 'fov', 'sx', 'sy', 'band'] as const;

function newShot(): Shot {
  return { tx: 0, ty: 1, tz: 0, az: 0, el: 0.3, dist: 11, fov: 32, sx: 0, sy: 0, band: 0.17 };
}
function copyShot(into: Shot, from: Shot): void {
  for (const k of SHOT_KEYS) into[k] = from[k];
}
function lerpShot(into: Shot, a: Shot, b: Shot, t: number): void {
  for (const k of SHOT_KEYS) into[k] = a[k] + (b[k] - a[k]) * t;
}

/** Showcase figurine: turned three-quarters toward the camera, looking slightly to the right. */
const SHOWCASE_FACING = -Math.PI / 2 + 0.78;
const MAX_PULSES = 12;
const POOL_ADD_HIGH = 1000;
const POOL_ADD_LOW = 420;
const POOL_NORM_HIGH = 500;
const POOL_NORM_LOW = 220;
const ATMO_COUNT = 420;

const S = STATUS_INDEX;

export class Arena {
  private readonly canvas: HTMLCanvasElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(32, 16 / 9, 0.3, 80);
  private readonly fog: THREE.FogExp2;
  private readonly bg = new THREE.Color(0x06070b);
  private readonly env: Environment;
  private readonly post: Post;
  private readonly sparks: ParticlePool; // additive
  private readonly dust: ParticlePool; // normal blend
  private readonly atmo: Atmosphere;
  private readonly mist: Mist;
  private readonly decals: Decals;
  private readonly shellGeo: THREE.BufferGeometry;
  private readonly lanterns: THREE.PointLight[] = [];

  private quality: Quality;
  private cssW = 1;
  private cssH = 1;
  private rawDpr = 1;
  private pixelRatio = 1;
  private sized = false;
  private disposed = false;
  private contextLost = false;
  private time = 0;

  // moods
  private readonly moods: Mood[];
  private readonly moodFrom: Mood;
  private readonly moodCur: Mood;
  private moodTarget = 0;
  private moodT = 1;

  // camera
  private view: ArenaView = 'menu';
  private readonly shotFrom = newShot();
  private readonly shotGoal = newShot();
  private readonly shotCur = newShot();
  private viewT = 1;
  private menuAz = 0.35;
  private bbMinX = -2.7;
  private bbMaxX = 2.7;
  private bbH = 1.8;
  private kickX = 0;
  private kickY = 0;
  private kickVX = 0;
  private kickVY = 0;

  // pieces
  private readonly pieces: Piece[] = [];
  private readonly byUid = new Map<number, Piece>();
  private showcase: Piece | null = null;
  private showcaseVisual: VisualKey | null = null;

  // battle feel
  private hitStop = 0;
  private lastHitStopAt = -10;
  private peakDamage = 1;
  private fatigueLevel = 0;
  private fatigueDim = 1;
  private ashAcc = 0;

  // cues
  private flare = 0;
  private defeatT = -1;
  private bossT = -1;

  // transient ground pulses
  private readonly pulseX = new Float32Array(MAX_PULSES);
  private readonly pulseZ = new Float32Array(MAX_PULSES);
  private readonly pulseR = new Float32Array(MAX_PULSES);
  private readonly pulseT = new Float32Array(MAX_PULSES);
  private readonly pulseD = new Float32Array(MAX_PULSES);
  private readonly pulseC = new Float32Array(MAX_PULSES * 3);
  private pulseHead = 0;

  // palette (linear working colours)
  private readonly cBone = new THREE.Color(PALETTE.bone);
  private readonly cEmber = new THREE.Color(PALETTE.ember);
  private readonly cFlame = new THREE.Color(PALETTE.flame);
  private readonly cFrost = new THREE.Color(PALETTE.frost);
  private readonly cLichen = new THREE.Color(PALETTE.lichen);
  private readonly cBrass = new THREE.Color(PALETTE.tallow);
  private readonly cBlood = new THREE.Color(0x7a1220);
  private readonly cAsh = new THREE.Color(0x6a655f);
  private readonly cDustPuff = new THREE.Color(0x6b5a48);
  private readonly cSmoke = new THREE.Color(0x15121f);
  private readonly statusColors: THREE.Color[] = [];

  // scratch
  private readonly v1 = new THREE.Vector3();
  private readonly v2 = new THREE.Vector3();
  private readonly c1 = new THREE.Color();
  private readonly c2 = new THREE.Color();
  private readonly lanternPick: (Piece | null)[] = [null, null, null];
  private readonly lanternDist = new Float32Array(3);

  private readonly onContextLost = (e: Event): void => {
    e.preventDefault();
    this.contextLost = true;
  };
  private readonly onContextRestored = (): void => {
    this.contextLost = false;
    if (this.sized) this.applySize();
  };

  constructor(canvas: HTMLCanvasElement, opts?: { quality?: 'low' | 'high' }) {
    this.canvas = canvas;
    this.quality = opts?.quality ?? 'high';

    try {
      this.renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: false, // the scene is rendered into (optionally multisampled) composer targets
        alpha: false,
        stencil: false,
        depth: true,
        powerPreference: 'high-performance',
      });
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err);
      throw new Error(`Emberwick needs WebGL 2 to draw the arena, and it is not available in this browser (${why}).`);
    }
    const r = this.renderer;
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.05;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap; // PCFSoftShadowMap was folded into PCF in r186+
    r.setClearColor(0x06070b, 1);

    for (const id of STATUS_IDS) this.statusColors.push(new THREE.Color(STATUS_INFO[id].color));

    this.moods = createMoods();
    this.moodFrom = cloneMood(this.moods[0]);
    this.moodCur = cloneMood(this.moods[0]);

    this.scene.background = this.bg;
    this.fog = new THREE.FogExp2(0x0a0c14, 0.055);
    this.scene.fog = this.fog;

    this.env = new Environment(this.quality === 'high' ? 2048 : 1024);
    this.scene.add(this.env.group);

    this.sparks = new ParticlePool(POOL_ADD_HIGH, true);
    this.dust = new ParticlePool(POOL_NORM_HIGH, false);
    this.atmo = new Atmosphere(ATMO_COUNT, this.env.flamePos);
    this.mist = new Mist();
    this.decals = new Decals(40);
    this.scene.add(this.sparks.points, this.dust.points, this.atmo.points, this.mist.mesh, this.decals.mesh);

    this.shellGeo = makeShellGeometry();

    // A fixed set of small lights for figurines that carry their own flame. They always exist
    // (intensity 0 when idle) so the light count — and therefore every shader — never changes.
    for (let i = 0; i < 3; i++) {
      const l = new THREE.PointLight(0xffb060, 0, 5.5, 2);
      l.castShadow = false;
      this.lanterns.push(l);
      this.scene.add(l);
    }

    this.scene.add(this.camera);
    this.post = new Post(this.renderer, this.scene, this.camera);

    this.applyQuality();
    this.computeGoal(0);
    copyShot(this.shotCur, this.shotGoal);
    copyShot(this.shotFrom, this.shotGoal);

    canvas.addEventListener('webglcontextlost', this.onContextLost, false);
    canvas.addEventListener('webglcontextrestored', this.onContextRestored, false);
  }

  // =============================================================================================
  // Public API
  // =============================================================================================

  /** CSS pixel size of the canvas + devicePixelRatio (clamped internally to <= 2, <= 1.25 on 'low'). */
  setSize(width: number, height: number, dpr: number): void {
    if (this.disposed) return;
    if (!(width >= 2) || !(height >= 2)) return;
    this.cssW = Math.floor(width);
    this.cssH = Math.floor(height);
    this.rawDpr = dpr > 0 ? dpr : 1;
    this.sized = true;
    this.applySize();
  }

  setQuality(q: 'low' | 'high'): void {
    if (this.disposed || q === this.quality) return;
    this.quality = q;
    this.applyQuality();
    if (this.sized) this.applySize();
  }

  setMood(mood: 0 | 1 | 2 | 3 | 4): void {
    if (this.disposed) return;
    const m = clamp(Math.round(mood), 0, this.moods.length - 1);
    if (m === this.moodTarget) return;
    copyMood(this.moodFrom, this.moodCur);
    this.moodTarget = m;
    this.moodT = 0;
  }

  setView(view: ArenaView): void {
    if (this.disposed || view === this.view) return;
    this.shotCur.az = wrapAngle(this.shotCur.az);
    copyShot(this.shotFrom, this.shotCur);
    if (view === 'menu') this.menuAz = this.shotCur.az; // start the orbit from where we are
    this.view = view;
    this.viewT = 0;
  }

  /** Figurine shown in menu/select/shop views (the player's hero). null hides it. */
  setShowcase(visual: VisualKey | null): void {
    if (this.disposed || visual === this.showcaseVisual) return;
    this.showcaseVisual = visual;
    this.removeShowcase();
    if (visual !== null && this.pieces.length === 0) this.spawnShowcase();
  }

  /** Start of a battle: remove previous battle figurines, place these. */
  setUnits(units: ArenaUnit[]): void {
    if (this.disposed) return;
    this.disposePieces();
    this.removeShowcase();
    this.resetBattleFeel();

    const side1 = units.filter((u) => u.side === 1).sort((a, b) => a.index - b.index);
    const made: Piece[] = [];
    for (const u of units) {
      const p = this.makePiece(u.uid, u.side, u.index, u.boss === true, u.visual);
      if (!p) continue;
      made.push(p);
      this.pieces.push(p);
      this.byUid.set(u.uid, p);
      this.scene.add(p.holder);
    }

    // ---- layout: side 0 on the left facing right, side 1 on the right facing left ----
    const hero = made.find((p) => p.side === 0) ?? null;
    const front = made.find((p) => p.side === 1 && p.index === (side1[0]?.index ?? 0)) ?? null;
    const heroX = -1.95 - (hero ? Math.max(0, hero.radius - 0.6) * 0.5 : 0);
    const heroZ = 0.15;
    const frontR = front ? front.radius : 0.5;
    const frontX = 1.95 + Math.max(0, frontR - 0.6) * 0.8;
    let rank = 0;
    for (const p of made) {
      if (p.side === 0) {
        // extra side-0 units (not expected) fan out behind the hero
        const k = p === hero ? 0 : ++rank;
        p.place(heroX - k * 1.1, heroZ + (k % 2 === 0 ? 0 : k * 0.9), 0, 0.02);
      }
    }
    let slot = 0;
    for (const u of side1) {
      const p = this.byUid.get(u.uid);
      if (!p) continue;
      let x = frontX;
      let z = side1.length > 1 ? 0.2 : 0.15;
      if (slot === 1) {
        x = frontX + frontR * 0.7 + p.radius + 0.3;
        z = -1.4 - Math.max(0, frontR - 0.6) * 0.5;
      } else if (slot >= 2) {
        x = frontX + frontR * 0.5 + p.radius + 0.2 + (slot - 2) * 0.9;
        z = 1.55 + Math.max(0, frontR - 0.6) * 0.5 + (slot - 2) * 0.3;
      }
      // keep the base on the board
      const lim = STAGE_RADIUS - p.radius * 0.8 - 0.1;
      const d = Math.hypot(x, z);
      if (d > lim) {
        x *= lim / d;
        z *= lim / d;
      }
      p.place(x, z, Math.PI, 0.12 + slot * 0.09);
      slot++;
    }
    // everybody looks at their opponent
    for (const p of made) {
      const foe = p.side === 0 ? front : hero;
      if (!foe || foe === p) continue;
      const dx = foe.home.x - p.home.x;
      const dz = foe.home.z - p.home.z;
      p.facing = Math.atan2(-dz, dx);
      p.holder.rotation.y = p.facing;
    }
  }

  clearUnits(): void {
    if (this.disposed) return;
    this.disposePieces();
    this.resetBattleFeel();
    if (this.showcaseVisual !== null && !this.showcase) this.spawnShowcase();
  }

  /** Feed simulation events as they happen (possibly many per frame at 4x speed). */
  handleEvents(events: BattleEvent[]): void {
    if (this.disposed) return;
    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      switch (ev.e) {
        case 'use':
          this.onUse(ev.uid, ev.targetUid, ev.attack);
          break;
        case 'damage':
          this.onDamage(ev.uid, ev.fromUid, ev.amount, ev.absorbed, ev.kind, ev.crit);
          break;
        case 'miss':
          this.onMiss(ev.uid, ev.fromUid);
          break;
        case 'heal':
          this.onHeal(ev.uid, ev.amount, ev.lifesteal);
          break;
        case 'status':
          this.onStatus(ev.uid, ev.status, ev.delta, ev.total);
          break;
        case 'death':
          this.onDeath(ev.uid);
          break;
        case 'saved':
          this.onSaved(ev.uid);
          break;
        case 'fatigue':
          this.fatigueLevel = Math.max(0, ev.level);
          break;
        default:
          // 'proc', 'stat', 'end': nothing to draw (the UI calls cue())
          break;
      }
    }
  }

  /** Advance animations and render one frame. `dt` is game-speed scaled, `rawDt` is wall clock. */
  update(dt: number, rawDt: number): void {
    if (this.disposed || this.contextLost || !this.sized) return;
    const raw = clamp(Number.isFinite(rawDt) ? rawDt : 0.016, 0, 0.1);
    let gdt = clamp(Number.isFinite(dt) ? dt : raw, 0, 0.25);
    this.time += raw;
    const time = this.time;

    if (this.hitStop > 0) {
      this.hitStop -= raw;
      gdt = 0;
    }

    // ---- cues ----
    this.flare = damp(this.flare, 0, 2.4, raw);
    let gutter = 0;
    if (this.defeatT >= 0) {
      this.defeatT += raw;
      gutter = smooth01(this.defeatT / 0.7) * (1 - smooth01((this.defeatT - 4.5) / 2));
      if (this.defeatT > 6.6) this.defeatT = -1;
    }
    let bossW = 0;
    if (this.bossT >= 0) {
      this.bossT += raw;
      bossW = smooth01(this.bossT / 0.7) * (1 - smooth01((this.bossT - 1.6) / 0.8));
      if (this.bossT > 2.5) this.bossT = -1;
    }
    this.fatigueDim = damp(this.fatigueDim, 1 - Math.min(0.6, this.fatigueLevel * 0.07), 3, raw);

    // ---- mood ----
    if (this.moodT < 1) {
      this.moodT = Math.min(1, this.moodT + raw / 1.5);
      lerpMood(this.moodCur, this.moodFrom, this.moods[this.moodTarget], smooth01(this.moodT));
    }
    const mood = this.moodCur;
    const mc = mood.c;
    const mn = mood.n;

    const keyMul = (1 + this.flare * 0.9) * (1 - 0.88 * gutter) * (1 - 0.5 * bossW) * this.fatigueDim;
    const flameScale = mn.flame * (1 + this.flare * 0.5) * (1 - 0.7 * gutter) * (0.6 + 0.4 * this.fatigueDim);
    this.env.update(time, mc.key, mn.keyIntensity * keyMul, mn.glowIntensity * keyMul, flameScale, gutter);
    this.env.rim.color.copy(mc.rim);
    this.env.rim.intensity = mn.rimIntensity * (1 - 0.25 * bossW);
    this.env.hemi.color.copy(mc.hemiSky);
    this.env.hemi.groundColor.copy(mc.hemiGround);
    this.env.hemi.intensity = mn.hemiIntensity * (1 - 0.4 * gutter);
    rimUniforms.uRimColor.value.copy(mc.figRim);
    rimUniforms.uRimStrength.value = mn.figRimStrength;
    rimUniforms.uRimPower.value = mn.figRimPower;
    this.bg.copy(mc.bg);
    this.fog.color.copy(mc.fog);
    this.renderer.toneMappingExposure = mn.exposure;

    // ---- camera ----
    this.updateCamera(raw, time, bossW);
    const fogDensity = mn.fogDensity * clamp(10 / this.shotCur.dist, 0.55, 1.45);
    this.fog.density = fogDensity;
    const bufH = this.cssH * this.pixelRatio;
    const pointScale = bufH / (2 * Math.tan((this.camera.fov * Math.PI) / 360));

    // ---- pieces ----
    for (let i = 0; i < this.pieces.length; i++) {
      const p = this.pieces[i];
      p.update(gdt, raw, time);
      if (p.justLanded) this.landingPuff(p);
      if (p.dissolving) this.emitDissolve(p, raw);
      else if (p.alive && p.entered) this.emitAuras(p, raw, time);
    }
    if (this.showcase) {
      const p = this.showcase;
      p.update(raw, raw, time);
      if (p.justLanded) this.landingPuff(p);
    }

    // ---- fatigue ash ----
    if (this.fatigueLevel > 0 && this.pieces.length > 0) {
      this.ashAcc += Math.min(40, this.fatigueLevel * 5) * raw * this.q();
      let guard = 0;
      while (this.ashAcc >= 1 && guard++ < 6) {
        this.ashAcc -= 1;
        const a = Math.random() * Math.PI * 2;
        const rr = Math.sqrt(Math.random()) * 4.6;
        const g = 0.6 + Math.random() * 0.5;
        this.dust.spawn(
          Math.cos(a) * rr, 3.6 + Math.random() * 1.2, Math.sin(a) * rr,
          (Math.random() - 0.5) * 0.25, -0.55 - Math.random() * 0.35, (Math.random() - 0.5) * 0.25,
          6, 0.05, 0.04,
          this.cAsh.r * g, this.cAsh.g * g, this.cAsh.b * g, 0.7, 0, 0,
        );
      }
      if (this.ashAcc > 3) this.ashAcc = 3;
    }

    // ---- particles & decals ----
    this.sparks.setView(pointScale, fogDensity);
    this.dust.setView(pointScale, fogDensity);
    this.sparks.update(raw);
    this.dust.update(raw);
    this.updateDecals(raw, time, fogDensity);

    // ---- atmosphere ----
    this.c1.copy(mc.ember).multiplyScalar(lerp(2.6, 1.3, mn.pollen));
    this.c2.copy(mc.key).lerp(mc.rim, 0.35).multiplyScalar(0.8);
    this.atmo.update(
      raw, time, pointScale, fogDensity, this.env.flameNow,
      mc.dust, mn.dustAmount * (0.35 + 0.65 * Math.min(1.3, keyMul)),
      this.c1, mn.emberAmount * (1 - 0.6 * gutter) + this.flare * 0.5, mn.emberSpeed * (1 + this.flare * 2), mn.pollen,
      this.c2,
    );
    this.mist.update(time, mc.mist, 0.6 + 0.4 * Math.min(1.2, keyMul), mn.mistAlpha);

    // ---- figurine lanterns ----
    this.updateLanterns(time);

    // ---- post ----
    const u = this.post.uniforms;
    u['uTime'].value = time % 64;
    u['uSaturation'].value = mn.saturation * (1 - 0.65 * gutter);
    u['uVignette'].value = Math.min(1, mn.vignette + 0.25 * gutter + 0.15 * bossW);
    u['uGrain'].value = mn.grain;
    (u['uShadowTint'].value as THREE.Color).copy(mc.shadowTint);
    (u['uHighTint'].value as THREE.Color).copy(mc.highTint);
    u['uFocusBand'].value = this.shotCur.band;
    u['uBlur'].value = 6.5 * (bufH / 1080);
    this.v1.set(this.shotCur.tx, this.shotCur.ty, this.shotCur.tz).project(this.camera);
    u['uFocusY'].value = clamp(this.v1.y * 0.5 + 0.5, 0.1, 0.9);
    this.post.bloom.strength = mn.bloom * 0.62 + this.flare * 0.3;

    this.post.render(raw);
  }

  /** Screen position (CSS px relative to the canvas top-left) of a unit anchor, or null. */
  screenPos(uid: number, anchor: 'head' | 'chest' | 'feet'): { x: number; y: number } | null {
    if (this.disposed) return null;
    const p = this.byUid.get(uid);
    if (!p) return null;
    p.anchor(this.v2, anchor).project(this.camera);
    return {
      x: (this.v2.x * 0.5 + 0.5) * this.cssW,
      y: (1 - (this.v2.y * 0.5 + 0.5)) * this.cssH,
    };
  }

  /** Brief whole-screen punctuation the UI can trigger. */
  cue(kind: 'victory' | 'defeat' | 'boss' | 'coin'): void {
    if (this.disposed) return;
    switch (kind) {
      case 'victory': {
        this.defeatT = -1;
        this.flare = 1;
        const f = this.env.flamePos;
        const n = Math.round(70 * this.q());
        for (let i = 0; i < n; i++) {
          const a = Math.random() * Math.PI * 2;
          const sp = 0.4 + Math.random() * 1.6;
          this.sparks.spawn(
            f.x + (Math.random() - 0.5) * 0.15, f.y + Math.random() * 0.2, f.z + (Math.random() - 0.5) * 0.15,
            Math.cos(a) * sp, 1.2 + Math.random() * 2.6, Math.sin(a) * sp,
            1.2 + Math.random() * 1.4, 0.07 + Math.random() * 0.05, 0.015,
            this.cFlame.r * 3, this.cFlame.g * 2.6, this.cFlame.b * 2.2, 1, 0.9, 0.9,
          );
        }
        break;
      }
      case 'defeat':
        this.defeatT = 0;
        this.flare = 0;
        break;
      case 'boss':
        this.bossT = 0;
        break;
      case 'coin': {
        const hero = this.heroPiece();
        if (!hero) break;
        hero.anchor(this.v2, 'chest');
        const n = Math.round(14 * this.q()) + 4;
        for (let i = 0; i < n; i++) {
          const a = Math.random() * Math.PI * 2;
          const rr = hero.radius * (0.4 + Math.random() * 0.7);
          this.sparks.spawn(
            this.v2.x + Math.cos(a) * rr, this.v2.y + (Math.random() - 0.5) * hero.height * 0.5, this.v2.z + Math.sin(a) * rr,
            Math.cos(a) * 0.3, 0.7 + Math.random() * 0.9, Math.sin(a) * 0.3,
            0.5 + Math.random() * 0.4, 0.08, 0.015,
            this.cBrass.r * 3, this.cBrass.g * 3, this.cBrass.b * 3, 1, -0.2, 1.2,
          );
        }
        break;
      }
      default:
        break;
    }
  }

  /** Free ALL GPU resources. Safe to call twice. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.canvas.removeEventListener('webglcontextlost', this.onContextLost, false);
    this.canvas.removeEventListener('webglcontextrestored', this.onContextRestored, false);
    this.disposePieces();
    this.removeShowcase();
    this.env.dispose();
    this.sparks.dispose();
    this.dust.dispose();
    this.atmo.dispose();
    this.mist.dispose();
    this.decals.dispose();
    this.shellGeo.dispose();
    for (const l of this.lanterns) l.dispose();
    this.lanterns.length = 0;
    this.post.dispose();
    this.scene.clear();
    this.scene.fog = null;
    this.scene.background = null;
    disposeMaterials();
    this.renderer.renderLists.dispose();
    this.renderer.dispose();
  }

  // =============================================================================================
  // Setup
  // =============================================================================================

  private q(): number {
    return this.quality === 'high' ? 1 : 0.5;
  }

  private applyQuality(): void {
    const high = this.quality === 'high';
    this.sparks.setLimit(high ? POOL_ADD_HIGH : POOL_ADD_LOW);
    this.dust.setLimit(high ? POOL_NORM_HIGH : POOL_NORM_LOW);
    this.atmo.setFraction(high ? 1 : 0.5);
    this.env.setShadowMapSize(high ? 2048 : 1024);
    this.post.setTiltShift(high);
  }

  private applySize(): void {
    const high = this.quality === 'high';
    this.pixelRatio = Math.max(0.5, Math.min(this.rawDpr, high ? 2 : 1.25));
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(this.cssW, this.cssH, false);
    // MSAA only where it is cheap: high quality on a low-DPR display.
    const samples = high && this.pixelRatio < 1.5 ? 4 : 0;
    this.post.setSize(this.cssW, this.cssH, this.pixelRatio, samples, !high);
  }

  private makePiece(uid: number, side: Side, index: number, boss: boolean, visual: VisualKey): Piece | null {
    try {
      return new Piece(uid, side, index, boss, visual, this.shellGeo);
    } catch (err) {
      console.error(`Emberwick arena: could not build figurine "${visual}"`, err);
      return null;
    }
  }

  private spawnShowcase(): void {
    if (this.showcaseVisual === null || this.showcase) return;
    const p = this.makePiece(-1, 0, 0, false, this.showcaseVisual);
    if (!p) return;
    p.place(0, 0, SHOWCASE_FACING, 0.05);
    this.scene.add(p.holder);
    this.showcase = p;
  }

  private removeShowcase(): void {
    if (!this.showcase) return;
    this.showcase.dispose();
    this.showcase = null;
  }

  private disposePieces(): void {
    for (const p of this.pieces) p.dispose();
    this.pieces.length = 0;
    this.byUid.clear();
  }

  private resetBattleFeel(): void {
    this.hitStop = 0;
    this.lastHitStopAt = -10;
    this.peakDamage = 1;
    this.fatigueLevel = 0;
    this.ashAcc = 0;
    this.defeatT = -1;
    this.bossT = -1;
    this.pulseT.fill(0);
    this.pulseD.fill(0);
  }

  private heroPiece(): Piece | null {
    for (const p of this.pieces) if (p.side === 0 && !p.gone) return p;
    return this.showcase;
  }

  // =============================================================================================
  // Camera
  // =============================================================================================

  private computeGoal(time: number): void {
    const g = this.shotGoal;
    const aspect = this.cssW / Math.max(1, this.cssH);
    const land = clamp01((aspect - 0.8) / 0.6); // 0 = portrait phone, 1 = landscape
    const fov = clamp(30 + (1.25 - aspect) * 24, 30, 50);
    const tanH = Math.tan((fov * Math.PI) / 360);
    const showH = this.showcase ? this.showcase.height : 1.6;
    g.fov = fov;
    g.sx = 0;
    g.sy = 0;
    switch (this.view) {
      case 'menu': {
        g.tx = -0.5;
        g.ty = 0.75;
        g.tz = -0.3;
        g.az = this.menuAz;
        g.el = 0.42;
        g.dist = Math.max(4.9 / (tanH * aspect), 3.0 / tanH);
        g.band = 0.16;
        break;
      }
      case 'select': {
        g.tx = 0;
        g.ty = showH * 0.55;
        g.tz = 0;
        g.az = 0.12 + fbm1(time * 0.07) * 0.04;
        g.el = 0.13;
        g.dist = Math.max((showH * 0.5 + 0.62) / tanH, 1.5 / (tanH * aspect));
        g.sy = 0.04;
        g.band = 0.3;
        break;
      }
      case 'shop': {
        g.tx = 0;
        g.ty = showH * 0.5;
        g.tz = 0;
        g.az = 0.1 + fbm1(time * 0.06 + 7) * 0.03;
        g.el = 0.27;
        g.dist = Math.max((showH * 0.5 + 0.62) / tanH, 1.5 / (tanH * aspect)) * 1.75;
        // UI covers the right ~55% and the bottom: shift the lens so the hero sits left and high.
        g.sx = -0.56 * land;
        g.sy = lerp(0.42, 0.16, land);
        g.band = 0.24;
        break;
      }
      case 'battle':
      default: {
        const cx = (this.bbMinX + this.bbMaxX) * 0.5;
        const hw = (this.bbMaxX - this.bbMinX) * 0.5 + 0.8;
        const hh = Math.max(1.7, this.bbH * 0.6 + 0.65);
        g.tx = cx;
        g.ty = Math.max(0.9, this.bbH * 0.42);
        g.tz = 0.1;
        // subtle handheld drift
        g.az = fbm1(time * 0.11) * 0.035;
        g.el = lerp(0.36, 0.2, land) + fbm1(time * 0.09 + 20) * 0.012;
        g.dist = Math.max(hw / (tanH * aspect), hh / tanH) * 1.04;
        g.sy = 0.03;
        g.band = 0.18;
        break;
      }
    }
  }

  private updateCamera(raw: number, time: number, bossW: number): void {
    // battle framing follows the pieces actually on the board
    let minX = -2.7;
    let maxX = 2.7;
    let maxH = 1.8;
    if (this.pieces.length > 0) {
      minX = 1e9;
      maxX = -1e9;
      maxH = 0;
      for (let i = 0; i < this.pieces.length; i++) {
        const p = this.pieces[i];
        minX = Math.min(minX, p.home.x - p.radius);
        maxX = Math.max(maxX, p.home.x + p.radius);
        maxH = Math.max(maxH, p.height);
      }
    }
    this.bbMinX = damp(this.bbMinX, minX, 4, raw);
    this.bbMaxX = damp(this.bbMaxX, maxX, 4, raw);
    this.bbH = damp(this.bbH, maxH, 4, raw);

    if (this.view === 'menu') this.menuAz += raw * 0.05;
    this.computeGoal(time);
    const cur = this.shotCur;
    if (this.viewT < 1) {
      this.viewT = Math.min(1, this.viewT + raw / 1.0);
      lerpShot(cur, this.shotFrom, this.shotGoal, easeInOutCubic(this.viewT));
    } else {
      copyShot(cur, this.shotGoal);
    }

    let tx = cur.tx;
    let ty = cur.ty;
    let tz = cur.tz;
    let az = cur.az;
    let el = cur.el;
    let dist = cur.dist;

    // boss intro: slow push-in on side 1
    if (bossW > 0) {
      let boss: Piece | null = null;
      for (let i = 0; i < this.pieces.length; i++) {
        const p = this.pieces[i];
        if (p.side !== 1) continue;
        if (!boss || (p.boss && !boss.boss) || (p.boss === boss.boss && p.index < boss.index)) boss = p;
      }
      if (boss) {
        const w = bossW * 0.72;
        tx = lerp(tx, boss.home.x - 0.2, w);
        ty = lerp(ty, boss.height * 0.55, w);
        tz = lerp(tz, boss.home.z, w);
        az = lerp(az, -0.22, w);
        el = lerp(el, 0.12, w);
        dist = lerp(dist, Math.max(dist * 0.55, boss.height * 2.4), w);
      }
    }

    // kick spring (crits, heavy landings)
    const h = Math.min(raw, 0.033);
    this.kickVX += (-320 * this.kickX - 22 * this.kickVX) * h;
    this.kickVY += (-320 * this.kickY - 22 * this.kickVY) * h;
    this.kickX += this.kickVX * h;
    this.kickY += this.kickVY * h;

    const drift = this.view === 'battle' ? 1 : 0.5;
    const ce = Math.cos(el);
    const cam = this.camera;
    cam.position.set(
      tx + Math.sin(az) * ce * dist + fbm1(time * 0.23 + 3) * 0.05 * drift,
      ty + Math.sin(el) * dist + fbm1(time * 0.19 + 11) * 0.035 * drift,
      tz + Math.cos(az) * ce * dist,
    );
    this.v1.set(tx + this.kickX, ty + this.kickY, tz);
    cam.lookAt(this.v1);

    const aspect = this.cssW / Math.max(1, this.cssH);
    cam.fov = cur.fov;
    cam.aspect = aspect;
    cam.updateProjectionMatrix();
    if (cur.sx !== 0 || cur.sy !== 0) {
      // lens shift: slide the image without changing perspective (ndc' = ndc + shift)
      const pe = cam.projectionMatrix.elements;
      pe[8] -= cur.sx;
      pe[9] -= cur.sy;
      cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    }
    cam.updateMatrixWorld(true);
  }

  private kick(x: number, y: number): void {
    this.kickVX += x;
    this.kickVY += y;
  }

  // =============================================================================================
  // Events
  // =============================================================================================

  private onUse(uid: number, targetUid: number | null, attack: boolean): void {
    const p = this.byUid.get(uid);
    if (!p || !p.alive) return;
    if (attack) {
      const t = targetUid !== null ? this.byUid.get(targetUid) : undefined;
      if (t && t !== p) {
        p.lastTargetUid = t.uid;
        const gap = Math.hypot(t.home.x - p.home.x, t.home.z - p.home.z) - p.radius - t.radius;
        p.lunge(t.home.x, t.home.z, clamp(gap * 0.6, 0.25, 1.4));
      } else {
        p.lunge(p.home.x + Math.cos(p.facing), p.home.z - Math.sin(p.facing), 0.5);
      }
    } else {
      p.cast();
      this.pulse(p.home.x, p.home.z, p.radius * 2.3 + 0.3, 0.45, p.accent.r * 1.4, p.accent.g * 1.4, p.accent.b * 1.4);
    }
  }

  private onDamage(uid: number, fromUid: number | null, amount: number, absorbed: number, kind: DamageKind, crit: boolean): void {
    const p = this.byUid.get(uid);
    if (!p || p.gone) return;
    const from = fromUid !== null ? this.byUid.get(fromUid) : undefined;
    if (from && from !== p) from.lastTargetUid = p.uid;

    const total = Math.max(0, amount) + Math.max(0, absorbed);
    this.peakDamage = Math.max(this.peakDamage * 0.995, total, 1);
    const rel = clamp01(total / this.peakDamage);
    const q = this.q();

    // direction the blow travels (attacker -> victim); default: straight into the piece's face
    let dx = -Math.cos(p.facing);
    let dz = Math.sin(p.facing);
    if (from && from !== p) {
      const ddx = p.home.x - from.home.x;
      const ddz = p.home.z - from.home.z;
      const d = Math.hypot(ddx, ddz);
      if (d > 0.001) {
        dx = ddx / d;
        dz = ddz / d;
      }
    }
    p.anchor(this.v2, 'chest');
    const hx = this.v2.x - dx * p.radius * 0.6;
    const hy = this.v2.y + (Math.random() - 0.5) * p.height * 0.25;
    const hz = this.v2.z - dz * p.radius * 0.6;
    const sizeK = 0.7 + p.height * 0.2;

    if (absorbed > 0) p.barrierFlash();

    if (kind === 'attack' || kind === 'proc' || kind === 'pure') {
      const blocked = amount <= 0 && absorbed > 0;
      const strength = (0.3 + 0.7 * rel) * (crit ? 1.45 : 1) * (p.boss ? 0.55 : 1) * (blocked ? 0.4 : 1);
      p.hit(dx, dz, strength);
      if (!blocked && (crit || this.time - p.lastFlashAt > 0.14)) {
        p.lastFlashAt = this.time;
        if (crit) p.flash(1, 2.4, 2.0, 1.3);
        else p.flash(0.55 + 0.45 * rel, 1.7, 1.55, 1.3);
      }
      // bone-white chips thrown back toward the attacker and up
      const n = Math.round((4 + 9 * rel) * (crit ? 1.8 : 1) * q);
      const c = blocked ? this.statusColors[S.barrier] : this.cBone;
      for (let i = 0; i < n; i++) {
        const sp = (1.2 + Math.random() * 2.6) * (crit ? 1.35 : 1);
        this.sparks.spawn(
          hx, hy, hz,
          -dx * sp * 0.6 + (Math.random() - 0.5) * 2.2, 0.6 + Math.random() * 2.4, -dz * sp * 0.6 + (Math.random() - 0.5) * 2.2,
          0.35 + Math.random() * 0.35, (0.05 + Math.random() * 0.05) * sizeK, 0.012,
          c.r * 2.3, c.g * 2.3, c.b * 2.3, 1, 7.5, 0.6,
        );
      }
      // a few painted chips in the victim's accent colour
      const m = Math.round((2 + 4 * rel) * q);
      for (let i = 0; i < m; i++) {
        this.dust.spawn(
          hx, hy, hz,
          -dx * (0.5 + Math.random()) + (Math.random() - 0.5) * 1.8, 0.8 + Math.random() * 1.8, -dz * (0.5 + Math.random()) + (Math.random() - 0.5) * 1.8,
          0.6 + Math.random() * 0.4, 0.06 * sizeK, 0.035,
          p.accent.r * 0.8, p.accent.g * 0.8, p.accent.b * 0.8, 0.95, 8, 0.3,
        );
      }
      if (crit) {
        // impact star + hit-stop + camera kick
        this.sparks.spawn(hx, hy, hz, 0, 0, 0, 0.14, 1.5 * sizeK, 0.5, 2.2, 1.9, 1.3, 0.85, 0, 0);
        this.pulse(p.home.x, p.home.z, p.radius * 2 + 0.6, 0.3, 1.5, 1.3, 1.0);
        if (this.time - this.lastHitStopAt > 0.4) {
          this.lastHitStopAt = this.time;
          this.hitStop = 0.05;
        }
        this.kick(dx * 1.6, 1.0 + rel);
      }
      return;
    }

    switch (kind) {
      case 'poison': {
        p.shudder(0.25 + 0.3 * rel);
        const c = this.statusColors[S.poison];
        const n = Math.round((3 + 4 * rel) * q) + 1;
        for (let i = 0; i < n; i++) {
          this.sparks.spawn(
            this.v2.x + (Math.random() - 0.5) * p.radius, hy, this.v2.z + (Math.random() - 0.5) * p.radius,
            (Math.random() - 0.5) * 0.8, 0.4 + Math.random() * 0.8, (Math.random() - 0.5) * 0.8,
            0.6 + Math.random() * 0.3, 0.09 * sizeK, 0.03,
            c.r * 1.2, c.g * 1.2, c.b * 1.2, 0.85, 4.5, 0.4,
          );
        }
        break;
      }
      case 'burn': {
        p.shudder(0.25 + 0.3 * rel);
        const n = Math.round((4 + 5 * rel) * q) + 1;
        for (let i = 0; i < n; i++) {
          const a = Math.random() * Math.PI * 2;
          this.sparks.spawn(
            this.v2.x + Math.cos(a) * p.radius * 0.6, hy - p.height * 0.2 + Math.random() * 0.3, this.v2.z + Math.sin(a) * p.radius * 0.6,
            Math.cos(a) * 0.3, 1.0 + Math.random() * 1.2, Math.sin(a) * 0.3,
            0.4 + Math.random() * 0.25, 0.2 * sizeK, 0.03,
            this.cEmber.r * 2.2, this.cEmber.g * 2.2, this.cEmber.b * 2.2, 0.8, -0.6, 1.2,
          );
        }
        break;
      }
      case 'bleed': {
        p.shudder(0.3 + 0.3 * rel);
        const n = Math.round((4 + 5 * rel) * q) + 1;
        for (let i = 0; i < n; i++) {
          this.dust.spawn(
            hx, hy, hz,
            (Math.random() - 0.5) * 2.2, 0.4 + Math.random() * 1.6, (Math.random() - 0.5) * 2.2,
            0.7 + Math.random() * 0.4, 0.07 * sizeK, 0.04,
            this.cBlood.r, this.cBlood.g, this.cBlood.b, 0.95, 8.5, 0.2,
          );
        }
        break;
      }
      case 'thorns': {
        p.hit(dx, dz, 0.25 + 0.25 * rel);
        const n = Math.round((5 + 5 * rel) * q);
        for (let i = 0; i < n; i++) {
          const a = Math.random() * Math.PI * 2;
          const sp = 2 + Math.random() * 2.5;
          this.sparks.spawn(
            hx, hy, hz,
            Math.cos(a) * sp, 0.4 + Math.random() * 1.4, Math.sin(a) * sp,
            0.22 + Math.random() * 0.15, 0.06 * sizeK, 0.01,
            this.cLichen.r * 1.8, this.cLichen.g * 1.8, this.cLichen.b * 1.8, 1, 5, 2.5,
          );
        }
        break;
      }
      case 'fatigue': {
        p.shudder(0.2);
        const n = Math.round(5 * q) + 1;
        for (let i = 0; i < n; i++) {
          this.dust.spawn(
            this.v2.x + (Math.random() - 0.5) * p.radius * 1.4, p.height * (0.5 + Math.random() * 0.5), this.v2.z + (Math.random() - 0.5) * p.radius * 1.4,
            (Math.random() - 0.5) * 0.5, -0.2 - Math.random() * 0.4, (Math.random() - 0.5) * 0.5,
            1.0 + Math.random() * 0.5, 0.12, 0.22,
            this.cAsh.r, this.cAsh.g, this.cAsh.b, 0.4, 0, 0.8,
          );
        }
        break;
      }
      default: {
        // any other status dealing damage: a small puff in its colour
        const idx = (S as Record<string, number | undefined>)[kind];
        const c = idx !== undefined ? this.statusColors[idx] : this.cBone;
        p.shudder(0.2);
        const n = Math.round(4 * q) + 1;
        for (let i = 0; i < n; i++) {
          this.sparks.spawn(
            hx, hy, hz,
            (Math.random() - 0.5) * 1.2, 0.3 + Math.random(), (Math.random() - 0.5) * 1.2,
            0.45, 0.09, 0.02, c.r * 1.4, c.g * 1.4, c.b * 1.4, 0.8, 1, 1,
          );
        }
        break;
      }
    }
  }

  private onMiss(uid: number, fromUid: number): void {
    const p = this.byUid.get(uid);
    if (!p || !p.alive) return;
    p.dodge();
    const from = this.byUid.get(fromUid);
    let dx = -Math.cos(p.facing);
    let dz = Math.sin(p.facing);
    if (from && from !== p) {
      const ddx = p.home.x - from.home.x;
      const ddz = p.home.z - from.home.z;
      const d = Math.hypot(ddx, ddz);
      if (d > 0.001) {
        dx = ddx / d;
        dz = ddz / d;
      }
    }
    // a pale "whiff" streak through where the piece was
    const y = p.height * 0.6;
    const n = Math.round(9 * this.q()) + 2;
    for (let i = 0; i < n; i++) {
      const t = i / n - 0.5;
      this.sparks.spawn(
        p.home.x + dx * t * 1.3, y + t * 0.25, p.home.z + dz * t * 1.3,
        dx * 3.2, 0.1, dz * 3.2,
        0.16 + (i / n) * 0.08, 0.1, 0.02,
        0.75, 0.8, 0.95, 0.55, 0, 3,
      );
    }
  }

  private onHeal(uid: number, amount: number, lifesteal: boolean): void {
    const p = this.byUid.get(uid);
    if (!p || !p.alive || amount <= 0) return;
    const q = this.q();
    const rel = clamp01(amount / this.peakDamage);
    const c = this.statusColors[S.regen];
    const n = Math.round((2 + 5 * rel) * q) + 1;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const rr = p.radius * (0.5 + Math.random() * 0.5);
      this.sparks.spawn(
        p.home.x + Math.cos(a) * rr, 0.15 + Math.random() * p.height * 0.5, p.home.z + Math.sin(a) * rr,
        0, 0.6 + Math.random() * 0.6, 0,
        0.8 + Math.random() * 0.4, 0.07, 0.015,
        c.r * 1.4 + 0.2, c.g * 1.4 + 0.2, c.b * 1.4 + 0.2, 0.75, -0.15, 0.6,
      );
    }
    if (lifesteal) {
      const t = this.byUid.get(p.lastTargetUid);
      if (t && t !== p) {
        // a red thread drawn from the victim to the healer
        t.anchor(this.v1, 'chest');
        p.anchor(this.v2, 'chest');
        const m = Math.round(10 * q) + 3;
        const life = 0.34;
        for (let i = 0; i < m; i++) {
          const f = i / m;
          const sx = lerp(this.v1.x, this.v2.x, f * 0.55);
          const sy = lerp(this.v1.y, this.v2.y, f * 0.55) + Math.sin(f * Math.PI) * 0.18;
          const sz = lerp(this.v1.z, this.v2.z, f * 0.55);
          this.sparks.spawn(
            sx, sy, sz,
            (this.v2.x - sx) / life, (this.v2.y - sy) / life, (this.v2.z - sz) / life,
            life, 0.09, 0.03,
            1.9, 0.18, 0.22, 0.9, 0, 0,
          );
        }
      }
    }
  }

  private onStatus(uid: number, status: StatusId, delta: number, total: number): void {
    const p = this.byUid.get(uid);
    if (!p || !p.alive) return;
    const idx = S[status];
    const prev = p.status[idx];
    p.status[idx] = total > 0 ? total : 0;
    if (delta > 0 && prev <= 0 && total > 0) {
      // first application: a readable little puff at the head in the status colour
      const c = this.statusColors[idx];
      p.anchor(this.v2, 'head');
      const n = Math.round(7 * this.q()) + 1;
      for (let i = 0; i < n; i++) {
        const a = Math.random() * Math.PI * 2;
        this.sparks.spawn(
          this.v2.x, this.v2.y - 0.15, this.v2.z,
          Math.cos(a) * 0.9, 0.3 + Math.random() * 0.8, Math.sin(a) * 0.9,
          0.5, 0.1, 0.02, c.r * 1.5, c.g * 1.5, c.b * 1.5, 0.85, 0.6, 2,
        );
      }
    }
  }

  private onDeath(uid: number): void {
    const p = this.byUid.get(uid);
    if (!p || !p.alive) return;
    p.die();
    const q = this.q();
    const n = Math.round((p.boss ? 26 : 10) * q);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      this.dust.spawn(
        p.home.x + Math.cos(a) * p.radius, 0.08, p.home.z + Math.sin(a) * p.radius,
        Math.cos(a) * (0.8 + Math.random()), 0.15 + Math.random() * 0.3, Math.sin(a) * (0.8 + Math.random()),
        0.7 + Math.random() * 0.5, 0.2, 0.5,
        this.cDustPuff.r, this.cDustPuff.g, this.cDustPuff.b, 0.3, 0, 2.5,
      );
    }
    if (p.boss) {
      this.flare = Math.max(this.flare, 1.1);
      this.kick((Math.random() - 0.5) * 2, 2.4);
      this.pulse(p.home.x, p.home.z, p.radius * 3 + 1.2, 0.9, 2.2, 1.1, 0.4);
      const m = Math.round(50 * q);
      for (let i = 0; i < m; i++) {
        const a = Math.random() * Math.PI * 2;
        const sp = 0.6 + Math.random() * 2.4;
        this.sparks.spawn(
          p.home.x, p.height * (0.2 + Math.random() * 0.6), p.home.z,
          Math.cos(a) * sp, 1 + Math.random() * 3, Math.sin(a) * sp,
          1 + Math.random() * 1.2, 0.09, 0.015,
          this.cEmber.r * 3, this.cEmber.g * 3, this.cEmber.b * 3, 1, 1.4, 0.8,
        );
      }
    }
  }

  private onSaved(uid: number): void {
    const p = this.byUid.get(uid);
    if (!p) return;
    p.flash(1, 2.6, 2.3, 1.6);
    this.pulse(p.home.x, p.home.z, p.radius * 3 + 1, 0.7, 2.4, 2.0, 1.2);
    this.flare = Math.max(this.flare, 0.35);
    p.anchor(this.v2, 'chest');
    const n = Math.round(26 * this.q());
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const up = (Math.random() - 0.3) * 2.4;
      const sp = 1.5 + Math.random() * 2;
      this.sparks.spawn(
        this.v2.x, this.v2.y, this.v2.z,
        Math.cos(a) * sp, up, Math.sin(a) * sp,
        0.5 + Math.random() * 0.4, 0.1, 0.015,
        2.6, 2.2, 1.4, 1, 1.5, 2.2,
      );
    }
  }

  // =============================================================================================
  // VFX helpers
  // =============================================================================================

  private pulse(x: number, z: number, radius: number, dur: number, r: number, g: number, b: number): void {
    const i = this.pulseHead;
    this.pulseHead = (this.pulseHead + 1) % MAX_PULSES;
    this.pulseX[i] = x;
    this.pulseZ[i] = z;
    this.pulseR[i] = radius;
    this.pulseT[i] = 0;
    this.pulseD[i] = dur;
    this.pulseC[i * 3] = r;
    this.pulseC[i * 3 + 1] = g;
    this.pulseC[i * 3 + 2] = b;
  }

  private landingPuff(p: Piece): void {
    const n = Math.round((p.boss ? 22 : 11) * this.q()) + 2;
    const x = p.holder.position.x;
    const z = p.holder.position.z;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + Math.random() * 0.5;
      const sp = 0.9 + Math.random() * 0.9 + p.radius * 0.6;
      this.dust.spawn(
        x + Math.cos(a) * p.radius * 0.9, 0.06, z + Math.sin(a) * p.radius * 0.9,
        Math.cos(a) * sp, 0.1 + Math.random() * 0.25, Math.sin(a) * sp,
        0.55 + Math.random() * 0.35, 0.16, 0.42,
        this.cDustPuff.r, this.cDustPuff.g, this.cDustPuff.b, 0.28, 0, 3.2,
      );
    }
    if (p.boss) this.kick(0, 2.2);
  }

  private emitDissolve(p: Piece, raw: number): void {
    const rate = (p.boss ? 110 : 60) * this.q() * (1 - p.dissolveP * 0.5);
    let n = Math.floor(rate * raw + Math.random());
    if (n > 8) n = 8;
    const fx = Math.cos(p.facing);
    const fz = -Math.sin(p.facing);
    const x0 = p.holder.position.x;
    const z0 = p.holder.position.z;
    for (let i = 0; i < n; i++) {
      // the piece lies on its back: sample along the fallen body
      const along = Math.random() * p.height;
      const side = (Math.random() - 0.5) * p.radius * 1.4;
      const hot = Math.random() > 0.35;
      const k = hot ? 2.8 : 1.2;
      this.sparks.spawn(
        x0 - fx * (along + p.radius * 0.5) - fz * side, p.radius * (0.3 + Math.random() * 0.9), z0 - fz * (along + p.radius * 0.5) + fx * side,
        (Math.random() - 0.5) * 0.5, 0.5 + Math.random() * 1.1, (Math.random() - 0.5) * 0.5,
        0.7 + Math.random() * 0.7, 0.05 + Math.random() * 0.05, 0.012,
        this.cEmber.r * k, this.cEmber.g * k, this.cEmber.b * k, 1, -0.5, 0.7,
      );
    }
  }

  /** How many particles to emit this frame for a status at `rate` per second. */
  private take(p: Piece, idx: number, rate: number, raw: number): number {
    let acc = p.emitAcc[idx] + rate * raw * this.q();
    let n = 0;
    while (acc >= 1 && n < 4) {
      acc -= 1;
      n++;
    }
    if (acc > 2) acc = 2;
    p.emitAcc[idx] = acc;
    return n;
  }

  private emitAuras(p: Piece, raw: number, time: number): void {
    const st = p.status;
    const x = p.holder.position.x;
    const z = p.holder.position.z;
    const r = p.radius;
    const h = p.height;
    const fx = Math.cos(p.facing);
    const fz = -Math.sin(p.facing);
    const sc = this.statusColors;

    if (st[S.poison] > 0) {
      const c = sc[S.poison];
      for (let n = this.take(p, S.poison, 5, raw); n > 0; n--) {
        const a = Math.random() * Math.PI * 2;
        this.sparks.spawn(
          x + Math.cos(a) * r * 0.75, h * (0.15 + Math.random() * 0.5), z + Math.sin(a) * r * 0.75,
          0, 0.22 + Math.random() * 0.2, 0,
          1.0 + Math.random() * 0.4, 0.06, 0.13,
          c.r, c.g, c.b, 0.5, -0.12, 0.5,
        );
      }
    }
    if (st[S.burn] > 0) {
      for (let n = this.take(p, S.burn, 14, raw); n > 0; n--) {
        const a = Math.random() * Math.PI * 2;
        this.sparks.spawn(
          x + Math.cos(a) * r * 0.85, 0.05, z + Math.sin(a) * r * 0.85,
          Math.cos(a) * -0.15, 0.8 + Math.random() * 0.7, Math.sin(a) * -0.15,
          0.35 + Math.random() * 0.2, 0.2, 0.035,
          this.cEmber.r * 1.9, this.cEmber.g * 1.9, this.cEmber.b * 1.9, 0.75, -0.5, 1.0,
        );
      }
    }
    if (st[S.bleed] > 0) {
      for (let n = this.take(p, S.bleed, 1.6, raw); n > 0; n--) {
        const a = Math.random() * Math.PI * 2;
        this.dust.spawn(
          x + Math.cos(a) * r * 0.6, h * (0.35 + Math.random() * 0.3), z + Math.sin(a) * r * 0.6,
          0, 0, 0,
          0.8, 0.06, 0.045,
          this.cBlood.r, this.cBlood.g, this.cBlood.b, 0.95, 6, 0,
        );
      }
    }
    if (st[S.blind] > 0) {
      for (let n = this.take(p, S.blind, 9, raw); n > 0; n--) {
        const a = time * 2 + Math.random() * Math.PI * 2;
        const rr = r * 0.7 + 0.05;
        this.dust.spawn(
          x + Math.cos(a) * rr, h * (0.84 + Math.random() * 0.08), z + Math.sin(a) * rr,
          -Math.sin(a) * 0.35, 0.03, Math.cos(a) * 0.35,
          0.8 + Math.random() * 0.3, 0.2, 0.34,
          this.cSmoke.r, this.cSmoke.g, this.cSmoke.b, 0.5, 0, 1,
        );
      }
    }
    if (st[S.slow] > 0) {
      for (let n = this.take(p, S.slow, 3, raw); n > 0; n--) {
        const a = Math.random() * Math.PI * 2;
        const rr = r * (0.7 + Math.random() * 0.5);
        this.sparks.spawn(
          x + Math.cos(a) * rr, 0.04 + Math.random() * 0.2, z + Math.sin(a) * rr,
          0, 0.02, 0,
          0.7 + Math.random() * 0.3, 0.055, 0.015,
          this.cFrost.r * 1.6, this.cFrost.g * 1.6, this.cFrost.b * 1.6, 0.85, 0, 0,
        );
      }
    }
    if (st[S.weak] > 0) {
      for (let n = this.take(p, S.weak, 3, raw); n > 0; n--) {
        const a = Math.random() * Math.PI * 2;
        this.dust.spawn(
          x + Math.cos(a) * r * 0.6, h * (0.7 + Math.random() * 0.2), z + Math.sin(a) * r * 0.6,
          0, -0.22, 0,
          1.2, 0.07, 0.04,
          this.cAsh.r, this.cAsh.g, this.cAsh.b, 0.5, 0.25, 0.4,
        );
      }
    }
    if (st[S.stun] > 0) {
      const c = sc[S.stun];
      for (let n = this.take(p, S.stun, 16, raw); n > 0; n--) {
        const a = time * 7 + (n % 2) * Math.PI + p.seed;
        const rr = r * 0.55 + 0.08;
        this.sparks.spawn(
          x + Math.cos(a) * rr, h + 0.2 + Math.sin(a * 0.5) * 0.03, z + Math.sin(a) * rr,
          0, 0, 0,
          0.22, 0.1, 0.02,
          c.r * 2.2, c.g * 2.2, c.b * 2.2, 1, 0, 0,
        );
      }
    }
    if (st[S.regen] > 0) {
      const c = sc[S.regen];
      for (let n = this.take(p, S.regen, 4, raw); n > 0; n--) {
        const a = Math.random() * Math.PI * 2;
        this.sparks.spawn(
          x + Math.cos(a) * r * 0.8, 0.1 + Math.random() * h * 0.3, z + Math.sin(a) * r * 0.8,
          0, 0.55 + Math.random() * 0.3, 0,
          0.9, 0.06, 0.015,
          c.r * 1.3, c.g * 1.3, c.b * 1.3, 0.7, -0.2, 0.4,
        );
      }
    }
    if (st[S.evade] > 0) {
      const c = sc[S.evade];
      for (let n = this.take(p, S.evade, 5, raw); n > 0; n--) {
        const sd = Math.random() > 0.5 ? 1 : -1;
        this.sparks.spawn(
          x - fz * sd * r * 1.05, Math.random() * h * 0.9, z + fx * sd * r * 1.05,
          -fz * sd * 0.5, 0.12, fx * sd * 0.5,
          0.34, 0.14, 0.32,
          c.r * 0.7, c.g * 0.7, c.b * 0.7, 0.28, 0, 2,
        );
      }
    }
    if (st[S.haste] > 0) {
      const c = sc[S.haste];
      for (let n = this.take(p, S.haste, 7, raw); n > 0; n--) {
        const sd = (Math.random() - 0.5) * 2;
        this.sparks.spawn(
          x - fz * sd * r * 0.8 + fx * r * 0.3, 0.1 + Math.random() * h * 0.85, z + fx * sd * r * 0.8 + fz * r * 0.3,
          -fx * 3.0, 0, -fz * 3.0,
          0.2, 0.07, 0.015,
          c.r * 1.9, c.g * 1.9, c.b * 1.9, 0.9, 0, 1,
        );
      }
    }
  }

  private updateDecals(raw: number, time: number, fogDensity: number): void {
    const d = this.decals;
    const sc = this.statusColors;
    d.begin(time, fogDensity);
    for (let i = 0; i < this.pieces.length; i++) {
      const p = this.pieces[i];
      if (!p.alive || !p.entered) continue;
      const st = p.status;
      const x = p.holder.position.x;
      const z = p.holder.position.z;
      const r = p.radius;
      if (st[S.might] > 0) {
        const k = 0.35 + 0.25 * clamp01(st[S.might] / 10);
        d.push(x, z, r * 2.3 + 0.3, this.cEmber.r * 1.5, this.cEmber.g * 0.9, this.cEmber.b * 0.8, k, DECAL_GLOW, 0, p.seed);
      }
      if (st[S.slow] > 0) {
        const c = sc[S.slow];
        d.push(x, z, r * 1.75 + 0.15, c.r * 1.2, c.g * 1.2, c.b * 1.3, 0.6, DECAL_FROST, 0, p.seed);
      }
      if (st[S.exposed] > 0) {
        const c = sc[S.exposed];
        d.push(x, z, r * 1.9 + 0.2, c.r * 1.5, c.g * 1.5, c.b * 1.5, 0.75, DECAL_CRACKED, 0, p.seed);
      }
      if (st[S.thorns] > 0) {
        const c = sc[S.thorns];
        d.push(x, z, r * 1.7 + 0.2, c.r * 1.1, c.g * 1.1, c.b * 1.1, 0.6, DECAL_THORNS, 0, p.seed * 0.01);
      }
    }
    for (let i = 0; i < MAX_PULSES; i++) {
      const dur = this.pulseD[i];
      if (dur <= 0) continue;
      const t = this.pulseT[i] + raw;
      if (t >= dur) {
        this.pulseD[i] = 0;
        continue;
      }
      this.pulseT[i] = t;
      const pr = 1 - (1 - t / dur) * (1 - t / dur); // ease-out expansion
      d.push(this.pulseX[i], this.pulseZ[i], this.pulseR[i], this.pulseC[i * 3], this.pulseC[i * 3 + 1], this.pulseC[i * 3 + 2], 0.9, DECAL_PULSE, pr, 0);
    }
    d.end();
  }

  private considerLantern(p: Piece): void {
    if (!p.fig.lantern) return;
    p.holder.updateMatrixWorld(true);
    if (!p.lanternWorld(this.v1)) return;
    const dist = this.v1.distanceToSquared(this.camera.position);
    // insertion into the three nearest
    for (let s = 0; s < 3; s++) {
      if (this.lanternPick[s] === null || dist < this.lanternDist[s]) {
        for (let k = 2; k > s; k--) {
          this.lanternPick[k] = this.lanternPick[k - 1];
          this.lanternDist[k] = this.lanternDist[k - 1];
        }
        this.lanternPick[s] = p;
        this.lanternDist[s] = dist;
        return;
      }
    }
  }

  private updateLanterns(time: number): void {
    this.lanternPick[0] = null;
    this.lanternPick[1] = null;
    this.lanternPick[2] = null;
    for (let i = 0; i < this.pieces.length; i++) this.considerLantern(this.pieces[i]);
    if (this.showcase) this.considerLantern(this.showcase);
    for (let s = 0; s < this.lanterns.length; s++) {
      const light = this.lanterns[s];
      const p = this.lanternPick[s];
      const l = p ? p.fig.lantern : undefined;
      if (!p || !l || !p.lanternWorld(this.v1)) {
        light.intensity = 0;
        continue;
      }
      light.position.copy(this.v1);
      light.color.setHex(l.color);
      const flick = 1 + fbm1(time * 5.3 + p.seed * 3) * 0.12;
      // figurines give a relative brightness (~0.5..1.8); scale it to candela for the board
      light.intensity = clamp(l.intensity * 3.2, 0, 8) * p.accentDim * flick;
    }
  }
}
