import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { AssetCategory, AssetRef } from '@vn-engine/shared-types';
import {
  RESERVED_ASSET_WORDS,
  findShadowedSpriteIds,
  parseAssetId,
  validateAssetId,
  type AssetIdError,
} from '@vn-engine/dsl-compiler';
import {
  AUDIO_EXTENSIONS,
  suggestAssetFromFileName,
  type AssetImportContext,
} from '../../core/utils/assetImport';
import {
  AlertCircleIcon,
  AlertTriangleIcon,
  CheckIcon,
  CloseIcon,
  FileTextIcon,
  ImageIcon,
  MusicIcon,
  UploadIcon,
} from '../common/Icons';

export interface AssetImportItem {
  asset: AssetRef;
  file: File;
  mode: 'new' | 'replace';
}

export interface AssetImportDialogProps {
  isOpen: boolean;
  files: ReadonlyArray<File>;
  existingAssets: ReadonlyArray<AssetRef>;
  context?: AssetImportContext;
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
const RESERVED_WORD_SET: ReadonlySet<string> = new Set(RESERVED_ASSET_WORDS);

function extractLowerExt(fileName: string): string {
  const lastDot = fileName.lastIndexOf('.');
  if (lastDot < 0 || lastDot === fileName.length - 1) return '';
  return fileName.slice(lastDot + 1).toLowerCase();
}

function buildInitialRows(
  files: ReadonlyArray<File>,
  context?: AssetImportContext,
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

    const parsed =
      suggestion.category === 'sprite' ? parseAssetId(suggestion.id) : { sprite: suggestion.id };

    return {
      key: `${idx}-${file.name}`,
      file,
      supported: true,
      ext: suggestion.ext,
      isAudio: AUDIO_EXT_SET.has(suggestion.ext),
      category: suggestion.category,
      rawId: suggestion.id,
      sprite: parsed.sprite,
      variant: parsed.variant ?? '',
      needsReview: suggestion.needsReview,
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

function findConflictTarget(
  id: string,
  category: AssetCategory,
  pool: ReadonlyArray<Pick<AssetRef, 'id' | 'category'>>,
): { category: AssetCategory; name: string } | null {
  if (category === 'sprite') {
    const spriteName = parseAssetId(id).sprite;
    const conflict = pool.find(a => a.category !== 'sprite' && a.id === spriteName);
    return conflict ? { category: conflict.category, name: conflict.id } : null;
  }
  const conflict = pool.find(a => a.category === 'sprite' && parseAssetId(a.id).sprite === id);
  return conflict ? { category: 'sprite', name: id } : null;
}

function formatAssetIdError(
  error: AssetIdError,
  id: string,
  category: AssetCategory,
  pool: ReadonlyArray<Pick<AssetRef, 'id' | 'category'>>,
): string {
  switch (error) {
    case 'empty':
      return 'ID is required.';
    case 'invalid_segment':
      return 'Invalid characters (use a-z, 0-9, _).';
    case 'too_many_segments':
      return 'Use at most one dot (sprite.variant).';
    case 'non_sprite_has_variant':
      return 'Only sprites can have a variant.';
    case 'reserved_word': {
      const reservedSeg = id.split('.').find(seg => RESERVED_WORD_SET.has(seg)) ?? id;
      return `'${reservedSeg}' is a reserved word.`;
    }
    case 'sprite_conflict': {
      const target = findConflictTarget(id, category, pool);
      if (target) {
        return `Conflicts with ${target.category} '${target.name}'.`;
      }
      return `Conflicts with existing '${id}'.`;
    }
    case 'duplicate':
      return 'Duplicate ID in this import.';
  }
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
  onImport,
  onClose,
}) => {
  const [rows, setRows] = useState<ImportRowState[]>(() =>
    isOpen ? buildInitialRows(files, context) : [],
  );
  const [hasEdits, setHasEdits] = useState<boolean>(false);
  const [confirmingDiscard, setConfirmingDiscard] = useState<boolean>(false);
  const cancelButtonRef = useRef<HTMLButtonElement>(null);

  const contextSprite = context?.sprite;
  const contextRelativePath = context?.relativePath;

  useEffect(() => {
    if (!isOpen) {
      setHasEdits(false);
      setConfirmingDiscard(false);
      return;
    }
    setRows(
      buildInitialRows(files, {
        ...(contextSprite !== undefined ? { sprite: contextSprite } : {}),
        ...(contextRelativePath !== undefined ? { relativePath: contextRelativePath } : {}),
      }),
    );
    setHasEdits(false);
    setConfirmingDiscard(false);
  }, [isOpen, files, contextSprite, contextRelativePath]);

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
      if (confirmingDiscard) {
        setConfirmingDiscard(false);
      } else {
        handleRequestCloseRef.current();
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen, confirmingDiscard]);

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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-4 select-none"
    >
      <div className="relative flex w-full max-w-4xl max-h-[90vh] flex-col rounded-lg border border-neutral-800 bg-neutral-900 shadow-2xl overflow-hidden font-sans">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-neutral-800 bg-neutral-950 px-5 py-3.5 shrink-0">
          <div className="flex items-center gap-2">
            <UploadIcon size={16} className="text-neutral-400" />
            <h2 id="asset-import-dialog-title" className="text-sm font-semibold text-neutral-100">
              Import Assets
            </h2>
          </div>
          <button
            type="button"
            data-testid="btn-close-asset-import"
            onClick={handleRequestClose}
            aria-label="Close import assets dialog"
            title="Close"
            className="rounded p-1 text-neutral-400 hover:bg-neutral-800 hover:text-white transition"
          >
            <CloseIcon size={16} />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-3">
          {selectedCount > 0 && (
            <div className="flex items-center justify-between rounded-md border border-neutral-800 bg-neutral-950 px-3 py-2 text-xs">
              <span className="font-medium text-neutral-200 tabular-nums">
                {selectedCount} selected
              </span>
              <div className="flex items-center gap-2">
                <span className="text-neutral-400">Category</span>
                <select
                  aria-label="Change category for selected import rows"
                  value=""
                  onChange={e => {
                    const val = e.target.value as AssetCategory | '';
                    if (!val) return;
                    handleBulkCategoryChange(val);
                  }}
                  className="rounded border border-neutral-700 bg-neutral-900 px-2 py-1 text-xs text-neutral-100 focus:border-neutral-500 focus:outline-hidden"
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

          <div className="overflow-x-auto rounded-md border border-neutral-800 bg-neutral-950">
            <table className="w-full border-collapse text-left text-xs">
              <thead className="border-b border-neutral-800 bg-neutral-900/70 text-[11px] uppercase tracking-wider text-neutral-400">
                <tr>
                  <th className="w-8 px-2.5 py-2 text-center">
                    <input
                      type="checkbox"
                      checked={allSelected}
                      onChange={e => handleToggleAll(e.target.checked)}
                      aria-label="Select all import rows"
                      className="accent-neutral-100 cursor-pointer"
                    />
                  </th>
                  <th className="w-10 px-2 py-2">Type</th>
                  <th className="px-2.5 py-2">Source file</th>
                  <th className="w-36 px-2.5 py-2">Category</th>
                  <th className="min-w-[210px] px-2.5 py-2">ID / Sprite · Variant</th>
                  <th className="min-w-[200px] px-2.5 py-2">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-800/80">
                {evaluated.map((item, idx) => {
                  const { row, id, status, message } = item;
                  const fileName = row.file.name;
                  const rowBg =
                    status === 'error'
                      ? 'bg-red-950/20'
                      : status === 'check'
                        ? 'bg-amber-950/15'
                        : status === 'exists' && row.existsAction === 'skip'
                          ? 'opacity-75'
                          : '';

                  return (
                    <tr key={row.key} className={rowBg}>
                      <td className="px-2.5 py-2 text-center align-top">
                        <input
                          type="checkbox"
                          checked={row.selected}
                          onChange={e =>
                            updateRow(idx, r => ({ ...r, selected: e.target.checked }))
                          }
                          aria-label={`Select ${fileName}`}
                          className="mt-1 accent-neutral-100 cursor-pointer"
                        />
                      </td>

                      <td className="px-2 py-2 align-top text-neutral-400">
                        <div className="flex h-7 w-7 items-center justify-center rounded border border-neutral-800 bg-neutral-900">
                          {!row.supported ? (
                            <FileTextIcon size={14} />
                          ) : row.isAudio ? (
                            <MusicIcon size={14} />
                          ) : (
                            <ImageIcon size={14} />
                          )}
                        </div>
                      </td>

                      <td className="px-2.5 py-2 align-top">
                        <span
                          className="block max-w-[180px] truncate pt-1 font-mono text-neutral-200"
                          title={row.file.webkitRelativePath || fileName}
                        >
                          {fileName}
                        </span>
                      </td>

                      <td className="px-2.5 py-2 align-top">
                        <select
                          aria-label={`Category for ${fileName}`}
                          value={row.category}
                          disabled={!row.supported}
                          onChange={e => {
                            const nextCat = e.target.value as AssetCategory;
                            updateRow(idx, r => withRowCategory(r, nextCat));
                            setHasEdits(true);
                          }}
                          className="w-full rounded border border-neutral-800 bg-neutral-900 px-2 py-1 text-xs text-neutral-100 focus:border-neutral-500 focus:outline-hidden disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          {CATEGORY_OPTIONS.map(opt => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </td>

                      <td className="px-2.5 py-2 align-top">
                        {row.category === 'sprite' ? (
                          <div className="flex items-center gap-1.5">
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
                              className="w-full min-w-[80px] rounded border border-neutral-800 bg-neutral-900 px-2 py-1 font-mono text-xs text-neutral-100 placeholder-neutral-500 focus:border-neutral-500 focus:outline-hidden disabled:opacity-50 disabled:cursor-not-allowed"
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
                              className="w-full min-w-[80px] rounded border border-neutral-800 bg-neutral-900 px-2 py-1 font-mono text-xs text-neutral-100 placeholder-neutral-500 focus:border-neutral-500 focus:outline-hidden disabled:opacity-50 disabled:cursor-not-allowed"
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
                            className="w-full rounded border border-neutral-800 bg-neutral-900 px-2 py-1 font-mono text-xs text-neutral-100 placeholder-neutral-500 focus:border-neutral-500 focus:outline-hidden disabled:opacity-50 disabled:cursor-not-allowed"
                          />
                        )}
                      </td>

                      <td className="px-2.5 py-2 align-top">
                        {status === 'ready' && (
                          <span className="inline-flex items-center gap-1 rounded border border-emerald-800/60 bg-emerald-950/60 px-1.5 py-0.5 text-[11px] font-medium text-emerald-300">
                            <CheckIcon size={11} />
                            <span>Ready</span>
                          </span>
                        )}

                        {status === 'check' && (
                          <div className="space-y-1">
                            <span className="inline-flex items-center gap-1 rounded border border-amber-700/60 bg-amber-950/60 px-1.5 py-0.5 text-[11px] font-medium text-amber-300">
                              <AlertTriangleIcon size={11} />
                              <span>Check</span>
                            </span>
                            <p className="text-[11px] text-amber-200/90 leading-snug">{message}</p>
                          </div>
                        )}

                        {status === 'exists' && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="inline-flex items-center gap-1 rounded border border-amber-700/60 bg-amber-950/60 px-1.5 py-0.5 text-[11px] font-medium text-amber-300">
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
                              className="rounded border border-neutral-700 bg-neutral-900 px-1.5 py-0.5 text-[11px] text-neutral-100 focus:border-neutral-500 focus:outline-hidden"
                            >
                              <option value="skip">Skip</option>
                              <option value="replace">Replace file</option>
                            </select>
                          </div>
                        )}

                        {status === 'error' && (
                          <div className="space-y-1">
                            <span className="inline-flex items-center gap-1 rounded border border-red-800/60 bg-red-950/60 px-1.5 py-0.5 text-[11px] font-medium text-red-300">
                              <AlertCircleIcon size={11} />
                              <span>Error</span>
                            </span>
                            <p className="text-[11px] text-red-300 leading-snug">{message}</p>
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
            className="flex items-center justify-between border-t border-amber-800/60 bg-amber-950/40 px-5 py-2.5 text-xs shrink-0"
          >
            <div className="flex items-center gap-2 text-amber-200 font-medium">
              <AlertTriangleIcon size={14} className="text-amber-400 shrink-0" />
              <span>Discard {rows.length} files?</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setConfirmingDiscard(false)}
                className="rounded border border-neutral-700 bg-neutral-800 px-3 py-1 text-xs font-medium text-neutral-200 hover:bg-neutral-700 transition"
              >
                Keep Editing
              </button>
              <button
                type="button"
                onClick={onClose}
                className="rounded bg-red-600 px-3 py-1 text-xs font-semibold text-white hover:bg-red-500 transition"
              >
                Discard
              </button>
            </div>
          </div>
        )}

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-neutral-800 bg-neutral-950/80 px-5 py-3.5 shrink-0">
          <button
            ref={cancelButtonRef}
            type="button"
            onClick={handleRequestClose}
            className="rounded border border-neutral-700 bg-neutral-800 px-3.5 py-1.5 text-xs font-medium text-neutral-300 hover:bg-neutral-700 hover:text-white transition"
          >
            Cancel
          </button>

          <div className="flex items-center gap-3">
            {skippedCount > 0 && (
              <span className="text-xs text-neutral-400 tabular-nums">{skippedCount} skipped</span>
            )}
            <button
              type="button"
              disabled={importCount === 0}
              onClick={handleCommitImport}
              className="rounded bg-neutral-100 px-4 py-1.5 text-xs font-semibold text-neutral-950 hover:bg-neutral-200 disabled:opacity-50 disabled:cursor-not-allowed transition"
            >
              {importButtonLabel}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
