// TASK-asset-identity Pha A4: AssetResolverAdapter tra asset theo id (AC-06, AC-10).
// Spec: docs/tasks/TASK-asset-identity.md §2 AC-06, AC-10, §4.4, TC-12, TC-13.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { AssetCategory } from '@vn-engine/shared-types';
import { AssetResolverAdapter } from '../src/adapters/AssetResolverAdapter';
import type { DiagnosticBus, DiagnosticReportInput } from '../src/services/diagnosticBus';

/** Asset theo AssetRef mới; URL mặc định suy từ id để test dễ đọc. */
function asset(id: string, category: AssetCategory, storageUrl?: string, ext = 'png') {
  return {
    id,
    category,
    ext,
    storageUrl: storageUrl ?? `https://cdn.example.com/${id}.${ext}`,
    sizeBytes: 100,
  };
}

type TestAsset = ReturnType<typeof asset>;

function urlOf(id: string, ext = 'png'): string {
  return `https://cdn.example.com/${id}.${ext}`;
}

describe('AssetResolverAdapter (TASK-asset-identity)', () => {
  let mockDiagnosticBus: DiagnosticBus;
  let reported: Array<Record<string, unknown>>;

  beforeEach(() => {
    reported = [];
    mockDiagnosticBus = {
      report: vi.fn((diag: DiagnosticReportInput) => {
        reported.push(diag as unknown as Record<string, unknown>);
      }),
      clear: vi.fn(),
      setEditorOrigin: vi.fn(),
    };
  });

  function makeAdapter(assets: TestAsset[]): AssetResolverAdapter {
    return new AssetResolverAdapter(() => ({ id: 'proj_test', assets }), mockDiagnosticBus);
  }

  function reportsFor(code: string, assetKey: string): Array<Record<string, unknown>> {
    return reported.filter(d => d.code === code && d.assetKey === assetKey);
  }

  describe('TC-12: graphic resolution by id', () => {
    it('TC-12: ("alice", "happy") resolves to the asset alice.happy', () => {
      const resolver = makeAdapter([
        asset('alice', 'sprite'),
        asset('alice.happy', 'sprite'),
        asset('alice.sad', 'sprite'),
      ]).getAssetGraphicResolver();

      expect(resolver('alice', 'happy')).toBe(urlOf('alice.happy'));
      expect(reported).toEqual([]);
    });

    it('TC-12: ("alice", "default") resolves to alice when only the bare sprite exists', () => {
      const resolver = makeAdapter([
        asset('alice', 'sprite'),
        asset('alice.happy', 'sprite'),
      ]).getAssetGraphicResolver();

      expect(resolver('alice', 'default')).toBe(urlOf('alice'));
      expect(reported).toEqual([]);
    });

    it('TC-12: ("alice", "default") prefers alice.default over alice when both exist', () => {
      const resolver = makeAdapter([
        asset('alice', 'sprite'),
        asset('alice.default', 'sprite'),
      ]).getAssetGraphicResolver();

      expect(resolver('alice', 'default')).toBe(urlOf('alice.default'));
    });

    it('TC-12: ("alice", "") is treated as a request for the default sprite', () => {
      const resolver = makeAdapter([
        asset('alice', 'sprite'),
        asset('alice.happy', 'sprite'),
      ]).getAssetGraphicResolver();

      expect(resolver('alice', '')).toBe(urlOf('alice'));
    });

    it('TC-12: without alice, the default falls back to the first expression in code order (not insertion order)', () => {
      const resolver = makeAdapter([
        asset('alice.sad', 'sprite'),
        asset('alice.happy', 'sprite'),
      ]).getAssetGraphicResolver();

      expect(resolver('alice', 'default')).toBe(urlOf('alice.happy'));
      expect(reported).toEqual([]);
    });

    it('TC-12: the default rule only considers sprite assets of that character', () => {
      const resolver = makeAdapter([
        asset('alicia.a', 'sprite'),
        asset('alice.zed', 'sprite'),
      ]).getAssetGraphicResolver();

      expect(resolver('alice', 'default')).toBe(urlOf('alice.zed'));
    });

    it('TC-12: a call without variant looks up the exact id (background)', () => {
      const resolver = makeAdapter([
        asset('bg_room', 'background', undefined, 'jpg'),
        asset('alice', 'sprite'),
      ]).getAssetGraphicResolver();

      expect(resolver('bg_room')).toBe(urlOf('bg_room', 'jpg'));
      expect(reported).toEqual([]);
    });

    it('TC-12: a single-argument call with "alice.happy" looks up that exact id (inspect)', () => {
      const resolver = makeAdapter([
        asset('alice', 'sprite'),
        asset('alice.happy', 'sprite'),
      ]).getAssetGraphicResolver();

      expect(resolver('alice.happy')).toBe(urlOf('alice.happy'));
    });

    it('TC-12: ui assets resolve through the graphic resolver by id', () => {
      const resolver = makeAdapter([asset('ui_frame', 'ui')]).getAssetGraphicResolver();

      expect(resolver('ui_frame')).toBe(urlOf('ui_frame'));
    });

    it('TC-12: the lookup tables follow project data changes', () => {
      let assets: TestAsset[] = [asset('bg_room', 'background')];
      const adapter = new AssetResolverAdapter(() => ({ assets }), mockDiagnosticBus);
      const resolver = adapter.getAssetGraphicResolver();

      expect(resolver('bg_room')).toBe(urlOf('bg_room'));

      assets = [asset('bg_room', 'background', 'https://cdn.example.com/new_room.png')];
      expect(resolver('bg_room')).toBe('https://cdn.example.com/new_room.png');
    });
  });

  describe('TC-12: audio resolution by id', () => {
    it('TC-12: the audio resolver returns the storageUrl of the exact id', () => {
      const resolver = makeAdapter([
        asset('bgm_rain', 'bgm', undefined, 'ogg'),
        asset('sfx_door', 'sfx', undefined, 'wav'),
        asset('voice_alice_01', 'voice', undefined, 'mp3'),
      ]).getAssetAudioResolver();

      expect(resolver('bgm_rain')).toBe(urlOf('bgm_rain', 'ogg'));
      expect(resolver('sfx_door')).toBe(urlOf('sfx_door', 'wav'));
      expect(resolver('voice_alice_01')).toBe(urlOf('voice_alice_01', 'mp3'));
      expect(reported).toEqual([]);
    });

    it('TC-12: the audio format resolver returns ext of the asset (blob: URL has no extension)', () => {
      const formatResolver = makeAdapter([
        asset('bgm_rain', 'bgm', 'blob:http://localhost:3000/1234-abcd', 'ogg'),
      ]).getAssetAudioFormatResolver();

      expect(formatResolver('bgm_rain')).toBe('ogg');
    });

    it('TC-12: the audio format resolver returns undefined for an unknown id', () => {
      const formatResolver = makeAdapter([
        asset('bgm_rain', 'bgm', 'blob:http://localhost:3000/1234-abcd', 'ogg'),
      ]).getAssetAudioFormatResolver();

      expect(formatResolver('bgm_missing')).toBeUndefined();
      expect(formatResolver('bgm_rain.ogg')).toBeUndefined();
    });

    it('TC-12: image and audio lookups are separate tables', () => {
      const adapter = makeAdapter([
        asset('bg_room', 'background'),
        asset('bgm_rain', 'bgm', undefined, 'ogg'),
      ]);

      expect(adapter.getAssetGraphicResolver()('bgm_rain')).toBeUndefined();
      expect(adapter.getAssetAudioResolver()('bg_room')).toBeUndefined();
    });
  });

  describe('TC-13: no fallback matching, missing assets are reported once', () => {
    const projectAssets = (): TestAsset[] => [
      asset('alice', 'sprite'),
      asset('alice.happy', 'sprite'),
      asset('bg_room', 'background'),
      asset('bgm_rain', 'bgm', undefined, 'ogg'),
    ];

    it('TC-13: does not match an old file-name style key ("alice.png")', () => {
      const resolver = makeAdapter(projectAssets()).getAssetGraphicResolver();

      expect(resolver('alice.png')).toBeUndefined();
      expect(reportsFor('ERR_MISSING_GRAPHIC', 'alice.png')).toHaveLength(1);
    });

    it('TC-13: does not match by a legacy name field or its basename', () => {
      const legacy = { ...asset('hero', 'sprite'), name: 'Hero.png' };
      const assets: TestAsset[] = [legacy];
      const resolver = makeAdapter(assets).getAssetGraphicResolver();

      expect(resolver('Hero.png')).toBeUndefined();
      expect(resolver('Hero')).toBeUndefined();
      expect(reportsFor('ERR_MISSING_GRAPHIC', 'Hero.png')).toHaveLength(1);
      expect(reportsFor('ERR_MISSING_GRAPHIC', 'Hero')).toHaveLength(1);
    });

    it('TC-13: matching is case-sensitive ("Alice", "happy")', () => {
      const resolver = makeAdapter(projectAssets()).getAssetGraphicResolver();

      expect(resolver('Alice', 'happy')).toBeUndefined();
      expect(resolver('Alice', 'default')).toBeUndefined();
      expect(resolver('BG_ROOM')).toBeUndefined();
      expect(reportsFor('ERR_MISSING_GRAPHIC', 'Alice.happy')).toHaveLength(1);
      expect(reportsFor('ERR_MISSING_GRAPHIC', 'Alice')).toHaveLength(1);
      expect(reportsFor('ERR_MISSING_GRAPHIC', 'BG_ROOM')).toHaveLength(1);
    });

    it('TC-13: does not match the old underscore syntax "alice_happy" as a single argument', () => {
      const resolver = makeAdapter(projectAssets()).getAssetGraphicResolver();

      expect(resolver('alice_happy')).toBeUndefined();
      expect(reportsFor('ERR_MISSING_GRAPHIC', 'alice_happy')).toHaveLength(1);
    });

    it('TC-13: an unknown expression does not fall back to the default or any other sprite', () => {
      const resolver = makeAdapter(projectAssets()).getAssetGraphicResolver();

      expect(resolver('alice', 'excited')).toBeUndefined();
      expect(reportsFor('ERR_MISSING_GRAPHIC', 'alice.excited')).toHaveLength(1);
    });

    it('TC-13: direct URLs do not pass through the graphic resolver', () => {
      const resolver = makeAdapter(projectAssets()).getAssetGraphicResolver();

      for (const key of ['https://x/a.png', 'blob:abc', '/a.png']) {
        expect(resolver(key)).toBeUndefined();
        expect(reportsFor('ERR_MISSING_GRAPHIC', key)).toHaveLength(1);
      }
    });

    it('TC-13: direct URLs do not pass through the audio resolver', () => {
      const resolver = makeAdapter(projectAssets()).getAssetAudioResolver();

      for (const key of ['https://x/a.mp3', 'blob:abc', '/a.mp3']) {
        expect(resolver(key)).toBeUndefined();
        expect(reportsFor('ERR_MISSING_AUDIO', key)).toHaveLength(1);
      }
    });

    it('TC-13: audio matching is case-sensitive and does not match by name', () => {
      const legacy = { ...asset('bgm_theme', 'bgm', undefined, 'mp3'), name: 'Main Theme' };
      const assets: TestAsset[] = [...projectAssets(), legacy];
      const resolver = makeAdapter(assets).getAssetAudioResolver();

      expect(resolver('BGM_RAIN')).toBeUndefined();
      expect(resolver('Main Theme')).toBeUndefined();
      expect(reportsFor('ERR_MISSING_AUDIO', 'BGM_RAIN')).toHaveLength(1);
      expect(reportsFor('ERR_MISSING_AUDIO', 'Main Theme')).toHaveLength(1);
    });

    it('TC-13: warning key is "<character>.<expression>" for an expression and is reported once for two calls', () => {
      const resolver = makeAdapter([asset('bg_room', 'background')]).getAssetGraphicResolver();

      expect(resolver('alice', 'happy')).toBeUndefined();
      expect(resolver('alice', 'happy')).toBeUndefined();

      const diags = reported.filter(d => d.code === 'ERR_MISSING_GRAPHIC');
      expect(diags).toHaveLength(1);
      expect(diags[0]).toEqual(
        expect.objectContaining({
          category: 'asset',
          severity: 'warning',
          code: 'ERR_MISSING_GRAPHIC',
          assetKey: 'alice.happy',
        }),
      );
    });

    it('TC-13: warning key is the character name for a missing default sprite, reported once', () => {
      const resolver = makeAdapter([asset('bg_room', 'background')]).getAssetGraphicResolver();

      expect(resolver('alice', 'default')).toBeUndefined();
      expect(resolver('alice', '')).toBeUndefined();

      const diags = reported.filter(d => d.code === 'ERR_MISSING_GRAPHIC');
      expect(diags).toHaveLength(1);
      expect(diags[0]).toEqual(expect.objectContaining({ assetKey: 'alice' }));
    });

    it('TC-13: warning key is the id for a call without variant, reported once', () => {
      const resolver = makeAdapter([asset('alice', 'sprite')]).getAssetGraphicResolver();

      expect(resolver('bg_missing')).toBeUndefined();
      expect(resolver('bg_missing')).toBeUndefined();

      const diags = reported.filter(d => d.code === 'ERR_MISSING_GRAPHIC');
      expect(diags).toHaveLength(1);
      expect(diags[0]).toEqual(expect.objectContaining({ assetKey: 'bg_missing' }));
    });

    it('TC-13: a missing audio id is reported once as ERR_MISSING_AUDIO with the id as key', () => {
      const resolver = makeAdapter(projectAssets()).getAssetAudioResolver();

      expect(resolver('bgm_missing')).toBeUndefined();
      expect(resolver('bgm_missing')).toBeUndefined();

      const diags = reported.filter(d => d.code === 'ERR_MISSING_AUDIO');
      expect(diags).toHaveLength(1);
      expect(diags[0]).toEqual(
        expect.objectContaining({
          category: 'asset',
          severity: 'warning',
          code: 'ERR_MISSING_AUDIO',
          assetKey: 'bgm_missing',
        }),
      );
    });

    it('TC-13: an asset with an empty storageUrl counts as not found', () => {
      const adapter = makeAdapter([
        asset('bg_empty', 'background', ''),
        asset('alice.happy', 'sprite', ''),
        asset('bgm_empty', 'bgm', '', 'ogg'),
      ]);
      const graphic = adapter.getAssetGraphicResolver();
      const audio = adapter.getAssetAudioResolver();

      expect(graphic('bg_empty')).toBeUndefined();
      expect(graphic('alice', 'happy')).toBeUndefined();
      expect(audio('bgm_empty')).toBeUndefined();
      expect(reportsFor('ERR_MISSING_GRAPHIC', 'bg_empty')).toHaveLength(1);
      expect(reportsFor('ERR_MISSING_GRAPHIC', 'alice.happy')).toHaveLength(1);
      expect(reportsFor('ERR_MISSING_AUDIO', 'bgm_empty')).toHaveLength(1);
    });
  });

  describe('existing behaviour kept', () => {
    it('does not report missing asset warnings for empty or blank keys', () => {
      const resolver = makeAdapter([asset('alice', 'sprite')]).getAssetGraphicResolver();

      expect(resolver('')).toBeUndefined();
      expect(resolver('   ')).toBeUndefined();
      expect(mockDiagnosticBus.report).not.toHaveBeenCalled();
    });

    it('resetWarnedAssets() lets a missing asset be reported again', () => {
      const adapter = makeAdapter([asset('alice', 'sprite')]);
      const resolver = adapter.getAssetGraphicResolver();

      resolver('bg_missing');
      adapter.resetWarnedAssets();
      resolver('bg_missing');

      expect(reportsFor('ERR_MISSING_GRAPHIC', 'bg_missing')).toHaveLength(2);
    });
  });
});
