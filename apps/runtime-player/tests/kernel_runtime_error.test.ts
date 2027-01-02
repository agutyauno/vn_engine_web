// TASK-vm-runtime-error-surface, Pha 2: kernel bắt lỗi do VM ném khi chạy lệnh kịch bản,
// dừng truyện ở trạng thái lỗi (activeModal 'runtime_error', state.runtimeError), chặn thao
// tác gameplay, cho phép về title / tải save, và báo lỗi qua tuỳ chọn onRuntimeError.
// Chương trình dựng bằng tay (Instruction[] có loc) vì trình biên dịch chặn biến chưa định nghĩa.
// Dùng kernel thật + StorageAdapter thật (localStorage của jsdom, gắn trong tests/setup.ts).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { EngineDiagnostic, ExpressionAST, Instruction } from '@vn-engine/shared-types';
import { VNRuntimeKernel } from '../src/core/VNRuntimeKernel';
import { StorageAdapter } from '../src/adapters/StorageAdapter';
import type {
  KernelAdapters,
  PlayerViewState,
  VNRuntimeKernelOptions,
} from '../src/core/contracts';

const PROJECT_ID = 'kernel-runtime-error-test';
const FILE_ID = 'main.vns';
const FILE_NAMES = { [FILE_ID]: 'chuong_1.vns' };
const loc = (line: number) => ({ fileId: FILE_ID, line });

// ---------------------------------------------------------------------------
// Kiểu cục bộ cho contract mới (spec mục 4.2). Viết như phần mở rộng để vẫn typecheck
// khi contracts.ts đã có các trường này.
// ---------------------------------------------------------------------------
interface RuntimeErrorInfoView {
  code: string;
  message: string;
  sceneName?: string;
  fileName?: string;
  line?: number;
  showDetails: boolean;
}

type RuntimeErrorViewState = PlayerViewState & { runtimeError?: RuntimeErrorInfoView | null };

type RuntimeErrorKernelOptions = VNRuntimeKernelOptions & {
  showRuntimeErrorDetails?: boolean;
  onRuntimeError?: (diagnostic: EngineDiagnostic) => void;
};

const viewOf = (kernel: VNRuntimeKernel): RuntimeErrorViewState =>
  kernel.getState() as RuntimeErrorViewState;
const errorOf = (kernel: VNRuntimeKernel) => viewOf(kernel).runtimeError;
const text = (kernel: VNRuntimeKernel) => kernel.getState().dialogue.rawText;

// ---------------------------------------------------------------------------
// Biểu thức và chương trình
// ---------------------------------------------------------------------------
const lit = (value: number): ExpressionAST => ({ type: 'Literal', value });
const ident = (name: string): ExpressionAST => ({ type: 'Identifier', name });
const plus = (left: ExpressionAST, right: ExpressionAST): ExpressionAST => ({
  type: 'BinaryExpression',
  operator: '+',
  left,
  right,
});

/** D1 -> ASSIGN x = missing + 1 (dòng 5, ném VariableNotFoundError) -> D2. */
function buildFailingAssignProgram(): Instruction[] {
  return [
    { type: 'SCENE', name: 'start', loc: loc(1) },
    { type: 'DIALOGUE', character: 'narrator', text: 'D1', loc: loc(2) },
    { type: 'ASSIGN', variable: 'x', value: plus(ident('missing'), lit(1)), loc: loc(5) },
    { type: 'DIALOGUE', character: 'narrator', text: 'D2', loc: loc(6) },
  ];
}

/** Bản đã sửa của chương trình trên: phép gán hợp lệ. */
function buildFixedProgram(): Instruction[] {
  return [
    { type: 'SCENE', name: 'start', loc: loc(1) },
    { type: 'DIALOGUE', character: 'narrator', text: 'D1', loc: loc(2) },
    { type: 'ASSIGN', variable: 'x', value: plus(lit(1), lit(1)), loc: loc(5) },
    { type: 'DIALOGUE', character: 'narrator', text: 'D2', loc: loc(6) },
  ];
}

/** D1 -> D2 -> ASSIGN lỗi (dòng 7) -> D3: lưu ở D1 rồi vẫn tiến tiếp được một câu. */
function buildLateFailureProgram(): Instruction[] {
  return [
    { type: 'SCENE', name: 'start', loc: loc(1) },
    { type: 'DIALOGUE', character: 'narrator', text: 'D1', loc: loc(2) },
    { type: 'DIALOGUE', character: 'narrator', text: 'D2', loc: loc(3) },
    { type: 'ASSIGN', variable: 'x', value: ident('missing'), loc: loc(7) },
    { type: 'DIALOGUE', character: 'narrator', text: 'D3', loc: loc(8) },
  ];
}

/** D1 -> choice: "Bad" vào scene bad có lệnh lỗi (dòng 9), "Good" vào scene good. */
function buildChoiceToFailureProgram(): Instruction[] {
  return [
    { type: 'SCENE', name: 'start', loc: loc(1) },
    { type: 'DIALOGUE', character: 'narrator', text: 'D1', loc: loc(2) },
    {
      type: 'CHOICE',
      choices: [
        { text: 'Bad', targetScene: 'bad' },
        { text: 'Good', targetScene: 'good' },
      ],
      loc: loc(3),
    },
    { type: 'SCENE', name: 'bad', loc: loc(8) },
    { type: 'ASSIGN', variable: 'x', value: ident('missing'), loc: loc(9) },
    { type: 'DIALOGUE', character: 'narrator', text: 'After bad', loc: loc(10) },
    { type: 'HALT', loc: loc(11) },
    { type: 'SCENE', name: 'good', loc: loc(12) },
    { type: 'DIALOGUE', character: 'narrator', text: 'Good line', loc: loc(13) },
    { type: 'HALT', loc: loc(14) },
  ];
}

/** D1 -> choice có targetScene không tồn tại (vm.choose ném SceneNotFoundError). */
function buildChoiceToMissingSceneProgram(): Instruction[] {
  return [
    { type: 'SCENE', name: 'start', loc: loc(1) },
    { type: 'DIALOGUE', character: 'narrator', text: 'D1', loc: loc(2) },
    {
      type: 'CHOICE',
      choices: [{ text: 'Lost', targetScene: 'nowhere' }],
      loc: loc(3),
    },
  ];
}

/** D1 -> INPUT vào biến '__proto__' (dòng 4) -> D2. */
function buildProtoInputProgram(): Instruction[] {
  return [
    { type: 'SCENE', name: 'start', loc: loc(1) },
    { type: 'DIALOGUE', character: 'narrator', text: 'D1', loc: loc(2) },
    { type: 'INPUT', variable: '__proto__', prompt: 'Name?', scope: 'global', loc: loc(4) },
    { type: 'DIALOGUE', character: 'narrator', text: 'D2', loc: loc(5) },
  ];
}

/** Preamble: a = 1 (dòng 1), b = undefinedVar (dòng 2, ném), c = 3 (dòng 3). */
function buildFailingPreambleProgram(): Instruction[] {
  return [
    { type: 'ASSIGN', variable: 'a', value: lit(1), scope: 'global', loc: loc(1) },
    { type: 'ASSIGN', variable: 'b', value: ident('undefinedVar'), scope: 'global', loc: loc(2) },
    { type: 'ASSIGN', variable: 'c', value: lit(3), scope: 'global', loc: loc(3) },
    { type: 'SCENE', name: 'start', loc: loc(4) },
    { type: 'DIALOGUE', character: 'narrator', text: 'D1', loc: loc(5) },
  ];
}

/** Scene start hợp lệ, scene bad bắt đầu bằng lệnh lỗi ở dòng 12. */
function buildBadSceneProgram(): Instruction[] {
  return [
    { type: 'SCENE', name: 'start', loc: loc(1) },
    { type: 'DIALOGUE', character: 'narrator', text: 'D1', loc: loc(2) },
    { type: 'HALT', loc: loc(3) },
    { type: 'SCENE', name: 'bad', loc: loc(10) },
    { type: 'ASSIGN', variable: 'x', value: ident('missing'), loc: loc(12) },
  ];
}

// ---------------------------------------------------------------------------
// Adapters và kernel
// ---------------------------------------------------------------------------
interface TestAdapters extends KernelAdapters {
  audio: NonNullable<KernelAdapters['audio']>;
}

function createAdapters(): TestAdapters {
  return {
    renderer: {
      applySideEffect: vi.fn().mockResolvedValue(undefined),
      syncStateCatchUp: vi.fn().mockResolvedValue(undefined),
      captureThumbnail: vi.fn().mockResolvedValue(''),
    },
    audio: {
      applySideEffect: vi.fn(),
      syncStateCatchUp: vi.fn(),
      stopVoice: vi.fn(),
      stopAll: vi.fn(),
      setVolume: vi.fn(),
      setMute: vi.fn(),
      playVoice: vi.fn(),
    },
    storage: new StorageAdapter({ projectId: PROJECT_ID }),
  };
}

function createKernel(
  program: Instruction[],
  options: RuntimeErrorKernelOptions = {},
  adapters: KernelAdapters = createAdapters(),
): VNRuntimeKernel {
  const merged: RuntimeErrorKernelOptions = { initialMode: 'TITLE', ...options };
  return new VNRuntimeKernel(program, adapters, merged);
}

async function clickThrough(kernel: VNRuntimeKernel): Promise<void> {
  kernel.completeDialogue();
  await kernel.advance();
}

/** New Game ở D1 rồi bấm qua để chạm lệnh ASSIGN lỗi. */
async function enterErrorViaAdvance(kernel: VNRuntimeKernel): Promise<void> {
  await kernel.startNewGame();
  expect(text(kernel)).toBe('D1');
  kernel.completeDialogue();
  await expect(kernel.advance()).resolves.toBeUndefined();
}

/** Các điều kiện chung của trạng thái lỗi (AC-02). */
function expectErrorState(kernel: VNRuntimeKernel): void {
  const state = viewOf(kernel);
  expect(state.mode).toBe('GAMEPLAY');
  expect(state.activeModal).toBe('runtime_error');
  expect(state.runtimeError).toBeTruthy();
  expect(state.pendingConfirm).toBeNull();
  expect(state.playbackMode).toBe('NORMAL');
  expect(state.activeChoices).toBeNull();
  expect(state.activeInput).toBeNull();
}

describe('VNRuntimeKernel: runtime error surface (TASK-vm-runtime-error-surface, Pha 2)', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('TC-03: advance() into a failing ASSIGN resolves and enters the runtime error state with location', async () => {
    const adapters = createAdapters();
    const kernel = createKernel(buildFailingAssignProgram(), {}, adapters);
    await kernel.loadProgram(buildFailingAssignProgram(), { fileNames: FILE_NAMES });
    await enterErrorViaAdvance(kernel);

    expectErrorState(kernel);
    const error = errorOf(kernel);
    expect(error?.code).toBe('VariableNotFoundError');
    expect(error?.message).toContain('missing');
    expect(error?.sceneName).toBe('start');
    expect(error?.fileName).toBe('chuong_1.vns');
    expect(error?.line).toBe(5);
    expect(adapters.audio.stopVoice).toHaveBeenCalled();
  });

  it('TC-04: an Auto timer advancing into the failing line enters the error state and leaves no timers', async () => {
    vi.useFakeTimers();
    const kernel = createKernel(buildFailingAssignProgram());
    await kernel.startNewGame();
    kernel.toggleAuto();
    kernel.completeDialogue(); // đặt hẹn giờ auto

    const delay = kernel.getState().settings.autoDelayMs;
    await vi.advanceTimersByTimeAsync(delay + 50);

    expectErrorState(kernel);
    expect(errorOf(kernel)?.code).toBe('VariableNotFoundError');
    expect(vi.getTimerCount()).toBe(0);

    const snapshot = viewOf(kernel);
    await vi.advanceTimersByTimeAsync(delay * 3);
    const after = viewOf(kernel);
    expect(after.activeModal).toBe('runtime_error');
    expect(after.runtimeError).toEqual(snapshot.runtimeError);
    expect(after.playbackMode).toBe('NORMAL');
    expect(after.dialogue.rawText).toBe(snapshot.dialogue.rawText);
  });

  describe('TC-05: selectChoice', () => {
    it('TC-05: selectChoice(0) into a scene with a failing line enters the error state', async () => {
      const kernel = createKernel(buildChoiceToFailureProgram());
      await kernel.startNewGame();
      await clickThrough(kernel);
      expect(kernel.getState().activeChoices).toHaveLength(2);

      await expect(kernel.selectChoice(0)).resolves.toBeUndefined();

      expectErrorState(kernel);
      expect(errorOf(kernel)?.code).toBe('VariableNotFoundError');
      expect(errorOf(kernel)?.sceneName).toBe('bad');
      expect(errorOf(kernel)?.line).toBe(9);
    });

    it('TC-05: a choice whose targetScene does not exist (vm.choose throws) enters the error state', async () => {
      const kernel = createKernel(buildChoiceToMissingSceneProgram());
      await kernel.startNewGame();
      await clickThrough(kernel);
      expect(kernel.getState().activeChoices).toHaveLength(1);

      await expect(kernel.selectChoice(0)).resolves.toBeUndefined();

      expectErrorState(kernel);
      expect(errorOf(kernel)?.code).toBe('SceneNotFoundError');
      expect(errorOf(kernel)?.message).toContain('nowhere');
    });

    it('TC-05: selectChoice(99) out of range still throws when there is no runtime error', async () => {
      const kernel = createKernel(buildChoiceToFailureProgram());
      await kernel.startNewGame();
      await clickThrough(kernel);

      await expect(kernel.selectChoice(99)).rejects.toThrow(/out of bounds/);
      expect(errorOf(kernel) ?? null).toBeNull();
      expect(kernel.getState().activeChoices).toHaveLength(2);
    });
  });

  it('TC-06: submitInput into an INPUT on __proto__ enters the error state with PrototypePollutionError', async () => {
    const kernel = createKernel(buildProtoInputProgram());
    await kernel.loadProgram(buildProtoInputProgram(), { fileNames: FILE_NAMES });
    await kernel.startNewGame();
    await clickThrough(kernel);
    expect(kernel.getState().activeInput).not.toBeNull();

    await expect(kernel.submitInput('x')).resolves.toBeUndefined();

    expectErrorState(kernel);
    const error = errorOf(kernel);
    expect(error?.code).toBe('PrototypePollutionError');
    expect(error?.fileName).toBe('chuong_1.vns');
    expect(error?.line).toBe(4);
  });

  describe('TC-07: preamble and loadProgram', () => {
    it('TC-07: startNewGame() with a preamble failing at its second line enters the error state at line 2', async () => {
      const kernel = createKernel(buildFailingPreambleProgram());
      await kernel.loadProgram(buildFailingPreambleProgram(), { fileNames: FILE_NAMES });

      await expect(kernel.startNewGame()).resolves.toBeUndefined();

      expectErrorState(kernel);
      const error = errorOf(kernel);
      expect(error?.code).toBe('VariableNotFoundError');
      expect(error?.message).toContain('undefinedVar');
      expect(error?.fileName).toBe('chuong_1.vns');
      expect(error?.line).toBe(2);
    });

    it('TC-07: loadProgram({ scene: "bad" }) from STANDBY into a scene with a failing line enters the error state', async () => {
      const kernel = createKernel(buildBadSceneProgram(), { initialMode: 'STANDBY' });
      await expect(
        kernel.loadProgram(buildBadSceneProgram(), { scene: 'bad' }),
      ).resolves.toBeUndefined();

      expectErrorState(kernel);
      expect(errorOf(kernel)?.code).toBe('VariableNotFoundError');
      expect(errorOf(kernel)?.sceneName).toBe('bad');
      expect(errorOf(kernel)?.line).toBe(12);
    });
  });

  // Scene đích không tồn tại giờ chạy từ entryScene kèm W_ROUTE_NOT_FOUND (kernel_route_jump.test.ts),
  // nên lỗi lúc loadProgram được gây bằng scene có dòng lỗi.
  it('TC-07b: loadProgram({ scene: "bad" }) with a failing line from STANDBY enters the error state in GAMEPLAY and main.ts does not start a new game', async () => {
    const onRuntimeError = vi.fn();
    const kernel = createKernel(buildBadSceneProgram(), { initialMode: 'STANDBY', onRuntimeError });

    await expect(
      kernel.loadProgram(buildBadSceneProgram(), { scene: 'bad' }),
    ).resolves.toBeUndefined();

    expectErrorState(kernel);
    expect(errorOf(kernel)?.code).toBe('VariableNotFoundError');
    expect(onRuntimeError).toHaveBeenCalledTimes(1);

    // Nhánh của main.ts: chỉ bắt đầu game khi kernel còn STANDBY.
    const startSpy = vi.spyOn(kernel, 'startNewGame');
    if (kernel.getState().mode === 'STANDBY') {
      await kernel.startNewGame();
    }
    expect(startSpy).not.toHaveBeenCalled();
    expect(errorOf(kernel)?.code).toBe('VariableNotFoundError');
    expect(viewOf(kernel).activeModal).toBe('runtime_error');
    expect(onRuntimeError).toHaveBeenCalledTimes(1);
  });

  it('TC-08: gameplay actions do not change state while the runtime error is shown', async () => {
    vi.useFakeTimers();
    const kernel = createKernel(buildFailingAssignProgram());
    await kernel.startNewGame();
    await kernel.quickSave(); // quick save có sẵn để quickLoad có việc để làm
    await vi.advanceTimersByTimeAsync(10_000); // hết toast "Quick saved"
    const quickSaveBefore = kernel.getState().quickSaveSlot;
    expect(quickSaveBefore).not.toBeNull();

    kernel.completeDialogue();
    await expect(kernel.advance()).resolves.toBeUndefined();
    expectErrorState(kernel);
    const errorBefore = errorOf(kernel);
    const textBefore = text(kernel);

    await kernel.advance();
    await kernel.selectChoice(0);
    await kernel.submitInput('value');
    kernel.rollback();
    await kernel.quickSave();
    await kernel.quickLoad();
    kernel.toggleAuto();
    kernel.toggleSkip();
    kernel.completeDialogue();
    kernel.openModal('save');
    kernel.openModal('settings');
    kernel.openModal('backlog');
    kernel.closeModal();

    const state = viewOf(kernel);
    expect(state.activeModal).toBe('runtime_error');
    expect(state.runtimeError).toEqual(errorBefore);
    expect(state.playbackMode).toBe('NORMAL');
    expect(state.pendingConfirm).toBeNull();
    expect(state.mode).toBe('GAMEPLAY');
    expect(state.dialogue.rawText).toBe(textBefore);
    expect(state.quickSaveSlot).toBe(quickSaveBefore);
    expect(state.saveSlots.every(slot => slot === null)).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('TC-09: from the error state, the load modal can be closed back to the error and a valid save resumes play', async () => {
    const kernel = createKernel(buildLateFailureProgram());
    await kernel.startNewGame();
    await kernel.saveSlot(1); // lưu ở D1, trước khi gặp lỗi
    await clickThrough(kernel);
    expect(text(kernel)).toBe('D2');
    await clickThrough(kernel);
    expectErrorState(kernel);

    kernel.openModal('load');
    expect(viewOf(kernel).activeModal).toBe('load');
    kernel.closeModal();
    expect(viewOf(kernel).activeModal).toBe('runtime_error');
    expect(errorOf(kernel)).toBeTruthy();

    kernel.openModal('load');
    expect(viewOf(kernel).activeModal).toBe('load');
    await kernel.loadSlot(1);

    const state = viewOf(kernel);
    expect(state.runtimeError ?? null).toBeNull();
    expect(state.activeModal).toBe('none');
    expect(state.mode).toBe('GAMEPLAY');
    expect(state.dialogue.rawText).toBe('D1');

    await clickThrough(kernel);
    expect(text(kernel)).toBe('D2');
  });

  describe('TC-09b: desync save from the error state', () => {
    it('TC-09b: cancelling the desync modal returns to the runtime error', async () => {
      const oldProgram = buildFailingAssignProgram();
      oldProgram[1] = { type: 'DIALOGUE', character: 'narrator', text: 'D1 old', loc: loc(2) };
      const kernelA = createKernel(oldProgram);
      await kernelA.startNewGame();
      await kernelA.saveSlot(1);

      vi.useFakeTimers();
      const kernelB = createKernel(buildFailingAssignProgram());
      await enterErrorViaAdvance(kernelB);
      expectErrorState(kernelB);
      const errorBefore = errorOf(kernelB);

      kernelB.openModal('load');
      await kernelB.loadSlot(1);
      expect(viewOf(kernelB).activeModal).toBe('desync');

      expect(() => kernelB.resolveDesync('cancel')).not.toThrow();

      const state = viewOf(kernelB);
      expect(state.activeModal).toBe('runtime_error');
      expect(state.runtimeError).toEqual(errorBefore);
      expect(state.activeChoices).toBeNull();
      expect(state.activeInput).toBeNull();
      expect(vi.getTimerCount()).toBe(0);
    });

    it('TC-09b: resolveDesync("restart") when the saved scene no longer exists enters the error state', async () => {
      const oldProgram: Instruction[] = [
        { type: 'SCENE', name: 'old', loc: loc(1) },
        { type: 'DIALOGUE', character: 'narrator', text: 'Old line', loc: loc(2) },
        { type: 'DIALOGUE', character: 'narrator', text: 'Old line 2', loc: loc(3) },
      ];
      const kernelA = createKernel(oldProgram);
      await kernelA.startNewGame();
      expect(text(kernelA)).toBe('Old line');
      await kernelA.saveSlot(1);

      const kernelB = createKernel(buildFixedProgram());
      await kernelB.startNewGame();
      await kernelB.loadSlot(1);
      expect(viewOf(kernelB).activeModal).toBe('desync');

      expect(() => kernelB.resolveDesync('restart')).not.toThrow();

      expectErrorState(kernelB);
      expect(errorOf(kernelB)?.code).toBe('SceneNotFoundError');
      expect(errorOf(kernelB)?.message).toContain('old');
    });
  });

  it('TC-09c: resolveDesync("continue") onto a choice whose condition uses a variable missing from the save enters the error state', async () => {
    const choiceTail = (condition?: ExpressionAST): Instruction[] => [
      { type: 'SCENE', name: 'start', loc: loc(2) },
      { type: 'DIALOGUE', character: 'narrator', text: 'D1', loc: loc(3) },
      {
        type: 'CHOICE',
        choices: [
          condition ? { text: 'A', targetScene: 'a', condition } : { text: 'A', targetScene: 'a' },
          { text: 'B', targetScene: 'b' },
        ],
        loc: loc(4),
      },
      { type: 'SCENE', name: 'a', loc: loc(5) },
      { type: 'DIALOGUE', character: 'narrator', text: 'Picked A', loc: loc(6) },
      { type: 'HALT', loc: loc(7) },
      { type: 'SCENE', name: 'b', loc: loc(8) },
      { type: 'DIALOGUE', character: 'narrator', text: 'Picked B', loc: loc(9) },
      { type: 'HALT', loc: loc(10) },
    ];
    // P1 và P2 có cùng số lệnh để con trỏ lệnh của save trỏ đúng CHOICE trong P2.
    const p1: Instruction[] = [
      { type: 'ASSIGN', variable: 'oldVar', value: lit(1), scope: 'global', loc: loc(1) },
      ...choiceTail(),
    ];
    const p2: Instruction[] = [
      { type: 'ASSIGN', variable: 'newVar', value: lit(1), scope: 'global', loc: loc(1) },
      ...choiceTail(ident('newVar')),
    ];

    const kernelA = createKernel(p1);
    await kernelA.startNewGame();
    await clickThrough(kernelA);
    expect(kernelA.getState().activeChoices).toHaveLength(2);
    await kernelA.saveSlot(1);

    const kernelB = createKernel(p2);
    await kernelB.loadSlot(1);
    expect(viewOf(kernelB).activeModal).toBe('desync');

    expect(() => kernelB.resolveDesync('continue')).not.toThrow();

    expectErrorState(kernelB);
    expect(errorOf(kernelB)?.code).toBe('VariableNotFoundError');
    expect(errorOf(kernelB)?.message).toContain('newVar');
  });

  // Bổ sung sau goldfish-diff Pha 2 (F2): lỗi khi dựng lựa chọn có điều kiện.
  describe('TC-03/TC-09: choice condition errors', () => {
    /** D1 -> CHOICE có điều kiện dùng biến `flag` (dòng 4). */
    const buildConditionalChoiceProgram = (withFlag: boolean): Instruction[] => [
      { type: 'SCENE', name: 'start', loc: loc(1) },
      ...(withFlag
        ? [{ type: 'ASSIGN', variable: 'flag', value: lit(1), loc: loc(2) } as Instruction]
        : []),
      { type: 'DIALOGUE', character: 'narrator', text: 'D1', loc: loc(3) },
      {
        type: 'CHOICE',
        choices: [
          { text: 'A', targetScene: 'a', condition: ident('flag') },
          { text: 'B', targetScene: 'a' },
        ],
        loc: loc(4),
      },
      { type: 'SCENE', name: 'a', loc: loc(5) },
      { type: 'DIALOGUE', character: 'narrator', text: 'Picked', loc: loc(6) },
      { type: 'HALT', loc: loc(7) },
    ];

    it('TC-03: advance() onto a CHOICE whose condition uses a missing variable enters the error state', async () => {
      const kernel = createKernel(buildConditionalChoiceProgram(false));
      await kernel.startNewGame();
      kernel.completeDialogue();
      await expect(kernel.advance()).resolves.toBeUndefined();

      expectErrorState(kernel);
      expect(errorOf(kernel)?.code).toBe('VariableNotFoundError');
      expect(errorOf(kernel)?.message).toContain('flag');
    });

    it('TC-09: loadSlot() of a same-hash save missing a choice-condition variable enters the error state', async () => {
      const program = buildConditionalChoiceProgram(true);
      const kernelA = createKernel(program);
      await kernelA.startNewGame();
      await clickThrough(kernelA);
      expect(kernelA.getState().activeChoices).toHaveLength(2);
      await kernelA.saveSlot(1);
      const saved = kernelA.getState().saveSlots[0];
      expect(saved).toBeTruthy();
      if (!saved) return;

      // Save cùng hash nhưng thiếu biến `flag` (ví dụ save bị sửa tay).
      const data = JSON.parse(saved.serializedState) as { state: { variables: object } };
      expect(data.state.variables).toHaveProperty('flag');
      const variables: Record<string, unknown> = { ...data.state.variables };
      delete variables['flag'];
      const broken = {
        ...saved,
        serializedState: JSON.stringify({ ...data, state: { ...data.state, variables } }),
      };

      const adapters = createAdapters();
      adapters.storage = {
        getSeenDialogues: () => new Set<string>(),
        saveSeenDialogue: () => undefined,
        getSlots: () => [broken, null, null, null, null, null],
      };
      const kernelB = createKernel(program, {}, adapters);

      await expect(kernelB.loadSlot(1)).resolves.toBeUndefined();

      expectErrorState(kernelB);
      expect(errorOf(kernelB)?.code).toBe('VariableNotFoundError');
    });
  });

  // Bổ sung sau goldfish-diff Pha 2 (F1): lỗi khi đang ở title phải dừng nhạc title.
  it('TC-07: loadProgram({ startGameplay, scene: "bad" }) with a failing line from TITLE enters the error state and stops the title music', async () => {
    const adapters = createAdapters();
    const stopMusic = vi.fn().mockResolvedValue(undefined);
    adapters.audio.stopMusic = stopMusic;
    const kernel = createKernel(buildBadSceneProgram(), {}, adapters);
    expect(kernel.getState().mode).toBe('TITLE');

    await expect(
      kernel.loadProgram(buildBadSceneProgram(), { scene: 'bad', startGameplay: true }),
    ).resolves.toBeUndefined();

    expectErrorState(kernel);
    expect(errorOf(kernel)?.code).toBe('VariableNotFoundError');
    expect(stopMusic).toHaveBeenCalled();
  });

  describe('TC-10: clearing the error', () => {
    it('TC-10: returnToTitle() clears the error and a new game with a fixed program runs normally', async () => {
      const kernel = createKernel(buildFailingAssignProgram());
      await enterErrorViaAdvance(kernel);
      expectErrorState(kernel);

      kernel.returnToTitle();
      let state = viewOf(kernel);
      expect(state.mode).toBe('TITLE');
      expect(state.runtimeError ?? null).toBeNull();
      expect(state.activeModal).toBe('none');

      await kernel.loadProgram(buildFixedProgram());
      await kernel.startNewGame();
      state = viewOf(kernel);
      expect(state.mode).toBe('GAMEPLAY');
      expect(state.runtimeError ?? null).toBeNull();
      expect(state.activeModal).toBe('none');
      expect(state.dialogue.rawText).toBe('D1');

      await clickThrough(kernel);
      expect(text(kernel)).toBe('D2');
    });

    it('TC-10: loadProgram() with a fixed program clears the error and play continues', async () => {
      const kernel = createKernel(buildFailingAssignProgram());
      await enterErrorViaAdvance(kernel);
      expectErrorState(kernel);

      await kernel.loadProgram(buildFixedProgram(), { scene: 'start' });

      const state = viewOf(kernel);
      expect(state.runtimeError ?? null).toBeNull();
      expect(state.activeModal).toBe('none');
      expect(state.mode).toBe('GAMEPLAY');
      expect(state.dialogue.rawText).toBe('D1');

      await clickThrough(kernel);
      expect(text(kernel)).toBe('D2');
    });
  });

  describe('TC-11: onRuntimeError', () => {
    it('TC-11: onRuntimeError is called exactly once with a runtime EngineDiagnostic', async () => {
      const onRuntimeError = vi.fn<(diagnostic: EngineDiagnostic) => void>();
      const kernel = createKernel(buildFailingAssignProgram(), { onRuntimeError });
      await enterErrorViaAdvance(kernel);

      expect(onRuntimeError).toHaveBeenCalledTimes(1);
      const diagnostic = onRuntimeError.mock.calls[0]?.[0];
      expect(diagnostic).toMatchObject({
        category: 'runtime',
        severity: 'error',
        code: 'VariableNotFoundError',
        fileId: FILE_ID,
        line: 5,
      });
      expect(diagnostic?.message).toContain('missing');
      expect(typeof diagnostic?.id).toBe('string');
      expect(typeof diagnostic?.timestamp).toBe('number');

      await kernel.advance();
      kernel.completeDialogue();
      await kernel.advance();
      kernel.toggleAuto();
      kernel.closeModal();
      expect(onRuntimeError).toHaveBeenCalledTimes(1);
    });

    it('TC-11: without onRuntimeError the kernel still enters the error state without throwing', async () => {
      const kernel = createKernel(buildFailingAssignProgram());
      await enterErrorViaAdvance(kernel);
      expectErrorState(kernel);
    });
  });

  describe('TC-12: showRuntimeErrorDetails', () => {
    it('TC-12: showRuntimeErrorDetails: false sets runtimeError.showDetails to false', async () => {
      const kernel = createKernel(buildFailingAssignProgram(), { showRuntimeErrorDetails: false });
      await enterErrorViaAdvance(kernel);

      expect(errorOf(kernel)?.showDetails).toBe(false);
    });

    it('TC-12: showDetails defaults to true', async () => {
      const kernel = createKernel(buildFailingAssignProgram());
      await enterErrorViaAdvance(kernel);

      expect(errorOf(kernel)?.showDetails).toBe(true);
    });
  });
});

// Task: docs/tasks/TASK-beginner-usability.md, Phase 1 (AC-07).
describe('VNRuntimeKernel: file name in the runtime error (TASK-beginner-usability)', () => {
  const PROJECT_FILE_ID = 'file-abc123';

  /** buildFailingAssignProgram with every instruction in the file `fileId`. */
  function buildFailingProgramIn(fileId: string): Instruction[] {
    return buildFailingAssignProgram().map(ins => ({
      ...ins,
      loc: { fileId, line: ins.loc?.line ?? 0 },
    }));
  }

  /** Loads the program as Play does and clicks through to the failing line. */
  async function playToError(
    kernel: VNRuntimeKernel,
    program: Instruction[],
    fileNames?: Record<string, string>,
  ): Promise<RuntimeErrorInfoView> {
    await kernel.loadProgram(program, {
      restart: true,
      ...(fileNames !== undefined ? { fileNames } : {}),
    });
    expect(errorOf(kernel)).toBeNull();
    expect(text(kernel)).toBe('D1');
    await clickThrough(kernel);
    expectErrorState(kernel);
    const error = errorOf(kernel);
    if (!error) throw new Error('no runtime error');
    expect(error.line).toBe(5);
    return error;
  }

  beforeEach(() => {
    localStorage.clear();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('TC-07: fileNames of loadProgram gives runtimeError.fileName; the diagnostic keeps fileId', async () => {
    const onRuntimeError = vi.fn<(diagnostic: EngineDiagnostic) => void>();
    const program = buildFailingProgramIn(PROJECT_FILE_ID);
    const kernel = createKernel(program, { onRuntimeError });

    const error = await playToError(kernel, program, {
      'file-other': 'chuong_2.vns',
      [PROJECT_FILE_ID]: 'chuong_1.vns',
    });

    expect(onRuntimeError).toHaveBeenCalledTimes(1);
    expect(onRuntimeError.mock.calls[0]?.[0]).toMatchObject({ fileId: PROJECT_FILE_ID, line: 5 });
    expect(error.fileName).toBe('chuong_1.vns');
    expect(error).not.toHaveProperty('fileId');
  });

  it('TC-07: an error raised while loadProgram runs to its target already uses the new names', async () => {
    const kernel = createKernel(buildBadSceneProgram(), { initialMode: 'STANDBY' });

    await kernel.loadProgram(buildBadSceneProgram(), { scene: 'bad', fileNames: FILE_NAMES });

    expectErrorState(kernel);
    expect(errorOf(kernel)?.line).toBe(12);
    expect(errorOf(kernel)?.fileName).toBe('chuong_1.vns');
  });

  it('TC-07: a reload with other names uses them, and a reload without names forgets the old ones', async () => {
    const program = buildFailingProgramIn(PROJECT_FILE_ID);
    const kernel = createKernel(program);

    const first = await playToError(kernel, program, { [PROJECT_FILE_ID]: 'chuong_1.vns' });
    expect(first.fileName).toBe('chuong_1.vns');

    const renamed = await playToError(kernel, program, { [PROJECT_FILE_ID]: 'mo_dau.vns' });
    expect(renamed.fileName).toBe('mo_dau.vns');

    const unnamed = await playToError(kernel, program);
    expect(unnamed.fileName).toBeUndefined();
    expect(unnamed).not.toHaveProperty('fileId');
  });

  it.each(['file-unknown', 'constructor', 'toString', '__proto__'])(
    'TC-07: a file id without a name (%s) gives no fileName and no fileId',
    async fileId => {
      const program = buildFailingProgramIn(fileId);
      const kernel = createKernel(program);

      const error = await playToError(kernel, program, { [PROJECT_FILE_ID]: 'chuong_1.vns' });

      expect(error.fileName).toBeUndefined();
      expect(error).not.toHaveProperty('fileId');
    },
  );
});
