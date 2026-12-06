import React, { useEffect, useRef, useState } from 'react';
import type { AssetCategory, AssetRef, Project } from '@vn-engine/shared-types';
import {
  AlertTriangleIcon,
  ArrowUpDownIcon,
  BanIcon,
  MaximizeIcon,
  PlusIcon,
  SearchIcon,
  XIcon,
} from '../common/Icons';
import { SafeDeleteModal } from './SafeDeleteModal';
import { CreateAssetModal } from './CreateAssetModal';
import { AssetImportDialog } from './AssetImportDialog';
import { StickyAudioPlayer } from './StickyAudioPlayer';
import { AssetLibraryView } from './AssetLibraryView';
import { AssetGalleryModal } from './AssetGalleryModal';
import type { AssetUsageIndex } from '../../core/services/assetUsage';
import {
  AUDIO_EXTENSIONS,
  IMAGE_EXTENSIONS,
  type AssetImportContext,
} from '../../core/utils/assetImport';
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

export interface AssetLibraryPaneProps {
  project: Project;
  assetUsage?: AssetUsageIndex | null;
  quickFixAsset?: {
    id?: string;
    category?: AssetCategory;
    tag?: string;
    variant?: string;
  } | null;
  quickFixAssetName?: string;
  onClearQuickFix?: () => void;
  onAddAsset?: (asset: AssetRef, fileBlob?: Blob) => void;
  onUpdateAsset?: (asset: AssetRef, fileBlob?: Blob) => void;
  onReplaceAsset?: (assetId: string, newBlob: Blob, newFileName?: string) => void;
  onDeleteAsset?: (assetId: string) => void;
  onInsertSnippet?: (snippet: string) => void;
}

export const AssetLibraryPane: React.FC<AssetLibraryPaneProps> = ({
  project,
  assetUsage = null,
  quickFixAsset,
  quickFixAssetName,
  onClearQuickFix,
  onAddAsset,
  onUpdateAsset,
  onReplaceAsset: _onReplaceAsset,
  onDeleteAsset,
  onInsertSnippet,
}) => {
  const filter = useEditorUIStore(s => s.assetLibraryFilter);
  const setAssetLibraryFilter = useEditorUIStore(s => s.setAssetLibraryFilter);

  const [isGalleryOpen, setIsGalleryOpen] = useState(false);
  const [isSortMenuOpen, setIsSortMenuOpen] = useState(false);
  const [editingAsset, setEditingAsset] = useState<AssetRef | null>(null);
  const [selectedAssetForDelete, setSelectedAssetForDelete] = useState<AssetRef | null>(null);
  const [copiedAssetId, setCopiedAssetId] = useState<string | null>(null);

  // Luồng nhập hàng loạt (Pha C1) & Quick-fix modal
  const [isImportDialogOpen, setIsImportDialogOpen] = useState(false);
  const [importFiles, setImportFiles] = useState<File[]>([]);
  const [importContext, setImportContext] = useState<AssetImportContext | undefined>(undefined);
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [stagedFile, setStagedFile] = useState<File | null>(null);
  const [modalPrefillId, setModalPrefillId] = useState<string | undefined>(undefined);
  const [modalPrefillCategory, setModalPrefillCategory] = useState<AssetCategory | undefined>(
    undefined,
  );
  const [modalPrefillTag, setModalPrefillTag] = useState<string | undefined>(undefined);
  const [modalPrefillVariant, setModalPrefillVariant] = useState<string | undefined>(undefined);
  const [isDragging, setIsDragging] = useState(false);

  // Nghe thử âm thanh & Lightbox xem ảnh
  const [auditioningAsset, setAuditioningAsset] = useState<AssetRef | null>(null);
  const [lightboxAsset, setLightboxAsset] = useState<AssetRef | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const sortMenuRef = useRef<HTMLDivElement>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!isSortMenuOpen) return;

    const handleDocMouseDown = (e: MouseEvent) => {
      if (
        sortMenuRef.current &&
        e.target instanceof Node &&
        !sortMenuRef.current.contains(e.target)
      ) {
        setIsSortMenuOpen(false);
      }
    };

    const handleDocKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsSortMenuOpen(false);
      }
    };

    document.addEventListener('mousedown', handleDocMouseDown);
    document.addEventListener('keydown', handleDocKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleDocMouseDown);
      document.removeEventListener('keydown', handleDocKeyDown);
    };
  }, [isSortMenuOpen]);

  const normalizedUsage = assetUsage ?? null;
  const unusedActive = filter.unusedOnly && normalizedUsage !== null;
  const projectAssets = project.assets || [];
  const activeAuditioningAsset = auditioningAsset
    ? (projectAssets.find(a => a.id === auditioningAsset.id) ?? null)
    : null;

  const openImportWithFiles = (
    incoming: FileList | File[] | null | undefined,
    context?: AssetImportContext,
  ) => {
    const picked = incoming ? Array.from(incoming) : [];
    if (picked.length === 0) return;
    setImportFiles(picked);
    setImportContext(context);
    setIsImportDialogOpen(true);
  };

  const handleUploadFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    openImportWithFiles(e.target.files);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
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
    openImportWithFiles(e.dataTransfer?.files);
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

  const handleSaveCreatedAsset = (asset: AssetRef, fileBlob?: Blob) => {
    onAddAsset?.(asset, fileBlob);
    setIsCreateModalOpen(false);
    setStagedFile(null);
    setModalPrefillId(undefined);
    setModalPrefillCategory(undefined);
    setModalPrefillTag(undefined);
    setModalPrefillVariant(undefined);
    onClearQuickFix?.();
  };

  const hasNestedModalOpen =
    isImportDialogOpen ||
    isCreateModalOpen ||
    editingAsset !== null ||
    selectedAssetForDelete !== null ||
    lightboxAsset !== null;

  return (
    <div
      data-testid="pane-asset-library"
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={`relative flex h-full flex-1 min-w-0 w-full flex-col bg-neutral-900 border-r border-neutral-800 text-neutral-200 select-none transition-colors ${
        isDragging ? 'border-sky-500 bg-sky-950/20' : ''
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

      {/* Toolbar */}
      <div className="border-b border-neutral-800 px-3 py-2.5 space-y-2 shrink-0">
        <div className="flex items-center gap-1.5">
          <div className="relative flex-1 min-w-0">
            <SearchIcon
              size={13}
              className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-neutral-500"
              aria-hidden="true"
            />
            <input
              type="text"
              data-testid="input-asset-search"
              aria-label="Search assets"
              value={filter.query}
              onChange={e => setAssetLibraryFilter({ query: e.target.value })}
              placeholder="Search assets"
              className="w-full rounded border border-neutral-800 bg-neutral-950 pl-8 pr-2.5 py-1 text-xs text-neutral-200 placeholder-neutral-500 focus:border-neutral-600 focus:outline-hidden transition"
            />
          </div>

          <button
            type="button"
            draggable={false}
            aria-label="Expand asset gallery"
            title="Expand Asset Studio"
            onClick={() => setIsGalleryOpen(true)}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded border border-neutral-800 bg-neutral-950 text-neutral-300 hover:bg-neutral-800 hover:text-white transition"
          >
            <MaximizeIcon size={13} aria-hidden="true" />
          </button>

          <button
            type="button"
            data-testid="btn-add-asset"
            draggable={false}
            onClick={() => fileInputRef.current?.click()}
            title="Add assets"
            className="flex h-7 shrink-0 items-center gap-1 rounded bg-neutral-100 px-2.5 text-xs font-semibold text-neutral-900 hover:bg-neutral-200 transition"
          >
            <PlusIcon size={13} aria-hidden="true" />
            <span>Add</span>
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <select
            data-testid="select-asset-category-filter"
            aria-label="Filter by category"
            value={filter.category}
            onChange={e =>
              setAssetLibraryFilter({ category: e.target.value as AssetCategory | 'all' })
            }
            className="min-w-0 flex-1 rounded border border-neutral-800 bg-neutral-950 px-2 py-1 text-xs text-neutral-200 focus:border-neutral-600 focus:outline-hidden cursor-pointer"
          >
            {CATEGORY_OPTIONS.map(opt => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          <div ref={sortMenuRef} className="relative shrink-0">
            <button
              type="button"
              draggable={false}
              aria-label={`Sort assets: ${SORT_LABELS[filter.sort]}`}
              title={`Sort: ${SORT_LABELS[filter.sort]}`}
              aria-haspopup="menu"
              aria-expanded={isSortMenuOpen}
              onClick={() => setIsSortMenuOpen(open => !open)}
              className="flex h-7 items-center gap-1 rounded border border-neutral-800 bg-neutral-950 px-2 text-xs text-neutral-300 hover:bg-neutral-800 hover:text-white transition"
            >
              <ArrowUpDownIcon size={12} aria-hidden="true" />
            </button>

            {isSortMenuOpen && (
              <div
                role="menu"
                className="absolute right-0 top-full z-30 mt-1 min-w-[120px] rounded-md border border-neutral-700 bg-neutral-900 py-1 shadow-xl"
              >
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
                        setIsSortMenuOpen(false);
                      }}
                      className={`block w-full px-3 py-1.5 text-left text-xs transition ${
                        selected
                          ? 'bg-neutral-800 font-semibold text-white'
                          : 'text-neutral-300 hover:bg-neutral-800/60 hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <button
            type="button"
            draggable={false}
            disabled={normalizedUsage === null}
            aria-pressed={unusedActive}
            title={
              normalizedUsage === null
                ? 'Waiting for the script check to finish'
                : 'Show unused assets only'
            }
            onClick={() => setAssetLibraryFilter({ unusedOnly: !filter.unusedOnly })}
            className={`flex h-7 shrink-0 items-center gap-1 rounded border px-2 text-xs transition ${
              normalizedUsage === null
                ? 'border-neutral-800 bg-neutral-950 text-neutral-600 cursor-not-allowed opacity-60'
                : unusedActive
                  ? 'border-amber-600/70 bg-amber-950/50 text-amber-200'
                  : 'border-neutral-800 bg-neutral-950 text-neutral-300 hover:bg-neutral-800 hover:text-white'
            }`}
          >
            <BanIcon size={12} aria-hidden="true" />
            <span>Unused</span>
          </button>
        </div>
      </div>

      {/* Quick Fix Pending Notification */}
      {(quickFixAsset?.id || quickFixAssetName) && (
        <div
          data-testid="quickfix-pending-badge"
          className="mx-3 mt-3 flex items-center justify-between rounded border border-amber-500/40 bg-amber-500/10 p-2 text-xs text-amber-300 shrink-0"
        >
          <div className="flex items-center gap-1.5 overflow-hidden">
            <AlertTriangleIcon size={14} className="shrink-0 text-amber-400" aria-hidden="true" />
            <span className="truncate">Uncreated: {quickFixAsset?.id || quickFixAssetName}</span>
          </div>
          <button
            type="button"
            data-testid="btn-quickfix-create-asset"
            draggable={false}
            onClick={() => {
              setModalPrefillId(quickFixAsset?.id || quickFixAssetName);
              setModalPrefillCategory(quickFixAsset?.category || 'background');
              setModalPrefillTag(quickFixAsset?.tag);
              setModalPrefillVariant(quickFixAsset?.variant);
              setStagedFile(null);
              setIsCreateModalOpen(true);
            }}
            className="shrink-0 rounded bg-amber-500/20 px-2 py-0.5 text-[11px] font-medium text-amber-200 hover:bg-amber-500/30 transition"
          >
            Create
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
          onZoomAsset={handleZoomAsset}
          onToggleAudition={handleToggleAudition}
          onCopySnippet={handleCopySnippet}
          onInsertSnippet={handleInsert}
          onDeleteAsset={asset => setSelectedAssetForDelete(asset)}
          onDropFilesOnSprite={(spriteName, files) =>
            openImportWithFiles(files, { sprite: spriteName })
          }
        />

        <div className="rounded-md border border-dashed border-neutral-800 bg-neutral-950/40 px-3 py-3 text-center text-[11px] text-neutral-500">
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

      {/* Expanded Asset Gallery Modal */}
      <AssetGalleryModal
        isOpen={isGalleryOpen}
        assets={projectAssets}
        filter={filter}
        assetUsage={normalizedUsage}
        auditioningAssetId={activeAuditioningAsset?.id ?? null}
        copiedAssetId={copiedAssetId}
        hasNestedModalOpen={hasNestedModalOpen}
        onFilterChange={setAssetLibraryFilter}
        onClose={() => setIsGalleryOpen(false)}
        onTriggerAdd={() => fileInputRef.current?.click()}
        onDropFiles={files => openImportWithFiles(files)}
        onDropFilesOnSprite={(spriteName, files) =>
          openImportWithFiles(files, { sprite: spriteName })
        }
        onZoomAsset={handleZoomAsset}
        onToggleAudition={handleToggleAudition}
        onCopySnippet={handleCopySnippet}
        onInsertSnippet={handleInsert}
        onEditAsset={asset => setEditingAsset(asset)}
        onDeleteAsset={asset => setSelectedAssetForDelete(asset)}
      />

      {/* Safe Delete Modal */}
      <SafeDeleteModal
        isOpen={selectedAssetForDelete !== null}
        asset={selectedAssetForDelete}
        project={project}
        onClose={() => setSelectedAssetForDelete(null)}
        onConfirmDelete={asset => {
          onDeleteAsset?.(asset.id);
          setSelectedAssetForDelete(null);
        }}
      />

      {/* Image Lightbox Modal */}
      {lightboxAsset && (
        <div
          data-testid="modal-image-lightbox"
          role="dialog"
          aria-modal="true"
          onClick={() => setLightboxAsset(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-xs p-6 select-none"
        >
          <div
            onClick={e => e.stopPropagation()}
            className="relative flex flex-col items-center max-w-4xl max-h-[90vh] rounded-lg border border-neutral-800 bg-neutral-950 p-2 shadow-2xl overflow-hidden"
          >
            <div className="flex w-full items-center justify-between px-3 py-2 border-b border-neutral-800 text-xs text-neutral-300">
              <span className="font-mono font-medium truncate">{lightboxAsset.id}</span>
              <button
                type="button"
                data-testid="btn-close-lightbox"
                aria-label="Close image preview"
                title="Close"
                draggable={false}
                onClick={() => setLightboxAsset(null)}
                className="rounded p-1 text-neutral-400 hover:bg-neutral-800 hover:text-white transition"
              >
                <XIcon size={16} aria-hidden="true" />
              </button>
            </div>
            <div className="flex items-center justify-center p-4 max-h-[80vh] overflow-auto">
              <img
                src={lightboxAsset.storageUrl}
                alt={lightboxAsset.id}
                className="max-h-[75vh] max-w-full object-contain rounded"
              />
            </div>
          </div>
        </div>
      )}

      {/* Import Assets Review Dialog */}
      <AssetImportDialog
        isOpen={isImportDialogOpen}
        files={importFiles}
        existingAssets={projectAssets}
        context={importContext}
        onImport={items => {
          for (const item of items) {
            onAddAsset?.(item.asset, item.file);
          }
          setIsImportDialogOpen(false);
          setImportFiles([]);
          setImportContext(undefined);
        }}
        onClose={() => {
          setIsImportDialogOpen(false);
          setImportFiles([]);
          setImportContext(undefined);
        }}
      />

      {/* Quick-Fix Create Asset Modal */}
      <CreateAssetModal
        isOpen={isCreateModalOpen}
        initialFile={stagedFile}
        initialAssetId={modalPrefillId}
        initialTag={modalPrefillTag}
        initialVariant={modalPrefillVariant}
        initialCategory={
          modalPrefillCategory || (filter.category !== 'all' ? filter.category : undefined)
        }
        existingAssetIds={projectAssets.map(a => a.id)}
        onClose={() => {
          setIsCreateModalOpen(false);
          setStagedFile(null);
          setModalPrefillId(undefined);
          setModalPrefillCategory(undefined);
          setModalPrefillTag(undefined);
          setModalPrefillVariant(undefined);
          onClearQuickFix?.();
        }}
        onSave={handleSaveCreatedAsset}
      />

      {/* Edit Asset Modal */}
      {editingAsset && (
        <CreateAssetModal
          isOpen={true}
          initialFile={null}
          initialAsset={editingAsset}
          isEditMode={true}
          existingAssetIds={projectAssets.map(a => a.id)}
          onClose={() => setEditingAsset(null)}
          onSave={(updatedAsset, fileBlob) => {
            (onUpdateAsset || onAddAsset)?.(updatedAsset, fileBlob);
            setEditingAsset(null);
          }}
        />
      )}
    </div>
  );
};
