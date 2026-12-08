import React, { useMemo, useRef } from 'react';
import type { ScriptFile } from '@vn-engine/shared-types';
import type { SceneIndex } from '../../core/services/sceneIndex';
import type { SceneIndexStatus } from '../../core/stores/sceneIndexStore';
import { Modal } from '../common/Modal';
import { AlertCircleIcon, AlertTriangleIcon, InfoIcon } from '../common/Icons';

export interface SafeDeleteScriptModalProps {
  isOpen: boolean;
  file: ScriptFile | null;
  files: ScriptFile[];
  sceneIndex: SceneIndex | null;
  status: SceneIndexStatus;
  onCancel: () => void;
  onConfirm: () => void;
}

interface ExternalScriptReference {
  fileName: string;
  target: string;
  line: number;
}

export const SafeDeleteScriptModal: React.FC<SafeDeleteScriptModalProps> = ({
  isOpen,
  file,
  files,
  sceneIndex,
  status,
  onCancel,
  onConfirm,
}) => {
  const cancelBtnRef = useRef<HTMLButtonElement>(null);

  const externalRefs = useMemo<ExternalScriptReference[]>(() => {
    if (!file || !sceneIndex) return [];
    const declaredScenes = new Set(
      sceneIndex.scenes.filter(s => s.fileId === file.id).map(s => s.name),
    );
    if (declaredScenes.size === 0) return [];

    const fileNamesById = new Map(files.map(f => [f.id, f.name]));
    const refs: ExternalScriptReference[] = [];
    for (const ref of sceneIndex.references) {
      if (ref.fileId === file.id) continue;
      if (!declaredScenes.has(ref.target)) continue;
      refs.push({
        fileName: fileNamesById.get(ref.fileId) ?? ref.fileId,
        target: ref.target,
        line: ref.line,
      });
    }
    return refs;
  }, [file, files, sceneIndex]);

  const active = isOpen && file !== null;
  const isInUse = externalRefs.length > 0;
  const title = isInUse ? 'Delete Script (In Use)' : 'Delete Script';
  const confirmLabel = isInUse ? 'Delete Anyway' : 'Delete Script';
  const isConfirmDisabled = status !== 'ready';

  return (
    <Modal
      isOpen={active}
      title={title}
      onClose={onCancel}
      initialFocus={cancelBtnRef}
      size="sm"
      testId="modal-safe-delete-script"
      footer={
        <>
          <button
            ref={cancelBtnRef}
            type="button"
            onClick={onCancel}
            className="h-8 rounded-[7px] border border-tf-border-strong bg-tf-canvas px-3 text-tf-sm font-semibold text-tf-ink-2 hover:bg-tf-hover hover:text-tf-ink cursor-pointer transition-colors"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={isConfirmDisabled}
            onClick={() => {
              if (!isConfirmDisabled) {
                onConfirm();
              }
            }}
            className="h-8 rounded-[7px] border border-tf-danger bg-tf-danger px-3 text-tf-sm font-bold text-tf-danger-on hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer transition-colors"
          >
            {confirmLabel}
          </button>
        </>
      }
    >
      {file ? (
        <div className="flex flex-col gap-3">
          {isInUse ? (
            <>
              <div className="flex items-start gap-2 rounded-[8px] border border-tf-warning-bd bg-tf-warning-bg px-3 py-2.5 text-tf-sm text-tf-warning-fg">
                <AlertTriangleIcon
                  size={15}
                  aria-hidden="true"
                  className="mt-0.5 shrink-0 text-tf-warning"
                />
                <div className="flex flex-col gap-0.5">
                  <div className="font-bold">Cannot safely delete &apos;{file.name}&apos;</div>
                  <div className="leading-relaxed">
                    This script is referenced by other scripts. Deleting it will break jumps unless
                    you update those references.
                  </div>
                </div>
              </div>

              <div className="flex flex-col gap-1.5">
                <div className="text-tf-xs font-bold uppercase tracking-wide text-tf-muted">
                  Script References ({externalRefs.length})
                </div>
                <div className="max-h-[180px] overflow-y-auto rounded-[8px] border border-tf-border bg-tf-sidetab divide-y divide-tf-border">
                  {externalRefs.map((ref, idx) => (
                    <div
                      key={`${ref.fileName}-${ref.target}-${ref.line}-${idx}`}
                      className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-tf-sm text-tf-ink"
                    >
                      <span className="truncate font-tf-mono">
                        {ref.fileName} · {ref.target}
                      </span>
                      <span className="shrink-0 font-tf-mono text-tf-xs font-semibold text-tf-muted">
                        L{ref.line}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </>
          ) : (
            <div className="flex flex-col gap-2">
              <p className="m-0 text-tf-base text-tf-ink">
                Are you sure you want to delete{' '}
                <strong className="font-bold">&apos;{file.name}&apos;</strong>?
              </p>
              <p className="m-0 text-tf-sm leading-relaxed text-tf-muted">
                This script is not referenced in any other scripts. Deleting it will remove the file
                from local project storage.
              </p>
            </div>
          )}

          {status === 'stale' && (
            <div className="flex items-center gap-2 rounded-[8px] border border-tf-neutral-bd bg-tf-neutral-bg px-3 py-2 text-tf-sm text-tf-neutral-fg">
              <InfoIcon size={14} aria-hidden="true" className="shrink-0" />
              <span>Waiting for the script check to finish</span>
            </div>
          )}

          {status === 'unavailable' && (
            <div className="flex items-center gap-2 rounded-[8px] border border-tf-danger-bd bg-tf-danger-bg px-3 py-2 text-tf-sm font-semibold text-tf-danger-fg">
              <AlertCircleIcon size={14} aria-hidden="true" className="shrink-0" />
              <span>Fix syntax errors before deleting.</span>
            </div>
          )}
        </div>
      ) : null}
    </Modal>
  );
};
