import type { Project, ScriptFile } from '@vn-engine/shared-types';
import type { DraftSnapshot } from '../contracts/repository';

export const DRAFT_SNAPSHOT_DEBOUNCE_MS = 1000;

function indexFilesById(files: ScriptFile[]): Map<string, ScriptFile> {
  const byId = new Map<string, ScriptFile>();
  for (const file of files) {
    byId.set(file.id, file);
  }
  return byId;
}

function isFileChanged(saved: ScriptFile | undefined, draft: ScriptFile): boolean {
  return !saved || saved.name !== draft.name || saved.content !== draft.content;
}

/** Tạo bản chụp nháp chỉ chứa bản sao các file kịch bản của dự án. */
export function buildDraftSnapshot(project: Project, now: number = Date.now()): DraftSnapshot {
  return {
    projectId: project.id,
    files: project.files.map(f => ({ ...f })),
    projectUpdatedAt: project.updatedAt ?? now,
    capturedAt: now,
  };
}

/** Id các file trong `draftFiles` mới hoặc khác `name`/`content` so với `savedFiles`. */
export function changedDraftFileIds(savedFiles: ScriptFile[], draftFiles: ScriptFile[]): string[] {
  const savedById = indexFilesById(savedFiles);
  const changedIds: string[] = [];
  for (const draft of draftFiles) {
    if (isFileChanged(savedById.get(draft.id), draft)) {
      changedIds.push(draft.id);
    }
  }
  return changedIds;
}

/** Chỉ hỏi khôi phục khi nháp khớp dự án, mới hơn bản đã lưu và tập file có khác biệt. */
export function shouldOfferDraft(saved: Project, snapshot: DraftSnapshot): boolean {
  if (snapshot.projectId !== saved.id) {
    return false;
  }
  if (snapshot.projectUpdatedAt <= (saved.updatedAt ?? 0)) {
    return false;
  }
  if (saved.files.length !== snapshot.files.length) {
    return true;
  }
  const savedById = indexFilesById(saved.files);
  const draftById = indexFilesById(snapshot.files);
  if (savedById.size !== draftById.size) {
    return true;
  }
  for (const draft of draftById.values()) {
    if (isFileChanged(savedById.get(draft.id), draft)) {
      return true;
    }
  }
  return false;
}
