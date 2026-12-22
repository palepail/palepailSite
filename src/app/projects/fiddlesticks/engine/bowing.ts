/**
 * Suggested bowing and fingering for a chart: which way the bow travels on each note, and when a
 * fourth finger saves a string crossing. MIDI files carry neither, so both are worked out from
 * the conventions string players and teachers use:
 *
 *  - the first note of a bar is a down-bow, and a lone pickup note before a bar line is an up-bow
 *    (a bar that opens with a rest is treated the same way: it is counted back from the next bar);
 *  - otherwise the bow alternates, one stroke a note;
 *  - when that would bring an up-bow onto the first beat of a bar, the bar before is adjusted: a
 *    long–short pair (a dotted rhythm) is "hooked" into one stroke, or the bow is lifted and reset
 *    after a long note or a rest, or failing those the last two notes share a bow (the familiar
 *    down, up, up of a waltz);
 *  - an open string between notes on the string below is better taken with the fourth finger on
 *    that lower string, which keeps the bow where it is.
 *
 * These are suggestions, as bowings in printed music are: the game cannot hear which way a bow
 * is going or which finger is down, and does not score either.
 */
import { Chart, ChartNote } from './chart';
import { Placement, placeOf, placeOn } from './violin';

export type BowDirection = 'down' | 'up';

export interface Bow {
  dir: BowDirection;
  /** Played in the same stroke as the note before it (the bow stops and goes on the same way). */
  hooked: boolean;
  /** The bow is lifted and brought back to the frog before this note. */
  retake: boolean;
}

/** Which bar a note starts in, counting a pickup as bar 0. */
function barOf(note: ChartNote, chart: Chart): number {
  return Math.floor((note.beat + chart.pickup + 1e-6) / chart.beatsPerBar);
}

/** A bow direction for every note of the chart. */
export function planBowing(chart: Chart): Bow[] {
  const notes = chart.notes;
  const bows: Bow[] = notes.map(() => ({ dir: 'down', hooked: false, retake: false }));
  if (!notes.length) return bows;
  const beatSeconds = 60 / chart.bpm;

  // Group note indices by bar.
  const bars: number[][] = [];
  for (let i = 0; i < notes.length; i++) {
    const b = barOf(notes[i], chart);
    const last = bars[bars.length - 1];
    if (last && barOf(notes[last[0]], chart) === b) last.push(i);
    else bars.push([i]);
  }

  /** Mark a hook in `bar` (indices) so that it takes an even number of strokes. Returns false if nothing suits. */
  const hookWithin = (bar: number[]): boolean => {
    // Two quick equal notes at the end of the bar slur together most naturally of all.
    if (bar.length >= 3) {
      const a = notes[bar[bar.length - 2]];
      const b = notes[bar[bar.length - 1]];
      if (a.beats <= 0.5 && Math.abs(a.beats - b.beats) < 0.01 && Math.abs(a.beat + a.beats - b.beat) < 0.05) {
        bows[bar[bar.length - 1]].hooked = true;
        return true;
      }
    }
    // Otherwise a long note followed by a short one (a dotted rhythm) is the pair to hook.
    for (let k = 0; k + 1 < bar.length; k++) {
      const a = notes[bar[k]];
      const b = notes[bar[k + 1]];
      if (a.beats >= b.beats * 2.5 && Math.abs(a.beat + a.beats - b.beat) < 0.05) {
        bows[bar[k + 1]].hooked = true;
        return true;
      }
    }
    return false;
  };

  let dir: BowDirection = 'down';
  for (let b = 0; b < bars.length; b++) {
    const bar = bars[b];
    const next = bars[b + 1];
    // A bar that begins with a rest is bowed like a pickup: it leads into the next bar line.
    const firstInBar = (notes[bar[0]].beat + chart.pickup) % chart.beatsPerBar;
    const isPickup = (b === 0 && chart.pickup > 0) || (firstInBar >= 0.45 && b + 1 < bars.length);
    const lastNote = notes[bar[bar.length - 1]];
    const gapAfter = next ? notes[next[0]].beat - (lastNote.beat + lastNote.beats) : 0;
    // Time to lift the bow and start again: a rest of a beat, or a long last note.
    const canRetake = gapAfter >= 0.95 || (lastNote.beats >= 2 && lastNote.beats * beatSeconds >= 0.9);

    let strokes = bar.length;
    // A dotted pickup ("hap-py" before the bar line) is always hooked: both notes on one up-bow.
    if (isPickup && strokes % 2 === 0 && hookWithin(bar)) strokes--;
    else if (strokes % 2 === 1 && next) {
      if (hookWithin(bar)) strokes--;
      else if (isPickup) {
        // An odd pickup simply starts on an up-bow, to arrive at the bar line on a down-bow.
      } else if (canRetake) bows[next[0]].retake = true;
      else if (bar.length >= 2) {
        bows[bar[bar.length - 1]].hooked = true;
        strokes--;
      } else bows[next[0]].retake = true; // a single short note: reset rather than play the bar backwards
    }

    if (isPickup) dir = strokes % 2 === 1 ? 'up' : 'down';
    else dir = 'down';
    for (const i of bar) {
      if (bows[i].hooked) {
        // Same stroke as the note before: the direction does not change.
        bows[i].dir = bows[i - 1].dir;
        continue;
      }
      if (i !== bar[0]) dir = dir === 'down' ? 'up' : 'down';
      bows[i].dir = dir;
    }
  }
  // A retake only means something if the bow really was at the wrong end.
  for (let i = 1; i < bows.length; i++) if (bows[i].retake && !(bows[i - 1].dir === 'down' && bows[i].dir === 'down')) bows[i].retake = false;
  return bows;
}

/**
 * Where to play each note. With `fourthFinger` off this is simply first position with open
 * strings. With it on, a short open D, A or E that sits between notes on the string below is
 * moved to the fourth finger on that string.
 */
export function planFingering(chart: Chart, fourthFinger: boolean): (Placement | null)[] {
  const notes = chart.notes;
  const places = notes.map((n) => placeOf(n.midi));
  if (!fourthFinger) return places;
  for (let i = 0; i < notes.length; i++) {
    const place = places[i];
    if (!place || place.semis !== 0 || place.string === 0) continue;
    // Take the whole run of this open note (it may be repeated).
    let end = i;
    while (end + 1 < notes.length && notes[end + 1].midi === notes[i].midi) end++;
    const before = places[i - 1];
    const after = places[end + 1];
    const length = notes[end].beat + notes[end].beats - notes[i].beat;
    const below = place.string - 1;
    if (before?.string === below && after?.string === below && length <= 2) {
      for (let k = i; k <= end; k++) places[k] = placeOn(below, notes[k].midi);
    }
    i = end;
  }
  return places;
}

/** "down bow", "up bow, same stroke", "lift, then down bow". */
export function describeBow(bow: Bow): string {
  if (bow.hooked) return `${bow.dir} bow again, same stroke`;
  return `${bow.retake ? 'lift, then ' : ''}${bow.dir} bow`;
}
