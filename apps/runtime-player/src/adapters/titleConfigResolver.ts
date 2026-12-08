import type { AssetCategory, AssetRef, ProjectTitleSettings } from '@vn-engine/shared-types';
import type { TitleScreenConfig } from '../core/contracts';

const IMAGE_CATEGORIES: ReadonlySet<AssetCategory> = new Set(['background', 'sprite', 'ui']);
const AUDIO_CATEGORIES: ReadonlySet<AssetCategory> = new Set(['bgm', 'sfx', 'voice']);

export interface TitleMetadataInput {
  author?: unknown;
  gameVersion?: unknown;
}

function readTrimmedNonEmptyString(val: unknown): string | undefined {
  if (typeof val !== 'string') {
    return undefined;
  }
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * Phân giải cấu hình Title Screen từ project title, titleSettings, danh sách asset đã hydrate và metadata.
 * Trả về Partial<TitleScreenConfig> chứa các trường hợp lệ.
 */
export function resolveTitleConfig(
  title?: string,
  titleSettings?: ProjectTitleSettings,
  assets: AssetRef[] = [],
  metadata?: TitleMetadataInput,
): Partial<TitleScreenConfig> {
  const result: Partial<TitleScreenConfig> = {};

  const trimmedTitle = readTrimmedNonEmptyString(title);
  if (trimmedTitle !== undefined) {
    result.title = trimmedTitle;
  }

  // Credits không phụ thuộc danh sách asset; giữ nguyên văn khi có ký tự khác khoảng trắng.
  if (
    titleSettings &&
    typeof titleSettings.credits === 'string' &&
    titleSettings.credits.trim().length > 0
  ) {
    result.credits = titleSettings.credits;
  }

  if (metadata) {
    const trimmedAuthor = readTrimmedNonEmptyString(metadata.author);
    if (trimmedAuthor !== undefined) {
      result.author = trimmedAuthor;
    }

    const trimmedVersion = readTrimmedNonEmptyString(metadata.gameVersion);
    if (trimmedVersion !== undefined) {
      result.version = trimmedVersion;
    }
  }

  if (titleSettings && assets && assets.length > 0) {
    const assetMap = new Map<string, AssetRef>();
    for (const asset of assets) {
      assetMap.set(asset.id, asset);
    }

    if (titleSettings.logoAssetId) {
      const asset = assetMap.get(titleSettings.logoAssetId);
      if (asset && IMAGE_CATEGORIES.has(asset.category) && asset.storageUrl.trim().length > 0) {
        result.logoUrl = asset.storageUrl;
      }
    }

    if (titleSettings.backgroundAssetId) {
      const asset = assetMap.get(titleSettings.backgroundAssetId);
      if (asset && IMAGE_CATEGORIES.has(asset.category) && asset.storageUrl.trim().length > 0) {
        result.backgroundUrl = asset.storageUrl;
      }
    }

    if (titleSettings.bgmAssetId) {
      const asset = assetMap.get(titleSettings.bgmAssetId);
      if (asset && AUDIO_CATEGORIES.has(asset.category) && asset.storageUrl.trim().length > 0) {
        result.bgmTrack = asset.id;
      }
    }
  }

  return result;
}
