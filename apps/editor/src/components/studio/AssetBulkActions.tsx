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
  tone?: 'chrome' | 'paper';
}

/**
 * Thanh thao tác hàng loạt ở cuối sidetab và Gallery khi đang ở chế độ chọn nhiều (AC-30).
 */
export const AssetBulkActionBar: React.FC<AssetBulkActionBarProps> = ({
  selectedAssets,
  onRequestDelete,
  onRequestChangeCategory,
  onDone,
  tone = 'chrome',
}) => {
  const count = selectedAssets.length;
  const hasImage = selectedAssets.some(a => getMediaGroup(a.category) === 'image');
  const hasAudio = selectedAssets.some(a => getMediaGroup(a.category) === 'audio');
  const isMixedGroup = hasImage && hasAudio;
  const isPaper = tone === 'paper';

  return (
    <div
      data-testid="asset-bulk-bar"
      data-tone={tone}
      className={`flex flex-wrap items-center justify-between gap-2 border-t px-3 py-2 text-xs shrink-0 ${
        isPaper
          ? 'border-tf-apricot-bd bg-tf-apricot-bg text-tf-apricot-fg'
          : 'border-tf-chrome-border bg-tf-chrome-header/95'
      }`}
    >
      <span
        className={`font-medium tabular-nums ${
          isPaper ? 'font-semibold text-tf-apricot-fg' : 'text-tf-chrome-ink-2'
        }`}
      >{`${count} selected`}</span>
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          data-testid="btn-bulk-delete"
          disabled={count === 0}
          onClick={onRequestDelete}
          className={`rounded-[7px] border px-2.5 py-1 text-[11px] font-medium disabled:opacity-40 disabled:cursor-not-allowed transition ${
            isPaper
              ? 'border-tf-danger-bd bg-tf-danger-bg font-semibold text-tf-danger-fg hover:bg-tf-danger hover:text-tf-danger-on'
              : 'border-tf-danger-bd bg-tf-danger/30 text-tf-danger-bg hover:bg-tf-danger/40 hover:text-tf-chrome-ink'
          }`}
        >
          Delete selected
        </button>
        <button
          type="button"
          data-testid="btn-bulk-category"
          disabled={count === 0 || isMixedGroup}
          title={isMixedGroup ? 'Selected assets mix images and audio' : undefined}
          onClick={onRequestChangeCategory}
          className={`rounded-[7px] border px-2.5 py-1 text-[11px] font-medium disabled:opacity-40 disabled:cursor-not-allowed transition ${
            isPaper
              ? 'border-tf-border-strong bg-tf-card font-semibold text-tf-ink-2 hover:bg-tf-hover hover:text-tf-ink'
              : 'border-tf-chrome-border bg-tf-chrome-card text-tf-chrome-ink-2 hover:bg-tf-chrome-hover hover:text-tf-chrome-ink'
          }`}
        >
          Change category
        </button>
        <button
          type="button"
          data-testid="btn-bulk-done"
          onClick={onDone}
          className="rounded-[7px] bg-tf-apricot px-2.5 py-1 text-[11px] font-semibold text-tf-apricot-on hover:bg-tf-apricot-hover transition"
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

interface BulkDeleteListItem {
  id: string;
  summary?: string;
}

interface BulkDeleteAssetGroupProps {
  title: string;
  items: ReadonlyArray<BulkDeleteListItem>;
}

const BulkDeleteAssetGroup: React.FC<BulkDeleteAssetGroupProps> = ({ title, items }) => {
  if (items.length === 0) return null;

  return (
    <div className="space-y-1.5">
      <span className="block text-[11px] font-semibold uppercase tracking-wider text-tf-muted">
        {`${title} (${items.length})`}
      </span>
      <div className="max-h-48 overflow-y-auto rounded-[8px] border border-tf-border bg-tf-sidetab p-1.5 space-y-1">
        {items.map(item => (
          <div
            key={item.id}
            className="flex items-center justify-between gap-2 rounded border border-tf-border bg-tf-canvas px-2.5 py-1.5 text-xs text-tf-ink-2"
          >
            <span className="font-mono truncate">{item.id}</span>
            {item.summary && (
              <span className="text-[11px] font-semibold text-tf-warning-fg shrink-0">
                {item.summary}
              </span>
            )}
          </div>
        ))}
      </div>
    </div>
  );
};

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

  const { inUseItems, notInUseItems, selectedItems } = useMemo(() => {
    if (assetUsage === null) {
      return {
        inUseItems: [] as BulkDeleteListItem[],
        notInUseItems: [] as BulkDeleteListItem[],
        selectedItems: assets.map(asset => ({ id: asset.id })),
      };
    }

    const inUse: BulkDeleteListItem[] = [];
    const notInUse: BulkDeleteListItem[] = [];
    for (const asset of assets) {
      const refCount = assetUsage.resolvedById.get(asset.id)?.length ?? 0;
      const titleRoles = getTitleAssetRoles(project, asset.id);
      if (refCount === 0 && titleRoles.length === 0) {
        notInUse.push({ id: asset.id });
        continue;
      }

      const parts: string[] = [];
      if (refCount > 0) {
        parts.push(refCount === 1 ? '1 reference' : `${refCount} references`);
      }
      if (titleRoles.length > 0) {
        parts.push(`Title screen: ${formatTitleAssetRoles(titleRoles)}`);
      }
      inUse.push({ id: asset.id, summary: parts.join(' · ') });
    }

    return {
      inUseItems: inUse,
      notInUseItems: notInUse,
      selectedItems: [] as BulkDeleteListItem[],
    };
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
      className="fixed inset-0 z-[60] flex items-center justify-center bg-tf-backdrop backdrop-blur-[3px] p-4 select-none"
    >
      <div
        onClick={e => e.stopPropagation()}
        className="flex w-full max-w-md max-h-full flex-col rounded-[14px] border border-tf-border-strong bg-tf-canvas text-tf-ink shadow-tf-float overflow-hidden font-sans"
      >
        <div
          data-tf-surface="header"
          className="flex shrink-0 items-center justify-between border-b border-tf-header-border bg-tf-header px-[18px] py-[13px] text-tf-header-ink"
        >
          <div className="flex items-center gap-2 min-w-0">
            {hasInUseWarning ? (
              <AlertTriangleIcon
                size={16}
                className="shrink-0 text-tf-apricot-header"
                aria-hidden="true"
              />
            ) : (
              <TrashIcon size={16} className="shrink-0 text-tf-danger-bg" aria-hidden="true" />
            )}
            <h2
              id="bulk-delete-dialog-title"
              className="truncate text-tf-lg font-bold leading-snug text-tf-header-ink"
            >
              {titleText}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close delete confirmation"
            title="Close"
            className="rounded-[7px] p-1 text-tf-header-muted hover:bg-tf-header-hover hover:text-tf-header-ink transition shrink-0 cursor-pointer"
          >
            <CloseIcon size={16} aria-hidden="true" />
          </button>
        </div>

        <div className="min-h-0 overflow-y-auto bg-tf-canvas p-5 space-y-3.5">
          <p className="text-xs text-tf-ink-2">
            {count === 1
              ? 'Remove the selected asset from this project? Scripts will not be modified.'
              : `Remove ${count} selected assets from this project? Scripts will not be modified.`}
          </p>

          {assetUsage === null ? (
            <>
              <p className="text-xs font-medium text-tf-warning-fg">
                Waiting for the script check to finish; references are not listed.
              </p>
              <BulkDeleteAssetGroup title="Selected" items={selectedItems} />
            </>
          ) : (
            <>
              <BulkDeleteAssetGroup title="In use" items={inUseItems} />
              {inUseItems.length === 0 && (
                <p className="text-xs text-tf-muted">
                  None of the selected assets are referenced in scripts or the title screen.
                </p>
              )}
              <BulkDeleteAssetGroup title="Not in use" items={notInUseItems} />
            </>
          )}
        </div>

        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-tf-border-strong bg-tf-sidetab px-[18px] py-3">
          <button
            ref={cancelButtonRef}
            type="button"
            onClick={onClose}
            className="rounded-[7px] border border-tf-border-strong bg-tf-card px-3.5 py-1.5 text-xs font-semibold text-tf-ink-2 hover:bg-tf-hover hover:text-tf-ink transition cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={count === 0}
            onClick={onConfirm}
            className="rounded-[7px] bg-tf-danger px-3.5 py-1.5 text-xs font-semibold text-tf-danger-on hover:bg-tf-danger-fg disabled:opacity-50 disabled:cursor-not-allowed transition cursor-pointer"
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
      className="fixed inset-0 z-[60] flex items-center justify-center bg-tf-backdrop backdrop-blur-[3px] p-4 select-none"
    >
      <div
        onClick={e => e.stopPropagation()}
        className="flex w-full max-w-md flex-col rounded-[14px] border border-tf-border-strong bg-tf-canvas text-tf-ink shadow-tf-float overflow-hidden font-sans"
      >
        <div
          data-tf-surface="header"
          className="flex items-center justify-between border-b border-tf-header-border bg-tf-header px-[18px] py-[13px] text-tf-header-ink"
        >
          <h2
            id="bulk-category-dialog-title"
            className="text-tf-lg font-bold leading-snug text-tf-header-ink"
          >
            Change category
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close change category dialog"
            title="Close"
            className="rounded-[7px] p-1 text-tf-header-muted hover:bg-tf-header-hover hover:text-tf-header-ink transition cursor-pointer"
          >
            <CloseIcon size={16} aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col">
          <div className="bg-tf-canvas p-5 space-y-4">
            <p className="text-xs text-tf-ink-2">
              {`Update category for ${assets.length} selected ${assets.length === 1 ? 'asset' : 'assets'}.`}
            </p>

            <div className="space-y-1">
              <label
                htmlFor="bulk-category-select"
                className="block text-xs font-semibold text-tf-ink-2"
              >
                Category
              </label>
              <select
                id="bulk-category-select"
                value={targetCategory}
                onChange={e => setTargetCategory(e.target.value as AssetCategory)}
                className="w-full rounded-[7px] border border-tf-input-border bg-tf-canvas px-3 py-2 text-xs text-tf-ink focus:border-tf-focus-ring focus:outline-hidden cursor-pointer"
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
                className="max-h-40 overflow-y-auto rounded-[8px] border border-tf-danger-bd bg-tf-danger-bg p-3 space-y-1.5"
              >
                {validationErrors.map(item => (
                  <p
                    key={item.id}
                    className="flex items-start gap-1.5 text-xs font-medium text-tf-danger-fg"
                  >
                    <AlertCircleIcon size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
                    <span className="font-mono break-all">{`${item.id}: ${item.message}`}</span>
                  </p>
                ))}
              </div>
            )}
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-tf-border-strong bg-tf-sidetab px-[18px] py-3">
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
      className="fixed inset-0 z-[60] flex items-center justify-center bg-tf-backdrop backdrop-blur-[3px] p-4 select-none"
    >
      <div
        onClick={e => e.stopPropagation()}
        className="flex w-full max-w-md flex-col rounded-[14px] border border-tf-border-strong bg-tf-canvas text-tf-ink shadow-tf-float overflow-hidden font-sans"
      >
        <div
          data-tf-surface="header"
          className="flex items-center justify-between border-b border-tf-header-border bg-tf-header px-[18px] py-[13px] text-tf-header-ink"
        >
          <div className="flex items-center gap-2 min-w-0">
            <TrashIcon size={16} className="shrink-0 text-tf-danger-bg" aria-hidden="true" />
            <h2
              id="cleanup-unused-dialog-title"
              className="truncate text-tf-lg font-bold leading-snug text-tf-header-ink"
            >
              Clean up unused assets
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close clean up unused dialog"
            title="Close"
            className="rounded-[7px] p-1 text-tf-header-muted hover:bg-tf-header-hover hover:text-tf-header-ink transition shrink-0 cursor-pointer"
          >
            <CloseIcon size={16} aria-hidden="true" />
          </button>
        </div>

        <div className="bg-tf-canvas p-5 space-y-3.5">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="text-tf-ink-2">
              Select unused assets to remove. Scripts will not be modified.
            </span>
            <span className="font-semibold text-tf-ink-2 tabular-nums shrink-0">
              {`${selectedCount} of ${totalCount} selected`}
            </span>
          </div>

          {assetUsageStale && (
            <p
              role="alert"
              className="flex items-center gap-1.5 rounded-[8px] border border-tf-warning-bd bg-tf-warning-bg px-3 py-2 text-xs font-medium text-tf-warning-fg"
            >
              <AlertTriangleIcon
                size={14}
                className="shrink-0 text-tf-warning-fg"
                aria-hidden="true"
              />
              <span>Fix syntax errors to refresh asset usage.</span>
            </p>
          )}

          {totalCount === 0 ? (
            <p className="text-xs text-tf-muted">No unused assets found.</p>
          ) : (
            <div className="max-h-60 overflow-y-auto rounded-[8px] border border-tf-border bg-tf-sidetab p-1.5 space-y-1">
              {snapshotAssets.map(asset => {
                const checked = checkedIds.has(asset.id);
                return (
                  <div
                    key={asset.id}
                    className="flex items-center justify-between gap-2 rounded border border-tf-border bg-tf-canvas px-2.5 py-1.5 text-xs text-tf-ink-2 hover:bg-tf-hover transition"
                  >
                    <label className="flex flex-1 min-w-0 items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        aria-label={asset.id}
                        checked={checked}
                        onChange={() => handleToggleId(asset.id)}
                        className="h-3.5 w-3.5 shrink-0 rounded border-tf-border-strong bg-tf-canvas accent-tf-apricot cursor-pointer"
                      />
                      <span className="font-mono truncate">{asset.id}</span>
                    </label>
                    <span className="text-[11px] font-medium text-tf-muted shrink-0">
                      {CATEGORY_LABELS[asset.category]}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-tf-border-strong bg-tf-sidetab px-[18px] py-3">
          <button
            ref={cancelButtonRef}
            type="button"
            onClick={onClose}
            className="rounded-[7px] border border-tf-border-strong bg-tf-card px-3.5 py-1.5 text-xs font-semibold text-tf-ink-2 hover:bg-tf-hover hover:text-tf-ink transition cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={selectedCount === 0 || assetUsageStale}
            onClick={handleConfirm}
            className="rounded-[7px] bg-tf-danger px-3.5 py-1.5 text-xs font-semibold text-tf-danger-on hover:bg-tf-danger-fg disabled:opacity-50 disabled:cursor-not-allowed transition cursor-pointer"
          >
            {deleteLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
