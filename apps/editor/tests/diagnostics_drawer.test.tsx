// @vitest-environment jsdom
import '@testing-library/jest-dom';
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';
import type { EngineDiagnostic, Project } from '@vn-engine/shared-types';
import { IndexedDBProjectRepository } from '../src/core/repositories/IndexedDBProjectRepository';
import { usePreviewStore } from '../src/core/stores/livePreviewStore';
import { CompilerService } from '../src/core/services/compilerService';
import type { EditorDiagnostic } from '../src/core/services/reconciliation';
import { DockDrawer } from '../src/components/studio/DockDrawer';
import { DockProblemsTable } from '../src/components/studio/DockProblemsTable';
import { RuntimeCheatInjector } from '../src/components/studio/RuntimeCheatInjector';
import { ConsoleLogStream, type ConsoleLogEntry } from '../src/components/studio/ConsoleLogStream';
import { StudioWorkspacePage } from '../src/components/studio/StudioWorkspacePage';

const sampleProject: Project = {
  id: 'proj-drawer-test',
  title: 'Diagnostics Drawer Project',
  version: 1,
  ownerId: 'user-1',
  defaultLanguage: 'vi',
  updatedAt: Date.now(),
  variables: [],
  uiScreens: [],
  customScripts: [],
  displaySettings: {
    width: 1920,
    height: 1080,
    orientation: 'landscape',
    lockAspectRatio: true,
  },
  files: [
    {
      id: 'file-main',
      name: 'main.vns',
      content: 'scene start {\n  background bg_school\n  alice: "Hello world!"\n}\n',
      order: 0,
      version: 1,
    },
    {
      id: 'file-chap2',
      name: 'chapter2.vns',
      content: 'scene chapter_two {\n  background bg_sunset\n  bob: "Good evening!"\n}\n',
      order: 1,
      version: 1,
    },
  ],
  assets: [
    {
      id: 'bg_school',
      category: 'background',
      ext: 'png',
      storageUrl: 'assets/bg_school.png',
      sizeBytes: 1024,
    },
  ],
};

const sampleDiagnostics: EditorDiagnostic[] = [
  {
    id: 'diag-1',
    category: 'compiler',
    severity: 'error',
    message: 'Syntax error: unexpected token "invalid_opcode"',
    fileId: 'file-main',
    fileName: 'main.vns',
    line: 12,
    col: 5,
  },
  {
    id: 'diag-2',
    category: 'asset',
    severity: 'warning',
    message: "Uncreated asset 'bg_sunset.png' referenced in script",
    fileId: 'file-chap2',
    fileName: 'chapter2.vns',
    line: 1,
    col: 1,
    quickFix: {
      type: 'create_asset',
      targetId: 'bg_sunset.png',
      prefillData: { name: 'bg_sunset.png', category: 'backgrounds' },
    },
  },
  {
    id: 'diag-3',
    category: 'character',
    severity: 'warning',
    message: "Uncreated character 'bob' referenced in script",
    fileId: 'file-chap2',
    fileName: 'chapter2.vns',
    line: 2,
    col: 1,
    quickFix: {
      type: 'create_character',
      targetId: 'bob',
      prefillData: { id: 'bob', name: 'bob' },
    },
  },
];

describe('Milestone 7: Bottom Diagnostics Drawer (Column 2 Bottom)', () => {
  // ========================================================================
  // 1. DockDrawer Component Tests
  // ========================================================================
  describe('DockDrawer Component', () => {
    it('renders tabs and problem count badge correctly', () => {
      const handleSelectTab = vi.fn();
      const handleToggle = vi.fn();

      render(
        <DockDrawer
          isOpen={true}
          activeTab="problems"
          errorCount={1}
          warningCount={2}
          onSelectTab={handleSelectTab}
          onToggleDrawer={handleToggle}
        >
          <div data-testid="drawer-children-content">Drawer Content</div>
        </DockDrawer>,
      );

      expect(screen.getByTestId('dock-drawer')).toBeInTheDocument();
      expect(screen.getByTestId('tab-drawer-problems')).toBeInTheDocument();

      // Error/warning count badge
      const errorBadge = screen.getByTestId('drawer-error-count');
      expect(errorBadge).toHaveTextContent('1');
      const warningBadge = screen.getByTestId('drawer-warning-count');
      expect(warningBadge).toHaveTextContent('2');

      // Click problems tab triggers onSelectTab
      fireEvent.click(screen.getByTestId('tab-drawer-problems'));
      expect(handleSelectTab).toHaveBeenCalledWith('problems');

      // Toggle drawer collapse button
      fireEvent.click(screen.getByTestId('btn-toggle-drawer'));
      expect(handleToggle).toHaveBeenCalledTimes(1);
    });

    it('supports Ctrl + ` keyboard shortcut to toggle drawer', () => {
      const handleToggle = vi.fn();

      render(
        <DockDrawer
          isOpen={true}
          activeTab="problems"
          errorCount={0}
          onSelectTab={vi.fn()}
          onToggleDrawer={handleToggle}
        >
          <div>Content</div>
        </DockDrawer>,
      );

      // Trigger Ctrl + `
      fireEvent.keyDown(window, { key: '`', ctrlKey: true });
      expect(handleToggle).toHaveBeenCalledTimes(1);
    });

    it('strictly satisfies Rule 8: zero colored OS emojis in DOM', () => {
      const { container } = render(
        <DockDrawer
          isOpen={true}
          activeTab="problems"
          errorCount={3}
          warningCount={1}
          onSelectTab={vi.fn()}
          onToggleDrawer={vi.fn()}
        >
          <div>Content</div>
        </DockDrawer>,
      );

      const emojiRegex = /[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
      expect(container.innerHTML).not.toMatch(emojiRegex);
    });
  });

  // ========================================================================
  // 2. DockProblemsTable & IT-EDT-01, IT-EDT-02 Tests
  // ========================================================================
  describe('DockProblemsTable Component & IT-EDT-01, IT-EDT-02', () => {
    it('shows file:line for a runtime diagnostic that only has fileId', () => {
      const runtimeDiag: EngineDiagnostic = {
        id: 'rt-1',
        timestamp: 1,
        category: 'runtime',
        severity: 'error',
        message: 'Division by zero',
        code: 'VMRuntimeError',
        fileId: 'file-uuid-1',
        line: 5,
      };
      const unknownFileDiag: EngineDiagnostic = {
        ...runtimeDiag,
        id: 'rt-2',
        message: 'Other runtime error',
        code: 'SceneNotFoundError',
        fileId: 'file-uuid-missing',
        line: 9,
      };

      render(
        <DockProblemsTable
          diagnostics={[runtimeDiag, unknownFileDiag]}
          resolveFileName={fileId => (fileId === 'file-uuid-1' ? 'chapter1.vns' : undefined)}
        />,
      );

      expect(screen.getByTestId('problem-row-rt-1')).toHaveTextContent('chapter1:5');
      expect(screen.getByTestId('problem-row-rt-2')).toHaveTextContent('file-uuid-missing:9');
    });

    it('renders problems table with diagnostics details', () => {
      render(
        <DockProblemsTable
          diagnostics={sampleDiagnostics}
          onDiagnosticClick={vi.fn()}
          onQuickFix={vi.fn()}
        />,
      );

      expect(screen.getByTestId('dock-problems-table')).toBeInTheDocument();
      expect(screen.getByText(/Syntax error: unexpected token/i)).toBeInTheDocument();
      expect(screen.getByText(/Uncreated asset 'bg_sunset.png'/i)).toBeInTheDocument();
      expect(screen.getByText(/Uncreated character 'bob'/i)).toBeInTheDocument();
    });

    it('IT-EDT-01: 1-click jump from problem row triggers navigation callback with file and line', () => {
      const handleClick = vi.fn();

      render(<DockProblemsTable diagnostics={sampleDiagnostics} onDiagnosticClick={handleClick} />);

      const row = screen.getByTestId('problem-row-diag-1');
      // AC-16: Source là nút "<file bỏ .vns>:<dòng>", bấm để nhảy dòng.
      fireEvent.click(within(row).getByRole('button', { name: 'main:12' }));

      expect(handleClick).toHaveBeenCalledTimes(1);
      expect(handleClick).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'diag-1',
          fileName: 'main.vns',
          line: 12,
          col: 5,
        }),
      );
    });

    it('IT-EDT-02: 1-click Quick Fix button triggers onQuickFix with diagnostic payload', () => {
      const handleQuickFix = vi.fn();

      render(<DockProblemsTable diagnostics={sampleDiagnostics} onQuickFix={handleQuickFix} />);

      const quickFixBtn = screen.getByTestId('btn-quickfix-diag-2');
      fireEvent.click(quickFixBtn);

      expect(handleQuickFix).toHaveBeenCalledTimes(1);
      expect(handleQuickFix).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'diag-2',
          quickFix: expect.objectContaining({
            type: 'create_asset',
            targetId: 'bg_sunset.png',
          }),
        }),
      );
    });

    it('renders zero-problems placeholder when diagnostics is empty', () => {
      render(<DockProblemsTable diagnostics={[]} />);

      expect(screen.getByTestId('zero-problems-message')).toBeInTheDocument();
      expect(screen.getByText(/Zero issues detected/i)).toBeInTheDocument();
    });
  });

  // ========================================================================
  // 3. RuntimeCheatInjector & IT-EDT-04 Tests
  // ========================================================================
  describe('RuntimeCheatInjector Component & IT-EDT-04', () => {
    it('IT-EDT-04: injects runtime variable updates on inject button click', () => {
      const handleInject = vi.fn();
      const variables = { affection: 10, playerName: 'Hero', isDaytime: true };

      render(
        <RuntimeCheatInjector
          variables={variables}
          connectionStatus="connected"
          onInjectVariable={handleInject}
        />,
      );

      expect(screen.getByTestId('runtime-cheat-injector')).toBeInTheDocument();
      expect(screen.getByText('affection')).toBeInTheDocument();
      expect(screen.getByText('10')).toBeInTheDocument();

      // Enter variable name and value to cheat
      const nameInput = screen.getByTestId('input-cheat-var-name');
      const valInput = screen.getByTestId('input-cheat-var-value');
      const injectBtn = screen.getByTestId('btn-inject-cheat');

      fireEvent.change(nameInput, { target: { value: 'affection' } });
      fireEvent.change(valInput, { target: { value: '99' } });
      fireEvent.click(injectBtn);

      expect(handleInject).toHaveBeenCalledTimes(1);
      expect(handleInject).toHaveBeenCalledWith('affection', 99);
    });

    it('handles boolean and string variable injections properly', () => {
      const handleInject = vi.fn();

      render(
        <RuntimeCheatInjector
          variables={{}}
          connectionStatus="connected"
          onInjectVariable={handleInject}
        />,
      );

      const nameInput = screen.getByTestId('input-cheat-var-name');
      const valInput = screen.getByTestId('input-cheat-var-value');
      const injectBtn = screen.getByTestId('btn-inject-cheat');

      // Boolean true
      fireEvent.change(nameInput, { target: { value: 'hasSword' } });
      fireEvent.change(valInput, { target: { value: 'true' } });
      fireEvent.click(injectBtn);
      expect(handleInject).toHaveBeenCalledWith('hasSword', true);

      // String text
      fireEvent.change(nameInput, { target: { value: 'guildRank' } });
      fireEvent.change(valInput, { target: { value: 'S-Rank' } });
      fireEvent.click(injectBtn);
      expect(handleInject).toHaveBeenCalledWith('guildRank', 'S-Rank');
    });

    it('WL-06: displays "Inject" on the inject button without "(IT-EDT-04)"', () => {
      render(
        <RuntimeCheatInjector
          variables={{}}
          connectionStatus="connected"
          onInjectVariable={vi.fn()}
        />,
      );

      const injectBtn = screen.getByTestId('btn-inject-cheat');
      // AC-17: nút tên "Inject" (trước là "Inject Variable").
      expect(injectBtn).toHaveTextContent(/^\s*Inject\s*$/);
      expect(injectBtn.textContent).not.toContain('(IT-EDT-04)');
    });

    it('renders global variables before local variables with Scope column, keeping duplicate names as two rows', () => {
      render(
        <RuntimeCheatInjector
          variables={{ gold: 10 }}
          localVariables={{ gold: 99, mood: 2 }}
          connectionStatus="connected"
          onInjectVariable={vi.fn()}
        />,
      );

      // AC-16: số biến chuyển lên pill tab Watch (DockDrawer), không còn tiêu đề "Watched VM Variables (N)".
      const table = screen.getByTestId('table-cheat-variables');
      const headers = Array.from(table.querySelectorAll('thead th')).map(th => th.textContent);
      expect(headers).toContain('Scope');

      const rows = Array.from(table.querySelectorAll<HTMLElement>('tbody tr'));
      expect(rows).toHaveLength(3);
      expect(within(rows[0]!).getByText('gold')).toBeInTheDocument();
      expect(within(rows[0]!).getByText('global')).toBeInTheDocument();
      expect(within(rows[0]!).getByText('10')).toBeInTheDocument();

      expect(within(rows[1]!).getByText('gold')).toBeInTheDocument();
      expect(within(rows[1]!).getByText('local')).toBeInTheDocument();
      expect(within(rows[1]!).getByText('99')).toBeInTheDocument();

      expect(within(rows[2]!).getByText('mood')).toBeInTheDocument();
      expect(within(rows[2]!).getByText('local')).toBeInTheDocument();
      expect(within(rows[2]!).getByText('2')).toBeInTheDocument();
    });
  });

  // ========================================================================
  // 4. ConsoleLogStream Component Tests
  // ========================================================================
  describe('ConsoleLogStream Component', () => {
    const logs: ConsoleLogEntry[] = [
      { id: '1', timestamp: 1700000000000, level: 'info', message: 'Engine initialized v1.1.0' },
      {
        id: '2',
        timestamp: 1700000001000,
        level: 'warn',
        message: 'Asset bg_sunset.png not cached',
      },
      {
        id: '3',
        timestamp: 1700000002000,
        level: 'error',
        message: 'Cannot find character sprite',
      },
    ];

    it('renders logs list with level badges and clears logs', () => {
      const handleClear = vi.fn();

      render(<ConsoleLogStream logs={logs} onClearLogs={handleClear} />);

      expect(screen.getByTestId('console-log-stream')).toBeInTheDocument();
      expect(screen.getByText('Engine initialized v1.1.0')).toBeInTheDocument();
      expect(screen.getByText('Cannot find character sprite')).toBeInTheDocument();

      const clearBtn = screen.getByTestId('btn-clear-logs');
      fireEvent.click(clearBtn);
      expect(handleClear).toHaveBeenCalledTimes(1);
    });

    it('displays empty state when logs list is empty', () => {
      render(<ConsoleLogStream logs={[]} onClearLogs={vi.fn()} />);

      expect(screen.getByTestId('empty-console-logs')).toBeInTheDocument();
    });
  });

  // ========================================================================
  // 5. StudioWorkspacePage Drawer Integration
  // ========================================================================
  describe('StudioWorkspacePage Integration with DockDrawer', () => {
    let repo: IndexedDBProjectRepository;

    beforeEach(async () => {
      repo = new IndexedDBProjectRepository(`studio_m7_${Date.now()}_${Math.random()}`);
      await repo.updateProject(sampleProject);
    });

    it('renders DockDrawer in Column 2 Bottom and jumps to line in Monaco when problem is clicked', async () => {
      render(
        <StudioWorkspacePage
          projectId={sampleProject.id}
          repository={repo}
          initialProject={sampleProject}
        />,
      );

      // Verify DockDrawer is rendered
      expect(screen.getByTestId('dock-drawer')).toBeInTheDocument();

      // Problems generated dynamically from reconciliation
      await waitFor(() => {
        expect(screen.getByTestId('dock-problems-table')).toBeInTheDocument();
      });

      // Find the compiler's missing-asset warning row (W_ASSET_MISSING) and click it
      const assetWarningRow = await screen.findByText(
        /Missing asset 'bg_sunset' for 'background'/i,
      );
      expect(assetWarningRow).toBeInTheDocument();

      // AC-16: nhảy dòng bằng nút Source "chapter2:<dòng>" của dòng cảnh báo.
      const warningTr = assetWarningRow.closest('tr') as HTMLElement;
      fireEvent.click(within(warningTr).getByRole('button', { name: /^chapter2:\d+$/ }));

      // Verifies active tab switched to chapter2.vns
      await waitFor(() => {
        expect(screen.getByTestId('editor-tab-file-chap2')).toBeInTheDocument();
      });
    });

    it('WL-04: renders both global and local variables from preview store in Watch table with Scope column', () => {
      render(
        <StudioWorkspacePage
          projectId={sampleProject.id}
          repository={repo}
          initialProject={sampleProject}
        />,
      );

      fireEvent.click(screen.getByTestId('tab-drawer-cheats'));

      act(() => {
        // AC-17: bảng Watch chỉ hiện khi preview đang connected.
        usePreviewStore.getState().setConnectionStatus('connected');
        usePreviewStore.getState().syncVariables({ gold: 10 }, { mood: 2 });
      });

      // AC-16: số biến (global + local) hiện ở pill của tab Watch.
      expect(within(screen.getByTestId('tab-drawer-cheats')).getByText('2')).toBeInTheDocument();
      const table = screen.getByTestId('table-cheat-variables');
      const headers = Array.from(table.querySelectorAll('thead th')).map(th => th.textContent);
      expect(headers).toContain('Scope');

      const rows = Array.from(table.querySelectorAll<HTMLElement>('tbody tr'));
      expect(rows).toHaveLength(2);
      expect(within(rows[0]!).getByText('gold')).toBeInTheDocument();
      expect(within(rows[0]!).getByText('global')).toBeInTheDocument();
      expect(within(rows[1]!).getByText('mood')).toBeInTheDocument();
      expect(within(rows[1]!).getByText('local')).toBeInTheDocument();
    });
  });

  // ========================================================================
  // 6. DockProblemsTable Accordion Grouping (TASK-editor-ui-and-diagnostics-polish)
  // ========================================================================
  describe('DockProblemsTable Accordion Grouping', () => {
    const duplicateAssetDiagnostics: EditorDiagnostic[] = [
      {
        id: 'diag-dup-1',
        category: 'asset',
        severity: 'warning',
        message: "Uncreated asset 'bg_forest.png' referenced in script",
        fileId: 'file-1',
        fileName: 'chapter1.vns',
        line: 12,
        col: 1,
        quickFix: {
          type: 'create_asset',
          targetId: 'bg_forest.png',
          prefillData: { name: 'bg_forest.png', category: 'backgrounds' },
        },
      },
      {
        id: 'diag-dup-2',
        category: 'asset',
        severity: 'warning',
        message: "Uncreated asset 'bg_forest.png' referenced in script",
        fileId: 'file-2',
        fileName: 'chapter2.vns',
        line: 25,
        col: 1,
        quickFix: {
          type: 'create_asset',
          targetId: 'bg_forest.png',
          prefillData: { name: 'bg_forest.png', category: 'backgrounds' },
        },
      },
      {
        id: 'diag-dup-3',
        category: 'asset',
        severity: 'warning',
        message: "Uncreated asset 'bg_forest.png' referenced in script",
        fileId: 'file-3',
        fileName: 'chapter3.vns',
        line: 40,
        col: 1,
        quickFix: {
          type: 'create_asset',
          targetId: 'bg_forest.png',
          prefillData: { name: 'bg_forest.png', category: 'backgrounds' },
        },
      },
      {
        id: 'diag-single',
        category: 'compiler',
        severity: 'error',
        message: 'Syntax error: unexpected token "invalid_opcode"',
        fileId: 'file-1',
        fileName: 'chapter1.vns',
        line: 5,
        col: 3,
      },
    ];

    it('TEST-ACCORDION-01: groups duplicate diagnostics into a single parent row with badge-group-count and source summary', () => {
      render(
        <DockProblemsTable
          diagnostics={duplicateAssetDiagnostics}
          onDiagnosticClick={vi.fn()}
          onQuickFix={vi.fn()}
        />,
      );

      // Parent row shows badge-group-count with "×3"
      const groupCountBadge = screen.getByTestId('badge-group-count');
      expect(groupCountBadge).toBeInTheDocument();
      expect(groupCountBadge).toHaveTextContent('×3');

      // Source column displays first file:line with count of remaining occurrences (+2)
      expect(screen.getByText(/chapter1:12/)).toBeInTheDocument();
      expect(screen.getByText(/\(\+2\)/)).toBeInTheDocument();
    });

    it('TEST-ACCORDION-02: collapses items by default and expands child rows on toggle click', () => {
      render(
        <DockProblemsTable
          diagnostics={duplicateAssetDiagnostics}
          onDiagnosticClick={vi.fn()}
          onQuickFix={vi.fn()}
        />,
      );

      // Initially collapsed: child rows not rendered
      expect(screen.queryByTestId('problem-row-child-diag-dup-2')).not.toBeInTheDocument();
      expect(screen.queryByTestId('problem-row-child-diag-dup-3')).not.toBeInTheDocument();

      // Find toggle accordion button
      const toggleBtn = screen.getByTestId(/btn-toggle-group-/);
      expect(toggleBtn).toBeInTheDocument();

      // Click to expand
      fireEvent.click(toggleBtn);

      // Now child rows are visible
      expect(screen.getByTestId('problem-row-child-diag-dup-1')).toBeInTheDocument();
      expect(screen.getByTestId('problem-row-child-diag-dup-2')).toBeInTheDocument();
      expect(screen.getByTestId('problem-row-child-diag-dup-3')).toBeInTheDocument();

      // Click again to collapse
      fireEvent.click(toggleBtn);
      expect(screen.queryByTestId('problem-row-child-diag-dup-2')).not.toBeInTheDocument();
    });

    it('TEST-ACCORDION-03: clicking a child row triggers onDiagnosticClick with that specific diagnostic item', () => {
      const handleDiagnosticClick = vi.fn();
      render(
        <DockProblemsTable
          diagnostics={duplicateAssetDiagnostics}
          onDiagnosticClick={handleDiagnosticClick}
          onQuickFix={vi.fn()}
        />,
      );

      // Expand accordion
      const toggleBtn = screen.getByTestId(/btn-toggle-group-/);
      fireEvent.click(toggleBtn);

      // Click 2nd child row (chapter2.vns:25)
      const childRow2 = screen.getByTestId('problem-row-child-diag-dup-2');
      // AC-16: bấm nút Source của dòng con để nhảy dòng.
      fireEvent.click(within(childRow2).getByRole('button', { name: 'chapter2:25' }));

      expect(handleDiagnosticClick).toHaveBeenCalledTimes(1);
      expect(handleDiagnosticClick).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'diag-dup-2',
          fileName: 'chapter2.vns',
          line: 25,
        }),
      );
    });

    it('TEST-ACCORDION-04: single diagnostic (count = 1) renders without accordion toggle button and without group count badge', () => {
      render(
        <DockProblemsTable
          diagnostics={[duplicateAssetDiagnostics[3]!]} // diag-single
          onDiagnosticClick={vi.fn()}
        />,
      );

      expect(screen.getByText(/Syntax error: unexpected token/i)).toBeInTheDocument();
      expect(screen.queryByTestId('badge-group-count')).not.toBeInTheDocument();
      expect(screen.queryByTestId(/btn-toggle-group-/)).not.toBeInTheDocument();
    });

    it('TEST-ACCORDION-05: parent group displays quick fix button and clicking it triggers onQuickFix with diagnostic', () => {
      const handleQuickFix = vi.fn();
      render(
        <DockProblemsTable diagnostics={duplicateAssetDiagnostics} onQuickFix={handleQuickFix} />,
      );

      const quickFixBtn = screen.getByTestId(/btn-quickfix-group-/);
      expect(quickFixBtn).toBeInTheDocument();

      fireEvent.click(quickFixBtn);
      expect(handleQuickFix).toHaveBeenCalledTimes(1);
      expect(handleQuickFix).toHaveBeenCalledWith(
        expect.objectContaining({
          quickFix: expect.objectContaining({
            type: 'create_asset',
            targetId: 'bg_forest.png',
          }),
        }),
      );
    });
  });

  // ========================================================================
  // 7. Child rows of a group with different messages (TASK-scene-endings, AC-08b)
  // ========================================================================
  describe('DockProblemsTable child row messages (TASK-scene-endings)', () => {
    const runsOn = (a: string, b: string): string =>
      `Scene '${a}' continues into '${b}', which is also reached by a choice. Add 'goto' or 'end' at the end of '${a}'.`;

    function runsOnDiagnostic(id: string, line: number, message: string): EditorDiagnostic {
      return {
        id,
        category: 'compiler',
        severity: 'warning',
        code: 'W_SCENE_RUNS_ON',
        message,
        fileId: 'file-1',
        fileName: 'chapter1.vns',
        line,
        col: 7,
      };
    }

    function renderExpanded(diagnostics: EditorDiagnostic[]): void {
      render(<DockProblemsTable diagnostics={diagnostics} onDiagnosticClick={vi.fn()} />);
      expect(screen.getByTestId('badge-group-count')).toHaveTextContent(`×${diagnostics.length}`);
      fireEvent.click(screen.getByTestId(/btn-toggle-group-/));
    }

    function expectLocation(row: HTMLElement, line: number): void {
      expect(within(row).getByRole('button', { name: `chapter1:${line}` })).toBeInTheDocument();
      expect(row).toHaveTextContent(`chapter1:${line}:7`);
    }

    it('TC-14c: each child row shows its own message when the messages in the group differ', () => {
      const first = runsOn('alpha', 'beta');
      const second = runsOn('gamma', 'delta');
      renderExpanded([
        runsOnDiagnostic('diag-run-1', 3, first),
        runsOnDiagnostic('diag-run-2', 14, second),
      ]);

      const firstRow = screen.getByTestId('problem-row-child-diag-run-1');
      const secondRow = screen.getByTestId('problem-row-child-diag-run-2');
      expectLocation(firstRow, 3);
      expectLocation(secondRow, 14);
      expect(firstRow).toHaveTextContent(first);
      expect(firstRow).not.toHaveTextContent(second);
      expect(secondRow).toHaveTextContent(second);
      expect(secondRow).not.toHaveTextContent(first);
    });

    it('TC-14c: one different message is enough for every child row to show its message', () => {
      const same = runsOn('alpha', 'beta');
      const other = runsOn('gamma', 'delta');
      renderExpanded([
        runsOnDiagnostic('diag-run-1', 3, same),
        runsOnDiagnostic('diag-run-2', 14, same),
        runsOnDiagnostic('diag-run-3', 25, other),
      ]);

      expect(screen.getByTestId('problem-row-child-diag-run-1')).toHaveTextContent(same);
      expect(screen.getByTestId('problem-row-child-diag-run-2')).toHaveTextContent(same);
      expect(screen.getByTestId('problem-row-child-diag-run-3')).toHaveTextContent(other);
    });

    it('TC-14c: child rows do not repeat the message when the whole group shares it', () => {
      const same = runsOn('alpha', 'beta');
      renderExpanded([
        runsOnDiagnostic('diag-run-1', 3, same),
        runsOnDiagnostic('diag-run-2', 14, same),
      ]);

      // The parent row carries the shared message once.
      expect(screen.getAllByText(same)).toHaveLength(1);
      const firstRow = screen.getByTestId('problem-row-child-diag-run-1');
      const secondRow = screen.getByTestId('problem-row-child-diag-run-2');
      expect(firstRow).not.toHaveTextContent(same);
      expect(secondRow).not.toHaveTextContent(same);
      expectLocation(firstRow, 3);
      expectLocation(secondRow, 14);
    });
  });

  // ========================================================================
  // 8. Unreachable scene warnings (docs/tasks/TASK-unreachable-scene-warning.md)
  // ========================================================================
  describe('Unreachable scene warnings in Problems (TASK-unreachable-scene-warning)', () => {
    const messageFor = (scene: string): string =>
      `Scene '${scene}' is never reached from 'start'. Add a 'goto', 'choice' or 'call' that leads to it.`;

    /** Compiles `start` and the given unconnected scenes (lines 4, 7...), then shows the result. */
    async function renderProblems(orphans: string[]) {
      const content = ['start', ...orphans].map(name => `scene ${name} {\n  end\n}\n`).join('');
      const { diagnostics } = await new CompilerService().compile(
        [{ id: 'file-1', name: 'chapter1.vns', content, order: 0, version: 1 }],
        { forceSync: true },
      );
      const onDiagnosticClick = vi.fn();
      render(
        <DockProblemsTable
          diagnostics={diagnostics}
          resolveFileName={id => (id === 'file-1' ? 'chapter1.vns' : undefined)}
          onDiagnosticClick={onDiagnosticClick}
          onQuickFix={vi.fn()}
        />,
      );
      return onDiagnosticClick;
    }

    it('TC-08: one scene is a warning row that jumps to its line and has no Quick Fix', async () => {
      const onDiagnosticClick = await renderProblems(['attic']);

      const row = screen.getByTestId(/^problem-row-/);
      expect(row).toHaveTextContent('Warning · W_SCENE_UNREACHABLE');
      expect(row).toHaveTextContent(messageFor('attic'));
      expect(screen.queryByTestId(/^btn-quickfix-/)).not.toBeInTheDocument();

      fireEvent.click(within(row).getByRole('button', { name: 'chapter1:4' }));
      expect(onDiagnosticClick).toHaveBeenCalledTimes(1);
      expect(onDiagnosticClick).toHaveBeenCalledWith(
        expect.objectContaining({ fileId: 'file-1', line: 4 }),
      );
    });

    it('TC-08: two scenes form one group whose rows name each scene', async () => {
      const onDiagnosticClick = await renderProblems(['attic', 'cellar']);

      expect(screen.getByTestId('badge-group-count')).toHaveTextContent('×2');
      fireEvent.click(screen.getByTestId(/^btn-toggle-group-/));

      const rows = screen.getAllByTestId(/^problem-row-child-/);
      expect(rows).toHaveLength(2);
      expect(rows[0]).toHaveTextContent(messageFor('attic'));
      expect(rows[1]).toHaveTextContent(messageFor('cellar'));
      expect(screen.queryByTestId(/^btn-quickfix-/)).not.toBeInTheDocument();

      fireEvent.click(within(rows[1]!).getByRole('button', { name: 'chapter1:7' }));
      expect(onDiagnosticClick).toHaveBeenCalledWith(
        expect.objectContaining({ fileId: 'file-1', line: 7 }),
      );
    });
  });
});
