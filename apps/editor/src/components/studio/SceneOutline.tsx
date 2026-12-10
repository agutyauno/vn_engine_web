import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ScriptFile } from '@vn-engine/shared-types';
import type { SceneIndex } from '../../core/services/sceneIndex';
import { ChevronDownIcon, ChevronRightIcon } from '../common/Icons';

export interface SceneOutlineProps {
  file: ScriptFile | null;
  sceneIndex: SceneIndex | null;
  onJumpToScene: (fileId: string, line: number) => void;
  onRunScene: (sceneName: string) => void;
}

const DEFAULT_OUTLINE_HEIGHT = 196;
const MIN_OUTLINE_HEIGHT = 96;
const MAX_OUTLINE_RATIO = 0.7;

function measureParentHeight(section: HTMLElement | null): number {
  const parent = section?.parentElement;
  if (!parent) return 0;
  const rectHeight = parent.getBoundingClientRect().height;
  return rectHeight > 0 ? rectHeight : parent.clientHeight;
}

export const SceneOutline: React.FC<SceneOutlineProps> = ({
  file,
  sceneIndex,
  onJumpToScene,
  onRunScene,
}) => {
  const [isExpanded, setIsExpanded] = useState(true);
  const [height, setHeight] = useState(DEFAULT_OUTLINE_HEIGHT);
  const [isDragging, setIsDragging] = useState(false);

  const sectionRef = useRef<HTMLElement>(null);
  const separatorRef = useRef<HTMLDivElement>(null);
  const isDraggingRef = useRef(false);
  const dragStartRef = useRef<{ y: number; height: number }>({
    y: 0,
    height: DEFAULT_OUTLINE_HEIGHT,
  });
  const activePointerIdRef = useRef<number | null>(null);

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!isExpanded) return;
      isDraggingRef.current = true;
      setIsDragging(true);
      dragStartRef.current = { y: e.clientY, height };
      activePointerIdRef.current = e.pointerId;

      try {
        e.currentTarget.setPointerCapture?.(e.pointerId);
      } catch {
        // Fallback for environments lacking pointer capture
      }
    },
    [isExpanded, height],
  );

  const handlePointerUp = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingRef.current) return;
    isDraggingRef.current = false;
    setIsDragging(false);

    try {
      e.currentTarget.releasePointerCapture?.(e.pointerId);
    } catch {
      // Fallback
    }
    activePointerIdRef.current = null;
  }, []);

  useEffect(() => {
    const handleWindowPointerMove = (e: PointerEvent) => {
      if (!isDraggingRef.current) return;

      const deltaY = dragStartRef.current.y - e.clientY;
      const rawHeight = dragStartRef.current.height + deltaY;
      const parentHeight = measureParentHeight(sectionRef.current);
      const maxHeight =
        parentHeight > 0 ? Math.max(MIN_OUTLINE_HEIGHT, parentHeight * MAX_OUTLINE_RATIO) : 480;
      const clamped = Math.min(Math.max(rawHeight, MIN_OUTLINE_HEIGHT), maxHeight);
      setHeight(clamped);
    };

    const handleWindowPointerUp = () => {
      if (!isDraggingRef.current) return;
      isDraggingRef.current = false;
      setIsDragging(false);

      if (activePointerIdRef.current !== null && separatorRef.current) {
        try {
          separatorRef.current.releasePointerCapture?.(activePointerIdRef.current);
        } catch {
          // Ignore
        }
      }
      activePointerIdRef.current = null;
    };

    window.addEventListener('pointermove', handleWindowPointerMove);
    window.addEventListener('pointerup', handleWindowPointerUp);

    return () => {
      window.removeEventListener('pointermove', handleWindowPointerMove);
      window.removeEventListener('pointerup', handleWindowPointerUp);
    };
  }, []);

  const fileScenes = useMemo(() => {
    if (!file || !sceneIndex) return [];
    return sceneIndex.scenes
      .filter(s => s.fileId === file.id)
      .slice()
      .sort((a, b) => a.line - b.line);
  }, [file, sceneIndex]);

  const headerLabel = file ? `OUTLINE · ${file.name}` : 'OUTLINE';

  return (
    <>
      <div
        ref={separatorRef}
        role="separator"
        aria-orientation="horizontal"
        tabIndex={0}
        title="Drag up/down to resize Scene Outline"
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerUp}
        className="group flex h-2.5 shrink-0 cursor-row-resize items-center justify-center border-y border-tf-chrome-border bg-tf-chrome-header/60 transition-colors select-none"
      >
        <span
          aria-hidden="true"
          className={`h-[3px] rounded-full transition-all ${
            isDragging
              ? 'w-[84px] bg-tf-chrome-active-bd'
              : 'w-11 bg-tf-chrome-border-strong group-hover:w-[84px] group-hover:bg-tf-chrome-active-bd group-focus-visible:w-[84px] group-focus-visible:bg-tf-chrome-active-bd'
          }`}
        />
      </div>

      <section
        ref={sectionRef}
        aria-label="Scene Outline"
        style={{ height: isExpanded ? `${height}px` : '34px' }}
        className="flex min-h-[34px] shrink-0 flex-col overflow-hidden bg-tf-chrome-bg text-tf-chrome-ink"
      >
        <button
          type="button"
          aria-expanded={isExpanded}
          title={headerLabel}
          onClick={() => setIsExpanded(prev => !prev)}
          className="flex h-[34px] w-full min-w-0 shrink-0 items-center justify-between border-none border-b border-tf-chrome-border bg-tf-chrome-header px-2.5 text-left text-tf-sm font-bold text-tf-chrome-ink hover:bg-tf-chrome-hover cursor-pointer select-none transition-colors"
        >
          <span className="flex min-w-0 flex-1 items-center gap-1.5">
            {isExpanded ? (
              <ChevronDownIcon size={13} aria-hidden="true" className="shrink-0" />
            ) : (
              <ChevronRightIcon size={13} aria-hidden="true" className="shrink-0" />
            )}
            <span className="truncate">{headerLabel}</span>
          </span>
        </button>

        {isExpanded && (
          <div className="flex flex-1 min-h-0 flex-col gap-0.5 overflow-y-auto overflow-x-hidden bg-tf-chrome-bg p-1.5">
            {file === null ? (
              <div className="p-2 text-center text-tf-xs text-tf-chrome-muted">
                No script tab open
              </div>
            ) : fileScenes.length === 0 ? (
              <div className="p-2 text-center text-tf-xs text-tf-chrome-muted">
                No scenes declared in this script.
              </div>
            ) : (
              fileScenes.map(scene => (
                <div
                  key={`${scene.fileId}:${scene.name}:${scene.line}`}
                  data-testid={`outline-row-${scene.name}`}
                  data-local={scene.isLocal ? 'true' : 'false'}
                  className={`group flex min-h-7 min-w-0 shrink-0 items-center justify-between gap-1 rounded-[5px] py-0 pr-1.5 transition-colors hover:bg-tf-chrome-hover ${
                    scene.isLocal ? 'pl-5' : 'pl-1.5'
                  }`}
                >
                  <button
                    type="button"
                    title={scene.displayName}
                    onClick={() => onJumpToScene(file.id, scene.line)}
                    className={`flex min-h-[26px] min-w-0 flex-1 items-center justify-between gap-1.5 rounded border-none bg-transparent px-1 text-left font-tf-mono text-tf-sm font-semibold cursor-pointer ${
                      scene.isLocal ? 'text-tf-chrome-ink-2' : 'text-tf-chrome-ink'
                    }`}
                  >
                    <span className="truncate">{scene.displayName}</span>
                    <span className="shrink-0 tabular-nums text-tf-xs text-tf-chrome-muted">
                      L{scene.line}
                    </span>
                  </button>

                  <button
                    type="button"
                    title={`Run to ${scene.displayName}`}
                    onClick={() => onRunScene(scene.name)}
                    className="min-h-6 min-w-9 shrink-0 rounded-[6px] border border-tf-chrome-border-strong bg-tf-chrome-card px-[7px] font-tf-sans text-tf-xs font-bold text-tf-chrome-ink opacity-0 transition-all group-hover:opacity-100 group-focus-within:opacity-100 hover:border-tf-chrome-active-bd hover:bg-tf-chrome-active-bg hover:text-tf-chrome-active-fg cursor-pointer"
                  >
                    Run
                  </button>
                </div>
              ))
            )}
          </div>
        )}
      </section>
    </>
  );
};
