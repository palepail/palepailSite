import { GameEvent } from './engine';

/**
 * Bear Brigade's sound effects and music, synthesized with the Web Audio API: no audio files.
 *
 * Browsers only allow audio after the player interacts with the page, so nothing plays until
 * `unlock()` is called from a click, tap or key press.
 */

export type Track = 'menu' | 'march' | 'boss' | 'none';

interface Settings {
  sound: boolean;
  music: boolean;
}

const SETTINGS_KEY = 'bearBrigade.audio';
const midi = (note: number) => 440 * 2 ** ((note - 69) / 12);

// --- Music -------------------------------------------------------------------------------------

interface Song {
  bpm: number;
  /** Scale steps from the root, in semitones. */
  scale: number[];
  /** Chord roots as scale degrees, one per bar. */
  chords: number[];
  /** A melody: one scale degree (from the root, 7 = octave) per eighth note; null rests. */
  tune: (number | null)[];
  /** Which of the 16 steps in a bar play each part. */
  bass: number[];
  kick: number[];
  snare: number[];
  hat: number[];
  tuneWave: OscillatorType;
  /** Root note (MIDI). */
  root: number;
}

const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const MINOR = [0, 2, 3, 5, 7, 8, 10];
const _ = null;

const SONGS: Record<Exclude<Track, 'none'>, Song> = {
  // A lazy campfire tune: bouncing bass and a whistled melody.
  menu: {
    bpm: 92, scale: MAJOR, chords: [0, 3, 4, 0], root: 55,
    tune: [
      4, _, 2, 4, 5, _, 4, _,  3, _, 5, _, 7, _, _, _,
      6, _, 4, 6, 5, _, 4, 2,  4, _, 2, _, 0, _, _, _,
    ],
    bass: [0, 8], kick: [], snare: [], hat: [4, 12], tuneWave: 'triangle',
  },
  // A jaunty march with a snare-drum backbeat.
  march: {
    bpm: 128, scale: MAJOR, chords: [0, 4, 5, 3, 0, 4, 3, 4], root: 60,
    tune: [
      0, 2, 4, 4, 4, _, 2, 4,  4, 3, 1, _, 1, _, _, _,
      5, 4, 3, 5, 3, _, 1, 3,  4, 2, 0, _, 0, _, _, _,
      7, _, 7, 6, 5, _, 4, 5,  6, _, 4, _, 1, _, _, _,
      3, 2, 3, 4, 5, _, 6, 5,  4, _, 1, _, 2, 3, 4, _,
    ],
    bass: [0, 4, 8, 12], kick: [0, 8], snare: [4, 12, 14], hat: [2, 6, 10, 14], tuneWave: 'square',
  },
  // A driving minor theme for the boss fight.
  boss: {
    bpm: 144, scale: MINOR, chords: [0, 0, 5, 6, 0, 0, 3, 4], root: 57,
    tune: [
      0, _, 0, 2, 3, _, 2, 0,  4, _, 3, _, 2, _, _, _,
      5, _, 4, 3, 4, _, 3, 2,  1, _, 2, _, 4, _, _, _,
    ],
    bass: [0, 2, 3, 6, 8, 10, 11, 14], kick: [0, 3, 6, 8, 11, 14], snare: [4, 12], hat: [0, 2, 4, 6, 8, 10, 12, 14],
    tuneWave: 'sawtooth',
  },
};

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

export class BearAudio {
  private ctx?: BaseAudioContext;
  private master?: GainNode;
  private sfxBus?: GainNode;
  private musicBus?: GainNode;
  private noiseBuffer?: AudioBuffer;
  private settings: Settings = loadSettings();
  /** Music volume when it's on: quieter while paused. */
  private musicLevel = 0.4;

  // Music sequencer state.
  private track: Track = 'none';
  /** Shifts the key up a step every level, so later levels sound a little brighter. */
  private key = 0;
  private songGain?: GainNode;
  private stepIndex = 0;
  private nextStepTime = 0;
  private timer?: ReturnType<typeof setInterval>;

  /** When each throttled sound last played (context time), so a horde doesn't become a roar. */
  private lastPlayed: Record<string, number> = {};

  /** @param createContext Makes the audio context. Tests pass an OfflineAudioContext. */
  constructor(private readonly createContext: () => BaseAudioContext = () => new AudioContext()) {
    document.addEventListener('visibilitychange', this.onVisibility);
  }

  get sound(): boolean {
    return this.settings.sound;
  }

  get music(): boolean {
    return this.settings.music;
  }

  /** Starts audio. Call from a click, tap or key press; browsers block it otherwise. */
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
      this.musicBus.gain.value = this.settings.music ? this.musicLevel : 0;
      this.musicBus.connect(this.master);
      const length = this.ctx.sampleRate;
      this.noiseBuffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
      const data = this.noiseBuffer.getChannelData(0);
      for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
      // Start whatever music was asked for before audio was allowed.
      const wanted = this.track;
      this.track = 'none';
      this.playMusic(wanted, this.key);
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
    this.fade(this.musicBus, on ? this.musicLevel : 0, 0.4);
  }

  /** Turns the music down (paused) or back up. */
  duck(ducked: boolean): void {
    this.musicLevel = ducked ? 0.12 : 0.4;
    if (this.settings.music) this.fade(this.musicBus, this.musicLevel, 0.3);
  }

  /** Switches the background music, fading between songs. `level` sets the key. */
  playMusic(track: Track, level = 1): void {
    const key = ((level - 1) * 2) % 7;
    if (track === this.track && key === this.key) return;
    this.track = track;
    this.key = key;
    if (!this.ctx || !this.musicBus) return;
    if (this.songGain) {
      const old = this.songGain;
      this.fade(old, 0, 0.6);
      setTimeout(() => old.disconnect(), 1000);
      this.songGain = undefined;
    }
    clearInterval(this.timer);
    this.timer = undefined;
    if (track === 'none') return;
    this.songGain = this.ctx.createGain();
    this.songGain.gain.value = 0;
    this.songGain.connect(this.musicBus);
    this.fade(this.songGain, 1, 0.8);
    this.stepIndex = 0;
    this.nextStepTime = this.ctx.currentTime + 0.1;
    this.timer = setInterval(() => this.schedule(), 25);
  }

  dispose(): void {
    clearInterval(this.timer);
    document.removeEventListener('visibilitychange', this.onVisibility);
    void this.live()?.close();
  }

  /** Plays the sounds for one tick of the game. */
  events(events: GameEvent[]): void {
    if (!this.ctx || !this.settings.sound) return;
    let kills = 0;
    for (const e of events) {
      switch (e.type) {
        case 'volley':
          this.volley();
          break;
        case 'hits':
          this.hits(e.boss);
          break;
        case 'kill':
          // A big burst of kills plays a few pops, not dozens.
          if (kills++ < 3) this.kill(e.big, kills * 0.025);
          break;
        case 'bump':
          this.bump(e.lost);
          break;
        case 'leak':
          this.leak();
          break;
        case 'gate':
          this.gate(e.good);
          break;
        case 'gateUp':
          this.gateUp(e.value);
          break;
        case 'pot':
          this.pot();
          break;
        case 'boss':
          this.bossArrives();
          break;
        case 'won':
          this.won();
          break;
        case 'lost':
          this.lost();
          break;
      }
    }
  }

  // --- Sound effects -----------------------------------------------------------------------------

  click(): void {
    this.tone({ freq: 660, slideTo: 880, type: 'triangle', dur: 0.06, gain: 0.1 });
  }

  /** Buying an upgrade. */
  buy(): void {
    this.coin();
    this.tone({ at: 0.12, freq: 1046, type: 'triangle', dur: 0.25, gain: 0.08 });
  }

  /** The squad's honey blasters: a soft, wet "plip". */
  volley(): void {
    if (!this.ready('volley', 0.08)) return;
    const f = 380 + Math.random() * 60;
    this.tone({ freq: f, slideTo: f * 1.9, type: 'sine', dur: 0.06, gain: 0.07 });
    this.noise({ dur: 0.03, gain: 0.03, filter: { type: 'bandpass', freq: 2500, q: 1.5 } });
  }

  /** Honey splatting on critters (or thudding into the boss). */
  hits(boss: boolean): void {
    if (!this.ready('hits', 0.06)) return;
    if (boss) {
      this.tone({ freq: 120, slideTo: 70, type: 'sine', dur: 0.08, gain: 0.14 });
    } else {
      this.noise({ dur: 0.05, gain: 0.07, filter: { type: 'lowpass', freq: 1400 } });
    }
  }

  /** A critter routed: a cartoon pop, deeper and longer for the big ones. */
  kill(big: boolean, at = 0): void {
    if (!this.ready(big ? 'killBig' : 'kill', big ? 0.05 : 0.035)) return;
    const f = (big ? 300 : 650) * (0.9 + Math.random() * 0.25);
    this.tone({ at, freq: f, slideTo: f * 0.45, type: 'square', dur: big ? 0.22 : 0.09, gain: big ? 0.07 : 0.05, filter: { type: 'lowpass', freq: 2200 } });
    this.noise({ at, dur: big ? 0.18 : 0.06, gain: big ? 0.16 : 0.08, filter: { type: 'bandpass', freq: big ? 700 : 1800, q: 1 } });
    if (big) this.tone({ at, freq: 110, slideTo: 45, type: 'sine', dur: 0.25, gain: 0.3 });
  }

  /** A critter crashing into the squad and knocking bears out. */
  bump(lost: number): void {
    if (!this.ready('bump', 0.08)) return;
    const heavy = lost >= 4;
    this.tone({ freq: heavy ? 110 : 150, slideTo: 50, type: 'sine', dur: 0.22, gain: heavy ? 0.5 : 0.35 });
    this.noise({ dur: 0.12, gain: 0.18, filter: { type: 'lowpass', freq: 900 } });
    // A little "oof".
    this.tone({ at: 0.03, freq: 260, slideTo: 170, type: 'triangle', dur: 0.12, gain: 0.08 });
  }

  /** A critter slipped past and raided the stash: a sly falling jingle of stolen coins. */
  leak(): void {
    if (!this.ready('leak', 0.15)) return;
    [1760, 1318, 1046].forEach((f, i) =>
      this.tone({ at: i * 0.06, freq: f, type: 'square', dur: 0.08, gain: 0.05, filter: { type: 'lowpass', freq: 3500 } }),
    );
    this.tone({ at: 0.2, freq: 220, slideTo: 140, type: 'triangle', dur: 0.2, gain: 0.12 });
  }

  /** Passing through a gate: a whoosh, then a bright chime or a sour buzz. */
  gate(good: boolean): void {
    this.noise({ dur: 0.3, gain: 0.12, filter: { type: 'bandpass', freq: 600, q: 1, to: 3000 } });
    if (good) {
      [523, 659, 784, 1046].forEach((f, i) =>
        this.tone({ at: 0.05 + i * 0.05, freq: f, type: 'triangle', dur: 0.3, gain: 0.13 }),
      );
    } else {
      this.tone({ at: 0.05, freq: 220, slideTo: 150, type: 'sawtooth', dur: 0.35, gain: 0.09, filter: { type: 'lowpass', freq: 1200 } });
      this.tone({ at: 0.05, freq: 233, slideTo: 157, type: 'sawtooth', dur: 0.35, gain: 0.09, filter: { type: 'lowpass', freq: 1200 } });
    }
  }

  /** Shooting a ⬆ gate up a notch: a tick that climbs as the number does. */
  gateUp(value: number): void {
    if (!this.ready('gateUp', 0.04)) return;
    const f = 600 * 2 ** (Math.min(Math.abs(value), 24) / 24);
    this.tone({ freq: f, type: 'square', dur: 0.04, gain: 0.04, filter: { type: 'lowpass', freq: 3000 } });
  }

  /** A honey pot cracking open. */
  pot(): void {
    this.noise({ dur: 0.12, gain: 0.25, filter: { type: 'highpass', freq: 1500 } });
    this.tone({ freq: 900, slideTo: 500, type: 'triangle', dur: 0.1, gain: 0.08 });
    [784, 988, 1175, 1568].forEach((f, i) =>
      this.tone({ at: 0.1 + i * 0.06, freq: f, type: 'sine', dur: 0.35, gain: 0.08 }),
    );
  }

  /** The boss stomping in. */
  bossArrives(): void {
    for (let i = 0; i < 3; i++) {
      this.tone({ at: i * 0.35, freq: 90, slideTo: 35, type: 'sine', dur: 0.3, gain: 0.5 });
      this.noise({ at: i * 0.35, dur: 0.2, gain: 0.2, filter: { type: 'lowpass', freq: 500 } });
    }
    // A low growl.
    this.tone({ at: 1.05, freq: 75, slideTo: 55, type: 'sawtooth', dur: 0.9, gain: 0.1, attack: 0.1, filter: { type: 'lowpass', freq: 500 } });
    this.noise({ at: 1.05, dur: 0.9, gain: 0.12, attack: 0.1, filter: { type: 'bandpass', freq: 300, q: 3, to: 180 } });
  }

  coin(): void {
    this.tone({ freq: 1318, type: 'square', dur: 0.08, gain: 0.08, filter: { type: 'lowpass', freq: 4000 } });
    this.tone({ at: 0.07, freq: 1760, type: 'square', dur: 0.18, gain: 0.08, filter: { type: 'lowpass', freq: 4000 } });
  }

  /** Level cleared: a brass-band fanfare. */
  won(): void {
    this.playMusic('none');
    const notes: [number, number, number][] = [
      [60, 0.2, 0.15], [64, 0.35, 0.15], [67, 0.5, 0.15], [72, 0.65, 0.35],
      [67, 1.0, 0.15], [72, 1.15, 0.9],
    ];
    for (const [n, at, dur] of notes) {
      this.tone({ at, freq: midi(n + 12), type: 'square', dur, gain: 0.06, filter: { type: 'lowpass', freq: 3000 } });
      this.tone({ at, freq: midi(n), type: 'sawtooth', dur, gain: 0.04, filter: { type: 'lowpass', freq: 1800 } });
    }
    this.tone({ at: 1.15, freq: midi(48), type: 'triangle', dur: 0.9, gain: 0.15 });
    this.noise({ at: 1.15, dur: 0.8, gain: 0.08, filter: { type: 'highpass', freq: 6000 } });
  }

  /** Level lost: a sad trombone. */
  lost(): void {
    this.playMusic('none');
    [62, 61, 60, 59].forEach((n, i) => {
      const last = i === 3;
      this.tone({
        at: 0.3 + i * 0.4, freq: midi(n), slideTo: last ? midi(n) * 0.94 : undefined, type: 'sawtooth',
        dur: last ? 1.1 : 0.38, gain: 0.14, attack: 0.04, filter: { type: 'lowpass', freq: 900 },
      });
    });
  }

  // --- Synthesis -------------------------------------------------------------------------------

  /** True (and remembered) when a throttled sound hasn't played for `gap` seconds. */
  private ready(key: string, gap: number): boolean {
    const now = this.ctx?.currentTime ?? 0;
    if (now - (this.lastPlayed[key] ?? -1) < gap) return false;
    this.lastPlayed[key] = now;
    return true;
  }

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
    const root = song.root + this.key;
    const noteOf = (d: number) => root + song.scale[((d % 7) + 7) % 7] + 12 * Math.floor(d / 7);
    const degree = song.chords[bar];
    const chord = [noteOf(degree), noteOf(degree + 2), noteOf(degree + 4)];
    const at = time - this.ctx!.currentTime;
    const bus = this.songGain;

    if (beat === 0) {
      // A soft accordion-ish pad holding the chord for the bar.
      for (const note of chord) {
        this.tone({ at, freq: midi(note), type: 'sawtooth', detune: 6, dur: sixteenth * 16, gain: 0.018, attack: 0.3, filter: { type: 'lowpass', freq: 1100 } }, bus);
      }
    }
    if (song.bass.includes(beat)) {
      // Oom-pah: root on the beat, fifth on the off-beats of a march.
      const fifth = song.bass.length === 4 && beat % 8 === 4;
      const note = (fifth ? chord[2] : chord[0]) - 24;
      this.tone({ at, freq: midi(note), type: 'triangle', dur: sixteenth * 1.8, gain: 0.16, filter: { type: 'lowpass', freq: 600 } }, bus);
    }
    if (beat % 2 === 0) {
      const degreeOrRest = song.tune[(step / 2) % song.tune.length];
      if (degreeOrRest !== null && degreeOrRest !== undefined) {
        // Hold the note until the next one.
        let length = 1;
        while (length < 4 && song.tune[(step / 2 + length) % song.tune.length] === null) length++;
        const note = noteOf(degreeOrRest) + 12;
        this.tone({ at, freq: midi(note), type: song.tuneWave, dur: sixteenth * 2 * length * 0.9, gain: song.tuneWave === 'triangle' ? 0.07 : 0.03, attack: 0.01, filter: { type: 'lowpass', freq: 2400 } }, bus);
      }
    }
    if (song.kick.includes(beat)) {
      this.tone({ at, freq: 130, slideTo: 45, type: 'sine', dur: 0.16, gain: 0.3 }, bus);
    }
    if (song.snare.includes(beat)) {
      this.noise({ at, dur: 0.12, gain: beat === 14 ? 0.06 : 0.11, filter: { type: 'bandpass', freq: 1900, q: 0.8 } }, bus);
    }
    if (song.hat.includes(beat)) {
      this.noise({ at, dur: 0.035, gain: 0.03, filter: { type: 'highpass', freq: 7000 } }, bus);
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
