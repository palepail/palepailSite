import { ChangeDetectionStrategy, Component, ElementRef, HostListener, OnDestroy, OnInit, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { FiddleAudio } from './audio/audio';
import { LESSONS } from './content/lessons';
import { planBowing, planFingering } from './engine/bowing';
import { Chart, chartBeats, chartFromMidi, difficulty, melodyTracks, timeline } from './engine/chart';
import { SHIFT_CENTS, midiForCode } from './engine/keys';
import { parseMidi } from './engine/midi';
import { PitchSmoother, noteName } from './engine/pitch';
import { Session, Summary } from './engine/session';
import { STRINGS } from './engine/violin';
import { Highway, STRING_COLOURS } from './view/highway';

type Screen = 'home' | 'ready' | 'play' | 'results' | 'tuner';
type Group = 'basics' | 'drills' | 'songs';
type Mode = 'play' | 'practice' | 'watch';
type Strictness = 'easy' | 'normal' | 'strict';

/** Something that can be played: a lesson, a drill or a song. */
interface Item {
  id: string;
  group: Group;
  title: string;
  sub: string;
  tips: string[];
  chart: Chart;
  /** 1–5. */
  level: number;
  /** For a MIDI file with more than one usable part: the file and its parts, so another can be chosen. */
  midi?: Uint8Array;
  parts?: { index: number; name: string; notes: number }[];
  part?: number;
  imported?: boolean;
}

interface Settings {
  mode: Mode;
  /** Tempo, as a fraction of the written speed. */
  speed: number;
  strictness: Strictness;
  click: boolean;
  guide: boolean;
  /** Milliseconds between playing a note and the game hearing it. */
  latency: number;
  /** Frequency of the A string, in Hz. */
  a4: number;
  /** Show the suggested bow stroke on each note. */
  bowing: boolean;
  /** Suggest the fourth finger where it saves a string crossing. */
  fourth: boolean;
  /** Where notes come from: the microphone, or the computer keyboard (for trying things without a violin). */
  input: 'mic' | 'keys';
}

interface Best {
  stars: number;
  accuracy: number;
  score: number;
}

interface SavedImport {
  name: string;
  /** The .mid file, base64. */
  data: string;
}

const SETTINGS_KEY = 'fiddlesticks.settings';
const BEST_KEY = 'fiddlesticks.best';
const IMPORTS_KEY = 'fiddlesticks.imports';
const BANK = 'assets/fiddlesticks/midi/';
const DEFAULTS: Settings = { mode: 'play', speed: 1, strictness: 'normal', click: true, guide: false, latency: 90, a4: 440, bowing: true, fourth: false, input: 'mic' };
const TOLERANCE: Record<Strictness, number> = { easy: 50, normal: 35, strict: 20 };

function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function save(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage full or blocked: the game still works, it just forgets.
  }
}

const toBase64 = (bytes: Uint8Array): string => btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(''));
const fromBase64 = (text: string): Uint8Array => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

@Component({
  selector: 'app-fiddlesticks',
  imports: [RouterLink],
  templateUrl: './fiddlesticks.component.html',
  styleUrl: './fiddlesticks.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FiddlesticksComponent implements OnInit, OnDestroy {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly canvas = viewChild<ElementRef<HTMLCanvasElement>>('stage');
  private readonly audio = new FiddleAudio();

  readonly screen = signal<Screen>('home');
  readonly tab = signal<Group>('basics');
  readonly settings = signal<Settings>({ ...DEFAULTS, ...load<Partial<Settings>>(SETTINGS_KEY, {}) });
  readonly best = signal<Record<string, Best>>(load(BEST_KEY, {}));
  readonly songs = signal<Item[]>([]);
  readonly imports = signal<Item[]>([]);
  readonly bankError = signal('');
  readonly importError = signal('');
  readonly micError = signal('');
  readonly starting = signal(false);
  readonly selected = signal<Item | null>(null);
  readonly paused = signal(false);
  readonly summary = signal<Summary | null>(null);
  /** What the tuner screen shows. */
  readonly tuner = signal<{ note: string; cents: number; string: number } | null>(null);

  readonly strings = STRINGS;
  readonly stringColours = STRING_COLOURS;
  readonly speeds = [0.5, 0.6, 0.75, 0.9, 1];
  readonly dots = [1, 2, 3, 4, 5];

  private readonly lessons: Item[] = LESSONS.map((l) => ({ id: l.id, group: l.group, title: l.title, sub: l.blurb, tips: l.tips, chart: l.chart, level: difficulty(l.chart) }));

  readonly items = computed<Item[]>(() => {
    const tab = this.tab();
    if (tab !== 'songs') return this.lessons.filter((l) => l.group === tab);
    return [...this.songs()].sort((a, b) => a.level - b.level).concat(this.imports());
  });

  /** A sentence about the player's tuning, for the results screen. */
  readonly tuningAdvice = computed(() => {
    const s = this.summary();
    if (!s || s.counts.perfect + s.counts.good + s.counts.ok === 0) return '';
    const lean = Math.round(s.meanCents);
    const size = Math.round(s.meanAbsCents);
    if (size <= 8) return `Your tuning was very close: ${size} cents out on average.`;
    if (Math.abs(lean) >= 8) return `You were about ${Math.abs(lean)} cents ${lean > 0 ? 'sharp' : 'flat'} on average. Try placing your fingers a touch ${lean > 0 ? 'lower (towards the scroll)' : 'higher (towards the bridge)'}.`;
    return `Your notes were ${size} cents out on average, sometimes sharp and sometimes flat. Slow practice with long bows will steady them.`;
  });

  // ── play state (not signals: it changes every frame and is drawn on the canvas) ──
  private session: Session | null = null;
  private highway: Highway | null = null;
  private smoother = new PitchSmoother();
  private raf = 0;
  private lastFrame = 0;
  private lastBeat = -Infinity;
  private nextTone = 0;
  /** Practice mode with the guide on: ignore the microphone until this time, so the guide is not heard as the player. */
  private deafUntil = 0;
  /** Keys held down in keyboard mode, oldest first; the newest is the note sounding. */
  private heldKeys: { code: string; midi: number }[] = [];
  private shift = false;
  private resizer: ResizeObserver | null = null;
  private tunerRaf = 0;
  private tunerLast = 0;

  constructor() {
    effect(() => save(SETTINGS_KEY, this.settings()));
    // The canvas only exists on the play screen.
    effect(() => {
      const canvas = this.canvas()?.nativeElement ?? null;
      untracked(() => this.attach(canvas));
    });
    // Start each screen from the top (on a phone the game scrolls inside the screen).
    effect(() => {
      this.screen();
      (this.host.nativeElement.querySelector('.fs') as HTMLElement | null)?.scrollTo?.(0, 0);
    });
  }

  ngOnInit(): void {
    void this.loadBank();
    this.loadImports();
  }

  ngOnDestroy(): void {
    cancelAnimationFrame(this.raf);
    cancelAnimationFrame(this.tunerRaf);
    this.resizer?.disconnect();
    this.audio.dispose();
  }

  // ── the song bank ────────────────────────────────────────────────────────────────────────────

  /** Read the list of songs and build a map from each MIDI file. */
  private async loadBank(): Promise<void> {
    try {
      const res = await fetch(BANK + 'bank.json');
      if (!res.ok) throw new Error(String(res.status));
      const bank = (await res.json()) as { songs: { id: string; title: string; by: string; file: string }[] };
      const built = await Promise.all(
        bank.songs.map(async (song): Promise<Item | null> => {
          try {
            const file = await fetch(BANK + song.file);
            if (!file.ok) return null;
            const chart = chartFromMidi(await file.arrayBuffer(), { title: song.title });
            return { id: 'song:' + song.id, group: 'songs', title: song.title, sub: song.by, tips: [], chart, level: difficulty(chart) };
          } catch {
            return null; // one bad file should not hide the rest
          }
        }),
      );
      this.songs.set(built.filter((s): s is Item => s !== null));
    } catch {
      this.bankError.set('The song list could not be loaded. Lessons and drills still work.');
    }
  }

  private loadImports(): void {
    const items: Item[] = [];
    for (const saved of load<SavedImport[]>(IMPORTS_KEY, [])) {
      try {
        items.push(this.itemFromMidi(saved.name, fromBase64(saved.data)));
      } catch {
        // A file that no longer reads is dropped.
      }
    }
    this.imports.set(items);
  }

  private itemFromMidi(name: string, bytes: Uint8Array, part?: number): Item {
    const parts = melodyTracks(parseMidi(bytes));
    const title = name.replace(/\.midi?$/i, '').replace(/[_-]+/g, ' ').trim() || 'Imported tune';
    const chart = chartFromMidi(bytes, { title, track: part });
    return { id: 'import:' + name, group: 'songs', title, sub: 'Your MIDI file', tips: [], chart, level: difficulty(chart), midi: bytes, parts, part: part ?? parts[0]?.index, imported: true };
  }

  async addFile(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    this.importError.set('');
    if (!file) return;
    if (file.size > 300_000) {
      this.importError.set('That file is too big to be a single tune (the limit is 300 KB).');
      return;
    }
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const item = this.itemFromMidi(file.name, bytes);
      this.imports.update((list) => [...list.filter((i) => i.id !== item.id), item].slice(-12));
      save(IMPORTS_KEY, this.imports().map((i): SavedImport => ({ name: i.id.slice('import:'.length), data: toBase64(i.midi!) })));
      this.open(item);
    } catch (e) {
      this.importError.set(e instanceof Error ? e.message : 'That file could not be read.');
    }
  }

  removeImport(item: Item, event: Event): void {
    event.stopPropagation();
    this.imports.update((list) => list.filter((i) => i.id !== item.id));
    save(IMPORTS_KEY, this.imports().map((i): SavedImport => ({ name: i.id.slice('import:'.length), data: toBase64(i.midi!) })));
  }

  /** Use a different part of an imported file as the melody. */
  choosePart(index: string): void {
    const item = this.selected();
    if (!item?.midi) return;
    try {
      const next = this.itemFromMidi(item.id.slice('import:'.length), item.midi, Number(index));
      this.imports.update((list) => list.map((i) => (i.id === next.id ? next : i)));
      this.selected.set(next);
    } catch (e) {
      this.importError.set(e instanceof Error ? e.message : 'That part could not be used.');
    }
  }

  // ── menus ────────────────────────────────────────────────────────────────────────────────────

  set<K extends keyof Settings>(key: K, value: Settings[K]): void {
    this.settings.update((s) => ({ ...s, [key]: value }));
  }

  /** Any tap wakes the sound system: phones silence it after a call or a screen lock. */
  wake(): void {
    this.audio.wake();
  }

  open(item: Item): void {
    this.audio.wake();
    this.micError.set('');
    this.selected.set(item);
    this.screen.set('ready');
  }

  home(): void {
    this.stopLoops();
    this.audio.hush();
    this.audio.stopMic();
    this.session = null;
    this.screen.set('home');
  }

  /** How long a chart lasts at the chosen speed, as "1:20". */
  duration(chart: Chart): string {
    const seconds = Math.round((chartBeats(chart) * 60) / (chart.bpm * this.settings().speed));
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  }

  tempo(chart: Chart): number {
    return Math.round(chart.bpm * this.settings().speed);
  }

  percent(value: number): number {
    return Math.round(value * 100);
  }

  /** The next item in the list after the one just played, if there is one. */
  nextItem(): Item | null {
    const list = this.items();
    const at = list.findIndex((i) => i.id === this.selected()?.id);
    return at >= 0 && at + 1 < list.length ? list[at + 1] : null;
  }

  // ── playing ──────────────────────────────────────────────────────────────────────────────────

  /** Start the selected item. Called from a tap, which is what lets sound and the microphone start. */
  async start(mode?: Mode): Promise<void> {
    const item = this.selected();
    if (!item || this.starting()) return;
    if (mode) this.set('mode', mode);
    const s = this.settings();
    this.micError.set('');
    this.audio.wake();
    if (s.mode !== 'watch' && s.input === 'mic') {
      this.starting.set(true);
      try {
        await this.audio.startMic();
      } catch (e) {
        this.micError.set(e instanceof Error ? e.message : 'The microphone could not be started.');
        return;
      } finally {
        this.starting.set(false);
      }
    }
    const notes = timeline(item.chart, s.speed);
    const beat = 60 / (item.chart.bpm * s.speed);
    // Count in for a whole bar (two if the bar is short), ending where the tune's first bar line falls.
    let leadBeats = item.chart.beatsPerBar + item.chart.pickup;
    while (leadBeats * beat < 2.2) leadBeats += item.chart.beatsPerBar;
    this.session = new Session(notes, {
      tolerance: TOLERANCE[s.strictness],
      // A key press is heard at once; only a microphone lags.
      latency: s.input === 'keys' ? 0 : s.latency / 1000,
      wait: s.mode === 'practice',
      leadIn: leadBeats * beat,
    });
    this.highway = new Highway(notes, planFingering(item.chart, s.fourth), s.bowing ? planBowing(item.chart) : null);
    this.smoother.reset();
    this.lastBeat = -Infinity;
    this.nextTone = 0;
    this.deafUntil = 0;
    this.heldKeys = [];
    this.lastFrame = 0;
    this.paused.set(false);
    this.summary.set(null);
    this.screen.set('play');
  }

  togglePause(): void {
    if (this.screen() !== 'play') return;
    this.paused.update((p) => !p);
    if (this.paused()) {
      this.heldKeys = [];
      this.audio.hush();
    } else this.audio.wake();
  }

  restart(): void {
    this.audio.hush();
    void this.start();
  }

  private finish(): void {
    const session = this.session;
    const item = this.selected();
    if (!session || !item) return;
    cancelAnimationFrame(this.raf);
    this.audio.hush();
    this.audio.stopMic();
    const result = session.summary();
    this.summary.set(result);
    // A keyboard run is for trying things out: it does not count as a best.
    if (this.settings().mode !== 'watch' && this.settings().input === 'mic') {
      const old = this.best()[item.id];
      if (!old || result.accuracy > old.accuracy || (result.accuracy === old.accuracy && result.score > old.score)) {
        this.best.update((b) => ({ ...b, [item.id]: { stars: result.stars, accuracy: result.accuracy, score: result.score } }));
        save(BEST_KEY, this.best());
      }
    }
    this.screen.set('results');
  }

  /** Size the canvas to its box and start (or stop) drawing. */
  private attach(canvas: HTMLCanvasElement | null): void {
    cancelAnimationFrame(this.raf);
    this.resizer?.disconnect();
    this.resizer = null;
    if (!canvas) return;
    const fit = (): void => {
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      const w = Math.max(1, canvas.clientWidth);
      const h = Math.max(1, canvas.clientHeight);
      canvas.width = Math.round(w * ratio);
      canvas.height = Math.round(h * ratio);
    };
    this.resizer = new ResizeObserver(fit);
    this.resizer.observe(canvas);
    fit();
    this.raf = requestAnimationFrame(this.frame);
  }

  private readonly frame = (now: number): void => {
    const canvas = this.canvas()?.nativeElement;
    const session = this.session;
    const highway = this.highway;
    const item = this.selected();
    if (!canvas || !session || !highway || !item || this.screen() !== 'play') return;
    this.raf = requestAnimationFrame(this.frame);
    const dt = this.lastFrame ? Math.min(0.1, (now - this.lastFrame) / 1000) : 0;
    this.lastFrame = now;
    const s = this.settings();
    const watching = s.mode === 'watch';
    const keys = !watching && s.input === 'keys';
    const beat = 60 / (item.chart.bpm * s.speed);
    let pitch: number | null = null;
    let level = 0;

    if (!this.paused()) {
      if (watching) {
        // The game plays itself: it "hears" exactly the note that is due.
        // The note due may be the one after the one still being judged: look at both.
        for (let i = Math.max(0, session.target); i < Math.min(session.notes.length, session.target + 3); i++) {
          const note = session.notes[i];
          if (session.time >= note.t && session.time <= note.t + note.d) pitch = note.midi;
        }
      } else if (keys) {
        const key = this.heldKeys[this.heldKeys.length - 1];
        pitch = key ? key.midi + (this.shift ? SHIFT_CENTS / 100 : 0) : null;
        level = key ? 0.3 : 0;
      } else {
        const heard = now >= this.deafUntil ? this.audio.hear(s.a4) : null;
        level = heard?.level ?? 0;
        pitch = this.smoother.push(heard?.midi ?? null);
      }
      session.step(dt, pitch);

      // Metronome, on every beat while the tune is moving.
      const beatNow = Math.floor(session.time / beat + 1e-6);
      if (beatNow !== this.lastBeat && !session.waiting) {
        this.lastBeat = beatNow;
        const inBar = (((beatNow + Math.round(item.chart.pickup)) % item.chart.beatsPerBar) + item.chart.beatsPerBar) % item.chart.beatsPerBar;
        if (s.click && session.time < session.length + 0.2) this.audio.click(inBar === 0);
      }
      // Guide tone as each note begins.
      while (this.nextTone < session.notes.length && session.notes[this.nextTone].t <= session.time) {
        const note = session.notes[this.nextTone++];
        // With the keyboard the player's own key makes the sound; a guide on top would only muddy it.
        if (watching || (s.guide && !keys)) {
          const length = s.mode === 'practice' ? Math.min(note.d, 0.6) : note.d;
          this.audio.tone(note.midi, length, s.a4);
          if (s.mode === 'practice') {
            this.deafUntil = now + (length + 0.15) * 1000;
            this.smoother.reset();
          }
        }
      }
      if (session.done) {
        this.finish();
        return;
      }
    } else if (!watching && !keys) {
      // Still show what is being heard while paused: handy for finding a note.
      const heard = this.audio.hear(s.a4);
      level = heard?.level ?? 0;
      pitch = this.smoother.push(heard?.midi ?? null);
    }

    const g = canvas.getContext('2d');
    if (!g) return;
    const ratio = canvas.width / Math.max(1, canvas.clientWidth);
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    highway.draw(g, canvas.clientWidth, canvas.clientHeight, {
      session,
      title: item.title,
      beat,
      beatsPerBar: item.chart.beatsPerBar,
      pickup: item.chart.pickup,
      pitch,
      level,
      tolerance: TOLERANCE[s.strictness],
      paused: this.paused(),
      watching,
      keys,
    }, dt);
  };

  // ── tuner ────────────────────────────────────────────────────────────────────────────────────

  async openTuner(): Promise<void> {
    this.micError.set('');
    this.audio.wake();
    this.tuner.set(null);
    this.screen.set('tuner');
    try {
      await this.audio.startMic();
    } catch (e) {
      this.micError.set(e instanceof Error ? e.message : 'The microphone could not be started.');
      return;
    }
    this.smoother.reset();
    cancelAnimationFrame(this.tunerRaf);
    this.tunerRaf = requestAnimationFrame(this.tunerFrame);
  }

  private readonly tunerFrame = (now: number): void => {
    if (this.screen() !== 'tuner') return;
    this.tunerRaf = requestAnimationFrame(this.tunerFrame);
    const midi = this.smoother.push(this.audio.hear(this.settings().a4)?.midi ?? null);
    // The read-out changes about fifteen times a second: any faster is unreadable.
    if (now - this.tunerLast < 66) return;
    this.tunerLast = now;
    if (midi === null) {
      this.tuner.set(null);
      return;
    }
    // Which string is being tuned: the open string nearest to what is heard.
    let string = 0;
    for (let i = 1; i < STRINGS.length; i++) if (Math.abs(midi - STRINGS[i].open) < Math.abs(midi - STRINGS[string].open)) string = i;
    const near = Math.abs(midi - STRINGS[string].open) <= 2.5;
    const target = near ? STRINGS[string].open : Math.round(midi);
    this.tuner.set({ note: noteName(target), cents: Math.round((midi - target) * 100), string: near ? string : -1 });
  };

  /** Where the tuner's needle sits, as a percentage across the gauge. */
  needle(cents: number): number {
    return 50 + Math.max(-50, Math.min(50, cents));
  }

  /** Play an open string for the player to tune to. */
  playString(index: number): void {
    this.audio.hush();
    this.audio.tone(STRINGS[index].open, 2.5, this.settings().a4, 0.2);
  }

  private stopLoops(): void {
    cancelAnimationFrame(this.raf);
    cancelAnimationFrame(this.tunerRaf);
  }

  // ── keys and tab changes ─────────────────────────────────────────────────────────────────────

  @HostListener('document:keydown', ['$event'])
  onKey(event: KeyboardEvent): void {
    if (this.screen() !== 'play') return;
    this.shift = event.shiftKey;
    const keys = this.settings().mode !== 'watch' && this.settings().input === 'keys';
    if (event.key === 'Escape') this.quit();
    else if (event.code === 'Space' || (!keys && (event.key === 'p' || event.key === 'P'))) {
      event.preventDefault();
      this.togglePause();
    } else if (keys && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const midi = midiForCode(event.code);
      if (midi === null) return;
      // The slash and quote keys would otherwise open the browser's find bar.
      event.preventDefault();
      if (event.repeat || this.paused()) return;
      this.heldKeys = this.heldKeys.filter((k) => k.code !== event.code);
      this.heldKeys.push({ code: event.code, midi });
      this.soundHeldKey();
    }
  }

  @HostListener('document:keyup', ['$event'])
  onKeyUp(event: KeyboardEvent): void {
    this.shift = event.shiftKey;
    if (!this.heldKeys.length) return;
    this.heldKeys = this.heldKeys.filter((k) => k.code !== event.code);
    this.soundHeldKey();
  }

  /** A window that loses focus never sees the key come back up: let go of everything. */
  @HostListener('window:blur')
  onBlur(): void {
    this.heldKeys = [];
    this.shift = false;
    this.audio.release();
  }

  /** Sound the newest key still held, or stop if none is. */
  private soundHeldKey(): void {
    const key = this.heldKeys[this.heldKeys.length - 1];
    if (key) this.audio.hold(key.midi + (this.shift ? SHIFT_CENTS / 100 : 0), this.settings().a4);
    else this.audio.release();
  }

  @HostListener('document:visibilitychange')
  onVisibility(): void {
    if (document.hidden && this.screen() === 'play' && !this.paused()) this.togglePause();
  }

  /** Leave the play screen for the options, keeping the item selected. */
  quit(): void {
    this.stopLoops();
    this.audio.hush();
    this.audio.stopMic();
    this.session = null;
    this.screen.set('ready');
  }
}
