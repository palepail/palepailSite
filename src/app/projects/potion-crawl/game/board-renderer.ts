import * as THREE from 'three';
import { Board, Cell, Special, Step, Tile, TileKind } from './board';
import { AreaTheme, POTIONS } from './content';
import { Effects } from './effects';

/** Spacing between cells, in scene units. */
const S = 1;
const TILE_Z = 0.45;
/** Potions are drawn a little smaller than their cell so neighbours never touch. */
const POTION_SCALE = 0.86;

interface PotionObject {
  root: THREE.Group;
  /** Scaled for hover/selection and pop effects, separately from position. */
  body: THREE.Group;
  tile: Tile;
  special: Special;
  decoration?: THREE.Object3D;
  /** Spider web drawn over a webbed potion. */
  web?: THREE.Object3D;
  phase: number;
}

interface Tween {
  start: number;
  duration: number;
  update: (t: number) => void;
  resolve: () => void;
}

const easeOutCubic = (t: number) => 1 - (1 - t) ** 3;
const easeInQuad = (t: number) => t * t;
const easeOutBack = (t: number) => 1 + 2.2 * (t - 1) ** 3 + 1.2 * (t - 1) ** 2;
const cellKey = (cell: Cell) => `${cell.r},${cell.c}`;

/**
 * Draws the potion board with three.js, animates what the game logic reports, and turns
 * clicks, drags, taps and arrow keys into swap requests.
 */
export class BoardRenderer {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(35, 1, 0.1, 100);
  private readonly boardGroup = new THREE.Group();
  private readonly tileGroup = new THREE.Group();
  private readonly fxGroup = new THREE.Group();
  private readonly pickPlane: THREE.Mesh;
  private readonly selectRing: THREE.Mesh;
  private readonly cursorRing: THREE.Mesh;
  private readonly hintRing: THREE.Mesh;
  /** The potion pulsing as a hint, if any. */
  private hintId: number | null = null;
  private backdrop?: THREE.Mesh;
  private readonly hemiLight = new THREE.HemisphereLight(0xcfe3ff, 0x2a1840, 1.6);
  private readonly rimLight = new THREE.PointLight(0xffb070, 30, 20);
  /** The current area's look; the default is the original violet board. */
  private theme: AreaTheme = {
    arena: '',
    board: { top: '#3a2c55', bottom: '#211833', cellA: 'rgba(0,0,0,0.18)', cellB: 'rgba(255,255,255,0.05)', frame: 'rgba(255, 214, 140, 0.55)', pattern: 'gilded' },
    light: { sky: 0xcfe3ff, ground: 0x2a1840, rim: 0xffb070 },
  };
  private readonly effects: Effects;

  private readonly objects = new Map<number, PotionObject>();
  private tweens: Tween[] = [];
  private readonly timer = new THREE.Timer();
  private readonly resizeObserver: ResizeObserver;
  private readonly raycaster = new THREE.Raycaster();

  private rows = 7;
  private cols = 7;
  private selected: Cell | null = null;
  private hovered: Cell | null = null;
  private cursor: Cell | null = null;
  private dragStart: { cell: Cell; x: number; y: number } | null = null;
  private interactive = false;
  private shakeAmount = 0;
  private readonly cameraBase = new THREE.Vector3();
  private readonly speed: number;

  // Shared resources, created once.
  private readonly geometries: Record<TileKind, THREE.BufferGeometry[]>;
  private readonly liquids: Record<TileKind, THREE.Material>;
  private readonly cork: THREE.MeshStandardMaterial;
  private readonly corkGeometry = new THREE.CylinderGeometry(0.1, 0.085, 0.11, 16);
  private readonly glowTexture: THREE.Texture;
  private readonly glows: Record<TileKind, THREE.SpriteMaterial>;
  private readonly ringGeometry = new THREE.TorusGeometry(0.47, 0.03, 8, 48);
  private readonly sparkGeometry = new THREE.OctahedronGeometry(0.09);

  constructor(
    private readonly container: HTMLElement,
    private readonly canvas: HTMLCanvasElement,
    private readonly onSwap: (a: Cell, b: Cell) => void,
  ) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.speed = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 0.5 : 1;

    this.scene.add(this.hemiLight);
    const key = new THREE.DirectionalLight(0xffffff, 2.2);
    key.position.set(3, 6, 8);
    this.scene.add(key);
    this.rimLight.position.set(-5, -4, 4);
    this.scene.add(this.rimLight);

    this.boardGroup.rotation.x = -0.32;
    this.boardGroup.add(this.tileGroup, this.fxGroup);
    this.scene.add(this.boardGroup);
    // The camera carries the screen-flash plane, so it has to be in the scene.
    this.scene.add(this.camera);
    this.effects = new Effects(this.fxGroup, this.camera);

    this.pickPlane = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.MeshBasicMaterial({ visible: false }));
    this.pickPlane.position.z = TILE_Z;
    this.boardGroup.add(this.pickPlane);

    this.selectRing = this.makeRing(0xfff3b0, 0.9);
    this.cursorRing = this.makeRing(0x9fd8ff, 0.6);
    this.hintRing = this.makeRing(0xffd47a, 0.9);

    this.cork = new THREE.MeshStandardMaterial({ color: 0x9a6a3c, roughness: 0.9 });
    this.glowTexture = this.makeGlowTexture();
    this.geometries = this.makeGeometries();
    // Each potion is one solid, glossy bottle: a clear coat gives the glassy shine without the
    // see-through shell, whose second outline read as double vision. A faint inner glow keeps
    // the colours bright without washing them out.
    const liquid = (color: string) =>
      new THREE.MeshPhysicalMaterial({
        color,
        emissive: color,
        emissiveIntensity: 0.1,
        roughness: 0.32,
        clearcoat: 0.9,
        clearcoatRoughness: 0.12,
      });
    this.liquids = {
      fire: liquid(POTIONS.fire.color),
      frost: liquid(POTIONS.frost.color),
      venom: liquid(POTIONS.venom.color),
      heal: liquid(POTIONS.heal.color),
      // Ward is a cut gem: flat facets so it reads as crystal rather than a pale blur.
      ward: new THREE.MeshPhysicalMaterial({
        color: POTIONS.ward.color,
        emissive: POTIONS.ward.color,
        emissiveIntensity: 0.22,
        roughness: 0.25,
        metalness: 0.25,
        clearcoat: 1,
        clearcoatRoughness: 0.08,
        flatShading: true,
      }),
      arcane: liquid(POTIONS.arcane.color),
      sludge: new THREE.MeshStandardMaterial({ color: 0x4b5638, roughness: 1, flatShading: true }),
    };
    const glow = (color: string, opacity: number) =>
      new THREE.SpriteMaterial({
        map: this.glowTexture,
        color,
        opacity,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
    this.glows = {
      fire: glow(POTIONS.fire.color, 0.1),
      frost: glow(POTIONS.frost.color, 0.1),
      venom: glow(POTIONS.venom.color, 0.1),
      heal: glow(POTIONS.heal.color, 0.1),
      ward: glow(POTIONS.ward.color, 0.1),
      arcane: glow(POTIONS.arcane.color, 0.1),
      sludge: glow('#20281a', 0.3),
    };

    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointermove', this.onPointerMove);
    canvas.addEventListener('pointerup', this.onPointerUp);
    canvas.addEventListener('pointerleave', this.onPointerLeave);
    canvas.addEventListener('keydown', this.onKeyDown);
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();
    this.renderer.setAnimationLoop((time) => this.frame(time));
  }

  /** Shows a fresh board, with the potions dropping in. */
  /** Pulses the potion in a cell, to hint at a swap. */
  showHint(cell: Cell): void {
    const object = [...this.objects.values()].find((o) => this.cellOf(o) === cellKey(cell));
    if (!object) return;
    this.hintId = object.tile.id;
    const at = this.position(cell);
    this.hintRing.position.set(at.x, at.y, 0.025);
    this.hintRing.visible = true;
  }

  clearHint(): void {
    this.hintId = null;
    this.hintRing.visible = false;
    this.hintRing.scale.setScalar(1);
  }

  async setBoard(board: Board): Promise<void> {
    this.wildVolatiles = !!board.rules.wildVolatiles;
    this.rows = board.rows;
    this.cols = board.cols;
    this.clearSelection();
    for (const object of this.objects.values()) this.tileGroup.remove(object.root);
    this.objects.clear();
    this.makeBackdrop();
    this.resize();
    const drops = board.tiles().map(({ cell, tile }) => {
      const object = this.addTile(tile, { r: cell.r - this.rows - 1, c: cell.c });
      return this.moveTo(object, cell, 450 + cell.r * 40 + cell.c * 25, easeOutCubic);
    });
    await Promise.all(drops);
  }

  setInteractive(on: boolean): void {
    if (!on) this.clearHint();
    this.interactive = on;
    if (!on) this.clearSelection();
  }

  /** Animates two tiles trading places, and back again if the swap didn't count. */
  async playSwap(a: Cell, b: Cell, idA: number, idB: number, valid: boolean): Promise<void> {
    const first = this.objects.get(idA);
    const second = this.objects.get(idB);
    if (!first || !second) return;
    this.clearSelection();
    await Promise.all([this.moveTo(first, b, 160), this.moveTo(second, a, 160)]);
    if (!valid) {
      await Promise.all([this.moveTo(first, a, 160), this.moveTo(second, b, 160)]);
    }
  }

  /** Animates one step of a swap: clears, new specials, then falls and refills. */
  async playStep(step: Step): Promise<void> {
    // A match of 4 makes a volatile, 5+ an elixir: celebrate, more for the elixir.
    for (const { tile, cell } of step.upgraded) {
      const object = this.objects.get(tile.id);
      if (!object) continue;
      this.setSpecial(object, tile.special);
      void this.pop(object, tile.special === 'elixir' ? 1.7 : 1.4);
      this.effects.celebrate(this.position(cell), tile.kind, tile.special);
      this.shake(tile.special === 'elixir' ? 0.22 : 0.08);
    }

    // Specials going off.
    for (const { cell } of step.cleared.filter((c) => c.tile.special === 'volatile')) {
      this.effects.crossBeams(this.position(cell), this.cols * S, this.rows * S, TILE_Z + 0.3);
      if (step.diagonalLasers) {
        // Walk each diagonal to the board's edge in both directions.
        const edge = (dr: number, dc: number): Cell => {
          let at = cell;
          while (at.r + dr >= 0 && at.r + dr < this.rows && at.c + dc >= 0 && at.c + dc < this.cols) {
            at = { r: at.r + dr, c: at.c + dc };
          }
          return at;
        };
        for (const [dr, dc] of [
          [1, 1],
          [1, -1],
        ]) {
          this.effects.beam(this.position(edge(-dr, -dc)), this.position(edge(dr, dc)), TILE_Z + 0.3);
        }
      }
      this.shake(0.1);
    }
    for (const source of step.cleared.filter((c) => c.tile.special === 'elixir')) {
      const targets = step.cleared
        .filter((c) => c.cause === 'elixir' && c !== source)
        .map((c) => this.position(c.cell));
      this.effects.arcs(this.position(source.cell), targets, source.tile.kind);
      this.shake(0.16);
    }

    await Promise.all(
      step.cleared.map(({ tile }, i) => {
        const object = this.objects.get(tile.id);
        if (!object) return Promise.resolve();
        this.objects.delete(tile.id);
        return this.wait(i * 12).then(() => this.vanish(object));
      }),
    );

    const moves: Promise<void>[] = [];
    for (const fall of step.falls) {
      const object = this.objects.get(fall.id);
      if (object) moves.push(this.moveTo(object, fall.to, 140 + 55 * (fall.to.r - fall.from.r), easeInQuad));
    }
    for (const spawn of step.spawns) {
      const object = this.addTile(spawn.tile, { r: spawn.fromRow, c: spawn.cell.c });
      moves.push(this.moveTo(object, spawn.cell, 140 + 55 * (spawn.cell.r - spawn.fromRow), easeInQuad));
    }
    await Promise.all(moves);
  }

  /**
   * Brings the picture in line with the board after changes that aren't steps: sludge appearing
   * or a reshuffle. New tiles pop in, gone ones shrink away, moved ones slide.
   */
  async sync(board: Board): Promise<void> {
    const present = new Set<number>();
    const work: Promise<void>[] = [];
    for (const { cell, tile } of board.tiles()) {
      present.add(tile.id);
      const object = this.objects.get(tile.id);
      if (!object) {
        const added = this.addTile(tile, cell);
        added.body.scale.setScalar(0.01);
        work.push(this.pop(added, 1));
      } else {
        const target = this.position(cell);
        if (object.root.position.distanceTo(target) > 0.01) work.push(this.moveTo(object, cell, 380, easeOutCubic));
      }
    }
    for (const [id, object] of this.objects) {
      if (present.has(id)) continue;
      this.objects.delete(id);
      work.push(this.vanish(object));
    }
    await Promise.all(work);
  }

  /** A short camera shake, e.g. when the player is hit. */
  shake(amount: number): void {
    if (this.speed < 1) return;
    this.shakeAmount = Math.max(this.shakeAmount, amount);
  }

  dispose(): void {
    this.renderer.setAnimationLoop(null);
    this.resizeObserver.disconnect();
    this.effects.dispose();
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('pointermove', this.onPointerMove);
    this.canvas.removeEventListener('pointerup', this.onPointerUp);
    this.canvas.removeEventListener('pointerleave', this.onPointerLeave);
    this.canvas.removeEventListener('keydown', this.onKeyDown);
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    this.scene.traverse((node) => {
      const mesh = node as THREE.Mesh;
      if (mesh.geometry) geometries.add(mesh.geometry);
      const material = mesh.material as THREE.Material | THREE.Material[] | undefined;
      if (material) (Array.isArray(material) ? material : [material]).forEach((m) => materials.add(m));
    });
    Object.values(this.geometries).flat().forEach((g) => geometries.add(g));
    Object.values(this.liquids).forEach((m) => materials.add(m));
    Object.values(this.glows).forEach((m) => materials.add(m));
    [this.corkGeometry, this.ringGeometry, this.sparkGeometry].forEach((g) => geometries.add(g));
    materials.add(this.cork);
    geometries.forEach((g) => g.dispose());
    materials.forEach((m) => {
      (m as THREE.MeshBasicMaterial).map?.dispose();
      m.dispose();
    });
    this.glowTexture.dispose();
    this.renderer.dispose();
    this.tweens.forEach((t) => t.resolve());
    this.tweens = [];
  }

  // --- Scene building --------------------------------------------------------------------------

  private makeGeometries(): Record<TileKind, THREE.BufferGeometry[]> {
    const lathe = (points: [number, number][]) =>
      new THREE.LatheGeometry(points.map(([x, y]) => new THREE.Vector2(x, y)), 28);
    const neck = new THREE.CylinderGeometry(0.1, 0.12, 0.18, 16).translate(0, 0.33, 0);
    return {
      // Round flask
      fire: [lathe([[0, -0.38], [0.2, -0.36], [0.33, -0.25], [0.38, -0.08], [0.34, 0.08], [0.24, 0.18], [0.11, 0.23], [0.1, 0.36], [0.13, 0.4]])],
      // Tall vial
      frost: [lathe([[0, -0.42], [0.12, -0.41], [0.19, -0.36], [0.21, -0.28], [0.21, 0.28], [0.16, 0.33], [0.13, 0.36], [0.15, 0.41]])],
      // Conical flask
      venom: [lathe([[0, -0.36], [0.35, -0.36], [0.38, -0.32], [0.14, 0.14], [0.11, 0.22], [0.11, 0.36], [0.14, 0.4]])],
      // Square bottle
      // Heart
      heal: [this.heartGeometry(), neck],
      // Crystal
      ward: [new THREE.OctahedronGeometry(0.36).scale(1, 1.05, 0.75).translate(0, -0.06, 0), neck],
      // Teardrop
      arcane: [lathe([[0, -0.38], [0.2, -0.35], [0.31, -0.22], [0.31, -0.05], [0.22, 0.12], [0.1, 0.27], [0.08, 0.36], [0.11, 0.4]])],
      sludge: [new THREE.IcosahedronGeometry(0.36, 1).scale(1.1, 0.85, 1)],
    };
  }

  /** A heart-shaped bottle body, point down, about the size of the other bottles. */
  private heartGeometry(): THREE.BufferGeometry {
    const heart = new THREE.Shape();
    heart.moveTo(0, -10);
    heart.bezierCurveTo(-2, -7, -11, -3, -11, 3);
    heart.bezierCurveTo(-11, 8, -6, 10, -3, 10);
    heart.bezierCurveTo(-1, 10, 0, 8.5, 0, 7);
    heart.bezierCurveTo(0, 8.5, 1, 10, 3, 10);
    heart.bezierCurveTo(6, 10, 11, 8, 11, 3);
    heart.bezierCurveTo(11, -3, 2, -7, 0, -10);
    const geometry = new THREE.ExtrudeGeometry(heart, {
      depth: 6,
      bevelEnabled: true,
      bevelThickness: 2.5,
      bevelSize: 2,
      bevelSegments: 4,
      curveSegments: 18,
    });
    geometry.center();
    geometry.scale(0.031, 0.031, 0.031);
    geometry.translate(0, -0.07, 0);
    return geometry;
  }

  private addTile(tile: Tile, cell: Cell): PotionObject {
    const root = new THREE.Group();
    const body = new THREE.Group();
    root.add(body);
    for (const geometry of this.geometries[tile.kind]) {
      const bottle = new THREE.Mesh(geometry, this.liquids[tile.kind]);
      bottle.scale.setScalar(POTION_SCALE);
      body.add(bottle);
    }
    if (tile.kind !== 'sludge') {
      const cork = new THREE.Mesh(this.corkGeometry, this.cork);
      cork.scale.setScalar(POTION_SCALE);
      cork.position.y = 0.45 * POTION_SCALE;
      body.add(cork);
    }
    const glow = new THREE.Sprite(this.glows[tile.kind]);
    glow.scale.setScalar(1.05);
    glow.position.z = -0.25;
    body.add(glow);

    root.position.copy(this.position(cell));
    this.tileGroup.add(root);
    const object: PotionObject = { root, body, tile, special: 'none', phase: Math.random() * Math.PI * 2 };
    this.setSpecial(object, tile.special);
    this.objects.set(tile.id, object);
    return object;
  }

  /** Kaleidoscope: volatiles are drawn as rainbow wildcards. */
  private wildVolatiles = false;

  private setSpecial(object: PotionObject, special: Special): void {
    if (object.special === special) return;
    if (object.decoration) object.body.remove(object.decoration);
    object.special = special;
    object.decoration = undefined;
    if (special === 'none') return;
    const color = special === 'elixir' ? 0xfff1a8 : POTIONS[object.tile.kind as keyof typeof POTIONS].color;
    const material = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.95 });
    const decoration = new THREE.Group();
    if (special === 'volatile' && this.wildVolatiles) {
      // Kaleidoscope: three rings a third of the colour wheel apart, plus a halo, all cycling
      // through the rainbow every frame.
      const rings = [0, 1, 2].map((i) => {
        const ring = new THREE.Mesh(this.ringGeometry, new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.95 }));
        ring.rotation.set(i === 2 ? 0 : (i ? -1 : 1) * (Math.PI / 2.6), i === 2 ? Math.PI / 2 : 0, 0);
        return ring;
      });
      const halo = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: this.glowTexture, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }),
      );
      halo.scale.setScalar(1.6);
      halo.position.z = -0.3;
      decoration.add(...rings, halo);
      decoration.userData['rainbow'] = [...rings.map((r) => r.material), halo.material];
    } else if (special === 'volatile') {
      const a = new THREE.Mesh(this.ringGeometry, material);
      const b = new THREE.Mesh(this.ringGeometry, material);
      a.rotation.x = Math.PI / 2.6;
      b.rotation.x = -Math.PI / 2.6;
      decoration.add(a, b);
    } else {
      const ring = new THREE.Mesh(this.ringGeometry, material);
      decoration.add(ring);
      for (let i = 0; i < 5; i++) {
        const spark = new THREE.Mesh(this.sparkGeometry, material);
        const angle = (i / 5) * Math.PI * 2;
        spark.position.set(Math.cos(angle) * 0.47, Math.sin(angle) * 0.47, 0);
        decoration.add(spark);
      }
      const halo = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: this.glowTexture, color: 0xffe9a0, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }),
      );
      halo.scale.setScalar(1.7);
      halo.position.z = -0.3;
      decoration.add(halo);
    }
    object.decoration = decoration;
    object.body.add(decoration);
  }

  /** Switches to an area's look: board surface, frame and lighting. Takes effect immediately. */
  setTheme(theme: AreaTheme): void {
    this.theme = theme;
    this.hemiLight.color.setHex(theme.light.sky);
    this.hemiLight.groundColor.setHex(theme.light.ground);
    this.rimLight.color.setHex(theme.light.rim);
    if (this.backdrop) this.makeBackdrop();
  }

  private makeBackdrop(): void {
    if (this.backdrop) {
      this.boardGroup.remove(this.backdrop);
      this.backdrop.geometry.dispose();
      const material = this.backdrop.material as THREE.MeshStandardMaterial;
      material.map?.dispose();
      material.dispose();
    }
    const look = this.theme.board;
    const px = 96;
    const pad = 0.35;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round((this.cols + pad * 2) * px);
    canvas.height = Math.round((this.rows + pad * 2) * px);
    const ctx = canvas.getContext('2d')!;
    const w = canvas.width;
    const h = canvas.height;
    let seed = 1234;
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

    const gradient = ctx.createLinearGradient(0, 0, 0, h);
    gradient.addColorStop(0, look.top);
    gradient.addColorStop(1, look.bottom);
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, w, h);

    // The surface: rough stone, rippling water, or veined marble.
    if (look.pattern === 'stone') {
      for (let i = 0; i < 1400; i++) {
        ctx.fillStyle = rand() < 0.5 ? 'rgba(0,0,0,0.12)' : 'rgba(255,240,220,0.05)';
        ctx.fillRect(rand() * w, rand() * h, 2 + rand() * 3, 2 + rand() * 3);
      }
      ctx.strokeStyle = 'rgba(15, 8, 3, 0.35)';
      ctx.lineWidth = 3;
      const brick = px * 0.5;
      for (let y = 0, row = 0; y < h; y += brick, row++) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        for (let x = (row % 2) * px * 0.5; x < w; x += px) {
          ctx.moveTo(x, y);
          ctx.lineTo(x, y + brick);
        }
        ctx.stroke();
      }
    } else if (look.pattern === 'water') {
      ctx.lineWidth = 2.5;
      for (let i = 0; i < 26; i++) {
        const y0 = rand() * h;
        const amp = 6 + rand() * 10;
        const freq = 0.01 + rand() * 0.015;
        ctx.strokeStyle = `rgba(160, 245, 235, ${0.05 + rand() * 0.08})`;
        ctx.beginPath();
        for (let x = 0; x <= w; x += 8) {
          const y = y0 + Math.sin(x * freq + i) * amp;
          if (x) ctx.lineTo(x, y);
          else ctx.moveTo(x, y);
        }
        ctx.stroke();
      }
    } else {
      ctx.lineWidth = 1.6;
      for (let i = 0; i < 14; i++) {
        ctx.strokeStyle = `rgba(255, 245, 230, ${0.04 + rand() * 0.06})`;
        ctx.beginPath();
        let x = rand() * w;
        let y = rand() < 0.5 ? 0 : h * rand();
        ctx.moveTo(x, y);
        for (let k = 0; k < 6; k++) {
          x += (rand() - 0.3) * w * 0.25;
          y += rand() * h * 0.25;
          ctx.quadraticCurveTo(x - 30 + rand() * 60, y - 40, x, y);
        }
        ctx.stroke();
      }
    }

    // The cells.
    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        const x = (c + pad) * px + 4;
        const y = (r + pad) * px + 4;
        ctx.beginPath();
        ctx.roundRect(x, y, px - 8, px - 8, look.pattern === 'stone' ? 8 : 14);
        ctx.fillStyle = (r + c) % 2 ? look.cellB : look.cellA;
        ctx.fill();
        if (look.cellEdge) {
          ctx.strokeStyle = look.cellEdge;
          ctx.lineWidth = 2;
          ctx.stroke();
        }
      }
    }

    // The frame: wooden planks, verdigris bronze, or a double gold line with corner studs.
    const frame = (inset: number, width: number, color: string, radius: number) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.roundRect(inset, inset, w - inset * 2, h - inset * 2, radius);
      ctx.stroke();
    };
    if (look.pattern === 'stone') {
      frame(10, 16, look.frame, 14);
      ctx.strokeStyle = 'rgba(40, 20, 6, 0.45)';
      ctx.lineWidth = 1.5;
      for (let i = 0; i < 40; i++) {
        const along = rand() * (w - 40) + 20;
        ctx.beginPath();
        ctx.moveTo(along, 4 + rand() * 12);
        ctx.lineTo(along + 30 + rand() * 40, 4 + rand() * 12);
        ctx.moveTo(along, h - 4 - rand() * 12);
        ctx.lineTo(along + 30 + rand() * 40, h - 4 - rand() * 12);
        ctx.stroke();
      }
      // A dark inner edge where the planks meet the stone.
      frame(19, 2, 'rgba(20, 10, 3, 0.6)', 10);
    } else if (look.pattern === 'water') {
      frame(10, 12, look.frame, 22);
      for (let i = 0; i < 60; i++) {
        const t = rand();
        const side = Math.floor(rand() * 4);
        const x = side < 2 ? 10 + t * (w - 20) : side === 2 ? 10 : w - 10;
        const y = side >= 2 ? 10 + t * (h - 20) : side === 0 ? 10 : h - 10;
        ctx.fillStyle = `rgba(120, 220, 180, ${0.25 + rand() * 0.3})`;
        ctx.beginPath();
        ctx.arc(x, y, 2 + rand() * 4, 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      frame(8, 5, look.frame, 26);
      frame(20, 2, look.frame, 18);
      ctx.fillStyle = look.frame;
      for (const [x, y] of [
        [14, 14],
        [w - 14, 14],
        [14, h - 14],
        [w - 14, h - 14],
      ]) {
        ctx.beginPath();
        ctx.moveTo(x, y - 12);
        ctx.lineTo(x + 12, y);
        ctx.lineTo(x, y + 12);
        ctx.lineTo(x - 12, y);
        ctx.closePath();
        ctx.fill();
      }
    }

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    this.backdrop = new THREE.Mesh(
      new THREE.PlaneGeometry(this.cols + pad * 2, this.rows + pad * 2),
      new THREE.MeshStandardMaterial({ map: texture, roughness: look.pattern === 'water' ? 0.6 : 0.85 }),
    );
    this.boardGroup.add(this.backdrop);
  }

  private makeRing(color: number, opacity: number): THREE.Mesh {
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.44, 0.5, 40),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false }),
    );
    ring.position.z = 0.02;
    ring.visible = false;
    this.boardGroup.add(ring);
    return ring;
  }

  private webTexture?: THREE.Texture;
  private inkTexture?: THREE.Texture;
  private readonly inkGroup = new THREE.Group();

  /** A spider web: spokes and rings, white on transparent. */
  private makeWebTexture(): THREE.Texture {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 128;
    const ctx = canvas.getContext('2d')!;
    ctx.strokeStyle = 'rgba(240,240,255,0.9)';
    ctx.lineWidth = 2.5;
    ctx.translate(64, 64);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(a) * 62, Math.sin(a) * 62);
      ctx.stroke();
    }
    ctx.lineWidth = 1.8;
    for (const r of [14, 28, 42, 56]) {
      ctx.beginPath();
      for (let i = 0; i <= 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        const x = Math.cos(a) * r;
        const y = Math.sin(a) * r;
        if (i) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
      }
      ctx.stroke();
    }
    return new THREE.CanvasTexture(canvas);
  }

  /** An ink splat: an inky blob with droplets. */
  private makeInkTexture(): THREE.Texture {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 256;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#0d0a1a';
    let seed = 7;
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    ctx.beginPath();
    for (let i = 0; i <= 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      const r = 92 + rand() * 30;
      const x = 128 + Math.cos(a) * r;
      const y = 128 + Math.sin(a) * r;
      if (i) ctx.lineTo(x, y);
      else ctx.moveTo(x, y);
    }
    ctx.closePath();
    ctx.fill();
    for (let i = 0; i < 14; i++) {
      const a = rand() * Math.PI * 2;
      const d = 100 + rand() * 24;
      ctx.beginPath();
      ctx.arc(128 + Math.cos(a) * d, 128 + Math.sin(a) * d, 4 + rand() * 9, 0, Math.PI * 2);
      ctx.fill();
    }
    return new THREE.CanvasTexture(canvas);
  }

  /**
   * Ink from an octopus: each spot hides the 3×3 block of potions around it. Call with the
   * current spots whenever they change (an empty list clears the ink).
   */
  setInk(spots: Cell[]): void {
    for (const child of [...this.inkGroup.children]) this.inkGroup.remove(child);
    if (!this.inkGroup.parent) this.boardGroup.add(this.inkGroup);
    this.inkTexture ??= this.makeInkTexture();
    for (const spot of spots) {
      const splat = new THREE.Mesh(
        new THREE.PlaneGeometry(3.6 * S, 3.6 * S),
        new THREE.MeshBasicMaterial({ map: this.inkTexture, transparent: true, opacity: 0.97, depthWrite: false }),
      );
      const at = this.position(spot);
      splat.position.set(at.x, at.y, TILE_Z + 0.9);
      splat.rotation.z = ((spot.r * 7 + spot.c * 3) % 6) * 0.5;
      splat.renderOrder = 5;
      this.inkGroup.add(splat);
    }
  }

  /** Adds or removes the web on a potion to match its tile's `locked` flag. */
  private syncWeb(object: PotionObject): void {
    if (!!object.tile.locked === !!object.web) return;
    if (object.web) {
      object.body.remove(object.web);
      object.web = undefined;
      return;
    }
    this.webTexture ??= this.makeWebTexture();
    const web = new THREE.Mesh(
      new THREE.PlaneGeometry(1.0 * S, 1.0 * S),
      new THREE.MeshBasicMaterial({ map: this.webTexture, transparent: true, depthWrite: false }),
    );
    web.position.z = 0.45;
    web.renderOrder = 3;
    object.web = web;
    object.body.add(web);
  }

  private makeGlowTexture(): THREE.Texture {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 64;
    const ctx = canvas.getContext('2d')!;
    const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    gradient.addColorStop(0, 'rgba(255,255,255,1)');
    gradient.addColorStop(0.4, 'rgba(255,255,255,0.35)');
    gradient.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(canvas);
  }

  private position(cell: Cell): THREE.Vector3 {
    return new THREE.Vector3((cell.c - (this.cols - 1) / 2) * S, ((this.rows - 1) / 2 - cell.r) * S, TILE_Z);
  }

  private resize(): void {
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    // Fit the tilted board with a little margin.
    const halfHeight = (this.rows * S) / 2 + 0.6;
    const halfWidth = (this.cols * S) / 2 + 0.5;
    const tan = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const distance = Math.max(halfHeight / tan, halfWidth / (tan * this.camera.aspect));
    this.cameraBase.set(0, -0.35, distance + 1);
    this.camera.position.copy(this.cameraBase);
    this.camera.lookAt(0, -0.15, 0);
    this.camera.updateProjectionMatrix();
  }

  // --- Animation -------------------------------------------------------------------------------

  private frame(time: number): void {
    this.timer.update(time);
    const dt = Math.min(this.timer.getDelta(), 0.05);
    const now = performance.now();

    this.tweens = this.tweens.filter((tween) => {
      const t = Math.min(1, (now - tween.start) / tween.duration);
      tween.update(t);
      if (t >= 1) tween.resolve();
      return t < 1;
    });

    const seconds = now / 1000;
    for (const [, object] of this.objects) {
      this.syncWeb(object);
      const bob = Math.sin(seconds * 1.6 + object.phase) * 0.03;
      object.body.position.y = bob;
      object.body.rotation.y = Math.sin(seconds * 0.8 + object.phase) * 0.35;
      if (object.decoration) {
        object.decoration.rotation.z += dt * (object.special === 'elixir' ? 1.4 : 2.2);
        const rainbow = object.decoration.userData['rainbow'] as { color: THREE.Color }[] | undefined;
        rainbow?.forEach((m, i) => m.color.setHSL((seconds * 0.35 + object.phase + i / 3) % 1, 0.95, 0.6));
      }
      const highlighted =
        (this.hovered && this.cellOf(object) === cellKey(this.hovered)) ||
        (this.selected && this.cellOf(object) === cellKey(this.selected));
      const pulse = object.tile.id === this.hintId ? 1 + 0.18 * Math.abs(Math.sin(seconds * 4.5)) : 1;
      const target = (highlighted ? 1.12 : 1) * pulse;
      if (!object.body.userData['popping']) {
        object.body.scale.setScalar(THREE.MathUtils.lerp(object.body.scale.x, target, 0.2));
      }
    }
    if (this.hintId !== null) {
      if (!this.objects.has(this.hintId)) {
        this.clearHint();
      } else {
        const wave = Math.abs(Math.sin(seconds * 4.5));
        this.hintRing.scale.setScalar(1 + 0.25 * wave);
        (this.hintRing.material as THREE.MeshBasicMaterial).opacity = 0.35 + 0.6 * wave;
      }
    }

    this.effects.update(dt);

    this.camera.position.copy(this.cameraBase);
    if (this.shakeAmount > 0.001) {
      this.camera.position.x += (Math.random() - 0.5) * this.shakeAmount;
      this.camera.position.y += (Math.random() - 0.5) * this.shakeAmount;
      this.shakeAmount *= 0.88;
    }
    this.renderer.render(this.scene, this.camera);
  }

  private tween(duration: number, update: (t: number) => void): Promise<void> {
    return new Promise((resolve) => {
      const scaled = duration * this.speed;
      if (scaled <= 0) {
        update(1);
        resolve();
        return;
      }
      this.tweens.push({ start: performance.now(), duration: scaled, update, resolve });
    });
  }

  private wait(ms: number): Promise<void> {
    return this.tween(ms, () => undefined);
  }

  private moveTo(object: PotionObject, cell: Cell, duration: number, ease = easeOutCubic): Promise<void> {
    const from = object.root.position.clone();
    const to = this.position(cell);
    return this.tween(duration, (t) => object.root.position.lerpVectors(from, to, ease(t)));
  }

  private pop(object: PotionObject, peak: number): Promise<void> {
    object.body.userData['popping'] = true;
    const start = object.body.scale.x;
    return this.tween(280, (t) => {
      const s = t < 0.5 ? THREE.MathUtils.lerp(start, peak, easeOutBack(t * 2)) : THREE.MathUtils.lerp(peak, 1, (t - 0.5) * 2);
      object.body.scale.setScalar(Math.max(0.01, s));
    }).then(() => {
      object.body.userData['popping'] = false;
    });
  }

  private vanish(object: PotionObject): Promise<void> {
    object.body.userData['popping'] = true;
    this.effects.burst(object.root.position, object.tile.kind, object.special !== 'none' ? 2 : 1);
    const start = object.body.scale.x;
    return this.tween(220, (t) => {
      object.body.scale.setScalar(Math.max(0.01, start * (1 + 0.4 * t) * (1 - easeInQuad(t))));
      object.body.rotation.z = t * 2;
    }).then(() => {
      this.tileGroup.remove(object.root);
    });
  }

  private cellOf(object: PotionObject): string {
    const p = object.root.position;
    return cellKey({ r: Math.round((this.rows - 1) / 2 - p.y / S), c: Math.round(p.x / S + (this.cols - 1) / 2) });
  }

  // --- Input -----------------------------------------------------------------------------------

  private cellAt(event: PointerEvent): Cell | null {
    const rect = this.canvas.getBoundingClientRect();
    const pointer = new THREE.Vector2(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(pointer, this.camera);
    const hit = this.raycaster.intersectObject(this.pickPlane)[0];
    if (!hit) return null;
    const local = this.boardGroup.worldToLocal(hit.point.clone());
    const cell = { r: Math.round((this.rows - 1) / 2 - local.y / S), c: Math.round(local.x / S + (this.cols - 1) / 2) };
    return cell.r >= 0 && cell.r < this.rows && cell.c >= 0 && cell.c < this.cols ? cell : null;
  }

  private readonly onPointerDown = (event: PointerEvent) => {
    if (!this.interactive) return;
    const cell = this.cellAt(event);
    if (!cell) {
      this.clearSelection();
      return;
    }
    this.canvas.setPointerCapture?.(event.pointerId);
    if (this.selected && Board.adjacent(this.selected, cell)) {
      const from = this.selected;
      this.clearSelection();
      this.onSwap(from, cell);
      return;
    }
    this.select(cell);
    this.dragStart = { cell, x: event.clientX, y: event.clientY };
  };

  private readonly onPointerMove = (event: PointerEvent) => {
    if (event.pointerType === 'mouse') this.hovered = this.interactive ? this.cellAt(event) : null;
    if (!this.dragStart || !this.interactive) return;
    const dx = event.clientX - this.dragStart.x;
    const dy = event.clientY - this.dragStart.y;
    const threshold = this.canvas.getBoundingClientRect().width / this.cols / 3;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < threshold) return;
    const from = this.dragStart.cell;
    const to =
      Math.abs(dx) > Math.abs(dy) ? { r: from.r, c: from.c + Math.sign(dx) } : { r: from.r + Math.sign(dy), c: from.c };
    this.dragStart = null;
    this.clearSelection();
    if (to.r >= 0 && to.r < this.rows && to.c >= 0 && to.c < this.cols) this.onSwap(from, to);
  };

  private readonly onPointerUp = () => {
    this.dragStart = null;
  };

  private readonly onPointerLeave = () => {
    this.hovered = null;
    this.dragStart = null;
  };

  /** Arrow keys move a cursor; Enter or Space picks up a potion, then an arrow swaps it. */
  private readonly onKeyDown = (event: KeyboardEvent) => {
    if (!this.interactive) return;
    const directions: Record<string, [number, number]> = {
      ArrowUp: [-1, 0],
      ArrowDown: [1, 0],
      ArrowLeft: [0, -1],
      ArrowRight: [0, 1],
    };
    const direction = directions[event.key];
    if (direction) {
      event.preventDefault();
      const from = this.cursor ?? { r: Math.floor(this.rows / 2), c: Math.floor(this.cols / 2) };
      const to = {
        r: Math.min(this.rows - 1, Math.max(0, from.r + direction[0])),
        c: Math.min(this.cols - 1, Math.max(0, from.c + direction[1])),
      };
      if (this.selected && this.cursor) {
        const picked = this.selected;
        this.clearSelection();
        this.setCursor(to);
        if (Board.adjacent(picked, to)) this.onSwap(picked, to);
        return;
      }
      this.setCursor(this.cursor ? to : from);
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (!this.cursor) this.setCursor({ r: Math.floor(this.rows / 2), c: Math.floor(this.cols / 2) });
      else if (this.selected) this.clearSelection();
      else this.select(this.cursor);
    } else if (event.key === 'Escape') {
      this.clearSelection();
    }
  };

  private select(cell: Cell): void {
    this.selected = cell;
    this.selectRing.position.set(this.position(cell).x, this.position(cell).y, 0.02);
    this.selectRing.visible = true;
  }

  private clearSelection(): void {
    this.selected = null;
    this.selectRing.visible = false;
  }

  private setCursor(cell: Cell): void {
    this.cursor = cell;
    this.cursorRing.position.set(this.position(cell).x, this.position(cell).y, 0.03);
    this.cursorRing.visible = true;
  }
}
