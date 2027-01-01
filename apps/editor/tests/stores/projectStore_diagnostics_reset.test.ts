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
