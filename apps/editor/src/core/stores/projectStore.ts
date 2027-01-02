import { create } from 'zustand';
import type {
  Project,
  ProjectMetadata,
  ProjectDisplaySettings,
  ProjectGameplaySettings,
  ProjectEditorSettings,
  ProjectTitleSettings,
  AssetCategory,
  AssetRef,
  ScriptFile,
} from '@vn-engine/shared-types';
import { parseAssetId, validateAssetId, type AssetIdError } from '@vn-engine/dsl-compiler';
import type { ProjectRepository } from '../contracts/repository';
import { useDiagnosticsStore } from './diagnosticsStore';
import { useToastStore } from './toastStore';
import { useSceneIndexStore } from './sceneIndexStore';
import { useRouteMapStore } from './routeMapStore';
import { resolveEntryFileId } from '../utils/entryFile';
import { removeAssetFromTitleSettings } from '../utils/titleSettings';
import {
  DEFAULT_PROJECT_DISPLAY_SETTINGS,
  DEFAULT_PROJECT_GAMEPLAY_SETTINGS,
} from '../utils/projectSettings';
import { changedDraftFileIds } from '../services/draftSnapshot';
import type { AssetUsageIndex } from '../services/assetUsage';
import { applyScriptTextEdits, type ScriptTextEdit } from '../services/assetRename';

export type RenameAssetResult =
  | { ok: true }
  | { ok: false; reason: 'stale_index' | 'not_found' | 'storage_error' | AssetIdError };

/** 'project_changed': project đã đóng hoặc đổi trong lúc chờ, nơi gọi không làm gì thêm. */
export type DeleteAssetsResult =
  { ok: true } | { ok: false; reason: 'storage_error' | 'project_changed' };

export interface ProjectStoreState {
  project: Project | null;
  lastSavedProject: Project | null;
  isDirty: boolean;
  dirtyFileIds: string[];
  isSaving: boolean;
  assetUsage: AssetUsageIndex | null;
  assetUsageStale: boolean;

  initProject: (project: Project, repo?: ProjectRepository) => void;
  setProject: (project: Project) => void;
  setRepository: (repo: ProjectRepository) => void;

  updateFileContent: (fileId: string, content: string) => void;
  saveProject: (repo?: ProjectRepository) => Promise<boolean>;

  updateProjectMetadata: (metadata: Partial<ProjectMetadata>) => void;
  updateDisplaySettings: (settings: Partial<ProjectDisplaySettings>) => void;
  updateGameplaySettings: (settings: Partial<ProjectGameplaySettings>) => void;
  updateEditorSettings: (settings: Partial<ProjectEditorSettings>) => void;

  createFile: (name: string) => void;
  renameFile: (fileId: string, newName: string) => void;
  deleteFile: (fileId: string) => void;
  revertFile: (fileId: string) => void;
  restoreDraftFiles: (files: ScriptFile[]) => void;

  saveAsset: (asset: AssetRef, blob?: Blob) => Promise<void>;
  deleteAsset: (assetId: string) => Promise<DeleteAssetsResult>;
  /**
   * Đổi id của một asset: kiểm tra id mới, cập nhật tham chiếu khớp chính xác trong script,
   * `titleSettings` và khoá blob trong một transaction; bị chặn khi chỉ mục đã cũ.
   */
  renameAsset: (oldId: string, newId: string) => Promise<RenameAssetResult>;
  /**
   * Đổi tên sprite (`oldName` và mọi `oldName.*` thành `newName` và `newName.*`),
   * cập nhật mọi `show`/`hide` liên quan, `titleSettings` và khoá blob; bị chặn khi chỉ mục cũ.
   */
  renameSprite: (oldName: string, newName: string) => Promise<RenameAssetResult>;
  /** Xoá mọi asset sprite thuộc `name` cùng blob và tham chiếu trong `titleSettings`. */
  deleteSprite: (name: string) => Promise<DeleteAssetsResult>;
  /** Xoá hàng loạt asset theo danh sách id (blob, metadata, `titleSettings`), bỏ qua id lạ, một lần cập nhật store. */
  deleteAssets: (ids: ReadonlyArray<string>) => Promise<DeleteAssetsResult>;
  /** Đổi category cho các asset theo danh sách id, bỏ qua id lạ, một lần cập nhật store. */
  setAssetsCategory: (ids: ReadonlyArray<string>, category: AssetCategory) => void;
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
  | 'revertFile'
  | 'restoreDraftFiles'
  | 'saveCharacter'
  | 'deleteCharacter'
  | 'saveAsset'
  | 'deleteAsset'
  | 'renameAsset'
  | 'renameSprite'
  | 'deleteSprite'
  | 'deleteAssets'
  | 'setAssetsCategory'
  | 'clearProject'
  | 'applyAssetUsage'
> = {
  project: null,
  lastSavedProject: null,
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
let assetDeleteQueue: Promise<void> = Promise.resolve();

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

function scheduleAutoSave(project: Project, saveProject: () => Promise<boolean>): void {
  if (project.editorSettings?.autoSave === false) {
    return;
  }
  clearAutoSaveTimer();
  const delayMs = project.editorSettings?.autoSaveDebounceMs ?? 1000;
  autoSaveTimer = setTimeout(() => {
    void saveProject();
  }, delayMs);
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

function renameAssetsInTitleSettings(
  project: Project,
  renames: ReadonlyMap<string, string>,
): ProjectTitleSettings | undefined {
  const current = project.titleSettings;
  if (!current) {
    return undefined;
  }
  const next: ProjectTitleSettings = {};
  if (current.logoAssetId !== undefined) {
    next.logoAssetId = renames.get(current.logoAssetId) ?? current.logoAssetId;
  }
  if (current.backgroundAssetId !== undefined) {
    next.backgroundAssetId = renames.get(current.backgroundAssetId) ?? current.backgroundAssetId;
  }
  if (current.bgmAssetId !== undefined) {
    next.bgmAssetId = renames.get(current.bgmAssetId) ?? current.bgmAssetId;
  }
  if (current.credits !== undefined) {
    next.credits = current.credits;
  }
  return next;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) {
    return true;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
      return false;
    }
    for (let i = 0; i < a.length; i += 1) {
      if (!deepEqual(a[i], b[i])) {
        return false;
      }
    }
    return true;
  }
  if (!isPlainRecord(a) || !isPlainRecord(b)) {
    return false;
  }
  const keysA = Object.keys(a).filter(k => a[k] !== undefined);
  const keysB = Object.keys(b).filter(k => b[k] !== undefined);
  if (keysA.length !== keysB.length) {
    return false;
  }
  for (const key of keysA) {
    if (!Object.prototype.hasOwnProperty.call(b, key) || !deepEqual(a[key], b[key])) {
      return false;
    }
  }
  return true;
}

function stripFilesAndUpdatedAt(project: Project): Omit<Project, 'files' | 'updatedAt'> {
  const { files: _files, updatedAt: _updatedAt, ...rest } = project;
  void _files;
  void _updatedAt;
  return rest;
}

function hasProjectChangesOutsideFiles(current: Project, saved: Project): boolean {
  return !deepEqual(stripFilesAndUpdatedAt(current), stripFilesAndUpdatedAt(saved));
}

function renameAssetList(
  assets: readonly AssetRef[],
  renames: ReadonlyMap<string, string>,
): AssetRef[] {
  return assets.map(a => {
    const nextId = renames.get(a.id);
    return nextId !== undefined ? { ...a, id: nextId } : a;
  });
}

async function applyAndSaveAssetRenames(
  set: (partial: Partial<ProjectStoreState>) => void,
  get: () => ProjectStoreState,
  currentProject: Project,
  edits: readonly ScriptTextEdit[],
  renames: ReadonlyArray<{ from: string; to: string }>,
): Promise<RenameAssetResult> {
  const renameMap = new Map(renames.map(r => [r.from, r.to]));
  const updatedFiles =
    edits.length > 0 ? applyScriptTextEdits(currentProject.files, edits) : currentProject.files;
  const updatedAssets = renameAssetList(currentProject.assets, renameMap);
  const updatedTitleSettings = renameAssetsInTitleSettings(currentProject, renameMap);

  const newProject: Project = {
    ...currentProject,
    files: updatedFiles,
    assets: updatedAssets,
    ...(updatedTitleSettings !== undefined ? { titleSettings: updatedTitleSettings } : {}),
    updatedAt: Date.now(),
  };

  if (activeRepository) {
    const generation = projectLoadGeneration;
    const before = currentProject;
    clearAutoSaveTimer();
    try {
      await activeRepository.saveProjectWithAssetRenames(newProject, renames);
    } catch {
      return { ok: false, reason: 'storage_error' };
    }

    if (projectLoadGeneration !== generation) {
      return { ok: true };
    }

    useDiagnosticsStore.getState().clearStorageDiagnostics();

    const latest = get().project;
    if (!latest) {
      return { ok: true };
    }

    if (latest === before) {
      set({
        project: newProject,
        lastSavedProject: newProject,
        isDirty: false,
        dirtyFileIds: [],
        assetUsageStale: true,
      });
      return { ok: true };
    }

    const beforeFilesById = new Map(before.files.map(f => [f.id, f]));
    const newFilesById = new Map(newProject.files.map(f => [f.id, f]));
    const mergedFiles = latest.files.map(latestFile => {
      const beforeFile = beforeFilesById.get(latestFile.id);
      const renamedFile = newFilesById.get(latestFile.id);
      if (beforeFile !== undefined && latestFile === beforeFile && renamedFile !== undefined) {
        return renamedFile;
      }
      return latestFile;
    });
    const mergedTitleSettings = renameAssetsInTitleSettings(latest, renameMap);

    const merged: Project = {
      ...latest,
      files: mergedFiles,
      assets: renameAssetList(latest.assets, renameMap),
      ...(mergedTitleSettings !== undefined ? { titleSettings: mergedTitleSettings } : {}),
      updatedAt: Date.now(),
    };

    set({
      project: merged,
      lastSavedProject: newProject,
      isDirty: true,
      assetUsageStale: true,
    });
    return { ok: true };
  }

  set({
    project: newProject,
    isDirty: true,
    assetUsageStale: true,
  });
  return { ok: true };
}

function buildProjectWithoutAssets(project: Project, deletedIds: ReadonlySet<string>): Project {
  let next: Project = {
    ...project,
    assets: project.assets.filter(a => !deletedIds.has(a.id)),
    updatedAt: Date.now(),
  };
  for (const id of deletedIds) {
    next = removeAssetFromTitleSettings(next, id);
  }
  return next;
}

async function executeAssetDelete(
  set: (partial: Partial<ProjectStoreState>) => void,
  get: () => ProjectStoreState,
  selectIds: (project: Project) => readonly string[],
  generation: number,
): Promise<DeleteAssetsResult> {
  if (projectLoadGeneration !== generation) {
    return { ok: false, reason: 'project_changed' };
  }

  const before = get().project;
  if (!before) {
    return { ok: true };
  }

  const requestedSet = new Set(selectIds(before));
  const targetIds = before.assets.filter(a => requestedSet.has(a.id)).map(a => a.id);
  if (targetIds.length === 0) {
    return { ok: true };
  }

  const deletedIdSet = new Set(targetIds);
  const newProject = buildProjectWithoutAssets(before, deletedIdSet);

  if (activeRepository) {
    const hadAutoSaveTimer = autoSaveTimer !== null;
    clearAutoSaveTimer();

    try {
      await activeRepository.saveProjectWithAssetDeletions(newProject, targetIds);
    } catch {
      const latest = get().project;
      if (
        hadAutoSaveTimer &&
        projectLoadGeneration === generation &&
        latest !== null &&
        latest.editorSettings?.autoSave !== false &&
        autoSaveTimer === null
      ) {
        scheduleAutoSave(latest, () => get().saveProject());
      }
      return { ok: false, reason: 'storage_error' };
    }

    if (projectLoadGeneration !== generation) {
      return { ok: false, reason: 'project_changed' };
    }

    useDiagnosticsStore.getState().clearStorageDiagnostics();

    const latest = get().project;
    if (!latest) {
      return { ok: false, reason: 'project_changed' };
    }

    if (latest === before) {
      set({
        project: newProject,
        lastSavedProject: newProject,
        isDirty: false,
        dirtyFileIds: [],
      });
      return { ok: true };
    }

    set({
      project: buildProjectWithoutAssets(latest, deletedIdSet),
      lastSavedProject: newProject,
      isDirty: true,
    });
    return { ok: true };
  }

  set({
    project: newProject,
    isDirty: true,
  });
  return { ok: true };
}

function enqueueAssetDelete(
  set: (partial: Partial<ProjectStoreState>) => void,
  get: () => ProjectStoreState,
  selectIds: (project: Project) => readonly string[],
): Promise<DeleteAssetsResult> {
  const generationAtCall = projectLoadGeneration;

  const run = (): Promise<DeleteAssetsResult> =>
    executeAssetDelete(set, get, selectIds, generationAtCall);

  const resultPromise = assetDeleteQueue.then(run, run);
  assetDeleteQueue = resultPromise.then(
    () => undefined,
    () => undefined,
  );
  return resultPromise;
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
      lastSavedProject: project,
      isDirty: false,
      dirtyFileIds: [],
      isSaving: false,
      assetUsage: null,
      assetUsageStale: true,
    });
    useDiagnosticsStore.getState().clearDiagnostics();
    useRouteMapStore.getState().reset();
  },

  setProject: project => {
    clearAutoSaveTimer();
    projectLoadGeneration += 1;
    set({
      project,
      lastSavedProject: project,
      isDirty: false,
      dirtyFileIds: [],
      isSaving: false,
      assetUsage: null,
      assetUsageStale: true,
    });
    useDiagnosticsStore.getState().clearDiagnostics();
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
    if (!existingFile || existingFile.content === content) return;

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
    scheduleAutoSave(currentProject, () => get().saveProject());
  },

  saveProject: async repo => {
    clearAutoSaveTimer();
    const currentProject = get().project;
    if (!currentProject) return false;

    const repository = repo ?? activeRepository;
    const snapshottedDirtyIds = [...get().dirtyFileIds];
    const generationAtSave = projectLoadGeneration;

    set({ isSaving: true });

    try {
      if (repository) {
        await repository.updateProject(currentProject);
      }

      // A project loaded during the save already reset the dirty state.
      if (projectLoadGeneration !== generationAtSave) return true;

      if (repository) {
        useDiagnosticsStore.getState().clearStorageDiagnostics();
      }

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
        lastSavedProject: currentProject,
        dirtyFileIds: remainingDirtyIds,
        isDirty: remainingDirtyIds.length > 0 || latestProject !== currentProject,
      });
      return true;
    } catch (error) {
      // Only retain dirty state if no newer project was loaded while the save was in flight.
      // The save diagnostic belongs to that project too, so skip it after a switch.
      if (projectLoadGeneration === generationAtSave) {
        set({ isDirty: true });
        const errorMessage = error instanceof Error ? error.message : 'Failed to save project';
        useDiagnosticsStore.getState().addRuntimeDiagnostic({
          id: `diag-save-${Date.now()}`,
          code: 'E_STORAGE_SAVE',
          message: `Storage Save Failed: ${errorMessage}`,
          severity: 'error',
          category: 'runtime',
          timestamp: Date.now(),
        });
      }
      useToastStore.getState().show({
        variant: 'error',
        message: 'Failed to save project.',
      });
      return false;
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

    if (currentProject.files.length <= 1) {
      return;
    }

    // Chặn xoá file entry (xác định qua resolveEntryFileId)
    const entryFileId = resolveEntryFileId(currentProject, useSceneIndexStore.getState().index);
    if (entryFileId !== null && fileId === entryFileId) {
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

  revertFile: fileId => {
    const currentProject = get().project;
    if (!currentProject) return;

    const lastSaved = get().lastSavedProject;
    const savedFile = lastSaved?.files.find(f => f.id === fileId);
    const savedNameLower = savedFile?.name.toLowerCase();
    const isSavedNameTaken =
      savedNameLower !== undefined &&
      currentProject.files.some(f => f.id !== fileId && f.name.toLowerCase() === savedNameLower);

    const updatedFiles = savedFile
      ? currentProject.files.map(f =>
          f.id === fileId
            ? { ...f, name: isSavedNameTaken ? f.name : savedFile.name, content: savedFile.content }
            : f,
        )
      : currentProject.files.filter(f => f.id !== fileId);

    const remainingDirtyIds = get().dirtyFileIds.filter(id => id !== fileId);
    const updatedProject: Project = {
      ...currentProject,
      files: updatedFiles,
      updatedAt: Date.now(),
    };

    const hasDeletedSavedFile =
      lastSaved !== null && lastSaved.files.some(sf => !updatedFiles.some(uf => uf.id === sf.id));

    const nextIsDirty =
      remainingDirtyIds.length > 0 ||
      hasDeletedSavedFile ||
      (lastSaved !== null && hasProjectChangesOutsideFiles(updatedProject, lastSaved));

    if (!nextIsDirty) {
      clearAutoSaveTimer();
    }

    set({
      project: updatedProject,
      dirtyFileIds: remainingDirtyIds,
      isDirty: nextIsDirty,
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
    const initialProject = get().project;
    if (!initialProject) return;

    let storageUrl = asset.storageUrl;
    if (blob) {
      if (activeRepository) {
        await activeRepository.saveAssetBlob(initialProject.id, asset.id, blob);
      }
      if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
        storageUrl = URL.createObjectURL(blob);
      }
    }

    const latestProject = get().project;
    if (!latestProject || latestProject.id !== initialProject.id) return;

    const assetToSave = { ...asset, storageUrl };

    const index = latestProject.assets.findIndex(a => a.id === asset.id);
    const updated = [...latestProject.assets];
    if (index >= 0) {
      updated[index] = assetToSave;
    } else {
      updated.push(assetToSave);
    }

    set({
      project: {
        ...latestProject,
        assets: updated,
        updatedAt: Date.now(),
      },
      isDirty: true,
    });
  },

  deleteAsset: assetId => enqueueAssetDelete(set, get, () => [assetId]),

  renameAsset: async (oldId, newId) => {
    const currentProject = get().project;
    const target = currentProject?.assets.find(a => a.id === oldId);
    if (!currentProject || !target) {
      return { ok: false, reason: 'not_found' };
    }

    const { assetUsage, assetUsageStale } = get();
    if (!assetUsage || assetUsageStale) {
      return { ok: false, reason: 'stale_index' };
    }

    const idError = validateAssetId(newId, target.category, currentProject.assets, oldId);
    if (idError !== null) {
      return { ok: false, reason: idError };
    }

    const refs = assetUsage.exactById.get(oldId) ?? [];
    const edits: ScriptTextEdit[] = [];
    for (const ref of refs) {
      if (!ref.loc || ref.loc.col === undefined || ref.loc.endCol === undefined) {
        continue;
      }
      edits.push({
        fileId: ref.loc.fileId,
        line: ref.loc.line,
        col: ref.loc.col,
        endCol: ref.loc.endCol,
        text: newId,
      });
    }

    return applyAndSaveAssetRenames(set, get, currentProject, edits, [{ from: oldId, to: newId }]);
  },

  renameSprite: async (oldName, newName) => {
    const currentProject = get().project;
    if (!currentProject) {
      return { ok: false, reason: 'not_found' };
    }

    const matchedSprites = currentProject.assets.filter(
      a => a.category === 'sprite' && parseAssetId(a.id).sprite === oldName,
    );
    if (matchedSprites.length === 0) {
      return { ok: false, reason: 'not_found' };
    }

    const { assetUsage, assetUsageStale } = get();
    if (!assetUsage || assetUsageStale) {
      return { ok: false, reason: 'stale_index' };
    }

    const remainingAssets = currentProject.assets.filter(
      a => !(a.category === 'sprite' && parseAssetId(a.id).sprite === oldName),
    );

    const nameError = validateAssetId(newName, 'background', []);
    if (nameError !== null) {
      return { ok: false, reason: nameError };
    }

    const renames: Array<{ from: string; to: string }> = [];
    for (const spriteAsset of matchedSprites) {
      const { variant } = parseAssetId(spriteAsset.id);
      const newId = variant !== undefined ? `${newName}.${variant}` : newName;
      const idError = validateAssetId(newId, 'sprite', remainingAssets);
      if (idError !== null) {
        return { ok: false, reason: idError };
      }
      renames.push({ from: spriteAsset.id, to: newId });
    }

    const refs = assetUsage.bySprite.get(oldName) ?? [];
    const edits: ScriptTextEdit[] = [];
    for (const ref of refs) {
      if (!ref.loc || ref.loc.col === undefined) {
        continue;
      }
      edits.push({
        fileId: ref.loc.fileId,
        line: ref.loc.line,
        col: ref.loc.col,
        endCol: ref.loc.col + oldName.length,
        text: newName,
      });
    }

    return applyAndSaveAssetRenames(set, get, currentProject, edits, renames);
  },

  deleteSprite: name =>
    enqueueAssetDelete(set, get, project =>
      project.assets
        .filter(a => a.category === 'sprite' && parseAssetId(a.id).sprite === name)
        .map(a => a.id),
    ),

  deleteAssets: ids => enqueueAssetDelete(set, get, () => ids),

  setAssetsCategory: (ids, category) => {
    const currentProject = get().project;
    if (!currentProject) return;

    const idSet = new Set(ids);
    if (!currentProject.assets.some(a => idSet.has(a.id))) return;

    const updatedAssets = currentProject.assets.map(a =>
      idSet.has(a.id) ? { ...a, category } : a,
    );

    set({
      project: {
        ...currentProject,
        assets: updatedAssets,
        updatedAt: Date.now(),
      },
      isDirty: true,
    });
  },

  clearProject: () => {
    clearAutoSaveTimer();
    projectLoadGeneration += 1;
    set({
      ...initialProjectState,
      dirtyFileIds: [],
    });
    useDiagnosticsStore.getState().clearDiagnostics();
    useRouteMapStore.getState().reset();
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
