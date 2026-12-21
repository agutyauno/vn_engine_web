import { describe, it, expect } from 'vitest';
import type {
  Instruction,
  RouteMap,
  RouteMapEdge,
  RouteMapEdgeKind,
  RouteMapNode,
  ScriptFile,
} from '@vn-engine/shared-types';
import { Compiler, buildRouteMap } from '@vn-engine/dsl-compiler';
import { layoutRouteMap, routeStructureKey } from '../src/core/services/routeLayout';
import type { RouteLayout, RouteLayoutBox } from '../src/core/services/routeLayout';

// Task: docs/tasks/TASK-route-map-ui.md, Phase E (route map layout), TC-25 and TC-26.

const NODE_WIDTH = 190;
const NODE_HEIGHT = 60;
const EPS = 1e-6;

// ---------- Fixture for TC-25: three files, a return edge, an upward edge, unreachable scenes ----------

const MAIN_VNS = `define flag = false

scene prologue {
  "start"
  call .sub
  choice {
    "Left": goto hub
    "Right": goto side
  }
  scene .sub {
    "in sub"
    return
  }
}

scene side {
  "side"
  goto hub
}

scene unused {
  "never"
  goto side
}
`;

// Only unreachable scenes; sits between main and chapter in bytecode order.
// Nine scenes give three rows (4 + 4 + 1); orphan_c -> orphan_i skips the middle row.
const EXTRA_VNS = `scene orphan_a {
  "a"
  goto orphan_b
}

scene orphan_b {
  end
}

scene orphan_c {
  "c"
  goto orphan_i
}

scene orphan_d {
  end
}

scene orphan_e {
  end
}

scene orphan_f {
  end
}

scene orphan_g {
  end
}

scene orphan_h {
  end
}

scene orphan_i {
  end
}
`;

// hub -> prologue goes back up to the entry file.
const CHAPTER_VNS = `scene hub {
  if flag {
    goto prologue
  } else {
    goto finale
  }
}

scene finale {
  "bye"
  end
}
`;

/** Edge between two nodes on the same row (orphan_a and orphan_b share the first row of f-extra). */
const SAME_ROW_EDGE = 'orphan_a|goto|orphan_b|0';
/** Downward edge in f-extra from the first row to the third row, skipping the second. */
const SKIP_ROW_EDGE = 'orphan_c|goto|orphan_i|0';

function compileFixture(): Instruction[] {
  const scriptFiles: ScriptFile[] = [
    { id: 'f-main', name: 'main.vns', content: MAIN_VNS },
    { id: 'f-extra', name: 'extra.vns', content: EXTRA_VNS },
    { id: 'f-chapter', name: 'chapter.vns', content: CHAPTER_VNS },
  ].map((f, order) => ({ ...f, order, version: 1 }));
  const result = new Compiler().compile(scriptFiles);
  expect(result.errors).toBeUndefined();
  expect(result.success).toBe(true);
  const program = result.program;
  if (!program) throw new Error('expected a compiled program');
  return program;
}

function fixtureMap(): RouteMap {
  const map = buildRouteMap(compileFixture());
  // Guard the fixture itself so layout failures are not fixture drift.
  expect(map.entryScene).toBe('prologue');
  expect(map.nodes.map(n => [n.name, n.fileId, n.reachable])).toEqual([
    ['prologue', 'f-main', true],
    ['prologue.sub', 'f-main', true],
    ['side', 'f-main', true],
    ['unused', 'f-main', false],
    ['orphan_a', 'f-extra', false],
    ['orphan_b', 'f-extra', false],
    ['orphan_c', 'f-extra', false],
    ['orphan_d', 'f-extra', false],
    ['orphan_e', 'f-extra', false],
    ['orphan_f', 'f-extra', false],
    ['orphan_g', 'f-extra', false],
    ['orphan_h', 'f-extra', false],
    ['orphan_i', 'f-extra', false],
    ['hub', 'f-chapter', true],
    ['finale', 'f-chapter', true],
  ]);
  const ids = map.edges.map(e => e.id);
  expect(ids).toContain('prologue.sub|return|prologue|0');
  expect(ids).toContain('hub|if|prologue|0');
  expect(ids).toContain('prologue|call|prologue.sub|0');
  expect(ids).toContain(SAME_ROW_EDGE);
  expect(ids).toContain(SKIP_ROW_EDGE);
  return map;
}

// ---------- Geometry helpers ----------

function overlaps(a: RouteLayoutBox, b: RouteLayoutBox): boolean {
  return (
    a.x < b.x + b.width - EPS &&
    b.x < a.x + a.width - EPS &&
    a.y < b.y + b.height - EPS &&
    b.y < a.y + a.height - EPS
  );
}

function contains(outer: RouteLayoutBox, inner: RouteLayoutBox): boolean {
  return (
    inner.x >= outer.x - EPS &&
    inner.y >= outer.y - EPS &&
    inner.x + inner.width <= outer.x + outer.width + EPS &&
    inner.y + inner.height <= outer.y + outer.height + EPS
  );
}

function onBorder(point: [number, number], box: RouteLayoutBox): boolean {
  const [px, py] = point;
  const insideX = px >= box.x - EPS && px <= box.x + box.width + EPS;
  const insideY = py >= box.y - EPS && py <= box.y + box.height + EPS;
  if (!insideX || !insideY) return false;
  return (
    Math.abs(px - box.x) <= EPS ||
    Math.abs(px - (box.x + box.width)) <= EPS ||
    Math.abs(py - box.y) <= EPS ||
    Math.abs(py - (box.y + box.height)) <= EPS
  );
}

type Point = [number, number];

/** True when the segment p-q (horizontal or vertical) passes through the strict interior of box. */
function segmentEntersInterior(p: Point, q: Point, box: RouteLayoutBox): boolean {
  const left = box.x;
  const right = box.x + box.width;
  const top = box.y;
  const bottom = box.y + box.height;
  if (Math.abs(p[1] - q[1]) <= EPS) {
    // Horizontal: y strictly inside, and the x range overlaps the interior with positive length.
    const y = p[1];
    if (y <= top + EPS || y >= bottom - EPS) return false;
    const lo = Math.max(Math.min(p[0], q[0]), left);
    const hi = Math.min(Math.max(p[0], q[0]), right);
    return hi - lo > EPS;
  }
  // Vertical.
  const x = p[0];
  if (x <= left + EPS || x >= right - EPS) return false;
  const lo = Math.max(Math.min(p[1], q[1]), top);
  const hi = Math.min(Math.max(p[1], q[1]), bottom);
  return hi - lo > EPS;
}

/** True when two orthogonal segments lie on the same line and share a stretch of positive length. */
function segmentsOverlap(a: [Point, Point], b: [Point, Point]): boolean {
  const aHorizontal = Math.abs(a[0][1] - a[1][1]) <= EPS;
  const bHorizontal = Math.abs(b[0][1] - b[1][1]) <= EPS;
  const aVertical = Math.abs(a[0][0] - a[1][0]) <= EPS;
  const bVertical = Math.abs(b[0][0] - b[1][0]) <= EPS;
  const sharedStretch = (axis: 0 | 1): boolean => {
    const lo = Math.max(Math.min(a[0][axis], a[1][axis]), Math.min(b[0][axis], b[1][axis]));
    const hi = Math.min(Math.max(a[0][axis], a[1][axis]), Math.max(b[0][axis], b[1][axis]));
    return hi - lo > EPS;
  };
  if (aHorizontal && bHorizontal && !(aVertical || bVertical)) {
    return Math.abs(a[0][1] - b[0][1]) <= EPS && sharedStretch(0);
  }
  if (aVertical && bVertical && !(aHorizontal || bHorizontal)) {
    return Math.abs(a[0][0] - b[0][0]) <= EPS && sharedStretch(1);
  }
  return false;
}

function nodeBox(layout: RouteLayout, name: string): RouteLayoutBox {
  const box = layout.nodes[name];
  if (!box) throw new Error(`no box for node ${name}`);
  return box;
}

function clusterOf(layout: RouteLayout, fileId: string): RouteLayoutBox & { fileId: string } {
  const cluster = layout.clusters.find(c => c.fileId === fileId);
  if (!cluster) throw new Error(`no cluster for file ${fileId}`);
  return cluster;
}

function clustersTopToBottom(layout: RouteLayout): string[] {
  return [...layout.clusters].sort((a, b) => a.y - b.y).map(c => c.fileId);
}

/** AC-05 invariants that hold for any map. Returns nothing; fails through expect. */
function expectLayoutInvariants(map: RouteMap, layout: RouteLayout): void {
  // Every node has a box of the documented size.
  for (const node of map.nodes) {
    const box = nodeBox(layout, node.name);
    expect(box.width).toBe(NODE_WIDTH);
    expect(box.height).toBe(NODE_HEIGHT);
  }
  expect(Object.keys(layout.nodes).sort()).toEqual(map.nodes.map(n => n.name).sort());

  // One cluster per fileId that has nodes.
  const fileIds = [...new Set(map.nodes.map(n => n.fileId))].sort();
  expect(layout.clusters.map(c => c.fileId).sort()).toEqual(fileIds);

  // Each node sits fully inside its own file's cluster.
  for (const node of map.nodes) {
    const box = nodeBox(layout, node.name);
    if (!contains(clusterOf(layout, node.fileId), box)) {
      throw new Error(`node ${node.name} is outside the cluster of ${node.fileId}`);
    }
  }

  // No two nodes overlap.
  for (let i = 0; i < map.nodes.length; i++) {
    for (let j = i + 1; j < map.nodes.length; j++) {
      const a = map.nodes[i];
      const b = map.nodes[j];
      if (!a || !b) continue;
      if (overlaps(nodeBox(layout, a.name), nodeBox(layout, b.name))) {
        throw new Error(`nodes ${a.name} and ${b.name} overlap`);
      }
    }
  }

  // No two clusters overlap; clusters are stacked vertically and left-aligned.
  for (let i = 0; i < layout.clusters.length; i++) {
    for (let j = i + 1; j < layout.clusters.length; j++) {
      const a = layout.clusters[i];
      const b = layout.clusters[j];
      if (!a || !b) continue;
      if (overlaps(a, b)) throw new Error(`clusters ${a.fileId} and ${b.fileId} overlap`);
    }
  }
  const firstCluster = layout.clusters[0];
  for (const cluster of layout.clusters) {
    expect(cluster.x).toBe(firstCluster?.x);
  }

  // The whole drawing fits in width x height.
  for (const cluster of layout.clusters) {
    expect(cluster.x).toBeGreaterThanOrEqual(0);
    expect(cluster.y).toBeGreaterThanOrEqual(0);
    expect(cluster.x + cluster.width).toBeLessThanOrEqual(layout.width + EPS);
    expect(cluster.y + cluster.height).toBeLessThanOrEqual(layout.height + EPS);
  }

  // Every edge is an orthogonal polyline from the source border to the target border.
  expect(Object.keys(layout.edges).sort()).toEqual(map.edges.map(e => e.id).sort());
  for (const edge of map.edges) {
    const routed = layout.edges[edge.id];
    if (!routed) throw new Error(`no route for edge ${edge.id}`);
    const { points } = routed;
    expect(points.length).toBeGreaterThanOrEqual(2);
    for (let k = 1; k < points.length; k++) {
      const p = points[k - 1];
      const q = points[k];
      if (!p || !q) continue;
      const horizontal = Math.abs(p[1] - q[1]) <= EPS;
      const vertical = Math.abs(p[0] - q[0]) <= EPS;
      if (!horizontal && !vertical) {
        throw new Error(`edge ${edge.id} has a diagonal segment ${JSON.stringify([p, q])}`);
      }
    }
    const first = points[0];
    const last = points[points.length - 1];
    if (!first || !last) throw new Error(`edge ${edge.id} has no endpoints`);
    if (!onBorder(first, nodeBox(layout, edge.from))) {
      throw new Error(`edge ${edge.id} does not start on the border of ${edge.from}`);
    }
    if (!onBorder(last, nodeBox(layout, edge.to))) {
      throw new Error(`edge ${edge.id} does not end on the border of ${edge.to}`);
    }
  }

  // No segment of any edge enters the interior of any node (source and target included;
  // touching a border is fine), and no two segments of one edge overlap along a positive length.
  const boxes = map.nodes.map(n => [n.name, nodeBox(layout, n.name)] as const);
  for (const edge of map.edges) {
    const routed = layout.edges[edge.id];
    if (!routed) continue;
    const segments: Array<[Point, Point]> = [];
    for (let k = 1; k < routed.points.length; k++) {
      const p = routed.points[k - 1];
      const q = routed.points[k];
      if (!p || !q) continue;
      segments.push([p, q]);
    }
    for (const [p, q] of segments) {
      for (const [name, box] of boxes) {
        if (segmentEntersInterior(p, q, box)) {
          throw new Error(
            `edge ${edge.id} segment ${JSON.stringify([p, q])} enters the interior of ${name}`,
          );
        }
      }
    }
    for (let i = 0; i < segments.length; i++) {
      for (let j = i + 1; j < segments.length; j++) {
        const a = segments[i];
        const b = segments[j];
        if (!a || !b) continue;
        if (segmentsOverlap(a, b)) {
          throw new Error(
            `edge ${edge.id} has overlapping segments ${JSON.stringify(a)} and ${JSON.stringify(b)}`,
          );
        }
      }
    }
  }
}

// ---------- Synthetic map for TC-26: 500 nodes, 800 edges, 20 files ----------

const LARGE_NODES = 500;
const LARGE_EDGES = 800;
const LARGE_FILES = 20;
const LARGE_UNREACHABLE = 10;

function makeLargeMap(): RouteMap {
  let seed = 20261221;
  const rand = (): number => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  const randInt = (lo: number, hi: number): number => lo + Math.floor(rand() * (hi - lo + 1));

  const perFile = LARGE_NODES / LARGE_FILES;
  const name = (i: number): string => `s${i}`;
  const counters = new Map<string, number>();
  const edges: RouteMapEdge[] = [];
  const addEdge = (from: number, to: number, kind: RouteMapEdgeKind): void => {
    const base = `${name(from)}|${kind}|${name(to)}`;
    const n = counters.get(base) ?? 0;
    counters.set(base, n + 1);
    const edge: RouteMapEdge = {
      id: `${base}|${n}`,
      from: name(from),
      to: name(to),
      kind,
      branchCost: kind === 'choice' || kind === 'if' ? 1 : 0,
      sourceIndex: from * 10 + 1 + n,
      pinnable: kind !== 'return',
    };
    if (kind === 'choice') {
      edge.label = `Option ${to}`;
      edge.optionIndex = n;
      edge.action = 'goto';
    }
    if (kind === 'if') edge.label = `if x > ${to}`;
    edges.push(edge);
  };

  const lastReachable = LARGE_NODES - LARGE_UNREACHABLE - 1;
  // Spine keeps 0..lastReachable reachable from the entry.
  for (let i = 0; i < lastReachable; i++) addEdge(i, i + 1, 'goto');
  // Unreachable tail: edges among themselves only.
  for (let i = lastReachable + 1; i < LARGE_NODES - 1; i++) addEdge(i, i + 1, 'goto');
  // Calls with their return edges.
  for (let c = 0; c < 30; c++) {
    const from = randInt(0, lastReachable - 5);
    const to = from + randInt(1, 4);
    addEdge(from, to, 'call');
    addEdge(to, from, 'return');
  }
  // A few next edges.
  for (let c = 0; c < 15; c++) {
    const from = randInt(0, lastReachable - 1);
    addEdge(from, from + 1, 'next');
  }
  // Back edges (go up, often across files).
  for (let c = 0; c < 40; c++) {
    const from = randInt(30, lastReachable);
    addEdge(from, randInt(0, from - 1), 'choice');
  }
  // Fill with short forward branches like a typical VN.
  while (edges.length < LARGE_EDGES) {
    const from = randInt(0, lastReachable - 5);
    addEdge(from, from + randInt(1, 4), rand() < 0.5 ? 'choice' : 'if');
  }

  // reachable: same rule as buildRouteMap (no return; next only from a normally reached scene).
  const normal = new Set<string>();
  const viaCall = new Set<string>();
  const queue: Array<[string, 'normal' | 'call']> = [[name(0), 'normal']];
  normal.add(name(0));
  while (queue.length > 0) {
    const item = queue.shift();
    if (!item) break;
    const [scene, mode] = item;
    for (const edge of edges) {
      if (edge.from !== scene || edge.kind === 'return') continue;
      if (edge.kind === 'next' && mode !== 'normal') continue;
      const callLike = edge.kind === 'call' || (edge.kind === 'choice' && edge.action === 'call');
      if (callLike) {
        if (!normal.has(edge.to) && !viaCall.has(edge.to)) {
          viaCall.add(edge.to);
          queue.push([edge.to, 'call']);
        }
      } else if (!normal.has(edge.to)) {
        normal.add(edge.to);
        queue.push([edge.to, 'normal']);
      }
    }
  }

  const nodes: RouteMapNode[] = [];
  for (let i = 0; i < LARGE_NODES; i++) {
    nodes.push({
      name: name(i),
      displayName: name(i),
      fileId: `file-${String(Math.floor(i / perFile)).padStart(2, '0')}`,
      line: (i % perFile) * 6 + 1,
      sceneIndex: i * 10,
      isEntry: i === 0,
      hasEnd: i % perFile === perFile - 1,
      reachable: normal.has(name(i)) || viaCall.has(name(i)),
    });
  }
  return { entryScene: name(0), nodes, edges };
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? Number.NaN;
}

// ---------- Tests ----------

describe('layoutRouteMap / routeStructureKey (TASK-route-map-ui, Phase E)', () => {
  describe('TC-25: layout of a three-file map', () => {
    it('TC-25: every node and edge is laid out; nodes in own cluster, no overlaps, orthogonal edges on borders', () => {
      const map = fixtureMap();
      const layout = layoutRouteMap(map);
      expectLayoutInvariants(map, layout);
    });

    it('TC-25: clusters stack entry file first, then BFS order, unreachable-only file last', () => {
      const map = fixtureMap();
      const layout = layoutRouteMap(map);
      // f-extra comes before f-chapter in bytecode but holds only unreachable scenes.
      expect(clustersTopToBottom(layout)).toEqual(['f-main', 'f-chapter', 'f-extra']);
      const top = layout.clusters.reduce((a, b) => (b.y < a.y ? b : a));
      expect(top.fileId).toBe('f-main');
    });

    it('TC-25: reachable nodes are placed in rows by BFS depth, unreachable nodes in the last rows', () => {
      const map = fixtureMap();
      const layout = layoutRouteMap(map);
      const y = (n: string): number => nodeBox(layout, n).y;
      const x = (n: string): number => nodeBox(layout, n).x;

      // f-main: prologue (depth 0) above prologue.sub and side (depth 1, same row); unused below.
      expect(y('prologue')).toBeLessThan(y('prologue.sub'));
      expect(y('prologue.sub')).toBe(y('side'));
      expect(y('unused')).toBeGreaterThan(y('side'));

      // f-chapter: hub (depth 1) above finale (depth 2); the return edge does not change depths.
      expect(y('hub')).toBeLessThan(y('finale'));

      // f-extra: at most 4 unreachable nodes per row, ordered by line.
      expect(y('orphan_a')).toBe(y('orphan_b'));
      expect(y('orphan_a')).toBe(y('orphan_c'));
      expect(y('orphan_a')).toBe(y('orphan_d'));
      expect(x('orphan_a')).toBeLessThan(x('orphan_b'));
      expect(x('orphan_b')).toBeLessThan(x('orphan_c'));
      expect(x('orphan_c')).toBeLessThan(x('orphan_d'));
      expect(y('orphan_e')).toBeGreaterThan(y('orphan_a'));
      expect(y('orphan_e')).toBe(y('orphan_h'));
      expect(y('orphan_i')).toBeGreaterThan(y('orphan_e'));
    });

    it('TC-25: a same-row edge and a row-skipping downward edge each run a vertical segment in the lane right of every cluster', () => {
      const map = fixtureMap();
      const layout = layoutRouteMap(map);
      const rightmost = Math.max(...layout.clusters.map(c => c.x + c.width));
      // Guard the fixture: orphan_c is two rows above orphan_i in the same cluster.
      expect(nodeBox(layout, 'orphan_a').y).toBe(nodeBox(layout, 'orphan_b').y);
      expect(nodeBox(layout, 'orphan_i').y).toBeGreaterThan(nodeBox(layout, 'orphan_g').y);
      expect(nodeBox(layout, 'orphan_g').y).toBeGreaterThan(nodeBox(layout, 'orphan_c').y);
      const missing: string[] = [];
      for (const id of [SAME_ROW_EDGE, SKIP_ROW_EDGE]) {
        const routed = layout.edges[id];
        if (!routed) throw new Error(`no route for edge ${id}`);
        const laneSegments: Array<[Point, Point]> = [];
        for (let k = 1; k < routed.points.length; k++) {
          const p = routed.points[k - 1];
          const q = routed.points[k];
          if (!p || !q) continue;
          const vertical = Math.abs(p[0] - q[0]) <= EPS && Math.abs(p[1] - q[1]) > EPS;
          if (vertical && p[0] > rightmost + EPS) laneSegments.push([p, q]);
        }
        if (laneSegments.length === 0) {
          missing.push(`${id} ${JSON.stringify(routed.points)}`);
        }
      }
      expect(missing, `edges with no vertical segment right of x=${rightmost}`).toEqual([]);
    });

    it('TC-25: the same map gives an equal layout on every call', () => {
      const map = fixtureMap();
      const first = layoutRouteMap(map);
      const second = layoutRouteMap(map);
      const fromCopy = layoutRouteMap(structuredClone(map));
      expect(second).toEqual(first);
      expect(fromCopy).toEqual(first);
    });

    it('TC-25: the layout does not mutate the input map', () => {
      const map = fixtureMap();
      const before = structuredClone(map);
      layoutRouteMap(map);
      expect(map).toEqual(before);
    });
  });

  describe('TC-25: routeStructureKey', () => {
    it('TC-25: line and label changes keep the key', () => {
      const map = fixtureMap();
      const key = routeStructureKey(map);
      const edited = structuredClone(map);
      for (const node of edited.nodes) node.line += 3;
      for (const edge of edited.edges) {
        if (edge.label !== undefined) edge.label = `${edge.label} (edited)`;
      }
      expect(routeStructureKey(edited)).toBe(key);
      expect(routeStructureKey(structuredClone(map))).toBe(key);
    });

    it('TC-25: entryScene, an added edge or a changed fileId changes the key', () => {
      const map = fixtureMap();
      const key = routeStructureKey(map);

      const otherEntry: RouteMap = { ...structuredClone(map), entryScene: 'hub' };
      expect(routeStructureKey(otherEntry)).not.toBe(key);

      const moreEdges = structuredClone(map);
      moreEdges.edges.push({
        id: 'finale|goto|side|0',
        from: 'finale',
        to: 'side',
        kind: 'goto',
        branchCost: 0,
        sourceIndex: 0,
        pinnable: true,
      });
      expect(routeStructureKey(moreEdges)).not.toBe(key);

      const moved = structuredClone(map);
      const finale = moved.nodes.find(n => n.name === 'finale');
      if (!finale) throw new Error('finale not found');
      finale.fileId = 'f-main';
      expect(routeStructureKey(moved)).not.toBe(key);
    });
  });

  describe('TC-26: performance on a large map', () => {
    it('TC-26: the synthetic map has 500 nodes, 800 edges and 20 files, with back and return edges', () => {
      const map = makeLargeMap();
      expect(map.nodes).toHaveLength(LARGE_NODES);
      expect(map.edges).toHaveLength(LARGE_EDGES);
      expect(new Set(map.nodes.map(n => n.fileId)).size).toBe(LARGE_FILES);
      expect(new Set(map.edges.map(e => e.id)).size).toBe(LARGE_EDGES);
      expect(map.edges.some(e => e.kind === 'return')).toBe(true);
      const index = new Map(map.nodes.map((n, i) => [n.name, i]));
      expect(
        map.edges.some(
          e => e.kind !== 'return' && (index.get(e.to) ?? 0) < (index.get(e.from) ?? 0),
        ),
      ).toBe(true);
      expect(map.nodes.filter(n => !n.reachable)).toHaveLength(LARGE_UNREACHABLE);
    });

    it('TC-26: layoutRouteMap keeps the AC-05 invariants on the large map', () => {
      const map = makeLargeMap();
      expectLayoutInvariants(map, layoutRouteMap(map));
    });

    it('TC-26: layoutRouteMap runs under 200 ms (median of 3 after one warm-up)', () => {
      const map = makeLargeMap();
      layoutRouteMap(map);
      const times: number[] = [];
      for (let run = 0; run < 3; run++) {
        const start = performance.now();
        layoutRouteMap(map);
        times.push(performance.now() - start);
      }
      expect(median(times)).toBeLessThan(200);
    });
  });
});
