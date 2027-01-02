import { describe, it, expect } from 'vitest';
import type { Project, Instruction } from '@vn-engine/shared-types';
import {
  buildHotReloadPayload,
  type HotReloadPayloadExtra,
} from '../../src/core/services/hotReloadPayload';

// TASK-preview-reload-and-save-backlog Pha 2: `restart` chưa có trên HotReloadPayloadExtra.
type ExtraWithRestart = HotReloadPayloadExtra & { restart?: boolean };

describe('buildHotReloadPayload (TASK-editor-title-branding E5)', () => {
  const sampleProgram: Instruction[] = [{ type: 'HIDE_DIALOGUE' }];

  const baseProject: Project = {
    id: 'proj-branding-test',
    title: 'Echoes of the Sea',
    version: 1,
    ownerId: 'user-123',
    defaultLanguage: 'en',
    entryScene: 'main.vns',
    files: [
      {
        id: 'file-1',
        name: 'main.vns',
        content: 'scene start {\n  "Hello world!"\n}\n',
        order: 0,
        version: 1,
      },
    ],
    assets: [
      {
        id: 'asset-bg-1',
        category: 'background',
        ext: 'png',
        storageUrl: 'https://cdn.example.com/ocean_bg.png',
        sizeBytes: 2048,
      },
      {
        id: 'asset-logo-1',
        category: 'ui',
        ext: 'png',
        storageUrl: 'https://cdn.example.com/sea_logo.png',
        sizeBytes: 1024,
      },
    ],
    variables: [],
    uiScreens: [],
    customScripts: [],
  };

  it('always includes program, projectId, assets, and project title', () => {
    const payload = buildHotReloadPayload(baseProject, sampleProgram);

    expect(payload.program).toBe(sampleProgram);
    expect(payload.projectId).toBe(baseProject.id);
    expect(payload.assets).toBe(baseProject.assets);
    expect(payload.title).toBe('Echoes of the Sea');
  });

  it('includes titleSettings when present on project, and preserves exact contents', () => {
    const projectWithTitleSettings: Project = {
      ...baseProject,
      titleSettings: {
        logoAssetId: 'asset-logo-1',
        backgroundAssetId: 'asset-bg-1',
        bgmAssetId: 'asset-bgm-1',
      },
    };

    const payload = buildHotReloadPayload(projectWithTitleSettings, sampleProgram);

    expect(payload).toHaveProperty('titleSettings');
    expect(payload.titleSettings).toEqual({
      logoAssetId: 'asset-logo-1',
      backgroundAssetId: 'asset-bg-1',
      bgmAssetId: 'asset-bgm-1',
    });
  });

  it('omits titleSettings key entirely when project does not have titleSettings', () => {
    const payload = buildHotReloadPayload(baseProject, sampleProgram);

    expect(payload).not.toHaveProperty('titleSettings');
  });

  it('omits optional extra fields (scene, line, preserveState, startMode) when extra is not provided', () => {
    const payload = buildHotReloadPayload(baseProject, sampleProgram);

    expect(payload).not.toHaveProperty('scene');
    expect(payload).not.toHaveProperty('line');
    expect(payload).not.toHaveProperty('preserveState');
    expect(payload).not.toHaveProperty('startMode');
  });

  it('only includes provided extra fields and leaves out unpassed ones without undefined keys', () => {
    const payloadWithSceneAndLine = buildHotReloadPayload(baseProject, sampleProgram, {
      scene: 'chapter1.vns',
      line: 42,
    });

    expect(payloadWithSceneAndLine.scene).toBe('chapter1.vns');
    expect(payloadWithSceneAndLine.line).toBe(42);
    expect(payloadWithSceneAndLine).not.toHaveProperty('preserveState');
    expect(payloadWithSceneAndLine).not.toHaveProperty('startMode');

    const payloadWithStartMode = buildHotReloadPayload(baseProject, sampleProgram, {
      startMode: 'title',
      preserveState: true,
    });

    expect(payloadWithStartMode.startMode).toBe('title');
    expect(payloadWithStartMode.preserveState).toBe(true);
    expect(payloadWithStartMode).not.toHaveProperty('scene');
    expect(payloadWithStartMode).not.toHaveProperty('line');
  });

  it('does not produce undefined keys when extra fields are explicitly set to undefined', () => {
    const payload = buildHotReloadPayload(baseProject, sampleProgram, {
      scene: undefined,
      line: undefined,
      preserveState: undefined,
      startMode: undefined,
    });

    expect(payload).not.toHaveProperty('scene');
    expect(payload).not.toHaveProperty('line');
    expect(payload).not.toHaveProperty('preserveState');
    expect(payload).not.toHaveProperty('startMode');
  });
  describe('entryScene (TASK-PRV-ENTRY)', () => {
    const multiProgram: Instruction[] = [
      { type: 'SCENE', name: 'start' },
      { type: 'HIDE_DIALOGUE' },
      { type: 'SCENE', name: 'chapter2_intro' },
      { type: 'SCENE', name: 'chapter2_end' },
    ];
    const multiFileProject: Project = {
      ...baseProject,
      entryScene: 'chapter2.vns',
      files: [
        { id: 'f1', name: 'main.vns', content: 'scene start {\n  "A"\n}\n', order: 0, version: 1 },
        {
          id: 'f2',
          name: 'chapter2.vns',
          content: 'scene chapter2_intro {\n  "B"\n}\nscene chapter2_end {\n  "C"\n}\n',
          order: 1,
          version: 1,
        },
      ],
    };

    it('resolves the entry file to the first scene declared in it', () => {
      const payload = buildHotReloadPayload(multiFileProject, multiProgram);
      expect(payload.entryScene).toBe('chapter2_intro');
    });

    it('passes through an entryScene that is already a scene name', () => {
      const payload = buildHotReloadPayload(
        { ...multiFileProject, entryScene: 'chapter2_end' },
        multiProgram,
      );
      expect(payload.entryScene).toBe('chapter2_end');
    });

    it('omits entryScene when the project has none', () => {
      const { entryScene: _omit, ...noEntry } = multiFileProject;
      void _omit;
      const payload = buildHotReloadPayload(noEntry, multiProgram);
      expect(payload).not.toHaveProperty('entryScene');
    });

    it('omits entryScene when it cannot be resolved', () => {
      const payload = buildHotReloadPayload(
        { ...multiFileProject, entryScene: 'missing.vns' },
        multiProgram,
      );
      expect(payload).not.toHaveProperty('entryScene');
    });

    it('keeps entryScene alongside an explicit Run from Cursor target', () => {
      const payload = buildHotReloadPayload(multiFileProject, multiProgram, {
        line: 3,
        startMode: 'scene',
      });
      expect(payload.entryScene).toBe('chapter2_intro');
      expect(payload.line).toBe(3);
    });
  });

  describe('TASK-APPLY-SETTINGS TC-08: project settings travel with the payload (AC-03)', () => {
    it('TC-08: legacy delay 3 (seconds) is sent as normalized 3000 ms', () => {
      const payload = buildHotReloadPayload(
        {
          ...baseProject,
          displaySettings: {
            width: 1080.6,
            height: 1920,
            orientation: 'landscape',
            lockAspectRatio: false,
          },
          gameplaySettings: {
            unmetChoiceDisplay: 'hidden',
            textSpeed: 5,
            autoForwardDelay: 3,
            defaultVolumes: { master: 100, bgm: 80, sfx: 0.5, voice: 1 },
          },
        },
        sampleProgram,
      );

      expect(payload).toMatchObject({
        gameplaySettings: {
          unmetChoiceDisplay: 'hidden',
          textSpeed: 20,
          autoForwardDelay: 3000,
          defaultVolumes: { master: 1, bgm: 0.8, sfx: 0.5, voice: 1 },
        },
        displaySettings: {
          width: 1081,
          height: 1920,
          orientation: 'portrait',
          lockAspectRatio: false,
        },
      });
    });

    it('TC-08: a project without settings still gets the §4 defaults in the payload', () => {
      const payload = buildHotReloadPayload(baseProject, sampleProgram);

      expect(payload).toHaveProperty('gameplaySettings');
      expect(payload).toHaveProperty('displaySettings');
      expect(payload).toMatchObject({
        gameplaySettings: {
          unmetChoiceDisplay: 'disabled',
          textSpeed: 40,
          autoForwardDelay: 2000,
          defaultVolumes: { master: 1, bgm: 0.8, sfx: 0.9, voice: 1 },
        },
        displaySettings: {
          width: 1920,
          height: 1080,
          orientation: 'landscape',
          lockAspectRatio: true,
        },
      });
    });

    it('TC-08: the payload settings are copies, not the project objects', () => {
      const project: Project = {
        ...baseProject,
        gameplaySettings: {
          unmetChoiceDisplay: 'disabled',
          textSpeed: 40,
          autoForwardDelay: 2000,
          defaultVolumes: { master: 1, bgm: 0.8, sfx: 0.9, voice: 1 },
        },
      };
      const payload = buildHotReloadPayload(project, sampleProgram) as unknown as Record<
        string,
        unknown
      >;

      expect(payload.gameplaySettings).toEqual(project.gameplaySettings);
      expect(payload.gameplaySettings).not.toBe(project.gameplaySettings);
    });
  });

  describe('TASK-preview-reload-and-save-backlog TC-06: restart flag (AC-05)', () => {
    it('TC-06: buildHotReloadPayload(project, program, { restart: true }) sets restart: true', () => {
      const extra: ExtraWithRestart = { restart: true, startMode: 'title' };
      const payload = buildHotReloadPayload(baseProject, sampleProgram, extra);

      expect(payload).toHaveProperty('restart', true);
      expect(payload.startMode).toBe('title');
    });

    it('TC-06: restart is omitted when not passed (no extra, other extras, or explicit undefined)', () => {
      expect(buildHotReloadPayload(baseProject, sampleProgram)).not.toHaveProperty('restart');
      expect(
        buildHotReloadPayload(baseProject, sampleProgram, { line: 3, startMode: 'scene' }),
      ).not.toHaveProperty('restart');
      const extra: ExtraWithRestart = { restart: undefined };
      expect(buildHotReloadPayload(baseProject, sampleProgram, extra)).not.toHaveProperty(
        'restart',
      );
    });
  });

  describe('TASK-beginner-usability: file names for the error box (AC-07)', () => {
    const file = (id: string, name: string, order: number): Project['files'][number] => ({
      id,
      name,
      content: '',
      order,
      version: 1,
    });

    it('TC-07: fileNames maps the id of every project file to its name', () => {
      const project: Project = {
        ...baseProject,
        files: [
          file('file-abc123', 'chuong_1.vns', 0),
          file('file-def456', 'Chương 2.vns', 1),
          file('file-empty', 'ghi_chu.vns', 2),
        ],
      };

      const expected = {
        'file-abc123': 'chuong_1.vns',
        'file-def456': 'Chương 2.vns',
        'file-empty': 'ghi_chu.vns',
      };
      expect(buildHotReloadPayload(project, sampleProgram).fileNames).toEqual(expected);
      expect(
        buildHotReloadPayload(project, sampleProgram, { line: 3, fileId: 'file-def456' }).fileNames,
      ).toEqual(expected);
    });

    it('TC-07: fileNames follows a renamed file', () => {
      const renamed: Project = { ...baseProject, files: [file('file-1', 'mo_dau.vns', 0)] };

      expect(buildHotReloadPayload(baseProject, sampleProgram).fileNames).toEqual({
        'file-1': 'main.vns',
      });
      expect(buildHotReloadPayload(renamed, sampleProgram).fileNames).toEqual({
        'file-1': 'mo_dau.vns',
      });
    });
  });
});
