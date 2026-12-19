import { seededRng } from './monkeys-net';
import { containsBannedWord, normalizeRoomKey, randomRoomKey } from './multiplayer.service';

describe('room codes', () => {
  it('are six characters with no look-alikes', () => {
    const random = seededRng(7);
    for (let i = 0; i < 200; i++) {
      expect(randomRoomKey(random)).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    }
  });

  it('never spell a banned word', () => {
    const random = seededRng(11);
    for (let i = 0; i < 500; i++) expect(containsBannedWord(randomRoomKey(random))).toBe(false);
    expect(containsBannedWord('xxASSx')).toBe(true);
  });

  it('are tidied up from what a player types', () => {
    expect(normalizeRoomKey(' ab-c2 3d ')).toBe('ABC23D');
    expect(normalizeRoomKey('abcdefghij')).toBe('ABCDEF');
  });
});
