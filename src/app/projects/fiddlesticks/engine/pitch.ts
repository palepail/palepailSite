/**
 * Pitch detection for a single melodic instrument (tuned for the violin's range), and the
 * arithmetic between frequencies, MIDI note numbers and cents.
 *
 * The detector is YIN (de Cheveigné & Kawahara, 2002): for each candidate period it measures how
 * different the signal is from itself shifted by that period, and takes the first period where
 * the difference dips low. "First" matters: a bowed string is rich in overtones, and methods that
 * pick the strongest peak tend to land an octave off.
 */

export interface PitchReading {
  /** Fundamental frequency in Hz. */
  freq: number;
  /** 0–1: how periodic the sound is. A clean bowed note is above 0.9; noise is near 0. */
  clarity: number;
  /** Root-mean-square level of the buffer, 0–1. */
  level: number;
}

export interface PitchOptions {
  /** Lowest pitch looked for. Default 180 Hz, just under the violin's open G (196 Hz). */
  minFreq?: number;
  /** Highest pitch looked for. Default 3600 Hz, above anything on the fingerboard. */
  maxFreq?: number;
  /** Quieter than this is treated as silence. Default 0.008. */
  minLevel?: number;
  /** YIN's threshold: lower is stricter about what counts as a pitch. Default 0.15. */
  threshold?: number;
}

/** The pitch of `buf`, or null for silence and for sound with no clear pitch. */
export function detectPitch(buf: Float32Array, sampleRate: number, opts: PitchOptions = {}): PitchReading | null {
  const minFreq = opts.minFreq ?? 180;
  const maxFreq = opts.maxFreq ?? 3600;
  const threshold = opts.threshold ?? 0.15;
  const n = buf.length;

  let sum = 0;
  for (let i = 0; i < n; i++) sum += buf[i] * buf[i];
  const level = Math.sqrt(sum / n);
  if (level < (opts.minLevel ?? 0.008)) return null;

  const tauMax = Math.min(Math.floor(sampleRate / minFreq), Math.floor(n / 2));
  const tauMin = Math.max(2, Math.floor(sampleRate / maxFreq));
  const window = n - tauMax;
  if (tauMax <= tauMin + 1 || window < tauMax) return null;

  // Difference function, then its cumulative mean normalised form (YIN steps 2 and 3).
  const d = new Float32Array(tauMax + 1);
  for (let tau = 1; tau <= tauMax; tau++) {
    let acc = 0;
    for (let j = 0; j < window; j++) {
      const delta = buf[j] - buf[j + tau];
      acc += delta * delta;
    }
    d[tau] = acc;
  }
  let running = 0;
  d[0] = 1;
  for (let tau = 1; tau <= tauMax; tau++) {
    running += d[tau];
    d[tau] = running > 0 ? (d[tau] * tau) / running : 1;
  }

  // The first dip under the threshold, followed down to the bottom of that dip (step 4).
  let best = -1;
  for (let tau = tauMin; tau < tauMax; tau++) {
    if (d[tau] < threshold) {
      while (tau + 1 < tauMax && d[tau + 1] < d[tau]) tau++;
      best = tau;
      break;
    }
  }
  if (best < 0) {
    // No clean dip: accept the deepest one if it is at least plausible.
    let low = 1;
    for (let tau = tauMin; tau < tauMax; tau++) {
      if (d[tau] < low) {
        low = d[tau];
        best = tau;
      }
    }
    if (best < 0 || low > 0.35) return null;
  }

  // Parabolic interpolation between samples (step 5): periods are rarely a whole number.
  let period = best;
  if (best > 1 && best < tauMax) {
    const a = d[best - 1];
    const b = d[best];
    const c = d[best + 1];
    const denom = a - 2 * b + c;
    if (denom !== 0) period = best + (a - c) / (2 * denom);
  }
  return { freq: sampleRate / period, clarity: Math.max(0, Math.min(1, 1 - d[best])), level };
}

/** MIDI note number (69 = A4), fractional: 69.5 is a quarter tone above A4. */
export function freqToMidi(freq: number, a4 = 440): number {
  return 69 + 12 * Math.log2(freq / a4);
}

export function midiToFreq(midi: number, a4 = 440): number {
  return a4 * Math.pow(2, (midi - 69) / 12);
}

/** How far `midi` is from the note `target`, in cents (100 per semitone). Positive is sharp. */
export function centsOff(midi: number, target: number): number {
  return (midi - target) * 100;
}

const NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'B♭', 'B'];

/** "A4", "F♯5". */
export function noteName(midi: number): string {
  const m = Math.round(midi);
  return NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
}

/** "A", "F♯" (no octave). */
export function pitchClass(midi: number): string {
  const m = Math.round(midi);
  return NAMES[((m % 12) + 12) % 12];
}

/**
 * Steadies a stream of readings: one stray frame an octave out (common as a bow changes
 * direction) is dropped by taking the median of the last few.
 */
export class PitchSmoother {
  private readonly recent: number[] = [];
  private silent = 0;

  constructor(private readonly size = 3) {}

  /** Feed a fractional MIDI pitch or null; returns the steadied pitch or null. */
  push(midi: number | null): number | null {
    if (midi === null) {
      // One silent frame inside a note is a gap in detection, not the end of the note.
      if (++this.silent > 2) this.recent.length = 0;
      return this.recent.length ? this.median() : null;
    }
    this.silent = 0;
    this.recent.push(midi);
    if (this.recent.length > this.size) this.recent.shift();
    return this.median();
  }

  reset(): void {
    this.recent.length = 0;
    this.silent = 0;
  }

  private median(): number {
    const sorted = [...this.recent].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
  }
}
