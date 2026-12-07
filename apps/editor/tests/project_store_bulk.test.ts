// apps/editor/tests/project_store_bulk.test.ts
// TASK-asset-identity Pha D2a - TC-34b (AC-30, AC-17): store `deleteAssets` và `setAssetsCategory`.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import 'fake-indexeddb/auto';
import type { AssetCategory, AssetRef, Project, ScriptFile } from '@vn-engine/shared-types';
import { IndexedDBProjectRepository } from '../src/core/repositories/IndexedDBProjectRepository';
import { useProjectStore } from '../src/core/stores/projectStore';
import { setupTestStore } from './testStoreHelpers';

const PROJECT_ID = 'proj-bulk';

function asset(id: string, category: AssetCategory, ext = 'png'): AssetRef {
  return { id, category, ext, storageUrl: `blob:${id}`, sizeBytes: 5 };
}

const scriptFile: ScriptFile = {
  id: 'file-main',
  name: 'main.vns',
  content: ['scene intro {', '  background bg_a', '  show alice.happy', '}'].join('\n'),
  order: 0,
  version: 1,
};

function makeProject(): Project {
  return {
    id: PROJECT_ID,
    title: 'Bulk Project',
    version: 1,
    ownerId: 'owner-1',
    defaultLanguage: 'en',
    files: [scriptFile],
    variables: [],
    assets: [
      asset('bg_a', 'background'),
      asset('bg_b', 'background'),
      asset('alice', 'sprite'),
      asset('alice.happy', 'sprite'),
      asset('logo_main', 'ui'),
      asset('theme', 'bgm', 'mp3'),
    ],
    uiScreens: [],
    customScripts: [],
    titleSettings: {
      backgroundAssetId: 'bg_a',
      logoAssetId: 'logo_main',
      bgmAssetId: 'theme',
    },
  };
}

let repo: IndexedDBProjectRepository;
let project: Project;

beforeEach(async () => {
  setupTestStore();
  repo = new IndexedDBProjectRepository(
    `project_store_bulk_${Date.now()}_${Math.random().toString(36).slice(2)}`,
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

function categoryOf(id: string): AssetCategory | undefined {
  return useProjectStore.getState().project?.assets.find(a => a.id === id)?.category;
}

/** Đếm số lần store phát thay đổi trong lúc chạy `fn`. */
async function countStoreUpdates(fn: () => unknown): Promise<number> {
  let count = 0;
  const unsubscribe = useProjectStore.subscribe(() => {
    count += 1;
  });
  try {
    await fn();
  } finally {
    unsubscribe();
  }
  return count;
}

describe('projectStore.deleteAssets (TC-34b, AC-30, AC-17)', () => {
  it('TC-34b: removes the metadata of every listed asset and keeps the others', async () => {
    await useProjectStore.getState().deleteAssets(['bg_a', 'alice.happy']);

    expect(storeAssetIds()).toEqual(['alice', 'bg_b', 'logo_main', 'theme']);
  });

  it('TC-34b: deletes the stored blob of every listed asset and keeps the other blobs', async () => {
    await useProjectStore.getState().deleteAssets(['bg_a', 'alice.happy']);

    expect(await repo.getAssetBlob(PROJECT_ID, 'bg_a')).toBeNull();
    expect(await repo.getAssetBlob(PROJECT_ID, 'alice.happy')).toBeNull();
    expect(await (await repo.getAssetBlob(PROJECT_ID, 'bg_b'))?.text()).toBe('bytes-bg_b');
    expect(await (await repo.getAssetBlob(PROJECT_ID, 'alice'))?.text()).toBe('bytes-alice');
  });

  it('TC-34b: clears every titleSettings field pointing at a deleted asset', async () => {
    await useProjectStore.getState().deleteAssets(['bg_a', 'logo_main', 'alice.happy']);

    expect(useProjectStore.getState().project?.titleSettings).toEqual({ bgmAssetId: 'theme' });
  });

  it('TC-34b: ignores ids that do not exist', async () => {
    await useProjectStore.getState().deleteAssets(['ghost', 'bg_b']);

    expect(storeAssetIds()).toEqual(['alice', 'alice.happy', 'bg_a', 'logo_main', 'theme']);
    expect(useProjectStore.getState().project?.titleSettings).toEqual({
      backgroundAssetId: 'bg_a',
      logoAssetId: 'logo_main',
      bgmAssetId: 'theme',
    });
  });

  it('TC-34b: marks the project dirty with a single store update and leaves the script untouched', async () => {
    expect(useProjectStore.getState().isDirty).toBe(false);

    const updates = await countStoreUpdates(() =>
      useProjectStore.getState().deleteAssets(['bg_a', 'alice.happy', 'theme']),
    );

    expect(updates).toBe(1);
    expect(useProjectStore.getState().isDirty).toBe(true);
    const files = useProjectStore.getState().project?.files;
    expect(files).toHaveLength(1);
    expect(files?.[0]).toBe(scriptFile);
  });
});

describe('projectStore.setAssetsCategory (TC-34b, AC-30)', () => {
  it('TC-34b: changes the category of the listed assets only', () => {
    useProjectStore.getState().setAssetsCategory(['bg_a', 'logo_main'], 'ui');

    expect(categoryOf('bg_a')).toBe('ui');
    expect(categoryOf('logo_main')).toBe('ui');
    expect(categoryOf('bg_b')).toBe('background');
    expect(categoryOf('alice')).toBe('sprite');
    expect(categoryOf('theme')).toBe('bgm');
    expect(storeAssetIds()).toEqual(['alice', 'alice.happy', 'bg_a', 'bg_b', 'logo_main', 'theme']);
  });

  it('TC-34b: ignores ids that do not exist and keeps the other asset fields', () => {
    useProjectStore.getState().setAssetsCategory(['ghost', 'bg_b'], 'ui');

    expect(storeAssetIds()).toEqual(['alice', 'alice.happy', 'bg_a', 'bg_b', 'logo_main', 'theme']);
    expect(useProjectStore.getState().project?.assets.find(a => a.id === 'bg_b')).toEqual({
      ...asset('bg_b', 'background'),
      category: 'ui',
    });
  });

  it('TC-34b: marks the project dirty with a single store update', async () => {
    expect(useProjectStore.getState().isDirty).toBe(false);

    const updates = await countStoreUpdates(() =>
      useProjectStore.getState().setAssetsCategory(['bg_a', 'bg_b'], 'ui'),
    );

    expect(updates).toBe(1);
    expect(useProjectStore.getState().isDirty).toBe(true);
  });
});

describe('projectStore.deleteAssets during slow blob deletes (goldfish D2a F1)', () => {
  it('TC-34b: keeps project edits made while blobs are being deleted', async () => {
    const originalDelete = repo.deleteAssetBlob.bind(repo);
    let release: () => void = () => undefined;
    const gate = new Promise<void>(resolve => {
      release = resolve;
    });
    repo.deleteAssetBlob = async (projectId: string, assetId: string) => {
      await gate;
      await originalDelete(projectId, assetId);
    };

    const pending = useProjectStore.getState().deleteAssets(['bg_b', 'logo_main']);

    // Người dùng sửa script và đổi category trong lúc blob còn đang được xoá.
    useProjectStore.getState().updateFileContent('file-main', 'scene intro {\n  "edited"\n}');
    useProjectStore.getState().setAssetsCategory(['alice'], 'background');

    release();
    await pending;

    const state = useProjectStore.getState().project;
    expect(state?.files.find(f => f.id === 'file-main')?.content).toBe(
      'scene intro {\n  "edited"\n}',
    );
    expect(categoryOf('alice')).toBe('background');
    expect(storeAssetIds()).toEqual(['alice', 'alice.happy', 'bg_a', 'theme']);
    expect(state?.titleSettings?.logoAssetId).toBeUndefined();
  });
});
