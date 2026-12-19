import { Injectable } from '@angular/core';
import { NetCrater, NetEvent } from './monkeys-net';

/**
 * Collects the one-off things that happen during a multiplayer turn (sounds, explosions, craters)
 * so the client simulating the turn can send them to everyone else. Does nothing in single player.
 */
@Injectable({ providedIn: 'root' })
export class MonkeysNetEvents {
  /** True while this client is the one simulating: only then are events worth collecting. */
  recording = false;
  /** True for the whole of a multiplayer game: craters are logged on every client. */
  logCraters = false;
  /** Every crater carved this game, in order. Part of each turn snapshot. */
  craters: NetCrater[] = [];
  /** Resolves a game entity to its seat number; set by the game service. */
  seatOf: (entity: object) => number = () => -1;
  private pending: NetEvent[] = [];

  push(event: NetEvent): void {
    if (this.recording) this.pending.push(event);
  }

  crater(crater: NetCrater): void {
    if (this.logCraters) this.craters.push(crater);
    this.push({ k: 'crater', c: crater });
  }

  drain(): NetEvent[] {
    const out = this.pending;
    this.pending = [];
    return out;
  }

  reset(): void {
    this.recording = false;
    this.logCraters = false;
    this.craters = [];
    this.pending = [];
  }
}
