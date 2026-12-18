import * as THREE from 'three';
import { H, MAX_VISIBLE_BEARS, SQUAD_Y, W } from './content';
import { BearBrigade, GameEvent } from './engine';
import { gateIsGood, gateLabel } from './level';
import { GameRenderer } from './renderer';
import { drawStash } from './render';
import { model } from './models';

/** World units per game px: the 360 px wide path is 18 units across. */
const S = 1 / 20;
const toX = (x: number) => (x - W / 2) * S;
/** The squad stands at z = 0; everything coming at it is further away (negative z). */
const toZ = (y: number) => (y - SQUAD_Y) * S;

const MAX_BULLETS = 2400;
const MAX_SHADOWS = 900;
const FOG = '#86b08a';

interface Puff {
  sprite: THREE.Sprite;
  age: number;
  life: number;
  size: number;
}

interface FloatText {
  x: number;
  z: number;
  age: number;
  text: string;
  color: string;
}

/**
 * Draws Bear Brigade in 3D: a tilted camera behind the squad looking down a forest path. Bears,
 * critters, bosses, honey pots and trees are low-poly models (models.ts), one instanced mesh per
 * kind so a whole horde of squirrels is a single draw call. Text (HUD, gate numbers, counts)
 * goes on a 2D canvas laid over the top, placed by projecting from 3D.
 */
export class BearRenderer3D implements GameRenderer {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  // High behind the squad looking down the path: the squad's row sits ~80% down the screen with
  // the path nearly filling the width there, narrowing to about half by where critters appear.
  private readonly camera = new THREE.PerspectiveCamera(93, W / H, 0.1, 160);
  private readonly cameraHome = new THREE.Vector3(0, 21, 0.5);
  private readonly cameraTarget = new THREE.Vector3(0, 0, -14);

  private readonly glowTexture: THREE.Texture;
  private readonly groundTextures: THREE.Texture[] = [];
  private readonly trees: { key: string; x: number; z: number; size: number; yaw: number }[] = [];

  /** One instanced mesh per model kind, and how many of each are in use this frame. */
  private readonly herds = new Map<string, THREE.InstancedMesh>();
  private readonly used = new Map<string, number>();
  private readonly modelMaterial = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  private readonly dummy = new THREE.Object3D();
  private readonly white = new THREE.Color(1, 1, 1);
  private readonly hurt = new THREE.Color(1, 0.45, 0.45);
  private time = 0;
  private readonly gateMeshes = new Map<number, { group: THREE.Group; left: THREE.Mesh; right: THREE.Mesh }>();
  private readonly bullets: THREE.InstancedMesh;
  private readonly shadows: THREE.InstancedMesh;
  private readonly matrix = new THREE.Matrix4();
  private readonly gateBox = new THREE.BoxGeometry(8.6, 3.4, 0.2);

  private puffs: Puff[] = [];
  private texts: FloatText[] = [];
  private shake = 0;
  /** Seconds left of the honey stash bar's red flash after a raid. */
  private stashFlash = 0;
  /** CSS px per game px of the overlay (the play area is drawn at W × H game px). */
  private scale = 1;
  private readonly projected = new THREE.Vector3();

  constructor(
    canvas: HTMLCanvasElement,
    private readonly overlay: CanvasRenderingContext2D,
  ) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.scene.background = new THREE.Color(FOG);
    this.scene.fog = new THREE.Fog(FOG, 36, 74);
    this.camera.position.copy(this.cameraHome);
    this.camera.lookAt(this.cameraTarget);

    this.scene.add(new THREE.HemisphereLight(0xfffbe8, 0x3c5a2c, 1.6));
    const sun = new THREE.DirectionalLight(0xfff0d0, 1.5);
    sun.position.set(6, 12, 6);
    this.scene.add(sun);

    this.glowTexture = this.makeGlowTexture();
    this.makeGround();
    this.makeTrees();

    this.bullets = new THREE.InstancedMesh(
      new THREE.SphereGeometry(0.13, 8, 6),
      new THREE.MeshBasicMaterial({ color: 0xffc23b }),
      MAX_BULLETS,
    );
    this.bullets.frustumCulled = false;
    this.scene.add(this.bullets);

    const shadowGeometry = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.shadows = new THREE.InstancedMesh(
      shadowGeometry,
      new THREE.MeshBasicMaterial({ map: this.glowTexture, color: 0x000000, transparent: true, opacity: 0.38, depthWrite: false }),
      MAX_SHADOWS,
    );
    this.shadows.frustumCulled = false;
    this.shadows.renderOrder = 1;
    this.scene.add(this.shadows);
  }

  // --- GameRenderer --------------------------------------------------------------------------

  resize(cssWidth: number, cssHeight: number, dpr: number): void {
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(cssWidth, cssHeight, false);
    this.camera.aspect = cssWidth / cssHeight;
    this.camera.updateProjectionMatrix();
    this.scale = cssWidth / W;
    const canvas = this.overlay.canvas;
    canvas.width = Math.round(cssWidth * dpr);
    canvas.height = Math.round(cssHeight * dpr);
    this.overlay.setTransform(this.scale * dpr, 0, 0, this.scale * dpr, 0, 0);
  }

  gameX(screenX: number): number {
    const [left, right] = this.squadRowEdges();
    return ((screenX / this.scale - left) / (right - left)) * W;
  }

  pxPerUnit(): number {
    const [left, right] = this.squadRowEdges();
    return ((right - left) / W) * this.scale;
  }

  reset(): void {
    for (const { group } of this.gateMeshes.values()) this.removeGate(group);
    this.gateMeshes.clear();
    for (const p of this.puffs) this.disposeSprite(p.sprite);
    this.puffs = [];
    this.texts = [];
    this.shake = 0;
  }

  dispose(): void {
    this.reset();
    this.renderer.dispose();
    this.modelMaterial.dispose();
    for (const mesh of this.herds.values()) mesh.dispose();
    for (const texture of [this.glowTexture, ...this.groundTextures]) texture.dispose();
  }

  addEvents(events: GameEvent[]): void {
    for (const e of events) {
      if (e.type === 'kill') {
        this.puff(e.x, e.y, e.big ? '#ffd27a' : '#fff0d0', e.big ? 3.4 : 1.6, e.big ? 0.55 : 0.32);
        if (e.big) this.shake = Math.max(this.shake, 0.18);
      } else if (e.type === 'bump') {
        this.puff(e.x, e.y, '#ff5a4e', 2.2, 0.4);
        this.texts.push({ x: e.x, z: toZ(e.y), age: 0, text: `-${e.lost} 🐻`, color: '#ff6b5e' });
        this.shake = Math.max(this.shake, 0.22);
      } else if (e.type === 'gate') {
        this.texts.push({ x: e.x, z: toZ(SQUAD_Y), age: 0, text: e.text, color: e.good ? '#8fdcff' : '#ff7b84' });
      } else if (e.type === 'leak') {
        this.texts.push({ x: e.x, z: toZ(SQUAD_Y + 50), age: 0, text: `-${e.amount}% 🍯` + (e.coins ? `  -${e.coins} 🪙` : ''), color: '#ff9a3c' });
        this.stashFlash = 0.4;
      } else if (e.type === 'pot') {
        this.puff(e.x, e.y, '#ffc23d', 3.2, 0.5);
        this.texts.push({ x: e.x, z: toZ(e.y), age: 0, text: e.text, color: '#ffd45e' });
      }
    }
  }

  draw(game: BearBrigade, dt: number): void {
    this.scrollWorld(game.distance);
    let shadow = 0;
    const addShadow = (x: number, z: number, size: number) => {
      if (shadow >= MAX_SHADOWS) return;
      this.matrix.makeScale(size, 1, size * 0.6).setPosition(x, 0.02, z);
      this.shadows.setMatrixAt(shadow++, this.matrix);
    };

    this.time += dt;
    for (const key of this.used.keys()) this.used.set(key, 0);
    const squadX = toX(game.squadX);

    // Critters: hop and waddle toward the squad, turning to face it.
    for (const e of game.enemies) {
      const x = toX(e.x);
      const z = toZ(e.y);
      const size = e.kind.radius * 3.3 * S;
      const pace = this.time * (6 + e.kind.speed / 12) + e.id;
      const hop = Math.abs(Math.sin(pace)) * 0.25 * size;
      const yaw = Math.atan2(squadX - x, Math.max(0.5, -z));
      this.place(e.kind.key, x, hop, z, yaw, size, Math.sin(pace) * 0.14, e.flash > 0);
      addShadow(x, z, size * 0.9);
    }

    // Honey pots.
    for (const pot of game.pots) {
      const x = toX(pot.x);
      const z = toZ(pot.y);
      this.place('pot', x, 0, z, 0.3, 1.7, 0, pot.flash > 0);
      addShadow(x, z, 1.8);
    }

    // Gates.
    const seen = new Set<number>();
    for (const gate of game.gates) {
      seen.add(gate.id);
      let meshes = this.gateMeshes.get(gate.id);
      if (!meshes) {
        meshes = this.makeGate();
        this.gateMeshes.set(gate.id, meshes);
      }
      meshes.group.position.z = toZ(gate.y);
      this.colorGate(meshes.left, gateIsGood(gate.left.op));
      this.colorGate(meshes.right, gateIsGood(gate.right.op));
    }
    for (const [id, { group }] of this.gateMeshes) {
      if (!seen.has(id)) {
        this.removeGate(group);
        this.gateMeshes.delete(id);
      }
    }

    // The boss stomps forward.
    const boss = game.state !== 'won' ? game.boss : null;
    if (boss) {
      const x = toX(boss.x);
      const z = toZ(boss.y);
      const size = boss.kind.radius * 1.55 * S;
      const stomp = Math.abs(Math.sin(this.time * 3)) * 0.15 * size;
      this.place(boss.kind.key, x, stomp, z, Math.atan2(squadX - x, Math.max(0.5, -z)), size, Math.sin(this.time * 3) * 0.06, boss.flash > 0);
      addShadow(x, z, size * 1.4);
    }

    // The squad faces up the path, bobbing as it fires.
    game.formation().forEach((spot, i) => {
      const x = toX(spot.x);
      const z = toZ(spot.y);
      const bob = Math.abs(Math.sin(this.time * 9 + i * 1.7)) * 0.08;
      this.place('bear', x, bob, z, Math.PI, 1.6, 0, false);
      addShadow(x, z, 1.3);
    });

    // Trees and mushrooms along the path.
    const units = game.distance * S;
    for (const tree of this.trees) {
      const z = ((((tree.z + units + 70) % 80) + 80) % 80) - 70;
      this.place(tree.key, tree.x, 0, z, tree.yaw, tree.size, 0, false);
    }
    this.finishHerds();

    // Honey shots.
    const count = Math.min(game.bullets.length, MAX_BULLETS);
    for (let i = 0; i < count; i++) {
      const b = game.bullets[i];
      this.matrix.makeTranslation(toX(b.x), 0.8, toZ(b.y));
      this.bullets.setMatrixAt(i, this.matrix);
    }
    this.bullets.count = count;
    this.bullets.instanceMatrix.needsUpdate = true;
    this.shadows.count = shadow;
    this.shadows.instanceMatrix.needsUpdate = true;

    this.updatePuffs(dt);

    // A little shake on big hits.
    this.camera.position.copy(this.cameraHome);
    if (this.shake > 0) {
      this.shake = Math.max(0, this.shake - dt);
      const m = this.shake * 1.2;
      this.camera.position.x += (Math.random() - 0.5) * m;
      this.camera.position.y += (Math.random() - 0.5) * m;
    }
    this.camera.lookAt(this.cameraTarget);
    this.renderer.render(this.scene, this.camera);
    this.drawOverlay(game, dt);
  }

  // --- The world -----------------------------------------------------------------------------

  private makeGround(): void {
    const tile = (draw: (ctx: CanvasRenderingContext2D, size: number) => void) => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 256;
      draw(canvas.getContext('2d')!, 256);
      const texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
      texture.anisotropy = 8;
      this.groundTextures.push(texture);
      return texture;
    };
    let seed = 11;
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const grass = tile((ctx, size) => {
      ctx.fillStyle = '#4a8a3f';
      ctx.fillRect(0, 0, size, size);
      for (let i = 0; i < 1400; i++) {
        ctx.fillStyle = rand() < 0.5 ? 'rgba(25, 70, 20, 0.4)' : 'rgba(150, 210, 100, 0.25)';
        ctx.fillRect(rand() * size, rand() * size, 2, 5 + rand() * 6);
      }
    });
    grass.repeat.set(10, 15);
    const dirt = tile((ctx, size) => {
      ctx.fillStyle = '#a07d52';
      ctx.fillRect(0, 0, size, size);
      for (let i = 0; i < 260; i++) {
        ctx.fillStyle = rand() < 0.5 ? 'rgba(70, 45, 20, 0.35)' : 'rgba(225, 195, 145, 0.4)';
        ctx.beginPath();
        ctx.arc(rand() * size, rand() * size, 1.5 + rand() * 3.5, 0, Math.PI * 2);
        ctx.fill();
      }
    });
    dirt.repeat.set(2, 15);

    const grassPlane = new THREE.Mesh(new THREE.PlaneGeometry(90, 150).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ map: grass }));
    grassPlane.position.set(0, -0.02, -55);
    const path = new THREE.Mesh(new THREE.PlaneGeometry(19.5, 150).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ map: dirt }));
    path.position.set(0, -0.01, -55);
    this.scene.add(grassPlane, path);
  }

  private makeTrees(): void {
    let seed = 5;
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const kinds = ['pine', 'pine', 'oak', 'pine', 'mushroom', 'mushroom'];
    for (let i = 0; i < 52; i++) {
      const key = kinds[Math.floor(rand() * kinds.length)];
      const small = key === 'mushroom';
      const side = i % 2 ? 1 : -1;
      this.trees.push({
        key,
        x: side * (small ? 10.3 + rand() * 1.5 : 11 + rand() * 7),
        z: -70 + rand() * 80,
        size: small ? 0.9 + rand() * 0.6 : 1.3 + rand() * 0.9,
        yaw: rand() * Math.PI * 2,
      });
    }
  }

  /** Moves the ground textures toward the camera as the level scrolls (trees move in draw). */
  private scrollWorld(distance: number): void {
    const units = distance * S;
    for (const texture of this.groundTextures) texture.offset.y = (units / 150) * texture.repeat.y;
  }

  private makeGate(): { group: THREE.Group; left: THREE.Mesh; right: THREE.Mesh } {
    const panel = () =>
      new THREE.Mesh(this.gateBox, new THREE.MeshLambertMaterial({ transparent: true, opacity: 0.62, depthWrite: false }));
    const left = panel();
    const right = panel();
    left.position.set(-4.5, 1.7, 0);
    right.position.set(4.5, 1.7, 0);
    const group = new THREE.Group();
    group.add(left, right);
    this.scene.add(group);
    return { group, left, right };
  }

  private colorGate(mesh: THREE.Mesh, good: boolean): void {
    const material = mesh.material as THREE.MeshLambertMaterial;
    const color = good ? 0x3ba6ff : 0xff4659;
    if (material.color.getHex() !== color) {
      material.color.setHex(color);
      material.emissive.setHex(color);
      material.emissiveIntensity = 0.45;
    }
  }

  private removeGate(group: THREE.Group): void {
    this.scene.remove(group);
    for (const child of group.children) ((child as THREE.Mesh).material as THREE.Material).dispose();
  }

  private puff(x: number, y: number, color: string, size: number, life: number): void {
    const sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: this.glowTexture, color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
    );
    sprite.position.set(toX(x), 0.8, toZ(y));
    this.scene.add(sprite);
    this.puffs.push({ sprite, age: 0, life, size });
  }

  private updatePuffs(dt: number): void {
    this.puffs = this.puffs.filter((p) => {
      p.age += dt;
      const t = p.age / p.life;
      if (t >= 1) {
        this.disposeSprite(p.sprite);
        return false;
      }
      const s = p.size * (0.5 + t);
      p.sprite.scale.set(s, s, 1);
      (p.sprite.material as THREE.SpriteMaterial).opacity = 1 - t;
      return true;
    });
  }

  // --- Text overlay --------------------------------------------------------------------------

  private drawOverlay(game: BearBrigade, dt: number): void {
    const ctx = this.overlay;
    ctx.clearRect(0, 0, W, H);

    for (const gate of game.gates) {
      const z = toZ(gate.y);
      for (const [side, x] of [
        [gate.left, -4.5],
        [gate.right, 4.5],
      ] as const) {
        const at = this.project(x, 1.8, z);
        if (!at) continue;
        const label = gateLabel(side.op) + (side.shootable ? ' ⬆' : '');
        this.label(label, at.x, at.y, '#fff', Math.round(10 + 16 * at.near));
      }
    }
    for (const pot of game.pots) {
      const at = this.project(toX(pot.x), 2.8, toZ(pot.y));
      if (at) this.label(Math.ceil(pot.hp).toString(), at.x, at.y, '#ffe9a8', Math.round(9 + 8 * at.near));
    }

    if (game.bears > 0) {
      const depth = Math.min(game.bears, MAX_VISIBLE_BEARS);
      const at = this.project(toX(game.squadX), 3.4, -Math.sqrt(depth) * 7 * 0.55 * S - 0.6);
      if (at) {
        ctx.fillStyle = 'rgba(20, 12, 4, 0.7)';
        ctx.beginPath();
        ctx.roundRect(at.x - 26, at.y - 11, 52, 22, 11);
        ctx.fill();
        this.label(`${game.bears}`, at.x, at.y + 1, '#ffd98a', 15);
      }
    }

    this.texts = this.texts.filter((t) => (t.age += dt) < 1.1);
    for (const t of this.texts) {
      const at = this.project(toX(t.x), 1.8, t.z);
      if (!at) continue;
      ctx.globalAlpha = Math.min(1, (1.1 - t.age) * 2);
      this.label(t.text, at.x, at.y - t.age * 40, t.color, 18);
    }
    ctx.globalAlpha = 1;

    const boss = game.boss;
    if (boss && game.state !== 'won') {
      this.label(boss.kind.name, W / 2, 62, '#fff', 14);
      this.bar(W / 2, 74, W - 60, boss.hp / boss.maxHp, '#ff5a4e', 10);
    }

    // Progress through the level, level and coins (corners stay free for buttons).
    ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
    ctx.beginPath();
    ctx.roundRect(70, 14, W - 140, 12, 6);
    ctx.fill();
    ctx.fillStyle = game.boss ? '#ff6a5e' : '#ffd25e';
    ctx.beginPath();
    ctx.roundRect(70, 14, Math.max(12, (W - 140) * game.progress), 12, 6);
    ctx.fill();
    this.label(`Level ${game.plan.level}   🪙 ${game.coins}`, W / 2, 40, '#ffe9b0', 12);
    this.stashFlash = Math.max(0, this.stashFlash - dt);
    drawStash(ctx, game.stash, this.stashFlash > 0);
  }

  /** 3D point → overlay position (game px), with `near` 0 (far) → 1 (at the squad). */
  private project(x: number, y: number, z: number): { x: number; y: number; near: number } | null {
    const v = this.projected.set(x, y, z).project(this.camera);
    if (v.z > 1 || v.z < -1) return null;
    return { x: ((v.x + 1) / 2) * W, y: ((1 - v.y) / 2) * H, near: Math.max(0, Math.min(1, 1 + z / 30)) };
  }

  /** Where the path's edges are on screen along the squad's row (game px). */
  private squadRowEdges(): [number, number] {
    const left = this.projected.set(toX(0), 0, 0).project(this.camera).x;
    const right = this.projected.set(toX(W), 0, 0).project(this.camera).x;
    return [((left + 1) / 2) * W, ((right + 1) / 2) * W];
  }

  private label(text: string, x: number, y: number, color: string, size: number): void {
    const ctx = this.overlay;
    ctx.font = `800 ${size}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.6)';
    ctx.strokeText(text, x, y);
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
  }

  private bar(cx: number, y: number, width: number, ratio: number, color: string, height: number): void {
    const ctx = this.overlay;
    ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
    ctx.fillRect(cx - width / 2, y, width, height);
    ctx.fillStyle = color;
    ctx.fillRect(cx - width / 2, y, width * Math.max(0, ratio), height);
  }

  // --- Models --------------------------------------------------------------------------------

  /** Adds one instance of a model this frame: position, facing, size, a sway and a hit flash. */
  private place(key: string, x: number, y: number, z: number, yaw: number, size: number, roll: number, hit: boolean): void {
    const mesh = this.herd(key);
    const i = this.used.get(key) ?? 0;
    if (i >= mesh.instanceMatrix.count) return;
    this.dummy.position.set(x, y, z);
    this.dummy.rotation.set(0, yaw, roll);
    this.dummy.scale.setScalar(size);
    this.dummy.updateMatrix();
    mesh.setMatrixAt(i, this.dummy.matrix);
    mesh.setColorAt(i, hit ? this.hurt : this.white);
    this.used.set(key, i + 1);
  }

  /** The instanced mesh for a model kind, made the first time it's needed. */
  private herd(key: string): THREE.InstancedMesh {
    let mesh = this.herds.get(key);
    if (!mesh) {
      const capacity = key === 'bear' ? MAX_VISIBLE_BEARS : key === 'pot' ? 24 : 400;
      mesh = new THREE.InstancedMesh(model(key), this.modelMaterial, capacity);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.setColorAt(0, this.white);
      mesh.frustumCulled = false;
      mesh.count = 0;
      this.scene.add(mesh);
      this.herds.set(key, mesh);
      this.used.set(key, 0);
    }
    return mesh;
  }

  /** Shows exactly the instances placed this frame. */
  private finishHerds(): void {
    for (const [key, mesh] of this.herds) {
      mesh.count = this.used.get(key) ?? 0;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }

  private disposeSprite(sprite: THREE.Sprite): void {
    this.scene.remove(sprite);
    sprite.material.dispose();
  }

  private makeGlowTexture(): THREE.Texture {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 64;
    const ctx = canvas.getContext('2d')!;
    const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    gradient.addColorStop(0, 'rgba(255,255,255,1)');
    gradient.addColorStop(0.5, 'rgba(255,255,255,0.45)');
    gradient.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(canvas);
  }
}
