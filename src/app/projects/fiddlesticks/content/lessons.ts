/**
 * The lessons ("Basics") and exercises ("Drills"). Each is a short chart written in the text
 * notation, with a few words on what to listen and watch for.
 */
import { Chart, parseTune } from '../engine/chart';

export interface Lesson {
  id: string;
  group: 'basics' | 'drills';
  title: string;
  /** One line under the title. */
  blurb: string;
  /** Short pointers shown before playing. */
  tips: string[];
  chart: Chart;
}

/** A run of notes up and back down again, the top note played once. */
const upDown = (names: string): string => {
  const up = names.split(' ');
  return [...up, ...up.slice(0, -1).reverse()].join(' ');
};

/** The same rhythm on each note in turn ("A4 B4", "1 .5 .5" → A:1 A:.5 A:.5 B:1 B:.5 B:.5). */
const rhythmOn = (names: string, rhythm: string): string =>
  names
    .split(' ')
    .map((n) => rhythm.split(' ').map((len) => `${n}:${len}`).join(' '))
    .join(' ');

const repeat = (text: string, times: number): string => Array(times).fill(text).join(' ');

function lesson(group: Lesson['group'], id: string, title: string, blurb: string, tips: string[], bpm: number, tune: string, unit = 1, beatsPerBar = 4): Lesson {
  return { id, group, title, blurb, tips, chart: { title, bpm, beatsPerBar, pickup: 0, notes: parseTune(tune, unit) } };
}

const D_MAJOR = 'D4 E4 F#4 G4 A4 B4 C#5 D5';
const A_MAJOR = 'A4 B4 C#5 D5 E5 F#5 G#5 A5';
const G_MAJOR_2 = 'G3 A3 B3 C4 D4 E4 F#4 G4 A4 B4 C5 D5 E5 F#5 G5';

export const LESSONS: Lesson[] = [
  // ── Basics ────────────────────────────────────────────────────────────────────────────────
  lesson('basics', 'open-strings', 'Open strings', 'Long bows on G, D, A and E', [
    'No fingers down: just the bow. From the thickest string to the thinnest they are G, D, A and E.',
    'Use the whole bow for each note and keep it parallel to the bridge.',
    'If a string never lights up green, tune it first (see the Tuner).',
  ], 60, 'G3:4 D4:4 A4:4 E5:4 E5:4 A4:4 D4:4 G3:4'),

  lesson('basics', 'open-rhythm', 'Keeping the beat', 'Quarter and half notes on A and E', [
    'One bow stroke per note: down, up, down, up.',
    'Listen to the click and change bow exactly on it.',
  ], 72, 'A4 A4 A4 A4 E5 E5 E5 E5 A4:2 A4:2 E5:2 E5:2 A4 A4 E5 E5 A4:4'),

  lesson('basics', 'crossings', 'Crossing strings', 'Moving the bow from one string to the next', [
    'The bow changes string by tilting from the elbow, not by pressing harder.',
    'Keep the sound going right through the crossing.',
  ], 72, 'D4 A4 D4 A4 A4 E5 A4 E5 G3 D4 G3 D4 G3 D4 A4 E5 E5 A4 D4 G3:2'),

  lesson('basics', 'first-finger', 'First finger', 'One finger down on each string', [
    'The first finger goes a whole step above the open string. Many beginners mark the spot with a tape.',
    'Keep the finger curved and land on its tip.',
    'Watch the needle: flat means slide the finger towards the bridge, sharp means back towards the scroll.',
  ], 66, 'A4:2 B4:2 A4:2 B4:2 D4:2 E4:2 D4:2 E4:2 E5:2 F#5:2 E5:2 F#5:2 G3:2 A3:2 G3:2 A3:2'),

  lesson('basics', 'second-finger', 'Second finger', 'High second finger, close to the third', [
    'The second finger sits a whole step above the first.',
    'Leave the first finger down while you play the second.',
  ], 66, 'A4 B4 C#5:2 C#5 B4 A4:2 D4 E4 F#4:2 F#4 E4 D4:2 A4 C#5 A4 C#5 A4:4'),

  lesson('basics', 'third-finger', 'Third finger', 'Four notes on one string', [
    'The third finger touches the second: only a half step between them.',
    'The third finger on one string is an octave above the open string below it. Listen for that ring.',
  ], 66, 'A4 B4 C#5 D5 D5 C#5 B4 A4 D4 E4 F#4 G4 G4 F#4 E4 D4 A4 D5 A4 D5 D4 G4 D4:2'),

  lesson('basics', 'four-strings', 'The same pattern on every string', 'Open, one, two, three on G, D, A and E', [
    'The fingers keep the same spacing on all four strings: whole step, whole step, half step.',
    'Move the elbow under the violin to reach the low strings.',
  ], 72, [upDown('G3 A3 B3 C4'), upDown('D4 E4 F#4 G4'), upDown('A4 B4 C#5 D5'), upDown('E5 F#5 G#5 A5')].join(' ')),

  lesson('basics', 'low-two', 'Low second finger', 'The second finger moves back beside the first', [
    'Low two is a half step above the first finger: the two fingers touch.',
    'This drill switches between low and high second finger. They are only a finger-width apart, so listen closely.',
  ], 66, 'A4 B4 C5:2 C5 B4 A4:2 A4 B4 C#5 B4 C5 B4 A4:2 E5 F#5 G5:2 G5 F#5 E5:2 D4 E4 F4 E4 F#4 E4 D4:2'),

  lesson('basics', 'fourth-finger', 'Fourth finger', 'The little finger, and the B at the top of first position', [
    'The fourth finger plays the same note as the next open string. Try both and match them.',
    'The game hears pitch, not which finger you used, so it is on you to use the fourth here.',
    'Keep the little finger curved; let the hand open rather than the wrist collapse.',
  ], 60, 'D4 E4 F#4 G4 A4:2 A4:2 A4 B4 C#5 D5 E5:2 E5:2 E5 F#5 G#5 A5 B5:2 A5:2 E5:4'),

  lesson('basics', 'first-scale', 'Your first scale', 'D major, one octave, slowly', [
    'Every note of a tune in D major is in this scale.',
    'Sing the note in your head before you play it.',
  ], 60, upDown(D_MAJOR).replace(/D5/, 'D5:2') + ':2'),

  // ── Drills ────────────────────────────────────────────────────────────────────────────────
  lesson('drills', 'scale-d', 'D major scale', 'One octave, quarter notes', ['Even bows, even notes.'], 88, repeat(upDown(D_MAJOR), 2)),
  lesson('drills', 'scale-a', 'A major scale', 'One octave on the A and E strings', ['High second finger on A, and a high third (G♯) on E.'], 88, repeat(upDown(A_MAJOR), 2)),
  lesson('drills', 'scale-g2', 'G major scale, two octaves', 'All four strings', ['The second finger is high on G and D but low on A and E.'], 84, upDown(G_MAJOR_2)),
  lesson('drills', 'scale-c', 'C major scale', 'Low second fingers', ['Starts on the third finger of the G string. F and C are both low second fingers.'], 80, repeat(upDown('C4 D4 E4 F4 G4 A4 B4 C5'), 2)),
  lesson('drills', 'scale-am', 'A minor scale', 'Natural minor, one octave', ['Low second finger on A (C natural), low first on E (F natural).'], 80, repeat(upDown('A4 B4 C5 D5 E5 F5 G5 A5'), 2)),

  lesson('drills', 'long-tones', 'Long tones', 'Four slow beats on each note of D major', [
    'This one is about tuning. Hold the needle in the middle for the whole note.',
    'Slow, heavy bows near the bridge give the steadiest pitch.',
  ], 56, upDown(D_MAJOR).split(' ').map((n) => n + ':4').join(' ')),

  lesson('drills', 'arpeggio-d', 'D major arpeggio', 'Root, third, fifth, octave', ['Hop over the notes in between without sliding into them.'], 80, repeat('D4 F#4 A4 D5 A4 F#4 D4:2', 3)),
  lesson('drills', 'arpeggio-a', 'A major arpeggio', 'On the A and E strings', ['The top A is the third finger on E.'], 80, repeat('A4 C#5 E5 A5 E5 C#5 A4:2', 3)),
  lesson('drills', 'arpeggio-g2', 'G major arpeggio, two octaves', 'Across all four strings', ['Plan the string crossings: G to D, D to A, A to E.'], 76, repeat('G3 B3 D4 G4 B4 D5 G5 D5 B4 G4 D4 B3 G3:4', 2)),

  lesson('drills', 'thirds-d', 'Thirds in D major', 'Skip a note, step back, skip again', ['Keep fingers down where you can: the note you just left is often needed again.'], 76,
    'D4 F#4 E4 G4 F#4 A4 G4 B4 A4 C#5 B4 D5 C#5 E5 D5:2 D5 B4 C#5 A4 B4 G4 A4 F#4 G4 E4 F#4 D4 E4 C#4 D4:2'),

  lesson('drills', 'rhythm-short', 'Four short, two long', 'A bowing rhythm on each note of the A scale', [
    'Four quick bows in the middle of the bow, then two longer ones.',
    'The game hears pitch, not each bow stroke: keep the rhythm honest with the click.',
  ], 60, rhythmOn(upDown('A4 B4 C#5 D5 E5'), '.25 .25 .25 .25 .5 .5')),

  lesson('drills', 'rhythm-long', 'Long, short-short', 'A second bowing rhythm', ['Save bow on the long note so the two short ones do not run out of room.'], 72, rhythmOn(upDown('D4 E4 F#4 G4 A4'), '1 .5 .5')),

  lesson('drills', 'crossing-speed', 'Quick string crossings', 'Rocking between neighbouring strings', ['Small movements: the bow only needs to tilt a little.'], 84,
    repeat('D4 A4 D4 A4', 2) + ' ' + repeat('A4 E5 A4 E5', 2) + ' ' + repeat('G3 D4 G3 D4', 2) + ' ' + 'G3 D4 A4 E5 A4 D4 G3:2', 0.5),

  lesson('drills', 'finger-speed', 'Quick fingers', 'Lifting and dropping fingers one, two and three', ['Drop fingers like little hammers and lift them only just clear of the string.'], 72,
    repeat('A4 B4 C#5 D5 C#5 B4', 4) + ' A4:2 ' + repeat('D4 E4 F#4 G4 F#4 E4', 4) + ' D4:2', 0.5),

  lesson('drills', 'high-low-two', 'High two, low two', 'Sliding the second finger a half step', ['Only the second finger moves. The first stays planted as an anchor.'], 66,
    repeat('B4 C#5 B4 C5', 3) + ' B4:4 ' + repeat('E4 F#4 E4 F4', 3) + ' E4:4'),
];

export const lessonById = (id: string): Lesson | undefined => LESSONS.find((l) => l.id === id);
