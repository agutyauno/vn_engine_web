// apps/editor/tests/services/compiler_worker_diagnostics.test.ts
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import type { ScriptFile, Instruction, EngineDiagnostic } from '@vn-engine/shared-types';
import { Compiler } from '@vn-engine/dsl-compiler';
import { CompilerService } from '../../src/core/services/compilerService';
import type {
  CompilerWorkerRequest,
  CompilerWorkerResponse,
} from '../../src/core/services/compiler.worker';

// Biến lưu trữ handler và danh sách phản hồi từ worker
let workerMessageHandler: ((event: MessageEvent<CompilerWorkerRequest>) => void) | null = null;
let postedResponses: CompilerWorkerResponse[] = [];

beforeAll(async () => {
  // Polyfill self và postMessage cho môi trường Node/JSDOM trước khi nạp worker
  if (typeof (globalThis as unknown as { self?: unknown }).self === 'undefined') {
    (globalThis as unknown as { self: unknown }).self = globalThis;
  }

  // Intercept self.postMessage
  (
    globalThis as unknown as { self: { postMessage: (data: CompilerWorkerResponse) => void } }
  ).self.postMessage = (response: CompilerWorkerResponse) => {
    postedResponses.push(response);
  };

  // Intercept setter của self.onmessage
  Object.defineProperty(
    (globalThis as unknown as { self: Record<string, unknown> }).self,
    'onmessage',
    {
      configurable: true,
      enumerable: true,
      set(handler: (event: MessageEvent<CompilerWorkerRequest>) => void) {
        workerMessageHandler = handler;
      },
      get() {
        return workerMessageHandler;
      },
    },
  );

  // Nạp module worker (sẽ thực thi câu lệnh gán self.onmessage = ...)
  await import('../../src/core/services/compiler.worker');
});

afterEach(() => {
  vi.restoreAllMocks();
  postedResponses = [];
});

/**
 * Tiện ích gửi request trực tiếp tới self.onmessage của compiler.worker
 */
function sendWorkerRequest(request: CompilerWorkerRequest): CompilerWorkerResponse {
  if (!workerMessageHandler) {
    throw new Error('Worker onmessage handler is not registered');
  }
  postedResponses = [];
  workerMessageHandler({ data: request } as MessageEvent<CompilerWorkerRequest>);
  if (postedResponses.length === 0) {
    throw new Error('Worker did not call self.postMessage with any response');
  }
  return postedResponses[postedResponses.length - 1]!;
}

describe('Compiler Worker Diagnostics & Audio Decoupling (TDD Phase 2)', () => {
  // =========================================================================
  // TC-WRK-SUCCESS-01: Missing Audio Emits Bytecode (Live Preview Available)
  // =========================================================================
  it('TC-WRK-SUCCESS-01: should return success: true and emit bytecode when script references missing audio', async () => {
    const files: ScriptFile[] = [
      {
        id: 'main.vns',
        name: 'main.vns',
        content: [
          'scene intro {',
          '  play music bgm_missing',
          '  "Xin chào thế giới visual novel!"',
          '}',
        ].join('\n'),
        order: 0,
        version: 1,
      },
    ];

    // 1. Kiểm tra qua luồng Compiler Worker
    const response = sendWorkerRequest({
      requestId: 101,
      files,
      options: {
        assets: [], // Dự án không có asset nào
      },
    });

    expect(response.requestId).toBe(101);
    expect(response.success).toBe(true);
    expect(response.bytecode).toBeDefined();
    expect(Array.isArray(response.bytecode)).toBe(true);
    expect(response.bytecode!.length).toBeGreaterThan(0);

    const playInstruction = response.bytecode!.find(
      inst =>
        inst.type === 'PLAY' && (inst as unknown as { assetId: string }).assetId === 'bgm_missing',
    );
    expect(playInstruction).toBeDefined();

    // Không có lỗi blocker nào khiến bytecode bị undefined
    const blockingErrors = response.diagnostics.filter(d => d.severity === 'error');
    expect(blockingErrors).toHaveLength(0);

    // 2. Kiểm tra qua CompilerService (đồng bộ kiến trúc)
    const compilerService = new CompilerService();
    const serviceOutput = await compilerService.compile(files, {
      assets: [],
      forceSync: true,
    });
    expect(serviceOutput.success).toBe(true);
    expect(serviceOutput.bytecode).toBeDefined();
    expect(serviceOutput.bytecode!.length).toBeGreaterThan(0);
    expect(serviceOutput.diagnostics.filter(d => d.severity === 'error')).toHaveLength(0);
  });

  // =========================================================================
  // TC-WRK-WARN-01: Worker Maps Compiler Warnings with severity: 'warning'
  // =========================================================================
  it('TC-WRK-WARN-01: should map compiler warnings to EngineDiagnostic with category compiler and severity warning on success', () => {
    const files: ScriptFile[] = [
      {
        id: 'main.vns',
        name: 'main.vns',
        content: 'scene intro {\n  "test"\n}',
        order: 0,
        version: 1,
      },
    ];

    // Giả lập Compiler trả về warnings cùng bytecode hợp lệ
    vi.spyOn(Compiler.prototype, 'compile').mockReturnValueOnce({
      success: true,
      program: [
        {
          type: 'DIALOGUE',
          character: 'narrator',
          text: 'test',
        } as Instruction,
      ],
      warnings: [
        {
          code: 'WARN_SYNTAX_DEPRECATED',
          message: 'Syntax feature is deprecated and may be removed in future versions',
          loc: { fileId: 'main.vns', line: 1, col: 7, endLine: 1, endCol: 12 },
          severity: 'warning',
        },
      ],
    });

    const response = sendWorkerRequest({
      requestId: 102,
      files,
    });

    expect(response.requestId).toBe(102);
    expect(response.success).toBe(true);
    expect(response.bytecode).toBeDefined();

    // [RED GATE ASSERTION]: Hiện tại compiler.worker.ts trả về cứng diagnostics: [] khi success: true!
    expect(response.diagnostics).not.toEqual([]);
    expect(response.diagnostics.length).toBeGreaterThan(0);

    const warningDiag = response.diagnostics.find(
      d => d.category === 'compiler' && d.severity === 'warning',
    );
    expect(warningDiag).toBeDefined();
    expect(warningDiag).toMatchObject({
      category: 'compiler',
      severity: 'warning',
      code: 'WARN_SYNTAX_DEPRECATED',
      message: 'Syntax feature is deprecated and may be removed in future versions',
      fileId: 'main.vns',
      line: 1,
      col: 7,
    });
  });

  // =========================================================================
  // TC-WRK-WARN-02: Worker Preserves Warnings on Failure (Edge Case)
  // =========================================================================
  it('TC-WRK-WARN-02: should preserve both errors and warnings in diagnostics when compilation fails', () => {
    const files: ScriptFile[] = [
      {
        id: 'main.vns',
        name: 'main.vns',
        content: 'broken script',
        order: 0,
        version: 1,
      },
    ];

    // Giả lập Compiler trả về cả errors và warnings khi thất bại
    vi.spyOn(Compiler.prototype, 'compile').mockReturnValueOnce({
      success: false,
      errors: [
        {
          code: 'ERR_SYNTAX_GENERIC',
          message: 'Syntax error encountered',
          loc: { fileId: 'main.vns', line: 1, col: 1, endLine: 1, endCol: 7 },
          severity: 'error',
        },
      ],
      warnings: [
        {
          code: 'WARN_UNUSED_VARIABLE',
          message: 'Variable declared but never referenced',
          loc: { fileId: 'main.vns', line: 1, col: 8, endLine: 1, endCol: 14 },
          severity: 'warning',
        },
      ],
    });

    const response = sendWorkerRequest({
      requestId: 103,
      files,
    });

    expect(response.requestId).toBe(103);
    expect(response.success).toBe(false);
    expect(response.bytecode).toBeUndefined();

    // [RED GATE ASSERTION]: Hiện tại compiler.worker.ts chỉ map result.errors, warnings bị nuốt mất!
    const errorDiag = response.diagnostics.find(d => d.severity === 'error');
    const warningDiag = response.diagnostics.find(d => d.severity === 'warning');

    expect(errorDiag).toBeDefined();
    expect(errorDiag).toMatchObject({
      category: 'compiler',
      severity: 'error',
      code: 'ERR_SYNTAX_GENERIC',
    });

    expect(warningDiag).toBeDefined();
    expect(warningDiag).toMatchObject({
      category: 'compiler',
      severity: 'warning',
      code: 'WARN_UNUSED_VARIABLE',
      message: 'Variable declared but never referenced',
    });
  });

  // =========================================================================
  // TC-WRK-SERVICE-WARN-01: CompilerService Sync Mode Warning Mapping
  // =========================================================================
  it('TC-WRK-SERVICE-WARN-01: CompilerService should map compiler warnings in CompileOutput when forceSync is true', async () => {
    const files: ScriptFile[] = [
      {
        id: 'main.vns',
        name: 'main.vns',
        content: 'scene intro {\n  "test"\n}',
        order: 0,
        version: 1,
      },
    ];

    vi.spyOn(Compiler.prototype, 'compile').mockReturnValueOnce({
      success: true,
      program: [
        {
          type: 'DIALOGUE',
          character: 'narrator',
          text: 'test',
        } as Instruction,
      ],
      warnings: [
        {
          code: 'WARN_SEMANTIC_STYLE',
          message: 'Code style recommendation',
          loc: { fileId: 'main.vns', line: 1, col: 1 },
          severity: 'warning',
        },
      ],
    });

    const compilerService = new CompilerService();
    const output = await compilerService.compile(files, { forceSync: true });

    expect(output.success).toBe(true);
    expect(output.bytecode).toBeDefined();

    // [RED GATE ASSERTION]: Hiện tại CompilerService.ts line 86 trả về diagnostics: []
    expect(output.diagnostics).not.toEqual([]);
    const warningDiag = output.diagnostics.find(
      d => d.category === 'compiler' && d.severity === 'warning',
    );
    expect(warningDiag).toBeDefined();
    expect(warningDiag).toMatchObject({
      category: 'compiler',
      severity: 'warning',
      code: 'WARN_SEMANTIC_STYLE',
      message: 'Code style recommendation',
    });
  });
});

// ===========================================================================
// TASK-asset-identity Pha B1: ánh xạ diagnostic dùng chung (compilerDiagnostics.ts)
// cho cả nhánh worker và nhánh sync của CompilerService (TC-30, phần service).
// ===========================================================================
describe('Asset diagnostics mapping, worker and sync branches (TC-30 service)', () => {
  type AssetList = NonNullable<NonNullable<CompilerWorkerRequest['options']>['assets']>;

  function mainFile(lines: string[]): ScriptFile[] {
    return [{ id: 'main.vns', name: 'main.vns', content: lines.join('\n'), order: 0, version: 1 }];
  }

  /** Chạy cùng đầu vào qua worker (`self.onmessage`) và qua `CompilerService` nhánh sync. */
  async function compileBothBranches(files: ScriptFile[], assets: AssetList) {
    const worker = sendWorkerRequest({ requestId: 501, files, options: { assets } });
    const sync = await new CompilerService().compile(files, { assets, forceSync: true });
    return { worker, sync };
  }

  /** Bỏ trường thay đổi theo lần chạy (`id`, `timestamp`) để so hai nhánh. */
  function stable(diags: EngineDiagnostic[]) {
    return diags.map(({ id: _id, timestamp: _ts, ...rest }) => rest);
  }

  function missingAt(diags: EngineDiagnostic[], line: number): EngineDiagnostic | undefined {
    return diags.find(d => d.code === 'W_ASSET_MISSING' && d.line === line);
  }

  it('TC-30 (service): `show bob.sad` with no assets yields W_ASSET_MISSING with a create_asset sprite quick-fix', async () => {
    const { worker, sync } = await compileBothBranches(
      mainFile(['scene intro {', '  show bob.sad', '  "Hello."', '}']),
      [],
    );

    for (const output of [worker, sync]) {
      const diag = missingAt(output.diagnostics, 2);
      expect(diag).toBeDefined();
      expect(diag?.severity).toBe('warning');
      expect(diag?.quickFix).toEqual({
        type: 'create_asset',
        targetId: 'bob.sad',
        prefillData: { category: 'sprite' },
      });
    }
    expect(stable(sync.diagnostics)).toEqual(stable(worker.diagnostics));
  });

  it('TC-30 (service): `play music rain` maps to category bgm', async () => {
    const { worker, sync } = await compileBothBranches(
      mainFile(['scene intro {', '  play music rain', '  "Hello."', '}']),
      [],
    );

    for (const output of [worker, sync]) {
      expect(missingAt(output.diagnostics, 2)?.quickFix).toEqual({
        type: 'create_asset',
        targetId: 'rain',
        prefillData: { category: 'bgm' },
      });
    }
    expect(stable(sync.diagnostics)).toEqual(stable(worker.diagnostics));
  });

  it('TC-30 (service): `inspect` (and `play` on another channel) create an asset without prefillData', async () => {
    const { worker, sync } = await compileBothBranches(
      mainFile([
        'scene intro {',
        '  inspect clue {',
        '    "A clue."',
        '  }',
        '  play bgs wind',
        '}',
      ]),
      [],
    );

    for (const output of [worker, sync]) {
      const inspectDiag = missingAt(output.diagnostics, 2);
      expect(inspectDiag?.quickFix?.type).toBe('create_asset');
      expect(inspectDiag?.quickFix?.targetId).toBe('clue');
      expect(inspectDiag?.quickFix?.prefillData).toBeUndefined();

      const otherDiag = missingAt(output.diagnostics, 5);
      expect(otherDiag?.quickFix?.type).toBe('create_asset');
      expect(otherDiag?.quickFix?.targetId).toBe('wind');
      expect(otherDiag?.quickFix?.prefillData).toBeUndefined();
    }
    expect(stable(sync.diagnostics)).toEqual(stable(worker.diagnostics));
  });

  it('TC-30 (service): category is derived from every assetKind (background, sprite-name, intro, sound, voice)', async () => {
    const { worker, sync } = await compileBothBranches(
      mainFile([
        'scene intro {',
        '  background bg_room',
        '  hide alice',
        '  play music bgm_loop intro: bgm_intro',
        '  play sound sfx_click',
        '  play voice v_line01',
        '  "Hello."',
        '}',
      ]),
      [],
    );

    for (const output of [worker, sync]) {
      const categoryOf = (targetId: string) =>
        output.diagnostics.find(
          d => d.code === 'W_ASSET_MISSING' && d.quickFix?.targetId === targetId,
        )?.quickFix?.prefillData?.category;

      expect(categoryOf('bg_room')).toBe('background');
      expect(categoryOf('alice')).toBe('sprite');
      expect(categoryOf('bgm_loop')).toBe('bgm');
      expect(categoryOf('bgm_intro')).toBe('bgm');
      expect(categoryOf('sfx_click')).toBe('sfx');
      expect(categoryOf('v_line01')).toBe('voice');
    }
    expect(stable(sync.diagnostics)).toEqual(stable(worker.diagnostics));
  });

  it('TC-30 (service): E_ASSET_WRONG_CATEGORY has no quick-fix', async () => {
    const { worker, sync } = await compileBothBranches(
      mainFile(['scene intro {', '  background alice', '  "Hello."', '}']),
      [{ id: 'alice', category: 'sprite' }],
    );

    for (const output of [worker, sync]) {
      const diag = output.diagnostics.find(d => d.code === 'E_ASSET_WRONG_CATEGORY');
      expect(diag).toBeDefined();
      expect(diag?.severity).toBe('error');
      expect(diag?.quickFix).toBeUndefined();
    }
    expect(stable(sync.diagnostics)).toEqual(stable(worker.diagnostics));
  });

  it('TC-30 (service): an undefined-variable diagnostic with targetId keeps the define_variable quick-fix', async () => {
    const { worker, sync } = await compileBothBranches(
      mainFile(['scene intro {', '  "Score: {score}"', '}']),
      [],
    );

    for (const output of [worker, sync]) {
      const diag = output.diagnostics.find(d => d.code === 'ERR_SEMANTIC_UNDEFINED_VAR');
      expect(diag).toBeDefined();
      expect(diag?.quickFix).toEqual({ type: 'define_variable', targetId: 'score' });
    }
    expect(stable(sync.diagnostics)).toEqual(stable(worker.diagnostics));
  });

  it('TC-30 (service): output carries assetReferences when an AST exists, and no reconciliationDiagnostics', async () => {
    const files = mainFile(['scene intro {', '  background bg_room', '  show bob.sad', '}']);
    const expectedRefs = new Compiler().compile(files).assetReferences;
    expect(expectedRefs).toBeDefined();

    const { worker, sync } = await compileBothBranches(files, []);

    for (const output of [worker, sync]) {
      expect(output.assetReferences).toEqual(expectedRefs);
      expect(output).not.toHaveProperty('reconciliationDiagnostics');
    }
  });

  it('TC-30 (service): a parse error (no AST) gives no assetReferences', async () => {
    const { worker, sync } = await compileBothBranches(
      mainFile(['scene intro {', '  show', '']),
      [],
    );

    for (const output of [worker, sync]) {
      expect(output.success).toBe(false);
      expect(output.diagnostics.some(d => d.severity === 'error')).toBe(true);
      expect(output.assetReferences).toBeUndefined();
      expect(output).not.toHaveProperty('reconciliationDiagnostics');
    }
  });
});

// Task: docs/tasks/TASK-scene-endings.md, Phase 1.
describe('Scene ending warnings, worker branch (TASK-scene-endings)', () => {
  const files: ScriptFile[] = [
    {
      id: 'file-helpers',
      name: 'helpers.vns',
      content: 'scene greet {\n  "hi"\n}\n',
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

  function compileWithEntry(entryScene?: string) {
    const response = sendWorkerRequest({ requestId: 601, files, options: { entryScene } });
    expect(response.success).toBe(true);
    return response.diagnostics.map(d => ({
      severity: d.severity,
      code: d.code,
      fileId: d.fileId,
      line: d.line,
    }));
  }

  it('TC-14b: resolves the project entry, so a helper file placed first is not reported (worker)', () => {
    // With `greet` as the entry, nothing leads to `start` (TASK-unreachable-scene-warning).
    const greetReported = [
      { severity: 'warning', code: 'W_SCENE_ENDS_AT_FILE_END', fileId: 'file-helpers', line: 1 },
      { severity: 'warning', code: 'W_SCENE_UNREACHABLE', fileId: 'file-main', line: 1 },
    ];

    // Controls: when `greet` is the entry (chosen, or by default as the first scene) it is reported.
    expect(compileWithEntry('helpers.vns')).toEqual(greetReported);
    expect(compileWithEntry(undefined)).toEqual(greetReported);
    expect(compileWithEntry('main.vns')).toEqual([]);
  });
});

// Task: docs/tasks/TASK-scene-endings.md, Phase 3.
describe('requireExplicitSceneEndings, worker branch (TASK-scene-endings)', () => {
  const files: ScriptFile[] = [
    {
      id: 'file-main',
      name: 'main.vns',
      content: 'scene start {\n  background bg_room\n  "hi"\n}\n',
      order: 0,
      version: 1,
    },
  ];
  const assets = [{ id: 'bg_room', category: 'background' as const }];

  it('TC-23: the worker passes the option to the compiler, for that request only', () => {
    const on = sendWorkerRequest({
      requestId: 701,
      files,
      options: { assets, requireExplicitSceneEndings: true },
    });

    expect(on.success).toBe(false);
    expect(on.bytecode).toBeUndefined();
    expect(on.routeMap).toBeUndefined();
    expect(on.sceneIndex?.scenes.map(s => s.name)).toEqual(['start']);
    expect(on.assetReferences?.map(ref => ref.assetId)).toEqual(['bg_room']);
    expect(on.diagnostics).toHaveLength(1);
    expect(on.diagnostics[0]).toMatchObject({
      severity: 'error',
      code: 'E_SCENE_NO_ENDING',
      message:
        "Scene 'start' can finish without an ending. Add 'goto', 'end' or 'return' to every path.",
      fileId: 'file-main',
      line: 1,
      col: 7,
    });
    expect(on.diagnostics[0]).not.toHaveProperty('quickFix');

    // Control: the same worker accepts the same files without the option, or with it off.
    for (const options of [{ assets }, { assets, requireExplicitSceneEndings: false }]) {
      const off = sendWorkerRequest({ requestId: 702, files, options });
      expect(off.success).toBe(true);
      expect(off.routeMap).toBeDefined();
      expect(off.diagnostics).toEqual([]);
    }
  });
});

// Task: docs/tasks/TASK-unreachable-scene-warning.md.
describe('Unreachable scene warnings, worker and sync branches (TASK-unreachable-scene-warning)', () => {
  // The missing asset is below an unreachable scene and `draft_b` comes before `draft_a`, so
  // sorting by line or by name would give another order.
  const files: ScriptFile[] = [
    {
      id: 'file-drafts',
      name: 'drafts.vns',
      content:
        'scene draft_b {\n  goto draft_a\n}\nscene draft_a {\n  background bg_missing\n  end\n}\n',
      order: 0,
      version: 1,
    },
    {
      id: 'file-main',
      name: 'main.vns',
      content: 'scene start {\n  end\n\n  scene .locker {\n    end\n  }\n}\n',
      order: 1,
      version: 1,
    },
  ];

  it('TC-06: both branches give the same list, after the compiler warnings and in bytecode order', async () => {
    const options = { assets: [], entryScene: 'main.vns' };
    const worker = sendWorkerRequest({ requestId: 801, files, options });
    const sync = await new CompilerService().compile(files, { ...options, forceSync: true });
    const stable = (diagnostics: EngineDiagnostic[]) =>
      diagnostics.map(({ id: _id, timestamp: _ts, ...rest }) => rest);

    for (const output of [worker, sync]) {
      expect(output.success).toBe(true);
      expect(output.diagnostics.map(d => [d.code, d.fileId, d.line])).toEqual([
        ['W_ASSET_MISSING', 'file-drafts', 5],
        ['W_SCENE_UNREACHABLE', 'file-drafts', 1],
        ['W_SCENE_UNREACHABLE', 'file-drafts', 4],
        ['W_SCENE_UNREACHABLE', 'file-main', 4],
      ]);
    }
    expect(stable(worker.diagnostics)).toEqual(stable(sync.diagnostics));
  });
});
