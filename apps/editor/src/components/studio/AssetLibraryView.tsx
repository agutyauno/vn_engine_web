import React, { useEffect, useMemo, useRef, useState } from 'react';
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
  { category: 'background', label: 'Background', dotClass: 'bg-sky-400' },
  { category: 'sprite', label: 'Sprite', dotClass: 'bg-violet-400' },
  { category: 'bgm', label: 'BGM', dotClass: 'bg-emerald-400' },
  { category: 'sfx', label: 'SFX', dotClass: 'bg-emerald-400' },
  { category: 'voice', label: 'Voice', dotClass: 'bg-emerald-400' },
  { category: 'ui', label: 'UI', dotClass: 'bg-amber-400' },
];

const AUDIO_BADGE_LABELS: Record<'bgm' | 'sfx' | 'voice', string> = {
  bgm: 'BGM',
  sfx: 'SFX',
  voice: 'Voice',
};

const UNUSED_TITLE = 'Unused — not referenced in scripts or title screen';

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
  onDeleteAsset,
  onRenameSprite,
  onRenameVariant,
  onDeleteSprite,
  onDropFilesOnSprite,
}) => {
  const [selectedVariantBySprite, setSelectedVariantBySprite] = useState<Record<string, string>>(
    {},
  );
  const [openMenuSprite, setOpenMenuSprite] = useState<string | null>(null);
  const [dragOverSprite, setDragOverSprite] = useState<string | null>(null);
  const menuContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!openMenuSprite) return;

    const handleDocMouseDown = (e: MouseEvent) => {
      if (
        menuContainerRef.current &&
        e.target instanceof Node &&
        !menuContainerRef.current.contains(e.target)
      ) {
        setOpenMenuSprite(null);
      }
    };

    const handleDocKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenMenuSprite(null);
      }
    };

    document.addEventListener('mousedown', handleDocMouseDown);
    document.addEventListener('keydown', handleDocKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleDocMouseDown);
      document.removeEventListener('keydown', handleDocKeyDown);
    };
  }, [openMenuSprite]);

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
      <div className="flex flex-col items-center justify-center p-6 text-center text-xs text-neutral-500">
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
      <div className="flex flex-col items-center justify-center p-6 text-center text-xs text-neutral-500">
        <span>No assets match current filters.</span>
      </div>
    );
  }

  const renderCardActions = (asset: AssetRef) => {
    const snippet = generateDslSnippet({ id: asset.id, category: asset.category });
    if (snippet === null && !inGallery) return null;
    const isCopied = copiedAssetId === asset.id;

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
              className="rounded p-1 text-neutral-400 hover:bg-neutral-800 hover:text-white transition"
            >
              {isCopied ? (
                <CheckIcon size={12} className="text-emerald-400" aria-hidden="true" />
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
              className="rounded border border-neutral-800 bg-neutral-900 px-1.5 py-0.5 text-[11px] font-medium text-neutral-300 hover:bg-neutral-800 hover:text-white transition"
            >
              + Insert
            </button>
          </div>
        ) : (
          <span />
        )}
        {inGallery && (
          <div className="flex items-center gap-1">
            <button
              type="button"
              aria-label={`Edit ${asset.id}`}
              title={`Edit ${asset.id}`}
              draggable={false}
              onClick={e => {
                e.stopPropagation();
                if (asset.category === 'sprite' && onEditSprite) {
                  onEditSprite(parseAssetId(asset.id).sprite, asset.id);
                } else {
                  onEditAsset?.(asset);
                }
              }}
              className="rounded p-1 text-neutral-400 hover:bg-neutral-800 hover:text-white transition"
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
              className="rounded p-1 text-neutral-400 hover:bg-red-950/60 hover:text-red-400 transition"
            >
              <TrashIcon size={12} aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
    );
  };

  const renderUnusedBadge = (id: string) =>
    isAssetUnused(id) ? (
      <span title={UNUSED_TITLE} aria-label="Unused asset" className="shrink-0 text-amber-400">
        <AlertTriangleIcon size={11} aria-hidden="true" />
      </span>
    ) : null;

  const renderImageCard = (asset: AssetRef) => {
    const snippet = generateDslSnippet({ id: asset.id, category: asset.category });
    return (
      <div
        key={asset.id}
        data-testid={`asset-item-${asset.id}`}
        draggable={snippet !== null}
        onDragStart={e => {
          if (snippet) e.dataTransfer.setData('text/plain', `${snippet}\n`);
        }}
        className="group flex flex-col rounded-lg border border-neutral-800/90 bg-neutral-950/60 overflow-hidden hover:border-neutral-700 transition"
      >
        <div className="relative aspect-video w-full bg-neutral-900 border-b border-neutral-800 overflow-hidden">
          {selection && (
            <input
              type="checkbox"
              aria-label={`Select ${asset.id}`}
              checked={selection.selectedIds.has(asset.id)}
              onClick={e => e.stopPropagation()}
              onChange={e => selection.onToggle([asset.id], e.target.checked)}
              className="absolute left-1.5 top-1.5 z-10 h-3.5 w-3.5 rounded border-neutral-600 bg-neutral-950/90 accent-sky-500 cursor-pointer"
            />
          )}
          <button
            type="button"
            draggable={false}
            aria-label={`Zoom ${asset.id}`}
            title={`Inspect ${asset.id}`}
            onClick={() => onZoomAsset(asset)}
            className="flex h-full w-full items-center justify-center cursor-pointer focus:outline-hidden"
          >
            {asset.storageUrl ? (
              <img
                src={asset.storageUrl}
                alt={asset.id}
                loading="lazy"
                className="h-full w-full object-cover"
              />
            ) : (
              <ImageIcon size={20} className="text-neutral-500" aria-hidden="true" />
            )}
          </button>
        </div>
        <div className="flex flex-col gap-1.5 p-2">
          <div className="flex items-center justify-between gap-1 min-w-0">
            <span
              className="truncate font-mono text-[11px] font-medium text-neutral-200"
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
    const selectedId = selectedVariantBySprite[group.spriteName];
    const activeVariant =
      group.variants.find(v => v.asset.id === selectedId) ??
      group.variants.find(v => v.asset.id === group.defaultVariantId) ??
      group.variants[0];
    if (!activeVariant) return null;

    const snippet = generateDslSnippet({
      id: activeVariant.asset.id,
      category: activeVariant.asset.category,
    });
    const isMenuOpen = openMenuSprite === group.spriteName;
    const isDropTarget = dragOverSprite === group.spriteName;
    const variantIds = group.variants.map(v => v.asset.id);
    const selectedCount = selection
      ? variantIds.filter(id => selection.selectedIds.has(id)).length
      : 0;
    const allSelected =
      selection !== undefined && variantIds.length > 0 && selectedCount === variantIds.length;
    const isPartial =
      selection !== undefined && selectedCount > 0 && selectedCount < variantIds.length;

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
        className={`relative flex gap-2.5 rounded-lg border p-2.5 transition ${
          isDropTarget
            ? 'border-sky-500 bg-sky-950/30'
            : 'border-neutral-800/90 bg-neutral-950/60 hover:border-neutral-700'
        }`}
      >
        <button
          type="button"
          draggable={false}
          aria-label={`Inspect ${activeVariant.asset.id}`}
          title={`Inspect ${activeVariant.asset.id}`}
          onClick={() => onZoomAsset(activeVariant.asset)}
          className="flex h-20 w-16 shrink-0 items-center justify-center rounded border border-neutral-800 bg-neutral-900 overflow-hidden cursor-pointer"
        >
          {activeVariant.asset.storageUrl ? (
            <img
              src={activeVariant.asset.storageUrl}
              alt={activeVariant.asset.id}
              loading="lazy"
              className="h-full w-full object-contain"
            />
          ) : (
            <ImageIcon
              size={20}
              className="text-neutral-500"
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
                  className="h-3.5 w-3.5 shrink-0 rounded border-neutral-600 bg-neutral-950 accent-sky-500 cursor-pointer"
                />
              )}
              <span className="truncate font-mono text-xs font-semibold text-neutral-100">
                {`${group.spriteName} (${group.variants.length})`}
              </span>
            </div>

            <div
              ref={isMenuOpen ? menuContainerRef : undefined}
              onKeyDown={e => {
                if (isMenuOpen && e.key === 'Escape') {
                  e.preventDefault();
                  e.stopPropagation();
                  setOpenMenuSprite(null);
                }
              }}
              className="relative shrink-0"
            >
              <button
                type="button"
                draggable={false}
                aria-label="Sprite actions"
                title="Sprite actions"
                aria-haspopup="menu"
                aria-expanded={isMenuOpen}
                onClick={e => {
                  e.stopPropagation();
                  setOpenMenuSprite(curr => (curr === group.spriteName ? null : group.spriteName));
                }}
                className="rounded p-1 text-neutral-400 hover:bg-neutral-800 hover:text-white transition"
              >
                <MoreHorizontalIcon size={13} aria-hidden="true" />
              </button>

              {isMenuOpen && (
                <div
                  role="menu"
                  className="absolute right-0 top-full z-30 mt-1 min-w-[160px] rounded-md border border-neutral-700 bg-neutral-900 py-1 shadow-xl"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={e => {
                      e.stopPropagation();
                      setOpenMenuSprite(null);
                      onEditSprite?.(group.spriteName, activeVariant.asset.id);
                    }}
                    className="block w-full px-3 py-1.5 text-left text-xs text-neutral-200 hover:bg-neutral-800 hover:text-white transition"
                  >
                    Edit sprite…
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={e => {
                      e.stopPropagation();
                      setOpenMenuSprite(null);
                      onRenameSprite?.(group.spriteName);
                    }}
                    className="block w-full px-3 py-1.5 text-left text-xs text-neutral-200 hover:bg-neutral-800 hover:text-white transition"
                  >
                    Rename sprite…
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={e => {
                      e.stopPropagation();
                      setOpenMenuSprite(null);
                      onDeleteSprite?.(group.spriteName);
                    }}
                    className="block w-full px-3 py-1.5 text-left text-xs text-red-300 hover:bg-neutral-800 transition"
                  >
                    Delete Sprite…
                  </button>
                  <div role="separator" className="my-1 border-t border-neutral-800" />
                  <div className="px-3 py-1 text-[11px] font-medium text-neutral-400">
                    {`Selected: ${activeVariant.label}`}
                  </div>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={e => {
                      e.stopPropagation();
                      setOpenMenuSprite(null);
                      onRenameVariant?.(activeVariant.asset);
                    }}
                    className="block w-full px-3 py-1.5 text-left text-xs text-neutral-200 hover:bg-neutral-800 hover:text-white transition"
                  >
                    Rename variant…
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={e => {
                      e.stopPropagation();
                      setOpenMenuSprite(null);
                      onDeleteAsset(activeVariant.asset);
                    }}
                    className="block w-full px-3 py-1.5 text-left text-xs text-red-300 hover:bg-neutral-800 transition"
                  >
                    Delete variant…
                  </button>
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
                  className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[11px] transition ${
                    isSelected
                      ? 'border-neutral-400 bg-neutral-800 text-white'
                      : v.isShadowed
                        ? 'border-amber-700/70 bg-amber-950/40 text-amber-200 hover:border-amber-600'
                        : isSearchMatch
                          ? 'border-sky-500/80 bg-sky-950/50 text-sky-200'
                          : 'border-neutral-800 bg-neutral-900 text-neutral-300 hover:border-neutral-700 hover:text-white'
                  }`}
                >
                  {(v.isShadowed || v.isUnused) && (
                    <AlertTriangleIcon
                      size={11}
                      className="shrink-0 text-amber-400"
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
                    className="h-3.5 w-3.5 shrink-0 rounded border-neutral-600 bg-neutral-950 accent-sky-500 cursor-pointer"
                  />
                  {variantButton}
                </div>
              ) : (
                variantButton
              );
            })}
          </div>

          <div className="mt-auto">{renderCardActions(activeVariant.asset)}</div>
        </div>
      </div>
    );
  };

  const renderAudioStrip = (asset: AssetRef, category: 'bgm' | 'sfx' | 'voice') => {
    const snippet = generateDslSnippet({ id: asset.id, category: asset.category });
    const isAuditioning = auditioningAssetId === asset.id;

    return (
      <div
        key={asset.id}
        data-testid={`asset-item-${asset.id}`}
        draggable={snippet !== null}
        onDragStart={e => {
          if (snippet) e.dataTransfer.setData('text/plain', `${snippet}\n`);
        }}
        className="flex items-center gap-2 rounded-lg border border-neutral-800/90 bg-neutral-950/60 px-2.5 py-2 hover:border-neutral-700 transition"
      >
        {selection && (
          <input
            type="checkbox"
            aria-label={`Select ${asset.id}`}
            checked={selection.selectedIds.has(asset.id)}
            onClick={e => e.stopPropagation()}
            onChange={e => selection.onToggle([asset.id], e.target.checked)}
            className="h-3.5 w-3.5 shrink-0 rounded border-neutral-600 bg-neutral-950 accent-sky-500 cursor-pointer"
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
          className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border transition ${
            isAuditioning
              ? 'border-sky-600 bg-sky-950 text-sky-300'
              : 'border-neutral-700 bg-neutral-900 text-neutral-300 hover:border-neutral-500 hover:text-white'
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
              className="truncate font-mono text-[11px] font-medium text-neutral-200"
              title={asset.id}
            >
              {asset.id}
            </span>
            {renderUnusedBadge(asset.id)}
          </div>
          <div>
            <span className="inline-block rounded bg-neutral-900 border border-neutral-800 px-1.5 py-0.2 text-[10px] text-neutral-400">
              {AUDIO_BADGE_LABELS[category]}
            </span>
          </div>
        </div>

        <div className="shrink-0">{renderCardActions(asset)}</div>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {SECTION_ORDER.map(({ category, label, dotClass }) => {
        if (category === 'sprite') {
          if (filteredSprites.length === 0) return null;
          const variantCount = filteredSprites.reduce((sum, g) => sum + g.variants.length, 0);
          return (
            <section key={category} className="space-y-2">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-neutral-400">
                <span className={`h-2 w-2 rounded-full ${dotClass}`} aria-hidden="true" />
                <span>{`${label} · ${variantCount}`}</span>
              </div>
              <div className={inGallery ? 'grid grid-cols-1 md:grid-cols-2 gap-3' : 'space-y-2'}>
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
            ? 'grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3'
            : 'grid grid-cols-2 gap-2'
          : inGallery
            ? 'grid grid-cols-1 md:grid-cols-2 gap-2.5'
            : 'space-y-2';

        return (
          <section key={category} className="space-y-2">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-neutral-400">
              <span className={`h-2 w-2 rounded-full ${dotClass}`} aria-hidden="true" />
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
    </div>
  );
};
