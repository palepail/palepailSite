// Online rooms for Crazy Chess.
//
// A room is one Firestore document: the rules, the seed, who plays which side, and the list of
// moves. Nothing else is ever sent. Each client rebuilds the position by replaying that list, so
// the document is the whole truth and two clients cannot disagree about the board.

import { Injectable } from '@angular/core';
import {
  Timestamp,
  Unsubscribe,
  doc,
  getDoc,
  onSnapshot,
  runTransaction,
} from 'firebase/firestore';
import { db } from '../../firebase.config';
import { normalizeRoomKey, randomRoomKey } from '../room-code';
import { Color, Rules } from './engine/engine';

const ROOMS = 'CrazyChessRooms';
const ROOM_LIFETIME_MS = 24 * 60 * 60 * 1000;

export interface ChessRoom {
  v: 1;
  rules: Rules;
  seed: number;
  /** Player ids. Black is empty until someone joins. */
  white: string;
  black: string;
  moves: string[];
  status: 'waiting' | 'playing' | 'over';
  /** Set when a player resigns; a game that ends on the board needs no flag. */
  resigned: '' | Color;
  createdAtMs: number;
  expiresAt: Timestamp;
}

export type JoinResult = 'ok' | 'missing' | 'full';

function playerId(): string {
  // Kept across visits, so refreshing the page (or coming back later) keeps your seat.
  let id = localStorage.getItem('crazychess_uid');
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem('crazychess_uid', id);
  }
  return id;
}

@Injectable({ providedIn: 'root' })
export class CrazyChessRooms {
  readonly uid = playerId();
  private unsub: Unsubscribe | null = null;

  /** Which side this player has in a room, or null for a bystander. */
  sideIn(room: ChessRoom): Color | null {
    return room.white === this.uid ? 'w' : room.black === this.uid ? 'b' : null;
  }

  async create(rules: Rules, seed: number): Promise<string> {
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = randomRoomKey();
      const ref = doc(db, ROOMS, code);
      const created = await runTransaction(db, async (tx) => {
        if ((await tx.get(ref)).exists()) return false;
        const room: ChessRoom = {
          v: 1,
          rules: { ...rules },
          seed,
          white: this.uid,
          black: '',
          moves: [],
          status: 'waiting',
          resigned: '',
          createdAtMs: Date.now(),
          expiresAt: Timestamp.fromMillis(Date.now() + ROOM_LIFETIME_MS),
        };
        tx.set(ref, room);
        return true;
      });
      if (created) return code;
    }
    throw new Error('Could not find a free room code');
  }

  /** Take the empty seat, or return to a seat this player already has. */
  async join(rawCode: string): Promise<JoinResult> {
    const code = normalizeRoomKey(rawCode);
    if (code.length !== 6) return 'missing';
    const ref = doc(db, ROOMS, code);
    return runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists()) return 'missing';
      const room = snap.data() as ChessRoom;
      if (room.expiresAt.toMillis() <= Date.now()) return 'missing';
      if (this.sideIn(room)) return 'ok';
      if (room.black) return 'full';
      tx.update(ref, { black: this.uid, status: 'playing' });
      return 'ok';
    });
  }

  async exists(code: string): Promise<ChessRoom | null> {
    const snap = await getDoc(doc(db, ROOMS, code));
    return snap.exists() ? (snap.data() as ChessRoom) : null;
  }

  watch(code: string, cb: (room: ChessRoom | null) => void, onError: (e: unknown) => void): void {
    this.stop();
    this.unsub = onSnapshot(
      doc(db, ROOMS, code),
      (snap) => cb(snap.exists() ? (snap.data() as ChessRoom) : null),
      onError,
    );
  }

  /**
   * Add one move to the game. `expected` is how many moves this client had seen: if the document
   * has moved on, nothing is written and false comes back (the snapshot will bring us up to date).
   */
  async sendMove(code: string, expected: number, move: string, gameOver: boolean): Promise<boolean> {
    const ref = doc(db, ROOMS, code);
    return runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists()) return false;
      const room = snap.data() as ChessRoom;
      if (room.status !== 'playing' || room.moves.length !== expected) return false;
      tx.update(ref, {
        moves: [...room.moves, move],
        ...(gameOver ? { status: 'over' } : {}),
      });
      return true;
    });
  }

  async resign(code: string, color: Color): Promise<void> {
    const ref = doc(db, ROOMS, code);
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists()) return;
      if ((snap.data() as ChessRoom).status !== 'playing') return;
      tx.update(ref, { status: 'over', resigned: color });
    });
  }

  stop(): void {
    this.unsub?.();
    this.unsub = null;
  }
}
