import type { Project } from '@vn-engine/shared-types';
import type { SceneIndex } from '../services/sceneIndex';

function stripVnsExtension(name: string): string {
  return name.replace(/\.vns$/i, '');
}

/**
 * Xác định id file entry của project theo quy tắc AC-08:
 * - `entryScene` trống → file `main.vns` (hoặc `null` nếu không có).
 * - Có `entryScene` → ưu tiên file có tên khớp `entryScene` (có hoặc không `.vns`),
 *   nếu không có thì lấy file khai báo scene tên `entryScene` trong `sceneIndex`.
 */
export function resolveEntryFileId(project: Project, sceneIndex: SceneIndex | null): string | null {
  const entry = project.entryScene?.trim() ?? '';
  if (!entry) {
    const mainFile = project.files.find(f => f.name.toLowerCase() === 'main.vns');
    return mainFile?.id ?? null;
  }

  const entryLower = entry.toLowerCase();
  const exactMatch = project.files.find(f => f.name.toLowerCase() === entryLower);
  if (exactMatch) {
    return exactMatch.id;
  }

  const entryBaseLower = stripVnsExtension(entry).toLowerCase();
  const normalizedMatch = project.files.find(
    f => stripVnsExtension(f.name).toLowerCase() === entryBaseLower,
  );
  if (normalizedMatch) {
    return normalizedMatch.id;
  }

  if (sceneIndex) {
    const sceneMatch = sceneIndex.scenes.find(
      s => s.name === entry && project.files.some(f => f.id === s.fileId),
    );
    if (sceneMatch) {
      return sceneMatch.fileId;
    }
  }

  return null;
}
