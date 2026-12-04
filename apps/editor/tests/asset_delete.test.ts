// apps/editor/tests/asset_delete.test.ts
// TASK-asset-identity Pha B2 - TC-21 (AC-17, mục 4.5 `deleteAsset`, `deleteSpriteCharacter`).
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import 'fake-indexeddb/auto';
import type { AssetCategory, AssetRef, Project, ScriptFile } from '@vn-engine/shared-types';
import { IndexedDBProjectRepository } from '../src/core/repositories/IndexedDBProjectRepository';
import { useProjectStore } from '../src/core/stores/projectStore';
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

describe('deleteSpriteCharacter (TC-21, AC-17)', () => {
  it('TC-21: removes every sprite of the character and nothing else', async () => {
    await useProjectStore.getState().deleteSpriteCharacter('alice');

    expect(storeAssetIds()).toEqual(['alice_bg', 'alicia.x', 'bg_a']);
  });

  it('TC-21: removes the blobs of the deleted sprites only', async () => {
    await useProjectStore.getState().deleteSpriteCharacter('alice');

    expect(await repo.getAssetBlob(PROJECT_ID, 'alice')).toBeNull();
    expect(await repo.getAssetBlob(PROJECT_ID, 'alice.happy')).toBeNull();
    expect(await (await repo.getAssetBlob(PROJECT_ID, 'alicia.x'))?.text()).toBe('bytes-alicia.x');
    expect(await (await repo.getAssetBlob(PROJECT_ID, 'alice_bg'))?.text()).toBe('bytes-alice_bg');
    expect(await (await repo.getAssetBlob(PROJECT_ID, 'bg_a'))?.text()).toBe('bytes-bg_a');
  });

  it('TC-21: clears titleSettings fields that pointed at a deleted sprite', async () => {
    await useProjectStore.getState().deleteSpriteCharacter('alice');

    expect(useProjectStore.getState().project?.titleSettings).toEqual({
      backgroundAssetId: 'bg_a',
    });
  });

  it('TC-21: leaves the script untouched', async () => {
    await useProjectStore.getState().deleteSpriteCharacter('alice');

    const files = useProjectStore.getState().project?.files;
    expect(files).toHaveLength(1);
    expect(files?.[0]).toBe(scriptFile);
  });
});
