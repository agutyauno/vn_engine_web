import React, { useMemo, useState } from 'react';
import type { EngineDiagnostic } from '@vn-engine/shared-types';
import type { EditorDiagnostic } from '../../core/services/reconciliation';
import { cleanChapterName } from './FileExplorerPane';
import {
  AlertCircleIcon,
  AlertTriangleIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  InfoIcon,
  ZapIcon,
} from '../common/Icons';

export type DiagnosticItem = EngineDiagnostic | EditorDiagnostic;

export interface DiagnosticGroup {
  groupKey: string;
  severity: 'error' | 'warning' | 'info';
  category: 'compiler' | 'asset' | 'character' | 'runtime' | string;
  message: string;
  code?: string;
  items: DiagnosticItem[];
  quickFix?: EditorDiagnostic['quickFix'];
}

/**
 * Tên hiển thị ở cột Source: `fileName` nếu có; với chẩn đoán chỉ có `fileId` (lỗi runtime từ
 * player) thì tra tên file, không tra được thì dùng chính `fileId`.
 */
function sourceNameOf(
  diag: DiagnosticItem,
  resolveFileName?: (fileId: string) => string | undefined,
): string | undefined {
  if ('fileName' in diag && diag.fileName) return diag.fileName;
  const fileId = 'fileId' in diag ? diag.fileId : undefined;
  if (!fileId) return undefined;
  return resolveFileName?.(fileId) ?? fileId;
}

function formatSourceLabel(fileName: string, line?: number): string {
  const base = cleanChapterName(fileName);
  return line ? `${base}:${line}` : base;
}

const SeverityPill: React.FC<{ severity: DiagnosticGroup['severity']; code?: string }> = ({
  severity,
  code,
}) => {
  const isError = severity === 'error';
  const isWarning = severity === 'warning';
  const label = isError ? 'Error' : isWarning ? 'Warning' : 'Info';
  const toneClass = isError
    ? 'border-tf-danger-bd bg-tf-danger-bg text-tf-danger-fg'
    : isWarning
      ? 'border-tf-warning-bd bg-tf-warning-bg text-tf-warning-fg'
      : 'border-tf-neutral-bd bg-tf-neutral-bg text-tf-neutral-fg';

  return (
    <span
      className={`inline-flex items-center gap-1 px-[7px] py-[2px] rounded-full border text-tf-xs font-bold leading-[1.3] whitespace-nowrap ${toneClass}`}
    >
      {isError && <AlertCircleIcon size={11} aria-hidden="true" />}
      {isWarning && <AlertTriangleIcon size={11} aria-hidden="true" />}
      {!isError && !isWarning && <InfoIcon size={11} aria-hidden="true" />}
      {code ? `${label} · ${code}` : label}
    </span>
  );
};

export interface DockProblemsTableProps {
  diagnostics: DiagnosticItem[];
  /** Tra tên file từ `fileId` cho các chẩn đoán không có `fileName`. */
  resolveFileName?: (fileId: string) => string | undefined;
  onDiagnosticClick?: (diag: DiagnosticItem) => void;
  onQuickFix?: (diag: DiagnosticItem) => void;
  filter?: 'all' | 'error' | 'warning' | 'info';
  onFilterChange?: (filter: 'all' | 'error' | 'warning' | 'info') => void;
}

export const DockProblemsTable: React.FC<DockProblemsTableProps> = ({
  diagnostics,
  resolveFileName,
  onDiagnosticClick,
  onQuickFix,
  filter = 'all',
}) => {
  const [expandedGroupKeys, setExpandedGroupKeys] = useState<Set<string>>(new Set());

  const toggleGroup = (groupKey: string) => {
    setExpandedGroupKeys(prev => {
      const next = new Set(prev);
      if (next.has(groupKey)) {
        next.delete(groupKey);
      } else {
        next.add(groupKey);
      }
      return next;
    });
  };

  const filteredDiagnostics = (diagnostics || []).filter(d => {
    if (filter === 'all') return true;
    return d.severity === filter;
  });

  const diagnosticGroups = useMemo<DiagnosticGroup[]>(() => {
    const map = new Map<string, DiagnosticGroup>();

    for (const diag of filteredDiagnostics) {
      const severity = diag.severity;
      const category = 'category' in diag && diag.category ? diag.category : 'compiler';
      const code = 'code' in diag && diag.code ? diag.code : undefined;
      const key = `${severity}:${category}:${code || diag.message}`;

      const existing = map.get(key);
      if (existing) {
        existing.items.push(diag);
        if (!existing.quickFix && 'quickFix' in diag && diag.quickFix) {
          existing.quickFix = diag.quickFix;
        }
      } else {
        map.set(key, {
          groupKey: key,
          severity,
          category,
          message: diag.message,
          code,
          items: [diag],
          quickFix: 'quickFix' in diag ? diag.quickFix : undefined,
        });
      }
    }

    return Array.from(map.values());
  }, [filteredDiagnostics]);

  if (!diagnostics || diagnostics.length === 0) {
    return (
      <div
        data-testid="zero-problems-message"
        className="flex h-full items-center justify-center p-6 text-tf-muted font-tf-mono text-tf-xs"
      >
        <div className="flex items-center gap-2">
          <CheckIcon size={14} aria-hidden="true" className="text-tf-ink-2" />
          <span>Zero issues detected in current script workspace.</span>
        </div>
      </div>
    );
  }

  return (
    <div
      data-testid="dock-problems-table"
      className="h-full flex flex-col overflow-auto bg-tf-canvas px-3 py-2 select-none"
    >
      <table className="w-full border-collapse text-left text-tf-sm">
        <thead>
          <tr>
            <th className="w-[140px] border-b border-tf-border-strong bg-tf-sidetab px-2 py-1.5 text-left text-tf-xs font-bold text-tf-ink-2">
              Severity
            </th>
            <th className="w-[120px] border-b border-tf-border-strong bg-tf-sidetab px-2 py-1.5 text-left text-tf-xs font-bold text-tf-ink-2">
              Source
            </th>
            <th className="border-b border-tf-border-strong bg-tf-sidetab px-2 py-1.5 text-left text-tf-xs font-bold text-tf-ink-2">
              Message
            </th>
            <th className="w-[120px] border-b border-tf-border-strong bg-tf-sidetab px-2 py-1.5 text-left text-tf-xs font-bold text-tf-ink-2">
              Action
            </th>
          </tr>
        </thead>
        <tbody>
          {diagnosticGroups.map(group => {
            const isGroup = group.items.length > 1;

            if (!isGroup) {
              const diag = group.items[0];
              if (!diag) return null;
              const diagId = 'id' in diag && diag.id ? diag.id : group.groupKey;
              const fileName = sourceNameOf(diag, resolveFileName);
              const line = 'line' in diag ? diag.line : undefined;
              const quickFix = 'quickFix' in diag ? diag.quickFix : undefined;

              return (
                <tr
                  key={diagId}
                  data-testid={`problem-row-${diagId}`}
                  className="hover:bg-tf-hover"
                >
                  <td className="border-b border-tf-border px-2 py-1.5 align-middle">
                    <SeverityPill severity={group.severity} code={group.code} />
                  </td>

                  <td className="border-b border-tf-border px-2 py-1.5 align-middle">
                    {fileName ? (
                      <button
                        type="button"
                        onClick={() => onDiagnosticClick?.(diag)}
                        title={`Jump to ${fileName}${line ? ` line ${line}` : ''}`}
                        className="inline-flex h-6 items-center rounded-[6px] border border-transparent bg-transparent px-2 font-tf-mono text-tf-xs font-semibold tabular-nums text-tf-ink hover:bg-tf-card hover:border-tf-border-strong cursor-pointer transition-colors"
                      >
                        {formatSourceLabel(fileName, line)}
                      </button>
                    ) : (
                      <span className="text-tf-xs text-tf-muted">—</span>
                    )}
                  </td>

                  <td className="border-b border-tf-border px-2 py-1.5 align-middle text-tf-ink">
                    {group.message}
                  </td>

                  <td className="border-b border-tf-border px-2 py-1.5 align-middle">
                    {quickFix && onQuickFix ? (
                      <button
                        type="button"
                        data-testid={`btn-quickfix-${diagId}`}
                        onClick={() => onQuickFix(diag)}
                        title={`Quick Fix: ${quickFix.type}`}
                        className="inline-flex h-6 items-center gap-1 rounded-[6px] border border-tf-border-strong bg-tf-card px-2 text-tf-xs font-semibold text-tf-ink hover:bg-tf-hover hover:border-tf-ink-2 cursor-pointer transition-colors"
                      >
                        <ZapIcon size={11} aria-hidden="true" />
                        <span>Quick Fix</span>
                      </button>
                    ) : (
                      <span className="text-tf-xs text-tf-muted">—</span>
                    )}
                  </td>
                </tr>
              );
            }

            const isExpanded = expandedGroupKeys.has(group.groupKey);
            const firstItem = group.items[0];
            if (!firstItem) return null;
            const firstFileName = sourceNameOf(firstItem, resolveFileName);
            const firstLine = 'line' in firstItem ? firstItem.line : undefined;
            const showChildMessages = group.items.some(it => it.message !== firstItem.message);

            return (
              <React.Fragment key={`group-${group.groupKey}`}>
                <tr
                  data-testid={`problem-row-group-${group.groupKey}`}
                  onClick={() => toggleGroup(group.groupKey)}
                  className="cursor-pointer hover:bg-tf-hover transition-colors"
                >
                  <td className="border-b border-tf-border px-2 py-1.5 align-middle">
                    <SeverityPill severity={group.severity} code={group.code} />
                  </td>

                  <td className="border-b border-tf-border px-2 py-1.5 align-middle font-tf-mono text-tf-xs text-tf-ink-2 tabular-nums">
                    {firstFileName ? (
                      <span>
                        {formatSourceLabel(firstFileName, firstLine)}{' '}
                        <span className="font-sans text-tf-muted">(+{group.items.length - 1})</span>
                      </span>
                    ) : (
                      <span className="text-tf-muted">—</span>
                    )}
                  </td>

                  <td className="border-b border-tf-border px-2 py-1.5 align-middle text-tf-ink">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        data-testid={`btn-toggle-group-${group.groupKey}`}
                        onClick={e => {
                          e.stopPropagation();
                          toggleGroup(group.groupKey);
                        }}
                        aria-label={isExpanded ? 'Collapse group' : 'Expand group'}
                        title={isExpanded ? 'Collapse group' : 'Expand group'}
                        className="inline-flex h-5 w-5 items-center justify-center rounded-[5px] border border-transparent bg-transparent text-tf-ink-2 hover:bg-tf-card hover:text-tf-ink cursor-pointer transition-colors"
                      >
                        {isExpanded ? (
                          <ChevronDownIcon size={12} aria-hidden="true" />
                        ) : (
                          <ChevronRightIcon size={12} aria-hidden="true" />
                        )}
                      </button>
                      <span>{group.message}</span>
                      <span
                        data-testid="badge-group-count"
                        className="inline-flex items-center px-[7px] py-[2px] rounded-full border border-tf-neutral-bd bg-tf-neutral-bg text-tf-neutral-fg text-tf-xs font-bold leading-[1.3] font-tf-mono tabular-nums"
                      >
                        ×{group.items.length}
                      </span>
                    </div>
                  </td>

                  <td className="border-b border-tf-border px-2 py-1.5 align-middle">
                    {group.quickFix && onQuickFix ? (
                      <button
                        type="button"
                        data-testid={`btn-quickfix-group-${group.groupKey}`}
                        onClick={e => {
                          e.stopPropagation();
                          const target =
                            group.items.find(it => 'quickFix' in it && it.quickFix) || firstItem;
                          if (target) onQuickFix(target);
                        }}
                        title={`Quick Fix: ${group.quickFix.type}`}
                        className="inline-flex h-6 items-center gap-1 rounded-[6px] border border-tf-border-strong bg-tf-card px-2 text-tf-xs font-semibold text-tf-ink hover:bg-tf-hover hover:border-tf-ink-2 cursor-pointer transition-colors"
                      >
                        <ZapIcon size={11} aria-hidden="true" />
                        <span>Quick Fix</span>
                      </button>
                    ) : (
                      <span className="text-tf-xs text-tf-muted">—</span>
                    )}
                  </td>
                </tr>

                {isExpanded &&
                  group.items.map((item, itemIdx) => {
                    const childId =
                      'id' in item && item.id ? item.id : `${group.groupKey}-${itemIdx}`;
                    const childFileName = sourceNameOf(item, resolveFileName);
                    const childLine = 'line' in item ? item.line : undefined;
                    const childCol = 'col' in item ? item.col : undefined;
                    const childQuickFix = 'quickFix' in item ? item.quickFix : undefined;

                    return (
                      <tr
                        key={childId}
                        data-testid={`problem-row-child-${childId}`}
                        className="bg-tf-sidetab hover:bg-tf-hover transition-colors"
                      >
                        <td className="border-b border-tf-border px-2 py-1 align-middle" />

                        <td className="border-b border-tf-border px-2 py-1 align-middle">
                          {childFileName ? (
                            <button
                              type="button"
                              onClick={() => onDiagnosticClick?.(item)}
                              title={`Jump to ${childFileName}${childLine ? ` line ${childLine}` : ''}`}
                              className="inline-flex h-6 items-center rounded-[6px] border border-transparent bg-transparent px-2 font-tf-mono text-tf-xs font-semibold tabular-nums text-tf-ink hover:bg-tf-card hover:border-tf-border-strong cursor-pointer transition-colors"
                            >
                              {formatSourceLabel(childFileName, childLine)}
                            </button>
                          ) : (
                            <span className="text-tf-xs text-tf-muted">—</span>
                          )}
                        </td>

                        <td className="border-b border-tf-border px-2 py-1 pl-6 align-middle">
                          <div
                            className={
                              showChildMessages
                                ? 'flex items-baseline gap-2'
                                : 'flex items-center gap-1.5'
                            }
                          >
                            <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap font-tf-mono text-tf-xs text-tf-ink-2">
                              <span className="text-tf-muted">↳</span>
                              <span>
                                {childFileName ? cleanChapterName(childFileName) : '—'}
                                {childLine ? `:${childLine}` : ''}
                                {childCol ? `:${childCol}` : ''}
                              </span>
                            </span>
                            {showChildMessages && (
                              <span className="font-sans text-tf-sm text-tf-ink">
                                {item.message}
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="border-b border-tf-border px-2 py-1 align-middle">
                          {childQuickFix && onQuickFix ? (
                            <button
                              type="button"
                              data-testid={`btn-quickfix-${childId}`}
                              onClick={() => onQuickFix(item)}
                              title={`Quick Fix: ${childQuickFix.type}`}
                              className="inline-flex h-6 items-center gap-1 rounded-[6px] border border-tf-border-strong bg-tf-card px-2 text-tf-xs font-semibold text-tf-ink hover:bg-tf-hover hover:border-tf-ink-2 cursor-pointer transition-colors"
                            >
                              <ZapIcon size={10} aria-hidden="true" />
                              <span>Quick Fix</span>
                            </button>
                          ) : (
                            <span className="text-tf-xs text-tf-muted">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
              </React.Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
};
