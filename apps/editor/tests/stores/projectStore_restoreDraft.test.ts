import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { ScriptFile } from '@vn-engine/shared-types';
import type { Project, ProjectRepository } from '../../src/core/contracts/repository';
import { useProjectStore } from '../../src/core/stores/projectStore';
import { setupTestStore } from '../testStoreHelpers';

// Spec: docs/tasks/TASK-emergency-draft-snapshot.md (Phase 2, AC-09, TC-07)

const SAVED_UPDATED_AT = 1_000;
const NOW = 50_000;

function createSavedProject(): Project {
  return {
    id: 'proj-draft',
    title: 'Draft Project',
    version: 1,
    ownerId: 'user-1',
    defaultLanguage: 'en',
    entryScene: 'start',
    updatedAt: SAVED_UPDATED_AT,
    editorSettings: {
      autoSave: true,
      autoSaveDebounceMs: 500,
    },
    files: [
      {
        id: 'file-main',
        name: 'main.vns',
        content: 'scene start:\n  "Saved"',
        order: 1,
        version: 1,
      },
      { id: 'file-same', name: 'same.vns', content: 'scene same:\n  "Same"', order: 2, version: 1 },
      { id: 'file-rename', name: 'old.vns', content: 'scene old:\n  "Old"', order: 3, version: 1 },
    ],
    variables: [],
    assets: [],
    uiScreens: [],
    customScripts: [],
  };
}

function createDraftFiles(): ScriptFile[] {
  return [
    // content changed
    { id: 'file-main', name: 'main.vns', content: 'scene start:\n  "Draft"', order: 1, version: 3 },
    // identical name/content (version/order differ only)
    { id: 'file-same', name: 'same.vns', content: 'scene same:\n  "Same"', order: 5, version: 9 },
    // renamed
    { id: 'file-rename', name: 'new.vns', content: 'scene old:\n  "Old"', order: 3, version: 2 },
    // new file
    { id: 'file-new', name: 'extra.vns', content: 'scene extra:\n  "New"', order: 4, version: 1 },
  ];
}

function createMockRepository(): ProjectRepository {
  return {
    listProjects: vi.fn().mockResolvedValue([]),
    getProject: vi.fn().mockResolvedValue(null),
    createProject: vi.fn(),
    updateProject: vi.fn().mockResolvedValue(undefined),
    deleteProject: vi.fn().mockResolvedValue(undefined),
    duplicateProject: vi.fn(),
    getStorageUsage: vi.fn().mockResolvedValue({ usedBytes: 0, quotaBytes: 1000000 }),
    getAssetBlob: vi.fn().mockResolvedValue(new Blob(['test'], { type: 'image/png' })),
    saveAssetBlob: vi.fn().mockResolvedValue(undefined),
    saveProjectWithAssetDeletions: vi.fn().mockResolvedValue(undefined),
    createProjectWithAssets: vi.fn().mockResolvedValue(undefined),
    saveProjectWithAssetRenames: vi.fn().mockResolvedValue(undefined),
  };
}

describe('projectStore.restoreDraftFiles', () => {
  let mockRepo: ProjectRepository;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    mockRepo = createMockRepository();
    setupTestStore();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    setupTestStore();
  });

  it('TC-07: replaces files with copies of the draft and marks the store dirty', () => {
    useProjectStore.getState().initProject(createSavedProject(), mockRepo);
    const draftFiles = createDraftFiles();

    useProjectStore.getState().restoreDraftFiles(draftFiles);

    const state = useProjectStore.getState();
    expect(state.project).not.toBeNull();
    const files = state.project?.files ?? [];
    expect(files).toEqual(draftFiles);
    expect(files).not.toBe(draftFiles);
    files.forEach((file, index) => {
      expect(file).not.toBe(draftFiles[index]);
    });

    // Mutating the input afterwards must not leak into the store
    const firstDraft = draftFiles[0];
    expect(firstDraft).toBeDefined();
    if (firstDraft) firstDraft.content = 'mutated after restore';
    expect(useProjectStore.getState().project?.files[0]?.content).toBe('scene start:\n  "Draft"');

    expect(state.isDirty).toBe(true);
  });

  it('TC-07: computes dirtyFileIds as new or name/content-changed files versus the replaced files', () => {
    useProjectStore.getState().initProject(createSavedProject(), mockRepo);

    useProjectStore.getState().restoreDraftFiles(createDraftFiles());

    const { dirtyFileIds } = useProjectStore.getState();
    expect([...dirtyFileIds].sort()).toEqual(['file-main', 'file-new', 'file-rename']);
    expect(dirtyFileIds).not.toContain('file-same');
  });

  it('TC-07: bumps project.updatedAt to the current time', () => {
    useProjectStore.getState().initProject(createSavedProject(), mockRepo);

    useProjectStore.getState().restoreDraftFiles(createDraftFiles());

    const updatedAt = useProjectStore.getState().project?.updatedAt ?? 0;
    expect(updatedAt).toBeGreaterThan(SAVED_UPDATED_AT);
    expect(updatedAt).toBe(NOW);
  });

  it('TC-07: does not call repository.updateProject, even after auto-save timers elapse', async () => {
    useProjectStore.getState().initProject(createSavedProject(), mockRepo);

    useProjectStore.getState().restoreDraftFiles(createDraftFiles());
    await vi.advanceTimersByTimeAsync(10_000);
    await vi.runAllTimersAsync();

    expect(mockRepo.updateProject).not.toHaveBeenCalled();
    expect(useProjectStore.getState().isDirty).toBe(true);
  });

  it('TC-07: leaves state unchanged when no project is loaded', () => {
    const before = useProjectStore.getState();
    expect(before.project).toBeNull();

    useProjectStore.getState().restoreDraftFiles(createDraftFiles());

    const after = useProjectStore.getState();
    expect(after.project).toBeNull();
    expect(after.isDirty).toBe(false);
    expect(after.dirtyFileIds).toEqual([]);
    expect(after.isSaving).toBe(false);
  });
});
