import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AssetCategory, AssetRef } from '@vn-engine/shared-types';
import {
  findShadowedSpriteIds,
  parseAssetId,
  resolveDefaultSpriteId,
} from '@vn-engine/dsl-compiler';
import type { AssetUsageIndex } from '../../core/services/assetUsage';
import type { AssetLibraryFilter, AssetSortOption } from '../../core/stores/uiStore';
import { generateDslSnippet } from '../../core/utils/dslSnippetGenerator';
import {
  AlertTriangleIcon,
  CheckIcon,
  CopyIcon,
  EditIcon,
  ImageIcon,
  MoreHorizontalIcon,
  PauseIcon,
  PlayIcon,
  SlidersIcon,
  TrashIcon,
} from '../common/Icons';

export interface AssetSelectionProps {
  selectedIds: ReadonlySet<string>;
  onToggle: (ids: string[], selected: boolean) => void;
}

export interface AssetLibraryViewProps {
  assets: ReadonlyArray<AssetRef>;
  filter: AssetLibraryFilter;
  assetUsage: AssetUsageIndex | null;
  auditioningAssetId: string | null;
  copiedAssetId: string | null;
  inGallery?: boolean;
  selection?: AssetSelectionProps;
  onZoomAsset: (asset: AssetRef) => void;
  onToggleAudition: (asset: AssetRef) => void;
  onCopySnippet: (asset: AssetRef, e: React.MouseEvent) => void;
  onInsertSnippet?: (asset: AssetRef, e: React.MouseEvent) => void;
  onEditAsset?: (asset: AssetRef) => void;
  onEditSprite?: (spriteName: string, initialVariantId?: string) => void;
  onRenameAsset?: (asset: AssetRef) => void;
  onDeleteAsset: (asset: AssetRef) => void;
  onRenameSprite?: (spriteName: string) => void;
  onRenameVariant?: (asset: AssetRef) => void;
  onDeleteSprite?: (spriteName: string) => void;
  onDropFilesOnSprite: (spriteName: string, files: FileList) => void;
}

interface SpriteVariantView {
  asset: AssetRef;
  label: string;
  isShadowed: boolean;
  isUnused: boolean;
}

interface SpriteGroupView {
  spriteName: string;
  variants: SpriteVariantView[];
  defaultVariantId: string;
  maxSizeBytes: number;
}

const SECTION_ORDER: ReadonlyArray<{
  category: AssetCategory;
  label: string;
  dotClass: string;
}> = [
  { category: 'background', label: 'Background', dotClass: 'bg-tf-asset-bg-dot' },
  { category: 'sprite', label: 'Sprite', dotClass: 'bg-tf-asset-sprite-dot' },
  { category: 'bgm', label: 'BGM', dotClass: 'bg-tf-asset-audio-dot' },
  { category: 'sfx', label: 'SFX', dotClass: 'bg-tf-asset-audio-dot' },
  { category: 'voice', label: 'Voice', dotClass: 'bg-tf-asset-audio-dot' },
  { category: 'ui', label: 'UI', dotClass: 'bg-tf-asset-ui-dot' },
];

const AUDIO_BADGE_LABELS: Record<'bgm' | 'sfx' | 'voice', string> = {
  bgm: 'BGM',
  sfx: 'SFX',
  voice: 'Voice',
};

const UNUSED_TITLE = 'Unused — not referenced in scripts or title screen';
const MENU_VIEWPORT_MARGIN = 8;
const MENU_FALLBACK_WIDTH = 176;
const MENU_FALLBACK_HEIGHT = 180;

type OpenMenuState =
  | { kind: 'sprite'; spriteName: string; anchor: 'button' }
  | { kind: 'sprite'; spriteName: string; anchor: 'context'; x: number; y: number }
  | { kind: 'asset'; assetId: string; anchor: 'button' }
  | { kind: 'asset'; assetId: string; anchor: 'context'; x: number; y: number };

function clampMenuPosition(
  x: number,
  y: number,
  width: number,
  height: number,
): { left: number; top: number } {
  const maxLeft = Math.max(MENU_VIEWPORT_MARGIN, window.innerWidth - width - MENU_VIEWPORT_MARGIN);
  const maxTop = Math.max(MENU_VIEWPORT_MARGIN, window.innerHeight - height - MENU_VIEWPORT_MARGIN);
  return {
    left: Math.min(Math.max(MENU_VIEWPORT_MARGIN, x), maxLeft),
    top: Math.min(Math.max(MENU_VIEWPORT_MARGIN, y), maxTop),
  };
}

function sortByOption<T>(
  items: ReadonlyArray<T>,
  sort: AssetSortOption,
  getName: (item: T) => string,
  getSize: (item: T) => number,
): T[] {
  return [...items].sort((a, b) => {
    if (sort === 'name_desc') return getName(b).localeCompare(getName(a));
    if (sort === 'size_desc') return getSize(b) - getSize(a);
    if (sort === 'size_asc') return getSize(a) - getSize(b);
    return getName(a).localeCompare(getName(b));
  });
}

function buildSpriteGroups(
  allAssets: ReadonlyArray<AssetRef>,
  assetUsage: AssetUsageIndex | null,
): SpriteGroupView[] {
  const shadowedIds = new Set(findShadowedSpriteIds(allAssets));
  const bySprite = new Map<string, AssetRef[]>();

  for (const asset of allAssets) {
    if (asset.category !== 'sprite') continue;
    const { sprite } = parseAssetId(asset.id);
    const list = bySprite.get(sprite);
    if (list) {
      list.push(asset);
    } else {
      bySprite.set(sprite, [asset]);
    }
  }

  const groups: SpriteGroupView[] = [];
  for (const [spriteName, groupAssets] of bySprite.entries()) {
    const first = groupAssets[0];
    if (!first) continue;

    const defaultVariantId = resolveDefaultSpriteId(spriteName, groupAssets) ?? first.id;
    const isShadowedSprite = shadowedIds.has(spriteName);

    const variants: SpriteVariantView[] = groupAssets.map(asset => {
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

      return {
        asset,
        label,
        isShadowed,
        isUnused: assetUsage !== null && assetUsage.unused.has(asset.id),
      };
    });

    // Sắp bản default lên đầu, tiếp theo theo nhãn A–Z để thứ tự ổn định.
    variants.sort((a, b) => {
      if (a.asset.id === defaultVariantId && b.asset.id !== defaultVariantId) return -1;
      if (b.asset.id === defaultVariantId && a.asset.id !== defaultVariantId) return 1;
      return a.label.localeCompare(b.label);
    });

    let maxSizeBytes = 0;
    for (const v of variants) {
      if ((v.asset.sizeBytes || 0) > maxSizeBytes) {
        maxSizeBytes = v.asset.sizeBytes || 0;
      }
    }

    groups.push({
      spriteName,
      variants,
      defaultVariantId,
      maxSizeBytes,
    });
  }

  return groups;
}

/**
 * Hiển thị các khu và thẻ asset dùng chung cho sidetab và Gallery mở rộng (AC-21, AC-22, AC-33).
 */
export const AssetLibraryView: React.FC<AssetLibraryViewProps> = ({
  assets,
  filter,
  assetUsage,
  auditioningAssetId,
  copiedAssetId,
  inGallery = false,
  selection,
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
  onDropFilesOnSprite,
}) => {
  const [selectedVariantBySprite, setSelectedVariantBySprite] = useState<Record<string, string>>(
    {},
  );
  const [openMenu, setOpenMenu] = useState<OpenMenuState | null>(null);
  const [contextMenuSize, setContextMenuSize] = useState<{ width: number; height: number } | null>(
    null,
  );
  const [dragOverSprite, setDragOverSprite] = useState<string | null>(null);
  const menuContainerRef = useRef<HTMLDivElement | null>(null);
  const contextMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!openMenu) return;

    const handleDocMouseDown = (e: MouseEvent) => {
      const target = e.target;
      if (!(target instanceof Node)) return;
      if (menuContainerRef.current?.contains(target)) return;
      if (contextMenuRef.current?.contains(target)) return;
      setOpenMenu(null);
    };

    const handleDocKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenMenu(null);
      }
    };

    document.addEventListener('mousedown', handleDocMouseDown);
    document.addEventListener('keydown', handleDocKeyDown);
    if (openMenu.anchor === 'context') {
      const handleScroll = () => setOpenMenu(null);
      window.addEventListener('scroll', handleScroll, true);
      return () => {
        document.removeEventListener('mousedown', handleDocMouseDown);
        document.removeEventListener('keydown', handleDocKeyDown);
        window.removeEventListener('scroll', handleScroll, true);
      };
    }

    return () => {
      document.removeEventListener('mousedown', handleDocMouseDown);
      document.removeEventListener('keydown', handleDocKeyDown);
    };
  }, [openMenu]);

  useLayoutEffect(() => {
    if (openMenu?.anchor !== 'context' || !contextMenuRef.current) {
      setContextMenuSize(null);
      return;
    }
    const rect = contextMenuRef.current.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      setContextMenuSize({ width: rect.width, height: rect.height });
    } else {
      setContextMenuSize(null);
    }
  }, [openMenu]);

  const queryLower = filter.query.trim().toLowerCase();
  const unusedActive = filter.unusedOnly && assetUsage !== null;

  const isAssetUnused = (id: string): boolean => assetUsage !== null && assetUsage.unused.has(id);

  const spriteGroups = useMemo(() => buildSpriteGroups(assets, assetUsage), [assets, assetUsage]);

  const filteredSprites = useMemo(() => {
    if (filter.category !== 'all' && filter.category !== 'sprite') return [];
    const matched = spriteGroups.filter(group => {
      if (unusedActive && !group.variants.some(v => v.isUnused)) return false;
      if (!queryLower) return true;
      if (group.spriteName.toLowerCase().includes(queryLower)) return true;
      return group.variants.some(
        v =>
          v.asset.id.toLowerCase().includes(queryLower) ||
          v.label.toLowerCase().includes(queryLower),
      );
    });
    return sortByOption(
      matched,
      filter.sort,
      g => g.spriteName,
      g => g.maxSizeBytes,
    );
  }, [spriteGroups, filter.category, filter.sort, unusedActive, queryLower]);

  const filteredByCategory = useMemo(() => {
    const result: Record<Exclude<AssetCategory, 'sprite'>, AssetRef[]> = {
      background: [],
      bgm: [],
      sfx: [],
      voice: [],
      ui: [],
    };

    for (const asset of assets) {
      if (asset.category === 'sprite') continue;
      if (filter.category !== 'all' && filter.category !== asset.category) continue;
      if (unusedActive && !assetUsage?.unused.has(asset.id)) continue;
      if (queryLower && !asset.id.toLowerCase().includes(queryLower)) continue;
      result[asset.category].push(asset);
    }

    const sorted: Record<Exclude<AssetCategory, 'sprite'>, AssetRef[]> = {
      background: sortByOption(
        result.background,
        filter.sort,
        a => a.id,
        a => a.sizeBytes || 0,
      ),
      bgm: sortByOption(
        result.bgm,
        filter.sort,
        a => a.id,
        a => a.sizeBytes || 0,
      ),
      sfx: sortByOption(
        result.sfx,
        filter.sort,
        a => a.id,
        a => a.sizeBytes || 0,
      ),
      voice: sortByOption(
        result.voice,
        filter.sort,
        a => a.id,
        a => a.sizeBytes || 0,
      ),
      ui: sortByOption(
        result.ui,
        filter.sort,
        a => a.id,
        a => a.sizeBytes || 0,
      ),
    };
    return sorted;
  }, [assets, assetUsage, filter.category, filter.sort, unusedActive, queryLower]);

  if (assets.length === 0) {
    return (
      <div
        className={`flex flex-col items-center justify-center p-6 text-center text-tf-sm ${
          inGallery ? 'text-tf-muted' : 'text-tf-chrome-muted'
        }`}
      >
        <span>No assets found</span>
      </div>
    );
  }

  const totalVisible =
    filteredSprites.length +
    filteredByCategory.background.length +
    filteredByCategory.bgm.length +
    filteredByCategory.sfx.length +
    filteredByCategory.voice.length +
    filteredByCategory.ui.length;

  if (totalVisible === 0) {
    return (
      <div
        className={`flex flex-col items-center justify-center p-6 text-center text-tf-sm ${
          inGallery ? 'text-tf-muted' : 'text-tf-chrome-muted'
        }`}
      >
        <span>No assets match current filters.</span>
      </div>
    );
  }

  const resolveActiveVariant = (group: SpriteGroupView): SpriteVariantView | undefined => {
    const selectedId = selectedVariantBySprite[group.spriteName];
    return (
      group.variants.find(v => v.asset.id === selectedId) ??
      group.variants.find(v => v.asset.id === group.defaultVariantId) ??
      group.variants[0]
    );
  };

  const openAssetContextMenu = (assetId: string, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setOpenMenu({
      kind: 'asset',
      assetId,
      anchor: 'context',
      x: e.clientX,
      y: e.clientY,
    });
  };

  const openSpriteContextMenu = (spriteName: string, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setOpenMenu({
      kind: 'sprite',
      spriteName,
      anchor: 'context',
      x: e.clientX,
      y: e.clientY,
    });
  };

  const menuSurfaceClass = inGallery
    ? 'flex min-w-[168px] flex-col gap-0.5 rounded-[7px] border border-tf-border-strong bg-tf-canvas p-1 text-tf-ink shadow-tf-float'
    : 'flex min-w-[168px] flex-col gap-0.5 rounded-[7px] border border-tf-chrome-input-border bg-tf-chrome-card p-1 text-tf-chrome-ink shadow-tf-float';
  const menuItemClass = inGallery
    ? 'flex w-full items-center gap-2 rounded-[5px] border-none bg-transparent px-2.5 py-1.5 text-left text-tf-xs font-semibold text-tf-ink hover:bg-tf-hover cursor-pointer transition-colors'
    : 'flex w-full items-center gap-2 rounded-[5px] border-none bg-transparent px-2.5 py-1.5 text-left text-tf-xs font-semibold text-tf-chrome-ink hover:bg-tf-chrome-hover cursor-pointer transition-colors';
  const menuDangerItemClass = inGallery
    ? 'flex w-full items-center gap-2 rounded-[5px] border-none bg-transparent px-2.5 py-1.5 text-left text-tf-xs font-semibold cursor-pointer text-tf-danger-fg hover:bg-tf-danger-bg transition-colors'
    : 'flex w-full items-center gap-2 rounded-[5px] border-none bg-transparent px-2.5 py-1.5 text-left text-tf-xs font-semibold cursor-pointer text-tf-danger-bg hover:bg-tf-danger/35 transition-colors';
  const menuIconClass = inGallery ? 'shrink-0 text-tf-muted' : 'shrink-0 text-tf-chrome-muted';
  const menuDividerClass = inGallery
    ? 'my-0.5 h-px bg-tf-border'
    : 'my-0.5 h-px bg-tf-chrome-border';
  const menuMetaLabelClass = inGallery
    ? 'px-2.5 py-1 text-tf-xs font-medium text-tf-muted'
    : 'px-2.5 py-1 text-tf-xs font-medium text-tf-chrome-muted';

  const renderAssetMenuItems = (asset: AssetRef) => (
    <>
      <button
        type="button"
        role="menuitem"
        onClick={e => {
          e.stopPropagation();
          setOpenMenu(null);
          onEditAsset?.(asset);
        }}
        className={menuItemClass}
      >
        <SlidersIcon size={12} aria-hidden="true" className={menuIconClass} />
        <span>Edit asset…</span>
      </button>
      <button
        type="button"
        role="menuitem"
        onClick={e => {
          e.stopPropagation();
          setOpenMenu(null);
          onRenameAsset?.(asset);
        }}
        className={menuItemClass}
      >
        <EditIcon size={12} aria-hidden="true" className={menuIconClass} />
        <span>Rename…</span>
      </button>
      <div role="separator" className={menuDividerClass} />
      <button
        type="button"
        role="menuitem"
        onClick={e => {
          e.stopPropagation();
          setOpenMenu(null);
          onDeleteAsset(asset);
        }}
        className={menuDangerItemClass}
      >
        <TrashIcon size={12} aria-hidden="true" className="shrink-0" />
        <span>Delete…</span>
      </button>
    </>
  );

  const renderSpriteMenuItems = (group: SpriteGroupView, activeVariant: SpriteVariantView) => (
    <>
      <button
        type="button"
        role="menuitem"
        onClick={e => {
          e.stopPropagation();
          setOpenMenu(null);
          onEditSprite?.(group.spriteName, activeVariant.asset.id);
        }}
        className={menuItemClass}
      >
        <SlidersIcon size={12} aria-hidden="true" className={menuIconClass} />
        <span>Edit sprite…</span>
      </button>
      <button
        type="button"
        role="menuitem"
        onClick={e => {
          e.stopPropagation();
          setOpenMenu(null);
          onRenameSprite?.(group.spriteName);
        }}
        className={menuItemClass}
      >
        <EditIcon size={12} aria-hidden="true" className={menuIconClass} />
        <span>Rename sprite…</span>
      </button>
      <button
        type="button"
        role="menuitem"
        onClick={e => {
          e.stopPropagation();
          setOpenMenu(null);
          onDeleteSprite?.(group.spriteName);
        }}
        className={menuDangerItemClass}
      >
        <TrashIcon size={12} aria-hidden="true" className="shrink-0" />
        <span>Delete Sprite…</span>
      </button>
      <div role="separator" className={menuDividerClass} />
      <div className={menuMetaLabelClass}>{`Selected: ${activeVariant.label}`}</div>
      <button
        type="button"
        role="menuitem"
        onClick={e => {
          e.stopPropagation();
          setOpenMenu(null);
          onRenameVariant?.(activeVariant.asset);
        }}
        className={menuItemClass}
      >
        <EditIcon size={12} aria-hidden="true" className={menuIconClass} />
        <span>Rename variant…</span>
      </button>
      <button
        type="button"
        role="menuitem"
        onClick={e => {
          e.stopPropagation();
          setOpenMenu(null);
          onDeleteAsset(activeVariant.asset);
        }}
        className={menuDangerItemClass}
      >
        <TrashIcon size={12} aria-hidden="true" className="shrink-0" />
        <span>Delete variant…</span>
      </button>
    </>
  );

  const renderCardActions = (asset: AssetRef, isSprite = false) => {
    const snippet = generateDslSnippet({ id: asset.id, category: asset.category });
    if (isSprite && snippet === null && !inGallery) return null;
    const isCopied = copiedAssetId === asset.id;
    const isMenuOpen =
      !isSprite &&
      openMenu?.kind === 'asset' &&
      openMenu.assetId === asset.id &&
      openMenu.anchor === 'button';
    const actionIconBtnClass = inGallery
      ? 'rounded p-1 text-tf-muted hover:bg-tf-hover hover:text-tf-ink transition'
      : 'rounded p-1 text-tf-chrome-muted hover:bg-tf-chrome-card hover:text-tf-chrome-ink transition';

    return (
      <div className="flex items-center justify-between gap-1 pt-0.5">
        {snippet ? (
          <div className="flex items-center gap-1">
            <button
              type="button"
              data-testid={`btn-copy-asset-${asset.id}`}
              data-copied={isCopied ? 'true' : 'false'}
              aria-label={`Copy DSL snippet for ${asset.id}`}
              title="Copy DSL snippet"
              draggable={false}
              onClick={e => onCopySnippet(asset, e)}
              className={actionIconBtnClass}
            >
              {isCopied ? (
                <CheckIcon
                  size={12}
                  className={inGallery ? 'text-tf-asset-bg-fg' : 'text-tf-asset-bg-dot'}
                  aria-hidden="true"
                />
              ) : (
                <CopyIcon size={12} aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              data-testid={`btn-insert-asset-${asset.id}`}
              title="Insert at cursor"
              draggable={false}
              onClick={e => onInsertSnippet?.(asset, e)}
              className={`rounded-[5px] border px-1.5 py-0.5 text-tf-xs font-semibold transition cursor-pointer ${
                inGallery
                  ? 'border-tf-border-strong bg-tf-sidetab text-tf-ink-2 hover:bg-tf-hover hover:text-tf-ink'
                  : 'border-tf-chrome-border bg-tf-chrome-bg text-tf-chrome-ink-2 hover:bg-tf-chrome-card hover:text-tf-chrome-ink'
              }`}
            >
              + Insert
            </button>
          </div>
        ) : (
          <span />
        )}
        {isSprite ? (
          inGallery && (
            <div className="flex items-center gap-1">
              <button
                type="button"
                aria-label={`Edit ${asset.id}`}
                title={`Edit ${asset.id}`}
                draggable={false}
                onClick={e => {
                  e.stopPropagation();
                  if (onEditSprite) {
                    onEditSprite(parseAssetId(asset.id).sprite, asset.id);
                  } else {
                    onEditAsset?.(asset);
                  }
                }}
                className={actionIconBtnClass}
              >
                <EditIcon size={12} aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label={`Delete ${asset.id}`}
                title={`Delete ${asset.id}`}
                draggable={false}
                onClick={e => {
                  e.stopPropagation();
                  onDeleteAsset(asset);
                }}
                className="rounded p-1 text-tf-muted hover:bg-tf-danger-bg hover:text-tf-danger-fg transition"
              >
                <TrashIcon size={12} aria-hidden="true" />
              </button>
            </div>
          )
        ) : (
          <div ref={isMenuOpen ? menuContainerRef : undefined} className="relative shrink-0">
            <button
              type="button"
              draggable={false}
              aria-label={`Asset actions for ${asset.id}`}
              title="Asset actions"
              aria-haspopup="menu"
              aria-expanded={isMenuOpen}
              onClick={e => {
                e.stopPropagation();
                setOpenMenu(curr =>
                  curr?.kind === 'asset' && curr.assetId === asset.id && curr.anchor === 'button'
                    ? null
                    : { kind: 'asset', assetId: asset.id, anchor: 'button' },
                );
              }}
              className={actionIconBtnClass}
            >
              <MoreHorizontalIcon size={13} aria-hidden="true" />
            </button>

            {isMenuOpen && (
              <div
                role="menu"
                onClick={e => e.stopPropagation()}
                className={`absolute right-0 top-full z-40 mt-1 ${menuSurfaceClass}`}
              >
                {renderAssetMenuItems(asset)}
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  const renderUnusedBadge = (id: string) =>
    isAssetUnused(id) ? (
      <span
        title={UNUSED_TITLE}
        aria-label="Unused asset"
        className={`shrink-0 ${inGallery ? 'text-tf-warning-fg' : 'text-tf-warning-bg'}`}
      >
        <AlertTriangleIcon size={11} aria-hidden="true" />
      </span>
    ) : null;

  const renderImageCard = (asset: AssetRef) => {
    const snippet = generateDslSnippet({ id: asset.id, category: asset.category });
    const isUnused = isAssetUnused(asset.id);
    const isSelected = selection?.selectedIds.has(asset.id) ?? false;
    const cardBorderClass = isSelected
      ? inGallery
        ? 'border-tf-apricot-bd ring-1 ring-tf-apricot-bd'
        : 'border-tf-chrome-active-bd ring-1 ring-tf-chrome-active-bd'
      : isUnused
        ? 'border-dashed border-tf-warning-bd hover:border-tf-warning-bd'
        : inGallery
          ? 'border-tf-border-strong hover:border-tf-input-border'
          : 'border-tf-chrome-border-strong hover:border-tf-chrome-input-border';

    return (
      <div
        key={asset.id}
        data-testid={`asset-item-${asset.id}`}
        draggable={snippet !== null}
        onDragStart={e => {
          if (snippet) e.dataTransfer.setData('text/plain', `${snippet}\n`);
        }}
        onContextMenu={e => openAssetContextMenu(asset.id, e)}
        className={`tf-bg-card group relative flex flex-col rounded-[10px] border transition ${
          inGallery ? 'bg-tf-card' : 'tf-bg-sidetab-card bg-tf-chrome-card'
        } ${cardBorderClass}`}
      >
        <div
          className={`tf-bg-thumb-wrap relative aspect-video w-full rounded-t-[9px] border-b overflow-hidden ${
            inGallery ? 'border-tf-border' : 'tf-bg-sidetab-thumb-wrap border-tf-chrome-border'
          }`}
        >
          {selection && (
            <div className="absolute left-1.5 top-1.5 z-10 inline-flex h-[22px] w-[22px] items-center justify-center rounded-[6px] border border-tf-border-strong bg-tf-canvas">
              <input
                type="checkbox"
                aria-label={`Select ${asset.id}`}
                checked={isSelected}
                onClick={e => e.stopPropagation()}
                onChange={e => selection.onToggle([asset.id], e.target.checked)}
                className="h-[15px] w-[15px] accent-tf-apricot cursor-pointer"
              />
            </div>
          )}
          <button
            type="button"
            draggable={false}
            aria-label={`Zoom ${asset.id}`}
            title={`Inspect ${asset.id}`}
            onClick={() => onZoomAsset(asset)}
            className={`tf-bg-thumb flex h-full w-full items-center justify-center cursor-pointer focus:outline-hidden ${
              inGallery ? 'bg-tf-sidetab' : 'bg-tf-chrome-bg'
            }`}
          >
            {asset.storageUrl ? (
              <img
                src={asset.storageUrl}
                alt={asset.id}
                loading="lazy"
                className="h-full w-full object-cover"
              />
            ) : (
              <ImageIcon
                size={20}
                className={inGallery ? 'text-tf-muted' : 'text-tf-chrome-muted'}
                aria-hidden="true"
              />
            )}
          </button>
        </div>
        <div
          className={`flex min-w-0 flex-1 flex-col gap-1.5 p-2 ${
            inGallery ? '' : 'tf-bg-sidetab-body'
          }`}
        >
          <div className="flex items-center justify-between gap-1 min-w-0">
            <span
              className={`truncate font-tf-mono text-tf-sm font-semibold ${
                inGallery ? 'text-tf-ink-2' : 'text-tf-chrome-ink-2'
              }`}
              title={asset.id}
            >
              {asset.id}
            </span>
            {renderUnusedBadge(asset.id)}
          </div>
          {renderCardActions(asset)}
        </div>
      </div>
    );
  };

  const renderSpriteCard = (group: SpriteGroupView) => {
    const activeVariant = resolveActiveVariant(group);
    if (!activeVariant) return null;

    const snippet = generateDslSnippet({
      id: activeVariant.asset.id,
      category: activeVariant.asset.category,
    });
    const isMenuOpen =
      openMenu?.kind === 'sprite' &&
      openMenu.spriteName === group.spriteName &&
      openMenu.anchor === 'button';
    const isDropTarget = dragOverSprite === group.spriteName;
    const variantIds = group.variants.map(v => v.asset.id);
    const selectedCount = selection
      ? variantIds.filter(id => selection.selectedIds.has(id)).length
      : 0;
    const allSelected =
      selection !== undefined && variantIds.length > 0 && selectedCount === variantIds.length;
    const isPartial =
      selection !== undefined && selectedCount > 0 && selectedCount < variantIds.length;
    const deckAllUnused = group.variants.length > 0 && group.variants.every(v => v.isUnused);
    const spriteBorderClass = isDropTarget
      ? inGallery
        ? 'border-2 border-dashed border-tf-apricot-bd bg-tf-apricot-bg'
        : 'border-2 border-dashed border-tf-chrome-active-bd bg-tf-chrome-active-bg/30'
      : selectedCount > 0
        ? inGallery
          ? 'border-tf-apricot-bd ring-1 ring-tf-apricot-bd bg-tf-card'
          : 'border-tf-chrome-active-bd ring-1 ring-tf-chrome-active-bd bg-tf-chrome-card'
        : deckAllUnused
          ? inGallery
            ? 'border-dashed border-tf-warning-bd bg-tf-card'
            : 'border-dashed border-tf-warning-bd bg-tf-chrome-card'
          : inGallery
            ? 'border-tf-border-strong bg-tf-card hover:border-tf-input-border'
            : 'border-tf-chrome-border-strong bg-tf-chrome-card hover:border-tf-chrome-input-border';

    return (
      <div
        key={group.spriteName}
        role="group"
        aria-label={`Sprite ${group.spriteName}`}
        data-testid={`asset-item-${activeVariant.asset.id}`}
        draggable={snippet !== null}
        onDragStart={e => {
          if (snippet) e.dataTransfer.setData('text/plain', `${snippet}\n`);
        }}
        onDragOver={e => {
          e.preventDefault();
          e.stopPropagation();
          setDragOverSprite(group.spriteName);
        }}
        onDragLeave={e => {
          e.preventDefault();
          e.stopPropagation();
          setDragOverSprite(curr => (curr === group.spriteName ? null : curr));
        }}
        onDrop={e => {
          e.preventDefault();
          e.stopPropagation();
          setDragOverSprite(null);
          if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
            onDropFilesOnSprite(group.spriteName, e.dataTransfer.files);
          }
        }}
        onContextMenu={e => openSpriteContextMenu(group.spriteName, e)}
        className={`tf-sprite-card relative flex gap-[9px] rounded-[10px] border p-2 transition ${
          inGallery ? '' : 'tf-sprite-sidetab-card'
        } ${spriteBorderClass}`}
      >
        <button
          type="button"
          draggable={false}
          aria-label={`Inspect ${activeVariant.asset.id}`}
          title={`Inspect ${activeVariant.asset.id}`}
          onClick={() => onZoomAsset(activeVariant.asset)}
          className={`tf-sprite-portrait flex shrink-0 items-center justify-center rounded-[8px] border overflow-hidden cursor-pointer ${
            inGallery
              ? 'min-h-[74px] w-[68px] border-tf-border bg-tf-sidetab'
              : 'tf-sprite-sidetab-portrait h-[128px] w-[96px] border-tf-chrome-border bg-tf-chrome-bg'
          }`}
        >
          {activeVariant.asset.storageUrl ? (
            <img
              src={activeVariant.asset.storageUrl}
              alt={activeVariant.asset.id}
              loading="lazy"
              className="h-full w-full object-cover object-top"
            />
          ) : (
            <ImageIcon
              size={20}
              className={inGallery ? 'text-tf-muted' : 'text-tf-chrome-muted'}
              role="img"
              aria-label={activeVariant.asset.id}
            />
          )}
        </button>

        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              {selection && (
                <input
                  type="checkbox"
                  aria-label={`Select sprite ${group.spriteName}`}
                  checked={allSelected}
                  aria-checked={isPartial ? 'mixed' : allSelected}
                  ref={el => {
                    if (el) {
                      el.indeterminate = isPartial;
                    }
                  }}
                  onClick={e => e.stopPropagation()}
                  onChange={() => selection.onToggle(variantIds, !allSelected)}
                  className={`h-3.5 w-3.5 shrink-0 rounded accent-tf-apricot cursor-pointer ${
                    inGallery
                      ? 'border-tf-border-strong bg-tf-canvas'
                      : 'border-tf-chrome-border-strong bg-tf-chrome-header'
                  }`}
                />
              )}
              <span
                className={`truncate font-tf-mono text-tf-sm font-semibold ${
                  inGallery ? 'text-tf-ink' : 'text-tf-chrome-ink'
                }`}
              >
                {`${group.spriteName} (${group.variants.length})`}
              </span>
            </div>

            <div ref={isMenuOpen ? menuContainerRef : undefined} className="relative shrink-0">
              <button
                type="button"
                draggable={false}
                aria-label="Sprite actions"
                title="Sprite actions"
                aria-haspopup="menu"
                aria-expanded={isMenuOpen}
                onClick={e => {
                  e.stopPropagation();
                  setOpenMenu(curr =>
                    curr?.kind === 'sprite' &&
                    curr.spriteName === group.spriteName &&
                    curr.anchor === 'button'
                      ? null
                      : { kind: 'sprite', spriteName: group.spriteName, anchor: 'button' },
                  );
                }}
                className={
                  inGallery
                    ? 'rounded p-1 text-tf-muted hover:bg-tf-hover hover:text-tf-ink transition'
                    : 'rounded p-1 text-tf-chrome-muted hover:bg-tf-chrome-card hover:text-tf-chrome-ink transition'
                }
              >
                <MoreHorizontalIcon size={13} aria-hidden="true" />
              </button>

              {isMenuOpen && (
                <div
                  role="menu"
                  onClick={e => e.stopPropagation()}
                  className={`absolute right-0 top-full z-40 mt-1 ${menuSurfaceClass}`}
                >
                  {renderSpriteMenuItems(group, activeVariant)}
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-wrap gap-1">
            {group.variants.map(v => {
              const isSelected = v.asset.id === activeVariant.asset.id;
              const isSearchMatch =
                queryLower.length > 0 &&
                (v.asset.id.toLowerCase().includes(queryLower) ||
                  v.label.toLowerCase().includes(queryLower));
              const variantTitle = v.isShadowed
                ? `${group.spriteName} will not be used because ${group.spriteName}.default takes priority`
                : v.isUnused
                  ? UNUSED_TITLE
                  : undefined;

              const pillStateClass = inGallery
                ? isSelected
                  ? v.isUnused && !deckAllUnused
                    ? 'border-dashed border-tf-apricot-bd bg-tf-apricot-bg font-semibold text-tf-apricot-fg'
                    : 'border-tf-apricot-bd bg-tf-apricot-bg font-semibold text-tf-apricot-fg'
                  : v.isShadowed
                    ? 'border-tf-warning-bd bg-tf-warning-bg text-tf-warning-fg hover:border-tf-warning'
                    : isSearchMatch
                      ? 'border-tf-apricot-bd bg-tf-apricot-bg text-tf-apricot-fg'
                      : v.isUnused && !deckAllUnused
                        ? 'border-dashed border-tf-warning-bd bg-tf-sidetab text-tf-muted hover:text-tf-ink'
                        : 'border-tf-border bg-tf-sidetab text-tf-ink-2 hover:border-tf-border-strong hover:text-tf-ink'
                : isSelected
                  ? v.isUnused && !deckAllUnused
                    ? 'border-dashed border-tf-chrome-active-bd bg-tf-chrome-card text-tf-chrome-ink'
                    : 'border-tf-chrome-input-border bg-tf-chrome-card text-tf-chrome-ink'
                  : v.isShadowed
                    ? 'border-tf-warning-bd/70 bg-tf-warning/20 text-tf-warning-bg hover:border-tf-warning-bd'
                    : isSearchMatch
                      ? 'border-tf-chrome-active-bd/80 bg-tf-chrome-active-bg/50 text-tf-chrome-active-fg'
                      : v.isUnused && !deckAllUnused
                        ? 'border-dashed border-tf-warning-bd bg-tf-chrome-bg text-tf-chrome-muted hover:text-tf-chrome-ink'
                        : 'border-tf-chrome-border bg-tf-chrome-bg text-tf-chrome-ink-2 hover:border-tf-chrome-border-strong hover:text-tf-chrome-ink';

              const variantButton = (
                <button
                  key={selection ? undefined : v.asset.id}
                  type="button"
                  draggable={false}
                  aria-pressed={isSelected}
                  data-search-match={isSearchMatch ? 'true' : undefined}
                  title={variantTitle}
                  onClick={e => {
                    e.stopPropagation();
                    setSelectedVariantBySprite(prev => ({
                      ...prev,
                      [group.spriteName]: v.asset.id,
                    }));
                  }}
                  onContextMenu={e => {
                    e.preventDefault();
                    e.stopPropagation();
                    setSelectedVariantBySprite(prev => ({
                      ...prev,
                      [group.spriteName]: v.asset.id,
                    }));
                    setOpenMenu({
                      kind: 'sprite',
                      spriteName: group.spriteName,
                      anchor: 'context',
                      x: e.clientX,
                      y: e.clientY,
                    });
                  }}
                  className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-tf-mono text-tf-xs font-semibold transition cursor-pointer ${pillStateClass}`}
                >
                  {(v.isShadowed || v.isUnused) && (
                    <AlertTriangleIcon
                      size={11}
                      className={`shrink-0 ${inGallery ? 'text-tf-warning-fg' : 'text-tf-warning-bg'}`}
                      aria-hidden="true"
                    />
                  )}
                  <span>{v.label}</span>
                </button>
              );

              return selection ? (
                <div key={v.asset.id} className="inline-flex items-center gap-1">
                  <input
                    type="checkbox"
                    aria-label={`Select ${v.asset.id}`}
                    checked={selection.selectedIds.has(v.asset.id)}
                    onClick={e => e.stopPropagation()}
                    onChange={e => selection.onToggle([v.asset.id], e.target.checked)}
                    className={`h-3.5 w-3.5 shrink-0 rounded accent-tf-apricot cursor-pointer ${
                      inGallery
                        ? 'border-tf-border-strong bg-tf-canvas'
                        : 'border-tf-chrome-border-strong bg-tf-chrome-header'
                    }`}
                  />
                  {variantButton}
                </div>
              ) : (
                variantButton
              );
            })}
          </div>

          <div className="mt-auto">{renderCardActions(activeVariant.asset, true)}</div>
        </div>
      </div>
    );
  };

  const renderAudioStrip = (asset: AssetRef, category: 'bgm' | 'sfx' | 'voice') => {
    const snippet = generateDslSnippet({ id: asset.id, category: asset.category });
    const isAuditioning = auditioningAssetId === asset.id;
    const isUnused = isAssetUnused(asset.id);
    const isSelected = selection?.selectedIds.has(asset.id) ?? false;
    const stripBorderClass = isSelected
      ? inGallery
        ? 'border-tf-apricot-bd ring-1 ring-tf-apricot-bd'
        : 'border-tf-chrome-active-bd ring-1 ring-tf-chrome-active-bd'
      : isUnused
        ? 'border-dashed border-tf-warning-bd hover:border-tf-warning-bd'
        : inGallery
          ? 'border-tf-border-strong hover:border-tf-input-border'
          : 'border-tf-chrome-border-strong hover:border-tf-chrome-input-border';

    return (
      <div
        key={asset.id}
        data-testid={`asset-item-${asset.id}`}
        draggable={snippet !== null}
        onDragStart={e => {
          if (snippet) e.dataTransfer.setData('text/plain', `${snippet}\n`);
        }}
        onContextMenu={e => openAssetContextMenu(asset.id, e)}
        className={`flex items-center gap-2 rounded-[10px] border px-[9px] py-[7px] transition ${
          inGallery ? 'bg-tf-card' : 'tf-audio-sidetab-card bg-tf-chrome-card'
        } ${stripBorderClass}`}
      >
        {selection && (
          <input
            type="checkbox"
            aria-label={`Select ${asset.id}`}
            checked={isSelected}
            onClick={e => e.stopPropagation()}
            onChange={e => selection.onToggle([asset.id], e.target.checked)}
            className="h-[15px] w-[15px] shrink-0 accent-tf-apricot cursor-pointer"
          />
        )}
        <button
          type="button"
          draggable={false}
          aria-label={`Play ${asset.id}`}
          aria-pressed={isAuditioning}
          title={isAuditioning ? 'Pause audio' : `Preview ${asset.id}`}
          onClick={e => {
            e.stopPropagation();
            onToggleAudition(asset);
          }}
          className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border transition cursor-pointer ${
            inGallery
              ? isAuditioning
                ? 'border-tf-apricot-bd bg-tf-apricot-bg text-tf-apricot-fg'
                : 'border-tf-header bg-tf-header text-tf-header-ink hover:bg-tf-header-hover hover:border-tf-header-hover'
              : isAuditioning
                ? 'border-tf-chrome-active-bd bg-tf-chrome-active-bg text-tf-chrome-active-fg'
                : 'border-tf-chrome-ink bg-tf-chrome-ink text-tf-chrome-bg hover:bg-tf-chrome-ink-2 hover:border-tf-chrome-ink-2'
          }`}
        >
          {isAuditioning ? (
            <PauseIcon size={11} aria-hidden="true" />
          ) : (
            <PlayIcon size={11} aria-hidden="true" />
          )}
        </button>

        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <div className="flex items-center gap-1.5 min-w-0">
            <span
              className={`truncate font-tf-mono text-tf-sm font-semibold ${
                inGallery ? 'text-tf-ink-2' : 'text-tf-chrome-ink-2'
              }`}
              title={asset.id}
            >
              {asset.id}
            </span>
            {renderUnusedBadge(asset.id)}
          </div>
          <div>
            <span
              className={`inline-block rounded border px-1.5 py-0.5 text-tf-xs font-semibold leading-none ${
                inGallery
                  ? 'bg-tf-neutral-bg border-tf-neutral-bd text-tf-neutral-fg'
                  : 'bg-tf-chrome-bg border-tf-chrome-border text-tf-chrome-muted'
              }`}
            >
              {AUDIO_BADGE_LABELS[category]}
            </span>
          </div>
        </div>

        <div className={`shrink-0 ${inGallery ? '' : 'tf-audio-sidetab-actions'}`}>
          {renderCardActions(asset)}
        </div>
      </div>
    );
  };

  const renderContextMenu = () => {
    if (openMenu?.anchor !== 'context') return null;

    let content: React.ReactNode = null;
    if (openMenu.kind === 'asset') {
      const targetAsset = assets.find(a => a.id === openMenu.assetId);
      if (targetAsset) {
        content = renderAssetMenuItems(targetAsset);
      }
    } else {
      const targetGroup = spriteGroups.find(g => g.spriteName === openMenu.spriteName);
      const activeVariant = targetGroup ? resolveActiveVariant(targetGroup) : undefined;
      if (targetGroup && activeVariant) {
        content = renderSpriteMenuItems(targetGroup, activeVariant);
      }
    }

    if (!content) return null;

    const pos = clampMenuPosition(
      openMenu.x,
      openMenu.y,
      contextMenuSize?.width ?? MENU_FALLBACK_WIDTH,
      contextMenuSize?.height ?? MENU_FALLBACK_HEIGHT,
    );

    return (
      <div
        ref={contextMenuRef}
        role="menu"
        style={{ position: 'fixed', left: `${pos.left}px`, top: `${pos.top}px` }}
        onClick={e => e.stopPropagation()}
        onContextMenu={e => {
          e.preventDefault();
          e.stopPropagation();
        }}
        className={`z-50 ${menuSurfaceClass}`}
      >
        {content}
      </div>
    );
  };

  const sectionHeadClass = inGallery
    ? 'flex items-center gap-1.5 border-b border-tf-border pb-1.5 text-tf-xs font-bold uppercase tracking-wider text-tf-muted'
    : 'flex items-center gap-1.5 text-tf-xs font-bold uppercase tracking-wider text-tf-chrome-muted';
  const sectionDotBorderClass = inGallery ? 'border border-tf-border-strong ' : '';

  return (
    <div
      className="space-y-4"
      onKeyDown={e => {
        if (openMenu && e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          setOpenMenu(null);
        }
      }}
    >
      {SECTION_ORDER.map(({ category, label, dotClass }) => {
        if (category === 'sprite') {
          if (filteredSprites.length === 0) return null;
          const variantCount = filteredSprites.reduce((sum, g) => sum + g.variants.length, 0);
          return (
            <section key={category} className="space-y-2.5">
              <div className={sectionHeadClass}>
                <span
                  className={`h-2 w-2 rounded-full ${sectionDotBorderClass}${dotClass}`}
                  aria-hidden="true"
                />
                <span>{`${label} · ${variantCount}`}</span>
              </div>
              <div
                className={
                  inGallery
                    ? 'grid grid-cols-[repeat(auto-fill,minmax(310px,1fr))] gap-3 items-start'
                    : 'space-y-2'
                }
              >
                {filteredSprites.map(renderSpriteCard)}
              </div>
            </section>
          );
        }

        const list = filteredByCategory[category];
        if (list.length === 0) return null;

        const isImageSection = category === 'background' || category === 'ui';
        const gridClass = isImageSection
          ? inGallery
            ? 'grid grid-cols-[repeat(auto-fill,minmax(215px,1fr))] gap-3 items-start'
            : 'tf-bg-grid tf-bg-sidetab-grid grid grid-cols-2 gap-2'
          : inGallery
            ? 'grid grid-cols-[repeat(auto-fill,minmax(310px,1fr))] gap-3 items-start'
            : 'space-y-2';

        return (
          <section key={category} className="space-y-2.5">
            <div className={sectionHeadClass}>
              <span
                className={`h-2 w-2 rounded-full ${sectionDotBorderClass}${dotClass}`}
                aria-hidden="true"
              />
              <span>{`${label} · ${list.length}`}</span>
            </div>
            <div className={gridClass}>
              {isImageSection
                ? list.map(renderImageCard)
                : list.map(asset => renderAudioStrip(asset, category))}
            </div>
          </section>
        );
      })}
      {renderContextMenu()}
    </div>
  );
};
