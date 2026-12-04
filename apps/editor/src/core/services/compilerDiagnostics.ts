import {
  VNS_ERROR_CODES,
  type AssetReferenceKind,
  type CompileDiagnostic,
  type CompileResult,
} from '@vn-engine/dsl-compiler';
import type { AssetCategory, EngineDiagnostic } from '@vn-engine/shared-types';

function inferAssetCategory(kind?: AssetReferenceKind): AssetCategory | undefined {
  switch (kind) {
    case 'background':
      return 'background';
    case 'sprite':
    case 'sprite-character':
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
