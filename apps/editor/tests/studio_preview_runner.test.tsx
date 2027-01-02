// @vitest-environment jsdom
import '@testing-library/jest-dom';
import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach, afterEach, type MockInstance } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import type { Project } from '@vn-engine/shared-types';
import { StudioWorkspacePage } from '../src/components/studio/StudioWorkspacePage';
import { IndexedDBProjectRepository } from '../src/core/repositories/IndexedDBProjectRepository';
import { usePreviewStore, type HotReloadPayload } from '../src/core/stores/livePreviewStore';
import { PreviewBridge } from '../src/core/services/previewBridge';
import { useProjectStore } from '../src/core/stores/projectStore';
import { useEditorUIStore } from '../src/core/stores/uiStore';

const testProject: Project = {
  id: 'proj-runner-test',
  title: 'Runner VN Project',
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
      id: 'file-1',
      name: 'main.vns',
      content: 'scene intro {\n  "Good morning!"\n}\nscene climax {\n  "Here we are!"\n}\n',
      order: 0,
      version: 1,
    },
  ],
};

describe('Decoupled Studio Preview Runner (TASK-decouple-preview-and-hotreload)', () => {
  let repo: IndexedDBProjectRepository;
  let openSpy: MockInstance;

  beforeEach(async () => {
    repo = new IndexedDBProjectRepository(`runner_test_${Date.now()}_${Math.random()}`);
    await repo.updateProject(testProject);

    openSpy = vi.spyOn(window, 'open').mockImplementation(() => {
      return {
        focus: vi.fn(),
        postMessage: vi.fn(),
        closed: false,
      } as unknown as Window;
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders workspace with full width and no embedded preview dock', () => {
    render(
      <StudioWorkspacePage
        projectId={testProject.id}
        repository={repo}
        initialProject={testProject}
      />,
    );

    expect(screen.queryByTestId('col-preview-dock')).not.toBeInTheDocument();
    expect(screen.getByTestId('col-workspace')).toBeInTheDocument();
  });

  it('does not render scene selector dropdown in header', () => {
    render(
      <StudioWorkspacePage
        projectId={testProject.id}
        repository={repo}
        initialProject={testProject}
      />,
    );

    expect(screen.queryByTestId('select-header-scene')).not.toBeInTheDocument();
  });

  it('opens popout window when Play (F5) button is clicked', async () => {
    render(
      <StudioWorkspacePage
        projectId={testProject.id}
        repository={repo}
        initialProject={testProject}
      />,
    );

    await waitFor(() => {
      expect(useProjectStore.getState().project).not.toBeNull();
    });

    const playBtn = screen.getByTestId('btn-header-play');
    fireEvent.click(playBtn);

    await waitFor(() => {
      expect(openSpy).toHaveBeenCalledWith(
        expect.stringContaining('popout=true'),
        'VN_Preview_Popout',
        expect.any(String),
      );
    });
  });

  it('opens popout window when Run from Cursor (Alt+F5) button is clicked', async () => {
    render(
      <StudioWorkspacePage
        projectId={testProject.id}
        repository={repo}
        initialProject={testProject}
      />,
    );

    await waitFor(() => {
      expect(useProjectStore.getState().project).not.toBeNull();
    });

    const runCursorBtn = screen.getByTestId('btn-header-run-cursor');
    fireEvent.click(runCursorBtn);

    await waitFor(() => {
      expect(openSpy).toHaveBeenCalledWith(
        expect.stringContaining('popout=true'),
        'VN_Preview_Popout',
        expect.any(String),
      );
    });
  });

  it('TC-RUN-01: resets connectionStatus to standby when opening a new popout window', async () => {
    render(
      <StudioWorkspacePage
        projectId={testProject.id}
        repository={repo}
        initialProject={testProject}
      />,
    );

    await waitFor(() => {
      expect(useProjectStore.getState().project).not.toBeNull();
    });

    // TC-19 (TASK-studio-cheat-injector-console): Studio resets the preview store on mount
    // (AC-10), so the previously-connected state must be simulated after render.
    act(() => {
      usePreviewStore.getState().setConnectionStatus('connected');
    });
    expect(usePreviewStore.getState().connectionStatus).toBe('connected');

    const playBtn = screen.getByTestId('btn-header-play');
    fireEvent.click(playBtn);

    // Opening a new popout must reset connectionStatus to standby for handshake
    await waitFor(() => {
      expect(openSpy).toHaveBeenCalledTimes(1);
    });
    expect(usePreviewStore.getState().connectionStatus).toBe('standby');
  });

  it('TC-RUN-02: compiles on-demand and stages pendingProgram when activeProgram is not yet compiled', async () => {
    usePreviewStore.getState().setPendingProgram(null);
    expect(usePreviewStore.getState().pendingProgram).toBeNull();

    render(
      <StudioWorkspacePage
        projectId={testProject.id}
        repository={repo}
        initialProject={testProject}
      />,
    );

    // Wait for project initialization in store
    await waitFor(() => {
      expect(useProjectStore.getState().project).not.toBeNull();
    });

    const playBtn = screen.getByTestId('btn-header-play');
    fireEvent.click(playBtn);

    await waitFor(() => {
      const pending = usePreviewStore.getState().pendingProgram;
      expect(pending).not.toBeNull();
      expect(pending?.projectId).toBe(testProject.id);
    });
  });

  it('sends startMode: "title" when Play is clicked and previewStartMode is "title"', async () => {
    usePreviewStore.getState().setPendingProgram(null);
    useEditorUIStore.getState().setPreviewStartMode('title');

    render(
      <StudioWorkspacePage
        projectId={testProject.id}
        repository={repo}
        initialProject={testProject}
      />,
    );

    await waitFor(() => {
      expect(useProjectStore.getState().project).not.toBeNull();
    });

    const playBtn = screen.getByTestId('btn-header-play');
    fireEvent.click(playBtn);

    await waitFor(() => {
      const pending = usePreviewStore.getState().pendingProgram;
      expect(pending).not.toBeNull();
      expect(pending).toHaveProperty('startMode', 'title');
    });
  });

  it('sends startMode: "scene" when Play is clicked and previewStartMode is "scene"', async () => {
    usePreviewStore.getState().setPendingProgram(null);
    useEditorUIStore.getState().setPreviewStartMode('scene');

    render(
      <StudioWorkspacePage
        projectId={testProject.id}
        repository={repo}
        initialProject={testProject}
      />,
    );

    await waitFor(() => {
      expect(useProjectStore.getState().project).not.toBeNull();
    });

    const playBtn = screen.getByTestId('btn-header-play');
    fireEvent.click(playBtn);

    await waitFor(() => {
      const pending = usePreviewStore.getState().pendingProgram;
      expect(pending).not.toBeNull();
      expect(pending).toHaveProperty('startMode', 'scene');
    });
  });

  it('always sends startMode: "scene" when Run from Cursor is clicked regardless of previewStartMode', async () => {
    usePreviewStore.getState().setPendingProgram(null);
    useEditorUIStore.getState().setPreviewStartMode('title');

    render(
      <StudioWorkspacePage
        projectId={testProject.id}
        repository={repo}
        initialProject={testProject}
      />,
    );

    await waitFor(() => {
      expect(useProjectStore.getState().project).not.toBeNull();
    });

    const runCursorBtn = screen.getByTestId('btn-header-run-cursor');
    fireEvent.click(runCursorBtn);

    await waitFor(() => {
      const pending = usePreviewStore.getState().pendingProgram;
      expect(pending).not.toBeNull();
      expect(pending).toHaveProperty('startMode', 'scene');
    });
  });
  // TASK-preview-reload-and-save-backlog Pha 2, TC-07 (AC-05): chỉ Play/F5 gửi `restart: true`.
  // Spy trên PreviewBridge.prototype.hotReload để đọc payload gốc mỗi lần gửi (trước khi bridge
  // gộp vào pendingProgram).
  describe('TC-07: restart flag on Play/F5 (AC-05)', () => {
    let hotReloadSpy: MockInstance<(payload: HotReloadPayload) => void>;

    beforeEach(() => {
      usePreviewStore.getState().setPendingProgram(null);
      hotReloadSpy = vi.spyOn(PreviewBridge.prototype, 'hotReload');
    });

    function sentPayloads(): HotReloadPayload[] {
      return hotReloadSpy.mock.calls.map(([payload]) => payload);
    }

    /** Payload do Play/F5 hoặc "Run this line" gửi (có startMode); tự biên dịch lại thì không có. */
    function launchPayloads(): HotReloadPayload[] {
      return sentPayloads().filter(payload => payload.startMode !== undefined);
    }

    async function renderStudio(): Promise<void> {
      render(
        <StudioWorkspacePage
          projectId={testProject.id}
          repository={repo}
          initialProject={testProject}
        />,
      );
      await waitFor(() => {
        expect(useProjectStore.getState().project).not.toBeNull();
      });
    }

    it('TC-07: Play/F5 via Ctrl+Enter sends a payload with restart: true', async () => {
      useEditorUIStore.getState().setPreviewStartMode('scene');
      await renderStudio();

      fireEvent.keyDown(window, { key: 'Enter', ctrlKey: true });

      await waitFor(() => {
        expect(launchPayloads()).toHaveLength(1);
      });
      const payload = launchPayloads()[0];
      expect(payload).toHaveProperty('restart', true);
      expect(payload).toHaveProperty('startMode', 'scene');
      expect(payload).not.toHaveProperty('line');
      expect(payload).not.toHaveProperty('scene');
    });

    it('TC-07: the Play button sends restart: true together with startMode "title"', async () => {
      useEditorUIStore.getState().setPreviewStartMode('title');
      await renderStudio();

      fireEvent.click(screen.getByTestId('btn-header-play'));

      await waitFor(() => {
        expect(launchPayloads()).toHaveLength(1);
      });
      const payload = launchPayloads()[0];
      expect(payload).toHaveProperty('restart', true);
      expect(payload).toHaveProperty('startMode', 'title');
    });

    it('TC-07: "Run this line" via Alt+F5 sends no restart flag', async () => {
      await renderStudio();

      fireEvent.keyDown(window, { key: 'F5', altKey: true });

      await waitFor(() => {
        expect(launchPayloads()).toHaveLength(1);
      });
      const payload = launchPayloads()[0];
      expect(payload).toHaveProperty('line');
      expect(payload).toHaveProperty('startMode', 'scene');
      expect(payload).not.toHaveProperty('restart');
    });

    it('TC-07: an auto-recompile after editing the script sends no restart flag', async () => {
      await renderStudio();

      fireEvent.keyDown(window, { key: 'Enter', ctrlKey: true });
      await waitFor(() => {
        expect(launchPayloads()).toHaveLength(1);
      });
      expect(launchPayloads()[0]).toHaveProperty('restart', true);
      const callsBeforeEdit = hotReloadSpy.mock.calls.length;

      act(() => {
        useProjectStore
          .getState()
          .updateFileContent('file-1', 'scene intro {\n  "Good evening!"\n}\n');
      });

      await waitFor(
        () => {
          expect(hotReloadSpy.mock.calls.length).toBeGreaterThan(callsBeforeEdit);
        },
        { timeout: 2000 },
      );
      const recompiled = sentPayloads().slice(callsBeforeEdit);
      expect(recompiled.length).toBeGreaterThan(0);
      for (const payload of recompiled) {
        expect(payload).not.toHaveProperty('restart');
        expect(payload).not.toHaveProperty('startMode');
      }
    });
  });

  describe('Preview origin (fix/preview-bridge-origin)', () => {
    afterEach(() => {
      vi.unstubAllEnvs();
    });

    function popoutPostMessage(): ReturnType<typeof vi.fn> {
      const popout = openSpy.mock.results[0]?.value as { postMessage: ReturnType<typeof vi.fn> };
      return popout.postMessage;
    }

    it('TC-ORG-01: Play opens the default player URL and probes it with its exact origin, not "*"', async () => {
      render(
        <StudioWorkspacePage
          projectId={testProject.id}
          repository={repo}
          initialProject={testProject}
        />,
      );

      await waitFor(() => {
        expect(useProjectStore.getState().project).not.toBeNull();
      });

      fireEvent.click(screen.getByTestId('btn-header-play'));
      await waitFor(() => {
        expect(openSpy).toHaveBeenCalledTimes(1);
      });

      expect(String(openSpy.mock.calls[0]?.[0])).toMatch(/^http:\/\/localhost:3000\/\?/);
      expect(popoutPostMessage()).toHaveBeenCalledWith(
        { type: 'QUERY_READY' },
        'http://localhost:3000',
      );
      for (const call of popoutPostMessage().mock.calls) {
        expect(call[1]).not.toBe('*');
      }
    });

    it('TC-ORG-02: VITE_PREVIEW_URL sets both the popout URL and the bridge origin', async () => {
      vi.stubEnv('VITE_PREVIEW_URL', 'http://127.0.0.1:4173/');
      render(
        <StudioWorkspacePage
          projectId={testProject.id}
          repository={repo}
          initialProject={testProject}
        />,
      );

      await waitFor(() => {
        expect(useProjectStore.getState().project).not.toBeNull();
      });

      fireEvent.click(screen.getByTestId('btn-header-play'));
      await waitFor(() => {
        expect(openSpy).toHaveBeenCalledTimes(1);
      });

      expect(String(openSpy.mock.calls[0]?.[0])).toMatch(/^http:\/\/127\.0\.0\.1:4173\/\?/);
      expect(popoutPostMessage()).toHaveBeenCalledWith(
        { type: 'QUERY_READY' },
        'http://127.0.0.1:4173',
      );
    });
  });
});
