import { Rng, randomInt, shuffled } from './rng';

export type NodeType = 'fight' | 'elite' | 'event' | 'shop' | 'rest' | 'boss';

export interface MapNode {
  id: string;
  row: number;
  lane: number;
  type: NodeType;
  /** Nodes reachable from this one, on the next row. */
  next: string[];
}

export interface AreaMap {
  rows: number;
  lanes: number;
  nodes: MapNode[];
}

export const MAP_ROWS = 8; // 7 rows to choose through, then the boss
export const MAP_LANES = 5;
const PATHS = 4;

const nodeId = (row: number, lane: number) => `${row}:${lane}`;

/** Two edges between the same pair of rows cross if their lanes swap order. */
const crosses = (a: [number, number], b: [number, number]) => (a[0] - b[0]) * (a[1] - b[1]) < 0;

/**
 * A map in the style of a branching dungeon: a few paths wander up from the bottom row, merging and
 * splitting without crossing, and all of them end at the boss.
 */
export function generateMap(rng: Rng): AreaMap {
  const lastRow = MAP_ROWS - 2;
  const edges = new Map<string, Set<string>>();
  const visited = new Set<string>();
  const starts = shuffled(rng, [0, 1, 2, 3, 4]).slice(0, PATHS);
  for (const start of starts) {
    let lane = start;
    visited.add(nodeId(0, lane));
    for (let row = 0; row < lastRow; row++) {
      const existing = [...edges.entries()]
        .filter(([from]) => from.startsWith(`${row}:`))
        .flatMap(([from, tos]) => [...tos].map((to) => [Number(from.split(':')[1]), Number(to.split(':')[1])] as [number, number]));
      const options = shuffled(rng, [-1, 0, 1])
        .map((step) => lane + step)
        .filter((next) => next >= 0 && next < MAP_LANES)
        .filter((next) => !existing.some((edge) => crosses(edge, [lane, next])));
      const next = options[0] ?? lane;
      const from = nodeId(row, lane);
      const to = nodeId(row + 1, next);
      if (!edges.has(from)) edges.set(from, new Set());
      edges.get(from)!.add(to);
      visited.add(to);
      lane = next;
    }
  }

  const boss = nodeId(MAP_ROWS - 1, Math.floor(MAP_LANES / 2));
  const nodes: MapNode[] = [...visited]
    .map((id) => {
      const [row, lane] = id.split(':').map(Number);
      return { id, row, lane, type: 'fight' as NodeType, next: [...(edges.get(id) ?? [])].sort() };
    })
    .sort((a, b) => a.row - b.row || a.lane - b.lane);
  for (const node of nodes) if (node.row === lastRow) node.next = [boss];
  nodes.push({ id: boss, row: MAP_ROWS - 1, lane: Math.floor(MAP_LANES / 2), type: 'boss', next: [] });

  assignTypes(nodes, rng);
  return { rows: MAP_ROWS, lanes: MAP_LANES, nodes };
}

function assignTypes(nodes: MapNode[], rng: Rng): void {
  const lastRow = MAP_ROWS - 2;
  const parents = new Map<string, MapNode[]>();
  for (const node of nodes) for (const next of node.next) parents.set(next, [...(parents.get(next) ?? []), node]);

  const weighted: [NodeType, number, number][] = [
    // type, weight, earliest row
    ['fight', 45, 0],
    ['event', 24, 1],
    ['elite', 13, 2],
    ['shop', 10, 2],
    ['rest', 8, 3],
  ];
  for (const node of nodes) {
    if (node.type === 'boss') continue;
    if (node.row === 0) continue; // the first room is always a fight
    if (node.row === lastRow) {
      node.type = 'rest'; // a breather before the boss
      continue;
    }
    for (let attempt = 0; attempt < 10; attempt++) {
      const options = weighted.filter(([, , from]) => node.row >= from);
      const total = options.reduce((sum, [, weight]) => sum + weight, 0);
      let roll = randomInt(rng, total);
      const type = options.find(([, weight]) => (roll -= weight) < 0)![0];
      // Specials shouldn't come twice in a row on a path.
      const repeat = type !== 'fight' && type !== 'event' && (parents.get(node.id) ?? []).some((p) => p.type === type);
      node.type = type;
      if (!repeat) break;
      node.type = 'fight';
    }
  }
  // Every area has at least one shop and one elite somewhere in the middle.
  for (const type of ['shop', 'elite'] as NodeType[]) {
    if (nodes.some((n) => n.type === type)) continue;
    const middle = nodes.filter((n) => n.row >= 2 && n.row <= lastRow - 1 && n.type === 'fight');
    if (middle.length) middle[randomInt(rng, middle.length)].type = type;
  }
}

/** Where you can go next: any first-row room at the start, otherwise the rooms joined to yours. */
export function reachable(map: AreaMap, position: string | null): MapNode[] {
  if (!position) return map.nodes.filter((n) => n.row === 0);
  const here = map.nodes.find((n) => n.id === position);
  return map.nodes.filter((n) => here?.next.includes(n.id));
}
