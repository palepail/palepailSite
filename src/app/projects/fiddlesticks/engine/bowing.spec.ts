import { describe, expect, it } from 'vitest';
import { describeBow, planBowing, planFingering } from './bowing';
import { Chart, parseTune } from './chart';

const chart = (tune: string, beatsPerBar = 4, pickup = 0, bpm = 100): Chart => ({ title: 't', bpm, beatsPerBar, pickup, notes: parseTune(tune) });
/** Bowing as a string: d/u for a stroke, lower-case in brackets when hooked, ' before a retake. */
const bowing = (c: Chart): string =>
  planBowing(c)
    .map((b) => (b.retake ? "'" : '') + (b.hooked ? `(${b.dir[0]})` : b.dir[0]))
    .join(' ');

describe('bowing', () => {
  it('alternates, starting each bar on a down-bow', () => {
    expect(bowing(chart('A4 A4 E5 E5 | F#5 F#5 E5 E5'))).toBe('d u d u d u d u');
  });

  it('lifts the bow after a long note so the next bar starts down', () => {
    // Twinkle: three strokes in the second bar, then a half note leaves time to reset.
    expect(bowing(chart('A4 A4 E5 E5 | F#5 F#5 E5:2 | D5 D5 C#5 C#5'))).toBe("d u d u d u d 'd u d u");
  });

  it('starts a single pickup note on an up-bow', () => {
    // Amazing Grace, 3/4 with a one-beat pickup.
    const c = chart('D4 | G4:2 B4:.5 G4:.5 | B4:2 A4', 3, 2);
    expect(bowing(c).startsWith('u d')).toBe(true);
    expect(planBowing(c)[1].dir).toBe('down');
  });

  it('hooks a dotted pair to keep the bar line on a down-bow', () => {
    // Greensleeves: long, short, then a beat. The short note rides on the long note's stroke.
    const c = chart('A4 | E5:1.5 F#5:.5 E5 | D5:2 B4', 3, 2);
    expect(bowing(c)).toBe('u d (d) u d u');
  });

  it('hooks a dotted pickup so that two notes make one up-bow', () => {
    // Happy Birthday: "hap-py" before the bar line.
    const c = chart('A4:.75 A4:.25 | B4 A4 D5', 3, 2);
    expect(bowing(c)).toBe('u (u) d u d');
  });

  it('plays three even beats in a bar down, up, up', () => {
    const c = chart('D5 G4 G4 | E5 C5 D5 | G5:3', 3);
    expect(bowing(c)).toBe('d u (u) d u (u) d');
  });

  it('bows a bar that opens with a rest like a pickup, leading to the next bar line', () => {
    // When the Saints: three notes, a whole note, then a rest and three notes again.
    const c = chart('D4 F#4 G4 | A4:4 | r D4 F#4 G4 | A4:4', 4, 1);
    expect(bowing(c)).toBe('u d u d u d u d');
  });

  it('never leaves the first note of a bar on an up-bow in the song bank shapes', () => {
    const tunes: [string, number, number][] = [
      ['C#5 B4 A4 B4 | C#5 C#5 C#5:2 | B4 B4 B4:2 | C#5 E5 E5:2', 4, 0],
      ['F#4 F#4 G4 A4 | A4 G4 F#4 E4 | D4 D4 E4 F#4 | F#4:1.5 E4:.5 E4:2 | F#4 F#4 G4 A4', 4, 0],
      ['D5 G4:.5 A4:.5 B4:.5 C5:.5 | D5 G4 G4 | E5 C5:.5 D5:.5 E5:.5 F#5:.5 | G5 G4 G4', 3, 0],
    ];
    for (const [tune, bpb, pickup] of tunes) {
      const c = chart(tune, bpb, pickup);
      const marks = planBowing(c);
      c.notes.forEach((n, i) => {
        if (Math.abs((n.beat + pickup) % bpb) < 1e-6) expect(marks[i].dir, `${tune} note ${i}`).toBe('down');
      });
    }
  });

  it('describes a stroke in words', () => {
    expect(describeBow({ dir: 'down', hooked: false, retake: false })).toBe('down bow');
    expect(describeBow({ dir: 'up', hooked: true, retake: false })).toBe('up bow again, same stroke');
    expect(describeBow({ dir: 'down', hooked: false, retake: true })).toBe('lift, then down bow');
  });
});

describe('fingering', () => {
  it('uses open strings unless asked for the fourth finger', () => {
    const c = chart('G4 A4 G4 F#4');
    expect(planFingering(c, false)[1]).toMatchObject({ string: 2, finger: '0' });
  });

  it('takes an open string between notes on the string below with the fourth finger', () => {
    const c = chart('F#4 G4 A4 G4 F#4');
    const places = planFingering(c, true);
    expect(places[2]).toMatchObject({ string: 1, finger: '4', semis: 7 });
    expect(places[1]).toMatchObject({ string: 1, finger: '3' });
  });

  it('leaves the open string when the tune carries on up that string', () => {
    const c = chart('F#4 G4 A4 B4 C#5');
    expect(planFingering(c, true)[2]).toMatchObject({ string: 2, finger: '0' });
  });

  it('moves a repeated open note as one, and leaves long ones open', () => {
    const repeated = planFingering(chart('G4 A4 A4 G4'), true);
    expect(repeated[1]?.finger).toBe('4');
    expect(repeated[2]?.finger).toBe('4');
    expect(planFingering(chart('G4 A4:4 G4'), true)[1]?.finger).toBe('0');
  });

  it('never asks for a fourth finger below the G string', () => {
    expect(planFingering(chart('A3 G3 A3'), true)[1]).toMatchObject({ string: 0, finger: '0' });
  });
});
