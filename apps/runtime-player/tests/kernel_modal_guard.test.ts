// Kernel chặn advance()/selectChoice() khi modal (trừ inspect) hoặc hộp xác nhận đang mở,
// giữ hẹn giờ Auto/Wait tới khi modal đóng, và toggleSkip AUTO -> SKIP huỷ hẹn giờ auto.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Instruction } from '@vn-engine/shared-types';
import { VNRuntimeKernel } from '../src/core/VNRuntimeKernel';
import { StorageAdapter } from '../src/adapters/StorageAdapter';
import type { KernelAdapters } from '../src/core/contracts';

const PROJECT_ID = 'kernel-modal-guard-test';
const loc = (line: number) => ({ fileId: 'main.vns', line });

/** D1 -> D2 -> choice (A/B) -> scene a: "Picked A" | scene b: "Picked B". */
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

/** D1 -> wait 1s -> D2. */
function buildWaitProgram(): Instruction[] {
  return [
    { type: 'SCENE', name: 'start', loc: loc(1) },
    { type: 'DIALOGUE', character: 'narrator', text: 'D1', loc: loc(2) },
    { type: 'WAIT', duration: 1, loc: loc(3) },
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
      setVolume: vi.fn(),
      setMute: vi.fn(),
      playVoice: vi.fn(),
    },
    storage: new StorageAdapter({ projectId: PROJECT_ID }),
  };
}

function createKernel(program: Instruction[]): VNRuntimeKernel {
  return new VNRuntimeKernel(program, createAdapters(), { initialMode: 'TITLE' });
}

const text = (kernel: VNRuntimeKernel) => kernel.getState().dialogue.rawText;

async function reachChoice(kernel: VNRuntimeKernel): Promise<void> {
  await kernel.startNewGame();
  kernel.completeDialogue();
  await kernel.advance();
  kernel.completeDialogue();
  await kernel.advance();
  expect(kernel.getState().activeChoices).not.toBeNull();
}

describe('VNRuntimeKernel: modal guard for advance/selectChoice', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('advance() does nothing while a menu modal is open', async () => {
    const kernel = createKernel(buildChoiceProgram());
    await kernel.startNewGame();
    kernel.completeDialogue();

    kernel.openModal('settings');
    await kernel.advance();
    expect(text(kernel)).toBe('D1');

    kernel.closeModal();
    await kernel.advance();
    expect(text(kernel)).toBe('D2');
  });

  it('advance() does nothing while the quick-load confirm is pending', async () => {
    const kernel = createKernel(buildChoiceProgram());
    await kernel.startNewGame();
    await kernel.quickSave();
    kernel.completeDialogue();

    await kernel.quickLoad();
    expect(kernel.getState().pendingConfirm).toBe('quick_load_overwrite');

    await kernel.advance();
    expect(text(kernel)).toBe('D1');
  });

  it('advance() still works while an inspect modal is open', async () => {
    // inspect blocks contain dialogue, so the story must keep moving under it
    const kernel = createKernel([
      { type: 'SCENE', name: 'start', loc: loc(1) },
      { type: 'INSPECT_BEGIN', assetId: 'clue', title: 'Clue', loc: loc(2) },
      { type: 'DIALOGUE', character: 'narrator', text: 'I1', loc: loc(3) },
      { type: 'DIALOGUE', character: 'narrator', text: 'I2', loc: loc(4) },
      { type: 'INSPECT_END', loc: loc(5) },
    ]);
    await kernel.startNewGame();
    expect(kernel.getState().activeModal).toBe('inspect');
    expect(text(kernel)).toBe('I1');

    kernel.completeDialogue();
    await kernel.advance();
    expect(text(kernel)).toBe('I2');
  });

  it('advance() does nothing while the desync modal is open', async () => {
    const kernelA = createKernel(buildChoiceProgram());
    await kernelA.startNewGame();
    await kernelA.saveSlot(1);

    const changed = buildChoiceProgram();
    changed[1] = { type: 'DIALOGUE', character: 'narrator', text: 'D1 edited', loc: loc(2) };
    const kernelB = createKernel(changed);
    await kernelB.startNewGame();
    await kernelB.loadSlot(1);
    expect(kernelB.getState().activeModal).toBe('desync');

    const before = text(kernelB);
    kernelB.completeDialogue();
    await kernelB.advance();
    expect(text(kernelB)).toBe(before);
    expect(kernelB.getState().activeModal).toBe('desync');
  });

  it('selectChoice() does nothing while a menu modal is open', async () => {
    const kernel = createKernel(buildChoiceProgram());
    await reachChoice(kernel);

    kernel.openModal('save');
    await kernel.selectChoice(1);
    expect(kernel.getState().activeChoices).toHaveLength(2);
    expect(text(kernel)).toBe('D2');

    kernel.closeModal();
    await kernel.selectChoice(1);
    expect(kernel.getState().activeChoices).toBeNull();
    expect(text(kernel)).toBe('Picked B');
  });

  it('selectChoice() does nothing while the quick-load confirm is pending', async () => {
    const kernel = createKernel(buildChoiceProgram());
    await reachChoice(kernel);
    await kernel.quickSave();

    await kernel.quickLoad();
    expect(kernel.getState().pendingConfirm).toBe('quick_load_overwrite');

    await kernel.selectChoice(0);
    expect(kernel.getState().activeChoices).toHaveLength(2);
  });

  it('an Auto advance due while a modal is open waits one more auto delay after the modal closes', async () => {
    vi.useFakeTimers();
    const kernel = createKernel(buildChoiceProgram());
    await kernel.startNewGame();
    kernel.toggleAuto();
    kernel.completeDialogue(); // schedules the auto advance

    kernel.openModal('backlog');
    await vi.advanceTimersByTimeAsync(kernel.getState().settings.autoDelayMs + 50);
    expect(text(kernel)).toBe('D1');

    kernel.closeModal();
    const delay = kernel.getState().settings.autoDelayMs;
    await vi.advanceTimersByTimeAsync(delay - 10);
    expect(text(kernel)).toBe('D1');

    await vi.advanceTimersByTimeAsync(20);
    expect(text(kernel)).toBe('D2');
  });

  it('a held Auto advance is held again if a modal reopens during the extra delay', async () => {
    vi.useFakeTimers();
    const kernel = createKernel(buildChoiceProgram());
    await kernel.startNewGame();
    kernel.toggleAuto();
    kernel.completeDialogue();
    const delay = kernel.getState().settings.autoDelayMs;

    kernel.openModal('backlog');
    await vi.advanceTimersByTimeAsync(delay + 50);
    kernel.closeModal();
    await vi.advanceTimersByTimeAsync(delay / 2);
    kernel.openModal('settings');
    await vi.advanceTimersByTimeAsync(delay);
    expect(text(kernel)).toBe('D1');

    kernel.closeModal();
    await vi.advanceTimersByTimeAsync(delay + 10);
    expect(text(kernel)).toBe('D2');
  });

  it('switching AUTO to SKIP while an Auto advance is held drops it', async () => {
    vi.useFakeTimers();
    const kernel = createKernel(buildChoiceProgram());
    await kernel.startNewGame();
    kernel.toggleAuto();
    kernel.completeDialogue();
    const delay = kernel.getState().settings.autoDelayMs;

    kernel.openModal('backlog');
    await vi.advanceTimersByTimeAsync(delay + 50);
    kernel.toggleSkip(); // AUTO -> SKIP while the advance is held
    kernel.closeModal();
    await vi.advanceTimersByTimeAsync(delay + 10);
    expect(text(kernel)).toBe('D1');
  });

  it('a wait that ends while a modal is open continues after the modal closes', async () => {
    vi.useFakeTimers();
    const kernel = createKernel(buildWaitProgram());
    await kernel.startNewGame();
    kernel.completeDialogue();
    await kernel.advance(); // reaches the wait

    kernel.openModal('settings');
    await vi.advanceTimersByTimeAsync(1100);
    expect(text(kernel)).toBe('D1');

    kernel.closeModal();
    await vi.advanceTimersByTimeAsync(0);
    expect(text(kernel)).toBe('D2');
  });

  it('an Auto advance held by the quick-load confirm waits one more auto delay after the confirm is cancelled', async () => {
    vi.useFakeTimers();
    const kernel = createKernel(buildChoiceProgram());
    await kernel.startNewGame();
    await kernel.quickSave();
    kernel.toggleAuto();
    kernel.completeDialogue();

    await kernel.quickLoad();
    await vi.advanceTimersByTimeAsync(kernel.getState().settings.autoDelayMs + 50);
    expect(text(kernel)).toBe('D1');

    kernel.cancelPending();
    const delay = kernel.getState().settings.autoDelayMs;
    await vi.advanceTimersByTimeAsync(delay - 10);
    expect(text(kernel)).toBe('D1');

    await vi.advanceTimersByTimeAsync(20);
    expect(text(kernel)).toBe('D2');
  });

  it('toggleSkip() from AUTO to SKIP cancels the pending auto advance', async () => {
    vi.useFakeTimers();
    const kernel = createKernel(buildChoiceProgram());
    await kernel.startNewGame();
    kernel.toggleAuto();
    kernel.completeDialogue(); // schedules the auto advance

    kernel.toggleSkip(); // AUTO -> SKIP
    kernel.toggleSkip(); // SKIP -> NORMAL
    expect(kernel.getState().playbackMode).toBe('NORMAL');

    await vi.advanceTimersByTimeAsync(kernel.getState().settings.autoDelayMs + 50);
    expect(text(kernel)).toBe('D1');
  });
});
