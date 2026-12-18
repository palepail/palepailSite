/**
 * Headless sanity check for the Emberwick figurines.
 *   npx esbuild tools/emberwick/figurine-check.ts --bundle --platform=node --format=esm --outfile="$TEMP/emberwick-fig-check.mjs" && node "$TEMP/emberwick-fig-check.mjs"
 */
import * as THREE from 'three';
import { createFigurine, FIGURINE_KEYS } from '../../src/app/projects/emberwick/art/figurines';
import { disposeMaterials } from '../../src/app/projects/emberwick/art/materials';

const HEROES = new Set(['warden', 'apothecary', 'pyre', 'duelist', 'countess', 'tinker']);
let failures = 0;
const rows: Record<string, string | number>[] = [];

for (const key of FIGURINE_KEYS) {
  const fig = createFigurine(key);
  const errs: string[] = [];
  const fail = (m: string): void => {
    errs.push(m);
    failures++;
  };
  fig.root.updateMatrixWorld(true);
  const bb = new THREE.Box3().setFromObject(fig.root);
  const boss = key.startsWith('boss_');
  const tier = boss ? 'boss' : HEROES.has(key) ? 'hero' : 'enemy';

  let tris = 0;
  let meshes = 0;
  let nan = false;
  fig.root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    meshes++;
    const geo = o.geometry as THREE.BufferGeometry;
    const pos = geo.getAttribute('position');
    tris += (geo.index ? geo.index.count : pos.count) / 3;
    for (let i = 0; i < pos.count; i++) if (!Number.isFinite(pos.getX(i) + pos.getY(i) + pos.getZ(i))) nan = true;
    if (!geo.getAttribute('normal')) fail(`mesh without normals`);
    const unlit = o.material instanceof THREE.MeshBasicMaterial;
    if (!unlit && !o.castShadow) fail('lit mesh with castShadow=false');
    if (o.name === 'base' && !o.receiveShadow) fail('base does not receive shadow');
  });
  if (nan) fail('NaN vertex');

  if (Math.abs(bb.min.y) > 0.01) fail(`min.y ${bb.min.y.toFixed(3)} != 0`);
  if (Math.abs(bb.max.y - fig.height) > fig.height * 0.05) fail(`height claim ${fig.height.toFixed(2)} vs bbox ${bb.max.y.toFixed(2)}`);
  const range = tier === 'boss' ? [2.6, 3.4] : tier === 'hero' ? [1.5, 1.8] : [0.75, 2.0];
  if (fig.height < (range[0] ?? 0) || fig.height > (range[1] ?? 9)) fail(`height ${fig.height.toFixed(2)} outside ${range.join('-')}`);
  const cx = (bb.min.x + bb.max.x) / 2;
  const cz = (bb.min.z + bb.max.z) / 2;
  const tol = Math.max(fig.radius * 0.8, fig.height * 0.25);
  if (Math.abs(cx) > tol || Math.abs(cz) > tol) fail(`off-centre x ${cx.toFixed(2)} z ${cz.toFixed(2)}`);
  // the base itself must be centred and of the claimed radius
  const baseBB = new THREE.Box3();
  fig.root.children.forEach((c) => c.name === 'base' && baseBB.expandByObject(c));
  if (Math.abs(baseBB.max.x - fig.radius) > fig.radius * 0.03 || Math.abs(baseBB.min.x + fig.radius) > fig.radius * 0.03) fail(`base radius ${baseBB.max.x.toFixed(2)} vs ${fig.radius}`);
  // nothing may sink through the table or below the top of the base outside its footprint
  const bodyBB = new THREE.Box3().setFromObject(fig.body);
  if (bodyBB.min.y < -0.001) fail(`body below table ${bodyBB.min.y.toFixed(3)}`);

  if (tris > (boss ? 14000 : 6000)) fail(`tris ${tris}`);
  if (meshes > 35) fail(`meshes ${meshes}`);
  if (fig.body.parent !== fig.root) fail('body not child of root');

  const isDesc = (o: THREE.Object3D): boolean => {
    for (let p: THREE.Object3D | null = o; p; p = p.parent) if (p === fig.body) return true;
    return false;
  };
  const named: [string, THREE.Object3D | undefined][] = [
    ['head', fig.parts.head],
    ['weapon', fig.parts.weapon],
    ['offhand', fig.parts.offhand],
    ...(fig.parts.wings ?? []).map((w, i): [string, THREE.Object3D] => [`wing${i}`, w]),
    ...(fig.parts.flames ?? []).map((w, i): [string, THREE.Object3D] => [`flame${i}`, w]),
    ...(fig.parts.floaty ?? []).map((w, i): [string, THREE.Object3D] => [`floaty${i}`, w]),
  ];
  for (const [n, o] of named) {
    if (!o) continue;
    if (!isDesc(o) || o === fig.body) fail(`part ${n} not a descendant of body`);
    if (o.rotation.x || o.rotation.y || o.rotation.z || o.scale.x !== 1) fail(`part ${n} not at identity rotation/scale`);
    let has = false;
    o.traverse((c) => (has ||= c instanceof THREE.Mesh));
    if (!has) fail(`part ${n} has no geometry`);
  }
  if (fig.lantern) {
    const l = fig.lantern.position;
    if (!bb.clone().expandByScalar(0.05).containsPoint(l)) fail(`lantern outside bbox ${l.toArray().map((v) => v.toFixed(2))}`);
  }

  rows.push({
    key,
    h: +fig.height.toFixed(2),
    r: fig.radius,
    tris,
    meshes,
    x: `${bb.min.x.toFixed(2)}..${bb.max.x.toFixed(2)}`,
    z: `${bb.min.z.toFixed(2)}..${bb.max.z.toFixed(2)}`,
    parts: [fig.parts.head && 'head', fig.parts.weapon && 'weapon', fig.parts.offhand && 'offhand', fig.parts.wings && `wings${fig.parts.wings.length}`, fig.parts.flames && `flames${fig.parts.flames.length}`, fig.parts.floaty && `floaty${fig.parts.floaty.length}`].filter(Boolean).join(' '),
    lantern: fig.lantern ? `${fig.lantern.position.toArray().map((v) => v.toFixed(2)).join(',')} i${fig.lantern.intensity}` : '',
    errs: errs.join('; '),
  });
  fig.dispose();
}
disposeMaterials();
console.table(rows);
if (FIGURINE_KEYS.length !== 24 || new Set(FIGURINE_KEYS).size !== 24) {
  console.error('expected 24 unique keys');
  failures++;
}
console.log(failures ? `FAILED: ${failures} problem(s)` : 'OK: all figurines pass');
process.exit(failures ? 1 : 0);
