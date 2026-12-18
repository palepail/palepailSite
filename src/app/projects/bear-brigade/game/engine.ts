import {
  BossKind,
  ENEMIES,
  EnemyKind,
  GateOp,
  H,
  MAX_VISIBLE_BEARS,
  PotReward,
  SCROLL_SPEED,
  SQUAD_Y,
  Upgrades,
  W,
} from './content';
import { LevelPlan, PlanItem, ResolvedGates, gateIsGood, gateLabel, resolveGates } from './level';

export interface Enemy {
  id: number;
  kind: EnemyKind;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  /** Seconds left of the white hit flash. */
  flash: number;
  /** Phase for zigzagging. */
  phase: number;
}

export interface Bullet {
  x: number;
  y: number;
  vx: number;
  vy: number;
  damage: number;
}

export interface GateSide {
  op: GateOp;
  /** Shooting it raises its number (negative "add" gates). */
  shootable: boolean;
  /** Damage soaked toward the next +1. */
  charge: number;
  /** Damage per +1, and the highest it can be raised to. */
  step: number;
  max: number;
}

export interface Gate {
  id: number;
  y: number;
  left: GateSide;
  right: GateSide;
}

export interface Pot {
  id: number;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  reward: PotReward;
  flash: number;
}

export interface Boss {
  kind: BossKind;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  flash: number;
  summonTimer: number;
}

/** Things that happened this tick, for effects and sounds. */
export type GameEvent =
  | { type: 'kill'; x: number; y: number; big: boolean }
  | { type: 'bump'; x: number; y: number; lost: number }
  /** A critter got past the squad: it raided the honey stash and made off with some coins. */
  | { type: 'leak'; x: number; amount: number; coins: number }
  | { type: 'gate'; x: number; y: number; text: string; good: boolean }
  | { type: 'pot'; x: number; y: number; text: string }
  | { type: 'boss'; name: string }
  /** The squad fired (once per volley, for sound). */
  | { type: 'volley' }
  /** Shots that landed this tick, and whether any hit the boss. */
  | { type: 'hits'; count: number; boss: boolean }
  /** A shoot-up gate went up by one. */
  | { type: 'gateUp'; value: number }
  | { type: 'won' }
  | { type: 'lost'; reason: 'bears' | 'stash' };

const TICK = 1 / 60;
const BULLET_SPEED = 560;
/** Damage that raises a shootable gate by 1, per 8 bears in the squad (more on later levels). */
const GATE_STEP = 8;
/** Honey stash lost (percent) per bear a critter would have knocked out, when it slips past. */
export const LEAK_COST = 4;
/** Coins a critter that slips past steals, as a multiple of what knocking it out is worth. */
export const LEAK_THEFT = 3;

/** Base shots per second for each bear. */
const BASE_FIRE_RATE = 2.4;

/**
 * One level of Bear Brigade. Advance it with `step(seconds)` and steer with `targetX`; it has no
 * idea about screens or input, so it can be tested and reused.
 */
export class BearBrigade {
  state: 'playing' | 'won' | 'lost' = 'playing';
  /** Where the player wants the squad (it moves there quickly). */
  targetX = W / 2;
  squadX = W / 2;
  bears: number;
  /** The honey stash behind the squad (percent): critters that slip past raid it. */
  stash = 100;
  enemies: Enemy[] = [];
  bullets: Bullet[] = [];
  gates: Gate[] = [];
  pots: Pot[] = [];
  boss: Boss | null = null;
  /** Px scrolled so far. */
  distance = 0;
  coins = 0;
  kills = 0;
  /** Bonuses picked up this run (gates and pots). */
  damageBonus = 0;
  rateBonus = 0;
  spread = 0;
  time = 0;
  events: GameEvent[] = [];

  private nextId = 1;
  private nextItem = 0;
  /** Shots that landed this tick (reported as one 'hits' event). */
  private hitCount = 0;
  private bossHit = false;
  /** Starts nearly full so the squad opens fire straight away. */
  private fireTimer = 0.9;
  private accumulator = 0;

  constructor(
    readonly plan: LevelPlan,
    readonly upgrades: Upgrades,
  ) {
    this.bears = 5 + upgrades.bears;
  }

  /** 0 → 1 through the level (1 once the boss is out). */
  get progress(): number {
    return Math.min(1, this.distance / this.plan.length);
  }

  /** Damage of one honey shot. */
  get shotDamage(): number {
    const visible = Math.min(this.bears, MAX_VISIBLE_BEARS);
    // Bears beyond the ones on screen make every shot count for more.
    const extra = this.bears > visible ? this.bears / visible : 1;
    return (1 + 0.15 * this.upgrades.damage) * (1 + this.damageBonus / 100) * extra;
  }

  /** Shots per second from each visible bear. */
  get fireRate(): number {
    return BASE_FIRE_RATE * (1 + 0.12 * this.upgrades.rate) * (1 + this.rateBonus / 100);
  }

  /** Where each visible bear stands: a sunflower spiral around the squad's centre. */
  formation(): { x: number; y: number }[] {
    const n = Math.min(this.bears, MAX_VISIBLE_BEARS);
    return Array.from({ length: n }, (_, i) => {
      const r = 7 * Math.sqrt(i);
      const a = i * 2.39996;
      return { x: this.squadX + r * Math.cos(a), y: SQUAD_Y + r * Math.sin(a) * 0.55 };
    });
  }

  /** How far the squad reaches from its centre, for collisions. */
  get squadRadius(): number {
    return 7 * Math.sqrt(Math.min(this.bears, MAX_VISIBLE_BEARS)) + 8;
  }

  /** Advances the game by real time, in fixed 60 Hz ticks. */
  step(seconds: number): GameEvent[] {
    this.events = [];
    this.accumulator += Math.min(seconds, 0.25);
    let ticks = 0;
    while (this.accumulator >= TICK && ticks < 8) {
      this.tick(TICK);
      this.accumulator -= TICK;
      ticks++;
    }
    return this.events;
  }

  private tick(dt: number): void {
    if (this.state !== 'playing') return;
    this.time += dt;

    // Steer: quick but not instant, and the bigger the squad the narrower the lane it can use.
    const margin = Math.min(this.squadRadius, 60);
    const target = Math.max(margin, Math.min(W - margin, this.targetX));
    this.squadX += (target - this.squadX) * Math.min(1, dt * 14);

    // Scroll, and place whatever the level has next.
    if (!this.boss) {
      this.distance += SCROLL_SPEED * dt;
      while (this.nextItem < this.plan.items.length && this.plan.items[this.nextItem].at <= this.distance) {
        this.place(this.plan.items[this.nextItem++]);
      }
      if (this.distance >= this.plan.length) this.spawnBoss();
    }

    this.fire(dt);
    this.hitCount = 0;
    this.bossHit = false;
    this.moveBullets(dt);
    if (this.hitCount) this.events.push({ type: 'hits', count: this.hitCount, boss: this.bossHit });
    this.moveEnemies(dt);
    this.moveGates(dt);
    this.movePots(dt);
    this.moveBoss(dt);

    if (this.state === 'playing' && (this.bears <= 0 || this.stash <= 0)) {
      this.state = 'lost';
      this.events.push({ type: 'lost', reason: this.bears <= 0 ? 'bears' : 'stash' });
      this.bears = Math.max(0, this.bears);
      this.stash = Math.max(0, this.stash);
    }
  }

  private place(item: PlanItem): void {
    if (item.kind === 'wave') {
      for (const e of item.enemies) this.spawnEnemy(e.key, e.x, -20 - e.dy);
    } else if (item.kind === 'gates') {
      // Numbers come from the squad's size now, so both sides stay a close call.
      const gates: ResolvedGates = 'style' in item ? resolveGates(item.style, item.rolls, this.bears, item.flip, this.plan.level) : item;
      // Shooting a gate up costs more the bigger the squad doing the shooting.
      const step = (GATE_STEP + 4 * (this.plan.level - 1)) * Math.max(1, this.bears / 8);
      const side = (op: GateOp, shootable: boolean, max?: number): GateSide => ({
        op: { ...op },
        shootable,
        charge: 0,
        step,
        max: max ?? Math.max(4, Math.round(this.bears * 0.6)),
      });
      this.gates.push({
        id: this.nextId++,
        y: -30,
        left: side(gates.left, gates.leftShootable, gates.leftMax),
        right: side(gates.right, gates.rightShootable, gates.rightMax),
      });
    } else {
      this.pots.push({ id: this.nextId++, x: item.x, y: -30, hp: item.hp, maxHp: item.hp, reward: item.reward, flash: 0 });
    }
  }

  private spawnEnemy(key: string, x: number, y: number): void {
    const kind = ENEMIES[key];
    const hp = Math.round(kind.hp * this.plan.hpScale);
    this.enemies.push({ id: this.nextId++, kind, x, y, hp, maxHp: hp, flash: 0, phase: Math.random() * Math.PI * 2 });
  }

  private spawnBoss(): void {
    const kind = this.plan.boss;
    // Tougher the bigger the squad that reaches it, so a huge brigade still has a fight.
    const hp = Math.round((kind.hp + this.bears * 24 * (1 + 0.1 * (this.upgrades.damage + this.upgrades.rate))) * this.plan.hpScale);
    this.boss = { kind, x: W / 2, y: -kind.radius, hp, maxHp: hp, flash: 0, summonTimer: 1.5 };
    this.events.push({ type: 'boss', name: kind.name });
  }

  private fire(dt: number): void {
    this.fireTimer += dt * this.fireRate;
    if (this.fireTimer < 1) return;
    const volleys = Math.floor(this.fireTimer);
    this.fireTimer -= volleys;
    if (this.bears > 0) this.events.push({ type: 'volley' });
    const damage = this.shotDamage;
    const spots = this.formation();
    for (let v = 0; v < volleys; v++) {
      for (const spot of spots) {
        // A little jitter so the volley looks like a stream, not a wall.
        const y = spot.y - 10 - Math.random() * 12;
        this.bullets.push({ x: spot.x, y, vx: 0, vy: -BULLET_SPEED, damage });
        for (let s = 1; s <= this.spread; s++) {
          const angle = 0.16 * s;
          this.bullets.push({ x: spot.x, y, vx: Math.sin(angle) * BULLET_SPEED, vy: -Math.cos(angle) * BULLET_SPEED, damage: damage * 0.7 });
          this.bullets.push({ x: spot.x, y, vx: -Math.sin(angle) * BULLET_SPEED, vy: -Math.cos(angle) * BULLET_SPEED, damage: damage * 0.7 });
        }
      }
    }
  }

  private moveBullets(dt: number): void {
    const survivors: Bullet[] = [];
    for (const b of this.bullets) {
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      if (b.y < -20 || b.x < -10 || b.x > W + 10) continue;
      if (!this.hit(b)) survivors.push(b);
    }
    this.bullets = survivors;
  }

  /** Applies a bullet to the first thing it touches. Returns true if it was used up. */
  private hit(b: Bullet): boolean {
    for (const gate of this.gates) {
      if (Math.abs(b.y - gate.y) > 16) continue;
      const side = b.x < W / 2 ? gate.left : gate.right;
      if (!side.shootable || side.op.kind !== 'add') continue;
      side.charge += b.damage;
      while (side.charge >= side.step && side.op.value < side.max) {
        side.charge -= side.step;
        side.op.value++;
        this.events.push({ type: 'gateUp', value: side.op.value });
      }
      return true;
    }
    for (const pot of this.pots) {
      if (pot.hp <= 0 || (b.x - pot.x) ** 2 + (b.y - pot.y) ** 2 > 20 * 20) continue;
      pot.hp -= b.damage;
      pot.flash = 0.08;
      this.hitCount++;
      if (pot.hp <= 0) this.openPot(pot);
      return true;
    }
    for (const e of this.enemies) {
      if (e.hp <= 0) continue;
      const r = e.kind.radius + 3;
      if ((b.x - e.x) ** 2 + (b.y - e.y) ** 2 > r * r) continue;
      e.hp -= b.damage;
      e.flash = 0.08;
      this.hitCount++;
      if (e.hp <= 0) this.killEnemy(e);
      return true;
    }
    const boss = this.boss;
    if (boss && (b.x - boss.x) ** 2 + (b.y - boss.y) ** 2 <= boss.kind.radius ** 2) {
      boss.hp -= b.damage;
      boss.flash = 0.06;
      this.hitCount++;
      this.bossHit = true;
      if (boss.hp <= 0 && this.state === 'playing') {
        this.state = 'won';
        this.coins += 25 + 10 * this.plan.level;
        this.events.push({ type: 'kill', x: boss.x, y: boss.y, big: true }, { type: 'won' });
        this.enemies = [];
      }
      return true;
    }
    return false;
  }

  private killEnemy(e: Enemy): void {
    if (e.hp > -1e9) {
      this.kills++;
      this.coins += e.kind.coins;
      this.events.push({ type: 'kill', x: e.x, y: e.y, big: e.kind.power >= 4 });
    }
    e.hp = -1e9;
  }

  private openPot(pot: Pot): void {
    let text = '';
    switch (pot.reward) {
      case 'bears': {
        const n = 4 + Math.floor(this.plan.level / 2);
        this.bears += n;
        text = `+${n} 🐻`;
        break;
      }
      case 'damage':
        this.damageBonus += 25;
        text = 'DMG +25%';
        break;
      case 'rate':
        this.rateBonus += 25;
        text = 'RATE +25%';
        break;
      case 'spread':
        this.spread = Math.min(3, this.spread + 1);
        text = 'SPREAD SHOT';
        break;
    }
    pot.hp = -1e9;
    this.events.push({ type: 'pot', x: pot.x, y: pot.y, text });
  }

  private moveEnemies(dt: number): void {
    const r = this.squadRadius;
    for (const e of this.enemies) {
      if (e.hp <= 0) continue;
      e.flash = Math.max(0, e.flash - dt);
      e.y += e.kind.speed * dt;
      const pull = Math.max(-70, Math.min(70, (this.squadX - e.x) * 1.4)) * e.kind.homing;
      e.x += pull * dt;
      if (e.kind.zigzag) e.x += Math.sin(this.time * 6 + e.phase) * 60 * dt;
      e.x = Math.max(10, Math.min(W - 10, e.x));
      // Reaching the squad knocks bears out, and the critter with them.
      if (e.y + e.kind.radius >= SQUAD_Y - r * 0.55 && e.y - e.kind.radius <= SQUAD_Y + r * 0.55 && Math.abs(e.x - this.squadX) < r + e.kind.radius * 0.6) {
        const lost = Math.min(this.bears, e.kind.power);
        this.bears -= lost;
        this.events.push({ type: 'bump', x: e.x, y: e.y, lost });
        e.hp = -1e9;
      } else if (e.y - e.kind.radius > SQUAD_Y + 24) {
        // Slipped past the squad: it raids the honey stash and steals coins on its way out.
        const amount = e.kind.power * LEAK_COST;
        const coins = Math.min(this.coins, e.kind.coins * LEAK_THEFT);
        this.stash -= amount;
        this.coins -= coins;
        this.events.push({ type: 'leak', x: e.x, amount, coins });
        e.hp = -1e9;
      }
    }
    this.enemies = this.enemies.filter((e) => e.hp > 0 && e.y < H + 40);
  }

  private moveGates(dt: number): void {
    for (const gate of this.gates) {
      gate.y += SCROLL_SPEED * dt;
      if (gate.y >= SQUAD_Y - 6) {
        const left = this.squadX < W / 2;
        const side = left ? gate.left : gate.right;
        this.applyGate(side.op);
        this.events.push({ type: 'gate', x: left ? W * 0.25 : W * 0.75, y: SQUAD_Y - 40, text: gateLabel(side.op), good: gateIsGood(side.op) });
        gate.y = Infinity;
      }
    }
    this.gates = this.gates.filter((g) => g.y !== Infinity);
  }

  private applyGate(op: GateOp): void {
    switch (op.kind) {
      case 'add':
        this.bears = Math.max(0, this.bears + op.value);
        break;
      case 'mul':
        this.bears = Math.min(999, this.bears * op.value);
        break;
      case 'div':
        this.bears = Math.floor(this.bears / op.value);
        break;
      case 'damage':
        this.damageBonus += op.value;
        break;
      case 'rate':
        this.rateBonus += op.value;
        break;
    }
  }

  private movePots(dt: number): void {
    for (const pot of this.pots) {
      pot.y += SCROLL_SPEED * dt;
      pot.flash = Math.max(0, pot.flash - dt);
    }
    // Pots that roll past unopened are simply lost.
    this.pots = this.pots.filter((p) => p.hp > 0 && p.y < H + 30);
  }

  private moveBoss(dt: number): void {
    const boss = this.boss;
    if (!boss || this.state !== 'playing') return;
    boss.flash = Math.max(0, boss.flash - dt);
    // It strides in fast, then advances slowly, drifting toward the squad.
    const entering = boss.y < 120;
    boss.y += (entering ? 60 : boss.kind.speed) * dt;
    boss.x += Math.max(-25, Math.min(25, this.squadX - boss.x)) * 0.6 * dt;
    boss.summonTimer -= dt;
    if (!entering && boss.summonTimer <= 0) {
      boss.summonTimer = boss.kind.summonEvery;
      for (let i = 0; i < 3 + Math.floor(this.plan.level / 2); i++) {
        this.spawnEnemy(boss.kind.minion, boss.x + (i - 1.5) * 26, boss.y + boss.kind.radius * 0.6);
      }
    }
    if (boss.y + boss.kind.radius * 0.6 >= SQUAD_Y - this.squadRadius * 0.55) {
      // Reaching the squad overwhelms it.
      this.events.push({ type: 'bump', x: boss.x, y: boss.y, lost: this.bears });
      this.bears = 0;
    }
  }
}
