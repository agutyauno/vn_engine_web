import type { AssetRef, ProjectTitleSettings } from '@vn-engine/shared-types';
import type { AssetReference } from '@vn-engine/dsl-compiler';

/**
 * Chỉ mục tham chiếu asset tính từ kết quả compile gần nhất.
 */
export interface AssetUsageIndex {
  /** Khoá theo id như viết trong script, mọi `kind` trừ `sprite-character` (dùng cho Rename). */
  exactById: Map<string, AssetReference[]>;
  /**
   * Khoá theo id asset thực sự được dùng: sprite không có biểu cảm hoặc `.default`
   * đi qua `resolveDefaultSpriteId`, còn lại là id như viết nếu asset tồn tại
   * (dùng cho Unused, Delete và xem trước của Rename).
   */
  resolvedById: Map<string, AssetReference[]>;
  /** Khoá theo tên nhân vật, gồm `sprite`, `sprite-character`, và `inspect` khi id là asset sprite (dùng cho Rename nhân vật). */
  byCharacter: Map<string, AssetReference[]>;
  /** Tập các id asset không có trong `resolvedById` và không được `titleSettings` trỏ tới. */
  unused: Set<string>;
}

/**
 * Xây dựng chỉ mục tham chiếu asset từ danh sách tham chiếu AST, danh sách asset hiện có và `titleSettings`.
 */
export function buildAssetUsageIndex(
  _refs: readonly AssetReference[],
  _assets: ReadonlyArray<Pick<AssetRef, 'id' | 'category'>>,
  _titleSettings?: ProjectTitleSettings,
): AssetUsageIndex {
  throw new Error('not implemented');
}
