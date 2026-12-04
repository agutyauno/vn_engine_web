import { create } from 'zustand';
import type {
  Project,
  ProjectMetadata,
  ProjectDisplaySettings,
  ProjectGameplaySettings,
  ProjectEditorSettings,
  AssetRef,
  ScriptFile,
} from '@vn-engine/shared-types';
import type { AssetIdError } from '@vn-engine/dsl-compiler';
import type { ProjectRepository } from '../contracts/repository';
import { useDiagnosticsStore } from './diagnosticsStore';
import { removeAssetFromTitleSettings } from '../utils/titleSettings';
import {
  DEFAULT_PROJECT_DISPLAY_SETTINGS,
  DEFAULT_PROJECT_GAMEPLAY_SETTINGS,
} from '../utils/projectSettings';
import { changedDraftFileIds } from '../services/draftSnapshot';
import type { AssetUsageIndex } from '../services/assetUsage';

export type RenameAssetResult =
  | { ok: true }
  | { ok: false; reason: 'stale_index' | 'not_found' | 'storage_error' | AssetIdError };

export interface ProjectStoreState {
  project: Project | null;
  isDirty: boolean;
  dirtyFileIds: string[];
  isSaving: boolean;
  assetUsage: AssetUsageIndex | null;
  assetUsageStale: boolean;

  initProject: (project: Project, repo?: ProjectRepository) => void;
  setProject: (project: Project) => void;
  setRepository: (repo: ProjectRepository) => void;

  updateFileContent: (fileId: string, content: string) => void;
  saveProject: (repo?: ProjectRepository) => Promise<void>;

  updateProjectMetadata: (metadata: Partial<ProjectMetadata>) => void;
  updateDisplaySettings: (settings: Partial<ProjectDisplaySettings>) => void;
  updateGameplaySettings: (settings: Partial<ProjectGameplaySettings>) => void;
  updateEditorSettings: (settings: Partial<ProjectEditorSettings>) => void;

  createFile: (name: string) => void;
  renameFile: (fileId: string, newName: string) => void;
  deleteFile: (fileId: string) => void;
  restoreDraftFiles: (files: ScriptFile[]) => void;

  saveAsset: (asset: AssetRef, blob?: Blob) => Promise<void>;
  deleteAsset: (assetId: string) => Promise<void>;
  /**
   * Đổi id của một asset: kiểm tra id mới, cập nhật tham chiếu khớp chính xác trong script,
   * `titleSettings` và khoá blob trong một transaction; bị chặn khi chỉ mục đã cũ.
   */
  renameAsset: (oldId: string, newId: string) => Promise<RenameAssetResult>;
  /**
   * Đổi tên nhân vật sprite (`oldName` và mọi `oldName.*` thành `newName` và `newName.*`),
   * cập nhật mọi `show`/`hide` liên quan, `titleSettings` và khoá blob; bị chặn khi chỉ mục cũ.
   */
  renameSpriteCharacter: (oldName: string, newName: string) => Promise<RenameAssetResult>;
  /** Xoá mọi asset sprite thuộc nhân vật `name` cùng blob và tham chiếu trong `titleSettings`. */
  deleteSpriteCharacter: (name: string) => Promise<void>;
  /** Đặt lại store về trạng thái ban đầu và huỷ timer auto-save đang chờ. */
  clearProject: () => void;
  /**
   * Cập nhật chỉ mục tham chiếu asset từ kết quả compile.
   * `index` null nghĩa là lần compile không dựng được AST (giữ chỉ mục cũ, bật cờ cũ);
   * ngược lại đặt chỉ mục, cờ cũ = `project.files !== compiledFiles`.
   */
  applyAssetUsage: (index: AssetUsageIndex | null, compiledFiles: ScriptFile[]) => void;
}

export const initialProjectState: Omit<
  ProjectStoreState,
  | 'initProject'
  | 'setProject'
  | 'setRepository'
  | 'updateFileContent'
  | 'saveProject'
  | 'updateProjectMetadata'
  | 'updateDisplaySettings'
  | 'updateGameplaySettings'
  | 'updateEditorSettings'
  | 'createFile'
  | 'renameFile'
  | 'deleteFile'
  | 'restoreDraftFiles'
  | 'saveCharacter'
  | 'deleteCharacter'
  | 'saveAsset'
  | 'deleteAsset'
  | 'renameAsset'
  | 'renameSpriteCharacter'
  | 'deleteSpriteCharacter'
  | 'clearProject'
  | 'applyAssetUsage'
> = {
  project: null,
  isDirty: false,
  dirtyFileIds: [],
  isSaving: false,
  assetUsage: null,
  assetUsageStale: true,
};

// Module-scoped state for non-serializable objects and timer handles
let activeRepository: ProjectRepository | null = null;
let autoSaveTimer: ReturnType<typeof setTimeout> | null = null;
// Bumped whenever a project is (re)loaded, so an in-flight save can tell that
// the state it would clean up has already been reset.
let projectLoadGeneration = 0;

const DEFAULT_EDITOR_SETTINGS: ProjectEditorSettings = {
  autoSave: true,
  autoSaveDebounceMs: 1000,
};

function clearAutoSaveTimer(): void {
  if (autoSaveTimer !== null) {
    clearTimeout(autoSaveTimer);
    autoSaveTimer = null;
  }
}

function normalizeVnsExtension(name: string): string {
  const trimmed = name.trim();
  if (trimmed.toLowerCase().endsWith('.vns')) {
    return trimmed;
  }
  return `${trimmed}.vns`;
}

function generateUUID(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `file-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
}

export const useProjectStore = create<ProjectStoreState>((set, get) => ({
  ...initialProjectState,

  initProject: (project, repo) => {
    clearAutoSaveTimer();
    projectLoadGeneration += 1;
    if (repo) {
      activeRepository = repo;
    }
    set({
      project,
      isDirty: false,
      dirtyFileIds: [],
      isSaving: false,
      assetUsage: null,
      assetUsageStale: true,
    });
  },

  setProject: project => {
    clearAutoSaveTimer();
    projectLoadGeneration += 1;
    set({
      project,
      isDirty: false,
      dirtyFileIds: [],
      isSaving: false,
      assetUsage: null,
      assetUsageStale: true,
    });
  },

  setRepository: repo => {
    activeRepository = repo;
  },

  updateFileContent: (fileId, content) => {
    const currentProject = get().project;
    if (!currentProject) return;

    const fileIndex = currentProject.files.findIndex(f => f.id === fileId);
    if (fileIndex === -1) return;

    const existingFile = currentProject.files[fileIndex];
    if (!existingFile) return;

    const updatedFile = {
      ...existingFile,
      content,
      version: (existingFile.version || 1) + 1,
    };

    const updatedFiles = [...currentProject.files];
    updatedFiles[fileIndex] = updatedFile;

    const dirtyFileIds = get().dirtyFileIds.includes(fileId)
      ? get().dirtyFileIds
      : [...get().dirtyFileIds, fileId];

    set({
      project: {
        ...currentProject,
        files: updatedFiles,
        updatedAt: Date.now(),
      },
      isDirty: true,
      dirtyFileIds,
      assetUsageStale: true,
    });

    // Schedule debounced auto-save if enabled
    if (currentProject.editorSettings?.autoSave !== false) {
      clearAutoSaveTimer();
      const delayMs = currentProject.editorSettings?.autoSaveDebounceMs ?? 1000;
      autoSaveTimer = setTimeout(() => {
        get().saveProject();
      }, delayMs);
    }
  },

  saveProject: async repo => {
    clearAutoSaveTimer();
    const currentProject = get().project;
    if (!currentProject) return;

    const repository = repo ?? activeRepository;
    const snapshottedDirtyIds = [...get().dirtyFileIds];
    const generationAtSave = projectLoadGeneration;

    set({ isSaving: true });

    try {
      if (repository) {
        await repository.updateProject(currentProject);
      }

      // A project loaded during the save already reset the dirty state.
      if (projectLoadGeneration !== generationAtSave) return;

      // Every store mutation replaces the project object, so any difference
      // from the saved snapshot is a change that has not been persisted yet.
      const latestProject = get().project;
      const savedFiles = new Map(currentProject.files.map(f => [f.id, f]));
      const remainingDirtyIds = get().dirtyFileIds.filter(
        id =>
          !snapshottedDirtyIds.includes(id) ||
          latestProject?.files.find(f => f.id === id) !== savedFiles.get(id),
      );

      set({
        dirtyFileIds: remainingDirtyIds,
        isDirty: remainingDirtyIds.length > 0 || latestProject !== currentProject,
      });
    } catch (error) {
      // Only retain dirty state if no newer project was loaded while the save was in flight.
      if (projectLoadGeneration === generationAtSave) {
        set({ isDirty: true });
      }

      const errorMessage = error instanceof Error ? error.message : 'Failed to save project';
      useDiagnosticsStore.getState().addRuntimeDiagnostic({
        id: `diag-save-${Date.now()}`,
        code: 'E_STORAGE_SAVE',
        message: `Storage Save Failed: ${errorMessage}`,
        severity: 'error',
        category: 'runtime',
        timestamp: Date.now(),
      });
    } finally {
      // Unconditionally release isSaving state
      set({ isSaving: false });
    }
  },

  updateProjectMetadata: metadata => {
    const currentProject = get().project;
    if (!currentProject) return;

    set({
      project: {
        ...currentProject,
        ...metadata,
        updatedAt: Date.now(),
      },
      isDirty: true,
    });
  },

  updateDisplaySettings: settings => {
    const currentProject = get().project;
    if (!currentProject) return;

    const baseDisplay = currentProject.displaySettings ?? DEFAULT_PROJECT_DISPLAY_SETTINGS;
    set({
      project: {
        ...currentProject,
        displaySettings: {
          ...baseDisplay,
          ...settings,
        },
        updatedAt: Date.now(),
      },
      isDirty: true,
    });
  },

  updateGameplaySettings: settings => {
    const currentProject = get().project;
    if (!currentProject) return;

    const baseGameplay = currentProject.gameplaySettings ?? {
      ...DEFAULT_PROJECT_GAMEPLAY_SETTINGS,
      defaultVolumes: { ...DEFAULT_PROJECT_GAMEPLAY_SETTINGS.defaultVolumes },
    };
    set({
      project: {
        ...currentProject,
        gameplaySettings: {
          ...baseGameplay,
          ...settings,
        },
        updatedAt: Date.now(),
      },
      isDirty: true,
    });
  },

  updateEditorSettings: settings => {
    const currentProject = get().project;
    if (!currentProject) return;

    const baseEditor = currentProject.editorSettings ?? DEFAULT_EDITOR_SETTINGS;
    set({
      project: {
        ...currentProject,
        editorSettings: {
          ...baseEditor,
          ...settings,
        },
        updatedAt: Date.now(),
      },
      isDirty: true,
    });
  },

  createFile: name => {
    const currentProject = get().project;
    if (!currentProject) return;

    const normalized = normalizeVnsExtension(name);
    const newFileId = generateUUID();
    const newFile = {
      id: newFileId,
      name: normalized,
      content: '',
      order: currentProject.files.length + 1,
      version: 1,
    };

    set({
      project: {
        ...currentProject,
        files: [...currentProject.files, newFile],
        updatedAt: Date.now(),
      },
      dirtyFileIds: [...get().dirtyFileIds, newFileId],
      isDirty: true,
      assetUsageStale: true,
    });
  },

  renameFile: (fileId, newName) => {
    const currentProject = get().project;
    if (!currentProject) return;

    const normalized = normalizeVnsExtension(newName);

    // Check for duplicate filenames
    const exists = currentProject.files.some(
      f => f.id !== fileId && f.name.toLowerCase() === normalized.toLowerCase(),
    );
    if (exists) {
      return; // Prevent duplicate names
    }

    const updatedFiles = currentProject.files.map(f =>
      f.id === fileId ? { ...f, name: normalized, version: (f.version || 1) + 1 } : f,
    );

    const dirtyFileIds = get().dirtyFileIds.includes(fileId)
      ? get().dirtyFileIds
      : [...get().dirtyFileIds, fileId];

    set({
      project: {
        ...currentProject,
        files: updatedFiles,
        updatedAt: Date.now(),
      },
      dirtyFileIds,
      isDirty: true,
      assetUsageStale: true,
    });
  },

  deleteFile: fileId => {
    const currentProject = get().project;
    if (!currentProject) return;

    const target = currentProject.files.find(f => f.id === fileId);
    if (!target) return;

    // Protection: never delete main.vns
    if (target.name.toLowerCase() === 'main.vns') {
      return;
    }

    const updatedFiles = currentProject.files.filter(f => f.id !== fileId);
    const dirtyFileIds = get().dirtyFileIds.filter(id => id !== fileId);

    set({
      project: {
        ...currentProject,
        files: updatedFiles,
        updatedAt: Date.now(),
      },
      dirtyFileIds,
      isDirty: true,
      assetUsageStale: true,
    });
  },

  restoreDraftFiles: files => {
    const currentProject = get().project;
    if (!currentProject) return;

    const copiedFiles = files.map(f => ({ ...f }));
    set({
      project: {
        ...currentProject,
        files: copiedFiles,
        updatedAt: Date.now(),
      },
      isDirty: true,
      dirtyFileIds: changedDraftFileIds(currentProject.files, copiedFiles),
      assetUsageStale: true,
    });
  },

  saveAsset: async (asset, blob) => {
    const currentProject = get().project;
    if (!currentProject) return;

    let storageUrl = asset.storageUrl;
    if (blob) {
      if (activeRepository) {
        await activeRepository.saveAssetBlob(currentProject.id, asset.id, blob);
      }
      if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
        storageUrl = URL.createObjectURL(blob);
      }
    }

    const assetToSave = { ...asset, storageUrl };

    const index = currentProject.assets.findIndex(a => a.id === asset.id);
    const updated = [...currentProject.assets];
    if (index >= 0) {
      updated[index] = assetToSave;
    } else {
      updated.push(assetToSave);
    }

    set({
      project: {
        ...currentProject,
        assets: updated,
        updatedAt: Date.now(),
      },
      isDirty: true,
    });
  },

  deleteAsset: async assetId => {
    const currentProject = get().project;
    if (!currentProject) return;

    if (activeRepository) {
      await activeRepository.deleteAssetBlob(currentProject.id, assetId);
    }

    const updatedProject: Project = {
      ...currentProject,
      assets: currentProject.assets.filter(a => a.id !== assetId),
      updatedAt: Date.now(),
    };

    const finalProject = removeAssetFromTitleSettings(updatedProject, assetId);

    set({
      project: finalProject,
      isDirty: true,
    });
  },

  renameAsset: async (_oldId, _newId) => {
    throw new Error('not implemented');
  },

  renameSpriteCharacter: async (_oldName, _newName) => {
    throw new Error('not implemented');
  },

  deleteSpriteCharacter: async _name => {
    throw new Error('not implemented');
  },

  clearProject: () => {
    throw new Error('not implemented');
  },

  applyAssetUsage: (index, compiledFiles) => {
    if (index === null) {
      set({ assetUsageStale: true });
      return;
    }
    set({
      assetUsage: index,
      assetUsageStale: get().project?.files !== compiledFiles,
    });
  },
}));
