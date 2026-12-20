// ============================================================================
// Kiểm tra hành vi báo lỗi bằng toast khi nạp save hỏng trong VNRuntimeKernel.
// Kernel thật + StorageAdapter thật (localStorage jsdom), fake timers.
// ============================================================================
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type {
  Instruction,
  PlayInstruction,
  SaveFileData,
  SourceLocation,
} from '@vn-engine/shared-types';
import type { CatchUpVisualState } from '@vn-engine/renderer';
import { VNRuntimeKernel } from '../src/core/VNRuntimeKernel';
import { StorageAdapter } from '../src/adapters/StorageAdapter';
import type { KernelAdapters, SaveSlotData } from '../src/core/contracts';

const PROJECT_ID = 'kernel-load-corrupt-save-test';
const CORRUPT_SAVE_MESSAGE = 'Could not load save: the save data is damaged.';
const loc = (line: number): SourceLocation => ({ fileId: 'main.vns', line });

/** D1 -> D2 -> D3 -> HALT. */
function buildProgram(): Instruction[] {
  return [
    { type: 'SCENE', name: 'start', loc: loc(1) },
    { type: 'DIALOGUE', character: null, speaker: null, text: 'D1', loc: loc(2) },
    { type: 'DIALOGUE', character: null, speaker: null, text: 'D2', loc: loc(3) },
    { type: 'DIALOGUE', character: null, speaker: null, text: 'D3', loc: loc(4) },
    { type: 'HALT', loc: loc(5) },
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
    storage: new StorageAdapter({ projectId: PROJECT_ID }),
  };
}

type TestAdapters = ReturnType<typeof createAdapters>;

function createKernel(
  adapters: TestAdapters,
  initialMode: 'TITLE' | 'GAMEPLAY' = 'TITLE',
): VNRuntimeKernel {
  return new VNRuntimeKernel(buildProgram(), adapters satisfies KernelAdapters, { initialMode });
}

async function advanceLine(kernel: VNRuntimeKernel): Promise<void> {
  kernel.completeDialogue();
  await kernel.advance();
}

function buildCorruptSlot(
  slotIndex: number,
  serializedState: string,
  timestamp = Date.now(),
): SaveSlotData {
  return {
    slotIndex,
    timestamp,
    thumbnailDataUrl: '',
    currentScene: 'start',
    previewText: 'corrupt',
    dialogueCounter: 0,
    serializedState,
  };
}

describe('VNRuntimeKernel corrupt save handling', () => {
  let adapters: TestAdapters;

  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    adapters = createAdapters();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('LCS-01: loadSlot with non-JSON serializedState resolves, shows error toast, and preserves gameplay state and load modal', async () => {
    const kernel = createKernel(adapters);
    await kernel.startNewGame();
    await advanceLine(kernel);
    expect(kernel.getState().dialogue.rawText).toBe('D2');

    await adapters.storage.saveSlot(buildCorruptSlot(2, 'not json'));
    kernel.openModal('load');

    await expect(kernel.loadSlot(2)).resolves.toBeUndefined();

    const state = kernel.getState();
    expect(state.activeToast).toMatchObject({
      tone: 'error',
      message: CORRUPT_SAVE_MESSAGE,
    });
    expect(state.dialogue.rawText).toBe('D2');
    expect(state.activeModal).toBe('load');
    expect(state.mode).toBe('GAMEPLAY');
  });

  it('LCS-02: loadSlot with valid JSON but empty currentScene resolves, shows error toast, and preserves gameplay state and load modal', async () => {
    const kernel = createKernel(adapters);
    await kernel.startNewGame();
    await kernel.saveSlot(1);

    const validSlot = await adapters.storage.loadSlot(1);
    expect(validSlot).not.toBeNull();
    if (!validSlot) {
      throw new Error('Expected saved slot 1 to exist');
    }

    const parsed = JSON.parse(validSlot.serializedState) as SaveFileData;
    parsed.state.currentScene = '';
    await adapters.storage.saveSlot({
      ...validSlot,
      slotIndex: 2,
      currentScene: '',
      serializedState: JSON.stringify(parsed),
    });

    await advanceLine(kernel);
    expect(kernel.getState().dialogue.rawText).toBe('D2');

    kernel.openModal('load');

    await expect(kernel.loadSlot(2)).resolves.toBeUndefined();

    const state = kernel.getState();
    expect(state.activeToast).toMatchObject({
      tone: 'error',
      message: CORRUPT_SAVE_MESSAGE,
    });
    expect(state.dialogue.rawText).toBe('D2');
    expect(state.activeModal).toBe('load');
    expect(state.mode).toBe('GAMEPLAY');
  });

  it('LCS-03: quickLoad with corrupt quick save resolves and shows error toast from TITLE and via confirmPending in GAMEPLAY', async () => {
    await adapters.storage.saveSlot(buildCorruptSlot(0, 'not json'));

    const titleKernel = createKernel(adapters, 'TITLE');
    await expect(titleKernel.quickLoad()).resolves.toBeUndefined();

    expect(titleKernel.getState().activeToast).toMatchObject({
      tone: 'error',
      message: CORRUPT_SAVE_MESSAGE,
    });
    expect(titleKernel.getState().mode).toBe('TITLE');

    const gameplayKernel = createKernel(adapters, 'TITLE');
    await gameplayKernel.startNewGame();
    expect(gameplayKernel.getState().dialogue.rawText).toBe('D1');

    // Trong GAMEPLAY khi đã có backlog, quickLoad yêu cầu xác nhận trước khi nạp.
    await gameplayKernel.quickLoad();
    expect(gameplayKernel.getState().pendingConfirm).toBe('quick_load_overwrite');

    await expect(gameplayKernel.confirmPending()).resolves.toBeUndefined();

    const state = gameplayKernel.getState();
    expect(state.activeToast).toMatchObject({
      tone: 'error',
      message: CORRUPT_SAVE_MESSAGE,
    });
    expect(state.pendingConfirm).toBeNull();
    expect(state.dialogue.rawText).toBe('D1');
    expect(state.mode).toBe('GAMEPLAY');
  });

  it('LCS-04: continueGame from TITLE when the most recent save is corrupt resolves, shows error toast, and stays in TITLE', async () => {
    await adapters.storage.saveSlot(buildCorruptSlot(2, 'not json', 2000));

    const kernel = createKernel(adapters, 'TITLE');
    expect(kernel.getState().hasSaveData).toBe(true);

    await expect(kernel.continueGame()).resolves.toBeUndefined();

    const state = kernel.getState();
    expect(state.activeToast).toMatchObject({
      tone: 'error',
      message: CORRUPT_SAVE_MESSAGE,
    });
    expect(state.mode).toBe('TITLE');
  });

  it('LCS-05: loadSlot on an empty slot still rejects with "Save slot ... is empty"', async () => {
    const kernel = createKernel(adapters);
    await kernel.startNewGame();

    await expect(kernel.loadSlot(3)).rejects.toThrow('Save slot 3 is empty');
    expect(kernel.getState().activeToast).toBeNull();
  });

  it('LCS-06: a corrupt save loaded from TITLE (Load, Quick Load, Continue) keeps the title music playing', async () => {
    await adapters.storage.saveSlot(buildCorruptSlot(2, 'not json', 2000));
    await adapters.storage.saveSlot(buildCorruptSlot(0, 'not json', 1000));

    const loadKernel = createKernel(adapters, 'TITLE');
    await loadKernel.loadSlot(2);
    expect(loadKernel.getState().mode).toBe('TITLE');

    const quickKernel = createKernel(adapters, 'TITLE');
    await quickKernel.quickLoad();
    expect(quickKernel.getState().mode).toBe('TITLE');

    const continueKernel = createKernel(adapters, 'TITLE');
    await continueKernel.continueGame();
    expect(continueKernel.getState().mode).toBe('TITLE');

    expect(adapters.audio.stopMusic).not.toHaveBeenCalled();
  });

  it('LCS-07: a valid save loaded from TITLE (Load, Quick Load, Continue) still stops the title music', async () => {
    const saver = createKernel(adapters, 'TITLE');
    await saver.startNewGame();
    await saver.saveSlot(1);
    await saver.quickSave();
    adapters.audio.stopMusic.mockClear();

    const loadKernel = createKernel(adapters, 'TITLE');
    await loadKernel.loadSlot(1);
    expect(loadKernel.getState().mode).toBe('GAMEPLAY');
    expect(adapters.audio.stopMusic).toHaveBeenCalledTimes(1);

    const quickKernel = createKernel(adapters, 'TITLE');
    await quickKernel.quickLoad();
    expect(quickKernel.getState().mode).toBe('GAMEPLAY');
    expect(adapters.audio.stopMusic).toHaveBeenCalledTimes(2);

    const continueKernel = createKernel(adapters, 'TITLE');
    await continueKernel.continueGame();
    expect(continueKernel.getState().mode).toBe('GAMEPLAY');
    expect(adapters.audio.stopMusic).toHaveBeenCalledTimes(3);
  });
});
