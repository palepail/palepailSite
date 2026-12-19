// multiplayer.service.ts
// Rooms and transport for Monkeys multiplayer.
//
// Firestore holds everything that must be agreed on: the room, who is in it, and the turn
// document (the game state at each turn boundary — the single source of truth). Ably carries the
// throwaway part: frames streamed by whoever is simulating the current turn, and presence.

import { Injectable } from '@angular/core';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  Unsubscribe,
  updateDoc,
} from 'firebase/firestore';
import * as Ably from 'ably';
import { db } from '../../firebase.config';
import { environment } from '../../../environments/environment';
import { NetFrame, NetSlot, TurnDoc } from './monkeys-net';
import { BANNED_WORDS } from './banned-words';

const ROOMS = 'MonkeysRooms';
/** A lobby player who hasn't checked in for this long is treated as gone. */
const STALE_MS = 15_000;
const HEARTBEAT_MS = 5_000;
const ROOM_LIFETIME_MS = 2 * 60 * 60 * 1000;
/** In a game, every client says "here" this often on the realtime channel... */
const PRESENCE_BEAT_MS = 2_000;
/** ...and one that has been silent this long is treated as gone. */
const PRESENCE_TIMEOUT_MS = 7_000;
export const MAX_SEATS = 4;

export interface RoomDoc {
  hostUid: string;
  state: 'lobby' | 'in_game' | 'finished';
  /** Computer players to add when the game starts. */
  aiCount: number;
  seed: number;
  /** Seats, fixed when the host starts the game. */
  slots: NetSlot[];
  /** Bumped every time the host starts a game, so a rematch is told apart from the last one. */
  gameId: number;
  createdAtMs: number;
  expiresAt: Timestamp;
}

export interface PlayerDoc {
  name: string;
  ready: boolean;
  vehicleIndex: number;
  equippedIds: Record<string, string | null>;
  lastSeen: Timestamp | null;
}

export interface PlayerProfile {
  name: string;
  vehicleIndex: number;
  equippedIds: Record<string, string | null>;
}

export type JoinResult = 'ok' | 'missing' | 'in_use' | 'full';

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

export function normalizeRoomKey(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
}

function getOrCreateUid(): string {
  // Per tab, so two tabs on one machine are two players (which also makes local testing possible).
  let uid = sessionStorage.getItem('monkeys_uid');
  if (!uid) {
    uid = crypto.randomUUID();
    sessionStorage.setItem('monkeys_uid', uid);
  }
  return uid;
}

/** Firestore rejects `undefined`; a JSON round trip drops those fields. */
const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

@Injectable({ providedIn: 'root' })
export class MultiplayerService {
  readonly uid = getOrCreateUid();
  roomKey: string | null = null;

  private ably: Ably.Realtime | null = null;
  private channel: Ably.RealtimeChannel | null = null;
  private unsubs: Unsubscribe[] = [];
  private turnUnsub: Unsubscribe | null = null;
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private presenceTimer: ReturnType<typeof setInterval> | null = null;

  /** Multiplayer needs a realtime key; without one the menu explains instead of failing later. */
  get available(): boolean {
    const key = (environment as { ablyApiKey?: string }).ablyApiKey;
    return !!key && key !== 'YOUR_ABLY_KEY_HERE';
  }

  // ── Rooms ────────────────────────────────────────────────────────────────────────────────────

  async createRoom(profile: PlayerProfile): Promise<string> {
    for (let attempt = 0; attempt < 5; attempt++) {
      const key = randomRoomKey();
      const roomRef = doc(db, ROOMS, key);
      const created = await runTransaction(db, async (tx) => {
        const snap = await tx.get(roomRef);
        if (snap.exists()) {
          const old = snap.data() as RoomDoc;
          if (old.expiresAt.toMillis() > Date.now()) return false; // someone else's live room
        }
        const room: RoomDoc = {
          hostUid: this.uid,
          state: 'lobby',
          aiCount: 0,
          seed: 0,
          slots: [],
          gameId: 0,
          createdAtMs: Date.now(),
          expiresAt: Timestamp.fromMillis(Date.now() + ROOM_LIFETIME_MS),
        };
        tx.set(roomRef, room);
        return true;
      });
      if (!created) continue;
      this.roomKey = key;
      await this.writePlayer(profile);
      this.startHeartbeat();
      return key;
    }
    throw new Error('Could not find a free room code');
  }

  async joinRoom(rawKey: string, profile: PlayerProfile): Promise<JoinResult> {
    const key = normalizeRoomKey(rawKey);
    if (key.length !== 6) return 'missing';
    const snap = await getDoc(doc(db, ROOMS, key));
    if (!snap.exists()) return 'missing';
    const room = snap.data() as RoomDoc;
    if (room.expiresAt.toMillis() <= Date.now()) return 'missing';
    if (room.state !== 'lobby') return 'in_use';
    const players = await getDocs(collection(db, ROOMS, key, 'players'));
    const now = Date.now();
    const live = players.docs.filter((d) => {
      const seen = (d.data() as PlayerDoc).lastSeen?.toMillis() ?? now;
      return d.id !== this.uid && now - seen <= STALE_MS;
    });
    if (live.length >= MAX_SEATS) return 'full';
    this.roomKey = key;
    await this.writePlayer(profile);
    this.startHeartbeat();
    return 'ok';
  }

  private async writePlayer(profile: PlayerProfile): Promise<void> {
    if (!this.roomKey) return;
    const player = {
      ...plain(profile),
      ready: false,
      lastSeen: serverTimestamp(),
    };
    await setDoc(doc(db, ROOMS, this.roomKey, 'players', this.uid), player);
  }

  async setReady(ready: boolean, profile: PlayerProfile): Promise<void> {
    if (!this.roomKey) return;
    await updateDoc(doc(db, ROOMS, this.roomKey, 'players', this.uid), {
      ...plain(profile),
      ready,
      lastSeen: serverTimestamp(),
    });
  }

  async setAiCount(aiCount: number): Promise<void> {
    if (!this.roomKey) return;
    await updateDoc(doc(db, ROOMS, this.roomKey), { aiCount });
  }

  watchRoom(cb: (room: RoomDoc | null) => void, onError: (e: unknown) => void): void {
    if (!this.roomKey) return;
    this.unsubs.push(
      onSnapshot(
        doc(db, ROOMS, this.roomKey),
        (snap) => cb(snap.exists() ? (snap.data() as RoomDoc) : null),
        onError,
      ),
    );
  }

  /** Players in the lobby, minus anyone who has stopped checking in. */
  watchPlayers(cb: (players: Record<string, PlayerDoc>) => void): void {
    if (!this.roomKey) return;
    this.unsubs.push(
      onSnapshot(collection(db, ROOMS, this.roomKey, 'players'), (snap) => {
        const now = Date.now();
        const players: Record<string, PlayerDoc> = {};
        snap.forEach((d) => {
          const p = d.data() as PlayerDoc;
          // A pending server timestamp reads as null on the writer: that player is certainly here.
          const seen = p.lastSeen?.toMillis() ?? now;
          if (now - seen <= STALE_MS) players[d.id] = p;
        });
        cb(players);
      }),
    );
  }

  async readPlayers(): Promise<Record<string, PlayerDoc>> {
    if (!this.roomKey) return {};
    const snap = await getDocs(collection(db, ROOMS, this.roomKey, 'players'));
    const now = Date.now();
    const players: Record<string, PlayerDoc> = {};
    snap.forEach((d) => {
      const p = d.data() as PlayerDoc;
      if (now - (p.lastSeen?.toMillis() ?? now) <= STALE_MS) players[d.id] = p;
    });
    return players;
  }

  /** Host: fix the seats and start. The old turn document goes first so nobody adopts it. */
  async startGame(seed: number, slots: NetSlot[], gameId: number): Promise<void> {
    if (!this.roomKey) return;
    await deleteDoc(doc(db, ROOMS, this.roomKey, 'game', 'turn')).catch(() => {});
    await updateDoc(doc(db, ROOMS, this.roomKey), {
      // Whoever starts the game is its host (the room's creator may have left the lobby).
      hostUid: this.uid,
      state: 'in_game',
      seed,
      slots: plain(slots),
      gameId,
    });
  }

  /** Host: back to the lobby after a game, so the same room can play again. */
  async reopenLobby(): Promise<void> {
    if (!this.roomKey) return;
    await updateDoc(doc(db, ROOMS, this.roomKey), { state: 'lobby' });
  }

  // ── Turn document ────────────────────────────────────────────────────────────────────────────

  watchTurn(cb: (turn: TurnDoc) => void): void {
    if (!this.roomKey) return;
    this.turnUnsub?.();
    this.turnUnsub = onSnapshot(doc(db, ROOMS, this.roomKey, 'game', 'turn'), (snap) => {
      if (snap.exists()) cb(snap.data() as TurnDoc);
    });
  }

  /**
   * Publish the next turn. Only succeeds if it really is the next one: if somebody else already
   * wrote this turn (a takeover after a disconnect, say) the write is dropped and theirs stands.
   */
  async writeTurn(turn: TurnDoc): Promise<boolean> {
    if (!this.roomKey) return false;
    const ref = doc(db, ROOMS, this.roomKey, 'game', 'turn');
    const data = plain(turn);
    return runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      if (snap.exists() && (snap.data() as TurnDoc).turn >= turn.turn) return false;
      tx.set(ref, data);
      return true;
    });
  }

  // ── Realtime (frames and presence) ───────────────────────────────────────────────────────────

  /**
   * Join the room's realtime channel. `onPresence` gets the uids currently connected, every time
   * that changes.
   *
   * Presence is a heartbeat on the channel rather than the realtime service's own presence
   * feature, so the key only needs to publish and subscribe.
   */
  async connectRealtime(
    onFrame: (frame: NetFrame, from: string) => void,
    onPresence: (uids: string[]) => void,
  ): Promise<void> {
    if (!this.roomKey || !this.available) return;
    this.disconnectRealtime();
    const key = (environment as { ablyApiKey?: string }).ablyApiKey!;
    this.ably = new Ably.Realtime({ key, clientId: this.uid, echoMessages: false });
    const channel = this.ably.channels.get(`game:${this.roomKey}:monkeys`);
    this.channel = channel;

    const seen = new Map<string, number>();
    let last = '';
    const report = () => {
      const now = Date.now();
      for (const [uid, at] of seen) if (now - at > PRESENCE_TIMEOUT_MS) seen.delete(uid);
      const uids = [this.uid, ...seen.keys()].sort();
      const joined = uids.join(',');
      if (joined === last) return;
      last = joined;
      onPresence(uids);
    };
    const heard = (uid: string | undefined) => {
      if (!uid || uid === this.uid) return;
      seen.set(uid, Date.now());
      report();
    };

    await channel.subscribe((msg) => {
      if (this.channel !== channel) return;
      if (msg.name === 'bye') {
        if (msg.clientId) seen.delete(msg.clientId);
        report();
        return;
      }
      heard(msg.clientId);
      if (msg.name === 'frame' && msg.clientId) onFrame(msg.data as NetFrame, msg.clientId);
    });
    const hello = () => channel.publish('here', null).catch(() => {});
    void hello();
    this.presenceTimer = setInterval(() => {
      void hello();
      report();
    }, PRESENCE_BEAT_MS);
    report();
  }

  publishFrame(frame: NetFrame): void {
    this.channel?.publish('frame', frame).catch(() => {});
  }

  private disconnectRealtime(): void {
    if (this.presenceTimer !== null) clearInterval(this.presenceTimer);
    this.presenceTimer = null;
    const channel = this.channel;
    const ably = this.ably;
    this.channel = null;
    this.ably = null;
    if (!ably) return;
    // Say goodbye so the others don't have to wait for our heartbeat to time out.
    const close = () => ably.close();
    if (channel) channel.publish('bye', null).then(close, close);
    else close();
  }

  // ── Leaving ──────────────────────────────────────────────────────────────────────────────────

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.heartbeat = setInterval(() => {
      if (!this.roomKey) return;
      updateDoc(doc(db, ROOMS, this.roomKey, 'players', this.uid), {
        lastSeen: serverTimestamp(),
      }).catch(() => {});
    }, HEARTBEAT_MS);
  }

  private stopHeartbeat(): void {
    if (this.heartbeat !== null) clearInterval(this.heartbeat);
    this.heartbeat = null;
  }

  /** Stop listening and leave the room. Safe to call when not in one. */
  leave(): void {
    const key = this.roomKey;
    for (const unsub of this.unsubs) unsub();
    this.unsubs = [];
    this.turnUnsub?.();
    this.turnUnsub = null;
    this.stopHeartbeat();
    this.disconnectRealtime();
    this.roomKey = null;
    if (key) void deleteDoc(doc(db, ROOMS, key, 'players', this.uid)).catch(() => {});
  }
}
