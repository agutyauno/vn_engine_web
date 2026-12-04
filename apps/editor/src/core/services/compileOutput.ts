import type { Project } from '@vn-engine/shared-types';
import type { CompileOutput } from './compilerService';

/**
 * Ghi kết quả một lần compile của `project` vào store: diagnostics compiler (kênh reconciliation để [])
 * và chỉ mục asset (`buildAssetUsageIndex` + `applyAssetUsage(index | null, project.files)`).
 * Bỏ qua nếu project đang mở không còn là `project` (khác id). Dùng chung cho pipeline, Play và Export.
 */
export function commitCompileOutput(_project: Project, _output: CompileOutput): void {
  throw new Error('not implemented');
}
