// Bật Auto khi câu thoại đã hiện xong thì Auto bắt đầu đếm ngay, không đợi người chơi bấm sang câu kế.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Instruction } from '@vn-engine/shared-types';
import { VNRuntimeKernel } from '../src/core/VNRuntimeKernel';
import { StorageAdapter } from '../src/adapters/StorageAdapter';
import type { KernelAdapters } from '../src/core/contracts';

const PROJECT_ID = 'kernel-auto-toggle-test';
const loc = (line: number) => ({ fileId: 'main.vns', line });

/** D1 -> wait 5s -> D2 -> choice (A/B) -> "Picked A" | "Picked B". */
function buildProgram(): Instruction[] {
  return [
    { type: 'SCENE', name: 'start', loc: loc(1) },
    { type: 'DIALOGUE', character: 'narrator', text: 'D1', loc: loc(2) },
    { type: 'WAIT', duration: 5, loc: loc(3) },
    { type: 'DIALOGUE', character: 'narrator', text: 'D2', loc: loc(4) },
    {
      type: 'CHOICE',
      choices: [
        { text: 'A', targetScene: 'a' },
        { text: 'B', targetScene: 'b' },
      ],
      loc: loc(5),
    },
    { type: 'SCENE', name: 'a', loc: loc(6) },
    { type: 'DIALOGUE', character: 'narrator', text: 'Picked A', loc: loc(7) },
    { type: 'HALT', loc: loc(8) },
    { type: 'SCENE', name: 'b', loc: loc(9) },
    { type: 'DIALOGUE', character: 'narrator', text: 'Picked B', loc: loc(10) },
    { type: 'HALT', loc: loc(11) },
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

function createKernel(): VNRuntimeKernel {
  return new VNRuntimeKernel(buildProgram(), createAdapters(), { initialMode: 'TITLE' });
}

const text = (kernel: VNRuntimeKernel) => kernel.getState().dialogue.rawText;
const delayOf = (kernel: VNRuntimeKernel) => kernel.getState().settings.autoDelayMs;

describe('VNRuntimeKernel: turning Auto on', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('starts the auto countdown when the current line is already complete', async () => {
    const kernel = createKernel();
    await kernel.startNewGame();
    kernel.completeDialogue();

    kernel.toggleAuto();
    await vi.advanceTimersByTimeAsync(delayOf(kernel) - 10);
    expect(text(kernel)).toBe('D1');

    await vi.advanceTimersByTimeAsync(20);
    // D1 -> wait: the line stays until the wait ends
    await vi.advanceTimersByTimeAsync(5000);
    expect(text(kernel)).toBe('D2');
  });

  it('does not start a countdown while the line is still typing', async () => {
    const kernel = createKernel();
    await kernel.startNewGame();

    kernel.toggleAuto();
    await vi.advanceTimersByTimeAsync(delayOf(kernel) * 3);
    expect(text(kernel)).toBe('D1');
  });

  it('does not cut a running wait short', async () => {
    const kernel = createKernel();
    await kernel.startNewGame();
    kernel.completeDialogue();
    await kernel.advance(); // reaches the 5s wait, D1 stays on screen and complete

    kernel.toggleAuto();
    await vi.advanceTimersByTimeAsync(delayOf(kernel) + 50);
    expect(text(kernel)).toBe('D1');

    await vi.advanceTimersByTimeAsync(5000);
    expect(text(kernel)).toBe('D2');
  });

  it('does not advance past an open choice menu', async () => {
    const kernel = createKernel();
    await kernel.startNewGame();
    kernel.completeDialogue();
    await kernel.advance();
    await vi.advanceTimersByTimeAsync(5000); // wait ends -> D2
    kernel.completeDialogue();
    await kernel.advance(); // choice menu
    expect(kernel.getState().activeChoices).toHaveLength(2);

    kernel.toggleAuto();
    await vi.advanceTimersByTimeAsync(delayOf(kernel) * 3);
    expect(kernel.getState().activeChoices).toHaveLength(2);
    expect(text(kernel)).toBe('D2');
  });

  it('turning Auto off cancels the countdown it started', async () => {
    const kernel = createKernel();
    await kernel.startNewGame();
    kernel.completeDialogue();

    kernel.toggleAuto();
    kernel.toggleAuto();
    await vi.advanceTimersByTimeAsync(delayOf(kernel) * 3);
    expect(text(kernel)).toBe('D1');
  });
});

/** PAUSE -> D2 -> D3 -> HALT: dừng ở PAUSE nên Skip hẹn bước 0ms mà không cần câu đã đọc. */
function buildPauseProgram(): Instruction[] {
  return [
    { type: 'SCENE', name: 'start', loc: loc(1) },
    { type: 'PAUSE', loc: loc(2) },
    { type: 'DIALOGUE', character: 'narrator', text: 'D2', loc: loc(3) },
    { type: 'DIALOGUE', character: 'narrator', text: 'D3', loc: loc(4) },
    { type: 'HALT', loc: loc(5) },
  ];
}

async function startAtPause(): Promise<VNRuntimeKernel> {
  const kernel = new VNRuntimeKernel(buildPauseProgram(), createAdapters(), {
    initialMode: 'TITLE',
  });
  await kernel.startNewGame();
  expect(kernel.getState().isAwaitingPauseAdvance).toBe(true);
  return kernel;
}

describe('VNRuntimeKernel: switching straight from Skip to Auto', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('SKA-01: cancels the pending 0ms skip step and waits for the auto delay', async () => {
    const kernel = await startAtPause();

    kernel.toggleSkip(); // hẹn bước Skip 0ms
    kernel.toggleAuto(); // chuyển thẳng sang Auto trước khi bước Skip chạy
    expect(kernel.getState().playbackMode).toBe('AUTO');

    await vi.advanceTimersByTimeAsync(delayOf(kernel) - 10);
    expect(kernel.getState().isAwaitingPauseAdvance).toBe(true);
    expect(text(kernel)).toBe('');

    await vi.advanceTimersByTimeAsync(20);
    expect(text(kernel)).toBe('D2');
  });

  it('SKA-02: drops a skip step held by an open modal, so closing it waits for the auto delay', async () => {
    const kernel = await startAtPause();

    kernel.toggleSkip();
    kernel.openModal('settings');
    await vi.advanceTimersByTimeAsync(0); // bước Skip chạy khi modal mở nên bị giữ lại

    kernel.toggleAuto();
    kernel.closeModal();
    await vi.advanceTimersByTimeAsync(0);
    expect(kernel.getState().isAwaitingPauseAdvance).toBe(true);
    expect(text(kernel)).toBe('');

    await vi.advanceTimersByTimeAsync(delayOf(kernel) + 10);
    expect(text(kernel)).toBe('D2');
  });
});
