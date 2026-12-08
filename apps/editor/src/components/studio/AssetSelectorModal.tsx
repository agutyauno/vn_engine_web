import React, { useEffect, useId, useRef, useState } from 'react';
import type { AssetCategory, AssetRef } from '@vn-engine/shared-types';
import { getMediaGroup } from '../../core/utils/assetEditHelpers';
import { useModalDialog } from '../../hooks/useModalDialog';
import { CloseIcon, MusicIcon, SearchIcon } from '../common/Icons';

export interface AssetSelectorModalProps {
  isOpen: boolean;
  assets: AssetRef[];
  category: AssetCategory;
  title: string;
  selectedId?: string;
  onSelect: (asset: AssetRef) => void;
  onClose: () => void;
}

export const AssetSelectorModal: React.FC<AssetSelectorModalProps> = ({
  isOpen,
  assets,
  category,
  title,
  selectedId,
  onSelect,
  onClose,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const titleId = useId();
  const searchInputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useModalDialog<HTMLDivElement>({
    isOpen,
    onClose,
    initialFocus: searchInputRef,
  });

  useEffect(() => {
    if (isOpen) {
      setSearchQuery('');
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const trimmedQuery = searchQuery.trim().toLowerCase();
  const filteredAssets = assets.filter(asset => {
    if (asset.category !== category) return false;
    if (!trimmedQuery) return true;
    return asset.id.toLowerCase().includes(trimmedQuery);
  });

  return (
    <div className="fixed inset-0 z-60 flex items-center justify-center bg-tf-backdrop backdrop-blur-[3px] p-5 select-none">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        data-testid="asset-selector-modal"
        className="flex w-full max-w-[580px] max-h-[88vh] flex-col rounded-[14px] border border-tf-border-strong bg-tf-canvas text-tf-ink shadow-tf-float overflow-hidden outline-none"
      >
        {/* Header */}
        <div
          data-tf-surface="header"
          className="flex items-center justify-between gap-3 border-b border-tf-header-border bg-tf-header px-[18px] py-[13px] text-tf-header-ink shrink-0"
        >
          <h2 id={titleId} className="m-0 text-tf-lg font-bold leading-snug">
            {title}
          </h2>
          <button
            type="button"
            data-testid="asset-selector-close"
            aria-label="Close"
            title="Close"
            onClick={onClose}
            className="inline-flex h-[30px] w-[30px] items-center justify-center rounded-[7px] border border-transparent bg-transparent text-tf-header-muted hover:bg-tf-header-hover hover:text-tf-header-ink cursor-pointer transition-colors"
          >
            <CloseIcon size={16} aria-hidden="true" />
          </button>
        </div>

        {/* Search */}
        <div className="border-b border-tf-border bg-tf-sidetab px-[18px] py-3 shrink-0">
          <div className="relative flex items-center">
            <SearchIcon
              size={15}
              aria-hidden="true"
              className="pointer-events-none absolute left-2.5 text-tf-muted"
            />
            <input
              ref={searchInputRef}
              type="text"
              data-testid="asset-selector-search"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Search assets by ID..."
              className="h-8 w-full rounded-[7px] border border-tf-input-border bg-tf-canvas pl-8 pr-3 text-tf-sm text-tf-ink placeholder:text-tf-muted focus:outline-none"
            />
          </div>
        </div>

        {/* List */}
        <div role="listbox" className="max-h-80 flex-1 space-y-1 overflow-y-auto p-3">
          {filteredAssets.length === 0 ? (
            <div
              data-testid="asset-selector-empty"
              className="flex items-center justify-center py-8 text-center text-tf-sm text-tf-muted"
            >
              No matching assets
            </div>
          ) : (
            filteredAssets.map(asset => {
              const isSelected = asset.id === selectedId;
              return (
                <button
                  key={asset.id}
                  type="button"
                  role="option"
                  data-testid={`asset-option-${asset.id}`}
                  aria-selected={isSelected ? 'true' : 'false'}
                  onClick={() => onSelect(asset)}
                  className={`flex w-full items-center gap-2.5 rounded-[8px] border px-2.5 py-[7px] text-left text-tf-sm cursor-pointer transition-colors ${
                    isSelected
                      ? 'border-tf-apricot-bd bg-tf-apricot-bg text-tf-apricot-fg'
                      : 'border-tf-border bg-tf-canvas text-tf-ink hover:bg-tf-hover'
                  }`}
                >
                  {getMediaGroup(asset.category) === 'image' ? (
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-[6px] border border-tf-border-strong bg-tf-checker-a">
                      <img
                        src={asset.storageUrl}
                        alt={asset.id}
                        loading="lazy"
                        className="h-full w-full object-cover"
                      />
                    </div>
                  ) : (
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] border border-tf-border-strong bg-tf-checker-a text-tf-ink-2">
                      <MusicIcon size={15} aria-hidden="true" />
                    </div>
                  )}
                  <span
                    className={`min-w-0 flex-1 truncate font-tf-mono font-semibold ${
                      isSelected ? 'text-tf-apricot-fg' : 'text-tf-ink'
                    }`}
                  >
                    {asset.id}
                  </span>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
