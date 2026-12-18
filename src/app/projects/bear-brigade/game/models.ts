import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * Low-poly toy models built from primitives, one merged geometry per creature with its colours
 * baked into the vertices, so each kind draws as a single instanced mesh. Models stand on y = 0,
 * face +z (toward the squad), and are roughly 1 unit tall unless noted.
 */

type Vec = [number, number, number];

interface PartOptions {
  at?: Vec;
  scale?: Vec;
  rotate?: Vec;
}

/** One coloured piece of a model. */
function part(geometry: THREE.BufferGeometry, color: string, { at = [0, 0, 0], scale = [1, 1, 1], rotate = [0, 0, 0] }: PartOptions = {}): THREE.BufferGeometry {
  const g = (geometry.index ? geometry.toNonIndexed() : geometry.clone()) as THREE.BufferGeometry;
  g.deleteAttribute('uv');
  g.scale(...scale);
  g.rotateX(rotate[0]);
  g.rotateY(rotate[1]);
  g.rotateZ(rotate[2]);
  g.translate(...at);
  const c = new THREE.Color(color);
  const colors = new Float32Array(g.attributes['position'].count * 3);
  for (let i = 0; i < colors.length; i += 3) colors.set([c.r, c.g, c.b], i);
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return g;
}

// Shared low-poly shapes (small segment counts give the faceted toy look).
const ball = new THREE.IcosahedronGeometry(0.5, 1);
const smallBall = new THREE.IcosahedronGeometry(0.5, 0);
const cone = new THREE.ConeGeometry(0.5, 1, 6);
const cylinder = new THREE.CylinderGeometry(0.5, 0.5, 1, 7);
const box = new THREE.BoxGeometry(1, 1, 1);

const ellipsoid = (color: string, at: Vec, scale: Vec, rotate?: Vec) => part(ball, color, { at, scale, rotate });
const dot = (color: string, at: Vec, size: number) => part(smallBall, color, { at, scale: [size, size, size] });
const leg = (color: string, x: number, z: number, height: number, width = 0.16) =>
  part(cylinder, color, { at: [x, height / 2, z], scale: [width, height, width] });
/** A pair of eyes looking forward (+z) from a head at `at`. */
const eyes = (at: Vec, spread: number, size = 0.08) => [dot('#111111', [at[0] - spread, at[1], at[2]], size), dot('#111111', [at[0] + spread, at[1], at[2]], size)];

function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = mergeGeometries(parts.flat())!;
  merged.computeBoundingSphere();
  return merged;
}

const BUILDERS: Record<string, () => THREE.BufferGeometry> = {
  /** About 1.3 tall. Faces +z like the others; the renderer turns bears to face the horde. */
  bear: () => {
    const fur = '#8a5a2c';
    const tan = '#d6a56b';
    return merge([
      leg(fur, -0.2, 0.12, 0.35, 0.22),
      leg(fur, 0.2, 0.12, 0.35, 0.22),
      leg(fur, -0.2, -0.18, 0.35, 0.22),
      leg(fur, 0.2, -0.18, 0.35, 0.22),
      ellipsoid(fur, [0, 0.62, 0], [0.82, 0.78, 0.72]),
      ellipsoid(tan, [0, 0.6, 0.26], [0.5, 0.52, 0.3]),
      ellipsoid(fur, [0, 1.08, 0.08], [0.58, 0.52, 0.52]),
      ellipsoid(fur, [-0.22, 1.32, 0.04], [0.18, 0.18, 0.12]),
      ellipsoid(fur, [0.22, 1.32, 0.04], [0.18, 0.18, 0.12]),
      ellipsoid(tan, [0, 1.0, 0.32], [0.26, 0.2, 0.2]),
      dot('#1a1008', [0, 1.05, 0.42], 0.09),
      ...eyes([0, 1.15, 0.3], 0.13),
      // Honey blaster held in front, and a little tail behind.
      part(cylinder, '#f0a828', { at: [0.22, 0.7, 0.34], scale: [0.14, 0.42, 0.14], rotate: [Math.PI / 2, 0, 0] }),
      dot(fur, [0, 0.55, -0.38], 0.16),
      // What you see from behind: a red bandana and a honey tank on the back.
      part(cylinder, '#d8342a', { at: [0, 0.9, 0.02], scale: [0.62, 0.12, 0.58] }),
      part(cylinder, '#ffc23d', { at: [0, 0.72, -0.36], scale: [0.36, 0.5, 0.3] }),
      part(cylinder, '#c98a1c', { at: [0, 1.0, -0.36], scale: [0.18, 0.08, 0.16] }),
    ]);
  },

  squirrel: () => {
    const fur = '#c8742f';
    return merge([
      leg(fur, -0.12, 0.08, 0.2),
      leg(fur, 0.12, 0.08, 0.2),
      ellipsoid(fur, [0, 0.4, 0], [0.5, 0.55, 0.55]),
      ellipsoid('#f3dcb6', [0, 0.38, 0.2], [0.3, 0.38, 0.2]),
      ellipsoid(fur, [0, 0.78, 0.12], [0.4, 0.38, 0.38]),
      part(cone, fur, { at: [-0.12, 1.0, 0.1], scale: [0.12, 0.2, 0.12] }),
      part(cone, fur, { at: [0.12, 1.0, 0.1], scale: [0.12, 0.2, 0.12] }),
      ...eyes([0, 0.82, 0.29], 0.1),
      dot('#3a2010', [0, 0.74, 0.32], 0.06),
      // The big bushy tail curling up behind.
      ellipsoid('#b0601f', [0, 0.55, -0.35], [0.36, 0.6, 0.32], [-0.4, 0, 0]),
      ellipsoid('#b0601f', [0, 0.95, -0.42], [0.34, 0.38, 0.3]),
    ]);
  },

  rabbit: () => {
    const fur = '#e9e4da';
    return merge([
      ellipsoid(fur, [0, 0.35, 0], [0.55, 0.5, 0.62]),
      ellipsoid(fur, [0, 0.68, 0.2], [0.38, 0.36, 0.36]),
      ellipsoid(fur, [-0.1, 1.05, 0.14], [0.11, 0.48, 0.09], [0, 0, 0.12]),
      ellipsoid(fur, [0.1, 1.05, 0.14], [0.11, 0.48, 0.09], [0, 0, -0.12]),
      ellipsoid('#f4b6c2', [-0.1, 1.05, 0.18], [0.06, 0.36, 0.03], [0, 0, 0.12]),
      ellipsoid('#f4b6c2', [0.1, 1.05, 0.18], [0.06, 0.36, 0.03], [0, 0, -0.12]),
      ...eyes([0, 0.73, 0.36], 0.1),
      dot('#e88a9c', [0, 0.64, 0.38], 0.06),
      dot('#ffffff', [0, 0.42, -0.34], 0.2),
      ellipsoid(fur, [-0.16, 0.12, 0.22], [0.12, 0.12, 0.22]),
      ellipsoid(fur, [0.16, 0.12, 0.22], [0.12, 0.12, 0.22]),
    ]);
  },

  hedgehog: () => {
    const spines: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2;
      const row = i % 2;
      spines.push(
        part(cone, '#4a3220', {
          at: [Math.cos(a) * 0.22, 0.48 + row * 0.08, -0.06 + Math.sin(a) * 0.22],
          scale: [0.1, 0.32, 0.1],
          rotate: [Math.sin(a) * -0.9, 0, Math.cos(a) * 0.9],
        }),
      );
    }
    return merge([
      ellipsoid('#7a5a3c', [0, 0.32, -0.05], [0.62, 0.48, 0.66]),
      ...spines,
      ellipsoid('#e8d0a8', [0, 0.28, 0.28], [0.32, 0.28, 0.32]),
      part(cone, '#e8d0a8', { at: [0, 0.26, 0.48], scale: [0.16, 0.2, 0.16], rotate: [Math.PI / 2, 0, 0] }),
      dot('#111111', [0, 0.26, 0.58], 0.08),
      ...eyes([0, 0.36, 0.4], 0.1, 0.06),
    ]);
  },

  raccoon: () => {
    const fur = '#8d8f96';
    const rings: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 4; i++) rings.push(ellipsoid(i % 2 ? '#3a3a3e' : '#9ea0a6', [0, 0.38 + i * 0.12, -0.36 - i * 0.08], [0.22, 0.16, 0.2]));
    return merge([
      leg('#3a3a3e', -0.16, 0.12, 0.22),
      leg('#3a3a3e', 0.16, 0.12, 0.22),
      leg('#3a3a3e', -0.16, -0.16, 0.22),
      leg('#3a3a3e', 0.16, -0.16, 0.22),
      ellipsoid(fur, [0, 0.42, 0], [0.6, 0.5, 0.66]),
      ellipsoid(fur, [0, 0.72, 0.28], [0.44, 0.38, 0.38]),
      ellipsoid('#f0eee8', [0, 0.66, 0.44], [0.22, 0.16, 0.16]),
      ellipsoid('#2a2a2e', [0, 0.78, 0.4], [0.42, 0.12, 0.12]),
      ...eyes([0, 0.79, 0.46], 0.1, 0.06),
      dot('#111111', [0, 0.66, 0.53], 0.06),
      part(cone, fur, { at: [-0.15, 0.94, 0.26], scale: [0.12, 0.16, 0.1] }),
      part(cone, fur, { at: [0.15, 0.94, 0.26], scale: [0.12, 0.16, 0.1] }),
      ...rings,
    ]);
  },

  skunk: () => {
    const black = '#1f1f24';
    return merge([
      leg(black, -0.15, 0.12, 0.2),
      leg(black, 0.15, 0.12, 0.2),
      leg(black, -0.15, -0.14, 0.2),
      leg(black, 0.15, -0.14, 0.2),
      ellipsoid(black, [0, 0.38, 0], [0.58, 0.46, 0.66]),
      ellipsoid('#f4f4f4', [0, 0.58, -0.02], [0.18, 0.12, 0.6]),
      ellipsoid(black, [0, 0.62, 0.3], [0.38, 0.34, 0.36]),
      ellipsoid('#f4f4f4', [0, 0.74, 0.38], [0.08, 0.2, 0.08]),
      ...eyes([0, 0.66, 0.46], 0.1, 0.06),
      // The tail goes up and over, with its own white stripe.
      ellipsoid(black, [0, 0.72, -0.42], [0.4, 0.7, 0.34], [-0.3, 0, 0]),
      ellipsoid('#f4f4f4', [0, 0.82, -0.36], [0.14, 0.5, 0.14], [-0.3, 0, 0]),
    ]);
  },

  badger: () => {
    const fur = '#6e6e72';
    return merge([
      leg('#2c2c30', -0.2, 0.18, 0.18, 0.2),
      leg('#2c2c30', 0.2, 0.18, 0.18, 0.2),
      leg('#2c2c30', -0.2, -0.2, 0.18, 0.2),
      leg('#2c2c30', 0.2, -0.2, 0.18, 0.2),
      ellipsoid(fur, [0, 0.34, 0], [0.8, 0.44, 0.9]),
      ellipsoid('#f2f2f0', [0, 0.44, 0.48], [0.4, 0.34, 0.4]),
      ellipsoid('#1e1e22', [-0.11, 0.5, 0.52], [0.1, 0.28, 0.32]),
      ellipsoid('#1e1e22', [0.11, 0.5, 0.52], [0.1, 0.28, 0.32]),
      dot('#111111', [0, 0.38, 0.7], 0.08),
      ...eyes([0, 0.48, 0.66], 0.11, 0.05),
    ]);
  },

  beaver: () => {
    const fur = '#7a4a25';
    return merge([
      ellipsoid(fur, [0, 0.42, 0], [0.7, 0.66, 0.72]),
      ellipsoid('#a06a3a', [0, 0.4, 0.24], [0.42, 0.46, 0.28]),
      ellipsoid(fur, [0, 0.8, 0.22], [0.46, 0.4, 0.42]),
      ellipsoid('#a06a3a', [0, 0.74, 0.42], [0.26, 0.18, 0.16]),
      part(box, '#fff7e0', { at: [-0.035, 0.64, 0.48], scale: [0.06, 0.1, 0.03] }),
      part(box, '#fff7e0', { at: [0.035, 0.64, 0.48], scale: [0.06, 0.1, 0.03] }),
      dot('#111111', [0, 0.78, 0.5], 0.07),
      ...eyes([0, 0.88, 0.4], 0.12, 0.06),
      dot(fur, [-0.2, 1.0, 0.18], 0.12),
      dot(fur, [0.2, 1.0, 0.18], 0.12),
      // Flat paddle tail lying behind.
      part(box, '#4a3020', { at: [0, 0.06, -0.52], scale: [0.36, 0.06, 0.5] }),
    ]);
  },

  wolf: () => {
    const fur = '#7d8691';
    return merge([
      leg(fur, -0.15, 0.25, 0.42),
      leg(fur, 0.15, 0.25, 0.42),
      leg(fur, -0.15, -0.25, 0.42),
      leg(fur, 0.15, -0.25, 0.42),
      ellipsoid(fur, [0, 0.58, 0], [0.5, 0.42, 0.9]),
      ellipsoid('#d8dce0', [0, 0.52, 0.2], [0.32, 0.3, 0.4]),
      ellipsoid(fur, [0, 0.86, 0.42], [0.36, 0.34, 0.38]),
      part(cone, '#9aa2ac', { at: [0, 0.8, 0.66], scale: [0.2, 0.3, 0.2], rotate: [Math.PI / 2, 0, 0] }),
      dot('#111111', [0, 0.8, 0.82], 0.07),
      part(cone, fur, { at: [-0.12, 1.08, 0.36], scale: [0.12, 0.24, 0.1] }),
      part(cone, fur, { at: [0.12, 1.08, 0.36], scale: [0.12, 0.24, 0.1] }),
      ...eyes([0, 0.92, 0.56], 0.1, 0.06),
      ellipsoid(fur, [0, 0.62, -0.52], [0.16, 0.16, 0.44], [0.5, 0, 0]),
    ]);
  },

  /** Boss: about 2 tall with antlers. */
  stag: () => {
    const fur = '#a0682e';
    const antler = '#f1e4c8';
    const tines: THREE.BufferGeometry[] = [];
    for (const side of [-1, 1]) {
      tines.push(part(cylinder, antler, { at: [side * 0.22, 1.85, 0.3], scale: [0.06, 0.5, 0.06], rotate: [0, 0, side * -0.6] }));
      tines.push(part(cylinder, antler, { at: [side * 0.38, 2.05, 0.3], scale: [0.05, 0.36, 0.05], rotate: [0, 0, side * 0.2] }));
      tines.push(part(cylinder, antler, { at: [side * 0.3, 1.98, 0.42], scale: [0.05, 0.28, 0.05], rotate: [0.6, 0, 0] }));
    }
    return merge([
      leg('#7a4c20', -0.18, 0.3, 0.75, 0.12),
      leg('#7a4c20', 0.18, 0.3, 0.75, 0.12),
      leg('#7a4c20', -0.18, -0.3, 0.75, 0.12),
      leg('#7a4c20', 0.18, -0.3, 0.75, 0.12),
      ellipsoid(fur, [0, 0.95, 0], [0.56, 0.5, 1.0]),
      ellipsoid('#f2e2c6', [0, 0.85, 0.15], [0.34, 0.3, 0.5]),
      part(cylinder, fur, { at: [0, 1.25, 0.38], scale: [0.22, 0.5, 0.22], rotate: [0.5, 0, 0] }),
      ellipsoid(fur, [0, 1.55, 0.5], [0.3, 0.3, 0.46]),
      dot('#111111', [0, 1.5, 0.74], 0.08),
      ...eyes([0, 1.6, 0.64], 0.12, 0.06),
      ellipsoid(fur, [-0.2, 1.68, 0.42], [0.2, 0.08, 0.12]),
      ellipsoid(fur, [0.2, 1.68, 0.42], [0.2, 0.08, 0.12]),
      ...tines,
    ]);
  },

  /** Boss: a big bristly boar with tusks. */
  boar: () => {
    const fur = '#5b4636';
    return merge([
      leg('#3a2b20', -0.25, 0.3, 0.4, 0.2),
      leg('#3a2b20', 0.25, 0.3, 0.4, 0.2),
      leg('#3a2b20', -0.25, -0.3, 0.4, 0.2),
      leg('#3a2b20', 0.25, -0.3, 0.4, 0.2),
      ellipsoid(fur, [0, 0.8, -0.05], [1.0, 0.85, 1.2]),
      ellipsoid('#3a2b20', [0, 1.2, -0.05], [0.24, 0.24, 1.0]),
      ellipsoid(fur, [0, 0.82, 0.56], [0.66, 0.6, 0.56]),
      part(cylinder, '#c79a86', { at: [0, 0.72, 0.86], scale: [0.3, 0.2, 0.3], rotate: [Math.PI / 2, 0, 0] }),
      dot('#3a2010', [-0.06, 0.72, 0.97], 0.06),
      dot('#3a2010', [0.06, 0.72, 0.97], 0.06),
      part(cone, '#fff7e0', { at: [-0.18, 0.72, 0.86], scale: [0.07, 0.26, 0.07], rotate: [0.3, 0, 0.5] }),
      part(cone, '#fff7e0', { at: [0.18, 0.72, 0.86], scale: [0.07, 0.26, 0.07], rotate: [0.3, 0, -0.5] }),
      ...eyes([0, 0.98, 0.78], 0.16, 0.07),
      part(cone, fur, { at: [-0.22, 1.16, 0.5], scale: [0.16, 0.22, 0.1] }),
      part(cone, fur, { at: [0.22, 1.16, 0.5], scale: [0.16, 0.22, 0.1] }),
    ]);
  },

  /** Boss: a big round owl. */
  owl: () => {
    const fur = '#8a5a3c';
    return merge([
      ellipsoid(fur, [0, 0.9, 0], [1.0, 1.4, 0.9]),
      ellipsoid('#e8d2a8', [0, 0.78, 0.3], [0.62, 0.9, 0.36]),
      ellipsoid('#6e4428', [-0.52, 0.85, -0.02], [0.24, 0.9, 0.56], [0, 0, 0.15]),
      ellipsoid('#6e4428', [0.52, 0.85, -0.02], [0.24, 0.9, 0.56], [0, 0, -0.15]),
      ellipsoid('#f6ead0', [-0.2, 1.3, 0.36], [0.34, 0.34, 0.12]),
      ellipsoid('#f6ead0', [0.2, 1.3, 0.36], [0.34, 0.34, 0.12]),
      dot('#f2b10f', [-0.2, 1.3, 0.42], 0.18),
      dot('#f2b10f', [0.2, 1.3, 0.42], 0.18),
      dot('#111111', [-0.2, 1.3, 0.5], 0.1),
      dot('#111111', [0.2, 1.3, 0.5], 0.1),
      part(cone, '#e0901c', { at: [0, 1.14, 0.48], scale: [0.12, 0.18, 0.12], rotate: [Math.PI, 0, 0] }),
      part(cone, fur, { at: [-0.3, 1.66, 0.1], scale: [0.16, 0.32, 0.12], rotate: [0, 0, 0.3] }),
      part(cone, fur, { at: [0.3, 1.66, 0.1], scale: [0.16, 0.32, 0.12], rotate: [0, 0, -0.3] }),
      dot('#e0901c', [-0.18, 0.18, 0.3], 0.16),
      dot('#e0901c', [0.18, 0.18, 0.3], 0.16),
    ]);
  },

  /** A clay honey pot with a dripping lid. */
  pot: () =>
    merge([
      part(cylinder, '#d98a2b', { at: [0, 0.4, 0], scale: [0.8, 0.7, 0.8] }),
      ellipsoid('#e89a3a', [0, 0.42, 0], [0.9, 0.6, 0.9]),
      part(cylinder, '#b86a18', { at: [0, 0.82, 0], scale: [0.62, 0.1, 0.62] }),
      ellipsoid('#ffc23d', [0, 0.9, 0], [0.56, 0.16, 0.56]),
      ellipsoid('#ffc23d', [0.22, 0.7, 0.3], [0.12, 0.3, 0.1]),
      part(box, '#f6e6c8', { at: [0, 0.42, 0.44], scale: [0.4, 0.22, 0.02] }),
    ]),

  pine: () =>
    merge([
      part(cylinder, '#6b4426', { at: [0, 0.3, 0], scale: [0.25, 0.6, 0.25] }),
      part(cone, '#2f6b35', { at: [0, 1.0, 0], scale: [1.4, 1.2, 1.4] }),
      part(cone, '#3a7d3f', { at: [0, 1.6, 0], scale: [1.1, 1.0, 1.1] }),
      part(cone, '#469048', { at: [0, 2.15, 0], scale: [0.75, 0.8, 0.75] }),
    ]),

  oak: () =>
    merge([
      part(cylinder, '#6b4426', { at: [0, 0.6, 0], scale: [0.3, 1.2, 0.3] }),
      ellipsoid('#4e9a3e', [0, 1.6, 0], [1.6, 1.3, 1.6]),
      ellipsoid('#5aa845', [0.45, 1.9, 0.2], [0.9, 0.8, 0.9]),
      ellipsoid('#468c38', [-0.4, 1.75, -0.2], [0.9, 0.8, 0.9]),
    ]),

  mushroom: () =>
    merge([
      part(cylinder, '#f4ead6', { at: [0, 0.2, 0], scale: [0.2, 0.4, 0.2] }),
      ellipsoid('#d8342a', [0, 0.42, 0], [0.6, 0.32, 0.6]),
      dot('#ffffff', [0.12, 0.54, 0.12], 0.1),
      dot('#ffffff', [-0.15, 0.52, 0.04], 0.08),
      dot('#ffffff', [0.02, 0.56, -0.16], 0.08),
    ]),
};

const cache = new Map<string, THREE.BufferGeometry>();

/** The model for an enemy, boss, bear or prop key (built once, then shared). */
export function model(key: string): THREE.BufferGeometry {
  let geometry = cache.get(key);
  if (!geometry) {
    geometry = (BUILDERS[key] ?? BUILDERS['squirrel'])();
    cache.set(key, geometry);
  }
  return geometry;
}

/** Keys that have a model (critters fall back to the squirrel shape otherwise). */
export const MODEL_KEYS = Object.keys(BUILDERS);
