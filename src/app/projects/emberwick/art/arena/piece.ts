/**
 * Emberwick arena — a figurine on the board and all of its game-piece animation: drop-in, idle,
 * lunge, cast hop, recoil wobble, dodge hop, hit flash, barrier shell, topple and ember dissolve.
 *
 * Only the public Figurine contract is used; every entry of `parts` is optional.
 */
import * as THREE from 'three';
import type { Side, StatusId, VisualKey } from '../../core/types';
import { STATUS_IDS } from '../../core/types';
import type { Figurine } from '../figurines';
import { createFigurine } from '../figurines';
import { bounceOut, clamp, clamp01, damp, easeInOutCubic, easeOutBack, easeOutCubic, easeOutQuad, lerp, vnoise } from './util';

/** How much of a weapon swing the shoulder makes; the wrist makes the rest. */
const ARM_SHARE = 0.65;
/** The same for an arm that hangs at the side: swung that far it would pass through the body. */
const HANGING_ARM_SHARE = 0.25;

export const STATUS_INDEX: Record<StatusId, number> = (() => {
  const out = {} as Record<StatusId, number>;
  STATUS_IDS.forEach((s, i) => {
    out[s] = i;
  });
  return out;
})();
const S_STUN = STATUS_INDEX.stun;
const S_BARRIER = STATUS_INDEX.barrier;

// ---------------------------------------------------------------------------------------------
// Per-piece overlay material: hit flash + ember dissolve (swapped in, never mutates shared paint)
// ---------------------------------------------------------------------------------------------

const FX_VERT = /* glsl */ `
#include <fog_pars_vertex>
varying vec3 vN;
varying vec3 vV;
varying vec3 vW;
void main() {
  vec4 lp = vec4( position, 1.0 );
  vec3 n = normal;
  #ifdef USE_INSTANCING
    lp = instanceMatrix * lp;
    n = mat3( instanceMatrix ) * n;
  #endif
  vec4 wp = modelMatrix * lp;
  vW = wp.xyz;
  vec4 mvPosition = viewMatrix * wp;
  vN = normalMatrix * n;
  vV = - mvPosition.xyz;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`;

const FX_FRAG = /* glsl */ `
uniform vec3 uFlashColor;
uniform vec3 uChar;
uniform vec3 uEdge;
uniform float uFlash;
uniform float uDissolve;
varying vec3 vN;
varying vec3 vV;
varying vec3 vW;
#include <fog_pars_fragment>
float fHash( vec3 p ) {
  p = fract( p * 0.3183099 + vec3( 0.1 ) );
  p *= 17.0;
  return fract( p.x * p.y * p.z * ( p.x + p.y + p.z ) );
}
float fNoise( vec3 x ) {
  vec3 i = floor( x );
  vec3 f = fract( x );
  f = f * f * ( 3.0 - 2.0 * f );
  return mix(
    mix( mix( fHash( i ), fHash( i + vec3( 1.0, 0.0, 0.0 ) ), f.x ),
         mix( fHash( i + vec3( 0.0, 1.0, 0.0 ) ), fHash( i + vec3( 1.0, 1.0, 0.0 ) ), f.x ), f.y ),
    mix( mix( fHash( i + vec3( 0.0, 0.0, 1.0 ) ), fHash( i + vec3( 1.0, 0.0, 1.0 ) ), f.x ),
         mix( fHash( i + vec3( 0.0, 1.0, 1.0 ) ), fHash( i + vec3( 1.0, 1.0, 1.0 ) ), f.x ), f.y ),
    f.z );
}
void main() {
  float nl = length( vN );
  vec3 n = nl > 0.0001 ? vN / nl : vec3( 0.0, 0.0, 1.0 );
  vec3 v = normalize( vV );
  float fres = pow( 1.0 - abs( dot( n, v ) ), 2.0 );
  vec3 col = uChar * ( 0.3 + 0.9 * fres );
  if ( uDissolve > 0.0 ) {
    float nz = fNoise( vW * 5.0 ) * 0.7 + fNoise( vW * 11.0 ) * 0.3;
    float th = uDissolve * 1.15 - 0.05;
    if ( nz < th ) discard;
    float edge = 1.0 - smoothstep( th, th + 0.12, nz );
    col += uEdge * edge * 3.0;
  }
  col = mix( col, uFlashColor * ( 0.7 + 0.8 * fres ), clamp( uFlash, 0.0, 1.0 ) );
  gl_FragColor = vec4( col, 1.0 );
  #include <fog_fragment>
}
`;

function makeFxMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'EmberwickPieceFx',
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib['fog'],
      {
        uFlashColor: { value: new THREE.Color(1.6, 1.5, 1.3) },
        uChar: { value: new THREE.Color(0.05, 0.035, 0.03) },
        uEdge: { value: new THREE.Color(1.0, 0.35, 0.08) },
        uFlash: { value: 0 },
        uDissolve: { value: 0 },
      },
    ]),
    vertexShader: FX_VERT,
    fragmentShader: FX_FRAG,
    fog: true,
    side: THREE.DoubleSide,
  });
}

const SHELL_VERT = /* glsl */ `
varying vec3 vN;
varying vec3 vV;
varying vec3 vO;
void main() {
  vec4 mv = modelViewMatrix * vec4( position, 1.0 );
  vN = normalMatrix * normal;
  vV = - mv.xyz;
  vO = normal;
  gl_Position = projectionMatrix * mv;
}
`;

const SHELL_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uAlpha;
uniform float uTime;
varying vec3 vN;
varying vec3 vV;
varying vec3 vO;
void main() {
  vec3 n = normalize( vN );
  vec3 v = normalize( vV );
  float fres = pow( 1.0 - abs( dot( n, v ) ), 2.2 );
  // each facet glints on its own clock (flat normals => constant per face)
  float id = dot( floor( vO * 5.0 + vec3( 0.5 ) ), vec3( 12.9898, 78.233, 37.719 ) );
  float glint = fract( sin( id ) * 43758.5453 + uTime * 0.6 );
  glint = smoothstep( 0.8, 1.0, glint );
  float a = ( 0.12 + fres * 0.9 + glint * 0.5 ) * uAlpha;
  gl_FragColor = vec4( uColor, a );
}
`;

function makeShellMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name: 'EmberwickBarrierShell',
    uniforms: {
      uColor: { value: new THREE.Color(0.75, 0.85, 1.15) },
      uAlpha: { value: 0 },
      uTime: { value: 0 },
    },
    vertexShader: SHELL_VERT,
    fragmentShader: SHELL_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}

/** Shared geometry for every barrier shell (owned by the arena). */
export function makeShellGeometry(): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, 1);
  g.computeVertexNormals(); // non-indexed => flat facets
  return g;
}

// ---------------------------------------------------------------------------------------------

const _q = new THREE.Quaternion();
const _e = new THREE.Euler();

type MatSlot = THREE.Material | THREE.Material[];

export class Piece {
  readonly holder = new THREE.Group();
  readonly fig: Figurine;
  readonly home = new THREE.Vector3();
  readonly height: number;
  readonly radius: number;
  readonly accent = new THREE.Color();
  /** Current stacks/seconds per status, indexed by STATUS_INDEX. */
  readonly status = new Float32Array(STATUS_IDS.length);
  /** Fractional particle emission carry per status. */
  readonly emitAcc = new Float32Array(STATUS_IDS.length);
  readonly seed: number;

  facing = 0;
  alive = true;
  /** Fully dissolved: nothing left on the board. */
  gone = false;
  /** True for exactly one update after the piece hits the board on entry. */
  justLanded = false;
  /** True while the fallen piece is burning away. */
  dissolving = false;
  dissolveP = 0;
  lastTargetUid = -1;
  lastFlashAt = -10;
  dodgeFlip = 1;
  /** 1 = lit accent, 0 = guttered out (death). */
  accentDim = 1;

  // entry
  private enterT = 0;
  private enterDelay = 0;
  // actions
  private lungeT = -1;
  private lungeDur = 0.28;
  private lungeDx = 1;
  private lungeDz = 0;
  private lungeDist = 0.7;
  private castT = -1;
  private dodgeT = -1;
  private dodgeSign = 1;
  // springs
  private ox = 0;
  private oz = 0;
  private ovx = 0;
  private ovz = 0;
  private lean = 0;
  private leanV = 0;
  private roll = 0;
  private rollV = 0;
  private sq = 0;
  private sqV = 0;
  // overlays
  private flashV = 0;
  private fxOn = false;
  private shellA = 0;
  private shellFlash = 0;
  // death
  private deathT = -1;
  private idleT = 0;

  private readonly meshes: THREE.Mesh[] = [];
  private readonly origMats: MatSlot[] = [];
  private readonly fxMat: THREE.ShaderMaterial;
  private readonly shell: THREE.Mesh;
  private readonly shellMat: THREE.ShaderMaterial;

  private readonly bodyPos = new THREE.Vector3();
  private readonly bodyQuat = new THREE.Quaternion();
  private readonly bodyScale = new THREE.Vector3();
  private readonly headQuat: THREE.Quaternion | null;
  private readonly weaponQuat: THREE.Quaternion | null;
  private readonly armQuat: THREE.Quaternion | null;
  private readonly armShare: number;
  private readonly swingScale: number;
  private readonly flameScales: THREE.Vector3[] = [];
  private readonly floatyY: number[] = [];
  private readonly wingQuats: THREE.Quaternion[] = [];
  private readonly wingSigns: number[] = [];
  private disposed = false;

  constructor(
    readonly uid: number,
    readonly side: Side,
    readonly index: number,
    readonly boss: boolean,
    readonly visual: VisualKey,
    shellGeo: THREE.BufferGeometry,
  ) {
    this.fig = createFigurine(visual);
    const fig = this.fig;
    this.height = fig.height > 0 ? fig.height : 1.5;
    this.radius = fig.radius > 0 ? fig.radius : 0.5;
    this.accent.copy(fig.accent);
    this.seed = (uid * 7.31 + side * 3.7 + index * 1.9 + this.height * 5.3) % 97;

    fig.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh !== true) return;
      this.meshes.push(m);
      this.origMats.push(m.material);
      const mat = Array.isArray(m.material) ? m.material[0] : m.material;
      const unlit = (mat as THREE.MeshBasicMaterial | undefined)?.isMeshBasicMaterial === true;
      const seeThrough = mat ? mat.transparent === true : false;
      m.castShadow = !unlit && !seeThrough;
      m.receiveShadow = !unlit;
    });

    this.bodyPos.copy(fig.body.position);
    this.bodyQuat.copy(fig.body.quaternion);
    this.bodyScale.copy(fig.body.scale);
    const parts = fig.parts;
    this.headQuat = parts.head ? parts.head.quaternion.clone() : null;
    this.weaponQuat = parts.weapon ? parts.weapon.quaternion.clone() : null;
    this.armQuat = parts.arm ? parts.arm.quaternion.clone() : null;
    // The weapon sits at the hand, inside the arm's group: its position is shoulder-to-hand.
    const reach = parts.arm && parts.weapon ? parts.weapon.position : null;
    this.armShare = !reach ? 0 : reach.y < -0.6 * reach.length() ? HANGING_ARM_SHARE : ARM_SHARE;
    this.swingScale = fig.swing ?? 1;
    if (parts.flames) for (const f of parts.flames) this.flameScales.push(f.scale.clone());
    if (parts.floaty) for (const f of parts.floaty) this.floatyY.push(f.position.y);
    if (parts.wings) {
      for (const w of parts.wings) {
        this.wingQuats.push(w.quaternion.clone());
        this.wingSigns.push(w.position.z < 0 ? -1 : 1);
      }
    }

    this.fxMat = makeFxMaterial();
    this.shellMat = makeShellMaterial();
    this.shell = new THREE.Mesh(shellGeo, this.shellMat);
    this.shell.position.y = this.height * 0.5;
    this.shell.scale.set(this.radius * 1.55, this.height * 0.64, this.radius * 1.55);
    this.shell.visible = false;
    this.shell.renderOrder = 9;
    this.shell.castShadow = false;
    this.shell.receiveShadow = false;

    this.holder.add(fig.root);
    this.holder.add(this.shell);
  }

  // -- placement --------------------------------------------------------------------------------

  place(x: number, z: number, facing: number, enterDelay: number): void {
    this.home.set(x, 0, z);
    this.facing = facing;
    this.holder.position.copy(this.home);
    this.holder.rotation.y = facing;
    this.enterT = 0;
    this.enterDelay = enterDelay;
    this.holder.visible = false;
  }

  get entered(): boolean {
    return this.enterT >= 1;
  }

  // -- triggers ---------------------------------------------------------------------------------

  /** Lunge toward a world-space point. */
  lunge(tx: number, tz: number, reach: number): void {
    if (!this.alive) return;
    let dx = tx - this.home.x;
    let dz = tz - this.home.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.001) {
      dx = Math.cos(this.facing);
      dz = -Math.sin(this.facing);
    } else {
      dx /= d;
      dz /= d;
    }
    this.lungeDx = dx;
    this.lungeDz = dz;
    this.lungeDist = reach;
    // Overlap instead of queueing: if a lunge is still playing, skip the wind-up and re-strike.
    if (this.lungeT >= 0 && this.lungeT < this.lungeDur) this.lungeT = this.lungeDur * 0.22;
    else this.lungeT = 0;
  }

  cast(): void {
    if (!this.alive) return;
    if (this.castT >= 0 && this.castT < 0.2) return;
    this.castT = 0;
    this.sqV -= 2.2;
  }

  dodge(): void {
    if (!this.alive) return;
    this.dodgeFlip = -this.dodgeFlip;
    this.dodgeSign = this.dodgeFlip;
    this.dodgeT = 0;
    this.rollV += 5 * this.dodgeSign;
  }

  /** Recoil from a hit travelling along (dx, dz) in world space; strength 0..1.5. */
  hit(dx: number, dz: number, strength: number): void {
    if (!this.alive) return;
    this.ovx += dx * strength * 2.4;
    this.ovz += dz * strength * 2.4;
    // lean away from the blow, in the piece's own frame
    const fx = Math.cos(this.facing);
    const fz = -Math.sin(this.facing);
    const along = dx * fx + dz * fz; // > 0: pushed forward, < 0: pushed back
    this.leanV += -along * strength * 7.5;
    this.rollV += (dx * -fz + dz * fx) * strength * 5 + (vnoise(this.seed + this.idleT * 13) * 1.5) * strength;
    this.sqV -= strength * 2.6;
  }

  /** A small shudder for damage-over-time ticks. */
  shudder(strength: number): void {
    if (!this.alive) return;
    this.rollV += (this.dodgeFlip > 0 ? 1 : -1) * strength * 3;
    this.dodgeFlip = -this.dodgeFlip;
    this.sqV -= strength * 1.4;
  }

  flash(amount: number, r: number, g: number, b: number): void {
    (this.fxMat.uniforms['uFlashColor'].value as THREE.Color).setRGB(r, g, b);
    this.flashV = Math.max(this.flashV, amount);
  }

  barrierFlash(): void {
    this.shellFlash = 1;
  }

  die(): void {
    if (!this.alive) return;
    this.alive = false;
    this.deathT = 0;
    this.status.fill(0);
    this.lungeT = -1;
    this.castT = -1;
    this.dodgeT = -1;
  }

  /** World anchor for HUD and VFX. */
  anchor(out: THREE.Vector3, where: 'head' | 'chest' | 'feet'): THREE.Vector3 {
    const y = where === 'head' ? this.height + 0.22 : where === 'chest' ? this.height * 0.55 : 0.03;
    return out.set(this.holder.position.x, y, this.holder.position.z);
  }

  /** World position of the figurine's own light source, if it has one and is still lit. */
  lanternWorld(out: THREE.Vector3): boolean {
    const l = this.fig.lantern;
    if (!l || this.gone || !this.holder.visible || this.accentDim <= 0.02) return false;
    out.copy(l.position).applyMatrix4(this.fig.root.matrixWorld);
    return true;
  }

  // -- per-frame --------------------------------------------------------------------------------

  /**
   * @param dt game-speed scaled seconds (0 during hit-stop)
   * @param rawDt wall-clock seconds
   */
  update(dt: number, rawDt: number, time: number): void {
    this.justLanded = false;
    if (this.gone) return;

    // ---- entry: drop onto the board ----
    let dropY = 0;
    if (this.enterT < 1) {
      if (this.enterDelay > 0) {
        this.enterDelay -= rawDt;
        this.holder.visible = false;
        return;
      }
      this.holder.visible = true;
      const prev = this.enterT;
      this.enterT = Math.min(1, this.enterT + rawDt / 0.42);
      const fallEnd = 0.55;
      if (this.enterT < fallEnd) {
        const a = this.enterT / fallEnd;
        dropY = (1 - a * a) * (1.6 + this.height * 0.5);
      } else if (prev < fallEnd) {
        this.justLanded = true;
        this.sqV -= 6.5;
        this.rollV += vnoise(this.seed * 3.1) * 2.5;
      }
    }

    const stunned = this.alive && this.status[S_STUN] > 0;
    if (!stunned) this.idleT += rawDt;
    const it = this.idleT + this.seed;

    // ---- springs ----
    if (dt > 0) {
      const steps = Math.min(8, Math.max(1, Math.ceil(dt / 0.016)));
      const h = dt / steps;
      const rollTarget = stunned ? 0.2 * this.dodgeFlip : 0;
      const leanTarget = stunned ? 0.12 : 0;
      for (let i = 0; i < steps; i++) {
        this.ovx += (-140 * this.ox - 16 * this.ovx) * h;
        this.ovz += (-140 * this.oz - 16 * this.ovz) * h;
        this.ox += this.ovx * h;
        this.oz += this.ovz * h;
        this.leanV += (-170 * (this.lean - leanTarget) - 9 * this.leanV) * h;
        this.lean += this.leanV * h;
        this.rollV += (-170 * (this.roll - rollTarget) - 9 * this.rollV) * h;
        this.roll += this.rollV * h;
        this.sqV += (-260 * this.sq - 13 * this.sqV) * h;
        this.sq += this.sqV * h;
      }
      this.lean = clamp(this.lean, -0.7, 0.7);
      this.roll = clamp(this.roll, -0.6, 0.6);
      this.ox = clamp(this.ox, -0.8, 0.8);
      this.oz = clamp(this.oz, -0.8, 0.8);
    }

    // ---- lunge ----
    let offX = this.ox;
    let offZ = this.oz;
    let lean = this.lean;
    let roll = this.roll;
    let hop = 0;
    let stretch = 0;
    let swing = 0;
    if (this.lungeT >= 0) {
      this.lungeT += dt;
      const p = this.lungeT / this.lungeDur;
      if (p >= 1) {
        this.lungeT = -1;
      } else {
        let o: number;
        let l: number;
        if (p < 0.25) {
          const a = easeOutQuad(p / 0.25);
          o = -0.16 * a;
          l = 0.26 * a;
          stretch = -0.1 * a;
        } else if (p < 0.45) {
          const a = easeOutCubic((p - 0.25) / 0.2);
          o = lerp(-0.16, 1, a);
          l = lerp(0.26, -0.4, a);
          stretch = lerp(-0.1, 0.16, a);
        } else {
          const a = (p - 0.45) / 0.55;
          o = lerp(1, 0, easeInOutCubic(a));
          l = lerp(-0.4, 0, easeOutBack(a));
          stretch = lerp(0.16, 0, clamp01(a * 2));
        }
        offX += this.lungeDx * o * this.lungeDist;
        offZ += this.lungeDz * o * this.lungeDist;
        lean += l;
        hop += Math.sin(Math.PI * clamp01(p)) * 0.1;
        // weapon: cock back, chop through, settle
        if (p < 0.25) swing = 0.7 * (p / 0.25);
        else if (p < 0.45) swing = lerp(0.7, -1.5, easeOutCubic((p - 0.25) / 0.2));
        else swing = lerp(-1.5, 0, easeInOutCubic((p - 0.45) / 0.55));
      }
    }

    // ---- cast hop ----
    if (this.castT >= 0) {
      this.castT += dt;
      const p = this.castT / 0.36;
      if (p >= 1) this.castT = -1;
      else {
        const s = Math.sin(Math.PI * p);
        hop += s * (0.16 + this.height * 0.05);
        stretch += s * 0.08;
        lean += s * 0.06;
      }
    }

    // ---- dodge side-hop ----
    if (this.dodgeT >= 0) {
      this.dodgeT += dt;
      const p = this.dodgeT / 0.32;
      if (p >= 1) this.dodgeT = -1;
      else {
        const s = Math.sin(Math.PI * p);
        const fx = Math.cos(this.facing);
        const fz = -Math.sin(this.facing);
        const amt = s * (0.42 + this.radius * 0.3) * this.dodgeSign;
        offX += -fz * amt - fx * s * 0.15;
        offZ += fx * amt - fz * s * 0.15;
        hop += s * 0.2;
      }
    }

    // ---- idle ----
    if (this.alive) {
      lean += Math.sin(it * 1.1) * 0.012;
      roll += Math.sin(it * 0.83) * 0.014;
      stretch += Math.sin(it * 1.9) * 0.012;
    }

    // ---- death: topple, rest, dissolve ----
    let topA = 0;
    let sink = 0;
    if (!this.alive && this.deathT >= 0) {
      this.deathT += dt;
      const toppleDur = this.boss ? 1.15 : 0.6;
      const hold = this.boss ? 0.5 : 0.25;
      const dissolveDur = this.boss ? 1.9 : 0.95;
      const tp = clamp01(this.deathT / toppleDur);
      topA = bounceOut(tp) * (Math.PI / 2 - 0.05);
      this.accentDim = 1 - tp;
      const dt2 = this.deathT - toppleDur - hold;
      if (dt2 > 0) {
        if (!this.dissolving) {
          this.dissolving = true;
          this.flash(0.7, 1.6, 0.6, 0.15);
          for (const m of this.meshes) m.castShadow = false;
        }
        this.dissolveP = clamp01(dt2 / dissolveDur);
        sink = this.dissolveP * 0.12;
        if (this.dissolveP >= 1) {
          this.gone = true;
          this.dissolving = false;
          this.holder.visible = false;
          this.setFx(false);
          return;
        }
      }
    }

    // ---- apply transforms ----
    this.holder.position.set(this.home.x + offX, 0, this.home.z + offZ);
    this.holder.rotation.y = this.facing;

    const root = this.fig.root;
    const r = this.radius;
    root.position.set(-r + r * Math.cos(topA), dropY + r * Math.sin(topA) - sink, 0);
    root.rotation.set(0, 0, topA);

    const body = this.fig.body;
    const s = clamp(this.sq + stretch, -0.4, 0.4);
    body.position.set(this.bodyPos.x, this.bodyPos.y + hop, this.bodyPos.z);
    _q.setFromEuler(_e.set(roll, 0, lean));
    body.quaternion.copy(this.bodyQuat).multiply(_q);
    body.scale.set(this.bodyScale.x * (1 - s * 0.5), this.bodyScale.y * (1 + s), this.bodyScale.z * (1 - s * 0.5));

    // ---- parts ----
    const parts = this.fig.parts;
    if (parts.head && this.headQuat) {
      const yaw = this.alive ? clamp(vnoise(it * 0.31) * 1.7, -1, 1) * 0.32 : 0;
      const nod = this.alive ? vnoise(it * 0.23 + 40) * 0.06 : 0;
      _q.setFromEuler(_e.set(0, yaw, nod));
      parts.head.quaternion.copy(this.headQuat).multiply(_q);
    }
    // A swing comes mostly from the shoulder, with the wrist finishing it: a weapon that turned
    // on its own while the arm stood still looked like it was not being held at all.
    const sway = this.alive ? Math.sin(it * 1.3) * 0.025 : 0;
    const shoulder = parts.arm && this.armQuat ? this.armShare : 0;
    swing *= this.swingScale;
    if (parts.arm && this.armQuat) {
      _q.setFromEuler(_e.set(0, 0, swing * shoulder + sway));
      parts.arm.quaternion.copy(this.armQuat).multiply(_q);
    }
    if (parts.weapon && this.weaponQuat) {
      _q.setFromEuler(_e.set(0, 0, swing * (1 - shoulder) + (shoulder ? 0 : sway)));
      parts.weapon.quaternion.copy(this.weaponQuat).multiply(_q);
    }
    if (parts.flames) {
      const dim = Math.max(0.001, this.accentDim);
      for (let i = 0; i < parts.flames.length && i < this.flameScales.length; i++) {
        const rs = this.flameScales[i];
        const n = vnoise(time * 9 + i * 7.3 + this.seed);
        const n2 = vnoise(time * 5.1 + i * 3.1 + this.seed * 2);
        parts.flames[i].scale.set(rs.x * (1 - n * 0.1) * dim, rs.y * (1 + n * 0.22 + n2 * 0.1) * dim, rs.z * (1 - n * 0.1) * dim);
      }
    }
    if (parts.floaty) {
      for (let i = 0; i < parts.floaty.length && i < this.floatyY.length; i++) {
        parts.floaty[i].position.y = this.floatyY[i] + Math.sin(it * 1.6 + i * 2.1) * 0.06 * (this.alive ? 1 : 0);
      }
    }
    if (parts.wings) {
      for (let i = 0; i < parts.wings.length && i < this.wingQuats.length; i++) {
        const flap = this.alive ? Math.sin(it * 2.6 + i * 0.4) * 0.3 + 0.08 : 0.5;
        _q.setFromEuler(_e.set(flap * this.wingSigns[i], 0, 0));
        parts.wings[i].quaternion.copy(this.wingQuats[i]).multiply(_q);
      }
    }

    // ---- overlays ----
    if (this.flashV > 0) this.flashV = Math.max(0, this.flashV - rawDt / 0.1);
    const wantFx = this.flashV > 0.03 || this.dissolving;
    if (wantFx !== this.fxOn) this.setFx(wantFx);
    if (this.fxOn) {
      this.fxMat.uniforms['uFlash'].value = this.flashV;
      this.fxMat.uniforms['uDissolve'].value = this.dissolving ? Math.max(0.0001, this.dissolveP) : 0;
    }

    if (this.shellFlash > 0) this.shellFlash = Math.max(0, this.shellFlash - rawDt / 0.35);
    const shellTarget = this.alive && this.status[S_BARRIER] > 0 ? 0.07 : 0;
    this.shellA = damp(this.shellA, shellTarget, 8, rawDt);
    const sa = this.shellA + this.shellFlash * 0.4;
    if (sa > 0.012) {
      this.shell.visible = true;
      this.shellMat.uniforms['uAlpha'].value = sa;
      this.shellMat.uniforms['uTime'].value = time + this.seed;
      const pulse = 1 + this.shellFlash * 0.08;
      this.shell.scale.set(this.radius * 1.55 * pulse, this.height * 0.64 * pulse, this.radius * 1.55 * pulse);
      this.shell.rotation.y = time * 0.25 + this.seed;
    } else {
      this.shell.visible = false;
    }
  }

  private setFx(on: boolean): void {
    if (on === this.fxOn) return;
    this.fxOn = on;
    for (let i = 0; i < this.meshes.length; i++) {
      this.meshes[i].material = on ? this.fxMat : this.origMats[i];
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.setFx(false);
    this.holder.removeFromParent();
    this.fig.dispose();
    this.fxMat.dispose();
    this.shellMat.dispose();
  }
}
