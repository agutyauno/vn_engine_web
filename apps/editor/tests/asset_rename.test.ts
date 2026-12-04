// apps/editor/tests/asset_rename.test.ts
// TASK-asset-identity Pha B2 - TC-18, TC-19, TC-20 (AC-01, AC-14, AC-15, AC-16, mục 4.5).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import type {
  AssetCategory,
  AssetRef,
  Project,
  ProjectTitleSettings,
  ScriptFile,
} from '@vn-engine/shared-types';
import { Compiler } from '@vn-engine/dsl-compiler';
import { IndexedDBProjectRepository } from '../src/core/repositories/IndexedDBProjectRepository';
import { useProjectStore } from '../src/core/stores/projectStore';
import { buildAssetUsageIndex } from '../src/core/services/assetUsage';
import { applyScriptTextEdits, type ScriptTextEdit } from '../src/core/services/assetRename';
import { setupTestStore } from './testStoreHelpers';

const PROJECT_ID = 'proj-rename';

function asset(id: string, category: AssetCategory, ext = 'png'): AssetRef {
  return { id, category, ext, storageUrl: `blob:${id}`, sizeBytes: 10 + id.length };
}

function file(id: string, name: string, lines: string[], order = 0): ScriptFile {
  return { id, name, content: lines.join('\n'), order, version: 1 };
}

function makeProject(
  files: ScriptFile[],
  assets: AssetRef[],
  titleSettings?: ProjectTitleSettings,
): Project {
  return {
    id: PROJECT_ID,
    title: 'Rename Project',
    version: 1,
    ownerId: 'owner-1',
    defaultLanguage: 'en',
    files,
    variables: [],
    assets,
    uiScreens: [],
    customScripts: [],
    ...(titleSettings ? { titleSettings } : {}),
  };
}

function blobBytes(id: string): string {
  return `bytes-of-${id}`;
}

function uniqueDbName(): string {
  return `asset_rename_${Date.now()}_${Math.random().toString(36).slice(2)}`;
}

async function readBlobText(
  repo: IndexedDBProjectRepository,
  assetId: string,
): Promise<string | null> {
  const blob = await repo.getAssetBlob(PROJECT_ID, assetId);
  return blob ? await blob.text() : null;
}

/** Lưu project và blob của mọi asset vào IndexedDB thật (fake-indexeddb). */
async function seedRepository(
  dbName: string,
  project: Project,
): Promise<IndexedDBProjectRepository> {
  const repo = new IndexedDBProjectRepository(dbName);
  await repo.updateProject(structuredClone(project));
  for (const a of project.assets) {
    await repo.saveAssetBlob(project.id, a.id, new Blob([blobBytes(a.id)], { type: 'image/png' }));
  }
  return repo;
}

/** Compile script thật, dựng chỉ mục thật rồi đưa vào store để cờ cũ tắt. */
function loadIndex(project: Project): void {
  const result = new Compiler().compile(project.files, { assets: project.assets });
  expect(result.assetReferences).toBeDefined();
  const index = buildAssetUsageIndex(
    result.assetReferences ?? [],
    project.assets,
    project.titleSettings,
  );
  useProjectStore.getState().applyAssetUsage(index, project.files);
  expect(useProjectStore.getState().assetUsageStale).toBe(false);
}

interface Harness {
  dbName: string;
  repo: IndexedDBProjectRepository;
  project: Project;
}

async function setup(project: Project, opts: { index?: boolean } = {}): Promise<Harness> {
  const dbName = uniqueDbName();
  const repo = await seedRepository(dbName, project);
  useProjectStore.getState().initProject(project, repo);
  if (opts.index !== false) {
    loadIndex(project);
  }
  return { dbName, repo, project };
}

/** Repository mới mở trên cùng DB, để chắc dữ liệu đã thật sự nằm trong IndexedDB. */
async function reopen(dbName: string): Promise<IndexedDBProjectRepository> {
  return new IndexedDBProjectRepository(dbName);
}

function storeFile(id: string): ScriptFile | undefined {
  return useProjectStore.getState().project?.files.find(f => f.id === id);
}

function storeAssetIds(): string[] {
  return (useProjectStore.getState().project?.assets ?? []).map(a => a.id).sort();
}

/**
 * Làm `put` của mọi object store ném lỗi khi giá trị là project (có `files`), để giả lập
 * transaction hỏng đúng lúc ghi project. Ghi blob vẫn đi qua bình thường.
 */
function breakProjectPut() {
  const originalPut = IDBObjectStore.prototype.put;
  return vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: IDBObjectStore,
    value: unknown,
    key?: IDBValidKey,
  ) {
    if (value !== null && typeof value === 'object' && 'files' in value) {
      throw new DOMException('Simulated project write failure', 'DataError');
    }
    return originalPut.call(this, value, key);
  });
}

const openRepos: IndexedDBProjectRepository[] = [];

beforeEach(() => {
  setupTestStore();
});

afterEach(async () => {
  vi.restoreAllMocks();
  for (const repo of openRepos.splice(0)) {
    await repo.close();
  }
});

function track<T extends IndexedDBProjectRepository>(repo: T): T {
  openRepos.push(repo);
  return repo;
}

// ---------------------------------------------------------------------------
// TC-18: Rename một asset
// ---------------------------------------------------------------------------

describe('renameAsset (TC-18, AC-14)', () => {
  // DSL không cho hai lệnh trên cùng một dòng ngoài khối `{ ... }`, nên hai tham chiếu
  // cùng dòng được tạo bằng `if (true) { background bg_a } else { background bg_a }`.
  const mainFile = file('file-main', 'main.vns', [
    'scene intro {',
    '  background bg_a',
    '  "The bg_a sign stays as plain text."',
    '  if (true) { background bg_a } else { background bg_a }',
    '  background bg_other',
    '}',
  ]);
  const chapterFile = file(
    'file-chap',
    'chapter2.vns',
    ['scene chapter_two {', '  inspect bg_a {', '    "A clue."', '  }', '}'],
    1,
  );
  const untouchedFile = file(
    'file-notes',
    'notes.vns',
    ['scene notes {', '  background bg_other', '}'],
    2,
  );

  const expectedMain = [
    'scene intro {',
    '  background bg_b',
    '  "The bg_a sign stays as plain text."',
    '  if (true) { background bg_b } else { background bg_b }',
    '  background bg_other',
    '}',
  ].join('\n');
  const expectedChapter = [
    'scene chapter_two {',
    '  inspect bg_b {',
    '    "A clue."',
    '  }',
    '}',
  ].join('\n');

  function project(): Project {
    return makeProject(
      [mainFile, chapterFile, untouchedFile],
      [asset('bg_a', 'background'), asset('bg_other', 'background')],
      { backgroundAssetId: 'bg_a', logoAssetId: 'bg_other' },
    );
  }

  it('TC-18: rewrites every exact reference across two files, including two on the same line', async () => {
    const h = await setup(project());
    track(h.repo);

    const result = await useProjectStore.getState().renameAsset('bg_a', 'bg_b');

    expect(result).toEqual({ ok: true });
    expect(storeFile('file-main')?.content).toBe(expectedMain);
    expect(storeFile('file-chap')?.content).toBe(expectedChapter);
    expect(storeFile('file-main')?.version).toBe(2);
    expect(storeFile('file-chap')?.version).toBe(2);
  });

  it('TC-18: a file without references keeps the same object and version', async () => {
    const h = await setup(project());
    track(h.repo);

    await useProjectStore.getState().renameAsset('bg_a', 'bg_b');

    expect(storeFile('file-notes')).toBe(untouchedFile);
    expect(storeFile('file-notes')?.version).toBe(1);
  });

  it('TC-18: updates asset metadata and titleSettings in the store', async () => {
    const h = await setup(project());
    track(h.repo);

    await useProjectStore.getState().renameAsset('bg_a', 'bg_b');

    const state = useProjectStore.getState();
    expect(storeAssetIds()).toEqual(['bg_b', 'bg_other']);
    expect(state.project?.assets.find(a => a.id === 'bg_b')).toMatchObject({
      category: 'background',
      ext: 'png',
      sizeBytes: asset('bg_a', 'background').sizeBytes,
    });
    expect(state.project?.titleSettings).toEqual({
      backgroundAssetId: 'bg_b',
      logoAssetId: 'bg_other',
    });
  });

  it('TC-18: persists project and moves the blob key in IndexedDB (read back from a new repository)', async () => {
    const h = await setup(project());
    track(h.repo);

    await useProjectStore.getState().renameAsset('bg_a', 'bg_b');

    const fresh = track(await reopen(h.dbName));
    expect(await readBlobText(fresh, 'bg_b')).toBe(blobBytes('bg_a'));
    expect(await fresh.getAssetBlob(PROJECT_ID, 'bg_a')).toBeNull();
    expect(await readBlobText(fresh, 'bg_other')).toBe(blobBytes('bg_other'));

    const stored = await fresh.getProject(PROJECT_ID);
    expect(stored?.assets.map(a => a.id).sort()).toEqual(['bg_b', 'bg_other']);
    expect(stored?.titleSettings).toEqual({ backgroundAssetId: 'bg_b', logoAssetId: 'bg_other' });
    expect(stored?.files.find(f => f.id === 'file-main')?.content).toBe(expectedMain);
    expect(stored?.files.find(f => f.id === 'file-chap')?.content).toBe(expectedChapter);
    expect(stored?.files.find(f => f.id === 'file-notes')?.content).toBe(untouchedFile.content);
  });

  it('TC-18: after a saved rename the store is clean and the usage index is stale', async () => {
    const h = await setup(project());
    track(h.repo);

    await useProjectStore.getState().renameAsset('bg_a', 'bg_b');

    const state = useProjectStore.getState();
    expect(state.isDirty).toBe(false);
    expect(state.dirtyFileIds).toEqual([]);
    expect(state.assetUsageStale).toBe(true);
  });

  it('TC-18: renaming alice.happy does not touch `show alice` when there is no default sprite', async () => {
    const scene = file('file-main', 'main.vns', [
      'scene intro {',
      '  show alice',
      '  show alice.happy',
      '}',
    ]);
    const h = await setup(makeProject([scene], [asset('alice.happy', 'sprite')]));
    track(h.repo);

    const result = await useProjectStore.getState().renameAsset('alice.happy', 'alice.joy');

    expect(result).toEqual({ ok: true });
    expect(storeFile('file-main')?.content).toBe(
      ['scene intro {', '  show alice', '  show alice.joy', '}'].join('\n'),
    );
    expect(storeAssetIds()).toEqual(['alice.joy']);
  });
});

// ---------------------------------------------------------------------------
// TC-19: Rename nhân vật
// ---------------------------------------------------------------------------

describe('renameSpriteCharacter (TC-19, AC-15)', () => {
  const mainFile = file('file-main', 'main.vns', [
    'scene intro {',
    '  show alice',
    '  show alice.happy(position: "left")',
    '  "alice waves at the alice_room door."',
    '  hide alice',
    '  inspect alice {',
    '    "Hm."',
    '  }',
    '  background alice_room',
    '}',
  ]);
  const chapterFile = file(
    'file-chap',
    'chapter2.vns',
    ['scene chapter_two {', '  show alice.sad', '  hide alice', '}'],
    1,
  );

  const expectedMain = [
    'scene intro {',
    '  show alicia',
    '  show alicia.happy(position: "left")',
    '  "alice waves at the alice_room door."',
    '  hide alicia',
    '  inspect alicia {',
    '    "Hm."',
    '  }',
    '  background alice_room',
    '}',
  ].join('\n');
  const expectedChapter = ['scene chapter_two {', '  show alicia.sad', '  hide alicia', '}'].join(
    '\n',
  );

  function project(): Project {
    return makeProject(
      [mainFile, chapterFile],
      [
        asset('alice', 'sprite'),
        asset('alice.happy', 'sprite'),
        asset('alice.sad', 'sprite'),
        asset('alice_room', 'background'),
      ],
      { logoAssetId: 'alice.happy', backgroundAssetId: 'alice_room' },
    );
  }

  it('TC-19: renames the character prefix in every show/hide/inspect and keeps expressions and arguments', async () => {
    const h = await setup(project());
    track(h.repo);

    const result = await useProjectStore.getState().renameSpriteCharacter('alice', 'alicia');

    expect(result).toEqual({ ok: true });
    expect(storeFile('file-main')?.content).toBe(expectedMain);
    expect(storeFile('file-chap')?.content).toBe(expectedChapter);
  });

  it('TC-19: renames alice, alice.happy, alice.sad and leaves the alice_room background alone', async () => {
    const h = await setup(project());
    track(h.repo);

    await useProjectStore.getState().renameSpriteCharacter('alice', 'alicia');

    expect(storeAssetIds()).toEqual(['alice_room', 'alicia', 'alicia.happy', 'alicia.sad']);
    expect(useProjectStore.getState().project?.titleSettings).toEqual({
      logoAssetId: 'alicia.happy',
      backgroundAssetId: 'alice_room',
    });
  });

  it('TC-19: moves the blob of each expression to its new key in IndexedDB', async () => {
    const h = await setup(project());
    track(h.repo);

    await useProjectStore.getState().renameSpriteCharacter('alice', 'alicia');

    const fresh = track(await reopen(h.dbName));
    for (const [from, to] of [
      ['alice', 'alicia'],
      ['alice.happy', 'alicia.happy'],
      ['alice.sad', 'alicia.sad'],
    ] as const) {
      expect(await readBlobText(fresh, to)).toBe(blobBytes(from));
      expect(await fresh.getAssetBlob(PROJECT_ID, from)).toBeNull();
    }
    expect(await readBlobText(fresh, 'alice_room')).toBe(blobBytes('alice_room'));

    const stored = await fresh.getProject(PROJECT_ID);
    expect(stored?.assets.map(a => a.id).sort()).toEqual([
      'alice_room',
      'alicia',
      'alicia.happy',
      'alicia.sad',
    ]);
    expect(stored?.files.find(f => f.id === 'file-main')?.content).toBe(expectedMain);
  });

  it('TC-19: after a saved character rename the store is clean and the usage index is stale', async () => {
    const h = await setup(project());
    track(h.repo);

    await useProjectStore.getState().renameSpriteCharacter('alice', 'alicia');

    const state = useProjectStore.getState();
    expect(state.isDirty).toBe(false);
    expect(state.dirtyFileIds).toEqual([]);
    expect(state.assetUsageStale).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// TC-20: Rename bị từ chối
// ---------------------------------------------------------------------------

describe('rename rejections (TC-20, AC-01, AC-14, AC-16)', () => {
  const mainFile = file('file-main', 'main.vns', [
    'scene intro {',
    '  background bg_a',
    '  show alice.happy',
    '  hide alice',
    '}',
  ]);

  function project(extraAssets: AssetRef[] = []): Project {
    return makeProject(
      [mainFile],
      [
        asset('bg_a', 'background'),
        asset('bg_other', 'background'),
        asset('alice.happy', 'sprite'),
        ...extraAssets,
      ],
      { backgroundAssetId: 'bg_a' },
    );
  }

  /** Không có gì thay đổi: store giữ đúng object, IndexedDB giữ project và blob cũ. */
  async function expectNothingChanged(
    h: Harness,
    before: ReturnType<typeof useProjectStore.getState>,
  ) {
    const after = useProjectStore.getState();
    expect(after.project).toBe(before.project);
    expect(after.assetUsage).toBe(before.assetUsage);
    expect(after.isDirty).toBe(before.isDirty);

    const fresh = track(await reopen(h.dbName));
    const stored = await fresh.getProject(PROJECT_ID);
    expect(stored?.files).toEqual(h.project.files);
    expect(stored?.assets.map(a => a.id).sort()).toEqual(h.project.assets.map(a => a.id).sort());
    expect(stored?.titleSettings).toEqual(h.project.titleSettings);
    for (const a of h.project.assets) {
      expect(await readBlobText(fresh, a.id)).toBe(blobBytes(a.id));
    }
  }

  it.each([
    ['Bad', 'invalid_segment'],
    ['loop', 'reserved_word'],
    ['bg_other', 'duplicate'],
    ['alice', 'character_conflict'],
  ] as const)(
    'TC-20: renameAsset to %s is rejected with reason %s and nothing changes',
    async (newId, reason) => {
      const h = await setup(project());
      track(h.repo);
      const before = useProjectStore.getState();

      const result = await useProjectStore.getState().renameAsset('bg_a', newId);

      expect(result).toEqual({ ok: false, reason });
      await expectNothingChanged(h, before);
    },
  );

  it.each([
    ['Alicia', 'invalid_segment'],
    ['loop', 'reserved_word'],
    ['bg_other', 'character_conflict'],
  ] as const)(
    'TC-20: renameSpriteCharacter to %s is rejected with reason %s and nothing changes',
    async (newName, reason) => {
      const h = await setup(project());
      track(h.repo);
      const before = useProjectStore.getState();

      const result = await useProjectStore.getState().renameSpriteCharacter('alice', newName);

      expect(result).toEqual({ ok: false, reason });
      await expectNothingChanged(h, before);
    },
  );

  it('TC-20: a character rename where one new id collides rejects the whole rename', async () => {
    const h = await setup(project([asset('alicia.happy', 'sprite')]));
    track(h.repo);
    const before = useProjectStore.getState();

    const result = await useProjectStore.getState().renameSpriteCharacter('alice', 'alicia');

    expect(result).toEqual({ ok: false, reason: 'duplicate' });
    await expectNothingChanged(h, before);
  });

  it('TC-20: rename is blocked with stale_index while the usage index is stale', async () => {
    const h = await setup(project());
    track(h.repo);
    // Lần compile không dựng được AST: giữ chỉ mục, bật cờ cũ.
    useProjectStore.getState().applyAssetUsage(null, h.project.files);
    expect(useProjectStore.getState().assetUsageStale).toBe(true);
    const before = useProjectStore.getState();

    expect(await useProjectStore.getState().renameAsset('bg_a', 'bg_b')).toEqual({
      ok: false,
      reason: 'stale_index',
    });
    expect(await useProjectStore.getState().renameSpriteCharacter('alice', 'alicia')).toEqual({
      ok: false,
      reason: 'stale_index',
    });
    await expectNothingChanged(h, before);
  });

  it('TC-20: rename is blocked with stale_index when there is no usage index yet', async () => {
    const h = await setup(project(), { index: false });
    track(h.repo);
    expect(useProjectStore.getState().assetUsage).toBeNull();
    const before = useProjectStore.getState();

    expect(await useProjectStore.getState().renameAsset('bg_a', 'bg_b')).toEqual({
      ok: false,
      reason: 'stale_index',
    });
    expect(await useProjectStore.getState().renameSpriteCharacter('alice', 'alicia')).toEqual({
      ok: false,
      reason: 'stale_index',
    });
    await expectNothingChanged(h, before);
  });

  it('TC-20: renaming an id that does not exist returns not_found', async () => {
    const h = await setup(project());
    track(h.repo);
    const before = useProjectStore.getState();

    expect(await useProjectStore.getState().renameAsset('bg_missing', 'bg_b')).toEqual({
      ok: false,
      reason: 'not_found',
    });
    expect(await useProjectStore.getState().renameSpriteCharacter('nobody', 'somebody')).toEqual({
      ok: false,
      reason: 'not_found',
    });
    await expectNothingChanged(h, before);
  });

  it('TC-20: a failed transaction returns storage_error and leaves IndexedDB and the store unchanged', async () => {
    const h = await setup(project());
    track(h.repo);
    const before = useProjectStore.getState();

    const putSpy = breakProjectPut();
    const result = await useProjectStore.getState().renameAsset('bg_a', 'bg_b');
    putSpy.mockRestore();

    expect(result).toEqual({ ok: false, reason: 'storage_error' });
    await expectNothingChanged(h, before);
  });

  it('TC-20: a failed transaction during a character rename returns storage_error and changes nothing', async () => {
    const h = await setup(project());
    track(h.repo);
    const before = useProjectStore.getState();

    const putSpy = breakProjectPut();
    const result = await useProjectStore.getState().renameSpriteCharacter('alice', 'alicia');
    putSpy.mockRestore();

    expect(result).toEqual({ ok: false, reason: 'storage_error' });
    await expectNothingChanged(h, before);
  });

  it('TC-20: a repository that rejects the save leaves the store unchanged and returns storage_error', async () => {
    const h = await setup(project());
    track(h.repo);
    vi.spyOn(h.repo, 'saveProjectWithAssetRenames').mockRejectedValue(new Error('disk full'));
    const before = useProjectStore.getState();

    const result = await useProjectStore.getState().renameAsset('bg_a', 'bg_b');

    expect(result).toEqual({ ok: false, reason: 'storage_error' });
    expect(useProjectStore.getState().project).toBe(before.project);
    expect(useProjectStore.getState().assetUsage).toBe(before.assetUsage);
  });

  it('TC-20: the store hands the renamed project and the rename pairs to saveProjectWithAssetRenames', async () => {
    const h = await setup(project());
    track(h.repo);
    const saveSpy = vi.spyOn(h.repo, 'saveProjectWithAssetRenames');

    await useProjectStore.getState().renameAsset('bg_a', 'bg_b');

    expect(saveSpy).toHaveBeenCalledTimes(1);
    const [savedProject, renames] = saveSpy.mock.calls[0]!;
    expect(renames).toEqual([{ from: 'bg_a', to: 'bg_b' }]);
    expect(savedProject.assets.map(a => a.id).sort()).toEqual(['alice.happy', 'bg_b', 'bg_other']);
    expect(savedProject).toBe(useProjectStore.getState().project);
  });
});

// ---------------------------------------------------------------------------
// IndexedDBProjectRepository.saveProjectWithAssetRenames (AC-14, một transaction)
// ---------------------------------------------------------------------------

describe('IndexedDBProjectRepository.saveProjectWithAssetRenames (TC-20, AC-14)', () => {
  function baseProject(): Project {
    return makeProject(
      [file('file-main', 'main.vns', ['scene intro {', '  background bg_a', '}'])],
      [asset('bg_a', 'background'), asset('bg_c', 'background')],
    );
  }

  function renamedProject(): Project {
    const p = baseProject();
    return {
      ...p,
      title: 'Renamed Title',
      files: [{ ...p.files[0]!, content: 'scene intro {\n  background bg_b\n}', version: 2 }],
      assets: [asset('bg_b', 'background'), asset('bg_c', 'background')],
    };
  }

  it('TC-20: moves the blob to the new key, deletes the old key and writes the project in one call', async () => {
    const dbName = uniqueDbName();
    const repo = track(await seedRepository(dbName, baseProject()));
    // Project khác dùng cùng assetId: không bị đụng tới.
    await repo.saveAssetBlob('other-project', 'bg_a', new Blob(['other-bytes']));

    await repo.saveProjectWithAssetRenames(renamedProject(), [{ from: 'bg_a', to: 'bg_b' }]);

    const fresh = track(await reopen(dbName));
    expect(await readBlobText(fresh, 'bg_b')).toBe(blobBytes('bg_a'));
    expect(await fresh.getAssetBlob(PROJECT_ID, 'bg_a')).toBeNull();
    expect(await readBlobText(fresh, 'bg_c')).toBe(blobBytes('bg_c'));
    expect(await (await fresh.getAssetBlob('other-project', 'bg_a'))?.text()).toBe('other-bytes');

    const stored = await fresh.getProject(PROJECT_ID);
    expect(stored?.title).toBe('Renamed Title');
    expect(stored?.assets.map(a => a.id).sort()).toEqual(['bg_b', 'bg_c']);
    expect(stored?.files[0]?.content).toBe('scene intro {\n  background bg_b\n}');
  });

  it('TC-20: moves several blobs in one call (character rename)', async () => {
    const dbName = uniqueDbName();
    const source = makeProject([], [asset('alice', 'sprite'), asset('alice.happy', 'sprite')]);
    const repo = track(await seedRepository(dbName, source));

    await repo.saveProjectWithAssetRenames(
      { ...source, assets: [asset('alicia', 'sprite'), asset('alicia.happy', 'sprite')] },
      [
        { from: 'alice', to: 'alicia' },
        { from: 'alice.happy', to: 'alicia.happy' },
      ],
    );

    const fresh = track(await reopen(dbName));
    expect(await readBlobText(fresh, 'alicia')).toBe(blobBytes('alice'));
    expect(await readBlobText(fresh, 'alicia.happy')).toBe(blobBytes('alice.happy'));
    expect(await fresh.getAssetBlob(PROJECT_ID, 'alice')).toBeNull();
    expect(await fresh.getAssetBlob(PROJECT_ID, 'alice.happy')).toBeNull();
  });

  it('TC-20: a rename whose asset has no stored blob still writes the project', async () => {
    const dbName = uniqueDbName();
    const repo = track(new IndexedDBProjectRepository(dbName));
    await repo.updateProject(baseProject());

    await repo.saveProjectWithAssetRenames(renamedProject(), [{ from: 'bg_a', to: 'bg_b' }]);

    const fresh = track(await reopen(dbName));
    expect(await fresh.getAssetBlob(PROJECT_ID, 'bg_b')).toBeNull();
    expect((await fresh.getProject(PROJECT_ID))?.title).toBe('Renamed Title');
  });

  it('TC-20: when writing the project fails, the call rejects and neither blobs nor project change', async () => {
    const dbName = uniqueDbName();
    const repo = track(await seedRepository(dbName, baseProject()));

    const putSpy = breakProjectPut();
    await expect(
      repo.saveProjectWithAssetRenames(renamedProject(), [{ from: 'bg_a', to: 'bg_b' }]),
    ).rejects.toBeDefined();
    putSpy.mockRestore();

    const fresh = track(await reopen(dbName));
    expect(await readBlobText(fresh, 'bg_a')).toBe(blobBytes('bg_a'));
    expect(await fresh.getAssetBlob(PROJECT_ID, 'bg_b')).toBeNull();
    expect(await readBlobText(fresh, 'bg_c')).toBe(blobBytes('bg_c'));
    const stored = await fresh.getProject(PROJECT_ID);
    expect(stored?.title).toBe('Rename Project');
    expect(stored?.assets.map(a => a.id).sort()).toEqual(['bg_a', 'bg_c']);
    expect(stored?.files[0]?.content).toBe('scene intro {\n  background bg_a\n}');
  });
});

// ---------------------------------------------------------------------------
// applyScriptTextEdits (helper thuần của Rename)
// ---------------------------------------------------------------------------

describe('applyScriptTextEdits (TC-18, TC-19, mục 4.5)', () => {
  const fileA = (content: string): ScriptFile => ({
    id: 'a',
    name: 'a.vns',
    content,
    order: 0,
    version: 3,
  });
  const fileB: ScriptFile = {
    id: 'b',
    name: 'b.vns',
    content: 'untouched bg_a',
    order: 1,
    version: 7,
  };

  it('TC-18: applies several edits on one line whose lengths change', () => {
    // "  if (true) { background bg_a } else { background bg_a }"
    //   cột 26..30 và 51..55 (cột đếm từ 1, endCol ngay sau ký tự cuối)
    const line = '  if (true) { background bg_a } else { background bg_a }';
    const edits: ScriptTextEdit[] = [
      { fileId: 'a', line: 1, col: 26, endCol: 30, text: 'bg_longer_name' },
      { fileId: 'a', line: 1, col: 51, endCol: 55, text: 'b' },
    ];

    const [out] = applyScriptTextEdits([fileA(line)], edits);

    expect(out?.content).toBe('  if (true) { background bg_longer_name } else { background b }');
  });

  it('TC-18: applies edits regardless of the order they are given in', () => {
    const content = ['x bg_a bg_a', 'y bg_a'].join('\n');
    const edits: ScriptTextEdit[] = [
      { fileId: 'a', line: 1, col: 3, endCol: 7, text: 'bg_b2' },
      { fileId: 'a', line: 2, col: 3, endCol: 7, text: 'bg_b2' },
      { fileId: 'a', line: 1, col: 8, endCol: 12, text: 'bg_b2' },
    ];

    const [out] = applyScriptTextEdits([fileA(content)], edits);

    expect(out?.content).toBe(['x bg_b2 bg_b2', 'y bg_b2'].join('\n'));
  });

  it('TC-19: applies edits across many lines and keeps the rest of each line', () => {
    const content = [
      'scene intro {',
      '  show alice.happy(position: "left")',
      '  hide alice',
      '}',
    ].join('\n');
    const edits: ScriptTextEdit[] = [
      { fileId: 'a', line: 2, col: 8, endCol: 13, text: 'alicia' },
      { fileId: 'a', line: 3, col: 8, endCol: 13, text: 'al' },
    ];

    const [out] = applyScriptTextEdits([fileA(content)], edits);

    expect(out?.content).toBe(
      ['scene intro {', '  show alicia.happy(position: "left")', '  hide al', '}'].join('\n'),
    );
  });

  it('TC-18: keeps CRLF line endings when the file uses them', () => {
    const content = ['scene intro {', '  background bg_a', '  background bg_a', '}'].join('\r\n');
    const edits: ScriptTextEdit[] = [
      { fileId: 'a', line: 2, col: 14, endCol: 18, text: 'bg_new' },
      { fileId: 'a', line: 3, col: 14, endCol: 18, text: 'bg_new' },
    ];

    const [out] = applyScriptTextEdits([fileA(content)], edits);

    expect(out?.content).toBe(
      ['scene intro {', '  background bg_new', '  background bg_new', '}'].join('\r\n'),
    );
  });

  it('TC-18: bumps the version of edited files only and keeps untouched files as the same object', () => {
    const a = fileA('background bg_a');
    const input = [a, fileB];
    const out = applyScriptTextEdits(input, [
      { fileId: 'a', line: 1, col: 12, endCol: 16, text: 'bg_b' },
    ]);

    expect(out).toHaveLength(2);
    expect(out[0]).not.toBe(a);
    expect(out[0]).toMatchObject({ id: 'a', content: 'background bg_b', version: 4 });
    expect(out[1]).toBe(fileB);
    // Không sửa đầu vào
    expect(a.content).toBe('background bg_a');
    expect(a.version).toBe(3);
  });
});

// ---------------------------------------------------------------------------
// Thay đổi chen vào trong lúc chờ lưu (review GREEN B2, F1)
// ---------------------------------------------------------------------------

describe('rename while the save is in flight (TC-18, TC-20, review F1)', () => {
  const mainFile = file('file-main', 'main.vns', ['scene intro {', '  background bg_a', '}']);
  const notesFile = file('file-notes', 'notes.vns', ['scene notes {', '  "Notes."', '}'], 1);

  function project(): Project {
    return makeProject(
      [mainFile, notesFile],
      [asset('bg_a', 'background'), asset('bg_other', 'background')],
      { backgroundAssetId: 'bg_a' },
    );
  }

  /** Giữ promise của `saveProjectWithAssetRenames` lại tới khi test nhả. */
  function holdSave(repo: IndexedDBProjectRepository) {
    let release: () => void = () => {};
    const spy = vi.spyOn(repo, 'saveProjectWithAssetRenames').mockImplementation(
      () =>
        new Promise<void>(resolve => {
          release = resolve;
        }),
    );
    return { spy, release: () => release() };
  }

  async function flush(): Promise<void> {
    await new Promise(r => setTimeout(r, 0));
  }

  it('TC-20: an edit to another file during the save is kept; renames apply to the latest project', async () => {
    const h = await setup(project());
    track(h.repo);
    const gate = holdSave(h.repo);

    const pending = useProjectStore.getState().renameAsset('bg_a', 'bg_b');
    await flush();
    expect(gate.spy).toHaveBeenCalledTimes(1);
    useProjectStore.getState().updateFileContent('file-notes', 'scene notes {\n  "Edited."\n}');
    gate.release();
    const result = await pending;

    expect(result).toEqual({ ok: true });
    const state = useProjectStore.getState();
    expect(storeFile('file-notes')?.content).toBe('scene notes {\n  "Edited."\n}');
    expect(storeAssetIds()).toEqual(['bg_b', 'bg_other']);
    expect(state.project?.titleSettings).toEqual({ backgroundAssetId: 'bg_b' });
    expect(state.isDirty).toBe(true);
    expect(state.dirtyFileIds).toContain('file-notes');
    expect(state.assetUsageStale).toBe(true);
  });

  it('TC-20: an edit to the renamed file itself during the save is kept', async () => {
    const h = await setup(project());
    track(h.repo);
    const gate = holdSave(h.repo);

    const pending = useProjectStore.getState().renameAsset('bg_a', 'bg_b');
    await flush();
    const edited = 'scene intro {\n  background bg_a\n  "Typed while saving."\n}';
    useProjectStore.getState().updateFileContent('file-main', edited);
    gate.release();
    const result = await pending;

    expect(result).toEqual({ ok: true });
    const state = useProjectStore.getState();
    expect(storeFile('file-main')?.content).toBe(edited);
    expect(storeAssetIds()).toEqual(['bg_b', 'bg_other']);
    expect(state.isDirty).toBe(true);
    expect(state.dirtyFileIds).toContain('file-main');
    expect(state.assetUsageStale).toBe(true);
  });

  it('TC-20: an edit during a character rename is kept and sprite ids are renamed', async () => {
    const scene = file('file-main', 'main.vns', ['scene intro {', '  show alice.happy', '}']);
    const h = await setup(
      makeProject([scene, notesFile], [asset('alice', 'sprite'), asset('alice.happy', 'sprite')], {
        logoAssetId: 'alice.happy',
      }),
    );
    track(h.repo);
    const gate = holdSave(h.repo);

    const pending = useProjectStore.getState().renameSpriteCharacter('alice', 'alicia');
    await flush();
    useProjectStore.getState().updateFileContent('file-notes', 'scene notes {\n  "Edited."\n}');
    gate.release();
    const result = await pending;

    expect(result).toEqual({ ok: true });
    const state = useProjectStore.getState();
    expect(storeFile('file-notes')?.content).toBe('scene notes {\n  "Edited."\n}');
    expect(storeAssetIds()).toEqual(['alicia', 'alicia.happy']);
    expect(state.project?.titleSettings).toEqual({ logoAssetId: 'alicia.happy' });
    expect(state.isDirty).toBe(true);
    expect(state.dirtyFileIds).toContain('file-notes');
  });

  it('TC-20: clearProject during the save leaves the store empty', async () => {
    const h = await setup(project());
    track(h.repo);
    const gate = holdSave(h.repo);

    const pending = useProjectStore.getState().renameAsset('bg_a', 'bg_b');
    await flush();
    useProjectStore.getState().clearProject();
    gate.release();
    const result = await pending;

    expect(result).toEqual({ ok: true });
    expect(useProjectStore.getState().project).toBeNull();
  });

  it('TC-20: loading another project during the save keeps that project in the store', async () => {
    const h = await setup(project());
    track(h.repo);
    const gate = holdSave(h.repo);
    const other: Project = { ...makeProject([notesFile], []), id: 'proj-other', title: 'Other' };

    const renamePending = useProjectStore.getState().renameAsset('bg_a', 'bg_b');
    await flush();
    useProjectStore.getState().initProject(other, h.repo);
    gate.release();
    const result = await renamePending;

    expect(result).toEqual({ ok: true });
    const state = useProjectStore.getState();
    expect(state.project).toBe(other);
    expect(state.isDirty).toBe(false);
  });

  it('TC-18: without a concurrent change the store is clean after the held save resolves', async () => {
    const h = await setup(project());
    track(h.repo);
    const gate = holdSave(h.repo);

    const pending = useProjectStore.getState().renameAsset('bg_a', 'bg_b');
    await flush();
    gate.release();
    expect(await pending).toEqual({ ok: true });

    const state = useProjectStore.getState();
    expect(state.isDirty).toBe(false);
    expect(state.dirtyFileIds).toEqual([]);
    expect(storeFile('file-main')?.content).toBe('scene intro {\n  background bg_b\n}');
  });
});

describe('applyScriptTextEdits with mixed line endings (TC-18, review F2)', () => {
  it('TC-18: keeps each line ending exactly as it was in a file that mixes CRLF and LF', () => {
    const content = 'scene a {\r\n  background bg_a\n  x\r\n}';
    const input: ScriptFile = { id: 'm', name: 'm.vns', content, order: 0, version: 1 };

    const [out] = applyScriptTextEdits(
      [input],
      [{ fileId: 'm', line: 2, col: 14, endCol: 18, text: 'bg_new' }],
    );

    expect(out?.content).toBe('scene a {\r\n  background bg_new\n  x\r\n}');
  });

  it('TC-18: edits on a line after an LF-only line in a mostly CRLF file land on the right line', () => {
    const content = 'scene a {\r\n  x\n  background bg_a\r\n}';
    const input: ScriptFile = { id: 'm', name: 'm.vns', content, order: 0, version: 1 };

    const [out] = applyScriptTextEdits(
      [input],
      [{ fileId: 'm', line: 3, col: 14, endCol: 18, text: 'bg_b' }],
    );

    expect(out?.content).toBe('scene a {\r\n  x\n  background bg_b\r\n}');
  });
});
