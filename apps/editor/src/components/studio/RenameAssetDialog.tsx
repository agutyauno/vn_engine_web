import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { AssetCategory, AssetRef, Project } from '@vn-engine/shared-types';
import {
  findShadowedSpriteIds,
  parseAssetId,
  validateAssetId,
  type AssetIdError,
  type AssetReference,
} from '@vn-engine/dsl-compiler';
import type { AssetUsageIndex } from '../../core/services/assetUsage';
import type { RenameAssetResult } from '../../core/stores/projectStore';
import { formatAssetIdError } from '../../core/utils/assetIdMessages';
import {
  formatTitleAssetRoles,
  getTitleAssetRoles,
  type TitleAssetRole,
} from '../../core/utils/titleSettings';
import { AlertCircleIcon, AlertTriangleIcon, CloseIcon, InfoIcon } from '../common/Icons';

export type RenameTarget =
  | { mode: 'asset'; id: string }
  | { mode: 'sprite'; sprite: string }
  | { mode: 'variant'; id: string };

export interface RenameAssetDialogProps {
  target: RenameTarget;
  project: Project;
  assetUsage: AssetUsageIndex | null;
  assetUsageStale: boolean;
  onRenameAsset: (oldId: string, newId: string) => Promise<RenameAssetResult>;
  onRenameSprite: (oldName: string, newName: string) => Promise<RenameAssetResult>;
  onClose: () => void;
}

function getDialogTitle(target: RenameTarget): string {
  if (target.mode === 'asset') return 'Rename asset';
  if (target.mode === 'sprite') return 'Rename sprite';
  return 'Rename variant';
}

function getInputLabel(target: RenameTarget): string {
  if (target.mode === 'asset') return 'New ID';
  if (target.mode === 'sprite') return 'New sprite name';
  return 'New variant name';
}

function formatRenameIdError(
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

function formatRenameResultError(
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

function formatRefLine(project: Project, ref: AssetReference): string {
  const fileId = ref.loc?.fileId ?? '';
  const fileName = project.files.find(f => f.id === fileId)?.name ?? (fileId || 'unknown');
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
 * Dialog đổi tên asset, sprite hoặc variant có kiểm tra hợp lệ và xem trước tham chiếu (AC-14, AC-15, AC-16, AC-24, AC-33).
 */
export const RenameAssetDialog: React.FC<RenameAssetDialogProps> = ({
  target,
  project,
  assetUsage,
  assetUsageStale,
  onRenameAsset,
  onRenameSprite,
  onClose,
}) => {
  const targetMode = target.mode;
  const targetValue = target.mode === 'sprite' ? target.sprite : target.id;
  const initialValue = useMemo(() => {
    if (targetMode === 'asset' || targetMode === 'sprite') return targetValue;
    return parseAssetId(targetValue).variant ?? '';
  }, [targetMode, targetValue]);

  const [value, setValue] = useState<string>(initialValue);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const cancelButtonRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    setValue(initialValue);
    setIsSubmitting(false);
    setSubmitError(null);
    cancelButtonRef.current?.focus();
  }, [initialValue, targetMode, targetValue]);

  useEffect(() => {
    const handleDocKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        e.preventDefault();
        onCloseRef.current();
      }
    };
    document.addEventListener('keydown', handleDocKeyDown);
    return () => {
      document.removeEventListener('keydown', handleDocKeyDown);
    };
  }, []);

  const trimmedValue = value.trim();
  const isUnchanged = trimmedValue === initialValue;
  const isIndexStale = assetUsage === null || assetUsageStale;

  const targetAsset = useMemo(() => {
    if (target.mode === 'sprite') return undefined;
    return project.assets.find(a => a.id === target.id);
  }, [project.assets, target]);

  const spriteAssets = useMemo(() => {
    if (target.mode !== 'sprite') return [];
    return project.assets.filter(
      a => a.category === 'sprite' && parseAssetId(a.id).sprite === target.sprite,
    );
  }, [project.assets, target]);

  const remainingAssetsForSprite = useMemo(() => {
    if (target.mode !== 'sprite') return project.assets;
    return project.assets.filter(
      a => !(a.category === 'sprite' && parseAssetId(a.id).sprite === target.sprite),
    );
  }, [project.assets, target]);

  const targetCategory: AssetCategory =
    target.mode === 'asset' ? (targetAsset?.category ?? 'background') : 'sprite';

  const newId = useMemo(() => {
    if (target.mode === 'asset') return trimmedValue;
    if (target.mode === 'sprite') return trimmedValue;
    const { sprite } = parseAssetId(target.id);
    return trimmedValue ? `${sprite}.${trimmedValue}` : '';
  }, [target, trimmedValue]);

  const validationError = useMemo<string | null>(() => {
    if (isUnchanged) return null;

    if (trimmedValue.length === 0) {
      return 'ID is required.';
    }

    if (target.mode === 'sprite') {
      const nameError = validateAssetId(trimmedValue, 'background', []);
      if (nameError !== null) {
        return formatRenameIdError(
          nameError,
          trimmedValue,
          'sprite',
          remainingAssetsForSprite,
          true,
        );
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

    const err = validateAssetId(newId, targetCategory, project.assets, target.id);
    if (err === null) return null;

    const pool = project.assets.filter(a => a.id !== target.id);
    return formatRenameIdError(err, newId, targetCategory, pool, false);
  }, [
    isUnchanged,
    trimmedValue,
    target,
    newId,
    targetCategory,
    project.assets,
    remainingAssetsForSprite,
    spriteAssets,
  ]);

  const ac33Warnings = useMemo(() => {
    if (isUnchanged || validationError !== null || trimmedValue.length === 0) {
      return [];
    }

    const shadowedBefore = new Set(findShadowedSpriteIds(project.assets));
    const afterAssets =
      target.mode === 'sprite'
        ? project.assets.map(a => {
            if (a.category !== 'sprite') return a;
            const { sprite, variant } = parseAssetId(a.id);
            if (sprite !== target.sprite) return a;
            return {
              ...a,
              id: variant !== undefined ? `${trimmedValue}.${variant}` : trimmedValue,
            };
          })
        : project.assets.map(a => (a.id === target.id ? { ...a, id: newId } : a));

    const shadowedAfter = findShadowedSpriteIds(afterAssets);
    return shadowedAfter
      .filter(s => !shadowedBefore.has(s))
      .map(s => `${s} will not be used because ${s}.default takes priority`);
  }, [isUnchanged, validationError, trimmedValue, project.assets, target, newId]);

  const exactRefs = useMemo<AssetReference[]>(() => {
    if (!assetUsage) return [];
    if (target.mode === 'sprite') {
      return assetUsage.bySprite.get(target.sprite) ?? [];
    }
    return assetUsage.exactById.get(target.id) ?? [];
  }, [assetUsage, target]);

  const differentlyResolvedRefs = useMemo<AssetReference[]>(() => {
    if (!assetUsage || target.mode === 'sprite') return [];
    const resolved = assetUsage.resolvedById.get(target.id) ?? [];
    const exactSet = new Set(exactRefs);
    return resolved.filter(r => !exactSet.has(r) && r.assetId !== target.id);
  }, [assetUsage, target, exactRefs]);

  const titleRoles = useMemo<TitleAssetRole[]>(() => {
    if (target.mode === 'sprite') {
      return getSpriteTitleRoles(project, target.sprite);
    }
    return getTitleAssetRoles(project, target.id);
  }, [project, target]);

  const uniqueFileCount = useMemo(() => countUniqueFiles(exactRefs), [exactRefs]);

  const canApply = !isUnchanged && validationError === null && !isIndexStale && !isSubmitting;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canApply) return;

    setIsSubmitting(true);
    setSubmitError(null);
    try {
      const result =
        target.mode === 'sprite'
          ? await onRenameSprite(target.sprite, trimmedValue)
          : await onRenameAsset(target.id, newId);

      if (result.ok) {
        onCloseRef.current();
        return;
      }

      const pool =
        target.mode === 'sprite'
          ? remainingAssetsForSprite
          : project.assets.filter(a => a.id !== target.id);
      setSubmitError(
        formatRenameResultError(
          result.reason,
          target.mode === 'sprite' ? trimmedValue : newId,
          targetCategory,
          pool,
          target.mode === 'sprite',
        ),
      );
      setIsSubmitting(false);
    } catch {
      setSubmitError('Could not save the rename. Try again.');
      setIsSubmitting(false);
    }
  };

  const title = getDialogTitle(target);
  const inputLabel = getInputLabel(target);
  const inputId = 'rename-asset-input';

  return (
    <div
      data-testid="modal-asset-rename"
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-asset-rename-title"
      onKeyDown={e => {
        if (e.key === 'Escape' && !e.defaultPrevented) {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }
      }}
      className="fixed inset-0 z-[60] flex items-center justify-center bg-tf-backdrop backdrop-blur-[3px] p-4 select-none"
    >
      <div
        onClick={e => e.stopPropagation()}
        className="flex w-full max-w-md max-h-[90vh] flex-col rounded-[14px] border border-tf-border-strong bg-tf-canvas text-tf-ink shadow-tf-float overflow-hidden font-sans"
      >
        {/* Header */}
        <div
          data-tf-surface="header"
          className="flex items-center justify-between border-b border-tf-header-border bg-tf-header px-[18px] py-[13px] text-tf-header-ink shrink-0"
        >
          <h2
            id="modal-asset-rename-title"
            className="text-tf-lg font-bold leading-snug text-tf-header-ink"
          >
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close rename dialog"
            title="Close"
            className="rounded-[7px] p-1 text-tf-header-muted hover:bg-tf-header-hover hover:text-tf-header-ink transition cursor-pointer"
          >
            <CloseIcon size={16} aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-1 flex-col min-h-0 overflow-hidden">
          <div className="flex-1 overflow-y-auto bg-tf-canvas p-5 space-y-3.5">
            {isIndexStale && (
              <div
                role="alert"
                className="flex items-center gap-2 rounded-[8px] border border-tf-warning-bd bg-tf-warning-bg px-3 py-2 text-xs text-tf-warning-fg"
              >
                <AlertTriangleIcon
                  size={14}
                  className="shrink-0 text-tf-warning-fg"
                  aria-hidden="true"
                />
                <span>Fix syntax errors before renaming.</span>
              </div>
            )}

            <div className="space-y-1.5">
              <label htmlFor={inputId} className="block text-xs font-semibold text-tf-ink-2">
                {inputLabel}
              </label>
              <input
                id={inputId}
                type="text"
                value={value}
                autoComplete="off"
                onChange={e => {
                  setValue(e.target.value);
                  if (submitError !== null) setSubmitError(null);
                }}
                className="w-full rounded-[7px] border border-tf-input-border bg-tf-canvas px-3 py-2 font-mono text-xs text-tf-ink placeholder-tf-muted focus:border-tf-focus-ring focus:outline-hidden"
              />
              {validationError && (
                <p
                  role="alert"
                  className="flex items-center gap-1.5 text-xs font-medium text-tf-danger-fg"
                >
                  <AlertCircleIcon size={12} className="shrink-0" aria-hidden="true" />
                  <span>{validationError}</span>
                </p>
              )}
              {submitError && (
                <p
                  role="alert"
                  className="flex items-center gap-1.5 text-xs font-medium text-tf-danger-fg"
                >
                  <AlertCircleIcon size={12} className="shrink-0" aria-hidden="true" />
                  <span>{submitError}</span>
                </p>
              )}
            </div>

            {ac33Warnings.map(msg => (
              <div
                key={msg}
                className="flex items-start gap-2 rounded-[8px] border border-tf-warning-bd bg-tf-warning-bg px-3 py-2 text-xs text-tf-warning-fg"
              >
                <AlertTriangleIcon
                  size={13}
                  className="mt-0.5 shrink-0 text-tf-warning-fg"
                  aria-hidden="true"
                />
                <span>{msg}</span>
              </div>
            ))}

            {titleRoles.length > 0 && (
              <div className="flex items-center gap-2 rounded-[8px] border border-tf-border bg-tf-sidetab px-3 py-2 text-xs text-tf-ink-2">
                <InfoIcon size={13} className="shrink-0 text-tf-muted" aria-hidden="true" />
                <span>{`Title screen: ${formatTitleAssetRoles(titleRoles)}`}</span>
              </div>
            )}

            <div className="space-y-1.5">
              {exactRefs.length > 0 ? (
                <>
                  <p className="text-xs font-medium text-tf-ink-2">
                    {`Will update ${exactRefs.length} ${exactRefs.length === 1 ? 'line' : 'lines'} in ${uniqueFileCount} ${uniqueFileCount === 1 ? 'file' : 'files'}`}
                  </p>
                  <div className="max-h-28 overflow-y-auto rounded-[8px] border border-tf-border bg-tf-sidetab p-1.5 space-y-1">
                    {exactRefs.map((ref, idx) => (
                      <div
                        key={`${ref.loc?.fileId ?? 'f'}-${ref.loc?.line ?? 0}-${ref.loc?.col ?? 0}-${idx}`}
                        className="rounded border border-tf-border bg-tf-canvas px-2 py-1 font-mono text-xs text-tf-ink-2"
                      >
                        {formatRefLine(project, ref)}
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <p className="text-xs text-tf-muted">No script lines reference this asset.</p>
              )}
            </div>

            {differentlyResolvedRefs.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-xs font-semibold text-tf-warning-fg">
                  {`Will resolve differently (${differentlyResolvedRefs.length})`}
                </p>
                <div className="max-h-24 overflow-y-auto rounded-[8px] border border-tf-border bg-tf-sidetab p-1.5 space-y-1">
                  {differentlyResolvedRefs.map((ref, idx) => (
                    <div
                      key={`${ref.loc?.fileId ?? 'f'}-${ref.loc?.line ?? 0}-${ref.loc?.col ?? 0}-${idx}`}
                      className="rounded border border-tf-border bg-tf-canvas px-2 py-1 font-mono text-xs text-tf-muted"
                    >
                      {formatRefLine(project, ref)}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Footer */}
          <div className="flex items-center justify-end gap-2 border-t border-tf-border-strong bg-tf-sidetab px-[18px] py-3 shrink-0">
            <button
              ref={cancelButtonRef}
              type="button"
              onClick={onClose}
              className="rounded-[7px] border border-tf-border-strong bg-tf-card px-3.5 py-1.5 text-xs font-semibold text-tf-ink-2 hover:bg-tf-hover hover:text-tf-ink transition cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!canApply}
              className="rounded-[7px] bg-tf-apricot px-4 py-1.5 text-xs font-semibold text-tf-apricot-on hover:bg-tf-apricot-hover disabled:opacity-50 disabled:cursor-not-allowed transition cursor-pointer"
            >
              Apply
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
