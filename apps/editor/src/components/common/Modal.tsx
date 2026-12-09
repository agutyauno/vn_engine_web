import React, { useId } from 'react';
import { useModalDialog, type UseModalDialogOptions } from '../../hooks/useModalDialog';
import { CloseIcon } from './Icons';

export interface ModalProps {
  isOpen: boolean;
  title: string;
  onClose?: () => void;
  canClose?: boolean;
  initialFocus?: UseModalDialogOptions['initialFocus'];
  size?: 'sm' | 'md' | 'lg';
  footer?: React.ReactNode;
  children: React.ReactNode;
  testId?: string;
  closeButtonTestId?: string;
}

const SIZE_CLASS: Record<NonNullable<ModalProps['size']>, string> = {
  sm: 'max-w-[440px]',
  md: 'max-w-[580px]',
  lg: 'max-w-[780px]',
};

export const Modal: React.FC<ModalProps> = ({
  isOpen,
  title,
  onClose,
  canClose,
  initialFocus,
  size = 'md',
  footer,
  children,
  testId,
  closeButtonTestId,
}) => {
  const titleId = useId();
  const dialogRef = useModalDialog<HTMLDivElement>({
    isOpen,
    onClose,
    canClose,
    initialFocus,
  });

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-60 flex items-center justify-center bg-tf-backdrop backdrop-blur-[3px] p-5">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        data-testid={testId}
        className={`w-full ${SIZE_CLASS[size]} max-h-[88vh] bg-tf-canvas text-tf-ink border border-tf-border-strong rounded-[14px] shadow-tf-float flex flex-col overflow-hidden outline-none`}
      >
        <div
          data-tf-surface="header"
          className="px-[18px] py-[13px] bg-tf-header text-tf-header-ink border-b border-tf-header-border flex items-center justify-between gap-3 shrink-0"
        >
          <h2 id={titleId} className="m-0 text-tf-lg font-bold leading-snug">
            {title}
          </h2>
          {onClose ? (
            <button
              type="button"
              data-testid={closeButtonTestId}
              onClick={onClose}
              disabled={canClose === false}
              aria-label="Close"
              className="w-[30px] h-[30px] inline-flex items-center justify-center rounded-[7px] border border-transparent bg-transparent text-tf-header-muted hover:bg-tf-header-hover hover:text-tf-header-ink disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
            >
              <CloseIcon size={16} aria-hidden="true" />
            </button>
          ) : null}
        </div>

        <div className="p-[18px] overflow-y-auto flex-1">{children}</div>

        {footer !== undefined && footer !== null && footer !== false ? (
          <div className="px-[18px] py-3 bg-tf-sidetab border-t border-tf-border-strong flex items-center justify-end gap-2 shrink-0">
            {footer}
          </div>
        ) : null}
      </div>
    </div>
  );
};
