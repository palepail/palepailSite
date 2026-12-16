import { BackgroundSpriteMetadata, TerrainChunkPlacement } from './monkeys.types';
import { MonkeysRenderContext } from './monkeys-render-context';
import * as CONST from './monkeys.constants';

export class MonkeysBackgroundRenderer {
  /** Parallax background tree instances (regenerated each game). */
  bgTreeInstances: { name: string; worldX: number; scale: number }[] = [];

  private terrainSpriteCanvas: HTMLCanvasElement | null = null;
  private terrainSpriteCtx: CanvasRenderingContext2D | null = null;
  private depthTerrainCanvas: HTMLCanvasElement | null = null;
  private depthTerrainCtx: CanvasRenderingContext2D | null = null;
  private depthPattern: CanvasPattern | null = null;
  private depthPatternKey = -1;
  private depthPatternSheet: HTMLImageElement | HTMLCanvasElement | null = null;

  constructor(private readonly rc: MonkeysRenderContext) {}

  // ─── Public API ───────────────────────────────────────────────────────────

  generateBgTreeInstances(): void {
    this.bgTreeInstances = [];
    const midInstances: { name: string; count: number; scaleMin: number; scaleMax: number }[] = [
      { name: 'tree1_background', count: 4, scaleMin: 0.55, scaleMax: 0.85 },
      { name: 'tree3_background', count: 3, scaleMin: 0.5, scaleMax: 0.8 },
    ];
    let seed = 42;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) & 0xffffffff;
      return (seed >>> 0) / 0xffffffff;
    };
    for (const group of midInstances) {
      const step = (CONST.TERRAIN_WIDTH - 200) / group.count;
      for (let i = 0; i < group.count; i++) {
        const worldX = 100 + i * step + rand() * step * 0.6 - step * 0.3;
        const scale = group.scaleMin + rand() * (group.scaleMax - group.scaleMin);
        this.bgTreeInstances.push({ name: group.name, worldX, scale });
      }
    }
    const fgStep = CONST.TERRAIN_WIDTH / 3;
    for (let i = 0; i < 2; i++) {
      const worldX = fgStep * (i + 0.6) + rand() * fgStep * 0.5;
      const scale = 0.6 + rand() * 0.25;
      this.bgTreeInstances.push({ name: 'tree2_background', worldX, scale });
    }
  }

  /** Camera y at which the backgrounds sit at their authored positions (ground at 2/3 height). */
  private static readonly REST_CAMERA_Y =
    CONST.CANVAS_HEIGHT - CONST.TERRAIN_BASE_Y_OFFSET - (CONST.CANVAS_HEIGHT * 2) / 3;

  /**
   * Vertical parallax shift for a layer. Layers drift down when the camera looks up (so the
   * horizon follows the terrain instead of floating on screen) but never rise above their
   * authored position, which would open a gap under bottom-anchored layers.
   */
  private parallaxY(cameraY: number | undefined, factor: number): number {
    if (cameraY === undefined) return 0;
    return Math.round(Math.max(0, (MonkeysBackgroundRenderer.REST_CAMERA_Y - cameraY) * factor));
  }

  /** Background sprites pre-scaled into their own canvases, keyed by sprite + size. */
  private bgTileCache = new Map<string, HTMLCanvasElement>();
  private bgTileSheet: HTMLImageElement | HTMLCanvasElement | null = null;

  /**
   * A sprite scaled to an integer size on its own canvas. Drawing these at integer positions
   * tiles seamlessly — slicing the shared sheet at fractional sizes/positions every frame bled
   * neighbouring sprite pixels and left hairline seams between tiles.
   */
  private getBgTile(
    sheet: HTMLImageElement | HTMLCanvasElement,
    sprite: BackgroundSpriteMetadata,
    width: number,
    height: number,
  ): HTMLCanvasElement {
    if (this.bgTileSheet !== sheet) {
      this.bgTileCache.clear();
      this.bgTileSheet = sheet;
    }
    const w = Math.max(1, Math.round(width));
    const h = Math.max(1, Math.round(height));
    const key = `${sprite.name}|${w}x${h}`;
    let tile = this.bgTileCache.get(key);
    if (!tile) {
      tile = document.createElement('canvas');
      tile.width = w;
      tile.height = h;
      const tctx = tile.getContext('2d');
      if (tctx) {
        tctx.imageSmoothingQuality = 'high';
        tctx.drawImage(sheet, sprite.x, sprite.y, sprite.width, sprite.height, 0, 0, w, h);
      }
      this.bgTileCache.set(key, tile);
    }
    return tile;
  }

  drawParallaxBackground(cameraX: number, cameraY?: number): void {
    const { ctx, spriteService } = this.rc;
    const sheet = spriteService.getSpritesheet(spriteService.BACKGROUND_TOOL_SPRITESHEET);
    if (!sheet) return;
    const byName = new Map(spriteService.getBackgroundSprites().map((s) => [s.name, s]));

    const sky = byName.get('sky_background');
    if (sky) this.drawBgCover(ctx, sheet, sky, 1);

    const mountain = byName.get('montain_background');
    if (mountain)
      this.drawBgCoverTiled(ctx, sheet, mountain, 1, cameraX * 0.15, this.parallaxY(cameraY, 0.15));

    const trees = byName.get('trees_background');
    if (trees)
      this.drawBgTiledBottom(ctx, sheet, trees, 1, cameraX * 0.35, this.parallaxY(cameraY, 0.35));
  }

  queueEnvironmentTrees(cameraX: number, cameraY?: number): void {
    const { spriteService, queueDraw } = this.rc;
    const sheet = spriteService.getSpritesheet(spriteService.BACKGROUND_TOOL_SPRITESHEET);
    if (!sheet) return;
    const byName = new Map(spriteService.getBackgroundSprites().map((s) => [s.name, s]));

    const midNames = ['tree1_background', 'tree3_background'];
    for (const inst of this.bgTreeInstances.filter((i) => midNames.includes(i.name))) {
      const meta = byName.get(inst.name);
      if (!meta) continue;
      const wx = inst.worldX,
        sc = inst.scale,
        off = cameraX * 0.55,
        offY = this.parallaxY(cameraY, 0.55);
      queueDraw(CONST.LAYER_ENV_TREE_MID, () => {
        this.drawBgInstance(sheet, meta, wx, off, sc, offY);
      });
    }

    for (const inst of this.bgTreeInstances.filter((i) => i.name === 'tree2_background')) {
      const meta = byName.get(inst.name);
      if (!meta) continue;
      const wx = inst.worldX,
        sc = inst.scale,
        off = cameraX * 0.8,
        offY = this.parallaxY(cameraY, 0.8);
      queueDraw(CONST.LAYER_ENV_TREE_FRONT, () => {
        this.drawBgInstance(sheet, meta, wx, off, sc, offY);
      });
    }
  }

  drawTerrain(): void {
    const { ctx, spriteService, gameService, cameraController, queueDraw } = this.rc;
    const terrainY = Math.floor(
      CONST.CANVAS_HEIGHT - CONST.TERRAIN_BASE_Y_OFFSET - cameraController.camera.y,
    );
    const startX = Math.max(0, Math.floor(cameraController.camera.x));
    const endX = Math.min(
      CONST.TERRAIN_WIDTH,
      Math.ceil(cameraController.camera.x + CONST.CANVAS_WIDTH),
    );

    if (
      !this.terrainSpriteCanvas ||
      this.terrainSpriteCanvas.width !== CONST.CANVAS_WIDTH ||
      this.terrainSpriteCanvas.height !== CONST.CANVAS_HEIGHT
    ) {
      this.terrainSpriteCanvas = document.createElement('canvas');
      this.terrainSpriteCanvas.width = CONST.CANVAS_WIDTH;
      this.terrainSpriteCanvas.height = CONST.CANVAS_HEIGHT;
      this.terrainSpriteCtx = this.terrainSpriteCanvas.getContext('2d');
    }

    const offCtx = this.terrainSpriteCtx!;
    offCtx.clearRect(0, 0, CONST.CANVAS_WIDTH, CONST.CANVAS_HEIGHT);

    const terrainSheet = spriteService.getSpritesheet(spriteService.TERRAIN_TOOL_SPRITESHEET);
    if (terrainSheet) {
      this.drawTerrainSpritePlacements(
        offCtx,
        gameService.terrainInteriorPlacements,
        terrainSheet,
        terrainY,
      );
      this.drawTerrainSpritePlacements(
        offCtx,
        gameService.terrainBottomPlacements,
        terrainSheet,
        terrainY,
      );
      this.drawTerrainSpritePlacements(
        offCtx,
        gameService.terrainChunkPlacements,
        terrainSheet,
        terrainY,
      );
    }

    offCtx.globalCompositeOperation = 'destination-out';
    offCtx.fillStyle = 'rgba(0,0,0,1)';
    this.scanlineTerrainFill(offCtx, terrainY, startX, endX, 0);
    offCtx.globalCompositeOperation = 'source-over';

    const ty = terrainY,
      sx = startX,
      ex = endX;
    const spriteCv = this.terrainSpriteCanvas!;

    queueDraw(CONST.LAYER_TERRAIN_FILL, () => {
      ctx.fillStyle = CONST.TERRAIN_COLOR;
      this.scanlineTerrainFill(ctx, ty, sx, ex, 1);
    });

    queueDraw(CONST.LAYER_TERRAIN_SPRITES, () => {
      ctx.drawImage(spriteCv, 0, 0);
    });

    this.preRenderDepthTerrainLayer(terrainY, startX, endX);
    if (this.depthTerrainCanvas && gameService.depthTerrain?.length) {
      const depthCv = this.depthTerrainCanvas;
      queueDraw(CONST.LAYER_TERRAIN_DEPTH, () => {
        ctx.drawImage(depthCv, 0, 0);
      });
    }
  }

  /** Rasterises terrain by scanline — iterates every cell row and fills contiguous spans. */
  scanlineTerrainFill(
    ctx: CanvasRenderingContext2D,
    terrainY: number,
    startX: number,
    endX: number,
    matchValue: number,
  ): void {
    const { gameService, cameraController } = this.rc;
    for (let y = 0; y < CONST.TERRAIN_STRIP_HEIGHT; y++) {
      let segmentStart = -1;
      for (let x = startX; x < endX; x++) {
        if (gameService.terrain[x]?.[y] === matchValue) {
          if (segmentStart === -1) segmentStart = x;
        } else if (segmentStart !== -1) {
          const sx = Math.floor(segmentStart - cameraController.camera.x);
          const ex = Math.floor(x - cameraController.camera.x);
          ctx.fillRect(sx, terrainY + y, ex - sx, 1);
          segmentStart = -1;
        }
      }
      if (segmentStart !== -1) {
        const sx = Math.floor(segmentStart - cameraController.camera.x);
        const ex = Math.floor(endX - cameraController.camera.x);
        ctx.fillRect(sx, terrainY + y, ex - sx, 1);
      }
    }
  }

  // ─── Private helpers ──────────────────────────────────────────────────────

  private preRenderDepthTerrainLayer(terrainY: number, startX: number, endX: number): void {
    const { spriteService, gameService, cameraController } = this.rc;
    if (!gameService.depthTerrain?.length) return;

    const sheet = spriteService.getSpritesheet(spriteService.INNER_TERRAIN_SPRITESHEET);
    if (!sheet) return;

    if (
      !this.depthTerrainCanvas ||
      this.depthTerrainCanvas.width !== CONST.CANVAS_WIDTH ||
      this.depthTerrainCanvas.height !== CONST.CANVAS_HEIGHT
    ) {
      this.depthTerrainCanvas = document.createElement('canvas');
      this.depthTerrainCanvas.width = CONST.CANVAS_WIDTH;
      this.depthTerrainCanvas.height = CONST.CANVAS_HEIGHT;
      this.depthTerrainCtx = this.depthTerrainCanvas.getContext('2d');
    }

    const dCtx = this.depthTerrainCtx!;
    dCtx.clearRect(0, 0, CONST.CANVAS_WIDTH, CONST.CANVAS_HEIGHT);

    const TILE_SIZE = 256;
    const tileIndex = gameService.innerTerrainTileIndex;
    const tileCol = tileIndex % 3;
    const tileRow = Math.floor(tileIndex / 3);
    if (
      !this.depthPattern ||
      this.depthPatternKey !== tileIndex ||
      this.depthPatternSheet !== sheet
    ) {
      // Build the repeating tile once per inner-terrain style instead of every frame.
      const tileCanvas = document.createElement('canvas');
      tileCanvas.width = TILE_SIZE;
      tileCanvas.height = TILE_SIZE;
      const tileCtx = tileCanvas.getContext('2d')!;
      tileCtx.drawImage(
        sheet,
        tileCol * TILE_SIZE,
        tileRow * TILE_SIZE,
        TILE_SIZE,
        TILE_SIZE,
        0,
        0,
        TILE_SIZE,
        TILE_SIZE,
      );
      this.depthPattern = dCtx.createPattern(tileCanvas, 'repeat');
      this.depthPatternKey = tileIndex;
      this.depthPatternSheet = sheet;
    }
    const pattern = this.depthPattern!;
    // Integer offset: a fractional pattern translation resamples the tile and shimmers/seams.
    const offsetX = -(Math.floor(cameraController.camera.x) % TILE_SIZE);
    const offsetY = terrainY % TILE_SIZE;
    dCtx.save();
    dCtx.translate(offsetX, offsetY);
    dCtx.fillStyle = pattern;
    dCtx.fillRect(
      -offsetX,
      terrainY - offsetY,
      CONST.CANVAS_WIDTH + TILE_SIZE,
      CONST.TERRAIN_STRIP_HEIGHT + TILE_SIZE,
    );
    dCtx.restore();

    dCtx.globalCompositeOperation = 'destination-out';
    dCtx.fillStyle = 'rgba(0,0,0,1)';
    const mainTerrain = gameService.terrain;
    const depthTerrain = gameService.depthTerrain;
    for (let y = 0; y < CONST.TERRAIN_STRIP_HEIGHT; y++) {
      let segStart = -1;
      for (let x = startX; x < endX; x++) {
        const inRing = (mainTerrain[x]?.[y] ?? 0) === 0 && (depthTerrain[x]?.[y] ?? 0) === 1;
        if (!inRing) {
          if (segStart === -1) segStart = x;
        } else if (segStart !== -1) {
          const sx = Math.floor(segStart - cameraController.camera.x);
          const ex = Math.floor(x - cameraController.camera.x);
          dCtx.fillRect(sx, terrainY + y, ex - sx, 1);
          segStart = -1;
        }
      }
      if (segStart !== -1) {
        const sx = Math.floor(segStart - cameraController.camera.x);
        const ex = Math.floor(endX - cameraController.camera.x);
        dCtx.fillRect(sx, terrainY + y, ex - sx, 1);
      }
    }
    dCtx.globalCompositeOperation = 'source-over';
  }

  private drawTerrainSpritePlacements(
    offCtx: CanvasRenderingContext2D,
    placements: TerrainChunkPlacement[],
    terrainSheet: HTMLCanvasElement | HTMLImageElement,
    terrainY: number,
  ): void {
    const { cameraController } = this.rc;
    for (const placement of placements) {
      const { region, x: worldX, topWorldY } = placement;
      const screenX = Math.floor(worldX - cameraController.camera.x);
      const screenY = Math.floor(terrainY + topWorldY);
      if (screenX + region.width < 0 || screenX > CONST.CANVAS_WIDTH) continue;
      offCtx.drawImage(
        terrainSheet,
        region.x,
        region.y,
        region.width,
        region.height,
        screenX,
        screenY,
        region.width,
        region.height,
      );
    }
  }

  private drawBgCover(
    ctx: CanvasRenderingContext2D,
    sheet: HTMLImageElement | HTMLCanvasElement,
    sprite: BackgroundSpriteMetadata,
    scaleMultiplier: number,
    offsetX = 0,
  ): void {
    const scaleX = CONST.CANVAS_WIDTH / sprite.width;
    const scaleY = CONST.CANVAS_HEIGHT / sprite.height;
    const scale = Math.max(scaleX, scaleY) * scaleMultiplier;
    const drawW = sprite.width * scale;
    const drawH = sprite.height * scale;
    const drawX = (CONST.CANVAS_WIDTH - drawW) / 2 - offsetX;
    const drawY = (CONST.CANVAS_HEIGHT - drawH) / 2;
    ctx.drawImage(
      sheet,
      sprite.x,
      sprite.y,
      sprite.width,
      sprite.height,
      drawX,
      drawY,
      drawW,
      drawH,
    );
  }

  private drawBgCoverTiled(
    ctx: CanvasRenderingContext2D,
    sheet: HTMLImageElement | HTMLCanvasElement,
    sprite: BackgroundSpriteMetadata,
    scaleMultiplier: number,
    offsetX = 0,
    offsetY = 0,
  ): void {
    const scaleX = CONST.CANVAS_WIDTH / sprite.width;
    const scaleY = CONST.CANVAS_HEIGHT / sprite.height;
    const scale = Math.max(scaleX, scaleY) * scaleMultiplier;
    const tile = this.getBgTile(sheet, sprite, sprite.width * scale, sprite.height * scale);
    const drawY = Math.round((CONST.CANVAS_HEIGHT - tile.height) / 2) + offsetY;
    this.drawTiledRow(ctx, tile, offsetX, drawY);
  }

  private drawBgTiledBottom(
    ctx: CanvasRenderingContext2D,
    sheet: HTMLImageElement | HTMLCanvasElement,
    sprite: BackgroundSpriteMetadata,
    scaleMultiplier: number,
    offsetX = 0,
    offsetY = 0,
  ): void {
    const tile = this.getBgTile(
      sheet,
      sprite,
      sprite.width * scaleMultiplier,
      sprite.height * scaleMultiplier,
    );
    this.drawTiledRow(ctx, tile, offsetX, CONST.CANVAS_HEIGHT - tile.height + offsetY);
  }

  /** Repeat `tile` across the canvas at whole-pixel positions so neighbouring tiles butt exactly. */
  private drawTiledRow(
    ctx: CanvasRenderingContext2D,
    tile: HTMLCanvasElement,
    offsetX: number,
    drawY: number,
  ): void {
    if (drawY >= CONST.CANVAS_HEIGHT) return;
    const w = tile.width;
    const startX = -((Math.round(offsetX) % w) + w) % w;
    for (let x = startX; x < CONST.CANVAS_WIDTH; x += w) {
      ctx.drawImage(tile, x, drawY);
    }
  }

  private drawBgInstance(
    sheet: HTMLImageElement | HTMLCanvasElement,
    sprite: BackgroundSpriteMetadata,
    worldX: number,
    parallaxOffset: number,
    scaleMultiplier: number,
    offsetY = 0,
  ): void {
    const { ctx } = this.rc;
    const tile = this.getBgTile(
      sheet,
      sprite,
      sprite.width * scaleMultiplier,
      sprite.height * scaleMultiplier,
    );
    const screenX = Math.round(worldX - parallaxOffset);
    if (screenX + tile.width < 0 || screenX > CONST.CANVAS_WIDTH) return;
    const drawY = CONST.CANVAS_HEIGHT - tile.height + offsetY;
    if (drawY >= CONST.CANVAS_HEIGHT) return;
    ctx.drawImage(tile, screenX, drawY);
  }
}
