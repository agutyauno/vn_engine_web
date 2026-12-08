import React, { useState } from 'react';
import type { LivePreviewStoreState } from '../../core/stores/livePreviewStore';

export type PreviewConnectionStatus = LivePreviewStoreState['connectionStatus'];

export interface RuntimeCheatInjectorProps {
  variables: Record<string, unknown>;
  localVariables?: Record<string, unknown>;
  connectionStatus?: PreviewConnectionStatus;
  onInjectVariable: (key: string, value: unknown) => void;
}

type VariableScope = 'global' | 'local';

interface WatchedVariableRow {
  scope: VariableScope;
  key: string;
  value: unknown;
}

function parseVariableValue(raw: string): unknown {
  const trimmed = raw.trim();
  if (trimmed.toLowerCase() === 'true') return true;
  if (trimmed.toLowerCase() === 'false') return false;
  if (!isNaN(Number(trimmed)) && trimmed !== '') return Number(trimmed);
  return raw;
}

export const RuntimeCheatInjector: React.FC<RuntimeCheatInjectorProps> = ({
  variables,
  localVariables,
  connectionStatus = 'standby',
  onInjectVariable,
}) => {
  const [varName, setVarName] = useState('');
  const [varValue, setVarValue] = useState('');

  const isConnected = connectionStatus === 'connected';

  const handleInject = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!isConnected) return;
    const cleanKey = varName.trim();
    if (!cleanKey) return;

    onInjectVariable(cleanKey, parseVariableValue(varValue));
    setVarValue('');
  };

  const rows: WatchedVariableRow[] = [
    ...Object.entries(variables || {}).map(([key, value]) => ({
      scope: 'global' as const,
      key,
      value,
    })),
    ...Object.entries(localVariables || {}).map(([key, value]) => ({
      scope: 'local' as const,
      key,
      value,
    })),
  ];

  return (
    <div
      data-testid="runtime-cheat-injector"
      className="flex h-full flex-col gap-2 overflow-auto bg-tf-canvas px-3 py-2 text-tf-sm text-tf-ink select-none"
    >
      {/* Inject Form */}
      <form onSubmit={handleInject} className="flex flex-wrap items-center gap-2 shrink-0">
        <input
          type="text"
          data-testid="input-cheat-var-name"
          aria-label="Variable name"
          placeholder="Variable name (e.g. trust)"
          value={varName}
          onChange={e => setVarName(e.target.value)}
          disabled={!isConnected}
          className="h-7 w-[180px] rounded-[6px] border border-tf-input-border bg-tf-canvas px-2 font-tf-mono text-tf-sm text-tf-ink placeholder:text-tf-muted disabled:border-tf-border-strong disabled:bg-tf-sidetab disabled:text-tf-ink-2 disabled:cursor-not-allowed"
        />

        <input
          type="text"
          data-testid="input-cheat-var-value"
          aria-label="Value"
          placeholder="Value (e.g. 25)"
          value={varValue}
          onChange={e => setVarValue(e.target.value)}
          disabled={!isConnected}
          className="h-7 w-[170px] rounded-[6px] border border-tf-input-border bg-tf-canvas px-2 font-tf-mono text-tf-sm text-tf-ink placeholder:text-tf-muted disabled:border-tf-border-strong disabled:bg-tf-sidetab disabled:text-tf-ink-2 disabled:cursor-not-allowed"
        />

        <button
          type="submit"
          data-testid="btn-inject-cheat"
          disabled={!isConnected || !varName.trim()}
          className="inline-flex h-7 items-center justify-center rounded-[6px] border border-tf-border-strong bg-tf-card px-[11px] text-tf-sm font-semibold text-tf-ink hover:bg-tf-hover hover:border-tf-ink-2 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer transition-colors"
        >
          Inject
        </button>
      </form>

      {/* Active Variables Watch Table */}
      {!isConnected ? (
        <div className="flex flex-1 items-center justify-center py-4 text-tf-sm text-tf-muted">
          Start Play to inspect variables
        </div>
      ) : rows.length === 0 ? (
        <div className="flex flex-1 items-center justify-center py-4 font-tf-mono text-tf-xs text-tf-muted">
          No active VM variables initialized.
        </div>
      ) : (
        <table
          data-testid="table-cheat-variables"
          className="w-full border-collapse text-left text-tf-sm"
        >
          <thead>
            <tr>
              <th className="border-b border-tf-border-strong bg-tf-sidetab px-2 py-1.5 text-left text-tf-xs font-bold text-tf-ink-2">
                Name
              </th>
              <th className="w-[100px] border-b border-tf-border-strong bg-tf-sidetab px-2 py-1.5 text-left text-tf-xs font-bold text-tf-ink-2">
                Scope
              </th>
              <th className="border-b border-tf-border-strong bg-tf-sidetab px-2 py-1.5 text-left text-tf-xs font-bold text-tf-ink-2">
                Value
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map(row => (
              <tr
                key={`${row.scope}:${row.key}`}
                className="cursor-pointer hover:bg-tf-hover transition-colors"
                onClick={() => {
                  setVarName(row.key);
                  setVarValue(String(row.value));
                }}
                title="Click to copy to inject form"
              >
                <td className="border-b border-tf-border px-2 py-1.5 align-middle font-tf-mono font-bold text-tf-ink">
                  {row.key}
                </td>
                <td className="border-b border-tf-border px-2 py-1.5 align-middle">
                  <span className="inline-flex items-center rounded-full border border-tf-neutral-bd bg-tf-neutral-bg px-[7px] py-[2px] text-tf-xs font-bold leading-[1.3] text-tf-neutral-fg">
                    {row.scope}
                  </span>
                </td>
                <td className="border-b border-tf-border px-2 py-1.5 align-middle font-tf-mono text-tf-ink">
                  {typeof row.value === 'object' ? JSON.stringify(row.value) : String(row.value)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
};
