import React, { useState } from 'react';
import { AlertCircleIcon, AlertTriangleIcon, TrashIcon } from '../common/Icons';
import type { ConsoleLogEntry } from '../../core/stores/livePreviewStore';

export type { ConsoleLogEntry };

export type ConsoleLogFilter = 'all' | 'warn' | 'info';

export interface ConsoleLogStreamProps {
  logs: ConsoleLogEntry[];
  onClearLogs: () => void;
}

const FILTER_OPTIONS: ReadonlyArray<{ id: ConsoleLogFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'warn', label: 'Warn' },
  { id: 'info', label: 'Info' },
];

function matchesFilter(level: ConsoleLogEntry['level'], filter: ConsoleLogFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'warn') return level === 'warn' || level === 'error';
  return level === 'info' || level === 'debug';
}

export const ConsoleLogStream: React.FC<ConsoleLogStreamProps> = ({ logs, onClearLogs }) => {
  const [filter, setFilter] = useState<ConsoleLogFilter>('all');

  const formatTime = (ts: number): string => {
    try {
      const d = new Date(ts);
      return d.toTimeString().substring(0, 8);
    } catch {
      return '00:00:00';
    }
  };

  const filteredLogs = logs.filter(log => matchesFilter(log.level, filter));

  return (
    <div
      data-testid="console-log-stream"
      className="flex h-full flex-col bg-tf-canvas text-tf-ink text-tf-sm select-none"
    >
      {/* Console Filter & Clear Bar */}
      <div className="flex items-center justify-between gap-2 border-b border-tf-border bg-tf-sidetab px-3 py-1.5 shrink-0">
        <div className="flex items-center gap-1.5">
          {FILTER_OPTIONS.map(opt => {
            const isSelected = filter === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                aria-pressed={isSelected}
                onClick={() => setFilter(opt.id)}
                className={`inline-flex h-6 items-center justify-center rounded-[6px] border px-2 text-tf-xs font-semibold cursor-pointer transition-colors ${
                  isSelected
                    ? 'border-tf-apricot-bd bg-tf-apricot-bg text-tf-apricot-fg'
                    : 'border-tf-border-strong bg-tf-card text-tf-ink hover:bg-tf-hover hover:border-tf-ink-2'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          data-testid="btn-clear-logs"
          onClick={onClearLogs}
          title="Clear Console"
          className="inline-flex h-6 items-center justify-center gap-1 rounded-[6px] border border-tf-border-strong bg-tf-card px-2 text-tf-xs font-semibold text-tf-ink hover:bg-tf-hover hover:border-tf-ink-2 cursor-pointer transition-colors"
        >
          <TrashIcon size={11} aria-hidden="true" />
          <span>Clear</span>
        </button>
      </div>

      {/* Log Feed */}
      <div className="flex-1 overflow-auto px-3 py-2 flex flex-col gap-1.5 font-tf-mono text-tf-sm">
        {logs.length === 0 ? (
          <div
            data-testid="empty-console-logs"
            className="flex h-24 items-center justify-center font-sans text-tf-xs text-tf-muted"
          >
            No console output. Engine logs will appear here during preview.
          </div>
        ) : filteredLogs.length === 0 ? (
          <div className="flex h-24 items-center justify-center font-sans text-tf-xs text-tf-muted">
            No matching console logs.
          </div>
        ) : (
          filteredLogs.map((log, idx) => {
            const isError = log.level === 'error';
            const isWarn = log.level === 'warn';
            const levelClass = isError
              ? 'border-tf-danger-bd bg-tf-danger-bg text-tf-danger-fg'
              : isWarn
                ? 'border-tf-warning-bd bg-tf-warning-bg text-tf-warning-fg'
                : 'border-tf-neutral-bd bg-tf-neutral-bg text-tf-neutral-fg';

            return (
              <div
                key={log.id || `${log.timestamp}-${idx}`}
                data-testid="console-log-item"
                className="flex items-center gap-2 rounded-[6px] border border-tf-border bg-tf-sidetab px-2 py-[5px]"
              >
                <span
                  className={`inline-flex items-center gap-1 px-[7px] py-[2px] rounded-full border text-tf-xs font-bold leading-[1.3] uppercase shrink-0 ${levelClass}`}
                >
                  {isError && <AlertCircleIcon size={11} aria-hidden="true" />}
                  {isWarn && <AlertTriangleIcon size={11} aria-hidden="true" />}
                  {log.level}
                </span>
                <span className="tabular-nums font-semibold text-tf-ink-2 shrink-0">
                  {formatTime(log.timestamp)}
                </span>
                <span className="text-tf-ink break-all">{log.message}</span>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
