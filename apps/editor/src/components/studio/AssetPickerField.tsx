import React, { useState } from 'react';
import type { AssetCategory, AssetRef } from '@vn-engine/shared-types';
import { getMediaGroup } from '../../core/utils/assetEditHelpers';
import { AssetSelectorModal } from './AssetSelectorModal';
import { CloseIcon, MusicIcon } from '../common/Icons';

export interface AssetPickerFieldProps {
  label: string;
  category: AssetCategory;
  assets: AssetRef[];
  value?: string;
  onChange: (assetId: string | undefined) => void;
}

export const AssetPickerField: React.FC<AssetPickerFieldProps> = ({
  label,
  category,
  assets,
  value,
  onChange,
}) => {
  const [isModalOpen, setIsModalOpen] = useState(false);

  const selectedAsset = value
    ? assets.find(a => a.id === value && a.category === category)
    : undefined;
  const isMissing = value !== undefined && !selectedAsset;

  return (
    <div className="flex flex-col gap-1.5">
      <span className="block text-tf-sm font-bold text-tf-ink-2">{label}</span>
      <div className="flex items-center gap-1.5">
        <div className="flex h-[30px] flex-1 min-w-0 items-center gap-2 rounded-[6px] border border-tf-input-border bg-tf-sidetab px-[9px] text-tf-sm text-tf-ink">
          {value === undefined ? (
            <span className="text-tf-muted">None</span>
          ) : isMissing ? (
            <span className="font-semibold text-tf-warning-fg">Missing asset</span>
          ) : selectedAsset ? (
            <div className="flex min-w-0 flex-1 items-center gap-2">
              {getMediaGroup(selectedAsset.category) === 'image' ? (
                <img
                  src={selectedAsset.storageUrl}
                  alt={selectedAsset.id}
                  className="h-5 w-5 shrink-0 rounded-[4px] border border-tf-border-strong bg-tf-checker-a object-cover"
                />
              ) : (
                <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] border border-tf-border-strong bg-tf-checker-a text-tf-ink-2">
                  <MusicIcon size={12} aria-hidden="true" />
                </span>
              )}
              <span className="truncate font-tf-mono font-semibold text-tf-ink">
                {selectedAsset.id}
              </span>
            </div>
          ) : null}
        </div>

        {value !== undefined && (
          <button
            type="button"
            data-testid="asset-picker-clear"
            aria-label={`Clear ${label}`}
            title={`Clear ${label}`}
            onClick={() => onChange(undefined)}
            className="inline-flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-[6px] border border-tf-border-strong bg-tf-card text-tf-ink-2 hover:bg-tf-hover hover:text-tf-ink cursor-pointer transition-colors"
          >
            <CloseIcon size={12} aria-hidden="true" />
          </button>
        )}

        <button
          type="button"
          data-testid="asset-picker-select"
          onClick={() => setIsModalOpen(true)}
          className="inline-flex h-[26px] shrink-0 items-center justify-center rounded-[6px] border border-tf-border-strong bg-tf-card px-2.5 text-tf-xs font-semibold text-tf-ink hover:border-tf-ink-2 hover:bg-tf-hover cursor-pointer transition-colors"
        >
          Select
        </button>
      </div>

      <AssetSelectorModal
        isOpen={isModalOpen}
        assets={assets}
        category={category}
        title={`Select ${label}`}
        selectedId={value}
        onSelect={asset => {
          onChange(asset.id);
          setIsModalOpen(false);
        }}
        onClose={() => setIsModalOpen(false)}
      />
    </div>
  );
};
