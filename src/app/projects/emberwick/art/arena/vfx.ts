/**
 * Emberwick arena — pooled VFX: CPU-simulated spark/dust pools, the shader-driven atmosphere
 * (dust motes, embers/pollen, far bokeh lights), the ground mist and instanced ground decals.
 * Nothing in the hot paths allocates.
 */
import * as THREE from 'three';
import { makeRng } from './util';

// ---------------------------------------------------------------------------------------------
// CPU particle pool (THREE.Points, soft round sprites)
// ---------------------------------------------------------------------------------------------

const POOL_VERT = /* glsl */ `
attribute vec4 aColor;
attribute float aSize;
uniform float uScale;
uniform float uFogDensity;
varying vec4 vColor;
void main() {
  vec4 mv = modelViewMatrix * vec4( position, 1.0 );
  gl_Position = projectionMatrix * mv;
  float fog = exp( - uFogDensity * uFogDensity * mv.z * mv.z );
  vColor = vec4( aColor.rgb, aColor.a * fog );
  gl_PointSize = min( aSize * uScale / max( - mv.z, 0.1 ), 220.0 );
}
`;

const POOL_FRAG = /* glsl */ `
varying vec4 vColor;
void main() {
  vec2 p = gl_PointCoord - vec2( 0.5 );
  float d = clamp( length( p ) * 2.0, 0.0, 1.0 );
  float a = 1.0 - smoothstep( 0.0, 1.0, d );
  a *= a;
  gl_FragColor = vec4( vColor.rgb, a * vColor.a );
}
`;

export class ParticlePool {
  readonly points: THREE.Points;
  private readonly geo: THREE.BufferGeometry;
  private readonly mat: THREE.ShaderMaterial;
  private readonly cap: number;
  private limit: number;
  private head = 0;
  private readonly pos: Float32Array;
  private readonly col: Float32Array;
  private readonly size: Float32Array;
  private readonly vel: Float32Array;
  private readonly life: Float32Array;
  private readonly maxLife: Float32Array;
  private readonly s0: Float32Array;
  private readonly s1: Float32Array;
  private readonly grav: Float32Array;
  private readonly drag: Float32Array;
  private readonly alpha: Float32Array;
  private readonly posAttr: THREE.BufferAttribute;
  private readonly colAttr: THREE.BufferAttribute;
  private readonly sizeAttr: THREE.BufferAttribute;
  private disposed = false;

  constructor(capacity: number, additive: boolean) {
    this.cap = capacity;
    this.limit = capacity;
    this.pos = new Float32Array(capacity * 3);
    this.col = new Float32Array(capacity * 4);
    this.size = new Float32Array(capacity);
    this.vel = new Float32Array(capacity * 3);
    this.life = new Float32Array(capacity);
    this.maxLife = new Float32Array(capacity);
    this.s0 = new Float32Array(capacity);
    this.s1 = new Float32Array(capacity);
    this.grav = new Float32Array(capacity);
    this.drag = new Float32Array(capacity);
    this.alpha = new Float32Array(capacity);
    for (let i = 0; i < capacity; i++) this.pos[i * 3 + 1] = -1000;

    this.geo = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(this.pos, 3);
    this.colAttr = new THREE.BufferAttribute(this.col, 4);
    this.sizeAttr = new THREE.BufferAttribute(this.size, 1);
    this.posAttr.setUsage(THREE.DynamicDrawUsage);
    this.colAttr.setUsage(THREE.DynamicDrawUsage);
    this.sizeAttr.setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute('position', this.posAttr);
    this.geo.setAttribute('aColor', this.colAttr);
    this.geo.setAttribute('aSize', this.sizeAttr);

    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        uScale: { value: 500 },
        uFogDensity: { value: 0.05 },
      },
      vertexShader: POOL_VERT,
      fragmentShader: POOL_FRAG,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(this.geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 12 : 11;
  }

  /** Lower the number of usable slots (quality). */
  setLimit(n: number): void {
    const lim = Math.max(8, Math.min(this.cap, Math.floor(n)));
    for (let i = lim; i < this.cap; i++) this.kill(i);
    this.limit = lim;
    if (this.head >= lim) this.head = 0;
    this.geo.setDrawRange(0, lim);
    this.flag();
  }

  setView(scale: number, fogDensity: number): void {
    this.mat.uniforms['uScale'].value = scale;
    this.mat.uniforms['uFogDensity'].value = fogDensity;
  }

  private kill(i: number): void {
    this.life[i] = 0;
    this.size[i] = 0;
    this.col[i * 4 + 3] = 0;
    this.pos[i * 3 + 1] = -1000;
  }

  private flag(): void {
    this.posAttr.needsUpdate = true;
    this.colAttr.needsUpdate = true;
    this.sizeAttr.needsUpdate = true;
  }

  clear(): void {
    for (let i = 0; i < this.cap; i++) this.kill(i);
    this.flag();
  }

  /**
   * Spawn one particle (overwrites the oldest when full).
   * gravity > 0 pulls down and makes the particle bounce on the board; gravity < 0 floats up.
   */
  spawn(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    size0: number,
    size1: number,
    r: number,
    g: number,
    b: number,
    alpha: number,
    gravity: number,
    drag: number,
  ): void {
    const i = this.head;
    this.head = (this.head + 1) % this.limit;
    const i3 = i * 3;
    const i4 = i * 4;
    this.pos[i3] = x;
    this.pos[i3 + 1] = y;
    this.pos[i3 + 2] = z;
    this.vel[i3] = vx;
    this.vel[i3 + 1] = vy;
    this.vel[i3 + 2] = vz;
    this.life[i] = life;
    this.maxLife[i] = life;
    this.s0[i] = size0;
    this.s1[i] = size1;
    this.grav[i] = gravity;
    this.drag[i] = drag;
    this.alpha[i] = alpha;
    this.col[i4] = r;
    this.col[i4 + 1] = g;
    this.col[i4 + 2] = b;
    this.col[i4 + 3] = 0;
    this.size[i] = size0;
  }

  update(dt: number): void {
    const n = this.limit;
    const pos = this.pos;
    const vel = this.vel;
    const life = this.life;
    for (let i = 0; i < n; i++) {
      let l = life[i];
      if (l <= 0) continue;
      l -= dt;
      if (l <= 0) {
        this.kill(i);
        continue;
      }
      life[i] = l;
      const i3 = i * 3;
      const dr = Math.max(0, 1 - this.drag[i] * dt);
      const gv = this.grav[i];
      vel[i3] *= dr;
      vel[i3 + 1] = vel[i3 + 1] * dr - gv * dt;
      vel[i3 + 2] *= dr;
      pos[i3] += vel[i3] * dt;
      pos[i3 + 1] += vel[i3 + 1] * dt;
      pos[i3 + 2] += vel[i3 + 2] * dt;
      if (gv > 0 && pos[i3 + 1] < 0.03 && vel[i3 + 1] < 0) {
        pos[i3 + 1] = 0.03;
        vel[i3 + 1] *= -0.32;
        vel[i3] *= 0.6;
        vel[i3 + 2] *= 0.6;
      }
      const p = 1 - l / this.maxLife[i];
      const fadeIn = p * 12;
      const fadeOut = (1 - p) * 2.6;
      const env = Math.min(1, fadeIn, fadeOut);
      this.col[i * 4 + 3] = this.alpha[i] * env;
      this.size[i] = this.s0[i] + (this.s1[i] - this.s0[i]) * p;
    }
    this.flag();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.geo.dispose();
    this.mat.dispose();
  }
}

// ---------------------------------------------------------------------------------------------
// Atmosphere: dust motes, embers / pollen and far bokeh lights — fully shader-animated
// ---------------------------------------------------------------------------------------------

const ATMO_VERT = /* glsl */ `
attribute vec4 aSeed;
attribute float aKind;
uniform float uTime;
uniform float uEmberTime;
uniform float uScale;
uniform float uFogDensity;
uniform float uEmberAmount;
uniform float uDustAmount;
uniform float uPollen;
uniform vec3 uCandle;
uniform vec3 uDustColor;
uniform vec3 uEmberColor;
uniform vec3 uBokehColor;
varying vec4 vColor;
varying float vShape;
void main() {
  vec3 p = position;
  vec3 col = vec3( 0.0 );
  float alpha = 0.0;
  float size = 0.05;
  float fogged = 1.0;
  vShape = 0.0;
  if ( aKind < 0.5 ) {
    // dust: drifts, lit by its distance to the candle
    p.x += sin( uTime * 0.11 + aSeed.x * 40.0 ) * 0.5 + sin( uTime * 0.05 + aSeed.y * 17.0 ) * 0.6;
    p.z += cos( uTime * 0.09 + aSeed.z * 31.0 ) * 0.5;
    p.y = mod( p.y + uTime * ( 0.02 + 0.05 * aSeed.w ), 5.5 ) + 0.05;
    float d = distance( p, uCandle );
    float lit = 1.0 / ( 1.0 + d * d * 0.1 );
    float tw = 0.6 + 0.4 * sin( uTime * ( 0.7 + aSeed.x * 1.3 ) + aSeed.y * 50.0 );
    float edge = smoothstep( 0.05, 0.5, p.y ) * ( 1.0 - smoothstep( 4.6, 5.5, p.y ) );
    col = uDustColor;
    alpha = lit * tw * edge * uDustAmount;
    size = 0.03 + 0.045 * aSeed.z;
  } else if ( aKind < 1.5 ) {
    // embers rise and gutter; in the Moth Garden they turn into slow drifting pollen
    float ph = fract( uEmberTime * ( 0.05 + 0.07 * aSeed.x ) + aSeed.y );
    float rise = mix( 3.8, 2.4, uPollen ) * ( 0.6 + 0.8 * aSeed.z );
    p.y = 0.1 + ph * rise;
    float sw = ph * 6.0 + aSeed.x * 30.0;
    float wide = ( 0.25 + 0.55 * uPollen ) * ( 0.3 + ph );
    p.x += sin( sw + uTime * 0.3 ) * wide;
    p.z += cos( sw * 0.8 + uTime * 0.23 ) * wide;
    float vis = step( aSeed.w, uEmberAmount );
    float fade = smoothstep( 0.0, 0.08, ph ) * ( 1.0 - smoothstep( 0.55, 1.0, ph ) );
    float flick = mix( 0.55 + 0.45 * sin( uTime * ( 9.0 + aSeed.z * 9.0 ) + aSeed.x * 90.0 ), 0.85, uPollen );
    col = uEmberColor;
    alpha = vis * fade * flick;
    size = mix( 0.045, 0.085, uPollen ) * ( 0.6 + 0.8 * aSeed.z );
  } else {
    // far, out-of-focus points of light
    float tw = 0.7 + 0.3 * sin( uTime * ( 0.3 + aSeed.x ) + aSeed.y * 40.0 );
    col = uBokehColor * ( 0.6 + 0.8 * aSeed.z );
    alpha = ( 0.1 + 0.16 * aSeed.w ) * tw;
    size = 0.55 + 0.8 * aSeed.x;
    fogged = 0.0;
    vShape = 1.0;
  }
  vec4 mv = modelViewMatrix * vec4( p, 1.0 );
  gl_Position = projectionMatrix * mv;
  float fog = exp( - uFogDensity * uFogDensity * mv.z * mv.z );
  alpha *= mix( 1.0, fog, fogged );
  vColor = vec4( col, alpha );
  gl_PointSize = min( size * uScale / max( - mv.z, 0.1 ), 160.0 );
}
`;

const ATMO_FRAG = /* glsl */ `
varying vec4 vColor;
varying float vShape;
void main() {
  vec2 p = gl_PointCoord - vec2( 0.5 );
  float d = clamp( length( p ) * 2.0, 0.0, 1.0 );
  float soft = 1.0 - smoothstep( 0.0, 1.0, d );
  soft *= soft;
  float disc = ( 1.0 - smoothstep( 0.78, 1.0, d ) ) * ( 0.75 + 0.25 * smoothstep( 0.5, 0.95, d ) );
  float a = mix( soft, disc, vShape );
  gl_FragColor = vec4( vColor.rgb, a * vColor.a );
}
`;

export class Atmosphere {
  readonly points: THREE.Points;
  private readonly geo: THREE.BufferGeometry;
  private readonly mat: THREE.ShaderMaterial;
  private readonly count: number;
  private emberTime = 0;
  private disposed = false;

  constructor(count: number, candle: THREE.Vector3) {
    this.count = count;
    const rnd = makeRng(0xa7305);
    const pos = new Float32Array(count * 3);
    const seed = new Float32Array(count * 4);
    const kind = new Float32Array(count);
    const bokeh = 14;
    for (let i = 0; i < count; i++) {
      let k = 0;
      if (i < bokeh) k = 2;
      else if (i % 3 === 0) k = 1;
      kind[i] = k;
      seed[i * 4] = rnd();
      seed[i * 4 + 1] = rnd();
      seed[i * 4 + 2] = rnd();
      seed[i * 4 + 3] = rnd();
      if (k === 2) {
        pos[i * 3] = (rnd() - 0.5) * 30;
        pos[i * 3 + 1] = 0.4 + rnd() * 7.5;
        pos[i * 3 + 2] = -10 - rnd() * 7;
      } else if (k === 1) {
        // a third of the embers hug the candle, the rest rise from around the stage
        if (rnd() < 0.3) {
          pos[i * 3] = candle.x + (rnd() - 0.5) * 1.6;
          pos[i * 3 + 2] = candle.z + (rnd() - 0.5) * 1.6;
        } else {
          const a = rnd() * Math.PI * 2;
          const r = 1.5 + Math.sqrt(rnd()) * 5;
          pos[i * 3] = Math.cos(a) * r;
          pos[i * 3 + 2] = Math.sin(a) * r - 0.5;
        }
        pos[i * 3 + 1] = 0;
      } else {
        pos[i * 3] = (rnd() - 0.5) * 15;
        pos[i * 3 + 1] = rnd() * 5.5;
        pos[i * 3 + 2] = -6.5 + rnd() * 11.5;
      }
    }
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4));
    this.geo.setAttribute('aKind', new THREE.BufferAttribute(kind, 1));
    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uEmberTime: { value: 0 },
        uScale: { value: 500 },
        uFogDensity: { value: 0.05 },
        uEmberAmount: { value: 0.3 },
        uDustAmount: { value: 1 },
        uPollen: { value: 0 },
        uCandle: { value: candle.clone() },
        uDustColor: { value: new THREE.Color(1, 0.8, 0.6) },
        uEmberColor: { value: new THREE.Color(1, 0.5, 0.2) },
        uBokehColor: { value: new THREE.Color(1, 0.7, 0.4) },
      },
      vertexShader: ATMO_VERT,
      fragmentShader: ATMO_FRAG,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
    });
    this.points = new THREE.Points(this.geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 10;
  }

  setFraction(f: number): void {
    this.geo.setDrawRange(0, Math.max(14, Math.floor(this.count * f)));
  }

  update(
    rawDt: number,
    time: number,
    scale: number,
    fogDensity: number,
    candle: THREE.Vector3,
    dust: THREE.Color,
    dustAmount: number,
    ember: THREE.Color,
    emberAmount: number,
    emberSpeed: number,
    pollen: number,
    bokeh: THREE.Color,
  ): void {
    this.emberTime += rawDt * emberSpeed;
    const u = this.mat.uniforms;
    u['uTime'].value = time;
    u['uEmberTime'].value = this.emberTime;
    u['uScale'].value = scale;
    u['uFogDensity'].value = fogDensity;
    u['uEmberAmount'].value = emberAmount;
    u['uDustAmount'].value = dustAmount;
    u['uPollen'].value = pollen;
    (u['uCandle'].value as THREE.Vector3).copy(candle);
    (u['uDustColor'].value as THREE.Color).copy(dust);
    (u['uEmberColor'].value as THREE.Color).copy(ember);
    (u['uBokehColor'].value as THREE.Color).copy(bokeh);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.geo.dispose();
    this.mat.dispose();
  }
}

// ---------------------------------------------------------------------------------------------
// Ground mist
// ---------------------------------------------------------------------------------------------

const MIST_VERT = /* glsl */ `
#include <fog_pars_vertex>
varying vec2 vXZ;
void main() {
  vec4 wp = modelMatrix * vec4( position, 1.0 );
  vXZ = wp.xz;
  vec4 mvPosition = viewMatrix * wp;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`;

const MIST_FRAG = /* glsl */ `
uniform float uTime;
uniform float uAlpha;
uniform vec3 uColor;
varying vec2 vXZ;
#include <fog_pars_fragment>
float mHash( vec2 p ) {
  return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 );
}
float mNoise( vec2 p ) {
  vec2 i = floor( p );
  vec2 f = fract( p );
  f = f * f * ( 3.0 - 2.0 * f );
  float a = mHash( i );
  float b = mHash( i + vec2( 1.0, 0.0 ) );
  float c = mHash( i + vec2( 0.0, 1.0 ) );
  float d = mHash( i + vec2( 1.0, 1.0 ) );
  return mix( mix( a, b, f.x ), mix( c, d, f.x ), f.y );
}
void main() {
  vec2 q = vXZ * 0.33;
  float n = mNoise( q + vec2( uTime * 0.03, uTime * 0.012 ) ) * 0.6
          + mNoise( q * 2.3 - vec2( uTime * 0.02, - uTime * 0.03 ) ) * 0.4;
  n = smoothstep( 0.3, 0.85, n );
  float r = length( vXZ );
  float fade = 1.0 - smoothstep( 4.0, 11.0, r );
  gl_FragColor = vec4( uColor, n * fade * uAlpha );
  #include <fog_fragment>
}
`;

export class Mist {
  readonly mesh: THREE.Mesh;
  private readonly geo: THREE.BufferGeometry;
  private readonly mat: THREE.ShaderMaterial;
  private disposed = false;

  constructor() {
    this.geo = new THREE.CircleGeometry(11.5, 40);
    this.geo.rotateX(-Math.PI / 2);
    this.mat = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.merge([
        THREE.UniformsLib['fog'],
        {
          uTime: { value: 0 },
          uAlpha: { value: 0.08 },
          uColor: { value: new THREE.Color(0.2, 0.25, 0.35) },
        },
      ]),
      vertexShader: MIST_VERT,
      fragmentShader: MIST_FRAG,
      transparent: true,
      depthWrite: false,
      fog: true,
    });
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.position.y = 0.09;
    this.mesh.renderOrder = 8;
    this.mesh.frustumCulled = false;
  }

  update(time: number, color: THREE.Color, brightness: number, alpha: number): void {
    const u = this.mat.uniforms;
    u['uTime'].value = time;
    u['uAlpha'].value = alpha;
    (u['uColor'].value as THREE.Color).copy(color).multiplyScalar(brightness);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.geo.dispose();
    this.mat.dispose();
  }
}

// ---------------------------------------------------------------------------------------------
// Ground decals (status rings, cast pulses) — one instanced draw call
// ---------------------------------------------------------------------------------------------

export const DECAL_GLOW = 0;
export const DECAL_FROST = 1;
export const DECAL_CRACKED = 2;
export const DECAL_THORNS = 3;
export const DECAL_PULSE = 4;

const DECAL_VERT = /* glsl */ `
attribute vec4 aColor;
attribute vec4 aParams;
uniform float uFogDensity;
varying vec2 vUv;
varying vec4 vColor;
varying vec4 vParams;
void main() {
  vUv = uv;
  vec4 lp = vec4( position, 1.0 );
  #ifdef USE_INSTANCING
    lp = instanceMatrix * lp;
  #endif
  vec4 mv = modelViewMatrix * lp;
  gl_Position = projectionMatrix * mv;
  float fog = exp( - uFogDensity * uFogDensity * mv.z * mv.z );
  vColor = vec4( aColor.rgb, aColor.a * fog );
  vParams = aParams;
}
`;

const DECAL_FRAG = /* glsl */ `
uniform float uTime;
varying vec2 vUv;
varying vec4 vColor;
varying vec4 vParams;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length( p );
  float ang = atan( p.y, p.x + 0.00001 );
  float style = vParams.x;
  float seed = vParams.z;
  float a = 0.0;
  if ( style < 0.5 ) {
    // soft ember glow
    a = 1.0 - smoothstep( 0.0, 1.0, r );
    a *= a;
    a *= 0.75 + 0.25 * sin( uTime * 3.0 + seed * 6.0 );
  } else if ( style < 1.5 ) {
    // frost ring with crystal spokes
    float band = 1.0 - smoothstep( 0.0, 0.07, abs( r - 0.8 ) );
    float spokes = pow( abs( cos( ang * 3.0 + seed ) ), 28.0 ) * smoothstep( 0.42, 0.7, r ) * ( 1.0 - smoothstep( 0.8, 0.98, r ) );
    a = band * 0.8 + spokes * 0.7 + ( 1.0 - smoothstep( 0.2, 0.8, r ) ) * 0.1;
  } else if ( style < 2.5 ) {
    // cracked ring
    float wob = 0.04 * sin( ang * 7.0 + seed * 5.0 );
    float band = 1.0 - smoothstep( 0.0, 0.06, abs( r - 0.8 - wob ) );
    float gaps = smoothstep( 0.12, 0.3, abs( sin( ang * 2.5 + seed * 6.0 ) ) );
    float cracks = pow( abs( sin( ang * 5.0 + seed * 3.0 ) ), 48.0 ) * smoothstep( 0.35, 0.75, r ) * ( 1.0 - smoothstep( 0.86, 0.98, r ) );
    a = band * gaps + cracks * 0.7;
    a *= 0.7 + 0.3 * sin( uTime * 5.0 + seed * 9.0 );
  } else if ( style < 3.5 ) {
    // ring of thorns
    float tri = abs( fract( ang * 11.0 / 6.2831853 + seed ) - 0.5 ) * 2.0;
    float tip = 0.62 + 0.36 * ( 1.0 - tri );
    a = smoothstep( 0.54, 0.6, r ) * ( 1.0 - smoothstep( tip - 0.05, tip, r ) ) * 0.85;
  } else {
    // expanding pulse
    float pr = clamp( vParams.y, 0.0, 1.0 );
    float ring = 1.0 - smoothstep( 0.0, 0.1, abs( r - pr * 0.9 ) );
    float fill = ( 1.0 - smoothstep( 0.0, max( pr, 0.01 ), r ) ) * 0.18;
    a = ( ring + fill ) * ( 1.0 - pr );
  }
  a *= 1.0 - smoothstep( 0.96, 1.0, r );
  gl_FragColor = vec4( vColor.rgb, a * vColor.a );
}
`;

export class Decals {
  readonly mesh: THREE.InstancedMesh;
  private readonly geo: THREE.BufferGeometry;
  private readonly mat: THREE.ShaderMaterial;
  private readonly cap: number;
  private readonly colAttr: THREE.InstancedBufferAttribute;
  private readonly parAttr: THREE.InstancedBufferAttribute;
  private readonly col: Float32Array;
  private readonly par: Float32Array;
  private n = 0;
  private disposed = false;

  constructor(capacity: number) {
    this.cap = capacity;
    this.geo = new THREE.PlaneGeometry(2, 2);
    this.geo.rotateX(-Math.PI / 2);
    this.col = new Float32Array(capacity * 4);
    this.par = new Float32Array(capacity * 4);
    this.colAttr = new THREE.InstancedBufferAttribute(this.col, 4);
    this.parAttr = new THREE.InstancedBufferAttribute(this.par, 4);
    this.colAttr.setUsage(THREE.DynamicDrawUsage);
    this.parAttr.setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute('aColor', this.colAttr);
    this.geo.setAttribute('aParams', this.parAttr);
    this.mat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uFogDensity: { value: 0.05 } },
      vertexShader: DECAL_VERT,
      fragmentShader: DECAL_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.mesh = new THREE.InstancedMesh(this.geo, this.mat, capacity);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 7;
    this.mesh.count = 0;
    this.mesh.visible = false;
  }

  begin(time: number, fogDensity: number): void {
    this.n = 0;
    this.mat.uniforms['uTime'].value = time;
    this.mat.uniforms['uFogDensity'].value = fogDensity;
  }

  push(x: number, z: number, radius: number, r: number, g: number, b: number, a: number, style: number, progress: number, seed: number): void {
    if (this.n >= this.cap || a <= 0.001) return;
    const i = this.n++;
    const m = this.mesh.instanceMatrix.array;
    const o = i * 16;
    m[o] = radius;
    m[o + 1] = 0;
    m[o + 2] = 0;
    m[o + 3] = 0;
    m[o + 4] = 0;
    m[o + 5] = 1;
    m[o + 6] = 0;
    m[o + 7] = 0;
    m[o + 8] = 0;
    m[o + 9] = 0;
    m[o + 10] = radius;
    m[o + 11] = 0;
    m[o + 12] = x;
    m[o + 13] = 0.02 + i * 0.0015;
    m[o + 14] = z;
    m[o + 15] = 1;
    const i4 = i * 4;
    this.col[i4] = r;
    this.col[i4 + 1] = g;
    this.col[i4 + 2] = b;
    this.col[i4 + 3] = a;
    this.par[i4] = style;
    this.par[i4 + 1] = progress;
    this.par[i4 + 2] = seed;
    this.par[i4 + 3] = 0;
  }

  end(): void {
    this.mesh.count = this.n;
    this.mesh.visible = this.n > 0;
    if (this.n > 0) {
      this.mesh.instanceMatrix.needsUpdate = true;
      this.colAttr.needsUpdate = true;
      this.parAttr.needsUpdate = true;
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.geo.dispose();
    this.mat.dispose();
    this.mesh.dispose();
  }
}
