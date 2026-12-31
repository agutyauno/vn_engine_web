import type { RouteMap, RouteMapEdge, RouteMapNode, RouteWaypoint } from '@vn-engine/shared-types';
import type { RoutePin } from '../stores/routeMapStore';

/** Kết quả tìm đường qua danh sách ghim trên Route Map. */
export interface RoutePathResult {
  reachable: boolean;
  nodes: string[];
  edgeIds: string[];
  branches: number;
}

const UNREACHABLE_RESULT: RoutePathResult = {
  reachable: false,
  nodes: [],
  edgeIds: [],
  branches: 0,
};

const INF_COST = 0x3fffffff;
const MAX_CALL_DEPTH = 4;

interface CallChainTable {
  parent: number[];
  caller: number[];
  callerNormal: number[];
  len: number[];
  dropOldest: number[];
  byKey: Map<number, number>;
}

interface OutgoingEdge {
  edge: RouteMapEdge;
  toIdx: number;
}

type ResolvedPin =
  | { type: 'scene'; sceneIdx: number }
  | { type: 'edge'; edge: RouteMapEdge; fromIdx: number; toIdx: number };

function isCallEdge(edge: RouteMapEdge): boolean {
  return edge.kind === 'call' || (edge.kind === 'choice' && edge.action === 'call');
}

function encodeBaseState(stage: number, nodeIdx: number, normal: number, numNodes: number): number {
  return (stage * numNodes + nodeIdx) * 2 + normal;
}

function createCallChainTable(): CallChainTable {
  return {
    parent: [0],
    caller: [-1],
    callerNormal: [0],
    len: [0],
    dropOldest: [0],
    byKey: new Map<number, number>(),
  };
}

function pushCallExact(
  table: CallChainTable,
  parentId: number,
  callerIdx: number,
  callerNormal: number,
  nodeStride: number,
): number {
  const key = parentId * nodeStride + callerIdx * 2 + callerNormal;
  const existing = table.byKey.get(key);
  if (existing !== undefined) {
    return existing;
  }

  const parentLen = table.len[parentId] ?? 0;
  // Tính chuỗi bỏ phần tử cũ nhất trước khi cấp id mới để giữ các mảng song song đồng bộ chỉ số.
  const dropped =
    parentLen === 0
      ? 0
      : pushCallExact(table, table.dropOldest[parentId] ?? 0, callerIdx, callerNormal, nodeStride);

  const id = table.parent.length;
  table.parent.push(parentId);
  table.caller.push(callerIdx);
  table.callerNormal.push(callerNormal);
  table.len.push(parentLen + 1);
  table.dropOldest.push(dropped);
  table.byKey.set(key, id);
  return id;
}

function pushCall(
  table: CallChainTable,
  chainId: number,
  callerIdx: number,
  callerNormal: number,
  nodeStride: number,
): number {
  const currentLen = table.len[chainId] ?? 0;
  let baseId = chainId;
  if (currentLen >= MAX_CALL_DEPTH) {
    baseId = table.dropOldest[chainId] ?? 0;
  }
  return pushCallExact(table, baseId, callerIdx, callerNormal, nodeStride);
}

/**
 * Tìm đường ngắn nhất theo `branchCost` từ `map.entryScene` đi qua lần lượt từng ghim
 * trong `pins` tới scene `target`.
 *
 * Quy tắc đi cạnh:
 * - Khi `pins` rỗng: bỏ qua mọi cạnh `return` và không theo dõi lời gọi; trạng thái gồm
 *   `(scene, normal)` với `normal = 1` ở entry và sau cạnh không phải lời gọi, `normal = 0`
 *   sau `call` hoặc `choice` có `action: 'call'`.
 * - Khi có ghim: trạng thái gồm `(đoạn, scene, normal, chuỗi lời gọi đang mở)` (tối đa 4 lời gọi
 *   gần nhất):
 *   - Cạnh `call` hoặc `choice` có `action: 'call'` (kể cả khi được ghim): đưa đích về
 *     `normal = 0` và đẩy `(scene hiện tại, normal hiện tại)` vào chuỗi (đủ 4 phần tử thì bỏ
 *     phần tử cũ nhất trước).
 *   - Cạnh `return` `B -> A`: chỉ đi được khi phần tử cuối chuỗi có scene gọi là `A`; khôi phục
 *     `normal` từ phần tử đó và bỏ phần tử cuối với chi phí `edge.branchCost`.
 *   - Mọi cạnh khác (`goto`, `if`, `next`, `choice` thường), kể cả khi được ghim: đặt `normal = 1`
 *     và xoá rỗng chuỗi lời gọi.
 *   - Ghim scene chuyển sang đoạn tiếp theo và giữ nguyên `normal` lẫn chuỗi lời gọi.
 * - Cạnh `return` không thể ghim; cạnh `next` chỉ đi được khi `normal = 1`.
 */
export function computeRoutePath(
  map: RouteMap,
  pins: readonly RoutePin[],
  target: string,
): RoutePathResult {
  if (map.entryScene === null) {
    return UNREACHABLE_RESULT;
  }

  const nodeIndexByName = new Map<string, number>();
  for (const node of map.nodes) {
    if (!nodeIndexByName.has(node.name)) {
      nodeIndexByName.set(node.name, nodeIndexByName.size);
    }
  }

  const entryIdx = nodeIndexByName.get(map.entryScene);
  const targetIdx = nodeIndexByName.get(target);
  if (entryIdx === undefined || targetIdx === undefined) {
    return UNREACHABLE_RESULT;
  }

  const trackCalls = pins.length > 0;
  const numNodes = nodeIndexByName.size;
  const edgeById = new Map<string, RouteMapEdge>();
  const outgoing: OutgoingEdge[][] = Array.from({ length: numNodes }, () => []);
  for (const edge of map.edges) {
    edgeById.set(edge.id, edge);
    if (!trackCalls && edge.kind === 'return') continue;
    const fromIdx = nodeIndexByName.get(edge.from);
    const toIdx = nodeIndexByName.get(edge.to);
    if (fromIdx === undefined || toIdx === undefined) continue;
    outgoing[fromIdx]?.push({ edge, toIdx });
  }

  // Mọi ghim phải còn tồn tại trong đồ thị (cạnh `return` không thể ghim).
  const resolvedPins: ResolvedPin[] = [];
  for (const pin of pins) {
    if (pin.type === 'scene') {
      const sceneIdx = nodeIndexByName.get(pin.scene);
      if (sceneIdx === undefined) {
        return UNREACHABLE_RESULT;
      }
      resolvedPins.push({ type: 'scene', sceneIdx });
    } else {
      const edge = edgeById.get(pin.edgeId);
      if (!edge || edge.kind === 'return' || !edge.pinnable) {
        return UNREACHABLE_RESULT;
      }
      const fromIdx = nodeIndexByName.get(edge.from);
      const toIdx = nodeIndexByName.get(edge.to);
      if (fromIdx === undefined || toIdx === undefined) {
        return UNREACHABLE_RESULT;
      }
      resolvedPins.push({ type: 'edge', edge, fromIdx, toIdx });
    }
  }

  const nodeStride = numNodes * 2;
  const numStages = resolvedPins.length + 1;
  const numBaseStates = numStages * nodeStride;
  const callTable = createCallChainTable();

  // Cấp id tăng dần cho từng trạng thái gặp tới để giữ bestDist/settled/parent là mảng phẳng.
  const stateIdByKey = new Map<number, number>();
  const stateBase: number[] = [];
  const stateCall: number[] = [];
  const bestDist: number[] = [];
  const settled: number[] = [];
  const parentState: number[] = [];
  const parentEdge: Array<RouteMapEdge | undefined> = [];

  const getOrCreateStateId = (base: number, callId: number): number => {
    const key = callId * numBaseStates + base;
    const existing = stateIdByKey.get(key);
    if (existing !== undefined) {
      return existing;
    }
    const id = stateBase.length;
    stateIdByKey.set(key, id);
    stateBase.push(base);
    stateCall.push(callId);
    bestDist.push(INF_COST);
    settled.push(0);
    parentState.push(-1);
    parentEdge.push(undefined);
    return id;
  };

  const startBase = encodeBaseState(0, entryIdx, 1, numNodes);
  const startState = getOrCreateStateId(startBase, 0);
  bestDist[startState] = 0;

  // Dial 2 hàng đợi (branchCost chỉ có 0 hoặc 1) để duyệt tất định theo thứ tự map.edges.
  let currentLevel: number[] = [startState];
  let nextLevel: number[] = [];
  let currentCost = 0;
  let goalState = -1;

  const tryRelax = (
    prevState: number,
    nextBase: number,
    nextCallId: number,
    cost: 0 | 1,
    edge: RouteMapEdge | undefined,
  ): void => {
    const nextState = getOrCreateStateId(nextBase, nextCallId);
    const nd = currentCost + cost;
    const prevBest = bestDist[nextState] ?? INF_COST;
    if (nd < prevBest) {
      bestDist[nextState] = nd;
      parentState[nextState] = prevState;
      parentEdge[nextState] = edge;
      if (cost === 0) {
        currentLevel.push(nextState);
      } else {
        nextLevel.push(nextState);
      }
    }
  };

  const tryStepEdge = (
    prevState: number,
    nextStage: number,
    nodeIdx: number,
    normal: number,
    callId: number,
    edge: RouteMapEdge,
    toIdx: number,
  ): void => {
    if (edge.kind === 'next' && normal === 0) return;

    let nextNormal: number;
    let nextCallId: number;

    if (edge.kind === 'return') {
      if (!trackCalls || callId === 0 || callTable.caller[callId] !== toIdx) {
        return;
      }
      nextNormal = callTable.callerNormal[callId] ?? 1;
      nextCallId = callTable.parent[callId] ?? 0;
    } else if (isCallEdge(edge)) {
      nextNormal = 0;
      nextCallId = trackCalls ? pushCall(callTable, callId, nodeIdx, normal, nodeStride) : 0;
    } else {
      nextNormal = 1;
      nextCallId = 0;
    }

    const nextBase = encodeBaseState(nextStage, toIdx, nextNormal, numNodes);
    tryRelax(prevState, nextBase, nextCallId, edge.branchCost, edge);
  };

  while (currentLevel.length > 0 || nextLevel.length > 0) {
    if (currentLevel.length === 0) {
      currentCost += 1;
      currentLevel = nextLevel;
      nextLevel = [];
    }

    let head = 0;
    while (head < currentLevel.length) {
      const state = currentLevel[head++];
      if (state === undefined || settled[state] === 1) continue;
      settled[state] = 1;

      const base = stateBase[state];
      const callId = stateCall[state];
      if (base === undefined || callId === undefined) continue;

      const normal = base % 2;
      const nodeAndStage = (base - normal) / 2;
      const nodeIdx = nodeAndStage % numNodes;
      const stage = (nodeAndStage - nodeIdx) / numNodes;

      if (stage === resolvedPins.length && nodeIdx === targetIdx) {
        goalState = state;
        break;
      }

      if (stage < resolvedPins.length) {
        const pin = resolvedPins[stage];
        if (pin?.type === 'scene' && pin.sceneIdx === nodeIdx) {
          const nextBase = encodeBaseState(stage + 1, nodeIdx, normal, numNodes);
          tryRelax(state, nextBase, callId, 0, undefined);
        } else if (pin?.type === 'edge' && pin.fromIdx === nodeIdx) {
          tryStepEdge(state, stage + 1, nodeIdx, normal, callId, pin.edge, pin.toIdx);
        }
      }

      const edges = outgoing[nodeIdx];
      if (edges) {
        for (const item of edges) {
          tryStepEdge(state, stage, nodeIdx, normal, callId, item.edge, item.toIdx);
        }
      }
    }

    if (goalState !== -1) {
      break;
    }
    currentLevel = [];
  }

  if (goalState === -1) {
    return UNREACHABLE_RESULT;
  }

  const reversedNodes: string[] = [];
  const reversedEdgeIds: string[] = [];
  let cursor = goalState;
  while (cursor !== startState) {
    const prev = parentState[cursor];
    if (prev === undefined || prev < 0) {
      return UNREACHABLE_RESULT;
    }
    const edge = parentEdge[cursor];
    if (edge !== undefined) {
      reversedEdgeIds.push(edge.id);
      reversedNodes.push(edge.to);
    }
    cursor = prev;
  }

  reversedNodes.push(map.entryScene);
  reversedNodes.reverse();
  reversedEdgeIds.reverse();

  return {
    reachable: true,
    nodes: reversedNodes,
    edgeIds: reversedEdgeIds,
    branches: bestDist[goalState] ?? 0,
  };
}

/**
 * Chuyển danh sách ghim thành mảng `RouteWaypoint` theo thứ tự ghim;
 * bỏ qua ghim không còn trong `map` hoặc cạnh không thể ghim.
 */
export function toRouteWaypoints(map: RouteMap, pins: readonly RoutePin[]): RouteWaypoint[] {
  const nodeByName = new Map<string, RouteMapNode>();
  for (const node of map.nodes) {
    nodeByName.set(node.name, node);
  }

  const edgeById = new Map<string, RouteMapEdge>();
  for (const edge of map.edges) {
    edgeById.set(edge.id, edge);
  }

  const waypoints: RouteWaypoint[] = [];
  for (const pin of pins) {
    if (pin.type === 'scene') {
      const node = nodeByName.get(pin.scene);
      if (node) {
        waypoints.push({ instructionIndex: node.sceneIndex });
      }
      continue;
    }

    const edge = edgeById.get(pin.edgeId);
    if (!edge || !edge.pinnable || edge.kind === 'return') {
      continue;
    }

    if (edge.kind === 'choice' && edge.optionIndex !== undefined) {
      waypoints.push({
        instructionIndex: edge.sourceIndex,
        optionIndex: edge.optionIndex,
      });
    } else {
      waypoints.push({ instructionIndex: edge.sourceIndex });
    }
  }

  return waypoints;
}
