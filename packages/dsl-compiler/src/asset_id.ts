import type { AssetCategory, AssetRef } from '@vn-engine/shared-types';
import { Identifier, allTokens } from './lexer';
import type { AssetReferenceKind } from './references';

export type AssetIdError =
  | 'empty'
  | 'invalid_segment'
  | 'too_many_segments'
  | 'non_sprite_has_expression'
  | 'reserved_word'
  | 'duplicate'
  | 'character_conflict';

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
 * Tách id asset thành tên nhân vật và biểu cảm (nếu có).
 * @param id Khoá định danh asset.
 */
export function parseAssetId(id: string): { character: string; expression?: string } {
  const dotIndex = id.indexOf('.');
  if (dotIndex === -1) {
    return { character: id };
  }
  return {
    character: id.slice(0, dotIndex),
    expression: id.slice(dotIndex + 1),
  };
}

/** Asset dùng cho bản default của nhân vật theo AC-06; null nếu nhân vật không có sprite nào. Chỉ xét asset category 'sprite'. */
export function resolveDefaultSpriteId(
  character: string,
  assets: ReadonlyArray<Pick<AssetRef, 'id' | 'category'>>,
): string | null {
  let bareId: string | null = null;
  let minExpression: string | null = null;
  let minExpressionId: string | null = null;

  for (const asset of assets) {
    if (asset.category !== 'sprite') continue;
    const { character: parsedCharacter, expression } = parseAssetId(asset.id);
    if (parsedCharacter !== character) continue;

    if (expression === 'default') {
      return asset.id;
    }
    if (expression === undefined) {
      bareId = asset.id;
      continue;
    }
    if (minExpression === null || expression < minExpression) {
      minExpression = expression;
      minExpressionId = asset.id;
    }
  }

  return bareId ?? minExpressionId;
}

/** Các id sprite trần `<c>` bị che vì có `<c>.default` (AC-33), sắp theo id. */
export function findShadowedSpriteIds(
  assets: ReadonlyArray<Pick<AssetRef, 'id' | 'category'>>,
): string[] {
  const bareIds = new Set<string>();
  const defaultCharacters = new Set<string>();

  for (const asset of assets) {
    if (asset.category !== 'sprite') continue;
    const { character, expression } = parseAssetId(asset.id);
    if (expression === undefined) {
      bareIds.add(asset.id);
    } else if (expression === 'default') {
      defaultCharacters.add(character);
    }
  }

  const shadowed: string[] = [];
  for (const id of bareIds) {
    if (defaultCharacters.has(id)) {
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
    return 'non_sprite_has_expression';
  }

  const character = segments[0];
  if (character === undefined) {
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
      if (asset.category !== 'sprite' && asset.id === character) {
        return 'character_conflict';
      }
    } else if (asset.category === 'sprite' && parseAssetId(asset.id).character === id) {
      return 'character_conflict';
    }
  }

  return null;
}

const EXPECTED_CATEGORIES: Record<AssetReferenceKind, readonly AssetCategory[] | null> = {
  background: ['background'],
  sprite: ['sprite'],
  'sprite-character': ['sprite'],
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
