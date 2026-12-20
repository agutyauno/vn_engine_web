// ============================================================================
// TDD RED: kiểm tra phát lại nhạc Title khi huỷ hộp Desync mở từ màn hình TITLE.
// Kernel thật + StorageAdapter thật trên localStorage của jsdom (gắn trong tests/setup.ts).
// ============================================================================
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Instruction, PlayInstruction, SourceLocation } from '@vn-engine/shared-types';
import type { CatchUpVisualState } from '@vn-engine/renderer';
import { VNRuntimeKernel } from '../src/core/VNRuntimeKernel';
import { StorageAdapter } from '../src/adapters/StorageAdapter';
import type { KernelAdapters } from '../src/core/contracts';

const PROJECT_ID = 'kernel-desync-title-music-test';
const TITLE_BGM = 'title_theme';
const loc = (line: number): SourceLocation => ({ fileId: 'main.vns', line });

function buildProgram(variant: string): Instruction[] {
  return [
    { type: 'SCENE', name: 'start', loc: loc(1) },
    { type: 'DIALOGUE', character: null, speaker: null, text: `Line 1 ${variant}`, loc: loc(2) },
    { type: 'DIALOGUE', character: null, speaker: null, text: 'Line 2', loc: loc(3) },
    { type: 'HALT', loc: loc(4) },
  ];
}

function createAdapters() {
  return {
    renderer: {
      applySideEffect: vi.fn<(instr: Instruction) => Promise<void>>().mockResolvedValue(undefined),
      syncStateCatchUp: vi
        .fn<(catchUp: CatchUpVisualState) => Promise<void>>()
        .mockResolvedValue(undefined),
      captureThumbnail: vi.fn<() => Promise<string>>().mockResolvedValue(''),
    },
    audio: {
      applySideEffect: vi.fn<(instr: Instruction) => void>(),
      syncStateCatchUp: vi.fn<(activeAudio: Map<string, PlayInstruction>) => void>(),
      stopVoice: vi.fn<() => void>(),
      stopAll: vi.fn<() => void>(),
      setVolume: vi.fn<(channel: string, volume: number) => void>(),
      setMute: vi.fn<(muted: boolean) => void>(),
      playVoice: vi.fn<(assetId: string) => void>(),
      playMusic: vi
        .fn<(track: string, options?: { loop?: boolean; fadeInMs?: number }) => Promise<void>>()
        .mockResolvedValue(undefined),
      stopMusic: vi.fn<(fadeOutMs?: number) => Promise<void>>().mockResolvedValue(undefined),
    },
    storage: new StorageAdapter({ projectId: PROJECT_ID, isPreview: false }),
  };
}

/** Tạo save ở slot 1 với kịch bản gốc để khi nạp bằng kịch bản sửa sẽ lệch script hash. */
async function seedSavedSlot(): Promise<void> {
  const saverAdapters = createAdapters();
  const saver = new VNRuntimeKernel(
    buildProgram('original'),
    saverAdapters satisfies KernelAdapters,
    { initialMode: 'TITLE' },
  );
  await saver.startNewGame();
  await saver.saveSlot(1);
}

describe('VNRuntimeKernel: title music on resolveDesync("cancel")', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('T1: replays title music after syncStateCatchUp when cancelling a desync modal opened from TITLE', async () => {
    await seedSavedSlot();
    const adapters = createAdapters();
    const kernel = new VNRuntimeKernel(buildProgram('edited'), adapters satisfies KernelAdapters, {
      initialMode: 'TITLE',
      titleConfig: { title: 'Test VN', bgmTrack: TITLE_BGM },
    });

    expect(kernel.getState().mode).toBe('TITLE');
    kernel.unlockAudio();
    expect(adapters.audio.playMusic).toHaveBeenCalledWith(TITLE_BGM, { loop: true });

    await kernel.loadSlot(1);
    expect(kernel.getState().mode).toBe('TITLE');
    expect(kernel.getState().activeModal).toBe('desync');
    expect(adapters.audio.stopMusic).toHaveBeenCalledTimes(1);

    adapters.audio.playMusic.mockClear();

    kernel.resolveDesync('cancel');

    const state = kernel.getState();
    expect(state.mode).toBe('TITLE');
    expect(state.activeModal).toBe('none');
    expect(adapters.audio.playMusic).toHaveBeenCalledTimes(1);
    expect(adapters.audio.playMusic).toHaveBeenCalledWith(TITLE_BGM, { loop: true });

    const syncOrders = adapters.audio.syncStateCatchUp.mock.invocationCallOrder;
    const playOrders = adapters.audio.playMusic.mock.invocationCallOrder;
    const lastSyncOrder = syncOrders[syncOrders.length - 1];
    const firstPlayOrder = playOrders[0];
    expect(lastSyncOrder).toBeDefined();
    expect(firstPlayOrder).toBeDefined();
    if (lastSyncOrder !== undefined && firstPlayOrder !== undefined) {
      expect(firstPlayOrder).toBeGreaterThan(lastSyncOrder);
    }
  });

  it('T2: does not call playMusic when cancelling desync from TITLE without bgmTrack', async () => {
    await seedSavedSlot();
    const adapters = createAdapters();
    const kernel = new VNRuntimeKernel(buildProgram('edited'), adapters satisfies KernelAdapters, {
      initialMode: 'TITLE',
      titleConfig: { title: 'Silent VN' },
    });

    kernel.unlockAudio();
    expect(adapters.audio.playMusic).not.toHaveBeenCalled();

    await kernel.loadSlot(1);
    expect(kernel.getState().mode).toBe('TITLE');
    expect(kernel.getState().activeModal).toBe('desync');

    adapters.audio.playMusic.mockClear();

    kernel.resolveDesync('cancel');

    const state = kernel.getState();
    expect(state.mode).toBe('TITLE');
    expect(state.activeModal).toBe('none');
    expect(adapters.audio.playMusic).not.toHaveBeenCalled();
  });

  it('T3: does not replay title music when cancelling desync opened during GAMEPLAY', async () => {
    await seedSavedSlot();
    const adapters = createAdapters();
    const kernel = new VNRuntimeKernel(buildProgram('edited'), adapters satisfies KernelAdapters, {
      initialMode: 'TITLE',
      titleConfig: { title: 'Test VN', bgmTrack: TITLE_BGM },
    });

    await kernel.startNewGame();
    expect(kernel.getState().mode).toBe('GAMEPLAY');

    kernel.openModal('load');
    await kernel.loadSlot(1);
    expect(kernel.getState().mode).toBe('GAMEPLAY');
    expect(kernel.getState().activeModal).toBe('desync');

    adapters.audio.playMusic.mockClear();

    kernel.resolveDesync('cancel');

    const state = kernel.getState();
    expect(state.mode).toBe('GAMEPLAY');
    expect(state.activeModal).toBe('none');
    expect(adapters.audio.playMusic).not.toHaveBeenCalled();
  });
});
