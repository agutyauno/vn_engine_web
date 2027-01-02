import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { EngineDiagnostic, Project } from '@vn-engine/shared-types';
import type { ProjectRepository } from '../../src/core/contracts/repository';
import { useProjectStore } from '../../src/core/stores/projectStore';
import { useDiagnosticsStore } from '../../src/core/stores/diagnosticsStore';
import { setupTestStore } from '../testStoreHelpers';

// Pha 1 of TASK-problems-tab-diagnostics: AC-07 (TC-09) and AC-08 (TC-10).

function makeProject(id: string): Project {
  return {
    id,
    title: `Project ${id}`,
    version: 1,
    ownerId: 'user-1',
    defaultLanguage: 'en',
    updatedAt: 1,
    files: [
      {
        id: 'file-main',
        name: 'main.vns',
        content: 'scene start {\n  "Hello"\n}',
        order: 0,
        version: 1,
      },
    ],
    assets: [],
    variables: [],
    uiScreens: [],
    customScripts: [],
    displaySettings: {
      width: 1920,
      height: 1080,
      orientation: 'landscape',
      lockAspectRatio: true,
    },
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
    getAssetBlob: vi.fn().mockResolvedValue(null),
    saveAssetBlob: vi.fn().mockResolvedValue(undefined),
    saveProjectWithAssetDeletions: vi.fn().mockResolvedValue(undefined),
    createProjectWithAssets: vi.fn().mockResolvedValue(undefined),
    saveProjectWithAssetRenames: vi.fn().mockResolvedValue(undefined),
  };
}

function diag(
  id: string,
  category: EngineDiagnostic['category'],
  severity: EngineDiagnostic['severity'],
): EngineDiagnostic {
  return {
    id,
    timestamp: 1,
    category,
    severity,
    code: `CODE_${id}`,
    message: `Diagnostic ${id} from project A`,
  };
}

/** Fills all three diagnostic slices so the store has errors and warnings to clear. */
function loadDiagnosticsOfA(): void {
  const store = useDiagnosticsStore.getState();
  store.setAllDiagnostics(
    [diag('compiler-err', 'compiler', 'error'), diag('compiler-warn', 'compiler', 'warning')],
    [diag('recon-warn', 'asset', 'warning')],
  );
  store.addRuntimeDiagnostic(diag('runtime-err', 'runtime', 'error'));

  const loaded = useDiagnosticsStore.getState();
  expect(loaded.compilerDiagnostics).toHaveLength(2);
  expect(loaded.reconciliationDiagnostics).toHaveLength(1);
  expect(loaded.runtimeDiagnostics).toHaveLength(1);
  expect(loaded.errorCount).toBe(2);
  expect(loaded.warningCount).toBe(2);
}

function expectDiagnosticsEmpty(): void {
  const state = useDiagnosticsStore.getState();
  expect(state.compilerDiagnostics).toEqual([]);
  expect(state.runtimeDiagnostics).toEqual([]);
  expect(state.reconciliationDiagnostics).toEqual([]);
  expect(state.errorCount).toBe(0);
  expect(state.warningCount).toBe(0);
}

describe('projectStore resets diagnostics when the project changes (AC-07, AC-08)', () => {
  let mockRepo: ProjectRepository;

  beforeEach(() => {
    mockRepo = createMockRepository();
    setupTestStore();
    useProjectStore.getState().initProject(makeProject('proj-a'), mockRepo);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('TC-09: initProject(B) clears all three diagnostic slices and both counters', () => {
    loadDiagnosticsOfA();

    useProjectStore.getState().initProject(makeProject('proj-b'), mockRepo);

    expectDiagnosticsEmpty();
  });

  it('TC-09: setProject(B) clears all three diagnostic slices and both counters', () => {
    loadDiagnosticsOfA();

    useProjectStore.getState().setProject(makeProject('proj-b'));

    expectDiagnosticsEmpty();
  });

  it('TC-09: clearProject() clears all three diagnostic slices and both counters', () => {
    loadDiagnosticsOfA();

    useProjectStore.getState().clearProject();

    expectDiagnosticsEmpty();
  });

  it('TC-10: a save of A rejected after initProject(B) does not add E_STORAGE_SAVE', async () => {
    let rejectSave: (reason?: unknown) => void = () => {};
    mockRepo.updateProject = vi.fn().mockImplementation(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectSave = reject;
        }),
    );

    useProjectStore.getState().updateFileContent('file-main', 'unsaved edit in A');
    const savePromise = useProjectStore.getState().saveProject();

    useProjectStore.getState().initProject(makeProject('proj-b'), mockRepo);

    rejectSave(new Error('Storage failure for A'));
    await expect(savePromise).resolves.toBe(false);

    expect(useProjectStore.getState().project?.id).toBe('proj-b');
    expect(
      useDiagnosticsStore.getState().runtimeDiagnostics.some(d => d.code === 'E_STORAGE_SAVE'),
    ).toBe(false);
  });

  it('TC-10: a save rejected without a project change still adds E_STORAGE_SAVE', async () => {
    mockRepo.updateProject = vi.fn().mockRejectedValue(new Error('QuotaExceeded'));

    useProjectStore.getState().updateFileContent('file-main', 'unsaved edit in A');
    await expect(useProjectStore.getState().saveProject()).resolves.toBe(false);

    expect(useProjectStore.getState().project?.id).toBe('proj-a');
    expect(
      useDiagnosticsStore.getState().runtimeDiagnostics.some(d => d.code === 'E_STORAGE_SAVE'),
    ).toBe(true);
  });
});

// Spec: docs/tasks/TASK-beginner-usability.md, Phase 3 (AC-16)
describe('A write that ends after the project changed (TASK-beginner-usability)', () => {
  type WriteMethod =
    'updateProject' | 'saveProjectWithAssetRenames' | 'saveProjectWithAssetDeletions';

  const store = () => useProjectStore.getState();
  const PATHS: ReadonlyArray<[string, WriteMethod, () => Promise<unknown>]> = [
    ['saveProject', 'updateProject', () => store().saveProject()],
    [
      'renameAsset',
      'saveProjectWithAssetRenames',
      () => store().renameAsset('theme', 'main_theme'),
    ],
    ['deleteAsset', 'saveProjectWithAssetDeletions', () => store().deleteAsset('theme')],
  ];

  function saveError(id: string): EngineDiagnostic {
    return { ...diag(id, 'runtime', 'error'), code: 'E_STORAGE_SAVE' };
  }

  function makeAssetProject(id: string): Project {
    return {
      ...makeProject(id),
      assets: [{ id: 'theme', category: 'bgm', ext: 'mp3', storageUrl: '', sizeBytes: 1 }],
    };
  }

  /** Makes `method` start and then wait until the test finishes it. */
  function holdWrite(repo: ProjectRepository, method: WriteMethod) {
    let markStarted: () => void = () => {};
    let finish: () => void = () => {};
    const started = new Promise<void>(resolve => {
      markStarted = resolve;
    });
    const written = new Promise<void>(resolve => {
      finish = resolve;
    });
    vi.mocked(repo[method]).mockImplementationOnce(() => {
      markStarted();
      return written;
    });
    return { started, finish: () => finish() };
  }

  let repoA: ProjectRepository;

  beforeEach(() => {
    repoA = createMockRepository();
    setupTestStore();
    useProjectStore.getState().initProject(makeAssetProject('proj-a'), repoA);
    useProjectStore.setState({
      assetUsage: {
        exactById: new Map(),
        resolvedById: new Map(),
        bySprite: new Map(),
        unused: new Set(),
      },
      assetUsageStale: false,
    });
    useDiagnosticsStore.getState().addRuntimeDiagnostic(saveError('save-a'));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each(PATHS)(
    'TC-23: %s of A that ends after B was opened leaves the save error of B alone',
    async (_name, method, run) => {
      const write = holdWrite(repoA, method);
      const pending = run();
      await write.started;

      useProjectStore.getState().initProject(makeAssetProject('proj-b'), createMockRepository());
      const errorOfB = saveError('save-b');
      useDiagnosticsStore.getState().addRuntimeDiagnostic(errorOfB);
      const listener = vi.fn();
      const unsubscribe = useDiagnosticsStore.subscribe(listener);

      write.finish();
      await pending;
      unsubscribe();

      expect(useProjectStore.getState().project?.id).toBe('proj-b');
      expect(useDiagnosticsStore.getState().runtimeDiagnostics).toEqual([errorOfB]);
      expect(useDiagnosticsStore.getState().errorCount).toBe(1);
      expect(listener).not.toHaveBeenCalled();
    },
  );

  it.each(PATHS)(
    'TC-23: %s clears the save error only when its write ends, if A is still open',
    async (_name, method, run) => {
      const write = holdWrite(repoA, method);
      const pending = run();
      await write.started;
      expect(useDiagnosticsStore.getState().errorCount).toBe(1);

      write.finish();
      await pending;

      expect(useDiagnosticsStore.getState().runtimeDiagnostics).toEqual([]);
      expect(useDiagnosticsStore.getState().errorCount).toBe(0);
    },
  );
});
