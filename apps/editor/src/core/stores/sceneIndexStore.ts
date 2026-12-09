import { create } from 'zustand';
import type { ScriptFile } from '@vn-engine/shared-types';
import type { SceneIndex } from '../services/sceneIndex';
import { useProjectStore } from './projectStore';

export type SceneIndexStatus = 'ready' | 'stale' | 'unavailable';

export interface SceneIndexState {
  index: SceneIndex | null;
  status: SceneIndexStatus;
  apply: (index: SceneIndex | undefined, compiledFiles: readonly ScriptFile[]) => void;
  markStale: () => void;
  reset: () => void;
}

export const initialSceneIndexState: Pick<SceneIndexState, 'index' | 'status'> = {
  index: null,
  status: 'stale',
};

export const useSceneIndexStore = create<SceneIndexState>(set => ({
  ...initialSceneIndexState,

  apply: (index, compiledFiles) => {
    if (index === undefined) {
      set({ status: 'unavailable' });
      return;
    }
    const currentFiles = useProjectStore.getState().project?.files;
    set({
      index,
      status: currentFiles === compiledFiles ? 'ready' : 'stale',
    });
  },

  markStale: () => {
    set({ status: 'stale' });
  },

  reset: () => {
    set({ ...initialSceneIndexState });
  },
}));
