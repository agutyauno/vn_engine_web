import type { AssetCategory } from '@vn-engine/shared-types';
import { validateAssetId } from '@vn-engine/dsl-compiler';

const VALID_ASSET_CATEGORIES: ReadonlySet<string> = new Set<AssetCategory>([
  'background',
  'sprite',
  'bgm',
  'sfx',
  'voice',
  'ui',
]);

function isAssetCategory(value: unknown): value is AssetCategory {
  return typeof value === 'string' && VALID_ASSET_CATEGORIES.has(value);
}

/**
 * Kiểm tra asset có khớp cấu trúc `AssetRef` hiện hành và quy tắc id hợp lệ hay không (AC-32).
 */
export function isCurrentAssetRef(asset: unknown): boolean {
  if (typeof asset !== 'object' || asset === null || Array.isArray(asset)) {
    return false;
  }
  const record = asset as Record<string, unknown>;
  const id = record['id'];
  const category = record['category'];
  const ext = record['ext'];

  if (typeof id !== 'string') {
    return false;
  }
  if (!isAssetCategory(category)) {
    return false;
  }
  if (typeof ext !== 'string' || ext.length === 0) {
    return false;
  }
  return validateAssetId(id, category, []) === null;
}
