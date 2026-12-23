/**
 * Playing from the computer keyboard, for trying the game without a violin to hand. Each row of
 * keys is a string and each key along it is one semitone further up that string, so the layout
 * mirrors the fingerboard:
 *
 *   1 2 3 4 5 6 7 8 9 0 - =    E string   (1 is the open string)
 *   Q W E R T Y U I O P [ ]    A string
 *   A S D F G H J K L ; '      D string
 *   Z X C V B N M , . /        G string
 *
 * Keys are identified by position (KeyboardEvent.code), so it works the same on any layout.
 */
import { STRINGS } from './violin';

/** One row per string, G first, as [code, label] from the open string upwards. */
const ROWS: [string, string][][] = [
  [['KeyZ', 'Z'], ['KeyX', 'X'], ['KeyC', 'C'], ['KeyV', 'V'], ['KeyB', 'B'], ['KeyN', 'N'], ['KeyM', 'M'], ['Comma', ','], ['Period', '.'], ['Slash', '/']],
  [['KeyA', 'A'], ['KeyS', 'S'], ['KeyD', 'D'], ['KeyF', 'F'], ['KeyG', 'G'], ['KeyH', 'H'], ['KeyJ', 'J'], ['KeyK', 'K'], ['KeyL', 'L'], ['Semicolon', ';'], ['Quote', "'"]],
  [['KeyQ', 'Q'], ['KeyW', 'W'], ['KeyE', 'E'], ['KeyR', 'R'], ['KeyT', 'T'], ['KeyY', 'Y'], ['KeyU', 'U'], ['KeyI', 'I'], ['KeyO', 'O'], ['KeyP', 'P'], ['BracketLeft', '['], ['BracketRight', ']']],
  [['Digit1', '1'], ['Digit2', '2'], ['Digit3', '3'], ['Digit4', '4'], ['Digit5', '5'], ['Digit6', '6'], ['Digit7', '7'], ['Digit8', '8'], ['Digit9', '9'], ['Digit0', '0'], ['Minus', '-'], ['Equal', '=']],
];

const BY_CODE = new Map<string, number>();
ROWS.forEach((row, string) => row.forEach(([code], semis) => BY_CODE.set(code, STRINGS[string].open + semis)));

/** The MIDI note a key plays, or null if the key is not part of the layout. */
export function midiForCode(code: string): number | null {
  return BY_CODE.get(code) ?? null;
}

/** The key that plays `semis` semitones up `string` (0 = G), as printed on the key; '' if there is none. */
export function keyLabel(string: number, semis: number): string {
  return ROWS[string]?.[semis]?.[1] ?? '';
}

/** How far a key held with Shift is pushed sharp, in cents: enough to miss on Normal and pass on Forgiving. */
export const SHIFT_CENTS = 40;
