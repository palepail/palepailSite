import { PotionKind, Special, Step, TileKind } from './board';

/**
 * Sound effects and music, all synthesized with the Web Audio API: no audio files to download.
 *
 * Browsers only allow audio after the player interacts with the page, so nothing plays until
 * `unlock()` is called from a click or key press.
 */

export type Track = 'title' | 'map' | 'battle' | 'boss' | 'shop' | 'none';

interface Settings {
  sound: boolean;
  music: boolean;
}

const SETTINGS_KEY = 'potionCrawl.audio';
const midi = (note: number) => 440 * 2 ** ((note - 69) / 12);

// --- Music definitions -------------------------------------------------------------------------

interface Song {
  bpm: number;
  /** Scale steps from the root, in semitones. */
  scale: number[];
  /** Chord roots as scale degrees, one per bar. */
  chords: number[];
  /** Which of the 16 steps in a bar play each part. */
  bass: number[];
  arp: number[];
  kick: number[];
  snare: number[];
  hat: number[];
  bassWave: OscillatorType;
  arpWave: OscillatorType;
  /** Arp notes go up the chord (true) or bounce around it. */
  arpRise: boolean;
}

const MINOR = [0, 2, 3, 5, 7, 8, 10];
const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const PHRYGIAN = [0, 1, 3, 5, 7, 8, 10];
const EVERY = (n: number) => Array.from({ length: 16 / n }, (_, i) => i * n);

const SONGS: Record<Exclude<Track, 'none'>, Song> = {
  title: {
    bpm: 72, scale: MINOR, chords: [0, 5, 2, 6], bass: [0], arp: [0, 3, 6, 10, 12],
    kick: [], snare: [], hat: [], bassWave: 'sine', arpWave: 'triangle', arpRise: true,
  },
  map: {
    bpm: 84, scale: MINOR, chords: [0, 3, 5, 4], bass: [0, 8], arp: EVERY(2),
    kick: [], snare: [], hat: [4, 12], bassWave: 'triangle', arpWave: 'triangle', arpRise: false,
  },
  battle: {
    bpm: 126, scale: MINOR, chords: [0, 5, 6, 4], bass: [0, 3, 6, 8, 10, 11, 14], arp: EVERY(1),
    kick: [0, 8, 10], snare: [4, 12], hat: EVERY(2), bassWave: 'sawtooth', arpWave: 'square', arpRise: true,
  },
  boss: {
    bpm: 134, scale: PHRYGIAN, chords: [0, 1, 0, 6], bass: [0, 2, 3, 6, 8, 10, 11, 14], arp: EVERY(1),
    kick: [0, 3, 6, 8, 11, 14], snare: [4, 12], hat: EVERY(1), bassWave: 'sawtooth', arpWave: 'sawtooth', arpRise: false,
  },
  shop: {
    bpm: 104, scale: MAJOR, chords: [0, 5, 3, 4], bass: [0, 6, 8, 14], arp: EVERY(2),
    kick: [0, 8], snare: [], hat: [4, 12], bassWave: 'triangle', arpWave: 'square', arpRise: false,
  },
};

/** Each area plays in its own key (MIDI root notes). */
const AREA_ROOTS = [57, 62, 52]; // A, D, E

// --- Engine ------------------------------------------------------------------------------------

interface ToneOptions {
  freq: number;
  type?: OscillatorType;
  /** Seconds after now. */
  at?: number;
  dur: number;
  gain: number;
  attack?: number;
  slideTo?: number;
  filter?: { type: BiquadFilterType; freq: number; q?: number };
  detune?: number;
}

interface NoiseOptions {
  at?: number;
  dur: number;
  gain: number;
  attack?: number;
  filter: { type: BiquadFilterType; freq: number; q?: number; to?: number };
}

export class GameAudio {
  private ctx?: BaseAudioContext;
  private master?: GainNode;
  private sfxBus?: GainNode;
  private musicBus?: GainNode;
  private noiseBuffer?: AudioBuffer;
  private settings: Settings = loadSettings();

  // Music sequencer state.
  private track: Track = 'none';
  private area = 0;
  private songGain?: GainNode;
  private stepIndex = 0;
  private nextStepTime = 0;
  private timer?: ReturnType<typeof setInterval>;

  /**
   * @param createContext Makes the audio context. Tests pass an OfflineAudioContext.
   */
  constructor(private readonly createContext: () => BaseAudioContext = () => new AudioContext()) {
    document.addEventListener('visibilitychange', this.onVisibility);
  }

  get sound(): boolean {
    return this.settings.sound;
  }

  get music(): boolean {
    return this.settings.music;
  }

  /** Starts audio. Call from a click or key press; browsers block it otherwise. */
  unlock(): void {
    if (!this.ctx) {
      try {
        this.ctx = this.createContext();
      } catch {
        return; // No Web Audio: play silently.
      }
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.8;
      this.master.connect(this.ctx.destination);
      this.sfxBus = this.ctx.createGain();
      this.sfxBus.gain.value = this.settings.sound ? 0.9 : 0;
      this.sfxBus.connect(this.master);
      this.musicBus = this.ctx.createGain();
      this.musicBus.gain.value = this.settings.music ? 0.45 : 0;
      this.musicBus.connect(this.master);
      const length = this.ctx.sampleRate;
      this.noiseBuffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
      const data = this.noiseBuffer.getChannelData(0);
      for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
      // Start whatever music was asked for before audio was allowed.
      const wanted = this.track;
      this.track = 'none';
      this.playMusic(wanted, this.area);
    }
    const live = this.live();
    // Not only 'suspended': iOS parks the context as 'interrupted' after a call or a screen lock.
    if (live && live.state !== 'running' && live.state !== 'closed') void live.resume();
  }

  setSound(on: boolean): void {
    this.settings.sound = on;
    saveSettings(this.settings);
    this.fade(this.sfxBus, on ? 0.9 : 0, 0.05);
  }

  setMusic(on: boolean): void {
    this.settings.music = on;
    saveSettings(this.settings);
    this.fade(this.musicBus, on ? 0.45 : 0, 0.4);
  }

  /** Switches the background music, fading between songs. */
  playMusic(track: Track, area = 0): void {
    if (track === this.track && area === this.area) return;
    this.track = track;
    this.area = area;
    if (!this.ctx || !this.musicBus) return;
    if (this.songGain) {
      const old = this.songGain;
      this.fade(old, 0, 0.8);
      setTimeout(() => old.disconnect(), 1200);
      this.songGain = undefined;
    }
    clearInterval(this.timer);
    this.timer = undefined;
    if (track === 'none') return;
    this.songGain = this.ctx.createGain();
    this.songGain.gain.value = 0;
    this.songGain.connect(this.musicBus);
    this.fade(this.songGain, 1, 1.2);
    this.stepIndex = 0;
    this.nextStepTime = this.ctx.currentTime + 0.1;
    this.timer = setInterval(() => this.schedule(), 25);
  }

  dispose(): void {
    clearInterval(this.timer);
    document.removeEventListener('visibilitychange', this.onVisibility);
    void this.live()?.close();
  }

  // --- Sound effects -----------------------------------------------------------------------------

  click(): void {
    this.tone({ freq: 880, type: 'sine', dur: 0.05, gain: 0.12 });
  }

  swap(): void {
    this.tone({ freq: 520, slideTo: 720, type: 'triangle', dur: 0.08, gain: 0.12 });
  }

  invalid(): void {
    this.tone({ freq: 180, type: 'square', dur: 0.07, gain: 0.06, filter: { type: 'lowpass', freq: 1200 } });
    this.tone({ freq: 150, type: 'square', at: 0.09, dur: 0.09, gain: 0.06, filter: { type: 'lowpass', freq: 1200 } });
  }

  /** One cascade step: a sound for each potion kind used, specials made and specials going off. */
  step(step: Step): void {
    const kinds = (Object.keys(step.counts) as TileKind[])
      .filter((kind) => step.counts[kind as keyof Step['counts']] > 0)
      .slice(0, 3);
    kinds.forEach((kind, i) => this.match(kind, step.combo, i * 0.03));
    if (step.cleared.some((c) => c.tile.kind === 'sludge')) this.match('sludge', step.combo, 0.05);
    for (const { tile } of step.upgraded) this.specialMade(tile.special);
    if (step.triggered.includes('volatile')) this.blast();
    if (step.triggered.includes('elixir')) this.zap();
  }

  /** A potion kind being matched. Cascades raise the pitch. */
  match(kind: TileKind, combo = 1, at = 0): void {
    const p = 2 ** (((combo - 1) * 2) / 12);
    switch (kind) {
      case 'fire':
        this.noise({ at, dur: 0.35, gain: 0.3, filter: { type: 'lowpass', freq: 3000, to: 400 } });
        this.tone({ at, freq: 110 * p, slideTo: 70 * p, type: 'sawtooth', dur: 0.25, gain: 0.08, filter: { type: 'lowpass', freq: 600 } });
        for (let i = 0; i < 4; i++) {
          this.noise({ at: at + 0.03 + Math.random() * 0.2, dur: 0.02, gain: 0.15, filter: { type: 'bandpass', freq: 3500, q: 2 } });
        }
        break;
      case 'frost':
        [1318, 1976, 2637].forEach((f, i) =>
          this.tone({ at: at + i * 0.035, freq: f * p, type: 'sine', dur: 0.6, gain: 0.08, attack: 0.005 }),
        );
        this.noise({ at, dur: 0.3, gain: 0.04, filter: { type: 'highpass', freq: 6000 } });
        break;
      case 'venom':
        for (let i = 0; i < 4; i++) {
          const f = (300 + Math.random() * 200) * p;
          this.tone({ at: at + i * 0.055, freq: f, slideTo: f * 1.8, type: 'sine', dur: 0.07, gain: 0.16 });
        }
        break;
      case 'arcane':
        [0, 4, 7, 12, 16].forEach((semi, i) =>
          this.tone({ at: at + i * 0.045, freq: 784 * p * 2 ** (semi / 12), type: 'triangle', dur: 0.14, gain: 0.08 }),
        );
        break;
      case 'heal':
        this.tone({ at, freq: 659 * p, type: 'sine', dur: 0.5, gain: 0.1, attack: 0.02 });
        this.tone({ at: at + 0.07, freq: 988 * p, type: 'sine', dur: 0.55, gain: 0.09, attack: 0.02 });
        break;
      case 'ward':
        this.tone({ at, freq: 523 * p, type: 'square', dur: 0.3, gain: 0.09, filter: { type: 'bandpass', freq: 2000, q: 3 } });
        this.tone({ at, freq: 523 * p * 2.76, type: 'square', dur: 0.25, gain: 0.07, filter: { type: 'bandpass', freq: 2500, q: 3 } });
        this.tone({ at: at + 0.02, freq: 1046 * p, type: 'triangle', dur: 0.25, gain: 0.1 });
        break;
      case 'sludge':
        this.noise({ at, dur: 0.2, gain: 0.25, filter: { type: 'lowpass', freq: 400 } });
        this.tone({ at, freq: 90, slideTo: 50, type: 'sine', dur: 0.15, gain: 0.2 });
        break;
    }
  }

  /** A volatile (match 4) or elixir (match 5+) being made. */
  specialMade(special: Special): void {
    if (special === 'volatile') {
      this.noise({ dur: 0.4, gain: 0.25, filter: { type: 'bandpass', freq: 400, q: 1.5, to: 3000 } });
      this.tone({ freq: 330, slideTo: 660, type: 'square', dur: 0.3, gain: 0.05, filter: { type: 'lowpass', freq: 2000 } });
    } else if (special === 'elixir') {
      [523, 659, 784, 1046, 1318].forEach((f, i) =>
        this.tone({ at: i * 0.04, freq: f, type: i % 2 ? 'triangle' : 'sine', dur: 1.1, gain: 0.07, attack: 0.12 }),
      );
      this.noise({ dur: 0.9, gain: 0.04, attack: 0.2, filter: { type: 'highpass', freq: 7000 } });
      this.tone({ freq: 200, slideTo: 1600, type: 'sawtooth', dur: 0.5, gain: 0.03, filter: { type: 'lowpass', freq: 3000 } });
    }
  }

  /** The frost meter filling: the target freezes. */
  freeze(): void {
    this.noise({ dur: 0.25, gain: 0.18, filter: { type: 'highpass', freq: 3000 } });
    [2093, 2637, 3136].forEach((f, i) => this.tone({ at: 0.04 + i * 0.05, freq: f, type: 'sine', dur: 0.5, gain: 0.07 }));
    this.tone({ freq: 400, slideTo: 1200, type: 'triangle', dur: 0.15, gain: 0.06 });
  }

  /** A volatile going off. */
  blast(): void {
    this.noise({ dur: 0.5, gain: 0.4, filter: { type: 'lowpass', freq: 1500, to: 200 } });
    this.tone({ freq: 80, slideTo: 35, type: 'sine', dur: 0.45, gain: 0.45 });
  }

  /** An elixir going off. */
  zap(): void {
    this.tone({ freq: 1400, slideTo: 200, type: 'sawtooth', dur: 0.35, gain: 0.06, filter: { type: 'bandpass', freq: 1500, q: 1 } });
    [0, 7, 12, 19, 24].forEach((semi, i) =>
      this.tone({ at: 0.05 + i * 0.03, freq: 1046 * 2 ** (semi / 12), type: 'triangle', dur: 0.15, gain: 0.08 }),
    );
  }

  /** Your potions hitting an enemy. */
  hit(affinity?: 'weak' | 'resist'): void {
    const soft = affinity === 'resist';
    this.tone({ freq: soft ? 120 : 170, slideTo: 70, type: 'sine', dur: 0.14, gain: soft ? 0.2 : 0.35 });
    this.noise({ dur: 0.06, gain: soft ? 0.06 : 0.14, filter: { type: 'lowpass', freq: soft ? 900 : 2200 } });
    if (affinity === 'weak') {
      this.tone({ at: 0.02, freq: 700, slideTo: 320, type: 'square', dur: 0.12, gain: 0.07, filter: { type: 'lowpass', freq: 2500 } });
    }
  }

  defeatEnemy(): void {
    this.tone({ at: 0.05, freq: 600, slideTo: 140, type: 'square', dur: 0.35, gain: 0.06, filter: { type: 'lowpass', freq: 1800 } });
  }

  /** The player taking damage. */
  hurt(): void {
    this.tone({ freq: 130, slideTo: 55, type: 'sine', dur: 0.28, gain: 0.5 });
    this.noise({ dur: 0.18, gain: 0.25, filter: { type: 'lowpass', freq: 900 } });
  }

  /** Damage bounced back off the Warden's shield. */
  reflect(): void {
    this.tone({ freq: 900, slideTo: 1800, type: 'triangle', dur: 0.15, gain: 0.08 });
    this.tone({ at: 0.05, freq: 170, slideTo: 70, type: 'sine', dur: 0.14, gain: 0.25 });
  }

  /** Shield absorbing a blow. */
  block(): void {
    this.tone({ freq: 1400, type: 'triangle', dur: 0.22, gain: 0.08 });
    this.tone({ freq: 2100, type: 'triangle', dur: 0.18, gain: 0.05 });
  }

  poisonTick(): void {
    const f = 220 + Math.random() * 80;
    this.tone({ freq: f, slideTo: f * 1.6, type: 'sine', dur: 0.08, gain: 0.12 });
  }

  /** Each character's special ability. */
  ability(kind: PotionKind): void {
    switch (kind) {
      case 'fire':
        this.noise({ dur: 0.45, gain: 0.25, filter: { type: 'bandpass', freq: 300, q: 1, to: 2500 } });
        setTimeout(() => this.blast(), 350);
        break;
      case 'frost':
        this.noise({ dur: 1.1, gain: 0.22, attack: 0.2, filter: { type: 'bandpass', freq: 1600, q: 2, to: 500 } });
        [2637, 1976, 3136, 2349].forEach((f, i) => this.tone({ at: 0.2 + i * 0.12, freq: f, type: 'sine', dur: 0.6, gain: 0.06 }));
        break;
      case 'venom':
        for (let i = 0; i < 12; i++) {
          const f = 140 + Math.random() * 160;
          this.tone({ at: i * 0.07, freq: f, slideTo: f * 1.7, type: 'sine', dur: 0.1, gain: 0.18 });
        }
        break;
      case 'arcane':
        [0, 4, 7, 12, 16, 19, 24, 28].forEach((semi, i) =>
          this.tone({ at: i * 0.05, freq: 392 * 2 ** (semi / 12), type: 'triangle', dur: 0.3, gain: 0.08 }),
        );
        this.noise({ at: 0.35, dur: 0.6, gain: 0.06, filter: { type: 'highpass', freq: 5000 } });
        break;
      case 'heal':
        // A warm rising chord.
        [523, 659, 784, 988, 1175].forEach((f, i) =>
          this.tone({ at: i * 0.07, freq: f, type: 'sine', dur: 0.9, gain: 0.08, attack: 0.08 }),
        );
        this.noise({ at: 0.2, dur: 0.7, gain: 0.04, attack: 0.2, filter: { type: 'highpass', freq: 6000 } });
        break;
      case 'ward':
        // A heavy metal clang.
        this.tone({ freq: 220, type: 'square', dur: 0.5, gain: 0.08, filter: { type: 'bandpass', freq: 1200, q: 2 } });
        this.tone({ freq: 220 * 2.76, type: 'square', dur: 0.4, gain: 0.06, filter: { type: 'bandpass', freq: 1800, q: 3 } });
        this.tone({ freq: 160, slideTo: 50, type: 'sine', dur: 0.35, gain: 0.5 });
        this.noise({ dur: 0.15, gain: 0.3, filter: { type: 'lowpass', freq: 2500 } });
        break;
    }
  }

  coin(): void {
    this.tone({ freq: 1318, type: 'square', dur: 0.08, gain: 0.09, filter: { type: 'lowpass', freq: 4000 } });
    this.tone({ at: 0.07, freq: 1760, type: 'square', dur: 0.18, gain: 0.09, filter: { type: 'lowpass', freq: 4000 } });
  }

  footstep(): void {
    this.noise({ dur: 0.07, gain: 0.35, filter: { type: 'lowpass', freq: 700 } });
    this.noise({ at: 0.18, dur: 0.07, gain: 0.3, filter: { type: 'lowpass', freq: 600 } });
  }

  victory(): void {
    [523, 659, 784, 1046].forEach((f, i) =>
      this.tone({ at: i * 0.1, freq: f, type: 'triangle', dur: i === 3 ? 0.6 : 0.15, gain: 0.1 }),
    );
  }

  fanfare(): void {
    const notes: [number, number, number][] = [
      [523, 0, 0.15], [523, 0.15, 0.15], [523, 0.3, 0.15], [659, 0.45, 0.4],
      [587, 0.9, 0.15], [659, 1.05, 0.15], [784, 1.2, 0.8],
    ];
    for (const [f, at, dur] of notes) {
      this.tone({ at, freq: f, type: 'square', dur, gain: 0.06, filter: { type: 'lowpass', freq: 3000 } });
      this.tone({ at, freq: f / 2, type: 'triangle', dur, gain: 0.08 });
    }
  }

  defeat(): void {
    [392, 349, 311, 262].forEach((f, i) =>
      this.tone({ at: i * 0.28, freq: f, type: 'triangle', dur: i === 3 ? 1 : 0.32, gain: 0.1, attack: 0.02 }),
    );
  }

  // --- Synthesis -------------------------------------------------------------------------------

  private tone(o: ToneOptions, bus = this.sfxBus): void {
    if (!this.ctx || !bus || (bus === this.sfxBus && !this.settings.sound)) return;
    const start = this.ctx.currentTime + (o.at ?? 0) + 0.005;
    const osc = this.ctx.createOscillator();
    osc.type = o.type ?? 'sine';
    osc.frequency.setValueAtTime(o.freq, start);
    if (o.slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(1, o.slideTo), start + o.dur);
    if (o.detune) osc.detune.value = o.detune;
    const env = this.envelope(start, o.dur, o.gain, o.attack ?? 0.005);
    let node: AudioNode = osc;
    if (o.filter) {
      const filter = this.ctx.createBiquadFilter();
      filter.type = o.filter.type;
      filter.frequency.value = o.filter.freq;
      filter.Q.value = o.filter.q ?? 0.7;
      node.connect(filter);
      node = filter;
    }
    node.connect(env);
    env.connect(bus);
    osc.start(start);
    osc.stop(start + o.dur + 0.05);
  }

  private noise(o: NoiseOptions, bus = this.sfxBus): void {
    if (!this.ctx || !bus || !this.noiseBuffer || (bus === this.sfxBus && !this.settings.sound)) return;
    const start = this.ctx.currentTime + (o.at ?? 0) + 0.005;
    const source = this.ctx.createBufferSource();
    source.buffer = this.noiseBuffer;
    source.loop = true;
    const filter = this.ctx.createBiquadFilter();
    filter.type = o.filter.type;
    filter.Q.value = o.filter.q ?? 0.7;
    filter.frequency.setValueAtTime(o.filter.freq, start);
    if (o.filter.to) filter.frequency.exponentialRampToValueAtTime(o.filter.to, start + o.dur);
    const env = this.envelope(start, o.dur, o.gain, o.attack ?? 0.003);
    source.connect(filter);
    filter.connect(env);
    env.connect(bus);
    source.start(start, Math.random() * 0.5);
    source.stop(start + o.dur + 0.05);
  }

  private envelope(start: number, dur: number, peak: number, attack: number): GainNode {
    const env = this.ctx!.createGain();
    env.gain.setValueAtTime(0.0001, start);
    env.gain.exponentialRampToValueAtTime(peak, start + Math.min(attack, dur * 0.5));
    env.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    return env;
  }

  private fade(node: GainNode | undefined, to: number, seconds: number): void {
    if (!node || !this.ctx) return;
    const now = this.ctx.currentTime;
    node.gain.cancelScheduledValues(now);
    node.gain.setValueAtTime(node.gain.value, now);
    node.gain.linearRampToValueAtTime(to, now + seconds);
  }

  // --- Music -----------------------------------------------------------------------------------

  /** Schedules the next few sixteenth notes ahead of time, so timing stays tight. */
  private schedule(): void {
    if (!this.ctx || !this.songGain || this.track === 'none') return;
    const song = SONGS[this.track];
    const sixteenth = 60 / song.bpm / 4;
    // Skip ahead after a pause (tab hidden) rather than playing a burst of notes.
    if (this.nextStepTime < this.ctx.currentTime - 0.2) this.nextStepTime = this.ctx.currentTime + 0.05;
    while (this.nextStepTime < this.ctx.currentTime + 0.15) {
      if (this.settings.music) this.playStep(song, this.stepIndex, this.nextStepTime, sixteenth);
      this.stepIndex++;
      this.nextStepTime += sixteenth;
    }
  }

  private playStep(song: Song, step: number, time: number, sixteenth: number): void {
    const bar = Math.floor(step / 16) % song.chords.length;
    const beat = step % 16;
    const root = AREA_ROOTS[this.area] ?? AREA_ROOTS[0];
    const degree = song.chords[bar];
    const noteOf = (d: number, octave: number) =>
      root + octave * 12 + song.scale[((d % 7) + 7) % 7] + 12 * Math.floor(d / 7);
    const chord = [noteOf(degree, 0), noteOf(degree + 2, 0), noteOf(degree + 4, 0)];
    const at = time - this.ctx!.currentTime;
    const bus = this.songGain;

    if (beat === 0) {
      // A soft pad holding the chord for the whole bar.
      for (const note of chord) {
        for (const detune of [-7, 7]) {
          this.tone({ at, freq: midi(note), type: 'sawtooth', detune, dur: sixteenth * 16, gain: 0.026, attack: 0.5, filter: { type: 'lowpass', freq: 900 } }, bus);
        }
      }
    }
    if (song.bass.includes(beat)) {
      const note = chord[0] - 12 + (beat === 14 ? 7 : 0);
      this.tone({ at, freq: midi(note), type: song.bassWave, dur: sixteenth * 1.8, gain: 0.1, filter: { type: 'lowpass', freq: 420 } }, bus);
    }
    if (song.arp.includes(beat)) {
      const index = song.arp.indexOf(beat);
      const pattern = song.arpRise ? [0, 1, 2, 3, 2, 1] : [0, 2, 1, 2, 3, 1];
      const which = pattern[(index + bar) % pattern.length];
      const note = which === 3 ? chord[0] + 12 : chord[which];
      // Slow songs let each arp note ring longer.
      const ring = song.bpm < 90 ? 3 : 1.4;
      this.tone({ at, freq: midi(note + 12), type: song.arpWave, dur: sixteenth * ring, gain: song.bpm < 90 ? 0.05 : 0.03, filter: { type: 'lowpass', freq: 2600 } }, bus);
    }
    if (song.kick.includes(beat)) {
      this.tone({ at, freq: 140, slideTo: 45, type: 'sine', dur: 0.18, gain: 0.32 }, bus);
    }
    if (song.snare.includes(beat)) {
      this.noise({ at, dur: 0.14, gain: 0.12, filter: { type: 'bandpass', freq: 1800, q: 0.8 } }, bus);
    }
    if (song.hat.includes(beat)) {
      this.noise({ at, dur: 0.04, gain: beat % 4 === 2 ? 0.05 : 0.03, filter: { type: 'highpass', freq: 7000 } }, bus);
    }
  }

  /** The real-time context, if there is one (not an offline one used in tests). */
  private live(): AudioContext | undefined {
    return typeof AudioContext !== 'undefined' && this.ctx instanceof AudioContext ? this.ctx : undefined;
  }

  private readonly onVisibility = () => {
    const live = this.live();
    if (!live) return;
    if (document.hidden) void live.suspend();
    else void live.resume();
  };
}

function loadSettings(): Settings {
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? 'null');
    return { sound: saved?.sound !== false, music: saved?.music !== false };
  } catch {
    return { sound: true, music: true };
  }
}

function saveSettings(settings: Settings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Storage blocked: the setting lasts for this visit only.
  }
}
