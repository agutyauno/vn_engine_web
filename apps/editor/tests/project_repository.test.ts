import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import type { AssetRef, Project } from '@vn-engine/shared-types';
import type { ProjectRepository, CreateProjectParams } from '../src/core/contracts/repository';
import { IndexedDBProjectRepository } from '../src/core/repositories/IndexedDBProjectRepository';

describe('E-Phase 1: Storage & Repository Layer (IndexedDBProjectRepository)', () => {
  let repository: ProjectRepository;

  beforeEach(async () => {
    // Mỗi test case khởi tạo một instance repo mới
    repository = new IndexedDBProjectRepository('test_vn_engine_db_' + Date.now());
  });

  afterEach(async () => {
    if (repository instanceof IndexedDBProjectRepository) {
      await repository.close();
    }
  });

  it('UT-EDT-01: should create a new project with 1920x1080 Landscape canvas and default main.vns', async () => {
    const params: CreateProjectParams = {
      title: 'Summer Academy',
      description: 'A magical visual novel adventure',
      displaySettings: {
        width: 1920,
        height: 1080,
        orientation: 'landscape',
        lockAspectRatio: true,
      },
      gameplaySettings: {
        unmetChoiceDisplay: 'disabled',
        textSpeed: 45,
        autoForwardDelay: 2000,
        defaultVolumes: {
          master: 0.8,
          bgm: 0.7,
          sfx: 0.9,
          voice: 0.85,
        },
      },
      editorSettings: {
        autoSave: true,
        autoSaveDebounceMs: 1000,
      },
    };

    const project = await repository.createProject(params);

    expect(project).toBeDefined();
    expect(project.id).toBeDefined();
    expect(project.title).toBe('Summer Academy');
    expect(project.description).toBe('A magical visual novel adventure');
    expect(project.displaySettings?.width).toBe(1920);
    expect(project.displaySettings?.height).toBe(1080);
    expect(project.displaySettings?.orientation).toBe('landscape');
    expect(project.displaySettings?.lockAspectRatio).toBe(true);

    // Kịch bản khởi tạo mặc định phải có 1 file main.vns chứa scene start
    expect(project.files).toHaveLength(1);
    expect(project.files[0]!.name).toBe('main.vns');
    expect(project.files[0]!.content).toContain('scene start');
    expect(project.entryScene).toBe('start');
  });

  it('should list project summaries with accurate counts and metadata', async () => {
    await repository.createProject({
      title: 'Project A',
      displaySettings: {
        width: 1920,
        height: 1080,
        orientation: 'landscape',
        lockAspectRatio: true,
      },
    });
    await repository.createProject({
      title: 'Project B (Portrait)',
      displaySettings: {
        width: 1080,
        height: 1920,
        orientation: 'portrait',
        lockAspectRatio: true,
      },
    });

    const summaries = await repository.listProjects();

    expect(summaries).toHaveLength(2);
    const projB = summaries.find(s => s.title.includes('Portrait'));
    expect(projB).toBeDefined();
    expect(projB?.canvasWidth).toBe(1080);
    expect(projB?.canvasHeight).toBe(1920);
    expect(projB?.orientation).toBe('portrait');
    expect(projB?.scriptCount).toBe(1);
    // @ts-expect-error characterCount is removed from ProjectSummary in Unified Sprite refactor
    expect(projB?.characterCount).toBeUndefined();
    expect(projB?.assetCount).toBe(0);
  });

  it('should get a project by ID and return null for nonexistent ID', async () => {
    const created = await repository.createProject({
      title: 'Target Project',
      displaySettings: {
        width: 1920,
        height: 1080,
        orientation: 'landscape',
        lockAspectRatio: true,
      },
    });

    const found = await repository.getProject(created.id);
    expect(found).toBeDefined();
    expect(found?.id).toBe(created.id);
    expect(found?.title).toBe('Target Project');

    const nonexistent = await repository.getProject('non-existent-id');
    expect(nonexistent).toBeNull();
  });

  it('should update an existing project and maintain updatedAt timestamp', async () => {
    const created = await repository.createProject({
      title: 'Initial Title',
      displaySettings: {
        width: 1920,
        height: 1080,
        orientation: 'landscape',
        lockAspectRatio: true,
      },
    });

    const updatedProject = {
      ...created,
      title: 'Updated Title',
      assets: [
        {
          id: 'alice',
          ext: 'png',
          category: 'sprite' as const,
          storageUrl: 'data:image/png;base64,mock',
          sizeBytes: 100,
        },
      ],
    };

    await repository.updateProject(updatedProject);

    const reloaded = await repository.getProject(created.id);
    expect(reloaded?.title).toBe('Updated Title');
    expect(reloaded?.assets).toHaveLength(1);
    expect(reloaded?.assets?.[0]).toMatchObject({ id: 'alice', category: 'sprite', ext: 'png' });
    expect(reloaded?.updatedAt).toBeGreaterThanOrEqual(created.updatedAt || 0);
  });

  it('should duplicate a project with new ID and fresh title', async () => {
    const original = await repository.createProject({
      title: 'Original Game',
      description: 'Master copy',
      displaySettings: {
        width: 1920,
        height: 1080,
        orientation: 'landscape',
        lockAspectRatio: true,
      },
    });

    const duplicate = await repository.duplicateProject(original.id, 'Original Game (Copy)');

    expect(duplicate.id).not.toBe(original.id);
    expect(duplicate.title).toBe('Original Game (Copy)');
    expect(duplicate.description).toBe('Master copy');
    expect(duplicate.files).toHaveLength(original.files.length);
    expect(duplicate.files[0]!.name).toBe(original.files[0]!.name);
    expect(duplicate.files[0]!.content).toBe(original.files[0]!.content);
    expect(duplicate.files[0]!.id).not.toBe(original.files[0]!.id);

    const list = await repository.listProjects();
    expect(list).toHaveLength(2);
  });

  it('should delete a project from database', async () => {
    const p1 = await repository.createProject({
      title: 'To Delete',
      displaySettings: {
        width: 1920,
        height: 1080,
        orientation: 'landscape',
        lockAspectRatio: true,
      },
    });
    const p2 = await repository.createProject({
      title: 'To Keep',
      displaySettings: {
        width: 1920,
        height: 1080,
        orientation: 'landscape',
        lockAspectRatio: true,
      },
    });

    await repository.deleteProject(p1.id);

    const list = await repository.listProjects();
    expect(list).toHaveLength(1);
    expect(list[0]!.id).toBe(p2.id);

    const deleted = await repository.getProject(p1.id);
    expect(deleted).toBeNull();
  });

  it('should report storage usage estimate', async () => {
    const usage = await repository.getStorageUsage();
    expect(usage).toBeDefined();
    expect(usage.usedBytes).toBeGreaterThanOrEqual(0);
    expect(usage.quotaBytes).toBeGreaterThan(0);
  });

  it('should throw when duplicating a non-existent project', async () => {
    await expect(repository.duplicateProject('non-existent-proj', 'Copy Title')).rejects.toThrow(
      'Project not found: non-existent-proj',
    );
  });

  it('should save, retrieve, replace, and delete asset blobs in asset_blobs store', async () => {
    const project = await repository.createProject({
      title: 'Blob Project',
      displaySettings: {
        width: 1920,
        height: 1080,
        orientation: 'landscape',
        lockAspectRatio: true,
      },
    });
    const blobData = 'sample-binary-png-content';
    const blob = new Blob([blobData], { type: 'image/png' });

    // 1. Save blob
    await repository.saveAssetBlob(project.id, 'asset-voice-01', blob);

    // 2. Retrieve blob
    const retrieved = await repository.getAssetBlob(project.id, 'asset-voice-01');
    expect(retrieved).not.toBeNull();
    expect(retrieved?.size).toBe(blob.size);
    expect(retrieved?.type).toBe('image/png');

    const retrievedText = await retrieved?.text();
    expect(retrievedText).toBe(blobData);

    // 3. Non-existent blob returns null
    const missing = await repository.getAssetBlob(project.id, 'non-existent-asset');
    expect(missing).toBeNull();

    // 4. Replace blob keeping assetId intact (UT-EDT-06 pattern)
    const updatedData = 'updated-binary-content-different-length';
    const updatedBlob = new Blob([updatedData], { type: 'image/png' });
    await repository.saveAssetBlob(project.id, 'asset-voice-01', updatedBlob);

    const replaced = await repository.getAssetBlob(project.id, 'asset-voice-01');
    expect(replaced).not.toBeNull();
    expect(replaced?.size).toBe(updatedBlob.size);
    const replacedText = await replaced?.text();
    expect(replacedText).toBe(updatedData);

    // 5. Delete blob
    await repository.saveProjectWithAssetDeletions(project, ['asset-voice-01']);
    const deleted = await repository.getAssetBlob(project.id, 'asset-voice-01');
    expect(deleted).toBeNull();
  });

  it('should calculate storage quota accounting for both projects and asset blobs in fallback mode', async () => {
    // Save original navigator.storage if present
    const originalStorage = globalThis.navigator?.storage;
    try {
      // Force fallback mode by deleting navigator.storage
      if (globalThis.navigator) {
        Object.defineProperty(globalThis.navigator, 'storage', {
          value: undefined,
          configurable: true,
          writable: true,
        });
      }

      // Empty repo storage estimate
      const initialUsage = await repository.getStorageUsage();
      expect(initialUsage.usedBytes).toBe(0);
      expect(initialUsage.quotaBytes).toBe(1073741824);

      // Create a project
      const proj = await repository.createProject({
        title: 'Storage Test Project',
        displaySettings: {
          width: 1920,
          height: 1080,
          orientation: 'landscape',
          lockAspectRatio: true,
        },
      });

      const afterProjUsage = await repository.getStorageUsage();
      expect(afterProjUsage.usedBytes).toBeGreaterThan(0);

      // Add a blob
      const assetBlob = new Blob(['hello-audio-waveform-bytes-1234567890'], { type: 'audio/mp3' });
      await repository.saveAssetBlob(proj.id, 'ast-audio-1', assetBlob);

      const afterBlobUsage = await repository.getStorageUsage();
      expect(afterBlobUsage.usedBytes).toBe(afterProjUsage.usedBytes + assetBlob.size);

      // Xoá file và lưu lại đúng project đã tạo, nên dung lượng project không đổi
      await repository.saveProjectWithAssetDeletions(proj, ['ast-audio-1']);
      const afterDeleteBlobUsage = await repository.getStorageUsage();
      expect(afterDeleteBlobUsage.usedBytes).toBe(afterProjUsage.usedBytes);

      // Delete project
      await repository.deleteProject(proj.id);
      const finalUsage = await repository.getStorageUsage();
      expect(finalUsage.usedBytes).toBe(0);
    } finally {
      if (globalThis.navigator && originalStorage !== undefined) {
        Object.defineProperty(globalThis.navigator, 'storage', {
          value: originalStorage,
          configurable: true,
          writable: true,
        });
      }
    }
  });

  it('should delegate to navigator.storage.estimate when available', async () => {
    const originalStorage = globalThis.navigator?.storage;
    try {
      const mockEstimate = { usage: 42000000, quota: 5000000000 };
      if (!globalThis.navigator) {
        (globalThis as unknown as { navigator: unknown }).navigator = {};
      }
      Object.defineProperty(globalThis.navigator, 'storage', {
        value: {
          estimate: async () => mockEstimate,
        },
        configurable: true,
        writable: true,
      });

      const usage = await repository.getStorageUsage();
      expect(usage.usedBytes).toBe(42000000);
      expect(usage.quotaBytes).toBe(5000000000);
    } finally {
      if (globalThis.navigator) {
        Object.defineProperty(globalThis.navigator, 'storage', {
          value: originalStorage,
          configurable: true,
          writable: true,
        });
      }
    }
  });

  // TC-SPRITE-ED-07: ProjectSummary does NOT include characterCount
  it('TC-SPRITE-ED-07: ProjectSummary does NOT include characterCount and getProject does not require characters', async () => {
    const project = await repository.createProject({
      title: 'Sprite Only Project',
      displaySettings: {
        width: 1920,
        height: 1080,
        orientation: 'landscape',
        lockAspectRatio: true,
      },
    });

    const summaries = await repository.listProjects();
    const summary = summaries.find(s => s.id === project.id);
    expect(summary).toBeDefined();
    // @ts-expect-error characterCount should no longer exist on ProjectSummary
    expect(summary?.characterCount).toBeUndefined();

    const loaded = await repository.getProject(project.id);
    expect(loaded).toBeDefined();
    expect(loaded?.title).toBe('Sprite Only Project');
  });
});

describe('TASK-BACKUP B0: asset files are stored per project', () => {
  let repo: IndexedDBProjectRepository;

  const displaySettings = {
    width: 1920,
    height: 1080,
    orientation: 'landscape' as const,
    lockAspectRatio: true,
  };
  const asset = {
    id: 'bg_room',
    ext: 'png',
    category: 'background' as const,
    storageUrl: '',
    sizeBytes: 3,
  };

  beforeEach(() => {
    repo = new IndexedDBProjectRepository(`test_blob_scope_${Date.now()}_${Math.random()}`);
  });

  afterEach(async () => {
    await repo.close();
  });

  const makeProject = async (title: string, content: string) => {
    const project = await repo.createProject({ title, displaySettings });
    await repo.updateProject({ ...project, assets: [asset] });
    await repo.saveAssetBlob(project.id, asset.id, new Blob([content], { type: 'image/png' }));
    return project;
  };

  const read = async (projectId: string) =>
    (await repo.getAssetBlob(projectId, asset.id))?.text() ?? null;

  it('TC-01: keeps separate files for the same asset id in two projects', async () => {
    const a = await makeProject('A', 'AAA');
    const b = await makeProject('B', 'BBB');

    expect(await read(a.id)).toBe('AAA');
    expect(await read(b.id)).toBe('BBB');

    await repo.saveProjectWithAssetDeletions({ ...a, assets: [] }, [asset.id]);
    expect(await read(a.id)).toBeNull();
    expect(await read(b.id)).toBe('BBB');
  });

  it('TC-02: duplicating a project copies its asset files', async () => {
    const original = await makeProject('Original', 'ONE');

    const copy = await repo.duplicateProject(original.id, 'Copy');
    expect(await read(copy.id)).toBe('ONE');

    await repo.saveAssetBlob(copy.id, asset.id, new Blob(['TWO'], { type: 'image/png' }));
    expect(await read(original.id)).toBe('ONE');
    expect(await read(copy.id)).toBe('TWO');
  });

  it('TC-03: deleting a project removes only its own asset files', async () => {
    const a = await makeProject('A', 'AAA');
    const b = await makeProject('B', 'BBB');

    await repo.deleteProject(a.id);

    expect(await read(a.id)).toBeNull();
    expect(await read(b.id)).toBe('BBB');
  });

  it('TC-10: createProjectWithAssets writes the project and its files together', async () => {
    const source = await makeProject('Source', 'SRC');

    await repo.createProjectWithAssets(
      { ...source, id: 'restored-1', title: 'Restored', assets: [asset] },
      new Map([[asset.id, new Blob(['NEW'], { type: 'image/png' })]]),
    );

    expect((await repo.getProject('restored-1'))?.title).toBe('Restored');
    expect(await read('restored-1')).toBe('NEW');
  });

  it('TC-10: createProjectWithAssets refuses an existing id and changes nothing', async () => {
    const existing = await makeProject('Keep me', 'KEEP');

    await expect(
      repo.createProjectWithAssets(
        { ...existing, title: 'Overwrite' },
        new Map([[asset.id, new Blob(['BAD'], { type: 'image/png' })]]),
      ),
    ).rejects.toThrow();

    expect((await repo.getProject(existing.id))?.title).toBe('Keep me');
    expect(await read(existing.id)).toBe('KEEP');
  });

  it('TC-10: createProjectWithAssets leaves nothing behind when a file cannot be stored', async () => {
    const source = await makeProject('Source', 'SRC');
    // Giá trị chứa hàm không structured-clone được nên lệnh ghi thứ hai thất bại giữa transaction.
    const unstorable: unknown = { size: 1, type: 'x', broken: () => 1 };
    const blobs = new Map<string, Blob>([
      [asset.id, new Blob(['ok'])],
      ['second', unstorable as Blob],
    ]);

    await expect(
      repo.createProjectWithAssets({ ...source, id: 'half-written' }, blobs),
    ).rejects.toThrow();

    expect(await repo.getProject('half-written')).toBeNull();
    expect(await read('half-written')).toBeNull();
  });

  it('TASK-GAME-ID TC-03: duplicates keep the game id of the original', async () => {
    const original = await repo.createProject({ title: 'Game', displaySettings });

    const first = await repo.duplicateProject(original.id, 'First copy');
    expect(first.id).not.toBe(original.id);
    expect(first.gameId).toBe(original.id);

    const second = await repo.duplicateProject(first.id, 'Second copy');
    expect(second.gameId).toBe(original.id);
    expect((await repo.getProject(second.id))?.gameId).toBe(original.id);
  });
});

describe('TASK-APPLY-SETTINGS TC-07: createProject uses the §4 defaults (AC-02)', () => {
  let repo: IndexedDBProjectRepository;

  beforeEach(() => {
    repo = new IndexedDBProjectRepository('test_apply_settings_db_' + Date.now());
  });

  afterEach(async () => {
    await repo.close();
  });

  // Giá trị literal của §4, cố ý không import hằng mặc định.
  const SPEC_GAMEPLAY_DEFAULTS = {
    unmetChoiceDisplay: 'disabled',
    textSpeed: 40,
    autoForwardDelay: 2000,
    defaultVolumes: { master: 1, bgm: 0.8, sfx: 0.9, voice: 1 },
  };

  const SPEC_DISPLAY_DEFAULTS = {
    width: 1920,
    height: 1080,
    orientation: 'landscape' as const,
    lockAspectRatio: true,
  };

  it('TC-07: a new project without gameplay settings gets the §4 gameplay defaults', async () => {
    const project = await repo.createProject({
      title: 'Defaults',
      displaySettings: SPEC_DISPLAY_DEFAULTS,
    });

    expect(project.gameplaySettings).toEqual(SPEC_GAMEPLAY_DEFAULTS);
    expect(project.displaySettings).toEqual(SPEC_DISPLAY_DEFAULTS);

    const stored = await repo.getProject(project.id);
    expect(stored?.gameplaySettings).toEqual(SPEC_GAMEPLAY_DEFAULTS);
  });

  it('TC-07: a partial gameplay override keeps the §4 defaults for every other field', async () => {
    const project = await repo.createProject({
      title: 'Partial',
      displaySettings: SPEC_DISPLAY_DEFAULTS,
      gameplaySettings: { textSpeed: 60 },
    });

    expect(project.gameplaySettings).toEqual({ ...SPEC_GAMEPLAY_DEFAULTS, textSpeed: 60 });
  });
});

describe('DR-03: concurrent open deduplication (IndexedDBProjectRepository)', () => {
  let repo: IndexedDBProjectRepository;
  let dbName: string;

  beforeEach(() => {
    dbName = `test_dr03_proj_${Date.now()}_${Math.random()}`;
    repo = new IndexedDBProjectRepository(dbName);
  });

  afterEach(async () => {
    await repo.close();
  });

  it('DR-03: concurrent reads on a fresh repository open IndexedDB only once', async () => {
    const openSpy = vi.spyOn(indexedDB, 'open');
    try {
      const [first, second] = await Promise.all([repo.listProjects(), repo.listProjects()]);

      expect(first).toEqual([]);
      expect(second).toEqual([]);
      expect(openSpy).toHaveBeenCalledTimes(1);
    } finally {
      openSpy.mockRestore();
    }
  });

  it('DR-03: clears the cached open promise on error so a subsequent call retries', async () => {
    const setupRepo = new IndexedDBProjectRepository(dbName);
    await setupRepo.listProjects();
    await setupRepo.close();

    const realOpen = indexedDB.open.bind(indexedDB);
    const openSpy = vi.spyOn(indexedDB, 'open').mockImplementationOnce(name => realOpen(name, 1));
    try {
      await expect(repo.listProjects()).rejects.toThrow();
      await expect(repo.listProjects()).resolves.toEqual([]);
      expect(openSpy).toHaveBeenCalledTimes(2);
    } finally {
      openSpy.mockRestore();
    }
  });
});

describe('TASK-safe-asset-delete: saveProjectWithAssetDeletions', () => {
  let repo: IndexedDBProjectRepository;

  const IDS = ['bg_room', 'alice', 'theme'] as const;
  const assets: AssetRef[] = [
    { id: 'bg_room', ext: 'png', category: 'background', storageUrl: '', sizeBytes: 3 },
    { id: 'alice', ext: 'png', category: 'sprite', storageUrl: '', sizeBytes: 3 },
    { id: 'theme', ext: 'mp3', category: 'bgm', storageUrl: '', sizeBytes: 3 },
  ];

  beforeEach(() => {
    repo = new IndexedDBProjectRepository(`test_asset_deletions_${Date.now()}_${Math.random()}`);
  });

  afterEach(async () => {
    await repo.close();
  });

  async function seed(title: string): Promise<Project> {
    const created = await repo.createProject({
      title,
      displaySettings: {
        width: 1920,
        height: 1080,
        orientation: 'landscape',
        lockAspectRatio: true,
      },
    });
    const project: Project = { ...created, assets: assets.map(a => ({ ...a })) };
    await repo.updateProject(project);
    for (const id of IDS) {
      await repo.saveAssetBlob(project.id, id, new Blob([`${title}-${id}`]));
    }
    return project;
  }

  async function readAll(projectId: string): Promise<Array<string | null>> {
    return Promise.all(
      IDS.map(async id => (await (await repo.getAssetBlob(projectId, id))?.text()) ?? null),
    );
  }

  const savedIds = async (projectId: string) =>
    (await repo.getProject(projectId))?.assets.map(a => a.id);

  it('TC-01: saves the project and deletes only the listed files of that project', async () => {
    const a = await seed('A');
    const b = await seed('B');

    await repo.saveProjectWithAssetDeletions(
      { ...a, title: 'A saved', assets: a.assets.filter(x => x.id === 'theme') },
      ['bg_room', 'alice'],
    );

    expect(await readAll(a.id)).toEqual([null, null, 'A-theme']);
    expect(await savedIds(a.id)).toEqual(['theme']);
    expect((await repo.getProject(a.id))?.title).toBe('A saved');
    // Project khác có cùng id asset vẫn còn nguyên
    expect(await readAll(b.id)).toEqual(['B-bg_room', 'B-alice', 'B-theme']);
    expect(await savedIds(b.id)).toEqual(['bg_room', 'alice', 'theme']);
  });

  it('TC-01: an id without a stored file does not fail the call', async () => {
    const a = await seed('A');

    await repo.saveProjectWithAssetDeletions(
      { ...a, assets: a.assets.filter(x => x.id !== 'alice') },
      ['no_file', 'alice'],
    );

    expect(await readAll(a.id)).toEqual(['A-bg_room', null, 'A-theme']);
    expect(await savedIds(a.id)).toEqual(['bg_room', 'theme']);
  });

  it('TC-02: a project that cannot be stored rejects and changes nothing', async () => {
    const a = await seed('A');
    const before = await repo.getProject(a.id);
    // Hàm không clone được nên put ném DataCloneError
    const uncloneable: Project = Object.assign(
      { ...a, title: 'Broken', assets: [] },
      {
        broken: () => undefined,
      },
    );

    await expect(
      repo.saveProjectWithAssetDeletions(uncloneable, ['bg_room', 'alice']),
    ).rejects.toThrow();

    const after = await repo.getProject(a.id);
    expect(after?.title).toBe('A');
    expect(after?.updatedAt).toBe(before?.updatedAt);
    expect(after?.files).toEqual(before?.files);
    expect(after?.assets.map(x => x.id)).toEqual(['bg_room', 'alice', 'theme']);
    expect(await readAll(a.id)).toEqual(['A-bg_room', 'A-alice', 'A-theme']);
  });
});
