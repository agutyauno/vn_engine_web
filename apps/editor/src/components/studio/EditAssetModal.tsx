import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { AssetCategory, AssetRef } from '@vn-engine/shared-types';
import { validateAssetId } from '@vn-engine/dsl-compiler';
import { AUDIO_EXTENSIONS, IMAGE_EXTENSIONS } from '../../core/utils/assetImport';
import { formatAssetIdError } from '../../core/utils/assetIdMessages';
import { AlertCircleIcon, CloseIcon, ImageIcon, MusicIcon } from '../common/Icons';

export interface EditAssetModalProps {
  asset: AssetRef;
  existingAssets: ReadonlyArray<AssetRef>;
  hasNestedModalOpen?: boolean;
  onSave: (asset: AssetRef, file?: File) => void;
  onRequestRename?: (asset: AssetRef) => void;
  onRequestDelete: (asset: AssetRef) => void;
  onClose: () => void;
}

type MediaGroup = 'image' | 'audio';

interface PendingFileReplacement {
  file: File;
  ext: string;
}

const IMAGE_CATEGORIES: ReadonlyArray<{ value: AssetCategory; label: string }> = [
  { value: 'background', label: 'Background' },
  { value: 'sprite', label: 'Sprite' },
  { value: 'ui', label: 'UI' },
];

const AUDIO_CATEGORIES: ReadonlyArray<{ value: AssetCategory; label: string }> = [
  { value: 'bgm', label: 'BGM' },
  { value: 'sfx', label: 'SFX' },
  { value: 'voice', label: 'Voice' },
];

const IMAGE_EXT_SET: ReadonlySet<string> = new Set(IMAGE_EXTENSIONS);
const AUDIO_EXT_SET: ReadonlySet<string> = new Set(AUDIO_EXTENSIONS);

const IMAGE_ACCEPT = IMAGE_EXTENSIONS.map(ext => `.${ext}`).join(',');
const AUDIO_ACCEPT = AUDIO_EXTENSIONS.map(ext => `.${ext}`).join(',');

function getMediaGroup(category: AssetCategory): MediaGroup {
  return category === 'bgm' || category === 'sfx' || category === 'voice' ? 'audio' : 'image';
}

function extractLowerExt(fileName: string): string {
  const lastDot = fileName.lastIndexOf('.');
  if (lastDot < 0 || lastDot === fileName.length - 1) return '';
  return fileName.slice(lastDot + 1).toLowerCase();
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1048576) {
    return `${Math.round(bytes / 1024)} KB`;
  }
  return `${(bytes / 1048576).toFixed(1)} MB`;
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

  const fileInputRef = useRef<HTMLInputElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    setCategory(asset.category);
    setPendingFile(null);
    setFileError(null);
    setDimensions(null);
    setPreviewUrl(asset.storageUrl);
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
        onCloseRef.current();
      }
    };
    document.addEventListener('keydown', handleDocKeyDown);
    return () => {
      document.removeEventListener('keydown', handleDocKeyDown);
    };
  }, [hasNestedModalOpen]);

  const mediaGroup = getMediaGroup(asset.category);
  const categoryOptions = mediaGroup === 'audio' ? AUDIO_CATEGORIES : IMAGE_CATEGORIES;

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

    const ext = extractLowerExt(file.name);
    const isImage = IMAGE_EXT_SET.has(ext);
    const isAudio = AUDIO_EXT_SET.has(ext);

    if (!isImage && !isAudio) {
      setPendingFile(null);
      setFileError(ext ? `Unsupported file type (.${ext}).` : 'Unsupported file type.');
      return;
    }

    const fileGroup: MediaGroup = isAudio ? 'audio' : 'image';
    if (fileGroup !== mediaGroup) {
      setPendingFile(null);
      setFileError(`File type does not match ${category}.`);
      return;
    }

    setFileError(null);
    setDimensions(null);
    setPendingFile({ file, ext });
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

  const displayExt = (pendingFile ? pendingFile.ext : asset.ext).toUpperCase();
  const displaySize = formatFileSize(pendingFile ? pendingFile.file.size : asset.sizeBytes);
  const infoText =
    mediaGroup === 'image' && dimensions
      ? `${displayExt} · ${displaySize} · ${dimensions.width}×${dimensions.height}`
      : `${displayExt} · ${displaySize}`;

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
          onClose();
        }
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-4 select-none"
    >
      <div
        onClick={e => e.stopPropagation()}
        className="relative flex w-full max-w-md max-h-[90vh] flex-col rounded-lg border border-neutral-800 bg-neutral-900 shadow-2xl overflow-hidden font-sans"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-neutral-800 bg-neutral-950 px-5 py-3.5 shrink-0">
          <h2
            id="edit-asset-modal-title"
            className="truncate pr-3 text-sm font-semibold text-neutral-100"
          >
            {`Edit Asset · ${asset.id}`}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close edit asset dialog"
            title="Close"
            className="rounded p-1 text-neutral-400 hover:bg-neutral-800 hover:text-white transition shrink-0"
          >
            <CloseIcon size={16} aria-hidden="true" />
          </button>
        </div>

        {/* Form Body + Footer */}
        <form onSubmit={handleSubmit} className="flex flex-1 flex-col min-h-0 overflow-hidden">
          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            {/* Preview */}
            {mediaGroup === 'image' ? (
              <div className="flex items-center justify-center min-h-[140px] max-h-56 rounded-md border border-neutral-800 bg-neutral-950 overflow-hidden p-2">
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
                    className="max-h-52 max-w-full object-contain rounded"
                  />
                ) : (
                  <ImageIcon
                    size={28}
                    className="text-neutral-500"
                    role="img"
                    aria-label={asset.id}
                  />
                )}
              </div>
            ) : (
              <div className="flex flex-col gap-2 rounded-md border border-neutral-800 bg-neutral-950 p-3">
                <div className="flex items-center gap-2 text-xs text-neutral-400">
                  <MusicIcon size={14} className="shrink-0" aria-hidden="true" />
                  <span className="truncate font-mono text-neutral-200">{asset.id}</span>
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
              <span className="block text-xs font-medium text-neutral-400">ID</span>
              <div className="flex items-center gap-2">
                <div className="min-w-0 flex-1 rounded border border-neutral-800 bg-neutral-950 px-3 py-2 font-mono text-xs text-neutral-200 truncate">
                  {asset.id}
                </div>
                {onRequestRename && (
                  <button
                    type="button"
                    onClick={() => onRequestRename(asset)}
                    className="rounded border border-neutral-700 bg-neutral-800 px-3 py-2 text-xs font-medium text-neutral-200 hover:bg-neutral-700 hover:text-white transition shrink-0"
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
                className="block text-xs font-medium text-neutral-300"
              >
                Category
              </label>
              <select
                id="edit-asset-category"
                value={category}
                onChange={e => setCategory(e.target.value as AssetCategory)}
                className="w-full rounded border border-neutral-800 bg-neutral-950 px-3 py-2 text-xs text-neutral-100 focus:border-neutral-500 focus:outline-hidden cursor-pointer"
              >
                {categoryOptions.map(opt => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
              {categoryErrorMessage && (
                <p role="alert" className="flex items-center gap-1.5 text-xs text-red-400 pt-0.5">
                  <AlertCircleIcon size={12} className="shrink-0" aria-hidden="true" />
                  <span>{categoryErrorMessage}</span>
                </p>
              )}
            </div>

            {/* File Info & Change File */}
            <div className="space-y-2 border-t border-neutral-800 pt-3">
              <div className="flex items-center justify-between gap-3">
                <span className="font-mono text-xs font-medium text-neutral-300 tabular-nums">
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
                  className="rounded border border-neutral-700 bg-neutral-800 px-3 py-1.5 text-xs font-medium text-neutral-200 hover:bg-neutral-700 hover:text-white transition shrink-0"
                >
                  Change File
                </button>
              </div>
              {fileError && (
                <p role="alert" className="flex items-center gap-1.5 text-xs text-red-400">
                  <AlertCircleIcon size={12} className="shrink-0" aria-hidden="true" />
                  <span>{fileError}</span>
                </p>
              )}
            </div>
          </div>

          {/* Footer */}
          <div className="flex items-center justify-between border-t border-neutral-800 bg-neutral-950/80 px-5 py-3.5 shrink-0">
            <button
              type="button"
              onClick={() => onRequestDelete(asset)}
              className="rounded px-3 py-1.5 text-xs font-medium text-red-400 hover:bg-red-950/50 hover:text-red-300 transition"
            >
              Delete Asset…
            </button>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded border border-neutral-700 bg-neutral-800 px-3.5 py-1.5 text-xs font-medium text-neutral-300 hover:bg-neutral-700 hover:text-white transition"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!canSave}
                className="rounded bg-neutral-100 px-4 py-1.5 text-xs font-semibold text-neutral-950 hover:bg-neutral-200 disabled:opacity-50 disabled:cursor-not-allowed transition"
              >
                Save Changes
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
