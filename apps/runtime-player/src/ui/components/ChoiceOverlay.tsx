import type { JSX } from 'preact';
import { useEffect, useMemo, useState } from 'preact/hooks';
import type { PlayerViewState } from '../../core/contracts';
import { usePlayerState, usePlayerActions } from '../context/PlayerUIContext';

type ActiveChoice = NonNullable<PlayerViewState['activeChoices']>[number];

/** Lựa chọn được render, kèm chỉ số gốc trong activeChoices để gửi selectChoice. */
interface VisibleChoice {
  choice: ActiveChoice;
  originalIndex: number;
}

export function ChoiceOverlay(): JSX.Element | null {
  const { activeChoices, isControlsHidden, activeModal, pendingConfirm, settings } =
    usePlayerState();
  // Khi modal (Save/Load/Settings/Backlog) hoặc hộp xác nhận đang mở, phím không được chọn lựa chọn
  const isBlockedByOverlay =
    (activeModal ?? 'none') !== 'none' || (pendingConfirm ?? null) !== null;
  const actions = usePlayerActions();
  const [focusedIndex, setFocusedIndex] = useState<number>(0);
  // 'hidden' (TASK-APPLY-SETTINGS AC-09): bỏ lựa chọn không đủ điều kiện khỏi danh sách,
  // badge, phím số và focus đều theo vị trí hiển thị.
  const hideUnmet = settings?.unmetChoiceDisplay === 'hidden';

  const visibleChoices = useMemo<VisibleChoice[]>(() => {
    if (!activeChoices) return [];
    const all = activeChoices.map((choice, originalIndex) => ({ choice, originalIndex }));
    return hideUnmet ? all.filter(entry => entry.choice.isSatisfied) : all;
  }, [activeChoices, hideUnmet]);

  useEffect(() => {
    setFocusedIndex(0);
  }, [activeChoices]);

  useEffect(() => {
    if (visibleChoices.length === 0) return undefined;
    if (isBlockedByOverlay) return undefined;
    const count = visibleChoices.length;

    const selectVisible = (position: number) => {
      const entry = visibleChoices[position];
      if (entry?.choice.isSatisfied) {
        actions.selectChoice(entry.originalIndex);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        return;
      }

      if (e.repeat) return;

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setFocusedIndex(prev => (prev + 1) % count);
        return;
      }

      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setFocusedIndex(prev => (prev - 1 + count) % count);
        return;
      }

      if (e.key === 'Enter') {
        e.preventDefault();
        selectVisible(focusedIndex);
        return;
      }

      const num = parseInt(e.key, 10);
      if (!isNaN(num) && num >= 1 && num <= count) {
        e.preventDefault();
        selectVisible(num - 1);
        return;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [visibleChoices, focusedIndex, actions, isBlockedByOverlay]);

  if (!activeChoices || activeChoices.length === 0) return null;
  const allUnsatisfied = activeChoices.every(choice => !choice.isSatisfied);

  return (
    <div id="choice-overlay" className="choice-overlay">
      <div id="choice-buttons-list" className="choice-buttons-list">
        {visibleChoices.map(({ choice, originalIndex }, position) => {
          const isDisabled = !choice.isSatisfied;
          const isFocused = position === focusedIndex;
          return (
            <button
              key={originalIndex}
              className={`choice-button ${isDisabled ? 'disabled' : ''} ${isFocused ? 'focused' : ''}`}
              disabled={isDisabled}
              onClick={() => {
                if (!isDisabled) actions.selectChoice(originalIndex);
              }}
              aria-disabled={isDisabled}
            >
              <span
                className={`choice-badge ${isControlsHidden ? 'hidden' : ''}`}
                style={isControlsHidden ? { display: 'none' } : undefined}
              >
                [{position + 1}]
              </span>
              <span className="choice-text">{choice.text}</span>
            </button>
          );
        })}
      </div>
      {allUnsatisfied && (
        <button
          id="btn-emergency-rollback"
          className="emergency-rollback-btn"
          onClick={() => actions.rollback()}
          aria-label="Rollback to previous state"
        >
          Rollback
        </button>
      )}
    </div>
  );
}
