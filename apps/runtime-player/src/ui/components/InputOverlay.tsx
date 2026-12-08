import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { usePlayerActions, usePlayerState } from '../context/PlayerUIContext';

export function InputOverlay(): JSX.Element | null {
  const { activeInput, activeModal, pendingConfirm } = usePlayerState();
  const actions = usePlayerActions();
  const [value, setValue] = useState<string>(() => activeInput?.defaultValue ?? '');
  const inputRef = useRef<HTMLInputElement>(null);
  const hasActiveInput = activeInput !== null && activeInput !== undefined;
  // Khi modal (trừ inspect, vì input có thể nằm trong khối inspect) hoặc hộp xác nhận mở,
  // vô hiệu hoá ô nhập và không cho gửi ngầm dưới lớp phủ.
  const isBlocked =
    ((activeModal ?? 'none') !== 'none' && activeModal !== 'inspect') ||
    (pendingConfirm ?? null) !== null;
  const isEmpty = value.trim() === '';
  const prevBlockedRef = useRef<boolean>(isBlocked);

  useEffect(() => {
    if (!hasActiveInput || !activeInput) {
      setValue('');
      return;
    }
    setValue(activeInput.defaultValue);
    inputRef.current?.focus({ preventScroll: true });
  }, [hasActiveInput, activeInput?.prompt, activeInput?.defaultValue]);

  // Effect riêng để focus lại khi bỏ chặn mà vẫn giữ nguyên chữ người chơi đang gõ
  useEffect(() => {
    const wasBlocked = prevBlockedRef.current;
    prevBlockedRef.current = isBlocked;
    if (wasBlocked && !isBlocked && hasActiveInput) {
      inputRef.current?.focus({ preventScroll: true });
    }
  }, [isBlocked, hasActiveInput]);

  if (!activeInput) return null;

  const handleInput = (e: JSX.TargetedEvent<HTMLInputElement, Event>) => {
    setValue(e.currentTarget.value);
  };

  const handleKeyDown = (e: JSX.TargetedKeyboardEvent<HTMLInputElement>) => {
    // Giữ Enter không được gửi liên tiếp sang các lệnh input kế tiếp
    if (e.key === 'Enter' && e.repeat) {
      e.preventDefault();
    }
  };

  const handleSubmit = (e: JSX.TargetedEvent<HTMLFormElement, Event>) => {
    e.preventDefault();
    if (isBlocked || isEmpty) return;
    actions.submitInput?.(value);
  };

  return (
    <div id="input-overlay" className="input-overlay" onClick={e => e.stopPropagation()}>
      <div className="input-dialog">
        <p className="input-prompt">{activeInput.prompt}</p>
        <form className="input-form" onSubmit={handleSubmit}>
          <input
            ref={inputRef}
            type="text"
            className="input-field"
            value={value}
            disabled={isBlocked}
            aria-label={activeInput.prompt}
            onInput={handleInput}
            onChange={handleInput}
            onKeyDown={handleKeyDown}
          />
          {isEmpty && (
            <p id="input-empty-hint" className="input-hint">
              Please enter at least one character to confirm.
            </p>
          )}
          <div className="input-actions">
            <button type="submit" className="pf-btn pf-btn-primary" disabled={isBlocked || isEmpty}>
              Confirm
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
