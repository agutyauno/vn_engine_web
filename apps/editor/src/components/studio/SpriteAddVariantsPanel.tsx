import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { AssetRef } from '@vn-engine/shared-types';
import { parseAssetId, validateAssetId } from '@vn-engine/dsl-compiler';
import { IMAGE_EXTENSIONS, suggestAssetFromFileName } from '../../core/utils/assetImport';
import { extractLowerExt, formatFileSize } from '../../core/utils/assetEditHelpers';
import { formatAssetIdError } from '../../core/utils/assetIdMessages';
import { AlertCircleIcon, AlertTriangleIcon, CloseIcon, ImageIcon } from '../common/Icons';

export interface AddedSpriteVariantItem {
  asset: AssetRef;
  file: File;
}

export interface SpriteAddVariantsPanelProps {
  sprite: string;
  files: ReadonlyArray<File>;
  existingAssets: ReadonlyArray<AssetRef>;
  onSubmit: (items: ReadonlyArray<AddedSpriteVariantItem>) => void;
  onCancel: () => void;
  onEmpty: () => void;
}

interface VariantDraftRow {
  key: string;
  file: File;
  ext: string;
  isValidImage: boolean;
  variant: string;
}

interface EvaluatedVariantRow {
  row: VariantDraftRow;
  trimmedVariant: string;
  targetId: string;
  error: string | null;
}

const IMAGE_EXT_SET: ReadonlySet<string> = new Set(IMAGE_EXTENSIONS);
const NON_IMAGE_ERROR = 'Only image files can be added as sprite variants.';

function buildVariantRows(files: ReadonlyArray<File>, sprite: string): VariantDraftRow[] {
  return files.map((file, idx) => {
    const ext = extractLowerExt(file.name);
    if (!IMAGE_EXT_SET.has(ext)) {
      return {
        key: `${idx}-${file.name}`,
        file,
        ext,
        isValidImage: false,
        variant: '',
      };
    }

    const suggestion = suggestAssetFromFileName(file.name, { sprite });
    const suggestedVariant = suggestion.ok
      ? (parseAssetId(suggestion.id).variant ?? 'default')
      : 'default';

    return {
      key: `${idx}-${file.name}`,
      file,
      ext: suggestion.ok ? suggestion.ext : ext,
      isValidImage: true,
      variant: suggestedVariant,
    };
  });
}

function evaluateVariantRows(
  rows: ReadonlyArray<VariantDraftRow>,
  sprite: string,
  existingAssets: ReadonlyArray<AssetRef>,
): EvaluatedVariantRow[] {
  const prelim = rows.map(row => {
    if (!row.isValidImage) {
      return {
        row,
        trimmedVariant: '',
        targetId: '',
        prelimError: NON_IMAGE_ERROR,
      };
    }

    const trimmedVariant = row.variant.trim();
    if (trimmedVariant.length === 0) {
      return {
        row,
        trimmedVariant,
        targetId: '',
        prelimError: 'Variant name is required.',
      };
    }

    if (trimmedVariant.includes('.')) {
      return {
        row,
        trimmedVariant,
        targetId: `${sprite}.${trimmedVariant}`,
        prelimError: 'Variant names cannot contain a dot.',
      };
    }

    const targetId = `${sprite}.${trimmedVariant}`;
    const err = validateAssetId(targetId, 'sprite', existingAssets);
    if (err !== null) {
      return {
        row,
        trimmedVariant,
        targetId,
        prelimError:
          err === 'duplicate'
            ? `'${targetId}' already exists.`
            : formatAssetIdError(err, targetId, 'sprite', existingAssets),
      };
    }

    return {
      row,
      trimmedVariant,
      targetId,
      prelimError: null as string | null,
    };
  });

  const batchCounts = new Map<string, number>();
  for (const item of prelim) {
    if (item.prelimError === null && item.targetId.length > 0) {
      batchCounts.set(item.targetId, (batchCounts.get(item.targetId) ?? 0) + 1);
    }
  }

  return prelim.map(item => {
    if (item.prelimError !== null) {
      return {
        row: item.row,
        trimmedVariant: item.trimmedVariant,
        targetId: item.targetId,
        error: item.prelimError,
      };
    }
    if ((batchCounts.get(item.targetId) ?? 0) > 1) {
      return {
        row: item.row,
        trimmedVariant: item.trimmedVariant,
        targetId: item.targetId,
        error: 'Duplicate variant name in this batch.',
      };
    }
    return {
      row: item.row,
      trimmedVariant: item.trimmedVariant,
      targetId: item.targetId,
      error: null,
    };
  });
}

/**
 * Khay thêm nhiều biến thể ảnh trực tiếp bên trong `EditCharacterModal` (AC-04).
 * Không dùng `<form>` lồng nhau và chặn `Enter` để không gửi nhầm form `Save Changes` cha.
 */
export const SpriteAddVariantsPanel: React.FC<SpriteAddVariantsPanelProps> = ({
  sprite,
  files,
  existingAssets,
  onSubmit,
  onCancel,
  onEmpty,
}) => {
  const [rows, setRows] = useState<VariantDraftRow[]>(() => buildVariantRows(files, sprite));
  const [previewUrlsByKey, setPreviewUrlsByKey] = useState<Record<string, string>>({});
  const [brokenPreviewKeys, setBrokenPreviewKeys] = useState<Set<string>>(() => new Set());

  const prevInitRef = useRef<{ files: ReadonlyArray<File>; sprite: string }>({ files, sprite });
  const objectUrlMapRef = useRef<Map<File, string>>(new Map());

  useEffect(() => {
    if (prevInitRef.current.files === files && prevInitRef.current.sprite === sprite) {
      return;
    }
    prevInitRef.current = { files, sprite };
    setRows(buildVariantRows(files, sprite));
    setBrokenPreviewKeys(new Set());
  }, [files, sprite]);

  useEffect(() => {
    const activeFiles = new Set<File>();
    for (const row of rows) {
      if (row.isValidImage) {
        activeFiles.add(row.file);
      }
    }

    for (const [file, url] of objectUrlMapRef.current.entries()) {
      if (!activeFiles.has(file)) {
        if (typeof URL.revokeObjectURL === 'function' && url.startsWith('blob:')) {
          URL.revokeObjectURL(url);
        }
        objectUrlMapRef.current.delete(file);
      }
    }

    const nextUrls: Record<string, string> = {};
    if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
      for (const row of rows) {
        if (!row.isValidImage) continue;
        let url = objectUrlMapRef.current.get(row.file);
        if (!url) {
          url = URL.createObjectURL(row.file);
          objectUrlMapRef.current.set(row.file, url);
        }
        nextUrls[row.key] = url;
      }
    }
    setPreviewUrlsByKey(nextUrls);
  }, [rows]);

  useEffect(() => {
    const urlMap = objectUrlMapRef.current;
    return () => {
      for (const url of urlMap.values()) {
        if (typeof URL.revokeObjectURL === 'function' && url.startsWith('blob:')) {
          URL.revokeObjectURL(url);
        }
      }
      urlMap.clear();
    };
  }, []);

  const evaluatedRows = useMemo(
    () => evaluateVariantRows(rows, sprite, existingAssets),
    [rows, sprite, existingAssets],
  );

  const hasBareSprite = useMemo(
    () => existingAssets.some(a => a.category === 'sprite' && a.id === sprite),
    [existingAssets, sprite],
  );

  const existingHasDefault = useMemo(
    () => existingAssets.some(a => a.category === 'sprite' && a.id === `${sprite}.default`),
    [existingAssets, sprite],
  );

  const showsAc33Warning = useMemo(
    () =>
      hasBareSprite &&
      !existingHasDefault &&
      evaluatedRows.some(r => r.row.isValidImage && r.trimmedVariant === 'default'),
    [hasBareSprite, existingHasDefault, evaluatedRows],
  );

  const hasErrors = evaluatedRows.some(r => r.error !== null);
  const canSubmit = rows.length > 0 && !hasErrors;

  const handleVariantChange = (rowKey: string, nextVariant: string) => {
    setRows(prev => prev.map(row => (row.key === rowKey ? { ...row, variant: nextVariant } : row)));
  };

  const handleRemoveRow = (rowKey: string) => {
    const nextRows = rows.filter(row => row.key !== rowKey);
    if (nextRows.length === 0) {
      setRows([]);
      onEmpty();
      return;
    }
    setRows(nextRows);
  };

  const handleSubmitClick = () => {
    if (!canSubmit) return;
    const items: AddedSpriteVariantItem[] = evaluatedRows.map(entry => ({
      asset: {
        id: entry.targetId,
        category: 'sprite',
        ext: entry.row.ext,
        storageUrl: '',
        sizeBytes: entry.row.file.size,
      },
      file: entry.row.file,
    }));
    onSubmit(items);
  };

  return (
    <div
      data-testid="sprite-add-variants-panel"
      className="rounded-[10px] border border-tf-border-strong bg-tf-sidetab p-3 space-y-2.5"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-tf-sm font-semibold text-tf-ink-2">
          {`Add variants to ${sprite}`}
        </span>
        <span className="font-tf-mono text-tf-xs text-tf-muted tabular-nums">
          {`${rows.length} ${rows.length === 1 ? 'file' : 'files'}`}
        </span>
      </div>

      {showsAc33Warning && (
        <div
          role="status"
          className="flex items-start gap-2 rounded-[8px] border border-tf-warning-bd bg-tf-warning-bg px-3 py-2 text-tf-sm text-tf-warning-fg"
        >
          <AlertTriangleIcon
            size={13}
            className="mt-0.5 shrink-0 text-tf-warning-fg"
            aria-hidden="true"
          />
          <span>{`${sprite} will not be used because ${sprite}.default takes priority`}</span>
        </div>
      )}

      <div className="space-y-2 max-h-60 overflow-y-auto pr-0.5">
        {evaluatedRows.map(entry => {
          const { row, targetId, error } = entry;
          const previewUrl = previewUrlsByKey[row.key];
          const isBroken = brokenPreviewKeys.has(row.key);
          const showImg = row.isValidImage && Boolean(previewUrl) && !isBroken;

          return (
            <div
              key={row.key}
              className={`rounded-[8px] border p-2.5 space-y-2 ${
                error ? 'border-tf-danger-bd bg-tf-danger-bg/40' : 'border-tf-border bg-tf-canvas'
              }`}
            >
              <div className="flex items-center gap-2.5">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-[6px] border border-tf-border bg-tf-sidetab">
                  {showImg ? (
                    <img
                      src={previewUrl}
                      alt={row.file.name}
                      onError={() =>
                        setBrokenPreviewKeys(prev => {
                          const next = new Set(prev);
                          next.add(row.key);
                          return next;
                        })
                      }
                      className="h-full w-full object-contain"
                    />
                  ) : (
                    <ImageIcon size={18} className="text-tf-muted" aria-hidden="true" />
                  )}
                </div>

                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className="truncate font-tf-mono text-tf-sm font-semibold text-tf-ink"
                      title={row.file.name}
                    >
                      {row.file.name}
                    </span>
                    <span className="shrink-0 font-tf-mono text-tf-xs text-tf-muted tabular-nums">
                      {formatFileSize(row.file.size)}
                    </span>
                  </div>

                  {row.isValidImage && (
                    <div className="flex items-center gap-1.5">
                      <span className="shrink-0 font-tf-mono text-tf-xs text-tf-muted">
                        {`${sprite}.`}
                      </span>
                      <input
                        type="text"
                        aria-label={`Variant name for ${row.file.name}`}
                        value={row.variant}
                        autoComplete="off"
                        onChange={e => handleVariantChange(row.key, e.target.value)}
                        onKeyDown={e => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            e.stopPropagation();
                          }
                        }}
                        className="w-full min-w-0 rounded-[6px] border border-tf-input-border bg-tf-canvas px-2.5 py-1 font-tf-mono text-tf-sm text-tf-ink placeholder-tf-muted focus:border-tf-focus-ring focus:outline-hidden"
                      />
                    </div>
                  )}

                  {error ? (
                    <p
                      role="alert"
                      className="flex items-center gap-1.5 text-tf-xs font-medium text-tf-danger-fg"
                    >
                      <AlertCircleIcon size={12} className="shrink-0" aria-hidden="true" />
                      <span>{error}</span>
                    </p>
                  ) : (
                    <p className="font-tf-mono text-tf-xs text-tf-muted">{`ID: ${targetId}`}</p>
                  )}
                </div>

                <button
                  type="button"
                  aria-label={`Remove ${row.file.name}`}
                  title={`Remove ${row.file.name}`}
                  onClick={() => handleRemoveRow(row.key)}
                  className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] border border-tf-border-strong bg-tf-card text-tf-ink-2 hover:bg-tf-hover hover:text-tf-ink transition cursor-pointer"
                >
                  <CloseIcon size={13} aria-hidden="true" />
                </button>
              </div>
            </div>
          );
        })}
      </div>

      <div className="flex items-center justify-end gap-2 pt-0.5">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-[7px] border border-tf-border-strong bg-tf-card px-3.5 py-1.5 text-tf-sm font-semibold text-tf-ink-2 hover:bg-tf-hover hover:text-tf-ink transition cursor-pointer"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={!canSubmit}
          onClick={handleSubmitClick}
          className="rounded-[7px] bg-tf-apricot px-4 py-1.5 text-tf-sm font-bold text-tf-apricot-on hover:bg-tf-apricot-hover disabled:opacity-50 disabled:cursor-not-allowed transition cursor-pointer"
        >
          {`Add ${rows.length} variant${rows.length === 1 ? '' : 's'}`}
        </button>
      </div>
    </div>
  );
};
