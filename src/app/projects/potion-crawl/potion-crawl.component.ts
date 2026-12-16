import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  OnDestroy,
  computed,
  signal,
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { Board, Cell, POTION_KINDS } from './game/board';
import { BoardRenderer } from './game/board-renderer';
import { POTIONS, RELICS, Relic } from './game/content';
import {
  Enemy,
  Reward,
  RunState,
  advance,
  alive,
  arcaneBurst,
  burstDamage,
  burstReady,
  enemyTurn,
  isBossFloor,
  lost,
  newRun,
  playerTurn,
  rewardChoices,
  won,
} from './game/run';
import { Rng, createRng } from './game/rng';

type Phase = 'title' | 'battle' | 'reward' | 'over';

interface Floater {
  id: number;
  /** An enemy uid, or 0 for the player. */
  target: number;
  text: string;
  tone: 'damage' | 'heal' | 'shield' | 'poison' | 'mana' | 'info';
}

const BOARD_SIZE = 7;
const BEST_KEY = 'potionCrawl.bestFloor';

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

@Component({
  selector: 'app-potion-crawl',
  imports: [RouterLink],
  templateUrl: './potion-crawl.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: './potion-crawl.component.css',
})
export class PotionCrawlComponent implements AfterViewInit, OnDestroy {
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly stage = viewChild.required<ElementRef<HTMLElement>>('stage');

  readonly potions = POTION_KINDS.map((kind) => POTIONS[kind]);
  readonly phase = signal<Phase>('title');
  /** A copy of the run for the template; the live one is mutated by the game rules. */
  readonly view = signal<RunState | null>(null);
  readonly busy = signal(false);
  readonly rewards = signal<Reward[]>([]);
  readonly floaters = signal<Floater[]>([]);
  readonly banner = signal<string | null>(null);
  readonly messages = signal<string[]>([]);
  readonly hurt = signal(false);
  readonly attacking = signal<number | null>(null);
  readonly best = signal(this.loadBest());
  readonly webglError = signal(false);

  readonly enemies = computed(() => this.view()?.enemies ?? []);
  readonly relics = computed(() => (this.view()?.relics ?? []).map((id) => RELICS[id]));
  readonly canBurst = computed(() => {
    const view = this.view();
    return !!view && burstReady(view) && !this.busy() && this.phase() === 'battle';
  });
  readonly burstDamage = computed(() => {
    const view = this.view();
    return view ? burstDamage(view) : 0;
  });
  readonly bossFloor = computed(() => isBossFloor(this.view()?.floor ?? 1));

  private renderer?: BoardRenderer;
  private board?: Board;
  private run?: RunState;
  private rng: Rng = createRng(Date.now());
  private nextFloater = 1;
  private destroyed = false;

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
    this.renderer?.dispose();
  }

  async start(): Promise<void> {
    this.rng = createRng(Date.now());
    this.run = newRun(this.rng);
    this.messages.set([]);
    this.say('You descend into the cellar. Match potions to fight!');
    await this.beginFloor();
  }

  /** Picks which enemy your Fire, Frost and Venom hit. */
  setTarget(enemy: Enemy): void {
    if (!this.run || enemy.hp <= 0 || this.phase() !== 'battle') return;
    this.run.targetUid = enemy.uid;
    this.refresh();
  }

  async burst(): Promise<void> {
    if (!this.run || !this.canBurst()) return;
    const hits = arcaneBurst(this.run);
    this.renderer?.shake(0.15);
    for (const hit of hits) this.float(hit.uid, `-${hit.damage}`, 'damage');
    this.say(`Arcane Burst hits everything for ${hits[0]?.damage ?? 0}!`);
    this.refresh();
    if (won(this.run)) await this.winFight();
  }

  async choose(reward: Reward): Promise<void> {
    if (!this.run || this.phase() !== 'reward') return;
    advance(this.run, reward, this.rng);
    if (reward.type === 'relic') this.say(`You take the ${RELICS[reward.relic].name}.`);
    await this.beginFloor();
  }

  relicOf(reward: Reward): Relic | null {
    return reward.type === 'relic' ? RELICS[reward.relic] : null;
  }

  enemyIntent(enemy: Enemy): string {
    const turns = enemy.countdown === 1 ? 'next turn' : `in ${enemy.countdown} turns`;
    return `Attacks for ${enemy.attack} ${turns}`;
  }

  percent(value: number, max: number): number {
    return Math.max(0, Math.min(100, (value / Math.max(1, max)) * 100));
  }

  floatersFor(target: number): Floater[] {
    return this.floaters().filter((f) => f.target === target);
  }

  // --- Turn flow -------------------------------------------------------------------------------

  private async beginFloor(): Promise<void> {
    if (!this.run) return;
    this.board = new Board(BOARD_SIZE, BOARD_SIZE, this.rng);
    this.phase.set('battle');
    this.refresh();
    const enemies = this.run.enemies;
    this.say(
      isBossFloor(this.run.floor)
        ? `Floor ${this.run.floor}: the ${enemies[0].name} blocks the way!`
        : `Floor ${this.run.floor}: ${enemies.map((e) => e.name).join(', ')}.`,
    );
    this.busy.set(true);
    await this.renderer?.setBoard(this.board);
    if (this.destroyed) return;
    this.busy.set(false);
    this.renderer?.setInteractive(true);
    this.canvas().nativeElement.focus({ preventScroll: true });
  }

  private async swap(a: Cell, b: Cell): Promise<void> {
    const board = this.board;
    const run = this.run;
    if (!board || !run || !this.renderer || this.busy() || this.phase() !== 'battle') return;
    const idA = board.at(a)?.id;
    const idB = board.at(b)?.id;
    if (idA === undefined || idB === undefined) return;

    this.busy.set(true);
    this.renderer.setInteractive(false);
    const result = board.trySwap(a, b);
    await this.renderer.playSwap(a, b, idA, idB, result.valid);
    if (!result.valid) {
      this.finishTurn();
      return;
    }

    for (const step of result.steps) {
      if (step.combo > 1) this.banner.set(`Cascade ×${step.combo}!`);
      await this.renderer.playStep(step);
      if (this.destroyed) return;
    }
    this.banner.set(null);
    if (result.reshuffle) {
      this.say('No moves left: the shelf is reshuffled.');
      await this.renderer.sync(board);
    }

    const turn = playerTurn(run, result.steps);
    for (const hit of turn.hits) this.float(hit.uid, `-${hit.damage}`, 'damage');
    const target = alive(run).find((e) => e.uid === run.targetUid) ?? alive(run)[0];
    if (target && turn.poisoned) this.float(target.uid, `☠ +${turn.poisoned}`, 'poison');
    if (target && turn.delayed) this.float(target.uid, `❄ +${turn.delayed} turn`, 'info');
    if (turn.healed) this.float(0, `+${turn.healed} HP`, 'heal');
    if (turn.shielded) this.float(0, `+${turn.shielded} 🛡`, 'shield');
    if (turn.mana) this.float(0, `+${turn.mana} ✦`, 'mana');
    for (const hit of turn.hits.filter((h) => h.killed)) {
      this.say(`${run.enemies.find((e) => e.uid === hit.uid)?.name} is defeated!`);
    }
    this.refresh();
    await pause(350);
    if (this.destroyed) return;

    if (won(run)) {
      await this.winFight();
      return;
    }
    await this.enemiesAct(run, board);
  }

  private async enemiesAct(run: RunState, board: Board): Promise<void> {
    for (const event of enemyTurn(run)) {
      if (this.destroyed) return;
      const enemy = run.enemies.find((e) => 'uid' in event && e.uid === event.uid);
      if (event.type === 'poison') {
        this.float(event.uid, `☠ -${event.damage}`, 'poison');
        if (event.killed) this.say(`${enemy?.name} succumbs to poison.`);
      } else if (event.type === 'attack') {
        this.attacking.set(event.uid);
        this.renderer?.shake(event.damage > 0 ? 0.18 : 0.06);
        if (event.damage > 0) {
          this.hurt.set(true);
          this.float(0, `-${event.damage}`, 'damage');
        }
        if (event.blocked) this.float(0, `🛡 ${event.blocked} blocked`, 'shield');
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
          this.say(`${enemy?.name} spits sludge onto your potions!`);
          await this.renderer?.sync(board);
        }
      } else {
        this.float(0, 'Second Wind!', 'heal');
        this.say('Your Second Wind keeps you on your feet!');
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
  }

  private async winFight(): Promise<void> {
    if (!this.run) return;
    this.renderer?.setInteractive(false);
    this.busy.set(false);
    this.saveBest(this.run.floor);
    this.say(`Floor ${this.run.floor} cleared!`);
    this.rewards.set(rewardChoices(this.run, this.rng));
    this.phase.set('reward');
    this.refresh();
  }

  private gameOver(): void {
    if (!this.run) return;
    this.renderer?.setInteractive(false);
    this.busy.set(false);
    this.saveBest(this.run.floor - 1);
    this.say(`You fell on floor ${this.run.floor}.`);
    this.phase.set('over');
    this.refresh();
  }

  // --- Helpers ---------------------------------------------------------------------------------

  private refresh(): void {
    this.view.set(this.run ? structuredClone(this.run) : null);
  }

  private say(message: string): void {
    this.messages.update((list) => [message, ...list].slice(0, 4));
  }

  private float(target: number, text: string, tone: Floater['tone']): void {
    const floater: Floater = { id: this.nextFloater++, target, text, tone };
    this.floaters.update((list) => [...list, floater]);
    setTimeout(() => this.floaters.update((list) => list.filter((f) => f !== floater)), 1200);
  }

  private loadBest(): number {
    try {
      return Number(localStorage.getItem(BEST_KEY)) || 0;
    } catch {
      return 0;
    }
  }

  /** Remembers the deepest floor cleared. */
  private saveBest(floor: number): void {
    if (floor <= this.best()) return;
    this.best.set(floor);
    try {
      localStorage.setItem(BEST_KEY, String(floor));
    } catch {
      // Private mode or storage blocked: keep it for this visit only.
    }
  }
}
