// apps/editor/tests/asset_usage.test.ts
// TASK-asset-identity Pha B1 - TC-15 (AC-06, AC-12, mục 4.5 "Định nghĩa chỉ mục").
import { describe, it, expect } from 'vitest';
import type { AssetCategory, AssetRef, ProjectTitleSettings } from '@vn-engine/shared-types';
import { Compiler, type AssetReference } from '@vn-engine/dsl-compiler';
import { buildAssetUsageIndex } from '../src/core/services/assetUsage';

/** Tham chiếu lấy từ script thật qua compiler (không truyền assets nên không có diagnostic asset, AC-09). */
function refsOf(lines: string[]): AssetReference[] {
  const result = new Compiler().compileString(lines.join('\n'), 'main.vns');
  if (!result.assetReferences) {
    throw new Error(
      `Fixture script failed to produce an AST: ${JSON.stringify(result.errors ?? [])}`,
    );
  }
  return result.assetReferences;
}

function asset(id: string, category: AssetCategory, ext = 'png'): AssetRef {
  return { id, category, ext, storageUrl: `blob:${id}`, sizeBytes: 1 };
}

/** Rút gọn tham chiếu thành `kind@line` để so thứ tự xuất hiện. */
function shape(refs: AssetReference[] | undefined): string[] {
  return (refs ?? []).map(r => `${r.kind}@${r.loc?.line ?? '?'}`);
}

describe('buildAssetUsageIndex (TC-15)', () => {
  it('TC-15: counts references per id in exactById and resolvedById', () => {
    const refs = refsOf([
      'scene intro {',
      '  background bg_room',
      '  play music bgm_theme',
      '  background bg_room',
      '  show alice.happy',
      '}',
    ]);
    const assets = [
      asset('bg_room', 'background'),
      asset('bgm_theme', 'bgm', 'mp3'),
      asset('alice.happy', 'sprite'),
    ];

    const index = buildAssetUsageIndex(refs, assets);

    expect(index.exactById.get('bg_room')).toHaveLength(2);
    expect(index.resolvedById.get('bg_room')).toHaveLength(2);
    expect(index.exactById.get('bgm_theme')).toHaveLength(1);
    expect(index.resolvedById.get('bgm_theme')).toHaveLength(1);
    expect(index.exactById.get('alice.happy')).toHaveLength(1);
    expect(index.resolvedById.get('alice.happy')).toHaveLength(1);
    expect(index.resolvedById.get('bg_room')?.every(r => r.assetId === 'bg_room')).toBe(true);
  });

  it('TC-15: `show alice` without a default resolves to the alphabetically first expression (resolvedById), but exactById keeps the written id', () => {
    const refs = refsOf(['scene intro {', '  show alice', '}']);
    // Thứ tự nhập: sad trước happy; luật AC-06 chọn theo chữ cái nên vẫn là happy.
    const assets = [asset('alice.sad', 'sprite'), asset('alice.happy', 'sprite')];

    const index = buildAssetUsageIndex(refs, assets);
    const showRef = refs.find(r => r.kind === 'sprite' && r.assetId === 'alice');
    expect(showRef).toBeDefined();

    expect(index.resolvedById.get('alice.happy')).toContain(showRef);
    expect(index.exactById.get('alice.happy') ?? []).not.toContain(showRef);
    expect(index.exactById.get('alice')).toContain(showRef);

    expect(index.resolvedById.get('alice.sad') ?? []).toHaveLength(0);
    expect(index.unused.has('alice.happy')).toBe(false);
    expect(index.unused.has('alice.sad')).toBe(true);
  });

  it('TC-15: `show alice.default` with only `alice` resolves to `alice`', () => {
    const refs = refsOf(['scene intro {', '  show alice.default', '}']);
    const assets = [asset('alice', 'sprite')];

    const index = buildAssetUsageIndex(refs, assets);
    const showRef = refs.find(r => r.kind === 'sprite');
    expect(showRef?.assetId).toBe('alice.default');

    expect(index.resolvedById.get('alice')).toContain(showRef);
    expect(index.exactById.get('alice.default')).toContain(showRef);
    expect(index.exactById.get('alice') ?? []).not.toContain(showRef);
    expect(index.unused.has('alice')).toBe(false);
  });

  it('TC-15: `hide alice` is in byCharacter but does not mark any expression as used', () => {
    const refs = refsOf(['scene intro {', '  show alice.happy', '  hide alice', '}']);
    const assets = [asset('alice.happy', 'sprite'), asset('alice.sad', 'sprite')];

    const index = buildAssetUsageIndex(refs, assets);
    const hideRef = refs.find(r => r.kind === 'sprite-character');
    expect(hideRef).toBeDefined();

    expect(index.byCharacter.get('alice')).toContain(hideRef);
    expect(shape(index.byCharacter.get('alice'))).toEqual(['sprite@2', 'sprite-character@3']);

    // hide không nằm trong exactById (mọi kind trừ sprite-character) và không phân giải tới asset nào.
    for (const list of index.exactById.values()) {
      expect(list).not.toContain(hideRef);
    }
    for (const list of index.resolvedById.values()) {
      expect(list).not.toContain(hideRef);
    }
    expect(index.resolvedById.get('alice.sad') ?? []).toHaveLength(0);
    expect(index.unused.has('alice.sad')).toBe(true);
    expect(index.unused.has('alice.happy')).toBe(false);
  });

  it('TC-15: `hide alice` alone leaves every expression of alice unused', () => {
    const refs = refsOf(['scene intro {', '  hide alice', '}']);
    const assets = [asset('alice.happy', 'sprite'), asset('alice.sad', 'sprite')];

    const index = buildAssetUsageIndex(refs, assets);

    expect(index.byCharacter.get('alice')).toHaveLength(1);
    expect(index.unused).toEqual(new Set(['alice.happy', 'alice.sad']));
  });

  it('TC-15: inspect of a sprite asset is in byCharacter; inspect of a background is not', () => {
    // `inspect` chỉ nhận một Identifier (không có `.biểu cảm`), nên asset sprite ở đây là sprite trần `alice`.
    const refs = refsOf([
      'scene intro {',
      '  inspect alice {',
      '    "A."',
      '  }',
      '  inspect hall {',
      '    "B."',
      '  }',
      '}',
    ]);
    const assets = [asset('alice', 'sprite'), asset('hall', 'background')];

    const index = buildAssetUsageIndex(refs, assets);
    const inspectAlice = refs.find(r => r.kind === 'inspect' && r.assetId === 'alice');
    const inspectHall = refs.find(r => r.kind === 'inspect' && r.assetId === 'hall');

    expect(index.byCharacter.get('alice')).toContain(inspectAlice);
    expect(index.byCharacter.has('hall')).toBe(false);
    for (const list of index.byCharacter.values()) {
      expect(list).not.toContain(inspectHall);
    }

    expect(index.resolvedById.get('alice')).toContain(inspectAlice);
    expect(index.resolvedById.get('hall')).toContain(inspectHall);
    expect(index.exactById.get('hall')).toContain(inspectHall);
    expect(index.unused.size).toBe(0);
  });

  it('TC-15: unused holds exactly the assets with no resolved reference', () => {
    const refs = refsOf([
      'scene intro {',
      '  background bg_room',
      '  show bob.sad',
      '  play sound sfx_click',
      '}',
    ]);
    const assets = [
      asset('bg_room', 'background'),
      asset('bg_night', 'background'),
      asset('bob.sad', 'sprite'),
      asset('bob.happy', 'sprite'),
      asset('sfx_click', 'sfx', 'ogg'),
      asset('voice_01', 'voice', 'mp3'),
    ];

    const index = buildAssetUsageIndex(refs, assets);

    expect(index.unused).toEqual(new Set(['bg_night', 'bob.happy', 'voice_01']));
  });

  it('TC-15: assets referenced only by titleSettings are not unused', () => {
    const refs = refsOf(['scene intro {', '  background bg_room', '}']);
    const assets = [
      asset('bg_room', 'background'),
      asset('title_bg', 'background'),
      asset('title_logo', 'ui'),
      asset('title_bgm', 'bgm', 'mp3'),
      asset('orphan', 'background'),
    ];
    const titleSettings: ProjectTitleSettings = {
      backgroundAssetId: 'title_bg',
      logoAssetId: 'title_logo',
      bgmAssetId: 'title_bgm',
    };

    const index = buildAssetUsageIndex(refs, assets, titleSettings);

    expect(index.unused).toEqual(new Set(['orphan']));
    // titleSettings không phải tham chiếu trong script.
    expect(index.resolvedById.has('title_bg')).toBe(false);
  });

  it('TC-15: without titleSettings, the same title assets are unused', () => {
    const refs = refsOf(['scene intro {', '  background bg_room', '}']);
    const assets = [asset('bg_room', 'background'), asset('title_bg', 'background')];

    const index = buildAssetUsageIndex(refs, assets);

    expect(index.unused).toEqual(new Set(['title_bg']));
  });

  it('TC-15: references to ids that do not exist do not break the index', () => {
    const refs = refsOf([
      'scene intro {',
      '  background ghost_bg',
      '  show nobody.sad',
      '  show nobody',
      '  hide nobody',
      '  play music ghost_bgm',
      '  background bg_room',
      '}',
    ]);
    const assets = [asset('bg_room', 'background'), asset('bg_night', 'background')];

    const index = buildAssetUsageIndex(refs, assets);

    expect(index.resolvedById.has('ghost_bg')).toBe(false);
    expect(index.resolvedById.has('nobody.sad')).toBe(false);
    expect(index.resolvedById.has('nobody')).toBe(false);
    expect(index.resolvedById.has('ghost_bgm')).toBe(false);
    expect(index.resolvedById.get('bg_room')).toHaveLength(1);
    expect(index.unused).toEqual(new Set(['bg_night']));
    expect(shape(index.byCharacter.get('nobody'))).toEqual([
      'sprite@3',
      'sprite@4',
      'sprite-character@5',
    ]);
  });

  it('TC-15: an empty project yields empty maps', () => {
    const index = buildAssetUsageIndex([], []);

    expect(index.exactById.size).toBe(0);
    expect(index.resolvedById.size).toBe(0);
    expect(index.byCharacter.size).toBe(0);
    expect(index.unused.size).toBe(0);
  });

  it('TC-15: references in every map keep the order they appear in the script', () => {
    const refs = refsOf([
      'scene intro {',
      '  show alice.happy',
      '  background bg_room',
      '  show alice',
      '  hide alice',
      '  show alice.happy',
      '  if true {',
      '    show alice.happy',
      '    background bg_room',
      '  }',
      '}',
    ]);
    const assets = [asset('alice.happy', 'sprite'), asset('bg_room', 'background')];

    const index = buildAssetUsageIndex(refs, assets);

    expect(shape(index.exactById.get('alice.happy'))).toEqual(['sprite@2', 'sprite@6', 'sprite@8']);
    // `show alice` (dòng 4) phân giải tới alice.happy theo AC-06, nằm đúng vị trí theo thứ tự.
    expect(shape(index.resolvedById.get('alice.happy'))).toEqual([
      'sprite@2',
      'sprite@4',
      'sprite@6',
      'sprite@8',
    ]);
    expect(shape(index.resolvedById.get('bg_room'))).toEqual(['background@3', 'background@9']);
    expect(shape(index.byCharacter.get('alice'))).toEqual([
      'sprite@2',
      'sprite@4',
      'sprite-character@5',
      'sprite@6',
      'sprite@8',
    ]);
  });
});
