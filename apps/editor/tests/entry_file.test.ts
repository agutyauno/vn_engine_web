// Spec: docs/tasks/TASK-editor-ui-redesign.md (Pha 6a: AC-08 "File entry", mục 4.2
// `resolveEntryFileId`, `projectStore.deleteFile` chặn theo entry; TC-07 phần entry, TC-13(g) phần store)
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { Project, ProjectRepository } from '../src/core/contracts/repository';
import type { SceneIndex } from '../src/core/services/sceneIndex';
import { useProjectStore } from '../src/core/stores/projectStore';
import { useSceneIndexStore, initialSceneIndexState } from '../src/core/stores/sceneIndexStore';
import { setupTestStore } from './testStoreHelpers';

type ResolveEntryFileId = (project: Project, sceneIndex: SceneIndex | null) => string | null;

// Nạp động để các test của deleteFile trong file này vẫn chạy (và fail đúng lý do)
// khi module entryFile.ts chưa tồn tại.
async function loadResolver(): Promise<ResolveEntryFileId> {
  const mod = (await import('../src/core/utils/entryFile')) as {
    resolveEntryFileId: ResolveEntryFileId;
  };
  return mod.resolveEntryFileId;
}

interface FileSpec {
  id: string;
  name: string;
}

function createProject(entryScene: string | undefined, files: FileSpec[]): Project {
  const project: Project = {
    id: 'proj-entry',
    title: 'Entry Project',
    version: 1,
    ownerId: 'user-1',
    defaultLanguage: 'en',
    updatedAt: 1_000,
    editorSettings: { autoSave: false, autoSaveDebounceMs: 500 },
    files: files.map((f, i) => ({
      id: f.id,
      name: f.name,
      content: `scene s${i} {\n  "x"\n}`,
      order: i + 1,
      version: 1,
    })),
    variables: [],
    assets: [],
    uiScreens: [],
    customScripts: [],
  };
  if (entryScene !== undefined) {
    project.entryScene = entryScene;
  }
  return project;
}

function sceneIndex(scenes: Array<{ name: string; fileId: string }>): SceneIndex {
  return {
    scenes: scenes.map(s => {
      const dot = s.name.lastIndexOf('.');
      return {
        name: s.name,
        displayName: dot === -1 ? s.name : s.name.slice(dot),
        isLocal: dot !== -1,
        fileId: s.fileId,
        line: 1,
      };
    }),
    references: [],
  };
}

const MAIN = { id: 'file-main', name: 'main.vns' };
const START = { id: 'file-start', name: 'start.vns' };
const CH1 = { id: 'file-ch1', name: 'chapter1.vns' };

describe('resolveEntryFileId (TC-07(entry), AC-08)', () => {
  it("TC-07(entry): entryScene 'start' with a start.vns file resolves to start.vns", async () => {
    const resolve = await loadResolver();
    const project = createProject('start', [MAIN, START]);

    expect(resolve(project, null)).toBe(START.id);
  });

  it("TC-07(entry): entryScene 'start.vns' (with extension) resolves to start.vns", async () => {
    const resolve = await loadResolver();
    const project = createProject('start.vns', [MAIN, START]);

    expect(resolve(project, null)).toBe(START.id);
  });

  it('TC-07(entry): a file name match wins over a scene of the same name declared in another file', async () => {
    const resolve = await loadResolver();
    const project = createProject('start', [MAIN, START]);
    const index = sceneIndex([{ name: 'start', fileId: MAIN.id }]);

    expect(resolve(project, index)).toBe(START.id);
  });

  it("TC-07(entry): entryScene 'intro' without a matching file resolves to the file declaring scene intro", async () => {
    const resolve = await loadResolver();
    const project = createProject('intro', [MAIN, CH1]);
    const index = sceneIndex([
      { name: 'start', fileId: MAIN.id },
      { name: 'intro', fileId: CH1.id },
    ]);

    expect(resolve(project, index)).toBe(CH1.id);
  });

  it('TC-07(entry): an empty entryScene resolves to main.vns', async () => {
    const resolve = await loadResolver();
    const project = createProject('', [START, MAIN]);

    expect(resolve(project, null)).toBe(MAIN.id);
  });

  it('TC-07(entry): an undefined entryScene resolves to main.vns', async () => {
    const resolve = await loadResolver();
    const project = createProject(undefined, [START, MAIN]);

    expect(resolve(project, null)).toBe(MAIN.id);
  });

  it('TC-07(entry): no matching file and no declaring scene resolves to null', async () => {
    const resolve = await loadResolver();
    const project = createProject('missing', [MAIN, CH1]);
    const index = sceneIndex([{ name: 'intro', fileId: CH1.id }]);

    expect(resolve(project, index)).toBeNull();
    expect(resolve(project, null)).toBeNull();
  });
});

describe('projectStore.deleteFile follows the entry file (TC-07(entry), AC-08)', () => {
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

  function fileIds(): string[] {
    return (useProjectStore.getState().project?.files ?? []).map(f => f.id);
  }

  beforeEach(() => {
    setupTestStore();
    useSceneIndexStore.setState({ ...initialSceneIndexState });
  });

  afterEach(() => {
    useProjectStore.getState().clearProject();
    useSceneIndexStore.setState({ ...initialSceneIndexState });
    vi.restoreAllMocks();
  });

  it("TC-07(entry): with entryScene 'start' and start.vns, main.vns can be deleted", () => {
    useProjectStore
      .getState()
      .initProject(createProject('start', [MAIN, START]), createRepository());

    useProjectStore.getState().deleteFile(MAIN.id);

    expect(fileIds()).toEqual([START.id]);
    expect(useProjectStore.getState().isDirty).toBe(true);
  });

  it("TC-07(entry): with entryScene 'start' and start.vns, start.vns cannot be deleted", () => {
    useProjectStore
      .getState()
      .initProject(createProject('start', [MAIN, START, CH1]), createRepository());

    useProjectStore.getState().deleteFile(START.id);

    expect(fileIds()).toEqual([MAIN.id, START.id, CH1.id]);
    expect(useProjectStore.getState().isDirty).toBe(false);
  });

  it('TC-07(entry): the file declaring the entry scene (from the scene index) cannot be deleted', () => {
    useProjectStore.getState().initProject(createProject('intro', [MAIN, CH1]), createRepository());
    useSceneIndexStore.setState({
      index: sceneIndex([
        { name: 'start', fileId: MAIN.id },
        { name: 'intro', fileId: CH1.id },
      ]),
      status: 'ready',
    });

    useProjectStore.getState().deleteFile(CH1.id);
    expect(fileIds()).toEqual([MAIN.id, CH1.id]);

    useProjectStore.getState().deleteFile(MAIN.id);
    expect(fileIds()).toEqual([CH1.id]);
  });

  it('TC-07(entry): with an empty entryScene, main.vns cannot be deleted', () => {
    useProjectStore.getState().initProject(createProject('', [MAIN, CH1]), createRepository());

    useProjectStore.getState().deleteFile(MAIN.id);
    expect(fileIds()).toEqual([MAIN.id, CH1.id]);

    useProjectStore.getState().deleteFile(CH1.id);
    expect(fileIds()).toEqual([MAIN.id]);
  });
});
