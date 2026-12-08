import { describe, it, expect, vi } from 'vitest';
import type { AssetRef, ProjectTitleSettings } from '@vn-engine/shared-types';
import type { TitleScreenConfig } from '../src/core/contracts';
import { resolveTitleConfig } from '../src/adapters/titleConfigResolver';
import { AssetResolverAdapter } from '../src/adapters/AssetResolverAdapter';
import type { DiagnosticBus, DiagnosticReportInput } from '../src/services/diagnosticBus';

describe('resolveTitleConfig', () => {
  const sampleAssets: AssetRef[] = [
    {
      id: 'img_logo',
      category: 'ui',
      ext: 'png',
      storageUrl: 'blob:http://localhost/logo-blob',
      sizeBytes: 1024,
    },
    {
      id: 'img_bg',
      category: 'background',
      ext: 'jpg',
      storageUrl: 'blob:http://localhost/bg-blob',
      sizeBytes: 2048,
    },
    {
      id: 'aud_bgm',
      category: 'bgm',
      ext: 'mp3',
      storageUrl: 'blob:http://localhost/bgm-blob',
      sizeBytes: 4096,
    },
    {
      id: 'img_empty_url',
      category: 'sprite',
      ext: 'png',
      storageUrl: '',
      sizeBytes: 512,
    },
    {
      id: 'aud_empty_url',
      category: 'voice',
      ext: 'mp3',
      storageUrl: '',
      sizeBytes: 512,
    },
  ];

  it('returns empty object when both title and titleSettings are undefined', () => {
    const result = resolveTitleConfig(undefined, undefined, sampleAssets);
    expect(result).toEqual({});
  });

  describe('title resolving', () => {
    it('trims and sets title when provided with non-empty content', () => {
      const result = resolveTitleConfig('  Starfall Echoes  ', undefined, sampleAssets);
      expect(result.title).toBe('Starfall Echoes');
    });

    it('omits title key when title is undefined', () => {
      const result = resolveTitleConfig(undefined, undefined, sampleAssets);
      expect(result).not.toHaveProperty('title');
    });

    it('omits title key when title is an empty string', () => {
      const result = resolveTitleConfig('', undefined, sampleAssets);
      expect(result).not.toHaveProperty('title');
    });

    it('omits title key when title is whitespace-only', () => {
      const result = resolveTitleConfig('   \t\n  ', undefined, sampleAssets);
      expect(result).not.toHaveProperty('title');
    });
  });

  describe('asset resolving', () => {
    it('resolves image assets to logoUrl and backgroundUrl (URLs), and audio asset to bgmTrack (asset id)', () => {
      const titleSettings: ProjectTitleSettings = {
        logoAssetId: 'img_logo',
        backgroundAssetId: 'img_bg',
        bgmAssetId: 'aud_bgm',
      };

      const result: Partial<TitleScreenConfig> = resolveTitleConfig(
        'My Game',
        titleSettings,
        sampleAssets,
      );

      expect(result).toEqual({
        title: 'My Game',
        logoUrl: 'blob:http://localhost/logo-blob',
        backgroundUrl: 'blob:http://localhost/bg-blob',
        bgmTrack: 'aud_bgm',
      });
    });

    it('omits keys if asset ids are not found in assets list', () => {
      const titleSettings: ProjectTitleSettings = {
        logoAssetId: 'non_existent_logo',
        backgroundAssetId: 'non_existent_bg',
        bgmAssetId: 'non_existent_bgm',
      };

      const result = resolveTitleConfig('Title', titleSettings, sampleAssets);

      expect(result).toEqual({ title: 'Title' });
      expect(result).not.toHaveProperty('logoUrl');
      expect(result).not.toHaveProperty('backgroundUrl');
      expect(result).not.toHaveProperty('bgmTrack');
    });

    it('omits logoUrl and backgroundUrl if referenced asset is not of type image', () => {
      const titleSettings: ProjectTitleSettings = {
        logoAssetId: 'aud_bgm',
        backgroundAssetId: 'aud_bgm',
      };

      const result = resolveTitleConfig(undefined, titleSettings, sampleAssets);

      expect(result).not.toHaveProperty('logoUrl');
      expect(result).not.toHaveProperty('backgroundUrl');
    });

    it('omits bgmTrack if referenced asset is not of type audio', () => {
      const titleSettings: ProjectTitleSettings = {
        bgmAssetId: 'img_bg',
      };

      const result = resolveTitleConfig(undefined, titleSettings, sampleAssets);

      expect(result).not.toHaveProperty('bgmTrack');
    });

    it('omits keys when asset has an empty storageUrl', () => {
      const titleSettings: ProjectTitleSettings = {
        logoAssetId: 'img_empty_url',
        backgroundAssetId: 'img_empty_url',
        bgmAssetId: 'aud_empty_url',
      };

      const result = resolveTitleConfig(undefined, titleSettings, sampleAssets);

      expect(result).not.toHaveProperty('logoUrl');
      expect(result).not.toHaveProperty('backgroundUrl');
      expect(result).not.toHaveProperty('bgmTrack');
    });
  });

  it('TC-12: bgmTrack is an asset id that the audio resolver maps to storageUrl and ext without ERR_MISSING_AUDIO', () => {
    const reported: DiagnosticReportInput[] = [];
    const diagnosticBus: DiagnosticBus = {
      report: vi.fn((diag: DiagnosticReportInput) => {
        reported.push(diag);
      }),
      clear: vi.fn(),
      setEditorOrigin: vi.fn(),
    };
    const assets: AssetRef[] = [
      {
        id: 'bgm_title',
        category: 'bgm',
        ext: 'ogg',
        storageUrl: 'blob:http://localhost/x',
        sizeBytes: 4096,
      },
    ];
    const adapter = new AssetResolverAdapter(() => ({ id: 'proj_test', assets }), diagnosticBus);

    const result = resolveTitleConfig('Title', { bgmAssetId: 'bgm_title' }, assets);

    expect(result.bgmTrack).toBe('bgm_title');
    expect(adapter.getAssetAudioResolver()(result.bgmTrack!)).toBe('blob:http://localhost/x');
    expect(adapter.getAssetAudioFormatResolver()(result.bgmTrack!)).toBe('ogg');
    expect(reported.filter(d => d.code === 'ERR_MISSING_AUDIO')).toEqual([]);
  });
});

describe('TASK-player-ui-redesign: author, version and credits in title config (AC-02)', () => {
  it('PUR-TC-04: returns title, credits, author and version without any asset', () => {
    const result = resolveTitleConfig('T', { credits: 'C' }, [], {
      author: 'A',
      gameVersion: '1.0',
    });

    expect(result).toEqual({ title: 'T', credits: 'C', author: 'A', version: '1.0' });
  });

  it('PUR-TC-04: trims author/gameVersion, keeps credits verbatim, works with assets omitted', () => {
    const credits = '  Story: A\n\nArt: B  ';
    const result = resolveTitleConfig('T', { credits }, undefined, {
      author: '  Team  ',
      gameVersion: ' 1.2.0 ',
    });

    expect(result).toEqual({ title: 'T', credits, author: 'Team', version: '1.2.0' });
  });

  it('PUR-TC-04: credits and metadata coexist with resolved asset urls', () => {
    const assets: AssetRef[] = [
      {
        id: 'img_bg',
        category: 'background',
        ext: 'png',
        storageUrl: 'blob:http://localhost/bg',
        sizeBytes: 1,
      },
    ];
    const result = resolveTitleConfig(
      'T',
      { backgroundAssetId: 'img_bg', credits: 'Line 1\nLine 2' },
      assets,
      { author: 'A', gameVersion: '2.0' },
    );

    expect(result).toEqual({
      title: 'T',
      backgroundUrl: 'blob:http://localhost/bg',
      credits: 'Line 1\nLine 2',
      author: 'A',
      version: '2.0',
    });
  });

  it('PUR-TC-05: wrong-typed metadata (number, object) yields no author/version keys', () => {
    const result = resolveTitleConfig('T', undefined, [], { author: 42, gameVersion: { v: 1 } });

    expect(result).toEqual({ title: 'T' });
    expect(result).not.toHaveProperty('author');
    expect(result).not.toHaveProperty('version');
  });

  it('PUR-TC-05: null metadata values and an empty metadata object yield no keys', () => {
    expect(resolveTitleConfig('T', undefined, [], { author: null, gameVersion: null })).toEqual({
      title: 'T',
    });
    expect(resolveTitleConfig('T', undefined, [], {})).toEqual({ title: 'T' });
  });

  it('PUR-TC-05: whitespace-only author/gameVersion/credits yield no keys', () => {
    const result = resolveTitleConfig('T', { credits: '  \n\t ' }, [], {
      author: '   ',
      gameVersion: '\t',
    });

    expect(result).toEqual({ title: 'T' });
    expect(result).not.toHaveProperty('author');
    expect(result).not.toHaveProperty('version');
    expect(result).not.toHaveProperty('credits');
  });

  it('PUR-TC-05: wrong-typed credits from untrusted titleSettings yield no credits key', () => {
    const badSettings = { credits: 42 } as unknown as ProjectTitleSettings;
    const result = resolveTitleConfig('T', badSettings, [], { author: 'A' });

    expect(result).toEqual({ title: 'T', author: 'A' });
    expect(result).not.toHaveProperty('credits');
  });

  it('PUR-TC-05: the old 3-argument call still works and returns no metadata keys', () => {
    const result = resolveTitleConfig('T', { credits: 'C' }, []);

    expect(result).not.toHaveProperty('author');
    expect(result).not.toHaveProperty('version');
    expect(result).toEqual({ title: 'T', credits: 'C' });
  });
});
