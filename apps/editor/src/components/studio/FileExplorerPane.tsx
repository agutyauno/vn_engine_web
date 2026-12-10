import React, { useEffect, useRef, useState } from 'react';
import type { ScriptFile } from '@vn-engine/shared-types';
import type { SceneIndex } from '../../core/services/sceneIndex';
import { FileTextIcon, MoreHorizontalIcon, PlusIcon } from '../common/Icons';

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

  const [openMenuFileId, setOpenMenuFileId] = useState<string | null>(null);

  const newInputRef = useRef<HTMLInputElement>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);
  const openMenuWrapperRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (createRequest !== undefined && createRequest > 0) {
      setIsCreating(true);
      setNewFileName('');
      setValidationError(null);
      setOpenMenuFileId(null);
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
    if (!openMenuFileId) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenMenuFileId(null);
      }
    };

    const handleOutsidePointer = (e: Event) => {
      const target = e.target;
      if (
        openMenuWrapperRef.current &&
        target instanceof Node &&
        !openMenuWrapperRef.current.contains(target)
      ) {
        setOpenMenuFileId(null);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    document.addEventListener('pointerdown', handleOutsidePointer);
    document.addEventListener('mousedown', handleOutsidePointer);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('pointerdown', handleOutsidePointer);
      document.removeEventListener('mousedown', handleOutsidePointer);
    };
  }, [openMenuFileId]);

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
    setOpenMenuFileId(null);
    setRenamingId(file.id);
    setRenameValue(cleanChapterName(file.name));
    setRenameError(null);
  };

  const handleSelectRow = (fileId: string) => {
    setOpenMenuFileId(null);
    onSelectFile(fileId);
  };

  return (
    <div
      data-testid="pane-file-explorer"
      className="flex flex-1 min-w-0 min-h-[110px] flex-col gap-[3px] overflow-y-auto overflow-x-hidden bg-tf-chrome-bg p-2 text-tf-chrome-ink select-none"
    >
      <button
        type="button"
        data-testid="btn-new-script"
        onClick={() => {
          setIsCreating(true);
          setNewFileName('');
          setValidationError(null);
          setOpenMenuFileId(null);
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
        const isDeleteDisabled = isEntry || files.length <= 1;
        const isActive = file.id === activeFileId;
        const isDirty = dirtyFileIds?.has(file.id) ?? false;
        const isEditing = file.id === renamingId;
        const isMenuOpen = openMenuFileId === file.id;
        const displayName = cleanChapterName(file.name);
        const sceneCount =
          sceneIndex !== null && sceneIndex !== undefined
            ? sceneIndex.scenes.filter(s => s.fileId === file.id).length
            : null;
        const deleteTitle = isEntry
          ? 'Entry scene cannot be deleted'
          : files.length <= 1
            ? 'Cannot delete the only script file'
            : 'Delete Script';

        return (
          <div
            key={file.id}
            data-testid={`file-item-${file.id}`}
            onClick={!isEditing ? () => handleSelectRow(file.id) : undefined}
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
                          setOpenMenuFileId(prev => (prev === file.id ? null : file.id));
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
                          className="absolute right-0 top-full z-40 mt-1 flex min-w-[168px] flex-col gap-0.5 rounded-[8px] border border-tf-border-strong bg-tf-canvas p-1 text-tf-ink shadow-tf-float"
                        >
                          <button
                            type="button"
                            role="menuitem"
                            onClick={e => {
                              e.stopPropagation();
                              startRename(file);
                            }}
                            className="flex w-full items-center rounded-[5px] border-none bg-transparent px-2.5 py-1.5 text-left text-tf-sm font-semibold text-tf-ink hover:bg-tf-hover cursor-pointer"
                          >
                            Rename Script
                          </button>

                          <button
                            type="button"
                            role="menuitem"
                            onClick={e => {
                              e.stopPropagation();
                              setOpenMenuFileId(null);
                              onSetEntryScene?.(file.name);
                            }}
                            className="flex w-full items-center rounded-[5px] border-none bg-transparent px-2.5 py-1.5 text-left text-tf-sm font-semibold text-tf-ink hover:bg-tf-hover cursor-pointer"
                          >
                            Set as Entry Scene
                          </button>

                          <button
                            type="button"
                            role="menuitem"
                            disabled={isDeleteDisabled}
                            aria-disabled={isDeleteDisabled ? 'true' : undefined}
                            title={deleteTitle}
                            onClick={e => {
                              e.stopPropagation();
                              if (isDeleteDisabled) return;
                              setOpenMenuFileId(null);
                              onDeleteFile(file.id);
                            }}
                            className={`flex w-full items-center rounded-[5px] border-none bg-transparent px-2.5 py-1.5 text-left text-tf-sm font-semibold ${
                              isDeleteDisabled
                                ? 'cursor-not-allowed text-tf-muted opacity-50'
                                : 'cursor-pointer text-tf-danger-fg hover:bg-tf-danger-bg'
                            }`}
                          >
                            Delete Script
                          </button>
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
    </div>
  );
};
