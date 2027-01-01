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
import {
  buildElkGraph,
  layoutRouteMap,
  routeStructureKey,
  straightenEdgeEnds,
} from '../src/core/services/routeLayout';
import type { RouteLayout, RouteLayoutBox } from '../src/core/services/routeLayout';

// Task: docs/tasks/TASK-route-map-elk-layout.md, Phase 2: TC-01..TC-10 (AC-01..AC-10).
// The layout runs the real elkjs in this process (no Worker in vitest).
// The routeStructureKey tests (named TC-25) and the two compiled/synthetic fixtures come from
// docs/tasks/TASK-route-map-ui.md (TC-25, TC-26).
// The last two describes are TASK-route-map-return-source, Phase 2: TC-16 and TC-17.

const NODE_WIDTH = 190;
const NODE_HEIGHT = 60;
/** Tolerance for coordinates that come out of ELK. */
const EPS = 0.5;
/** A segment enters a node, or crosses another one, only when it is more than this far inside. */
const INSIDE = 1;

// ---------- Compiled fixture: three files, a return edge, an upward edge, unreachable scenes ----------
// prologue has four labeled choices: two to side (same file), one to hub and one to finale.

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
// orphan_a -> orphan_b and orphan_c -> orphan_i are linked; orphan_d..orphan_h have no edge.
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

/** The edges the tests below rely on. */
const FIXTURE_EDGES = [
  'prologue|call|prologue.sub|0',
  'prologue.sub|return|prologue|0',
  'hub|if|prologue|0',
  'hub|if|finale|0',
  'side|goto|hub|0',
  'unused|goto|side|0',
  'orphan_a|goto|orphan_b|0',
  'orphan_c|goto|orphan_i|0',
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
  for (const id of FIXTURE_EDGES) expect(ids).toContain(id);
  // prologue has four labeled choices, two of them to side.
  const labeled = map.edges.filter(e => e.from === 'prologue' && e.kind === 'choice');
  expect(labeled.map(e => [e.id, e.label])).toEqual([
    ['prologue|choice|hub|0', 'Left'],
    ['prologue|choice|side|0', 'Right'],
    ['prologue|choice|side|1', 'Wait'],
    ['prologue|choice|finale|0', 'Skip'],
  ]);
  return map;
}

// ---------- Hand-built maps ----------

interface EdgeSpec {
  from: string;
  to: string;
  kind: RouteMapEdgeKind;
  label?: string;
  action?: 'goto' | 'call';
  callees?: string[];
}

/** Edges in declaration order, with ids like buildRouteMap: `from|kind|to|n`. */
function makeEdges(specs: EdgeSpec[]): RouteMapEdge[] {
  const counters = new Map<string, number>();
  return specs.map((spec, index) => {
    const base = `${spec.from}|${spec.kind}|${spec.to}`;
    const n = counters.get(base) ?? 0;
    counters.set(base, n + 1);
    const edge: RouteMapEdge = {
      id: `${base}|${n}`,
      from: spec.from,
      to: spec.to,
      kind: spec.kind,
      branchCost: spec.kind === 'choice' || spec.kind === 'if' ? 1 : 0,
      sourceIndex: index + 1,
      pinnable: spec.kind !== 'return',
    };
    if (spec.label !== undefined) edge.label = spec.label;
    if (spec.callees !== undefined) edge.callees = spec.callees;
    if (spec.kind === 'choice') {
      edge.optionIndex = n;
      edge.action = spec.action ?? 'goto';
    }
    return edge;
  });
}

/** `files` lists the scenes of each file in order; scenes in `unreachable` are not reachable. */
function makeMap(
  entryScene: string | null,
  files: Array<[fileId: string, scenes: string[]]>,
  specs: EdgeSpec[],
  unreachable: string[] = [],
): RouteMap {
  const nodes: RouteMapNode[] = [];
  for (const [fileId, scenes] of files) {
    scenes.forEach((name, i) => {
      nodes.push({
        name,
        displayName: name,
        fileId,
        line: i * 6 + 1,
        sceneIndex: nodes.length * 10,
        isEntry: name === entryScene,
        hasEnd: false,
        reachable: !unreachable.includes(name),
      });
    });
  }
  return { entryScene, nodes, edges: makeEdges(specs) };
}

const goto = (from: string, to: string): EdgeSpec => ({ from, to, kind: 'goto' });
const choice = (from: string, to: string, label: string): EdgeSpec => ({
  from,
  to,
  kind: 'choice',
  label,
});
const choiceCall = (from: string, to: string, label: string): EdgeSpec => ({
  ...choice(from, to, label),
  action: 'call',
});
const branch = (from: string, to: string, label: string): EdgeSpec => ({
  from,
  to,
  kind: 'if',
  label,
});
const next = (from: string, to: string): EdgeSpec => ({ from, to, kind: 'next' });
const call = (from: string, to: string): EdgeSpec => ({ from, to, kind: 'call' });
const ret = (from: string, to: string): EdgeSpec => ({ from, to, kind: 'return' });
/** A return edge for calls to `callees`, which lead on to `from`; labeled like buildRouteMap. */
const retVia = (from: string, to: string, callees: string[]): EdgeSpec => ({
  ...ret(from, to),
  label: `return (${callees.join(', ')})`,
  callees,
});

/** The five-file map of section 5.1: 33 scenes and 39 edges in the order of the spec. */
function sampleProjectMap(): RouteMap {
  const drafts = ['draft_a', 'draft_b', 'note_1', 'note_2', 'note_3', 'note_4', 'note_5'];
  return makeMap(
    'start',
    [
      ['main', ['start', 'start.yard', 'start.guard', 'start.locker', 'hallway', 'bell']],
      [
        'school',
        [
          'classroom',
          'canteen',
          'library',
          'secret_shelf',
          'lab',
          'mirror_hall',
          'mirror_in',
          'mirror_back',
          'mirror',
          'behind_mirror',
        ],
      ],
      [
        'endings',
        ['gate', 'festival', 'end_rumor', 'end_key', 'end_normal', 'end_fireworks', 'end_secret'],
      ],
      ['loops', ['loop_hub', 'loop_walk', 'loop_exit']],
      ['drafts', drafts],
    ],
    [
      choice('start', 'start.yard', 'Ra sân'),
      choiceCall('start', 'start.guard', 'Hỏi bác bảo vệ'),
      choice('start', 'lab', 'Lẻn vào phòng thí nghiệm bị cấm'),
      choice('start', 'loop_hub', 'Vào khu vòng lặp'),
      goto('start', 'hallway'),
      goto('start.yard', 'hallway'),
      next('start.guard', 'start.locker'),
      goto('start.locker', 'hallway'),
      call('hallway', 'bell'),
      branch('hallway', 'library', 'if trust >= 15 && !met_ghost'),
      branch('hallway', 'classroom', 'else'),
      next('classroom', 'canteen'),
      choice('canteen', 'gate', 'Ra cổng sau'),
      choice('canteen', 'festival', 'Rủ Rin đi hội'),
      goto('library', 'secret_shelf'),
      goto('library', 'gate'),
      goto('secret_shelf', 'gate'),
      goto('lab', 'mirror_hall'),
      choice('mirror_hall', 'mirror_in', 'Soi gương'),
      choice('mirror_hall', 'behind_mirror', 'Đi vòng ra sau'),
      call('mirror_in', 'mirror'),
      goto('mirror_back', 'mirror'),
      branch('mirror', 'mirror_back', 'if again'),
      next('mirror', 'behind_mirror'),
      goto('behind_mirror', 'gate'),
      branch('gate', 'end_rumor', 'if rumor > proof'),
      branch('gate', 'end_key', 'if has_key'),
      branch('gate', 'end_normal', 'else'),
      choice('festival', 'end_fireworks', 'Xem pháo hoa'),
      choice('festival', 'end_secret', 'Nhắc tới tin đồn'),
      branch('loop_hub', 'loop_exit', 'if loop_key'),
      goto('loop_hub', 'loop_walk'),
      choice('loop_walk', 'loop_walk', 'Đi thêm một vòng'),
      choice('loop_walk', 'loop_hub', 'Về ngã rẽ'),
      goto('draft_a', 'draft_b'),
      goto('draft_b', 'start'),
      ret('start.guard', 'start'),
      ret('bell', 'hallway'),
      ret('mirror', 'mirror_in'),
    ],
    ['start.locker', ...drafts],
  );
}

// ---------- Geometry helpers ----------

type Point = [number, number];

interface Segment {
  edgeId: string;
  vertical: boolean;
  x1: number;
  x2: number;
  y1: number;
  y2: number;
}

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

function onBorder([px, py]: Point, box: RouteLayoutBox): boolean {
  if (!contains(box, { x: px, y: py, width: 0, height: 0 })) return false;
  return (
    Math.abs(px - box.x) <= EPS ||
    Math.abs(px - (box.x + box.width)) <= EPS ||
    Math.abs(py - box.y) <= EPS ||
    Math.abs(py - (box.y + box.height)) <= EPS
  );
}

function nodeBox(layout: RouteLayout, name: string): RouteLayoutBox {
  const box = layout.nodes[name];
  if (!box) throw new Error(`no box for node ${name}`);
  return box;
}

function routeOf(layout: RouteLayout, edgeId: string): Point[] {
  const routed = layout.edges[edgeId];
  if (!routed) throw new Error(`no route for edge ${edgeId}`);
  return routed.points;
}

/** The first and last point of a route. */
function endsOf(layout: RouteLayout, edgeId: string): { first: Point; last: Point } {
  const points = routeOf(layout, edgeId);
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last) throw new Error(`edge ${edgeId} has no points`);
  return { first, last };
}

/**
 * The points of a route without repeated points and without points in the middle of a straight
 * run. A route that turns back on itself keeps its turning point.
 */
function corners(points: Point[]): Point[] {
  const same = (a: number, b: number): boolean => Math.abs(a - b) <= 0.01;
  const kept: Point[] = [];
  for (const point of points) {
    const last = kept[kept.length - 1];
    if (last && same(last[0], point[0]) && same(last[1], point[1])) continue;
    const before = kept[kept.length - 2];
    const straightOn =
      last !== undefined &&
      before !== undefined &&
      ((same(before[0], last[0]) &&
        same(last[0], point[0]) &&
        Math.sign(last[1] - before[1]) === Math.sign(point[1] - last[1])) ||
        (same(before[1], last[1]) &&
          same(last[1], point[1]) &&
          Math.sign(last[0] - before[0]) === Math.sign(point[0] - last[0])));
    if (straightOn) kept.pop();
    kept.push(point);
  }
  return kept;
}

function segmentsOf(layout: RouteLayout, edgeId: string): Segment[] {
  const points = corners(routeOf(layout, edgeId));
  return points.slice(1).map((q, i) => {
    const p = points[i] ?? q;
    return {
      edgeId,
      vertical: Math.abs(p[0] - q[0]) <= Math.abs(p[1] - q[1]),
      x1: Math.min(p[0], q[0]),
      x2: Math.max(p[0], q[0]),
      y1: Math.min(p[1], q[1]),
      y2: Math.max(p[1], q[1]),
    };
  });
}

const show = (s: Segment): string =>
  `${s.edgeId} (${s.x1.toFixed(1)},${s.y1.toFixed(1)})-(${s.x2.toFixed(1)},${s.y2.toFixed(1)})`;

const LABEL_HEIGHT = 18;
const MAX_EDGE_LABEL_CHARS = 24;

function labelOf(edge: RouteMapEdge): string | undefined {
  const canShow = edge.kind === 'choice' || edge.kind === 'if' || edge.kind === 'return';
  return canShow && edge.label ? edge.label : undefined;
}

/** AC-04: the label box as the canvas draws it; longer than 24 chars is cut to 24 chars + "…". */
function labelBox(label: string, at: Point): RouteLayoutBox {
  const chars = label.length > MAX_EDGE_LABEL_CHARS ? MAX_EDGE_LABEL_CHARS + 1 : label.length;
  const width = Math.max(44, chars * 6.8 + 14);
  return { x: at[0] - width / 2, y: at[1] - LABEL_HEIGHT / 2, width, height: LABEL_HEIGHT };
}

// ---------- Invariants: each returns the violations, so large maps need one expect ----------

/** AC-01: sizes, one cluster per file, nodes in their own cluster, nothing overlaps. */
function boxProblems(map: RouteMap, layout: RouteLayout): string[] {
  const problems: string[] = [];
  const names = map.nodes.map(n => n.name);
  if (Object.keys(layout.nodes).sort().join() !== [...names].sort().join()) {
    problems.push(`laid out nodes are ${Object.keys(layout.nodes).join()}`);
  }
  const fileIds = [...new Set(map.nodes.map(n => n.fileId))].sort();
  const clusterIds = layout.clusters.map(c => c.fileId).sort();
  if (clusterIds.join() !== fileIds.join()) problems.push(`clusters are ${clusterIds.join()}`);

  const page = { x: 0, y: 0, width: layout.width, height: layout.height };
  for (const cluster of layout.clusters) {
    if (!contains(page, cluster)) problems.push(`cluster ${cluster.fileId} is outside the page`);
  }
  for (const node of map.nodes) {
    const box = nodeBox(layout, node.name);
    if (box.width !== NODE_WIDTH || box.height !== NODE_HEIGHT) {
      problems.push(`node ${node.name} is ${box.width}x${box.height}`);
    }
    const cluster = layout.clusters.find(c => c.fileId === node.fileId);
    if (!cluster || !contains(cluster, box)) {
      problems.push(`node ${node.name} is outside the cluster of ${node.fileId}`);
    }
  }
  const pairs = (boxes: Array<{ name: string; box: RouteLayoutBox }>): void => {
    boxes.forEach((a, i) => {
      for (const b of boxes.slice(i + 1)) {
        if (overlaps(a.box, b.box)) problems.push(`${a.name} and ${b.name} overlap`);
      }
    });
  };
  pairs(names.map(name => ({ name: `node ${name}`, box: nodeBox(layout, name) })));
  pairs(layout.clusters.map(c => ({ name: `cluster ${c.fileId}`, box: c })));
  return problems;
}

/** AC-02: orthogonal routes from border to border that enter no node. */
function routeProblems(map: RouteMap, layout: RouteLayout): string[] {
  const problems: string[] = [];
  const ids = map.edges.map(e => e.id).sort();
  if (Object.keys(layout.edges).sort().join() !== ids.join()) {
    problems.push(`routed edges are ${Object.keys(layout.edges).join()}`);
  }
  const page = { x: 0, y: 0, width: layout.width, height: layout.height };
  const boxes = map.nodes.map(n => ({ name: n.name, box: nodeBox(layout, n.name) }));
  for (const edge of map.edges) {
    const points = routeOf(layout, edge.id);
    if (points.length < 2) problems.push(`${edge.id} has ${points.length} point(s)`);
    points.forEach((q, i) => {
      if (!contains(page, { x: q[0], y: q[1], width: 0, height: 0 })) {
        problems.push(`${edge.id} leaves the page at ${q.join()}`);
      }
      const p = points[i - 1];
      if (p && Math.abs(p[0] - q[0]) > EPS && Math.abs(p[1] - q[1]) > EPS) {
        problems.push(`${edge.id} has a diagonal segment ${p.join()} ${q.join()}`);
      }
    });
    const { first, last } = endsOf(layout, edge.id);
    if (!onBorder(first, nodeBox(layout, edge.from))) {
      problems.push(`${edge.id} does not start on the border of ${edge.from}`);
    }
    if (!onBorder(last, nodeBox(layout, edge.to))) {
      problems.push(`${edge.id} does not end on the border of ${edge.to}`);
    }
    for (const s of segmentsOf(layout, edge.id)) {
      for (const { name, box } of boxes) {
        if (
          s.x1 < box.x + box.width - INSIDE &&
          s.x2 > box.x + INSIDE &&
          s.y1 < box.y + box.height - INSIDE &&
          s.y2 > box.y + INSIDE
        ) {
          problems.push(`${show(s)} enters node ${name}`);
        }
      }
    }
  }
  return problems;
}

/** AC-03: parallel segments closer than 3 px share at most 3 px, between edges and within one. */
function overlapProblems(map: RouteMap, layout: RouteLayout): string[] {
  const problems: string[] = [];
  const segments = map.edges.flatMap(e => segmentsOf(layout, e.id));
  for (let i = 0; i < segments.length; i++) {
    const a = segments[i];
    if (!a) continue;
    for (let j = i + 1; j < segments.length; j++) {
      const b = segments[j];
      if (!b || a.vertical !== b.vertical) continue;
      const apart = a.vertical ? Math.abs(a.x1 - b.x1) : Math.abs(a.y1 - b.y1);
      if (apart >= 3) continue;
      const shared = a.vertical
        ? Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1)
        : Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1);
      if (shared > 3) problems.push(`${show(a)} runs over ${show(b)}`);
    }
  }
  return problems;
}

/** AC-04: labelAt on exactly the labeled choice/if/return edges; label boxes are free of everything. */
function labelProblems(map: RouteMap, layout: RouteLayout): string[] {
  const problems: string[] = [];
  const segments = map.edges.flatMap(e => segmentsOf(layout, e.id));
  const labels: Array<{ id: string; box: RouteLayoutBox }> = [];
  for (const edge of map.edges) {
    const label = labelOf(edge);
    const at = layout.edges[edge.id]?.labelAt;
    if (label === undefined) {
      if (at) problems.push(`${edge.id} has no label but has labelAt`);
      continue;
    }
    if (!at) {
      problems.push(`${edge.id} has a label but no labelAt`);
      continue;
    }
    labels.push({ id: edge.id, box: labelBox(label, at) });
  }
  const page = { x: 0, y: 0, width: layout.width, height: layout.height };
  labels.forEach(({ id, box }, i) => {
    if (!contains(page, box)) problems.push(`label of ${id} is outside the page`);
    for (const node of map.nodes) {
      if (overlaps(box, nodeBox(layout, node.name))) {
        problems.push(`label of ${id} covers node ${node.name}`);
      }
    }
    for (const other of labels.slice(i + 1)) {
      if (overlaps(box, other.box)) problems.push(`labels of ${id} and ${other.id} overlap`);
    }
    for (const s of segments) {
      if (
        s.edgeId !== id &&
        s.x1 < box.x + box.width - EPS &&
        s.x2 > box.x + EPS &&
        s.y1 < box.y + box.height - EPS &&
        s.y2 > box.y + EPS
      ) {
        problems.push(`${show(s)} crosses the label of ${id}`);
      }
    }
  });
  return problems;
}

/** AC-04, AC-06: the label of an edge that is not a self edge is centered on its own route. */
function labelOffRouteProblems(map: RouteMap, layout: RouteLayout): string[] {
  const problems: string[] = [];
  for (const edge of map.edges) {
    if (labelOf(edge) === undefined || edge.from === edge.to) continue;
    const at = layout.edges[edge.id]?.labelAt;
    if (!at) {
      problems.push(`${edge.id} has no labelAt`);
      continue;
    }
    const onRoute = segmentsOf(layout, edge.id).some(
      s => at[0] >= s.x1 - 1 && at[0] <= s.x2 + 1 && at[1] >= s.y1 - 1 && at[1] <= s.y2 + 1,
    );
    if (!onRoute) problems.push(`label of ${edge.id} at ${at.join()} is off its route`);
  }
  return problems;
}

/** AC-05: no scene, reachable or not, is above the entry scene. */
function aboveEntryProblems(map: RouteMap, layout: RouteLayout): string[] {
  if (map.entryScene === null) throw new Error('the map has no entry scene');
  const entryY = nodeBox(layout, map.entryScene).y;
  return map.nodes
    .filter(n => nodeBox(layout, n.name).y < entryY - EPS)
    .map(n => `${n.name} at y ${nodeBox(layout, n.name).y} is above the entry at y ${entryY}`);
}

function layoutProblems(map: RouteMap, layout: RouteLayout): string[] {
  return [
    ...boxProblems(map, layout),
    ...routeProblems(map, layout),
    ...overlapProblems(map, layout),
    ...labelProblems(map, layout),
  ];
}

function expectNoProblems(problems: string[]): void {
  expect(problems.slice(0, 20), `${problems.length} problem(s)`).toEqual([]);
}

/** Perpendicular segments of two different edges that cross inside both of them. */
function countCrossings(map: RouteMap, layout: RouteLayout): number {
  const segments = map.edges.flatMap(e => segmentsOf(layout, e.id));
  const horizontals = segments.filter(s => !s.vertical);
  let count = 0;
  for (const v of segments) {
    if (!v.vertical) continue;
    for (const h of horizontals) {
      if (
        v.edgeId !== h.edgeId &&
        v.x1 > h.x1 + INSIDE &&
        v.x1 < h.x2 - INSIDE &&
        h.y1 > v.y1 + INSIDE &&
        h.y1 < v.y2 - INSIDE
      ) {
        count++;
      }
    }
  }
  return count;
}

/** Segments shorter than 30 px that are neither the first nor the last one of their edge. */
function shortMiddleSegments(map: RouteMap, layout: RouteLayout): string[] {
  return map.edges
    .filter(e => e.from !== e.to)
    .flatMap(e => segmentsOf(layout, e.id).slice(1, -1))
    .filter(s => s.x2 - s.x1 + (s.y2 - s.y1) < 30)
    .map(show);
}

// ---------- Synthetic map for TC-10: 500 nodes, 800 edges, 20 files ----------

const LARGE_NODES = 500;
const LARGE_EDGES = 800;
const LARGE_FILES = 20;
const LARGE_UNREACHABLE = 10;
/** Scenes of file-05 whose only edge comes from the entry file. */
const LARGE_ISOLATED_REACHABLE = [130, 131, 132, 133, 134] as const;
/** Scene of the entry file (file-00) that reaches each of them by a goto. */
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
  // Isolated reachable scenes: reached only by a cross-file goto from the entry file.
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

// ---------- Hand-built layouts for TC-06 ----------

interface HandEdge {
  id: string;
  from: string;
  to: string;
  points: Point[];
  /** Default: `choice` with a label, `goto` without one. */
  kind?: RouteMapEdgeKind;
  label?: string;
  labelAt?: Point;
}

interface HandLayout {
  nodes: Record<string, [x: number, y: number]>;
  edges: HandEdge[];
}

const HAND_WIDTH = 1000;
const HAND_HEIGHT = 700;

/**
 * Edge `main` leaves A downward, jogs 30 px to the right at y 200, goes down and enters B after a
 * 200 px horizontal run, so only its `from` end can be straightened: the attach point moves from
 * x 170 to x 200 and the new vertical runs from y 60 to y 260.
 */
const MAIN_POINTS: Point[] = [
  [170, 60],
  [170, 200],
  [200, 200],
  [200, 260],
  [400, 260],
  [400, 360],
];
const MAIN_STRAIGHT: Point[] = [
  [200, 60],
  [200, 260],
  [400, 260],
  [400, 360],
];

interface Obstacle {
  nodes?: HandLayout['nodes'];
  edges?: HandEdge[];
  points?: Point[];
  label?: string;
  labelAt?: Point;
}

function handCase(obstacle: Obstacle = {}): HandLayout {
  const main: HandEdge = {
    id: 'main',
    from: 'A',
    to: 'B',
    points: obstacle.points ?? MAIN_POINTS,
  };
  if (obstacle.label !== undefined) main.label = obstacle.label;
  if (obstacle.labelAt) main.labelAt = obstacle.labelAt;
  return {
    nodes: { A: [100, 0], B: [305, 360], ...obstacle.nodes },
    edges: [main, ...(obstacle.edges ?? [])],
  };
}

/** Another edge that comes from P on the right, runs down at `x` from y 100 to y 160 and returns to Q. */
function neighbour(x: number, extra: Partial<HandEdge> = {}, y = 100): Obstacle {
  return {
    nodes: { P: [500, y - 40], Q: [500, y + 30] },
    edges: [
      {
        id: 'other',
        from: 'P',
        to: 'Q',
        points: [
          [500, y],
          [x, y],
          [x, y + 60],
          [500, y + 60],
        ],
        ...extra,
      },
    ],
  };
}

/** The same drawing upside down with every edge reversed: the `from` end becomes the `to` end. */
function upsideDown(hand: HandLayout): HandLayout {
  const flip = ([x, y]: Point): Point => [x, HAND_HEIGHT - y];
  return {
    nodes: Object.fromEntries(
      Object.entries(hand.nodes).map(([name, [x, y]]) => [
        name,
        [x, HAND_HEIGHT - y - NODE_HEIGHT],
      ]),
    ),
    edges: hand.edges.map(e => ({
      ...e,
      from: e.to,
      to: e.from,
      points: e.points.map(flip).reverse(),
      ...(e.labelAt ? { labelAt: flip(e.labelAt) } : {}),
    })),
  };
}

function realize(hand: HandLayout): { map: RouteMap; layout: RouteLayout } {
  const map = makeMap('A', [['f', Object.keys(hand.nodes)]], []);
  const layout: RouteLayout = {
    width: HAND_WIDTH,
    height: HAND_HEIGHT,
    clusters: [{ fileId: 'f', x: 0, y: 0, width: HAND_WIDTH, height: HAND_HEIGHT }],
    nodes: {},
    edges: {},
  };
  for (const [name, [x, y]] of Object.entries(hand.nodes)) {
    layout.nodes[name] = { x, y, width: NODE_WIDTH, height: NODE_HEIGHT };
  }
  hand.edges.forEach((e, i) => {
    const edge: RouteMapEdge = {
      id: e.id,
      from: e.from,
      to: e.to,
      kind: e.kind ?? (e.label === undefined ? 'goto' : 'choice'),
      branchCost: 0,
      sourceIndex: i,
      pinnable: true,
    };
    if (e.label !== undefined) edge.label = e.label;
    map.edges.push(edge);
    layout.edges[e.id] = e.labelAt
      ? { points: e.points, labelAt: e.labelAt }
      : { points: e.points };
  });
  return { map, layout };
}

function straightened(hand: HandLayout): RouteLayout {
  const { map, layout } = realize(hand);
  return straightenEdgeEnds(map, layout);
}

const ENDS = [
  ['from', (hand: HandLayout) => hand],
  ['to', upsideDown],
] as const;

/** Checks both ends: the hand drawing for `from`, the upside-down one for `to`. */
function expectMain(hand: HandLayout, expected: Point[]): void {
  for (const [end, turn] of ENDS) {
    const input = turn(hand);
    const result = straightened(input);
    const wanted = turn({
      nodes: {},
      edges: [{ id: 'main', from: 'A', to: 'B', points: expected }],
    });
    expect(corners(routeOf(result, 'main')), `${end} end`).toEqual(wanted.edges[0]?.points);
    // Nothing else moves.
    for (const edge of input.edges) {
      expect(result.edges[edge.id]?.labelAt, `${end} end, label of ${edge.id}`).toEqual(
        edge.labelAt,
      );
      if (edge.id === 'main') continue;
      expect(corners(routeOf(result, edge.id)), `${end} end, ${edge.id}`).toEqual(edge.points);
    }
  }
}

const expectStraightened = (obstacle: Obstacle): void =>
  expectMain(handCase(obstacle), MAIN_STRAIGHT);
const expectKept = (obstacle: Obstacle): void =>
  expectMain(handCase(obstacle), obstacle.points ?? MAIN_POINTS);

// ---------- Tests ----------

describe('TC-01: layout of a three-file map (AC-01, AC-02, AC-03)', () => {
  it('TC-01: layoutRouteMap returns a Promise of the layout', async () => {
    const pending: unknown = layoutRouteMap(fixtureMap());
    expect(pending).toBeInstanceOf(Promise);
    await pending;
  });

  it('TC-01: nodes, clusters and edges are complete and keep every invariant', async () => {
    const map = fixtureMap();
    expectNoProblems(layoutProblems(map, await layoutRouteMap(map)));
  });

  it('TC-01: scenes named like a file id, their own or another one, are all laid out', async () => {
    const map = makeMap(
      'main',
      [
        ['main', ['main', 'school', 'root']],
        ['school', ['endings', 'f-x']],
        ['endings', ['start']],
      ],
      [
        choice('main', 'school', 'School'),
        goto('main', 'endings'),
        goto('school', 'root'),
        goto('endings', 'start'),
        goto('start', 'main'),
      ],
      ['f-x'],
    );
    const layout = await layoutRouteMap(map);
    expect(Object.keys(layout.nodes)).toHaveLength(6);
    expect(layout.clusters).toHaveLength(3);
    expectNoProblems([...layoutProblems(map, layout), ...aboveEntryProblems(map, layout)]);
  });
});

describe('TC-02: small maps (AC-01, AC-02, AC-04)', () => {
  it('TC-02: a map without nodes gives an empty layout', async () => {
    const layout = await layoutRouteMap({ entryScene: 'start', nodes: [], edges: [] });
    expect(layout.nodes).toEqual({});
    expect(layout.edges).toEqual({});
    expect(layout.clusters).toEqual([]);
    expect(Number.isFinite(layout.width)).toBe(true);
    expect(Number.isFinite(layout.height)).toBe(true);
  });

  it('TC-02: a map with one scene', async () => {
    const map = makeMap('start', [['main', ['start']]], []);
    const layout = await layoutRouteMap(map);
    expect(Object.keys(layout.nodes)).toEqual(['start']);
    expectNoProblems(layoutProblems(map, layout));
  });

  it('TC-02: one scene with a labeled edge to itself', async () => {
    const map = makeMap('start', [['main', ['start']]], [choice('start', 'start', 'Once more')]);
    const layout = await layoutRouteMap(map);
    expect(layout.edges['start|choice|start|0']?.labelAt).toBeDefined();
    expect(corners(routeOf(layout, 'start|choice|start|0')).length).toBeGreaterThanOrEqual(3);
    expectNoProblems(layoutProblems(map, layout));
  });

  it.each([['missing'], [null]])(
    'TC-02: entryScene %s, not in the map, does not fail',
    async entryScene => {
      const map = makeMap(
        entryScene,
        [
          ['main', ['a', 'b']],
          ['other', ['c']],
        ],
        [goto('a', 'b'), goto('b', 'c'), goto('c', 'a')],
        ['a', 'b', 'c'],
      );
      expectNoProblems(layoutProblems(map, await layoutRouteMap(map)));
    },
  );
});

describe('TC-03: edge labels (AC-04)', () => {
  it('TC-03: only choice and if edges with a non-empty label have labelAt', async () => {
    const map = makeMap(
      'a',
      [['main', ['a', 'b', 'c', 'd', 'e']]],
      [
        choice('a', 'b', 'Go'),
        branch('a', 'c', 'if x'),
        choice('a', 'd', ''),
        branch('b', 'd', ''),
        { ...goto('b', 'e'), label: 'not shown' },
        { ...call('c', 'e'), label: 'not shown' },
      ],
    );
    const layout = await layoutRouteMap(map);
    expect(map.edges.filter(e => layout.edges[e.id]?.labelAt).map(e => e.id)).toEqual([
      'a|choice|b|0',
      'a|if|c|0',
    ]);
    expectNoProblems(layoutProblems(map, layout));
  });

  it.each([
    ['the compiled fixture', fixtureMap],
    ['the five-file map', sampleProjectMap],
  ])('TC-03: label boxes of %s are free and centered on their own route', async (_name, make) => {
    const map = make();
    const layout = await layoutRouteMap(map);
    expect(map.edges.filter(e => labelOf(e) !== undefined).length).toBeGreaterThan(4);
    expectNoProblems([...labelProblems(map, layout), ...labelOffRouteProblems(map, layout)]);
  });
});

describe('TC-04: no scene is above the entry (AC-05)', () => {
  const cases: Array<[name: string, map: RouteMap]> = [
    [
      'the entry file is last in the file list',
      makeMap(
        'start',
        [
          ['one', ['a', 'b']],
          ['two', ['c', 'd']],
          ['main', ['start', 'e']],
        ],
        [goto('start', 'a'), goto('a', 'b'), goto('b', 'c'), goto('c', 'd'), goto('d', 'e')],
      ),
    ],
    [
      'loops go back to the entry, from its own file and from another one',
      makeMap(
        'start',
        [
          ['main', ['start', 'a', 'b']],
          ['two', ['c']],
        ],
        [
          goto('start', 'a'),
          goto('a', 'b'),
          choice('b', 'start', 'Again'),
          goto('b', 'c'),
          choice('c', 'start', 'Restart'),
        ],
      ),
    ],
    [
      'a file declared first has only unreachable scenes and no edge to the entry',
      makeMap(
        'start',
        [
          ['drafts', ['x', 'y', 'z']],
          ['main', ['start', 'a']],
        ],
        [goto('start', 'a'), goto('x', 'y')],
        ['x', 'y', 'z'],
      ),
    ],
    [
      'a file declared first has only unreachable scenes, with an edge to the entry',
      makeMap(
        'start',
        [
          ['drafts', ['x', 'y', 'z']],
          ['main', ['start', 'a']],
        ],
        [goto('start', 'a'), goto('x', 'y'), goto('y', 'start')],
        ['x', 'y', 'z'],
      ),
    ],
    [
      'unreachable u3 -> u2 -> u1 in the entry file, declared u1, u2, u3',
      makeMap(
        'start',
        [['main', ['u1', 'u2', 'u3', 'start', 'a']]],
        [goto('u3', 'u2'), goto('u2', 'u1'), goto('start', 'a')],
        ['u1', 'u2', 'u3'],
      ),
    ],
    [
      'unreachable u3 -> u2 -> u1 in another file, declared u1, u2, u3',
      makeMap(
        'start',
        [
          ['drafts', ['u1', 'u2', 'u3']],
          ['main', ['start', 'a']],
        ],
        [goto('u3', 'u2'), goto('u2', 'u1'), goto('start', 'a')],
        ['u1', 'u2', 'u3'],
      ),
    ],
    [
      'unreachable scenes of the entry file lead into the entry and a reachable scene',
      makeMap(
        'start',
        [['main', ['u1', 'u2', 'start', 'a']]],
        [goto('u1', 'start'), goto('u2', 'a'), goto('start', 'a')],
        ['u1', 'u2'],
      ),
    ],
    [
      'three files point at each other in a circle',
      makeMap(
        'start',
        [
          ['three', ['c1', 'c2']],
          ['two', ['b1', 'b2']],
          ['main', ['start', 'a2']],
        ],
        [
          goto('start', 'b1'),
          goto('b1', 'b2'),
          goto('b2', 'c1'),
          goto('c1', 'c2'),
          goto('c2', 'a2'),
          goto('a2', 'b1'),
          goto('c1', 'b1'),
          goto('b2', 'start'),
        ],
      ),
    ],
    [
      'the entry has no edge',
      makeMap(
        'start',
        [
          ['other', ['x', 'y']],
          ['main', ['a', 'b', 'start']],
        ],
        [goto('a', 'b'), goto('x', 'y'), goto('y', 'a')],
        ['x', 'y', 'a', 'b'],
      ),
    ],
    ['the compiled fixture', fixtureMap()],
    ['the five-file map', sampleProjectMap()],
  ];

  it.each(cases)('TC-04: %s', async (_name, map) => {
    const layout = await layoutRouteMap(map);
    expectNoProblems([...aboveEntryProblems(map, layout), ...layoutProblems(map, layout)]);
  });
});

describe('TC-05: call and return (AC-02, AC-05)', () => {
  const map = makeMap(
    'start',
    [
      ['main', ['start', 'near', 'after']],
      ['lib', ['far', 'menu']],
    ],
    [
      call('start', 'near'),
      ret('near', 'start'),
      call('near', 'far'),
      ret('far', 'near'),
      choiceCall('start', 'menu', 'Menu'),
      ret('menu', 'start'),
      goto('start', 'after'),
      // A call that goes up: start is already placed above after.
      call('after', 'start'),
      ret('start', 'after'),
    ],
  );

  it.each([
    ['in one file', 'start|call|near|0', 'near|return|start|0', 1],
    ['between two files', 'near|call|far|0', 'far|return|near|0', 1],
    ['from a choice', 'start|choice|menu|0', 'menu|return|start|0', 1],
    ['drawn upward', 'after|call|start|0', 'start|return|after|0', -1],
  ])('TC-05: a call %s and its return go opposite ways', async (_name, callId, returnId, down) => {
    const layout = await layoutRouteMap(map);
    expectNoProblems(layoutProblems(map, layout));
    const direction = (id: string): number => {
      const { first, last } = endsOf(layout, id);
      return Math.sign(last[1] - first[1]);
    };
    expect(direction(callId)).toBe(down);
    expect(direction(returnId)).toBe(-down);
  });

  it('TC-05: buildElkGraph reports exactly the edges drawn upward in the compiled fixture', () => {
    const { flippedEdgeIds } = buildElkGraph(fixtureMap());
    expect([...flippedEdgeIds].sort()).toEqual(
      ['hub|if|prologue|0', 'prologue.sub|return|prologue|0', 'unused|goto|side|0'].sort(),
    );
  });
});

describe('TC-06: straightenEdgeEnds (AC-06)', () => {
  it('TC-06: a 30 px jog is removed at the from end and at the to end', () => {
    expectStraightened({});
  });

  it('TC-06: a single 20 px jog between two nodes is removed by moving the from end', () => {
    const result = straightened({
      nodes: { A: [100, 0], B: [110, 200] },
      edges: [
        {
          id: 'main',
          from: 'A',
          to: 'B',
          points: [
            [180, 60],
            [180, 130],
            [200, 130],
            [200, 200],
          ],
        },
      ],
    });
    expect(corners(routeOf(result, 'main'))).toEqual([
      [200, 60],
      [200, 200],
    ]);
  });

  it('TC-06: when the from end cannot move, the same jog is removed by moving the to end', () => {
    const result = straightened({
      // x 200 is outside A, x 180 is inside both nodes.
      nodes: { A: [0, 0], B: [110, 200] },
      edges: [
        {
          id: 'main',
          from: 'A',
          to: 'B',
          points: [
            [180, 60],
            [180, 130],
            [200, 130],
            [200, 200],
          ],
        },
      ],
    });
    expect(corners(routeOf(result, 'main'))).toEqual([
      [180, 60],
      [180, 200],
    ]);
  });

  it('TC-06: jogs at both ends of one edge are removed', () => {
    const result = straightened({
      nodes: { A: [100, 0], B: [305, 360] },
      edges: [
        {
          id: 'main',
          from: 'A',
          to: 'B',
          points: [
            [180, 60],
            [180, 100],
            [200, 100],
            [200, 200],
            [400, 200],
            [400, 300],
            [420, 300],
            [420, 360],
          ],
        },
      ],
    });
    expect(corners(routeOf(result, 'main'))).toEqual([
      [200, 60],
      [200, 200],
      [400, 200],
      [400, 360],
    ]);
  });

  it('TC-06: a jog of 40 px stays, a jog of 39 px is removed', () => {
    const jog = (x: number): Point[] => [[x, 60], [x, 200], ...MAIN_POINTS.slice(2)];
    expectKept({ points: jog(160) });
    expectStraightened({ points: jog(161) });
  });

  it('TC-06: kept when the new line would run through another node', () => {
    expectKept({ nodes: { N: [190, 100] } });
    expectStraightened({ nodes: { N: [215, 100] } });
  });

  it('TC-06: kept when the new line would run through the node at the other end of the edge', () => {
    const points: Point[] = [
      [170, 60],
      [170, 200],
      [200, 200],
      [200, 260],
      [370, 260],
      [370, 160],
    ];
    expectKept({ nodes: { B: [190, 100] }, points });
    expectMain(handCase({ nodes: { B: [215, 100] }, points }), [[200, 60], ...points.slice(3)]);
  });

  it('TC-06: kept when the new line would pass less than 8 px from another node', () => {
    expectKept({ nodes: { N: [201, 100] } });
    expectKept({ nodes: { N: [207, 100] } });
    expectStraightened({ nodes: { N: [208, 100] } });
  });

  it('TC-06: kept when the new line would pass less than 8 px from a node on its left', () => {
    const points: Point[] = [[230, 60], [230, 200], ...MAIN_POINTS.slice(2)];
    expectKept({ nodes: { N: [9, 100] }, points });
    expectMain(handCase({ nodes: { N: [2, 100] }, points }), MAIN_STRAIGHT);
  });

  it('TC-06: kept when the new line would run less than 8 px beside another edge', () => {
    expectKept(neighbour(205));
    expectKept(neighbour(207));
    expectStraightened(neighbour(208));
  });

  it('TC-06: an edge on nearly the same x but further along does not stop the move', () => {
    expectStraightened(neighbour(205, {}, 280));
  });

  it('TC-06: kept when the new line would touch the label of another edge', () => {
    // The label box is 82 px wide around x 230: it covers x 200 but not the old x 170.
    expectKept(neighbour(230, { label: 'Ten chars!', labelAt: [230, 130] }));
    // 44 px wide: it ends 8 px before x 200.
    expectStraightened(neighbour(230, { label: 'Go', labelAt: [230, 130] }));
  });

  it('TC-06: kept when the label of the edge itself sits on the part that moves', () => {
    expectKept({ label: 'Go', labelAt: [170, 130] });
    expectKept({ label: 'Go', labelAt: [185, 200] });
  });

  it('TC-06: a label of the edge itself on another part does not stop the move', () => {
    expectStraightened({ label: 'Go', labelAt: [300, 260] });
    expectStraightened({ label: 'Go', labelAt: [400, 310] });
  });

  it('TC-06: kept when the new x is not 10 px inside the border of the node', () => {
    const shifted = (x: number, newX: number): Point[] => [
      [x, 60],
      [x, 200],
      [newX, 200],
      [newX, 260],
      [400, 260],
      [400, 360],
    ];
    // A spans x 100 to 290.
    expectKept({ points: shifted(250, 281) });
    expectMain(handCase({ points: shifted(250, 280) }), [[280, 60], ...shifted(250, 280).slice(3)]);
    expectKept({ points: shifted(140, 109) });
    expectMain(handCase({ points: shifted(140, 110) }), [[110, 60], ...shifted(140, 110).slice(3)]);
  });

  it('TC-06: kept when the move would add a crossing, not when it keeps the same number', () => {
    // The other edge turns at x 185, between the old and the new line.
    expectKept(neighbour(185));
    // It turns at x 215: no crossing before or after.
    expectStraightened(neighbour(215));
    // It turns at x 120: two crossings before and after.
    expectStraightened(neighbour(120));
  });

  it('TC-06: returns a new layout, leaves the input alone and gives a plain value', () => {
    const { map, layout } = realize(handCase());
    const mapBefore = structuredClone(map);
    const layoutBefore = structuredClone(layout);
    const result = straightenEdgeEnds(map, layout);
    expect(result).not.toBe(layout);
    expect(layout).toEqual(layoutBefore);
    expect(map).toEqual(mapBefore);
    expect(corners(routeOf(result, 'main'))).toEqual(MAIN_STRAIGHT);
    const { edges: _edges, ...rest } = result;
    const { edges: _before, ...restBefore } = layoutBefore;
    expect(rest).toEqual(restBefore);
  });
});

describe('TC-07: quality on the five-file map (AC-01..AC-04, AC-07, AC-07b)', () => {
  it('TC-07: the fixture matches section 5.1', () => {
    const map = sampleProjectMap();
    expect(map.nodes).toHaveLength(33);
    expect(map.edges).toHaveLength(39);
    expect(map.nodes.filter(n => !n.reachable)).toHaveLength(8);
  });

  it('TC-07: at most 3 crossings, at most 2 short middle segments, at most 1850 px high', async () => {
    const map = sampleProjectMap();
    const layout = await layoutRouteMap(map);
    expectNoProblems(layoutProblems(map, layout));
    expect(countCrossings(map, layout)).toBeLessThanOrEqual(3);
    expect(shortMiddleSegments(map, layout).length).toBeLessThanOrEqual(2);
    expect(layout.height).toBeLessThanOrEqual(1850);
  });

  it('TC-07: the layout already has its edge ends straightened (AC-06)', async () => {
    const map = sampleProjectMap();
    const layout = await layoutRouteMap(map);
    expect(straightenEdgeEnds(map, layout)).toEqual(layout);
  });

  it('TC-07: a scene reached by a short and a long way is placed by the short one', async () => {
    const map = makeMap(
      'start',
      [['main', ['start', 'a', 'b', 'c', 'goal']]],
      [
        goto('start', 'a'),
        goto('a', 'b'),
        goto('b', 'c'),
        goto('c', 'goal'),
        choice('start', 'goal', 'Skip'),
      ],
    );
    const layout = await layoutRouteMap(map);
    expect(nodeBox(layout, 'goal').y).toBeLessThan(nodeBox(layout, 'c').y);
    const { first, last } = endsOf(layout, 'c|goto|goal|0');
    expect(last[1]).toBeLessThan(first[1]);
    expect([...buildElkGraph(map).flippedEdgeIds]).toEqual(['c|goto|goal|0']);
  });
});

describe('TC-08: scenes without edges sit in a grid (AC-08)', () => {
  function rowSizes(layout: RouteLayout, names: string[]): number[] {
    const rows = new Map<number, number>();
    for (const name of names) {
      const y = Math.round(nodeBox(layout, name).y);
      rows.set(y, (rows.get(y) ?? 0) + 1);
    }
    return [...rows.values()];
  }
  const lone = Array.from({ length: 9 }, (_, i) => `note_${i + 1}`);

  it.each<[string, Array<[string, string[]]>]>([
    [
      'in another file than the entry',
      [
        ['main', ['start']],
        ['notes', lone],
      ],
    ],
    ['in the file of the entry', [['main', ['start', ...lone]]]],
  ])('TC-08: 9 lone scenes %s take 3 rows of at most 4', async (_name, files) => {
    const map = makeMap('start', files, [], lone);
    const layout = await layoutRouteMap(map);
    const rows = rowSizes(layout, lone);
    expect(rows).toHaveLength(3);
    expect(Math.max(...rows)).toBeLessThanOrEqual(4);
    expectNoProblems([...aboveEntryProblems(map, layout), ...layoutProblems(map, layout)]);
  });

  it('TC-08: lone scenes beside linked ones still take at most 4 places per row', async () => {
    const layout = await layoutRouteMap(fixtureMap());
    const orphans = ['orphan_d', 'orphan_e', 'orphan_f', 'orphan_g', 'orphan_h'];
    expect(Math.max(...rowSizes(layout, orphans))).toBeLessThanOrEqual(4);
  });
});

describe('TC-09: the layout is repeatable (AC-09)', () => {
  it('TC-09: the same map, or a copy of it, gives an equal layout and is not changed', async () => {
    const map = sampleProjectMap();
    const before = structuredClone(map);
    const first = await layoutRouteMap(map);
    const second = await layoutRouteMap(map);
    const fromCopy = await layoutRouteMap(structuredClone(map));
    expect(second).toEqual(first);
    expect(fromCopy).toEqual(first);
    expect(map).toEqual(before);
  });

  it('TC-09: buildElkGraph gives equal graphs and does not change the map', () => {
    const map = sampleProjectMap();
    const before = structuredClone(map);
    expect(buildElkGraph(map)).toEqual(buildElkGraph(map));
    expect(map).toEqual(before);
  });
});

describe('TC-10: large maps (AC-05, AC-10)', () => {
  const TIMEOUT_MS = 30_000;
  let large: Promise<{ map: RouteMap; layout: RouteLayout; ms: number }> | undefined;
  /** Laid out once, on first use, and shared by the tests below. */
  function largeLayout(): Promise<{ map: RouteMap; layout: RouteLayout; ms: number }> {
    large ??= (async () => {
      const map = makeLargeMap();
      const start = performance.now();
      const layout = await layoutRouteMap(map);
      return { map, layout, ms: performance.now() - start };
    })();
    return large;
  }

  it('TC-10: the synthetic map has 500 nodes, 800 edges and 20 files, with back and return edges', () => {
    const map = makeLargeMap();
    expect(map.nodes).toHaveLength(LARGE_NODES);
    expect(map.edges).toHaveLength(LARGE_EDGES);
    expect(new Set(map.nodes.map(n => n.fileId)).size).toBe(LARGE_FILES);
    expect(new Set(map.edges.map(e => e.id)).size).toBe(LARGE_EDGES);
    expect(map.edges.some(e => e.kind === 'return')).toBe(true);
    const index = new Map(map.nodes.map((n, i) => [n.name, i]));
    expect(
      map.edges.some(e => e.kind !== 'return' && (index.get(e.to) ?? 0) < (index.get(e.from) ?? 0)),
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

  it(
    'TC-10: the 500-scene map keeps every invariant and is laid out in under 15 seconds',
    async () => {
      const { map, layout, ms } = await largeLayout();
      expectNoProblems([...layoutProblems(map, layout), ...aboveEntryProblems(map, layout)]);
      expect(ms).toBeLessThan(15_000);
    },
    TIMEOUT_MS,
  );

  it(
    'TC-03: every label of the 500-scene map is centered on its own route',
    async () => {
      const { map, layout } = await largeLayout();
      expectNoProblems(labelOffRouteProblems(map, layout));
    },
    TIMEOUT_MS,
  );

  it('TC-10: the ELK graph of a 3000-scene chain is built in under 1 second', () => {
    const names = Array.from({ length: 3000 }, (_, i) => `s${i}`);
    const map = makeMap(
      's0',
      [['main', names]],
      names.slice(1).map((name, i) => goto(`s${i}`, name)),
    );
    const start = performance.now();
    const { graph, flippedEdgeIds } = buildElkGraph(map);
    const ms = performance.now() - start;
    expect(graph.children).toHaveLength(1);
    expect(graph.children?.[0]?.children).toHaveLength(3000);
    expect(graph.edges).toHaveLength(2999);
    expect(flippedEdgeIds.size).toBe(0);
    expect(ms).toBeLessThan(1000);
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

// ---------- TASK-route-map-return-source, Phase 2 ----------

describe('TASK-route-map-return-source TC-16: labels of return edges (AC-11)', () => {
  // shop goes on to counter (same file) and back to start; bank goes on to vault (other file).
  const RETURN_MAIN_VNS = `define flag = false

scene start {
  "start"
  call shop
  call bell
  call bank
  if flag {
    return
  }
  choice {
    "Look around": goto yard
    "Leave": goto yard
  }
}

scene shop {
  if flag {
    goto start
  }
  goto counter
}

scene counter {
  "counter"
  return
}

scene bell {
  "bell"
  return
}

scene yard {
  end
}
`;
  const RETURN_BANK_VNS = `scene bank {
  goto vault
}

scene vault {
  "vault"
  return
}
`;
  const IN_FILE = 'counter|return|start|0';
  const CROSS_FILE = 'vault|return|start|0';
  const SELF = 'start|return|start|0';
  const PLAIN = 'bell|return|start|0';

  function returnMap(): RouteMap {
    const files: ScriptFile[] = [
      { id: 'f-main', name: 'main.vns', content: RETURN_MAIN_VNS, order: 0, version: 1 },
      { id: 'f-bank', name: 'bank.vns', content: RETURN_BANK_VNS, order: 1, version: 1 },
    ];
    const result = new Compiler().compile(files);
    expect(result.errors).toBeUndefined();
    if (!result.program) throw new Error('expected a compiled program');
    const map = buildRouteMap(result.program);
    // Guard the fixture: three labeled return edges and a plain one.
    const returns = map.edges.filter(e => e.kind === 'return');
    expect(Object.fromEntries(returns.map(e => [e.id, e.label]))).toEqual({
      [IN_FILE]: 'return (shop)',
      [CROSS_FILE]: 'return (bank)',
      [SELF]: 'return (shop)',
      [PLAIN]: undefined,
    });
    return map;
  }

  it('TC-16: return edges in one file, between files and to the scene itself get a place for their label', async () => {
    const map = returnMap();
    const layout = await layoutRouteMap(map);
    for (const id of [IN_FILE, CROSS_FILE, SELF]) {
      expect(layout.edges[id]?.labelAt, id).toBeDefined();
    }
    expect(layout.edges[PLAIN]).toBeDefined();
    expect(layout.edges[PLAIN]?.labelAt).toBeUndefined();
    expectNoProblems([
      ...layoutProblems(map, layout),
      ...labelOffRouteProblems(map, layout),
      ...aboveEntryProblems(map, layout),
    ]);
  });

  it('TC-16: several returns into one scene, short and longer than 24 characters, keep every invariant', async () => {
    const map = makeMap(
      'start',
      [
        ['main', ['start', 'shop', 'counter', 'bell', 'after']],
        ['lib', ['bank', 'library', 'vault']],
      ],
      [
        call('start', 'shop'),
        call('start', 'bank'),
        call('start', 'library'),
        call('start', 'bell'),
        choice('start', 'after', 'Leave'),
        goto('shop', 'counter'),
        branch('shop', 'vault', 'if rich'),
        goto('bank', 'vault'),
        goto('library', 'vault'),
        retVia('counter', 'start', ['shop']),
        retVia('vault', 'start', ['shop', 'bank', 'library']),
        ret('bell', 'start'),
      ],
    );
    const layout = await layoutRouteMap(map);
    expectNoProblems([
      ...layoutProblems(map, layout),
      ...labelOffRouteProblems(map, layout),
      ...aboveEntryProblems(map, layout),
    ]);
  });

  it.each([
    ['a', 'return (a)'],
    ['short', 'return (shop)'],
    ['24 characters', 'return (abcdefghijklmno)'],
    ['25 characters', 'return (abcdefghijklmnop)'],
    ['much longer', 'return (shop, bank, library, counter)'],
  ])(
    'TC-16: buildElkGraph reserves the same box for a return label as for a choice label (%s)',
    (_name, label) => {
      const map = makeMap(
        'start',
        [['main', ['start', 'shop', 'counter', 'bell']]],
        [
          choice('start', 'shop', label),
          { ...ret('counter', 'start'), label, callees: ['shop'] },
          ret('bell', 'start'),
        ],
      );
      const { graph } = buildElkGraph(map);
      const labelsOf = (id: string) => graph.edges?.find(e => e.id.endsWith(id))?.labels;
      const reserved = labelsOf('counter|return|start|0');
      expect(reserved).toHaveLength(1);
      expect(reserved?.[0]?.width).toBeCloseTo(labelBox(label, [0, 0]).width);
      expect(reserved?.[0]?.height).toBe(LABEL_HEIGHT);
      expect(reserved).toEqual(labelsOf('start|choice|shop|0'));
      expect(labelsOf('bell|return|start|0')).toBeUndefined();
    },
  );

  it('TC-16: an edge end is not straightened when the new line would touch the label of a return edge', () => {
    // Same drawing as for the choice label in TC-06.
    expectKept(neighbour(230, { kind: 'return', label: 'Ten chars!', labelAt: [230, 130] }));
    expectStraightened(neighbour(230, { kind: 'return', label: 'Go', labelAt: [230, 130] }));
  });
});

describe('TASK-route-map-return-source TC-17: routeStructureKey and callees (AC-12)', () => {
  const COUNTER_RETURN = 'counter|return|start|0';
  const VAULT_RETURN = 'vault|return|start|0';

  function calleesMap(): RouteMap {
    return makeMap(
      'start',
      [['main', ['start', 'shop', 'bank', 'counter', 'vault']]],
      [
        call('start', 'shop'),
        call('start', 'bank'),
        choice('shop', 'counter', 'Ask'),
        branch('bank', 'counter', 'if rich'),
        goto('bank', 'vault'),
        retVia('counter', 'start', ['shop', 'bank']),
        ret('vault', 'start'),
      ],
    );
  }

  /** The key after setting `callees` of the given edges; undefined removes the field. */
  function keyWith(callees: Record<string, string[] | undefined>): string {
    const map = calleesMap();
    for (const [id, names] of Object.entries(callees)) {
      const edge = map.edges.find(e => e.id === id);
      if (!edge) throw new Error(`no edge ${id}`);
      if (names) edge.callees = names;
      else delete edge.callees;
    }
    return routeStructureKey(map);
  }

  it.each<[string, Record<string, string[] | undefined>]>([
    ['a scene is added', { [COUNTER_RETURN]: ['shop', 'bank', 'counter'] }],
    ['a scene is removed', { [COUNTER_RETURN]: ['shop'] }],
    ['the whole list is removed', { [COUNTER_RETURN]: undefined }],
    ['a plain return edge gets a list', { [VAULT_RETURN]: ['bank'] }],
    ['the order changes', { [COUNTER_RETURN]: ['bank', 'shop'] }],
    [
      'the list moves to another return edge',
      { [COUNTER_RETURN]: undefined, [VAULT_RETURN]: ['shop', 'bank'] },
    ],
  ])('TC-17: the key changes when %s', (_name, callees) => {
    expect(keyWith(callees)).not.toBe(routeStructureKey(calleesMap()));
  });

  it('TC-17: choice and if labels and lines do not change the key of a map with callees', () => {
    const map = calleesMap();
    const edited = structuredClone(map);
    for (const node of edited.nodes) node.line += 3;
    for (const edge of edited.edges) {
      edge.sourceIndex += 5;
      edge.loc = { fileId: 'main', line: 40 };
      if (edge.kind === 'choice' || edge.kind === 'if') edge.label = `${edge.label} (edited)`;
    }
    expect(routeStructureKey(edited)).toBe(routeStructureKey(map));
  });

  it('TC-17: a map without callees has a stable key', () => {
    const map = sampleProjectMap();
    expect(map.edges.some(e => e.callees !== undefined)).toBe(false);
    expect(routeStructureKey(sampleProjectMap())).toBe(routeStructureKey(map));
    expect(routeStructureKey(structuredClone(map))).toBe(routeStructureKey(map));
  });
});
