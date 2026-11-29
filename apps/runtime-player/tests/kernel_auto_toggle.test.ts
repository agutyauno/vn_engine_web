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
