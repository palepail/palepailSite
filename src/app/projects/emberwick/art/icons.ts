/**
 * Emberwick — icon lookup. Every icon is an inline SVG string drawn on a 64×64 viewBox using
 * `currentColor` for ink and the CSS variable `--accent` for the single spot colour, so the UI
 * can tint them per set / rarity.
 */
export type IconKind = 'item' | 'boon' | 'status' | 'set' | 'ability' | 'ui';

const wrap = (inner: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`;

/** Hand-drawn icons by `${kind}:${id}`; filled in by art/icon-data.ts. */
const REGISTRY = new Map<string, string>();

export function registerIcons(kind: IconKind, icons: Record<string, string>): void {
  for (const id of Object.keys(icons)) REGISTRY.set(`${kind}:${id}`, icons[id]);
}

const FALLBACK: Record<IconKind, string> = {
  item: '<path d="M20 44 44 20M40 16l8 8M16 48l6-2-4-4z"/><circle cx="32" cy="32" r="22" stroke-opacity=".35"/>',
  boon: '<path d="M32 10c8 10 12 16 12 24a12 12 0 0 1-24 0c0-8 4-14 12-24z" fill="var(--accent,currentColor)" fill-opacity=".35"/><path d="M32 54v-8"/>',
  status: '<circle cx="32" cy="32" r="14" fill="var(--accent,currentColor)" fill-opacity=".4"/>',
  set: '<path d="M32 10 52 22v20L32 54 12 42V22z"/><circle cx="32" cy="32" r="6" fill="var(--accent,currentColor)"/>',
  ability: '<path d="M14 50 32 12l18 38z"/><path d="M32 28v10M32 44v.5"/>',
  ui: '<circle cx="32" cy="32" r="18"/>',
};

/** Full `<svg>` markup for an icon; falls back to a generic glyph for unknown ids. */
export function iconSvg(kind: IconKind, id: string): string {
  return wrap(REGISTRY.get(`${kind}:${id}`) ?? FALLBACK[kind]);
}

export function hasIcon(kind: IconKind, id: string): boolean {
  return REGISTRY.has(`${kind}:${id}`);
}
