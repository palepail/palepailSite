/** The violin's four strings and where each note is found on them in first position. */

export interface ViolinString {
  name: 'G' | 'D' | 'A' | 'E';
  /** MIDI note of the open string. */
  open: number;
}

export const STRINGS: readonly ViolinString[] = [
  { name: 'G', open: 55 },
  { name: 'D', open: 62 },
  { name: 'A', open: 69 },
  { name: 'E', open: 76 },
];

/** Lowest note on the instrument (open G) and the top of first position (B on the E string). */
export const LOWEST = 55;
export const FIRST_POSITION_TOP = 83;
/** As high as the game will ask for. */
export const HIGHEST = 88;

export interface Placement {
  /** 0 = G, 1 = D, 2 = A, 3 = E. */
  string: number;
  /** Semitones above the open string. */
  semis: number;
  /** What to put down: "0" open, "1"–"4" a finger, "L1"/"L2" low, "H3" high. Empty above first position. */
  finger: string;
  /** True when the note needs the hand to leave first position. */
  shifted: boolean;
  /** The finger alone, 0–4 (0 is the open string). */
  digit: number;
  /**
   * The note under that finger, spelled the way the finger reads it: each finger covers one letter
   * (on the A string: B, C, D, E), and the accidental says where on the fingerboard it sits. "C"
   * and "♮" for a low second finger on A, "C" and "♯" for a high one.
   */
  letter: string;
  accidental: Accidental;
}

export type Accidental = '♭' | '♮' | '♯';

const FINGERS = ['0', 'L1', '1', 'L2', '2', '3', 'H3', '4'];
/** Which finger plays each semitone above the open string. */
const DIGITS = [0, 1, 1, 2, 2, 3, 3, 4];
const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
/** Semitones above C of each natural note. */
const NATURAL = [0, 2, 4, 5, 7, 9, 11];

/** The placement of `midi` on a given string (which must be at or below it). */
export function placeOn(string: number, midi: number): Placement {
  const m = Math.round(midi);
  const semis = m - STRINGS[string].open;
  const shifted = semis >= FINGERS.length;
  const digit = shifted ? 0 : DIGITS[semis];
  // The finger's letter is the open string's letter moved up one for each finger.
  const at = (LETTERS.indexOf(STRINGS[string].name) + digit) % 7;
  let off = ((((m % 12) - NATURAL[at]) % 12) + 12) % 12;
  if (off > 6) off -= 12;
  if (shifted || Math.abs(off) > 1) {
    // Above first position there is no finger to spell from: use the plain name.
    const sharp = [0, 1, 0, -1, 0, 0, 1, 0, 1, 0, -1, 0][((m % 12) + 12) % 12];
    const letter = ['C', 'C', 'D', 'E', 'E', 'F', 'F', 'G', 'G', 'A', 'B', 'B'][((m % 12) + 12) % 12];
    return { string, semis, finger: '', shifted: true, digit: 0, letter, accidental: sharp > 0 ? '♯' : sharp < 0 ? '♭' : '♮' };
  }
  return { string, semis, finger: FINGERS[semis], shifted: false, digit, letter: LETTERS[at], accidental: off > 0 ? '♯' : off < 0 ? '♭' : '♮' };
}

/**
 * Where a note is played in first position: on the highest string that reaches it, so a fourth
 * finger is only asked for at the very top (the B on the E string). Null below open G.
 */
export function placeOf(midi: number): Placement | null {
  const m = Math.round(midi);
  if (m < LOWEST) return null;
  let string = 0;
  for (let s = 0; s < STRINGS.length; s++) if (m >= STRINGS[s].open) string = s;
  return placeOn(string, m);
}

/** The note a placement sounds, without its octave: "C♯", "F", "B♭". A natural is left unmarked. */
export function spelled(p: Placement): string {
  return p.letter + (p.accidental === '♮' ? '' : p.accidental);
}

/** A plain-words version of a placement: "open A", "2nd finger on D", "low 2nd finger on A". */
export function describePlacement(p: Placement): string {
  const s = STRINGS[p.string].name;
  if (p.shifted) return `${spelled(p)}, high on the ${s} string`;
  if (p.finger === '0') return `open ${s}`;
  // The accidental is always said for a fingered note, natural included: it is what places the finger.
  const note = ` (${p.letter}${p.accidental === '♮' ? ' natural' : p.accidental === '♯' ? ' sharp' : ' flat'})`;
  const ordinal = ['', '1st', '2nd', '3rd', '4th'][Number(p.finger.replace(/\D/g, ''))];
  const prefix = p.finger.startsWith('L') ? 'low ' : p.finger.startsWith('H') ? 'high ' : '';
  return `${prefix}${ordinal} finger on ${s}${note}`;
}
