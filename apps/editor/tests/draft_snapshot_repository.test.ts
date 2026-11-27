// TASK-EMERGENCY-DRAFT-SNAPSHOT Phase 1: repository IndexedDB cho nháp khẩn cấp (AC-12).
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import 'fake-indexeddb/auto';
import type { ScriptFile } from '@vn-engine/shared-types';
import type { DraftSnapshot } from '../src/core/contracts/repository';
import { IndexedDBDraftSnapshotRepository } from '../src/core/repositories/IndexedDBDraftSnapshotRepository';

let dbCounter = 0;

function makeFile(id: string, content: string, overrides: Partial<ScriptFile> = {}): ScriptFile {
  return { id, name: `${id}.vns`, content, order: 0, version: 1, ...overrides };
}

function makeSnapshot(projectId: string, overrides: Partial<DraftSnapshot> = {}): DraftSnapshot {
  return {
    projectId,
    files: [makeFile('file-1', 'scene start\n  "Hello"\n')],
    projectUpdatedAt: 2000,
    capturedAt: 2500,
    ...overrides,
  };
}

describe('IndexedDBDraftSnapshotRepository', () => {
  let repository: IndexedDBDraftSnapshotRepository;

  beforeEach(() => {
    dbCounter += 1;
    repository = new IndexedDBDraftSnapshotRepository(
      `test_vn_engine_drafts_${Date.now()}_${dbCounter}`,
    );
  });

  afterEach(async () => {
    await repository.close();
  });

  it('TC-01: saveSnapshot then getSnapshot returns the stored record', async () => {
    const snapshot = makeSnapshot('proj-a', {
      files: [makeFile('file-1', 'scene start\n'), makeFile('file-2', 'scene two\n', { order: 1 })],
    });

    await repository.saveSnapshot(snapshot);
    const loaded = await repository.getSnapshot('proj-a');

    expect(loaded).toEqual(snapshot);
  });

  it('TC-01: saving again for the same projectId overwrites the previous draft', async () => {
    await repository.saveSnapshot(makeSnapshot('proj-a'));
    const second = makeSnapshot('proj-a', {
      files: [makeFile('file-1', 'scene start\n  "Edited"\n')],
      projectUpdatedAt: 3000,
      capturedAt: 3500,
    });

    await repository.saveSnapshot(second);
    const loaded = await repository.getSnapshot('proj-a');

    expect(loaded).toEqual(second);
  });

  it('TC-02: getSnapshot returns null when no draft exists', async () => {
    await expect(repository.getSnapshot('missing')).resolves.toBeNull();
  });

  it('TC-02: deleteSnapshot resolves when no draft exists', async () => {
    await expect(repository.deleteSnapshot('missing')).resolves.toBeUndefined();
  });

  it('TC-02: getSnapshot returns null after deleteSnapshot', async () => {
    await repository.saveSnapshot(makeSnapshot('proj-a'));

    await repository.deleteSnapshot('proj-a');

    await expect(repository.getSnapshot('proj-a')).resolves.toBeNull();
  });

  it('TC-02: drafts of two projects are independent', async () => {
    const draftA = makeSnapshot('proj-a');
    const draftB = makeSnapshot('proj-b', {
      files: [makeFile('file-b', 'scene b\n')],
      projectUpdatedAt: 4000,
      capturedAt: 4100,
    });
    await repository.saveSnapshot(draftA);
    await repository.saveSnapshot(draftB);

    expect(await repository.getSnapshot('proj-a')).toEqual(draftA);
    expect(await repository.getSnapshot('proj-b')).toEqual(draftB);

    await repository.deleteSnapshot('proj-a');

    expect(await repository.getSnapshot('proj-a')).toBeNull();
    expect(await repository.getSnapshot('proj-b')).toEqual(draftB);
  });
});
