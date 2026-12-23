import { describe, expect, it } from 'vitest';
import { keyLabel, midiForCode } from './keys';
import { placeOf } from './violin';

describe('keyboard layout', () => {
  it('puts each open string at the left of its own row', () => {
    expect(midiForCode('KeyZ')).toBe(55); // G
    expect(midiForCode('KeyA')).toBe(62); // D
    expect(midiForCode('KeyQ')).toBe(69); // A
    expect(midiForCode('Digit1')).toBe(76); // E
  });

  it('goes up a semitone a key', () => {
    expect(midiForCode('KeyW')).toBe(70);
    expect(midiForCode('KeyE')).toBe(71); // first finger on A
    expect(midiForCode('KeyT')).toBe(73); // high second finger on A
    expect(midiForCode('Equal')).toBe(87);
  });

  it('ignores keys outside the layout', () => {
    expect(midiForCode('Space')).toBeNull();
    expect(midiForCode('Enter')).toBeNull();
  });

  it('has a key for every note in first position, and names the one the game asks for', () => {
    for (let midi = 55; midi <= 83; midi++) {
      const place = placeOf(midi)!;
      const label = keyLabel(place.string, place.semis);
      expect(label, String(midi)).not.toBe('');
    }
    expect(keyLabel(2, 0)).toBe('Q');
    expect(keyLabel(1, 4)).toBe('G');
    expect(keyLabel(0, 20)).toBe('');
  });
});
