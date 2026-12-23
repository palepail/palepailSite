/**
 * Writes the Fiddlesticks song bank: one .mid file per tune and bank.json listing them, into
 * src/assets/fiddlesticks/midi. The game builds its maps from those MIDI files, so adding a song
 * is a matter of dropping a .mid in that folder and adding a line to bank.json; this script is
 * only how the starting set was made.
 *
 *   npx esbuild tools/fiddlesticks/make-bank.ts --bundle --platform=node --format=esm --outfile="$TEMP/fiddle-bank.mjs" && node "$TEMP/fiddle-bank.mjs"
 *
 * Every tune here is in the public domain: traditional, or by a composer dead for well over a
 * century. They are written out below in the game's text notation ("A4:2" is an A for two
 * beats, "|" a bar line); the bar lines are checked against the time signature.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { parseTune } from '../../src/app/projects/fiddlesticks/engine/chart';
import { writeMidi } from '../../src/app/projects/fiddlesticks/engine/midi';

interface Song {
  id: string;
  title: string;
  by: string;
  bpm: number;
  beatsPerBar: number;
  tune: string;
}

const SONGS: Song[] = [
  {
    id: 'hot-cross-buns', title: 'Hot Cross Buns', by: 'Traditional', bpm: 92, beatsPerBar: 4,
    tune: 'F#4:2 E4:2 | D4:4 | F#4:2 E4:2 | D4:4 | D4:.5 D4:.5 D4:.5 D4:.5 E4:.5 E4:.5 E4:.5 E4:.5 | F#4:2 E4:2 | D4:4',
  },
  {
    id: 'mary-had-a-little-lamb', title: 'Mary Had a Little Lamb', by: 'Traditional', bpm: 100, beatsPerBar: 4,
    tune: 'C#5 B4 A4 B4 | C#5 C#5 C#5:2 | B4 B4 B4:2 | C#5 E5 E5:2 | C#5 B4 A4 B4 | C#5 C#5 C#5 C#5 | B4 B4 C#5 B4 | A4:4',
  },
  {
    id: 'twinkle', title: 'Twinkle, Twinkle, Little Star', by: 'Traditional', bpm: 96, beatsPerBar: 4,
    tune: 'A4 A4 E5 E5 | F#5 F#5 E5:2 | D5 D5 C#5 C#5 | B4 B4 A4:2 | E5 E5 D5 D5 | C#5 C#5 B4:2 | E5 E5 D5 D5 | C#5 C#5 B4:2 | A4 A4 E5 E5 | F#5 F#5 E5:2 | D5 D5 C#5 C#5 | B4 B4 A4:2',
  },
  {
    id: 'boil-em-cabbage-down', title: "Boil 'Em Cabbage Down", by: 'Traditional fiddle tune', bpm: 108, beatsPerBar: 4,
    tune: 'C#5 C#5 C#5 C#5 | D5 D5 D5:2 | C#5 C#5 C#5 C#5 | B4 B4 B4:2 | C#5 C#5 C#5 C#5 | D5 D5 D5:2 | C#5 C#5 B4 B4 | A4:4',
  },
  {
    id: 'lightly-row', title: 'Lightly Row', by: 'Traditional', bpm: 104, beatsPerBar: 4,
    tune: 'E5 C#5 C#5:2 | D5 B4 B4:2 | A4 B4 C#5 D5 | E5 E5 E5:2 | E5 C#5 C#5 C#5 | D5 B4 B4 B4 | A4 C#5 E5 E5 | C#5 C#5 C#5:2 | B4 B4 B4 B4 | B4 C#5 D5:2 | C#5 C#5 C#5 C#5 | C#5 D5 E5:2 | E5 C#5 C#5 C#5 | D5 B4 B4 B4 | A4 C#5 E5 E5 | A4:4',
  },
  {
    id: 'go-tell-aunt-rhody', title: 'Go Tell Aunt Rhody', by: 'Traditional', bpm: 96, beatsPerBar: 4,
    tune: 'C#5 C#5:.5 B4:.5 A4 A4 | B4 B4 D5:.5 C#5:.5 B4 | E5 E5:.5 D5:.5 C#5 C#5 | B4:.5 A4:.5 B4:.5 C#5:.5 A4:2 | C#5 C#5:.5 B4:.5 A4 A4 | B4 B4 D5:.5 C#5:.5 B4 | E5 E5:.5 D5:.5 C#5 C#5 | B4:.5 A4:.5 B4:.5 C#5:.5 A4:2',
  },
  {
    id: 'frere-jacques', title: 'Frère Jacques', by: 'Traditional', bpm: 104, beatsPerBar: 4,
    tune: 'D4 E4 F#4 D4 | D4 E4 F#4 D4 | F#4 G4 A4:2 | F#4 G4 A4:2 | A4:.5 B4:.5 A4:.5 G4:.5 F#4 D4 | A4:.5 B4:.5 A4:.5 G4:.5 F#4 D4 | D4 A3 D4:2 | D4 A3 D4:2',
  },
  {
    id: 'yankee-doodle', title: 'Yankee Doodle', by: 'Traditional', bpm: 132, beatsPerBar: 4,
    tune: 'G4 G4 A4 B4 | G4 B4 A4 D4 | G4 G4 A4 B4 | G4:2 F#4:2 | G4 G4 A4 B4 | C5 B4 A4 G4 | F#4 D4 E4 F#4 | G4:2 G4:2',
  },
  {
    id: 'ode-to-joy', title: 'Ode to Joy', by: 'Ludwig van Beethoven', bpm: 108, beatsPerBar: 4,
    tune: 'F#4 F#4 G4 A4 | A4 G4 F#4 E4 | D4 D4 E4 F#4 | F#4:1.5 E4:.5 E4:2 | F#4 F#4 G4 A4 | A4 G4 F#4 E4 | D4 D4 E4 F#4 | E4:1.5 D4:.5 D4:2 | E4 E4 F#4 D4 | E4 F#4:.5 G4:.5 F#4 D4 | E4 F#4:.5 G4:.5 F#4 E4 | D4 E4 A3:2 | F#4 F#4 G4 A4 | A4 G4 F#4 E4 | D4 D4 E4 F#4 | E4:1.5 D4:.5 D4:2',
  },
  {
    id: 'jingle-bells', title: 'Jingle Bells', by: 'James Lord Pierpont', bpm: 120, beatsPerBar: 4,
    tune: 'C#5 C#5 C#5:2 | C#5 C#5 C#5:2 | C#5 E5 A4:1.5 B4:.5 | C#5:4 | D5 D5 D5:1.5 D5:.5 | D5 C#5 C#5 C#5:.5 C#5:.5 | C#5 B4 B4 C#5 | B4:2 E5:2 | C#5 C#5 C#5:2 | C#5 C#5 C#5:2 | C#5 E5 A4:1.5 B4:.5 | C#5:4 | D5 D5 D5:1.5 D5:.5 | D5 C#5 C#5 C#5:.5 C#5:.5 | E5 E5 D5 B4 | A4:4',
  },
  {
    id: 'when-the-saints', title: 'When the Saints Go Marching In', by: 'Traditional', bpm: 120, beatsPerBar: 4,
    tune: 'D4 F#4 G4 | A4:4 | r D4 F#4 G4 | A4:4 | r D4 F#4 G4 | A4:2 F#4:2 | D4:2 F#4:2 | E4:4 | r F#4 F#4 E4 | D4:3 D4 | F#4:2 A4:2 | A4:2 G4:2 | r:2 F#4 G4 | A4:2 F#4:2 | D4:2 E4:2 | D4:4',
  },
  {
    id: 'oh-susanna', title: 'Oh! Susanna', by: 'Stephen Foster', bpm: 116, beatsPerBar: 4,
    tune: 'A4:.5 B4:.5 | C#5 E5 E5:1.5 F#5:.5 | E5 C#5 A4:1.5 B4:.5 | C#5 C#5 B4 A4 | B4:3 A4:.5 B4:.5 | C#5 E5 E5:1.5 F#5:.5 | E5 C#5 A4:1.5 B4:.5 | C#5 C#5 B4 B4 | A4:4 | D5:2 D5:2 | F#5 F#5:2 F#5 | E5 E5 C#5 A4 | B4:3 A4:.5 B4:.5 | C#5 E5 E5:1.5 F#5:.5 | E5 C#5 A4:1.5 B4:.5 | C#5 C#5 B4 B4 | A4:3',
  },
  {
    id: 'auld-lang-syne', title: 'Auld Lang Syne', by: 'Traditional Scottish', bpm: 100, beatsPerBar: 4,
    tune: 'D4 | G4:1.5 G4:.5 G4 B4 | A4:1.5 G4:.5 A4 B4 | G4:1.5 G4:.5 B4 D5 | E5:3 E5 | D5:1.5 B4:.5 B4 G4 | A4:1.5 G4:.5 A4 B4 | G4:1.5 E4:.5 E4 D4 | G4:3 E5 | D5:1.5 B4:.5 B4 G4 | A4:1.5 G4:.5 A4 E5 | D5:1.5 B4:.5 B4 D5 | E5:3 G5 | D5:1.5 B4:.5 B4 G4 | A4:1.5 G4:.5 A4 B4 | G4:1.5 E4:.5 E4 D4 | G4:3',
  },
  {
    id: 'amazing-grace', title: 'Amazing Grace', by: 'Traditional', bpm: 84, beatsPerBar: 3,
    tune: 'D4 | G4:2 B4:.5 G4:.5 | B4:2 A4 | G4:2 E4 | D4:2 D4 | G4:2 B4:.5 G4:.5 | B4:2 A4 | D5:3 | D5:2 B4 | D5:2 B4:.5 G4:.5 | B4:2 A4 | G4:2 E4 | D4:2 D4 | G4:2 B4:.5 G4:.5 | B4:2 A4 | G4:3 | G4:2',
  },
  {
    id: 'happy-birthday', title: 'Happy Birthday to You', by: 'Patty and Mildred Hill', bpm: 100, beatsPerBar: 3,
    tune: 'A4:.75 A4:.25 | B4 A4 D5 | C#5:2 A4:.75 A4:.25 | B4 A4 E5 | D5:2 A4:.75 A4:.25 | A5 F#5 D5 | C#5 B4 G5:.75 G5:.25 | F#5 D5 E5 | D5:2',
  },
  {
    id: 'silent-night', title: 'Silent Night', by: 'Franz Xaver Gruber', bpm: 92, beatsPerBar: 3,
    tune: 'A4:1.5 B4:.5 A4 | F#4:3 | A4:1.5 B4:.5 A4 | F#4:3 | E5:2 E5 | C#5:3 | D5:2 D5 | A4:3 | B4:2 B4 | D5:1.5 C#5:.5 B4 | A4:1.5 B4:.5 A4 | F#4:3 | B4:2 B4 | D5:1.5 C#5:.5 B4 | A4:1.5 B4:.5 A4 | F#4:3 | E5:2 E5 | G5:1.5 E5:.5 C#5 | D5:3 | F#5:3 | D5:1.5 A4:.5 F#4 | A4:1.5 G4:.5 E4 | D4:3',
  },
  {
    id: 'joy-to-the-world', title: 'Joy to the World', by: 'Traditional, arr. Lowell Mason', bpm: 112, beatsPerBar: 4,
    tune: 'D5:2 C#5:1.5 B4:.5 | A4:3 G4 | F#4:2 E4:2 | D4:3 A4 | B4:3 B4 | C#5:3 C#5 | D5:3 D5 | D5 C#5 B4 A4 | A4:1.5 G4:.5 F#4 D5 | D5 C#5 B4 A4 | A4:1.5 G4:.5 F#4 F#4 | F#4 F#4 F#4 F#4:.5 G4:.5 | A4:3 G4:.5 F#4:.5 | E4 E4 E4 E4:.5 F#4:.5 | G4:3 F#4:.5 E4:.5 | D4 D5:2 B4 | A4:1.5 G4:.5 F#4 G4 | F#4:2 E4:2 | D4:4',
  },
  {
    id: 'can-can', title: 'Can-Can', by: 'Jacques Offenbach', bpm: 152, beatsPerBar: 4,
    tune: 'D4:2 E4 G4 | F#4 E4 A4:2 | A4:2 A4 B4 | F#4 G4 E4:2 | E4:2 E4 G4 | F#4 E4 D4 D5 | C#5 B4 A4 G4 | F#4 E4 D4:2 | D4:2 E4 G4 | F#4 E4 A4:2 | A4:2 A4 B4 | F#4 G4 E4:2 | E4:2 E4 G4 | F#4 E4 D4 D5 | C#5 B4 A4 G4 | F#4 E4 D4:2',
  },
  {
    id: 'canon-in-d', title: 'Canon in D (theme)', by: 'Johann Pachelbel', bpm: 96, beatsPerBar: 4,
    tune: 'F#5:2 E5:2 | D5:2 C#5:2 | B4:2 A4:2 | B4:2 C#5:2 | D5:2 C#5:2 | B4:2 A4:2 | G4:2 F#4:2 | G4:2 E4:2 | D4 F#4 A4 G4 | F#4 D4 F#4 E4 | D4 B3 D4 A4 | G4 B4 A4 G4 | F#4 D4 E4 C#5 | D5 F#5 A5 A4 | B4 G4 A4 F#4 | D4 D5 D5:1.5 C#5:.5 | D5:4',
  },
  {
    id: 'minuet-in-g', title: 'Minuet in G', by: 'Christian Petzold', bpm: 112, beatsPerBar: 3,
    tune: 'D5 G4:.5 A4:.5 B4:.5 C5:.5 | D5 G4 G4 | E5 C5:.5 D5:.5 E5:.5 F#5:.5 | G5 G4 G4 | C5 D5:.5 C5:.5 B4:.5 A4:.5 | B4 C5:.5 B4:.5 A4:.5 G4:.5 | F#4 G4:.5 A4:.5 B4:.5 G4:.5 | A4:3 | D5 G4:.5 A4:.5 B4:.5 C5:.5 | D5 G4 G4 | E5 C5:.5 D5:.5 E5:.5 F#5:.5 | G5 G4 G4 | C5 D5:.5 C5:.5 B4:.5 A4:.5 | B4 C5:.5 B4:.5 A4:.5 G4:.5 | A4 B4:.5 A4:.5 G4:.5 F#4:.5 | G4:3',
  },
  {
    id: 'greensleeves', title: 'Greensleeves', by: 'Traditional English', bpm: 108, beatsPerBar: 3,
    tune: 'A4 | C5:2 D5 | E5:1.5 F#5:.5 E5 | D5:2 B4 | G4:1.5 A4:.5 B4 | C5:2 A4 | A4:1.5 G#4:.5 A4 | B4:2 G#4 | E4:2 A4 | C5:2 D5 | E5:1.5 F#5:.5 E5 | D5:2 B4 | G4:1.5 A4:.5 B4 | C5:1.5 B4:.5 A4 | G#4:1.5 F#4:.5 G#4 | A4:3 | A4:3 | G5:3 | G5:1.5 F#5:.5 E5 | D5:2 B4 | G4:1.5 A4:.5 B4 | C5:2 A4 | A4:1.5 G#4:.5 A4 | B4:2 G#4 | E4:3 | G5:3 | G5:1.5 F#5:.5 E5 | D5:2 B4 | G4:1.5 A4:.5 B4 | C5:1.5 B4:.5 A4 | G#4:1.5 F#4:.5 G#4 | A4:3 | A4:2',
  },
  {
    id: 'au-clair-de-la-lune', title: 'Au Clair de la Lune', by: 'Traditional French', bpm: 100, beatsPerBar: 4,
    tune: 'D4 D4 D4 E4 | F#4:2 E4:2 | D4 F#4 E4 E4 | D4:4 | D4 D4 D4 E4 | F#4:2 E4:2 | D4 F#4 E4 E4 | D4:4 | E4 E4 E4 E4 | B3:2 B3:2 | E4 D4 C#4 B3 | A3:4 | D4 D4 D4 E4 | F#4:2 E4:2 | D4 F#4 E4 E4 | D4:4',
  },
  {
    id: 'old-macdonald', title: 'Old MacDonald Had a Farm', by: 'Traditional', bpm: 112, beatsPerBar: 4,
    tune: 'G4 G4 G4 D4 | E4 E4 D4:2 | B4 B4 A4 A4 | G4:3 D4 | G4 G4 G4 D4 | E4 E4 D4:2 | B4 B4 A4 A4 | G4:4',
  },
  {
    id: 'skip-to-my-lou', title: 'Skip to My Lou', by: 'Traditional', bpm: 116, beatsPerBar: 4,
    tune: 'F#4 F#4 D4 D4 | F#4 F#4 A4:2 | E4 E4 C#4 C#4 | E4 E4 G4:2 | F#4 F#4 D4 D4 | F#4 F#4 A4:2 | E4 G4 F#4 E4 | D4:2 D4:2',
  },
  {
    id: 'london-bridge', title: 'London Bridge Is Falling Down', by: 'Traditional English', bpm: 112, beatsPerBar: 4,
    tune: 'A4:1.5 B4:.5 A4 G4 | F#4 G4 A4:2 | E4 F#4 G4:2 | F#4 G4 A4:2 | A4:1.5 B4:.5 A4 G4 | F#4 G4 A4:2 | E4:2 A4:2 | F#4 D4:3',
  },
  {
    id: 'this-old-man', title: 'This Old Man', by: 'Traditional English', bpm: 108, beatsPerBar: 4,
    tune: 'A4 F#4 A4:2 | A4 F#4 A4:2 | B4 A4 G4 F#4 | E4 F#4 G4:2 | F#4:.5 G4:.5 A4 D4:.5 D4:.5 D4:.5 D4:.5 | D4:.5 E4:.5 F#4:.5 G4:.5 A4:2 | A4 E4 E4 G4 | F#4 E4 D4:2',
  },
  {
    id: 'camptown-races', title: 'Camptown Races', by: 'Stephen Foster', bpm: 120, beatsPerBar: 4,
    tune: 'A4 A4 F#4 A4 | B4 A4 F#4:2 | F#4 E4:3 | F#4 E4:3 | A4 A4 F#4 A4 | B4 A4 F#4:2 | E4:2 F#4 E4 | D4:4',
  },
  {
    id: 'long-long-ago', title: 'Long, Long Ago', by: 'Thomas Haynes Bayly', bpm: 104, beatsPerBar: 4,
    tune: 'A4:2 A4 B4 | C#5:2 C#5 D5 | E5:2 F#5 E5 | C#5:4 | E5:2 D5 C#5 | B4:4 | D5:2 C#5 B4 | A4:4 | A4:2 A4 B4 | C#5:2 C#5 D5 | E5:2 F#5 E5 | C#5:4 | E5:2 D5 C#5 | B4:4 | D5:2 C#5 B4 | A4:4',
  },
  {
    id: 'good-king-wenceslas', title: 'Good King Wenceslas', by: 'Traditional carol', bpm: 112, beatsPerBar: 4,
    tune: 'G4 G4 G4 A4 | G4 G4 D4:2 | E4 D4 E4 F#4 | G4:2 G4:2 | G4 G4 G4 A4 | G4 G4 D4:2 | E4 D4 E4 F#4 | G4:2 G4:2 | D5 C5 B4 A4 | B4 A4 G4:2 | E4 D4 E4 F#4 | G4:2 G4:2 | D4 D4 E4 F#4 | G4 G4 A4:2 | D5 C5 B4 A4 | G4:2 C5:2 | G4:4',
  },
  {
    id: 'drunken-sailor', title: 'Drunken Sailor', by: 'Traditional sea shanty', bpm: 116, beatsPerBar: 4,
    tune: 'A4 A4:.5 A4:.5 A4 A4:.5 A4:.5 | A4 D4 F4 A4 | G4 G4:.5 G4:.5 G4 G4:.5 G4:.5 | G4 C4 E4 G4 | A4 A4:.5 A4:.5 A4 A4:.5 A4:.5 | A4 B4 C5 D5 | C5 A4 G4 E4 | D4:2 D4:2',
  },
  {
    id: 'deck-the-halls', title: 'Deck the Halls', by: 'Traditional Welsh', bpm: 120, beatsPerBar: 4,
    tune: 'A4:1.5 G4:.5 F#4 E4 | D4 E4 F#4 D4 | E4:.5 F#4:.5 G4:.5 E4:.5 F#4:1.5 E4:.5 | D4 C#4 D4:2 | A4:1.5 G4:.5 F#4 E4 | D4 E4 F#4 D4 | E4:.5 F#4:.5 G4:.5 E4:.5 F#4:1.5 E4:.5 | D4 C#4 D4:2 | E4:1.5 F#4:.5 G4 E4 | F#4:1.5 G4:.5 A4 E4 | F#4:.5 G#4:.5 A4 B4:.5 C#5:.5 D5 | C#5 B4 A4:2 | A4:1.5 G4:.5 F#4 E4 | D4 E4 F#4 D4 | B4:.5 B4:.5 B4:.5 B4:.5 A4:1.5 G4:.5 | F#4 E4 D4:2',
  },
  {
    id: 'we-wish-you-a-merry-christmas', title: 'We Wish You a Merry Christmas', by: 'Traditional English', bpm: 132, beatsPerBar: 3,
    tune: 'D4 | G4 G4:.5 A4:.5 G4:.5 F#4:.5 | E4 E4 E4 | A4 A4:.5 B4:.5 A4:.5 G4:.5 | F#4 D4 D4 | B4 B4:.5 C5:.5 B4:.5 A4:.5 | G4 E4 D4:.5 D4:.5 | E4 A4 F#4 | G4:2',
  },
  {
    id: 'clementine', title: 'Oh My Darling, Clementine', by: 'Traditional', bpm: 116, beatsPerBar: 3,
    tune: 'G4:.75 G4:.25 | G4 D4 B4:.75 B4:.25 | B4 G4 G4:.75 B4:.25 | D5 D5 C5:.75 B4:.25 | A4:2 A4:.75 B4:.25 | C5 C5 B4:.75 A4:.25 | B4 G4 G4:.75 B4:.25 | A4 D4 F#4:.75 A4:.25 | G4:2',
  },
  {
    id: 'sakura', title: 'Sakura, Sakura', by: 'Traditional Japanese', bpm: 84, beatsPerBar: 4,
    tune: 'A4 A4 B4:2 | A4 A4 B4:2 | A4 B4 C5 B4 | A4 B4:.5 A4:.5 F4:2 | E4 C4 E4 F4 | E4 E4:.5 C4:.5 B3:2 | A4 B4 C5 B4 | A4 B4:.5 A4:.5 F4:2 | E4 C4 E4 F4 | E4 E4:.5 C4:.5 B3:2 | A4 A4 B4:2 | A4 A4 B4:2 | E4 F4 B4:.5 A4:.5 F4 | E4:4',
  },
  {
    id: 'largo-new-world', title: 'Largo from the New World Symphony', by: 'Antonín Dvořák', bpm: 66, beatsPerBar: 4,
    tune: 'F#4:1.5 A4:.5 A4:2 | F#4:1.5 E4:.5 D4:2 | E4:1.5 F#4:.5 A4:1.5 F#4:.5 | E4:4 | F#4:1.5 A4:.5 A4:2 | F#4:1.5 E4:.5 D4:2 | E4 F#4 E4:1.5 D4:.5 | D4:4',
  },
  {
    id: 'swan-lake', title: 'Swan Lake (theme)', by: 'Pyotr Ilyich Tchaikovsky', bpm: 88, beatsPerBar: 4,
    tune: 'F#5:4 | B4 C#5 D5 E5 | F#5:3 D5 | F#5:3 D5 | F#5:3 B4 | D5 B4 G4 D5 | B4:4 | F#5:4 | B4 C#5 D5 E5 | F#5:3 D5 | F#5:3 D5 | F#5:3 B4 | D5 B4 G4 D5 | B4:4',
  },
  {
    id: 'eine-kleine-nachtmusik', title: 'Eine kleine Nachtmusik (opening)', by: 'Wolfgang Amadeus Mozart', bpm: 120, beatsPerBar: 4,
    tune: 'G4 r:.5 D4:.5 G4 r:.5 D4:.5 | G4:.5 D4:.5 G4:.5 B4:.5 D5:2 | C5 r:.5 A4:.5 C5 r:.5 A4:.5 | C5:.5 A4:.5 F#4:.5 A4:.5 D4:2 | G4 r:.5 D4:.5 G4 r:.5 D4:.5 | G4:.5 D4:.5 G4:.5 B4:.5 D5:2 | C5 r:.5 A4:.5 C5 r:.5 A4:.5 | C5:.5 A4:.5 F#4:.5 A4:.5 D4:2',
  },
  {
    id: 'hall-of-the-mountain-king', title: 'In the Hall of the Mountain King', by: 'Edvard Grieg', bpm: 104, beatsPerBar: 4,
    tune: 'B3:.5 C#4:.5 D4:.5 E4:.5 F#4:.5 D4:.5 F#4 | F4:.5 C#4:.5 F4 E4:.5 C4:.5 E4 | B3:.5 C#4:.5 D4:.5 E4:.5 F#4:.5 D4:.5 F#4:.5 B4:.5 | A4:.5 F#4:.5 D4:.5 F#4:.5 A4:2 | B3:.5 C#4:.5 D4:.5 E4:.5 F#4:.5 D4:.5 F#4 | F4:.5 C#4:.5 F4 E4:.5 C4:.5 E4 | B3:.5 C#4:.5 D4:.5 E4:.5 F#4:.5 D4:.5 F#4:.5 B4:.5 | A4:.5 F#4:.5 D4:.5 F#4:.5 A4:2',
  },
  {
    id: 'fur-elise', title: 'Für Elise (theme)', by: 'Ludwig van Beethoven', bpm: 126, beatsPerBar: 3,
    tune: 'E5:.5 D#5:.5 | E5:.5 D#5:.5 E5:.5 B4:.5 D5:.5 C5:.5 | A4 r:.5 C4:.5 E4:.5 A4:.5 | B4 r:.5 E4:.5 G#4:.5 B4:.5 | C5 r:.5 E4:.5 E5:.5 D#5:.5 | E5:.5 D#5:.5 E5:.5 B4:.5 D5:.5 C5:.5 | A4 r:.5 C4:.5 E4:.5 A4:.5 | B4 r:.5 E4:.5 C5:.5 B4:.5 | A4:2',
  },
];

/** Length of a bar of notation in beats. */
const barBeats = (bar: string): number =>
  bar.split(/\s+/).filter(Boolean).reduce((sum, word) => sum + (word.includes(':') ? Number(word.split(':')[1]) : 1), 0);

const dir = 'src/assets/fiddlesticks/midi';
mkdirSync(dir, { recursive: true });
const index: { id: string; title: string; by: string; file: string }[] = [];
let problems = 0;

for (const song of SONGS) {
  const bars = song.tune.split('|').map((b) => b.trim());
  const lengths = bars.map(barBeats);
  // Every bar but a pickup at the start and a short bar at the end must be full.
  lengths.forEach((len, i) => {
    const edge = i === 0 || i === bars.length - 1;
    if (Math.abs(len - song.beatsPerBar) > 1e-6 && !(edge && len < song.beatsPerBar)) {
      console.error(`${song.id}: bar ${i + 1} has ${len} beats, expected ${song.beatsPerBar}  (${bars[i]})`);
      problems++;
    }
  });
  // A short first bar is a pickup: start it late so the bar lines in the file fall in the right place.
  const pickupAt = lengths[0] < song.beatsPerBar ? song.beatsPerBar - lengths[0] : 0;
  const notes = parseTune(song.tune).map((n) => ({ ...n, beat: n.beat + pickupAt }));
  const file = `${song.id}.mid`;
  writeFileSync(`${dir}/${file}`, writeMidi({ title: song.title, bpm: song.bpm, beatsPerBar: song.beatsPerBar, notes }));
  index.push({ id: song.id, title: song.title, by: song.by, file });
  console.log(`${file.padEnd(32)} ${String(notes.length).padStart(3)} notes  ${bars.length} bars`);
}

writeFileSync(`${dir}/bank.json`, JSON.stringify({ songs: index }, null, 2) + '\n');
if (problems) {
  console.error(`\n${problems} problem(s)`);
  process.exit(1);
}
console.log(`\n${index.length} songs written to ${dir}`);
