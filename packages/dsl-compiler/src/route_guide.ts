// ==========================================
// BỘ TÌM ĐƯỜNG TRÊN BYTECODE (ROUTE GUIDE)
// ==========================================

import type { Instruction, RouteGuide, RoutePosition } from '@vn-engine/shared-types';

const NONE_CTX_ID = 0;

interface ReverseEdge {
  from: number;
  weight: number;
}

interface SummaryByCallee {
  site: number;
  next: number;
  baseCost: number;
}

interface SummaryByNext {
  site: number;
  callee: number;
  baseCost: number;
}

/**
 * Hàng đợi ưu tiên cực tiểu (Min-Heap) cho Dijkstra theo cặp (chi phí, mã trạng thái).
 */
class MinHeap {
  private costs: number[] = [];
  private nodes: number[] = [];

  public get size(): number {
    return this.costs.length;
  }

  public push(cost: number, node: number): void {
    this.costs.push(cost);
    this.nodes.push(node);
    this.siftUp(this.costs.length - 1);
  }

  public pop(): { cost: number; node: number } | undefined {
    const len = this.costs.length;
    if (len === 0) return undefined;
    const topCost = this.costs[0];
    const topNode = this.nodes[0];
    const lastCost = this.costs.pop();
    const lastNode = this.nodes.pop();
    if (len > 1 && lastCost !== undefined && lastNode !== undefined) {
      this.costs[0] = lastCost;
      this.nodes[0] = lastNode;
      this.siftDown(0);
    }
    if (topCost === undefined || topNode === undefined) return undefined;
    return { cost: topCost, node: topNode };
  }

  private siftUp(idx: number): void {
    let i = idx;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      const curCost = this.costs[i];
      const parCost = this.costs[parent];
      const curNode = this.nodes[i];
      const parNode = this.nodes[parent];
      if (
        curCost === undefined ||
        parCost === undefined ||
        curNode === undefined ||
        parNode === undefined ||
        curCost >= parCost
      ) {
        break;
      }
      this.costs[i] = parCost;
      this.nodes[i] = parNode;
      this.costs[parent] = curCost;
      this.nodes[parent] = curNode;
      i = parent;
    }
  }

  private siftDown(idx: number): void {
    let i = idx;
    const len = this.costs.length;
    while (true) {
      const left = i * 2 + 1;
      const right = left + 1;
      let smallest = i;
      let smallestCost = this.costs[i];
      if (smallestCost === undefined) break;

      if (left < len) {
        const leftCost = this.costs[left];
        if (leftCost !== undefined && leftCost < smallestCost) {
          smallest = left;
          smallestCost = leftCost;
        }
      }
      if (right < len) {
        const rightCost = this.costs[right];
        if (rightCost !== undefined && rightCost < smallestCost) {
          smallest = right;
          smallestCost = rightCost;
        }
      }
      if (smallest === i) break;

      const curCost = this.costs[i];
      const curNode = this.nodes[i];
      const smNode = this.nodes[smallest];
      if (curCost === undefined || curNode === undefined || smNode === undefined) break;
      this.costs[i] = smallestCost;
      this.nodes[i] = smNode;
      this.costs[smallest] = curCost;
      this.nodes[smallest] = curNode;
      i = smallest;
    }
  }
}

export interface ProgramSceneIndex {
  sceneIndexMap: Map<string, number>;
  containingScenes: string[];
}

export interface ReturnCostLookup {
  getCtxId(ctx: string | null): number;
  getCtxName(ctxId: number): string | null;
  getReturnCost(startIdx: number, startCtxId: number): number | null;
  canSceneReturn(sceneIndex: number, sceneName: string): boolean;
  /** Các scene chứa điểm quay về của lời gọi tới scene này, theo thứ tự bytecode. */
  getReturningScenes(sceneIndex: number, sceneName: string): readonly string[];
}

/**
 * Lập bản đồ tên SCENE/LABEL -> chỉ số lệnh (khớp buildSceneIndexMap của VM)
 * và ghi lại tên SCENE gần nhất đứng trước (hoặc tại) mỗi lệnh.
 */
export function indexProgramScenes(program: ReadonlyArray<Instruction>): ProgramSceneIndex {
  const sceneIndexMap = new Map<string, number>();
  const containingScenes: string[] = new Array(program.length);
  let currentScene = '';

  for (let i = 0; i < program.length; i++) {
    const instr = program[i];
    if (!instr) continue;
    if (instr.type === 'SCENE') {
      currentScene = instr.name;
      sceneIndexMap.set(instr.name, i);
    } else if (instr.type === 'LABEL') {
      sceneIndexMap.set(instr.name, i);
    }
    containingScenes[i] = currentScene;
  }

  return { sceneIndexMap, containingScenes };
}

/**
 * Phân giải tên scene/label theo ngữ nghĩa resolveSceneIndex của VM:
 * khớp chính xác trước, nếu bắt đầu bằng '.' thì ghép phần trước dấu '.' đầu tiên của scene chứa lệnh.
 */
export function resolveTargetName(
  targetName: string,
  containingScene: string,
  sceneIndexMap: ReadonlyMap<string, number>,
): number | null {
  const exact = sceneIndexMap.get(targetName);
  if (exact !== undefined) return exact;

  if (targetName.startsWith('.')) {
    const dotIdx = containingScene.indexOf('.');
    const parentName = dotIdx >= 0 ? containingScene.slice(0, dotIdx) : containingScene;
    const resolved = `${parentName}${targetName}`;
    const idx = sceneIndexMap.get(resolved);
    if (idx !== undefined) return idx;
  }

  return null;
}

type IntraCtxInstruction = Exclude<
  Instruction,
  { type: 'RETURN' | 'SCENE_END' | 'HALT' | 'CALL' | 'CHOICE' }
>;

/**
 * Phát các cạnh điều khiển trong cùng ngữ cảnh call stack cho các lệnh không liên quan tới call/return.
 */
function emitIntraCtxEdges(
  instr: IntraCtxInstruction,
  index: number,
  ctxId: number,
  containingScene: string,
  sceneIndexMap: ReadonlyMap<string, number>,
  emit: (toIdx: number, toCtxId: number, weight: number) => void,
): void {
  switch (instr.type) {
    case 'GOTO': {
      const target = resolveTargetName(instr.targetScene, containingScene, sceneIndexMap);
      if (target !== null) emit(target, ctxId, 0);
      return;
    }
    case 'CONDITIONAL_GOTO': {
      const target = resolveTargetName(instr.targetScene, containingScene, sceneIndexMap);
      if (target !== null) emit(target, ctxId, 1);
      emit(index + 1, ctxId, 1);
      return;
    }
    case 'LOOP_START': {
      emit(index + 1, ctxId, 1);
      const exitTarget = resolveTargetName(
        instr.loopEndTargetScene,
        containingScene,
        sceneIndexMap,
      );
      if (exitTarget !== null) emit(exitTarget, ctxId, 1);
      return;
    }
    case 'LOOP_END': {
      const startTarget = resolveTargetName(
        instr.loopStartTargetScene,
        containingScene,
        sceneIndexMap,
      );
      if (startTarget !== null) emit(startTarget, ctxId, 0);
      return;
    }
    default: {
      emit(index + 1, ctxId, 0);
    }
  }
}

function pushMapArray<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const existing = map.get(key);
  if (existing) {
    existing.push(value);
  } else {
    map.set(key, [value]);
  }
}

/**
 * Tạo bộ tra cứu chi phí / khả năng quay về (`RETURN` hoặc `SCENE_END` khớp ngữ cảnh)
 * có cache dùng chung cho cả `createRouteGuide` và `buildRouteMap`.
 */
export function createReturnCostLookup(
  program: ReadonlyArray<Instruction>,
  sceneIndex: ProgramSceneIndex = indexProgramScenes(program),
): ReturnCostLookup {
  const n = program.length;
  const { sceneIndexMap, containingScenes } = sceneIndex;

  // Ánh xạ ngữ cảnh (targetScene của frame trên cùng, hoặc null khi không có) <-> ctxId
  const idToCtx: Array<string | null> = [null];
  const ctxToId = new Map<string | null, number>([[null, NONE_CTX_ID]]);

  // Cache theo trạng thái mã hóa (ctxId * n + idx): chỉ tính cho các ctx thực sự gặp
  const retMemo = new Map<number, number | null>();

  const getCtxId = (ctx: string | null): number => {
    const existing = ctxToId.get(ctx);
    if (existing !== undefined) return existing;
    const id = idToCtx.length;
    idToCtx.push(ctx);
    ctxToId.set(ctx, id);
    return id;
  };

  const getCtxName = (ctxId: number): string | null => idToCtx[ctxId] ?? null;

  const encode = (idx: number, ctxId: number): number => ctxId * n + idx;

  const resolveAt = (targetName: string, index: number): number | null => {
    const containing = containingScenes[index] ?? '';
    return resolveTargetName(targetName, containing, sceneIndexMap);
  };

  /**
   * Tính (và lưu cache) chi phí tối thiểu từ (startIdx, ctxId) tới một sự kiện quay về
   * (`RETURN`, hoặc `SCENE_END` có `sceneName === ctx`), dùng cạnh tóm tắt cho lời gọi lồng nhau.
   */
  const getReturnCost = (startIdx: number, startCtxId: number): number | null => {
    if (startIdx < 0 || startIdx >= n) return null;
    const startNode = encode(startIdx, startCtxId);
    if (retMemo.has(startNode)) {
      return retMemo.get(startNode) ?? null;
    }

    const visited = new Set<number>([startNode]);
    const discoveredNodes: number[] = [];
    const queue: number[] = [startNode];
    const revEdges = new Map<number, ReverseEdge[]>();
    const summaryByCallee = new Map<number, SummaryByCallee[]>();
    const summaryByNext = new Map<number, SummaryByNext[]>();
    const bestCost = new Map<number, number>();
    const heap = new MinHeap();

    const touchNode = (node: number): void => {
      if (retMemo.has(node)) {
        const cached = retMemo.get(node);
        if (cached !== undefined && cached !== null && !bestCost.has(node)) {
          bestCost.set(node, cached);
          heap.push(cached, node);
        }
        return;
      }
      if (!visited.has(node)) {
        visited.add(node);
        queue.push(node);
      }
    };

    const addNormalEdge = (
      fromNode: number,
      toIdx: number,
      toCtxId: number,
      weight: number,
    ): void => {
      if (toIdx < 0 || toIdx >= n) return;
      const toNode = encode(toIdx, toCtxId);
      touchNode(toNode);
      pushMapArray(revEdges, toNode, { from: fromNode, weight });
    };

    const addSummaryDep = (
      siteNode: number,
      calledIdx: number,
      calledCtxId: number,
      nextIdx: number,
      siteCtxId: number,
      baseCost: number,
    ): void => {
      if (nextIdx < 0 || nextIdx >= n) return;
      const calleeNode = encode(calledIdx, calledCtxId);
      const nextNode = encode(nextIdx, siteCtxId);
      touchNode(calleeNode);
      touchNode(nextNode);
      pushMapArray(summaryByCallee, calleeNode, { site: siteNode, next: nextNode, baseCost });
      pushMapArray(summaryByNext, nextNode, { site: siteNode, callee: calleeNode, baseCost });
    };

    // Khám phá đồ thị phụ thuộc đóng (modulo các nút đã nằm trong retMemo)
    let head = 0;
    while (head < queue.length) {
      const u = queue[head++];
      if (u === undefined) continue;
      discoveredNodes.push(u);

      const i = u % n;
      const uCtxId = (u - i) / n;
      const uCtx = getCtxName(uCtxId);
      const instr = program[i];
      if (!instr) continue;

      switch (instr.type) {
        case 'RETURN': {
          if (!bestCost.has(u)) {
            bestCost.set(u, 0);
            heap.push(0, u);
          }
          break;
        }
        case 'SCENE_END': {
          if (uCtx !== null && instr.sceneName === uCtx) {
            if (!bestCost.has(u)) {
              bestCost.set(u, 0);
              heap.push(0, u);
            }
          } else {
            addNormalEdge(u, i + 1, uCtxId, 0);
          }
          break;
        }
        case 'HALT': {
          break;
        }
        case 'CALL': {
          const calledIdx = resolveAt(instr.targetScene, i);
          if (calledIdx !== null) {
            addSummaryDep(u, calledIdx, getCtxId(instr.targetScene), i + 1, uCtxId, 0);
          }
          break;
        }
        case 'CHOICE': {
          for (const choice of instr.choices) {
            const target = resolveAt(choice.targetScene, i);
            if (target === null) continue;
            if (choice.action === 'call') {
              addSummaryDep(u, target, getCtxId(choice.targetScene), i + 1, uCtxId, 1);
            } else {
              addNormalEdge(u, target, uCtxId, 1);
            }
          }
          break;
        }
        default: {
          emitIntraCtxEdges(
            instr,
            i,
            uCtxId,
            containingScenes[i] ?? '',
            sceneIndexMap,
            (toIdx, toCtxId, weight) => addNormalEdge(u, toIdx, toCtxId, weight),
          );
          break;
        }
      }
    }

    // Dijkstra lan truyền ngược từ các điểm RETURN / SCENE_END khớp (kể cả qua lời gọi đệ quy)
    const relaxNode = (node: number, cand: number): void => {
      const prev = bestCost.get(node);
      if (prev === undefined || cand < prev) {
        bestCost.set(node, cand);
        heap.push(cand, node);
      }
    };

    const settled = new Set<number>();
    while (heap.size > 0) {
      const top = heap.pop();
      if (!top) break;
      const { cost, node } = top;
      if (settled.has(node)) continue;
      settled.add(node);

      const incoming = revEdges.get(node);
      if (incoming) {
        for (const edge of incoming) {
          relaxNode(edge.from, cost + edge.weight);
        }
      }

      const asCallee = summaryByCallee.get(node);
      if (asCallee) {
        for (const dep of asCallee) {
          const nextCost = bestCost.get(dep.next);
          if (nextCost !== undefined) {
            relaxNode(dep.site, dep.baseCost + cost + nextCost);
          }
        }
      }

      const asNext = summaryByNext.get(node);
      if (asNext) {
        for (const dep of asNext) {
          const calleeCost = bestCost.get(dep.callee);
          if (calleeCost !== undefined) {
            relaxNode(dep.site, dep.baseCost + calleeCost + cost);
          }
        }
      }
    }

    for (const u of discoveredNodes) {
      const val = bestCost.get(u);
      retMemo.set(u, val !== undefined ? val : null);
    }

    return retMemo.get(startNode) ?? null;
  };

  const canSceneReturn = (sceneIndexNum: number, sceneName: string): boolean =>
    getReturnCost(sceneIndexNum, getCtxId(sceneName)) !== null;

  const returningScenesMemo = new Map<number, readonly string[]>();
  let visitStamp: Uint32Array | undefined;
  let currentStamp = 0;

  /**
   * Liệt kê các scene chứa điểm quay về (`RETURN`, hoặc `SCENE_END` khớp `sceneName`) của lời gọi
   * tới `(sceneIndexNum, sceneName)`, theo thứ tự bytecode và không trùng lặp.
   */
  const getReturningScenes = (sceneIndexNum: number, sceneName: string): readonly string[] => {
    if (sceneIndexNum < 0 || sceneIndexNum >= n) return [];
    const ctxId = getCtxId(sceneName);
    const memoKey = encode(sceneIndexNum, ctxId);
    const cached = returningScenesMemo.get(memoKey);
    if (cached !== undefined) return cached;

    if (visitStamp === undefined) {
      visitStamp = new Uint32Array(n);
    }
    if (currentStamp === 0xffffffff) {
      visitStamp.fill(0);
      currentStamp = 0;
    }
    currentStamp += 1;
    const stamp = currentStamp;
    const stampBuf = visitStamp;

    const foundByName = new Map<string, number>();
    const queue: number[] = [sceneIndexNum];
    stampBuf[sceneIndexNum] = stamp;

    const enqueue = (toIdx: number): void => {
      if (toIdx < 0 || toIdx >= n) return;
      if (stampBuf[toIdx] !== stamp) {
        stampBuf[toIdx] = stamp;
        queue.push(toIdx);
      }
    };

    const recordContainingScene = (instrIdx: number): void => {
      const containing = containingScenes[instrIdx];
      if (containing === undefined || containing === '') return;
      if (!foundByName.has(containing)) {
        foundByName.set(containing, sceneIndexMap.get(containing) ?? instrIdx);
      }
    };

    let head = 0;
    while (head < queue.length) {
      const i = queue[head++];
      if (i === undefined) continue;
      const instr = program[i];
      if (!instr) continue;

      switch (instr.type) {
        case 'RETURN': {
          recordContainingScene(i);
          break;
        }
        case 'SCENE_END': {
          if (instr.sceneName === sceneName) {
            recordContainingScene(i);
          } else {
            enqueue(i + 1);
          }
          break;
        }
        case 'HALT': {
          break;
        }
        case 'CALL': {
          const calledIdx = resolveAt(instr.targetScene, i);
          if (calledIdx !== null && canSceneReturn(calledIdx, instr.targetScene)) {
            enqueue(i + 1);
          }
          break;
        }
        case 'CHOICE': {
          for (const choice of instr.choices) {
            const target = resolveAt(choice.targetScene, i);
            if (target === null) continue;
            if (choice.action === 'call') {
              if (canSceneReturn(target, choice.targetScene)) {
                enqueue(i + 1);
              }
            } else {
              enqueue(target);
            }
          }
          break;
        }
        default: {
          emitIntraCtxEdges(instr, i, ctxId, containingScenes[i] ?? '', sceneIndexMap, enqueue);
          break;
        }
      }
    }

    const result: readonly string[] = Array.from(foundByName.entries())
      .sort((a, b) => a[1] - b[1])
      .map(entry => entry[0]);

    returningScenesMemo.set(memoKey, result);
    return result;
  };

  return {
    getCtxId,
    getCtxName,
    getReturnCost,
    canSceneReturn,
    getReturningScenes,
  };
}

/**
 * Tạo bộ tìm đường trên bytecode từ bất kỳ `RoutePosition` tới `targetIndex`.
 * Chi phí bằng số điểm rẽ (`CHOICE`, `CONDITIONAL_GOTO`, `LOOP_START`) tối thiểu phải đi qua,
 * mô phỏng đúng ngữ nghĩa luồng điều khiển và call stack của `VisualNovelVM`.
 *
 * @param program Mảng chỉ lệnh bytecode đã biên dịch
 * @param targetIndex Chỉ số lệnh đích cần tìm đường tới
 */
export function createRouteGuide(program: Instruction[], targetIndex: number): RouteGuide {
  const n = program.length;
  const sceneIndex = indexProgramScenes(program);
  const { sceneIndexMap, containingScenes } = sceneIndex;
  const returnLookup = createReturnCostLookup(program, sceneIndex);
  const { getCtxId, getCtxName, getReturnCost: getRet } = returnLookup;

  const distMemo = new Map<number, number | null>();

  const encode = (idx: number, ctxId: number): number => ctxId * n + idx;

  const resolveAt = (targetName: string, index: number): number | null => {
    const containing = containingScenes[index] ?? '';
    return resolveTargetName(targetName, containing, sceneIndexMap);
  };

  /**
   * Tính (và lưu cache) chi phí tối thiểu từ (startIdx, ctxId) tới `targetIndex`
   * mà không pop frame hiện tại (`RETURN` và `SCENE_END` khớp là ngõ cụt).
   */
  const getDist = (startIdx: number, startCtxId: number): number | null => {
    if (startIdx === targetIndex) return 0;
    if (startIdx < 0 || startIdx >= n) return null;
    const startNode = encode(startIdx, startCtxId);
    if (distMemo.has(startNode)) {
      return distMemo.get(startNode) ?? null;
    }

    const visited = new Set<number>([startNode]);
    const discoveredNodes: number[] = [];
    const queue: number[] = [startNode];
    const revEdges = new Map<number, ReverseEdge[]>();
    const bestCost = new Map<number, number>();
    const heap = new MinHeap();

    const touchDistNode = (node: number, idx: number): void => {
      if (idx === targetIndex) {
        if (!bestCost.has(node)) {
          bestCost.set(node, 0);
          heap.push(0, node);
        }
        return;
      }
      if (distMemo.has(node)) {
        const cached = distMemo.get(node);
        if (cached !== undefined && cached !== null && !bestCost.has(node)) {
          bestCost.set(node, cached);
          heap.push(cached, node);
        }
        return;
      }
      if (!visited.has(node)) {
        visited.add(node);
        queue.push(node);
      }
    };

    const addDistEdge = (
      fromNode: number,
      toIdx: number,
      toCtxId: number,
      weight: number,
    ): void => {
      if (toIdx < 0 || toIdx >= n) return;
      const toNode = encode(toIdx, toCtxId);
      touchDistNode(toNode, toIdx);
      pushMapArray(revEdges, toNode, { from: fromNode, weight });
    };

    let head = 0;
    while (head < queue.length) {
      const u = queue[head++];
      if (u === undefined) continue;
      discoveredNodes.push(u);

      const i = u % n;
      const uCtxId = (u - i) / n;
      const uCtx = getCtxName(uCtxId);
      const instr = program[i];
      if (!instr) continue;

      switch (instr.type) {
        case 'RETURN':
        case 'HALT': {
          break;
        }
        case 'SCENE_END': {
          if (uCtx === null || instr.sceneName !== uCtx) {
            addDistEdge(u, i + 1, uCtxId, 0);
          }
          break;
        }
        case 'CALL': {
          const calledIdx = resolveAt(instr.targetScene, i);
          if (calledIdx !== null) {
            const calledCtxId = getCtxId(instr.targetScene);
            addDistEdge(u, calledIdx, calledCtxId, 0);
            if (i + 1 < n) {
              const retCost = getRet(calledIdx, calledCtxId);
              if (retCost !== null) {
                addDistEdge(u, i + 1, uCtxId, retCost);
              }
            }
          }
          break;
        }
        case 'CHOICE': {
          for (const choice of instr.choices) {
            const target = resolveAt(choice.targetScene, i);
            if (target === null) continue;
            if (choice.action === 'call') {
              const calledCtxId = getCtxId(choice.targetScene);
              addDistEdge(u, target, calledCtxId, 1);
              if (i + 1 < n) {
                const retCost = getRet(target, calledCtxId);
                if (retCost !== null) {
                  addDistEdge(u, i + 1, uCtxId, 1 + retCost);
                }
              }
            } else {
              addDistEdge(u, target, uCtxId, 1);
            }
          }
          break;
        }
        default: {
          emitIntraCtxEdges(
            instr,
            i,
            uCtxId,
            containingScenes[i] ?? '',
            sceneIndexMap,
            (toIdx, toCtxId, weight) => addDistEdge(u, toIdx, toCtxId, weight),
          );
          break;
        }
      }
    }

    const settled = new Set<number>();
    while (heap.size > 0) {
      const top = heap.pop();
      if (!top) break;
      const { cost, node } = top;
      if (settled.has(node)) continue;
      settled.add(node);

      const incoming = revEdges.get(node);
      if (!incoming) continue;
      for (const edge of incoming) {
        const cand = cost + edge.weight;
        const prev = bestCost.get(edge.from);
        if (prev === undefined || cand < prev) {
          bestCost.set(edge.from, cand);
          heap.push(cand, edge.from);
        }
      }
    }

    for (const u of discoveredNodes) {
      const val = bestCost.get(u);
      distMemo.set(u, val !== undefined ? val : null);
    }

    return distMemo.get(startNode) ?? null;
  };

  const distance = (position: RoutePosition): number | null => {
    let currIdx = position.instructionIndex;
    if (currIdx === targetIndex) return 0;
    if (targetIndex < 0 || targetIndex >= n) return null;

    let best: number | null = null;
    let accReturnCost = 0;

    for (let depth = position.callStack.length; depth >= 0; depth--) {
      if (currIdx === targetIndex) {
        if (best === null || accReturnCost < best) {
          best = accReturnCost;
        }
        break;
      }
      if (currIdx < 0 || currIdx >= n) {
        break;
      }

      const topFrame = depth > 0 ? position.callStack[depth - 1] : undefined;
      const ctxId =
        topFrame !== undefined && topFrame.targetScene !== undefined
          ? getCtxId(topFrame.targetScene)
          : NONE_CTX_ID;

      const d = getDist(currIdx, ctxId);
      if (d !== null) {
        const cand = accReturnCost + d;
        if (best === null || cand < best) {
          best = cand;
        }
      }

      if (depth === 0 || topFrame === undefined) {
        break;
      }
      if (best !== null && accReturnCost >= best) {
        break;
      }

      const r = getRet(currIdx, ctxId);
      if (r === null) {
        break;
      }
      accReturnCost += r;
      if (best !== null && accReturnCost >= best) {
        break;
      }
      currIdx = topFrame.returnIndex;
    }

    return best;
  };

  return {
    targetIndex,
    distance,
  };
}
