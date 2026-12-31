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

// Task: docs/tasks/TASK-route-map-ui.md, Phase E (route map layout) and Phase I1b (dagre layout):
// TC-25, TC-25b and TC-26 (isolated-node grid and 1000 ms threshold added 2026-12-22;
// AC-05b (e) lane labels and isolated scenes in the TC-26 map added 2026-12-22).

const NODE_WIDTH = 190;
const NODE_HEIGHT = 60;
const EPS = 1e-6;

// ---------- Fixture for TC-25: three files, a return edge, an upward edge, unreachable scenes ----------
// prologue has two labeled in-part edges to side and two labeled lane edges (to hub and finale).

const MAIN_VNS = `define flag = false

scene prologue {
  "start"
  call .sub
  choice {
    "Left": goto hub
    "Right": goto side
    "Wait": goto side
    "Skip": goto finale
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
// orphan_a -> orphan_b and orphan_c -> orphan_i are in-part edges of the unreachable part.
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

/** TC-25: edges with both ends in the same part of one cluster; they go down and stay in the cluster. */
const IN_PART_EDGES = [
  'prologue|call|prologue.sub|0',
  'prologue|choice|side|0',
  'prologue|choice|side|1',
  'hub|if|finale|0',
  'orphan_a|goto|orphan_b|0',
  'orphan_c|goto|orphan_i|0',
] as const;

/** TC-25: cross-cluster, cross-part, return and upward edges; each runs a vertical segment in the lane. */
const LANE_EDGES = [
  'prologue|choice|hub|0',
  'prologue|choice|finale|0',
  'side|goto|hub|0',
  'hub|if|prologue|0',
  'prologue.sub|return|prologue|0',
  'unused|goto|side|0',
] as const;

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
  for (const id of [...IN_PART_EDGES, ...LANE_EDGES]) expect(ids).toContain(id);
  // prologue has two labeled in-part edges (both to side) and two labeled lane edges.
  const labeled = map.edges.filter(e => e.from === 'prologue' && e.kind === 'choice');
  expect(labeled.map(e => [e.id, e.label])).toEqual([
    ['prologue|choice|hub|0', 'Left'],
    ['prologue|choice|side|0', 'Right'],
    ['prologue|choice|side|1', 'Wait'],
    ['prologue|choice|finale|0', 'Skip'],
  ]);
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

// ---------- AC-05b label boxes (TC-25b) ----------

const MAX_EDGE_LABEL_CHARS = 24;
const LABEL_HEIGHT = 18;

/** Label text as the Canvas draws it (AC-09): longer than 24 chars becomes 24 chars + "…". */
function shortLabel(label: string): string {
  return label.length > MAX_EDGE_LABEL_CHARS ? `${label.slice(0, MAX_EDGE_LABEL_CHARS)}…` : label;
}

function labelBox(label: string, at: [number, number]): RouteLayoutBox {
  const width = Math.max(44, shortLabel(label).length * 6.8 + 14);
  return { x: at[0] - width / 2, y: at[1] - LABEL_HEIGHT / 2, width, height: LABEL_HEIGHT };
}

/** AC-05 in-part edge: not return, not a self edge, both ends in the same file and reachability. */
function inPartKey(map: RouteMap, edge: RouteMapEdge): string | undefined {
  if (edge.kind === 'return' || edge.from === edge.to) return undefined;
  const from = map.nodes.find(n => n.name === edge.from);
  const to = map.nodes.find(n => n.name === edge.to);
  if (!from || !to) return undefined;
  if (from.fileId !== to.fileId || from.reachable !== to.reachable) return undefined;
  return `${from.fileId}|${from.reachable ? 'reachable' : 'unreachable'}`;
}

/**
 * The vertical lane segment of a lane edge: the vertical segment of its route whose x lies right
 * of every cluster. Returns undefined when the route has no such segment.
 */
function laneSegmentOf(
  layout: RouteLayout,
  edgeId: string,
): { x: number; yLo: number; yHi: number } | undefined {
  const routed = layout.edges[edgeId];
  if (!routed) return undefined;
  const rightmost = Math.max(...layout.clusters.map(c => c.x + c.width));
  for (let k = 1; k < routed.points.length; k++) {
    const p = routed.points[k - 1];
    const q = routed.points[k];
    if (!p || !q) continue;
    const vertical = Math.abs(p[0] - q[0]) <= EPS && Math.abs(p[1] - q[1]) > EPS;
    if (vertical && p[0] > rightmost + EPS) {
      return { x: p[0], yLo: Math.min(p[1], q[1]), yHi: Math.max(p[1], q[1]) };
    }
  }
  return undefined;
}

/** AC-05b (e): a labeled lane edge has its label center y on its lane segment, left edge at laneX + 6. */
function laneLabelViolation(
  layout: RouteLayout,
  edge: RouteMapEdge,
  box: RouteLayoutBox,
): string | undefined {
  const lane = laneSegmentOf(layout, edge.id);
  if (!lane) return `(e) ${edge.id}: labeled lane edge has no vertical lane segment`;
  const centerY = box.y + box.height / 2;
  const problems: string[] = [];
  if (centerY < lane.yLo - EPS || centerY > lane.yHi + EPS) {
    problems.push(
      `label center y ${centerY.toFixed(1)} outside lane segment y ${lane.yLo.toFixed(1)}..${lane.yHi.toFixed(1)}`,
    );
  }
  if (Math.abs(box.x - (lane.x + 6)) > EPS) {
    problems.push(`label left ${box.x.toFixed(1)} is not laneX + 6 = ${(lane.x + 6).toFixed(1)}`);
  }
  return problems.length > 0 ? `(e) ${edge.id}: ${problems.join('; ')}` : undefined;
}

/** AC-05b (a)-(e) for every choice/if edge with a non-empty label. Collects every violation. */
function labelViolations(map: RouteMap, layout: RouteLayout): string[] {
  const problems: string[] = [];
  const labeled: Array<{ edge: RouteMapEdge; box: RouteLayoutBox; part: string | undefined }> = [];
  for (const edge of map.edges) {
    if (edge.kind !== 'choice' && edge.kind !== 'if') continue;
    if (edge.label === undefined || edge.label === '') continue;
    const labelAt = layout.edges[edge.id]?.labelAt;
    if (!labelAt) {
      problems.push(`${edge.id}: labeled edge has no labelAt`);
      continue;
    }
    const part = inPartKey(map, edge);
    const box = labelBox(edge.label, labelAt);
    labeled.push({ edge, box, part });
    // (e) lane edges (not in-part): label on the lane segment, just right of the lane.
    if (part === undefined) {
      const violation = laneLabelViolation(layout, edge, box);
      if (violation) problems.push(violation);
    }
  }
  const show = (b: RouteLayoutBox): string =>
    `[${b.x.toFixed(1)},${b.y.toFixed(1)} ${b.width.toFixed(1)}x${b.height.toFixed(1)}]`;

  for (let i = 0; i < labeled.length; i++) {
    const a = labeled[i];
    if (!a) continue;
    // (d) inside the layout.
    if (
      a.box.x < -EPS ||
      a.box.y < -EPS ||
      a.box.x + a.box.width > layout.width + EPS ||
      a.box.y + a.box.height > layout.height + EPS
    ) {
      problems.push(
        `(d) ${a.edge.id} label ${show(a.box)} outside ${layout.width}x${layout.height}`,
      );
    }
    // (b) no node box.
    for (const node of map.nodes) {
      const box = layout.nodes[node.name];
      if (box && overlaps(a.box, box)) {
        problems.push(`(b) ${a.edge.id} label ${show(a.box)} overlaps node ${node.name}`);
      }
    }
    for (let j = i + 1; j < labeled.length; j++) {
      const b = labeled[j];
      if (!b || !overlaps(a.box, b.box)) continue;
      // (a) same source.
      if (a.edge.from === b.edge.from) {
        problems.push(`(a) ${a.edge.id} ${show(a.box)} overlaps ${b.edge.id} ${show(b.box)}`);
      }
      // (c) both in-part edges of the same part.
      if (a.part !== undefined && a.part === b.part) {
        problems.push(`(c) ${a.edge.id} ${show(a.box)} overlaps ${b.edge.id} ${show(b.box)}`);
      }
    }
  }
  return problems;
}

/** AC-05: every point of every in-part edge lies inside its own file's cluster. */
function inPartPointViolations(map: RouteMap, layout: RouteLayout): string[] {
  const problems: string[] = [];
  for (const edge of map.edges) {
    if (inPartKey(map, edge) === undefined) continue;
    const fileId = map.nodes.find(n => n.name === edge.from)?.fileId;
    const routed = layout.edges[edge.id];
    if (!fileId || !routed) {
      problems.push(`${edge.id}: no route`);
      continue;
    }
    const c = clusterOf(layout, fileId);
    for (const [px, py] of routed.points) {
      const inside =
        px >= c.x - EPS &&
        px <= c.x + c.width + EPS &&
        py >= c.y - EPS &&
        py <= c.y + c.height + EPS;
      if (!inside) {
        problems.push(
          `${edge.id}: point [${px.toFixed(1)},${py.toFixed(1)}] outside cluster ${fileId} ` +
            `[${c.x.toFixed(1)},${c.y.toFixed(1)} ${c.width.toFixed(1)}x${c.height.toFixed(1)}]`,
        );
      }
    }
  }
  return problems;
}

/**
 * AC-05 / 4.2.2: isolated nodes of a part (not an end of any in-part edge of that part) sit
 * below every other node of the part, and no more than 4 of them share a row in a cluster part.
 */
function isolatedNodesOf(map: RouteMap): Map<string, { isolated: string[]; others: string[] }> {
  const ends = new Map<string, Set<string>>();
  for (const edge of map.edges) {
    const key = inPartKey(map, edge);
    if (key === undefined) continue;
    const set = ends.get(key) ?? new Set<string>();
    set.add(edge.from);
    set.add(edge.to);
    ends.set(key, set);
  }
  const parts = new Map<string, { isolated: string[]; others: string[] }>();
  for (const node of map.nodes) {
    const key = `${node.fileId}|${node.reachable ? 'reachable' : 'unreachable'}`;
    const part = parts.get(key) ?? { isolated: [], others: [] };
    if (ends.get(key)?.has(node.name)) part.others.push(node.name);
    else part.isolated.push(node.name);
    parts.set(key, part);
  }
  return parts;
}

function isolatedGridViolations(map: RouteMap, layout: RouteLayout): string[] {
  const problems: string[] = [];
  for (const [key, part] of isolatedNodesOf(map)) {
    const bottom = Math.max(
      ...part.others.map(n => nodeBox(layout, n).y + nodeBox(layout, n).height),
      Number.NEGATIVE_INFINITY,
    );
    for (const name of part.isolated) {
      const y = nodeBox(layout, name).y;
      if (y < bottom - EPS) {
        problems.push(`${key}: isolated ${name} y ${y.toFixed(1)} is above part bottom ${bottom}`);
      }
    }
    const rows = new Map<number, string[]>();
    for (const name of part.isolated) {
      const y = Math.round(nodeBox(layout, name).y);
      rows.set(y, [...(rows.get(y) ?? []), name]);
    }
    for (const [y, names] of rows) {
      if (names.length > 4) problems.push(`${key}: ${names.length} isolated nodes on row y=${y}`);
    }
  }
  return problems;
}

// ---------- Synthetic map for TC-26: 500 nodes, 800 edges, 20 files ----------

const LARGE_NODES = 500;
const LARGE_EDGES = 800;
const LARGE_FILES = 20;
const LARGE_UNREACHABLE = 10;
/** Reachable scenes of file-05 (s125..s149) with no in-part edge: 5, so the grid wraps to row 2. */
const LARGE_ISOLATED_REACHABLE = [130, 131, 132, 133, 134] as const;
/** Entry-file scene (file-00) that reaches each isolated reachable scene by a cross-file goto. */
const LARGE_ISOLATED_FEEDER = 3;
/** The last scenes of the unreachable tail (file-19) get no edges at all. */
const LARGE_ISOLATED_UNREACHABLE = 2;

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
  // Connected reachable scenes: 0..lastReachable minus the isolated reachable ones. Every
  // random edge below picks both ends from this pool, so isolated scenes get no other edges.
  const isolatedReachable = new Set<number>(LARGE_ISOLATED_REACHABLE);
  const pool: number[] = [];
  for (let i = 0; i <= lastReachable; i++) if (!isolatedReachable.has(i)) pool.push(i);
  const at = (p: number): number => {
    const index = pool[p];
    if (index === undefined) throw new Error(`no pool entry ${p}`);
    return index;
  };
  const lastPool = pool.length - 1;
  // Spine keeps every pooled scene reachable from the entry.
  for (let p = 0; p < lastPool; p++) addEdge(at(p), at(p + 1), 'goto');
  // Isolated reachable scenes: reached only by a cross-file goto from the entry file, so they
  // have no in-part edge (isolated in their part) but stay reachable through a lane edge.
  for (const i of LARGE_ISOLATED_REACHABLE) addEdge(LARGE_ISOLATED_FEEDER, i, 'goto');
  // Unreachable tail: edges among themselves only; the last LARGE_ISOLATED_UNREACHABLE have none.
  const lastConnectedUnreachable = LARGE_NODES - LARGE_ISOLATED_UNREACHABLE - 1;
  for (let i = lastReachable + 1; i < lastConnectedUnreachable; i++) addEdge(i, i + 1, 'goto');
  // Calls with their return edges.
  for (let c = 0; c < 30; c++) {
    const p = randInt(0, lastPool - 5);
    const from = at(p);
    const to = at(p + randInt(1, 4));
    addEdge(from, to, 'call');
    addEdge(to, from, 'return');
  }
  // A few next edges.
  for (let c = 0; c < 15; c++) {
    const p = randInt(0, lastPool - 1);
    addEdge(at(p), at(p + 1), 'next');
  }
  // Back edges (go up, often across files).
  for (let c = 0; c < 40; c++) {
    const p = randInt(30, lastPool);
    addEdge(at(p), at(randInt(0, p - 1)), 'choice');
  }
  // Fill with short forward branches like a typical VN.
  while (edges.length < LARGE_EDGES) {
    const p = randInt(0, lastPool - 5);
    addEdge(at(p), at(p + randInt(1, 4)), rand() < 0.5 ? 'choice' : 'if');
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

describe('layoutRouteMap / routeStructureKey (TASK-route-map-ui, Phase E, Phase I1b)', () => {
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

    it('TC-25: prologue is above prologue.sub and side, hub above finale, unused below every reachable node of f-main', () => {
      const map = fixtureMap();
      const layout = layoutRouteMap(map);
      const box = (n: string): RouteLayoutBox => nodeBox(layout, n);

      expect(box('prologue').y).toBeLessThan(box('prologue.sub').y);
      expect(box('prologue').y).toBeLessThan(box('side').y);
      expect(box('hub').y).toBeLessThan(box('finale').y);
      for (const reachable of ['prologue', 'prologue.sub', 'side']) {
        expect(box('unused').y).toBeGreaterThanOrEqual(box(reachable).y + box(reachable).height);
      }
    });

    it('TC-25: in-part edges go down and every point stays inside their own cluster', () => {
      const map = fixtureMap();
      const layout = layoutRouteMap(map);
      const problems: string[] = [];
      for (const id of IN_PART_EDGES) {
        const edge = map.edges.find(e => e.id === id);
        const routed = layout.edges[id];
        if (!edge || !routed) throw new Error(`no route for edge ${id}`);
        const from = nodeBox(layout, edge.from);
        const to = nodeBox(layout, edge.to);
        if (!(to.y > from.y + EPS))
          problems.push(`${id}: target y ${to.y} is not below source y ${from.y}`);
        const fileId = map.nodes.find(n => n.name === edge.from)?.fileId;
        if (!fileId) throw new Error(`no file for ${edge.from}`);
        const cluster = clusterOf(layout, fileId);
        for (const [px, py] of routed.points) {
          if (!contains(cluster, { x: px, y: py, width: 0, height: 0 })) {
            problems.push(`${id}: point ${JSON.stringify([px, py])} is outside cluster ${fileId}`);
          }
        }
      }
      expect(problems).toEqual([]);
    });

    it('TC-25: a long in-part edge whose dummy points sit at the outer side of the widest rank stays inside the cluster', () => {
      // One file. a has three labeled choices to b, c, d (the widest rank), plain gotos that
      // skip ranks to e and f, and b -> e -> f below. dagre puts the dummy nodes of a -> e and
      // a -> f beside b/c/d, outside the bounds it uses for the part.
      const node = (name: string, index: number): RouteMapNode => ({
        name,
        displayName: name,
        fileId: 'f-one',
        line: index * 6 + 1,
        sceneIndex: index * 10,
        isEntry: name === 'a',
        hasEnd: false,
        reachable: true,
      });
      let sourceIndex = 0;
      const edge = (from: string, to: string, kind: 'goto' | 'choice'): RouteMapEdge => {
        sourceIndex += 1;
        const e: RouteMapEdge = {
          id: `${from}|${kind}|${to}|0`,
          from,
          to,
          kind,
          branchCost: kind === 'choice' ? 1 : 0,
          sourceIndex,
          pinnable: true,
        };
        if (kind === 'choice') {
          e.label = `Go ${to}`;
          e.optionIndex = 0;
          e.action = 'goto';
        }
        return e;
      };
      const map: RouteMap = {
        entryScene: 'a',
        nodes: ['a', 'b', 'c', 'd', 'e', 'f'].map((n, i) => node(n, i)),
        edges: [
          edge('a', 'b', 'choice'),
          edge('a', 'c', 'choice'),
          edge('a', 'd', 'choice'),
          edge('a', 'e', 'goto'),
          edge('a', 'f', 'goto'),
          edge('b', 'e', 'goto'),
          edge('e', 'f', 'goto'),
        ],
      };
      const layout = layoutRouteMap(map);
      expect(inPartPointViolations(map, layout)).toEqual([]);
    });

    it('TC-25: lane edges (cross-cluster, cross-part, return, upward) each run a vertical segment right of every cluster', () => {
      const map = fixtureMap();
      const layout = layoutRouteMap(map);
      const rightmost = Math.max(...layout.clusters.map(c => c.x + c.width));
      const missing: string[] = [];
      for (const id of LANE_EDGES) {
        const routed = layout.edges[id];
        if (!routed) throw new Error(`no route for edge ${id}`);
        let found = false;
        for (let k = 1; k < routed.points.length; k++) {
          const p = routed.points[k - 1];
          const q = routed.points[k];
          if (!p || !q) continue;
          const vertical = Math.abs(p[0] - q[0]) <= EPS && Math.abs(p[1] - q[1]) > EPS;
          if (vertical && p[0] > rightmost + EPS) found = true;
        }
        if (!found) missing.push(`${id} ${JSON.stringify(routed.points)}`);
      }
      expect(missing, `edges with no vertical segment right of x=${rightmost}`).toEqual([]);
    });

    it('TC-25: isolated nodes of f-extra sit in a grid of at most 4 per row below orphan_a, orphan_b, orphan_c and orphan_i', () => {
      const map = fixtureMap();
      const layout = layoutRouteMap(map);
      const box = (n: string): RouteLayoutBox => nodeBox(layout, n);
      const isolated = ['orphan_d', 'orphan_e', 'orphan_f', 'orphan_g', 'orphan_h'];
      expect(isolatedNodesOf(map).get('f-extra|unreachable')?.isolated).toEqual(isolated);

      const problems: string[] = [];
      for (const name of isolated) {
        for (const other of ['orphan_a', 'orphan_b', 'orphan_c', 'orphan_i']) {
          const otherBottom = box(other).y + box(other).height;
          if (box(name).y < otherBottom - EPS) {
            problems.push(
              `${name} y ${box(name).y} is above the bottom ${otherBottom} of ${other}`,
            );
          }
        }
      }
      // Row k holds isolated[4k..4k+3]: same y within a row, x increasing, rows going down.
      for (let i = 0; i < isolated.length; i++) {
        const name = isolated[i];
        if (!name) continue;
        const row = Math.floor(i / 4);
        const rowHead = isolated[row * 4];
        if (rowHead && Math.abs(box(name).y - box(rowHead).y) > EPS) {
          problems.push(`${name} is not on the row of ${rowHead}`);
        }
        const prev = isolated[i - 1];
        if (prev && i % 4 !== 0 && !(box(name).x > box(prev).x + EPS)) {
          problems.push(`${name} x ${box(name).x} is not right of ${prev} x ${box(prev).x}`);
        }
        if (prev && i % 4 === 0 && !(box(name).y > box(prev).y + EPS)) {
          problems.push(`${name} starts row ${row} but is not below ${prev}`);
        }
      }
      const rowSizes = new Map<number, number>();
      for (const name of isolated) {
        const y = Math.round(box(name).y);
        rowSizes.set(y, (rowSizes.get(y) ?? 0) + 1);
      }
      for (const [y, count] of rowSizes) {
        if (count > 4) problems.push(`${count} isolated nodes share row y=${y}`);
      }
      expect(problems).toEqual([]);
      expect(isolatedGridViolations(map, layout)).toEqual([]);
      expect(clusterOf(layout, 'f-extra').width).toBeLessThanOrEqual(
        4 * NODE_WIDTH + 3 * 48 + 2 * 24 + EPS,
      );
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

  describe('TC-25b: edge labels (AC-05b)', () => {
    it('TC-25b: every labeled choice/if edge has labelAt; label boxes do not overlap same-source labels, nodes or same-part labels, and fit the layout', () => {
      const map = fixtureMap();
      const layout = layoutRouteMap(map);
      expect(labelViolations(map, layout)).toEqual([]);
    });

    it('TC-25b: the two labeled in-part edges prologue -> side and the two labeled lane edges of prologue have separate label boxes', () => {
      const map = fixtureMap();
      const layout = layoutRouteMap(map);
      const box = (id: string): RouteLayoutBox => {
        const edge = map.edges.find(e => e.id === id);
        const at = layout.edges[id]?.labelAt;
        if (!edge?.label || !at) throw new Error(`no label position for ${id}`);
        return labelBox(edge.label, at);
      };
      expect(overlaps(box('prologue|choice|side|0'), box('prologue|choice|side|1'))).toBe(false);
      expect(overlaps(box('prologue|choice|hub|0'), box('prologue|choice|finale|0'))).toBe(false);
    });

    it('TC-25b: the upward lane label of hub -> prologue sits on its lane segment', () => {
      const map = fixtureMap();
      const layout = layoutRouteMap(map);
      const id = 'hub|if|prologue|0';
      const edge = map.edges.find(e => e.id === id);
      expect(edge?.label).toBe('if flag');
      // The edge goes up: prologue is above hub.
      expect(nodeBox(layout, 'prologue').y).toBeLessThan(nodeBox(layout, 'hub').y);
      const lane = laneSegmentOf(layout, id);
      if (!lane) throw new Error(`no lane segment for ${id}`);
      const at = layout.edges[id]?.labelAt;
      if (!edge?.label || !at) throw new Error(`no label position for ${id}`);
      const box = labelBox(edge.label, at);
      const centerY = box.y + box.height / 2;
      expect(centerY).toBeGreaterThanOrEqual(lane.yLo - EPS);
      expect(centerY).toBeLessThanOrEqual(lane.yHi + EPS);
      expect(box.x).toBeCloseTo(lane.x + 6, 6);
    });

    it('TC-25b: label boxes keep AC-05b on the large map of TC-26', () => {
      const map = makeLargeMap();
      const problems = labelViolations(map, layoutRouteMap(map));
      expect(problems.slice(0, 20), `${problems.length} label violations`).toEqual([]);
    });

    it('TC-25b: lane labels of one source stay apart when its first labeled lane edge goes down and the next ones go up', () => {
      // f-a (entry) holds a0..a4, f-b holds src, f-c holds c0. src has one labeled lane edge
      // down to c0 first, then four labeled lane edges up to a1..a4.
      const node = (name: string, fileId: string, index: number): RouteMapNode => ({
        name,
        displayName: name,
        fileId,
        line: index * 6 + 1,
        sceneIndex: index * 10,
        isEntry: name === 'a0',
        hasEnd: false,
        reachable: true,
      });
      let sourceIndex = 0;
      const edge = (from: string, to: string, kind: 'goto' | 'choice'): RouteMapEdge => {
        sourceIndex += 1;
        const e: RouteMapEdge = {
          id: `${from}|${kind}|${to}|0`,
          from,
          to,
          kind,
          branchCost: kind === 'choice' ? 1 : 0,
          sourceIndex,
          pinnable: true,
        };
        if (kind === 'choice') {
          e.label = `Go ${to}`;
          e.optionIndex = 0;
          e.action = 'goto';
        }
        return e;
      };
      const upTargets = ['a1', 'a2', 'a3', 'a4'];
      const map: RouteMap = {
        entryScene: 'a0',
        nodes: [
          node('a0', 'f-a', 0),
          ...upTargets.map((name, i) => node(name, 'f-a', i + 1)),
          node('src', 'f-b', 5),
          node('c0', 'f-c', 6),
        ],
        edges: [
          ...upTargets.map(name => edge('a0', name, 'goto')),
          edge('a0', 'src', 'goto'),
          edge('src', 'c0', 'choice'),
          ...upTargets.map(name => edge('src', name, 'choice')),
        ],
      };
      const layout = layoutRouteMap(map);

      // The map really mixes directions: first lane edge down, the next four up.
      const srcBox = nodeBox(layout, 'src');
      expect(nodeBox(layout, 'c0').y).toBeGreaterThan(srcBox.y + NODE_HEIGHT);
      for (const name of upTargets) {
        expect(nodeBox(layout, name).y + NODE_HEIGHT).toBeLessThan(srcBox.y);
      }

      expect(labelViolations(map, layout)).toEqual([]);

      const srcLabeled = map.edges.filter(e => e.from === 'src');
      expect(srcLabeled.map(e => e.to)).toEqual(['c0', ...upTargets]);
      const boxes = srcLabeled.map(e => {
        const at = layout.edges[e.id]?.labelAt;
        if (!e.label || !at) throw new Error(`no label position for ${e.id}`);
        return { id: e.id, box: labelBox(e.label, at) };
      });
      const widths = new Set(boxes.map(b => b.box.width));
      expect(widths.size).toBe(1);
      const overlapping: string[] = [];
      for (let i = 0; i < boxes.length; i++) {
        for (let j = i + 1; j < boxes.length; j++) {
          const a = boxes[i];
          const b = boxes[j];
          if (a && b && overlaps(a.box, b.box)) overlapping.push(`${a.id} x ${b.id}`);
        }
      }
      expect(overlapping).toEqual([]);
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
      // Isolated scenes: the reachable ones are reachable and only touched by their feeder goto;
      // the last unreachable ones have no edge at all.
      for (const i of LARGE_ISOLATED_REACHABLE) {
        const scene = `s${i}`;
        expect(map.nodes.find(n => n.name === scene)?.reachable).toBe(true);
        expect(map.edges.filter(e => e.from === scene || e.to === scene).map(e => e.id)).toEqual([
          `s${LARGE_ISOLATED_FEEDER}|goto|${scene}|0`,
        ]);
      }
      for (let i = LARGE_NODES - LARGE_ISOLATED_UNREACHABLE; i < LARGE_NODES; i++) {
        const scene = `s${i}`;
        expect(map.nodes.find(n => n.name === scene)?.reachable).toBe(false);
        expect(map.edges.some(e => e.from === scene || e.to === scene)).toBe(false);
      }
    });

    it('TC-26: layoutRouteMap keeps the AC-05 invariants on the large map', () => {
      const map = makeLargeMap();
      expectLayoutInvariants(map, layoutRouteMap(map));
    });

    it('TC-26: every point of every in-part edge stays inside its own cluster on the large map', () => {
      const map = makeLargeMap();
      const problems = inPartPointViolations(map, layoutRouteMap(map));
      expect(problems.slice(0, 20), `${problems.length} points outside their cluster`).toEqual([]);
    });

    it('TC-26: in every part of the large map, isolated nodes sit below the other nodes, at most 4 per row', () => {
      const map = makeLargeMap();
      // The check has data: some part holds at least 5 isolated nodes (two grid rows), both a
      // reachable and an unreachable part hold isolated nodes.
      const parts = [...isolatedNodesOf(map)];
      expect(Math.max(...parts.map(([, part]) => part.isolated.length))).toBeGreaterThanOrEqual(5);
      expect(
        parts.some(([key, part]) => key.endsWith('|reachable') && part.isolated.length >= 5),
      ).toBe(true);
      expect(
        parts.some(([key, part]) => key.endsWith('|unreachable') && part.isolated.length >= 2),
      ).toBe(true);
      const problems = isolatedGridViolations(map, layoutRouteMap(map));
      expect(problems.slice(0, 20), `${problems.length} isolated-grid violations`).toEqual([]);
    });

    it('TC-26: layoutRouteMap runs under 1000 ms (median of 3 after one warm-up)', () => {
      const map = makeLargeMap();
      layoutRouteMap(map);
      const times: number[] = [];
      for (let run = 0; run < 3; run++) {
        const start = performance.now();
        layoutRouteMap(map);
        times.push(performance.now() - start);
      }
      expect(median(times)).toBeLessThan(1000);
    });
  });
});
