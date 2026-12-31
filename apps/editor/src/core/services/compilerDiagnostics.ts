import {
  VNS_ERROR_CODES,
  type AssetReferenceKind,
  type CompileDiagnostic,
  type CompileResult,
} from '@vn-engine/dsl-compiler';
import type {
  AssetCategory,
  EngineDiagnostic,
  Instruction,
  RouteMap,
} from '@vn-engine/shared-types';

function inferAssetCategory(kind?: AssetReferenceKind): AssetCategory | undefined {
  switch (kind) {
    case 'background':
      return 'background';
    case 'sprite':
    case 'sprite-name':
      return 'sprite';
    case 'play-music':
    case 'intro':
      return 'bgm';
    case 'play-sound':
      return 'sfx';
    case 'play-voice':
      return 'voice';
    case 'inspect':
    case 'play-other':
    case undefined:
      return undefined;
  }
}

function buildQuickFix(diag: CompileDiagnostic): EngineDiagnostic['quickFix'] | undefined {
  if (!diag.targetId) {
    return undefined;
  }

  if (diag.code === VNS_ERROR_CODES.E_ASSET_WRONG_CATEGORY) {
    return undefined;
  }

  if (diag.code === VNS_ERROR_CODES.W_ASSET_MISSING) {
    const category = inferAssetCategory(diag.assetKind);
    return category !== undefined
      ? {
          type: 'create_asset',
          targetId: diag.targetId,
          prefillData: { category },
        }
      : {
          type: 'create_asset',
          targetId: diag.targetId,
        };
  }

  return {
    type: 'define_variable',
    targetId: diag.targetId,
  };
}

function mapCompileDiagnostic(
  diag: CompileDiagnostic,
  id: string,
  severity: 'error' | 'warning',
  timestamp: number,
): EngineDiagnostic {
  const quickFix = buildQuickFix(diag);
  return {
    id,
    timestamp,
    category: 'compiler',
    severity,
    code: diag.code,
    message: diag.message,
    fileId: diag.loc?.fileId,
    line: diag.loc?.line,
    col: diag.loc?.col,
    endLine: diag.loc?.endLine,
    endCol: diag.loc?.endCol,
    ...(quickFix ? { quickFix } : {}),
  };
}

/**
 * Ánh xạ errors/warnings của compiler sang `EngineDiagnostic` dùng chung cho worker và nhánh sync.
 */
export function toEngineDiagnostics(result: CompileResult, requestId: number): EngineDiagnostic[] {
  const timestamp = Date.now();
  return [
    ...(result.errors ?? []).map((err, idx) =>
      mapCompileDiagnostic(err, `diag-compile-${requestId}-${idx}`, 'error', timestamp),
    ),
    ...(result.warnings ?? []).map((warn, idx) =>
      mapCompileDiagnostic(warn, `diag-compile-warn-${requestId}-${idx}`, 'warning', timestamp),
    ),
  ];
}

/**
 * Chuyển các scene có `reachable === false` trong `RouteMap` thành cảnh báo `W_SCENE_UNREACHABLE`.
 */
export function toUnreachableSceneDiagnostics(
  routeMap: RouteMap,
  program: ReadonlyArray<Instruction>,
  requestId: number,
): EngineDiagnostic[] {
  if (routeMap.entryScene === null) {
    return [];
  }

  const timestamp = Date.now();
  const entryScene = routeMap.entryScene;

  return routeMap.nodes
    .filter(node => node.reachable === false)
    .map((node, index) => {
      const loc = program[node.sceneIndex]?.loc;
      return {
        id: `diag-unreachable-${requestId}-${index}`,
        timestamp,
        category: 'compiler',
        severity: 'warning',
        code: VNS_ERROR_CODES.W_SCENE_UNREACHABLE,
        message: `Scene '${node.name}' is never reached from '${entryScene}'. Add a 'goto', 'choice' or 'call' that leads to it.`,
        fileId: loc?.fileId,
        line: loc?.line,
        col: loc?.col,
        endLine: loc?.endLine,
        endCol: loc?.endCol,
      };
    });
}
