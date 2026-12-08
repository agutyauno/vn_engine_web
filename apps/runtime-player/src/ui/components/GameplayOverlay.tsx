import type { JSX } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { usePlayerState, usePlayerActions } from '../context/PlayerUIContext';
import { DialogueGroup } from './DialogueGroup';
import { ChoiceOverlay } from './ChoiceOverlay';
import { InputOverlay } from './InputOverlay';

const ADVANCE_KEYS = new Set<string>([' ', 'Enter', 'ArrowRight']);

export function GameplayOverlay(): JSX.Element {
  const state = usePlayerState();
  const { isCleanArtMode } = state;
  const actions = usePlayerActions();
  const heldKeysRef = useRef<Set<string>>(new Set());
  const suppressedRepeatKeysRef = useRef<Set<string>>(new Set());
  const currentActiveInput = state?.activeInput ?? null;
  const prevActiveInputRef = useRef<typeof currentActiveInput>(currentActiveInput);

  // Ghi nhận phím đang giữ vô điều kiện (kể cả khi Clean Art hay focus trong ô nhập)
  // để chặn phím lặp sau khi đóng input mà không ảnh hưởng giữ phím ở chỗ khác.
  useEffect(() => {
    const handleTrackKeyDown = (e: KeyboardEvent) => {
      heldKeysRef.current.add(e.key);
    };
    const handleTrackKeyUp = (e: KeyboardEvent) => {
      heldKeysRef.current.delete(e.key);
      suppressedRepeatKeysRef.current.delete(e.key);
      if (e.key === 'Control') {
        actions.endHeldSkip?.();
      }
    };
    const handleWindowBlur = () => {
      heldKeysRef.current.clear();
      suppressedRepeatKeysRef.current.clear();
      actions.endHeldSkip?.();
    };
    window.addEventListener('keydown', handleTrackKeyDown);
    window.addEventListener('keyup', handleTrackKeyUp);
    window.addEventListener('blur', handleWindowBlur);
    return () => {
      window.removeEventListener('keydown', handleTrackKeyDown);
      window.removeEventListener('keyup', handleTrackKeyUp);
      window.removeEventListener('blur', handleWindowBlur);
    };
  }, [actions]);

  useEffect(() => {
    const prevInput = prevActiveInputRef.current;
    prevActiveInputRef.current = currentActiveInput;
    if (prevInput !== null && currentActiveInput === null) {
      for (const key of ADVANCE_KEYS) {
        if (heldKeysRef.current.has(key)) {
          suppressedRepeatKeysRef.current.add(key);
        }
      }
    }
  }, [currentActiveInput]);

  useEffect(() => {
    if (isCleanArtMode) {
      const handleDismiss = () => actions.toggleCleanArt();
      // F5/F9 vẫn phải chặn mặc định ở Clean Art, nếu không F5 sẽ reload trang và mất tiến trình.
      const handleDismissKey = (e: KeyboardEvent) => {
        if (e.key === 'F5' || e.key === 'F9') e.preventDefault();
        handleDismiss();
      };
      window.addEventListener('pointerdown', handleDismiss);
      window.addEventListener('keydown', handleDismissKey);
      return () => {
        window.removeEventListener('pointerdown', handleDismiss);
        window.removeEventListener('keydown', handleDismissKey);
      };
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        return;
      }

      const activeModal = state?.activeModal ?? 'none';
      const pendingConfirm = state?.pendingConfirm ?? null;
      const choices = state?.activeChoices ?? [];
      const activeInput = state?.activeInput ?? null;
      const isDialogueComplete = state?.dialogue?.isComplete ?? false;

      if (e.key === 'F5') {
        e.preventDefault();
        if (activeModal === 'none' && pendingConfirm === null) {
          void actions.quickSave();
        }
        return;
      }

      if (e.key === 'F9') {
        e.preventDefault();
        if (activeModal === 'none' && pendingConfirm === null) {
          void actions.quickLoad();
        }
        return;
      }

      if (pendingConfirm !== null) {
        if (e.key === 'Escape') {
          e.preventDefault();
          actions.cancelPending();
        }
        return;
      }

      if (activeModal !== 'none') {
        if (e.key === 'Escape') {
          e.preventDefault();
          actions.closeModal();
          return;
        }
        if ((e.key === 'l' || e.key === 'L') && activeModal === 'backlog') {
          e.preventDefault();
          actions.closeModal();
          return;
        }
        return;
      }

      if (e.key === 'g' || e.key === 'G') {
        const activeEl = document.activeElement as HTMLElement | null;
        const isInputFocused =
          activeEl !== null &&
          (activeEl.tagName === 'INPUT' ||
            activeEl.tagName === 'TEXTAREA' ||
            activeEl.isContentEditable);
        if (!isInputFocused) {
          e.preventDefault();
          actions.toggleHideControls();
        }
        return;
      }

      if (choices.length > 0 || activeInput !== null) {
        // Đang chờ chọn hoặc nhập liệu: không tiến thoại, nhưng vẫn lùi, mở Settings và Backlog được
        if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
          e.preventDefault();
          actions.rollback();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          actions.openModal('settings');
        } else if (e.key === 'l' || e.key === 'L') {
          e.preventDefault();
          actions.openModal('backlog');
        }
        return;
      }

      switch (e.key) {
        case ' ':
        case 'Enter':
        case 'ArrowRight': {
          e.preventDefault();
          if (e.repeat && suppressedRepeatKeysRef.current.has(e.key)) {
            break;
          }
          if (!isDialogueComplete) {
            actions.completeDialogue();
          } else {
            actions.advance();
          }
          break;
        }
        case 'ArrowLeft':
        case 'PageUp': {
          e.preventDefault();
          actions.rollback();
          break;
        }
        case 'a':
        case 'A': {
          e.preventDefault();
          actions.toggleAuto();
          break;
        }
        case 's':
        case 'S':
        case 'Tab': {
          e.preventDefault();
          actions.toggleSkip();
          break;
        }
        case 'Control': {
          if (!e.repeat) {
            actions.startHeldSkip?.();
          }
          break;
        }
        case 'l':
        case 'L': {
          e.preventDefault();
          actions.openModal('backlog');
          break;
        }
        case 'h':
        case 'H': {
          e.preventDefault();
          actions.toggleCleanArt();
          break;
        }
        case 'Escape': {
          e.preventDefault();
          actions.openModal('settings');
          break;
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [
    isCleanArtMode,
    state?.activeModal,
    state?.pendingConfirm,
    state?.activeChoices?.length,
    state?.activeInput,
    state?.dialogue?.isComplete,
    actions,
  ]);

  const handleBottomZoneClick = (e: JSX.TargetedMouseEvent<HTMLDivElement>) => {
    e.stopPropagation();

    if (isCleanArtMode) return;
    if ((state?.pendingConfirm ?? null) !== null) return;

    const activeModal = state?.activeModal ?? 'none';
    if (activeModal !== 'none') return;

    const choices = state?.activeChoices ?? [];
    if (choices.length > 0) return;
    if ((state?.activeInput ?? null) !== null) return;

    const isVisible = state?.dialogue?.isVisible ?? false;
    const isComplete = state?.dialogue?.isComplete ?? false;

    if (isVisible && !isComplete) {
      actions.completeDialogue();
    } else {
      actions.advance();
    }
  };

  const activeModal = state?.activeModal ?? 'none';
  const isHudBlocked = activeModal !== 'none' && activeModal !== 'inspect';
  const cleanArtClass = isCleanArtMode ? ' clean-art-mode' : '';
  const dimmedClass = isHudBlocked ? ' is-hud-dimmed' : '';
  const isAwaitingPauseAdvance = state?.isAwaitingPauseAdvance ?? false;
  const isFullScreenClick = !state?.dialogue?.isVisible || isAwaitingPauseAdvance;
  const inputKey = state?.activeInput
    ? `${state.activeInput.prompt}\u0000${state.activeInput.defaultValue}`
    : 'none';

  return (
    <div
      id="gameplay-overlay"
      className={`gameplay-overlay${cleanArtClass}${dimmedClass}`}
      inert={isHudBlocked ? true : undefined}
      onContextMenu={e => {
        e.preventDefault();
        actions.toggleHideControls();
      }}
    >
      <div
        id="bottom-click-zone"
        className={`bottom-click-zone ${isFullScreenClick ? 'full-screen' : ''}`}
        onClick={handleBottomZoneClick}
      />
      <ChoiceOverlay />
      <DialogueGroup />
      <InputOverlay key={inputKey} />
      {state?.pendingConfirm === 'quick_load_overwrite' && (
        <div
          id="quickload-confirm"
          className="quickload-confirm-overlay"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="quickload-confirm-message"
          onClick={e => e.stopPropagation()}
        >
          <div className="quickload-confirm-dialog">
            <p id="quickload-confirm-message">
              Load your quick save? Any unsaved progress will be lost.
            </p>
            <div className="quickload-confirm-actions">
              <button
                id="btn-quickload-confirm"
                className="wf-btn wf-btn-danger"
                onClick={() => void actions.confirmPending()}
              >
                Load
              </button>
              <button
                id="btn-quickload-cancel"
                className="wf-btn"
                onClick={() => actions.cancelPending()}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
