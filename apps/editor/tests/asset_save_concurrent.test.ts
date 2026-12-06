// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import 'fake-indexeddb/auto';
import type { Project, AssetRef } from '@vn-engine/shared-types';
import { IndexedDBProjectRepository } from '../src/core/repositories/IndexedDBProjectRepository';
import { useProjectStore } from '../src/core/stores/projectStore';

/**
 * TASK-asset-identity Pha C1 (goldfish/quản lý): bảng duyệt nhập gọi onAddAsset cho từng dòng
 * mà không chờ nhau. saveAsset nhiều lần cùng lúc không được làm mất asset nào.
 */
describe('projectStore.saveAsset concurrent calls (Pha C1)', () => {
  it('keeps every asset when several saves with blobs run at the same time', async () => {
    const repo = new IndexedDBProjectRepository('test_concurrent_save_' + Date.now());
    const project: Project = {
      id: 'proj_concurrent_' + Date.now(),
      title: 'Concurrent Save',
      version: 1,
      ownerId: 'local-author',
      defaultLanguage: 'en',
      files: [],
      variables: [],
      assets: [],
      uiScreens: [],
      customScripts: [],
    };
    useProjectStore.getState().initProject(project, repo);

    const make = (id: string): AssetRef => ({
      id,
      category: 'background',
      ext: 'png',
      storageUrl: '',
      sizeBytes: 4,
    });

    await Promise.all(
      ['bg_a', 'bg_b', 'bg_c'].map(id =>
        useProjectStore.getState().saveAsset(make(id), new Blob([id], { type: 'image/png' })),
      ),
    );

    const ids = (useProjectStore.getState().project?.assets ?? []).map(a => a.id).sort();
    expect(ids).toEqual(['bg_a', 'bg_b', 'bg_c']);

    await repo.close();
  });
});
