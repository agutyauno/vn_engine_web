// TASK-BACKUP B1/B2: tạo và đọc file sao lưu project (thuần, không đụng IndexedDB/DOM).
import { describe, it, expect, vi } from 'vitest';
import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate';
import type { Project } from '@vn-engine/shared-types';
import {
  BACKUP_FORMAT,
  BACKUP_FORMAT_VERSION,
  BACKUP_LIMITS,
  buildProjectBackup,
  parseProjectBackup,
  type BackupError,
  type BackupManifest,
} from '../../src/core/services/projectBackup';
import { LegacyAssetFormatError } from '../../src/core/contracts/repository';

const bytesA = new Uint8Array([1, 2, 3, 4, 5]);
const bytesB = new Uint8Array([9, 8, 7]);

function sampleProject(): Project {
  return {
    id: 'proj-original',
    title: 'Backup Sample',
    description: 'A project to back up',
    version: 7,
    ownerId: 'local-author',
    defaultLanguage: 'vi',
    entryScene: 'start',
    updatedAt: 1000,
    publishedGameId: 'published-123',
    displaySettings: { width: 1080, height: 1920, orientation: 'portrait', lockAspectRatio: false },
    gameplaySettings: {
      unmetChoiceDisplay: 'hidden',
      textSpeed: 30,
      autoForwardDelay: 1500,
      defaultVolumes: { master: 0.5, bgm: 0.4, sfx: 0.3, voice: 0.2 },
    },
    editorSettings: { autoSave: false, autoSaveDebounceMs: 2000 },
    titleSettings: { backgroundAssetId: 'bg_room' },
    files: [
      {
        id: 'f1',
        name: 'main.vns',
        content: 'scene start {\n  "Xin chào"\n}\n',
        order: 0,
        version: 3,
      },
    ],
    variables: [{ name: 'gold', type: 'number', defaultValue: 10 }],
    assets: [
      {
        id: 'bg_room',
        category: 'background',
        ext: 'png',
        storageUrl: 'blob:http://localhost/room',
        sizeBytes: 5,
      },
      {
        id: 'alice.happy',
        category: 'sprite',
        ext: 'png',
        storageUrl: 'blob:http://localhost/happy',
        sizeBytes: 5,
      },
      {
        id: 'bgm',
        category: 'bgm',
        ext: 'wav',
        storageUrl: 'blob:http://localhost/bgm',
        sizeBytes: 3,
      },
    ],
    uiScreens: [{ id: 'ui1', name: 'box', targetSlot: 'dialogueBox', template: '<div></div>' }],
    customScripts: [{ id: 'cs1', name: 'mini', scriptContent: '1' }],
  };
}

const sampleBlobs: Record<string, Blob> = {
  bg_room: new Blob([bytesA], { type: 'image/png' }),
  'alice.happy': new Blob([bytesA], { type: 'image/png' }),
  bgm: new Blob([bytesB], { type: 'audio/wav' }),
};

const getSampleBlob = async (id: string) => sampleBlobs[id] ?? null;

async function buildSample(project = sampleProject()) {
  return buildProjectBackup({ project, getAssetBlob: getSampleBlob, now: 5000 });
}

const parse = (data: Uint8Array, existingTitles: string[] = [], limits = BACKUP_LIMITS) =>
  parseProjectBackup(data, { newProjectId: 'proj-new', existingTitles, now: 9000, limits });

/** Sửa một file sao lưu hợp lệ rồi nén lại. */
async function tamper(change: (entries: Record<string, Uint8Array>) => void): Promise<Uint8Array> {
  const entries = unzipSync((await buildSample()).zip);
  change(entries);
  return zipSync(entries);
}

const readJson = <T>(entries: Record<string, Uint8Array>, path: string): T =>
  JSON.parse(strFromU8(entries[path] ?? new Uint8Array())) as T;

const tamperProject = (change: (project: Record<string, unknown>) => void) =>
  tamper(entries => {
    const project = readJson<Record<string, unknown>>(entries, 'project.json');
    change(project);
    entries['project.json'] = strToU8(JSON.stringify(project));
  });

const tamperManifest = (change: (manifest: BackupManifest) => void) =>
  tamper(entries => {
    const manifest = readJson<BackupManifest>(entries, 'manifest.json');
    change(manifest);
    entries['manifest.json'] = strToU8(JSON.stringify(manifest));
  });

/** Asset kiểu mới hợp lệ, dùng làm gốc cho các case lỗi của asset. */
const newAsset = { id: 'a', category: 'background', ext: 'png', storageUrl: '', sizeBytes: 1 };

async function expectError(data: Uint8Array, error: BackupError, limits = BACKUP_LIMITS) {
  const result = await parse(data, [], limits);
  expect(result.ok).toBe(false);
  if (!result.ok) {
    expect(result.error).toBe(error);
    expect(result.message.length).toBeGreaterThan(0);
  }
}

describe('buildProjectBackup', () => {
  it('TC-06: writes manifest, project and content-addressed asset files', async () => {
    const { zip, warnings } = await buildSample();
    const entries = unzipSync(zip);
    const manifest = readJson<BackupManifest>(entries, 'manifest.json');

    expect(warnings).toEqual([]);
    expect(manifest.format).toBe(BACKUP_FORMAT);
    expect(manifest.formatVersion).toBe(BACKUP_FORMAT_VERSION);
    expect(manifest.exportedAt).toBe(5000);
    expect(manifest.assets.map(a => a.assetId)).toEqual(['bg_room', 'alice.happy', 'bgm']);
    for (const item of manifest.assets) {
      expect(item.file).toBe(`assets/${item.sha256}`);
      expect(item.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(entries[item.file]?.byteLength).toBe(item.sizeBytes);
    }
    // Hai asset cùng nội dung chỉ lưu một file
    expect(Object.keys(entries).filter(k => k.startsWith('assets/'))).toHaveLength(2);
    expect(strFromU8(entries['project.json'] ?? new Uint8Array())).not.toContain('blob:');
  });

  it('TC-07: warns about a missing file and still builds the backup', async () => {
    const { zip, warnings } = await buildProjectBackup({
      project: sampleProject(),
      getAssetBlob: async id => (id === 'bgm' ? null : getSampleBlob(id)),
    });

    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('bgm');
    const result = await parse(zip);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.blobs.has('bgm')).toBe(false);
      expect(result.project.assets.find(a => a.id === 'bgm')?.storageUrl).toBe('');
    }
  });

  it('TC-B3-WARN: the missing-file warning names the asset id only, never "undefined"', async () => {
    const { warnings } = await buildProjectBackup({
      project: sampleProject(),
      getAssetBlob: async id => (id === 'bgm' ? null : getSampleBlob(id)),
    });

    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('"bgm"');
    expect(warnings[0]).not.toContain('undefined');
  });

  it('TC-07: keeps remote and data URLs without reading storage for remote ones', async () => {
    const project = sampleProject();
    project.assets = [
      { ...project.assets[0]!, id: 'remote', storageUrl: 'https://cdn.example.com/a.png' },
      { ...project.assets[0]!, id: 'inline', storageUrl: 'data:image/png;base64,AAAA' },
    ];
    const getAssetBlob = vi.fn(async () => null);

    const { zip, warnings } = await buildProjectBackup({ project, getAssetBlob });

    expect(warnings).toEqual([]);
    expect(getAssetBlob).not.toHaveBeenCalledWith('remote');
    const result = await parse(zip);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.project.assets.map(a => a.storageUrl)).toEqual([
        'https://cdn.example.com/a.png',
        'data:image/png;base64,AAAA',
      ]);
    }
  });
});

describe('parseProjectBackup', () => {
  it('TC-08: restores the project with a new identity and identical bytes', async () => {
    const original = sampleProject();
    const result = await parse((await buildSample(original)).zip);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const { publishedGameId: _published, ...kept } = original;
    expect(result.project).toEqual({
      ...kept,
      id: 'proj-new',
      gameId: 'proj-original',
      version: 1,
      ownerId: 'local-author',
      updatedAt: 9000,
      assets: original.assets.map(a => ({ ...a, storageUrl: '' })),
    });
    expect(Array.from(result.blobs.keys()).sort()).toEqual(['alice.happy', 'bg_room', 'bgm']);
    const restored = result.blobs.get('bgm')!;
    expect(restored.type).toBe('audio/wav');
    expect(new Uint8Array(await restored.arrayBuffer())).toEqual(bytesB);
  });

  it('TC-08: adds an "(imported)" suffix when the title is taken', async () => {
    const zip = (await buildSample()).zip;
    const once = await parse(zip, ['Backup Sample']);
    const twice = await parse(zip, ['Backup Sample', 'Backup Sample (imported)']);

    expect(once.ok && once.project.title).toBe('Backup Sample (imported)');
    expect(twice.ok && twice.project.title).toBe('Backup Sample (imported 2)');
  });

  it('TC-09: rejects data that is not a ZIP', async () => {
    await expectError(strToU8('{"title":"old json backup"}'), 'not_zip');
  });

  it.each(['manifest.json', 'project.json'])('TC-09: rejects a ZIP without %s', async path => {
    await expectError(await tamper(entries => delete entries[path]), 'missing_entry');
  });

  it('TC-09: rejects a manifest that lists a file the ZIP does not contain', async () => {
    const data = await tamper(entries => {
      const file = Object.keys(entries).find(k => k.startsWith('assets/'))!;
      delete entries[file];
    });
    await expectError(data, 'missing_entry');
  });

  it('TC-09: rejects another format or a newer version', async () => {
    await expectError(
      await tamperManifest(m => Object.assign(m, { format: 'something-else' })),
      'unsupported_format',
    );
    await expectError(
      await tamperManifest(m => Object.assign(m, { formatVersion: 2 })),
      'unsupported_format',
    );
  });

  it.each(['../evil.txt', 'assets/../../x', 'assets/readme.txt', '/abs', 'extra.json'])(
    'TC-09: rejects the unexpected path %s',
    async path => {
      await expectError(await tamper(e => (e[path] = strToU8('x'))), 'unsafe_path');
    },
  );

  it('TC-09: rejects archives over the limits before restoring anything', async () => {
    const zip = (await buildSample()).zip;
    await expectError(zip, 'too_large', { ...BACKUP_LIMITS, maxArchiveBytes: 10 });
    await expectError(zip, 'too_large', { ...BACKUP_LIMITS, maxEntries: 2 });
    await expectError(zip, 'too_large', { ...BACKUP_LIMITS, maxFileBytes: 4 });
    await expectError(zip, 'too_large', { ...BACKUP_LIMITS, maxTotalBytes: 6 });
    await expectError(zip, 'too_large', { ...BACKUP_LIMITS, maxJsonBytes: 20 });
  });

  it('TC-09: rejects a file whose content or size does not match the manifest', async () => {
    const corrupted = await tamper(entries => {
      const file = Object.keys(entries).find(k => k.startsWith('assets/'))!;
      const copy = new Uint8Array(entries[file]!);
      copy[0] = (copy[0] ?? 0) ^ 0xff;
      entries[file] = copy;
    });
    await expectError(corrupted, 'integrity');
    await expectError(await tamperManifest(m => (m.assets[0]!.sizeBytes = 999)), 'integrity');
  });

  it.each<[string, (project: Record<string, unknown>) => void]>([
    ['missing title', p => delete p.title],
    ['files not an array', p => (p.files = 'x')],
    ['file without content', p => (p.files = [{ id: 'f', name: 'a.vns', order: 0, version: 1 }])],
    ['assets not an array', p => (p.assets = {})],
    ['asset size that is not a number', p => (p.assets = [{ ...newAsset, sizeBytes: 'big' }])],
    [
      'asset without storageUrl',
      p => {
        const { storageUrl: _url, ...rest } = newAsset;
        p.assets = [rest];
      },
    ],
    ['duplicate asset id', p => (p.assets = [newAsset, newAsset])],
    ['script URL', p => (p.assets = [{ ...newAsset, storageUrl: 'javascript:alert(1)' }])],
    ['stale blob URL', p => (p.assets = [{ ...newAsset, storageUrl: 'blob:http://x/1' }])],
    ['bad display settings', p => (p.displaySettings = { width: 'wide' })],
    ['bad variable', p => (p.variables = [{ name: 'x', type: 'number', defaultValue: 'no' }])],
  ])('TC-09: rejects a project with %s', async (_label, change) => {
    await expectError(await tamperProject(change), 'invalid_project');
  });

  it('TC-09: rejects a manifest entry for an asset the project does not have', async () => {
    await expectError(
      await tamperManifest(m => (m.assets[0]!.assetId = 'ghost')),
      'invalid_project',
    );
  });

  it('TC-09: drops unknown keys, including prototype pollution attempts', async () => {
    const data = await tamper(entries => {
      const json = strFromU8(entries['project.json']!).replace(
        '{',
        '{"__proto__":{"polluted":true},"evil":"x",',
      );
      entries['project.json'] = strToU8(json);
    });

    const result = await parse(data);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(Object.prototype.hasOwnProperty.call(result.project, 'evil')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(result.project, '__proto__')).toBe(false);
    expect(Object.getPrototypeOf(result.project)).toBe(Object.prototype);
    expect(({} as { polluted?: boolean }).polluted).toBeUndefined();
  });
});

describe('TC-37: backups with legacy assets are rejected (AC-32)', () => {
  /**
   * Bản sao lưu hợp lệ về cấu trúc (manifest đúng định dạng, không có file asset), dựng tay
   * thay vì qua buildProjectBackup để asset trong project.json giữ đúng dạng của từng case.
   */
  const rawBackup = (assets: unknown[]): Uint8Array => {
    const manifest: BackupManifest = {
      format: BACKUP_FORMAT,
      formatVersion: BACKUP_FORMAT_VERSION,
      exportedAt: 5000,
      assets: [],
    };
    const project = { ...sampleProject(), titleSettings: {}, assets };
    return zipSync({
      'manifest.json': strToU8(JSON.stringify(manifest)),
      'project.json': strToU8(JSON.stringify(project)),
    });
  };

  const legacyMessage = new LegacyAssetFormatError().message;

  it('TC-37: control - the hand-built backup with a current asset is accepted', async () => {
    const result = await parse(
      rawBackup([
        { id: 'bg_room', category: 'background', ext: 'png', storageUrl: '', sizeBytes: 5 },
      ]),
    );
    expect(result.ok).toBe(true);
  });

  it.each<[string, Record<string, unknown>]>([
    [
      'the old shape (name/type, no category or ext)',
      { id: 'bg_room', name: 'room.png', type: 'image', storageUrl: '', sizeBytes: 5 },
    ],
    ['a missing ext', { id: 'bg_room', category: 'background', storageUrl: '', sizeBytes: 5 }],
    ['a missing category', { id: 'bg_room', ext: 'png', storageUrl: '', sizeBytes: 5 }],
    [
      "the removed category 'other'",
      { id: 'bg_room', category: 'other', ext: 'png', storageUrl: '', sizeBytes: 5 },
    ],
    [
      'an id that breaks the id rules',
      { id: 'Bad Id', category: 'background', ext: 'png', storageUrl: '', sizeBytes: 5 },
    ],
  ])('TC-37: rejects an asset with %s as legacy_asset_format', async (_label, asset) => {
    const result = await parse(rawBackup([asset]));
    expect(result).toEqual({ ok: false, error: 'legacy_asset_format', message: legacyMessage });
  });
});

describe('TC-13: a backup that could not be imported is never produced', () => {
  const build = (project: Project, limits = BACKUP_LIMITS) =>
    buildProjectBackup({ project, getAssetBlob: getSampleBlob, limits });

  it('rejects a project with an empty title and says why', async () => {
    await expect(build({ ...sampleProject(), title: '' })).rejects.toThrow(
      /could not be restored.*title/i,
    );
  });

  it('rejects a script file without a name', async () => {
    const project = sampleProject();
    project.files = [{ ...project.files[0]!, name: '' }];
    await expect(build(project)).rejects.toThrow(/could not be restored.*file name/i);
  });

  it('names the asset whose file is over the per-file limit', async () => {
    await expect(build(sampleProject(), { ...BACKUP_LIMITS, maxFileBytes: 4 })).rejects.toThrow(
      /bg_room/,
    );
  });

  it.each([
    ['total size', { maxTotalBytes: 6 }],
    ['archive size', { maxArchiveBytes: 10 }],
    ['file count', { maxEntries: 2 }],
    ['project data size', { maxJsonBytes: 20 }],
  ])('rejects a project over the %s limit', async (_label, override) => {
    await expect(build(sampleProject(), { ...BACKUP_LIMITS, ...override })).rejects.toThrow(
      /could not be restored.*too large|too many/i,
    );
  });
});

describe('TASK-GAME-ID: game id in backups', () => {
  const restoredGameId = async (data: Uint8Array) => {
    const result = await parse(data);
    expect(result.ok).toBe(true);
    return result.ok ? result.project.gameId : undefined;
  };

  it('TC-04: keeps the game id stored in the backup', async () => {
    const zip = (await buildSample({ ...sampleProject(), gameId: 'game-abc_123' })).zip;
    expect(await restoredGameId(zip)).toBe('game-abc_123');
  });

  it('TC-04: derives it from the old project id and keeps it across a second round trip', async () => {
    const first = await parse((await buildSample()).zip);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.project.gameId).toBe('proj-original');

    const again = await buildProjectBackup({
      project: first.project,
      getAssetBlob: async id => first.blobs.get(id) ?? null,
    });
    expect(await restoredGameId(again.zip)).toBe('proj-original');
  });

  it.each(['', 'has space', '../up', 'x'.repeat(65), 42])(
    'TC-05: rejects the game id %j',
    async gameId => {
      await expectError(await tamperProject(p => (p.gameId = gameId)), 'invalid_project');
    },
  );

  it('TC-05: ignores an old project id that cannot be a game id', async () => {
    expect(await restoredGameId(await tamperProject(p => (p.id = 'not a valid id')))).toBe(
      undefined,
    );
    expect(await restoredGameId(await tamperProject(p => delete p.id))).toBe(undefined);
  });
});

// Task: docs/tasks/TASK-scene-endings.md, Phase 3 (AC-14).
describe('TC-26: requireExplicitSceneEndings in backups (TASK-scene-endings)', () => {
  const EDITOR = { autoSave: false, autoSaveDebounceMs: 2000 };

  const restoredEditor = async (data: Uint8Array) => {
    const result = await parse(data);
    if (!result.ok) throw new Error(`expected the backup to be accepted: ${result.message}`);
    return result.project.editorSettings;
  };

  it('TC-26: export then import keeps true', async () => {
    const editorSettings = { ...EDITOR, requireExplicitSceneEndings: true };
    const { zip } = await buildSample({ ...sampleProject(), editorSettings });
    expect(await restoredEditor(zip)).toEqual(editorSettings);
  });

  it('TC-26: a backup without the setting is accepted and the setting is off', async () => {
    const { zip } = await buildSample();
    const stored = readJson<Project>(unzipSync(zip), 'project.json').editorSettings;
    expect(stored).toEqual(EDITOR);

    const restored = await restoredEditor(zip);
    expect(restored).toMatchObject(EDITOR);
    expect(restored?.requireExplicitSceneEndings).not.toBe(true);
  });

  it.each(['yes', 1, null])('TC-26: rejects the value %j', async value => {
    const withValue = (requireExplicitSceneEndings: unknown) =>
      tamperProject(p => (p.editorSettings = { ...EDITOR, requireExplicitSceneEndings }));

    // Control: the same edit with a boolean is accepted.
    expect((await parse(await withValue(false))).ok).toBe(true);
    await expectError(await withValue(value), 'invalid_project');
  });
});
