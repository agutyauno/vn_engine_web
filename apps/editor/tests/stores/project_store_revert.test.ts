// Spec: docs/tasks/TASK-editor-ui-redesign.md (Pha 6a: AC-14 phần store, AC-21 phần
// renameAssetsInTitleSettings, AC-T02 "Failed to save project.", mục 4.2; TC-15, TC-14(h), TC-22)
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { Project, ProjectRepository } from '../../src/core/contracts/repository';
import { Compiler } from '@vn-engine/dsl-compiler';
import { useProjectStore } from '../../src/core/stores/projectStore';
import { useToastStore } from '../../src/core/stores/toastStore';
import { buildAssetUsageIndex } from '../../src/core/services/assetUsage';
import { setupTestStore } from '../testStoreHelpers';

const SAVE_FAILED = 'Failed to save project.';

const MAIN_CONTENT = 'scene start {\n  background bg_a\n  "Hello"\n}';
const CH1_CONTENT = 'scene ch1 {\n  "Chapter 1"\n}';

function createProject(overrides: Partial<Project> = {}): Project {
  return {
    id: 'proj-revert',
    title: 'Revert Project',
    version: 1,
    ownerId: 'user-1',
    defaultLanguage: 'en',
    entryScene: 'start',
    updatedAt: 1_000,
    editorSettings: { autoSave: false, autoSaveDebounceMs: 500 },
    files: [
      { id: 'file-main', name: 'main.vns', content: MAIN_CONTENT, order: 1, version: 1 },
      { id: 'file-ch1', name: 'chapter1.vns', content: CH1_CONTENT, order: 2, version: 1 },
    ],
    variables: [],
    assets: [
      { id: 'bg_a', category: 'background', ext: 'png', storageUrl: 'blob:bg_a', sizeBytes: 10 },
    ],
    uiScreens: [],
    customScripts: [],
    ...overrides,
  };
}

function createRepository(): ProjectRepository {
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

function store() {
  return useProjectStore.getState();
}

function lastSaved(): Project | null {
  return store().lastSavedProject;
}

function storeFile(id: string) {
  return store().project?.files.find(f => f.id === id);
}

function firstCallArg(fn: unknown): Project {
  const mock = fn as { mock: { calls: unknown[][] } };
  const call = mock.mock.calls[0];
  if (!call) {
    throw new Error('expected the repository method to be called');
  }
  return call[0] as Project;
}

/** Compile script thật để dựng chỉ mục asset, cho phép renameAsset chạy. */
function loadAssetIndex(project: Project): void {
  const result = new Compiler().compile(project.files, { assets: project.assets });
  const index = buildAssetUsageIndex(
    result.assetReferences ?? [],
    project.assets,
    project.titleSettings,
  );
  store().applyAssetUsage(index, project.files);
  expect(store().assetUsageStale).toBe(false);
}

function errorToasts(): string[] {
  return useToastStore
    .getState()
    .toasts.filter(t => t.variant === 'error')
    .map(t => t.message);
}

describe('projectStore lastSavedProject / revertFile (TC-15)', () => {
  let repo: ProjectRepository;

  beforeEach(() => {
    setupTestStore();
    useToastStore.setState({ toasts: [] });
    repo = createRepository();
  });

  afterEach(() => {
    store().clearProject();
    useToastStore.setState({ toasts: [] });
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('TC-15: lastSavedProject equals the project loaded by initProject', () => {
    const project = createProject();
    store().initProject(project, repo);

    expect(lastSaved()).toEqual(project);
  });

  it('TC-15: lastSavedProject equals the project loaded by setProject', () => {
    store().initProject(createProject(), repo);
    const other = createProject({ id: 'proj-other', title: 'Other' });

    store().setProject(other);

    expect(lastSaved()).toEqual(other);
  });

  it('TC-15: clearProject resets lastSavedProject to null', () => {
    store().initProject(createProject(), repo);

    store().clearProject();

    expect(lastSaved()).toBeNull();
  });

  it('TC-15: a successful saveProject returns true and lastSavedProject is the exact object written', async () => {
    store().initProject(createProject(), repo);
    store().updateFileContent('file-main', 'scene start {\n  "Edited"\n}');

    const result = await store().saveProject();

    expect(result).toBe(true);
    const written = firstCallArg(repo.updateProject);
    expect(lastSaved()).toBe(written);
    expect(lastSaved()?.files.find(f => f.id === 'file-main')?.content).toBe(
      'scene start {\n  "Edited"\n}',
    );
  });

  it('TC-15: typing during an in-flight save keeps the snapshot at the saved content', async () => {
    let resolveSave: () => void = () => {};
    repo.updateProject = vi.fn().mockImplementation(
      () =>
        new Promise<void>(resolve => {
          resolveSave = resolve;
        }),
    );
    store().initProject(createProject(), repo);
    store().updateFileContent('file-main', 'saved version');

    const pending = store().saveProject();
    store().updateFileContent('file-main', 'typed while saving');
    resolveSave();
    const result = await pending;

    expect(result).toBe(true);
    const written = firstCallArg(repo.updateProject);
    expect(lastSaved()).toBe(written);
    expect(lastSaved()?.files.find(f => f.id === 'file-main')?.content).toBe('saved version');
    expect(storeFile('file-main')?.content).toBe('typed while saving');
  });

  it('TC-15: updateProject rejecting returns false, does not throw, keeps the snapshot and shows the error toast', async () => {
    const project = createProject();
    store().initProject(project, repo);
    const snapshotBefore = lastSaved();
    repo.updateProject = vi.fn().mockRejectedValue(new Error('QuotaExceeded'));
    store().updateFileContent('file-main', 'unsaved edit');

    await expect(store().saveProject()).resolves.toBe(false);

    expect(lastSaved()).toBe(snapshotBefore);
    expect(store().isDirty).toBe(true);
    expect(store().dirtyFileIds).toContain('file-main');
    expect(errorToasts()).toEqual([SAVE_FAILED]);
  });

  it('TC-15: after a successful asset rename the snapshot has the renamed script and revertFile does not bring the old id back', async () => {
    const project = createProject();
    store().initProject(project, repo);
    loadAssetIndex(project);

    const result = await store().renameAsset('bg_a', 'bg_b');
    expect(result).toEqual({ ok: true });

    const written = firstCallArg(repo.saveProjectWithAssetRenames);
    expect(lastSaved()).toBe(written);
    expect(lastSaved()?.files.find(f => f.id === 'file-main')?.content).toContain(
      'background bg_b',
    );

    store().updateFileContent('file-main', 'scene start {\n  "scratch"\n}');
    store().revertFile('file-main');

    const reverted = storeFile('file-main')?.content ?? '';
    expect(reverted).toContain('background bg_b');
    expect(reverted).not.toContain('bg_a');
  });

  it('TC-15: revertFile restores the saved name and content of a renamed, edited file', () => {
    store().initProject(createProject(), repo);
    store().renameFile('file-ch1', 'renamed');
    store().updateFileContent('file-ch1', 'scene ch1 {\n  "changed"\n}');

    store().revertFile('file-ch1');

    expect(storeFile('file-ch1')?.name).toBe('chapter1.vns');
    expect(storeFile('file-ch1')?.content).toBe(CH1_CONTENT);
    expect(store().dirtyFileIds).not.toContain('file-ch1');
  });

  it('TC-15: revertFile on a file with no saved copy removes the file from the project', () => {
    store().initProject(createProject(), repo);
    store().createFile('scratch');
    const created = store().project?.files.find(f => f.name === 'scratch.vns');
    expect(created).toBeDefined();
    const createdId = created?.id ?? '';

    store().revertFile(createdId);

    expect(store().project?.files.some(f => f.id === createdId)).toBe(false);
    expect(store().project?.files.map(f => f.id)).toEqual(['file-main', 'file-ch1']);
    expect(store().dirtyFileIds).not.toContain(createdId);
    expect(store().isDirty).toBe(false);
  });

  // goldfish-diff Pha 6a F1: the saved name may have been taken by another file meanwhile.
  it('TC-15: revertFile keeps the current name when the saved name now belongs to another file', () => {
    store().initProject(createProject(), repo);
    store().renameFile('file-ch1', 'x.vns');
    store().updateFileContent('file-ch1', 'renamed and edited');
    store().createFile('chapter1');
    const taker = store().project?.files.find(f => f.name === 'chapter1.vns');
    expect(taker).toBeDefined();
    expect(taker?.id).not.toBe('file-ch1');

    store().revertFile('file-ch1');

    const names = (store().project?.files ?? []).map(f => f.name.toLowerCase());
    expect(new Set(names).size).toBe(names.length);
    expect(storeFile('file-ch1')?.name).toBe('x.vns');
    expect(storeFile('file-ch1')?.content).toBe(CH1_CONTENT);
  });

  // goldfish-diff Pha 6a F2: a deleted saved file is an unsaved change that revert must not hide.
  it('TC-15: after deleting a saved file, reverting another file keeps the project dirty and auto-save runs', async () => {
    vi.useFakeTimers();
    const third = {
      id: 'file-ch2',
      name: 'chapter2.vns',
      content: 'scene ch2 {}',
      order: 3,
      version: 1,
    };
    const base = createProject({ editorSettings: { autoSave: true, autoSaveDebounceMs: 500 } });
    store().initProject({ ...base, files: [...base.files, third] }, repo);

    store().deleteFile('file-ch2');
    store().updateFileContent('file-ch1', 'edit then discard');
    store().revertFile('file-ch1');

    expect(store().isDirty).toBe(true);
    await vi.runAllTimersAsync();
    expect(repo.updateProject).toHaveBeenCalled();
    expect(firstCallArg(repo.updateProject).files.some(f => f.id === 'file-ch2')).toBe(false);
  });

  it('TC-15: revertFile drops the file from dirtyFileIds and keeps unsaved changes of other files', () => {
    store().initProject(createProject(), repo);
    store().updateFileContent('file-main', 'main edit');
    store().updateFileContent('file-ch1', 'ch1 edit');

    store().revertFile('file-main');

    expect(storeFile('file-main')?.content).toBe(MAIN_CONTENT);
    expect(storeFile('file-ch1')?.content).toBe('ch1 edit');
    expect(store().dirtyFileIds).toEqual(['file-ch1']);
    expect(store().isDirty).toBe(true);
  });

  it('TC-15: isDirty stays true after revert when metadata differs from the snapshot', () => {
    store().initProject(createProject(), repo);
    store().updateFileContent('file-main', 'main edit');
    store().updateProjectMetadata({ title: 'Renamed Project' });

    store().revertFile('file-main');

    expect(store().dirtyFileIds).toEqual([]);
    expect(store().project?.title).toBe('Renamed Project');
    expect(store().isDirty).toBe(true);
  });

  it('TC-15: isDirty stays true after revert when titleSettings differs from the snapshot', () => {
    store().initProject(createProject(), repo);
    store().updateFileContent('file-main', 'main edit');
    store().updateProjectMetadata({ titleSettings: { backgroundAssetId: 'bg_a' } });

    store().revertFile('file-main');

    expect(store().dirtyFileIds).toEqual([]);
    expect(store().isDirty).toBe(true);
  });

  it('TC-15: isDirty becomes false after revert when nothing else differs from the snapshot', () => {
    store().initProject(createProject(), repo);
    store().updateFileContent('file-main', 'main edit');

    store().revertFile('file-main');

    expect(storeFile('file-main')?.content).toBe(MAIN_CONTENT);
    expect(store().dirtyFileIds).toEqual([]);
    expect(store().isDirty).toBe(false);
  });

  it('TC-14(h): revertFile that clears all dirty state cancels the pending auto-save', async () => {
    vi.useFakeTimers();
    store().initProject(
      createProject({ editorSettings: { autoSave: true, autoSaveDebounceMs: 500 } }),
      repo,
    );
    store().updateFileContent('file-main', 'edit then discard');

    store().revertFile('file-main');
    await vi.runAllTimersAsync();

    expect(store().isDirty).toBe(false);
    expect(repo.updateProject).not.toHaveBeenCalled();
  });
});

describe('renameAssetsInTitleSettings keeps credits (TC-22, AC-21)', () => {
  beforeEach(() => {
    setupTestStore();
    useToastStore.setState({ toasts: [] });
  });

  afterEach(() => {
    useProjectStore.getState().clearProject();
    vi.restoreAllMocks();
  });

  it('TC-22: renaming an asset keeps titleSettings.credits in the store and in the written project', async () => {
    const repo = createRepository();
    const credits = 'Written by A\nArt by B';
    const project = createProject({
      titleSettings: { backgroundAssetId: 'bg_a', credits },
    });
    useProjectStore.getState().initProject(project, repo);
    loadAssetIndex(project);

    const result = await useProjectStore.getState().renameAsset('bg_a', 'bg_b');

    expect(result).toEqual({ ok: true });
    expect(useProjectStore.getState().project?.titleSettings).toEqual({
      backgroundAssetId: 'bg_b',
      credits,
    });
    expect(firstCallArg(repo.saveProjectWithAssetRenames).titleSettings).toEqual({
      backgroundAssetId: 'bg_b',
      credits,
    });
  });
});
