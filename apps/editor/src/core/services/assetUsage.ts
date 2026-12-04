import type { AssetCategory, AssetRef, ProjectTitleSettings } from '@vn-engine/shared-types';
import { parseAssetId, resolveDefaultSpriteId, type AssetReference } from '@vn-engine/dsl-compiler';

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

function appendRef(map: Map<string, AssetReference[]>, key: string, ref: AssetReference): void {
  const existing = map.get(key);
  if (existing) {
    existing.push(ref);
  } else {
    map.set(key, [ref]);
  }
}

/**
 * Xây dựng chỉ mục tham chiếu asset từ danh sách tham chiếu AST, danh sách asset hiện có và `titleSettings`.
 */
export function buildAssetUsageIndex(
  refs: readonly AssetReference[],
  assets: ReadonlyArray<Pick<AssetRef, 'id' | 'category'>>,
  titleSettings?: ProjectTitleSettings,
): AssetUsageIndex {
  const exactById = new Map<string, AssetReference[]>();
  const resolvedById = new Map<string, AssetReference[]>();
  const byCharacter = new Map<string, AssetReference[]>();

  const categoryById = new Map<string, AssetCategory>();
  for (const asset of assets) {
    categoryById.set(asset.id, asset.category);
  }

  const defaultSpriteCache = new Map<string, string | null>();
  const getDefaultSpriteId = (character: string): string | null => {
    const cached = defaultSpriteCache.get(character);
    if (cached !== undefined) {
      return cached;
    }
    const resolved = resolveDefaultSpriteId(character, assets);
    defaultSpriteCache.set(character, resolved);
    return resolved;
  };

  for (const ref of refs) {
    if (ref.kind !== 'sprite-character') {
      appendRef(exactById, ref.assetId, ref);
    }

    if (ref.kind === 'sprite') {
      const { character, expression } = parseAssetId(ref.assetId);
      appendRef(byCharacter, character, ref);

      if (expression === undefined || expression === 'default') {
        const resolvedId = getDefaultSpriteId(character);
        if (resolvedId !== null) {
          appendRef(resolvedById, resolvedId, ref);
        }
      } else if (categoryById.has(ref.assetId)) {
        appendRef(resolvedById, ref.assetId, ref);
      }
      continue;
    }

    if (ref.kind === 'sprite-character') {
      const { character } = parseAssetId(ref.assetId);
      appendRef(byCharacter, character, ref);
      continue;
    }

    const assetCategory = categoryById.get(ref.assetId);
    if (ref.kind === 'inspect' && assetCategory === 'sprite') {
      const { character } = parseAssetId(ref.assetId);
      appendRef(byCharacter, character, ref);
    }

    if (assetCategory !== undefined) {
      appendRef(resolvedById, ref.assetId, ref);
    }
  }

  const titleUsedIds = new Set<string>();
  if (titleSettings) {
    if (titleSettings.backgroundAssetId) {
      titleUsedIds.add(titleSettings.backgroundAssetId);
    }
    if (titleSettings.logoAssetId) {
      titleUsedIds.add(titleSettings.logoAssetId);
    }
    if (titleSettings.bgmAssetId) {
      titleUsedIds.add(titleSettings.bgmAssetId);
    }
  }

  const unused = new Set<string>();
  for (const asset of assets) {
    if (!resolvedById.has(asset.id) && !titleUsedIds.has(asset.id)) {
      unused.add(asset.id);
    }
  }

  return {
    exactById,
    resolvedById,
    byCharacter,
    unused,
  };
}
