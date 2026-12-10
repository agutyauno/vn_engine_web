import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { AssetCategory, AssetRef } from '@vn-engine/shared-types';
import { findShadowedSpriteIds, parseAssetId, validateAssetId } from '@vn-engine/dsl-compiler';
import {
  AUDIO_EXTENSIONS,
  IMAGE_EXTENSIONS,
  suggestAssetFromFileName,
  type AssetImportContext,
} from '../../core/utils/assetImport';
import { formatAssetIdError } from '../../core/utils/assetIdMessages';
import {
  AlertCircleIcon,
  AlertTriangleIcon,
  CheckIcon,
  CloseIcon,
  FileTextIcon,
  ImageIcon,
  PauseIcon,
  PlayIcon,
  UploadIcon,
} from '../common/Icons';

export interface AssetImportItem {
  asset: AssetRef;
  file: File;
  mode: 'new' | 'replace';
}

export interface AssetImportPrefill {
  id: string;
  category?: AssetCategory;
}

export interface AssetImportDialogProps {
  isOpen: boolean;
  files: ReadonlyArray<File>;
  existingAssets: ReadonlyArray<AssetRef>;
  context?: AssetImportContext;
  prefill?: AssetImportPrefill;
  onImport: (items: ReadonlyArray<AssetImportItem>) => void;
  onClose: () => void;
}

type ExistsResolution = 'skip' | 'replace';
type RowStatus = 'ready' | 'check' | 'exists' | 'error';

interface ImportRowState {
  key: string;
  file: File;
  supported: boolean;
  ext: string;
  isAudio: boolean;
  category: AssetCategory;
  rawId: string;
  sprite: string;
  variant: string;
  needsReview: boolean;
  selected: boolean;
  existsAction: ExistsResolution;
}

interface EvaluatedRow {
  row: ImportRowState;
  id: string;
  status: RowStatus;
  message: string;
  importable: boolean;
  existingAsset?: AssetRef;
}

type MediaGroup = 'image' | 'audio';

interface ImportPreviewLightboxState {
  fileName: string;
  previewUrl: string;
  isSprite: boolean;
  sizeText: string;
}

function categoryMediaGroup(category: AssetCategory): MediaGroup {
  return category === 'bgm' || category === 'sfx' || category === 'voice' ? 'audio' : 'image';
}

const CATEGORY_OPTIONS: ReadonlyArray<{ value: AssetCategory; label: string }> = [
  { value: 'background', label: 'Background' },
  { value: 'sprite', label: 'Sprite' },
  { value: 'bgm', label: 'BGM' },
  { value: 'sfx', label: 'SFX' },
  { value: 'voice', label: 'Voice' },
  { value: 'ui', label: 'UI' },
];

const AUDIO_EXT_SET: ReadonlySet<string> = new Set(AUDIO_EXTENSIONS);
const SUPPORTED_EXT_SET: ReadonlySet<string> = new Set([...IMAGE_EXTENSIONS, ...AUDIO_EXTENSIONS]);

function extractLowerExt(fileName: string): string {
  const lastDot = fileName.lastIndexOf('.');
  if (lastDot < 0 || lastDot === fileName.length - 1) return '';
  return fileName.slice(lastDot + 1).toLowerCase();
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function buildInitialRows(
  files: ReadonlyArray<File>,
  context?: AssetImportContext,
  prefill?: AssetImportPrefill,
): ImportRowState[] {
  return files.map((file, idx) => {
    const relativePath = file.webkitRelativePath || undefined;
    const suggestion = suggestAssetFromFileName(file.name, {
      ...context,
      relativePath,
    });

    if (!suggestion.ok) {
      const ext = suggestion.ext || extractLowerExt(file.name);
      return {
        key: `${idx}-${file.name}`,
        file,
        supported: false,
        ext,
        isAudio: AUDIO_EXT_SET.has(ext),
        category: 'background',
        rawId: '',
        sprite: '',
        variant: '',
        needsReview: false,
        selected: false,
        existsAction: 'skip',
      };
    }

    const isAudio = AUDIO_EXT_SET.has(suggestion.ext);
    const fileGroup: MediaGroup = isAudio ? 'audio' : 'image';
    const rowPrefill = idx === 0 ? prefill : undefined;
    const applyPrefill =
      rowPrefill !== undefined &&
      (rowPrefill.category === undefined || categoryMediaGroup(rowPrefill.category) === fileGroup);

    const category =
      applyPrefill && rowPrefill.category !== undefined ? rowPrefill.category : suggestion.category;
    const id = applyPrefill ? rowPrefill.id : suggestion.id;
    const needsReview = applyPrefill ? false : suggestion.needsReview;
    const parsed = category === 'sprite' ? parseAssetId(id) : { sprite: id };

    return {
      key: `${idx}-${file.name}`,
      file,
      supported: true,
      ext: suggestion.ext,
      isAudio,
      category,
      rawId: id,
      sprite: parsed.sprite,
      variant: parsed.variant ?? '',
      needsReview,
      selected: false,
      existsAction: 'skip',
    };
  });
}

function getRowId(row: ImportRowState): string {
  if (row.category === 'sprite') {
    const sprite = row.sprite.trim();
    const variant = row.variant.trim();
    if (!sprite && !variant) return '';
    if (!sprite) return `.${variant}`;
    return variant ? `${sprite}.${variant}` : sprite;
  }
  return row.rawId.trim();
}

function withRowCategory(row: ImportRowState, nextCategory: AssetCategory): ImportRowState {
  if (!row.supported || row.category === nextCategory) return row;
  const currentId = getRowId(row);
  if (nextCategory === 'sprite') {
    const parsed = parseAssetId(currentId);
    return {
      ...row,
      category: 'sprite',
      sprite: parsed.sprite,
      variant: parsed.variant ?? '',
      rawId: currentId,
    };
  }
  return {
    ...row,
    category: nextCategory,
    rawId: currentId,
  };
}

function evaluateImportRows(
  rows: ReadonlyArray<ImportRowState>,
  existingAssets: ReadonlyArray<AssetRef>,
): EvaluatedRow[] {
  const existingById = new Map(existingAssets.map(a => [a.id, a]));

  // Kiểm tra cú pháp từng dòng và đối chiếu với existingAssets (trùng id do Exists/khác nhóm xử lý).
  const prelim = rows.map(row => {
    if (!row.supported) {
      return {
        row,
        id: '',
        prelimError: null as string | null,
      };
    }

    const id = getRowId(row);
    if (row.category === 'sprite' && row.sprite.trim().length === 0) {
      return {
        row,
        id,
        prelimError: formatAssetIdError('empty', id, row.category, existingAssets),
      };
    }

    const existing = existingById.get(id);
    const fileGroup: MediaGroup = row.isAudio ? 'audio' : 'image';
    if (existing && categoryMediaGroup(existing.category) !== fileGroup) {
      return {
        row,
        id,
        prelimError: `File type does not match existing ${existing.category} '${existing.id}'.`,
      };
    }

    const err = validateAssetId(id, row.category, existingAssets, id);
    return {
      row,
      id,
      prelimError: err ? formatAssetIdError(err, id, row.category, existingAssets) : null,
    };
  });

  // Đếm các id tham gia lượt nhập (bỏ qua dòng lỗi và dòng Exists đang chọn Skip).
  const activeIdCounts = new Map<string, number>();
  const activeBatchAssets: Array<{ idx: number; id: string; category: AssetCategory }> = [];

  prelim.forEach((item, idx) => {
    if (!item.row.supported || item.prelimError !== null) return;
    const existing = existingById.get(item.id);
    if (existing && item.row.existsAction === 'skip') return;
    activeIdCounts.set(item.id, (activeIdCounts.get(item.id) ?? 0) + 1);
    activeBatchAssets.push({
      idx,
      id: item.id,
      category: existing ? existing.category : item.row.category,
    });
  });

  // Gom tập asset kết quả sau khi nhập để phát hiện cảnh báo AC-33 (sprite trần bị che).
  const combinedById = new Map<string, Pick<AssetRef, 'id' | 'category'>>();
  for (const existing of existingAssets) {
    combinedById.set(existing.id, { id: existing.id, category: existing.category });
  }
  for (const item of activeBatchAssets) {
    if ((activeIdCounts.get(item.id) ?? 0) === 1) {
      combinedById.set(item.id, { id: item.id, category: item.category });
    }
  }
  const shadowedSprites = new Set(findShadowedSpriteIds(Array.from(combinedById.values())));

  return prelim.map((item, idx) => {
    const { row, id, prelimError } = item;

    if (!row.supported) {
      const extLabel = row.ext ? `.${row.ext}` : '';
      return {
        row,
        id: '',
        status: 'error',
        message: extLabel ? `Unsupported file type (${extLabel}).` : 'Unsupported file type.',
        importable: false,
      };
    }

    if (prelimError !== null) {
      return {
        row,
        id,
        status: 'error',
        message: prelimError,
        importable: false,
      };
    }

    if ((activeIdCounts.get(id) ?? 0) > 1) {
      return {
        row,
        id,
        status: 'error',
        message: 'Duplicate ID in this import.',
        importable: false,
      };
    }

    const otherBatchAssets = activeBatchAssets.filter(other => other.idx !== idx);
    const batchConflict = validateAssetId(id, row.category, otherBatchAssets, id);
    if (batchConflict === 'sprite_conflict') {
      return {
        row,
        id,
        status: 'error',
        message: formatAssetIdError('sprite_conflict', id, row.category, otherBatchAssets),
        importable: false,
      };
    }

    const existing = existingById.get(id);
    if (existing) {
      return {
        row,
        id,
        status: 'exists',
        message: '',
        importable: row.existsAction === 'replace',
        existingAsset: existing,
      };
    }

    if (row.category === 'sprite') {
      const { sprite, variant } = parseAssetId(id);
      if (shadowedSprites.has(sprite) && (variant === undefined || variant === 'default')) {
        return {
          row,
          id,
          status: 'check',
          message: `${sprite} will not be used because ${sprite}.default takes priority`,
          importable: true,
        };
      }
    }

    if (row.needsReview) {
      return {
        row,
        id,
        status: 'check',
        message: 'Check the suggested ID.',
        importable: true,
      };
    }

    return {
      row,
      id,
      status: 'ready',
      message: '',
      importable: true,
    };
  });
}

/**
 * Bảng duyệt nhập asset hàng loạt (AC-19, AC-20, AC-21, AC-33).
 * Cho phép chỉnh Category, ID / Sprite · Variant, xử lý trùng ID và xác nhận Discard khi đã sửa.
 */
export const AssetImportDialog: React.FC<AssetImportDialogProps> = ({
  isOpen,
  files,
  existingAssets,
  context,
  prefill,
  onImport,
  onClose,
}) => {
  const [rows, setRows] = useState<ImportRowState[]>(() =>
    isOpen ? buildInitialRows(files, context, prefill) : [],
  );
  const [hasEdits, setHasEdits] = useState<boolean>(false);
  const [confirmingDiscard, setConfirmingDiscard] = useState<boolean>(false);
  const [previewUrls, setPreviewUrls] = useState<Record<string, string>>({});
  const [brokenPreviewKeys, setBrokenPreviewKeys] = useState<Set<string>>(() => new Set());
  const [auditioningKey, setAuditioningKey] = useState<string | null>(null);
  const [zoomPreview, setZoomPreview] = useState<ImportPreviewLightboxState | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const cancelButtonRef = useRef<HTMLButtonElement>(null);

  const stopAudioPreview = () => {
    const audio = audioRef.current;
    if (audio) {
      try {
        audio.pause();
        audio.src = '';
      } catch {
        // Ignore media cleanup errors in constrained environments
      }
      audioRef.current = null;
    }
    setAuditioningKey(null);
  };

  useEffect(() => {
    if (!isOpen || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
      setPreviewUrls({});
      setBrokenPreviewKeys(new Set());
      setZoomPreview(null);
      stopAudioPreview();
      return;
    }

    const nextUrls: Record<string, string> = {};
    const created: string[] = [];
    files.forEach((file, idx) => {
      const ext = extractLowerExt(file.name);
      if (!SUPPORTED_EXT_SET.has(ext)) return;
      const url = URL.createObjectURL(file);
      nextUrls[`${idx}-${file.name}`] = url;
      created.push(url);
    });

    setPreviewUrls(nextUrls);
    setBrokenPreviewKeys(new Set());
    setZoomPreview(null);
    stopAudioPreview();

    return () => {
      stopAudioPreview();
      if (typeof URL.revokeObjectURL === 'function') {
        for (const url of created) {
          URL.revokeObjectURL(url);
        }
      }
    };
  }, [isOpen, files]);

  const contextSprite = context?.sprite;
  const contextRelativePath = context?.relativePath;
  const prefillId = prefill?.id;
  const prefillCategory = prefill?.category;

  useEffect(() => {
    if (!isOpen) {
      setHasEdits(false);
      setConfirmingDiscard(false);
      return;
    }
    setRows(
      buildInitialRows(
        files,
        {
          ...(contextSprite !== undefined ? { sprite: contextSprite } : {}),
          ...(contextRelativePath !== undefined ? { relativePath: contextRelativePath } : {}),
        },
        prefillId !== undefined
          ? {
              id: prefillId,
              ...(prefillCategory !== undefined ? { category: prefillCategory } : {}),
            }
          : undefined,
      ),
    );
    setHasEdits(false);
    setConfirmingDiscard(false);
  }, [isOpen, files, contextSprite, contextRelativePath, prefillId, prefillCategory]);

  useEffect(() => {
    if (!isOpen) return;
    cancelButtonRef.current?.focus();
  }, [isOpen]);

  const evaluated = useMemo(() => evaluateImportRows(rows, existingAssets), [rows, existingAssets]);

  const importableRows = useMemo(() => evaluated.filter(item => item.importable), [evaluated]);
  const importCount = importableRows.length;
  const skippedCount = evaluated.length - importCount;
  const selectedCount = rows.filter(r => r.selected).length;
  const allSelected = rows.length > 0 && selectedCount === rows.length;

  const handleRequestClose = () => {
    if (hasEdits) {
      setConfirmingDiscard(true);
      return;
    }
    onClose();
  };

  const handleRequestCloseRef = useRef(handleRequestClose);
  handleRequestCloseRef.current = handleRequestClose;

  useEffect(() => {
    if (!isOpen) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      if (zoomPreview) {
        setZoomPreview(null);
      } else if (confirmingDiscard) {
        setConfirmingDiscard(false);
      } else {
        handleRequestCloseRef.current();
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen, confirmingDiscard, zoomPreview]);

  if (!isOpen) return null;

  const updateRow = (index: number, updater: (row: ImportRowState) => ImportRowState) => {
    setRows(prev => prev.map((row, i) => (i === index ? updater(row) : row)));
  };

  const handleToggleAll = (checked: boolean) => {
    setRows(prev => prev.map(row => ({ ...row, selected: checked })));
  };

  const handleBulkCategoryChange = (nextCategory: AssetCategory) => {
    setRows(prev => prev.map(row => (row.selected ? withRowCategory(row, nextCategory) : row)));
    setHasEdits(true);
  };

  const toggleAudioPreview = (rowKey: string, previewUrl: string | undefined) => {
    if (!previewUrl || typeof Audio === 'undefined') return;
    if (auditioningKey === rowKey) {
      stopAudioPreview();
      return;
    }
    stopAudioPreview();
    const audio = new Audio(previewUrl);
    audioRef.current = audio;
    audio.addEventListener('ended', () => {
      if (audioRef.current === audio) {
        audioRef.current = null;
        setAuditioningKey(null);
      }
    });
    setAuditioningKey(rowKey);
    try {
      const playPromise = audio.play();
      if (playPromise !== undefined) {
        void playPromise.catch(() => {
          if (audioRef.current === audio) {
            audioRef.current = null;
            setAuditioningKey(null);
          }
        });
      }
    } catch {
      audioRef.current = null;
      setAuditioningKey(null);
    }
  };

  const handleCommitImport = () => {
    if (importCount === 0) return;
    const items: AssetImportItem[] = importableRows.map(item => {
      if (item.status === 'exists' && item.existingAsset) {
        return {
          asset: {
            ...item.existingAsset,
            ext: item.row.ext,
            sizeBytes: item.row.file.size,
            storageUrl: '',
          },
          file: item.row.file,
          mode: 'replace',
        };
      }
      return {
        asset: {
          id: item.id,
          category: item.row.category,
          ext: item.row.ext,
          sizeBytes: item.row.file.size,
          storageUrl: '',
        },
        file: item.row.file,
        mode: 'new',
      };
    });
    onImport(items);
  };

  const importButtonLabel = importCount === 1 ? 'Import 1 asset' : `Import ${importCount} assets`;

  return (
    <div
      data-testid="modal-asset-import"
      role="dialog"
      aria-modal="true"
      aria-labelledby="asset-import-dialog-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-tf-backdrop backdrop-blur-[3px] p-4 select-none"
    >
      <div className="relative flex w-full max-w-[1040px] max-h-[85vh] flex-col rounded-[14px] border border-tf-border-strong bg-tf-canvas text-tf-ink shadow-tf-float overflow-hidden font-sans">
        {/* Header */}
        <div
          data-tf-surface="header"
          className="flex items-center justify-between border-b border-tf-header-border bg-tf-header px-[18px] py-[13px] text-tf-header-ink shrink-0"
        >
          <div className="flex items-center gap-2">
            <UploadIcon size={16} className="text-tf-header-muted" />
            <h2
              id="asset-import-dialog-title"
              className="text-tf-lg font-bold leading-snug text-tf-header-ink"
            >
              Import Assets
            </h2>
          </div>
          <button
            type="button"
            data-testid="btn-close-asset-import"
            onClick={handleRequestClose}
            aria-label="Close import assets dialog"
            title="Close"
            className="rounded-[7px] p-1 text-tf-header-muted hover:bg-tf-header-hover hover:text-tf-header-ink transition cursor-pointer"
          >
            <CloseIcon size={16} />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto bg-tf-canvas p-5 space-y-3">
          {selectedCount > 0 && (
            <div className="flex items-center justify-between rounded-[8px] border border-tf-apricot-bd bg-tf-apricot-bg px-3 py-2 text-xs text-tf-apricot-fg">
              <span className="font-semibold text-tf-apricot-fg tabular-nums">
                {selectedCount} selected
              </span>
              <div className="flex items-center gap-2">
                <span className="font-medium text-tf-apricot-fg">Category</span>
                <select
                  aria-label="Change category for selected import rows"
                  value=""
                  onChange={e => {
                    const val = e.target.value as AssetCategory | '';
                    if (!val) return;
                    handleBulkCategoryChange(val);
                  }}
                  className="rounded-[7px] border border-tf-input-border bg-tf-canvas px-2 py-1 text-xs text-tf-ink focus:border-tf-focus-ring focus:outline-hidden cursor-pointer"
                >
                  <option value="">Choose category…</option>
                  {CATEGORY_OPTIONS.map(opt => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          <div className="overflow-x-auto rounded-[10px] border border-tf-border-strong bg-tf-canvas">
            <table className="w-full border-collapse text-left text-tf-sm">
              <thead className="border-b border-tf-border-strong bg-tf-sidetab text-tf-xs font-bold uppercase tracking-wider text-tf-ink-2">
                <tr>
                  <th className="w-8 px-2.5 py-2.5 text-center">
                    <input
                      type="checkbox"
                      checked={allSelected}
                      onChange={e => handleToggleAll(e.target.checked)}
                      aria-label="Select all import rows"
                      className="h-4 w-4 accent-tf-apricot cursor-pointer"
                    />
                  </th>
                  <th className="w-40 px-3 py-2.5">Preview</th>
                  <th className="min-w-[170px] px-3 py-2.5">Source file</th>
                  <th className="w-36 px-3 py-2.5">Category</th>
                  <th className="min-w-[230px] px-3 py-2.5">ID / Sprite · Variant</th>
                  <th className="min-w-[180px] px-3 py-2.5">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-tf-border">
                {evaluated.map((item, idx) => {
                  const { row, id, status, message } = item;
                  const fileName = row.file.name;
                  const previewUrl = previewUrls[row.key];
                  const isBrokenPreview = brokenPreviewKeys.has(row.key);
                  const isAuditioning = auditioningKey === row.key;
                  const sizeText = formatFileSize(row.file.size);
                  const rowBg =
                    status === 'error'
                      ? 'bg-tf-danger-bg/40'
                      : status === 'check'
                        ? 'bg-tf-warning-bg/40'
                        : status === 'exists' && row.existsAction === 'skip'
                          ? 'opacity-75'
                          : '';

                  return (
                    <tr key={row.key} className={rowBg}>
                      <td className="px-2.5 py-3.5 text-center align-middle">
                        <input
                          type="checkbox"
                          checked={row.selected}
                          onChange={e =>
                            updateRow(idx, r => ({ ...r, selected: e.target.checked }))
                          }
                          aria-label={`Select ${fileName}`}
                          className="h-4 w-4 accent-tf-apricot cursor-pointer"
                        />
                      </td>

                      <td className="px-3 py-3.5 align-middle text-tf-muted">
                        <div className="flex h-20 w-36 items-center justify-center overflow-hidden rounded-[8px] border border-tf-border-strong bg-tf-sidetab shrink-0">
                          {!row.supported ? (
                            <FileTextIcon size={24} aria-hidden="true" />
                          ) : row.isAudio ? (
                            <button
                              type="button"
                              aria-label={
                                isAuditioning
                                  ? `Pause preview for ${fileName}`
                                  : `Play preview for ${fileName}`
                              }
                              aria-pressed={isAuditioning}
                              title={isAuditioning ? 'Pause preview' : 'Play preview'}
                              onClick={() => toggleAudioPreview(row.key, previewUrl)}
                              className="flex h-full w-full flex-col items-center justify-center gap-1.5 bg-transparent hover:bg-tf-hover/60 transition cursor-pointer focus:outline-hidden"
                            >
                              <span
                                className={`flex h-9 w-9 items-center justify-center rounded-full border transition ${
                                  isAuditioning
                                    ? 'border-tf-apricot-bd bg-tf-apricot-bg text-tf-apricot-fg'
                                    : 'border-tf-header bg-tf-header text-tf-header-ink'
                                }`}
                              >
                                {isAuditioning ? (
                                  <PauseIcon size={13} aria-hidden="true" />
                                ) : (
                                  <PlayIcon size={13} aria-hidden="true" />
                                )}
                              </span>
                              <span className="font-tf-mono text-tf-xs font-semibold uppercase leading-none text-tf-muted">
                                {row.ext || 'AUD'}
                              </span>
                            </button>
                          ) : previewUrl && !isBrokenPreview ? (
                            <button
                              type="button"
                              aria-label={`Inspect ${fileName}`}
                              title={`Click to view ${fileName}`}
                              onClick={() =>
                                setZoomPreview({
                                  fileName,
                                  previewUrl,
                                  isSprite: row.category === 'sprite',
                                  sizeText,
                                })
                              }
                              className="group relative h-full w-full cursor-pointer overflow-hidden border-none bg-transparent p-0 focus:outline-hidden"
                            >
                              <img
                                src={previewUrl}
                                alt={`Preview ${fileName}`}
                                onError={() =>
                                  setBrokenPreviewKeys(prev => {
                                    const next = new Set(prev);
                                    next.add(row.key);
                                    return next;
                                  })
                                }
                                className={`h-full w-full object-cover transition-transform duration-150 group-hover:scale-[1.03] ${
                                  row.category === 'sprite' ? 'object-top' : ''
                                }`}
                              />
                            </button>
                          ) : (
                            <ImageIcon size={24} aria-hidden="true" />
                          )}
                        </div>
                      </td>

                      <td className="px-3 py-3.5 align-middle">
                        <div className="flex flex-col gap-1">
                          <span
                            className="block max-w-[200px] truncate font-tf-mono text-tf-sm font-semibold text-tf-ink-2"
                            title={row.file.webkitRelativePath || fileName}
                          >
                            {fileName}
                          </span>
                          <span className="font-tf-mono text-tf-xs text-tf-muted tabular-nums">
                            {sizeText}
                          </span>
                        </div>
                      </td>

                      <td className="px-3 py-3.5 align-middle">
                        <select
                          aria-label={`Category for ${fileName}`}
                          value={row.category}
                          disabled={!row.supported}
                          onChange={e => {
                            const nextCat = e.target.value as AssetCategory;
                            updateRow(idx, r => withRowCategory(r, nextCat));
                            setHasEdits(true);
                          }}
                          className="h-9 w-full rounded-[6px] border border-tf-input-border bg-tf-canvas px-2.5 text-tf-sm text-tf-ink focus:border-tf-focus-ring focus:outline-hidden disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                        >
                          {CATEGORY_OPTIONS.map(opt => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </td>

                      <td className="px-3 py-3.5 align-middle">
                        {row.category === 'sprite' ? (
                          <div className="flex items-center gap-2">
                            <input
                              type="text"
                              aria-label={`Sprite name for ${fileName}`}
                              value={row.sprite}
                              disabled={!row.supported}
                              placeholder="sprite"
                              onChange={e => {
                                const val = e.target.value;
                                updateRow(idx, r => ({
                                  ...r,
                                  sprite: val,
                                  needsReview: false,
                                }));
                                setHasEdits(true);
                              }}
                              className="h-9 w-full min-w-[95px] rounded-[6px] border border-tf-input-border bg-tf-canvas px-2.5 font-tf-mono text-tf-sm text-tf-ink placeholder-tf-muted focus:border-tf-focus-ring focus:outline-hidden disabled:opacity-50 disabled:cursor-not-allowed"
                            />
                            <input
                              type="text"
                              aria-label={`Variant name for ${fileName}`}
                              value={row.variant}
                              disabled={!row.supported}
                              placeholder="(none)"
                              onChange={e => {
                                const val = e.target.value;
                                updateRow(idx, r => ({
                                  ...r,
                                  variant: val,
                                  needsReview: false,
                                }));
                                setHasEdits(true);
                              }}
                              className="h-9 w-full min-w-[95px] rounded-[6px] border border-tf-input-border bg-tf-canvas px-2.5 font-tf-mono text-tf-sm text-tf-ink placeholder-tf-muted focus:border-tf-focus-ring focus:outline-hidden disabled:opacity-50 disabled:cursor-not-allowed"
                            />
                          </div>
                        ) : (
                          <input
                            type="text"
                            aria-label={`Asset ID for ${fileName}`}
                            value={row.rawId}
                            disabled={!row.supported}
                            placeholder="asset_id"
                            onChange={e => {
                              const val = e.target.value;
                              updateRow(idx, r => ({
                                ...r,
                                rawId: val,
                                needsReview: false,
                              }));
                              setHasEdits(true);
                            }}
                            className="h-9 w-full rounded-[6px] border border-tf-input-border bg-tf-canvas px-2.5 font-tf-mono text-tf-sm text-tf-ink placeholder-tf-muted focus:border-tf-focus-ring focus:outline-hidden disabled:opacity-50 disabled:cursor-not-allowed"
                          />
                        )}
                      </td>

                      <td className="px-3 py-3.5 align-middle">
                        {status === 'ready' && (
                          <span className="inline-flex items-center gap-1 rounded-[5px] border border-tf-asset-bg-bd bg-tf-asset-bg-tint px-1.5 py-0.5 text-[11px] font-semibold text-tf-asset-bg-fg">
                            <CheckIcon size={11} />
                            <span>Ready</span>
                          </span>
                        )}

                        {status === 'check' && (
                          <div className="space-y-1">
                            <span className="inline-flex items-center gap-1 rounded-[5px] border border-tf-warning-bd bg-tf-warning-bg px-1.5 py-0.5 text-[11px] font-semibold text-tf-warning-fg">
                              <AlertTriangleIcon size={11} />
                              <span>Check</span>
                            </span>
                            <p className="text-[11px] font-medium text-tf-warning-fg leading-snug">
                              {message}
                            </p>
                          </div>
                        )}

                        {status === 'exists' && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="inline-flex items-center gap-1 rounded-[5px] border border-tf-warning-bd bg-tf-warning-bg px-1.5 py-0.5 text-[11px] font-semibold text-tf-warning-fg">
                              <AlertTriangleIcon size={11} />
                              <span>Exists</span>
                            </span>
                            <select
                              aria-label={`Resolution for ${id}`}
                              value={row.existsAction}
                              onChange={e => {
                                const val = e.target.value as ExistsResolution;
                                updateRow(idx, r => ({ ...r, existsAction: val }));
                                setHasEdits(true);
                              }}
                              className="rounded-[6px] border border-tf-input-border bg-tf-canvas px-1.5 py-0.5 text-[11px] text-tf-ink focus:border-tf-focus-ring focus:outline-hidden cursor-pointer"
                            >
                              <option value="skip">Skip</option>
                              <option value="replace">Replace file</option>
                            </select>
                          </div>
                        )}

                        {status === 'error' && (
                          <div className="space-y-1">
                            <span className="inline-flex items-center gap-1 rounded-[5px] border border-tf-danger-bd bg-tf-danger-bg px-1.5 py-0.5 text-[11px] font-semibold text-tf-danger-fg">
                              <AlertCircleIcon size={11} />
                              <span>Error</span>
                            </span>
                            <p className="text-[11px] font-medium text-tf-danger-fg leading-snug">
                              {message}
                            </p>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Discard Confirmation Bar */}
        {confirmingDiscard && (
          <div
            role="alert"
            className="flex items-center justify-between border-t border-tf-warning-bd bg-tf-warning-bg px-5 py-2.5 text-xs shrink-0"
          >
            <div className="flex items-center gap-2 text-tf-warning-fg font-semibold">
              <AlertTriangleIcon size={14} className="text-tf-warning-fg shrink-0" />
              <span>Discard {rows.length} files?</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setConfirmingDiscard(false)}
                className="rounded-[7px] border border-tf-border-strong bg-tf-card px-3 py-1 text-xs font-semibold text-tf-ink-2 hover:bg-tf-hover transition cursor-pointer"
              >
                Keep Editing
              </button>
              <button
                type="button"
                onClick={onClose}
                className="rounded-[7px] bg-tf-danger px-3 py-1 text-xs font-semibold text-tf-danger-on hover:bg-tf-danger-fg transition cursor-pointer"
              >
                Discard
              </button>
            </div>
          </div>
        )}

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-tf-border-strong bg-tf-sidetab px-[18px] py-3 shrink-0">
          <button
            ref={cancelButtonRef}
            type="button"
            onClick={handleRequestClose}
            className="rounded-[7px] border border-tf-border-strong bg-tf-card px-3.5 py-1.5 text-xs font-semibold text-tf-ink-2 hover:bg-tf-hover hover:text-tf-ink transition cursor-pointer"
          >
            Cancel
          </button>

          <div className="flex items-center gap-3">
            {skippedCount > 0 && (
              <span className="text-xs text-tf-muted tabular-nums">{skippedCount} skipped</span>
            )}
            <button
              type="button"
              disabled={importCount === 0}
              onClick={handleCommitImport}
              className="rounded-[7px] bg-tf-apricot px-4 py-1.5 text-xs font-semibold text-tf-apricot-on hover:bg-tf-apricot-hover disabled:opacity-50 disabled:cursor-not-allowed transition cursor-pointer"
            >
              {importButtonLabel}
            </button>
          </div>
        </div>
      </div>

      {zoomPreview && (
        <div
          data-testid="modal-import-preview-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label={`Preview ${zoomPreview.fileName}`}
          onClick={e => {
            e.stopPropagation();
            setZoomPreview(null);
          }}
          className="fixed inset-0 z-[60] flex items-center justify-center bg-tf-backdrop backdrop-blur-[3px] p-6 select-none"
        >
          <div
            onClick={e => e.stopPropagation()}
            className="relative flex flex-col items-center max-w-4xl max-h-[90vh] rounded-[14px] border border-tf-border-strong bg-tf-canvas text-tf-ink shadow-tf-float overflow-hidden"
          >
            <div
              data-tf-surface="header"
              className="flex w-full items-center justify-between gap-3 px-[18px] py-[13px] bg-tf-header text-tf-header-ink border-b border-tf-header-border"
            >
              <div className="flex items-center gap-2 min-w-0">
                <span className="font-tf-mono text-tf-sm font-bold truncate">
                  {zoomPreview.fileName}
                </span>
                <span className="font-tf-mono text-tf-xs text-tf-header-muted shrink-0 tabular-nums">
                  {zoomPreview.sizeText}
                </span>
              </div>
              <button
                type="button"
                data-testid="btn-close-import-preview"
                aria-label="Close import image preview"
                title="Close"
                onClick={() => setZoomPreview(null)}
                className="rounded-[7px] p-1 text-tf-header-muted hover:bg-tf-header-hover hover:text-tf-header-ink transition cursor-pointer"
              >
                <CloseIcon size={16} aria-hidden="true" />
              </button>
            </div>
            <div className="flex w-full items-center justify-center bg-tf-sidetab p-4 max-h-[80vh] overflow-auto">
              <img
                src={zoomPreview.previewUrl}
                alt={zoomPreview.fileName}
                className="max-h-[75vh] max-w-full object-contain rounded-[8px]"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
