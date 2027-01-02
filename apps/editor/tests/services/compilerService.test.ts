import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { ScriptFile, Instruction } from '@vn-engine/shared-types';
import { CompilerService } from '../../src/core/services/compilerService';
import type { CompilerWorkerRequest } from '../../src/core/services/compiler.worker';

class MockWorker {
  public onmessage: ((e: MessageEvent) => void) | null = null;
  public onerror: ((e: ErrorEvent | unknown) => void) | null = null;
  public postMessage = vi.fn();
  public terminate = vi.fn();
}

describe('CompilerService (Phase 2)', () => {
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

  const validFiles: ScriptFile[] = [
    {
      id: 'file-1',
      name: 'main.vns',
      content: 'scene start {\n  "Hello world!"\n}\n',
      order: 1,
      version: 1,
    },
  ];

  const syntaxErrorFiles: ScriptFile[] = [
    {
      id: 'file-err',
      name: 'broken.vns',
      content: 'scene start\n  say unclosed string without quote\n',
      order: 1,
      version: 1,
    },
  ];

  describe('Happy Path: Synchronous Fallback & Sequential Requests', () => {
    it('compiles valid script synchronously when forceSync is true', async () => {
      const service = new CompilerService();
      const output = await service.compile(validFiles, { forceSync: true });

      expect(output.success).toBe(true);
      expect(output.requestId).toBeGreaterThan(0);
      expect(Array.isArray(output.bytecode)).toBe(true);
      expect(output.bytecode!.length).toBeGreaterThan(0);
      expect(output.diagnostics).toEqual([]);
    });

    it('increments requestId monotonically across multiple compile calls', async () => {
      const service = new CompilerService();

      const out1 = await service.compile(validFiles, { forceSync: true });
      expect(out1.requestId).toBe(1);
      expect(service.getLatestRequestId()).toBe(1);

      const out2 = await service.compile(validFiles, { forceSync: true });
      expect(out2.requestId).toBe(2);
      expect(service.getLatestRequestId()).toBe(2);

      const out3 = await service.compile(validFiles, { forceSync: true });
      expect(out3.requestId).toBe(3);
      expect(service.getLatestRequestId()).toBe(3);
    });
  });

  describe('Stale Job Dropping & Sequence Tracking', () => {
    it('drops/discards stale worker responses when requestId is older than latestRequestId', async () => {
      const service = new CompilerService(workerFactory);

      // Trigger compile #1
      void service.compile(validFiles);
      expect(service.getLatestRequestId()).toBe(1);

      // Trigger compile #2 before worker responds to #1
      const promise2 = service.compile(validFiles);
      expect(service.getLatestRequestId()).toBe(2);

      // Worker responds to request #1 (stale)
      mockWorker.onmessage?.({
        data: {
          requestId: 1,
          success: true,
          bytecode: [{ opcode: 'PUSH', args: [1] } as unknown as Instruction],
          diagnostics: [],
        },
      } as MessageEvent);

      // Worker responds to request #2 (latest)
      mockWorker.onmessage?.({
        data: {
          requestId: 2,
          success: true,
          bytecode: [{ opcode: 'PUSH', args: [2] } as unknown as Instruction],
          diagnostics: [],
        },
      } as MessageEvent);

      const res2 = await promise2;
      expect(res2.requestId).toBe(2);
      expect(res2.bytecode).toEqual([{ opcode: 'PUSH', args: [2] }]);
    });
  });

  describe('Asset references in CompileOutput (TASK-asset-identity B1)', () => {
    it('TC-30 (service): worker branch forwards assetReferences and no reconciliationDiagnostics', async () => {
      const service = new CompilerService(workerFactory);
      const promise = service.compile(validFiles);

      const assetReferences = [
        {
          assetId: 'bg_room',
          kind: 'background' as const,
          loc: { fileId: 'file-1', line: 2, col: 14, endLine: 2, endCol: 21 },
        },
      ];
      mockWorker.onmessage?.({
        data: {
          requestId: 1,
          success: true,
          bytecode: [{ opcode: 'PUSH', args: [1] } as unknown as Instruction],
          diagnostics: [],
          assetReferences,
        },
      } as MessageEvent);

      const output = await promise;
      expect(output.assetReferences).toEqual(assetReferences);
      expect(output).not.toHaveProperty('reconciliationDiagnostics');
    });
  });

  describe('TASK-beginner-usability TC-12: missing asset wording (AC-10)', () => {
    it.each([
      ['background hall', 'hall', 'background', 'background'],
      ['show alice.happy', 'alice.happy', 'show', 'sprite'],
      ['hide alice', 'alice', 'hide', 'sprite'],
      ['inspect clue { "A clue." }', 'clue', 'inspect', undefined],
      ['play music bai_1', 'bai_1', 'play music', 'bgm'],
      ['play sound knock', 'knock', 'play sound', 'sfx'],
      ['play voice line_1', 'line_1', 'play voice', 'voice'],
      ['play mua bai_1', 'bai_1', 'play mua', undefined],
      ['play music known intro: lead', 'lead', 'intro', 'bgm'],
    ])(
      'TC-12: %s names the command the author wrote, and Quick Fix opens the same kind',
      async (statement, assetId, shown, category) => {
        const files: ScriptFile[] = [
          {
            id: 'file-1',
            name: 'main.vns',
            content: `scene start {\n  ${statement}\n  end\n}\n`,
            order: 0,
            version: 1,
          },
        ];
        const output = await new CompilerService().compile(files, {
          forceSync: true,
          assets: [{ id: 'known', category: 'bgm' }],
        });

        expect(output.success).toBe(true);
        const missing = output.diagnostics.filter(d => d.code === 'W_ASSET_MISSING');
        expect(missing).toHaveLength(1);
        expect(missing[0]?.message).toBe(`Missing asset '${assetId}' for '${shown}'.`);
        expect(missing[0]?.quickFix).toEqual({
          type: 'create_asset',
          targetId: assetId,
          ...(category ? { prefillData: { category } } : {}),
        });
      },
    );
  });

  describe('Syntax Error Diagnostics', () => {
    it('returns success: false with compiler diagnostics when script has syntax errors', async () => {
      const service = new CompilerService();
      const output = await service.compile(syntaxErrorFiles, { forceSync: true });

      expect(output.success).toBe(false);
      expect(output.diagnostics.length).toBeGreaterThan(0);

      const errorDiag = output.diagnostics[0]!;
      expect(errorDiag).toBeDefined();
      expect(errorDiag.category).toBe('compiler');
      expect(errorDiag.severity).toBe('error');
      expect(errorDiag.fileId).toBe('file-err');
      expect(typeof errorDiag.line).toBe('number');
      expect(typeof errorDiag.col).toBe('number');
      expect(typeof errorDiag.message).toBe('string');
    });
  });

  describe('Watchdog & Error Recovery', () => {
    it('terminates hanging worker and generates diagnostic after 2000ms watchdog timeout', async () => {
      vi.useFakeTimers();

      const workers: MockWorker[] = [];
      const testWorkerFactory = () => {
        const w = new MockWorker();
        workers.push(w);
        return w as unknown as Worker;
      };

      const service = new CompilerService(testWorkerFactory);

      // Warm up the worker with a normal first compilation
      const warmupPromise = service.compile(validFiles);
      expect(workers.length).toBe(1);
      const firstWorker = workers[0]!;
      firstWorker.onmessage?.({
        data: {
          requestId: 1,
          success: true,
          bytecode: [{ opcode: 'PUSH', args: [1] } as unknown as Instruction],
          diagnostics: [],
        },
      } as MessageEvent);
      await warmupPromise;

      const compilePromise = service.compile(validFiles);

      // Fast forward past 2000ms timeout
      vi.advanceTimersByTime(2100);

      const output = await compilePromise;

      expect(firstWorker.terminate).toHaveBeenCalled();
      expect(output.success).toBe(false);
      expect(output.diagnostics.length).toBeGreaterThan(0);
      expect(output.diagnostics[0]!.severity).toBe('error');
      expect(output.diagnostics[0]!.message.toLowerCase()).toContain('timeout');
      expect(output.diagnostics[0]!.message).toContain('2000ms');
    });

    it('WD-01: uses 10000ms watchdog timeout for first compilation on a newly created worker', async () => {
      vi.useFakeTimers();

      const workers: MockWorker[] = [];
      const testWorkerFactory = () => {
        const w = new MockWorker();
        workers.push(w);
        return w as unknown as Worker;
      };

      const service = new CompilerService(testWorkerFactory);
      const compilePromise = service.compile(validFiles);

      expect(workers.length).toBe(1);
      const firstWorker = workers[0]!;

      let resolved = false;
      void compilePromise.then(() => {
        resolved = true;
      });

      vi.advanceTimersByTime(2500);
      await Promise.resolve();
      expect(resolved).toBe(false);
      expect(firstWorker.terminate).not.toHaveBeenCalled();

      vi.advanceTimersByTime(7600);
      const output = await compilePromise;

      expect(resolved).toBe(true);
      expect(firstWorker.terminate).toHaveBeenCalledTimes(1);
      expect(output.success).toBe(false);
      expect(output.diagnostics.length).toBeGreaterThan(0);
      expect(output.diagnostics[0]!.message).toContain('10000ms');
    });

    it('WD-02: uses 2000ms watchdog timeout on subsequent compilations after worker responds normally', async () => {
      vi.useFakeTimers();

      const workers: MockWorker[] = [];
      const testWorkerFactory = () => {
        const w = new MockWorker();
        workers.push(w);
        return w as unknown as Worker;
      };

      const service = new CompilerService(testWorkerFactory);

      const firstPromise = service.compile(validFiles);
      expect(workers.length).toBe(1);
      const firstWorker = workers[0]!;
      firstWorker.onmessage?.({
        data: {
          requestId: 1,
          success: true,
          bytecode: [{ opcode: 'PUSH', args: [1] } as unknown as Instruction],
          diagnostics: [],
        },
      } as MessageEvent);
      const firstOutput = await firstPromise;
      expect(firstOutput.success).toBe(true);

      const secondPromise = service.compile(validFiles);
      let secondResolved = false;
      void secondPromise.then(() => {
        secondResolved = true;
      });

      await vi.advanceTimersByTimeAsync(2100);
      expect(secondResolved).toBe(true);

      const secondOutput = await secondPromise;
      expect(workers.length).toBe(1);
      expect(firstWorker.terminate).toHaveBeenCalledTimes(1);
      expect(secondOutput.success).toBe(false);
      expect(secondOutput.diagnostics.length).toBeGreaterThan(0);
      expect(secondOutput.diagnostics[0]!.message).toContain('2000ms');
    });

    it('WD-03: spawns a new worker with 10000ms limit after watchdog terminates previous worker', async () => {
      vi.useFakeTimers();

      const workers: MockWorker[] = [];
      const testWorkerFactory = vi.fn(() => {
        const w = new MockWorker();
        workers.push(w);
        return w as unknown as Worker;
      });

      const service = new CompilerService(testWorkerFactory);

      // 1st compile succeeds normally
      const firstPromise = service.compile(validFiles);
      expect(testWorkerFactory).toHaveBeenCalledTimes(1);
      workers[0]!.onmessage?.({
        data: {
          requestId: 1,
          success: true,
          bytecode: [{ opcode: 'PUSH', args: [1] } as unknown as Instruction],
          diagnostics: [],
        },
      } as MessageEvent);
      await firstPromise;

      // 2nd compile hangs and triggers 2000ms watchdog termination
      const secondPromise = service.compile(validFiles);
      vi.advanceTimersByTime(2000);
      const secondOutput = await secondPromise;
      expect(secondOutput.success).toBe(false);
      expect(workers[0]!.terminate).toHaveBeenCalledTimes(1);

      // 3rd compile creates a fresh worker and gets 10000ms cold-start limit again
      const thirdPromise = service.compile(validFiles);
      expect(testWorkerFactory).toHaveBeenCalledTimes(2);
      expect(workers.length).toBe(2);
      const secondWorker = workers[1]!;

      let thirdResolved = false;
      void thirdPromise.then(() => {
        thirdResolved = true;
      });

      vi.advanceTimersByTime(2500);
      await Promise.resolve();
      expect(thirdResolved).toBe(false);
      expect(secondWorker.terminate).not.toHaveBeenCalled();

      vi.advanceTimersByTime(7600);
      const thirdOutput = await thirdPromise;

      expect(thirdResolved).toBe(true);
      expect(secondWorker.terminate).toHaveBeenCalledTimes(1);
      expect(thirdOutput.success).toBe(false);
      expect(thirdOutput.diagnostics.length).toBeGreaterThan(0);
      expect(thirdOutput.diagnostics[0]!.message).toContain('10000ms');
    });

    it('recovers when worker triggers onerror event', async () => {
      const service = new CompilerService(workerFactory);
      const compilePromise = service.compile(validFiles);

      // Simulate worker crash / error
      const errorEvent =
        typeof ErrorEvent !== 'undefined'
          ? new ErrorEvent('error', { message: 'Worker script crash' })
          : { message: 'Worker script crash' };
      mockWorker.onerror?.(errorEvent);

      const output = await compilePromise;
      expect(mockWorker.terminate).toHaveBeenCalled();
      expect(output.success).toBe(false);
      expect(output.diagnostics.some(d => d.severity === 'error')).toBe(true);
    });

    it('cleans up worker when terminate() is invoked', () => {
      const service = new CompilerService(workerFactory);
      service.compile(validFiles);
      service.terminate();

      expect(mockWorker.terminate).toHaveBeenCalled();
    });
  });

  // Task: docs/tasks/TASK-scene-endings.md, Phase 1.
  describe('Scene ending warnings, sync branch (TASK-scene-endings)', () => {
    function scriptFiles(
      files: Array<{ id: string; name: string; content: string }>,
    ): ScriptFile[] {
      return files.map((f, order) => ({ ...f, order, version: 1 }));
    }

    it('TC-14: maps both new codes to warnings with a location and no quick fix', async () => {
      const files = scriptFiles([
        {
          id: 'file-one',
          name: 'one.vns',
          content: 'scene a {\n  "a"\n}\nscene b {\n  "b"\n  end\n}\n',
        },
        {
          id: 'file-two',
          name: 'two.vns',
          content: '\nscene hub {\n  choice {\n    "B": call b\n  }\n}\n',
        },
      ]);

      const output = await new CompilerService().compile(files, { forceSync: true });

      expect(output.success).toBe(true);
      expect(output.bytecode).toBeDefined();
      expect(output.diagnostics).toHaveLength(3);
      expect(output.diagnostics[0]).toMatchObject({
        category: 'compiler',
        severity: 'warning',
        code: 'W_SCENE_RUNS_ON',
        message:
          "Scene 'a' continues into 'b', which is also reached by a choice. Add 'goto' or 'end' at the end of 'a'.",
        fileId: 'file-one',
        line: 1,
        col: 7,
        endLine: 1,
        endCol: 8,
      });
      expect(output.diagnostics[1]).toMatchObject({
        category: 'compiler',
        severity: 'warning',
        code: 'W_SCENE_ENDS_AT_FILE_END',
        message:
          "The story ends after 'hub', the last scene in this file. Add 'goto' to continue in another scene, or 'end' to finish.",
        fileId: 'file-two',
        line: 2,
        col: 7,
        endLine: 2,
        endCol: 10,
      });
      // Nothing leads to `hub` (TASK-unreachable-scene-warning).
      expect(output.diagnostics[2]).toMatchObject({
        severity: 'warning',
        code: 'W_SCENE_UNREACHABLE',
        fileId: 'file-two',
        line: 2,
      });
      for (const diag of output.diagnostics) {
        expect(diag).not.toHaveProperty('quickFix');
      }
    });

    it('TC-14b: resolves the project entry, so a helper file placed first is not reported (sync)', async () => {
      const files = scriptFiles([
        { id: 'file-helpers', name: 'helpers.vns', content: 'scene greet {\n  "hi"\n}\n' },
        {
          id: 'file-main',
          name: 'main.vns',
          content: 'scene start {\n  call greet\n  end\n}\n',
        },
      ]);
      const compileWithEntry = async (entryScene?: string) => {
        const output = await new CompilerService().compile(files, { forceSync: true, entryScene });
        expect(output.success).toBe(true);
        return output.diagnostics.map(d => ({ code: d.code, fileId: d.fileId, line: d.line }));
      };
      // With `greet` as the entry, nothing leads to `start` (TASK-unreachable-scene-warning).
      const greetReported = [
        { code: 'W_SCENE_ENDS_AT_FILE_END', fileId: 'file-helpers', line: 1 },
        { code: 'W_SCENE_UNREACHABLE', fileId: 'file-main', line: 1 },
      ];

      // Controls: when `greet` is the entry (chosen, or by default as the first scene) it is reported.
      expect(await compileWithEntry('helpers.vns')).toEqual(greetReported);
      expect(await compileWithEntry(undefined)).toEqual(greetReported);
      expect(await compileWithEntry('main.vns')).toEqual([]);
    });
  });

  // Task: docs/tasks/TASK-scene-endings.md, Phase 3.
  describe('requireExplicitSceneEndings (TASK-scene-endings)', () => {
    const files: ScriptFile[] = [
      {
        id: 'file-helpers',
        name: 'helpers.vns',
        content: 'scene greet {\n  background bg_room\n  "hi"\n}\n',
        order: 0,
        version: 1,
      },
      {
        id: 'file-main',
        name: 'main.vns',
        content: 'scene start {\n  call greet\n  end\n}\n',
        order: 1,
        version: 1,
      },
    ];
    const options = {
      entryScene: 'main.vns',
      assets: [{ id: 'bg_room', category: 'background' as const }],
    };

    it('TC-23: the sync branch fails with an error, no bytecode and no route map, but keeps the indexes', async () => {
      const service = new CompilerService();
      // Control: with the option off the same files compile.
      const off = await service.compile(files, { ...options, forceSync: true });
      expect(off.success).toBe(true);
      expect(off.routeMap).toBeDefined();
      expect(off.diagnostics).toEqual([]);

      const on = await service.compile(files, {
        ...options,
        forceSync: true,
        requireExplicitSceneEndings: true,
      });

      expect(on.success).toBe(false);
      expect(on.bytecode).toBeUndefined();
      expect(on.routeMap).toBeUndefined();
      expect(on.sceneIndex?.scenes.map(s => s.name)).toEqual(['greet', 'start']);
      expect(on.sceneIndex).toEqual(off.sceneIndex);
      expect(on.assetReferences?.map(ref => ref.assetId)).toEqual(['bg_room']);
      expect(on.diagnostics).toHaveLength(1);
      expect(on.diagnostics[0]).toMatchObject({
        category: 'compiler',
        severity: 'error',
        code: 'E_SCENE_NO_ENDING',
        // `greet` is only called because the project entry is `main.vns`.
        message: "Scene 'greet' can finish without an ending. Add 'return' at the end.",
        fileId: 'file-helpers',
        line: 1,
        col: 7,
        endLine: 1,
        endCol: 12,
      });
      expect(on.diagnostics[0]).not.toHaveProperty('quickFix');
    });

    it('TC-23: the worker branch sends the option in a request that can be cloned', () => {
      const service = new CompilerService(workerFactory);
      const lastRequest = () =>
        mockWorker.postMessage.mock.lastCall?.[0] as CompilerWorkerRequest | undefined;

      void service.compile(files, { ...options, requireExplicitSceneEndings: true });
      const request = lastRequest();
      expect(request?.options).toMatchObject({ ...options, requireExplicitSceneEndings: true });
      expect(structuredClone(request)).toEqual(request);

      // Control: off does not leak the previous value.
      void service.compile(files, { ...options, requireExplicitSceneEndings: false });
      expect(lastRequest()?.options?.requireExplicitSceneEndings).not.toBe(true);
      void service.compile(files, options);
      expect(lastRequest()?.options?.requireExplicitSceneEndings).not.toBe(true);
      expect(mockWorker.postMessage).toHaveBeenCalledTimes(3);
      service.terminate();
    });
  });
});
