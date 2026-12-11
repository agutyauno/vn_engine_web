import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { AssetCategory, AssetRef, Project } from '@vn-engine/shared-types';
import {
  findShadowedSpriteIds,
  parseAssetId,
  resolveDefaultSpriteId,
  validateAssetId,
} from '@vn-engine/dsl-compiler';
import type { AssetUsageIndex } from '../../core/services/assetUsage';
import {
  IMAGE_ACCEPT,
  IMAGE_CATEGORIES,
  formatAssetInfoLine,
  validateReplacementFile,
  type PendingFileReplacement,
} from '../../core/utils/assetEditHelpers';
import { formatAssetIdError } from '../../core/utils/assetIdMessages';
import { generateDslSnippet } from '../../core/utils/dslSnippetGenerator';
import { AlertCircleIcon, AlertTriangleIcon, CloseIcon, ImageIcon } from '../common/Icons';
import { ImagePreviewLightbox } from './ImagePreviewLightbox';

export interface SpriteVariantChange {
  asset: AssetRef;
  file?: File;
}

export interface EditCharacterModalProps {
  sprite: string;
  initialVariantId?: string;
  project: Project;
  assetUsage: AssetUsageIndex | null;
  onSave: (changes: ReadonlyArray<SpriteVariantChange>) => void;
  onRequestRenameSprite: (sprite: string, selectedVariantId: string) => void;
  onRequestRenameVariant: (id: string) => void;
  onRequestDeleteAsset: (id: string) => void;
  onRequestDeleteSprite: (sprite: string) => void;
  onRequestAddVariants: (sprite: string) => void;
  hasNestedModalOpen?: boolean;
  onClose: () => void;
}

interface SpriteVariantEntry {
  asset: AssetRef;
  label: string;
  isShadowed: boolean;
}

interface VariantPendingState {
  category?: AssetCategory;
  pendingFile?: PendingFileReplacement;
  fileError?: string | null;
}

function buildSpriteVariantEntries(
  sprite: string,
  assets: ReadonlyArray<AssetRef>,
): {
  variants: SpriteVariantEntry[];
  defaultVariantId: string | null;
  isShadowedSprite: boolean;
} {
  const spriteAssets = assets.filter(
    a => a.category === 'sprite' && parseAssetId(a.id).sprite === sprite,
  );
  if (spriteAssets.length === 0) {
    return { variants: [], defaultVariantId: null, isShadowedSprite: false };
  }

  const defaultVariantId =
    resolveDefaultSpriteId(sprite, spriteAssets) ?? spriteAssets[0]?.id ?? null;
  const isShadowedSprite = findShadowedSpriteIds(spriteAssets).includes(sprite);

  const variants: SpriteVariantEntry[] = spriteAssets.map(asset => {
    const { variant } = parseAssetId(asset.id);
    const isShadowed = variant === undefined && isShadowedSprite;
    let label: string;
    if (variant === 'default') {
      label = 'default';
    } else if (variant === undefined) {
      label = isShadowed ? asset.id : 'default';
    } else {
      label = variant;
    }
    return { asset, label, isShadowed };
  });

  variants.sort((a, b) => {
    if (a.asset.id === defaultVariantId && b.asset.id !== defaultVariantId) return -1;
    if (b.asset.id === defaultVariantId && a.asset.id !== defaultVariantId) return 1;
    return a.label.localeCompare(b.label);
  });

  return { variants, defaultVariantId, isShadowedSprite };
}

/**
 * Modal chỉnh sửa mọi biểu cảm của một sprite (AC-22, AC-23, AC-33, AC-34).
 */
export const EditCharacterModal: React.FC<EditCharacterModalProps> = ({
  sprite,
  initialVariantId,
  project,
  assetUsage: _assetUsage,
  onSave,
  onRequestRenameSprite,
  onRequestRenameVariant,
  onRequestDeleteAsset,
  onRequestDeleteSprite,
  onRequestAddVariants,
  hasNestedModalOpen = false,
  onClose,
}) => {
  const { variants, defaultVariantId, isShadowedSprite } = useMemo(
    () => buildSpriteVariantEntries(sprite, project.assets),
    [sprite, project.assets],
  );

  const [selectedId, setSelectedId] = useState<string | null>(() => {
    if (initialVariantId && variants.some(v => v.asset.id === initialVariantId)) {
      return initialVariantId;
    }
    return defaultVariantId;
  });

  const [pendingById, setPendingById] = useState<Record<string, VariantPendingState>>({});
  const [dimensionsById, setDimensionsById] = useState<
    Record<string, { width: number; height: number } | null>
  >({});
  const [previewUrlsById, setPreviewUrlsById] = useState<Record<string, string>>({});
  const [isPreviewZoomed, setIsPreviewZoomed] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const objectUrlMapRef = useRef<Map<File, string>>(new Map());
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const prevInitKeyRef = useRef(`${sprite}\0${initialVariantId ?? ''}`);

  // Reset local edits when opening for another sprite or explicit initial variant.
  useEffect(() => {
    const nextKey = `${sprite}\0${initialVariantId ?? ''}`;
    if (prevInitKeyRef.current === nextKey) return;
    prevInitKeyRef.current = nextKey;
    const nextSelected =
      initialVariantId && variants.some(v => v.asset.id === initialVariantId)
        ? initialVariantId
        : defaultVariantId;
    setSelectedId(nextSelected);
    setPendingById({});
    setDimensionsById({});
    setIsPreviewZoomed(false);
  }, [sprite, initialVariantId, variants, defaultVariantId]);

  // Drop stale pending edits and dimensions when a variant is removed externally.
  useEffect(() => {
    const existingIds = new Set(variants.map(v => v.asset.id));
    setPendingById(prev => {
      const keys = Object.keys(prev);
      if (keys.every(k => existingIds.has(k))) return prev;
      const next: Record<string, VariantPendingState> = {};
      for (const key of keys) {
        const entry = prev[key];
        if (existingIds.has(key) && entry) {
          next[key] = entry;
        }
      }
      return next;
    });
    setDimensionsById(prev => {
      const keys = Object.keys(prev);
      if (keys.every(k => existingIds.has(k))) return prev;
      const next: Record<string, { width: number; height: number } | null> = {};
      for (const key of keys) {
        const entry = prev[key];
        if (existingIds.has(key) && entry !== undefined) {
          next[key] = entry;
        }
      }
      return next;
    });
  }, [variants]);

  // Manage blob object URLs for pending replacement files without leaking across renders.
  useEffect(() => {
    const activeFilesById = new Map<string, File>();
    const activeFiles = new Set<File>();
    for (const [id, entry] of Object.entries(pendingById)) {
      if (entry.pendingFile) {
        activeFilesById.set(id, entry.pendingFile.file);
        activeFiles.add(entry.pendingFile.file);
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
    if (typeof URL.createObjectURL === 'function') {
      for (const [id, file] of activeFilesById.entries()) {
        let url = objectUrlMapRef.current.get(file);
        if (!url) {
          url = URL.createObjectURL(file);
          objectUrlMapRef.current.set(file, url);
        }
        nextUrls[id] = url;
      }
    }
    setPreviewUrlsById(nextUrls);
  }, [pendingById]);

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

  const effectiveSelectedId = useMemo(() => {
    if (selectedId && variants.some(v => v.asset.id === selectedId)) {
      return selectedId;
    }
    return defaultVariantId;
  }, [selectedId, variants, defaultVariantId]);

  const activeVariant = useMemo(
    () => variants.find(v => v.asset.id === effectiveSelectedId) ?? null,
    [variants, effectiveSelectedId],
  );

  const variantEvaluations = useMemo(() => {
    const map = new Map<
      string,
      {
        effectiveCategory: AssetCategory;
        categoryError: string | null;
        fileError: string | null;
        pendingFile: PendingFileReplacement | undefined;
        hasChange: boolean;
        hasError: boolean;
      }
    >();

    for (const v of variants) {
      const pending = pendingById[v.asset.id];
      const effectiveCategory = pending?.category ?? v.asset.category;
      let categoryError: string | null = null;
      if (effectiveCategory !== v.asset.category) {
        const err = validateAssetId(v.asset.id, effectiveCategory, project.assets, v.asset.id);
        if (err !== null) {
          const otherAssets = project.assets.filter(a => a.id !== v.asset.id);
          categoryError = formatAssetIdError(err, v.asset.id, effectiveCategory, otherAssets);
        }
      }

      const fileError = pending?.fileError ?? null;
      const pendingFile = pending?.pendingFile;
      const hasChange = effectiveCategory !== v.asset.category || pendingFile !== undefined;
      const hasError = categoryError !== null || fileError !== null;

      map.set(v.asset.id, {
        effectiveCategory,
        categoryError,
        fileError,
        pendingFile,
        hasChange,
        hasError,
      });
    }

    return map;
  }, [variants, pendingById, project.assets]);

  const hasAnyChange = useMemo(() => {
    for (const evalItem of variantEvaluations.values()) {
      if (evalItem.hasChange) return true;
    }
    return false;
  }, [variantEvaluations]);

  const hasAnyError = useMemo(() => {
    for (const evalItem of variantEvaluations.values()) {
      if (evalItem.hasError) return true;
    }
    return false;
  }, [variantEvaluations]);

  const canSave = hasAnyChange && !hasAnyError;

  const activeEval = activeVariant ? variantEvaluations.get(activeVariant.asset.id) : undefined;
  const activeAsset = activeVariant?.asset ?? null;

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
    if (!file || !activeAsset || !activeEval) return;

    const result = validateReplacementFile(file, 'image', activeEval.effectiveCategory);
    if (!result.ok) {
      setPendingById(prev => ({
        ...prev,
        [activeAsset.id]: {
          ...prev[activeAsset.id],
          pendingFile: undefined,
          fileError: result.error,
        },
      }));
      return;
    }

    setDimensionsById(prev => ({ ...prev, [activeAsset.id]: null }));
    setPendingById(prev => ({
      ...prev,
      [activeAsset.id]: {
        ...prev[activeAsset.id],
        pendingFile: { file: result.file, ext: result.ext },
        fileError: null,
      },
    }));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSave) return;

    const changes: SpriteVariantChange[] = [];
    for (const v of variants) {
      const evalItem = variantEvaluations.get(v.asset.id);
      if (!evalItem || !evalItem.hasChange) continue;

      if (evalItem.pendingFile) {
        changes.push({
          asset: {
            ...v.asset,
            category: evalItem.effectiveCategory,
            ext: evalItem.pendingFile.ext,
            sizeBytes: evalItem.pendingFile.file.size,
            version: (v.asset.version ?? 1) + 1,
          },
          file: evalItem.pendingFile.file,
        });
      } else {
        changes.push({
          asset: {
            ...v.asset,
            category: evalItem.effectiveCategory,
          },
        });
      }
    }

    onSave(changes);
    onClose();
  };

  const shadowWarning = `${sprite} will not be used because ${sprite}.default takes priority`;
  const activePreviewUrl = activeAsset
    ? (previewUrlsById[activeAsset.id] ?? activeAsset.storageUrl)
    : '';
  const activeDimensions = activeAsset ? (dimensionsById[activeAsset.id] ?? null) : null;
  const activeInfoText =
    activeAsset && activeEval
      ? formatAssetInfoLine(
          activeEval.pendingFile ? activeEval.pendingFile.ext : activeAsset.ext,
          activeEval.pendingFile ? activeEval.pendingFile.file.size : activeAsset.sizeBytes,
          'image',
          activeDimensions,
        )
      : '';
  const activeSnippet =
    activeVariant && !activeVariant.isShadowed
      ? generateDslSnippet({ id: activeVariant.asset.id, category: activeVariant.asset.category })
      : null;

  return (
    <div
      data-testid="modal-sprite-edit"
      role="dialog"
      aria-modal="true"
      aria-labelledby="edit-character-modal-title"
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
        className="relative flex w-full max-w-[680px] max-h-[90vh] flex-col rounded-[14px] border border-tf-border-strong bg-tf-canvas text-tf-ink shadow-tf-float overflow-hidden font-sans"
      >
        {/* Header */}
        <div
          data-tf-surface="header"
          className="flex items-center justify-between border-b border-tf-header-border bg-tf-header px-[18px] py-[13px] text-tf-header-ink shrink-0"
        >
          <h2
            id="edit-character-modal-title"
            className="truncate pr-3 text-tf-lg font-bold leading-snug text-tf-header-ink"
          >
            {`Edit Sprite · ${sprite}`}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close edit sprite dialog"
            title="Close"
            className="inline-flex h-8 w-8 items-center justify-center rounded-[7px] text-tf-header-muted hover:bg-tf-header-hover hover:text-tf-header-ink transition shrink-0 cursor-pointer"
          >
            <CloseIcon size={16} aria-hidden="true" />
          </button>
        </div>

        {/* Form Body + Footer */}
        <form onSubmit={handleSubmit} className="flex flex-1 flex-col min-h-0 overflow-hidden">
          <div className="flex-1 overflow-y-auto bg-tf-canvas p-5 space-y-4">
            {/* Sprite header row */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <span className="block text-xs font-semibold text-tf-ink-2">Sprite</span>
                <span className="block truncate font-tf-mono text-tf-base font-bold text-tf-ink">
                  {sprite}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => onRequestRenameSprite(sprite, activeAsset?.id ?? '')}
                  className="rounded-[7px] border border-tf-border-strong bg-tf-card px-3.5 py-2 text-tf-sm font-semibold text-tf-ink hover:bg-tf-hover hover:border-tf-input-border transition cursor-pointer"
                >
                  Rename sprite…
                </button>
                <button
                  type="button"
                  onClick={() => onRequestAddVariants(sprite)}
                  className="rounded-[7px] border border-tf-border-strong bg-tf-card px-3.5 py-2 text-tf-sm font-semibold text-tf-ink hover:bg-tf-hover hover:border-tf-input-border transition cursor-pointer"
                >
                  + Add variants…
                </button>
              </div>
            </div>

            {/* Variants row */}
            <div className="space-y-2">
              <span className="block text-xs font-semibold text-tf-ink-2">
                {`Variants (${variants.length})`}
              </span>
              <div className="flex flex-wrap gap-1.5">
                {variants.map(v => {
                  const isSelected = v.asset.id === activeAsset?.id;
                  const evalItem = variantEvaluations.get(v.asset.id);
                  const hasVariantIssue = evalItem?.hasError ?? false;
                  return (
                    <button
                      key={v.asset.id}
                      type="button"
                      aria-pressed={isSelected}
                      title={v.isShadowed ? shadowWarning : undefined}
                      onClick={() => {
                        setIsPreviewZoomed(false);
                        setSelectedId(v.asset.id);
                      }}
                      className={`inline-flex items-center gap-1.5 rounded-[7px] border px-3 py-1.5 font-mono text-tf-sm transition cursor-pointer ${
                        isSelected
                          ? 'border-tf-apricot-bd bg-tf-apricot-bg font-bold text-tf-apricot-fg'
                          : hasVariantIssue
                            ? 'border-tf-danger-bd bg-tf-danger-bg font-medium text-tf-danger-fg hover:border-tf-danger'
                            : v.isShadowed
                              ? 'border-tf-warning-bd bg-tf-warning-bg font-medium text-tf-warning-fg hover:border-tf-warning'
                              : 'border-tf-border-strong bg-tf-sidetab font-medium text-tf-ink hover:border-tf-input-border hover:bg-tf-hover'
                      }`}
                    >
                      {v.isShadowed && (
                        <AlertTriangleIcon
                          size={11}
                          className="shrink-0 text-tf-warning-fg"
                          aria-hidden="true"
                        />
                      )}
                      <span>{v.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* AC-33 Shadow Callout */}
            {isShadowedSprite && (
              <div
                role="status"
                className="space-y-2 rounded-[10px] border border-tf-warning-bd bg-tf-warning-bg p-3 text-xs text-tf-warning-fg"
              >
                <div className="flex items-start gap-2">
                  <AlertTriangleIcon
                    size={14}
                    className="mt-0.5 shrink-0 text-tf-warning-fg"
                    aria-hidden="true"
                  />
                  <span>{shadowWarning}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2 pl-5">
                  <button
                    type="button"
                    onClick={() => onRequestDeleteAsset(sprite)}
                    className="rounded-[7px] border border-tf-warning-bd bg-tf-canvas px-3 py-1.5 text-tf-xs font-semibold text-tf-warning-fg hover:bg-tf-hover transition cursor-pointer"
                  >
                    {`Delete ${sprite}…`}
                  </button>
                  <button
                    type="button"
                    onClick={() => onRequestDeleteAsset(`${sprite}.default`)}
                    className="rounded-[7px] border border-tf-warning-bd bg-tf-canvas px-3 py-1.5 text-tf-xs font-semibold text-tf-warning-fg hover:bg-tf-hover transition cursor-pointer"
                  >
                    {`Delete ${sprite}.default…`}
                  </button>
                </div>
              </div>
            )}

            <div className="h-px bg-tf-border" />

            {/* Selected Variant Details */}
            {activeAsset && activeEval ? (
              <div className="space-y-4">
                {/* Horizontal portrait + Variant ID & DSL Snippet */}
                <div className="flex items-center gap-3.5">
                  <button
                    type="button"
                    aria-label={`Preview ${activeAsset.id}`}
                    title={activePreviewUrl ? 'Click to preview image' : undefined}
                    disabled={!activePreviewUrl}
                    onClick={() => {
                      if (activePreviewUrl) setIsPreviewZoomed(true);
                    }}
                    className="flex h-[120px] w-[104px] shrink-0 items-center justify-center rounded-[8px] border border-tf-border bg-tf-sidetab p-1.5 overflow-hidden transition-colors hover:border-tf-apricot disabled:hover:border-tf-border cursor-pointer disabled:cursor-default"
                  >
                    {activePreviewUrl ? (
                      <img
                        src={activePreviewUrl}
                        alt={activeAsset.id}
                        onLoad={e => {
                          const { naturalWidth, naturalHeight } = e.currentTarget;
                          if (naturalWidth > 0 && naturalHeight > 0) {
                            setDimensionsById(prev => ({
                              ...prev,
                              [activeAsset.id]: { width: naturalWidth, height: naturalHeight },
                            }));
                          }
                        }}
                        className="max-h-full max-w-full object-contain rounded"
                      />
                    ) : (
                      <ImageIcon
                        size={28}
                        className="text-tf-muted"
                        role="img"
                        aria-label={activeAsset.id}
                      />
                    )}
                  </button>

                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="min-w-0 font-tf-mono text-tf-base font-bold text-tf-ink break-all">
                        {activeAsset.id}
                      </span>
                      <button
                        type="button"
                        onClick={() => onRequestRenameVariant(activeAsset.id)}
                        className="rounded-[7px] border border-tf-border-strong bg-tf-card px-3.5 py-2 text-tf-sm font-semibold text-tf-ink hover:bg-tf-hover hover:border-tf-input-border transition shrink-0 cursor-pointer"
                      >
                        Rename variant…
                      </button>
                    </div>
                    {activeSnippet && (
                      <div className="font-tf-mono text-tf-xs text-tf-muted break-all">
                        {activeSnippet}
                      </div>
                    )}
                  </div>
                </div>

                {/* Category */}
                <div className="space-y-1">
                  <label
                    htmlFor="edit-character-variant-category"
                    className="block text-xs font-semibold text-tf-ink-2"
                  >
                    Category
                  </label>
                  <select
                    id="edit-character-variant-category"
                    value={activeEval.effectiveCategory}
                    onChange={e => {
                      const nextCategory = e.target.value as AssetCategory;
                      setPendingById(prev => ({
                        ...prev,
                        [activeAsset.id]: {
                          ...prev[activeAsset.id],
                          category: nextCategory,
                        },
                      }));
                    }}
                    className="w-full rounded-[7px] border border-tf-input-border bg-tf-canvas px-3 py-2 text-tf-sm font-medium text-tf-ink focus:border-tf-focus-ring focus:outline-hidden cursor-pointer"
                  >
                    {IMAGE_CATEGORIES.map(opt => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  {activeEval.categoryError && (
                    <p
                      role="alert"
                      className="flex items-center gap-1.5 text-xs font-medium text-tf-danger-fg pt-0.5"
                    >
                      <AlertCircleIcon size={12} className="shrink-0" aria-hidden="true" />
                      <span>{activeEval.categoryError}</span>
                    </p>
                  )}
                </div>

                <div className="h-px bg-tf-border" />

                {/* Info Line, Change File, Delete Variant */}
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2.5">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <span className="font-tf-mono text-tf-sm font-medium text-tf-ink-2 tabular-nums">
                        {activeInfoText}
                      </span>
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept={IMAGE_ACCEPT}
                        onChange={handleFileChange}
                        className="hidden"
                      />
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="rounded-[7px] border border-tf-border-strong bg-tf-card px-3.5 py-2 text-tf-sm font-semibold text-tf-ink hover:bg-tf-hover hover:border-tf-input-border transition cursor-pointer"
                      >
                        Change File
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => onRequestDeleteAsset(activeAsset.id)}
                      className="rounded-[7px] border border-tf-danger-bd bg-tf-danger-bg/60 px-3.5 py-2 text-tf-sm font-semibold text-tf-danger-fg hover:bg-tf-danger-bg transition shrink-0 cursor-pointer"
                    >
                      Delete variant…
                    </button>
                  </div>
                  {activeEval.fileError && (
                    <p
                      role="alert"
                      className="flex items-center gap-1.5 text-xs font-medium text-tf-danger-fg"
                    >
                      <AlertCircleIcon size={12} className="shrink-0" aria-hidden="true" />
                      <span>{activeEval.fileError}</span>
                    </p>
                  )}
                </div>
              </div>
            ) : (
              <div className="rounded-[10px] border border-tf-border bg-tf-sidetab p-4 text-center text-xs text-tf-muted">
                No variants remain for this sprite.
              </div>
            )}
          </div>

          {/* Footer */}
          <div className="flex items-center justify-between border-t border-tf-border-strong bg-tf-sidetab px-[18px] py-3.5 shrink-0">
            <button
              type="button"
              onClick={() => onRequestDeleteSprite(sprite)}
              className="rounded-[8px] border border-tf-danger-bd bg-tf-danger-bg/60 px-4 py-2 text-tf-sm font-semibold text-tf-danger-fg hover:bg-tf-danger-bg transition cursor-pointer"
            >
              Delete Sprite…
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
      {isPreviewZoomed && activeAsset && activePreviewUrl && (
        <ImagePreviewLightbox
          title={activeAsset.id}
          subtitle={activeInfoText}
          src={activePreviewUrl}
          onClose={() => setIsPreviewZoomed(false)}
        />
      )}
    </div>
  );
};
