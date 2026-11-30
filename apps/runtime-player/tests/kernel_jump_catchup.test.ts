// Test cho việc dựng lại sân khấu (nền, sprite, nhạc) khi loadProgram nhảy tới dòng/scene lúc kernel đang STANDBY hoặc TITLE.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Instruction, PlayInstruction, SourceLocation } from '@vn-engine/shared-types';
import type { CatchUpVisualState } from '@vn-engine/renderer';
import { VNRuntimeKernel } from '../src/core/VNRuntimeKernel';
import type { KernelAdapters } from '../src/core/contracts';

const FILE_ID = 'main.vns';
const loc = (line: number): SourceLocation => ({ fileId: FILE_ID, line });

function buildProgram(): Instruction[] {
  return [
    {
      type: 'ASSIGN',
      variable: 'trust',
      value: { type: 'Literal', value: 0 },
      scope: 'global',
      loc: loc(1),
    },
    { type: 'SCENE', name: 'ch1', loc: loc(2) },
    { type: 'BACKGROUND', assetId: 'bg_hall', loc: loc(3) },
    { type: 'PLAY', channel: 'music', assetId: 'bgm_a', loop: true, loc: loc(4) },
    { type: 'SHOW', targetId: 'alice', loc: loc(5) },
    {
      type: 'ASSIGN',
      variable: 'trust',
      value: { type: 'Literal', value: 5 },
      scope: 'global',
      loc: loc(6),
    },
    { type: 'DIALOGUE', character: 'alice', text: 'ch1 line', loc: loc(7) },
    { type: 'GOTO', targetScene: 'ch2', loc: loc(8) },

    { type: 'SCENE', name: 'ch2', loc: loc(10) },
    { type: 'DIALOGUE', character: 'alice', text: 'ch2 first', loc: loc(11) },
    { type: 'HALT', loc: loc(12) },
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
    storage: {
      getSeenDialogues: vi.fn<() => Set<string>>(() => new Set<string>()),
      saveSeenDialogue: vi.fn<(key: string) => void>(),
      saveSeenDialogues: vi.fn<(seen: Set<string>) => void>(),
      getSlots: vi.fn(() => [null, null, null, null, null, null]),
      getQuickSave: vi.fn(() => null),
    },
  };
}

type TestAdapters = ReturnType<typeof createAdapters>;

function hasReceivedBackground(adapters: TestAdapters, assetId: string): boolean {
  const fromCatchUp = adapters.renderer.syncStateCatchUp.mock.calls.some(
    ([catchUp]) => catchUp.background?.assetId === assetId,
  );
  const fromSideEffect = adapters.renderer.applySideEffect.mock.calls.some(
    ([instr]) => instr.type === 'BACKGROUND' && instr.assetId === assetId,
  );
  return fromCatchUp || fromSideEffect;
}

function hasReceivedSprite(adapters: TestAdapters, targetId: string): boolean {
  const fromCatchUp = adapters.renderer.syncStateCatchUp.mock.calls.some(([catchUp]) =>
    catchUp.sprites.has(targetId),
  );
  const fromSideEffect = adapters.renderer.applySideEffect.mock.calls.some(
    ([instr]) => instr.type === 'SHOW' && instr.targetId === targetId,
  );
  return fromCatchUp || fromSideEffect;
}

function hasReceivedMusic(adapters: TestAdapters, assetId: string): boolean {
  const fromCatchUp = adapters.audio.syncStateCatchUp.mock.calls.some(
    ([activeAudio]) => activeAudio.get('music')?.assetId === assetId,
  );
  const fromSideEffect = adapters.audio.applySideEffect.mock.calls.some(
    ([instr]) => instr.type === 'PLAY' && instr.channel === 'music' && instr.assetId === assetId,
  );
  return fromCatchUp || fromSideEffect;
}

describe('VNRuntimeKernel.loadProgram jump catch-up from STANDBY / TITLE', () => {
  let adapters: TestAdapters;

  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    adapters = createAdapters();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // Người dùng mở Preview bằng "Run this line" ở dòng 11 khi cửa sổ player mới mở (STANDBY).
  it('JC-01: STANDBY + loadProgram(line: 11, preserveState: true, startGameplay: true) syncs stage, audio, sprite and shows "ch2 first"', async () => {
    const program = buildProgram();
    const kernel = new VNRuntimeKernel([], adapters satisfies KernelAdapters, {
      initialMode: 'STANDBY',
    });

    await kernel.loadProgram(program, { line: 11, preserveState: true, startGameplay: true });

    expect(hasReceivedBackground(adapters, 'bg_hall')).toBe(true);
    expect(hasReceivedMusic(adapters, 'bgm_a')).toBe(true);
    expect(hasReceivedSprite(adapters, 'alice')).toBe(true);
    const state = kernel.getState();
    expect(state.mode).toBe('GAMEPLAY');
    expect(state.dialogue.isVisible).toBe(true);
    expect(state.dialogue.rawText).toBe('ch2 first');
  });

  // Người dùng chạy từ đầu một scene ("Run this scene" ch2) khi player đang ở STANDBY.
  it('JC-02: STANDBY + loadProgram(scene: "ch2", startGameplay: true) syncs stage, audio, sprite and shows "ch2 first"', async () => {
    const program = buildProgram();
    const kernel = new VNRuntimeKernel([], adapters satisfies KernelAdapters, {
      initialMode: 'STANDBY',
    });

    await kernel.loadProgram(program, { scene: 'ch2', startGameplay: true });

    expect(hasReceivedBackground(adapters, 'bg_hall')).toBe(true);
    expect(hasReceivedMusic(adapters, 'bgm_a')).toBe(true);
    expect(hasReceivedSprite(adapters, 'alice')).toBe(true);
    const state = kernel.getState();
    expect(state.mode).toBe('GAMEPLAY');
    expect(state.dialogue.isVisible).toBe(true);
    expect(state.dialogue.rawText).toBe('ch2 first');
  });

  // Người dùng đang ở màn hình Title của Preview rồi bấm "Run this line" ở dòng 11.
  it('JC-03: TITLE + loadProgram(line: 11, preserveState: true, startGameplay: true) syncs stage, audio, sprite and shows "ch2 first"', async () => {
    const program = buildProgram();
    const kernel = new VNRuntimeKernel(program, adapters satisfies KernelAdapters, {
      initialMode: 'TITLE',
    });

    await kernel.loadProgram(program, { line: 11, preserveState: true, startGameplay: true });

    expect(hasReceivedBackground(adapters, 'bg_hall')).toBe(true);
    expect(hasReceivedMusic(adapters, 'bgm_a')).toBe(true);
    expect(hasReceivedSprite(adapters, 'alice')).toBe(true);
    const state = kernel.getState();
    expect(state.mode).toBe('GAMEPLAY');
    expect(state.dialogue.isVisible).toBe(true);
    expect(state.dialogue.rawText).toBe('ch2 first');
  });

  // Đối chứng: người dùng đang chơi ở GAMEPLAY ("ch1 line") rồi bấm "Run this line" ở dòng 11.
  it('JC-04: GAMEPLAY + loadProgram(line: 11, preserveState: true) syncs bg_hall and shows "ch2 first"', async () => {
    const program = buildProgram();
    const kernel = new VNRuntimeKernel(program, adapters satisfies KernelAdapters, {
      initialMode: 'TITLE',
    });

    await kernel.startNewGame();
    expect(kernel.getState().dialogue.rawText).toBe('ch1 line');
    vi.clearAllMocks();

    await kernel.loadProgram(program, { line: 11, preserveState: true });

    expect(hasReceivedBackground(adapters, 'bg_hall')).toBe(true);
    const state = kernel.getState();
    expect(state.mode).toBe('GAMEPLAY');
    expect(state.dialogue.isVisible).toBe(true);
    expect(state.dialogue.rawText).toBe('ch2 first');
  });
});
