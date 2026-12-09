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
        className="fixed inset-0 z-[60] flex items-center justify-center bg-tf-backdrop backdrop-blur-xs p-4 select-none"
      >
        <div
          onClick={e => e.stopPropagation()}
          className="flex w-full max-w-md flex-col rounded-lg border border-tf-chrome-border bg-tf-chrome-bg shadow-2xl overflow-hidden font-sans"
        >
          {/* Header */}
          <div className="flex items-center justify-between border-b border-tf-chrome-border bg-tf-chrome-header px-5 py-3.5">
            <div className="flex items-center gap-2 min-w-0">
              <TrashIcon size={16} className="shrink-0 text-tf-danger-bg" aria-hidden="true" />
              <h2
                id="safe-delete-modal-title"
                className="truncate text-sm font-semibold text-tf-chrome-ink"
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
              className="rounded p-1 text-tf-chrome-muted hover:bg-tf-chrome-card hover:text-tf-chrome-ink transition shrink-0"
            >
              <CloseIcon size={16} aria-hidden="true" />
            </button>
          </div>

          {/* Content */}
          <div className="p-5 space-y-4">
            <p className="text-xs text-tf-chrome-ink-2">
              {`Remove sprite ${target.sprite} and all variants (${variants.length}) from this project?`}
            </p>

            <div className="space-y-1.5">
              <span className="block text-[11px] font-semibold uppercase tracking-wider text-tf-chrome-muted">
                {`Variants to delete (${variants.length})`}
              </span>
              <div className="max-h-44 overflow-y-auto rounded border border-tf-chrome-border bg-tf-chrome-header p-1.5 space-y-1">
                {variants.map(v => {
                  const refCount = assetUsage?.resolvedById.get(v.id)?.length ?? 0;
                  const refLabel = refCount === 1 ? '1 reference' : `${refCount} references`;
                  return (
                    <div
                      key={v.id}
                      className="flex items-center justify-between rounded bg-tf-chrome-bg/60 px-2.5 py-1.5 text-xs text-tf-chrome-ink-2"
                    >
                      <span className="font-mono truncate pr-2">{v.id}</span>
                      <span className="font-mono text-[11px] text-tf-chrome-muted shrink-0">
                        {refLabel}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Footer */}
          <div className="flex items-center justify-end gap-2 border-t border-tf-chrome-border bg-tf-chrome-header/80 px-5 py-3.5">
            <button
              ref={cancelButtonRef}
              type="button"
              data-testid="btn-cancel-delete-asset"
              onClick={onClose}
              className="rounded border border-tf-chrome-border bg-tf-chrome-card px-3.5 py-1.5 text-xs font-medium text-tf-chrome-ink-2 hover:bg-tf-chrome-hover hover:text-tf-chrome-ink transition"
            >
              Cancel
            </button>
            <button
              type="button"
              data-testid="btn-confirm-delete-asset"
              onClick={() => onConfirmDelete(target)}
              className="rounded bg-tf-danger px-3.5 py-1.5 text-xs font-semibold text-tf-danger-on hover:bg-tf-danger-fg transition"
            >
              Delete Sprite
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
      className="fixed inset-0 z-[60] flex items-center justify-center bg-tf-backdrop backdrop-blur-xs p-4 select-none"
    >
      <div
        onClick={e => e.stopPropagation()}
        className="flex w-full max-w-md flex-col rounded-lg border border-tf-chrome-border bg-tf-chrome-bg shadow-2xl overflow-hidden font-sans"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-tf-chrome-border bg-tf-chrome-header px-5 py-3.5">
          <div className="flex items-center gap-2">
            {isDanger ? (
              <AlertTriangleIcon size={16} className="text-tf-warning-bg" aria-hidden="true" />
            ) : (
              <TrashIcon size={16} className="text-tf-danger-bg" aria-hidden="true" />
            )}
            <h2 id="safe-delete-modal-title" className="text-sm font-semibold text-tf-chrome-ink">
              Delete Asset
            </h2>
          </div>
          <button
            type="button"
            data-testid="btn-close-safe-delete"
            onClick={onClose}
            aria-label="Close delete confirmation"
            title="Close"
            className="rounded p-1 text-tf-chrome-muted hover:bg-tf-chrome-card hover:text-tf-chrome-ink transition"
          >
            <CloseIcon size={16} aria-hidden="true" />
          </button>
        </div>

        {/* Content */}
        <div className="p-5 space-y-3.5">
          <p className="text-xs text-tf-chrome-ink-2">
            {`Remove ${target.id} (${categoryLabel}) from this project?`}
          </p>

          {titleRoles.length > 0 && (
            <div
              data-testid="safe-delete-title-warning"
              className="flex items-start gap-2 rounded border border-tf-warning-bd bg-tf-warning/20 p-3 text-xs text-tf-warning-bg"
            >
              <AlertTriangleIcon
                size={14}
                className="mt-0.5 shrink-0 text-tf-warning-bg"
                aria-hidden="true"
              />
              <span>
                {`Used on the title screen as: ${formattedRoles}. Deleting it removes it from the title screen.`}
              </span>
            </div>
          )}

          {assetUsage === null ? (
            <p className="text-xs text-tf-warning-bg">Waiting for the script check to finish.</p>
          ) : refs.length > 0 ? (
            <div className="space-y-1.5">
              <span className="block text-[11px] font-semibold uppercase tracking-wider text-tf-chrome-muted">
                {`Script references (${refs.length})`}
              </span>
              <div className="max-h-36 overflow-y-auto rounded border border-tf-chrome-border bg-tf-chrome-header p-1.5 space-y-1">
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
                      className="flex w-full items-center justify-between rounded bg-tf-chrome-bg/60 px-2.5 py-1.5 text-left font-mono text-xs text-tf-chrome-ink-2 hover:bg-tf-chrome-card hover:text-tf-chrome-ink transition"
                    >
                      <span>{`${fileName} · L${line}`}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : titleRoles.length === 0 ? (
            <p className="text-xs text-tf-chrome-muted">
              This asset is not referenced in any scripts and can be safely removed.
            </p>
          ) : null}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-tf-chrome-border bg-tf-chrome-header/80 px-5 py-3.5">
          <button
            ref={cancelButtonRef}
            type="button"
            data-testid="btn-cancel-delete-asset"
            onClick={onClose}
            className="rounded border border-tf-chrome-border bg-tf-chrome-card px-3.5 py-1.5 text-xs font-medium text-tf-chrome-ink-2 hover:bg-tf-chrome-hover hover:text-tf-chrome-ink transition"
          >
            Cancel
          </button>
          <button
            type="button"
            data-testid="btn-confirm-delete-asset"
            onClick={() => onConfirmDelete(target)}
            className="rounded bg-tf-danger px-3.5 py-1.5 text-xs font-semibold text-tf-danger-on hover:bg-tf-danger-fg transition"
          >
            {isDanger ? 'Delete Anyway' : 'Delete Asset'}
          </button>
        </div>
      </div>
    </div>
  );
};
