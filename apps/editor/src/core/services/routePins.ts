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

function isCallEdge(edge: RouteMapEdge): boolean {
  return edge.kind === 'call' || (edge.kind === 'choice' && edge.action === 'call');
}

function encodeState(stage: number, nodeIdx: number, normal: number, numNodes: number): number {
  return (stage * numNodes + nodeIdx) * 2 + normal;
}

/**
 * Tìm đường ngắn nhất theo `branchCost` từ `map.entryScene` đi qua lần lượt từng ghim
 * trong `pins` tới scene `target`.
 *
 * Quy tắc đi cạnh:
 * - Bỏ qua cạnh `return`.
 * - Trạng thái tìm kiếm gồm `(scene, normal)`: entry ở trạng thái thường (`normal = 1`),
 *   cạnh `call` hoặc `choice` có `action: 'call'` đưa đích về trạng thái chỉ-qua-lời-gọi (`normal = 0`),
 *   các cạnh khác đưa đích về trạng thái thường (`normal = 1`); trạng thái được giữ qua ranh giới các đoạn.
 * - Cạnh `next` chỉ đi được từ trạng thái thường (`normal = 1`).
 */
export function computeRoutePath(
  map: RouteMap,
  pins: readonly RoutePin[],
  target: string,
): RoutePathResult {
  if (map.entryScene === null) {
    return UNREACHABLE_RESULT;
  }

  const sceneNames: string[] = [];
  const nodeIndexByName = new Map<string, number>();
  for (const node of map.nodes) {
    if (!nodeIndexByName.has(node.name)) {
      nodeIndexByName.set(node.name, sceneNames.length);
      sceneNames.push(node.name);
    }
  }

  const entryIdx = nodeIndexByName.get(map.entryScene);
  const targetIdx = nodeIndexByName.get(target);
  if (entryIdx === undefined || targetIdx === undefined) {
    return UNREACHABLE_RESULT;
  }

  const edgeById = new Map<string, RouteMapEdge>();
  const outgoing = new Map<string, RouteMapEdge[]>();
  for (const edge of map.edges) {
    edgeById.set(edge.id, edge);
    if (edge.kind === 'return') continue;
    if (!nodeIndexByName.has(edge.from) || !nodeIndexByName.has(edge.to)) continue;
    const list = outgoing.get(edge.from);
    if (list) {
      list.push(edge);
    } else {
      outgoing.set(edge.from, [edge]);
    }
  }

  // Mọi ghim phải còn tồn tại trong đồ thị (cạnh `return` không thể đi).
  for (const pin of pins) {
    if (pin.type === 'scene') {
      if (!nodeIndexByName.has(pin.scene)) {
        return UNREACHABLE_RESULT;
      }
    } else {
      const edge = edgeById.get(pin.edgeId);
      if (
        !edge ||
        edge.kind === 'return' ||
        !edge.pinnable ||
        !nodeIndexByName.has(edge.from) ||
        !nodeIndexByName.has(edge.to)
      ) {
        return UNREACHABLE_RESULT;
      }
    }
  }

  const numNodes = sceneNames.length;
  const numStages = pins.length + 1;
  const totalStates = numStages * numNodes * 2;

  const bestDist = new Int32Array(totalStates);
  bestDist.fill(INF_COST);
  const settled = new Uint8Array(totalStates);
  const parentState = new Int32Array(totalStates);
  parentState.fill(-1);
  const parentEdge: Array<RouteMapEdge | undefined> = new Array<RouteMapEdge | undefined>(
    totalStates,
  );

  const startState = encodeState(0, entryIdx, 1, numNodes);
  bestDist[startState] = 0;

  // Dial 2 hàng đợi (branchCost chỉ có 0 hoặc 1) để duyệt tất định theo thứ tự map.edges.
  let currentLevel: number[] = [startState];
  let nextLevel: number[] = [];
  let currentCost = 0;
  let goalState = -1;

  const tryRelax = (
    prevState: number,
    nextState: number,
    cost: 0 | 1,
    edge: RouteMapEdge | undefined,
  ): void => {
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

      const normal = state % 2;
      const nodeAndStage = (state - normal) / 2;
      const nodeIdx = nodeAndStage % numNodes;
      const stage = (nodeAndStage - nodeIdx) / numNodes;

      if (stage === pins.length && nodeIdx === targetIdx) {
        goalState = state;
        break;
      }

      const sceneName = sceneNames[nodeIdx];
      if (sceneName === undefined) continue;

      if (stage < pins.length) {
        const pin = pins[stage];
        if (pin?.type === 'scene' && pin.scene === sceneName) {
          const nextState = encodeState(stage + 1, nodeIdx, normal, numNodes);
          tryRelax(state, nextState, 0, undefined);
        } else if (pin?.type === 'edge') {
          const pinnedEdge = edgeById.get(pin.edgeId);
          if (
            pinnedEdge &&
            pinnedEdge.from === sceneName &&
            !(pinnedEdge.kind === 'next' && normal === 0)
          ) {
            const toIdx = nodeIndexByName.get(pinnedEdge.to);
            if (toIdx !== undefined) {
              const nextNormal = isCallEdge(pinnedEdge) ? 0 : 1;
              const nextState = encodeState(stage + 1, toIdx, nextNormal, numNodes);
              tryRelax(state, nextState, pinnedEdge.branchCost, pinnedEdge);
            }
          }
        }
      }

      const edges = outgoing.get(sceneName);
      if (edges) {
        for (const edge of edges) {
          if (edge.kind === 'next' && normal === 0) continue;
          const toIdx = nodeIndexByName.get(edge.to);
          if (toIdx === undefined) continue;
          const nextNormal = isCallEdge(edge) ? 0 : 1;
          const nextState = encodeState(stage, toIdx, nextNormal, numNodes);
          tryRelax(state, nextState, edge.branchCost, edge);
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
