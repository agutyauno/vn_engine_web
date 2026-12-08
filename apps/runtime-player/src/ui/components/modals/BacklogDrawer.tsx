import type { JSX } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { usePlayerState, usePlayerActions } from '../../context/PlayerUIContext';
import { CloseIcon, VolumeIcon } from '../common/Icons';
import { parseBacklogSegments } from '../../../core/typewriter';

export function BacklogDrawer(): JSX.Element {
  const { backlog } = usePlayerState();
  const actions = usePlayerActions();
  const listRef = useRef<HTMLDivElement>(null);

  // Cuộn tới dòng mới nhất ở cuối danh sách khi mở backlog hoặc có dòng mới.
  useEffect(() => {
    const listEl = listRef.current;
    if (listEl) {
      listEl.scrollTop = listEl.scrollHeight;
    }
  }, [backlog.length]);

  return (
    <div
      id="modal-backlog"
      className="modal-backlog-backdrop modal-backdrop backlog-backdrop"
      onClick={e => {
        if (e.target === e.currentTarget) {
          actions.closeModal();
        }
      }}
    >
      <div className="modal-backlog-window backlog-drawer">
        <div className="backlog-header modal-header">
          <h2>Dialogue History</h2>
          <button
            id="btn-close-backlog"
            type="button"
            className="btn-close-backlog btn-icon-close"
            onClick={() => actions.closeModal()}
            aria-label="Close backlog"
            title="Close"
          >
            <CloseIcon size={18} />
          </button>
        </div>
        <div ref={listRef} className="backlog-list">
          {backlog.map(entry => (
            <div key={entry.id} className="backlog-entry">
              {entry.speakerName && (
                <span
                  className="backlog-speaker"
                  style={entry.speakerColorHex ? { color: entry.speakerColorHex } : undefined}
                >
                  {entry.speakerName}
                </span>
              )}
              <span className="backlog-text">
                {parseBacklogSegments(entry.text).map((seg, sIdx) =>
                  seg.color ? (
                    <span key={sIdx} style={{ color: seg.color }}>
                      {seg.text}
                    </span>
                  ) : (
                    seg.text
                  ),
                )}
              </span>
              {entry.voiceAssetId && (
                <button
                  type="button"
                  className="btn-replay-voice"
                  onClick={() => actions.replayVoice(entry.voiceAssetId!)}
                  aria-label={`Replay voice for ${entry.speakerName ?? 'dialogue'}`}
                  title="Replay Voice"
                >
                  <VolumeIcon size={14} />
                </button>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
