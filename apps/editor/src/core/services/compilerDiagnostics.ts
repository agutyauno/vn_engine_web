import type { CompileResult } from '@vn-engine/dsl-compiler';
import type { EngineDiagnostic } from '@vn-engine/shared-types';

/**
 * Ánh xạ errors/warnings của compiler sang `EngineDiagnostic` dùng chung cho worker và nhánh sync.
 */
export function toEngineDiagnostics(
  _result: CompileResult,
  _requestId: number,
): EngineDiagnostic[] {
  throw new Error('not implemented');
}
