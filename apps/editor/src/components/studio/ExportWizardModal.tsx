import React, { useState } from 'react';
import type { Project } from '@vn-engine/shared-types';
import { Modal } from '../common/Modal';
import { DownloadIcon } from '../common/Icons';

export interface ExportMissingAssetItem {
  id: string;
  fileName?: string;
  line?: number;
}

export interface ExportWizardModalProps {
  isOpen: boolean;
  project: Project;
  errorMessage?: string;
  /** Thông báo không phải lỗi (ví dụ thiếu runtime, cảnh báo kích thước); mỗi dòng một ý. */
  noticeMessage?: string;
  isExporting?: boolean;
  missingAssets?: ReadonlyArray<ExportMissingAssetItem>;
  onConfirmMissingAssets?: () => void;
  onCancelMissingAssets?: () => void;
  onClose: () => void;
  onExport: (target: ExportTarget) => void | Promise<void>;
}

/** Desktop (Electron) chưa có `apps/desktop-shell` nên không phải là một target chọn được. */
export type ExportTarget = 'web' | 'backup';

export const ExportWizardModal: React.FC<ExportWizardModalProps> = ({
  isOpen,
  project,
  errorMessage,
  noticeMessage,
  isExporting = false,
  missingAssets,
  onConfirmMissingAssets,
  onCancelMissingAssets,
  onClose,
  onExport,
}) => {
  const [selectedTarget, setSelectedTarget] = useState<ExportTarget>('web');

  const hasMissingAssets = missingAssets !== undefined && missingAssets.length > 0;
  const uniqueMissingCount =
    missingAssets !== undefined && missingAssets.length > 0
      ? new Set(missingAssets.map(item => item.id)).size
      : 0;

  const handleDownload = () => {
    onExport(selectedTarget);
  };

  return (
    <Modal
      isOpen={isOpen}
      title="Export Release Package"
      onClose={onClose}
      canClose={!isExporting}
      size="md"
      testId="modal-export-wizard"
      closeButtonTestId="btn-close-export"
      footer={
        hasMissingAssets ? (
          <>
            <button
              type="button"
              data-testid="btn-export-missing-cancel"
              disabled={isExporting}
              onClick={onCancelMissingAssets ?? onClose}
              className="h-8 rounded-[7px] border border-tf-border-strong bg-tf-card px-3 text-tf-sm font-semibold text-tf-ink hover:bg-tf-hover disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer transition-colors"
            >
              Cancel
            </button>

            <button
              type="button"
              data-testid="btn-export-anyway"
              onClick={onConfirmMissingAssets}
              disabled={isExporting}
              className="inline-flex h-8 items-center gap-1.5 rounded-[7px] border border-tf-apricot bg-tf-apricot px-3.5 text-tf-sm font-bold text-tf-apricot-on hover:bg-tf-apricot-hover disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer transition-colors"
            >
              <DownloadIcon size={13} aria-hidden="true" />
              <span>{isExporting ? 'Exporting...' : 'Export Anyway'}</span>
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              disabled={isExporting}
              onClick={onClose}
              className="h-8 rounded-[7px] border border-tf-border-strong bg-tf-card px-3 text-tf-sm font-semibold text-tf-ink hover:bg-tf-hover disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer transition-colors"
            >
              Cancel
            </button>

            <button
              type="button"
              data-testid="btn-export-download"
              onClick={handleDownload}
              disabled={isExporting}
              className="inline-flex h-8 items-center gap-1.5 rounded-[7px] border border-tf-apricot bg-tf-apricot px-3.5 text-tf-sm font-bold text-tf-apricot-on hover:bg-tf-apricot-hover disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer transition-colors"
            >
              <DownloadIcon size={13} aria-hidden="true" />
              <span>{isExporting ? 'Exporting...' : 'Generate & Download'}</span>
            </button>
          </>
        )
      }
    >
      <div className="flex flex-col gap-3.5 text-tf-sm text-tf-ink">
        {errorMessage && (
          <div
            role="alert"
            className="rounded-[8px] border border-tf-danger-bd bg-tf-danger-bg px-3 py-2.5 text-tf-sm text-tf-danger-fg"
          >
            {errorMessage}
          </div>
        )}

        {hasMissingAssets && missingAssets ? (
          <div data-testid="export-missing-assets" className="flex flex-col gap-3">
            <div className="rounded-[8px] border border-tf-warning-bd bg-tf-warning-bg p-3 text-tf-sm text-tf-warning-fg space-y-1">
              <p className="m-0 font-bold">
                {uniqueMissingCount} {uniqueMissingCount === 1 ? 'missing asset' : 'missing assets'}
              </p>
              <p className="m-0 leading-relaxed">
                These referenced assets are missing from the project and will not be included in the
                exported package.
              </p>
            </div>

            <ul className="m-0 max-h-36 list-none divide-y divide-tf-border overflow-y-auto rounded-[8px] border border-tf-border-strong bg-tf-sidetab p-0">
              {missingAssets.map((item, idx) => {
                const parts = [item.id];
                if (item.fileName) parts.push(item.fileName);
                if (item.line !== undefined) parts.push(`line ${item.line}`);
                const label = parts.join(' · ');
                return (
                  <li
                    key={`${item.id}-${item.fileName ?? ''}-${item.line ?? ''}-${idx}`}
                    data-testid="export-missing-asset-row"
                    title={label}
                    className="truncate px-3 py-1.5 font-tf-mono text-tf-xs text-tf-ink"
                  >
                    {label}
                  </li>
                );
              })}
            </ul>
          </div>
        ) : (
          <>
            {noticeMessage && (
              <div
                data-testid="export-notice"
                role="status"
                className="whitespace-pre-line rounded-[8px] border border-tf-warning-bd bg-tf-warning-bg px-3 py-2.5 text-tf-sm text-tf-warning-fg"
              >
                {noticeMessage}
              </div>
            )}

            <p className="m-0 text-tf-muted">
              Select the release format for{' '}
              <strong className="font-bold text-tf-ink">{project.title}</strong>:
            </p>

            <div className="flex flex-col gap-2">
              {/* 1. Web Release ZIP */}
              <div
                data-testid="export-target-web"
                onClick={() => setSelectedTarget('web')}
                className={`flex items-start gap-3 rounded-[10px] border p-3 cursor-pointer transition-colors ${
                  selectedTarget === 'web'
                    ? 'border-tf-apricot bg-tf-apricot-bg'
                    : 'border-tf-border-strong bg-tf-sidetab hover:bg-tf-hover'
                }`}
              >
                <input
                  type="radio"
                  name="export-target"
                  checked={selectedTarget === 'web'}
                  onChange={() => setSelectedTarget('web')}
                  className="mt-0.5 accent-tf-apricot"
                />
                <div className="flex flex-col gap-0.5">
                  <span className="font-bold text-tf-ink">Web Release ZIP Package</span>
                  <span className="text-tf-xs leading-relaxed text-tf-ink-2">
                    Ready-to-play ZIP with the player, project.json and a game-assets/ folder.
                    Upload it to itch.io or any static web host.
                  </span>
                </div>
              </div>

              {/* 2. Desktop Electron Bundle */}
              <div
                data-testid="export-target-desktop"
                aria-disabled="true"
                className="flex items-start gap-3 rounded-[10px] border border-tf-border bg-tf-sidetab p-3 cursor-not-allowed opacity-60"
              >
                <input
                  type="radio"
                  name="export-target"
                  checked={false}
                  disabled
                  readOnly
                  className="mt-0.5 accent-tf-apricot"
                />
                <div className="flex flex-col gap-0.5">
                  <span className="flex items-center gap-2 font-bold text-tf-ink-2">
                    Desktop Electron App Bundle
                    <span className="rounded-[5px] border border-tf-border-strong bg-tf-neutral-bg px-1.5 py-px text-tf-xs font-semibold uppercase tracking-wide text-tf-neutral-fg">
                      Coming soon
                    </span>
                  </span>
                  <span className="text-tf-xs leading-relaxed text-tf-muted">
                    Desktop packaging is not available yet. Use the Web Release ZIP for now.
                  </span>
                </div>
              </div>

              {/* 3. Project Backup */}
              <div
                data-testid="export-target-backup"
                onClick={() => setSelectedTarget('backup')}
                className={`flex items-start gap-3 rounded-[10px] border p-3 cursor-pointer transition-colors ${
                  selectedTarget === 'backup'
                    ? 'border-tf-apricot bg-tf-apricot-bg'
                    : 'border-tf-border-strong bg-tf-sidetab hover:bg-tf-hover'
                }`}
              >
                <input
                  type="radio"
                  name="export-target"
                  checked={selectedTarget === 'backup'}
                  onChange={() => setSelectedTarget('backup')}
                  className="mt-0.5 accent-tf-apricot"
                />
                <div className="flex flex-col gap-0.5">
                  <span className="font-bold text-tf-ink">Project Backup (.zip)</span>
                  <span className="text-tf-xs leading-relaxed text-tf-ink-2">
                    Scripts, settings and asset files in one ZIP. Restore it with Import on the
                    project hub.
                  </span>
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
};
