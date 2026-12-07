import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { AssetCategory, AssetRef, Project } from '@vn-engine/shared-types';
import { validateAssetId } from '@vn-engine/dsl-compiler';
import type { AssetUsageIndex } from '../../core/services/assetUsage';
import { getCategoryOptionsForGroup, getMediaGroup } from '../../core/utils/assetEditHelpers';
import { formatAssetIdError } from '../../core/utils/assetIdMessages';
import { formatTitleAssetRoles, getTitleAssetRoles } from '../../core/utils/titleSettings';
import { AlertCircleIcon, AlertTriangleIcon, CloseIcon, TrashIcon } from '../common/Icons';

export interface AssetBulkActionBarProps {
  selectedAssets: ReadonlyArray<AssetRef>;
  onRequestDelete: () => void;
  onRequestChangeCategory: () => void;
  onDone: () => void;
}

/**
 * Thanh thao tác hàng loạt ở cuối sidetab và Gallery khi đang ở chế độ chọn nhiều (AC-30).
 */
export const AssetBulkActionBar: React.FC<AssetBulkActionBarProps> = ({
  selectedAssets,
  onRequestDelete,
  onRequestChangeCategory,
  onDone,
}) => {
  const count = selectedAssets.length;
  const hasImage = selectedAssets.some(a => getMediaGroup(a.category) === 'image');
  const hasAudio = selectedAssets.some(a => getMediaGroup(a.category) === 'audio');
  const isMixedGroup = hasImage && hasAudio;

  return (
    <div
      data-testid="asset-bulk-bar"
      className="flex flex-wrap items-center justify-between gap-2 border-t border-neutral-800 bg-neutral-950/95 px-3 py-2 text-xs shrink-0"
    >
      <span className="font-medium text-neutral-200 tabular-nums">{`${count} selected`}</span>
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          data-testid="btn-bulk-delete"
          disabled={count === 0}
          onClick={onRequestDelete}
          className="rounded border border-red-800/70 bg-red-950/50 px-2.5 py-1 text-[11px] font-medium text-red-200 hover:bg-red-900/60 hover:text-white disabled:opacity-40 disabled:cursor-not-allowed transition"
        >
          Delete selected
        </button>
        <button
          type="button"
          data-testid="btn-bulk-category"
          disabled={count === 0 || isMixedGroup}
          title={isMixedGroup ? 'Selected assets mix images and audio' : undefined}
          onClick={onRequestChangeCategory}
          className="rounded border border-neutral-700 bg-neutral-800 px-2.5 py-1 text-[11px] font-medium text-neutral-200 hover:bg-neutral-700 hover:text-white disabled:opacity-40 disabled:cursor-not-allowed transition"
        >
          Change category
        </button>
        <button
          type="button"
          data-testid="btn-bulk-done"
          onClick={onDone}
          className="rounded bg-neutral-100 px-2.5 py-1 text-[11px] font-semibold text-neutral-950 hover:bg-neutral-200 transition"
        >
          Done
        </button>
      </div>
    </div>
  );
};

export interface BulkDeleteDialogProps {
  isOpen: boolean;
  assets: ReadonlyArray<AssetRef>;
  project: Project;
  assetUsage: AssetUsageIndex | null;
  onConfirm: () => void;
  onClose: () => void;
}

interface BulkInUseItem {
  id: string;
  summary: string;
}

/**
 * Dialog xác nhận xoá nhiều asset, liệt kê các asset đang được dùng trong script hoặc màn tiêu đề (AC-30).
 */
export const BulkDeleteDialog: React.FC<BulkDeleteDialogProps> = ({
  isOpen,
  assets,
  project,
  assetUsage,
  onConfirm,
  onClose,
}) => {
  const cancelButtonRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen) return;
    cancelButtonRef.current?.focus();
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;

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
  }, [isOpen]);

  const inUseItems = useMemo<BulkInUseItem[]>(() => {
    if (assetUsage === null) return [];
    const items: BulkInUseItem[] = [];
    for (const asset of assets) {
      const refCount = assetUsage.resolvedById.get(asset.id)?.length ?? 0;
      const titleRoles = getTitleAssetRoles(project, asset.id);
      if (refCount === 0 && titleRoles.length === 0) continue;

      const parts: string[] = [];
      if (refCount > 0) {
        parts.push(refCount === 1 ? '1 reference' : `${refCount} references`);
      }
      if (titleRoles.length > 0) {
        parts.push(`Title screen: ${formatTitleAssetRoles(titleRoles)}`);
      }
      items.push({ id: asset.id, summary: parts.join(' · ') });
    }
    return items;
  }, [assetUsage, assets, project]);

  if (!isOpen) return null;

  const count = assets.length;
  const titleText = count === 1 ? 'Delete 1 asset' : `Delete ${count} assets`;
  const hasInUseWarning = assetUsage === null || inUseItems.length > 0;

  return (
    <div
      data-testid="bulk-delete-dialog"
      role="dialog"
      aria-modal="true"
      aria-labelledby="bulk-delete-dialog-title"
      onKeyDown={e => {
        if (e.key === 'Escape' && !e.defaultPrevented) {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }
      }}
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/75 backdrop-blur-xs p-4 select-none"
    >
      <div
        onClick={e => e.stopPropagation()}
        className="flex w-full max-w-md flex-col rounded-lg border border-neutral-800 bg-neutral-900 shadow-2xl overflow-hidden font-sans"
      >
        <div className="flex items-center justify-between border-b border-neutral-800 bg-neutral-950 px-5 py-3.5">
          <div className="flex items-center gap-2 min-w-0">
            {hasInUseWarning ? (
              <AlertTriangleIcon size={16} className="shrink-0 text-amber-400" aria-hidden="true" />
            ) : (
              <TrashIcon size={16} className="shrink-0 text-red-400" aria-hidden="true" />
            )}
            <h2
              id="bulk-delete-dialog-title"
              className="truncate text-sm font-semibold text-neutral-100"
            >
              {titleText}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close delete confirmation"
            title="Close"
            className="rounded p-1 text-neutral-400 hover:bg-neutral-800 hover:text-white transition shrink-0"
          >
            <CloseIcon size={16} aria-hidden="true" />
          </button>
        </div>

        <div className="p-5 space-y-3.5">
          <p className="text-xs text-neutral-200">
            {count === 1
              ? 'Remove the selected asset from this project? Scripts will not be modified.'
              : `Remove ${count} selected assets from this project? Scripts will not be modified.`}
          </p>

          {assetUsage === null ? (
            <p className="text-xs text-amber-300">
              Waiting for the script check to finish; references are not listed.
            </p>
          ) : inUseItems.length > 0 ? (
            <div className="space-y-1.5">
              <span className="block text-[11px] font-semibold uppercase tracking-wider text-neutral-400">
                {`In use (${inUseItems.length})`}
              </span>
              <div className="max-h-48 overflow-y-auto rounded border border-neutral-800 bg-neutral-950 p-1.5 space-y-1">
                {inUseItems.map(item => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-2 rounded bg-neutral-900/60 px-2.5 py-1.5 text-xs text-neutral-200"
                  >
                    <span className="font-mono truncate">{item.id}</span>
                    <span className="text-[11px] text-amber-300 shrink-0">{item.summary}</span>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <p className="text-xs text-neutral-400">
              None of the selected assets are referenced in scripts or the title screen.
            </p>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-neutral-800 bg-neutral-950/80 px-5 py-3.5">
          <button
            ref={cancelButtonRef}
            type="button"
            onClick={onClose}
            className="rounded border border-neutral-700 bg-neutral-800 px-3.5 py-1.5 text-xs font-medium text-neutral-300 hover:bg-neutral-700 hover:text-white transition"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={count === 0}
            onClick={onConfirm}
            className="rounded bg-red-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-red-500 disabled:opacity-50 disabled:cursor-not-allowed transition"
          >
            {titleText}
          </button>
        </div>
      </div>
    </div>
  );
};

export interface BulkCategoryDialogProps {
  isOpen: boolean;
  assets: ReadonlyArray<AssetRef>;
  project: Project;
  onApply: (category: AssetCategory) => void;
  onClose: () => void;
}

interface BulkCategoryError {
  id: string;
  message: string;
}

/**
 * Dialog đổi category cho nhiều asset cùng nhóm ảnh hoặc âm thanh, kiểm tra id cho từng asset (AC-23, AC-30).
 */
export const BulkCategoryDialog: React.FC<BulkCategoryDialogProps> = ({
  isOpen,
  assets,
  project,
  onApply,
  onClose,
}) => {
  const firstAsset = assets[0];
  const mediaGroup = firstAsset ? getMediaGroup(firstAsset.category) : 'image';
  const categoryOptions = getCategoryOptionsForGroup(mediaGroup);
  const defaultCategory = firstAsset?.category ?? categoryOptions[0]?.value ?? 'background';

  const [targetCategory, setTargetCategory] = useState<AssetCategory>(defaultCategory);
  const cancelButtonRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen) return;
    setTargetCategory(defaultCategory);
    cancelButtonRef.current?.focus();
  }, [isOpen, defaultCategory]);

  useEffect(() => {
    if (!isOpen) return;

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
  }, [isOpen]);

  const validationErrors = useMemo<BulkCategoryError[]>(() => {
    if (!isOpen) return [];
    const errors: BulkCategoryError[] = [];
    for (const asset of assets) {
      if (asset.category === targetCategory) continue;
      const err = validateAssetId(asset.id, targetCategory, project.assets, asset.id);
      if (err === null) continue;
      const otherAssets = project.assets.filter(a => a.id !== asset.id);
      errors.push({
        id: asset.id,
        message: formatAssetIdError(err, asset.id, targetCategory, otherAssets),
      });
    }
    return errors;
  }, [isOpen, assets, targetCategory, project.assets]);

  if (!isOpen) return null;

  const canApply = assets.length > 0 && validationErrors.length === 0;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canApply) return;
    onApply(targetCategory);
  };

  return (
    <div
      data-testid="bulk-category-dialog"
      role="dialog"
      aria-modal="true"
      aria-labelledby="bulk-category-dialog-title"
      onKeyDown={e => {
        if (e.key === 'Escape' && !e.defaultPrevented) {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }
      }}
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/75 backdrop-blur-xs p-4 select-none"
    >
      <div
        onClick={e => e.stopPropagation()}
        className="flex w-full max-w-md flex-col rounded-lg border border-neutral-800 bg-neutral-900 shadow-2xl overflow-hidden font-sans"
      >
        <div className="flex items-center justify-between border-b border-neutral-800 bg-neutral-950 px-5 py-3.5">
          <h2 id="bulk-category-dialog-title" className="text-sm font-semibold text-neutral-100">
            Change category
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close change category dialog"
            title="Close"
            className="rounded p-1 text-neutral-400 hover:bg-neutral-800 hover:text-white transition"
          >
            <CloseIcon size={16} aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col">
          <div className="p-5 space-y-4">
            <p className="text-xs text-neutral-300">
              {`Update category for ${assets.length} selected ${assets.length === 1 ? 'asset' : 'assets'}.`}
            </p>

            <div className="space-y-1">
              <label
                htmlFor="bulk-category-select"
                className="block text-xs font-medium text-neutral-300"
              >
                Category
              </label>
              <select
                id="bulk-category-select"
                value={targetCategory}
                onChange={e => setTargetCategory(e.target.value as AssetCategory)}
                className="w-full rounded border border-neutral-800 bg-neutral-950 px-3 py-2 text-xs text-neutral-100 focus:border-neutral-500 focus:outline-hidden cursor-pointer"
              >
                {categoryOptions.map(opt => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            {validationErrors.length > 0 && (
              <div
                role="alert"
                className="max-h-40 overflow-y-auto rounded border border-red-500/40 bg-red-950/30 p-3 space-y-1.5"
              >
                {validationErrors.map(item => (
                  <p key={item.id} className="flex items-start gap-1.5 text-xs text-red-300">
                    <AlertCircleIcon size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
                    <span className="font-mono break-all">{`${item.id}: ${item.message}`}</span>
                  </p>
                ))}
              </div>
            )}
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-neutral-800 bg-neutral-950/80 px-5 py-3.5">
            <button
              ref={cancelButtonRef}
              type="button"
              onClick={onClose}
              className="rounded border border-neutral-700 bg-neutral-800 px-3.5 py-1.5 text-xs font-medium text-neutral-300 hover:bg-neutral-700 hover:text-white transition"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!canApply}
              className="rounded bg-neutral-100 px-4 py-1.5 text-xs font-semibold text-neutral-950 hover:bg-neutral-200 disabled:opacity-50 disabled:cursor-not-allowed transition"
            >
              Apply
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

const CATEGORY_LABELS: Record<AssetCategory, string> = {
  background: 'Background',
  sprite: 'Sprite',
  bgm: 'BGM',
  sfx: 'SFX',
  voice: 'Voice',
  ui: 'UI',
};

function sortAssetsById(assets: ReadonlyArray<AssetRef>): AssetRef[] {
  return [...assets].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * Trạng thái disabled và title cho nút Clean up unused ở sidetab và Gallery (AC-31).
 */
export function getCleanupUnusedButtonState(
  unusedCount: number,
  assetUsageStale: boolean,
): { disabled: boolean; title?: string } {
  if (assetUsageStale) {
    return { disabled: true, title: 'Fix syntax errors to refresh asset usage' };
  }
  if (unusedCount === 0) {
    return { disabled: true, title: 'No unused assets' };
  }
  return { disabled: false };
}

export interface CleanupUnusedDialogProps {
  isOpen: boolean;
  unusedAssets: ReadonlyArray<AssetRef>;
  assetUsageStale: boolean;
  onConfirm: (ids: string[]) => void;
  onClose: () => void;
}

/**
 * Dialog dọn các asset không được tham chiếu trong script hay màn tiêu đề (AC-31).
 */
export const CleanupUnusedDialog: React.FC<CleanupUnusedDialogProps> = ({
  isOpen,
  unusedAssets,
  assetUsageStale,
  onConfirm,
  onClose,
}) => {
  const cancelButtonRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const unusedAssetsRef = useRef(unusedAssets);
  unusedAssetsRef.current = unusedAssets;
  const wasOpenRef = useRef(isOpen);

  const [snapshotAssets, setSnapshotAssets] = useState<ReadonlyArray<AssetRef>>(() =>
    isOpen ? sortAssetsById(unusedAssets) : [],
  );
  const [checkedIds, setCheckedIds] = useState<Set<string>>(() =>
    isOpen ? new Set(unusedAssets.map(a => a.id)) : new Set(),
  );

  useEffect(() => {
    if (!isOpen) {
      wasOpenRef.current = false;
      setSnapshotAssets([]);
      setCheckedIds(new Set());
      return;
    }

    if (!wasOpenRef.current) {
      wasOpenRef.current = true;
      const sorted = sortAssetsById(unusedAssetsRef.current);
      setSnapshotAssets(sorted);
      setCheckedIds(new Set(sorted.map(a => a.id)));
    }
    cancelButtonRef.current?.focus();
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;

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
  }, [isOpen]);

  if (!isOpen) return null;

  const totalCount = snapshotAssets.length;
  const selectedIds = snapshotAssets.filter(a => checkedIds.has(a.id)).map(a => a.id);
  const selectedCount = selectedIds.length;
  const deleteLabel = selectedCount === 1 ? 'Delete 1 asset' : `Delete ${selectedCount} assets`;

  const handleToggleId = (id: string) => {
    setCheckedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const handleConfirm = () => {
    if (selectedCount === 0 || assetUsageStale) return;
    onConfirm(selectedIds);
  };

  return (
    <div
      data-testid="cleanup-unused-dialog"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cleanup-unused-dialog-title"
      onKeyDown={e => {
        if (e.key === 'Escape' && !e.defaultPrevented) {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }
      }}
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/75 backdrop-blur-xs p-4 select-none"
    >
      <div
        onClick={e => e.stopPropagation()}
        className="flex w-full max-w-md flex-col rounded-lg border border-neutral-800 bg-neutral-900 shadow-2xl overflow-hidden font-sans"
      >
        <div className="flex items-center justify-between border-b border-neutral-800 bg-neutral-950 px-5 py-3.5">
          <div className="flex items-center gap-2 min-w-0">
            <TrashIcon size={16} className="shrink-0 text-red-400" aria-hidden="true" />
            <h2
              id="cleanup-unused-dialog-title"
              className="truncate text-sm font-semibold text-neutral-100"
            >
              Clean up unused assets
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close clean up unused dialog"
            title="Close"
            className="rounded p-1 text-neutral-400 hover:bg-neutral-800 hover:text-white transition shrink-0"
          >
            <CloseIcon size={16} aria-hidden="true" />
          </button>
        </div>

        <div className="p-5 space-y-3.5">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="text-neutral-300">
              Select unused assets to remove. Scripts will not be modified.
            </span>
            <span className="font-medium text-neutral-200 tabular-nums shrink-0">
              {`${selectedCount} of ${totalCount} selected`}
            </span>
          </div>

          {assetUsageStale && (
            <p
              role="alert"
              className="flex items-center gap-1.5 rounded border border-amber-500/40 bg-amber-950/30 px-3 py-2 text-xs text-amber-300"
            >
              <AlertTriangleIcon size={14} className="shrink-0 text-amber-400" aria-hidden="true" />
              <span>Fix syntax errors to refresh asset usage.</span>
            </p>
          )}

          {totalCount === 0 ? (
            <p className="text-xs text-neutral-400">No unused assets found.</p>
          ) : (
            <div className="max-h-60 overflow-y-auto rounded border border-neutral-800 bg-neutral-950 p-1.5 space-y-1">
              {snapshotAssets.map(asset => {
                const checked = checkedIds.has(asset.id);
                return (
                  <div
                    key={asset.id}
                    className="flex items-center justify-between gap-2 rounded bg-neutral-900/60 px-2.5 py-1.5 text-xs text-neutral-200 hover:bg-neutral-800/70 transition"
                  >
                    <label className="flex flex-1 min-w-0 items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        aria-label={asset.id}
                        checked={checked}
                        onChange={() => handleToggleId(asset.id)}
                        className="h-3.5 w-3.5 shrink-0 rounded border-neutral-600 bg-neutral-950 accent-sky-500 cursor-pointer"
                      />
                      <span className="font-mono truncate">{asset.id}</span>
                    </label>
                    <span className="text-[11px] text-neutral-400 shrink-0">
                      {CATEGORY_LABELS[asset.category]}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-neutral-800 bg-neutral-950/80 px-5 py-3.5">
          <button
            ref={cancelButtonRef}
            type="button"
            onClick={onClose}
            className="rounded border border-neutral-700 bg-neutral-800 px-3.5 py-1.5 text-xs font-medium text-neutral-300 hover:bg-neutral-700 hover:text-white transition"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={selectedCount === 0 || assetUsageStale}
            onClick={handleConfirm}
            className="rounded bg-red-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-red-500 disabled:opacity-50 disabled:cursor-not-allowed transition"
          >
            {deleteLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
