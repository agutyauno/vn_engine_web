import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ScriptFile } from '@vn-engine/shared-types';
import type { SceneIndex } from '../../core/services/sceneIndex';
import {
  EditIcon,
  FileTextIcon,
  FlagIcon,
  MoreHorizontalIcon,
  PlusIcon,
  TrashIcon,
} from '../common/Icons';

const MENU_VIEWPORT_MARGIN = 8;
const DEFAULT_SCRIPT_MENU_SIZE = { width: 176, height: 130 };

type ScriptMenuState =
  | { fileId: string; anchor: 'button' }
  | { fileId: string; anchor: 'context'; x: number; y: number };

function clampScriptMenuPosition(
  x: number,
  y: number,
  width: number,
  height: number,
): { left: number; top: number } {
  if (typeof window === 'undefined') {
    return { left: x, top: y };
  }
  const maxLeft = Math.max(MENU_VIEWPORT_MARGIN, window.innerWidth - width - MENU_VIEWPORT_MARGIN);
  const maxTop = Math.max(MENU_VIEWPORT_MARGIN, window.innerHeight - height - MENU_VIEWPORT_MARGIN);
  return {
    left: Math.min(Math.max(MENU_VIEWPORT_MARGIN, x), maxLeft),
    top: Math.min(Math.max(MENU_VIEWPORT_MARGIN, y), maxTop),
  };
}

export interface FileExplorerPaneProps {
  files: ScriptFile[];
  activeFileId: string | null;
  entryFileId?: string | null;
  dirtyFileIds?: ReadonlySet<string>;
  sceneIndex?: SceneIndex | null;
  createRequest?: number;
  onCreateRequestHandled?: () => void;
  onSelectFile: (fileId: string) => void;
  onCreateFile: (name: string) => void;
  onRenameFile: (fileId: string, newName: string) => void;
  onDeleteFile: (fileId: string) => void;
  onSetEntryScene?: (fileName: string) => void;
}

/**
 * Strips .vns extension for clean display in UI (UT-EDT-07)
 */
export function cleanChapterName(filename: string): string {
  return filename.replace(/\.vns$/i, '');
}

/**
 * Normalizes user input into a canonical .vns filename, preserving base-name casing
 */
export function normalizeScriptName(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return '';
  if (trimmed.toLowerCase().endsWith('.vns')) {
    return trimmed.slice(0, -4) + '.vns';
  }
  return `${trimmed}.vns`;
}

/**
 * Validates a script filename against forbidden characters, emptiness, and duplicates
 */
export function validateFileName(
  name: string,
  existingNames: string[],
  currentName?: string,
): { valid: boolean; error?: string; normalizedName?: string } {
  const trimmed = name.trim();
  if (!trimmed || trimmed.toLowerCase() === '.vns') {
    return { valid: false, error: 'File name cannot be empty.' };
  }

  const normalized = normalizeScriptName(trimmed);

  // Check forbidden characters: \ / : * ? " < > |
  if (/[\\/:*?"<>|]/.test(normalized)) {
    return {
      valid: false,
      error: 'File name cannot contain characters: \\ / : * ? " < > |',
    };
  }

  const normalizedLower = normalized.toLowerCase();
  const currentLower = currentName ? normalizeScriptName(currentName).toLowerCase() : undefined;

  const isDuplicate = existingNames.some(existing => {
    const existingNormLower = normalizeScriptName(existing).toLowerCase();
    if (currentLower && existingNormLower === currentLower) {
      return false; // ignore self when renaming
    }
    return existingNormLower === normalizedLower;
  });

  if (isDuplicate) {
    return {
      valid: false,
      error: `File "${normalized}" already exists!`,
    };
  }

  return { valid: true, normalizedName: normalized };
}

/**
 * Generates sequential Windows-style default script names (e.g. New Script.vns, New Script (2).vns)
 */
export function generateDefaultScriptName(existingNames: string[]): string {
  const base = 'New Script';
  let candidate = `${base}.vns`;
  let counter = 2;
  const set = new Set(existingNames.map(n => normalizeScriptName(n).toLowerCase()));

  while (set.has(candidate.toLowerCase())) {
    candidate = `${base} (${counter}).vns`;
    counter++;
  }
  return candidate;
}

export const FileExplorerPane: React.FC<FileExplorerPaneProps> = ({
  files,
  activeFileId,
  entryFileId,
  dirtyFileIds,
  sceneIndex,
  createRequest,
  onCreateRequestHandled,
  onSelectFile,
  onCreateFile,
  onRenameFile,
  onDeleteFile,
  onSetEntryScene,
}) => {
  const [isCreating, setIsCreating] = useState(false);
  const [newFileName, setNewFileName] = useState('');
  const [validationError, setValidationError] = useState<string | null>(null);

  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [renameError, setRenameError] = useState<string | null>(null);

  const [openMenu, setOpenMenu] = useState<ScriptMenuState | null>(null);
  const [contextMenuCoords, setContextMenuCoords] = useState<{ left: number; top: number }>({
    left: MENU_VIEWPORT_MARGIN,
    top: MENU_VIEWPORT_MARGIN,
  });

  const newInputRef = useRef<HTMLInputElement>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);
  const openMenuWrapperRef = useRef<HTMLDivElement>(null);
  const contextMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (createRequest !== undefined && createRequest > 0) {
      setIsCreating(true);
      setNewFileName('');
      setValidationError(null);
      setOpenMenu(null);
      newInputRef.current?.focus();
      requestAnimationFrame(() => {
        newInputRef.current?.focus();
      });
      onCreateRequestHandled?.();
    }
  }, [createRequest, onCreateRequestHandled]);

  useEffect(() => {
    if (isCreating) {
      newInputRef.current?.focus();
    }
  }, [isCreating]);

  useEffect(() => {
    if (renamingId) {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    }
  }, [renamingId]);

  useEffect(() => {
    if (!openMenu) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenMenu(null);
      }
    };

    const handleOutsidePointer = (e: Event) => {
      const target = e.target;
      if (target instanceof Node) {
        if (openMenuWrapperRef.current?.contains(target)) return;
        if (contextMenuRef.current?.contains(target)) return;
      }
      setOpenMenu(null);
    };

    const handleScroll = () => {
      setOpenMenu(null);
    };

    window.addEventListener('keydown', handleKeyDown);
    document.addEventListener('pointerdown', handleOutsidePointer);
    document.addEventListener('mousedown', handleOutsidePointer);
    if (openMenu.anchor === 'context') {
      window.addEventListener('scroll', handleScroll, true);
    }

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('pointerdown', handleOutsidePointer);
      document.removeEventListener('mousedown', handleOutsidePointer);
      if (openMenu.anchor === 'context') {
        window.removeEventListener('scroll', handleScroll, true);
      }
    };
  }, [openMenu]);

  useLayoutEffect(() => {
    if (!openMenu || openMenu.anchor !== 'context') return;
    const menuEl = contextMenuRef.current;
    if (!menuEl) return;

    const rect = menuEl.getBoundingClientRect();
    const width = rect.width > 0 ? rect.width : DEFAULT_SCRIPT_MENU_SIZE.width;
    const height = rect.height > 0 ? rect.height : DEFAULT_SCRIPT_MENU_SIZE.height;
    const next = clampScriptMenuPosition(openMenu.x, openMenu.y, width, height);
    setContextMenuCoords(prev => (prev.left === next.left && prev.top === next.top ? prev : next));
  }, [openMenu]);

  const handleCreateSubmit = () => {
    const existingNames = files.map(f => f.name);
    const validation = validateFileName(newFileName, existingNames);
    if (!validation.valid || !validation.normalizedName) {
      setValidationError(validation.error || 'Invalid file name');
      return;
    }

    onCreateFile(validation.normalizedName);
    setNewFileName('');
    setValidationError(null);
    setIsCreating(false);
  };

  const handleCreateCancel = () => {
    setIsCreating(false);
    setNewFileName('');
    setValidationError(null);
  };

  const handleRenameSubmit = (fileId: string) => {
    const targetFile = files.find(f => f.id === fileId);
    if (!targetFile) return;

    const existingNames = files.map(f => f.name);
    const validation = validateFileName(renameValue, existingNames, targetFile.name);
    if (!validation.valid || !validation.normalizedName) {
      setRenameError(validation.error || 'Invalid file name');
      return;
    }

    onRenameFile(fileId, validation.normalizedName);
    setRenamingId(null);
    setRenameValue('');
    setRenameError(null);
  };

  const handleRenameCancel = () => {
    setRenamingId(null);
    setRenameValue('');
    setRenameError(null);
  };

  const startRename = (file: ScriptFile) => {
    setOpenMenu(null);
    setRenamingId(file.id);
    setRenameValue(cleanChapterName(file.name));
    setRenameError(null);
  };

  const handleSelectRow = (fileId: string) => {
    setOpenMenu(null);
    onSelectFile(fileId);
  };

  const handleRowContextMenu = (e: React.MouseEvent, fileId: string) => {
    e.preventDefault();
    e.stopPropagation();
    setContextMenuCoords(
      clampScriptMenuPosition(
        e.clientX,
        e.clientY,
        DEFAULT_SCRIPT_MENU_SIZE.width,
        DEFAULT_SCRIPT_MENU_SIZE.height,
      ),
    );
    setOpenMenu({ fileId, anchor: 'context', x: e.clientX, y: e.clientY });
  };

  const getDeleteMeta = (isEntry: boolean) => {
    const isDeleteDisabled = isEntry || files.length <= 1;
    const deleteTitle = isEntry
      ? 'Entry scene cannot be deleted'
      : files.length <= 1
        ? 'Cannot delete the only script file'
        : 'Delete Script';
    return { isDeleteDisabled, deleteTitle };
  };

  const renderScriptMenuItems = (
    file: ScriptFile,
    isDeleteDisabled: boolean,
    deleteTitle: string,
  ) => (
    <>
      <button
        type="button"
        role="menuitem"
        onClick={e => {
          e.stopPropagation();
          startRename(file);
        }}
        className="flex w-full items-center gap-2 rounded-[5px] border-none bg-transparent px-2.5 py-1.5 text-left text-tf-xs font-semibold text-tf-chrome-ink hover:bg-tf-chrome-hover cursor-pointer transition-colors"
      >
        <EditIcon size={12} aria-hidden="true" className="shrink-0 text-tf-chrome-muted" />
        <span>Rename Script</span>
      </button>

      <button
        type="button"
        role="menuitem"
        onClick={e => {
          e.stopPropagation();
          setOpenMenu(null);
          onSetEntryScene?.(file.name);
        }}
        className="flex w-full items-center gap-2 rounded-[5px] border-none bg-transparent px-2.5 py-1.5 text-left text-tf-xs font-semibold text-tf-chrome-ink hover:bg-tf-chrome-hover cursor-pointer transition-colors"
      >
        <FlagIcon size={12} aria-hidden="true" className="shrink-0 text-tf-chrome-muted" />
        <span>Set as Entry Scene</span>
      </button>

      <div role="separator" className="my-0.5 h-px bg-tf-chrome-border" />

      <button
        type="button"
        role="menuitem"
        disabled={isDeleteDisabled}
        aria-disabled={isDeleteDisabled ? 'true' : undefined}
        title={deleteTitle}
        onClick={e => {
          e.stopPropagation();
          if (isDeleteDisabled) return;
          setOpenMenu(null);
          onDeleteFile(file.id);
        }}
        className={`flex w-full items-center gap-2 rounded-[5px] border-none bg-transparent px-2.5 py-1.5 text-left text-tf-xs font-semibold transition-colors ${
          isDeleteDisabled
            ? 'cursor-not-allowed text-tf-chrome-muted opacity-50'
            : 'cursor-pointer text-tf-danger-bg hover:bg-tf-danger/35'
        }`}
      >
        <TrashIcon size={12} aria-hidden="true" className="shrink-0" />
        <span>Delete Script</span>
      </button>
    </>
  );

  const activeContextFile =
    openMenu?.anchor === 'context' ? (files.find(f => f.id === openMenu.fileId) ?? null) : null;
  const activeContextIsEntry = activeContextFile
    ? entryFileId
      ? activeContextFile.id === entryFileId
      : activeContextFile.name === 'main.vns'
    : false;
  const activeContextDeleteMeta = activeContextFile ? getDeleteMeta(activeContextIsEntry) : null;

  return (
    <div
      data-testid="pane-file-explorer"
      onKeyDown={e => {
        if (openMenu && e.key === 'Escape') {
          e.stopPropagation();
          setOpenMenu(null);
        }
      }}
      className="flex flex-1 min-w-0 min-h-[110px] flex-col gap-[3px] overflow-y-auto overflow-x-hidden bg-tf-chrome-bg p-2 text-tf-chrome-ink select-none"
    >
      <button
        type="button"
        data-testid="btn-new-script"
        onClick={() => {
          setIsCreating(true);
          setNewFileName('');
          setValidationError(null);
          setOpenMenu(null);
        }}
        className="mb-1 flex h-[30px] w-full min-w-0 shrink-0 items-center justify-center gap-1.5 rounded-[7px] border border-dashed border-tf-chrome-border-strong bg-tf-chrome-card px-2 text-tf-sm font-bold text-tf-chrome-ink hover:border-tf-chrome-active-bd hover:bg-tf-chrome-active-bg hover:text-tf-chrome-active-fg cursor-pointer transition-colors"
      >
        <PlusIcon size={14} aria-hidden="true" className="shrink-0" />
        <span className="truncate">New Script File</span>
      </button>

      {isCreating && (
        <div className="flex flex-col gap-1 rounded-[6px] border border-tf-chrome-active-bd bg-tf-chrome-card p-1.5 min-w-0">
          <div className="flex items-center gap-1 min-w-0">
            <input
              ref={newInputRef}
              type="text"
              data-testid="input-new-script-name"
              aria-label="New script file name"
              value={newFileName}
              onChange={e => {
                setNewFileName(e.target.value);
                if (validationError) setValidationError(null);
              }}
              onKeyDown={e => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleCreateSubmit();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  handleCreateCancel();
                }
              }}
              placeholder="script_name"
              className="h-6 min-w-0 flex-1 rounded-[5px] border border-tf-chrome-input-border bg-tf-chrome-bg px-1.5 font-tf-mono text-tf-sm text-tf-chrome-ink placeholder:text-tf-chrome-muted focus:outline-none"
            />
            <button
              type="button"
              onClick={handleCreateSubmit}
              className="h-6 shrink-0 rounded-[5px] border border-tf-apricot bg-tf-apricot px-2 text-tf-xs font-bold text-tf-apricot-on hover:bg-tf-apricot-hover cursor-pointer transition-colors"
            >
              Add
            </button>
            <button
              type="button"
              onClick={handleCreateCancel}
              className="h-6 shrink-0 rounded-[5px] border border-tf-chrome-border-strong bg-tf-chrome-bg px-2 text-tf-xs font-semibold text-tf-chrome-ink-2 hover:bg-tf-chrome-hover hover:text-tf-chrome-ink cursor-pointer transition-colors"
            >
              Cancel
            </button>
          </div>
          {validationError && (
            <span
              data-testid="file-validation-error"
              className="text-tf-xs font-semibold text-tf-danger-bg px-0.5 break-words"
            >
              {validationError}
            </span>
          )}
        </div>
      )}

      {files.map(file => {
        const isEntry =
          entryFileId !== null && entryFileId !== undefined && file.id === entryFileId;
        const { isDeleteDisabled, deleteTitle } = getDeleteMeta(isEntry);
        const isActive = file.id === activeFileId;
        const isDirty = dirtyFileIds?.has(file.id) ?? false;
        const isEditing = file.id === renamingId;
        const isMenuOpen = openMenu?.fileId === file.id && openMenu.anchor === 'button';
        const displayName = cleanChapterName(file.name);
        const sceneCount =
          sceneIndex !== null && sceneIndex !== undefined
            ? sceneIndex.scenes.filter(s => s.fileId === file.id).length
            : null;

        return (
          <div
            key={file.id}
            data-testid={`file-item-${file.id}`}
            onClick={!isEditing ? () => handleSelectRow(file.id) : undefined}
            onContextMenu={!isEditing ? e => handleRowContextMenu(e, file.id) : undefined}
            className={`group relative flex min-h-[34px] w-full min-w-0 shrink-0 flex-col justify-center gap-0.5 rounded-[6px] border px-1.5 py-1 transition-colors ${
              !isEditing ? 'cursor-pointer ' : ''
            }${
              isActive
                ? 'border-tf-chrome-active-bd bg-tf-chrome-active-bg text-tf-chrome-active-fg'
                : 'border-transparent bg-transparent text-tf-chrome-ink hover:bg-tf-chrome-hover'
            }`}
          >
            {isEditing ? (
              <div className="flex flex-col gap-1 min-w-0">
                <div className="flex items-center gap-1 min-w-0">
                  <input
                    ref={renameInputRef}
                    type="text"
                    data-testid={`input-rename-file-${file.id}`}
                    aria-label={`Rename ${displayName}`}
                    value={renameValue}
                    onChange={e => {
                      setRenameValue(e.target.value);
                      if (renameError) setRenameError(null);
                    }}
                    onKeyDown={e => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleRenameSubmit(file.id);
                      } else if (e.key === 'Escape') {
                        e.preventDefault();
                        handleRenameCancel();
                      }
                    }}
                    onClick={e => e.stopPropagation()}
                    className="h-6 min-w-0 flex-1 rounded-[5px] border border-tf-chrome-input-border bg-tf-chrome-bg px-1.5 font-tf-mono text-tf-sm text-tf-chrome-ink focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={e => {
                      e.stopPropagation();
                      handleRenameSubmit(file.id);
                    }}
                    className="h-6 shrink-0 rounded-[5px] border border-tf-apricot bg-tf-apricot px-2 text-tf-xs font-bold text-tf-apricot-on hover:bg-tf-apricot-hover cursor-pointer transition-colors"
                  >
                    Save
                  </button>
                  <button
                    type="button"
                    onClick={e => {
                      e.stopPropagation();
                      handleRenameCancel();
                    }}
                    className="h-6 shrink-0 rounded-[5px] border border-tf-chrome-border-strong bg-tf-chrome-bg px-2 text-tf-xs font-semibold text-tf-chrome-ink-2 hover:bg-tf-chrome-hover hover:text-tf-chrome-ink cursor-pointer transition-colors"
                  >
                    Cancel
                  </button>
                </div>
                {renameError && (
                  <span
                    data-testid={`rename-error-${file.id}`}
                    className="text-tf-xs font-semibold text-tf-danger-bg px-0.5 break-words"
                  >
                    {renameError}
                  </span>
                )}
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between gap-1.5 min-w-0">
                  <button
                    type="button"
                    aria-current={isActive ? 'true' : undefined}
                    title={displayName}
                    className="flex flex-1 min-w-0 items-center gap-1.5 border-none bg-transparent p-0 text-left font-inherit text-inherit cursor-pointer"
                  >
                    <FileTextIcon
                      size={14}
                      aria-hidden="true"
                      className={`shrink-0 ${
                        isActive ? 'text-tf-chrome-active-fg' : 'text-tf-chrome-muted'
                      }`}
                    />
                    <span
                      onDoubleClick={e => {
                        e.stopPropagation();
                        startRename(file);
                      }}
                      className={`truncate font-tf-mono text-tf-base font-bold ${
                        isActive ? 'text-tf-chrome-active-fg' : 'text-tf-chrome-ink'
                      }`}
                    >
                      {displayName}
                    </span>
                    {isDirty && (
                      <span
                        className="inline-block h-[7px] w-[7px] shrink-0 rounded-full bg-tf-chrome-ink-2"
                        title="Unsaved changes"
                      />
                    )}
                  </button>

                  <div className="flex shrink-0 items-center gap-1">
                    {isEntry && (
                      <span
                        data-testid={`badge-entry-${file.id}`}
                        className="inline-flex shrink-0 items-center rounded-full border border-tf-chrome-border-strong bg-tf-chrome-hover px-1.5 py-0.5 text-tf-xs font-bold leading-none text-tf-chrome-ink"
                      >
                        Entry
                      </span>
                    )}

                    <div
                      ref={isMenuOpen ? openMenuWrapperRef : undefined}
                      className="relative shrink-0"
                    >
                      <button
                        type="button"
                        aria-label="Script actions"
                        title="Script actions"
                        aria-haspopup="menu"
                        aria-expanded={isMenuOpen}
                        onClick={e => {
                          e.stopPropagation();
                          setOpenMenu(prev =>
                            prev?.fileId === file.id && prev.anchor === 'button'
                              ? null
                              : { fileId: file.id, anchor: 'button' },
                          );
                        }}
                        className={`inline-flex h-[22px] w-[22px] items-center justify-center rounded-[5px] border border-transparent bg-transparent p-0 text-tf-chrome-muted hover:bg-tf-chrome-card hover:text-tf-chrome-ink cursor-pointer transition-opacity ${
                          isMenuOpen
                            ? 'opacity-100 bg-tf-chrome-card text-tf-chrome-ink'
                            : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'
                        }`}
                      >
                        <MoreHorizontalIcon size={13} aria-hidden="true" />
                      </button>

                      {isMenuOpen && (
                        <div
                          role="menu"
                          onClick={e => e.stopPropagation()}
                          className="absolute right-0 top-full z-40 mt-1 flex min-w-[168px] flex-col gap-0.5 rounded-[7px] border border-tf-chrome-input-border bg-tf-chrome-card p-1 text-tf-chrome-ink shadow-tf-float"
                        >
                          {renderScriptMenuItems(file, isDeleteDisabled, deleteTitle)}
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {sceneCount !== null && (
                  <div className="pl-5 text-tf-xs leading-tight tabular-nums text-tf-chrome-muted">
                    {sceneCount} {sceneCount === 1 ? 'scene' : 'scenes'}
                  </div>
                )}
              </>
            )}
          </div>
        );
      })}

      {activeContextFile && activeContextDeleteMeta && (
        <div
          ref={contextMenuRef}
          role="menu"
          aria-label={`Script actions for ${activeContextFile.name}`}
          onClick={e => e.stopPropagation()}
          style={{
            position: 'fixed',
            left: `${contextMenuCoords.left}px`,
            top: `${contextMenuCoords.top}px`,
          }}
          className="z-50 flex min-w-[168px] flex-col gap-0.5 rounded-[7px] border border-tf-chrome-input-border bg-tf-chrome-card p-1 text-tf-chrome-ink shadow-tf-float"
        >
          {renderScriptMenuItems(
            activeContextFile,
            activeContextDeleteMeta.isDeleteDisabled,
            activeContextDeleteMeta.deleteTitle,
          )}
        </div>
      )}
    </div>
  );
};
