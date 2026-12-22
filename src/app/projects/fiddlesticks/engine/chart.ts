/**
 * A chart ("map") is what the game plays: one melody line, each note with a pitch and a place in
 * the beat. Charts are made from MIDI files, or written directly in a small text notation.
 */
import { MidiFile, MidiNote, parseMidi } from './midi';
import { FIRST_POSITION_TOP, HIGHEST, LOWEST } from './violin';

export interface ChartNote {
  midi: number;
  /** Start in beats from the first note of the tune. */
  beat: number;
  /** Length in beats. */
  beats: number;
}

export interface Chart {
  title: string;
  bpm: number;
  beatsPerBar: number;
  /** Where in the bar the first note falls, in beats: 0 on the downbeat, 3 for a one-beat pickup in 4/4. */
  pickup: number;
  notes: ChartNote[];
}

/** A chart note placed in seconds, ready to play. */
export interface TimedNote {
  midi: number;
  /** Seconds from the start of play (after the count-in). */
  t: number;
  /** Seconds long. */
  d: number;
}

const STEP: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** "A4" → 69, "F#5" → 78, "Bb3" → 58. Throws on anything else. */
export function noteNumber(name: string): number {
  const m = /^([A-Ga-g])([#b♯♭]?)(-?\d)$/.exec(name.trim());
  if (!m) throw new Error(`"${name}" is not a note name`);
  const accidental = m[2] === '#' || m[2] === '♯' ? 1 : m[2] === 'b' || m[2] === '♭' ? -1 : 0;
  return STEP[m[1].toUpperCase()] + accidental + (Number(m[3]) + 1) * 12;
}

/**
 * Notes from text: each word is a pitch, optionally followed by ":" and its length in beats
 * ("A4 A4 E5:2" is two one-beat As and a two-beat E). "r" is a rest. "|" bar lines are ignored.
 * `unit` is the length of a note with no ":" and scales every stated length.
 */
export function parseTune(text: string, unit = 1): ChartNote[] {
  const notes: ChartNote[] = [];
  let beat = 0;
  for (const word of text.split(/\s+/)) {
    if (!word || word === '|') continue;
    const [pitch, len] = word.split(':');
    const beats = (len === undefined ? 1 : Number(len)) * unit;
    if (!Number.isFinite(beats) || beats <= 0) throw new Error(`"${word}" has a bad length`);
    if (pitch !== 'r') notes.push({ midi: noteNumber(pitch), beat, beats });
    beat += beats;
  }
  return notes;
}

export interface MidiChartOptions {
  /** Which track to take the melody from. Default: the one that looks most like a tune. */
  track?: number;
  title?: string;
}

/**
 * How suitable a track is as the melody: enough notes to be a tune, pitched like one, and mostly
 * one note at a time. Percussion never qualifies.
 */
function melodyScore(notes: MidiNote[], most: number): number {
  const pitched = notes.filter((n) => n.channel !== 9);
  if (pitched.length < 4) return -1;
  const mean = pitched.reduce((s, n) => s + n.midi, 0) / pitched.length;
  let overlaps = 0;
  for (let i = 1; i < pitched.length; i++) if (pitched[i].beat < pitched[i - 1].beat + pitched[i - 1].beats * 0.5) overlaps++;
  const solo = 1 - overlaps / pitched.length;
  const busy = Math.min(1, pitched.length / Math.max(8, most * 0.4));
  // Tunes sit around the treble staff; bass lines and pads score lower.
  const register = 1 - Math.min(1, Math.abs(mean - 72) / 30);
  return busy * (0.5 + solo) * (0.5 + register);
}

/** The tracks of a MIDI file that could be played, best melody candidate first. */
export function melodyTracks(file: MidiFile): { index: number; name: string; notes: number }[] {
  const most = Math.max(...file.tracks.map((t) => t.notes.length));
  return file.tracks
    .map((t, index) => ({ index, name: t.name || `Track ${index + 1}`, notes: t.notes.filter((n) => n.channel !== 9).length, score: melodyScore(t.notes, most) }))
    .filter((t) => t.score >= 0)
    .sort((a, b) => b.score - a.score)
    .map(({ index, name, notes }) => ({ index, name, notes }));
}

/**
 * Fit a melody on the violin: move the whole tune by octaves so as much as possible lies in first
 * position, then fold any note still out of reach into range on its own.
 */
export function fitToViolin(notes: ChartNote[]): ChartNote[] {
  if (!notes.length) return notes;
  let bestShift = 0;
  let bestCost = Infinity;
  for (let shift = -48; shift <= 48; shift += 12) {
    let cost = 0;
    for (const n of notes) {
      const m = n.midi + shift;
      if (m < LOWEST) cost += (LOWEST - m) * 4 * n.beats;
      else if (m > HIGHEST) cost += (m - HIGHEST) * 4 * n.beats;
      else if (m > FIRST_POSITION_TOP) cost += (m - FIRST_POSITION_TOP) * n.beats;
    }
    // Between equal fits, prefer staying where the tune was written.
    cost += Math.abs(shift) * 0.001;
    if (cost < bestCost) {
      bestCost = cost;
      bestShift = shift;
    }
  }
  return notes.map((n) => {
    let midi = n.midi + bestShift;
    while (midi < LOWEST) midi += 12;
    while (midi > HIGHEST) midi -= 12;
    return { ...n, midi };
  });
}

/**
 * Reduce whatever a track holds to one line: where notes start together the highest wins, a note
 * is cut short when the next begins, grace notes too short to bow are dropped, and the tune is
 * moved to start at beat 0.
 */
export function toMelody(raw: ChartNote[]): ChartNote[] {
  const sorted = [...raw].sort((a, b) => a.beat - b.beat || b.midi - a.midi);
  const line: ChartNote[] = [];
  for (const n of sorted) {
    const prev = line[line.length - 1];
    if (prev && n.beat - prev.beat < 0.02) continue; // same instant: the higher one is already in
    if (prev && prev.beat + prev.beats > n.beat) prev.beats = n.beat - prev.beat;
    line.push({ ...n });
  }
  const kept = line.filter((n) => n.beats >= 0.1);
  const start = kept.length ? kept[0].beat : 0;
  return kept.map((n) => ({ midi: n.midi, beat: round(n.beat - start), beats: round(n.beats) }));
}

const round = (v: number): number => Math.round(v * 1000) / 1000;

/** Build a chart from the bytes of a .mid file. */
export function chartFromMidi(data: ArrayBuffer | Uint8Array, opts: MidiChartOptions = {}): Chart {
  const file = parseMidi(data);
  const candidates = melodyTracks(file);
  const index = opts.track ?? candidates[0]?.index;
  const track = index === undefined ? undefined : file.tracks[index];
  if (!track) throw new Error('No melody found in this MIDI file');
  const pitched = track.notes.filter((n) => n.channel !== 9);
  const notes = fitToViolin(toMelody(pitched));
  const first = pitched.filter((n) => n.beats >= 0.1).reduce((min, n) => Math.min(min, n.beat), Infinity);
  const inBar = Number.isFinite(first) ? round(first % file.beatsPerBar) : 0;
  if (!notes.length) throw new Error('That track has no notes long enough to play');
  return {
    title: opts.title || track.name || file.tracks.find((t) => t.name)?.name || 'Untitled',
    bpm: Math.round(Math.max(30, Math.min(240, file.bpm))),
    beatsPerBar: file.beatsPerBar,
    pickup: inBar < 0.05 || file.beatsPerBar - inBar < 0.05 ? 0 : inBar,
    notes,
  };
}

/**
 * Place a chart in seconds. `speed` scales the tempo (0.5 is half speed). A little air is left at
 * the end of each note so that two notes of the same pitch in a row read as two.
 */
export function timeline(chart: Chart, speed = 1): TimedNote[] {
  const beat = 60 / (chart.bpm * speed);
  return chart.notes.map((n) => ({ midi: n.midi, t: n.beat * beat, d: Math.max(0.08, n.beats * beat * 0.94) }));
}

/** Length of a chart in beats. */
export function chartBeats(chart: Chart): number {
  return chart.notes.reduce((end, n) => Math.max(end, n.beat + n.beats), 0);
}

/** 1 (easiest) to 5: how hard a chart is, from its speed, its range and the fingers it needs. */
export function difficulty(chart: Chart): number {
  if (!chart.notes.length) return 1;
  const shortest = Math.min(...chart.notes.map((n) => n.beats)) * (60 / chart.bpm);
  const pitches = new Set(chart.notes.map((n) => n.midi));
  const high = chart.notes.some((n) => n.midi > FIRST_POSITION_TOP);
  let leaps = 0;
  for (let i = 1; i < chart.notes.length; i++) if (Math.abs(chart.notes[i].midi - chart.notes[i - 1].midi) > 7) leaps++; // wider than a string crossing
  let score = 1;
  if (shortest < 0.45) score++;
  if (shortest < 0.26) score++;
  if (pitches.size > 8) score++;
  if (leaps / chart.notes.length > 0.3) score++;
  if (high) score++;
  return Math.min(5, score);
}
