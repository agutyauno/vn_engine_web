// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import type {
  Project,
  AssetRef,
  Instruction,
  EngineDiagnostic,
  ProjectTitleSettings,
} from '@vn-engine/shared-types';
import { useCompilerPipeline } from '../../src/hooks/useCompilerPipeline';
import { useProjectStore } from '../../src/core/stores/projectStore';
import { useDiagnosticsStore } from '../../src/core/stores/diagnosticsStore';
import type { HotReloadPayload } from '../../src/core/stores/livePreviewStore';
import type { PreviewBridge } from '../../src/core/services/previewBridge';
import type {
  CompilerService,
  CompileExecutionOptions,
  CompileOutput,
} from '../../src/core/services/compilerService';
import { setupTestStore } from '../testStoreHelpers';

describe('useCompilerPipeline Hook (Phase 2)', () => {
  let mockPreviewBridge: {
    hotReload: ReturnType<typeof vi.fn>;
    sendVariable: ReturnType<typeof vi.fn>;
    handleMessage: ReturnType<typeof vi.fn>;
    dispose: ReturnType<typeof vi.fn>;
  };

  let mockCompilerService: {
    compile: ReturnType<typeof vi.fn>;
    terminate: ReturnType<typeof vi.fn>;
    getLatestRequestId: ReturnType<typeof vi.fn>;
  };

  const sampleBytecode: Instruction[] = [
    { opcode: 'SCENE', args: ['start'] } as unknown as Instruction,
    { opcode: 'SAY', args: ['Hello world!'] } as unknown as Instruction,
  ];

  const sampleProject: Project = {
    id: 'proj-compiler-test',
    title: 'Compiler Pipeline Test',
    version: 1,
    ownerId: 'user-1',
    defaultLanguage: 'en',
    entryScene: 'start',
    files: [
      {
        id: 'file-1',
        name: 'main.vns',
        content: 'scene start:\n  say "Hello world!"\n',
        order: 1,
        version: 1,
      },
    ],
    assets: [
      {
        id: 'bg_main',
        category: 'background',
        ext: 'png',
        storageUrl: 'https://cdn.example.com/bg.png',
        sizeBytes: 1024,
      },
    ],
    variables: [],
    uiScreens: [],
    customScripts: [],
  };

  beforeEach(() => {
    setupTestStore();
    useProjectStore.getState().initProject(sampleProject);

    mockPreviewBridge = {
      hotReload: vi.fn(),
      sendVariable: vi.fn(),
      handleMessage: vi.fn(),
      dispose: vi.fn(),
    };

    mockCompilerService = {
      compile: vi.fn().mockResolvedValue({
        requestId: 1,
        success: true,
        bytecode: sampleBytecode,
        diagnostics: [],
      } as CompileOutput),
      terminate: vi.fn(),
      getLatestRequestId: vi.fn().mockReturnValue(1),
    };
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('triggers Initial Mount Compilation, updates diagnosticsStore, and sends HotReloadPayload to previewBridge', async () => {
    renderHook(() =>
      useCompilerPipeline({
        compilerService: mockCompilerService as unknown as CompilerService,
        previewBridge: mockPreviewBridge as unknown as PreviewBridge,
        debounceMs: 50,
      }),
    );

    await waitFor(() => {
      expect(mockCompilerService.compile).toHaveBeenCalledWith(
        sampleProject.files,
        expect.objectContaining({ assets: sampleProject.assets }),
      );
    });

    await waitFor(() => {
      expect(mockPreviewBridge.hotReload).toHaveBeenCalledWith(
        expect.objectContaining({
          projectId: 'proj-compiler-test',
          program: sampleBytecode,
          assets: sampleProject.assets,
        }),
      );
    });

    // diagnosticsStore should have compiler diagnostics updated
    expect(useDiagnosticsStore.getState().compilerDiagnostics).toEqual([]);
  });

  it('re-dispatches HotReloadPayload when assets change without editing script files', async () => {
    renderHook(() =>
      useCompilerPipeline({
        compilerService: mockCompilerService as unknown as CompilerService,
        previewBridge: mockPreviewBridge as unknown as PreviewBridge,
        debounceMs: 50,
      }),
    );

    await waitFor(() => {
      expect(mockPreviewBridge.hotReload).toHaveBeenCalledTimes(1);
    });

    // Update asset in projectStore
    const newAsset: AssetRef = {
      id: 'sfx_click',
      category: 'sfx',
      ext: 'mp3',
      storageUrl: 'https://cdn.example.com/click.mp3',
      sizeBytes: 512,
    };

    act(() => {
      useProjectStore.getState().saveAsset(newAsset);
    });

    await waitFor(() => {
      expect(mockPreviewBridge.hotReload).toHaveBeenCalledTimes(2);
    });

    const assetCallPayload = mockPreviewBridge.hotReload.mock.calls[1]![0] as HotReloadPayload;
    expect(assetCallPayload.assets).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'sfx_click' })]),
    );
  });

  it('updates diagnosticsStore and suppresses hotReload when compilation encounters syntax errors', async () => {
    const syntaxErrorDiag: EngineDiagnostic = {
      id: 'err-1',
      timestamp: Date.now(),
      category: 'compiler',
      severity: 'error',
      message: 'Unexpected token',
      fileId: 'file-1',
      line: 1,
      col: 5,
    };

    mockCompilerService.compile.mockResolvedValueOnce({
      requestId: 2,
      success: false,
      bytecode: undefined,
      diagnostics: [syntaxErrorDiag],
    });

    renderHook(() =>
      useCompilerPipeline({
        compilerService: mockCompilerService as unknown as CompilerService,
        previewBridge: mockPreviewBridge as unknown as PreviewBridge,
        debounceMs: 50,
      }),
    );

    await waitFor(() => {
      expect(useDiagnosticsStore.getState().compilerDiagnostics).toEqual([syntaxErrorDiag]);
    });

    // previewBridge.hotReload should NOT be called with invalid bytecode
    expect(mockPreviewBridge.hotReload).not.toHaveBeenCalled();
  });

  it('TC-PIPE-01 (Atomic Batching): updates diagnosticsStore via a single setAllDiagnostics call, with an empty reconciliation slice', async () => {
    const sampleCompilerError: EngineDiagnostic = {
      id: 'err-compile',
      timestamp: 1000,
      category: 'compiler',
      severity: 'error',
      message: 'Syntax error at token',
      fileId: 'file-1',
      line: 1,
      col: 5,
    };

    mockCompilerService.compile.mockResolvedValueOnce({
      requestId: 2,
      success: false,
      bytecode: undefined,
      diagnostics: [sampleCompilerError],
    });

    const setAllDiagnosticsSpy = vi.fn();
    (
      useDiagnosticsStore.getState() as unknown as {
        setAllDiagnostics: (c: EngineDiagnostic[], r: EngineDiagnostic[]) => void;
      }
    ).setAllDiagnostics = setAllDiagnosticsSpy;

    renderHook(() =>
      useCompilerPipeline({
        compilerService: mockCompilerService as unknown as CompilerService,
        previewBridge: mockPreviewBridge as unknown as PreviewBridge,
        debounceMs: 50,
      }),
    );

    // Hook must call setAllDiagnostics once with both slices atomically;
    // CompileOutput no longer carries reconciliation diagnostics, so that slice is [].
    await waitFor(() => {
      expect(setAllDiagnosticsSpy).toHaveBeenCalledWith([sampleCompilerError], []);
    });
    expect(setAllDiagnosticsSpy).toHaveBeenCalledTimes(1);
  });

  it('dispatches hotReload with project title and titleSettings when project has branding settings, omitting startMode', async () => {
    const titleSettings: ProjectTitleSettings = {
      logoAssetId: 'asset-logo-1',
      backgroundAssetId: 'asset-bg-1',
      bgmAssetId: 'asset-bgm-1',
    };

    useProjectStore.getState().initProject({
      ...sampleProject,
      title: 'Branded Pipeline Novel',
      titleSettings,
    });

    renderHook(() =>
      useCompilerPipeline({
        compilerService: mockCompilerService as unknown as CompilerService,
        previewBridge: mockPreviewBridge as unknown as PreviewBridge,
        debounceMs: 50,
      }),
    );

    await waitFor(() => {
      expect(mockPreviewBridge.hotReload).toHaveBeenCalled();
    });

    const callPayload = mockPreviewBridge.hotReload.mock.calls[0]![0];
    expect(callPayload.title).toBe('Branded Pipeline Novel');
    expect(callPayload.titleSettings).toEqual(titleSettings);
    expect(callPayload).not.toHaveProperty('startMode');
  });

  it('omits titleSettings from hotReload payload when project does not have titleSettings', async () => {
    // sampleProject does not specify titleSettings
    renderHook(() =>
      useCompilerPipeline({
        compilerService: mockCompilerService as unknown as CompilerService,
        previewBridge: mockPreviewBridge as unknown as PreviewBridge,
        debounceMs: 50,
      }),
    );

    await waitFor(() => {
      expect(mockPreviewBridge.hotReload).toHaveBeenCalled();
    });

    const callPayload = mockPreviewBridge.hotReload.mock.calls[0]![0];
    expect(callPayload.title).toBe(sampleProject.title);
    expect(callPayload).not.toHaveProperty('titleSettings');
    expect(callPayload).not.toHaveProperty('startMode');
  });

  // Task: docs/tasks/TASK-scene-endings.md, Phase 3 (AC-18).
  describe('requireExplicitSceneEndings (TASK-scene-endings)', () => {
    function renderPipeline(): void {
      renderHook(() =>
        useCompilerPipeline({
          compilerService: mockCompilerService as unknown as CompilerService,
          previewBridge: mockPreviewBridge as unknown as PreviewBridge,
          // Long debounce: an immediate recompile cannot come from the debounced files path.
          debounceMs: 60_000,
        }),
      );
    }

    function openProject(id: string, editorSettings?: Project['editorSettings']): void {
      act(() => {
        useProjectStore.getState().initProject({ ...sampleProject, id, editorSettings });
      });
    }

    function updateEditor(patch: Partial<NonNullable<Project['editorSettings']>>): void {
      act(() => {
        useProjectStore.getState().updateEditorSettings(patch);
      });
    }

    /** Whether each compile so far had the option on. */
    function compiledWith(): boolean[] {
      return mockCompilerService.compile.mock.calls.map(call => {
        const options = call[1] as CompileExecutionOptions | undefined;
        return options?.requireExplicitSceneEndings === true;
      });
    }

    it('TC-24: the first compile of a project uses its value', async () => {
      openProject('proj-on', {
        autoSave: false,
        autoSaveDebounceMs: 1000,
        requireExplicitSceneEndings: true,
      });
      renderPipeline();
      await waitFor(() => expect(compiledWith()).toEqual([true]));
      updateEditor({ autoSave: true });
      expect(compiledWith()).toEqual([true]);

      // Another project without the setting: one compile, off, and nothing left from the last one.
      openProject('proj-default');
      await waitFor(() => expect(compiledWith()).toEqual([true, false]));
      updateEditor({ autoSave: false });
      expect(compiledWith()).toEqual([true, false]);
    });

    it('TC-24: turning it on, then off, recompiles at once with the new value', async () => {
      openProject('proj-toggle', { autoSave: false, autoSaveDebounceMs: 1000 });
      renderPipeline();
      await waitFor(() => expect(compiledWith()).toEqual([false]));

      updateEditor({ requireExplicitSceneEndings: true });
      expect(compiledWith()).toEqual([false, true]);

      updateEditor({ requireExplicitSceneEndings: false });
      expect(compiledWith()).toEqual([false, true, false]);
    });

    it('TC-24: Auto-save settings, and an absent value becoming false, do not recompile', async () => {
      openProject('proj-autosave');
      renderPipeline();
      await waitFor(() => expect(compiledWith()).toEqual([false]));

      updateEditor({ requireExplicitSceneEndings: false });
      updateEditor({ autoSave: false });
      updateEditor({ autoSaveDebounceMs: 2500 });
      expect(useProjectStore.getState().project?.editorSettings).toMatchObject({
        autoSave: false,
        autoSaveDebounceMs: 2500,
        requireExplicitSceneEndings: false,
      });
      expect(compiledWith()).toEqual([false]);

      // Control: the option itself does; with it on, Auto-save still does not.
      updateEditor({ requireExplicitSceneEndings: true });
      expect(compiledWith()).toEqual([false, true]);
      updateEditor({ autoSave: true, autoSaveDebounceMs: 1000 });
      expect(compiledWith()).toEqual([false, true]);
    });
  });
});
