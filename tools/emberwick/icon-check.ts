/**
 * Emberwick icon check: every content id has a hand-drawn icon, the markup is safe and
 * well-formed, geometry stays on the 64×64 tile; optionally writes a contact sheet.
 *
 *   npx esbuild tools/emberwick/icon-check.ts --bundle --platform=node --format=esm \
 *     --outfile="$TEMP/emberwick-icon-check.mjs" && node "$TEMP/emberwick-icon-check.mjs" "$TEMP/emberwick-icons.html"
 */
import { writeFileSync } from 'node:fs';
import { BOONS, ENEMIES, ITEMS, SETS } from '../../src/app/projects/emberwick/core/content/index';
import { STATUS_IDS, STATUS_INFO } from '../../src/app/projects/emberwick/core/types';
import { hasIcon, iconSvg, type IconKind } from '../../src/app/projects/emberwick/art/icons';
import '../../src/app/projects/emberwick/art/icon-data';

declare const process: { exitCode?: number; argv: string[] };

const LO = -2;
const HI = 66;
const FORBIDDEN: [string, RegExp][] = [
  ['<script', /<script/i],
  ['event attribute', /[\s"']on[a-z]+\s*=/i],
  ['href', /href/i],
  ['url(', /url\(/i],
  ['<style', /<style/i],
  ['style attribute', /\sstyle\s*=/i],
  ['<text', /<text/i],
  ['foreignObject', /foreignObject/i],
  ['id attribute', /\sid\s*=/i],
  ['filter', /filter/i],
  ['gradient', /gradient/i],
];
const TAGS = new Set(['svg', 'path', 'circle', 'ellipse', 'rect', 'line', 'polyline', 'polygon', 'g']);
const ATTRS = new Set([
  'xmlns', 'viewBox', 'd', 'cx', 'cy', 'r', 'rx', 'ry', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'width', 'height', 'points',
  'fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-linecap', 'stroke-linejoin',
  'stroke-dasharray', 'opacity', 'transform',
]);

type Mat = [number, number, number, number, number, number]; // a b c d e f
const IDENT: Mat = [1, 0, 0, 1, 0, 0];
const mul = (m: Mat, k: Mat): Mat => [
  m[0] * k[0] + m[2] * k[1],
  m[1] * k[0] + m[3] * k[1],
  m[0] * k[2] + m[2] * k[3],
  m[1] * k[2] + m[3] * k[3],
  m[0] * k[4] + m[2] * k[5] + m[4],
  m[1] * k[4] + m[3] * k[5] + m[5],
];

function parseTransform(t: string, err: (m: string) => void): Mat {
  const m = /^rotate\(\s*(-?[\d.]+)[\s,]+(-?[\d.]+)[\s,]+(-?[\d.]+)\s*\)$/.exec(t.trim());
  if (!m) {
    err(`unsupported transform "${t}" (only rotate(a cx cy))`);
    return IDENT;
  }
  const a = (Number(m[1]) * Math.PI) / 180;
  const cx = Number(m[2]);
  const cy = Number(m[3]);
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  return [cos, sin, -sin, cos, cx - cos * cx + sin * cy, cy - sin * cx - cos * cy];
}

const ARGC: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };

/** Parses path data; returns absolute points (incl. control points) or reports errors. */
function pathPoints(d: string, err: (m: string) => void): [number, number][] {
  const pts: [number, number][] = [];
  const tokens = d.match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?/g) ?? [];
  if (tokens.join('').length !== d.replace(/[\s,]/g, '').length) err(`path has junk characters: "${d.slice(0, 40)}"`);
  let i = 0;
  let x = 0;
  let y = 0;
  let sx = 0;
  let sy = 0;
  let first = true;
  while (i < tokens.length) {
    const cmd = tokens[i++];
    const up = cmd.toUpperCase();
    const rel = cmd !== up;
    const argc = ARGC[up];
    if (argc === undefined) {
      err(`unknown path command "${cmd}"`);
      return pts;
    }
    if (first && up !== 'M') err('path does not start with M');
    first = false;
    if (argc === 0) {
      x = sx;
      y = sy;
      continue;
    }
    let groups = 0;
    while (i < tokens.length && !/^[a-zA-Z]$/.test(tokens[i])) {
      const a = tokens.slice(i, i + argc).map(Number);
      if (a.length < argc || a.some((v) => Number.isNaN(v)) || tokens.slice(i, i + argc).some((t) => /^[a-zA-Z]$/.test(t))) {
        err(`path command ${cmd} has a short argument group in "${d.slice(0, 40)}"`);
        return pts;
      }
      i += argc;
      groups++;
      const bx = rel ? x : 0;
      const by = rel ? y : 0;
      if (up === 'H') x = bx + a[0];
      else if (up === 'V') y = by + a[0];
      else if (up === 'A') {
        if (a[0] <= 0 || a[1] <= 0 || a[0] > 40 || a[1] > 40) err(`arc radius out of range in "${d.slice(0, 40)}"`);
        if ((a[3] !== 0 && a[3] !== 1) || (a[4] !== 0 && a[4] !== 1)) err(`arc flags must be 0/1 in "${d.slice(0, 40)}"`);
        x = bx + a[5];
        y = by + a[6];
      } else {
        for (let k = 0; k + 1 < argc; k += 2) pts.push([bx + a[k], by + a[k + 1]]);
        x = bx + a[argc - 2];
        y = by + a[argc - 1];
      }
      pts.push([x, y]);
      if (up === 'M' && groups === 1) {
        sx = x;
        sy = y;
      }
    }
    if (groups === 0) err(`path command ${cmd} has no arguments in "${d.slice(0, 40)}"`);
  }
  return pts;
}

interface Report {
  errors: string[];
  elements: number;
}

function checkSvg(svg: string): Report {
  const errors: string[] = [];
  const err = (m: string) => errors.push(m);
  for (const [name, re] of FORBIDDEN) if (re.test(svg)) err(`forbidden: ${name}`);

  const tagRe = /<(\/?)([A-Za-z][\w-]*)((?:\s+[\w:-]+="[^"]*")*)\s*(\/?)>/g;
  const stack: { tag: string; mat: Mat }[] = [];
  let last = 0;
  let elements = 0;
  let m: RegExpExecArray | null;
  const inRange = (px: number, py: number, mat: Mat, what: string) => {
    const tx = mat[0] * px + mat[2] * py + mat[4];
    const ty = mat[1] * px + mat[3] * py + mat[5];
    if (!(tx >= LO && tx <= HI && ty >= LO && ty <= HI)) err(`${what}: point (${px},${py}) lands at (${tx.toFixed(1)},${ty.toFixed(1)}), off the tile`);
  };
  while ((m = tagRe.exec(svg))) {
    if (svg.slice(last, m.index).trim()) err(`stray text between tags: "${svg.slice(last, m.index).trim().slice(0, 30)}"`);
    last = m.index + m[0].length;
    const [, closing, tag, attrText, selfClose] = m;
    if (!TAGS.has(tag)) err(`tag <${tag}> not allowed`);
    if (closing) {
      const top = stack.pop();
      if (!top || top.tag !== tag) err(`</${tag}> closes ${top ? `<${top.tag}>` : 'nothing'}`);
      continue;
    }
    const attrs: Record<string, string> = {};
    for (const a of attrText.matchAll(/([\w:-]+)="([^"]*)"/g)) {
      if (!ATTRS.has(a[1])) err(`attribute ${a[1]} not allowed on <${tag}>`);
      if (a[1] in attrs) err(`duplicate attribute ${a[1]} on <${tag}>`);
      attrs[a[1]] = a[2];
    }
    const parent = stack.length ? stack[stack.length - 1].mat : IDENT;
    const mat = attrs['transform'] ? mul(parent, parseTransform(attrs['transform'], err)) : parent;
    if (tag !== 'svg' && tag !== 'g') {
      elements++;
      if (!selfClose) err(`<${tag}> must be self-closed`);
    }
    const num = (k: string, d = 0) => {
      if (!(k in attrs)) return d;
      const v = Number(attrs[k]);
      if (Number.isNaN(v)) err(`${k}="${attrs[k]}" is not a number`);
      return v;
    };
    if ('stroke-width' in attrs && num('stroke-width') < 2) err(`stroke-width ${attrs['stroke-width']} < 2`);
    for (const k of ['fill-opacity', 'stroke-opacity', 'opacity']) if (k in attrs && !(num(k) > 0 && num(k) <= 1)) err(`${k} out of range`);
    if (tag === 'path') {
      if (!attrs['d']) err('path without d');
      else for (const [px, py] of pathPoints(attrs['d'], err)) inRange(px, py, mat, 'path');
    } else if (tag === 'circle' || tag === 'ellipse') {
      const rx = tag === 'circle' ? num('r') : num('rx');
      const ry = tag === 'circle' ? num('r') : num('ry');
      if (!(rx > 0 && ry > 0)) err(`${tag} without radius`);
      const cx = num('cx');
      const cy = num('cy');
      // Conservative for rotated ellipses: test the axis-aligned extremes of the bounding circle.
      const r = Math.max(rx, ry);
      const rot = mat !== IDENT && tag === 'ellipse';
      inRange(cx - (rot ? r : rx), cy, mat, tag);
      inRange(cx + (rot ? r : rx), cy, mat, tag);
      inRange(cx, cy - (rot ? r : ry), mat, tag);
      inRange(cx, cy + (rot ? r : ry), mat, tag);
    } else if (tag === 'rect') {
      const x = num('x');
      const y = num('y');
      for (const [px, py] of [[x, y], [x + num('width'), y], [x, y + num('height')], [x + num('width'), y + num('height')]]) inRange(px, py, mat, tag);
    } else if (tag === 'line') {
      inRange(num('x1'), num('y1'), mat, tag);
      inRange(num('x2'), num('y2'), mat, tag);
    } else if (tag === 'polyline' || tag === 'polygon') {
      const v = (attrs['points'] ?? '').trim().split(/[\s,]+/).map(Number);
      if (v.length < 4 || v.length % 2 || v.some((q) => Number.isNaN(q))) err(`${tag} has bad points`);
      else for (let k = 0; k < v.length; k += 2) inRange(v[k], v[k + 1], mat, tag);
    }
    if (!selfClose) stack.push({ tag, mat });
  }
  if (svg.slice(last).trim()) err(`trailing junk: "${svg.slice(last).trim().slice(0, 30)}"`);
  if (stack.length) err(`unclosed <${stack[stack.length - 1].tag}>`);
  if (elements === 0) err('icon draws nothing');
  return { errors, elements };
}

// ---------------------------------------------------------------------------------------------

interface Entry {
  kind: IconKind;
  id: string;
  label: string;
  accent: string;
  color?: string;
  note?: string;
}

const setColor = (id: string | undefined) => SETS.find((s) => s.id === id)?.color;
const entries: Entry[] = [
  ...ITEMS.map((it): Entry => ({ kind: 'item', id: it.id, label: it.name, accent: setColor(it.sets[0]) ?? '#b8a98a', note: `${it.rarity} ${it.kind}` })),
  ...BOONS.map((b): Entry => ({ kind: 'boon', id: b.id, label: b.name, accent: '#e8a13c' })),
  ...SETS.map((s): Entry => ({ kind: 'set', id: s.id, label: s.name, accent: s.color })),
  ...STATUS_IDS.map((s): Entry => ({ kind: 'status', id: s, label: STATUS_INFO[s].name, accent: STATUS_INFO[s].color, color: STATUS_INFO[s].color })),
  ...ENEMIES.flatMap((e) => e.abilities.map((a): Entry => ({ kind: 'ability', id: a.id, label: a.name, accent: '#e8a13c', note: e.name }))),
  { kind: 'ui', id: 'hero', label: 'Hero', accent: '#e8a13c' },
];

const problems: string[] = [];
const counts: Record<string, number> = {};
const bytes: Record<string, number> = {};
const elementRange: Record<string, [number, number]> = {};
const seen = new Set<string>();
for (const e of entries) {
  const key = `${e.kind}:${e.id}`;
  if (seen.has(key)) problems.push(`${key}: duplicate id in content`);
  seen.add(key);
  if (!hasIcon(e.kind, e.id)) {
    problems.push(`${key}: no icon registered`);
    continue;
  }
  const svg = iconSvg(e.kind, e.id);
  const rep = checkSvg(svg);
  for (const p of rep.errors) problems.push(`${key}: ${p}`);
  counts[e.kind] = (counts[e.kind] ?? 0) + 1;
  bytes[e.kind] = (bytes[e.kind] ?? 0) + svg.length;
  const r = elementRange[e.kind] ?? [Infinity, 0];
  elementRange[e.kind] = [Math.min(r[0], rep.elements), Math.max(r[1], rep.elements)];
}

console.log('Emberwick icon check');
let total = 0;
for (const k of Object.keys(counts)) {
  total += bytes[k];
  console.log(`  ${k.padEnd(8)} ${String(counts[k]).padStart(3)} icons  ${String(bytes[k]).padStart(6)} bytes rendered  elements ${elementRange[k][0]}–${elementRange[k][1]}`);
}
console.log(`  total    ${String(seen.size).padStart(3)} ids    ${String(total).padStart(6)} bytes rendered`);

const out = process.argv[2];
if (out) {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const kinds: IconKind[] = ['item', 'boon', 'set', 'status', 'ability', 'ui'];
  const cell = (e: Entry) => {
    const svg = hasIcon(e.kind, e.id) ? iconSvg(e.kind, e.id) : '<b>MISSING</b>';
    const small = e.kind === 'ability' ? 14 : e.kind === 'status' ? 13 : 16;
    return `<figure style="--accent:${e.accent};${e.color ? `color:${e.color};` : ''}"><div class="row"><span class="big">${svg}</span><span class="chip"><span style="width:${small}px;height:${small}px">${svg}</span></span></div><figcaption><b>${esc(e.label)}</b><br>${esc(e.id)}${e.note ? `<br><i>${esc(e.note)}</i>` : ''}</figcaption></figure>`;
  };
  const html = `<!doctype html><meta charset="utf-8"><title>Emberwick icons</title><style>
body{background:#16120f;color:#e9dfc9;font:12px/1.3 Georgia,serif;margin:24px}
h2{font-weight:normal;letter-spacing:.08em;text-transform:uppercase;border-bottom:1px solid #3a2f25;padding-bottom:4px;margin-top:32px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(132px,1fr));gap:10px}
figure{margin:0;padding:8px;background:#211a15;border:1px solid #33281f;border-radius:4px}
.row{display:flex;align-items:center;gap:12px;height:52px}
.big{width:48px;height:48px;display:block}
.chip{width:22px;height:22px;display:grid;place-items:center;background:#16120f;border:1px solid #4a3c2e;border-radius:50%}
.chip span{display:block}
svg{width:100%;height:100%;display:block}
figcaption{color:#b8a98a;margin-top:6px;font-size:11px;overflow-wrap:anywhere}figcaption b{color:#e9dfc9;font-weight:normal}
</style><h1>Emberwick icons — ${seen.size} ids${problems.length ? `, ${problems.length} PROBLEMS` : ''}</h1>
${kinds.map((k) => `<h2>${k} (${entries.filter((e) => e.kind === k).length})</h2><div class="grid">${entries.filter((e) => e.kind === k).map(cell).join('')}</div>`).join('\n')}
`;
  writeFileSync(out, html);
  console.log(`  contact sheet: ${out} (${html.length} bytes)`);
}

if (problems.length) {
  console.log(`\n${problems.length} problem(s):`);
  for (const p of problems) console.log(`  - ${p}`);
  process.exitCode = 1;
} else {
  console.log('\nOK — every id has an icon; markup is clean, well-formed and on the tile.');
}
