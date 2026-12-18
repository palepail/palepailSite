/**
 * Emberwick arena — small math helpers and the five lighting moods.
 * No DOM access and no GPU resources in this file.
 */
import * as THREE from 'three';

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}
export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}
export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}
/** Frame-rate independent exponential approach. */
export function damp(cur: number, target: number, lambda: number, dt: number): number {
  return target + (cur - target) * Math.exp(-lambda * dt);
}
export function smooth01(t: number): number {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
}
export function easeInOutCubic(t: number): number {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}
export function easeOutCubic(t: number): number {
  const x = 1 - clamp01(t);
  return 1 - x * x * x;
}
export function easeOutQuad(t: number): number {
  const x = 1 - clamp01(t);
  return 1 - x * x;
}
export function easeInQuad(t: number): number {
  const x = clamp01(t);
  return x * x;
}
export function easeOutBack(t: number): number {
  const x = clamp01(t) - 1;
  const c = 1.70158;
  return 1 + (c + 1) * x * x * x + c * x * x;
}
/** Classic bounce-out: reaches 1 at ~0.36 and bounces three times. */
export function bounceOut(t: number): number {
  let x = clamp01(t);
  const n = 7.5625;
  const d = 2.75;
  if (x < 1 / d) return n * x * x;
  if (x < 2 / d) {
    x -= 1.5 / d;
    return n * x * x + 0.75;
  }
  if (x < 2.5 / d) {
    x -= 2.25 / d;
    return n * x * x + 0.9375;
  }
  x -= 2.625 / d;
  return n * x * x + 0.984375;
}

function hash1(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}
/** 1D value noise, range [-1, 1]. */
export function vnoise(x: number): number {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * (3 - 2 * f);
  return (hash1(i) * (1 - u) + hash1(i + 1) * u) * 2 - 1;
}
/** Three octaves of value noise, range roughly [-1, 1]. */
export function fbm1(x: number): number {
  return vnoise(x) * 0.57 + vnoise(x * 2.17 + 13.7) * 0.29 + vnoise(x * 4.61 + 71.3) * 0.14;
}
export function wrapAngle(a: number): number {
  let x = (a + Math.PI) % (Math.PI * 2);
  if (x < 0) x += Math.PI * 2;
  return x - Math.PI;
}
/** Tiny deterministic generator for procedural textures and scatter. */
export function makeRng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// ---------------------------------------------------------------------------------------------
// Moods
// ---------------------------------------------------------------------------------------------

export const MOOD_COLOR_KEYS = [
  'bg',
  'fog',
  'key',
  'rim',
  'hemiSky',
  'hemiGround',
  'figRim',
  'dust',
  'ember',
  'mist',
  'shadowTint',
  'highTint',
] as const;
export type MoodColorKey = (typeof MOOD_COLOR_KEYS)[number];

export const MOOD_NUM_KEYS = [
  'fogDensity',
  'keyIntensity',
  'glowIntensity',
  'rimIntensity',
  'hemiIntensity',
  'figRimStrength',
  'figRimPower',
  'emberAmount',
  'emberSpeed',
  'pollen',
  'dustAmount',
  'mistAlpha',
  'saturation',
  'exposure',
  'vignette',
  'bloom',
  'grain',
  'flame',
] as const;
export type MoodNumKey = (typeof MOOD_NUM_KEYS)[number];

export type MoodColors = Record<MoodColorKey, THREE.Color>;
export type MoodNums = Record<MoodNumKey, number>;

export interface Mood {
  name: string;
  c: MoodColors;
  n: MoodNums;
}

/** sRGB hex -> linear working colour. */
function hx(hex: number): THREE.Color {
  return new THREE.Color(hex);
}
/** Raw linear multiplier (used for grading tints, may exceed 1). */
function raw(r: number, g: number, b: number): THREE.Color {
  const c = new THREE.Color();
  c.r = r;
  c.g = g;
  c.b = b;
  return c;
}

export function createMoods(): Mood[] {
  return [
    {
      name: 'Camp',
      c: {
        bg: hx(0x0b0705),
        fog: hx(0x130b06),
        key: hx(0xffb066),
        rim: hx(0x5a5478),
        hemiSky: hx(0x3a2a20),
        hemiGround: hx(0x0c0806),
        figRim: hx(0xffc890),
        dust: hx(0xffd9a0),
        ember: hx(0xff9a40),
        mist: hx(0x6a4a30),
        shadowTint: raw(0.96, 0.97, 1.06),
        highTint: raw(1.1, 1.0, 0.88),
      },
      n: {
        fogDensity: 0.045,
        keyIntensity: 125,
        glowIntensity: 26,
        rimIntensity: 1.0,
        hemiIntensity: 0.5,
        figRimStrength: 0.35,
        figRimPower: 3.0,
        emberAmount: 0.3,
        emberSpeed: 0.8,
        pollen: 0,
        dustAmount: 1.0,
        mistAlpha: 0.05,
        saturation: 1.0,
        exposure: 1.08,
        vignette: 0.5,
        bloom: 0.5,
        grain: 0.8,
        flame: 1.1,
      },
    },
    {
      name: 'The Cellar Stair',
      c: {
        bg: hx(0x06070b),
        fog: hx(0x0a0c14),
        key: hx(0xffa052),
        rim: hx(0x6070e0),
        hemiSky: hx(0x1a2238),
        hemiGround: hx(0x080606),
        figRim: hx(0x8098ff),
        dust: hx(0xffd0a0),
        ember: hx(0xff8a30),
        mist: hx(0x3a4660),
        shadowTint: raw(0.86, 0.95, 1.16),
        highTint: raw(1.08, 1.0, 0.9),
      },
      n: {
        fogDensity: 0.055,
        keyIntensity: 100,
        glowIntensity: 20,
        rimIntensity: 2.2,
        hemiIntensity: 0.35,
        figRimStrength: 0.7,
        figRimPower: 2.6,
        emberAmount: 0.28,
        emberSpeed: 1.0,
        pollen: 0,
        dustAmount: 1.0,
        mistAlpha: 0.07,
        saturation: 0.95,
        exposure: 1.05,
        vignette: 0.58,
        bloom: 0.55,
        grain: 1.0,
        flame: 1.0,
      },
    },
    {
      name: 'Moth Garden',
      c: {
        bg: hx(0x040a0a),
        fog: hx(0x081512),
        key: hx(0xf0d9a8),
        rim: hx(0x5fd6b0),
        hemiSky: hx(0x16302a),
        hemiGround: hx(0x060a06),
        figRim: hx(0x7fe8c0),
        dust: hx(0xd8f0c0),
        ember: hx(0xd9e88a),
        mist: hx(0x2e5a4a),
        shadowTint: raw(0.86, 1.07, 1.0),
        highTint: raw(1.04, 1.03, 0.9),
      },
      n: {
        fogDensity: 0.06,
        keyIntensity: 74,
        glowIntensity: 14,
        rimIntensity: 2.6,
        hemiIntensity: 0.4,
        figRimStrength: 0.8,
        figRimPower: 2.4,
        emberAmount: 0.75,
        emberSpeed: 0.35,
        pollen: 1,
        dustAmount: 1.2,
        mistAlpha: 0.12,
        saturation: 0.9,
        exposure: 1.05,
        vignette: 0.6,
        bloom: 0.6,
        grain: 1.0,
        flame: 0.9,
      },
    },
    {
      name: 'The Tallow Works',
      c: {
        bg: hx(0x0d0403),
        fog: hx(0x1a0705),
        key: hx(0xff6a2a),
        rim: hx(0xb0304a),
        hemiSky: hx(0x3a1208),
        hemiGround: hx(0x0a0302),
        figRim: hx(0xff6a40),
        dust: hx(0xffb080),
        ember: hx(0xff5a18),
        mist: hx(0x5a2010),
        shadowTint: raw(1.1, 0.9, 0.85),
        highTint: raw(1.1, 0.98, 0.85),
      },
      n: {
        fogDensity: 0.06,
        keyIntensity: 120,
        glowIntensity: 30,
        rimIntensity: 1.8,
        hemiIntensity: 0.45,
        figRimStrength: 0.7,
        figRimPower: 2.6,
        emberAmount: 1.0,
        emberSpeed: 1.7,
        pollen: 0,
        dustAmount: 0.8,
        mistAlpha: 0.1,
        saturation: 1.05,
        exposure: 1.0,
        vignette: 0.62,
        bloom: 0.8,
        grain: 1.1,
        flame: 1.25,
      },
    },
    {
      name: 'The Dark',
      c: {
        bg: hx(0x020308),
        fog: hx(0x03050c),
        key: hx(0xffb070),
        rim: hx(0x3a4a80),
        hemiSky: hx(0x0c1224),
        hemiGround: hx(0x020204),
        figRim: hx(0x7088d0),
        dust: hx(0x9fb0d0),
        ember: hx(0xffa050),
        mist: hx(0x1c2440),
        shadowTint: raw(0.8, 0.92, 1.2),
        highTint: raw(1.0, 1.0, 1.0),
      },
      n: {
        fogDensity: 0.085,
        keyIntensity: 44,
        glowIntensity: 9,
        rimIntensity: 1.5,
        hemiIntensity: 0.3,
        figRimStrength: 0.9,
        figRimPower: 2.2,
        emberAmount: 0.08,
        emberSpeed: 0.6,
        pollen: 0,
        dustAmount: 0.6,
        mistAlpha: 0.1,
        saturation: 0.58,
        exposure: 1.0,
        vignette: 0.8,
        bloom: 0.6,
        grain: 1.3,
        flame: 0.6,
      },
    },
  ];
}

export function cloneMood(m: Mood): Mood {
  const c = {} as MoodColors;
  for (const k of MOOD_COLOR_KEYS) c[k] = m.c[k].clone();
  const n = {} as MoodNums;
  for (const k of MOOD_NUM_KEYS) n[k] = m.n[k];
  return { name: m.name, c, n };
}

export function copyMood(into: Mood, from: Mood): void {
  for (const k of MOOD_COLOR_KEYS) into.c[k].copy(from.c[k]);
  for (const k of MOOD_NUM_KEYS) into.n[k] = from.n[k];
  into.name = from.name;
}

export function lerpMood(into: Mood, a: Mood, b: Mood, t: number): void {
  for (const k of MOOD_COLOR_KEYS) into.c[k].copy(a.c[k]).lerp(b.c[k], t);
  for (const k of MOOD_NUM_KEYS) into.n[k] = a.n[k] + (b.n[k] - a.n[k]) * t;
}
