import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { AssetCategory, AssetRef, Project } from '@vn-engine/shared-types';
import {
  findShadowedSpriteIds,
  parseAssetId,
  resolveDefaultSpriteId,
  validateAssetId,
} from '@vn-engine/dsl-compiler';
import type { AssetUsageIndex } from '../../core/services/assetUsage';
import type { RenameAssetResult } from '../../core/stores/projectStore';
import {
  IMAGE_ACCEPT,
  IMAGE_CATEGORIES,
  formatAssetInfoLine,
  validateReplacementFile,
  type PendingFileReplacement,
} from '../../core/utils/assetEditHelpers';
import { formatAssetIdError } from '../../core/utils/assetIdMessages';
import {
  computeShadowedWarnings,
  formatExactRefsSummary,
  formatRefLine,
  formatRenameResultError,
  getInitialRenameValue,
  getRenameImpactSummary,
  getRenameInputLabel,
  getRenamePool,
  resolveRenameNewId,
  validateRenameInput,
  type RenameImpactSummary,
} from '../../core/utils/assetRenameHelpers';
import { generateDslSnippet } from '../../core/utils/dslSnippetGenerator';
import { formatTitleAssetRoles } from '../../core/utils/titleSettings';
import {
  AlertCircleIcon,
  AlertTriangleIcon,
  CloseIcon,
  ImageIcon,
  InfoIcon,
} from '../common/Icons';
import { ImagePreviewLightbox } from './ImagePreviewLightbox';
import { SpriteAddVariantsPanel, type AddedSpriteVariantItem } from './SpriteAddVariantsPanel';

export interface SpriteVariantChange {
  asset: AssetRef;
  file?: File;
}

export interface EditCharacterModalProps {
  sprite: string;
  initialVariantId?: string;
  project: Project;
  assetUsage: AssetUsageIndex | null;
  assetUsageStale?: boolean;
  onSave: (changes: ReadonlyArray<SpriteVariantChange>) => void;
  onRenameAsset?: (oldId: string, newId: string) => Promise<RenameAssetResult>;
  onRenameSprite?: (oldName: string, newName: string) => Promise<RenameAssetResult>;
  onRequestRenameSprite?: (sprite: string, selectedVariantId: string) => void;
  onRequestRenameVariant?: (id: string) => void;
  onRequestDeleteAsset: (id: string) => void;
  onRequestDeleteSprite: (sprite: string) => void;
  onAddVariants?: (items: ReadonlyArray<AddedSpriteVariantItem>) => void;
  onRequestAddVariants?: (sprite: string) => void;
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

interface InlineRenameState {
  mode: 'sprite' | 'variant';
  targetId: string;
  value: string;
  isSubmitting: boolean;
  submitError: string | null;
}

function remapRecordKeys<T>(
  record: Record<string, T>,
  idMap: ReadonlyMap<string, string>,
): Record<string, T> {
  const keys = Object.keys(record);
  if (keys.length === 0) return record;
  let changed = false;
  const next: Record<string, T> = {};
  for (const key of keys) {
    const entry = record[key];
    if (entry === undefined) continue;
    const mapped = idMap.get(key) ?? key;
    if (mapped !== key) changed = true;
    next[mapped] = entry;
  }
  return changed ? next : record;
}

function filterOrRemapRecord<T>(
  prev: Record<string, T>,
  existingIds: ReadonlySet<string>,
  idMap: ReadonlyMap<string, string> | undefined,
  pendingTargets: Set<string>,
): Record<string, T> {
  const keys = Object.keys(prev);
  if (keys.length === 0) return prev;
  let changed = false;
  const next: Record<string, T> = {};
  for (const key of keys) {
    const entry = prev[key];
    if (entry === undefined) continue;
    if (existingIds.has(key)) {
      next[key] = entry;
      pendingTargets.delete(key);
      continue;
    }
    const mapped = idMap?.get(key);
    if (mapped && existingIds.has(mapped)) {
      next[mapped] = entry;
      pendingTargets.delete(mapped);
      changed = true;
      continue;
    }
    if (mapped || pendingTargets.has(key)) {
      next[key] = entry;
      continue;
    }
    changed = true;
  }
  return changed ? next : prev;
}

interface InlineRenamePanelProps {
  mode: 'sprite' | 'variant';
  value: string;
  validationError: string | null;
  submitError: string | null;
  isIndexStale: boolean;
  ac33Warnings: string[];
  impact: RenameImpactSummary;
  project: Project;
  canApply: boolean;
  onChange: (nextValue: string) => void;
  onApply: () => void;
  onCancel: () => void;
}

const InlineRenamePanel: React.FC<InlineRenamePanelProps> = ({
  mode,
  value,
  validationError,
  submitError,
  isIndexStale,
  ac33Warnings,
  impact,
  project,
  canApply,
  onChange,
  onApply,
  onCancel,
}) => {
  const inputId = `edit-character-inline-rename-${mode}`;
  return (
    <div className="rounded-[10px] border border-tf-border-strong bg-tf-sidetab p-3 space-y-2.5">
      {isIndexStale && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-[8px] border border-tf-warning-bd bg-tf-warning-bg px-3 py-2 text-tf-sm text-tf-warning-fg"
        >
          <AlertTriangleIcon size={14} className="shrink-0 text-tf-warning-fg" aria-hidden="true" />
          <span>Fix syntax errors before renaming.</span>
        </div>
      )}

      <div className="space-y-1.5">
        <label htmlFor={inputId} className="block text-tf-sm font-semibold text-tf-ink-2">
          {getRenameInputLabel(mode)}
        </label>
        <input
          id={inputId}
          type="text"
          value={value}
          autoComplete="off"
          onChange={e => onChange(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter') {
              e.preventDefault();
              e.stopPropagation();
              if (canApply) {
                onApply();
              }
            } else if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              onCancel();
            }
          }}
          className="w-full rounded-[7px] border border-tf-input-border bg-tf-canvas px-3 py-2 font-mono text-tf-sm text-tf-ink placeholder-tf-muted focus:border-tf-focus-ring focus:outline-hidden"
        />
        {validationError && (
          <p
            role="alert"
            className="flex items-center gap-1.5 text-tf-sm font-medium text-tf-danger-fg"
          >
            <AlertCircleIcon size={12} className="shrink-0" aria-hidden="true" />
            <span>{validationError}</span>
          </p>
        )}
        {submitError && (
          <p
            role="alert"
            className="flex items-center gap-1.5 text-tf-sm font-medium text-tf-danger-fg"
          >
            <AlertCircleIcon size={12} className="shrink-0" aria-hidden="true" />
            <span>{submitError}</span>
          </p>
        )}
      </div>

      {ac33Warnings.map(msg => (
        <div
          key={msg}
          className="flex items-start gap-2 rounded-[8px] border border-tf-warning-bd bg-tf-warning-bg px-3 py-2 text-tf-sm text-tf-warning-fg"
        >
          <AlertTriangleIcon
            size={13}
            className="mt-0.5 shrink-0 text-tf-warning-fg"
            aria-hidden="true"
          />
          <span>{msg}</span>
        </div>
      ))}

      {impact.titleRoles.length > 0 && (
        <div className="flex items-center gap-2 rounded-[8px] border border-tf-border bg-tf-canvas px-3 py-2 text-tf-sm text-tf-ink-2">
          <InfoIcon size={13} className="shrink-0 text-tf-muted" aria-hidden="true" />
          <span>{`Title screen: ${formatTitleAssetRoles(impact.titleRoles)}`}</span>
        </div>
      )}

      <div className="space-y-1">
        <p className="text-tf-sm font-medium text-tf-ink-2">
          {formatExactRefsSummary(impact.exactRefs.length, impact.uniqueFileCount)}
        </p>
        {impact.exactRefs.length > 0 && (
          <div className="max-h-24 overflow-y-auto rounded-[8px] border border-tf-border bg-tf-canvas p-1.5 space-y-1">
            {impact.exactRefs.map((ref, idx) => (
              <div
                key={`${ref.loc?.fileId ?? 'f'}-${ref.loc?.line ?? 0}-${ref.loc?.col ?? 0}-${idx}`}
                className="rounded border border-tf-border bg-tf-sidetab px-2 py-1 font-mono text-tf-sm text-tf-ink-2"
              >
                {formatRefLine(project, ref)}
              </div>
            ))}
          </div>
        )}
      </div>

      {impact.differentlyResolvedRefs.length > 0 && (
        <div className="space-y-1">
          <p className="text-tf-sm font-semibold text-tf-warning-fg">
            {`Will resolve differently (${impact.differentlyResolvedRefs.length})`}
          </p>
          <div className="max-h-20 overflow-y-auto rounded-[8px] border border-tf-border bg-tf-canvas p-1.5 space-y-1">
            {impact.differentlyResolvedRefs.map((ref, idx) => (
              <div
                key={`${ref.loc?.fileId ?? 'f'}-${ref.loc?.line ?? 0}-${ref.loc?.col ?? 0}-${idx}`}
                className="rounded border border-tf-border bg-tf-sidetab px-2 py-1 font-mono text-tf-sm text-tf-muted"
              >
                {formatRefLine(project, ref)}
              </div>
            ))}
          </div>
        </div>
      )}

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
          disabled={!canApply}
          onClick={onApply}
          className="rounded-[7px] bg-tf-apricot px-4 py-1.5 text-tf-sm font-bold text-tf-apricot-on hover:bg-tf-apricot-hover disabled:opacity-50 disabled:cursor-not-allowed transition cursor-pointer"
        >
          Apply
        </button>
      </div>
    </div>
  );
};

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
 * Modal chỉnh sửa mọi biểu cảm của một sprite (AC-03, AC-22, AC-23, AC-33, AC-34).
 */
export const EditCharacterModal: React.FC<EditCharacterModalProps> = ({
  sprite,
  initialVariantId,
  project,
  assetUsage,
  assetUsageStale = false,
  onSave,
  onRenameAsset,
  onRenameSprite,
  onRequestRenameSprite,
  onRequestRenameVariant,
  onRequestDeleteAsset,
  onRequestDeleteSprite,
  onAddVariants,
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
  const [inlineRename, setInlineRename] = useState<InlineRenameState | null>(null);
  const [addVariantFiles, setAddVariantFiles] = useState<File[] | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const addVariantsInputRef = useRef<HTMLInputElement>(null);
  const objectUrlMapRef = useRef<Map<File, string>>(new Map());
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const initKey = `${sprite}\0${initialVariantId ?? ''}`;
  const latestInitKeyRef = useRef(initKey);
  latestInitKeyRef.current = initKey;
  const toleratedInitKeysRef = useRef<Set<string>>(new Set([initKey]));
  const staleSpriteInitKeyRef = useRef<string | null>(null);
  const pendingRenameRef = useRef<{
    reqId: number;
    idMap: Map<string, string>;
    toleratedKeys: Set<string>;
  } | null>(null);
  const pendingTargetsRef = useRef<Set<string>>(new Set());
  const renameRequestIdRef = useRef(0);
  const latestVariantIdsRef = useRef<Set<string>>(new Set());
  latestVariantIdsRef.current = new Set(variants.map(v => v.asset.id));
  const pendingByIdRef = useRef(pendingById);
  pendingByIdRef.current = pendingById;
  const dimensionsByIdRef = useRef(dimensionsById);
  dimensionsByIdRef.current = dimensionsById;

  // Reset local edits when opening for another sprite or explicit initial variant.
  useEffect(() => {
    const nextKey = `${sprite}\0${initialVariantId ?? ''}`;
    if (
      staleSpriteInitKeyRef.current !== null &&
      nextKey !== staleSpriteInitKeyRef.current &&
      (toleratedInitKeysRef.current.has(nextKey) ||
        pendingRenameRef.current?.toleratedKeys.has(nextKey))
    ) {
      toleratedInitKeysRef.current.delete(staleSpriteInitKeyRef.current);
      staleSpriteInitKeyRef.current = null;
    }
    if (toleratedInitKeysRef.current.has(nextKey)) return;
    if (pendingRenameRef.current?.toleratedKeys.has(nextKey)) {
      toleratedInitKeysRef.current.add(nextKey);
      return;
    }
    toleratedInitKeysRef.current = new Set([nextKey]);
    staleSpriteInitKeyRef.current = null;
    pendingRenameRef.current = null;
    pendingTargetsRef.current.clear();
    renameRequestIdRef.current += 1;
    const nextSelected =
      initialVariantId && variants.some(v => v.asset.id === initialVariantId)
        ? initialVariantId
        : defaultVariantId;
    setSelectedId(nextSelected);
    setPendingById({});
    setDimensionsById({});
    setIsPreviewZoomed(false);
    setInlineRename(null);
    setAddVariantFiles(null);
  }, [sprite, initialVariantId, variants, defaultVariantId]);

  // Drop stale pending edits and dimensions when a variant is removed externally.
  useEffect(() => {
    const existingIds = new Set(variants.map(v => v.asset.id));
    for (const id of existingIds) {
      pendingTargetsRef.current.delete(id);
    }
    const idMap = pendingRenameRef.current?.idMap;
    setPendingById(prev =>
      filterOrRemapRecord(prev, existingIds, idMap, pendingTargetsRef.current),
    );
    setDimensionsById(prev =>
      filterOrRemapRecord(prev, existingIds, idMap, pendingTargetsRef.current),
    );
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

  const isAddVariantsOpen = addVariantFiles !== null;

  useEffect(() => {
    if (hasNestedModalOpen) return;
    const handleDocKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        e.preventDefault();
        if (isPreviewZoomed) {
          setIsPreviewZoomed(false);
        } else if (inlineRename !== null) {
          cancelInlineRename();
        } else if (isAddVariantsOpen) {
          setAddVariantFiles(null);
        } else {
          onCloseRef.current();
        }
      }
    };
    document.addEventListener('keydown', handleDocKeyDown);
    return () => {
      document.removeEventListener('keydown', handleDocKeyDown);
    };
  }, [hasNestedModalOpen, isPreviewZoomed, inlineRename, isAddVariantsOpen]);

  const effectiveSelectedId = useMemo(() => {
    if (selectedId && variants.some(v => v.asset.id === selectedId)) {
      return selectedId;
    }
    const remapped = selectedId ? pendingRenameRef.current?.idMap.get(selectedId) : undefined;
    if (remapped && variants.some(v => v.asset.id === remapped)) {
      return remapped;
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

  const isIndexStale = assetUsage == null || Boolean(assetUsageStale);

  const inlineRenameAnalysis = useMemo(() => {
    if (!inlineRename) return null;
    const trimmed = inlineRename.value.trim();
    const initialVal = getInitialRenameValue(inlineRename.mode, inlineRename.targetId);
    const isUnchanged = trimmed === initialVal;
    const newId = resolveRenameNewId(inlineRename.mode, inlineRename.targetId, trimmed);
    const validationError = validateRenameInput({
      mode: inlineRename.mode,
      oldId: inlineRename.targetId,
      trimmedValue: trimmed,
      targetCategory: 'sprite',
      assets: project.assets,
    });
    const ac33Warnings =
      isUnchanged || validationError !== null || trimmed.length === 0
        ? []
        : computeShadowedWarnings({
            mode: inlineRename.mode,
            oldId: inlineRename.targetId,
            newId,
            trimmedValue: trimmed,
            assets: project.assets,
          });
    const impact = getRenameImpactSummary({
      mode: inlineRename.mode,
      targetId: inlineRename.mode === 'variant' ? inlineRename.targetId : undefined,
      spriteName: inlineRename.mode === 'sprite' ? inlineRename.targetId : undefined,
      project,
      assetUsage,
    });
    const canApply =
      (inlineRename.mode === 'sprite' ? Boolean(onRenameSprite) : Boolean(onRenameAsset)) &&
      !isUnchanged &&
      validationError === null &&
      !isIndexStale &&
      !inlineRename.isSubmitting;

    return { trimmed, newId, validationError, ac33Warnings, impact, canApply };
  }, [inlineRename, project, assetUsage, isIndexStale, onRenameSprite, onRenameAsset]);

  const openInlineRename = (mode: 'sprite' | 'variant', targetId: string) => {
    renameRequestIdRef.current += 1;
    pendingRenameRef.current = null;
    setAddVariantFiles(null);
    setInlineRename({
      mode,
      targetId,
      value: getInitialRenameValue(mode, targetId),
      isSubmitting: false,
      submitError: null,
    });
  };

  const cancelInlineRename = () => {
    renameRequestIdRef.current += 1;
    pendingRenameRef.current = null;
    setInlineRename(null);
  };

  const handleApplyInlineRename = async () => {
    if (!inlineRename || !inlineRenameAnalysis || !inlineRenameAnalysis.canApply) return;
    const { mode, targetId } = inlineRename;
    const { trimmed, newId } = inlineRenameAnalysis;

    const idMap = new Map<string, string>();
    if (mode === 'sprite') {
      for (const v of variants) {
        const parsed = parseAssetId(v.asset.id);
        const mappedId = parsed.variant !== undefined ? `${trimmed}.${parsed.variant}` : trimmed;
        idMap.set(v.asset.id, mappedId);
      }
    } else {
      idMap.set(targetId, newId);
    }

    const reqId = ++renameRequestIdRef.current;
    const currentInitKey = latestInitKeyRef.current;
    const nextSpriteName = mode === 'sprite' ? trimmed : sprite;
    const mappedInitialVariant = initialVariantId
      ? (idMap.get(initialVariantId) ?? initialVariantId)
      : undefined;
    const nextInitKey = `${nextSpriteName}\0${initialVariantId ?? ''}`;
    const remappedInitKey = `${nextSpriteName}\0${mappedInitialVariant ?? ''}`;
    const toleratedKeys = new Set([currentInitKey, nextInitKey, remappedInitKey]);

    pendingRenameRef.current = { reqId, idMap, toleratedKeys };

    setInlineRename(prev => (prev ? { ...prev, isSubmitting: true, submitError: null } : null));

    try {
      const result =
        mode === 'sprite'
          ? await onRenameSprite!(sprite, trimmed)
          : await onRenameAsset!(targetId, newId);

      if (reqId !== renameRequestIdRef.current) {
        return;
      }

      if (result.ok) {
        for (const [oldId, mapped] of idMap.entries()) {
          pendingTargetsRef.current.delete(oldId);
          const hasPendingData =
            Object.prototype.hasOwnProperty.call(pendingByIdRef.current, oldId) ||
            Object.prototype.hasOwnProperty.call(dimensionsByIdRef.current, oldId);
          if (hasPendingData && !latestVariantIdsRef.current.has(mapped)) {
            pendingTargetsRef.current.add(mapped);
          }
        }
        pendingRenameRef.current = null;
        if (mode === 'sprite') {
          const nextSet = new Set([nextInitKey, remappedInitKey]);
          if (currentInitKey !== nextInitKey && currentInitKey !== remappedInitKey) {
            nextSet.add(currentInitKey);
            staleSpriteInitKeyRef.current = currentInitKey;
          } else {
            staleSpriteInitKeyRef.current = null;
          }
          toleratedInitKeysRef.current = nextSet;
        } else {
          toleratedInitKeysRef.current.add(nextInitKey);
          toleratedInitKeysRef.current.add(remappedInitKey);
        }
        setSelectedId(prev => (prev ? (idMap.get(prev) ?? prev) : prev));
        setPendingById(prev => remapRecordKeys(prev, idMap));
        setDimensionsById(prev => remapRecordKeys(prev, idMap));
        setInlineRename(null);
        return;
      }

      pendingRenameRef.current = null;
      const pool = getRenamePool(mode, targetId, project.assets);
      const errText = formatRenameResultError(
        result.reason,
        mode === 'sprite' ? trimmed : newId,
        'sprite',
        pool,
        mode === 'sprite',
      );
      setInlineRename(prev =>
        prev ? { ...prev, isSubmitting: false, submitError: errText } : null,
      );
    } catch {
      if (reqId !== renameRequestIdRef.current) {
        return;
      }
      pendingRenameRef.current = null;
      setInlineRename(prev =>
        prev
          ? { ...prev, isSubmitting: false, submitError: 'Could not save the rename. Try again.' }
          : null,
      );
    }
  };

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

  const handleAddVariantsFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files ?? []);
    e.currentTarget.value = '';
    if (picked.length === 0) return;
    cancelInlineRename();
    setIsPreviewZoomed(false);
    setAddVariantFiles(picked);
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
          } else if (inlineRename !== null) {
            cancelInlineRename();
          } else if (addVariantFiles !== null) {
            setAddVariantFiles(null);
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
            {inlineRename?.mode === 'sprite' && inlineRenameAnalysis ? (
              <InlineRenamePanel
                mode="sprite"
                value={inlineRename.value}
                validationError={inlineRenameAnalysis.validationError}
                submitError={inlineRename.submitError}
                isIndexStale={isIndexStale}
                ac33Warnings={inlineRenameAnalysis.ac33Warnings}
                impact={inlineRenameAnalysis.impact}
                project={project}
                canApply={inlineRenameAnalysis.canApply}
                onChange={next =>
                  setInlineRename(prev =>
                    prev ? { ...prev, value: next, submitError: null } : null,
                  )
                }
                onApply={() => void handleApplyInlineRename()}
                onCancel={cancelInlineRename}
              />
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <span className="block text-xs font-semibold text-tf-ink-2">Sprite</span>
                  <span className="block truncate font-tf-mono text-tf-base font-bold text-tf-ink">
                    {sprite}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {(onRenameSprite || onRequestRenameSprite) && (
                    <button
                      type="button"
                      onClick={() => {
                        if (onRenameSprite) {
                          openInlineRename('sprite', sprite);
                        } else {
                          onRequestRenameSprite?.(sprite, activeAsset?.id ?? '');
                        }
                      }}
                      className="rounded-[7px] border border-tf-border-strong bg-tf-card px-3.5 py-2 text-tf-sm font-semibold text-tf-ink hover:bg-tf-hover hover:border-tf-input-border transition cursor-pointer"
                    >
                      Rename sprite…
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      if (onAddVariants) {
                        addVariantsInputRef.current?.click();
                      } else {
                        onRequestAddVariants?.(sprite);
                      }
                    }}
                    className="rounded-[7px] border border-tf-border-strong bg-tf-card px-3.5 py-2 text-tf-sm font-semibold text-tf-ink hover:bg-tf-hover hover:border-tf-input-border transition cursor-pointer"
                  >
                    + Add variants…
                  </button>
                </div>
              </div>
            )}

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
                        if (inlineRename?.mode === 'variant') {
                          cancelInlineRename();
                        }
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

            {addVariantFiles !== null && (
              <SpriteAddVariantsPanel
                sprite={sprite}
                files={addVariantFiles}
                existingAssets={project.assets}
                onSubmit={items => {
                  if (items.length > 0 && items[0]) {
                    setSelectedId(items[0].asset.id);
                  }
                  onAddVariants?.(items);
                  setAddVariantFiles(null);
                }}
                onCancel={() => setAddVariantFiles(null)}
                onEmpty={() => setAddVariantFiles(null)}
              />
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
                    {inlineRename?.mode === 'variant' && inlineRenameAnalysis ? (
                      <InlineRenamePanel
                        mode="variant"
                        value={inlineRename.value}
                        validationError={inlineRenameAnalysis.validationError}
                        submitError={inlineRename.submitError}
                        isIndexStale={isIndexStale}
                        ac33Warnings={inlineRenameAnalysis.ac33Warnings}
                        impact={inlineRenameAnalysis.impact}
                        project={project}
                        canApply={inlineRenameAnalysis.canApply}
                        onChange={next =>
                          setInlineRename(prev =>
                            prev ? { ...prev, value: next, submitError: null } : null,
                          )
                        }
                        onApply={() => void handleApplyInlineRename()}
                        onCancel={cancelInlineRename}
                      />
                    ) : (
                      <>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="min-w-0 font-tf-mono text-tf-base font-bold text-tf-ink break-all">
                            {activeAsset.id}
                          </span>
                          {(onRenameAsset || onRequestRenameVariant) && (
                            <button
                              type="button"
                              onClick={() => {
                                if (onRenameAsset) {
                                  openInlineRename('variant', activeAsset.id);
                                } else {
                                  onRequestRenameVariant?.(activeAsset.id);
                                }
                              }}
                              className="rounded-[7px] border border-tf-border-strong bg-tf-card px-3.5 py-2 text-tf-sm font-semibold text-tf-ink hover:bg-tf-hover hover:border-tf-input-border transition shrink-0 cursor-pointer"
                            >
                              Rename variant…
                            </button>
                          )}
                        </div>
                        {activeSnippet && (
                          <div className="font-tf-mono text-tf-xs text-tf-muted break-all">
                            {activeSnippet}
                          </div>
                        )}
                      </>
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

            <input
              ref={addVariantsInputRef}
              type="file"
              multiple
              accept={IMAGE_ACCEPT}
              aria-label="Choose variant files"
              data-testid="input-add-variants"
              onChange={handleAddVariantsFileChange}
              className="hidden"
            />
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
