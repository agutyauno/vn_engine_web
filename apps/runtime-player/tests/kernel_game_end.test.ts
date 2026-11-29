// Hết kịch bản (lệnh HALT hoặc chạy hết chương trình): sau khi người chơi bấm qua câu cuối,
// kernel đưa về màn hình title, cả khi chơi thường lẫn khi xem trước từ editor.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Instruction } from '@vn-engine/shared-types';
import { VNRuntimeKernel } from '../src/core/VNRuntimeKernel';
import { StorageAdapter } from '../src/adapters/StorageAdapter';
import type { KernelAdapters } from '../src/core/contracts';

const PROJECT_ID = 'kernel-game-end-test';
const loc = (line: number) => ({ fileId: 'main.vns', line });

function withHalt(): Instruction[] {
  return [
    { type: 'SCENE', name: 'start', loc: loc(1) },
    { type: 'DIALOGUE', character: 'narrator', text: 'First', loc: loc(2) },
    { type: 'DIALOGUE', character: 'narrator', text: 'The end', loc: loc(3) },
    { type: 'HALT', loc: loc(4) },
  ];
}

/** Không có HALT: chương trình chạy hết lệnh cuối. */
function withoutHalt(): Instruction[] {
  return [
    { type: 'SCENE', name: 'start', loc: loc(1) },
    { type: 'DIALOGUE', character: 'narrator', text: 'Only line', loc: loc(2) },
  ];
}

/** Hai scene: preview bắt đầu ở scene "epilogue". */
function twoScenes(): Instruction[] {
  return [
    { type: 'SCENE', name: 'start', loc: loc(1) },
    { type: 'DIALOGUE', character: 'narrator', text: 'Opening', loc: loc(2) },
    { type: 'HALT', loc: loc(3) },
    { type: 'SCENE', name: 'epilogue', loc: loc(4) },
    { type: 'DIALOGUE', character: 'narrator', text: 'Epilogue line', loc: loc(5) },
    { type: 'HALT', loc: loc(6) },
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

const text = (kernel: VNRuntimeKernel) => kernel.getState().dialogue.rawText;

async function clickThrough(kernel: VNRuntimeKernel): Promise<void> {
  kernel.completeDialogue();
  await kernel.advance();
}

describe('VNRuntimeKernel: game end returns to the title screen', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('stays on the last line until the player clicks, then shows the title (HALT)', async () => {
    const kernel = new VNRuntimeKernel(withHalt(), createAdapters(), { initialMode: 'TITLE' });
    await kernel.startNewGame();
    await clickThrough(kernel);

    expect(kernel.getState().mode).toBe('GAMEPLAY');
    expect(text(kernel)).toBe('The end');
    expect(kernel.getState().dialogue.isVisible).toBe(true);

    await clickThrough(kernel);

    const state = kernel.getState();
    expect(state.mode).toBe('TITLE');
    expect(state.dialogue.isVisible).toBe(false);
    expect(state.activeModal).toBe('none');
    expect(state.playbackMode).toBe('NORMAL');
  });

  it('returns to the title when the program runs past its last instruction', async () => {
    const kernel = new VNRuntimeKernel(withoutHalt(), createAdapters(), { initialMode: 'TITLE' });
    await kernel.startNewGame();
    expect(text(kernel)).toBe('Only line');

    await clickThrough(kernel);
    expect(kernel.getState().mode).toBe('TITLE');
  });

  it('can start a new game again from the title after the end', async () => {
    const kernel = new VNRuntimeKernel(withHalt(), createAdapters(), { initialMode: 'TITLE' });
    await kernel.startNewGame();
    await clickThrough(kernel);
    await clickThrough(kernel);
    expect(kernel.getState().mode).toBe('TITLE');

    await kernel.startNewGame();
    expect(kernel.getState().mode).toBe('GAMEPLAY');
    expect(text(kernel)).toBe('First');
  });

  it('in Auto mode the auto-advance past the last line also returns to the title', async () => {
    vi.useFakeTimers();
    const kernel = new VNRuntimeKernel(withoutHalt(), createAdapters(), { initialMode: 'TITLE' });
    await kernel.startNewGame();
    kernel.toggleAuto();
    kernel.completeDialogue();

    await vi.advanceTimersByTimeAsync(kernel.getState().settings.autoDelayMs + 50);
    expect(kernel.getState().mode).toBe('TITLE');
    expect(kernel.getState().playbackMode).toBe('NORMAL');
  });

  it('editor preview started from a scene returns to the title at the end', async () => {
    const kernel = new VNRuntimeKernel(twoScenes(), createAdapters(), { initialMode: 'STANDBY' });
    await kernel.loadProgram(twoScenes(), { scene: 'epilogue' });
    expect(kernel.getState().mode).toBe('GAMEPLAY');
    expect(text(kernel)).toBe('Epilogue line');

    await clickThrough(kernel);
    expect(kernel.getState().mode).toBe('TITLE');
  });

  it('editor preview started from the title returns to the title at the end', async () => {
    const kernel = new VNRuntimeKernel(withHalt(), createAdapters(), { initialMode: 'STANDBY' });
    await kernel.loadProgram(withHalt(), { startAtTitle: true });
    expect(kernel.getState().mode).toBe('TITLE');

    await kernel.startNewGame();
    await clickThrough(kernel);
    await clickThrough(kernel);
    expect(kernel.getState().mode).toBe('TITLE');
  });
});
