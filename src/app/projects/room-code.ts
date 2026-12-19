// Short codes for online rooms, shared by the games that have them.
import { BANNED_WORDS } from './banned-words';

export function containsBannedWord(key: string): boolean {
  const upper = key.toUpperCase();
  return BANNED_WORDS.some((word) => upper.includes(word));
}

/** Six characters, without the look-alikes (0/O, 1/I), and never spelling something rude. */
export function randomRoomKey(random: () => number = Math.random): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (;;) {
    let key = '';
    for (let i = 0; i < 6; i++) key += chars[Math.floor(random() * chars.length)];
    if (!containsBannedWord(key)) return key;
  }
}

/** Tidy up what a player typed: upper case, letters and digits only, six characters. */
export function normalizeRoomKey(input: string): string {
  return input
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 6);
}
