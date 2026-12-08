import React, { useEffect, useRef, useState } from 'react';
import { Modal } from '../common/Modal';

export interface DeleteConfirmModalProps {
  isOpen: boolean;
  projectName?: string;
  project?: { id?: string; title: string } | null;
  isDeleting?: boolean;
  onClose: () => void;
  onConfirm: () => Promise<void> | void;
}

export const DeleteConfirmModal: React.FC<DeleteConfirmModalProps> = ({
  isOpen,
  projectName = '',
  project,
  isDeleting = false,
  onClose,
  onConfirm,
}) => {
  const [typedTitle, setTypedTitle] = useState('');
  const [deleting, setDeleting] = useState(false);
  const cancelBtnRef = useRef<HTMLButtonElement>(null);

  const targetTitle = (project?.title ?? projectName).trim();

  useEffect(() => {
    if (isOpen) {
      setTypedTitle('');
    }
  }, [isOpen]);

  const isMatched = typedTitle.trim() === targetTitle && targetTitle.length > 0;
  const isBusy = deleting || isDeleting;

  const handleConfirm = async () => {
    if (!isMatched || isBusy) return;
    try {
      setDeleting(true);
      await onConfirm();
      onClose();
    } finally {
      setDeleting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      title="Delete Project"
      onClose={onClose}
      canClose={!isBusy}
      initialFocus={cancelBtnRef}
      size="sm"
      testId="modal-delete-project"
      footer={
        <>
          <button
            ref={cancelBtnRef}
            type="button"
            data-testid="btn-cancel-delete-project"
            onClick={onClose}
            disabled={isBusy}
            className="h-8 rounded-[7px] border border-tf-border-strong bg-tf-card px-3 text-tf-sm font-semibold text-tf-ink hover:bg-tf-hover disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer transition-colors"
          >
            Cancel
          </button>
          <button
            type="button"
            data-testid="btn-confirm-delete-project"
            onClick={handleConfirm}
            disabled={isBusy || !isMatched}
            className="h-8 rounded-[7px] border border-tf-danger bg-tf-danger px-3.5 text-tf-sm font-bold text-tf-danger-on hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer transition-colors"
          >
            {isBusy ? 'Deleting...' : 'Delete Permanently'}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="m-0 text-tf-sm text-tf-ink">
          Are you sure you want to delete{' '}
          <strong className="font-bold">&quot;{targetTitle}&quot;</strong>?
        </p>
        <p className="m-0 text-tf-xs leading-relaxed text-tf-muted">
          This action cannot be undone. All project scripts, assets, and settings stored locally
          will be permanently removed.
        </p>

        <div className="flex flex-col gap-1 pt-1">
          <label
            htmlFor="confirm-delete-title-input"
            className="block text-tf-xs font-semibold text-tf-ink-2"
          >
            Please type <strong className="font-bold text-tf-ink">{targetTitle}</strong> to confirm:
          </label>
          <input
            id="confirm-delete-title-input"
            data-testid="confirm-delete-title-input"
            type="text"
            value={typedTitle}
            onChange={e => setTypedTitle(e.target.value)}
            placeholder={targetTitle}
            className="h-8 w-full rounded-[6px] border border-tf-input-border bg-tf-canvas px-2.5 text-tf-sm text-tf-ink placeholder:text-tf-muted focus:outline-none"
          />
        </div>
      </div>
    </Modal>
  );
};
