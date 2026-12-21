import React, { useRef, useEffect, useCallback } from 'react';

export interface ColumnSplitterProps {
  type: 'nav' | 'preview' | 'drawer' | 'route';
  onResize: (delta: number) => void;
  onReset: () => void;
  className?: string;
}

export const ColumnSplitter: React.FC<ColumnSplitterProps> = ({
  type,
  onResize,
  onReset,
  className = '',
}) => {
  const splitterRef = useRef<HTMLDivElement>(null);
  const isDraggingRef = useRef(false);
  const lastPosRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const activePointerIdRef = useRef<number | null>(null);

  const handlePointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    isDraggingRef.current = true;
    lastPosRef.current = { x: e.clientX, y: e.clientY };
    activePointerIdRef.current = e.pointerId;

    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      // Fallback for environments lacking pointer capture
    }
  }, []);

  const handlePointerUp = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingRef.current) return;
    isDraggingRef.current = false;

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

      let delta = 0;
      if (type === 'nav') {
        // Drag right: delta > 0 (expanding nav)
        delta = e.clientX - lastPosRef.current.x;
      } else if (type === 'preview' || type === 'route') {
        // Kéo sang trái: delta dương (mở rộng preview hoặc route map)
        delta = -(e.clientX - lastPosRef.current.x);
      } else if (type === 'drawer') {
        // Drag up: delta > 0 (expanding drawer)
        delta = -(e.clientY - lastPosRef.current.y);
      }

      lastPosRef.current = { x: e.clientX, y: e.clientY };
      onResize(delta);
    };

    const handleWindowPointerUp = () => {
      if (!isDraggingRef.current) return;
      isDraggingRef.current = false;

      if (activePointerIdRef.current !== null && splitterRef.current) {
        try {
          splitterRef.current.releasePointerCapture?.(activePointerIdRef.current);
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
  }, [type, onResize]);

  const isVertical = type === 'nav' || type === 'preview' || type === 'route';
  const orientation = isVertical ? 'vertical' : 'horizontal';

  const defaultClasses =
    type === 'route'
      ? 'group flex w-2 shrink-0 cursor-col-resize items-center justify-center border-x border-tf-border bg-tf-dock-header select-none'
      : isVertical
        ? 'group flex w-2.5 shrink-0 cursor-col-resize items-center justify-center bg-transparent select-none'
        : 'group flex h-2.5 shrink-0 cursor-row-resize items-center justify-center bg-transparent select-none';

  const handleBarClasses =
    type === 'route'
      ? 'h-11 w-[3px] rounded-full bg-tf-border-strong transition-all group-hover:h-[84px] group-hover:bg-tf-apricot'
      : isVertical
        ? 'h-11 w-[3px] rounded-full bg-tf-header-border transition-all group-hover:h-[84px] group-hover:bg-tf-apricot-header'
        : 'h-[3px] w-11 rounded-full bg-tf-header-border transition-all group-hover:w-[84px] group-hover:bg-tf-apricot-header';

  return (
    <div
      ref={splitterRef}
      data-testid={`column-splitter-${type}`}
      role="separator"
      tabIndex={0}
      aria-orientation={orientation}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      onDoubleClick={onReset}
      className={`${defaultClasses} ${className}`.trim()}
    >
      <span aria-hidden="true" className={handleBarClasses} />
    </div>
  );
};
