import React, { useState } from 'react';
import type { Project } from '@vn-engine/shared-types';
import { XIcon, DownloadIcon } from '../common/Icons';

export interface ExportWizardModalProps {
  isOpen: boolean;
  project: Project;
  errorMessage?: string;
  /** Thông báo không phải lỗi (ví dụ thiếu runtime, cảnh báo kích thước); mỗi dòng một ý. */
  noticeMessage?: string;
  isExporting?: boolean;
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
  onClose,
  onExport,
}) => {
  const [selectedTarget, setSelectedTarget] = useState<ExportTarget>('web');

  if (!isOpen) return null;

  const handleDownload = () => {
    onExport(selectedTarget);
  };

  return (
    <div
      data-testid="modal-export-wizard"
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-wizard-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-4 select-none"
    >
      <div className="flex h-[440px] w-full max-w-lg flex-col rounded-lg border border-neutral-800 bg-neutral-900 shadow-2xl overflow-hidden font-sans">
        {/* Modal Header */}
        <div className="flex h-12 items-center justify-between border-b border-neutral-800 px-4 bg-neutral-950">
          <div className="flex items-center gap-2 text-sm font-semibold text-neutral-200">
            <DownloadIcon size={16} className="text-neutral-400" />
            <span id="export-wizard-modal-title">Export Release Package</span>
          </div>

          <button
            type="button"
            data-testid="btn-close-export"
            onClick={onClose}
            aria-label="Close export wizard"
            className="rounded p-1 text-neutral-400 hover:bg-neutral-800 hover:text-white transition"
          >
            <XIcon size={16} />
          </button>
        </div>

        {/* Modal Body */}
        <div className="flex-1 overflow-auto p-5 text-xs text-neutral-300 space-y-4">
          {errorMessage && (
            <div
              role="alert"
              className="rounded border border-red-800/60 bg-red-950/40 p-2.5 text-xs text-red-300"
            >
              {errorMessage}
            </div>
          )}

          {noticeMessage && (
            <div
              data-testid="export-notice"
              role="status"
              className="whitespace-pre-line rounded border border-amber-800/60 bg-amber-950/30 p-2.5 text-xs text-amber-200"
            >
              {noticeMessage}
            </div>
          )}

          <p className="text-neutral-400">
            Select the release format for{' '}
            <strong className="text-white font-medium">{project.title}</strong>:
          </p>

          <div className="space-y-2">
            {/* 1. Web Release ZIP */}
            <div
              data-testid="export-target-web"
              onClick={() => setSelectedTarget('web')}
              className={`flex items-start gap-3 p-3 rounded border cursor-pointer transition ${
                selectedTarget === 'web'
                  ? 'border-neutral-400 bg-neutral-800/80'
                  : 'border-neutral-800 bg-neutral-950/60 hover:bg-neutral-800/40'
              }`}
            >
              <input
                type="radio"
                name="export-target"
                checked={selectedTarget === 'web'}
                onChange={() => setSelectedTarget('web')}
                className="mt-0.5 accent-white"
              />
              <div>
                <span className="block font-semibold text-white">Web Release ZIP Package</span>
                <span className="text-[11px] text-neutral-400">
                  Ready-to-play ZIP with the player, project.json and a game-assets/ folder. Upload
                  it to itch.io or any static web host.
                </span>
              </div>
            </div>

            {/* 2. Desktop Electron Bundle */}
            <div
              data-testid="export-target-desktop"
              aria-disabled="true"
              className="flex items-start gap-3 p-3 rounded border border-neutral-800 bg-neutral-950/30 cursor-not-allowed opacity-60"
            >
              <input
                type="radio"
                name="export-target"
                checked={false}
                disabled
                readOnly
                className="mt-0.5 accent-white"
              />
              <div>
                <span className="flex items-center gap-2 font-semibold text-neutral-300">
                  Desktop Electron App Bundle
                  <span className="rounded border border-neutral-700 px-1.5 py-px text-[10px] font-medium uppercase tracking-wide text-neutral-400">
                    Coming soon
                  </span>
                </span>
                <span className="text-[11px] text-neutral-500">
                  Desktop packaging is not available yet. Use the Web Release ZIP for now.
                </span>
              </div>
            </div>

            {/* 3. Project Backup */}
            <div
              data-testid="export-target-backup"
              onClick={() => setSelectedTarget('backup')}
              className={`flex items-start gap-3 p-3 rounded border cursor-pointer transition ${
                selectedTarget === 'backup'
                  ? 'border-neutral-400 bg-neutral-800/80'
                  : 'border-neutral-800 bg-neutral-950/60 hover:bg-neutral-800/40'
              }`}
            >
              <input
                type="radio"
                name="export-target"
                checked={selectedTarget === 'backup'}
                onChange={() => setSelectedTarget('backup')}
                className="mt-0.5 accent-white"
              />
              <div>
                <span className="block font-semibold text-white">Project Backup (.zip)</span>
                <span className="text-[11px] text-neutral-400">
                  Scripts, settings and asset files in one ZIP. Restore it with Import on the
                  project hub.
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Modal Footer */}
        <div className="flex h-12 items-center justify-end gap-2 border-t border-neutral-800 px-4 bg-neutral-950">
          <button
            type="button"
            onClick={onClose}
            className="rounded px-3 py-1.5 text-xs font-medium text-neutral-400 hover:bg-neutral-800 hover:text-white transition"
          >
            Cancel
          </button>

          <button
            type="button"
            data-testid="btn-export-download"
            onClick={handleDownload}
            disabled={isExporting}
            className="flex items-center gap-1.5 rounded bg-white px-4 py-1.5 text-xs font-semibold text-neutral-950 hover:bg-neutral-200 transition disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <DownloadIcon size={12} />
            <span>{isExporting ? 'Exporting...' : 'Generate & Download'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
