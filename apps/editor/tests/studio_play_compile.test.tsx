// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, within, cleanup, act, fireEvent } from '@testing-library/react';
import type { EngineDiagnostic, Project, ScriptFile } from '@vn-engine/shared-types';
import type { ProjectRepository } from '../src/core/contracts/repository';
import { StudioWorkspacePage } from '../src/components/studio/StudioWorkspacePage';
import { PreviewBridge } from '../src/core/services/previewBridge';
import { CompilerService, type CompileOutput } from '../src/core/services/compilerService';
import { useDiagnosticsStore } from '../src/core/stores/diagnosticsStore';
import { useProjectStore } from '../src/core/stores/projectStore';
import { useRouteMapStore } from '../src/core/stores/routeMapStore';
import { usePreviewStore, type HotReloadPayload } from '../src/core/stores/livePreviewStore';
import { useToastStore } from '../src/core/stores/toastStore';
import { useEditorUIStore } from '../src/core/stores/uiStore';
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
  useToastStore.setState({ toasts: [] });
  window.HTMLElement.prototype.setPointerCapture = vi.fn();
  window.HTMLElement.prototype.releasePointerCapture = vi.fn();
  vi.spyOn(window, 'open').mockImplementation(
    () => ({ closed: false, focus: vi.fn(), postMessage: vi.fn() }) as unknown as Window,
  );
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  setupTestStore();
  useToastStore.setState({ toasts: [] });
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

// Task: docs/tasks/TASK-beginner-usability.md, Phase 1 (AC-01..AC-06). Real PreviewBridge; the
// player is a fake window that records postMessage and answers through window `message` events.
describe('StudioWorkspacePage: launching the player (TASK-beginner-usability)', () => {
  const PLAYER_ORIGIN = 'http://localhost:3000';
  const PLAY_BLOCKED = 'Fix compile errors before playing';
  const POPUP_BLOCKED =
    'The browser blocked the player window. Allow pop-ups for this site, then press Play again.';
  const NOTHING_TO_PLAY = 'Nothing to play yet. Add a scene to your script first.';

  /** jsdom accepts only a real Window as `source`, so the bridge falls back to its targetWindow. */
  function sendFromPlayer(data: Record<string, unknown>): void {
    window.dispatchEvent(new MessageEvent('message', { origin: PLAYER_ORIGIN, data }));
  }

  interface FakePlayerOptions {
    /** Send PLAYER_READY synchronously, inside the QUERY_READY postMessage. */
    answersProbe: boolean;
    /** Called inside the postMessage of every HOT_RELOAD_PROGRAM. */
    onProgram?: () => void;
  }

  function createFakePlayer({ answersProbe, onProgram }: FakePlayerOptions) {
    const programs: HotReloadPayload[] = [];
    const postMessage = vi.fn((message: { type: string; payload?: HotReloadPayload }) => {
      if (message.type === 'HOT_RELOAD_PROGRAM' && message.payload) {
        programs.push(message.payload);
        onProgram?.();
      }
      if (message.type === 'QUERY_READY' && answersProbe) {
        sendFromPlayer({ type: 'PLAYER_READY' });
      }
    });
    const fake = { closed: false, focus: vi.fn(), postMessage };
    return { programs, fake, asWindow: fake as unknown as Window };
  }

  /** Results of the next window.open calls, in order. */
  function mockOpen(...results: Array<() => Window | null>) {
    const open = vi.mocked(window.open);
    for (const result of results) open.mockImplementationOnce(result);
    return open;
  }

  /** Renders the Studio and waits until the pipeline has compiled and staged the first program. */
  async function renderCompiledStudio(content: string = VALID_VNS) {
    const base = makeProject();
    const project: Project = { ...base, files: base.files.map(file => ({ ...file, content })) };
    const hotReload = vi.spyOn(PreviewBridge.prototype, 'hotReload');
    const compile = vi.spyOn(CompilerService.prototype, 'compile');
    render(
      <StudioWorkspacePage
        projectId={PROJECT_ID}
        repository={createMockRepository(project)}
        initialProject={project}
      />,
    );
    await waitFor(() => expect(hotReload).toHaveBeenCalledTimes(1));
    expect(usePreviewStore.getState().pendingProgram).not.toBeNull();
    const service = compile.mock.contexts[0];
    if (!(service instanceof CompilerService)) throw new Error('no CompilerService instance');
    return { hotReload, compile, service };
  }

  function editScript(content: string): void {
    act(() => {
      useProjectStore.getState().updateFileContent('file-1', content);
    });
  }

  const clickPlay = () => fireEvent.click(screen.getByTestId('btn-header-play'));

  interface Launch {
    label: string;
    run: () => void;
    /** Navigation fields of the program this launch must send (previewStartMode is 'title'). */
    navigation: Partial<HotReloadPayload>;
    absent: ReadonlyArray<keyof HotReloadPayload>;
  }

  const launches: readonly Launch[] = [
    {
      label: 'Play',
      run: clickPlay,
      navigation: { restart: true, startMode: 'title' },
      absent: ['line', 'scene', 'fileId'],
    },
    {
      label: 'Run from Cursor',
      run: () => fireEvent.click(screen.getByTestId('btn-header-run-cursor')),
      navigation: { line: 1, fileId: 'file-1', startMode: 'scene' },
      absent: ['restart', 'scene'],
    },
    {
      label: 'Run to Scene',
      run: () =>
        fireEvent.click(
          within(screen.getByTestId('outline-row-main')).getByRole('button', { name: /Run/ }),
        ),
      navigation: { scene: 'main', startMode: 'scene' },
      absent: ['restart', 'line'],
    },
  ];

  async function launchAndSettle(launch: () => void): Promise<void> {
    launch();
    await flushMicrotasks();
  }

  const toasts = () => useToastStore.getState().toasts;
  const logs = () => usePreviewStore.getState().consoleLogs;
  const errorLogs = () =>
    logs()
      .filter(entry => entry.level === 'error')
      .map(entry => entry.message);
  const dialogueTexts = (program: HotReloadPayload['program'] | null | undefined) =>
    (program ?? []).flatMap(ins => (ins.type === 'DIALOGUE' ? [ins.text] : []));
  const previewState = () => {
    const { connectionStatus, isPlaying } = usePreviewStore.getState();
    return { connectionStatus, isPlaying };
  };

  // -------------------------------------------------------------------------
  // TC-02
  // -------------------------------------------------------------------------
  describe('TC-02: player diagnostics of earlier runs', () => {
    const SAVE_ERROR: EngineDiagnostic = {
      id: 'save-1',
      timestamp: 1,
      category: 'storage',
      severity: 'error',
      code: 'E_STORAGE_SAVE',
      message: 'Failed to save project.',
    };

    function sendDiagnostic(code: string, severity: EngineDiagnostic['severity'] = 'error'): void {
      const diagnostic: EngineDiagnostic = {
        id: `player-${code}`,
        timestamp: 1,
        category: severity === 'error' ? 'runtime' : 'asset',
        severity,
        code,
        message: `${code} message`,
      };
      sendFromPlayer({ type: 'ENGINE_DIAGNOSTIC', diagnostic });
    }

    const runtimeCodes = () =>
      useDiagnosticsStore.getState().runtimeDiagnostics.map(diagnostic => diagnostic.code);

    function seedOldDiagnostics(): void {
      act(() => {
        sendDiagnostic('OLD_ERROR');
        useDiagnosticsStore.getState().addRuntimeDiagnostic(SAVE_ERROR);
        sendDiagnostic('OLD_WARNING', 'warning');
      });
      expect(runtimeCodes()).toEqual(['OLD_ERROR', 'E_STORAGE_SAVE', 'OLD_WARNING']);
    }

    it.each(launches)(
      'TC-02: $label clears them before the program is sent and keeps the ones that come later',
      async ({ run }) => {
        // What Problems holds at the very moment HOT_RELOAD_PROGRAM is posted.
        const atSend: Array<{ codes: unknown[]; errors: number; warnings: number }> = [];
        const player = createFakePlayer({
          answersProbe: true,
          onProgram: () => {
            const { errorCount, warningCount } = useDiagnosticsStore.getState();
            atSend.push({ codes: runtimeCodes(), errors: errorCount, warnings: warningCount });
            sendDiagnostic(`DURING_SEND_${atSend.length}`);
          },
        });
        mockOpen(() => player.asWindow);
        await renderCompiledStudio();
        seedOldDiagnostics();

        await launchAndSettle(run);
        const cleared = { codes: ['E_STORAGE_SAVE'], errors: 1, warnings: 0 };
        expect(atSend[0]).toEqual(cleared);
        expect(atSend).toHaveLength(1);
        act(() => sendDiagnostic('LATER'));
        expect(runtimeCodes()).toEqual(['E_STORAGE_SAVE', 'DURING_SEND_1', 'LATER']);
        expect(useDiagnosticsStore.getState().errorCount).toBe(3);

        // Second run, in the window that is already connected.
        await launchAndSettle(run);
        expect(atSend).toEqual([cleared, cleared]);
        expect(runtimeCodes()).toEqual(['E_STORAGE_SAVE', 'DURING_SEND_2']);
      },
    );

    it('TC-02: the automatic recompile while typing clears nothing', async () => {
      const { hotReload } = await renderCompiledStudio();
      seedOldDiagnostics();

      editScript(UPDATED_VNS);
      await waitFor(() => expect(hotReload).toHaveBeenCalledTimes(2));
      await flushMicrotasks();

      expect(dialogueTexts(hotReload.mock.calls[1]?.[0].program)).toEqual([UPDATED_TEXT]);
      expect(runtimeCodes()).toEqual(['OLD_ERROR', 'E_STORAGE_SAVE', 'OLD_WARNING']);
    });

    it('TC-02: Play blocked by a script error clears nothing', async () => {
      await renderCompiledStudio();
      seedOldDiagnostics();
      vi.useFakeTimers();
      editScript(INVALID_VNS);

      await launchAndSettle(clickPlay);

      expect(errorLogs()).toContain(PLAY_BLOCKED);
      expect(runtimeCodes()).toEqual(['OLD_ERROR', 'E_STORAGE_SAVE', 'OLD_WARNING']);
    });
  });

  // -------------------------------------------------------------------------
  // TC-03
  // -------------------------------------------------------------------------
  const blockedOpens: ReadonlyArray<readonly [string, () => Window | null]> = [
    ['returns null', () => null],
    [
      'throws',
      () => {
        throw new Error('blocked');
      },
    ],
    [
      'returns a closed window',
      () => ({ closed: true, focus: vi.fn(), postMessage: vi.fn() }) as unknown as Window,
    ],
  ];

  it.each(blockedOpens)(
    'TC-03: window.open %s -> says the browser blocked it, and the next Play works',
    async (_label, blockedOpen) => {
      const player = createFakePlayer({ answersProbe: false });
      const open = mockOpen(blockedOpen, () => player.asWindow);
      // Also checks that the pipeline has staged a program, so the null check below means something.
      await renderCompiledStudio();

      await launchAndSettle(clickPlay);
      expect(open).toHaveBeenCalledTimes(1);
      expect(toasts().map(({ variant, message }) => ({ variant, message }))).toEqual([
        { variant: 'error', message: POPUP_BLOCKED },
      ]);
      expect(errorLogs()).toEqual([POPUP_BLOCKED]);
      expect(previewState()).toEqual({ connectionStatus: 'disconnected', isPlaying: false });
      expect(usePreviewStore.getState().pendingProgram).toBeNull();

      await launchAndSettle(clickPlay);
      expect(open).toHaveBeenCalledTimes(2);
      expect(usePreviewStore.getState().isPlaying).toBe(true);
      expect(player.programs).toEqual([]);

      act(() => sendFromPlayer({ type: 'PLAYER_READY' }));
      expect(player.programs).toHaveLength(1);
      expect(player.programs[0]?.restart).toBe(true);
      expect(dialogueTexts(player.programs[0]?.program)).toEqual([INITIAL_TEXT]);
      expect(previewState()).toEqual({ connectionStatus: 'connected', isPlaying: true });
    },
  );

  // -------------------------------------------------------------------------
  // TC-04
  // -------------------------------------------------------------------------
  const realCompile = CompilerService.prototype.compile;

  /** Only the compile of a launch (forceSync) fails; the pipeline keeps working. */
  function failLaunchCompiles(): void {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(CompilerService.prototype, 'compile').mockImplementation(function (
      this: CompilerService,
      files,
      options,
    ) {
      if (options?.forceSync === true) return Promise.reject(new Error('compiler crashed'));
      return realCompile.call(this, files, options);
    });
  }

  const compileFailures: ReadonlyArray<readonly [string, () => void]> = [
    ['a script error', () => editScript(INVALID_VNS)],
    ['a compiler crash', failLaunchCompiles],
  ];

  /** Opens the player with a successful Play and clears what it recorded. */
  async function connectPlayer() {
    const player = createFakePlayer({ answersProbe: true });
    const open = mockOpen(() => player.asWindow);
    await renderCompiledStudio();
    await launchAndSettle(clickPlay);
    expect(previewState()).toEqual({ connectionStatus: 'connected', isPlaying: true });
    expect(player.programs.length).toBeGreaterThan(0);
    player.fake.focus.mockClear();
    player.fake.postMessage.mockClear();
    open.mockClear();
    // A value that a launch would change, so that "not changed" means something.
    act(() => usePreviewStore.getState().setIsPlaying(false));
    return { player, open };
  }

  /** No player window yet; 'disconnected' is a value that opening a window would change. */
  function setDisconnected(): void {
    act(() => usePreviewStore.getState().setConnectionStatus('disconnected'));
  }

  it.each(compileFailures)(
    'TC-04: no player window and %s -> opens nothing and changes no state',
    async (_label, breakCompile) => {
      const { hotReload } = await renderCompiledStudio();
      setDisconnected();
      vi.useFakeTimers();
      breakCompile();

      await launchAndSettle(clickPlay);

      expect(toasts().map(toast => toast.message)).toEqual([PLAY_BLOCKED]);
      expect(errorLogs()).toEqual([PLAY_BLOCKED]);
      expect(window.open).not.toHaveBeenCalled();
      expect(previewState()).toEqual({ connectionStatus: 'disconnected', isPlaying: false });
      expect(hotReload).toHaveBeenCalledTimes(1);
    },
  );

  it.each(compileFailures)(
    'TC-04: connected player and %s -> no focus, no message, no state change',
    async (_label, breakCompile) => {
      const { player, open } = await connectPlayer();
      vi.useFakeTimers();
      breakCompile();

      await launchAndSettle(clickPlay);

      expect(toasts().map(toast => toast.message)).toEqual([PLAY_BLOCKED]);
      expect(errorLogs()).toEqual([PLAY_BLOCKED]);
      expect(player.fake.focus).not.toHaveBeenCalled();
      expect(player.fake.postMessage).not.toHaveBeenCalled();
      expect(open).not.toHaveBeenCalled();
      expect(previewState()).toEqual({ connectionStatus: 'connected', isPlaying: false });
    },
  );

  // -------------------------------------------------------------------------
  // TC-05
  // -------------------------------------------------------------------------
  const sceneless: ReadonlyArray<readonly [string, string]> = [
    ['an empty file', ''],
    ['a file with only a define', 'define score = 0\n'],
  ];

  /** The compile of the launch succeeded without any scene: this is not about a script error. */
  async function expectScenelessLaunchCompile(): Promise<void> {
    const { calls, results } = vi.mocked(CompilerService.prototype.compile).mock;
    const launchAt = calls.map(([, options]) => options?.forceSync === true).lastIndexOf(true);
    const output: CompileOutput | undefined = await results[launchAt]?.value;
    expect(output?.success).toBe(true);
    expect(output?.bytecode?.some(ins => ins.type === 'SCENE')).toBe(false);
  }

  function expectNothingToPlay(): void {
    expect(toasts().map(toast => toast.message)).toEqual([NOTHING_TO_PLAY]);
    expect(toasts()[0]?.action).toBeUndefined();
    const messages = logs().map(entry => entry.message);
    expect(messages.filter(message => message === NOTHING_TO_PLAY)).toHaveLength(1);
    expect(messages).not.toContain(PLAY_BLOCKED);
  }

  it.each(sceneless)(
    'TC-05: no player window and %s -> says there is nothing to play and opens nothing',
    async (_label, content) => {
      const { hotReload } = await renderCompiledStudio(content);
      setDisconnected();

      await launchAndSettle(clickPlay);

      await expectScenelessLaunchCompile();
      expectNothingToPlay();
      expect(window.open).not.toHaveBeenCalled();
      expect(previewState()).toEqual({ connectionStatus: 'disconnected', isPlaying: false });
      expect(hotReload).toHaveBeenCalledTimes(1);
    },
  );

  it.each(sceneless)(
    'TC-05: connected player and %s -> no focus, no message, no state change',
    async (_label, content) => {
      const { player, open } = await connectPlayer();
      vi.useFakeTimers();
      editScript(content);

      await launchAndSettle(clickPlay);

      await expectScenelessLaunchCompile();
      expectNothingToPlay();
      expect(player.fake.focus).not.toHaveBeenCalled();
      expect(player.fake.postMessage).not.toHaveBeenCalled();
      expect(open).not.toHaveBeenCalled();
      expect(previewState()).toEqual({ connectionStatus: 'connected', isPlaying: false });
    },
  );

  // -------------------------------------------------------------------------
  // TC-06
  // -------------------------------------------------------------------------
  describe('TC-06: a player that just opened gets only the program of that launch', () => {
    /**
     * The bridge can send an old program from two places: pendingProgram, staged by the pipeline,
     * and CompilerService.getLatestProgram through getProgramPayload (used when nothing is staged).
     */
    async function prepareOldProgram(oldProgramIsStaged: boolean): Promise<void> {
      const { service } = await renderCompiledStudio();
      expect(dialogueTexts(usePreviewStore.getState().pendingProgram?.program)).toEqual([
        INITIAL_TEXT,
      ]);
      if (!oldProgramIsStaged) {
        act(() => usePreviewStore.getState().clearPendingProgram());
      }
      act(() => useEditorUIStore.getState().setPreviewStartMode('title'));
      vi.useFakeTimers();
      editScript(UPDATED_VNS);
      // The debounce has not fired, so the service still holds the program of the old text.
      expect(dialogueTexts(service.getLatestProgram())).toEqual([INITIAL_TEXT]);
    }

    function expectOnlyProgram(
      programs: HotReloadPayload[],
      { navigation, absent }: Pick<Launch, 'navigation' | 'absent'>,
    ): void {
      expect(programs.map(payload => dialogueTexts(payload.program))).toEqual([[UPDATED_TEXT]]);
      expect(programs[0]).toMatchObject(navigation);
      for (const key of absent) expect(programs[0]).not.toHaveProperty(key);
    }

    const cases = launches.flatMap(launch =>
      [true, false].map(oldProgramIsStaged => ({
        ...launch,
        oldProgramIsStaged,
        source: oldProgramIsStaged ? 'pendingProgram' : 'the last compile',
      })),
    );

    it.each(cases)(
      'TC-06: $label, old program in $source, PLAYER_READY at once',
      async ({ run, oldProgramIsStaged, navigation, absent }) => {
        const player = createFakePlayer({ answersProbe: true });
        mockOpen(() => player.asWindow);
        await prepareOldProgram(oldProgramIsStaged);

        await launchAndSettle(run);

        expectOnlyProgram(player.programs, { navigation, absent });
      },
    );

    it.each(cases)(
      'TC-06: $label, old program in $source, late PLAYER_READY',
      async ({ run, oldProgramIsStaged, navigation, absent }) => {
        const player = createFakePlayer({ answersProbe: false });
        mockOpen(() => player.asWindow);
        await prepareOldProgram(oldProgramIsStaged);

        await launchAndSettle(run);
        expect(player.fake.postMessage).toHaveBeenCalledWith(
          { type: 'QUERY_READY' },
          PLAYER_ORIGIN,
        );
        expect(player.programs).toEqual([]);
        act(() => sendFromPlayer({ type: 'PLAYER_READY' }));

        expectOnlyProgram(player.programs, { navigation, absent });
      },
    );

    // window.open reuses the named window of an earlier Studio session: the old page answers the
    // probe and takes the program, then the page that replaces it reports ready in its turn.
    it.each(launches)(
      'TC-06: $label, the old page of a reused window answers first -> the new page gets the same launch',
      async ({ run, navigation, absent }) => {
        const player = createFakePlayer({ answersProbe: true });
        mockOpen(() => player.asWindow);
        await prepareOldProgram(true);

        await launchAndSettle(run);
        expect(player.programs).toHaveLength(1);
        act(() => sendFromPlayer({ type: 'PLAYER_READY' }));
        expect(player.programs).toHaveLength(2);
        expectOnlyProgram(player.programs.slice(1), { navigation, absent });

        // The debounced recompile of the same text may also come before the new page is ready.
        await act(async () => {
          await vi.advanceTimersByTimeAsync(300);
        });
        player.programs.length = 0;
        act(() => sendFromPlayer({ type: 'PLAYER_READY' }));
        expectOnlyProgram(player.programs, { navigation, absent });
      },
    );

    it('TC-06: once the script has changed, a page that reports ready gets the newest program without the old launch', async () => {
      const player = createFakePlayer({ answersProbe: true });
      mockOpen(() => player.asWindow);
      await prepareOldProgram(true);
      await launchAndSettle(launches[1]!.run);

      editScript(VALID_VNS);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(300);
      });
      player.programs.length = 0;
      act(() => sendFromPlayer({ type: 'PLAYER_READY' }));

      expect(player.programs.map(payload => dialogueTexts(payload.program))).toEqual([
        [INITIAL_TEXT],
      ]);
      for (const key of ['line', 'scene', 'fileId', 'restart', 'startMode'] as const) {
        expect(player.programs[0]).not.toHaveProperty(key);
      }
    });

    it.each([
      ['at once', true],
      ['late', false],
    ] as const)(
      'TC-06: Play after the connected player was closed, PLAYER_READY %s from the new window',
      async (_label, answersProbe) => {
        const first = createFakePlayer({ answersProbe: true });
        const second = createFakePlayer({ answersProbe });
        mockOpen(
          () => first.asWindow,
          () => second.asWindow,
        );
        await renderCompiledStudio();
        act(() => useEditorUIStore.getState().setPreviewStartMode('title'));
        await launchAndSettle(clickPlay);
        expect(first.programs.length).toBeGreaterThan(0);
        // The store still says connected: nothing tells the editor that the window was closed.
        expect(usePreviewStore.getState().connectionStatus).toBe('connected');
        first.fake.closed = true;
        vi.useFakeTimers();
        editScript(UPDATED_VNS);

        await launchAndSettle(clickPlay);
        if (!answersProbe) {
          // A program posted to a window that is still loading would be lost.
          expect(second.programs).toEqual([]);
          act(() => sendFromPlayer({ type: 'PLAYER_READY' }));
        }

        expectOnlyProgram(second.programs, {
          navigation: { restart: true, startMode: 'title' },
          absent: ['line', 'scene', 'fileId'],
        });
      },
    );
  });
});
