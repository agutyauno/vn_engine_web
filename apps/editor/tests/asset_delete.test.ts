// apps/editor/tests/asset_delete.test.ts
// TASK-asset-identity Pha B2 - TC-21 (AC-17, mục 4.5 `deleteAsset`, `deleteSprite`).
// TASK-safe-asset-delete Pha 1 - TC-03, TC-05..TC-09b (cuối file).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import type { AssetCategory, AssetRef, Project, ScriptFile } from '@vn-engine/shared-types';
import { IndexedDBProjectRepository } from '../src/core/repositories/IndexedDBProjectRepository';
import type { ProjectRepository } from '../src/core/contracts/repository';
import { useProjectStore, type DeleteAssetsResult } from '../src/core/stores/projectStore';
import { setupTestStore } from './testStoreHelpers';

const PROJECT_ID = 'proj-delete';

function asset(id: string, category: AssetCategory, ext = 'png'): AssetRef {
  return { id, category, ext, storageUrl: `blob:${id}`, sizeBytes: 5 };
}

const scriptFile: ScriptFile = {
  id: 'file-main',
  name: 'main.vns',
  content: [
    'scene intro {',
    '  background bg_a',
    '  show alice.happy',
    '  show alicia.x',
    '  hide alice',
    '  background alice_bg',
    '}',
  ].join('\n'),
  order: 0,
  version: 1,
};

function makeProject(): Project {
  return {
    id: PROJECT_ID,
    title: 'Delete Project',
    version: 1,
    ownerId: 'owner-1',
    defaultLanguage: 'en',
    files: [scriptFile],
    variables: [],
    assets: [
      asset('bg_a', 'background'),
      asset('alice', 'sprite'),
      asset('alice.happy', 'sprite'),
      asset('alicia.x', 'sprite'),
      asset('alice_bg', 'background'),
    ],
    uiScreens: [],
    customScripts: [],
    titleSettings: {
      backgroundAssetId: 'bg_a',
      logoAssetId: 'alice.happy',
    },
  };
}

let repo: IndexedDBProjectRepository;
let project: Project;

beforeEach(async () => {
  setupTestStore();
  repo = new IndexedDBProjectRepository(
    `asset_delete_${Date.now()}_${Math.random().toString(36).slice(2)}`,
  );
  project = makeProject();
  await repo.updateProject(structuredClone(project));
  for (const a of project.assets) {
    await repo.saveAssetBlob(PROJECT_ID, a.id, new Blob([`bytes-${a.id}`]));
  }
  useProjectStore.getState().initProject(project, repo);
});

afterEach(async () => {
  await repo.close();
});

function storeAssetIds(): string[] {
  return (useProjectStore.getState().project?.assets ?? []).map(a => a.id).sort();
}

describe('deleteAsset (TC-21, AC-17)', () => {
  it('TC-21: removes the metadata, the stored blob and every titleSettings field pointing at it', async () => {
    await useProjectStore.getState().deleteAsset('bg_a');

    expect(storeAssetIds()).toEqual(['alice', 'alice.happy', 'alice_bg', 'alicia.x']);
    expect(await repo.getAssetBlob(PROJECT_ID, 'bg_a')).toBeNull();
    expect(useProjectStore.getState().project?.titleSettings).toEqual({
      logoAssetId: 'alice.happy',
    });
    // Blob của asset khác còn nguyên
    expect(await (await repo.getAssetBlob(PROJECT_ID, 'alice_bg'))?.text()).toBe('bytes-alice_bg');
  });

  it('TC-21: leaves the script untouched', async () => {
    await useProjectStore.getState().deleteAsset('bg_a');

    const files = useProjectStore.getState().project?.files;
    expect(files).toHaveLength(1);
    expect(files?.[0]).toBe(scriptFile);
  });
});

describe('deleteSprite (TC-21, AC-17)', () => {
  it('TC-21: removes every variant of the sprite and nothing else', async () => {
    await useProjectStore.getState().deleteSprite('alice');

    expect(storeAssetIds()).toEqual(['alice_bg', 'alicia.x', 'bg_a']);
  });

  it('TC-21: removes the blobs of the deleted sprites only', async () => {
    await useProjectStore.getState().deleteSprite('alice');

    expect(await repo.getAssetBlob(PROJECT_ID, 'alice')).toBeNull();
    expect(await repo.getAssetBlob(PROJECT_ID, 'alice.happy')).toBeNull();
    expect(await (await repo.getAssetBlob(PROJECT_ID, 'alicia.x'))?.text()).toBe('bytes-alicia.x');
    expect(await (await repo.getAssetBlob(PROJECT_ID, 'alice_bg'))?.text()).toBe('bytes-alice_bg');
    expect(await (await repo.getAssetBlob(PROJECT_ID, 'bg_a'))?.text()).toBe('bytes-bg_a');
  });

  it('TC-21: clears titleSettings fields that pointed at a deleted sprite', async () => {
    await useProjectStore.getState().deleteSprite('alice');

    expect(useProjectStore.getState().project?.titleSettings).toEqual({
      backgroundAssetId: 'bg_a',
    });
  });

  it('TC-21: leaves the script untouched', async () => {
    await useProjectStore.getState().deleteSprite('alice');

    const files = useProjectStore.getState().project?.files;
    expect(files).toHaveLength(1);
    expect(files?.[0]).toBe(scriptFile);
  });
});

// ==========================================================================
// TASK-safe-asset-delete Pha 1
// ==========================================================================

const DEBOUNCE_MS = 1000;
const TYPED = 'scene intro {\n  "typed"\n}';
const TYPED_LATER = 'scene intro {\n  "typed later"\n}';

interface DeleteAction {
  name: 'deleteAsset' | 'deleteSprite' | 'deleteAssets';
  run: () => Promise<DeleteAssetsResult>;
  deletedIds: string[];
  /** Id còn lại theo thứ tự trong makeSafeProject. */
  keptIds: string[];
  titleSettings: Project['titleSettings'];
}

const ACTIONS: DeleteAction[] = [
  {
    name: 'deleteAsset',
    run: () => useProjectStore.getState().deleteAsset('bg_a'),
    deletedIds: ['bg_a'],
    keptIds: ['alice', 'alice.happy', 'alicia.sad', 'alice_bg', 'theme'],
    titleSettings: { logoAssetId: 'alice.happy', bgmAssetId: 'theme' },
  },
  {
    name: 'deleteSprite',
    run: () => useProjectStore.getState().deleteSprite('alice'),
    deletedIds: ['alice', 'alice.happy'],
    keptIds: ['bg_a', 'alicia.sad', 'alice_bg', 'theme'],
    titleSettings: { backgroundAssetId: 'bg_a', bgmAssetId: 'theme' },
  },
  {
    name: 'deleteAssets',
    run: () => useProjectStore.getState().deleteAssets(['bg_a', 'theme']),
    deletedIds: ['bg_a', 'theme'],
    keptIds: ['alice', 'alice.happy', 'alicia.sad', 'alice_bg'],
    titleSettings: { logoAssetId: 'alice.happy' },
  },
];

/** Như makeProject nhưng cả ba vai trò ở màn tiêu đề đều trỏ tới asset. */
function makeSafeProject(overrides: Partial<Project> = {}): Project {
  const base = makeProject();
  return {
    ...base,
    // 'x' là từ khoá nên 'alicia.x' không đọc lại được qua getProject
    assets: [
      asset('bg_a', 'background'),
      asset('alice', 'sprite'),
      asset('alice.happy', 'sprite'),
      asset('alicia.sad', 'sprite'),
      asset('alice_bg', 'background'),
      asset('theme', 'bgm', 'mp3'),
    ],
    titleSettings: { backgroundAssetId: 'bg_a', logoAssetId: 'alice.happy', bgmAssetId: 'theme' },
    editorSettings: { autoSave: true, autoSaveDebounceMs: DEBOUNCE_MS },
    ...overrides,
  };
}

interface Deferred {
  promise: Promise<void>;
  resolve: () => void;
  reject: (error: Error) => void;
}

// src xếp hàng các lần xoá bằng một chuỗi promise cấp module: mọi deferred phải được nhả sau mỗi test.
const openDeferreds: Deferred[] = [];
const startedDeletes: Array<Promise<unknown>> = [];

function deferred(): Deferred {
  let resolve: () => void = () => undefined;
  let reject: (error: Error) => void = () => undefined;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  const created: Deferred = { promise, resolve, reject };
  openDeferreds.push(created);
  return created;
}

/** Gọi một lần xoá và ghi nhớ nó để afterEach chờ xong. */
function start(run: () => Promise<DeleteAssetsResult>): Promise<DeleteAssetsResult> {
  const pending = run();
  startedDeletes.push(pending);
  return pending;
}

afterEach(async () => {
  // Đổi generation và huỷ timer trước, để lần xoá vừa nhả không hẹn tự lưu sang test sau
  useProjectStore.getState().clearProject();
  for (const d of openDeferreds.splice(0)) d.resolve();
  await Promise.allSettled(startedDeletes.splice(0));
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function typeScript(content: string): void {
  useProjectStore.getState().updateFileContent('file-main', content);
}

function currentScript(target: Project | null | undefined): string | undefined {
  return target?.files.find(f => f.id === 'file-main')?.content;
}

function idsOf(target: Project | null | undefined): string[] | undefined {
  return target?.assets.map(a => a.id);
}

describe('asset deletes against a real repository (TASK-safe-asset-delete)', () => {
  let safeProject: Project;

  beforeEach(async () => {
    safeProject = makeSafeProject();
    await repo.updateProject(structuredClone(safeProject));
    for (const a of safeProject.assets) {
      await repo.saveAssetBlob(PROJECT_ID, a.id, new Blob([`bytes-${a.id}`]));
    }
    useProjectStore.getState().initProject(safeProject, repo);
  });

  async function expectFilesGone(ids: readonly string[]): Promise<void> {
    for (const id of ids) {
      expect(await repo.getAssetBlob(PROJECT_ID, id)).toBeNull();
    }
  }

  async function expectFilesKept(ids: readonly string[]): Promise<void> {
    for (const id of ids) {
      expect(await (await repo.getAssetBlob(PROJECT_ID, id))?.text()).toBe(`bytes-${id}`);
    }
  }

  /** Giữ lần xoá đầu tiên lại trước khi nó ghi; các lần sau chạy thẳng. */
  function holdFirstDelete() {
    const original = repo.saveProjectWithAssetDeletions;
    const gate = deferred();
    const spy = vi
      .spyOn(repo, 'saveProjectWithAssetDeletions')
      .mockImplementationOnce(async (next, ids) => {
        await gate.promise;
        await original.call(repo, next, ids);
      });
    return { gate, spy };
  }

  describe.each(ACTIONS)('$name', action => {
    it('TC-03: assets, files and title settings are gone from the saved data without another save', async () => {
      const updateProject = vi.spyOn(repo, 'updateProject');

      const result = await start(action.run);

      // Đọc lại trước khi có bất kỳ saveProject nào
      expect(result).toEqual({ ok: true });
      expect(updateProject).not.toHaveBeenCalled();
      const saved = await repo.getProject(PROJECT_ID);
      expect(idsOf(saved)).toEqual(action.keptIds);
      expect(saved?.titleSettings).toEqual(action.titleSettings);
      expect(saved?.files).toEqual([scriptFile]);
      await expectFilesGone(action.deletedIds);
      await expectFilesKept(action.keptIds);

      const state = useProjectStore.getState();
      expect(idsOf(state.project)).toEqual(action.keptIds);
      expect(state.project?.titleSettings).toEqual(action.titleSettings);
      expect(state.project?.files[0]).toBe(scriptFile);
      expect(state.isDirty).toBe(false);
      expect(state.lastSavedProject).toBe(state.project);
    });

    it('TC-05: a rejected delete returns storage_error and changes nothing', async () => {
      const spy = vi
        .spyOn(repo, 'saveProjectWithAssetDeletions')
        .mockRejectedValue(new Error('quota exceeded'));

      const result = await start(action.run);

      expect(result).toEqual({ ok: false, reason: 'storage_error' });
      expect(spy).toHaveBeenCalledTimes(1);
      const state = useProjectStore.getState();
      expect(state.project).toBe(safeProject);
      expect(state.lastSavedProject).toBe(safeProject);
      expect(state.isDirty).toBe(false);
      await expectFilesKept([...action.deletedIds, ...action.keptIds]);
      expect(idsOf(await repo.getProject(PROJECT_ID))).toEqual(idsOf(safeProject));
    });

    it('TC-06: script and category edits made while waiting survive the delete and get saved', async () => {
      const { gate, spy } = holdFirstDelete();
      const pending = start(action.run);
      await vi.waitFor(() => expect(spy).toHaveBeenCalledTimes(1));

      typeScript(TYPED);
      useProjectStore.getState().setAssetsCategory(['alice_bg'], 'ui');
      gate.resolve();

      expect(await pending).toEqual({ ok: true });
      const state = useProjectStore.getState();
      expect(currentScript(state.project)).toBe(TYPED);
      expect(state.project?.assets.find(a => a.id === 'alice_bg')?.category).toBe('ui');
      expect(idsOf(state.project)).toEqual(action.keptIds);
      expect(state.project?.titleSettings).toEqual(action.titleSettings);
      expect(state.isDirty).toBe(true);
      // lastSavedProject là bản vừa ghi: đã mất asset, chưa có sửa đổi xen vào
      expect(idsOf(state.lastSavedProject)).toEqual(action.keptIds);
      expect(currentScript(state.lastSavedProject)).toBe(scriptFile.content);

      // Tự lưu của lần gõ xen vào vẫn chạy
      await vi.waitFor(
        async () => expect(currentScript(await repo.getProject(PROJECT_ID))).toBe(TYPED),
        { timeout: 4000 },
      );
      const saved = await repo.getProject(PROJECT_ID);
      expect(idsOf(saved)).toEqual(action.keptIds);
      expect(saved?.assets.find(a => a.id === 'alice_bg')?.category).toBe('ui');
    });

    it('TC-08: unsaved script edits are saved together with the delete', async () => {
      const updateProject = vi.spyOn(repo, 'updateProject');
      typeScript(TYPED);
      expect(useProjectStore.getState().isDirty).toBe(true);
      expect(useProjectStore.getState().dirtyFileIds).toEqual(['file-main']);

      expect(await start(action.run)).toEqual({ ok: true });

      const state = useProjectStore.getState();
      expect(state.isDirty).toBe(false);
      expect(state.dirtyFileIds).toEqual([]);
      expect(currentScript(state.project)).toBe(TYPED);
      expect(updateProject).not.toHaveBeenCalled();
      const saved = await repo.getProject(PROJECT_ID);
      expect(currentScript(saved)).toBe(TYPED);
      expect(idsOf(saved)).toEqual(action.keptIds);
    });
  });

  // Mỗi cặp dùng hai action khác nhau: cả ba phải chung một hàng đợi
  const PAIRS = [
    {
      name: 'deleteAsset then deleteSprite',
      first: () => useProjectStore.getState().deleteAsset('bg_a'),
      firstIds: ['bg_a'],
      second: () => useProjectStore.getState().deleteSprite('alice'),
      secondIds: ['alice', 'alice.happy'],
    },
    {
      name: 'deleteSprite then deleteAssets',
      first: () => useProjectStore.getState().deleteSprite('alice'),
      firstIds: ['alice', 'alice.happy'],
      second: () => useProjectStore.getState().deleteAssets(['bg_a', 'theme']),
      secondIds: ['bg_a', 'theme'],
    },
    {
      name: 'deleteAssets then deleteAsset',
      first: () => useProjectStore.getState().deleteAssets(['alice_bg', 'theme']),
      firstIds: ['alice_bg', 'theme'],
      second: () => useProjectStore.getState().deleteAsset('bg_a'),
      secondIds: ['bg_a'],
    },
  ];

  const ALL_IDS = ['bg_a', 'alice', 'alice.happy', 'alicia.sad', 'alice_bg', 'theme'];

  it.each(PAIRS)(
    'TC-09b: $name: the second waits for the first and both are deleted',
    async ({ first, firstIds, second, secondIds }) => {
      const { gate, spy } = holdFirstDelete();
      const firstPending = start(first);
      const secondPending = start(second);

      await vi.waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
      await new Promise(r => setTimeout(r, 30));
      expect(spy).toHaveBeenCalledTimes(1);

      gate.resolve();
      expect(await firstPending).toEqual({ ok: true });
      expect(await secondPending).toEqual({ ok: true });

      const kept = ALL_IDS.filter(id => !firstIds.includes(id) && !secondIds.includes(id));
      expect(spy).toHaveBeenCalledTimes(2);
      expect(idsOf(useProjectStore.getState().project)).toEqual(kept);
      expect(useProjectStore.getState().isDirty).toBe(false);
      expect(idsOf(await repo.getProject(PROJECT_ID))).toEqual(kept);
      await expectFilesGone([...firstIds, ...secondIds]);
      await expectFilesKept(kept);
    },
  );

  it.each(PAIRS)(
    'TC-09b: $name: a failed first delete keeps its assets and does not block the second',
    async ({ first, firstIds, second, secondIds }) => {
      const { gate, spy } = holdFirstDelete();
      const firstPending = start(first);
      const secondPending = start(second);
      await vi.waitFor(() => expect(spy).toHaveBeenCalledTimes(1));

      gate.reject(new Error('quota exceeded'));
      expect(await firstPending).toEqual({ ok: false, reason: 'storage_error' });
      expect(await secondPending).toEqual({ ok: true });

      const kept = ALL_IDS.filter(id => !secondIds.includes(id));
      expect(kept).toEqual(expect.arrayContaining(firstIds));
      expect(spy).toHaveBeenCalledTimes(2);
      expect(idsOf(useProjectStore.getState().project)).toEqual(kept);
      expect(idsOf(await repo.getProject(PROJECT_ID))).toEqual(kept);
      await expectFilesGone(secondIds);
      await expectFilesKept(kept);
    },
  );
});

// Đồng hồ giả nên dùng repository giả: fake-indexeddb cần timer thật.
describe('asset deletes and the auto-save timer (TASK-safe-asset-delete)', () => {
  let fakeRepo: ProjectRepository;
  let hold: Deferred;

  function createFakeRepo(): ProjectRepository {
    return {
      listProjects: vi.fn().mockResolvedValue([]),
      getProject: vi.fn().mockResolvedValue(null),
      createProject: vi.fn(),
      updateProject: vi.fn().mockResolvedValue(undefined),
      deleteProject: vi.fn().mockResolvedValue(undefined),
      duplicateProject: vi.fn(),
      getStorageUsage: vi.fn().mockResolvedValue({ usedBytes: 0, quotaBytes: 1000 }),
      getAssetBlob: vi.fn().mockResolvedValue(null),
      saveAssetBlob: vi.fn().mockResolvedValue(undefined),
      saveProjectWithAssetDeletions: vi.fn(() => hold.promise),
      createProjectWithAssets: vi.fn().mockResolvedValue(undefined),
      saveProjectWithAssetRenames: vi.fn().mockResolvedValue(undefined),
    };
  }

  beforeEach(() => {
    vi.useFakeTimers();
    hold = deferred();
    fakeRepo = createFakeRepo();
  });

  const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);
  const saves = () => vi.mocked(fakeRepo.updateProject).mock.calls.map(call => call[0]);
  const deleteCalls = () => vi.mocked(fakeRepo.saveProjectWithAssetDeletions).mock.calls;

  function init(overrides: Partial<Project> = {}): void {
    useProjectStore.getState().initProject(makeSafeProject(overrides), fakeRepo);
  }

  /** Bắt đầu xoá và chắc chắn lời gọi repository đang ở trạng thái chờ. */
  async function startHeld(
    run: () => Promise<DeleteAssetsResult>,
  ): Promise<Promise<DeleteAssetsResult>[]> {
    const pending = start(run);
    await advance(0);
    expect(deleteCalls()).toHaveLength(1);
    // Bọc trong mảng để await không chờ luôn lần xoá
    return [pending];
  }

  describe.each(ACTIONS)('$name', action => {
    describe('TC-07: switching projects while waiting', () => {
      // Cùng id asset với project cũ để việc xoá nhầm lộ ra
      const makeOther = () =>
        makeSafeProject({ id: 'proj-other', title: 'Other', files: [{ ...scriptFile }] });

      const OUTCOMES = [
        { outcome: 'succeeds', fails: false },
        { outcome: 'fails', fails: true },
      ];

      function settleHold(fails: boolean): void {
        if (fails) hold.reject(new Error('quota exceeded'));
        else hold.resolve();
      }

      function expectSwitchedResult(result: DeleteAssetsResult | undefined, fails: boolean): void {
        if (fails) expect(result?.ok).toBe(false);
        else expect(result).toEqual({ ok: false, reason: 'project_changed' });
      }

      it.each(OUTCOMES)(
        'TC-07: delete $outcome: the new project and its pending auto-save are untouched',
        async ({ fails }) => {
          init();
          // Project cũ cũng có hẹn giờ trước khi xoá
          typeScript(TYPED);
          const [pending] = await startHeld(action.run);

          useProjectStore.getState().initProject(makeOther(), fakeRepo);
          typeScript(TYPED_LATER);
          const typedProject = useProjectStore.getState().project;
          await advance(400);
          settleHold(fails);
          expectSwitchedResult(await pending, fails);

          const state = useProjectStore.getState();
          expect(state.project).toBe(typedProject);
          expect(state.isDirty).toBe(true);
          expect(state.dirtyFileIds).toEqual(['file-main']);

          // Hẹn giờ của project mới chạy đúng lúc, đúng một lần
          await advance(DEBOUNCE_MS - 401);
          expect(saves()).toHaveLength(0);
          await advance(1);
          expect(saves()).toHaveLength(1);
          expect(saves()[0]).toBe(typedProject);
          await advance(DEBOUNCE_MS * 5);
          expect(saves()).toHaveLength(1);
        },
      );

      it.each(OUTCOMES)(
        'TC-07: delete $outcome: a new project without edits is never saved',
        async ({ fails }) => {
          init();
          typeScript(TYPED);
          const [pending] = await startHeld(action.run);

          const other = makeOther();
          useProjectStore.getState().setProject(other);
          settleHold(fails);
          expectSwitchedResult(await pending, fails);

          await advance(DEBOUNCE_MS * 5);
          expect(saves()).toHaveLength(0);
          expect(useProjectStore.getState().project).toBe(other);
          expect(useProjectStore.getState().isDirty).toBe(false);
        },
      );

      it.each(OUTCOMES)(
        'TC-07: first delete $outcome: a queued delete does not run on the new project',
        async ({ fails }) => {
          init();
          const [pending] = await startHeld(() =>
            useProjectStore.getState().deleteAssets(['alice_bg']),
          );
          const queued = start(action.run);

          const other = makeOther();
          useProjectStore.getState().initProject(other, fakeRepo);
          settleHold(fails);
          expectSwitchedResult(await pending, fails);

          expect(await queued).toEqual({ ok: false, reason: 'project_changed' });
          expect(deleteCalls()).toHaveLength(1);
          expect(useProjectStore.getState().project).toBe(other);
          await advance(DEBOUNCE_MS * 5);
          expect(saves()).toHaveLength(0);
        },
      );

      it('TC-07: closing the project while waiting leaves the store empty', async () => {
        init();
        typeScript(TYPED);
        const [pending] = await startHeld(action.run);

        useProjectStore.getState().clearProject();
        hold.resolve();

        expect(await pending).toEqual({ ok: false, reason: 'project_changed' });
        expect(useProjectStore.getState().project).toBeNull();
        expect(useProjectStore.getState().isDirty).toBe(false);
        await advance(DEBOUNCE_MS * 5);
        expect(saves()).toHaveLength(0);
      });
    });

    describe('TC-09: pending auto-save', () => {
      it('TC-09: does not run while waiting, and runs once with the typed text after a failure', async () => {
        init();
        typeScript(TYPED);
        const [pending] = await startHeld(action.run);

        await advance(DEBOUNCE_MS * 3);
        expect(deleteCalls()).toHaveLength(1);
        expect(saves()).toHaveLength(0);

        hold.reject(new Error('quota exceeded'));
        expect(await pending).toEqual({ ok: false, reason: 'storage_error' });
        await advance(0);
        expect(saves()).toHaveLength(0);

        await advance(DEBOUNCE_MS);
        expect(saves()).toHaveLength(1);
        expect(currentScript(saves()[0])).toBe(TYPED);
        expect(idsOf(saves()[0])).toEqual(idsOf(makeSafeProject()));
        await advance(DEBOUNCE_MS * 5);
        expect(saves()).toHaveLength(1);
      });

      it('TC-09: does not run while waiting or after a successful delete', async () => {
        init();
        typeScript(TYPED);
        const [pending] = await startHeld(action.run);

        await advance(DEBOUNCE_MS * 3);
        expect(saves()).toHaveLength(0);

        hold.resolve();
        expect(await pending).toEqual({ ok: true });
        // Nội dung vừa gõ đã được lưu cùng lần xoá
        expect(currentScript(deleteCalls()[0]?.[0])).toBe(TYPED);
        await advance(DEBOUNCE_MS * 5);
        expect(saves()).toHaveLength(0);
      });

      it('TC-09: manual save mode never auto-saves after a failure', async () => {
        init({ editorSettings: { autoSave: false, autoSaveDebounceMs: DEBOUNCE_MS } });
        typeScript(TYPED);
        const [pending] = await startHeld(action.run);

        hold.reject(new Error('quota exceeded'));
        expect(await pending).toEqual({ ok: false, reason: 'storage_error' });
        await advance(DEBOUNCE_MS * 5);

        expect(saves()).toHaveLength(0);
        expect(useProjectStore.getState().isDirty).toBe(true);
      });

      it('TC-09: switching to manual save while waiting stops the auto-save after a failure', async () => {
        init();
        typeScript(TYPED);
        const [pending] = await startHeld(action.run);

        useProjectStore.getState().updateEditorSettings({ autoSave: false });
        hold.reject(new Error('quota exceeded'));
        expect(await pending).toEqual({ ok: false, reason: 'storage_error' });
        await advance(DEBOUNCE_MS * 5);

        expect(saves()).toHaveLength(0);
        expect(currentScript(useProjectStore.getState().project)).toBe(TYPED);
      });

      it('TC-09: a failure does not schedule an auto-save that was not pending before', async () => {
        init();
        // Có sửa đổi chưa lưu nhưng đổi tên project không hẹn tự lưu
        useProjectStore.getState().updateProjectMetadata({ title: 'Renamed' });
        const [pending] = await startHeld(action.run);

        hold.reject(new Error('quota exceeded'));
        expect(await pending).toEqual({ ok: false, reason: 'storage_error' });
        await advance(DEBOUNCE_MS * 5);

        expect(saves()).toHaveLength(0);
        expect(useProjectStore.getState().isDirty).toBe(true);
      });

      it('TC-09: typing again while waiting saves once, on its own schedule, with the latest text', async () => {
        init();
        typeScript(TYPED);
        const [pending] = await startHeld(action.run);
        await advance(DEBOUNCE_MS * 2);

        typeScript(TYPED_LATER);
        await advance(400);
        hold.reject(new Error('quota exceeded'));
        expect(await pending).toEqual({ ok: false, reason: 'storage_error' });

        await advance(DEBOUNCE_MS - 401);
        expect(saves()).toHaveLength(0);
        await advance(1);
        expect(saves()).toHaveLength(1);
        expect(currentScript(saves()[0])).toBe(TYPED_LATER);
        await advance(DEBOUNCE_MS * 5);
        expect(saves()).toHaveLength(1);
      });
    });
  });
});
