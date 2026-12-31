// ==========================================
// PHÂN TÍCH LUỒNG SCENE (SCENE FLOW ANALYSIS)
// ==========================================

import type { Instruction, SourceLocation } from '@vn-engine/shared-types';
import { VNS_ERROR_CODES } from './error_formatter';
import { indexProgramScenes, resolveTargetName } from './route_guide';
import type { CompileDiagnostic } from './semantic';

export interface SceneFlowInfo {
  name: string;
  index: number;
  loc?: SourceLocation;
  hasEnd: boolean;
  runsOut: boolean;
  reachableSources: number[];
  nextInFile: string | null;
  callOnly: boolean;
}

interface SceneEntry {
  name: string;
  index: number;
  loc?: SourceLocation;
}

interface ExternalLeads {
  hasChoice: boolean;
  hasGoto: boolean;
  hasCall: boolean;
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
): { hasEnd: boolean; runsOut: boolean; reachableSources: number[] } {
  const sceneLen = endIdx - startIdx;
  const visited = new Uint8Array(sceneLen);
  const queue: number[] = [startIdx];
  visited[0] = 1;

  let hasEnd = false;
  let runsOut = false;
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
          runsOut = true;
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
  return { hasEnd, runsOut, reachableSources };
}

function findNextInFile(
  program: ReadonlyArray<Instruction>,
  sceneName: string,
  startIdx: number,
  endIdx: number,
): string | null {
  for (let i = endIdx - 1; i >= startIdx; i--) {
    const instr = program[i];
    if (instr?.type === 'SCENE_END' && instr.sceneName === sceneName) {
      const nextInstr = program[i + 1];
      return nextInstr?.type === 'SCENE' ? nextInstr.name : null;
    }
  }
  return null;
}

function getOrCreateLeads(map: Map<string, ExternalLeads>, sceneName: string): ExternalLeads {
  const existing = map.get(sceneName);
  if (existing) return existing;
  const created: ExternalLeads = { hasChoice: false, hasGoto: false, hasCall: false };
  map.set(sceneName, created);
  return created;
}

function pickExternalLeadLabel(
  leads: ExternalLeads | undefined,
): 'a choice' | 'goto' | 'call' | null {
  if (!leads) return null;
  if (leads.hasChoice) return 'a choice';
  if (leads.hasGoto) return 'goto';
  if (leads.hasCall) return 'call';
  return null;
}

function computeSceneFlow(
  program: ReadonlyArray<Instruction>,
  options?: { entryScene?: string },
): {
  scenes: SceneFlowInfo[];
  externalLeadsByScene: Map<string, ExternalLeads>;
  sceneFileCount: number;
} {
  const sceneEntries: SceneEntry[] = [];
  const sceneNameSet = new Set<string>();
  const sceneFileIds = new Set<string>();

  for (let i = 0; i < program.length; i++) {
    const instr = program[i];
    if (instr?.type === 'SCENE') {
      sceneEntries.push({ name: instr.name, index: i, loc: instr.loc });
      sceneNameSet.add(instr.name);
      if (instr.loc?.fileId !== undefined) {
        sceneFileIds.add(instr.loc.fileId);
      }
    }
  }

  const firstScene = sceneEntries[0];
  if (!firstScene) {
    return {
      scenes: [],
      externalLeadsByScene: new Map(),
      sceneFileCount: 0,
    };
  }

  const resolvedEntry =
    options?.entryScene !== undefined && sceneNameSet.has(options.entryScene)
      ? options.entryScene
      : firstScene.name;

  const { sceneIndexMap } = indexProgramScenes(program);
  const hasCallLead = new Set<string>();
  const hasGotoLead = new Set<string>();
  const externalLeadsByScene = new Map<string, ExternalLeads>();
  const preliminary: Array<Omit<SceneFlowInfo, 'callOnly'>> = [];

  for (let s = 0; s < sceneEntries.length; s++) {
    const entry = sceneEntries[s];
    if (!entry) continue;
    const nextEntry = sceneEntries[s + 1];
    const startIdx = entry.index;
    const endIdx = nextEntry ? nextEntry.index : program.length;

    const { hasEnd, runsOut, reachableSources } = collectReachableSceneFlow(
      program,
      entry.name,
      startIdx,
      endIdx,
      sceneIndexMap,
    );
    const nextInFile = findNextInFile(program, entry.name, startIdx, endIdx);

    for (const srcIdx of reachableSources) {
      const instr = program[srcIdx];
      if (!instr) continue;

      if (instr.type === 'GOTO') {
        const targetIdx = resolveTargetName(instr.targetScene, entry.name, sceneIndexMap);
        const targetInstr = targetIdx !== null ? program[targetIdx] : undefined;
        if (targetInstr?.type === 'SCENE') {
          hasGotoLead.add(targetInstr.name);
          if (targetInstr.name !== entry.name) {
            getOrCreateLeads(externalLeadsByScene, targetInstr.name).hasGoto = true;
          }
        }
      } else if (instr.type === 'CALL') {
        const targetIdx = resolveTargetName(instr.targetScene, entry.name, sceneIndexMap);
        const targetInstr = targetIdx !== null ? program[targetIdx] : undefined;
        if (targetInstr?.type === 'SCENE') {
          hasCallLead.add(targetInstr.name);
          if (targetInstr.name !== entry.name) {
            getOrCreateLeads(externalLeadsByScene, targetInstr.name).hasCall = true;
          }
        }
      } else if (instr.type === 'CHOICE') {
        for (const choice of instr.choices) {
          const targetIdx = resolveTargetName(choice.targetScene, entry.name, sceneIndexMap);
          const targetInstr = targetIdx !== null ? program[targetIdx] : undefined;
          if (targetInstr?.type === 'SCENE') {
            if (choice.action === 'call') {
              hasCallLead.add(targetInstr.name);
            } else {
              hasGotoLead.add(targetInstr.name);
            }
            if (targetInstr.name !== entry.name) {
              getOrCreateLeads(externalLeadsByScene, targetInstr.name).hasChoice = true;
            }
          }
        }
      }
    }

    const info: Omit<SceneFlowInfo, 'callOnly'> = {
      name: entry.name,
      index: entry.index,
      hasEnd,
      runsOut,
      reachableSources,
      nextInFile,
    };
    if (entry.loc !== undefined) {
      info.loc = entry.loc;
    }
    preliminary.push(info);
  }

  // Tính `callOnly` một lượt theo thứ tự bytecode vì chỉ phụ thuộc scene ngay trên.
  const scenes: SceneFlowInfo[] = [];
  for (let s = 0; s < preliminary.length; s++) {
    const item = preliminary[s];
    if (!item) continue;
    const prev = s > 0 ? scenes[s - 1] : undefined;
    const fallsFromPrev =
      prev !== undefined && prev.nextInFile === item.name && prev.runsOut && !prev.callOnly;
    const isEntry = item.name === resolvedEntry;
    const callOnly =
      !isEntry && hasCallLead.has(item.name) && !hasGotoLead.has(item.name) && !fallsFromPrev;

    scenes.push({
      ...item,
      callOnly,
    });
  }

  return {
    scenes,
    externalLeadsByScene,
    sceneFileCount: sceneFileIds.size,
  };
}

/** `entryScene` mặc định là scene đầu tiên. Thuần, O(số lệnh). */
export function analyzeSceneFlow(
  program: ReadonlyArray<Instruction>,
  options?: { entryScene?: string },
): SceneFlowInfo[] {
  return computeSceneFlow(program, options).scenes;
}

function createEndingDiagnostic(
  code: string,
  message: string,
  severity: 'error' | 'warning',
  loc: SourceLocation | undefined,
): CompileDiagnostic {
  const diagnostic: CompileDiagnostic = { code, message, severity };
  if (loc !== undefined) {
    diagnostic.loc = loc;
  }
  return diagnostic;
}

/** Kiểm tra kết thúc scene theo thứ tự bytecode (AC-05, AC-07, AC-15, AC-16). */
export function checkSceneEndings(
  program: ReadonlyArray<Instruction>,
  options: { requireExplicit: boolean; entryScene?: string },
): { errors: CompileDiagnostic[]; warnings: CompileDiagnostic[] } {
  const { scenes, externalLeadsByScene, sceneFileCount } = computeSceneFlow(program, {
    entryScene: options.entryScene,
  });

  if (options.requireExplicit) {
    const errors: CompileDiagnostic[] = [];
    for (const scene of scenes) {
      if (!scene.runsOut) continue;
      const message = scene.callOnly
        ? `Scene '${scene.name}' can finish without an ending. Add 'return' at the end.`
        : `Scene '${scene.name}' can finish without an ending. Add 'goto', 'end' or 'return' to every path.`;
      errors.push(
        createEndingDiagnostic(VNS_ERROR_CODES.E_SCENE_NO_ENDING, message, 'error', scene.loc),
      );
    }
    return { errors, warnings: [] };
  }

  const warnings: CompileDiagnostic[] = [];
  const hasMultipleFiles = sceneFileCount >= 2;

  for (const scene of scenes) {
    if (!scene.runsOut || scene.callOnly) continue;

    if (scene.nextInFile !== null) {
      const leadLabel = pickExternalLeadLabel(externalLeadsByScene.get(scene.nextInFile));
      if (leadLabel !== null) {
        const message = `Scene '${scene.name}' continues into '${scene.nextInFile}', which is also reached by ${leadLabel}. Add 'goto' or 'end' at the end of '${scene.name}'.`;
        warnings.push(
          createEndingDiagnostic(VNS_ERROR_CODES.W_SCENE_RUNS_ON, message, 'warning', scene.loc),
        );
      }
    } else if (hasMultipleFiles) {
      const message = `The story ends after '${scene.name}', the last scene in this file. Add 'goto' to continue in another scene, or 'end' to finish.`;
      warnings.push(
        createEndingDiagnostic(
          VNS_ERROR_CODES.W_SCENE_ENDS_AT_FILE_END,
          message,
          'warning',
          scene.loc,
        ),
      );
    }
  }

  return { errors: [], warnings };
}
