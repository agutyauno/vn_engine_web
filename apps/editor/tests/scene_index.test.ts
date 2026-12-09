// @vitest-environment jsdom
// apps/editor/tests/scene_index.test.ts
// TASK-editor-ui-redesign Pha 4 - TC-08, TC-09 (AC-10, mục 4.2 `sceneIndex.ts` / `sceneIndexStore.ts`, mục 4.4).
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { Compiler } from '@vn-engine/dsl-compiler';
import type {
  ChoiceStatement,
  ProgramAST,
  Project,
  SceneASTNode,
  ScriptFile,
  StatementAST,
} from '@vn-engine/shared-types';
import {
  buildSceneIndex,
  type SceneEntry,
  type SceneIndex,
  type SceneReference,
} from '../src/core/services/sceneIndex';
import { useSceneIndexStore } from '../src/core/stores/sceneIndexStore';
import { useCompilerPipeline } from '../src/hooks/useCompilerPipeline';
import { useProjectStore } from '../src/core/stores/projectStore';
import { useDiagnosticsStore } from '../src/core/stores/diagnosticsStore';
import { CompilerService, type CompileOutput } from '../src/core/services/compilerService';
import { commitCompileOutput } from '../src/core/services/compileOutput';
import type {
  CompilerWorkerRequest,
  CompilerWorkerResponse,
} from '../src/core/services/compiler.worker';
import type { PreviewBridge } from '../src/core/services/previewBridge';
import { setupTestStore } from './testStoreHelpers';

// ---------------------------------------------------------------------------
// Nguồn .vns dùng chung (số dòng được ghi bên phải để đối chiếu kỳ vọng)
// ---------------------------------------------------------------------------

const MAIN_SOURCE = [
  'scene intro {', // 1
  '    define score = 1', // 2
  '    "Hello."', // 3
  '    if score > 1 {', // 4
  '        goto .sub', // 5  (if)
  '    } else if score == 1 {', // 6
  '        call ending', // 7  (else if)
  '    } else {', // 8
  '        goto chapter', // 9  (else)
  '    }', // 10
  '    while score < 3 {', // 11
  '        ~ score = score + 1', // 12
  '        call .sub', // 13 (while)
  '    }', // 14
  '    choice {', // 15
  '        "Go on": goto chapter', // 16 (choice goto)
  '        "Detour": call .sub', // 17 (choice call)
  '        if score >= 2 {', // 18
  '            "Secret": goto .sub', // 19 (choice option có điều kiện)
  '        }', // 20
  '    }', // 21
  '    goto ending', // 22 (cấp scene)
  '', // 23
  '    scene .sub {', // 24 (scene cục bộ)
  '        "Inside sub."', // 25
  '        goto ending', // 26 (trong scene cục bộ)
  '    }', // 27
  '}', // 28
  '', // 29
  'scene ending {', // 30
  '    "The end."', // 31
  '}', // 32
].join('\n');

const CHAPTER_SOURCE = [
  'scene chapter {', // 1
  '    "Chapter."', // 2
  '    call intro.sub', // 3
  '    goto ending', // 4
  '}', // 5
].join('\n');

/** Lỗi cấu trúc (scene cục bộ ở cấp cao nhất): compiler trả AST thô. */
const BROKEN_STRUCTURE_SOURCE = ['scene .orphan {', '    "Orphan."', '}'].join('\n');

const PARSE_ERROR_SOURCE = ['scene intro {', '  show', ''].join('\n');

const SIMPLE_SOURCE = ['scene lonely {', '    "Alone."', '}'].join('\n');

function file(id: string, name: string, content: string, order: number): ScriptFile {
  return { id, name, content, order, version: 1 };
}

const MAIN_FILE = file('main', 'main.vns', MAIN_SOURCE, 0);
const CHAPTER_FILE = file('chapter', 'chapter.vns', CHAPTER_SOURCE, 1);
const BROKEN_FILE = file('broken', 'broken.vns', BROKEN_STRUCTURE_SOURCE, 2);

const EXPECTED_SCENES: SceneEntry[] = [
  { name: 'intro', displayName: 'intro', isLocal: false, fileId: 'main', line: 1 },
  { name: 'intro.sub', displayName: '.sub', isLocal: true, fileId: 'main', line: 24 },
  { name: 'ending', displayName: 'ending', isLocal: false, fileId: 'main', line: 30 },
  { name: 'chapter', displayName: 'chapter', isLocal: false, fileId: 'chapter', line: 1 },
];

const EXPECTED_REFERENCES: SceneReference[] = [
  { target: 'intro.sub', fileId: 'main', line: 5 },
  { target: 'ending', fileId: 'main', line: 7 },
  { target: 'chapter', fileId: 'main', line: 9 },
  { target: 'intro.sub', fileId: 'main', line: 13 },
  { target: 'chapter', fileId: 'main', line: 16 },
  { target: 'intro.sub', fileId: 'main', line: 17 },
  { target: 'intro.sub', fileId: 'main', line: 19 },
  { target: 'ending', fileId: 'main', line: 22 },
  { target: 'ending', fileId: 'main', line: 26 },
  { target: 'intro.sub', fileId: 'chapter', line: 3 },
  { target: 'ending', fileId: 'chapter', line: 4 },
];

function compileAst(files: ScriptFile[]): { success: boolean; ast: ProgramAST } {
  const result = new Compiler().compile(files);
  if (!result.ast) {
    throw new Error(`Expected the compiler to return an AST: ${JSON.stringify(result.errors)}`);
  }
  return { success: result.success, ast: result.ast };
}

function byLocation<T extends { fileId: string; line: number }>(a: T, b: T): number {
  return a.fileId === b.fileId ? a.line - b.line : a.fileId.localeCompare(b.fileId);
}

function sortedRefs(refs: readonly SceneReference[]): SceneReference[] {
  return [...refs].sort(byLocation);
}

function sortedScenes(scenes: readonly SceneEntry[]): SceneEntry[] {
  return [...scenes].sort(byLocation);
}

function makeProject(id: string, files: ScriptFile[]): Project {
  return {
    id,
    title: `Project ${id}`,
    version: 1,
    ownerId: 'owner-1',
    defaultLanguage: 'en',
    files,
    variables: [],
    assets: [],
    uiScreens: [],
    customScripts: [],
  };
}

function fakeIndex(sceneName: string): SceneIndex {
  return {
    scenes: [{ name: sceneName, displayName: sceneName, isLocal: false, fileId: 'main', line: 1 }],
    references: [],
  };
}

function sceneNames(): string[] {
  return (useSceneIndexStore.getState().index?.scenes ?? []).map(s => s.name);
}

// ---------------------------------------------------------------------------
// TC-08: buildSceneIndex
// ---------------------------------------------------------------------------

describe('buildSceneIndex (TC-08)', () => {
  it('TC-08: sanity - the shared sources compile as expected (merged AST, local scene flattened)', () => {
    const { success, ast } = compileAst([MAIN_FILE, CHAPTER_FILE]);
    expect(success).toBe(true);
    expect(ast.scenes.map(s => s.name)).toEqual(['intro', 'intro.sub', 'ending', 'chapter']);

    const raw = new Compiler().compile([MAIN_FILE, CHAPTER_FILE, BROKEN_FILE]);
    expect(raw.success).toBe(false);
    expect(raw.ast).toBeDefined();
    // AST thô: scene cục bộ còn nằm trong body của scene cha.
    const intro = raw.ast!.scenes.find(s => s.name === 'intro')!;
    expect(intro.body.some(s => (s as unknown as { type: string }).type === 'Scene')).toBe(true);
  });

  it('TC-08: lists every scene with canonical name, displayName, isLocal, fileId, line in file order', () => {
    const { ast } = compileAst([MAIN_FILE, CHAPTER_FILE]);

    const index = buildSceneIndex(ast);

    expect(index.scenes).toEqual(EXPECTED_SCENES);
  });

  it('TC-08: collects goto/call/choice references at every depth (if, else if, else, while, choice), with relative .sub resolved to intro.sub', () => {
    const { ast } = compileAst([MAIN_FILE, CHAPTER_FILE]);

    const index = buildSceneIndex(ast);

    expect(sortedRefs(index.references)).toEqual(sortedRefs(EXPECTED_REFERENCES));
    expect(index.references.some(r => r.target.startsWith('.'))).toBe(false);
  });

  it('TC-08: a raw AST (structure error) gives the same scenes and references for the valid files as the merged AST', () => {
    const merged = buildSceneIndex(compileAst([MAIN_FILE, CHAPTER_FILE]).ast);
    const rawCompile = compileAst([MAIN_FILE, CHAPTER_FILE, BROKEN_FILE]);
    expect(rawCompile.success).toBe(false);

    const raw = buildSceneIndex(rawCompile.ast);

    const rawScenes = raw.scenes.filter(s => s.fileId !== 'broken');
    const rawRefs = raw.references.filter(r => r.fileId !== 'broken');
    expect(sortedScenes(rawScenes)).toEqual(sortedScenes(merged.scenes));
    expect(sortedRefs(rawRefs)).toEqual(sortedRefs(merged.references));
    // Cùng tập name và target.
    expect(new Set(rawScenes.map(s => s.name))).toEqual(new Set(merged.scenes.map(s => s.name)));
    expect(new Set(rawRefs.map(r => r.target))).toEqual(
      new Set(merged.references.map(r => r.target)),
    );
    // Không còn đích tương đối hay tên scene cục bộ chưa canonical trong file hợp lệ.
    expect(rawRefs.some(r => r.target.startsWith('.'))).toBe(false);
    expect(rawScenes.find(s => s.line === 24)).toEqual({
      name: 'intro.sub',
      displayName: '.sub',
      isLocal: true,
      fileId: 'main',
      line: 24,
    });
  });

  it('TC-08: nodes without loc are skipped (scene, goto, choice option)', () => {
    const { ast } = compileAst([MAIN_FILE, CHAPTER_FILE]);
    const clone = structuredClone(ast);
    const intro = clone.scenes.find(s => s.name === 'intro')!;
    const ending = clone.scenes.find(s => s.name === 'ending')!;
    delete (ending as SceneASTNode).loc;
    const levelGoto = intro.body.find(
      (s: StatementAST) => s.type === 'GotoStatement' && s.loc?.line === 22,
    )!;
    delete levelGoto.loc;
    const choice = intro.body.find(
      (s: StatementAST) => s.type === 'ChoiceStatement',
    ) as ChoiceStatement;
    const detour = choice.choices.find(c => c.text === 'Detour')!;
    delete detour.loc;

    const index = buildSceneIndex(clone);

    expect(index.scenes.map(s => s.name)).toEqual(['intro', 'intro.sub', 'chapter']);
    const lines = index.references.filter(r => r.fileId === 'main').map(r => r.line);
    expect(lines).not.toContain(22);
    expect(lines).not.toContain(17);
    expect(index.references).toHaveLength(EXPECTED_REFERENCES.length - 2);
  });

  it('TC-08: an empty AST gives empty arrays', () => {
    const { ast } = compileAst([file('empty', 'empty.vns', '', 0)]);
    expect(ast.scenes).toEqual([]);

    expect(buildSceneIndex(ast)).toEqual({ scenes: [], references: [] });
  });
});

// ---------------------------------------------------------------------------
// TC-09: sceneIndexStore
// ---------------------------------------------------------------------------

describe('sceneIndexStore (TC-09)', () => {
  beforeEach(() => {
    setupTestStore();
    useSceneIndexStore.getState().reset();
  });

  it('TC-09: reset clears the index to null and status to stale', () => {
    useProjectStore.getState().initProject(makeProject('proj-a', [MAIN_FILE]));
    const files = useProjectStore.getState().project!.files;
    useSceneIndexStore.getState().apply(fakeIndex('intro'), files);
    expect(useSceneIndexStore.getState().status).toBe('ready');

    useSceneIndexStore.getState().reset();

    expect(useSceneIndexStore.getState().index).toBeNull();
    expect(useSceneIndexStore.getState().status).toBe('stale');
  });

  it('TC-09: apply with the current project.files stores the index and becomes ready', () => {
    useProjectStore.getState().initProject(makeProject('proj-a', [MAIN_FILE]));
    const files = useProjectStore.getState().project!.files;
    const index = fakeIndex('intro');

    useSceneIndexStore.getState().apply(index, files);

    expect(useSceneIndexStore.getState().index).toBe(index);
    expect(useSceneIndexStore.getState().status).toBe('ready');
  });

  it('TC-09: markStale keeps the index and sets status stale', () => {
    useProjectStore.getState().initProject(makeProject('proj-a', [MAIN_FILE]));
    const files = useProjectStore.getState().project!.files;
    const index = fakeIndex('intro');
    useSceneIndexStore.getState().apply(index, files);

    useSceneIndexStore.getState().markStale();

    expect(useSceneIndexStore.getState().index).toBe(index);
    expect(useSceneIndexStore.getState().status).toBe('stale');
  });

  it('TC-09: apply(undefined) keeps the previous index and sets status unavailable', () => {
    useProjectStore.getState().initProject(makeProject('proj-a', [MAIN_FILE]));
    const files = useProjectStore.getState().project!.files;
    const index = fakeIndex('intro');
    useSceneIndexStore.getState().apply(index, files);

    useSceneIndexStore.getState().apply(undefined, files);

    expect(useSceneIndexStore.getState().index).toBe(index);
    expect(useSceneIndexStore.getState().status).toBe('unavailable');
  });

  it('TC-09: apply with files that are no longer project.files updates the index but stays stale', () => {
    useProjectStore.getState().initProject(makeProject('proj-a', [MAIN_FILE]));
    const oldFiles = useProjectStore.getState().project!.files;
    useProjectStore.getState().updateFileContent('main', SIMPLE_SOURCE);
    expect(useProjectStore.getState().project!.files).not.toBe(oldFiles);
    useSceneIndexStore.getState().markStale();
    const index = fakeIndex('intro');

    useSceneIndexStore.getState().apply(index, oldFiles);

    expect(useSceneIndexStore.getState().index).toBe(index);
    expect(useSceneIndexStore.getState().status).toBe('stale');
  });
});

// ---------------------------------------------------------------------------
// TC-09: CompilerService và worker trả sceneIndex
// ---------------------------------------------------------------------------

describe('CompilerService returns sceneIndex (TC-09)', () => {
  it('TC-09: a sync compile of 2 files returns sceneIndex built from the AST', async () => {
    const output = await new CompilerService().compile([MAIN_FILE, CHAPTER_FILE], {
      forceSync: true,
    });

    expect(output.success).toBe(true);
    expect(output.sceneIndex).toBeDefined();
    expect(output.sceneIndex!.scenes).toEqual(EXPECTED_SCENES);
    expect(sortedRefs(output.sceneIndex!.references)).toEqual(sortedRefs(EXPECTED_REFERENCES));
  });

  it('TC-09: a sync compile with a structure error still returns sceneIndex (raw AST)', async () => {
    const output = await new CompilerService().compile([MAIN_FILE, CHAPTER_FILE, BROKEN_FILE], {
      forceSync: true,
    });

    expect(output.success).toBe(false);
    expect(output.sceneIndex).toBeDefined();
    const names = output.sceneIndex!.scenes.filter(s => s.fileId !== 'broken').map(s => s.name);
    expect(names.sort()).toEqual(['chapter', 'ending', 'intro', 'intro.sub']);
  });

  it('TC-09: a sync compile with a parse error (no AST) returns no sceneIndex', async () => {
    const output = await new CompilerService().compile(
      [file('main', 'main.vns', PARSE_ERROR_SOURCE, 0)],
      {
        forceSync: true,
      },
    );

    expect(output.success).toBe(false);
    expect(output.sceneIndex).toBeUndefined();
  });
});

describe('compiler.worker returns sceneIndex (TC-09)', () => {
  type WorkerSelf = {
    onmessage: ((event: MessageEvent<CompilerWorkerRequest>) => void) | null;
    postMessage: unknown;
  };
  let handler: ((event: MessageEvent<CompilerWorkerRequest>) => void) | null = null;
  let posted: CompilerWorkerResponse[] = [];
  let originalPostMessage: unknown;

  beforeAll(async () => {
    const workerSelf = self as unknown as WorkerSelf;
    originalPostMessage = workerSelf.postMessage;
    workerSelf.postMessage = (response: CompilerWorkerResponse) => {
      posted.push(response);
    };
    await import('../src/core/services/compiler.worker');
    handler = workerSelf.onmessage;
  });

  afterEach(() => {
    posted = [];
  });

  afterAll(() => {
    (self as unknown as WorkerSelf).postMessage = originalPostMessage;
  });

  function send(request: CompilerWorkerRequest): CompilerWorkerResponse {
    if (!handler) throw new Error('compiler.worker did not register self.onmessage');
    posted = [];
    handler({ data: request } as MessageEvent<CompilerWorkerRequest>);
    const response = posted[posted.length - 1];
    if (!response) throw new Error('compiler.worker did not post a response');
    return response;
  }

  it('TC-09: worker response carries sceneIndex for a real 2-file compile', () => {
    const response = send({ requestId: 1, files: [MAIN_FILE, CHAPTER_FILE] });

    expect(response.success).toBe(true);
    expect(response.sceneIndex).toBeDefined();
    expect(response.sceneIndex!.scenes).toEqual(EXPECTED_SCENES);
    expect(sortedRefs(response.sceneIndex!.references)).toEqual(sortedRefs(EXPECTED_REFERENCES));
  });

  it('TC-09: worker response has no sceneIndex when the compile has no AST (parse error)', () => {
    const response = send({
      requestId: 2,
      files: [file('main', 'main.vns', PARSE_ERROR_SOURCE, 0)],
    });

    expect(response.success).toBe(false);
    expect(response.sceneIndex).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// TC-09: commitCompileOutput
// ---------------------------------------------------------------------------

describe('commitCompileOutput writes the scene index (TC-09)', () => {
  beforeEach(() => {
    setupTestStore();
    useSceneIndexStore.getState().reset();
  });

  function compileSync(files: ScriptFile[]): Promise<CompileOutput> {
    return new CompilerService().compile(files, { forceSync: true });
  }

  it('TC-09: a compile with an AST makes the index ready with the new scenes', async () => {
    const project = makeProject('proj-a', [MAIN_FILE, CHAPTER_FILE]);
    useProjectStore.getState().initProject(project);
    const output = await compileSync(project.files);

    commitCompileOutput(project, output);

    expect(useSceneIndexStore.getState().status).toBe('ready');
    expect(useSceneIndexStore.getState().index?.scenes).toEqual(EXPECTED_SCENES);
  });

  it('TC-09: a parse error (no sceneIndex) keeps the previous index and marks it unavailable', async () => {
    const good = makeProject('proj-a', [MAIN_FILE, CHAPTER_FILE]);
    useProjectStore.getState().initProject(good);
    commitCompileOutput(good, await compileSync(good.files));
    const previous = useSceneIndexStore.getState().index;
    expect(previous).not.toBeNull();

    useProjectStore.getState().updateFileContent('main', PARSE_ERROR_SOURCE);
    const broken = useProjectStore.getState().project!;
    const output = await compileSync(broken.files);
    expect(output.sceneIndex).toBeUndefined();

    commitCompileOutput(broken, output);

    expect(useSceneIndexStore.getState().index).toBe(previous);
    expect(useSceneIndexStore.getState().status).toBe('unavailable');
  });

  it('TC-09: a result for files older than project.files updates the index but stays stale', async () => {
    const project = makeProject('proj-a', [MAIN_FILE, CHAPTER_FILE]);
    useProjectStore.getState().initProject(project);
    const output = await compileSync(project.files);
    useProjectStore.getState().updateFileContent('main', SIMPLE_SOURCE);
    useSceneIndexStore.getState().markStale();

    commitCompileOutput(project, output);

    expect(useSceneIndexStore.getState().index?.scenes).toEqual(EXPECTED_SCENES);
    expect(useSceneIndexStore.getState().status).toBe('stale');
  });

  it('TC-09: writes nothing when another project is open', async () => {
    const projectA = makeProject('proj-a', [MAIN_FILE, CHAPTER_FILE]);
    const output = await compileSync(projectA.files);
    useProjectStore.getState().initProject(makeProject('proj-b', [MAIN_FILE]));

    commitCompileOutput(projectA, output);

    expect(useSceneIndexStore.getState().index).toBeNull();
    expect(useSceneIndexStore.getState().status).toBe('stale');
  });
});

// ---------------------------------------------------------------------------
// TC-09: useCompilerPipeline
// ---------------------------------------------------------------------------

const DEBOUNCE_MS = 30;

function makePreviewBridge() {
  return {
    hotReload: vi.fn(),
    sendVariable: vi.fn(),
    handleMessage: vi.fn(),
    dispose: vi.fn(),
  };
}

/** Bọc `compile` thật để giữ kết quả cho tới khi test nhả (như asset_usage_pipeline.test.ts). */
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

describe('Scene index through useCompilerPipeline (TC-09)', () => {
  let service: CompilerService;
  let previewBridge: ReturnType<typeof makePreviewBridge>;

  beforeEach(() => {
    setupTestStore();
    useSceneIndexStore.getState().reset();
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

  it('TC-09: the first compile with an AST makes the index ready', async () => {
    useProjectStore.getState().initProject(makeProject('proj-a', [MAIN_FILE, CHAPTER_FILE]));
    const { unmount } = mountPipeline();

    await waitFor(() => {
      expect(useSceneIndexStore.getState().status).toBe('ready');
    });
    expect(useSceneIndexStore.getState().index?.scenes).toEqual(EXPECTED_SCENES);
    unmount();
  });

  it('TC-09: changing files marks the index stale immediately and keeps the index', async () => {
    useProjectStore.getState().initProject(makeProject('proj-a', [MAIN_FILE, CHAPTER_FILE]));
    const { unmount } = mountPipeline();
    await waitFor(() => {
      expect(useSceneIndexStore.getState().status).toBe('ready');
    });
    const previous = useSceneIndexStore.getState().index;

    act(() => {
      useProjectStore.getState().updateFileContent('main', SIMPLE_SOURCE);
    });

    // Debounce chưa hết, chưa có lượt compile mới.
    expect(useSceneIndexStore.getState().status).toBe('stale');
    expect(useSceneIndexStore.getState().index).toBe(previous);

    await waitFor(() => {
      expect(useSceneIndexStore.getState().status).toBe('ready');
    });
    expect(sceneNames()).toEqual(['lonely', 'chapter']);
    unmount();
  });

  it('TC-09: a parse error keeps the previous index and marks it unavailable', async () => {
    useProjectStore.getState().initProject(makeProject('proj-a', [MAIN_FILE, CHAPTER_FILE]));
    const compileSpy = vi.spyOn(service, 'compile');
    const { unmount } = mountPipeline();
    await waitFor(() => {
      expect(useSceneIndexStore.getState().status).toBe('ready');
    });
    const previous = useSceneIndexStore.getState().index;

    act(() => {
      useProjectStore.getState().updateFileContent('main', PARSE_ERROR_SOURCE);
    });
    await waitFor(() => {
      expect(compileSpy).toHaveBeenCalledTimes(2);
      expect(useSceneIndexStore.getState().status).toBe('unavailable');
    });
    expect(useSceneIndexStore.getState().index).toBe(previous);
    expect(
      useDiagnosticsStore.getState().compilerDiagnostics.some(d => d.severity === 'error'),
    ).toBe(true);
    unmount();
  });

  it('TC-09: a late result for older content (arriving during the debounce) updates the index but does not make it ready', async () => {
    useProjectStore.getState().initProject(makeProject('proj-a', [MAIN_FILE, CHAPTER_FILE]));
    const gate = gateCompile(service);
    // Debounce dài: lượt compile của nội dung mới chưa được gửi trong test.
    const { unmount } = mountPipeline(60_000);
    await waitFor(() => {
      expect(gate.spy).toHaveBeenCalledTimes(1);
    });

    act(() => {
      useProjectStore.getState().updateFileContent('main', SIMPLE_SOURCE);
    });
    expect(useSceneIndexStore.getState().status).toBe('stale');

    await gate.release(0);

    expect(gate.spy).toHaveBeenCalledTimes(1);
    expect(useSceneIndexStore.getState().index?.scenes).toEqual(EXPECTED_SCENES);
    expect(useSceneIndexStore.getState().status).toBe('stale');
    unmount();
  });

  it('TC-09: switching to another project resets the index to null before the new compile finishes', async () => {
    useProjectStore.getState().initProject(makeProject('proj-a', [MAIN_FILE, CHAPTER_FILE]));
    const gate = gateCompile(service);
    const { unmount } = mountPipeline();
    await waitFor(() => {
      expect(gate.spy).toHaveBeenCalledTimes(1);
    });
    await gate.release(0);
    expect(useSceneIndexStore.getState().status).toBe('ready');
    expect(useSceneIndexStore.getState().index).not.toBeNull();

    act(() => {
      useProjectStore
        .getState()
        .setProject(makeProject('proj-b', [file('main', 'main.vns', SIMPLE_SOURCE, 0)]));
    });

    // Lượt compile của proj-b (nếu đã gửi) vẫn đang bị giữ.
    expect(useSceneIndexStore.getState().index).toBeNull();
    expect(useSceneIndexStore.getState().status).toBe('stale');
    unmount();
  });

  it('TC-09: the project becoming null resets the index to null', async () => {
    useProjectStore.getState().initProject(makeProject('proj-a', [MAIN_FILE, CHAPTER_FILE]));
    const { unmount } = mountPipeline();
    await waitFor(() => {
      expect(useSceneIndexStore.getState().status).toBe('ready');
    });
    expect(useSceneIndexStore.getState().index).not.toBeNull();

    act(() => {
      useProjectStore.setState({ project: null });
    });

    expect(useSceneIndexStore.getState().index).toBeNull();
    expect(useSceneIndexStore.getState().status).toBe('stale');
    unmount();
  });
});
