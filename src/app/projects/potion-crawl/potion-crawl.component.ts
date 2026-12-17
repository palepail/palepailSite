import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  OnDestroy,
  computed,
  effect,
  signal,
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { GameAudio, Track } from './game/audio';
import { Board, Cell, PotionKind } from './game/board';
import { BoardRenderer } from './game/board-renderer';
import { AREAS, CHARACTERS, Element, GameEvent, POTIONS, RELICS, Relic } from './game/content';
import { MapNode } from './game/map';
import {
  Enemy,
  EventOutcome,
  FightKind,
  Hit,
  RestChoice,
  Reward,
  RunState,
  ShopItem,
  abilityPower,
  abilityReady,
  alive,
  buy,
  claim,
  describeReward,
  enemyTurn,
  enter,
  finishFight,
  isLastArea,
  lost,
  newRun,
  nextArea,
  pickEvent,
  playerTurn,
  potionDamage,
  frostThreshold,
  dropWeights,
  boardRules,
  jesterPlay,
  resolveEvent,
  rest,
  shopStock,
  startFight,
  useAbility,
  won,
} from './game/run';
import { Rng, createRng } from './game/rng';
import { CharacterSelectComponent } from './screens/character-select.component';
import { EventComponent } from './screens/event.component';
import { GuideComponent } from './screens/guide.component';
import { MapViewComponent } from './screens/map-view.component';
import { RestComponent } from './screens/rest.component';
import { RewardComponent } from './screens/reward.component';
import { CrawlIconComponent } from './screens/crawl-icon.component';
import { ShopComponent } from './screens/shop.component';

type Phase = 'title' | 'select' | 'map' | 'battle' | 'reward' | 'event' | 'shop' | 'rest' | 'over' | 'victory';

interface Floater {
  id: number;
  /** An enemy uid, or 0 for the player. */
  target: number;
  text: string;
  tone: 'damage' | 'weak' | 'resist' | 'heal' | 'shield' | 'poison' | 'mana' | 'info';
}

const BOARD_SIZE = 7;
/** How long the player can sit idle in a battle before a potion is pulsed as a hint. */
const HINT_DELAY_MS = 5000;
const BEST_KEY = 'potionCrawl.best';

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

@Component({
  selector: 'app-potion-crawl',
  imports: [
    RouterLink,
    CrawlIconComponent,
    CharacterSelectComponent,
    MapViewComponent,
    ShopComponent,
    EventComponent,
    RestComponent,
    RewardComponent,
    GuideComponent,
  ],
  templateUrl: './potion-crawl.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './potion-crawl.component.css',
})
export class PotionCrawlComponent implements AfterViewInit, OnDestroy {
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly stage = viewChild.required<ElementRef<HTMLElement>>('stage');

  private readonly audio = new GameAudio();
  readonly sound = signal(this.audio.sound);
  readonly music = signal(this.audio.music);
  readonly phase = signal<Phase>('title');
  /** A copy of the run for the template; the live one is changed in place by the game rules. */
  readonly view = signal<RunState | null>(null);
  readonly busy = signal(false);
  readonly rewards = signal<Reward[]>([]);
  readonly rewardGold = signal(0);
  readonly shopItems = signal<ShopItem[]>([]);
  readonly event = signal<GameEvent | null>(null);
  readonly eventOutcome = signal<EventOutcome | null>(null);
  readonly floaters = signal<Floater[]>([]);
  readonly banner = signal<string | null>(null);
  readonly messages = signal<string[]>([]);
  readonly hurt = signal(false);
  readonly attacking = signal<number | null>(null);
  readonly best = signal(this.loadBest());
  readonly webglError = signal(false);

  readonly character = computed(() => {
    const view = this.view();
    return view ? CHARACTERS[view.character] : null;
  });
  readonly area = computed(() => AREAS[this.view()?.area ?? 0]);
  readonly enemies = computed(() => (this.phase() === 'battle' || this.phase() === 'over' ? (this.view()?.enemies ?? []) : []));
  /** Relics owned, one entry per kind (stacked copies are counted by `relicCounts`). */
  readonly relics = computed(() => [...new Set(this.view()?.relics ?? [])].map((id) => RELICS[id]));
  readonly relicCounts = computed(() => {
    const counts: Partial<Record<string, number>> = {};
    for (const id of this.view()?.relics ?? []) counts[id] = (counts[id] ?? 0) + 1;
    return counts;
  });
  /** The relic whose effect is shown above the relic row. */
  readonly relicTip = signal<Relic | null>(null);
  private relicTipTimer?: ReturnType<typeof setTimeout>;
  readonly canUseAbility = computed(() => {
    const view = this.view();
    return !!view && abilityReady(view) && !this.busy() && this.phase() === 'battle';
  });
  readonly abilityPower = computed(() => {
    const view = this.view();
    return view ? abilityPower(view) : 0;
  });
  /** Frost potions needed for a freeze. */
  readonly frostNeeded = computed(() => {
    const view = this.view();
    return view ? frostThreshold(view) : 6;
  });

  /** Damage per potion for the current character, for the potion guide. */
  /** The one-line header: where you are. */
  readonly location = computed(() => {
    const view = this.view();
    if (!view || this.phase() === 'title' || this.phase() === 'select') return "The Alchemist's Laboratory";
    const node = view.map.nodes.find((n) => n.id === view.position);
    const where = node?.type === 'boss' ? 'Boss' : node ? `Room ${node.row + 1} of ${view.map.rows - 1}` : 'Entrance';
    return `Area ${view.area + 1}: ${AREAS[view.area].name} · ${where}`;
  });
  readonly locationDetail = computed(() => {
    const view = this.view();
    return view ? AREAS[view.area].description : 'Three areas. Three bosses. Countless potions.';
  });

  readonly damage = computed(() => {
    const view = this.view();
    return view ? potionDamage(view) : null;
  });

  private renderer?: BoardRenderer;
  private board?: Board;
  private run?: RunState;
  private fightKind: FightKind = 'fight';
  private rng: Rng = createRng(Date.now());
  private nextFloater = 1;
  private destroyed = false;
  private hintTimer?: ReturnType<typeof setTimeout>;

  constructor() {
    // Music follows the screen: calm on the map, driving in battle, its own tune for bosses and shops.
    effect(() => {
      const phase = this.phase();
      const area = this.view()?.area ?? 0;
      const track: Track =
        phase === 'title' || phase === 'select' || phase === 'victory'
          ? 'title'
          : phase === 'shop'
            ? 'shop'
            : phase === 'battle'
              ? this.fightKind === 'boss' ? 'boss' : 'battle'
              : phase === 'over'
                ? 'none'
                : 'map';
      this.audio.playMusic(track, area);
    });
  }

  ngAfterViewInit(): void {
    try {
      this.renderer = new BoardRenderer(this.stage().nativeElement, this.canvas().nativeElement, (a, b) =>
        void this.swap(a, b),
      );
    } catch {
      this.webglError.set(true);
    }
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    clearTimeout(this.hintTimer);
    this.renderer?.dispose();
    this.audio.dispose();
  }

  // --- Run flow --------------------------------------------------------------------------------

  /**
   * Any click, tap or key press in the game: starts audio (browsers only allow sound after an
   * interaction) and restarts the hint timer.
   */
  onActivity(): void {
    this.audio.unlock();
    if (this.phase() === 'battle' && !this.busy()) this.scheduleHint();
  }

  toggleSound(): void {
    this.audio.unlock();
    this.audio.setSound(!this.sound());
    this.sound.set(this.audio.sound);
    this.audio.click();
  }

  toggleMusic(): void {
    this.audio.unlock();
    this.audio.setMusic(!this.music());
    this.music.set(this.audio.music);
  }

  start(): void {
    this.audio.unlock();
    this.audio.click();
    this.phase.set('select');
  }

  pick(element: PotionKind): void {
    this.audio.click();
    this.rng = createRng(Date.now());
    this.run = newRun(element, this.rng);
    this.messages.set([]);
    const character = CHARACTERS[element];
    this.say(`${character.name} the ${character.title} enters ${AREAS[0].name}.`);
    this.showMap();
  }

  /** Walks into a room on the map. */
  async goTo(node: MapNode): Promise<void> {
    const run = this.run;
    if (!run || this.phase() !== 'map') return;
    enter(run, node);
    this.audio.footstep();
    switch (node.type) {
      case 'fight':
      case 'elite':
      case 'boss':
        await this.startBattle(node.type);
        break;
      case 'event':
        this.event.set(pickEvent(this.rng));
        this.eventOutcome.set(null);
        this.phase.set('event');
        break;
      case 'shop':
        this.shopItems.set(shopStock(run, this.rng));
        this.phase.set('shop');
        break;
      case 'rest':
        this.phase.set('rest');
        break;
    }
    this.refresh();
  }

  chooseEvent(choice: number): void {
    const run = this.run;
    const event = this.event();
    if (!run || !event) return;
    const outcome = resolveEvent(run, event.id, choice, this.rng);
    this.audio.click();
    this.eventOutcome.set(outcome);
    this.say(outcome.text);
    this.refresh();
  }

  async leaveEvent(): Promise<void> {
    const fight = this.eventOutcome()?.fight;
    if (fight) await this.startBattle(fight);
    else this.showMap();
  }

  buyItem(item: ShopItem): void {
    if (!this.run || !buy(this.run, item)) return;
    this.audio.coin();
    this.say(`You buy the ${describeReward(item.reward).name}.`);
    this.shopItems.update((items) => [...items]);
    this.refresh();
  }

  leaveShop(): void {
    this.showMap();
  }

  rest(choice: RestChoice): void {
    if (!this.run) return;
    this.audio.match('heal');
    this.say(rest(this.run, choice));
    this.showMap();
  }

  choose(reward: Reward | null): void {
    const run = this.run;
    if (!run || this.phase() !== 'reward') return;
    if (reward) {
      if (reward.type === 'gold') this.audio.coin();
      else this.audio.click();
      claim(run, reward);
      this.say(`You take the ${describeReward(reward).name}.`);
    }
    if (this.fightKind !== 'boss') {
      this.showMap();
    } else if (isLastArea(run)) {
      this.saveBest(run, true);
      this.say('The Alembic Drake falls. The great work is yours!');
      this.audio.fanfare();
      this.phase.set('victory');
      this.refresh();
    } else {
      nextArea(run, this.rng);
      this.audio.fanfare();
      this.say(`You descend into ${AREAS[run.area].name}, and recover some HP on the way.`);
      this.showMap();
    }
  }

  // --- Relic info: hover with a mouse, tap or long-press on touch ------------------------------

  hoverRelic(relic: Relic, event: PointerEvent): void {
    if (event.pointerType === 'mouse') this.relicTip.set(relic);
  }

  leaveRelic(event: PointerEvent): void {
    if (event.pointerType === 'mouse') this.hideRelic();
  }

  /** A tap (or long press) shows the relic's effect for a few seconds; tapping it again hides it. */
  pressRelic(relic: Relic, longPress = false): void {
    clearTimeout(this.relicTipTimer);
    if (this.relicTip() === relic && !longPress) {
      this.relicTip.set(null);
      return;
    }
    this.relicTip.set(relic);
    this.relicTipTimer = setTimeout(() => this.relicTip.set(null), 5000);
  }

  hideRelic(): void {
    clearTimeout(this.relicTipTimer);
    this.relicTip.set(null);
  }

  rewardTitle(): string {
    return this.fightKind === 'boss' ? `${AREAS[this.view()?.area ?? 0].name} conquered!` : 'Victory!';
  }

  // --- Battle ----------------------------------------------------------------------------------

  /** Picks which enemy your Fire, Frost, Arcane and Venom hit. */
  setTarget(enemy: Enemy): void {
    if (!this.run || enemy.hp <= 0 || this.phase() !== 'battle') return;
    this.run.targetUid = enemy.uid;
    this.refresh();
  }

  async ability(): Promise<void> {
    const run = this.run;
    if (!run || !this.canUseAbility()) return;
    const name = CHARACTERS[run.character].ability.name;
    const result = useAbility(run);
    this.audio.ability(run.character);
    this.renderer?.shake(0.15);
    this.showHits(result.hits);
    for (const { uid, amount } of result.poisoned) this.float(uid, `☠ +${amount}`, 'poison');
    this.showSpread(result.spread);
    if (result.healed) this.float(0, `+${result.healed} HP`, 'heal');
    if (result.delayed) for (const enemy of alive(run)) this.float(enemy.uid, `❄ +${result.delayed} turns`, 'info');
    this.say(`You cast ${name}!`);
    this.refresh();
    if (won(run)) await this.winFight();
  }

  enemyIntent(enemy: Enemy): string {
    const turns = enemy.countdown === 1 ? 'next turn' : `in ${enemy.countdown}`;
    if (enemy.jester) return `🃏 plays your board ${turns}`;
    if (enemy.shell && !enemy.shelled) return `🐚 retracts ${turns}`;
    return `⚔ ${enemy.attack} ${turns}`;
  }

  elementIcon(element: Element): string {
    return POTIONS[element].icon;
  }

  percent(value: number, max: number): number {
    return Math.max(0, Math.min(100, (value / Math.max(1, max)) * 100));
  }

  floatersFor(target: number): Floater[] {
    return this.floaters().filter((f) => f.target === target);
  }

  private async startBattle(kind: FightKind): Promise<void> {
    const run = this.run;
    if (!run) return;
    this.fightKind = kind;
    startFight(run, kind, this.rng);
    this.board = new Board(BOARD_SIZE, BOARD_SIZE, this.rng, dropWeights(run), boardRules(run));
    this.inkSpots = [];
    this.renderer?.setInk([]);
    this.renderer?.setTheme(AREAS[run.area].theme);
    this.phase.set('battle');
    this.refresh();
    const enemies = run.enemies;
    this.say(
      kind === 'boss'
        ? `The ${enemies[0].name} blocks the way!`
        : `${kind === 'elite' ? 'A dangerous foe: ' : 'You face '}${enemies.map((e) => e.name).join(' and ')}.`,
    );
    this.busy.set(true);
    await this.renderer?.setBoard(this.board);
    if (this.destroyed) return;
    this.busy.set(false);
    this.renderer?.setInteractive(true);
    this.scheduleHint();
  }

  private async swap(a: Cell, b: Cell): Promise<void> {
    const board = this.board;
    const run = this.run;
    if (!board || !run || !this.renderer || this.busy() || this.phase() !== 'battle') return;
    const idA = board.at(a)?.id;
    const idB = board.at(b)?.id;
    if (idA === undefined || idB === undefined) return;

    this.busy.set(true);
    this.cancelHint();
    this.renderer.setInteractive(false);
    const result = board.trySwap(a, b);
    await this.renderer.playSwap(a, b, idA, idB, result.valid);
    if (result.valid) this.audio.swap();
    else this.audio.invalid();
    if (!result.valid) {
      this.finishTurn();
      return;
    }

    this.tickInk();
    for (const step of result.steps) {
      const made = step.upgraded.map((u) => u.tile.special);
      if (made.includes('elixir')) this.banner.set('✨ Elixir! ✨');
      else if (made.includes('volatile')) this.banner.set('Volatile potion!');
      else if (step.combo > 1) this.banner.set(`Cascade ×${step.combo}!`);
      this.audio.step(step);
      await this.renderer.playStep(step);
      if (this.destroyed) return;
    }
    this.banner.set(null);
    if (result.reshuffle) {
      this.say(result.chaosShuffle ? 'The Chaos Orb scrambles the shelf!' : 'No moves left: the shelf is reshuffled.');
      if (result.chaosShuffle) this.renderer.shake(0.25);
      await this.renderer.sync(board);
    }

    const turn = playerTurn(run, result.steps);
    this.showHits(turn.hits);
    const target = alive(run).find((e) => e.uid === run.targetUid) ?? alive(run)[0];
    if (target && turn.poisoned) this.float(target.uid, `☠ +${turn.poisoned}`, 'poison');
    this.showSpread(turn.spread);
    if (target && turn.freezes) {
      this.audio.freeze();
      this.float(target.uid, turn.delayed ? `❄ Frozen! +${turn.delayed}` : '❄ Resisted', 'info');
    }
    if (turn.healed) this.float(0, `+${turn.healed} HP`, 'heal');
    if (turn.shielded) this.float(0, `+${turn.shielded} 🛡`, 'shield');
    if (turn.mana) this.float(0, `+${turn.mana} ✦`, 'mana');
    this.refresh();
    await pause(350);
    if (this.destroyed) return;

    if (won(run)) {
      await this.winFight();
      return;
    }
    await this.enemiesAct(run, board);
  }

  /** Ink splats on the board, and how many of your turns each has left. */
  private inkSpots: { cell: Cell; turns: number }[] = [];

  /** An octopus inks a random 3×3 patch of the board for 3 of your turns. */
  private addInk(): void {
    const cell = { r: 1 + Math.floor(this.rng() * (BOARD_SIZE - 2)), c: 1 + Math.floor(this.rng() * (BOARD_SIZE - 2)) };
    this.inkSpots.push({ cell, turns: 3 });
    this.renderer?.setInk(this.inkSpots.map((s) => s.cell));
  }

  /** Each swap you make washes the ink away a little. */
  private tickInk(): void {
    if (!this.inkSpots.length) return;
    for (const spot of this.inkSpots) spot.turns--;
    this.inkSpots = this.inkSpots.filter((s) => s.turns > 0);
    this.renderer?.setInk(this.inkSpots.map((s) => s.cell));
  }

  /**
   * The Jester's turn: the board is out of your hands while it makes a swap of its own, and what
   * it matches is used against you (see `jesterPlay`).
   */
  private async jesterTurn(run: RunState, board: Board, uid: number): Promise<void> {
    const jester = run.enemies.find((e) => e.uid === uid);
    const move = board.findMove(this.rng);
    if (!jester || !move || !this.renderer) return;
    this.attacking.set(uid);
    this.banner.set('🃏 The Jester takes your board!');
    this.say(`${jester.name} snatches the shelf and makes a move!`);
    await pause(450);
    const [a, b] = move;
    const idA = board.at(a)?.id;
    const idB = board.at(b)?.id;
    const result = board.trySwap(a, b);
    if (!result.valid || idA === undefined || idB === undefined) {
      this.banner.set(null);
      this.attacking.set(null);
      return;
    }
    await this.renderer.playSwap(a, b, idA, idB, true);
    this.audio.swap();
    for (const step of result.steps) {
      this.audio.step(step);
      await this.renderer.playStep(step);
      if (this.destroyed) return;
    }
    if (result.reshuffle) await this.renderer.sync(board);
    this.banner.set(null);
    const effect = jesterPlay(run, uid, result.steps);
    if (effect.damage) {
      this.audio.hurt();
      this.hurt.set(true);
      this.renderer.shake(0.18);
      this.float(0, `-${effect.damage}`, 'damage');
    }
    if (effect.blocked) this.float(0, `🛡 ${effect.blocked} blocked`, 'shield');
    if (effect.poisoned) this.float(0, `☠ +${effect.poisoned}`, 'poison');
    if (effect.healed) this.float(uid, `+${effect.healed} HP`, 'heal');
    if (effect.shielded) this.float(uid, `🛡 +${effect.shielded}`, 'shield');
    if (effect.secondWind) {
      this.float(0, 'Second Wind!', 'heal');
      this.say('Your Second Wind keeps you on your feet! It is used up.');
    }
    const parts = [
      effect.damage + effect.blocked ? `hits you for ${effect.damage + effect.blocked}` : '',
      effect.poisoned ? `poisons you for ${effect.poisoned}` : '',
      effect.healed ? `heals ${effect.healed}` : '',
      effect.shielded ? `shields itself for ${effect.shielded}` : '',
    ].filter(Boolean);
    this.say(`The Jester's match ${parts.length ? parts.join(', ') : 'fizzles'}.`);
    this.refresh();
    await pause(300);
    this.hurt.set(false);
    this.attacking.set(null);
  }

  /** Poison that Miasma or Contagion put on other enemies. */
  private showSpread(spread: { uid: number; amount: number }[]): void {
    for (const { uid, amount } of spread) this.float(uid, `☠ +${amount}`, 'poison');
  }

  private showHits(hits: Hit[]): void {
    const strongest = hits.find((h) => h.affinity === 'weak') ?? hits[0];
    if (strongest) this.audio.hit(strongest.affinity);
    if (hits.some((h) => h.killed)) this.audio.defeatEnemy();
    for (const hit of hits) {
      const suffix = hit.affinity === 'weak' ? ' Weak!' : hit.affinity === 'resist' ? ' Resisted' : '';
      if (hit.blocked) this.float(hit.uid, `🐚 ${hit.blocked} blocked`, 'shield');
      if (hit.damage || !hit.blocked) this.float(hit.uid, `-${hit.damage}${suffix}`, hit.affinity ?? 'damage');
      if (hit.killed) this.say(`${this.run?.enemies.find((e) => e.uid === hit.uid)?.name} is defeated!`);
    }
  }

  private async enemiesAct(run: RunState, board: Board): Promise<void> {
    for (const event of enemyTurn(run)) {
      if (this.destroyed) return;
      const enemy = run.enemies.find((e) => 'uid' in event && e.uid === event.uid);
      if (event.type === 'playerPoison') {
        this.audio.poisonTick();
        this.hurt.set(true);
        this.float(0, `☠ -${event.damage}`, 'poison');
        this.say(`Poison burns through you for ${event.damage}.`);
        this.refresh();
        await pause(250);
        this.hurt.set(false);
        continue;
      } else if (event.type === 'shell') {
        this.audio.block();
        this.float(event.uid, `🐚 +${event.amount}`, 'shield');
        this.say(`${enemy?.name} retracts into its shell.`);
      } else if (event.type === 'jester') {
        await this.jesterTurn(run, board, event.uid);
        if (this.destroyed) return;
        if (lost(run)) break;
        continue;
      } else if (event.type === 'poison') {
        this.audio.poisonTick();
        this.float(event.uid, `☠ -${event.damage}`, 'poison');
        if (event.killed) this.say(`${enemy?.name} succumbs to poison.`);
      } else if (event.type === 'attack') {
        this.attacking.set(event.uid);
        if (event.damage > 0) this.audio.hurt();
        if (event.blocked) this.audio.block();
        this.renderer?.shake(event.damage > 0 ? 0.18 : 0.06);
        if (event.damage > 0) {
          this.hurt.set(true);
          this.float(0, `-${event.damage}`, 'damage');
        }
        if (event.blocked) this.float(0, `🛡 ${event.blocked} blocked`, 'shield');
        if (event.drained) this.float(event.uid, `🩸 +${event.drained}`, 'heal');
        if (event.venom) this.float(0, `☠ +${event.venom}`, 'poison');
        if (event.reflected) {
          this.audio.reflect();
          this.float(event.uid, `↩ -${event.reflected}`, 'damage');
          if (enemy && enemy.hp <= 0) this.say(`${enemy.name} is defeated by its own blow!`);
        }
        this.say(
          `${enemy?.name} attacks for ${event.damage + event.blocked}` +
            (event.blocked ? ` (${event.blocked} blocked)` : '') +
            '.',
        );
        this.refresh();
        await pause(300);
        this.attacking.set(null);
        this.hurt.set(false);
        if (event.sludge > 0 && !lost(run)) {
          board.addSludge(event.sludge);
          this.audio.match('sludge');
          this.say(`${enemy?.name} spits sludge onto your potions!`);
          await this.renderer?.sync(board);
        }
        if (event.drained) this.say(`${enemy?.name} drinks ${event.drained} of your life.`);
        if (event.venom) this.say(`${enemy?.name}'s bite poisons you (☠ ${event.venom}).`);
        if (event.web > 0 && !lost(run)) {
          board.lockTiles(event.web);
          this.say(`${enemy?.name} webs ${event.web} potions in place! Match next to them to tear the web.`);
          await this.renderer?.sync(board);
        }
        if (event.ink && !lost(run)) {
          this.addInk();
          this.say(`${enemy?.name} squirts ink across your shelf!`);
        }
      } else if (event.type === 'contagion') {
        this.showSpread(event.to.map((uid) => ({ uid, amount: event.amount })));
        this.say(`Contagion! ${enemy?.name}'s poison spreads to the others.`);
      } else if (event.type === 'secondWind') {
        this.float(0, 'Second Wind!', 'heal');
        this.say('Your Second Wind keeps you on your feet! It is used up.');
      } else {
        this.float(0, `🛡 -${event.amount} faded`, 'shield');
        this.refresh();
        continue;
      }
      this.refresh();
      await pause(200);
    }
    this.refresh();
    if (lost(run)) {
      this.gameOver();
    } else if (won(run)) {
      await this.winFight();
    } else {
      this.finishTurn();
    }
  }

  private finishTurn(): void {
    this.busy.set(false);
    this.renderer?.setInteractive(this.phase() === 'battle');
    this.scheduleHint();
  }

  /** After a few idle seconds in battle, pulse a potion that has a valid swap. */
  private scheduleHint(): void {
    this.cancelHint();
    if (this.phase() !== 'battle') return;
    this.hintTimer = setTimeout(() => {
      if (this.phase() !== 'battle' || this.busy() || this.destroyed) return;
      const move = this.board?.findMove();
      if (move) this.renderer?.showHint(move[0]);
    }, HINT_DELAY_MS);
  }

  private cancelHint(): void {
    clearTimeout(this.hintTimer);
    this.renderer?.clearHint();
  }

  private async winFight(): Promise<void> {
    const run = this.run;
    if (!run) return;
    this.cancelHint();
    this.renderer?.setInteractive(false);
    this.busy.set(false);
    await pause(400);
    const { gold, choices } = finishFight(run, this.fightKind, this.rng);
    this.saveBest(run, false);
    this.rewardGold.set(gold);
    this.rewards.set(choices);
    this.say(`Victory! You find ${gold} gold.`);
    this.audio.victory();
    this.phase.set('reward');
    this.refresh();
  }

  private gameOver(): void {
    if (!this.run) return;
    this.cancelHint();
    this.renderer?.setInteractive(false);
    this.busy.set(false);
    this.saveBest(this.run, false);
    this.say(`You fall in ${AREAS[this.run.area].name}.`);
    this.audio.defeat();
    this.phase.set('over');
    this.refresh();
  }

  private showMap(): void {
    this.cancelHint();
    this.renderer?.setInteractive(false);
    this.phase.set('map');
    this.refresh();
  }

  // --- Helpers ---------------------------------------------------------------------------------

  private refresh(): void {
    this.view.set(this.run ? structuredClone(this.run) : null);
  }

  private say(message: string): void {
    this.messages.update((list) => [message, ...list].slice(0, 5));
  }

  private float(target: number, text: string, tone: Floater['tone']): void {
    const floater: Floater = { id: this.nextFloater++, target, text, tone };
    this.floaters.update((list) => [...list, floater]);
    setTimeout(() => this.floaters.update((list) => list.filter((f) => f !== floater)), 1200);
  }

  private loadBest(): { rooms: number; wins: number } {
    try {
      const saved = JSON.parse(localStorage.getItem(BEST_KEY) ?? 'null');
      return { rooms: Number(saved?.rooms) || 0, wins: Number(saved?.wins) || 0 };
    } catch {
      return { rooms: 0, wins: 0 };
    }
  }

  /** Remembers the most rooms cleared in a run, and how many runs were won. */
  private saveBest(run: RunState, victory: boolean): void {
    const best = { rooms: Math.max(this.best().rooms, run.roomsReached), wins: this.best().wins + (victory ? 1 : 0) };
    this.best.set(best);
    try {
      localStorage.setItem(BEST_KEY, JSON.stringify(best));
    } catch {
      // Private mode or storage blocked: keep it for this visit only.
    }
  }
}
