// Sound effects and music for Crazy Chess, synthesized with Web Audio (no sound files).
// Every sound is a few oscillators and bursts of filtered noise; the music is a short tune
// written out as notes below and played on a loop.

export type Sfx =
  | 'select'
  | 'move'
  | 'hop'
  | 'jab'
  | 'stomp'
  | 'bolt'
  | 'fizz'
  | 'ram'
  | 'whoosh'
  | 'shatter'
  | 'smash'
  | 'wololo'
  | 'fall'
  | 'respawn'
  | 'merge'
  | 'promote'
  | 'walls'
  | 'warn'
  | 'win'
  | 'lose'
  | 'draw';

interface ToneOptions {
  type?: OscillatorType;
  /** Seconds from now. */
  at?: number;
  gain?: number;
  /** Glide to this frequency over the note. */
  to?: number;
  attack?: number;
}

interface NoiseOptions {
  at?: number;
  gain?: number;
  /** Filter centre frequency, and where it glides to. */
  freq?: number;
  to?: number;
  type?: BiquadFilterType;
  q?: number;
}

// ── The tune ───────────────────────────────────────────────────────────────────────────────────
// Eight bars of eight steps (quavers), in A minor: a bouncing bass, an off-beat pluck on the
// chord, and a melody on top. Notes are MIDI numbers; 0 is a rest.

const STEP_SECONDS = 60 / 112 / 2;
/** Root of each bar's chord, and whether it is major. */
const BARS: Array<{ root: number; major: boolean }> = [
  { root: 45, major: false }, // A minor
  { root: 45, major: false },
  { root: 41, major: true }, // F
  { root: 41, major: true },
  { root: 48, major: true }, // C
  { root: 43, major: true }, // G
  { root: 40, major: true }, // E
  { root: 40, major: true },
];
const MELODY: number[] = [
  69, 0, 72, 0, 76, 0, 72, 0,
  74, 76, 74, 72, 69, 0, 0, 0,
  65, 0, 69, 0, 72, 0, 69, 0,
  74, 72, 69, 65, 69, 0, 0, 0,
  67, 0, 72, 0, 76, 0, 79, 0,
  77, 76, 74, 71, 67, 0, 71, 0,
  68, 0, 71, 0, 76, 0, 74, 0,
  72, 71, 68, 64, 0, 0, 0, 0,
];
const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

export class ChessAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private musicBus: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private musicTimer: ReturnType<typeof setInterval> | null = null;
  private step = 0;
  private nextTime = 0;
  /** Sound effects off. (Music has its own switch: it only plays between startMusic and stopMusic.) */
  muted = false;

  /**
   * The audio context, made on first use. Browsers only allow sound after a click or key press;
   * every sound here follows one, and a context that starts suspended is resumed.
   */
  private context(): AudioContext | null {
    if (!this.ctx) {
      const Ctor =
        typeof window !== 'undefined'
          ? (window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext)
          : undefined;
      if (!Ctor) return null;
      try {
        this.ctx = new Ctor();
      } catch {
        return null;
      }
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.5;
      this.master.connect(this.ctx.destination);
      this.musicBus = this.ctx.createGain();
      this.musicBus.gain.value = 0.32;
      this.musicBus.connect(this.master);
    }
    // iOS also parks the context as 'interrupted' (a call, another app, the screen locking).
    if (this.ctx.state !== 'running' && this.ctx.state !== 'closed') void this.ctx.resume().catch(() => {});
    return this.ctx;
  }

  private tone(freq: number, seconds: number, o: ToneOptions = {}): void {
    const ctx = this.ctx!;
    const start = ctx.currentTime + (o.at ?? 0);
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = o.type ?? 'sine';
    osc.frequency.setValueAtTime(freq, start);
    if (o.to) osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.to), start + seconds);
    const peak = o.gain ?? 0.2;
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(peak, start + (o.attack ?? 0.008));
    gain.gain.exponentialRampToValueAtTime(0.0001, start + seconds);
    osc.connect(gain).connect(this.master!);
    osc.start(start);
    osc.stop(start + seconds + 0.02);
  }

  private noise(seconds: number, o: NoiseOptions = {}): void {
    const ctx = this.ctx!;
    if (!this.noiseBuffer) {
      const length = Math.floor(ctx.sampleRate * 1.5);
      this.noiseBuffer = ctx.createBuffer(1, length, ctx.sampleRate);
      const data = this.noiseBuffer.getChannelData(0);
      for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
    }
    const start = ctx.currentTime + (o.at ?? 0);
    const source = ctx.createBufferSource();
    source.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = o.type ?? 'bandpass';
    filter.Q.value = o.q ?? 1;
    filter.frequency.setValueAtTime(o.freq ?? 1000, start);
    if (o.to) filter.frequency.exponentialRampToValueAtTime(Math.max(30, o.to), start + seconds);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(o.gain ?? 0.25, start);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + seconds);
    source.connect(filter).connect(gain).connect(this.master!);
    source.start(start, Math.random() * 0.5, seconds + 0.05);
  }

  /** One note of the tune, at an exact time on the audio clock. */
  private note(freq: number, start: number, seconds: number, type: OscillatorType, peak: number): void {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(peak, start + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + seconds);
    osc.connect(gain).connect(this.musicBus!);
    osc.start(start);
    osc.stop(start + seconds + 0.02);
  }

  /** Queue up the notes for one step of the tune. */
  private scheduleStep(step: number, at: number): void {
    const bar = BARS[Math.floor(step / 8) % BARS.length];
    const beat = step % 8;
    const third = bar.major ? 4 : 3;
    // Bass: root on the first and third beats, the fifth on the second and fourth.
    if (beat % 2 === 0) {
      const low = beat % 4 === 0 ? bar.root : bar.root + 7;
      this.note(hz(low), at, STEP_SECONDS * 1.6, 'triangle', 0.5);
    } else {
      // Off-beat pluck: the chord, an octave up.
      for (const interval of [12, 12 + third, 19]) {
        this.note(hz(bar.root + interval), at, STEP_SECONDS * 0.7, 'triangle', 0.1);
      }
    }
    const melody = MELODY[step % MELODY.length];
    if (melody) {
      this.note(hz(melody), at, STEP_SECONDS * 1.5, 'square', 0.09);
      this.note(hz(melody + 12), at, STEP_SECONDS * 0.8, 'sine', 0.05);
    }
  }

  /** Keep the tune a quarter of a second ahead of the audio clock. */
  private pump(): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    // After a pause (a hidden tab, a suspended context) pick up from now rather than catch up.
    if (this.nextTime < ctx.currentTime) this.nextTime = ctx.currentTime + 0.05;
    while (this.nextTime < ctx.currentTime + 0.25) {
      this.scheduleStep(this.step, this.nextTime);
      this.step = (this.step + 1) % MELODY.length;
      this.nextTime += STEP_SECONDS;
    }
  }

  get musicPlaying(): boolean {
    return this.musicTimer !== null;
  }

  /** Start the background tune (from the top). Does nothing if it is already playing. */
  startMusic(): void {
    if (this.musicTimer !== null || !this.context()) return;
    this.step = 0;
    this.nextTime = 0;
    this.musicBus!.gain.cancelScheduledValues(this.ctx!.currentTime);
    this.musicBus!.gain.setValueAtTime(0.32, this.ctx!.currentTime);
    this.musicTimer = setInterval(() => this.pump(), 80);
    this.pump();
  }

  stopMusic(): void {
    if (this.musicTimer === null) return;
    clearInterval(this.musicTimer);
    this.musicTimer = null;
    // Notes already queued are a quarter of a second at most; fade them rather than cut them.
    if (this.ctx && this.musicBus) {
      const now = this.ctx.currentTime;
      this.musicBus.gain.cancelScheduledValues(now);
      this.musicBus.gain.setValueAtTime(this.musicBus.gain.value, now);
      this.musicBus.gain.linearRampToValueAtTime(0, now + 0.2);
    }
  }

  play(name: Sfx): void {
    if (this.muted || !this.context()) return;
    switch (name) {
      case 'select':
        this.tone(660, 0.07, { type: 'triangle', gain: 0.12 });
        break;
      case 'move': // a wooden piece set down
        this.tone(190, 0.09, { type: 'triangle', gain: 0.3, to: 120 });
        this.noise(0.05, { freq: 1800, gain: 0.12 });
        break;
      case 'hop':
        this.tone(300, 0.16, { type: 'sine', gain: 0.14, to: 620 });
        break;
      case 'jab':
        this.noise(0.07, { freq: 3200, gain: 0.25, q: 2 });
        this.tone(520, 0.08, { type: 'square', gain: 0.1, to: 260, at: 0.02 });
        break;
      case 'stomp':
        this.tone(120, 0.28, { type: 'sine', gain: 0.5, to: 45 });
        this.noise(0.18, { freq: 500, to: 120, gain: 0.3, type: 'lowpass' });
        break;
      case 'bolt':
        this.tone(1400, 0.3, { type: 'sawtooth', gain: 0.12, to: 320 });
        this.tone(2100, 0.2, { type: 'sine', gain: 0.1, to: 700 });
        break;
      case 'fizz':
        this.noise(0.45, { freq: 5000, to: 900, gain: 0.16, q: 0.7 });
        this.tone(880, 0.4, { type: 'sine', gain: 0.07, to: 1760 });
        break;
      case 'ram':
        this.tone(90, 0.3, { type: 'square', gain: 0.3, to: 40 });
        this.noise(0.25, { freq: 900, to: 200, gain: 0.35, type: 'lowpass' });
        break;
      case 'whoosh':
        this.noise(0.5, { freq: 400, to: 3200, gain: 0.2, q: 1.4 });
        break;
      case 'shatter':
        this.noise(0.3, { freq: 4200, gain: 0.3, type: 'highpass' });
        for (let i = 0; i < 5; i++) {
          this.tone(1500 + Math.random() * 2500, 0.12, { gain: 0.06, at: 0.03 * i });
        }
        break;
      case 'smash':
        this.tone(160, 0.35, { type: 'sawtooth', gain: 0.3, to: 50 });
        this.noise(0.3, { freq: 700, to: 150, gain: 0.4, type: 'lowpass' });
        this.tone(900, 0.5, { type: 'sine', gain: 0.06, at: 0.02 });
        break;
      case 'wololo': // a three-syllable chant: wo - lo - lo
        [
          [196, 233],
          [262, 233],
          [233, 196],
        ].forEach(([from, to], i) => {
          this.tone(from, 0.24, { type: 'sawtooth', gain: 0.12, to, at: i * 0.2, attack: 0.04 });
          this.tone(from * 2, 0.24, { type: 'triangle', gain: 0.08, to: to * 2, at: i * 0.2, attack: 0.04 });
        });
        this.noise(0.6, { freq: 700, to: 1100, gain: 0.05, q: 3 });
        break;
      case 'fall':
        this.tone(900, 0.3, { type: 'sine', gain: 0.1, to: 200 });
        this.tone(150, 0.14, { type: 'triangle', gain: 0.35, to: 90, at: 0.3 });
        break;
      case 'respawn':
        [523, 659, 784, 1047].forEach((f, i) => this.tone(f, 0.22, { type: 'triangle', gain: 0.11, at: i * 0.06 }));
        break;
      case 'merge':
        this.tone(392, 0.3, { type: 'triangle', gain: 0.14 });
        this.tone(587, 0.3, { type: 'triangle', gain: 0.14, at: 0.05 });
        this.tone(784, 0.4, { type: 'sine', gain: 0.1, at: 0.1 });
        break;
      case 'promote':
        [523, 659, 784, 1047, 1319].forEach((f, i) => this.tone(f, 0.18, { type: 'square', gain: 0.06, at: i * 0.07 }));
        break;
      case 'walls':
        this.noise(0.5, { freq: 220, to: 90, gain: 0.35, type: 'lowpass' });
        this.tone(70, 0.5, { type: 'triangle', gain: 0.2, to: 50 });
        break;
      case 'warn':
        this.tone(440, 0.12, { type: 'square', gain: 0.07 });
        this.tone(415, 0.16, { type: 'square', gain: 0.07, at: 0.14 });
        break;
      case 'win':
        [523, 659, 784, 1047, 784, 1047, 1319].forEach((f, i) =>
          this.tone(f, 0.26, { type: 'triangle', gain: 0.14, at: i * 0.13 }),
        );
        break;
      case 'lose':
        [392, 370, 330, 262].forEach((f, i) => this.tone(f, 0.4, { type: 'triangle', gain: 0.14, at: i * 0.22 }));
        break;
      case 'draw':
        [440, 440, 392].forEach((f, i) => this.tone(f, 0.3, { type: 'triangle', gain: 0.12, at: i * 0.2 }));
        break;
    }
  }

  dispose(): void {
    if (this.musicTimer !== null) clearInterval(this.musicTimer);
    this.musicTimer = null;
    void this.ctx?.close().catch(() => {});
    this.ctx = null;
    this.master = null;
    this.musicBus = null;
    this.noiseBuffer = null;
  }
}
