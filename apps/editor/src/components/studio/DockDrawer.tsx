import React, { useEffect } from 'react';
import { isAnyModalOpen } from '../../hooks/useKeyboardShortcuts';
import {
  AlertCircleIcon,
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
  height?: number;
  onToggleDrawer: () => void;
  onSelectTab?: (tab: DrawerTab) => void;
  children: React.ReactNode;
}

export const DockDrawer: React.FC<DockDrawerProps> = ({
  isOpen,
  activeTab = 'problems',
  errorCount,
  warningCount = 0,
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

  const effectiveHeight = isOpen ? `${height}px` : '30px';

  const handleTabClick = (tab: DrawerTab) => {
    if (!isOpen) onToggleDrawer();
    onSelectTab?.(tab);
  };

  const tabClassName = (tab: DrawerTab) =>
    `flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium transition rounded-t ${
      activeTab === tab
        ? 'bg-neutral-900 text-white border-b-2 border-amber-500'
        : 'text-neutral-400 hover:text-white border-b-2 border-transparent'
    }`;

  return (
    <div
      data-testid="dock-drawer"
      className="flex flex-col border-t border-neutral-800 bg-neutral-900/95 text-xs shrink-0 select-none"
      style={{ height: effectiveHeight }}
    >
      {/* Drawer Header Bar */}
      <div className="flex h-[30px] items-center justify-between border-b border-neutral-800 px-3 bg-neutral-950">
        <div role="tablist" className="flex items-center gap-1">
          {/* Problems Tab */}
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'problems'}
            data-testid="tab-drawer-problems"
            onClick={() => handleTabClick('problems')}
            className={tabClassName('problems')}
          >
            <AlertCircleIcon
              size={12}
              className={errorCount > 0 ? 'text-rose-400' : 'text-neutral-500'}
            />
            <span>Problems</span>
            {errorCount > 0 && (
              <span
                data-testid="drawer-error-count"
                className="rounded-full bg-rose-500/20 px-1.5 py-0.2 text-[10px] font-mono text-rose-400"
              >
                {errorCount}
              </span>
            )}
            {warningCount > 0 && (
              <span
                data-testid="drawer-warning-count"
                className="rounded-full bg-amber-500/20 px-1.5 py-0.2 text-[10px] font-mono text-amber-400"
              >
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
            <SlidersIcon size={12} />
            <span>Watch</span>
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
            <TerminalIcon size={12} />
            <span>Console</span>
          </button>
        </div>

        {/* Drawer Action Controls */}
        <div className="flex items-center gap-2">
          <span className="text-[10px] text-neutral-500 font-mono hidden sm:inline">Ctrl + `</span>
          <button
            type="button"
            data-testid="btn-toggle-drawer"
            onClick={onToggleDrawer}
            title={isOpen ? 'Collapse Diagnostics Drawer' : 'Expand Diagnostics Drawer'}
            className="rounded p-1 text-neutral-400 hover:bg-neutral-800 hover:text-white transition"
          >
            {isOpen ? <ChevronDownIcon size={14} /> : <ChevronUpIcon size={14} />}
          </button>
        </div>
      </div>

      {/* Drawer Body */}
      {isOpen && <div className="flex-1 overflow-auto bg-neutral-950 font-sans">{children}</div>}
    </div>
  );
};
