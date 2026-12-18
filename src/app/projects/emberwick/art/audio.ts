/**
 * Emberwick audio: everything is synthesised at runtime with the Web Audio API.
 * No assets. The context is created lazily on the first resume() (user gesture).
 *
 * Signal flow:
 *   sfx voices ─► sfxBus ─┐
 *   bed layers ─► bedBus ─┼─► compressor ─► master ─► destination
 *   sends ─► convolver ─► reverbReturn ─┘
 */

export type SfxName =
  | 'click' | 'hover' | 'buy' | 'sell' | 'place' | 'rotate' | 'reroll' | 'error' | 'unlockCell' | 'freeze'
  | 'coin' | 'boon' | 'heroPick' | 'roundStart' | 'bossIntro' | 'victory' | 'defeat' | 'runWon' | 'runLost'
  | 'attack' | 'hit' | 'crit' | 'miss' | 'heal' | 'barrier' | 'death' | 'bossDeath' | 'saved' | 'fatigue' | 'cast'
  | 'poison' | 'burn' | 'bleed' | 'blind' | 'slow' | 'weak' | 'exposed' | 'stun' | 'regen' | 'might' | 'thorns' | 'evade' | 'haste';

type Mood = -1 | 0 | 1 | 2 | 3 | 4;
type Timer = ReturnType<typeof setTimeout>;

const SFX_BUS_GAIN = 0.8;
const BED_BUS_GAIN = 1.0;
const REVERB_RETURN = 0.55;
const VOICE_CAP = 24;
const VOICE_CAP_PRIORITY = 30;
const SILENT = 0.0001;

const rnd = (a: number, b: number): number => a + Math.random() * (b - a);
const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const midi = (n: number): number => 440 * Math.pow(2, (n - 69) / 12);
const noop = (): void => undefined;

interface ToneOpts {
  /** attack seconds */
  a?: number;
  /** glide target frequency */
  to?: number;
  /** glide duration (defaults to dur) */
  glide?: number;
  /** lowpass cutoff applied to this tone */
  lp?: number;
  /** vibrato [rateHz, depthHz] */
  vib?: [number, number];
}

interface NoiseOpts {
  a?: number;
  /** filter frequency sweep target */
  to?: number;
}

/**
 * A short-lived group of nodes sharing one output gain. Everything created through it is
 * tracked so the owner can stop + disconnect the lot once `end` (context time) has passed.
 */
class Voice {
  readonly out: GainNode;
  end = 0;
  private readonly nodes: AudioNode[] = [];
  private readonly srcs: AudioScheduledSourceNode[] = [];

  constructor(
    private readonly ctx: AudioContext,
    private readonly noiseBuf: AudioBuffer,
    dest: AudioNode,
    level: number,
    pan: number,
    wetDest: AudioNode | null,
    wet: number,
    private readonly pitch: number,
    readonly sfx: boolean,
  ) {
    this.out = ctx.createGain();
    this.out.gain.value = level;
    this.nodes.push(this.out);
    if (pan !== 0 && typeof ctx.createStereoPanner === 'function') {
      const p = ctx.createStereoPanner();
      p.pan.value = clamp(pan, -1, 1);
      this.out.connect(p);
      p.connect(dest);
      this.nodes.push(p);
    } else {
      this.out.connect(dest);
    }
    if (wetDest && wet > 0) {
      const send = ctx.createGain();
      send.gain.value = wet;
      this.out.connect(send);
      send.connect(wetDest);
      this.nodes.push(send);
    }
    this.end = ctx.currentTime + 0.2;
  }

  private env(t: number, dur: number, peak: number, attack: number): GainNode {
    const g = this.ctx.createGain();
    const p = Math.max(peak, SILENT * 2);
    const a = Math.min(Math.max(attack, 0.002), dur * 0.8);
    g.gain.setValueAtTime(SILENT, t);
    g.gain.linearRampToValueAtTime(p, t + a);
    g.gain.exponentialRampToValueAtTime(SILENT, t + dur);
    this.nodes.push(g);
    return g;
  }

  private mark(stopAt: number): void {
    if (stopAt + 0.15 > this.end) this.end = stopAt + 0.15;
  }

  /** Enveloped oscillator. */
  tone(type: OscillatorType, freq: number, t: number, dur: number, peak: number, o?: ToneOpts): void {
    const ctx = this.ctx;
    const f0 = clamp(freq * this.pitch, 20, 14000);
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(f0, t);
    if (o?.to !== undefined) {
      const f1 = clamp(o.to * this.pitch, 20, 14000);
      osc.frequency.exponentialRampToValueAtTime(f1, t + Math.max(0.005, o.glide ?? dur));
    }
    if (o?.vib) {
      const lfo = ctx.createOscillator();
      const depth = ctx.createGain();
      lfo.frequency.value = o.vib[0];
      depth.gain.value = o.vib[1];
      lfo.connect(depth);
      depth.connect(osc.frequency);
      lfo.start(t);
      lfo.stop(t + dur + 0.03);
      this.srcs.push(lfo);
      this.nodes.push(depth);
    }
    const g = this.env(t, dur, peak, o?.a ?? 0.003);
    if (o?.lp !== undefined) {
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = o.lp;
      lp.Q.value = 0.5;
      osc.connect(lp);
      lp.connect(g);
      this.nodes.push(lp);
    } else {
      osc.connect(g);
    }
    g.connect(this.out);
    osc.start(t);
    osc.stop(t + dur + 0.03);
    this.srcs.push(osc);
    this.mark(t + dur + 0.03);
  }

  /** Enveloped, filtered noise burst. */
  noise(t: number, dur: number, peak: number, type: BiquadFilterType, freq: number, q: number, o?: NoiseOpts): void {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(clamp(freq, 30, 16000), t);
    if (o?.to !== undefined) f.frequency.exponentialRampToValueAtTime(clamp(o.to, 30, 16000), t + dur);
    f.Q.value = q;
    const g = this.env(t, dur, peak, o?.a ?? 0.002);
    src.connect(f);
    f.connect(g);
    g.connect(this.out);
    src.start(t, Math.random() * Math.max(0, this.noiseBuf.duration - 0.1));
    src.stop(t + dur + 0.03);
    this.srcs.push(src);
    this.nodes.push(f);
    this.mark(t + dur + 0.03);
  }

  /** Two-operator FM bell: bright strike that mellows into a sine. */
  bell(freq: number, t: number, dur: number, peak: number, ratio = 3.5, index = 1.2, attack = 0.004): void {
    const ctx = this.ctx;
    const f = clamp(freq * this.pitch, 20, 9000);
    const car = ctx.createOscillator();
    const mod = ctx.createOscillator();
    const modGain = ctx.createGain();
    car.frequency.setValueAtTime(f, t);
    mod.frequency.setValueAtTime(Math.min(f * ratio, 16000), t);
    const dev = Math.max(index * f, 1);
    modGain.gain.setValueAtTime(dev, t);
    modGain.gain.exponentialRampToValueAtTime(Math.max(dev * 0.02, 0.01), t + dur * 0.35);
    mod.connect(modGain);
    modGain.connect(car.frequency);
    const g = this.env(t, dur, peak, attack);
    car.connect(g);
    g.connect(this.out);
    car.start(t);
    mod.start(t);
    car.stop(t + dur + 0.03);
    mod.stop(t + dur + 0.03);
    this.srcs.push(car, mod);
    this.nodes.push(modGain);
    this.mark(t + dur + 0.03);
  }

  /** Wooden piece on a board. Total peak is about 1.75 x `peak`. */
  knock(t: number, freq: number, peak: number, dur = 0.09): void {
    this.noise(t, 0.03, peak * 0.5, 'bandpass', freq * 6, 1.2);
    this.tone('sine', freq * 1.3, t, dur, peak, { to: freq, glide: 0.03, a: 0.002 });
    this.tone('triangle', freq * 2.4, t, dur * 0.5, peak * 0.25, { a: 0.002 });
  }

  /** Small brass / glass ping. Total peak is about 1.45 x `peak`. */
  ping(t: number, freq: number, peak: number, dur = 0.3): void {
    this.tone('sine', freq, t, dur, peak, { a: 0.002 });
    this.tone('sine', freq * 2.76, t, dur * 0.55, peak * 0.33, { a: 0.002 });
    this.tone('sine', freq * 5.4, t, dur * 0.25, peak * 0.12, { a: 0.002 });
  }

  /** Dry little tick (felt, latch, ratchet). */
  tick(t: number, freq: number, peak: number): void {
    this.noise(t, 0.018, peak, 'bandpass', freq, 2.5);
  }

  /** Soft breath of air: a candle going out, dust settling. */
  puff(t: number, peak: number, dur = 0.4): void {
    this.noise(t, dur, peak, 'lowpass', 1900, 0.6, { a: 0.025, to: 260 });
  }

  dispose(): void {
    for (const s of this.srcs) {
      try { s.stop(); } catch { /* already stopped */ }
      try { s.disconnect(); } catch { /* ignore */ }
    }
    for (const n of this.nodes) {
      try { n.disconnect(); } catch { /* ignore */ }
    }
    this.srcs.length = 0;
    this.nodes.length = 0;
  }
}

/* ------------------------------------------------------------------------------------------ */
/* One-shot recipes. (v, t, k): voice, start time, intensity 0..1. Peaks sum to <= ~0.5.       */
/* ------------------------------------------------------------------------------------------ */

type Recipe = (v: Voice, t: number, k: number) => void;

const D4 = midi(62), A4 = midi(69), D5 = midi(74), E5 = midi(76), F5 = midi(77), A5 = midi(81), B5 = midi(83);
const C6 = midi(84), D6 = midi(86), E6 = midi(88), Fs6 = midi(90), A6 = midi(93);

/** Music-box note used by the fanfares. */
const box = (v: Voice, t: number, f: number, peak: number, dur = 1.1): void => {
  v.bell(f, t, dur, peak, 4, 0.8);
  v.tick(t, 3200, peak * 0.25);
};

const SFX: Record<SfxName, Recipe> = {
  // ---- UI ----
  click: (v, t) => {
    v.knock(t, 340, 0.07, 0.04);
  },
  hover: (v, t) => {
    v.tick(t, 2300, 0.03);
  },
  buy: (v, t) => {
    v.knock(t, 230, 0.16, 0.09);
    v.ping(t + 0.05, 2350, 0.07, 0.22);
    v.ping(t + 0.11, 3140, 0.06, 0.26);
  },
  sell: (v, t) => {
    v.ping(t, 2900, 0.07, 0.2);
    v.ping(t + 0.06, 2200, 0.07, 0.24);
    v.noise(t + 0.1, 0.07, 0.12, 'lowpass', 320, 0.7);
  },
  place: (v, t) => {
    v.knock(t, 240, 0.2, 0.1);
    v.noise(t, 0.06, 0.12, 'lowpass', 300, 0.7);
  },
  rotate: (v, t) => {
    v.knock(t, 430, 0.08, 0.035);
    v.knock(t + 0.045, 530, 0.07, 0.035);
  },
  reroll: (v, t) => {
    let at = t;
    for (let i = 0; i < 6; i++) {
      v.knock(at, rnd(300, 620), 0.11 * (1 - i * 0.12), 0.045);
      at += rnd(0.028, 0.06);
    }
  },
  error: (v, t) => {
    v.knock(t, 150, 0.12, 0.07);
    v.knock(t + 0.09, 132, 0.1, 0.08);
  },
  unlockCell: (v, t) => {
    v.tick(t, 3400, 0.1);
    v.knock(t + 0.03, 300, 0.12, 0.07);
    v.ping(t + 0.07, 1320, 0.09, 0.5);
    v.ping(t + 0.15, 1976, 0.06, 0.5);
  },
  freeze: (v, t) => {
    v.noise(t, 0.16, 0.04, 'highpass', 6000, 0.7, { a: 0.03 });
    v.ping(t, 2100, 0.07, 0.3);
    v.ping(t + 0.045, 2800, 0.06, 0.3);
    v.ping(t + 0.09, 3520, 0.05, 0.4);
  },
  coin: (v, t) => {
    v.ping(t, 2400, 0.1, 0.22);
    v.ping(t + 0.055, 3200, 0.1, 0.28);
  },
  boon: (v, t) => {
    box(v, t, D5, 0.11, 1.4);
    box(v, t + 0.12, A5, 0.1, 1.4);
    box(v, t + 0.24, D6, 0.09, 1.6);
    box(v, t + 0.38, Fs6, 0.08, 2.0);
  },
  heroPick: (v, t) => {
    v.knock(t, 200, 0.2, 0.12);
    v.bell(D4, t + 0.03, 1.6, 0.1, 3.5, 1.0);
    v.bell(A4, t + 0.03, 1.6, 0.07, 3.5, 0.8);
  },
  roundStart: (v, t) => {
    // a match struck, the flare, then a small bell tap
    v.noise(t, 0.13, 0.13, 'bandpass', 1500, 1.5, { a: 0.01, to: 4600 });
    v.noise(t + 0.11, 0.45, 0.07, 'lowpass', 2600, 0.6, { a: 0.05, to: 500 });
    v.bell(D5, t + 0.2, 1.4, 0.08, 3.5, 0.9);
  },
  bossIntro: (v, t) => {
    // deep cracked bell: inharmonic partials, two of them beating against each other
    v.knock(t, 120, 0.1, 0.14);
    v.bell(98, t, 3.8, 0.17, 1.41, 2.2);
    v.tone('sine', 196, t, 3.2, 0.07);
    v.tone('sine', 233, t, 2.6, 0.045);
    v.tone('sine', 239.5, t, 2.6, 0.045);
    v.tone('sine', 294.5, t, 1.8, 0.03);
    v.tone('sine', 521, t, 0.9, 0.02);
  },
  victory: (v, t) => {
    box(v, t, D5, 0.12);
    box(v, t + 0.13, A5, 0.11);
    box(v, t + 0.26, B5, 0.1);
    box(v, t + 0.42, D6, 0.11, 2.0);
  },
  defeat: (v, t) => {
    box(v, t, D6, 0.1);
    box(v, t + 0.2, A5, 0.1);
    box(v, t + 0.42, F5, 0.1);
    box(v, t + 0.68, D5, 0.11, 1.8);
    v.puff(t + 1.15, 0.12, 0.5);
  },
  runWon: (v, t) => {
    const up = [D5, F5, A5, C6, B5, D6, A6];
    let at = t;
    for (let i = 0; i < up.length; i++) {
      box(v, at, up[i], 0.1, 1.3);
      at += i === 3 ? 0.3 : 0.15;
    }
    at += 0.2;
    v.bell(D4, at, 3.2, 0.07, 3.5, 0.9);
    box(v, at, D5, 0.07, 3.0);
    box(v, at + 0.03, A5, 0.06, 3.0);
    box(v, at + 0.06, D6, 0.06, 3.0);
    box(v, at + 0.09, Fs6, 0.05, 3.2);
  },
  runLost: (v, t) => {
    const down = [A5, F5, E5, D5, midi(70), A4];
    let at = t;
    for (let i = 0; i < down.length; i++) {
      box(v, at, down[i], 0.1, 1.6);
      at += 0.26 + i * 0.05;
    }
    v.bell(D4, at, 3.0, 0.09, 3.5, 1.0);
    v.bell(midi(50), at, 3.4, 0.08, 2, 1.2);
    v.puff(at + 1.1, 0.13, 0.8);
  },

  // ---- battle ----
  attack: (v, t, k) => {
    v.knock(t, 330 - 60 * k, 0.12, 0.05);
    v.noise(t, 0.04, 0.05, 'bandpass', 1800, 0.8, { a: 0.008 });
  },
  hit: (v, t, k) => {
    v.knock(t, 250 - 75 * k, 0.21, 0.08 + 0.06 * k);
    v.noise(t, 0.05, 0.09, 'lowpass', 500 + 900 * k, 0.7);
  },
  crit: (v, t, k) => {
    v.knock(t, 205 - 40 * k, 0.17, 0.13);
    v.ping(t + 0.012, 2637, 0.09, 0.45);
    v.tone('triangle', 1318, t + 0.012, 0.3, 0.035);
  },
  miss: (v, t) => {
    v.noise(t, 0.13, 0.06, 'bandpass', 900, 1.4, { a: 0.04, to: 2300 });
  },
  heal: (v, t) => {
    v.bell(A5, t, 0.7, 0.09, 4, 0.6);
    v.bell(D6, t + 0.1, 0.9, 0.09, 4, 0.6);
  },
  regen: (v, t) => {
    v.bell(E6, t, 0.5, 0.05, 4, 0.5);
    v.bell(A6, t + 0.08, 0.7, 0.05, 4, 0.5);
  },
  barrier: (v, t) => {
    v.noise(t, 0.015, 0.07, 'highpass', 5000, 0.7);
    v.ping(t, 3200, 0.08, 0.16);
  },
  death: (v, t) => {
    v.knock(t, 265, 0.2, 0.08);
    v.knock(t + 0.13, 172, 0.2, 0.12);
    v.puff(t + 0.2, 0.08, 0.4);
  },
  bossDeath: (v, t) => {
    v.knock(t, 220, 0.22, 0.1);
    v.knock(t + 0.16, 160, 0.22, 0.14);
    v.knock(t + 0.36, 108, 0.22, 0.22);
    v.knock(t + 0.5, 240, 0.07, 0.05);
    v.knock(t + 0.57, 210, 0.05, 0.05);
    v.bell(98, t + 0.36, 2.4, 0.09, 1.41, 1.8);
    v.tone('sine', 239.5, t + 0.36, 1.6, 0.03);
    v.puff(t + 0.5, 0.12, 1.0);
  },
  saved: (v, t) => {
    // a flame that almost went out and catches again
    v.puff(t, 0.05, 0.18);
    v.bell(D6, t + 0.08, 1.2, 0.09, 4, 0.5, 0.12);
    v.bell(A6, t + 0.14, 1.2, 0.06, 4, 0.4, 0.12);
  },
  fatigue: (v, t) => {
    v.tone('sawtooth', 92, t, 0.45, 0.1, { to: 68, lp: 380, a: 0.05 });
    v.bell(147, t + 0.05, 1.3, 0.09, 1.41, 1.2);
  },
  cast: (v, t) => {
    v.tone('sine', 880, t, 0.32, 0.07, { to: 1320, glide: 0.2, a: 0.05 });
    v.ping(t + 0.16, 1976, 0.06, 0.4);
  },

  // ---- statuses ----
  poison: (v, t) => {
    v.tone('sine', 620, t, 0.13, 0.15, { to: 230, glide: 0.11, lp: 900, a: 0.008 });
    v.tone('sine', 300, t + 0.1, 0.05, 0.07, { to: 520, glide: 0.04, lp: 1200, a: 0.005 });
  },
  burn: (v, t) => {
    v.noise(t, 0.26, 0.045, 'highpass', 3800, 0.6, { a: 0.04 });
    let at = t + 0.01;
    for (let i = 0; i < 4; i++) {
      v.noise(at, 0.008, rnd(0.05, 0.11), 'bandpass', rnd(2000, 5200), 2);
      at += rnd(0.025, 0.075);
    }
  },
  bleed: (v, t) => {
    v.tone('sine', 880, t, 0.05, 0.1, { to: 480, glide: 0.04, lp: 1600 });
    v.tone('sine', 760, t + 0.11, 0.05, 0.07, { to: 400, glide: 0.04, lp: 1400 });
  },
  blind: (v, t) => {
    v.noise(t, 0.26, 0.09, 'lowpass', 1300, 0.6, { a: 0.03, to: 200 });
    v.tone('sine', 520, t, 0.24, 0.05, { to: 300, a: 0.02 });
  },
  slow: (v, t) => {
    // a music box winding down
    v.knock(t, 520, 0.08, 0.04);
    v.knock(t + 0.07, 440, 0.07, 0.04);
    v.knock(t + 0.17, 370, 0.06, 0.05);
    v.knock(t + 0.31, 300, 0.05, 0.06);
  },
  weak: (v, t) => {
    v.tone('triangle', F5 / 2, t, 0.22, 0.11, { lp: 700, a: 0.01 });
    v.tone('triangle', D4, t + 0.13, 0.3, 0.11, { lp: 600, a: 0.01 });
  },
  exposed: (v, t) => {
    // a hairline crack in the wood
    v.noise(t, 0.012, 0.14, 'bandpass', 3200, 1.5);
    v.knock(t + 0.004, 390, 0.09, 0.04);
    v.tick(t + 0.035, 4200, 0.06);
  },
  stun: (v, t) => {
    v.tone('sine', 1568, t, 0.65, 0.1, { vib: [9, 22] });
    v.tone('sine', 1568 * 2.76, t, 0.3, 0.03, { vib: [9, 50] });
    v.tick(t, 3000, 0.05);
  },
  might: (v, t) => {
    v.tone('sawtooth', D4, t, 0.14, 0.07, { lp: 1100, a: 0.015 });
    v.tone('sawtooth', A4, t + 0.1, 0.3, 0.08, { lp: 1300, a: 0.02 });
    v.tone('triangle', A4 / 2, t + 0.1, 0.3, 0.06);
  },
  thorns: (v, t) => {
    v.tick(t, 4600, 0.08);
    v.tick(t + 0.03, 5600, 0.07);
    v.tick(t + 0.065, 4100, 0.06);
    v.ping(t + 0.03, 2900, 0.04, 0.12);
  },
  evade: (v, t) => {
    v.noise(t, 0.09, 0.055, 'bandpass', 1400, 1.6, { a: 0.03, to: 3600 });
    v.tick(t + 0.08, 3000, 0.05);
  },
  haste: (v, t) => {
    // the key turned: ticks closing up
    v.knock(t, 400, 0.06, 0.035);
    v.knock(t + 0.1, 470, 0.065, 0.035);
    v.knock(t + 0.17, 550, 0.07, 0.035);
    v.knock(t + 0.22, 640, 0.075, 0.035);
    v.ping(t + 0.26, E5 * 2, 0.04, 0.2);
  },
};

/** Minimum seconds between two plays of the same name. */
const MIN_GAP: Record<SfxName, number> = {
  click: 0.03, hover: 0.05, buy: 0.06, sell: 0.06, place: 0.05, rotate: 0.05, reroll: 0.15, error: 0.12,
  unlockCell: 0.1, freeze: 0.1, coin: 0.06, boon: 0.3, heroPick: 0.15, roundStart: 0.5, bossIntro: 1.5,
  victory: 1, defeat: 1, runWon: 2, runLost: 2,
  attack: 0.05, hit: 0.045, crit: 0.09, miss: 0.08, heal: 0.14, barrier: 0.1, death: 0.12, bossDeath: 1,
  saved: 0.3, fatigue: 0.4, cast: 0.14,
  poison: 0.16, burn: 0.18, bleed: 0.16, blind: 0.2, slow: 0.25, weak: 0.2, exposed: 0.16, stun: 0.2,
  regen: 0.2, might: 0.2, thorns: 0.15, evade: 0.12, haste: 0.25,
};

/** Reverb send per name (default 0.08). */
const WET: Partial<Record<SfxName, number>> = {
  hover: 0, click: 0.03, boon: 0.4, heroPick: 0.3, roundStart: 0.25, bossIntro: 0.6, victory: 0.4, defeat: 0.45,
  runWon: 0.5, runLost: 0.55, heal: 0.25, regen: 0.25, saved: 0.4, stun: 0.2, cast: 0.25, bossDeath: 0.4,
  death: 0.15, fatigue: 0.3, coin: 0.12, unlockCell: 0.2, freeze: 0.2,
};

/** Tuned phrases: no random detune, and allowed past the normal voice cap. */
const MUSICAL: ReadonlySet<SfxName> = new Set<SfxName>([
  'boon', 'heroPick', 'roundStart', 'bossIntro', 'victory', 'defeat', 'runWon', 'runLost', 'heal', 'regen', 'saved',
]);
const PRIORITY: ReadonlySet<SfxName> = new Set<SfxName>([
  'bossIntro', 'victory', 'defeat', 'runWon', 'runLost', 'bossDeath', 'death', 'boon',
]);

/* ------------------------------------------------------------------------------------------ */
/* Ambient bed                                                                                 */
/* ------------------------------------------------------------------------------------------ */

interface MoodCfg {
  scale: number[];
  /** midi note of scale degree 0 */
  root: number;
  /** range of the random walk, in scale steps from the root */
  lo: number;
  hi: number;
  gapMin: number;
  gapMax: number;
  /** chance a turn stays silent */
  rest: number;
  /** chance a turn is a 2-3 note phrase instead of one note */
  phrase: number;
  /** chance of a faint octave echo */
  shimmer: number;
  ratio: number;
  index: number;
  dur: number;
  peak: number;
  drone: number[];
  droneType: OscillatorType;
  droneCut: number;
  droneGain: number;
  roomCut: number;
  roomGain: number;
  /** candle crackle density multiplier */
  crackle: number;
}

const D2 = midi(38);
const MOODS: MoodCfg[] = [
  // 0 camp: warm D dorian music box
  {
    scale: [0, 2, 3, 5, 7, 9, 10], root: 62, lo: 0, hi: 14, gapMin: 1.8, gapMax: 5.5, rest: 0.15, phrase: 0.45,
    shimmer: 0.08, ratio: 4, index: 0.8, dur: 2.6, peak: 0.07, drone: [D2, D2 * 1.5], droneType: 'sine',
    droneCut: 300, droneGain: 0.03, roomCut: 520, roomGain: 0.05, crackle: 1,
  },
  // 1 cellar: D minor, lower, damp
  {
    scale: [0, 2, 3, 5, 7, 8, 10], root: 50, lo: 4, hi: 16, gapMin: 2.2, gapMax: 6, rest: 0.25, phrase: 0.35,
    shimmer: 0, ratio: 3.5, index: 1.1, dur: 3.2, peak: 0.065, drone: [D2, D2 * 2], droneType: 'triangle',
    droneCut: 220, droneGain: 0.03, roomCut: 380, roomGain: 0.055, crackle: 0.6,
  },
  // 2 moth garden: whole-tone / lydian shimmer, high
  {
    scale: [0, 2, 4, 6, 8, 9, 11], root: 74, lo: 0, hi: 12, gapMin: 1.5, gapMax: 4.5, rest: 0.15, phrase: 0.5,
    shimmer: 0.4, ratio: 5, index: 0.6, dur: 3.4, peak: 0.05, drone: [D2 * 2, midi(56)], droneType: 'sine',
    droneCut: 600, droneGain: 0.022, roomCut: 900, roomGain: 0.04, crackle: 0.5,
  },
  // 3 tallow works: D phrygian, low and hot
  {
    scale: [0, 1, 3, 5, 7, 8, 10], root: 50, lo: 0, hi: 10, gapMin: 2, gapMax: 5.5, rest: 0.2, phrase: 0.4,
    shimmer: 0, ratio: 2, index: 1.6, dur: 2.8, peak: 0.07, drone: [D2, D2 * 1.5], droneType: 'sawtooth',
    droneCut: 170, droneGain: 0.03, roomCut: 450, roomGain: 0.06, crackle: 1.8,
  },
  // 4 the dark: almost only a drone and single high notes
  {
    scale: [0, 3, 7, 10], root: 86, lo: 0, hi: 5, gapMin: 3.5, gapMax: 6, rest: 0.5, phrase: 0,
    shimmer: 0.1, ratio: 7, index: 0.4, dur: 4.5, peak: 0.04, drone: [midi(33), D2, D2 * 1.5], droneType: 'sine',
    droneCut: 200, droneGain: 0.04, roomCut: 240, roomGain: 0.06, crackle: 0.25,
  },
];

/** A sustained group of nodes behind one fader (room tone + drone, or the tension drone). */
interface Layer {
  gain: GainNode;
  srcs: AudioScheduledSourceNode[];
  nodes: AudioNode[];
  /** context time after which a fading-out layer can be torn down */
  end: number;
}

interface Graph {
  ctx: AudioContext;
  master: GainNode;
  comp: DynamicsCompressorNode;
  sfxBus: GainNode;
  bedBus: GainNode;
  reverb: ConvolverNode;
  reverbReturn: GainNode;
  white: AudioBuffer;
  brown: AudioBuffer;
}

type AudioCtor = new () => AudioContext;

function findAudioCtor(): AudioCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { AudioContext?: AudioCtor; webkitAudioContext?: AudioCtor };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

function makeWhite(ctx: AudioContext): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * 2);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  return buf;
}

/** Brown noise, crossfaded over its own tail so the loop has no seam. */
function makeBrown(ctx: AudioContext): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * 5);
  const fade = Math.floor(ctx.sampleRate * 0.25);
  const gen = new Float32Array(len + fade);
  let last = 0;
  for (let i = 0; i < gen.length; i++) {
    last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02;
    gen[i] = last * 3.5;
  }
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) {
    if (i < fade) {
      const w = i / fade;
      d[i] = gen[i] * w + gen[len + i] * (1 - w);
    } else {
      d[i] = gen[i];
    }
  }
  return buf;
}

/** Small dark room: decaying, progressively duller noise. */
function makeImpulse(ctx: AudioContext): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * 2.4);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let y = 0;
    for (let i = 0; i < len; i++) {
      const p = i / len;
      const x = (Math.random() * 2 - 1) * Math.pow(1 - p, 2.6);
      y += (0.45 - 0.35 * p) * (x - y);
      d[i] = y;
    }
  }
  return buf;
}

export class Audio {
  private g: Graph | null = null;
  private dead = false;
  private disposed = false;
  private wanted = false;
  private muted = false;
  private volume = 0.7;
  private mood: Mood = -1;
  private tension = false;

  private readonly voices = new Set<Voice>();
  private sfxCount = 0;
  private readonly lastPlay = new Map<SfxName, number>();

  private bedLayer: Layer | null = null;
  private tensionLayer: Layer | null = null;
  private readonly dying: Layer[] = [];
  private walk = 3;

  private sweepTimer: ReturnType<typeof setInterval> | null = null;
  private motifTimer: Timer | null = null;
  private crackleTimer: Timer | null = null;
  private heartTimer: Timer | null = null;
  private visBound = false;

  constructor() {
    // Nothing touches the DOM or Web Audio until resume().
  }

  /** Create/resume the context. Safe to call repeatedly. */
  resume(): void {
    try {
      if (this.disposed || this.dead) return;
      this.wanted = true;
      if (!this.g) this.build();
      const g = this.g;
      if (!g) return;
      const hidden = typeof document !== 'undefined' && document.hidden;
      if (!hidden && g.ctx.state !== 'running' && g.ctx.state !== 'closed') {
        void g.ctx.resume().catch(noop);
      }
    } catch {
      /* never throw */
    }
  }

  setMuted(muted: boolean): void {
    try {
      this.muted = muted;
      this.applyMaster(0.04);
    } catch {
      /* never throw */
    }
  }

  /** 0..1 master volume (default 0.7). */
  setVolume(v: number): void {
    try {
      this.volume = Number.isFinite(v) ? clamp(v, 0, 1) : 0.7;
      this.applyMaster(0.03);
    } catch {
      /* never throw */
    }
  }

  /** Play a one-shot. Calls before resume() are ignored silently. */
  play(name: SfxName, opts?: { intensity?: number; pan?: number }): void {
    let v: Voice | null = null;
    try {
      const g = this.g;
      if (!g || this.disposed || this.muted || g.ctx.state !== 'running') return;
      const recipe = SFX[name];
      if (!recipe) return;
      const now = g.ctx.currentTime;
      const last = this.lastPlay.get(name);
      if (last !== undefined && now - last < MIN_GAP[name] && now >= last) return;
      if (this.sfxCount >= (PRIORITY.has(name) ? VOICE_CAP_PRIORITY : VOICE_CAP)) return;
      this.lastPlay.set(name, now);

      const rawK = opts?.intensity;
      const k = rawK !== undefined && Number.isFinite(rawK) ? clamp(rawK, 0, 1) : 0.6;
      const rawPan = opts?.pan;
      const pan = rawPan !== undefined && Number.isFinite(rawPan) ? clamp(rawPan, -1, 1) * 0.7 : 0;
      const musical = MUSICAL.has(name);
      const pitch = musical ? 1 : 1 + (Math.random() - 0.5) * 0.09;
      const level = 0.55 + 0.45 * k;
      v = new Voice(g.ctx, g.white, g.sfxBus, level, pan, g.reverb, WET[name] ?? 0.08, pitch, true);
      const t = now + 0.005 + (musical ? 0 : Math.random() * 0.012);
      recipe(v, t, k);
      this.voices.add(v);
      this.sfxCount++;
    } catch {
      if (v && !this.voices.has(v)) v.dispose();
    }
  }

  /** Background bed. 0 camp, 1 cellar, 2 moth garden, 3 tallow works, 4 the dark, -1 silence. */
  setMood(mood: -1 | 0 | 1 | 2 | 3 | 4): void {
    try {
      const m: Mood = mood >= 0 && mood <= 4 ? (Math.floor(mood) as Mood) : -1;
      if (m === this.mood) return;
      this.mood = m;
      if (this.g && !this.disposed) this.applyMood();
    } catch {
      /* never throw */
    }
  }

  /** true while a battle is running: adds a low, slow pulse to the bed. */
  setTension(on: boolean): void {
    try {
      if (on === this.tension) return;
      this.tension = on;
      if (this.g && !this.disposed) this.applyTension();
    } catch {
      /* never throw */
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.wanted = false;
    try {
      if (this.sweepTimer !== null) clearInterval(this.sweepTimer);
      if (this.motifTimer !== null) clearTimeout(this.motifTimer);
      if (this.crackleTimer !== null) clearTimeout(this.crackleTimer);
      if (this.heartTimer !== null) clearTimeout(this.heartTimer);
      this.sweepTimer = this.motifTimer = this.crackleTimer = this.heartTimer = null;
      if (this.visBound && typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', this.onVisibility);
        this.visBound = false;
      }
      for (const v of this.voices) v.dispose();
      this.voices.clear();
      this.sfxCount = 0;
      if (this.bedLayer) this.killLayer(this.bedLayer);
      if (this.tensionLayer) this.killLayer(this.tensionLayer);
      for (const l of this.dying) this.killLayer(l);
      this.bedLayer = this.tensionLayer = null;
      this.dying.length = 0;
      const g = this.g;
      this.g = null;
      if (g) {
        for (const n of [g.sfxBus, g.bedBus, g.reverb, g.reverbReturn, g.comp, g.master]) {
          try { n.disconnect(); } catch { /* ignore */ }
        }
        if (g.ctx.state !== 'closed') void g.ctx.close().catch(noop);
      }
    } catch {
      /* never throw */
    }
  }

  /* ---------------------------------------------------------------------------------------- */

  private build(): void {
    const Ctor = findAudioCtor();
    if (!Ctor) {
      this.dead = true;
      return;
    }
    let ctx: AudioContext;
    try {
      ctx = new Ctor();
    } catch {
      this.dead = true;
      return;
    }
    try {
      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : this.volume;
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -16;
      comp.knee.value = 12;
      comp.ratio.value = 5;
      comp.attack.value = 0.004;
      comp.release.value = 0.25;
      const sfxBus = ctx.createGain();
      sfxBus.gain.value = SFX_BUS_GAIN;
      const bedBus = ctx.createGain();
      bedBus.gain.value = BED_BUS_GAIN;
      const reverb = ctx.createConvolver();
      reverb.buffer = makeImpulse(ctx);
      const reverbReturn = ctx.createGain();
      reverbReturn.gain.value = REVERB_RETURN;

      sfxBus.connect(comp);
      bedBus.connect(comp);
      reverb.connect(reverbReturn);
      reverbReturn.connect(comp);
      comp.connect(master);
      master.connect(ctx.destination);

      this.g = { ctx, master, comp, sfxBus, bedBus, reverb, reverbReturn, white: makeWhite(ctx), brown: makeBrown(ctx) };
    } catch {
      this.dead = true;
      void ctx.close().catch(noop);
      return;
    }

    this.sweepTimer = setInterval(this.sweep, 400);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.onVisibility);
      this.visBound = true;
    }
    this.applyMood();
    this.applyTension();
  }

  private applyMaster(tc: number): void {
    const g = this.g;
    if (!g) return;
    const now = g.ctx.currentTime;
    g.master.gain.cancelScheduledValues(now);
    g.master.gain.setTargetAtTime(this.muted ? 0 : this.volume, now, tc);
  }

  private readonly onVisibility = (): void => {
    try {
      const g = this.g;
      if (!g || this.disposed || g.ctx.state === 'closed') return;
      if (document.hidden) {
        if (g.ctx.state === 'running') void g.ctx.suspend().catch(noop);
      } else if (this.wanted && g.ctx.state !== 'running') {
        void g.ctx.resume().catch(noop);
      }
    } catch {
      /* ignore */
    }
  };

  /** Tear down finished voices and faded-out layers. Uses context time, so a suspended tab keeps its state. */
  private readonly sweep = (): void => {
    try {
      const g = this.g;
      if (!g) return;
      const now = g.ctx.currentTime;
      for (const v of this.voices) {
        if (v.end < now) {
          v.dispose();
          this.voices.delete(v);
          if (v.sfx) this.sfxCount = Math.max(0, this.sfxCount - 1);
        }
      }
      for (let i = this.dying.length - 1; i >= 0; i--) {
        if (this.dying[i].end < now) {
          this.killLayer(this.dying[i]);
          this.dying.splice(i, 1);
        }
      }
    } catch {
      /* ignore */
    }
  };

  /* ------------------------------------ layers -------------------------------------------- */

  private newLayer(g: Graph, fadeIn: number): Layer {
    const gain = g.ctx.createGain();
    const now = g.ctx.currentTime;
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(1, now + fadeIn);
    gain.connect(g.bedBus);
    return { gain, srcs: [], nodes: [gain], end: 0 };
  }

  private fadeOutLayer(g: Graph, l: Layer, secs: number): void {
    const now = g.ctx.currentTime;
    const p = l.gain.gain;
    const cur = p.value;
    p.cancelScheduledValues(now);
    p.setValueAtTime(cur, now);
    p.linearRampToValueAtTime(0, now + secs);
    l.end = now + secs + 0.2;
    this.dying.push(l);
  }

  private killLayer(l: Layer): void {
    for (const s of l.srcs) {
      try { s.stop(); } catch { /* ignore */ }
      try { s.disconnect(); } catch { /* ignore */ }
    }
    for (const n of l.nodes) {
      try { n.disconnect(); } catch { /* ignore */ }
    }
    l.srcs.length = 0;
    l.nodes.length = 0;
  }

  /** Adds detuned drone oscillators + a slow swell LFO to a layer. */
  private addDrone(g: Graph, l: Layer, freqs: number[], type: OscillatorType, cut: number, level: number, lfoHz: number): void {
    const ctx = g.ctx;
    const now = ctx.currentTime;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = cut;
    lp.Q.value = 0.6;
    const out = ctx.createGain();
    out.gain.value = level;
    const per = 1 / (freqs.length * 2);
    for (const f of freqs) {
      for (const cents of [-4, 4]) {
        const o = ctx.createOscillator();
        const og = ctx.createGain();
        o.type = type;
        o.frequency.value = f;
        o.detune.value = cents + rnd(-1.5, 1.5);
        og.gain.value = per;
        o.connect(og);
        og.connect(lp);
        o.start(now);
        l.srcs.push(o);
        l.nodes.push(og);
      }
    }
    // slow breathing: +-35% of the level
    const lfo = ctx.createOscillator();
    const depth = ctx.createGain();
    lfo.frequency.value = lfoHz;
    depth.gain.value = level * 0.35;
    lfo.connect(depth);
    depth.connect(out.gain);
    lfo.start(now);
    l.srcs.push(lfo);
    lp.connect(out);
    out.connect(l.gain);
    l.nodes.push(lp, out, depth);
  }

  private applyMood(): void {
    const g = this.g;
    if (!g) return;
    if (this.bedLayer) {
      this.fadeOutLayer(g, this.bedLayer, 2);
      this.bedLayer = null;
    }
    if (this.mood < 0) return;
    const cfg = MOODS[this.mood];
    const ctx = g.ctx;
    const l = this.newLayer(g, 2);

    // room tone
    const src = ctx.createBufferSource();
    src.buffer = g.brown;
    src.loop = true;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 70;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = cfg.roomCut;
    lp.Q.value = 0.4;
    const rg = ctx.createGain();
    rg.gain.value = cfg.roomGain;
    src.connect(hp);
    hp.connect(lp);
    lp.connect(rg);
    rg.connect(l.gain);
    src.start(ctx.currentTime, Math.random() * 4);
    l.srcs.push(src);
    l.nodes.push(hp, lp, rg);

    this.addDrone(g, l, cfg.drone, cfg.droneType, cfg.droneCut, cfg.droneGain, rnd(0.05, 0.09));
    this.bedLayer = l;
    this.walk = Math.round((cfg.lo + cfg.hi) / 2);

    if (this.motifTimer === null) this.motifTimer = setTimeout(this.motifTick, rnd(1800, 3200));
    if (this.crackleTimer === null) this.crackleTimer = setTimeout(this.crackleTick, rnd(300, 900));
  }

  private applyTension(): void {
    const g = this.g;
    if (!g) return;
    if (this.tension) {
      if (!this.tensionLayer) {
        const l = this.newLayer(g, 1.5);
        // bowed, breathing low D
        this.addDrone(g, l, [D2, D2 * 2.003], 'sawtooth', 230, 0.022, 0.13);
        this.tensionLayer = l;
      }
      if (this.heartTimer === null) this.heartTimer = setTimeout(this.heartTick, 600);
    } else {
      if (this.tensionLayer) {
        this.fadeOutLayer(g, this.tensionLayer, 1.5);
        this.tensionLayer = null;
      }
      if (this.heartTimer !== null) {
        clearTimeout(this.heartTimer);
        this.heartTimer = null;
      }
    }
  }

  /* ------------------------------------ generators ---------------------------------------- */

  private canSound(g: Graph): boolean {
    return !this.muted && g.ctx.state === 'running';
  }

  private bedVoice(g: Graph, wet: number): Voice {
    const v = new Voice(g.ctx, g.white, g.bedBus, 1, 0, g.reverb, wet, 1, false);
    this.voices.add(v);
    return v;
  }

  private readonly motifTick = (): void => {
    this.motifTimer = null;
    const g = this.g;
    if (!g || this.disposed || this.mood < 0) return;
    const cfg = MOODS[this.mood];
    try {
      if (this.canSound(g) && Math.random() >= cfg.rest) this.playPhrase(g, cfg);
    } catch {
      /* ignore */
    }
    this.motifTimer = setTimeout(this.motifTick, 1000 * rnd(cfg.gapMin, cfg.gapMax));
  };

  private playPhrase(g: Graph, cfg: MoodCfg): void {
    const v = this.bedVoice(g, 0.7);
    const steps = [-2, -1, -1, 1, 1, 2];
    const r = Math.random();
    const count = r < cfg.phrase ? (r < cfg.phrase * 0.35 ? 3 : 2) : 1;
    const n = cfg.scale.length;
    let t = g.ctx.currentTime + 0.03;
    for (let i = 0; i < count; i++) {
      let step = Math.random() < 0.1 ? (Math.random() < 0.5 ? -4 : 4) : steps[Math.floor(Math.random() * steps.length)];
      if (this.walk + step < cfg.lo || this.walk + step > cfg.hi) step = -step;
      this.walk = clamp(this.walk + step, cfg.lo, cfg.hi);
      const f = midi(cfg.root + 12 * Math.floor(this.walk / n) + cfg.scale[this.walk % n]);
      // higher notes sit a little further back
      const peak = cfg.peak * rnd(0.6, 1) * Math.min(1, Math.pow(600 / f, 0.4));
      const dur = cfg.dur * rnd(0.8, 1.2);
      v.bell(f, t, dur, peak, cfg.ratio, cfg.index);
      if (Math.random() < cfg.shimmer) v.bell(f * 2, t + rnd(0.14, 0.24), dur * 0.7, peak * 0.3, cfg.ratio, cfg.index * 0.5);
      t += rnd(0.22, 0.5);
    }
    // now and then, a low anchor on the root
    if (Math.random() < 0.12) {
      let rootF = midi(cfg.root);
      while (rootF > 160) rootF /= 2;
      v.bell(rootF, t + rnd(0.1, 0.4), cfg.dur * 1.3, cfg.peak * 0.7, 2, 0.6, 0.02);
    }
  }

  private readonly crackleTick = (): void => {
    this.crackleTimer = null;
    const g = this.g;
    if (!g || this.disposed || this.mood < 0) return;
    const cfg = MOODS[this.mood];
    try {
      if (this.canSound(g)) {
        const v = this.bedVoice(g, 0.05);
        const pops = Math.random() < 0.75 ? 1 : 2 + Math.floor(Math.random() * 2);
        let t = g.ctx.currentTime + 0.02;
        for (let i = 0; i < pops; i++) {
          v.noise(t, rnd(0.006, 0.013), rnd(0.012, 0.045), 'bandpass', rnd(1800, 5200), 2);
          t += rnd(0.02, 0.09);
        }
      }
    } catch {
      /* ignore */
    }
    const r = Math.random();
    this.crackleTimer = setTimeout(this.crackleTick, (1000 * (0.25 + r * r * 2.2)) / cfg.crackle);
  };

  private readonly heartTick = (): void => {
    this.heartTimer = null;
    const g = this.g;
    if (!g || this.disposed || !this.tension) return;
    try {
      if (this.canSound(g)) {
        const v = this.bedVoice(g, 0.1);
        const t = g.ctx.currentTime + 0.03;
        v.tone('sine', 64, t, 0.22, 0.11, { to: 44, glide: 0.12, a: 0.008 });
        v.noise(t, 0.06, 0.03, 'lowpass', 160, 0.7, { a: 0.005 });
        v.tone('sine', 57, t + 0.27, 0.2, 0.07, { to: 42, glide: 0.12, a: 0.008 });
      }
    } catch {
      /* ignore */
    }
    this.heartTimer = setTimeout(this.heartTick, rnd(1250, 1450));
  };
}
