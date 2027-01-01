import React, { useEffect, useRef } from 'react';
import type { AssetCategory, AssetRef, Project } from '@vn-engine/shared-types';
import { parseAssetId } from '@vn-engine/dsl-compiler';
import type { AssetUsageIndex } from '../../core/services/assetUsage';
import { formatTitleAssetRoles, getTitleAssetRoles } from '../../core/utils/titleSettings';
import { AlertTriangleIcon, CloseIcon, TrashIcon } from '../common/Icons';

export type DeleteTarget = { mode: 'asset'; id: string } | { mode: 'sprite'; sprite: string };

export interface SafeDeleteModalProps {
  target: DeleteTarget | null;
  project: Project;
  assetUsage: AssetUsageIndex | null;
  onConfirmDelete: (target: DeleteTarget) => void;
  onJumpToReference?: (ref: { fileId: string; line: number; column: number }) => void;
  onClose: () => void;
}

const CATEGORY_LABELS: Record<AssetCategory, string> = {
  background: 'Background',
  sprite: 'Sprite',
  bgm: 'BGM',
  sfx: 'SFX',
  voice: 'Voice',
  ui: 'UI',
};

/**
 * Dialog xác nhận xoá asset hoặc toàn bộ sprite dựa trên `AssetUsageIndex` (AC-17, AC-25).
 */
export const SafeDeleteModal: React.FC<SafeDeleteModalProps> = ({
  target,
  project,
  assetUsage,
  onConfirmDelete,
  onJumpToReference,
  onClose,
}) => {
  const cancelButtonRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const targetKey = target
    ? target.mode === 'asset'
      ? `asset:${target.id}`
      : `sprite:${target.sprite}`
    : null;

  useEffect(() => {
    if (targetKey === null) return;
    cancelButtonRef.current?.focus();
  }, [targetKey]);

  useEffect(() => {
    if (targetKey === null) return;

    const handleDocKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        e.preventDefault();
        onCloseRef.current();
      }
    };
    document.addEventListener('keydown', handleDocKeyDown);
    return () => {
      document.removeEventListener('keydown', handleDocKeyDown);
    };
  }, [targetKey]);

  if (!target) return null;

  if (target.mode === 'sprite') {
    const variants: AssetRef[] = project.assets.filter(
      a => a.category === 'sprite' && parseAssetId(a.id).sprite === target.sprite,
    );

    return (
      <div
        data-testid="safe-delete-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="safe-delete-modal-title"
        onKeyDown={e => {
          if (e.key === 'Escape' && !e.defaultPrevented) {
            e.preventDefault();
            e.stopPropagation();
            onClose();
          }
        }}
        className="fixed inset-0 z-[60] flex items-center justify-center bg-tf-backdrop backdrop-blur-[3px] p-4 select-none"
      >
        <div
          onClick={e => e.stopPropagation()}
          className="flex w-full max-w-md flex-col rounded-[14px] border border-tf-border-strong bg-tf-canvas text-tf-ink shadow-tf-float overflow-hidden font-sans"
        >
          {/* Header */}
          <div
            data-tf-surface="header"
            className="flex items-center justify-between border-b border-tf-header-border bg-tf-header px-[18px] py-[13px] text-tf-header-ink"
          >
            <div className="flex items-center gap-2 min-w-0">
              <TrashIcon size={16} className="shrink-0 text-tf-danger-bg" aria-hidden="true" />
              <h2
                id="safe-delete-modal-title"
                className="truncate text-tf-lg font-bold leading-snug text-tf-header-ink"
              >
                {`Delete sprite ${target.sprite}`}
              </h2>
            </div>
            <button
              type="button"
              data-testid="btn-close-safe-delete"
              onClick={onClose}
              aria-label="Close delete confirmation"
              title="Close"
              className="rounded-[7px] p-1 text-tf-header-muted hover:bg-tf-header-hover hover:text-tf-header-ink transition shrink-0 cursor-pointer"
            >
              <CloseIcon size={16} aria-hidden="true" />
            </button>
          </div>

          {/* Content */}
          <div className="bg-tf-canvas p-5 space-y-4">
            <p className="text-xs text-tf-ink-2">
              {`Remove sprite ${target.sprite} and all variants (${variants.length}) from this project?`}
            </p>

            {assetUsage === null && (
              <p className="text-xs font-medium text-tf-warning-fg">
                Waiting for the script check to finish.
              </p>
            )}

            <div className="space-y-1.5">
              <span className="block text-[11px] font-semibold uppercase tracking-wider text-tf-muted">
                {`Variants to delete (${variants.length})`}
              </span>
              <div className="max-h-44 overflow-y-auto rounded-[8px] border border-tf-border bg-tf-sidetab p-1.5 space-y-1">
                {variants.map(v => {
                  const refCount = assetUsage?.resolvedById.get(v.id)?.length ?? 0;
                  const refLabel = refCount === 1 ? '1 reference' : `${refCount} references`;
                  return (
                    <div
                      key={v.id}
                      className="flex items-center justify-between rounded border border-tf-border bg-tf-canvas px-2.5 py-1.5 text-xs text-tf-ink-2"
                    >
                      <span className="font-mono truncate pr-2">{v.id}</span>
                      {assetUsage !== null && (
                        <span className="font-mono text-[11px] text-tf-muted shrink-0">
                          {refLabel}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Footer */}
          <div className="flex items-center justify-end gap-2 border-t border-tf-border-strong bg-tf-sidetab px-[18px] py-3">
            <button
              ref={cancelButtonRef}
              type="button"
              data-testid="btn-cancel-delete-asset"
              onClick={onClose}
              className="rounded-[7px] border border-tf-border-strong bg-tf-card px-3.5 py-1.5 text-xs font-semibold text-tf-ink-2 hover:bg-tf-hover hover:text-tf-ink transition cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              data-testid="btn-confirm-delete-asset"
              onClick={() => onConfirmDelete(target)}
              className="rounded-[7px] bg-tf-danger px-3.5 py-1.5 text-xs font-semibold text-tf-danger-on hover:bg-tf-danger-fg transition cursor-pointer"
            >
              {assetUsage === null ? 'Delete Anyway' : 'Delete Sprite'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  const asset = project.assets.find(a => a.id === target.id);
  const categoryLabel = asset ? CATEGORY_LABELS[asset.category] : 'Asset';
  const titleRoles = getTitleAssetRoles(project, target.id);
  const formattedRoles = formatTitleAssetRoles(titleRoles);
  const refs = assetUsage?.resolvedById.get(target.id) ?? [];
  const isDanger = assetUsage === null || refs.length > 0 || titleRoles.length > 0;

  return (
    <div
      data-testid="safe-delete-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="safe-delete-modal-title"
      onKeyDown={e => {
        if (e.key === 'Escape' && !e.defaultPrevented) {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }
      }}
      className="fixed inset-0 z-[60] flex items-center justify-center bg-tf-backdrop backdrop-blur-[3px] p-4 select-none"
    >
      <div
        onClick={e => e.stopPropagation()}
        className="flex w-full max-w-md flex-col rounded-[14px] border border-tf-border-strong bg-tf-canvas text-tf-ink shadow-tf-float overflow-hidden font-sans"
      >
        {/* Header */}
        <div
          data-tf-surface="header"
          className="flex items-center justify-between border-b border-tf-header-border bg-tf-header px-[18px] py-[13px] text-tf-header-ink"
        >
          <div className="flex items-center gap-2">
            {isDanger ? (
              <AlertTriangleIcon size={16} className="text-tf-apricot-header" aria-hidden="true" />
            ) : (
              <TrashIcon size={16} className="text-tf-danger-bg" aria-hidden="true" />
            )}
            <h2
              id="safe-delete-modal-title"
              className="text-tf-lg font-bold leading-snug text-tf-header-ink"
            >
              Delete Asset
            </h2>
          </div>
          <button
            type="button"
            data-testid="btn-close-safe-delete"
            onClick={onClose}
            aria-label="Close delete confirmation"
            title="Close"
            className="rounded-[7px] p-1 text-tf-header-muted hover:bg-tf-header-hover hover:text-tf-header-ink transition cursor-pointer"
          >
            <CloseIcon size={16} aria-hidden="true" />
          </button>
        </div>

        {/* Content */}
        <div className="bg-tf-canvas p-5 space-y-3.5">
          <p className="text-xs text-tf-ink-2">
            {`Remove ${target.id} (${categoryLabel}) from this project?`}
          </p>

          {titleRoles.length > 0 && (
            <div
              data-testid="safe-delete-title-warning"
              className="flex items-start gap-2 rounded-[8px] border border-tf-warning-bd bg-tf-warning-bg p-3 text-xs text-tf-warning-fg"
            >
              <AlertTriangleIcon
                size={14}
                className="mt-0.5 shrink-0 text-tf-warning-fg"
                aria-hidden="true"
              />
              <span>
                {`Used on the title screen as: ${formattedRoles}. Deleting it removes it from the title screen.`}
              </span>
            </div>
          )}

          {assetUsage === null ? (
            <p className="text-xs font-medium text-tf-warning-fg">
              Waiting for the script check to finish.
            </p>
          ) : refs.length > 0 ? (
            <div className="space-y-1.5">
              <span className="block text-[11px] font-semibold uppercase tracking-wider text-tf-muted">
                {`Script references (${refs.length})`}
              </span>
              <div className="max-h-36 overflow-y-auto rounded-[8px] border border-tf-border bg-tf-sidetab p-1.5 space-y-1">
                {refs.map((ref, idx) => {
                  const fileId = ref.loc?.fileId ?? '';
                  const fileName =
                    project.files.find(f => f.id === fileId)?.name ?? (fileId || 'unknown');
                  const line = ref.loc?.line ?? 1;
                  const column = ref.loc?.col ?? 1;
                  return (
                    <button
                      key={`${fileId}-${line}-${column}-${idx}`}
                      type="button"
                      onClick={() => {
                        onJumpToReference?.({ fileId, line, column });
                        onClose();
                      }}
                      className="flex w-full items-center justify-between rounded border border-tf-border bg-tf-canvas px-2.5 py-1.5 text-left font-mono text-xs text-tf-ink-2 hover:bg-tf-hover hover:text-tf-ink transition cursor-pointer"
                    >
                      <span>{`${fileName} · L${line}`}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : titleRoles.length === 0 ? (
            <p className="text-xs text-tf-muted">
              This asset is not referenced in any scripts and can be safely removed.
            </p>
          ) : null}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-tf-border-strong bg-tf-sidetab px-[18px] py-3">
          <button
            ref={cancelButtonRef}
            type="button"
            data-testid="btn-cancel-delete-asset"
            onClick={onClose}
            className="rounded-[7px] border border-tf-border-strong bg-tf-card px-3.5 py-1.5 text-xs font-semibold text-tf-ink-2 hover:bg-tf-hover hover:text-tf-ink transition cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            data-testid="btn-confirm-delete-asset"
            onClick={() => onConfirmDelete(target)}
            className="rounded-[7px] bg-tf-danger px-3.5 py-1.5 text-xs font-semibold text-tf-danger-on hover:bg-tf-danger-fg transition cursor-pointer"
          >
            {isDanger ? 'Delete Anyway' : 'Delete Asset'}
          </button>
        </div>
      </div>
    </div>
  );
};
