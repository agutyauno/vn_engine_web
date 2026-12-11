import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { AssetCategory, Project } from '@vn-engine/shared-types';
import type { AssetUsageIndex } from '../../core/services/assetUsage';
import type { RenameAssetResult } from '../../core/stores/projectStore';
import {
  computeShadowedWarnings,
  formatExactRefsSummary,
  formatRefLine,
  formatRenameResultError,
  getInitialRenameValue,
  getRenameImpactSummary,
  getRenameInputLabel,
  getRenamePool,
  resolveRenameNewId,
  validateRenameInput,
} from '../../core/utils/assetRenameHelpers';
import { formatTitleAssetRoles } from '../../core/utils/titleSettings';
import { AlertCircleIcon, AlertTriangleIcon, CloseIcon, InfoIcon } from '../common/Icons';

export type RenameTarget =
  | { mode: 'asset'; id: string }
  | { mode: 'sprite'; sprite: string }
  | { mode: 'variant'; id: string };

export interface RenameAssetDialogProps {
  target: RenameTarget;
  project: Project;
  assetUsage: AssetUsageIndex | null;
  assetUsageStale: boolean;
  onRenameAsset: (oldId: string, newId: string) => Promise<RenameAssetResult>;
  onRenameSprite: (oldName: string, newName: string) => Promise<RenameAssetResult>;
  onClose: () => void;
}

function getDialogTitle(target: RenameTarget): string {
  if (target.mode === 'asset') return 'Rename asset';
  if (target.mode === 'sprite') return 'Rename sprite';
  return 'Rename variant';
}

/**
 * Dialog đổi tên asset, sprite hoặc variant có kiểm tra hợp lệ và xem trước tham chiếu (AC-14, AC-15, AC-16, AC-24, AC-33).
 */
export const RenameAssetDialog: React.FC<RenameAssetDialogProps> = ({
  target,
  project,
  assetUsage,
  assetUsageStale,
  onRenameAsset,
  onRenameSprite,
  onClose,
}) => {
  const targetMode = target.mode;
  const targetValue = target.mode === 'sprite' ? target.sprite : target.id;
  const initialValue = useMemo(
    () => getInitialRenameValue(targetMode, targetValue),
    [targetMode, targetValue],
  );

  const [value, setValue] = useState<string>(initialValue);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const cancelButtonRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    setValue(initialValue);
    setIsSubmitting(false);
    setSubmitError(null);
    cancelButtonRef.current?.focus();
  }, [initialValue, targetMode, targetValue]);

  useEffect(() => {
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
  }, []);

  const trimmedValue = value.trim();
  const isUnchanged = trimmedValue === initialValue;
  const isIndexStale = assetUsage === null || assetUsageStale;

  const targetAsset = useMemo(() => {
    if (target.mode === 'sprite') return undefined;
    return project.assets.find(a => a.id === target.id);
  }, [project.assets, target]);

  const targetCategory: AssetCategory =
    target.mode === 'asset' ? (targetAsset?.category ?? 'background') : 'sprite';

  const newId = useMemo(
    () => resolveRenameNewId(targetMode, targetValue, trimmedValue),
    [targetMode, targetValue, trimmedValue],
  );

  const validationError = useMemo<string | null>(
    () =>
      validateRenameInput({
        mode: targetMode,
        oldId: targetValue,
        trimmedValue,
        targetCategory,
        assets: project.assets,
      }),
    [targetMode, targetValue, trimmedValue, targetCategory, project.assets],
  );

  const ac33Warnings = useMemo(() => {
    if (isUnchanged || validationError !== null || trimmedValue.length === 0) {
      return [];
    }
    return computeShadowedWarnings({
      mode: targetMode,
      oldId: targetValue,
      newId,
      trimmedValue,
      assets: project.assets,
    });
  }, [isUnchanged, validationError, trimmedValue, targetMode, targetValue, newId, project.assets]);

  const { exactRefs, differentlyResolvedRefs, titleRoles, uniqueFileCount } = useMemo(
    () =>
      getRenameImpactSummary({
        mode: targetMode,
        targetId: target.mode === 'sprite' ? undefined : target.id,
        spriteName: target.mode === 'sprite' ? target.sprite : undefined,
        project,
        assetUsage,
      }),
    [targetMode, target, project, assetUsage],
  );

  const canApply = !isUnchanged && validationError === null && !isIndexStale && !isSubmitting;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canApply) return;

    setIsSubmitting(true);
    setSubmitError(null);
    try {
      const result =
        target.mode === 'sprite'
          ? await onRenameSprite(target.sprite, trimmedValue)
          : await onRenameAsset(target.id, newId);

      if (result.ok) {
        onCloseRef.current();
        return;
      }

      const pool = getRenamePool(targetMode, targetValue, project.assets);
      setSubmitError(
        formatRenameResultError(
          result.reason,
          target.mode === 'sprite' ? trimmedValue : newId,
          targetCategory,
          pool,
          target.mode === 'sprite',
        ),
      );
      setIsSubmitting(false);
    } catch {
      setSubmitError('Could not save the rename. Try again.');
      setIsSubmitting(false);
    }
  };

  const title = getDialogTitle(target);
  const inputLabel = getRenameInputLabel(targetMode);
  const inputId = 'rename-asset-input';

  return (
    <div
      data-testid="modal-asset-rename"
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-asset-rename-title"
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
        className="flex w-full max-w-[540px] max-h-[90vh] flex-col rounded-[14px] border border-tf-border-strong bg-tf-canvas text-tf-ink shadow-tf-float overflow-hidden font-sans"
      >
        {/* Header */}
        <div
          data-tf-surface="header"
          className="flex items-center justify-between border-b border-tf-header-border bg-tf-header px-[18px] py-[13px] text-tf-header-ink shrink-0"
        >
          <h2
            id="modal-asset-rename-title"
            className="text-tf-lg font-bold leading-snug text-tf-header-ink"
          >
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close rename dialog"
            title="Close"
            className="inline-flex h-8 w-8 items-center justify-center rounded-[7px] text-tf-header-muted hover:bg-tf-header-hover hover:text-tf-header-ink transition shrink-0 cursor-pointer"
          >
            <CloseIcon size={16} aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-1 flex-col min-h-0 overflow-hidden">
          <div className="flex-1 overflow-y-auto bg-tf-canvas p-5 space-y-3.5">
            {isIndexStale && (
              <div
                role="alert"
                className="flex items-center gap-2 rounded-[8px] border border-tf-warning-bd bg-tf-warning-bg px-3 py-2 text-tf-sm text-tf-warning-fg"
              >
                <AlertTriangleIcon
                  size={14}
                  className="shrink-0 text-tf-warning-fg"
                  aria-hidden="true"
                />
                <span>Fix syntax errors before renaming.</span>
              </div>
            )}

            <div className="space-y-1.5">
              <label htmlFor={inputId} className="block text-tf-sm font-semibold text-tf-ink-2">
                {inputLabel}
              </label>
              <input
                id={inputId}
                type="text"
                value={value}
                autoComplete="off"
                onChange={e => {
                  setValue(e.target.value);
                  if (submitError !== null) setSubmitError(null);
                }}
                className="w-full rounded-[7px] border border-tf-input-border bg-tf-canvas px-3.5 py-2.5 font-mono text-tf-sm text-tf-ink placeholder-tf-muted focus:border-tf-focus-ring focus:outline-hidden"
              />
              {validationError && (
                <p
                  role="alert"
                  className="flex items-center gap-1.5 text-tf-sm font-medium text-tf-danger-fg"
                >
                  <AlertCircleIcon size={12} className="shrink-0" aria-hidden="true" />
                  <span>{validationError}</span>
                </p>
              )}
              {submitError && (
                <p
                  role="alert"
                  className="flex items-center gap-1.5 text-tf-sm font-medium text-tf-danger-fg"
                >
                  <AlertCircleIcon size={12} className="shrink-0" aria-hidden="true" />
                  <span>{submitError}</span>
                </p>
              )}
            </div>

            {ac33Warnings.map(msg => (
              <div
                key={msg}
                className="flex items-start gap-2 rounded-[8px] border border-tf-warning-bd bg-tf-warning-bg px-3 py-2 text-tf-sm text-tf-warning-fg"
              >
                <AlertTriangleIcon
                  size={13}
                  className="mt-0.5 shrink-0 text-tf-warning-fg"
                  aria-hidden="true"
                />
                <span>{msg}</span>
              </div>
            ))}

            {titleRoles.length > 0 && (
              <div className="flex items-center gap-2 rounded-[8px] border border-tf-border bg-tf-sidetab px-3 py-2 text-tf-sm text-tf-ink-2">
                <InfoIcon size={13} className="shrink-0 text-tf-muted" aria-hidden="true" />
                <span>{`Title screen: ${formatTitleAssetRoles(titleRoles)}`}</span>
              </div>
            )}

            <div className="space-y-1.5">
              {exactRefs.length > 0 ? (
                <>
                  <p className="text-tf-sm font-medium text-tf-ink-2">
                    {formatExactRefsSummary(exactRefs.length, uniqueFileCount)}
                  </p>
                  <div className="max-h-28 overflow-y-auto rounded-[8px] border border-tf-border bg-tf-sidetab p-1.5 space-y-1">
                    {exactRefs.map((ref, idx) => (
                      <div
                        key={`${ref.loc?.fileId ?? 'f'}-${ref.loc?.line ?? 0}-${ref.loc?.col ?? 0}-${idx}`}
                        className="rounded border border-tf-border bg-tf-canvas px-2 py-1 font-mono text-tf-sm text-tf-ink-2"
                      >
                        {formatRefLine(project, ref)}
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <p className="text-tf-sm text-tf-muted">{formatExactRefsSummary(0, 0)}</p>
              )}
            </div>

            {differentlyResolvedRefs.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-tf-sm font-semibold text-tf-warning-fg">
                  {`Will resolve differently (${differentlyResolvedRefs.length})`}
                </p>
                <div className="max-h-24 overflow-y-auto rounded-[8px] border border-tf-border bg-tf-sidetab p-1.5 space-y-1">
                  {differentlyResolvedRefs.map((ref, idx) => (
                    <div
                      key={`${ref.loc?.fileId ?? 'f'}-${ref.loc?.line ?? 0}-${ref.loc?.col ?? 0}-${idx}`}
                      className="rounded border border-tf-border bg-tf-canvas px-2 py-1 font-mono text-tf-sm text-tf-muted"
                    >
                      {formatRefLine(project, ref)}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Footer */}
          <div className="flex items-center justify-end gap-2 border-t border-tf-border-strong bg-tf-sidetab px-[18px] py-3 shrink-0">
            <button
              ref={cancelButtonRef}
              type="button"
              onClick={onClose}
              className="rounded-[8px] border border-tf-border-strong bg-tf-card px-4 py-2 text-tf-sm font-semibold text-tf-ink-2 hover:bg-tf-hover hover:text-tf-ink transition cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!canApply}
              className="rounded-[8px] bg-tf-apricot px-5 py-2 text-tf-sm font-bold text-tf-apricot-on hover:bg-tf-apricot-hover disabled:opacity-50 disabled:cursor-not-allowed transition cursor-pointer"
            >
              Apply
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
