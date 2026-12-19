// The 3D board: draws a position, and plays a move as a little scene — pieces hop and slide,
// and a capture is a short fight whose style depends on who is attacking.
//
// It knows nothing about the rules. It is handed "before", the move, and "after", and works out
// what to show from which pieces (by id) moved, changed, vanished or appeared.

import * as THREE from 'three';
import type { Sfx } from '../audio';
import {
  B,
  Color,
  K,
  Move,
  N,
  Piece,
  Q,
  R,
  State,
  captureSquare,
  fileOf,
  movingPiece,
  rankOf,
} from '../engine/engine';
import { GOLD, PIECE_HEIGHT, ROSE, buildPiece, buildWall, disposeModels, mainKind } from './models';

export interface Highlights {
  /** Square of the selected piece, or -1. */
  selected: number;
  moves: number[];
  captures: number[];
  friends: number[];
  last: number[];
  danger: number[];
}

interface Figure {
  id: number;
  group: THREE.Group;
  color: Color;
  kinds: number;
  lastLife: boolean;
}

interface Tween {
  elapsed: number;
  duration: number;
  step: (t: number) => void;
  done: () => void;
}

const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
const easeOut = (t: number) => 1 - (1 - t) ** 3;
const easeIn = (t: number) => t * t;

const squareX = (s: number) => fileOf(s) - 3.5;
const squareZ = (s: number) => 3.5 - rankOf(s);

/** Where a piece stands: the middle of its square, or a corner of it when two share. */
function standing(s: number, index: number, count: number): THREE.Vector3 {
  const off = count > 1 ? (index === 0 ? -0.2 : 0.2) : 0;
  return new THREE.Vector3(squareX(s) + off, 0, squareZ(s) + off);
}

export class ChessView3D {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(38, 1, 0.1, 100);
  private readonly figures = new Map<number, Figure>();
  private readonly walls = new Map<number, THREE.Mesh>();
  private readonly marks = new THREE.Group();
  private readonly effects = new THREE.Group();
  private readonly tweens = new Set<Tween>();
  private readonly raycaster = new THREE.Raycaster();
  private readonly ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private readonly clock = new THREE.Clock();
  private frame = 0;
  private flipped = false;
  private shake = 0;
  private disposed = false;
  private down: { x: number; y: number } | null = null;
  /** Animations run faster than real time when moves are queuing up. */
  speed = 1;
  onSquare: (square: number) => void = () => {};
  /** Called at the moment something should be heard. */
  sfx: (name: Sfx) => void = () => {};

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.buildBoard();
    this.scene.add(this.marks, this.effects);
    this.placeCamera();

    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointerup', this.onPointerUp);
    this.loop();
  }

  // ── Scene ────────────────────────────────────────────────────────────────────────────────────

  private buildBoard(): void {
    this.scene.add(new THREE.HemisphereLight(0xfff4e0, 0x3a2b47, 0.95));
    const sun = new THREE.DirectionalLight(0xfff1d6, 1.9);
    sun.position.set(-4.5, 9, 5.5);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1536, 1536);
    sun.shadow.camera.left = -6;
    sun.shadow.camera.right = 6;
    sun.shadow.camera.top = 6;
    sun.shadow.camera.bottom = -6;
    sun.shadow.camera.far = 30;
    sun.shadow.bias = -0.0015;
    this.scene.add(sun);
    const rim = new THREE.DirectionalLight(0xb9a4ff, 0.5);
    rim.position.set(5, 4, -6);
    this.scene.add(rim);

    const light = new THREE.MeshStandardMaterial({ color: 0xf1e2c3, roughness: 0.75 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x7c5a8c, roughness: 0.75 });
    const tile = new THREE.BoxGeometry(1, 0.2, 1);
    for (let s = 0; s < 64; s++) {
      const mesh = new THREE.Mesh(tile, (fileOf(s) + rankOf(s)) % 2 === 0 ? dark : light);
      mesh.position.set(squareX(s), -0.1, squareZ(s));
      mesh.receiveShadow = true;
      this.scene.add(mesh);
    }
    const frame = new THREE.Mesh(
      new THREE.BoxGeometry(8.7, 0.34, 8.7),
      new THREE.MeshStandardMaterial({ color: 0x241a2e, roughness: 0.6 }),
    );
    frame.position.y = -0.2;
    frame.receiveShadow = true;
    this.scene.add(frame);
  }

  private placeCamera(): void {
    const side = this.flipped ? -1 : 1;
    this.camera.position.set(0, 9.4, 9.2 * side);
    this.camera.lookAt(0, 0, 0.85 * side);
  }

  setFlipped(flipped: boolean): void {
    if (this.flipped === flipped) return;
    this.flipped = flipped;
    this.placeCamera();
  }

  setSize(width: number, height: number): void {
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / Math.max(1, height);
    // Keep the whole board in view when the canvas is tall and narrow.
    this.camera.fov = this.camera.aspect < 1 ? 38 / this.camera.aspect ** 0.85 : 38;
    this.camera.updateProjectionMatrix();
  }

  // ── Showing a position ───────────────────────────────────────────────────────────────────────

  private makeFigure(piece: Piece, lives: boolean): Figure {
    const lastLife = lives && !!piece.spent && !(piece.k & K);
    const group = buildPiece(piece.c, piece.k, lastLife);
    this.scene.add(group);
    const figure: Figure = { id: piece.id, group, color: piece.c, kinds: piece.k, lastLife };
    this.figures.set(piece.id, figure);
    return figure;
  }

  private removeFigure(id: number): void {
    const figure = this.figures.get(id);
    if (!figure) return;
    this.scene.remove(figure.group);
    figure.group.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
    this.figures.delete(id);
  }

  /**
   * Make the board match `state` exactly. With `appear`, anything new (a piece that came back,
   * a changed piece, a wall) arrives with a flourish instead of popping in.
   */
  sync(state: State, appear = false): void {
    const seen = new Set<number>();
    for (let s = 0; s < 64; s++) {
      const cell = state.board[s];
      cell.forEach((piece, index) => {
        seen.add(piece.id);
        const lastLife = state.rules.lives && !!piece.spent && !(piece.k & K);
        let figure = this.figures.get(piece.id);
        let fresh = false;
        if (figure && (figure.kinds !== piece.k || figure.lastLife !== lastLife || figure.color !== piece.c)) {
          this.removeFigure(piece.id);
          figure = undefined;
        }
        if (!figure) {
          figure = this.makeFigure(piece, state.rules.lives);
          fresh = true;
        }
        const at = standing(s, index, cell.length);
        figure.group.position.copy(at);
        figure.group.rotation.set(0, piece.c === 'w' ? Math.PI : 0, 0);
        const scale = cell.length > 1 ? 0.84 : 1.2;
        if (fresh && appear) {
          figure.group.scale.setScalar(0.01);
          void this.tween(0.45, (t) => figure!.group.scale.setScalar(scale * (0.01 + easeOut(t) * 0.99)));
          this.sparkle(at, lastLife ? ROSE : GOLD);
        } else {
          figure.group.scale.setScalar(scale);
        }
        figure.group.visible = true;
      });
    }
    for (const id of [...this.figures.keys()]) if (!seen.has(id)) this.removeFigure(id);

    for (let s = 0; s < 64; s++) {
      const has = this.walls.has(s);
      if (state.blocked[s] && !has) {
        const wall = buildWall();
        wall.position.set(squareX(s), appear ? -0.5 : 0.35, squareZ(s));
        this.scene.add(wall);
        this.walls.set(s, wall);
        if (appear) void this.tween(0.5, (t) => (wall.position.y = -0.5 + easeOut(t) * 0.85));
      } else if (!state.blocked[s] && has) {
        const wall = this.walls.get(s)!;
        this.walls.delete(s);
        const gone = () => {
          this.scene.remove(wall);
          wall.geometry.dispose();
        };
        if (appear) void this.tween(0.4, (t) => (wall.position.y = 0.35 - easeIn(t) * 0.9)).then(gone);
        else gone();
      }
    }
  }

  setHighlights(h: Highlights | null): void {
    for (const child of [...this.marks.children]) {
      this.marks.remove(child);
      if (child instanceof THREE.Mesh) {
        child.geometry.dispose();
        (child.material as THREE.Material).dispose();
      }
    }
    if (!h) return;
    const flat = (geo: THREE.BufferGeometry, color: number, opacity: number, s: number, y: number) => {
      const mesh = new THREE.Mesh(
        geo,
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false }),
      );
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(squareX(s), y, squareZ(s));
      this.marks.add(mesh);
    };
    for (const s of h.last) flat(new THREE.PlaneGeometry(0.98, 0.98), 0xf2d04a, 0.42, s, 0.012);
    for (const s of h.danger) flat(new THREE.PlaneGeometry(0.98, 0.98), 0xe2574c, 0.7, s, 0.014);
    if (h.selected >= 0) flat(new THREE.RingGeometry(0.36, 0.47, 32), GOLD, 0.95, h.selected, 0.02);
    for (const s of h.moves) flat(new THREE.CircleGeometry(0.15, 24), 0x241a2e, 0.5, s, 0.02);
    for (const s of h.captures) flat(new THREE.RingGeometry(0.36, 0.46, 32), ROSE, 0.95, s, 0.022);
    for (const s of h.friends) flat(new THREE.RingGeometry(0.36, 0.46, 12), 0x2f8f5b, 0.95, s, 0.022);
  }

  // ── Animation plumbing ───────────────────────────────────────────────────────────────────────

  private tween(seconds: number, step: (t: number) => void): Promise<void> {
    return new Promise((resolve) => {
      if (this.disposed) {
        step(1);
        resolve();
        return;
      }
      step(0);
      this.tweens.add({ elapsed: 0, duration: Math.max(0.001, seconds), step, done: resolve });
    });
  }

  private wait(seconds: number): Promise<void> {
    return this.tween(seconds, () => {});
  }

  /** Move a figure along a straight line on the ground, with an arc of the given height. */
  private travel(group: THREE.Group, to: THREE.Vector3, seconds: number, arc = 0.12): Promise<void> {
    const from = group.position.clone();
    return this.tween(seconds, (t) => {
      const e = ease(t);
      group.position.lerpVectors(from, to, e);
      group.position.y = from.y + (to.y - from.y) * e + Math.sin(Math.PI * t) * arc;
    });
  }

  /** A burst of little cubes. */
  private sparkle(at: THREE.Vector3, color: number, count = 10, power = 1): void {
    const geo = new THREE.BoxGeometry(0.07, 0.07, 0.07);
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true });
    const bits: Array<{ mesh: THREE.Mesh; v: THREE.Vector3 }> = [];
    for (let i = 0; i < count; i++) {
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.copy(at).setY(at.y + 0.4);
      const a = Math.random() * Math.PI * 2;
      const v = new THREE.Vector3(Math.cos(a), 1.2 + Math.random() * 1.6, Math.sin(a)).multiplyScalar(
        (0.8 + Math.random()) * power,
      );
      this.effects.add(mesh);
      bits.push({ mesh, v });
    }
    let last = 0;
    void this.tween(0.8, (t) => {
      const dt = (t - last) * 0.8;
      last = t;
      for (const b of bits) {
        b.v.y -= 6 * dt;
        b.mesh.position.addScaledVector(b.v, dt);
        b.mesh.rotation.x += dt * 9;
        b.mesh.rotation.y += dt * 7;
      }
      mat.opacity = 1 - t * t;
    }).then(() => {
      for (const b of bits) this.effects.remove(b.mesh);
      geo.dispose();
      mat.dispose();
    });
  }

  /** A ring that spreads across the board from a point. */
  private shockwave(at: THREE.Vector3, color: number, size: number, seconds: number): void {
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(new THREE.RingGeometry(0.7, 1, 40), mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.copy(at).setY(0.04);
    this.effects.add(mesh);
    void this.tween(seconds, (t) => {
      mesh.scale.setScalar(0.1 + easeOut(t) * size);
      mat.opacity = 1 - t;
    }).then(() => {
      this.effects.remove(mesh);
      mesh.geometry.dispose();
      mat.dispose();
    });
  }

  private glow(color: number, size: number): THREE.Mesh {
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(size, 14, 10),
      new THREE.MeshBasicMaterial({ color, transparent: true }),
    );
    this.effects.add(mesh);
    return mesh;
  }

  private drop(mesh: THREE.Mesh): void {
    this.effects.remove(mesh);
    mesh.geometry.dispose();
    (mesh.material as THREE.Material).dispose();
  }

  // ── Ways to go ───────────────────────────────────────────────────────────────────────────────

  /** Knocked over backwards, then sinks into the board. */
  private async topple(victim: Figure, awayFrom: THREE.Vector3): Promise<void> {
    const g = victim.group;
    const dir = g.position.clone().sub(awayFrom).setY(0).normalize();
    const axis = new THREE.Vector3(dir.z, 0, -dir.x);
    const start = g.position.clone();
    const q0 = g.quaternion.clone();
    await this.tween(0.32, (t) => {
      g.quaternion.copy(q0).premultiply(new THREE.Quaternion().setFromAxisAngle(axis, easeIn(t) * 1.5));
      g.position.copy(start).addScaledVector(dir, easeOut(t) * 0.35);
    });
    await this.tween(0.3, (t) => {
      g.position.y = start.y - easeIn(t) * 0.8;
    });
  }

  /** Flattened from above. */
  private async squash(victim: Figure): Promise<void> {
    const g = victim.group;
    const s = g.scale.x;
    await this.tween(0.14, (t) => g.scale.set(s * (1 + t * 0.7), s * (1 - t * 0.94), s * (1 + t * 0.7)));
    this.sparkle(g.position, victim.color === 'w' ? 0xf3e7cf : 0x6b5480, 8, 0.7);
    await this.tween(0.25, (t) => g.scale.set(s * 1.7 * (1 - t), s * 0.06, s * 1.7 * (1 - t)));
  }

  /** Spins away to nothing. */
  private async dissolve(victim: Figure): Promise<void> {
    const g = victim.group;
    const s = g.scale.x;
    const y = g.position.y;
    this.sparkle(g.position, 0xb9a4ff, 12, 0.8);
    await this.tween(0.5, (t) => {
      g.rotation.y += 0.5;
      g.scale.setScalar(s * (1 - easeIn(t)));
      g.position.y = y + t * 0.6;
    });
  }

  /** Sent flying off the board. */
  private async launch(victim: Figure, awayFrom: THREE.Vector3, power = 1): Promise<void> {
    const g = victim.group;
    const dir = g.position.clone().sub(awayFrom).setY(0);
    if (dir.lengthSq() < 0.001) dir.set(Math.random() - 0.5, 0, Math.random() - 0.5);
    dir.normalize();
    const start = g.position.clone();
    const spin = new THREE.Vector3(Math.random() * 8 - 4, Math.random() * 8 - 4, Math.random() * 8 - 4);
    await this.tween(0.75, (t) => {
      g.position.copy(start).addScaledVector(dir, t * 6 * power);
      g.position.y = start.y + Math.sin(Math.PI * Math.min(1, t * 1.05)) * 2.4 * power - t * t * 1.5;
      g.rotation.x += spin.x * 0.02;
      g.rotation.y += spin.y * 0.02;
      g.rotation.z += spin.z * 0.02;
      g.scale.multiplyScalar(1 - t * 0.02);
    });
  }

  /** Breaks apart on the spot. */
  private async shatter(victim: Figure): Promise<void> {
    const g = victim.group;
    this.sparkle(g.position, victim.color === 'w' ? 0xf3e7cf : 0x6b5480, 22, 1.3);
    this.sparkle(g.position, GOLD, 8, 1);
    const s = g.scale.x;
    await this.tween(0.16, (t) => g.scale.setScalar(s * (1 + t * 0.25)));
    g.visible = false;
    await this.wait(0.3);
  }

  // ── Ways to attack ───────────────────────────────────────────────────────────────────────────

  /**
   * The fight. The attacker does its move on the victims standing at `target`; when this
   * resolves the victims are gone from view and the attacker is on (or heading for) the square.
   */
  private async fight(attacker: Figure, victims: Figure[], target: THREE.Vector3): Promise<void> {
    const g = attacker.group;
    const home = g.position.clone();
    const toward = target.clone().sub(home).setY(0);
    const distance = toward.length();
    toward.normalize();
    const near = target.clone().addScaledVector(toward, -0.62);
    const all = (fn: (v: Figure) => Promise<void>) => Promise.all(victims.map(fn));

    switch (mainKind(attacker.kinds)) {
      case N: {
        // A great leap, landing on top of them.
        const from = home.clone();
        this.sfx('hop');
        await this.tween(0.55, (t) => {
          g.position.lerpVectors(from, target, ease(t));
          g.position.y = Math.sin(Math.PI * t) * (1.6 + distance * 0.12);
          g.rotation.x = -Math.sin(Math.PI * t) * 0.5;
        });
        g.rotation.x = 0;
        this.shake = 0.12;
        this.sfx('stomp');
        this.shockwave(target, 0xffffff, 1.4, 0.4);
        await all((v) => this.squash(v));
        break;
      }
      case B: {
        // Stays where it is and sends a bolt down the line.
        await this.tween(0.25, (t) => (g.position.y = Math.sin(Math.PI * t) * 0.18));
        const bolt = this.glow(0xb9a4ff, 0.14);
        this.sfx('bolt');
        const start = home.clone().setY(PIECE_HEIGHT[B]);
        const end = target.clone().setY(0.5);
        await this.tween(Math.min(0.5, 0.12 + distance * 0.05), (t) => {
          bolt.position.lerpVectors(start, end, t);
          bolt.scale.setScalar(1 + Math.sin(t * 20) * 0.25);
        });
        this.drop(bolt);
        this.shockwave(target, 0xb9a4ff, 1.2, 0.4);
        this.sfx('fizz');
        await all((v) => this.dissolve(v));
        await this.travel(g, target, Math.min(0.6, 0.25 + distance * 0.06), 0.1);
        break;
      }
      case R: {
        // Rolls back a little, then charges straight through.
        await this.tween(0.22, (t) => g.position.copy(home).addScaledVector(toward, -easeOut(t) * 0.25));
        const from = g.position.clone();
        const hit = this.tween(Math.min(0.42, 0.16 + distance * 0.05), (t) => {
          g.position.lerpVectors(from, target, easeIn(t));
        });
        await hit;
        this.shake = 0.16;
        this.sfx('ram');
        this.sparkle(target, 0xffffff, 10, 1);
        await all((v) => this.launch(v, home));
        break;
      }
      case Q: {
        // Glides up and spins, and they come apart.
        await this.travel(g, near, Math.min(0.5, 0.22 + distance * 0.05), 0.05);
        const yaw = g.rotation.y;
        this.sfx('whoosh');
        const spin = this.tween(0.5, (t) => {
          g.rotation.y = yaw + easeOut(t) * Math.PI * 4;
          g.position.y = Math.sin(Math.PI * t) * 0.25;
        });
        await this.wait(0.22);
        this.shockwave(near, GOLD, 2.0, 0.5);
        this.sfx('shatter');
        await Promise.all([spin, all((v) => this.shatter(v))]);
        g.rotation.y = yaw;
        await this.travel(g, target, 0.22, 0.05);
        break;
      }
      case K: {
        // Walks up and brings the sceptre down.
        await this.travel(g, near, Math.min(0.6, 0.28 + distance * 0.06), 0.08);
        const sceptre = new THREE.Mesh(
          new THREE.CylinderGeometry(0.035, 0.035, 0.9, 8),
          new THREE.MeshStandardMaterial({ color: GOLD, emissive: 0x3a2500 }),
        );
        const pivot = new THREE.Group();
        sceptre.position.y = 0.45;
        pivot.add(sceptre);
        pivot.position.copy(near).setY(0.75);
        const axis = new THREE.Vector3(toward.z, 0, -toward.x);
        this.effects.add(pivot);
        await this.tween(0.2, (t) => pivot.quaternion.setFromAxisAngle(axis, -easeOut(t) * 0.7));
        await this.tween(0.13, (t) => pivot.quaternion.setFromAxisAngle(axis, -0.7 + easeIn(t) * 2.3));
        this.shake = 0.2;
        this.sfx('smash');
        this.shockwave(target, GOLD, 1.5, 0.4);
        await all((v) => this.squash(v));
        this.effects.remove(pivot);
        sceptre.geometry.dispose();
        (sceptre.material as THREE.Material).dispose();
        await this.travel(g, target, 0.22, 0.06);
        break;
      }
      default: {
        // A pawn: a hop up close and a sharp jab.
        await this.travel(g, near, Math.min(0.4, 0.2 + distance * 0.08), 0.15);
        await this.tween(0.09, (t) => g.position.copy(near).addScaledVector(toward, easeOut(t) * 0.3));
        this.sparkle(target, 0xffffff, 6, 0.6);
        this.sfx('jab');
        await Promise.all([
          all((v) => this.topple(v, near)),
          this.tween(0.12, (t) => g.position.copy(near).addScaledVector(toward, 0.3 * (1 - t))),
        ]);
        await this.travel(g, target, 0.2, 0.08);
      }
    }
  }

  // ── A whole move ─────────────────────────────────────────────────────────────────────────────

  /** Play `move` (which takes `before` to `after`) and leave the board showing `after`. */
  async animate(before: State, move: Move, after: State): Promise<void> {
    if (this.disposed) return;
    this.setHighlights(null);
    const afterIds = new Map<number, { piece: Piece; sq: number; index: number; count: number }>();
    after.board.forEach((cell, s) =>
      cell.forEach((piece, index) => afterIds.set(piece.id, { piece, sq: s, index, count: cell.length })),
    );

    if (move.drop) {
      // Placed from hand: it falls out of the sky.
      const entry = [...afterIds.values()].find((e) => !this.figures.has(e.piece.id) && e.sq === move.to);
      if (entry) {
        const figure = this.makeFigure(entry.piece, after.rules.lives);
        const land = standing(entry.sq, entry.index, entry.count);
        figure.group.position.copy(land).setY(6);
        this.sfx('fall');
        await this.tween(0.4, (t) => (figure.group.position.y = 6 * (1 - easeIn(t))));
        this.shockwave(land, 0xffffff, 1.1, 0.35);
        await this.tween(0.16, (t) => (figure.group.position.y = Math.sin(Math.PI * t) * 0.12));
      }
      this.sync(after, true);
      return;
    }

    const piece = movingPiece(before, move);
    const mover = piece ? this.figures.get(piece.id) : undefined;
    if (!piece || !mover) {
      this.sync(after, true);
      return;
    }
    const captured = captureSquare(before, move);
    const target = standing(move.to, 0, 1);
    // Everything that is not on the board afterwards, or came back from the dead, leaves now.
    const dying = (p: Piece) => {
      const later = afterIds.get(p.id);
      return !later || (!p.spent && !!later.piece.spent);
    };

    if (captured >= 0) {
      const victims = before.board[captured]
        .map((p) => this.figures.get(p.id))
        .filter((f): f is Figure => !!f);
      await this.fight(mover, victims, standing(captured, 0, 1));
      for (const v of victims) this.removeFigure(v.id);

      if (captured !== move.to) {
        await this.travel(mover.group, target, 0.2, 0.08); // en passant: step onto the square
      }
    } else {
      const later = afterIds.get(piece.id);
      const land = later ? standing(later.sq, later.index, later.count) : target;
      const distance = land.distanceTo(mover.group.position);
      const knight = !!(piece.k & N) && Math.abs(fileOf(move.to) - fileOf(move.from)) !== 0 &&
        Math.abs(rankOf(move.to) - rankOf(move.from)) !== 0 &&
        Math.abs(fileOf(move.to) - fileOf(move.from)) !== Math.abs(rankOf(move.to) - rankOf(move.from));
      const moving = [this.travel(mover.group, land, Math.min(0.7, 0.24 + distance * 0.07), knight ? 0.9 : 0.14)];
      // Castling: the rook goes at the same time.
      for (const cell of before.board) {
        for (const p of cell) {
          const then = afterIds.get(p.id);
          const f = this.figures.get(p.id);
          if (!then || !f || p.id === piece.id) continue;
          const where = standing(then.sq, then.index, then.count);
          if (where.distanceTo(f.group.position) > 0.6) moving.push(this.travel(f.group, where, 0.45, 0.5));
        }
      }
      if (knight) this.sfx('hop');
      await Promise.all(moving);
      this.sfx('move');
      // Merged into the piece that was there: that one is drawn in, with a flash.
      const absorbed = before.board[move.to].filter((p) => !afterIds.has(p.id));
      for (const p of absorbed) {
        const f = this.figures.get(p.id);
        if (f) this.removeFigure(f.id);
      }
      if (absorbed.length > 0) {
        this.shockwave(land, GOLD, 1.3, 0.4);
        this.sfx('merge');
      }
    }

    // Promotion, upgrade or merge: a spin before the new shape appears.
    const later = afterIds.get(piece.id);
    const merged = captured < 0 && before.board[move.to].some((p) => !afterIds.has(p.id));
    if (later && later.piece.k !== mover.kinds && this.figures.has(piece.id)) {
      const g = mover.group;
      if (!merged) this.sfx('promote');
      const yaw = g.rotation.y;
      await this.tween(0.35, (t) => {
        g.rotation.y = yaw + easeIn(t) * Math.PI * 4;
        g.scale.setScalar(g.scale.x * (1 - t * 0.12));
      });
    }
    // Wololo: the bishop calls out, and the pawns beside it turn their coats.
    const turned: Figure[] = [];
    for (const cell of before.board) {
      for (const p of cell) {
        const then = afterIds.get(p.id);
        const f = this.figures.get(p.id);
        if (then && f && then.piece.c !== p.c) turned.push(f);
      }
    }
    if (turned.length > 0 && this.figures.has(piece.id)) {
      const g = mover.group;
      const tint = piece.c === 'w' ? 0xf3e7cf : 0x8a6fa8;
      this.sfx('wololo');
      this.shockwave(g.position, tint, 2.2, 0.7);
      await Promise.all([
        this.tween(0.6, (t) => (g.position.y = Math.abs(Math.sin(t * Math.PI * 3)) * 0.16)),
        ...turned.map((f) => {
          const yaw = f.group.rotation.y;
          const y = f.group.position.y;
          return this.tween(0.6, (t) => {
            f.group.rotation.y = yaw + ease(t) * Math.PI * 3;
            f.group.position.y = y + Math.sin(Math.PI * t) * 0.35;
          });
        }),
      ]);
    }

    // Anything that died with a life to spare is about to reappear at home.
    const back = before.board.some((cell) => cell.some((p) => !p.spent && !!afterIds.get(p.id)?.piece.spent));
    if (back) this.sfx('respawn');
    if (before.blocked.some((b, s) => b !== after.blocked[s])) this.sfx('walls');
    this.sync(after, true);
    await this.wait(0.12);
  }

  // ── Input and the frame loop ─────────────────────────────────────────────────────────────────

  private readonly onPointerDown = (e: PointerEvent) => {
    this.down = { x: e.clientX, y: e.clientY };
  };

  private readonly onPointerUp = (e: PointerEvent) => {
    const down = this.down;
    this.down = null;
    if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 10) return;
    const rect = this.canvas.getBoundingClientRect();
    const point = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(point, this.camera);
    const hit = new THREE.Vector3();
    // A piece stands taller than its square, so a tap on its body lands on the board behind it.
    // People tap the piece (a thumb on a phone has no finer aim): take the piece first.
    const groups = [...this.figures.values()].map((figure) => figure.group);
    let tapped: THREE.Object3D | null = this.raycaster.intersectObjects(groups, true)[0]?.object ?? null;
    while (tapped && !groups.includes(tapped as THREE.Group)) tapped = tapped.parent;
    if (tapped) hit.copy(tapped.position);
    else if (!this.raycaster.ray.intersectPlane(this.ground, hit)) return;
    const file = Math.floor(hit.x + 4);
    const rank = Math.floor(4 - hit.z);
    if (file < 0 || file > 7 || rank < 0 || rank > 7) return;
    this.onSquare(rank * 8 + file);
  };

  private readonly loop = () => {
    if (this.disposed) return;
    this.frame = requestAnimationFrame(this.loop);
    const dt = Math.min(0.05, this.clock.getDelta()) * this.speed;
    for (const tween of [...this.tweens]) {
      tween.elapsed += dt;
      const t = Math.min(1, tween.elapsed / tween.duration);
      tween.step(t);
      if (t >= 1) {
        this.tweens.delete(tween);
        tween.done();
      }
    }
    const time = this.clock.elapsedTime;
    for (const figure of this.figures.values()) {
      const orbit = figure.group.getObjectByName('orbit');
      if (orbit) orbit.rotation.y = time * 1.4;
    }
    for (const mark of this.marks.children) {
      if ((mark as THREE.Mesh).geometry instanceof THREE.RingGeometry) mark.rotation.z = time * 0.8;
    }
    // A knock to the camera on heavy hits.
    this.placeCamera();
    if (this.shake > 0.001) {
      this.camera.position.x += (Math.random() - 0.5) * this.shake;
      this.camera.position.y += (Math.random() - 0.5) * this.shake;
      this.shake *= 0.86;
    }
    this.renderer.render(this.scene, this.camera);
  };

  /** Finish every running animation at once (used when the view is thrown away). */
  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frame);
    for (const tween of this.tweens) {
      tween.step(1);
      tween.done();
    }
    this.tweens.clear();
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('pointerup', this.onPointerUp);
    this.setHighlights(null);
    this.scene.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
    disposeModels();
    this.renderer.dispose();
  }
}
