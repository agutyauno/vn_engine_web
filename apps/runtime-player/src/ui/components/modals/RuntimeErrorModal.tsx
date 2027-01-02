import type { JSX } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { usePlayerState, usePlayerActions } from '../../context/PlayerUIContext';
import { AlertCircleIcon } from '../common/Icons';

/**
 * Hộp thoại chặn gameplay khi VM gặp lỗi runtime.
 * Chỉ hiện chi tiết kỹ thuật (thông điệp, scene, file, dòng, mã lỗi) khi `showDetails` là true.
 */
export function RuntimeErrorModal(): JSX.Element {
  const state = usePlayerState();
  const actions = usePlayerActions();
  const runtimeError = state.runtimeError ?? null;
  const showDetails = Boolean(runtimeError?.showDetails);
  const titleButtonRef = useRef<HTMLButtonElement>(null);

  // Đưa focus vào nút đầu tiên để người dùng bàn phím thao tác ngay.
  useEffect(() => {
    titleButtonRef.current?.focus();
  }, []);

  return (
    <div
      id="modal-runtime-error"
      className="modal-runtime-error-backdrop"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="runtime-error-title"
      onClick={e => e.stopPropagation()}
    >
      <div className="modal-runtime-error-window">
        <div className="runtime-error-header">
          <span className="runtime-error-icon" aria-hidden="true">
            <AlertCircleIcon size={22} />
          </span>
          <h2 id="runtime-error-title">Something went wrong</h2>
        </div>

        <p className="runtime-error-summary">The game ran into an error and cannot continue.</p>

        {showDetails && runtimeError && (
          <div className="runtime-error-details">
            <div className="runtime-error-message">{runtimeError.message}</div>
            <div className="runtime-error-meta">Code: {runtimeError.code}</div>
            {runtimeError.sceneName && (
              <div className="runtime-error-meta">Scene: {runtimeError.sceneName}</div>
            )}
            {runtimeError.fileName && (
              <div className="runtime-error-meta">File: {runtimeError.fileName}</div>
            )}
            {runtimeError.line !== undefined && (
              <div className="runtime-error-meta">Line: {runtimeError.line}</div>
            )}
          </div>
        )}

        <div className="runtime-error-actions">
          <button
            id="btn-runtime-error-title"
            ref={titleButtonRef}
            type="button"
            onClick={() => actions.returnToTitle()}
          >
            Back to Title
          </button>
          <button
            id="btn-runtime-error-load"
            type="button"
            onClick={() => actions.openModal('load')}
          >
            Load Game
          </button>
        </div>
      </div>
    </div>
  );
}
