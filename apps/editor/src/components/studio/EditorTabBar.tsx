import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { ScriptFile } from '@vn-engine/shared-types';
import type { SceneEntry, SceneIndex } from '../../core/services/sceneIndex';
import { cleanChapterName } from './FileExplorerPane';
import { ChevronDownIcon, CloseIcon, FileTextIcon, PlusIcon } from '../common/Icons';

export interface EditorTabBarProps {
  files: ScriptFile[];
  openFileIds: string[];
  activeFileId: string | null;
  dirtyFileIds: ReadonlySet<string>;
  onSelectTab: (fileId: string) => void;
  onCloseTab: (fileId: string) => void;
  onNewFile?: () => void;
}

export const EditorTabBar: React.FC<EditorTabBarProps> = ({
  files,
  openFileIds,
  activeFileId,
  dirtyFileIds,
  onSelectTab,
  onCloseTab,
  onNewFile,
}) => {
  const fileMap = new Map(files.map(f => [f.id, f]));

  return (
    <div
      data-testid="workspace-tab-bar"
      className="flex h-10 w-full items-center justify-between gap-2.5 border-b border-tf-border-strong bg-tf-dock-header px-2.5 select-none overflow-x-auto overflow-y-hidden shrink-0"
    >
      <div className="flex h-full flex-1 min-w-0 items-end gap-1 overflow-x-auto overflow-y-hidden">
        <div role="tablist" aria-label="Open scripts" className="flex h-full items-end gap-1">
          {openFileIds.map(fileId => {
            const file = fileMap.get(fileId);
            if (!file) return null;

            const isActive = fileId === activeFileId;
            const isDirty = dirtyFileIds.has(fileId);
            const displayName = cleanChapterName(file.name);

            return (
              <div
                key={fileId}
                className={`group flex h-8 shrink-0 items-center rounded-t-[8px] border border-b-0 transition-colors ${
                  isActive
                    ? 'border-tf-border-strong bg-tf-canvas shadow-[0_1px_0_var(--tf-canvas)]'
                    : 'border-transparent bg-transparent hover:bg-tf-hover'
                }`}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  data-testid={`editor-tab-${fileId}`}
                  data-active={isActive ? 'true' : 'false'}
                  onClick={() => onSelectTab(fileId)}
                  className={`flex h-full items-center gap-1.5 border-none bg-transparent pl-2.5 pr-1.5 font-tf-mono text-tf-sm cursor-pointer whitespace-nowrap ${
                    isActive
                      ? 'font-bold text-tf-apricot-fg'
                      : 'font-semibold text-tf-ink-2 hover:text-tf-ink'
                  }`}
                >
                  <FileTextIcon
                    size={13}
                    aria-hidden="true"
                    className={isActive ? 'text-tf-apricot-fg' : 'text-tf-muted'}
                  />
                  <span className="max-w-[140px] truncate">{displayName}</span>

                  {isDirty && (
                    <span
                      data-testid={`dirty-dot-${fileId}`}
                      className="text-tf-ink-2 font-bold text-tf-xs leading-none select-none"
                      title="Unsaved changes"
                    >
                      ●
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  data-testid={`btn-close-tab-${fileId}`}
                  onClick={e => {
                    e.stopPropagation();
                    onCloseTab(fileId);
                  }}
                  aria-label={`Close ${displayName} tab`}
                  title={isDirty ? 'Close tab (unsaved changes)' : 'Close tab'}
                  className="mr-1 inline-flex h-5 w-5 items-center justify-center rounded-[5px] border-none bg-transparent p-0 text-tf-muted hover:bg-tf-hover hover:text-tf-ink cursor-pointer transition-colors"
                >
                  <CloseIcon size={11} aria-hidden="true" />
                </button>
              </div>
            );
          })}
        </div>

        {onNewFile && (
          <button
            type="button"
            data-testid="btn-new-tab"
            onClick={onNewFile}
            aria-label="New Script File"
            title="New Script File"
            className="mb-[3px] inline-flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-[6px] border border-transparent bg-transparent p-0 text-tf-ink-2 hover:bg-tf-hover hover:text-tf-ink cursor-pointer transition-colors"
          >
            <PlusIcon size={14} aria-hidden="true" />
          </button>
        )}
      </div>
    </div>
  );
};

export interface EditorBreadcrumbProps {
  file: ScriptFile | null;
  sceneIndex: SceneIndex | null;
  cursorLine: number;
  onJumpToScene: (fileId: string, line: number) => void;
}

export const EditorBreadcrumb: React.FC<EditorBreadcrumbProps> = ({
  file,
  sceneIndex,
  cursorLine,
  onJumpToScene,
}) => {
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setIsMenuOpen(false);
  }, [file?.id]);

  useEffect(() => {
    if (!isMenuOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsMenuOpen(false);
      }
    };

    const handleOutsidePointer = (e: Event) => {
      const target = e.target;
      if (wrapperRef.current && target instanceof Node && !wrapperRef.current.contains(target)) {
        setIsMenuOpen(false);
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
  }, [isMenuOpen]);

  const fileScenes = useMemo(() => {
    if (!file || !sceneIndex) return [];
    return sceneIndex.scenes
      .filter(s => s.fileId === file.id)
      .slice()
      .sort((a, b) => a.line - b.line);
  }, [file, sceneIndex]);

  if (!file) {
    return (
      <div className="relative flex h-[30px] shrink-0 items-center justify-between border-b border-tf-border bg-tf-sidetab px-3 text-tf-xs select-none">
        <span
          data-testid="editor-breadcrumb"
          className="font-tf-mono text-tf-xs font-semibold text-tf-muted"
        >
          No script tab open
        </span>
      </div>
    );
  }

  let currentScene: SceneEntry | null = null;
  for (const scene of fileScenes) {
    if (scene.line <= cursorLine) {
      currentScene = scene;
    } else {
      break;
    }
  }

  const label = currentScene ? `${file.name} › ${currentScene.displayName}` : file.name;

  return (
    <div
      ref={wrapperRef}
      onKeyDown={e => {
        if (e.key === 'Escape' && isMenuOpen) {
          e.stopPropagation();
          setIsMenuOpen(false);
        }
      }}
      className="relative flex h-[30px] shrink-0 items-center justify-between border-b border-tf-border bg-tf-sidetab px-3 text-tf-xs select-none"
    >
      <button
        type="button"
        data-testid="editor-breadcrumb"
        aria-haspopup="menu"
        aria-expanded={isMenuOpen}
        onClick={() => setIsMenuOpen(prev => !prev)}
        className="inline-flex min-h-6 items-center gap-1.5 rounded-[6px] border border-tf-border-strong bg-tf-canvas px-2 py-0.5 font-tf-mono text-tf-xs font-bold text-tf-ink hover:bg-tf-hover cursor-pointer transition-colors"
      >
        <span>{label}</span>
        <ChevronDownIcon size={12} aria-hidden="true" className="shrink-0" />
      </button>

      {isMenuOpen && (
        <div
          role="menu"
          className="absolute left-3 top-8 z-30 flex w-60 flex-col gap-0.5 rounded-[10px] border border-tf-border-strong bg-tf-canvas p-1.5 shadow-tf-float"
        >
          {fileScenes.length === 0 ? (
            <div className="px-2 py-1.5 text-center text-tf-xs text-tf-muted">
              No scenes declared in this script.
            </div>
          ) : (
            fileScenes.map(scene => (
              <button
                key={`${scene.fileId}:${scene.name}:${scene.line}`}
                type="button"
                role="menuitem"
                onClick={() => {
                  setIsMenuOpen(false);
                  onJumpToScene(file.id, scene.line);
                }}
                className="flex min-h-[26px] w-full items-center justify-between gap-2 rounded-[5px] border-none bg-transparent px-2 py-1 text-left font-tf-mono text-tf-sm font-semibold text-tf-ink hover:bg-tf-hover cursor-pointer"
              >
                <span className="truncate">{scene.displayName}</span>
                <span className="shrink-0 tabular-nums text-tf-xs text-tf-muted">
                  L{scene.line}
                </span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
};
