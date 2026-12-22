/**
 * One play-through of a chart: keeps the clock, listens to the pitch coming in, and decides how
 * well each note was played. It knows nothing about microphones or drawing, so a whole
 * performance can be replayed in a test.
 */
import { TimedNote } from './chart';

export type Rating = 'perfect' | 'good' | 'ok' | 'miss';

export interface NoteResult {
  /** Seconds of in-tune sound heard inside the note. */
  heard: number;
  /** Null until the note has gone by. */
  rating: Rating | null;
}

export interface SessionOptions {
  /** How far off a pitch may be and still count, in cents. */
  tolerance: number;
  /** Seconds between a sound being made and the game hearing it; the judging runs this far behind. */
  latency: number;
  /** Practice mode: the tune stops at each note until it is played. */
  wait: boolean;
  /** Seconds of count-in before the first note. */
  leadIn: number;
}

export interface Summary {
  score: number;
  /** 0–1: points earned out of the most possible, before combo bonuses. */
  accuracy: number;
  maxCombo: number;
  counts: Record<Rating, number>;
  /** Average tuning error on the notes that were attempted, in cents; positive is sharp. */
  meanCents: number;
  /** Average size of that error, whichever way. */
  meanAbsCents: number;
  /** 0–5. */
  stars: number;
}

const POINTS: Record<Rating, number> = { perfect: 100, good: 70, ok: 40, miss: 0 };
/** A note may be started this early or held this late and still count towards it. */
const EARLY = 0.06;
const LATE = 0.1;
/** In practice mode, this much in-tune sound moves the tune on. */
const WAIT_HOLD = 0.07;

export class Session {
  /** Seconds into the tune; negative during the count-in. */
  time: number;
  score = 0;
  combo = 0;
  maxCombo = 0;
  /** True while practice mode is holding the tune for the player. */
  waiting = false;
  readonly results: NoteResult[];
  /** Notes judged since the last call to `drain`, for the screen to react to. */
  private fresh: { index: number; rating: Rating }[] = [];
  /** First note not yet judged. */
  private next = 0;
  private waited = 0;
  private centsSum = 0;
  private centsAbs = 0;
  private centsCount = 0;

  constructor(
    readonly notes: readonly TimedNote[],
    readonly opts: SessionOptions,
  ) {
    this.time = -opts.leadIn;
    this.results = notes.map(() => ({ heard: 0, rating: null }));
  }

  get done(): boolean {
    const last = this.notes[this.notes.length - 1];
    return this.next >= this.notes.length && (!last || this.time > last.t + last.d + 0.6);
  }

  /** Total length in seconds, count-in excluded. */
  get length(): number {
    const last = this.notes[this.notes.length - 1];
    return last ? last.t + last.d : 0;
  }

  /** The moment being judged: the clock, less the time sound takes to arrive. */
  get judged(): number {
    return this.opts.wait ? this.time : this.time - this.opts.latency;
  }

  /** The note to play now: the one sounding at the judged moment, or else the next to come. -1 at the end. */
  get target(): number {
    return this.next < this.notes.length ? this.next : -1;
  }

  private inTune(pitch: number | null, note: TimedNote): boolean {
    return pitch !== null && Math.abs(pitch - note.midi) * 100 <= this.opts.tolerance;
  }

  /** Advance by `dt` seconds having heard `pitch` (a fractional MIDI note, or null for none). */
  step(dt: number, pitch: number | null): void {
    dt = Math.max(0, Math.min(0.1, dt));
    if (this.opts.wait) this.stepWaiting(dt, pitch);
    else this.stepPerforming(dt, pitch);
  }

  private stepPerforming(dt: number, pitch: number | null): void {
    this.time += dt;
    const now = this.judged;
    for (let i = this.next; i < this.notes.length; i++) {
      const note = this.notes[i];
      if (note.t - EARLY > now) break;
      if (now <= note.t + note.d + LATE) {
        if (this.inTune(pitch, note)) this.results[i].heard += dt;
        if (now >= note.t && now <= note.t + note.d) this.noteTuning(pitch, note);
      }
    }
    while (this.next < this.notes.length) {
      const note = this.notes[this.next];
      if (now <= note.t + note.d + LATE) break;
      const need = Math.max(0.05, note.d * 0.75);
      const frac = this.results[this.next].heard / need;
      this.judge(this.next, frac >= 0.8 ? 'perfect' : frac >= 0.5 ? 'good' : frac >= 0.2 ? 'ok' : 'miss');
      this.next++;
    }
  }

  private stepWaiting(dt: number, pitch: number | null): void {
    const note = this.notes[this.next];
    if (!note) {
      this.time += dt;
      return;
    }
    const result = this.results[this.next];
    if (this.time < note.t) {
      this.waiting = false;
      this.time = Math.min(note.t, this.time + dt);
      return;
    }
    if (result.heard < WAIT_HOLD) {
      // Holding at the start of the note until it is heard.
      this.waiting = true;
      this.waited += dt;
      this.noteTuning(pitch, note);
      if (this.inTune(pitch, note)) result.heard += dt;
      return;
    }
    this.waiting = false;
    this.time += dt;
    if (this.time >= note.t + note.d) {
      // Found straight away is as good as it gets; a long hunt still counts as played.
      this.judge(this.next, this.waited < 1 ? 'perfect' : this.waited < 3 ? 'good' : 'ok');
      this.next++;
      this.waited = 0;
    }
  }

  /** Record how far out of tune an attempt at `note` is (ignoring pitches that are another note altogether). */
  private noteTuning(pitch: number | null, note: TimedNote): void {
    if (pitch === null) return;
    const cents = (pitch - note.midi) * 100;
    if (Math.abs(cents) > 100) return;
    this.centsSum += cents;
    this.centsAbs += Math.abs(cents);
    this.centsCount++;
  }

  private judge(index: number, rating: Rating): void {
    this.results[index].rating = rating;
    if (rating === 'miss') this.combo = 0;
    else {
      this.combo++;
      this.maxCombo = Math.max(this.maxCombo, this.combo);
      // A streak is worth up to double.
      this.score += Math.round(POINTS[rating] * (1 + Math.min(this.combo, 30) / 30));
    }
    this.fresh.push({ index, rating });
  }

  /** Notes judged since this was last called. */
  drain(): { index: number; rating: Rating }[] {
    const out = this.fresh;
    this.fresh = [];
    return out;
  }

  summary(): Summary {
    const counts: Record<Rating, number> = { perfect: 0, good: 0, ok: 0, miss: 0 };
    let points = 0;
    let judged = 0;
    for (const r of this.results) {
      if (!r.rating) continue;
      counts[r.rating]++;
      points += POINTS[r.rating];
      judged++;
    }
    const accuracy = judged ? points / (judged * 100) : 0;
    const stars = !judged ? 0 : accuracy >= 0.95 ? 5 : accuracy >= 0.85 ? 4 : accuracy >= 0.7 ? 3 : accuracy >= 0.5 ? 2 : 1;
    return {
      score: this.score,
      accuracy,
      maxCombo: this.maxCombo,
      counts,
      meanCents: this.centsCount ? this.centsSum / this.centsCount : 0,
      meanAbsCents: this.centsCount ? this.centsAbs / this.centsCount : 0,
      stars,
    };
  }
}
