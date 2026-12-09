// TASK-editor-ui-redesign Pha 8 (AC-23): `author`, `gameVersion`, `titleSettings.credits`
// đi đủ đường dữ liệu: IndexedDB, sao lưu, hot-reload, Web Game ZIP.
import { describe, it, expect, afterEach } from 'vitest';
import 'fake-indexeddb/auto';
import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate';
import type { Project, PublishedGameBundle } from '@vn-engine/shared-types';
import { IndexedDBProjectRepository } from '../src/core/repositories/IndexedDBProjectRepository';
import { buildProjectBackup, parseProjectBackup } from '../src/core/services/projectBackup';
import { buildHotReloadPayload } from '../src/core/services/hotReloadPayload';
import { buildPublishedGameZip } from '../src/core/services/publishedBundle';

const AUTHOR = 'Lantern Studio';
const GAME_VERSION = '1.2.0';
const CREDITS = 'Written by An\nArt by Binh\n\nMusic by Chi';

function baseProject(): Project {
  return {
    id: 'proj-credits',
    title: 'Credits Sample',
    version: 1,
    ownerId: 'local-author',
    defaultLanguage: 'en',
    updatedAt: 1000,
    files: [
      {
        id: 'f1',
        name: 'main.vns',
        content: 'scene start {\n  "Hello"\n}\n',
        order: 0,
        version: 1,
      },
    ],
    variables: [],
    assets: [],
    uiScreens: [],
    customScripts: [],
  };
}

function projectWithFields(): Project {
  return {
    ...baseProject(),
    author: AUTHOR,
    gameVersion: GAME_VERSION,
    titleSettings: { credits: CREDITS },
  };
}

// ---------------------------------------------------------------------------
// (a) IndexedDBProjectRepository
// ---------------------------------------------------------------------------
describe('TC-24 (a): IndexedDBProjectRepository keeps author, gameVersion, credits', () => {
  let repository: IndexedDBProjectRepository | undefined;

  afterEach(async () => {
    await repository?.close();
    repository = undefined;
  });

  it('TC-24: updateProject then getProject keeps author, gameVersion and titleSettings.credits', async () => {
    repository = new IndexedDBProjectRepository('test_tc24_db_' + Date.now() + Math.random());
    const created = await repository.createProject({
      title: 'Credits Sample',
      displaySettings: {
        width: 1920,
        height: 1080,
        orientation: 'landscape',
        lockAspectRatio: true,
      },
    });

    await repository.updateProject({
      ...created,
      author: AUTHOR,
      gameVersion: GAME_VERSION,
      titleSettings: { ...created.titleSettings, credits: CREDITS },
    });

    const reloaded = await repository.getProject(created.id);
    expect(reloaded?.author).toBe(AUTHOR);
    expect(reloaded?.gameVersion).toBe(GAME_VERSION);
    expect(reloaded?.titleSettings?.credits).toBe(CREDITS);
  });
});

// ---------------------------------------------------------------------------
// (b) buildProjectBackup -> parseProjectBackup
// ---------------------------------------------------------------------------
const getNoBlob = async () => null;

const parse = (data: Uint8Array) =>
  parseProjectBackup(data, { newProjectId: 'proj-new', existingTitles: [], now: 9000 });

async function backupOf(project: Project): Promise<Uint8Array> {
  return (await buildProjectBackup({ project, getAssetBlob: getNoBlob, now: 5000 })).zip;
}

/** Sửa project.json trong một file sao lưu hợp lệ rồi nén lại. */
async function tamperProject(
  project: Project,
  change: (p: Record<string, unknown>) => void,
): Promise<Uint8Array> {
  const entries = unzipSync(await backupOf(project));
  const json = JSON.parse(strFromU8(entries['project.json'] ?? new Uint8Array())) as Record<
    string,
    unknown
  >;
  change(json);
  entries['project.json'] = strToU8(JSON.stringify(json));
  return zipSync(entries);
}

async function expectInvalidProject(data: Uint8Array): Promise<void> {
  const result = await parse(data);
  expect(result.ok).toBe(false);
  if (!result.ok) {
    expect(result.error).toBe('invalid_project');
    expect(result.message.length).toBeGreaterThan(0);
  }
}

describe('TC-24 (b): project backup keeps author, gameVersion, credits', () => {
  it('TC-24: backup then restore keeps author, gameVersion and titleSettings.credits', async () => {
    const result = await parse(await backupOf(projectWithFields()));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.project.author).toBe(AUTHOR);
    expect(result.project.gameVersion).toBe(GAME_VERSION);
    expect(result.project.titleSettings?.credits).toBe(CREDITS);
  });

  it('TC-24: a backup without the three fields restores without those keys', async () => {
    const data = await tamperProject(projectWithFields(), p => {
      delete p.author;
      delete p.gameVersion;
      p.titleSettings = {};
    });
    const result = await parse(data);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect('author' in result.project).toBe(false);
    expect('gameVersion' in result.project).toBe(false);
    expect('credits' in (result.project.titleSettings ?? {})).toBe(false);
  });

  it('TC-24: a backup of a project that never had the fields restores without those keys', async () => {
    const result = await parse(await backupOf(baseProject()));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect('author' in result.project).toBe(false);
    expect('gameVersion' in result.project).toBe(false);
    expect(result.project.titleSettings?.credits).toBeUndefined();
  });

  it('TC-24: author that is not a string is rejected as invalid_project', async () => {
    await expectInvalidProject(await tamperProject(projectWithFields(), p => (p.author = 5)));
  });

  it('TC-24: gameVersion that is not a string is rejected as invalid_project', async () => {
    await expectInvalidProject(await tamperProject(projectWithFields(), p => (p.gameVersion = 5)));
  });

  it('TC-24: titleSettings.credits that is not a string is rejected as invalid_project', async () => {
    await expectInvalidProject(
      await tamperProject(projectWithFields(), p => (p.titleSettings = { credits: [] })),
    );
  });
});

// ---------------------------------------------------------------------------
// (c) buildHotReloadPayload
// ---------------------------------------------------------------------------
describe('TC-24 (c): hot-reload payload carries author, gameVersion, credits', () => {
  it('TC-24: payload has author and gameVersion next to title, and titleSettings.credits, when set', () => {
    const payload = buildHotReloadPayload(projectWithFields(), []) as unknown as Record<
      string,
      unknown
    > & { titleSettings?: { credits?: string } };
    expect(payload.title).toBe('Credits Sample');
    expect(payload.author).toBe(AUTHOR);
    expect(payload.gameVersion).toBe(GAME_VERSION);
    expect(payload.titleSettings?.credits).toBe(CREDITS);
  });

  it('TC-24: payload has no author, gameVersion or credits keys when the project has none', () => {
    const payload = buildHotReloadPayload(baseProject(), []) as unknown as Record<string, unknown>;
    expect('author' in payload).toBe(false);
    expect('gameVersion' in payload).toBe(false);
    const titleSettings = (payload.titleSettings ?? {}) as Record<string, unknown>;
    expect('credits' in titleSettings).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// (d) PublishedGameBundle in the Web Game ZIP
// ---------------------------------------------------------------------------
async function bundleFromZip(project: Project): Promise<PublishedGameBundle> {
  const { zip } = await buildPublishedGameZip({ project, program: [], getAssetBlob: getNoBlob });
  const bytes = unzipSync(zip)['project.json'];
  if (!bytes) throw new Error('project.json missing in zip');
  return JSON.parse(strFromU8(bytes)) as PublishedGameBundle;
}

describe('TC-24 (d): published bundle in the ZIP carries author, gameVersion, credits', () => {
  it('TC-24: bundle has author, gameVersion and titleSettings.credits when set', async () => {
    const bundle = await bundleFromZip(projectWithFields());
    expect(bundle.title).toBe('Credits Sample');
    expect(bundle.author).toBe(AUTHOR);
    expect(bundle.gameVersion).toBe(GAME_VERSION);
    expect(bundle.titleSettings?.credits).toBe(CREDITS);
  });

  it('TC-24: bundle has no author, gameVersion or credits keys when the project has none', async () => {
    const bundle = await bundleFromZip(baseProject());
    expect('author' in bundle).toBe(false);
    expect('gameVersion' in bundle).toBe(false);
    expect('credits' in (bundle.titleSettings ?? {})).toBe(false);
  });
});
