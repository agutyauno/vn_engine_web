// TASK-EMERGENCY-DRAFT-SNAPSHOT Phase 1: service thuần cho nháp khẩn cấp (AC-06, AC-09, AC-01).
import { describe, it, expect } from 'vitest';
import type { Project, ScriptFile } from '@vn-engine/shared-types';
import type { DraftSnapshot } from '../../src/core/contracts/repository';
import {
  DRAFT_SNAPSHOT_DEBOUNCE_MS,
  buildDraftSnapshot,
  changedDraftFileIds,
  shouldOfferDraft,
} from '../../src/core/services/draftSnapshot';

function makeFile(id: string, content: string, overrides: Partial<ScriptFile> = {}): ScriptFile {
  return { id, name: `${id}.vns`, content, order: 0, version: 1, ...overrides };
}

function makeProject(overrides: Partial<Project> = {}): Project {
  return {
    id: 'proj-1',
    title: 'Draft Test',
    version: 1,
    ownerId: 'local',
    defaultLanguage: 'en',
    updatedAt: 1000,
    files: [makeFile('file-1', 'scene start\n'), makeFile('file-2', 'scene two\n', { order: 1 })],
    variables: [],
    assets: [],
    uiScreens: [],
    customScripts: [],
    ...overrides,
  };
}

function makeSnapshot(files: ScriptFile[], overrides: Partial<DraftSnapshot> = {}): DraftSnapshot {
  return {
    projectId: 'proj-1',
    files,
    projectUpdatedAt: 2000,
    capturedAt: 2500,
    ...overrides,
  };
}

function savedFiles(): ScriptFile[] {
  return makeProject().files.map(f => ({ ...f }));
}

describe('draftSnapshot service', () => {
  it('TC-03: DRAFT_SNAPSHOT_DEBOUNCE_MS is 1000 ms (AC-01)', () => {
    expect(DRAFT_SNAPSHOT_DEBOUNCE_MS).toBe(1000);
  });

  describe('buildDraftSnapshot', () => {
    it('TC-03: returns projectId, files, projectUpdatedAt and capturedAt', () => {
      const project = makeProject({ updatedAt: 1234 });

      const snapshot = buildDraftSnapshot(project, 5678);

      expect(snapshot.projectId).toBe('proj-1');
      expect(snapshot.files).toEqual(project.files);
      expect(snapshot.projectUpdatedAt).toBe(1234);
      expect(snapshot.capturedAt).toBe(5678);
    });

    it('TC-03: files is a copy, so mutating the source array does not change the draft', () => {
      const project = makeProject();
      const snapshot = buildDraftSnapshot(project, 5000);

      expect(snapshot.files).not.toBe(project.files);
      project.files.push(makeFile('file-3', 'scene three\n'));
      project.files.splice(0, 1);

      expect(snapshot.files.map(f => f.id)).toEqual(['file-1', 'file-2']);
    });

    it('TC-03: mutating a source file after capture does not change the draft', () => {
      const project = makeProject();
      const snapshot = buildDraftSnapshot(project, 5000);

      const source = project.files[0]!;
      source.content = 'scene start\n  "Changed after capture"\n';
      source.name = 'renamed.vns';

      const captured = snapshot.files[0]!;
      expect(captured).not.toBe(source);
      expect(captured.content).toBe('scene start\n');
      expect(captured.name).toBe('file-1.vns');
    });

    it('TC-03: projectUpdatedAt falls back to now when project.updatedAt is missing', () => {
      const project = makeProject();
      delete project.updatedAt;

      const snapshot = buildDraftSnapshot(project, 7777);

      expect(snapshot.projectUpdatedAt).toBe(7777);
      expect(snapshot.capturedAt).toBe(7777);
    });
  });

  describe('shouldOfferDraft', () => {
    it('TC-04: newer draft with different content -> true', () => {
      const files = savedFiles();
      files[0]!.content = 'scene start\n  "Unsaved line"\n';

      expect(shouldOfferDraft(makeProject(), makeSnapshot(files))).toBe(true);
    });

    it('TC-04: newer draft with a different file name -> true', () => {
      const files = savedFiles();
      files[1]!.name = 'chapter2.vns';

      expect(shouldOfferDraft(makeProject(), makeSnapshot(files))).toBe(true);
    });

    it('TC-04: newer draft with an added file -> true', () => {
      const files = [...savedFiles(), makeFile('file-3', 'scene three\n', { order: 2 })];

      expect(shouldOfferDraft(makeProject(), makeSnapshot(files))).toBe(true);
    });

    it('TC-04: newer draft with a removed file -> true', () => {
      const files = savedFiles().slice(0, 1);

      expect(shouldOfferDraft(makeProject(), makeSnapshot(files))).toBe(true);
    });

    it('TC-05: projectUpdatedAt equal to saved.updatedAt -> false', () => {
      const files = savedFiles();
      files[0]!.content = 'changed\n';

      expect(shouldOfferDraft(makeProject(), makeSnapshot(files, { projectUpdatedAt: 1000 }))).toBe(
        false,
      );
    });

    it('TC-05: projectUpdatedAt older than saved.updatedAt -> false', () => {
      const files = savedFiles();
      files[0]!.content = 'changed\n';

      expect(shouldOfferDraft(makeProject(), makeSnapshot(files, { projectUpdatedAt: 500 }))).toBe(
        false,
      );
    });

    it('TC-05: same content in a different array order and with different version/order -> false', () => {
      const [first, second] = savedFiles();
      const files = [
        { ...second!, order: 7, version: 9 },
        { ...first!, order: 3, version: 4 },
      ];

      expect(shouldOfferDraft(makeProject(), makeSnapshot(files))).toBe(false);
    });

    it('TC-05: different projectId -> false', () => {
      const files = savedFiles();
      files[0]!.content = 'changed\n';

      expect(
        shouldOfferDraft(makeProject(), makeSnapshot(files, { projectId: 'proj-other' })),
      ).toBe(false);
    });

    it('TC-05: saved.updatedAt missing and draft content differs -> true (treated as 0)', () => {
      const saved = makeProject();
      delete saved.updatedAt;
      const files = savedFiles();
      files[0]!.content = 'changed\n';

      expect(shouldOfferDraft(saved, makeSnapshot(files, { projectUpdatedAt: 1 }))).toBe(true);
    });
  });

  describe('changedDraftFileIds', () => {
    it('TC-06: returns ids of new files and files with different name/content, not identical ones', () => {
      const saved = [
        makeFile('same', 'unchanged\n'),
        makeFile('content', 'old\n'),
        makeFile('name', 'body\n'),
        makeFile('meta-only', 'meta\n'),
      ];
      const draft = [
        makeFile('same', 'unchanged\n'),
        makeFile('content', 'new\n'),
        makeFile('name', 'body\n', { name: 'renamed.vns' }),
        makeFile('meta-only', 'meta\n', { order: 5, version: 3 }),
        makeFile('added', 'brand new\n'),
      ];

      const ids = changedDraftFileIds(saved, draft);

      expect([...ids].sort()).toEqual(['added', 'content', 'name']);
    });

    it('TC-06: identical file sets -> empty list', () => {
      expect(changedDraftFileIds(savedFiles(), savedFiles())).toEqual([]);
    });
  });
});
