import type { AssetCategory, AssetRef, Project } from '@vn-engine/shared-types';
import {
  findShadowedSpriteIds,
  parseAssetId,
  validateAssetId,
  type AssetIdError,
  type AssetReference,
} from '@vn-engine/dsl-compiler';
import type { AssetUsageIndex } from '../services/assetUsage';
import type { RenameAssetResult } from '../stores/projectStore';
import { formatAssetIdError } from './assetIdMessages';
import { getTitleAssetRoles, type TitleAssetRole } from './titleSettings';

export type RenameMode = 'asset' | 'sprite' | 'variant';

export interface ValidateRenameInputParams {
  mode: RenameMode;
  oldId: string;
  trimmedValue: string;
  targetCategory: AssetCategory;
  assets: ReadonlyArray<Pick<AssetRef, 'id' | 'category'>>;
}

export interface ComputeShadowedWarningsParams {
  mode: RenameMode;
  oldId: string;
  newId: string;
  trimmedValue: string;
  assets: ReadonlyArray<Pick<AssetRef, 'id' | 'category'>>;
}

export interface GetRenameImpactSummaryParams {
  mode: RenameMode;
  targetId?: string;
  spriteName?: string;
  project?: Project;
  assetUsage: AssetUsageIndex | null | undefined;
}

export interface RenameImpactSummary {
  exactRefs: AssetReference[];
  differentlyResolvedRefs: AssetReference[];
  titleRoles: TitleAssetRole[];
  uniqueFileCount: number;
}

/**
 * Returns the initial input text for the given rename mode and target ID/sprite name.
 */
export function getInitialRenameValue(mode: RenameMode, oldId: string): string {
  if (mode === 'variant') {
    return parseAssetId(oldId).variant ?? '';
  }
  return oldId;
}

/**
 * Returns the input field label for the given rename mode.
 */
export function getRenameInputLabel(mode: RenameMode): string {
  if (mode === 'asset') return 'New ID';
  if (mode === 'sprite') return 'New sprite name';
  return 'New variant name';
}

/**
 * Resolves the full target asset ID (or sprite name in sprite mode) from the trimmed input.
 */
export function resolveRenameNewId(mode: RenameMode, oldId: string, trimmedValue: string): string {
  if (mode === 'asset' || mode === 'sprite') {
    return trimmedValue;
  }
  const { sprite } = parseAssetId(oldId);
  return trimmedValue ? `${sprite}.${trimmedValue}` : '';
}

/**
 * Returns the asset pool excluding the asset(s) currently being renamed.
 */
export function getRenamePool(
  mode: RenameMode,
  oldId: string,
  assets: ReadonlyArray<Pick<AssetRef, 'id' | 'category'>>,
): ReadonlyArray<Pick<AssetRef, 'id' | 'category'>> {
  if (mode === 'sprite') {
    return assets.filter(a => !(a.category === 'sprite' && parseAssetId(a.id).sprite === oldId));
  }
  return assets.filter(a => a.id !== oldId);
}

/**
 * Formats an `AssetIdError` into a rename-specific error message.
 */
export function formatRenameIdError(
  error: AssetIdError,
  id: string,
  category: AssetCategory,
  pool: ReadonlyArray<Pick<AssetRef, 'id' | 'category'>>,
  isSpriteMode: boolean,
): string {
  if (error === 'duplicate') {
    return `'${id}' already exists.`;
  }
  if (error === 'non_sprite_has_variant' && isSpriteMode) {
    return 'Sprite names cannot contain a dot.';
  }
  return formatAssetIdError(error, id, category, pool);
}

/**
 * Formats a failed `RenameAssetResult` reason into a user-facing error message.
 */
export function formatRenameResultError(
  reason: Exclude<RenameAssetResult, { ok: true }>['reason'],
  newId: string,
  category: AssetCategory,
  pool: ReadonlyArray<Pick<AssetRef, 'id' | 'category'>>,
  isSpriteMode: boolean,
): string {
  if (reason === 'stale_index') {
    return 'Fix syntax errors before renaming.';
  }
  if (reason === 'not_found') {
    return 'Asset not found.';
  }
  if (reason === 'storage_error') {
    return 'Could not save the rename. Try again.';
  }
  return formatRenameIdError(reason, newId, category, pool, isSpriteMode);
}

/**
 * Validates the trimmed rename input for `asset`, `sprite`, or `variant` mode.
 */
export function validateRenameInput({
  mode,
  oldId,
  trimmedValue,
  targetCategory,
  assets,
}: ValidateRenameInputParams): string | null {
  const initialValue = getInitialRenameValue(mode, oldId);
  if (trimmedValue === initialValue) {
    return null;
  }

  if (trimmedValue.length === 0) {
    return 'ID is required.';
  }

  if (mode === 'sprite') {
    const spriteAssets = assets.filter(
      a => a.category === 'sprite' && parseAssetId(a.id).sprite === oldId,
    );
    const remainingAssetsForSprite = getRenamePool('sprite', oldId, assets);

    const nameError = validateAssetId(trimmedValue, 'background', []);
    if (nameError !== null) {
      return formatRenameIdError(nameError, trimmedValue, 'sprite', remainingAssetsForSprite, true);
    }

    const hasNonSpriteConflict = remainingAssetsForSprite.some(
      a => a.category !== 'sprite' && a.id === trimmedValue,
    );
    if (hasNonSpriteConflict) {
      return formatRenameIdError(
        'sprite_conflict',
        trimmedValue,
        'sprite',
        remainingAssetsForSprite,
        true,
      );
    }

    if (spriteAssets.length === 0) {
      const err = validateAssetId(trimmedValue, 'sprite', remainingAssetsForSprite);
      return err !== null
        ? formatRenameIdError(err, trimmedValue, 'sprite', remainingAssetsForSprite, true)
        : null;
    }

    for (const spriteAsset of spriteAssets) {
      const { variant } = parseAssetId(spriteAsset.id);
      const mappedId = variant !== undefined ? `${trimmedValue}.${variant}` : trimmedValue;
      const err = validateAssetId(mappedId, 'sprite', remainingAssetsForSprite);
      if (err !== null) {
        return formatRenameIdError(err, mappedId, 'sprite', remainingAssetsForSprite, true);
      }
    }

    return null;
  }

  const newId = resolveRenameNewId(mode, oldId, trimmedValue);
  const err = validateAssetId(newId, targetCategory, assets, oldId);
  if (err === null) {
    return null;
  }

  const pool = getRenamePool(mode, oldId, assets);
  return formatRenameIdError(err, newId, targetCategory, pool, false);
}

/**
 * Computes newly introduced AC-33 shadowed-sprite warnings after applying a valid rename.
 */
export function computeShadowedWarnings({
  mode,
  oldId,
  newId,
  trimmedValue,
  assets,
}: ComputeShadowedWarningsParams): string[] {
  const initialValue = getInitialRenameValue(mode, oldId);
  if (trimmedValue === initialValue || trimmedValue.length === 0) {
    return [];
  }

  const shadowedBefore = new Set(findShadowedSpriteIds(assets));
  const afterAssets =
    mode === 'sprite'
      ? assets.map(a => {
          if (a.category !== 'sprite') return a;
          const { sprite, variant } = parseAssetId(a.id);
          if (sprite !== oldId) return a;
          return {
            ...a,
            id: variant !== undefined ? `${trimmedValue}.${variant}` : trimmedValue,
          };
        })
      : assets.map(a => (a.id === oldId ? { ...a, id: newId } : a));

  const shadowedAfter = findShadowedSpriteIds(afterAssets);
  return shadowedAfter
    .filter(s => !shadowedBefore.has(s))
    .map(s => `${s} will not be used because ${s}.default takes priority`);
}

function getSpriteTitleRoles(project: Project, spriteName: string): TitleAssetRole[] {
  const titleSettings = project.titleSettings;
  if (!titleSettings) return [];

  const spriteAssetIds = new Set(
    project.assets
      .filter(a => a.category === 'sprite' && parseAssetId(a.id).sprite === spriteName)
      .map(a => a.id),
  );

  const roles: TitleAssetRole[] = [];
  if (titleSettings.logoAssetId && spriteAssetIds.has(titleSettings.logoAssetId)) {
    roles.push('logo');
  }
  if (titleSettings.backgroundAssetId && spriteAssetIds.has(titleSettings.backgroundAssetId)) {
    roles.push('background');
  }
  if (titleSettings.bgmAssetId && spriteAssetIds.has(titleSettings.bgmAssetId)) {
    roles.push('bgm');
  }
  return roles;
}

/**
 * Formats a script asset reference location as `<fileName> · L<line>`.
 */
export function formatRefLine(project: Project | undefined, ref: AssetReference): string {
  const fileId = ref.loc?.fileId ?? '';
  const fileName = project?.files.find(f => f.id === fileId)?.name ?? (fileId || 'unknown');
  const line = ref.loc?.line ?? 1;
  return `${fileName} · L${line}`;
}

function countUniqueFiles(refs: ReadonlyArray<AssetReference>): number {
  const fileIds = new Set<string>();
  for (const ref of refs) {
    if (ref.loc?.fileId) {
      fileIds.add(ref.loc.fileId);
    }
  }
  return fileIds.size;
}

/**
 * Computes script reference and title-screen impact summary for a rename target.
 */
export function getRenameImpactSummary({
  mode,
  targetId = '',
  spriteName = '',
  project,
  assetUsage,
}: GetRenameImpactSummaryParams): RenameImpactSummary {
  const exactRefs: AssetReference[] = !assetUsage
    ? []
    : mode === 'sprite'
      ? (assetUsage.bySprite.get(spriteName) ?? [])
      : (assetUsage.exactById.get(targetId) ?? []);

  let differentlyResolvedRefs: AssetReference[] = [];
  if (assetUsage && mode !== 'sprite') {
    const resolved = assetUsage.resolvedById.get(targetId) ?? [];
    const exactSet = new Set(exactRefs);
    differentlyResolvedRefs = resolved.filter(r => !exactSet.has(r) && r.assetId !== targetId);
  }

  const titleRoles: TitleAssetRole[] = !project
    ? []
    : mode === 'sprite'
      ? getSpriteTitleRoles(project, spriteName)
      : getTitleAssetRoles(project, targetId);

  return {
    exactRefs,
    differentlyResolvedRefs,
    titleRoles,
    uniqueFileCount: countUniqueFiles(exactRefs),
  };
}

/**
 * Formats the exact reference summary line shown in rename preview UIs.
 */
export function formatExactRefsSummary(exactCount: number, uniqueFileCount: number): string {
  if (exactCount <= 0) {
    return 'No script lines reference this asset.';
  }
  return `Will update ${exactCount} ${exactCount === 1 ? 'line' : 'lines'} in ${uniqueFileCount} ${uniqueFileCount === 1 ? 'file' : 'files'}`;
}
