import { BearBrigade, GameEvent } from './engine';

/** What the page needs from a renderer: the 3D one, or the 2D fallback. */
export interface GameRenderer {
  /** Turns game events into effects (puffs, numbers, shake). */
  addEvents(events: GameEvent[]): void;
  draw(game: BearBrigade, dt: number): void;
  /** Lays out for the on-screen size (CSS px) and pixel density. */
  resize(cssWidth: number, cssHeight: number, dpr: number): void;
  /** The game x under a screen x (CSS px from the left of the play area), along the squad's row. */
  gameX(screenX: number): number;
  /** CSS px per game unit along the squad's row, for touch dragging. */
  pxPerUnit(): number;
  /** Clears effects between runs. */
  reset(): void;
  dispose(): void;
}
