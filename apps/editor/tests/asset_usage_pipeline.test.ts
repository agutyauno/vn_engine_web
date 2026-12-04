// @vitest-environment jsdom
// apps/editor/tests/asset_usage_pipeline.test.ts
// TASK-asset-identity Pha B1 - TC-16 (AC-12, mục 4.5 `useCompilerPipeline`, `projectStore`).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import type { AssetCategory, AssetRef, Project, ScriptFile } from '@vn-engine/shared-types';
import { useCompilerPipeline } from '../src/hooks/useCompilerPipeline';
import { useProjectStore } from '../src/core/stores/projectStore';
import { useDiagnosticsStore } from '../src/core/stores/diagnosticsStore';
import { CompilerService, type CompileOutput } from '../src/core/services/compilerService';
import type { AssetUsageIndex } from '../src/core/services/assetUsage';
import { commitCompileOutput } from '../src/core/services/compileOutput';
import type { PreviewBridge } from '../src/core/services/previewBridge';
import { setupTestStore } from './testStoreHelpers';

const DEBOUNCE_MS = 30;

function asset(id: string, category: AssetCategory, ext = 'png'): AssetRef {
  return { id, category, ext, storageUrl: `blob:${id}`, sizeBytes: 1 };
}

function script(lines: string[]): string {
  return lines.join('\n');
}

const VALID_ROOM = script(['scene intro {', '  background bg_room', '  "Hello."', '}']);
const VALID_NIGHT = script([
  'scene intro {',
  '  background bg_night',
  '  background bg_night',
  '  "Hello."',
  '}',
]);
const MISSING_SPRITE = script(['scene intro {', '  show bob.sad', '  "Hello."', '}']);
const PARSE_ERROR = script(['scene intro {', '  show', '']);

function makeProject(id: string, content: string, assets: AssetRef[]): Project {
  const file: ScriptFile = { id: 'file-1', name: 'main.vns', content, order: 0, version: 1 };
  return {
    id,
    title: `Project ${id}`,
    version: 1,
    ownerId: 'owner-1',
    defaultLanguage: 'en',
    files: [file],
    variables: [],
    assets,
    uiScreens: [],
    customScripts: [],
  };
}

function makePreviewBridge() {
  return {
    hotReload: vi.fn(),
    sendVariable: vi.fn(),
    handleMessage: vi.fn(),
    dispose: vi.fn(),
  };
}

/**
 * Bọc `compile` thật (nhánh sync) để giữ kết quả lại cho tới khi test cho phép trả về.
 * `compile` thật vẫn chạy ngay lúc được gọi, nên requestId tăng đúng thứ tự gọi.
 */
function gateCompile(service: CompilerService) {
  const realCompile = service.compile.bind(service);
  const gates: Array<() => void> = [];
  const spy = vi.spyOn(service, 'compile').mockImplementation((files, options) => {
    const pending = realCompile(files, options);
    return new Promise<CompileOutput>(resolve => {
      gates.push(() => resolve(pending));
    });
  });
  return {
    spy,
    /** `compile` thật, không qua spy (dùng cho lần compile ngoài pipeline như Play/Export). */
    realCompile,
    release: async (callIndex: number) => {
      const gate = gates[callIndex];
      if (!gate) throw new Error(`compile call #${callIndex} has not happened`);
      await act(async () => {
        gate();
        await new Promise(r => setTimeout(r, 10));
      });
    },
  };
}

function hasMissingAssetWarning(): boolean {
  return useDiagnosticsStore.getState().compilerDiagnostics.some(d => d.code === 'W_ASSET_MISSING');
}

describe('Asset usage index through useCompilerPipeline (TC-16)', () => {
  let service: CompilerService;
  let previewBridge: ReturnType<typeof makePreviewBridge>;

  beforeEach(() => {
    setupTestStore();
    service = new CompilerService();
    previewBridge = makePreviewBridge();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function mountPipeline(debounceMs = DEBOUNCE_MS) {
    return renderHook(() =>
      useCompilerPipeline({
        compilerService: service,
        previewBridge: previewBridge as unknown as PreviewBridge,
        debounceMs,
      }),
    );
  }

  it('TC-16: a successful compile stores the usage index and clears the stale flag', async () => {
    const compileSpy = vi.spyOn(service, 'compile');
    useProjectStore
      .getState()
      .initProject(
        makeProject('proj-a', VALID_ROOM, [
          asset('bg_room', 'background'),
          asset('bg_night', 'background'),
        ]),
      );

    const { unmount } = mountPipeline();

    await waitFor(() => {
      expect(useProjectStore.getState().assetUsage).not.toBeNull();
    });
    const state = useProjectStore.getState();
    expect(state.assetUsageStale).toBe(false);
    expect(state.assetUsage?.resolvedById.get('bg_room')).toHaveLength(1);
    expect(state.assetUsage?.unused).toEqual(new Set(['bg_night']));
    expect(compileSpy).toHaveBeenCalledTimes(1);
    unmount();
  });

  it('TC-16: updateFileContent marks the index stale immediately, before the compile finishes', async () => {
    useProjectStore
      .getState()
      .initProject(makeProject('proj-a', VALID_ROOM, [asset('bg_room', 'background')]));
    const { unmount } = mountPipeline();

    await waitFor(() => {
      expect(useProjectStore.getState().assetUsageStale).toBe(false);
    });
    expect(useProjectStore.getState().assetUsage).not.toBeNull();

    act(() => {
      useProjectStore.getState().updateFileContent('file-1', VALID_NIGHT);
    });
    // Debounce chưa hết, chưa có lượt compile mới nào.
    expect(useProjectStore.getState().assetUsageStale).toBe(true);
    unmount();
  });

  it('TC-16: a parse error keeps the previous index and leaves it stale; a valid fix clears the flag', async () => {
    useProjectStore
      .getState()
      .initProject(
        makeProject('proj-a', VALID_ROOM, [
          asset('bg_room', 'background'),
          asset('bg_night', 'background'),
        ]),
      );
    const compileSpy = vi.spyOn(service, 'compile');
    const { unmount } = mountPipeline();

    await waitFor(() => {
      expect(useProjectStore.getState().assetUsageStale).toBe(false);
    });
    const previousIndex = useProjectStore.getState().assetUsage;
    expect(previousIndex).not.toBeNull();

    act(() => {
      useProjectStore.getState().updateFileContent('file-1', PARSE_ERROR);
    });
    await waitFor(() => {
      expect(compileSpy).toHaveBeenCalledTimes(2);
      expect(
        useDiagnosticsStore.getState().compilerDiagnostics.some(d => d.severity === 'error'),
      ).toBe(true);
    });
    expect(useProjectStore.getState().assetUsage).toBe(previousIndex);
    expect(useProjectStore.getState().assetUsageStale).toBe(true);

    act(() => {
      useProjectStore.getState().updateFileContent('file-1', VALID_NIGHT);
    });
    await waitFor(() => {
      expect(useProjectStore.getState().assetUsageStale).toBe(false);
    });
    const fixedIndex = useProjectStore.getState().assetUsage;
    expect(fixedIndex).not.toBe(previousIndex);
    expect(fixedIndex?.resolvedById.get('bg_night')).toHaveLength(2);
    expect(fixedIndex?.unused).toEqual(new Set(['bg_room']));
    unmount();
  });

  it('TC-16: editing a script then changing assets during the debounce compiles only once, with the latest data', async () => {
    useProjectStore
      .getState()
      .initProject(makeProject('proj-a', VALID_ROOM, [asset('bg_room', 'background')]));
    const compileSpy = vi.spyOn(service, 'compile');
    const { unmount } = mountPipeline();

    await waitFor(() => {
      expect(compileSpy).toHaveBeenCalledTimes(1);
    });

    // Hai act riêng để effect của hook chạy cho từng thay đổi (sửa script trước, đổi asset sau).
    act(() => {
      useProjectStore.getState().updateFileContent('file-1', VALID_NIGHT);
    });
    expect(compileSpy).toHaveBeenCalledTimes(1);
    act(() => {
      void useProjectStore.getState().saveAsset(asset('bg_night', 'background'));
    });

    // Chờ quá debounce để timer cũ (nếu còn) kịp chạy.
    await act(async () => {
      await new Promise(r => setTimeout(r, DEBOUNCE_MS * 5));
    });

    expect(compileSpy).toHaveBeenCalledTimes(2);
    const [files, options] = compileSpy.mock.calls[1]!;
    expect(files[0]?.content).toBe(VALID_NIGHT);
    expect(options?.assets?.map(a => a.id)).toEqual(['bg_room', 'bg_night']);
    await waitFor(() => {
      expect(useProjectStore.getState().assetUsageStale).toBe(false);
    });
    expect(useProjectStore.getState().assetUsage?.resolvedById.get('bg_night')).toHaveLength(2);
    unmount();
  });

  it('TC-16: a compile result that arrives after switching to another project is ignored', async () => {
    useProjectStore.getState().initProject(makeProject('proj-a', MISSING_SPRITE, []));
    const gate = gateCompile(service);
    // Debounce dài để lượt compile của project mới không chạy trong test.
    const { unmount } = mountPipeline(60_000);

    await waitFor(() => {
      expect(gate.spy).toHaveBeenCalledTimes(1);
    });

    act(() => {
      useProjectStore
        .getState()
        .setProject(makeProject('proj-b', VALID_ROOM, [asset('bg_room', 'background')]));
    });
    expect(useProjectStore.getState().assetUsage).toBeNull();

    await gate.release(0);

    expect(useProjectStore.getState().project?.id).toBe('proj-b');
    expect(useDiagnosticsStore.getState().compilerDiagnostics).toEqual([]);
    expect(hasMissingAssetWarning()).toBe(false);
    expect(useProjectStore.getState().assetUsage).toBeNull();
    expect(previewBridge.hotReload).not.toHaveBeenCalled();
    unmount();
  });

  it('TC-16: a result older than getLatestRequestId() is ignored', async () => {
    useProjectStore
      .getState()
      .initProject(makeProject('proj-a', MISSING_SPRITE, [asset('bg_room', 'background')]));
    const gate = gateCompile(service);
    const { unmount } = mountPipeline();

    await waitFor(() => {
      expect(gate.spy).toHaveBeenCalledTimes(1);
    });

    act(() => {
      useProjectStore.getState().updateFileContent('file-1', VALID_ROOM);
    });
    await waitFor(() => {
      expect(gate.spy).toHaveBeenCalledTimes(2);
    });
    expect(service.getLatestRequestId()).toBe(2);

    // Yêu cầu mới (#2) về trước.
    await gate.release(1);
    expect(hasMissingAssetWarning()).toBe(false);
    expect(useProjectStore.getState().assetUsageStale).toBe(false);
    const latestIndex = useProjectStore.getState().assetUsage;
    expect(latestIndex?.resolvedById.get('bg_room')).toHaveLength(1);

    // Yêu cầu cũ (#1, script có `show bob.sad`) về sau: phải bị bỏ qua.
    await gate.release(0);
    expect(hasMissingAssetWarning()).toBe(false);
    expect(useProjectStore.getState().assetUsage).toBe(latestIndex);
    expect(useProjectStore.getState().assetUsageStale).toBe(false);
    unmount();
  });
});

describe('projectStore resets the asset usage index on project load (TC-16)', () => {
  const fakeIndex: AssetUsageIndex = {
    exactById: new Map(),
    resolvedById: new Map(),
    byCharacter: new Map(),
    unused: new Set(['bg_room']),
  };

  beforeEach(() => {
    setupTestStore();
  });

  it('TC-16: setProject resets assetUsage to null', () => {
    useProjectStore.getState().initProject(makeProject('proj-a', VALID_ROOM, []));
    useProjectStore.setState({ assetUsage: fakeIndex, assetUsageStale: false });

    useProjectStore.getState().setProject(makeProject('proj-b', VALID_ROOM, []));

    expect(useProjectStore.getState().assetUsage).toBeNull();
  });

  it('TC-16: initProject resets assetUsage to null', () => {
    useProjectStore.getState().initProject(makeProject('proj-a', VALID_ROOM, []));
    useProjectStore.setState({ assetUsage: fakeIndex, assetUsageStale: false });

    useProjectStore.getState().initProject(makeProject('proj-b', VALID_ROOM, []));

    expect(useProjectStore.getState().assetUsage).toBeNull();
  });
});

describe('Review fixes after GREEN B1 (TC-16)', () => {
  let service: CompilerService;
  let previewBridge: ReturnType<typeof makePreviewBridge>;

  beforeEach(() => {
    setupTestStore();
    service = new CompilerService();
    previewBridge = makePreviewBridge();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function mountPipeline(debounceMs = DEBOUNCE_MS) {
    return renderHook(() =>
      useCompilerPipeline({
        compilerService: service,
        previewBridge: previewBridge as unknown as PreviewBridge,
        debounceMs,
      }),
    );
  }

  it('TC-16: changing only titleSettings (Branding save) refreshes the index so the title asset is no longer unused', async () => {
    useProjectStore
      .getState()
      .initProject(
        makeProject('proj-a', VALID_ROOM, [
          asset('bg_room', 'background'),
          asset('theme', 'bgm', 'mp3'),
        ]),
      );
    const { unmount } = mountPipeline();

    await waitFor(() => {
      expect(useProjectStore.getState().assetUsage?.unused.has('theme')).toBe(true);
    });

    // Giống cách Branding lưu: chỉ đổi titleSettings, giữ nguyên files và assets.
    act(() => {
      const project = useProjectStore.getState().project!;
      useProjectStore.setState({
        project: { ...project, titleSettings: { bgmAssetId: 'theme' } },
        isDirty: true,
      });
    });

    await waitFor(() => {
      expect(useProjectStore.getState().assetUsage?.unused.has('theme')).toBe(false);
    });
    expect(useProjectStore.getState().assetUsage?.unused).toEqual(new Set());
    unmount();
  });

  it('TC-16: an outside sync compile (Play/Export) committed via commitCompileOutput clears the stale flag; the held pipeline result does not overwrite it', async () => {
    useProjectStore
      .getState()
      .initProject(makeProject('proj-a', MISSING_SPRITE, [asset('bg_room', 'background')]));
    const gate = gateCompile(service);
    const { unmount } = mountPipeline();

    await waitFor(() => {
      expect(gate.spy).toHaveBeenCalledTimes(1);
    });
    await gate.release(0);
    expect(useProjectStore.getState().assetUsageStale).toBe(false);

    act(() => {
      useProjectStore.getState().updateFileContent('file-1', VALID_ROOM);
    });
    expect(useProjectStore.getState().assetUsageStale).toBe(true);
    // Lượt compile N của pipeline đã gửi đi nhưng bị giữ lại.
    await waitFor(() => {
      expect(gate.spy).toHaveBeenCalledTimes(2);
    });

    // Play/Export: compile sync đúng nội dung hiện tại rồi ghi kết quả.
    const current = useProjectStore.getState().project!;
    const output = await gate.realCompile(current.files, {
      assets: current.assets,
      forceSync: true,
    });
    act(() => {
      commitCompileOutput(current, output);
    });

    expect(useProjectStore.getState().assetUsageStale).toBe(false);
    const committedIndex = useProjectStore.getState().assetUsage;
    expect(committedIndex?.resolvedById.get('bg_room')).toHaveLength(1);
    expect(hasMissingAssetWarning()).toBe(false);

    // Nhả N ra: kết quả cũ hơn không được ghi đè.
    await gate.release(1);
    expect(useProjectStore.getState().assetUsage).toBe(committedIndex);
    expect(useProjectStore.getState().assetUsageStale).toBe(false);
    expect(hasMissingAssetWarning()).toBe(false);
    unmount();
  });
});

describe('commitCompileOutput (TC-16)', () => {
  const staleRecon = {
    id: 'recon-old',
    timestamp: 1,
    category: 'asset' as const,
    severity: 'warning' as const,
    message: 'old reconciliation warning',
  };

  beforeEach(() => {
    setupTestStore();
  });

  async function compileSync(project: Project): Promise<CompileOutput> {
    return new CompilerService().compile(project.files, {
      assets: project.assets,
      forceSync: true,
    });
  }

  it('TC-16: writes compiler diagnostics (empty reconciliation slice) and the usage index for the open project', async () => {
    const project: Project = {
      ...makeProject('proj-a', MISSING_SPRITE, [
        asset('bg_room', 'background'),
        asset('theme', 'bgm', 'mp3'),
      ]),
      titleSettings: { bgmAssetId: 'theme' },
    };
    useProjectStore.getState().initProject(project);
    useDiagnosticsStore.getState().setAllDiagnostics([], [staleRecon]);
    const output = await compileSync(project);
    expect(output.assetReferences).toBeDefined();

    commitCompileOutput(project, output);

    const diagnostics = useDiagnosticsStore.getState();
    expect(diagnostics.compilerDiagnostics).toEqual(output.diagnostics);
    expect(diagnostics.compilerDiagnostics.some(d => d.code === 'W_ASSET_MISSING')).toBe(true);
    expect(diagnostics.reconciliationDiagnostics).toEqual([]);

    const state = useProjectStore.getState();
    expect(state.assetUsage).not.toBeNull();
    expect(state.assetUsage?.exactById.get('bob.sad')).toHaveLength(1);
    // titleSettings của project được dùng khi tính Unused.
    expect(state.assetUsage?.unused).toEqual(new Set(['bg_room']));
    expect(state.assetUsageStale).toBe(false);
  });

  it('TC-16: without assetReferences (parse error) keeps the previous index and marks it stale', async () => {
    const project = makeProject('proj-a', PARSE_ERROR, [asset('bg_room', 'background')]);
    useProjectStore.getState().initProject(project);
    const previousIndex: AssetUsageIndex = {
      exactById: new Map(),
      resolvedById: new Map(),
      byCharacter: new Map(),
      unused: new Set(['bg_room']),
    };
    useProjectStore.setState({ assetUsage: previousIndex, assetUsageStale: false });
    const output = await compileSync(project);
    expect(output.assetReferences).toBeUndefined();

    commitCompileOutput(project, output);

    expect(useProjectStore.getState().assetUsage).toBe(previousIndex);
    expect(useProjectStore.getState().assetUsageStale).toBe(true);
    expect(
      useDiagnosticsStore.getState().compilerDiagnostics.some(d => d.severity === 'error'),
    ).toBe(true);
  });

  it('TC-16: writes nothing when another project is open', async () => {
    const projectA = makeProject('proj-a', MISSING_SPRITE, []);
    const output = await compileSync(projectA);
    useProjectStore
      .getState()
      .initProject(makeProject('proj-b', VALID_ROOM, [asset('bg_room', 'background')]));
    useDiagnosticsStore.getState().setAllDiagnostics([], [staleRecon]);

    commitCompileOutput(projectA, output);

    expect(useDiagnosticsStore.getState().compilerDiagnostics).toEqual([]);
    expect(useDiagnosticsStore.getState().reconciliationDiagnostics).toEqual([staleRecon]);
    expect(useProjectStore.getState().assetUsage).toBeNull();
    expect(useProjectStore.getState().project?.id).toBe('proj-b');
  });
});
