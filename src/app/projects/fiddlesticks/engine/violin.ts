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
}

const FINGERS = ['0', 'L1', '1', 'L2', '2', '3', 'H3', '4'];

/**
 * Where a note is played in first position: on the highest string that reaches it, so a fourth
 * finger is only asked for at the very top (the B on the E string). Null below open G.
 */
export function placeOf(midi: number): Placement | null {
  const m = Math.round(midi);
  if (m < LOWEST) return null;
  let string = 0;
  for (let s = 0; s < STRINGS.length; s++) if (m >= STRINGS[s].open) string = s;
  const semis = m - STRINGS[string].open;
  const shifted = semis >= FINGERS.length;
  return { string, semis, finger: shifted ? '' : FINGERS[semis], shifted };
}

/** A plain-words version of a placement: "open A", "2nd finger on D", "low 2nd finger on A". */
export function describePlacement(p: Placement): string {
  const s = STRINGS[p.string].name;
  if (p.shifted) return `high on the ${s} string`;
  if (p.finger === '0') return `open ${s}`;
  const ordinal = ['', '1st', '2nd', '3rd', '4th'][Number(p.finger.replace(/\D/g, ''))];
  const prefix = p.finger.startsWith('L') ? 'low ' : p.finger.startsWith('H') ? 'high ' : '';
  return `${prefix}${ordinal} finger on ${s}`;
}
