// ============================================================================
// Kiểm tra hành vi Skip trên câu thoại đã đọc trong VNRuntimeKernel.
// Kernel thật + StorageAdapter thật (localStorage jsdom), fake timers.
// ============================================================================
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Instruction } from '@vn-engine/shared-types';
import { VNRuntimeKernel } from '../src/core/VNRuntimeKernel';
import { StorageAdapter } from '../src/adapters/StorageAdapter';
import type { KernelAdapters } from '../src/core/contracts';

const PROJECT_ID = 'kernel-skip-seen-dialogue-test';
const loc = (line: number) => ({ fileId: 'main.vns', line });

/** D1 -> D2 -> D3 -> D4 -> HALT. */
function buildLinearProgram(): Instruction[] {
  return [
    { type: 'SCENE', name: 'start', loc: loc(1) },
    { type: 'DIALOGUE', character: 'narrator', text: 'D1', loc: loc(2) },
    { type: 'DIALOGUE', character: 'narrator', text: 'D2', loc: loc(3) },
    { type: 'DIALOGUE', character: 'narrator', text: 'D3', loc: loc(4) },
    { type: 'DIALOGUE', character: 'narrator', text: 'D4', loc: loc(5) },
    { type: 'HALT', loc: loc(6) },
  ];
}

/** D1 -> D2 -> CHOICE (A/B) -> "Picked A" | "Picked B". */
function buildChoiceProgram(): Instruction[] {
  return [
    { type: 'SCENE', name: 'start', loc: loc(1) },
    { type: 'DIALOGUE', character: 'narrator', text: 'D1', loc: loc(2) },
    { type: 'DIALOGUE', character: 'narrator', text: 'D2', loc: loc(3) },
    {
      type: 'CHOICE',
      choices: [
        { text: 'A', targetScene: 'a' },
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

async function clickThrough(kernel: VNRuntimeKernel): Promise<void> {
  kernel.completeDialogue();
  await kernel.advance();
}

/** Chơi qua D1..D3 để đánh dấu đã đọc (D4 chưa đọc), rồi rollback về D1. */
async function prepareSeenD1ToD3(): Promise<VNRuntimeKernel> {
  const kernel = await startGame(buildLinearProgram());
  await clickThrough(kernel); // -> D2
  await clickThrough(kernel); // -> D3
  expect(text(kernel)).toBe('D3');

  expect(kernel.rollback()).toBe(true); // -> D2
  expect(kernel.rollback()).toBe(true); // -> D1
  expect(text(kernel)).toBe('D1');
  expect(kernel.getState().dialogue.isSeen).toBe(true);
  return kernel;
}

describe('VNRuntimeKernel skip seen dialogue', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('SKIP-01: toggleSkip at seen D1 advances to unseen D4, stops in NORMAL mode with isComplete false', async () => {
    const kernel = await prepareSeenD1ToD3();

    kernel.toggleSkip();
    expect(mode(kernel)).toBe('SKIP');

    await vi.runAllTimersAsync();
    expect(text(kernel)).toBe('D4');
    expect(mode(kernel)).toBe('NORMAL');
    expect(kernel.getState().dialogue.isComplete).toBe(false);

    // Không còn tự chạy tiếp sau khi dừng ở câu chưa đọc.
    await vi.advanceTimersByTimeAsync(5000);
    expect(text(kernel)).toBe('D4');
    expect(mode(kernel)).toBe('NORMAL');
  });

  it('SKIP-02: toggleSkip on a seen line sets dialogue.isComplete to true immediately', async () => {
    const kernel = await prepareSeenD1ToD3();
    // Tiến tới D2 (đã đọc) để dialogue.isComplete bắt đầu ở trạng thái chưa gõ xong.
    await clickThrough(kernel);
    expect(text(kernel)).toBe('D2');
    expect(kernel.getState().dialogue.isSeen).toBe(true);
    expect(kernel.getState().dialogue.isComplete).toBe(false);

    kernel.toggleSkip();
    expect(mode(kernel)).toBe('SKIP');
    expect(kernel.getState().dialogue.isComplete).toBe(true);
  });

  it('SKIP-03: turning Skip off upon reaching D2 keeps D2 complete in NORMAL mode without advancing further', async () => {
    const kernel = await prepareSeenD1ToD3();

    let sawD2DuringSkip = false;
    const unsubscribe = kernel.subscribe(state => {
      if (state.dialogue.rawText === 'D2' && state.playbackMode === 'SKIP') {
        sawD2DuringSkip = true;
        unsubscribe();
        kernel.toggleSkip();
      }
    });

    kernel.toggleSkip();
    await vi.runAllTimersAsync();

    expect(sawD2DuringSkip).toBe(true);
    expect(text(kernel)).toBe('D2');
    expect(kernel.getState().dialogue.isComplete).toBe(true);
    expect(mode(kernel)).toBe('NORMAL');

    await vi.runAllTimersAsync();
    expect(text(kernel)).toBe('D2');
    expect(mode(kernel)).toBe('NORMAL');
  });

  it('SKIP-04: Skip stops at CHOICE after seen lines with activeChoices non-null and NORMAL mode', async () => {
    const kernel = await startGame(buildChoiceProgram());
    await clickThrough(kernel); // -> D2
    await clickThrough(kernel); // -> CHOICE
    expect(kernel.getState().activeChoices).toHaveLength(2);

    expect(kernel.rollback()).toBe(true); // -> D2
    expect(kernel.rollback()).toBe(true); // -> D1
    expect(text(kernel)).toBe('D1');
    expect(kernel.getState().activeChoices).toBeNull();

    kernel.toggleSkip();
    await vi.runAllTimersAsync();

    expect(kernel.getState().activeChoices).not.toBeNull();
    expect(kernel.getState().activeChoices).toHaveLength(2);
    expect(mode(kernel)).toBe('NORMAL');
  });

  it('SKIP-05: opening settings modal during Skip pauses at current line until closeModal, then resumes to D4', async () => {
    const kernel = await prepareSeenD1ToD3();

    kernel.toggleSkip();
    kernel.openModal('settings');

    await vi.runAllTimersAsync();
    expect(text(kernel)).toBe('D1');
    expect(mode(kernel)).toBe('SKIP');

    kernel.closeModal();
    await vi.runAllTimersAsync();
    expect(text(kernel)).toBe('D4');
    expect(mode(kernel)).toBe('NORMAL');
  });

  it('SKIP-06: startHeldSkip on seen line advances automatically and endHeldSkip stops at current line', async () => {
    const kernel = await prepareSeenD1ToD3();

    let sawD2 = false;
    const unsubscribe = kernel.subscribe(state => {
      if (state.dialogue.rawText === 'D2' && state.playbackMode === 'SKIP') {
        sawD2 = true;
        unsubscribe();
        kernel.endHeldSkip();
      }
    });

    kernel.startHeldSkip();
    expect(mode(kernel)).toBe('SKIP');

    await vi.runAllTimersAsync();
    expect(sawD2).toBe(true);
    expect(text(kernel)).toBe('D2');
    expect(mode(kernel)).toBe('NORMAL');

    await vi.runAllTimersAsync();
    expect(text(kernel)).toBe('D2');
    expect(mode(kernel)).toBe('NORMAL');
  });

  it('SKIP-07: toggleSkip on an unseen line does not advance automatically', async () => {
    const kernel = await startGame(buildLinearProgram());
    expect(text(kernel)).toBe('D1');
    expect(kernel.getState().dialogue.isSeen).toBe(false);

    kernel.toggleSkip();
    expect(mode(kernel)).toBe('SKIP');

    await vi.runAllTimersAsync();
    expect(text(kernel)).toBe('D1');
    expect(mode(kernel)).toBe('SKIP');
  });

  it('SKIP-08: toggleSkip off while modal is open clears held skip and stays at D1 after closeModal', async () => {
    const kernel = await prepareSeenD1ToD3();

    kernel.toggleSkip();
    kernel.openModal('settings');

    // Cho skipTimer chạy khi modal đang mở để bước Skip bị giữ lại.
    await vi.runAllTimersAsync();
    expect(text(kernel)).toBe('D1');
    expect(mode(kernel)).toBe('SKIP');

    kernel.toggleSkip();
    expect(mode(kernel)).toBe('NORMAL');

    kernel.closeModal();
    await vi.runAllTimersAsync();
    expect(text(kernel)).toBe('D1');
    expect(mode(kernel)).toBe('NORMAL');
  });

  it('SKIP-09: endHeldSkip while modal is open clears held skip and stays at D1 after closeModal', async () => {
    const kernel = await prepareSeenD1ToD3();

    kernel.startHeldSkip();
    kernel.openModal('settings');

    // Cho skipTimer chạy khi modal đang mở để bước Skip bị giữ lại.
    await vi.runAllTimersAsync();
    expect(text(kernel)).toBe('D1');
    expect(mode(kernel)).toBe('SKIP');

    kernel.endHeldSkip();
    expect(mode(kernel)).toBe('NORMAL');

    kernel.closeModal();
    await vi.runAllTimersAsync();
    expect(text(kernel)).toBe('D1');
    expect(mode(kernel)).toBe('NORMAL');
  });

  it('SKIP-10: held Wait advance still runs after closeModal in NORMAL mode', async () => {
    const program: Instruction[] = [
      { type: 'SCENE', name: 'start', loc: loc(1) },
      { type: 'DIALOGUE', character: 'narrator', text: 'D1', loc: loc(2) },
      { type: 'WAIT', duration: 1, loc: loc(3) },
      { type: 'DIALOGUE', character: 'narrator', text: 'D2', loc: loc(4) },
      { type: 'HALT', loc: loc(5) },
    ];
    const kernel = await startGame(program);
    expect(text(kernel)).toBe('D1');
    expect(mode(kernel)).toBe('NORMAL');

    await clickThrough(kernel);
    expect(text(kernel)).toBe('D1');

    kernel.openModal('settings');
    // Hết thời gian WAIT khi modal đang mở: bước advance phải được giữ lại.
    await vi.runAllTimersAsync();
    expect(text(kernel)).toBe('D1');

    kernel.closeModal();
    await vi.runAllTimersAsync();
    expect(text(kernel)).toBe('D2');
    expect(mode(kernel)).toBe('NORMAL');
  });
});
