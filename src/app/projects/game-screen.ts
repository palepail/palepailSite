/**
 * Phones (and phones held sideways) where interactable pages run full-screen. Must match the
 * media query of the "Game mode" block in styles.css.
 */
export const GAME_SCREEN_QUERY = '(max-width: 768px), (pointer: coarse) and (max-height: 500px)';

/** True when the current page is a game running full-screen on a phone. */
export function isGameScreen(): boolean {
  return (
    typeof window !== 'undefined' &&
    document.body.classList.contains('game-mode') &&
    !!window.matchMedia?.(GAME_SCREEN_QUERY).matches
  );
}

/**
 * The largest scale at which a `width` × `height` game fits on screen in game mode, leaving
 * `reserveHeight` px for controls under it and `reserveWidth` px beside it. Never scales up past 1.
 */
export function fitGameScale(width: number, height: number, reserveHeight = 0, reserveWidth = 0): number {
  return Math.min(
    1,
    Math.max(1, window.innerWidth - reserveWidth) / width,
    Math.max(1, window.innerHeight - reserveHeight) / height,
  );
}

/** A phone held sideways in game mode (controls go beside the game rather than under it). */
export function isLandscapeGameScreen(): boolean {
  return isGameScreen() && window.innerWidth > window.innerHeight;
}
