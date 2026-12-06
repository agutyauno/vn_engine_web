import type { AssetCategory, AssetRef } from '@vn-engine/shared-types';
import { RESERVED_ASSET_WORDS, parseAssetId, type AssetIdError } from '@vn-engine/dsl-compiler';

const RESERVED_WORD_SET: ReadonlySet<string> = new Set(RESERVED_ASSET_WORDS);

function findConflictTarget(
  id: string,
  category: AssetCategory,
  pool: ReadonlyArray<Pick<AssetRef, 'id' | 'category'>>,
): { category: AssetCategory; name: string } | null {
  if (category === 'sprite') {
    const spriteName = parseAssetId(id).sprite;
    const conflict = pool.find(a => a.category !== 'sprite' && a.id === spriteName);
    return conflict ? { category: conflict.category, name: conflict.id } : null;
  }
  const conflict = pool.find(a => a.category === 'sprite' && parseAssetId(a.id).sprite === id);
  return conflict ? { category: 'sprite', name: id } : null;
}

/**
 * Formats an `AssetIdError` into a human-readable English message for import and edit dialogs.
 */
export function formatAssetIdError(
  error: AssetIdError,
  id: string,
  category: AssetCategory,
  pool: ReadonlyArray<Pick<AssetRef, 'id' | 'category'>>,
): string {
  switch (error) {
    case 'empty':
      return 'ID is required.';
    case 'invalid_segment':
      return 'Invalid characters (use a-z, 0-9, _).';
    case 'too_many_segments':
      return 'Use at most one dot (sprite.variant).';
    case 'non_sprite_has_variant':
      return 'Only sprites can have a variant.';
    case 'reserved_word': {
      const reservedSeg = id.split('.').find(seg => RESERVED_WORD_SET.has(seg)) ?? id;
      return `'${reservedSeg}' is a reserved word.`;
    }
    case 'sprite_conflict': {
      const target = findConflictTarget(id, category, pool);
      if (target) {
        return `Conflicts with ${target.category} '${target.name}'.`;
      }
      return `Conflicts with existing '${id}'.`;
    }
    case 'duplicate':
      return 'Duplicate ID in this import.';
  }
}
