// @vitest-environment jsdom
// apps/editor/tests/asset_legacy_reject.test.ts
// TASK-asset-identity Pha B2 - TC-36 (AC-32, mục 4.5 `IndexedDBProjectRepository`,
// `StudioWorkspacePage`, goldfish I-F7).
import '@testing-library/jest-dom';
import 'fake-indexeddb/auto';
import { createElement } from 'react';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import type { Project } from '@vn-engine/shared-types';
import { IndexedDBProjectRepository } from '../src/core/repositories/IndexedDBProjectRepository';
import { LegacyAssetFormatError } from '../src/core/contracts/repository';
import { useProjectStore } from '../src/core/stores/projectStore';
import { StudioWorkspacePage } from '../src/components/studio/StudioWorkspacePage';
import { setupTestStore } from './testStoreHelpers';

const LEGACY_MESSAGE = 'This project uses an outdated asset format.';

function uniqueDbName(): string {
  return `asset_legacy_${Date.now()}_${Math.random().toString(36).slice(2)}`;
}

function projectWithAssets(id: string, title: string, assets: unknown[]): Project {
  return {
    id,
    title,
    version: 1,
    ownerId: 'owner-1',
    defaultLanguage: 'en',
    files: [
      {
        id: `${id}-main`,
        name: 'main.vns',
        content: 'scene start {\n  "Hello."\n}\n',
        order: 0,
        version: 1,
      },
    ],
    variables: [],
    // Dữ liệu cũ không khớp type mới: ghi thẳng như editor bản trước đã ghi.
    assets: assets as Project['assets'],
    uiScreens: [],
    customScripts: [],
  };
}

/** Đọc thẳng bản ghi project trong IndexedDB, không qua repository. */
function readRawProject(dbName: string, id: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(dbName);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('projects', 'readonly');
      const req = tx.objectStore('projects').get(id);
      req.onsuccess = () => {
        resolve(req.result);
        db.close();
      };
      req.onerror = () => {
        reject(req.error);
        db.close();
      };
    };
  });
}

const LEGACY_CASES: Array<[string, unknown]> = [
  [
    'missing category (old name/type shape)',
    { id: 'bg_room', name: 'room.png', type: 'image', storageUrl: '', sizeBytes: 3 },
  ],
  ['missing ext', { id: 'bg_room', category: 'background', storageUrl: '', sizeBytes: 3 }],
  [
    'category outside the six kinds',
    { id: 'bg_room', category: 'other', ext: 'png', storageUrl: '', sizeBytes: 3 },
  ],
  [
    'id that breaks the id rules (file name as id)',
    { id: 'Room.png', category: 'background', ext: 'png', storageUrl: '', sizeBytes: 3 },
  ],
  [
    'non-sprite id with an expression segment',
    { id: 'bg.room', category: 'background', ext: 'png', storageUrl: '', sizeBytes: 3 },
  ],
];

describe('IndexedDBProjectRepository rejects legacy asset data (TC-36, AC-32)', () => {
  let dbName: string;
  let repo: IndexedDBProjectRepository;

  beforeEach(() => {
    dbName = uniqueDbName();
    repo = new IndexedDBProjectRepository(dbName);
  });

  afterEach(async () => {
    await repo.close();
  });

  it.each(LEGACY_CASES)(
    'TC-36: getProject throws LegacyAssetFormatError for an asset with %s',
    async (_label, legacyAsset) => {
      const legacy = projectWithAssets('legacy-1', 'Legacy', [
        { id: 'bg_ok', category: 'background', ext: 'png', storageUrl: '', sizeBytes: 1 },
        legacyAsset,
      ]);
      await repo.updateProject(legacy);
      await repo.saveAssetBlob('legacy-1', 'bg_ok', new Blob(['ok-bytes']));
      const rawBefore = await readRawProject(dbName, 'legacy-1');

      const attempt = repo.getProject('legacy-1');
      await expect(attempt).rejects.toBeInstanceOf(LegacyAssetFormatError);
      await expect(repo.getProject('legacy-1')).rejects.toThrow(LEGACY_MESSAGE);

      // Không ghi gì vào IndexedDB
      expect(await readRawProject(dbName, 'legacy-1')).toEqual(rawBefore);
      expect(await repo.getAssetBlob('legacy-1', 'bg_ok')).not.toBeNull();
      expect((await repo.listProjects()).map(p => p.id)).toContain('legacy-1');
    },
  );

  it('TC-36: a project whose assets follow the new shape still opens', async () => {
    const valid = projectWithAssets('valid-1', 'Valid', [
      { id: 'bg_room', category: 'background', ext: 'png', storageUrl: '', sizeBytes: 3 },
      { id: 'alice.happy', category: 'sprite', ext: 'png', storageUrl: '', sizeBytes: 3 },
    ]);
    await repo.updateProject(valid);

    const loaded = await repo.getProject('valid-1');
    expect(loaded?.assets.map(a => a.id).sort()).toEqual(['alice.happy', 'bg_room']);
  });
});

describe('StudioWorkspacePage shows the legacy error after a valid project (TC-36, AC-32, I-F7)', () => {
  let repo: IndexedDBProjectRepository;

  const validProject = projectWithAssets('proj-valid-a', 'Valid Project A', [
    { id: 'bg_room', category: 'background', ext: 'png', storageUrl: '', sizeBytes: 3 },
  ]);
  const legacyProject = projectWithAssets('proj-legacy-b', 'Legacy Project B', [
    { id: 'bg_room', name: 'room.png', type: 'image', storageUrl: '', sizeBytes: 3 },
  ]);

  beforeEach(async () => {
    setupTestStore();
    repo = new IndexedDBProjectRepository(uniqueDbName());
    await repo.updateProject(validProject);
    await repo.updateProject(legacyProject);
  });

  afterEach(async () => {
    await repo.close();
  });

  it('TC-36: switching from valid project A to legacy project B shows the error, not A', async () => {
    const { rerender } = render(
      createElement(StudioWorkspacePage, { projectId: validProject.id, repository: repo }),
    );

    expect(await screen.findByTestId('header-project-title')).toHaveTextContent('Valid Project A');
    expect(useProjectStore.getState().project?.id).toBe(validProject.id);

    rerender(createElement(StudioWorkspacePage, { projectId: legacyProject.id, repository: repo }));

    const errorState = await screen.findByTestId('studio-error-state');
    expect(errorState).toHaveTextContent(LEGACY_MESSAGE);
    expect(screen.queryByText('Valid Project A')).not.toBeInTheDocument();
    expect(screen.queryByTestId('header-project-title')).not.toBeInTheDocument();
    await waitFor(() => {
      expect(useProjectStore.getState().project).toBeNull();
    });
  });
});
