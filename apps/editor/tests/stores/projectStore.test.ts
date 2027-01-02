import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import type { EngineDiagnostic } from '@vn-engine/shared-types';
import type { Project, ProjectRepository } from '../../src/core/contracts/repository';
import { useProjectStore } from '../../src/core/stores/projectStore';
import { useDiagnosticsStore } from '../../src/core/stores/diagnosticsStore';
import { useSceneIndexStore, initialSceneIndexState } from '../../src/core/stores/sceneIndexStore';
import { setupTestStore } from '../testStoreHelpers';

function createMockProject(): Project {
  return {
    id: 'proj-123',
    title: 'Test Project',
    description: 'A test project description',
    version: 1,
    ownerId: 'user-1',
    defaultLanguage: 'en',
    entryScene: 'start',
    updatedAt: Date.now(),
    displaySettings: {
      width: 1920,
      height: 1080,
      orientation: 'landscape',
      lockAspectRatio: true,
    },
    gameplaySettings: {
      unmetChoiceDisplay: 'disabled',
      textSpeed: 40,
      autoForwardDelay: 2000,
      defaultVolumes: {
        master: 1,
        bgm: 0.8,
        sfx: 0.8,
        voice: 1,
      },
    },
    editorSettings: {
      autoSave: true,
      autoSaveDebounceMs: 500,
    },
    files: [
      {
        id: 'file-main',
        name: 'main.vns',
        content: 'scene start:\n  say "Hello world!"',
        order: 1,
        version: 1,
      },
      {
        id: 'file-ch1',
        name: 'chapter1.vns',
        content: 'scene ch1:\n  say "Chapter 1"',
        order: 2,
        version: 1,
      },
    ],
    variables: [],
    assets: [
      {
        id: 'bg-room',
        category: 'background',
        ext: 'png',
        storageUrl: '/assets/room.png',
        sizeBytes: 1024,
      },
    ],
    uiScreens: [],
    customScripts: [],
  };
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

describe('projectStore', () => {
  let mockRepo: ProjectRepository;

  beforeEach(() => {
    vi.useFakeTimers();
    mockRepo = createMockRepository();
    setupTestStore();
    useSceneIndexStore.setState({ ...initialSceneIndexState });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('initializes project, repository, and dirty state via initProject', () => {
    const project = createMockProject();
    useProjectStore.getState().initProject(project, mockRepo);

    const state = useProjectStore.getState();
    expect(state.project).toEqual(project);
    expect(state.isDirty).toBe(false);
    expect(state.dirtyFileIds).toEqual([]);
    expect(state.isSaving).toBe(false);
  });

  it('updates file content, increments version, tracks dirtyFileIds and flags isDirty', () => {
    const project = createMockProject();
    useProjectStore.getState().initProject(project, mockRepo);

    useProjectStore.getState().updateFileContent('file-main', 'scene start:\n  say "Updated"');

    const state = useProjectStore.getState();
    expect(state.isDirty).toBe(true);
    expect(state.dirtyFileIds).toContain('file-main');

    const updatedFile = state.project?.files.find(f => f.id === 'file-main');
    expect(updatedFile?.content).toBe('scene start:\n  say "Updated"');
    expect(updatedFile?.version).toBe(2);
  });

  it('skips the store update when updateFileContent receives the content already stored', async () => {
    const project = createMockProject();
    useProjectStore.getState().initProject(project, mockRepo);
    const before = useProjectStore.getState();
    const storedContent = before.project?.files.find(f => f.id === 'file-main')?.content ?? '';
    const listener = vi.fn();
    const unsubscribe = useProjectStore.subscribe(listener);

    useProjectStore.getState().updateFileContent('file-main', storedContent);
    unsubscribe();

    expect(listener).not.toHaveBeenCalled();
    expect(useProjectStore.getState().project).toBe(before.project);
    expect(useProjectStore.getState().isDirty).toBe(false);
    await vi.advanceTimersByTimeAsync(2000);
    expect(mockRepo.updateProject).not.toHaveBeenCalled();
  });

  it('triggers debounced auto-save upon updateFileContent when autoSave is enabled', async () => {
    const project = createMockProject();
    useProjectStore.getState().initProject(project, mockRepo);

    useProjectStore.getState().updateFileContent('file-main', 'content edit');
    expect(mockRepo.updateProject).not.toHaveBeenCalled();

    // Fast-forward past the 500ms autoSaveDebounceMs
    await vi.advanceTimersByTimeAsync(550);

    expect(mockRepo.updateProject).toHaveBeenCalledTimes(1);
    expect(useProjectStore.getState().isDirty).toBe(false);
    expect(useProjectStore.getState().dirtyFileIds).toEqual([]);
  });

  it('prevents auto-save if editorSettings.autoSave is false', async () => {
    const project = createMockProject();
    project.editorSettings = { autoSave: false, autoSaveDebounceMs: 500 };
    useProjectStore.getState().initProject(project, mockRepo);

    useProjectStore.getState().updateFileContent('file-main', 'content edit');

    await vi.advanceTimersByTimeAsync(1000);
    expect(mockRepo.updateProject).not.toHaveBeenCalled();
    expect(useProjectStore.getState().isDirty).toBe(true);
  });

  it('creates a new file normalized to .vns and flags isDirty', () => {
    const project = createMockProject();
    useProjectStore.getState().initProject(project, mockRepo);

    useProjectStore.getState().createFile('chapter2');

    const state = useProjectStore.getState();
    expect(state.isDirty).toBe(true);
    const newFile = state.project?.files.find(f => f.name === 'chapter2.vns');
    expect(newFile).toBeDefined();
    expect(state.dirtyFileIds).toContain(newFile?.id);
  });

  it('renames file and prevents duplicate filenames', () => {
    const project = createMockProject();
    useProjectStore.getState().initProject(project, mockRepo);

    useProjectStore.getState().renameFile('file-ch1', 'prologue.vns');
    let state = useProjectStore.getState();
    expect(state.project?.files.find(f => f.id === 'file-ch1')?.name).toBe('prologue.vns');

    // Attempt renaming to existing filename should fail or keep original
    useProjectStore.getState().renameFile('file-ch1', 'main.vns');
    state = useProjectStore.getState();
    expect(state.project?.files.find(f => f.id === 'file-ch1')?.name).toBe('prologue.vns');
  });

  it('does not expose duplicateFile on project store (eliminated feature)', () => {
    const state = useProjectStore.getState() as unknown as Record<string, unknown>;
    expect(state.duplicateFile).toBeUndefined();
  });

  it('deletes file but protects the entry file (main.vns declares entry scene start) from deletion', () => {
    const project = createMockProject();
    useProjectStore.getState().initProject(project, mockRepo);
    // TASK-editor-ui-redesign AC-08 (TC-28, Pha 6a): deleteFile blocks the entry file resolved by
    // resolveEntryFileId instead of the hard-coded name 'main.vns'. entryScene 'start' has no
    // start.vns, so the entry is the file declaring scene start in the scene index.
    useSceneIndexStore.setState({
      index: {
        scenes: [
          { name: 'start', displayName: 'start', isLocal: false, fileId: 'file-main', line: 1 },
        ],
        references: [],
      },
      status: 'ready',
    });

    // Attempt to delete the entry file (main.vns)
    useProjectStore.getState().deleteFile('file-main');
    let state = useProjectStore.getState();
    expect(state.project?.files.some(f => f.id === 'file-main')).toBe(true);

    // Delete normal file
    useProjectStore.getState().deleteFile('file-ch1');
    state = useProjectStore.getState();
    expect(state.project?.files.some(f => f.id === 'file-ch1')).toBe(false);
    expect(state.isDirty).toBe(true);
  });

  it('updates project settings slices and flags isDirty', () => {
    const project = createMockProject();
    useProjectStore.getState().initProject(project, mockRepo);

    useProjectStore.getState().updateProjectMetadata({ title: 'New Title', entryScene: 'intro' });
    expect(useProjectStore.getState().project?.title).toBe('New Title');
    expect(useProjectStore.getState().project?.entryScene).toBe('intro');

    useProjectStore
      .getState()
      .updateDisplaySettings({ orientation: 'portrait', width: 1080, height: 1920 });
    expect(useProjectStore.getState().project?.displaySettings?.orientation).toBe('portrait');

    useProjectStore.getState().updateGameplaySettings({ textSpeed: 80 });
    expect(useProjectStore.getState().project?.gameplaySettings?.textSpeed).toBe(80);

    useProjectStore.getState().updateEditorSettings({ autoSaveDebounceMs: 2000 });
    expect(useProjectStore.getState().project?.editorSettings?.autoSaveDebounceMs).toBe(2000);

    expect(useProjectStore.getState().isDirty).toBe(true);
  });

  it('saves and deletes assets in asset registry and invokes repository blob methods', async () => {
    const project = createMockProject();
    useProjectStore.getState().initProject(project, mockRepo);

    const blob = new Blob(['image data'], { type: 'image/png' });
    await useProjectStore.getState().saveAsset(
      {
        id: 'bg-forest',
        category: 'background',
        ext: 'png',
        storageUrl: '/assets/forest.png',
        sizeBytes: 2048,
      },
      blob,
    );

    expect(mockRepo.saveAssetBlob).toHaveBeenCalledWith(
      useProjectStore.getState().project?.id,
      'bg-forest',
      blob,
    );
    expect(useProjectStore.getState().project?.assets.some(a => a.id === 'bg-forest')).toBe(true);

    await useProjectStore.getState().deleteAsset('bg-forest');
    expect(mockRepo.saveProjectWithAssetDeletions).toHaveBeenCalledTimes(1);
    const deleteCall = vi.mocked(mockRepo.saveProjectWithAssetDeletions).mock.calls[0];
    expect(deleteCall?.[0].id).toBe(project.id);
    // Project được ghi đã gỡ asset, các asset khác còn nguyên
    expect(deleteCall?.[0].assets.map(a => a.id)).toEqual(['bg-room']);
    expect(deleteCall?.[1]).toEqual(['bg-forest']);
    expect(useProjectStore.getState().project?.assets.some(a => a.id === 'bg-forest')).toBe(false);
  });

  it('executes snapshot-based dirty subtraction preventing in-flight keystroke erasure', async () => {
    const project = createMockProject();
    useProjectStore.getState().initProject(project, mockRepo);

    let resolveSave: () => void = () => {};
    mockRepo.updateProject = vi.fn().mockImplementation(() => {
      return new Promise<void>(resolve => {
        resolveSave = resolve;
      });
    });

    useProjectStore.getState().updateFileContent('file-main', 'v1 content');
    expect(useProjectStore.getState().dirtyFileIds).toEqual(['file-main']);

    // Initiate async save
    const savePromise = useProjectStore.getState().saveProject();
    expect(useProjectStore.getState().isSaving).toBe(true);

    // Keystroke arrives while save is in flight for chapter1
    useProjectStore.getState().updateFileContent('file-ch1', 'v1 chapter');
    expect(useProjectStore.getState().dirtyFileIds).toEqual(['file-main', 'file-ch1']);

    // Resolve the in-flight save
    resolveSave();
    await savePromise;

    const finalState = useProjectStore.getState();
    expect(finalState.isSaving).toBe(false);
    // file-main was snapshotted and subtracted, but file-ch1 remains dirty!
    expect(finalState.dirtyFileIds).toEqual(['file-ch1']);
    expect(finalState.isDirty).toBe(true);
  });

  function deferSave(): { resolve: () => void } {
    const handle = { resolve: () => {} };
    mockRepo.updateProject = vi.fn().mockImplementation(
      () =>
        new Promise<void>(resolve => {
          handle.resolve = resolve;
        }),
    );
    return handle;
  }

  it('keeps a snapshotted file dirty when it is edited again while the save is in flight', async () => {
    useProjectStore.getState().initProject(createMockProject(), mockRepo);
    const save = deferSave();

    useProjectStore.getState().updateFileContent('file-main', 'v1 content');
    const savePromise = useProjectStore.getState().saveProject();

    // Same file edited again before the save resolves: v2 is not in the saved snapshot
    useProjectStore.getState().updateFileContent('file-main', 'v2 content');

    save.resolve();
    await savePromise;

    const state = useProjectStore.getState();
    expect(state.dirtyFileIds).toEqual(['file-main']);
    expect(state.isDirty).toBe(true);
  });

  it('stays dirty when project settings change while the save is in flight', async () => {
    useProjectStore.getState().initProject(createMockProject(), mockRepo);
    const save = deferSave();

    useProjectStore.getState().updateFileContent('file-main', 'v1 content');
    const savePromise = useProjectStore.getState().saveProject();

    useProjectStore.getState().updateProjectMetadata({ title: 'Renamed during save' });

    save.resolve();
    await savePromise;

    const state = useProjectStore.getState();
    expect(state.dirtyFileIds).toEqual([]);
    expect(state.isDirty).toBe(true);
  });

  it('becomes clean when nothing changes while the save is in flight', async () => {
    useProjectStore.getState().initProject(createMockProject(), mockRepo);
    const save = deferSave();

    useProjectStore.getState().updateFileContent('file-main', 'v1 content');
    const savePromise = useProjectStore.getState().saveProject();

    save.resolve();
    await savePromise;

    const state = useProjectStore.getState();
    expect(state.dirtyFileIds).toEqual([]);
    expect(state.isDirty).toBe(false);
  });

  it('leaves a project loaded during the save clean', async () => {
    useProjectStore.getState().initProject(createMockProject(), mockRepo);
    const save = deferSave();

    useProjectStore.getState().updateFileContent('file-main', 'v1 content');
    const savePromise = useProjectStore.getState().saveProject();

    // A fresh copy is loaded (for example Studio remounts) before the save resolves
    useProjectStore.getState().setProject({ ...createMockProject(), id: 'proj-other' });

    save.resolve();
    await savePromise;

    const state = useProjectStore.getState();
    expect(state.project?.id).toBe('proj-other');
    expect(state.dirtyFileIds).toEqual([]);
    expect(state.isDirty).toBe(false);
  });

  it('handles storage rejection gracefully in saveProject without locking isSaving', async () => {
    const project = createMockProject();
    useProjectStore.getState().initProject(project, mockRepo);

    mockRepo.updateProject = vi.fn().mockRejectedValue(new Error('QuotaExceeded'));

    useProjectStore.getState().updateFileContent('file-main', 'new content');
    expect(useProjectStore.getState().isDirty).toBe(true);

    await useProjectStore.getState().saveProject();

    const state = useProjectStore.getState();
    // isSaving MUST be false via finally
    expect(state.isSaving).toBe(false);
    // Dirty files must NOT be wiped on error
    expect(state.dirtyFileIds).toContain('file-main');
    expect(state.isDirty).toBe(true);

    // Storage diagnostic should be added
    const diagState = useDiagnosticsStore.getState();
    expect(
      diagState.runtimeDiagnostics.some(
        d => d.message.includes('QuotaExceeded') || d.category === 'runtime',
      ),
    ).toBe(true);
  });

  it('PS-02: does not mark newly loaded project dirty when an earlier in-flight save fails', async () => {
    const projectA = { ...createMockProject(), id: 'proj-a' };
    useProjectStore.getState().initProject(projectA, mockRepo);

    let rejectSave: (reason?: unknown) => void = () => {};
    mockRepo.updateProject = vi.fn().mockImplementation(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectSave = reject;
        }),
    );

    useProjectStore.getState().updateFileContent('file-main', 'unsaved edit in A');
    expect(useProjectStore.getState().isDirty).toBe(true);

    const savePromise = useProjectStore.getState().saveProject();

    const projectB = { ...createMockProject(), id: 'proj-b' };
    useProjectStore.getState().setProject(projectB);
    expect(useProjectStore.getState().isDirty).toBe(false);
    expect(useProjectStore.getState().dirtyFileIds).toEqual([]);

    rejectSave(new Error('Storage failure for A'));
    await savePromise;

    const state = useProjectStore.getState();
    expect(state.project?.id).toBe('proj-b');
    expect(state.isDirty).toBe(false);
    expect(state.dirtyFileIds).toEqual([]);
    expect(state.isSaving).toBe(false);

    const diagState = useDiagnosticsStore.getState();
    expect(diagState.runtimeDiagnostics.some(d => d.code === 'E_STORAGE_SAVE')).toBe(false);
  });

  it('ensures store state is strictly JSON-serializable without circular or non-serializable objects', () => {
    const project = createMockProject();
    useProjectStore.getState().initProject(project, mockRepo);

    const state = useProjectStore.getState();
    const serialized = JSON.stringify(state);
    expect(serialized).toBeDefined();

    const parsed = JSON.parse(serialized);
    expect(parsed.project.id).toBe('proj-123');
    expect(parsed.isDirty).toBe(false);
    expect(parsed.dirtyFileIds).toEqual([]);
    expect(parsed.isSaving).toBe(false);
    // Repository must NOT be in the serialized state
    expect(parsed.activeRepository).toBeUndefined();
    expect(parsed.autoSaveTimer).toBeUndefined();
  });
});

// Spec: docs/tasks/TASK-beginner-usability.md, Phase 3 (AC-16)
describe('A successful write clears old save errors (TASK-beginner-usability)', () => {
  const OTHER_ERROR_COUNT = 2;

  const COMPILER: EngineDiagnostic[] = [
    {
      id: 'compiler-error',
      timestamp: 1,
      category: 'compiler',
      severity: 'error',
      code: 'E101',
      message: 'Compiler error',
    },
  ];
  const RECONCILIATION: EngineDiagnostic[] = [
    {
      id: 'reconciliation-warning',
      timestamp: 1,
      category: 'asset',
      severity: 'warning',
      code: 'W201',
      message: 'Reconciliation warning',
    },
  ];
  const PLAYER_ERROR: EngineDiagnostic = {
    id: 'player-error',
    timestamp: 1,
    category: 'runtime',
    severity: 'error',
    code: 'EmptyCallStackError',
    message: 'Player error',
  };
  const SAVE_ERROR: EngineDiagnostic = {
    id: 'diag-save-old',
    timestamp: 1,
    category: 'runtime',
    severity: 'error',
    code: 'E_STORAGE_SAVE',
    message: 'Storage Save Failed: QuotaExceeded',
  };

  let repo: ProjectRepository;

  function seedOtherDiagnostics(): void {
    const store = useDiagnosticsStore.getState();
    store.setAllDiagnostics(COMPILER, RECONCILIATION);
    store.addRuntimeDiagnostic(PLAYER_ERROR);
  }

  function makeAssetProject(): Project {
    const project = createMockProject();
    return {
      ...project,
      assets: [
        ...project.assets,
        { id: 'alice', category: 'sprite', ext: 'png', storageUrl: '', sizeBytes: 1 },
        { id: 'alice.happy', category: 'sprite', ext: 'png', storageUrl: '', sizeBytes: 1 },
        { id: 'theme', category: 'bgm', ext: 'mp3', storageUrl: '', sizeBytes: 1 },
      ],
    };
  }

  /** Renames need a fresh usage index; no script uses any asset here. */
  function useFreshAssetIndex(): void {
    useProjectStore.setState({
      assetUsage: {
        exactById: new Map(),
        resolvedById: new Map(),
        bySprite: new Map(),
        unused: new Set(),
      },
      assetUsageStale: false,
    });
  }

  function saveErrors(): EngineDiagnostic[] {
    return useDiagnosticsStore
      .getState()
      .runtimeDiagnostics.filter(d => d.code === 'E_STORAGE_SAVE');
  }

  function expectOthersIntact(): void {
    const state = useDiagnosticsStore.getState();
    expect(state.runtimeDiagnostics.filter(d => d.code !== 'E_STORAGE_SAVE')).toEqual([
      PLAYER_ERROR,
    ]);
    expect(state.compilerDiagnostics).toEqual(COMPILER);
    expect(state.reconciliationDiagnostics).toEqual(RECONCILIATION);
    expect(state.errorCount).toBe(OTHER_ERROR_COUNT + saveErrors().length);
    expect(state.warningCount).toBe(1);
  }

  /** The save error comes from a real failed save, not from the test. */
  async function failOneSave(): Promise<void> {
    vi.mocked(repo.updateProject).mockRejectedValueOnce(new Error('QuotaExceeded'));
    await expect(useProjectStore.getState().saveProject()).resolves.toBe(false);
    expect(saveErrors().length).toBeGreaterThan(0);
    expectOthersIntact();
  }

  type WriteMethod =
    'updateProject' | 'saveProjectWithAssetRenames' | 'saveProjectWithAssetDeletions';
  interface WritePath {
    method: WriteMethod;
    run: () => Promise<unknown>;
    succeeded: unknown;
    failed: unknown;
  }

  const OK = { ok: true };
  const STORAGE_ERROR = { ok: false, reason: 'storage_error' };
  const store = () => useProjectStore.getState();
  const PATHS: ReadonlyArray<[string, WritePath]> = [
    [
      'saveProject',
      {
        method: 'updateProject',
        run: () => store().saveProject(),
        succeeded: true,
        failed: false,
      },
    ],
    [
      'renameAsset',
      {
        method: 'saveProjectWithAssetRenames',
        run: () => store().renameAsset('theme', 'main_theme'),
        succeeded: OK,
        failed: STORAGE_ERROR,
      },
    ],
    [
      'renameSprite',
      {
        method: 'saveProjectWithAssetRenames',
        run: () => store().renameSprite('alice', 'bob'),
        succeeded: OK,
        failed: STORAGE_ERROR,
      },
    ],
    [
      'deleteAsset',
      {
        method: 'saveProjectWithAssetDeletions',
        run: () => store().deleteAsset('theme'),
        succeeded: OK,
        failed: STORAGE_ERROR,
      },
    ],
    [
      'deleteAssets',
      {
        method: 'saveProjectWithAssetDeletions',
        run: () => store().deleteAssets(['theme', 'alice']),
        succeeded: OK,
        failed: STORAGE_ERROR,
      },
    ],
    [
      'deleteSprite',
      {
        method: 'saveProjectWithAssetDeletions',
        run: () => store().deleteSprite('alice'),
        succeeded: OK,
        failed: STORAGE_ERROR,
      },
    ],
  ];

  beforeEach(() => {
    vi.useFakeTimers();
    repo = createMockRepository();
    setupTestStore();
    useProjectStore.getState().initProject(makeAssetProject(), repo);
    useFreshAssetIndex();
    seedOtherDiagnostics();
  });

  afterEach(() => {
    useProjectStore.getState().clearProject();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it.each(PATHS)('TC-22: a failed save, then a successful %s', async (_name, path) => {
    await failOneSave();

    await expect(path.run()).resolves.toEqual(path.succeeded);

    expect(repo[path.method]).toHaveBeenCalled();
    expect(saveErrors()).toEqual([]);
    expectOthersIntact();
  });

  it.each(PATHS)(
    'TC-22: %s clears the save error even when the project was edited during the write',
    async (_name, path) => {
      await failOneSave();
      vi.mocked(repo[path.method]).mockImplementationOnce(async () => {
        store().updateProjectMetadata({ title: 'Edited during the write' });
      });

      await expect(path.run()).resolves.toEqual(path.succeeded);

      expect(store().project?.title).toBe('Edited during the write');
      expect(store().isDirty).toBe(true);
      expect(saveErrors()).toEqual([]);
      expectOthersIntact();
    },
  );

  it.each(PATHS)('TC-22: a failed %s keeps the old save error', async (_name, path) => {
    await failOneSave();
    const [oldError] = saveErrors();
    vi.mocked(repo[path.method]).mockRejectedValueOnce(new Error('QuotaExceeded'));

    await expect(path.run()).resolves.toEqual(path.failed);

    expect(saveErrors()).toContainEqual(oldError);
    expectOthersIntact();
  });

  it('TC-22: two failed saves in a row still report the error, and the next save clears both', async () => {
    await failOneSave();
    await failOneSave();

    await expect(store().saveProject()).resolves.toBe(true);

    expect(saveErrors()).toEqual([]);
    expectOthersIntact();
  });

  it('TC-22: auto-save clears the error left by an earlier failed auto-save', async () => {
    vi.mocked(repo.updateProject).mockRejectedValueOnce(new Error('QuotaExceeded'));
    store().updateFileContent('file-main', 'first edit');
    await vi.advanceTimersByTimeAsync(550);
    expect(saveErrors()).toHaveLength(1);
    expectOthersIntact();

    store().updateFileContent('file-main', 'second edit');
    expect(saveErrors()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(550);

    expect(repo.updateProject).toHaveBeenCalledTimes(2);
    expect(saveErrors()).toEqual([]);
    expectOthersIntact();
  });

  it.each(PATHS)(
    'TC-22: without a save error, a successful %s does not notify the diagnostics store',
    async (_name, path) => {
      const listener = vi.fn();
      const unsubscribe = useDiagnosticsStore.subscribe(listener);

      await expect(path.run()).resolves.toEqual(path.succeeded);
      unsubscribe();

      expect(repo[path.method]).toHaveBeenCalledTimes(1);
      expect(listener).not.toHaveBeenCalled();
    },
  );

  it('TC-22: a rename or delete that writes nothing keeps the save error', async () => {
    await failOneSave();

    await expect(store().renameAsset('missing', 'other')).resolves.toEqual({
      ok: false,
      reason: 'not_found',
    });
    await expect(store().deleteAssets(['missing'])).resolves.toEqual(OK);

    expect(repo.saveProjectWithAssetRenames).not.toHaveBeenCalled();
    expect(repo.saveProjectWithAssetDeletions).not.toHaveBeenCalled();
    expect(saveErrors()).toHaveLength(1);
    expectOthersIntact();
  });

  it('TC-22: saveProject without a repository writes nothing and keeps the save error', async () => {
    // The repository lives in the module and cannot be unset, so load fresh store modules.
    vi.resetModules();
    const { useProjectStore: freshProjectStore } =
      await import('../../src/core/stores/projectStore');
    const { useDiagnosticsStore: freshDiagnosticsStore } =
      await import('../../src/core/stores/diagnosticsStore');
    expect(freshProjectStore).not.toBe(useProjectStore);
    freshProjectStore.getState().initProject(makeAssetProject());
    freshDiagnosticsStore.getState().addRuntimeDiagnostic(SAVE_ERROR);

    await expect(freshProjectStore.getState().saveProject()).resolves.toBe(true);

    expect(freshDiagnosticsStore.getState().runtimeDiagnostics).toEqual([SAVE_ERROR]);
    expect(freshDiagnosticsStore.getState().errorCount).toBe(1);
  });
});
