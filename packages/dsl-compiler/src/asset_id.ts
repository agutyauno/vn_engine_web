import type { AssetCategory, AssetRef } from '@vn-engine/shared-types';
import { Identifier, allTokens } from './lexer';
import type { AssetReferenceKind } from './references';

export type AssetIdError =
  | 'empty'
  | 'invalid_segment'
  | 'too_many_segments'
  | 'non_sprite_has_variant'
  | 'reserved_word'
  | 'duplicate'
  | 'sprite_conflict';

const SEGMENT_RE = /^[a-z_][a-z0-9_]*$/;
const KEYWORD_PATTERN_RE = /^\\b(?:\(([A-Za-z0-9_|]+)\)|([A-Za-z0-9_]+))\\b$/;

function buildReservedAssetWords(): readonly string[] {
  const words = new Set<string>();
  for (const token of allTokens) {
    if ((token.CATEGORIES ?? []).includes(Identifier)) continue;
    if (!(token.PATTERN instanceof RegExp)) continue;
    const match = KEYWORD_PATTERN_RE.exec(token.PATTERN.source);
    if (!match) continue;
    const body = match[1] ?? match[2] ?? '';
    for (const spelling of body.split('|')) {
      if (SEGMENT_RE.test(spelling)) {
        words.add(spelling);
      }
    }
  }
  return Array.from(words);
}

/** Từ khoá DSL không dùng được làm id (lấy từ lexer). */
export const RESERVED_ASSET_WORDS: readonly string[] = buildReservedAssetWords();

const RESERVED_WORD_SET: ReadonlySet<string> = new Set(RESERVED_ASSET_WORDS);

/**
 * Tách id asset thành tên sprite và variant (nếu có).
 * @param id Khoá định danh asset.
 */
export function parseAssetId(id: string): { sprite: string; variant?: string } {
  const dotIndex = id.indexOf('.');
  if (dotIndex === -1) {
    return { sprite: id };
  }
  return {
    sprite: id.slice(0, dotIndex),
    variant: id.slice(dotIndex + 1),
  };
}

/** Asset dùng cho bản default của sprite theo AC-06; null nếu sprite không có asset nào. Chỉ xét asset category 'sprite'. */
export function resolveDefaultSpriteId(
  sprite: string,
  assets: ReadonlyArray<Pick<AssetRef, 'id' | 'category'>>,
): string | null {
  let bareId: string | null = null;
  let minVariant: string | null = null;
  let minVariantId: string | null = null;

  for (const asset of assets) {
    if (asset.category !== 'sprite') continue;
    const { sprite: parsedSprite, variant } = parseAssetId(asset.id);
    if (parsedSprite !== sprite) continue;

    if (variant === 'default') {
      return asset.id;
    }
    if (variant === undefined) {
      bareId = asset.id;
      continue;
    }
    if (minVariant === null || variant < minVariant) {
      minVariant = variant;
      minVariantId = asset.id;
    }
  }

  return bareId ?? minVariantId;
}

/** Các id sprite trần `<s>` bị che vì có `<s>.default` (AC-33), sắp theo id. */
export function findShadowedSpriteIds(
  assets: ReadonlyArray<Pick<AssetRef, 'id' | 'category'>>,
): string[] {
  const bareIds = new Set<string>();
  const defaultSprites = new Set<string>();

  for (const asset of assets) {
    if (asset.category !== 'sprite') continue;
    const { sprite, variant } = parseAssetId(asset.id);
    if (variant === undefined) {
      bareIds.add(asset.id);
    } else if (variant === 'default') {
      defaultSprites.add(sprite);
    }
  }

  const shadowed: string[] = [];
  for (const id of bareIds) {
    if (defaultSprites.has(id)) {
      shadowed.push(id);
    }
  }

  return shadowed.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/**
 * Kiểm tra tính hợp lệ của id asset theo category và danh sách asset hiện có.
 * @param id Khoá định danh cần kiểm tra.
 * @param category Loại asset.
 * @param existing Danh sách asset hiện có trong project.
 * @param ignoreId Id được bỏ qua khi kiểm tra trùng (dùng khi Rename/đổi category).
 */
export function validateAssetId(
  id: string,
  category: AssetCategory,
  existing: ReadonlyArray<Pick<AssetRef, 'id' | 'category'>>,
  ignoreId?: string,
): AssetIdError | null {
  if (id.length === 0) {
    return 'empty';
  }

  const segments = id.split('.');
  for (const segment of segments) {
    if (!SEGMENT_RE.test(segment)) {
      return 'invalid_segment';
    }
  }

  if (segments.length > 2) {
    return 'too_many_segments';
  }

  if (category !== 'sprite' && segments.length === 2) {
    return 'non_sprite_has_variant';
  }

  const sprite = segments[0];
  if (sprite === undefined) {
    return 'invalid_segment';
  }

  for (const segment of segments) {
    if (RESERVED_WORD_SET.has(segment)) {
      return 'reserved_word';
    }
  }

  for (const asset of existing) {
    if (ignoreId !== undefined && asset.id === ignoreId) continue;
    if (asset.id === id) {
      return 'duplicate';
    }
  }

  for (const asset of existing) {
    if (ignoreId !== undefined && asset.id === ignoreId) continue;
    if (category === 'sprite') {
      if (asset.category !== 'sprite' && asset.id === sprite) {
        return 'sprite_conflict';
      }
    } else if (asset.category === 'sprite' && parseAssetId(asset.id).sprite === id) {
      return 'sprite_conflict';
    }
  }

  return null;
}

const EXPECTED_CATEGORIES: Record<AssetReferenceKind, readonly AssetCategory[] | null> = {
  background: ['background'],
  sprite: ['sprite'],
  'sprite-name': ['sprite'],
  inspect: ['sprite', 'background'],
  'play-music': ['bgm'],
  intro: ['bgm'],
  'play-sound': ['sfx'],
  'play-voice': ['voice'],
  'play-other': null,
};

/**
 * Loại asset hợp lệ cho từng loại tham chiếu; `null` là không kiểm tra loại.
 * @param kind Loại tham chiếu asset trong script.
 */
export function expectedCategoriesFor(kind: AssetReferenceKind): readonly AssetCategory[] | null {
  return EXPECTED_CATEGORIES[kind];
}
