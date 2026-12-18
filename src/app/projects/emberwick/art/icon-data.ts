/**
 * Emberwick — hand-drawn icon paths, registered on import.
 *
 * Every icon is INNER markup for a 64×64 viewBox (see icons.ts for the wrapper: no fill, ink
 * stroke = currentColor, width 3, round caps). Style: ink-and-wash linocut emblems — bold ink
 * silhouettes, one flat spot-colour wash via `--accent`, a faint ink wash for weight.
 * Only path / circle / ellipse / g with presentational attributes are used.
 */
import { registerIcons } from './icons';

// ---------------------------------------------------------------------------------------------
// Tiny markup helpers
// ---------------------------------------------------------------------------------------------

const AC = 'var(--accent,currentColor)';
const sw = (w?: number) => (w ? ` stroke-width="${w}"` : '');
const n = (v: number) => Math.round(v * 10) / 10;

/** Ink line. */
const P = (d: string, w?: number) => `<path d="${d}"${sw(w)}/>`;
/** Accent wash with an ink outline. */
const A = (d: string, o = 0.45, w?: number) => `<path d="${d}" fill="${AC}" fill-opacity="${o}"${sw(w)}/>`;
/** Accent wash, no outline. */
const W = (d: string, o = 0.45) => `<path d="${d}" fill="${AC}" fill-opacity="${o}" stroke="none"/>`;
/** Faint ink wash with an ink outline (weight). */
const K = (d: string, o = 0.2, w?: number) => `<path d="${d}" fill="currentColor" fill-opacity="${o}"${sw(w)}/>`;
/** Accent-coloured line (smoke, runes, sparks). */
const S = (d: string, w = 2.5) => `<path d="${d}" stroke="${AC}" stroke-width="${w}"/>`;
/** Solid ink shape (statuses / abilities). */
const F = (d: string) => `<path d="${d}" fill="currentColor" stroke="none" fill-rule="evenodd"/>`;
const C = (x: number, y: number, r: number, w?: number) => `<circle cx="${x}" cy="${y}" r="${r}"${sw(w)}/>`;
const CA = (x: number, y: number, r: number, o = 0.5, w?: number) =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="${AC}" fill-opacity="${o}"${sw(w)}/>`;
const CW = (x: number, y: number, r: number, o = 0.5) =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="${AC}" fill-opacity="${o}" stroke="none"/>`;
const CK = (x: number, y: number, r: number, o = 0.2, w?: number) =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="currentColor" fill-opacity="${o}"${sw(w)}/>`;
const CF = (x: number, y: number, r: number) => `<circle cx="${x}" cy="${y}" r="${r}" fill="currentColor" stroke="none"/>`;
const EA = (x: number, y: number, rx: number, ry: number, o = 0.5, w?: number) =>
  `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" fill="${AC}" fill-opacity="${o}"${sw(w)}/>`;
const EP = (x: number, y: number, rx: number, ry: number, w?: number) =>
  `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}"${sw(w)}/>`;
/** Rotate a drawing about the tile centre (weapons are drawn tip-up, then swung onto the diagonal). */
const R = (deg: number, inner: string, cx = 32, cy = 32) => `<g transform="rotate(${deg} ${cx} ${cy})">${inner}</g>`;
/** Ink dots at the given x,y pairs. */
const dots = (pts: number[], w = 3) => {
  let d = '';
  for (let i = 0; i < pts.length; i += 2) d += `M${pts[i]} ${pts[i + 1]}h.01`;
  return P(d, w);
};
/** Path data of a flame / drop: round base resting on (x,y), leaning tip h above it. */
const dropD = (x: number, y: number, h: number) => {
  const tx = n(x + h * 0.06);
  const ty = n(y - h);
  return `M${tx} ${ty}C${n(x + h * 0.62)} ${n(y - h * 0.6)} ${n(x + h * 0.42)} ${y} ${x} ${y}C${n(x - h * 0.42)} ${y} ${n(x - h * 0.5)} ${n(y - h * 0.5)} ${tx} ${ty}Z`;
};
/** Flame / drop as an accent wash with an ink outline. */
const drop = (x: number, y: number, h: number, o = 0.5, w?: number) => A(dropD(x, y, h), o, w ?? (h < 14 ? 2 : undefined));
/** Cog: a ring with n stubby teeth. */
const gear = (cx: number, cy: number, r: number, teeth: number, w = 4) => {
  let d = '';
  for (let i = 0; i < teeth; i++) {
    const a = (i / teeth) * Math.PI * 2 + 0.3;
    d += `M${n(cx + r * Math.cos(a))} ${n(cy + r * Math.sin(a))}L${n(cx + (r + 4) * Math.cos(a))} ${n(cy + (r + 4) * Math.sin(a))}`;
  }
  return P(d, w) + CK(cx, cy, r);
};
/** Closed book at a 3/4 tilt; the emblem is drawn upright around (35,31) and tilted with the cover. */
const book = (emblem: string, o = 0.22) =>
  K('M14 17L42 10L51 46L23 53Z', o) +
  P('M42 10L46 12L55 48L27 55L23 53M51 46L55 48', 2) +
  P('M19 16L28 52', 2) +
  R(-14, emblem, 35, 31);

// ---------------------------------------------------------------------------------------------
// UI
// ---------------------------------------------------------------------------------------------

registerIcons('ui', {
  hero: '<path d="M32 8c7 9 11 15 11 22a11 11 0 0 1-22 0c0-7 4-13 11-22z" fill="var(--accent,currentColor)" fill-opacity=".35"/><path d="M26 44h12M28 50h8M32 30v8"/>',
});

// ---------------------------------------------------------------------------------------------
// Items
// ---------------------------------------------------------------------------------------------

// Shared blade parts (drawn tip-up on x=32).
const GRIP = P('M32 42V54', 4) + C(32, 57, 3);
// Breastplate and round-shield bodies reused with different dressing.
const BAG = 'M22 26C12 36 12 52 22 55H42C52 52 52 36 44 26Z';
const BAG_FRILL = 'M22 26L19 17L26 21L32 15L38 21L45 17L42 26';

registerIcons('item', {
  // ---- Rot ----------------------------------------------------------------------------------
  // censer: bowl bottom-centre on a foot, two chains up to a ring, glowing vents, smoke curls
  censer:
    C(32, 9, 3) +
    P('M30 11L19 33M34 11L45 33', 2) +
    K('M19 34C21 25 43 25 45 34Z') +
    K('M16 36H48C48 46 42 52 32 52C22 52 16 46 16 36Z') +
    P('M27 52L24 57H40L37 52') +
    S('M26 43h.01M32 44h.01M38 43h.01', 3.5) +
    S('M51 29C56 25 50 20 54 13M12 27C8 23 14 19 11 13'),
  // spore pouch: upright drawstring bag, mottled with spores, a few drifting out
  spore_pouch:
    K(BAG) +
    P(BAG_FRILL) +
    P('M21 26C27 29 37 29 43 26', 2) +
    CA(27, 40, 4, 0.5, 2) +
    CA(39, 46, 3, 0.5, 2) +
    CA(38, 35, 2.5, 0.5, 2) +
    CW(52, 12, 3) +
    CW(12, 10, 2.5) +
    CW(56, 24, 2),
  // rotbloom sprig: leaning stem, two dark leaves, a lopsided bloom, one falling petal
  rotbloom_sprig:
    P('M16 57C21 44 28 32 40 23') +
    K('M22 46C14 45 10 39 9 33C16 33 22 38 22 46Z') +
    K('M29 35C36 33 43 36 47 42C40 44 32 42 29 35Z') +
    A('M40 23C33 19 33 10 39 7C41 11 44 12 48 9C51 15 47 22 40 23Z', 0.5) +
    A('M40 23C46 19 54 21 56 27C50 31 44 29 40 23Z', 0.35) +
    W('M50 40C53 43 53 47 50 48C47 47 47 43 50 40Z', 0.5),
  // blight needle: long sliver on the diagonal, wrapped grip, venom beading off it
  blight_needle:
    R(45, K('M32 3L35 40H29Z') + P('M25 41H39') + P('M32 44V58', 5) + P('M28 48L36 50M28 53L36 55', 2)) +
    drop(47, 37, 10) +
    drop(38, 50, 6),
  // mire grimoire: clasped book, drop emblem, ooze off the bottom edge
  mire_grimoire:
    book(drop(35, 40, 16, 0.55) + dots([29, 24, 41, 23], 2.5)) +
    P('M46 27L54 25', 3) +
    W('M31 54V56C31 59 36 59 36 56V53Z', 0.6),
  // plague mask: hooded beak in profile, round lens, stitched seam, strap
  plague_mask:
    K('M11 21C11 10 27 6 36 14L58 41L32 38C20 40 11 32 11 21Z') +
    CA(25, 22, 6) +
    P('M35 27L50 38', 2) +
    P('M39 15L36 19M44 21L41 25', 2) +
    P('M12 28L7 34'),
  // the long rot (legendary): skull with a toadstool rooted in the crown, a second one behind
  long_rot:
    K('M14 31C14 17 46 17 46 31C46 37 44 40 40 42V50H20V42C16 40 14 37 14 31Z') +
    CF(23, 32, 4) +
    CF(37, 32, 4) +
    P('M26 44V50M30 44V50M34 44V50', 2) +
    A('M33 17C35 7 53 7 55 17Z', 0.55) +
    P('M44 17L43 21', 2.5) +
    A('M10 18C10 11 22 11 23 18Z', 0.35, 2) +
    drop(23, 46, 8) +
    P('M55 28L59 30M54 36L57 40', 2),

  // ---- Cinder -------------------------------------------------------------------------------
  // twin flame fans: two spread fans, pivots low, ribs fanning out
  flame_fans:
    A('M26 56L6 35C8 22 18 14 28 12Z') +
    A('M38 56L36 12C46 13 56 22 58 34Z', 0.3) +
    P('M26 56L14 21M26 56L21 15M38 56L50 21M38 56L44 15', 2) +
    dots([26, 56, 38, 56], 4),
  // tinderbox: small chest with the lid thrown back, a struck spark above
  tinderbox:
    K('M12 34H46V53H12Z') +
    P('M12 34L18 23H52L46 34') +
    P('M46 53L52 42V23', 2) +
    C(29, 43, 2.5, 2) +
    A('M47 4L49 9L55 10L50 13L48 18L46 13L40 10L45 9Z', 0.7, 2) +
    S('M33 11L36 14M58 17L56 20', 2),
  // ember brand: an old poker, ring handle low-left, glowing hooked tip
  ember_brand:
    R(
      45,
      P('M32 52V16', 4) +
        C(32, 56, 4) +
        A('M32 2L38 12L32 20L26 12Z', 0.65) +
        P('M32 26C40 26 42 20 40 16') +
        P('M28 40L36 42M28 45L36 47', 2),
    ) +
    CW(56, 30, 2) +
    CW(34, 8, 2),
  // cracked bellows: pear-shaped board, pleats, two handles, nozzle up-right, a split seam
  bellows:
    R(
      50,
      K('M32 16L40 25C46 34 42 48 32 48C22 48 18 34 24 25Z') +
        P('M32 16V7', 4) +
        P('M27 46L22 59M37 46L42 59') +
        P('M24 31H40M23 39H41', 2) +
        P('M35 20L31 24L35 28', 2),
    ) +
    CW(53, 8, 3) +
    CW(58, 17, 2) +
    CW(45, 6, 2),
  // ash psalter: book with a flame emblem and a ribbon marker
  ash_psalter: book(drop(35, 41, 18, 0.55)) + S('M33 54L32 60L36 57', 3),
  // scorch mantle: short shoulder cape, collar, hem burning to embers
  scorch_mantle:
    K('M24 10C28 15 36 15 40 10L56 26L52 46L44 40L38 52L32 42L26 52L20 40L12 46L8 26Z') +
    W('M10 36H54L52 46L44 40L38 52L32 42L26 52L20 40L12 46Z', 0.55) +
    P('M20 22L18 34M44 22L46 34', 2) +
    CA(32, 19, 3, 0.8, 2) +
    CW(18, 55, 2) +
    CW(46, 54, 2),
  // pyre heart (legendary): a heart with cut vessels, burning from the top
  pyre_heart:
    A('M32 55C16 45 10 36 12 28C14 20 24 18 32 26C40 18 50 20 52 28C54 36 48 45 32 55Z', 0.4) +
    P('M32 32L27 40M32 32L38 38', 2) +
    drop(22, 19, 13, 0.7) +
    drop(41, 20, 15, 0.7) +
    drop(32, 23, 8, 0.7) +
    P('M8 14L5 10M56 12L59 8M32 9V6', 2),

  // ---- Sanguine -----------------------------------------------------------------------------
  // court sickle: crooked handle, hooked crescent blade, a bead of blood at the tip
  sickle:
    K('M30 40C14 34 14 10 34 6C46 4 54 12 56 20C50 14 42 11 36 13C25 15 24 32 34 36Z') +
    P('M32 38L27 57', 4) +
    P('M26 43L34 45', 2) +
    drop(55, 33, 9),
  // hollow chalice: cup brim-full, knopped stem, a hairline crack
  hollow_chalice:
    K('M18 13C18 28 24 34 32 34C40 34 46 28 46 13') +
    EA(32, 13, 14, 4.5) +
    P('M32 34V48') +
    C(32, 41, 2.5, 2) +
    K('M20 55C22 48 42 48 44 55Z') +
    P('M41 20L38 24L41 27', 2) +
    drop(53, 34, 8),
  // leech fang: a hooked tooth bound at the root, wet tip
  leech_fang:
    R(
      40,
      K('M22 52C20 38 24 20 36 5C38 22 42 36 42 50C36 56 28 56 22 52Z') +
        W('M36 5C37 13 38 19 39 26L28 23C30 16 33 10 36 5Z', 0.6) +
        P('M22 45C28 49 36 49 42 44M22 39C28 42 36 42 42 38', 2),
    ) + drop(51, 40, 8),
  // bloodletter: broad physician's blade, fuller, one edge washed red
  bloodletter:
    R(
      45,
      K('M32 4C38 12 39 26 37 38H27C25 26 26 12 32 4Z') +
        W('M32 4C38 12 39 26 37 38H32Z', 0.55) +
        P('M32 14V34', 2) +
        P('M22 39H42') +
        GRIP,
    ) + drop(53, 40, 7),
  // crimson ledger: an open book, ruled columns left, one red entry right
  crimson_ledger:
    K('M32 18C26 14 16 14 8 17V48C16 45 26 45 32 49C38 45 48 45 56 48V17C48 14 38 14 32 18Z') +
    P('M32 18V49') +
    P('M14 24H26M14 31H26M14 38H24', 2) +
    drop(44, 40, 16, 0.6) +
    S('M32 49L31 58L35 55', 3),
  // thirsting plate: round-bellied cuirass with a toothed maw in the chest
  thirsting_plate:
    K('M18 9L26 13H38L46 9L54 19L48 27V45C42 55 22 55 16 45V27L10 19Z') +
    P('M26 13C28 19 36 19 38 13', 2) +
    A('M21 33C27 29 37 29 43 33C39 45 25 45 21 33Z', 0.6) +
    P('M24 34L27 38L30 34L33 38L36 34L39 38', 2),
  // the last drop (legendary): thumb-sized stoppered vial holding one drop
  last_drop:
    K('M27 5H37V12H27Z') +
    P('M28 12V20C20 26 17 34 17 42C17 52 25 58 32 58C39 58 47 52 47 42C47 34 44 26 36 20V12') +
    drop(32, 52, 22, 0.65) +
    P('M22 38C22 44 24 48 27 50', 2) +
    S('M10 20L6 16M54 20L58 16M8 32H5M56 32H59', 2),

  // ---- Bulwark ------------------------------------------------------------------------------
  // lantern mace: caged lantern for a head, flanges, lit from inside
  lantern_mace:
    R(
      45,
      P('M32 60V34', 4) +
        A('M24 12H40L44 21L40 30H24L20 21Z') +
        P('M32 12V30', 2) +
        P('M26 12L32 5L38 12') +
        P('M20 21H14M44 21H50') +
        P('M26 35H38'),
    ),
  // soot buckler: small round shield, raised boss, inner ring, one dent
  soot_buckler:
    CK(32, 32, 23) +
    C(32, 32, 16, 2) +
    CA(32, 32, 7) +
    P('M46 17L41 23', 2) +
    dots([32, 12, 52, 32, 32, 52, 12, 32], 3),
  // spiked pauldron: layered shoulder dome with three crooked spikes
  spiked_pauldron:
    K('M8 46C8 26 20 15 33 15C46 15 56 27 56 46Z') +
    P('M11 37C24 30 42 30 54 37', 2) +
    A('M21 19L17 4L30 15Z', 0.55) +
    A('M36 15L43 4L47 19Z', 0.55) +
    A('M51 27L59 20L55 35Z', 0.55) +
    P('M20 46V55H44V46'),
  // wardstone: a leaning standing stone, cut rune glowing, set in the ground
  wardstone:
    K('M19 56L16 26C16 14 26 6 34 8C44 10 48 20 47 30L44 56Z') +
    S('M31 20V44M31 27L40 21M31 36L24 30', 3) +
    P('M44 15L40 19', 2) +
    P('M9 56H55'),
  // ashen tower shield: tall door-plank shield, iron bands, a ring-pull boss
  tower_shield:
    K('M16 8C26 11 38 11 48 8L50 54C40 58 24 58 14 54Z') +
    P('M16 21H48M15 43H49', 2) +
    P('M32 10V21M32 43V56', 2) +
    CA(32, 32, 6) +
    dots([21, 15, 43, 15, 20, 49, 44, 49], 3),
  // rampart maul: a block of battlement on a haft
  rampart_maul: R(
    40,
    P('M32 60V30', 4) +
      K('M16 12H22V16H27V12H37V16H42V12H48V30H16Z') +
      W('M16 23H48V30H16Z', 0.5) +
      P('M16 23H48M27 23V30M38 16V23', 2) +
      P('M28 38L36 40', 2),
  ),
  // the unlit gate (legendary): portcullis in a stone arch, keystone, something pale at the foot
  unlit_gate:
    P('M8 57V24C8 6 56 6 56 24V57') +
    K('M15 57V27C15 12 49 12 49 27V57Z', 0.3) +
    P('M24 18V57M32 16V57M40 18V57M15 34H49M15 46H49', 2) +
    A('M32 5L36 11L32 17L28 11Z', 0.7, 2) +
    W('M15 50H49V57H15Z', 0.4) +
    S('M4 12L7 15M60 12L57 15', 2),

  // ---- Gloam --------------------------------------------------------------------------------
  // needle rapier: hair-thin blade, cup guard, knuckle bow
  needle_rapier: R(
    45,
    K('M32 3L34.5 42H29.5Z') +
      A('M22 43C24 51 40 51 42 43Z', 0.55) +
      P('M20 43H44') +
      P('M32 50V58', 4) +
      P('M42 45C47 52 42 60 34 59', 2),
  ),
  // moth-wing cloak: long ragged cloak with two watching eyespots
  moth_cloak:
    K('M24 8C28 12 36 12 40 8C50 16 54 36 56 52L44 48L38 56L32 50L26 56L20 48L8 52C10 36 14 16 24 8Z') +
    P('M32 12V50', 2) +
    CA(21, 34, 5.5) +
    CA(43, 34, 5.5) +
    CF(21, 34, 2) +
    CF(43, 34, 2),
  // wing-dust pouch: tipped bag spilling fine dust
  dust_pouch:
    R(-28, K(BAG) + P(BAG_FRILL) + P('M21 26C27 29 37 29 43 26', 2) + A('M26 44C28 36 38 36 40 44C36 41 30 41 26 44Z', 0.5, 2)) +
    CW(14, 12, 3) +
    CW(8, 22, 2) +
    CW(24, 7, 2) +
    CW(6, 9, 1.5) +
    CW(17, 22, 1.5),
  // gloam dagger: wavy blade with its own shadow trailing behind
  gloam_dagger: R(
    45,
    W('M41 8C46 15 39 21 45 27C48 32 44 35 46 40H40C40 34 43 31 40 25C37 19 43 14 41 8Z', 0.4) +
      K('M32 3C37 10 29 16 35 22C39 28 33 32 37 40H27C30 32 25 28 28 22C32 16 26 10 32 3Z') +
      P('M22 39C26 45 38 45 42 39') +
      P('M32 44V55', 4) +
      CA(32, 58, 3, 0.7, 2),
  ),
  // umbral codex: black book, thin moon on the cover, studded corners
  umbral_codex: book(
    A('M38 21C30 23 28 33 33 39C36 42 40 42 43 40C37 40 33 34 35 28C36 25 37 22 38 21Z', 0.6, 2) + dots([27, 20, 43, 20, 27, 43, 43, 43], 3),
    0.4,
  ),
  // moonless mail: ringed hauberk, ragged hem, a dark new moon at the collar
  moonless_mail:
    K('M22 10C28 16 36 16 42 10L56 20L50 32L44 28V52L38 56L32 52L26 56L20 52V28L14 32L8 20Z') +
    P('M22 31C24 35 28 35 30 31C32 35 36 35 38 31C40 35 42 34 43 31M22 40C24 44 28 44 30 40C32 44 36 44 38 40C40 44 42 43 43 40', 2) +
    CA(32, 23, 4, 0.6, 2),
  // mothlight estoc (legendary): long thrusting sword, moth-wing guard, a light at the point
  mothlight_estoc: R(
    45,
    CW(32, 9, 7, 0.4) +
      K('M32 2L35 40H29Z') +
      A('M32 42C24 34 14 36 12 42C16 46 14 50 20 52C26 52 30 48 32 42Z', 0.5) +
      A('M32 42C40 34 50 36 52 42C48 46 50 50 44 52C38 52 34 48 32 42Z', 0.5) +
      P('M32 46V59', 4) +
      S('M24 12L20 10M40 12L44 10', 2),
  ),

  // ---- Rime ---------------------------------------------------------------------------------
  // hoar hatchet: bearded axe head, rimed edge, icicles under the beard
  hoar_hatchet: R(
    35,
    P('M30 60L33 12', 4) +
      K('M35 12L18 8C12 14 12 28 18 34L34 28Z') +
      W('M18 8C12 14 12 28 18 34L22 31C18 26 18 16 22 9Z', 0.6) +
      P('M24 33V39M29 31V36', 2) +
      P('M35 14L42 17L35 21', 2),
  ),
  // chill charm: a faceted bead of ice on a knotted cord
  chill_charm:
    P('M20 6C22 18 30 22 32 26M44 6C42 18 34 22 32 26', 2) +
    C(32, 27, 2.5, 2) +
    A('M32 30L44 40L32 58L20 40Z') +
    P('M20 40H44M27 40L32 58L37 40', 2),
  // brittle pick: war pick with a long beak, frost at the point, a flaw in the head
  brittle_pick: R(
    40,
    P('M32 60V14', 4) +
      K('M42 10V22H32C22 22 14 26 9 34C10 20 20 10 32 10Z') +
      W('M9 34C10 27 13 21 18 17L22 24C16 26 12 30 9 34Z', 0.65) +
      P('M28 11L26 15L30 18', 2) +
      P('M28 44L36 46', 2),
  ),
  // pale mitten: one knitted mitten, ribbed cuff, frost mark on the back
  pale_mitten:
    K('M20 49V26C20 10 42 10 42 26V32C46 27 54 28 53 34C52 39 46 42 42 46V49Z') +
    A('M17 49H45V58H17Z', 0.4) +
    P('M24 49V58M31 49V58M38 49V58', 2) +
    S('M31 22V38M24 26L38 34M38 26L24 34', 2),
  // winter almanac: book with a snowflake cut into the cover
  winter_almanac: book(S('M35 20V42M26 25L44 37M44 25L26 37', 2.5) + CA(35, 31, 3, 0.8, 2)),
  // hoarfrost plate: angular cuirass, pointed fauld, a frost star spreading on the chest
  hoarfrost_plate:
    K('M20 8L26 12H38L44 8L54 16L48 26V44L32 56L16 44V26L10 16Z') +
    P('M26 12C28 17 36 17 38 12', 2) +
    S('M32 22V42M23 27L41 37M41 27L23 37', 2.5) +
    W('M10 16L8 28L14 22ZM54 16L56 28L50 22Z', 0.7) +
    P('M10 16L8 28L14 22M54 16L56 28L50 22', 2),
  // the long night (legendary): a square lantern that gives off dark — a moon shut inside
  long_night:
    P('M26 12C26 4 38 4 38 12') +
    K('M20 18L26 12H38L44 18Z') +
    K('M22 18H42L44 46H20Z', 0.4) +
    K('M18 46H46V53H18Z') +
    A('M36 23C29 25 28 37 36 41C30 44 24 39 24 32C24 26 30 21 36 23Z', 0.7, 2) +
    P('M10 22L6 19M9 34H5M54 22L58 19M55 34H59M12 46L8 49M52 46L56 49', 2),

  // ---- Tempest ------------------------------------------------------------------------------
  // spark coil: wire wound round a rod, ball terminal throwing a spark
  spark_coil:
    R(
      45,
      P('M32 60V46', 5) +
        P('M32 46V13', 2) +
        P('M24 43L40 39M24 37L40 33M24 31L40 27M24 25L40 21M26 19L38 16') +
        CA(32, 9, 4.5, 0.7),
    ) + S('M56 20L52 25L57 26L54 32', 2),
  // wind-up key: butterfly key, two looped wings, a stubby bit
  windup_key: R(
    20,
    A('M30 27C16 29 8 21 12 12C16 4 28 10 30 27Z') +
      A('M34 27C48 29 56 21 52 12C48 4 36 10 34 27Z') +
      C(20, 17, 3, 2) +
      C(44, 17, 3, 2) +
      P('M32 25V57', 5) +
      P('M35 48H41M35 54H39'),
  ),
  // storm flask: round-bottomed flask, cloud settled low, a bolt caught inside
  storm_flask:
    K('M28 4H36V9H28Z') +
    P('M28 9V22C16 28 12 40 18 50C22 56 42 56 46 50C52 40 48 28 36 22V9') +
    W('M15 41C20 37 26 45 32 41C38 37 44 45 49 41C50 47 46 54 40 54H24C18 54 14 47 15 41Z', 0.35) +
    A('M35 23L26 38H32L29 51L41 34H34Z', 0.85, 2),
  // chain whip: short handle, links curling up to a barbed weight
  chain_whip:
    P('M8 56L19 45', 5) +
    C(24, 40, 3.5, 2.5) +
    C(30, 34, 3.5, 2.5) +
    C(37, 30, 3.5, 2.5) +
    C(45, 29, 3.5, 2.5) +
    C(51, 24, 3.5, 2.5) +
    C(52, 16, 3.5, 2.5) +
    A('M52 12L46 4L57 5Z', 0.7),
  // thunder primer: book with a lightning bolt on the cover
  thunder_primer: book(A('M38 19L27 33H34L31 44L43 28H36Z', 0.7, 2)) + P('M12 24L8 25M13 30L9 32', 2),
  // galvanic harness: crossed straps into a charged chest disc, buckled belt
  galvanic_harness:
    P('M17 6L26 19M47 6L38 19M27 33L20 43M37 33L44 43', 5) +
    CA(32, 26, 9, 0.35) +
    W('M34 19L27 27H32L30 34L37 25H32Z', 0.95) +
    K('M10 44H54V53H10Z') +
    P('M28 44V53M36 44V53', 2),
  // the perpetual engine (legendary): a great cog driving a small one, wound and still turning
  perpetual_engine:
    gear(27, 37, 13, 8) +
    P('M27 24V50M14 37H40', 2) +
    CA(27, 37, 5, 0.7) +
    gear(47, 16, 6, 6, 3) +
    CW(47, 16, 3, 0.8) +
    S('M50 34C52 44 47 51 41 55M41 55L47 55M41 55L43 49', 2),

  // ---- Vigil --------------------------------------------------------------------------------
  // keeper's candle: stub in a dished chamberstick with a finger loop
  keepers_candle:
    K('M26 26H38V46H26Z') +
    P('M32 26V22', 2) +
    drop(32, 21, 15, 0.6) +
    K('M12 46H52C50 54 42 56 32 56C22 56 14 54 12 46Z') +
    P('M52 48C59 47 58 39 52 41', 2.5) +
    P('M38 32C41 33 41 37 38 38', 2),
  // vesper staff: crook-topped walking staff with a small light swinging from it
  vesper_staff: R(
    20,
    P('M30 60C32 44 29 30 31 18C32 8 42 5 45 11C46 15 42 18 39 15', 4) + P('M44 14V21', 2) + CA(44, 26, 5, 0.65) + P('M27 40L34 41', 2),
  ),
  // matins bell: hand bell mid-swing, clapper showing, two rings of sound
  matins_bell:
    R(-15, P('M32 16V7', 4) + C(32, 6, 2, 2) + K('M22 44C24 34 24 19 32 17C40 19 40 34 42 44L46 49H18Z') + P('M22 40H42', 2) + CA(32, 54, 3.5, 0.7)) +
    S('M51 22C55 27 55 35 52 40M12 30C10 35 11 41 14 45', 2.5),
  // pilgrim coat: long patched coat, split front, a mended square
  pilgrim_coat:
    K('M24 8L32 14L40 8L52 14L58 36L50 38L46 26V56H18V26L14 38L6 36L12 14Z') +
    P('M32 14V56', 2) +
    P('M18 34H46', 2) +
    A('M36 40H44V48H36Z', 0.5, 2) +
    dots([28, 22, 28, 28, 28, 42, 28, 48], 2.5),
  // book of hours: book with a dial on the cover and a ribbon marker
  book_of_hours:
    book(CA(35, 31, 7.5, 0.45, 2.5) + P('M35 26V31L39 33', 2) + P('M35 19V21M35 41V43M23 31H25M45 31H47', 2)) + S('M34 54L33 60L37 57', 3),
  // flamekeeper hammer: banded square head carrying a flame on its crown
  flamekeeper_hammer: R(
    40,
    P('M32 60V30', 4) + K('M18 12H46V30H18Z') + P('M24 12V30M40 12V30', 2) + CA(32, 21, 4, 0.7, 2) + drop(32, 12, 9, 0.7) + P('M28 40L36 42', 2),
  ),
  // the first flame (legendary): a tall flame in a footed bowl, a second flame inside it
  first_flame:
    drop(32, 42, 36, 0.35) +
    drop(32, 42, 20, 0.75, 2) +
    K('M13 40H51C49 50 41 54 32 54C23 54 15 50 13 40Z') +
    P('M24 53L20 58M40 53L44 58') +
    S('M10 24L6 21M54 24L58 21M13 11L10 8M51 11L54 8', 2),

  // ---- Hybrids ------------------------------------------------------------------------------
  // bramble wrap: a wound hoop of briar, thorns out, one leaf inside
  bramble_wrap:
    P('M32 14C46 14 52 26 50 36C48 48 36 52 28 50C16 46 12 34 16 24C19 17 26 14 32 14', 4) +
    P('M33 14L36 6M48 22L55 17M50 38L58 41M38 50L42 58M22 48L17 55M14 33L6 32M19 20L12 14', 2.5) +
    A('M24 32C28 25 38 25 41 31C37 38 28 38 24 32Z', 0.55, 2),
  // witchfire vial: tall stoppered vial, liquid low, a flame standing in it
  witchfire_vial: R(
    15,
    K('M24 4H40V10H24Z') +
      P('M26 10V20L20 46C18 54 24 58 32 58C40 58 46 54 44 46L38 20V10') +
      W('M21 44H43L44 47C46 54 40 57 32 57C24 57 18 54 20 47Z', 0.4) +
      drop(32, 46, 22, 0.65),
  ),
  // bloodthorn buckler: round shield ringed with thorns, a blood-drop boss
  bloodthorn_buckler:
    CK(32, 32, 17) +
    P('M32 15V6M47 23L55 18M47 41L55 46M32 49V58M17 41L9 46M17 23L9 18') +
    drop(32, 41, 16, 0.6),
  // smoke veil: a hanging veil dissolving into curls of smoke
  smoke_veil:
    K('M14 12C26 16 38 16 50 12C52 28 50 42 54 54C46 50 42 56 36 52C30 56 24 50 16 56C18 40 12 28 14 12Z', 0.15) +
    S('M21 26C29 21 34 30 26 33C20 35 24 43 32 41M38 23C46 24 45 34 39 35', 3) +
    P('M10 11C24 15 40 15 54 11', 4),
  // whiteout lantern: hooded bullseye lantern throwing a hard cone of light
  whiteout_lantern:
    W('M36 30L58 14V58L36 44Z', 0.3) +
    K('M12 24H32V50H12Z') +
    P('M10 24L22 14L34 24') +
    P('M18 14C18 6 26 6 26 14', 2) +
    A('M32 28C40 30 40 44 32 46Z', 0.85) +
    P('M10 51H34') +
    S('M43 28L56 19M45 37H58M43 46L56 55', 2),
  // bellows engine: bellows with a cog bolted on, breathing fire from the nozzle
  bellows_engine: R(
    45,
    K('M32 20L40 28C46 36 42 50 32 50C22 50 18 36 24 28Z') +
      P('M32 20V13', 4) +
      drop(32, 13, 10, 0.7) +
      gear(32, 37, 5, 6, 3) +
      P('M27 48L23 59M37 48L41 59'),
  ),
  // quickblood lancet: leaf blade on a coiled spring, thumb ring
  quickblood_lancet:
    R(
      45,
      K('M32 3C36 10 36 18 34 24H30C28 18 28 10 32 3Z') +
        W('M32 3C36 10 36 18 34 24H32Z', 0.6) +
        P('M27 26H37L27 31L37 36L27 41L37 46H27', 2.5) +
        P('M32 46V51', 4) +
        C(32, 55.5, 4),
    ) + drop(54, 38, 7),
  // reliquary shield: heater shield with an arched window, a finger bone inside
  reliquary_shield:
    K('M14 10C26 14 38 14 50 10V32C50 46 40 54 32 58C24 54 14 46 14 32Z') +
    A('M25 42V28C25 19 39 19 39 28V42Z', 0.5) +
    P('M32 26V38', 2.5) +
    dots([30.5, 25, 33.5, 25, 30.5, 39, 33.5, 39], 3) +
    dots([19, 18, 45, 18], 3),
  // moth lantern: glass lantern with a moth keeping watch inside, another arriving
  moth_lantern:
    C(32, 8, 3, 2) +
    K('M24 14H40L44 20H20Z') +
    P('M21 20C16 30 16 38 21 48H43C48 38 48 30 43 20') +
    K('M19 48H45V54H19Z') +
    A('M32 34C26 25 19 28 22 34C19 40 28 43 32 34Z', 0.6, 2) +
    A('M32 34C38 25 45 28 42 34C45 40 36 43 32 34Z', 0.6, 2) +
    P('M32 28V40', 2) +
    P('M53 13L57 8M53 13L58 15', 2),
  // stormglass rod: glass rod with a bolt frozen in it, pointed cap, wrapped grip
  stormglass_rod: R(
    45,
    K('M27 10L32 3L37 10Z') +
      P('M27 10V50M37 10V50', 2.5) +
      S('M32 12L29 21L35 27L29 36L35 42L32 49', 2.5) +
      K('M25 50H39V57H25Z') +
      P('M40 12L45 11M40 20L44 21', 2),
  ),

  // ---- Common stock -------------------------------------------------------------------------
  // rusty shortsword: stubby blade with a bite out of one edge, rust blooms
  rusty_shortsword: R(
    45,
    K('M32 4L38 12V22L35 25L38 28V38H26V12Z') + P('M32 14V34', 2) + P('M20 39H44', 4) + GRIP + CW(29, 20, 2.5, 0.7) + CW(34, 32, 2, 0.7),
  ),
  // pry bar: iron bar, hooked claw up-right, chisel foot
  pry_bar: R(45, P('M30 57L32 17C32 8 38 5 44 9', 5) + P('M44 9L47 14', 2.5) + P('M26 58L35 59', 2.5) + CW(26, 30, 2, 0.6)),
  // iron ration: a slab of hardtack, docked with holes, one corner bitten off, cloth band
  iron_ration: R(
    -10,
    K('M12 16H40C40 22 46 26 52 26V50H12Z') + A('M12 39H52V50H12Z', 0.4, 2) + dots([21, 24, 31, 24, 21, 32, 31, 32, 42, 32], 3.5) + dots([56, 16, 50, 12], 2.5),
  ),
  // coin purse: kiss-lock purse, coin stamped on the belly, two coins escaping
  coin_purse:
    K('M14 29C8 44 16 56 32 56C48 56 56 44 50 29Z') +
    P('M12 28H52', 4) +
    C(29, 23, 3, 2.5) +
    C(35, 23, 3, 2.5) +
    CA(32, 42, 6, 0.55, 2) +
    CA(50, 12, 5, 0.55, 2) +
    CA(15, 13, 3.5, 0.55, 2),
  // beggar's bowl: shallow chipped bowl, one coin in it, one falling
  beggars_bowl:
    K('M8 31C10 45 20 53 32 53C44 53 54 45 56 31') +
    EP(32, 31, 24, 5) +
    EA(27, 31, 6, 2, 0.7, 2) +
    P('M46 41L43 45L47 47', 2) +
    CA(38, 13, 5, 0.55, 2) +
    P('M38 21V23', 2),
  // whetstone: worn oblong block, a blade scratch across it, a spark thrown off
  whetstone:
    K('M10 38L40 22L54 30L24 46Z') +
    P('M10 38V46L24 54V46M24 54L54 38V30') +
    P('M22 38L38 29', 2) +
    A('M46 6L48 11L53 13L48 15L46 20L44 15L39 13L44 11Z', 0.7, 2) +
    S('M34 12L37 15M56 20L58 23', 2),
  // haggler's scale: a balance that never sits level, the heavy pan loaded
  haggler_scale:
    P('M32 14V52') +
    P('M22 54H42', 4) +
    P('M12 22L50 12') +
    P('M12 22L7 40M12 22L19 40M50 12L44 26M50 12L56 26', 2) +
    A('M6 40H20C19 46 7 46 6 40Z', 0.6) +
    K('M43 26H57C56 32 44 32 43 26Z') +
    C(32, 13, 2.5, 2),
  // lucky knucklebone: a four-knobbed bone die with two pips, a glint of luck
  lucky_knucklebone:
    K('M18 18C22 12 28 14 32 18C36 14 42 12 46 18C52 22 50 30 46 32C50 36 52 44 46 48C42 52 36 50 32 46C28 50 22 52 18 48C12 44 14 36 18 32C14 30 12 22 18 18Z') +
    CA(26, 26, 3, 0.8, 2) +
    CA(38, 40, 3, 0.8, 2) +
    S('M54 6V14M50 10H58', 2),
  // grave robber's sack: lumpy tied sack, a stitched patch, a bone poking out
  grave_robbers_sack:
    K('M18 24C8 34 8 54 20 56H46C56 52 54 34 44 24L40 20H24Z') +
    P('M24 20L20 12C26 14 30 10 32 12C36 9 40 14 44 12L40 20') +
    P('M22 22H42', 4) +
    A('M28 36H40V48H28Z', 0.5, 2) +
    P('M26 40L30 38M38 50L42 46', 2) +
    P('M47 13L54 7M52 4L57 9', 2.5),
  // pawnbroker's lens: hand lens with the three balls of the trade caught in the glass
  pawnbrokers_lens:
    CA(28, 26, 17, 0.25) +
    P('M17 20C19 15 24 12 29 12', 2) +
    P('M41 39L54 55', 5) +
    CA(28, 20, 3.5, 0.8, 2) +
    CA(22, 31, 3.5, 0.8, 2) +
    CA(34, 31, 3.5, 0.8, 2),
  // rot cleaver: a broad notched cleaver dripping rot
  rot_cleaver: R(
    45,
    K('M24 6H42V30L36 34H24Z') + P('M30 10L29 14M36 10L35 15', 2) + P('M32 34V54', 4) + C(32, 57, 3),
  ) + CA(14, 44, 4, 0.5, 2) + CA(20, 54, 2.5, 0.5, 2),
  // searing edge: a straight blade glowing along its edge, a flame at the tip
  searing_edge: R(45, K('M32 4L38 12V38H26V12Z', 0.15) + S('M37 14V36', 3) + P('M20 39H44', 4) + GRIP) + drop(50, 20, 12),
  // bloodsaw: a toothed saw blade on a handle, a bead of blood
  bloodsaw: R(
    45,
    K('M26 8H38V38H26Z', 0.15) + P('M38 10L42 13L38 16L42 19L38 22L42 25L38 28L42 31L38 34', 2) + P('M32 38V54', 4) + C(32, 57, 3),
  ) + drop(16, 52, 9),
  // ---- Fused (recipes) ----------------------------------------------------------------------
  // brimstone hook: a barbed hook on a haft, a flame licking the barb, a bubble of rot below
  brimstone_hook:
    P('M24 60L30 22', 4) +
    P('M30 22C31 9 46 7 47 18C48 25 41 28 36 25', 4) +
    drop(46, 42, 13) +
    CA(18, 46, 4, 0.5, 2) +
    CA(13, 36, 2.5, 0.5, 2),
  // cinderfang: a curved fang, a flame at its root, blood beading from the tip
  cinderfang:
    K('M20 8C32 18 36 36 30 56C42 42 46 22 20 8Z', 0.25) +
    P('M24 16C31 25 33 38 31 50', 2) +
    drop(48, 30, 14) +
    drop(18, 56, 7),
  // rotblood sickle: the sickle blade, a blood drop, rot bubbles where they meet
  rotblood_sickle:
    K('M30 40C14 34 14 10 34 6C46 4 54 12 56 20C50 14 42 11 36 13C25 15 24 32 34 36Z') +
    P('M32 38L27 57', 4) +
    P('M26 43L34 45', 2) +
    drop(54, 34, 9) +
    CA(16, 50, 3.5, 0.5, 2) +
    CA(11, 42, 2, 0.5, 2),
  // gatewarden's mace: a round buckler behind a lantern-headed mace
  gatewarden_mace:
    CK(40, 40, 15, 0.18) +
    C(40, 40, 6, 2) +
    R(
      45,
      P('M32 60V34', 4) + A('M24 12H40L44 21L40 30H24L20 21Z') + P('M32 12V30', 2) + P('M26 12L32 5L38 12'),
    ),
  // moonlit foil: a slender rapier with a cup hilt under a crescent moon
  moonlit_foil:
    R(45, P('M32 6V44', 2.5) + P('M24 44H40', 3) + EP(32, 47, 6, 3, 2) + GRIP) +
    A('M48 6A10 10 0 1 0 58 22A8 8 0 1 1 48 6Z', 0.5),
  // frostspark coil: a wound coil throwing a spark, a snowflake beside it
  frostspark_coil:
    P('M14 54L50 18', 4) +
    P('M20 44C14 40 22 32 28 38C34 44 40 36 34 30C28 24 36 16 42 22', 2.5) +
    S('M50 18L56 10M50 18L58 20', 3) +
    S('M16 14V30M8 22H24M10 16L22 28M22 16L10 28', 2),
  // vesper lantern: a hooded lantern on a ring, its flame low and steady
  vesper_lantern:
    C(32, 8, 4, 2.5) +
    K('M20 20H44L40 52H24Z') +
    P('M18 20H46M22 52H42', 3) +
    drop(32, 44, 16, 0.55),
  // old faithful: a plain, well-kept shortsword leaning on a whetstone
  old_faithful:
    A('M8 50L22 44L27 53L13 59Z', 0.35) +
    R(45, K('M32 4L38 12V38H26V12Z', 0.15) + P('M32 10V34', 2) + P('M20 39H44', 4) + GRIP),
});

// ---------------------------------------------------------------------------------------------
// Boons (boss passives)
// ---------------------------------------------------------------------------------------------

const EYE = 'M6 32C16 18 48 18 58 32C48 46 16 46 6 32Z';

registerIcons('boon', {
  // spare wick: a coil of wick, loose end lit
  spare_wick: EP(32, 44, 17, 7) + EP(32, 37, 17, 7) + P('M47 33C52 26 44 22 44 15') + drop(44, 15, 11, 0.6),
  // pocket change: three worn coins
  pocket_change:
    CK(21, 40, 11) + CK(43, 42, 11) + CA(33, 21, 11) + P('M29 21H37M33 17V25', 2) + P('M17 40H25', 2) + P('M39 42H47', 2),
  // kindled edge: a blade with fire running up one edge
  kindled_edge: R(
    45,
    W('M38 16C47 22 42 28 47 34C49 40 43 45 38 50Z', 0.6) + K('M32 5L38 16V50H26V16Z') + P('M32 18V46', 2) + P('M20 52H44', 4) + P('M32 54V60', 4),
  ),
  // waxen skin: a shield with wax run down over it
  waxen_skin:
    P('M14 12V34C14 46 24 54 32 58C40 54 50 46 50 34V12') +
    A('M14 12H50V26C50 31 44 31 44 26C44 22 39 22 39 26V37C39 42 33 42 33 37V24C33 20 27 20 27 24V30C27 35 21 35 21 30C21 26 14 28 14 22Z', 0.5),
  // bell echo: a small bell and its doubled ring
  bell_echo:
    P('M32 18V11') +
    K('M24 40C26 32 26 20 32 18C38 20 38 32 40 40L43 45H21Z') +
    CA(32, 50, 3, 0.7, 2) +
    S('M48 22C52 28 52 36 48 42M54 16C59 26 59 38 54 48M16 22C12 28 12 36 16 42M10 16C5 26 5 38 10 48'),
  // second wind: a gust curling back on itself, the middle breath lit
  second_wind: P('M8 22H36C45 22 45 11 37 13M8 46H28C35 46 35 54 29 53') + S('M8 34H46C57 34 56 47 47 45', 3.5),
  // haggler's tongue: a smiling mouth, tongue out
  hagglers_tongue:
    K('M8 26C18 17 26 22 32 22C38 22 46 17 56 26C48 34 40 36 32 36C24 36 16 34 8 26Z') +
    A('M24 35C22 48 28 58 34 58C40 58 44 48 40 35Z', 0.55) +
    P('M32 40V50', 2) +
    P('M12 26H52', 2),
  // brood venom: a pair of fangs, each with its drop
  brood_venom:
    K('M13 9C26 9 30 20 26 40C22 32 16 24 13 9Z') +
    K('M51 9C38 9 34 20 38 40C42 32 48 24 51 9Z') +
    drop(26, 55, 11, 0.6) +
    drop(38, 55, 11, 0.6),
  // moth grace: a moth, wings spread, eyespots on the forewings
  moth_grace:
    A('M32 24C22 12 8 14 8 26C8 34 18 36 30 34Z') +
    A('M32 24C42 12 56 14 56 26C56 34 46 36 34 34Z') +
    K('M30 36C20 36 14 42 18 50C24 54 30 46 31 40Z') +
    K('M34 36C44 36 50 42 46 50C40 54 34 46 33 40Z') +
    P('M32 19V47', 4) +
    P('M32 19L26 8M32 19L38 8', 2) +
    CF(18, 25, 2.5) +
    CF(46, 25, 2.5),
  // bloodwick: a candle burning with a drop of blood for a flame
  bloodwick: K('M25 32H39V57H25Z') + P('M32 32V27', 2) + drop(32, 26, 20, 0.6) + W('M25 32H31V42C31 46 25 46 25 42Z', 0.5),
  // slow burn: an hourglass with a flame in the lower bulb
  slow_burn:
    P('M17 8H47M17 56H47', 4) +
    P('M21 8C21 22 30 28 32 32C34 36 43 42 43 56M43 8C43 22 34 28 32 32C30 36 21 42 21 56') +
    W('M25 16H39C37 22 34 26 32 28C30 26 27 22 25 16Z', 0.4) +
    drop(32, 54, 14, 0.7, 2),
  // deep pockets: a stitched pocket with a coin riding in it
  deep_pockets:
    CA(32, 15, 8) +
    K('M14 19H50V40C50 50 42 56 32 56C22 56 14 50 14 40Z', 0.3) +
    `<path d="M20 26V40C20 46 25 50 32 50C39 50 44 46 44 40V26" stroke-width="2" stroke-dasharray="3 5"/>`,
  // long vigil: an unblinking eye with a flame for a pupil
  long_vigil: K(EYE) + C(32, 32, 9.5, 2) + drop(32, 39, 13, 0.75, 2) + P('M32 18V11M18 21L15 15M46 21L49 15', 2),
  // king's tallow: a crown guttering like a candle, wax running off the band
  kings_tallow:
    K('M12 42L10 20L22 30L32 15L42 30L54 20L52 42Z') +
    P('M12 47H52', 4) +
    drop(32.5, 14, 9, 0.7) +
    S('M17 50V55M30 50V59M45 50V54', 4),
  // molten core: a cracked sphere, lit from the middle
  molten_core:
    CK(32, 32, 21) +
    CA(32, 32, 9, 0.75) +
    P('M32 23L28 16L31 12M40 36L47 38L50 44M25 37L18 42M41 27L47 22', 2),
  // overwound: a mainspring wound past sense, its end sprung loose
  overwound:
    P('M32 34A3 3 0 0 1 32 28A6 6 0 0 1 32 40A9 9 0 0 1 32 22A12 12 0 0 1 32 46A15 15 0 0 1 32 16A18 18 0 0 1 32 52L44 57') +
    CW(32, 31, 4, 0.8) +
    S('M52 48L56 52M54 42L59 43', 2),
  // royal seal: a pressed wax seal with a crown mark and two ribbon tails
  royal_seal:
    K('M24 46L19 58L25 55L29 59L30 48Z') +
    K('M40 46L45 58L39 55L35 59L34 48Z') +
    A('M32 8C38 7 42 12 48 14C54 18 52 26 54 30C55 38 48 40 44 44C38 50 32 46 26 48C20 48 16 42 12 38C8 32 12 26 12 20C14 14 22 14 26 10C28 8 30 8 32 8Z', 0.5) +
    C(32, 28, 11, 2) +
    P('M26 32V25L29 28L32 23L35 28L38 25V32Z', 2),
  // dark-adapted: a heavy-lidded eye with a slit pupil, wide in the dark
  dark_adapted:
    K(EYE) +
    K('M6 32C16 18 48 18 58 32C44 26 20 26 6 32Z', 0.5) +
    A('M32 21C37 28 37 36 32 43C27 36 27 28 32 21Z', 0.75, 2) +
    dots([12, 12, 52, 10, 50, 52, 14, 52], 2.5),
  // last cinder: one live coal on a bed of ash, a thread of smoke
  last_cinder:
    A('M18 44L24 32L36 28L46 36L44 48L30 52Z', 0.6) +
    P('M24 32L32 40L46 36M32 40L30 52', 2) +
    P('M9 55H55') +
    P('M34 22C30 18 38 13 34 7', 2),
  // undying ember: a flame held inside an unbroken ring
  undying_ember: C(32, 32, 23) + drop(32, 48, 30, 0.4) + drop(32, 48, 15, 0.8, 2),
  // snuffer's hand: a long-handled snuffer cone coming down over a candle
  snuffers_hand:
    K('M39 16L50 40H28Z', 0.4) +
    P('M39 16C31 8 19 8 9 14') +
    C(8, 15, 2, 2) +
    K('M33 46H45V58H33Z') +
    S('M54 36C59 32 54 26 58 21'),
  // endless wick: a wick tied in an endless loop, burning at the crossing
  endless_wick: P('M32 36C24 24 8 26 8 36C8 46 24 48 32 36C40 24 56 26 56 36C56 46 40 48 32 36Z') + drop(32, 33, 22, 0.6),
  // hoarder's hollow: a hollow stump with a gem cached inside
  hoarders_hollow:
    K('M11 56C10 30 18 10 32 10C46 10 54 30 53 56Z') +
    K('M22 56C20 40 24 28 32 28C40 28 44 40 42 56Z', 0.5) +
    A('M32 38L38 45L32 54L26 45Z', 0.8, 2) +
    P('M18 30L20 22M46 30L44 20M38 16V20', 2),
});

// ---------------------------------------------------------------------------------------------
// Set sigils
// ---------------------------------------------------------------------------------------------

registerIcons('set', {
  // rot: a toadstool
  rot:
    A('M8 34C8 12 56 12 56 34Z') +
    K('M26 34C28 44 26 50 23 56H41C38 50 36 44 38 34') +
    CK(23, 25, 3.5, 0.4, 2) +
    CK(40, 22, 2.5, 0.4, 2),
  // cinder: a flame within a flame
  cinder: drop(32, 58, 50, 0.4) + drop(32, 56, 24, 0.8, 2),
  // sanguine: one heavy drop
  sanguine: A('M32 6C42 22 50 32 50 40C50 51 42 58 32 58C22 58 14 51 14 40C14 32 22 22 32 6Z', 0.55) + P('M22 40C22 46 26 50 30 51', 2),
  // bulwark: a banded shield
  bulwark: K('M12 10C24 14 40 14 52 10V32C52 46 42 54 32 58C22 54 12 46 12 32Z') + P('M12 26H52', 2) + CA(32, 36, 6, 0.7),
  // gloam: a thin moon and one star
  gloam: A('M40 8C24 12 20 30 26 42C32 52 44 56 52 50C36 50 26 38 30 24C32 16 36 10 40 8Z', 0.55) + A('M46 20L48 25L53 27L48 29L46 34L44 29L39 27L44 25Z', 0.8, 2),
  // rime: a six-armed snow crystal
  rime: P('M32 7V57M10 19L54 45M54 19L10 45') + P('M26 12L32 17L38 12M26 52L32 47L38 52', 2) + A('M32 24L39 32L32 40L25 32Z', 0.7, 2),
  // tempest: a bolt
  tempest: A('M38 6L14 36H30L24 58L50 26H34Z', 0.55),
  // vigil: a candle under a halo
  vigil: K('M25 32H39V57H25Z') + drop(32, 28, 20, 0.6) + P('M12 24C12 4 52 4 52 24', 2),
});

// ---------------------------------------------------------------------------------------------
// Statuses — drawn for 13–16 px: solid, single-silhouette shapes
// ---------------------------------------------------------------------------------------------

const D_FLAME = 'M34 4C36 16 50 22 50 38C50 50 42 58 32 58C22 58 14 50 14 38C14 30 18 26 22 20C24 26 26 28 28 28C26 18 28 10 34 4Z';
const D_SHIELD = 'M10 8C24 12 40 12 54 8V30C54 44 44 52 32 58C20 52 10 44 10 30Z';
const D_STAR = 'M28 6L34 24L52 30L34 36L28 56L22 36L6 30L22 24Z';
const D_PLUS = 'M25 8H39V25H56V39H39V56H25V39H8V25H25Z';
const D_CHEVRONS = 'M8 12H20L36 32L20 52H8L24 32ZM30 12H42L58 32L42 52H30L46 32Z';
const D_DROPS =
  'M26 6C34 20 42 28 42 38C42 48 35 54 26 54C17 54 10 48 10 38C10 28 18 20 26 6ZM50 30C54 37 57 41 57 46C57 51 54 54 50 54C46 54 43 51 43 46C43 41 46 37 50 30Z';
const D_SKULL =
  'M32 8C18 8 10 18 10 30C10 38 14 43 20 46V56H44V46C50 43 54 38 54 30C54 18 46 8 32 8ZM24 26A5 5 0 1 0 24 36A5 5 0 1 0 24 26ZM40 26A5 5 0 1 0 40 36A5 5 0 1 0 40 26Z';
const D_FEATHER = 'M52 8C30 8 16 22 14 42L8 56L16 52L22 50C42 48 54 32 52 8Z';

registerIcons('status', {
  poison: F(D_SKULL),
  burn: F(D_FLAME),
  bleed: F(D_DROPS),
  // blind: an eye struck through
  blind: P('M6 32C16 16 48 16 58 32C48 48 16 48 6 32Z', 5) + CF(32, 32, 8) + P('M12 56L52 8', 6),
  // slow: an hourglass
  slow: F('M12 6H52V13H46L36 32L46 51H52V58H12V51H18L28 32L18 13H12Z'),
  // weak: a snapped sword
  weak: F('M26 34L38 30V40H48V47H36V58H28V47H16V40H26ZM30 6L43 10L40 24L27 28Z'),
  // exposed: a shield split in two
  exposed: F('M8 10H27L21 24L29 32L23 44L27 57C17 50 8 42 8 30ZM37 10H56V30C56 42 47 50 37 57L33 44L39 32L31 24Z'),
  // stun: a struck star and its echo
  stun: F(D_STAR + 'M50 38L53 46L60 49L53 52L50 60L47 52L40 49L47 46Z'),
  regen: F(D_PLUS),
  // might: a sword raised
  might: F('M32 4L40 14V40H50V47H36V58H28V47H14V40H24V14Z'),
  barrier: F(D_SHIELD),
  // thorns: a briar stem
  thorns: P('M10 56C24 44 38 30 54 10', 6) + F('M24 46L8 34L30 36ZM34 34L22 16L42 24ZM38 32L56 40L46 22Z'),
  // evade: a feather
  evade: F(D_FEATHER),
  haste: F(D_CHEVRONS),
});

// ---------------------------------------------------------------------------------------------
// Enemy abilities — drawn for ~14 px chips; many share one glyph
// ---------------------------------------------------------------------------------------------

const AB_BITE = F('M10 10H54L48 32L40 16L32 34L24 16L16 32ZM14 56H50L44 40L38 50L32 38L26 50L20 40Z');
const AB_SLAM = F('M18 6H46V36H18Z') + P('M8 47H56', 5) + P('M18 57H26M38 57H46', 4);
const AB_DUST = CF(22, 24, 11) + CF(43, 20, 8) + CF(42, 43, 11) + CF(20, 47, 6);
const AB_WING = F('M8 44C10 22 28 10 56 10C52 20 46 24 40 26C46 28 48 30 50 34C42 38 36 38 30 38C34 42 34 46 34 50C22 52 12 50 8 44Z');
const AB_SNUFF = F('M23 34H41V58H23Z') + P('M32 27C25 21 39 15 32 7', 5);
const AB_DARK = F('M40 6C22 10 14 26 20 42C26 54 42 60 54 52C38 52 28 40 30 24C31 16 35 10 40 6Z');
const AB_CANDLE = F('M23 34H41V58H23Z') + F(dropD(32, 30, 24));
const AB_DROPS = F(D_DROPS);
const AB_BURST = F('M32 4L38 20L52 10L46 26L60 32L46 38L52 54L38 44L32 60L26 44L12 54L18 38L4 32L18 26L12 10L26 20Z');
const AB_PECK = F('M8 12C26 8 42 16 58 44C42 40 28 42 12 36Z');
const AB_WAX = F('M8 8H56V24C56 30 48 30 48 24C48 20 42 20 42 24V46C42 54 32 54 32 46V26C32 22 26 22 26 26V34C26 40 18 40 18 34V24C18 20 8 22 8 16Z');
const AB_LASH = P('M10 56C8 32 30 40 34 26C36 14 46 8 56 12', 5) + F('M18 40L8 30L24 32ZM36 30L48 34L40 20Z');
const AB_LEAF = F('M54 8C30 8 14 18 14 38C14 44 16 48 18 50C36 50 54 36 54 8Z') + P('M8 58L22 42', 5);
const AB_MEND = F(D_PLUS);
const AB_HEX = P('M32 8L56 52H8Z', 5) + CF(32, 38, 7);
const AB_BOOK = F('M30 14C24 10 14 10 6 13V50C14 47 24 47 30 52ZM34 14C40 10 50 10 58 13V50C50 47 40 47 34 52Z');
const AB_SHIELD = F(D_SHIELD);
const AB_SCALES = F('M6 8H30V20C30 30 6 30 6 20ZM34 8H58V20C58 30 34 30 34 20ZM20 34H44V46C44 56 20 56 20 46Z');
const AB_COINS = CF(32, 19, 12) + CF(18, 44, 12) + CF(46, 44, 12);
const AB_DAGGER = R(45, F('M32 2L39 14V40H25V14Z') + P('M18 43H46', 5) + P('M32 46V60', 6));
const AB_CLEAVE = F('M6 54C12 24 34 8 58 8C42 20 30 34 26 56Z');
const AB_SCYTHE = P('M42 58L26 12', 5) + F('M22 12C36 4 50 8 60 24C48 16 38 15 26 20Z');
const AB_FLAME = F(D_FLAME);
const AB_GHOST =
  F('M14 58V28C14 4 50 4 50 28V58L42 50L36 58L32 50L26 58L20 50ZM24 24A4 4 0 1 0 24 32A4 4 0 1 0 24 24ZM40 24A4 4 0 1 0 40 32A4 4 0 1 0 40 24Z');
const AB_HEART = F('M32 56C14 44 6 34 8 22C10 12 24 8 32 20C40 8 54 12 56 22C58 34 50 44 32 56Z');
const D_BELL = 'M32 6C36 6 37 10 36 12C46 16 46 30 48 40L54 48H10L16 40C18 30 18 16 28 12C27 10 28 6 32 6ZM26 52H38C38 60 26 60 26 52Z';
const AB_BELL = F(D_BELL);
const AB_PEAL = R(0, F(D_BELL), 32, 32) + P('M56 14C61 22 61 32 57 40M8 14C3 22 3 32 7 40', 4);
const AB_CHIME = F('M32 22C35 22 36 25 35 27C42 30 42 40 44 46L48 52H16L20 46C22 40 22 30 29 27C28 25 29 22 32 22ZM27 55H37C37 61 27 61 27 55ZM32 4L44 16H20Z');
const AB_CRACKED = F(D_BELL + 'M30 14L36 26L30 34L36 48H32L25 34L31 26L26 14Z');
const AB_CLAWS = F('M18 6C22 24 20 40 10 56C8 40 10 22 18 6ZM34 4C38 24 36 42 26 60C24 42 26 22 34 4ZM50 6C54 24 52 40 42 56C40 40 42 22 50 6Z');
const AB_RUSH = F(D_CHEVRONS);

registerIcons('ability', {
  rat_gnaw: AB_BITE,
  plague_rat_bite: AB_BITE,
  moth_flutter: AB_WING,
  moth_dust: AB_DUST,
  moth_swarm_bites: AB_BITE,
  moth_swarm_dust: AB_DUST,
  wisp_snuff: AB_SNUFF,
  husk_slam: AB_SLAM,
  husk_lurch: AB_RUSH,
  rot_husk_slam: AB_SLAM,
  rot_husk_spores: AB_DROPS,
  rot_husk_burst: AB_BURST,
  crow_peck: AB_PECK,
  tallow_spit: AB_DROPS,
  tallow_sticky: AB_WAX,
  bramble_lash: AB_LASH,
  bramble_regrow: AB_LEAF,
  witch_hex: AB_HEX,
  witch_mend: AB_MEND,
  hound_maul: AB_BITE,
  mimic_lid: AB_SHIELD,
  mimic_snap: AB_BITE,
  mimic_coins: AB_COINS,
  cultist_dagger: AB_DAGGER,
  cultist_litany: AB_BOOK,
  knight_cleave: AB_CLEAVE,
  knight_shield: AB_SHIELD,
  cinder_knight_brand: AB_FLAME,
  cinder_knight_flare: AB_BURST,
  golem_crush: AB_SLAM,
  golem_harden: AB_SHIELD,
  wraith_veil: AB_GHOST,
  wraith_drain: AB_HEART,
  bellringer_toll: AB_BELL,
  bellringer_peal: AB_PEAL,
  bellringer_chime: AB_CHIME,
  bellringer_last_toll: AB_CRACKED,
  broodmother_buffet: AB_WING,
  broodmother_dust: AB_DUST,
  broodmother_scales: AB_SCALES,
  broodmother_frenzy: AB_CLAWS,
  tallowking_crush: AB_SLAM,
  tallowking_decree: AB_FLAME,
  tallowking_shell: AB_SHIELD,
  tallowking_meltdown: AB_WAX,
  snuffer_reap: AB_SCYTHE,
  snuffer_snuff: AB_SNUFF,
  snuffer_dark: AB_DARK,
  snuffer_last_light: AB_CANDLE,
});
