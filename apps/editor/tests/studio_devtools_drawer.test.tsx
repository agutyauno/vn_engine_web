// @vitest-environment jsdom
import '@testing-library/jest-dom';
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';
import type { Project } from '@vn-engine/shared-types';
import { IndexedDBProjectRepository } from '../src/core/repositories/IndexedDBProjectRepository';
import { DockDrawer } from '../src/components/studio/DockDrawer';
import { StudioWorkspacePage } from '../src/components/studio/StudioWorkspacePage';
import { usePreviewStore } from '../src/core/stores/livePreviewStore';
import { useProjectStore } from '../src/core/stores/projectStore';
import { setupTestStore } from './testStoreHelpers';

const devtoolsProject: Project = {
  id: 'proj-devtools-drawer',
  title: 'Devtools Drawer Project',
  version: 1,
  ownerId: 'user-1',
  defaultLanguage: 'vi',
  updatedAt: Date.now(),
  assets: [],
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
      // References an uncreated asset so the Problems tab has rows (dock-problems-table). It is
      // only a warning: the script must compile, or Play does not open the player window.
      content: 'scene main {\n  background bg_missing\n  "Hello world!"\n}\n',
      order: 0,
      version: 1,
    },
  ],
};

describe('TASK-studio-cheat-injector-console Phase 2: Watch and Console drawer tabs', () => {
  describe('DockDrawer tabs', () => {
    it('TC-12: renders three tabs with aria-selected, selects a tab, and opens a collapsed drawer', () => {
      const handleSelectTab = vi.fn();
      const handleToggle = vi.fn();

      const { rerender } = render(
        <DockDrawer
          isOpen={true}
          activeTab="console"
          errorCount={0}
          onSelectTab={handleSelectTab}
          onToggleDrawer={handleToggle}
        >
          <div>Content</div>
        </DockDrawer>,
      );

      const problemsTab = screen.getByTestId('tab-drawer-problems');
      const cheatsTab = screen.getByTestId('tab-drawer-cheats');
      const consoleTab = screen.getByTestId('tab-drawer-console');

      for (const tab of [problemsTab, cheatsTab, consoleTab]) {
        expect(tab).toHaveAttribute('role', 'tab');
      }
      expect(consoleTab).toHaveAttribute('aria-selected', 'true');
      expect(problemsTab).toHaveAttribute('aria-selected', 'false');
      expect(cheatsTab).toHaveAttribute('aria-selected', 'false');

      fireEvent.click(cheatsTab);
      expect(handleSelectTab).toHaveBeenCalledWith('cheats');
      expect(handleToggle).not.toHaveBeenCalled();

      handleSelectTab.mockClear();
      rerender(
        <DockDrawer
          isOpen={false}
          activeTab="problems"
          errorCount={0}
          onSelectTab={handleSelectTab}
          onToggleDrawer={handleToggle}
        >
          <div>Content</div>
        </DockDrawer>,
      );

      fireEvent.click(screen.getByTestId('tab-drawer-console'));
      expect(handleToggle).toHaveBeenCalledTimes(1);
      expect(handleSelectTab).toHaveBeenCalledWith('console');
    });
  });

  describe('StudioWorkspacePage drawer integration', () => {
    let repo: IndexedDBProjectRepository;

    beforeEach(async () => {
      setupTestStore();
      repo = new IndexedDBProjectRepository(`studio_devtools_${Date.now()}_${Math.random()}`);
      await repo.updateProject(devtoolsProject);
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    const renderStudio = () =>
      render(
        <StudioWorkspacePage
          projectId={devtoolsProject.id}
          repository={repo}
          initialProject={devtoolsProject}
        />,
      );

    it('TC-13: switches drawer content between Problems, Watch and Console tabs', async () => {
      renderStudio();

      await waitFor(() => {
        expect(screen.getByTestId('dock-problems-table')).toBeInTheDocument();
      });
      expect(screen.getByTestId('tab-drawer-problems')).toHaveAttribute('aria-selected', 'true');

      fireEvent.click(screen.getByTestId('tab-drawer-cheats'));
      expect(screen.getByTestId('runtime-cheat-injector')).toBeInTheDocument();
      expect(screen.queryByTestId('dock-problems-table')).not.toBeInTheDocument();
      expect(screen.getByTestId('tab-drawer-cheats')).toHaveAttribute('aria-selected', 'true');

      fireEvent.click(screen.getByTestId('tab-drawer-console'));
      expect(screen.getByTestId('console-log-stream')).toBeInTheDocument();
      expect(screen.queryByTestId('runtime-cheat-injector')).not.toBeInTheDocument();

      fireEvent.click(screen.getByTestId('tab-drawer-problems'));
      expect(screen.getByTestId('dock-problems-table')).toBeInTheDocument();
      expect(screen.queryByTestId('console-log-stream')).not.toBeInTheDocument();
    });

    it('TC-14: Watch tab shows watchedVariables and updates when the store changes', async () => {
      renderStudio();

      fireEvent.click(screen.getByTestId('tab-drawer-cheats'));

      act(() => {
        // AC-17: bảng Watch chỉ hiện khi preview đang connected.
        usePreviewStore.getState().setConnectionStatus('connected');
        usePreviewStore.getState().syncVariables({ affection: 10 });
      });

      const injector = screen.getByTestId('runtime-cheat-injector');
      await waitFor(() => {
        expect(within(injector).getByText('affection')).toBeInTheDocument();
      });
      expect(within(injector).getByText('10')).toBeInTheDocument();

      act(() => {
        usePreviewStore.getState().syncVariables({ affection: 42 });
      });

      await waitFor(() => {
        expect(
          within(screen.getByTestId('runtime-cheat-injector')).getByText('42'),
        ).toBeInTheDocument();
      });
    });

    // AC-17 (TASK-editor-ui-redesign) thay hành vi cũ "Inject khi chưa kết nối thì xếp hàng":
    // khi chưa connected, ô nhập và nút Inject bị disabled nên không có override nào được xếp hàng.
    // Đường xếp hàng của previewBridge.sendVariable vẫn được kiểm ở tests/services/previewBridge*.test.ts.
    it('TC-15: Inject while not connected is disabled and queues nothing', async () => {
      renderStudio();

      fireEvent.click(screen.getByTestId('tab-drawer-cheats'));
      expect(usePreviewStore.getState().connectionStatus).not.toBe('connected');

      expect(screen.getByTestId('input-cheat-var-name')).toBeDisabled();
      expect(screen.getByTestId('input-cheat-var-value')).toBeDisabled();
      expect(screen.getByTestId('btn-inject-cheat')).toBeDisabled();

      fireEvent.click(screen.getByTestId('btn-inject-cheat'));

      expect(usePreviewStore.getState().pendingVariableOverrides).toEqual({});
      fireEvent.click(screen.getByTestId('tab-drawer-console'));
      const stream = screen.getByTestId('console-log-stream');
      expect(within(stream).queryByText(/Queued variable/)).not.toBeInTheDocument();
    });

    it('TC-16: Inject while connected posts SET_VM_VARIABLE to the popout window', async () => {
      const postMessageSpy = vi.fn();
      // Same fake-window cast as studio_preview_runner.test.tsx: window.open must return Window.
      const openSpy = vi.spyOn(window, 'open').mockImplementation(() => {
        return {
          closed: false,
          focus: vi.fn(),
          postMessage: postMessageSpy,
        } as unknown as Window;
      });

      renderStudio();

      await waitFor(() => {
        expect(useProjectStore.getState().project).not.toBeNull();
      });

      fireEvent.click(screen.getByTestId('btn-header-play'));
      await waitFor(() => {
        expect(openSpy).toHaveBeenCalledTimes(1);
      });

      act(() => {
        usePreviewStore.getState().setConnectionStatus('connected');
      });

      fireEvent.click(screen.getByTestId('tab-drawer-cheats'));
      fireEvent.change(screen.getByTestId('input-cheat-var-name'), {
        target: { value: 'affection' },
      });
      fireEvent.change(screen.getByTestId('input-cheat-var-value'), { target: { value: '99' } });
      fireEvent.click(screen.getByTestId('btn-inject-cheat'));

      expect(postMessageSpy).toHaveBeenCalledWith(
        { type: 'SET_VM_VARIABLE', name: 'affection', value: 99 },
        'http://localhost:3000',
      );
    });

    it('TC-17: Console tab shows consoleLogs and Clear empties them', async () => {
      renderStudio();

      fireEvent.click(screen.getByTestId('tab-drawer-console'));

      act(() => {
        usePreviewStore.getState().appendConsoleLog('info', 'hello');
      });

      await waitFor(() => {
        expect(
          within(screen.getByTestId('console-log-stream')).getByText('hello'),
        ).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('btn-clear-logs'));

      expect(usePreviewStore.getState().consoleLogs).toEqual([]);
      await waitFor(() => {
        expect(screen.getByTestId('empty-console-logs')).toBeInTheDocument();
      });
    });

    it('TC-18: mounting Studio resets stale preview session data', () => {
      setupTestStore({
        livePreview: {
          watchedVariables: { affection: 77 },
          pendingVariableOverrides: { gold: 5 },
          consoleLogs: [{ id: 'old-1', timestamp: 1700000000000, level: 'info', message: 'old' }],
        },
      });

      renderStudio();

      const state = usePreviewStore.getState();
      expect(state.watchedVariables).toEqual({});
      expect(state.pendingVariableOverrides).toEqual({});
      expect(state.consoleLogs).toEqual([]);
    });
  });
});
