import * as THREE from 'three';

/**
 * Emberwick paint box. A deliberately small, inky palette: everything on the table is
 * painted from these pots, so figures read as one hand-painted set by candlelight.
 */
export const PALETTE: {
  soot: number;
  ink: number;
  bone: number;
  oxblood: number;
  verdigris: number;
  tallow: number;
  moth: number;
  rust: number;
  lichen: number;
  ember: number;
  flame: number;
  frost: number;
  brass: number;
  wood: number;
  stone: number;
  wax: number;
} = {
  soot: 0x1c1b20,
  ink: 0x2b2a3a,
  bone: 0xd8cdb4,
  oxblood: 0x6f1f25,
  verdigris: 0x4c8c7a,
  tallow: 0xd6b05a,
  moth: 0x77618f,
  rust: 0x97502b,
  lichen: 0x7c8a48,
  ember: 0xff6a1f,
  flame: 0xffb24a,
  frost: 0x9fd8ff,
  brass: 0xa5823a,
  wood: 0x4b3627,
  stone: 0x6c6b72,
  wax: 0xe4d9bd,
};

/** Shared rim-light uniforms used by every paint() material; the renderer sets these per mood. */
export const rimUniforms: {
  uRimColor: { value: THREE.Color };
  uRimStrength: { value: number };
  uRimPower: { value: number };
} = {
  uRimColor: { value: new THREE.Color(0x6f7fd8) },
  uRimStrength: { value: 0.55 },
  uRimPower: { value: 2.6 },
};

const paintCache = new Map<string, THREE.MeshToonMaterial>();
const glowCache = new Map<string, THREE.MeshBasicMaterial>();
const gradientCache = new Map<number, THREE.DataTexture>();

/**
 * Stepped light ramp. MeshToonMaterial samples this at u = dot(N, L) * 0.5 + 0.5, so the
 * terminator sits in the middle of the texture. Bands are placed between dotNL -0.15 and
 * 0.6 so back faces stay properly dark (the rim light picks them out instead).
 */
function gradientMap(steps: number): THREE.DataTexture {
  const n = Math.max(2, Math.min(8, Math.round(steps)));
  const cached = gradientCache.get(n);
  if (cached) return cached;
  const W = 64;
  const data = new Uint8Array(W * 4);
  for (let i = 0; i < W; i++) {
    const d = ((i + 0.5) / W) * 2 - 1;
    const t = Math.min(1, Math.max(0, (d + 0.15) / 0.75));
    const band = Math.min(n - 1, Math.ceil(t * (n - 1) - 1e-6));
    const v = 0.07 + 0.93 * Math.pow(band / (n - 1), 1.2);
    const b = Math.round(v * 255);
    data[i * 4] = b;
    data[i * 4 + 1] = b;
    data[i * 4 + 2] = b;
    data[i * 4 + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, W, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  gradientCache.set(n, tex);
  return tex;
}

const PAINT_PARS_VERTEX = /* glsl */ `
varying vec3 vEwPaintPos;
`;

const PAINT_PARS_FRAGMENT = /* glsl */ `
varying vec3 vEwPaintPos;
uniform vec3 uRimColor;
uniform float uRimStrength;
uniform float uRimPower;
uniform float uRimMul;
float ewHash( vec3 p ) {
	p = fract( p * 0.3183099 + 0.1 );
	p *= 17.0;
	return fract( p.x * p.y * p.z * ( p.x + p.y + p.z ) );
}
float ewNoise( vec3 x ) {
	vec3 i = floor( x );
	vec3 f = fract( x );
	f = f * f * ( 3.0 - 2.0 * f );
	return mix(
		mix( mix( ewHash( i ), ewHash( i + vec3( 1.0, 0.0, 0.0 ) ), f.x ),
			mix( ewHash( i + vec3( 0.0, 1.0, 0.0 ) ), ewHash( i + vec3( 1.0, 1.0, 0.0 ) ), f.x ), f.y ),
		mix( mix( ewHash( i + vec3( 0.0, 0.0, 1.0 ) ), ewHash( i + vec3( 1.0, 0.0, 1.0 ) ), f.x ),
			mix( ewHash( i + vec3( 0.0, 1.0, 1.0 ) ), ewHash( i + vec3( 1.0, 1.0, 1.0 ) ), f.x ), f.y ),
		f.z );
}
`;

/** Painterly value noise in object space: broad brush mottling plus a finer grain. */
const PAINT_NOISE_FRAGMENT = /* glsl */ `
{
	float ewN = ewNoise( vEwPaintPos * 7.0 ) * 0.62 + ewNoise( vEwPaintPos * 29.0 ) * 0.38;
	diffuseColor.rgb *= 0.84 + 0.32 * ewN;
}
`;

/**
 * Fresnel rim, in view space. Masked towards facets that tip upward/away so it reads as a
 * back light spilling over shoulders and hat brims rather than an outline all the way round.
 */
const PAINT_RIM_FRAGMENT = /* glsl */ `
{
	vec3 ewV = normalize( vViewPosition );
	float ewF = pow( 1.0 - saturate( dot( normal, ewV ) ), uRimPower );
	float ewMask = 0.25 + 0.75 * smoothstep( -0.55, 0.45, normal.y );
	outgoingLight += uRimColor * ( ewF * ewMask * uRimStrength * uRimMul );
}
`;

function hexOf(c: THREE.ColorRepresentation): number {
  return new THREE.Color(c).getHex();
}

/**
 * Cel/painted-wood material: MeshToonMaterial with a stepped gradient map (NearestFilter),
 * a fresnel rim term and a faint painterly value noise. Responds to scene lights, shadows
 * and fog. Cached by parameter key so the same paint is one material.
 */
export function paint(
  color: THREE.ColorRepresentation,
  opts?: {
    emissive?: THREE.ColorRepresentation;
    emissiveIntensity?: number;
    rim?: number;
    steps?: number;
    side?: THREE.Side;
    transparent?: boolean;
    opacity?: number;
  },
): THREE.MeshToonMaterial {
  const hex = hexOf(color);
  const emissive = opts?.emissive !== undefined ? hexOf(opts.emissive) : 0x000000;
  const emissiveIntensity = opts?.emissiveIntensity ?? 1;
  const rim = opts?.rim ?? 1;
  const steps = opts?.steps ?? 4;
  const side = opts?.side ?? THREE.FrontSide;
  const transparent = opts?.transparent ?? false;
  const opacity = opts?.opacity ?? 1;
  const key = [hex, emissive, emissiveIntensity, rim, steps, side, transparent ? 1 : 0, opacity].join('|');
  const cached = paintCache.get(key);
  if (cached) return cached;

  const mat = new THREE.MeshToonMaterial({
    color: hex,
    gradientMap: gradientMap(steps),
    emissive,
    emissiveIntensity,
    side,
    transparent,
    opacity,
  });
  if (transparent) mat.depthWrite = false;
  const rimMul = { value: rim };
  mat.onBeforeCompile = (shader) => {
    shader.uniforms['uRimColor'] = rimUniforms.uRimColor;
    shader.uniforms['uRimStrength'] = rimUniforms.uRimStrength;
    shader.uniforms['uRimPower'] = rimUniforms.uRimPower;
    shader.uniforms['uRimMul'] = rimMul;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${PAINT_PARS_VERTEX}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n\tvEwPaintPos = position;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${PAINT_PARS_FRAGMENT}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${PAINT_NOISE_FRAGMENT}`)
      .replace('#include <opaque_fragment>', `${PAINT_RIM_FRAGMENT}\n\t#include <opaque_fragment>`);
  };
  mat.customProgramCacheKey = () => 'emberwick-paint-v1';
  paintCache.set(key, mat);
  return mat;
}

/** Unlit emissive for flames/eyes/coals: colour values > 1 so bloom catches it (toneMapped: false). */
export function glow(color: THREE.ColorRepresentation, intensity = 2.2): THREE.MeshBasicMaterial {
  const hex = hexOf(color);
  const key = `${hex}|${intensity}`;
  const cached = glowCache.get(key);
  if (cached) return cached;
  const mat = new THREE.MeshBasicMaterial({ toneMapped: false });
  // Scaled down from the authored values: at close range the full values bloomed over the faces.
  mat.color.set(hex).multiplyScalar(1 + (intensity - 1) * 0.45);
  glowCache.set(key, mat);
  return mat;
}

/**
 * Apply flat-ish faceting: returns the geometry converted to non-indexed with computed
 * vertex normals (the carved look). The input is returned as-is when already non-indexed.
 */
export function facet<T extends THREE.BufferGeometry>(geo: T): THREE.BufferGeometry {
  const out: THREE.BufferGeometry = geo.index ? geo.toNonIndexed() : geo;
  out.computeVertexNormals();
  return out;
}

/** Dispose every cached material/texture (called when the game unmounts). */
export function disposeMaterials(): void {
  for (const m of paintCache.values()) m.dispose();
  for (const m of glowCache.values()) m.dispose();
  for (const t of gradientCache.values()) t.dispose();
  paintCache.clear();
  glowCache.clear();
  gradientCache.clear();
}
