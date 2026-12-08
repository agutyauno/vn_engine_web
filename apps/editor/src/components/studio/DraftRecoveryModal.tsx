import React, { useMemo } from 'react';
import type { ScriptFile } from '@vn-engine/shared-types';
import { Modal } from '../common/Modal';
import { RotateCcwIcon, TrashIcon } from '../common/Icons';

export interface DraftRecoveryModalProps {
  isOpen: boolean;
  capturedAt: number;
  draftFiles?: ScriptFile[];
  savedFiles?: ScriptFile[];
  onRestore: () => void;
  onDiscard: () => void;
}

interface ChangedDraftFile {
  name: string;
  status: 'modified' | 'new' | 'deleted';
}

function computeChangedFiles(
  draftFiles: ReadonlyArray<ScriptFile>,
  savedFiles: ReadonlyArray<ScriptFile>,
): ChangedDraftFile[] {
  const savedById = new Map(savedFiles.map(f => [f.id, f]));
  const draftById = new Map(draftFiles.map(f => [f.id, f]));
  const changes: ChangedDraftFile[] = [];

  for (const draft of draftFiles) {
    const saved = savedById.get(draft.id);
    if (!saved) {
      changes.push({ name: draft.name, status: 'new' });
    } else if (saved.content !== draft.content || saved.name !== draft.name) {
      changes.push({ name: draft.name, status: 'modified' });
    }
  }

  for (const saved of savedFiles) {
    if (!draftById.has(saved.id)) {
      changes.push({ name: saved.name, status: 'deleted' });
    }
  }

  changes.sort((a, b) => a.name.localeCompare(b.name));
  return changes;
}

export const DraftRecoveryModal: React.FC<DraftRecoveryModalProps> = ({
  isOpen,
  capturedAt,
  draftFiles,
  savedFiles,
  onRestore,
  onDiscard,
}) => {
  const changedFiles = useMemo(() => {
    if (!draftFiles || !savedFiles) return null;
    return computeChangedFiles(draftFiles, savedFiles);
  }, [draftFiles, savedFiles]);

  const formattedTime = new Date(capturedAt).toLocaleString();

  return (
    <Modal
      isOpen={isOpen}
      title="Recover Unsaved Draft"
      initialFocus="dialog"
      size="sm"
      testId="modal-draft-recovery"
      footer={
        <>
          <button
            type="button"
            data-testid="btn-discard-draft"
            onClick={onDiscard}
            className="inline-flex h-8 items-center gap-1.5 rounded-[7px] border border-tf-border-strong bg-tf-card px-3 text-tf-sm font-semibold text-tf-danger-fg hover:border-tf-danger-bd hover:bg-tf-danger-bg cursor-pointer transition-colors"
          >
            <TrashIcon size={13} aria-hidden="true" />
            <span>Discard Draft</span>
          </button>

          <button
            type="button"
            data-testid="btn-restore-draft"
            onClick={onRestore}
            className="inline-flex h-8 items-center gap-1.5 rounded-[7px] border border-tf-apricot bg-tf-apricot px-3.5 text-tf-sm font-bold text-tf-apricot-on hover:bg-tf-apricot-hover cursor-pointer transition-colors"
          >
            <RotateCcwIcon size={13} aria-hidden="true" />
            <span>Restore Draft</span>
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-1.5">
          <p className="m-0 text-tf-base font-bold text-tf-ink">
            An unsaved script draft captured at {formattedTime} was found.
          </p>
          <p className="m-0 text-tf-sm leading-relaxed text-tf-muted">
            Would you like to restore these unsaved script changes or discard the draft and keep the
            last saved version?
          </p>
        </div>

        {changedFiles !== null && changedFiles.length > 0 && (
          <div className="flex flex-col gap-1.5">
            <div className="text-tf-xs font-bold uppercase tracking-wide text-tf-muted">
              Changed files ({changedFiles.length})
            </div>
            <ul className="m-0 max-h-[140px] list-none divide-y divide-tf-border overflow-y-auto rounded-[8px] border border-tf-border-strong bg-tf-sidetab p-0">
              {changedFiles.map((item, idx) => (
                <li
                  key={`${item.status}-${item.name}-${idx}`}
                  className="flex items-center justify-between gap-2 px-2.5 py-1.5 font-tf-mono text-tf-xs text-tf-ink"
                >
                  <span className="truncate">{item.name}</span>
                  {item.status !== 'modified' && (
                    <span
                      className={`shrink-0 font-semibold ${
                        item.status === 'new' ? 'text-tf-apricot-fg' : 'text-tf-danger-fg'
                      }`}
                    >
                      {' '}
                      {item.status === 'new' ? '(new)' : '(deleted)'}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Modal>
  );
};
