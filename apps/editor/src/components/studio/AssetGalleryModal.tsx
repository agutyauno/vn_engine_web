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
        className={`flex h-[82vh] w-full max-w-[1040px] flex-col rounded-[14px] border bg-tf-canvas text-tf-ink shadow-tf-float overflow-hidden transition-colors ${
          isDragging ? 'border-tf-apricot-bd' : 'border-tf-border-strong'
        }`}
      >
        {/* Header */}
        <div
          data-tf-surface="header"
          className="flex items-center justify-between border-b border-tf-header-border bg-tf-header px-[18px] py-[13px] text-tf-header-ink shrink-0"
        >
          <h2 id="asset-gallery-modal-title" className="text-tf-lg font-bold text-tf-header-ink">
            Expanded Asset Studio
          </h2>

          <div className="flex items-center gap-2">
            {onToggleSelectMode && (
              <button
                type="button"
                data-testid="btn-select-assets"
                aria-pressed={isSelecting}
                onClick={onToggleSelectMode}
                className={`flex items-center gap-1 rounded-[7px] border px-2.5 py-1 text-tf-sm font-semibold transition ${
                  isSelecting
                    ? 'border-tf-apricot-header bg-tf-apricot-bg text-tf-apricot-fg'
                    : 'border-tf-header-border bg-tf-header-surface text-tf-header-ink hover:bg-tf-header-hover'
                }`}
              >
                <CheckIcon size={12} aria-hidden="true" />
                <span>Select</span>
              </button>
            )}
            <button
              type="button"
              onClick={onTriggerAdd}
              className="flex items-center gap-1 rounded-[7px] bg-tf-apricot-header px-3 py-1 text-tf-sm font-bold text-tf-apricot-header-ink hover:bg-tf-apricot-header-hover transition"
            >
              <PlusIcon size={13} aria-hidden="true" />
              <span>Add</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close expanded gallery"
              title="Close"
              className="rounded-[7px] border border-tf-header-border bg-tf-header-surface p-1 text-tf-header-ink hover:bg-tf-header-hover transition"
            >
              <CloseIcon size={16} aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Body Layout */}
        <div className="flex flex-1 min-h-0 overflow-hidden">
          <nav
            aria-label="Filter by Category"
            className="flex w-[220px] shrink-0 flex-col gap-1 border-r border-tf-border-strong bg-tf-sidetab p-3.5 min-h-0 overflow-y-auto"
          >
            <div className="px-2 pb-1 text-tf-xs font-semibold text-tf-muted">Category</div>
            {GALLERY_CATEGORIES.map(cat => {
              const isActive = filter.category === cat.value;
              return (
                <button
                  key={cat.value}
                  type="button"
                  aria-pressed={isActive}
                  onClick={() => onFilterChange({ category: cat.value })}
                  className={`flex h-[32px] w-full items-center gap-2 rounded-[7px] border px-2.5 text-left text-tf-sm transition ${
                    isActive
                      ? 'border-tf-apricot-bd bg-tf-apricot-bg font-bold text-tf-apricot-fg'
                      : 'border-transparent bg-transparent font-semibold text-tf-ink-2 hover:bg-tf-hover hover:text-tf-ink'
                  }`}
                >
                  {cat.dotClass && (
                    <span
                      className={`h-2 w-2 rounded-full shrink-0 border border-tf-border-strong ${cat.dotClass}`}
                      aria-hidden="true"
                    />
                  )}
                  <span>{cat.label}</span>
                </button>
              );
            })}

            <div className="mt-auto rounded-[8px] border border-dashed border-tf-border-strong bg-tf-canvas px-2.5 py-4 text-center text-tf-xs text-tf-muted">
              Drop PNG, WebP, OGG, MP3 files here to import
            </div>
          </nav>

          <div className="flex flex-1 flex-col min-w-0 min-h-0 overflow-hidden bg-tf-canvas">
            {hasFilterChips && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-tf-border bg-tf-sidetab px-4 py-2 text-tf-sm shrink-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  {unusedActive && (
                    <>
                      <span className="rounded-[5px] border border-tf-warning-bd bg-tf-warning-bg px-2 py-0.5 text-tf-xs font-semibold text-tf-warning-fg">
                        Unused only
                      </span>
                      {onRequestCleanupUnused && (
                        <button
                          type="button"
                          data-testid="btn-cleanup-unused"
                          disabled={cleanupButtonState.disabled}
                          title={cleanupButtonState.title}
                          onClick={onRequestCleanupUnused}
                          className="rounded-[5px] border border-tf-warning-bd bg-tf-warning-bg px-2 py-0.5 text-tf-xs font-semibold text-tf-warning-fg hover:bg-tf-warning hover:text-tf-apricot-on disabled:opacity-50 disabled:cursor-not-allowed transition"
                        >
                          Clean up unused…
                        </button>
                      )}
                    </>
                  )}
                  {trimmedQuery.length > 0 && (
                    <span className="rounded-[5px] border border-tf-border-strong bg-tf-canvas px-2 py-0.5 text-tf-xs font-semibold text-tf-ink-2">
                      {`Search: "${trimmedQuery}"`}
                    </span>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => onFilterChange({ query: '', unusedOnly: false })}
                  className="rounded-[5px] border border-tf-border-strong bg-tf-canvas px-2 py-0.5 text-tf-xs font-semibold text-tf-ink-2 hover:bg-tf-hover hover:text-tf-ink transition shrink-0"
                >
                  Reset filters
                </button>
              </div>
            )}

            <div className="flex-1 min-h-0 overflow-y-auto bg-tf-canvas px-[18px] pt-4 pb-5">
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
            tone="paper"
          />
        )}
      </div>
    </div>
  );
};
