import React, { useState, useEffect } from 'react';
import {
  ChevronLeftIcon,
  EditIcon,
  SaveIcon,
  PlayIcon,
  CrosshairIcon,
  HelpCircleIcon,
  SettingsIcon,
} from '../common/Icons';

export interface StudioHeaderProps {
  projectTitle?: string;
  title?: string;
  isDirty?: boolean;
  isSaving?: boolean;
  lastSavedAt?: number;
  canvasWidth?: number;
  canvasHeight?: number;
  width?: number;
  height?: number;
  resolution?: { width: number; height: number; orientation?: string };
  scenes?: string[];
  selectedScene?: string;
  connectionStatus?: 'connected' | 'disconnected' | 'standby';
  previewStartMode?: 'title' | 'scene';
  onTogglePreviewStartMode?: () => void;
  onBack?: () => void;
  onBackToHub?: () => void;
  onTitleChange?: (newTitle: string) => void;
  onQuickPlay?: () => void;
  onRunFromCursor?: () => void;
  onSelectScene?: (scene: string) => void;
  onOpenSettings?: () => void;
  onOpenShortcuts?: () => void;
  onExport?: () => void;
  onSave?: () => void;
}

export const StudioHeader: React.FC<StudioHeaderProps> = ({
  projectTitle,
  title,
  isDirty = false,
  connectionStatus,
  previewStartMode = 'scene',
  onTogglePreviewStartMode,
  onBack,
  onBackToHub,
  onTitleChange,
  onExport,
  onSave,
  onQuickPlay,
  onRunFromCursor,
  onOpenShortcuts,
  onOpenSettings,
}) => {
  const resolvedTitle = projectTitle ?? title ?? '';
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [titleValue, setTitleValue] = useState(resolvedTitle);

  useEffect(() => {
    setTitleValue(resolvedTitle);
  }, [resolvedTitle]);

  const handleTitleSubmit = () => {
    const trimmed = titleValue.trim();
    if (trimmed && trimmed !== resolvedTitle && onTitleChange) {
      onTitleChange(trimmed);
    } else {
      setTitleValue(resolvedTitle);
    }
    setIsEditingTitle(false);
  };

  const handleBack = onBack ?? onBackToHub ?? (() => {});
  const hasPreviewControls = Boolean(
    connectionStatus === 'connected' || onTogglePreviewStartMode || onQuickPlay || onRunFromCursor,
  );
  const hasFileControls = Boolean(onSave || onExport);
  const hasUtilityControls = Boolean(onOpenShortcuts || onOpenSettings);

  return (
    <header
      data-tf-surface="header"
      className="flex h-12 w-full items-center justify-between border-b border-tf-header-border bg-tf-header px-3.5 gap-3 text-tf-header-ink select-none shrink-0"
    >
      {/* Left: Back button & Project Title */}
      <div className="flex items-center gap-2 min-w-0">
        <button
          type="button"
          data-testid="btn-back-hub"
          onClick={handleBack}
          title="Back to Project Hub"
          className="inline-flex items-center justify-center gap-1.5 h-[30px] px-2.5 rounded-[7px] border border-transparent bg-transparent text-tf-sm font-semibold text-tf-header-muted hover:bg-tf-header-hover hover:text-tf-header-ink cursor-pointer transition-colors whitespace-nowrap"
        >
          <ChevronLeftIcon size={14} aria-hidden="true" />
          <span>Projects</span>
        </button>

        <div className="w-px h-[18px] bg-tf-header-border shrink-0" />

        {isEditingTitle ? (
          <input
            type="text"
            autoFocus
            data-testid="input-header-title"
            value={titleValue}
            onChange={e => setTitleValue(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter') handleTitleSubmit();
              if (e.key === 'Escape') {
                setTitleValue(resolvedTitle);
                setIsEditingTitle(false);
              }
            }}
            onBlur={handleTitleSubmit}
            className="h-7 rounded-[7px] border border-tf-apricot-header bg-tf-canvas px-2 text-tf-lg font-bold text-tf-ink focus:outline-none"
          />
        ) : (
          <button
            type="button"
            onClick={() => setIsEditingTitle(true)}
            title="Click to rename project"
            className="group inline-flex items-center gap-1.5 rounded-[7px] border border-transparent bg-transparent px-2 py-1 text-tf-lg font-bold text-tf-header-ink hover:bg-tf-header-hover hover:border-tf-header-border cursor-pointer transition-colors min-w-0"
          >
            <h1
              data-testid="header-project-title"
              className="m-0 text-tf-lg font-bold tracking-tight truncate"
            >
              {resolvedTitle}
            </h1>
            <EditIcon
              size={13}
              aria-hidden="true"
              className="shrink-0 opacity-0 group-hover:opacity-100 text-tf-header-muted transition-opacity"
            />
            {isDirty && (
              <span
                data-testid="header-dirty-dot"
                className="text-tf-warning-bg text-tf-xs leading-none ml-0.5 shrink-0"
                title="Unsaved changes"
              >
                ●
              </span>
            )}
          </button>
        )}
      </div>

      {/* Right: Preview Cluster, Save/Export, Shortcuts/Settings */}
      <div className="flex items-center gap-2 min-w-0">
        {hasPreviewControls && (
          <div className="inline-flex items-center gap-1.5">
            {connectionStatus === 'connected' && (
              <span
                data-testid="header-connection-dot"
                role="status"
                aria-label="Pop-out preview connected"
                title="Pop-out preview connected"
                className="inline-block w-2 h-2 rounded-full bg-tf-header-muted border border-tf-header-border ml-1 shrink-0"
              />
            )}

            {onQuickPlay && onTogglePreviewStartMode && (
              <button
                type="button"
                data-testid="btn-preview-start-mode"
                aria-pressed={previewStartMode === 'title'}
                title={
                  previewStartMode === 'title'
                    ? 'Preview starts at: Title screen'
                    : 'Preview starts at: Scene'
                }
                onClick={onTogglePreviewStartMode}
                className="inline-flex items-center justify-center gap-1.5 h-[30px] px-[11px] rounded-[7px] border border-transparent bg-transparent text-tf-sm font-semibold text-tf-header-muted hover:bg-tf-header-hover hover:text-tf-header-ink cursor-pointer transition-colors whitespace-nowrap"
              >
                <span>
                  Start:{' '}
                  <strong className="font-bold">
                    {previewStartMode === 'title' ? 'Title' : 'Scene'}
                  </strong>
                </span>
              </button>
            )}

            {onQuickPlay && (
              <button
                type="button"
                data-testid="btn-header-play"
                title="Play (F5)"
                onClick={onQuickPlay}
                className="inline-flex items-center justify-center gap-1.5 h-[30px] px-[11px] rounded-[7px] border border-tf-apricot bg-tf-apricot text-tf-apricot-on hover:bg-tf-apricot-hover hover:border-tf-apricot-hover text-tf-sm font-bold cursor-pointer transition-colors whitespace-nowrap"
              >
                <PlayIcon size={13} aria-hidden="true" />
                <span>Play</span>
              </button>
            )}

            {onRunFromCursor && (
              <button
                type="button"
                data-testid="btn-header-run-cursor"
                title="Run from Cursor (Alt+F5)"
                onClick={onRunFromCursor}
                className="inline-flex items-center justify-center gap-1.5 h-[30px] px-[11px] rounded-[7px] border border-tf-header-border bg-tf-header-surface text-tf-header-ink hover:bg-tf-header-hover hover:border-tf-header-ink text-tf-sm font-semibold cursor-pointer transition-colors whitespace-nowrap"
              >
                <CrosshairIcon size={13} aria-hidden="true" />
                <span>Run from Cursor</span>
              </button>
            )}
          </div>
        )}

        {hasPreviewControls && hasFileControls && (
          <div className="w-px h-[18px] bg-tf-header-border shrink-0" />
        )}

        {onSave && (
          <button
            type="button"
            data-testid="btn-manual-save"
            onClick={onSave}
            title={isDirty ? 'Save project (Ctrl+S)' : 'All changes saved'}
            className={`inline-flex items-center justify-center gap-1.5 h-[30px] px-[11px] rounded-[7px] border text-tf-sm font-semibold cursor-pointer transition-colors whitespace-nowrap ${
              isDirty
                ? 'border-tf-warning-bd bg-tf-header-surface text-tf-header-ink hover:bg-tf-header-hover hover:border-tf-header-ink'
                : 'border-tf-header-border bg-tf-header-surface text-tf-header-ink hover:bg-tf-header-hover hover:border-tf-header-ink'
            }`}
          >
            <SaveIcon size={13} aria-hidden="true" />
            <span>Save</span>
            {isDirty && (
              <span
                aria-hidden="true"
                className="inline-block w-2 h-2 rounded-full bg-tf-warning-bg border border-tf-warning-bd ml-0.5"
              />
            )}
          </button>
        )}

        {onExport && (
          <button
            type="button"
            data-testid="btn-header-export"
            onClick={onExport}
            title="Export project bundle"
            className="inline-flex items-center justify-center gap-1.5 h-[30px] px-[11px] rounded-[7px] border border-tf-header-border bg-tf-header-surface text-tf-header-ink hover:bg-tf-header-hover hover:border-tf-header-ink text-tf-sm font-semibold cursor-pointer transition-colors whitespace-nowrap"
          >
            <span>Export</span>
          </button>
        )}

        {(hasPreviewControls || hasFileControls) && hasUtilityControls && (
          <div className="w-px h-[18px] bg-tf-header-border shrink-0" />
        )}

        {onOpenShortcuts && (
          <button
            type="button"
            data-testid="btn-header-shortcuts"
            onClick={onOpenShortcuts}
            aria-label="Keyboard Shortcuts"
            title="Keyboard Shortcuts (?)"
            className="inline-flex items-center justify-center w-[30px] h-[30px] rounded-[7px] border border-transparent bg-transparent text-tf-header-muted hover:bg-tf-header-hover hover:text-tf-header-ink cursor-pointer transition-colors shrink-0"
          >
            <HelpCircleIcon size={16} aria-hidden="true" />
          </button>
        )}

        {onOpenSettings && (
          <button
            type="button"
            data-testid="btn-header-settings"
            onClick={onOpenSettings}
            aria-label="Project Settings"
            title="Project Settings (Ctrl+,)"
            className="inline-flex items-center justify-center w-[30px] h-[30px] rounded-[7px] border border-transparent bg-transparent text-tf-header-muted hover:bg-tf-header-hover hover:text-tf-header-ink cursor-pointer transition-colors shrink-0"
          >
            <SettingsIcon size={16} aria-hidden="true" />
          </button>
        )}
      </div>
    </header>
  );
};
