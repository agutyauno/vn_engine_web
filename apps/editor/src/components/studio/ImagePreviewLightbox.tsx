import React from 'react';
import { CloseIcon } from '../common/Icons';

export interface ImagePreviewLightboxProps {
  title: string;
  subtitle?: string;
  src: string;
  testId?: string;
  onClose: () => void;
}

/**
 * Lightbox phóng to ảnh preview dùng chung trong các modal chỉnh sửa asset.
 */
export const ImagePreviewLightbox: React.FC<ImagePreviewLightboxProps> = ({
  title,
  subtitle,
  src,
  testId = 'modal-edit-preview-lightbox',
  onClose,
}) => (
  <div
    data-testid={testId}
    role="dialog"
    aria-modal="true"
    aria-label={`Image preview: ${title}`}
    onClick={onClose}
    className="fixed inset-0 z-[60] flex items-center justify-center bg-tf-backdrop backdrop-blur-[3px] p-6 select-none"
  >
    <div
      onClick={e => e.stopPropagation()}
      className="relative flex max-h-[90vh] max-w-4xl flex-col items-center overflow-hidden rounded-[14px] border border-tf-border-strong bg-tf-canvas text-tf-ink shadow-tf-float"
    >
      <div
        data-tf-surface="header"
        className="flex w-full items-center justify-between gap-3 border-b border-tf-header-border bg-tf-header px-[18px] py-[13px] text-tf-header-ink"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="truncate font-mono text-tf-sm font-bold">{title}</span>
          {subtitle && (
            <span className="shrink-0 font-mono text-tf-xs text-tf-header-muted tabular-nums">
              {subtitle}
            </span>
          )}
        </div>
        <button
          type="button"
          data-testid="btn-close-edit-preview"
          aria-label="Close image preview"
          title="Close"
          draggable={false}
          onClick={onClose}
          className="cursor-pointer rounded-[7px] p-1 text-tf-header-muted transition hover:bg-tf-header-hover hover:text-tf-header-ink"
        >
          <CloseIcon size={16} aria-hidden="true" />
        </button>
      </div>
      <div className="flex max-h-[80vh] w-full items-center justify-center overflow-auto bg-tf-sidetab p-4">
        <img
          src={src}
          alt={title}
          className="max-h-[75vh] max-w-full rounded-[8px] object-contain"
        />
      </div>
    </div>
  </div>
);
