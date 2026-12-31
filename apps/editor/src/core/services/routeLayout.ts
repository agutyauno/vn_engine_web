import dagre, { type EdgeLabel, type Graph, type GraphLabel, type NodeLabel } from '@dagrejs/dagre';
import type { RouteMap, RouteMapEdge, RouteMapNode } from '@vn-engine/shared-types';

const NODE_WIDTH = 190;
const NODE_HEIGHT = 60;
const DAGRE_NODESEP = 48;
const DAGRE_EDGESEP = 16;
const DAGRE_RANKSEP = 72;
const PART_GAP = 72;
const CLUSTER_PADDING = 24;
const CLUSTER_HEADER_HEIGHT = 28;
const CLUSTER_TOP_OFFSET = CLUSTER_HEADER_HEIGHT + CLUSTER_PADDING;
const CLUSTER_GAP = 40;
const OUTER_PADDING = 24;
const MAX_ISOLATED_PER_ROW = 4;
const GRID_H_GAP = 48;
const GRID_V_GAP = 72;
const LANE_START_OFFSET = 24;
const LANE_GAP = 8;
const LANE_OUT_OFFSET = 9;
const LANE_IN_OFFSET = 18;
const LANE_LABEL_OFFSET_X = 6;
const LANE_LABEL_FIRST_OFFSET_Y = 14;
const LANE_LABEL_STEP_Y = 20;
const MAX_EDGE_LABEL_CHARS = 24;
const EDGE_LABEL_HEIGHT = 18;
const EDGE_LABEL_MIN_WIDTH = 44;
const EDGE_LABEL_CHAR_WIDTH = 6.8;
const EDGE_LABEL_PADDING_X = 14;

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
type DagrePartGraph = Graph<GraphLabel, NodeLabel, EdgeLabel>;

interface FileParts {
  reachableNodes: RouteMapNode[];
  unreachableNodes: RouteMapNode[];
  reachableEdges: RouteMapEdge[];
  unreachableEdges: RouteMapEdge[];
}

interface IndexedGraph {
  nodeByName: Map<string, RouteMapNode>;
  fileParts: Map<string, FileParts>;
  inPartNodeNames: Set<string>;
  outgoing: Map<string, RouteMapEdge[]>;
  laneEdges: RouteMapEdge[];
  labelWidthByEdgeId: Map<string, number>;
}

interface DagreBlockResult {
  graph: DagrePartGraph;
  nodes: RouteMapNode[];
  edges: RouteMapEdge[];
  offsetX: number;
  offsetY: number;
  width: number;
  height: number;
}

interface PartLayoutResult {
  dagreBlock: DagreBlockResult | null;
  isolatedNodes: RouteMapNode[];
  width: number;
  height: number;
}

function getLabeledEdgeWidth(edge: RouteMapEdge): number | undefined {
  if (edge.kind !== 'choice' && edge.kind !== 'if') return undefined;
  if (edge.label === undefined || edge.label === '') return undefined;
  const visibleLen =
    edge.label.length > MAX_EDGE_LABEL_CHARS ? MAX_EDGE_LABEL_CHARS + 1 : edge.label.length;
  return Math.max(EDGE_LABEL_MIN_WIDTH, visibleLen * EDGE_LABEL_CHAR_WIDTH + EDGE_LABEL_PADDING_X);
}

function getOrCreateFileParts(fileParts: Map<string, FileParts>, fileId: string): FileParts {
  let entry = fileParts.get(fileId);
  if (!entry) {
    entry = {
      reachableNodes: [],
      unreachableNodes: [],
      reachableEdges: [],
      unreachableEdges: [],
    };
    fileParts.set(fileId, entry);
  }
  return entry;
}

function indexGraph(map: RouteMap): IndexedGraph {
  const nodeByName = new Map<string, RouteMapNode>();
  const fileParts = new Map<string, FileParts>();
  const inPartNodeNames = new Set<string>();
  const outgoing = new Map<string, RouteMapEdge[]>();
  const laneEdges: RouteMapEdge[] = [];
  const labelWidthByEdgeId = new Map<string, number>();

  for (const node of map.nodes) {
    nodeByName.set(node.name, node);
    const parts = getOrCreateFileParts(fileParts, node.fileId);
    if (node.reachable) {
      parts.reachableNodes.push(node);
    } else {
      parts.unreachableNodes.push(node);
    }
  }

  for (const edge of map.edges) {
    const outList = outgoing.get(edge.from);
    if (outList) {
      outList.push(edge);
    } else {
      outgoing.set(edge.from, [edge]);
    }

    const labelWidth = getLabeledEdgeWidth(edge);
    if (labelWidth !== undefined) {
      labelWidthByEdgeId.set(edge.id, labelWidth);
    }

    const fromNode = nodeByName.get(edge.from);
    const toNode = nodeByName.get(edge.to);
    if (!fromNode || !toNode) continue;

    // Cạnh trong phần: không phải `return`, không tự trỏ, hai đầu cùng file và cùng phần tới được.
    const isInPart =
      edge.kind !== 'return' &&
      edge.from !== edge.to &&
      fromNode.fileId === toNode.fileId &&
      fromNode.reachable === toNode.reachable;

    if (isInPart) {
      inPartNodeNames.add(edge.from);
      inPartNodeNames.add(edge.to);
      const parts = fileParts.get(fromNode.fileId);
      if (parts) {
        if (fromNode.reachable) {
          parts.reachableEdges.push(edge);
        } else {
          parts.unreachableEdges.push(edge);
        }
      }
    } else {
      laneEdges.push(edge);
    }
  }

  return { nodeByName, fileParts, inPartNodeNames, outgoing, laneEdges, labelWidthByEdgeId };
}

/**
 * BFS từ entry theo cùng quy tắc `reachable` (bỏ cạnh `return`, chỉ đi `next` từ scene
 * tới được qua đường không phải lời gọi) để lấy thứ tự duyệt các file.
 */
function traceBfsDiscovery(entryScene: string | null, graph: IndexedGraph): string[] {
  const discoveryOrder: string[] = [];
  if (entryScene === null || !graph.nodeByName.has(entryScene)) {
    return discoveryOrder;
  }

  const visitState = new Map<string, 'call-only' | 'normal'>([[entryScene, 'normal']]);
  const queue: Array<{ name: string; normal: boolean }> = [{ name: entryScene, normal: true }];
  discoveryOrder.push(entryScene);

  let head = 0;
  while (head < queue.length) {
    const current = queue[head++];
    if (!current) continue;
    const outEdges = graph.outgoing.get(current.name);
    if (!outEdges) continue;

    for (const edge of outEdges) {
      if (edge.kind === 'return') continue;
      if (edge.kind === 'next' && !current.normal) continue;
      if (!graph.nodeByName.has(edge.to)) continue;

      const isCall = edge.kind === 'call' || (edge.kind === 'choice' && edge.action === 'call');
      const prevState = visitState.get(edge.to);
      if (isCall) {
        if (prevState === undefined) {
          visitState.set(edge.to, 'call-only');
          discoveryOrder.push(edge.to);
          queue.push({ name: edge.to, normal: false });
        }
      } else if (prevState !== 'normal') {
        visitState.set(edge.to, 'normal');
        if (prevState === undefined) {
          discoveryOrder.push(edge.to);
        }
        queue.push({ name: edge.to, normal: true });
      }
    }
  }

  return discoveryOrder;
}

function resolveClusterOrder(
  map: RouteMap,
  graph: IndexedGraph,
  discoveryOrder: readonly string[],
): string[] {
  const clusterOrder: string[] = [];
  const addedFiles = new Set<string>();

  const addFile = (fileId: string): void => {
    if (!addedFiles.has(fileId)) {
      addedFiles.add(fileId);
      clusterOrder.push(fileId);
    }
  };

  if (map.entryScene !== null) {
    const entryNode = graph.nodeByName.get(map.entryScene);
    if (entryNode) {
      addFile(entryNode.fileId);
    }
  }

  for (const name of discoveryOrder) {
    const node = graph.nodeByName.get(name);
    if (node && node.reachable) {
      addFile(node.fileId);
    }
  }

  for (const node of map.nodes) {
    addFile(node.fileId);
  }

  return clusterOrder;
}

function layoutBlockWithDagre(
  dagreNodes: RouteMapNode[],
  partEdges: RouteMapEdge[],
  labelWidthByEdgeId: ReadonlyMap<string, number>,
): DagreBlockResult | null {
  if (dagreNodes.length === 0) return null;

  const g = new dagre.graphlib.Graph<GraphLabel, NodeLabel, EdgeLabel>({ multigraph: true });
  g.setGraph({
    rankdir: 'TB',
    nodesep: DAGRE_NODESEP,
    edgesep: DAGRE_EDGESEP,
    ranksep: DAGRE_RANKSEP,
    marginx: 0,
    marginy: 0,
  });
  g.setDefaultEdgeLabel(() => ({}));

  for (const node of dagreNodes) {
    g.setNode(node.name, { width: NODE_WIDTH, height: NODE_HEIGHT });
  }

  for (const edge of partEdges) {
    const labelWidth = labelWidthByEdgeId.get(edge.id);
    if (labelWidth !== undefined) {
      g.setEdge(
        edge.from,
        edge.to,
        { width: labelWidth, height: EDGE_LABEL_HEIGHT, labelpos: 'c' },
        edge.id,
      );
    } else {
      g.setEdge(edge.from, edge.to, {}, edge.id);
    }
  }

  dagre.layout(g);

  // dagre `translateGraph` chỉ tính biên theo nút thật và nhãn cạnh, bỏ qua điểm giả
  // của cạnh dài (`edge.points`), nên cần tự tính min/max toàn phần để không tràn khung.
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  const halfNodeW = NODE_WIDTH / 2;
  const halfNodeH = NODE_HEIGHT / 2;
  for (const node of dagreNodes) {
    const dagreNode = g.node(node.name);
    const cx = dagreNode.x ?? halfNodeW;
    const cy = dagreNode.y ?? halfNodeH;
    if (cx - halfNodeW < minX) minX = cx - halfNodeW;
    if (cx + halfNodeW > maxX) maxX = cx + halfNodeW;
    if (cy - halfNodeH < minY) minY = cy - halfNodeH;
    if (cy + halfNodeH > maxY) maxY = cy + halfNodeH;
  }

  const halfLabelH = EDGE_LABEL_HEIGHT / 2;
  for (const edge of partEdges) {
    const dagreEdge = g.edge(edge.from, edge.to, edge.id);
    const labelWidth = labelWidthByEdgeId.get(edge.id);
    if (labelWidth !== undefined && dagreEdge?.x !== undefined && dagreEdge?.y !== undefined) {
      const halfLabelW = labelWidth / 2;
      if (dagreEdge.x - halfLabelW < minX) minX = dagreEdge.x - halfLabelW;
      if (dagreEdge.x + halfLabelW > maxX) maxX = dagreEdge.x + halfLabelW;
      if (dagreEdge.y - halfLabelH < minY) minY = dagreEdge.y - halfLabelH;
      if (dagreEdge.y + halfLabelH > maxY) maxY = dagreEdge.y + halfLabelH;
    }

    const pts = dagreEdge?.points;
    if (pts) {
      for (const pt of pts) {
        if (pt.x < minX) minX = pt.x;
        if (pt.x > maxX) maxX = pt.x;
        if (pt.y < minY) minY = pt.y;
        if (pt.y > maxY) maxY = pt.y;
      }
    }
  }

  return {
    graph: g,
    nodes: dagreNodes,
    edges: partEdges,
    offsetX: minX,
    offsetY: minY,
    width: maxX - minX,
    height: maxY - minY,
  };
}

function layoutPart(
  partNodes: RouteMapNode[],
  partEdges: RouteMapEdge[],
  inPartNodeNames: ReadonlySet<string>,
  labelWidthByEdgeId: ReadonlyMap<string, number>,
): PartLayoutResult | null {
  if (partNodes.length === 0) return null;

  const dagreNodes: RouteMapNode[] = [];
  const isolatedNodes: RouteMapNode[] = [];
  for (const node of partNodes) {
    if (inPartNodeNames.has(node.name)) {
      dagreNodes.push(node);
    } else {
      isolatedNodes.push(node);
    }
  }

  const dagreBlock = layoutBlockWithDagre(dagreNodes, partEdges, labelWidthByEdgeId);

  let gridWidth = 0;
  let gridHeight = 0;
  if (isolatedNodes.length > 0) {
    const cols = Math.min(MAX_ISOLATED_PER_ROW, isolatedNodes.length);
    const rows = Math.ceil(isolatedNodes.length / MAX_ISOLATED_PER_ROW);
    gridWidth = cols * NODE_WIDTH + (cols - 1) * GRID_H_GAP;
    gridHeight = rows * NODE_HEIGHT + (rows - 1) * GRID_V_GAP;
  }

  const dagreWidth = dagreBlock?.width ?? 0;
  const dagreHeight = dagreBlock?.height ?? 0;
  const hasBoth = dagreBlock !== null && isolatedNodes.length > 0;

  return {
    dagreBlock,
    isolatedNodes,
    width: Math.max(dagreWidth, gridWidth),
    height: dagreHeight + gridHeight + (hasBoth ? PART_GAP : 0),
  };
}

function appendOrthogonalStep(raw: Point[], a: Point, b: Point): void {
  if (a[0] === b[0]) {
    raw.push(b);
    return;
  }
  const midY = (a[1] + b[1]) / 2;
  raw.push([a[0], midY], [b[0], midY], b);
}

function simplifyOrthogonalPoints(raw: ReadonlyArray<Point>): Point[] {
  const deduped: Point[] = [];
  for (const pt of raw) {
    const prev = deduped[deduped.length - 1];
    if (prev && prev[0] === pt[0] && prev[1] === pt[1]) {
      continue;
    }
    deduped.push(pt);
  }

  const out: Point[] = [];
  for (const pt of deduped) {
    while (out.length >= 2) {
      const p0 = out[out.length - 2];
      const p1 = out[out.length - 1];
      if (!p0 || !p1) break;
      const sameX = p0[0] === p1[0] && p1[0] === pt[0] && (p1[1] - p0[1]) * (pt[1] - p1[1]) >= 0;
      const sameY = p0[1] === p1[1] && p1[1] === pt[1] && (p1[0] - p0[0]) * (pt[0] - p1[0]) >= 0;
      if (sameX || sameY) {
        out.pop();
      } else {
        break;
      }
    }
    out.push(pt);
  }

  return out;
}

function routeInPartEdges(
  block: DagreBlockResult,
  originX: number,
  originY: number,
  nodes: Readonly<Record<string, RouteLayoutBox>>,
  edges: Record<string, { points: Point[]; labelAt?: Point }>,
  labelWidthByEdgeId: ReadonlyMap<string, number>,
): void {
  for (const edge of block.edges) {
    const fromBox = nodes[edge.from];
    const toBox = nodes[edge.to];
    if (!fromBox || !toBox) continue;

    const dagreEdge = block.graph.edge(edge.from, edge.to, edge.id);
    const isDownward = toBox.y + NODE_HEIGHT / 2 > fromBox.y + NODE_HEIGHT / 2;

    const startPoint: Point = [
      fromBox.x + NODE_WIDTH * 0.4,
      isDownward ? fromBox.y + NODE_HEIGHT : fromBox.y,
    ];
    const endPoint: Point = [
      toBox.x + NODE_WIDTH * 0.6,
      isDownward ? toBox.y : toBox.y + NODE_HEIGHT,
    ];

    const waypoints: Point[] = [startPoint];
    const dagrePoints = dagreEdge?.points;
    if (dagrePoints && dagrePoints.length > 2) {
      for (let i = 1; i < dagrePoints.length - 1; i++) {
        const pt = dagrePoints[i];
        if (!pt) continue;
        waypoints.push([originX + pt.x, originY + pt.y]);
      }
    }
    waypoints.push(endPoint);

    const raw: Point[] = [startPoint];
    for (let i = 1; i < waypoints.length; i++) {
      const a = waypoints[i - 1];
      const b = waypoints[i];
      if (!a || !b) continue;
      appendOrthogonalStep(raw, a, b);
    }

    const points = simplifyOrthogonalPoints(raw);
    const hasLabel = labelWidthByEdgeId.has(edge.id);
    if (hasLabel && dagreEdge?.x !== undefined && dagreEdge?.y !== undefined) {
      edges[edge.id] = {
        points,
        labelAt: [originX + dagreEdge.x, originY + dagreEdge.y],
      };
    } else {
      edges[edge.id] = { points };
    }
  }
}

function placePart(
  part: PartLayoutResult,
  originX: number,
  originY: number,
  nodes: Record<string, RouteLayoutBox>,
  edges: Record<string, { points: Point[]; labelAt?: Point }>,
  labelWidthByEdgeId: ReadonlyMap<string, number>,
): void {
  if (part.dagreBlock) {
    const shiftedOriginX = originX - part.dagreBlock.offsetX;
    const shiftedOriginY = originY - part.dagreBlock.offsetY;

    for (const node of part.dagreBlock.nodes) {
      const dagreNode = part.dagreBlock.graph.node(node.name);
      const cx = dagreNode.x ?? NODE_WIDTH / 2;
      const cy = dagreNode.y ?? NODE_HEIGHT / 2;
      nodes[node.name] = {
        x: shiftedOriginX + cx - NODE_WIDTH / 2,
        y: shiftedOriginY + cy - NODE_HEIGHT / 2,
        width: NODE_WIDTH,
        height: NODE_HEIGHT,
      };
    }

    routeInPartEdges(
      part.dagreBlock,
      shiftedOriginX,
      shiftedOriginY,
      nodes,
      edges,
      labelWidthByEdgeId,
    );
  }

  if (part.isolatedNodes.length > 0) {
    const gridOriginY = part.dagreBlock ? originY + part.dagreBlock.height + PART_GAP : originY;
    for (let i = 0; i < part.isolatedNodes.length; i++) {
      const node = part.isolatedNodes[i];
      if (!node) continue;
      const row = Math.floor(i / MAX_ISOLATED_PER_ROW);
      const col = i % MAX_ISOLATED_PER_ROW;
      nodes[node.name] = {
        x: originX + col * (NODE_WIDTH + GRID_H_GAP),
        y: gridOriginY + row * (NODE_HEIGHT + GRID_V_GAP),
        width: NODE_WIDTH,
        height: NODE_HEIGHT,
      };
    }
  }
}

/**
 * Bố trí sơ đồ `RouteMap`: gom cụm theo `fileId` xếp dọc; mỗi khung chia thành phần tới được
 * (trên) và không tới được (dưới), mỗi phần xếp bằng `@dagrejs/dagre` (multigraph, không compound);
 * cạnh trong phần định tuyến vuông góc qua các điểm giữa dagre, cạnh còn lại đi qua làn bên phải.
 * Kết quả tất định và không sửa `map` đầu vào.
 */
export function layoutRouteMap(map: RouteMap): RouteLayout {
  if (map.nodes.length === 0) {
    return { width: 0, height: 0, clusters: [], nodes: {}, edges: {} };
  }

  const graph = indexGraph(map);
  const discoveryOrder = traceBfsDiscovery(map.entryScene, graph);
  const clusterOrder = resolveClusterOrder(map, graph, discoveryOrder);

  const clusters: Array<RouteLayoutBox & { fileId: string }> = [];
  const nodes: Record<string, RouteLayoutBox> = {};
  const edges: Record<string, { points: Point[]; labelAt?: Point }> = {};

  let currentY = OUTER_PADDING;
  let maxClusterRight = 0;
  let maxClusterBottom = 0;

  for (const fileId of clusterOrder) {
    const parts = graph.fileParts.get(fileId);
    if (!parts) continue;

    const upper = layoutPart(
      parts.reachableNodes,
      parts.reachableEdges,
      graph.inPartNodeNames,
      graph.labelWidthByEdgeId,
    );
    const lower = layoutPart(
      parts.unreachableNodes,
      parts.unreachableEdges,
      graph.inPartNodeNames,
      graph.labelWidthByEdgeId,
    );
    if (!upper && !lower) continue;

    const widestPart = Math.max(upper?.width ?? 0, lower?.width ?? 0);
    const clusterWidth = widestPart + CLUSTER_PADDING * 2;
    const partsHeight =
      (upper?.height ?? 0) + (lower?.height ?? 0) + (upper && lower ? PART_GAP : 0);
    const clusterHeight = CLUSTER_TOP_OFFSET + partsHeight + CLUSTER_PADDING;

    const clusterBox: RouteLayoutBox & { fileId: string } = {
      fileId,
      x: OUTER_PADDING,
      y: currentY,
      width: clusterWidth,
      height: clusterHeight,
    };
    clusters.push(clusterBox);

    if (clusterBox.x + clusterBox.width > maxClusterRight) {
      maxClusterRight = clusterBox.x + clusterBox.width;
    }
    if (clusterBox.y + clusterBox.height > maxClusterBottom) {
      maxClusterBottom = clusterBox.y + clusterBox.height;
    }

    const originX = clusterBox.x + CLUSTER_PADDING;
    const upperOriginY = clusterBox.y + CLUSTER_TOP_OFFSET;

    if (upper) {
      placePart(upper, originX, upperOriginY, nodes, edges, graph.labelWidthByEdgeId);
    }

    if (lower) {
      const lowerOriginY = upper ? upperOriginY + upper.height + PART_GAP : upperOriginY;
      placePart(lower, originX, lowerOriginY, nodes, edges, graph.labelWidthByEdgeId);
    }

    currentY += clusterHeight + CLUSTER_GAP;
  }

  let nextLaneX = maxClusterRight + LANE_START_OFFSET;
  let maxRightX = maxClusterRight;
  let maxBottomY = maxClusterBottom;
  const laneLabelCountBySourceAndDir = new Map<string, number>();

  for (const edge of graph.laneEdges) {
    const fromBox = nodes[edge.from];
    const toBox = nodes[edge.to];
    if (!fromBox || !toBox) continue;

    const laneX = nextLaneX;
    nextLaneX += LANE_GAP;
    if (laneX > maxRightX) maxRightX = laneX;

    const isTargetBelow = toBox.y + NODE_HEIGHT / 2 > fromBox.y + NODE_HEIGHT / 2;

    const outX = fromBox.x + (NODE_WIDTH * 3) / 4;
    const startY = isTargetBelow ? fromBox.y + NODE_HEIGHT : fromBox.y;
    const outY = isTargetBelow ? startY + LANE_OUT_OFFSET : startY - LANE_OUT_OFFSET;

    const inX = toBox.x + (NODE_WIDTH * 7) / 8;
    const endY = toBox.y;
    const inY = endY - LANE_IN_OFFSET;

    const points: Point[] = [
      [outX, startY],
      [outX, outY],
      [laneX, outY],
      [laneX, inY],
      [inX, inY],
      [inX, endY],
    ];

    const labelWidth = graph.labelWidthByEdgeId.get(edge.id);
    if (labelWidth !== undefined) {
      const direction = inY > outY ? 1 : -1;
      const countKey = `${edge.from}\0${direction}`;
      const labelIndex = laneLabelCountBySourceAndDir.get(countKey) ?? 0;
      laneLabelCountBySourceAndDir.set(countKey, labelIndex + 1);

      const labelLeft = laneX + LANE_LABEL_OFFSET_X;
      const labelX = labelLeft + labelWidth / 2;
      // Đặt nhãn dọc theo đoạn làn từ `outY` về phía `inY`, đếm riêng theo nút nguồn và hướng,
      // rồi kẹp vào đoạn dọc của làn `[min(outY, inY), max(outY, inY)]`.
      const rawLabelY =
        outY + direction * (LANE_LABEL_FIRST_OFFSET_Y + LANE_LABEL_STEP_Y * labelIndex);
      const minY = Math.min(outY, inY);
      const maxY = Math.max(outY, inY);
      const labelY = Math.min(maxY, Math.max(minY, rawLabelY));

      if (labelLeft + labelWidth > maxRightX) {
        maxRightX = labelLeft + labelWidth;
      }
      if (labelY + EDGE_LABEL_HEIGHT / 2 > maxBottomY) {
        maxBottomY = labelY + EDGE_LABEL_HEIGHT / 2;
      }

      edges[edge.id] = { points, labelAt: [labelX, labelY] };
    } else {
      edges[edge.id] = { points };
    }
  }

  return {
    width: maxRightX + OUTER_PADDING,
    height: maxBottomY + OUTER_PADDING,
    clusters,
    nodes,
    edges,
  };
}

/**
 * Tạo khoá đại diện cho cấu trúc đồ thị (`entryScene`, `name`/`fileId` của mọi nút,
 * `id` của mọi cạnh), bỏ qua `line` và `label` để tránh bố trí lại khi chỉ sửa thoại/nhãn.
 */
export function routeStructureKey(map: RouteMap): string {
  return JSON.stringify([
    map.entryScene,
    map.nodes.map(node => [node.name, node.fileId]),
    map.edges.map(edge => edge.id),
  ]);
}
