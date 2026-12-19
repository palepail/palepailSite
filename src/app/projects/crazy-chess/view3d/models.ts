// The chess pieces as small turned-wood figures, built from primitives (no model files).
// One unit is one square of the board; pieces stand on y = 0 and face +z.

import * as THREE from 'three';
import { B, Color, K, N, P, Q, R } from '../engine/engine';

export const IVORY = 0xf3e7cf;
export const PLUM = 0x3a2b47;
export const GOLD = 0xf2b93b;
export const ROSE = 0xe0457b;

const materials = new Map<string, THREE.MeshStandardMaterial>();

function material(color: number, opts: { emissive?: number; rough?: number } = {}) {
  const key = `${color}:${opts.emissive ?? 0}:${opts.rough ?? 0.55}`;
  let m = materials.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({
      color,
      roughness: opts.rough ?? 0.55,
      metalness: 0.05,
      emissive: opts.emissive ?? 0x000000,
      flatShading: false,
    });
    materials.set(key, m);
  }
  return m;
}

export const bodyMaterial = (c: Color) => material(c === 'w' ? IVORY : PLUM);
const trimMaterial = (c: Color) => material(c === 'w' ? 0xc9a36a : 0x8a6fa8);
const eyeMaterial = (c: Color) => material(c === 'w' ? 0x2b2233 : 0xf6ecd6, { rough: 0.3 });
export const goldMaterial = () => material(GOLD, { emissive: 0x3a2500, rough: 0.35 });
export const roseMaterial = () => material(ROSE, { emissive: 0x400818, rough: 0.4 });

/** A body turned on a lathe from (radius, height) points. */
function turned(points: Array<[number, number]>, mat: THREE.Material, segments = 20): THREE.Mesh {
  const geometry = new THREE.LatheGeometry(
    points.map(([r, y]) => new THREE.Vector2(r, y)),
    segments,
  );
  const mesh = new THREE.Mesh(geometry, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function part(geometry: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh {
  const mesh = new THREE.Mesh(geometry, mat);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  return mesh;
}

/** Two little eyes on the front, which is most of what makes a turned post look alive. */
function eyes(c: Color, y: number, z: number, spread = 0.07, size = 0.028): THREE.Group {
  const g = new THREE.Group();
  const geo = new THREE.SphereGeometry(size, 8, 6);
  g.add(part(geo, eyeMaterial(c), -spread, y, z), part(geo, eyeMaterial(c), spread, y, z));
  return g;
}

const BASE: Array<[number, number]> = [
  [0, 0],
  [0.3, 0],
  [0.32, 0.05],
  [0.26, 0.1],
];

function pawn(c: Color): THREE.Group {
  const g = new THREE.Group();
  g.add(
    turned(
      [...BASE, [0.15, 0.2], [0.11, 0.42], [0.17, 0.46], [0.1, 0.5], [0, 0.5]],
      bodyMaterial(c),
    ),
  );
  g.add(part(new THREE.SphereGeometry(0.15, 16, 12), bodyMaterial(c), 0, 0.62, 0));
  g.add(eyes(c, 0.64, 0.13));
  return g;
}

function rook(c: Color): THREE.Group {
  const g = new THREE.Group();
  g.add(
    turned(
      [...BASE, [0.2, 0.18], [0.18, 0.62], [0.26, 0.68], [0.26, 0.8], [0.19, 0.8], [0.19, 0.72], [0, 0.72]],
      bodyMaterial(c),
      16,
    ),
  );
  // Battlements.
  const block = new THREE.BoxGeometry(0.1, 0.12, 0.09);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const m = part(block, bodyMaterial(c), Math.sin(a) * 0.215, 0.86, Math.cos(a) * 0.215);
    m.rotation.y = a;
    g.add(m);
  }
  g.add(eyes(c, 0.5, 0.185, 0.075));
  return g;
}

function knight(c: Color): THREE.Group {
  const g = new THREE.Group();
  g.add(turned([...BASE, [0.19, 0.18], [0.17, 0.3], [0, 0.3]], bodyMaterial(c)));
  // A horse's neck and head, leaning forward.
  const neck = part(new THREE.BoxGeometry(0.2, 0.46, 0.26), bodyMaterial(c), 0, 0.5, -0.02);
  neck.rotation.x = 0.28;
  const head = part(new THREE.BoxGeometry(0.2, 0.22, 0.46), bodyMaterial(c), 0, 0.78, 0.14);
  head.rotation.x = 0.4;
  const snout = part(new THREE.BoxGeometry(0.16, 0.16, 0.14), trimMaterial(c), 0, 0.68, 0.36);
  snout.rotation.x = 0.4;
  g.add(snout);
  const mane = part(new THREE.BoxGeometry(0.06, 0.5, 0.08), trimMaterial(c), 0, 0.58, -0.17);
  mane.rotation.x = 0.28;
  const earGeo = new THREE.ConeGeometry(0.04, 0.12, 6);
  g.add(neck, head, mane);
  g.add(part(earGeo, bodyMaterial(c), -0.06, 0.92, -0.02), part(earGeo, bodyMaterial(c), 0.06, 0.92, -0.02));
  g.add(eyes(c, 0.8, 0.08, 0.1, 0.03));
  return g;
}

function bishop(c: Color): THREE.Group {
  const g = new THREE.Group();
  g.add(
    turned(
      [...BASE, [0.14, 0.2], [0.1, 0.5], [0.17, 0.55], [0.1, 0.6], [0.17, 0.72], [0.14, 0.86], [0.04, 0.98], [0, 0.98]],
      bodyMaterial(c),
    ),
  );
  g.add(part(new THREE.SphereGeometry(0.05, 10, 8), trimMaterial(c), 0, 1.02, 0));
  // The mitre's slit.
  const slit = part(new THREE.BoxGeometry(0.34, 0.035, 0.05), trimMaterial(c), 0, 0.84, 0.1);
  slit.rotation.z = 0.7;
  g.add(slit);
  g.add(eyes(c, 0.72, 0.15, 0.06));
  return g;
}

function queen(c: Color): THREE.Group {
  const g = new THREE.Group();
  g.add(
    turned(
      [...BASE, [0.16, 0.22], [0.11, 0.6], [0.19, 0.66], [0.12, 0.72], [0.2, 0.96], [0.14, 0.98], [0, 0.94]],
      bodyMaterial(c),
    ),
  );
  const point = new THREE.ConeGeometry(0.04, 0.14, 6);
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2;
    g.add(part(point, goldMaterial(), Math.sin(a) * 0.17, 1.04, Math.cos(a) * 0.17));
  }
  g.add(part(new THREE.SphereGeometry(0.06, 10, 8), goldMaterial(), 0, 1.03, 0));
  g.add(eyes(c, 0.82, 0.17, 0.065));
  return g;
}

function king(c: Color): THREE.Group {
  const g = new THREE.Group();
  g.add(
    turned(
      [...BASE, [0.18, 0.22], [0.13, 0.62], [0.21, 0.68], [0.14, 0.74], [0.22, 1.0], [0.16, 1.04], [0, 1.04]],
      bodyMaterial(c),
    ),
  );
  g.add(part(new THREE.BoxGeometry(0.06, 0.24, 0.06), goldMaterial(), 0, 1.18, 0));
  g.add(part(new THREE.BoxGeometry(0.18, 0.06, 0.06), goldMaterial(), 0, 1.2, 0));
  g.add(eyes(c, 0.86, 0.185, 0.07, 0.03));
  return g;
}

const BUILDERS: Record<number, (c: Color) => THREE.Group> = {
  [P]: pawn,
  [N]: knight,
  [B]: bishop,
  [R]: rook,
  [Q]: queen,
  [K]: king,
};

/** The strongest kind in a piece: what it is drawn as, and how it fights. */
export function mainKind(kinds: number): number {
  for (const kind of [K, Q, R, B, N, P]) if (kinds & kind) return kind;
  return P;
}

export const PIECE_HEIGHT: Record<number, number> = {
  [P]: 0.78,
  [N]: 1.0,
  [B]: 1.08,
  [R]: 0.94,
  [Q]: 1.14,
  [K]: 1.32,
};

/**
 * A figure for a piece. A merged piece is drawn as its strongest kind, standing on a gold ring,
 * with small copies of its other kinds circling its head (the `orbit` group, which the view
 * spins). A piece on its last life wears a rose band.
 */
export function buildPiece(c: Color, kinds: number, lastLife: boolean): THREE.Group {
  const main = mainKind(kinds);
  const root = new THREE.Group();
  const figure = BUILDERS[main](c);
  figure.name = 'figure';
  root.add(figure);

  const others = [Q, R, B, N, P].filter((kind) => kind !== main && kinds & kind);
  if (others.length > 0) {
    const ring = part(new THREE.TorusGeometry(0.33, 0.035, 8, 24), goldMaterial(), 0, 0.03, 0);
    ring.rotation.x = Math.PI / 2;
    root.add(ring);
    const orbit = new THREE.Group();
    orbit.name = 'orbit';
    orbit.position.y = PIECE_HEIGHT[main] + 0.12;
    others.forEach((kind, i) => {
      const mini = BUILDERS[kind](c);
      mini.scale.setScalar(0.3);
      const a = (i / others.length) * Math.PI * 2;
      mini.position.set(Math.sin(a) * 0.3, 0, Math.cos(a) * 0.3);
      orbit.add(mini);
    });
    root.add(orbit);
  }
  if (lastLife) {
    const band = part(new THREE.TorusGeometry(0.29, 0.04, 8, 24), roseMaterial(), 0, 0.12, 0);
    band.rotation.x = Math.PI / 2;
    root.add(band);
  }
  root.rotation.y = c === 'w' ? Math.PI : 0; // each side faces the other
  root.userData = { color: c, kinds, lastLife, main };
  return root;
}

/** A wall block for a blocked square. */
export function buildWall(): THREE.Mesh {
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(0.9, 0.7, 0.9),
    material(0x2f2438, { rough: 0.9 }),
  );
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  const cap = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.08, 0.96), material(0x554266, { rough: 0.8 }));
  cap.position.y = 0.37;
  mesh.add(cap);
  return mesh;
}

export function disposeModels(): void {
  for (const m of materials.values()) m.dispose();
  materials.clear();
}
