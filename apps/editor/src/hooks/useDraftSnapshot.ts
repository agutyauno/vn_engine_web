import { useEffect } from 'react';
import type { DraftSnapshotRepository } from '../core/contracts/repository';
import { buildDraftSnapshot, DRAFT_SNAPSHOT_DEBOUNCE_MS } from '../core/services/draftSnapshot';
import { useProjectStore } from '../core/stores/projectStore';

/**
 * Debounces emergency draft snapshots to the repository while the project has unsaved changes
 * in Manual Save mode (`autoSave === false`), saves immediately when an Auto-save save finishes
 * while still dirty, and deletes the draft once changes become clean.
 */
export function useDraftSnapshot(repository: DraftSnapshotRepository | undefined): void {
  useEffect(() => {
    if (!repository) {
      return;
    }

    let timer: ReturnType<typeof setTimeout> | null = null;

    const clearPendingTimer = () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    };

    const unsubscribe = useProjectStore.subscribe((state, prev) => {
      if (
        state.project != null &&
        state.isDirty &&
        state.project.editorSettings?.autoSave === false &&
        (state.project !== prev.project || !prev.isDirty)
      ) {
        clearPendingTimer();
        timer = setTimeout(() => {
          timer = null;
          const { project, isDirty } = useProjectStore.getState();
          if (project != null && isDirty && project.editorSettings?.autoSave === false) {
            void repository.saveSnapshot(buildDraftSnapshot(project)).catch(() => {});
          }
        }, DRAFT_SNAPSHOT_DEBOUNCE_MS);
        return;
      }

      if (
        prev.isSaving &&
        !state.isSaving &&
        state.project != null &&
        state.isDirty &&
        state.project.editorSettings?.autoSave !== false
      ) {
        clearPendingTimer();
        void repository.saveSnapshot(buildDraftSnapshot(state.project)).catch(() => {});
        return;
      }

      if (
        prev.isDirty &&
        !state.isDirty &&
        state.project !== null &&
        (state.project === prev.project ||
          (prev.project !== null &&
            state.project.id === prev.project.id &&
            state.lastSavedProject === prev.lastSavedProject))
      ) {
        clearPendingTimer();
        void repository.deleteSnapshot(state.project.id).catch(() => {});
      }
    });

    return () => {
      clearPendingTimer();
      unsubscribe();
    };
  }, [repository]);
}
