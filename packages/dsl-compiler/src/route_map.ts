// ==========================================
// ĐỒ THỊ DẠNG SCENE (ROUTE MAP)
// ==========================================

import type {
  ExpressionAST,
  Instruction,
  RouteMap,
  RouteMapEdge,
  RouteMapEdgeKind,
  RouteMapNode,
  SourceLocation,
} from '@vn-engine/shared-types';
import { createReturnCostLookup, indexProgramScenes, resolveTargetName } from './route_guide';

const IF_LABEL_PATTERN = /^(.+\.__if_\d+)_(true|else|end)$/;

const BINARY_PRECEDENCE: Record<string, number> = {
  '||': 1,
  '&&': 2,
  '==': 6,
  '!=': 6,
  '<': 7,
  '<=': 7,
  '>': 7,
  '>=': 7,
  '+': 9,
  '-': 9,
  '*': 10,
  '/': 10,
  '%': 10,
};

type ControlBlock =
  | { kind: 'if'; key: string; branch: 'true' | 'else'; condition: ExpressionAST }
  | { kind: 'while'; endLabel: string };

interface NearestIfContext {
  branch: 'true' | 'else';
  condition: ExpressionAST;
}

interface InstructionBranchContext {
  inBranchOrLoop: boolean;
  nearestIf?: NearestIfContext;
}

interface SceneEntry {
  name: string;
  index: number;
  loc?: SourceLocation;
}

interface CallPairCandidate {
  caller: string;
  callee: string;
  calleeSceneIndex: number;
  sourceIndex: number;
  loc?: SourceLocation;
}

function getBinaryPrecedence(operator: string): number {
  return BINARY_PRECEDENCE[operator] ?? 0;
}

/**
 * In biểu thức `ExpressionAST` thành chuỗi điều kiện có khoảng trắng quanh toán tử hai ngôi
 * và chỉ thêm ngoặc khi độ ưu tiên đòi hỏi.
 */
function formatExpression(expr: ExpressionAST): string {
  switch (expr.type) {
    case 'Literal': {
      if (typeof expr.value === 'string') {
        return JSON.stringify(expr.value);
      }
      return String(expr.value);
    }
    case 'Identifier': {
      return expr.name;
    }
    case 'UnaryExpression': {
      const arg = expr.argument;
      const argText = formatExpression(arg);
      const needsParens =
        arg.type === 'BinaryExpression' ||
        (arg.type === 'UnaryExpression' &&
          (expr.operator === '-' || expr.operator === '+') &&
          arg.operator === expr.operator);
      const formattedArg = needsParens ? `(${argText})` : argText;
      return expr.prefix ? `${expr.operator}${formattedArg}` : `${formattedArg}${expr.operator}`;
    }
    case 'BinaryExpression': {
      const prec = getBinaryPrecedence(expr.operator);
      const leftText = formatExpression(expr.left);
      const rightText = formatExpression(expr.right);
      const leftParens =
        expr.left.type === 'BinaryExpression' && getBinaryPrecedence(expr.left.operator) < prec;
      const rightParens =
        expr.right.type === 'BinaryExpression' && getBinaryPrecedence(expr.right.operator) <= prec;
      const left = leftParens ? `(${leftText})` : leftText;
      const right = rightParens ? `(${rightText})` : rightText;
      return `${left} ${expr.operator} ${right}`;
    }
    case 'CallExpression': {
      const args = expr.arguments.map(formatExpression).join(', ');
      return `${expr.callee.name}(${args})`;
    }
  }
}

/**
 * Quét tuyến tính phần bytecode của một scene để xác định ngữ cảnh `if`/`else`/`while`
 * bằng tên label do `codegen.ts` sinh ra (ghép theo tên để lồng nhau đúng).
 */
function analyzeSceneControlBlocks(
  program: ReadonlyArray<Instruction>,
  startIdx: number,
  endIdx: number,
): Map<number, InstructionBranchContext> {
  const ifConditions = new Map<string, ExpressionAST>();
  const activeBlocks: ControlBlock[] = [];
  const contextByIndex = new Map<number, InstructionBranchContext>();

  for (let i = startIdx; i < endIdx; i++) {
    const instr = program[i];
    if (!instr) continue;

    if (instr.type === 'LABEL') {
      const ifMatch = IF_LABEL_PATTERN.exec(instr.name);
      if (ifMatch) {
        const key = ifMatch[1];
        const phase = ifMatch[2];
        if (key !== undefined && phase !== undefined) {
          if (phase === 'true') {
            const condition = ifConditions.get(key);
            if (condition) {
              activeBlocks.push({ kind: 'if', key, branch: 'true', condition });
            }
          } else if (phase === 'else') {
            for (let b = activeBlocks.length - 1; b >= 0; b--) {
              const block = activeBlocks[b];
              if (block && block.kind === 'if' && block.key === key) {
                block.branch = 'else';
                break;
              }
            }
          } else if (phase === 'end') {
            for (let b = activeBlocks.length - 1; b >= 0; b--) {
              const block = activeBlocks[b];
              if (block && block.kind === 'if' && block.key === key) {
                activeBlocks.splice(b, 1);
                break;
              }
            }
          }
        }
      } else {
        for (let b = activeBlocks.length - 1; b >= 0; b--) {
          const block = activeBlocks[b];
          if (block && block.kind === 'while' && block.endLabel === instr.name) {
            activeBlocks.splice(b, 1);
            break;
          }
        }
      }
      continue;
    }

    if (
      activeBlocks.length > 0 &&
      (instr.type === 'GOTO' ||
        instr.type === 'CALL' ||
        instr.type === 'CHOICE' ||
        instr.type === 'SCENE_END')
    ) {
      let nearestIf: NearestIfContext | undefined;
      for (let b = activeBlocks.length - 1; b >= 0; b--) {
        const block = activeBlocks[b];
        if (block && block.kind === 'if') {
          nearestIf = { branch: block.branch, condition: block.condition };
          break;
        }
      }
      contextByIndex.set(
        i,
        nearestIf ? { inBranchOrLoop: true, nearestIf } : { inBranchOrLoop: true },
      );
    }

    if (instr.type === 'CONDITIONAL_GOTO') {
      const ifMatch = IF_LABEL_PATTERN.exec(instr.targetScene);
      if (ifMatch && ifMatch[1] !== undefined && ifMatch[2] === 'true') {
        ifConditions.set(ifMatch[1], instr.condition);
      }
    } else if (instr.type === 'LOOP_START') {
      activeBlocks.push({ kind: 'while', endLabel: instr.loopEndTargetScene });
    }
  }

  return contextByIndex;
}

/**
 * Duyệt luồng điều khiển trong phạm vi một scene [startIdx, endIdx) từ lệnh `SCENE`:
 * - Nhảy tới `LABEL` trong cùng scene đi theo mọi nhánh.
 * - `GOTO` tới `SCENE`, `RETURN`, `HALT`, `SCENE_END` của scene hiện tại dừng nhánh.
 * - `CALL` và `CHOICE` có lựa chọn `call` coi như quay về (đi tiếp `i + 1`).
 */
function collectReachableSceneFlow(
  program: ReadonlyArray<Instruction>,
  sceneName: string,
  startIdx: number,
  endIdx: number,
  sceneIndexMap: ReadonlyMap<string, number>,
): { hasEnd: boolean; reachableSources: number[] } {
  const sceneLen = endIdx - startIdx;
  const visited = new Uint8Array(sceneLen);
  const queue: number[] = [startIdx];
  visited[0] = 1;

  let hasEnd = false;
  const reachableSources: number[] = [];

  const enqueue = (idx: number): void => {
    if (idx < startIdx || idx >= endIdx) return;
    const offset = idx - startIdx;
    if (visited[offset] === 0) {
      visited[offset] = 1;
      queue.push(idx);
    }
  };

  let head = 0;
  while (head < queue.length) {
    const i = queue[head++];
    if (i === undefined) continue;
    const instr = program[i];
    if (!instr) continue;

    switch (instr.type) {
      case 'GOTO': {
        const target = resolveTargetName(instr.targetScene, sceneName, sceneIndexMap);
        if (target !== null) {
          const targetInstr = program[target];
          if (target >= startIdx && target < endIdx && targetInstr?.type === 'LABEL') {
            enqueue(target);
          } else if (targetInstr?.type === 'SCENE') {
            reachableSources.push(i);
          }
        }
        break;
      }
      case 'CONDITIONAL_GOTO': {
        const target = resolveTargetName(instr.targetScene, sceneName, sceneIndexMap);
        if (
          target !== null &&
          target >= startIdx &&
          target < endIdx &&
          program[target]?.type === 'LABEL'
        ) {
          enqueue(target);
        }
        enqueue(i + 1);
        break;
      }
      case 'LOOP_START': {
        enqueue(i + 1);
        const exitTarget = resolveTargetName(instr.loopEndTargetScene, sceneName, sceneIndexMap);
        if (
          exitTarget !== null &&
          exitTarget >= startIdx &&
          exitTarget < endIdx &&
          program[exitTarget]?.type === 'LABEL'
        ) {
          enqueue(exitTarget);
        }
        break;
      }
      case 'LOOP_END': {
        const startTarget = resolveTargetName(instr.loopStartTargetScene, sceneName, sceneIndexMap);
        if (
          startTarget !== null &&
          startTarget >= startIdx &&
          startTarget < endIdx &&
          program[startTarget]?.type === 'LABEL'
        ) {
          enqueue(startTarget);
        }
        break;
      }
      case 'RETURN': {
        break;
      }
      case 'HALT': {
        hasEnd = true;
        break;
      }
      case 'SCENE_END': {
        if (instr.sceneName === sceneName) {
          if (program[i + 1]?.type === 'SCENE') {
            reachableSources.push(i);
          }
        } else {
          enqueue(i + 1);
        }
        break;
      }
      case 'CALL': {
        const target = resolveTargetName(instr.targetScene, sceneName, sceneIndexMap);
        if (target !== null && program[target]?.type === 'SCENE') {
          reachableSources.push(i);
        }
        enqueue(i + 1);
        break;
      }
      case 'CHOICE': {
        reachableSources.push(i);
        if (instr.choices.some(c => c.action === 'call')) {
          enqueue(i + 1);
        }
        break;
      }
      default: {
        enqueue(i + 1);
        break;
      }
    }
  }

  reachableSources.sort((a, b) => a - b);
  return { hasEnd, reachableSources };
}

interface EdgeTarget {
  to: string;
  isNext: boolean;
  isCall: boolean;
}

/**
 * BFS từ `entryScene` để đánh dấu các scene tới được (bỏ qua cạnh `return`).
 * Mỗi scene có hai trạng thái: `'normal'` (entry hoặc tới qua `goto`, `if`, `next`, `choice`
 * có `action: 'goto'`) và `'call-only'` (tới qua `call` hoặc `choice` có `action: 'call'`).
 * Cạnh `next` chỉ được đi từ scene ở trạng thái `'normal'`; nếu scene đang ở `'call-only'` mà
 * sau đó tới được qua đường thường thì được xét lại ở trạng thái `'normal'`.
 */
function computeReachableScenes(
  entryScene: string,
  edges: ReadonlyArray<RouteMapEdge>,
): Set<string> {
  const adjacency = new Map<string, EdgeTarget[]>();
  for (const edge of edges) {
    // RETURN chỉ quay về nơi đã gọi thật, nên cạnh `return` không làm scene gọi tới được.
    if (edge.kind === 'return') continue;
    const target: EdgeTarget = {
      to: edge.to,
      isNext: edge.kind === 'next',
      isCall: edge.kind === 'call' || (edge.kind === 'choice' && edge.action === 'call'),
    };
    const list = adjacency.get(edge.from);
    if (list) {
      list.push(target);
    } else {
      adjacency.set(edge.from, [target]);
    }
  }

  const visitState = new Map<string, 'call-only' | 'normal'>([[entryScene, 'normal']]);
  const queue: Array<{ scene: string; normal: boolean }> = [{ scene: entryScene, normal: true }];
  let head = 0;

  while (head < queue.length) {
    const current = queue[head++];
    if (!current) continue;
    const neighbors = adjacency.get(current.scene);
    if (!neighbors) continue;

    for (const edge of neighbors) {
      if (edge.isNext && !current.normal) continue;

      const prevState = visitState.get(edge.to);
      if (edge.isCall) {
        if (prevState === undefined) {
          visitState.set(edge.to, 'call-only');
          queue.push({ scene: edge.to, normal: false });
        }
      } else if (prevState !== 'normal') {
        visitState.set(edge.to, 'normal');
        queue.push({ scene: edge.to, normal: true });
      }
    }
  }

  return new Set(visitState.keys());
}

/**
 * Dựng đồ thị dạng scene (`RouteMap`) từ mảng lệnh bytecode đã biên dịch:
 * - Cạnh `choice` mang `action` (`'call'` hoặc mặc định `'goto'`); các loại cạnh khác không có `action`.
 * - `reachable` tính bằng BFS từ entry (bỏ qua `return`), chỉ đi qua cạnh `next` từ các scene
 *   tới được qua đường không phải lời gọi (entry, `goto`, `if`, `next`, hoặc `choice` dạng `goto`).
 */
export function buildRouteMap(program: Instruction[], options?: { entryScene?: string }): RouteMap {
  const sceneEntries: SceneEntry[] = [];
  const sceneNameSet = new Set<string>();

  for (let i = 0; i < program.length; i++) {
    const instr = program[i];
    if (instr?.type === 'SCENE') {
      sceneEntries.push({ name: instr.name, index: i, loc: instr.loc });
      sceneNameSet.add(instr.name);
    }
  }

  const firstScene = sceneEntries[0];
  if (!firstScene) {
    return { entryScene: null, nodes: [], edges: [] };
  }

  const resolvedEntry =
    options?.entryScene !== undefined && sceneNameSet.has(options.entryScene)
      ? options.entryScene
      : firstScene.name;

  const sceneIndex = indexProgramScenes(program);
  const { sceneIndexMap } = sceneIndex;

  const edges: RouteMapEdge[] = [];
  const edgeIdCounts = new Map<string, number>();
  const callPairs: CallPairCandidate[] = [];
  const seenCallPairs = new Set<string>();
  const hasEndByScene = new Map<string, boolean>();

  const nextEdgeId = (from: string, kind: RouteMapEdgeKind, to: string): string => {
    const baseKey = `${from}|${kind}|${to}`;
    const count = edgeIdCounts.get(baseKey) ?? 0;
    edgeIdCounts.set(baseKey, count + 1);
    return `${baseKey}|${count}`;
  };

  const recordCallPair = (
    caller: string,
    callee: string,
    calleeSceneIndex: number,
    sourceIndex: number,
    loc: SourceLocation | undefined,
  ): void => {
    const pairKey = `${caller}\0${callee}`;
    if (seenCallPairs.has(pairKey)) return;
    seenCallPairs.add(pairKey);
    callPairs.push({ caller, callee, calleeSceneIndex, sourceIndex, loc });
  };

  for (let s = 0; s < sceneEntries.length; s++) {
    const entry = sceneEntries[s];
    if (!entry) continue;
    const nextEntry = sceneEntries[s + 1];
    const startIdx = entry.index;
    const endIdx = nextEntry ? nextEntry.index : program.length;

    const { hasEnd, reachableSources } = collectReachableSceneFlow(
      program,
      entry.name,
      startIdx,
      endIdx,
      sceneIndexMap,
    );
    hasEndByScene.set(entry.name, hasEnd);

    if (reachableSources.length === 0) continue;

    const contextByIndex = analyzeSceneControlBlocks(program, startIdx, endIdx);

    for (const srcIdx of reachableSources) {
      const instr = program[srcIdx];
      if (!instr) continue;

      const ctx = contextByIndex.get(srcIdx);
      const inBranchOrLoop = ctx?.inBranchOrLoop ?? false;
      const nearestIf = ctx?.nearestIf;

      switch (instr.type) {
        case 'GOTO': {
          const targetIdx = resolveTargetName(instr.targetScene, entry.name, sceneIndexMap);
          const targetInstr = targetIdx !== null ? program[targetIdx] : undefined;
          if (targetInstr?.type === 'SCENE') {
            const kind: RouteMapEdgeKind = nearestIf ? 'if' : 'goto';
            const edge: RouteMapEdge = {
              id: nextEdgeId(entry.name, kind, targetInstr.name),
              from: entry.name,
              to: targetInstr.name,
              kind,
              branchCost: inBranchOrLoop ? 1 : 0,
              sourceIndex: srcIdx,
              pinnable: true,
            };
            if (nearestIf) {
              edge.label =
                nearestIf.branch === 'true'
                  ? `if ${formatExpression(nearestIf.condition)}`
                  : 'else';
            }
            if (instr.loc) edge.loc = instr.loc;
            edges.push(edge);
          }
          break;
        }
        case 'CALL': {
          const targetIdx = resolveTargetName(instr.targetScene, entry.name, sceneIndexMap);
          const targetInstr = targetIdx !== null ? program[targetIdx] : undefined;
          if (targetIdx !== null && targetInstr?.type === 'SCENE') {
            const edge: RouteMapEdge = {
              id: nextEdgeId(entry.name, 'call', targetInstr.name),
              from: entry.name,
              to: targetInstr.name,
              kind: 'call',
              branchCost: inBranchOrLoop ? 1 : 0,
              sourceIndex: srcIdx,
              pinnable: true,
            };
            if (instr.loc) edge.loc = instr.loc;
            edges.push(edge);
            recordCallPair(entry.name, targetInstr.name, targetIdx, srcIdx, instr.loc);
          }
          break;
        }
        case 'CHOICE': {
          for (let optIdx = 0; optIdx < instr.choices.length; optIdx++) {
            const choice = instr.choices[optIdx];
            if (!choice) continue;
            const targetIdx = resolveTargetName(choice.targetScene, entry.name, sceneIndexMap);
            const targetInstr = targetIdx !== null ? program[targetIdx] : undefined;
            if (targetIdx !== null && targetInstr?.type === 'SCENE') {
              const action: 'goto' | 'call' = choice.action === 'call' ? 'call' : 'goto';
              const edge: RouteMapEdge = {
                id: nextEdgeId(entry.name, 'choice', targetInstr.name),
                from: entry.name,
                to: targetInstr.name,
                kind: 'choice',
                label: choice.text,
                branchCost: 1,
                sourceIndex: srcIdx,
                optionIndex: optIdx,
                action,
                pinnable: true,
              };
              if (instr.loc) edge.loc = instr.loc;
              edges.push(edge);
              if (action === 'call') {
                recordCallPair(entry.name, targetInstr.name, targetIdx, srcIdx, instr.loc);
              }
            }
          }
          break;
        }
        case 'SCENE_END': {
          const nextInstr = program[srcIdx + 1];
          if (nextInstr?.type === 'SCENE') {
            const edge: RouteMapEdge = {
              id: nextEdgeId(entry.name, 'next', nextInstr.name),
              from: entry.name,
              to: nextInstr.name,
              kind: 'next',
              branchCost: inBranchOrLoop ? 1 : 0,
              sourceIndex: srcIdx,
              pinnable: true,
            };
            if (instr.loc) edge.loc = instr.loc;
            edges.push(edge);
          }
          break;
        }
        default:
          break;
      }
    }
  }

  if (callPairs.length > 0) {
    const returnLookup = createReturnCostLookup(program, sceneIndex);
    for (const pair of callPairs) {
      if (returnLookup.canSceneReturn(pair.calleeSceneIndex, pair.callee)) {
        const edge: RouteMapEdge = {
          id: nextEdgeId(pair.callee, 'return', pair.caller),
          from: pair.callee,
          to: pair.caller,
          kind: 'return',
          branchCost: 0,
          sourceIndex: pair.sourceIndex,
          pinnable: false,
        };
        if (pair.loc) edge.loc = pair.loc;
        edges.push(edge);
      }
    }
  }

  const reachableScenes = computeReachableScenes(resolvedEntry, edges);
  const nodes: RouteMapNode[] = sceneEntries.map(entry => {
    const dotIdx = entry.name.lastIndexOf('.');
    return {
      name: entry.name,
      displayName: dotIdx >= 0 ? entry.name.slice(dotIdx) : entry.name,
      fileId: entry.loc?.fileId ?? '',
      line: entry.loc?.line ?? 0,
      sceneIndex: entry.index,
      isEntry: entry.name === resolvedEntry,
      hasEnd: hasEndByScene.get(entry.name) ?? false,
      reachable: reachableScenes.has(entry.name),
    };
  });

  return {
    entryScene: resolvedEntry,
    nodes,
    edges,
  };
}

/**
 * Tìm chỉ số lệnh theo đúng quy tắc `findLineTargetIndex` của `VisualNovelVM`:
 * lệnh có `loc.line >= line` gần nhất (lọc theo `fileId` nếu có, fallback khi không có `loc`).
 */
function findLineTargetIndex(
  program: ReadonlyArray<Instruction>,
  line: number,
  fileId?: string,
): number {
  let targetIndex = -1;
  let minDiff = Infinity;

  for (let i = 0; i < program.length; i++) {
    const instr = program[i];
    if (!instr || !instr.loc) continue;
    if (fileId && instr.loc.fileId && instr.loc.fileId !== fileId) continue;

    if (instr.loc.line >= line) {
      const diff = instr.loc.line - line;
      if (diff < minDiff) {
        minDiff = diff;
        targetIndex = i;
        if (diff === 0) break;
      }
    }
  }

  if (targetIndex === -1 && program.length > 0 && !program.some(i => i.loc)) {
    targetIndex = Math.min(Math.max(line, 0), program.length - 1);
  }

  return targetIndex;
}

/**
 * Trả tên `SCENE` gần nhất đứng trước hoặc tại lệnh mà `VisualNovelVM.jumpToLine`
 * sẽ chọn cho `(line, fileId)`; không tìm thấy lệnh phù hợp thì trả `null`.
 */
export function findSceneAtLine(
  program: Instruction[],
  line: number,
  fileId?: string,
): string | null {
  const targetIndex = findLineTargetIndex(program, line, fileId);
  if (targetIndex === -1) return null;

  for (let i = targetIndex; i >= 0; i--) {
    const instr = program[i];
    if (instr?.type === 'SCENE') {
      return instr.name;
    }
  }

  return null;
}
