import React, { useId, useRef } from 'react';
import { useModalDialog } from '../../hooks/useModalDialog';
import { AlertTriangleIcon, CloseIcon, SaveIcon, TrashIcon } from '../common/Icons';

export interface UnsavedChangesModalProps {
  isOpen: boolean;
  showCloseTabHint?: boolean;
  isSaving?: boolean;
  onSaveAndContinue: () => void | Promise<void>;
  onDiscardAndContinue: () => void;
  onCancel: () => void;
}

export const UnsavedChangesModal: React.FC<UnsavedChangesModalProps> = ({
  isOpen,
  showCloseTabHint = false,
  isSaving = false,
  onSaveAndContinue,
  onDiscardAndContinue,
  onCancel,
}) => {
  const titleId = useId();
  const cancelBtnRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useModalDialog<HTMLDivElement>({
    isOpen,
    onClose: onCancel,
    canClose: !isSaving,
    initialFocus: cancelBtnRef,
  });

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-60 flex items-center justify-center bg-tf-backdrop backdrop-blur-[3px] p-5 select-none">
      <div
        ref={dialogRef}
        data-testid="modal-unsaved-changes"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="flex w-full max-w-[460px] max-h-[88vh] flex-col rounded-[14px] border border-tf-border-strong bg-tf-canvas text-tf-ink shadow-tf-float overflow-hidden outline-none"
      >
        {/* Header */}
        <div
          data-tf-surface="header"
          className="flex items-center justify-between gap-3 border-b border-tf-header-border bg-tf-header px-[18px] py-[13px] text-tf-header-ink shrink-0"
        >
          <div className="flex items-center gap-2">
            <AlertTriangleIcon
              size={16}
              aria-hidden="true"
              className="shrink-0 text-tf-apricot-header"
            />
            <h2 id={titleId} className="m-0 text-tf-lg font-bold leading-snug">
              Unsaved Changes
            </h2>
          </div>

          <button
            type="button"
            data-testid="btn-close-unsaved"
            disabled={isSaving}
            onClick={onCancel}
            aria-label="Close"
            title="Close dialog"
            className="inline-flex h-[30px] w-[30px] items-center justify-center rounded-[7px] border border-transparent bg-transparent text-tf-header-muted hover:bg-tf-header-hover hover:text-tf-header-ink disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
          >
            <CloseIcon size={16} aria-hidden="true" />
          </button>
        </div>

        {/* Content */}
        <div className="flex flex-col gap-2 overflow-y-auto p-[18px] flex-1">
          <p className="m-0 text-tf-base font-bold text-tf-ink">
            There are unsaved modifications in your project.
          </p>
          <p className="m-0 text-tf-sm leading-relaxed text-tf-muted">
            Leaving or switching scenes without saving will discard any modifications made since the
            last save point. What would you like to do?
          </p>
          {showCloseTabHint && (
            <p className="m-0 text-tf-sm text-tf-muted">
              Closing an unsaved tab asks to save before closing.
            </p>
          )}
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-between gap-2 border-t border-tf-border-strong bg-tf-sidetab px-[18px] py-3 shrink-0">
          <button
            ref={cancelBtnRef}
            type="button"
            data-testid="btn-cancel-unsaved"
            disabled={isSaving}
            onClick={onCancel}
            className="h-8 rounded-[7px] border border-tf-border-strong bg-tf-canvas px-3 text-tf-sm font-semibold text-tf-ink-2 hover:bg-tf-hover hover:text-tf-ink disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer transition-colors"
          >
            Cancel
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              data-testid="btn-discard-and-continue"
              disabled={isSaving}
              onClick={onDiscardAndContinue}
              className="inline-flex h-8 items-center gap-1.5 rounded-[7px] border border-transparent bg-transparent px-3 text-tf-sm font-semibold text-tf-danger-fg hover:border-tf-danger-bd hover:bg-tf-danger-bg disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer transition-colors"
            >
              <TrashIcon size={13} aria-hidden="true" />
              <span>Don&apos;t Save</span>
            </button>

            <button
              type="button"
              data-testid="btn-save-and-continue"
              disabled={isSaving}
              onClick={onSaveAndContinue}
              className="inline-flex h-8 items-center gap-1.5 rounded-[7px] border border-tf-apricot bg-tf-apricot px-3.5 text-tf-sm font-bold text-tf-apricot-on hover:bg-tf-apricot-hover disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer transition-colors"
            >
              <SaveIcon size={13} aria-hidden="true" />
              <span>Save &amp; Continue</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
