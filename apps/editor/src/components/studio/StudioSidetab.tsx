import React, { useEffect, useRef } from 'react';
import { ChevronLeftIcon, ChevronRightIcon, FileTextIcon, ImageIcon } from '../common/Icons';

export type StudioTab = 'scripts' | 'assets';

type SidetabFocusTarget = 'expand' | 'collapse' | 'scripts' | 'assets' | null;

// StudioWorkspacePage mounts separate instances for the expanded sidetab and the collapsed rail,
// so a click-initiated focus handoff must survive unmount/remount across those two branches.
let pendingFocusTarget: SidetabFocusTarget = null;

export interface StudioSidetabProps {
  activeTab: StudioTab | null;
  scriptCount: number;
  assetCount: number;
  onSelectTab: (tab: StudioTab) => void;
  onToggleCollapsed: () => void;
  children?: React.ReactNode;
}

export const StudioSidetab: React.FC<StudioSidetabProps> = ({
  activeTab,
  scriptCount,
  assetCount,
  onSelectTab,
  onToggleCollapsed,
  children,
}) => {
  const expandBtnRef = useRef<HTMLButtonElement>(null);
  const collapseBtnRef = useRef<HTMLButtonElement>(null);
  const scriptsTabRef = useRef<HTMLButtonElement>(null);
  const assetsTabRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const target = pendingFocusTarget;
    pendingFocusTarget = null;
    if (!target) return;

    if (activeTab === null) {
      if (target === 'expand') {
        expandBtnRef.current?.focus();
      }
      return;
    }

    if (target === 'collapse') {
      collapseBtnRef.current?.focus();
    } else if (target === 'scripts' && activeTab === 'scripts') {
      scriptsTabRef.current?.focus();
    } else if (target === 'assets' && activeTab === 'assets') {
      assetsTabRef.current?.focus();
    }
  }, [activeTab]);

  if (activeTab === null) {
    return (
      <aside
        data-testid="studio-sidetab-rail"
        aria-label="Collapsed sidebar icon rail"
        className="flex w-11 shrink-0 h-full flex-col items-center py-2 px-1.5 gap-1.5 rounded-[10px] border border-tf-chrome-border-strong bg-tf-chrome-bg text-tf-chrome-ink select-none"
      >
        <button
          ref={expandBtnRef}
          type="button"
          onClick={() => {
            pendingFocusTarget = 'collapse';
            onToggleCollapsed();
          }}
          aria-label="Expand sidebar"
          title="Expand sidebar"
          className="w-8 h-8 rounded-[7px] border border-tf-chrome-border bg-tf-chrome-card text-tf-chrome-ink hover:bg-tf-chrome-hover inline-flex items-center justify-center cursor-pointer transition-colors"
        >
          <ChevronRightIcon size={15} aria-hidden="true" />
        </button>

        <div className="w-6 h-px bg-tf-chrome-border my-0.5" />

        <button
          type="button"
          onClick={() => {
            pendingFocusTarget = 'scripts';
            onSelectTab('scripts');
          }}
          aria-label="Open Scripts sidebar"
          title="Scripts"
          className="w-8 h-8 rounded-[7px] border border-transparent bg-transparent text-tf-chrome-ink-2 hover:bg-tf-chrome-hover hover:text-tf-chrome-ink inline-flex items-center justify-center cursor-pointer transition-colors"
        >
          <FileTextIcon size={16} aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={() => {
            pendingFocusTarget = 'assets';
            onSelectTab('assets');
          }}
          aria-label="Open Assets sidebar"
          title="Assets"
          className="w-8 h-8 rounded-[7px] border border-transparent bg-transparent text-tf-chrome-ink-2 hover:bg-tf-chrome-hover hover:text-tf-chrome-ink inline-flex items-center justify-center cursor-pointer transition-colors"
        >
          <ImageIcon size={16} aria-hidden="true" />
        </button>
      </aside>
    );
  }

  return (
    <aside
      aria-label="Resource Sidetab"
      className="tf-sidetab-container flex flex-1 min-w-0 h-full flex-col bg-tf-chrome-bg text-tf-chrome-ink overflow-hidden select-none"
    >
      <div className="px-2.5 py-2 bg-tf-chrome-header border-b border-tf-chrome-border-strong flex items-center justify-between gap-1.5 shrink-0">
        <div
          role="tablist"
          aria-label="Sidetab mode"
          className="flex-1 grid grid-cols-2 gap-1.5 min-w-0"
        >
          <button
            ref={scriptsTabRef}
            type="button"
            role="tab"
            aria-selected={activeTab === 'scripts'}
            title={`Scripts (${scriptCount})`}
            onClick={() => onSelectTab('scripts')}
            className={`h-[30px] px-2 rounded-[6px] border text-tf-sm font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors min-w-0 ${
              activeTab === 'scripts'
                ? 'bg-tf-chrome-active-bg border-tf-chrome-active-bd text-tf-chrome-active-fg'
                : 'border-transparent bg-transparent text-tf-chrome-ink-2 hover:bg-tf-chrome-hover hover:text-tf-chrome-ink'
            }`}
          >
            <FileTextIcon size={14} aria-hidden="true" className="shrink-0" />
            <span className="truncate">
              Scripts{' '}
              <span className="tf-sidetab-count font-tf-mono tabular-nums">({scriptCount})</span>
            </span>
          </button>

          <button
            ref={assetsTabRef}
            type="button"
            role="tab"
            aria-selected={activeTab === 'assets'}
            title={`Assets (${assetCount})`}
            onClick={() => onSelectTab('assets')}
            className={`h-[30px] px-2 rounded-[6px] border text-tf-sm font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors min-w-0 ${
              activeTab === 'assets'
                ? 'bg-tf-chrome-active-bg border-tf-chrome-active-bd text-tf-chrome-active-fg'
                : 'border-transparent bg-transparent text-tf-chrome-ink-2 hover:bg-tf-chrome-hover hover:text-tf-chrome-ink'
            }`}
          >
            <ImageIcon size={14} aria-hidden="true" className="shrink-0" />
            <span className="truncate">
              Assets{' '}
              <span className="tf-sidetab-count font-tf-mono tabular-nums">({assetCount})</span>
            </span>
          </button>
        </div>

        <button
          ref={collapseBtnRef}
          type="button"
          onClick={() => {
            pendingFocusTarget = 'expand';
            onToggleCollapsed();
          }}
          aria-label="Collapse sidebar"
          title="Collapse sidebar"
          className="h-7 w-7 shrink-0 inline-flex items-center justify-center rounded-[6px] border border-transparent bg-transparent text-tf-chrome-ink-2 hover:bg-tf-chrome-hover hover:text-tf-chrome-ink cursor-pointer transition-colors"
        >
          <ChevronLeftIcon size={15} aria-hidden="true" />
        </button>
      </div>

      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">{children}</div>
    </aside>
  );
};
