import React from 'react';
import { useToastStore, type ToastVariant } from '../../core/stores/toastStore';
import { AlertCircleIcon, CheckIcon, CloseIcon, InfoIcon } from './Icons';

const VARIANT_CONTAINER_CLASS: Record<ToastVariant, string> = {
  success: 'bg-tf-header border-tf-header-border text-tf-header-ink',
  info: 'bg-tf-header border-tf-header-border text-tf-header-ink',
  error: 'bg-tf-danger border-tf-danger-bd text-tf-danger-on',
};

const VARIANT_ACTION_CLASS: Record<ToastVariant, string> = {
  success:
    'border-tf-header-border bg-tf-header-surface text-tf-header-ink hover:bg-tf-header-hover',
  info: 'border-tf-header-border bg-tf-header-surface text-tf-header-ink hover:bg-tf-header-hover',
  error: 'border-tf-danger-bd bg-tf-danger-fg text-tf-danger-on hover:opacity-90',
};

const VARIANT_CLOSE_CLASS: Record<ToastVariant, string> = {
  success: 'text-tf-header-muted hover:bg-tf-header-hover hover:text-tf-header-ink',
  info: 'text-tf-header-muted hover:bg-tf-header-hover hover:text-tf-header-ink',
  error: 'text-tf-danger-on hover:bg-tf-danger-fg hover:border-tf-danger-bd',
};

function renderVariantIcon(variant: ToastVariant): React.ReactNode {
  if (variant === 'error') {
    return <AlertCircleIcon size={14} className="shrink-0" aria-hidden="true" />;
  }
  if (variant === 'success') {
    return <CheckIcon size={14} className="shrink-0" aria-hidden="true" />;
  }
  return <InfoIcon size={14} className="shrink-0" aria-hidden="true" />;
}

export const ToastHost: React.FC = () => {
  const toasts = useToastStore(state => state.toasts);
  const dismiss = useToastStore(state => state.dismiss);

  if (toasts.length === 0) return null;

  return (
    <div className="fixed bottom-[18px] right-[18px] z-80 flex flex-col items-end gap-2 max-w-[420px] pointer-events-none">
      {toasts.map(toast => {
        const isError = toast.variant === 'error';
        return (
          <div
            key={toast.id}
            role={isError ? 'alert' : 'status'}
            data-tf-surface={isError ? undefined : 'header'}
            className={`pointer-events-auto flex items-center gap-2 px-3.5 py-[9px] rounded-[10px] border text-tf-sm font-semibold shadow-tf-float ${VARIANT_CONTAINER_CLASS[toast.variant]}`}
          >
            {renderVariantIcon(toast.variant)}
            <span>{toast.message}</span>
            {toast.action ? (
              <button
                type="button"
                onClick={() => {
                  toast.action?.run();
                  dismiss(toast.id);
                }}
                className={`h-[22px] px-2 rounded-[6px] border text-tf-xs font-bold cursor-pointer whitespace-nowrap transition-colors ${VARIANT_ACTION_CLASS[toast.variant]}`}
              >
                {toast.action.label}
              </button>
            ) : null}
            {isError ? (
              <button
                type="button"
                onClick={() => dismiss(toast.id)}
                aria-label="Dismiss notification"
                className={`w-[22px] h-[22px] p-0 rounded-[6px] border border-transparent bg-transparent inline-flex items-center justify-center cursor-pointer shrink-0 transition-colors ${VARIANT_CLOSE_CLASS[toast.variant]}`}
              >
                <CloseIcon size={12} aria-hidden="true" />
              </button>
            ) : null}
          </div>
        );
      })}
    </div>
  );
};
