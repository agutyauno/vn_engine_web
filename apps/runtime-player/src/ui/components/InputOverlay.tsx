import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { usePlayerActions, usePlayerState } from '../context/PlayerUIContext';

export function InputOverlay(): JSX.Element | null {
  const { activeInput } = usePlayerState();
  const actions = usePlayerActions();
  const [value, setValue] = useState<string>(() => activeInput?.defaultValue ?? '');
  const inputRef = useRef<HTMLInputElement>(null);
  const hasActiveInput = activeInput !== null && activeInput !== undefined;

  useEffect(() => {
    if (!hasActiveInput || !activeInput) {
      setValue('');
      return;
    }
    setValue(activeInput.defaultValue);
    inputRef.current?.focus();
  }, [hasActiveInput, activeInput?.prompt, activeInput?.defaultValue]);

  if (!activeInput) return null;

  const handleInput = (e: JSX.TargetedEvent<HTMLInputElement, Event>) => {
    setValue(e.currentTarget.value);
  };

  const handleSubmit = (e: JSX.TargetedEvent<HTMLFormElement, Event>) => {
    e.preventDefault();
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
            aria-label={activeInput.prompt}
            onInput={handleInput}
            onChange={handleInput}
          />
          <div className="input-actions">
            <button type="submit" className="wf-btn wf-btn-primary">
              Confirm
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
