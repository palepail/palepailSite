import { MAP_ROWS, generateMap, reachable } from './map';
import { createRng } from './rng';

describe('generateMap', () => {
  for (let seed = 1; seed <= 30; seed++) {
    it(`builds a connected map ending in one boss (seed ${seed})`, () => {
      const map = generateMap(createRng(seed));
      const byId = new Map(map.nodes.map((n) => [n.id, n]));
      const bosses = map.nodes.filter((n) => n.type === 'boss');
      expect(bosses).toHaveLength(1);
      expect(bosses[0].row).toBe(MAP_ROWS - 1);

      // Every edge goes one row up, to a neighbouring lane, and every room leads to the boss.
      for (const node of map.nodes) {
        if (node.type === 'boss') continue;
        expect(node.next.length).toBeGreaterThan(0);
        for (const id of node.next) {
          const next = byId.get(id)!;
          expect(next.row).toBe(node.row + 1);
          if (next.type !== 'boss') expect(Math.abs(next.lane - node.lane)).toBeLessThanOrEqual(1);
        }
      }

      // No two paths cross between the same rows.
      const edges = map.nodes.flatMap((n) => n.next.map((id) => [n, byId.get(id)!] as const)).filter(([, b]) => b.type !== 'boss');
      for (const [a, b] of edges) {
        for (const [c, d] of edges) {
          if (a.row !== c.row) continue;
          expect((a.lane - c.lane) * (b.lane - d.lane)).toBeGreaterThanOrEqual(0);
        }
      }

      expect(reachable(map, null).every((n) => n.row === 0 && n.type === 'fight')).toBe(true);
      expect(map.nodes.filter((n) => n.row === MAP_ROWS - 2).every((n) => n.type === 'rest')).toBe(true);
      expect(map.nodes.some((n) => n.type === 'shop')).toBe(true);
    });
  }
});
