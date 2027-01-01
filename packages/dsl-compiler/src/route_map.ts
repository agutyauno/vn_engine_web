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
import { analyzeSceneFlow } from './scene_flow';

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

interface CallPairCandidate {
  caller: string;
  callee: string;
  calleeSceneIndex: number;
  sourceIndex: number;
  loc?: SourceLocation;
}

interface ReturnEdgeGroup {
  from: string;
  to: string;
  callees: string[];
  sourceIndex: number;
  loc?: SourceLocation;
}

function getDisplayName(sceneName: string): string {
  const dotIdx = sceneName.lastIndexOf('.');
  return dotIdx >= 0 ? sceneName.slice(dotIdx) : sceneName;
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
 * - Không vẽ cạnh `next` từ scene chỉ được gọi.
 * - Cạnh `return` xuất phát từ mỗi scene thật sự quay về tới scene gọi (mang `callees` và `label` khi khác nguồn).
 * - `reachable` tính bằng BFS từ entry (bỏ qua `return`), chỉ đi qua cạnh `next` từ các scene
 *   tới được qua đường không phải lời gọi (entry, `goto`, `if`, `next`, hoặc `choice` dạng `goto`).
 */
export function buildRouteMap(program: Instruction[], options?: { entryScene?: string }): RouteMap {
  let firstSceneName: string | undefined;
  const sceneNameSet = new Set<string>();

  for (const instr of program) {
    if (instr.type === 'SCENE') {
      if (firstSceneName === undefined) firstSceneName = instr.name;
      sceneNameSet.add(instr.name);
    }
  }

  if (firstSceneName === undefined) {
    return { entryScene: null, nodes: [], edges: [] };
  }

  const resolvedEntry =
    options?.entryScene !== undefined && sceneNameSet.has(options.entryScene)
      ? options.entryScene
      : firstSceneName;

  const sceneIndex = indexProgramScenes(program);
  const { sceneIndexMap } = sceneIndex;
  const sceneFlows = analyzeSceneFlow(program, { entryScene: resolvedEntry });

  const edges: RouteMapEdge[] = [];
  const edgeIdCounts = new Map<string, number>();
  const callPairs: CallPairCandidate[] = [];
  const seenCallPairs = new Set<string>();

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

  for (let s = 0; s < sceneFlows.length; s++) {
    const flow = sceneFlows[s];
    if (!flow) continue;
    const nextFlow = sceneFlows[s + 1];
    const startIdx = flow.index;
    const endIdx = nextFlow ? nextFlow.index : program.length;

    if (flow.reachableSources.length === 0) continue;

    const contextByIndex = analyzeSceneControlBlocks(program, startIdx, endIdx);

    for (const srcIdx of flow.reachableSources) {
      const instr = program[srcIdx];
      if (!instr) continue;

      const ctx = contextByIndex.get(srcIdx);
      const inBranchOrLoop = ctx?.inBranchOrLoop ?? false;
      const nearestIf = ctx?.nearestIf;

      switch (instr.type) {
        case 'GOTO': {
          const targetIdx = resolveTargetName(instr.targetScene, flow.name, sceneIndexMap);
          const targetInstr = targetIdx !== null ? program[targetIdx] : undefined;
          if (targetInstr?.type === 'SCENE') {
            const kind: RouteMapEdgeKind = nearestIf ? 'if' : 'goto';
            const edge: RouteMapEdge = {
              id: nextEdgeId(flow.name, kind, targetInstr.name),
              from: flow.name,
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
          const targetIdx = resolveTargetName(instr.targetScene, flow.name, sceneIndexMap);
          const targetInstr = targetIdx !== null ? program[targetIdx] : undefined;
          if (targetIdx !== null && targetInstr?.type === 'SCENE') {
            const edge: RouteMapEdge = {
              id: nextEdgeId(flow.name, 'call', targetInstr.name),
              from: flow.name,
              to: targetInstr.name,
              kind: 'call',
              branchCost: inBranchOrLoop ? 1 : 0,
              sourceIndex: srcIdx,
              pinnable: true,
            };
            if (instr.loc) edge.loc = instr.loc;
            edges.push(edge);
            recordCallPair(flow.name, targetInstr.name, targetIdx, srcIdx, instr.loc);
          }
          break;
        }
        case 'CHOICE': {
          for (let optIdx = 0; optIdx < instr.choices.length; optIdx++) {
            const choice = instr.choices[optIdx];
            if (!choice) continue;
            const targetIdx = resolveTargetName(choice.targetScene, flow.name, sceneIndexMap);
            const targetInstr = targetIdx !== null ? program[targetIdx] : undefined;
            if (targetIdx !== null && targetInstr?.type === 'SCENE') {
              const action: 'goto' | 'call' = choice.action === 'call' ? 'call' : 'goto';
              const edge: RouteMapEdge = {
                id: nextEdgeId(flow.name, 'choice', targetInstr.name),
                from: flow.name,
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
                recordCallPair(flow.name, targetInstr.name, targetIdx, srcIdx, instr.loc);
              }
            }
          }
          break;
        }
        case 'SCENE_END': {
          if (flow.nextInFile !== null && !flow.callOnly) {
            const edge: RouteMapEdge = {
              id: nextEdgeId(flow.name, 'next', flow.nextInFile),
              from: flow.name,
              to: flow.nextInFile,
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
    const returnGroups: ReturnEdgeGroup[] = [];
    const groupByKey = new Map<string, ReturnEdgeGroup>();

    for (const pair of callPairs) {
      const returningScenes = returnLookup.getReturningScenes(pair.calleeSceneIndex, pair.callee);
      for (const retScene of returningScenes) {
        const key = `${retScene}\0${pair.caller}`;
        const existing = groupByKey.get(key);
        if (existing) {
          existing.callees.push(pair.callee);
        } else {
          const group: ReturnEdgeGroup = {
            from: retScene,
            to: pair.caller,
            callees: [pair.callee],
            sourceIndex: pair.sourceIndex,
          };
          if (pair.loc) group.loc = pair.loc;
          groupByKey.set(key, group);
          returnGroups.push(group);
        }
      }
    }

    for (const group of returnGroups) {
      const edge: RouteMapEdge = {
        id: nextEdgeId(group.from, 'return', group.to),
        from: group.from,
        to: group.to,
        kind: 'return',
        branchCost: 0,
        sourceIndex: group.sourceIndex,
        pinnable: false,
      };
      if (group.callees.length !== 1 || group.callees[0] !== group.from) {
        edge.callees = group.callees;
        edge.label = `return (${group.callees.map(getDisplayName).join(', ')})`;
      }
      if (group.loc) edge.loc = group.loc;
      edges.push(edge);
    }
  }

  const reachableScenes = computeReachableScenes(resolvedEntry, edges);
  const nodes: RouteMapNode[] = sceneFlows.map(flow => ({
    name: flow.name,
    displayName: getDisplayName(flow.name),
    fileId: flow.loc?.fileId ?? '',
    line: flow.loc?.line ?? 0,
    sceneIndex: flow.index,
    isEntry: flow.name === resolvedEntry,
    hasEnd: flow.hasEnd,
    reachable: reachableScenes.has(flow.name),
  }));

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
