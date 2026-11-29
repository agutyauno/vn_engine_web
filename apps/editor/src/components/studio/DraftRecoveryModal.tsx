import React, { useEffect, useRef } from 'react';
import { AlertTriangleIcon, RotateCcwIcon, TrashIcon } from '../common/Icons';

export interface DraftRecoveryModalProps {
  isOpen: boolean;
  capturedAt: number;
  onRestore: () => void;
  onDiscard: () => void;
}

export const DraftRecoveryModal: React.FC<DraftRecoveryModalProps> = ({
  isOpen,
  capturedAt,
  onRestore,
  onDiscard,
}) => {
  const dialogRef = useRef<HTMLDivElement>(null);
  const discardButtonRef = useRef<HTMLButtonElement>(null);
  const restoreButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!isOpen) return;

    dialogRef.current?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;

      const first = discardButtonRef.current;
      const last = restoreButtonRef.current;
      const active = document.activeElement;

      if (e.shiftKey) {
        if (active === first || (active !== first && active !== last)) {
          e.preventDefault();
          last?.focus();
        }
      } else if (active === last || (active !== first && active !== last)) {
        e.preventDefault();
        first?.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const formattedTime = new Date(capturedAt).toLocaleString();

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      data-testid="modal-draft-recovery"
      role="dialog"
      aria-modal="true"
      aria-labelledby="draft-recovery-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-4 select-none outline-none"
    >
      <div className="flex w-full max-w-md flex-col rounded-lg border border-neutral-800 bg-neutral-900 shadow-2xl overflow-hidden font-sans">
        {/* Header */}
        <div className="flex h-12 items-center border-b border-neutral-800 px-4 bg-neutral-950">
          <div className="flex items-center gap-2 text-sm font-semibold text-neutral-200">
            <AlertTriangleIcon size={16} className="text-amber-400" />
            <span id="draft-recovery-modal-title">Recover Unsaved Draft</span>
          </div>
        </div>

        {/* Content */}
        <div className="p-5 text-xs text-neutral-300 space-y-2">
          <p className="text-sm font-medium text-white">
            An unsaved script draft captured at {formattedTime} was found.
          </p>
          <p className="text-neutral-400 leading-relaxed">
            Would you like to restore these unsaved script changes or discard the draft and keep the
            last saved version?
          </p>
        </div>

        {/* Footer Actions */}
        <div className="flex h-14 items-center justify-end gap-2 border-t border-neutral-800 px-4 bg-neutral-950/80">
          <button
            ref={discardButtonRef}
            type="button"
            data-testid="btn-discard-draft"
            onClick={onDiscard}
            className="flex items-center gap-1.5 rounded border border-neutral-700 bg-neutral-800/80 px-3 py-1.5 text-xs font-medium text-neutral-300 hover:bg-red-950/60 hover:border-red-800 hover:text-red-300 transition"
          >
            <TrashIcon size={13} />
            <span>Discard Draft</span>
          </button>

          <button
            ref={restoreButtonRef}
            type="button"
            data-testid="btn-restore-draft"
            onClick={onRestore}
            className="flex items-center gap-1.5 rounded bg-white px-3.5 py-1.5 text-xs font-semibold text-neutral-950 hover:bg-neutral-200 transition"
          >
            <RotateCcwIcon size={13} />
            <span>Restore Draft</span>
          </button>
        </div>
      </div>
    </div>
  );
};
