import { describe, expect, it } from 'vitest';
import { chartFromMidi, difficulty, fitToViolin, melodyTracks, noteNumber, parseTune, timeline, toMelody } from './chart';
import { parseMidi, writeMidi } from './midi';
import { PitchSmoother, detectPitch, freqToMidi, midiToFreq, noteName } from './pitch';
import { Session, SessionOptions } from './session';
import { describePlacement, placeOf } from './violin';

/** A bowed-string-like wave: a fundamental with strong overtones, as a violin has. */
function tone(freq: number, sampleRate = 48000, length = 2048, harmonics = [1, 0.8, 0.6, 0.45, 0.3, 0.2]): Float32Array {
  const buf = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    let v = 0;
    harmonics.forEach((amp, h) => (v += amp * Math.sin((2 * Math.PI * freq * (h + 1) * i) / sampleRate + h)));
    buf[i] = v * 0.15;
  }
  return buf;
}

describe('pitch detection', () => {
  it('finds each open string to within a few cents', () => {
    for (const midi of [55, 62, 69, 76]) {
      const reading = detectPitch(tone(midiToFreq(midi)), 48000);
      expect(reading).not.toBeNull();
      expect(Math.abs(freqToMidi(reading!.freq) - midi) * 100).toBeLessThan(5);
      expect(reading!.clarity).toBeGreaterThan(0.9);
    }
  });

  it('is right across the fingerboard and at both common sample rates', () => {
    for (const rate of [44100, 48000]) {
      for (let midi = 55; midi <= 88; midi++) {
        const reading = detectPitch(tone(midiToFreq(midi), rate), rate);
        expect(reading, `${noteName(midi)} at ${rate}`).not.toBeNull();
        expect(Math.abs(freqToMidi(reading!.freq) - midi) * 100, `${noteName(midi)} at ${rate}`).toBeLessThan(8);
      }
    }
  });

  it('does not jump an octave when the overtones are louder than the fundamental', () => {
    const reading = detectPitch(tone(196, 48000, 2048, [0.3, 1, 0.9, 0.5]), 48000);
    expect(Math.abs(freqToMidi(reading!.freq) - 55) * 100).toBeLessThan(8);
  });

  it('measures a note played out of tune', () => {
    const reading = detectPitch(tone(midiToFreq(69.3)), 48000);
    expect(freqToMidi(reading!.freq)).toBeCloseTo(69.3, 1);
  });

  it('hears nothing in silence or noise', () => {
    expect(detectPitch(new Float32Array(2048), 48000)).toBeNull();
    let seed = 7;
    const noise = Float32Array.from({ length: 2048 }, () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.4);
    expect(detectPitch(noise, 48000)).toBeNull();
  });

  it('names notes', () => {
    expect(noteName(69)).toBe('A4');
    expect(noteName(55)).toBe('G3');
    expect(noteName(78)).toBe('F♯5');
  });

  it('drops a single stray reading', () => {
    const s = new PitchSmoother();
    s.push(69);
    s.push(69.02);
    expect(s.push(81)).toBeCloseTo(69.02, 2);
    expect(s.push(null)).not.toBeNull();
    s.push(null);
    expect(s.push(null)).toBeNull();
  });
});

describe('the violin', () => {
  it('places notes on the highest string that reaches them', () => {
    expect(placeOf(55)).toMatchObject({ string: 0, finger: '0' });
    expect(placeOf(62)).toMatchObject({ string: 1, finger: '0' });
    expect(placeOf(73)).toMatchObject({ string: 2, finger: '2' }); // C♯ on A
    expect(placeOf(72)).toMatchObject({ string: 2, finger: 'L2' }); // C natural on A
    expect(placeOf(83)).toMatchObject({ string: 3, finger: '4' }); // B on E
    expect(placeOf(86)).toMatchObject({ string: 3, shifted: true });
    expect(placeOf(54)).toBeNull();
  });

  it('describes a placement in words', () => {
    expect(describePlacement(placeOf(69)!)).toBe('open A');
    expect(describePlacement(placeOf(66)!)).toBe('2nd finger on D (F sharp)');
    expect(describePlacement(placeOf(72)!)).toBe('low 2nd finger on A (C natural)');
  });

  it('spells each finger\'s note with the accidental that places the finger', () => {
    const at = (midi: number) => { const p = placeOf(midi)!; return p.digit + p.letter + p.accidental; };
    // A string: B♭ and B under the first finger, C and C♯ under the second, D and D♯ under the third.
    expect([70, 71, 72, 73, 74, 75].map(at)).toEqual(['1B♭', '1B♮', '2C♮', '2C♯', '3D♮', '3D♯']);
    // E string: here the LOW first finger is the natural (F) and the high one the sharp.
    expect([77, 78, 79, 80].map(at)).toEqual(['1F♮', '1F♯', '2G♮', '2G♯']);
    // G and D strings: low first fingers are flats (A♭, E♭); the low second on D is F natural.
    expect([56, 57, 58, 59].map(at)).toEqual(['1A♭', '1A♮', '2B♭', '2B♮']);
    expect([63, 65, 66, 68].map(at)).toEqual(['1E♭', '2F♮', '2F♯', '3G♯']);
    // The fourth finger and the open strings are naturals.
    expect(at(83)).toBe('4B♮');
    expect(at(69)).toBe('0A♮');
  });
});

describe('charts', () => {
  it('reads the text notation', () => {
    expect(noteNumber('A4')).toBe(69);
    expect(noteNumber('F#5')).toBe(78);
    expect(noteNumber('Bb3')).toBe(58);
    expect(parseTune('A4 A4 | E5:2 r:1 D5:.5')).toEqual([
      { midi: 69, beat: 0, beats: 1 },
      { midi: 69, beat: 1, beats: 1 },
      { midi: 76, beat: 2, beats: 2 },
      { midi: 74, beat: 5, beats: 0.5 },
    ]);
    expect(() => parseTune('H4')).toThrow();
  });

  it('writes a MIDI file and reads the same tune back', () => {
    const notes = parseTune('D4 E4 F#4:2 r A4:.5 A4:.5');
    const file = parseMidi(writeMidi({ title: 'Test Tune', bpm: 96, beatsPerBar: 3, notes }));
    expect(file.bpm).toBeCloseTo(96, 3);
    expect(file.beatsPerBar).toBe(3);
    expect(file.tracks[0].name).toBe('Test Tune');
    expect(file.tracks[0].notes.map((n) => [n.midi, n.beat, n.beats])).toEqual(notes.map((n) => [n.midi, n.beat, n.beats]));
  });

  it('rejects files that are not MIDI', () => {
    expect(() => parseMidi(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]))).toThrow('Not a MIDI file');
  });

  it('reduces chords and overlaps to one line', () => {
    const line = toMelody([
      { midi: 60, beat: 4, beats: 2 },
      { midi: 67, beat: 4, beats: 2 }, // chord: the top note is kept
      { midi: 69, beat: 5, beats: 1 }, // cuts the note before it short
      { midi: 70, beat: 6, beats: 0.03 }, // too short to bow
    ]);
    expect(line).toEqual([
      { midi: 67, beat: 0, beats: 1 },
      { midi: 69, beat: 1, beats: 1 },
    ]);
  });

  it('moves a tune by octaves onto the violin', () => {
    const low = fitToViolin(parseTune('C3 E3 G3 C4'));
    expect(low.map((n) => n.midi)).toEqual([60, 64, 67, 72]);
    const high = fitToViolin(parseTune('C7 E7 G7'));
    expect(Math.max(...high.map((n) => n.midi))).toBeLessThanOrEqual(88);
    for (const n of fitToViolin(parseTune('C2 C5 C8'))) expect(n.midi).toBeGreaterThanOrEqual(55);
  });

  it('picks the melody out of a file with an accompaniment', () => {
    // Track 0: a bass line. Track 1: the tune. Track 2: drums.
    const bass = parseTune('C2:2 G2:2 C2:2 G2:2 C2:2 G2:2 C2:2 G2:2');
    const tune = parseTune('E5 D5 C5 D5 E5 E5 E5:2 D5 D5 D5:2 E5 G5 G5:2');
    const bytes = twoTrackMidi([bass.map((n) => ({ ...n, channel: 1 })), tune.map((n) => ({ ...n, channel: 0 })), tune.map((n) => ({ ...n, midi: 38, channel: 9 }))]);
    const file = parseMidi(bytes);
    expect(melodyTracks(file)[0].index).toBe(1);
    expect(melodyTracks(file).some((t) => t.index === 2)).toBe(false);
    const chart = chartFromMidi(bytes, { title: 'Lamb' });
    expect(chart.notes.map((n) => n.midi).slice(0, 4)).toEqual([76, 74, 72, 74]);
    expect(chart.title).toBe('Lamb');
    expect(chart.pickup).toBe(0);
  });

  it('remembers where in the bar a tune with a pickup starts', () => {
    const notes = parseTune('D4 G4:2 B4 G4').map((n) => ({ ...n, beat: n.beat + 2 }));
    const chart = chartFromMidi(writeMidi({ title: 'Pickup', bpm: 90, beatsPerBar: 3, notes }));
    expect(chart.pickup).toBe(2);
    expect(chart.notes[0].beat).toBe(0);
    expect(chart.bpm).toBe(90);
  });

  it('places notes in seconds at the chosen speed', () => {
    const chart = { title: 't', bpm: 120, beatsPerBar: 4, pickup: 0, notes: parseTune('A4 B4:2') };
    expect(timeline(chart).map((n) => n.t)).toEqual([0, 0.5]);
    expect(timeline(chart, 0.5).map((n) => n.t)).toEqual([0, 1]);
    expect(timeline(chart)[1].d).toBeCloseTo(0.94, 2);
  });

  it('rates a slow open-string exercise easier than a fast wide tune', () => {
    const easy = { title: 'e', bpm: 60, beatsPerBar: 4, pickup: 0, notes: parseTune('A4:4 E5:4 A4:4') };
    const hard = { title: 'h', bpm: 140, beatsPerBar: 4, pickup: 0, notes: parseTune('G3 D5 A4 E5 B3 F#5 C5 G5 D4 A5', 0.5) };
    expect(difficulty(easy)).toBe(1);
    expect(difficulty(hard)).toBeGreaterThanOrEqual(4);
  });
});

/** A format-1 file with one track per part, for testing melody selection. */
function twoTrackMidi(parts: { midi: number; beat: number; beats: number; channel: number }[][]): Uint8Array {
  const u32 = (v: number) => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
  const vlq = (value: number) => {
    const bytes = [value & 0x7f];
    while ((value >>= 7) > 0) bytes.unshift((value & 0x7f) | 0x80);
    return bytes;
  };
  const text = (s: string) => [...s].map((c) => c.charCodeAt(0));
  const out = [...text('MThd'), ...u32(6), 0, 1, 0, parts.length, 0, 96];
  for (const part of parts) {
    const events = part.flatMap((n) => [
      { tick: Math.round(n.beat * 96), bytes: [0x90 | n.channel, n.midi, 90] },
      { tick: Math.round((n.beat + n.beats) * 96) - 1, bytes: [0x80 | n.channel, n.midi, 0] },
    ]);
    events.sort((a, b) => a.tick - b.tick);
    const track: number[] = [];
    let last = 0;
    for (const e of events) {
      track.push(...vlq(e.tick - last), ...e.bytes);
      last = e.tick;
    }
    track.push(0, 0xff, 0x2f, 0);
    out.push(...text('MTrk'), ...u32(track.length), ...track);
  }
  return new Uint8Array(out);
}

describe('a play-through', () => {
  const notes = [
    { midi: 69, t: 0, d: 1 },
    { midi: 71, t: 1, d: 1 },
    { midi: 73, t: 2, d: 1 },
  ];
  const opts: SessionOptions = { tolerance: 40, latency: 0, wait: false, leadIn: 1 };
  /** Play with `pitchAt(time)` deciding what is heard, at 60 frames a second. */
  const run = (session: Session, pitchAt: (t: number) => number | null, seconds = 6): Session => {
    for (let i = 0; i < seconds * 60 && !session.done; i++) session.step(1 / 60, pitchAt(session.time));
    return session;
  };
  const right = (t: number): number | null => (t < 0 ? null : t < 1 ? 69 : t < 2 ? 71 : t < 3 ? 73 : null);

  it('counts in before the first note', () => {
    const s = new Session(notes, opts);
    expect(s.time).toBe(-1);
    expect(s.target).toBe(0);
  });

  it('scores every note perfect when each is played in tune', () => {
    const s = run(new Session(notes, opts), right);
    expect(s.results.map((r) => r.rating)).toEqual(['perfect', 'perfect', 'perfect']);
    expect(s.summary()).toMatchObject({ accuracy: 1, maxCombo: 3, stars: 5 });
    expect(s.done).toBe(true);
  });

  it('misses notes played silently or on the wrong pitch', () => {
    expect(run(new Session(notes, opts), () => null).results.map((r) => r.rating)).toEqual(['miss', 'miss', 'miss']);
    expect(run(new Session(notes, opts), () => 60).summary().counts.miss).toBe(3);
  });

  it('accepts a pitch inside the tolerance and refuses one outside it', () => {
    expect(run(new Session(notes, opts), (t) => (right(t) === null ? null : right(t)! + 0.3)).summary().accuracy).toBe(1);
    expect(run(new Session(notes, opts), (t) => (right(t) === null ? null : right(t)! + 0.5)).summary().counts.miss).toBe(3);
  });

  it('reports which way the player is out of tune', () => {
    const sharp = run(new Session(notes, opts), (t) => (right(t) === null ? null : right(t)! + 0.2)).summary();
    expect(sharp.meanCents).toBeCloseTo(20, 0);
    expect(sharp.meanAbsCents).toBeCloseTo(20, 0);
  });

  it('gives part credit for a note held only part of its length', () => {
    const s = run(new Session(notes, opts), (t) => (t >= 0 && t < 0.45 ? 69 : right(t) && t >= 1 ? right(t) : null));
    expect(s.results[0].rating).toBe('good');
  });

  it('allows for the delay between playing and hearing', () => {
    const late = (t: number) => right(t - 0.15);
    const strict = run(new Session(notes, { ...opts, latency: 0 }), late).summary();
    const allowed = run(new Session(notes, { ...opts, latency: 0.15 }), late).summary();
    expect(allowed.accuracy).toBe(1);
    expect(strict.accuracy).toBeLessThanOrEqual(1);
    expect(allowed.score).toBeGreaterThanOrEqual(strict.score);
  });

  it('breaks the combo on a miss and pays more for a streak', () => {
    const s = run(new Session(notes, opts), (t) => (t >= 1 && t < 2 ? null : right(t)));
    expect(s.results.map((r) => r.rating)).toEqual(['perfect', 'miss', 'perfect']);
    expect(s.summary().maxCombo).toBe(1);
    const clean = run(new Session(notes, opts), right);
    expect(clean.score).toBeGreaterThan(300);
  });

  it('in practice mode, stops at each note until it is played', () => {
    const s = new Session(notes, { ...opts, wait: true });
    for (let i = 0; i < 300; i++) s.step(1 / 60, null);
    expect(s.time).toBe(0);
    expect(s.waiting).toBe(true);
    expect(s.target).toBe(0);
    // The wrong note does not move it on; the right one does.
    for (let i = 0; i < 60; i++) s.step(1 / 60, 71);
    expect(s.time).toBe(0);
    for (let i = 0; i < 30; i++) s.step(1 / 60, 69);
    expect(s.time).toBeGreaterThan(0.2);
    expect(s.waiting).toBe(false);
    for (let i = 0; i < 60; i++) s.step(1 / 60, 69);
    expect(s.target).toBe(1);
    expect(s.results[0].rating).toBe('ok'); // it took more than three seconds to find
    expect(s.time).toBeCloseTo(1, 5);
  });

  it('tells the screen which notes were just judged, once', () => {
    const s = new Session(notes, opts);
    for (let i = 0; i < 60 * 2.5; i++) s.step(1 / 60, right(s.time));
    expect(s.drain().map((e) => e.index)).toEqual([0]);
    expect(s.drain()).toEqual([]);
  });
});
