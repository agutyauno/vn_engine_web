import type { AssetCategory, AssetRef } from '@vn-engine/shared-types';

export type AssetIdError =
  | 'empty'
  | 'invalid_segment'
  | 'too_many_segments'
  | 'default_expression'
  | 'non_sprite_has_expression'
  | 'reserved_word'
  | 'duplicate'
  | 'character_conflict';

/** Từ khoá DSL không dùng được làm id (lấy từ lexer). */
export const RESERVED_ASSET_WORDS: readonly string[] = [];

/**
 * Tách id asset thành tên nhân vật và biểu cảm (nếu có).
 * @param id Khoá định danh asset.
 */
export function parseAssetId(id: string): { character: string; expression?: string } {
  void id;
  throw new Error('not implemented');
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
  void id;
  void category;
  void existing;
  void ignoreId;
  throw new Error('not implemented');
}
