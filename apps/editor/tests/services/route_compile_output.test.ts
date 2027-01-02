// apps/editor/tests/services/route_compile_output.test.ts
// Task: docs/tasks/TASK-route-map-elk-layout.md, Phase 1. TC-11 (AC-11): the compile output, sync
// and worker, carries routeMap only; the layout is no longer part of a compile.
// TC-27, TC-28 (TASK-route-map-ui, AC-07a: entryScene) and TC-29b (AC-07b: a throw while building
// the route map must not break the compile) keep their IDs.
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import type { Instruction, RouteMap, RouteMapNode, ScriptFile } from '@vn-engine/shared-types';
import { buildRouteMap } from '@vn-engine/dsl-compiler';
import { CompilerService, type CompileOutput } from '../../src/core/services/compilerService';
import type {
  CompilerWorkerRequest,
  CompilerWorkerResponse,
} from '../../src/core/services/compiler.worker';
import { layoutRouteMap } from '../../src/core/services/routeLayout';

// Both stay real: TC-29b makes one buildRouteMap call throw, TC-11 checks layoutRouteMap is not called.
vi.mock('@vn-engine/dsl-compiler', async importOriginal => {
  const actual = await importOriginal<typeof import('@vn-engine/dsl-compiler')>();
  return { ...actual, buildRouteMap: vi.fn(actual.buildRouteMap) };
});
vi.mock('../../src/core/services/routeLayout', async importOriginal => {
  const actual = await importOriginal<typeof import('../../src/core/services/routeLayout')>();
  return { ...actual, layoutRouteMap: vi.fn(actual.layoutRouteMap) };
});

// ---------------------------------------------------------------------------
// Fixtures: two real .vns files that compile without errors.
// main.vns:     start -> goto middle, middle ends.
// chapter2.vns: chap_a (first scene of the file), chap_b.
// ---------------------------------------------------------------------------

const MAIN_LINES = ['scene start {', '  "Hello."', '  goto middle', '}', ''];
const MIDDLE_LINES = ['scene middle {', '  "In the middle."', '  end', '}', ''];
const CHAPTER2_CONTENT = [
  'scene chap_a {',
  '  "Chapter two begins."',
  '  end',
  '}',
  '',
  'scene chap_b {',
  '  "Chapter two, part b."',
  '  end',
  '}',
  '',
].join('\n');

function scriptFile(id: string, name: string, content: string, order: number): ScriptFile {
  return { id, name, content, order, version: 1 };
}

function buildFiles(mainContent: string): ScriptFile[] {
  return [
    scriptFile('file-main', 'main.vns', mainContent, 0),
    scriptFile('file-ch2', 'chapter2.vns', CHAPTER2_CONTENT, 1),
  ];
}

/** Base project: start -> goto middle. */
const BASE_FILES = buildFiles([...MAIN_LINES, ...MIDDLE_LINES].join('\n'));

/** Same structure, one extra dialogue line in `start`: scene `middle` moves down one line. */
const EXTRA_LINE_FILES = buildFiles(
  [
    'scene start {',
    '  "Hello."',
    '  "One more line of dialogue."',
    '  goto middle',
    '}',
    '',
    ...MIDDLE_LINES,
  ].join('\n'),
);

/** New structure: `middle` gains a goto to chap_a (new edge). */
const EXTRA_GOTO_FILES = buildFiles(
  [...MAIN_LINES, 'scene middle {', '  "In the middle."', '  goto chap_a', '}', ''].join('\n'),
);

const BROKEN_FILES: ScriptFile[] = [
  scriptFile('file-main', 'main.vns', ['scene start {', '  show', ''].join('\n'), 0),
];

function nodeNamed(map: RouteMap | undefined, name: string): RouteMapNode {
  const node = map?.nodes.find(n => n.name === name);
  if (!node) throw new Error(`route map node not found: ${name}`);
  return node;
}

function expectSuccess(output: { success: boolean; bytecode?: Instruction[] }): Instruction[] {
  expect(output.success).toBe(true);
  const program = output.bytecode;
  if (!program) throw new Error('expected bytecode from a successful compile');
  return program;
}

// ===========================================================================
// TC-11, TC-27: CompilerService, sync path and worker path.
// ===========================================================================
describe('TC-11, TC-27: CompilerService puts routeMap, without a layout, in CompileOutput', () => {
  beforeEach(() => {
    vi.mocked(layoutRouteMap).mockClear();
  });

  describe('sync path (forceSync)', () => {
    it('TC-11: a successful compile has routeMap built from its bytecode, no routeLayout, and lays nothing out', async () => {
      const service = new CompilerService();
      const output = await service.compile(BASE_FILES, { forceSync: true });
      const program = expectSuccess(output);

      expect(output.routeMap).toBeDefined();
      // No entryScene given -> first SCENE is the entry.
      expect(output.routeMap).toEqual(buildRouteMap(program, { entryScene: 'start' }));
      expect(output.routeMap?.entryScene).toBe('start');
      expect(output).not.toHaveProperty('routeLayout');
      expect(layoutRouteMap).not.toHaveBeenCalled();
    });

    it('TC-11: every recompile carries the new lines and edges, still without a layout', async () => {
      const service = new CompilerService();
      const first = await service.compile(BASE_FILES, { forceSync: true });
      expectSuccess(first);

      const moved = await service.compile(EXTRA_LINE_FILES, { forceSync: true });
      expectSuccess(moved);
      expect(nodeNamed(moved.routeMap, 'middle').line).toBe(
        nodeNamed(first.routeMap, 'middle').line + 1,
      );
      expect(moved).not.toHaveProperty('routeLayout');

      const rewired = await service.compile(EXTRA_GOTO_FILES, { forceSync: true });
      expectSuccess(rewired);
      expect(rewired.routeMap?.edges.some(e => e.from === 'middle' && e.to === 'chap_a')).toBe(
        true,
      );
      expect(rewired).not.toHaveProperty('routeLayout');
      expect(layoutRouteMap).not.toHaveBeenCalled();
    });

    it('TC-27: entryScene given as a scene name is the route map entry', async () => {
      const service = new CompilerService();
      const output = await service.compile(BASE_FILES, { forceSync: true, entryScene: 'middle' });
      const program = expectSuccess(output);

      expect(output.routeMap?.entryScene).toBe('middle');
      expect(nodeNamed(output.routeMap, 'middle').isEntry).toBe(true);
      expect(nodeNamed(output.routeMap, 'start').isEntry).toBe(false);
      expect(output.routeMap).toEqual(buildRouteMap(program, { entryScene: 'middle' }));
    });

    it.each(['chapter2.vns', 'chapter2'])(
      'TC-27: entryScene given as a file name (%s) resolves to the first scene of that file',
      async entryScene => {
        const service = new CompilerService();
        const output = await service.compile(BASE_FILES, { forceSync: true, entryScene });
        expectSuccess(output);

        expect(output.routeMap?.entryScene).toBe('chap_a');
        expect(nodeNamed(output.routeMap, 'chap_a').isEntry).toBe(true);
      },
    );

    it('TC-27: an entryScene that resolves to nothing falls back to the first SCENE', async () => {
      const service = new CompilerService();
      const output = await service.compile(BASE_FILES, {
        forceSync: true,
        entryScene: 'no_such_scene',
      });
      expectSuccess(output);

      expect(output.routeMap).toBeDefined();
      expect(output.routeMap?.entryScene).toBe('start');
    });

    it('TC-27: a failed compile after a successful one has neither routeMap nor routeLayout', async () => {
      const service = new CompilerService();
      const ok = await service.compile(BASE_FILES, { forceSync: true });
      expectSuccess(ok);
      expect(ok.routeMap).toBeDefined();

      const failed = await service.compile(BROKEN_FILES, { forceSync: true });
      expect(failed.success).toBe(false);
      expect(failed.bytecode).toBeUndefined();
      expect(failed).not.toHaveProperty('routeMap');
      expect(failed).not.toHaveProperty('routeLayout');
    });
  });

  describe('worker path (fake Worker)', () => {
    class MockWorker {
      public onmessage: ((e: MessageEvent) => void) | null = null;
      public onerror: ((e: ErrorEvent | unknown) => void) | null = null;
      public postMessage = vi.fn();
      public terminate = vi.fn();
    }

    let mockWorker: MockWorker;
    let workerFactory: () => Worker;

    beforeEach(() => {
      vi.useRealTimers();
      mockWorker = new MockWorker();
      workerFactory = () => mockWorker as unknown as Worker;
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    const fakeRouteMap: RouteMap = {
      entryScene: 'chap_a',
      nodes: [
        {
          name: 'chap_a',
          displayName: 'chap_a',
          fileId: 'file-ch2',
          line: 1,
          sceneIndex: 0,
          isEntry: true,
          hasEnd: true,
          reachable: true,
        },
      ],
      edges: [],
    };
    it('TC-27: compileWithWorker sends the raw entryScene in request.options', async () => {
      const service = new CompilerService(workerFactory);
      void service.compile(BASE_FILES, { entryScene: 'chapter2.vns' });

      expect(mockWorker.postMessage).toHaveBeenCalledTimes(1);
      const request = mockWorker.postMessage.mock.calls[0]?.[0] as CompilerWorkerRequest;
      expect(request.files).toBe(BASE_FILES);
      expect(request.options?.entryScene).toBe('chapter2.vns');
    });

    it('TC-11: routeMap from the worker response reaches CompileOutput, with no layout added', async () => {
      const service = new CompilerService(workerFactory);
      const promise = service.compile(BASE_FILES, { entryScene: 'chapter2.vns' });
      const request = mockWorker.postMessage.mock.calls[0]?.[0] as CompilerWorkerRequest;

      const response: CompilerWorkerResponse = {
        requestId: request.requestId,
        success: true,
        bytecode: [{ type: 'SCENE', name: 'chap_a' } as unknown as Instruction],
        diagnostics: [],
        routeMap: fakeRouteMap,
      };
      mockWorker.onmessage?.({ data: response } as MessageEvent);

      const output: CompileOutput = await promise;
      expect(output.success).toBe(true);
      expect(output.routeMap).toBe(fakeRouteMap);
      expect(output).not.toHaveProperty('routeLayout');
      expect(layoutRouteMap).not.toHaveBeenCalled();
    });
  });
});

// ===========================================================================
// compiler.worker.ts harness: the module registers self.onmessage on import.
// ===========================================================================
let workerMessageHandler: ((event: MessageEvent<CompilerWorkerRequest>) => void) | null = null;
let postedResponses: CompilerWorkerResponse[] = [];
let workerLoaded = false;

async function loadCompilerWorker(): Promise<void> {
  if (workerLoaded) return;
  const g = globalThis as unknown as { self?: Record<string, unknown> };
  if (typeof g.self === 'undefined') {
    g.self = globalThis as unknown as Record<string, unknown>;
  }
  const fakeSelf = g.self as Record<string, unknown>;

  fakeSelf.postMessage = (response: CompilerWorkerResponse) => {
    postedResponses.push(response);
  };

  Object.defineProperty(fakeSelf, 'onmessage', {
    configurable: true,
    enumerable: true,
    set(handler: (event: MessageEvent<CompilerWorkerRequest>) => void) {
      workerMessageHandler = handler;
    },
    get() {
      return workerMessageHandler;
    },
  });

  await import('../../src/core/services/compiler.worker');
  workerLoaded = true;
}

function sendWorkerRequest(request: CompilerWorkerRequest): CompilerWorkerResponse {
  if (!workerMessageHandler) {
    throw new Error('Worker onmessage handler is not registered');
  }
  postedResponses = [];
  workerMessageHandler({ data: request } as MessageEvent<CompilerWorkerRequest>);
  const response = postedResponses[postedResponses.length - 1];
  if (!response) {
    throw new Error('Worker did not call self.postMessage with any response');
  }
  return response;
}

// ===========================================================================
// TC-11, TC-28: compiler.worker.ts (self.onmessage with a fake event).
// ===========================================================================
describe('TC-11, TC-28: compiler.worker puts routeMap, without a layout, in its response', () => {
  beforeAll(loadCompilerWorker);

  beforeEach(() => {
    vi.mocked(layoutRouteMap).mockClear();
  });

  afterEach(() => {
    postedResponses = [];
  });

  it('TC-11: a successful response has routeMap (entry resolved from a file name), no routeLayout, and lays nothing out', () => {
    const response = sendWorkerRequest({
      requestId: 2801,
      files: BASE_FILES,
      options: { entryScene: 'chapter2.vns' },
    });
    const program = expectSuccess(response);

    expect(response.routeMap).toBeDefined();
    expect(response.routeMap?.entryScene).toBe('chap_a');
    expect(response.routeMap).toEqual(buildRouteMap(program, { entryScene: 'chap_a' }));
    expect(response).not.toHaveProperty('routeLayout');
    expect(layoutRouteMap).not.toHaveBeenCalled();
  });

  it('TC-28: with no entryScene the worker route map starts at the first SCENE', () => {
    const response = sendWorkerRequest({ requestId: 2802, files: BASE_FILES });
    expectSuccess(response);

    expect(response.routeMap).toBeDefined();
    expect(response.routeMap?.entryScene).toBe('start');
  });

  it('TC-28: a failed compile response has neither routeMap nor routeLayout', () => {
    const ok = sendWorkerRequest({ requestId: 2805, files: BASE_FILES });
    expectSuccess(ok);
    expect(ok.routeMap).toBeDefined();

    const failed = sendWorkerRequest({ requestId: 2806, files: BROKEN_FILES });
    expect(failed.success).toBe(false);
    expect(failed.bytecode).toBeUndefined();
    expect(failed).not.toHaveProperty('routeMap');
    expect(failed).not.toHaveProperty('routeLayout');
  });
});

// ===========================================================================
// TC-11, TC-29b: a throw from buildRouteMap does not break the compile (AC-07b).
// ===========================================================================
describe('TC-29b: a route map failure keeps the compile successful', () => {
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

  beforeAll(loadCompilerWorker);

  beforeEach(() => {
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    consoleErrorSpy.mockRestore();
    vi.mocked(buildRouteMap).mockClear();
    postedResponses = [];
  });

  function throwOnceFromBuildRouteMap(): void {
    vi.mocked(buildRouteMap).mockImplementationOnce(() => {
      throw new Error('buildRouteMap exploded');
    });
  }

  function expectRouteMapErrorLogged(): void {
    const logged = consoleErrorSpy.mock.calls.some(args =>
      args.some(arg => typeof arg === 'string' && arg.includes('[route map]')),
    );
    expect(logged).toBe(true);
  }

  function expectCompileWithoutRoute(output: CompileOutput | CompilerWorkerResponse): void {
    const program = expectSuccess(output);
    expect(program.length).toBeGreaterThan(0);
    expect(Array.isArray(output.diagnostics)).toBe(true);
    expect(output.sceneIndex).toBeDefined();
    expect(output).not.toHaveProperty('routeMap');
    expect(output).not.toHaveProperty('routeLayout');
  }

  describe('sync path (forceSync)', () => {
    it('TC-11, TC-29b: buildRouteMap throws: success with bytecode and diagnostics, no routeMap, error logged', async () => {
      const service = new CompilerService();
      const first = await service.compile(BASE_FILES, { forceSync: true });
      expectSuccess(first);

      throwOnceFromBuildRouteMap();
      const failed = await service.compile(EXTRA_GOTO_FILES, { forceSync: true });
      expectCompileWithoutRoute(failed);
      expectRouteMapErrorLogged();

      // The failure does not stick: the next compile has its route map again.
      const next = await service.compile(EXTRA_LINE_FILES, { forceSync: true });
      expectSuccess(next);
      expect(next.routeMap?.entryScene).toBe('start');
    });
  });

  describe('worker path (compiler.worker.ts)', () => {
    it('TC-11, TC-29b: buildRouteMap throws: the worker responds success with bytecode and diagnostics, no routeMap', () => {
      const first = sendWorkerRequest({
        requestId: 2901,
        files: BASE_FILES,
        options: { entryScene: 'start' },
      });
      expectSuccess(first);

      throwOnceFromBuildRouteMap();
      const failed = sendWorkerRequest({
        requestId: 2902,
        files: EXTRA_GOTO_FILES,
        options: { entryScene: 'start' },
      });
      expectCompileWithoutRoute(failed);
      expectRouteMapErrorLogged();

      // The failure does not stick: the next compile has its route map again.
      const next = sendWorkerRequest({
        requestId: 2903,
        files: EXTRA_LINE_FILES,
        options: { entryScene: 'start' },
      });
      expectSuccess(next);
      expect(next.routeMap?.entryScene).toBe('start');
    });
  });
});

// ===========================================================================
// TASK-beginner-usability, TC-15 (AC-12): entry given as a file name whose first scene name
// starts with a digit. The entry file is not the first file of the project.
// ===========================================================================
describe('TASK-beginner-usability TC-15: a file entry whose first scene starts with a digit', () => {
  function filesStartingWith(...header: string[]): ScriptFile[] {
    return [
      scriptFile('file-helpers', 'helpers.vns', 'scene greet {\n  "hi"\n  end\n}\n', 0),
      scriptFile(
        'file-main',
        'main.vns',
        [...header, '  goto later', '}', '', 'scene later {', '  end', '}', ''].join('\n'),
        1,
      ),
    ];
  }

  it.each([
    ['1_intro', ['scene 1_intro {']],
    ['2', ['scene 2 {']],
    ['opening', ['# scene old {', 'scene opening {']],
  ])(
    'TC-15: main.vns starting with scene %s is the route map entry, and only the helper scene is unreachable',
    async (expected, header) => {
      const output = await new CompilerService().compile(filesStartingWith(...header), {
        forceSync: true,
        entryScene: 'main.vns',
      });
      expectSuccess(output);

      expect(output.routeMap?.entryScene).toBe(expected);
      expect(nodeNamed(output.routeMap, expected).isEntry).toBe(true);
      expect(
        output.diagnostics
          .filter(diag => diag.code === 'W_SCENE_UNREACHABLE')
          .map(diag => diag.message),
      ).toEqual([
        `Scene 'greet' is never reached from '${expected}'. Add a 'goto', 'choice' or 'call' that leads to it.`,
      ]);
    },
  );
});
