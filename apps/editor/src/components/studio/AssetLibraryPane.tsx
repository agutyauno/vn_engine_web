import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { AssetCategory, AssetRef, Project } from '@vn-engine/shared-types';
import { parseAssetId } from '@vn-engine/dsl-compiler';
import {
  AlertTriangleIcon,
  BanIcon,
  CheckIcon,
  ChevronDownIcon,
  FolderIcon,
  MaximizeIcon,
  PlusIcon,
  SearchIcon,
  UploadIcon,
  XIcon,
} from '../common/Icons';
import {
  AssetBulkActionBar,
  BulkCategoryDialog,
  BulkDeleteDialog,
  CleanupUnusedDialog,
  getCleanupUnusedButtonState,
} from './AssetBulkActions';
import { SafeDeleteModal, type DeleteTarget } from './SafeDeleteModal';
import { RenameAssetDialog, type RenameTarget } from './RenameAssetDialog';
import { EditAssetModal } from './EditAssetModal';
import { EditCharacterModal } from './EditCharacterModal';
import { AssetImportDialog, type AssetImportPrefill } from './AssetImportDialog';
import { StickyAudioPlayer } from './StickyAudioPlayer';
import { AssetLibraryView } from './AssetLibraryView';
import { AssetGalleryModal } from './AssetGalleryModal';
import type { AssetUsageIndex } from '../../core/services/assetUsage';
import type { RenameAssetResult } from '../../core/stores/projectStore';
import {
  AUDIO_EXTENSIONS,
  IMAGE_EXTENSIONS,
  type AssetImportContext,
} from '../../core/utils/assetImport';
import { collectDroppedFiles, filterFolderFiles } from '../../core/utils/folderImport';
import { generateDslSnippet } from '../../core/utils/dslSnippetGenerator';
import { useEditorUIStore, type AssetSortOption } from '../../core/stores/uiStore';

const ASSET_FILE_ACCEPT = [...IMAGE_EXTENSIONS, ...AUDIO_EXTENSIONS]
  .map(ext => `.${ext}`)
  .join(',');

const CATEGORY_OPTIONS: ReadonlyArray<{ value: AssetCategory | 'all'; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'background', label: 'Background' },
  { value: 'sprite', label: 'Sprite' },
  { value: 'bgm', label: 'BGM' },
  { value: 'sfx', label: 'SFX' },
  { value: 'voice', label: 'Voice' },
  { value: 'ui', label: 'UI' },
];

const SORT_OPTIONS: ReadonlyArray<{ value: AssetSortOption; label: string }> = [
  { value: 'name_asc', label: 'A–Z' },
  { value: 'name_desc', label: 'Z–A' },
  { value: 'size_desc', label: 'Largest' },
  { value: 'size_asc', label: 'Smallest' },
];

const SORT_LABELS: Record<AssetSortOption, string> = {
  name_asc: 'A–Z',
  name_desc: 'Z–A',
  size_desc: 'Largest',
  size_asc: 'Smallest',
};

interface EditingAssetState {
  asset: AssetRef;
  sessionKey: number;
}

interface EditingSpriteState {
  sprite: string;
  initialVariantId?: string;
  sessionKey: number;
}

function useMenuDismiss(
  isOpen: boolean,
  menuRef: React.RefObject<HTMLElement | null>,
  onDismiss: () => void,
) {
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;

  useEffect(() => {
    if (!isOpen) return;

    const handleDocMouseDown = (e: MouseEvent) => {
      if (menuRef.current && e.target instanceof Node && !menuRef.current.contains(e.target)) {
        onDismissRef.current();
      }
    };

    const handleDocKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onDismissRef.current();
      }
    };

    document.addEventListener('mousedown', handleDocMouseDown);
    document.addEventListener('keydown', handleDocKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleDocMouseDown);
      document.removeEventListener('keydown', handleDocKeyDown);
    };
  }, [isOpen, menuRef]);
}

export interface AssetLibraryPaneProps {
  project: Project;
  assetUsage?: AssetUsageIndex | null;
  assetUsageStale?: boolean;
  quickFixAsset?: {
    id: string;
    category?: AssetCategory;
    requestId: number;
    pickerOpened?: boolean;
  } | null;
  onQuickFixPickerOpened?: (requestId: number) => void;
  onClearQuickFix?: () => void;
  onAddAsset?: (asset: AssetRef, fileBlob?: Blob) => void;
  onUpdateAsset?: (asset: AssetRef, fileBlob?: Blob) => void;
  onDeleteAsset?: (assetId: string) => void;
  onDeleteSprite?: (spriteName: string) => void;
  onDeleteAssets?: (ids: string[]) => void | Promise<void>;
  onChangeAssetsCategory?: (ids: string[], category: AssetCategory) => void | Promise<void>;
  onRenameAsset?: (oldId: string, newId: string) => Promise<RenameAssetResult>;
  onRenameSprite?: (oldName: string, newName: string) => Promise<RenameAssetResult>;
  onJumpToReference?: (ref: { fileId: string; line: number; column: number }) => void;
  onInsertSnippet?: (snippet: string) => void;
}

export const AssetLibraryPane: React.FC<AssetLibraryPaneProps> = ({
  project,
  assetUsage = null,
  assetUsageStale = false,
  quickFixAsset,
  onQuickFixPickerOpened,
  onClearQuickFix,
  onAddAsset,
  onUpdateAsset,
  onDeleteAsset,
  onDeleteSprite,
  onDeleteAssets,
  onChangeAssetsCategory,
  onRenameAsset,
  onRenameSprite,
  onJumpToReference,
  onInsertSnippet,
}) => {
  const filter = useEditorUIStore(s => s.assetLibraryFilter);
  const setAssetLibraryFilter = useEditorUIStore(s => s.setAssetLibraryFilter);

  const [isGalleryOpen, setIsGalleryOpen] = useState(false);
  const [isAddMenuOpen, setIsAddMenuOpen] = useState(false);
  const [isFilterMenuOpen, setIsFilterMenuOpen] = useState(false);
  const [editingAsset, setEditingAsset] = useState<EditingAssetState | null>(null);
  const [editingSprite, setEditingSprite] = useState<EditingSpriteState | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);
  const [renameTarget, setRenameTarget] = useState<RenameTarget | null>(null);
  const [copiedAssetId, setCopiedAssetId] = useState<string | null>(null);
  const [isSelecting, setIsSelecting] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [isBulkDeleteOpen, setIsBulkDeleteOpen] = useState(false);
  const [isBulkCategoryOpen, setIsBulkCategoryOpen] = useState(false);
  const [isCleanupUnusedOpen, setIsCleanupUnusedOpen] = useState(false);

  // Luồng nhập hàng loạt (Pha C1)
  const [isImportDialogOpen, setIsImportDialogOpen] = useState(false);
  const [importFiles, setImportFiles] = useState<File[]>([]);
  const [importContext, setImportContext] = useState<AssetImportContext | undefined>(undefined);
  const [importPrefill, setImportPrefill] = useState<AssetImportPrefill | undefined>(undefined);
  const [isDragging, setIsDragging] = useState(false);

  // Nghe thử âm thanh & Lightbox xem ảnh
  const [auditioningAsset, setAuditioningAsset] = useState<AssetRef | null>(null);
  const [lightboxAsset, setLightboxAsset] = useState<AssetRef | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const pendingPickerContextRef = useRef<AssetImportContext | undefined>(undefined);
  const pendingPickerPrefillRef = useRef<AssetImportPrefill | undefined>(undefined);
  const lastQuickFixRequestIdRef = useRef<number | null>(null);
  const onQuickFixPickerOpenedRef = useRef(onQuickFixPickerOpened);
  onQuickFixPickerOpenedRef.current = onQuickFixPickerOpened;
  const editAssetSessionRef = useRef(0);
  const editSpriteSessionRef = useRef(0);
  const addMenuRef = useRef<HTMLDivElement>(null);
  const filterMenuRef = useRef<HTMLDivElement>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    folderInputRef.current?.setAttribute('webkitdirectory', '');
    return () => {
      isMountedRef.current = false;
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  useMenuDismiss(isFilterMenuOpen, filterMenuRef, () => setIsFilterMenuOpen(false));
  useMenuDismiss(isAddMenuOpen, addMenuRef, () => setIsAddMenuOpen(false));

  const normalizedUsage = assetUsage ?? null;
  // Chỉ mục cũ có thể thiếu chỗ dùng vừa thêm: hai hộp xoá coi như chưa kiểm tra xong
  const deleteDialogUsage = assetUsageStale ? null : normalizedUsage;
  const unusedActive = filter.unusedOnly && normalizedUsage !== null;
  const activeCategoryLabel =
    CATEGORY_OPTIONS.find(opt => opt.value === filter.category)?.label ?? 'All';
  const activeSortLabel = SORT_LABELS[filter.sort];
  const filterButtonLabel = `${activeCategoryLabel} · ${activeSortLabel}${
    unusedActive ? ' · Unused' : ''
  }`;
  const projectAssets = project.assets || [];
  const unusedAssets = useMemo(() => {
    if (!normalizedUsage) return [];
    return projectAssets
      .filter(a => normalizedUsage.unused.has(a.id))
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }, [projectAssets, normalizedUsage]);
  const cleanupButtonState = getCleanupUnusedButtonState(unusedAssets.length, assetUsageStale);
  const activeAuditioningAsset = auditioningAsset
    ? (projectAssets.find(a => a.id === auditioningAsset.id) ?? null)
    : null;

  // Luôn cắt lựa chọn theo các asset hiện còn trong project.assets.
  const activeSelectedIds = useMemo(() => {
    if (selectedIds.size === 0) return selectedIds;
    const existingIds = new Set(projectAssets.map(a => a.id));
    const next = new Set<string>();
    for (const id of selectedIds) {
      if (existingIds.has(id)) {
        next.add(id);
      }
    }
    return next;
  }, [selectedIds, projectAssets]);

  const selectedAssets = useMemo(
    () => projectAssets.filter(a => activeSelectedIds.has(a.id)),
    [projectAssets, activeSelectedIds],
  );

  useEffect(() => {
    if (activeSelectedIds.size !== selectedIds.size) {
      setSelectedIds(activeSelectedIds);
    }
    if (selectedAssets.length === 0) {
      setIsBulkDeleteOpen(false);
      setIsBulkCategoryOpen(false);
    }
  }, [activeSelectedIds, selectedIds.size, selectedAssets.length]);

  const handleToggleSelectMode = () => {
    setIsSelecting(curr => {
      if (curr) {
        setSelectedIds(new Set());
      }
      return !curr;
    });
  };

  const handleDoneSelecting = () => {
    setIsSelecting(false);
    setSelectedIds(new Set());
  };

  const handleToggleSelectIds = (ids: string[], selected: boolean) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      for (const id of ids) {
        if (selected) {
          next.add(id);
        } else {
          next.delete(id);
        }
      }
      return next;
    });
  };

  const closeEditingSpriteIfEmpty = (deletedIds: ReadonlyArray<string>) => {
    if (!editingSprite) return;
    const deletedSet = new Set(deletedIds);
    const hasRemaining = projectAssets.some(
      a =>
        a.category === 'sprite' &&
        parseAssetId(a.id).sprite === editingSprite.sprite &&
        !deletedSet.has(a.id),
    );
    if (!hasRemaining) {
      setEditingSprite(null);
    }
  };

  const handleConfirmBulkDelete = () => {
    const idsToDelete = selectedAssets.map(a => a.id);
    if (idsToDelete.length === 0) return;
    void onDeleteAssets?.(idsToDelete);
    setSelectedIds(new Set());
    setIsBulkDeleteOpen(false);
    closeEditingSpriteIfEmpty(idsToDelete);
  };

  const handleOpenCleanupUnused = () => {
    if (cleanupButtonState.disabled) return;
    setIsCleanupUnusedOpen(true);
  };

  const handleConfirmCleanupUnused = (idsToDelete: string[]) => {
    if (idsToDelete.length === 0 || assetUsageStale) return;
    void onDeleteAssets?.(idsToDelete);
    setIsCleanupUnusedOpen(false);
    closeEditingSpriteIfEmpty(idsToDelete);
  };

  const handleApplyBulkCategory = (category: AssetCategory) => {
    const idsToUpdate = selectedAssets.map(a => a.id);
    if (idsToUpdate.length === 0) return;
    void onChangeAssetsCategory?.(idsToUpdate, category);
    setSelectedIds(new Set());
    setIsBulkCategoryOpen(false);
  };

  const openEditAsset = (asset: AssetRef) => {
    editAssetSessionRef.current += 1;
    setEditingAsset({
      asset,
      sessionKey: editAssetSessionRef.current,
    });
  };

  const openEditSprite = (spriteName: string, initialVariantId?: string) => {
    editSpriteSessionRef.current += 1;
    setEditingSprite({
      sprite: spriteName,
      ...(initialVariantId !== undefined ? { initialVariantId } : {}),
      sessionKey: editSpriteSessionRef.current,
    });
  };

  const triggerFilePicker = (context?: AssetImportContext, prefill?: AssetImportPrefill) => {
    pendingPickerContextRef.current = context;
    pendingPickerPrefillRef.current = prefill;
    fileInputRef.current?.click();
  };

  useEffect(() => {
    if (!quickFixAsset || quickFixAsset.pickerOpened) return;
    if (lastQuickFixRequestIdRef.current === quickFixAsset.requestId) return;
    lastQuickFixRequestIdRef.current = quickFixAsset.requestId;
    triggerFilePicker(undefined, {
      id: quickFixAsset.id,
      ...(quickFixAsset.category !== undefined ? { category: quickFixAsset.category } : {}),
    });
    onQuickFixPickerOpenedRef.current?.(quickFixAsset.requestId);
  }, [quickFixAsset]);

  const openImportWithFiles = (
    incoming: FileList | File[] | null | undefined,
    context?: AssetImportContext,
    prefill?: AssetImportPrefill,
  ) => {
    const picked = incoming ? Array.from(incoming) : [];
    if (picked.length === 0) return;
    setImportFiles(picked);
    setImportContext(context);
    setImportPrefill(prefill);
    setIsImportDialogOpen(true);
  };

  const handleUploadFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const context = pendingPickerContextRef.current;
    const prefill = pendingPickerPrefillRef.current;
    pendingPickerContextRef.current = undefined;
    pendingPickerPrefillRef.current = undefined;
    openImportWithFiles(e.target.files, context, prefill);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleUploadFolderChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const filtered = e.target.files ? filterFolderFiles(Array.from(e.target.files)) : [];
    openImportWithFiles(filtered);
    if (folderInputRef.current) {
      folderInputRef.current.value = '';
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    if (!e.dataTransfer) return;
    void collectDroppedFiles(e.dataTransfer).then(
      files => {
        if (isMountedRef.current) {
          openImportWithFiles(files);
        }
      },
      () => {
        // Bỏ qua nếu trình duyệt không đọc được entry từ thao tác kéo thả
      },
    );
  };

  const handleCopySnippet = (asset: AssetRef, e: React.MouseEvent) => {
    e.stopPropagation();
    const snippet = generateDslSnippet({ id: asset.id, category: asset.category });
    if (!snippet || !navigator.clipboard) return;
    navigator.clipboard.writeText(snippet);
    setCopiedAssetId(asset.id);
    if (copyTimerRef.current !== null) {
      clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = setTimeout(() => {
      setCopiedAssetId(curr => (curr === asset.id ? null : curr));
    }, 1500);
  };

  const handleInsert = (asset: AssetRef, e: React.MouseEvent) => {
    e.stopPropagation();
    const snippet = generateDslSnippet({ id: asset.id, category: asset.category });
    if (snippet) {
      onInsertSnippet?.(snippet);
    }
  };

  const handleToggleAudition = (asset: AssetRef) => {
    setAuditioningAsset(curr => (curr?.id === asset.id ? null : asset));
  };

  const handleZoomAsset = (asset: AssetRef) => {
    if (asset.storageUrl) {
      setLightboxAsset(asset);
    }
  };

  const hasNestedModalOpen =
    isImportDialogOpen ||
    editingAsset !== null ||
    editingSprite !== null ||
    deleteTarget !== null ||
    renameTarget !== null ||
    lightboxAsset !== null ||
    isBulkDeleteOpen ||
    isBulkCategoryOpen ||
    isCleanupUnusedOpen;

  return (
    <div
      data-testid="pane-asset-library"
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={`relative flex h-full flex-1 min-w-0 w-full flex-col border-r text-tf-chrome-ink-2 select-none transition-colors ${
        isDragging
          ? 'border-tf-chrome-active-bd bg-tf-chrome-active-bg/20'
          : 'border-tf-chrome-border bg-tf-chrome-bg'
      }`}
    >
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept={ASSET_FILE_ACCEPT}
        data-testid="asset-file-input"
        className="hidden"
        onChange={handleUploadFileChange}
      />
      <input
        ref={folderInputRef}
        type="file"
        multiple
        data-testid="asset-folder-input"
        className="hidden"
        onChange={handleUploadFolderChange}
      />

      {/* Toolbar */}
      <div
        data-testid="asset-toolbar-grid"
        className="border-b border-tf-chrome-border-strong px-2.5 pt-[9px] pb-[7px] grid grid-cols-[minmax(0,1fr)_auto] items-center gap-1.5 shrink-0"
      >
        <div className="relative min-w-0">
          <SearchIcon
            size={13}
            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-tf-chrome-muted"
            aria-hidden="true"
          />
          <input
            type="text"
            data-testid="input-asset-search"
            aria-label="Search assets"
            value={filter.query}
            onChange={e => setAssetLibraryFilter({ query: e.target.value })}
            placeholder="Search assets"
            className="h-[30px] w-full rounded-[7px] border border-tf-chrome-input-border bg-tf-chrome-card pl-7 pr-2.5 text-tf-sm text-tf-chrome-ink placeholder-tf-chrome-muted focus:border-tf-chrome-border-strong focus:outline-hidden transition"
          />
        </div>

        <div className="flex items-center gap-1.5">
          <div ref={addMenuRef} className="relative shrink-0">
            <button
              type="button"
              data-testid="btn-add-asset"
              draggable={false}
              aria-haspopup="menu"
              aria-expanded={isAddMenuOpen}
              onClick={() => {
                setIsFilterMenuOpen(false);
                setIsAddMenuOpen(open => !open);
              }}
              title="Add assets"
              className="tf-asset-add-btn flex h-[30px] shrink-0 items-center gap-1 rounded-[7px] bg-tf-apricot px-2.5 text-tf-sm font-semibold text-tf-apricot-on hover:bg-tf-apricot-hover transition"
            >
              <PlusIcon size={13} aria-hidden="true" />
              <span>Add</span>
            </button>

            {isAddMenuOpen && (
              <div
                role="menu"
                className="absolute right-0 top-full z-40 mt-1 flex min-w-[144px] flex-col gap-0.5 rounded-[7px] border border-tf-chrome-input-border bg-tf-chrome-card p-1 text-tf-chrome-ink shadow-tf-float"
              >
                <button
                  type="button"
                  role="menuitem"
                  data-testid="menu-add-files"
                  onClick={() => {
                    setIsAddMenuOpen(false);
                    triggerFilePicker();
                  }}
                  className="flex w-full items-center gap-2 rounded-[5px] border-none bg-transparent px-2.5 py-1.5 text-left text-tf-xs font-semibold text-tf-chrome-ink hover:bg-tf-chrome-hover cursor-pointer transition-colors"
                >
                  <UploadIcon
                    size={12}
                    aria-hidden="true"
                    className="shrink-0 text-tf-chrome-muted"
                  />
                  <span>Files…</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  data-testid="menu-add-folder"
                  onClick={() => {
                    setIsAddMenuOpen(false);
                    folderInputRef.current?.click();
                  }}
                  className="flex w-full items-center gap-2 rounded-[5px] border-none bg-transparent px-2.5 py-1.5 text-left text-tf-xs font-semibold text-tf-chrome-ink hover:bg-tf-chrome-hover cursor-pointer transition-colors"
                >
                  <FolderIcon
                    size={12}
                    aria-hidden="true"
                    className="shrink-0 text-tf-chrome-muted"
                  />
                  <span>Folder…</span>
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            draggable={false}
            aria-label="Expand asset gallery"
            title="Expand Asset Studio"
            onClick={() => setIsGalleryOpen(true)}
            className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[7px] border border-tf-chrome-border-strong bg-tf-chrome-card text-tf-chrome-ink hover:bg-tf-chrome-hover transition"
          >
            <MaximizeIcon size={13} aria-hidden="true" />
          </button>
        </div>

        <div ref={filterMenuRef} className="relative min-w-0">
          <button
            type="button"
            data-testid="select-asset-category-filter"
            aria-label={`Filter and sort assets: ${filterButtonLabel}`}
            title={filterButtonLabel}
            aria-haspopup="menu"
            aria-expanded={isFilterMenuOpen}
            onClick={() => {
              setIsAddMenuOpen(false);
              setIsFilterMenuOpen(open => !open);
            }}
            className={`flex h-7 w-full items-center justify-between gap-1.5 rounded-[7px] border px-2 text-tf-xs font-semibold cursor-pointer transition ${
              unusedActive
                ? 'border-tf-warning-bd bg-tf-warning/25 text-tf-warning-bg hover:bg-tf-warning/35'
                : 'border-tf-chrome-input-border bg-tf-chrome-card text-tf-chrome-ink hover:bg-tf-chrome-hover'
            }`}
          >
            <span className="truncate">{filterButtonLabel}</span>
            <ChevronDownIcon
              size={12}
              aria-hidden="true"
              className={`shrink-0 transition-transform ${
                unusedActive ? 'text-tf-warning-bg' : 'text-tf-chrome-muted'
              } ${isFilterMenuOpen ? 'rotate-180' : ''}`}
            />
          </button>

          {isFilterMenuOpen && (
            <div
              role="menu"
              aria-label="Filter and sort assets"
              className="absolute left-0 top-full z-40 mt-1 flex max-h-[70vh] min-w-[176px] flex-col gap-0.5 overflow-y-auto rounded-[7px] border border-tf-chrome-input-border bg-tf-chrome-card p-1 text-tf-chrome-ink shadow-tf-float"
            >
              <div role="group" aria-label="Category" className="flex flex-col gap-0.5">
                <div className="px-2.5 pt-1 pb-0.5 text-[10px] font-bold uppercase tracking-wider text-tf-chrome-muted">
                  Category
                </div>
                {CATEGORY_OPTIONS.map(opt => {
                  const selected = filter.category === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="menuitemradio"
                      aria-checked={selected}
                      onClick={() => {
                        setAssetLibraryFilter({ category: opt.value });
                        setIsFilterMenuOpen(false);
                      }}
                      className={`flex w-full items-center gap-2 rounded-[5px] border-none px-2.5 py-1.5 text-left text-tf-xs font-semibold cursor-pointer transition-colors ${
                        selected
                          ? 'bg-tf-chrome-active-bg text-tf-chrome-active-fg'
                          : 'bg-transparent text-tf-chrome-ink hover:bg-tf-chrome-hover'
                      }`}
                    >
                      <CheckIcon
                        size={12}
                        aria-hidden="true"
                        className={
                          selected ? 'shrink-0 text-tf-chrome-active-fg' : 'shrink-0 opacity-0'
                        }
                      />
                      <span>{opt.label}</span>
                    </button>
                  );
                })}
              </div>

              <div className="my-0.5 h-px bg-tf-chrome-border" role="separator" />

              <div role="group" aria-label="Sort" className="flex flex-col gap-0.5">
                <div className="px-2.5 pt-1 pb-0.5 text-[10px] font-bold uppercase tracking-wider text-tf-chrome-muted">
                  Sort
                </div>
                {SORT_OPTIONS.map(opt => {
                  const selected = filter.sort === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="menuitemradio"
                      aria-checked={selected}
                      onClick={() => {
                        setAssetLibraryFilter({ sort: opt.value });
                        setIsFilterMenuOpen(false);
                      }}
                      className={`flex w-full items-center gap-2 rounded-[5px] border-none px-2.5 py-1.5 text-left text-tf-xs font-semibold cursor-pointer transition-colors ${
                        selected
                          ? 'bg-tf-chrome-active-bg text-tf-chrome-active-fg'
                          : 'bg-transparent text-tf-chrome-ink hover:bg-tf-chrome-hover'
                      }`}
                    >
                      <CheckIcon
                        size={12}
                        aria-hidden="true"
                        className={
                          selected ? 'shrink-0 text-tf-chrome-active-fg' : 'shrink-0 opacity-0'
                        }
                      />
                      <span>{opt.label}</span>
                    </button>
                  );
                })}
              </div>

              <div className="my-0.5 h-px bg-tf-chrome-border" role="separator" />

              <button
                type="button"
                data-testid="menu-filter-unused"
                role="menuitemcheckbox"
                aria-checked={unusedActive}
                disabled={normalizedUsage === null}
                title={
                  normalizedUsage === null
                    ? 'Waiting for the script check to finish'
                    : 'Show unused assets only'
                }
                onClick={() => {
                  setAssetLibraryFilter({ unusedOnly: !filter.unusedOnly });
                  setIsFilterMenuOpen(false);
                }}
                className={`flex w-full items-center justify-between gap-2 rounded-[5px] border-none px-2.5 py-1.5 text-left text-tf-xs font-semibold transition-colors ${
                  normalizedUsage === null
                    ? 'bg-transparent text-tf-chrome-muted cursor-not-allowed opacity-60'
                    : unusedActive
                      ? 'bg-tf-warning/25 text-tf-warning-bg cursor-pointer hover:bg-tf-warning/35'
                      : 'bg-transparent text-tf-chrome-ink hover:bg-tf-chrome-hover cursor-pointer'
                }`}
              >
                <span className="flex items-center gap-2">
                  <CheckIcon
                    size={12}
                    aria-hidden="true"
                    className={unusedActive ? 'shrink-0 text-tf-warning-bg' : 'shrink-0 opacity-0'}
                  />
                  <span>Unused only</span>
                </span>
                <BanIcon
                  size={12}
                  aria-hidden="true"
                  className={
                    unusedActive ? 'shrink-0 text-tf-warning-bg' : 'shrink-0 text-tf-chrome-muted'
                  }
                />
              </button>
            </div>
          )}
        </div>

        <button
          type="button"
          data-testid="btn-select-assets"
          draggable={false}
          aria-pressed={isSelecting}
          title={isSelecting ? 'Exit select mode' : 'Select multiple assets'}
          onClick={handleToggleSelectMode}
          className={`flex h-7 w-full items-center justify-center gap-1 rounded-[7px] border px-2 text-tf-xs font-semibold cursor-pointer transition ${
            isSelecting
              ? 'border-tf-chrome-active-bd/70 bg-tf-chrome-active-bg/50 text-tf-chrome-active-fg'
              : 'border-tf-chrome-border-strong bg-tf-chrome-card text-tf-chrome-ink hover:bg-tf-chrome-hover'
          }`}
        >
          <CheckIcon size={12} aria-hidden="true" />
          <span>Select</span>
        </button>
      </div>

      {/* Unused Cleanup Row */}
      {unusedActive && (
        <div
          data-testid="unused-cleanup-row"
          className="flex items-center justify-between gap-2 border-b border-tf-chrome-border bg-tf-chrome-header/60 px-3 py-1.5 text-tf-xs shrink-0"
        >
          <span className="font-semibold text-tf-chrome-ink-2 tabular-nums">{`${unusedAssets.length} unused`}</span>
          <button
            type="button"
            data-testid="btn-cleanup-unused"
            disabled={cleanupButtonState.disabled}
            title={cleanupButtonState.title}
            onClick={handleOpenCleanupUnused}
            className="rounded-[6px] border border-tf-warning-bd bg-tf-warning/20 px-2 py-0.5 text-tf-xs font-semibold text-tf-warning-bg hover:bg-tf-warning/30 hover:text-tf-chrome-ink disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer transition"
          >
            Clean up unused…
          </button>
        </div>
      )}

      {/* Quick Fix Pending Notification */}
      {quickFixAsset && (
        <div
          data-testid="quickfix-pending-badge"
          className="mx-3 mt-3 flex items-center justify-between gap-2 rounded-[7px] border border-tf-warning-bd bg-tf-warning/20 p-2 text-tf-xs text-tf-warning-bg shrink-0"
        >
          <div className="flex items-center gap-1.5 overflow-hidden">
            <AlertTriangleIcon
              size={14}
              className="shrink-0 text-tf-warning-bg"
              aria-hidden="true"
            />
            <span className="truncate font-tf-mono font-semibold">
              {`Uncreated: ${quickFixAsset.id}`}
            </span>
          </div>
          <button
            type="button"
            data-testid="btn-quickfix-create-asset"
            draggable={false}
            onClick={() =>
              triggerFilePicker(undefined, {
                id: quickFixAsset.id,
                ...(quickFixAsset.category !== undefined
                  ? { category: quickFixAsset.category }
                  : {}),
              })
            }
            className="shrink-0 rounded-[6px] bg-tf-warning/20 px-2 py-0.5 text-tf-xs font-semibold text-tf-warning-bg hover:bg-tf-warning/30 cursor-pointer transition"
          >
            Import…
          </button>
        </div>
      )}

      {/* Asset Sections */}
      <div className="flex-1 overflow-y-auto p-3 space-y-4">
        <AssetLibraryView
          assets={projectAssets}
          filter={filter}
          assetUsage={normalizedUsage}
          auditioningAssetId={activeAuditioningAsset?.id ?? null}
          copiedAssetId={copiedAssetId}
          inGallery={false}
          selection={
            isSelecting
              ? { selectedIds: activeSelectedIds, onToggle: handleToggleSelectIds }
              : undefined
          }
          onZoomAsset={handleZoomAsset}
          onToggleAudition={handleToggleAudition}
          onCopySnippet={handleCopySnippet}
          onInsertSnippet={handleInsert}
          onEditAsset={asset => {
            if (asset.category === 'sprite') {
              openEditSprite(parseAssetId(asset.id).sprite, asset.id);
            } else {
              openEditAsset(asset);
            }
          }}
          onEditSprite={openEditSprite}
          onRenameAsset={asset => setRenameTarget({ mode: 'asset', id: asset.id })}
          onDeleteAsset={asset => setDeleteTarget({ mode: 'asset', id: asset.id })}
          onRenameSprite={spriteName => setRenameTarget({ mode: 'sprite', sprite: spriteName })}
          onRenameVariant={asset => setRenameTarget({ mode: 'variant', id: asset.id })}
          onDeleteSprite={spriteName => setDeleteTarget({ mode: 'sprite', sprite: spriteName })}
          onDropFilesOnSprite={(spriteName, files) =>
            openImportWithFiles(files, { sprite: spriteName })
          }
        />

        <div className="rounded-[8px] border border-dashed border-tf-chrome-border bg-tf-chrome-header/40 px-3 py-3 text-center text-tf-xs text-tf-chrome-muted">
          Drop PNG, WebP, OGG, MP3 here to import
        </div>
      </div>

      {/* Sticky Mini Audio Player */}
      {activeAuditioningAsset && (
        <StickyAudioPlayer
          asset={activeAuditioningAsset}
          onClose={() => setAuditioningAsset(null)}
        />
      )}

      {/* Bulk Action Bar */}
      {isSelecting && (
        <AssetBulkActionBar
          selectedAssets={selectedAssets}
          onRequestDelete={() => setIsBulkDeleteOpen(true)}
          onRequestChangeCategory={() => setIsBulkCategoryOpen(true)}
          onDone={handleDoneSelecting}
        />
      )}

      {/* Expanded Asset Gallery Modal */}
      <AssetGalleryModal
        isOpen={isGalleryOpen}
        assets={projectAssets}
        filter={filter}
        assetUsage={normalizedUsage}
        assetUsageStale={assetUsageStale}
        auditioningAssetId={activeAuditioningAsset?.id ?? null}
        copiedAssetId={copiedAssetId}
        hasNestedModalOpen={hasNestedModalOpen}
        isSelecting={isSelecting}
        selectedIds={activeSelectedIds}
        selectedAssets={selectedAssets}
        onToggleSelectMode={handleToggleSelectMode}
        onToggleSelectIds={handleToggleSelectIds}
        onRequestBulkDelete={() => setIsBulkDeleteOpen(true)}
        onRequestBulkCategory={() => setIsBulkCategoryOpen(true)}
        onDoneSelecting={handleDoneSelecting}
        onRequestCleanupUnused={handleOpenCleanupUnused}
        onFilterChange={setAssetLibraryFilter}
        onClose={() => setIsGalleryOpen(false)}
        onTriggerAdd={() => triggerFilePicker()}
        onDropFiles={files => openImportWithFiles(files)}
        onDropFilesOnSprite={(spriteName, files) =>
          openImportWithFiles(files, { sprite: spriteName })
        }
        onZoomAsset={handleZoomAsset}
        onToggleAudition={handleToggleAudition}
        onCopySnippet={handleCopySnippet}
        onInsertSnippet={handleInsert}
        onEditAsset={asset => {
          if (asset.category === 'sprite') {
            openEditSprite(parseAssetId(asset.id).sprite, asset.id);
          } else {
            openEditAsset(asset);
          }
        }}
        onEditSprite={openEditSprite}
        onRenameAsset={asset => setRenameTarget({ mode: 'asset', id: asset.id })}
        onDeleteAsset={asset => setDeleteTarget({ mode: 'asset', id: asset.id })}
        onRenameSprite={spriteName => setRenameTarget({ mode: 'sprite', sprite: spriteName })}
        onRenameVariant={asset => setRenameTarget({ mode: 'variant', id: asset.id })}
        onDeleteSprite={spriteName => setDeleteTarget({ mode: 'sprite', sprite: spriteName })}
      />

      {/* Safe Delete Modal */}
      <SafeDeleteModal
        target={deleteTarget}
        project={project}
        assetUsage={deleteDialogUsage}
        onJumpToReference={ref => {
          setIsGalleryOpen(false);
          setEditingSprite(null);
          onJumpToReference?.(ref);
        }}
        onClose={() => setDeleteTarget(null)}
        onConfirmDelete={target => {
          if (target.mode === 'asset') {
            onDeleteAsset?.(target.id);
          } else {
            onDeleteSprite?.(target.sprite);
            if (editingSprite?.sprite === target.sprite) {
              setEditingSprite(null);
            }
          }
          setDeleteTarget(null);
        }}
      />

      {/* Image Lightbox Modal */}
      {lightboxAsset && (
        <div
          data-testid="modal-image-lightbox"
          role="dialog"
          aria-modal="true"
          onClick={() => setLightboxAsset(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-tf-backdrop backdrop-blur-[3px] p-6 select-none"
        >
          <div
            onClick={e => e.stopPropagation()}
            className="relative flex flex-col items-center max-w-4xl max-h-[90vh] rounded-[14px] border border-tf-border-strong bg-tf-canvas text-tf-ink shadow-tf-float overflow-hidden"
          >
            <div
              data-tf-surface="header"
              className="flex w-full items-center justify-between gap-3 px-[18px] py-[13px] bg-tf-header text-tf-header-ink border-b border-tf-header-border"
            >
              <span className="font-mono text-tf-sm font-bold truncate">{lightboxAsset.id}</span>
              <button
                type="button"
                data-testid="btn-close-lightbox"
                aria-label="Close image preview"
                title="Close"
                draggable={false}
                onClick={() => setLightboxAsset(null)}
                className="rounded-[7px] p-1 text-tf-header-muted hover:bg-tf-header-hover hover:text-tf-header-ink transition cursor-pointer"
              >
                <XIcon size={16} aria-hidden="true" />
              </button>
            </div>
            <div className="flex w-full items-center justify-center bg-tf-sidetab p-4 max-h-[80vh] overflow-auto">
              <img
                src={lightboxAsset.storageUrl}
                alt={lightboxAsset.id}
                className="max-h-[75vh] max-w-full object-contain rounded-[8px]"
              />
            </div>
          </div>
        </div>
      )}

      {/* Edit Sprite Modal */}
      {editingSprite && (
        <EditCharacterModal
          key={editingSprite.sessionKey}
          sprite={editingSprite.sprite}
          initialVariantId={editingSprite.initialVariantId}
          project={project}
          assetUsage={normalizedUsage}
          assetUsageStale={assetUsageStale}
          hasNestedModalOpen={renameTarget !== null || deleteTarget !== null || isImportDialogOpen}
          onClose={() => setEditingSprite(null)}
          onSave={changes => {
            const saveAsset = onUpdateAsset ?? onAddAsset;
            for (const change of changes) {
              saveAsset?.(change.asset, change.file);
            }
          }}
          onRenameAsset={
            onRenameAsset
              ? async (oldId, newId) => {
                  const callSessionKey = editingSprite.sessionKey;
                  const oldSprite = parseAssetId(oldId).sprite;
                  const result = await onRenameAsset(oldId, newId);
                  if (result.ok) {
                    setEditingSprite(curr => {
                      if (
                        !curr ||
                        curr.sessionKey !== callSessionKey ||
                        curr.sprite !== oldSprite
                      ) {
                        return curr;
                      }
                      return {
                        ...curr,
                        sprite: parseAssetId(newId).sprite,
                        ...(curr.initialVariantId === oldId ? { initialVariantId: newId } : {}),
                      };
                    });
                  }
                  return result;
                }
              : undefined
          }
          onRenameSprite={
            onRenameSprite
              ? async (oldName, newName) => {
                  const callSessionKey = editingSprite.sessionKey;
                  const result = await onRenameSprite(oldName, newName);
                  if (result.ok) {
                    setEditingSprite(curr => {
                      if (!curr || curr.sessionKey !== callSessionKey || curr.sprite !== oldName) {
                        return curr;
                      }
                      let nextVariantId = curr.initialVariantId;
                      if (nextVariantId !== undefined) {
                        const { variant } = parseAssetId(nextVariantId);
                        nextVariantId = variant !== undefined ? `${newName}.${variant}` : newName;
                      }
                      return {
                        ...curr,
                        sprite: newName,
                        ...(nextVariantId !== undefined ? { initialVariantId: nextVariantId } : {}),
                      };
                    });
                  }
                  return result;
                }
              : undefined
          }
          onAddVariants={items => {
            for (const item of items) {
              onAddAsset?.(item.asset, item.file);
            }
          }}
          onRequestRenameSprite={(spriteName, selectedVariantId) => {
            setEditingSprite(curr =>
              curr ? { ...curr, initialVariantId: selectedVariantId } : curr,
            );
            setRenameTarget({ mode: 'sprite', sprite: spriteName });
          }}
          onRequestRenameVariant={id => setRenameTarget({ mode: 'variant', id })}
          onRequestDeleteAsset={id => setDeleteTarget({ mode: 'asset', id })}
          onRequestDeleteSprite={spriteName =>
            setDeleteTarget({ mode: 'sprite', sprite: spriteName })
          }
          onRequestAddVariants={spriteName => triggerFilePicker({ sprite: spriteName })}
        />
      )}

      {/* Import Assets Review Dialog */}
      <AssetImportDialog
        isOpen={isImportDialogOpen}
        files={importFiles}
        existingAssets={projectAssets}
        context={importContext}
        prefill={importPrefill}
        onImport={items => {
          for (const item of items) {
            onAddAsset?.(item.asset, item.file);
          }
          setIsImportDialogOpen(false);
          setImportFiles([]);
          setImportContext(undefined);
          setImportPrefill(undefined);
          onClearQuickFix?.();
        }}
        onClose={() => {
          setIsImportDialogOpen(false);
          setImportFiles([]);
          setImportContext(undefined);
          setImportPrefill(undefined);
        }}
      />

      {/* Edit Asset Modal */}
      {editingAsset && (
        <EditAssetModal
          key={editingAsset.sessionKey}
          asset={projectAssets.find(a => a.id === editingAsset.asset.id) ?? editingAsset.asset}
          existingAssets={projectAssets}
          project={project}
          assetUsage={normalizedUsage}
          assetUsageStale={assetUsageStale}
          hasNestedModalOpen={renameTarget !== null}
          onClose={() => setEditingAsset(null)}
          onSave={(updatedAsset, file) => {
            (onUpdateAsset || onAddAsset)?.(updatedAsset, file);
          }}
          onRenameAsset={
            onRenameAsset
              ? async (oldId, newId) => {
                  const callSessionKey = editingAsset.sessionKey;
                  const result = await onRenameAsset(oldId, newId);
                  if (result.ok) {
                    setEditingAsset(curr =>
                      curr && curr.sessionKey === callSessionKey && curr.asset.id === oldId
                        ? { ...curr, asset: { ...curr.asset, id: newId } }
                        : curr,
                    );
                  }
                  return result;
                }
              : undefined
          }
          onRequestRename={asset => setRenameTarget({ mode: 'asset', id: asset.id })}
          onRequestDelete={asset => {
            setEditingAsset(null);
            setDeleteTarget({ mode: 'asset', id: asset.id });
          }}
        />
      )}

      {/* Rename Asset / Sprite / Variant Dialog */}
      {renameTarget && (
        <RenameAssetDialog
          key={
            renameTarget.mode === 'sprite'
              ? `sprite:${renameTarget.sprite}`
              : `${renameTarget.mode}:${renameTarget.id}`
          }
          target={renameTarget}
          project={project}
          assetUsage={normalizedUsage}
          assetUsageStale={assetUsageStale}
          onRenameAsset={async (oldId, newId) => {
            const result = onRenameAsset
              ? await onRenameAsset(oldId, newId)
              : ({ ok: false, reason: 'not_found' } as const);
            if (result.ok) {
              if (editingAsset?.asset.id === oldId) {
                setEditingAsset(null);
              }
              if (editingSprite && parseAssetId(oldId).sprite === editingSprite.sprite) {
                editSpriteSessionRef.current += 1;
                setEditingSprite({
                  sprite: parseAssetId(newId).sprite,
                  initialVariantId: newId,
                  sessionKey: editSpriteSessionRef.current,
                });
              }
            }
            return result;
          }}
          onRenameSprite={async (oldName, newName) => {
            const result = onRenameSprite
              ? await onRenameSprite(oldName, newName)
              : ({ ok: false, reason: 'not_found' } as const);
            if (result.ok && editingSprite?.sprite === oldName) {
              const prevVariantId = editingSprite.initialVariantId;
              let nextVariantId: string | undefined;
              if (prevVariantId) {
                const { variant } = parseAssetId(prevVariantId);
                nextVariantId = variant !== undefined ? `${newName}.${variant}` : newName;
              }
              editSpriteSessionRef.current += 1;
              setEditingSprite({
                sprite: newName,
                ...(nextVariantId !== undefined ? { initialVariantId: nextVariantId } : {}),
                sessionKey: editSpriteSessionRef.current,
              });
            }
            return result;
          }}
          onClose={() => setRenameTarget(null)}
        />
      )}

      {/* Bulk Delete Dialog */}
      <BulkDeleteDialog
        isOpen={isBulkDeleteOpen}
        assets={selectedAssets}
        project={project}
        assetUsage={deleteDialogUsage}
        onConfirm={handleConfirmBulkDelete}
        onClose={() => setIsBulkDeleteOpen(false)}
      />

      {/* Bulk Change Category Dialog */}
      <BulkCategoryDialog
        isOpen={isBulkCategoryOpen}
        assets={selectedAssets}
        project={project}
        onApply={handleApplyBulkCategory}
        onClose={() => setIsBulkCategoryOpen(false)}
      />

      {/* Clean up Unused Assets Dialog */}
      <CleanupUnusedDialog
        isOpen={isCleanupUnusedOpen}
        unusedAssets={unusedAssets}
        assetUsageStale={assetUsageStale}
        onConfirm={handleConfirmCleanupUnused}
        onClose={() => setIsCleanupUnusedOpen(false)}
      />
    </div>
  );
};
