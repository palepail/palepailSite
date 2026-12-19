import {
  AfterViewInit,
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  ElementRef,
  HostListener,
  NgZone,
  OnDestroy,
  ViewChild,
  ViewEncapsulation,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';

import {
  BattleEvent,
  BoonDef,
  GRID_H,
  GRID_W,
  GameMode,
  GhostSnapshot,
  HeroDef,
  ItemDef,
  Rot,
  Rng,
  RunState,
  STATUS_IDS,
  STATUS_INFO,
  SourceState,
  StatKey,
  Stats,
  StatusId,
  UnitBuild,
  UnitState,
} from './core/types';
import { Battle, computeStats } from './core/battle';
import { BOON_BY_ID, ENEMIES, HEROES, HERO_BY_ID, ITEM_BY_ID, SETS, SET_BY_ID } from './core/content';
import { buildEncounter, encounterPreview } from './core/content/encounters';
import {
  ECON,
  FightOutcome,
  SetProgress,
  botGhost,
  buildGhostUnit,
  buildPlayerUnit,
  CombinePlan,
  buy,
  buyCell,
  buyInto,
  combine,
  combinePlan,
  combineTargets,
  canPlace,
  canUnlockCell,
  cellCost,
  cellIndex,
  cellsOf,
  chooseBoon,
  finishFight,
  findSpot,
  isBossRound,
  itemArea,
  itemDims,
  newRun,
  nextRot,
  occupancy,
  place,
  reroll,
  rerollCost,
  sell,
  sellValue,
  setProgress,
  shapeCells,
  orientations,
  snapshot,
  stash,
  toggleFreeze,
} from './core/run';
import { LEVEL_POWER, MAX_LEVEL } from './core/forge';
import { RECIPES } from './core/content';
import { Arena, ArenaUnit } from './art/arena';
import { Audio as GameAudio, SfxName } from './art/audio';
import { IconKind, iconSvg } from './art/icons';
import './art/icon-data';
import { disposeMaterials } from './art/materials';
import { EmberwickService, Profile } from './emberwick.service';

type Screen = 'title' | 'heroes' | 'shop' | 'battle' | 'boon' | 'over';
type FightPhase = 'intro' | 'running' | 'ending' | 'result';

/** How an item's footprint is drawn. */
interface Foot {
  shaped: boolean;
  w: number;
  h: number;
  /** CSS clip-path cutting the bounding box down to the shape, or null for a rectangle. */
  clip: string | null;
  /** The outline as SVG polygon points, in cells. */
  points: string;
  /** The cell the icon sits on. */
  ix: number;
  iy: number;
}

interface Drag {
  from: 'shop' | 'pack' | 'bench';
  id: string;
  uid: number;
  key: number;
  rot: Rot;
  startX: number;
  startY: number;
  px: number;
  py: number;
  offX: number;
  offY: number;
  active: boolean;
  cellX: number;
  cellY: number;
  valid: boolean;
  over: 'grid' | 'sell' | 'bench' | 'combine' | null;
  /** Forge level of the dragged item (shop offers are ★1). */
  lvl: number;
  /** The owned item it would forge or fuse into when dropped (over === 'combine'). */
  into: number;
  cell: number;
}

type Inspect =
  | { kind: 'item'; def: ItemDef; uid: number; key: number; where: 'shop' | 'pack' | 'bench' | 'view' }
  | { kind: 'boon'; def: BoonDef }
  | { kind: 'set'; prog: SetProgress }
  | { kind: 'unit'; build: UnitBuild; stats: Stats; abilities: { name: string; text: string; cooldown: number | null }[] };

interface ResultView {
  won: boolean;
  outcome: FightOutcome;
  time: number;
  top: { name: string; kind: IconKind; id: string; amount: number; pct: number }[];
  foe: string;
}

const STAT_LABEL: Record<StatKey, string> = {
  maxHp: 'Health',
  attack: 'Attack',
  armor: 'Armor',
  haste: 'Haste',
  crit: 'Crit',
  critDmg: 'Crit damage',
  lifesteal: 'Lifesteal',
  dodge: 'Dodge',
  regen: 'Regen',
  potency: 'Potency',
  thorns: 'Thorns',
  barrier: 'Barrier',
};
const PCT_STATS: StatKey[] = ['haste', 'crit', 'critDmg', 'lifesteal', 'dodge', 'potency'];
const STAT_HELP: Record<StatKey, string> = {
  maxHp: 'How much damage you can take.',
  attack: 'Added to every attack hit.',
  armor: 'Reduces damage from attacks. 60 armor halves it.',
  haste: 'Items charge this much faster.',
  crit: 'Chance for an attack to deal +50% damage.',
  critDmg: 'Extra damage on crits.',
  lifesteal: 'Heal for this share of attack damage dealt.',
  dodge: 'Chance to avoid an attack. Caps at 60%.',
  regen: 'Health restored every second.',
  potency: 'Bonus Poison, Burn and Bleed you apply.',
  thorns: 'Thorns you start each fight with.',
  barrier: 'Barrier you start each fight with.',
};

@Component({
  selector: 'app-emberwick',
  imports: [CommonModule, FormsModule, RouterLink],
  templateUrl: './emberwick.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './emberwick.component.css',
  encapsulation: ViewEncapsulation.None,
})
export class EmberwickComponent implements AfterViewInit, OnDestroy {
  @ViewChild('stage', { static: true }) stageRef!: ElementRef<HTMLDivElement>;
  @ViewChild('canvas', { static: true }) canvasRef!: ElementRef<HTMLCanvasElement>;
  @ViewChild('floaters', { static: true }) floatersRef!: ElementRef<HTMLDivElement>;
  @ViewChild('grid') gridRef?: ElementRef<HTMLDivElement>;

  readonly GRID_W = GRID_W;
  readonly GRID_H = GRID_H;
  readonly heroes = HEROES;
  readonly sets = SETS;
  readonly statusInfo = STATUS_INFO;
  readonly statLabel = STAT_LABEL;
  readonly statHelp = STAT_HELP;
  readonly econ = ECON;
  readonly speeds = [1, 2, 4];
  readonly cellList = Array.from({ length: GRID_W * GRID_H }, (_, i) => ({ i, x: i % GRID_W, y: Math.floor(i / GRID_W) }));

  screen: Screen = 'title';
  profile: Profile;
  run: RunState | null = null;
  savedRun: RunState | null = null;
  webglError = '';
  showHelp = false;
  isFullscreen = false;

  // hero select
  pendingMode: GameMode = 'descent';
  heroIndex = 0;
  nameInput = '';

  // shop
  inspect: Inspect | null = null;
  drag: Drag | null = null;
  dragCells = new Set<number>();
  playerStats: Stats | null = null;
  setProg: SetProgress[] = [];
  nextFoes: UnitBuild[] = [];
  nextTitle = '';
  opponent: GhostSnapshot | null = null;
  opponentIsPlayer = false;
  toast = '';
  private toastTimer: ReturnType<typeof setTimeout> | null = null;

  // battle
  battle: Battle | null = null;
  fightPhase: FightPhase = 'intro';
  banner = '';
  result: ResultView | null = null;
  playerSrc = new Map<string, SourceState>();
  foeGhost: GhostSnapshot | null = null;
  foeSrc = new Map<string, SourceState>();
  private phaseTimer = 0;
  private hudClock = 0;
  private fightBoss = false;

  // game over
  newUnlocks: HeroDef[] = [];

  private arena: Arena | null = null;
  private audio = new GameAudio();
  private raf = 0;
  private last = 0;
  private resizeObs: ResizeObserver | null = null;
  private iconCache = new Map<string, SafeHtml>();
  private richCache = new Map<string, SafeHtml>();
  private abilityText = new Map<string, string>();
  private destroyed = false;

  constructor(
    private svc: EmberwickService,
    private cdr: ChangeDetectorRef,
    private zone: NgZone,
    private sanitizer: DomSanitizer,
    private host: ElementRef<HTMLElement>,
  ) {
    this.profile = this.svc.loadProfile();
    this.savedRun = this.svc.loadRun();
    this.nameInput = this.profile.name;
    for (const e of ENEMIES) for (const a of e.abilities) this.abilityText.set(`${a.id}|${a.name}`, a.text);
  }

  // -------------------------------------------------------------------------------------------
  // Lifecycle
  // -------------------------------------------------------------------------------------------

  ngAfterViewInit(): void {
    const canvas = this.canvasRef.nativeElement;
    try {
      this.arena = new Arena(canvas, { quality: this.profile.quality });
    } catch (err) {
      console.error('Emberwick: renderer failed to start', err);
      this.webglError = 'This device could not start the 3D renderer (WebGL is unavailable).';
      this.cdr.markForCheck();
      return;
    }
    this.boundCanvas = canvas;
    this.audio.setMuted(this.profile.muted);
    this.resizeObs = new ResizeObserver(() => this.fit());
    this.resizeObs.observe(this.stageRef.nativeElement);
    this.fit();
    this.arena.setMood(0);
    this.arena.setView('menu');
    this.zone.runOutsideAngular(() => {
      this.last = performance.now();
      this.raf = requestAnimationFrame(this.frame);
    });
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    this.resizeObs?.disconnect();
    this.endDrag(false);
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.arena?.dispose();
    this.arena = null;
    disposeMaterials();
    this.audio.dispose();
    if (this.run && !this.run.over) this.svc.saveRun(this.run);
  }

  private boundCanvas: HTMLCanvasElement | null = null;

  private rebindArena(): void {
    try {
      this.arena?.dispose();
      this.arena = new Arena(this.canvasRef.nativeElement, { quality: this.profile.quality });
      this.boundCanvas = this.canvasRef.nativeElement;
      this.resizeObs?.disconnect();
      this.resizeObs?.observe(this.stageRef.nativeElement);
      this.fit();
      const run = this.run;
      this.arena.setView(this.screen === 'title' ? 'menu' : this.screen === 'battle' ? 'battle' : this.screen === 'shop' || this.screen === 'boon' ? 'shop' : 'select');
      if (this.screen === 'heroes') this.arena.setShowcase(this.selectedHero.id);
      else if (run && this.screen !== 'battle') this.arena.setShowcase(run.heroId);
    } catch {
      this.arena = null;
    }
  }

  private fit(): void {
    const el = this.stageRef.nativeElement;
    const w = Math.max(1, el.clientWidth);
    const h = Math.max(1, el.clientHeight);
    this.arena?.setSize(w, h, window.devicePixelRatio || 1);
  }

  private frame = (now: number): void => {
    if (this.destroyed) return;
    this.raf = requestAnimationFrame(this.frame);
    const raw = Math.min(0.1, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    // Dev-server hot reload swaps the template (and so the canvas) under a live component.
    if (this.arena && this.canvasRef.nativeElement !== this.boundCanvas) this.rebindArena();
    const arena = this.arena;
    if (!arena) return;
    let dt = raw;
    const battle = this.battle;
    if (battle && this.screen === 'battle') {
      if (this.fightPhase === 'intro') {
        this.phaseTimer -= raw;
        if (this.phaseTimer <= 0) {
          this.fightPhase = 'running';
          this.banner = '';
          this.cdr.markForCheck();
        }
      } else if (this.fightPhase === 'running') {
        dt = raw * this.profile.speed;
        const events = battle.advance(dt);
        if (events.length) {
          arena.handleEvents(events);
          this.onBattleEvents(events);
        }
        if (battle.done) {
          this.fightPhase = 'ending';
          this.phaseTimer = 1.5;
          this.onFightDecided();
        }
        this.hudClock += raw;
        if (this.hudClock > 0.08 || events.length) {
          this.hudClock = 0;
          this.cdr.detectChanges();
        }
      } else if (this.fightPhase === 'ending') {
        this.phaseTimer -= raw;
        if (this.phaseTimer <= 0) this.showResult();
      }
    }
    arena.update(dt, raw);
    if (battle && this.screen === 'battle') this.positionPlates();
  };

  // -------------------------------------------------------------------------------------------
  // Small view helpers
  // -------------------------------------------------------------------------------------------

  icon(kind: IconKind, id: string): SafeHtml {
    const k = `${kind}:${id}`;
    let v = this.iconCache.get(k);
    if (!v) {
      v = this.sanitizer.bypassSecurityTrustHtml(iconSvg(kind, id));
      this.iconCache.set(k, v);
    }
    return v;
  }

  /** Rules text with [Keyword] markers turned into coloured spans. Content is our own static data. */
  rich(text: string): SafeHtml {
    let v = this.richCache.get(text);
    if (!v) {
      const esc = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      const html = esc.replace(/\[([^\]]+)\]/g, (_m, word: string) => {
        const id = word.toLowerCase() as StatusId;
        return STATUS_INFO[id] ? `<span class="kw kw-${id}">${word}</span>` : `<span class="kw">${word}</span>`;
      });
      v = this.sanitizer.bypassSecurityTrustHtml(html);
      this.richCache.set(text, v);
    }
    return v;
  }

  item(id: string): ItemDef {
    return ITEM_BY_ID[id];
  }
  boon(id: string): BoonDef {
    return BOON_BY_ID[id];
  }
  hero(id: string): HeroDef {
    return HERO_BY_ID[id];
  }
  setName(id: string): string {
    return SET_BY_ID[id]?.name ?? id;
  }
  setColor(id: string | undefined): string {
    return (id && SET_BY_ID[id]?.color) || '#9a8f7a';
  }
  itemAccent(def: ItemDef): string {
    return this.setColor(def.sets[0]);
  }
  dims(id: string, rot: Rot): [number, number] {
    return itemDims(id, rot);
  }

  private readonly feet = new Map<string, Foot>();

  /** How to draw an item's footprint as turned: its outline, and the cell its icon sits on. */
  foot(id: string, rot: Rot = 0): Foot {
    const [w, h] = itemDims(id, rot);
    const cells = shapeCells(id, rot);
    const key = id + ':' + w + 'x' + h + ':' + cells.map((c) => c.join(',')).join(' ');
    let foot = this.feet.get(key);
    if (foot) return foot;
    const shaped = cells.length < w * h;
    const filled = new Set(cells.map(([x, y]) => x + ',' + y));
    // Walk the outside edge clockwise: every cell side that has no neighbour is part of it.
    const next = new Map<string, [number, number]>();
    for (const [x, y] of cells) {
      if (!filled.has(x + ',' + (y - 1))) next.set(x + ',' + y, [x + 1, y]);
      if (!filled.has(x + 1 + ',' + y)) next.set(x + 1 + ',' + y, [x + 1, y + 1]);
      if (!filled.has(x + ',' + (y + 1))) next.set(x + 1 + ',' + (y + 1), [x, y + 1]);
      if (!filled.has(x - 1 + ',' + y)) next.set(x + ',' + (y + 1), [x, y]);
    }
    const pts: [number, number][] = [];
    let at: [number, number] | undefined = cells[0] ? [cells[0][0], cells[0][1]] : undefined;
    while (at && pts.length <= next.size) {
      pts.push(at);
      at = next.get(at[0] + ',' + at[1]);
      if (at && at[0] === pts[0][0] && at[1] === pts[0][1]) break;
    }
    // The icon sits on the cell nearest the middle of the shape.
    const mx = cells.reduce((s, c) => s + c[0], 0) / cells.length;
    const my = cells.reduce((s, c) => s + c[1], 0) / cells.length;
    const home = [...cells].sort((a, b) => Math.hypot(a[0] - mx, a[1] - my) - Math.hypot(b[0] - mx, b[1] - my))[0] ?? [0, 0];
    foot = {
      shaped,
      w,
      h,
      clip: shaped ? 'polygon(' + pts.map(([x, y]) => (x / w) * 100 + '% ' + (y / h) * 100 + '%').join(', ') + ')' : null,
      points: pts.map(([x, y]) => x + ',' + y).join(' '),
      ix: home[0],
      iy: home[1],
    };
    this.feet.set(key, foot);
    return foot;
  }

  /** "1×2" for a bar, "3 cells" for anything that is not a rectangle. */
  footprintText(def: ItemDef): string {
    return def.shape ? itemArea(def.id) + ' cells' : def.size[0] + '×' + def.size[1];
  }

  canTurn(id: string): boolean {
    return orientations(id).length > 1;
  }
  sellPrice(id: string, uid = -1): number {
    return sellValue(id, uid >= 0 ? this.lvlOf(uid) : 1);
  }

  // --- Forging and fusion ---------------------------------------------------------------------

  readonly maxLevel = MAX_LEVEL;

  lvlOf(uid: number): number {
    const r = this.run;
    return (r?.items.find((i) => i.uid === uid) ?? r?.bench.find((i) => i.uid === uid))?.lvl ?? 1;
  }

  stars(lvl: number): string {
    return '★'.repeat(lvl);
  }

  /** "×1.5" for a ★2 item. */
  levelPowerText(lvl: number): string {
    return `×${LEVEL_POWER[lvl - 1]}`;
  }

  /** What the inspected item could forge or fuse with right now. */
  combineOptions(id: string, uid: number, where: string): { uid: number; plan: CombinePlan; label: string }[] {
    const r = this.run;
    if (!r || (where !== 'shop' && where !== 'pack' && where !== 'bench')) return [];
    const lvl = uid >= 0 ? this.lvlOf(uid) : 1;
    return combineTargets(r, id, lvl, uid).map((t) => ({
      ...t,
      label: t.plan.kind === 'forge' ? `Forge ${this.stars(t.plan.lvl)}` : `Fuse → ${ITEM_BY_ID[t.plan.result]?.name ?? '?'}${t.plan.lvl > 1 || lvl > 1 || this.lvlOf(t.uid) > 1 ? ' ' + this.stars(t.plan.lvl) : ''}`,
    }));
  }

  /** While dragging: does the dragged item forge or fuse with this one? */
  dragCombines(it: { uid: number; id: string; lvl?: number }): boolean {
    const d = this.drag;
    return !!d?.active && d.uid !== it.uid && !!combinePlan(d.id, d.lvl, it);
  }

  /** 'forge' / 'fuse' when a shop offer combines with something owned. */
  offerCombines(id: string): 'forge' | 'fuse' | null {
    const r = this.run;
    if (!r) return null;
    const t = combineTargets(r, id, 1);
    return t.some((x) => x.plan.kind === 'forge') ? 'forge' : t.length ? 'fuse' : null;
  }

  /** Every recipe this item is part of, and every recipe that makes it. */
  recipeHints(id: string): { partner: string; result: string; makes: boolean }[] {
    const out: { partner: string; result: string; makes: boolean }[] = [];
    for (const rec of RECIPES) {
      const [a, b] = rec.parts;
      if (rec.result === id) out.push({ partner: `${ITEM_BY_ID[a]?.name} + ${ITEM_BY_ID[b]?.name}`, result: ITEM_BY_ID[id]?.name ?? id, makes: true });
      else if (a === id || b === id) {
        const other = a === id ? b : a;
        out.push({ partner: ITEM_BY_ID[other]?.name ?? other, result: ITEM_BY_ID[rec.result]?.name ?? rec.result, makes: false });
      }
    }
    return out;
  }

  /** Forge or fuse: drop `uid` (owned) or shop offer `key` onto owned item `into`. */
  combineInto(from: 'shop' | 'pack' | 'bench' | 'view', uid: number, key: number, into: number): void {
    const run = this.run;
    if (!run) return;
    const res = from === 'shop' ? buyInto(run, key, into) : combine(run, uid, into);
    if (!res.ok || !res.plan) {
      this.sfx('error');
      this.say(res.reason === 'gold' ? 'Not enough gold.' : res.reason === 'space' ? 'No room for the fused item. Make space first.' : 'Those do not combine.');
      return;
    }
    const def = ITEM_BY_ID[res.plan.result];
    this.sfx('buy');
    this.arena?.cue('coin');
    this.say(res.plan.kind === 'forge' ? `Forged ${def.name} ${this.stars(res.plan.lvl)}.` : `Fused into ${def.name}!`);
    const inPack = run.items.some((i) => i.uid === res.uid);
    this.inspect = { kind: 'item', def, uid: res.uid ?? -1, key: -1, where: inPack ? 'pack' : 'bench' };
    this.afterChange();
  }
  get rerollPrice(): number {
    return this.run ? rerollCost(this.run) : 0;
  }
  get cellPrice(): number {
    return this.run ? cellCost(this.run) : 0;
  }
  get selectedHero(): HeroDef {
    return this.heroes[this.heroIndex];
  }
  get livesArr(): boolean[] {
    const r = this.run;
    return r ? Array.from({ length: r.maxLives }, (_, i) => i < r.lives) : [];
  }
  get bossSoon(): boolean {
    return !!this.run && this.run.mode === 'descent' && isBossRound(this.run.round);
  }
  get roundLabel(): string {
    const r = this.run;
    if (!r) return '';
    return r.mode === 'arena' ? `Bout ${r.round}` : `Round ${r.round}`;
  }

  isUnlocked(h: HeroDef): boolean {
    return !h.unlock || this.profile[h.unlock.stat] >= h.unlock.value;
  }

  statRows(stats: Stats | null, all = false): { key: StatKey; label: string; value: string; help: string }[] {
    if (!stats) return [];
    const out: { key: StatKey; label: string; value: string; help: string }[] = [];
    for (const key of Object.keys(STAT_LABEL) as StatKey[]) {
      const v = stats[key];
      if (!all && !v && key !== 'maxHp' && key !== 'attack' && key !== 'armor') continue;
      const n = Math.round(v * 10) / 10;
      out.push({ key, label: STAT_LABEL[key], value: PCT_STATS.includes(key) ? `${n}%` : `${n}`, help: STAT_HELP[key] });
    }
    return out;
  }

  statBits(stats: Partial<Stats> | undefined): string[] {
    if (!stats) return [];
    return (Object.keys(stats) as StatKey[])
      .filter((k) => stats[k])
      .map((k) => `${(stats[k] ?? 0) > 0 ? '+' : ''}${stats[k]}${PCT_STATS.includes(k) ? '%' : ''} ${STAT_LABEL[k]}`);
  }

  activeStatuses(u: UnitState): { id: StatusId; n: string }[] {
    const out: { id: StatusId; n: string }[] = [];
    for (const id of STATUS_IDS) {
      const v = u.status[id];
      if (v > 0) out.push({ id, n: STATUS_INFO[id].mode === 'duration' ? `${Math.ceil(v)}s` : `${Math.round(v)}` });
    }
    return out;
  }

  cooldownSources(u: UnitState): SourceState[] {
    return u.sources.filter((s) => !!s.source.cooldown && s.source.type !== 'item');
  }

  srcIcon(s: SourceState): SafeHtml {
    const t = s.source.type;
    return this.icon(t === 'hero' ? 'ui' : t === 'ability' ? 'ability' : (t as IconKind), t === 'hero' ? 'hero' : s.source.id);
  }

  chargeOf(map: Map<string, SourceState>, uid: number): number {
    const s = map.get(`item:${uid}`);
    return s && s.source.cooldown ? Math.min(1, s.charge / s.source.cooldown) : -1;
  }

  trackUid = (_: number, it: { uid: number }) => it.uid;

  private say(msg: string): void {
    this.toast = msg;
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      this.toast = '';
      this.cdr.markForCheck();
    }, 2200);
    this.cdr.markForCheck();
  }

  sfx(name: SfxName, intensity?: number, pan?: number): void {
    this.audio.play(name, { intensity, pan });
  }

  // -------------------------------------------------------------------------------------------
  // Title / settings
  // -------------------------------------------------------------------------------------------

  private wake(): void {
    this.audio.resume();
    this.audio.setMood(0);
  }

  toTitle(): void {
    this.wake();
    this.sfx('click');
    if (this.run && !this.run.over) this.svc.saveRun(this.run);
    this.savedRun = this.svc.loadRun();
    this.run = null;
    this.battle = null;
    this.result = null;
    this.inspect = null;
    this.screen = 'title';
    this.arena?.clearUnits();
    this.arena?.setShowcase(null);
    this.arena?.setMood(0);
    this.arena?.setView('menu');
    this.audio.setTension(false);
    this.audio.setMood(0);
  }

  pickMode(mode: GameMode): void {
    this.wake();
    this.sfx('click');
    this.pendingMode = mode;
    const last = this.heroes.findIndex((h) => h.id === this.profile.lastHero && this.isUnlocked(h));
    this.heroIndex = last >= 0 ? last : 0;
    this.screen = 'heroes';
    this.arena?.setView('select');
    this.arena?.setShowcase(this.selectedHero.id);
  }

  continueRun(): void {
    this.wake();
    if (!this.savedRun) return;
    this.sfx('click');
    this.run = this.savedRun;
    this.savedRun = null;
    if (this.run.boonChoices.length) {
      this.screen = 'boon';
      this.arena?.setShowcase(this.run.heroId);
      this.arena?.setView('shop');
    } else this.enterShop();
  }

  /** Any touch re-opens the sound: iOS silences it after a call, a screen lock or another app. */
  touchWake(): void {
    this.audio.resume();
  }

  toggleMute(): void {
    this.profile.muted = !this.profile.muted;
    this.audio.resume();
    this.audio.setMuted(this.profile.muted);
    this.svc.saveProfile(this.profile);
  }

  toggleQuality(): void {
    this.profile.quality = this.profile.quality === 'high' ? 'low' : 'high';
    this.arena?.setQuality(this.profile.quality);
    this.svc.saveProfile(this.profile);
    this.fit();
  }

  setSpeed(s: number): void {
    this.profile.speed = s;
    this.svc.saveProfile(this.profile);
    this.sfx('click');
  }

  toggleFullscreen(): void {
    const el = this.host.nativeElement.querySelector('.ew') as HTMLElement | null;
    if (!el) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else void el.requestFullscreen?.()?.catch(() => undefined);
  }

  @HostListener('document:fullscreenchange')
  onFullscreenChange(): void {
    this.isFullscreen = !!document.fullscreenElement;
    this.cdr.markForCheck();
  }

  // -------------------------------------------------------------------------------------------
  // Hero select
  // -------------------------------------------------------------------------------------------

  chooseHero(i: number): void {
    this.heroIndex = i;
    this.sfx('heroPick');
    this.arena?.setShowcase(this.selectedHero.id);
  }

  beginRun(): void {
    const hero = this.selectedHero;
    if (!this.isUnlocked(hero)) {
      this.sfx('error');
      return;
    }
    this.profile.name = this.nameInput.trim().slice(0, 16);
    this.profile.lastHero = hero.id;
    this.profile.runs++;
    this.svc.saveProfile(this.profile);
    const seed = (Math.random() * 0xffffffff) >>> 0;
    this.run = newRun(this.pendingMode, hero.id, this.profile.name || hero.name, seed);
    this.sfx('roundStart');
    this.enterShop();
    if (!this.profile.seenHelp) {
      this.showHelp = true;
      this.profile.seenHelp = true;
      this.svc.saveProfile(this.profile);
    }
  }

  // -------------------------------------------------------------------------------------------
  // Shop
  // -------------------------------------------------------------------------------------------

  private encounterSeed(run: RunState): number {
    return (run.seed ^ Math.imul(run.round, 0x27d4eb2f)) >>> 0;
  }

  private enterShop(): void {
    const run = this.run;
    if (!run) return;
    this.screen = 'shop';
    this.battle = null;
    this.result = null;
    this.inspect = null;
    this.banner = '';
    this.arena?.clearUnits();
    this.arena?.setMood(0);
    this.arena?.setShowcase(run.heroId);
    this.arena?.setView('shop');
    this.audio.setTension(false);
    this.audio.setMood(0);
    this.refreshBuild();
    if (run.mode === 'descent') {
      this.nextFoes = buildEncounter(run.round, new Rng(this.encounterSeed(run)));
      this.nextTitle = encounterPreview(run.round);
      this.opponent = null;
    } else {
      this.nextFoes = [];
      this.nextTitle = 'A rival at the same fire';
      void this.findOpponent(run);
    }
    this.svc.saveRun(run);
    this.cdr.markForCheck();
  }

  private async findOpponent(run: RunState): Promise<void> {
    const round = run.round;
    this.opponent = null;
    this.opponentIsPlayer = false;
    const ghosts = await this.svc.fetchGhosts(round);
    if (this.run !== run || run.round !== round || this.screen !== 'shop') return;
    if (ghosts.length) {
      this.opponent = ghosts[Math.floor(Math.random() * ghosts.length)];
      this.opponentIsPlayer = true;
    } else {
      this.opponent = this.makeBot(run);
    }
    this.cdr.markForCheck();
  }

  private makeBot(run: RunState): GhostSnapshot {
    // Bots get sharper as the player racks up wins.
    const skill = Math.min(0.9, 0.45 + run.wins * 0.05);
    return botGhost(run.round, (run.seed ^ Math.imul(run.round, 0x165667b1)) >>> 0, skill);
  }

  private refreshBuild(): void {
    const run = this.run;
    if (!run) return;
    this.playerStats = computeStats(buildPlayerUnit(run));
    this.setProg = setProgress(run.items.map((i) => i.id));
  }

  private afterChange(): void {
    this.refreshBuild();
    if (this.run) this.svc.saveRun(this.run);
    this.cdr.markForCheck();
  }

  cellState(i: number, x: number, y: number): 'open' | 'buy' | 'locked' {
    const run = this.run;
    if (!run) return 'locked';
    if (run.cells[i]) return 'open';
    return canUnlockCell(run, x, y) ? 'buy' : 'locked';
  }

  clickCell(x: number, y: number): void {
    const run = this.run;
    if (!run || this.drag?.active) return;
    if (run.cells[cellIndex(x, y)] || !canUnlockCell(run, x, y)) return;
    if (run.gold < cellCost(run)) {
      this.sfx('error');
      this.say('Not enough gold for more room.');
      return;
    }
    buyCell(run, x, y);
    this.sfx('unlockCell');
    this.afterChange();
  }

  doReroll(): void {
    const run = this.run;
    if (!run) return;
    if (!reroll(run)) {
      this.sfx('error');
      this.say('Not enough gold to reroll.');
      return;
    }
    this.sfx('reroll');
    if (this.inspect?.kind === 'item' && this.inspect.where === 'shop') this.inspect = null;
    this.afterChange();
  }

  freeze(key: number): void {
    if (!this.run) return;
    toggleFreeze(this.run, key);
    this.sfx('freeze');
    this.afterChange();
  }

  buyOffer(key: number, at?: { x: number; y: number; rot: Rot }, toBench = false): void {
    const run = this.run;
    if (!run) return;
    const res = buy(run, key, at, toBench);
    if (!res.ok) {
      this.sfx('error');
      this.say(
        res.reason === 'gold'
          ? 'Not enough gold.'
          : res.reason === 'space'
            ? toBench
              ? 'The bench is full.'
              : 'No room. Buy backpack space or sell something.'
            : 'Already sold.',
      );
      return;
    }
    this.sfx('buy');
    this.arena?.cue('coin');
    if (!res.placed && !toBench) this.say('No room in the backpack: it waits on the bench.');
    const offer = run.shop.find((o) => o.key === key);
    if (offer) this.inspect = { kind: 'item', def: ITEM_BY_ID[offer.id], uid: res.uid, key: -1, where: res.placed ? 'pack' : 'bench' };
    this.afterChange();
  }

  sellItem(uid: number): void {
    const run = this.run;
    if (!run) return;
    if (run.items.length + run.bench.length <= 1) {
      this.sfx('error');
      this.say('You cannot sell your last item.');
      return;
    }
    if (sell(run, uid)) {
      this.sfx('sell');
      this.inspect = null;
      this.afterChange();
    }
  }

  rotateItem(uid: number): void {
    const run = this.run;
    const it = run?.items.find((i) => i.uid === uid);
    if (!run || !it) return;
    const turned = nextRot(it.id, it.rot);
    if (place(run, uid, it.x, it.y, turned)) {
      this.sfx('rotate');
      this.afterChange();
      return;
    }
    // Try anywhere else in the next orientation.
    const saved = { ...it };
    run.items = run.items.filter((i) => i.uid !== uid);
    let done = false;
    for (let y = 0; y < GRID_H && !done; y++)
      for (let x = 0; x < GRID_W && !done; x++)
        if (canPlace(run, saved.id, x, y, turned)) {
          run.items.push({ ...saved, x, y, rot: turned });
          done = true;
        }
    if (!done) {
      run.items.push(saved);
      this.sfx('error');
      this.say('No room to turn it.');
    } else this.sfx('rotate');
    this.afterChange();
  }

  stashItem(uid: number): void {
    if (!this.run) return;
    if (stash(this.run, uid)) {
      this.sfx('place');
      if (this.inspect?.kind === 'item') this.inspect = { ...this.inspect, where: 'bench' };
      this.afterChange();
    } else {
      this.sfx('error');
      this.say('The bench is full.');
    }
  }

  autoPlace(uid: number): void {
    const run = this.run;
    const b = run?.bench.find((i) => i.uid === uid);
    if (!run || !b) return;
    const spot = findSpot(run, b.id);
    if (spot && place(run, uid, spot.x, spot.y, spot.rot)) {
      this.sfx('place');
      if (this.inspect?.kind === 'item') this.inspect = { ...this.inspect, where: 'pack' };
      this.afterChange();
    } else {
      this.sfx('error');
      this.say('No room. Buy backpack space or rearrange.');
    }
  }

  inspectItem(id: string, where: 'shop' | 'pack' | 'bench' | 'view', uid = -1, key = -1): void {
    const def = ITEM_BY_ID[id];
    if (def) this.inspect = { kind: 'item', def, uid, key, where };
  }

  inspectBoon(id: string): void {
    const def = BOON_BY_ID[id];
    if (def) this.inspect = { kind: 'boon', def };
  }

  inspectSet(prog: SetProgress): void {
    this.inspect = { kind: 'set', prog };
  }

  inspectSetById(id: string): void {
    const set = SET_BY_ID[id];
    if (!set || !this.run) return;
    const found = this.setProg.find((p) => p.set.id === id);
    this.inspect = { kind: 'set', prog: found ?? { set, count: 0, reached: 0, next: set.tiers[0]?.count ?? null } };
  }

  inspectUnit(build: UnitBuild): void {
    const abilities = build.sources
      .filter((s) => s.type === 'ability' || s.type === 'hero')
      .map((s) => ({
        name: s.name,
        text: s.type === 'hero' ? (HERO_BY_ID[s.id]?.passive.text ?? '') : (this.abilityText.get(`${s.id}|${s.name}`) ?? ''),
        cooldown: s.cooldown ?? null,
      }));
    this.inspect = { kind: 'unit', build, stats: computeStats(build), abilities };
  }

  inspectOpponent(): void {
    if (this.opponent) this.inspectUnit(buildGhostUnit(this.opponent, this.run?.round));
  }

  offerPrice(key: number): number {
    return this.run?.shop.find((o) => o.key === key)?.price ?? 0;
  }
  offerFrozen(key: number): boolean {
    return !!this.run?.shop.find((o) => o.key === key)?.frozen;
  }

  // ---- drag & drop ---------------------------------------------------------------------------

  private cellPx(): number {
    const g = this.gridRef?.nativeElement;
    return g ? g.getBoundingClientRect().width / GRID_W : 48;
  }

  dragStart(ev: PointerEvent, from: Drag['from'], id: string, uid: number, key: number, rot: Rot): void {
    if (ev.button !== 0 || this.screen !== 'shop') return;
    this.audio.resume();
    const cell = this.cellPx();
    const el = ev.currentTarget as HTMLElement;
    const rect = el.getBoundingClientRect();
    const fromPack = from === 'pack';
    this.drag = {
      from,
      id,
      uid,
      key,
      rot,
      startX: ev.clientX,
      startY: ev.clientY,
      px: ev.clientX,
      py: ev.clientY,
      offX: fromPack ? ev.clientX - rect.left : cell / 2,
      offY: fromPack ? ev.clientY - rect.top : cell / 2,
      active: false,
      cellX: -1,
      cellY: -1,
      valid: false,
      over: null,
      lvl: uid >= 0 ? this.lvlOf(uid) : 1,
      into: -1,
      cell,
    };
    document.addEventListener('pointermove', this.onDragMove);
    document.addEventListener('pointerup', this.onDragUp);
    document.addEventListener('pointercancel', this.onDragCancel);
    ev.preventDefault();
  }

  private onDragMove = (ev: PointerEvent): void => {
    const d = this.drag;
    if (!d) return;
    d.px = ev.clientX;
    d.py = ev.clientY;
    if (!d.active) {
      if (Math.hypot(d.px - d.startX, d.py - d.startY) < 6) return;
      d.active = true;
    }
    this.updateDragTarget();
    this.cdr.detectChanges();
  };

  private updateDragTarget(): void {
    const d = this.drag;
    const run = this.run;
    const grid = this.gridRef?.nativeElement;
    this.dragCells.clear();
    if (!d || !run || !grid) return;
    const rect = grid.getBoundingClientRect();
    d.cell = rect.width / GRID_W;
    d.over = null;
    d.valid = false;
    const [w, h] = itemDims(d.id, d.rot);
    const gx = Math.round((d.px - d.offX - rect.left) / d.cell);
    const gy = Math.round((d.py - d.offY - rect.top) / d.cell);
    const under = document.elementFromPoint(d.px, d.py) as HTMLElement | null;
    const zone = under?.closest('[data-drop]')?.getAttribute('data-drop');
    // The backpack catches drops half a cell outside its edge, but never over the bench or the
    // sell box, which sit right beside it.
    const m = zone ? 0 : d.cell * 0.5;
    const inside = d.px >= rect.left - m && d.px <= rect.right + m && d.py >= rect.top - m && d.py <= rect.bottom + m;
    if (inside) {
      // Over an item it forges or fuses with: combine instead of placing.
      const px = Math.floor((d.px - rect.left) / d.cell);
      const py = Math.floor((d.py - rect.top) / d.cell);
      const hit = px >= 0 && py >= 0 && px < GRID_W && py < GRID_H ? occupancy(run.items).get(cellIndex(px, py)) : undefined;
      const target = hit !== undefined && hit !== d.uid ? run.items.find((i) => i.uid === hit) : undefined;
      if (target && combinePlan(d.id, d.lvl, target)) {
        d.over = 'combine';
        d.into = target.uid;
        d.valid = d.from !== 'shop' || run.gold >= this.offerPrice(d.key);
        for (const c of cellsOf(target)) this.dragCells.add(c);
        return;
      }
      d.over = 'grid';
      d.cellX = Math.max(0, Math.min(GRID_W - w, gx));
      d.cellY = Math.max(0, Math.min(GRID_H - h, gy));
      d.valid = canPlace(run, d.id, d.cellX, d.cellY, d.rot, d.from === 'pack' ? d.uid : -1);
      if (d.valid && d.from === 'shop') d.valid = run.gold >= this.offerPrice(d.key);
      for (const c of cellsOf({ id: d.id, x: d.cellX, y: d.cellY, rot: d.rot })) this.dragCells.add(c);
      return;
    }
    const benchUid = Number(under?.closest('[data-uid]')?.getAttribute('data-uid') ?? NaN);
    const benched = run.bench.find((b) => b.uid === benchUid);
    if (benched && benched.uid !== d.uid && combinePlan(d.id, d.lvl, benched)) {
      d.over = 'combine';
      d.into = benched.uid;
      d.valid = d.from !== 'shop' || run.gold >= this.offerPrice(d.key);
      return;
    }
    if (zone === 'sell' && d.from !== 'shop') d.over = 'sell';
    else if (zone === 'bench' && d.from !== 'bench') {
      // From the backpack: set it aside. From the shop: buy it straight onto the bench.
      d.over = 'bench';
      d.valid = d.from !== 'shop' || run.gold >= this.offerPrice(d.key);
    }
  }

  private onDragUp = (): void => {
    const d = this.drag;
    const run = this.run;
    if (!d || !run) return this.endDrag(true);
    if (!d.active) {
      // A click: inspect.
      this.sfx('click');
      this.inspectItem(d.id, d.from, d.uid, d.key);
      return this.endDrag(true);
    }
    if (d.over === 'combine') {
      if (d.valid) this.combineInto(d.from, d.uid, d.key, d.into);
      else {
        this.sfx('error');
        this.say('Not enough gold.');
      }
      return this.endDrag(true);
    }
    if (d.over === 'grid' && d.valid) {
      const at = { x: d.cellX, y: d.cellY, rot: d.rot };
      if (d.from === 'shop') this.buyOffer(d.key, at);
      else if (place(run, d.uid, at.x, at.y, at.rot)) {
        this.sfx('place');
        this.inspectItem(d.id, 'pack', d.uid, -1);
        this.afterChange();
      }
    } else if (d.over === 'grid') {
      this.sfx('error');
      if (d.from === 'shop' && run.gold < this.offerPrice(d.key)) this.say('Not enough gold.');
    } else if (d.over === 'sell') this.sellItem(d.uid);
    else if (d.over === 'bench') {
      if (d.from === 'shop') this.buyOffer(d.key, undefined, true);
      else this.stashItem(d.uid);
    }
    this.endDrag(true);
  };

  private onDragCancel = (): void => this.endDrag(true);

  /** Gold for the item being dragged, if it is one of yours (shop offers cannot be sold). */
  get dragSellValue(): number | null {
    const d = this.drag;
    return d && d.active && d.from !== 'shop' ? sellValue(d.id, d.lvl) : null;
  }

  private endDrag(refresh: boolean): void {
    document.removeEventListener('pointermove', this.onDragMove);
    document.removeEventListener('pointerup', this.onDragUp);
    document.removeEventListener('pointercancel', this.onDragCancel);
    this.drag = null;
    this.dragCells.clear();
    if (refresh && !this.destroyed) this.cdr.detectChanges();
  }

  rotateDrag(): void {
    const d = this.drag;
    if (!d || !d.active) return;
    if (!ITEM_BY_ID[d.id] || !this.canTurn(d.id)) return;
    d.rot = nextRot(d.id, d.rot);
    d.offX = d.cell / 2;
    d.offY = d.cell / 2;
    this.sfx('rotate');
    this.updateDragTarget();
    this.cdr.detectChanges();
  }

  @HostListener('document:keydown', ['$event'])
  onKey(ev: KeyboardEvent): void {
    const tag = (ev.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    if (ev.key === 'r' || ev.key === 'R') {
      if (this.drag?.active) this.rotateDrag();
      else if (this.screen === 'shop' && this.inspect?.kind === 'item' && this.inspect.where === 'pack') this.rotateItem(this.inspect.uid);
    } else if (ev.key === 'Escape') {
      if (this.showHelp) this.showHelp = false;
      else this.inspect = null;
    }
  }

  onContext(ev: Event): void {
    if (this.drag?.active) {
      ev.preventDefault();
      this.rotateDrag();
    }
  }

  // -------------------------------------------------------------------------------------------
  // Battle
  // -------------------------------------------------------------------------------------------

  private moodFor(round: number): 1 | 2 | 3 | 4 {
    return Math.min(4, Math.max(1, Math.ceil(round / 5))) as 1 | 2 | 3 | 4;
  }

  startFight(): void {
    const run = this.run;
    const arena = this.arena;
    if (!run || !arena || this.screen !== 'shop') return;
    if (!run.items.length) {
      this.sfx('error');
      this.say('Put at least one item in your backpack.');
      return;
    }
    this.endDrag(false);
    this.wake();
    const player = buildPlayerUnit(run);
    let foes: UnitBuild[];
    this.foeGhost = null;
    if (run.mode === 'descent') {
      foes = this.nextFoes.length ? this.nextFoes : buildEncounter(run.round, new Rng(this.encounterSeed(run)));
    } else {
      const ghost = this.opponent ?? this.makeBot(run);
      this.opponentIsPlayer = this.opponent ? this.opponentIsPlayer : false;
      this.foeGhost = ghost;
      foes = [buildGhostUnit(ghost, run.round)];
    }
    // Leave this build behind for someone else to fight.
    void this.svc.publishGhost(snapshot(run));

    const seed = (run.seed ^ Math.imul(run.round, 0x9e3779b1) ^ Math.imul(run.losses + 1, 0x85ebca6b) ^ Math.imul(run.wins + 1, 0xc2b2ae35)) >>> 0;
    const battle = new Battle([player], foes, seed);
    this.battle = battle;
    this.playerSrc = new Map(battle.units[0].sources.map((s) => [s.source.key, s]));
    const foe0 = battle.units.find((u) => u.side === 1);
    this.foeSrc = new Map((foe0?.sources ?? []).map((s) => [s.source.key, s]));
    this.fightBoss = foes.some((f) => f.boss);
    this.result = null;
    this.inspect = null;
    this.screen = 'battle';
    this.fightPhase = 'intro';
    this.phaseTimer = this.fightBoss ? 2.4 : 1.1;
    this.banner = this.fightBoss ? foes.find((f) => f.boss)?.name ?? 'Boss' : run.mode === 'arena' ? `${foes[0].name}` : this.nextTitle;
    const mood = this.moodFor(run.round);
    arena.setMood(mood);
    arena.setShowcase(null);
    arena.setView('battle');
    const units: ArenaUnit[] = battle.units.map((u) => ({ uid: u.uid, side: u.side, index: u.index, visual: u.build.visual, name: u.build.name, boss: u.build.boss }));
    arena.setUnits(units);
    if (this.fightBoss) arena.cue('boss');
    this.audio.setMood(mood);
    this.audio.setTension(true);
    this.sfx(this.fightBoss ? 'bossIntro' : 'roundStart');
    this.floatersRef.nativeElement.replaceChildren();
    this.cdr.markForCheck();
  }

  skipFight(): void {
    const battle = this.battle;
    if (!battle || this.fightPhase === 'result') return;
    let guard = 0;
    const tail: BattleEvent[] = [];
    while (!battle.done && guard++ < 5000) for (const e of battle.step()) if (e.e === 'death' || e.e === 'end') tail.push(e);
    this.arena?.handleEvents(tail);
    if (this.fightPhase !== 'ending') this.onFightDecided();
    this.fightPhase = 'ending';
    this.phaseTimer = 0.6;
  }

  private panOf(uid: number): number {
    return uid < 10 ? -0.35 : 0.35;
  }

  private onBattleEvents(events: BattleEvent[]): void {
    for (const ev of events) {
      switch (ev.e) {
        case 'use':
          this.sfx(ev.attack ? 'attack' : 'cast', 0.5, this.panOf(ev.uid));
          this.flashSource(ev.uid, ev.sourceKey);
          break;
        case 'proc':
          this.flashSource(ev.uid, ev.sourceKey);
          break;
        case 'damage': {
          if (ev.amount <= 0 && ev.absorbed <= 0) break;
          const unit = this.battle?.units.find((u) => u.uid === ev.uid);
          const rel = unit ? Math.min(1, (ev.amount + ev.absorbed) / Math.max(1, unit.stats.maxHp * 0.2)) : 0.5;
          const kind = ev.kind;
          if (kind === 'attack' || kind === 'proc' || kind === 'pure' || kind === 'thorns') {
            this.sfx(ev.crit ? 'crit' : ev.amount <= 0 ? 'barrier' : 'hit', rel, this.panOf(ev.uid));
          } else if (kind === 'fatigue') {
            // one sound for the whole table, from the fatigue event
          } else this.sfx(kind, rel, this.panOf(ev.uid));
          if (ev.amount > 0) this.floater(ev.uid, `${ev.amount}`, ev.crit ? 'crit' : kind, rel);
          else this.floater(ev.uid, 'blocked', 'barrier', 0.2);
          break;
        }
        case 'miss':
          this.sfx('miss', 0.5, this.panOf(ev.uid));
          this.floater(ev.uid, ev.reason === 'blind' ? 'miss' : 'dodge', 'miss', 0.3);
          break;
        case 'heal':
          if (ev.amount > 0) {
            this.sfx('heal', 0.4, this.panOf(ev.uid));
            this.floater(ev.uid, `+${ev.amount}`, 'heal', 0.3);
          }
          break;
        case 'status':
          if (ev.delta > 0) this.sfx(ev.status, 0.4, this.panOf(ev.uid));
          break;
        case 'death': {
          const u = this.battle?.units.find((x) => x.uid === ev.uid);
          this.sfx(u?.build.boss ? 'bossDeath' : 'death', 0.8, this.panOf(ev.uid));
          break;
        }
        case 'saved':
          this.sfx('saved', 1, this.panOf(ev.uid));
          this.floater(ev.uid, 'not yet', 'saved', 1);
          break;
        case 'fatigue':
          this.sfx('fatigue');
          if (ev.level !== 1) break; // announced once, when it begins
          this.banner = 'Sudden death';
          setTimeout(() => {
            if (this.banner === 'Sudden death') {
              this.banner = '';
              this.cdr.markForCheck();
            }
          }, 1400);
          break;
        default:
          break;
      }
    }
  }

  private flashSource(uid: number, key: string): void {
    const el = document.getElementById(`ew-src-${uid}-${key}`);
    if (!el) return;
    el.classList.remove('fire');
    void el.offsetWidth;
    el.classList.add('fire');
  }

  private floater(uid: number, text: string, kind: string, weight: number): void {
    const box = this.floatersRef.nativeElement;
    if (box.childElementCount > 45) box.firstElementChild?.remove();
    const pos = this.arena?.screenPos(uid, 'chest');
    if (!pos) return;
    const el = document.createElement('span');
    el.className = `ew-float f-${kind}`;
    el.textContent = text;
    const jx = (Math.random() - 0.5) * 60;
    const jy = (Math.random() - 0.5) * 30;
    el.style.left = `${pos.x + jx}px`;
    el.style.top = `${pos.y + jy - 20}px`;
    el.style.fontSize = `${(1 + Math.min(1, weight) * 0.9).toFixed(2)}em`;
    el.addEventListener('animationend', () => el.remove(), { once: true });
    box.appendChild(el);
  }

  private positionPlates(): void {
    const battle = this.battle;
    const arena = this.arena;
    if (!battle || !arena) return;
    for (const u of battle.units) {
      const el = document.getElementById(`ew-plate-${u.uid}`);
      if (!el) continue;
      const p = arena.screenPos(u.uid, 'head');
      if (!p) {
        el.style.opacity = '0';
        continue;
      }
      el.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) translate(-50%, -100%)`;
      el.style.opacity = u.alive ? '1' : '0';
    }
  }

  private onFightDecided(): void {
    const battle = this.battle;
    if (!battle) return;
    const won = battle.winner === 0;
    this.arena?.cue(won ? 'victory' : 'defeat');
    this.audio.setTension(false);
    this.sfx(won ? 'victory' : 'defeat');
  }

  private showResult(): void {
    const battle = this.battle;
    const run = this.run;
    if (!battle || !run || this.fightPhase === 'result') return;
    this.fightPhase = 'result';
    const res = battle.result();
    const won = res.winner === 0;
    const mode = run.mode;
    const roundFought = run.round;
    const before = this.heroes.filter((h) => this.isUnlocked(h)).map((h) => h.id);
    const outcome = finishFight(run, won, res.bonusGold);

    // Lifetime progress.
    const p = this.profile;
    if (mode === 'descent') {
      if (won) p.bestRound = Math.max(p.bestRound, roundFought);
      if (won && outcome.boss) p.bossKills++;
    } else {
      if (won) p.pvpWins++;
      p.bestArenaWins = Math.max(p.bestArenaWins, run.wins);
    }
    this.svc.saveProfile(p);
    this.newUnlocks = this.heroes.filter((h) => this.isUnlocked(h) && !before.includes(h.id));

    // What did the work?
    const me = battle.units[0];
    const rows: ResultView['top'] = [];
    let total = 0;
    for (const key of Object.keys(res.damageBySource)) {
      const [uidStr, ...rest] = key.split(':');
      if (Number(uidStr) !== me.uid) continue;
      const srcKey = rest.join(':');
      const src = me.sources.find((s) => s.source.key === srcKey)?.source;
      const amount = Math.round(res.damageBySource[key]);
      if (!src || amount <= 0) continue;
      total += amount;
      const kind: IconKind = src.type === 'hero' ? 'ui' : src.type === 'ability' ? 'ability' : src.type;
      rows.push({ name: src.name, kind, id: src.type === 'hero' ? 'hero' : src.id, amount, pct: 0 });
    }
    rows.sort((a, b) => b.amount - a.amount);
    const top = rows.slice(0, 5);
    const max = top[0]?.amount ?? 1;
    for (const r of top) r.pct = Math.round((r.amount / max) * 100);
    void total;

    this.result = { won, outcome, time: Math.round(res.time * 10) / 10, top, foe: battle.units.find((u) => u.side === 1)?.build.name ?? '' };
    if (outcome.runOver) this.sfx(outcome.victory ? 'runWon' : 'runLost');
    else if (outcome.gold > 0) this.sfx('coin');
    this.svc.saveRun(run);
    this.cdr.detectChanges();
  }

  afterResult(): void {
    const run = this.run;
    if (!run) return;
    this.sfx('click');
    if (run.over) {
      this.screen = 'over';
      this.battle = null;
      this.arena?.clearUnits();
      this.arena?.setShowcase(run.heroId);
      this.arena?.setView('select');
      this.arena?.setMood(0);
      this.audio.setMood(0);
      this.svc.saveRun(null);
      return;
    }
    if (run.boonChoices.length) {
      this.screen = 'boon';
      this.battle = null;
      this.arena?.clearUnits();
      this.arena?.setShowcase(run.heroId);
      this.arena?.setView('shop');
      this.arena?.setMood(0);
      this.audio.setMood(0);
      this.sfx('boon');
      return;
    }
    this.enterShop();
  }

  takeBoon(id: string): void {
    if (!this.run) return;
    if (chooseBoon(this.run, id)) {
      this.sfx('boon');
      this.arena?.cue('victory');
      this.enterShop();
    }
  }

  abandon(): void {
    const run = this.run;
    if (!run) return;
    run.over = true;
    this.svc.saveRun(null);
    this.savedRun = null;
    this.newUnlocks = [];
    this.screen = 'over';
    this.battle = null;
    this.result = null;
    this.arena?.clearUnits();
    this.arena?.setShowcase(run.heroId);
    this.arena?.setView('select');
    this.sfx('runLost');
  }

  /** After clearing the last room: stop here with the win instead of going endless. */
  retire(): void {
    const run = this.run;
    if (!run) return;
    run.over = true;
    this.afterResult();
  }

  playerBuildForInspect(): UnitBuild {
    return buildPlayerUnit(this.run as RunState);
  }

  roundLabelFor(res: ResultView): string {
    const r = this.run;
    if (!r) return '';
    // finishFight has already moved the counter on after a win (and always in the arena).
    const fought = res.won || r.mode === 'arena' ? r.round - (r.over ? 0 : 1) : r.round;
    return `${r.mode === 'arena' ? 'Bout' : 'Round'} ${Math.max(1, fought)}`;
  }

  readonly statusList = STATUS_IDS.map((id) => STATUS_INFO[id]);

  get overTitle(): string {
    const r = this.run;
    if (!r) return '';
    if (r.mode === 'arena') return r.victory ? 'The fire is yours' : 'Outshone';
    return r.victory ? 'The Wick is lit to its end' : 'The flame goes out';
  }

  get overLine(): string {
    const r = this.run;
    if (!r) return '';
    if (r.mode === 'arena') return `${r.wins} win${r.wins === 1 ? '' : 's'}, ${r.losses} loss${r.losses === 1 ? '' : 'es'} at the fire.`;
    const cleared = r.round - (r.over && !r.victory ? 1 : 1);
    return r.victory && r.over ? `You carried the light through ${Math.max(cleared, ECON.descentRounds)} rooms.` : `You reached room ${r.round} and cleared ${Math.max(0, r.wins)}.`;
  }
}
