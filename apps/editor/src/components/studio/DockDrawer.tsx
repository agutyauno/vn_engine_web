import React, { useEffect } from 'react';
import { isAnyModalOpen } from '../../hooks/useKeyboardShortcuts';
import {
  AlertCircleIcon,
  AlertTriangleIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  SlidersIcon,
  TerminalIcon,
} from '../common/Icons';

export type DrawerTab = 'problems' | 'cheats' | 'console';

export interface DockDrawerProps {
  isOpen: boolean;
  activeTab?: DrawerTab;
  errorCount: number;
  warningCount?: number;
  watchCount?: number;
  logCount?: number;
  height?: number;
  onToggleDrawer: () => void;
  onSelectTab?: (tab: DrawerTab) => void;
  children: React.ReactNode;
}

const PILL_BASE =
  'inline-flex items-center gap-1 px-[7px] py-[2px] rounded-full border text-tf-xs font-bold leading-[1.3] font-tf-mono tabular-nums whitespace-nowrap';

export const DockDrawer: React.FC<DockDrawerProps> = ({
  isOpen,
  activeTab = 'problems',
  errorCount,
  warningCount = 0,
  watchCount = 0,
  logCount = 0,
  height = 180,
  onToggleDrawer,
  onSelectTab,
  children,
}) => {
  // Global keyboard shortcut: Ctrl + ` (backtick)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (e.ctrlKey && e.key === '`') {
        e.preventDefault();
        if (isAnyModalOpen()) return;
        onToggleDrawer();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onToggleDrawer]);

  const effectiveHeight = isOpen ? `${height}px` : '38px';

  const handleTabClick = (tab: DrawerTab) => {
    if (!isOpen) onToggleDrawer();
    onSelectTab?.(tab);
  };

  const tabClassName = (tab: DrawerTab) =>
    `inline-flex h-[27px] items-center gap-1.5 rounded-[7px] border px-2.5 text-tf-sm font-semibold cursor-pointer transition-colors whitespace-nowrap ${
      activeTab === tab
        ? 'border-tf-apricot-bd bg-tf-apricot-bg text-tf-apricot-fg'
        : 'border-transparent bg-transparent text-tf-ink-2 hover:bg-tf-hover hover:text-tf-ink'
    }`;

  return (
    <section
      data-testid="dock-drawer"
      aria-label="Diagnostics and Debugger"
      className="flex flex-col rounded-[10px] border border-tf-border-strong bg-tf-canvas text-tf-ink text-tf-sm shrink-0 overflow-hidden select-none"
      style={{ height: effectiveHeight }}
    >
      {/* Drawer Header Bar */}
      <div className="flex h-[38px] shrink-0 items-center justify-between border-b border-tf-border-strong bg-tf-dock-header px-2.5">
        <div role="tablist" className="flex items-center gap-1.5">
          {/* Problems Tab */}
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'problems'}
            data-testid="tab-drawer-problems"
            onClick={() => handleTabClick('problems')}
            className={tabClassName('problems')}
          >
            <AlertCircleIcon size={13} aria-hidden="true" />
            <span>Problems</span>
            {errorCount > 0 && (
              <span
                data-testid="drawer-error-count"
                title={errorCount === 1 ? '1 error' : `${errorCount} errors`}
                className={`${PILL_BASE} border-tf-danger-bd bg-tf-danger-bg text-tf-danger-fg`}
              >
                <AlertCircleIcon size={11} aria-hidden="true" />
                {errorCount}
              </span>
            )}
            {warningCount > 0 && (
              <span
                data-testid="drawer-warning-count"
                title={warningCount === 1 ? '1 warning' : `${warningCount} warnings`}
                className={`${PILL_BASE} border-tf-warning-bd bg-tf-warning-bg text-tf-warning-fg`}
              >
                <AlertTriangleIcon size={11} aria-hidden="true" />
                {warningCount}
              </span>
            )}
          </button>

          {/* Watch Tab */}
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'cheats'}
            data-testid="tab-drawer-cheats"
            onClick={() => handleTabClick('cheats')}
            className={tabClassName('cheats')}
          >
            <SlidersIcon size={13} aria-hidden="true" />
            <span>Watch</span>
            <span
              className={`${PILL_BASE} border-tf-neutral-bd bg-tf-neutral-bg text-tf-neutral-fg`}
            >
              {watchCount}
            </span>
          </button>

          {/* Console Tab */}
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'console'}
            data-testid="tab-drawer-console"
            onClick={() => handleTabClick('console')}
            className={tabClassName('console')}
          >
            <TerminalIcon size={13} aria-hidden="true" />
            <span>Console</span>
            {logCount > 0 && (
              <span
                className={`${PILL_BASE} border-tf-neutral-bd bg-tf-neutral-bg text-tf-neutral-fg`}
              >
                {logCount}
              </span>
            )}
          </button>
        </div>

        {/* Drawer Toggle Control */}
        <button
          type="button"
          data-testid="btn-toggle-drawer"
          onClick={onToggleDrawer}
          aria-label={isOpen ? 'Collapse drawer' : 'Expand drawer'}
          title="Toggle Drawer (Ctrl+`)"
          className="inline-flex h-[30px] w-[30px] items-center justify-center rounded-[7px] border border-transparent bg-transparent text-tf-ink-2 hover:bg-tf-hover hover:text-tf-ink cursor-pointer transition-colors"
        >
          {isOpen ? (
            <ChevronDownIcon size={14} aria-hidden="true" />
          ) : (
            <ChevronUpIcon size={14} aria-hidden="true" />
          )}
        </button>
      </div>

      {/* Drawer Body */}
      {isOpen && (
        <div className="flex-1 min-h-0 overflow-auto bg-tf-canvas font-sans">{children}</div>
      )}
    </section>
  );
};
