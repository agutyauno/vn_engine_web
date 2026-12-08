// @vitest-environment jsdom
import '@testing-library/jest-dom';
import 'fake-indexeddb/auto';
import type React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within, act, waitFor } from '@testing-library/react';
import type { Project } from '@vn-engine/shared-types';
import type { EditorDiagnostic } from '../src/core/services/reconciliation';
import { IndexedDBProjectRepository } from '../src/core/repositories/IndexedDBProjectRepository';
import { usePreviewStore } from '../src/core/stores/livePreviewStore';
import { DockDrawer } from '../src/components/studio/DockDrawer';
import { DockProblemsTable } from '../src/components/studio/DockProblemsTable';
import { ConsoleLogStream, type ConsoleLogEntry } from '../src/components/studio/ConsoleLogStream';
import { RuntimeCheatInjector } from '../src/components/studio/RuntimeCheatInjector';
import { StudioWorkspacePage } from '../src/components/studio/StudioWorkspacePage';
import { setupTestStore } from './testStoreHelpers';

/**
 * TASK-editor-ui-redesign, Pha 10 (Dock): TC-17 (AC-16), TC-18 (AC-17).
 *
 * Prop mới mà test giả định (GREEN làm theo):
 *  - DockDrawer: `watchCount: number` (số biến global + local), `logCount: number` (số dòng log).
 *  - RuntimeCheatInjector: `connectionStatus: 'standby' | 'connected' | 'disconnected'`.
 *  - ConsoleLogStream: nút lọc dùng `aria-pressed` để báo nút đang chọn.
 */

type DrawerExtraProps = { watchCount?: number; logCount?: number };
type InjectorExtraProps = { connectionStatus?: 'standby' | 'connected' | 'disconnected' };

// Ép kiểu để test biên dịch được trước khi GREEN thêm prop vào interface.
const Drawer = DockDrawer as unknown as React.FC<
  React.ComponentProps<typeof DockDrawer> & DrawerExtraProps
>;
const Injector = RuntimeCheatInjector as unknown as React.FC<
  React.ComponentProps<typeof RuntimeCheatInjector> & InjectorExtraProps
>;

const renderDrawer = (props: Partial<React.ComponentProps<typeof Drawer>> = {}) =>
  render(
    <Drawer
      isOpen={true}
      activeTab="problems"
      errorCount={0}
      warningCount={0}
      watchCount={0}
      logCount={0}
      onToggleDrawer={vi.fn()}
      onSelectTab={vi.fn()}
      {...props}
    >
      <div>Body</div>
    </Drawer>,
  );

const tabs = () => {
  const all = screen.getAllByRole('tab');
  const byName = (name: string) => {
    const tab = all.find(t => t.textContent?.includes(name));
    if (!tab) throw new Error(`tab "${name}" not found`);
    return tab;
  };
  return { problems: byName('Problems'), watch: byName('Watch'), console: byName('Console') };
};

describe('TC-17: Dock tabs, Problems table and Console (AC-16)', () => {
  describe('DockDrawer tab pills and toggle', () => {
    it('TC-17: Problems tab shows red error pill (title "N errors") and amber warning pill with counts', () => {
      renderDrawer({ errorCount: 2, warningCount: 3 });
      const { problems } = tabs();

      const errorPill = within(problems).getByTitle('2 errors');
      expect(errorPill).toHaveTextContent('2');
      expect(within(problems).getByText('3')).toBeInTheDocument();
    });

    it('TC-17: error pill title is singular for 1 error', () => {
      renderDrawer({ errorCount: 1 });
      expect(within(tabs().problems).getByTitle('1 error')).toHaveTextContent('1');
    });

    it('TC-17: Problems pills are hidden when error and warning counts are 0', () => {
      renderDrawer({ errorCount: 0, warningCount: 0 });
      const { problems } = tabs();
      expect(within(problems).queryByTitle(/error/)).not.toBeInTheDocument();
      expect(problems.textContent).not.toMatch(/\d/);
    });

    it('TC-17: only the warning pill shows when there are warnings but no errors', () => {
      renderDrawer({ errorCount: 0, warningCount: 4 });
      const { problems } = tabs();
      expect(within(problems).queryByTitle(/error/)).not.toBeInTheDocument();
      expect(within(problems).getByText('4')).toBeInTheDocument();
    });

    it('TC-17: Watch tab pill shows the watched variable count', () => {
      renderDrawer({ watchCount: 3 });
      expect(within(tabs().watch).getByText('3')).toBeInTheDocument();
    });

    it('TC-17: Console tab pill shows the log count and is hidden when 0', () => {
      const { unmount } = renderDrawer({ logCount: 5 });
      expect(within(tabs().console).getByText('5')).toBeInTheDocument();
      unmount();

      renderDrawer({ logCount: 0 });
      expect(tabs().console.textContent).not.toMatch(/\d/);
    });

    it('TC-17: toggle button has title "Toggle Drawer (Ctrl+`)" and calls onToggleDrawer', () => {
      const onToggleDrawer = vi.fn();
      renderDrawer({ onToggleDrawer });
      fireEvent.click(screen.getByTitle('Toggle Drawer (Ctrl+`)'));
      expect(onToggleDrawer).toHaveBeenCalledTimes(1);
    });
  });

  describe('DockProblemsTable columns, severity pill, Source jump, Action', () => {
    const errorWithCode: EditorDiagnostic = {
      id: 'd-err',
      category: 'compiler',
      severity: 'error',
      code: 'E_X',
      message: 'Broken thing',
      fileId: 'file-main',
      fileName: 'main.vns',
      line: 12,
      col: 3,
    };
    const warningNoCode: EditorDiagnostic = {
      id: 'd-warn',
      category: 'asset',
      severity: 'warning',
      message: 'Asset bg_rooftop not found',
      fileId: 'file-ch1',
      fileName: 'chapter1.vns',
      line: 4,
      col: 1,
      quickFix: {
        type: 'create_asset',
        targetId: 'bg_rooftop',
        prefillData: { name: 'bg_rooftop', category: 'background' },
      },
    };
    const warningWithCode: EditorDiagnostic = {
      id: 'd-warn-code',
      category: 'asset',
      severity: 'warning',
      code: 'W_ASSET_MISSING',
      message: 'Asset bg_x not found',
      fileId: 'file-ch1',
      fileName: 'chapter1.vns',
      line: 9,
      col: 1,
    };

    const rowOf = (message: string) => {
      const row = screen.getByText(message).closest('tr');
      if (!row) throw new Error(`row for "${message}" not found`);
      return row as HTMLTableRowElement;
    };

    it('TC-17: table has exactly the columns Severity, Source, Message, Action', () => {
      render(<DockProblemsTable diagnostics={[errorWithCode]} onDiagnosticClick={vi.fn()} />);
      const headers = screen.getAllByRole('columnheader').map(th => th.textContent?.trim());
      expect(headers).toEqual(['Severity', 'Source', 'Message', 'Action']);
    });

    it('TC-17: severity pill reads "Error · E_X", "Warning · W_ASSET_MISSING", or just "Warning" without a code', () => {
      render(
        <DockProblemsTable
          diagnostics={[errorWithCode, warningNoCode, warningWithCode]}
          onDiagnosticClick={vi.fn()}
          onQuickFix={vi.fn()}
        />,
      );

      expect(rowOf('Broken thing').cells[0]).toHaveTextContent(/^\s*Error · E_X\s*$/);
      expect(rowOf('Asset bg_rooftop not found').cells[0]).toHaveTextContent(/^\s*Warning\s*$/);
      expect(rowOf('Asset bg_x not found').cells[0]).toHaveTextContent(
        /^\s*Warning · W_ASSET_MISSING\s*$/,
      );
    });

    it('TC-17: Message column holds the diagnostic message', () => {
      render(<DockProblemsTable diagnostics={[errorWithCode]} onDiagnosticClick={vi.fn()} />);
      expect(rowOf('Broken thing').cells[2]).toHaveTextContent(/^\s*Broken thing\s*$/);
    });

    it('TC-17: Source button "main:12" (file name without .vns) jumps to that file and line', () => {
      const onDiagnosticClick = vi.fn();
      render(
        <DockProblemsTable diagnostics={[errorWithCode]} onDiagnosticClick={onDiagnosticClick} />,
      );

      const sourceCell = rowOf('Broken thing').cells[1]!;
      const sourceBtn = within(sourceCell).getByRole('button', { name: 'main:12' });
      fireEvent.click(sourceBtn);

      expect(onDiagnosticClick).toHaveBeenCalledTimes(1);
      expect(onDiagnosticClick).toHaveBeenCalledWith(
        expect.objectContaining({ fileName: 'main.vns', line: 12 }),
      );
    });

    it('TC-17: Action shows the existing quick-fix button, or "—" when there is none', () => {
      const onQuickFix = vi.fn();
      render(
        <DockProblemsTable
          diagnostics={[errorWithCode, warningNoCode]}
          onDiagnosticClick={vi.fn()}
          onQuickFix={onQuickFix}
        />,
      );

      expect(rowOf('Broken thing').cells[3]).toHaveTextContent(/^\s*—\s*$/);

      const fixCell = rowOf('Asset bg_rooftop not found').cells[3]!;
      fireEvent.click(within(fixCell).getByRole('button'));
      expect(onQuickFix).toHaveBeenCalledWith(warningNoCode);
    });
  });

  describe('ConsoleLogStream filters and Clear', () => {
    const logs: ConsoleLogEntry[] = [
      { id: 'l1', timestamp: 1700000000000, level: 'info', message: 'info-line' },
      { id: 'l2', timestamp: 1700000001000, level: 'warn', message: 'warn-line' },
      { id: 'l3', timestamp: 1700000002000, level: 'error', message: 'error-line' },
      { id: 'l4', timestamp: 1700000003000, level: 'debug', message: 'debug-line' },
    ];

    const filterButtons = () => ({
      all: screen.getByRole('button', { name: 'All' }),
      warn: screen.getByRole('button', { name: 'Warn' }),
      info: screen.getByRole('button', { name: 'Info' }),
    });

    const visible = () =>
      ['info-line', 'warn-line', 'error-line', 'debug-line'].filter(m => screen.queryByText(m));

    it('TC-17: All is selected by default and shows every log', () => {
      render(<ConsoleLogStream logs={logs} onClearLogs={vi.fn()} />);
      const { all, warn, info } = filterButtons();
      expect(all).toHaveAttribute('aria-pressed', 'true');
      expect(warn).toHaveAttribute('aria-pressed', 'false');
      expect(info).toHaveAttribute('aria-pressed', 'false');
      expect(visible()).toEqual(['info-line', 'warn-line', 'error-line', 'debug-line']);
    });

    it('TC-17: Warn shows only warn + error; Info shows only info + debug; All shows everything again', () => {
      render(<ConsoleLogStream logs={logs} onClearLogs={vi.fn()} />);

      fireEvent.click(filterButtons().warn);
      expect(visible()).toEqual(['warn-line', 'error-line']);
      expect(filterButtons().warn).toHaveAttribute('aria-pressed', 'true');
      expect(filterButtons().all).toHaveAttribute('aria-pressed', 'false');
      expect(filterButtons().info).toHaveAttribute('aria-pressed', 'false');

      fireEvent.click(filterButtons().info);
      expect(visible()).toEqual(['info-line', 'debug-line']);
      expect(filterButtons().info).toHaveAttribute('aria-pressed', 'true');
      expect(filterButtons().warn).toHaveAttribute('aria-pressed', 'false');

      fireEvent.click(filterButtons().all);
      expect(visible()).toEqual(['info-line', 'warn-line', 'error-line', 'debug-line']);
      expect(filterButtons().all).toHaveAttribute('aria-pressed', 'true');
    });

    it('TC-17: Clear calls onClearLogs', () => {
      const onClearLogs = vi.fn();
      render(<ConsoleLogStream logs={logs} onClearLogs={onClearLogs} />);
      fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
      expect(onClearLogs).toHaveBeenCalledTimes(1);
    });
  });
});

describe('TC-18: Watch tab gated by preview connection (AC-17)', () => {
  const variables = { trust: 10 };
  const localVariables = { mood: 2 };

  const fields = () => ({
    name: screen.getByRole('textbox', { name: 'Variable name' }),
    value: screen.getByRole('textbox', { name: 'Value' }),
    inject: screen.getByRole('button', { name: 'Inject' }),
  });

  it.each(['standby', 'disconnected'] as const)(
    'TC-18: %s → inputs and Inject are disabled, shows "Start Play to inspect variables", no table',
    status => {
      const onInjectVariable = vi.fn();
      render(
        <Injector
          variables={variables}
          localVariables={localVariables}
          connectionStatus={status}
          onInjectVariable={onInjectVariable}
        />,
      );

      const { name, value, inject } = fields();
      expect(name).toBeDisabled();
      expect(value).toBeDisabled();
      expect(inject).toBeDisabled();
      expect(screen.getByText('Start Play to inspect variables')).toBeInTheDocument();
      expect(screen.queryByRole('table')).not.toBeInTheDocument();

      fireEvent.click(inject);
      expect(onInjectVariable).not.toHaveBeenCalled();
    },
  );

  it('TC-18: connected → typing trust / 25 and pressing Inject calls the inject callback (setVariableOverride path)', () => {
    const onInjectVariable = vi.fn();
    render(
      <Injector
        variables={variables}
        localVariables={localVariables}
        connectionStatus="connected"
        onInjectVariable={onInjectVariable}
      />,
    );

    const { name, value, inject } = fields();
    expect(name).toBeEnabled();
    expect(value).toBeEnabled();
    fireEvent.change(name, { target: { value: 'trust' } });
    fireEvent.change(value, { target: { value: '25' } });
    expect(inject).toBeEnabled();
    fireEvent.click(inject);

    expect(onInjectVariable).toHaveBeenCalledTimes(1);
    // Giữ cách parse hiện tại: chuỗi số được đổi thành number.
    expect(onInjectVariable).toHaveBeenCalledWith('trust', 25);
    expect(screen.queryByText('Start Play to inspect variables')).not.toBeInTheDocument();
  });

  it('TC-18: connected → table has columns Name / Scope / Value with global then local rows', () => {
    render(
      <Injector
        variables={variables}
        localVariables={localVariables}
        connectionStatus="connected"
        onInjectVariable={vi.fn()}
      />,
    );

    const table = screen.getByRole('table');
    const headers = within(table)
      .getAllByRole('columnheader')
      .map(th => th.textContent?.trim());
    expect(headers).toEqual(['Name', 'Scope', 'Value']);

    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent(/trust\s*global\s*10/);
    expect(rows[1]).toHaveTextContent(/mood\s*local\s*2/);
  });
});

describe('TC-17 / TC-18: Studio passes Watch count, log count and connection status to the dock', () => {
  const project: Project = {
    id: 'proj-dock-redesign',
    title: 'Dock Redesign Project',
    version: 1,
    ownerId: 'user-1',
    defaultLanguage: 'vi',
    updatedAt: Date.now(),
    assets: [],
    variables: [],
    uiScreens: [],
    customScripts: [],
    displaySettings: { width: 1920, height: 1080, orientation: 'landscape', lockAspectRatio: true },
    files: [
      {
        id: 'file-main',
        name: 'main.vns',
        content: 'scene start {\n  "Hello"\n}\n',
        order: 0,
        version: 1,
      },
    ],
  };

  let repo: IndexedDBProjectRepository;

  beforeEach(async () => {
    setupTestStore();
    repo = new IndexedDBProjectRepository(`dock_redesign_${Date.now()}_${Math.random()}`);
    await repo.updateProject(project);
  });

  const renderStudio = () =>
    render(
      <StudioWorkspacePage projectId={project.id} repository={repo} initialProject={project} />,
    );

  it('TC-17: Watch pill = global + local variable count; Console pill = log count (hidden at 0)', async () => {
    renderStudio();
    expect(tabs().console.textContent).not.toMatch(/\d/);

    act(() => {
      usePreviewStore.getState().syncVariables({ gold: 1, trust: 2 }, { mood: 3 });
      usePreviewStore.getState().appendConsoleLog('info', 'a');
      usePreviewStore.getState().appendConsoleLog('warn', 'b');
    });

    await waitFor(() => {
      expect(within(tabs().watch).getByText('3')).toBeInTheDocument();
    });
    expect(within(tabs().console).getByText('2')).toBeInTheDocument();
  });

  it('TC-18: Watch form follows the store connectionStatus (standby disabled, connected enabled)', async () => {
    renderStudio();
    fireEvent.click(tabs().watch);

    expect(screen.getByRole('button', { name: 'Inject' })).toBeDisabled();
    expect(screen.getByText('Start Play to inspect variables')).toBeInTheDocument();

    act(() => {
      usePreviewStore.getState().setConnectionStatus('connected');
    });

    await waitFor(() => {
      expect(screen.getByRole('textbox', { name: 'Variable name' })).toBeEnabled();
    });
    expect(screen.queryByText('Start Play to inspect variables')).not.toBeInTheDocument();
  });
});
