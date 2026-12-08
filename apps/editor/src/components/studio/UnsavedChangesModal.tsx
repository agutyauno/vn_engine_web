import React, { useRef } from 'react';
import { Modal } from '../common/Modal';
import { SaveIcon, TrashIcon } from '../common/Icons';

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
  const cancelBtnRef = useRef<HTMLButtonElement>(null);

  return (
    <Modal
      isOpen={isOpen}
      title="Unsaved Changes"
      onClose={onCancel}
      canClose={!isSaving}
      initialFocus={cancelBtnRef}
      size="sm"
      testId="modal-unsaved-changes"
      closeButtonTestId="btn-close-unsaved"
      footer={
        <div className="flex w-full items-center justify-between gap-2">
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
      }
    >
      <div className="flex flex-col gap-2">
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
    </Modal>
  );
};
