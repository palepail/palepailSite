import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { VisualKey } from '../core/types';
import { PALETTE as P, facet, glow, paint } from './materials';

/**
 * Emberwick figurines: hand-carved, hand-painted wooden game pieces, built in code.
 *
 * Conventions (every figure):
 *  - root origin = centre of the base's underside, y = 0 is the table, Y up.
 *  - the figure FACES +X. Builders author with the audience on +Z. Heroes are built as authored;
 *    enemies and bosses are mirrored in Z (see Fig.mirror) because the renderer turns them to face -X.
 *  - builders author in "figure space" where y = 0 is the TOP of the base; `body` sits at y = baseH.
 *  - animated sub-groups (head, weapon, wings, flames ...) carry translation only: their
 *    origin is the natural pivot (neck, grip, wing root, flame base) and any pose is baked
 *    into the geometry, so the renderer can add rotations/scales from identity.
 */

export interface Figurine {
  /** Origin at the centre of the base's underside (y = 0 is the table). Faces +X. Y up. */
  root: THREE.Group;
  /** Everything above the base; the renderer tilts/hops this for attacks while the base can stay put. Child of root. */
  body: THREE.Group;
  /** Total height in world units incl. base. Heroes ≈ 1.5–1.8, small enemies 0.8–1.2, elites ≈ 1.9, bosses 2.6–3.4. */
  height: number;
  /** Base disc radius. */
  radius: number;
  /** Optional named pieces the renderer animates if present (all descendants of body). */
  parts: {
    head?: THREE.Object3D;
    weapon?: THREE.Object3D;
    /** The arm that holds the weapon, pivoted at the shoulder; the weapon is inside it. */
    arm?: THREE.Object3D;
    offhand?: THREE.Object3D;
    wings?: THREE.Object3D[];
    /** emissive bits to flicker-scale */
    flames?: THREE.Object3D[];
    /** bits that bob */
    floaty?: THREE.Object3D[];
  };
  /** Scales the weapon's swing (default 1). Less for a "weapon" that would swing through the figure's own base. */
  swing?: number;
  /** Signature colour (for hit sparks / UI tint). */
  accent: THREE.Color;
  /** If the figure carries a light source: position local to root + colour + intensity hint, so the renderer can add one shared light. */
  lantern?: { position: THREE.Vector3; color: number; intensity: number };
  /** Dispose geometries created for this instance (materials are shared/cached). */
  dispose(): void;
}

// ---------------------------------------------------------------------------------------
// small maths + geometry kit
// ---------------------------------------------------------------------------------------

type V3 = readonly [number, number, number];
type P2 = readonly [number, number];
type Geo = THREE.BufferGeometry;

const PI = Math.PI;
const Z0: V3 = [0, 0, 0];
const Y_AXIS = new THREE.Vector3(0, 1, 0);

const v3 = (a: V3): THREE.Vector3 => new THREE.Vector3(a[0], a[1], a[2]);
/** Point at radius r, azimuth a (0 = +X front, +PI/2 = +Z right side), height y. */
const polar = (r: number, a: number, y: number): V3 => [r * Math.cos(a), y, r * Math.sin(a)];
/** Darken (f < 1) or lighten (f > 1) a paint. */
const dk = (hex: number, f: number): number => {
  const c = new THREE.Color(hex).multiplyScalar(f);
  c.r = Math.min(1, c.r);
  c.g = Math.min(1, c.g);
  c.b = Math.min(1, c.b);
  return c.getHex();
};

function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Tiny seeded PRNG (mulberry32), one per figure, so every copy of a piece is carved the same. */
function mulberry(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Non-indexed, position-only copy ready for merging. */
function prep(geo: Geo): Geo {
  const g = geo.index ? geo.toNonIndexed() : geo;
  if (g !== geo) geo.dispose();
  for (const name of Object.keys(g.attributes)) {
    if (name !== 'position') g.deleteAttribute(name);
  }
  g.morphAttributes = {};
  g.clearGroups();
  return g;
}

function join(...geos: Geo[]): Geo {
  const list = geos.map(prep);
  const merged = mergeGeometries(list, false);
  if (!merged) throw new Error('emberwick: geometry merge failed');
  for (const g of list) g.dispose();
  return merged;
}

/** Scale, then rotate (Euler XYZ), then translate. Returns the same geometry. */
function T(geo: Geo, p: V3 = Z0, r: V3 = Z0, s: number | V3 = 1): Geo {
  const sv = typeof s === 'number' ? new THREE.Vector3(s, s, s) : v3(s);
  const m = new THREE.Matrix4().compose(v3(p), new THREE.Quaternion().setFromEuler(new THREE.Euler(r[0], r[1], r[2])), sv);
  geo.applyMatrix4(m);
  return geo;
}

/** Euler that maps local +X onto `x` and local +Y as close to `yHint` as possible. */
function eul(x: V3, yHint: V3): V3 {
  const vx = v3(x).normalize();
  const vy = v3(yHint);
  vy.addScaledVector(vx, -vy.dot(vx)).normalize();
  const vz = new THREE.Vector3().crossVectors(vx, vy);
  const e = new THREE.Euler().setFromRotationMatrix(new THREE.Matrix4().makeBasis(vx, vy, vz));
  return [e.x, e.y, e.z];
}

/** Centred box: w along X, h along Y, d along Z. */
const box = (w: number, h: number, d: number): Geo => new THREE.BoxGeometry(w, h, d);
/** Cylinder standing on y = 0. */
const cyl = (rTop: number, rBot: number, h: number, seg = 7, open = false): Geo =>
  new THREE.CylinderGeometry(rTop, rBot, h, seg, 1, open).translate(0, h / 2, 0);
/** Cone standing on y = 0, tip up. */
const cone = (r: number, h: number, seg = 6): Geo => new THREE.ConeGeometry(r, h, seg, 1).translate(0, h / 2, 0);
/** Faceted blob, centred. detail 0 = 20 faces, 1 = 80. */
const ico = (r: number, detail = 0): Geo => new THREE.IcosahedronGeometry(r, detail);
/** Disc with its axis along Z, centred (for eye-spots, coins, lenses). */
const disc = (r: number, t: number, seg = 8): Geo => new THREE.CylinderGeometry(r, r, t, seg, 1).rotateX(PI / 2);
/** Ring lying in the XY plane (axis Z). */
const ring = (r: number, tube: number, seg = 10, arc = PI * 2): Geo => new THREE.TorusGeometry(r, tube, 4, seg, arc);

/** Flip winding if the surface mostly faces the Y axis (keeps lathes outward whatever the profile direction). */
function outward(g: Geo): Geo {
  const pos = g.getAttribute('position');
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const n = new THREE.Vector3();
  let sum = 0;
  for (let i = 0; i < pos.count; i += 3) {
    a.fromBufferAttribute(pos, i);
    b.fromBufferAttribute(pos, i + 1);
    c.fromBufferAttribute(pos, i + 2);
    n.crossVectors(b.clone().sub(a), c.clone().sub(a));
    sum += n.x * (a.x + b.x + c.x) + n.z * (a.z + b.z + c.z);
  }
  if (sum < 0) {
    for (let i = 0; i < pos.count; i += 3) {
      b.fromBufferAttribute(pos, i + 1);
      c.fromBufferAttribute(pos, i + 2);
      pos.setXYZ(i + 1, c.x, c.y, c.z);
      pos.setXYZ(i + 2, b.x, b.y, b.z);
    }
  }
  return g;
}

function flipWinding(g: Geo): void {
  const pos = g.getAttribute('position');
  for (let i = 0; i < pos.count; i += 3) {
    const bx = pos.getX(i + 1);
    const by = pos.getY(i + 1);
    const bz = pos.getZ(i + 1);
    pos.setXYZ(i + 1, pos.getX(i + 2), pos.getY(i + 2), pos.getZ(i + 2));
    pos.setXYZ(i + 2, bx, by, bz);
  }
}

/** Turned profile: points are [radius, y]. Partial sweeps: phi 0 = +Z, PI/2 = +X, 3PI/2 = -X (the back). */
function lathe(pts: readonly P2[], seg = 8, phiStart = 0, phiLen = PI * 2): Geo {
  const g = new THREE.LatheGeometry(
    pts.map((p) => new THREE.Vector2(Math.max(0, p[0]), p[1])),
    seg,
    phiStart,
    phiLen,
  );
  return outward(prep(g));
}

/** Radius of a lathe profile at height y (linear between points). */
function profR(pts: readonly P2[], y: number): number {
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    if (!a || !b) continue;
    const lo = Math.min(a[1], b[1]);
    const hi = Math.max(a[1], b[1]);
    if (y >= lo && y <= hi && hi > lo) {
      const t = (y - a[1]) / (b[1] - a[1]);
      return a[0] + (b[0] - a[0]) * t;
    }
  }
  return 0;
}

/** Flat carved panel: outline in XY, thickness along Z (centred). */
function plate(pts: readonly P2[], depth: number, bevel = 0): Geo {
  const shape = new THREE.Shape(pts.map((p) => new THREE.Vector2(p[0], p[1])));
  const g = new THREE.ExtrudeGeometry(shape, {
    depth,
    steps: 1,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 1,
    curveSegments: 1,
  });
  g.translate(0, 0, -depth / 2);
  return g;
}

/** Tapered stick from a to b. */
function limb(a: V3, b: V3, ra: number, rb = ra, seg = 6): Geo {
  const va = v3(a);
  const d = v3(b).sub(va);
  const len = Math.max(1e-4, d.length());
  const g = new THREE.CylinderGeometry(Math.max(rb, 0.001), Math.max(ra, 0.001), len, seg, 1);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(Y_AXIS, d.clone().normalize()));
  g.translate(va.x + d.x / 2, va.y + d.y / 2, va.z + d.z / 2);
  return g;
}

/** Jointed limb through several points with knuckle blobs at the bends (arms, legs, tails). */
function chain(pts: readonly V3[], r0: number, r1 = r0, seg = 6): Geo {
  const parts: Geo[] = [];
  const n = pts.length - 1;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    if (!a || !b) continue;
    const ra = r0 + ((r1 - r0) * i) / n;
    const rb = r0 + ((r1 - r0) * (i + 1)) / n;
    parts.push(limb(a, b, ra, rb, seg));
    if (i > 0) parts.push(T(ico(ra * 1.08), a));
  }
  return join(...parts);
}

/** Smooth rope/vine/tongue through points, capped with blobs. */
function tube(pts: readonly V3[], r: number, seg = 10, rad = 5): Geo {
  const curve = new THREE.CatmullRomCurve3(pts.map(v3));
  const first = pts[0] ?? Z0;
  const last = pts[pts.length - 1] ?? Z0;
  return join(new THREE.TubeGeometry(curve, seg, r, rad, false), T(ico(r * 1.05), first), T(ico(r * 1.05), last));
}

/** Knife-slip irregularity: every vertex is nudged by a hash of its own position, so shared corners stay welded. */
function jitter(g: Geo, amp: number, seed: number): void {
  if (amp <= 0) return;
  const pos = g.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    let h = seed ^ Math.imul(Math.round(x * 400), 374761393) ^ Math.imul(Math.round(y * 400), 668265263) ^ Math.imul(Math.round(z * 400), 1274126177);
    h = Math.imul(h ^ (h >>> 13), 1103515245);
    const jx = ((h >>> 0) / 4294967296) * 2 - 1;
    h = Math.imul(h ^ (h >>> 15), 2246822519);
    const jy = ((h >>> 0) / 4294967296) * 2 - 1;
    h = Math.imul(h ^ (h >>> 13), 3266489917);
    const jz = ((h >>> 0) / 4294967296) * 2 - 1;
    pos.setXYZ(i, x + jx * amp, y + jy * amp * 0.7, z + jz * amp);
  }
}

// ---------------------------------------------------------------------------------------
// figure assembly
// ---------------------------------------------------------------------------------------

type Tier = 'hero' | 'enemy' | 'boss';
interface Cfg {
  tier: Tier;
  radius: number;
  accent: number;
  /** Uniform scale applied to everything above the base (tunes the final height). */
  scale: number;
  /** Carving roughness in world units. */
  jit: number;
}

/** A local authoring frame. Geometry added here is transformed into figure space, then stored relative to the group's pivot. */
class Pen {
  constructor(
    private readonly fig: Fig,
    readonly group: THREE.Group,
    private readonly m: THREE.Matrix4,
    private readonly pivot: THREE.Vector3,
  ) {}

  /** jit multiplies the figure's carving roughness (0 for thin rods and blades). */
  add(mat: THREE.Material, geo: Geo, jit = 1): this {
    const g = prep(geo);
    g.applyMatrix4(this.m);
    if (this.m.determinant() < 0) flipWinding(g);
    jitter(g, this.fig.cfg.jit * jit, this.fig.seed);
    g.translate(-this.pivot.x, -this.pivot.y, -this.pivot.z);
    this.fig.store(this.group, mat, g);
    return this;
  }

  /** Child frame at `pos` (in this frame) with a baked pose `rot`. `upright` ignores inherited rotation (flames always burn up). */
  sub(pos: V3, rot: V3 = Z0, upright = false): Pen {
    const abs = v3(pos).applyMatrix4(this.m);
    const m = upright
      ? new THREE.Matrix4().makeScale(this.fig.cfg.scale, this.fig.cfg.scale, this.fig.cfg.scale * this.fig.mirror).setPosition(abs)
      : this.m.clone().multiply(
          new THREE.Matrix4().compose(v3(pos), new THREE.Quaternion().setFromEuler(new THREE.Euler(rot[0], rot[1], rot[2])), new THREE.Vector3(1, 1, 1)),
        );
    const group = new THREE.Group();
    group.position.copy(abs).sub(this.pivot);
    this.group.add(group);
    return new Pen(this.fig, group, m, abs);
  }

  /** A new group that turns about `pos` but keeps this frame's axes, so what is drawn in it uses the same coordinates (a shoulder). */
  joint(pos: V3): Pen {
    const abs = v3(pos).applyMatrix4(this.m);
    const group = new THREE.Group();
    group.position.copy(abs).sub(this.pivot);
    this.group.add(group);
    return new Pen(this.fig, group, this.m, abs);
  }

  /** Same group and pivot, but a posed local frame (hats, candle stubs: static details that need their own axes). */
  frame(pos: V3, rot: V3 = Z0): Pen {
    const m = this.m.clone().multiply(
      new THREE.Matrix4().compose(v3(pos), new THREE.Quaternion().setFromEuler(new THREE.Euler(rot[0], rot[1], rot[2])), new THREE.Vector3(1, 1, 1)),
    );
    return new Pen(this.fig, this.group, m, this.pivot);
  }

  /** Local point -> figure space (y = 0 at the top of the base). */
  pt(p: V3): THREE.Vector3 {
    return v3(p).applyMatrix4(this.m);
  }
}

class Fig {
  readonly root = new THREE.Group();
  readonly body: Pen;
  readonly parts: Figurine['parts'] = {};
  /** See Figurine.swing. */
  swing?: number;
  readonly rng: () => number;
  readonly seed: number;
  readonly baseH: number;
  /**
   * Heroes stand on the left facing +X, so the camera sees their +Z side. Enemies and bosses are
   * turned round by the renderer, which shows their -Z side instead; they are therefore built
   * mirrored in Z so that the "audience side" of every builder (+Z in authoring space) is the
   * side that actually faces the camera.
   */
  readonly mirror: 1 | -1;
  lantern: Figurine['lantern'];
  private readonly buckets = new Map<THREE.Group, Map<THREE.Material, Geo[]>>();
  private readonly geos: Geo[] = [];

  constructor(
    readonly key: VisualKey,
    readonly cfg: Cfg,
  ) {
    this.seed = hashStr(key);
    this.rng = mulberry(this.seed);
    this.baseH = cfg.tier === 'boss' ? 0.2 : 0.12;
    this.root.name = `figurine:${key}`;
    const bodyGroup = new THREE.Group();
    bodyGroup.name = 'body';
    bodyGroup.position.y = this.baseH;
    this.root.add(bodyGroup);
    this.mirror = cfg.tier === 'hero' ? 1 : -1;
    this.body = new Pen(this, bodyGroup, new THREE.Matrix4().makeScale(cfg.scale, cfg.scale, cfg.scale * this.mirror), new THREE.Vector3());
    this.buildBase();
  }

  store(group: THREE.Group, mat: THREE.Material, geo: Geo): void {
    let byMat = this.buckets.get(group);
    if (!byMat) {
      byMat = new Map();
      this.buckets.set(group, byMat);
    }
    const list = byMat.get(mat);
    if (list) list.push(geo);
    else byMat.set(mat, [geo]);
  }

  /** Register a light the renderer may attach: p in figure space. */
  light(p: THREE.Vector3, color: number, intensity: number): void {
    this.lantern = { position: new THREE.Vector3(p.x, p.y + this.baseH, p.z), color, intensity };
  }

  /** Turned wooden base with a bevel and a thin painted ring in the accent colour. */
  private buildBase(): void {
    const R = this.cfg.radius;
    const tier = this.cfg.tier;
    const wood = paint(tier === 'hero' ? P.wood : tier === 'enemy' ? dk(P.wood, 0.55) : dk(P.wood, 0.42));
    const ringPaint = paint(this.cfg.accent, { rim: 0.6 });
    const profile: P2[] =
      tier === 'boss'
        ? [[0, 0], [R, 0], [R, 0.07], [R * 0.965, 0.1], [R * 0.86, 0.105], [R * 0.86, 0.165], [R * 0.83, 0.2], [0, 0.2]]
        : [[0, 0], [R, 0], [R, 0.055], [R * 0.965, 0.085], [R * 0.9, 0.12], [0, 0.12]];
    const seg = tier === 'boss' ? 24 : 18;
    const wg = lathe(profile, seg);
    const rings: Geo[] = [T(cyl(R * 1.006, R * 1.006, 0.028, seg, true), [0, 0.018, 0])];
    if (tier === 'boss') rings.push(T(cyl(R * 0.866, R * 0.866, 0.025, seg, true), [0, 0.125, 0]));
    const rg = join(...rings);
    for (const [geo, mat] of [[wg, wood], [rg, ringPaint]] as const) {
      const mesh = new THREE.Mesh(facet(geo), mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.name = 'base';
      this.root.add(mesh);
      this.geos.push(mesh.geometry);
    }
  }

  finish(): Figurine {
    for (const [group, byMat] of this.buckets) {
      for (const [mat, list] of byMat) {
        const first = list[0];
        if (!first) continue;
        let merged: Geo = first;
        if (list.length > 1) {
          const m = mergeGeometries(list, false);
          if (!m) throw new Error(`emberwick: merge failed for ${this.key}`);
          for (const g of list) g.dispose();
          merged = m;
        }
        const mesh = new THREE.Mesh(facet(merged), mat);
        // Unlit flames/eyes are light, not matter: they do not cast shadows.
        mesh.castShadow = !(mat instanceof THREE.MeshBasicMaterial);
        this.geos.push(mesh.geometry);
        group.add(mesh);
      }
    }
    this.buckets.clear();
    this.root.updateMatrixWorld(true);
    const bb = new THREE.Box3().setFromObject(this.root);
    const geos = this.geos;
    return {
      root: this.root,
      body: this.body.group,
      height: bb.max.y,
      radius: this.cfg.radius,
      parts: this.parts,
      swing: this.swing,
      accent: new THREE.Color(this.cfg.accent),
      lantern: this.lantern,
      dispose: () => {
        for (const g of geos) g.dispose();
        geos.length = 0;
      },
    };
  }
}

// --- shared props ------------------------------------------------------------------------

const FLAME_PROFILE: P2[] = [[0, 0], [0.3, 0.1], [0.37, 0.3], [0.26, 0.58], [0.09, 0.86], [0, 1]];

/** A carved flame `size` tall whose pivot is its base; registered for flicker. Returns its Pen. */
function flame(f: Fig, pen: Pen, pos: V3, size: number, color: number = P.flame, intensity = 2.4): Pen {
  const fl = pen.sub(pos, Z0, true);
  fl.add(glow(color, intensity), T(lathe(FLAME_PROFILE, 5), Z0, [0, f.rng() * 6, 0], size), 0.8);
  (f.parts.flames ??= []).push(fl.group);
  return fl;
}

/** A glowing coal/eye-light/egg blob, pivot at its centre; registered for flicker. */
function emberDot(f: Fig, pen: Pen, pos: V3, r: number, color: number, intensity = 2.2, squash: V3 = [1, 1, 1]): Pen {
  const e = pen.sub(pos, Z0, true);
  e.add(glow(color, intensity), T(ico(r), Z0, Z0, squash), 0.5);
  (f.parts.flames ??= []).push(e.group);
  return e;
}

/** Candle stub with wick and flame; pos is the bottom centre. */
function candle(f: Fig, pen: Pen, pos: V3, r: number, h: number, flameSize: number, tilt: V3 = Z0): void {
  const c = pen.frame(pos, tilt);
  c.add(paint(P.wax), cyl(r * 0.85, r, h, 6), 1.2);
  c.add(paint(P.wax), T(ico(r * 0.7), [r * 0.75, h * 0.55, 0], Z0, [0.6, 1.3, 0.6]));
  c.add(paint(P.soot), limb([0, h, 0], [0.005, h + flameSize * 0.22, 0], r * 0.14, r * 0.1, 4), 0);
  flame(f, c, [0, h + flameSize * 0.12, 0], flameSize);
}

/** Both eyes at once: x forward, y up, ±z. */
function eyes(pen: Pen, mat: THREE.Material, x: number, y: number, z: number, r: number): void {
  pen.add(mat, T(ico(r), [x, y, z]), 0.3);
  pen.add(mat, T(ico(r), [x, y, -z]), 0.3);
}

/**
 * Wing pivot for panels that HANG (cloaks, folded wings). The renderer flaps wings about local X
 * with a sign taken from the pivot's position.z, tuned for wings that spread sideways; a hanging
 * panel needs the opposite sense or it swings into the body. So the pivot is nested a hair across
 * its (unregistered) carrier: same place, opposite sign.
 */
function hangingWing(pen: Pen, pos: V3, rot: V3): Pen {
  const side = pos[2] < 0 ? -1 : 1;
  const carrier = pen.sub([pos[0], pos[1], pos[2] + 0.004 * side]);
  return carrier.sub([0, 0, -0.004 * side], rot);
}

/** Feathery moth antenna / plume outline, root at origin, growing along +Y. */
const FEATHER: P2[] = [[0, 0], [0.012, 0.05], [0.045, 0.07], [0.02, 0.11], [0.06, 0.15], [0.025, 0.19], [0.062, 0.24], [0.022, 0.27], [0.05, 0.33], [0.015, 0.35], [0.025, 0.42], [0, 0.48], [-0.012, 0.38], [-0.04, 0.35], [-0.012, 0.3], [-0.045, 0.26], [-0.012, 0.21], [-0.042, 0.16], [-0.01, 0.12], [-0.03, 0.07], [-0.008, 0.04]];

// ---------------------------------------------------------------------------------------
// HEROES (nominal body height ≈ 1.5–1.65 above the base)
// ---------------------------------------------------------------------------------------

/** The Ashen Warden: soot-black knight, tower shield forward, lantern-headed mace raised. */
function warden(f: Fig): void {
  const b = f.body;
  const armour = paint(P.ink);
  const dark = paint(P.soot);
  const brass = paint(P.brass);
  const cloth = paint(P.oxblood);

  // legs 0 → 0.5, planted wide
  for (const s of [-1, 1]) {
    b.add(dark, limb([0, 0.04, 0.15 * s], [0.02, 0.5, 0.14 * s], 0.11, 0.13, 6));
    b.add(armour, T(box(0.28, 0.1, 0.18), [0.07, 0.05, 0.15 * s], [0, 0.15 * s, 0]));
  }
  // faulds + cuirass 0.36 → 1.12 (barrel chest)
  b.add(armour, lathe([[0, 0.36], [0.27, 0.36], [0.26, 0.5], [0.24, 0.62], [0.33, 0.85], [0.36, 1.0], [0.28, 1.1], [0, 1.12]], 8), 1.2);
  b.add(brass, T(cyl(0.255, 0.26, 0.06, 8), [0, 0.57, 0]));
  b.add(cloth, T(box(0.04, 0.46, 0.2), [0.285, 0.4, 0], [0, 0, 0.03])); // tabard
  // half-cloak down the back, 0.2 → 1.12
  b.add(paint(P.soot, { side: THREE.DoubleSide }), lathe([[0.33, 0.2], [0.37, 0.6], [0.39, 1.0], [0.22, 1.12]], 7, PI + 0.5, PI - 1.0), 2.5);
  // pauldrons, the shield side sits higher
  b.add(armour, T(ico(0.17), [0, 1.05, 0.37], Z0, [1, 0.8, 1]));
  b.add(armour, T(ico(0.18), [0.02, 1.09, -0.37], Z0, [1, 0.8, 1]));

  // right arm: raised, mace cocked forward
  const arm = b.joint([0, 1.02, 0.38]); // swings from the shoulder
  f.parts.arm = arm.group;
  arm.add(dark, chain([[0, 1.02, 0.38], [0.12, 0.82, 0.47], [0.3, 0.85, 0.44]], 0.09, 0.075));
  arm.add(armour, T(ico(0.085), [0.3, 0.85, 0.44]));
  const w = arm.sub([0.3, 0.85, 0.44], [0, 0, -0.5]);
  f.parts.weapon = w.group;
  w.add(paint(P.wood), limb([0, -0.14, 0], [0, 0.5, 0], 0.03, 0.03, 5), 0.3);
  w.add(brass, T(cyl(0.11, 0.085, 0.035, 6), [0, 0.5, 0]), 0.5); // lantern floor
  for (const [x, z] of [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
    w.add(brass, T(box(0.022, 0.2, 0.022), [0.075 * x, 0.63, 0.075 * z]), 0.2);
  }
  w.add(brass, T(cone(0.14, 0.1, 6), [0, 0.725, 0]), 0.5); // lantern roof
  w.add(brass, T(ico(0.035), [0, 0.845, 0]), 0.3);
  flame(f, w, [0, 0.54, 0], 0.17);
  f.light(w.pt([0, 0.63, 0]), P.flame, 1.1);

  // left arm: tower shield held out front, angled to show its face
  b.add(dark, chain([[0, 1.04, -0.38], [0.14, 0.84, -0.42], [0.3, 0.76, -0.3]], 0.09, 0.075));
  const sh = b.sub([0.4, 0.66, -0.2], [0, PI / 2 - 0.4, 0]);
  f.parts.offhand = sh.group;
  sh.add(armour, plate([[-0.25, 0.42], [0.25, 0.42], [0.27, -0.15], [0, -0.52], [-0.27, -0.15]], 0.06, 0.015), 0.8);
  sh.add(cloth, T(plate([[-0.17, 0.32], [0.17, 0.32], [0.18, -0.12], [0, -0.38], [-0.18, -0.12]], 0.03), [0, 0, 0.05]), 0.5);
  sh.add(brass, T(ico(0.07), [0, 0.06, 0.07], Z0, [1, 1, 0.6]), 0.5);

  // helm 1.12 → 1.55, chin tucked, glancing over the shield
  const h = b.sub([0.02, 1.12, 0], [0.06, 0.2, -0.06]);
  f.parts.head = h.group;
  h.add(armour, lathe([[0, 0], [0.17, 0], [0.2, 0.12], [0.19, 0.3], [0.12, 0.4], [0, 0.43]], 8), 1.2);
  h.add(brass, T(cyl(0.2, 0.205, 0.04, 8), [0, 0.24, 0]));
  h.add(dark, T(box(0.06, 0.03, 0.22), [0.175, 0.17, 0]), 0.3); // visor slit
  h.add(cloth, T(cone(0.07, 0.34, 5), [-0.05, 0.38, 0], [0, 0, 1.2]), 1.5); // plume swept back
}

/** The Apothecary: beak mask, wide crooked hat, long coat, censer swinging on its chain. */
function apothecary(f: Fig): void {
  const b = f.body;
  const coat = paint(P.ink);
  const dark = paint(P.soot);
  const bone = paint(P.bone);
  const brass = paint(P.brass);
  const COAL = 0x86f06a;

  // long coat 0 → 1.16, flaring at the hem
  b.add(coat, lathe([[0, 0], [0.34, 0], [0.36, 0.06], [0.26, 0.5], [0.2, 0.85], [0.24, 1.0], [0.22, 1.1], [0.1, 1.16], [0, 1.16]], 8), 1.4);
  // shoulder capelet 0.9 → 1.19
  b.add(dark, lathe([[0, 0.9], [0.31, 0.9], [0.28, 1.07], [0.12, 1.19], [0, 1.19]], 7), 1.6);
  b.add(brass, T(box(0.03, 0.07, 0.07), [0.215, 0.74, 0])); // belt buckle
  b.add(paint(P.wood), T(box(0.16, 0.2, 0.1), [-0.1, 0.62, 0.24], [0, 0.3, 0.1])); // satchel on the hip
  b.add(paint(P.rust), limb([0.1, 1.1, 0.16], [-0.12, 0.7, 0.26], 0.02, 0.02, 4), 0.3); // satchel strap

  // right arm: forward, censer hanging from the fist
  const arm = b.joint([0.02, 1.02, 0.25]); // swings from the shoulder
  f.parts.arm = arm.group;
  arm.add(coat, chain([[0.02, 1.02, 0.25], [0.2, 0.86, 0.33], [0.42, 0.95, 0.3]], 0.085, 0.07));
  arm.add(dark, T(ico(0.06), [0.43, 0.95, 0.3]));
  const w = arm.sub([0.43, 0.94, 0.3], [0, 0, 0.35]); // swung forward
  f.parts.weapon = w.group;
  w.add(brass, limb([0, 0, 0], [0, -0.38, 0], 0.012, 0.012, 4), 0);
  w.add(brass, T(cone(0.08, 0.09, 6), [0, -0.445, 0]), 0.4); // lid
  w.add(brass, lathe([[0, -0.64], [0.07, -0.62], [0.115, -0.55], [0.11, -0.52], [0, -0.53]], 6), 0.5); // bowl
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * PI * 2 + 0.5;
    w.add(brass, limb(polar(0.1, a, -0.53), polar(0.07, a, -0.44), 0.01, 0.01, 4), 0);
  }
  const coal = emberDot(f, w, [0, -0.49, 0], 0.075, COAL, 2.2);
  f.light(coal.pt(Z0), COAL, 0.8);

  // left arm: a stoppered vial held close
  b.add(coat, chain([[0.02, 1.02, -0.25], [0.12, 0.82, -0.33], [0.24, 0.74, -0.28]], 0.085, 0.07));
  const o = b.sub([0.26, 0.74, -0.28], [0, 0, -0.3]);
  f.parts.offhand = o.group;
  o.add(dark, T(ico(0.06), Z0));
  o.add(paint(P.verdigris), T(cyl(0.035, 0.05, 0.14, 6), [0, 0.03, 0]), 0.4);
  o.add(paint(P.wood), T(cyl(0.025, 0.025, 0.04, 5), [0, 0.17, 0]), 0.3);

  // head 1.16 → ~1.62: hooded, beak dipping, hat askew
  const h = b.sub([0.03, 1.16, 0], [0.1, 0.25, -0.15]);
  f.parts.head = h.group;
  h.add(dark, T(ico(0.16, 1), [0, 0.15, 0]), 1.2);
  h.add(bone, T(cone(0.085, 0.38, 6), [0.09, 0.14, 0], [0, 0, -PI / 2 - 0.28]), 0.8); // beak
  for (const s of [-1, 1]) {
    h.add(brass, T(ico(0.058), polar(0.14, 0.62 * s, 0.2), Z0, 1), 0.3); // goggle rims
    h.add(dark, T(ico(0.036), polar(0.175, 0.62 * s, 0.2)), 0.2); // dark glass
  }
  const hat = h.frame([0, 0.25, 0], [0.08, 0, 0.14]);
  hat.add(dark, cyl(0.37, 0.39, 0.035, 9), 1.6); // wide brim
  hat.add(dark, T(cyl(0.13, 0.17, 0.2, 7), [0, 0.03, 0]), 1.3); // crown, a little crushed
  hat.add(paint(P.oxblood), T(cyl(0.172, 0.176, 0.05, 7), [0, 0.035, 0]), 0.6);
}

/** The Pyre Dancer: masked, mid-step, twin fans edged in flame, sash trailing. */
function pyre(f: Fig): void {
  const b = f.body;
  const wrap = paint(P.ink);
  const red = paint(P.oxblood);
  const rust = paint(P.rust);
  const bone = paint(P.bone);

  // standing leg (back) and lifted leg (front, knee up)
  b.add(wrap, chain([[-0.1, 0.02, 0.06], [-0.02, 0.36, 0.07], [0, 0.68, 0.06]], 0.055, 0.08));
  b.add(wrap, T(box(0.16, 0.05, 0.08), [-0.06, 0.025, 0.06]));
  b.add(wrap, chain([[0.22, 0.2, -0.12], [0.26, 0.5, -0.1], [0, 0.68, -0.06]], 0.05, 0.08));
  b.add(wrap, T(cone(0.045, 0.14, 4), [0.22, 0.2, -0.12], [0, 0, PI + 0.5])); // pointed toe
  // flared hip skirt 0.54 → 0.78
  b.add(red, lathe([[0, 0.54], [0.25, 0.54], [0.15, 0.74], [0, 0.78]], 7), 1.6);
  // torso 0.72 → 1.14, arched forward
  b.add(rust, limb([0, 0.72, 0], [0.07, 1.14, 0], 0.11, 0.155, 6), 1.2);
  b.add(wrap, T(cyl(0.13, 0.125, 0.07, 6), [0.01, 0.76, 0])); // waist wrap

  // sash trailing behind (bobs gently)
  const sash = b.sub([-0.1, 0.78, 0.04]);
  (f.parts.floaty ??= []).push(sash.group);
  sash.add(paint(P.tallow), T(tube([[0, 0, 0], [-0.22, -0.06, 0.08], [-0.42, 0.08, 0.02], [-0.6, -0.02, 0.08]], 0.035, 8, 4), Z0, Z0, [1, 1.5, 0.6]), 0.6);

  const fanShape: P2[] = [[0, 0]];
  const edge: P2[] = [];
  const back: P2[] = [];
  for (let i = 0; i <= 6; i++) {
    const a = 0.75 + (i / 6) * (PI - 1.5);
    fanShape.push([Math.cos(a) * 0.36, Math.sin(a) * 0.36]);
    back.unshift([Math.cos(a) * 0.33, Math.sin(a) * 0.33]);
    edge.push([Math.cos(a) * 0.37, Math.sin(a) * 0.37]);
    if (i < 6) {
      const m = a + (PI - 1.5) / 12;
      const r = 0.47 + (i % 2) * 0.05; // flame teeth
      edge.push([Math.cos(m) * r, Math.sin(m) * r]);
    }
  }
  const fan = (pen: Pen): void => {
    pen.add(red, plate(fanShape, 0.022), 0.4);
    for (let i = 0; i <= 3; i++) {
      const a = 0.75 + (i / 3) * (PI - 1.5);
      pen.add(bone, limb([0, 0, 0], [Math.cos(a) * 0.35, Math.sin(a) * 0.35, 0], 0.014, 0.01, 4), 0); // ribs
    }
    const fl = pen.sub(Z0); // keeps the fan's pose; pivot at the fan's hinge
    fl.add(glow(P.ember, 2.3), plate([...edge, ...back], 0.016), 0.5);
    (f.parts.flames ??= []).push(fl.group);
  };

  // right arm: thrown up and forward, fan open above
  const arm = b.joint([0.07, 1.08, 0.16]); // swings from the shoulder
  f.parts.arm = arm.group;
  arm.add(rust, chain([[0.07, 1.08, 0.16], [0.28, 1.1, 0.3], [0.48, 1.24, 0.34]], 0.05, 0.04));
  const w = arm.sub([0.48, 1.24, 0.34], [0.15, -0.25, -0.85]);
  f.parts.weapon = w.group;
  fan(w);
  f.light(w.pt([0, 0.4, 0]), P.ember, 0.9);
  // left arm: swept low behind, fan trailing
  b.add(rust, chain([[0.07, 1.08, -0.16], [-0.1, 0.96, -0.3], [-0.22, 0.9, -0.34]], 0.05, 0.04));
  const o = b.sub([-0.22, 0.9, -0.34], [-0.2, 0.3, 1.45]);
  f.parts.offhand = o.group;
  fan(o);

  // head 1.16 → 1.6, thrown back
  const h = b.sub([0.08, 1.15, 0], [0.1, 0.2, 0.22]);
  f.parts.head = h.group;
  h.add(wrap, T(ico(0.14, 1), [0, 0.15, 0]));
  h.add(bone, T(ico(0.125), [0.095, 0.145, 0], Z0, [0.5, 1.1, 0.92]), 0.5); // blank mask
  eyes(h, paint(P.soot), 0.152, 0.17, 0.05, 0.026);
  h.add(red, T(plate([[-0.02, 0], [0.02, 0], [0.012, -0.09], [-0.012, -0.09]], 0.02), [0.158, 0.11, 0.05], [0, PI / 2, 0]), 0); // painted tear line
  h.add(rust, T(cone(0.085, 0.36, 5), [-0.05, 0.22, 0], [0, 0, 1.0]), 1.5); // hair like a banked flame
  h.add(rust, T(cone(0.06, 0.24, 5), [-0.08, 0.14, 0.03], [0.2, 0, 1.5]), 1.5);
}

/** The Moth Duelist: fencer under a moth-wing cloak, needle rapier at full extension. */
function duelist(f: Fig): void {
  const b = f.body;
  const hose = paint(P.ink);
  const coat = paint(dk(P.moth, 0.62));
  const wing = paint(P.moth, { side: THREE.DoubleSide });
  const bone = paint(P.bone);
  const dark = paint(P.soot);
  const brass = paint(P.brass);

  // fencing stance: front knee bent, back leg long
  b.add(hose, chain([[0.24, 0.03, 0.08], [0.2, 0.36, 0.08], [0.02, 0.66, 0.07]], 0.055, 0.08));
  b.add(dark, T(box(0.2, 0.06, 0.09), [0.27, 0.03, 0.08]));
  b.add(hose, chain([[-0.27, 0.03, -0.08], [-0.14, 0.34, -0.08], [0, 0.66, -0.07]], 0.055, 0.08));
  b.add(dark, T(box(0.2, 0.06, 0.09), [-0.27, 0.03, -0.09], [0, 0.6, 0]));
  // doublet 0.6 → 1.14, wasp waist
  b.add(coat, lathe([[0, 0.6], [0.17, 0.6], [0.13, 0.74], [0.2, 1.0], [0.17, 1.1], [0, 1.14]], 7), 1.2);
  b.add(brass, T(cyl(0.135, 0.14, 0.04, 7), [0, 0.72, 0]), 0.5);
  // fur ruff 1.08 → 1.2
  b.add(bone, lathe([[0, 1.07], [0.13, 1.07], [0.22, 1.13], [0.12, 1.2], [0, 1.2]], 7), 2.4);

  // moth-wing cloak: two panels hanging from the shoulders, eye-spots outward
  const wingShape: P2[] = [[0, 0], [0.25, 0.16], [0.68, 0.2], [0.92, 0.05], [0.84, -0.15], [0.5, -0.25], [0.15, -0.14]];
  f.parts.wings = [];
  for (const s of [-1, 1]) {
    const wp = hangingWing(b, [-0.08, 1.06, 0.15 * s], eul([-0.36, -0.93, 0.36 * s], [1, 0, 0]));
    f.parts.wings.push(wp.group);
    wp.add(wing, plate(wingShape, 0.03), 1.2);
    wp.add(paint(dk(P.moth, 0.55)), T(plate([[0.5, -0.25], [0.84, -0.15], [0.92, 0.05], [0.8, 0.0], [0.52, -0.14]], 0.04), Z0), 0.6); // dark trailing band
    wp.add(paint(P.tallow), T(disc(0.1, 0.05, 8), [0.6, 0.02, 0]), 0.4);
    wp.add(dark, T(disc(0.052, 0.065, 6), [0.61, 0.02, 0]), 0.3);
    wp.add(bone, T(disc(0.018, 0.075, 5), [0.625, 0.04, 0]), 0);
  }

  // right arm: rapier thrust
  const arm = b.joint([0.05, 1.05, 0.2]); // swings from the shoulder
  f.parts.arm = arm.group;
  arm.add(coat, chain([[0.05, 1.05, 0.2], [0.25, 0.92, 0.27], [0.45, 0.98, 0.22]], 0.055, 0.045));
  arm.add(bone, T(ico(0.05), [0.45, 0.98, 0.22]));
  const w = arm.sub([0.45, 0.98, 0.22], [0, 0, -PI / 2 + 0.12]);
  f.parts.weapon = w.group;
  w.add(paint(dk(P.bone, 1.05)), limb([0, 0.04, 0], [0, 0.66, 0], 0.014, 0.003, 4), 0);
  w.add(brass, T(cyl(0.075, 0.03, 0.05, 7), [0, 0.03, 0]), 0.3); // cup guard
  w.add(brass, limb([0, -0.09, 0], [0, 0.03, 0], 0.018, 0.018, 4), 0);
  w.add(brass, T(ico(0.028), [0, -0.1, 0]), 0);
  // left arm: hand tucked at the small of the back
  b.add(coat, chain([[0.05, 1.05, -0.2], [-0.1, 0.86, -0.29], [-0.02, 0.72, -0.17]], 0.055, 0.045));

  // head 1.18 → ~1.62: pale, chin up, feathered antennae swept back
  const h = b.sub([0.03, 1.17, 0], [0.05, 0.25, 0.1]);
  f.parts.head = h.group;
  h.add(bone, T(ico(0.14, 1), [0, 0.13, 0], Z0, [0.95, 1, 0.9]), 1.2);
  h.add(coat, T(ico(0.13), [-0.03, 0.17, 0], Z0, [1, 0.95, 1.02])); // cowl
  for (const s of [-1, 1]) {
    h.add(glow(P.tallow, 1.7), T(ico(0.034), polar(0.115, 0.6 * s, 0.14), Z0, [0.8, 1.3, 0.8]), 0.2);
    h.add(paint(dk(P.bone, 0.7)), T(plate(FEATHER, 0.014), [-0.02, 0.24, 0.07 * s], [0.45 * s, 0, 0.8], 0.8), 0);
  }
}

/** The Wax Countess: tall and pale, oxblood gown, high collar, chalice and sickle. */
function countess(f: Fig): void {
  const b = f.body;
  const gown = paint(P.oxblood);
  const deep = paint(dk(P.oxblood, 0.55));
  const pale = paint(P.wax);
  const dark = paint(P.soot);
  const brass = paint(P.brass);
  const BLOOD = 0xff2b2b;

  // gown 0 → 1.14: wide hem, pinched waist at 0.84
  b.add(gown, lathe([[0, 0], [0.42, 0], [0.44, 0.05], [0.3, 0.36], [0.17, 0.74], [0.14, 0.84], [0.2, 1.02], [0.19, 1.09], [0.08, 1.14], [0, 1.14]], 9), 1.4);
  b.add(deep, T(ico(0.3, 1), [-0.2, 0.09, 0], Z0, [0.9, 0.32, 1.05]), 1.5); // train pooling behind
  b.add(deep, lathe([[0, 0.8], [0.155, 0.8], [0.15, 0.88], [0, 0.88]], 9), 0.6); // sash
  b.add(brass, T(ico(0.035), [0.19, 1.04, 0], Z0, [0.6, 1.2, 1])); // brooch
  // high collar fanning behind the head 1.05 → 1.47
  b.add(paint(dk(P.oxblood, 0.55), { side: THREE.DoubleSide }), lathe([[0.19, 1.05], [0.27, 1.26], [0.25, 1.4]], 7, (3 * PI) / 2 - 1.25, 2.5), 1.2);

  // right arm: sickle held low and ready
  const arm = b.joint([0, 1.04, 0.2]); // swings from the shoulder
  f.parts.arm = arm.group;
  arm.add(gown, chain([[0, 1.04, 0.2], [0.1, 0.8, 0.31], [0.3, 0.88, 0.3]], 0.055, 0.04));
  arm.add(pale, T(ico(0.045), [0.3, 0.88, 0.3]));
  const w = arm.sub([0.3, 0.88, 0.3], [0, 0, -0.35]);
  f.parts.weapon = w.group;
  w.add(paint(P.wood), limb([0, -0.1, 0], [0, 0.27, 0], 0.02, 0.018, 5), 0);
  const blade: P2[] = [];
  for (let i = 0; i <= 7; i++) {
    const a = PI - (i / 7) * (PI + 0.5);
    blade.push([0.19 + Math.cos(a) * 0.2, 0.26 + Math.sin(a) * 0.2]);
  }
  for (let i = 7; i >= 1; i--) {
    const a = PI - (i / 7) * (PI + 0.5);
    blade.push([0.2 + Math.cos(a) * 0.15, 0.25 + Math.sin(a) * 0.13]);
  }
  w.add(paint(dk(P.bone, 0.9)), plate(blade, 0.016), 0.2);

  // left arm: chalice raised
  b.add(gown, chain([[0, 1.04, -0.2], [0.12, 0.84, -0.3], [0.3, 0.98, -0.27]], 0.055, 0.04));
  b.add(pale, T(ico(0.045), [0.3, 0.98, -0.27]));
  const o = b.sub([0.3, 0.98, -0.27], [0.12, 0, -0.1]);
  f.parts.offhand = o.group;
  o.add(brass, lathe([[0, -0.03], [0.055, -0.03], [0.016, 0], [0.016, 0.08], [0.075, 0.14], [0.085, 0.22], [0, 0.2]], 7), 0.3);
  const blood = emberDot(f, o, [0, 0.225, 0], 0.062, BLOOD, 2.0, [1, 0.55, 1]);
  f.light(blood.pt(Z0), BLOOD, 0.6);

  // head 1.14 → ~1.65: long neck, head cocked, hair piled high
  const h = b.sub([0, 1.13, 0], [0.14, 0.2, -0.08]);
  f.parts.head = h.group;
  h.add(pale, limb([0, 0, 0], [0.01, 0.12, 0], 0.05, 0.045, 6));
  h.add(pale, T(ico(0.13, 1), [0.015, 0.22, 0], Z0, [0.9, 1.15, 0.85]));
  eyes(h, dark, 0.108, 0.24, 0.05, 0.022);
  h.add(gown, T(box(0.02, 0.014, 0.05), [0.125, 0.165, 0]), 0); // painted mouth
  h.add(dark, T(ico(0.135), [-0.04, 0.3, 0], Z0, [1, 0.9, 1]), 1.3);
  h.add(dark, T(ico(0.095), [-0.09, 0.43, 0]), 1.3); // bun
  for (const s of [-1, 0, 1]) h.add(brass, T(cone(0.014, 0.11, 4), [-0.07 + 0.02 * s, 0.47, 0.05 * s], [0.5 * s, 0, 0.3]), 0); // comb pins
}

/** The Tinker: squat wind-up artificer, big key in the back, goggles, spitting coil pack. */
function tinker(f: Fig): void {
  const b = f.body;
  const hull = paint(dk(P.rust, 0.8));
  const brass = paint(P.brass);
  const dark = paint(P.soot);
  const patina = paint(P.verdigris);
  const SPARK = 0xcfeaff;

  // stub legs 0 → 0.22
  for (const s of [-1, 1]) {
    b.add(dark, T(cyl(0.09, 0.11, 0.24, 6), [0.03, 0, 0.18 * s]));
    b.add(brass, T(box(0.26, 0.08, 0.17), [0.09, 0.04, 0.18 * s], [0, 0.12 * s, 0]));
  }
  // boiler body 0.18 → 0.92
  b.add(hull, lathe([[0, 0.18], [0.3, 0.18], [0.38, 0.4], [0.38, 0.7], [0.3, 0.9], [0, 0.92]], 8), 1.2);
  b.add(brass, T(cyl(0.385, 0.39, 0.05, 8), [0, 0.4, 0]), 0.6);
  b.add(brass, T(cyl(0.385, 0.385, 0.05, 8), [0, 0.67, 0]), 0.6);
  b.add(paint(P.bone), T(cyl(0.075, 0.075, 0.06, 8), [0.34, 0.55, 0.1], [0, 0, -PI / 2]), 0.2); // pressure gauge
  b.add(dark, limb([0.405, 0.55, 0.1], [0.405, 0.6, 0.13], 0.008, 0.004, 3), 0);
  // wind-up key through the back, caught mid-turn
  b.add(brass, limb([-0.34, 0.44, 0], [-0.6, 0.44, 0], 0.035, 0.035, 6), 0.4);
  b.add(brass, T(plate([[-0.06, 0], [-0.075, 0.19], [0, 0.25], [0.075, 0.19], [0.06, 0], [0.075, -0.19], [0, -0.25], [-0.075, -0.19]], 0.045, 0.01), [-0.66, 0.44, 0], [0.55, 0, 0]), 0.6);
  // coil pack up the back: crate, stacked coil 0.98 → 1.24, spark on top
  b.add(paint(P.wood), T(box(0.17, 0.3, 0.32), [-0.35, 0.8, 0], [0, 0, 0.06]));
  b.add(dark, limb([-0.36, 0.94, 0], [-0.37, 1.27, 0], 0.03, 0.022, 5), 0.3);
  for (let i = 0; i < 4; i++) b.add(patina, T(cyl(0.095 - i * 0.008, 0.095 - i * 0.008, 0.03, 7), [-0.362 - i * 0.003, 0.99 + i * 0.065, 0]), 0.5);
  const sp = emberDot(f, b, [-0.372, 1.31, 0], 0.055, SPARK, 2.6);
  sp.add(glow(SPARK, 2.6), T(new THREE.OctahedronGeometry(0.04), Z0, [0.4, 0.3, 0.2], [0.5, 2.6, 0.5]), 0);
  sp.add(glow(SPARK, 2.6), T(new THREE.OctahedronGeometry(0.04), Z0, [1.3, 0.2, 0.9], [0.5, 2.4, 0.5]), 0);
  f.light(sp.pt(Z0), P.frost, 0.9);

  // right arm: wrench hammer
  const arm = b.joint([0.05, 0.8, 0.37]); // swings from the shoulder
  f.parts.arm = arm.group;
  arm.add(hull, chain([[0.05, 0.8, 0.37], [0.24, 0.64, 0.45], [0.4, 0.62, 0.42]], 0.07, 0.06));
  arm.add(brass, T(ico(0.075), [0.4, 0.62, 0.42]));
  const w = arm.sub([0.4, 0.62, 0.42], [0, 0, -0.65]);
  f.parts.weapon = w.group;
  w.add(paint(P.wood), limb([0, -0.1, 0], [0, 0.42, 0], 0.025, 0.025, 5), 0.3);
  w.add(paint(P.stone), T(box(0.24, 0.12, 0.12), [0.01, 0.45, 0]), 0.8);
  w.add(brass, T(box(0.05, 0.14, 0.14), [0.01, 0.45, 0]), 0.4);
  // left arm: pincer claw
  b.add(hull, chain([[0.05, 0.8, -0.37], [0.22, 0.62, -0.44], [0.36, 0.56, -0.4]], 0.07, 0.06));
  const o = b.sub([0.36, 0.56, -0.4]);
  f.parts.offhand = o.group;
  o.add(brass, T(ico(0.07), Z0));
  o.add(brass, T(box(0.16, 0.03, 0.05), [0.1, 0.045, 0], [0, 0, 0.3]), 0.4);
  o.add(brass, T(box(0.16, 0.03, 0.05), [0.1, -0.045, 0], [0, 0, -0.3]), 0.4);

  // dome head 0.92 → 1.25, goggles forward, cocked
  const h = b.sub([0.04, 0.92, 0], [0.05, 0.2, -0.06]);
  f.parts.head = h.group;
  h.add(paint(dk(P.brass, 0.75)), lathe([[0, 0], [0.24, 0], [0.25, 0.14], [0.18, 0.28], [0, 0.33]], 8), 1.2);
  h.add(dark, T(cyl(0.255, 0.255, 0.05, 8), [0, 0.11, 0]), 0.5); // goggle strap
  for (const s of [-1, 1]) {
    h.add(brass, T(cyl(0.085, 0.09, 0.09, 8), [0.19, 0.135, 0.1 * s], [0, 0, -PI / 2]), 0.3);
    h.add(patina, T(cyl(0.058, 0.062, 0.03, 8), [0.275, 0.135, 0.1 * s], [0, 0, -PI / 2]), 0.2);
  }
  h.add(dark, T(box(0.03, 0.02, 0.14), [0.235, 0.04, 0]), 0); // grille mouth
  h.add(brass, limb([-0.06, 0.3, 0.05], [-0.1, 0.42, 0.09], 0.012, 0.012, 4), 0);
  h.add(brass, T(ico(0.03), [-0.1, 0.43, 0.09]), 0);
}

// ---------------------------------------------------------------------------------------
// ENEMIES
// ---------------------------------------------------------------------------------------

/** Rat: hunched thief with a stolen candle stub lashed to its back. */
function rat(f: Fig): void {
  const b = f.body;
  const fur = paint(dk(P.stone, 0.62));
  const skin = paint(dk(P.bone, 0.8));

  b.add(fur, T(ico(0.24, 1), [-0.05, 0.27, 0], [0, 0, 0.25], [1.25, 0.95, 0.9]), 1.5); // arched back
  for (const s of [-1, 1]) {
    b.add(fur, T(ico(0.16), [-0.16, 0.17, 0.14 * s], Z0, [1.1, 1, 0.7])); // haunches
    b.add(skin, T(box(0.16, 0.04, 0.07), [-0.08, 0.02, 0.17 * s]), 0.5); // hind feet
    b.add(skin, limb([0.12, 0.22, 0.1 * s], [0.24, 0.07, 0.09 * s], 0.035, 0.025, 5)); // forepaws
  }
  b.add(skin, tube([[-0.3, 0.12, 0], [-0.36, 0.05, 0.12], [-0.27, 0.04, 0.27], [-0.08, 0.05, 0.33]], 0.024, 8, 4), 0.4); // tail curled round

  // head 0.36 → 0.6, nose down, sniffing
  const h = b.sub([0.16, 0.37, 0], [0, 0.15, -0.1]);
  f.parts.head = h.group;
  h.add(fur, T(ico(0.13), [0, 0.04, 0]));
  h.add(fur, T(cone(0.115, 0.3, 6), [0, 0.03, 0], [0, 0, -PI / 2 - 0.15]));
  h.add(paint(P.oxblood), T(ico(0.03), [0.29, -0.015, 0]), 0.2); // nose
  h.add(paint(P.bone), T(box(0.025, 0.05, 0.035), [0.23, -0.07, 0]), 0); // tooth
  eyes(h, paint(P.bone), 0.09, 0.09, 0.085, 0.022);
  for (const s of [-1, 1]) h.add(paint(dk(P.rust, 0.7)), T(disc(0.08, 0.02, 6), [-0.05, 0.16, 0.1 * s], [0, 0.5 * s, 0]), 0.8); // ears

  // the candle: stub 0.42 → 0.58, leaning, twine round the belly
  b.add(paint(P.rust), T(cyl(0.2, 0.22, 0.03, 7), [-0.1, 0.25, 0], [0, 0, 0.25], [1.25, 1, 0.95]), 0.4);
  candle(f, b, [-0.1, 0.44, 0.02], 0.062, 0.15, 0.13, [0.1, 0, 0.22]);
  f.light(b.pt([-0.14, 0.66, 0.02]), P.flame, 0.5);
}

/** Moth: dusty wings, eyes that catch the light. Pinned on a wire like any flying miniature. */
function moth(f: Fig): void {
  const b = f.body;
  const dust = paint(dk(P.moth, 0.75), { side: THREE.DoubleSide });
  const dusk = paint(dk(P.moth, 0.45), { side: THREE.DoubleSide });
  const bone = paint(P.bone);
  const dark = paint(P.soot);

  b.add(paint(P.brass), limb([0, 0, 0], [-0.02, 0.56, 0], 0.012, 0.012, 4), 0); // flight peg
  const hv = b.sub([0, 0.6, 0]);
  f.parts.floaty = [hv.group];
  hv.add(dark, T(ico(0.14, 1), Z0, Z0, [1.1, 1, 1]));
  hv.add(paint(dk(P.bone, 0.7)), T(cone(0.115, 0.36, 6), [-0.04, -0.01, 0], [0, 0, PI / 2 + 0.5]), 1.2); // abdomen hanging back
  hv.add(bone, T(ico(0.15), [0.07, 0.03, 0], Z0, [0.8, 1, 1]), 2.2); // fur ruff
  for (const s of [-1, 1]) {
    hv.add(dark, limb([0.05, -0.08, 0.06 * s], [0.14, -0.24, 0.12 * s], 0.014, 0.008, 4), 0); // dangling legs
    hv.add(dark, limb([-0.02, -0.08, 0.06 * s], [0.02, -0.26, 0.14 * s], 0.014, 0.008, 4), 0);
  }
  const h = hv.sub([0.17, 0.05, 0], [0, 0, -0.15]);
  f.parts.head = h.group;
  h.add(dark, T(ico(0.09), [0.02, 0, 0]));
  for (const s of [-1, 1]) {
    h.add(glow(P.tallow, 1.8), T(ico(0.036), polar(0.085, 0.75 * s, 0.02)), 0.2);
    h.add(bone, T(plate(FEATHER, 0.012), [0.03, 0.06, 0.04 * s], [0.5 * s, 0, -0.3], 0.5), 0);
  }

  // wings: forewing + hindwing per side, held up in a shallow V
  f.parts.wings = [];
  for (const s of [-1, 1]) {
    const wp = hv.sub([-0.01, 0.08, 0.08 * s], eul([-0.15, 0.38, s], [1, 0, 0]));
    f.parts.wings.push(wp.group);
    wp.add(dust, plate([[0, 0], [0.15, 0.2], [0.5, 0.3], [0.62, 0.12], [0.5, -0.05], [0.2, -0.1]], 0.025), 1.4);
    wp.add(dusk, T(plate([[0, -0.02], [0.3, -0.08], [0.42, -0.25], [0.25, -0.38], [0.05, -0.2]], 0.025), [0, 0, -0.012]), 1.4);
    wp.add(bone, T(disc(0.06, 0.045, 7), [0.42, 0.14, 0]), 0.3);
    wp.add(dark, T(disc(0.03, 0.06, 5), [0.425, 0.14, 0]), 0.2);
  }
}

/** Husk: a hollowed villager, slumped, with an empty lantern where the head was. */
function husk(f: Fig): void {
  const b = f.body;
  const drab = paint(dk(P.lichen, 0.5));
  const dark = paint(P.soot);
  const grey = paint(dk(P.bone, 0.6));
  const iron = paint(dk(P.rust, 0.65));

  for (const s of [-1, 1]) {
    b.add(dark, limb([-0.02 + 0.05 * s, 0.03, 0.09 * s], [0.03, 0.36, 0.08 * s], 0.05, 0.06, 5));
    b.add(dark, T(box(0.16, 0.06, 0.09), [0.03 + 0.05 * s, 0.03, 0.09 * s], [0, 0.2 * s, 0]));
  }
  // ragged tunic skirt 0.3 → 0.64, then the chest sagging forward to 0.95
  b.add(drab, lathe([[0, 0.3], [0.21, 0.3], [0.2, 0.36], [0.17, 0.62], [0, 0.64]], 7), 2.2);
  b.add(drab, limb([0, 0.58, 0], [0.15, 0.95, 0], 0.17, 0.19, 7), 1.5);
  b.add(paint(P.rust), T(cyl(0.175, 0.18, 0.04, 7), [0.01, 0.6, 0]), 0.6); // rope belt
  // arms hang, one longer than the other
  b.add(drab, chain([[0.14, 0.92, 0.21], [0.24, 0.68, 0.24], [0.3, 0.42, 0.22]], 0.05, 0.035));
  b.add(grey, T(ico(0.045), [0.3, 0.4, 0.22], Z0, [1, 1.4, 1]));
  b.add(drab, chain([[0.14, 0.92, -0.21], [0.2, 0.72, -0.24], [0.27, 0.52, -0.2]], 0.05, 0.035));
  b.add(grey, T(ico(0.045), [0.27, 0.5, -0.2], Z0, [1, 1.4, 1]));
  b.add(paint(P.rust), limb([0.15, 0.93, 0], [0.2, 1.02, 0], 0.035, 0.03, 5)); // rope neck

  // lantern head 1.0 → 1.36, lolling forward; only a dying mote inside
  const h = b.sub([0.2, 1.0, 0], [0.18, 0.3, -0.3]);
  f.parts.head = h.group;
  h.add(iron, T(box(0.2, 0.03, 0.2), [0, 0.02, 0]), 0.5);
  for (const [x, z] of [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const) h.add(iron, T(box(0.022, 0.22, 0.022), [0.085 * x, 0.14, 0.085 * z]), 0.3);
  h.add(iron, T(cone(0.165, 0.11, 4), [0, 0.25, 0], [0, PI / 4, 0]), 0.5);
  h.add(iron, T(ring(0.035, 0.01, 6), [0, 0.385, 0]), 0);
  h.add(paint(P.frost, { transparent: true, opacity: 0.22, side: THREE.DoubleSide }), T(plate([[-0.08, 0.04], [0.08, 0.04], [0.08, 0.16], [-0.02, 0.24], [-0.08, 0.12]], 0.006), [0, 0, 0.088]), 0); // one cracked pane left
  emberDot(f, h, [0.01, 0.1, 0], 0.03, P.tallow, 1.5);
}

/** Crow: tall, top-heavy, stilt legs, a stolen key in its beak and a crushed little hat. */
function crow(f: Fig): void {
  const b = f.body;
  const feather = paint(P.soot);
  const blue = paint(P.ink, { side: THREE.DoubleSide });
  const horn = paint(dk(P.tallow, 0.6));
  const brass = paint(P.brass);

  for (const s of [-1, 1]) {
    b.add(horn, chain([[0.06, 0.02, 0.09 * s], [-0.05, 0.26, 0.08 * s], [0.0, 0.5, 0.08 * s]], 0.022, 0.03, 5), 0.3);
    b.add(horn, T(box(0.17, 0.03, 0.09), [0.1, 0.015, 0.09 * s], [0, 0.25 * s, 0]), 0.3);
  }
  // body 0.42 → 1.3: a heavy teardrop hunched forward over the legs
  b.add(feather, T(lathe([[0, 0], [0.12, 0.05], [0.3, 0.35], [0.34, 0.6], [0.26, 0.8], [0.1, 0.9], [0, 0.91]], 7), [0, 0.42, 0], [0, 0, -0.15]), 1.6);
  b.add(blue, T(box(0.34, 0.04, 0.17), [-0.3, 0.6, 0], [0, 0, 0.7]), 1.2); // tail feathers
  b.add(paint(P.bone), T(ico(0.12), [0.2, 1.0, 0], Z0, [0.6, 1.3, 1.1]), 1.5); // pale bib
  // folded wings like coat-tails
  f.parts.wings = [];
  for (const s of [-1, 1]) {
    const wp = hangingWing(b, [0.0, 1.14, 0.3 * s], [-0.24 * s, 0, 0.1]);
    f.parts.wings.push(wp.group);
    wp.add(blue, plate([[0, 0.02], [0.13, 0.08], [0.11, -0.45], [-0.02, -0.74], [-0.11, -0.42], [-0.09, -0.04]], 0.045), 1.4);
  }
  // head 1.25 → 1.65, cocked sideways
  const h = b.sub([0.12, 1.25, 0], [0.22, 0.25, -0.05]);
  f.parts.head = h.group;
  h.add(feather, T(ico(0.155, 1), [0.03, 0.1, 0]), 1.2);
  h.add(horn, T(cone(0.07, 0.42, 5), [0.12, 0.09, 0], [0, 0, -PI / 2 - 0.2]), 0.6); // long beak
  for (const s of [-1, 1]) h.add(glow(P.tallow, 1.8), T(ico(0.028), [0.03 + 0.125 * Math.cos(0.8), 0.14, 0.135 * Math.sin(0.8) * s]), 0.2);
  // the key, hooked on the beak tip
  h.add(brass, T(ring(0.05, 0.014, 8), [0.43, -0.05, 0]), 0);
  h.add(brass, limb([0.43, -0.1, 0], [0.43, -0.3, 0], 0.013, 0.013, 4), 0);
  h.add(brass, T(box(0.06, 0.022, 0.02), [0.46, -0.28, 0]), 0);
  h.add(brass, T(box(0.045, 0.022, 0.02), [0.452, -0.235, 0]), 0);
  const hat = h.frame([-0.01, 0.235, 0], [0.1, 0, 0.3]);
  hat.add(feather, cyl(0.15, 0.155, 0.022, 7), 1.3);
  hat.add(feather, T(cyl(0.1, 0.085, 0.16, 7), [0, 0.02, 0]), 1.3);
  hat.add(paint(P.oxblood), T(cyl(0.09, 0.089, 0.04, 7), [0, 0.022, 0]), 0.5);
}

/** Tallow: a melting wax thing, slumped round its own lit wick. */
function tallow(f: Fig): void {
  const b = f.body;
  const wax = paint(P.wax);
  const old = paint(dk(P.wax, 0.78));
  const dark = paint(P.soot);
  const prof: P2[] = [[0, 0], [0.36, 0], [0.38, 0.04], [0.3, 0.1], [0.27, 0.3], [0.22, 0.5], [0.16, 0.62], [0.1, 0.68], [0, 0.7]];

  b.add(wax, lathe(prof, 9), 3); // body 0 → 0.7
  for (let i = 0; i < 4; i++) {
    const a = 0.9 + i * 1.5 + f.rng() * 0.5;
    b.add(old, T(ico(0.11), polar(0.27, a, 0.03), Z0, [1, 0.3, 1]), 1.5); // pooled wax at the foot
  }
  for (let i = 0; i < 5; i++) {
    const a = 1.2 + i * 1.07;
    const y0 = 0.36 + f.rng() * 0.22;
    const y1 = y0 - 0.12 - f.rng() * 0.12;
    b.add(wax, limb(polar(profR(prof, y0) - 0.01, a, y0), polar(profR(prof, y1) + 0.02, a, y1), 0.03, 0.035, 5));
    b.add(wax, T(ico(0.045), polar(profR(prof, y1) + 0.025, a, y1 - 0.02)));
  }
  // drooping face
  b.add(dark, T(ico(0.065), polar(0.25, 0.5, 0.42), [0, 0, 0.3], [0.6, 1.3, 0.9]), 0.3);
  b.add(dark, T(ico(0.06), polar(0.255, -0.5, 0.38), [0, 0, 0.3], [0.6, 1.6, 0.9]), 0.3);
  b.add(dark, T(box(0.07, 0.045, 0.17), [0.285, 0.21, 0], [0.25, 0, 0]), 0.3);
  // pseudo-arms reaching
  const w = b.sub([0.2, 0.36, 0.2]);
  f.parts.weapon = w.group;
  w.add(wax, chain([[0, 0, 0], [0.12, 0.08, 0.05], [0.22, 0.04, 0.06]], 0.075, 0.055));
  w.add(wax, T(ico(0.055), [0.23, -0.04, 0.06], Z0, [1, 1.5, 1]));
  b.add(wax, chain([[0.2, 0.34, -0.2], [0.3, 0.28, -0.25], [0.38, 0.2, -0.24]], 0.07, 0.05));
  // wick + flame 0.68 → 0.94
  b.add(dark, limb([0, 0.68, 0], [0.02, 0.79, 0], 0.014, 0.01, 4), 0);
  flame(f, b, [0.02, 0.76, 0], 0.18);
  f.light(b.pt([0.02, 0.85, 0]), P.flame, 0.8);
}

/** Bramble: a knot of thorned vine walking on its own loops, one bloom held aloft. */
function bramble(f: Fig): void {
  const b = f.body;
  const vine = paint(dk(P.lichen, 0.45));
  const bark = paint(dk(P.wood, 0.75));
  const thorn = paint(dk(P.bone, 0.75));
  const loops: V3[][] = [
    [[-0.26, 0.03, 0.1], [-0.12, 0.4, 0.25], [0.16, 0.58, 0.02], [0.02, 0.3, -0.26], [-0.2, 0.05, -0.12]],
    [[0.26, 0.03, -0.1], [0.2, 0.36, 0.2], [-0.1, 0.63, 0.06], [-0.22, 0.4, -0.2], [0.1, 0.04, 0.22]],
    [[0, 0.3, 0], [0.08, 0.6, 0.05], [0.13, 0.8, 0]],
  ];
  const centre = new THREE.Vector3(0, 0.35, 0);
  loops.forEach((pts, li) => {
    b.add(li === 1 ? bark : vine, tube(pts, li === 2 ? 0.045 : 0.06, 12, 5), 1.5);
    const curve = new THREE.CatmullRomCurve3(pts.map(v3));
    const n = li === 2 ? 3 : 7;
    for (let i = 0; i < n; i++) {
      const p = curve.getPoint(0.08 + (0.84 * (i + f.rng() * 0.6)) / n);
      const d = p.clone().sub(centre).normalize();
      d.x += f.rng() - 0.5;
      d.y += f.rng() * 0.6;
      d.z += f.rng() - 0.5;
      d.normalize();
      const q = p.clone().addScaledVector(d, 0.16);
      b.add(thorn, limb([p.x, p.y, p.z], [q.x, q.y, q.z], 0.032, 0.002, 4), 0.3);
    }
  });
  // two grasping tendrils forward
  const w = b.sub([0.14, 0.5, 0.1]);
  f.parts.weapon = w.group;
  w.add(vine, chain([[0, 0, 0], [0.2, 0.06, 0.1], [0.34, -0.08, 0.08]], 0.04, 0.02, 5));
  w.add(thorn, limb([0.34, -0.08, 0.08], [0.44, -0.16, 0.06], 0.025, 0.002, 4), 0.3);
  b.add(vine, chain([[0.12, 0.42, -0.12], [0.28, 0.4, -0.2], [0.38, 0.26, -0.18]], 0.04, 0.02, 5));

  // the bloom 0.82 → ~1.0, nodding forward, a lit heart
  const h = b.sub([0.13, 0.8, 0], [0, 0, -0.75]);
  f.parts.head = h.group;
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * PI * 2 + 0.3;
    h.add(paint(P.oxblood), T(ico(0.1), polar(0.1, a, 0.04), [0.25 * Math.sin(a), 0, -0.25 * Math.cos(a)], [1, 0.3, 1]), 1.2);
  }
  h.add(vine, T(cone(0.07, 0.08, 5), [0, 0.02, 0], [PI, 0, 0]));
  emberDot(f, h, [0, 0.07, 0], 0.05, P.tallow, 2.0);
}

/** Wisp: a guttering flame adrift in what is left of its glass chimney. */
function wisp(f: Fig): void {
  const b = f.body;
  const WISP = 0x9fe8d0;
  const glass = paint(0x9db8b0, { transparent: true, opacity: 0.45, side: THREE.DoubleSide, rim: 1.6 });
  const metal = paint(dk(P.brass, 0.7));

  b.add(paint(P.brass), limb([0, 0, 0], [0.01, 0.43, 0], 0.012, 0.012, 4), 0); // flight peg
  const hv = b.sub([0, 0.46, 0], [0.06, 0, -0.1]);
  f.parts.floaty = [hv.group];
  // burner collar -0.12 → 0.03 with a snapped chain and a tail of soot
  hv.add(metal, lathe([[0, -0.12], [0.1, -0.12], [0.165, -0.04], [0.155, 0.03], [0, 0.02]], 7), 1.2);
  hv.add(metal, limb([0.12, -0.06, 0.05], [0.17, -0.2, 0.08], 0.012, 0.012, 4), 0);
  hv.add(paint(P.soot), T(cone(0.07, 0.2, 5), [0, -0.1, 0], [PI, 0, 0.2]), 1.5);
  // broken chimney: a ring of shards, two missing, all different heights
  for (let i = 0; i < 9; i++) {
    if (i === 2 || i === 6) continue;
    const a = (i / 9) * PI * 2 + 0.2;
    const h1 = 0.22 + f.rng() * 0.34;
    const h2 = 0.22 + f.rng() * 0.34;
    const shard = plate([[-0.052, 0], [0.052, 0], [0.04, h1], [-0.04, h2]], 0.01);
    // plate faces local Z: turn it so Z points radially outward, lean the top inward
    hv.add(glass, T(T(shard, Z0, [-0.1, 0, 0]), polar(0.145, a, 0.02), [0, PI / 2 - a, 0]), 0.6);
  }
  // the flame itself, with two cinder eyes
  const fl = flame(f, hv, [0, 0.03, 0], 0.46, WISP, 2.3);
  fl.add(glow(WISP, 2.3), T(lathe(FLAME_PROFILE, 5), [-0.05, 0, 0.03], [0, 1, 0.25], 0.26), 0.8);
  hv.add(paint(P.soot), T(ico(0.028), [0.125, 0.18, 0.055], Z0, [0.6, 1.4, 1]), 0);
  hv.add(paint(P.soot), T(ico(0.028), [0.125, 0.17, -0.055], Z0, [0.6, 1.2, 1]), 0);
  f.light(hv.pt([0, 0.22, 0]), WISP, 0.9);
}

/** Hollow Knight-errant: rusted plate streaked with verdigris, a notched sword, one horn left. */
function knight(f: Fig): void {
  const b = f.body;
  const plateMat = paint(dk(P.rust, 0.55));
  const deep = paint(dk(P.stone, 0.42));
  const patina = paint(P.verdigris);
  const steel = paint(P.stone);

  for (const s of [-1, 1]) {
    b.add(deep, limb([0.02, 0.05, 0.17 * s], [0, 0.56, 0.15 * s], 0.12, 0.14, 6), 1.2);
    b.add(plateMat, T(box(0.32, 0.11, 0.2), [0.08, 0.055, 0.17 * s], [0, 0.18 * s, 0]));
    b.add(plateMat, T(ico(0.1), [0.1, 0.36, 0.165 * s], Z0, [0.7, 1, 1])); // knee cops
  }
  // faulds 0.45 → 0.72, cuirass 0.68 → 1.34
  b.add(deep, lathe([[0, 0.45], [0.35, 0.45], [0.31, 0.62], [0.26, 0.72], [0, 0.72]], 8), 1.4);
  b.add(plateMat, lathe([[0, 0.68], [0.27, 0.7], [0.4, 1.05], [0.4, 1.2], [0.26, 1.32], [0, 1.34]], 8), 1.4);
  // verdigris weeping down the breastplate
  b.add(patina, limb(polar(0.385, 0.5, 1.2), polar(0.3, 0.55, 0.78), 0.035, 0.015, 4), 0.6);
  b.add(patina, limb(polar(0.39, -0.25, 1.15), polar(0.33, -0.2, 0.88), 0.03, 0.012, 4), 0.6);
  b.add(patina, limb(polar(0.39, 1.25, 1.18), polar(0.31, 1.2, 0.8), 0.03, 0.012, 4), 0.6);
  // pauldrons: mismatched, green with age
  b.add(patina, T(ico(0.2), [0, 1.25, 0.43], Z0, [1, 0.8, 1]), 1.3);
  b.add(plateMat, T(ico(0.23), [0.02, 1.2, -0.44], [0.3, 0, 0], [1, 0.75, 1]), 1.3);

  // right arm + notched sword, held out and up
  const arm = b.joint([0, 1.2, 0.45]); // swings from the shoulder
  f.parts.arm = arm.group;
  arm.add(deep, chain([[0, 1.2, 0.45], [0.15, 0.95, 0.52], [0.35, 0.85, 0.48]], 0.1, 0.085));
  arm.add(plateMat, T(ico(0.1), [0.35, 0.85, 0.48]));
  const w = arm.sub([0.35, 0.85, 0.48], [0, 0, -0.9]);
  f.parts.weapon = w.group;
  w.add(paint(P.wood), limb([0, -0.13, 0], [0, 0.1, 0], 0.025, 0.025, 5), 0.3);
  w.add(plateMat, T(ico(0.04), [0, -0.15, 0]), 0.3);
  w.add(plateMat, T(box(0.3, 0.05, 0.07), [0, 0.1, 0], [0, 0, 0.06]), 0.5);
  w.add(steel, plate([[-0.06, 0.1], [0.06, 0.1], [0.06, 0.4], [0.02, 0.45], [0.06, 0.5], [0.055, 0.85], [0, 1.0], [-0.055, 0.85], [-0.06, 0.62], [-0.025, 0.58], [-0.06, 0.54]], 0.03), 0.4);
  w.add(patina, T(box(0.05, 0.2, 0.036), [0.02, 0.26, 0], [0, 0, 0.1]), 0.3);

  // left arm + half a round shield
  b.add(deep, chain([[0, 1.18, -0.45], [0.1, 0.9, -0.52], [0.28, 0.76, -0.47]], 0.1, 0.085));
  const o = b.sub([0.34, 0.76, -0.44], [0, PI / 2 - 0.35, 0]);
  f.parts.offhand = o.group;
  o.add(deep, plate([[-0.26, -0.1], [-0.2, -0.22], [0, -0.3], [0.2, -0.22], [0.28, 0], [0.22, 0.2], [0.05, 0.12], [-0.04, 0.26], [-0.2, 0.18]], 0.05, 0.012), 1);
  o.add(patina, T(ico(0.08), [0, -0.02, 0.04], Z0, [1, 1, 0.6]), 0.5);

  // helm 1.34 → 1.74, bowed; a dull ember behind the slit
  const h = b.sub([0.03, 1.33, 0], [0.05, 0.2, -0.14]);
  f.parts.head = h.group;
  h.add(plateMat, lathe([[0, 0], [0.17, 0], [0.2, 0.14], [0.17, 0.3], [0.06, 0.4], [0, 0.4]], 8), 1.3);
  h.add(deep, T(box(0.05, 0.3, 0.035), [0.175, 0.2, 0]), 0.3); // nasal ridge
  h.add(glow(P.ember, 1.8), T(box(0.03, 0.028, 0.1), [0.172, 0.19, 0.075], [0, -0.35, 0]), 0);
  h.add(glow(P.ember, 1.8), T(box(0.03, 0.028, 0.1), [0.172, 0.19, -0.075], [0, 0.35, 0]), 0);
  h.add(paint(dk(P.bone, 0.7)), T(cone(0.05, 0.26, 5), [0, 0.28, -0.13], [-0.7, 0, 0.2]), 0.8); // the horn that is left
  h.add(paint(dk(P.bone, 0.7)), T(cyl(0.035, 0.05, 0.07, 5), [0, 0.28, 0.13], [0.7, 0, 0]), 0.8); // the stump
}

/** Witch: bent double under a crooked hat, ladle brimming with something bright. */
function witch(f: Fig): void {
  const b = f.body;
  const robe = paint(dk(P.moth, 0.5));
  const dark = paint(P.soot);
  const skin = paint(dk(P.lichen, 1.05));
  const BREW = 0x86f06a;

  // skirt 0 → 0.62 upright, then the back bends forward to the shoulders at (0.26, 0.92)
  b.add(robe, lathe([[0, 0], [0.36, 0], [0.37, 0.05], [0.27, 0.35], [0.2, 0.6], [0, 0.62]], 8), 1.8);
  b.add(robe, limb([0.02, 0.55, 0], [0.26, 0.92, 0], 0.2, 0.17, 7), 1.4);
  b.add(robe, T(ico(0.2, 1), [0.1, 0.9, 0], Z0, [1.1, 0.9, 1.05]), 1.6); // the hump
  b.add(dark, lathe([[0, 0.72], [0.25, 0.7], [0.2, 0.92], [0, 0.96]], 6, (3 * PI) / 2 - 1.3, 2.6), 2); // shawl
  b.add(paint(P.rust), T(cyl(0.2, 0.21, 0.04, 8), [0.02, 0.58, 0]), 0.6);

  // right arm: the ladle, thrust out
  const arm = b.joint([0.24, 0.86, 0.19]); // swings from the shoulder
  f.parts.arm = arm.group;
  arm.add(robe, chain([[0.24, 0.86, 0.19], [0.38, 0.72, 0.27], [0.5, 0.72, 0.3]], 0.065, 0.04));
  arm.add(skin, T(ico(0.045), [0.5, 0.72, 0.3]));
  const w = arm.sub([0.5, 0.72, 0.3], [0, 0, -0.45]);
  f.parts.weapon = w.group;
  w.add(paint(P.wood), limb([0, -0.3, 0], [0, 0.5, 0], 0.02, 0.016, 5), 0.3);
  w.add(dark, T(lathe([[0, 0], [0.07, 0.01], [0.105, 0.07], [0.105, 0.115], [0, 0.095]], 7), [0.03, 0.47, 0], [0, 0, 0.45]), 0.5);
  const brew = emberDot(f, w, [-0.015, 0.575, 0], 0.07, BREW, 2.1, [1, 0.5, 1]);
  f.light(brew.pt(Z0), BREW, 0.7);
  // left arm: a claw, held low
  b.add(robe, chain([[0.24, 0.86, -0.19], [0.36, 0.66, -0.26], [0.46, 0.56, -0.26]], 0.065, 0.04));
  const o = b.sub([0.46, 0.56, -0.26]);
  f.parts.offhand = o.group;
  o.add(skin, T(ico(0.045), Z0));
  for (const dz of [-0.04, 0, 0.04]) o.add(skin, limb([0.02, 0, dz], [0.13, -0.05 + Math.abs(dz), dz * 1.8], 0.014, 0.003, 4), 0);

  // head at 0.95, jutting forward; hat to ~1.5 with its tip folded back
  const h = b.sub([0.31, 0.93, 0], [0.1, 0.25, -0.2]);
  f.parts.head = h.group;
  h.add(skin, T(ico(0.13, 1), [0.02, 0.1, 0], Z0, [1, 1.05, 0.9]));
  h.add(skin, T(cone(0.042, 0.22, 4), [0.11, 0.11, 0], [0, 0, -PI / 2 - 0.35])); // nose
  h.add(skin, T(cone(0.04, 0.12, 4), [0.08, 0.02, 0], [0, 0, -PI / 2 - 0.9])); // chin
  eyes(h, paint(P.bone), 0.125, 0.14, 0.06, 0.02);
  for (const s of [-1, 1]) h.add(paint(dk(P.bone, 0.75)), T(cone(0.05, 0.3, 4), [-0.04, 0.13, 0.11 * s], [PI - 0.15 * s, 0, 0.15]), 1.5); // lank hair
  const hat = h.frame([0, 0.2, 0], [0.12, 0, 0.2]);
  hat.add(dark, cyl(0.31, 0.33, 0.03, 8), 2);
  hat.add(dark, T(cyl(0.07, 0.17, 0.24, 7), [0, 0.02, 0]), 1.3);
  hat.add(dark, T(cone(0.075, 0.26, 6), [-0.005, 0.24, 0], [0, 0, 0.85]), 1.3); // the bend
  hat.add(paint(P.rust), T(cyl(0.165, 0.172, 0.045, 7), [0, 0.03, 0]), 0.5);
}

/** Hound: lean, every rib showing, head low, eyes like coals. */
function hound(f: Fig): void {
  const b = f.body;
  const hide = paint(P.soot);
  const rib = paint(dk(P.bone, 0.55));
  const bone = paint(P.bone);

  b.add(hide, T(ico(0.2, 1), [0.16, 0.52, 0], Z0, [1.2, 1.1, 0.8]), 1.2); // deep chest
  b.add(hide, limb([0.1, 0.52, 0], [-0.28, 0.5, 0], 0.15, 0.08, 6)); // tucked belly
  b.add(hide, T(ico(0.13), [-0.3, 0.5, 0], Z0, [1.1, 1.1, 0.85]));
  for (let i = 0; i < 4; i++) {
    const x = 0.1 - i * 0.085;
    const r = 0.15 - i * 0.016;
    for (const s of [-1, 1]) b.add(rib, T(box(0.026, r * 1.5, 0.03), [x, 0.5, (r - 0.004) * s], [0, 0, 0.3]), 0.3);
  }
  for (let i = 0; i < 4; i++) b.add(hide, T(cone(0.03, 0.09, 4), [0.12 - i * 0.12, 0.68 - i * 0.035, 0], [0, 0, 0.5]), 0.5); // spine ridge
  for (const s of [-1, 1]) {
    b.add(hide, chain([[0.2, 0.44, 0.11 * s], [0.27, 0.22, 0.11 * s], [0.23, 0.03, 0.11 * s]], 0.05, 0.028, 5));
    b.add(hide, T(box(0.1, 0.04, 0.06), [0.26, 0.02, 0.11 * s]), 0.4);
    b.add(hide, chain([[-0.3, 0.46, 0.1 * s], [-0.4, 0.24, 0.1 * s], [-0.31, 0.03, 0.1 * s]], 0.06, 0.028, 5));
    b.add(hide, T(box(0.1, 0.04, 0.06), [-0.28, 0.02, 0.1 * s]), 0.4);
  }
  b.add(hide, chain([[-0.4, 0.54, 0], [-0.47, 0.4, 0.02], [-0.44, 0.26, 0.04]], 0.03, 0.012, 4), 0.4); // tail tucked
  b.add(hide, limb([0.26, 0.6, 0], [0.4, 0.74, 0], 0.095, 0.07, 6)); // neck

  // head at 0.74, slung low, jaw open
  const h = b.sub([0.4, 0.74, 0], [0.08, 0.2, -0.3]);
  f.parts.head = h.group;
  h.add(hide, T(ico(0.1), [0.02, 0.02, 0], Z0, [1.1, 1, 0.95]));
  h.add(hide, T(cyl(0.035, 0.068, 0.21, 5), [0.05, 0.005, 0], [0, 0, -PI / 2]));
  h.add(hide, T(box(0.17, 0.026, 0.07), [0.14, -0.075, 0], [0, 0, -0.3]), 0.4);
  for (const s of [-1, 1]) {
    h.add(bone, T(cone(0.012, 0.045, 3), [0.22, -0.03, 0.025 * s], [PI, 0, 0]), 0);
    h.add(bone, T(cone(0.012, 0.04, 3), [0.19, -0.095, 0.025 * s]), 0);
    h.add(hide, T(cone(0.035, 0.15, 4), [-0.03, 0.08, 0.065 * s], [0.3 * s, 0, 0.7]), 0.5); // ears laid back
    h.add(glow(P.ember, 2.3), T(ico(0.027), [0.075, 0.062, 0.073 * s]), 0);
  }
}

/** Wax Golem: a hulk of old tallow with candle stubs sunk into its shoulders. */
function golem(f: Fig): void {
  const b = f.body;
  const wax = paint(dk(P.wax, 0.72));
  const old = paint(dk(P.tallow, 0.62));
  const dark = paint(P.soot);

  for (const s of [-1, 1]) {
    b.add(old, T(cyl(0.2, 0.27, 0.52, 7), [0, 0, 0.26 * s]), 2);
    b.add(old, T(ico(0.2), [0.12, 0.03, 0.28 * s], Z0, [1.2, 0.3, 1]), 1.5); // wax pooling round the feet
  }
  // torso 0.42 → 1.47, shoulders far wider than the hips, leaning in
  b.add(wax, T(lathe([[0, 0], [0.4, 0.02], [0.5, 0.35], [0.56, 0.7], [0.46, 0.95], [0.2, 1.05], [0, 1.06]], 8), [0, 0.42, 0], [0, 0, -0.1]), 2.6);
  b.add(old, T(ico(0.3, 1), [0.24, 0.8, 0], Z0, [0.7, 1.1, 1.2]), 2); // sagging belly
  for (let i = 0; i < 6; i++) {
    const a = 0.4 + i * 1.05;
    const y = 0.8 + f.rng() * 0.5;
    b.add(wax, limb(polar(0.5, a, y), polar(0.53, a, y - 0.2 - f.rng() * 0.15), 0.04, 0.05, 5));
  }

  // arms: knuckles nearly on the ground. Right arm is the weapon, pivot at the shoulder.
  const w = b.sub([0.05, 1.3, 0.48]);
  f.parts.weapon = w.group;
  w.add(wax, T(ico(0.24, 1), Z0, Z0, [1, 0.9, 1]), 2);
  w.add(wax, chain([[0, 0, 0], [0.15, -0.45, 0.13], [0.36, -0.85, 0.1]], 0.17, 0.2, 7), 2);
  w.add(old, T(ico(0.25, 1), [0.38, -0.88, 0.1]), 2);
  const o = b.sub([0.05, 1.3, -0.48]);
  f.parts.offhand = o.group;
  o.add(wax, T(ico(0.26, 1), Z0, Z0, [1, 0.9, 1]), 2);
  o.add(wax, chain([[0, 0, 0], [0.1, -0.42, -0.13], [0.26, -0.78, -0.12]], 0.17, 0.2, 7), 2);
  o.add(old, T(ico(0.25, 1), [0.28, -0.82, -0.12]), 2);

  // small head sunk between the shoulders at 1.38 → 1.6
  const h = b.sub([0.17, 1.38, 0], [0, 0.15, -0.15]);
  f.parts.head = h.group;
  h.add(wax, T(ico(0.18, 1), [0, 0.08, 0], Z0, [1, 0.9, 1]), 2);
  h.add(dark, T(ico(0.04), polar(0.155, 0.5, 0.11), Z0, [0.6, 1.5, 1]), 0.4);
  h.add(dark, T(ico(0.045), polar(0.155, -0.5, 0.09), Z0, [0.6, 1.8, 1]), 0.4);
  h.add(dark, T(box(0.05, 0.03, 0.14), [0.16, 0.0, 0], [0.15, 0, 0]), 0.4);

  // candle stubs sunk into the shoulders and skull
  candle(f, b, [-0.05, 1.47, 0.4], 0.06, 0.2, 0.13, [0.15, 0, 0.1]);
  candle(f, b, [-0.1, 1.5, -0.36], 0.065, 0.13, 0.12, [-0.2, 0, 0.05]);
  candle(f, b, [-0.22, 1.42, 0.06], 0.055, 0.26, 0.13, [0, 0, 0.2]);
  candle(f, h, [-0.02, 0.21, 0.02], 0.05, 0.09, 0.11, [0, 0, 0.1]);
  f.light(b.pt([-0.1, 1.8, 0]), P.flame, 1.1);
}

/** Mimic: a strongbox that yawns open on coin teeth and a tongue of wax. */
function mimic(f: Fig): void {
  const b = f.body;
  const wood = paint(P.wood);
  const brass = paint(P.brass);
  const dark = paint(P.soot);
  const coin = paint(P.tallow);

  // chest 0.02 → 0.32 on four squat feet
  b.add(wood, T(box(0.6, 0.3, 0.44), [0, 0.17, 0]), 1.6);
  for (const [x, z] of [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const) b.add(dark, T(box(0.12, 0.07, 0.12), [0.24 * x, 0.035, 0.17 * z], [0, 0.4 * x * z, 0]));
  for (const x of [-0.2, 0.2]) b.add(brass, T(box(0.06, 0.31, 0.46), [x, 0.17, 0]), 0.6);
  b.add(brass, T(box(0.03, 0.12, 0.1), [0.305, 0.2, 0]), 0.5); // lock plate
  b.add(dark, T(box(0.54, 0.02, 0.38), [0, 0.325, 0]), 0); // the dark inside
  for (let i = 0; i < 5; i++) b.add(coin, T(disc(0.045, 0.014, 7), [0.285, 0.35, -0.16 + i * 0.08], [0.2 * (i % 2 ? 1 : -1), PI / 2, 0]), 0.3); // lower coin teeth

  // lid: hinged at the back, thrown open ~43°
  const h = b.sub([-0.3, 0.33, 0], [0, 0, 0.75]);
  f.parts.head = h.group;
  h.add(wood, T(box(0.6, 0.05, 0.44), [0.3, 0.025, 0]), 1.4);
  h.add(wood, T(cyl(0.22, 0.22, 0.6, 8), [0, 0.07, 0], [0, 0, -PI / 2], [0.5, 1, 1]), 1.4); // vaulted top
  for (const x of [0.1, 0.5]) h.add(brass, T(box(0.06, 0.21, 0.46), [x, 0.08, 0]), 0.6);
  for (let i = 0; i < 4; i++) h.add(coin, T(disc(0.045, 0.014, 7), [0.595, -0.035, -0.12 + i * 0.08], [0.2 * (i % 2 ? -1 : 1), PI / 2, 0]), 0.3); // upper coin teeth
  // eyes far back in the dark
  eyes(b, glow(P.ember, 2.3), 0.04, 0.42, 0.12, 0.036);
  // wax tongue lolling out over the rim
  const w = b.sub([0, 0.34, 0]);
  f.parts.weapon = w.group;
  f.swing = 0.35; // a full swing would put the tongue through the base
  w.add(paint(P.wax), T(tube([[-0.1, 0, 0], [0.22, 0.09, 0.04], [0.42, 0, 0.09], [0.56, -0.2, 0.03], [0.63, -0.14, 0]], 0.07, 12, 5), Z0, Z0, [1, 0.7, 1.2]), 1);
}

/** Cultist: hooded, bowed, both hands on a long candle-snuffer. */
function cultist(f: Fig): void {
  const b = f.body;
  const robe = paint(dk(P.oxblood, 0.62));
  const dark = paint(P.soot);
  const metal = paint(dk(P.brass, 0.75));

  b.add(robe, lathe([[0, 0], [0.3, 0], [0.31, 0.05], [0.22, 0.5], [0.18, 0.95], [0.21, 1.05], [0.1, 1.12], [0, 1.12]], 8), 1.6); // robe 0 → 1.12
  b.add(paint(P.tallow), T(cyl(0.2, 0.205, 0.04, 8), [0, 0.7, 0]), 0.6); // cord
  b.add(paint(P.tallow), limb([0.14, 0.7, 0.14], [0.17, 0.45, 0.17], 0.015, 0.015, 4), 0);
  b.add(paint(P.bone), T(box(0.03, 0.3, 0.13), [0.2, 0.86, 0], [0, 0, 0.06]), 0.5); // stole
  // bell sleeves meeting on the pole
  for (const s of [-1, 1]) b.add(robe, chain([[0.05, 1.0, 0.2 * s], [0.2, 0.8, 0.2 * s], [0.32, 0.82, 0.09 * s]], 0.07, 0.1));
  const w = b.sub([0.34, 0.82, 0], [0, 0, -0.25]);
  f.parts.weapon = w.group;
  w.add(metal, limb([0, -0.62, 0], [0, 0.66, 0], 0.018, 0.018, 5), 0);
  w.add(metal, limb([0, 0.66, 0], [0.15, 0.74, 0], 0.016, 0.014, 4), 0);
  w.add(metal, T(lathe([[0, 0], [0.09, 0], [0.07, 0.1], [0.022, 0.16], [0, 0.16]], 6), [0.15, 0.57, 0]), 0.5); // the snuffer bell
  w.add(dark, T(ico(0.05), [0, 0.02, 0]));

  // hood 1.08 → 1.5, bowed; one cold point of light in the dark of it
  const h = b.sub([0.02, 1.08, 0], [0.05, 0.2, -0.22]);
  f.parts.head = h.group;
  h.add(robe, lathe([[0, 0], [0.18, 0], [0.21, 0.14], [0.17, 0.3], [0.06, 0.4], [0, 0.42]], 7), 1.6);
  h.add(robe, T(cone(0.07, 0.2, 5), [-0.03, 0.36, 0], [0, 0, 1.3]), 1.4); // hood tip fallen back
  h.add(dark, T(ico(0.125), [0.115, 0.16, 0], Z0, [0.55, 1.05, 0.85]), 0.3);
  h.add(glow(P.frost, 1.8), T(ico(0.022), [0.19, 0.17, 0.02]), 0);
}

/** Wraith: a tattered shroud hanging in the air round a hollow face. */
function wraith(f: Fig): void {
  const b = f.body;
  const shroud = paint(dk(P.bone, 0.42), { side: THREE.DoubleSide });
  const dark = paint(P.soot);
  const bone = paint(dk(P.bone, 0.85));

  const hv = b.sub([0, 0.22, 0], [0, 0, -0.1]);
  f.parts.floaty = [hv.group];
  // shroud 0 → 1.25 (hover frame), open and ragged below
  hv.add(shroud, lathe([[0.22, 0], [0.31, 0.25], [0.24, 0.6], [0.2, 0.95], [0.27, 1.1], [0.14, 1.22], [0, 1.25]], 9), 2.4);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * PI * 2 + 0.3;
    const len = 0.12 + f.rng() * 0.16;
    hv.add(shroud, T(cone(0.085, len, 4), polar(0.2, a, 0.03), [PI + 0.3 * Math.sin(a), 0, 0.25 + 0.3 * Math.cos(a)]), 2);
  }
  hv.add(shroud, T(plate([[0, 0], [-0.3, -0.12], [-0.55, 0.05], [-0.4, 0.2], [-0.5, 0.42], [-0.1, 0.5]], 0.02), [-0.12, 0.45, 0], [0, 0.15, 0]), 2); // rag streaming behind

  // arms: sleeves, then bare bone reaching
  const arm = (s: number, lift: number): Pen => {
    const p = hv.sub([0.05, 1.02, 0.23 * s]);
    p.add(shroud, limb([0, 0, 0], [0.26, -0.12 + lift, 0.04 * s], 0.08, 0.11, 6), 1.6);
    p.add(bone, limb([0.24, -0.11 + lift, 0.04 * s], [0.46, -0.02 + lift * 1.6, 0.03 * s], 0.022, 0.018, 4), 0);
    for (const dz of [-0.035, 0, 0.035]) {
      p.add(bone, limb([0.46, -0.02 + lift * 1.6, 0.03 * s], [0.58, -0.08 + lift * 1.6 + Math.abs(dz), 0.03 * s + dz * 2], 0.012, 0.003, 3), 0);
    }
    return p;
  };
  f.parts.weapon = arm(1, 0.12).group;
  f.parts.offhand = arm(-1, 0).group;

  // hood at 1.2 → 1.56; nothing inside but two cold lights
  const h = hv.sub([0.03, 1.2, 0], [0.08, 0.25, -0.12]);
  f.parts.head = h.group;
  h.add(paint(dk(P.bone, 0.42)), lathe([[0, 0], [0.17, 0], [0.21, 0.14], [0.17, 0.3], [0.07, 0.4], [0, 0.42]], 7), 1.8);
  h.add(paint(dk(P.bone, 0.42)), T(cone(0.08, 0.24, 5), [-0.04, 0.36, 0], [0, 0, 1.2]), 1.6); // hood point trailing
  h.add(dark, T(ico(0.15), [0.12, 0.17, 0], Z0, [0.55, 1.1, 0.95]), 0.2);
  eyes(h, glow(P.frost, 2.0), 0.2, 0.19, 0.055, 0.026);
}

// ---------------------------------------------------------------------------------------
// BOSSES (nominal body height ≈ 2.6–3.1 above a 0.2 tiered base)
// ---------------------------------------------------------------------------------------

/** The Bellringer: a gaunt giant bent under a cracked bell slung from a yoke; the clapper glows. */
function bellringer(f: Fig): void {
  const b = f.body;
  const rag = paint(dk(P.wood, 0.62));
  const dark = paint(P.soot);
  const skin = paint(dk(P.bone, 0.62));
  const wood = paint(P.wood);
  const bellMat = paint(dk(P.brass, 0.8), { side: THREE.DoubleSide });
  const patina = paint(P.verdigris);

  // long bent legs 0 → 1.1
  for (const s of [-1, 1]) {
    b.add(skin, chain([[0.15, 0.08, 0.3 * s], [0.36, 0.6, 0.32 * s], [0, 1.1, 0.22 * s]], 0.09, 0.13, 6), 1.2);
    b.add(dark, T(box(0.46, 0.13, 0.25), [0.24, 0.065, 0.3 * s], [0, 0.15 * s, 0]), 1.2);
    b.add(rag, T(ico(0.13), [0.37, 0.6, 0.32 * s]), 1.5); // knee wraps
  }
  // loincloth 0.7 → 1.2, torso rising forward to the shoulders at (0.55, 1.9), hump on top to 2.45
  b.add(paint(P.rust), lathe([[0, 0.7], [0.36, 0.7], [0.31, 1.15], [0, 1.2]], 8), 2.4);
  b.add(rag, limb([0, 1.1, 0], [0.55, 1.9, 0], 0.3, 0.4, 8), 1.8);
  b.add(rag, T(ico(0.45, 1), [0.3, 2.05, 0], Z0, [1.1, 0.9, 1.05]), 2);
  for (let i = 0; i < 4; i++) b.add(skin, T(cone(0.05, 0.12, 4), [0.02 + i * 0.09, 1.28 + i * 0.17, 0], [0, 0, 0.9]), 0.6); // spine knobs... through the rags
  b.add(skin, limb([0.62, 1.95, 0], [0.86, 1.86, 0], 0.13, 0.1, 6)); // neck

  // the yoke: a beam over the hump, bell slung from the rear end
  b.add(wood, limb([0.72, 2.34, 0], [-0.78, 2.62, 0], 0.075, 0.065, 6), 1);
  b.add(paint(P.rust), T(cyl(0.11, 0.11, 0.12, 6), [0.28, 2.37, 0], [0, 0, PI / 2 - 0.18]), 0.8); // lashing
  b.add(paint(P.rust), limb([-0.62, 2.6, 0], [-0.6, 2.46, 0], 0.03, 0.03, 4), 0.3);
  const bell = b.sub([-0.6, 2.48, 0], [0.06, 0, -0.08]);
  f.parts.offhand = bell.group;
  const bellProf: P2[] = [[0, 0], [0.12, 0], [0.2, -0.1], [0.3, -0.45], [0.38, -0.8], [0.52, -1.0], [0.56, -1.06]];
  bell.add(bellMat, lathe(bellProf, 10), 1.2);
  bell.add(patina, T(cyl(0.39, 0.37, 0.05, 10, true), [0, -0.82, 0]), 1.2);
  bell.add(patina, T(cyl(0.215, 0.2, 0.04, 10, true), [0, -0.14, 0]), 1.2);
  // the crack, on the side the audience sees
  const crack: V3[] = [[0.04, -1.04, 0.56], [0.1, -0.86, 0.41], [-0.02, -0.7, 0.36], [0.06, -0.52, 0.31]];
  for (let i = 0; i < crack.length - 1; i++) {
    const a = crack[i];
    const c = crack[i + 1];
    if (a && c) bell.add(dark, limb(a, c, 0.03 - i * 0.007, 0.022 - i * 0.007, 4), 0);
  }
  bell.add(dark, limb([0, -0.1, 0], [0.02, -0.98, 0], 0.02, 0.02, 4), 0); // clapper rod
  const clap = emberDot(f, bell, [0.02, -1.08, 0], 0.13, P.ember, 2.4);
  f.light(clap.pt(Z0), P.ember, 1.5);

  // right arm (audience side): drags a bell-mallet
  const arm = b.joint([0.5, 1.92, 0.42]); // swings from the shoulder
  f.parts.arm = arm.group;
  arm.add(skin, chain([[0.5, 1.92, 0.42], [0.76, 1.32, 0.54], [0.95, 0.82, 0.52]], 0.1, 0.07, 6), 1.2);
  const w = arm.sub([0.95, 0.8, 0.52], [0.1, 0, 0.25]);
  f.parts.weapon = w.group;
  w.add(skin, T(ico(0.1), Z0));
  w.add(wood, limb([0, 0.2, 0], [0, -0.56, 0], 0.03, 0.035, 5), 0.4);
  w.add(wood, T(box(0.34, 0.22, 0.22), [0, -0.6, 0]), 1.5);
  w.add(paint(dk(P.brass, 0.8)), T(box(0.05, 0.24, 0.24), [0.12, -0.6, 0]), 0.6);
  w.add(paint(dk(P.brass, 0.8)), T(box(0.05, 0.24, 0.24), [-0.12, -0.6, 0]), 0.6);
  // left arm: reaches up to steady the yoke
  b.add(skin, chain([[0.5, 1.92, -0.42], [0.84, 2.0, -0.44], [0.72, 2.3, -0.12]], 0.1, 0.07, 6), 1.2);
  b.add(skin, T(ico(0.1), [0.72, 2.32, -0.1]));

  // head hanging low at 1.85: long jaw, pits for eyes, a rag hood
  const h = b.sub([0.86, 1.85, 0], [0.1, 0.3, -0.55]);
  f.parts.head = h.group;
  h.add(skin, T(ico(0.2, 1), [0.04, 0.1, 0], Z0, [1.05, 1.2, 0.9]), 1.5);
  h.add(skin, T(box(0.2, 0.09, 0.17), [0.12, -0.08, 0], [0, 0, -0.2]), 1.2); // jaw
  h.add(dark, T(ico(0.05), polar(0.2, 0.42, 0.14), Z0, [0.6, 1.2, 1]), 0.3);
  h.add(dark, T(ico(0.05), polar(0.2, -0.42, 0.14), Z0, [0.6, 1.2, 1]), 0.3);
  h.add(rag, lathe([[0.2, 0.02], [0.235, 0.16], [0.17, 0.33], [0, 0.37]], 7, (3 * PI) / 2 - 1.7, 3.4), 2);
}

/** The Broodmother: moth matriarch reared up under vast patterned wings, egg-lanterns hanging beneath. */
function broodmother(f: Fig): void {
  const b = f.body;
  const dusk = paint(dk(P.moth, 0.5));
  const pale = paint(dk(P.bone, 0.62));
  const bone = paint(P.bone);
  const dark = paint(P.soot);
  const wingA = paint(dk(P.moth, 0.8), { side: THREE.DoubleSide });
  const wingB = paint(dk(P.moth, 0.48), { side: THREE.DoubleSide });
  const EGG = 0xffd27a;

  // abdomen coiled along the base, in banded segments
  b.add(pale, T(ico(0.5, 1), [-0.2, 0.55, 0], Z0, [1.1, 1, 1]), 2);
  b.add(dusk, T(ico(0.4, 1), [-0.56, 0.38, 0.03]), 2);
  b.add(pale, T(ico(0.28, 1), [-0.85, 0.27, 0.08]), 2);
  b.add(dusk, T(cone(0.17, 0.3, 6), [-0.98, 0.2, 0.1], [0, 0, PI / 2 + 0.2]), 1.5);
  // thorax 0.85 → 1.7, upright
  b.add(dusk, limb([-0.15, 0.8, 0], [0.05, 1.2, 0], 0.32, 0.3, 7), 1.6);
  b.add(dusk, T(ico(0.42, 1), [0.05, 1.25, 0], Z0, [0.9, 1.2, 0.9]), 1.6);
  // fur ruff 1.5 → 1.78: a collar plus a ring of tufts
  b.add(bone, lathe([[0, 1.5], [0.24, 1.5], [0.46, 1.62], [0.3, 1.76], [0, 1.76]], 9), 3);
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * PI * 2 + 0.2;
    b.add(bone, limb(polar(0.32, a, 1.62), polar(0.56 + f.rng() * 0.08, a, 1.7 + f.rng() * 0.12), 0.09, 0.004, 4), 1);
  }

  const WING = 1.24;
  // wings: 2 pivots at the shoulders; span runs up, out and back so they read from front and side
  f.parts.wings = [];
  for (const s of [-1, 1]) {
    const wp = b.sub([-0.1, 1.45, 0.2 * s], eul([-0.62, 0.6, 0.45 * s], [0, 1, 0]));
    f.parts.wings.push(wp.group);
    wp.add(wingA, T(plate([[0, 0], [0.3, 0.35], [0.9, 0.55], [1.45, 0.45], [1.56, 0.2], [1.3, -0.1], [0.7, -0.25], [0.2, -0.2]], 0.04), Z0, Z0, WING), 2);
    wp.add(wingB, T(T(plate([[0, -0.05], [0.6, -0.28], [1.0, -0.6], [0.9, -0.95], [0.5, -1.0], [0.15, -0.6]], 0.04), [0, 0, -0.02 * s]), Z0, Z0, WING), 2);
    wp.add(wingB, T(T(plate([[0.9, 0.55], [1.45, 0.45], [1.56, 0.2], [1.4, 0.26], [0.95, 0.42]], 0.055), Z0), Z0, Z0, WING), 1); // dark leading band
    wp.add(paint(P.tallow), T(T(disc(0.21, 0.07, 9), [1.0, 0.16, 0]), Z0, Z0, WING), 0.6); // eye-spot
    wp.add(dark, T(T(disc(0.125, 0.09, 8), [1.01, 0.16, 0]), Z0, Z0, WING), 0.4);
    wp.add(bone, T(T(disc(0.05, 0.11, 6), [1.04, 0.2, 0]), Z0, Z0, WING), 0.2);
    wp.add(paint(P.oxblood), T(T(disc(0.16, 0.07, 8), [0.6, -0.6, -0.02 * s]), Z0, Z0, WING), 0.5);
    wp.add(dark, T(T(disc(0.075, 0.09, 6), [0.6, -0.6, -0.02 * s]), Z0, Z0, WING), 0.3);
    for (const [x, y] of [[0.45, 0.2], [0.75, -0.02], [1.3, 0.05]] as const) wp.add(bone, T(T(disc(0.04, 0.06, 5), [x, y, 0]), Z0, Z0, WING), 0.2);
  }

  // four arms. Upper pair are weapon/offhand; lower pair cradle egg threads.
  const upper = (s: number): Pen => {
    const p = b.sub([0.3, 1.3, 0.2 * s]);
    p.add(dark, chain([[0, 0, 0], [0.3, -0.18, 0.16 * s], [0.46, -0.52, 0.1 * s]], 0.045, 0.03, 5), 0.6);
    p.add(dark, limb([0.46, -0.52, 0.1 * s], [0.58, -0.66, 0.08 * s], 0.03, 0.003, 4), 0.2);
    return p;
  };
  f.parts.weapon = upper(1).group;
  f.parts.offhand = upper(-1).group;
  for (const s of [-1, 1]) b.add(dark, chain([[0.25, 1.05, 0.25 * s], [0.5, 0.82, 0.42 * s], [0.56, 0.52, 0.38 * s]], 0.04, 0.025, 5), 0.6);

  // egg-lanterns: glowing eggs on threads, each capped in a husk
  const egg = (hang: V3, drop: number, r: number): Pen => {
    b.add(bone, limb(hang, [hang[0], hang[1] - drop, hang[2]], 0.01, 0.01, 3), 0);
    const e = b.sub([hang[0], hang[1] - drop, hang[2]], Z0, true);
    e.add(glow(EGG, 1.9), T(ico(r, 1), [0, -r * 1.05, 0], Z0, [0.85, 1.2, 0.85]), 0.6);
    e.add(pale, T(cone(r * 0.75, r * 0.6, 5), [0, -r * 0.42, 0]), 0.6);
    (f.parts.flames ??= []).push(e.group);
    return e;
  };
  egg([0.56, 0.52, 0.38], 0.08, 0.12);
  egg([0.56, 0.52, -0.38], 0.14, 0.1);
  const mid = egg([0.36, 1.0, 0], 0.22, 0.14);
  egg([-0.2, 0.2, 0.62], 0.0, 0.11);
  b.add(bone, limb([-0.2, 0.2, 0.62], [-0.15, 0.6, 0.42], 0.01, 0.01, 3), 0);
  f.light(mid.pt([0, -0.15, 0]), EGG, 1.4);

  // head 1.75 → ~2.2, antennae towering behind
  const h = b.sub([0.12, 1.74, 0], [0.05, 0.2, -0.2]);
  f.parts.head = h.group;
  h.add(dusk, T(ico(0.25, 1), [0.03, 0.2, 0], Z0, [1, 0.95, 1]), 1.5);
  for (const s of [-1, 1]) {
    h.add(paint(P.ink), T(ico(0.105, 1), polar(0.19, 0.75 * s, 0.25), Z0, [0.9, 1.25, 0.9]), 0.5); // compound eyes
    h.add(glow(EGG, 1.5), T(ico(0.022), polar(0.275, 0.7 * s, 0.29)), 0); // a glint in each
    h.add(bone, T(plate(FEATHER, 0.02), [-0.02, 0.38, 0.1 * s], [0.5 * s, 0, 0.6], 1.9), 0);
  }
  h.add(paint(P.rust), T(ring(0.08, 0.022, 8, 4.6), [0.27, 0.08, 0], [0, 0, -1]), 0.3); // coiled proboscis
}

/** The Tallow King: a colossal candle that crowned itself; wax robes pool over the base, every wick lit. */
function tallowking(f: Fig): void {
  const b = f.body;
  const wax = paint(P.wax);
  const old = paint(dk(P.wax, 0.74));
  const dark = paint(P.soot);
  const brass = paint(P.brass);
  const robe: P2[] = [[0, 0], [1.02, 0], [1.05, 0.05], [0.94, 0.12], [0.8, 0.2], [0.66, 0.6], [0.55, 1.2], [0.5, 1.7], [0.58, 1.95], [0.45, 2.15], [0.22, 2.25], [0, 2.26]];

  b.add(old, lathe(robe, 12), 3.2); // robes 0 → 2.26
  for (let i = 0; i < 6; i++) {
    const a = 0.3 + i * 1.05 + f.rng() * 0.3;
    b.add(wax, T(ico(0.22, 1), polar(0.86, a, 0.06), Z0, [1.1, 0.3, 1.1]), 2); // pooled lobes
  }
  for (let i = 0; i < 12; i++) {
    const a = 0.25 + i * 0.52 + f.rng() * 0.2;
    const y0 = 0.8 + f.rng() * 1.1;
    const y1 = y0 - 0.22 - f.rng() * 0.3;
    b.add(wax, limb(polar(profR(robe, y0) - 0.02, a, y0), polar(profR(robe, y1) + 0.035, a, y1), 0.045, 0.055, 5), 1);
    b.add(wax, T(ico(0.075), polar(profR(robe, y1) + 0.04, a, y1 - 0.03)), 1);
  }
  // oxblood mantle over the shoulders and down the back, tallow-trimmed
  b.add(paint(P.oxblood, { side: THREE.DoubleSide }), lathe([[0.74, 0.55], [0.63, 1.2], [0.64, 1.95], [0.5, 2.14], [0.3, 2.24]], 9, (3 * PI) / 2 - 2.0, 4.0), 2.2);
  b.add(paint(P.tallow), T(lathe([[0.3, 2.2], [0.56, 2.08], [0.6, 1.98]], 9, (3 * PI) / 2 - 2.05, 4.1), [0, 0.03, 0]), 1.5);

  // right arm: sceptre planted forward
  const arm = b.joint([0.1, 1.95, 0.55]); // swings from the shoulder
  f.parts.arm = arm.group;
  arm.add(old, chain([[0.1, 1.95, 0.55], [0.46, 1.6, 0.76], [0.76, 1.74, 0.7]], 0.19, 0.14, 7), 2);
  arm.add(wax, T(ico(0.15, 1), [0.78, 1.75, 0.7]), 1.5);
  const w = arm.sub([0.78, 1.75, 0.7], [0, 0, -0.14]);
  f.parts.weapon = w.group;
  w.add(brass, limb([0, -1.3, 0], [0, 0.58, 0], 0.04, 0.035, 6), 0.5);
  w.add(brass, T(ico(0.12, 1), [0, 0.66, 0]), 1);
  w.add(brass, lathe([[0, 0.76], [0.1, 0.78], [0.13, 0.83], [0, 0.82]], 6), 0.8); // drip pan
  candle(f, w, [0, 0.8, 0], 0.045, 0.12, 0.13);
  // left arm: an open, dripping hand
  b.add(old, chain([[0.1, 1.95, -0.55], [0.42, 1.52, -0.72], [0.66, 1.36, -0.6]], 0.19, 0.14, 7), 2);
  const o = b.sub([0.68, 1.36, -0.6]);
  f.parts.offhand = o.group;
  o.add(wax, T(ico(0.15, 1), Z0, Z0, [1.2, 0.7, 1.1]), 1.5);
  for (const dz of [-0.09, 0, 0.09]) {
    o.add(wax, limb([0.1, 0, dz], [0.26, 0.04, dz * 1.4], 0.04, 0.03, 5), 0.6);
    o.add(wax, limb([0.2, 0, dz * 1.3], [0.2, -0.16 - Math.abs(dz), dz * 1.3], 0.025, 0.03, 4), 0.6);
  }

  // head 2.2 → 2.7: the top of the candle, a long melted face, crown of lit stubs to ~3.1
  const h = b.sub([0.05, 2.2, 0], [0.04, 0.18, -0.07]);
  f.parts.head = h.group;
  h.add(wax, lathe([[0, 0], [0.3, 0], [0.34, 0.2], [0.31, 0.42], [0.2, 0.5], [0, 0.5]], 9), 2.4);
  h.add(dark, T(ico(0.08), polar(0.325, 0.45, 0.27), [0, 0, 0.3], [0.6, 1.4, 1]), 0.3);
  h.add(dark, T(ico(0.08), polar(0.325, -0.45, 0.24), [0, 0, 0.3], [0.6, 1.8, 1]), 0.3);
  h.add(wax, T(ico(0.075), [0.35, 0.19, 0], Z0, [1, 1.5, 1]), 1); // nose
  h.add(dark, T(box(0.08, 0.045, 0.22), [0.32, 0.07, 0], [0.12, 0, 0]), 0.3);
  for (const s of [-1, 1]) h.add(wax, limb([0.33, 0.12, 0.1 * s], [0.34, -0.14 - 0.06 * s, 0.14 * s], 0.035, 0.02, 4), 0.8); // moustache drips
  h.add(brass, T(cyl(0.325, 0.33, 0.08, 9, true), [0, 0.4, 0]), 0.8); // crown band
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * PI * 2 + 0.2;
    h.add(brass, T(cone(0.05, 0.14, 4), polar(0.31, a + 0.45, 0.43)), 0.5);
    candle(f, h, polar(0.24, a, 0.47), 0.05, 0.1 + f.rng() * 0.16, 0.14, [0.12 * Math.sin(a), 0, -0.12 * Math.cos(a)]);
  }
  f.light(h.pt([0, 0.78, 0]), P.flame, 1.8);
}

/** The Snuffer: a towering thin shade in a long coat. No face, only a pale ring. It carries the dark with it. */
function snuffer(f: Fig): void {
  const b = f.body;
  const coat = paint(P.soot);
  const coat2 = paint(P.soot, { side: THREE.DoubleSide });
  const ink = paint(P.ink);
  const RING = 0xeef1ff;

  // coat 0 → 2.22: a narrow column, shoulders like a coat-hanger
  b.add(coat, T(lathe([[0, 0], [0.5, 0], [0.52, 0.05], [0.36, 0.55], [0.26, 1.25], [0.22, 1.78], [0.31, 2.03], [0.31, 2.1], [0.12, 2.2], [0, 2.22]], 8), Z0, Z0, [1, 1, 0.78]), 1.6);
  b.add(coat2, T(plate([[0, 0], [-0.5, -0.1], [-0.72, -0.75], [-0.5, -0.62], [-0.42, -0.95], [-0.2, -0.7], [-0.05, -0.9]], 0.03), [-0.16, 1.3, 0.1], [0, -0.2, 0]), 2); // coat-tail blown back
  b.add(coat2, T(plate([[0, 0], [-0.4, -0.05], [-0.6, -0.6], [-0.36, -0.5], [-0.2, -0.82], [-0.02, -0.6]], 0.03), [-0.16, 1.15, -0.12], [0, 0.25, 0]), 2);
  for (const s of [-1, 1]) b.add(coat, T(cone(0.07, 0.24, 4), [0, 2.05, 0.2 * s], [1.25 * s, 0, 0]), 0.8); // shoulder points
  b.add(coat2, lathe([[0.19, 2.12], [0.27, 2.42], [0.24, 2.5]], 7, (3 * PI) / 2 - 1.5, 3.0), 1.4); // high collar
  for (let i = 0; i < 5; i++) b.add(ink, T(ico(0.028), [0.265 - i * 0.012, 1.05 + i * 0.2, 0.02]), 0.3); // buttons

  // right arm: the snuffer pole, tall as it is
  const arm = b.joint([0.02, 2.04, 0.3]); // swings from the shoulder
  f.parts.arm = arm.group;
  arm.add(coat, chain([[0.02, 2.04, 0.3], [0.26, 1.5, 0.43], [0.5, 1.3, 0.4]], 0.065, 0.045, 5), 0.8);
  const w = arm.sub([0.5, 1.3, 0.4], [0, 0, -0.08]);
  f.parts.weapon = w.group;
  w.add(coat, T(ico(0.06), Z0));
  w.add(ink, limb([0, -1.26, 0], [0, 1.52, 0], 0.026, 0.022, 5), 0);
  w.add(ink, limb([0, 1.52, 0], [0.26, 1.64, 0], 0.022, 0.02, 4), 0);
  w.add(ink, T(lathe([[0, 0], [0.17, 0], [0.13, 0.17], [0.04, 0.28], [0, 0.28]], 7), [0.26, 1.34, 0]), 0.8); // snuffer bell
  w.add(ink, T(ico(0.045), [0, 1.52, 0]), 0.3);
  // left arm: hangs to the knee, fingers too long
  const o = b.sub([0.02, 2.04, -0.3]);
  f.parts.offhand = o.group;
  o.add(coat, chain([[0, 0, 0], [0.12, -0.6, -0.1], [0.2, -1.12, -0.08]], 0.065, 0.04, 5), 0.8);
  for (const dz of [-0.04, 0, 0.04]) o.add(coat, limb([0.2, -1.12, -0.08 + dz * 0.5], [0.24 + Math.abs(dz), -1.42 + Math.abs(dz) * 2, -0.08 + dz * 1.6], 0.014, 0.003, 3), 0);

  // head 2.22 → ~3.05: a blank oval under a stovepipe hat, turned to look out of the diorama
  const h = b.sub([0.03, 2.2, 0], [0.04, -0.55, -0.05]);
  f.parts.head = h.group;
  h.add(coat, limb([0, 0, 0], [0, 0.1, 0], 0.07, 0.06, 6));
  h.add(coat, T(ico(0.2, 1), [0, 0.3, 0], Z0, [0.8, 1.3, 0.75]), 1);
  h.add(glow(RING, 2.4), T(ring(0.085, 0.014, 14), [0.168, 0.31, 0], [0, PI / 2, 0]), 0); // the only face it has
  const hat = h.frame([0, 0.5, 0], [0.06, 0, 0.09]);
  hat.add(coat, cyl(0.25, 0.26, 0.025, 8), 1.4);
  hat.add(coat, T(cyl(0.15, 0.13, 0.33, 7), [0, 0.02, 0]), 1.2);
  hat.add(ink, T(cyl(0.134, 0.132, 0.05, 7), [0, 0.03, 0]), 0.5);

  // motes of dark that drift round it
  f.parts.floaty = [];
  for (const p of [[-0.45, 1.75, 0.35], [0.5, 2.5, -0.3], [-0.3, 0.75, -0.5], [0.62, 0.55, 0.1]] as const) {
    const m = b.sub(p);
    m.add(coat, T(ico(0.06 + f.rng() * 0.03), Z0, [f.rng() * 3, f.rng() * 3, 0], [1, 1.5, 0.8]), 1);
    f.parts.floaty.push(m.group);
  }
}

// ---------------------------------------------------------------------------------------
// registry
// ---------------------------------------------------------------------------------------

const hero = (radius: number, accent: number, scale = 1): Cfg => ({ tier: 'hero', radius, accent, scale, jit: 0.011 });
const enemy = (radius: number, accent: number, scale = 1): Cfg => ({ tier: 'enemy', radius, accent, scale, jit: 0.011 });
const boss = (radius: number, accent: number, scale = 1): Cfg => ({ tier: 'boss', radius, accent, scale, jit: 0.018 });

const DEFS: Record<VisualKey, { cfg: Cfg; build: (f: Fig) => void }> = {
  warden: { cfg: hero(0.52, P.flame), build: warden },
  apothecary: { cfg: hero(0.5, 0x86f06a), build: apothecary },
  pyre: { cfg: hero(0.48, P.ember, 0.92), build: pyre },
  duelist: { cfg: hero(0.5, P.moth), build: duelist },
  countess: { cfg: hero(0.52, P.oxblood, 0.97), build: countess },
  tinker: { cfg: hero(0.52, P.frost), build: tinker },
  rat: { cfg: enemy(0.42, P.flame), build: rat },
  moth: { cfg: enemy(0.4, P.moth), build: moth },
  husk: { cfg: enemy(0.42, P.lichen, 0.9), build: husk },
  crow: { cfg: enemy(0.42, P.brass, 0.94), build: crow },
  tallow: { cfg: enemy(0.44, P.wax), build: tallow },
  bramble: { cfg: enemy(0.42, P.oxblood), build: bramble },
  wisp: { cfg: enemy(0.38, 0x9fe8d0), build: wisp },
  knight: { cfg: enemy(0.58, P.rust), build: knight },
  witch: { cfg: enemy(0.46, 0x86f06a), build: witch },
  hound: { cfg: enemy(0.5, P.ember), build: hound },
  golem: { cfg: enemy(0.72, P.tallow), build: golem },
  mimic: { cfg: enemy(0.48, P.tallow), build: mimic },
  cultist: { cfg: enemy(0.44, P.oxblood), build: cultist },
  wraith: { cfg: enemy(0.44, P.frost, 0.92), build: wraith },
  boss_bellringer: { cfg: boss(1.15, P.ember), build: bellringer },
  boss_broodmother: { cfg: boss(1.2, 0xffd27a), build: broodmother },
  boss_tallowking: { cfg: boss(1.2, P.flame), build: tallowking },
  boss_snuffer: { cfg: boss(1.0, 0xeef1ff), build: snuffer },
};

export const FIGURINE_KEYS: VisualKey[] = [
  'warden', 'apothecary', 'pyre', 'duelist', 'countess', 'tinker',
  'rat', 'moth', 'husk', 'crow', 'tallow', 'bramble', 'wisp', 'knight', 'witch', 'hound', 'golem', 'mimic', 'cultist', 'wraith',
  'boss_bellringer', 'boss_broodmother', 'boss_tallowking', 'boss_snuffer',
];

export function createFigurine(key: VisualKey): Figurine {
  const def = DEFS[key];
  const fig = new Fig(key, def.cfg);
  def.build(fig);
  return fig.finish();
}
