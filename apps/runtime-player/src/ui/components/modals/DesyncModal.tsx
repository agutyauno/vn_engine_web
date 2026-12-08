import type { JSX } from 'preact';
import { usePlayerState, usePlayerActions } from '../../context/PlayerUIContext';
import type { DesyncModalData } from '../../../core/contracts';
import { AlertCircleIcon } from '../common/Icons';

export interface DesyncModalProps {
  data?: DesyncModalData;
}

export function DesyncModal(props: DesyncModalProps): JSX.Element {
  const state = usePlayerState();
  const actions = usePlayerActions();
  const desyncInfo = props.data ?? state.desyncData;

  return (
    <div id="modal-desync" className="modal-desync-backdrop modal-backdrop">
      <div
        className="modal-desync-window error-modal-window"
        role="alertdialog"
        aria-modal="true"
        aria-label="Script Desynchronization Warning"
      >
        <div className="desync-header">
          <span className="desync-icon" aria-hidden="true">
            <AlertCircleIcon size={20} />
          </span>
          <h2>Script Desynchronization Warning</h2>
        </div>
        <p className="runtime-error-summary">
          The script has changed since this save was created. Continuing may cause unexpected
          behavior; Restart begins this scene cleanly from the start.
        </p>
        <div className="desync-details">
          <div>Scene: {desyncInfo?.sceneName}</div>
          <div>Current Hash: {desyncInfo?.currentHash}</div>
          <div>Saved Hash: {desyncInfo?.saveHash}</div>
        </div>
        <div className="desync-actions error-modal-actions">
          <button
            id="btn-desync-cancel"
            type="button"
            className="pf-btn"
            onClick={() => actions.resolveDesync('cancel')}
            aria-label="Cancel Load"
          >
            Cancel
          </button>
          <button
            id="btn-desync-restart"
            type="button"
            className="pf-btn"
            onClick={() => actions.resolveDesync('restart')}
            aria-label="Restart Scene"
          >
            Restart
          </button>
          <button
            id="btn-desync-continue"
            type="button"
            className="pf-btn pf-btn-primary wf-btn-primary"
            onClick={() => actions.resolveDesync('continue')}
            aria-label="Continue despite desync"
          >
            Continue
          </button>
        </div>
      </div>
    </div>
  );
}
