/**
 * Emberwick — deterministic combat simulation.
 *
 * Pure TypeScript: imports only from './types', runs headless in Node and in the browser.
 * The rules live in the doc comments of types.ts; this file implements them.
 *
 * Shape of one fixed step (BATTLE.step seconds):
 *   1. (first step only) battleStart effects at t = 0
 *   2. time advances; duration statuses and stun immunity count down
 *   3. every living unit charges its cooldown sources; ready sources fire (at most once per step)
 *   4. on whole seconds: status ticks (poison, burn, bleed decay, regen) then 'tick' effects
 *   5. fatigue pulses
 *   6. end-of-battle check
 */

import {
  Action,
  AmountLike,
  BATTLE,
  BattleEvent,
  BattleResult,
  DamageKind,
  Effect,
  Rng,
  STATUS_IDS,
  STATUS_INFO,
  Side,
  Source,
  SourceState,
  StatKey,
  Stats,
  StatusId,
  TargetSel,
  Trigger,
  UnitBuild,
  UnitState,
  ZERO_STATS,
} from './types';

// ---------------------------------------------------------------------------------------------
// Constants and small helpers
// ---------------------------------------------------------------------------------------------

const EPS = 1e-9;
const MIN_COOLDOWN = 0.2;
const MAX_DEPTH = 8;
const MAX_HITS = 30;
const STUN_PER_APPLICATION = 2;
const STUN_TOTAL = 3;
const STUN_IMMUNITY = 4;
const BURN_DECAY = 0.25;
const LOW_HP_FRACTION = 0.5;
const MIN_SPEED = (100 + BATTLE.minHaste) / 100;

const STAT_KEYS = Object.keys(ZERO_STATS) as StatKey[];
const DURATION_IDS: StatusId[] = STATUS_IDS.filter((s) => STATUS_INFO[s].mode === 'duration');
const DEBUFFS: StatusId[] = STATUS_IDS.filter((s) => STATUS_INFO[s].kind === 'debuff');
const BUFFS: StatusId[] = STATUS_IDS.filter((s) => STATUS_INFO[s].kind === 'buff');
const TRIGGERS: Trigger[] = ['use', 'battleStart', 'hit', 'crit', 'hurt', 'dodge', 'kill', 'itemUse', 'tick', 'lowHp', 'fatal', 'applyDebuff'];
const NO_EVENTS: BattleEvent[] = [];

function num(v: unknown, fallback = 0): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function isStatus(s: unknown): s is StatusId {
  return typeof s === 'string' && Object.prototype.hasOwnProperty.call(STATUS_INFO, s);
}

function clampStats(s: Stats): void {
  for (const k of STAT_KEYS) s[k] = num(s[k]);
  s.maxHp = Math.max(1, Math.round(s.maxHp));
  if (s.haste < BATTLE.minHaste) s.haste = BATTLE.minHaste;
  if (s.dodge > BATTLE.dodgeCap) s.dodge = BATTLE.dodgeCap;
  if (s.dodge < 0) s.dodge = 0;
  if (s.thorns < 0) s.thorns = 0;
  if (s.barrier < 0) s.barrier = 0;
}

/** Base stats plus every source's stats, with clamps applied (maxHp >= 1, haste >= -60, dodge 0..60). */
export function computeStats(build: UnitBuild): Stats {
  const out: Stats = { ...ZERO_STATS };
  const base = (build && build.stats) || ZERO_STATS;
  for (const k of STAT_KEYS) out[k] = num(base[k]);
  const sources = (build && build.sources) || [];
  for (const src of sources) {
    const add = src && src.stats;
    if (!add) continue;
    for (const k of STAT_KEYS) out[k] += num(add[k]);
  }
  clampStats(out);
  return out;
}

// --- scale-term vocabulary, parsed once per distinct string ---------------------------------

const Q_UNKNOWN = 0;
const Q_STAT = 1;
const Q_SELF = 2;
const Q_TARGET = 3;
const Q_TARGET_DEBUFFS = 4;
const Q_SELF_BUFFS = 5;
const Q_MISSING = 6;
const Q_TARGET_MISSING = 7;
const Q_TARGET_MAXHP = 8;
const Q_SELF_MAXHP = 9;
const Q_ADJACENT = 10;
const Q_SETCOUNT = 11;
const Q_USES = 12;
const Q_TIME = 13;

interface Term {
  c: number;
  a: string;
}

const TERM_CACHE = new Map<string, Term>();

function parseTerm(by: string): Term {
  let term = TERM_CACHE.get(by);
  if (term) return term;
  const str = typeof by === 'string' ? by : '';
  const colon = str.indexOf(':');
  const head = colon < 0 ? str : str.slice(0, colon);
  const arg = colon < 0 ? '' : str.slice(colon + 1);
  let c = Q_UNKNOWN;
  if (head === 'stat' && Object.prototype.hasOwnProperty.call(ZERO_STATS, arg)) c = Q_STAT;
  else if (head === 'self' && isStatus(arg)) c = Q_SELF;
  else if (head === 'target' && isStatus(arg)) c = Q_TARGET;
  else if (head === 'setCount' && colon >= 0) c = Q_SETCOUNT;
  else if (colon < 0) {
    if (str === 'targetDebuffs') c = Q_TARGET_DEBUFFS;
    else if (str === 'selfBuffs') c = Q_SELF_BUFFS;
    else if (str === 'missingHpPct') c = Q_MISSING;
    else if (str === 'targetMissingHpPct') c = Q_TARGET_MISSING;
    else if (str === 'targetMaxHp') c = Q_TARGET_MAXHP;
    else if (str === 'selfMaxHp') c = Q_SELF_MAXHP;
    else if (str === 'adjacent') c = Q_ADJACENT;
    else if (str === 'uses') c = Q_USES;
    else if (str === 'time') c = Q_TIME;
  }
  if (c === Q_UNKNOWN && typeof console !== 'undefined') {
    console.warn(`[emberwick] unknown scale term "${String(by)}" treated as 0`);
  }
  term = { c, a: arg };
  TERM_CACHE.set(by, term);
  return term;
}

// ---------------------------------------------------------------------------------------------
// Runtime shapes (supersets of the public SourceState / UnitState)
// ---------------------------------------------------------------------------------------------

interface EffRt {
  eff: Effect;
  src: SrcRt;
  trigger: Trigger;
  actions: Action[];
  /** Times the trigger occurred (for `every`). */
  occ: number;
  fires: number;
  last: number;
  limit: number;
  every: number;
  chance: number;
  icd: number;
}

interface SrcRt extends SourceState {
  /** Effective cooldown in seconds; 0 = not a cooldown source. */
  cd: number;
  /** Attribution key: `${uid}:${source.key}`. */
  akey: string;
  sid: string;
  /** Has a 'use' effect that deals attack damage. */
  isAttack: boolean;
  useEffs: EffRt[];
}

interface Unit extends UnitState {
  sources: SrcRt[];
  cds: SrcRt[];
  trig: Record<Trigger, EffRt[]>;
  foes: Unit[];
  allies: Unit[];
  stunImmune: number;
  /** Seconds of stun applied in the current chain (reset when the stun ends). */
  stunChain: number;
  lowHpDone: boolean;
  dying: boolean;
  lsFrac: number;
  /** Attribution of the status currently on this unit. */
  statusKey: Record<StatusId, string>;
  statusFrom: Record<StatusId, Unit | null>;
  thornsKey: string;
  regenKey: string;
}

export interface BattleOptions {
  /** Do not build event objects (headless balance runs). The event count is still kept. */
  quiet?: boolean;
}

// ---------------------------------------------------------------------------------------------
// Battle
// ---------------------------------------------------------------------------------------------

export class Battle {
  /** Side 0 units then side 1 units; uid = side * 10 + index. */
  readonly units: UnitState[];
  time = 0;
  done = false;
  winner: Side | null = null;
  fatigueLevel = 0;
  /** Total number of events produced so far (also counted in quiet mode). */
  eventCount = 0;

  private readonly rng: Rng;
  private readonly rec: boolean;
  private readonly all: Unit[];
  private readonly orderA: Unit[];
  private readonly orderB: Unit[];
  private readonly alive: [number, number] = [0, 0];
  private readonly dmg: Record<string, number> = {};
  private readonly healing: Record<string, number> = {};
  private readonly stepsPerTick: number;
  private readonly fatigueStartStep: number;
  private readonly fatigueEverySteps: number;
  private readonly maxSteps: number;

  private out: BattleEvent[] = NO_EVENTS;
  private stepCount = 0;
  private started = false;
  private acc = 0;
  private bonusGold = 0;
  private depth = 0;
  /** > 0 while running effects of a hit/crit/hurt/dodge trigger: attacks made in there fire no triggers. */
  private reactive = 0;
  /** > 0 while running applyDebuff effects: debuffs applied in there do not fire applyDebuff. */
  private applying = 0;

  constructor(sideA: UnitBuild[], sideB: UnitBuild[], seed: number, opts?: BattleOptions) {
    this.rng = new Rng(num(seed));
    this.rec = !(opts && opts.quiet);
    const a = (sideA || []).slice(0, 10).map((b, i) => this.makeUnit(b, 0, i));
    const b = (sideB || []).slice(0, 10).map((bd, i) => this.makeUnit(bd, 1, i));
    for (const u of a) {
      u.foes = b;
      u.allies = a;
    }
    for (const u of b) {
      u.foes = a;
      u.allies = b;
    }
    this.all = a.concat(b);
    this.units = this.all;
    this.alive[0] = a.length;
    this.alive[1] = b.length;
    // Interleaved acting orders; which side leads alternates every step.
    this.orderA = [];
    this.orderB = [];
    const n = Math.max(a.length, b.length);
    for (let i = 0; i < n; i++) {
      if (i < a.length) this.orderA.push(a[i]);
      if (i < b.length) this.orderA.push(b[i]);
      if (i < b.length) this.orderB.push(b[i]);
      if (i < a.length) this.orderB.push(a[i]);
    }
    this.stepsPerTick = Math.max(1, Math.round(BATTLE.tick / BATTLE.step));
    this.fatigueStartStep = Math.max(1, Math.round(BATTLE.fatigueStart / BATTLE.step));
    this.fatigueEverySteps = Math.max(1, Math.round(BATTLE.fatigueEvery / BATTLE.step));
    this.maxSteps = Math.max(1, Math.round(BATTLE.maxTime / BATTLE.step));
  }

  // --- public API ----------------------------------------------------------------------------

  /** Advance by exactly one BATTLE.step. Returns the events produced. */
  step(): BattleEvent[] {
    if (this.done) return NO_EVENTS;
    this.out = this.rec ? [] : NO_EVENTS;

    if (!this.started) {
      this.started = true;
      this.battleStart();
    }

    this.stepCount++;
    this.time = Math.round(this.stepCount * BATTLE.step * 1e6) / 1e6;

    this.countdown();

    const order = (this.stepCount & 1) === 1 ? this.orderA : this.orderB;
    const alive = this.alive;

    // Charge and fire.
    for (let i = 0; i < order.length; i++) {
      if (alive[0] === 0 || alive[1] === 0) break;
      const u = order[i];
      if (!u.alive || u.status.stun > 0) continue;
      let speed = (100 + u.stats.haste) / 100;
      if (speed < MIN_SPEED) speed = MIN_SPEED;
      if (u.status.haste > 0) speed *= 1 + BATTLE.hastePct / 100;
      if (u.status.slow > 0) speed *= 1 - BATTLE.slowPct / 100;
      const inc = BATTLE.step * speed;
      const cds = u.cds;
      for (let j = 0; j < cds.length; j++) {
        const s = cds[j];
        s.charge += inc;
        if (s.charge >= s.cd - EPS) {
          this.fire(u, s);
          if (!u.alive || alive[0] === 0 || alive[1] === 0) break;
        }
      }
    }

    // Status ticks.
    if (this.stepCount % this.stepsPerTick === 0 && alive[0] > 0 && alive[1] > 0) {
      for (let i = 0; i < order.length; i++) {
        const u = order[i];
        if (u.alive) this.tickUnit(u);
      }
    }

    // Fatigue.
    if (
      this.stepCount >= this.fatigueStartStep &&
      (this.stepCount - this.fatigueStartStep) % this.fatigueEverySteps === 0 &&
      alive[0] > 0 &&
      alive[1] > 0
    ) {
      this.fatigueLevel++;
      this.eventCount++;
      if (this.rec) this.out.push({ e: 'fatigue', t: this.time, level: this.fatigueLevel });
      // A flat part that bites small monsters, and a share of each unit's own maximum health
      // that no amount of bulk can outlast: ten levels of it add up to more than everything.
      const flat = this.fatigueLevel * this.fatigueLevel * 2;
      const share = (BATTLE.suddenPct * this.fatigueLevel) / 100;
      for (let i = 0; i < order.length; i++) {
        const u = order[i];
        if (!u.alive) continue;
        const amount = flat + Math.ceil(u.stats.maxHp * share);
        this.hpDamage(u, amount, false, 'fatigue', null, 'fatigue', null, false);
        this.vitals(u, null);
      }
    }

    // End of battle. If both sides fall in the same step, the player (side 0) takes it.
    if (alive[1] === 0) this.finish(0);
    else if (alive[0] === 0) this.finish(1);
    else if (this.stepCount >= this.maxSteps) this.finish(this.hpFraction(0) >= this.hpFraction(1) ? 0 : 1);

    const produced = this.out;
    this.out = NO_EVENTS;
    return produced;
  }

  /** Advance real time: accumulates dt and runs as many fixed steps as fit. Returns all events. */
  advance(dt: number): BattleEvent[] {
    if (this.done) return NO_EVENTS;
    const d = num(dt);
    if (d > 0) this.acc += d;
    let all: BattleEvent[] | null = null;
    while (!this.done && this.acc >= BATTLE.step - EPS) {
      this.acc -= BATTLE.step;
      const evs = this.step();
      if (evs.length === 0) continue;
      if (all === null) all = evs;
      else for (let i = 0; i < evs.length; i++) all.push(evs[i]);
    }
    if (this.acc < 0) this.acc = 0;
    return all === null ? NO_EVENTS : all;
  }

  result(): BattleResult {
    return {
      winner: this.winner,
      time: this.time,
      bonusGold: this.bonusGold,
      damageBySource: { ...this.dmg },
      healingBySource: { ...this.healing },
    };
  }

  // --- setup ---------------------------------------------------------------------------------

  private makeUnit(build: UnitBuild, side: Side, index: number): Unit {
    const safe: UnitBuild = build || { name: '?', visual: 'rat', stats: { ...ZERO_STATS }, sources: [] };
    const stats = computeStats(safe);
    const uid = side * 10 + index;
    const status = {} as Record<StatusId, number>;
    const statusKey = {} as Record<StatusId, string>;
    const statusFrom = {} as Record<StatusId, Unit | null>;
    for (const s of STATUS_IDS) {
      status[s] = 0;
      statusKey[s] = `${uid}:${s}`;
      statusFrom[s] = null;
    }
    status.thorns = Math.max(0, Math.round(stats.thorns));
    status.barrier = Math.max(0, Math.round(stats.barrier));
    const trig = {} as Record<Trigger, EffRt[]>;
    for (const t of TRIGGERS) trig[t] = [];

    const unit: Unit = {
      uid,
      side,
      index,
      build: safe,
      stats,
      hp: stats.maxHp,
      alive: true,
      status,
      sources: [],
      cds: [],
      trig,
      foes: [],
      allies: [],
      stunImmune: 0,
      stunChain: 0,
      lowHpDone: false,
      dying: false,
      lsFrac: 0,
      statusKey,
      statusFrom,
      thornsKey: `${uid}:thorns`,
      regenKey: `${uid}:regen`,
    };

    const sources = Array.isArray(safe.sources) ? safe.sources : [];
    for (let i = 0; i < sources.length; i++) {
      const source: Source = sources[i];
      if (!source) continue;
      const hasCd = typeof source.cooldown === 'number' && Number.isFinite(source.cooldown);
      const cd = hasCd ? Math.max(MIN_COOLDOWN, source.cooldown as number) : 0;
      const key = typeof source.key === 'string' ? source.key : `src:${i}`;
      const sr: SrcRt = {
        source,
        charge: 0,
        uses: 0,
        cd,
        akey: `${uid}:${key}`,
        sid: typeof source.id === 'string' ? source.id : key,
        isAttack: false,
        useEffs: [],
      };
      const effects = Array.isArray(source.effects) ? source.effects : [];
      for (const eff of effects) {
        if (!eff || !Array.isArray(eff.actions) || !Object.prototype.hasOwnProperty.call(trig, eff.trigger)) continue;
        const once = eff.trigger === 'lowHp' || eff.trigger === 'fatal';
        const er: EffRt = {
          eff,
          src: sr,
          trigger: eff.trigger,
          actions: eff.actions,
          occ: 0,
          fires: 0,
          last: -Infinity,
          limit: once ? 1 : eff.limit === undefined || eff.limit === null ? Infinity : Math.max(0, num(eff.limit, Infinity)),
          every: Math.max(1, Math.round(num(eff.every, 1))),
          chance: eff.chance === undefined || eff.chance === null ? 100 : num(eff.chance, 100),
          icd: Math.max(0, num(eff.icd)),
        };
        if (eff.trigger === 'use') {
          if (cd <= 0) continue; // 'use' needs a cooldown
          sr.useEffs.push(er);
          for (const a of eff.actions) {
            if (a && a.t === 'damage' && (a.kind === undefined || a.kind === 'attack')) sr.isAttack = true;
          }
        } else {
          trig[eff.trigger].push(er);
        }
      }
      if (cd > 0) {
        // Small deterministic stagger so everything does not fire on the same frame.
        sr.charge = cd * 0.15 * this.rng.next();
        unit.cds.push(sr);
      }
      unit.sources.push(sr);
    }
    return unit;
  }

  private battleStart(): void {
    // Starting thorns/barrier were applied in the constructor; announce them.
    for (const u of this.all) {
      if (u.status.thorns > 0) this.statusEvent(u, 'thorns', u.status.thorns);
      if (u.status.barrier > 0) this.statusEvent(u, 'barrier', u.status.barrier);
    }
    for (const u of this.all) {
      if (u.alive) this.runTrig(u, 'battleStart', null, null);
    }
  }

  // --- per-step phases -----------------------------------------------------------------------

  private countdown(): void {
    const all = this.all;
    for (let i = 0; i < all.length; i++) {
      const u = all[i];
      if (!u.alive) continue;
      const st = u.status;
      if (u.stunImmune > 0 && st.stun <= 0) {
        u.stunImmune -= BATTLE.step;
        if (u.stunImmune < 1e-6) u.stunImmune = 0;
      }
      for (let k = 0; k < DURATION_IDS.length; k++) {
        const id = DURATION_IDS[k];
        const v = st[id];
        if (v <= 0) continue;
        const next = v - BATTLE.step;
        if (next <= 1e-6) {
          st[id] = 0;
          this.statusEvent(u, id, -v);
          if (id === 'stun') this.stunEnded(u);
        } else {
          st[id] = next;
        }
      }
    }
  }

  private fire(u: Unit, s: SrcRt): void {
    let rest = s.charge - s.cd;
    if (rest < 0) rest = 0;
    if (rest > s.cd) rest = s.cd;
    s.charge = rest;
    s.uses++;
    const target = this.front(u);
    this.eventCount++;
    if (this.rec) {
      this.out.push({ e: 'use', t: this.time, uid: u.uid, sourceKey: s.source.key, sourceId: s.sid, targetUid: target ? target.uid : null, attack: s.isAttack });
    }
    const bleed = u.status.bleed;
    if (bleed > 0) {
      const from = u.statusFrom.bleed;
      this.hpDamage(u, bleed, false, 'bleed', from, u.statusKey.bleed, null, false);
      this.vitals(u, from);
      if (!u.alive) return;
    }
    const effs = s.useEffs;
    for (let i = 0; i < effs.length; i++) {
      this.fireEffect(u, effs[i], target);
      if (!u.alive) return;
    }
    this.runTrig(u, 'itemUse', target, s);
  }

  private tickUnit(u: Unit): void {
    const st = u.status;
    if (st.poison > 0) {
      const from = u.statusFrom.poison;
      this.hpDamage(u, st.poison, false, 'poison', from, u.statusKey.poison, null, false);
      this.vitals(u, from);
      if (!u.alive) return;
    }
    if (st.burn > 0) {
      const from = u.statusFrom.burn;
      const stacks = st.burn;
      this.hpDamage(u, stacks, false, 'burn', from, u.statusKey.burn, null, false);
      this.vitals(u, from);
      if (!u.alive) return;
      // The stacks that dealt the damage decay; burn added by reactions during the tick is kept.
      const lose = Math.min(st.burn, Math.max(1, Math.round(stacks * BURN_DECAY)));
      if (lose > 0) this.setStatus(u, 'burn', st.burn - lose);
    }
    if (st.bleed > 0) this.setStatus(u, 'bleed', st.bleed - 1);
    const regen = u.stats.regen + st.regen;
    if (regen > 0) this.heal(u, regen, false, u.regenKey);
    if (st.regen > 0) this.setStatus(u, 'regen', st.regen - 1);
    this.runTrig(u, 'tick', null, null);
  }

  private finish(winner: Side): void {
    if (this.done) return;
    this.done = true;
    this.winner = winner;
    this.eventCount++;
    if (this.rec) this.out.push({ e: 'end', t: this.time, winner });
  }

  private hpFraction(side: Side): number {
    let hp = 0;
    let max = 0;
    for (const u of this.all) {
      if (u.side !== side) continue;
      max += u.stats.maxHp;
      if (u.alive) hp += u.hp;
    }
    return max > 0 ? hp / max : 0;
  }

  // --- targeting -----------------------------------------------------------------------------

  /** Front-most living enemy of `u` (lowest index alive). */
  private front(u: Unit): Unit | null {
    const foes = u.foes;
    for (let i = 0; i < foes.length; i++) if (foes[i].alive) return foes[i];
    return null;
  }

  private naturalEnemy(owner: Unit, natural: Unit | null): Unit | null {
    if (natural && natural.alive && natural.side !== owner.side) return natural;
    return this.front(owner);
  }

  private randomFoe(owner: Unit): Unit | null {
    const foes = owner.foes;
    let n = 0;
    for (let i = 0; i < foes.length; i++) if (foes[i].alive) n++;
    if (n === 0) return null;
    let pick = n > 1 ? this.rng.int(n) : 0;
    for (let i = 0; i < foes.length; i++) {
      if (!foes[i].alive) continue;
      if (pick === 0) return foes[i];
      pick--;
    }
    return null;
  }

  // --- effects -------------------------------------------------------------------------------

  private runTrig(u: Unit, trigger: Trigger, target: Unit | null, except: SrcRt | null): void {
    const list = u.trig[trigger];
    for (let i = 0; i < list.length; i++) {
      const er = list[i];
      if (er.src === except) continue;
      this.fireEffect(u, er, target);
    }
  }

  /** Apply gating and run the effect's actions. Returns true if it fired. */
  private fireEffect(u: Unit, er: EffRt, target: Unit | null): boolean {
    if (!u.alive || this.depth >= MAX_DEPTH) return false;
    if (er.fires >= er.limit) return false;
    er.occ++;
    if (er.every > 1 && er.occ % er.every !== 0) return false;
    if (er.icd > 0 && this.time - er.last < er.icd - EPS) return false;
    const when = er.eff.when;
    if (when && when.length) {
      const t = this.naturalEnemy(u, target);
      for (let i = 0; i < when.length; i++) {
        const c = when[i];
        if (!c) continue;
        const v = this.quantity(c.by, u, t, er.src);
        if (typeof c.min === 'number' && v < c.min) return false;
        if (typeof c.max === 'number' && v > c.max) return false;
      }
    }
    if (er.chance < 100 && !(this.rng.next() * 100 < er.chance)) return false;

    er.fires++;
    er.last = this.time;
    if (er.trigger !== 'use') {
      this.eventCount++;
      if (this.rec) this.out.push({ e: 'proc', t: this.time, uid: u.uid, sourceKey: er.src.source.key, sourceId: er.src.sid });
    }
    this.depth++;
    const actions = er.actions;
    for (let i = 0; i < actions.length; i++) {
      const a = actions[i];
      if (a) this.runAction(er, a, u, target);
      if (!u.alive) break;
    }
    this.depth--;
    return true;
  }

  private runAction(er: EffRt, a: Action, owner: Unit, natural: Unit | null): void {
    switch (a.t) {
      case 'damage': {
        let hits = Math.round(num(a.hits, 1));
        if (hits < 1) hits = 1;
        if (hits > MAX_HITS) hits = MAX_HITS;
        const sel: TargetSel = a.to || 'enemy';
        for (let h = 0; h < hits; h++) {
          if (!owner.alive) break;
          this.dispatch(er, a, owner, natural, sel);
        }
        return;
      }
      case 'status':
        if (!isStatus(a.status)) return;
        this.dispatch(er, a, owner, natural, a.to || (STATUS_INFO[a.status].kind === 'debuff' ? 'enemy' : 'self'));
        return;
      case 'multiplyStatus':
        if (!isStatus(a.status)) return;
        this.dispatch(er, a, owner, natural, a.to || (STATUS_INFO[a.status].kind === 'debuff' ? 'enemy' : 'self'));
        return;
      case 'strip':
        if (!isStatus(a.status)) return;
        this.dispatch(er, a, owner, natural, a.to || 'enemy');
        return;
      case 'heal':
      case 'cleanse':
      case 'stat':
        this.dispatch(er, a, owner, natural, a.to || 'self');
        return;
      case 'charge':
        this.doCharge(er, owner, num(a.seconds), a.which || 'all');
        return;
      case 'gold':
        if (owner.side === 0) this.bonusGold += Math.max(0, Math.round(num(a.amount)));
        return;
      default:
        return;
    }
  }

  private dispatch(er: EffRt, a: Action, owner: Unit, natural: Unit | null, sel: TargetSel): void {
    switch (sel) {
      case 'self':
        this.applyTo(er, a, owner, owner);
        return;
      case 'enemy': {
        const t = this.naturalEnemy(owner, natural);
        if (t) this.applyTo(er, a, owner, t);
        return;
      }
      case 'randomEnemy': {
        const t = this.randomFoe(owner);
        if (t) this.applyTo(er, a, owner, t);
        return;
      }
      case 'allEnemies': {
        const foes = owner.foes;
        for (let i = 0; i < foes.length; i++) if (foes[i].alive) this.applyTo(er, a, owner, foes[i]);
        return;
      }
      case 'allAllies': {
        const allies = owner.allies;
        for (let i = 0; i < allies.length; i++) if (allies[i].alive) this.applyTo(er, a, owner, allies[i]);
        return;
      }
      default:
        return;
    }
  }

  private applyTo(er: EffRt, a: Action, owner: Unit, tgt: Unit): void {
    if (!tgt.alive) return;
    switch (a.t) {
      case 'damage': {
        const kind = a.kind || (er.trigger === 'use' ? 'attack' : 'proc');
        const raw = Math.max(0, this.amount(a.amount, owner, tgt, er.src));
        if (kind === 'attack') {
          this.attack(er, a.attackScale, a.bonusCrit, raw, owner, tgt);
        } else if (kind === 'pure') {
          const n = Math.round(raw);
          if (n <= 0) return;
          this.hpDamage(tgt, n, false, 'pure', owner, er.src.akey, er.src.sid, false);
          this.vitals(tgt, owner);
        } else {
          if (raw <= 0) return;
          let v = raw;
          if (tgt.status.exposed > 0) v *= 1 + BATTLE.exposedPct / 100;
          const armor = tgt.stats.armor;
          if (armor > 0) v *= BATTLE.armorK / (BATTLE.armorK + armor);
          const n = Math.max(1, Math.round(v));
          this.hpDamage(tgt, n, true, 'proc', owner, er.src.akey, er.src.sid, false);
          this.vitals(tgt, owner);
        }
        return;
      }
      case 'status':
        this.applyStatus(tgt, a.status, this.amount(a.stacks, owner, tgt, er.src), owner, er.src);
        return;
      case 'heal': {
        const n = Math.round(this.amount(a.amount, owner, tgt, er.src));
        if (n > 0) this.heal(tgt, n, false, er.src.akey);
        return;
      }
      case 'cleanse': {
        let count = Math.round(num(a.count, 1));
        while (count-- > 0) {
          let worst: StatusId | null = null;
          if (tgt.status.stun > 0) worst = 'stun';
          else {
            let best = 0;
            for (let i = 0; i < DEBUFFS.length; i++) {
              const v = tgt.status[DEBUFFS[i]];
              if (v > best) {
                best = v;
                worst = DEBUFFS[i];
              }
            }
          }
          if (worst === null) break;
          this.setStatus(tgt, worst, 0);
          if (worst === 'stun') this.stunEnded(tgt);
        }
        return;
      }
      case 'strip': {
        const cur = tgt.status[a.status];
        if (cur <= 0) return;
        let take = a.stacks === 'all' ? cur : Math.max(0, this.amount(a.stacks, owner, tgt, er.src));
        if (STATUS_INFO[a.status].mode === 'intensity') take = Math.round(take);
        if (take <= 0) return;
        const next = cur - take;
        this.setStatus(tgt, a.status, next > 1e-6 ? next : 0);
        if (a.status === 'stun' && tgt.status.stun <= 0) this.stunEnded(tgt);
        return;
      }
      case 'multiplyStatus': {
        const cur = tgt.status[a.status];
        if (cur <= 0) return;
        let next = cur * Math.max(0, num(a.factor, 1));
        if (STATUS_INFO[a.status].mode === 'intensity') next = Math.round(next);
        else next = Math.round(next * 100) / 100;
        if (!Number.isFinite(next)) return;
        if (a.status === 'stun' && next > cur) {
          // Multiplying a stun obeys the same chain budget as applying one.
          const room = Math.max(0, STUN_TOTAL - tgt.stunChain);
          if (next - cur > room) next = cur + room;
          tgt.stunChain += next - cur;
        }
        if (next === cur) return;
        this.setStatus(tgt, a.status, next);
        if (next > cur) {
          tgt.statusKey[a.status] = er.src.akey;
          tgt.statusFrom[a.status] = owner;
        } else if (a.status === 'stun' && next <= 0) {
          this.stunEnded(tgt);
        }
        return;
      }
      case 'stat': {
        const k = a.stat;
        if (!Object.prototype.hasOwnProperty.call(ZERO_STATS, k)) return;
        // Stat changes may be negative (e.g. shredding armor), so no min-0 clamp here.
        const d = Math.round(this.amount(a.amount, owner, tgt, er.src));
        if (d === 0) return;
        const before = tgt.stats[k];
        let after = before + d;
        if (k === 'maxHp' && after < 1) after = 1;
        if (k === 'haste' && after < BATTLE.minHaste) after = BATTLE.minHaste;
        if (after === before) return;
        tgt.stats[k] = after;
        if (k === 'maxHp') {
          if (after > before) tgt.hp = Math.min(after, tgt.hp + (after - before));
          else if (tgt.hp > after) tgt.hp = after;
        }
        this.eventCount++;
        if (this.rec) this.out.push({ e: 'stat', t: this.time, uid: tgt.uid, stat: k, delta: after - before });
        return;
      }
      default:
        return;
    }
  }

  private doCharge(er: EffRt, owner: Unit, seconds: number, which: string): void {
    if (seconds === 0) return;
    const cds = owner.cds;
    const self = er.src;
    if (which === 'self') {
      if (self.cd > 0) this.addCharge(self, seconds);
    } else if (which === 'random') {
      let n = 0;
      for (let i = 0; i < cds.length; i++) if (cds[i] !== self) n++;
      if (n === 0) return;
      let pick = n > 1 ? this.rng.int(n) : 0;
      for (let i = 0; i < cds.length; i++) {
        if (cds[i] === self) continue;
        if (pick === 0) {
          this.addCharge(cds[i], seconds);
          return;
        }
        pick--;
      }
    } else {
      const others = which === 'others';
      for (let i = 0; i < cds.length; i++) {
        if (others && cds[i] === self) continue;
        this.addCharge(cds[i], seconds);
      }
    }
  }

  /** Charge is clamped to [0, cooldown]: a source pushed to ready fires on its next charge pass,
   *  and every source fires at most once per step, so charge loops stay bounded. */
  private addCharge(s: SrcRt, seconds: number): void {
    let c = s.charge + seconds;
    if (c > s.cd) c = s.cd;
    if (c < 0) c = 0;
    s.charge = c;
  }

  // --- numbers -------------------------------------------------------------------------------

  private amount(al: AmountLike, owner: Unit, target: Unit | null, src: SrcRt): number {
    if (typeof al === 'number') return Number.isFinite(al) ? al : 0;
    if (!al) return 0;
    let v = num(al.base);
    const scale = al.scale;
    if (scale) {
      for (let i = 0; i < scale.length; i++) {
        const term = scale[i];
        if (term) v += num(term.mult) * this.quantity(term.by, owner, target, src);
      }
    }
    return Number.isFinite(v) ? v : 0;
  }

  private quantity(by: string, owner: Unit, target: Unit | null, src: SrcRt): number {
    const term = parseTerm(by);
    switch (term.c) {
      case Q_STAT:
        return owner.stats[term.a as StatKey];
      case Q_SELF:
        return owner.status[term.a as StatusId];
      case Q_TARGET:
        return target ? target.status[term.a as StatusId] : 0;
      case Q_TARGET_DEBUFFS: {
        if (!target) return 0;
        let n = 0;
        for (let i = 0; i < DEBUFFS.length; i++) if (target.status[DEBUFFS[i]] > 0) n++;
        return n;
      }
      case Q_SELF_BUFFS: {
        let n = 0;
        for (let i = 0; i < BUFFS.length; i++) if (owner.status[BUFFS[i]] > 0) n++;
        return n;
      }
      case Q_MISSING:
        return (1 - owner.hp / owner.stats.maxHp) * 100;
      case Q_TARGET_MISSING:
        return target ? (1 - target.hp / target.stats.maxHp) * 100 : 0;
      case Q_TARGET_MAXHP:
        return target ? target.stats.maxHp : 0;
      case Q_SELF_MAXHP:
        return owner.stats.maxHp;
      case Q_ADJACENT:
        return num(src.source.adjacent);
      case Q_SETCOUNT: {
        const counts = owner.build.setCounts;
        return counts ? num(counts[term.a]) : 0;
      }
      case Q_USES:
        return src.uses;
      case Q_TIME:
        return this.time;
      default:
        return 0;
    }
  }

  // --- damage, healing, statuses -------------------------------------------------------------

  private attack(er: EffRt, attackScale: number | undefined, bonusCrit: number | undefined, raw: number, owner: Unit, tgt: Unit): void {
    const reactive = this.reactive > 0;

    // Miss checks: blind, evade, dodge.
    let miss: 'blind' | 'evade' | 'dodge' | null = null;
    if (owner.status.blind > 0 && this.rng.next() * 100 < BATTLE.blindMiss) miss = 'blind';
    else if (tgt.status.evade > 0) {
      this.setStatus(tgt, 'evade', tgt.status.evade - 1);
      miss = 'evade';
    } else {
      const dodge = tgt.stats.dodge > BATTLE.dodgeCap ? BATTLE.dodgeCap : tgt.stats.dodge;
      if (dodge > 0 && this.rng.next() * 100 < dodge) miss = 'dodge';
    }
    if (miss !== null) {
      this.eventCount++;
      if (this.rec) this.out.push({ e: 'miss', t: this.time, uid: tgt.uid, fromUid: owner.uid, reason: miss });
      if (!reactive) {
        this.reactive++;
        this.runTrig(tgt, 'dodge', owner, null);
        this.reactive--;
      }
      return;
    }

    let v = raw + owner.stats.attack * num(attackScale, 1) + owner.status.might;
    const critChance = owner.stats.crit + num(bonusCrit);
    const crit = critChance > 0 && this.rng.next() * 100 < critChance;
    if (crit) v *= 1 + (BATTLE.baseCritBonus + owner.stats.critDmg) / 100;
    if (owner.status.weak > 0) v *= 1 - BATTLE.weakPct / 100;
    if (tgt.status.exposed > 0) v *= 1 + BATTLE.exposedPct / 100;
    const armor = tgt.stats.armor;
    if (armor > 0) v *= BATTLE.armorK / (BATTLE.armorK + armor);
    let n = Number.isFinite(v) ? Math.round(v) : 1;
    if (n < 1) n = 1;

    const dealt = this.hpDamage(tgt, n, true, 'attack', owner, er.src.akey, er.src.sid, crit);

    const ls = owner.stats.lifesteal;
    if (ls > 0 && dealt > 0 && owner.alive) {
      // Carry the fraction so small hits with low lifesteal still add up.
      owner.lsFrac += (dealt * ls) / 100;
      const h = Math.floor(owner.lsFrac + EPS);
      if (h >= 1) {
        owner.lsFrac -= h;
        this.heal(owner, h, true, er.src.akey);
      }
    }

    if (!reactive) {
      this.reactive++;
      this.runTrig(owner, 'hit', tgt, null);
      if (crit) this.runTrig(owner, 'crit', tgt, null);
      // 'hurt' only fires for a unit that survived the hit.
      if (tgt.alive && tgt.hp > 0) this.runTrig(tgt, 'hurt', owner, null);
      this.reactive--;
    }

    const thorns = tgt.status.thorns;
    if (thorns > 0 && owner.alive && owner !== tgt) {
      this.hpDamage(owner, thorns, false, 'thorns', tgt, tgt.thornsKey, null, false);
    }

    this.vitals(tgt, owner);
    this.vitals(owner, tgt);
  }

  /**
   * Remove hp (after barrier when `useBarrier`). Does NOT resolve death: callers follow up with
   * `vitals`. Returns hp + barrier actually removed.
   */
  private hpDamage(
    tgt: Unit,
    n: number,
    useBarrier: boolean,
    kind: DamageKind,
    from: Unit | null,
    key: string,
    sourceId: string | null,
    crit: boolean,
  ): number {
    if (!tgt.alive || !(n > 0)) return 0;
    let absorbed = 0;
    if (useBarrier && tgt.status.barrier > 0) {
      absorbed = tgt.status.barrier < n ? tgt.status.barrier : n;
      this.setStatus(tgt, 'barrier', tgt.status.barrier - absorbed);
    }
    const rest = n - absorbed;
    const lost = rest < tgt.hp ? rest : tgt.hp > 0 ? tgt.hp : 0;
    tgt.hp -= lost;
    this.eventCount++;
    if (this.rec) {
      this.out.push({ e: 'damage', t: this.time, uid: tgt.uid, fromUid: from ? from.uid : null, amount: rest, absorbed, kind, crit, sourceId });
    }
    const total = lost + absorbed;
    if (total > 0) this.dmg[key] = (this.dmg[key] || 0) + total;
    return total;
  }

  /** Resolve death (with 'fatal' saves) and the once-per-battle 'lowHp' trigger. */
  private vitals(u: Unit, killer: Unit | null): void {
    if (!u.alive || u.dying) return;
    if (u.hp <= 0) {
      u.hp = 0;
      u.dying = true;
      const fatal = u.trig.fatal;
      let savedBy: string | null = null;
      for (let i = 0; i < fatal.length && u.hp <= 0; i++) {
        if (this.fireEffect(u, fatal[i], killer) && u.hp > 0) savedBy = fatal[i].src.sid;
      }
      u.dying = false;
      if (u.hp > 0) {
        if (u.hp > u.stats.maxHp) u.hp = u.stats.maxHp;
        this.eventCount++;
        if (this.rec) this.out.push({ e: 'saved', t: this.time, uid: u.uid, sourceId: savedBy || '' });
      } else {
        u.hp = 0;
        u.alive = false;
        this.alive[u.side]--;
        this.eventCount++;
        if (this.rec) this.out.push({ e: 'death', t: this.time, uid: u.uid, killerUid: killer ? killer.uid : null });
        if (killer && killer.alive && killer.side !== u.side) this.runTrig(killer, 'kill', u, null);
        return;
      }
    }
    if (!u.lowHpDone && u.hp <= u.stats.maxHp * LOW_HP_FRACTION) {
      u.lowHpDone = true;
      this.runTrig(u, 'lowHp', killer, null);
    }
  }

  private heal(u: Unit, amount: number, lifesteal: boolean, key: string): void {
    if (!u.alive || !(amount > 0)) return;
    let n = amount;
    // In sudden death healing fades level by level until there is none, so nothing can out-heal it.
    if (this.fatigueLevel > 0) {
      n = Math.round(n * Math.max(0, 1 - this.fatigueLevel / BATTLE.suddenHealFade));
    }
    const room = u.stats.maxHp - u.hp;
    if (n > room) n = room;
    if (n <= 0) return;
    u.hp += n;
    this.eventCount++;
    if (this.rec) this.out.push({ e: 'heal', t: this.time, uid: u.uid, amount: n, lifesteal });
    this.healing[key] = (this.healing[key] || 0) + n;
  }

  private applyStatus(tgt: Unit, status: StatusId, stacks: number, owner: Unit, src: SrcRt): void {
    if (!tgt.alive || !(stacks > 0)) return;
    const info = STATUS_INFO[status];
    const hostile = owner.side !== tgt.side;
    let amt = stacks;
    if (info.mode === 'intensity') {
      if (hostile && (status === 'poison' || status === 'burn' || status === 'bleed')) {
        amt = Math.max(1, Math.round(amt * (1 + owner.stats.potency / 100)));
      } else {
        amt = Math.round(amt);
      }
    } else {
      // Durations keep fractions of a second.
      amt = Math.round(amt * 100) / 100;
    }
    if (!(amt > 0)) return;
    const cur = tgt.status[status];
    let next = cur + amt;
    if (status === 'stun') {
      if (tgt.stunImmune > 0) return;
      // One application adds at most 2s, and one unbroken chain of stuns adds at most 3s in
      // total; then the 4s immunity starts. (Without the chain budget a stun re-applied before
      // it ran out could keep a unit locked forever.)
      let add = amt > STUN_PER_APPLICATION ? STUN_PER_APPLICATION : amt;
      const room = STUN_TOTAL - tgt.stunChain;
      if (add > room) add = room;
      if (!(add > 1e-6)) return;
      tgt.stunChain += add;
      next = cur + add;
    }
    if (!(next > cur)) return;
    tgt.status[status] = next;
    this.statusEvent(tgt, status, next - cur);
    tgt.statusKey[status] = src.akey;
    tgt.statusFrom[status] = owner;
    if (hostile && info.kind === 'debuff' && this.applying === 0 && owner.alive) {
      this.applying++;
      this.runTrig(owner, 'applyDebuff', tgt, null);
      this.applying--;
    }
  }

  private stunEnded(u: Unit): void {
    u.stunImmune = STUN_IMMUNITY;
    u.stunChain = 0;
  }

  private setStatus(u: Unit, status: StatusId, value: number): void {
    const cur = u.status[status];
    const next = value > 0 ? value : 0;
    if (next === cur) return;
    u.status[status] = next;
    this.statusEvent(u, status, next - cur);
  }

  private statusEvent(u: Unit, status: StatusId, delta: number): void {
    this.eventCount++;
    if (this.rec) this.out.push({ e: 'status', t: this.time, uid: u.uid, status, delta, total: u.status[status] });
  }
}

/** Run a battle to completion without building event objects. `events` is the event count. */
export function simulate(sideA: UnitBuild[], sideB: UnitBuild[], seed: number): BattleResult & { events: number } {
  const battle = new Battle(sideA, sideB, seed, { quiet: true });
  while (!battle.done) battle.step();
  const r = battle.result() as BattleResult & { events: number };
  r.events = battle.eventCount;
  return r;
}
