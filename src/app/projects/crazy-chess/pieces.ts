// Piece shapes, drawn as SVG paths in a 45×45 box. Drawn rather than taken from a font because the
// chess characters in fonts turn into emoji on some phones.

import { B, K, N, P, Q, R } from './engine/engine';

const dot = (cx: number, cy: number, r: number) =>
  `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`;

const BASE = 'M10 39h25v-3.5h-25zM13.5 35.5h18l-2-4h-14z';

export const PIECE_PATH: Record<number, string> = {
  [P]: `${dot(22.5, 14.5, 5.2)}M17.5 31.5C20.5 27 20.5 23.5 18.5 20.5h8C24.5 23.5 24.5 27 27.5 31.5z${BASE}`,
  [N]: `M14 31.5C14 23 16.5 18.5 20.5 16l-2.2-4.6 4.8-3 1.6 2.4C31 12.5 33.5 20 32.5 31.5zM18 19.5l-6 3.2 1.6 3.6 6.4-1.9z${BASE}`,
  [B]: `${dot(22.5, 7.5, 2.3)}M22.5 10.5C29.5 15.5 29.5 22.5 25.8 27h-6.6C15.5 22.5 15.5 15.5 22.5 10.5zM21.6 14h1.8v6.5h-1.8zM17.5 27.5h10l2 4h-14z${BASE}`,
  [R]: `M12.5 8.5h4.2v3h3.6v-3h4.4v3h3.6v-3h4.2v8.5h-20zM15.5 17.5h14l1.6 14h-17.2z${BASE}`,
  [Q]: `${dot(9.5, 15, 2.2)}${dot(16.5, 10.5, 2.2)}${dot(22.5, 8.5, 2.2)}${dot(28.5, 10.5, 2.2)}${dot(35.5, 15, 2.2)}M10 17.5L15 27l1.8-13.5L20.5 26l2-14.5 2 14.5 3.7-12.5L30 27l5-9.5-2.5 14h-20z${BASE}`,
  [K]: `M21 4.5h3v3h3.2v3H24v4.2h-3V10.5h-3.2v-3H21zM22.5 15.5C30.5 13 35.5 18.5 33.4 24.5L31.5 31.5h-18L11.6 24.5C9.5 18.5 14.5 13 22.5 15.5z${BASE}`,
};

export const KIND_NAME: Record<number, string> = {
  [P]: 'pawn',
  [N]: 'knight',
  [B]: 'bishop',
  [R]: 'rook',
  [Q]: 'queen',
  [K]: 'king',
};

/** A piece's kinds, strongest first: the first is drawn large, the rest as badges. */
export function kindsOf(bits: number): number[] {
  return [K, Q, R, B, N, P].filter((kind) => bits & kind);
}

/** "rook + pawn" */
export function describeKinds(bits: number): string {
  return kindsOf(bits)
    .map((k) => KIND_NAME[k])
    .join(' + ');
}
