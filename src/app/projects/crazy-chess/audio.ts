// Sound effects for Crazy Chess, synthesized with Web Audio (no sound files).
// Every sound is a few oscillators and bursts of filtered noise.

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
  | 'boom'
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

export class ChessAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  muted = false;

  /**
   * The audio context, made on first use. Browsers only allow sound after a click or key press;
   * every sound here follows one, and a context that starts suspended is resumed.
   */
  private context(): AudioContext | null {
    if (this.muted) return null;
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
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => {});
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

  play(name: Sfx): void {
    if (!this.context()) return;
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
      case 'boom':
        this.tone(110, 0.9, { type: 'sine', gain: 0.6, to: 28 });
        this.noise(0.8, { freq: 1800, to: 80, gain: 0.55, type: 'lowpass' });
        this.noise(0.12, { freq: 5000, gain: 0.3, type: 'highpass' });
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
    void this.ctx?.close().catch(() => {});
    this.ctx = null;
    this.master = null;
    this.noiseBuffer = null;
  }
}
