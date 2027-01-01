// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi, type Mock } from 'vitest';
import { renderHook, act, cleanup } from '@testing-library/react';
import type {
  DraftSnapshot,
  DraftSnapshotRepository,
  Project,
  ProjectRepository,
} from '../../src/core/contracts/repository';
import { useDraftSnapshot } from '../../src/hooks/useDraftSnapshot';
import { useProjectStore } from '../../src/core/stores/projectStore';
import { useDiagnosticsStore } from '../../src/core/stores/diagnosticsStore';
import { DRAFT_SNAPSHOT_DEBOUNCE_MS } from '../../src/core/services/draftSnapshot';
import { setupTestStore } from '../testStoreHelpers';

// Spec: docs/tasks/TASK-emergency-draft-snapshot.md (Phase 2, AC-01..AC-05, AC-11, TC-08..TC-13)

const PROJECT_ID = 'proj-draft';

interface MockDraftRepository extends DraftSnapshotRepository {
  getSnapshot: Mock<(projectId: string) => Promise<DraftSnapshot | null>>;
  saveSnapshot: Mock<(snapshot: DraftSnapshot) => Promise<void>>;
  deleteSnapshot: Mock<(projectId: string) => Promise<void>>;
}

function createDraftRepository(): MockDraftRepository {
  return {
    getSnapshot: vi
      .fn<(projectId: string) => Promise<DraftSnapshot | null>>()
      .mockResolvedValue(null),
    saveSnapshot: vi.fn<(snapshot: DraftSnapshot) => Promise<void>>().mockResolvedValue(undefined),
    deleteSnapshot: vi.fn<(projectId: string) => Promise<void>>().mockResolvedValue(undefined),
  };
}

function createProjectRepository(): ProjectRepository {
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

function createProject(editorSettings: Project['editorSettings']): Project {
  const project: Project = {
    id: PROJECT_ID,
    title: 'Draft Project',
    version: 1,
    ownerId: 'user-1',
    defaultLanguage: 'en',
    entryScene: 'start',
    updatedAt: 1_000,
    files: [
      {
        id: 'file-main',
        name: 'main.vns',
        content: 'scene start:\n  "Saved"',
        order: 1,
        version: 1,
      },
    ],
    variables: [],
    assets: [],
    uiScreens: [],
    customScripts: [],
  };
  if (editorSettings) {
    project.editorSettings = editorSettings;
  }
  return project;
}

const MANUAL_SAVE: Project['editorSettings'] = { autoSave: false, autoSaveDebounceMs: 1000 };

function loadProject(project: Project, repo: ProjectRepository): void {
  act(() => {
    useProjectStore.getState().initProject(project, repo);
  });
}

function edit(content: string): void {
  act(() => {
    useProjectStore.getState().updateFileContent('file-main', content);
  });
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function firstSavedSnapshot(repo: MockDraftRepository): DraftSnapshot {
  const call = repo.saveSnapshot.mock.calls[0];
  if (!call) {
    throw new Error('saveSnapshot was not called');
  }
  return call[0];
}

describe('useDraftSnapshot', () => {
  let draftRepo: MockDraftRepository;
  let projectRepo: ProjectRepository;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
    setupTestStore();
    draftRepo = createDraftRepository();
    projectRepo = createProjectRepository();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.useRealTimers();
    setupTestStore();
  });

  it('TC-08: debounces consecutive edits into a single saveSnapshot with the latest content', async () => {
    loadProject(createProject(MANUAL_SAVE), projectRepo);
    renderHook(() => useDraftSnapshot(draftRepo));

    edit('edit 1');
    await advance(300);
    edit('edit 2');
    await advance(300);
    edit('edit 3');

    await advance(DRAFT_SNAPSHOT_DEBOUNCE_MS - 1);
    expect(draftRepo.saveSnapshot).not.toHaveBeenCalled();

    await advance(1);
    expect(draftRepo.saveSnapshot).toHaveBeenCalledTimes(1);

    const snapshot = firstSavedSnapshot(draftRepo);
    const storeProject = useProjectStore.getState().project;
    expect(snapshot.projectId).toBe(PROJECT_ID);
    expect(snapshot.files).toEqual(storeProject?.files);
    expect(snapshot.files[0]?.content).toBe('edit 3');
    expect(snapshot.projectUpdatedAt).toBe(storeProject?.updatedAt);

    await advance(5_000);
    expect(draftRepo.saveSnapshot).toHaveBeenCalledTimes(1);
  });

  it('TC-09: does not save a snapshot when autoSave is true', async () => {
    loadProject(createProject({ autoSave: true, autoSaveDebounceMs: 1000 }), projectRepo);
    renderHook(() => useDraftSnapshot(draftRepo));

    edit('auto-saved edit');
    await advance(DRAFT_SNAPSHOT_DEBOUNCE_MS * 5);

    expect(draftRepo.saveSnapshot).not.toHaveBeenCalled();
  });

  it('TC-09: does not save a snapshot when editorSettings is absent', async () => {
    loadProject(createProject(undefined), projectRepo);
    renderHook(() => useDraftSnapshot(draftRepo));

    edit('default-settings edit');
    await advance(DRAFT_SNAPSHOT_DEBOUNCE_MS * 5);

    expect(draftRepo.saveSnapshot).not.toHaveBeenCalled();
  });

  it('TC-10: a successful save before the debounce deletes the draft and cancels the pending write', async () => {
    loadProject(createProject(MANUAL_SAVE), projectRepo);
    renderHook(() => useDraftSnapshot(draftRepo));

    edit('edit before save');
    await advance(300);

    await act(async () => {
      await useProjectStore.getState().saveProject();
    });
    expect(useProjectStore.getState().isDirty).toBe(false);
    expect(draftRepo.deleteSnapshot).toHaveBeenCalledWith(PROJECT_ID);

    await advance(DRAFT_SNAPSHOT_DEBOUNCE_MS * 3);
    expect(draftRepo.saveSnapshot).not.toHaveBeenCalled();
  });

  it('TC-10: discarding changes ("Don\'t Save") deletes the draft', async () => {
    loadProject(createProject(MANUAL_SAVE), projectRepo);
    renderHook(() => useDraftSnapshot(draftRepo));

    edit('edit to discard');
    act(() => {
      useProjectStore.setState({ isDirty: false, dirtyFileIds: [] });
    });

    expect(draftRepo.deleteSnapshot).toHaveBeenCalledWith(PROJECT_ID);

    await advance(DRAFT_SNAPSHOT_DEBOUNCE_MS * 3);
    expect(draftRepo.saveSnapshot).not.toHaveBeenCalled();
  });

  it('TC-11: a failed save keeps the draft and still writes it after the debounce', async () => {
    const failingRepo = createProjectRepository();
    failingRepo.updateProject = vi.fn().mockRejectedValue(new Error('disk full'));
    loadProject(createProject(MANUAL_SAVE), failingRepo);
    renderHook(() => useDraftSnapshot(draftRepo));

    edit('edit before failed save');
    await act(async () => {
      await useProjectStore.getState().saveProject();
    });
    expect(useProjectStore.getState().isDirty).toBe(true);
    expect(draftRepo.deleteSnapshot).not.toHaveBeenCalled();

    await advance(DRAFT_SNAPSHOT_DEBOUNCE_MS);
    expect(draftRepo.saveSnapshot).toHaveBeenCalledTimes(1);
    expect(firstSavedSnapshot(draftRepo).files[0]?.content).toBe('edit before failed save');
    expect(draftRepo.deleteSnapshot).not.toHaveBeenCalled();
  });

  it('TC-12: unmounting during the debounce cancels the pending write', async () => {
    loadProject(createProject(MANUAL_SAVE), projectRepo);
    const { unmount } = renderHook(() => useDraftSnapshot(draftRepo));

    edit('edit before unmount');
    await advance(500);
    unmount();

    await advance(DRAFT_SNAPSHOT_DEBOUNCE_MS * 3);
    expect(draftRepo.saveSnapshot).not.toHaveBeenCalled();

    // No subscription remains after unmount
    edit('edit after unmount');
    await advance(DRAFT_SNAPSHOT_DEBOUNCE_MS * 3);
    expect(draftRepo.saveSnapshot).not.toHaveBeenCalled();
  });

  it('TC-12: an undefined repository does nothing and does not throw', async () => {
    loadProject(createProject(MANUAL_SAVE), projectRepo);
    const { unmount } = renderHook(() => useDraftSnapshot(undefined));

    edit('edit without draft repository');
    await advance(DRAFT_SNAPSHOT_DEBOUNCE_MS * 3);
    act(() => {
      useProjectStore.setState({ isDirty: false, dirtyFileIds: [] });
    });
    await advance(DRAFT_SNAPSHOT_DEBOUNCE_MS);

    expect(useProjectStore.getState().project?.files[0]?.content).toBe(
      'edit without draft repository',
    );
    expect(() => unmount()).not.toThrow();
  });

  // Spec: docs/tasks/TASK-draft-snapshot-fixes.md (Phase 1, AC-01, TC-01)
  it('TC-01: initProject with the saved copy of the same project id does not delete the draft', async () => {
    loadProject(createProject(MANUAL_SAVE), projectRepo);
    renderHook(() => useDraftSnapshot(draftRepo));

    edit('unsaved edit');
    expect(useProjectStore.getState().isDirty).toBe(true);

    // Re-opening the Studio reloads the saved project (a new object with the same id)
    loadProject(createProject(MANUAL_SAVE), projectRepo);
    expect(useProjectStore.getState().isDirty).toBe(false);

    await advance(DRAFT_SNAPSHOT_DEBOUNCE_MS * 3);
    expect(draftRepo.deleteSnapshot).not.toHaveBeenCalled();
  });

  it('TC-01: setProject with a new object of the same project id does not delete the draft', async () => {
    loadProject(createProject(MANUAL_SAVE), projectRepo);
    renderHook(() => useDraftSnapshot(draftRepo));

    edit('unsaved edit');
    expect(useProjectStore.getState().isDirty).toBe(true);

    act(() => {
      useProjectStore.getState().setProject(createProject(MANUAL_SAVE));
    });
    expect(useProjectStore.getState().isDirty).toBe(false);

    await advance(DRAFT_SNAPSHOT_DEBOUNCE_MS * 3);
    expect(draftRepo.deleteSnapshot).not.toHaveBeenCalled();
  });

  it('TC-01: a successful saveProject (same project object) still deletes the draft', async () => {
    loadProject(createProject(MANUAL_SAVE), projectRepo);
    renderHook(() => useDraftSnapshot(draftRepo));

    edit('edit then save');
    const projectBeforeSave = useProjectStore.getState().project;
    await act(async () => {
      await useProjectStore.getState().saveProject();
    });

    expect(useProjectStore.getState().project).toBe(projectBeforeSave);
    expect(useProjectStore.getState().isDirty).toBe(false);
    expect(draftRepo.deleteSnapshot).toHaveBeenCalledWith(PROJECT_ID);
  });

  it('TC-01: "Don\'t Save" (only isDirty/dirtyFileIds change) still deletes the draft', () => {
    loadProject(createProject(MANUAL_SAVE), projectRepo);
    renderHook(() => useDraftSnapshot(draftRepo));

    edit('edit to discard');
    act(() => {
      useProjectStore.setState({ isDirty: false, dirtyFileIds: [] });
    });

    expect(draftRepo.deleteSnapshot).toHaveBeenCalledWith(PROJECT_ID);
  });

  // Spec: docs/tasks/TASK-editor-ui-redesign.md (Pha 6a, AC-14, TC-14(h) phần draft)
  it("TC-14(h): Don't Save (revertFile) that clears every dirty change deletes the draft of that project", async () => {
    loadProject(createProject(MANUAL_SAVE), projectRepo);
    renderHook(() => useDraftSnapshot(draftRepo));

    edit('edit to discard');
    expect(useProjectStore.getState().isDirty).toBe(true);

    act(() => {
      useProjectStore.getState().revertFile('file-main');
    });

    expect(useProjectStore.getState().isDirty).toBe(false);
    expect(draftRepo.deleteSnapshot).toHaveBeenCalledTimes(1);
    expect(draftRepo.deleteSnapshot).toHaveBeenCalledWith(PROJECT_ID);

    await advance(DRAFT_SNAPSHOT_DEBOUNCE_MS * 3);
    expect(draftRepo.saveSnapshot).not.toHaveBeenCalled();
  });

  it("TC-14(h): Don't Save (revertFile) that leaves another file dirty keeps the draft", async () => {
    const project = createProject(MANUAL_SAVE);
    project.files.push({
      id: 'file-ch1',
      name: 'chapter1.vns',
      content: 'scene ch1:\n  "Saved"',
      order: 2,
      version: 1,
    });
    loadProject(project, projectRepo);
    renderHook(() => useDraftSnapshot(draftRepo));

    edit('main edit to discard');
    act(() => {
      useProjectStore.getState().updateFileContent('file-ch1', 'ch1 edit to keep');
    });

    act(() => {
      useProjectStore.getState().revertFile('file-main');
    });

    expect(useProjectStore.getState().isDirty).toBe(true);
    expect(useProjectStore.getState().dirtyFileIds).toEqual(['file-ch1']);
    expect(draftRepo.deleteSnapshot).not.toHaveBeenCalled();

    await advance(DRAFT_SNAPSHOT_DEBOUNCE_MS);
    expect(draftRepo.deleteSnapshot).not.toHaveBeenCalled();
  });

  describe('TC-13: repository failures are swallowed', () => {
    let unhandled: unknown[];
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason);
    };

    beforeEach(() => {
      unhandled = [];
      process.on('unhandledRejection', onUnhandled);
    });

    afterEach(() => {
      process.off('unhandledRejection', onUnhandled);
    });

    it('TC-13: saveSnapshot rejecting causes no unhandled rejection or diagnostic, and the store stays usable', async () => {
      draftRepo.saveSnapshot.mockRejectedValue(new Error('quota exceeded'));
      loadProject(createProject(MANUAL_SAVE), projectRepo);
      renderHook(() => useDraftSnapshot(draftRepo));

      edit('first edit');
      await advance(DRAFT_SNAPSHOT_DEBOUNCE_MS);
      expect(draftRepo.saveSnapshot).toHaveBeenCalledTimes(1);

      // Let any rejection surface to the process
      await act(async () => {
        await vi.runAllTimersAsync();
      });

      expect(unhandled).toEqual([]);
      expect(useDiagnosticsStore.getState().runtimeDiagnostics).toEqual([]);

      edit('second edit');
      expect(useProjectStore.getState().project?.files[0]?.content).toBe('second edit');
      expect(useProjectStore.getState().isDirty).toBe(true);

      await advance(DRAFT_SNAPSHOT_DEBOUNCE_MS);
      expect(draftRepo.saveSnapshot).toHaveBeenCalledTimes(2);
      expect(unhandled).toEqual([]);
    });

    it('TC-13: deleteSnapshot rejecting causes no unhandled rejection or diagnostic, and the store stays usable', async () => {
      draftRepo.deleteSnapshot.mockRejectedValue(new Error('db closed'));
      loadProject(createProject(MANUAL_SAVE), projectRepo);
      renderHook(() => useDraftSnapshot(draftRepo));

      edit('edit then save');
      await act(async () => {
        await useProjectStore.getState().saveProject();
      });
      expect(draftRepo.deleteSnapshot).toHaveBeenCalledWith(PROJECT_ID);

      await act(async () => {
        await vi.runAllTimersAsync();
      });

      expect(unhandled).toEqual([]);
      expect(useDiagnosticsStore.getState().runtimeDiagnostics).toEqual([]);
      expect(useProjectStore.getState().isDirty).toBe(false);

      edit('edit after failed delete');
      expect(useProjectStore.getState().isDirty).toBe(true);
      await advance(DRAFT_SNAPSHOT_DEBOUNCE_MS);
      expect(draftRepo.saveSnapshot).toHaveBeenCalledTimes(1);
      expect(unhandled).toEqual([]);
    });
  });

  describe('DR-01: Auto-save failed save writes emergency snapshot immediately', () => {
    it('DR-01: saves a snapshot immediately without debounce when Auto-save saveProject fails and project remains dirty', async () => {
      const failingRepo = createProjectRepository();
      failingRepo.updateProject = vi.fn().mockRejectedValue(new Error('disk full'));
      loadProject(createProject({ autoSave: true, autoSaveDebounceMs: 1000 }), failingRepo);
      renderHook(() => useDraftSnapshot(draftRepo));

      edit('auto-save edit before failed save');
      expect(draftRepo.saveSnapshot).not.toHaveBeenCalled();

      await act(async () => {
        await useProjectStore.getState().saveProject();
      });

      expect(useProjectStore.getState().isDirty).toBe(true);
      expect(draftRepo.saveSnapshot).toHaveBeenCalledTimes(1);
      expect(draftRepo.deleteSnapshot).not.toHaveBeenCalled();

      const snapshot = firstSavedSnapshot(draftRepo);
      const storeProject = useProjectStore.getState().project;
      expect(snapshot.projectId).toBe(PROJECT_ID);
      expect(snapshot.files).toEqual(storeProject?.files);
      expect(snapshot.files[0]?.content).toBe('auto-save edit before failed save');
      expect(snapshot.projectUpdatedAt).toBe(storeProject?.updatedAt);
    });

    it('DR-01: does not save a snapshot and deletes draft when Auto-save saveProject succeeds cleanly', async () => {
      loadProject(createProject({ autoSave: true, autoSaveDebounceMs: 1000 }), projectRepo);
      renderHook(() => useDraftSnapshot(draftRepo));

      edit('auto-save edit before clean save');
      await act(async () => {
        await useProjectStore.getState().saveProject();
      });

      expect(useProjectStore.getState().isDirty).toBe(false);
      expect(draftRepo.saveSnapshot).not.toHaveBeenCalled();
      expect(draftRepo.deleteSnapshot).toHaveBeenCalledTimes(1);
      expect(draftRepo.deleteSnapshot).toHaveBeenCalledWith(PROJECT_ID);
    });
  });
});
