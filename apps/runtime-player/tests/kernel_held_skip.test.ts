// ============================================================================
// TASK-player-ui-redesign, Pha 3: skip trong lúc giữ phím (AC-12).
// Spec: docs/tasks/TASK-player-ui-redesign.md §2 AC-12, §4.1 (kernel startHeldSkip/endHeldSkip),
//       §4.2 "Skip giữ phím", §5 TC-20..TC-22.
//
// Kernel thật + StorageAdapter thật (localStorage của jsdom, gắn trong tests/setup.ts).
// localStorage được xoá trước mỗi test nên mọi câu thoại đều "chưa đọc" lúc bắt đầu:
// kernel tự dừng SKIP khi gặp câu chưa đọc hoặc lựa chọn (handleDialogue/handleChoice).
// ============================================================================
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { ExpressionAST, Instruction } from '@vn-engine/shared-types';
import { VNRuntimeKernel } from '../src/core/VNRuntimeKernel';
import { StorageAdapter } from '../src/adapters/StorageAdapter';
import type { KernelAdapters } from '../src/core/contracts';

const PROJECT_ID = 'kernel-held-skip-test';
const loc = (line: number) => ({ fileId: 'main.vns', line });

/** D1 -> D2 -> D3 -> HALT. */
function buildLinearProgram(): Instruction[] {
  return [
    { type: 'SCENE', name: 'start', loc: loc(1) },
    { type: 'DIALOGUE', character: 'narrator', text: 'D1', loc: loc(2) },
    { type: 'DIALOGUE', character: 'narrator', text: 'D2', loc: loc(3) },
    { type: 'DIALOGUE', character: 'narrator', text: 'D3', loc: loc(4) },
    { type: 'HALT', loc: loc(5) },
  ];
}

/** D1 -> choice (A/B) -> "Picked A" | "Picked B". */
function buildChoiceProgram(): Instruction[] {
  return [
    { type: 'SCENE', name: 'start', loc: loc(1) },
    { type: 'DIALOGUE', character: 'narrator', text: 'D1', loc: loc(2) },
    {
      type: 'CHOICE',
      choices: [
        { text: 'A', targetScene: 'a' },
        { text: 'B', targetScene: 'b' },
      ],
      loc: loc(3),
    },
    { type: 'SCENE', name: 'a', loc: loc(4) },
    { type: 'DIALOGUE', character: 'narrator', text: 'Picked A', loc: loc(5) },
    { type: 'HALT', loc: loc(6) },
    { type: 'SCENE', name: 'b', loc: loc(7) },
    { type: 'DIALOGUE', character: 'narrator', text: 'Picked B', loc: loc(8) },
    { type: 'HALT', loc: loc(9) },
  ];
}

/** D1 -> ASSIGN x = missing (ném VariableNotFoundError) -> D2. */
function buildFailingProgram(): Instruction[] {
  const missing: ExpressionAST = { type: 'Identifier', name: 'missing' };
  return [
    { type: 'SCENE', name: 'start', loc: loc(1) },
    { type: 'DIALOGUE', character: 'narrator', text: 'D1', loc: loc(2) },
    { type: 'ASSIGN', variable: 'x', value: missing, loc: loc(3) },
    { type: 'DIALOGUE', character: 'narrator', text: 'D2', loc: loc(4) },
  ];
}

function createAdapters(): KernelAdapters {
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

async function startGame(program: Instruction[]): Promise<VNRuntimeKernel> {
  const kernel = new VNRuntimeKernel(program, createAdapters(), { initialMode: 'TITLE' });
  await kernel.startNewGame();
  return kernel;
}

const mode = (kernel: VNRuntimeKernel) => kernel.getState().playbackMode;
const text = (kernel: VNRuntimeKernel) => kernel.getState().dialogue.rawText;
const delayOf = (kernel: VNRuntimeKernel) => kernel.getState().settings.autoDelayMs;

async function clickThrough(kernel: VNRuntimeKernel): Promise<void> {
  kernel.completeDialogue();
  await kernel.advance();
}

describe('VNRuntimeKernel held skip (TASK-player-ui-redesign AC-12)', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  // --------------------------------------------------------------------------
  // TC-20 (Happy)
  // --------------------------------------------------------------------------
  it('TC-20: from NORMAL, startHeldSkip switches to SKIP and endHeldSkip returns to NORMAL', async () => {
    const kernel = await startGame(buildLinearProgram());
    expect(mode(kernel)).toBe('NORMAL');

    kernel.startHeldSkip();
    expect(mode(kernel)).toBe('SKIP');

    kernel.endHeldSkip();
    expect(mode(kernel)).toBe('NORMAL');
  });

  it('TC-20: from AUTO, startHeldSkip switches to SKIP and cancels the pending auto advance', async () => {
    const kernel = await startGame(buildLinearProgram());
    kernel.toggleAuto();
    kernel.completeDialogue(); // AUTO đặt hẹn giờ tiến câu
    expect(mode(kernel)).toBe('AUTO');

    kernel.startHeldSkip();
    expect(mode(kernel)).toBe('SKIP');

    await vi.advanceTimersByTimeAsync(delayOf(kernel) * 3);
    expect(text(kernel)).toBe('D1');
  });

  it('TC-20: from AUTO, endHeldSkip returns to NORMAL (not AUTO) and no auto advance fires', async () => {
    const kernel = await startGame(buildLinearProgram());
    kernel.toggleAuto();
    kernel.completeDialogue();

    kernel.startHeldSkip();
    kernel.endHeldSkip();
    expect(mode(kernel)).toBe('NORMAL');

    await vi.advanceTimersByTimeAsync(delayOf(kernel) * 3);
    expect(text(kernel)).toBe('D1');
    expect(mode(kernel)).toBe('NORMAL');
  });

  // --------------------------------------------------------------------------
  // TC-21 (Edge)
  // --------------------------------------------------------------------------
  it('TC-21: when already SKIP via toggleSkip, startHeldSkip changes nothing and endHeldSkip keeps SKIP', async () => {
    const kernel = await startGame(buildLinearProgram());
    kernel.toggleSkip();
    expect(mode(kernel)).toBe('SKIP');

    kernel.startHeldSkip();
    expect(mode(kernel)).toBe('SKIP');

    kernel.endHeldSkip();
    expect(mode(kernel)).toBe('SKIP');
  });

  it('TC-21: toggleSkip while held (to NORMAL) clears the hold, so endHeldSkip changes nothing', async () => {
    const kernel = await startGame(buildLinearProgram());
    kernel.startHeldSkip();
    expect(mode(kernel)).toBe('SKIP');

    kernel.toggleSkip();
    expect(mode(kernel)).toBe('NORMAL');

    kernel.endHeldSkip();
    expect(mode(kernel)).toBe('NORMAL');
  });

  it('TC-21: toggleSkip twice while held (back to SKIP) clears the hold, so endHeldSkip keeps SKIP', async () => {
    const kernel = await startGame(buildLinearProgram());
    kernel.startHeldSkip();

    kernel.toggleSkip(); // NORMAL
    kernel.toggleSkip(); // SKIP bật bằng Tab/S, không còn là skip do giữ phím
    expect(mode(kernel)).toBe('SKIP');

    kernel.endHeldSkip();
    expect(mode(kernel)).toBe('SKIP');
  });

  it('TC-21: endHeldSkip without a prior startHeldSkip changes nothing (NORMAL, SKIP, AUTO)', async () => {
    const kernel = await startGame(buildLinearProgram());

    kernel.endHeldSkip();
    expect(mode(kernel)).toBe('NORMAL');

    kernel.toggleSkip();
    kernel.endHeldSkip();
    expect(mode(kernel)).toBe('SKIP');

    kernel.toggleSkip(); // NORMAL
    kernel.toggleAuto();
    kernel.endHeldSkip();
    expect(mode(kernel)).toBe('AUTO');
  });

  // --------------------------------------------------------------------------
  // TC-22 (Edge)
  // --------------------------------------------------------------------------
  it('TC-22: kernel stops skip at an unread line while held; endHeldSkip leaves NORMAL and the next hold still works', async () => {
    const kernel = await startGame(buildLinearProgram());
    kernel.startHeldSkip();
    expect(mode(kernel)).toBe('SKIP');

    await clickThrough(kernel); // D2 chưa đọc -> kernel tự về NORMAL
    expect(text(kernel)).toBe('D2');
    expect(mode(kernel)).toBe('NORMAL');

    kernel.endHeldSkip();
    expect(mode(kernel)).toBe('NORMAL');

    kernel.startHeldSkip();
    expect(mode(kernel)).toBe('SKIP');
    kernel.endHeldSkip();
    expect(mode(kernel)).toBe('NORMAL');
  });

  it('TC-22: kernel stops skip at a choice while held; endHeldSkip leaves NORMAL and the next hold still works', async () => {
    const kernel = await startGame(buildChoiceProgram());
    kernel.startHeldSkip();
    expect(mode(kernel)).toBe('SKIP');

    await clickThrough(kernel); // lựa chọn -> kernel tự về NORMAL
    expect(kernel.getState().activeChoices).toHaveLength(2);
    expect(mode(kernel)).toBe('NORMAL');

    kernel.endHeldSkip();
    expect(mode(kernel)).toBe('NORMAL');
    expect(kernel.getState().activeChoices).toHaveLength(2);

    await kernel.selectChoice(0);
    expect(text(kernel)).toBe('Picked A');
    kernel.startHeldSkip();
    expect(mode(kernel)).toBe('SKIP');
    kernel.endHeldSkip();
    expect(mode(kernel)).toBe('NORMAL');
  });

  it('TC-22: with a runtime error, startHeldSkip and endHeldSkip do not change playbackMode', async () => {
    const kernel = await startGame(buildFailingProgram());
    await clickThrough(kernel); // ASSIGN lỗi -> trạng thái lỗi runtime
    expect(kernel.getState().activeModal).toBe('runtime_error');
    expect(mode(kernel)).toBe('NORMAL');

    kernel.startHeldSkip();
    expect(mode(kernel)).toBe('NORMAL');

    kernel.endHeldSkip();
    expect(mode(kernel)).toBe('NORMAL');
    expect(kernel.getState().activeModal).toBe('runtime_error');
  });

  it('TC-22: held skip that runs into a runtime error ends in NORMAL and endHeldSkip keeps it', async () => {
    const kernel = await startGame(buildFailingProgram());
    kernel.startHeldSkip();
    expect(mode(kernel)).toBe('SKIP');

    await clickThrough(kernel);
    expect(kernel.getState().activeModal).toBe('runtime_error');
    expect(mode(kernel)).toBe('NORMAL');

    kernel.endHeldSkip();
    expect(mode(kernel)).toBe('NORMAL');
  });
});
