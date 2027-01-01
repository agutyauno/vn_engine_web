import type { ElkExtendedEdge, ElkLabel, ElkNode } from 'elkjs/lib/elk-api.js';
import type { RouteMap, RouteMapEdge, RouteMapNode } from '@vn-engine/shared-types';
import { runElkLayout } from './routeLayoutEngine';

const NODE_WIDTH = 190;
const NODE_HEIGHT = 60;
const MAX_EDGE_LABEL_CHARS = 24;
const EDGE_LABEL_HEIGHT = 18;
const EDGE_LABEL_MIN_WIDTH = 44;
const EDGE_LABEL_CHAR_WIDTH = 6.8;
const EDGE_LABEL_PADDING_X = 14;
const LONE_GRID_COLUMNS = 4;

const STRAIGHTEN_MAX_JOG_PX = 40;
const STRAIGHTEN_BORDER_MARGIN_PX = 10;
const STRAIGHTEN_CLEARANCE_PX = 8;
const COORD_EPS = 0.01;
const GEOM_EPS = 1e-6;
const CROSSING_INSIDE = 1;
const LABEL_HIT_TOLERANCE = 1;

const ROOT_ELK_ID = 'root';
const FILE_PREFIX = 'file:';
const NODE_PREFIX = 'node:';
const EDGE_PREFIX = 'edge:';
const HIDDEN_PREFIX = 'hidden:';

const COMMON_ELK_OPTIONS: Record<string, string> = {
  'elk.algorithm': 'layered',
  'elk.direction': 'DOWN',
  'elk.edgeRouting': 'ORTHOGONAL',
  'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
  'elk.spacing.nodeNode': '44',
  'elk.spacing.edgeEdge': '12',
  'elk.spacing.edgeNode': '16',
  'elk.layered.spacing.nodeNodeBetweenLayers': '30',
  'elk.layered.spacing.edgeEdgeBetweenLayers': '8',
  'elk.layered.spacing.edgeNodeBetweenLayers': '10',
  'elk.edgeLabels.inline': 'true',
};

const ROOT_ELK_OPTIONS: Record<string, string> = {
  ...COMMON_ELK_OPTIONS,
  'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
  'elk.json.edgeCoords': 'ROOT',
  'elk.json.shapeCoords': 'ROOT',
};

const FILE_ELK_OPTIONS: Record<string, string> = {
  ...COMMON_ELK_OPTIONS,
  'elk.padding': '[top=44,left=22,bottom=22,right=22]',
};

const LABEL_ELK_OPTIONS: Record<string, string> = {
  'elk.edgeLabels.inline': 'true',
  'elk.edgeLabels.placement': 'CENTER',
};

export interface RouteLayoutBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface RouteLayout {
  width: number;
  height: number;
  clusters: Array<RouteLayoutBox & { fileId: string }>;
  nodes: Record<string, RouteLayoutBox>;
  edges: Record<string, { points: Array<[number, number]>; labelAt?: [number, number] }>;
}

type Point = [number, number];

interface Segment2D {
  x1: number;
  x2: number;
  y1: number;
  y2: number;
}

interface EdgeGeometry {
  edgeId: string;
  points: Point[];
  hSegs: Segment2D[];
  vSegs: Segment2D[];
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

function getLabeledEdgeWidth(edge: RouteMapEdge): number | undefined {
  if (edge.kind !== 'choice' && edge.kind !== 'if' && edge.kind !== 'return') return undefined;
  if (edge.label === undefined || edge.label === '') return undefined;
  const visibleLen =
    edge.label.length > MAX_EDGE_LABEL_CHARS ? MAX_EDGE_LABEL_CHARS + 1 : edge.label.length;
  return Math.max(EDGE_LABEL_MIN_WIDTH, visibleLen * EDGE_LABEL_CHAR_WIDTH + EDGE_LABEL_PADDING_X);
}

function fileElkId(fileId: string): string {
  return `${FILE_PREFIX}${fileId}`;
}

function nodeElkId(name: string): string {
  return `${NODE_PREFIX}${name}`;
}

function edgeElkId(edgeId: string): string {
  return `${EDGE_PREFIX}${edgeId}`;
}

function hiddenElkId(index: number): string {
  return `${HIDDEN_PREFIX}${index}`;
}

function isCallEdge(edge: RouteMapEdge): boolean {
  return edge.kind === 'call' || (edge.kind === 'choice' && edge.action === 'call');
}

function computeNodeOrd(map: RouteMap, nodeIndexByName: ReadonlyMap<string, number>): Int32Array {
  const count = map.nodes.length;
  const adj: number[][] = Array.from({ length: count }, () => []);

  for (const edge of map.edges) {
    if (edge.kind === 'return') continue;
    const fromIdx = nodeIndexByName.get(edge.from);
    const toIdx = nodeIndexByName.get(edge.to);
    if (fromIdx === undefined || toIdx === undefined) continue;
    adj[fromIdx]?.push(toIdx);
  }

  const dist = new Int32Array(count).fill(-1);
  const entryIdx = map.entryScene !== null ? nodeIndexByName.get(map.entryScene) : undefined;
  if (entryIdx !== undefined) {
    dist[entryIdx] = 0;
    const queue: number[] = [entryIdx];
    let head = 0;
    while (head < queue.length) {
      const current = queue[head++];
      if (current === undefined) continue;
      const nextDist = (dist[current] ?? 0) + 1;
      const neighbors = adj[current];
      if (!neighbors) continue;
      for (const next of neighbors) {
        if ((dist[next] ?? -1) === -1) {
          dist[next] = nextDist;
          queue.push(next);
        }
      }
    }
  }

  const indices = Array.from({ length: count }, (_, i) => i);
  indices.sort((a, b) => {
    const da = dist[a] ?? -1;
    const db = dist[b] ?? -1;
    const ra = da === -1 ? Number.MAX_SAFE_INTEGER : da;
    const rb = db === -1 ? Number.MAX_SAFE_INTEGER : db;
    return ra !== rb ? ra - rb : a - b;
  });

  const ord = new Int32Array(count);
  for (let rank = 0; rank < indices.length; rank++) {
    const idx = indices[rank];
    if (idx !== undefined) {
      ord[idx] = rank;
    }
  }
  return ord;
}

function computeFileRanks(
  fileIdsInOrder: readonly string[],
  nodesByFile: ReadonlyMap<string, readonly RouteMapNode[]>,
  nodeIndexByName: ReadonlyMap<string, number>,
  ord: Int32Array,
): { fileRank: Map<string, number>; minNodeByFile: Map<string, string> } {
  const minOrdByFile = new Map<string, number>();
  const minNodeByFile = new Map<string, string>();

  for (const fileId of fileIdsInOrder) {
    const nodes = nodesByFile.get(fileId);
    if (!nodes) continue;
    let bestOrd = Number.MAX_SAFE_INTEGER;
    let bestName: string | undefined;
    for (const node of nodes) {
      const idx = nodeIndexByName.get(node.name);
      const nodeOrd =
        idx !== undefined ? (ord[idx] ?? Number.MAX_SAFE_INTEGER) : Number.MAX_SAFE_INTEGER;
      if (nodeOrd < bestOrd) {
        bestOrd = nodeOrd;
        bestName = node.name;
      }
    }
    minOrdByFile.set(fileId, bestOrd);
    if (bestName !== undefined) {
      minNodeByFile.set(fileId, bestName);
    }
  }

  const sortedFiles = [...fileIdsInOrder].sort((a, b) => {
    const oa = minOrdByFile.get(a) ?? Number.MAX_SAFE_INTEGER;
    const ob = minOrdByFile.get(b) ?? Number.MAX_SAFE_INTEGER;
    return oa - ob;
  });

  const fileRank = new Map<string, number>();
  sortedFiles.forEach((fileId, rank) => {
    fileRank.set(fileId, rank);
  });

  return { fileRank, minNodeByFile };
}

function shouldFlipNonReturn(
  fromNode: RouteMapNode,
  toNode: RouteMapNode,
  nodeIndexByName: ReadonlyMap<string, number>,
  ord: Int32Array,
  fileRank: ReadonlyMap<string, number>,
): boolean {
  if (fromNode.name === toNode.name) return false;
  if (fromNode.fileId !== toNode.fileId) {
    return (fileRank.get(toNode.fileId) ?? 0) < (fileRank.get(fromNode.fileId) ?? 0);
  }
  const fromIdx = nodeIndexByName.get(fromNode.name);
  const toIdx = nodeIndexByName.get(toNode.name);
  const fromOrd = fromIdx !== undefined ? (ord[fromIdx] ?? 0) : 0;
  const toOrd = toIdx !== undefined ? (ord[toIdx] ?? 0) : 0;
  return toOrd < fromOrd || (!fromNode.reachable && toNode.reachable);
}

function resolveFlippedEdgeIds(
  map: RouteMap,
  nodeByName: ReadonlyMap<string, RouteMapNode>,
  nodeIndexByName: ReadonlyMap<string, number>,
  ord: Int32Array,
  fileRank: ReadonlyMap<string, number>,
): Set<string> {
  const flippedEdgeIds = new Set<string>();
  const callFlipped = new Map<string, Map<string, boolean>>();

  for (const edge of map.edges) {
    if (edge.kind === 'return') continue;
    const fromNode = nodeByName.get(edge.from);
    const toNode = nodeByName.get(edge.to);
    if (!fromNode || !toNode) continue;

    const flipped = shouldFlipNonReturn(fromNode, toNode, nodeIndexByName, ord, fileRank);
    if (flipped) {
      flippedEdgeIds.add(edge.id);
    }
    if (isCallEdge(edge)) {
      let targets = callFlipped.get(edge.from);
      if (!targets) {
        targets = new Map<string, boolean>();
        callFlipped.set(edge.from, targets);
      }
      targets.set(edge.to, flipped);
    }
  }

  for (const edge of map.edges) {
    if (edge.kind !== 'return' || edge.from === edge.to) continue;
    const fromNode = nodeByName.get(edge.from);
    const toNode = nodeByName.get(edge.to);
    if (!fromNode || !toNode) continue;

    // Cạnh return B -> A luôn đi ngược chiều với lời gọi A -> B để hai đường chạy song song.
    const pairedCallFlipped = callFlipped.get(edge.to)?.get(edge.from);
    const flipped =
      pairedCallFlipped !== undefined
        ? !pairedCallFlipped
        : shouldFlipNonReturn(fromNode, toNode, nodeIndexByName, ord, fileRank);
    if (flipped) {
      flippedEdgeIds.add(edge.id);
    }
  }

  return flippedEdgeIds;
}

/**
 * Dựng đồ thị ELK từ `RouteMap`: xác định thứ tự BFS, chiều cạnh, cạnh ẩn AC-05/AC-08 và khung
 * file. Hàm thuần, đồng bộ.
 */
export function buildElkGraph(map: RouteMap): { graph: ElkNode; flippedEdgeIds: Set<string> } {
  const nodeIndexByName = new Map<string, number>();
  const nodeByName = new Map<string, RouteMapNode>();
  const fileIdsInOrder: string[] = [];
  const nodesByFile = new Map<string, RouteMapNode[]>();

  map.nodes.forEach((node, idx) => {
    nodeIndexByName.set(node.name, idx);
    nodeByName.set(node.name, node);
    let fileNodes = nodesByFile.get(node.fileId);
    if (!fileNodes) {
      fileNodes = [];
      nodesByFile.set(node.fileId, fileNodes);
      fileIdsInOrder.push(node.fileId);
    }
    fileNodes.push(node);
  });

  const ord = computeNodeOrd(map, nodeIndexByName);
  const { fileRank, minNodeByFile } = computeFileRanks(
    fileIdsInOrder,
    nodesByFile,
    nodeIndexByName,
    ord,
  );
  const flippedEdgeIds = resolveFlippedEdgeIds(map, nodeByName, nodeIndexByName, ord, fileRank);

  const hasSameFileIncoming = new Set<string>();
  const fileHasCrossIncoming = new Set<string>();
  const nodesWithAnyEdge = new Set<string>();
  const elkEdges: ElkExtendedEdge[] = [];

  for (const edge of map.edges) {
    nodesWithAnyEdge.add(edge.from);
    nodesWithAnyEdge.add(edge.to);

    const flipped = flippedEdgeIds.has(edge.id);
    const elkFrom = flipped ? edge.to : edge.from;
    const elkTo = flipped ? edge.from : edge.to;

    if (edge.from !== edge.to) {
      const fromFile = nodeByName.get(elkFrom)?.fileId;
      const toFile = nodeByName.get(elkTo)?.fileId;
      if (fromFile !== undefined && toFile !== undefined) {
        if (fromFile === toFile) {
          hasSameFileIncoming.add(elkTo);
        } else {
          fileHasCrossIncoming.add(toFile);
        }
      }
    }

    const labelWidth = getLabeledEdgeWidth(edge);
    const elkEdge: ElkExtendedEdge = {
      id: edgeElkId(edge.id),
      sources: [nodeElkId(elkFrom)],
      targets: [nodeElkId(elkTo)],
    };
    if (labelWidth !== undefined && edge.label !== undefined) {
      const label: ElkLabel = {
        text: edge.label,
        width: labelWidth,
        height: EDGE_LABEL_HEIGHT,
        layoutOptions: LABEL_ELK_OPTIONS,
      };
      elkEdge.labels = [label];
    }
    elkEdges.push(elkEdge);
  }

  const hiddenEdges: Array<{ from: string; to: string }> = [];

  // AC-08: ghép cạnh ẩn cột (i -> i + 4) cho các scene không có cạnh nào trong cùng file.
  for (const fileId of fileIdsInOrder) {
    const fileNodes = nodesByFile.get(fileId);
    if (!fileNodes) continue;
    const loneNodes = fileNodes.filter(
      node => node.name !== map.entryScene && !nodesWithAnyEdge.has(node.name),
    );
    for (let i = 0; i + LONE_GRID_COLUMNS < loneNodes.length; i++) {
      const fromNode = loneNodes[i];
      const toNode = loneNodes[i + LONE_GRID_COLUMNS];
      if (!fromNode || !toNode) continue;
      hiddenEdges.push({ from: fromNode.name, to: toNode.name });
      hasSameFileIncoming.add(toNode.name);
    }
  }

  // AC-05: ghim từ entry xuống các nút/file chưa có cạnh vào để không nút nào nằm trên entry.
  const entryNode = map.entryScene !== null ? nodeByName.get(map.entryScene) : undefined;
  if (entryNode !== undefined) {
    for (const node of map.nodes) {
      if (
        node.fileId === entryNode.fileId &&
        node.name !== entryNode.name &&
        !hasSameFileIncoming.has(node.name)
      ) {
        hiddenEdges.push({ from: entryNode.name, to: node.name });
      }
    }
    for (const fileId of fileIdsInOrder) {
      if (fileId === entryNode.fileId || fileHasCrossIncoming.has(fileId)) continue;
      const targetName = minNodeByFile.get(fileId);
      if (targetName !== undefined) {
        hiddenEdges.push({ from: entryNode.name, to: targetName });
      }
    }
  }

  hiddenEdges.forEach((hidden, index) => {
    elkEdges.push({
      id: hiddenElkId(index),
      sources: [nodeElkId(hidden.from)],
      targets: [nodeElkId(hidden.to)],
    });
  });

  const children: ElkNode[] = [];
  for (const fileId of fileIdsInOrder) {
    const fileNodes = nodesByFile.get(fileId);
    if (!fileNodes) continue;
    children.push({
      id: fileElkId(fileId),
      layoutOptions: FILE_ELK_OPTIONS,
      children: fileNodes.map(node => ({
        id: nodeElkId(node.name),
        width: NODE_WIDTH,
        height: NODE_HEIGHT,
      })),
    });
  }

  const graph: ElkNode = {
    id: ROOT_ELK_ID,
    layoutOptions: ROOT_ELK_OPTIONS,
    children,
    edges: elkEdges,
  };

  return { graph, flippedEdgeIds };
}

function sameCoord(a: number, b: number): boolean {
  return Math.abs(a - b) <= COORD_EPS;
}

function simplifyOrthogonalPoints(raw: ReadonlyArray<Point>): Point[] {
  const kept: Point[] = [];
  for (const point of raw) {
    const last = kept[kept.length - 1];
    if (last && sameCoord(last[0], point[0]) && sameCoord(last[1], point[1])) {
      continue;
    }
    const before = kept[kept.length - 2];
    const straightOn =
      last !== undefined &&
      before !== undefined &&
      ((sameCoord(before[0], last[0]) &&
        sameCoord(last[0], point[0]) &&
        Math.sign(last[1] - before[1]) === Math.sign(point[1] - last[1])) ||
        (sameCoord(before[1], last[1]) &&
          sameCoord(last[1], point[1]) &&
          Math.sign(last[0] - before[0]) === Math.sign(point[0] - last[0])));
    if (straightOn) {
      kept.pop();
    }
    kept.push([point[0], point[1]]);
  }
  return kept;
}

function parseElkLayout(
  map: RouteMap,
  elkResult: ElkNode,
  flippedEdgeIds: ReadonlySet<string>,
): RouteLayout {
  const clusters: Array<RouteLayoutBox & { fileId: string }> = [];
  const nodes: Record<string, RouteLayoutBox> = {};
  const allElkEdges: ElkExtendedEdge[] = [...(elkResult.edges ?? [])];

  for (const clusterNode of elkResult.children ?? []) {
    if (!clusterNode.id.startsWith(FILE_PREFIX)) continue;
    const fileId = clusterNode.id.slice(FILE_PREFIX.length);
    clusters.push({
      fileId,
      x: clusterNode.x ?? 0,
      y: clusterNode.y ?? 0,
      width: clusterNode.width ?? 0,
      height: clusterNode.height ?? 0,
    });

    for (const sceneNode of clusterNode.children ?? []) {
      if (!sceneNode.id.startsWith(NODE_PREFIX)) continue;
      const name = sceneNode.id.slice(NODE_PREFIX.length);
      nodes[name] = {
        x: sceneNode.x ?? 0,
        y: sceneNode.y ?? 0,
        width: sceneNode.width ?? NODE_WIDTH,
        height: sceneNode.height ?? NODE_HEIGHT,
      };
    }

    // Với INCLUDE_CHILDREN, ELK có thể đặt cạnh nội bộ vào `edges` của nút file thay vì gốc.
    if (clusterNode.edges) {
      allElkEdges.push(...clusterNode.edges);
    }
  }

  const elkEdgeById = new Map<string, ElkExtendedEdge>();
  for (const elkEdge of allElkEdges) {
    if (elkEdge.id.startsWith(EDGE_PREFIX)) {
      elkEdgeById.set(elkEdge.id.slice(EDGE_PREFIX.length), elkEdge);
    }
  }

  const edges: RouteLayout['edges'] = {};
  for (const edge of map.edges) {
    const elkEdge = elkEdgeById.get(edge.id);
    const section = elkEdge?.sections?.[0];
    if (!section) {
      throw new Error(`ELK layout is missing a routed section for edge "${edge.id}"`);
    }

    const rawPoints: Point[] = [
      [section.startPoint.x, section.startPoint.y],
      ...(section.bendPoints ?? []).map((p): Point => [p.x, p.y]),
      [section.endPoint.x, section.endPoint.y],
    ];
    if (flippedEdgeIds.has(edge.id)) {
      rawPoints.reverse();
    }
    const points = simplifyOrthogonalPoints(rawPoints);

    const labelWidth = getLabeledEdgeWidth(edge);
    if (labelWidth !== undefined) {
      const label = elkEdge.labels?.[0];
      if (label && label.x !== undefined && label.y !== undefined) {
        const lw = label.width ?? labelWidth;
        const lh = label.height ?? EDGE_LABEL_HEIGHT;
        edges[edge.id] = { points, labelAt: [label.x + lw / 2, label.y + lh / 2] };
      } else {
        const first = points[0] ?? [0, 0];
        const last = points[points.length - 1] ?? first;
        edges[edge.id] = {
          points,
          labelAt: [(first[0] + last[0]) / 2, (first[1] + last[1]) / 2],
        };
      }
    } else {
      edges[edge.id] = { points };
    }
  }

  return {
    width: elkResult.width ?? 0,
    height: elkResult.height ?? 0,
    clusters,
    nodes,
    edges,
  };
}

function buildEdgeGeometry(edgeId: string, points: Point[]): EdgeGeometry {
  const clean = simplifyOrthogonalPoints(points);
  const hSegs: Segment2D[] = [];
  const vSegs: Segment2D[] = [];
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (const pt of clean) {
    if (pt[0] < minX) minX = pt[0];
    if (pt[0] > maxX) maxX = pt[0];
    if (pt[1] < minY) minY = pt[1];
    if (pt[1] > maxY) maxY = pt[1];
  }

  for (let i = 1; i < clean.length; i++) {
    const p = clean[i - 1];
    const q = clean[i];
    if (!p || !q) continue;
    const seg: Segment2D = {
      x1: Math.min(p[0], q[0]),
      x2: Math.max(p[0], q[0]),
      y1: Math.min(p[1], q[1]),
      y2: Math.max(p[1], q[1]),
    };
    if (Math.abs(p[0] - q[0]) <= Math.abs(p[1] - q[1])) {
      vSegs.push(seg);
    } else {
      hSegs.push(seg);
    }
  }

  return { edgeId, points: clean, hSegs, vSegs, minX, maxX, minY, maxY };
}

function isOnTopOrBottomBorder(y: number, box: RouteLayoutBox): boolean {
  return Math.abs(y - box.y) <= COORD_EPS || Math.abs(y - (box.y + box.height)) <= COORD_EPS;
}

function verticalEntersBox(x: number, yMin: number, yMax: number, box: RouteLayoutBox): boolean {
  return (
    x > box.x + GEOM_EPS &&
    x < box.x + box.width - GEOM_EPS &&
    yMin < box.y + box.height - GEOM_EPS &&
    yMax > box.y + GEOM_EPS
  );
}

function verticalTooCloseToBox(
  x: number,
  yMin: number,
  yMax: number,
  box: RouteLayoutBox,
): boolean {
  const dx = x < box.x ? box.x - x : x > box.x + box.width ? x - (box.x + box.width) : 0;
  const dy =
    yMax < box.y ? box.y - yMax : yMin > box.y + box.height ? yMin - (box.y + box.height) : 0;
  return Math.hypot(dx, dy) < STRAIGHTEN_CLEARANCE_PX - GEOM_EPS;
}

function verticalTouchesBox(x: number, yMin: number, yMax: number, box: RouteLayoutBox): boolean {
  return (
    x >= box.x - GEOM_EPS &&
    x <= box.x + box.width + GEOM_EPS &&
    yMax >= box.y - GEOM_EPS &&
    yMin <= box.y + box.height + GEOM_EPS
  );
}

function pointOnSegment(pt: Point, a: Point, b: Point): boolean {
  const x1 = Math.min(a[0], b[0]);
  const x2 = Math.max(a[0], b[0]);
  const y1 = Math.min(a[1], b[1]);
  const y2 = Math.max(a[1], b[1]);
  return (
    pt[0] >= x1 - LABEL_HIT_TOLERANCE &&
    pt[0] <= x2 + LABEL_HIT_TOLERANCE &&
    pt[1] >= y1 - LABEL_HIT_TOLERANCE &&
    pt[1] <= y2 + LABEL_HIT_TOLERANCE
  );
}

function countCrossingsVH(v: Segment2D, hSegs: readonly Segment2D[]): number {
  let count = 0;
  const vx = v.x1;
  for (const h of hSegs) {
    if (
      vx > h.x1 + CROSSING_INSIDE &&
      vx < h.x2 - CROSSING_INSIDE &&
      h.y1 > v.y1 + CROSSING_INSIDE &&
      h.y1 < v.y2 - CROSSING_INSIDE
    ) {
      count++;
    }
  }
  return count;
}

function countCrossingsHV(h: Segment2D, vSegs: readonly Segment2D[]): number {
  let count = 0;
  const hy = h.y1;
  for (const v of vSegs) {
    if (
      v.x1 > h.x1 + CROSSING_INSIDE &&
      v.x1 < h.x2 - CROSSING_INSIDE &&
      hy > v.y1 + CROSSING_INSIDE &&
      hy < v.y2 - CROSSING_INSIDE
    ) {
      count++;
    }
  }
  return count;
}

function tryStraightenStart(
  points: Point[],
  edge: RouteMapEdge,
  attachBox: RouteLayoutBox,
  labelAt: Point | undefined,
  nodeEntries: ReadonlyArray<{ name: string; box: RouteLayoutBox }>,
  otherGeoms: ReadonlyArray<EdgeGeometry>,
  labelBoxes: ReadonlyArray<{ edgeId: string; box: RouteLayoutBox }>,
): Point[] | null {
  if (points.length < 4) return null;
  const p0 = points[0];
  const p1 = points[1];
  const p2 = points[2];
  const p3 = points[3];
  if (!p0 || !p1 || !p2 || !p3) return null;

  // Đoạn 1 dọc, đoạn 2 ngang ngắn hơn 40 px, đoạn 3 dọc.
  if (!sameCoord(p0[0], p1[0]) || sameCoord(p0[1], p1[1])) return null;
  if (!sameCoord(p1[1], p2[1]) || sameCoord(p1[0], p2[0])) return null;
  if (Math.abs(p2[0] - p1[0]) >= STRAIGHTEN_MAX_JOG_PX - GEOM_EPS) return null;
  if (!sameCoord(p2[0], p3[0]) || sameCoord(p2[1], p3[1])) return null;

  const newX = p3[0];
  if (!isOnTopOrBottomBorder(p0[1], attachBox)) return null;
  if (
    newX < attachBox.x + STRAIGHTEN_BORDER_MARGIN_PX - GEOM_EPS ||
    newX > attachBox.x + attachBox.width - STRAIGHTEN_BORDER_MARGIN_PX + GEOM_EPS
  ) {
    return null;
  }

  if (
    labelAt !== undefined &&
    (pointOnSegment(labelAt, p0, p1) || pointOnSegment(labelAt, p1, p2))
  ) {
    return null;
  }

  const yMin = Math.min(p0[1], p3[1]);
  const yMax = Math.max(p0[1], p3[1]);

  for (const nodeEntry of nodeEntries) {
    const box = nodeEntry.box;
    if (
      box.y > yMax + STRAIGHTEN_CLEARANCE_PX ||
      box.y + box.height < yMin - STRAIGHTEN_CLEARANCE_PX
    ) {
      continue;
    }
    if (verticalEntersBox(newX, yMin, yMax, box)) {
      return null;
    }
    if (
      nodeEntry.name !== edge.from &&
      nodeEntry.name !== edge.to &&
      verticalTooCloseToBox(newX, yMin, yMax, box)
    ) {
      return null;
    }
  }

  for (const lb of labelBoxes) {
    if (lb.edgeId === edge.id) continue;
    if (verticalTouchesBox(newX, yMin, yMax, lb.box)) {
      return null;
    }
  }

  const seg1: Segment2D = {
    x1: Math.min(p0[0], p1[0]),
    x2: Math.max(p0[0], p1[0]),
    y1: Math.min(p0[1], p1[1]),
    y2: Math.max(p0[1], p1[1]),
  };
  const seg2: Segment2D = {
    x1: Math.min(p1[0], p2[0]),
    x2: Math.max(p1[0], p2[0]),
    y1: Math.min(p1[1], p2[1]),
    y2: Math.max(p1[1], p2[1]),
  };
  const seg3: Segment2D = {
    x1: Math.min(p2[0], p3[0]),
    x2: Math.max(p2[0], p3[0]),
    y1: Math.min(p2[1], p3[1]),
    y2: Math.max(p2[1], p3[1]),
  };
  const newVert: Segment2D = { x1: newX, x2: newX, y1: yMin, y2: yMax };

  const bx1 = Math.min(seg1.x1, seg2.x1, newX) - STRAIGHTEN_CLEARANCE_PX;
  const bx2 = Math.max(seg1.x2, seg2.x2, newX) + STRAIGHTEN_CLEARANCE_PX;
  const by1 = Math.min(seg1.y1, seg3.y1, yMin) - STRAIGHTEN_CLEARANCE_PX;
  const by2 = Math.max(seg1.y2, seg3.y2, yMax) + STRAIGHTEN_CLEARANCE_PX;

  let oldCrossings = 0;
  let newCrossings = 0;

  for (const other of otherGeoms) {
    if (other.edgeId === edge.id) continue;
    if (other.maxX < bx1 || other.minX > bx2 || other.maxY < by1 || other.minY > by2) continue;

    for (const ov of other.vSegs) {
      if (
        Math.abs(newX - ov.x1) < STRAIGHTEN_CLEARANCE_PX - GEOM_EPS &&
        Math.min(yMax, ov.y2) - Math.max(yMin, ov.y1) > GEOM_EPS
      ) {
        return null;
      }
    }

    oldCrossings +=
      countCrossingsVH(seg1, other.hSegs) +
      countCrossingsHV(seg2, other.vSegs) +
      countCrossingsVH(seg3, other.hSegs);
    newCrossings += countCrossingsVH(newVert, other.hSegs);
  }

  if (newCrossings > oldCrossings) {
    return null;
  }

  return simplifyOrthogonalPoints([[newX, p0[1]], ...points.slice(3)]);
}

/**
 * Nắn thẳng hai đầu cạnh có đoạn lệch ngang ngắn hơn 40 px mà không gây va chạm hay tăng chỗ cắt
 * (AC-06). Hàm thuần, trả bố trí mới, không sửa đầu vào.
 */
export function straightenEdgeEnds(map: RouteMap, layout: RouteLayout): RouteLayout {
  const nodeEntries = Object.entries(layout.nodes).map(([name, box]) => ({
    name,
    box: { ...box },
  }));

  const labelBoxes: Array<{ edgeId: string; box: RouteLayoutBox }> = [];
  const geomById = new Map<string, EdgeGeometry>();
  const allGeoms: EdgeGeometry[] = [];
  const nextEdges: RouteLayout['edges'] = {};

  for (const edge of map.edges) {
    const entry = layout.edges[edge.id];
    if (!entry) continue;

    const copiedPoints: Point[] = entry.points.map(pt => [pt[0], pt[1]]);
    nextEdges[edge.id] = entry.labelAt
      ? { points: copiedPoints, labelAt: [entry.labelAt[0], entry.labelAt[1]] }
      : { points: copiedPoints };

    const geom = buildEdgeGeometry(edge.id, copiedPoints);
    geomById.set(edge.id, geom);
    allGeoms.push(geom);

    const labelWidth = getLabeledEdgeWidth(edge);
    if (labelWidth !== undefined && entry.labelAt !== undefined) {
      labelBoxes.push({
        edgeId: edge.id,
        box: {
          x: entry.labelAt[0] - labelWidth / 2,
          y: entry.labelAt[1] - EDGE_LABEL_HEIGHT / 2,
          width: labelWidth,
          height: EDGE_LABEL_HEIGHT,
        },
      });
    }
  }

  for (const edge of map.edges) {
    if (edge.from === edge.to) continue;
    const fromBox = layout.nodes[edge.from];
    const toBox = layout.nodes[edge.to];
    const edgeEntry = nextEdges[edge.id];
    const geom = geomById.get(edge.id);
    if (!fromBox || !toBox || !edgeEntry || !geom) continue;

    let currentPoints = geom.points;
    let changed = false;

    const fromStraightened = tryStraightenStart(
      currentPoints,
      edge,
      fromBox,
      edgeEntry.labelAt,
      nodeEntries,
      allGeoms,
      labelBoxes,
    );
    if (fromStraightened !== null) {
      currentPoints = fromStraightened;
      changed = true;
      const updated = buildEdgeGeometry(edge.id, currentPoints);
      Object.assign(geom, updated);
    }

    const reversed = [...currentPoints].reverse();
    const toStraightenedRev = tryStraightenStart(
      reversed,
      edge,
      toBox,
      edgeEntry.labelAt,
      nodeEntries,
      allGeoms,
      labelBoxes,
    );
    if (toStraightenedRev !== null) {
      currentPoints = toStraightenedRev.reverse();
      changed = true;
      const updated = buildEdgeGeometry(edge.id, currentPoints);
      Object.assign(geom, updated);
    }

    if (changed) {
      edgeEntry.points = currentPoints;
    }
  }

  const copiedNodes: Record<string, RouteLayoutBox> = {};
  for (const entry of nodeEntries) {
    copiedNodes[entry.name] = entry.box;
  }

  return {
    width: layout.width,
    height: layout.height,
    clusters: layout.clusters.map(cluster => ({ ...cluster })),
    nodes: copiedNodes,
    edges: nextEdges,
  };
}

/**
 * Bố trí toàn bộ `RouteMap` bằng `elkjs` (khung theo `fileId`, đi dây vuông góc) rồi nắn đầu đường.
 */
export async function layoutRouteMap(map: RouteMap): Promise<RouteLayout> {
  if (map.nodes.length === 0) {
    return { width: 0, height: 0, clusters: [], nodes: {}, edges: {} };
  }

  const { graph, flippedEdgeIds } = buildElkGraph(map);
  const elkResult = await runElkLayout(graph);
  const rawLayout = parseElkLayout(map, elkResult, flippedEdgeIds);
  return straightenEdgeEnds(map, rawLayout);
}

/**
 * Tạo khoá đại diện cho cấu trúc đồ thị (`entryScene`, `name`/`fileId` của mọi nút,
 * `id` và `callees` nếu có của mọi cạnh), bỏ qua `line` và `label` để tránh bố trí lại khi chỉ
 * sửa thoại/nhãn.
 */
export function routeStructureKey(map: RouteMap): string {
  return JSON.stringify([
    map.entryScene,
    map.nodes.map(node => [node.name, node.fileId]),
    map.edges.map(edge => (edge.callees !== undefined ? [edge.id, edge.callees] : edge.id)),
  ]);
}
