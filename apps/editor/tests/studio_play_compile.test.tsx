// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, within, cleanup, act, fireEvent } from '@testing-library/react';
import type { Project, ScriptFile } from '@vn-engine/shared-types';
import type { ProjectRepository } from '../src/core/contracts/repository';
import { StudioWorkspacePage } from '../src/components/studio/StudioWorkspacePage';
import { PreviewBridge } from '../src/core/services/previewBridge';
import { CompilerService } from '../src/core/services/compilerService';
import { useDiagnosticsStore } from '../src/core/stores/diagnosticsStore';
import { useProjectStore } from '../src/core/stores/projectStore';
import { useRouteMapStore } from '../src/core/stores/routeMapStore';
import { usePreviewStore } from '../src/core/stores/livePreviewStore';
import { setupTestStore } from './testStoreHelpers';

const PROJECT_ID = 'proj-studio-play-compile';
const PROJECT_TITLE = 'Studio Play Compile Project';
const INITIAL_TEXT = 'Old greeting line';
const UPDATED_TEXT = 'New greeting line';

const VALID_VNS = `scene main {\n  "${INITIAL_TEXT}"\n}\n`;
const UPDATED_VNS = `scene main {\n  "${UPDATED_TEXT}"\n}\n`;
const BG_ROOM_VNS = `scene main {\n  background bg_room\n  "Hi"\n}\n`;
const INVALID_VNS = 'scene main {\n  this is invalid vns syntax @@@\n}\n';

function makeProject(): Project {
  const files: ScriptFile[] = [
    {
      id: 'file-1',
      name: 'main.vns',
      order: 0,
      version: 1,
      content: VALID_VNS,
    },
  ];

  return {
    id: PROJECT_ID,
    title: PROJECT_TITLE,
    version: 1,
    ownerId: 'author-tdd',
    defaultLanguage: 'en',
    updatedAt: 1000,
    variables: [],
    uiScreens: [],
    customScripts: [],
    displaySettings: {
      width: 1920,
      height: 1080,
      orientation: 'landscape',
      lockAspectRatio: true,
    },
    editorSettings: {
      autoSave: false,
      autoSaveDebounceMs: 1000,
    },
    files,
    assets: [],
  };
}

function createMockRepository(initialProject: Project): ProjectRepository {
  let proj: Project = JSON.parse(JSON.stringify(initialProject)) as Project;
  return {
    listProjects: vi.fn().mockResolvedValue([]),
    getProject: vi
      .fn()
      .mockImplementation(async (id: string) =>
        id === proj.id ? (JSON.parse(JSON.stringify(proj)) as Project) : null,
      ),
    createProject: vi.fn().mockResolvedValue(proj),
    updateProject: vi.fn().mockImplementation(async (updated: Project) => {
      proj = JSON.parse(JSON.stringify(updated)) as Project;
    }),
    deleteProject: vi.fn().mockResolvedValue(undefined),
    duplicateProject: vi.fn().mockResolvedValue(proj),
    getStorageUsage: vi.fn().mockResolvedValue({ usedBytes: 1024, quotaBytes: 1000000 }),
    getAssetBlob: vi.fn().mockResolvedValue(null),
    saveAssetBlob: vi.fn().mockResolvedValue(undefined),
    saveProjectWithAssetDeletions: vi.fn().mockResolvedValue(undefined),
    createProjectWithAssets: vi.fn().mockResolvedValue(undefined),
    saveProjectWithAssetRenames: vi.fn().mockResolvedValue(undefined),
  };
}

async function flushMicrotasks(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 5; i++) {
      await Promise.resolve();
    }
  });
}

beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', {
    value: 1920,
    configurable: true,
    writable: true,
  });
  setupTestStore();
  window.HTMLElement.prototype.setPointerCapture = vi.fn();
  window.HTMLElement.prototype.releasePointerCapture = vi.fn();
  vi.spyOn(window, 'open').mockImplementation(() => null);
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  setupTestStore();
  vi.restoreAllMocks();
});

describe('StudioWorkspacePage — Play compiles current files synchronously', () => {
  it('PC-01: clicking Play right after editing main.vns (before 200ms debounce) compiles and sends the updated bytecode', async () => {
    const project = makeProject();
    const repo = createMockRepository(project);
    const hotReloadSpy = vi.spyOn(PreviewBridge.prototype, 'hotReload');

    render(
      <StudioWorkspacePage projectId={PROJECT_ID} repository={repo} initialProject={project} />,
    );

    await waitFor(() => {
      expect(hotReloadSpy).toHaveBeenCalledTimes(1);
    });
    hotReloadSpy.mockClear();

    vi.useFakeTimers();

    act(() => {
      useProjectStore.getState().updateFileContent('file-1', UPDATED_VNS);
    });

    fireEvent.click(screen.getByTestId('btn-header-play'));
    await flushMicrotasks();

    expect(hotReloadSpy).toHaveBeenCalledTimes(1);
    const payload = hotReloadSpy.mock.calls[0]?.[0];
    expect(payload).toBeDefined();
    const hasUpdatedText = payload!.program.some(
      instr => instr.type === 'DIALOGUE' && instr.text === UPDATED_TEXT,
    );
    expect(hasUpdatedText).toBe(true);
  });

  it('PC-02: clicking Play when script has syntax errors sends no hotReload, logs an error to preview Console, and switches drawer to Problems tab', async () => {
    const project = makeProject();
    const repo = createMockRepository(project);
    const hotReloadSpy = vi.spyOn(PreviewBridge.prototype, 'hotReload');

    render(
      <StudioWorkspacePage projectId={PROJECT_ID} repository={repo} initialProject={project} />,
    );

    await waitFor(() => {
      expect(hotReloadSpy).toHaveBeenCalledTimes(1);
    });
    hotReloadSpy.mockClear();

    fireEvent.click(screen.getByTestId('tab-drawer-console'));
    expect(screen.getByTestId('tab-drawer-console')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('tab-drawer-problems')).toHaveAttribute('aria-selected', 'false');

    vi.useFakeTimers();

    act(() => {
      useProjectStore.getState().updateFileContent('file-1', INVALID_VNS);
    });

    fireEvent.click(screen.getByTestId('btn-header-play'));
    await flushMicrotasks();

    expect(hotReloadSpy).not.toHaveBeenCalled();
    const errorLogs = usePreviewStore
      .getState()
      .consoleLogs.filter(entry => entry.level === 'error');
    expect(errorLogs.length).toBeGreaterThanOrEqual(1);
    expect(screen.getByTestId('tab-drawer-problems')).toHaveAttribute('aria-selected', 'true');
  });

  it('PC-03: clicking Play on a valid script sends a hotReload payload with restart: true', async () => {
    const project = makeProject();
    const repo = createMockRepository(project);
    const hotReloadSpy = vi.spyOn(PreviewBridge.prototype, 'hotReload');

    render(
      <StudioWorkspacePage projectId={PROJECT_ID} repository={repo} initialProject={project} />,
    );

    await waitFor(() => {
      expect(hotReloadSpy).toHaveBeenCalledTimes(1);
    });
    hotReloadSpy.mockClear();

    fireEvent.click(screen.getByTestId('btn-header-play'));

    await waitFor(() => {
      expect(hotReloadSpy).toHaveBeenCalledTimes(1);
    });

    const payload = hotReloadSpy.mock.calls[0]?.[0];
    expect(payload?.restart).toBe(true);
  });

  it('TC-16: clicking Play right after editing (before the pipeline debounce) clears assetUsageStale with the index of the current script', async () => {
    const project = makeProject();
    const repo = createMockRepository(project);
    const hotReloadSpy = vi.spyOn(PreviewBridge.prototype, 'hotReload');

    render(
      <StudioWorkspacePage projectId={PROJECT_ID} repository={repo} initialProject={project} />,
    );

    await waitFor(() => {
      expect(hotReloadSpy).toHaveBeenCalledTimes(1);
    });
    expect(useProjectStore.getState().assetUsageStale).toBe(false);

    vi.useFakeTimers();

    act(() => {
      useProjectStore.getState().updateFileContent('file-1', BG_ROOM_VNS);
    });
    expect(useProjectStore.getState().assetUsageStale).toBe(true);

    fireEvent.click(screen.getByTestId('btn-header-play'));
    await flushMicrotasks();

    // Timer debounce của pipeline chưa chạy (fake timers), nên chỉ Play có thể tắt cờ.
    expect(useProjectStore.getState().assetUsageStale).toBe(false);
    expect(useProjectStore.getState().assetUsage?.exactById.get('bg_room')).toHaveLength(1);
  });

  it('PC-05: clicking Play again while the popout is open and connected sends no QUERY_READY and exactly one HOT_RELOAD_PROGRAM with restart: true', async () => {
    const mockPopout = {
      closed: false,
      focus: vi.fn(),
      postMessage: vi.fn(),
    };
    vi.spyOn(window, 'open').mockImplementation(() => mockPopout as unknown as Window);

    const project = makeProject();
    const repo = createMockRepository(project);
    const hotReloadSpy = vi.spyOn(PreviewBridge.prototype, 'hotReload');

    render(
      <StudioWorkspacePage projectId={PROJECT_ID} repository={repo} initialProject={project} />,
    );

    await waitFor(() => {
      expect(hotReloadSpy).toHaveBeenCalledTimes(1);
    });
    hotReloadSpy.mockClear();

    // Bấm Play lần 1 để mở cửa sổ pop-out
    fireEvent.click(screen.getByTestId('btn-header-play'));
    await waitFor(() => {
      expect(hotReloadSpy).toHaveBeenCalledTimes(1);
    });

    // Giả lập player đã kết nối
    act(() => {
      usePreviewStore.getState().setConnectionStatus('connected');
    });

    mockPopout.postMessage.mockClear();
    hotReloadSpy.mockClear();

    // Bấm Play lần 2 khi cửa sổ pop-out đang mở và đã kết nối
    fireEvent.click(screen.getByTestId('btn-header-play'));
    await waitFor(() => {
      expect(hotReloadSpy).toHaveBeenCalledTimes(1);
    });

    const postedMessages = mockPopout.postMessage.mock.calls.map(
      call => call[0] as { type?: string; payload?: { restart?: boolean } },
    );
    const queryReadyMessages = postedMessages.filter(msg => msg.type === 'QUERY_READY');
    const hotReloadMessages = postedMessages.filter(msg => msg.type === 'HOT_RELOAD_PROGRAM');

    expect(queryReadyMessages).toHaveLength(0);
    expect(hotReloadMessages).toHaveLength(1);
    expect(hotReloadMessages[0]?.payload?.restart).toBe(true);
  });

  it('PC-06: clicking Play when no popout is open still probes the player with QUERY_READY', async () => {
    const mockPopout = {
      closed: false,
      focus: vi.fn(),
      postMessage: vi.fn(),
    };
    vi.spyOn(window, 'open').mockImplementation(() => mockPopout as unknown as Window);

    const project = makeProject();
    const repo = createMockRepository(project);
    const hotReloadSpy = vi.spyOn(PreviewBridge.prototype, 'hotReload');

    render(
      <StudioWorkspacePage projectId={PROJECT_ID} repository={repo} initialProject={project} />,
    );

    await waitFor(() => {
      expect(hotReloadSpy).toHaveBeenCalledTimes(1);
    });
    hotReloadSpy.mockClear();

    fireEvent.click(screen.getByTestId('btn-header-play'));
    await waitFor(() => {
      expect(hotReloadSpy).toHaveBeenCalledTimes(1);
    });

    const postedMessages = mockPopout.postMessage.mock.calls.map(
      call => call[0] as { type?: string },
    );
    expect(postedMessages.some(msg => msg.type === 'QUERY_READY')).toBe(true);
  });
});

// Task: docs/tasks/TASK-scene-endings.md, Phase 3 (AC-17). Every launch goes through openOrFocusPopout.
describe('StudioWorkspacePage — launches with requireExplicitSceneEndings (TASK-scene-endings)', () => {
  /** `VALID_VNS` has no ending: it compiles with the option off and fails with it on. */
  async function renderStudio(requireExplicitSceneEndings: boolean) {
    const project: Project = {
      ...makeProject(),
      editorSettings: { autoSave: false, autoSaveDebounceMs: 1000, requireExplicitSceneEndings },
    };
    const hotReload = vi.spyOn(PreviewBridge.prototype, 'hotReload');
    const compile = vi.spyOn(CompilerService.prototype, 'compile');
    render(
      <StudioWorkspacePage
        projectId={PROJECT_ID}
        repository={createMockRepository(project)}
        initialProject={project}
      />,
    );
    // The Outline is filled by the first compile, even when that compile fails.
    await screen.findByTestId('outline-row-main');

    return {
      hotReload,
      /** Options of the compiles made by a launch (the pipeline does not use forceSync). */
      launchCompiles: () =>
        compile.mock.calls.map(([, options]) => options).filter(o => o?.forceSync === true),
      /** Payloads sent by a launch (the pipeline sends no startMode). */
      launchPayloads: () =>
        hotReload.mock.calls.map(([payload]) => payload).filter(p => p.startMode !== undefined),
    };
  }

  const launches: ReadonlyArray<readonly [string, () => void]> = [
    ['Play', () => fireEvent.click(screen.getByTestId('btn-header-play'))],
    ['Run from Cursor', () => fireEvent.click(screen.getByTestId('btn-header-run-cursor'))],
    [
      'Run in the Outline',
      () =>
        fireEvent.click(
          within(screen.getByTestId('outline-row-main')).getByRole('button', { name: /Run/ }),
        ),
    ],
  ];

  function playBlockedLogs() {
    return usePreviewStore
      .getState()
      .consoleLogs.filter(entry => entry.message === 'Fix compile errors before playing');
  }

  it.each(launches)(
    'TC-27: on - %s compiles with the option, is blocked and sends nothing to the player',
    async (_label, launch) => {
      const { hotReload, launchCompiles } = await renderStudio(true);
      launch();

      await waitFor(() => expect(launchCompiles()).toHaveLength(1));
      expect(launchCompiles()[0]?.requireExplicitSceneEndings).toBe(true);
      await waitFor(() => expect(playBlockedLogs()).toHaveLength(1));
      expect(useDiagnosticsStore.getState().compilerDiagnostics.map(d => d.code)).toEqual([
        'E_SCENE_NO_ENDING',
      ]);
      // Neither the launch nor the pipeline sent a program.
      expect(hotReload).not.toHaveBeenCalled();
    },
  );

  it.each(launches)('TC-27: off - %s runs the same script', async (_label, launch) => {
    const { launchCompiles, launchPayloads } = await renderStudio(false);
    launch();

    await waitFor(() => expect(launchPayloads()).toHaveLength(1));
    expect(launchCompiles()).toHaveLength(1);
    expect(launchCompiles()[0]?.requireExplicitSceneEndings).not.toBe(true);
    expect(playBlockedLogs()).toEqual([]);
  });

  it('TC-27: turning it on while open keeps the last Route Map and blocks Play', async () => {
    const { launchPayloads } = await renderStudio(false);
    await waitFor(() => expect(useRouteMapStore.getState().status).toBe('ready'));
    const map = useRouteMapStore.getState().map;
    expect(map?.nodes.map(node => node.name)).toEqual(['main']);

    act(() => {
      useProjectStore.getState().updateEditorSettings({ requireExplicitSceneEndings: true });
    });
    await waitFor(() => {
      expect(useDiagnosticsStore.getState().compilerDiagnostics.map(d => d.code)).toEqual([
        'E_SCENE_NO_ENDING',
      ]);
    });
    expect(useRouteMapStore.getState().map).toBe(map);
    expect(screen.getByTestId('outline-row-main')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('btn-header-play'));
    await waitFor(() => expect(playBlockedLogs()).toHaveLength(1));
    expect(launchPayloads()).toEqual([]);
  });
});
