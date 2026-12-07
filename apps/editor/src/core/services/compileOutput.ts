import type { Project } from '@vn-engine/shared-types';
import type { CompileOutput } from './compilerService';
import { buildAssetUsageIndex } from './assetUsage';
import { useDiagnosticsStore } from '../stores/diagnosticsStore';
import { useProjectStore } from '../stores/projectStore';

/**
 * Ghi kết quả một lần compile của `project` vào store: diagnostics compiler (kênh reconciliation để [])
 * và chỉ mục asset (`buildAssetUsageIndex` + `applyAssetUsage(index | null, project.files)`).
 * Bỏ qua nếu project đang mở không còn là `project` (khác id). Dùng chung cho pipeline, Play và Export.
 */
export function commitCompileOutput(project: Project, output: CompileOutput): void {
  if (useProjectStore.getState().project?.id !== project.id) {
    return;
  }

  useDiagnosticsStore.getState().setAllDiagnostics(output.diagnostics, []);

  const index =
    output.assetReferences !== undefined
      ? buildAssetUsageIndex(output.assetReferences, project.assets, project.titleSettings)
      : null;
  useProjectStore.getState().applyAssetUsage(index, project.files);
}
