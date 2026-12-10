import React, { useEffect, useMemo, useState } from 'react';
import type { AssetCategory, AssetRef } from '@vn-engine/shared-types';
import type { AssetUsageIndex } from '../../core/services/assetUsage';
import type { AssetLibraryFilter } from '../../core/stores/uiStore';
import { CheckIcon, CloseIcon, PlusIcon } from '../common/Icons';
import { AssetBulkActionBar, getCleanupUnusedButtonState } from './AssetBulkActions';
import { AssetLibraryView } from './AssetLibraryView';

export interface AssetGalleryModalProps {
  isOpen: boolean;
  assets: ReadonlyArray<AssetRef>;
  filter: AssetLibraryFilter;
  assetUsage: AssetUsageIndex | null;
  assetUsageStale?: boolean;
  auditioningAssetId: string | null;
  copiedAssetId: string | null;
  hasNestedModalOpen?: boolean;
  isSelecting?: boolean;
  selectedIds?: ReadonlySet<string>;
  selectedAssets?: ReadonlyArray<AssetRef>;
  onToggleSelectMode?: () => void;
  onToggleSelectIds?: (ids: string[], selected: boolean) => void;
  onRequestBulkDelete?: () => void;
  onRequestBulkCategory?: () => void;
  onDoneSelecting?: () => void;
  onRequestCleanupUnused?: () => void;
  onFilterChange: (patch: Partial<AssetLibraryFilter>) => void;
  onClose: () => void;
  onTriggerAdd: () => void;
  onDropFiles: (files: FileList) => void;
  onDropFilesOnSprite: (spriteName: string, files: FileList) => void;
  onZoomAsset: (asset: AssetRef) => void;
  onToggleAudition: (asset: AssetRef) => void;
  onCopySnippet: (asset: AssetRef, e: React.MouseEvent) => void;
  onInsertSnippet?: (asset: AssetRef, e: React.MouseEvent) => void;
  onEditAsset: (asset: AssetRef) => void;
  onEditSprite?: (spriteName: string, initialVariantId?: string) => void;
  onRenameAsset?: (asset: AssetRef) => void;
  onDeleteAsset: (asset: AssetRef) => void;
  onRenameSprite?: (spriteName: string) => void;
  onRenameVariant?: (asset: AssetRef) => void;
  onDeleteSprite?: (spriteName: string) => void;
}

const GALLERY_CATEGORIES: ReadonlyArray<{
  value: AssetCategory | 'all';
  label: string;
  dotClass?: string;
}> = [
  { value: 'all', label: 'All' },
  { value: 'background', label: 'Background', dotClass: 'bg-tf-asset-bg-dot' },
  { value: 'sprite', label: 'Sprite', dotClass: 'bg-tf-asset-sprite-dot' },
  { value: 'bgm', label: 'BGM', dotClass: 'bg-tf-asset-audio-dot' },
  { value: 'sfx', label: 'SFX', dotClass: 'bg-tf-asset-audio-dot' },
  { value: 'voice', label: 'Voice', dotClass: 'bg-tf-asset-audio-dot' },
  { value: 'ui', label: 'UI', dotClass: 'bg-tf-asset-ui-dot' },
];

/**
 * Cửa sổ Gallery mở rộng dùng chung bộ lọc với sidetab (AC-22, Q11).
 */
export const AssetGalleryModal: React.FC<AssetGalleryModalProps> = ({
  isOpen,
  assets,
  filter,
  assetUsage,
  assetUsageStale = false,
  auditioningAssetId,
  copiedAssetId,
  hasNestedModalOpen = false,
  isSelecting = false,
  selectedIds,
  selectedAssets = [],
  onToggleSelectMode,
  onToggleSelectIds,
  onRequestBulkDelete,
  onRequestBulkCategory,
  onDoneSelecting,
  onRequestCleanupUnused,
  onFilterChange,
  onClose,
  onTriggerAdd,
  onDropFiles,
  onDropFilesOnSprite,
  onZoomAsset,
  onToggleAudition,
  onCopySnippet,
  onInsertSnippet,
  onEditAsset,
  onEditSprite,
  onRenameAsset,
  onDeleteAsset,
  onRenameSprite,
  onRenameVariant,
  onDeleteSprite,
}) => {
  const [isDragging, setIsDragging] = useState(false);

  const unusedCount = useMemo(() => {
    if (!assetUsage) return 0;
    let count = 0;
    for (const asset of assets) {
      if (assetUsage.unused.has(asset.id)) {
        count += 1;
      }
    }
    return count;
  }, [assets, assetUsage]);

  const cleanupButtonState = getCleanupUnusedButtonState(unusedCount, assetUsageStale);

  useEffect(() => {
    if (!isOpen || hasNestedModalOpen) return;

    const handleDocKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        e.preventDefault();
        onClose();
      }
    };

    document.addEventListener('keydown', handleDocKeyDown);
    return () => {
      document.removeEventListener('keydown', handleDocKeyDown);
    };
  }, [isOpen, hasNestedModalOpen, onClose]);

  if (!isOpen) return null;

  const unusedActive = filter.unusedOnly && assetUsage !== null;
  const trimmedQuery = filter.query.trim();
  const hasFilterChips = unusedActive || trimmedQuery.length > 0;

  return (
    <div
      data-testid="modal-asset-gallery"
      role="dialog"
      aria-modal="true"
      aria-labelledby="asset-gallery-modal-title"
      onKeyDown={e => {
        if (e.key === 'Escape' && !hasNestedModalOpen && !e.defaultPrevented) {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }
      }}
      onClick={onClose}
      className="fixed inset-0 z-40 flex items-center justify-center bg-tf-backdrop backdrop-blur-xs p-4 select-none"
    >
      <div
        onClick={e => e.stopPropagation()}
        onDragOver={e => {
          e.preventDefault();
          e.stopPropagation();
          setIsDragging(true);
        }}
        onDragLeave={e => {
          e.preventDefault();
          e.stopPropagation();
          setIsDragging(false);
        }}
        onDrop={e => {
          e.preventDefault();
          e.stopPropagation();
          setIsDragging(false);
          if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
            onDropFiles(e.dataTransfer.files);
          }
        }}
        className={`flex h-[85vh] w-full max-w-5xl flex-col rounded-lg border bg-tf-chrome-bg shadow-2xl overflow-hidden transition-colors ${
          isDragging ? 'border-tf-chrome-active-bd' : 'border-tf-chrome-border'
        }`}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-tf-chrome-border bg-tf-chrome-header px-5 py-3 shrink-0">
          <h2 id="asset-gallery-modal-title" className="text-sm font-semibold text-tf-chrome-ink">
            Expanded Asset Studio
          </h2>

          <div className="flex items-center gap-2">
            {onToggleSelectMode && (
              <button
                type="button"
                data-testid="btn-select-assets"
                aria-pressed={isSelecting}
                onClick={onToggleSelectMode}
                className={`flex items-center gap-1 rounded border px-2.5 py-1 text-xs font-medium transition ${
                  isSelecting
                    ? 'border-tf-chrome-active-bd/70 bg-tf-chrome-active-bg/50 text-tf-chrome-active-fg'
                    : 'border-tf-chrome-border bg-tf-chrome-bg text-tf-chrome-ink-2 hover:bg-tf-chrome-card hover:text-tf-chrome-ink'
                }`}
              >
                <CheckIcon size={12} aria-hidden="true" />
                <span>Select</span>
              </button>
            )}
            <button
              type="button"
              onClick={onTriggerAdd}
              className="flex items-center gap-1 rounded bg-tf-apricot px-3 py-1 text-xs font-semibold text-tf-apricot-on hover:bg-tf-apricot-hover transition"
            >
              <PlusIcon size={13} aria-hidden="true" />
              <span>Add</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close expanded gallery"
              title="Close"
              className="rounded p-1 text-tf-chrome-muted hover:bg-tf-chrome-card hover:text-tf-chrome-ink transition"
            >
              <CloseIcon size={16} aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Body Layout */}
        <div className="flex flex-1 min-h-0 overflow-hidden">
          <nav
            aria-label="Filter by Category"
            className="flex w-48 shrink-0 flex-col gap-1 border-r border-tf-chrome-border bg-tf-chrome-header/60 p-3 overflow-y-auto"
          >
            <div className="px-2 pb-1 text-xs font-semibold text-tf-chrome-muted">Category</div>
            {GALLERY_CATEGORIES.map(cat => {
              const isActive = filter.category === cat.value;
              return (
                <button
                  key={cat.value}
                  type="button"
                  aria-pressed={isActive}
                  onClick={() => onFilterChange({ category: cat.value })}
                  className={`flex items-center gap-2 rounded px-2.5 py-1.5 text-left text-xs transition ${
                    isActive
                      ? 'bg-tf-chrome-card font-medium text-tf-chrome-ink'
                      : 'text-tf-chrome-ink-2 hover:bg-tf-chrome-card/50 hover:text-tf-chrome-ink'
                  }`}
                >
                  {cat.dotClass && (
                    <span className={`h-2 w-2 rounded-full ${cat.dotClass}`} aria-hidden="true" />
                  )}
                  <span>{cat.label}</span>
                </button>
              );
            })}

            <div className="mt-auto rounded-md border border-dashed border-tf-chrome-border bg-tf-chrome-bg/40 px-2.5 py-4 text-center text-[11px] text-tf-chrome-muted">
              Drop PNG, WebP, OGG, MP3 files here to import
            </div>
          </nav>

          <div className="flex flex-1 flex-col min-w-0 overflow-hidden">
            {hasFilterChips && (
              <div className="flex items-center justify-between gap-2 border-b border-tf-chrome-border bg-tf-chrome-header/40 px-4 py-2 text-xs shrink-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  {unusedActive && (
                    <>
                      <span className="rounded border border-tf-warning-bd bg-tf-warning/30 px-2 py-0.5 text-[11px] text-tf-warning-bg">
                        Unused only
                      </span>
                      {onRequestCleanupUnused && (
                        <button
                          type="button"
                          data-testid="btn-cleanup-unused"
                          disabled={cleanupButtonState.disabled}
                          title={cleanupButtonState.title}
                          onClick={onRequestCleanupUnused}
                          className="rounded border border-tf-warning-bd bg-tf-warning/20 px-2 py-0.5 text-[11px] font-medium text-tf-warning-bg hover:bg-tf-warning/30 hover:text-tf-chrome-ink disabled:opacity-50 disabled:cursor-not-allowed transition"
                        >
                          Clean up unused…
                        </button>
                      )}
                    </>
                  )}
                  {trimmedQuery.length > 0 && (
                    <span className="rounded border border-tf-chrome-border bg-tf-chrome-card px-2 py-0.5 text-[11px] text-tf-chrome-ink-2">
                      {`Search: "${trimmedQuery}"`}
                    </span>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => onFilterChange({ query: '', unusedOnly: false })}
                  className="rounded border border-tf-chrome-border bg-tf-chrome-card px-2 py-0.5 text-[11px] text-tf-chrome-ink-2 hover:bg-tf-chrome-hover transition shrink-0"
                >
                  Reset filters
                </button>
              </div>
            )}

            <div className="flex-1 overflow-y-auto p-4">
              <AssetLibraryView
                assets={assets}
                filter={filter}
                assetUsage={assetUsage}
                auditioningAssetId={auditioningAssetId}
                copiedAssetId={copiedAssetId}
                inGallery={true}
                selection={
                  isSelecting && selectedIds && onToggleSelectIds
                    ? { selectedIds, onToggle: onToggleSelectIds }
                    : undefined
                }
                onZoomAsset={onZoomAsset}
                onToggleAudition={onToggleAudition}
                onCopySnippet={onCopySnippet}
                onInsertSnippet={onInsertSnippet}
                onEditAsset={onEditAsset}
                onEditSprite={onEditSprite}
                onRenameAsset={onRenameAsset}
                onDeleteAsset={onDeleteAsset}
                onRenameSprite={onRenameSprite}
                onRenameVariant={onRenameVariant}
                onDeleteSprite={onDeleteSprite}
                onDropFilesOnSprite={onDropFilesOnSprite}
              />
            </div>
          </div>
        </div>

        {isSelecting && onRequestBulkDelete && onRequestBulkCategory && onDoneSelecting && (
          <AssetBulkActionBar
            selectedAssets={selectedAssets}
            onRequestDelete={onRequestBulkDelete}
            onRequestChangeCategory={onRequestBulkCategory}
            onDone={onDoneSelecting}
          />
        )}
      </div>
    </div>
  );
};
