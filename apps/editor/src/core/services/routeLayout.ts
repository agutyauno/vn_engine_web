import type { RouteMap, RouteMapEdge, RouteMapNode } from '@vn-engine/shared-types';

const NODE_WIDTH = 190;
const NODE_HEIGHT = 60;
const H_GAP = 48;
const V_GAP = 72;
const CLUSTER_PADDING = 24;
const CLUSTER_HEADER_HEIGHT = 28;
const CLUSTER_TOP_OFFSET = CLUSTER_HEADER_HEIGHT + CLUSTER_PADDING;
const CLUSTER_GAP = 40;
const OUTER_PADDING = 24;
const DOWN_EDGE_APPROACH = 24;
const LANE_START_OFFSET = 24;
const LANE_GAP = 8;
const LANE_OUT_OFFSET = 9;
const LANE_IN_OFFSET = 18;
const MAX_UNREACHABLE_PER_ROW = 4;
const BARYCENTER_PASSES = 2;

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

interface IndexedGraph {
  nodeByName: Map<string, RouteMapNode>;
  nodeOrder: Map<string, number>;
  nodesByFile: Map<string, RouteMapNode[]>;
  outgoing: Map<string, RouteMapEdge[]>;
  incomingNonReturn: Map<string, RouteMapEdge[]>;
}

interface ReachabilityTrace {
  depthByName: Map<string, number>;
  discoveryOrder: string[];
}

interface ReachableRow {
  nodes: RouteMapNode[];
}

interface NodePlacement {
  clusterIdx: number;
  rowIdx: number;
  box: RouteLayoutBox;
}

function indexGraph(map: RouteMap): IndexedGraph {
  const nodeByName = new Map<string, RouteMapNode>();
  const nodeOrder = new Map<string, number>();
  const nodesByFile = new Map<string, RouteMapNode[]>();
  const outgoing = new Map<string, RouteMapEdge[]>();
  const incomingNonReturn = new Map<string, RouteMapEdge[]>();

  for (let i = 0; i < map.nodes.length; i++) {
    const node = map.nodes[i];
    if (!node) continue;
    nodeByName.set(node.name, node);
    nodeOrder.set(node.name, i);

    const fileNodes = nodesByFile.get(node.fileId);
    if (fileNodes) {
      fileNodes.push(node);
    } else {
      nodesByFile.set(node.fileId, [node]);
    }
  }

  for (const edge of map.edges) {
    const outList = outgoing.get(edge.from);
    if (outList) {
      outList.push(edge);
    } else {
      outgoing.set(edge.from, [edge]);
    }

    if (edge.kind !== 'return') {
      const inList = incomingNonReturn.get(edge.to);
      if (inList) {
        inList.push(edge);
      } else {
        incomingNonReturn.set(edge.to, [edge]);
      }
    }
  }

  return { nodeByName, nodeOrder, nodesByFile, outgoing, incomingNonReturn };
}

/**
 * BFS từ entry theo cùng quy tắc `reachable` (bỏ cạnh `return`, chỉ đi `next` từ scene
 * tới được qua đường không phải lời gọi) để lấy độ sâu tầng và thứ tự gặp nút.
 */
function traceBfsFromEntry(entryScene: string | null, graph: IndexedGraph): ReachabilityTrace {
  const depthByName = new Map<string, number>();
  const discoveryOrder: string[] = [];

  if (entryScene === null || !graph.nodeByName.has(entryScene)) {
    return { depthByName, discoveryOrder };
  }

  const visitState = new Map<string, 'call-only' | 'normal'>([[entryScene, 'normal']]);
  const queue: Array<{ name: string; normal: boolean; depth: number }> = [
    { name: entryScene, normal: true, depth: 0 },
  ];
  depthByName.set(entryScene, 0);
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
          depthByName.set(edge.to, current.depth + 1);
          discoveryOrder.push(edge.to);
          queue.push({ name: edge.to, normal: false, depth: current.depth + 1 });
        }
      } else if (prevState !== 'normal') {
        visitState.set(edge.to, 'normal');
        if (prevState === undefined) {
          depthByName.set(edge.to, current.depth + 1);
          discoveryOrder.push(edge.to);
        }
        queue.push({ name: edge.to, normal: true, depth: current.depth + 1 });
      }
    }
  }

  return { depthByName, discoveryOrder };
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

function compareByLineThenOrder(
  a: RouteMapNode,
  b: RouteMapNode,
  nodeOrder: ReadonlyMap<string, number>,
): number {
  if (a.line !== b.line) return a.line - b.line;
  return (nodeOrder.get(a.name) ?? 0) - (nodeOrder.get(b.name) ?? 0);
}

/**
 * Sắp thứ tự ngang các nút trong từng hàng tới được qua 2 lượt xuôi theo trung bình
 * vị trí ngang của các nút đứng trước; hoà thì theo `line` rồi thứ tự trong bytecode.
 */
function orderReachableRows(reachableRows: ReachableRow[], graph: IndexedGraph): void {
  const globalRowIndex = new Map<string, number>();
  const colIndex = new Map<string, number>();

  for (let r = 0; r < reachableRows.length; r++) {
    const row = reachableRows[r];
    if (!row) continue;
    for (let c = 0; c < row.nodes.length; c++) {
      const node = row.nodes[c];
      if (!node) continue;
      globalRowIndex.set(node.name, r);
      colIndex.set(node.name, c);
    }
  }

  for (let pass = 0; pass < BARYCENTER_PASSES; pass++) {
    for (let r = 0; r < reachableRows.length; r++) {
      const row = reachableRows[r];
      if (!row || row.nodes.length <= 1) continue;

      const scores = new Map<string, number>();
      for (const node of row.nodes) {
        const inEdges = graph.incomingNonReturn.get(node.name);
        let sum = 0;
        let count = 0;
        if (inEdges) {
          for (const edge of inEdges) {
            const predRow = globalRowIndex.get(edge.from);
            if (predRow !== undefined && predRow < r) {
              const predCol = colIndex.get(edge.from);
              if (predCol !== undefined) {
                sum += predCol;
                count += 1;
              }
            }
          }
        }
        scores.set(node.name, count > 0 ? sum / count : (colIndex.get(node.name) ?? 0));
      }

      row.nodes.sort((a, b) => {
        const sa = scores.get(a.name) ?? 0;
        const sb = scores.get(b.name) ?? 0;
        if (sa !== sb) return sa - sb;
        return compareByLineThenOrder(a, b, graph.nodeOrder);
      });

      for (let c = 0; c < row.nodes.length; c++) {
        const node = row.nodes[c];
        if (node) colIndex.set(node.name, c);
      }
    }
  }
}

function findLabelPosition(
  points: ReadonlyArray<[number, number]>,
  fallback: [number, number],
): [number, number] {
  let bestLen = -1;
  let bestPoint: [number, number] = fallback;

  for (let i = 1; i < points.length; i++) {
    const p = points[i - 1];
    const q = points[i];
    if (!p || !q) continue;
    if (p[1] === q[1]) {
      const len = Math.abs(q[0] - p[0]);
      if (len > bestLen) {
        bestLen = len;
        bestPoint = [(p[0] + q[0]) / 2, p[1]];
      }
    }
  }

  return bestLen > 0 ? bestPoint : fallback;
}

/**
 * Bố trí sơ đồ `RouteMap`: gom cụm theo `fileId` xếp dọc, nút tới được xếp theo tầng BFS
 * nén theo từng khung, nút không tới được xếp ở các hàng cuối tối đa 4 nút một hàng, và
 * định tuyến cạnh vuông góc. Kết quả tất định và không sửa `map` đầu vào.
 */
export function layoutRouteMap(map: RouteMap): RouteLayout {
  if (map.nodes.length === 0) {
    return { width: 0, height: 0, clusters: [], nodes: {}, edges: {} };
  }

  const graph = indexGraph(map);
  const { depthByName, discoveryOrder } = traceBfsFromEntry(map.entryScene, graph);
  const clusterOrder = resolveClusterOrder(map, graph, discoveryOrder);

  const clusterRows: RouteMapNode[][][] = [];
  const allReachableRows: ReachableRow[] = [];

  for (const fileId of clusterOrder) {
    const fileNodes = graph.nodesByFile.get(fileId) ?? [];
    const byDepth = new Map<number, RouteMapNode[]>();
    const unreachableNodes: RouteMapNode[] = [];

    for (const node of fileNodes) {
      const depth = depthByName.get(node.name);
      if (node.reachable && depth !== undefined) {
        const list = byDepth.get(depth);
        if (list) {
          list.push(node);
        } else {
          byDepth.set(depth, [node]);
        }
      } else {
        unreachableNodes.push(node);
      }
    }

    const sortedDepths = [...byDepth.keys()].sort((a, b) => a - b);
    const rows: RouteMapNode[][] = [];

    for (const depth of sortedDepths) {
      const layerNodes = byDepth.get(depth);
      if (!layerNodes || layerNodes.length === 0) continue;
      layerNodes.sort((a, b) => compareByLineThenOrder(a, b, graph.nodeOrder));
      const row: ReachableRow = { nodes: layerNodes };
      rows.push(layerNodes);
      allReachableRows.push(row);
    }

    unreachableNodes.sort((a, b) => compareByLineThenOrder(a, b, graph.nodeOrder));
    for (let i = 0; i < unreachableNodes.length; i += MAX_UNREACHABLE_PER_ROW) {
      rows.push(unreachableNodes.slice(i, i + MAX_UNREACHABLE_PER_ROW));
    }

    clusterRows.push(rows);
  }

  orderReachableRows(allReachableRows, graph);

  const clusters: Array<RouteLayoutBox & { fileId: string }> = [];
  const nodes: Record<string, RouteLayoutBox> = {};
  const nodePlacement = new Map<string, NodePlacement>();

  let currentY = OUTER_PADDING;
  let maxClusterRight = 0;

  for (let cIdx = 0; cIdx < clusterOrder.length; cIdx++) {
    const fileId = clusterOrder[cIdx];
    const rows = clusterRows[cIdx];
    if (fileId === undefined || !rows) continue;

    let maxCols = 1;
    for (const row of rows) {
      if (row.length > maxCols) maxCols = row.length;
    }

    const contentWidth = maxCols * NODE_WIDTH + Math.max(0, maxCols - 1) * H_GAP;
    const clusterWidth = CLUSTER_PADDING * 2 + contentWidth;
    const numRows = Math.max(1, rows.length);
    const contentHeight = numRows * NODE_HEIGHT + (numRows - 1) * V_GAP;
    const clusterHeight = CLUSTER_TOP_OFFSET + contentHeight + CLUSTER_PADDING;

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

    for (let rIdx = 0; rIdx < rows.length; rIdx++) {
      const row = rows[rIdx];
      if (!row) continue;
      const nodeY = clusterBox.y + CLUSTER_TOP_OFFSET + rIdx * (NODE_HEIGHT + V_GAP);
      for (let col = 0; col < row.length; col++) {
        const node = row[col];
        if (!node) continue;
        const nodeX = clusterBox.x + CLUSTER_PADDING + col * (NODE_WIDTH + H_GAP);
        const box: RouteLayoutBox = {
          x: nodeX,
          y: nodeY,
          width: NODE_WIDTH,
          height: NODE_HEIGHT,
        };
        nodes[node.name] = box;
        nodePlacement.set(node.name, { clusterIdx: cIdx, rowIdx: rIdx, box });
      }
    }

    currentY += clusterHeight + CLUSTER_GAP;
  }

  const edges: Record<string, { points: Array<[number, number]>; labelAt?: [number, number] }> = {};
  let nextLaneX = maxClusterRight + LANE_START_OFFSET;
  let maxRightX = maxClusterRight;

  for (const edge of map.edges) {
    const fromPos = nodePlacement.get(edge.from);
    const toPos = nodePlacement.get(edge.to);
    if (!fromPos || !toPos) continue;

    const fromBox = fromPos.box;
    const toBox = toPos.box;
    // Chỉ cạnh kề (cùng khung, đích ở đúng hàng hiển thị ngay dưới hàng nguồn, trừ `return`)
    // đi thẳng xuống qua khe giữa hai hàng; mọi cạnh khác đi qua làn riêng bên phải.
    const isAdjacentDownward =
      edge.kind !== 'return' &&
      fromPos.clusterIdx === toPos.clusterIdx &&
      toPos.rowIdx === fromPos.rowIdx + 1;

    if (isAdjacentDownward) {
      const startX = fromBox.x + NODE_WIDTH / 2;
      const startY = fromBox.y + NODE_HEIGHT;
      const endX = toBox.x + NODE_WIDTH / 2;
      const endY = toBox.y;
      const midY = endY - DOWN_EDGE_APPROACH;

      const points: Array<[number, number]> =
        startX === endX
          ? [
              [startX, startY],
              [endX, endY],
            ]
          : [
              [startX, startY],
              [startX, midY],
              [endX, midY],
              [endX, endY],
            ];
      edges[edge.id] = {
        points,
        labelAt: findLabelPosition(points, [startX, midY]),
      };
    } else {
      const laneX = nextLaneX;
      nextLaneX += LANE_GAP;
      if (laneX > maxRightX) maxRightX = laneX;

      const isTargetBelow =
        toPos.clusterIdx > fromPos.clusterIdx ||
        (toPos.clusterIdx === fromPos.clusterIdx && toPos.rowIdx > fromPos.rowIdx);

      const outX = fromBox.x + (NODE_WIDTH * 3) / 4;
      const startY = isTargetBelow ? fromBox.y + NODE_HEIGHT : fromBox.y;
      const outY = isTargetBelow ? startY + LANE_OUT_OFFSET : startY - LANE_OUT_OFFSET;

      const inX = toBox.x + (NODE_WIDTH * 7) / 8;
      const endY = toBox.y;
      const inY = endY - LANE_IN_OFFSET;

      const points: Array<[number, number]> = [
        [outX, startY],
        [outX, outY],
        [laneX, outY],
        [laneX, inY],
        [inX, inY],
        [inX, endY],
      ];
      edges[edge.id] = {
        points,
        labelAt: findLabelPosition(points, [laneX, (outY + inY) / 2]),
      };
    }
  }

  const lastCluster = clusters[clusters.length - 1];
  const maxClusterBottom = lastCluster ? lastCluster.y + lastCluster.height : 0;

  return {
    width: maxRightX + OUTER_PADDING,
    height: maxClusterBottom + OUTER_PADDING,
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
