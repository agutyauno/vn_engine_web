import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { DEFAULT_PLAYER_DISPLAY } from '../../core/contracts';
import { usePlayerState, usePlayerActions } from '../context/PlayerUIContext';
import {
  BackIcon,
  AutoIcon,
  SkipIcon,
  SaveIcon,
  QuickSaveIcon,
  QuickLoadIcon,
  FolderIcon,
  HistoryIcon,
  HideControlsIcon,
  EyeOffIcon,
  SettingsIcon,
  MoreMenuIcon,
} from './common/Icons';

export interface ControlBarProps {
  /**
   * `choice`: bản rút gọn hiện khi đang ở menu lựa chọn.
   * Bỏ Auto, Skip, Hide All UI vì vô nghĩa khi đang chờ người chơi chọn.
   */
  variant?: 'dialogue' | 'choice';
}

export function ControlBar({ variant = 'dialogue' }: ControlBarProps): JSX.Element {
  const {
    isControlsHidden,
    isCleanArtMode,
    activeModal,
    pendingConfirm,
    playbackMode,
    display,
    dialogue,
  } = usePlayerState();
  const actions = usePlayerActions();
  const [isPortraitMenuOpen, setIsPortraitMenuOpen] = useState(false);
  const portraitMenuBtnRef = useRef<HTMLButtonElement>(null);

  const isDialogueVariant = variant === 'dialogue';
  const isAutoActive = playbackMode === 'AUTO';
  const isSkipActive = playbackMode === 'SKIP';
  const resolvedDisplay = display ?? DEFAULT_PLAYER_DISPLAY;
  const isPortrait = resolvedDisplay.height > resolvedDisplay.width;

  const shouldAutoClose =
    !isPortrait ||
    isControlsHidden ||
    isCleanArtMode ||
    activeModal !== 'none' ||
    pendingConfirm !== null ||
    // Script ẩn hộp thoại (HIDE_DIALOGUE): ControlBar vẫn mount nhưng bị ẩn, menu phải đóng.
    (isDialogueVariant && !dialogue.isVisible);

  useEffect(() => {
    if (shouldAutoClose && isPortraitMenuOpen) {
      setIsPortraitMenuOpen(false);
    }
  }, [shouldAutoClose, isPortraitMenuOpen]);

  useEffect(() => {
    if (!isPortraitMenuOpen || shouldAutoClose) return undefined;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      setIsPortraitMenuOpen(false);
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [isPortraitMenuOpen, shouldAutoClose]);

  const handlePortraitModalAction = (modal: 'save' | 'load' | 'settings') => {
    portraitMenuBtnRef.current?.focus({ preventScroll: true });
    actions.openModal(modal);
    setIsPortraitMenuOpen(false);
  };

  return (
    <div
      id="control-bar"
      className={`control-bar ${isControlsHidden ? 'hidden' : ''}`}
      style={isControlsHidden ? { display: 'none' } : undefined}
      onClick={e => e.stopPropagation()}
    >
      {isPortrait && isPortraitMenuOpen && (
        <div
          id="portrait-menu-backdrop"
          className="portrait-menu-backdrop"
          onPointerDown={e => {
            e.stopPropagation();
          }}
          onClick={e => {
            e.stopPropagation();
            setIsPortraitMenuOpen(false);
          }}
        />
      )}

      <div className="control-bar-group" role="group" aria-label="Playback controls">
        <button
          id="btn-back"
          type="button"
          className="control-bar-btn"
          onClick={() => actions.rollback()}
          aria-label="Rollback to previous dialogue"
          title="Rollback (Back)"
        >
          <BackIcon size={15} />
        </button>
        {isDialogueVariant && (
          <button
            id="btn-auto"
            type="button"
            className={`control-bar-btn ${isAutoActive ? 'active' : ''}`}
            aria-pressed={isAutoActive ? 'true' : 'false'}
            onClick={() => actions.toggleAuto()}
            aria-label="Toggle Auto-forward mode"
            title="Auto Forward (A)"
          >
            <AutoIcon size={15} />
          </button>
        )}
        {isDialogueVariant && (
          <button
            id="btn-skip"
            type="button"
            className={`control-bar-btn ${isSkipActive ? 'active' : ''}`}
            aria-pressed={isSkipActive ? 'true' : 'false'}
            onClick={() => actions.toggleSkip()}
            aria-label="Toggle Skip mode"
            title="Skip (Tab / hold Ctrl)"
          >
            <SkipIcon size={15} />
          </button>
        )}
      </div>

      <span className="control-bar-divider" aria-hidden="true" />

      <div className="control-bar-group" role="group" aria-label="Reading controls">
        <button
          id="btn-log"
          type="button"
          className="control-bar-btn"
          onClick={() => actions.openModal('backlog')}
          aria-label="Open Dialogue History Log"
          title="Backlog (L)"
        >
          <HistoryIcon size={15} />
        </button>
        <button
          id="btn-hide-system-ui"
          type="button"
          className="control-bar-btn"
          onClick={() => actions.toggleHideControls()}
          aria-label="Hide System UI (Control Bar and choice numbers)"
          title="Hide System UI (Right Click / G)"
        >
          <HideControlsIcon size={15} />
        </button>
        {isDialogueVariant && (
          <button
            id="btn-hide-ui"
            type="button"
            className="control-bar-btn"
            onClick={() => actions.toggleCleanArt()}
            aria-label="Hide All UI Overlay"
            title="Hide All UI (H)"
          >
            <EyeOffIcon size={15} />
          </button>
        )}
      </div>

      {!isPortrait ? (
        <>
          <span className="control-bar-divider control-bar-divider-system" aria-hidden="true" />
          <div
            className="control-bar-group control-bar-system-inline"
            role="group"
            aria-label="System controls"
          >
            <button
              id="btn-save"
              type="button"
              className="control-bar-btn"
              onClick={() => actions.openModal('save')}
              aria-label="Open Save Menu"
              title="Save"
            >
              <SaveIcon size={15} />
            </button>
            <button
              id="btn-load"
              type="button"
              className="control-bar-btn"
              onClick={() => actions.openModal('load')}
              aria-label="Open Load Menu"
              title="Load"
            >
              <FolderIcon size={15} />
            </button>
            <button
              id="btn-qsave"
              type="button"
              className="control-bar-btn"
              onClick={() => void actions.quickSave()}
              aria-label="Save Game (Quick Save)"
              title="Quick Save (F5)"
            >
              <QuickSaveIcon size={15} />
            </button>
            <button
              id="btn-qload"
              type="button"
              className="control-bar-btn"
              onClick={() => void actions.quickLoad()}
              aria-label="Load Game (Quick Load)"
              title="Quick Load (F9)"
            >
              <QuickLoadIcon size={15} />
            </button>
            <button
              id="btn-menu"
              type="button"
              className="control-bar-btn"
              onClick={() => actions.openModal('settings')}
              aria-label="Open Settings Menu"
              title="Settings (Esc)"
            >
              <SettingsIcon size={15} />
            </button>
          </div>
        </>
      ) : (
        <div className="control-bar-menu-wrap">
          <button
            ref={portraitMenuBtnRef}
            id="btn-portrait-menu"
            type="button"
            className={`control-bar-btn ${isPortraitMenuOpen ? 'active' : ''}`}
            aria-label="Open system actions menu"
            aria-haspopup="menu"
            aria-expanded={isPortraitMenuOpen ? 'true' : 'false'}
            title="Menu"
            onClick={() => setIsPortraitMenuOpen(prev => !prev)}
          >
            <MoreMenuIcon size={16} />
          </button>
          {isPortraitMenuOpen && (
            <div id="portrait-system-menu" className="control-bar-popover is-open" role="menu">
              <button
                type="button"
                className="control-bar-menu-item"
                role="menuitem"
                onClick={() => handlePortraitModalAction('save')}
              >
                <SaveIcon size={15} />
                <span>Save Game</span>
              </button>
              <button
                type="button"
                className="control-bar-menu-item"
                role="menuitem"
                onClick={() => handlePortraitModalAction('load')}
              >
                <FolderIcon size={15} />
                <span>Load Game</span>
              </button>
              <button
                type="button"
                className="control-bar-menu-item"
                role="menuitem"
                onClick={() => {
                  setIsPortraitMenuOpen(false);
                  void actions.quickSave();
                }}
              >
                <QuickSaveIcon size={15} />
                <span>Quick Save</span>
              </button>
              <button
                type="button"
                className="control-bar-menu-item"
                role="menuitem"
                onClick={() => {
                  setIsPortraitMenuOpen(false);
                  void actions.quickLoad();
                }}
              >
                <QuickLoadIcon size={15} />
                <span>Quick Load</span>
              </button>
              <button
                type="button"
                className="control-bar-menu-item"
                role="menuitem"
                onClick={() => handlePortraitModalAction('settings')}
              >
                <SettingsIcon size={15} />
                <span>Game Settings</span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
