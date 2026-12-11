import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { AssetCategory, AssetRef } from '@vn-engine/shared-types';
import { validateAssetId } from '@vn-engine/dsl-compiler';
import {
  AUDIO_ACCEPT,
  IMAGE_ACCEPT,
  formatAssetInfoLine,
  getCategoryOptionsForGroup,
  getMediaGroup,
  validateReplacementFile,
  type PendingFileReplacement,
} from '../../core/utils/assetEditHelpers';
import { formatAssetIdError } from '../../core/utils/assetIdMessages';
import { AlertCircleIcon, CloseIcon, ImageIcon, MusicIcon } from '../common/Icons';
import { ImagePreviewLightbox } from './ImagePreviewLightbox';

export interface EditAssetModalProps {
  asset: AssetRef;
  existingAssets: ReadonlyArray<AssetRef>;
  hasNestedModalOpen?: boolean;
  onSave: (asset: AssetRef, file?: File) => void;
  onRequestRename?: (asset: AssetRef) => void;
  onRequestDelete: (asset: AssetRef) => void;
  onClose: () => void;
}

/**
 * Modal chỉnh sửa metadata (Category cùng nhóm) và thay file nguồn cho một asset có sẵn (AC-02, AC-23).
 */
export const EditAssetModal: React.FC<EditAssetModalProps> = ({
  asset,
  existingAssets,
  hasNestedModalOpen = false,
  onSave,
  onRequestRename,
  onRequestDelete,
  onClose,
}) => {
  const [category, setCategory] = useState<AssetCategory>(asset.category);
  const [pendingFile, setPendingFile] = useState<PendingFileReplacement | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string>(asset.storageUrl);
  const [dimensions, setDimensions] = useState<{ width: number; height: number } | null>(null);
  const [isPreviewZoomed, setIsPreviewZoomed] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    setCategory(asset.category);
    setPendingFile(null);
    setFileError(null);
    setDimensions(null);
    setPreviewUrl(asset.storageUrl);
    setIsPreviewZoomed(false);
  }, [asset]);

  useEffect(() => {
    if (!pendingFile) {
      setPreviewUrl(asset.storageUrl);
      return;
    }
    if (typeof URL.createObjectURL !== 'function') {
      setPreviewUrl(asset.storageUrl);
      return;
    }
    const objectUrl = URL.createObjectURL(pendingFile.file);
    setPreviewUrl(objectUrl);
    return () => {
      if (typeof URL.revokeObjectURL === 'function' && objectUrl.startsWith('blob:')) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [pendingFile, asset.storageUrl]);

  useEffect(() => {
    if (hasNestedModalOpen) return;
    const handleDocKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        e.preventDefault();
        if (isPreviewZoomed) {
          setIsPreviewZoomed(false);
        } else {
          onCloseRef.current();
        }
      }
    };
    document.addEventListener('keydown', handleDocKeyDown);
    return () => {
      document.removeEventListener('keydown', handleDocKeyDown);
    };
  }, [hasNestedModalOpen, isPreviewZoomed]);

  const mediaGroup = getMediaGroup(asset.category);
  const categoryOptions = getCategoryOptionsForGroup(mediaGroup);

  const otherAssets = useMemo(
    () => existingAssets.filter(a => a.id !== asset.id),
    [existingAssets, asset.id],
  );

  const categoryErrorMessage = useMemo(() => {
    if (category === asset.category) return null;
    const err = validateAssetId(asset.id, category, existingAssets, asset.id);
    if (err === null) return null;
    return formatAssetIdError(err, asset.id, category, otherAssets);
  }, [asset.id, asset.category, category, existingAssets, otherAssets]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
    if (!file) return;

    const result = validateReplacementFile(file, mediaGroup, category);
    if (!result.ok) {
      setPendingFile(null);
      setFileError(result.error);
      return;
    }

    setFileError(null);
    setDimensions(null);
    setPendingFile({ file: result.file, ext: result.ext });
  };

  const hasChanges = category !== asset.category || pendingFile !== null;
  const hasErrors = categoryErrorMessage !== null || fileError !== null;
  const canSave = hasChanges && !hasErrors;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSave) return;

    const updatedAsset: AssetRef = pendingFile
      ? {
          ...asset,
          category,
          ext: pendingFile.ext,
          sizeBytes: pendingFile.file.size,
          version: (asset.version ?? 1) + 1,
        }
      : {
          ...asset,
          category,
        };

    onSave(updatedAsset, pendingFile?.file);
    onClose();
  };

  const infoText = formatAssetInfoLine(
    pendingFile ? pendingFile.ext : asset.ext,
    pendingFile ? pendingFile.file.size : asset.sizeBytes,
    mediaGroup,
    dimensions,
  );

  return (
    <div
      data-testid="modal-asset-edit"
      role="dialog"
      aria-modal="true"
      aria-labelledby="edit-asset-modal-title"
      onKeyDown={e => {
        if (e.key === 'Escape' && !hasNestedModalOpen && !e.defaultPrevented) {
          e.preventDefault();
          e.stopPropagation();
          if (isPreviewZoomed) {
            setIsPreviewZoomed(false);
          } else {
            onClose();
          }
        }
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-tf-backdrop backdrop-blur-[3px] p-4 select-none"
    >
      <div
        onClick={e => e.stopPropagation()}
        className="relative flex w-full max-w-[580px] max-h-[90vh] flex-col rounded-[14px] border border-tf-border-strong bg-tf-canvas text-tf-ink shadow-tf-float overflow-hidden font-sans"
      >
        {/* Header */}
        <div
          data-tf-surface="header"
          className="flex items-center justify-between border-b border-tf-header-border bg-tf-header px-[18px] py-[13px] text-tf-header-ink shrink-0"
        >
          <h2
            id="edit-asset-modal-title"
            className="truncate pr-3 text-tf-lg font-bold leading-snug text-tf-header-ink"
          >
            {`Edit Asset · ${asset.id}`}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close edit asset dialog"
            title="Close"
            className="inline-flex h-8 w-8 items-center justify-center rounded-[7px] text-tf-header-muted hover:bg-tf-header-hover hover:text-tf-header-ink transition shrink-0 cursor-pointer"
          >
            <CloseIcon size={16} aria-hidden="true" />
          </button>
        </div>

        {/* Form Body + Footer */}
        <form onSubmit={handleSubmit} className="flex flex-1 flex-col min-h-0 overflow-hidden">
          <div className="flex-1 overflow-y-auto bg-tf-canvas p-5 space-y-4">
            {/* Preview */}
            {mediaGroup === 'image' ? (
              <button
                type="button"
                aria-label={`Preview ${asset.id}`}
                title={previewUrl ? 'Click to preview image' : undefined}
                disabled={!previewUrl}
                onClick={() => {
                  if (previewUrl) setIsPreviewZoomed(true);
                }}
                className="flex h-[176px] w-full items-center justify-center rounded-[8px] border border-tf-border bg-tf-sidetab overflow-hidden p-2 transition-colors hover:border-tf-apricot disabled:hover:border-tf-border cursor-pointer disabled:cursor-default"
              >
                {previewUrl ? (
                  <img
                    src={previewUrl}
                    alt={asset.id}
                    onLoad={e => {
                      const { naturalWidth, naturalHeight } = e.currentTarget;
                      if (naturalWidth > 0 && naturalHeight > 0) {
                        setDimensions({ width: naturalWidth, height: naturalHeight });
                      }
                    }}
                    className="max-h-[160px] max-w-full object-contain rounded"
                  />
                ) : (
                  <ImageIcon size={28} className="text-tf-muted" role="img" aria-label={asset.id} />
                )}
              </button>
            ) : (
              <div className="flex flex-col gap-2 border-b border-tf-border pb-3">
                <div className="flex items-center gap-2 text-xs text-tf-muted">
                  <MusicIcon size={14} className="shrink-0" aria-hidden="true" />
                  <span className="truncate font-tf-mono text-tf-base font-bold text-tf-ink">
                    {asset.id}
                  </span>
                </div>
                <audio
                  controls
                  aria-label={`Preview ${asset.id}`}
                  src={previewUrl || undefined}
                  className="w-full"
                />
              </div>
            )}

            {/* Read-only ID */}
            <div className="space-y-1">
              <span className="block text-xs font-semibold text-tf-ink-2">ID</span>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="min-w-0 font-tf-mono text-tf-base font-bold text-tf-ink break-all">
                  {asset.id}
                </span>
                {onRequestRename && (
                  <button
                    type="button"
                    onClick={() => onRequestRename(asset)}
                    className="rounded-[7px] border border-tf-border-strong bg-tf-card px-3.5 py-2 text-tf-sm font-semibold text-tf-ink hover:bg-tf-hover hover:border-tf-input-border transition shrink-0 cursor-pointer"
                  >
                    Rename…
                  </button>
                )}
              </div>
            </div>

            {/* Category */}
            <div className="space-y-1">
              <label
                htmlFor="edit-asset-category"
                className="block text-xs font-semibold text-tf-ink-2"
              >
                Category
              </label>
              <select
                id="edit-asset-category"
                value={category}
                onChange={e => setCategory(e.target.value as AssetCategory)}
                className="w-full rounded-[7px] border border-tf-input-border bg-tf-canvas px-3 py-2 text-tf-sm font-medium text-tf-ink focus:border-tf-focus-ring focus:outline-hidden cursor-pointer"
              >
                {categoryOptions.map(opt => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
              {categoryErrorMessage && (
                <p
                  role="alert"
                  className="flex items-center gap-1.5 text-xs font-medium text-tf-danger-fg pt-0.5"
                >
                  <AlertCircleIcon size={12} className="shrink-0" aria-hidden="true" />
                  <span>{categoryErrorMessage}</span>
                </p>
              )}
            </div>

            <div className="h-px bg-tf-border" />

            {/* File Info & Change File */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <span className="font-tf-mono text-tf-sm font-semibold text-tf-ink-2 tabular-nums">
                  {infoText}
                </span>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept={mediaGroup === 'audio' ? AUDIO_ACCEPT : IMAGE_ACCEPT}
                  onChange={handleFileChange}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="rounded-[7px] border border-tf-border-strong bg-tf-card px-3.5 py-2 text-tf-sm font-semibold text-tf-ink hover:bg-tf-hover hover:border-tf-input-border transition shrink-0 cursor-pointer"
                >
                  Change File
                </button>
              </div>
              {fileError && (
                <p
                  role="alert"
                  className="flex items-center gap-1.5 text-xs font-medium text-tf-danger-fg"
                >
                  <AlertCircleIcon size={12} className="shrink-0" aria-hidden="true" />
                  <span>{fileError}</span>
                </p>
              )}
            </div>
          </div>

          {/* Footer */}
          <div className="flex items-center justify-between border-t border-tf-border-strong bg-tf-sidetab px-[18px] py-3.5 shrink-0">
            <button
              type="button"
              onClick={() => onRequestDelete(asset)}
              className="rounded-[8px] border border-tf-danger-bd bg-tf-danger-bg/60 px-4 py-2 text-tf-sm font-semibold text-tf-danger-fg hover:bg-tf-danger-bg transition cursor-pointer"
            >
              Delete Asset…
            </button>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="rounded-[8px] border border-tf-border-strong bg-tf-card px-4 py-2 text-tf-sm font-semibold text-tf-ink hover:bg-tf-hover hover:border-tf-input-border transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!canSave}
                className="rounded-[8px] bg-tf-apricot px-5 py-2 text-tf-sm font-bold text-tf-apricot-on hover:bg-tf-apricot-hover disabled:opacity-50 disabled:cursor-not-allowed transition cursor-pointer"
              >
                Save Changes
              </button>
            </div>
          </div>
        </form>
      </div>
      {isPreviewZoomed && mediaGroup === 'image' && previewUrl && (
        <ImagePreviewLightbox
          title={asset.id}
          subtitle={infoText}
          src={previewUrl}
          onClose={() => setIsPreviewZoomed(false)}
        />
      )}
    </div>
  );
};
