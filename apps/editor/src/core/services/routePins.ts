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
// Giữ tối đa 4 lời gọi đang mở: lời gọi ngoài cùng chiếm 1 tầng, bên trong tối đa 3 tầng.
const MAX_OUTER_NESTED = 3;

interface ReturnPath {
  edges: RouteMapEdge[];
  cost: number;
}

interface OutgoingEdge {
  edge: RouteMapEdge;
  toIdx: number;
  returnPath: ReturnPath | undefined;
}

type ResolvedPin =
  | { type: 'scene'; sceneIdx: number }
  | { type: 'edge'; edge: RouteMapEdge; fromIdx: number; toIdx: number };

interface ExcursionStep {
  prevStage: number;
  callEdge?: RouteMapEdge;
  childTrip?: ExcursionResult;
  childOut: number;
  returnPath?: ReturnPath;
}

interface ExcursionResult {
  enter: number;
  costs: Int32Array;
  steps: Array<ExcursionStep | undefined>;
}

interface GraphContext {
  numNodes: number;
  numStages: number;
  resolvedPins: ResolvedPin[];
  outgoing: OutgoingEdge[][];
  getReturnPath: (calleeIdx: number, callerIdx: number) => ReturnPath | undefined;
}

function isCallEdge(edge: RouteMapEdge): boolean {
  return edge.kind === 'call' || (edge.kind === 'choice' && edge.action === 'call');
}

function encodeBaseState(stage: number, nodeIdx: number, normal: number, numNodes: number): number {
  return (stage * numNodes + nodeIdx) * 2 + normal;
}

function resolvePins(
  pins: readonly RoutePin[],
  nodeIndexByName: Map<string, number>,
  edgeById: Map<string, RouteMapEdge>,
): ResolvedPin[] | null {
  // Mọi ghim phải còn tồn tại trong đồ thị (cạnh `return` không thể ghim).
  const resolved: ResolvedPin[] = [];
  for (const pin of pins) {
    if (pin.type === 'scene') {
      const sceneIdx = nodeIndexByName.get(pin.scene);
      if (sceneIdx === undefined) {
        return null;
      }
      resolved.push({ type: 'scene', sceneIdx });
      continue;
    }

    const edge = edgeById.get(pin.edgeId);
    if (!edge || edge.kind === 'return' || !edge.pinnable) {
      return null;
    }
    const fromIdx = nodeIndexByName.get(edge.from);
    const toIdx = nodeIndexByName.get(edge.to);
    if (fromIdx === undefined || toIdx === undefined) {
      return null;
    }
    resolved.push({ type: 'edge', edge, fromIdx, toIdx });
  }
  return resolved;
}

function createReturnPathFinder(
  numNodes: number,
  nodeIndexByName: ReadonlyMap<string, number>,
  nodeNameByIndex: readonly string[],
  outgoing: ReadonlyArray<ReadonlyArray<OutgoingEdge>>,
  returnCandidatesByCaller: ReadonlyArray<ReadonlyArray<RouteMapEdge>>,
): (calleeIdx: number, callerIdx: number) => ReturnPath | undefined {
  const memo = new Map<number, ReturnPath | null>();
  const visitStamp = new Int32Array(numNodes);
  const bestWeight = new Float64Array(numNodes);
  const parentNode = new Int32Array(numNodes);
  const parentEdge = new Array<RouteMapEdge | undefined>(numNodes);
  let currentStamp = 0;

  return (calleeIdx: number, callerIdx: number): ReturnPath | undefined => {
    const key = calleeIdx * numNodes + callerIdx;
    const cached = memo.get(key);
    if (cached !== undefined) {
      return cached ?? undefined;
    }

    const allToCaller = returnCandidatesByCaller[callerIdx];
    const calleeName = nodeNameByIndex[calleeIdx];
    if (!allToCaller || allToCaller.length === 0 || calleeName === undefined) {
      memo.set(key, null);
      return undefined;
    }

    const candidates: RouteMapEdge[] = [];
    for (const edge of allToCaller) {
      const matches =
        edge.callees !== undefined ? edge.callees.includes(calleeName) : edge.from === calleeName;
      if (matches) {
        candidates.push(edge);
      }
    }

    if (candidates.length === 0) {
      memo.set(key, null);
      return undefined;
    }

    // Ưu tiên cạnh return xuất phát trực tiếp từ chính scene được gọi.
    for (const edge of candidates) {
      if (edge.from === calleeName) {
        const result: ReturnPath = { edges: [edge], cost: 0 };
        memo.set(key, result);
        return result;
      }
    }

    currentStamp += 1;
    const stamp = currentStamp;
    const queue: number[] = [calleeIdx];
    visitStamp[calleeIdx] = stamp;
    bestWeight[calleeIdx] = 0;
    parentNode[calleeIdx] = -1;
    parentEdge[calleeIdx] = undefined;

    let head = 0;
    while (head < queue.length) {
      const node = queue[head++];
      if (node === undefined) continue;
      const weightHere = bestWeight[node];
      if (weightHere === undefined) continue;

      const edges = outgoing[node];
      if (!edges) continue;
      for (const item of edges) {
        if (isCallEdge(item.edge)) continue;
        const v = item.toIdx;
        const nw = weightHere + item.edge.branchCost * numNodes + 1;
        const prevWeight = bestWeight[v];
        if (visitStamp[v] !== stamp || prevWeight === undefined || nw < prevWeight) {
          visitStamp[v] = stamp;
          bestWeight[v] = nw;
          parentNode[v] = node;
          parentEdge[v] = item.edge;
          queue.push(v);
        }
      }
    }

    let bestCandidate: RouteMapEdge | undefined;
    let bestFromIdx = -1;
    let minWeight = Infinity;
    for (const edge of candidates) {
      const fromIdx = nodeIndexByName.get(edge.from);
      if (fromIdx === undefined || visitStamp[fromIdx] !== stamp) continue;
      const w = bestWeight[fromIdx];
      if (w !== undefined && w < minWeight) {
        minWeight = w;
        bestCandidate = edge;
        bestFromIdx = fromIdx;
      }
    }

    if (bestCandidate !== undefined) {
      const connecting: RouteMapEdge[] = [];
      let totalCost = bestCandidate.branchCost;
      let cur = bestFromIdx;
      while (cur !== calleeIdx) {
        const pe = parentEdge[cur];
        const pn = parentNode[cur];
        if (pe === undefined || pn === undefined || pn < 0) break;
        connecting.push(pe);
        totalCost += pe.branchCost;
        cur = pn;
      }
      connecting.reverse();
      connecting.push(bestCandidate);
      const result: ReturnPath = { edges: connecting, cost: totalCost };
      memo.set(key, result);
      return result;
    }

    // Không có đoạn nối (ví dụ map dựng tay): dùng riêng ứng viên đầu tiên.
    const fallback = candidates[0];
    if (!fallback) {
      memo.set(key, null);
      return undefined;
    }
    const result: ReturnPath = { edges: [fallback], cost: 0 };
    memo.set(key, result);
    return result;
  };
}

function createExcursionSolver(
  ctx: GraphContext,
): (nested: number, nodeIdx: number, enter: number) => ExcursionResult {
  const { numNodes, numStages, resolvedPins, outgoing, getReturnPath } = ctx;
  const memo = new Map<number, ExcursionResult>();
  const nodeStride = numNodes * numStages;

  const solve = (nested: number, nodeIdx: number, enter: number): ExcursionResult => {
    const memoKey = nested * nodeStride + nodeIdx * numStages + enter;
    const cached = memo.get(memoKey);
    if (cached !== undefined) {
      return cached;
    }

    const costs = new Int32Array(numStages);
    costs.fill(INF_COST);
    costs[enter] = 0;
    const steps = new Array<ExcursionStep | undefined>(numStages);

    const relaxCall = (
      fromStage: number,
      baseCost: number,
      callEdge: RouteMapEdge,
      toIdx: number,
      enterChild: number,
      returnPath: ReturnPath,
    ): void => {
      const childTrip = solve(nested - 1, toIdx, enterChild);
      for (let out = fromStage + 1; out < numStages; out += 1) {
        const childCost = childTrip.costs[out];
        if (childCost === undefined || childCost >= INF_COST) continue;
        const nd = baseCost + callEdge.branchCost + childCost + returnPath.cost;
        const prevBest = costs[out] ?? INF_COST;
        if (nd < prevBest) {
          costs[out] = nd;
          steps[out] = {
            prevStage: fromStage,
            callEdge,
            childTrip,
            childOut: out,
            returnPath,
          };
        }
      }
    };

    // Đoạn chỉ tăng qua ghim scene hoặc chuyến gọi-rồi-về nên duyệt tuyến tính từ enter lên.
    for (let s = enter; s < resolvedPins.length; s += 1) {
      const costHere = costs[s] ?? INF_COST;
      if (costHere >= INF_COST) continue;

      const pin = resolvedPins[s];
      if (pin?.type === 'scene' && pin.sceneIdx === nodeIdx) {
        const prevBest = costs[s + 1] ?? INF_COST;
        if (costHere < prevBest) {
          costs[s + 1] = costHere;
          steps[s + 1] = { prevStage: s, childOut: -1 };
        }
      } else if (
        nested > 0 &&
        pin?.type === 'edge' &&
        pin.fromIdx === nodeIdx &&
        isCallEdge(pin.edge)
      ) {
        const returnPath = getReturnPath(pin.toIdx, nodeIdx);
        if (returnPath !== undefined) {
          relaxCall(s, costHere, pin.edge, pin.toIdx, s + 1, returnPath);
        }
      }

      if (nested > 0) {
        const edges = outgoing[nodeIdx];
        if (edges) {
          for (const item of edges) {
            if (!isCallEdge(item.edge) || item.returnPath === undefined) continue;
            relaxCall(s, costHere, item.edge, item.toIdx, s, item.returnPath);
          }
        }
      }
    }

    const result: ExcursionResult = { enter, costs, steps };
    memo.set(memoKey, result);
    return result;
  };

  return solve;
}

function appendExcursionPath(
  trip: ExcursionResult,
  out: number,
  nodes: string[],
  edgeIds: string[],
): void {
  const chain: ExcursionStep[] = [];
  let cursor = out;
  while (cursor > trip.enter) {
    const step = trip.steps[cursor];
    if (step === undefined) break;
    chain.push(step);
    cursor = step.prevStage;
  }

  for (let i = chain.length - 1; i >= 0; i -= 1) {
    const step = chain[i];
    if (
      step === undefined ||
      step.callEdge === undefined ||
      step.childTrip === undefined ||
      step.returnPath === undefined
    ) {
      continue;
    }
    edgeIds.push(step.callEdge.id);
    nodes.push(step.callEdge.to);
    appendExcursionPath(step.childTrip, step.childOut, nodes, edgeIds);
    for (const retEdge of step.returnPath.edges) {
      edgeIds.push(retEdge.id);
      nodes.push(retEdge.to);
    }
  }
}

/**
 * Tìm đường ngắn nhất theo `branchCost` từ `map.entryScene` đi qua lần lượt từng ghim
 * trong `pins` tới scene `target`.
 *
 * Trạng thái tìm kiếm chính gồm `(đoạn, scene, normal)` với `normal = 1` ở entry và sau cạnh
 * không phải lời gọi, `normal = 0` sau `call` hoặc `choice` có `action: 'call'`.
 *
 * Quy tắc đi cạnh:
 * - Cạnh `next` chỉ đi được khi `normal = 1`; cạnh `return` không tự đi trong vòng chính và
 *   không thể ghim.
 * - Khi `pins` rỗng: bỏ qua mọi cạnh `return`.
 * - Khi có ghim: tại mỗi cạnh gọi `A -> B` có đường quay về tới `A` (ưu tiên cạnh `return` trực
 *   tiếp từ `B`, nếu không có thì tìm đoạn nối ít rẽ nhánh nhất qua các cạnh không phải
 *   `return`/lời gọi tới một cạnh `return` có `(callees ?? [from])` chứa `B`, hoặc dùng riêng ứng
 *   viên đầu tiên nếu không có đoạn nối), ngoài bước đi thẳng sang `(B, 0)`, còn xét bước nhảy
 *   gọi-rồi-về tới `(out, A, normal)` (`out > đoạn hiện tại`) bằng quy hoạch động `excursion` (tối
 *   đa 3 tầng lồng nhau bên trong, ứng với tối đa 4 lời gọi đang mở). Mọi cạnh không phải
 *   `call`/`return` đều xoá chuỗi lời gọi nên giữa lúc gọi và lúc `return` chỉ có ghim scene và
 *   các chuyến gọi-rồi-về lồng bên trong; nhờ vậy con trỏ luôn quay lại đúng `(A, normal)` cũ và
 *   chuyến gọi-rồi-về chỉ làm tăng đoạn.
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
  const nodeNameByIndex: string[] = [];
  for (const node of map.nodes) {
    if (!nodeIndexByName.has(node.name)) {
      nodeIndexByName.set(node.name, nodeIndexByName.size);
      nodeNameByIndex.push(node.name);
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
  const returnCandidatesByCaller: RouteMapEdge[][] | undefined = trackCalls
    ? Array.from({ length: numNodes }, () => [])
    : undefined;
  const outgoing: OutgoingEdge[][] = Array.from({ length: numNodes }, () => []);

  for (const edge of map.edges) {
    edgeById.set(edge.id, edge);
    if (!trackCalls && edge.kind === 'return') continue;
    const fromIdx = nodeIndexByName.get(edge.from);
    const toIdx = nodeIndexByName.get(edge.to);
    if (fromIdx === undefined || toIdx === undefined) continue;
    if (edge.kind === 'return') {
      returnCandidatesByCaller?.[toIdx]?.push(edge);
      continue;
    }
    outgoing[fromIdx]?.push({ edge, toIdx, returnPath: undefined });
  }

  const resolvedPins = resolvePins(pins, nodeIndexByName, edgeById);
  if (resolvedPins === null) {
    return UNREACHABLE_RESULT;
  }

  const getReturnPath =
    trackCalls && returnCandidatesByCaller !== undefined
      ? createReturnPathFinder(
          numNodes,
          nodeIndexByName,
          nodeNameByIndex,
          outgoing,
          returnCandidatesByCaller,
        )
      : undefined;

  if (getReturnPath !== undefined) {
    for (let fromIdx = 0; fromIdx < numNodes; fromIdx += 1) {
      const list = outgoing[fromIdx];
      if (!list) continue;
      for (const item of list) {
        if (isCallEdge(item.edge)) {
          item.returnPath = getReturnPath(item.toIdx, fromIdx);
        }
      }
    }
  }

  const numStages = resolvedPins.length + 1;
  const numStates = numStages * numNodes * 2;
  const bestDist = new Int32Array(numStates);
  bestDist.fill(INF_COST);
  const settled = new Uint8Array(numStates);
  const parentState = new Int32Array(numStates);
  parentState.fill(-1);
  const parentEdge = new Array<RouteMapEdge | undefined>(numStates);
  const parentReturn = new Array<ReturnPath | undefined>(numStates);
  const parentTrip = new Array<ExcursionResult | undefined>(numStates);
  const parentTripOut = new Int32Array(numStates);
  parentTripOut.fill(-1);

  const startState = encodeBaseState(0, entryIdx, 1, numNodes);
  bestDist[startState] = 0;

  // Hàng đợi Dial theo từng mức chi phí vì bước gọi-rồi-về có thể tốn hơn 1 nhánh.
  const buckets: number[][] = [[startState]];
  let queued = 1;
  let currentCost = 0;
  let goalState = -1;

  const getExcursion =
    getReturnPath !== undefined
      ? createExcursionSolver({ numNodes, numStages, resolvedPins, outgoing, getReturnPath })
      : undefined;

  const enqueue = (state: number, dist: number): void => {
    let bucket = buckets[dist];
    if (!bucket) {
      bucket = [];
      buckets[dist] = bucket;
    }
    bucket.push(state);
    queued += 1;
  };

  const relaxState = (
    prevState: number,
    nextState: number,
    cost: number,
    edge: RouteMapEdge | undefined,
    trip?: ExcursionResult,
    tripOut = -1,
    returnPath?: ReturnPath,
  ): void => {
    const nd = currentCost + cost;
    const prevBest = bestDist[nextState] ?? INF_COST;
    if (nd < prevBest) {
      bestDist[nextState] = nd;
      parentState[nextState] = prevState;
      parentEdge[nextState] = edge;
      parentTrip[nextState] = trip;
      parentTripOut[nextState] = tripOut;
      parentReturn[nextState] = returnPath;
      enqueue(nextState, nd);
    }
  };

  const tryStepEdge = (
    prevState: number,
    stage: number,
    nextStage: number,
    nodeIdx: number,
    normal: number,
    edge: RouteMapEdge,
    toIdx: number,
    returnPath: ReturnPath | undefined,
  ): void => {
    if (edge.kind === 'next' && normal === 0) return;

    if (isCallEdge(edge)) {
      relaxState(prevState, encodeBaseState(nextStage, toIdx, 0, numNodes), edge.branchCost, edge);

      // Giữa lúc gọi và lúc return không có cạnh thường nên chuyến gọi-rồi-về chỉ tăng đoạn.
      if (getExcursion !== undefined && returnPath !== undefined) {
        const trip = getExcursion(MAX_OUTER_NESTED, toIdx, nextStage);
        for (let out = stage + 1; out < numStages; out += 1) {
          const tripCost = trip.costs[out];
          if (tripCost === undefined || tripCost >= INF_COST) continue;
          const jumpState = encodeBaseState(out, nodeIdx, normal, numNodes);
          const jumpCost = edge.branchCost + tripCost + returnPath.cost;
          relaxState(prevState, jumpState, jumpCost, edge, trip, out, returnPath);
        }
      }
      return;
    }

    relaxState(prevState, encodeBaseState(nextStage, toIdx, 1, numNodes), edge.branchCost, edge);
  };

  while (queued > 0) {
    const bucket = buckets[currentCost];
    if (!bucket || bucket.length === 0) {
      currentCost += 1;
      continue;
    }

    let head = 0;
    while (head < bucket.length) {
      const state = bucket[head++];
      queued -= 1;
      if (state === undefined || settled[state] === 1) continue;
      settled[state] = 1;

      const normal = state % 2;
      const nodeAndStage = (state - normal) / 2;
      const nodeIdx = nodeAndStage % numNodes;
      const stage = (nodeAndStage - nodeIdx) / numNodes;

      if (stage === resolvedPins.length && nodeIdx === targetIdx) {
        goalState = state;
        break;
      }

      if (stage < resolvedPins.length) {
        const pin = resolvedPins[stage];
        if (pin?.type === 'scene' && pin.sceneIdx === nodeIdx) {
          relaxState(state, encodeBaseState(stage + 1, nodeIdx, normal, numNodes), 0, undefined);
        } else if (pin?.type === 'edge' && pin.fromIdx === nodeIdx) {
          const returnPath =
            getReturnPath !== undefined && isCallEdge(pin.edge)
              ? getReturnPath(pin.toIdx, nodeIdx)
              : undefined;
          tryStepEdge(state, stage, stage + 1, nodeIdx, normal, pin.edge, pin.toIdx, returnPath);
        }
      }

      const edges = outgoing[nodeIdx];
      if (edges) {
        for (const item of edges) {
          tryStepEdge(state, stage, stage, nodeIdx, normal, item.edge, item.toIdx, item.returnPath);
        }
      }
    }

    if (goalState !== -1) {
      break;
    }
    buckets[currentCost] = [];
    currentCost += 1;
  }

  if (goalState === -1) {
    return UNREACHABLE_RESULT;
  }

  const pathStates: number[] = [];
  let cursor = goalState;
  while (cursor !== startState) {
    const prev = parentState[cursor];
    if (prev === undefined || prev < 0) {
      return UNREACHABLE_RESULT;
    }
    pathStates.push(cursor);
    cursor = prev;
  }

  const nodes: string[] = [map.entryScene];
  const edgeIds: string[] = [];
  for (let i = pathStates.length - 1; i >= 0; i -= 1) {
    const state = pathStates[i];
    if (state === undefined) continue;
    const edge = parentEdge[state];
    if (edge === undefined) continue;

    edgeIds.push(edge.id);
    nodes.push(edge.to);

    const trip = parentTrip[state];
    const returnPath = parentReturn[state];
    const out = parentTripOut[state] ?? -1;
    if (trip !== undefined && returnPath !== undefined && out >= 0) {
      appendExcursionPath(trip, out, nodes, edgeIds);
      for (const retEdge of returnPath.edges) {
        edgeIds.push(retEdge.id);
        nodes.push(retEdge.to);
      }
    }
  }

  return {
    reachable: true,
    nodes,
    edgeIds,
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
