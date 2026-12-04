// ============================================================================
// ASSET RESOLVER ADAPTER (ADR-020, ADR-025, ADR-028)
// Phân giải tài nguyên đồ họa (Graphic) & âm thanh (Audio) từ Project Data
// Tích hợp cảnh báo lỗi tài nguyên qua DiagnosticBus
// ============================================================================

import type { AssetCategory, AssetRef } from '@vn-engine/shared-types';
import { resolveDefaultSpriteId } from '@vn-engine/dsl-compiler';
import type { DiagnosticBus } from '../services/diagnosticBus';

export type ProjectDataAsset = AssetRef;

export interface ProjectData {
  id?: string;
  assets?: ProjectDataAsset[];
}

const IMAGE_CATEGORIES: ReadonlySet<AssetCategory> = new Set(['background', 'sprite', 'ui']);
const AUDIO_CATEGORIES: ReadonlySet<AssetCategory> = new Set(['bgm', 'sfx', 'voice']);
const EMPTY_ASSETS: readonly ProjectDataAsset[] = [];

interface AssetLookupTables {
  assets: readonly ProjectDataAsset[];
  imageUrls: Map<string, string>;
  audioUrls: Map<string, string>;
  audioExts: Map<string, string>;
}

export class AssetResolverAdapter {
  private getProjectData: () => ProjectData;
  private diagnosticBus?: DiagnosticBus;
  private warnedAssets = new Set<string>();
  private cachedTables: AssetLookupTables | null = null;

  constructor(getProjectData: () => ProjectData, diagnosticBus?: DiagnosticBus) {
    this.getProjectData = getProjectData;
    this.diagnosticBus = diagnosticBus;
  }

  public resetWarnedAssets(): void {
    this.warnedAssets.clear();
  }

  private getLookupTables(): AssetLookupTables {
    const assets = this.getProjectData().assets ?? EMPTY_ASSETS;
    if (this.cachedTables && this.cachedTables.assets === assets) {
      return this.cachedTables;
    }

    const imageUrls = new Map<string, string>();
    const audioUrls = new Map<string, string>();
    const audioExts = new Map<string, string>();

    for (const asset of assets) {
      if (IMAGE_CATEGORIES.has(asset.category)) {
        if (asset.storageUrl.trim().length > 0) {
          imageUrls.set(asset.id, asset.storageUrl);
        }
      } else if (AUDIO_CATEGORIES.has(asset.category)) {
        if (asset.storageUrl.trim().length > 0) {
          audioUrls.set(asset.id, asset.storageUrl);
        }
        if (asset.ext.length > 0) {
          audioExts.set(asset.id, asset.ext);
        }
      }
    }

    this.cachedTables = { assets, imageUrls, audioUrls, audioExts };
    return this.cachedTables;
  }

  private reportMissing(
    code: 'ERR_MISSING_GRAPHIC' | 'ERR_MISSING_AUDIO',
    assetKey: string,
    label: string,
  ): void {
    const warnedKey = `${code}:${assetKey}`;
    if (!this.warnedAssets.has(warnedKey)) {
      this.warnedAssets.add(warnedKey);
      this.diagnosticBus?.report({
        category: 'asset',
        severity: 'warning',
        code,
        assetKey,
        message: `${label} asset not found: "${assetKey}"`,
      });
    }
  }

  /**
   * Trả về resolver đồ họa phân giải asset id thành URL hình ảnh.
   */
  public getAssetGraphicResolver(): (targetId: string, variant?: string) => string | undefined {
    return (targetId: string, variant?: string): string | undefined => {
      if (!targetId || !targetId.trim()) {
        return undefined;
      }

      const { assets, imageUrls } = this.getLookupTables();
      let lookupId: string | null;
      let warningKey: string;

      if (variant === undefined) {
        lookupId = targetId;
        warningKey = targetId;
      } else if (variant === '' || variant === 'default') {
        lookupId = resolveDefaultSpriteId(targetId, assets);
        warningKey = targetId;
      } else {
        lookupId = `${targetId}.${variant}`;
        warningKey = lookupId;
      }

      if (lookupId !== null) {
        const url = imageUrls.get(lookupId);
        if (url !== undefined) {
          return url;
        }
      }

      this.reportMissing('ERR_MISSING_GRAPHIC', warningKey, 'Graphic');
      return undefined;
    };
  }

  /**
   * Trả về resolver âm thanh phân giải asset id thành URL âm thanh.
   */
  public getAssetAudioResolver(): (assetKey: string) => string | undefined {
    return (assetKey: string): string | undefined => {
      if (!assetKey || !assetKey.trim()) {
        return undefined;
      }

      const { audioUrls } = this.getLookupTables();
      const url = audioUrls.get(assetKey);
      if (url !== undefined) {
        return url;
      }

      this.reportMissing('ERR_MISSING_AUDIO', assetKey, 'Audio');
      return undefined;
    };
  }

  /**
   * Trả về resolver phân giải asset id thành định dạng âm thanh (ext của asset).
   */
  public getAssetAudioFormatResolver(): (assetKey: string) => string | undefined {
    return (assetKey: string): string | undefined => {
      if (!assetKey || !assetKey.trim()) {
        return undefined;
      }

      const { audioExts } = this.getLookupTables();
      return audioExts.get(assetKey);
    };
  }
}
