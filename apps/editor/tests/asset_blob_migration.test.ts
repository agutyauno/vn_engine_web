// TASK-BACKUP B0: nâng cấp IndexedDB v1 (blob khoá theo assetId) lên v2 (khoá theo project + asset).
import { describe, it, expect } from 'vitest';
import 'fake-indexeddb/auto';
import { IndexedDBProjectRepository } from '../src/core/repositories/IndexedDBProjectRepository';

const asset = (id: string) => ({
  id,
  name: `${id}.png`,
  type: 'image',
  storageUrl: '',
  sizeBytes: 3,
});

const project = (id: string, assetIds: string[]) => ({
  id,
  title: id,
  version: 1,
  ownerId: 'local-author',
  defaultLanguage: 'en',
  files: [],
  variables: [],
  assets: assetIds.map(asset),
  uiScreens: [],
  customScripts: [],
});

/** Dựng database đúng như phiên bản 1 của editor đã tạo. */
function seedVersion1(dbName: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(dbName, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore('projects', { keyPath: 'id' });
      db.createObjectStore('asset_blobs', { keyPath: 'id' });
    };
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction(['projects', 'asset_blobs'], 'readwrite');
      tx.objectStore('projects').put(project('p1', ['bg_room', 'only_p1', 'no_file']));
      tx.objectStore('projects').put(project('p2', ['bg_room']));
      for (const [id, text] of [
        ['bg_room', 'SHARED'],
        ['only_p1', 'ONE'],
        ['orphan', 'ORPHAN'],
      ] as const) {
        tx.objectStore('asset_blobs').put({
          id,
          blob: new Blob([text], { type: 'image/png' }),
          sizeBytes: text.length,
          mimeType: 'image/png',
          updatedAt: 1,
        });
      }
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => reject(tx.error);
    };
    request.onerror = () => reject(request.error);
  });
}

describe('IndexedDB upgrade from version 1', () => {
  it('TC-04: copies each referenced file to every project that uses it', async () => {
    const dbName = `migration_${Date.now()}_${Math.random()}`;
    await seedVersion1(dbName);

    const repo = new IndexedDBProjectRepository(dbName);
    const read = async (projectId: string, assetId: string) =>
      (await repo.getAssetBlob(projectId, assetId))?.text() ?? null;

    expect((await repo.listProjects()).map(p => p.id).sort()).toEqual(['p1', 'p2']);
    expect(await read('p1', 'bg_room')).toBe('SHARED');
    expect(await read('p2', 'bg_room')).toBe('SHARED');
    expect(await read('p1', 'only_p1')).toBe('ONE');
    expect(await read('p2', 'only_p1')).toBeNull();
    expect(await read('p1', 'no_file')).toBeNull();
    expect(await read('p1', 'orphan')).toBeNull();

    // Sau nâng cấp hai bản độc lập
    await repo.saveAssetBlob('p2', 'bg_room', new Blob(['CHANGED']));
    expect(await read('p1', 'bg_room')).toBe('SHARED');
    await repo.close();
  });

  it('TC-04: removes the old global file store', async () => {
    const dbName = `migration_store_${Date.now()}_${Math.random()}`;
    await seedVersion1(dbName);
    const repo = new IndexedDBProjectRepository(dbName);
    await repo.listProjects();
    await repo.close();

    const names = await new Promise<string[]>((resolve, reject) => {
      const request = indexedDB.open(dbName);
      request.onsuccess = () => {
        const result = Array.from(request.result.objectStoreNames);
        request.result.close();
        resolve(result);
      };
      request.onerror = () => reject(request.error);
    });

    expect(names.sort()).toEqual(['project_asset_blobs', 'projects']);
  });
});
